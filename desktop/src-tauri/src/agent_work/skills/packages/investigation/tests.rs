use super::*;
use crate::agent_work::{runner, tests::create, Control};
use crate::source_evidence::tests::Fixture;

fn investigation() -> (Fixture, String, String) {
    let f = Fixture::new();
    f.note("notes", "current", "PRIVATE_NOTE_SENTINEL");
    let work_id = create(&f, false);
    let run = "skill-draft-test-run";
    let work = store::claim(&f.root, &work_id, run).unwrap();
    for (i, operation) in [
        "outline",
        "search",
        "read",
        "links",
        "changes",
        "analyzeFiles",
    ]
    .iter()
    .enumerate()
    {
        let request = json!({"operation":operation,"stepId":format!("step-{i}"),
            "query":"PRIVATE_QUERY_SENTINEL","path":"C:\\Private\\Note.md"});
        store::record(&f.root, run, "toolCall", &request).unwrap();
        store::tool_results::capture(
            &f.root,
            &work_id,
            run,
            &request,
            &json!({
                "text":"PRIVATE_BODY_SENTINEL","quote":"PRIVATE_QUOTE_SENTINEL"
            }),
        )
        .unwrap();
    }
    let report: runner::Report = serde_json::from_value(
        json!({"status":"completed","summary":"PRIVATE_REPORT_SENTINEL",
        "findings":[],"nextSteps":[],"questions":[],"limitations":[],"waitCondition":""}),
    )
    .unwrap();
    store::publish(
        &f.root,
        &work,
        run,
        &report,
        &[],
        &[],
        &json!([]),
        &Value::Null,
        &Control::default(),
    )
    .unwrap();
    (f, work_id, run.into())
}

#[test]
fn investigation_draft_uses_only_ordered_tool_names_and_registers_after_review() {
    let (f, work, run) = investigation();
    let args = json!({"action":"skillPackageInvestigationDraft","workId":work,"runId":run});
    let draft = crate::agent_work::ui(&f.root, &args).unwrap();
    let document = draft["document"].as_str().unwrap();
    assert_eq!(draft["previewOnly"], true);
    assert!(!document.contains("PRIVATE_"));
    assert!(!document.contains("Private"));
    assert!(!document.contains("analyzeFiles"));
    for (i, tool) in [
        "hub_outline",
        "hub_search",
        "hub_read",
        "hub_links",
        "hub_changes",
    ]
    .iter()
    .enumerate()
    {
        assert!(document
            .lines()
            .any(|line| line.starts_with(&format!("{}. ", i + 1)) && line.contains(tool)));
    }
    assert!(sources(&f.c()).unwrap().is_empty());
    let mut request = json!({"action":"skillPackageSaveInvestigationDraft","workId":work,"runId":run,
        "draftToken":draft["draftToken"],"document":document.replace("调查取证方法","审阅后的取证方法"),
        "clientRequestId":"reviewed-investigation-draft"});
    assert!(crate::agent_work::ui(&f.root, &request).is_err());
    request["confirmed"] = json!(true);
    let mut bad = request.clone();
    bad["document"] = json!(document.replace(
        &format!(
            "investigation-{}",
            &draft["draftToken"].as_str().unwrap()[..12]
        ),
        "hub-research"
    ));
    assert!(crate::agent_work::ui(&f.root, &bad)
        .unwrap_err()
        .contains("同名"));
    bad["document"] = json!("x".repeat(65_537));
    assert!(crate::agent_work::ui(&f.root, &bad)
        .unwrap_err()
        .contains("64 KiB"));
    let saved = crate::agent_work::ui(&f.root, &request).unwrap();
    assert_eq!(saved["source"]["mode"], "draft");
    assert_eq!(saved["skill"]["title"], "审阅后的取证方法");
    assert_eq!(
        crate::agent_work::ui(&f.root, &request).unwrap()["source"]["packageId"],
        saved["source"]["packageId"]
    );
    assert_eq!(sources(&f.c()).unwrap().len(), 1);
    let mut conflicting = request.clone();
    conflicting["document"] = json!(format!("{document}\n用户编辑的另一版"));
    assert!(crate::agent_work::ui(&f.root, &conflicting).is_err());
    let name = saved["skill"]["name"].as_str().unwrap();
    let mut catalog = Catalog::discover(&f.root).unwrap();
    assert_eq!(
        catalog.skills[name].metadata()["requiredTools"],
        json!([
            "hub_outline",
            "hub_search",
            "hub_read",
            "hub_links",
            "hub_changes"
        ])
    );
    assert!(catalog.load(name, &format!("${name}")).is_ok());
}

#[test]
fn investigation_draft_rejects_revocation_between_preview_and_save() {
    let (f, work, run) = investigation();
    let args = json!({"action":"skillPackageInvestigationDraft","workId":work,"runId":run});
    let draft = crate::agent_work::ui(&f.root, &args).unwrap();
    store::revoke(&f.root, &work).unwrap();
    assert!(!crate::agent_work::ui(&f.root, &args)
        .unwrap_err()
        .contains("PRIVATE_"));
    assert!(crate::agent_work::ui(
        &f.root,
        &json!({"action":"skillPackageSaveInvestigationDraft","workId":work,
        "runId":run,"draftToken":draft["draftToken"],"document":draft["document"],
        "clientRequestId":"revoked-draft","confirmed":true})
    )
    .is_err());
    assert!(sources(&f.c()).unwrap().is_empty());
}
