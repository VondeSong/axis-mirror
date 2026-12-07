//! Read-only per-document derivative counts (tasks, flashcards, backlinks)
//! backed strictly by existing primary-key and composite indexes.
//! Never runs full-library scans, text guessing, or source writes.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use tauri::AppHandle;

use crate::{
    database_path, markdown_tasks, now_timestamp, open_database, PROVIDER_CRAFT, PROVIDER_OBSIDIAN,
};

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DerivativeBucket {
    pub supported: bool,
    pub count: usize,
    pub open_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unsupported_reason: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DocumentDerivatives {
    pub library_id: String,
    pub document_id: String,
    pub provider: String,
    pub tasks: DerivativeBucket,
    pub flashcards: DerivativeBucket,
    pub backlinks: DerivativeBucket,
}

fn query_document_tasks(
    connection: &Connection,
    provider: &str,
    library_id: &str,
    document_id: &str,
) -> Result<DerivativeBucket, String> {
    if provider != PROVIDER_CRAFT && provider != PROVIDER_OBSIDIAN {
        return Ok(DerivativeBucket {
            supported: false,
            count: 0,
            open_count: 0,
            unsupported_reason: Some("该来源暂不支持按文档精确聚合任务".into()),
        });
    }

    if provider == PROVIDER_CRAFT {
        let trashed: bool = connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents
                 WHERE library_id=?1 AND document_id=?2)",
                params![library_id, document_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|error| format!("无法核对 Craft 废纸篓状态：{error}"))?
            != 0;
        if trashed {
            return Ok(DerivativeBucket {
                supported: true,
                count: 0,
                open_count: 0,
                unsupported_reason: None,
            });
        }

        let (block_total, block_open): (i64, i64) = connection
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(CASE WHEN b.completed=0 THEN 1 ELSE 0 END), 0)
                 FROM craft_task_blocks b
                 JOIN libraries l ON l.id=b.space_id
                 WHERE l.enabled=1 AND b.space_id=?1 AND b.document_id=?2",
                params![library_id, document_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| format!("无法查询 Craft 文档关联任务：{error}"))?;
        if block_total > 0 {
            return Ok(DerivativeBucket {
                supported: true,
                count: block_total.max(0) as usize,
                open_count: block_open.max(0) as usize,
                unsupported_reason: None,
            });
        }
    }

    // Single primary-key lookup matching unified_task_read::load fallback for Obsidian
    // and markdown-only Craft documents without craft_task_blocks rows.
    let doc_row: Option<(String, String, String, String, Option<i64>)> = connection
        .query_row(
            "SELECT l.name, d.title, d.path, d.markdown, COALESCE(d.modified_at, d.indexed_at)
             FROM documents d
             JOIN libraries l ON l.id=d.space_id
             WHERE l.enabled=1 AND d.space_id=?1 AND d.id=?2 AND d.provider=?3",
            params![library_id, document_id, provider],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .optional()
        .map_err(|error| format!("无法查询文档内任务：{error}"))?;

    if let Some((library_name, title, path, markdown, modified_at)) = doc_row {
        if markdown.contains("[ ]") || markdown.contains("[x]") || markdown.contains("[X]") {
            let tasks = markdown_tasks(
                provider,
                library_id,
                &library_name,
                document_id,
                &title,
                &path,
                &markdown,
                modified_at,
            );
            let total = tasks.iter().filter(|task| !task.is_project).count();
            let open = tasks
                .iter()
                .filter(|task| !task.is_project && !task.completed)
                .count();
            return Ok(DerivativeBucket {
                supported: true,
                count: total,
                open_count: open,
                unsupported_reason: None,
            });
        }
    }

    Ok(DerivativeBucket {
        supported: true,
        count: 0,
        open_count: 0,
        unsupported_reason: None,
    })
}

fn query_document_flashcards(
    connection: &Connection,
    library_id: &str,
    document_id: &str,
    as_of: i64,
) -> Result<DerivativeBucket, String> {
    let (total, due): (i64, i64) = connection
        .query_row(
            "SELECT COUNT(*),
                    COALESCE(SUM(CASE WHEN status='active' AND due_at<=?3 THEN 1 ELSE 0 END), 0)
             FROM flashcards
             WHERE source_library_id=?1
               AND source_document_id=?2
               AND status IN ('active','suspended')",
            params![library_id, document_id, as_of],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| format!("无法查询文档衍生闪卡：{error}"))?;

    Ok(DerivativeBucket {
        supported: true,
        count: total.max(0) as usize,
        open_count: due.max(0) as usize,
        unsupported_reason: None,
    })
}

pub(crate) fn query_document_derivatives(
    connection: &Connection,
    library_id: &str,
    document_id: &str,
    provider_hint: Option<&str>,
    as_of: i64,
) -> Result<DocumentDerivatives, String> {
    let clean_library = library_id.trim();
    let clean_document = document_id.trim();
    if clean_library.is_empty() || clean_document.is_empty() {
        return Err("缺少文档来源标识，无法查询知识衍生".into());
    }

    let resolved_provider = connection
        .query_row(
            "SELECT provider FROM libraries WHERE id=?1",
            params![clean_library],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| format!("无法核对来源资料库类型：{error}"))?
        .unwrap_or_else(|| provider_hint.unwrap_or("").trim().to_string());

    let tasks = query_document_tasks(
        connection,
        &resolved_provider,
        clean_library,
        clean_document,
    )?;
    let flashcards = query_document_flashcards(connection, clean_library, clean_document, as_of)?;
    let backlinks = DerivativeBucket {
        supported: false,
        count: 0,
        open_count: 0,
        unsupported_reason: Some("跨来源反向链接尚未建立关系索引".into()),
    };

    Ok(DocumentDerivatives {
        library_id: clean_library.to_string(),
        document_id: clean_document.to_string(),
        provider: resolved_provider,
        tasks,
        flashcards,
        backlinks,
    })
}

#[tauri::command]
pub(crate) async fn get_document_derivatives(
    app: AppHandle,
    library_id: String,
    document_id: String,
    provider: Option<String>,
) -> Result<DocumentDerivatives, String> {
    let path = database_path(&app)?;
    tokio::task::spawn_blocking(move || {
        let connection = open_database(&path)?;
        query_document_derivatives(
            &connection,
            &library_id,
            &document_id,
            provider.as_deref(),
            now_timestamp(),
        )
    })
    .await
    .map_err(|error| format!("知识衍生查询任务中断：{error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::initialize_database;
    use crate::flashcard_query::{self, Query};
    use crate::flashcard_store::install_flashcard_list_revision;
    use std::path::PathBuf;

    fn test_db(name: &str) -> (PathBuf, Connection) {
        let path = std::env::temp_dir().join(format!(
            "hub_doc_derivatives_{name}_{}_{}.sqlite3",
            std::process::id(),
            now_timestamp()
        ));
        let _ = std::fs::remove_file(&path);
        let connection = initialize_database(&path).expect("init test db");
        install_flashcard_list_revision(&connection).expect("install flashcard rev");
        (path, connection)
    }

    #[test]
    fn counts_exact_craft_tasks_and_flashcards_while_marking_backlinks_unsupported() {
        let (path, conn) = test_db("craft_exact");
        conn.execute_batch(
            "INSERT INTO libraries(id,provider,name,location,enabled,added_at) VALUES('lib-craft','craft','Main','',1,1);
             INSERT INTO documents(space_id,id,provider,title,path,markdown,content_hash,indexed_at)
               VALUES('lib-craft','doc-1','craft','线束规格','Car/线束规格','# 线束规格','h1',100);
             INSERT INTO craft_task_blocks(space_id,document_id,block_id,title,completed,depth,source_hash)
               VALUES('lib-craft','doc-1','b1','核对接口',0,0,'s1'),
                     ('lib-craft','doc-1','b2','确认版本',1,0,'s2'),
                     ('lib-craft','doc-other','b3','其他文档任务',0,0,'s3');
             INSERT INTO flashcard_decks(id,name,created_at,updated_at) VALUES('deck-1','工程',1,1);
             INSERT INTO flashcards(id,deck_id,question,answer,card_type,source_library_id,source_document_id,status,created_at,updated_at,due_at)
               VALUES('fc-1','deck-1','Q1','A1','qa','lib-craft','doc-1','active',1,1,50),
                     ('fc-2','deck-1','Q2','A2','qa','lib-craft','doc-1','active',1,1,500),
                     ('fc-3','deck-1','Q3','A3','qa','lib-craft','doc-1','suspended',1,1,50),
                     ('fc-4','deck-1','Q4','A4','qa','lib-craft','doc-1','deleted',1,1,50),
                     ('fc-5','deck-1','Q5','A5','qa','lib-craft','doc-other','active',1,1,50);",
        )
        .unwrap();

        let result =
            query_document_derivatives(&conn, "lib-craft", "doc-1", Some("craft"), 100).unwrap();
        assert_eq!(result.provider, "craft");
        assert!(result.tasks.supported);
        assert_eq!(result.tasks.count, 2);
        assert_eq!(result.tasks.open_count, 1);

        // Excludes deleted card fc-4 and other doc card fc-5; due count excludes suspended fc-3 and future fc-2.
        assert!(result.flashcards.supported);
        assert_eq!(result.flashcards.count, 3);
        assert_eq!(result.flashcards.open_count, 1);

        assert!(!result.backlinks.supported);
        assert!(result.backlinks.unsupported_reason.is_some());

        // Verify flashcard_query exact source filter matches the exact same 3 cards.
        let mut query = Query::default();
        query.source_library_id = Some("lib-craft".into());
        query.source_document_id = Some("doc-1".into());
        let page =
            flashcard_query::read_page(&conn, "", false, Some(&query), 0, 50, None, 100, false)
                .unwrap();
        assert_eq!(page["matchedTotal"].as_i64(), Some(3));
        assert_eq!(page["items"].as_array().map(|a| a.len()), Some(3));

        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn counts_obsidian_markdown_tasks_and_distinguishes_zero_from_unsupported_providers() {
        let (path, conn) = test_db("obsidian_and_unsupported");
        conn.execute_batch(
            "INSERT INTO libraries(id,provider,name,location,enabled,added_at)
               VALUES('lib-obs','obsidian','OS','',1,1),
                     ('lib-dida','dida365','滴答','',1,1),
                     ('lib-feishu','feishu','飞书','',1,1);
             INSERT INTO documents(space_id,id,provider,title,path,markdown,content_hash,indexed_at)
               VALUES('lib-obs','obs-doc','obsidian','排期','OS/排期.md','- [ ] 核对图纸\n- [x] 发送邮件\n','h2',100),
                     ('lib-obs','obs-empty','obsidian','纯笔记','OS/纯笔记.md','没有任务的普通正文','h3',100);",
        )
        .unwrap();

        let obs = query_document_derivatives(&conn, "lib-obs", "obs-doc", None, 100).unwrap();
        assert!(obs.tasks.supported);
        assert_eq!(obs.tasks.count, 2);
        assert_eq!(obs.tasks.open_count, 1);
        assert!(obs.flashcards.supported);
        assert_eq!(obs.flashcards.count, 0);

        // Supported provider with genuinely 0 tasks stays supported: true, count: 0.
        let empty = query_document_derivatives(&conn, "lib-obs", "obs-empty", None, 100).unwrap();
        assert!(empty.tasks.supported);
        assert_eq!(empty.tasks.count, 0);

        // Unsupported providers explicitly return supported: false (never fake 0).
        let dida = query_document_derivatives(&conn, "lib-dida", "task-9", None, 100).unwrap();
        assert!(!dida.tasks.supported);
        assert!(dida.tasks.unsupported_reason.is_some());
        assert!(dida.flashcards.supported);

        let feishu = query_document_derivatives(&conn, "lib-feishu", "wiki-1", None, 100).unwrap();
        assert!(!feishu.tasks.supported);
        assert!(!feishu.backlinks.supported);

        drop(conn);
        let _ = std::fs::remove_file(path);
    }
}
