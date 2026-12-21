use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

fn default_fufu_breed() -> String {
    "miku-fufu".to_string()
}

fn default_mcp_enabled() -> bool {
    crate::mcp::is_available()
}

fn default_privacy_password_guard() -> bool {
    true
}

fn default_show_agent_info() -> bool {
    true
}

fn default_companion_provider() -> String {
    "codex".into()
}

fn default_show_codex_compaction_counts() -> bool {
    true
}

fn default_mcp_port() -> u16 {
    27420
}

fn default_obs_enabled() -> bool {
    false
}

fn default_obs_port() -> u16 {
    27421
}

fn default_obs_hide_pet() -> bool {
    false
}

fn default_render_mode() -> String {
    "2d".to_string()
}

pub fn default_collar_color() -> String {
    "none".to_string()
}

pub fn normalize_collar_color(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "red" => "red".to_string(),
        "blue" => "blue".to_string(),
        "pink" => "pink".to_string(),
        "green" => "green".to_string(),
        _ => "none".to_string(),
    }
}

pub fn default_headphone_mode() -> String {
    "off".to_string()
}

pub fn normalize_headphone_mode(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "auto" => "auto".to_string(),
        "on" => "on".to_string(),
        _ => "off".to_string(),
    }
}

pub fn default_fps_cap() -> u16 {
    0
}

pub fn normalize_fps_cap(raw: u16) -> u16 {
    match raw {
        30 => 30,
        60 => 60,
        _ => 0,
    }
}

pub fn default_language() -> String {
    "auto".to_string()
}

pub fn normalize_language(raw: &str) -> String {
    crate::i18n::normalize_language_setting(raw)
}

pub fn default_keyboard_layout() -> String {
    if cfg!(feature = "layout-108") {
        "108".to_string()
    } else {
        "65".to_string()
    }
}

pub fn normalize_keyboard_layout(raw: &str) -> String {
    if raw.trim() == "108" {
        "108".to_string()
    } else {
        "65".to_string()
    }
}

pub fn default_keyboard_orientation() -> String {
    "fufu".to_string()
}

pub fn normalize_keyboard_orientation(raw: &str) -> String {
    if raw.trim() == "viewer" {
        "viewer".to_string()
    } else {
        "fufu".to_string()
    }
}

pub fn default_twin_tail_key_mode() -> String {
    "smart".to_string()
}

pub fn normalize_twin_tail_key_mode(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "custom" => "custom".to_string(),
        "edge" => "edge".to_string(),
        "off" => "off".to_string(),
        _ => "smart".to_string(),
    }
}

pub fn default_twin_tail_key_ids() -> Vec<String> {
    vec![
        "enter".to_string(),
        "space".to_string(),
        "bs".to_string(),
        "esc".to_string(),
    ]
}

pub fn normalize_twin_tail_key_ids(raw: &[String]) -> Vec<String> {
    let mut out = Vec::with_capacity(raw.len().min(120));
    for item in raw {
        let clean: String = item
            .trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
            .take(24)
            .collect();
        if !clean.is_empty() && !out.contains(&clean) {
            out.push(clean);
            if out.len() >= 120 {
                break;
            }
        }
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum QuotaAction {
    Enable,
    Disable,
    Grant,
    Decline,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub x: Option<i32>,
    pub y: Option<i32>,
    #[cfg(target_os = "macos")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_id: Option<String>,
    #[cfg(windows)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub windows_display_id: Option<String>,
    pub scale: f64,
    pub always_on_top: bool,
    pub click_through_locked: bool,
    pub show_key_bubbles: bool,
    #[serde(default = "default_show_agent_info")]
    pub show_agent_sessions: bool,
    #[serde(default = "default_show_codex_compaction_counts")]
    pub show_codex_compaction_counts: bool,
    #[serde(default = "default_companion_provider")]
    pub companion_provider: String,
    #[serde(default = "default_show_agent_info")]
    pub show_agent_quota: bool,
    // The original display setting only authorized local data. Upgrades
    // must not opt users into an authenticated network request.
    #[serde(default)]
    pub allow_codex_quota_http: bool,
    #[serde(default)]
    pub codex_quota_prompt_dismissed: bool,
    // Published to the UI only, never restored from a settings snapshot.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub(crate) quota_save_error: Option<QuotaAction>,
    // The main window reports the two rows independently. Neither is persisted.
    #[serde(skip)]
    pub session_header_visible: bool,
    #[serde(skip)]
    pub quota_bar_visible: bool,
    // Height above the pet needed by the localized first-use dialog.
    #[serde(skip)]
    pub quota_prompt_height: u8,
    // Includes the header and any expanded rows below an update notice.
    #[serde(skip)]
    pub update_height: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quick_launch_app: Option<String>,
    #[serde(default)]
    pub companion_enabled: bool,
    #[serde(default)]
    pub companion_sound: bool,
    pub autostart: bool,
    #[serde(default = "default_fufu_breed", alias = "catBreed")]
    pub fufu_breed: String,
    #[serde(default = "default_mcp_enabled")]
    pub mcp_enabled: bool,
    #[serde(default = "default_mcp_port")]
    pub mcp_port: u16,
    #[serde(default = "default_keyboard_layout")]
    pub keyboard_layout: String,
    #[serde(default = "default_keyboard_orientation")]
    pub keyboard_orientation: String,
    #[serde(default = "default_privacy_password_guard")]
    pub privacy_password_guard: bool,
    #[serde(default = "default_twin_tail_key_mode", alias = "tailKeyMode")]
    pub twin_tail_key_mode: String,
    #[serde(default = "default_twin_tail_key_ids", alias = "tailKeyIds")]
    pub twin_tail_key_ids: Vec<String>,
    #[serde(default = "default_obs_enabled")]
    pub obs_enabled: bool,
    #[serde(default = "default_obs_port")]
    pub obs_port: u16,
    #[serde(default = "default_obs_hide_pet")]
    pub obs_hide_pet: bool,
    #[serde(default = "default_render_mode")]
    pub render_mode: String,
    #[serde(default = "default_collar_color")]
    pub collar_color: String,
    #[serde(default = "default_headphone_mode")]
    pub headphone_mode: String,
    #[serde(default = "default_fps_cap")]
    pub fps_cap: u16,
    #[serde(default = "default_language")]
    pub language: String,
}

impl AppSettings {
    // A full settings snapshot may be older than the user's latest consent decision.
    pub(crate) fn preserve_quota(&mut self, current: &Self) {
        self.show_agent_quota = current.show_agent_quota;
        self.allow_codex_quota_http = current.allow_codex_quota_http;
        self.codex_quota_prompt_dismissed = current.codex_quota_prompt_dismissed;
        self.quota_save_error = current.quota_save_error;
    }

    pub(crate) fn change_quota(
        &mut self,
        action: QuotaAction,
        persist: impl FnOnce(&Self) -> std::io::Result<()>,
    ) {
        use QuotaAction::*;
        if action == Grant && (!self.companion_enabled || self.companion_provider != "codex"
            || !self.show_agent_quota || self.allow_codex_quota_http)
        {
            return;
        }
        if action == Enable && self.show_agent_quota {
            return;
        }
        let mut next = self.clone();
        next.quota_save_error = None;
        next.codex_quota_prompt_dismissed = true;
        match action {
            Enable => next.show_agent_quota = true,
            Disable => next.show_agent_quota = false,
            Grant | Decline => {}
        }
        next.allow_codex_quota_http = action == Grant;
        if persist(&next).is_err() {
            // Never activate a grant we could not save. A revocation always
            // takes effect in memory, even if the previous file is read-only.
            if matches!(action, Grant | Enable) {
                if self.quota_save_error != Some(Disable) {
                    self.quota_save_error = Some(action);
                }
                return;
            }
            next.quota_save_error = Some(action);
        }
        *self = next;
    }

    pub(crate) fn agent_session_list_enabled(&self) -> bool {
        self.companion_enabled && self.show_agent_sessions
    }

    pub(crate) fn codex_quota_enabled(&self) -> bool {
        self.companion_enabled && self.show_agent_quota
            && self.companion_provider == "codex" && self.allow_codex_quota_http
    }

    pub(crate) fn session_row_visible(&self) -> bool {
        self.session_header_visible && self.agent_session_list_enabled()
    }

    pub(crate) fn quota_row_visible(&self) -> bool {
        self.quota_bar_visible && self.codex_quota_enabled()
    }

    // Match the CSS panel heights. Keep the bottom of the pet anchored when rows change.
    pub(crate) fn session_card_height(&self) -> u8 {
        if self.update_height > 0 {
            return self.update_height;
        }
        if self.quota_prompt_height > 0 {
            return self.quota_prompt_height;
        }
        match (self.session_row_visible(), self.quota_row_visible()) {
            (true, true) => 60,
            (true, false) => 44,
            (false, true) => 28,
            (false, false) => 0,
        }
    }

    pub(crate) fn mcp_is_enabled(&self) -> bool {
        self.mcp_enabled && crate::mcp::is_available()
    }

    pub(crate) fn lock_appearance(&mut self) {
        // TODO: Restore appearance selection when the Fufu 3D renderer is ready.
        self.fufu_breed = default_fufu_breed();
        self.render_mode = default_render_mode();
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            #[cfg(target_os = "macos")]
            display_id: None,
            #[cfg(windows)]
            windows_display_id: None,
            scale: 1.0,
            always_on_top: true,
            click_through_locked: false,
            show_key_bubbles: true,
            show_agent_sessions: default_show_agent_info(),
            show_codex_compaction_counts: default_show_codex_compaction_counts(),
            companion_provider: default_companion_provider(),
            show_agent_quota: true,
            allow_codex_quota_http: false,
            codex_quota_prompt_dismissed: false,
            quota_save_error: None,
            session_header_visible: false,
            quota_bar_visible: false,
            quota_prompt_height: 0,
            update_height: 0,
            quick_launch_app: None,
            companion_enabled: false,
            companion_sound: false,
            autostart: false,
            fufu_breed: default_fufu_breed(),
            mcp_enabled: default_mcp_enabled(),
            mcp_port: default_mcp_port(),
            keyboard_layout: default_keyboard_layout(),
            keyboard_orientation: default_keyboard_orientation(),
            privacy_password_guard: default_privacy_password_guard(),
            twin_tail_key_mode: default_twin_tail_key_mode(),
            twin_tail_key_ids: default_twin_tail_key_ids(),
            obs_enabled: default_obs_enabled(),
            obs_port: default_obs_port(),
            obs_hide_pet: default_obs_hide_pet(),
            render_mode: default_render_mode(),
            collar_color: default_collar_color(),
            headphone_mode: default_headphone_mode(),
            fps_cap: default_fps_cap(),
            language: default_language(),
        }
    }
}

pub fn app_data_dir() -> PathBuf {
    #[cfg(windows)]
    {
        let base = std::env::var("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."));
        base.join("kuro-fufu-pet")
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."));
        home.join("Library")
            .join("Application Support")
            .join("kuro-fufu-pet")
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        let home = std::env::var("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."));
        home.join(".config").join("kuro-fufu-pet")
    }
}

pub fn config_path() -> PathBuf {
    app_data_dir().join("settings.json")
}

pub(crate) fn read_data_file(name: &str, legacy_name: &str) -> std::io::Result<String> {
    let directory = app_data_dir();
    read_current_or_legacy(
        &directory.join(name),
        &directory.with_file_name("kuro-cat-pet").join(legacy_name),
    )
}

fn read_current_or_legacy(
    current: &std::path::Path,
    legacy: &std::path::Path,
) -> std::io::Result<String> {
    match fs::read_to_string(current) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => fs::read_to_string(legacy),
        result => result,
    }
}

pub fn load_settings() -> AppSettings {
    if let Ok(content) = read_data_file("settings.json", "settings.json") {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&content) {
            parsed.scale = parsed.scale.clamp(0.20, 1.50);
            parsed.keyboard_orientation = normalize_keyboard_orientation(&parsed.keyboard_orientation);
            parsed.twin_tail_key_mode = normalize_twin_tail_key_mode(&parsed.twin_tail_key_mode);
            parsed.twin_tail_key_ids = normalize_twin_tail_key_ids(&parsed.twin_tail_key_ids);
            parsed.lock_appearance();
            parsed.collar_color = normalize_collar_color(&parsed.collar_color);
            parsed.headphone_mode = normalize_headphone_mode(&parsed.headphone_mode);
            parsed.fps_cap = normalize_fps_cap(parsed.fps_cap);
            parsed.language = normalize_language(&parsed.language);
            return parsed;
        }
    }
    AppSettings::default()
}

pub fn save_settings(settings: &AppSettings) {
    let _ = try_save_settings(settings);
}

pub fn try_save_settings(settings: &AppSettings) -> std::io::Result<()> {
    if settings.quota_save_error.is_some() {
        let mut disk = settings.clone();
        disk.quota_save_error = None;
        return write_local_json(&config_path(), &disk);
    }
    write_local_json(&config_path(), settings)
}

pub(crate) fn write_local_json(
    path: &std::path::Path,
    value: &impl Serialize,
) -> std::io::Result<()> {
    static NEXT_WRITE: AtomicUsize = AtomicUsize::new(0);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(value).map_err(std::io::Error::other)?;
    let write_id = NEXT_WRITE.fetch_add(1, Ordering::Relaxed);
    let temporary_path = path.with_extension(format!("json.{}.{write_id}.tmp", std::process::id()));
    let result = fs::write(&temporary_path, json).and_then(|()| fs::rename(&temporary_path, path));
    if result.is_err() {
        let _ = fs::remove_file(temporary_path);
    }
    result
}

#[cfg(windows)]
pub fn set_windows_autostart(enabled: bool) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_SET_VALUE, REG_SZ,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let subkey = to_wide("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
    let value_name = to_wide("KuroFufu");
    let previous_value_name = to_wide("KuroCat");
    let legacy_value_name = to_wide("KuroCatPet");

    unsafe {
        let mut hkey: HKEY = std::ptr::null_mut();
        let status = RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_SET_VALUE,
            &mut hkey,
        );
        if status != 0 {
            return Err(format!("RegOpenKeyExW failed with code {}", status));
        }

        // Clean up legacy autostart key so users upgrading from <=v4.2 never run two copies
        let _ = RegDeleteValueW(hkey, legacy_value_name.as_ptr());
        let _ = RegDeleteValueW(hkey, previous_value_name.as_ptr());

        let result = if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .to_string();
            let quoted = format!("\"{}\"", exe);
            let data = to_wide(&quoted);
            let byte_len = (data.len() * std::mem::size_of::<u16>()) as u32;
            let st = RegSetValueExW(
                hkey,
                value_name.as_ptr(),
                0,
                REG_SZ,
                data.as_ptr() as *const u8,
                byte_len,
            );
            if st == 0 {
                Ok(())
            } else {
                Err(format!("RegSetValueExW failed with code {}", st))
            }
        } else {
            let _ = RegDeleteValueW(hkey, value_name.as_ptr());
            Ok(())
        };

        RegCloseKey(hkey);
        result
    }
}

#[cfg(not(windows))]
fn remove_legacy_fork_autostart(path: PathBuf) {
    if fs::read_to_string(&path).is_ok_and(|entry| entry.contains("KuroFufu")) {
        let _ = fs::remove_file(path);
    }
}

#[cfg(target_os = "macos")]
pub fn set_windows_autostart(enabled: bool) -> Result<(), String> {
    let home = std::env::var("HOME").map_err(|e| e.to_string())?;
    let agents_dir = PathBuf::from(home).join("Library").join("LaunchAgents");
    let plist_path = agents_dir.join("com.kurofufu.pet.plist");

    if enabled {
        fs::create_dir_all(&agents_dir).map_err(|e| e.to_string())?;
        let exe = std::env::current_exe()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .to_string();
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.kurofufu.pet</string>
    <key>ProgramArguments</key>
    <array>
        <string>{}</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
</dict>
</plist>
"#,
            exe
        );
        fs::write(plist_path, plist).map_err(|e| e.to_string())?;
    } else if plist_path.exists() {
        let _ = fs::remove_file(plist_path);
    }
    remove_legacy_fork_autostart(agents_dir.join("com.kurocat.pet.plist"));
    Ok(())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
pub fn set_windows_autostart(enabled: bool) -> Result<(), String> {
    let config_root = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
            PathBuf::from(home).join(".config")
        });
    let autostart_dir = config_root.join("autostart");
    let desktop_path = autostart_dir.join("kurofufu.desktop");

    if enabled {
        fs::create_dir_all(&autostart_dir).map_err(|e| e.to_string())?;
        let exe = std::env::current_exe()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .to_string();
        let entry = format!(
            "[Desktop Entry]\n\
             Type=Application\n\
             Name=KuroFufu\n\
             Comment=Minimalist desktop fufu typing & mouse companion\n\
             Exec=\"{exe}\"\n\
             Icon=KuroFufu\n\
             Terminal=false\n\
             X-GNOME-Autostart-enabled=true\n",
            exe = exe.replace('"', "\\\"")
        );
        fs::write(desktop_path, entry).map_err(|e| e.to_string())?;
    } else if desktop_path.exists() {
        let _ = fs::remove_file(desktop_path);
    }
    remove_legacy_fork_autostart(autostart_dir.join("kurocat.desktop"));
    Ok(())
}

#[cfg(windows)]
pub fn create_desktop_shortcut() -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_str = exe_path.to_string_lossy().replace('\'', "''");
    let work_dir = exe_path
        .parent()
        .map(|p| p.to_string_lossy().replace('\'', "''"))
        .unwrap_or_default();

    let script = format!(
        "$desktop = [Environment]::GetFolderPath('Desktop'); \
         $lnk = Join-Path $desktop 'KuroFufu.lnk'; \
         $ws = New-Object -ComObject WScript.Shell; \
         $s = $ws.CreateShortcut($lnk); \
         $s.TargetPath = '{exe}'; \
         $s.WorkingDirectory = '{wd}'; \
         $s.IconLocation = '{exe},0'; \
         $s.Description = 'KuroFufu Desktop Companion'; \
         $s.Save(); \
         Write-Output $lnk",
        exe = exe_str,
        wd = work_dir,
    );

    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Failed to invoke PowerShell: {}", e))?;

    if output.status.success() {
        let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok(path)
    } else {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if err.is_empty() {
            "Failed to create desktop shortcut".to_string()
        } else {
            err
        })
    }
}

#[cfg(not(windows))]
pub fn create_desktop_shortcut() -> Result<String, String> {
    Ok("Desktop shortcut is managed via Applications on this OS".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn twin_tail_key_mode_normalizes_safely() {
        assert_eq!(normalize_twin_tail_key_mode("smart"), "smart");
        assert_eq!(normalize_twin_tail_key_mode(" CUSTOM "), "custom");
        assert_eq!(normalize_twin_tail_key_mode("edge"), "edge");
        assert_eq!(normalize_twin_tail_key_mode("OFF"), "off");
        assert_eq!(normalize_twin_tail_key_mode("invalid"), "smart");
    }

    #[test]
    fn twin_tail_key_ids_dedupes_and_sanitizes() {
        let raw = vec![
            "Enter".to_string(),
            " enter ".to_string(),
            "NP_0".to_string(),
            "bad-key!$".to_string(),
            "".to_string(),
        ];
        assert_eq!(
            normalize_twin_tail_key_ids(&raw),
            vec!["enter".to_string(), "np_0".to_string(), "badkey".to_string()]
        );
    }

    #[test]
    fn legacy_settings_json_deserializes_with_tail_defaults() {
        let legacy = r#"{
            "x": null,
            "y": null,
            "scale": 1.0,
            "alwaysOnTop": true,
            "clickThroughLocked": false,
            "showKeyBubbles": true,
            "soundEnabled": true,
            "mcpEnabled": true,
            "autostart": false,
            "catBreed": "ragdoll",
            "keyboardOrientation": "cat"
        }"#;
        let parsed: AppSettings = serde_json::from_str(legacy).expect("legacy json should parse");
        assert!(parsed.show_agent_sessions);
        assert!(parsed.show_codex_compaction_counts);
        assert_eq!(parsed.companion_provider, "codex");
        assert!(parsed.show_agent_quota);
        assert!(!parsed.allow_codex_quota_http);
        assert!(!parsed.codex_quota_prompt_dismissed);
        assert!(!parsed.quota_bar_visible);
        assert!(parsed.quick_launch_app.is_none());
        assert!(parsed.mcp_enabled);
        assert_eq!(parsed.mcp_is_enabled(), crate::mcp::is_available());
        assert_eq!(parsed.twin_tail_key_mode, "smart");
        assert_eq!(parsed.twin_tail_key_ids, default_twin_tail_key_ids());
        assert_eq!(parsed.fufu_breed, "ragdoll");
        assert_eq!(
            normalize_keyboard_orientation(&parsed.keyboard_orientation),
            "fufu"
        );
        let canonical = serde_json::to_value(parsed).unwrap();
        assert_eq!(canonical["fufuBreed"], "ragdoll");
        assert!(canonical.get("catBreed").is_none());
        assert!(canonical.get("soundEnabled").is_none());
    }

    #[test]
    fn quota_http_requires_separate_consent_even_for_an_existing_enabled_profile() {
        let mut s = AppSettings::default();
        s.companion_enabled = true;
        assert!(!s.codex_quota_enabled());
        s.allow_codex_quota_http = true;
        s.codex_quota_prompt_dismissed = true;
        s.session_header_visible = true;
        s.quota_bar_visible = true;
        let mut saved: AppSettings = serde_json::from_value(serde_json::to_value(&s).unwrap()).unwrap();
        assert!(saved.codex_quota_enabled());
        assert!(saved.codex_quota_prompt_dismissed);
        assert!(!saved.session_header_visible);
        assert!(!saved.quota_bar_visible);
        saved.show_agent_sessions = false;
        assert!(saved.codex_quota_enabled());
        saved.show_agent_quota = false;
        assert!(!saved.codex_quota_enabled());
        saved.show_agent_quota = true;
        saved.companion_provider = "claude".into();
        assert!(!saved.codex_quota_enabled());
        saved.companion_provider = "codex".into();
        saved.companion_enabled = false;
        assert!(!saved.codex_quota_enabled());
    }

    #[test]
    fn quota_consent_fails_closed_and_old_settings_cannot_restore_it() {
        let mut s = AppSettings::default();
        s.companion_enabled = true;
        let fail = |_: &AppSettings| Err(std::io::ErrorKind::PermissionDenied.into());
        s.change_quota(QuotaAction::Grant, fail);
        assert!(!s.codex_quota_enabled());
        assert_eq!(s.quota_save_error, Some(QuotaAction::Grant));
        s.change_quota(QuotaAction::Grant, |_| Ok(()));
        assert!(s.codex_quota_enabled());
        let mut old = s.clone();
        s.change_quota(QuotaAction::Disable, fail);
        s.change_quota(QuotaAction::Enable, fail);
        assert_eq!(s.quota_save_error, Some(QuotaAction::Disable));
        assert!(!s.codex_quota_enabled());
        old.preserve_quota(&s);
        assert!(!old.allow_codex_quota_http && !old.show_agent_quota);
        s.change_quota(QuotaAction::Disable, |saved| {
            assert!(!saved.allow_codex_quota_http && !saved.show_agent_quota);
            Ok(())
        });
        assert_eq!(s.quota_save_error, None);
        s.change_quota(QuotaAction::Grant, |_| panic!("disabled"));
        s.change_quota(QuotaAction::Enable, |_| Ok(()));
        assert!(!s.codex_quota_enabled());
        s.companion_provider = "claude".into();
        s.change_quota(QuotaAction::Grant, |_| panic!("wrong provider"));
    }

    #[test]
    fn agent_display_preferences_survive_a_settings_round_trip() {
        let mut saved = serde_json::to_value(AppSettings::default()).unwrap();
        saved["showCodexCompactionCounts"] = serde_json::json!(false);
        saved["showAgentQuota"] = serde_json::json!(false);
        saved["companionProvider"] = serde_json::json!("claude");
        let settings: AppSettings = serde_json::from_value(saved).unwrap();
        assert!(!settings.show_codex_compaction_counts);
        assert!(!settings.show_agent_quota);
        assert_eq!(settings.companion_provider, "claude");
        assert_eq!(
            serde_json::to_value(settings).unwrap()["showCodexCompactionCounts"],
            false
        );
    }

    #[test]
    fn legacy_tail_key_names_load_and_save_as_twin_tail_keys() {
        let mut json = serde_json::to_value(AppSettings::default()).unwrap();
        let fields = json.as_object_mut().unwrap();
        fields.remove("twinTailKeyMode");
        fields.remove("twinTailKeyIds");
        fields.insert("tailKeyMode".into(), serde_json::json!("custom"));
        fields.insert("tailKeyIds".into(), serde_json::json!(["enter", "np_0"]));
        let settings: AppSettings = serde_json::from_value(json).unwrap();
        let saved = serde_json::to_value(settings).unwrap();
        assert_eq!(saved["twinTailKeyMode"], "custom");
        assert_eq!(saved["twinTailKeyIds"], serde_json::json!(["enter", "np_0"]));
        assert!(saved.get("tailKeyMode").is_none());
        assert!(saved.get("tailKeyIds").is_none());
    }

    #[test]
    fn renamed_storage_reads_legacy_until_new_file_exists() {
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let test_dir = std::env::temp_dir().join(format!("kurofufu-storage-{timestamp}"));
        fs::create_dir_all(&test_dir).unwrap();
        let legacy = test_dir.join("cats.json");
        let current = test_dir.join("fufus.json");
        fs::write(&legacy, "old skins").unwrap();
        assert_eq!(
            read_current_or_legacy(&current, &legacy).unwrap(),
            "old skins"
        );
        fs::write(&current, "new skins").unwrap();
        assert_eq!(
            read_current_or_legacy(&current, &legacy).unwrap(),
            "new skins"
        );
        assert_eq!(fs::read_to_string(&legacy).unwrap(), "old skins");
        fs::remove_file(legacy).unwrap();
        fs::remove_file(current).unwrap();
        fs::remove_dir(test_dir).unwrap();
    }
}
