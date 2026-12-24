use super::{
    codex_modes, codex_rollouts, completed_codex_threads, save_completed_codex_threads, timestamp,
    valid_codex_id, CodexCompletion, Status,
};
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, SystemTime};

const POLL_INTERVAL: Duration = Duration::from_secs(1);
static UNREAD: OnceLock<Mutex<Unread>> = OnceLock::new();

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) enum LocalThread {
    User(Option<String>),
    Hidden,
}

pub(super) struct LocalState {
    pub unread: Vec<ManualUnread>,
    pub failures: BTreeMap<String, PublishedFailure>,
    pub threads: BTreeMap<String, LocalThread>,
    pub compactions: BTreeMap<String, u32>,
    pub modes: BTreeMap<String, codex_modes::Mode>,
}

#[derive(Clone)]
pub(super) struct PublishedFailure {
    pub turn: String,
    pub at: u64,
}

struct CheckedTurn {
    turn: String,
    file: Option<(u64, SystemTime)>,
    failure: Option<PublishedFailure>,
    terminal: bool,
}

pub(super) struct ManualUnread {
    pub id: String,
    pub turn: String,
    pub marked_at: u64,
    pub title: String,
}

struct Receipt {
    id: String,
    revision: String,
    turn: String,
    rollout: PathBuf,
    title: String,
}

#[derive(Clone)]
struct Mark {
    revision: String,
    turn: String,
    checked_file: Option<(u64, SystemTime)>,
    shown_at: Option<u64>,
    title: String,
}

#[derive(Default)]
struct Unread {
    marks: BTreeMap<String, Mark>,
    dismissed: BTreeMap<String, String>,
    failures: BTreeMap<String, PublishedFailure>,
    threads: BTreeMap<String, LocalThread>,
    compactions: BTreeMap<String, u32>,
    modes: BTreeMap<String, codex_modes::Mode>,
}

impl Unread {
    fn visible_revision(&self, id: &str) -> Option<&str> {
        let mark = self.marks.get(id)?;
        (mark.shown_at.is_some() && self.dismissed.get(id) != Some(&mark.revision))
            .then_some(mark.revision.as_str())
    }

    fn dismiss(&mut self, id: &str, revision: &str) -> bool {
        if self.visible_revision(id) != Some(revision) {
            return false;
        }
        self.dismissed.insert(id.to_owned(), revision.to_owned());
        true
    }
}

fn dismissed_path() -> PathBuf {
    crate::config::app_data_dir().join("dismissed-codex-unread.json")
}

fn unread() -> &'static Mutex<Unread> {
    UNREAD.get_or_init(|| {
        let mut dismissed: BTreeMap<String, String> = fs::read(dismissed_path())
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        dismissed.retain(|id, revision| valid_codex_id(id) && !revision.is_empty());
        Mutex::new(Unread {
            dismissed,
            ..Unread::default()
        })
    })
}

pub(super) fn sqlite_home(codex_home: &Path) -> PathBuf {
    #[derive(Deserialize)]
    struct Config {
        sqlite_home: Option<PathBuf>,
    }

    fs::read_to_string(codex_home.join("config.toml"))
        .ok()
        .and_then(|text| toml::from_str::<Config>(&text).ok())
        .and_then(|config| config.sqlite_home)
        .or_else(|| {
            std::env::var_os("CODEX_SQLITE_HOME")
                .filter(|p| !p.is_empty())
                .map(PathBuf::from)
        })
        .map(|path| codex_home.join(path))
        .unwrap_or_else(|| codex_home.to_owned())
}

pub(super) fn state_database(home: &Path) -> Option<PathBuf> {
    fs::read_dir(home)
        .ok()?
        .filter_map(|entry| {
            let entry = entry.ok()?;
            if !entry.file_type().ok()?.is_file() {
                return None;
            }
            let name = entry.file_name();
            let version = name
                .to_str()?
                .strip_prefix("state_")?
                .strip_suffix(".sqlite")?
                .parse::<u32>()
                .ok()?;
            Some((version, entry.path()))
        })
        .max_by_key(|(version, _)| *version)
        .map(|(_, path)| path)
}

pub(super) fn open_read_only(database: &Path) -> rusqlite::Result<Connection> {
    let connection = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    connection.busy_timeout(Duration::from_millis(25))?;
    Ok(connection)
}

pub(super) struct ImageViews {
    database: PathBuf,
    connection: Option<(Connection, i64)>,
}

pub(super) struct ImageView {
    pub session: String,
    pub turn: String,
    pub at: u64,
}

impl ImageViews {
    pub fn new(home: &Path) -> Self {
        Self {
            database: sqlite_home(home).join("thread_history_1.sqlite"),
            connection: None,
        }
    }

    pub fn poll(&mut self) -> rusqlite::Result<Vec<ImageView>> {
        if let Some((connection, cursor)) = &mut self.connection {
            return read_new_image_views(connection, cursor);
        }
        let connection = open_read_only(&self.database)?;
        let cursor = connection.query_row(
            "SELECT COALESCE(MAX(rowid), 0) FROM thread_items",
            [],
            |row| row.get(0),
        )?;
        self.connection = Some((connection, cursor));
        Ok(Vec::new())
    }
}

#[derive(Default)]
struct CompactionCounts {
    rowid: i64,
    counts: BTreeMap<String, u32>,
}

impl CompactionCounts {
    fn refresh(
        &mut self,
        connection: &mut Connection,
        ids: &BTreeSet<String>,
    ) -> rusqlite::Result<()> {
        if ids.is_empty() {
            self.counts.clear();
            return Ok(());
        }
        let transaction = connection.transaction()?;
        let rowid = transaction.query_row(
            "SELECT COALESCE(MAX(rowid), 0) FROM thread_items",
            [],
            |row| row.get(0),
        )?;
        let mut counts = self.counts.clone();
        counts.retain(|id, _| ids.contains(id));
        if rowid < self.rowid {
            counts.clear();
        } else if rowid > self.rowid && !counts.is_empty() {
            // Use the rowid range. DISTINCT can make SQLite scan the entire thread index.
            let mut query = transaction.prepare_cached(
                "SELECT thread_id FROM thread_items NOT INDEXED
                 WHERE rowid > ?1 AND item_type = 'contextCompaction'",
            )?;
            let mut rows = query.query([self.rowid])?;
            while let Some(row) = rows.next()? {
                counts.remove(row.get_ref(0)?.as_str()?);
            }
        }
        {
            let mut query = transaction.prepare_cached(
                "SELECT COUNT(*) FROM thread_items
                 WHERE thread_id = ?1 AND item_type = 'contextCompaction'",
            )?;
            for id in ids {
                if !counts.contains_key(id) {
                    counts.insert(id.clone(), query.query_row([id], |row| row.get(0))?);
                }
            }
        }
        transaction.commit()?;
        self.rowid = rowid;
        self.counts = counts;
        Ok(())
    }
}

fn read_new_image_views(
    connection: &Connection,
    cursor: &mut i64,
) -> rusqlite::Result<Vec<ImageView>> {
    let mut query = connection.prepare_cached(
        "SELECT rowid, item_type, thread_id, turn_id, created_at_ms FROM thread_items
         WHERE rowid > ?1 ORDER BY rowid LIMIT 128",
    )?;
    let mut rows = query.query([*cursor])?;
    let mut images = Vec::new();
    let mut last = *cursor;
    while let Some(row) = rows.next()? {
        last = row.get(0)?;
        if row.get_ref(1)?.as_str()? == "imageView" {
            let Some(at) = row
                .get::<_, Option<i64>>(4)?
                .and_then(|at| u64::try_from(at).ok())
            else {
                continue;
            };
            images.push(ImageView {
                session: row.get(2)?,
                turn: row.get(3)?,
                at,
            });
        }
    }
    *cursor = last;
    Ok(images)
}

fn read_local_threads(
    connection: &Connection,
    ids: &BTreeSet<String>,
) -> rusqlite::Result<BTreeMap<String, LocalThread>> {
    if ids.is_empty() {
        return Ok(BTreeMap::new());
    }
    let mut query = connection
        .prepare("SELECT name, thread_source, source, archived FROM threads WHERE id = ?1")
        .or_else(|_| {
            connection.prepare("SELECT NULL, NULL, source, archived FROM threads WHERE id = ?1")
        })?;
    let mut threads = BTreeMap::new();
    for id in ids {
        let thread = query
            .query_row([id], |row| {
                if row.get::<_, bool>(3)? {
                    return Ok(LocalThread::Hidden);
                }
                let kind: Option<String> = row.get(1)?;
                let source: Option<String> = row.get(2)?;
                let is_subagent = source.as_deref().is_some_and(|source| {
                    serde_json::from_str::<serde_json::Value>(source)
                        .is_ok_and(|source| source.get("subagent").is_some())
                });
                if is_subagent
                    || kind
                        .as_deref()
                        .is_some_and(|kind| !matches!(kind, "" | "user"))
                {
                    return Ok(LocalThread::Hidden);
                }
                let name: Option<String> = row.get(0)?;
                Ok(LocalThread::User(
                    name.as_deref().and_then(super::normalize_codex_title),
                ))
            })
            .optional()?;
        if let Some(thread) = thread {
            threads.insert(id.clone(), thread);
        }
    }
    Ok(threads)
}

// Stop hooks also fire for temporary tasks that never enter the user's
// chat list. Check the same metadata as the list, even for very short turns
// that start and finish between two observer polls. No title is required.
fn lookup_user_thread(connection: &Connection, id: &str) -> rusqlite::Result<bool> {
    let threads = read_local_threads(connection, &BTreeSet::from([id.to_owned()]))?;
    Ok(matches!(threads.get(id), Some(LocalThread::User(_))))
}

pub(super) fn is_user_thread(id: &str) -> Option<bool> {
    let verified = super::codex_home()
        .and_then(|home| state_database(&sqlite_home(&home)))
        .and_then(|path| open_read_only(&path).ok())
        .and_then(|db| lookup_user_thread(&db, id).ok());
    verified.or_else(|| {
        // A busy database can fall back to the observer's confirmed identity.
        unread().lock().unwrap().threads.get(id)
            .map(|thread| matches!(thread, LocalThread::User(_)))
    })
}

fn read_receipts(connection: &Connection) -> rusqlite::Result<Vec<Receipt>> {
    // The empty turn ID is Codex's explicit mark-unread value. A real turn ID means auto-unread.
    let mut query = connection.prepare(
        "SELECT r.thread_id, r.revision, r.last_published_turn, t.rollout_path, t.title
         FROM thread_read_receipts r JOIN threads t ON r.thread_id = t.id
         WHERE r.first_unread_turn = '' AND r.last_published_turn IS NOT NULL AND t.archived = 0",
    )?;
    let rows = query.query_map([], |row| {
        Ok(Receipt {
            id: row.get(0)?,
            revision: row.get(1)?,
            turn: row.get(2)?,
            rollout: PathBuf::from(row.get::<_, String>(3)?),
            title: row.get(4)?,
        })
    })?;
    Ok(rows
        .filter_map(Result::ok)
        .filter(|row| {
            valid_codex_id(&row.id) && valid_codex_id(&row.turn) && !row.revision.is_empty()
        })
        .collect())
}

fn read_completed_turns(
    connection: &Connection,
    completions: &BTreeMap<String, CodexCompletion>,
    sessions: &Path,
) -> rusqlite::Result<Vec<String>> {
    if completions.is_empty() {
        return Ok(Vec::new());
    }
    let mut query = connection.prepare(
        "SELECT r.last_published_turn, t.rollout_path
         FROM thread_read_receipts r JOIN threads t ON r.thread_id = t.id
         WHERE r.thread_id = ?1 AND r.first_unread_turn IS NULL AND r.last_published_turn IS NOT NULL",
    )?;
    let mut read = Vec::new();
    for (id, completion) in completions {
        let receipt = query
            .query_row([id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .optional()?;
        let Some((published_turn, path)) = receipt else {
            continue;
        };
        let matches = match completion {
            CodexCompletion::Turn { turn_id, .. } => *turn_id == published_turn,
            CodexCompletion::Timestamp(_) => fs::canonicalize(path).is_ok_and(|path| {
                path.starts_with(sessions)
                    && codex_rollouts::latest_completed_turn(&path, id, &published_turn)
                        .unwrap_or(false)
            }),
        };
        if matches {
            read.push(id.clone());
        }
    }
    Ok(read)
}

fn reconcile_published_turns(
    connection: &Connection,
    sessions: &Path,
    checked: &mut BTreeMap<String, CheckedTurn>,
) -> rusqlite::Result<Vec<String>> {
    let mut query = connection.prepare(
        "SELECT r.thread_id, r.last_published_turn, t.rollout_path
         FROM thread_read_receipts r JOIN threads t ON r.thread_id = t.id
         WHERE t.archived = 0 AND r.last_published_turn IS NOT NULL",
    )?;
    let rows = query
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut next = BTreeMap::new();
    let mut newly_failed = Vec::new();
    for (id, turn, path) in rows {
        if !valid_codex_id(&id) || !valid_codex_id(&turn) {
            continue;
        }
        let mut state = checked
            .remove(&id)
            .filter(|state| state.turn == turn)
            .unwrap_or_else(|| CheckedTurn {
                turn,
                file: None,
                failure: None,
                terminal: false,
            });
        if !state.terminal || state.failure.is_some() {
            if let Some((status, modified)) =
                check_published_turn(sessions, Path::new(&path), &id, &mut state)
            {
                state.terminal = matches!(status, Status::Done | Status::Error | Status::Idle);
                if status != Status::Error {
                    state.failure = None;
                } else if state.failure.is_none() {
                    let at = modified
                        .duration_since(SystemTime::UNIX_EPOCH)
                        .map_or(0, |elapsed| elapsed.as_millis() as u64);
                    state.failure = Some(PublishedFailure {
                        turn: state.turn.clone(),
                        at,
                    });
                    newly_failed.push(id.clone());
                }
            }
        }
        next.insert(id, state);
    }
    *checked = next;
    Ok(newly_failed)
}

fn check_published_turn(
    sessions: &Path,
    path: &Path,
    id: &str,
    checked: &mut CheckedTurn,
) -> Option<(Status, SystemTime)> {
    let rollout = fs::canonicalize(path).ok()?;
    if !rollout.starts_with(sessions) {
        return None;
    }
    let metadata = rollout.metadata().ok()?;
    let modified = metadata.modified().ok()?;
    let file = (metadata.len(), modified);
    if checked.file == Some(file) {
        return None;
    }
    let status = codex_rollouts::latest_turn_status(&rollout, id, &checked.turn).ok()?;
    checked.file = Some(file);
    Some((status?, modified))
}

fn remove_checked_completions(
    current: &mut BTreeMap<String, CodexCompletion>,
    checked: &BTreeMap<String, CodexCompletion>,
    read: &[String],
) -> bool {
    let before = current.len();
    for id in read {
        if current.get(id) == checked.get(id) {
            current.remove(id);
        }
    }
    current.len() != before
}

fn reconcile(
    marks: &mut BTreeMap<String, Mark>,
    receipts: Vec<Receipt>,
    sessions: &Path,
    history: Option<&Connection>,
    now: u64,
) {
    let mut next = BTreeMap::new();
    for receipt in receipts {
        let mut mark = marks
            .remove(&receipt.id)
            .filter(|mark| mark.revision == receipt.revision && mark.turn == receipt.turn)
            .unwrap_or_else(|| Mark {
                revision: receipt.revision,
                turn: receipt.turn,
                checked_file: None,
                shown_at: None,
                title: String::new(),
            });
        mark.title = receipt.title;
        if mark.shown_at.is_none() {
            check_completion(
                sessions,
                &receipt.rollout,
                &receipt.id,
                &mut mark,
                history,
                now,
            );
        }
        next.insert(receipt.id, mark);
    }
    *marks = next;
}

// Codex can compact old rollouts on disk without changing threads.rollout_path.
// Verify the exact published turn via the indexed history, never decompress the log.
fn compressed_turn_completed(
    history: Option<&Connection>,
    sessions: &Path,
    path: &Path,
    id: &str,
    turn: &str,
) -> bool {
    let Some(history) = history else { return false };
    if path.extension().is_none_or(|ext| ext != "jsonl")
        || !fs::canonicalize(path.with_extension("jsonl.zst"))
            .is_ok_and(|file| file.starts_with(sessions) && file.is_file())
    {
        return false;
    }
    history
        .query_row(
            "SELECT status = 'completed' AND error_json IS NULL FROM thread_turns
         WHERE thread_id = ?1 AND turn_id = ?2",
            [id, turn],
            |row| row.get(0),
        )
        .unwrap_or(false)
}

fn check_completion(
    sessions: &Path,
    path: &Path,
    id: &str,
    mark: &mut Mark,
    history: Option<&Connection>,
    now: u64,
) {
    let rollout = match fs::canonicalize(path) {
        Ok(file) if file.starts_with(sessions) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if compressed_turn_completed(history, sessions, path, id, &mark.turn) {
                mark.shown_at = Some(now);
            }
            return;
        }
        _ => return,
    };
    let Ok(metadata) = rollout.metadata() else {
        return;
    };
    let Ok(modified) = metadata.modified() else {
        return;
    };
    let stamp = (metadata.len(), modified);
    if mark.checked_file != Some(stamp) {
        if let Ok(done) = codex_rollouts::completed_turn(&rollout, id, &mark.turn) {
            mark.checked_file = Some(stamp);
            mark.shown_at = done.then_some(now);
        }
    }
}

pub(super) struct ObservedOutcome {
    session: String,
    turn: String,
    status: Status,
    // Only history repairs need a matching, still-running Hook snapshot.
    observed_at: Option<u64>,
}

impl ObservedOutcome {
    pub(super) fn into_event(
        self,
        activity: &BTreeMap<String, super::CodexActivity>,
    ) -> Option<super::Event> {
        if let Some(ts) = self.observed_at {
            let active = activity.get(&self.session)?;
            if !active.running
                || active.ts != ts
                || active.turn_id.as_ref().is_some_and(|id| id != &self.turn)
            {
                return None;
            }
        }
        Some(super::Event {
            source: super::Source::Codex,
            session: self.session,
            status: self.status,
            tool_event: false,
            starts_work: false,
            turn_id: Some(self.turn),
            write_completed: false,
            reading_kind: None,
            ts: self.observed_at.unwrap_or_else(timestamp),
        })
    }
}

// Stop/Interrupt can be lost during a client restart or login change. Look up
// only active Hook turns, without holding the activity lock during SQLite I/O.
fn history_outcome(
    state: &Connection,
    history: &Connection,
    session: &str,
    turn: Option<&str>,
    ts: u64,
) -> rusqlite::Result<Option<ObservedOutcome>> {
    let row = |row: &rusqlite::Row<'_>| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, bool>(2)?,
        ))
    };
    let result = if let Some(turn) = turn {
        history
            .prepare_cached(
                "SELECT turn_id, status, error_json IS NULL FROM thread_turns
             WHERE thread_id = ?1 AND turn_id = ?2",
            )?
            .query_row([session, turn], row)
            .optional()?
    } else {
        // With no turn ID, require the latest turn to enclose the event.
        // Timestamps are in whole seconds. A same-second ending is ambiguous.
        history
            .prepare_cached(
                "SELECT turn_id, status, error_json IS NULL FROM
             (SELECT turn_id, status, error_json, started_at, completed_at FROM thread_turns
              WHERE thread_id = ?1 ORDER BY rollout_ordinal DESC LIMIT 1)
             WHERE started_at <= ?2 AND completed_at > ?2",
            )?
            .query_row(rusqlite::params![session, (ts / 1000) as i64], row)
            .optional()?
    };
    let Some((turn, status, no_error)) = result else {
        return Ok(None);
    };
    if !valid_codex_id(&turn) {
        return Ok(None);
    }
    let status = match status.as_str() {
        "interrupted" => Status::Idle,
        "completed" if no_error => {
            // A read or manually marked receipt already has its own list policy.
            // Do not mint a fresh green check for a stale, acknowledged turn.
            let unread = state
                .prepare_cached(
                    "SELECT first_unread_turn IS NOT NULL AND first_unread_turn != ''
                     FROM thread_read_receipts WHERE thread_id = ?1 AND last_published_turn = ?2",
                )?
                .query_row([session, &turn], |r| r.get::<_, bool>(0))
                .optional()?;
            match unread {
                Some(true) => Status::Done,
                Some(false) => Status::Idle,
                None => {
                    // Publication can trail completion. Wait for this turn's receipt,
                    // but never award a green check to a superseded turn.
                    let latest: String = history
                        .prepare_cached(
                            "SELECT turn_id FROM thread_turns WHERE thread_id = ?1
                         ORDER BY rollout_ordinal DESC LIMIT 1",
                        )?
                        .query_row([session], |r| r.get(0))?;
                    if latest == turn {
                        return Ok(None);
                    }
                    Status::Idle
                }
            }
        }
        // Published failures use the existing persistent error path.
        _ => return Ok(None),
    };
    Ok(Some(ObservedOutcome {
        session: session.to_owned(),
        turn,
        status,
        observed_at: Some(ts),
    }))
}

pub(super) fn observe(
    home: &Path,
    stop: mpsc::Receiver<()>,
    outcomes: mpsc::Sender<ObservedOutcome>,
) {
    while !super::get_codex_hook_verified() {
        if stop.recv_timeout(POLL_INTERVAL) != Err(mpsc::RecvTimeoutError::Timeout) {
            return;
        }
    }
    let sqlite = sqlite_home(home);
    let sessions = home.join("sessions");
    let history_path = sqlite.join("thread_history_1.sqlite");
    let mut history = None;
    let mut mode_reader = codex_modes::Modes::default();
    let mut compactions = CompactionCounts::default();
    let mut marks = BTreeMap::new();
    let mut checked_turns = BTreeMap::new();
    let mut recovered_published_turns = false;
    loop {
        if let Some(connection) = state_database(&sqlite).and_then(|db| open_read_only(&db).ok()) {
            if let Ok(sessions) = fs::canonicalize(&sessions) {
                if let Ok(newly_failed) =
                    reconcile_published_turns(&connection, &sessions, &mut checked_turns)
                {
                    if recovered_published_turns {
                        for id in newly_failed {
                            if let Some(failure) = &checked_turns[&id].failure {
                                let _ = outcomes.send(ObservedOutcome {
                                    session: id,
                                    turn: failure.turn.clone(),
                                    status: Status::Error,
                                    observed_at: None,
                                });
                            }
                        }
                    }
                    recovered_published_turns = true;
                }
                if let Ok(receipts) = read_receipts(&connection) {
                    if !receipts.is_empty() && history.is_none() {
                        history = open_read_only(&history_path).ok();
                    }
                    reconcile(
                        &mut marks,
                        receipts,
                        &sessions,
                        history.as_ref(),
                        timestamp(),
                    );
                }
                let checked = completed_codex_threads().lock().unwrap().clone();
                let mut dismissed =
                    read_completed_turns(&connection, &checked, &sessions).unwrap_or_default();
                dismissed.extend(checked.iter().filter_map(|(id, completion)| {
                    let failure = checked_turns.get(id)?.failure.as_ref()?;
                    match completion {
                        CodexCompletion::Turn { turn_id, .. } if *turn_id != failure.turn => None,
                        _ => Some(id.clone()),
                    }
                }));
                if !dismissed.is_empty() {
                    let mut current = completed_codex_threads().lock().unwrap();
                    if remove_checked_completions(&mut current, &checked, &dismissed) {
                        save_completed_codex_threads(&current);
                    }
                }
            }
            let failures: BTreeMap<_, _> = checked_turns
                .iter()
                .filter_map(|(id, checked)| Some((id.clone(), checked.failure.clone()?)))
                .collect();
            let statuses = super::current_codex_thread_statuses(&[], &failures);
            let mut ids = statuses
                .keys()
                .cloned()
                .chain(
                    marks
                        .iter()
                        .filter(|(_, mark)| mark.shown_at.is_some())
                        .map(|(id, _)| id.clone()),
                )
                .collect();
            let threads = read_local_threads(&connection, &ids);
            if let Ok(threads) = &threads {
                ids.retain(|id| threads.get(id) != Some(&LocalThread::Hidden));
            }
            let running = statuses
                .into_iter()
                .filter_map(|(id, (_, status))| {
                    (status == super::CodexThreadStatus::Running && ids.contains(&id)).then_some(id)
                })
                .collect();
            let modes = mode_reader.refresh(&connection, &sessions, &running);
            if !ids.is_empty() && history.is_none() {
                history = open_read_only(&history_path).ok();
            }
            if let Some(log) = &mut history {
                let active: Vec<_> = super::CODEX_ACTIVITY
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|(id, entry)| entry.running && !entry.restored && ids.contains(*id))
                    .map(|(id, entry)| (id.clone(), entry.turn_id.clone(), entry.ts))
                    .collect();
                for (id, turn, ts) in active {
                    if let Ok(Some(end)) =
                        history_outcome(&connection, log, &id, turn.as_deref(), ts)
                    {
                        let _ = outcomes.send(end);
                    }
                }
                if compactions.refresh(log, &ids).is_err() {
                    history = None;
                    compactions = CompactionCounts::default();
                }
            }
            let mut state = unread().lock().unwrap();
            state.marks.clone_from(&marks);
            state.failures = failures;
            state.modes = modes;
            state.compactions.clone_from(&compactions.counts);
            if let Ok(threads) = threads {
                state.threads = threads;
            }
        }
        if stop.recv_timeout(POLL_INTERVAL) != Err(mpsc::RecvTimeoutError::Timeout) {
            break;
        }
    }
    let mut state = unread().lock().unwrap();
    state.marks.clear();
    state.failures.clear();
    state.threads.clear();
    state.compactions.clear();
    state.modes.clear();
}

pub(super) fn snapshot() -> LocalState {
    let state = unread().lock().unwrap();
    let unread = state
        .marks
        .iter()
        .filter_map(|(id, mark)| {
            state.visible_revision(id)?;
            Some(ManualUnread {
                id: id.clone(),
                turn: mark.turn.clone(),
                marked_at: mark.shown_at?,
                title: mark.title.clone(),
            })
        })
        .collect();
    LocalState {
        unread,
        failures: state.failures.clone(),
        threads: state.threads.clone(),
        compactions: state.compactions.clone(),
        modes: state.modes.clone(),
    }
}

pub(super) fn visible_revision(id: &str) -> Option<String> {
    unread()
        .lock()
        .unwrap()
        .visible_revision(id)
        .map(str::to_owned)
}

pub(super) fn dismiss(id: &str, revision: &str) {
    let mut state = unread().lock().unwrap();
    if state.dismiss(id, revision) {
        if let Err(error) = crate::config::write_local_json(&dismissed_path(), &state.dismissed) {
            eprintln!("Could not save dismissed Codex unread marks: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;
    use std::io::Write;

    #[test]
    fn missed_stop_reconciles_the_same_live_turn_without_overwriting_a_retry() {
        use super::super::{
            codex_thread_statuses, normalize, track_codex_activity, CodexThreadStatus,
        };
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, status TEXT, error_json TEXT,
                 started_at INTEGER, completed_at INTEGER, rollout_ordinal INTEGER, PRIMARY KEY(thread_id, turn_id));
             CREATE TABLE thread_read_receipts(thread_id TEXT, last_published_turn TEXT, first_unread_turn TEXT);
             INSERT INTO thread_turns VALUES ('chat','old','completed',NULL,10,20,1),
             ('chat','latest','completed',NULL,30,40,2), ('chat','cancel','interrupted',NULL,5,9,0),
             ('other','latest','inProgress',NULL,30,NULL,2), ('failed','latest','failed','{}',30,40,2);
             INSERT INTO thread_read_receipts VALUES ('chat','latest',NULL);"
        ).unwrap();
        let lookup = |session, turn, at| history_outcome(&db, &db, session, turn, at).unwrap();
        assert!(lookup("other", Some("latest"), 32000).is_none());
        assert!(lookup("failed", Some("latest"), 32000).is_none());
        assert!(lookup("chat", Some("missing"), 32000).is_none());
        assert_eq!(
            lookup("chat", Some("cancel"), 8000).unwrap().status,
            Status::Idle
        );
        assert_eq!(
            lookup("chat", Some("old"), 12000).unwrap().status,
            Status::Idle
        );
        db.execute(
            "UPDATE thread_read_receipts SET last_published_turn='old'",
            [],
        )
        .unwrap();
        assert!(lookup("chat", Some("latest"), 32000).is_none());
        db.execute(
            "UPDATE thread_read_receipts SET last_published_turn='latest'",
            [],
        )
        .unwrap();
        assert!(lookup("chat", None, 40001).is_none());
        assert!(lookup("chat", None, 29000).is_none());
        assert_eq!(lookup("chat", None, 32000).unwrap().status, Status::Idle);

        let hook = |turn, ts| {
            normalize(
                serde_json::json!({
                    "session_id": "chat", "turn_id": turn, "ts": ts
                }),
                Some("codex"),
                Some("UserPromptSubmit"),
            )
            .unwrap()
        };
        let mut active = BTreeMap::new();
        let mut completed = BTreeMap::new();
        track_codex_activity(&mut active, &mut completed, &hook("latest", 32000));
        let read = lookup("chat", Some("latest"), 32000)
            .unwrap()
            .into_event(&active)
            .unwrap();
        assert_eq!(read.status, Status::Idle);
        track_codex_activity(&mut active, &mut completed, &read);
        assert!(codex_thread_statuses(&active, &completed, 41000).is_empty());
        assert!(lookup("chat", Some("latest"), 32000)
            .unwrap()
            .into_event(&active)
            .is_none());

        db.execute(
            "UPDATE thread_read_receipts SET first_unread_turn='latest'",
            [],
        )
        .unwrap();
        let auto = lookup("chat", Some("latest"), 32000).unwrap();
        assert_eq!(auto.status, Status::Done);
        track_codex_activity(&mut active, &mut completed, &hook("retry", 42000));
        assert!(auto.into_event(&active).is_none());
        assert_eq!(
            codex_thread_statuses(&active, &completed, 43000)["chat"].1,
            CodexThreadStatus::Running
        );
        db.execute("UPDATE thread_read_receipts SET first_unread_turn=''", [])
            .unwrap();
        assert_eq!(
            lookup("chat", Some("latest"), 32000).unwrap().status,
            Status::Idle
        );
    }

    #[test]
    fn compaction_counts_restore_history_and_refresh_only_the_affected_chat() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE thread_items (thread_id TEXT, item_type TEXT);
             INSERT INTO thread_items VALUES
                ('first', 'contextCompaction'), ('first', 'contextCompaction'),
                ('first', 'commandExecution'), ('second', 'contextCompaction'),
                ('hidden', 'contextCompaction');",
        )
        .unwrap();
        let mut counts = CompactionCounts::default();
        let ids = BTreeSet::from(["first".into(), "second".into(), "empty".into()]);
        counts.refresh(&mut db, &ids).unwrap();
        assert_eq!(
            counts.counts,
            BTreeMap::from([
                ("empty".into(), 0),
                ("first".into(), 2),
                ("second".into(), 1)
            ])
        );

        db.execute_batch(
            "INSERT INTO thread_items VALUES
                ('second', 'contextCompaction'), ('second', 'contextCompaction'),
                ('first', 'imageView'), ('hidden', 'contextCompaction');",
        )
        .unwrap();
        for _ in 0..2 {
            counts.refresh(&mut db, &ids).unwrap();
            assert_eq!(
                counts.counts,
                BTreeMap::from([
                    ("empty".into(), 0),
                    ("first".into(), 2),
                    ("second".into(), 3)
                ])
            );
        }

        counts
            .refresh(&mut db, &BTreeSet::from(["hidden".into()]))
            .unwrap();
        assert_eq!(counts.counts, BTreeMap::from([("hidden".into(), 2)]));
    }

    #[test]
    fn image_history_reads_new_image_metadata_once_without_reading_contents() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE thread_items (item_type TEXT, thread_id TEXT, turn_id TEXT, created_at_ms INTEGER);
             INSERT INTO thread_items VALUES ('imageView', 'old', 'turn-1', 100);",
        ).unwrap();
        let mut cursor = db
            .query_row("SELECT MAX(rowid) FROM thread_items", [], |row| row.get(0))
            .unwrap();
        db.execute_batch(
            "INSERT INTO thread_items VALUES ('commandExecution', 'chat', 'turn-2', 200);
             INSERT INTO thread_items VALUES ('imageView', 'chat', 'turn-2', 300);",
        )
        .unwrap();
        let images = read_new_image_views(&db, &mut cursor).unwrap();
        assert_eq!(images.len(), 1);
        let image = &images[0];
        assert_eq!(
            (image.session.as_str(), image.turn.as_str(), image.at),
            ("chat", "turn-2", 300)
        );
        assert!(read_new_image_views(&db, &mut cursor).unwrap().is_empty());
    }

    #[test]
    fn only_user_threads_publish_a_completion_from_codex_hooks() {
        use super::super::{apply, filter_codex_completion, normalize, track_codex_activity};
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            r#"CREATE TABLE threads (id TEXT PRIMARY KEY, name TEXT, thread_source TEXT, source TEXT, archived INTEGER);
             INSERT INTO threads VALUES ('chat', NULL, 'user', 'vscode', 0),
               ('review', NULL, 'guardian_review', 'vscode', 0),
               ('child', NULL, NULL, '{"subagent":"review"}', 0),
               ('archive', 'Old chat', 'user', 'vscode', 1);"#,
        ).unwrap();
        let mut activity = BTreeMap::new();
        let mut completed = BTreeMap::new();
        let mut sessions = BTreeMap::new();
        for id in ["missing", "review", "child", "archive", "chat"] {
            for (at, phase) in [(1, "UserPromptSubmit"), (2, "Stop")] {
                let mut event = normalize(
                    serde_json::json!({"session_id": id, "turn_id": "t", "ts": at}),
                    Some("codex"), Some(phase),
                ).unwrap();
                filter_codex_completion(&mut event, |key| {
                    assert_eq!(phase, "Stop");
                    Some(lookup_user_thread(&db, key).unwrap())
                });
                let changed = track_codex_activity(&mut activity, &mut completed, &event);
                assert_eq!(changed, Some(at == 2 && id == "chat"));
                assert!(apply(&mut sessions, event, std::time::Instant::now(), at));
            }
            assert!(!activity[id].running);
            assert_eq!(completed.contains_key(id), id == "chat");
            assert_eq!(
                sessions[&(super::super::Source::Codex, id.to_owned())].state.status,
                if id == "chat" { Status::Done } else { Status::Idle }
            );
        }
    }

    #[test]
    fn local_thread_metadata_finds_names_without_falling_back_to_the_first_message() {
        let connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(
            r#"CREATE TABLE threads (id TEXT PRIMARY KEY, name TEXT, thread_source TEXT, source TEXT, title TEXT, archived INTEGER);
             INSERT INTO threads VALUES ('user', '  Real chat  ', 'user', 'vscode', 'First message', 0);
             INSERT INTO threads VALUES ('new', ' ', 'user', 'vscode', 'First message', 0);
             INSERT INTO threads VALUES ('review', 'Internal reviewer', 'guardian_review', 'vscode', 'Review', 0);
             INSERT INTO threads VALUES ('subagent', 'Nested agent', NULL, '{"subagent":"review"}', NULL, 0);
             INSERT INTO threads VALUES ('archived', 'Previously visible chat', 'user', 'vscode', 'Previous title', 1);"#,
        ).unwrap();
        let ids = ["user", "new", "review", "subagent", "archived", "missing"].map(str::to_owned);
        assert_eq!(
            read_local_threads(&connection, &BTreeSet::from(ids)).unwrap(),
            BTreeMap::from([
                ("user".into(), LocalThread::User(Some("Real chat".into()))),
                ("new".into(), LocalThread::User(None)),
                ("review".into(), LocalThread::Hidden),
                ("subagent".into(), LocalThread::Hidden),
                ("archived".into(), LocalThread::Hidden),
            ])
        );
        connection
            .execute("UPDATE threads SET name = 'New chat' WHERE id = 'new'", [])
            .unwrap();
        assert_eq!(
            read_local_threads(&connection, &BTreeSet::from(["new".into()])).unwrap()["new"],
            LocalThread::User(Some("New chat".into()))
        );
    }

    #[test]
    fn codex_read_receipt_clears_only_the_acknowledged_completion() {
        let connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(
            "CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT);
             CREATE TABLE thread_read_receipts (thread_id TEXT PRIMARY KEY, first_unread_turn TEXT, last_published_turn TEXT);
             INSERT INTO threads VALUES ('chat', ''), ('unseen', '');
             INSERT INTO thread_read_receipts VALUES ('chat', NULL, 'previous');",
        ).unwrap();
        let sessions = Path::new("sessions");
        let checked = BTreeMap::from([
            (
                "chat".into(),
                CodexCompletion::Turn {
                    at: 10,
                    turn_id: "turn".into(),
                },
            ),
            (
                "unseen".into(),
                CodexCompletion::Turn {
                    at: 11,
                    turn_id: "unseen-turn".into(),
                },
            ),
        ]);
        assert!(read_completed_turns(&connection, &checked, sessions)
            .unwrap()
            .is_empty());
        connection.execute(
            "UPDATE thread_read_receipts SET first_unread_turn='turn', last_published_turn='turn'",
            [],
        ).unwrap();
        assert!(read_completed_turns(&connection, &checked, sessions)
            .unwrap()
            .is_empty());
        connection
            .execute("UPDATE thread_read_receipts SET first_unread_turn=NULL", [])
            .unwrap();

        let read = read_completed_turns(&connection, &checked, sessions).unwrap();
        assert_eq!(read, ["chat"]);
        let mut current = checked.clone();
        assert!(remove_checked_completions(&mut current, &checked, &read));
        assert_eq!(current.into_keys().collect::<Vec<_>>(), ["unseen"]);

        let newer = CodexCompletion::Turn {
            at: 12,
            turn_id: "next".into(),
        };
        let mut current = BTreeMap::from([("chat".into(), newer.clone())]);
        assert!(!remove_checked_completions(&mut current, &checked, &read));
        assert_eq!(current["chat"], newer);
    }

    #[test]
    fn published_turn_failure_is_restored_even_when_read_and_cleared_by_a_later_success() {
        let path = std::env::temp_dir().join(format!(
            "kurofufu-published-{}-{}",
            std::process::id(),
            timestamp()
        ));
        fs::create_dir_all(&path).unwrap();
        let sessions = fs::canonicalize(&path).unwrap();
        let rollout = sessions.join("rollout-chat.jsonl");
        let mut file = fs::File::create(&rollout).unwrap();
        writeln!(
            file,
            r#"{{"type":"session_meta","payload":{{"id":"chat","source":"vscode"}}}}"#
        )
        .unwrap();
        writeln!(file, r#"{{"type":"event_msg","payload":{{"type":"task_complete","turn_id":"failed","error":{{"message":"test","codex_error_info":"other"}}}}}}"#).unwrap();

        let connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(
            "CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, archived INTEGER);
             CREATE TABLE thread_read_receipts (thread_id TEXT PRIMARY KEY, first_unread_turn TEXT, last_published_turn TEXT);
             INSERT INTO thread_read_receipts VALUES ('chat', 'failed', 'failed');",
        ).unwrap();
        connection
            .execute(
                "INSERT INTO threads VALUES ('chat', ?1, 0)",
                [rollout.to_str().unwrap()],
            )
            .unwrap();

        let mut checked = BTreeMap::new();
        assert_eq!(
            reconcile_published_turns(&connection, &sessions, &mut checked).unwrap(),
            ["chat"]
        );
        assert_eq!(checked["chat"].failure.as_ref().unwrap().turn, "failed");
        connection
            .execute("UPDATE thread_read_receipts SET first_unread_turn=NULL", [])
            .unwrap();
        assert!(
            reconcile_published_turns(&connection, &sessions, &mut checked)
                .unwrap()
                .is_empty()
        );
        assert_eq!(checked["chat"].failure.as_ref().unwrap().turn, "failed");
        assert!(!codex_rollouts::completed_turn(&rollout, "chat", "failed").unwrap());

        connection
            .execute("UPDATE threads SET archived=1", [])
            .unwrap();
        assert!(
            reconcile_published_turns(&connection, &sessions, &mut checked)
                .unwrap()
                .is_empty()
        );
        assert!(!checked.contains_key("chat"));
        assert!(
            reconcile_published_turns(&connection, &sessions, &mut BTreeMap::new())
                .unwrap()
                .is_empty()
        );
        connection
            .execute("UPDATE threads SET archived=0", [])
            .unwrap();
        assert_eq!(
            reconcile_published_turns(&connection, &sessions, &mut checked).unwrap(),
            ["chat"]
        );

        connection
            .execute(
                "UPDATE thread_read_receipts SET first_unread_turn='', last_published_turn='fixed'",
                [],
            )
            .unwrap();
        writeln!(file, r#"{{"type":"event_msg","payload":{{"type":"task_complete","turn_id":"fixed","error":null}}}}"#).unwrap();
        assert!(
            reconcile_published_turns(&connection, &sessions, &mut checked)
                .unwrap()
                .is_empty()
        );
        assert!(checked["chat"].terminal);
        assert!(checked["chat"].failure.is_none());
        assert!(codex_rollouts::completed_turn(&rollout, "chat", "fixed").unwrap());

        drop(file);
        fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn compressed_manual_unread_requires_a_matching_successful_turn() {
        let dir = std::env::temp_dir().join(format!(
            "kurofufu-zst-{}-{}",
            std::process::id(),
            timestamp()
        ));
        fs::create_dir_all(&dir).unwrap();
        let sessions = fs::canonicalize(&dir).unwrap();
        let rollout = sessions.join("old.jsonl");
        let history = Connection::open_in_memory().unwrap();
        history.execute_batch(
            "CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, status TEXT, error_json TEXT);
             INSERT INTO thread_turns VALUES ('old','ok','completed',NULL),
             ('old','fail','failed',NULL), ('old','partial','completed','{}'),
             ('other','different','completed',NULL);"
        ).unwrap();
        let receipt = |turn: &str| {
            vec![Receipt {
                id: "old".into(),
                revision: "revision".into(),
                turn: turn.into(),
                rollout: rollout.clone(),
                title: "demo".into(),
            }]
        };
        let mut state = Unread::default();
        reconcile(
            &mut state.marks,
            receipt("ok"),
            &sessions,
            Some(&history),
            1,
        );
        assert_eq!(state.visible_revision("old"), None);
        fs::write(rollout.with_extension("jsonl.zst"), b"compressed").unwrap();
        reconcile(&mut state.marks, receipt("ok"), &sessions, None, 2);
        assert_eq!(state.visible_revision("old"), None);
        for turn in ["fail", "partial", "different", "missing"] {
            reconcile(
                &mut state.marks,
                receipt(turn),
                &sessions,
                Some(&history),
                3,
            );
            assert_eq!(state.visible_revision("old"), None);
        }
        reconcile(
            &mut state.marks,
            receipt("ok"),
            &sessions,
            Some(&history),
            4,
        );
        assert_eq!(state.visible_revision("old"), Some("revision"));
        assert!(state.dismiss("old", "revision"));
        reconcile(
            &mut state.marks,
            receipt("ok"),
            &sessions,
            Some(&history),
            5,
        );
        assert_eq!(state.visible_revision("old"), None);
        reconcile(&mut state.marks, vec![], &sessions, Some(&history), 6);
        assert!(state.marks.is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn manual_unread_brings_back_completed_sessions_once_per_revision() {
        let path = std::env::temp_dir().join(format!(
            "kurofufu-unread-{}-{}",
            std::process::id(),
            timestamp()
        ));
        let sessions = path.join("sessions");
        fs::create_dir_all(&sessions).unwrap();
        let database = path.join("state_5.sqlite");
        let connection = Connection::open(&database).unwrap();
        connection.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, title TEXT, archived INTEGER);
             CREATE TABLE thread_read_receipts (thread_id TEXT PRIMARY KEY, first_unread_turn TEXT, revision TEXT, last_published_turn TEXT);",
        ).unwrap();

        for (id, unread_at, marker, archived) in [
            ("manual", Some(""), Some("task_complete"), 0),
            ("automatic", Some("turn"), Some("task_complete"), 0),
            ("archived", Some(""), Some("task_complete"), 1),
            ("failed", Some(""), Some("turn_aborted"), 0),
            ("still-running", Some(""), None, 0),
        ] {
            let rollout = sessions.join(format!("rollout-{id}.jsonl"));
            let mut file = fs::File::create(&rollout).unwrap();
            writeln!(file, "{{\"type\":\"session_meta\",\"payload\":{{\"id\":\"{id}\",\"source\":\"vscode\"}}}}").unwrap();
            writeln!(file, "{{\"type\":\"event_msg\",\"payload\":{{\"type\":\"task_started\",\"turn_id\":\"turn\"}}}}").unwrap();
            if let Some(marker) = marker {
                writeln!(file, "{{\"type\":\"event_msg\",\"payload\":{{\"type\":\"{marker}\",\"turn_id\":\"turn\"}}}}").unwrap();
            }
            connection
                .execute(
                    "INSERT INTO threads VALUES (?1, ?2, ?3, ?4)",
                    params![id, rollout.to_str().unwrap(), id, archived],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO thread_read_receipts VALUES (?1, ?2, 'revision-one', 'turn')",
                    params![id, unread_at],
                )
                .unwrap();
        }

        let sessions = fs::canonicalize(sessions).unwrap();
        let reader = open_read_only(&database).unwrap();
        let legacy: BTreeMap<String, CodexCompletion> =
            serde_json::from_str(r#"{"manual":10,"still-running":10}"#).unwrap();
        let mut state = Unread::default();
        reconcile(
            &mut state.marks,
            read_receipts(&reader).unwrap(),
            &sessions,
            None,
            10,
        );
        assert_eq!(state.visible_revision("manual"), Some("revision-one"));
        assert_eq!(state.marks["manual"].shown_at, Some(10));
        assert_eq!(state.visible_revision("automatic"), None);
        assert_eq!(state.visible_revision("archived"), None);
        assert_eq!(state.visible_revision("failed"), None);
        assert_eq!(state.visible_revision("still-running"), None);

        assert!(state.dismiss("manual", "revision-one"));
        let dismissed = serde_json::to_vec(&state.dismissed).unwrap();
        let mut state = Unread {
            dismissed: serde_json::from_slice(&dismissed).unwrap(),
            ..Unread::default()
        };
        reconcile(
            &mut state.marks,
            read_receipts(&reader).unwrap(),
            &sessions,
            None,
            20,
        );
        assert_eq!(state.visible_revision("manual"), None);

        connection
            .execute(
                "UPDATE thread_read_receipts SET revision='revision-two' WHERE thread_id='manual'",
                [],
            )
            .unwrap();
        reconcile(
            &mut state.marks,
            read_receipts(&reader).unwrap(),
            &sessions,
            None,
            30,
        );
        assert_eq!(state.visible_revision("manual"), Some("revision-two"));
        assert_eq!(state.marks["manual"].shown_at, Some(30));
        assert!(!state.dismiss("manual", "revision-one"));

        connection
            .execute(
                "UPDATE thread_read_receipts SET first_unread_turn=NULL WHERE thread_id IN ('manual','still-running')",
                [],
            )
            .unwrap();
        reconcile(
            &mut state.marks,
            read_receipts(&reader).unwrap(),
            &sessions,
            None,
            40,
        );
        assert_eq!(state.visible_revision("manual"), None);
        assert_eq!(
            read_completed_turns(&reader, &legacy, &sessions).unwrap(),
            ["manual"]
        );

        drop(reader);
        drop(connection);
        fs::remove_dir_all(path).unwrap();
    }
}
