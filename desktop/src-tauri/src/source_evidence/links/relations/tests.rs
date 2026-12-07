use super::*;
use crate::source_evidence::tests::Fixture;

fn reader(f: &Fixture, notes: Vec<EvidenceLocator>) -> EvidenceReader {
    EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_notes(notes)
            .unwrap(),
    )
}

#[test]
fn links_follow_authored_paths_in_both_directions_without_exposing_unshared_notes() {
    let f = Fixture::new();
    let start = note("notes", "周会/周五", None);
    let pack = note("notes", "清单/打包", None);
    let delivery = note("notes", "周会/送货", None);
    f.note("notes","周会/周五","[[送货#进度|货到了吗]]，[查看清单](../清单/打包.md)。\n\n私密 [[薪水]]。提到会议室。\n\n`[[会议室]]`\n\n```md\n[[会议室]]\n```");
    f.note("notes", "周会/送货", "等周五确认。");
    f.note("notes", "清单/打包", "[[周会/周五]]");
    f.note("notes", "会议室", "没有引用");
    f.note("notes", "薪水", "只在私下讨论。[[周会/周五]]");
    let r = reader(
        &f,
        vec![
            start.clone(),
            pack.clone(),
            delivery.clone(),
            note("notes", "会议室", None),
        ],
    );
    let result = r.links(&json!({"locator":start})).unwrap();
    let rows = result["relations"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    for (way, loc) in [
        ("outgoing", &pack),
        ("outgoing", &delivery),
        ("incoming", &pack),
    ] {
        let item = rows
            .iter()
            .find(|i| i["direction"] == way && i["locator"] == json!(loc))
            .unwrap();
        let version = serde_json::from_value(item["version"].clone()).unwrap();
        assert_eq!(r.read(loc, 0, 100, Some(&version)).unwrap().locator, *loc);
    }
    assert!(!result.to_string().contains("薪水"));
    assert!(!result.to_string().contains("会议室"));
    assert_eq!(result["bodyRead"], false);
    assert_eq!(result["coverage"]["finished"], true);
    assert!(r
        .links(&json!({"locator":note("notes","薪水",None)}))
        .is_err());
}

#[test]
fn continuation_tracks_authorization_and_source_edits_and_ambiguous_aliases_are_skipped() {
    let f = Fixture::new();
    for (id, text) in [
        ("a", "[[b]] [[c]] [[快递]]"),
        ("b", "内容"),
        ("c", "内容"),
        ("一/同名", "内容"),
        ("二/同名", "内容"),
    ] {
        f.note("notes", id, text);
    }
    f.c().execute_batch("INSERT INTO obsidian_aliases(space_id,document_id,alias,normalized_alias) VALUES ('notes','一/同名','快递','快递'),('notes','二/同名','快递','快递')").unwrap();
    let a = note("notes", "a", None);
    let r = reader(
        &f,
        vec![
            a.clone(),
            note("notes", "b", None),
            note("notes", "c", None),
            note("notes", "一/同名", None),
        ],
    );
    let first = r
        .links(&json!({"locator":a,"limit":1,"direction":"outgoing"}))
        .unwrap();
    let args = json!({"locator":a,"limit":1,"direction":"outgoing","cursor":first["nextCursor"]});
    let next = r.links(&args).unwrap();
    assert_eq!(first["relations"][0]["locator"]["documentId"], "b");
    assert_eq!(next["relations"][0]["locator"]["documentId"], "c");
    assert!(next["nextCursor"].is_null());
    assert!(reader(&f, vec![a.clone(), note("notes", "c", None)])
        .links(&args)
        .is_err());
    f.note("notes", "a", "[[b]]");
    assert!(r.links(&args).is_err());
    assert!(r.links(&json!({"locator":a,"limit":0})).is_err());
}

#[test]
fn craft_direct_containment_requires_grants_at_both_ends() {
    let f = Fixture::new();
    let body="<page id=\"child\" title=\"明天的安排\">\n<content>\n一个电话\n</content>\n<page id=\"grand\" title=\"通话记录\">\n<content>\n已送达\n</content>\n</page>\n</page>\n<page id=\"private\" title=\"私人地址\">\n<content>\n私有\n</content>\n</page>";
    f.c().execute("INSERT INTO documents(space_id,id,title,path,markdown,indexed_at,content_hash,provider) VALUES('craft','doc','未授权根标题','root',?1,1,'v1','craft')",[body]).unwrap();
    let child = note("craft", "doc", Some("child"));
    let grand = note("craft", "doc", Some("grand"));
    let r = reader(&f, vec![child.clone(), grand.clone()]);
    for (start, end, way, title) in [
        (&child, &grand, "outgoing", "通话记录"),
        (&grand, &child, "incoming", "明天的安排"),
    ] {
        let result = r.links(&json!({"locator":start})).unwrap();
        assert_eq!(result["relations"].as_array().unwrap().len(), 1);
        assert_eq!(result["relations"][0]["locator"], json!(end));
        assert_eq!(result["relations"][0]["title"], title);
        assert_eq!(result["relations"][0]["direction"], way);
        assert!(!result.to_string().contains("私人地址"));
        assert!(!result.to_string().contains("未授权根标题"));
    }
}

#[test]
fn embedded_task_has_a_source_only_if_the_origin_note_is_also_permitted() {
    let f = Fixture::new();
    f.note("notes", "周末采购", "# 周末采购\n- [ ] 买鸡蛋\n");
    let whole = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec!["notes".into()], vec![]).unwrap(),
    );
    let task = whole
        .search(EvidenceKind::Task, "买鸡蛋", 1)
        .unwrap()
        .candidates
        .remove(0)
        .locator;
    let args = json!({"locator":task});
    let found = whole.links(&args).unwrap();
    assert_eq!(
        found["relations"][0]["locator"],
        json!(note("notes", "周末采购", None))
    );
    assert_eq!(found["relations"][0]["relation"], "taskOrigin");
    let scoped = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_sources(vec![task])
            .unwrap(),
    );
    assert!(scoped.links(&args).unwrap()["relations"]
        .as_array()
        .unwrap()
        .is_empty());
}

#[test]
fn an_empty_page_can_resume_an_incoming_scan_without_skipping_later_sources() {
    let f = Fixture::new();
    let anchor = note("notes", "路线", None);
    f.note("notes", "路线", "周末出门的路线。");
    for i in 0..BACKLINK_SCAN_PAGE {
        f.note("notes", &format!("a{i:03}"), "买菜的记录。");
    }
    f.note("notes", "z", "周六出门先看看 [[路线]]。");
    let r = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec!["notes".into()], vec![]).unwrap(),
    );
    let first = r
        .links(&json!({"locator":anchor,"direction":"incoming"}))
        .unwrap();
    assert_eq!(first["relations"], json!([]));
    assert_eq!(first["coverage"]["finished"], false);
    let last = r
        .links(&json!({"locator":anchor,"direction":"incoming","cursor":first["nextCursor"]}))
        .unwrap();
    assert_eq!(
        last["relations"][0]["locator"],
        json!(note("notes", "z", None))
    );
    assert!(last["nextCursor"].is_null());
}
