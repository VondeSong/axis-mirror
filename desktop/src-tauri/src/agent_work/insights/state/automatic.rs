use super::*;
#[cfg(test)]
mod tests;

// Only machine-started investigations with exactly the same scope participate.
// A manual follow-up, a changed grant or a superseding user message removes
// that work from background consideration.
fn eligible(c: &Connection, work: &Work, scope: &discovery::SearchScope) -> Result<bool, String> {
    if work.state == "revoked"
        || work.active_run.is_some()
        || work
            .grant
            .notes
            .iter()
            .any(|note| !scope.includes_note(note))
    {
        return Ok(false);
    }
    let automatic = c.query_row(
        "SELECT COALESCE((SELECT kind='insightDiscovery' AND json_type(body_json,'$.changeClues')='array'
         FROM agent_records WHERE work_id=?1 AND kind IN ('insightDiscovery','userMessage','steering')
         ORDER BY rowid DESC LIMIT 1),0)", [&work.id], |r| r.get::<_, bool>(0),
    ).map_err(|e| e.to_string())?;
    Ok(automatic && discovery::search_scope_on(c, work).ok().flatten().as_ref() == Some(scope))
}

fn identity(item: &Value, work: &Work) -> Value {
    json!({"id":item["id"],"rowRevision":item["rowRevision"],"workId":work.id,"workRevision":work.revision})
}

pub(in crate::agent_work::insights) fn comparisons(
    root: &Path,
    c: &Connection,
    scope: &discovery::SearchScope,
    clues: &[Value],
    instruction: &mut String,
    target: Option<&Value>,
) -> Result<Vec<Value>, String> {
    instruction.push_str("\n先核对记录说的是不是同一件事：比较对象、个人安排、地点、发生日期和原文。仅仅同词、同地点或写在同一份笔记里都不够。转发、重述或结论没变时跳过此条；如没有其他发现就交付 noFinding。依据不足交付 incomplete。独立的新事件正常报告。若原判断被新事实实质更正，重新引用能辨认该事项及变更的原文，并为这条 finding 填 revises=原发现编号。");
    if let Some(item) = target {
        instruction
            .push_str("\n本轮只复核指定的原发现。不能确定同一事件或实质更正时，不提交修订。");
        let work = work_on(c, item["workId"].as_str().ok_or("原事项身份缺失")?)?;
        let id = item["id"].as_str().ok_or("原发现身份缺失")?;
        instruction.push_str(&format!("\n指定的原发现编号：{id}"));
        return Ok(vec![identity(item, &work)]);
    }
    let mut query = c.prepare("SELECT i.id,i.owner_work_id FROM insights i JOIN agent_works w ON w.id=i.owner_work_id
        JOIN insight_revisions h ON h.insight_id=i.id AND h.revision=i.head_revision
        WHERE w.state <> 'revoked' AND w.active_run IS NULL AND EXISTS(SELECT 1 FROM agent_records r WHERE r.work_id=w.id
        AND r.kind='insightDiscovery' AND json_type(r.body_json,'$.changeClues')='array'
        AND r.rowid=(SELECT MAX(m.rowid) FROM agent_records m WHERE m.work_id=w.id AND m.kind IN ('insightDiscovery','userMessage','steering'))
        AND json(json_extract(r.body_json,'$.searchScope'))=json(?1))
        ORDER BY EXISTS(SELECT 1 FROM json_each(h.snapshot_json,'$.sourceCitations') s JOIN json_each(?2) clue
            ON json_extract(s.value,'$.excerpt.locator')=json_extract(clue.value,'$.locator')) DESC,
            i.updated_at DESC,i.id LIMIT 96")
        .map_err(|e| e.to_string())?;
    let rows = query
        .query_map(
            params![json!(scope).to_string(), json!(clues).to_string()],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let mut allowed = Vec::new();
    for (id, owner) in rows {
        let work = store::load(c, &owner)?;
        if !eligible(c, &work, scope)? {
            continue;
        }
        let item = load(c, &id)?;
        let snap = snapshot(
            c,
            &id,
            item["headRevision"].as_i64().ok_or("原发现版本缺失")?,
        )?;
        if reasons(&item)?
            .iter()
            .any(|r| r["active"] == true && r["kind"] == "feedback")
            || !snap["userContextRefs"]
                .as_array()
                .is_some_and(Vec::is_empty)
            || !snap["contextDependencies"]
                .as_array()
                .is_some_and(Vec::is_empty)
            || !snap["reviewDependency"].is_null()
            || memory_status(root, c, &item, &snap) != memory::Status::Available
            || !access(root, c, &item, &snap)
        {
            continue;
        }
        let cites = snap["sourceCitations"].as_array().ok_or("原发现引用缺失")?;
        let item = reconcile(root, c, item, store::stamp())?;
        let titles: Vec<_> = cites
            .iter()
            .filter_map(|s| s["excerpt"]["title"].as_str())
            .take(3)
            .map(|s| s.chars().take(50).collect::<String>())
            .collect();
        // A new investigation may have different memory authorization. Use
        // independently sourced clues when the old conclusion relied on memory.
        let (label, clue) = if memory::has_entries(&snap["sharedMemoryDependencies"]) {
            ("原文线索", &snap["sourceCitations"][0]["quote"])
        } else {
            ("判断", &snap["text"])
        };
        let snippet: String = clue
            .as_str()
            .unwrap_or_default()
            .chars()
            .take(250)
            .collect();
        let hint = json!({"id":id,(label):snippet,"出处标题":titles});
        let line = format!("\n已有发现（核对线索）：{hint}");
        if instruction.chars().count() + line.chars().count() > 3800 {
            break;
        }
        instruction.push_str(&line);
        allowed.push(identity(&item, &work));
        if allowed.len() == 8 {
            break;
        }
    }
    Ok(allowed)
}

fn shared_evidence(old: &[Value], new: &[Value]) -> bool {
    let mut common = Vec::new();
    for a in old {
        let loc = &a["excerpt"]["locator"];
        for b in new.iter().filter(|b| b["excerpt"]["locator"] == *loc) {
            if !common.contains(&loc) {
                common.push(loc);
            }
            if let (Some(x), Some(y)) = (a["quote"].as_str(), b["quote"].as_str()) {
                if x.trim().chars().count().min(y.trim().chars().count()) >= 4
                    && (x.contains(y) || y.contains(x))
                {
                    return true;
                }
            }
        }
    }
    common.len() >= 2
}

// A replayed conclusion can also arrive as an ostensibly new finding. Require
// the same words and the complete set of located quotes for this cheap fallback.
pub(super) fn exact_repeat(
    root: &Path,
    c: &Connection,
    work: &Work,
    record: &str,
    new: &Value,
) -> Result<Option<Value>, String> {
    let automatic: bool = c.query_row(
        "SELECT COALESCE((SELECT json_type(body_json,'$.changeClues')='array' FROM agent_records
        WHERE kind='insightDiscovery' AND work_id=?1 AND rowid<(SELECT rowid FROM agent_records WHERE work_id=?1 AND id=?2)
        ORDER BY rowid DESC LIMIT 1),0)",params![work.id,record],|r|r.get(0)
    ).map_err(|e|e.to_string())?;
    if !automatic {
        return Ok(None);
    }
    let scope = discovery::search_scope_on(c, work)?;
    let Some(scope) = scope else { return Ok(None) };
    let evidence = |snap: &Value| -> Vec<String> {
        let mut keys: Vec<_> = snap["sourceCitations"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|s| json!([s["excerpt"]["locator"], s["quote"]]).to_string())
            .collect();
        keys.sort();
        keys.dedup();
        keys
    };
    let fresh = evidence(new);
    if fresh.is_empty() {
        return Ok(None);
    }
    // Look through the stored heads, also when a repost was too old for the
    // bounded model prompt. Match a located quote before loading the snapshot.
    let mut match_query = c.prepare("SELECT i.id,i.owner_work_id FROM insights i JOIN insight_revisions r
        ON r.insight_id=i.id AND r.revision=i.head_revision JOIN agent_works w ON w.id=i.owner_work_id
        WHERE w.state<>'revoked' AND w.active_run IS NULL AND json_extract(r.snapshot_json,'$.text')=?1
        AND json_array_length(r.snapshot_json,'$.contextDependencies')=0
        AND json_array_length(r.snapshot_json,'$.userContextRefs')=0
        AND json_extract(r.snapshot_json,'$.reviewDependency') IS NULL
        AND EXISTS(SELECT 1 FROM json_each(r.snapshot_json,'$.sourceCitations') a JOIN json_each(?2) b
        ON json_extract(a.value,'$.excerpt.locator')=json_extract(b.value,'$.excerpt.locator')
        AND json_extract(a.value,'$.quote')=json_extract(b.value,'$.quote'))
        ORDER BY i.created_at,i.id").map_err(|e|e.to_string())?;
    let matches = match_query
        .query_map(
            params![new["text"].as_str(), new["sourceCitations"].to_string()],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .map_err(|e| e.to_string())?;
    for row in matches {
        let (id, owner) = row.map_err(|e| e.to_string())?;
        let prior = work_on(c, &owner)?;
        if !eligible(c, &prior, &scope)? {
            continue;
        }
        let mut item = reconcile(root, c, load(c, &id)?, store::stamp())?;
        item = view(root, c, &item, None)?;
        if item["validity"] != "available"
            || item["snapshot"]["text"] != new["text"]
            || item["snapshot"]["sharedMemoryDependencies"] != new["sharedMemoryDependencies"]
            || evidence(&item["snapshot"]) != fresh
        {
            continue;
        }
        return Ok(Some(item));
    }
    Ok(None)
}

fn targets_for_delivery(
    c: &Connection,
    work: &Work,
    delivery: &str,
) -> Result<Option<Vec<Value>>, String> {
    let raw: Option<String> = c.query_row(
        "SELECT json_extract(body_json,'$.comparisonTargets') FROM agent_records WHERE work_id=?1 AND kind='insightDiscovery'
        AND rowid<(SELECT rowid FROM agent_records WHERE work_id=?1 AND id=?2)
        ORDER BY rowid DESC LIMIT 1",params![work.id,delivery],|r|r.get(0),
    ).optional().map_err(|e|e.to_string())?.flatten();
    raw.map(|s| serde_json::from_str(&s).map_err(|_| "自动发现核对范围无效".into()))
        .transpose()
}

pub(in crate::agent_work::insights) fn delivery_target(
    root: &Path,
    c: &Connection,
    work: &Work,
    delivery: &str,
    id: &str,
    citations: &[Value],
) -> Result<Value, String> {
    let binding = targets_for_delivery(c, work, delivery)?
        .into_iter()
        .flatten()
        .find(|t| t["id"] == id)
        .ok_or("原发现不在本次可核对的范围")?;
    let old = discovery_target(
        root,
        c,
        &json!({"targetInsightId":id,"targetRevision":binding["rowRevision"]}),
    )?;
    let original = work_on(c, old["workId"].as_str().ok_or("原事项身份缺失")?)?;
    let scope = discovery::search_scope_on(c, work)?.ok_or("本次调查没有已核对的资料范围")?;
    if work.id != original.id && !eligible(c, &original, &scope)? {
        return Err("原事项范围或用途已变化，未更新原发现".into());
    }
    let old_cites = old["snapshot"]["sourceCitations"]
        .as_array()
        .ok_or("原发现引用缺失")?;
    if !shared_evidence(old_cites, citations) {
        return Err("缺少能与原发现交叉核对的同一事项依据，未自动修订".into());
    }
    Ok(binding)
}
