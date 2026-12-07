//! Public destination validation shared by link cards and explicit website reads.
use serde_json::Value;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

pub(crate) fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, c, _] = v.octets();
            !matches!(a, 0 | 10 | 127 | 224..=255)
                && !(a == 100 && (64..=127).contains(&b))
                && !(a == 169 && b == 254)
                && !(a == 172 && (16..=31).contains(&b))
                && !(a == 192 && (b == 168 || b == 0 || (b == 88 && c == 99)))
                && !(a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
                && !(a == 203 && b == 0 && c == 113)
        }
        IpAddr::V6(v) => {
            let s = v.segments();
            (s[0] & 0xe000) == 0x2000
                && s[0] != 0x2002
                && !(s[0] == 0x2001 && (s[1] < 0x200 || s[1] == 0xdb8))
                && !(s[0] == 0x3fff && s[1] < 0x1000)
        }
    }
}

pub(crate) fn needs_public_dns(addresses: &[SocketAddr]) -> Result<bool, String> {
    if addresses.is_empty() || addresses.len() > 32 {
        return Err("公共链接域名解析结果为空或过多".into());
    }
    let mut fake = false;
    for address in addresses {
        if matches!(address.ip(), IpAddr::V4(v) if v.octets()[0] == 198 && (18..=19).contains(&v.octets()[1]))
        {
            fake = true;
        } else if !public(address.ip()) {
            return Err("该域名包含非公开地址，未连接".into());
        }
    }
    Ok(fake)
}

pub(crate) fn public_dns_answer(host: &str, answer: &Value) -> Result<Vec<SocketAddr>, String> {
    let questions = answer["Question"]
        .as_array()
        .ok_or("公网解析缺少问题身份")?;
    if answer["Status"] != 0
        || answer["TC"] != false
        || questions.len() != 1
        || questions[0]["type"] != 1
        || !questions[0]["name"]
            .as_str()
            .is_some_and(|n| n.trim_end_matches('.').eq_ignore_ascii_case(host))
    {
        return Err("公网解析未返回完整且匹配的结果".into());
    }
    let records = answer["Answer"].as_array().ok_or("公网解析没有地址")?;
    if records.len() > 64 {
        return Err("公网解析记录过多".into());
    }
    let mut addresses = Vec::new();
    for record in records.iter().filter(|r| r["type"] == 1) {
        let ip: std::net::Ipv4Addr = record["data"]
            .as_str()
            .ok_or("公网地址缺失")?
            .parse()
            .map_err(|_| "公网地址无效")?;
        if !public(IpAddr::V4(ip)) {
            return Err("公网解析包含非公开地址，未连接".into());
        }
        let address = SocketAddr::new(IpAddr::V4(ip), 443);
        if !addresses.contains(&address) {
            addresses.push(address);
        }
    }
    if addresses.is_empty() || addresses.len() > 32 {
        return Err("公网解析地址为空或过多".into());
    }
    Ok(addresses)
}

pub(crate) async fn public_dns(host: &str) -> Result<Vec<SocketAddr>, String> {
    // Only the fixed resolver uses existing proxy settings; page connections remain IP-pinned.
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "公网解析器不可用")?;
    let response = client
        .get("https://cloudflare-dns.com/dns-query")
        .query(&[("name", host), ("type", "A")])
        .header("Accept", "application/dns-json")
        .send()
        .await
        .map_err(|_| "检测到 Fake-IP，但加密公网解析失败；请检查现有代理连接")?;
    if !response.status().is_success() {
        return Err("加密公网解析服务不可用".into());
    }
    let bytes = crate::http_body::bytes(response, 64 * 1024).await?;
    let answer: Value = serde_json::from_slice(&bytes).map_err(|_| "公网解析响应无效")?;
    // shortcut: Fake-IP recovery uses public IPv4 records; IPv6-only recovery needs separate qualification.
    public_dns_answer(host, &answer)
}
