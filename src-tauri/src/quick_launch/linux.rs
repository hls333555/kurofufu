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

pub(super) fn application_icon(path: &str) -> Option<String> {
    let app = desktop_app(path)?;
    let theme = gtk::IconTheme::default()?;
    let flags = gtk::IconLookupFlags::FORCE_SIZE;
    let icon = app.icon()
        .and_then(|icon| theme.lookup_by_gicon(&icon, 128, flags))
        .and_then(|info| info.load_icon().ok())
        .or_else(|| theme.load_icon("application-x-executable", 128, flags).ok().flatten())?;
    let png = icon.save_to_bufferv("png", &[]).ok()?;
    Some(glib::base64_encode(&png).to_string())
}

pub(super) fn open_app(path: &str) -> Result<(), String> {
    desktop_app(path).ok_or("Desktop application is no longer available")?
        .launch(&[], gio::AppLaunchContext::NONE).map_err(|err| err.to_string())
}
