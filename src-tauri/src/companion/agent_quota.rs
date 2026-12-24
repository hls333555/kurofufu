//! Account-level usage is separate from session status and animation scheduling.
use super::codex_quota::{CodexQuota, Failure};
use super::{get_codex_hook_verified, timestamp};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager, WebviewWindow};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Window {
    pub minutes: u32,
    pub remaining: f64,
    pub resets_at: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Quota {
    // Opaque, process-local counter. Never send account identifiers to the webview.
    #[serde(default)]
    pub epoch: u64,
    pub provider: String,
    // Only a successful usage response changes this timestamp.
    #[serde(default)]
    pub sampled_at_ms: u64,
    // Stop displaying if the local reader can no longer confirm this login.
    #[serde(default)]
    pub valid_until_ms: u64,
    #[serde(default)]
    pub cached: bool,
    pub windows: Vec<Window>,
}

pub(super) trait QuotaProvider {
    fn read(&mut self, now_ms: u64, on_change: impl Fn(u64)) -> Option<Quota>;
}

// Invalidate without blocking the settings/UI thread on an in-flight request.
static GENERATION: AtomicUsize = AtomicUsize::new(0);
static LAST_ERROR: Mutex<Option<Failure>> = Mutex::new(None);
static REVOKING: AtomicUsize = AtomicUsize::new(0);

// A slow settings write must never extend the time in which a
// fresh query can start. Count overlapping revocations until each is applied.
pub(crate) fn pause_for_revocation() -> impl Drop {
    struct Pending;
    impl Drop for Pending {
        fn drop(&mut self) {
            REVOKING.fetch_sub(1, Ordering::SeqCst);
        }
    }
    REVOKING.fetch_add(1, Ordering::SeqCst);
    invalidate();
    Pending
}

pub(crate) fn invalidate() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut error) = LAST_ERROR.lock() {
        *error = None;
    }
}

#[cfg(test)]
#[test]
fn overlapping_quota_revocations_keep_queries_paused() {
    let before = GENERATION.load(Ordering::SeqCst);
    let decline = pause_for_revocation();
    let revoke = pause_for_revocation();
    assert_ne!(GENERATION.load(Ordering::SeqCst), before);
    drop(decline);
    assert_eq!(REVOKING.load(Ordering::SeqCst), 1);
    drop(revoke);
    assert_eq!(REVOKING.load(Ordering::SeqCst), 0);
}

#[tauri::command]
pub(crate) fn get_agent_quota_error() -> Option<Failure> {
    *LAST_ERROR.lock().ok()?
}

fn allowed(window: &WebviewWindow, generation: usize) -> bool {
    if window.label() != "main" || crate::input_hook::password_privacy_active() {
        return false;
    }
    let state = window.state::<crate::AppState>();
    state.settings.lock().is_ok_and(|s| s.codex_quota_enabled())
        && REVOKING.load(Ordering::SeqCst) == 0
        && get_codex_hook_verified()
        && generation == GENERATION.load(Ordering::SeqCst)
}

#[tauri::command]
pub(crate) async fn get_agent_quota(window: WebviewWindow) -> Option<Quota> {
    let generation = GENERATION.load(Ordering::SeqCst);
    if !allowed(&window, generation) {
        return None;
    }
    tauri::async_runtime::spawn_blocking(move || {
        static READER: Mutex<Option<(usize, CodexQuota)>> = Mutex::new(None);
        let mut reader = READER.lock().ok()?;
        if !allowed(&window, generation) {
            return None;
        }
        if reader.as_ref().is_none_or(|(id, _)| *id != generation) {
            *reader = Some((generation, CodexQuota::default()));
        }
        let (_, provider) = reader.as_mut()?;
        let quota = provider.read(timestamp(), |epoch| {
            if generation == GENERATION.load(Ordering::SeqCst) {
                let _ = window.emit_to("main", "kuro-quota-invalidated", epoch);
            }
        });
        if !allowed(&window, generation) {
            *reader = None;
            return None;
        }
        let mut error = LAST_ERROR.lock().ok()?;
        if generation != GENERATION.load(Ordering::SeqCst) {
            return None;
        }
        if *error != provider.failure {
            *error = provider.failure;
            drop(error);
            let _ = window.emit("kuro-quota-error", provider.failure);
        }
        quota
    })
    .await
    .ok()
    .flatten()
}
