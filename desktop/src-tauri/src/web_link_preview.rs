//! Public webpage headings and images for both Markdown hosts.
use crate::public_web_net::{needs_public_dns, public, public_dns};
use base64::Engine;
use dom_query::Document;
use reqwest::{header, Response, Url};
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;
use tokio::{sync::Semaphore, time::timeout};

const HTML_LIMIT: usize = 256 * 1024;
const COVER_LIMIT: usize = 2 * 1024 * 1024;
const ICON_LIMIT: usize = 128 * 1024;
static REQUESTS: Semaphore = Semaphore::const_new(4);

#[derive(Debug, serde::Serialize)]
pub struct WebLinkPreview {
    title: Option<String>,
    image: Option<String>,
    icon: Option<String>,
}

pub fn browser_url(raw: &str) -> Result<Url, String> {
    if raw.len() > 8192 || raw.trim() != raw || raw.chars().any(char::is_control) {
        return Err("网址格式无效。".into());
    }
    let url = Url::parse(raw).map_err(|_| "网址格式无效。")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("仅支持不含登录信息的 HTTP 或 HTTPS 网址。".into());
    }
    Ok(url)
}

fn public_target(raw: &str) -> Result<Url, String> {
    let mut url = browser_url(raw)?;
    let host = url.host_str().unwrap();
    let public_host = match host.trim_matches(['[', ']']).parse::<IpAddr>() {
        Ok(ip) => public(ip),
        Err(_) => {
            host.contains('.')
                && !host.ends_with('.')
                && ![".local", ".localhost", ".internal", ".home.arpa", ".onion"]
                    .iter()
                    .any(|s| host.ends_with(s))
        }
    };
    if !public_host || url.port().is_some() {
        return Err("仅预览使用标准端口的公开网页。".into());
    }
    url.set_fragment(None);
    Ok(url)
}

async fn request(mut url: Url, accept: &'static str) -> Result<Response, String> {
    for _ in 0..=3 {
        let host = url.host_str().ok_or("网址缺少主机。")?;
        let port = url.port_or_known_default().ok_or("网址端口无效。")?;
        let mut addresses: Vec<SocketAddr> = match host.trim_matches(['[', ']']).parse::<IpAddr>() {
            Ok(ip) => vec![(ip, port).into()],
            Err(_) => tokio::net::lookup_host((host, port))
                .await
                .map_err(|_| "无法解析网页地址。")?
                .take(33)
                .collect(),
        };
        if needs_public_dns(&addresses)? {
            addresses = public_dns(host).await?;
            for address in &mut addresses {
                address.set_port(port);
            }
        }
        // Pin every hop, including images. Proxy DNS resolution would lose that guarantee.
        let client = reqwest::Client::builder()
            .no_proxy()
            .resolve_to_addrs(host, &addresses)
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .referer(false)
            .timeout(Duration::from_secs(6))
            .build()
            .map_err(|_| "无法准备网页预览。")?;
        let response = client
            .get(url.clone())
            .header(header::ACCEPT, accept)
            .header(header::USER_AGENT, "Axis-Link-Preview/1.0")
            .send()
            .await
            .map_err(|_| "无法连接网页。")?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("网页跳转缺少目标。")?;
            url = public_target(
                url.join(location)
                    .map_err(|_| "网页跳转地址无效。")?
                    .as_str(),
            )?;
            continue;
        }
        return response
            .error_for_status()
            .map_err(|_| "网页暂时不可用。".into());
    }
    Err("网页跳转次数过多。".into())
}

fn metadata(page: &Url, html: &str) -> (Option<String>, Option<Url>, Option<Url>) {
    let doc = Document::from(html);
    let head = doc.select_single("head");
    let base = head
        .select_single("base[href]")
        .attr("href")
        .and_then(|s| page.join(s.trim()).ok())
        .unwrap_or_else(|| page.clone());
    let meta = |key: &str| {
        head.select_single(&format!("meta[property='{key}' i],meta[name='{key}' i]"))
            .attr("content")
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
    };
    let asset = |s: &str| {
        base.join(s.trim())
            .ok()
            .and_then(|u| public_target(u.as_str()).ok())
    };
    let title = meta("og:title")
        .or_else(|| meta("twitter:title"))
        .unwrap_or_else(|| head.select_single("title").text().to_string());
    let title = title
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(300)
        .collect::<String>();
    let image = [
        "og:image:secure_url",
        "og:image",
        "og:image:url",
        "twitter:image",
        "twitter:image:src",
    ]
    .iter()
    .find_map(|key| meta(key).and_then(|v| asset(&v)));
    let icon = head
        .select("link[rel][href]")
        .iter()
        .find_map(|link| {
            let rel = link.attr("rel")?;
            if !rel.split_ascii_whitespace().any(|s| {
                s.eq_ignore_ascii_case("icon") || s.eq_ignore_ascii_case("apple-touch-icon")
            }) {
                return None;
            }
            let href = asset(&link.attr("href")?)?;
            if href.path().to_ascii_lowercase().ends_with(".svg")
                || link
                    .attr("type")
                    .is_some_and(|v| v.eq_ignore_ascii_case("image/svg+xml"))
            {
                return None;
            }
            Some(href)
        })
        .or_else(|| page.join("/favicon.ico").ok());
    ((!title.is_empty()).then_some(title), image, icon)
}

async fn page_metadata(url: Url) -> Result<(Option<String>, Option<Url>, Option<Url>), String> {
    let mut response = request(url, "text/html, application/xhtml+xml").await?;
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mut parts = content_type.split(';').map(str::trim);
    if !matches!(parts.next(), Some("text/html" | "application/xhtml+xml")) {
        return Err("链接目标不是网页。".into());
    }
    let charset = parts
        .find_map(|s| s.strip_prefix("charset="))
        .and_then(|s| encoding_rs::Encoding::for_label(s.trim_matches(['"', '\'']).as_bytes()))
        .unwrap_or(encoding_rs::UTF_8);
    // Only the start of the HTML is needed, even for a multi-megabyte article.
    let mut prefix = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "网页读取中断。")? {
        let count = (HTML_LIMIT - prefix.len()).min(chunk.len());
        prefix.extend_from_slice(&chunk[..count]);
        if prefix.len() == HTML_LIMIT {
            break;
        }
    }
    let (html, _, _) = charset.decode(&prefix);
    Ok(metadata(response.url(), &html))
}

fn raster_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.get(12..16) == Some(b"IHDR") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a") {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if bytes.starts_with(&[0, 0, 1, 0]) && bytes.len() >= 22 {
        Some("image/x-icon")
    } else {
        None
    }
}

async fn image_data(target: Option<Url>, limit: usize) -> Option<String> {
    let url = target?;
    timeout(Duration::from_secs(8), async {
        let response = request(
            url,
            "image/png,image/jpeg,image/webp,image/gif,image/x-icon",
        )
        .await
        .ok()?;
        let bytes = crate::http_body::bytes(response, limit).await.ok()?;
        let mime = raster_mime(&bytes)?;
        Some(format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub async fn axis_web_link_preview(url: String) -> Result<WebLinkPreview, String> {
    let target = public_target(&url)?;
    let _permit = REQUESTS.acquire().await.map_err(|_| "网页预览已停止。")?;
    let (title, image, icon) = timeout(Duration::from_secs(10), page_metadata(target))
        .await
        .map_err(|_| "网页预览超时。")??;
    let (image, icon) = tokio::join!(image_data(image, COVER_LIMIT), image_data(icon, ICON_LIMIT));
    Ok(WebLinkPreview { title, image, icon })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn previews_only_request_public_web_destinations() {
        for raw in [
            "file:///C:/note.md",
            "ftp://example.org/file",
            "https://user:pwd@example.org/",
            "http://127.0.0.1/",
            "http://[::1]/",
            "https://localhost/",
            "https://printer.local/",
            "http://metadata.google.internal/",
            "http://192.168.0.12/",
            "http://192.0.2.1/",
            "http://198.18.0.4/",
            "https://example.org:1234/",
        ] {
            assert!(public_target(raw).is_err(), "{raw}");
        }
        assert_eq!(
            public_target("http://example.org/a?b=1#heading")
                .unwrap()
                .as_str(),
            "http://example.org/a?b=1"
        );
        assert_eq!(
            browser_url("https://example.org/a#heading")
                .unwrap()
                .fragment(),
            Some("heading")
        );
    }

    #[test]
    fn html_head_captures_real_metadata_without_executing_page_content() {
        let url = public_target("https://docs.example.org/article/1").unwrap();
        let html = r#"<head><base href="../assets/"><title>Fallback title</title>
            <!-- <meta property="og:title" content="comment"> -->
            <script>const html = '<meta property="og:title" content="script">'</script>
            <meta content="A &amp; B" PROPERTY="OG:TITLE">
            <meta property="og:image" content="https://127.0.0.1/art.png">
            <meta name="twitter:image" content="cover.png">
            <link rel="icon" href="vector.svg"><link rel="icon" href="icon.png">
            </head><body><meta name="twitter:title" content="wrong"></body>"#;
        let (title, image, icon) = metadata(&url, html);
        assert_eq!(title.as_deref(), Some("A & B"));
        assert_eq!(
            image.unwrap().as_str(),
            "https://docs.example.org/assets/cover.png"
        );
        assert_eq!(
            icon.unwrap().as_str(),
            "https://docs.example.org/assets/icon.png"
        );
        let (title, image, icon) = metadata(&url, "<title>  A\n b  </title>");
        assert_eq!(title.as_deref(), Some("A b"));
        assert!(image.is_none());
        assert_eq!(
            icon.unwrap().as_str(),
            "https://docs.example.org/favicon.ico"
        );
        assert_eq!(raster_mime(b"<svg xmlns='x'/>"), None);
        assert_eq!(raster_mime(b"<html>"), None);
    }

    #[tokio::test]
    #[ignore = "explicit live link-card check; the remote site's assets can change"]
    async fn actual_public_link_card() {
        let url = std::env::var("AXIS_WEB_PREVIEW_TEST_URL").unwrap();
        let preview = axis_web_link_preview(url).await.unwrap();
        let title = preview.title.as_deref().unwrap();
        let image = preview.image.as_deref().unwrap();
        let icon = preview.icon.as_deref().unwrap();
        println!(
            "{title} | {} cover characters | {} icon characters",
            image.len(),
            icon.len()
        );
        assert!(
            !title.is_empty()
                && image.starts_with("data:image/")
                && icon.starts_with("data:image/")
        );
    }
}
