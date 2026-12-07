use super::*;

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Outcome {
    Found,
    NoFinding,
    Incomplete,
}

pub(super) const GUIDE: &str = "交付时选择 outcome：found 表示已读原文已能确定变化与用户当前事项、期限、规则或反思直接相关（含提醒核对已知风险，若个别条款细节待自查可在正文注明），每条填写 text 与本轮 quoteIds，并可附带 suggestedReplies（0–3 条简短口语化的下一步建议或纠偏回复，如建待办、关联任务、修改规则或补充条件，每条不超过 80 字，不要含内部引用编号；不需要时可省略或填 []）；noFinding 表示查过授权范围后确认已取消/已处理或无值得提醒的联系；incomplete 必须用于用户记录本身明确缺失关键身份或候选归属（尚未核实究竟属于受影响一方还是不受影响一方，导致无法确认变化是否适用于用户），或关键来源未读完/读不到。后两种用 summary 简短说明原因或具体澄清问题，findings 填空数组；本轮已读原文且交付 incomplete 时，必须把支持澄清的本轮 quoteId 填入 summaryQuoteIds 以保留原文定位（其余情况可填 []）。切勿在 summary、text 或 suggestedReplies 中写出 e1:q1 等内部引用编号。不要猜测缺少的事实。";

pub(in crate::agent_work) const SUGGESTED_REPLY_MAX_CHARS: usize = 80;

pub(super) fn conversation(source: &Value) -> Value {
    json!({"currentRequest":source["currentRequest"],"messages":source["messages"],
        "earlierMessagesOmitted":source["earlierMessagesOmitted"]})
}

pub(in crate::agent_work) fn has_internal_quote_id(text: &str) -> bool {
    static PATTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    PATTERN
        .get_or_init(|| {
            regex::Regex::new(r"(?i)(?:^|[^A-Za-z0-9_])e\d+:q\d+(?:$|[^A-Za-z0-9_])")
                .expect("static quote id pattern")
        })
        .is_match(text)
}

pub(super) fn schema() -> Value {
    let mut finding = object(json!({
        "text":{"type":"string","minLength":1,"maxLength":6000},
        "quoteIds":{"type":"array","minItems":1,"maxItems":40,
            "items":{"type":"string","minLength":1,"maxLength":180}}
    }));
    finding["properties"]["suggestedReplies"] = json!({
        "type":"array",
        "maxItems":3,
        "description":"可选：0–3 条贴合本条发现的简短下一步建议或纠偏回复（如建待办、关联任务、修改规则或追问，每条不超过 80 字），不要含 e1:q1 等内部引用编号。",
        "items":{"type":"string","minLength":1,"maxLength":SUGGESTED_REPLY_MAX_CHARS}
    });
    let mut revision = finding.clone();
    revision["properties"]["revises"] = json!({"type":"string","minLength":1,"maxLength":100,"description":"仅用于实质更正同一个事件，填写本次调查提供的原发现编号。"});
    revision["required"]
        .as_array_mut()
        .unwrap()
        .push(json!("revises"));
    object(json!({
        "outcome":{"type":"string","enum":["found","noFinding","incomplete"]},
        "summary":{"type":"string","minLength":1,"maxLength":4000,
            "description":"简短回答问题，或说明为何没有发现、为何还不能下结论。不要在正文写出 e1:q1 等内部引用编号。"},
        "findings":{"type":"array","maxItems":12,"items":{"anyOf":[finding,revision]}},
        "summaryQuoteIds":{
            "type":"array","maxItems":40,
            "description":"支持 summary（尤其是 incomplete 澄清或追问）的本轮 quoteId，用于保持产品原文定位；本轮已读原文且交付 incomplete 时必须非空，其余情况可填 []。",
            "items":{"type":"string","minLength":1,"maxLength":180}
        }
    }))
}

/// Resolve quote IDs once against this run. The stored report stays readable by
/// existing Work, citation, and insight-save paths.
pub(super) fn normalize(
    mut turn: Value,
    catalog: &[quotes::Choice],
    checked_sources: bool,
    require_context_lookup: bool,
) -> Result<Value, String> {
    if turn["report"].is_null() {
        return Ok(turn);
    }
    let input = turn["report"].take();
    crate::model_runtime::validate_capability_arguments(&input, &schema())?;
    let outcome: Outcome =
        serde_json::from_value(input["outcome"].clone()).map_err(|_| "请选择本轮洞察结果")?;
    let summary = input["summary"].as_str().unwrap_or("").trim();
    let findings = input["findings"].as_array().ok_or("发现清单格式无效")?;
    if summary.is_empty() || (outcome == Outcome::Found) == findings.is_empty() {
        return Err(
            "有发现时请填写有依据的发现；没有发现或未查完时请简述原因，保留空的发现清单。".into(),
        );
    }
    if has_internal_quote_id(summary) {
        return Err(
            "summary 正文不要出现 e1:q1 等内部引用编号；请改用自然中文表述，并把原文编号放在 summaryQuoteIds 中。"
                .into(),
        );
    }
    if outcome == Outcome::NoFinding && !checked_sources {
        return Err(
            "本轮还没有读到原文或查明没有命中。请查阅相关资料，或用 incomplete 说明未查完的原因。"
                .into(),
        );
    }
    if outcome == Outcome::NoFinding && require_context_lookup {
        return Err(
            "本次授权范围包含笔记或任务库，尚未在授权范围内查询已有任务、决定或历史反思。请先用 hub_search 短查询后再决定是否交付 noFinding。"
                .into(),
        );
    }
    let summary_citations: Vec<_> = input
        .get("summaryQuoteIds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|id| json!({"quoteId":id}))
        .collect();
    if outcome == Outcome::Incomplete && !catalog.is_empty() && summary_citations.is_empty() {
        return Err(
            "本轮已读原文，交付 incomplete 澄清时请在 summaryQuoteIds 中填入支持该澄清或追问的本轮 quoteId，以便保留原文定位。"
                .into(),
        );
    }
    let findings: Vec<_> = findings
        .iter()
        .map(|finding| {
            let text = finding["text"].as_str().unwrap_or("");
            if has_internal_quote_id(text) {
                return Err(
                    "发现正文不要出现 e1:q1 等内部引用编号；请改用自然中文表述，并把原文编号放在 quoteIds 中。"
                        .into(),
                );
            }
            let citations: Vec<_> = finding["quoteIds"]
                .as_array()
                .ok_or("发现缺少本轮引用")?
                .iter()
                .map(|id| json!({"quoteId":id}))
                .collect();
            let mut stored = json!({"text":finding["text"],"citations":citations});
            if let Some(target) = finding.get("revises") {
                stored["revises"] = target.clone();
            }
            if let Some(raw_replies) = finding.get("suggestedReplies").and_then(Value::as_array) {
                if raw_replies.len() > 3 {
                    return Err("发现的快捷建议不能超过 3 条。".into());
                }
                let mut replies = Vec::new();
                for item in raw_replies {
                    let reply = item.as_str().unwrap_or("").trim();
                    if reply.is_empty() || reply.chars().count() > SUGGESTED_REPLY_MAX_CHARS {
                        return Err(format!(
                            "发现的快捷建议不能为空且不超过 {SUGGESTED_REPLY_MAX_CHARS} 字符。"
                        ));
                    }
                    if has_internal_quote_id(reply) {
                        return Err(
                            "快捷建议不要出现 e1:q1 等内部引用编号；请改用自然中文表述。"
                                .into(),
                        );
                    }
                    let text = reply.to_string();
                    if !replies.contains(&text) {
                        replies.push(text);
                    }
                }
                if !replies.is_empty() {
                    stored["suggestedReplies"] = json!(replies);
                }
            }
            Ok::<_, String>(stored)
        })
        .collect::<Result<_, _>>()?;
    turn["report"] = json!({
        "status":if outcome == Outcome::Incomplete {"insufficientEvidence"} else {"completed"},
        "discoveryOutcome":outcome,"summary":summary,"findings":findings,"nextSteps":[],"questions":[],
        "limitations":[],"waitCondition":"","prose":{"markdown":summary,"citations":summary_citations}
    });
    quotes::resolve(turn, catalog)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_no_finding_requires_an_actual_lookup_but_incomplete_can_stop_immediately() {
        let turn = |outcome| json!({"report":{"outcome":outcome,"summary":"这次没有找到活动日期。","findings":[],"summaryQuoteIds":[]}});
        assert!(normalize(turn("noFinding"), &[], false, false).is_err());
        assert!(normalize(turn("noFinding"), &[], true, true).is_err());
        for (outcome, checked, status) in [
            ("noFinding", true, "completed"),
            ("incomplete", false, "insufficientEvidence"),
        ] {
            let stored = normalize(turn(outcome), &[], checked, false).unwrap();
            let report: Report = serde_json::from_value(stored["report"].clone()).unwrap();
            validate(&report, &[]).unwrap();
            assert_eq!(stored["report"]["status"], status);
            assert_eq!(json!(report)["discoveryOutcome"], outcome);
        }
    }

    #[test]
    fn discovery_rejects_unread_quotes_inconsistent_outcomes_and_generic_completion() {
        let finding = json!({"text":"活动已经改期。","quoteIds":["e99:q1"]});
        let turn = |outcome, findings| json!({"report":{"outcome":outcome,"summary":"活动日期","findings":findings,"summaryQuoteIds":[]}});
        assert!(normalize(turn("found", json!([finding])), &[], true, false)
            .unwrap_err()
            .contains("本轮已读原文"));
        for rejected in [
            turn("found", json!([])),
            turn("noFinding", json!([finding])),
            turn("incomplete", json!([finding])),
            turn("found", json!([{"text":"改期","quoteIds":[]}])),
            turn(
                "found",
                json!([{"text":"改期","reviewRef":"r1","quoteIds":["e1:q1"]}]),
            ),
            json!({"report":{"outcome":"incomplete","summary":"查阅受阻","findings":[],"summaryQuoteIds":[],"completion":null}}),
            json!({"report":{"outcome":"incomplete","summary":"青禾馆闭馆（e1:q1），订单未确认（e2:q1）","findings":[],"summaryQuoteIds":[]}}),
        ] {
            assert!(normalize(rejected, &[], true, false).is_err());
        }
    }

    #[test]
    fn discovery_resolves_summary_quote_ids_and_rejects_internal_quote_ids_in_prose() {
        let excerpt = crate::source_evidence::EvidenceExcerpt {
            locator: crate::source_evidence::EvidenceLocator::Note {
                library_id: "notes".into(),
                document_id: "n1".into(),
                page_id: None,
            },
            title: "场馆通知".into(),
            source_path: "场馆通知.md".into(),
            version: crate::source_evidence::EvidenceVersion::Document("fp1".into()),
            start_char: 0,
            end_char: 12,
            total_chars: 12,
            truncated: false,
            content: "青禾馆周六闭馆检修。".into(),
            facts: Value::Null,
        };
        let catalog = quotes::catalog(&[excerpt.clone()]);
        assert!(normalize(
            json!({"report":{"outcome":"found","summary":"闭馆提醒","findings":[{"text":"青禾馆周六闭馆（e1:q1）","quoteIds":["e1:q1"]}],"summaryQuoteIds":[]}}),
            &catalog,
            true,
            false,
        )
        .is_err());
        assert!(normalize(
            json!({"report":{"outcome":"incomplete","summary":"通知显示青禾馆周六闭馆，请确认预约场馆。","summaryQuoteIds":[],"findings":[]}}),
            &catalog,
            true,
            false,
        )
        .unwrap_err()
        .contains("summaryQuoteIds"));
        let stored = normalize(
            json!({"report":{"outcome":"incomplete","summary":"通知显示青禾馆周六闭馆，请确认预约场馆。","summaryQuoteIds":["e1:q1"],"findings":[]}}),
            &catalog,
            true,
            false,
        )
        .unwrap();
        let report: Report = serde_json::from_value(stored["report"].clone()).unwrap();
        validate(&report, &[excerpt]).unwrap();
        let prose = report.prose.expect("summary prose");
        assert_eq!(prose.citations.len(), 1);
        assert_eq!(prose.citations[0].evidence_id, "e1");
        assert_eq!(prose.citations[0].quote, "青禾馆周六闭馆检修。");
    }

    #[test]
    fn discovery_preserves_optional_suggested_replies_and_rejects_invalid_entries() {
        let excerpt = crate::source_evidence::EvidenceExcerpt {
            locator: crate::source_evidence::EvidenceLocator::Note {
                library_id: "notes".into(),
                document_id: "car".into(),
                page_id: None,
            },
            title: "加油记录".into(),
            source_path: "加油记录.md".into(),
            version: crate::source_evidence::EvidenceVersion::Document("fp2".into()),
            start_char: 0,
            end_char: 24,
            total_chars: 24,
            truncated: false,
            content: "里程 45800 km，距离上次保养已接近 5000 km。".into(),
            facts: Value::Null,
        };
        let catalog = quotes::catalog(&[excerpt.clone()]);
        let stored = normalize(
            json!({"report":{
                "outcome":"found",
                "summary":"车子快到保养里程。",
                "findings":[{
                    "text":"按你设定的 5000 km 间隔，大约还剩 400 km。",
                    "quoteIds":["e1:q1"],
                    "suggestedReplies":["建个周末的保养待办","不对，我改成 7500 km 一保了","建个周末的保养待办"]
                }],
                "summaryQuoteIds":[]
            }}),
            &catalog,
            true,
            false,
        )
        .unwrap();
        let report: Report = serde_json::from_value(stored["report"].clone()).unwrap();
        validate(&report, &[excerpt.clone()]).unwrap();
        assert_eq!(
            report.findings[0].suggested_replies,
            vec!["建个周末的保养待办", "不对，我改成 7500 km 一保了"]
        );
        // Omitting suggestedReplies stays valid for backward compatibility.
        let legacy = normalize(
            json!({"report":{"outcome":"found","summary":"车子快到保养里程。","findings":[{"text":"按你设定的 5000 km 间隔，大约还剩 400 km。","quoteIds":["e1:q1"]}],"summaryQuoteIds":[]}}),
            &catalog,
            true,
            false,
        )
        .unwrap();
        let legacy_report: Report = serde_json::from_value(legacy["report"].clone()).unwrap();
        validate(&legacy_report, &[excerpt]).unwrap();
        assert!(legacy_report.findings[0].suggested_replies.is_empty());
        // Internal quote IDs, overlong (>80 chars), and >3 entries are rejected.
        let exact_max = "保".repeat(SUGGESTED_REPLY_MAX_CHARS);
        assert!(normalize(
            json!({"report":{"outcome":"found","summary":"保养","findings":[{"text":"快到保养里程。","quoteIds":["e1:q1"],"suggestedReplies":[exact_max]}],"summaryQuoteIds":[]}}),
            &catalog,
            true,
            false,
        )
        .is_ok());
        for bad in [
            json!(["参考 e1:q1 建待办"]),
            json!(["参考 E2:Q9 核对"]),
            json!(["保".repeat(SUGGESTED_REPLY_MAX_CHARS + 1)]),
            json!(["一", "二", "三", "四"]),
        ] {
            assert!(normalize(
                json!({"report":{"outcome":"found","summary":"保养","findings":[{"text":"快到保养里程。","quoteIds":["e1:q1"],"suggestedReplies":bad}],"summaryQuoteIds":[]}}),
                &catalog,
                true,
                false,
            )
            .is_err());
        }
    }
}
