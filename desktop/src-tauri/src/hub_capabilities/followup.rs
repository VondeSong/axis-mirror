//! Two-phase user-confirmed followup drafts (task drafts & shared memory rule proposals).
use crate::source_evidence::{EvidenceLocator, EvidenceReader, EvidenceScope, EvidenceVersion};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

const TABLE_SQL: &str = "CREATE TABLE IF NOT EXISTS axis_followup_drafts(
    id TEXT PRIMARY KEY,
    draft_kind TEXT NOT NULL,
    state TEXT NOT NULL,
    confirmation_token TEXT NOT NULL,
    target_summary TEXT NOT NULL,
    canonical_json TEXT NOT NULL,
    receipt_json TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);";

fn ensure_table(c: &Connection) -> Result<(), String> {
    c.execute_batch(TABLE_SQL).map_err(|e| e.to_string())
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn row_to_json(
    id: String,
    draft_kind: String,
    state: String,
    confirmation_token: Option<String>,
    target_summary: String,
    canonical_json: String,
    receipt_json: Option<String>,
    error: Option<String>,
    created_at: i64,
    updated_at: i64,
) -> Result<Value, String> {
    let canonical: Value = serde_json::from_str(&canonical_json).map_err(|_| "后续草稿记录损坏")?;
    let receipt = receipt_json
        .as_deref()
        .map(serde_json::from_str::<Value>)
        .transpose()
        .map_err(|_| "后续草稿回执损坏")?;
    let mut item = json!({
        "draftId": id,
        "draftKind": draft_kind,
        "state": state,
        "confirmationRequired": state == "pending_user_confirmation",
        "targetSummary": target_summary,
        "preview": canonical["preview"],
        "boundVersions": canonical["boundVersions"],
        "receipt": receipt,
        "error": error,
        "createdAt": created_at,
        "updatedAt": updated_at
    });
    if let Some(token) = confirmation_token {
        item["confirmationToken"] = json!(token);
    }
    Ok(item)
}

fn read_row(c: &Connection, draft_id: &str, include_token: bool) -> Result<Value, String> {
    let row = c
        .query_row(
            "SELECT id,draft_kind,state,confirmation_token,target_summary,canonical_json,receipt_json,error,created_at,updated_at
             FROM axis_followup_drafts WHERE id=?1",
            [draft_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, i64>(8)?,
                    r.get::<_, i64>(9)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "待确认草稿不存在".to_string())?;
    row_to_json(
        row.0,
        row.1,
        row.2,
        include_token.then_some(row.3),
        row.4,
        row.5,
        row.6,
        row.7,
        row.8,
        row.9,
    )
}

pub(super) fn stage(
    root: &Path,
    canonical: &Value,
    target_summary: &str,
) -> Result<(String, String), String> {
    let kind = canonical["draftKind"]
        .as_str()
        .ok_or("缺少草稿类型")?;
    let serialized = canonical.to_string();
    let draft_id = format!("fd-{}", &sha256_hex(serialized.as_bytes())[..32]);
    let token = format!("confirm-{}", crate::random_url_safe(24));
    let ts = now_ms();
    let _maintenance = crate::data_portability::maintenance_lock(root)?;
    let (c, _writer) = crate::database::open_write_database(&root.join("craft-search.sqlite3"))?;
    ensure_table(&c)?;
    c.execute(
        "INSERT OR IGNORE INTO axis_followup_drafts(
            id,draft_kind,state,confirmation_token,target_summary,canonical_json,created_at,updated_at
         ) VALUES(?1,?2,'pending_user_confirmation',?3,?4,?5,?6,?6)",
        params![draft_id, kind, token, target_summary, serialized, ts],
    )
    .map_err(|e| e.to_string())?;
    let state: String = c
        .query_row(
            "SELECT state FROM axis_followup_drafts WHERE id=?1",
            [&draft_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok((draft_id, state))
}

pub(crate) fn list(root: &Path) -> Result<Vec<Value>, String> {
    let c = crate::source_evidence::open_read_database(root)?;
    let exists: bool = c
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='axis_followup_drafts')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !exists {
        return Ok(Vec::new());
    }
    let mut stmt = c
        .prepare(
            "SELECT id,draft_kind,state,confirmation_token,target_summary,canonical_json,receipt_json,error,created_at,updated_at
             FROM axis_followup_drafts
             ORDER BY CASE state WHEN 'pending_user_confirmation' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END, updated_at DESC
             LIMIT 50",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, Option<String>>(6)?,
                r.get::<_, Option<String>>(7)?,
                r.get::<_, i64>(8)?,
                r.get::<_, i64>(9)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    for row in rows {
        let r = row.map_err(|e| e.to_string())?;
        items.push(row_to_json(
            r.0,
            r.1,
            r.2,
            Some(r.3),
            r.4,
            r.5,
            r.6,
            r.7,
            r.8,
            r.9,
        )?);
    }
    Ok(items)
}

pub(crate) fn cancel(root: &Path, draft_id: &str) -> Result<Value, String> {
    let _maintenance = crate::data_portability::maintenance_lock(root)?;
    let (c, _writer) = crate::database::open_write_database(&root.join("craft-search.sqlite3"))?;
    ensure_table(&c)?;
    let state: String = c
        .query_row(
            "SELECT state FROM axis_followup_drafts WHERE id=?1",
            [draft_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("待确认草稿不存在")?;
    if state == "verified" {
        return Err("已确认写入的草稿不能取消".into());
    }
    if state != "cancelled" {
        c.execute(
            "UPDATE axis_followup_drafts SET state='cancelled',error=NULL,updated_at=?2 WHERE id=?1",
            params![draft_id, now_ms()],
        )
        .map_err(|e| e.to_string())?;
    }
    read_row(&c, draft_id, false)
}

pub(crate) fn verify_bound_citations(root: &Path, canonical: &Value) -> Result<(), String> {
    let citations = canonical["boundVersions"]
        .as_array()
        .filter(|arr| !arr.is_empty())
        .ok_or("草稿缺少绑定引文，已拒绝确认")?;
    let libraries = crate::hub_mcp::connected_library_ids(root)?;
    let reading_sources = super::mcp_authorized_reading_sources(root);
    let mut reading_keys = Vec::new();
    for item in citations {
        if item["locator"]["kind"] == "reading" {
            if let Some(key) = item["locator"]["itemKey"].as_str() {
                if !reading_sources.is_empty() {
                    continue;
                }
                reading_keys.push(key.to_owned());
            }
        }
    }
    let scope = EvidenceScope::new(libraries, reading_keys)?
        .with_reading_sources(reading_sources)?;
    let reader = EvidenceReader::new(root, scope);
    for item in citations {
        let locator: EvidenceLocator = serde_json::from_value(item["locator"].clone())
            .map_err(|_| "草稿引文定位损坏")?;
        let expected: EvidenceVersion = serde_json::from_value(item["version"].clone())
            .map_err(|_| "草稿引文版本损坏")?;
        let quote = item["quote"]
            .as_str()
            .filter(|q| !q.trim().is_empty())
            .ok_or("草稿引文正文缺失")?;
        let excerpt = reader
            .read(&locator, 0, 20_000, Some(&expected))
            .map_err(|_| "确认前复核失败：原引文对应资料已变化或不再可访问，请重新核对后再准备草稿")?;
        if !excerpt.content.contains(quote) {
            return Err("确认前复核失败：原引文与当前版本原文不再匹配，已拒绝写入".into());
        }
    }
    Ok(())
}

fn load_for_confirm(
    root: &Path,
    draft_id: &str,
    confirmation_token: &str,
) -> Result<(String, String, Value, Option<Value>), String> {
    if confirmation_token.trim().is_empty() {
        return Err("缺少用户确认令牌 confirmationToken，已拒绝写入".into());
    }
    let c = crate::source_evidence::open_read_database(root)?;
    let row = c
        .query_row(
            "SELECT draft_kind,state,confirmation_token,canonical_json,receipt_json
             FROM axis_followup_drafts WHERE id=?1",
            [draft_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("待确认草稿不存在")?;
    if row.2 != confirmation_token {
        return Err("确认令牌不匹配，已拒绝写入".into());
    }
    if row.1 == "cancelled" {
        return Err("该草稿已取消，未执行写入".into());
    }
    let canonical: Value = serde_json::from_str(&row.3).map_err(|_| "草稿数据损坏")?;
    let receipt = row
        .4
        .as_deref()
        .map(serde_json::from_str::<Value>)
        .transpose()
        .map_err(|_| "草稿回执损坏")?;
    Ok((row.0, row.1, canonical, receipt))
}

fn update_draft_state(
    root: &Path,
    draft_id: &str,
    state: &str,
    receipt: Option<&Value>,
    error: Option<&str>,
) -> Result<Value, String> {
    let _maintenance = crate::data_portability::maintenance_lock(root)?;
    let (c, _writer) = crate::database::open_write_database(&root.join("craft-search.sqlite3"))?;
    ensure_table(&c)?;
    c.execute(
        "UPDATE axis_followup_drafts SET state=?2,receipt_json=?3,error=?4,updated_at=?5 WHERE id=?1",
        params![
            draft_id,
            state,
            receipt.map(Value::to_string),
            error,
            now_ms()
        ],
    )
    .map_err(|e| e.to_string())?;
    read_row(&c, draft_id, false)
}

pub(crate) fn confirm_rule_proposal(
    root: &Path,
    draft_id: &str,
    confirmation_token: &str,
) -> Result<Value, String> {
    let (kind, state, canonical, _) = load_for_confirm(root, draft_id, confirmation_token)?;
    if kind != "ruleProposal" {
        return Err("该草稿不是规则提案".into());
    }
    if state == "verified" {
        let c = crate::source_evidence::open_read_database(root)?;
        return read_row(&c, draft_id, false);
    }
    verify_bound_citations(root, &canonical)?;
    let preview = &canonical["preview"];
    let raw_scope = preview["scope"].as_str().unwrap_or("");
    let project_id = if raw_scope.eq_ignore_ascii_case("global") {
        ""
    } else {
        raw_scope
    };
    let topic_key = preview["topicKey"].as_str().ok_or("规则提案缺少 topicKey")?;
    let statement = preview["statement"].as_str().ok_or("规则提案缺少 statement")?;
    let existing_version = {
        let c = crate::source_evidence::open_read_database(root)?;
        c.query_row(
            "SELECT version FROM memory_entries WHERE project_id=?1 AND topic_key=?2 AND state!='forgotten'",
            params![project_id, topic_key],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(0)
    };
    let mut put_args = json!({
        "action": "put",
        "confirmed": true,
        "projectId": project_id,
        "topicKey": topic_key,
        "title": topic_key,
        "kind": "rule",
        "body": statement,
        "expectedVersion": existing_version,
        "requestKey": draft_id,
        "changeReason": "用户确认 Axis MCP 后续规则提案"
    });
    if let Some(app_cond) = preview["applicability"].as_str().filter(|s| !s.trim().is_empty()) {
        put_args["applicability"] = json!(app_cond);
    }
    match crate::shared_memory::ui(root, &put_args) {
        Ok(status) => {
            let receipt = json!({
                "kind": "ruleProposal",
                "projectId": project_id,
                "topicKey": topic_key,
                "verifiedVersion": existing_version + 1,
                "memoryConfigured": status["configured"]
            });
            update_draft_state(root, draft_id, "verified", Some(&receipt), None)
        }
        Err(err) => {
            let staged_pending = crate::source_evidence::open_read_database(root)
                .ok()
                .and_then(|c| {
                    c.query_row(
                        "SELECT EXISTS(SELECT 1 FROM memory_versions WHERE request_key=?1)",
                        [draft_id],
                        |r| r.get::<_, bool>(0),
                    )
                    .ok()
                })
                .unwrap_or(false);
            let next_state = if staged_pending { "unknown" } else { "failed" };
            let _ = update_draft_state(root, draft_id, next_state, None, Some(&err));
            Err(err)
        }
    }
}

pub(crate) async fn confirm(
    app: &tauri::AppHandle,
    state: &tauri::State<'_, crate::AppState>,
    draft_id: &str,
    confirmation_token: &str,
) -> Result<Value, String> {
    let root = crate::active_data_root(app)?;
    let (kind, current_state, canonical, _) =
        load_for_confirm(&root, draft_id, confirmation_token)?;
    if current_state == "verified" {
        let c = crate::source_evidence::open_read_database(&root)?;
        return read_row(&c, draft_id, false);
    }
    if kind == "ruleProposal" {
        return confirm_rule_proposal(&root, draft_id, confirmation_token);
    }
    if kind != "taskDraft" {
        return Err("不支持的草稿类型".into());
    }
    verify_bound_citations(&root, &canonical)?;
    let preview = &canonical["preview"];
    let mut create_args = json!({
        "requestId": draft_id,
        "libraryId": preview["targetLibraryId"],
        "title": preview["title"],
    });
    if let Some(project_id) = preview["projectId"].as_str().filter(|s| !s.trim().is_empty()) {
        create_args["projectId"] = json!(project_id);
    }
    if let Some(desc) = preview["description"].as_str().filter(|s| !s.trim().is_empty()) {
        create_args["description"] = json!(desc);
    }
    if let Some(due) = preview["dueAt"].as_str().filter(|s| !s.trim().is_empty()) {
        create_args["dueAt"] = json!(due);
    }
    if let Some(sched) = preview["scheduledAt"].as_str().filter(|s| !s.trim().is_empty()) {
        create_args["scheduledAt"] = json!(sched);
    }
    let receipt = crate::task_planning_source::create_followup_task(app, state, &create_args).await?;
    let next_state = match receipt["state"].as_str().unwrap_or("failed") {
        "confirmed" => "verified",
        "unknown" => "unknown",
        _ => "failed",
    };
    let error = receipt["error"].as_str();
    update_draft_state(&root, draft_id, next_state, Some(&receipt), error)
}

#[tauri::command]
pub(crate) fn list_hub_followup_drafts(app: tauri::AppHandle) -> Result<Vec<Value>, String> {
    list(&crate::active_data_root(&app)?)
}

#[tauri::command]
pub(crate) fn cancel_hub_followup_draft(
    app: tauri::AppHandle,
    draft_id: String,
) -> Result<Value, String> {
    cancel(&crate::active_data_root(&app)?, &draft_id)
}

#[tauri::command]
pub(crate) async fn confirm_hub_followup_draft(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
    draft_id: String,
    confirmation_token: String,
) -> Result<Value, String> {
    confirm(&app, &state, &draft_id, &confirmation_token).await
}
