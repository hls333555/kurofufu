use super::agent_quota::{Quota, QuotaProvider, Window};
use super::quota_diagnostics::Trace;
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

impl Sample {
    // An envelope with no supported periods is not a zero balance. Continue
    // looking in this rollout and in other rollouts owned by the same user.
    fn preferred_to(&self, known: &Self) -> bool {
        let different_plans = matches!((&self.plan, &known.plan), (Some(a), Some(b)) if a != b);
        if !different_plans && self.windows.is_empty() != known.windows.is_empty() {
            return !self.windows.is_empty();
        }
        self.at > known.at
    }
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
    pub(super) trace: Trace,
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
        self.trace = Trace::default();
        let home = codex_home().or_else(|| {
            self.trace.count("home_unset");
            None
        })?;
        if !home.is_dir() {
            self.trace.count("home_missing");
        }
        let sql_home = codex_unread::sqlite_home(&home);
        if sql_home != home {
            self.trace.count("sqlite_redirected");
        }
        let database = codex_unread::state_database(&sql_home).or_else(|| {
            self.trace.count("state_db_missing");
            None
        })?;
        let db = codex_unread::open_read_only(&database)
            .inspect_err(|e| self.trace.sql("db_open_failed", e))
            .ok()?;
        let sessions = home
            .join("sessions")
            .canonicalize()
            .inspect_err(|e| self.trace.io("sessions_dir_unavailable", e))
            .ok()?;
        let stamp = fs::metadata(home.join("auth.json"))
            .and_then(|meta| meta.modified())
            .ok();
        if stamp.is_none() {
            self.trace.count("auth_stamp_unavailable");
        }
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
            self.trace.count("auth_stamp_changed");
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
            .inspect_err(|e| {
                self.trace.sql("prepare_failed", e);
                if let Ok(stmt) = db.prepare("SELECT * FROM threads LIMIT 0") {
                    for col in [
                        "id",
                        "creator_account_id",
                        "creator_user_id",
                        "rollout_path",
                        "recency_at_ms",
                        "thread_source",
                    ] {
                        if stmt.column_index(col).is_err() {
                            self.trace.count(col);
                        }
                    }
                    self.trace.count("schema_missing_columns_check");
                } else {
                    self.trace.count("threads_unavailable");
                }
            })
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
            .inspect_err(|e| self.trace.sql("query_failed", e))
            .ok()?
            .collect::<Result<Vec<_>, _>>()
            .inspect_err(|e| self.trace.sql("row_decode_failed", e))
            .ok()?;
        self.trace.0.insert("user_rows", entries.len() as i64);
        let active = entries.first()?;
        if active.owner.0.is_empty() {
            self.trace.count("missing_account");
        }
        if active.owner.1.is_empty() {
            self.trace.count("missing_user");
        }
        if active.activity < self.since {
            self.trace.count("prompt_before_login");
        }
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
            self.trace.count("matching_owner");
            let Some(sample) = self.read_entry(entry, sessions) else {
                continue;
            };
            if sample.at < self.since {
                self.trace.count("sample_before_login");
            }
            if sample.at > now_ms {
                self.trace.count("sample_in_future");
            }
            if sample.at >= self.since
                && sample.at <= now_ms
                && self
                    .samples
                    .get(&entry.owner)
                    .is_none_or(|known| sample.preferred_to(known))
            {
                self.samples.insert(entry.owner.clone(), sample);
            }
        }
        let sample = self.samples.get(&active.owner).or_else(|| {
            self.trace.count("no_eligible_sample");
            None
        })?;
        // A plan change can retire an entire window. Only an explicit change
        // resets the baseline, never the temporary absence of one window.
        if let Some(plan) = &sample.plan {
            if self.plan.as_ref().is_some_and(|previous| previous != plan) {
                self.epoch += 1;
            }
            self.plan = Some(plan.clone());
        }
        let mut windows = sample.windows.clone();
        for window in &windows {
            if window.resets_at <= now_ms / 1000 {
                self.trace.count("expired");
            } else if window.minutes == 300 {
                self.trace.count("valid_5h");
            } else {
                self.trace.count("valid_week");
            }
        }
        if windows.is_empty() {
            self.trace.count("sample_no_windows");
        }
        windows.retain(|w| w.resets_at > now_ms / 1000);
        (!windows.is_empty()).then_some(windows)
    }

    fn read_entry(&mut self, entry: &Entry, sessions: &Path) -> Option<Sample> {
        if !entry.path.is_absolute() {
            self.trace.count("non_native_path");
        }
        let meta = fs::metadata(&entry.path)
            .inspect_err(|e| self.trace.io("rollout_unavailable", e))
            .ok()?;
        let stamp = (
            meta.modified()
                .inspect_err(|e| self.trace.io("mtime_failed", e))
                .ok()?,
            meta.len(),
        );
        let cursor = self.files.get(&entry.path);
        if let Some(cached) = cursor.filter(|c| c.stamp == stamp) {
            self.trace.count(if cached.latest.is_some() {
                "cache_hit"
            } else {
                "cached_no_sample"
            });
            return cached.latest.clone();
        }
        let path = entry
            .path
            .canonicalize()
            .inspect_err(|e| self.trace.io("canonicalize_failed", e))
            .ok()?;
        if !path.starts_with(sessions) {
            self.trace.count("outside_sessions");
            if path
                .to_string_lossy()
                .to_lowercase()
                .starts_with(&sessions.to_string_lossy().to_lowercase())
            {
                self.trace.count("possible_case_mismatch");
            }
            return None;
        }
        if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
            self.trace.count("wrong_extension");
            return None;
        }
        let mut file = File::open(path)
            .inspect_err(|e| self.trace.io("open_failed", e))
            .ok()?;
        let previous = cursor.filter(|c| stamp.1 > c.stamp.1);
        if previous.is_none() {
            let id = codex_rollouts::read_session_id(&mut file).or_else(|| {
                self.trace.count("invalid_session_header");
                None
            })?;
            if id != entry.id {
                self.trace.count("session_id_mismatch");
                return None;
            }
        }
        // Bound the initial read even for multi-gigabyte threads. Subsequent reads
        // only inspect appended complete records, including a previously partial line.
        let start = previous
            .map_or(0, |c| c.complete)
            .max(stamp.1.saturating_sub(512 * 1024));
        if start > previous.map_or(0, |c| c.complete) {
            self.trace.count("tail_limited_512k");
        }
        self.trace.count(if previous.is_some() {
            "incremental"
        } else {
            "initial"
        });
        let mut latest: Option<Sample> = None;
        let complete = codex_rollouts::scan_reverse_lines(&mut file, start, stamp.1, |line| {
            let Some(candidate) = parse_sample(line) else {
                diagnose_rejection(line, &mut self.trace);
                return false;
            };
            if candidate.windows.is_empty() {
                self.trace.count("empty_snapshot");
                diagnose_rejection(line, &mut self.trace);
            } else {
                self.trace.count("parsed_sample");
            }
            if latest
                .as_ref()
                .is_none_or(|known| candidate.preferred_to(known))
            {
                if latest.is_some() && !candidate.windows.is_empty() {
                    self.trace.count("usable_behind_empty");
                }
                latest = Some(candidate);
            }
            latest
                .as_ref()
                .is_some_and(|sample| !sample.windows.is_empty())
        })
        .inspect_err(|e| self.trace.io("scan_failed", e))
        .ok()?;
        if complete < stamp.1 {
            self.trace.count("partial_tail");
        }
        if latest.is_none() {
            self.trace.count("no_new_sample");
        }
        if let Some(cached) = previous.and_then(|c| c.latest.as_ref()) {
            if latest
                .as_ref()
                .is_none_or(|candidate| cached.preferred_to(candidate))
            {
                if latest.is_some() && !cached.windows.is_empty() {
                    self.trace.count("preserved_cached_quota");
                }
                latest = Some(cached.clone());
            }
        }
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

// Inspect rejected envelopes only. Do not stringify any untrusted field.
fn diagnose_rejection(line: &[u8], trace: &mut Trace) {
    if !std::str::from_utf8(line).is_ok_and(|s| s.contains(r#""token_count""#)) {
        return;
    }
    let Ok(row) = serde_json::from_slice::<serde_json::Value>(line) else {
        trace.count("bad_event_json");
        return;
    };
    if row["type"] != "event_msg" || row["payload"]["type"] != "token_count" {
        return;
    }
    let limits = &row["payload"]["rate_limits"];
    if limits.is_null() {
        trace.count("missing_rate_limits");
        return;
    }
    let other = limits["limit_id"].as_str().is_some_and(|id| id != "codex");
    if other {
        trace.count("other_bucket");
    }
    if row["timestamp"]
        .as_str()
        .is_none_or(|ts| chrono::DateTime::parse_from_rfc3339(ts).is_err())
    {
        trace.count("invalid_timestamp");
    }
    if !limits.is_object() {
        trace.count("limit_schema_mismatch");
        return;
    }
    if limits.get("primary").is_none() && limits.get("secondary").is_none() {
        trace.count("both_fields_absent");
    } else if limits["primary"].is_null() && limits["secondary"].is_null() {
        trace.count(if other {
            "other_bucket_empty"
        } else {
            "both_periods_null"
        });
    }
    for name in ["primary", "secondary"] {
        let window = &limits[name];
        if window.is_null() {
            continue;
        }
        let minutes = window["window_minutes"].as_u64();
        if other {
            if matches!(minutes, Some(300 | 10080)) {
                trace.count("other_bucket_standard_period");
            }
            continue;
        }
        if let Some(n) = minutes {
            if !matches!(n, 300 | 10080) {
                trace.count("unsupported_minutes");
                trace
                    .0
                    .insert("duration_minutes_capped", n.min(525600) as i64);
            }
        } else {
            trace.count("minutes_missing_or_invalid");
        }
        if window["used_percent"].as_f64().is_none_or(|v| v < 0.0) {
            trace.count("usage_missing_or_invalid");
        }
        match window["resets_at"].as_u64() {
            None => trace.count("reset_missing_or_invalid"),
            Some(1_000_000_000_000..=9_999_999_999_999) => trace.count("reset_looks_like_ms"),
            Some(n) if n > 253402300799 => trace.count("reset_out_of_range"),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::companion::timestamp;
    use serde_json::json;
    use std::io::Write;
    use std::time::Duration;

    #[test]
    fn probe_reports_schema_and_identity_failures_without_raw_values() {
        let db = Connection::open_in_memory().unwrap();
        let mut reader = CodexQuota::default();
        db.execute_batch("CREATE TABLE threads(id TEXT, rollout_path TEXT)")
            .unwrap();
        assert!(reader.refresh(&db, Path::new("."), None, 1000).is_none());
        assert!(reader.trace.report().contains("creator_user_id=1"));
        db.execute_batch("DROP TABLE threads;
            CREATE TABLE threads(id TEXT, creator_account_id TEXT,creator_user_id TEXT,rollout_path TEXT,recency_at_ms INTEGER,thread_source TEXT);
            INSERT INTO threads VALUES('private_id','private_account',NULL,'private_path',1,'user')").unwrap();
        assert!(reader.refresh(&db, Path::new("."), None, 1000).is_none());
        diagnose_rejection(br#"{"type":"event_msg","payload":{"type":"token_count","rate_limits":null,"content":"private_text"}}"#,&mut reader.trace);
        let report = reader.trace.report();
        assert!(report.contains("missing_user=1"));
        assert!(report.contains("missing_rate_limits=1"));
        assert!(!report.contains("private"));
    }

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
    fn diagnostic_distinguishes_absent_periods_from_an_unrecognized_window() {
        let mut trace = Trace::default();
        let mut data = event(1, 83);
        data["payload"]["rate_limits"]["primary"] = json!(null);
        diagnose_rejection(data.to_string().as_bytes(), &mut trace);
        assert_eq!(trace.0["both_periods_null"], 1);
        let mut data = event(1, 83);
        data["payload"]["rate_limits"]["primary"]["window_minutes"] = json!(1440);
        diagnose_rejection(data.to_string().as_bytes(), &mut trace);
        assert_eq!(trace.0["unsupported_minutes"], 1);
        assert!(!trace.report().contains("83"));
    }

    #[test]
    fn empty_snapshots_do_not_shadow_live_quota_at_start_or_during_polling() {
        let dir =
            std::env::temp_dir().join(format!("fufu-q2-{}-{}", std::process::id(), timestamp()));
        fs::create_dir(&dir).unwrap();
        let root = dir.canonicalize().unwrap();
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE threads(id TEXT,creator_account_id TEXT,creator_user_id TEXT,
            rollout_path TEXT,recency_at_ms INTEGER,thread_source TEXT);",
        )
        .unwrap();
        let mut files = Vec::new();
        let epoch = 1767225600000u64;
        for id in ["first", "second"] {
            let path = root.join(format!("{id}.jsonl"));
            let mut f = File::create(&path).unwrap();
            writeln!(f, "{}", json!({"type":"session_meta","payload":{"id":id}})).unwrap();
            db.execute(
                "INSERT INTO threads VALUES (?1,'same','user',?2,?3,'user')",
                rusqlite::params![id, path.to_str().unwrap(), epoch as i64],
            )
            .unwrap();
            files.push(f);
        }
        let empty = |s| {
            let mut e = event(s, 0);
            e["payload"]["rate_limits"]["primary"] = json!(null);
            e
        };
        writeln!(files[0], "{}", event(1, 61)).unwrap();
        writeln!(files[0], "{}", empty(2)).unwrap();
        writeln!(files[1], "{}", empty(3)).unwrap();
        let mut reader = CodexQuota::default();
        let mut read = |sec: u64| {
            reader
                .refresh(&db, &root, None, epoch + sec * 1000)
                .and_then(|v| v.first().map(|w| w.remaining))
        };
        assert_eq!(read(4), Some(39.0));
        writeln!(files[0], "{}", empty(5)).unwrap();
        assert_eq!(read(6), Some(39.0));
        writeln!(files[1], "{}", event(7, 100)).unwrap();
        assert_eq!(read(8), Some(0.0));
        assert_eq!(read(101), None);
        drop(files);
        fs::remove_dir_all(dir).unwrap();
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
