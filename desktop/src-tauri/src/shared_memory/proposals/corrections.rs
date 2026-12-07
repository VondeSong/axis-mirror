//! Candidate extraction is local and uses only user-authored corrections.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

const ONCE: &[&str] = &[
    "仅本次",
    "仅这次",
    "这次先",
    "本次先",
    "临时",
    "救急",
    "特批",
    "豁免",
    "仅此一次",
    "破例",
    "一次性",
    "暂时",
    "只此一次",
    "只限本次",
    "仅这一次",
    "仅限本次",
    "只在本次",
    "只在这次",
    "仅限这次",
    "本次生效",
    "本次例外",
    "这次例外",
    "下不为例",
    "仅今天",
    "仅此次",
    "仅限此次",
    "就这一次",
    "这次不用",
    "本次不用",
    "仅对本次",
    "仅限本轮",
    "仅本轮",
    "one-time",
    "one-off",
    "just this once",
    "this time only",
    "for this occasion only",
];
const PERMANENT: &[&str] = &[
    "记住这条规则",
    "以后都按这个来",
    "后续都按这个来",
    "长期规则",
    "今后统一",
    "今后一律",
    "每次都要",
    "每次都必须",
    "每次必须",
    "以后都要",
    "以后必须",
    "以后都按",
    "今后都要",
    "今后必须",
    "往后都要",
    "一律必须",
    "一律",
    "always include",
    "from now on",
    "going forward",
];
const INTRO: &[&str] = &[
    "用户纠正",
    "更正一下",
    "补充纠正",
    "纠正",
    "更正",
    "修正",
    "长期规则",
    "记住这条规则",
    "以后都按这个来",
    "后续都按这个来",
    "correction",
    "from now on",
];

pub(super) fn temporary(text: &str, exception_field: bool) -> bool {
    let text = text.to_lowercase();
    text.split(['。', '！', '？', '；', '\n', ';'])
        .any(|clause| {
            if !ONCE.iter().any(|marker| clause.contains(marker)) {
                return false;
            }
            // A concrete occurrence stays temporary even inside the exceptions field.
            let concrete = ONCE
                .iter()
                .filter(|marker| marker.chars().count() > 2)
                .any(|marker| clause.contains(marker));
            let general = [
                "如遇",
                "若遇",
                "若需",
                "如需",
                "需要时",
                "方可",
                "必须另行",
                "除非",
                "需单独",
                "应单独",
                "不得沿用",
                "不得升格",
                "不写入长期",
                "不可沿用",
                "不纳入长期",
                "如有",
                "若有",
                "须审批",
                "需审批",
                "需要审批",
                "须由",
                "例外条款",
                "不适用",
                "禁止",
                "不得",
                "不允许",
            ]
            .iter()
            .any(|marker| clause.contains(marker));
            let current = [
                "本次",
                "这次",
                "当前",
                "今天",
                "已获",
                "已批准",
                "同意免",
                "周五",
                "现场特批",
            ]
            .iter()
            .any(|marker| clause.contains(marker));
            let preventive = [
                "不得沿用",
                "不写入长期",
                "不纳入长期",
                "不可沿用",
                "禁止沿用",
                "不得将",
                "不得升格",
            ]
            .iter()
            .any(|marker| clause.trim_start().starts_with(marker));
            current || (!preventive && (!general || (concrete && !exception_field)))
        })
}

fn intro_prefix(lower: &str) -> Option<&'static str> {
    INTRO
        .iter()
        .find(|marker| lower.starts_with(**marker))
        .copied()
}

fn rule(text: &str, is_feedback: bool) -> Option<(&str, bool)> {
    let text = text.trim();
    if temporary(text, false) {
        return None;
    }
    let lower = text.to_ascii_lowercase();
    if [
        "别记住",
        "不要记住",
        "不用记住",
        "不用长期",
        "并非长期",
        "不是长期",
        "不要长期",
        "不再一律",
    ]
    .iter()
    .any(|marker| text.contains(marker))
    {
        return None;
    }
    let lasting = PERMANENT.iter().any(|marker| lower.contains(marker));
    let prefix = intro_prefix(&lower);
    if !is_feedback && !lasting && prefix.is_none() {
        return None;
    }
    let body = prefix
        .map(|marker| text[marker.len()..].trim_start_matches(['：', ':', '，', ',', '。', ' ']))
        .unwrap_or(text)
        .trim_end_matches(['。', '！', '!', ' ']);
    (!body.is_empty() && body.chars().count() <= 1800).then_some((body, lasting))
}

fn work_current(c: &Connection, project: &str, work: &str, authorization: i64) -> bool {
    c.query_row("SELECT EXISTS(SELECT 1 FROM agent_works w LEFT JOIN memory_work_scopes s ON s.work_id=w.id
        WHERE w.id=?1 AND w.authorization_version=?2 AND w.state!='revoked' AND COALESCE(s.project_id,'')=?3)",
        params![work,authorization,project], |r| r.get(0)).unwrap_or(false)
}

pub(super) fn available(root: &Path, c: &Connection, project: &str, source: &Value) -> bool {
    let Some(sources) = source["records"].as_array().filter(|rows| !rows.is_empty()) else {
        return false;
    };
    sources.iter().all(|record| {
        let (Some(work), Some(auth), Some(id), Some(fingerprint)) = (
            record["workId"].as_str(), record["authorizationVersion"].as_i64(),
            record["recordId"].as_str(), record["contentHash"].as_str(),
        ) else { return false };
        if !work_current(c, project, work, auth) {
            return false;
        }
        let raw: rusqlite::Result<String> = if let Some(insight) = record["insightId"].as_str() {
            if !crate::agent_work::insights::correction_available(root, c, work, insight, id) {
                return false;
            }
            c.query_row("SELECT body_json FROM insight_events WHERE operation_id=?1 AND insight_id=?2",
                params![id,insight], |r| r.get(0))
        } else if record["goal"] == true {
            c.query_row("SELECT json_object('text',goal) FROM agent_works WHERE id=?1", [work], |r| r.get(0))
        } else {
            c.query_row("SELECT body_json FROM agent_records WHERE id=?1 AND work_id=?2
                AND kind IN ('userMessage','userDecision','steering') AND json_extract(body_json,'$.author')='user'",
                params![id,work], |r| r.get(0))
        };
        raw.is_ok_and(|text| hash(text.as_bytes()) == fingerprint)
    })
}

struct Group {
    body: String,
    applicability: String,
    exceptions: String,
    lasting: bool,
    records: Vec<Value>,
}

pub(in crate::shared_memory) fn extract(root: &Path, args: &Value) -> Result<Value, String> {
    write(root, |c| {
        let project = match args["projectId"].as_str() {
            Some(id) => id.to_owned(),
            None => c.query_row("SELECT COALESCE(s.project_id,'') FROM insights i JOIN agent_works w ON w.id=i.owner_work_id
                LEFT JOIN memory_work_scopes s ON s.work_id=w.id WHERE i.id=?1 AND w.state!='revoked'",
                [args["insightId"].as_str()], |r| r.get(0)).map_err(|_| "这条洞察当前不可访问")?,
        };
        scope(c, &project)?;
        let mut query = c.prepare("WITH works AS (
            SELECT w.id,w.goal,w.authorization_version FROM agent_works w LEFT JOIN memory_work_scopes s ON s.work_id=w.id
            WHERE w.state!='revoked' AND COALESCE(s.project_id,'')=?1
        )
        SELECT w.id,w.authorization_version,i.id,e.operation_id,e.body_json,0 FROM works w
            JOIN insights i ON i.owner_work_id=w.id JOIN insight_events e ON e.insight_id=i.id
            WHERE e.kind='insightFeedback' AND json_extract(e.body_json,'$.kind')='correction'
            AND NOT EXISTS(SELECT 1 FROM insight_events x WHERE x.insight_id=i.id AND x.kind='insightWithdrawFeedback'
                AND json_extract(x.body_json,'$.feedbackId')=e.operation_id)
        UNION ALL SELECT w.id,w.authorization_version,NULL,r.id,r.body_json,0 FROM works w
            JOIN agent_records r ON r.work_id=w.id LEFT JOIN agent_runs u ON u.id=r.run_id
            WHERE r.kind IN ('userMessage','userDecision','steering') AND json_extract(r.body_json,'$.author')='user'
            AND COALESCE(json_extract(r.body_json,'$.scopeOnly'),0)=0
            AND (r.kind!='steering' OR u.authorization_version=w.authorization_version)
            AND NOT EXISTS(SELECT 1 FROM insight_events x WHERE x.kind='insightContinue'
                AND json_extract(x.body_json,'$.messageId')=r.id)
        UNION ALL SELECT w.id,w.authorization_version,NULL,w.id||'-goal',json_object('text',w.goal),1 FROM works w
            WHERE NOT EXISTS(SELECT 1 FROM agent_records r WHERE r.work_id=w.id AND r.kind='userMessage'
                AND json_extract(r.body_json,'$.initialRequest')=1)
        ORDER BY 1,3,4").map_err(|e| e.to_string())?;
        let rows = query
            .query_map([&project], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, bool>(5)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut groups = BTreeMap::<(String, String, String), Group>::new();
        let mut excluded = 0;
        for row in rows {
            let (work, auth, insight, id, raw, goal) = row.map_err(|e| e.to_string())?;
            let value: Value = serde_json::from_str(&raw).map_err(|_| "用户纠正记录损坏")?;
            let Some(text) = value["text"].as_str() else {
                continue;
            };
            let field = |key: &str| {
                value
                    .get(key)
                    .map(|v| condition(key, v))
                    .transpose()
                    .map(Option::unwrap_or_default)
            };
            let (applicability, exceptions) = (field("applicability")?, field("exceptions")?);
            if let Some(insight) = &insight {
                if !crate::agent_work::insights::correction_available(root, c, &work, insight, &id)
                {
                    continue;
                }
                if temporary(text, false)
                    || temporary(&applicability, false)
                    || temporary(&exceptions, true)
                {
                    excluded += 1;
                    continue;
                }
            } else if intro_prefix(&text.trim().to_ascii_lowercase()).is_some()
                && temporary(text, false)
            {
                excluded += 1;
                continue;
            }
            let Some((body, lasting)) = rule(text, insight.is_some()) else {
                continue;
            };
            // Ignore whitespace/case variation without merging differing numbers,
            // subjects, units or negations into one proposed rule.
            let normalized = body
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
            let group = groups
                .entry((normalized, applicability.clone(), exceptions.clone()))
                .or_insert_with(|| Group {
                    body: body.into(),
                    applicability,
                    exceptions,
                    lasting: false,
                    records: Vec::new(),
                });
            group.lasting |= lasting;
            group.records.push(
                json!({"workId":work,"authorizationVersion":auth,"insightId":insight,
                "recordId":id,"goal":goal,"contentHash":hash(raw.as_bytes())}),
            );
        }
        let mut created = 0;
        let mut full = false;
        let now = chrono::Utc::now().timestamp_millis();
        let pending = list(root, c, &project)?;
        let mut count = pending.len();
        for (identity, group) in groups {
            let mut works = BTreeMap::<&str, BTreeSet<&str>>::new();
            let mut feedback = Vec::new();
            for record in &group.records {
                let insights = works.entry(record["workId"].as_str().unwrap()).or_default();
                if let Some(insight) = record["insightId"].as_str() {
                    insights.insert(insight);
                    feedback.push(record["recordId"].as_str().unwrap());
                }
            }
            let repeats: usize = works.values().map(|insights| insights.len().max(1)).sum();
            if !group.lasting && repeats < 2 {
                continue;
            }
            let topic = format!(
                "correction-{}",
                &hash(json!(identity).to_string().as_bytes())[..32]
            );
            let memory = format!(
                "hm-{}",
                &hash(format!("{project}\0{topic}").as_bytes())[..32]
            );
            let version = match load(c, &memory) {
                Ok(item) if matches!(item.state.as_str(), "forgotten" | "deleting") => continue,
                Ok(item) => item.version,
                Err(_) => 0,
            };
            let id = format!(
                "mp-{}",
                &hash(
                    json!([project, topic, group.records])
                        .to_string()
                        .as_bytes()
                )[..32]
            );
            let exists: bool = c
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM memory_proposals WHERE id=?1)",
                    [&id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            if exists {
                continue;
            }
            let old = pending
                .iter()
                .find(|item| item["candidate"]["topicKey"] == topic);
            if count >= 50 && old.is_none() {
                full = true;
                continue;
            }
            if let Some(old) = old {
                c.execute(
                    "UPDATE memory_proposals SET state='superseded' WHERE id=?1",
                    [old["id"].as_str()],
                )
                .map_err(|e| e.to_string())?;
            } else {
                count += 1;
            }
            let source = json!({"origin":"historyCorrection","records":group.records,"workIds":works.keys().collect::<Vec<_>>(),
                "insightIds":works.values().flatten().collect::<BTreeSet<_>>(),"feedbackIds":feedback,
                "occurrenceCount":group.records.len(),"independentCount":repeats,"proposedAt":now});
            let body = json!({"topicKey":topic,"title":group.body.chars().take(60).collect::<String>(),"kind":"rule","body":group.body,
                "applicability":if group.applicability.is_empty() {"适用于纠正中明确的对象与场景。"} else {&group.applicability},
                "exceptions":if group.exceptions.is_empty() {"不得沿用一次性特批或临时豁免。"} else {&group.exceptions},
                "reason":if group.lasting {"用户明确提出长期用法，请确认适用范围。"} else {"同一纠正出现在多处，请确认能否归纳为长期规则。"}});
            rule_check("rule", &body, "")?;
            c.execute(
                "INSERT INTO memory_proposals VALUES(?1,?2,?3,?4,?5,?6,'awaitingConfirmation',?7)",
                params![
                    id,
                    memory,
                    project,
                    version,
                    body.to_string(),
                    source.to_string(),
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
            created += 1;
        }
        Ok(
            json!({"created":created,"excludedTemporary":excluded,"full":full,"eligibleForRecall":false}),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::temporary;

    #[test]
    fn current_exception_takes_precedence_over_preventive_prefix() {
        let text = "不得沿用旧规，但项目 X 这次特批免测，仅本次生效";
        assert!(temporary(text, false));
        assert!(temporary(text, true));
        assert!(!temporary("不得沿用一次性特批", false));
    }
}
