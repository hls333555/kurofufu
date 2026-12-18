//! Temporary Windows v1.5.0 quota probe. All keys are literals. Only counters,
//! booleans and fixed categories cross the log boundary. No raw error strings.
use std::collections::BTreeMap;
use std::io::Write;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const LIMIT: u64 = 128 * 1024;
const DURATION: Duration = Duration::from_secs(600);
const FILE: &str = "quota-diagnostic-Q2.log";
static LOG: OnceLock<Mutex<Log>> = OnceLock::new();

struct Log {
    start: Instant,
    file: std::fs::File,
    bytes: u64,
}

impl Log {
    fn append(&mut self, text: &str) {
        self.append_at(text, self.start.elapsed());
    }

    fn append_at(&mut self, text: &str, t: Duration) {
        if t > DURATION || self.bytes >= LIMIT {
            return;
        }
        let line = format!("+{:06}ms {}\r\n", t.as_millis(), text);
        if self.bytes + line.len() as u64 <= LIMIT && self.file.write_all(line.as_bytes()).is_ok() {
            self.bytes += line.len() as u64;
        }
    }
}

pub(crate) fn start(s: &crate::config::AppSettings) {
    if !cfg!(windows) {
        return;
    }
    let dir = crate::config::app_data_dir();
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join(FILE);
    if path.symlink_metadata().is_ok_and(|m| !m.is_file()) {
        return;
    }
    let Ok(file) = std::fs::File::create(path) else {
        return;
    };
    let _ = LOG.set(Mutex::new(Log {
        start: Instant::now(),
        file,
        bytes: 0,
    }));
    event(format!(
        "KuroFufu 1.5.0 Windows quota diagnostic Q2 limit=600s ai={} codex={} quota={} list={} hook={} customHome={} customSqlite={}",
        s.companion_enabled, s.companion_provider == "codex", s.show_agent_quota, s.show_agent_sessions,
        super::get_codex_hook_verified(), std::env::var_os("CODEX_HOME").is_some(), std::env::var_os("CODEX_SQLITE_HOME").is_some()
    ));
}

pub(super) fn event(text: String) {
    if let Some(mut log) = LOG.get().and_then(|v| v.lock().ok()) {
        log.append(&text);
    }
}

#[derive(Default)]
pub(super) struct Trace(pub BTreeMap<&'static str, i64>);

impl Trace {
    pub fn count(&mut self, key: &'static str) {
        *self.0.entry(key).or_default() += 1;
    }

    pub fn io(&mut self, key: &'static str, err: &std::io::Error) {
        self.count(key);
        self.0
            .insert("os_code", err.raw_os_error().unwrap_or_default() as i64);
    }

    pub fn sql(&mut self, key: &'static str, err: &rusqlite::Error) {
        self.count(key);
        if let Some(e) = err.sqlite_error() {
            self.0.insert("sqlite_code", e.extended_code as i64);
        }
        if let rusqlite::Error::InvalidColumnType(index, _, _) = err {
            self.0.insert("bad_column_index", *index as i64);
        }
    }

    pub fn report(&self) -> String {
        self.0
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join(" ")
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Display {
    enabled: bool,
    codex: bool,
    quota: bool,
    list: bool,
    visible: bool,
    request_failed: bool,
    received: u8,
    usable: u8,
    drawn: u8,
    height: u16,
    clipped: bool,
}

#[tauri::command]
pub(crate) fn quota_display_diagnostic(window: tauri::WebviewWindow, view: Display) {
    if window.label() != "main" || crate::input_hook::password_privacy_active() {
        return;
    }
    event(format!(
        "ui ai={} codex={} quota={} list={} card={} request_failed={} received={} usable={} drawn={} height={} clipped={}",
        view.enabled, view.codex, view.quota, view.list, view.visible, view.request_failed,
        view.received, view.usable, view.drawn, view.height, view.clipped
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diagnostics_stop_on_timeout_and_size_limit() {
        let path =
            std::env::temp_dir().join(format!("kurofufu-quota-probe-{}.log", std::process::id()));
        let mut log = Log {
            start: Instant::now(),
            file: std::fs::File::create(&path).unwrap(),
            bytes: 0,
        };
        log.append("ok");
        log.append(&"x".repeat(LIMIT as usize));
        log.append_at("expired", DURATION + Duration::from_secs(1));
        drop(log);
        let output = std::fs::read_to_string(&path).unwrap();
        assert!(output.ends_with("ms ok\r\n"));
        assert_eq!(output.lines().count(), 1);
        std::fs::remove_file(path).unwrap();
    }
}
