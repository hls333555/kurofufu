//! ChatGPT subscription usage only. A thread's creator and local token counts
//! cannot establish who paid for a request or how much shared quota remains.
use super::agent_quota::{Quota, QuotaProvider, Window};
use super::codex_home;
use reqwest::blocking::{Client, Request};
use reqwest::header::{HeaderValue, ACCEPT, AUTHORIZATION, CACHE_CONTROL, RETRY_AFTER};
use serde::Deserialize;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::time::{Duration, SystemTime};
use zeroize::Zeroizing;

// Never use a model provider, webview input, or configurable base URL here.
const USAGE_URL: &str = "https://chatgpt.com/backend-api/wham/usage";
const REFRESH_MS: u64 = 60_000;
const MAX_BYTES: u64 = 256 * 1024;

#[derive(Clone, Copy, PartialEq, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Failure {
    ApiKey,
    Login,
    Unavailable,
    RateLimited,
}

#[derive(Deserialize)]
struct LoginMode<'a> {
    auth_mode: Option<&'a str>,
    #[serde(rename = "OPENAI_API_KEY")]
    api_key: Option<&'a str>,
}

#[derive(Deserialize)]
struct ChatGptLogin<'a> {
    #[serde(borrow)]
    tokens: Tokens<'a>,
}

#[derive(Deserialize)]
struct Tokens<'a> {
    access_token: &'a str,
    account_id: &'a str,
}

#[derive(Deserialize)]
struct Usage {
    account_id: Option<String>,
    plan_type: Option<String>,
    rate_limit: Limits,
}

#[derive(Deserialize)]
struct Limits {
    primary_window: Option<Period>,
    secondary_window: Option<Period>,
}

#[derive(Deserialize)]
struct Period {
    limit_window_seconds: u64,
    used_percent: f64,
    reset_at: u64,
}

#[derive(Clone, Debug)]
struct Snapshot {
    plan: Option<String>,
    windows: Vec<Window>,
}

fn parse_usage(body: &[u8], account: &str, now_ms: u64) -> Result<Snapshot, Failure> {
    let usage: Usage = serde_json::from_slice(body).map_err(|_| Failure::Unavailable)?;
    if usage.account_id.as_deref().is_some_and(|id| id != account) {
        return Err(Failure::Login);
    }
    // The order varies by plan. Never infer a second window, use credits as
    // quota, or fall back to a model-specific/third-party bucket.
    let limits = usage.rate_limit;
    let mut windows = Vec::new();
    for w in [limits.primary_window, limits.secondary_window]
        .into_iter()
        .flatten()
    {
        if !matches!(w.limit_window_seconds, 18_000 | 604_800)
            || !(0.0..=100.0).contains(&w.used_percent)
            || w.reset_at <= now_ms / 1000
            || w.reset_at > now_ms / 1000 + w.limit_window_seconds + 60
        {
            return Err(Failure::Unavailable);
        }
        windows.push(Window {
            minutes: (w.limit_window_seconds / 60) as u32,
            remaining: 100.0 - w.used_percent,
            resets_at: w.reset_at,
        });
    }
    windows.sort_by_key(|w| w.minutes);
    if windows.is_empty() || (windows.len() == 2 && windows[0].minutes == windows[1].minutes) {
        return Err(Failure::Unavailable);
    }
    Ok(Snapshot {
        plan: usage.plan_type,
        windows,
    })
}

fn bounded(reader: impl Read) -> Option<Zeroizing<Vec<u8>>> {
    let mut bytes = Zeroizing::new(Vec::new());
    reader.take(MAX_BYTES + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() <= MAX_BYTES as usize).then_some(bytes)
}

fn login(bytes: &[u8]) -> Result<Tokens<'_>, Failure> {
    // UTF-8 files rewritten by Windows tools can include a byte order mark.
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    // An explicit mode takes precedence over leftover tokens from a prior login.
    // Older API-only files contain just OPENAI_API_KEY.
    let mode: LoginMode = serde_json::from_slice(bytes).map_err(|_| Failure::Login)?;
    match mode.auth_mode {
        Some("apikey" | "apiKey" | "api_key") => return Err(Failure::ApiKey),
        None if mode.api_key.is_some_and(|key| !key.trim().is_empty()) => {
            return Err(Failure::ApiKey)
        }
        None | Some("chatgpt" | "chatgptAuthTokens") => {}
        _ => return Err(Failure::Login),
    }
    let parsed: ChatGptLogin = serde_json::from_slice(bytes).map_err(|_| Failure::Login)?;
    let tokens = parsed.tokens;
    if tokens.account_id.is_empty()
        || tokens.access_token.is_empty()
        || !tokens.account_id.bytes().all(|b| b.is_ascii_graphic())
        || !tokens.access_token.bytes().all(|b| b.is_ascii_graphic())
    {
        return Err(Failure::Login);
    }
    Ok(tokens)
}

fn request(client: &Client, tokens: &Tokens<'_>) -> Result<Request, Failure> {
    let bearer = Zeroizing::new(format!("Bearer {}", tokens.access_token));
    let sensitive = |s: &str| {
        let mut header = HeaderValue::from_str(s).map_err(|_| Failure::Login)?;
        header.set_sensitive(true);
        Ok(header)
    };
    client
        .get(USAGE_URL)
        .header(ACCEPT, "application/json")
        .header(CACHE_CONTROL, "no-cache")
        .header(AUTHORIZATION, sensitive(&bearer)?)
        .header("ChatGPT-Account-Id", sensitive(tokens.account_id)?)
        .build()
        .map_err(|_| Failure::Unavailable)
}

fn check_status(
    status: u16,
    retry_after: Option<&HeaderValue>,
    retry_ms: &mut u64,
) -> Result<(), Failure> {
    match status {
        200 => Ok(()),
        401 | 403 => Err(Failure::Login),
        429 => {
            let seconds = retry_after
                .and_then(|h| h.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(300);
            *retry_ms = seconds.max(60).saturating_mul(1000);
            Err(Failure::RateLimited)
        }
        _ => Err(Failure::Unavailable),
    }
}

fn fetch(path: &Path, retry_ms: &mut u64) -> Result<Snapshot, Failure> {
    let file = File::open(path).map_err(|_| Failure::Login)?;
    let bytes = bounded(file).ok_or(Failure::Login)?;
    let tokens = login(&bytes)?;
    let client = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(8))
        .user_agent(concat!("KuroFufu/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| Failure::Unavailable)?;
    let response = client
        .execute(request(&client, &tokens)?)
        .map_err(|_| Failure::Unavailable)?;
    check_status(
        response.status().as_u16(),
        response.headers().get(RETRY_AFTER),
        retry_ms,
    )?;
    let body = bounded(response).ok_or(Failure::Unavailable)?;
    parse_usage(&body, tokens.account_id, super::timestamp())
}

// Compare the login file before and after I/O. The cache contains neither an
// account identifier nor credentials, and never survives an observed login change.
#[derive(Clone, Copy, PartialEq)]
struct Stamp {
    modified: SystemTime,
    created: Option<SystemTime>,
    length: u64,
}

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_BYTES {
        return None;
    }
    Some(Stamp {
        modified: meta.modified().ok()?,
        created: meta.created().ok(),
        length: meta.len(),
    })
}

#[derive(Default)]
pub(super) struct CodexQuota {
    login: Option<Stamp>,
    epoch: u64,
    plan: Option<String>,
    windows: Vec<Window>,
    last_attempt: u64,
    next_attempt: u64,
    pub(super) failure: Option<Failure>,
}

impl QuotaProvider for CodexQuota {
    fn read(&mut self, now_ms: u64) -> Option<Quota> {
        let Some(home) = codex_home() else {
            self.reset(None);
            self.failure = Some(Failure::Login);
            return None;
        };
        let path = home.join("auth.json");
        self.refresh(now_ms, || stamp(&path), |retry| fetch(&path, retry))
    }
}

impl CodexQuota {
    fn reset(&mut self, login: Option<Stamp>) {
        *self = Self {
            login,
            epoch: self.epoch + 1,
            ..Self::default()
        };
    }

    fn refresh(
        &mut self,
        now_ms: u64,
        read_stamp: impl Fn() -> Option<Stamp>,
        query: impl FnOnce(&mut u64) -> Result<Snapshot, Failure>,
    ) -> Option<Quota> {
        let current = read_stamp();
        if current != self.login || now_ms < self.last_attempt {
            self.reset(current);
        }
        if current.is_none() {
            self.failure = Some(Failure::Login);
            return None;
        }
        // API keys have no subscription to poll. Re-evaluate only on file changes.
        if self.failure == Some(Failure::ApiKey) {
            return None;
        }
        if now_ms >= self.next_attempt {
            self.last_attempt = now_ms;
            let mut retry = REFRESH_MS;
            let result = query(&mut retry);
            if read_stamp() != current {
                self.reset(None);
                return None;
            }
            self.windows.clear();
            match result {
                Ok(snapshot) => {
                    if let Some(plan) = snapshot.plan {
                        if self.plan.as_ref().is_some_and(|old| *old != plan) {
                            self.epoch += 1;
                        }
                        self.plan = Some(plan);
                    }
                    self.failure = None;
                    self.windows = snapshot.windows;
                    self.next_attempt = self
                        .windows
                        .iter()
                        .map(|w| w.resets_at.saturating_mul(1000))
                        .fold(now_ms.saturating_add(REFRESH_MS), u64::min);
                }
                Err(failure) => {
                    self.failure = Some(failure);
                    if failure == Failure::Login {
                        retry = 300_000;
                    }
                    self.next_attempt = now_ms.saturating_add(retry);
                }
            }
        }
        if self.windows.is_empty() {
            return None;
        }
        Some(Quota {
            provider: "codex".into(),
            epoch: self.epoch,
            windows: self.windows.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::Cell;

    const PLUS: &[u8] = br#"{
        "account_id":"test","plan_type":"plus",
        "rate_limit":{
            "primary_window":{"limit_window_seconds":18000,"used_percent":0,"reset_at":19000},
            "secondary_window":{"limit_window_seconds":604800,"used_percent":3,"reset_at":600000}
        },
        "code_review_rate_limit":{"primary_window":{"limit_window_seconds":604800,"used_percent":15,"reset_at":50000}},
        "credits":{"balance":"51"}
    }"#;
    const NOW: u64 = 1_000_000;

    fn session(n: u64) -> Option<Stamp> {
        Some(Stamp {
            modified: SystemTime::UNIX_EPOCH + Duration::from_secs(n),
            length: 64,
            created: None,
        })
    }

    #[test]
    fn reads_only_subscription_windows_and_converts_used_to_remaining() {
        let plus = parse_usage(PLUS, "test", NOW).unwrap();
        assert_eq!(
            plus.windows
                .iter()
                .map(|w| (w.minutes, w.remaining))
                .collect::<Vec<_>>(),
            vec![(300, 100.), (10080, 97.)]
        );
        let weekly = br#"{"plan_type":"pro","rate_limit":{"primary_window":{"limit_window_seconds":604800,"used_percent":100,"reset_at":600000},"secondary_window":null}}"#;
        let windows = parse_usage(weekly, "test", NOW).unwrap().windows;
        assert_eq!(windows.len(), 1);
        assert_eq!((windows[0].minutes, windows[0].remaining), (10080, 0.));
        assert_eq!(parse_usage(PLUS, "other", NOW).unwrap_err(), Failure::Login);
    }

    #[test]
    fn never_fills_missing_or_invalid_usage_from_another_bucket() {
        let mut body: serde_json::Value = serde_json::from_slice(PLUS).unwrap();
        let invalid = |body: &serde_json::Value| {
            assert_eq!(
                parse_usage(&serde_json::to_vec(body).unwrap(), "test", NOW).unwrap_err(),
                Failure::Unavailable
            );
        };
        for (key, value) in [
            ("used_percent", 101),
            ("used_percent", -1),
            ("reset_at", 1000),
            ("reset_at", 20000),
            ("limit_window_seconds", 604800),
            ("limit_window_seconds", 5),
        ] {
            let mut malformed = body.clone();
            malformed["rate_limit"]["primary_window"][key] = json!(value);
            invalid(&malformed);
        }
        body["rate_limit"] = json!({});
        invalid(&body);
        body["rate_limit"] = json!(null);
        invalid(&body);
        assert!(bounded(std::io::repeat(0)).is_none());
    }

    #[test]
    fn windows_utf8_bom_preserves_the_login_mode() {
        let api = "\u{feff}".to_owned() + r#"{"auth_mode":"apikey","OPENAI_API_KEY":"test"}"#;
        assert_eq!(login(api.as_bytes()).err(), Some(Failure::ApiKey));
        let subscription = "\u{feff}".to_owned()
            + r#"{"auth_mode":"chatgpt","tokens":{"account_id":"test","access_token":"dummy"}}"#;
        assert!(login(subscription.as_bytes()).is_ok());
        assert_eq!(login(b"\xef\xbb\xbf{}").err(), Some(Failure::Login));
    }

    #[test]
    fn request_uses_fixed_destination_and_redacts_credentials() {
        let data = br#"{"auth_mode":"chatgpt","tokens":{"account_id":"fake-account","access_token":"fake-access","refresh_token":"fake-refresh"}}"#;
        let tokens = login(data).unwrap();
        let req = request(&Client::new(), &tokens).unwrap();
        assert_eq!(
            req.url().as_str(),
            "https://chatgpt.com/backend-api/wham/usage"
        );
        assert_eq!(req.method(), reqwest::Method::GET);
        assert!(req.body().is_none());
        assert_eq!(req.headers()[AUTHORIZATION], "Bearer fake-access");
        assert_eq!(req.headers()["chatgpt-account-id"], "fake-account");
        assert!(req.headers()[AUTHORIZATION].is_sensitive());
        assert!(req.headers()["chatgpt-account-id"].is_sensitive());
        assert!(!format!("{req:?}").contains("fake-"));
        for api in [
            r#"{"auth_mode":"apikey","tokens":null}"#,
            r#"{"OPENAI_API_KEY":"fake-key"}"#,
            r#"{"auth_mode":"apikey","tokens":{"account_id":"a","access_token":"k"}}"#,
            r#"{"OPENAI_API_KEY":"x","tokens":{"account_id":"a","access_token":"k"}}"#,
        ] {
            assert_eq!(login(api.as_bytes()).err(), Some(Failure::ApiKey));
        }
        for invalid in [
            r#"{"OPENAI_API_KEY":null}"#,
            r#"{"auth_mode":"chatgpt","tokens":null}"#,
            r#"{"tokens":{"access_token":"k"}}"#,
            r#"{"tokens":{"access_token":"x y","account_id":"a"}}"#,
        ] {
            assert_eq!(login(invalid.as_bytes()).err(), Some(Failure::Login));
        }
    }

    #[test]
    fn api_mode_stops_queries_until_subscription_login_changes() {
        let mut cache = CodexQuota::default();
        let first = cache
            .refresh(NOW, || session(1), |_| parse_usage(PLUS, "test", NOW))
            .unwrap();
        assert!(cache
            .refresh(
                NOW + 10_000,
                || session(2),
                |_| {
                    login(br#"{"auth_mode":"apikey","OPENAI_API_KEY":"fake"}"#)?;
                    panic!("API login must never reach the HTTP client")
                }
            )
            .is_none());
        assert_eq!(cache.failure, Some(Failure::ApiKey));
        assert!(cache.windows.is_empty());
        assert_eq!(
            serde_json::to_string(&cache.failure).unwrap(),
            r#""apiKey""#
        );
        for elapsed in [20_000, 310_000, 600_000] {
            assert!(cache
                .refresh(
                    NOW + elapsed,
                    || session(2),
                    |_| panic!("unchanged API login")
                )
                .is_none());
        }
        let now = NOW + 610_000;
        let next = cache
            .refresh(now, || session(3), |_| parse_usage(PLUS, "test", now))
            .unwrap();
        assert_eq!(cache.failure, None);
        assert_ne!(first.epoch, next.epoch);
        assert_eq!(next.windows.len(), 2);
    }

    #[test]
    fn local_polls_share_one_request_until_expiry_or_sixty_seconds() {
        let mut cache = CodexQuota::default();
        let stamp = || session(1);
        cache
            .refresh(NOW, stamp, |_| parse_usage(PLUS, "test", NOW))
            .unwrap();
        for delta in [0, 10_000, 20_000, 30_000, 40_000, 50_000, 59_999] {
            cache
                .refresh(NOW + delta, stamp, |_| panic!("unneeded HTTP call"))
                .unwrap();
        }
        let now = NOW + 60_000;
        cache
            .refresh(now, stamp, |_| {
                let mut response = parse_usage(PLUS, "test", now)?;
                response.windows[0].resets_at = now / 1000 + 3;
                Ok(response)
            })
            .unwrap();
        assert!(cache
            .refresh(now + 3000, stamp, |_| Err(Failure::Unavailable))
            .is_none());
        assert!(cache
            .refresh(now + 4000, stamp, |_| panic!("late cached sample"))
            .is_none());
        assert_eq!(cache.failure, Some(Failure::Unavailable));
    }

    #[test]
    fn switching_accounts_discards_in_flight_results_and_prevents_cross_account_refills() {
        let mut cache = CodexQuota::default();
        let active = Cell::new(session(1));
        let stamp = || active.get();
        let first = cache
            .refresh(NOW, stamp, |_| parse_usage(PLUS, "test", NOW))
            .unwrap();
        active.set(session(2));
        assert!(cache
            .refresh(NOW + 1, stamp, |_| {
                active.set(session(3));
                parse_usage(PLUS, "test", NOW)
            })
            .is_none());
        let next = cache
            .refresh(NOW + 2, stamp, |_| parse_usage(PLUS, "test", NOW))
            .unwrap();
        assert_ne!(first.epoch, next.epoch);
        active.set(None);
        assert!(cache
            .refresh(NOW + 3, stamp, |_| panic!("logged out"))
            .is_none());
        assert_eq!(cache.failure, Some(Failure::Login));
    }

    #[test]
    fn rejects_redirects_and_backs_off_without_serving_old_values() {
        for (status, failure, retry) in [
            (302, Failure::Unavailable, 60_000),
            (401, Failure::Login, 300_000),
            (403, Failure::Login, 300_000),
            (429, Failure::RateLimited, 420_000),
            (503, Failure::Unavailable, 60_000),
        ] {
            let mut cache = CodexQuota::default();
            let stamp = || session(1);
            cache
                .refresh(NOW, stamp, |_| parse_usage(PLUS, "test", NOW))
                .unwrap();
            let now = NOW + REFRESH_MS;
            assert!(cache
                .refresh(now, stamp, |delay| {
                    check_status(status, Some(&HeaderValue::from_static("420")), delay)?;
                    panic!("wrongly accepted HTTP {status}")
                })
                .is_none());
            assert_eq!(cache.failure, Some(failure));
            assert!(cache
                .refresh(now + retry - 1, stamp, |_| panic!("too early"))
                .is_none());
            cache
                .refresh(now + retry, stamp, |_| {
                    parse_usage(PLUS, "test", now + retry)
                })
                .unwrap();
            assert_eq!(cache.failure, None);
        }
    }
}
