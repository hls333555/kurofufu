//! Per-thread display hints. Never infer speed from a model name or account default.
use memchr::{memchr, memmem, memrchr};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom},
    ops::Range,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Effort {
    Ultra,
    Persistent,
}

#[derive(Clone, Copy, Default)]
pub(super) struct Mode {
    pub effort: Option<Effort>,
    pub fast: bool,
}

#[derive(Deserialize)]
struct Envelope<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    #[serde(borrow)]
    payload: Applied<'a>,
}

#[derive(Deserialize)]
struct Applied<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    thread_id: &'a str,
    #[serde(borrow)]
    thread_settings: Settings<'a>,
}

#[derive(Deserialize)]
struct Settings<'a> {
    service_tier: Option<&'a str>,
}

fn speed(line: &[u8], id: &str) -> Option<bool> {
    let event: Envelope = serde_json::from_slice(line).ok()?;
    let applied = event.payload;
    if event.kind != "event_msg"
        || applied.kind != "thread_settings_applied"
        || applied.thread_id != id
    {
        return None;
    }
    Some(matches!(
        applied.thread_settings.service_tier,
        Some("priority" | "fast")
    ))
}

struct Cursor {
    path: PathBuf,
    created: Option<SystemTime>,
    modified: SystemTime,
    len: u64,
    through: u64,
    fast: bool,
    // An unresolved part of the rollout, searched newest first across polls.
    pending: Option<Range<u64>>,
}

// The common path reads just the append. Reuse one buffer for all sessions.
// A poll processes at most one fresh and one older page per session.
const PAGE: u64 = 512 * 1024;
const MAX_LINE: usize = 64 * 1024;
static TAG: std::sync::LazyLock<memmem::Finder<'static>> =
    std::sync::LazyLock::new(|| memmem::Finder::new(b"\"thread_settings_applied\""));

struct Page {
    found: Option<bool>,
    through: u64,
    pending: Option<Range<u64>>,
}

fn read_page(file: &mut File, id: &str, range: Range<u64>, buf: &mut Vec<u8>) -> io::Result<Page> {
    let start = range.start.max(range.end.saturating_sub(PAGE));
    buf.resize((range.end - start) as usize, 0);
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(buf)?;
    let complete = memrchr(b'\n', buf).map_or(0, |i| i + 1);
    // Never parse a suffix as a complete record. Include the line spanning
    // the left edge in the older page, even if the marker itself was split.
    let (left, pending) = if start > range.start {
        let left = memchr(b'\n', buf).map_or(buf.len(), |i| i + 1);
        (
            left,
            Some(range.start..start + left.min(MAX_LINE + 1) as u64),
        )
    } else {
        (0, None)
    };
    let lines = buf.get(left..complete).unwrap_or_default();
    // Reuse the substring matcher. Only decode candidate records,
    // keeping the last valid setting for the requested thread.
    let mut found = None;
    let mut next = 0;
    for pos in TAG.find_iter(lines) {
        if pos < next {
            continue;
        }
        let begin = memrchr(b'\n', &lines[..pos]).map_or(0, |i| i + 1);
        let Some(offset) = memchr(b'\n', &lines[pos..]) else {
            break;
        };
        let end = pos + offset;
        next = end + 1;
        if end - begin <= MAX_LINE {
            if let Some(enabled) = speed(&lines[begin..end], id) {
                found = Some(enabled);
            }
        }
    }
    Ok(Page {
        found,
        through: start + complete as u64,
        pending,
    })
}

fn read_speed(
    path: PathBuf,
    id: &str,
    old: Option<&Cursor>,
    buf: &mut Vec<u8>,
) -> io::Result<Cursor> {
    let mut file = File::open(&path)?;
    let meta = file.metadata()?;
    let len = meta.len();
    let created = meta.created().ok();
    let modified = meta.modified()?;
    let previous = old.filter(|c| {
        c.path == path
            && c.created == created
            && (c.len < len || (c.len == len && c.modified == modified))
    });
    let mut through = previous.map_or(0, |c| c.through);
    let mut fast = previous.is_some_and(|c| c.fast);
    let mut pending = previous.and_then(|c| c.pending.clone());
    if previous.is_none_or(|c| c.len < len) {
        let page = read_page(&mut file, id, through..len, buf)?;
        // Keep enough of an unfinished line to reject oversized records.
        through = page.through.max(len.saturating_sub(MAX_LINE as u64 + 1));
        if let Some(enabled) = page.found {
            fast = enabled;
            pending = None;
        } else if let Some(older) = page.pending {
            // A second burst may overlap an unfinished search. Never drop
            // the remaining history, or let it override a newer setting.
            pending = Some(pending.map_or(older.start, |r| r.start)..older.end);
        }
    }
    if let Some(range) = pending {
        let page = read_page(&mut file, id, range, buf)?;
        fast = page.found.unwrap_or(fast);
        pending = page.pending;
    }
    Ok(Cursor {
        path,
        created,
        modified,
        len,
        through,
        fast,
        pending,
    })
}

#[derive(Default)]
pub(super) struct Modes {
    cursors: BTreeMap<String, Cursor>,
    buffer: Vec<u8>,
}

impl Modes {
    fn fast(&mut self, sessions: &Path, id: &str, path: &Path) -> Option<bool> {
        let path = fs::canonicalize(path).ok()?;
        if !path.starts_with(sessions) || path.extension()? != "jsonl" {
            return None;
        }
        let meta = path.metadata().ok()?;
        if !meta.is_file() {
            return None;
        }
        let old = self.cursors.get(id);
        if let Some(cursor) = old {
            if cursor.pending.is_none()
                && cursor.path == path
                && cursor.len == meta.len()
                && cursor.modified == meta.modified().ok()?
                && cursor.created == meta.created().ok()
            {
                return Some(cursor.fast);
            }
        }
        let cursor = read_speed(path, id, old, &mut self.buffer).ok()?;
        let fast = cursor.fast;
        self.cursors.insert(id.to_owned(), cursor);
        Some(fast)
    }

    pub(super) fn refresh(
        &mut self,
        db: &Connection,
        sessions: &Path,
        running: &BTreeSet<String>,
    ) -> BTreeMap<String, Mode> {
        // Keep bounded checkpoints between turns. Only running threads are
        // polled or published, so an idle thread never causes background I/O.
        if self.cursors.len() > running.len() + 32 {
            self.cursors.retain(|id, _| running.contains(id));
        }
        let mut modes = BTreeMap::new();
        if running.is_empty() {
            return modes;
        }
        let Ok(mut query) = db.prepare(
            "SELECT reasoning_effort, rollout_path FROM threads WHERE id=?1 AND archived=0",
        ) else {
            return modes;
        };
        let root = fs::canonicalize(sessions).ok();
        for id in running {
            let Ok(Some((effort, path))) = query
                .query_row([id], |row| {
                    Ok((
                        row.get::<_, Option<String>>(0)?,
                        row.get::<_, Option<String>>(1)?,
                    ))
                })
                .optional()
            else {
                continue;
            };
            let effort = match effort.as_deref() {
                Some("ultra") => Some(Effort::Ultra),
                Some("persistent") => Some(Effort::Persistent),
                _ => None,
            };
            let fast = root
                .as_deref()
                .zip(path.as_deref())
                .and_then(|(root, path)| self.fast(root, id, Path::new(path)))
                .unwrap_or(false);
            modes.insert(id.clone(), Mode { effort, fast });
        }
        modes
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn speed_is_thread_specific_and_unknown_does_not_inherit_fast() {
        let line = br#"{"type":"event_msg","payload":{"type":"thread_settings_applied","thread_id":"a","thread_settings":{"service_tier":"fast"}}}"#;
        assert_eq!(speed(line, "a"), Some(true));
        assert_eq!(speed(line, "b"), None);
        assert_eq!(speed(br#"{"type":"event_msg","payload":{"type":"thread_settings_applied","thread_id":"a","thread_settings":{}}}"#, "a"),Some(false));
        assert_eq!(speed(br#"{"type":"response_item","payload":{"type":"thread_settings_applied","thread_id":"a","thread_settings":{"service_tier":"priority"}}}"#, "a"),None);
    }

    #[test]
    fn effort_and_speed_change_independently_across_partial_writes_and_restarts() {
        let root = std::env::temp_dir().join(format!(
            "kuro-modes-{}-{}",
            std::process::id(),
            super::super::timestamp()
        ));
        fs::create_dir(&root).unwrap();
        let path = root.join("a.jsonl");
        let mut file = File::create(&path).unwrap();
        let db = Connection::open_in_memory().unwrap();
        let ids = BTreeSet::from(["a".to_string()]);
        let mut reader = Modes::default();
        assert!(reader.refresh(&db, &root, &ids).is_empty());
        db.execute_batch("CREATE TABLE threads(id TEXT, reasoning_effort TEXT, rollout_path TEXT, archived INTEGER)").unwrap();
        db.execute(
            "INSERT INTO threads VALUES('a','ultra',?1,0)",
            [path.to_str().unwrap()],
        )
        .unwrap();
        let event = |tier: &str| serde_json::json!({"type":"event_msg","payload":{"type":"thread_settings_applied","thread_id":"a","thread_settings":{"service_tier":tier}}});
        writeln!(file, "{}\n{}", event("default"), event("priority")).unwrap();
        let read = |reader: &mut Modes| reader.refresh(&db, &root, &ids)["a"];
        let first = read(&mut reader);
        assert!(reader.refresh(&db, &root, &BTreeSet::new()).is_empty());
        assert!(reader.cursors.contains_key("a"));
        assert_eq!(first.effort, Some(Effort::Ultra));
        assert!(first.fast);
        db.execute("UPDATE threads SET reasoning_effort='persistent'", [])
            .unwrap();
        write!(file, "{}", event("default")).unwrap();
        let next = read(&mut reader);
        assert_eq!(next.effort, Some(Effort::Persistent));
        assert!(next.fast);
        writeln!(file).unwrap();
        assert!(!read(&mut reader).fast);
        assert!(!read(&mut Modes::default()).fast);
        writeln!(file, "{}", event("fast")).unwrap();
        db.execute("UPDATE threads SET reasoning_effort='high'", [])
            .unwrap();
        let normal = read(&mut reader);
        assert!(normal.fast && normal.effort.is_none());
        drop(file);
        fs::write(&path, b"{}\n").unwrap();
        assert!(!read(&mut reader).fast);
        db.execute("UPDATE threads SET archived=1", []).unwrap();
        assert!(reader.refresh(&db, &root, &ids).is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn long_reordered_settings_clear_fast() {
        let line = serde_json::json!({"payload":{"thread_id":"a","thread_settings":{
            "model":"x".repeat(256),"service_tier":"default"},
            "type":"thread_settings_applied"},"type":"event_msg"})
        .to_string();
        assert!(line.find("thread_settings_applied").unwrap() > 160);
        assert_eq!(speed(line.as_bytes(), "a"), Some(false));
    }

    #[test]
    fn recover_older_settings_without_losing_newer_updates() {
        let root = std::env::temp_dir().join(format!("kuro-mode-backfill-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let path = root.join("a.jsonl");
        let mut file = File::create(&path).unwrap();
        let mut reader = Modes::default();
        let dir = fs::canonicalize(&root).unwrap();
        let poll = |m: &mut Modes| m.fast(&dir, "a", &path).unwrap();
        let event = |v: &str| serde_json::json!({"type":"event_msg","payload":{"type":"thread_settings_applied","thread_id":"a","thread_settings":{"service_tier":v}}});
        let burst = format!("{}\n", "x".repeat(4 * 1024 * 1024 + 200));
        writeln!(file, "{}", event("priority")).unwrap();
        assert!(poll(&mut reader));
        write!(file, "{burst}").unwrap();
        assert!(
            poll(&mut reader),
            "a large append must not clear the last known tier"
        );
        reader = Modes::default();
        for _ in 0..32 {
            writeln!(file, "{{}}").unwrap();
            if poll(&mut reader) {
                break;
            }
        }
        assert!(
            poll(&mut reader),
            "recover after a restart while still appending"
        );
        writeln!(file, "{}\n{burst}", event("default")).unwrap();
        for _ in 0..32 {
            if !poll(&mut reader) {
                break;
            }
        }
        assert!(
            !poll(&mut reader),
            "older default takes precedence over cached Fast"
        );
        writeln!(file, "{}\n{burst}", event("priority")).unwrap();
        poll(&mut reader);
        writeln!(file, "{}", event("default")).unwrap();
        for _ in 0..32 {
            assert!(!poll(&mut reader));
        }
        drop(file);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn page_edge_and_partial_tail_do_not_hide_a_setting() {
        let path =
            std::env::temp_dir().join(format!("kuro-mode-edge-{}.jsonl", std::process::id()));
        let mut file = File::create(&path).unwrap();
        let on = r#"{"type":"event_msg","payload":{"type":"thread_settings_applied","thread_id":"a","thread_settings":{"service_tier":"fast"}}}"#;
        let off = on.replace("fast", "default");
        // Put the page boundary halfway through the latest completed event.
        writeln!(file, "{off}\n{on}").unwrap();
        let pad = PAGE as usize - (on.len() - on.len() / 2 + 1) - off.len();
        write!(file, "{}\n{off}", "x".repeat(pad - 1)).unwrap();
        let mut buf = Vec::new();
        let first = read_speed(path.clone(), "a", None, &mut buf).unwrap();
        assert!(first.fast && first.pending.is_none());
        writeln!(file).unwrap();
        let next = read_speed(path.clone(), "a", Some(&first), &mut buf).unwrap();
        assert!(!next.fast && next.pending.is_none());
        assert_eq!(next.through, next.len);
        assert!(buf.len() <= PAGE as usize);
        drop(file);
        fs::remove_file(path).unwrap();
    }
}
