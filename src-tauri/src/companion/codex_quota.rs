use super::agent_quota::{Quota, QuotaProvider, Window};
use super::{codex_home, codex_rollouts, codex_unread};
use rusqlite::Connection;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Deserialize)]
struct Limit {
    window_minutes: u32,
    used_percent: f64,
    resets_at: u64,
}

#[derive(Deserialize)]
struct Limits {
    plan_type: Option<String>,
    limit_id: Option<String>,
    primary: Option<Limit>,
    secondary: Option<Limit>,
}

#[derive(Deserialize)]
struct Usage {
    #[serde(rename = "type")]
    kind: String,
    rate_limits: Limits,
}

#[derive(Deserialize)]
struct Event {
    #[serde(rename = "type")]
    kind: String,
    timestamp: String,
    payload: Usage,
}

#[derive(Clone)]
struct Sample {
    plan: Option<String>,
    at: u64,
    windows: Vec<Window>,
}

fn parse_sample(line: &[u8]) -> Option<Sample> {
    // Skip tool output and other non-usage records without assuming JSON field order.
    if !std::str::from_utf8(line).ok()?.contains(r#""rate_limits""#) {
        return None;
    }
    let event: Event = serde_json::from_slice(line).ok()?;
    let limits = event.payload.rate_limits;
    if event.kind != "event_msg"
        || event.payload.kind != "token_count"
        || limits.limit_id.as_deref().is_some_and(|id| id != "codex")
    {
        return None;
    }
    let at = chrono::DateTime::parse_from_rfc3339(&event.timestamp)
        .ok()?
        .timestamp_millis();
    let mut windows = Vec::new();
    for limit in [limits.primary, limits.secondary].into_iter().flatten() {
        if !matches!(limit.window_minutes, 300 | 10080)
            || !limit.used_percent.is_finite()
            || limit.used_percent < 0.0
            || limit.resets_at > 253402300799
        {
            continue;
        }
        windows.push(Window {
            minutes: limit.window_minutes,
            remaining: (100.0 - limit.used_percent).max(0.0),
            resets_at: limit.resets_at,
        });
    }
    windows.sort_by_key(|w| w.minutes);
    windows.dedup_by_key(|w| w.minutes);
    Some(Sample {
        plan: limits.plan_type,
        at: at.try_into().ok()?,
        windows,
    })
}

type Owner = (String, String);

struct Entry {
    id: String,
    owner: Owner,
    path: PathBuf,
    activity: u64,
}

struct Cursor {
    stamp: (SystemTime, u64),
    complete: u64,
    latest: Option<Sample>,
}

#[derive(Default)]
pub(super) struct CodexQuota {
    // Only filesystem metadata is observed. Never load credentials or send IDs to the UI.
    login_stamp: Option<SystemTime>,
    owner: Option<Owner>,
    plan: Option<String>,
    epoch: u64,
    since: u64,
    files: BTreeMap<PathBuf, Cursor>,
    samples: BTreeMap<Owner, Sample>,
}

impl QuotaProvider for CodexQuota {
    fn read(&mut self, now_ms: u64) -> Option<Quota> {
        let home = codex_home()?;
        let database = codex_unread::state_database(&codex_unread::sqlite_home(&home))?;
        let db = codex_unread::open_read_only(&database).ok()?;
        let sessions = home.join("sessions").canonicalize().ok()?;
        let stamp = fs::metadata(home.join("auth.json"))
            .and_then(|meta| meta.modified())
            .ok();
        // Send the new identity generation even before its first usage event.
        // An empty sample cannot be interpreted as restored quota.
        let windows = self
            .refresh(&db, &sessions, stamp, now_ms)
            .unwrap_or_default();
        Some(Quota {
            provider: "codex".into(),
            epoch: self.epoch,
            windows,
        })
    }
}

impl CodexQuota {
    fn refresh(
        &mut self,
        db: &Connection,
        sessions: &Path,
        stamp: Option<SystemTime>,
        now_ms: u64,
    ) -> Option<Vec<Window>> {
        if self.login_stamp != stamp {
            self.epoch += 1;
            self.login_stamp = stamp;
            self.owner = None;
            self.plan = None;
            self.since = stamp
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(now_ms, |d| d.as_millis() as u64);
            self.files.clear();
            self.samples.clear();
        }
        // User recency tracks the last prompt. A late tool event from another account
        // can update updated_at without making that account the current one.
        let mut query = db
            .prepare(
                "SELECT id, creator_account_id, creator_user_id, rollout_path, recency_at_ms
             FROM threads WHERE thread_source = 'user'
             ORDER BY recency_at_ms DESC, id DESC LIMIT 16",
            )
            .ok()?;
        let entries = query
            .query_map([], |row| {
                Ok(Entry {
                    id: row.get(0)?,
                    owner: (
                        row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                        row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    ),
                    path: PathBuf::from(row.get::<_, String>(3)?),
                    activity: row.get::<_, i64>(4)?.max(0) as u64,
                })
            })
            .ok()?
            .collect::<Result<Vec<_>, _>>()
            .ok()?;
        let active = entries.first()?;
        if active.owner.0.is_empty() || active.owner.1.is_empty() || active.activity < self.since {
            return None;
        }
        if self.owner.as_ref() != Some(&active.owner) {
            self.epoch += 1;
            self.owner = Some(active.owner.clone());
            self.plan = None;
        }
        self.files
            .retain(|path, _| entries.iter().any(|entry| &entry.path == path));
        self.samples
            .retain(|_, sample| sample.windows.iter().any(|w| w.resets_at > now_ms / 1000));
        for entry in entries.iter().filter(|e| e.owner == active.owner) {
            let Some(sample) = self.read_entry(entry, sessions) else {
                continue;
            };
            if sample.at >= self.since
                && sample.at <= now_ms
                && self
                    .samples
                    .get(&entry.owner)
                    .is_none_or(|known| known.at < sample.at)
            {
                self.samples.insert(entry.owner.clone(), sample);
            }
        }
        let sample = self.samples.get(&active.owner)?;
        // A plan change can retire an entire window. Only an explicit change
        // resets the baseline, never the temporary absence of one window.
        if let Some(plan) = &sample.plan {
            if self.plan.as_ref().is_some_and(|previous| previous != plan) {
                self.epoch += 1;
            }
            self.plan = Some(plan.clone());
        }
        let mut windows = sample.windows.clone();
        windows.retain(|w| w.resets_at > now_ms / 1000);
        (!windows.is_empty()).then_some(windows)
    }

    fn read_entry(&mut self, entry: &Entry, sessions: &Path) -> Option<Sample> {
        let meta = fs::metadata(&entry.path).ok()?;
        let stamp = (meta.modified().ok()?, meta.len());
        let cursor = self.files.get(&entry.path);
        if let Some(cached) = cursor.filter(|c| c.stamp == stamp) {
            return cached.latest.clone();
        }
        let path = entry.path.canonicalize().ok()?;
        if !path.starts_with(sessions) || path.extension()?.to_str()? != "jsonl" {
            return None;
        }
        let mut file = File::open(path).ok()?;
        let previous = cursor.filter(|c| stamp.1 > c.stamp.1);
        if previous.is_none() && codex_rollouts::read_session_id(&mut file)? != entry.id {
            return None;
        }
        // Bound the initial read even for multi-gigabyte threads. Subsequent reads
        // only inspect appended complete records, including a previously partial line.
        let start = previous
            .map_or(0, |c| c.complete)
            .max(stamp.1.saturating_sub(512 * 1024));
        let mut latest = None;
        let complete = codex_rollouts::scan_reverse_lines(&mut file, start, stamp.1, |line| {
            latest = parse_sample(line);
            latest.is_some()
        })
        .ok()?;
        let latest = latest.or_else(|| previous.and_then(|c| c.latest.clone()));
        self.files.insert(
            entry.path.clone(),
            Cursor {
                stamp,
                complete,
                latest: latest.clone(),
            },
        );
        latest
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::companion::timestamp;
    use serde_json::json;
    use std::io::Write;
    use std::time::Duration;

    fn event(second: u64, used: u32) -> serde_json::Value {
        json!({
            "timestamp": format!("2026-01-01T00:00:{second:02}Z"), "type": "event_msg",
            "payload": {"type": "token_count", "rate_limits": {
                "limit_id": "codex", "primary": {"window_minutes": 10080, "used_percent": used, "resets_at": 1767225700},
                "secondary": null
            }}
        })
    }

    #[test]
    fn periods_follow_the_window_duration_and_ignore_other_buckets() {
        let mut data = event(2, 57);
        let parse = |v: &serde_json::Value| parse_sample(v.to_string().as_bytes());
        let weekly = parse(&data).unwrap();
        assert_eq!(weekly.windows.len(), 1);
        assert_eq!(weekly.windows[0].remaining, 43.0);
        data["payload"]["rate_limits"]["secondary"] = json!({
            "window_minutes": 300, "used_percent": 24.5, "resets_at": 1767225650
        });
        let both = parse(&data).unwrap();
        assert_eq!(both.windows[0].minutes, 300);
        assert_eq!(both.windows[0].remaining, 75.5);
        assert_eq!(both.windows[1].minutes, 10080);
        data["payload"]["rate_limits"]["limit_id"] = json!("other");
        assert!(parse(&data).is_none());
    }

    #[test]
    fn late_writes_do_not_switch_users_and_login_changes_invalidate_old_samples() {
        let root = std::env::temp_dir().join(format!(
            "kurofufu-usage-{}-{}",
            std::process::id(),
            timestamp()
        ));
        fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE threads(id TEXT,creator_account_id TEXT,creator_user_id TEXT,
            rollout_path TEXT,recency_at_ms INTEGER,thread_source TEXT);",
        )
        .unwrap();
        let epoch = 1767225600000u64;
        let add = |id: &str, recency, used| {
            let path = root.join(format!("{id}.jsonl"));
            let mut file = File::create(&path).unwrap();
            writeln!(
                file,
                "{}",
                json!({"type":"session_meta", "payload":{"id":id}})
            )
            .unwrap();
            writeln!(file, "{}", event(recency, used)).unwrap();
            db.execute(
                "INSERT INTO threads VALUES (?1,'shared',?1,?2,?3,'user')",
                rusqlite::params![id, path.to_str().unwrap(), (epoch + recency * 1000) as i64],
            )
            .unwrap();
            file
        };
        let mut a = add("thread-one", 1, 34);
        let mut b = add("thread-two", 2, 57);
        let mut tracker = CodexQuota::default();
        let read = |tracker: &mut CodexQuota, stamp, now| {
            tracker
                .refresh(&db, &root, stamp, now)
                .map(|s| s[0].remaining)
        };
        assert_eq!(read(&mut tracker, None, epoch + 3000), Some(43.0));
        let original_epoch = tracker.epoch;
        writeln!(a, "{}", event(4, 54)).unwrap();
        assert_eq!(read(&mut tracker, None, epoch + 5000), Some(43.0));
        assert_eq!(tracker.epoch, original_epoch);
        db.execute(
            "UPDATE threads SET recency_at_ms=?1 WHERE id='thread-one'",
            [(epoch + 5100) as i64],
        )
        .unwrap();
        assert_eq!(read(&mut tracker, None, epoch + 5200), Some(46.0));
        let other_epoch = tracker.epoch;
        assert_ne!(other_epoch, original_epoch);
        let login = Some(UNIX_EPOCH + Duration::from_millis(epoch + 6000));
        assert_eq!(read(&mut tracker, login, epoch + 7000), None);
        assert_ne!(tracker.epoch, other_epoch);
        db.execute(
            "UPDATE threads SET recency_at_ms=?1 WHERE id='thread-one'",
            [(epoch + 8000) as i64],
        )
        .unwrap();
        assert_eq!(read(&mut tracker, login, epoch + 8100), None);
        write!(a, "{}", event(9, 75)).unwrap();
        assert_eq!(read(&mut tracker, login, epoch + 9500), None);
        writeln!(a).unwrap();
        writeln!(b, "{}", event(10, 100)).unwrap();
        assert_eq!(read(&mut tracker, login, epoch + 11000), Some(25.0));
        assert_ne!(tracker.epoch, other_epoch);
        let baseline = tracker.epoch;
        let mut usage = event(12, 82);
        usage["payload"]["rate_limits"]["plan_type"] = json!("plus");
        writeln!(a, "{usage}").unwrap();
        assert_eq!(read(&mut tracker, login, epoch + 13000), Some(18.0));
        assert_eq!(tracker.epoch, baseline);
        let mut usage = event(14, 5);
        usage["payload"]["rate_limits"]["plan_type"] = json!("pro");
        writeln!(a, "{usage}").unwrap();
        assert_eq!(read(&mut tracker, login, epoch + 15000), Some(95.0));
        assert_ne!(tracker.epoch, baseline);
        assert_eq!(read(&mut tracker, login, epoch + 100000), None);
        drop((a, b));
        fs::remove_dir_all(root).unwrap();
    }
}
