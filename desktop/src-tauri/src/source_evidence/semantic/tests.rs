use super::super::tests::Fixture;
use super::*;

fn vector() -> Vec<f32> {
    let mut vector = vec![0.0; embedding::DIMENSIONS];
    vector[0] = 1.0;
    vector
}

fn locator(library: &str, document: &str, page: Option<&str>) -> EvidenceLocator {
    EvidenceLocator::Note {
        library_id: library.into(),
        document_id: document.into(),
        page_id: page.map(str::to_owned),
    }
}

fn seed(f: &Fixture, lib: &str, doc: &str, provider: &str) {
    let c = f.c();
    let reader = f.reader(&[lib], &[]);
    let snapshot = reader
        .snapshot(&c, &[lib.into()], &locator(lib, doc, None))
        .unwrap();
    let hash = document_record(&c, lib, doc).unwrap().content_hash;
    let chunks = chunks_for_document(provider, doc, &snapshot).unwrap();
    let vectors = chunks
        .iter()
        .map(|chunk| (chunk.hash.clone(), vector_bytes(&vector())))
        .collect();
    store(
        &c,
        lib,
        doc,
        &binding(&f.root).unwrap(),
        &hash,
        &chunks,
        &vectors,
    )
    .unwrap();
}

fn hits(reader: &EvidenceReader) -> Vec<EvidenceCandidate> {
    reader
        .in_snapshot(|c, libraries| {
            search(
                reader,
                c,
                libraries,
                &search::SearchRequest::default(),
                &vector(),
                MAX_RESULTS,
            )
        })
        .unwrap()
        .0
}

#[test]
fn unrelated_passages_do_not_dilute_a_matching_section() {
    let c = Connection::open_in_memory().unwrap();
    let mut query = c.prepare("SELECT '', 'section', 5, 9, 'hash'").unwrap();
    let mut rows = query.query([]).unwrap();
    let row = rows.next().unwrap().unwrap();
    let mut best = Vec::new();
    for (doc, scores) in [("long", &[0.9, -0.2, 0.1][..]), ("short", &[0.6][..])] {
        let mut page = PageMatch::new(locator("lib", doc, None));
        for score in scores {
            page.record(*score, row).unwrap();
        }
        page.retain(&mut best, 1);
    }
    assert_eq!(best[0].locator, locator("lib", "long", None));
    assert_eq!(best[0].score, 0.9);
}

#[test]
fn rrf_merges_craft_root_alias_with_lexical_root_and_keeps_subpage() {
    let candidate = |page, offset| EvidenceCandidate {
        locator: locator("craft", "doc", page),
        version: EvidenceVersion::Document("version".into()),
        title: "标题".into(),
        snippet: "原文".into(),
        match_start_char: offset,
        meta: None,
        extra_passages: None,
    };
    let hits = fuse(
        vec![candidate(None, None)],
        vec![
            candidate(Some("doc"), Some(10)),
            candidate(Some("sub"), Some(25)),
        ],
        "模糊查询",
        1.0,
    );
    assert_eq!(hits.len(), 2);
    assert_eq!(hits[0].locator, locator("craft", "doc", Some("doc")));
    assert_eq!(hits[0].match_start_char, Some(10));
    assert_eq!(hits[1].locator, locator("craft", "doc", Some("sub")));
}

#[test]
fn exact_lexical_root_title_ranks_above_cross_channel_overlap() {
    let candidate = |document, page, title: &str| EvidenceCandidate {
        locator: locator("craft", document, page),
        version: EvidenceVersion::Document("version".into()),
        title: title.into(),
        snippet: "原文".into(),
        match_start_char: Some(0),
        meta: None,
        extra_passages: None,
    };
    let other = || candidate("other", Some("other"), "Other");
    let child = || candidate("exact", Some("child"), "Known Title");
    let hits = fuse(
        vec![
            other(),
            child(),
            candidate("exact", Some("exact"), "Known Title"),
        ],
        vec![other(), child()],
        "known title",
        1.0,
    );
    assert_eq!(hits[0].locator, locator("craft", "exact", Some("exact")));
}

#[test]
fn semantic_ranks_the_strongest_passage_and_keeps_its_offset() {
    let f = Fixture::new();
    f.note("notes", "peak", "孤立高分\n\n弱匹配\n\n另一节");
    f.note("notes", "supported", "相关说明\n\n最相关的段落\n\n更多说明");
    f.note("notes", "below", "低于门槛");
    let c = f.c();
    for (doc, scores) in [
        ("peak", &[0.9, 0.2, 0.3][..]),
        ("supported", &[0.65, 0.72, 0.67][..]),
        ("below", &[0.34][..]),
    ] {
        seed(&f, "notes", doc, PROVIDER_OBSIDIAN);
        for (index, score) in scores.iter().enumerate() {
            // Existing and regenerated BGE embeddings both have unit length.
            let mut vector = vector();
            vector[0] = *score;
            vector[1] = (1.0_f32 - score * score).sqrt();
            assert_eq!(
                c.execute(
                    "UPDATE axis_semantic_chunks SET vector_blob=?1
                     WHERE library_id='notes' AND document_id=?2 AND chunk_index=?3",
                    params![vector_bytes(&vector), doc, index],
                )
                .unwrap(),
                1
            );
        }
    }
    let reader = f.reader(&["notes"], &[]);
    let result = hits(&reader);
    assert_eq!(result.len(), 2);
    assert_eq!(result[0].locator, locator("notes", "peak", None));
    let supported = &result[1];
    assert_eq!(supported.locator, locator("notes", "supported", None));
    let span = reader
        .read(
            &supported.locator,
            supported.match_start_char.unwrap(),
            supported.snippet.chars().count(),
            Some(&supported.version),
        )
        .unwrap();
    assert_eq!(span.content, "最相关的段落\n");
    assert_eq!(span.content, supported.snippet);
}

#[test]
fn semantic_scope_blocks_siblings_stale_excluded_and_disabled_records() {
    let f = Fixture::new();
    for (lib, id, body) in [
        ("notes", "one", "合法正文"),
        ("notes", "other", "隔壁正文"),
        ("private", "private", "另一库正文"),
    ] {
        f.note(lib, id, body);
        seed(&f, lib, id, PROVIDER_OBSIDIAN);
    }
    assert_eq!(hits(&f.reader(&["notes"], &[])).len(), 2);
    let exact = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_notes(vec![locator("notes", "one", None)])
            .unwrap(),
    );
    let result = hits(&exact);
    assert_eq!(result.len(), 1);
    assert!(result[0].snippet.contains("合法正文"));
    f.note("notes", "one", "合法正文已更新");
    assert!(hits(&exact).is_empty());
    seed(&f, "notes", "one", PROVIDER_OBSIDIAN);
    f.c()
        .execute(
            "UPDATE libraries SET metadata_json=?1 WHERE id='notes'",
            [json!({"excludedPaths":["one.md"]}).to_string()],
        )
        .unwrap();
    assert!(hits(&exact).is_empty());
    f.c()
        .execute(
            "DELETE FROM documents WHERE space_id='notes' AND id='one'",
            [],
        )
        .unwrap();
    assert_eq!(
        f.c()
            .query_row(
                "SELECT count(*) FROM axis_semantic_chunks WHERE document_id='one'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        0
    );
    f.c()
        .execute("UPDATE libraries SET enabled=0 WHERE id='notes'", [])
        .unwrap();
    assert!(hits(&f.reader(&["notes"], &[])).is_empty());
    assert_eq!(
        f.c()
            .query_row(
                "SELECT count(*) FROM axis_semantic_chunks WHERE library_id='notes'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        0
    );
}

#[cfg(windows)]
#[test]
fn vec0_mirror_respects_the_current_page_scope_and_rejects_an_old_index() {
    let f = Fixture::new();
    for id in ["one", "other"] {
        f.note("notes", id, "可匹配的正文");
        seed(&f, "notes", id, PROVIDER_OBSIDIAN);
    }
    let exact = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_notes(vec![locator("notes", "one", None)])
            .unwrap(),
    );
    let index = vector_index::Index::build(&f.root).unwrap();
    let eligible = |id: &str| {
        let hash: String = f
            .c()
            .query_row(
                "SELECT json_array(content_hash,title,path,provider,blob_hash)
                 FROM documents WHERE space_id='notes' AND id=?1",
                [id],
                |row| row.get(0),
            )
            .unwrap();
        ("notes".to_owned(), id.to_owned(), hash)
    };
    let allowed = index
        .allowed_pages(&exact, &[eligible("one"), eligible("other")])
        .unwrap();
    let ranked = index
        .rank(
            &allowed,
            &vector(),
            10,
            Instant::now() + Duration::from_secs(2),
        )
        .unwrap();
    assert_eq!(ranked.len(), 1);
    assert_eq!(ranked[0].locator, locator("notes", "one", None));
    f.note("notes", "one", "已变更的正文");
    assert!(index.allowed_pages(&exact, &[eligible("one")]).is_none());
}

#[test]
fn semantic_page_grant_excludes_other_craft_pages() {
    let f = Fixture::new();
    f.note(
        "craft",
        "root",
        r#"<content>
  根说明
  <page id="one" title="一">
    已授权材料
  </page>
  <page id="two" title="二">
    兄弟页材料
  </page>
</content>"#,
    );
    f.c()
        .execute(
            "UPDATE documents SET provider='craft' WHERE space_id='craft'",
            [],
        )
        .unwrap();
    seed(&f, "craft", "root", PROVIDER_CRAFT);
    let note = locator("craft", "root", Some("one"));
    let reader = EvidenceReader::new(
        &f.root,
        EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_notes(vec![note.clone()])
            .unwrap(),
    );
    let result = hits(&reader);
    assert_eq!(result.len(), 1);
    assert_eq!(result[0].locator, note);
    assert!(!result[0].snippet.contains("兄弟页"));
}

#[test]
fn body_embedding_keeps_evidence_offsets_and_retires_old_vectors() {
    let f = Fixture::new();
    let heading = "来自标题的上下文";
    let body = "这段文字提供可核对的原文。\n";
    let mut chunks = Vec::new();
    chunks_for_page("", heading, body, &mut chunks);
    assert_eq!(chunks.len(), 1);
    let chunk = &chunks[0];
    assert_eq!(chunk.input, body);
    assert_eq!(chunk.heading, heading);
    assert_eq!((chunk.start, chunk.end), (0, body.chars().count()));
    assert_ne!(chunk.hash, fingerprint(&json!([heading, body])));

    f.note("notes", "doc", body);
    seed(&f, "notes", "doc", PROVIDER_OBSIDIAN);
    let freshness = &f.reader(&["notes"], &[]);
    assert_eq!(hits(freshness)[0].snippet, body);
    let path = fs::canonicalize(&f.root).unwrap();
    let legacy = fingerprint(&json!([
        crate::display_local_path(&path),
        "semantic-paragraph-v1"
    ]));
    f.c()
        .execute(
            "UPDATE axis_semantic_documents SET binding=?1 WHERE library_id='notes' AND document_id='doc'",
            [legacy],
        )
        .unwrap();
    assert!(hits(freshness).is_empty());
}

#[test]
fn semantic_unchanged_paragraph_reuses_vector_without_runtime() {
    let f = Fixture::new();
    f.note("notes", "doc", "留用段落\n\n随后移除");
    seed(&f, "notes", "doc", PROVIDER_OBSIDIAN);
    f.note("notes", "doc", "留用段落\n");
    assert_eq!(refresh(&f.root, Some("notes")).unwrap(), 1);
    assert!(!f.root.join("cache/memory").exists());
    assert_eq!(hits(&f.reader(&["notes"], &[]))[0].snippet, "留用段落\n");
    assert_eq!(refresh(&f.root, Some("notes")).unwrap(), 0);
}

#[test]
fn dida_note_is_indexed_and_kind_change_retires_its_vectors_and_diffs() {
    let f = Fixture::new();
    let reader = f.reader(&["dida"], &[]);
    let baseline = reader
        .changes(&json!({"libraryId":"dida","mode":"incremental"}))
        .unwrap();
    f.c().execute_batch(
        "INSERT INTO documents(space_id,id,title,path,markdown,indexed_at,content_hash,provider)
         VALUES('dida','memo','Note','Folder','备注正文',1,'hash','dida365');
         INSERT INTO dida_tasks(library_id,task_id,project_id,title,kind,raw_json,last_seen_at)
         VALUES('dida','memo','project','Note','NOTE','{}',1);"
    ).unwrap();
    let args = json!({"libraryId":"dida","libraryCursor":baseline["libraryCursor"]});
    assert_eq!(reader.changes(&args).unwrap()["changes"][0]["op"], "added");
    seed(&f, "dida", "memo", PROVIDER_DIDA365);
    assert_eq!(hits(&reader).len(), 1);
    f.c()
        .execute("UPDATE dida_tasks SET kind='TEXT' WHERE task_id='memo'", [])
        .unwrap();
    assert!(hits(&reader).is_empty());
    assert_eq!(reader.changes(&args).unwrap()["changes"], json!([]));
    assert_eq!(
        f.c()
            .query_row(
                "SELECT count(*) FROM axis_semantic_chunks WHERE library_id='dida'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        0
    );
}

#[cfg(windows)]
#[test]
#[ignore = "requires the produced offline model archive"]
fn semantic_packaged_model_recalls_chinese_without_lexical_match() {
    let f = Fixture::new();
    let target = "硬件试产件出货评审与封样准则";
    let query = "周五交样";
    f.note(
        "notes",
        target,
        "试制品的小批量移交安排在本星期最后一个工作日。提交首批验证件前，完成规格审查和留存封签。",
    );
    f.note(
        "notes",
        "周五会议日程",
        "周五安排团队例会，讨论季度培训、休假和办公室座位分配。",
    );
    f.note(
        "notes",
        "植物养护",
        "每隔两天给阳台绿植浇水，冬季降低湿度并保持通风。",
    );
    f.index();
    let reader = f.reader(&["notes"], &[]);
    let run = |mode: &str| {
        let request: search::SearchRequest = serde_json::from_value(
            json!({"query":query,"sourceKind":"note","limit":10,"retrievalMode":mode}),
        )
        .unwrap();
        serde_json::to_value(request.run(&reader, 10).unwrap()).unwrap()
    };
    assert!(!run("lexical")["candidates"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["locator"]["documentId"] == target));
    assert_eq!(
        run("hybrid")["coverage"]["note"]["vectorCoverage"],
        "emptyOrBuilding"
    );
    embedding::prepare_fixture(&f.root).unwrap();
    assert_eq!(refresh(&f.root, Some("notes")).unwrap(), 3);
    assert!(embedding::query(&f.root, query, Instant::now() + Duration::from_secs(30)).is_some());
    let hybrid = run("hybrid");
    assert_eq!(hybrid["retrieval"], "local_hybrid");
    let found = hybrid["candidates"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["locator"]["documentId"] == target)
        .expect("semantic recall of the disjoint Chinese target");
    assert_eq!(found["matchStartChar"], 0);
    assert!(found["snippet"].as_str().unwrap().contains("工作日"));
    assert!(!f.root.join("shared-memory/notes").exists());
}

#[test]
fn semantic_backup_omits_derived_vectors_and_preserves_live_source() {
    use crate::data_backup::{backup, restore, BackupOptions};
    use std::sync::atomic::AtomicBool;

    let source = Fixture::new();
    let destination = Fixture::new();
    source.note("notes", "backup-note", "来源原文");
    seed(&source, "notes", "backup-note", PROVIDER_OBSIDIAN);
    let archive = destination.root.join("semantic.hubbackup");
    let restore_root = destination.root.join("restored");
    let cancel = AtomicBool::new(false);
    backup(
        &source.root,
        &BackupOptions {
            destination: archive.to_string_lossy().into_owned(),
            include_external_sources: false,
        },
        &cancel,
        &mut |_| {},
    )
    .unwrap();
    restore(&archive, &restore_root, &cancel, &mut |_| {}).unwrap();

    let restored = open_read_database(&restore_root).unwrap();
    assert_eq!(
        document_record(&restored, "notes", "backup-note")
            .unwrap()
            .markdown,
        "来源原文"
    );
    for table in ["axis_semantic_documents", "axis_semantic_chunks"] {
        assert_eq!(
            restored
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    assert_eq!(hits(&source.reader(&["notes"], &[])).len(), 1);
}

#[test]
fn cached_note_version_matches_uncached_fingerprint_exactly() {
    let f = Fixture::new();
    f.note("notes", "ver-note", "第一行\"引号\"\n第二行\\反斜杠\n");
    let reader = f.reader(&["notes"], &[]);
    let loc = locator("notes", "ver-note", None);
    reader
        .in_snapshot(|c, libraries| {
            let mut cache = NoteDocCache::default();
            let snap = reader.snapshot_cached(c, libraries, &loc, &mut cache)?;
            let record = document_record(c, "notes", "ver-note")?;
            let full_body = record.body(&f.root)?;
            let expected = EvidenceVersion::Document(fingerprint(&json!({
                "locator": &loc,
                "hash": record.content_hash,
                "body": full_body,
                "title": record.title,
                "path": record.path
            })));
            assert_eq!(snap.version, expected);
            let snap2 = reader.snapshot_cached(c, libraries, &loc, &mut cache)?;
            assert_eq!(snap2.version, expected);
            Ok(())
        })
        .unwrap();
}

#[test]
fn decompose_query_keeps_short_queries_and_splits_multi_clause_queries() {
    assert_eq!(decompose_query("周报标题"), vec!["周报标题"]);
    let multi = decompose_query("请问我之前在项目复盘里的发布前检查清单和回滚步骤是什么？");
    assert_eq!(multi[0], "请问我之前在项目复盘里的发布前检查清单和回滚步骤是什么？");
    assert!(multi.len() >= 2 && multi.len() <= 4);
    assert!(multi.iter().skip(1).any(|s| s.contains("项目复盘")));
    assert!(multi.iter().skip(1).any(|s| s.contains("回滚步骤")));
}

#[test]
fn open_search_index_cached_reloads_in_place_commits_and_switches_generations() {
    let f = Fixture::new();
    f.note("notes", "gen-doc-1", "第一代初始关键词甲乙丙");
    f.index();
    let reader = f.reader(&["notes"], &[]);
    let first = reader.search(EvidenceKind::Note, "甲乙丙", 10).unwrap();
    assert_eq!(first.candidates.len(), 1);
    assert_eq!(first.candidates[0].locator, locator("notes", "gen-doc-1", None));

    // In-place commit to the SAME active generation via an independent writer
    // must be immediately visible through open_search_index_cached (no stale reader).
    let gen1_dir = {
        let c = f.c();
        open_search_index_cached(&f.root, &c)
            .unwrap()
            .directory()
            .to_path_buf()
    };
    f.note("notes", "gen-doc-2", "同代增量写入关键词丁戊己");
    {
        let c = f.c();
        let records = crate::search_index_runtime::collect_index_records(&c, None).unwrap();
        let external_writer = crate::search_index::SearchIndex::open(&gen1_dir).unwrap();
        external_writer.rebuild(&records).unwrap();
    }
    let second = reader.search(EvidenceKind::Note, "丁戊己", 10).unwrap();
    assert_eq!(second.candidates.len(), 1);
    assert_eq!(second.candidates[0].locator, locator("notes", "gen-doc-2", None));

    // Generation switch: replace notes with gen-doc-3 and activate a brand new generation.
    {
        let c = f.c();
        c.execute("DELETE FROM documents WHERE id IN ('gen-doc-1','gen-doc-2')", [])
            .unwrap();
    }
    f.note("notes", "gen-doc-3", "新代专属关键词庚辛壬");
    f.index();
    let gen2_dir = {
        let c = f.c();
        open_search_index_cached(&f.root, &c)
            .unwrap()
            .directory()
            .to_path_buf()
    };
    assert_ne!(gen1_dir, gen2_dir);
    let third = reader.search(EvidenceKind::Note, "庚辛壬", 10).unwrap();
    assert_eq!(third.candidates.len(), 1);
    assert_eq!(third.candidates[0].locator, locator("notes", "gen-doc-3", None));
    let old_gone = reader.search(EvidenceKind::Note, "甲乙丙", 10).unwrap();
    assert!(old_gone.candidates.is_empty());
}

#[cfg(windows)]
fn seed_with_vector(f: &Fixture, lib: &str, doc: &str, provider: &str, v: &[f32]) {
    let c = f.c();
    let reader = f.reader(&[lib], &[]);
    let snapshot = reader
        .snapshot(&c, &[lib.into()], &locator(lib, doc, None))
        .unwrap();
    let hash = document_record(&c, lib, doc).unwrap().content_hash;
    let chunks = chunks_for_document(provider, doc, &snapshot).unwrap();
    let vectors = chunks
        .iter()
        .map(|chunk| (chunk.hash.clone(), vector_bytes(v)))
        .collect();
    store(
        &c,
        lib,
        doc,
        &binding(&f.root).unwrap(),
        &hash,
        &chunks,
        &vectors,
    )
    .unwrap();
}

#[cfg(windows)]
fn axis_unit(dim: usize) -> Vec<f32> {
    let mut v = vec![0.0; embedding::DIMENSIONS];
    v[dim] = 1.0;
    v
}

#[cfg(windows)]
#[test]
fn vector_index_over_limit_rejects_mirror_and_falls_back_to_sqlite_scan() {
    let f = Fixture::new();
    f.note("notes", "limit-doc-1", "超限回退验证文档第一段");
    f.note("notes", "limit-doc-2", "超限回退验证文档第二段");
    f.index();
    let v1 = axis_unit(0);
    let v2 = axis_unit(1);
    seed_with_vector(&f, "notes", "limit-doc-1", "obsidian", &v1);
    seed_with_vector(&f, "notes", "limit-doc-2", "obsidian", &v2);

    // 1 vector is 512 * 4 = 2048 bytes; a 1024-byte ceiling must trigger the over-limit error.
    let err = vector_index::Index::build_with_limit(&f.root, 1024)
        .err()
        .expect("mirror exceeding limit must return Err");
    assert!(
        err.contains("超过容量上限"),
        "unexpected over-limit error: {err}"
    );

    // Normal semantic search must still succeed via canonical SQLite fallback and return exact hits.
    let reader = f.reader(&["notes"], &[]);
    let (found, complete) = reader
        .in_snapshot(|c, libs| {
            search(
                &reader,
                c,
                libs,
                &search::SearchRequest::default(),
                &v1,
                5,
            )
        })
        .unwrap();
    assert!(complete);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].locator, locator("notes", "limit-doc-1", None));
}

#[cfg(windows)]
#[test]
fn vector_index_arc_supports_parallel_concurrent_scans() {
    let f = Fixture::new();
    f.note("notes", "conc-doc-1", "并发向量扫描目标文档甲");
    f.note("notes", "conc-doc-2", "并发向量扫描目标文档乙");
    f.index();
    let v1 = axis_unit(0);
    let v2 = axis_unit(1);
    seed_with_vector(&f, "notes", "conc-doc-1", "obsidian", &v1);
    seed_with_vector(&f, "notes", "conc-doc-2", "obsidian", &v2);

    let index = std::sync::Arc::new(vector_index::Index::build(&f.root).unwrap());
    let eligible = {
        let c = f.c();
        let mut stmt = c
            .prepare(
                "SELECT s.library_id, s.document_id,
                        json_array(s.content_hash, d.title, d.path, d.provider, d.blob_hash)
                 FROM axis_semantic_documents s
                 JOIN axis_semantic_notes d ON d.space_id=s.library_id AND d.id=s.document_id
                 ORDER BY s.library_id, s.document_id",
            )
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<Vec<(String, String, String)>, _>>()
            .unwrap()
    };

    let barrier = std::sync::Arc::new(std::sync::Barrier::new(8));
    let mut handles = Vec::new();
    for worker in 0..8 {
        let idx = std::sync::Arc::clone(&index);
        let bar = std::sync::Arc::clone(&barrier);
        let elig = eligible.clone();
        let root = f.root.clone();
        let q = if worker % 2 == 0 { v1.clone() } else { v2.clone() };
        let expected_id = if worker % 2 == 0 {
            "conc-doc-1"
        } else {
            "conc-doc-2"
        };
        handles.push(std::thread::spawn(move || {
            let reader = EvidenceReader::new(
                &root,
                EvidenceScope::new(vec!["notes".into()], vec![]).unwrap(),
            );
            bar.wait();
            let pages = idx.allowed_pages(&reader, elig.iter()).unwrap();
            let hits = idx
                .rank_multi(
                    &pages,
                    &[q],
                    5,
                    Instant::now() + Duration::from_secs(5),
                )
                .unwrap();
            assert_eq!(hits.len(), 1);
            assert_eq!(hits[0].locator, locator("notes", expected_id, None));
        }));
    }
    for h in handles {
        h.join().unwrap();
    }
}

#[test]
fn semantic_multi_passage_returns_deduped_top3_and_preserves_in_fuse() {
    let f = Fixture::new();
    let p1 = "第一段目标证据：记录了长期复盘中的核心结论与改进措施。";
    let p2 = "第二段补充证据：列出了按周拆解的执行节奏与回顾节点。";
    let p3 = "第三段验证证据：说明了具体指标对照表以及后续跟进安排。";
    let p4 = "第四段边缘说明：与主主题关联较弱的背景备注内容。";
    let body = format!("{p1}\n\n{p2}\n\n{p3}\n\n{p4}\n");
    f.note("notes", "multi-doc", &body);
    f.index();

    // Seed each paragraph with distinct cosine similarities along axis 0:
    // p1 = 0.99, p2 = 0.85, p3 = 0.70, p4 = 0.55 (all above threshold, only top 3 kept).
    let q = axis_unit(0);
    let make_vec = |cos: f32| {
        let mut v = vec![0.0_f32; embedding::DIMENSIONS];
        v[0] = cos;
        v[1] = (1.0 - cos * cos).max(0.0).sqrt();
        v
    };
    let weights = [0.99_f32, 0.85, 0.70, 0.55];
    let reader = f.reader(&["notes"], &[]);
    let c = f.c();
    let snapshot = reader
        .snapshot(&c, &["notes".into()], &locator("notes", "multi-doc", None))
        .unwrap();
    let hash = document_record(&c, "notes", "multi-doc").unwrap().content_hash;
    let chunks = chunks_for_document(PROVIDER_OBSIDIAN, "multi-doc", &snapshot).unwrap();
    assert_eq!(chunks.len(), 4);

    let vectors: HashMap<String, Vec<u8>> = chunks
        .iter()
        .enumerate()
        .map(|(idx, chunk)| (chunk.hash.clone(), vector_bytes(&make_vec(weights[idx]))))
        .collect();
    store(
        &c,
        "notes",
        "multi-doc",
        &binding(&f.root).unwrap(),
        &hash,
        &chunks,
        &vectors,
    )
    .unwrap();

    // Verify search_multi returns primary snippet + 2 extra_passages.
    let mut cache = NoteDocCache::default();
    let (found, complete) = search_multi(
        &reader,
        &c,
        &["notes".to_string()],
        &search::SearchRequest::default(),
        &[q.clone()],
        5,
        &mut cache,
    )
    .unwrap();
    assert!(complete);
    assert_eq!(found.len(), 1);
    let cand = &found[0];
    assert!(cand.snippet.contains("第一段目标证据"));
    assert_eq!(cand.match_start_char, Some(chunks[0].start));
    let extras = cand.extra_passages.as_ref().expect("expected 2 extra passages");
    assert_eq!(extras.len(), 2);
    assert!(extras[0].snippet.contains("第二段补充证据"));
    assert_eq!(extras[0].match_start_char, chunks[1].start);
    assert!(extras[1].snippet.contains("第三段验证证据"));
    assert_eq!(extras[1].match_start_char, chunks[2].start);

    // Verify fuse preserves extra_passages when merging a lexical hit with the semantic hit.
    let lex = EvidenceCandidate {
        locator: cand.locator.clone(),
        version: cand.version.clone(),
        title: cand.title.clone(),
        snippet: "词法命中摘要".into(),
        match_start_char: Some(0),
        extra_passages: None,
        meta: None,
    };
    let fused = fuse(vec![lex], found, "核心结论", 1.0);
    assert_eq!(fused.len(), 1);
    let fused_extras = fused[0]
        .extra_passages
        .as_ref()
        .expect("fuse must preserve extra_passages on lexical hit");
    assert_eq!(fused_extras.len(), 2);
    assert!(fused_extras[0].snippet.contains("第二段补充证据"));
    assert!(fused_extras[1].snippet.contains("第三段验证证据"));
}

#[test]
fn multi_view_search_views_and_fuse_lists_merge_cross_view_hits_and_passages() {
    let f = Fixture::new();
    let p_a = "视角甲核心段落：关于模型评测标准与止损阈值。";
    let p_b = "视角乙核心段落：关于异步预热与内存占用限制。";
    let body_both = format!("{p_a}\n\n{p_b}\n");
    f.note("notes", "doc-both", &body_both);
    f.note("notes", "doc-only-a", "仅命中视角甲的文档正文。\n");
    f.note("notes", "doc-only-b", "仅命中视角乙的文档正文。\n");
    f.index();

    let v0 = axis_unit(0);
    let v1 = axis_unit(1);
    let reader = f.reader(&["notes"], &[]);
    let c = f.c();

    // Seed doc-both with chunk 0 aligned to v0 (0.95) and chunk 1 aligned to v1 (0.95)
    let snap_both = reader
        .snapshot(&c, &["notes".into()], &locator("notes", "doc-both", None))
        .unwrap();
    let hash_both = document_record(&c, "notes", "doc-both").unwrap().content_hash;
    let chunks_both = chunks_for_document(PROVIDER_OBSIDIAN, "doc-both", &snap_both).unwrap();
    assert_eq!(chunks_both.len(), 2);
    let mut vecs_both = HashMap::new();
    vecs_both.insert(chunks_both[0].hash.clone(), vector_bytes(&v0));
    vecs_both.insert(chunks_both[1].hash.clone(), vector_bytes(&v1));
    store(
        &c,
        "notes",
        "doc-both",
        &binding(&f.root).unwrap(),
        &hash_both,
        &chunks_both,
        &vecs_both,
    )
    .unwrap();

    // Seed single-view docs
    seed_with_vector(&f, "notes", "doc-only-a", PROVIDER_OBSIDIAN, &v0);
    seed_with_vector(&f, "notes", "doc-only-b", PROVIDER_OBSIDIAN, &v1);

    let mut cache = NoteDocCache::default();
    let (views, complete) = search_views(
        &reader,
        &c,
        &["notes".to_string()],
        &search::SearchRequest::default(),
        &[v0, v1],
        10,
        &mut cache,
    )
    .unwrap();
    assert!(complete);
    assert_eq!(views.len(), 2);
    assert_eq!(views[0].len(), 2);
    assert_eq!(views[1].len(), 2);

    let fused = fuse_lists(
        views.into_iter().map(|v| (1.0, v)).collect(),
        &["视角甲".into(), "视角乙".into()],
    );
    assert_eq!(fused.len(), 3);
    assert_eq!(fused[0].locator, locator("notes", "doc-both", None));
    // doc-both should carry both distinct passages across primary snippet + extra_passages
    let extras = fused[0]
        .extra_passages
        .as_ref()
        .expect("cross-view fuse must retain distinct passage from second view");
    assert_eq!(extras.len(), 1);
    assert!(
        (fused[0].snippet.contains("视角甲核心段落") && extras[0].snippet.contains("视角乙核心段落"))
            || (fused[0].snippet.contains("视角乙核心段落") && extras[0].snippet.contains("视角甲核心段落"))
    );
}

#[test]
fn hub_search_queries_schema_validation_and_multi_view_lexical_rrf() {
    let schema = search::schema();
    // Valid queries array (2 views)
    let valid_args = json!({
        "queries": ["异词视角甲", "异词视角乙"],
        "sourceKind": "note",
        "retrievalMode": "lexical"
    });
    crate::model_runtime::validate_agent_tool(&valid_args, &schema).unwrap();

    // Reject empty queries array & >4 items
    assert!(crate::model_runtime::validate_agent_tool(&json!({"queries": []}), &schema).is_err());
    assert!(crate::model_runtime::validate_agent_tool(
        &json!({"queries": ["a", "b", "c", "d", "e"]}),
        &schema
    )
    .is_err());

    let f = Fixture::new();
    f.note("notes", "mv-both", "这里记录了 异词视角甲 以及 异词视角乙 的完整方案。");
    f.note("notes", "mv-a", "这篇只有 异词视角甲 的说明。");
    f.note("notes", "mv-b", "这篇只有 异词视角乙 的说明。");
    f.index();

    let reader = f.reader(&["notes"], &[]);
    let req: search::SearchRequest = serde_json::from_value(valid_args).unwrap();
    let page = req.run(&reader, 15).unwrap();
    assert_eq!(page.candidates.len(), 3);
    assert_eq!(page.candidates[0].locator, locator("notes", "mv-both", None));

    // Exact title lock works for any query in `queries[]`
    f.note("notes", "exact-title-doc", "普通内容");
    f.c()
        .execute(
            "UPDATE documents SET title='精准标题乙' WHERE space_id='notes' AND id='exact-title-doc'",
            [],
        )
        .unwrap();
    f.index();
    let req_title: search::SearchRequest = serde_json::from_value(json!({
        "queries": ["异词视角甲", "精准标题乙"],
        "sourceKind": "note",
        "retrievalMode": "lexical"
    }))
    .unwrap();
    let page_title = req_title.run(&reader, 15).unwrap();
    assert_eq!(
        page_title.candidates[0].locator,
        locator("notes", "exact-title-doc", None)
    );
}
