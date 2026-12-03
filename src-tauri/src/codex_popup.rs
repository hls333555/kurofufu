use crate::{AppState, WEBVIEW_BROWSER_ARGS};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const LABEL: &str = "codex-threads";
const ROW_HEIGHT: f64 = 44.0;
const MAX_HEIGHT: f64 = 134.0;
static CREATING: AtomicBool = AtomicBool::new(false);
static POPUP: Mutex<Option<PopupContent>> = Mutex::new(None);

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct PopupContent {
    threads: Vec<crate::companion::CodexThread>,
    language: String,
}

fn upward_geometry(
    pet: (i32, i32, i32, i32),
    area: (i32, i32, i32, i32),
    bounds: [f64; 4],
    scale: f64,
    rows: usize,
) -> Option<(i32, i32, LogicalSize<f64>)> {
    let (px, py, pw, _) = pet;
    let (ax, ay, aw, ah) = area;
    let [left, top, right, _] = bounds;
    let pad = (4.0 * scale).ceil() as i32;
    let gap = (6.0 * scale).ceil() as i32;
    let width = (((right - left) * pw as f64).round() as i32).clamp(1, (aw - pad * 2).max(1));
    let full_height = ((rows as f64 * ROW_HEIGHT + 2.0).min(MAX_HEIGHT) * scale).round() as i32;
    let anchor_x = px + (left * pw as f64).round() as i32;
    let anchor_y = py + (top * pet.3 as f64).round() as i32;
    let min_x = ax + pad;
    let min_y = ay + pad;
    let max_x = ax + aw - pad;
    let max_y = ay + ah - pad;
    let bottom = (anchor_y - gap).min(max_y);
    let above = bottom - min_y;
    let one_row = (ROW_HEIGHT * scale).round() as i32;
    let (x, y, height) = if above >= one_row {
        let height = full_height.min(above);
        (
            anchor_x.clamp(min_x, (max_x - width).max(min_x)),
            bottom - height,
            height,
        )
    } else {
        let height = full_height.min(max_y - min_y);
        let right_side = px + pw + gap;
        let left_side = px - gap - width;
        let x = if right_side + width <= max_x {
            right_side
        } else if left_side >= min_x {
            left_side
        } else {
            return None;
        };
        (
            x,
            anchor_y.clamp(min_y, (max_y - height).max(min_y)),
            height,
        )
    };
    Some((
        x,
        y,
        LogicalSize::new(width as f64 / scale, height as f64 / scale),
    ))
}

fn geometry(app: &AppHandle, rows: usize) -> Option<(i32, i32, LogicalSize<f64>)> {
    let state = app.state::<AppState>();
    let bounds = (*state.codex_stack_bounds.lock().unwrap())?;
    let (pet, fallback, scale) = crate::current_pet_rect_and_monitor(app)?;
    let main = app.get_webview_window("main")?;
    let area = main
        .current_monitor()
        .ok()
        .flatten()
        .map(|monitor| {
            let work = monitor.work_area();
            (
                work.position.x,
                work.position.y,
                work.size.width as i32,
                work.size.height as i32,
            )
        })
        .unwrap_or(fallback);
    upward_geometry(pet, area, bounds, scale, rows)
}

pub(crate) fn reposition(app: &AppHandle) {
    let Some(popup) = app.get_webview_window(LABEL) else {
        return;
    };
    let rows = POPUP
        .lock()
        .unwrap()
        .as_ref()
        .map(|content| content.threads.len());
    let (show_agent_sessions, always_on_top) = {
        let state = app.state::<AppState>();
        let settings = state.settings.lock().unwrap();
        (settings.show_agent_sessions, settings.always_on_top)
    };
    let placement = rows
        .filter(|_| {
            show_agent_sessions
                && crate::is_pet_visible(app)
                && !crate::input_hook::password_privacy_active()
        })
        .and_then(|rows| geometry(app, rows));
    if let Some((x, y, size)) = placement {
        let _ = popup.set_size(size);
        let _ = popup.set_position(PhysicalPosition::new(x, y));
        let _ = popup.set_always_on_top(always_on_top);
        if !popup.is_visible().unwrap_or(false) {
            let _ = popup.show();
        }
    } else if popup.is_visible().unwrap_or(false) {
        let _ = popup.hide();
    }
}

#[tauri::command]
pub(crate) async fn set_codex_popup(
    app: AppHandle,
    window: WebviewWindow,
    content: Option<PopupContent>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("The Codex list is controlled by the desktop pet".into());
    }
    let show = content
        .as_ref()
        .is_some_and(|content| !content.threads.is_empty());
    *POPUP.lock().unwrap() = content.filter(|_| show);
    if show
        && app.get_webview_window(LABEL).is_none()
        && CREATING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    {
        #[cfg(windows)]
        let transparent = !crate::win_needs_win7_ulw();
        #[cfg(not(windows))]
        let transparent = true;
        let result =
            WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("codex-threads.html".into()))
                .title("KuroFufu · Codex")
                .decorations(false)
                .resizable(false)
                .skip_taskbar(true)
                .transparent(transparent)
                .shadow(false)
                .focused(false)
                .accept_first_mouse(true)
                .visible(false)
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .build();
        CREATING.store(false, Ordering::Release);
        let created = result.map_err(|err| err.to_string())?;
        #[cfg(target_os = "macos")]
        crate::macos_window::track_codex_popup_hover(&created);
        let handle = app.clone();
        created.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                close_codex_popup(handle.clone());
            }
        });
    }
    reposition(&app);
    let content = POPUP.lock().unwrap().clone();
    let _ = app.emit_to(LABEL, "kuro-codex-popup", content);
    Ok(())
}

#[tauri::command]
pub(crate) fn get_codex_popup() -> Option<PopupContent> {
    POPUP.lock().unwrap().clone()
}

#[tauri::command]
pub(crate) fn close_codex_popup(app: AppHandle) {
    *POPUP.lock().unwrap() = None;
    reposition(&app);
    let _ = app.emit_to("main", "kuro-codex-popup-close", ());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn popover_fits_above_the_pinned_header() {
        let (x, y, size) = upward_geometry(
            (200, 300, 420, 440),
            (0, 24, 1200, 800),
            [0.15, 0.0, 0.85, 0.1],
            1.0,
            8,
        )
        .unwrap();
        assert_eq!((x, y, size.width, size.height), (263, 160, 294.0, 134.0));
    }

    #[test]
    fn popover_uses_the_side_when_at_the_top_edge() {
        let (x, y, size) = upward_geometry(
            (200, 30, 420, 440),
            (0, 24, 1200, 800),
            [0.15, 0.0, 0.85, 0.1],
            1.0,
            2,
        )
        .unwrap();
        assert_eq!((x, y, size.width, size.height), (626, 30, 294.0, 90.0));
    }
}
