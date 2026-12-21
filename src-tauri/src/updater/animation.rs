// The installer owns the verified files and keeps its install lock while the
// desktop webview finishes its last frame. A stale reply cannot release a retry.
use std::sync::{
    atomic::{AtomicU32, Ordering},
    mpsc::{self, Sender},
    Mutex,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, WebviewWindow};

static NEXT: AtomicU32 = AtomicU32::new(1);
static WAITING: Mutex<Option<(u32, Sender<()>)>> = Mutex::new(None);

fn acknowledge(slot: &mut Option<(u32, Sender<()>)>, id: u32) -> bool {
    if slot.as_ref().map(|p| p.0) != Some(id) {
        return false;
    }
    slot.take().unwrap().1.send(()).is_ok()
}

#[tauri::command]
pub(crate) fn finish_update_animation(window: WebviewWindow, id: u32) -> bool {
    window.label() == "main" && acknowledge(&mut WAITING.lock().unwrap(), id)
}

pub(super) fn wait(app: &AppHandle) -> Result<(), String> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = mpsc::channel();
    *WAITING.lock().unwrap() = Some((id, tx));
    let result = app
        .emit_to("main", "kuro-update-ready", id)
        .map_err(|e| e.to_string())
        .and_then(|_| {
            rx.recv_timeout(Duration::from_secs(60))
                .map_err(|_| "未能完成更新动画，已暂停安装，请重试".to_owned())
        });
    WAITING.lock().unwrap().take();
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_current_animation_can_release_the_installer_once() {
        let (tx, rx) = mpsc::channel();
        let mut slot = Some((17, tx));
        assert!(!acknowledge(&mut slot, 16));
        assert!(rx.try_recv().is_err());
        assert!(acknowledge(&mut slot, 17));
        assert!(rx.try_recv().is_ok());
        assert!(!acknowledge(&mut slot, 17));
    }
}
