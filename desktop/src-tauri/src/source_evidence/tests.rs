use super::*;

#[test]
fn craft_text_proof_survives_image_access_renewal_but_not_text_or_caption_changes() {
    let f = Fixture::new();
    let body = "<content>\n  先做小样验证。\n  ![示意图](https://r.craft.do/original)\n</content>";
    let persist = |value: &str| {
        f.note("craft", "picture", value);
        f.c()
            .execute(
                "UPDATE documents SET provider='craft' WHERE space_id='craft' AND id='picture'",
                [],
            )
            .unwrap();
    };
    persist(body);
    let locator = EvidenceLocator::Note {
        library_id: "craft".into(),
        document_id: "picture".into(),
        page_id: None,
    };
    let reader = f.reader(&["craft"], &[]);
    let excerpt = reader.read(&locator, 0, 20000, None).unwrap();
    assert_eq!(excerpt.facts["unreadImageCount"], 1);
    assert!(!excerpt.content.contains("https://r.craft.do/"));
    let partial = reader.read(&locator, 2, 17, None).unwrap();
    persist(&body.replace("/original", "/a-new-and-longer-access-address"));
    reader.verify(&excerpt).unwrap();
    reader.verify(&partial).unwrap();
    assert_eq!(
        reader
            .read(&locator, 0, 20000, Some(&excerpt.version))
            .unwrap()
            .content,
        excerpt.content
    );
    persist(&body.replace("小样", "批量"));
    assert!(reader.verify(&excerpt).is_err());
    persist(&body.replace("示意图", "新说明"));
    assert!(reader.verify(&excerpt).is_err());
    persist(&body.replace("![示意图]", "[示意图]"));
    assert!(reader.verify(&excerpt).is_err());
}

#[test]
fn exact_task_projection_and_metadata_hints_keep_unrelated_bodies_out() {
    use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
    let f = Fixture::new();
    f.note("craft", "doc", "父页");
    f.c().execute_batch("INSERT INTO craft_task_blocks(space_id,document_id,block_id,title,completed,source_hash,content) VALUES('craft','doc','one','检查配合条件',0,'one','合法内容'),('craft','doc','secret','不相关','0','secret','PRIVATE_SENTINEL');").unwrap();
    let locator = EvidenceLocator::Task {
        library_id: "craft".into(),
        source_id: "one".into(),
    };
    let reader = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_sources(vec![locator.clone()])
            .unwrap(),
    );
    let excerpt = reader.read(&locator, 0, 20_000, None).unwrap();
    assert!(excerpt.content.contains("合法内容"));
    assert!(!excerpt.content.contains("PRIVATE_SENTINEL"));
    assert!(reader
        .read(
            &EvidenceLocator::Task {
                library_id: "craft".into(),
                source_id: "secret".into()
            },
            0,
            100,
            None
        )
        .is_err());
    let c = f.c();
    c.authorizer(Some(|ctx: AuthContext<'_>| match ctx.action {
        AuthAction::Read {
            column_name: "markdown" | "body" | "raw_json" | "content" | "description",
            ..
        } => Authorization::Deny,
        _ => Authorization::Allow,
    }));
    let first = reader
        .change_hints_in_transaction(&c, &[locator.clone()])
        .unwrap();
    f.c()
        .execute(
            "UPDATE craft_task_blocks SET content='新说明' WHERE block_id='one'",
            [],
        )
        .unwrap();
    assert_ne!(
        first,
        reader
            .change_hints_in_transaction(&c, &[locator.clone()])
            .unwrap()
    );
    assert!(!reader
        .change_hints_in_transaction(&c, &[locator])
        .unwrap()
        .to_string()
        .contains("新说明"));
    assert_eq!(
        f.c()
            .query_row::<i64, _, _>("SELECT COUNT(*) FROM task_activity", [], |r| r.get(0))
            .unwrap(),
        0
    );
}

#[test]
fn qualified_attachment_ranges_bind_input_and_text_and_legacy_chunks_stay_uncitable() {
    let f = Fixture::new();
    let (job, input) = crate::attachment_evidence::tests::seed(&f, "pdf-evidence", "输入");
    crate::attachment_evidence::tests::produce(&f, &job, &input, "工艺要求：先测量，再加工。");
    let chunk: String = f
        .c()
        .query_row(
            "SELECT id FROM content_items WHERE source_item_id='pdf-evidence'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let locator = EvidenceLocator::Attachment {
        library_id: "notes".into(),
        document_id: "attachment-doc".into(),
        source_item_id: "pdf-evidence".into(),
        chunk_id: chunk.clone(),
        page_number: Some(1),
    };
    let legacy = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec!["notes".into()], vec![]).unwrap(),
    );
    assert!(legacy.read(&locator, 0, 100, None).is_err()); // Old whole-library grants never expand silently.
    f.index();
    let hidden = legacy.search(EvidenceKind::Note, "工艺要求", 1).unwrap();
    assert!(hidden.candidates.is_empty());
    assert!(!hidden.limit_reached);
    assert_eq!(hidden.unavailable_candidates, 0);
    let reader = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_sources(vec![locator.clone()])
            .unwrap(),
    );
    let excerpt = reader.read(&locator, 5, 4, None).unwrap();
    assert_eq!(excerpt.content, "先测量，");
    assert!(excerpt.truncated);
    assert_eq!(excerpt.facts["wholeAttachmentRead"], false);
    reader.verify(&excerpt).unwrap();
    f.c()
        .execute(
            "UPDATE content_items SET body='不匹配的新文字' WHERE id=?1",
            [&chunk],
        )
        .unwrap();
    assert!(reader.verify(&excerpt).is_err());
    f.c()
        .execute(
            "UPDATE content_items SET input_version=NULL WHERE id=?1",
            [&chunk],
        )
        .unwrap();
    assert!(reader.read(&locator, 0, 100, None).is_err());
    let hint = reader.change_hints(&[locator]).unwrap();
    assert_eq!(hint[0]["available"], true);
    assert_eq!(hint[0]["ready"], false);
}

#[test]
fn selected_project_keeps_authoritative_child_completion_and_excludes_other_tasks() {
    let f = Fixture::new();
    f.note("craft", "project", "项目");
    f.c()
        .execute(
            "UPDATE documents SET title='工艺 #项目',provider='craft' WHERE id='project'",
            [],
        )
        .unwrap();
    f.c().execute_batch("INSERT INTO craft_task_blocks(space_id,document_id,block_id,parent_page_id,title,completed,source_hash) VALUES('craft','project','child','project','核对',0,'a');").unwrap();
    let source = craft_project_source_id("project");
    let rows =
        unified_task_read::load_selected(&f.c(), &[("craft".into(), source.clone())]).unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0].is_project);
    assert!(!rows[0].completed);
    f.c()
        .execute(
            "UPDATE craft_task_blocks SET completed=1 WHERE block_id='child'",
            [],
        )
        .unwrap();
    assert!(
        unified_task_read::load_selected(&f.c(), &[("craft".into(), source)]).unwrap()[0].completed
    );
}

#[test]
fn change_hints_are_scoped_metadata_even_when_body_reads_are_denied() {
    use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
    let f = Fixture::new();
    f.note("notes", "one", "正文不应进入监测器");
    f.note("private", "secret", "SENSITIVE");
    let locator = EvidenceLocator::Note {
        library_id: "notes".into(),
        document_id: "one".into(),
        page_id: None,
    };
    let reader = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_notes(vec![locator.clone()])
            .unwrap(),
    );
    let c = f.c();
    c.authorizer(Some(|ctx: AuthContext<'_>| match ctx.action {
        AuthAction::Read {
            column_name: "markdown" | "post_json",
            ..
        } => Authorization::Deny,
        _ => Authorization::Allow,
    }));
    let first = reader
        .change_hints_in_transaction(&c, &[locator.clone()])
        .unwrap();
    assert_eq!(first[0]["available"], true);
    assert!(!first.to_string().contains("正文"));
    let secret = EvidenceLocator::Note {
        library_id: "private".into(),
        document_id: "secret".into(),
        page_id: None,
    };
    assert!(reader.change_hints_in_transaction(&c, &[secret]).is_err());
    c.execute(
        "UPDATE documents SET content_hash='changed' WHERE id='one'",
        [],
    )
    .unwrap();
    assert_ne!(
        first,
        reader.change_hints_in_transaction(&c, &[locator]).unwrap()
    );
}

#[test]
fn reading_change_hints_track_state_without_deserializing_post_content() {
    let f = Fixture::new();
    f.reading("one", "阅读正文");
    let locator = EvidenceLocator::Reading {
        item_key: "one".into(),
    };
    let reader = f.reader(&[], &["one"]);
    let first = reader.change_hints(&[locator.clone()]).unwrap();
    f.c().execute("UPDATE collection_x_items SET post_json='{broken',read_version=read_version+1 WHERE item_key='one'",[]).unwrap();
    let changed = reader.change_hints(&[locator.clone()]).unwrap();
    assert_ne!(first, changed);
    assert!(reader.read(&locator, 0, 100, None).is_err()); // A hint never certifies readable evidence.
    f.c()
        .execute(
            "INSERT INTO collection_lifecycle(item_key,state) VALUES('one','removed')",
            [],
        )
        .unwrap();
    assert_eq!(
        reader.change_hints(&[locator]).unwrap()[0]["available"],
        false
    );
}

pub(crate) struct Fixture {
    pub(crate) root: PathBuf,
}
impl Fixture {
    pub(crate) fn new() -> Self {
        let root = std::env::temp_dir().join(format!("hub-evidence-{}", random_url_safe(10)));
        fs::create_dir_all(&root).unwrap();
        let f = Self { root };
        f.c()
            .execute_batch(
                "INSERT INTO libraries(id,provider,name,enabled,added_at) VALUES
            ('notes','obsidian','Notes',1,1),('private','obsidian','Private',1,1),
            ('craft','craft','Craft',1,1),('dida','dida365','Dida',1,1)",
            )
            .unwrap();
        f
    }
    pub(crate) fn c(&self) -> Connection {
        open_database(&self.root.join("craft-search.sqlite3")).unwrap()
    }
    pub(crate) fn note(&self, library: &str, id: &str, body: &str) {
        let document = LocalMarkdownDocument {
            id: id.into(),
            title: id.into(),
            relative_path: format!("{id}.md"),
            folder_path: None,
            markdown: body.into(),
            modified_at: 1,
            content_hash: format!("{:x}", Sha256::digest(body.as_bytes())),
            aliases: vec![],
            tags: vec![],
            attachments: vec![],
        };
        let mut c = self.c();
        let tx = c.transaction().unwrap();
        upsert_obsidian_document(&tx, library, &document, 1).unwrap();
        tx.commit().unwrap();
    }
    pub(crate) fn index(&self) {
        let mut c = self.c();
        let records = search_index_runtime::collect_index_records(&c, None).unwrap();
        let index_root = self.root.join("tantivy-generations-v1");
        search_index_runtime::build_and_activate_search_generation(&mut c, &index_root, |index| {
            index.rebuild(&records)?;
            Ok(records.len())
        })
        .unwrap();
    }
    pub(super) fn reader(&self, libraries: &[&str], readings: &[&str]) -> EvidenceReader {
        EvidenceReader::new(
            &self.root,
            EvidenceScope::new(
                libraries.iter().map(|s| s.to_string()).collect(),
                readings.iter().map(|s| s.to_string()).collect(),
            )
            .unwrap(),
        )
    }
    pub(crate) fn reading(&self, key: &str, text: &str) {
        let post = collection_models::Post {
            id: key.into(),
            text: text.into(),
            author_name: "Author".into(),
            author_handle: "author".into(),
            url: format!("https://example.com/{key}"),
            source: "telegram".into(),
            ..Default::default()
        };
        let raw = serde_json::to_string(&post).unwrap();
        self.c().execute("INSERT INTO collection_x_items(item_key,account,post_json,content_hash,collected_at,captured_at)
            VALUES(?1,'fixture',?2,?3,1,1)",params![key,raw,format!("{:x}",Sha256::digest(raw.as_bytes()))]).unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        assert_eq!(self.root.parent(), Some(std::env::temp_dir().as_path()));
        assert!(self
            .root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("hub-evidence-"));
        let _ = fs::remove_dir_all(&self.root);
    }
}
fn note_locator(library: &str, document: &str) -> EvidenceLocator {
    EvidenceLocator::Note {
        library_id: library.into(),
        document_id: document.into(),
        page_id: None,
    }
}

#[test]
fn paused_obsidian_exclusions_hide_cached_evidence_before_reindex() {
    let f = Fixture::new();
    f.note("notes", "start", "[[private-a/pay]] [[public/plan]]");
    f.note("notes", "public/plan", "visible-marker [[start]]");
    f.note(
        "notes",
        "private-a/pay",
        "secretmarker [[start]]\n- [ ] secretmarker followup",
    );
    f.c()
        .execute_batch(
            "INSERT INTO folders(space_id,id,name,path) VALUES
        ('notes','secret','private-a','private-a'),('notes','ok','public','public')",
        )
        .unwrap();
    f.index();
    let r = f.reader(&["notes"], &[]);
    let secret = note_locator("notes", "private-a/pay");
    let cached = r.read(&secret, 0, 100, None).unwrap();
    let query = json!({"query":"secretmarker","libraryId":"notes"});
    let request: search::SearchRequest = serde_json::from_value(query).unwrap();
    let hits = request.run(&r, 10).unwrap();
    assert!(hits.candidates.iter().any(|item| item.locator == secret));
    let task = hits
        .candidates
        .iter()
        .find(|item| matches!(item.locator, EvidenceLocator::Task { .. }))
        .unwrap()
        .locator
        .clone();
    let baseline = r.changes(&json!({})).unwrap();
    crate::library_runtime::control(&f.root, "notes", "pause").unwrap();
    f.c()
        .execute(
            "UPDATE libraries SET metadata_json=?1 WHERE id='notes'",
            [json!({"excludedPaths":["PRIVATE-?"]}).to_string()],
        )
        .unwrap();
    assert!(r.read(&secret, 0, 100, None).is_err());
    assert!(r.verify(&cached).is_err());
    assert!(r.read(&task, 0, 100, None).is_err());
    assert!(request.run(&r, 10).unwrap().candidates.is_empty());
    let hints = r.change_hints(&[secret.clone(), task]).unwrap();
    assert!(hints
        .as_array()
        .unwrap()
        .iter()
        .all(|h| h["available"] == false));
    assert!(!r
        .library_directory(false)
        .unwrap()
        .to_string()
        .contains("private-a"));
    let relations = r
        .links(&json!({"locator":note_locator("notes","start")}))
        .unwrap();
    assert!(relations.to_string().contains("public/plan"));
    assert!(!relations.to_string().contains("private-a"));
    assert_eq!(
        r.resolve_link("obsidian://open?vault=Notes&file=private-a%2Fpay")
            .unwrap()["status"],
        "notInAuthorizedScope"
    );
    assert!(r
        .changes(&json!({"checkpoint":baseline["checkpoint"]}))
        .is_err());
    let inventory = r.scheduled_library_inventory(&f.c()).unwrap();
    assert!(!inventory.iter().any(|(loc, _)| loc == &secret));
}

#[test]
fn production_search_read_followup_and_verification_preserve_scope_and_unicode_ranges() {
    let f = Fixture::new();
    f.note(
        "notes",
        "current",
        "# 转换验证\n明确条件：😀坐标单位必须一致。\n历史决定请见旧决定。",
    );
    f.note(
        "notes",
        "old-decision",
        "# 旧决定\n转换验证必须检查毫米单位，不扩展范围。",
    );
    f.note("private", "secret", "# 转换验证\n不得进入本次上下文。");
    f.index();
    let reader = f.reader(&["notes"], &[]);
    let found = reader.search(EvidenceKind::Note, "转换验证", 20).unwrap();
    assert_eq!(found.candidates.len(), 2);
    assert!(!serde_json::to_string(&found).unwrap().contains("secret"));
    let first = &found.candidates[0];
    let excerpt = reader
        .read(&first.locator, 2, 7, Some(&first.version))
        .unwrap();
    let whole = reader
        .read(&first.locator, 0, 20_000, Some(&first.version))
        .unwrap();
    assert_eq!(
        excerpt.content,
        whole.content.chars().skip(2).take(7).collect::<String>()
    );
    assert_eq!(excerpt.end_char, 9);
    assert!(excerpt.truncated);
    reader.verify(&excerpt).unwrap();
    let next = reader
        .read(&first.locator, excerpt.end_char, 5, Some(&first.version))
        .unwrap();
    assert_eq!(next.start_char, 9);
    let followup = reader.search(EvidenceKind::Note, "旧决定", 20).unwrap();
    assert!(followup
        .candidates
        .iter()
        .any(|c| c.title == "old-decision"));
    let wire = serde_json::to_value(excerpt).unwrap();
    assert_eq!(wire["locator"]["libraryId"], "notes");
    assert_eq!(wire["version"]["kind"], "document");
    assert!(reader
        .read(&note_locator("private", "secret"), 0, 100, None)
        .is_err());
    assert!(!found.exhaustive);
}

#[test]
fn old_index_candidates_are_rehydrated_from_current_authoritative_text() {
    let f = Fixture::new();
    f.note("notes", "decision", "# OldMarker\n旧结论。");
    f.index();
    let reader = f.reader(&["notes"], &[]);
    let before = reader
        .read(&note_locator("notes", "decision"), 0, 100, None)
        .unwrap();
    f.note("notes", "decision", "# NewMarker\n已修正的结论。");
    assert!(reader.verify(&before).unwrap_err().contains("版本"));
    let candidates = reader.search(EvidenceKind::Note, "OldMarker", 10).unwrap();
    assert_eq!(candidates.candidates.len(), 1);
    assert!(candidates.candidates[0].snippet.contains("已修正"));
    assert!(!candidates.candidates[0].snippet.contains("旧结论"));
    f.c()
        .execute(
            "DELETE FROM documents WHERE space_id='notes' AND id='decision'",
            [],
        )
        .unwrap();
    let missing = reader.search(EvidenceKind::Note, "OldMarker", 10).unwrap();
    assert!(missing.candidates.is_empty());
    assert_eq!(missing.unavailable_candidates, 1);
}

#[test]
fn absent_storage_is_not_created_and_read_connection_cannot_write() {
    let f = Fixture::new();
    let absent = f.root.join("absent");
    assert!(open_read_database(&absent).is_err());
    assert!(SearchIndex::open_existing(&absent).is_err());
    assert!(BlobStore::open_existing(&absent).is_err());
    assert!(!absent.exists());
    let c = open_read_database(&f.root).unwrap();
    assert!(c.execute("UPDATE libraries SET enabled=0", []).is_err());
    assert_eq!(c.total_changes(), 0);
    assert!(f
        .reader(&[], &[])
        .search(EvidenceKind::Note, "anything", 10)
        .unwrap()
        .candidates
        .is_empty());
}

#[test]
fn disabled_removed_and_mid_read_control_changes_reject_old_access_but_pause_allows_cache() {
    let f = Fixture::new();
    f.note("notes", "one", "仍可读取的缓存。");
    let reader = f.reader(&["notes"], &[]);
    let locator = note_locator("notes", "one");
    let excerpt = reader.read(&locator, 0, 100, None).unwrap();
    library_runtime::control(&f.root, "notes", "pause").unwrap();
    reader.verify(&excerpt).unwrap();
    let error = reader
        .in_snapshot(|_, _| {
            library_runtime::control(&f.root, "notes", "resume")?;
            Ok(())
        })
        .unwrap_err();
    assert!(error.contains("状态已改变"));
    f.c()
        .execute("UPDATE libraries SET enabled=0 WHERE id='notes'", [])
        .unwrap();
    assert!(reader.verify(&excerpt).is_err());
    f.c()
        .execute("UPDATE libraries SET enabled=1 WHERE id='notes'", [])
        .unwrap();
    library_runtime::control(&f.root, "notes", "remove").unwrap();
    assert!(reader.verify(&excerpt).is_err());
    assert_eq!(reader.catalog().unwrap()["unavailableLibraries"], 1);
}

#[test]
fn craft_empty_and_missing_pages_never_widen_to_parent_content() {
    let f = Fixture::new();
    let body = "父级私有上下文\n<page id=\"empty\">\n<content>\n</content>\n</page>\n<page id=\"child\">\n<content>\n  子页面证据\n</content>\n</page>";
    f.c().execute("INSERT INTO documents(space_id,id,title,path,markdown,indexed_at,content_hash,provider)
        VALUES('craft','doc','Root','Root',?1,1,'hash','craft')",[body]).unwrap();
    let reader = f.reader(&["craft"], &[]);
    let page = |id: &str| EvidenceLocator::Note {
        library_id: "craft".into(),
        document_id: "doc".into(),
        page_id: Some(id.into()),
    };
    assert!(reader
        .read(&page("empty"), 0, 100, None)
        .unwrap()
        .content
        .is_empty());
    let child = reader.read(&page("child"), 0, 100, None).unwrap();
    assert_eq!(child.content, "子页面证据");
    assert!(reader.read(&page("missing"), 0, 100, None).is_err());
    // Keep the existing UI fallback contract.
    assert_eq!(craft_page_preview(body, "doc", "missing"), body);
}

#[test]
fn markdown_line_identity_expires_when_production_document_changes_without_task_edits() {
    let f = Fixture::new();
    f.note("notes", "tasks", "# Tasks\n- [ ] 检查单位\n");
    let reader = f.reader(&["notes"], &[]);
    let result = reader.search(EvidenceKind::Task, "检查单位", 10).unwrap();
    assert_eq!(result.candidates.len(), 1);
    let c = &result.candidates[0];
    let excerpt = reader
        .read(&c.locator, 0, 20_000, Some(&c.version))
        .unwrap();
    f.note(
        "notes",
        "tasks",
        "新增说明\n# Tasks\n- [ ] 另一件事情\n- [ ] 检查单位\n",
    );
    assert!(reader.verify(&excerpt).is_err());
    assert_eq!(
        f.c()
            .query_row("SELECT COUNT(*) FROM task_activity", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn task_sources_are_filtered_before_binding_and_evidence_reads_never_capture_history() {
    let f = Fixture::new();
    f.c().execute_batch("INSERT INTO documents(space_id,id,title,path,markdown,indexed_at,content_hash,provider)
        VALUES('craft','doc','Allowed project','Root','Task',1,'hash','craft');
        INSERT INTO craft_task_blocks(space_id,document_id,block_id,title,completed,deadline_date,source_hash)
        VALUES('craft','doc','block','检查单位',1,'2026-10-20','hash');
        INSERT INTO dida_projects(library_id,project_id,name,raw_json,synced_at) VALUES('dida','project','SECRET PROJECT','{}',1);
        INSERT INTO unified_task_bindings(hub_task_id,provider,library_id,source_id,last_seen_at)
        VALUES('hub-one','craft','craft','block',1),('hub-one','dida365','dida','task',1);").unwrap();
    let raw = json!({"id":"task","projectId":"project","title":"SECRET TITLE","content":"SECRET BODY","status":2,"dueDate":"2030-01-01T12:00:00+08:00","completedTime":"2026-10-01T10:00:00+08:00"});
    let mut parsed = Vec::new();
    collect_dida_tasks(&raw, "project", &mut parsed);
    assert_eq!(parsed.len(), 1);
    let mut c = f.c();
    let tx = c.transaction().unwrap();
    upsert_dida_task(&tx, "dida", "SECRET PROJECT", &parsed[0], 1).unwrap();
    tx.commit().unwrap();
    let limited = f.reader(&["craft"], &[]);
    let found = limited.search(EvidenceKind::Task, "检查单位", 10).unwrap();
    let excerpt = limited
        .read(&found.candidates[0].locator, 0, 20_000, None)
        .unwrap();
    let limited_json = serde_json::to_string(&excerpt).unwrap();
    assert!(!limited_json.contains("SECRET"));
    assert!(!limited_json.contains("2030"));
    assert_eq!(excerpt.facts["sources"].as_array().unwrap().len(), 1);
    let all = f.reader(&["craft", "dida"], &[]);
    let selected: search::SearchRequest=serde_json::from_value(json!({"libraryId":"dida","taskStatus":"completed","dueThrough":"2030-01-01","query":"SECRET BODY"})).unwrap();
    let filtered = selected.run(&all, 1).unwrap();
    let candidate = &filtered.candidates[0];
    assert_eq!(
        candidate.locator,
        EvidenceLocator::Task {
            library_id: "dida".into(),
            source_id: "task".into()
        }
    );
    assert!(!candidate.snippet.contains("检查单位"));
    let copy = all
        .read(&candidate.locator, 0, 100, Some(&candidate.version))
        .unwrap();
    assert_eq!(copy.locator, candidate.locator);
    let cross_copy: search::SearchRequest = serde_json::from_value(
        json!({"query":"检查单位","libraryId":"dida","dueThrough":"2030-01-01"}),
    )
    .unwrap();
    assert!(cross_copy.run(&all, 1).unwrap().checked_empty());
    let found = all.search(EvidenceKind::Task, "检查单位", 10).unwrap();
    assert_eq!(found.candidates.len(), 1);
    let excerpt = all
        .read(&found.candidates[0].locator, 0, 20_000, None)
        .unwrap();
    assert_eq!(excerpt.facts["sources"].as_array().unwrap().len(), 2);
    assert!(excerpt.content.contains("SECRET BODY"));
    let before = excerpt.version.clone();
    c.execute("UPDATE dida_tasks SET last_seen_at=last_seen_at+100", [])
        .unwrap();
    assert_eq!(
        all.read(&excerpt.locator, 0, 20_000, None).unwrap().version,
        before
    );
    c.execute("UPDATE dida_tasks SET content='changed body'", [])
        .unwrap();
    assert!(all.verify(&excerpt).is_err());
    assert_eq!(
        c.query_row("SELECT COUNT(*) FROM task_activity", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    // The original UI producer still gets both source rows and can explicitly
    // capture history; extracting it did not remove that existing behavior.
    let ui_tasks = unified_task_read::load(&c, None).unwrap();
    task_dates::capture_source_history(&c, &ui_tasks).unwrap();
    assert!(
        c.query_row("SELECT COUNT(*) FROM task_activity", [], |r| r
            .get::<_, i64>(0))
            .unwrap()
            > 0
    );
}

#[test]
fn reading_uses_selected_identity_and_original_renderer_and_tracks_state_versions() {
    let f = Fixture::new();
    f.reading("selected", "转换验证 😀 原始正文");
    f.reading("unselected", "转换验证 SECRET");
    let reader = f.reader(&["notes"], &["selected"]);
    let found = reader
        .search(EvidenceKind::Reading, "转换验证", 10)
        .unwrap();
    assert_eq!(found.candidates.len(), 1);
    let excerpt = reader
        .read(&found.candidates[0].locator, 0, 20_000, None)
        .unwrap();
    let entry = x_bookmarks::evidence_entries(&f.c(), &["selected".into()], "", 1)
        .unwrap()
        .remove(0);
    assert_eq!(
        excerpt.content,
        x_bookmarks::storage::render_task_content(&entry.item)
    );
    assert!(!serde_json::to_string(&found).unwrap().contains("SECRET"));
    assert!(reader
        .read(
            &EvidenceLocator::Reading {
                item_key: "unselected".into()
            },
            0,
            100,
            None
        )
        .is_err());
    let without_reading = f.reader(&["notes"], &[]);
    assert!(without_reading
        .read(&excerpt.locator, 0, 100, None)
        .is_err());
    let mut c = f.c();
    x_bookmarks::properties::save_local(&mut c, "selected", "read", &["units".into()]).unwrap();
    assert!(reader.verify(&excerpt).is_err());
    let after = reader.read(&excerpt.locator, 0, 100, None).unwrap();
    assert_eq!(after.facts["status"], "read");
    c.execute(
        "INSERT INTO collection_lifecycle(item_key,state,revision) VALUES('selected','archived',1)",
        [],
    )
    .unwrap();
    assert!(reader.verify(&after).is_err());
    assert_eq!(
        reader.read(&after.locator, 0, 100, None).unwrap().facts["state"],
        "archived"
    );
    c.execute(
        "UPDATE collection_lifecycle SET state='deleted',revision=2 WHERE item_key='selected'",
        [],
    )
    .unwrap();
    assert!(reader.read(&after.locator, 0, 100, None).is_err());
    assert_eq!(
        c.query_row("SELECT COUNT(*) FROM collection_x_outbox", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn read_limits_do_not_duplicate_full_task_body_in_metadata_and_unknown_locators_are_rejected() {
    let f = Fixture::new();
    f.note("notes", "task", "- [ ] 一个必须核对的任务\n");
    let reader = f.reader(&["notes"], &[]);
    let found = reader.search(EvidenceKind::Task, "必须核对", 10).unwrap();
    let excerpt = reader
        .read(&found.candidates[0].locator, 0, 2, None)
        .unwrap();
    assert_eq!(excerpt.content.chars().count(), 2);
    assert!(excerpt.facts.get("sourceFacts").is_none());
    assert!(reader.read(&excerpt.locator, 0, 0, None).is_err());
    assert!(reader.read(&excerpt.locator, 0, 20_001, None).is_err());
    assert!(reader.read(&excerpt.locator, usize::MAX, 10, None).is_err());
    assert!(serde_json::from_value::<EvidenceLocator>(json!({"kind":"note","libraryId":"notes","documentId":"task","pageId":null,"sql":"SELECT *"})).is_err());
}

#[test]
fn empty_scope_and_unverifiable_attachment_do_not_become_implicit_library_access() {
    let f = Fixture::new();
    f.note("notes", "doc", "正文");
    let empty = f.reader(&[], &[]);
    assert_eq!(empty.catalog().unwrap()["libraries"], json!([]));
    assert!(empty
        .read(&note_locator("notes", "doc"), 0, 100, None)
        .is_err());
    assert!(EvidenceScope::new(vec![" ".into()], vec![]).is_err());
    let attachment = EvidenceLocator::Attachment {
        library_id: "notes".into(),
        document_id: "doc".into(),
        source_item_id: "pdf".into(),
        chunk_id: "pdf:p1:0".into(),
        page_number: Some(1),
    };
    assert!(f
        .reader(&["notes"], &[])
        .read(&attachment, 0, 100, None)
        .unwrap_err()
        .contains("授权"));
}

#[test]
fn project_metadata_is_scoped_before_rows_are_projected() {
    let f = Fixture::new();
    f.c().execute_batch("INSERT INTO libraries(id,provider,name,enabled,added_at) VALUES('outside','craft','Outside',1,1);
        INSERT INTO documents(space_id,id,title,path,markdown,indexed_at,modified_at,content_hash,provider)
        VALUES('outside','doc','Outside project','Root','text',1,'invalid cached timestamp','hash','craft')").unwrap();
    // The out-of-scope cache row cannot even be deserialized as a project.
    // A post-query filter would fail before returning this empty result.
    assert!(load_craft_project_pages(&f.c()).is_err());
    assert!(f
        .reader(&["craft"], &[])
        .search(EvidenceKind::Task, "anything", 10)
        .unwrap()
        .candidates
        .is_empty());
}

#[test]
fn hub_search_supports_note_filters_meta_soft_fallback_and_fair_undated_degradation() {
    let f = Fixture::new();
    let ts_2026_11 = chrono::NaiveDate::from_ymd_opt(2026, 11, 20)
        .unwrap()
        .and_hms_opt(12, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp();
    let ts_2023_05 = chrono::NaiveDate::from_ymd_opt(2023, 5, 10)
        .unwrap()
        .and_hms_opt(12, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp();
    f.note("notes", "recent", "过去三个月反复配工具影响实际输出");
    f.note("notes", "old", "三年前教训：用实际输出评估工具投入");
    f.note("notes", "undated", "历史记录无修改时间字段");
    f.c()
        .execute_batch(&format!(
            "UPDATE documents SET title='最近一季复盘',path='Reviews/2026-11-20-最近一季复盘.md',modified_at={ts_2026_11} WHERE space_id='notes' AND id='recent';
             UPDATE documents SET title='往年复盘',path='Archive/往年复盘.md',modified_at={ts_2023_05} WHERE space_id='notes' AND id='old';
             UPDATE documents SET title='无时间旧文',path='Reviews/无时间旧文.md',modified_at=NULL WHERE space_id='notes' AND id='undated';"
        ))
        .unwrap();
    f.index();
    let reader = f.reader(&["notes"], &[]);

    // 1. Cross-domain mutual exclusion must fail fast.
    let mixed: search::SearchRequest =
        serde_json::from_value(json!({"taskStatus":"open","collectedFrom":"2026-11-01"})).unwrap();
    assert!(mixed.run(&reader, 10).is_err());

    // 2. Empty query + modifiedFrom window browse returns recent note and reports unknownModifiedAtCount.
    let window_req: search::SearchRequest = serde_json::from_value(json!({
        "sourceKind": "all",
        "modifiedFrom": "2026-09-01",
        "modifiedThrough": "2026-12-06"
    }))
    .unwrap();
    let window_page = serde_json::to_value(window_req.run(&reader, 10).unwrap()).unwrap();
    assert_eq!(window_page["candidates"].as_array().unwrap().len(), 1);
    assert_eq!(window_page["candidates"][0]["title"], "最近一季复盘");
    assert_eq!(
        window_page["candidates"][0]["meta"]["sourcePath"],
        "Reviews/2026-11-20-最近一季复盘.md"
    );
    assert_eq!(
        window_page["candidates"][0]["meta"]["fileDate"],
        "2026-11-20"
    );
    assert_eq!(window_page["coverage"]["note"]["unknownModifiedAtCount"], 1);
    assert_eq!(
        window_page["coverage"]["task"]["status"],
        "notApplicableToFilter"
    );

    // 3. includeUndated appends undated notes after dated matches with dateUnknown=true.
    let undated_req: search::SearchRequest = serde_json::from_value(json!({
        "sourceKind": "note",
        "pathPrefix": "Reviews",
        "modifiedFrom": "2026-09-01",
        "includeUndated": true
    }))
    .unwrap();
    let undated_page = serde_json::to_value(undated_req.run(&reader, 10).unwrap()).unwrap();
    assert_eq!(undated_page["candidates"].as_array().unwrap().len(), 2);
    assert_eq!(undated_page["candidates"][0]["title"], "最近一季复盘");
    assert_eq!(undated_page["candidates"][1]["title"], "无时间旧文");
    assert_eq!(undated_page["candidates"][1]["meta"]["dateUnknown"], true);

    // 4. Multi-word lexical soft fallback recovers 2-of-3 term matches ("工具 效率 输出").
    let soft_req: search::SearchRequest = serde_json::from_value(json!({
        "sourceKind": "note",
        "retrievalMode": "lexical",
        "query": "工具 效率 输出"
    }))
    .unwrap();
    let soft_page = serde_json::to_value(soft_req.run(&reader, 10).unwrap()).unwrap();
    assert!(soft_page["candidates"].as_array().unwrap().len() >= 2);
    assert_eq!(
        soft_page["coverage"]["note"]["lexicalFallbackMode"],
        "min_should_match_2"
    );

    // 5. Natural-language Chinese question without spaces also recovers hits via content-term fallback.
    let nl_req: search::SearchRequest = serde_json::from_value(json!({
        "sourceKind": "note",
        "retrievalMode": "lexical",
        "query": "为什么反复配工具会影响实际输出和效率"
    }))
    .unwrap();
    let nl_page = serde_json::to_value(nl_req.run(&reader, 10).unwrap()).unwrap();
    assert!(!nl_page["candidates"].as_array().unwrap().is_empty());
    assert_eq!(
        nl_page["coverage"]["note"]["lexicalFallbackMode"],
        "min_should_match_2"
    );

    // 6. 2-word zero-hit query widens to 1-of-2 fallback ("工具 效率" -> matches "工具" notes).
    let two_req: search::SearchRequest = serde_json::from_value(json!({
        "sourceKind": "note",
        "retrievalMode": "lexical",
        "query": "工具 不存在的词"
    }))
    .unwrap();
    let two_page = serde_json::to_value(two_req.run(&reader, 10).unwrap()).unwrap();
    assert!(!two_page["candidates"].as_array().unwrap().is_empty());
    assert_eq!(
        two_page["coverage"]["note"]["lexicalFallbackMode"],
        "min_should_match_1"
    );
}

#[test]
fn reading_whole_source_grant_token_search_and_unified_stream_cursor() {
    let f = Fixture::new();
    let ts_nov = chrono::NaiveDate::from_ymd_opt(2026, 11, 15)
        .unwrap()
        .and_hms_opt(8, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp_millis();
    let insert_reading = |key: &str, source: &str, text: &str, collected_at: i64| {
        let post = collection_models::Post {
            id: key.into(),
            text: text.into(),
            author_name: "Author".into(),
            author_handle: "author".into(),
            url: format!("https://example.invalid/{key}"),
            source: source.into(),
            published_at: "2026-11-14".into(),
            ..Default::default()
        };
        let raw = serde_json::to_string(&post).unwrap();
        f.c()
            .execute(
                "INSERT INTO collection_x_items(item_key,account,post_json,collected_at,captured_at,read_at,content_hash,read_version)
                 VALUES(?1,'fixture',?2,?3,?3,0,?4,1)",
                params![key, raw, collected_at, format!("hash-{key}")],
            )
            .unwrap();
    };
    insert_reading("bm-1", "bookmarks", "给家人补全风险保障先看免赔额与等待期条款", ts_nov);
    insert_reading("tg-1", "telegram", "Telegram 私有收藏：家庭保险免赔条款", ts_nov);

    let scope = EvidenceScope::new(vec!["notes".into(), "dida".into()], vec![])
        .unwrap()
        .with_reading_sources(vec!["bookmarks".into()])
        .unwrap();
    let reader = EvidenceReader::new(&f.root, scope);

    // Multi-word reading search finds non-contiguous terms in authorized bookmarks, never unauthorized telegram.
    let req: search::SearchRequest = serde_json::from_value(json!({
        "sourceKind": "reading",
        "query": "家人 保障 免赔",
        "readingSource": "bookmarks",
        "collectedFrom": "2026-11-01",
        "collectedThrough": "2026-12-01"
    }))
    .unwrap();
    let page = serde_json::to_value(req.run(&reader, 10).unwrap()).unwrap();
    assert_eq!(page["candidates"].as_array().unwrap().len(), 1);
    assert_eq!(page["candidates"][0]["locator"]["itemKey"], "bm-1");
    assert_eq!(page["candidates"][0]["meta"]["readingSource"], "bookmarks");
    assert!(reader
        .read(
            &EvidenceLocator::Reading {
                item_key: "tg-1".into()
            },
            0,
            100,
            None
        )
        .is_err());

    // Unified incremental streamCursor covers notes, tasks (with observedDueChanged), and reading with same collected_at.
    let base = reader.changes(&json!({"mode": "incremental"})).unwrap();
    assert_eq!(base["baseline"], true);
    let cursor = base["streamCursor"].as_str().unwrap().to_owned();

    f.note("notes", "n1", "新增工程记录");
    f.c()
        .execute(
            "INSERT INTO dida_tasks(library_id,task_id,project_id,title,due_at,raw_json,last_seen_at)
             VALUES('dida','t1','p1','买保险','2026-11-20','{}',1)",
            [],
        )
        .unwrap();
    f.c()
        .execute(
            "UPDATE dida_tasks SET due_at='2026-12-01' WHERE library_id='dida' AND task_id='t1'",
            [],
        )
        .unwrap();
    insert_reading("bm-2", "bookmarks", "同毫秒收藏A", ts_nov);
    insert_reading("bm-3", "bookmarks", "同毫秒收藏B", ts_nov);

    let mut collected = Vec::new();
    let mut cur = cursor;
    loop {
        let step = reader
            .changes(&json!({"mode": "incremental", "streamCursor": cur, "limit": 2}))
            .unwrap();
        collected.extend(step["changes"].as_array().unwrap().iter().cloned());
        cur = step["streamCursor"].as_str().unwrap().to_owned();
        if step["remaining"].as_u64().unwrap() == 0 {
            break;
        }
    }
    assert!(collected.iter().any(|c| c["domain"] == "note" && c["kind"] == "added"));
    assert!(collected
        .iter()
        .any(|c| c["domain"] == "task" && c["observedDueChanged"] == true));
    let reading_keys: Vec<_> = collected
        .iter()
        .filter(|c| c["domain"] == "reading")
        .filter_map(|c| c["locator"]["itemKey"].as_str())
        .collect();
    assert_eq!(reading_keys, vec!["bm-2", "bm-3"]);
}
