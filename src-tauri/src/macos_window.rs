use std::{cell::RefCell, ptr::NonNull};

use block2::RcBlock;
use objc2::{define_class, msg_send, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2::rc::{Retained, Weak};
use objc2_app_kit::{
    NSApplicationDidChangeScreenParametersNotification, NSEvent, NSEventMask, NSEventType, NSNormalWindowLevel, NSScreen,
    NSStatusWindowLevel, NSTrackingArea, NSTrackingAreaOptions, NSView, NSWindow, NSWindowCollectionBehavior as Behavior,
};
use objc2_core_foundation::{CFRetained, CFUUID};
use objc2_foundation::{
    NSNotification, NSNotificationCenter, NSNumber, NSObject, NSOperationQueue, NSPoint, NSRect, NSSize,
    NSString,
};
use tauri::menu::{CheckMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::AppState;

const DISPLAY_ITEM_PREFIX: &str = "mac_display:";
const FREE_PLACEMENT_ITEM: &str = "mac_display_free";

#[link(name = "ColorSync", kind = "framework")]
extern "C" {
    fn CGDisplayCreateUUIDFromDisplayID(display: u32) -> Option<NonNull<CFUUID>>;
}

struct Display {
    id: String,
    name: String,
    visible_frame: NSRect,
}

struct DisplayMenu(std::sync::Mutex<Submenu<tauri::Wry>>);

fn displays(mtm: MainThreadMarker) -> Vec<Display> {
    // AppKit returns the primary display first.
    NSScreen::screens(mtm)
        .iter()
        .filter_map(|screen| {
            let number = screen
                .deviceDescription()
                .objectForKey(&NSString::from_str("NSScreenNumber"))?
                .downcast::<NSNumber>()
                .ok()?
                .unsignedIntValue();
            let id = unsafe { CGDisplayCreateUUIDFromDisplayID(number) }
                .map(|uuid| unsafe { CFRetained::from_raw(uuid) })
                .and_then(|uuid| CFUUID::new_string(None, Some(&uuid)))
                .map(|uuid| uuid.to_string())
                .unwrap_or_else(|| number.to_string());
            Some(Display {
                id,
                name: screen.localizedName().to_string(),
                visible_frame: screen.visibleFrame(),
            })
        })
        .collect()
}

fn target_display<'a>(displays: &'a [Display], preferred: Option<&str>) -> Option<&'a Display> {
    preferred
        .and_then(|id| displays.iter().find(|display| display.id == id))
        .or_else(|| displays.first())
}

fn with_native_window<T>(
    window: &WebviewWindow,
    action: impl FnOnce(MainThreadMarker, &NSWindow) -> T,
) -> Option<T> {
    let mtm = MainThreadMarker::new()?;
    let native = window.ns_window().ok()?.cast::<NSWindow>();
    // Tauri owns the NSWindow, and the reference stays on the main thread for this call.
    let native = unsafe { native.as_ref()? };
    Some(action(mtm, native))
}

thread_local! {
    static PET_MOUSE_DOWN: RefCell<Option<Retained<NSEvent>>> = const { RefCell::new(None) };
    static CODEX_POPUP_HOVER: RefCell<Option<Retained<CodexPopupHover>>> = const { RefCell::new(None) };
}

struct CodexPopupHoverState {
    app: AppHandle,
    view: Weak<NSView>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = CodexPopupHoverState]
    struct CodexPopupHover;

    impl CodexPopupHover {
        #[unsafe(method(mouseEntered:))]
        fn mouse_entered(&self, event: &NSEvent) {
            self.report_position(event);
        }

        #[unsafe(method(mouseMoved:))]
        fn mouse_moved(&self, event: &NSEvent) {
            self.report_position(event);
        }

        #[unsafe(method(mouseExited:))]
        fn mouse_exited(&self, _event: &NSEvent) {
            self.emit(None);
        }
    }
);

impl CodexPopupHover {
    fn report_position(&self, event: &NSEvent) {
        let point = self.ivars().view.load().and_then(|view| {
            let bounds = view.bounds();
            let point = view.convertPoint_fromView(event.locationInWindow(), None);
            let x = (point.x - bounds.origin.x) / bounds.size.width;
            let y = (point.y - bounds.origin.y) / bounds.size.height;
            let y = if view.isFlipped() { y } else { 1.0 - y };
            ((0.0..1.0).contains(&x) && (0.0..1.0).contains(&y)).then_some([x, y])
        });
        self.emit(point);
    }

    fn emit(&self, point: Option<[f64; 2]>) {
        let _ = self.ivars().app.emit_to("codex-threads", "kuro-codex-popup-hover", point);
    }
}

pub(crate) fn track_codex_popup_hover(window: &WebviewWindow) {
    let window = window.clone();
    let _ = window.clone().run_on_main_thread(move || {
        with_native_window(&window, |mtm, native| {
            let Some(view) = native.contentView() else { return };
            let owner = CodexPopupHover::alloc(mtm).set_ivars(CodexPopupHoverState {
                app: window.app_handle().clone(),
                view: Weak::new(&view),
            });
            let owner: Retained<CodexPopupHover> = unsafe { msg_send![super(owner), init] };
            // WKWebView normally tracks moves only while key. Keep this popup interactive after Codex takes focus.
            let options = NSTrackingAreaOptions::ActiveAlways | NSTrackingAreaOptions::InVisibleRect
                | NSTrackingAreaOptions::MouseEnteredAndExited | NSTrackingAreaOptions::MouseMoved;
            // AppKit holds the tracking area, and the popup keeps this owner alive until exit.
            let area = unsafe { NSTrackingArea::initWithRect_options_owner_userInfo(
                NSTrackingArea::alloc(), view.bounds(), options, Some(&owner), None,
            ) };
            view.addTrackingArea(&area);
            CODEX_POPUP_HOVER.with(|slot| slot.replace(Some(owner)));
        });
    });
}

pub(crate) fn track_pet_mouse_down(window: &WebviewWindow) {
    let Some(number) = with_native_window(window, |_, native| native.windowNumber()) else {
        return;
    };
    let handler = RcBlock::new(move |event: NonNull<NSEvent>| {
        let current = unsafe { event.as_ref() };
        PET_MOUSE_DOWN.with(|saved| {
            let event = if current.r#type() == NSEventType::LeftMouseDown && current.windowNumber() == number {
                unsafe { Retained::retain(event.as_ptr()) }
            } else {
                None
            };
            saved.replace(event);
        });
        event.as_ptr()
    });
    // AppKit copies the handler and keeps the local monitor registered until app exit.
    let _ = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(
        NSEventMask::LeftMouseDown | NSEventMask::LeftMouseUp,
        &handler,
    ) };
}

pub(crate) fn drag_from_pet_mouse_down(window: &WebviewWindow) -> bool {
    with_native_window(window, |_, native| {
        // Cocoa needs the original mouse-down, even when movement confirms a drag later.
        if let Some(event) = PET_MOUSE_DOWN.with(|saved| saved.take()) {
            native.performWindowDragWithEvent(&event);
            true
        } else {
            false
        }
    }).unwrap_or(false)
}

fn bottom_right_frame(visible: NSRect, size: NSSize) -> NSRect {
    const RIGHT_MARGIN: f64 = 28.0;
    const BOTTOM_MARGIN: f64 = 16.0;
    NSRect::new(
        NSPoint::new(
            (visible.origin.x + visible.size.width - size.width - RIGHT_MARGIN)
                .max(visible.origin.x),
            visible.origin.y + BOTTOM_MARGIN,
        ),
        size,
    )
}

pub fn place(window: &WebviewWindow, preferred: Option<&str>) -> bool {
    with_native_window(window, |mtm, native| {
        let connected = displays(mtm);
        let Some(display) = target_display(&connected, preferred) else {
            return false;
        };
        native
            .setFrameOrigin(bottom_right_frame(display.visible_frame, native.frame().size).origin);
        true
    })
    .unwrap_or(false)
}

fn anchored_frame(frame: NSRect, size: NSSize, lift: f64) -> NSRect {
    // AppKit uses bottom-left screen coordinates, in points. Only the
    // temporary work-area correction should ever move the bottom edge.
    NSRect::new(
        NSPoint::new(
            frame.origin.x + frame.size.width - size.width,
            frame.origin.y + lift,
        ),
        size,
    )
}

pub fn resize_anchored(window: &WebviewWindow, width: f64, height: f64, lift: f64) {
    let window = window.clone();
    let _ = window.clone().run_on_main_thread(move || {
        let preferred = window
            .state::<AppState>()
            .settings
            .lock()
            .unwrap()
            .display_id
            .clone();
        let _ = with_native_window(&window, |mtm, native| {
            let size = NSSize::new(width, height);
            let old = native.frame();
            let frame = preferred
                .as_deref()
                .and_then(|id| {
                    let connected = displays(mtm);
                    target_display(&connected, Some(id))
                        .map(|display| bottom_right_frame(display.visible_frame, size))
                })
                .unwrap_or_else(|| anchored_frame(old, size, lift));
            if frame != old {
                native.setFrame_display(frame, true);
            }
        });
    });
}

pub fn is_at_display_corner(window: &WebviewWindow, preferred: &str) -> bool {
    with_native_window(window, |mtm, native| {
        let connected = displays(mtm);
        let Some(display) = target_display(&connected, Some(preferred)) else {
            return true;
        };
        let frame = native.frame();
        let expected = bottom_right_frame(display.visible_frame, frame.size).origin;
        (frame.origin.x - expected.x).abs() <= 1.0 && (frame.origin.y - expected.y).abs() <= 1.0
    })
    .unwrap_or(true)
}

pub fn configure_fullscreen(window: &WebviewWindow, always_on_top: bool) {
    let window = window.clone();
    let _ = window.clone().run_on_main_thread(move || {
        let _ = with_native_window(&window, |_, native| {
            let mut behavior = native.collectionBehavior();
            behavior.remove(Behavior::MoveToActiveSpace | Behavior::Managed | Behavior::Transient);
            behavior.insert(Behavior::CanJoinAllSpaces | Behavior::Stationary);
            behavior.remove(
                Behavior::FullScreenPrimary
                    | Behavior::FullScreenAuxiliary
                    | Behavior::FullScreenNone,
            );

            if objc2::available!(macos = 13.0) {
                behavior.remove(Behavior::Primary | Behavior::Auxiliary);
                behavior.insert(Behavior::CanJoinAllApplications);
            } else {
                behavior.insert(Behavior::FullScreenAuxiliary);
            }

            native.setCollectionBehavior(behavior);
            native.setLevel(if always_on_top {
                NSStatusWindowLevel
            } else {
                NSNormalWindowLevel
            });
        });
    });
}

pub fn create_display_menu(app: &AppHandle) -> tauri::Result<Submenu<tauri::Wry>> {
    let menu = Submenu::with_id(app, "mac_display_menu", "选择显示器", true)?;
    populate_menu(app, &menu)?;
    if let Some(current) = app.try_state::<DisplayMenu>() {
        let old = std::mem::replace(&mut *current.0.lock().unwrap(), menu.clone());
        drop(old);
        return Ok(menu);
    }
    app.manage(DisplayMenu(std::sync::Mutex::new(menu.clone())));

    let handle = app.clone();
    let observer = RcBlock::new(move |_: NonNull<NSNotification>| {
        restore_pinned_position(&handle);
        let _ = refresh_menu(&handle);
    });
    // The notification center retains the observer for the lifetime of the app.
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSApplicationDidChangeScreenParametersNotification),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &observer,
        );
    }
    Ok(menu)
}

pub fn refresh_menu(app: &AppHandle) -> tauri::Result<()> {
    let Some(menu) = app.try_state::<DisplayMenu>() else {
        return Ok(());
    };
    let menu = menu.0.lock().unwrap().clone();
    populate_menu(app, &menu)
}

fn populate_menu(app: &AppHandle, menu: &Submenu<tauri::Wry>) -> tauri::Result<()> {
    let Some(mtm) = MainThreadMarker::new() else {
        return Ok(());
    };
    let preferred = app
        .state::<AppState>()
        .settings
        .lock()
        .unwrap()
        .display_id
        .clone();
    let connected = displays(mtm);
    let selected = preferred
        .as_deref()
        .and_then(|id| target_display(&connected, Some(id)));

    for index in (0..menu.items()?.len()).rev() {
        menu.remove_at(index)?;
    }
    for (index, display) in connected.iter().enumerate() {
        let label = if index == 0 {
            format!("{}（主显示器）", display.name)
        } else {
            format!("{}（显示器 {}）", display.name, index + 1)
        };
        let item = CheckMenuItem::with_id(
            app,
            format!("{DISPLAY_ITEM_PREFIX}{}", display.id),
            label,
            true,
            selected.is_some_and(|selected| selected.id == display.id),
            None::<&str>,
        )?;
        menu.append(&item)?;
    }
    let free = CheckMenuItem::with_id(
        app,
        FREE_PLACEMENT_ITEM,
        "自由摆放",
        true,
        preferred.is_none(),
        None::<&str>,
    )?;
    menu.append(&free)
}

pub fn restore_pinned_position(app: &AppHandle) {
    let preferred = app
        .state::<AppState>()
        .settings
        .lock()
        .unwrap()
        .display_id
        .clone();
    if let Some(id) = preferred.as_deref() {
        if let Some(window) = app.get_webview_window("main") {
            place(&window, Some(id));
        }
    }
}

pub fn handle_display_menu(app: &AppHandle, item_id: &str) {
    let preferred = match item_id.strip_prefix(DISPLAY_ITEM_PREFIX) {
        Some(id) => Some(id.to_owned()),
        None if item_id == FREE_PLACEMENT_ITEM => None,
        None => return,
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Some(id) = preferred.as_deref() {
        if !place(&window, Some(id)) {
            return;
        }
    }
    let position = crate::mac_saved_position(&window);
    let state = app.state::<AppState>();
    let updated = {
        let mut settings = state.settings.lock().unwrap();
        settings.display_id = preferred;
        if let Some(position) = position {
            settings.x = Some(position.x);
            settings.y = Some(position.y);
        }
        state.writer.save();
        settings.clone()
    };
    let _ = refresh_menu(app);
    let _ = app.emit("kuro-settings", updated);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn banners_keep_the_pet_anchored_except_for_temporary_work_area_lift() {
        let mut frame = NSRect::new(NSPoint::new(170.0, 250.0), NSSize::new(277.0, 329.0));
        for height in [378.0, 329.0, 290.0, 313.0, 329.0, 378.0, 329.0] {
            frame = anchored_frame(frame, NSSize::new(277.0, height), 0.0);
            assert_eq!(frame.origin, NSPoint::new(170.0, 250.0));
            assert_eq!(frame.size.height, height);
        }
        let shifted = anchored_frame(frame, NSSize::new(300.0, 378.0), -20.0);
        assert_eq!(shifted.origin, NSPoint::new(147.0, 230.0));
        assert_eq!(anchored_frame(shifted, frame.size, 20.0), frame);
    }

    #[test]
    fn corners_use_global_appkit_coordinates() {
        let visible = NSRect::new(NSPoint::new(-2304.0, 120.0), NSSize::new(2304.0, 1250.0));
        let frame = bottom_right_frame(visible, NSSize::new(260.0, 410.0));
        assert_eq!(frame.origin, NSPoint::new(-288.0, 136.0));
    }

    #[test]
    fn disconnected_preference_falls_back_to_primary() {
        let screen = |id: &str| Display {
            id: id.to_owned(),
            name: id.to_owned(),
            visible_frame: NSRect::default(),
        };
        let connected = [screen("main"), screen("external")];
        assert_eq!(
            target_display(&connected, Some("external")).unwrap().id,
            "external"
        );
        assert_eq!(
            target_display(&connected, Some("absent")).unwrap().id,
            "main"
        );
    }
}
