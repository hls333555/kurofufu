//! Account-level usage is separate from session status and animation scheduling.
use super::codex_quota::CodexQuota;
use super::quota_diagnostics::event;
use super::{get_codex_hook_verified, timestamp};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{Manager, WebviewWindow};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Window {
    pub minutes: u32,
    pub remaining: f64,
    pub resets_at: u64,
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Quota {
    // Opaque, process-local counter. Never send account identifiers to the webview.
    #[serde(default)]
    pub epoch: u64,
    pub provider: String,
    pub windows: Vec<Window>,
}

pub(super) trait QuotaProvider {
    fn read(&mut self, now_ms: u64) -> Option<Quota>;
}

#[tauri::command]
pub(crate) async fn get_agent_quota(window: WebviewWindow) -> Option<Quota> {
    if window.label() != "main" || crate::input_hook::password_privacy_active() {
        return None;
    }
    let provider = {
        let state = window.state::<crate::AppState>();
        let settings = state.settings.lock().ok()?;
        event(format!(
            "poll ai={} codex={} quota={} list={} hook={}",
            settings.companion_enabled,
            settings.companion_provider == "codex",
            settings.show_agent_quota,
            settings.show_agent_sessions,
            get_codex_hook_verified()
        ));
        if !settings.companion_enabled || !settings.show_agent_quota {
            return None;
        }
        settings.companion_provider.clone()
    };
    tauri::async_runtime::spawn_blocking(move || match provider.as_str() {
        "codex" if get_codex_hook_verified() => {
            static READER: Mutex<Option<CodexQuota>> = Mutex::new(None);
            let mut reader = READER.lock().ok()?;
            let reader = reader.get_or_insert_with(CodexQuota::default);
            let quota = reader.read(timestamp());
            event(format!(
                "read windows={} {}",
                quota.as_ref().map_or(0, |q| q.windows.len()),
                reader.trace.report()
            ));
            quota
        }
        _ => None,
    })
    .await
    .ok()
    .flatten()
}
