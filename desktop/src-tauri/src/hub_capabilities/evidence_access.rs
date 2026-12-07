use super::*;
use crate::source_evidence::{
    default_read_chars, read_schema, search, EvidenceVersion, MAX_RESULTS,
};

pub(super) fn tools() -> [Value; 2] {
    let spec = |name: &str, description: &str, properties: Value, required: Value| {
        json!({"name":name,"description":description,
            "inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false},
            "annotations":{"title":name,"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}})
    };
    let search_schema = search::schema();
    let read_schema = read_schema();
    [
        spec(
            "hub_search",
            search::DESCRIPTION,
            search_schema["properties"].clone(),
            search_schema["required"].clone(),
        ),
        spec(
            "hub_read",
            "按当前授权和 locator 读取原文、状态或已提取的附件片段。返回来源路径、版本与字符区间。核对搜索候选时传 expectedVersion，续读可直接使用 next；来源变化需重新检索。原文来自本地缓存。",
            read_schema["properties"].clone(),
            read_schema["required"].clone(),
        ),
    ]
}

pub(super) fn search(reader: &EvidenceReader, args: &Value) -> Result<Value, String> {
    let request: search::SearchRequest =
        serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
    serde_json::to_value(request.run(reader, MAX_RESULTS)?).map_err(|e| e.to_string())
}

pub(super) fn read(
    reader: &EvidenceReader,
    args: &Value,
) -> Result<(EvidenceLocator, Value), String> {
    let locator: EvidenceLocator =
        serde_json::from_value(args["locator"].clone()).map_err(|_| "来源定位无效")?;
    let version: Option<EvidenceVersion> =
        serde_json::from_value(args["expectedVersion"].clone()).map_err(|_| "证据版本无效")?;
    let start =
        usize::try_from(args["startChar"].as_u64().unwrap_or(0)).map_err(|_| "读取起点无效")?;
    let max_chars = args["maxChars"]
        .as_u64()
        .map_or_else(default_read_chars, |v| v as usize);
    if start > 0 && version.is_none() {
        return Err("按位置读取原文时请提供候选或前一页的 expectedVersion".into());
    }
    let excerpt = reader.read(&locator, start, max_chars, version.as_ref())?;
    let next = (excerpt.end_char < excerpt.total_chars).then(|| json!({"locator":locator,"expectedVersion":excerpt.version,"startChar":excerpt.end_char,"maxChars":max_chars}));
    let mut result = json!(excerpt);
    result["next"] = json!(next);
    Ok((locator, result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source_evidence::tests::Fixture;

    #[test]
    fn ordinary_evidence_search_paginates_sources_and_read_binds_each_excerpt() {
        let f = Fixture::new();
        f.note("notes", "shopping", "ShoppingMarker 周六去买菜");
        f.note("notes", "market", "ShoppingMarker 周日菜市休息");
        f.note("private", "hidden", "ShoppingMarker private-note");
        f.reading("private-reading", "ShoppingMarker private-reading-body");
        f.c()
            .execute_batch(
                "UPDATE libraries SET enabled=0 WHERE id='private';
            INSERT INTO documents(space_id,id,title,path,markdown,indexed_at,content_hash,provider)
            VALUES('craft','list','清单','Root','待办',1,'hash','craft');
            INSERT INTO craft_task_blocks(space_id,document_id,block_id,title,completed,source_hash)
            VALUES('craft','list','buy','ShoppingMarker 记得带菜篮',0,'hash');",
            )
            .unwrap();
        f.index();
        let mut host = Session::new(&f.root, None).unwrap();
        let page = host
            .call(
                "hub_search",
                &json!({"query":"ShoppingMarker","limit":1}),
                "",
            )
            .unwrap();
        assert_eq!(page["coverage"]["reading"]["status"], "outsideGrantedScope");
        assert_eq!(page["coverage"]["task"]["candidateCount"], 1);
        assert_eq!(page["coverage"]["note"]["candidateCount"], 2);
        assert_eq!(page["bodyRead"], false);
        let second = host
            .call(
                "hub_search",
                &json!({"query":"ShoppingMarker","limit":1,"cursor":page["nextCursor"]}),
                "",
            )
            .unwrap();
        let task = &second["candidates"][0];
        assert_eq!(task["locator"]["kind"], "task");
        let detail = host
            .call(
                "hub_read",
                &json!({"locator":task["locator"],"expectedVersion":task["version"],"maxChars":3}),
                "",
            )
            .unwrap();
        let next = host.call("hub_read", &detail["next"], "").unwrap();
        assert_eq!(detail["endChar"], next["startChar"]);
        assert_eq!(detail["version"], next["version"]);
        assert_eq!(next["content"].as_str().unwrap().chars().count(), 3);
        assert!(host
            .call(
                "hub_search",
                &json!({"query":"different","cursor":page["nextCursor"]}),
                ""
            )
            .is_err());
        let mut stale = detail["next"].clone();
        stale["expectedVersion"]["fingerprint"] = json!("stale");
        assert!(host.call("hub_read", &stale, "").is_err());
        for locator in [
            json!({"kind":"reading","itemKey":"private-reading"}),
            json!({"kind":"note","libraryId":"private","documentId":"hidden","pageId":null}),
            json!({"kind":"attachment","libraryId":"notes","documentId":"shopping","sourceItemId":"x","chunkId":"x","pageNumber":null}),
        ] {
            assert!(host
                .call("hub_read", &json!({"locator":locator}), "")
                .is_err());
        }
        f.note("notes", "shopping", "ShoppingMarker 改成周五去买菜");
        assert!(host
            .call(
                "hub_search",
                &json!({"query":"ShoppingMarker","cursor":page["nextCursor"]}),
                ""
            )
            .is_err());
    }

    #[test]
    fn task_filters_apply_before_paging_and_use_the_source_due_date() {
        let f = Fixture::new();
        f.c().execute_batch("INSERT INTO documents(space_id,id,title,path,markdown,indexed_at,content_hash,provider)
            VALUES('craft','week','本周家务','Root','清单',1,'hash','craft');
            INSERT INTO craft_task_blocks(space_id,document_id,block_id,title,completed,schedule_date,deadline_date,source_hash) VALUES
            ('craft','week','a','带孩子还书',0,'','2026-12-02','hash'),
            ('craft','week','b','给奶奶买菜',0,'','2026-12-02','hash'),
            ('craft','week','c','已换好床单',1,'','2026-12-02','hash'),
            ('craft','week','d','计划周三洗窗帘',0,'2026-12-02','','hash'),
            ('craft','week','e','周四给花浇水',0,'','2026-12-03','hash');").unwrap();
        let reader = EvidenceReader::new(
            &f.root,
            EvidenceScope::new(vec!["craft".into()], vec![]).unwrap(),
        );
        let mut args = json!({"taskStatus":"open","dueFrom":"2026-12-02","dueThrough":"2026-12-02","libraryId":"craft","limit":1});
        let first = search(&reader, &args).unwrap();
        assert_eq!(first["coverage"]["note"]["status"], "notApplicableToFilter");
        assert_eq!(first["coverage"]["task"]["candidateCount"], 2);
        assert_eq!(first["bodyRead"], false);
        args["cursor"] = first["nextCursor"].clone();
        let second = search(&reader, &args).unwrap();
        let mut ids = vec![
            first["candidates"][0]["locator"]["sourceId"]
                .as_str()
                .unwrap(),
            second["candidates"][0]["locator"]["sourceId"]
                .as_str()
                .unwrap(),
        ];
        ids.sort();
        assert_eq!(ids, vec!["a", "b"]);
        assert!(second["nextCursor"].is_null());
        args["taskStatus"] = json!("completed");
        assert!(search(&reader, &args).is_err());
        args.as_object_mut().unwrap().remove("cursor");
        let completed = search(&reader, &args).unwrap();
        assert_eq!(completed["candidates"][0]["title"], "已换好床单");
        assert!(completed["candidates"][0]["snippet"]
            .as_str()
            .unwrap()
            .contains("2026-12-02"));
        assert_eq!(
            search(&reader, &json!({"libraryId":"private","taskStatus":"open"})).unwrap()
                ["coverage"]["task"]["status"],
            "outsideGrantedScope"
        );
        for invalid in [
            json!({}),
            json!({"query":"x","sourceKind":"note","taskStatus":"open"}),
            json!({"dueThrough":"2026-02-30"}),
            json!({"dueFrom":"2026-12-03","dueThrough":"2026-12-02"}),
        ] {
            assert!(search(&reader, &invalid).is_err());
        }
    }

    #[test]
    fn exact_reading_grant_searches_only_selected_items_and_work_keeps_native_dispatch() {
        let f = Fixture::new();
        f.reading("selected", "桥边咖啡店");
        f.reading("other", "桥边面包店");
        let scope = EvidenceScope::new(vec![], vec!["selected".into()]).unwrap();
        let reader = EvidenceReader::new(&f.root, scope.clone());
        let page = search(&reader, &json!({"query":"桥边"})).unwrap();
        assert_eq!(page["coverage"]["note"]["status"], "outsideGrantedScope");
        assert_eq!(page["candidates"].as_array().unwrap().len(), 1);
        let found = &page["candidates"][0];
        let (_, excerpt) = read(
            &reader,
            &json!({"locator":found["locator"],"expectedVersion":found["version"]}),
        )
        .unwrap();
        assert!(excerpt["content"].as_str().unwrap().contains("桥边咖啡店"));
        assert!(read(
            &reader,
            &json!({"locator":{"kind":"reading","itemKey":"other"}})
        )
        .is_err());
        let mut work = Session::new(&f.root, Some(scope)).unwrap();
        for name in ["hub_search", "hub_read"] {
            assert!(work
                .call(name, &json!({}), "")
                .unwrap_err()
                .contains("内置同名取证工具"));
        }
    }
}
