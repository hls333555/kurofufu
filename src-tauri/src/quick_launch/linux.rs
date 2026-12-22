use gtk::prelude::*;
use gtk::{gio, glib};
use std::path::Path;

pub(super) fn choose_app(owner: &tauri::WebviewWindow, title: &str) -> Result<Option<String>, String> {
    let owner = owner.gtk_window().map_err(|err| err.to_string())?;
    let dialog = gtk::AppChooserDialog::for_content_type(
        Some(&owner), gtk::DialogFlags::MODAL, "application/octet-stream",
    );
    dialog.set_title(title);
    dialog.set_heading(&glib::markup_escape_text(title));
    dialog.widget().downcast::<gtk::AppChooserWidget>()
        .map_err(|_| "Application list is unavailable")?.set_show_all(true);
    let result = if dialog.run() == gtk::ResponseType::Ok {
        dialog.app_info()
            .and_then(|app| app.downcast::<gio::DesktopAppInfo>().ok())
            .and_then(|app| app.filename())
            .and_then(|path| path.into_os_string().into_string().ok())
            .map(Some).ok_or_else(|| "Select an installed desktop application".into())
    } else {
        Ok(None)
    };
    dialog.close();
    result
}

fn desktop_app(path: &str) -> Option<gio::DesktopAppInfo> {
    let path = Path::new(path);
    if !path.is_absolute() || path.extension().is_none_or(|ext| ext != "desktop") || !path.is_file() {
        return None;
    }
    gio::DesktopAppInfo::from_filename(path)
}

// Read the .desktop file on a worker. Only immutable icon data crosses
// threads. Keep GTK's theme lookup and its async callbacks on the GTK loop.
fn icon_descriptor(path: &str) -> Result<Option<glib::Variant>, String> {
    let app = desktop_app(path).ok_or("Application icon is unavailable")?;
    Ok(app.icon().and_then(|icon| icon.serialize()))
}

pub(super) async fn load_application_icon(
    window: &tauri::WebviewWindow,
    path: String,
) -> Result<String, String> {
    let descriptor = tauri::async_runtime::spawn_blocking(move || icon_descriptor(&path))
        .await
        .map_err(|err| err.to_string())??;
    let (send, mut receive) = tauri::async_runtime::channel(1);
    window
        .run_on_main_thread(move || {
            glib::MainContext::ref_thread_default().spawn_local(async move {
                let _ = send.try_send(application_icon(descriptor).await);
            });
        })
        .map_err(|err| err.to_string())?;
    receive
        .recv()
        .await
        .flatten()
        .ok_or_else(|| "Application icon is unavailable".into())
}

async fn application_icon(descriptor: Option<glib::Variant>) -> Option<String> {
    let theme = gtk::IconTheme::default()?;
    let flags = gtk::IconLookupFlags::FORCE_SIZE;
    let selected = descriptor
        .as_ref()
        .and_then(gio::Icon::deserialize)
        .and_then(|icon| theme.lookup_by_gicon(&icon, 128, flags));
    let loaded = match selected {
        Some(info) => info.load_icon_future().await.ok(),
        None => None,
    };
    let icon = match loaded {
        Some(icon) => icon,
        None => theme
            .lookup_icon("application-x-executable", 128, flags)?
            .load_icon_future()
            .await
            .ok()?,
    };
    let output = gio::MemoryOutputStream::new_resizable();
    icon.save_to_streamv_future(&output, "png", &[])
        .await
        .ok()?;
    output.close_future(glib::Priority::DEFAULT).await.ok()?;
    Some(glib::base64_encode(output.steal_as_bytes().as_ref()).to_string())
}

pub(super) fn open_app(path: &str) -> Result<(), String> {
    desktop_app(path).ok_or("Desktop application is no longer available")?
        .launch(&[], gio::AppLaunchContext::NONE).map_err(|err| err.to_string())
}
