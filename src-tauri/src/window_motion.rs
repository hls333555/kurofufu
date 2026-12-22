// Native visibility must outlive the exit animation, even for reused webviews.
// A new show invalidates both the previous completion and its watchdog.
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;
use tauri::{Emitter, WebviewWindow};

static NEXT: AtomicU32 = AtomicU32::new(1);
static PET: AtomicU32 = AtomicU32::new(0);
static MENU: AtomicU32 = AtomicU32::new(0);
static SESSIONS: AtomicU32 = AtomicU32::new(0);
static QUOTA: AtomicU32 = AtomicU32::new(0);

fn pending(label: &str) -> Option<&'static AtomicU32> {
    match label {
        "main" => Some(&PET),
        "menu" => Some(&MENU),
        "codex-threads" => Some(&SESSIONS),
        "agent-quota" => Some(&QUOTA),
        _ => None,
    }
}

pub(crate) fn pet_hiding() -> bool {
    PET.load(Ordering::Acquire) != 0
}

pub(crate) fn show(window: &WebviewWindow) {
    let Some(slot) = pending(window.label()) else {
        return;
    };
    let reopening = slot.swap(0, Ordering::AcqRel) != 0;
    if !window.is_visible().unwrap_or(false) {
        let _ = window.show();
    } else if !reopening {
        return;
    }
    let _ = window.emit_to(window.label(), "kuro-window-motion", 0u32);
}

fn hide_now(window: &WebviewWindow) {
    let _ = window.hide();
    crate::codex_popup::clear_hidden_content(window);
}

#[tauri::command]
pub(crate) fn finish_window_hide(window: WebviewWindow, ticket: u32) {
    let Some(slot) = pending(window.label()) else {
        return;
    };
    if ticket != 0
        && slot
            .compare_exchange(ticket, 0, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    {
        hide_now(&window);
    }
}

pub(crate) fn hide(window: &WebviewWindow) {
    let Some(slot) = pending(window.label()) else {
        return;
    };
    if !window.is_visible().unwrap_or(true) {
        return;
    }
    if crate::input_hook::password_privacy_active() {
        slot.store(0, Ordering::Release);
        hide_now(window);
        return;
    }
    let ticket = NEXT.fetch_add(1, Ordering::Relaxed).max(1);
    if slot
        .compare_exchange(0, ticket, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    if window
        .emit_to(window.label(), "kuro-window-motion", ticket)
        .is_err()
    {
        finish_window_hide(window.clone(), ticket);
        return;
    }
    // A webview can still be loading or its renderer suspended. Never leave
    // an invisible, clickable window behind if it cannot acknowledge the exit.
    let target = window.clone();
    let fallback = std::thread::Builder::new()
        .name("window-hide".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_millis(450));
            if slot.load(Ordering::Acquire) == ticket {
                let window = target.clone();
                let _ = target.run_on_main_thread(move || finish_window_hide(window, ticket));
            }
        });
    if fallback.is_err() {
        finish_window_hide(window.clone(), ticket);
    }
}
