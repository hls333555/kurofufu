//! A public GitHub release page is independent of the REST API quota.
//! Keep the existing platform transports, asset selection and installers.
use super::{
    extract_sha256, find_latest_release, is_newer_version, GhAsset, GhRelease, REPO_RELEASES_PAGE,
};
use dom_query::Document;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const API: &str = "application/vnd.github+json";
const HTML: &str = "text/html";
const GITHUB: &str = "https://github.com";
const RELEASE_PATH: &str = "/hls333555/kurofufu/releases";
static API_RETRY: Mutex<Option<Instant>> = Mutex::new(None);

pub(super) fn latest(
    current: &str,
    fetch: impl Fn(&str, &str) -> Result<String, String>,
) -> Result<Option<GhRelease>, String> {
    resolve(current, fetch, &API_RETRY)
}

fn resolve(
    current: &str,
    fetch: impl Fn(&str, &str) -> Result<String, String>,
    retry: &Mutex<Option<Instant>>,
) -> Result<Option<GhRelease>, String> {
    // Don't hold a lock during network I/O. A throttled API gets a short
    // cooldown, but manual checks can still discover a new release.
    let cooling = retry
        .lock()
        .unwrap()
        .is_some_and(|until| until > Instant::now());
    let api_error = if cooling {
        "GitHub API 暂时限流".to_string()
    } else {
        match find_latest_release(|url| fetch(url, API)) {
            Ok(release) => return Ok(release),
            Err(error) => {
                if [403, 429].iter().any(|code| {
                    error.ends_with(&format!("HTTP {code}"))
                        || error.ends_with(&format!("requested URL returned error: {code}"))
                }) {
                    *retry.lock().unwrap() = Some(Instant::now() + Duration::from_secs(300));
                }
                error
            }
        }
    };
    page_release(current, |url| fetch(url, HTML))
        .map(Some)
        .map_err(|err| format!("GitHub 发布页检查失败：{err}（{api_error}）"))
}

fn repo_path(url: &str) -> Option<&str> {
    url.strip_prefix(GITHUB)
        .unwrap_or(url)
        .strip_prefix(RELEASE_PATH)
}

fn page_tag(html: &str) -> Option<String> {
    let doc = Document::from(html);
    let meta = doc.select("head > meta[property='og:url']");
    if meta.length() != 1 {
        return None;
    }
    let url = meta.attr("content")?;
    let tag = repo_path(&url)?.strip_prefix("/tag/")?;
    // The tag also forms part of the update's temporary file name.
    let version = tag.strip_prefix('v')?;
    if version.split('.').count() != 3
        || !version
            .split('.')
            .all(|part| part.bytes().all(|b| b.is_ascii_digit()) && part.parse::<u64>().is_ok())
    {
        return None;
    }
    Some(tag.to_owned())
}

fn page_assets(html: &str, tag: &str) -> Vec<GhAsset> {
    let prefix = format!("/download/{tag}/");
    let doc = Document::fragment(html);
    let mut assets = Vec::new();
    for row in doc.select("li").iter() {
        // Never pair a link with the checksum of an adjacent asset.
        let links = row.select("a[href]");
        let hashes = row.select("clipboard-copy[value^='sha256:']");
        if links.length() != 1 || hashes.length() != 1 {
            continue;
        }
        let Some(href) = links.attr("href") else {
            continue;
        };
        let Some(name) = repo_path(&href).and_then(|p| p.strip_prefix(&prefix)) else {
            continue;
        };
        if !name.starts_with("KuroFufu-")
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            continue;
        }
        let digest = hashes.attr("value").map(|v| v.to_string());
        if extract_sha256(&digest).is_none() {
            continue;
        }
        assets.push(GhAsset {
            name: name.to_owned(),
            browser_download_url: format!("{REPO_RELEASES_PAGE}{prefix}{name}"),
            digest,
            // GitHub rounds sizes in HTML. Only use exact byte counts from the API.
            size: None,
        });
    }
    assets
}

fn page_release(
    current: &str,
    fetch: impl Fn(&str) -> Result<String, String>,
) -> Result<GhRelease, String> {
    let html = fetch(&format!("{REPO_RELEASES_PAGE}/latest"))?;
    let tag = page_tag(&html).ok_or("未能确认最新正式版本")?;
    // If GitHub changes the asset markup, still offer the official tag page.
    let assets = if is_newer_version(&tag, current) {
        fetch(&format!("{REPO_RELEASES_PAGE}/expanded_assets/{tag}"))
            .map(|html| page_assets(&html, &tag))
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    Ok(GhRelease {
        html_url: Some(format!("{REPO_RELEASES_PAGE}/tag/{tag}")),
        tag_name: tag,
        body: None,
        assets,
    })
}

#[cfg(test)]
mod tests {
    use super::super::{select_asset, REPO_API_LATEST};
    use super::*;
    use std::cell::Cell;

    fn page(url: &str) -> String {
        format!(r#"<html><head><meta content="{url}" property="og:url"></head></html>"#)
    }

    fn row(name: &str) -> String {
        format!(
            r#"<li><a href="{RELEASE_PATH}/download/v2.0.0/{name}">package</a>
            <clipboard-copy value="sha256:{}"></clipboard-copy><span>5.12 MB</span></li>"#,
            "a".repeat(64)
        )
    }

    #[test]
    fn working_api_and_empty_repository_do_not_fetch_html() {
        let retry = Mutex::new(None);
        let release = resolve(
            "1.0.0",
            |url, accept| {
                assert_eq!((url, accept), (REPO_API_LATEST, API));
                Ok(r#"{"tag_name":"v2.0.0"}"#.into())
            },
            &retry,
        )
        .unwrap()
        .unwrap();
        assert_eq!(release.tag_name, "v2.0.0");
        assert!(resolve(
            "1.0.0",
            |url, accept| {
                assert_eq!(accept, API);
                if url == REPO_API_LATEST {
                    Err("HTTP 404".into())
                } else {
                    Ok("[]".into())
                }
            },
            &retry
        )
        .unwrap()
        .is_none());
    }

    #[test]
    fn rate_limited_checks_use_release_page_then_retry_api_after_cooldown() {
        for error in [
            "服务器返回 HTTP 403",
            "curl: (22) The requested URL returned error: 429",
        ] {
            let retry = Mutex::new(None);
            let api_calls = Cell::new(0);
            let fetch = |url: &str, accept: &str| {
                if accept == API {
                    api_calls.set(api_calls.get() + 1);
                    return Err(error.to_owned());
                }
                assert_eq!(accept, HTML);
                if url == format!("{REPO_RELEASES_PAGE}/latest") {
                    return Ok(page(&format!("{RELEASE_PATH}/tag/v2.0.0")));
                }
                assert_eq!(url, format!("{REPO_RELEASES_PAGE}/expanded_assets/v2.0.0"));
                Ok([
                    "2.0.0-x64-setup.exe",
                    "v2.0.0-macos-arm64.dmg",
                    "v2.0.0-macos-arm64.app.tar.gz",
                    "v2.0.0-linux-amd64.deb",
                    "v2.0.0-linux-arm64.deb",
                    "v2.0.0-win7.zip",
                ]
                .iter()
                .map(|suffix| row(&format!("KuroFufu-{suffix}")))
                .collect())
            };
            for _ in 0..2 {
                let release = resolve("1.7.0", fetch, &retry).unwrap().unwrap();
                for (platform, suffix) in [
                    ("windows-nsis", "x64-setup.exe"),
                    ("windows-portable", "x64-setup.exe"),
                    ("windows-win7", "win7.zip"),
                    ("macos-app", "arm64.app.tar.gz"),
                    ("linux-deb-amd64", "amd64.deb"),
                    ("linux-deb-arm64", "arm64.deb"),
                ] {
                    let asset = select_asset(&release.assets, platform).unwrap();
                    assert!(asset.name.ends_with(suffix));
                    assert_eq!(
                        asset.browser_download_url,
                        format!("{REPO_RELEASES_PAGE}/download/v2.0.0/{}", asset.name)
                    );
                    assert!(asset.size.is_none());
                    assert_eq!(extract_sha256(&asset.digest), Some("a".repeat(64)));
                }
            }
            assert_eq!(api_calls.get(), 1);
            *retry.lock().unwrap() = Some(Instant::now());
            resolve("1.7.0", fetch, &retry).unwrap();
            assert_eq!(api_calls.get(), 2);
        }
    }

    #[test]
    fn malformed_api_and_timeout_can_recover_without_an_asset_request() {
        for response in [Ok("<html>".to_string()), Err("timeout".to_string())] {
            let result = resolve(
                "2.0.0",
                |url, accept| {
                    if accept == API {
                        return response.clone();
                    }
                    assert_eq!(url, format!("{REPO_RELEASES_PAGE}/latest"));
                    Ok(page(&format!("{REPO_RELEASES_PAGE}/tag/v2.0.0")))
                },
                &Mutex::new(None),
            )
            .unwrap()
            .unwrap();
            assert_eq!(result.tag_name, "v2.0.0");
            assert!(result.assets.is_empty());
        }
    }

    #[test]
    fn invalid_tags_and_unrelated_downloads_cannot_be_used() {
        for url in [
            "https://example.org/hls333555/kurofufu/releases/tag/v2.0.0",
            "/other/repo/releases/tag/v2.0.0",
            "/hls333555/kurofufu/releases/tag/v1.2.3-rc",
            "/hls333555/kurofufu/releases/tag/v2.0.0/../file",
            "/login",
        ] {
            assert!(page_tag(&page(url)).is_none());
        }
        let valid = row("KuroFufu-v2.0.0-linux-amd64.deb");
        for bad in [
            valid.replace("/download/v2.", "/download/v3."),
            valid.replace(
                RELEASE_PATH,
                "https://example.org/hls333555/kurofufu/releases",
            ),
            valid.replace("KuroFufu-", "KuroFufu-../"),
            valid.replace("</a>", "</a></li><li>"),
            valid.replace(&"a".repeat(64), "missing"),
        ] {
            assert!(page_assets(&bad, "v2.0.0").is_empty());
        }
        assert!(resolve("1.0.0", |_, _| Err("offline".into()), &Mutex::new(None)).is_err());
    }

    #[test]
    fn missing_asset_markup_keeps_the_official_release_link() {
        for response in [Ok("page changed".to_string()), Err("timeout".to_string())] {
            let rel = page_release("1.0.0", |url| {
                if url.ends_with("/latest") {
                    Ok(page(&format!("{RELEASE_PATH}/tag/v2.0.0")))
                } else {
                    response.clone()
                }
            })
            .unwrap();
            assert_eq!(
                rel.html_url,
                Some(format!("{REPO_RELEASES_PAGE}/tag/v2.0.0"))
            );
            assert!(rel.assets.is_empty());
        }
    }

    #[test]
    #[ignore = "reads the public GitHub release and its asset metadata"]
    fn live_web_fallback() {
        let rel = resolve(
            "0.0.0",
            |url, accept| {
                if accept == API {
                    return Err("HTTP 403".into());
                }
                super::super::fetch_release_text(url, accept)
            },
            &Mutex::new(None),
        )
        .unwrap()
        .unwrap();
        for kind in [
            "windows-nsis",
            "macos-app",
            "linux-deb-amd64",
            "linux-deb-arm64",
        ] {
            let asset = select_asset(&rel.assets, kind).expect("verified platform asset");
            println!(
                "{} {} {}",
                rel.tag_name,
                asset.name,
                extract_sha256(&asset.digest).unwrap()
            );
        }
    }
}
