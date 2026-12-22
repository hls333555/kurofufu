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
static CREATION: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());
static POPUP: Mutex<Option<PopupContent>> = Mutex::new(None);

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct PopupContent {
    threads: Vec<crate::companion::CodexThread>,
    language: String,
    #[serde(rename = "petWidth")]
    pet_width: u32,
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

struct Layout {
    pet: (i32, i32, i32, i32),
    area: (i32, i32, i32, i32),
    bounds: [f64; 4],
    scale: f64,
}

fn layout(app: &AppHandle) -> Option<Layout> {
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
    Some(Layout {
        pet,
        area,
        bounds,
        scale,
    })
}

impl Layout {
    fn list(&self, rows: usize) -> Option<(i32, i32, LogicalSize<f64>)> {
        upward_geometry(self.pet, self.area, self.bounds, self.scale, rows)
    }

    fn tip(&self, rows: usize, periods: usize, banner: bool) -> (i32, i32, LogicalSize<f64>) {
        let (px, py, pw, ph) = self.pet;
        let (ax, ay, aw, ah) = self.area;
        let [left, top, right, bottom] = self.bounds;
        let gap = (6.0 * self.scale).ceil() as i32;
        let header_top = py + (top * ph as f64).round() as i32;
        let header_bottom = py + (bottom * ph as f64).round() as i32;
        let header_left = px + (left * pw as f64).round() as i32;
        let header_width = ((right - left) * pw as f64).round() as i32;
        let width = header_width
            .max((264.0 * self.scale).round() as i32)
            .min(aw);
        let height = ((43.0 + 27.0 * periods as f64) * self.scale).round() as i32;
        let x = (header_left + (header_width - width) / 2).clamp(ax, ax + aw - width);
        let anchor = if rows > 0 {
            self.list(rows)
                .map_or(header_top, |(_, y, _)| y.min(header_top))
        } else {
            header_top
        };
        // While the update notice occupies the space above the list, place
        // the hover card above the whole main window instead of covering it.
        let anchor = if banner { anchor.min(py) } else { anchor };
        let above = anchor - gap - height;
        let y = if above >= ay {
            above
        } else {
            header_bottom + gap
        };
        (
            x,
            y.clamp(ay, (ay + ah - height).max(ay)),
            LogicalSize::new(width as f64 / self.scale, height as f64 / self.scale),
        )
    }
}

const TIP_LABEL: &str = "agent-quota";
static TIP: Mutex<Option<QuotaTip>> = Mutex::new(None);
static CREATING_TIP: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct QuotaTip {
    quota: crate::companion::agent_quota::Quota,
    language: String,
}

#[tauri::command]
pub(crate) fn get_agent_quota_tip() -> Option<QuotaTip> {
    TIP.lock().unwrap().clone()
}

#[tauri::command]
pub(crate) async fn set_agent_quota_tip(
    app: AppHandle,
    window: WebviewWindow,
    content: Option<QuotaTip>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the desktop pet controls the quota tooltip".into());
    }
    let show = content.is_some();
    *TIP.lock().unwrap() = content;
    if show
        && app.get_webview_window(TIP_LABEL).is_none()
        && !CREATING_TIP.swap(true, Ordering::AcqRel)
    {
        let result =
            WebviewWindowBuilder::new(&app, TIP_LABEL, WebviewUrl::App("agent-quota.html".into()))
                .title("KuroFufu · AI")
                .decorations(false)
                .resizable(false)
                .skip_taskbar(true)
                .transparent(true)
                .shadow(false)
                .focused(false)
                .focusable(false)
                .visible(false)
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .build();
        CREATING_TIP.store(false, Ordering::Release);
        let tip = result.map_err(|err| err.to_string())?;
        tip.set_ignore_cursor_events(true)
            .map_err(|err| err.to_string())?;
    }
    position_tip(&app);
    if let Some(content) = get_agent_quota_tip() {
        let _ = app.emit_to(TIP_LABEL, "kuro-agent-quota-tip", content);
    }
    Ok(())
}

fn position_tip(app: &AppHandle) {
    let Some(tip) = app.get_webview_window(TIP_LABEL) else {
        return;
    };
    let content = get_agent_quota_tip();
    let placement = content.and_then(|content| {
        let (session_visible, always_on_top, banner) = {
            let state = app.state::<AppState>();
            let settings = state.settings.lock().unwrap();
            if !settings.quota_row_visible() || settings.companion_provider != content.quota.provider {
                return None;
            }
            (settings.session_row_visible(), settings.always_on_top, settings.update_height > 0)
        };
        if crate::input_hook::password_privacy_active() || !crate::is_pet_visible(app) {
            return None;
        }
        let rows = POPUP
            .lock()
            .unwrap()
            .as_ref()
            .filter(|_| session_visible)
            .map_or(0, |p| p.threads.len());
        Some((
            layout(app)?.tip(rows, content.quota.windows.len(), banner),
            always_on_top,
        ))
    });
    if let Some(((x, y, size), top)) = placement {
        let _ = tip.set_size(size);
        let _ = tip.set_position(PhysicalPosition::new(x, y));
        let _ = tip.set_always_on_top(top);
        crate::window_motion::show(&tip);
    } else {
        crate::window_motion::hide(&tip);
    }
}

pub(crate) fn reposition(app: &AppHandle) {
    position_tip(app);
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
        (settings.session_row_visible(), settings.always_on_top)
    };
    let placement = rows
        .filter(|_| {
            show_agent_sessions
                && crate::is_pet_visible(app)
                && !crate::input_hook::password_privacy_active()
        })
        .and_then(|rows| layout(app)?.list(rows));
    if let Some((x, y, size)) = placement {
        let _ = popup.set_size(size);
        let _ = popup.set_position(PhysicalPosition::new(x, y));
        let _ = popup.set_always_on_top(always_on_top);
        crate::window_motion::show(&popup);
    } else {
        crate::window_motion::hide(&popup);
    }
}

// Build off the UI thread. A click during preloading must wait for the same
// window, not try to position or send rows to a window that doesn't exist yet.
async fn ensure_popup(app: &AppHandle) -> Result<(), String> {
    let _guard = CREATION.lock().await;
    if app.get_webview_window(LABEL).is_none() {
        #[cfg(windows)]
        let transparent = !crate::win_needs_win7_ulw();
        #[cfg(not(windows))]
        let transparent = true;
        let builder =
            WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("codex-threads.html".into()))
                .title("KuroFufu · Codex")
                .decorations(false)
                .resizable(false)
                .skip_taskbar(true)
                .transparent(transparent)
                .shadow(false)
                .focused(false)
                .accept_first_mouse(true)
                .visible(false)
                .additional_browser_args(WEBVIEW_BROWSER_ARGS);
        // Keep the empty list responsive to show events without running it at foreground speed.
        #[cfg(target_os = "macos")]
        let builder = builder
            .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Throttle);
        let created = builder.build().map_err(|err| err.to_string())?;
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
    Ok(())
}

#[tauri::command]
pub(crate) async fn prepare_codex_popup(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("The Codex list is controlled by the desktop pet".into());
    }
    ensure_popup(window.app_handle()).await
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
    if show {
        ensure_popup(&app).await?;
    }
    // Each geometry getter otherwise makes its own synchronous trip to the
    // event loop. Position, show and send the latest rows in one UI task.
    let handle = app.clone();
    app.run_on_main_thread(move || {
        reposition(&handle);
        if let Some(content) = get_codex_popup() {
            let _ = handle.emit_to(LABEL, "kuro-codex-popup", content);
        }
    })
    .map_err(|err| err.to_string())
}

// Keep the rendered rows for the exit. A temporary hide (for example via
// the tray) must preserve the contents for the next show.
pub(crate) fn clear_hidden_content(window: &WebviewWindow) {
    match window.label() {
        LABEL if POPUP.lock().unwrap().is_none() => {
            let _ = window.emit_to(LABEL, "kuro-codex-popup", ());
        }
        TIP_LABEL if TIP.lock().unwrap().is_none() => {
            let _ = window.emit_to(TIP_LABEL, "kuro-agent-quota-tip", ());
        }
        _ => {}
    }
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
    fn quota_tip_tracks_the_list_and_falls_below_the_header_near_the_edge() {
        let mut layout = Layout {
            pet: (200, 300, 420, 440),
            area: (0, 24, 1200, 800),
            bounds: [0.15, 0.0, 0.85, 60.0 / 440.0],
            scale: 1.0,
        };
        let (x, y, size) = layout.tip(0, 1, false);
        assert_eq!((x, y, size.height), (263, 224, 70.0));
        let (_, y, size) = layout.tip(8, 2, false);
        assert_eq!(
            y as f64 + size.height + 6.0,
            layout.list(8).unwrap().1 as f64
        );
        layout.pet.1 = 150;
        assert_eq!(layout.tip(8, 2, false).1, 216);
        layout.pet.1 = 30;
        assert_eq!(layout.tip(0, 1, false).1, 96);
    }

    #[test]
    fn quota_tip_clears_the_update_banner_above_an_expanded_list() {
        let layout = Layout {
            pet: (200, 300, 420, 650),
            area: (0, 24, 1200, 800),
            bounds: [0.15, 190.0 / 650.0, 0.85, 250.0 / 650.0],
            scale: 1.0,
        };
        assert_eq!(layout.list(3).unwrap().1, 350);
        assert_eq!(layout.tip(3, 2, true).1, 300 - 6 - 97);
    }

    #[test]
    fn quota_only_tip_anchors_to_the_compact_bar() {
        let mut layout = Layout {
            pet: (200, 300, 420, 440),
            area: (0, 24, 1200, 800),
            bounds: [0.15, 1.0 / 440.0, 0.85, 29.0 / 440.0],
            scale: 1.0,
        };
        assert_eq!(layout.tip(0, 2, false).1, 301 - 6 - 97);
        layout.pet.1 = 30;
        assert_eq!(layout.tip(0, 1, false).1, 30 + 29 + 6);
    }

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
