use super::*;

const MAX_ENTRIES: usize = 128;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Status {
    Available,
    Review,
    ScopeChanged,
    Unavailable,
}

fn entries(value: &Value) -> Result<&[Value], String> {
    if value.is_null() {
        return Ok(&[]);
    }
    value
        .as_array()
        .filter(|rows| rows.len() <= MAX_ENTRIES)
        .map(Vec::as_slice)
        .ok_or_else(|| "共享记忆依赖记录损坏或超出容量".into())
}

fn selected(c: &Connection, work: &str) -> Result<Option<String>, String> {
    c.query_row(
        "SELECT project_id FROM memory_work_scopes WHERE work_id=?1 AND enabled=1",
        [work],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

fn check(root: &Path, c: &Connection, work: &str, value: &Value) -> Result<Status, String> {
    let rows = entries(value)?;
    if rows.is_empty() {
        return Ok(Status::Available);
    }
    let project = selected(c, work)?;
    let mut status = Status::Available;
    for row in rows {
        let id = text(row, "id", 150)?;
        let version = row["version"]
            .as_i64()
            .filter(|v| *v > 0)
            .ok_or("共享记忆版本无效")?;
        let used_project = row["workProjectId"]
            .as_str()
            .ok_or("共享记忆工作范围缺失")?;
        let item_project = row["projectId"].as_str().ok_or("共享记忆项目缺失")?;
        let item = load(c, &id)?;
        if matches!(item.state.as_str(), "forgotten" | "deleting") || body(root, &item).is_err() {
            return Ok(Status::Unavailable);
        }
        if project.as_deref() != Some(used_project)
            || scope(c, used_project).is_err()
            || item.project_id != item_project
            || (!item_project.is_empty() && item_project != used_project)
        {
            status = status.max(Status::ScopeChanged);
        } else if item.state != "active"
            || item.version != version
            || row["kind"] != item.kind
            || row["title"] != item.title
        {
            status = status.max(Status::Review);
        }
    }
    Ok(status)
}

pub(crate) fn status(root: &Path, c: &Connection, work: &str, value: &Value) -> Status {
    check(root, c, work, value).unwrap_or(Status::Unavailable)
}

pub(crate) fn verify(root: &Path, c: &Connection, work: &str, value: &Value) -> Result<(), String> {
    if status(root, c, work, value) == Status::Available {
        Ok(())
    } else {
        Err("共享记忆依据已变化或不可访问，请重新核对并采用修订".into())
    }
}

pub(crate) fn capture(root: &Path, c: &Connection, work: &str, run: &str) -> Result<Value, String> {
    let mut query = c
        .prepare(
            "SELECT body_json FROM agent_records WHERE work_id=?1 AND run_id=?2
         AND kind IN ('sharedMemoryUse','sharedMemoryHistory')
         ORDER BY rowid",
        )
        .map_err(|e| e.to_string())?;
    let audits = query
        .query_map(params![work, run], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut result = Value::Null;
    for audit in audits {
        let raw = audit.map_err(|e| e.to_string())?;
        if raw.len() > 524_288 {
            return Err("共享记忆使用记录超出容量".into());
        }
        let audit: Value = serde_json::from_str(&raw).map_err(|_| "共享记忆使用记录损坏")?;
        let used = audit["items"].as_array().ok_or("共享记忆使用记录缺失")?;
        if used.is_empty() {
            continue;
        }
        let work_project = audit["projectId"].as_str().ok_or("共享记忆工作范围缺失")?;
        let mut rows = Vec::new();
        for row in entries(&audit["items"])? {
            let item = load(c, &text(row, "id", 150)?)?;
            // Existing run receipts hold identity and version only. Read metadata
            // from the current entry, then verify against the recorded version.
            rows.push(
                json!({"id":item.id,"version":row["version"],"kind":row["kind"],
                "projectId":row["projectId"].as_str().unwrap_or(&item.project_id),
                "workProjectId":work_project,"title":item.title}),
            );
        }
        result = merge(&result, &json!(rows))?;
    }
    verify(root, c, work, &result)?;
    Ok(result)
}

pub(crate) fn merge(old: &Value, new: &Value) -> Result<Value, String> {
    let mut rows = entries(old)?.to_vec();
    for row in entries(new)? {
        if !rows.contains(row) {
            rows.push(row.clone());
        }
    }
    if rows.len() > MAX_ENTRIES {
        return Err("共享记忆依赖超出容量，请采用完整修订".into());
    }
    Ok(if rows.is_empty() {
        Value::Null
    } else {
        json!(rows)
    })
}

pub(crate) fn has_entries(value: &Value) -> bool {
    entries(value).map_or(true, |rows| !rows.is_empty())
}

/// Historical assistant prose can carry a decision that retrieval did not
/// choose for the current query. Carry the versions forward with that prose.
pub(crate) fn history_audit<'a>(
    root: &Path,
    c: &Connection,
    work: &str,
    records: impl Iterator<Item = &'a str>,
) -> Result<Option<Value>, String> {
    let mut query = c
        .prepare_cached(
            "SELECT run_id FROM agent_records WHERE id=?1 AND work_id=?2 AND kind='delivery'",
        )
        .map_err(|e| e.to_string())?;
    let mut result = Value::Null;
    for record in records {
        let Some(run) = query
            .query_row(params![record, work], |row| row.get::<_, String>(0))
            .optional()
            .map_err(|e| e.to_string())?
        else {
            continue;
        };
        result = merge(&result, &capture(root, c, work, &run)?)?;
    }
    let rows = entries(&result)?;
    let Some(first) = rows.first() else {
        return Ok(None);
    };
    let items = rows
        .iter()
        .map(|row| {
            json!({"id":row["id"],"version":row["version"],
        "kind":row["kind"],"projectId":row["projectId"]})
        })
        .collect::<Vec<_>>();
    Ok(Some(
        json!({"projectId":first["workProjectId"],"items":items}),
    ))
}
