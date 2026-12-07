use crate::craft_backup::{reject_links, BackupIssue};
use percent_encoding::percent_decode_str;
use pulldown_cmark::{Event, Options, Parser, Tag};
use std::{
    collections::BTreeSet,
    fs,
    path::{Component, Path, PathBuf},
};

/// Resolve only explicit relative paths; never guess a page from its basename.
fn local_target(root: &Path, page: &Path, target: &str) -> Option<(PathBuf, String)> {
    if target.starts_with('/') || target.starts_with('\\') {
        return None;
    }
    if url::Url::parse(target).is_ok() {
        return None;
    }
    let (path, fragment) = target.split_once('#').unwrap_or((target, ""));
    let decoded = percent_decode_str(path).decode_utf8().ok()?;
    let base = if decoded.is_empty() {
        page.to_path_buf()
    } else {
        page.parent()?.join(decoded.as_ref())
    };
    let mut normalized = PathBuf::new();
    for c in base.components() {
        match c {
            Component::Normal(v) => normalized.push(v),
            Component::CurDir => {}
            Component::ParentDir => {
                if !normalized.pop() {
                    return Some((root.join("__outside_vault__"), fragment.into()));
                }
            }
            _ => return None,
        }
    }
    let exact = root.join(&normalized);
    if exact.is_file() || normalized.extension().is_some() {
        return Some((exact, fragment.into()));
    }
    Some((root.join(normalized.with_extension("md")), fragment.into()))
}

pub fn audit_page(root: &Path, id: &str, page: &Path) -> Result<Vec<BackupIssue>, String> {
    let actual = root.join(page);
    reject_links(&actual)?;
    let body = fs::read_to_string(actual).map_err(|e| e.to_string())?;
    let parser = Parser::new_ext(
        &body,
        Options::ENABLE_TABLES
            | Options::ENABLE_WIKILINKS
            | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS,
    );
    let mut issues = Vec::new();
    let mut seen = BTreeSet::new();
    let content = body
        .strip_prefix("---\n")
        .and_then(|s| s.split_once("\n---\n"))
        .map_or(body.as_str(), |(_, text)| text);
    for (problem, category, detail) in [
        (content.trim().is_empty(), "empty_body", "正文为空"),
        (
            content.contains('�'),
            "replacement_character",
            "正文含替换字符 �",
        ),
    ] {
        if problem {
            issues.push(BackupIssue {
                object_id: id.into(),
                category: category.into(),
                message: format!("{}：{detail}", page.display()),
            });
        }
    }
    for event in parser {
        let (dest_url, embedded) = match event {
            Event::Start(Tag::Link { dest_url, .. }) => (dest_url, false),
            Event::Start(Tag::Image { dest_url, .. }) => (dest_url, true),
            _ => continue,
        };
        let target = dest_url.as_ref();
        if !seen.insert((target.to_string(), embedded)) {
            continue;
        }
        let reason =
            if target.starts_with("craftdocs:") || target.starts_with("https://docs.craft.do/") {
                Some("Craft 目标未解析，保留原地址")
            } else if target.starts_with("https://res.craft.do/")
                || target.starts_with("https://r.craft.do/")
                || (embedded && (target.starts_with("https://") || target.starts_with("http://")))
            {
                Some("远程资源尚未本地化，离线不可用")
            } else if target.starts_with("https://") || target.starts_with("http://") {
                Some("外部链接需要联网访问")
            } else if let Some((path, fragment)) = local_target(root, page, target) {
                reject_links(&path)?;
                if !path.is_file() {
                    Some("本地目标不存在；未按同名页猜测或创建空页")
                } else if let Some(anchor) = fragment.strip_prefix('^') {
                    let expected = format!("^{anchor}");
                    if fs::read_to_string(path)
                        .is_ok_and(|s| s.lines().any(|l| l.trim_end().ends_with(&expected)))
                    {
                        None
                    } else {
                        Some("本地块定位编号不存在")
                    }
                } else {
                    None
                }
            } else {
                None
            };
        if let Some(reason) = reason {
            let local_hint = if url::Url::parse(target).is_err() {
                format!(
                    "（{}）",
                    target.split(['?', '#']).next().unwrap_or_default()
                )
            } else {
                String::new()
            };
            issues.push(BackupIssue {
                object_id: id.into(),
                category: if reason.contains("联网") || reason.contains("离线") {
                    "online_required".into()
                } else {
                    "vault_link".into()
                },
                message: format!("{}：{reason}{local_hint}", page.display()),
            });
        }
    }
    Ok(issues)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_body_replacement_and_network_dependency_have_separate_diagnostics() {
        let dir = tempfile::tempdir().unwrap();
        let page = Path::new("正文.md");
        fs::write(dir.path().join(page), "---\nsource: Craft\n---\n\n").unwrap();
        let empty = audit_page(dir.path(), "doc", page).unwrap();
        assert_eq!(empty[0].category, "empty_body");
        fs::write(
            dir.path().join(page),
            "�\n![附件](https://example.test/image?signature=sensitive)",
        )
        .unwrap();
        let issues = audit_page(dir.path(), "doc", page).unwrap();
        assert!(issues.iter().any(|i| i.category == "replacement_character"));
        assert!(issues.iter().any(|i| i.category == "online_required"));
        assert!(issues.iter().all(|i| !i.message.contains("sensitive")));
    }
    #[test]
    fn markdown_and_wiki_links_report_real_missing_paths_but_ignore_code() {
        let root =
            std::env::temp_dir().join(format!("hub-export-audit-{:016x}", rand::random::<u64>()));
        fs::create_dir_all(root.join("目录")).unwrap();
        fs::write(root.join("目录/目标 中文.md"), "段落 ^block1\n").unwrap();
        fs::write(root.join("目录/正文.md"),"[有效](目标%20中文.md#^block1)\n[[目标 中文#^block1|链接]]\n[坏块](目标%20中文.md#^bad)\n[[不存在|别名]]\n`[代码](无文件.md)`\n```md\n[[例子]]\n```\n").unwrap();
        let issues = audit_page(&root, "page", Path::new("目录/正文.md")).unwrap();
        assert_eq!(issues.len(), 2, "{issues:?}");
        assert!(issues.iter().any(|i| i.message.contains("块定位")));
        assert!(issues.iter().any(|i| i.message.contains("不存在")));
        fs::remove_dir_all(root).unwrap();
    }
}
