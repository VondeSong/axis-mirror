use super::*;
use crate::agent_work::insights::ui;
use crate::source_evidence::tests::Fixture;

fn loc(key: &str) -> Value {
    json!({"kind":"note","libraryId":"notes","documentId":key,"pageId":null})
}

#[test]
fn a_shared_document_or_the_same_words_in_an_unrelated_document_do_not_bind_an_event() {
    let cite =
        |document: &str, quote: &str| json!({"excerpt":{"locator":loc(document)},"quote":quote});
    let original = [cite("plans", "东馆周六上午青少年活动，预约 A68。")];
    assert!(!shared_evidence(
        &original,
        &[cite("plans", "东馆周日下午老年活动，预约 A69。")]
    ));
    assert!(!shared_evidence(
        &original,
        &[cite("other", "东馆周六上午青少年活动，预约 A68。")]
    ));
    assert!(shared_evidence(
        &original,
        &[cite("plans", "青少年活动，预约 A68。")]
    ));
}

fn prepare(f: &Fixture, op: &str, clue: &str, target: Option<&Value>) -> Value {
    let mut args = json!({"action":"insightDiscoveryPrepare","operationId":op,"question":"这些变更影响哪些安排？",
        "searchScope":{"libraryIds":["notes"]},"changeClues":[{"kind":"added","locator":loc(clue)}]});
    if let Some(t) = target {
        args["id"] = t["workId"].clone();
        args["expectedRevision"] = t["workRevision"].clone();
        args["targetInsightId"] = t["id"].clone();
        args["targetRevision"] = t["rowRevision"].clone();
    }
    ui(&f.root, &args).unwrap()
}

fn investigate(
    f: &Fixture,
    p: &Value,
    run: &str,
    read: &[&str],
    finding: Option<(&str, Option<&str>)>,
) -> Value {
    let id = p["workId"].as_str().unwrap();
    let work = store::claim(&f.root, id, run).unwrap();
    let mut reads = 0usize;
    runner::investigate(&f.root,&work,run,&Control::default(),|_,_|{
        if let Some(source)=read.get(reads) {
            reads += 1;
            return Ok(json!({"rationale":"核对原文","requests":[{"operation":"read","locator":loc(source),"startChar":0,"maxChars":1000,"expectedVersion":null}],"report":null}));
        }
        let report=if let Some((text,prior))=finding {
            let mut row=json!({"text":text,"quoteIds":(1..=read.len()).map(|i|format!("e{i}:q1")).collect::<Vec<_>>()});
            if let Some(prior)=prior{row["revises"]=json!(prior);}
            json!({"outcome":"found","summary":text,"findings":[row]})
        } else {json!({"outcome":"noFinding","summary":"转载没有改变原安排。","findings":[]})};
        Ok(json!({"rationale":"","requests":[],"report":report}))
    }).unwrap();
    ui(&f.root, &json!({"action":"insightDiscoveryRead","id":id})).unwrap()
}

fn write_request(v: &Value, op: &str, target: Option<&Value>) -> Value {
    let origin = &v["results"]["origin"];
    let mut request = json!({"action":"insightImport","id":v["workId"],"operationId":op,"deliveryRecordId":origin["deliveryRecordId"],
        "deliveryHash":origin["deliveryHash"],"findingPointer":"/report/findings/0","confirmDependencies":true});
    if let Some(t) = target {
        request["action"] = json!("insightUpdate");
        request["insightId"] = t["id"].clone();
        request["expectedRevision"] = t["rowRevision"].clone();
        request["reviewOutcome"] = json!("revise");
    }
    request
}

#[test]
fn automatic_batches_replay_reposts_and_revise_only_the_same_original_event() {
    let f = Fixture::new();
    f.note(
        "notes",
        "booking",
        "我的东馆周六读书会有预约，预约编号为 BE8。",
    );
    f.note("notes", "notice", "东馆通知，周六读书会改至周日上午。");
    f.note(
        "notes",
        "repost",
        "邻里群转发：东馆通知，周六读书会改至周日上午。",
    );
    f.note(
        "notes",
        "correction",
        "东馆再次更正，预约编号 BE8 的读书会改到周日下午。",
    );
    f.note(
        "notes",
        "other",
        "东馆青少年读书会周日上午照常，预约编号 KC9。",
    );
    let first = prepare(&f, "batch-first", "notice", None);
    let v = investigate(
        &f,
        &first,
        "original-run",
        &["booking", "notice"],
        Some(("我的东馆读书会改至周日上午。", None)),
    );
    let item = ui(&f.root, &write_request(&v, "save-first", None)).unwrap()["item"].clone();
    let id = item["id"].as_str().unwrap();
    f.note("private", "private-notice", "东馆周六有一场活动。");
    let private=ui(&f.root,&json!({"action":"insightDiscoveryPrepare","operationId":"private-batch","question":"哪场活动有变动？",
        "searchScope":{"libraryIds":["private"]},"changeClues":[{"kind":"added","locator":{"kind":"note","libraryId":"private","documentId":"private-notice","pageId":null}}]})).unwrap();
    assert!(private["config"]["comparisonTargets"].is_null());
    let second = prepare(&f, "batch-again", "repost", None);
    assert_eq!(second["config"]["comparisonTargets"][0]["id"], id);
    let none = investigate(&f, &second, "repost-run", &["repost", "booking"], None);
    assert_eq!(none["discoveryOutcome"], "noFinding");
    let repeat = prepare(&f, "batch-repeat", "repost", None);
    let v = investigate(
        &f,
        &repeat,
        "repeat-run",
        &["notice", "booking"],
        Some(("我的东馆读书会改至周日上午。", None)),
    );
    let reused = ui(&f.root, &write_request(&v, "save-repeat", None)).unwrap();
    assert_eq!(reused["existingOrigin"], true);
    assert_eq!(reused["item"]["headRevision"], 1);
    assert_eq!(reused["item"]["id"], id);
    let other = prepare(&f, "batch-other", "other", None);
    let wrong = investigate(
        &f,
        &other,
        "wrong-run",
        &["other"],
        Some(("青少年读书会照常。", Some(id))),
    );
    assert_eq!(
        wrong["results"]["candidates"][0]["eligibility"],
        "unavailable"
    );
    assert!(ui(&f.root, &write_request(&wrong, "never-merge", None)).is_err());
    let independent = prepare(&f, "batch-independent", "other", None);
    let v = investigate(
        &f,
        &independent,
        "independent-run",
        &["other"],
        Some(("青少年读书会照常。", None)),
    );
    let other = ui(&f.root, &write_request(&v, "different-event", None)).unwrap()["item"].clone();
    assert_ne!(other["id"], id);

    // More than the recent-window size, all in the same scope and genuinely
    // linked to a different source. A direct match must precede that window.
    let c = f.c();
    c.execute_batch("BEGIN").unwrap();
    for i in 0..101 {
        let key = format!("other-{i}");
        c.execute("INSERT INTO insights SELECT ?1,owner_work_id,head_revision,row_revision,body_json,created_at,updated_at+1 FROM insights WHERE id=?2",params![key,other["id"].as_str()]).unwrap();
        c.execute("INSERT INTO insight_revisions SELECT ?1,revision,snapshot_json,created_at FROM insight_revisions WHERE insight_id=?2",params![key,other["id"].as_str()]).unwrap();
    }
    c.execute_batch("COMMIT").unwrap();
    drop(c);
    let late = prepare(&f, "batch-late-repost", "repost", None);
    assert!(!late["config"]["comparisonTargets"]
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["id"] == id));
    let v = investigate(
        &f,
        &late,
        "late-repost-run",
        &["booking", "notice"],
        Some(("我的东馆读书会改至周日上午。", None)),
    );
    let reused = ui(&f.root, &write_request(&v, "old-repeat", None)).unwrap();
    assert_eq!(reused["item"]["id"], id);
    assert_eq!(reused["item"]["headRevision"], 1);
    let p = prepare(&f, "batch-changed", "booking", None);
    let targets = p["config"]["comparisonTargets"].as_array().unwrap();
    assert_eq!(targets[0]["id"], id);
    assert!(targets.len() <= 8);
    let changed = "我的东馆读书会改到周日下午。";
    let proposal = investigate(
        &f,
        &p,
        "proposal-run",
        &["booking", "correction"],
        Some((changed, Some(id))),
    );
    let binding = proposal["results"]["candidates"][0]["reviewTarget"].clone();
    assert_eq!(binding["id"], id);
    assert!(ui(&f.root, &write_request(&proposal, "wrong-work", None)).is_err());
    let original = prepare(&f, "check-in-owner", "correction", Some(&binding));
    assert_eq!(original["workId"], first["workId"]);
    assert_eq!(original["turnAttempted"], false);
    let reviewed = investigate(
        &f,
        &original,
        "compare-run",
        &["booking", "correction"],
        Some((changed, Some(id))),
    );
    assert_eq!(reviewed["turnAttempted"], true);
    assert_eq!(
        reviewed["results"]["candidates"][0]["reviewTarget"]["id"],
        id
    );
    let apply = write_request(&reviewed, "revision-receipt", Some(&binding));
    let saved = ui(&f.root, &apply).unwrap();
    assert_eq!(saved["item"]["id"], id);
    assert_eq!(saved["item"]["headRevision"], 2);
    assert_eq!(ui(&f.root, &apply).unwrap()["replayed"], true);
    assert_eq!(
        ui(
            &f.root,
            &json!({"action":"insightDetail","insightId":id,"revision":1})
        )
        .unwrap()["snapshot"]["text"],
        item["snapshot"]["text"]
    );
    assert_eq!(
        ui(&f.root, &json!({"action":"insightDetail","insightId":id})).unwrap()["snapshot"]["text"],
        changed
    );
}
