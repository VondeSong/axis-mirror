//! Only allowlisted operation identities are projected out of a delivered run.
use super::*;

fn trace(
    root: &Path,
    c: &Connection,
    work_id: &str,
    run_id: &str,
) -> Result<(String, Vec<&'static str>), String> {
    let work = store::load(c, work_id).map_err(|_| "调查事项当前不可访问")?;
    if work.state != "completed" || work.active_run.is_some() {
        return Err("请从已完成且当前可访问的调查交付提炼技能".into());
    }
    let unavailable = "调查交付已变化或来源当前不可访问，请重新核对";
    let context = store::report_save_context_on(root, c, &work).map_err(|_| unavailable)?;
    if context["runId"] != run_id || context["report"]["status"] != "completed" {
        return Err(unavailable.into());
    }
    let delivery: (String, i64) = c
        .query_row(
            "SELECT r.id,r.rowid FROM agent_records r JOIN agent_runs u ON u.id=r.run_id
         WHERE r.work_id=?1 AND r.run_id=?2 AND r.kind='delivery' AND u.state='completed'
           AND u.authorization_version=?3 ORDER BY r.rowid DESC LIMIT 1",
            params![work_id, run_id, work.authorization_version],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| unavailable)?;
    let mut q = c.prepare(
        "SELECT json_extract(call.body_json,'$.operation'),json_extract(call.body_json,'$.name')
         FROM agent_records call WHERE call.work_id=?1 AND call.run_id=?2 AND call.kind='toolCall'
           AND call.rowid<?3 AND EXISTS (
             SELECT 1 FROM agent_records result WHERE result.work_id=call.work_id AND result.run_id=call.run_id
               AND result.kind IN ('toolResult','evidence') AND result.rowid>call.rowid AND result.rowid<?3
               AND json_extract(result.body_json,'$._hubTrace.callId')=json_extract(call.body_json,'$.stepId')
               AND json_extract(result.body_json,'$._hubTrace.authorizationVersion')=?4
               AND json_extract(result.body_json,'$._hubTrace.late')=0
               AND json_extract(result.body_json,'$.error') IS NULL
               AND json_extract(result.body_json,'$.isError') IS NOT 1)
         ORDER BY call.rowid"
    ).map_err(|_| unavailable)?;
    let rows = q
        .query_map(
            params![work_id, run_id, delivery.1, work.authorization_version],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
        )
        .map_err(|_| unavailable)?;
    let mut tools = Vec::new();
    for row in rows {
        let (operation, name) = row.map_err(|_| unavailable)?;
        let tool = match (operation.as_str(), name.as_deref()) {
            ("outline", _) => "hub_outline",
            ("search", _) => "hub_search",
            ("read", _) => "hub_read",
            ("links", _) => "hub_links",
            ("changes", _) => "hub_changes",
            ("capability", Some("hub_search_notes")) => "hub_search_notes",
            ("capability", Some("hub_read_note")) => "hub_read_note",
            _ => continue,
        };
        if tools.last() != Some(&tool) {
            tools.push(tool);
        }
    }
    if tools.is_empty() {
        return Err("这次交付没有可提炼的资料取证步骤".into());
    }
    let token = hash(
        &json!([
            work_id,
            run_id,
            work.revision,
            work.authorization_version,
            delivery.0,
            tools
        ])
        .to_string(),
    );
    Ok((token, tools))
}

fn draft(token: &str, tools: &[&str]) -> String {
    let required = tools.iter().copied().fold(Vec::new(), |mut unique, tool| {
        if !unique.contains(&tool) {
            unique.push(tool);
        }
        unique
    });
    let mut document = format!(
        "---\nname: investigation-{}\ndescription: 按调查取证步骤核对资料、反例和结论的适用范围。\nmetadata:\n  hub:\n    title: 调查取证方法\n    required-tools:\n",
        &token[..12]
    );
    for tool in required {
        document.push_str(&format!("      - {tool}\n"));
    }
    document.push_str("---\n\n## 分步排查\n\n");
    for (index, tool) in tools.iter().enumerate() {
        let step = match *tool {
            "hub_outline" => "浏览获准资料的目录或章节，定位应核对的位置。",
            "hub_search" | "hub_search_notes" => {
                "用本次问题的关键词查找资料，同时尝试相反表述和替代解释。"
            }
            "hub_read" | "hub_read_note" => "回到命中位置读取原文，核对上下文、版本和限制条件。",
            "hub_links" => "顺着关联核对上下游依据，区分独立证据和重复引用。",
            "hub_changes" => "按时间和版本检查变化，确认变化是否涉及本次结论。",
            _ => unreachable!("trace only yields allowlisted tools"),
        };
        document.push_str(&format!("{}. {step}（`{tool}`）\n", index + 1));
    }
    document.push_str("\n## 反例与例外\n\n- 用不同来源或表述寻找反例，记下仍有冲突的证据。\n- 核对结论的对象、时间范围、版本和适用条件，单独说明例外。\n- 缺少直接依据时列出待核对项，按当前授权重新取证。\n");
    document
}

pub(super) fn preview(root: &Path, args: &Value) -> Result<Value, String> {
    let work = text(args, "workId", 150)?;
    let run = text(args, "runId", 150)?;
    let permit = crate::library_runtime::cached_read_permit(root)?;
    let c = crate::source_evidence::open_read_database(root)?;
    c.execute_batch("BEGIN DEFERRED")
        .map_err(|e| e.to_string())?;
    let (token, tools) = trace(root, &c, &work, &run)?;
    let document = draft(&token, &tools);
    super::super::parse(&document, "", None)?;
    c.execute_batch("COMMIT").map_err(|e| e.to_string())?;
    permit.checkpoint()?;
    Ok(json!({"draftToken":token,"document":document,"previewOnly":true}))
}

fn file(content: &str, kind: &str) -> Value {
    json!({"bytes":content.len(),"sha256":hash(content),"encoding":"utf8","content":content,"kind":kind,"readable":false})
}

pub(super) fn save(root: &Path, args: &Value) -> Result<Value, String> {
    if args["confirmed"] != true {
        return Err("请先审阅并确认保存技能草稿".into());
    }
    let work = text(args, "workId", 150)?;
    let run = text(args, "runId", 150)?;
    let document = args["document"]
        .as_str()
        .filter(|text| text.len() <= super::super::MAX_DOCUMENT)
        .ok_or("SKILL.md 必须是 UTF-8 文本且不超过 64 KiB")?;
    let (key, fingerprint) = client(args)?;
    let files = json!({
        "SKILL.md":file(document, "instructions"),
        "agents/openai.yaml":file("policy:\n  allow_implicit_invocation: false\n", "policy"),
    });
    let (skill, _) = inspection::assess(&files)?;
    if !skill.unavailable.is_empty() {
        return Err(format!(
            "请检查草稿中的技能依赖：{}",
            skill.unavailable.join("；")
        ));
    }
    let catalog = Catalog::discover(root)?;
    let id = store::write(root, |c| {
        let (token, _) = trace(root, c, &work, &run)?;
        if args["draftToken"] != token {
            return Err("调查交付已变化，请重新生成并审阅草稿".into());
        }
        if maintenance::request(c, &key)?.is_some() {
            return Err("该请求身份已属于另一项方法包操作".into());
        }
        if let Some(id) = duplicate(c, &key, &fingerprint)? {
            return Ok(id);
        }
        let all = sources(c)?;
        if all.len() >= 32 {
            return Err("已达32个登记技能包上限".into());
        }
        if catalog.skills.contains_key(&skill.name) || all.iter().any(|s| s["name"] == skill.name) {
            return Err("同名技能已存在，请在草稿中使用其他名称".into());
        }
        let id = format!("package-{}", crate::random_url_safe(18));
        let value = version_from_files(&id, &skill.name, &files)?;
        save_version(
            c,
            &value,
            skill.name.len() + key.len() + fingerprint.len() + 512,
        )?;
        c.execute(
            "INSERT INTO agent_skill_source_revisions VALUES(?1,1,?2,'','draft',?3,?4,?5,?6,?7)",
            params![
                id,
                skill.name,
                value["id"].as_str(),
                value["content"]["sourceFingerprint"].as_str(),
                key,
                fingerprint,
                store::stamp()
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(id)
    })?;
    detail(root, &id, None)
}

#[cfg(test)]
mod tests;
