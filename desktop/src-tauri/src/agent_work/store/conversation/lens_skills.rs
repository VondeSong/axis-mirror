use super::*;

/// Keep only bounded skill identifiers in the receipt. Availability is resolved for the actual turn.
pub(in crate::agent_work::store) fn names(args: &Value) -> Result<Option<Value>, String> {
    let Some(raw) = args.get("lensSkillNames") else {
        return Ok(None);
    };
    let entries = raw.as_array().ok_or("视角推荐技能须为名称列表")?;
    if entries.len() > 128 {
        return Err("视角推荐技能过多".into());
    }
    let mut names = std::collections::BTreeSet::new();
    for item in entries {
        let name = item.as_str().ok_or("视角推荐技能名称无效")?;
        if name.is_empty()
            || name.len() > 64
            || !name.split('-').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            })
        {
            return Err("视角推荐技能名称无效".into());
        }
        names.insert(name);
    }
    Ok((!names.is_empty()).then(|| json!(names)))
}

pub(super) fn for_turn(
    c: &Connection,
    record_id: &str,
    skills: &crate::hub_capabilities::Session,
) -> Result<Option<Value>, String> {
    let raw: Option<String> = c
        .query_row(
            "SELECT json_extract(body_json,'$.lensSkillNames') FROM agent_records WHERE id=?1 AND kind IN ('userMessage','steering')",
            [record_id],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .flatten();
    let Some(raw) = raw else { return Ok(None) };
    let selected: Vec<String> = serde_json::from_str(&raw).map_err(|_| "视角推荐技能记录损坏")?;
    let catalog = skills.metadata();
    let eligible: Vec<_> = catalog["skills"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|skill| skill["available"] == true && skill["allowImplicitInvocation"] == true)
        .filter_map(|skill| skill["name"].as_str())
        .filter(|name| selected.iter().any(|item| item.as_str() == *name))
        .collect();
    Ok((!eligible.is_empty()).then(|| json!({
        "names":eligible, "guidance":"这个视角推荐了这些可选技能。仅在有助于回答本轮问题时按需采用，也可以全部跳过。"
    })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_work::{store::followups, ui};
    use crate::source_evidence::tests::Fixture;

    #[test]
    fn lens_skills_follow_the_current_message_and_live_catalog() {
        let f = Fixture::new();
        let prompt = "看看近期哪些安排需要调整";
        let created = ui(&f.root, &json!({"action":"create","goal":prompt,"successCriteria":"","anchor":null,"grant":{"libraryIds":[],"notes":[],"readingItemKeys":[]}})).unwrap();
        let id = created["work"]["id"].as_str().unwrap();
        let current = || {
            let work = load(&f.c(), id).unwrap();
            let session =
                crate::hub_capabilities::Session::new(&f.root, Some(work.grant.scope().unwrap()))
                    .unwrap();
            context_for_turn(&f.root, &work, Some(&session)).unwrap().0
        };
        let package = f.root.join("agent-skills/weekly-check");
        std::fs::create_dir_all(package.join("agents")).unwrap();
        std::fs::write(
            package.join("SKILL.md"),
            "---\nname: weekly-check\ndescription: 对照记录\n---\n逐项核对。",
        )
        .unwrap();
        let mut first = json!({"action":"message","id":id,"initialRequest":true,"setLibraryIds":[],"expectedRevision":1,"text":prompt,"clientMessageId":"opening","lensSkillNames":["weekly-check","hub-research","unknown","weekly-check"]});
        ui(&f.root, &first).unwrap();
        let replay = ui(&f.root, &first).unwrap();
        assert_eq!(
            replay["conversation"]["messages"].as_array().unwrap().len(),
            1
        );
        assert_eq!(replay["conversation"]["messages"][0]["skills"], json!([]));
        let model = current();
        assert_eq!(model["currentRequest"], prompt);
        assert_eq!(
            model["lensSkillPreference"]["names"],
            json!(["hub-research", "weekly-check"])
        );
        first["lensSkillNames"] = json!(["hub-statistics"]);
        assert!(ui(&f.root, &first).is_err());

        let follow = json!({"id":id,"text":"这次只看最近一周","deliveryMode":"queue","expectedAuthorizationVersion":replay["work"]["authorizationVersion"],"clientMessageId":"queued-lens","lensSkillNames":["weekly-check","hub-statistics"]});
        followups::save(&f.root, &follow).unwrap();
        followups::save(&f.root, &follow).unwrap();
        std::fs::write(
            package.join("agents/openai.yaml"),
            "policy:\n  allow_implicit_invocation: false\n",
        )
        .unwrap();
        assert!(followups::take_explicit(&f.root, id, &json!({"expectedRunId":null})).unwrap());
        let queued = current();
        assert_eq!(queued["currentRequest"], "这次只看最近一周");
        assert_eq!(
            queued["lensSkillPreference"]["names"],
            json!(["hub-statistics"])
        );
        assert!(!queued.to_string().contains("weekly-check"));
        ui(
            &f.root,
            &json!({"action":"message","id":id,"text":"自由追问","clientMessageId":"plain"}),
        )
        .unwrap();
        assert!(current().get("lensSkillPreference").is_none());
    }
}
