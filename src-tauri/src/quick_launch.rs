use crate::{AppState, config::try_save_settings};
use tauri::{AppHandle, Manager, WebviewWindow};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(windows)]
mod windows;

#[derive(serde::Deserialize)]
pub(crate) struct HeadAlphaMask {
    width: usize,
    height: usize,
    bits: Vec<u8>,
}

#[derive(Default)]
pub(crate) struct HeadHitRegion {
    mask: Option<HeadAlphaMask>,
    transform: Option<[f64; 6]>,
}

impl HeadHitRegion {
    pub(crate) fn contains(&self, x: f64, y: f64) -> bool {
        let (Some(mask), Some([a, b, c, d, e, f])) = (&self.mask, self.transform) else {
            return false;
        };
        let determinant = a * d - b * c;
        let dx = x - e;
        let dy = y - f;
        let u = (d * dx - c * dy) / determinant;
        let v = (a * dy - b * dx) / determinant;
        if !(0.0..1.0).contains(&u) || !(0.0..1.0).contains(&v) {
            return false;
        }
        let pixel = (v * mask.height as f64) as usize * mask.width + (u * mask.width as f64) as usize;
        mask.bits[pixel >> 3] & (1 << (pixel & 7)) != 0
    }
}

#[tauri::command]
pub(crate) fn set_head_hit_region(
    window: WebviewWindow,
    transform: Option<[f64; 6]>,
    mask: Option<HeadAlphaMask>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Head hit testing requires the pet window".into());
    }
    if let Some(mask) = &mask {
        if !(1..=1024).contains(&mask.width)
            || !(1..=1024).contains(&mask.height)
            || mask.bits.len() != (mask.width * mask.height).div_ceil(8)
        {
            return Err("Invalid head mask".into());
        }
    }
    if let Some(values @ [a, b, c, d, _, _]) = transform {
        let determinant = a * d - b * c;
        if !values.iter().all(|value| value.is_finite()) || !determinant.is_finite() || determinant == 0.0 {
            return Err("Invalid head transform".into());
        }
    }
    let state = window.state::<AppState>();
    let mut region = state.head_hit_region.lock().unwrap();
    if mask.is_some() {
        region.mask = mask;
    }
    region.transform = transform;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{HeadAlphaMask, HeadHitRegion};

    #[cfg(target_os = "macos")]
    #[test]
    fn worker_reads_a_real_application_icon_and_rejects_missing_bundles() {
        tauri::async_runtime::block_on(async {
            let png = super::load_application_icon("/System/Library/CoreServices/Finder.app".into())
                .await.unwrap();
            assert!(png.starts_with("iVBORw0KGgo"));
            assert!(super::load_application_icon("/missing/kuro-test.app".into()).await.is_err());
        });
    }

    #[test]
    fn moved_and_rotated_head_keeps_its_transparent_corner() {
        let mut head = HeadHitRegion {
            mask: Some(HeadAlphaMask { width: 2, height: 2, bits: vec![0b1110] }),
            transform: Some([0.25, 0.25, -0.25, 0.25, 0.4, 0.2]),
        };
        assert!(head.contains(0.525, 0.45));
        assert!(!head.contains(0.4, 0.325));
        head.transform.as_mut().unwrap()[4] += 0.4;
        assert!(!head.contains(0.525, 0.45));
        assert!(head.contains(0.925, 0.45));
        assert!(!head.contains(0.8, 0.325));
        head.transform = None;
        assert!(!head.contains(0.925, 0.45));
    }
}

async fn save_app(app: &AppHandle, path: Option<String>) -> Result<(), String> {
    let state = app.state::<AppState>();
    state
        .writer
        .checked(move |live| {
            let mut updated = live.lock().unwrap().clone();
            updated.quick_launch_app = path;
            try_save_settings(&updated).map_err(|err| err.to_string())?;
            live.lock().unwrap().quick_launch_app = updated.quick_launch_app;
            Ok(())
        })
        .await?;
    crate::publish_settings(app, false).await.map(|_| ())
}

#[cfg(target_os = "macos")]
fn is_application(path: &std::path::Path) -> bool {
    path.is_absolute()
        && path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
        && path.join("Contents/Info.plist").is_file()
}

fn selected_app(window: &WebviewWindow, expected_app: String) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Quick launch requires the pet window".into());
    }
    let state = window.state::<AppState>();
    let settings = state.settings.lock().unwrap();
    if settings.quick_launch_app.as_deref() == Some(expected_app.as_str()) {
        Ok(expected_app)
    } else {
        Err("The selected application has changed".into())
    }
}

#[cfg(target_os = "macos")]
fn application_icon(path: &str) -> Option<String> {
    use objc2::AnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSWorkspace};
    use objc2_foundation::{NSDataBase64EncodingOptions, NSDictionary, NSPoint, NSRect, NSSize, NSString};

    if !is_application(std::path::Path::new(path)) {
        return None;
    }
    let icon = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path));
    let mut rect = NSRect::new(NSPoint::new(0., 0.), NSSize::new(128., 128.));
    let image = unsafe { icon.CGImageForProposedRect_context_hints(&mut rect, None, None) }?;
    let bitmap = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &image);
    let properties = NSDictionary::new();
    let png = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &properties) }?;
    Some(png.base64EncodedStringWithOptions(NSDataBase64EncodingOptions::empty()).to_string())
}

#[tauri::command]
pub(crate) async fn get_quick_launch_icon(
    window: WebviewWindow,
    expected_app: String,
) -> Result<String, String> {
    let path = selected_app(&window, expected_app)?;
    #[cfg(target_os = "linux")]
    return linux::load_application_icon(&window, path).await;
    #[cfg(not(target_os = "linux"))]
    load_application_icon(path).await
}

#[cfg(not(target_os = "linux"))]
async fn load_application_icon(path: String) -> Result<String, String> {
    // Keep the AppKit objects local to one worker and its autorelease pool.
    // Only the encoded PNG leaves it. No file checks on the UI thread.
    #[cfg(target_os = "macos")]
    let icon = tauri::async_runtime::spawn_blocking(move || {
        objc2::rc::autoreleasepool(|_| application_icon(&path))
    })
    .await
    .map_err(|err| err.to_string())?;
    #[cfg(windows)]
    let icon = tauri::async_runtime::spawn_blocking(move || windows::application_icon(&path))
        .await
        .map_err(|err| err.to_string())?;
    icon.ok_or_else(|| "Application icon is unavailable".into())
}

#[tauri::command]
pub(crate) async fn choose_app(app: AppHandle, title: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSOpenPanel, NSModalResponseOK};
        use objc2_foundation::{NSArray, NSString, NSURL};

        let (send, mut receive) = tauri::async_runtime::channel(1);
        app.run_on_main_thread(move || {
            let mtm = MainThreadMarker::new().expect("application picker runs on the main thread");
            let panel = NSOpenPanel::openPanel(mtm);
            let title = NSString::from_str(&title);
            panel.setTitle(Some(&title));
            panel.setCanChooseFiles(true);
            panel.setCanChooseDirectories(false);
            panel.setAllowsMultipleSelection(false);
            panel.setTreatsFilePackagesAsDirectories(false);
            let applications = NSURL::fileURLWithPath_isDirectory(&NSString::from_str("/Applications"), true);
            panel.setDirectoryURL(Some(&applications));
            let app_extension = NSString::from_str("app");
            // Filter packages by extension using AppKit without an extra Uniform Type Identifiers dependency.
            #[allow(deprecated)]
            panel.setAllowedFileTypes(Some(&NSArray::from_slice(&[&*app_extension])));
            let path = if panel.runModal() == NSModalResponseOK {
                panel.URL().and_then(|url| url.path()).map(|path| path.to_string())
            } else {
                None
            };
            let _ = send.try_send(path);
        }).map_err(|err| err.to_string())?;

        if let Some(path) = receive.recv().await.ok_or("Application picker closed")? {
            let path = tauri::async_runtime::spawn_blocking(move || {
                is_application(std::path::Path::new(&path)).then_some(path)
            }).await.map_err(|e| e.to_string())?;
            let Some(path) = path else {
                return Err("Select a macOS application bundle".into());
            };
            save_app(&app, Some(path)).await?;
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        let owner = crate::win7_layered::hwnd().map(|hwnd| hwnd as isize).or_else(|| {
            app.get_webview_window("main")
                .and_then(|window| window.hwnd().ok()).map(|hwnd| hwnd.0 as isize)
        }).unwrap_or(0);
        let path = tauri::async_runtime::spawn_blocking(move || windows::choose_app(owner, &title))
            .await.map_err(|err| err.to_string())??;
        if let Some(path) = path {
            save_app(&app, Some(path)).await?;
        }
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        let owner = app.get_webview_window("main").ok_or("Pet window is unavailable")?;
        let (send, mut receive) = tauri::async_runtime::channel(1);
        app.run_on_main_thread(move || {
            let _ = send.try_send(linux::choose_app(&owner, &title));
        }).map_err(|err| err.to_string())?;
        if let Some(path) = receive.recv().await.ok_or("Application picker closed")?? {
            save_app(&app, Some(path)).await?;
        }
        Ok(())
    }
}

#[tauri::command]
pub(crate) async fn clear_app(app: AppHandle) -> Result<(), String> {
    save_app(&app, None).await
}

#[tauri::command]
pub(crate) async fn launch_app(window: WebviewWindow, expected_app: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    use linux::open_app;
    #[cfg(windows)]
    use windows::open_app;

    let path = selected_app(&window, expected_app)?;
    tauri::async_runtime::spawn_blocking(move || open_app(&path))
        .await.map_err(|err| err.to_string())?
}

#[cfg(target_os = "macos")]
fn open_app(path: &str) -> Result<(), String> {
    if !is_application(std::path::Path::new(path)) {
        return Err("Application bundle is no longer available".into());
    }
    let output = std::process::Command::new("/usr/bin/open")
        .arg("-a")
        .arg(path)
        .output()
        .map_err(|err| err.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}
