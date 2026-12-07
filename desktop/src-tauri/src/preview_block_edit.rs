pub(crate) mod craft;
mod craft_rich;
mod obsidian;
use crate::{
    database_path, obsidian_edit as files, open_database, sync_obsidian_changed_paths_database,
};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, ops::Range};
use tauri::AppHandle;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Block {
    id: usize,
    text: String,
    group: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    move_group: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    soft_break_before: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    edit_kind: Option<craft_rich::EditKind>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    rich: Option<craft_rich::Rich>,
}

// Only standalone, single-line literal paragraphs are writable. Preserve every
// other source range, including separators, exactly as read from the file.
fn ranges(body: &str) -> Vec<Range<usize>> {
    paragraph_ranges(body, false)
}

fn paragraph_ranges(body: &str, soft_lines: bool) -> Vec<Range<usize>> {
    // Obsidian comments can span several Markdown paragraphs.
    let mut comments = body.match_indices("%%");
    let mut protected = Vec::new();
    while let Some((start, _)) = comments.next() {
        protected.push(start..comments.next().map_or(body.len(), |(end, _)| end + 2));
    }
    let mut depth = 0usize;
    let mut candidate = None;
    let mut result = Vec::new();
    for (event, range) in Parser::new_ext(body, Options::all()).into_offset_iter() {
        match event {
            Event::Start(tag) => {
                candidate = (depth == 0 && matches!(tag, Tag::Paragraph)).then_some(range);
                depth += 1;
            }
            Event::End(tag) => {
                depth -= 1;
                if depth == 0 && tag == TagEnd::Paragraph {
                    if let Some(span) = candidate.take() {
                        let raw = body[span.clone()].trim_end_matches(['\r', '\n']);
                        if !protected
                            .iter()
                            .any(|r| r.start < span.end && span.start < r.end)
                        {
                            if plain(raw) {
                                result.push(span.start..span.start + raw.len());
                            } else if soft_lines && raw.lines().all(plain) {
                                let mut start = span.start;
                                for line in raw.split_inclusive('\n') {
                                    let text = line.trim_end_matches(['\r', '\n']);
                                    result.push(start..start + text.len());
                                    start += line.len();
                                }
                            }
                        }
                    }
                }
            }
            Event::Text(_) => {}
            Event::SoftBreak if soft_lines => {}
            _ => candidate = None,
        }
    }
    result
}

fn plain(s: &str) -> bool {
    !s.is_empty()
        && !s.contains("==")
        && s.trim() == s
        && !s
            .chars()
            .any(|c| c.is_control() || "[]{}<>#^*_`~|!\\$%&".contains(c))
}

fn blocks(body: &str, layout_version: Option<u8>) -> Vec<Block> {
    let mut rows = Vec::new();
    let mut end = 0;
    let mut group = 0;
    let spans = if matches!(layout_version, Some(3 | 4)) {
        obsidian::spans(body, layout_version == Some(4))
    } else {
        paragraph_ranges(body, layout_version == Some(2))
    };
    for span in spans {
        let gap = &body[end..span.start];
        if !gap.trim().is_empty() {
            rows.push(Block {
                id: end,
                text: gap.into(),
                group: None,
                move_group: None,
                soft_break_before: None,
                edit_kind: None,
                rich: None,
            });
            group += 1;
        }
        rows.push(Block {
            id: span.start,
            text: body[span.clone()].into(),
            group: Some(group),
            move_group: None,
            soft_break_before: (matches!(layout_version, Some(3 | 4))
                && end != 0
                && matches!(gap, "\n" | "\r\n"))
            .then_some(true),
            edit_kind: None,
            rich: None,
        });
        end = span.end;
    }
    if !body[end..].trim().is_empty() {
        rows.push(Block {
            id: end,
            text: body[end..].into(),
            group: None,
            move_group: None,
            soft_break_before: None,
            edit_kind: None,
            rich: None,
        });
    }
    if matches!(layout_version, Some(3 | 4)) && rows.is_empty() {
        rows.push(Block {
            id: body.len(),
            text: String::new(),
            group: Some(0),
            move_group: None,
            soft_break_before: None,
            edit_kind: None,
            rich: None,
        });
    }
    rows
}

fn compose_legacy(
    body: &str,
    rows: &[Block],
    layout_version: Option<u8>,
) -> Result<String, String> {
    let original = blocks(body, layout_version);
    if rows.len() != original.len() {
        return Err("段落数量不匹配".into());
    }
    let by_id: std::collections::HashMap<_, _> = original.iter().map(|row| (row.id, row)).collect();
    let mut used = HashSet::new();
    let mut result = body.to_owned();
    for (slot, row) in original.iter().zip(rows).rev() {
        let source = by_id.get(&row.id).ok_or("段落身份无效")?;
        if !used.insert(row.id) || slot.group != source.group || slot.group != row.group {
            return Err("无法跨越只读块".into());
        }
        if slot.group.is_none() {
            if row.id != slot.id || row.text != slot.text {
                return Err("只读块发生变化".into());
            }
        } else {
            if !plain(&row.text) {
                return Err("仅支持单行纯文本段落".into());
            }
            result.replace_range(slot.id..slot.id + slot.text.len(), &row.text);
        }
    }
    let parsed = blocks(&result, layout_version);
    if !parsed
        .iter()
        .map(|r| (&r.text, r.group))
        .eq(rows.iter().map(|r| (&r.text, r.group)))
    {
        return Err("修改改变了 Markdown 结构".into());
    }
    Ok(result)
}

async fn flush_preview_index(
    app: &AppHandle,
    state: &tauri::State<'_, crate::AppState>,
    library: &str,
    document: &str,
) -> Result<(), String> {
    crate::flush_index_jobs(app, state).await?;
    let conn = open_database(&database_path(app)?)?;
    // Completed jobs are pruned. A successful flush leaves no outstanding job for the document.
    let complete: bool = conn.query_row("SELECT NOT EXISTS(SELECT 1 FROM index_jobs WHERE space_id=?1 AND source_id=?2 AND job_type='upsert_lexical' AND status<>'completed')", params![library,document], |row| row.get(0)).map_err(|e| e.to_string())?;
    if complete {
        Ok(())
    } else {
        Err("此文档仍待索引".into())
    }
}

#[tauri::command]
pub(crate) async fn load_preview_blocks(
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
    library_id: String,
    document_id: String,
    refresh_cache: Option<bool>,
    known_version: Option<String>,
    layout_version: Option<u8>,
) -> Result<serde_json::Value, String> {
    let db = database_path(&app)?;
    let c = open_database(&db)?;
    let base = files::snapshot_with_limit(
        &c,
        &library_id,
        &document_id,
        files::NoteLimit::for_preview(layout_version),
    )?;
    let mut warning = None;
    let mut cache_updated = false;
    if refresh_cache == Some(true) && known_version.as_ref() != Some(&base.hash) {
        let (root, file, _) = files::path(&c, &library_id, &document_id)?;
        warning = match sync_obsidian_changed_paths_database(
            &db,
            &library_id,
            &root,
            &HashSet::from([file]),
        ) {
            Ok(summary) if summary.failed == 0 => {
                cache_updated = true;
                flush_preview_index(&app, &state, &library_id, &document_id)
                    .await
                    .err()
            }
            Ok(_) => Some("缓存刷新失败".into()),
            Err(error) => Some(error),
        };
    }
    if !base.utf8 {
        return Err("仅支持 UTF-8 笔记".into());
    }
    let (frontmatter, body) = files::split(&base.before)?;
    let vault = std::path::Path::new(&base.vault);
    let craft_reading_copy = frontmatter.lines().any(|line| line == "source: Craft")
        && frontmatter
            .lines()
            .any(|line| line.starts_with("craft_space: "))
        && vault.join(".hub-export").join("manifest.json").is_file();
    #[cfg(windows)]
    if layout_version == Some(4) {
        state.editor_attachment_grants.remember(&base, &base.hash)?;
    }
    Ok(
        serde_json::json!({"version":base.hash,"identity":base.file_identity,"layoutVersion":layout_version.unwrap_or(1),"rows":blocks(body, layout_version),"cacheUpdated":cache_updated,"indexWarning":warning,"indexFlushed":refresh_cache == Some(true) && warning.is_none(),
            "writeTarget":{"vault":vault.file_name().and_then(|name| name.to_str()).unwrap_or(&base.vault),"path":base.relative_path,"craftReadingCopy":craft_reading_copy}}),
    )
}

#[tauri::command]
pub(crate) async fn commit_preview_blocks(
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
    library_id: String,
    document_id: String,
    version: String,
    identity: String,
    rows: Vec<Block>,
    layout_version: Option<u8>,
) -> Result<serde_json::Value, String> {
    let db = database_path(&app)?;
    let c = open_database(&db)?;
    let base = files::snapshot_with_limit(
        &c,
        &library_id,
        &document_id,
        files::NoteLimit::for_preview(layout_version),
    )?;
    let (root, file, _) = files::path(&c, &library_id, &document_id)?;
    let written_version = commit_note(&c, &base, &version, &identity, &rows, layout_version)?;
    #[cfg(windows)]
    if layout_version == Some(4) {
        state
            .editor_attachment_grants
            .remember(&base, &written_version)?;
    }
    let (cache_updated, warning) =
        match sync_obsidian_changed_paths_database(&db, &library_id, &root, &HashSet::from([file]))
        {
            Err(e) => (false, Some(e)),
            Ok(summary) if summary.failed > 0 => (false, Some("索引刷新失败".to_string())),
            Ok(_) => match flush_preview_index(&app, &state, &library_id, &document_id).await {
                Ok(()) => (true, None),
                Err(e) => (true, Some(e)),
            },
        };
    Ok(
        serde_json::json!({"version": written_version, "cacheUpdated": cache_updated, "indexFlushed": warning.is_none(), "indexWarning": warning}),
    )
}

fn commit_note(
    c: &rusqlite::Connection,
    base: &files::Snapshot,
    version: &str,
    identity: &str,
    rows: &[Block],
    layout_version: Option<u8>,
) -> Result<String, String> {
    if base.file_identity != identity || !base.utf8 {
        return Err("原件身份已变化，草稿已保留".into());
    }
    c.execute_batch(RECEIPT_SCHEMA).map_err(|e| e.to_string())?;
    let mut written_version = base.hash.clone();
    let proposal = proposal_key(rows, layout_version)?;
    if base.hash != version {
        let already: bool = c
            .query_row(
                MATCH_RECEIPT,
                params![
                    base.library_id,
                    base.document_id,
                    identity,
                    version,
                    proposal,
                    base.hash
                ],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !already {
            return Err("原件内容已变化，草稿已保留".into());
        }
    } else {
        let (prefix, body) = files::split(&base.before)?;
        let result = if matches!(layout_version, Some(3 | 4)) {
            let eol = if base.before.contains("\r\n") {
                "\r\n"
            } else {
                "\n"
            };
            obsidian::compose(body, rows, eol, layout_version == Some(4))?
        } else {
            compose_legacy(body, rows, layout_version)?
        };
        let frontmatter_newline = if body.is_empty()
            && !prefix.ends_with('\n')
            && prefix.trim_start_matches('\u{feff}').starts_with("---")
            && !result.is_empty()
        {
            if prefix.contains("\r\n") {
                "\r\n"
            } else {
                "\n"
            }
        } else {
            ""
        };
        let after = format!("{prefix}{frontmatter_newline}{result}");
        if after != base.before {
            let limit = files::NoteLimit::for_preview(layout_version);
            limit.check_write(&after)?;
            let mut locked = files::LockedNote::open_with_limit(c, base, limit)?;
            c.execute(
                "INSERT OR IGNORE INTO preview_note_edits VALUES(?,?,?,?,?,?,?)",
                params![
                    base.library_id,
                    base.document_id,
                    identity,
                    version,
                    proposal,
                    base.raw_base64,
                    files::hash(after.as_bytes())
                ],
            )
            .map_err(|e| e.to_string())?;
            locked.write(&after)?;
            written_version = files::hash(after.as_bytes());
        }
    }
    Ok(written_version)
}

const RECEIPT_SCHEMA: &str = "CREATE TABLE IF NOT EXISTS preview_note_edits(library TEXT,document TEXT,identity TEXT,version TEXT,proposal TEXT,before_bytes TEXT,after_hash TEXT, PRIMARY KEY(library,document,identity,version,proposal))";
const MATCH_RECEIPT: &str = "SELECT EXISTS(SELECT 1 FROM preview_note_edits WHERE library=? AND document=? AND identity=? AND version=? AND proposal=? AND after_hash=?)";

fn proposal_key(rows: &[Block], layout: Option<u8>) -> Result<String, String> {
    let hash = files::hash(&serde_json::to_vec(rows).map_err(|e| e.to_string())?);
    Ok(if layout == Some(4) {
        format!("v4:{hash}")
    } else {
        hash
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn long_v4_note_writes_exact_bytes_and_replays_only_its_receipt() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let fixture = files::tests::Fixture::new();
        let prefix = "\u{feff}---\r\naliases: [长文]\r\n---\r\n";
        let body = "开头\r\n\r\n~~~json\r\n{\"data\":\"";
        let end = "\"}\r\n~~~\r\n\r\n结尾\r\n";
        let text = format!(
            "{prefix}{body}{}{end}",
            "x".repeat(512 * 1024 - 1 - prefix.len() - body.len() - end.len())
        );
        let doc = fixture.seed("long.md", &text);
        let c = fixture.c();
        let snap = |layout| {
            files::snapshot_with_limit(&c, "notes", &doc, files::NoteLimit::for_preview(layout))
        };
        let layout = Some(4);
        assert!(files::snapshot(&c, "notes", &doc).is_err());
        for legacy in [None, Some(1), Some(2), Some(3), Some(5)] {
            assert!(snap(legacy).is_err());
        }
        let before = snap(layout).unwrap();
        let mut rows = blocks(files::split(&before.before).unwrap().1, layout);
        let protected = rows
            .iter()
            .position(|r| r.group.is_none() && r.text.len() > 500_000)
            .unwrap();
        let original_json =
            std::mem::replace(&mut rows[protected].text, "~~~json\r\n{}\r\n~~~".into());
        assert!(commit_note(
            &c,
            &before,
            &before.hash,
            &before.file_identity,
            &rows,
            layout
        )
        .unwrap_err()
        .contains("只读块"));
        assert_eq!(snap(layout).unwrap().hash, before.hash);
        rows[protected].text = original_json;
        rows.last_mut().unwrap().text.push('!');
        let expected = text.replace("结尾", "结尾!");
        let write = |base: &files::Snapshot, rows: &[Block]| {
            commit_note(&c, base, &before.hash, &before.file_identity, rows, layout)
        };
        let hash = write(&before, &rows).unwrap();
        let after = snap(layout).unwrap();
        assert_eq!(after.before, expected);
        assert_eq!(after.hash, hash);
        assert_eq!(after.file_identity, before.file_identity);
        assert_eq!(write(&after, &rows).unwrap(), hash);
        let backup: String = c
            .query_row("SELECT before_bytes FROM preview_note_edits", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(STANDARD.decode(backup).unwrap(), text.as_bytes());
        let (root, file, _) = files::path(&c, "notes", &doc).unwrap();
        let db = fixture.root.join("craft-search.sqlite3");
        let index = sync_obsidian_changed_paths_database(
            &db,
            "notes",
            &root,
            &HashSet::from([file.clone()]),
        )
        .unwrap();
        assert_eq!(index.failed, 0);
        let cached: String = c
            .query_row(
                "SELECT markdown FROM documents WHERE space_id='notes' AND id=?1",
                [&doc],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(cached, expected);

        let mut larger = blocks(files::split(&after.before).unwrap().1, layout);
        larger.last_mut().unwrap().text.push('x');
        assert!(
            commit_note(&c, &after, &hash, &before.file_identity, &larger, layout)
                .unwrap_err()
                .contains("512 KiB")
        );
        assert_eq!(
            c.query_row("SELECT count(*) FROM preview_note_edits", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(snap(layout).unwrap().hash, hash);
        std::fs::write(&file, format!("{expected}!")).unwrap();
        assert!(snap(layout).is_err());
        std::fs::write(&file, "外部修改").unwrap();
        assert!(write(&snap(layout).unwrap(), &rows).is_err());
        assert_eq!(std::fs::read_to_string(file).unwrap(), "外部修改");
    }

    #[test]
    fn replay_requires_same_layout_proposal_and_exact_post_write_hash() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(RECEIPT_SCHEMA).unwrap();
        let rows = blocks("**当前**", Some(4));
        let rich = proposal_key(&rows, Some(4)).unwrap();
        let old = proposal_key(&rows, Some(3)).unwrap();
        assert_eq!(old, files::hash(&serde_json::to_vec(&rows).unwrap()));
        conn.execute(
            "INSERT INTO preview_note_edits VALUES('lib','doc','id','before',?,'','after')",
            [&rich],
        )
        .unwrap();
        let matches = |proposal: &str, current: &str| {
            conn.query_row(
                MATCH_RECEIPT,
                params!["lib", "doc", "id", "before", proposal, current],
                |r| r.get::<_, bool>(0),
            )
            .unwrap()
        };
        assert!(matches(&rich, "after"));
        assert!(!matches(&old, "after"));
        assert!(!matches(&rich, "external"));
    }
    #[test]
    fn preserves_readonly_markdown_and_byte_offsets() {
        let body =
            "甲\r\n\r\n乙\n\n# 标题\n\n%%\n\n隐藏段落\n\n%%\n\n```\n代码\n```\n\n[[链接]]\n\n尾段";
        let table = blocks(body, Some(2));
        let editable: Vec<_> = table.iter().filter(|r| r.group.is_some()).collect();
        assert_eq!(
            editable.iter().map(|r| r.text.as_str()).collect::<Vec<_>>(),
            ["甲", "乙", "尾段"]
        );
        assert_eq!(editable[0].group, editable[1].group);
        assert_ne!(editable[0].group, editable[2].group);
        for row in table {
            assert_eq!(&body[row.id..row.id + row.text.len()], row.text);
        }
    }
    #[test]
    fn journal_soft_lines_keep_markers_and_formatting_boundaries() {
        let body = "# 日志\r\n<!-- hub-journal:v1 begin a -->\r\n第一行\r\n第二行\r\n<!-- hub-journal:v1 end a -->\n\n段落\n\n\x60\x60\x60\n代码\n\x60\x60\x60\n\n%%\n\n隐藏\n\n%%";
        for (layout, expected) in [
            (None, vec!["段落"]),
            (Some(2), vec!["第一行", "第二行", "段落"]),
        ] {
            let rows = blocks(body, layout);
            let editable = rows
                .iter()
                .filter(|r| r.group.is_some())
                .map(|r| r.text.as_str())
                .collect::<Vec<_>>();
            assert_eq!(editable, expected);
            for row in rows {
                assert_eq!(&body[row.id..row.id + row.text.len()], row.text);
            }
        }
    }
    #[test]
    fn obsidian_highlights_remain_read_only() {
        let rows = blocks("==高亮==\n\n可编辑段落", Some(2));
        assert!(rows[0].group.is_none());
        assert!(rows[1].group.is_some());
        assert!(!plain("段中==标记=="));
    }
    #[test]
    #[ignore = "read-only acceptance against an explicitly selected daily database"]
    fn live_long_note_block_identity() {
        let path = std::env::var("HUB_PREVIEW_READONLY_DB").unwrap();
        let c =
            rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                .unwrap();
        let mut q=c.prepare("SELECT l.id,d.id FROM libraries l JOIN documents d ON d.space_id=l.id WHERE l.enabled=1 AND l.provider='obsidian' AND d.provider='obsidian' ORDER BY length(d.markdown) DESC").unwrap();
        let mut checked = 0;
        for item in q
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .unwrap()
        {
            let (library, document) = item.unwrap();
            let Ok(base) = files::snapshot(&c, &library, &document) else {
                continue;
            };
            if !base.utf8 || base.before.len() < 10000 {
                continue;
            }
            let Ok((_, body)) = files::split(&base.before) else {
                continue;
            };
            let rows = blocks(body, Some(2));
            if !rows.iter().any(|r| r.group.is_some()) {
                continue;
            }
            for r in &rows {
                assert_eq!(&body[r.id..r.id + r.text.len()], r.text);
            }
            assert_eq!(
                base.hash,
                files::snapshot(&c, &library, &document).unwrap().hash
            );
            println!(
                "{} bytes, {} rows, {} editable",
                base.before.len(),
                rows.len(),
                rows.iter().filter(|r| r.group.is_some()).count()
            );
            checked += 1;
            if checked == 2 {
                break;
            }
        }
        assert_eq!(checked, 2);
    }
}
