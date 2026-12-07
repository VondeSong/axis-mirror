//! Explicit host scope changes. A model interpretation cannot call this.
use super::*;

pub(super) fn explicit_locators(grant: &Grant) -> Vec<EvidenceLocator> {
    let mut values = grant.notes.clone();
    values.extend(grant.sources.clone());
    values.extend(
        grant
            .reading_item_keys
            .iter()
            .map(|key| EvidenceLocator::Reading {
                item_key: key.clone(),
            }),
    );
    values
}

pub(in crate::agent_work) fn source(
    root: &Path,
    id: &str,
    locator: &Value,
) -> Result<Value, String> {
    let c = read(root)?;
    let work = load(&c, id)?;
    let locator: EvidenceLocator =
        serde_json::from_value(locator.clone()).map_err(|_| "资料身份无效")?;
    if work.state == "revoked" || !work.grant.contains(&locator) {
        return Err("资料已不在当前授权范围".into());
    }
    let excerpt = work.grant.reader(root)?.read(&locator, 0, 6000, None)?;
    Ok(json!({"excerpt":excerpt}))
}

/// Select only host evidence from an actual read or a host-selected material receipt.
pub(in crate::agent_work) fn reading_evidence<'a>(
    kind: &str,
    body: &'a Value,
) -> Option<&'a Value> {
    if !body["error"].is_null() {
        return None;
    }
    let request = &body["request"];
    match (kind, request["operation"].as_str()) {
        ("toolResult", Some("capability"))
            if request["name"] == "hub_read_note" && body["_hubTrace"]["schemaVersion"] == 1 =>
        {
            body.get("readEvidence")
        }
        ("evidence", Some("read"))
            if request["stepId"].is_string() || body["origin"] == "hostSearchRead" =>
        {
            body.get("excerpt")
        }
        ("evidence", None) if body["origin"] == "hostSelectedRead" => body.get("excerpt"),
        _ => None,
    }
}

pub(in crate::agent_work) fn activity_source(
    root: &Path,
    id: &str,
    run: &str,
    record: &str,
) -> Result<Value, String> {
    let c = read(root)?;
    c.execute_batch("BEGIN DEFERRED")
        .map_err(|e| e.to_string())?;
    let work = load(&c, id)?;
    if work.state == "revoked" {
        return Err("来源授权已撤回".into());
    }
    let (kind, raw, revision): (String, String, i64) = c.query_row(
        "SELECT r.kind,r.body_json,u.base_revision FROM agent_records r JOIN agent_runs u ON u.id=r.run_id AND u.work_id=r.work_id WHERE r.work_id=?1 AND r.run_id=?2 AND r.id=?3 AND u.authorization_version=?4",
        params![id,run,record,work.authorization_version], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?))
    ).map_err(|_| "回执不属于当前工作或授权已失效")?;
    let body: Value = serde_json::from_str(&raw).map_err(|_| "读取回执损坏")?;
    let value = reading_evidence(&kind, &body).ok_or("回执没有可核对的原文位置")?;
    if body["_hubTrace"]["schemaVersion"] == 1 {
        super::tool_results::raw(&body)?;
    }
    let saved: EvidenceExcerpt =
        serde_json::from_value(value.clone()).map_err(|_| "原文定位已失效")?;
    if !grant_at(&c, &work, revision)?.contains(&saved.locator)
        || !work.grant.contains(&saved.locator)
    {
        return Err("资料已不在当前授权范围".into());
    }
    let length = saved
        .end_char
        .checked_sub(saved.start_char)
        .filter(|&len| len > 0)
        .ok_or("读取回执没有原文区间")?;
    let reader = work.grant.reader(root)?;
    reader.verify_in_transaction(&c, std::slice::from_ref(&saved))?;
    drop(c);
    let excerpt = reader.read(
        &saved.locator,
        saved.start_char,
        length,
        Some(&saved.version),
    )?;
    let current = load(&read(root)?, id)?;
    if current.state == "revoked"
        || current.authorization_version != work.authorization_version
        || !current.grant.contains(&saved.locator)
    {
        return Err("查看期间资料授权已改变".into());
    }
    Ok(json!({"excerpt":excerpt}))
}

// Message attachments describe the user's selection, never evidence that it was read.
pub(super) fn message_cards(
    root: &Path,
    c: &Connection,
    work: &Work,
    locators: &[EvidenceLocator],
) -> Value {
    json!(locators.iter().map(|locator| {
        if crate::source_evidence::local_text::is_local(locator) {
            let allowed = work.state != "revoked" && work.grant.contains(locator);
            let metadata = allowed
                .then(|| crate::source_evidence::local_text::metadata(root, locator).ok())
                .flatten();
            let title = if allowed { "本地附件不可用" } else { "资料已移除" };
            return json!({"kind":"file","title":metadata.as_ref().and_then(|v|v["title"].as_str()).unwrap_or(title),
                "locator":locator,"available":metadata.is_some()});
        }
        let (kind, fallback) = match locator {
            EvidenceLocator::Note { .. } => ("page", "页面"),
            EvidenceLocator::Reading { .. } => ("reading", "阅读条目"),
            EvidenceLocator::Task { .. } => ("task", "任务"),
            _ => ("page", "资料"),
        };
        let available = work.state != "revoked" && work.grant.contains(locator);
        let metadata = if available {
            if let EvidenceLocator::Note { library_id, document_id, page_id } = locator {
                c.query_row("SELECT COALESCE(NULLIF(ci.page_title,''),d.title),d.path FROM documents d JOIN libraries l ON l.id=d.space_id LEFT JOIN content_items ci ON ci.space_id=d.space_id AND ci.document_id=d.id AND ci.page_id=?3 WHERE d.space_id=?1 AND d.id=?2 AND l.enabled=1 AND (?3 IS NULL OR ci.page_id IS NOT NULL) LIMIT 1",params![library_id,document_id,page_id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional().ok().flatten()
            } else { None }
        } else { None };
        let title = if available { metadata.as_ref().map(|m|m.0.as_str()).unwrap_or(fallback) } else { "资料已移除" };
        json!({"kind":kind,"title":title,"sourcePath":metadata.as_ref().map(|m|&m.1),"locator":locator,"available":available})
    }).collect::<Vec<_>>())
}

pub(super) fn skill_only(request: &str) -> bool {
    !request.trim().is_empty()
        && request.split_whitespace().all(|token| {
            token.strip_prefix('$').is_some_and(|name| {
                !name.is_empty()
                    && name.len() <= 64
                    && name
                        .bytes()
                        .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'-')
            })
        })
}

pub(super) fn additions(value: &Value) -> Result<Vec<EvidenceLocator>, String> {
    let mut notes = selected(value, "addNotes")?;
    let sources: Vec<EvidenceLocator> =
        serde_json::from_value(value.get("addSources").cloned().unwrap_or(json!([])))
            .map_err(|_| "追加资料身份无效")?;
    if notes.len() + sources.len() > 31
        || sources.iter().any(|s| {
            !matches!(
                s,
                EvidenceLocator::Note { .. }
                    | EvidenceLocator::Reading { .. }
                    | EvidenceLocator::Task { .. }
            )
        })
    {
        return Err("每次最多追加31份明确的页面、任务或阅读条目".into());
    }
    notes.extend(sources);
    Ok(notes)
}
pub(super) fn removals(value: &Value) -> Result<Vec<EvidenceLocator>, String> {
    selected(value, "removeNotes")
}
fn selected(value: &Value, field: &str) -> Result<Vec<EvidenceLocator>, String> {
    let notes: Vec<EvidenceLocator> =
        serde_json::from_value(value.get(field).cloned().unwrap_or(json!([])))
            .map_err(|_| "追加材料必须是明确选中的笔记列表")?;
    if notes.len() > 31
        || notes
            .iter()
            .any(|n| !matches!(n, EvidenceLocator::Note { .. }))
    {
        return Err("每次最多变更 31 份笔记，不接受整库或其他来源授权".into());
    }
    Ok(notes)
}

pub(super) fn extend(
    root: &Path,
    c: &Connection,
    work: &Work,
    notes: &[EvidenceLocator],
    removed: &[EvidenceLocator],
) -> Result<Grant, String> {
    let unresolved: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_actions WHERE work_id=?1 AND state IN ('executing','unknown','reconciliation_required'))",
        [&work.id], |r| r.get(0),
    ).map_err(|e| e.to_string())?;
    if unresolved {
        return Err("业务动作结果待核对，请先核对再调整材料".into());
    }
    if work.grant.manifest.is_some() && (!notes.is_empty() || !removed.is_empty()) {
        return Err("固定清单不能通过单篇追加或撤回改变；可停止整个事项的来源授权".into());
    }
    let mut grant = work.grant.clone();
    for note in removed {
        let library = match note {
            EvidenceLocator::Note { library_id, .. } => library_id,
            _ => return Err("只能撤回明确笔记授权".into()),
        };
        if grant.library_ids.contains(library) {
            return Err("当前为整库授权，不能仅撤回其中一篇；请使用停止来源授权入口".into());
        }
        if work.anchor.as_ref().is_some_and(|anchor| {
            (Grant {
                notes: vec![note.clone()],
                ..Default::default()
            })
            .contains(anchor)
        }) {
            return Err("当前锚点必须保留；可先停止整个事项的来源授权".into());
        }
        if notes.contains(note) {
            return Err("同一材料不能同时追加和撤回授权".into());
        }
        let index = grant
            .notes
            .iter()
            .position(|old| old == note)
            .ok_or("所选材料不在明确授权范围内，请刷新后重试")?;
        grant.notes.remove(index);
    }
    for note in notes {
        let note = crate::source_evidence::resolve_note_page(root, c, note.clone())?;
        if removed.contains(&note) {
            return Err("同一材料不能同时追加和撤回授权".into());
        }
        if grant.notes.contains(&note)
            || (!matches!(&note, EvidenceLocator::Note { .. }) && grant.contains(&note))
        {
            return Err("所选材料已在授权范围内，请刷新材料清单".into());
        }
        match &note {
            EvidenceLocator::Note { .. } => grant.notes.push(note.clone()),
            EvidenceLocator::Reading { item_key } => grant.reading_item_keys.push(item_key.clone()),
            EvidenceLocator::Task { .. } => grant.sources.push(note.clone()),
            _ => return Err("不支持追加此类资料".into()),
        }
        if grant.notes.len() + grant.sources.len() + grant.reading_item_keys.len() > 32 {
            return Err("当前事项最多授权 32 份明确材料，原范围已保留".into());
        }
        grant.reader(root)?.read(&note, 0, 1, None)?;
    }
    Ok(grant)
}

/// Old fixed inputs keep their exact scope digest after a scope change.
/// This reader is for saved evidence only; new model tools use the current grant.
/// Revocation/deletion still invalidate reads, and an old scope cannot exceed
/// the current authorization. No global snapshot eligibility rule is relaxed.
pub(in crate::agent_work) fn grant_at(
    c: &Connection,
    work: &Work,
    revision: i64,
) -> Result<Grant, String> {
    if work.state == "revoked" || revision < 1 || revision > work.revision {
        return Err("历史材料范围或授权不可用".into());
    }
    let raw: Option<String> = c.query_row(
        "SELECT body_json FROM agent_records WHERE work_id=?1 AND kind='userMessage' AND json_type(body_json,'$.scopeBefore')='object' AND json_extract(body_json,'$.revision')>?2 ORDER BY CAST(json_extract(body_json,'$.revision') AS INTEGER) LIMIT 1",
        params![work.id, revision], |r| r.get(0),
    ).optional().map_err(|e| e.to_string())?;
    let Some(raw) = raw else {
        return Ok(work.grant.clone());
    };
    let body: Value = serde_json::from_str(&raw).map_err(|_| "历史材料授权记录损坏")?;
    if body["authorizationVersion"] != work.authorization_version && work.anchor.is_some() {
        return Err("历史材料授权已失效".into());
    }
    let old: Grant =
        serde_json::from_value(body["scopeBefore"].clone()).map_err(|_| "历史材料范围损坏")?;
    if old.manifest != work.grant.manifest
        || old.library_ids != work.grant.library_ids
        || old
            .reading_item_keys
            .iter()
            .any(|key| !work.grant.reading_item_keys.contains(key))
        || old
            .sources
            .iter()
            .any(|source| !work.grant.contains(source))
        || old.attachment_library_ids != work.grant.attachment_library_ids
        || old
            .images
            .iter()
            .any(|image| !work.grant.images.contains(image))
        || old.notes.iter().any(|n| !work.grant.contains(n))
    {
        return Err("历史材料范围超出当前授权".into());
    }
    old.scope()?;
    Ok(old)
}
