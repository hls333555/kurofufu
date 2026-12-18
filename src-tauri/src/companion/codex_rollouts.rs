use super::{valid_codex_id, Status};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::fs::{self, DirEntry, File};
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const RECENT: Duration = Duration::from_secs(2 * 60 * 60);
const HEADER_BYTES: u64 = 64 * 1024;
const SCAN_CHUNK_BYTES: usize = 256 * 1024;
const MAX_LIFECYCLE_LINE_BYTES: usize = 64 * 1024;

pub(super) struct RunningTurn {
    pub session: String,
    pub turn_id: String,
    pub modified_ms: u64,
    path: PathBuf,
    last_read: (SystemTime, u64),
    complete_through: u64,
}

#[derive(Deserialize)]
struct SessionHeader {
    #[serde(rename = "type")]
    kind: String,
    payload: SessionMetadata,
}

#[derive(Deserialize)]
struct SessionMetadata {
    id: String,
    thread_source: Option<String>,
    source: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct RolloutEvent<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    #[serde(borrow)]
    payload: Lifecycle<'a>,
}

#[derive(Deserialize)]
struct Lifecycle<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    turn_id: Option<&'a str>,
    error: Option<serde::de::IgnoredAny>,
}

impl Lifecycle<'_> {
    fn status(&self) -> Option<Status> {
        Some(match self.kind {
            "task_started" | "turn_started" => Status::Running,
            "task_complete" | "turn_complete" if self.error.is_some() => Status::Error,
            "task_complete" | "turn_complete" => Status::Done,
            "turn_failed" | "task_failed" => Status::Error,
            "turn_aborted" | "task_aborted" => Status::Idle,
            _ => return None,
        })
    }
}

fn entries(path: &Path) -> impl Iterator<Item = DirEntry> {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
}

fn directories(path: &Path) -> impl Iterator<Item = PathBuf> {
    entries(path)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.path())
}

fn rollout_entries(sessions: &Path) -> impl Iterator<Item = DirEntry> {
    directories(sessions)
        .flat_map(|year| directories(&year))
        .flat_map(|month| directories(&month))
        .flat_map(|day| entries(&day))
        .filter(|entry| {
            let filename = entry.file_name();
            filename
                .to_str()
                .is_some_and(|name| name.starts_with("rollout-") && name.ends_with(".jsonl"))
                && entry.file_type().is_ok_and(|kind| kind.is_file())
        })
}

pub(super) fn recover(sessions: &Path, now: SystemTime) -> Vec<RunningTurn> {
    let mut running = BTreeMap::<String, RunningTurn>::new();
    for turn in rollout_entries(sessions).filter_map(|entry| recover_entry(entry, now)) {
        if running
            .get(&turn.session)
            .is_none_or(|current| current.modified_ms < turn.modified_ms)
        {
            running.insert(turn.session.clone(), turn);
        }
    }
    running.into_values().collect()
}

fn recover_entry(entry: DirEntry, now: SystemTime) -> Option<RunningTurn> {
    let metadata = entry.metadata().ok()?;
    let modified = metadata.modified().ok()?;
    if now.duration_since(modified).unwrap_or_default() > RECENT {
        return None;
    }
    let path = entry.path();
    let mut file = File::open(&path).ok()?;
    let session = read_session_id(&mut file)?;
    let tail = read_tail(&mut file, 0, metadata.len(), None).ok()?;
    let (Some(turn_id), Status::Running) = tail.lifecycle? else {
        return None;
    };
    Some(RunningTurn {
        session,
        turn_id,
        modified_ms: modified
            .min(now)
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_millis() as u64,
        path,
        last_read: (modified, metadata.len()),
        complete_through: tail.complete_through,
    })
}

pub(super) fn read_session_id(file: &mut File) -> Option<String> {
    let mut header = Vec::new();
    BufReader::new(file.take(HEADER_BYTES))
        .read_until(b'\n', &mut header)
        .ok()?;
    let header: SessionHeader = serde_json::from_slice(&header).ok()?;
    let meta = header.payload;
    (header.kind == "session_meta"
        && valid_codex_id(&meta.id)
        && meta
            .thread_source
            .as_deref()
            .is_none_or(|source| source == "user")
        && meta
            .source
            .as_ref()
            .is_none_or(|source| source.get("subagent").is_none()))
    .then_some(meta.id)
}

struct TurnTail {
    lifecycle: Option<(Option<String>, Status)>,
    complete_through: u64,
}

fn lifecycle_event(line: &[u8]) -> Option<RolloutEvent<'_>> {
    // Only the event envelope can contain lifecycle markers. Avoid deserializing tool output.
    const TAG: &[u8] = b"\"event_msg\"";
    if !line
        .windows(TAG.len())
        .take(128)
        .any(|window| window == TAG)
    {
        return None;
    }
    let event: RolloutEvent<'_> = serde_json::from_slice(line).ok()?;
    (event.kind == "event_msg").then_some(event)
}

pub(super) fn completed_turn(path: &Path, session: &str, turn_id: &str) -> io::Result<bool> {
    let mut file = File::open(path)?;
    if read_session_id(&mut file).as_deref() != Some(session) {
        return Ok(false);
    }
    let len = file.metadata()?.len();
    let mut completed = false;
    scan_reverse_lines(&mut file, 0, len, |line| {
        let Some(event) = lifecycle_event(line) else {
            return false;
        };
        if event.payload.turn_id != Some(turn_id) {
            return false;
        }
        let Some(status) = event.payload.status() else {
            return false;
        };
        completed = status == Status::Done;
        true
    })?;
    Ok(completed)
}

pub(super) fn latest_completed_turn(path: &Path, session: &str, turn_id: &str) -> io::Result<bool> {
    Ok(latest_turn_status(path, session, turn_id)? == Some(Status::Done))
}

pub(super) fn latest_turn_status(
    path: &Path,
    session: &str,
    turn_id: &str,
) -> io::Result<Option<Status>> {
    let mut file = File::open(path)?;
    if read_session_id(&mut file).as_deref() != Some(session) {
        return Ok(None);
    }
    let len = file.metadata()?.len();
    let mut outcome = None;
    // The latest published outcome is near the end even when the conversation is large.
    scan_reverse_lines(
        &mut file,
        len.saturating_sub(SCAN_CHUNK_BYTES as u64),
        len,
        |line| {
            let Some(event) = lifecycle_event(line) else {
                return false;
            };
            let Some(status) = event.payload.status() else {
                return false;
            };
            if event.payload.turn_id == Some(turn_id) {
                outcome = Some(status);
            }
            true
        },
    )?;
    Ok(outcome)
}

fn read_tail(
    file: &mut File,
    from: u64,
    len: u64,
    watched_id: Option<&str>,
) -> io::Result<TurnTail> {
    let mut lifecycle = None;
    let mut endings: Vec<(Option<String>, Status)> = Vec::new();
    let complete_through = scan_reverse_lines(file, from, len, |line| {
        let Some(event) = lifecycle_event(line) else {
            return false;
        };
        let id = event.payload.turn_id.filter(|id| valid_codex_id(id));
        let Some(status) = event.payload.status() else {
            return false;
        };
        if status == Status::Running {
            if id.is_some() {
                let status = endings
                    .iter()
                    .find(|(end, _)| end.is_none() || end.as_deref() == id)
                    .map_or(Status::Running, |(_, status)| *status);
                lifecycle = Some((id.map(str::to_owned), status));
                return true;
            }
            return false;
        }
        if watched_id.is_none() || id.is_none() || id == watched_id {
            endings.push((id.map(str::to_owned), status));
        }
        false
    })?;
    Ok(TurnTail {
        lifecycle: lifecycle.or_else(|| endings.into_iter().next()),
        complete_through,
    })
}

pub(super) fn scan_reverse_lines(
    file: &mut File,
    from: u64,
    len: u64,
    mut visit: impl FnMut(&[u8]) -> bool,
) -> io::Result<u64> {
    let mut end = len;
    let mut bytes = vec![0; SCAN_CHUNK_BYTES];
    // `None` discards an unfinished final line or a line too large to be a lifecycle event.
    let mut pending: Option<Vec<u8>> = None;
    let mut complete_through = None;
    while end > from {
        let start = end.saturating_sub(SCAN_CHUNK_BYTES as u64).max(from);
        let chunk = &mut bytes[..(end - start) as usize];
        file.seek(SeekFrom::Start(start))?;
        file.read_exact(chunk)?;
        end = start;
        let mut lines = chunk.rsplit(|&byte| byte == b'\n').peekable();
        let right = lines.next().unwrap_or_default();
        if let Some(rest) = pending
            .take()
            .filter(|rest| right.len() + rest.len() <= MAX_LIFECYCLE_LINE_BYTES)
        {
            let mut line = Vec::with_capacity(right.len() + rest.len());
            line.extend_from_slice(right);
            line.extend_from_slice(&rest);
            pending = Some(line);
        }
        if lines.peek().is_some() {
            let checkpoint =
                *complete_through.get_or_insert(start + (chunk.len() - right.len()) as u64);
            if pending.take().is_some_and(|line| visit(&line)) {
                return Ok(checkpoint);
            }
            while let Some(line) = lines.next() {
                if line.len() > MAX_LIFECYCLE_LINE_BYTES {
                    continue;
                }
                if lines.peek().is_none() && start > from {
                    pending = Some(line.to_vec());
                } else if visit(line) {
                    return Ok(checkpoint);
                }
            }
        } else if start == from && pending.as_deref().is_some_and(&mut visit) {
            break;
        }
    }
    Ok(complete_through.unwrap_or(from))
}

impl RunningTurn {
    pub(super) fn ending(&mut self) -> io::Result<Option<Status>> {
        let mut file = match File::open(&self.path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Some(Status::Idle)),
            Err(error) => return Err(error),
        };
        let metadata = file.metadata()?;
        let current = (metadata.modified()?, metadata.len());
        if current == self.last_read {
            return Ok(None);
        }
        let from = if current.1 > self.last_read.1 {
            self.complete_through
        } else {
            0
        };
        let tail = read_tail(&mut file, from, current.1, Some(&self.turn_id))?;
        self.last_read = current;
        self.complete_through = tail.complete_through;
        Ok(match tail.lifecycle {
            Some((Some(id), _)) if id != self.turn_id => Some(Status::Idle),
            Some((_, status)) if status != Status::Running => Some(status),
            _ => None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::companion::{
        codex_thread_statuses, restore_codex_turn, track_codex_activity, CodexCompletion,
        CodexThreadStatus, Event, Source,
    };
    use std::io::Write;

    #[test]
    fn startup_finds_each_turn_beyond_the_old_tail_limit_and_polls_only_new_records() {
        let start = SystemTime::now();
        let temp = std::env::temp_dir().join(format!(
            "kurofufu-large-rollouts-{}-{}",
            std::process::id(),
            start.duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let day = temp.join("2026/01/01");
        fs::create_dir_all(&day).unwrap();
        for (id, extra) in [
            ("one", 0),
            ("two", 3 * 1024 * 1024),
            ("three", 8 * 1024 * 1024),
        ] {
            let mut file = File::create(day.join(format!("rollout-{id}.jsonl"))).unwrap();
            writeln!(file, "{{\"type\":\"session_meta\",\"payload\":{{\"id\":\"{id}\",\"source\":\"vscode\"}}}}").unwrap();
            writeln!(file, "{{\"type\":\"event_msg\",\"payload\":{{\"type\":\"task_started\",\"turn_id\":\"{id}-turn\"}}}}").unwrap();
            write!(
                file,
                "{{\"type\":\"response_item\",\"payload\":{{\"content\":\""
            )
            .unwrap();
            file.write_all(&vec![b'x'; extra]).unwrap();
            writeln!(file, "\"}}}}").unwrap();
        }
        let mut turns = recover(&temp, SystemTime::now());
        assert_eq!(
            turns
                .iter()
                .map(|turn| turn.session.as_str())
                .collect::<Vec<_>>(),
            ["one", "three", "two"]
        );
        let turn = turns
            .iter_mut()
            .find(|turn| turn.session == "three")
            .unwrap();
        let initial_checkpoint = turn.complete_through;
        assert!(initial_checkpoint > 8 * 1024 * 1024);
        let mut append = File::options().append(true).open(&turn.path).unwrap();
        writeln!(append, "{{\"type\":\"event_msg\",\"payload\":{{\"type\":\"turn_aborted\",\"turn_id\":\"older-turn\"}}}}").unwrap();
        assert_eq!(turn.ending().unwrap(), None);
        assert!(turn.complete_through > initial_checkpoint);
        writeln!(append, "{{\"type\":\"event_msg\",\"payload\":{{\"type\":\"task_complete\",\"turn_id\":\"three-turn\"}}}}").unwrap();
        assert_eq!(turn.ending().unwrap(), Some(Status::Done));
        drop(append);
        fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn startup_recovers_the_open_turn_and_observes_completion_without_hooks() {
        let start = SystemTime::now();
        let temp = std::env::temp_dir().join(format!(
            "kurofufu-rollout-{}-{}",
            std::process::id(),
            start.duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        // The chat can have started months ago. Resuming it updates the file in its original directory.
        let day = temp.join("2026/01/01");
        fs::create_dir_all(&day).unwrap();
        let running = day.join("rollout-running.jsonl");
        fs::write(&running, concat!(
            "{\"type\":\"session_meta\",\"payload\":{\"id\":\"chat\",\"source\":\"vscode\",\"thread_source\":\"user\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\",\"turn_id\":\"old\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_complete\",\"turn_id\":\"old\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\",\"turn_id\":\"current\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"item_completed\",\"turn_id\":\"current\",\"item\":{\"type\":\"AgentMessage\",\"id\":\"question\",\"delivery\":\"async\"}}}\n",
            "{\"type\":\"response_item\",\"payload\":{\"type\":\"message\",\"content\":\"ignored\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"turn_aborted\",\"turn_id\":\"old\"}}\n",
        )).unwrap();
        fs::write(day.join("rollout-done.jsonl"), concat!(
            "{\"type\":\"session_meta\",\"payload\":{\"id\":\"done\",\"source\":\"cli\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\",\"turn_id\":\"current\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_complete\",\"turn_id\":\"current\"}}\n",
        )).unwrap();
        fs::write(day.join("rollout-agent.jsonl"), concat!(
            "{\"type\":\"session_meta\",\"payload\":{\"id\":\"agent\",\"source\":{\"subagent\":\"review\"}}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\",\"turn_id\":\"current\"}}\n",
        )).unwrap();
        fs::write(day.join("rollout-cancelled.jsonl"), concat!(
            "{\"type\":\"session_meta\",\"payload\":{\"id\":\"cancelled\",\"source\":\"cli\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\",\"turn_id\":\"current\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"turn_aborted\",\"turn_id\":\"current\"}}\n",
        )).unwrap();

        let mut turns = recover(&temp, SystemTime::now());
        assert_eq!(turns.len(), 1);
        assert!(recover(&temp, SystemTime::now() + RECENT + Duration::from_secs(1)).is_empty());
        let turn = &mut turns[0];
        assert_eq!((&*turn.session, &*turn.turn_id), ("chat", "current"));

        let mut activity = BTreeMap::new();
        let mut completed = BTreeMap::from([(
            "chat".into(),
            CodexCompletion::Timestamp(turn.modified_ms - 1),
        )]);
        assert!(restore_codex_turn(&mut activity, &mut completed, turn));
        assert!(completed.is_empty());
        assert_eq!(
            codex_thread_statuses(&activity, &completed, turn.modified_ms)["chat"].1,
            CodexThreadStatus::Running
        );

        let mut append = File::options().append(true).open(&running).unwrap();
        write!(append, "{{\"type\":\"event_msg\",\"payload\":{{\"type\":\"task_complete\",\"turn_id\":\"current\"}}}}").unwrap();
        assert_eq!(
            turn.ending().unwrap(),
            None,
            "a partial write needs a line terminator"
        );
        writeln!(append).unwrap();
        assert_eq!(turn.ending().unwrap(), Some(Status::Done));

        let done = Event {
            source: Source::Codex,
            session: turn.session.clone(),
            status: Status::Done,
            tool_event: false,
            starts_work: false,
            turn_id: Some(turn.turn_id.clone()),
            write_completed: false,
            reading_kind: None,
            ts: turn.modified_ms + 1,
        };
        assert_eq!(
            track_codex_activity(&mut activity, &mut completed, &done),
            Some(true)
        );
        assert!(
            !restore_codex_turn(&mut activity, &mut completed, turn),
            "a late startup scan cannot revive a finished turn"
        );
        assert!(
            !restore_codex_turn(&mut BTreeMap::new(), &mut completed, turn),
            "a newer persisted completion wins"
        );
        assert_eq!(
            codex_thread_statuses(&activity, &completed, done.ts)["chat"].1,
            CodexThreadStatus::Completed
        );
        drop(append);
        fs::remove_dir_all(temp).unwrap();
    }
}
