//! Exploratory measurements, never completion authority or a UX pass verdict.
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::time::Instant;

const MAX_USAGE_EVENTS: usize = 64;

pub(super) fn parts(value: &Value) -> Value {
    Value::Object(
        value
            .as_object()
            .into_iter()
            .flatten()
            .map(|(key, value)| (key.clone(), json!(value.to_string().len())))
            .collect(),
    )
}

pub(super) fn fingerprints(value: &Value) -> Value {
    Value::Object(
        value
            .as_object()
            .into_iter()
            .flatten()
            .map(|(key, value)| {
                (
                    key.clone(),
                    json!(format!(
                        "{:x}",
                        Sha256::digest(value.to_string().as_bytes())
                    )),
                )
            })
            .collect(),
    )
}

// `total` is thread cumulative; `last` describes the last provider request,
// not this Hub turn. Unknown baselines and counter regressions stay unknown.
pub(super) fn token_delta(current: &Value, previous: Option<&Value>, resumed: bool) -> Value {
    let mut fields = Map::new();
    for key in [
        "inputTokens",
        "cachedInputTokens",
        "outputTokens",
        "totalTokens",
        "reasoningOutputTokens",
    ] {
        let before = if resumed {
            previous.and_then(|v| v["total"][key].as_u64())
        } else {
            Some(0)
        };
        let delta = current["total"][key]
            .as_u64()
            .zip(before)
            .and_then(|(a, b)| a.checked_sub(b));
        fields.insert(key.into(), json!(delta));
    }
    let uncached = fields["inputTokens"]
        .as_u64()
        .zip(fields["cachedInputTokens"].as_u64())
        .and_then(|(total, cached)| total.checked_sub(cached));
    fields.insert("uncachedInputTokens".into(), json!(uncached));
    Value::Object(fields)
}

pub(super) struct Measurement {
    start: Instant,
    initial: Value,
    tools: Vec<Value>,
    omitted_tools: usize,
    usage_events: Vec<Value>,
    omitted_usage_events: usize,
    repeated: BTreeMap<String, Value>,
    seen: HashSet<(String, String)>,
    provider: Map<String, Value>,
    first_feedback: Option<u128>,
    event_count: usize,
    event_ms: u128,
}

pub(super) fn classify_budget_outcome(outcome: &Result<Value, String>) -> &'static str {
    match outcome {
        Ok(_) => "ok",
        Err(error) if error.starts_with("INSIGHT_INPUT_BUDGET:") => {
            if error.contains("去缓存输入超过") {
                "budgetUncachedInputExceeded"
            } else if error.contains("去缓存输入用量未知") {
                "budgetUncachedInputUnknown"
            } else if error.contains("工具范围或步数") {
                "budgetToolBoundary"
            } else {
                "budgetOther"
            }
        }
        Err(_) => "failed",
    }
}

pub(super) fn classify_terminal_state(result: &Result<Value, String>) -> &'static str {
    match result {
        Ok(_) => "succeeded",
        Err(_) => classify_budget_outcome(result),
    }
}

impl Measurement {
    pub(super) fn new(input: &str, material: &Value, tools: &Value, instructions: &str) -> Self {
        Self {
            start: Instant::now(),
            initial: json!({"inputUtf8Bytes":input.len(),
            "materialUtf8Bytes":material.to_string().len(), "materialValueUtf8Bytes":parts(material),
            "toolSchemaUtf8Bytes":tools.to_string().len(), "instructionUtf8Bytes":instructions.len(),
            "scope":"Hub payloads before adapter wrapping; field values exclude JSON keys and delimiters"}),
            tools: Vec::new(),
            omitted_tools: 0,
            usage_events: Vec::new(),
            omitted_usage_events: 0,
            repeated: BTreeMap::new(),
            seen: HashSet::new(),
            provider: Map::new(),
            first_feedback: None,
            event_count: 0,
            event_ms: 0,
        }
    }

    pub(super) fn observe_usage(
        &mut self,
        event: &'static str,
        usage: &Value,
        delta: &Value,
        outcome: &Result<Value, String>,
        started: Instant,
    ) {
        let seq = self.usage_events.len() + self.omitted_usage_events + 1;
        if self.usage_events.len() >= MAX_USAGE_EVENTS {
            // Keep the budget decision or completion even if earlier updates fill the window.
            self.usage_events.remove(0);
            self.omitted_usage_events += 1;
        }
        let at = started.duration_since(self.start).as_millis();
        self.usage_events.push(json!({
            "seq": seq,
            "hostMs": at,
            "event": event,
            "toolCountSoFar": self.tools.len() + self.omitted_tools,
            "totalInputTokens": usage["total"]["inputTokens"].as_u64(),
            "totalCachedInputTokens": usage["total"]["cachedInputTokens"].as_u64(),
            "totalOutputTokens": usage["total"]["outputTokens"].as_u64(),
            "totalReasoningOutputTokens": usage["total"]["reasoningOutputTokens"].as_u64(),
            "lastInputTokens": usage["last"]["inputTokens"].as_u64(),
            "lastCachedInputTokens": usage["last"]["cachedInputTokens"].as_u64(),
            "lastOutputTokens": usage["last"]["outputTokens"].as_u64(),
            "lastReasoningOutputTokens": usage["last"]["reasoningOutputTokens"].as_u64(),
            "turnInputTokens": delta["inputTokens"].as_u64(),
            "turnCachedInputTokens": delta["cachedInputTokens"].as_u64(),
            "turnUncachedInputTokens": delta["uncachedInputTokens"].as_u64(),
            "budgetOutcome": classify_budget_outcome(outcome),
        }));
    }

    pub(super) fn observe(
        &mut self,
        kind: &str,
        request: &Value,
        result: &Result<Value, String>,
        started: Instant,
    ) {
        let at = started.duration_since(self.start).as_millis();
        let elapsed = started.elapsed().as_millis();
        if kind == "timing" {
            if let Some(stage) = request["stage"].as_str().filter(|s| {
                matches!(
                    *s,
                    "processReady"
                        | "protocolReady"
                        | "threadReady"
                        | "inputSent"
                        | "firstEventObserved"
                        | "completed"
                )
            }) {
                let value = json!({"adapter":request,"hostObservedMs":at});
                if stage == "completed" {
                    self.provider.insert(stage.into(), value);
                } else {
                    self.provider.entry(stage).or_insert(value);
                }
            }
        }
        // A real tool request or nonempty public message/summary is feedback;
        // fixed activity labels and empty completion markers are excluded.
        if kind == "tool"
            || (kind == "event"
                && request["text"]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty()))
        {
            self.first_feedback.get_or_insert(at);
        }
        if kind == "event" {
            self.event_count += 1;
            self.event_ms += elapsed;
        }
        if kind != "tool" {
            return;
        }
        if self.tools.len() >= 128 {
            self.omitted_tools += 1;
            return;
        }
        let output = result.as_ref().ok();
        for key in ["quoteCatalog", "businessActionRecords", "knowledgeRules"] {
            if let Some(value) = output.and_then(|v| v.get(key)) {
                let serialized = value.to_string();
                let hash = format!("{:x}", Sha256::digest(serialized.as_bytes()));
                let duplicate = self.seen.contains(&(key.into(), hash.clone()));
                self.seen.insert((key.into(), hash)); // At most 3 * 128 entries.
                let entry = self.repeated.entry(key.into()).or_insert(
                    json!({"count":0,"utf8Bytes":0,"repeatedCount":0,"repeatedUtf8Bytes":0}),
                );
                for (field, amount) in [
                    ("count", 1),
                    ("utf8Bytes", serialized.len() as u64),
                    ("repeatedCount", u64::from(duplicate)),
                    (
                        "repeatedUtf8Bytes",
                        if duplicate {
                            serialized.len() as u64
                        } else {
                            0
                        },
                    ),
                ] {
                    entry[field] = json!(entry[field].as_u64().unwrap_or(0) + amount);
                }
            }
        }
        self.tools.push(json!({"callId":request["callId"],"tool":request["tool"],"hostStartMs":at,
            "hostHandlingMs":elapsed,"queueMs":null,"executionOnlyMs":null,
            "outcome":if result.is_err(){"hostError"}else if output.is_some_and(|v|v.get("error").is_some() || v["accepted"]==false){"rejected"}else{"returned"},
            "outputUtf8Bytes":output.map(|v|v.to_string().len()), "outputValueUtf8Bytes":output.map(parts)}));
    }

    pub(super) fn finish(
        &self,
        work: &str,
        run: &str,
        reuse: Value,
        usage: &Value,
        previous: Option<&Value>,
        resumed: bool,
        succeeded: bool,
        terminal_state: &'static str,
        terminal_stage: &'static str,
    ) -> Value {
        let mut value = json!({"schemaVersion":1,"workId":work,"runId":run,"clock":"host-process Instant since context prepared, before provider invocation",
            "runtimeReturnedMs":self.start.elapsed().as_millis(),"runtimeSucceeded":succeeded,
            "terminalState":terminal_state,"terminalStage":terminal_stage,
            "phase":"before final host publication", "firstFeedbackHostMs":self.first_feedback,
            "uiSubmitMs":null,"uiAcceptMs":null,"uiFirstFeedbackMs":null,"uiUsefulMs":null,"uiDoneMs":null,
            "publishCommitMs":null,"uiRenderMs":null,"initialContext":self.initial,
            "tools":self.tools,"omittedTools":self.omitted_tools,"usageEvents":self.usage_events,
            "omittedUsageEvents":self.omitted_usage_events,"repeatedToolFields":self.repeated,
            "publicEventHandling":{"count":self.event_count,"totalMs":self.event_ms,"scope":"stream persistence plus notify; not UI visibility"},
            "provider":self.provider,"reuse":reuse,"providerUsageTotal":usage["total"],
            "providerUsageLastRequest":usage["last"],"turnTokens":token_delta(usage,previous,resumed),
            "tokenScope":"thread cumulative delta with same-thread baseline, or total for a new thread",
            "cost":null,"formalGatePassed":false});
        while value.to_string().len() > 48_000 {
            if value["tools"].as_array_mut().unwrap().pop().is_some() {
                value["omittedTools"] = json!(value["omittedTools"].as_u64().unwrap() + 1);
            } else if value["usageEvents"].as_array_mut().unwrap().len() > 1 {
                value["usageEvents"].as_array_mut().unwrap().remove(0);
                value["omittedUsageEvents"] =
                    json!(value["omittedUsageEvents"].as_u64().unwrap() + 1);
            } else {
                break;
            }
        }
        value
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn measurement_survives_real_store_and_activity_projection() {
        use crate::agent_work::{store, Grant};
        use crate::source_evidence::EvidenceLocator;
        let f = crate::obsidian_edit::tests::Fixture::new();
        let doc = f.seed("Measurement.md", "合成材料");
        let anchor = EvidenceLocator::Note {
            library_id: "notes".into(),
            document_id: doc,
            page_id: None,
        };
        let id = store::create(
            &f.root,
            "测量".into(),
            "只读".into(),
            anchor.clone(),
            Grant {
                notes: vec![anchor],
                ..Default::default()
            },
        )
        .unwrap();
        store::claim(&f.root, &id, "measurement-run").unwrap();
        let mut m = Measurement::new("合成", &json!({}), &json!([]), "");
        for (stage, ms) in [
            ("processReady", 10),
            ("protocolReady", 30),
            ("threadReady", 50),
        ] {
            m.observe(
                "timing",
                &json!({"stage":stage,"elapsedMs":ms}),
                &Ok(Value::Null),
                Instant::now(),
            );
            m.observe(
                "timing",
                &json!({"stage":stage,"elapsedMs":999}),
                &Ok(Value::Null),
                Instant::now(),
            );
        }
        let report = m.finish(
            &id,
            "measurement-run",
            json!({"reason":"noPreviousSession"}),
            &Value::Null,
            None,
            false,
            false,
            "failed",
            "providerTurn",
        );
        store::record(&f.root, "measurement-run", "nativeMeasurement", &report).unwrap();
        let view = store::view(&f.root, &id).unwrap();
        assert_eq!(view["activity"][0]["measurement"], report);
        assert!(view["activity"][0]["measurement"]["turnTokens"]["inputTokens"].is_null());
        assert_eq!(
            report["provider"]["processReady"]["adapter"]["elapsedMs"],
            10
        );
        assert_eq!(
            report["provider"]["protocolReady"]["adapter"]["elapsedMs"],
            30
        );
        assert_eq!(
            report["provider"]["threadReady"]["adapter"]["elapsedMs"],
            50
        );
        assert!(report["firstFeedbackHostMs"].is_null());
        assert!(report["provider"].get("inputSent").is_none());
    }
    #[test]
    fn token_measurement_preserves_unknown_baselines_and_counter_regressions() {
        let usage = json!({"total":{"inputTokens":100,"cachedInputTokens":60,"outputTokens":8},"last":{"inputTokens":12}});
        assert_eq!(token_delta(&usage, None, false)["uncachedInputTokens"], 40);
        assert!(token_delta(&usage, None, true)["inputTokens"].is_null());
        let prior = json!({"total":{"inputTokens":70,"cachedInputTokens":50,"outputTokens":10}});
        let delta = token_delta(&usage, Some(&prior), true);
        assert_eq!(delta["inputTokens"], 30);
        assert_eq!(delta["uncachedInputTokens"], 20);
        assert!(delta["outputTokens"].is_null());
        assert!(
            token_delta(&json!({"total":{"inputTokens":5}}), None, false)["cachedInputTokens"]
                .is_null()
        );
    }
    #[test]
    fn measurement_counts_utf8_repeated_payloads_and_excludes_empty_feedback() {
        let mut m = Measurement::new("中文", &json!({"source":"中文"}), &json!([]), "规则");
        m.observe(
            "event",
            &json!({"text":""}),
            &Ok(Value::Null),
            Instant::now(),
        );
        assert!(m.first_feedback.is_none());
        for _ in 0..2 {
            m.observe(
                "tool",
                &json!({"tool":"hub_read","callId":"a"}),
                &Ok(json!({"quoteCatalog":["中文"]})),
                Instant::now(),
            );
        }
        let report = m.finish(
            "w",
            "r",
            json!({}),
            &Value::Null,
            None,
            false,
            true,
            "succeeded",
            "completed",
        );
        assert_eq!(report["initialContext"]["inputUtf8Bytes"], 6);
        assert_eq!(
            report["repeatedToolFields"]["quoteCatalog"]["repeatedCount"],
            1
        );
        assert_eq!(
            report["repeatedToolFields"]["quoteCatalog"]["repeatedUtf8Bytes"],
            10
        );
        assert!(report["uiDoneMs"].is_null());
        assert!(!report["firstFeedbackHostMs"].is_null());
        for _ in 0..130 {
            m.observe("tool", &json!({}), &Err("cancelled".into()), Instant::now());
        }
        assert_eq!(m.tools.len(), 128);
        assert_eq!(m.omitted_tools, 4);
    }
}

#[cfg(test)]
#[test]
fn cn06b_resumed_observation_subtracts_baseline_and_keeps_partial_measurement() {
    let previous = json!({"total":{"inputTokens":34686,"cachedInputTokens":0,"outputTokens":171,"totalTokens":34857,"reasoningOutputTokens":37}});
    let current = json!({"total":{"inputTokens":204786,"cachedInputTokens":146816,"outputTokens":929,"totalTokens":205715},"last":{"inputTokens":59000,"totalTokens":59500}});
    let delta = token_delta(&current, Some(&previous), true);
    assert_eq!(delta["inputTokens"], 170100);
    assert_eq!(delta["uncachedInputTokens"], 23284);
    assert_eq!(delta["outputTokens"], 758);
    let m = Measurement::new("", &json!({}), &json!([]), "");
    let report = m.finish(
        "work",
        "failed-run",
        json!({}),
        &current,
        Some(&previous),
        true,
        false,
        "failed",
        "usage",
    );
    assert_eq!(report["turnTokens"], delta);
    assert_eq!(report["providerUsageTotal"]["inputTokens"], 204786);
    assert_eq!(report["terminalState"], "failed");
    assert_eq!(report["terminalStage"], "usage");
    assert_eq!(
        token_delta(&current, Some(&current), true)["inputTokens"],
        0
    );
    assert!(
        token_delta(&json!({"total":{"inputTokens":20}}), Some(&current), true)["inputTokens"]
            .is_null()
    );
}

#[cfg(test)]
#[test]
fn redacted_per_request_usage_events_record_budget_stop_and_success_without_private_text() {
    let mut m = Measurement::new(
        "PRIVATE_NOTE_BODY_DO_NOT_LEAK",
        &json!({"title":"PRIVATE_TITLE"}),
        &json!([]),
        "PRIVATE_RULE",
    );
    let u1 = json!({"total":{"inputTokens":16000,"cachedInputTokens":0,"outputTokens":40,"reasoningOutputTokens":5},"last":{"inputTokens":16000,"cachedInputTokens":0,"outputTokens":40,"reasoningOutputTokens":5}});
    let d1 = token_delta(&u1, None, false);
    m.observe_usage("usage", &u1, &d1, &Ok(Value::Null), Instant::now());
    let u2 = json!({"total":{"inputTokens":79272,"cachedInputTokens":43904,"outputTokens":280,"reasoningOutputTokens":21},"last":{"inputTokens":18196,"cachedInputTokens":13568,"outputTokens":51,"reasoningOutputTokens":21}});
    let d2 = token_delta(&u2, None, false);
    let err: Result<Value, String> = Err(
        "INSIGHT_INPUT_BUDGET: 已报告的去缓存输入超过本轮软阈值，已停止观察 (PRIVATE_ERROR_DETAIL)"
            .into(),
    );
    m.observe_usage("usage", &u2, &d2, &err, Instant::now());
    let failed = m.finish(
        "work-fail",
        "run-fail",
        json!({"resumed":false}),
        &u2,
        None,
        false,
        false,
        classify_terminal_state(&err),
        "usage",
    );
    assert_eq!(failed["runtimeSucceeded"], false);
    assert_eq!(failed["terminalState"], "budgetUncachedInputExceeded");
    assert_eq!(failed["terminalStage"], "usage");
    assert_eq!(failed["usageEvents"].as_array().unwrap().len(), 2);
    assert_eq!(failed["usageEvents"][0]["turnUncachedInputTokens"], 16000);
    assert_eq!(failed["usageEvents"][0]["budgetOutcome"], "ok");
    assert_eq!(failed["usageEvents"][1]["totalInputTokens"], 79272);
    assert_eq!(failed["usageEvents"][1]["totalCachedInputTokens"], 43904);
    assert_eq!(failed["usageEvents"][1]["turnUncachedInputTokens"], 35368);
    assert_eq!(failed["usageEvents"][1]["lastInputTokens"], 18196);
    assert_eq!(failed["usageEvents"][1]["lastCachedInputTokens"], 13568);
    assert_eq!(
        failed["usageEvents"][1]["budgetOutcome"],
        "budgetUncachedInputExceeded"
    );
    let serialized = failed.to_string();
    for secret in [
        "PRIVATE_NOTE_BODY_DO_NOT_LEAK",
        "PRIVATE_TITLE",
        "PRIVATE_RULE",
        "PRIVATE_ERROR_DETAIL",
    ] {
        assert!(!serialized.contains(secret));
    }

    let ok_res: Result<Value, String> = Ok(Value::Null);
    let mut m_ok = Measurement::new("", &json!({}), &json!([]), "");
    let u_ok = json!({"total":{"inputTokens":79543,"cachedInputTokens":66048,"outputTokens":425},"last":{"inputTokens":19900,"cachedInputTokens":16500,"outputTokens":95}});
    let d_ok = token_delta(&u_ok, None, false);
    m_ok.observe_usage("completed", &u_ok, &d_ok, &ok_res, Instant::now());
    let succeeded = m_ok.finish(
        "work-ok",
        "run-ok",
        json!({"resumed":false}),
        &u_ok,
        None,
        false,
        true,
        classify_terminal_state(&ok_res),
        "completed",
    );
    assert_eq!(succeeded["runtimeSucceeded"], true);
    assert_eq!(succeeded["terminalState"], "succeeded");
    assert_eq!(succeeded["terminalStage"], "completed");
    assert_eq!(
        succeeded["usageEvents"][0]["turnUncachedInputTokens"],
        13495
    );
    assert_eq!(succeeded["usageEvents"][0]["budgetOutcome"], "ok");
}

#[cfg(test)]
#[test]
fn usage_window_retains_the_budget_stop_when_full() {
    let mut m = Measurement::new("", &json!({}), &json!([]), "");
    for _ in 0..MAX_USAGE_EVENTS {
        m.observe_usage(
            "usage",
            &Value::Null,
            &Value::Null,
            &Ok(Value::Null),
            Instant::now(),
        );
    }
    let usage = json!({"total":{"inputTokens":42001,"cachedInputTokens":10000}});
    let delta = token_delta(&usage, None, false);
    let stop = Err("INSIGHT_INPUT_BUDGET: 已报告的去缓存输入超过本轮软阈值".into());
    m.observe_usage("usage", &usage, &delta, &stop, Instant::now());
    let report = m.finish(
        "work",
        "run",
        Value::Null,
        &usage,
        None,
        false,
        false,
        classify_terminal_state(&stop),
        "usage",
    );
    let events = report["usageEvents"].as_array().unwrap();
    assert_eq!(events.len(), MAX_USAGE_EVENTS);
    assert_eq!(report["omittedUsageEvents"], 1);
    assert_eq!(events[0]["seq"], 2);
    let terminal = events.last().unwrap();
    assert_eq!(terminal["seq"], MAX_USAGE_EVENTS + 1);
    assert_eq!(terminal["turnUncachedInputTokens"], 32001);
    assert_eq!(terminal["budgetOutcome"], report["terminalState"]);
}

#[cfg(test)]
#[test]
fn failed_budget_run_persists_redacted_usage_events_accessible_after_store_fail() {
    use crate::agent_work::{store, Grant};
    use crate::source_evidence::EvidenceLocator;
    let f = crate::obsidian_edit::tests::Fixture::new();
    let doc = f.seed("PrivateSecretDoc.md", "PRIVATE_BODY_SECRET_TOKEN_9981");
    let anchor = EvidenceLocator::Note {
        library_id: "notes".into(),
        document_id: doc,
        page_id: None,
    };
    let id = store::create(
        &f.root,
        "PRIVATE_GOAL_SECRET".into(),
        "只读".into(),
        anchor.clone(),
        Grant {
            notes: vec![anchor],
            ..Default::default()
        },
    )
    .unwrap();
    let work = store::claim(&f.root, &id, "budget-fail-run").unwrap();
    let mut m = Measurement::new(
        "PRIVATE_PROMPT_TEXT",
        &json!({"title":"PRIVATE_DOC_TITLE"}),
        &json!([]),
        "PRIVATE_INSTRUCTIONS",
    );
    let samples = [
        (16_000u64, 0u64, 16_000u64, 0u64, Ok(Value::Null)),
        (34_200, 14_000, 18_200, 14_000, Ok(Value::Null)),
        (
            79_272,
            43_904,
            18_196,
            13_568,
            Err("INSIGHT_INPUT_BUDGET: 已报告的去缓存输入超过本轮软阈值，已停止观察".into()),
        ),
    ];
    let mut last_usage = Value::Null;
    let mut final_res: Result<Value, String> = Ok(Value::Null);
    for (ti, tc, li, lc, outcome) in samples {
        let u = json!({
            "total":{"inputTokens":ti,"cachedInputTokens":tc,"outputTokens":100,"reasoningOutputTokens":10,"totalTokens":ti+100},
            "last":{"inputTokens":li,"cachedInputTokens":lc,"outputTokens":40,"reasoningOutputTokens":5,"totalTokens":li+40}
        });
        let d = token_delta(&u, None, false);
        m.observe_usage("usage", &u, &d, &outcome, Instant::now());
        last_usage = u;
        final_res = outcome;
    }
    let report = m.finish(
        &id,
        "budget-fail-run",
        json!({"resumed":false}),
        &last_usage,
        None,
        false,
        final_res.is_ok(),
        classify_terminal_state(&final_res),
        "usage",
    );
    store::record(&f.root, "budget-fail-run", "nativeMeasurement", &report).unwrap();
    store::fail(&f.root, &work, "budget-fail-run", &final_res.unwrap_err()).unwrap();

    let view = store::view(&f.root, &id).unwrap();
    let saved = &view["activity"][0]["measurement"];
    assert_eq!(saved["runtimeSucceeded"], false);
    assert_eq!(saved["terminalState"], "budgetUncachedInputExceeded");
    assert_eq!(saved["terminalStage"], "usage");
    let events = saved["usageEvents"].as_array().unwrap();
    assert_eq!(events.len(), 3);
    assert_eq!(events[0]["turnUncachedInputTokens"], 16_000);
    assert_eq!(events[1]["turnUncachedInputTokens"], 20_200);
    assert_eq!(events[2]["turnUncachedInputTokens"], 35_368);
    assert_eq!(events[2]["budgetOutcome"], "budgetUncachedInputExceeded");
    let dumped = saved.to_string();
    for secret in [
        "PRIVATE_BODY_SECRET_TOKEN_9981",
        "PRIVATE_GOAL_SECRET",
        "PRIVATE_PROMPT_TEXT",
        "PRIVATE_DOC_TITLE",
        "PRIVATE_INSTRUCTIONS",
        "PrivateSecretDoc",
    ] {
        assert!(!dumped.contains(secret), "private text leaked: {secret}");
    }
}
