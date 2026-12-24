//! ChatGPT subscription usage only. A thread's creator and local token counts
//! cannot establish who paid for a request or how much shared quota remains.
use super::agent_quota::{Quota, QuotaProvider, Window};
use super::codex_home;
use reqwest::blocking::{Client, Request};
use reqwest::header::{HeaderValue, ACCEPT, AUTHORIZATION, CACHE_CONTROL, RETRY_AFTER};
use serde::Deserialize;
use std::fs::{self, File};
use std::hash::{BuildHasher, RandomState};
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};
use zeroize::Zeroizing;

// Never use a model provider, webview input, or configurable base URL here.
const USAGE_URL: &str = "https://chatgpt.com/backend-api/wham/usage";
const REFRESH_MS: u64 = 60_000;
const LOGIN_CHECK_TTL_MS: u64 = 2 * REFRESH_MS;
const RESET_GRACE_SECONDS: u64 = 120;
const MAX_BYTES: u64 = 256 * 1024;

// A replacement reader must not reuse a previous login's animation history.
fn next_epoch() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

#[derive(Clone, Copy, PartialEq, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Failure {
    ApiKey,
    Login,
    Unavailable,
    Temporary,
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
    rate_limit: Option<Limits>,
    error: Option<serde::de::IgnoredAny>,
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
    reset_pending: bool,
    plan: Option<String>,
    windows: Vec<Window>,
}

fn parse_usage(body: &[u8], account: &str, now_ms: u64) -> Result<Snapshot, Failure> {
    // A gateway can end a nominally successful response early or return
    // non-JSON. Treat that like an interrupted read, never as a new sample.
    let usage: Usage = serde_json::from_slice(body).map_err(|err| {
        if err.is_eof() || err.is_syntax() {
            Failure::Temporary
        } else {
            Failure::Unavailable
        }
    })?;
    if usage.account_id.as_deref().is_some_and(|id| id != account) {
        return Err(Failure::Login);
    }
    if usage.error.is_some() {
        return Err(Failure::Unavailable);
    }
    // The order varies by plan. Never infer a second window, use credits as
    // quota, or fall back to a model-specific/third-party bucket.
    let limits = usage.rate_limit.ok_or(Failure::Temporary)?;
    if limits.primary_window.is_none() && limits.secondary_window.is_none() {
        return Err(Failure::Temporary);
    }
    let mut windows = Vec::new();
    let mut reset_pending = false;
    for w in [limits.primary_window, limits.secondary_window]
        .into_iter()
        .flatten()
    {
        if !matches!(w.limit_window_seconds, 18_000 | 604_800)
            || !(0.0..=100.0).contains(&w.used_percent)
            || w.reset_at > now_ms / 1000 + w.limit_window_seconds + 60
        {
            return Err(Failure::Unavailable);
        }
        // Reset responses can lag the clock for one period. Keep its sibling.
        if w.reset_at <= now_ms / 1000 {
            // A stale response right on the boundary is not a logout.
            reset_pending |= now_ms / 1000 - w.reset_at < RESET_GRACE_SECONDS;
            continue;
        }
        windows.push(Window {
            minutes: (w.limit_window_seconds / 60) as u32,
            remaining: 100.0 - w.used_percent,
            resets_at: w.reset_at,
        });
    }
    windows.sort_by_key(|w| w.minutes);
    if (windows.is_empty() && !reset_pending)
        || (windows.len() == 2 && windows[0].minutes == windows[1].minutes)
    {
        return Err(Failure::Unavailable);
    }
    Ok(Snapshot {
        reset_pending,
        plan: usage.plan_type,
        windows,
    })
}

fn bounded(reader: impl Read) -> Result<Zeroizing<Vec<u8>>, Failure> {
    let mut bytes = Zeroizing::new(Vec::new());
    reader
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::Temporary)?;
    if bytes.len() > MAX_BYTES as usize {
        return Err(Failure::Unavailable);
    }
    Ok(bytes)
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
        204 | 408 | 500..=599 => Err(Failure::Temporary),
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
    let bytes = bounded(file).map_err(|_| Failure::Login)?;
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
        .map_err(|_| Failure::Temporary)?;
    check_status(
        response.status().as_u16(),
        response.headers().get(RETRY_AFTER),
        retry_ms,
    )?;
    let body = bounded(response)?;
    parse_usage(&body, tokens.account_id, super::timestamp())
}

// Compare the login file before and after I/O. The cache contains neither an
// account identifier nor credentials, and never survives an observed login change.
#[derive(Clone, Copy, PartialEq)]
struct Stamp {
    modified: SystemTime,
    created: Option<SystemTime>,
    length: u64,
    account: Option<u64>,
}

// A metadata-preserving account switch must not reuse the prior cache or
// animation history. The key is process-local and never leaves this module.
fn account_key(account: &str) -> u64 {
    static KEY: OnceLock<RandomState> = OnceLock::new();
    KEY.get_or_init(RandomState::new).hash_one(account)
}

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_BYTES {
        return None;
    }
    let bytes = bounded(File::open(path).ok()?).ok()?;
    let account = login(&bytes)
        .ok()
        .map(|tokens| account_key(tokens.account_id));
    Some(Stamp {
        account,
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
    sampled_at_ms: u64,
    valid_until_ms: u64,
    temporary_failures: u8,
    last_attempt: u64,
    next_attempt: u64,
    pub(super) failure: Option<Failure>,
}

impl QuotaProvider for CodexQuota {
    fn read(&mut self, now_ms: u64, on_change: impl Fn(u64)) -> Option<Quota> {
        let Some(home) = codex_home() else {
            self.reset(None);
            self.failure = Some(Failure::Login);
            return None;
        };
        let path = home.join("auth.json");
        self.refresh_notifying(now_ms, || stamp(&path), |retry| fetch(&path, retry), on_change)
    }
}

impl CodexQuota {
    fn reset(&mut self, login: Option<Stamp>) {
        *self = Self {
            login,
            epoch: next_epoch(),
            ..Self::default()
        };
    }

    fn retry_delay(&mut self) -> u64 {
        self.temporary_failures = self.temporary_failures.saturating_add(1);
        match self.temporary_failures {
            1 => 10_000,
            2 => 30_000,
            _ => REFRESH_MS,
        }
    }

    #[cfg(test)]
    fn refresh(
        &mut self,
        now_ms: u64,
        read_stamp: impl Fn() -> Option<Stamp>,
        query: impl FnOnce(&mut u64) -> Result<Snapshot, Failure>,
    ) -> Option<Quota> {
        self.refresh_notifying(now_ms, read_stamp, query, |_| {})
    }

    fn refresh_notifying(
        &mut self,
        now_ms: u64,
        read_stamp: impl Fn() -> Option<Stamp>,
        query: impl FnOnce(&mut u64) -> Result<Snapshot, Failure>,
        on_change: impl Fn(u64),
    ) -> Option<Quota> {
        let current = read_stamp();
        if current != self.login || now_ms < self.last_attempt {
            // Drop the old display before waiting for a potentially slow new request.
            if self.login.is_some() {
                on_change(self.epoch);
            }
            self.reset(current);
        }
        if current.is_none() {
            self.failure = Some(Failure::Login);
            return None;
        }
        // Keep watching the login mode locally without sending API keys.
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
            match result {
                Ok(snapshot) => {
                    if let Some(plan) = snapshot.plan {
                        if self.plan.as_ref().is_some_and(|old| *old != plan) {
                            self.epoch = next_epoch();
                        }
                        self.plan = Some(plan);
                    }
                    self.failure = None;
                    if !snapshot.windows.is_empty() {
                        self.sampled_at_ms = now_ms;
                        self.valid_until_ms = now_ms.saturating_add(LOGIN_CHECK_TTL_MS);
                    }
                    let delay = if snapshot.reset_pending {
                        self.retry_delay()
                    } else {
                        self.temporary_failures = 0;
                        REFRESH_MS
                    };
                    self.windows = snapshot.windows;
                    self.next_attempt = self
                        .windows
                        .iter()
                        .map(|w| w.resets_at.saturating_mul(1000))
                        .fold(now_ms.saturating_add(delay), u64::min);
                }
                Err(failure) => {
                    self.failure = Some(failure);
                    match failure {
                        Failure::Temporary => retry = self.retry_delay(),
                        // Keep Retry-After even if the displayed snapshot expires first.
                        Failure::RateLimited => {}
                        _ => {
                            if matches!(failure, Failure::Login | Failure::ApiKey) {
                                on_change(self.epoch);
                                self.epoch = next_epoch();
                            }
                            self.valid_until_ms = 0;
                            self.windows.clear();
                            if failure == Failure::Login {
                                retry = 300_000;
                            }
                        }
                    }
                    self.next_attempt = now_ms.saturating_add(retry);
                }
            }
        }
        self.windows.retain(|w| w.resets_at > now_ms / 1000);
        // The local login was verified above, including during HTTP backoff.
        // Renew only permission to show this account's last known values.
        // Neither their measurement time nor the server's reset times move.
        if matches!(self.failure, Some(Failure::Temporary | Failure::RateLimited))
            && !self.windows.is_empty()
            && self.valid_until_ms.saturating_sub(now_ms) < REFRESH_MS
        {
            self.valid_until_ms = now_ms.saturating_add(LOGIN_CHECK_TTL_MS);
        }
        if now_ms >= self.valid_until_ms {
            self.windows.clear();
            return None;
        }
        // An empty, unexpired sample keeps only this login's comparison baseline.
        Some(Quota {
            provider: "codex".into(),
            sampled_at_ms: self.sampled_at_ms,
            valid_until_ms: self.valid_until_ms,
            cached: self.failure.is_some(),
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
            account: Some(account_key("test")),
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
            ("reset_at", 20000),
            ("limit_window_seconds", 604800),
            ("limit_window_seconds", 5),
        ] {
            let mut malformed = body.clone();
            malformed["rate_limit"]["primary_window"][key] = json!(value);
            invalid(&malformed);
        }
        for missing in [json!({}), json!(null)] {
            body["rate_limit"] = missing;
            let bytes = serde_json::to_vec(&body).unwrap();
            assert_eq!(parse_usage(&bytes, "test", NOW).unwrap_err(), Failure::Temporary);
            assert_eq!(parse_usage(&bytes, "other", NOW).unwrap_err(), Failure::Login);
        }
        body["error"] = json!({"message": "denied"});
        invalid(&body);
        assert_eq!(
            bounded(std::io::repeat(0)).err(),
            Some(Failure::Unavailable)
        );
    }

    #[test]
    fn interrupted_response_body_is_a_transient_failure() {
        struct InterruptedBody;
        impl Read for InterruptedBody {
            fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
                Err(std::io::ErrorKind::TimedOut.into())
            }
        }
        let response = b"{".as_slice().chain(InterruptedBody);
        assert_eq!(bounded(response).err(), Some(Failure::Temporary));
    }

    #[test]
    fn one_expired_period_does_not_hide_the_other() {
        let weekly = parse_usage(PLUS, "test", 19_000_000).unwrap();
        assert_eq!(weekly.windows.len(), 1);
        assert_eq!(weekly.windows[0].minutes, 10080);
        assert!(
            parse_usage(PLUS, "test", 600_000_000)
                .unwrap()
                .reset_pending
        );
        assert!(parse_usage(PLUS, "test", 600_120_000).is_err());
    }

    #[test]
    fn reset_gap_retries_early_without_losing_or_extending_the_baseline() {
        let mut cache = CodexQuota::default();
        let stale = br#"{"rate_limit":{"primary_window":{"limit_window_seconds":604800,"used_percent":95,"reset_at":1002}}}"#;
        let first = cache
            .refresh(NOW, || session(1), |_| parse_usage(stale, "test", NOW))
            .unwrap();
        let gap = cache
            .refresh(
                NOW + 2000,
                || session(1),
                |_| parse_usage(stale, "test", NOW + 2000),
            )
            .unwrap();
        assert_eq!(gap.epoch, first.epoch);
        assert_eq!(gap.valid_until_ms, first.valid_until_ms);
        assert!(gap.windows.is_empty());
        assert_eq!(cache.next_attempt, NOW + 12000);
        let next = cache
            .refresh(
                NOW + 12000,
                || session(1),
                |_| parse_usage(PLUS, "test", NOW + 12000),
            )
            .unwrap();
        assert_eq!(next.epoch, first.epoch);
        assert_eq!(next.windows[1].remaining, 97.);
    }

    #[test]
    fn login_failure_and_reader_replacement_break_reset_comparisons() {
        let mut cache = CodexQuota::default();
        let stamp = || session(1);
        let query = |_: &mut u64| parse_usage(PLUS, "test", NOW);
        let before = cache.refresh(NOW, stamp, query).unwrap();
        let invalidated = Cell::new(None);
        assert!(cache
            .refresh_notifying(
                NOW + REFRESH_MS,
                stamp,
                |_| Err(Failure::Login),
                |epoch| invalidated.set(Some(epoch)),
            )
            .is_none());
        assert_eq!(invalidated.get(), Some(before.epoch));
        let after = cache.refresh(NOW + 360_000, stamp, query).unwrap();
        let replacement = CodexQuota::default().refresh(NOW, stamp, query).unwrap();
        assert_ne!(before.epoch, after.epoch);
        assert_ne!(before.epoch, replacement.epoch);
        assert_ne!(after.epoch, replacement.epoch);
    }

    #[test]
    fn same_metadata_different_accounts_discard_the_previous_snapshot() {
        let mut cache = CodexQuota::default();
        let first = cache
            .refresh(NOW, || session(1), |_| parse_usage(PLUS, "test", NOW))
            .unwrap();
        let mut second = session(1).unwrap();
        second.account = Some(account_key("other"));
        let hidden = Cell::new(None);
        assert!(cache
            .refresh_notifying(NOW + 10000, || Some(second), |_| {
                assert_eq!(hidden.get(), Some(first.epoch));
                Err(Failure::Temporary)
            }, |epoch| hidden.set(Some(epoch)))
            .is_none());
        assert_ne!(first.epoch, cache.epoch);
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
    fn interrupted_refresh_keeps_only_verified_unexpired_windows_until_retry() {
        let stamp = || session(1);
        for body in [
            b"".as_slice(),
            br#"{"rate_limit":{"primary_window":"#,
            b"<html>Gateway unavailable</html>",
            br#"{"account_id":"test","rate_limit":null}"#,
            br#"{"account_id":"test","rate_limit":{}}"#,
        ] {
            let mut cache = CodexQuota::default();
            let first = cache.refresh(NOW, stamp, |_| parse_usage(PLUS, "test", NOW)).unwrap();
            let t = NOW + REFRESH_MS;
            let held = cache.refresh(t, stamp, |_| parse_usage(body, "test", t)).unwrap();
            assert!(held.cached);
            assert_eq!(held.windows, first.windows);
            assert_eq!(held.valid_until_ms, first.valid_until_ms);
            assert_eq!(cache.next_attempt, t + 10_000);
            let fresh = cache.refresh(t + 10_000, stamp, |_| parse_usage(PLUS, "test", t + 10_000)).unwrap();
            assert!(!fresh.cached);
            assert_eq!(fresh.epoch, first.epoch);
        }
    }

    #[test]
    fn one_timeout_preserves_the_bar_and_retry_replaces_the_snapshot() {
        let mut cache = CodexQuota::default();
        let stamp = || session(1);
        let first = cache
            .refresh(NOW, stamp, |_| parse_usage(PLUS, "test", NOW))
            .unwrap();
        let t = NOW + REFRESH_MS;
        let held = cache
            .refresh(t, stamp, |delay| {
                check_status(503, None, delay)?;
                unreachable!()
            })
            .unwrap();
        assert!(held.cached);
        assert_eq!(held.windows, first.windows);
        assert_eq!(held.valid_until_ms, first.valid_until_ms);
        let wire = serde_json::to_value(&held).unwrap();
        assert_eq!(wire["validUntilMs"], first.valid_until_ms);
        assert_eq!(wire["windows"][0]["resetsAt"], first.windows[0].resets_at);
        assert!(
            cache
                .refresh(t + 9999, stamp, |_| panic!("too early"))
                .unwrap()
                .cached
        );
        let fresh = cache
            .refresh(t + 10000, stamp, |_| parse_usage(PLUS, "test", t + 10000))
            .unwrap();
        assert!(!fresh.cached);
        assert_eq!(fresh.epoch, first.epoch);
        assert!(fresh.valid_until_ms > first.valid_until_ms);
        assert_eq!(cache.failure, None);
    }

    #[test]
    fn transient_failures_keep_same_login_until_reset_and_respect_retry_after() {
        for limited in [false, true] {
            let mut cache = CodexQuota::default();
            let stamp = || session(1);
            cache
                .refresh(NOW, stamp, |_| {
                    let mut sample = parse_usage(PLUS, "test", NOW)?;
                    sample.windows[0].resets_at = NOW / 1000 + 70;
                    Ok(sample)
                })
                .unwrap();
            let t = NOW + REFRESH_MS;
            let response = |delay: &mut u64| {
                if limited {
                    check_status(429, Some(&HeaderValue::from_static("420")), delay)?;
                }
                Err(Failure::Temporary)
            };
            assert!(cache.refresh(t, stamp, response).unwrap().cached);
            let partial = cache.refresh(t + 10000, stamp, response).unwrap();
            assert_eq!(partial.windows.len(), 1);
            assert_eq!(partial.windows[0].minutes, 10080);
            if limited {
                assert_eq!(cache.next_attempt, t + 420000);
            } else {
                assert_eq!(cache.next_attempt, t + 40000);
                cache.refresh(t + 40000, stamp, response).unwrap();
                assert_eq!(cache.next_attempt, t + 100000);
            }
            let held = cache
                .refresh(t + 60000, stamp, |_| panic!("backoff"))
                .unwrap();
            assert!(held.cached);
            assert_eq!(held.windows, partial.windows);
            let later = cache.refresh(t + 360000, stamp, |delay| {
                assert!(!limited, "Retry-After is still active");
                response(delay)
            }).unwrap();
            assert!(later.cached);
            assert_eq!(later.windows, partial.windows);
            assert_eq!(later.sampled_at_ms, NOW);
            assert!(later.valid_until_ms > t + 360000);
            assert!(cache.refresh(t + 360001, || session(2), response).is_none());
        }
        let mut cache = CodexQuota::default();
        cache
            .refresh(NOW, || session(1), |_| parse_usage(PLUS, "test", NOW))
            .unwrap();
        assert!(cache
            .refresh(NOW + 1000, || session(2), |_| Err(Failure::Temporary))
            .is_none());
    }

    #[test]
    fn rejects_redirects_and_backs_off_without_serving_old_values() {
        for (status, failure, retry) in [
            (302, Failure::Unavailable, 60_000),
            (401, Failure::Login, 300_000),
            (403, Failure::Login, 300_000),
            (400, Failure::Unavailable, 60_000),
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
