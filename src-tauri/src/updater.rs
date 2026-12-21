use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

mod github_fallback;
pub(crate) mod animation;

const REPO_API_LATEST: &str = "https://api.github.com/repos/hls333555/kurofufu/releases/latest";
const REPO_API_RELEASES: &str = "https://api.github.com/repos/hls333555/kurofufu/releases?per_page=1";
const REPO_RELEASES_PAGE: &str = "https://github.com/hls333555/kurofufu/releases";

#[cfg(not(windows))]
const CURL_BIN: &str = if cfg!(target_os = "macos") {
    "/usr/bin/curl"
} else {
    "curl"
};

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

// Recreated menus query the transfer lock once, without polling.
static INSTALL_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub(crate) fn is_update_installing() -> bool {
    matches!(INSTALL_LOCK.try_lock(), Err(std::sync::TryLockError::WouldBlock))
}

static LATEST_UPDATE_CACHE: OnceLock<Mutex<Option<UpdateInfo>>> = OnceLock::new();

pub fn get_cached_update_info() -> Option<UpdateInfo> {
    LATEST_UPDATE_CACHE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

// Manual and background checks can finish out of order. Return the winner
// to the caller too, so the event it emits agrees with what can be installed.
fn merge_check(cache: &mut Option<UpdateInfo>, next: UpdateInfo) -> UpdateInfo {
    if let Some(old) = cache.as_ref() {
        if old.has_update && next.has_update && old.latest_version == next.latest_version
            && old.install_kind == next.install_kind
            && (old.asset_priority, old.asset_sha256.is_some(), old.asset_size.is_some())
                > (next.asset_priority, next.asset_sha256.is_some(), next.asset_size.is_some())
        {
            return old.clone();
        }
    }
    *cache = Some(next.clone());
    next
}

fn store_cached_update_info(info: UpdateInfo) -> UpdateInfo {
    let mut cache = LATEST_UPDATE_CACHE.get_or_init(|| Mutex::new(None))
        .lock().unwrap_or_else(|err| err.into_inner());
    merge_check(&mut cache, info)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub asset_priority: u8,
    pub asset_name: Option<String>,
    pub download_url: Option<String>,
    pub asset_sha256: Option<String>,
    pub asset_size: Option<u64>,
    pub install_kind: String,
    pub notes_summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub message: String,
    pub info: Option<UpdateInfo>,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: Option<String>,
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    size: Option<u64>,
    digest: Option<String>,
}

pub fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let clean = raw.trim().trim_start_matches(['v', 'V']);
    let main = clean.split('-').next().unwrap_or(clean);
    let mut parts = main.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch)
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

fn extract_sha256(digest: &Option<String>) -> Option<String> {
    let raw = digest.as_deref()?.trim();
    let hex = raw.strip_prefix("sha256:").unwrap_or(raw).trim().to_ascii_lowercase();
    if hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(hex)
    } else {
        None
    }
}

fn detect_install_kind() -> &'static str {
    #[cfg(all(windows, feature = "win7"))]
    {
        return "windows-win7";
    }
    #[cfg(all(windows, not(feature = "win7")))]
    {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                if dir.join("uninstall.exe").exists() {
                    return "windows-nsis";
                }
            }
        }
        return "windows-portable";
    }
    #[cfg(target_os = "macos")]
    {
        return if cfg!(target_arch = "aarch64") {
            "macos-app"
        } else {
            "manual"
        };
    }
    #[cfg(target_os = "linux")]
    {
        if cfg!(target_arch = "aarch64") {
            return "linux-deb-arm64";
        }
        return "linux-deb-amd64";
    }
    #[cfg(all(not(windows), not(target_os = "macos"), not(target_os = "linux")))]
    {
        return "manual";
    }
}

// One ordering for API selection, HTML retries, and same-version cache merges.
// Zero means incompatible. Only the highest priority can stop an HTML retry early.
const PREFERRED: u8 = 3;

fn asset_priority(name: &str, kind: &str) -> u8 {
    let n = name.to_ascii_lowercase();
    let layout_matches = n.contains("108key") == cfg!(feature = "layout-108");
    match kind {
        "windows-nsis" | "windows-portable" => {
            let setup = n.ends_with("-setup.exe") && n.contains("x64");
            let portable = n.ends_with("-windows-x64.exe");
            let (primary, alternate) = if kind == "windows-nsis" {
                (setup, portable)
            } else {
                (portable, setup)
            };
            match (primary, alternate, layout_matches) {
                (true, _, true) => PREFERRED,
                (true, _, false) => 2,
                (_, true, _) => 1,
                _ => 0,
            }
        }
        "windows-win7" if n.contains("win7") && n.ends_with(".zip") => PREFERRED,
        "macos-app" if n.ends_with("-macos-arm64.app.tar.gz") => PREFERRED,
        "macos-app" if n.ends_with("-macos-arm64.dmg") => 1,
        "linux-deb-arm64" | "linux-deb-amd64" => {
            let matches = if kind == "linux-deb-arm64" {
                n.contains("arm64") || n.contains("aarch64")
            } else {
                n.contains("amd64") || n.contains("x86_64")
            };
            if !matches {
                0
            } else if n.ends_with(".deb") {
                PREFERRED
            } else if n.ends_with(".appimage") {
                1
            } else {
                0
            }
        }
        _ => 0,
    }
}

fn select_asset<'a>(assets: &'a [GhAsset], kind: &str) -> Option<&'a GhAsset> {
    let mut best = None;
    let mut priority = 0;
    for asset in assets {
        let rank = asset_priority(&asset.name, kind);
        if rank == PREFERRED {
            return Some(asset);
        }
        if rank > priority {
            priority = rank;
            best = Some(asset);
        }
    }
    best
}

fn summarize_notes(body: Option<&str>) -> String {
    let Some(raw) = body else {
        return String::new();
    };
    raw.lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .take(3)
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(180)
        .collect()
}

#[cfg(any(windows, test))]
fn parse_http_url(url: &str) -> Result<(bool, String, u16, String), String> {
    let (is_https, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (false, r)
    } else {
        return Err(format!("不支持的更新地址协议: {}", url));
    };

    let (authority, path_and_query) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    if authority.is_empty() {
        return Err("更新地址缺少主机名".to_string());
    }

    let default_port = if is_https { 443 } else { 80 };
    let (host, port) = if let Some(colon) = authority.rfind(':') {
        let port_str = &authority[colon + 1..];
        if let Ok(p) = port_str.parse::<u16>() {
            (&authority[..colon], p)
        } else {
            (authority, default_port)
        }
    } else {
        (authority, default_port)
    };

    Ok((
        is_https,
        host.to_string(),
        port,
        path_and_query.to_string(),
    ))
}

/// Compact pure-Rust FIPS 180-4 SHA-256 hasher (zero external crate overhead, zero PowerShell).
#[cfg(any(windows, target_os = "linux", test))]
struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bytes: u64,
}

#[cfg(any(windows, target_os = "linux", test))]
impl Sha256 {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bytes: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_bytes = self.total_bytes.wrapping_add(data.len() as u64);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                Self::compress(&mut self.state, &block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&data[..64]);
            Self::compress(&mut self.state, &block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    fn finish_hex(mut self) -> String {
        let bit_len = self.total_bytes.wrapping_mul(8);
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            self.buf[self.buf_len..64].fill(0);
            let block = self.buf;
            Self::compress(&mut self.state, &block);
            self.buf_len = 0;
        }
        self.buf[self.buf_len..56].fill(0);
        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let block = self.buf;
        Self::compress(&mut self.state, &block);

        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write;
            let _ = write!(&mut out, "{:08x}", word);
        }
        out
    }
}

#[cfg(any(windows, test))]
fn matches_remaining_range(header: &str, offset: u64, size: Option<u64>) -> bool {
    let Some((range, total)) = header.trim().strip_prefix("bytes ").and_then(|s| s.split_once('/')) else {
        return false;
    };
    let Some((start, end)) = range.split_once('-') else {
        return false;
    };
    let (Ok(start), Ok(end), Ok(total)) = (start.parse::<u64>(), end.parse::<u64>(), total.parse::<u64>()) else {
        return false;
    };
    start == offset && end >= start && end.checked_add(1) == Some(total)
        && size.is_none_or(|expected| expected == total)
}

#[cfg(windows)]
mod winhttp_client {
    use super::{matches_remaining_range, parse_http_url};
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
        WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse,
        WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_FLAG_SECURE,
        WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2, WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3,
        WINHTTP_OPTION_SECURE_PROTOCOLS, WINHTTP_QUERY_CONTENT_RANGE, WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_QUERY_STATUS_CODE,
    };

    struct Handle(*mut c_void);

    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = WinHttpCloseHandle(self.0);
                }
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub enum StreamError {
        Network(String),
        Http(u32),
        InvalidRange,
        Other(String),
    }

    impl StreamError {
        pub fn message(self) -> String {
            match self {
                Self::Network(message) | Self::Other(message) => message,
                Self::Http(status) => format!("服务器返回 HTTP {status}"),
                Self::InvalidRange => "服务器无法从断点继续下载".to_string(),
            }
        }
    }

    /// Performs a native WinHTTP GET request (no PowerShell / curl child process),
    /// streaming response chunks into `on_chunk`. Supports Win7 SP1 through Win11
    /// and honors system / PAC proxies automatically.
    pub fn get_stream(
        url: &str,
        user_agent: &str,
        extra_headers: Option<&str>,
        timeouts_ms: [i32; 4],
        resume: Option<(u64, Option<u64>)>,
        mut on_chunk: impl FnMut(&[u8]) -> Result<(), String>,
    ) -> Result<(), StreamError> {
        use StreamError::{Http, InvalidRange, Network, Other};
        let (is_https, host, port, path) = parse_http_url(url).map_err(Other)?;
        let ua_w = to_wide(user_agent);

        // Win8.1/10/11: AUTOMATIC_PROXY reads user IE/system proxy & PAC automatically.
        // Win7 SP1 fallback: DEFAULT_PROXY.
        let session_raw = unsafe {
            let h = WinHttpOpen(
                ua_w.as_ptr(),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                null(),
                null(),
                0,
            );
            if !h.is_null() {
                h
            } else {
                WinHttpOpen(
                    ua_w.as_ptr(),
                    WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                    null(),
                    null(),
                    0,
                )
            }
        };
        if session_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(Other(format!("初始化 WinHTTP 会话失败 (错误码 {err})")));
        }
        let session = Handle(session_raw);

        unsafe {
            let [resolve, connect, send, receive] = timeouts_ms;
            let _ = WinHttpSetTimeouts(session.0, resolve, connect, send, receive);
            let mut protocols =
                WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 | WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3;
            if WinHttpSetOption(
                session.0,
                WINHTTP_OPTION_SECURE_PROTOCOLS,
                &protocols as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            ) == 0
            {
                protocols = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
                let _ = WinHttpSetOption(
                    session.0,
                    WINHTTP_OPTION_SECURE_PROTOCOLS,
                    &protocols as *const u32 as *const c_void,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }

        let host_w = to_wide(&host);
        let connect_raw = unsafe { WinHttpConnect(session.0, host_w.as_ptr(), port, 0) };
        if connect_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(Network(format!("连接更新服务器失败 (错误码 {err})")));
        }
        let connect = Handle(connect_raw);

        let verb_w = to_wide("GET");
        let path_w = to_wide(&path);
        let flags = if is_https { WINHTTP_FLAG_SECURE } else { 0 };
        let req_raw = unsafe {
            WinHttpOpenRequest(
                connect.0,
                verb_w.as_ptr(),
                path_w.as_ptr(),
                null(),
                null(),
                null(),
                flags,
            )
        };
        if req_raw.is_null() {
            let err = unsafe { GetLastError() };
            return Err(Other(format!("创建更新请求失败 (错误码 {err})")));
        }
        let request = Handle(req_raw);

        let range_header = resume.map(|(offset, _)| format!("Range: bytes={offset}-\r\n"));
        let headers_w = range_header.as_deref().or(extra_headers).map(to_wide);
        let (hdr_ptr, hdr_len) = match &headers_w {
            Some(buf) => (buf.as_ptr(), (buf.len().saturating_sub(1)) as u32),
            None => (null(), 0),
        };

        let sent = unsafe {
            WinHttpSendRequest(request.0, hdr_ptr, hdr_len, null(), 0, 0, 0)
        };
        if sent == 0 {
            let err = unsafe { GetLastError() };
            return Err(Network(format!("连接 GitHub 失败，请检查网络或代理 (错误码 {err})")));
        }

        let received = unsafe { WinHttpReceiveResponse(request.0, null_mut()) };
        if received == 0 {
            let err = unsafe { GetLastError() };
            return Err(Network(format!("等待 GitHub 响应失败，请检查网络或代理 (错误码 {err})")));
        }

        let mut status_code: u32 = 0;
        let mut status_size = std::mem::size_of::<u32>() as u32;
        let got_status = unsafe {
            WinHttpQueryHeaders(
                request.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                &mut status_code as *mut u32 as *mut c_void,
                &mut status_size,
                null_mut(),
            )
        };
        if got_status == 0 {
            let err = unsafe { GetLastError() };
            return Err(Other(format!("读取 HTTP 状态码失败 (错误码 {err})")));
        }
        if resume.is_some() && status_code == 416 {
            return Err(InvalidRange);
        }
        if !(200..=299).contains(&status_code) {
            return Err(Http(status_code));
        }
        if status_code == 206 && resume.is_none() {
            return Err(InvalidRange);
        }
        if let Some((offset, size)) = resume {
            if status_code != 206 {
                return Err(InvalidRange);
            }
            let mut range = [0u16; 128];
            let mut range_size = std::mem::size_of_val(&range) as u32;
            let got_range = unsafe {
                WinHttpQueryHeaders(
                    request.0, WINHTTP_QUERY_CONTENT_RANGE, null(), range.as_mut_ptr().cast(),
                    &mut range_size, null_mut(),
                )
            };
            let end = range.iter().position(|&unit| unit == 0).unwrap_or(range.len());
            if got_range == 0 || !matches_remaining_range(&String::from_utf16_lossy(&range[..end]), offset, size) {
                return Err(InvalidRange);
            }
        }

        let mut buf = vec![0u8; 32 * 1024];
        loop {
            let mut available: u32 = 0;
            if unsafe { WinHttpQueryDataAvailable(request.0, &mut available) } == 0 {
                let err = unsafe { GetLastError() };
                return Err(Network(format!("读取网络数据流失败 (错误码 {err})")));
            }
            if available == 0 {
                break;
            }
            let mut remaining = available as usize;
            while remaining > 0 {
                let to_read = remaining.min(buf.len()) as u32;
                let mut bytes_read: u32 = 0;
                if unsafe {
                    WinHttpReadData(
                        request.0,
                        buf.as_mut_ptr() as *mut c_void,
                        to_read,
                        &mut bytes_read,
                    )
                } == 0
                {
                    let err = unsafe { GetLastError() };
                    return Err(Network(format!("读取响应内容失败 (错误码 {err})")));
                }
                if bytes_read == 0 {
                    break;
                }
                on_chunk(&buf[..bytes_read as usize]).map_err(Other)?;
                remaining = remaining.saturating_sub(bytes_read as usize);
            }
        }

        Ok(())
    }
}

#[cfg(windows)]
fn fetch_release_text(url: &str, accept: &str, timeout_secs: i32) -> Result<String, String> {
    let ua = format!("KuroFufu/{}", CURRENT_VERSION);
    let mut body = Vec::with_capacity(8192);
    let headers = format!("Accept: {accept}\r\n");
    let timeout = timeout_secs * 1000;
    // Keep WinHTTP's original phase limits on the first request.
    let timeouts = if timeout_secs == github_fallback::REQUEST_TIMEOUT_SECS {
        [15_000, 15_000, 30_000, timeout]
    } else {
        [timeout; 4]
    };
    winhttp_client::get_stream(url, &ua, Some(&headers), timeouts, None, |chunk| {
        if body.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err("更新接口响应过大".to_string());
        }
        body.extend_from_slice(chunk);
        Ok(())
    }).map_err(winhttp_client::StreamError::message)?;

    let text = String::from_utf8_lossy(&body).trim().to_string();
    if text.is_empty() {
        return Err("更新接口返回空响应".to_string());
    }
    Ok(text)
}

#[cfg(not(windows))]
fn fetch_release_text(url: &str, accept: &str, timeout_secs: i32) -> Result<String, String> {
    use std::process::Command;

    let output = Command::new(CURL_BIN)
        .args([
            "-fsSL",
            "--connect-timeout",
            &timeout_secs.min(10).to_string(),
            "--max-time",
            &timeout_secs.to_string(),
            "--proto", "=https",
            "--max-filesize", "2097152",
            "-H",
            &format!("User-Agent: KuroFufu/{}", CURRENT_VERSION),
            "-H",
            &format!("Accept: {accept}"),
            url,
        ])
        .output()
        .map_err(|e| format!("无法调用 curl 检查更新: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "连接更新服务器失败，请检查网络或代理".to_string()
        } else {
            format!("检查更新失败: {}", stderr)
        });
    }

    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        return Err("更新接口返回空响应".to_string());
    }
    Ok(text)
}

pub fn release_page(url: &str) -> &str {
    if url
        .strip_prefix(REPO_RELEASES_PAGE)
        .is_some_and(|suffix| suffix.starts_with("/tag/") && suffix.len() > "/tag/".len())
    {
        url
    } else {
        REPO_RELEASES_PAGE
    }
}

fn find_latest_release(
    fetch: impl Fn(&str) -> Result<String, String>,
) -> Result<Option<GhRelease>, String> {
    match fetch(REPO_API_LATEST) {
        Ok(json) => serde_json::from_str(&json)
            .map(Some)
            .map_err(|err| format!("解析最新版本信息失败: {err}")),
        Err(err) if err.ends_with("HTTP 404") || err.ends_with("requested URL returned error: 404") => {
            // GitHub returns 404 for an empty release list as well as for an inaccessible repository.
            let list = fetch(REPO_API_RELEASES)?;
            let releases: Vec<GhRelease> =
                serde_json::from_str(&list).map_err(|err| format!("解析发布列表失败: {err}"))?;
            if releases.is_empty() {
                Ok(None)
            } else {
                Err(err)
            }
        }
        Err(err) => Err(err),
    }
}

pub fn check_latest_update() -> Result<UpdateInfo, String> {
    let install_kind = detect_install_kind();
    let Some(rel) = github_fallback::latest(CURRENT_VERSION, install_kind)? else {
        let info = UpdateInfo {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: String::new(),
            has_update: false,
            release_url: REPO_RELEASES_PAGE.to_string(),
            asset_priority: 0,
            asset_name: None,
            download_url: None,
            asset_sha256: None,
            asset_size: None,
            install_kind: install_kind.to_string(),
            notes_summary: String::new(),
        };
        return Ok(store_cached_update_info(info));
    };

    let latest_clean = rel
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let has_update = is_newer_version(&latest_clean, CURRENT_VERSION);
    let asset = select_asset(&rel.assets, install_kind);

    let info = UpdateInfo {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: latest_clean,
        has_update,
        release_url: release_page(rel.html_url.as_deref().unwrap_or_default()).to_string(),
        asset_priority: asset.map_or(0, |a| asset_priority(&a.name, install_kind)),
        asset_name: asset.map(|a| a.name.clone()),
        download_url: asset.map(|a| a.browser_download_url.clone()),
        asset_sha256: asset.and_then(|a| extract_sha256(&a.digest)),
        asset_size: asset.and_then(|a| a.size),
        install_kind: install_kind.to_string(),
        notes_summary: summarize_notes(rel.body.as_deref()),
    };
    Ok(store_cached_update_info(info))
}

// Visible menus already report "up to date" and errors in their own footer.
pub(crate) fn menu_check_event(
    result: &Result<UpdateInfo, String>,
    menu_visible: bool,
) -> Option<UpdateProgressEvent> {
    let stage = match result {
        Ok(info) if info.has_update => "manual_available",
        _ if menu_visible => return None,
        Ok(info) if info.latest_version.is_empty() => "no_release",
        Ok(_) => "up_to_date",
        Err(_) => "error",
    };
    Some(UpdateProgressEvent {
        stage: stage.to_owned(),
        message: result.as_ref().err().cloned().unwrap_or_default(),
        info: result.as_ref().ok().cloned(),
    })
}

fn emit_progress(app: &AppHandle, stage: &str, message: impl Into<String>, info: Option<UpdateInfo>) {
    let _ = app.emit(
        "kuro-update-status",
        UpdateProgressEvent {
            stage: stage.to_string(),
            message: message.into(),
            info,
        },
    );
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
const DOWNLOAD_ATTEMPTS: usize = 5;

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
enum DownloadProgress {
    Transferring { bytes: u64, kib_per_second: u64 },
    Retrying { retained_bytes: u64 },
    #[cfg(any(target_os = "linux", all(target_os = "macos", test)))]
    Verifying,
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn emit_download_progress(app: &AppHandle, expected_size: Option<u64>, progress: DownloadProgress) {
    let fraction = match &progress {
        DownloadProgress::Transferring { bytes, .. } => expected_size
            .filter(|&size| size > 0)
            .map(|size| (*bytes as f64 / size as f64).min(1.0)),
        _ => None,
    };
    let message = match progress {
        DownloadProgress::Transferring { bytes, kib_per_second } => {
            let amount = match expected_size {
                Some(total) => format!("{}%", (bytes.saturating_mul(100) / total).min(100)),
                None => format!("{:.1} MiB", bytes as f64 / (1024.0 * 1024.0)),
            };
            format!("{amount} · {kib_per_second} KiB/s")
        }
        DownloadProgress::Retrying { retained_bytes: 0 } => "连接中断，正在重试…".to_string(),
        DownloadProgress::Retrying { .. } => "下载中断，正在续传…".to_string(),
        #[cfg(any(target_os = "linux", all(target_os = "macos", test)))]
        DownloadProgress::Verifying => {
            emit_progress(app, "verifying", "正在校验安装包完整性...", None);
            return;
        }
    };
    let _ = app.emit("kuro-update-status", serde_json::json!({
        "stage": "download_progress", "message": message, "fraction": fraction,
    }));
}

pub fn open_url_in_browser(url: &str) {
    let _ = open_external_url(url, false);
}

pub(crate) fn open_external_url(url: &str, _wait: bool) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::ptr::{null, null_mut};
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let op: Vec<u16> = "open\0".encode_utf16().collect();
        let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        let result = unsafe {
            ShellExecuteW(
                null_mut(),
                op.as_ptr(),
                target.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            )
        };
        if result as isize <= 32 {
            return Err(std::io::Error::other("No application could open the link"));
        }
    }
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let opener = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
        let mut child = std::process::Command::new(opener).arg(url).spawn()?;
        if _wait && !child.wait()?.success() {
            return Err(std::io::Error::other("No application could open the link"));
        }
    }
    Ok(())
}

fn open_update_download_in_browser(app: &AppHandle, info: &UpdateInfo) {
    let url = info.download_url.as_deref().unwrap_or(&info.release_url);
    open_url_in_browser(url);
    emit_progress(
        app,
        "browser_download",
        format!("已在浏览器打开 v{} 下载", info.latest_version),
        Some(info.clone()),
    );
}

#[cfg(windows)]
fn download_and_verify_windows(
    url: &str,
    dest: &std::path::Path,
    expected_size: Option<u64>,
    expected_sha256: Option<&str>,
    mut report: impl FnMut(DownloadProgress),
) -> Result<(), String> {
    use std::io::{Seek, SeekFrom, Write};
    use std::time::{Duration, Instant};
    use winhttp_client::StreamError;

    let part_path = dest.with_extension("part");
    let ua = format!("KuroFufu/{}", CURRENT_VERSION);
    let expected_sha256 = expected_sha256.map(str::trim).filter(|digest| !digest.is_empty());
    let timeout = "连接 GitHub 下载超时，请重试";
    let result = (|| {
        let mut file = std::fs::File::create(&part_path)
            .map_err(|err| format!("无法创建下载临时文件: {err}"))?;
        let deadline = Instant::now() + Duration::from_secs(240);
        let mut hasher = Sha256::new();
        let mut total_bytes = 0u64;
        let mut failure = timeout.to_string();

        for attempt in 0..DOWNLOAD_ATTEMPTS {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(timeout.to_string());
            }
            if attempt > 0 {
                report(DownloadProgress::Retrying { retained_bytes: total_bytes });
            }
            let resume = (total_bytes > 0).then_some((total_bytes, expected_size));
            let mut sample_at = Instant::now();
            let mut sample_bytes = total_bytes;
            let result = winhttp_client::get_stream(
                url, &ua, None,
                [15_000, 15_000, 30_000, remaining.as_millis().clamp(1, 15_000) as i32],
                resume,
                |chunk| {
                    if Instant::now() >= deadline {
                        return Err(timeout.to_string());
                    }
                    total_bytes += chunk.len() as u64;
                    if expected_size.is_some_and(|size| total_bytes > size) {
                        return Err("下载文件大小与发布信息不符".to_string());
                    }
                    file.write_all(chunk).map_err(|err| format!("写入安装包失败: {err}"))?;
                    hasher.update(chunk);
                    let elapsed = sample_at.elapsed();
                    if elapsed >= Duration::from_millis(500) {
                        let speed = ((total_bytes - sample_bytes) as f64 / elapsed.as_secs_f64() / 1024.0) as u64;
                        report(DownloadProgress::Transferring { bytes: total_bytes, kib_per_second: speed });
                        sample_at = Instant::now();
                        sample_bytes = total_bytes;
                    }
                    Ok(())
                },
            );
            let restart = match result {
                Ok(()) if total_bytes >= 500_000 && expected_size.is_none_or(|size| total_bytes == size) => {
                    if let Some(expected) = expected_sha256 {
                        if !hasher.finish_hex().eq_ignore_ascii_case(expected) {
                            return Err("安装包 SHA-256 校验未通过".to_string());
                        }
                    }
                    return Ok(());
                }
                Ok(()) => {
                    failure = "下载文件不完整，请重试".to_string();
                    false
                }
                Err(error @ (StreamError::Network(_) | StreamError::Http(408 | 429 | 500..=599))) => {
                    failure = error.message();
                    false
                }
                Err(StreamError::InvalidRange) => {
                    failure = StreamError::InvalidRange.message();
                    true
                }
                Err(error) => return Err(error.message()),
            };
            // Resuming combines bytes from separate requests. Verify them against a release digest.
            if total_bytes > 0 && (restart || expected_sha256.is_none()) {
                file.set_len(0).and_then(|_| file.seek(SeekFrom::Start(0)))
                    .map_err(|err| format!("无法重置下载文件: {err}"))?;
                hasher = Sha256::new();
                total_bytes = 0;
            }
        }
        Err(failure)
    })();
    if let Err(err) = result {
        let _ = std::fs::remove_file(&part_path);
        return Err(err);
    }

    let _ = std::fs::remove_file(dest);
    std::fs::rename(&part_path, dest).map_err(|e| {
        let _ = std::fs::remove_file(&part_path);
        format!("保存安装包失败: {}", e)
    })?;
    Ok(())
}

#[cfg(windows)]
fn install_windows_update(app: &AppHandle, info: &UpdateInfo) -> Result<(), String> {
    use std::process::Command;

    if info.install_kind == "windows-win7"
        || info
            .asset_name
            .as_deref()
            .map(|n| n.to_ascii_lowercase().ends_with(".zip"))
            .unwrap_or(false)
    {
        open_update_download_in_browser(app, info);
        return Ok(());
    }

    let _install = INSTALL_LOCK.try_lock().map_err(|_| "已有 Windows 更新正在进行".to_string())?;

    let url = info
        .download_url
        .as_deref()
        .ok_or_else(|| "未找到匹配的 Windows 更新包".to_string())?;
    let asset_name = info
        .asset_name
        .as_deref()
        .unwrap_or("KuroFufu-update.exe");

    emit_progress(
        app,
        "downloading",
        format!("正在连接 GitHub 下载 v{}…", info.latest_version),
        Some(info.clone()),
    );

    let temp_dir = std::env::temp_dir().join("kurofufu-updates");
    let _ = std::fs::create_dir_all(&temp_dir);
    let safe_name = asset_name.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
    let target_file = temp_dir.join(safe_name);

    let expected_size = info.asset_size.filter(|size| *size > 0);
    download_and_verify_windows(
        url,
        &target_file,
        expected_size,
        info.asset_sha256.as_deref(),
        |progress| emit_download_progress(app, expected_size, progress),
    )?;

    animation::wait(app)?;
    emit_progress(
        app,
        "installing",
        format!("校验通过，正在安装 v{} 并重启...", info.latest_version),
        Some(info.clone()),
    );

    let is_setup_installer = asset_name.to_ascii_lowercase().ends_with("-setup.exe");

    if is_setup_installer {
        // Launch Tauri NSIS installer in passive auto-relaunch update mode (/P /R /UPDATE)
        Command::new(&target_file)
            .args(["/P", "/R", "/UPDATE"])
            .spawn()
            .map_err(|e| format!("启动安装程序失败: {}", e))?;
    } else {
        // Zero-PowerShell portable atomic swap: Windows allows renaming a running .exe in place,
        // so we move the running binary aside, copy the verified new binary into place, and launch
        // the new process with --wait-pid + --cleanup-old-exe to remove the old binary once we exit.
        let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let pid = std::process::id();
        let old_exe = current_exe.with_extension("exe.old");
        let _ = std::fs::remove_file(&old_exe);

        std::fs::rename(&current_exe, &old_exe)
            .map_err(|e| format!("备份旧版本程序失败: {}", e))?;

        if let Err(e) = std::fs::copy(&target_file, &current_exe) {
            let _ = std::fs::rename(&old_exe, &current_exe);
            return Err(format!("替换新版本程序失败: {}", e));
        }
        let _ = std::fs::remove_file(&target_file);

        if let Err(e) = Command::new(&current_exe)
            .args([
                "--wait-pid",
                &pid.to_string(),
                "--cleanup-old-exe",
                &old_exe.to_string_lossy(),
            ])
            .spawn()
        {
            let _ = std::fs::remove_file(&current_exe);
            let _ = std::fs::rename(&old_exe, &current_exe);
            return Err(format!("启动新版本程序失败: {}", e));
        }
    }

    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(450));
        app_clone.exit(0);
    });

    Ok(())
}

#[cfg(target_os = "macos")]
fn find_current_macos_app_bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    for ancestor in exe.ancestors() {
        if ancestor.extension().and_then(|s| s.to_str()) == Some("app") {
            return Some(ancestor.to_path_buf());
        }
    }
    None
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn download_with_curl(
    url: &str,
    path: &std::path::Path,
    expected_size: Option<u64>,
    can_resume: bool,
    mut report: impl FnMut(DownloadProgress),
) -> Result<(), String> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    let file_size = || std::fs::metadata(path).map_or(0, |metadata| metadata.len());
    // Large AppImages need more time than installers without relaxing stalled-transfer detection.
    let budget_secs = (expected_size.unwrap_or(0) / (32 * 1024)).clamp(240, 3600);
    let deadline = Instant::now() + Duration::from_secs(budget_secs);
    let mut failure = "下载超时，请重试".to_string();

    for attempt in 0..DOWNLOAD_ATTEMPTS {
        let remaining = deadline.saturating_duration_since(Instant::now()).as_secs();
        if remaining == 0 {
            break;
        }

        let start_offset = file_size();
        if attempt > 0 {
            report(DownloadProgress::Retrying {
                retained_bytes: start_offset,
            });
        }
        let mut curl = Command::new(CURL_BIN);
        curl.args([
            "-fsSL",
            "--connect-timeout",
            "10",
            "--max-time",
            &remaining.to_string(),
            "--speed-time",
            "15",
            "--speed-limit",
            "1",
            "--write-out",
            "%{http_code}",
            "--user-agent",
            &format!("KuroFufu/{}", CURRENT_VERSION),
        ]);
        if start_offset > 0 {
            curl.args(["--continue-at", "-"]);
        }
        let mut child = curl
            .arg("--output")
            .arg(path)
            .arg("--")
            .arg(url)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|err| format!("无法启动下载: {err}"))?;

        let mut last_sample = Instant::now();
        let (mut last_size, mut last_speed) = (start_offset, 0);
        while child
            .try_wait()
            .map_err(|err| format!("无法读取下载状态: {err}"))?
            .is_none()
        {
            std::thread::sleep(Duration::from_millis(500));
            let bytes = file_size();
            let elapsed = last_sample.elapsed().as_secs_f64();
            let speed = (bytes.saturating_sub(last_size) as f64 / elapsed / 1024.0) as u64;
            if bytes != last_size || speed != last_speed {
                report(DownloadProgress::Transferring {
                    bytes,
                    kib_per_second: speed,
                });
            }
            last_sample = Instant::now();
            last_size = bytes;
            last_speed = speed;
        }

        let result = child
            .wait_with_output()
            .map_err(|err| format!("下载失败: {err}"))?;
        let size = file_size();
        let code = result.status.code();
        let http = String::from_utf8_lossy(&result.stdout)
            .trim()
            .parse::<u16>()
            .unwrap_or(0);
        // Some curl versions report an incomplete body instead of a range error for HTTP 200.
        let cannot_resume = start_offset > 0 && (matches!(code, Some(33 | 36)) || matches!(http, 200 | 416));
        if result.status.success()
            && !cannot_resume
            && size > 0
            && expected_size.is_none_or(|expected| size == expected)
        {
            return Ok(());
        }
        if !cannot_resume && expected_size.is_some_and(|expected| size > expected) {
            return Err("下载文件大小与发布信息不符".to_string());
        }

        failure = match (code, http) {
            (Some(28), _) => "连接 GitHub 下载超时，请重试".to_string(),
            (_, 400..=599) => format!("下载失败（HTTP {http}）"),
            (Some(0 | 18), _) => "下载文件不完整，请重试".to_string(),
            _ => "连接 GitHub 下载失败，请重试".to_string(),
        };
        let retryable = cannot_resume
            || matches!(code, Some(0 | 5 | 6 | 7 | 16 | 18 | 28 | 35 | 52 | 55 | 56 | 92))
            || matches!(http, 408 | 429 | 500..=599);
        if !retryable || attempt + 1 == DOWNLOAD_ATTEMPTS {
            break;
        }
        // Without a digest, a file from multiple requests cannot be checked against the release.
        if size > 0 && (!can_resume || cannot_resume) {
            std::fs::remove_file(path).map_err(|err| format!("无法重置下载文件: {err}"))?;
        }
    }
    Err(failure)
}

#[cfg(target_os = "macos")]
fn install_macos_update(app: &AppHandle, info: &UpdateInfo) -> Result<(), String> {
    use std::process::Command;

    let _install = INSTALL_LOCK
        .try_lock()
        .map_err(|_| "已有 macOS 更新正在进行".to_string())?;

    let url = info
        .download_url
        .as_deref()
        .ok_or_else(|| "未找到匹配的 macOS 更新包".to_string())?;
    let asset_name = info
        .asset_name
        .as_deref()
        .unwrap_or("KuroFufu-macos-arm64.app.tar.gz");

    if !asset_name.to_ascii_lowercase().ends_with(".tar.gz") {
        open_update_download_in_browser(app, info);
        return Ok(());
    }

    let app_bundle = find_current_macos_app_bundle()
        .unwrap_or_else(|| PathBuf::from("/Applications/KuroFufu.app"));

    emit_progress(
        app,
        "downloading",
        format!("正在连接 GitHub 下载 v{}…", info.latest_version),
        Some(info.clone()),
    );

    let temp_dir = std::env::temp_dir().join(format!("kurofufu-update-{}", info.latest_version));
    let _ = std::fs::remove_dir_all(&temp_dir);
    std::fs::create_dir_all(&temp_dir).map_err(|e| e.to_string())?;
    let archive_path = temp_dir.join("KuroFufu-update.app.tar.gz");

    let expected_size = info.asset_size.filter(|size| *size > 0);
    download_with_curl(
        url,
        &archive_path,
        expected_size,
        info.asset_sha256.is_some(),
        |progress| emit_download_progress(app, expected_size, progress),
    )?;

    // Verify SHA-256 if GitHub Release provided a digest
    if let Some(expected_sha) = info.asset_sha256.as_deref() {
        emit_progress(
            app,
            "verifying",
            "正在校验安装包完整性...",
            Some(info.clone()),
        );
        let shasum = Command::new("/usr/bin/shasum")
            .args(["-a", "256", archive_path.to_str().unwrap_or("")])
            .output()
            .map_err(|e| format!("校验失败: {}", e))?;
        let out_str = String::from_utf8_lossy(&shasum.stdout);
        let actual = out_str.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
        if actual != expected_sha.to_ascii_lowercase() {
            return Err("安装包 SHA-256 校验未通过".to_string());
        }
    }

    let extract_dir = temp_dir.join("extracted");
    std::fs::create_dir_all(&extract_dir).map_err(|e| e.to_string())?;
    let untar = Command::new("/usr/bin/tar")
        .args([
            "-xzf",
            archive_path.to_str().unwrap_or(""),
            "-C",
            extract_dir.to_str().unwrap_or(""),
        ])
        .output()
        .map_err(|e| format!("解压失败: {}", e))?;
    if !untar.status.success() {
        return Err("解压更新包失败".to_string());
    }

    // Locate the application bundle in the extracted update.
    let new_app = std::fs::read_dir(&extract_dir)
        .ok()
        .and_then(|mut it| {
            it.find_map(|entry| {
                let p = entry.ok()?.path();
                if p.extension().and_then(|s| s.to_str()) == Some("app") {
                    Some(p)
                } else {
                    None
                }
            })
        })
        .ok_or_else(|| "更新包内未找到 .app 程序".to_string())?;

    // Clear quarantine flag so macOS Gatekeeper won't block the freshly updated open-source app
    let _ = Command::new("/usr/bin/xattr")
        .args(["-dr", "com.apple.quarantine", new_app.to_str().unwrap_or("")])
        .status();

    animation::wait(app)?;
    emit_progress(
        app,
        "installing",
        format!("正在安装 v{} 并重启...", info.latest_version),
        Some(info.clone()),
    );

    let pid = std::process::id();
    let dst_str = app_bundle.to_string_lossy().replace('\'', "'\\''");
    let src_str = new_app.to_string_lossy().replace('\'', "'\\''");
    let tmp_str = temp_dir.to_string_lossy().replace('\'', "'\\''");
    let swap_sh = format!(
        "for i in $(seq 1 40); do kill -0 {pid} 2>/dev/null || break; sleep 0.2; done; \
         sleep 0.25; \
         rm -rf '{dst}.bak'; \
         if [ -d '{dst}' ]; then mv '{dst}' '{dst}.bak'; fi; \
         if mv '{src}' '{dst}'; then \
           rm -rf '{dst}.bak' '{tmp}'; \
           /usr/bin/xattr -dr com.apple.quarantine '{dst}' 2>/dev/null || true; \
           REQ=$(/usr/bin/codesign -d -r- '{dst}' 2>&1 || true); \
           if printf '%s' \"$REQ\" | /usr/bin/grep -q 'cdhash' && ! printf '%s' \"$REQ\" | /usr/bin/grep -q 'anchor apple'; then \
             /usr/bin/tccutil reset Accessibility com.kurofufu.pet >/dev/null 2>&1 || true; \
             /usr/bin/tccutil reset ListenEvent com.kurofufu.pet >/dev/null 2>&1 || true; \
             sleep 0.2; \
           fi; \
           /usr/bin/open -n '{dst}'; \
         else \
           if [ -d '{dst}.bak' ]; then mv '{dst}.bak' '{dst}'; fi; \
           /usr/bin/open '{url}'; \
         fi",
        pid = pid,
        dst = dst_str,
        src = src_str,
        tmp = tmp_str,
        url = info.release_url.replace('\'', "'\\''"),
    );

    Command::new("/bin/sh")
        .args(["-c", &swap_sh])
        .spawn()
        .map_err(|e| format!("启动更新脚本失败: {}", e))?;

    let app_clone = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(450));
        app_clone.exit(0);
    });

    Ok(())
}

#[cfg(any(target_os = "linux", all(target_os = "macos", test)))]
fn save_linux_update_package(
    downloads: &std::path::Path,
    asset_name: &str,
    url: &str,
    expected_size: Option<u64>,
    expected_sha256: Option<&str>,
    mut report: impl FnMut(DownloadProgress),
    wait_for_animation: impl FnOnce() -> Result<(), String>,
) -> Result<PathBuf, String> {
    use std::io::{ErrorKind, Read};
    use std::path::Path;

    let name = Path::new(asset_name);
    if name.file_name().and_then(|value| value.to_str()) != Some(asset_name)
        || !name
            .extension()
            .and_then(|value| value.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("deb") || ext.eq_ignore_ascii_case("appimage"))
    {
        return Err("Linux 安装包名称无效".to_string());
    }

    let folder = downloads.join("KuroFufu");
    std::fs::create_dir_all(&folder).map_err(|err| format!("无法创建下载文件夹: {err}"))?;
    let stem = name.file_stem().unwrap_or_default().to_string_lossy();
    let mut number = 1;
    let output = loop {
        let candidate = if number == 1 {
            folder.join(stem.as_ref())
        } else {
            folder.join(format!("{stem} ({number})"))
        };
        match std::fs::create_dir(&candidate) {
            Ok(()) => break candidate,
            Err(err) if err.kind() == ErrorKind::AlreadyExists => number += 1,
            Err(err) => return Err(format!("无法创建下载文件夹: {err}")),
        }
    };

    let part = output.join("package.part");
    let package = output.join(name);
    let save = (|| {
        download_with_curl(url, &part, expected_size, expected_sha256.is_some(), &mut report)?;
        if let Some(expected) = expected_sha256 {
            report(DownloadProgress::Verifying);
            let mut file = std::fs::File::open(&part).map_err(|err| format!("校验失败: {err}"))?;
            let mut hasher = Sha256::new();
            let mut buffer = [0; 32 * 1024];
            loop {
                let count = file.read(&mut buffer).map_err(|err| format!("校验失败: {err}"))?;
                if count == 0 {
                    break;
                }
                hasher.update(&buffer[..count]);
            }
            if !hasher.finish_hex().eq_ignore_ascii_case(expected) {
                return Err("安装包 SHA-256 校验未通过".to_string());
            }
        }
        std::fs::rename(&part, &package).map_err(|err| format!("无法保存安装包: {err}"))
    })();
    if let Err(err) = save {
        let _ = std::fs::remove_file(&part);
        let _ = std::fs::remove_dir(&output);
        return Err(err);
    }
    // Linux never launches an installer. Once the verified file is published,
    // a lost animation acknowledgement must not prompt a duplicate download.
    let _ = wait_for_animation();
    Ok(package)
}

#[cfg(target_os = "linux")]
fn download_linux_update(app: &AppHandle, info: &UpdateInfo) -> Result<(), String> {
    use tauri::Manager;

    let (Some(url), Some(asset_name)) = (info.download_url.as_deref(), info.asset_name.as_deref())
    else {
        open_update_download_in_browser(app, info);
        return Ok(());
    };
    let download = INSTALL_LOCK
        .try_lock()
        .map_err(|_| "已有 Linux 更新正在下载".to_string())?;

    let paths = app.path();
    let downloads = paths
        .download_dir()
        .or_else(|_| paths.home_dir().map(|home| home.join("Downloads")))
        .map_err(|err| format!("找不到下载文件夹: {err}"))?;
    emit_progress(
        app,
        "downloading",
        format!("正在连接 GitHub 下载 v{}…", info.latest_version),
        Some(info.clone()),
    );
    let expected_size = info.asset_size.filter(|size| *size > 0);
    let package = save_linux_update_package(
        &downloads,
        asset_name,
        url,
        expected_size,
        info.asset_sha256.as_deref(),
        |progress| emit_download_progress(app, expected_size, progress),
        || animation::wait(app),
    )?;
    drop(download);
    if let Some(folder) = package.parent().map(std::path::Path::to_path_buf) {
        std::thread::spawn(move || {
            let _ = std::process::Command::new("xdg-open").arg(folder).status();
        });
    }
    emit_progress(
        app,
        "downloaded",
        "安装包已保存到下载目录的 KuroFufu 文件夹",
        Some(info.clone()),
    );
    Ok(())
}

pub fn perform_update_install(app: &AppHandle, info: UpdateInfo) -> Result<(), String> {
    if !info.has_update {
        emit_progress(
            app,
            "up_to_date",
            format!("已是最新版本 v{}", info.current_version),
            Some(info),
        );
        return Ok(());
    }

    #[cfg(windows)]
    {
        return install_windows_update(app, &info);
    }

    #[cfg(target_os = "macos")]
    {
        return install_macos_update(app, &info);
    }

    #[cfg(target_os = "linux")]
    {
        return download_linux_update(app, &info);
    }

    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        open_update_download_in_browser(app, &info);
        Ok(())
    }
}

pub fn start_background_update_checker(app: AppHandle) {
    std::thread::spawn(move || {
        // Gentle initial delay after launch so startup stays instant & quiet
        std::thread::sleep(std::time::Duration::from_secs(8));
        loop {
            if let Ok(info) = check_latest_update() {
                if info.has_update {
                    emit_progress(
                        &app,
                        "available",
                        format!("发现新版本 v{}", info.latest_version),
                        Some(info),
                    );
                }
            }
            // Re-check every 6 hours while running
            std::thread::sleep(std::time::Duration::from_secs(6 * 3600));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resumed_download_requires_the_requested_range() {
        assert!(matches_remaining_range("bytes 42-99/100", 42, Some(100)));
        assert!(matches_remaining_range("bytes 42-99/100", 42, None));
        assert!(!matches_remaining_range("bytes 41-99/100", 42, Some(100)));
        assert!(!matches_remaining_range("bytes 42-98/100", 42, Some(100)));
        assert!(!matches_remaining_range("bytes 42-99/100", 42, Some(101)));
        assert!(!matches_remaining_range("bytes */100", 42, Some(100)));
    }

    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    #[test]
    fn desktop_download_recovers_from_a_truncated_response() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;
        use std::time::Duration;

        for supports_range in [true, false] {
            let payload: Vec<u8> = (0..640_000).map(|index| (index % 251) as u8).collect();
            let split = 256 * 1024;
            let server_payload = payload.clone();
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/update", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let request_count = if supports_range { 2 } else { 3 };
                for (attempt, connection) in listener.incoming().take(request_count).enumerate() {
                    let mut connection = connection.unwrap();
                    connection.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                    let request = BufReader::new(&mut connection)
                        .lines()
                        .map(Result::unwrap)
                        .take_while(|line| !line.is_empty())
                        .collect::<Vec<_>>()
                        .join("\n")
                        .to_ascii_lowercase();
                    if attempt == 1 {
                        assert!(request.contains(&format!("range: bytes={split}-")));
                    } else {
                        assert!(!request.contains("range: bytes="));
                    }

                    let total = server_payload.len();
                    if attempt == 1 && supports_range {
                        write!(connection, "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {split}-{}/{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", total - 1, total - split).unwrap();
                        connection.write_all(&server_payload[split..]).unwrap();
                    } else {
                        write!(connection, "HTTP/1.1 200 OK\r\nContent-Length: {total}\r\nConnection: close\r\n\r\n").unwrap();
                        if attempt != 1 {
                            let end = if attempt == 0 { split } else { total };
                            connection.write_all(&server_payload[..end]).unwrap();
                        }
                    }
                }
            });

            let target = std::env::temp_dir().join(format!(
                "kurofufu-download-test-{}-{supports_range}", std::process::id()
            ));
            let mut retries = Vec::new();
            let report = |progress| {
                if let DownloadProgress::Retrying { retained_bytes } = progress {
                    retries.push(retained_bytes);
                }
            };
            let size = Some(payload.len() as u64);
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            download_with_curl(&url, &target, size, true, report).unwrap();
            #[cfg(windows)]
            {
                let mut digest = Sha256::new();
                digest.update(&payload);
                download_and_verify_windows(&url, &target, size, Some(&digest.finish_hex()), report).unwrap();
            }
            let downloaded = std::fs::read(&target).unwrap();
            std::fs::remove_file(target).unwrap();
            server.join().unwrap();
            assert_eq!(downloaded, payload);
            let expected_retries = if supports_range { vec![split as u64] } else { vec![split as u64, 0] };
            assert_eq!(retries, expected_retries);
        }
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn linux_package_is_published_only_after_verification_without_replacing_existing_files() {
        let root = std::env::temp_dir().join(format!("kurofufu-linux-package-test-{}", std::process::id()));
        let source = root.join("source");
        let downloads = root.join("downloads");
        let name = "KuroFufu-v1.3.1-linux-amd64.deb";
        let existing = downloads.join("KuroFufu/KuroFufu-v1.3.1-linux-amd64").join(name);
        std::fs::create_dir_all(existing.parent().unwrap()).unwrap();
        std::fs::write(&existing, b"existing package").unwrap();

        let contents = b"official package bytes";
        std::fs::write(&source, contents).unwrap();
        let url = format!("file://{}", source.display());
        let mut hasher = Sha256::new();
        hasher.update(contents);
        let digest = hasher.finish_hex();
        let size = Some(contents.len() as u64);

        let rejected = save_linux_update_package(&downloads, name, &url, size, Some(&"0".repeat(64)), |_| {}, || panic!("unverified package"));
        assert_eq!(rejected.unwrap_err(), "安装包 SHA-256 校验未通过");
        assert_eq!(std::fs::read_dir(downloads.join("KuroFufu")).unwrap().count(), 1);
        assert!(save_linux_update_package(&downloads, "../invalid.deb", &url, size, Some(&digest), |_| {}, || panic!("invalid path")).is_err());

        let mut verifying = false;
        let mut waited = false;
        let package = save_linux_update_package(&downloads, name, &url, size, Some(&digest), |progress| {
            verifying |= matches!(progress, DownloadProgress::Verifying);
        }, || {
            waited = true;
            Err("animation timed out".into())
        }).unwrap();
        assert!(verifying && waited);
        assert_ne!(package, existing);
        assert_eq!(std::fs::read(&package).unwrap(), contents);
        assert_eq!(std::fs::read(&existing).unwrap(), b"existing package");
        assert!(!package.parent().unwrap().join("package.part").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn same_version_keeps_best_download_in_cache_and_returned_event() {
        let mut cache = None;
        let offer = |version: &str, name: Option<&str>| UpdateInfo {
            current_version: "1.0.0".into(),
            latest_version: version.into(),
            has_update: true,
            release_url: String::new(),
            asset_priority: name.map_or(0, |n| asset_priority(n, "macos-app")),
            asset_name: name.map(String::from),
            download_url: name.map(|n| format!("https://example.invalid/{n}")),
            asset_sha256: name.map(|_| "a".repeat(64)),
            asset_size: None,
            install_kind: "macos-app".into(),
            notes_summary: String::new(),
        };
        let dmg = Some("KuroFufu-v2.0.0-macos-arm64.dmg");
        let archive = Some("KuroFufu-v2.0.0-macos-arm64.app.tar.gz");
        merge_check(&mut cache, offer("2.0.0", dmg));
        let good = merge_check(&mut cache, offer("2.0.0", archive));
        assert_eq!(good.asset_name.as_deref(), archive);
        for visible in [true, false] {
            let event = menu_check_event(&Ok(good.clone()), visible).unwrap();
            assert_eq!(event.stage, "manual_available");
            assert_eq!(event.info.unwrap().download_url, good.download_url);
        }
        for weak in [None, dmg] {
            let result = merge_check(&mut cache, offer("2.0.0", weak));
            assert_eq!(result.download_url, good.download_url);
            assert_eq!(cache.as_ref().unwrap().download_url, good.download_url);
        }
        let newer = merge_check(&mut cache, offer("2.1.0", None));
        assert!(newer.download_url.is_none());
        assert_eq!(cache.unwrap().latest_version, "2.1.0");
    }

    #[test]
    fn a_closed_menu_routes_check_errors_to_the_pet() {
        let error = Err("timeout".to_owned());
        assert!(menu_check_event(&error, true).is_none());
        let event = menu_check_event(&error, false).unwrap();
        assert_eq!(event.stage, "error");
        assert_eq!(event.message, "timeout");
    }

    #[test]
    fn semver_comparison_works() {
        assert!(is_newer_version("4.4.0", "4.3.0"));
        assert!(is_newer_version("v4.10.0", "4.4.0"));
        assert!(is_newer_version("5.0.0", "4.9.9"));
        assert!(!is_newer_version("4.4.0", "4.4.0"));
        assert!(!is_newer_version("v4.3.9", "4.4.0"));
    }

    #[test]
    fn sha256_extraction_validates_hex() {
        let valid = Some("sha256:05c1be2c444f5303770f6d59e216bc0ed7b69321fc44368e4ec231405570f950".to_string());
        assert_eq!(
            extract_sha256(&valid).as_deref(),
            Some("05c1be2c444f5303770f6d59e216bc0ed7b69321fc44368e4ec231405570f950")
        );
        assert_eq!(extract_sha256(&Some("sha256:short".to_string())), None);
    }

    #[test]
    fn fork_release_json_parses_assets_and_digest() {
        let sample = r#"{
            "tag_name": "v9.9.9",
            "html_url": "https://github.com/hls333555/kurofufu/releases/tag/v9.9.9",
            "body": "Performance & UX update",
            "assets": [
                {
                    "name": "KuroFufu-9.9.9-x64-setup.exe",
                    "browser_download_url": "https://github.com/hls333555/kurofufu/releases/download/v9.9.9/KuroFufu-9.9.9-x64-setup.exe",
                    "size": 2250000,
                    "digest": "sha256:05c1be2c444f5303770f6d59e216bc0ed7b69321fc44368e4ec231405570f950"
                },
                {
                    "name": "KuroFufu-9.9.9-macos-arm64.dmg",
                    "browser_download_url": "https://github.com/hls333555/kurofufu/releases/download/v9.9.9/KuroFufu-9.9.9-macos-arm64.dmg",
                    "size": 3400000
                },
                {
                    "name": "KuroFufu-9.9.9-macos-arm64.app.tar.gz",
                    "browser_download_url": "https://github.com/hls333555/kurofufu/releases/download/v9.9.9/KuroFufu-9.9.9-macos-arm64.app.tar.gz",
                    "size": 3100000,
                    "digest": "sha256:05c1be2c444f5303770f6d59e216bc0ed7b69321fc44368e4ec231405570f950"
                }
            ]
        }"#;
        let rel = find_latest_release(|url| {
            assert_eq!(url, REPO_API_LATEST);
            Ok(sample.into())
        }).unwrap().unwrap();
        assert!(is_newer_version(&rel.tag_name, CURRENT_VERSION));
        let win_asset = select_asset(&rel.assets, "windows-nsis").expect("select win nsis");
        assert!(win_asset.browser_download_url.starts_with(REPO_RELEASES_PAGE));
        assert_eq!(
            extract_sha256(&win_asset.digest).as_deref(),
            Some("05c1be2c444f5303770f6d59e216bc0ed7b69321fc44368e4ec231405570f950")
        );
        let mac_asset = select_asset(&rel.assets, "macos-app").expect("select mac tar.gz");
        assert!(mac_asset.name.ends_with("-macos-arm64.app.tar.gz"));
        let mac_dmg = select_asset(&rel.assets[..2], "macos-app").expect("select mac DMG");
        assert!(mac_dmg.name.ends_with("-macos-arm64.dmg"));
    }

    #[test]
    fn empty_fork_releases_are_distinguished_from_an_inaccessible_repo() {
        for not_found in ["服务器返回 HTTP 404", "检查更新失败: curl: (22) The requested URL returned error: 404"] {
            let result = find_latest_release(|url| match url {
                REPO_API_LATEST => Err(not_found.into()),
                REPO_API_RELEASES => Ok("[]".into()),
                _ => panic!("Unexpected releases URL: {url}"),
            });
            assert!(result.unwrap().is_none());
            assert!(find_latest_release(|_| Err(not_found.into())).is_err());
        }
        assert_eq!(release_page("https://github.com/qianyiai/kurocat/releases/tag/v5"), REPO_RELEASES_PAGE);
        let fork_tag = format!("{REPO_RELEASES_PAGE}/tag/v5");
        assert_eq!(release_page(&fork_tag), fork_tag);
    }

    #[test]
    fn pure_rust_sha256_matches_nist_vectors() {
        let h_empty = Sha256::new();
        assert_eq!(
            h_empty.finish_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        let mut h_abc = Sha256::new();
        h_abc.update(b"abc");
        assert_eq!(
            h_abc.finish_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let mut h_long = Sha256::new();
        h_long.update(b"abcdbcdecdefdefgefghfghighijhijk");
        h_long.update(b"ijkljklmklmnlmnomnopnopq");
        assert_eq!(
            h_long.finish_hex(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn http_url_parser_handles_github_endpoints() {
        let (https, host, port, path) =
            parse_http_url(REPO_API_LATEST).unwrap();
        assert!(https);
        assert_eq!(host, "api.github.com");
        assert_eq!(port, 443);
        assert_eq!(path, "/repos/hls333555/kurofufu/releases/latest");

        let (https2, host2, port2, path2) =
            parse_http_url("http://127.0.0.1:8080/dl?v=1").unwrap();
        assert!(!https2);
        assert_eq!(host2, "127.0.0.1");
        assert_eq!(port2, 8080);
        assert_eq!(path2, "/dl?v=1");
    }

    #[test]
    #[ignore = "requires live internet access to GitHub API"]
    fn live_check_latest_update_uses_native_http() {
        let info = check_latest_update().expect("GitHub release check should succeed");
        assert!(info.release_url.starts_with(REPO_RELEASES_PAGE));
        if info.latest_version.is_empty() {
            assert!(!info.has_update && info.download_url.is_none());
        }
    }
}
