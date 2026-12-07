use super::{load_manifest, ExportManifest};
#[path = "craft_share_markup.rs"]
mod markup;
use crate::craft_backup::reject_links;
use base64::{engine::general_purpose::STANDARD, Engine};
use pulldown_cmark::{html, Event, LinkType, Parser, Tag, TagEnd};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    io::{Cursor, Write},
    path::{Path, PathBuf},
};

const REBUILD_READING_COPY: &str = "在「备份与恢复」选择原备份，使用「生成 Obsidian 库（另存为）」；有缺项的备份可用「生成阅读副本（有缺项）」。再选择新目录并核对该页。";

fn local_dir(raw: &str) -> Result<PathBuf, String> {
    #[cfg(windows)]
    let raw = {
        let drive_path = raw.strip_prefix(r"\\?\").unwrap_or(raw);
        let bytes = drive_path.as_bytes();
        if bytes.len() < 3
            || !bytes[0].is_ascii_alphabetic()
            || bytes[1] != b':'
            || !matches!(bytes[2], b'/' | b'\\')
        {
            return Err("请选择本机盘符下的目录".into());
        }
        drive_path
    };
    let path = Path::new(raw);
    if !path.is_absolute()
        || path
            .components()
            .any(|c| c == std::path::Component::ParentDir)
    {
        return Err("请选择本机绝对目录".into());
    }
    reject_links(path)?;
    if !path.is_dir() {
        return Err("目录不存在".into());
    }
    fs::canonicalize(path).map_err(|e| e.to_string())
}

fn valid_part(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('.')
        && !s.ends_with([' ', '.'])
        && !s.contains(['\\', ':', '%', '?', '#', '<', '>', '|', '*', '"', '~'])
        && !s.chars().any(char::is_control)
        && super::sanitize_component(s, "") == s
        && ![
            "trash",
            "recycle bin",
            "回收站",
            "已删除",
            "废纸篓",
            "craft 原始资料",
            "内部归档",
            "$recycle.bin",
        ]
        .iter()
        .any(|p| s.eq_ignore_ascii_case(p))
}

fn eligible(path: &str) -> bool {
    path.ends_with(".md")
        && path.split('/').all(valid_part)
        && !path
            .split('/')
            .next()
            .is_some_and(|p| p.eq_ignore_ascii_case("attachments"))
}

fn vault(raw: &str) -> Result<(PathBuf, ExportManifest), String> {
    let root = local_dir(raw)?;
    let manifest = load_manifest(&root)?;
    if manifest.source_library_id.trim().is_empty() || manifest.version < 8 {
        return Err("请选择已更新到 v8 的阅读库。旧版清单不能确认所有回收站页面均已排除。".into());
    }
    Ok((root, manifest))
}

#[tauri::command]
pub(crate) async fn craft_share_pages(root: String) -> Result<Vec<String>, String> {
    let (_, m) = vault(&root)?;
    Ok(m.documents
        .values()
        .filter(|d| eligible(&d.path))
        .map(|d| d.path.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect())
}

#[derive(Serialize)]
pub(crate) struct Preview {
    html: String,
    attachments: BTreeSet<String>,
    omitted: BTreeSet<String>,
    external: usize,
    excluded: usize,
    title_only: Vec<String>,
    repeated_title: Vec<String>,
    digest: String,
}

fn resolve(page: &str, raw: &str) -> Result<String, String> {
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .map_err(|_| "无效链接编码")?;
    if decoded.starts_with('/') || decoded.contains(['\\', '%', '?', ':']) {
        return Err("链接路径不明确".into());
    }
    let mut parts: Vec<_> = page.split('/').collect();
    parts.pop();
    let mut traversed_folder = false;
    for part in decoded.split('/') {
        match part {
            "." => (),
            ".." => {
                if traversed_folder {
                    return Err("链接包含不明确的折返路径".into());
                }
                parts.pop().ok_or("链接越出阅读库")?;
            }
            _ if valid_part(part) => {
                traversed_folder = true;
                parts.push(part);
            }
            _ => return Err("链接指向受限或不明确的路径".into()),
        }
    }
    Ok(parts.join("/"))
}

fn read_entry(root: &Path, rel: &str, hash: &str, limit: u64) -> Result<Vec<u8>, String> {
    let path = root.join(rel);
    reject_links(&path)?;
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > limit {
        return Err("文件过大或不是普通文件".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if format!("{:x}", Sha256::digest(&bytes)) != hash {
        return Err("文件与导出清单不一致，请重新核对阅读库".into());
    }
    Ok(bytes)
}

// Decode a single raster frame and encode only its pixels, without EXIF, text or trailing data.
fn clean_png(bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    if reader.info().animation_control.is_some() {
        return Err("请使用静态 PNG".into());
    }
    let mut pixels = vec![
        0;
        reader
            .output_buffer_size()
            .filter(|n| *n <= 32 * 1024 * 1024)
            .ok_or("图片过大")?
    ];
    let frame = reader.next_frame(&mut pixels).map_err(|e| e.to_string())?;
    let mut output = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut output, frame.width, frame.height);
        encoder.set_color(frame.color_type);
        encoder.set_depth(frame.bit_depth);
        encoder
            .write_header()
            .map_err(|e| e.to_string())?
            .write_image_data(&pixels[..frame.buffer_size()])
            .map_err(|e| e.to_string())?;
    }
    Ok(output)
}

fn body(src: &str) -> Result<&str, String> {
    let src = src.strip_prefix('\u{feff}').unwrap_or(src);
    let mut lines = src.split_inclusive('\n');
    if lines.next().map(str::trim_end) != Some("---") {
        return Err("无法确认导出页属性边界".into());
    }
    let mut offset = src.find('\n').ok_or("属性区不完整")? + 1;
    for line in lines {
        offset += line.len();
        if line.trim_end() == "---" {
            let body = &src[offset..];
            if matches!(body.trim_start().lines().next(), Some("---" | "+++")) {
                return Err("正文起始处可能存在第二组属性，请核对".into());
            }
            return Ok(body);
        }
    }
    Err("属性区未结束".into())
}

fn build(raw: &str, pages: &[String], allowed: &BTreeSet<String>) -> Result<Preview, String> {
    let (root, m) = vault(raw)?;
    if pages.is_empty()
        || pages.len() > 100
        || pages.iter().collect::<BTreeSet<_>>().len() != pages.len()
    {
        return Err("请选择 1 至 100 个不同页面".into());
    }
    let sensitive = regex::Regex::new(concat!(
        r"(?ix)(?:[a-z][a-z0-9+.-]*://|(?:file|craftdocs|obsidian):|[a-z]:[/\\]|\\[\w.]|",
        r"(?:^|[^\w/])(?:[/~][^\s/]+/|\.\./)|(?:^|\s)/(?:etc|tmp|home|users|mnt|var|volumes)\b|",
        r"[^\s@]+@[^\s@]+\.[a-z]+|(?:bearer|basic)\s+[a-z0-9+/=._-]{8,}|",
        r"(?:token|sig|signature|credential|password|passwd|api[_-]?key|secret|authorization|",
        r"x-amz-[\w-]+|x-oss-[\w-]+|craft_space|library[_-]?id|document[_-]?id)\s*[:=]|%[0-9a-f]{2}|",
        r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|\[\[|\]\(|\^\w{5,})"
    ))
    .unwrap();
    // HTML parsers normalize line endings before checking an inline style's CSP hash.
    let css = include_str!("craft_share.css").replace("\r\n", "\n");
    let style_hash = STANDARD.encode(Sha256::digest(css.as_bytes()));
    let mut out = Preview {
        html: format!(
            r#"<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'sha256-{style_hash}'"><title>分享文档</title><style>{css}</style></head><body><main>"#,
        ),
        attachments: BTreeSet::new(),
        omitted: BTreeSet::new(),
        external: 0,
        excluded: 0,
        title_only: Vec::new(),
        repeated_title: Vec::new(),
        digest: String::new(),
    };
    for (index, page) in pages.iter().enumerate() {
        let (identity, entry) = m
            .documents
            .iter()
            .find(|(_, d)| d.path == *page && eligible(page))
            .ok_or("页面不属于可分享清单")?;
        let bytes = read_entry(&root, page, &entry.exported_hash, 2_000_000)?;
        let source = body(std::str::from_utf8(&bytes).map_err(|_| "页面编码不支持")?)?;
        let title = Path::new(page).file_stem().unwrap().to_string_lossy();
        let (source, title_shell) =
            markup::page_body(source, identity, entry.raw_document_id.as_deref(), &title);
        let normalized = markup::normalize(&source, page)
            .map_err(|reason| format!("{page}：{reason}。{REBUILD_READING_COPY}"))?;
        let source = if title_shell && normalized.trim() == title {
            ""
        } else {
            &normalized
        };
        let repeats_title = markup::repeats_title(source, &title);
        if title_shell || source.trim().is_empty() {
            out.title_only.push(page.clone());
        } else if repeats_title {
            out.repeated_title.push(page.clone());
        }
        let mut visible = format!("{title}\n");
        out.html.push_str(&format!("<article id=p{index}>"));
        let has_heading = source
            .trim_start()
            .lines()
            .next()
            .and_then(|line| line.strip_prefix("# "))
            .is_some_and(|heading| markup::repeats_title(heading, &title));
        if !repeats_title && !has_heading {
            out.html.push_str("<h1>");
            html::push_html(
                &mut out.html,
                std::iter::once(Event::Text(title.as_ref().into())),
            );
            out.html.push_str("</h1>");
        }
        let mut events = Vec::new();
        let mut image_bytes = 0;
        let mut label = None;
        let mut unresolved_reference = false;
        let check_reference = |link: pulldown_cmark::BrokenLink<'_>| {
            if link.link_type != LinkType::Shortcut || source[..link.span.start].ends_with('!') {
                unresolved_reference = true;
            }
            None
        };
        for event in
            Parser::new_with_broken_link_callback(source, markup::OPTIONS, Some(check_reference))
        {
            match event {
                Event::Start(Tag::Link { .. } | Tag::Image { .. }) if label.is_some() => {
                    return Err(format!("{page} 含嵌套链接或图片，请核对引用范围"))
                }
                Event::End(TagEnd::Link | TagEnd::Image) => {
                    label = None;
                }
                _ if label == Some(false) => (),
                Event::Start(
                    Tag::Link {
                        dest_url,
                        link_type,
                        ..
                    }
                    | Tag::Image {
                        dest_url,
                        link_type,
                        ..
                    },
                ) => {
                    label = Some(!matches!(
                        link_type,
                        LinkType::Autolink
                            | LinkType::Email
                            | LinkType::WikiLink { has_pothole: false }
                    ));
                    let target = dest_url.split('#').next().unwrap_or("");
                    let replacement = if target.to_ascii_lowercase().starts_with("https://")
                        || target.to_ascii_lowercase().starts_with("http://")
                    {
                        out.external += 1;
                        "〔外部链接已移除〕".into()
                    } else {
                        let rel = if target.is_empty() {
                            page.clone()
                        } else {
                            resolve(page, target).map_err(|reason| {
                                let scheme =
                                    target.split_once(':').map(|(s, _)| s.to_ascii_lowercase());
                                let detail = match scheme.as_deref() {
                                    Some("block" | "craftdocs" | "obsidian") => {
                                        "私有笔记引用缺少可核对的本地目标"
                                    }
                                    Some("javascript" | "data") => "引用包含主动内容",
                                    Some("mailto") => "引用包含邮件地址",
                                    Some(s)
                                        if s.len() == 1
                                            && s.as_bytes()[0].is_ascii_alphabetic() =>
                                    {
                                        "引用包含本机盘符路径"
                                    }
                                    _ => reason.as_str(),
                                };
                                format!("{page}：{detail}")
                            })?
                        };
                        if let Some(n) = pages
                            .iter()
                            .position(|p| p == &rel || p == &format!("{rel}.md"))
                        {
                            format!("<a href=\"#p{n}\">查看所选页面 {}</a>", n + 1)
                        } else if let Some(a) = m.attachments.values().find(|a| a.path == rel) {
                            if !rel.starts_with("attachments/")
                                || !rel.to_lowercase().ends_with(".png")
                            {
                                out.omitted.insert(rel);
                                "〔该附件已省略〕".into()
                            } else if allowed.contains(&rel) {
                                out.attachments.insert(rel.clone());
                                let image = clean_png(read_entry(
                                    &root,
                                    &rel,
                                    &a.exported_hash,
                                    8_000_000,
                                )?)?;
                                format!(
                                    "<img alt=\"分享图片\" src=\"data:image/png;base64,{}\">",
                                    STANDARD.encode(image)
                                )
                            } else {
                                out.attachments.insert(rel);
                                "〔图片未加入〕".into()
                            }
                        } else if m
                            .documents
                            .values()
                            .any(|d| d.path == rel || d.path == format!("{rel}.md"))
                        {
                            out.excluded += 1;
                            "〔未选页面〕".into()
                        } else {
                            return Err(format!("{page} 含无法确认归属的本地引用"));
                        }
                    };
                    image_bytes += replacement.len();
                    if out.html.len() + image_bytes > 64_000_000 {
                        return Err("分享包过大".into());
                    }
                    events.push(Event::InlineHtml(replacement.into()));
                }
                Event::InlineHtml(ref tag)
                    if matches!(tag.as_ref(), "<br>" | "<br/>" | "<br />") =>
                {
                    visible.push('\n');
                    events.push(Event::HardBreak);
                }
                Event::Html(_) | Event::InlineHtml(_) => {
                    return Err(format!(
                        "{page} 含无法确认来源或范围的标记。{REBUILD_READING_COPY}"
                    ))
                }
                Event::Text(ref t) | Event::Code(ref t) => {
                    visible.push_str(t);
                    events.push(event);
                }
                Event::Start(Tag::CodeBlock(_)) => events.push(Event::Start(Tag::CodeBlock(
                    pulldown_cmark::CodeBlockKind::Indented,
                ))),
                Event::SoftBreak | Event::HardBreak => {
                    visible.push('\n');
                    events.push(event);
                }
                other => events.push(other),
            }
        }
        if unresolved_reference {
            return Err(format!("{page} 含未定义的引用式链接"));
        }
        let visible = percent_encoding::percent_decode_str(&visible).decode_utf8_lossy();
        if sensitive.is_match(&visible)
            || m.documents
                .keys()
                .chain(m.attachments.keys())
                .chain(
                    m.documents
                        .values()
                        .filter_map(|d| d.raw_document_id.as_ref()),
                )
                .chain(std::iter::once(&m.source_library_id))
                .any(|id| !id.is_empty() && visible.contains(id))
        {
            return Err(format!(
                "{page} 的可见文字包含疑似路径、凭据或来源标识，请核对正文。"
            ));
        }
        html::push_html(&mut out.html, events.into_iter());
        if out.html.len() > 64_000_000 {
            return Err("分享包过大".into());
        }
        out.html.push_str("</article>");
    }
    if !allowed.is_subset(&out.attachments) {
        return Err("附件选择已过期".into());
    }
    out.html.push_str("</main></body></html>");
    out.digest = format!("{:x}", Sha256::digest(out.html.as_bytes()));
    Ok(out)
}

#[tauri::command]
pub(crate) async fn craft_share_preview(
    root: String,
    pages: Vec<String>,
    allowed: BTreeSet<String>,
) -> Result<Preview, String> {
    build(&root, &pages, &allowed)
}

#[tauri::command]
pub(crate) async fn craft_share_save(
    root: String,
    pages: Vec<String>,
    allowed: BTreeSet<String>,
    digest: String,
    directory: String,
) -> Result<String, String> {
    save(&root, &pages, &allowed, &digest, &directory)
}

fn save(
    root: &str,
    pages: &[String],
    allowed: &BTreeSet<String>,
    digest: &str,
    directory: &str,
) -> Result<String, String> {
    let dir = local_dir(directory)?;
    if dir.starts_with(local_dir(root)?) {
        return Err("请选择阅读库以外的目录".into());
    }
    let verified = build(root, pages, allowed)?;
    if verified.digest != digest {
        return Err("预览已变化，请重新核对".into());
    }
    let path = dir.join("客户分享.html");
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    temp.write_all(verified.html.as_bytes())
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist_noclobber(&path)
        .map_err(|e| format!("无法新建客户分享.html，请检查权限或另选目录：{}", e.error))?;
    Ok(Path::new(directory)
        .join("客户分享.html")
        .display()
        .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(source: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join(".hub-export")).unwrap();
        fs::create_dir(root.join("attachments")).unwrap();
        let note = format!("---\ncraft_space: private-space\n---\n{source}");
        fs::write(root.join("One.md"), &note).unwrap();
        let mut png = vec![];
        {
            let mut enc = png::Encoder::new(&mut png, 1, 1);
            enc.set_color(png::ColorType::Rgb);
            enc.set_depth(png::BitDepth::Eight);
            enc.add_text_chunk("Comment".into(), "PRIVATE-METADATA".into())
                .unwrap();
            enc.write_header()
                .unwrap()
                .write_image_data(&[1, 2, 3])
                .unwrap();
        }
        png.extend_from_slice(b"PRIVATE-TRAILER");
        fs::write(root.join("attachments/test.png"), &png).unwrap();
        let entry = |path: &str| json!({"path":path,"contentHash":"x","exportedHash":format!("{:x}",Sha256::digest(&note))});
        let manifest = json!({"version":8,"sourceLibraryId":"private-space","documents":{"private-doc-one":entry("One.md"),"private-doc-two":entry("Two.md"),"private-trash":entry("回收站/Trash.md")},"attachments":{"private-asset":{"path":"attachments/test.png","sourceHash":"x","exportedHash":format!("{:x}",Sha256::digest(&png))}}});
        fs::write(root.join(".hub-export/manifest.json"), manifest.to_string()).unwrap();
        dir
    }

    #[test]
    fn selected_text_links_and_opt_in_pixels_only() {
        let vault=fixture("阈值 x < 10\n\n[说明][url] [[Two|其他页]] ![[attachments/test.png]]\n\n[url]: https://secret.invalid/?signature=hidden\n\n~~~html\n<div>示例</div>\n~~~");
        let pages = vec!["One.md".into()];
        let root = vault.path().to_str().unwrap();
        let plain = build(root, &pages, &Default::default()).unwrap();
        assert_eq!(
            (plain.external, plain.excluded, plain.attachments.len()),
            (1, 1, 1)
        );
        assert!(!plain.html.contains("data:image/"));
        let preview = build(root, &pages, &plain.attachments).unwrap();
        for term in ["x &lt; 10", "&lt;div&gt;示例", "data:image/png", "说明"] {
            assert!(preview.html.contains(term), "{term}");
        }
        for term in [
            "private-",
            "secret.invalid",
            "attachments/",
            "signature",
            "Two.md",
        ] {
            assert!(!preview.html.contains(term), "{term}");
        }
        let image = preview
            .html
            .split("data:image/png;base64,")
            .nth(1)
            .unwrap()
            .split('"')
            .next()
            .unwrap();
        assert!(!String::from_utf8_lossy(&STANDARD.decode(image).unwrap()).contains("PRIVATE-"));
    }

    #[test]
    fn risky_or_unknown_material_blocks_generation() {
        for source in [
            "[x](%2e%2e/escape)",
            "<img src=file:///C:/secret>",
            "[x](missing.pdf)",
            "[说明][缺少定义]",
            "/etc/passwd",
            "Bearer abcdefghijkl",
            "保密 private-doc-two",
            "C:\\private\\file",
            "access_token=abcdef",
            "---\nprivate: value\n---",
            "[outer](!bad)",
        ] {
            let vault = fixture(source);
            assert!(
                build(
                    vault.path().to_str().unwrap(),
                    &["One.md".into()],
                    &Default::default()
                )
                .is_err(),
                "{source}"
            );
        }
        for path in [
            "回收站/Trash.md",
            "Craft 原始资料/info.md",
            "../escape.md",
            "a.md:stream.md",
            "x\\..\\a.md",
            ".hub-export/manifest.md",
        ] {
            assert!(!eligible(path));
        }
        for path in ["回收站设置说明.md", "Trash management/Trash collection.md"] {
            assert!(eligible(path));
        }
    }

    #[cfg(windows)]
    #[test]
    fn accepts_canonical_drive_paths_and_rejects_device_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let actual = local_dir(tmp.path().to_str().unwrap()).unwrap();
        assert_eq!(actual, local_dir(actual.to_str().unwrap()).unwrap());
        for path in [
            r"\\?\UNC\server\share",
            r"\\.\C:\",
            r"\\?\GLOBALROOT\Device",
            r"\\server\share",
        ] {
            assert!(local_dir(path).is_err());
        }
    }

    #[test]
    fn verifies_page_identity_and_distinguishes_title_only_from_body() {
        for (source, title_only) in [
            ("<page id=\"private-doc-one\">\n<pageTitle>One</pageTitle>\n</page>", true),
            ("<page id=\"private-doc-one\">\n<pageTitle>One</pageTitle>\n<content>\n正文\n</content>\n</page>",false),
        ] {
            let dir=fixture(source);
            let p=build(dir.path().to_str().unwrap(),&["One.md".into()],&Default::default()).unwrap();
            assert_eq!(!p.title_only.is_empty(),title_only);
            assert!(!p.html.contains("private-doc-one"));
            if !title_only { assert!(p.html.contains("正文")); }
        }
        assert!(markup::repeats_title(
            "2024-11-01",
            "Friday, November 1, 2024"
        ));
        assert!(!markup::repeats_title(
            "2024-11-02",
            "Friday, November 1, 2024"
        ));
        let dir = fixture("One");
        let p = build(
            dir.path().to_str().unwrap(),
            &["One.md".into()],
            &Default::default(),
        )
        .unwrap();
        assert!(p.title_only.is_empty());
        assert_eq!(p.repeated_title, ["One.md"]);
        assert!(p.html.contains("<article id=p0><p>One</p>"));
        for source in ["<page id=\"private-doc-two\">\n<pageTitle>One</pageTitle>\n</page>",
            "<highlight onclick=\"alert(1)\">文字</highlight>", "<callout><img src=\"https://tracker.invalid\"></callout>",
            "<small>token=private</small>", "<caption>未闭合", "<page id=\"private-doc-one\">\n<pageTitle>One</pageTitle>\n<content>\n<page id=\"foreign\">内容</page>\n</content>\n</page>"] {
            let dir=fixture(source);
            assert!(build(dir.path().to_str().unwrap(),&["One.md".into()],&Default::default()).is_err());
        }
    }

    #[test]
    fn inert_formatting_preserves_examples_and_only_verified_anchor_is_removed() {
        let table = fixture("| 标题 |\n| --- |\n| 上<br>下 |");
        let table = build(
            table.path().to_str().unwrap(),
            &["One.md".into()],
            &Default::default(),
        )
        .unwrap();
        assert!(table.html.contains("<td>上<br />\n下</td>"));
        let id = "12345678-1234-1234-1234-123456789abc";
        let source=format!("<callout>第一行\n\n<highlight color=\"red\" colorDark=\"blue\">保留**加粗**</highlight><br>第二行</callout>\n\n行内 `<small>原样</small>` 和比较 x < 10\n\n~~~html\n<caption>代码</caption>\n~~~\n\n[[One#^{id}|引用]]\n\n^{id}\n");
        let dir = fixture(&source);
        let p = build(
            dir.path().to_str().unwrap(),
            &["One.md".into()],
            &Default::default(),
        )
        .unwrap();
        for text in [
            "第一行",
            "第二行",
            "保留<strong>加粗",
            "&lt;small&gt;原样",
            "&lt;caption&gt;代码",
            "x &lt; 10",
        ] {
            assert!(p.html.contains(text), "{text}");
        }
        assert!(!p.html.contains(id));
        for text in [
            format!("^{id}"),
            format!("~~~text\n^{id}\n~~~\n\n[[One#^{id}|引用]]"),
        ] {
            let dir = fixture(&text);
            assert!(build(
                dir.path().to_str().unwrap(),
                &["One.md".into()],
                &Default::default()
            )
            .is_err());
        }
    }

    #[test]
    fn nonempty_destination_collision_stale_preview_and_retry() {
        let vault = fixture("正文");
        let root = vault.path().to_str().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().to_str().unwrap();
        let pages = vec!["One.md".into()];
        let allowed = BTreeSet::new();
        let digest = build(root, &pages, &allowed).unwrap().digest;
        let existing = dir.path().join("客户分享.html");
        fs::write(&existing, "保留").unwrap();
        assert!(save(root, &pages, &allowed, &digest, dest).is_err());
        assert_eq!(fs::read_to_string(&existing).unwrap(), "保留");
        fs::rename(existing, dir.path().join("原文件.html")).unwrap();
        assert!(save(root, &pages, &allowed, "过期", dest).is_err());
        assert_eq!(fs::read_dir(dest).unwrap().count(), 1);
        assert!(save(root, &pages, &allowed, &digest, root).is_err());
        assert!(save(root, &pages, &allowed, &digest, dest).is_ok());
        assert_eq!(fs::read_dir(dest).unwrap().count(), 2);
    }

    #[test]
    #[ignore = "uses a selected real reading vault and a new local output directory"]
    fn real_selected_page_roundtrip() {
        let root = std::env::var("HUB_CRAFT_SHARE_VAULT").unwrap();
        let pages = vec![std::env::var("HUB_CRAFT_SHARE_PAGE").unwrap()];
        let dest = std::env::var("HUB_CRAFT_SHARE_DESTINATION").unwrap();
        let allowed = BTreeSet::new();
        let preview = build(&root, &pages, &allowed).unwrap();
        fs::create_dir(&dest).unwrap();
        let file = save(&root, &pages, &allowed, &preview.digest, &dest).unwrap();
        let html = fs::read_to_string(file).unwrap();
        assert_eq!(html, preview.html);
        assert_eq!(html.matches("<article ").count(), 1);
        assert_eq!(fs::read_dir(dest).unwrap().count(), 1);
    }
}
