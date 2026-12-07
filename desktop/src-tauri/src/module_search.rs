//! Live projections keep module edits, sync receipts and deletion in the same database snapshot.
use crate::*;
mod candidates;

// Cache derived fields only. Every eligible row still comes from the caller's live
// SQL snapshot, and the digest covers the bytes read even inside a transaction.
#[derive(Clone)]
struct ReadingFields {
    title: String,
    body: Option<std::sync::Arc<ReadingBody>>,
}

struct ReadingBody {
    text: String,
    timestamp: String,
    local_time: String,
}

#[derive(Default)]
struct ReadingCache {
    fields: HashMap<[u8; 32], ReadingFields>,
    body_bytes: usize,
}

static READING_FIELDS: std::sync::LazyLock<std::sync::Mutex<ReadingCache>> =
    std::sync::LazyLock::new(Default::default);

fn reading_cache() -> std::sync::MutexGuard<'static, ReadingCache> {
    READING_FIELDS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

pub(crate) const READING_TITLE_FIELDS: &str = "CASE WHEN json_valid(post_json) THEN json_array(post_json->'$.text',post_json->'$.authorName',post_json->'$.source') ELSE '[]' END";

pub(super) struct Scope {
    pub libraries: Vec<String>,
    pub global: bool,
    pub folders: Option<Vec<String>>,
    pub documents: Option<Vec<String>>,
    pub pages: Option<Vec<String>>,
    pub updated_after: Option<i64>,
}

fn exists(c: &Connection, table: &str) -> Result<bool, String> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
        [table],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

const BODY_SCORE: u32 = 4;
const EXACT_TITLE_SCORE: u32 = 32;

// Lexical results already fill the page. Keep ties for the shared date/id sort.
pub(super) fn competitive_scope(field: &str, cutoff: Option<f32>) -> Option<&str> {
    match cutoff {
        Some(score) if score > EXACT_TITLE_SCORE as f32 => None,
        Some(score) if score > BODY_SCORE as f32 && field == "all" => Some("title"),
        _ => Some(field),
    }
}

fn title_score(title: &str, query_lower: &str) -> u32 {
    if query_lower.is_empty() {
        return BODY_SCORE;
    }
    let title_lower = title.to_lowercase();
    if title_lower == query_lower {
        EXACT_TITLE_SCORE
    } else if title_lower.contains(query_lower) {
        16
    } else {
        BODY_SCORE
    }
}

fn result(
    kind: &str,
    id: String,
    title: String,
    body: String,
    path: String,
    updated: i64,
    query: &str,
) -> IndexedSearchResult {
    let query_lower = query.to_lowercase();
    let score = title_score(&title, &query_lower);
    let title_match = score >= 16;
    let name = if kind == "reading" {
        "阅读"
    } else {
        "闪卡"
    };
    let terms = if query.is_empty() {
        Vec::new()
    } else {
        vec![query.to_string()]
    };
    let snippet = if query.is_empty() {
        body.chars().take(240).collect()
    } else {
        let lower = body.to_lowercase();
        let start = lower
            .find(&query.to_lowercase())
            .map(|i| lower[..i].chars().count().saturating_sub(60))
            .unwrap_or(0);
        body.chars().skip(start).take(240).collect()
    };
    IndexedSearchResult {
        id: format!("{kind}:{id}:{:x}", sha2::Sha256::digest(body.as_bytes())),
        entity_key: format!("{kind}:{id}"),
        block_id: String::new(),
        document_id: id,
        content_type: kind.into(),
        source_item_id: None,
        source_type: kind.into(),
        source_title: Some(name.into()),
        page_number: None,
        score: Some(score as f32),
        provider: "hub".into(),
        library_id: format!("@hub:{kind}"),
        library_name: name.into(),
        space_id: format!("@hub:{kind}"),
        space_name: name.into(),
        title: title.clone(),
        document_title: title,
        path,
        folder_id: None,
        modified_at: Some(updated),
        task_status: None,
        snippet,
        match_terms: terms,
        match_field: if title_match { "title" } else { "body" }.into(),
        match_count: 1,
        sub_matches: Vec::new(),
    }
}

pub(super) fn search(
    c: &Connection,
    query: &str,
    limit: usize,
    scope: &Scope,
    reading: bool,
    cards: bool,
    field: &str,
) -> Result<Vec<IndexedSearchResult>, String> {
    search_or_count(c, query, limit, scope, reading, cards, field, None)
}

pub(super) fn facet_counts(
    c: &Connection,
    query: &str,
    limit: usize,
    scope: &Scope,
    field: &str,
) -> Result<HashMap<String, usize>, String> {
    let mut counts = HashMap::new();
    search_or_count(c, query, limit, scope, true, true, field, Some(&mut counts))?;
    Ok(counts)
}

fn search_or_count(
    c: &Connection,
    query: &str,
    limit: usize,
    scope: &Scope,
    reading: bool,
    cards: bool,
    field: &str,
    mut counts: Option<&mut HashMap<String, usize>>,
) -> Result<Vec<IndexedSearchResult>, String> {
    if !scope.global && scope.libraries.is_empty() {
        return Ok(Vec::new());
    }
    if !matches!(field, "all" | "title" | "title_heading") {
        return Ok(Vec::new());
    }
    // Use the same Unicode lowercase match as the rendered fields, once per SQL value.
    c.create_scalar_function(
        "hub_module_contains",
        2,
        rusqlite::functions::FunctionFlags::SQLITE_UTF8
            | rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let text: String = ctx.get(0)?;
            let query: String = ctx.get(1)?;
            Ok(text.to_lowercase().contains(&query))
        },
    )
    .map_err(|e| e.to_string())?;
    let query_lower = query.to_lowercase();
    let libraries = serde_json::to_string(&scope.libraries).map_err(|e| e.to_string())?;
    let folders = scope
        .folders
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| e.to_string())?;
    let documents = scope
        .documents
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| e.to_string())?;
    let pages = scope
        .pages
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| e.to_string())?;
    let mut hits = Vec::new();
    if cards && exists(c, "flashcards")? {
        let sql = "SELECT f.id,f.question,f.answer,f.explanation,d.name,
          CASE WHEN f.updated_at>100000000000 THEN f.updated_at/1000 ELSE f.updated_at END AS updated
          FROM flashcards f JOIN flashcard_decks d ON d.id=f.deck_id
          WHERE f.status IN ('active','suspended') AND (f.source_library_id IN (SELECT value FROM json_each(?2)) OR (?3 AND f.source_library_id=''))
          AND (?4 IS NULL OR EXISTS(SELECT 1 FROM documents n WHERE n.space_id=f.source_library_id AND n.id=f.source_document_id AND n.folder_id IN (SELECT value FROM json_each(?4))))
          AND (?5 IS NULL OR f.source_document_id IN (SELECT value FROM json_each(?5)))
          AND (?6 IS NULL OR f.source_block_id IN (SELECT value FROM json_each(?6)) OR f.source_document_id IN (SELECT value FROM json_each(?6)))
          AND (?7 IS NULL OR updated>=?7)
          AND (?1='' OR hub_module_contains(CASE WHEN ?9='all' THEN f.question||' '||f.answer||' '||f.explanation ELSE f.question END,?1))
          ORDER BY CASE WHEN ?1<>'' AND lower(f.question)=?1 THEN 2 ELSE hub_module_contains(f.question,?1) END DESC,updated DESC,f.id LIMIT ?8";
        let mut s = c.prepare(sql).map_err(|e| e.to_string())?;
        let rows = s
            .query_map(
                params![
                    query_lower,
                    libraries,
                    scope.global,
                    folders,
                    documents,
                    pages,
                    scope.updated_after,
                    limit as i64,
                    field
                ],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, i64>(5)?,
                    ))
                },
            )
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (id, question, answer, explanation, deck, updated) =
                row.map_err(|e| e.to_string())?;
            if let Some(counts) = counts.as_deref_mut() {
                *counts.entry("flashcard".into()).or_default() += 1;
                continue;
            }
            hits.push(result(
                "flashcard",
                id,
                question.clone(),
                format!("{question}\n\n{answer}\n\n{explanation}"),
                deck,
                updated,
                query,
            ));
        }
    }
    if reading && exists(c, "collection_x_items")? {
        let copies = crate::x_bookmarks::search_saved_copies(c)?;
        let candidate = candidates::reading_predicate(c, &query_lower)?;
        // Ideographs cannot change under lowercase; avoid a Rust callback/allocation per JSON atom.
        // ASCII letters and digits have no short JSON escapes. A matching atom
        // therefore contains this run in the raw JSON, or contains a Unicode
        // escape. Apply Unicode lowercase to both sides, including Kelvin sign.
        let ascii_run = query_lower
            .split(|ch: char| !ch.is_ascii_alphanumeric())
            .max_by_key(|part| part.len())
            .unwrap_or_default();
        let (prefilter, contains) = if query_lower
            .chars()
            .all(|ch| ('\u{3400}'..='\u{9fff}').contains(&ch))
        {
            // An ideograph in a decoded JSON string is literal or comes from a Unicode escape.
            (
                "(instr(t.post_json,?1)>0 OR instr(t.post_json,char(92)||'u')>0) AND ",
                "instr(atom.value,?1)>0",
            )
        } else if ascii_run.len() >= 2
            && query_lower.bytes().all(|c| c.is_ascii_digit() || c == b'/')
        {
            // The literal path, an escaped slash or a Unicode escape must occur in matching JSON.
            ("(instr(CAST(t.post_json AS BLOB),CAST(?1 AS BLOB))>0 OR instr(t.post_json,char(92)||'u')>0 OR instr(t.post_json,char(92)||'/')>0) AND (?8 IS NOT NULL) AND ", "instr(atom.value,?1)>0")
        } else if ascii_run.len() >= 2 {
            (
                "(hub_module_contains(t.post_json,?8) OR instr(t.post_json,char(92)||'u')>0) AND ",
                "hub_module_contains(atom.value,?1)",
            )
        } else {
            ("", "hub_module_contains(atom.value,?1)")
        };
        let visibility = "WHERE COALESCE((SELECT state FROM collection_lifecycle WHERE item_key=t.item_key),'active')='active'
          AND COALESCE((SELECT status FROM collection_x_properties WHERE item_key=t.item_key),'unread')<>'abandoned'
          AND (?3 OR EXISTS(SELECT 1 FROM saved_copies s WHERE s.item_key=t.item_key AND s.library_id IN (SELECT value FROM json_each(?2))))
          AND ((?4 IS NULL AND ?5 IS NULL AND ?6 IS NULL) OR EXISTS(
            SELECT 1 FROM collection_remote_copies r JOIN documents n ON n.space_id=r.library_id AND (n.id=r.object_id OR n.id=r.parent_id)
            WHERE r.item_key=t.item_key AND r.verified=1 AND r.parent_id<>'attachment' AND r.library_id IN (SELECT value FROM json_each(?2))
            AND (?4 IS NULL OR n.folder_id IN (SELECT value FROM json_each(?4)))
            AND (?5 IS NULL OR n.id IN (SELECT value FROM json_each(?5)))
            AND (?6 IS NULL OR r.object_id IN (SELECT value FROM json_each(?6)) OR n.id IN (SELECT value FROM json_each(?6)))))
          AND (?7 IS NULL OR t.collected_at/1000>=?7)";
        let sql=format!("WITH saved_copies AS ({copies}) SELECT t.item_key,t.post_json,t.collected_at,t.read_at FROM collection_x_items t {visibility}
          AND (?1='' OR {candidate}{prefilter}EXISTS(SELECT 1 FROM json_tree(t.post_json) atom WHERE atom.type='text' AND {contains}))
          ORDER BY t.collected_at DESC,t.item_key");
        let mut s = c.prepare(&sql).map_err(|e| e.to_string())?;
        let mut bindings: Vec<&dyn rusqlite::ToSql> = vec![
            &query_lower,
            &libraries,
            &scope.global,
            &folders,
            &documents,
            &pages,
            &scope.updated_after,
        ];
        if ascii_run.len() >= 2 {
            bindings.push(&ascii_run);
        }
        // The open ranking cursor pins the snapshot used for the per-item atom check.
        // Old read-only stores use the original scan until the writer installs the index.
        let ranked = counts.is_none() && !query.is_empty() && !query_lower.bytes().all(|c| c.is_ascii_digit() || c == b'/') && c.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='index' AND name='collection_search_title_v1')",
            [], |r| r.get::<_,bool>(0)).map_err(|e|e.to_string())?;
        let mut priority;
        let mut lookup;
        let mut ordered;
        let mut scanned;
        let mut next: Box<
            dyn FnMut() -> rusqlite::Result<Option<(String, String, i64, i64)>> + '_,
        > = if ranked {
            c.create_scalar_function(
                "hub_reading_title_score",
                2,
                rusqlite::functions::FunctionFlags::SQLITE_UTF8,
                |ctx| {
                    let projection = ctx.get_raw(0).as_str()?;
                    let Ok((text, author, source)) =
                        serde_json::from_str::<(String, String, Option<String>)>(projection)
                    else {
                        return Ok(33);
                    };
                    let title = crate::x_bookmarks::storage::display_title_fields(
                        &text,
                        &author,
                        source.as_deref().unwrap_or(""),
                    );
                    Ok(title_score(&title, ctx.get_raw(1).as_str()?))
                },
            )
            .map_err(|e| e.to_string())?;
            let projection = READING_TITLE_FIELDS;
            priority = c
                .prepare(&format!(
                    "WITH saved_copies AS ({copies})
                SELECT t.item_key,t.collected_at,hub_reading_title_score({projection},?1) AS score
                FROM collection_x_items AS t INDEXED BY collection_search_title_v1 {visibility}
                ORDER BY score DESC,t.collected_at DESC,t.item_key"
                ))
                .map_err(|e| e.to_string())?;
            ordered = priority.query(&bindings[..7]).map_err(|e| e.to_string())?;
            let atom_filter = prefilter.replace("?8", "?3");
            lookup=c.prepare(&format!("SELECT post_json,read_at FROM collection_x_items t WHERE t.item_key=?2
                AND {candidate}{atom_filter}EXISTS(SELECT 1 FROM json_tree(t.post_json) atom WHERE atom.type='text' AND {contains})")).map_err(|e|e.to_string())?;
            Box::new(|| {
                while let Some(row) = ordered.next()? {
                    if field != "all" && row.get::<_, u32>(2)? == 4 {
                        break;
                    }
                    let key: String = row.get(0)?;
                    let args: [&dyn rusqlite::ToSql; 3] = [&query_lower, &key, &ascii_run];
                    let mut body =
                        lookup.query(&args[..if ascii_run.len() >= 2 { 3 } else { 2 }])?;
                    if let Some(raw) = body.next()? {
                        return Ok(Some((key, raw.get(0)?, row.get(1)?, raw.get(1)?)));
                    }
                }
                Ok(None)
            })
        } else {
            scanned = s.query(bindings.as_slice()).map_err(|e| e.to_string())?;
            Box::new(|| {
                scanned
                    .next()?
                    .map(|r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                    .transpose()
            })
        };
        let mut top = std::collections::BTreeMap::new();
        while let Some((key, raw, at, read)) = next().map_err(|e| e.to_string())? {
            let digest: [u8; 32] = ring::digest::digest(&ring::digest::SHA256, raw.as_bytes())
                .as_ref()
                .try_into()
                .expect("SHA-256 digest");
            let cached = reading_cache().fields.get(&digest).cloned();
            let parse = || -> Result<crate::collection_models::Item, String> {
                Ok(crate::collection_models::Item {
                    key: key.clone(),
                    post: serde_json::from_str(&raw).map_err(|_| "阅读内容损坏")?,
                    collected_at: at,
                    read: read > 0,
                })
            };
            let mut parsed = None;
            let (title, cached_body) = if let Some(fields) = cached {
                (fields.title, fields.body)
            } else {
                let item = parse()?;
                let title = crate::x_bookmarks::storage::display_title(&item);
                parsed = Some(item);
                if title.len() <= 1024 {
                    let mut cache = reading_cache();
                    if cache.fields.len() >= 4096 {
                        cache.fields.clear();
                        cache.body_bytes = 0;
                    }
                    cache.fields.entry(digest).or_insert_with(|| ReadingFields {
                        title: title.clone(),
                        body: None,
                    });
                }
                (title, None)
            };
            // Rank depends only on title, timestamp and identity. Avoid rendering and
            // hashing a potentially long thread once it cannot enter the result set.
            let score = title_score(&title, &query_lower);
            let rank = (
                std::cmp::Reverse(score),
                std::cmp::Reverse(at),
                format!("reading:{key}"),
            );
            if top.len() == limit
                && top
                    .last_key_value()
                    .is_some_and(|(worst, _)| rank >= *worst)
            {
                continue;
            }
            if field != "all" && !query.is_empty() && score == 4 {
                continue;
            }
            let needs_body_match = score == 4 && !query.is_empty();
            let body = if counts.is_none() || needs_body_match {
                if let Some(body) = cached_body.filter(|b| {
                    crate::x_bookmarks::storage::published(&b.timestamp) == b.local_time
                }) {
                    body.text.clone()
                } else {
                    let item = match parsed {
                        Some(item) => item,
                        None => parse()?,
                    };
                    let (text, local_time) =
                        crate::x_bookmarks::storage::render_task_content_with_time(&item);
                    // A plain post renders a single local timestamp. Threads and
                    // quotes have additional clocks and always use the live renderer.
                    if item.post.thread.is_empty()
                        && item.post.quote.is_none()
                        && item.post.published_at.len() <= 128
                        && text.len() <= 1024 * 1024
                    {
                        let timestamp = &item.post.published_at;
                        let mut cache = reading_cache();
                        if text.len() <= 16 * 1024 * 1024 - cache.body_bytes {
                            if let Some(entry) = cache.fields.get_mut(&digest) {
                                if entry.body.is_none() {
                                    entry.body = Some(std::sync::Arc::new(ReadingBody {
                                        text: text.clone(),
                                        timestamp: timestamp.clone(),
                                        local_time,
                                    }));
                                    cache.body_bytes += text.len();
                                }
                            }
                        }
                    }
                    text
                }
            } else {
                String::new()
            };
            if needs_body_match
                && !format!("{title}\n{body}")
                    .to_lowercase()
                    .contains(&query_lower)
            {
                continue;
            }
            if let Some(counts) = counts.as_deref_mut() {
                let count = counts.entry("reading".into()).or_default();
                *count += 1;
                if *count == limit {
                    break;
                }
                continue;
            }
            let hit = result(
                "reading",
                key,
                title,
                body,
                "阅读资料".into(),
                at / 1000,
                query,
            );
            top.insert(rank, hit);
            if top.len() > limit {
                top.pop_last();
            }
            if (ranked || query.is_empty()) && top.len() == limit {
                break;
            }
        }
        hits.extend(top.into_values());
    }
    Ok(hits)
}

pub(super) fn finish(
    mut results: Vec<IndexedSearchResult>,
    limit: usize,
) -> Vec<IndexedSearchResult> {
    results.sort_by(|a, b| {
        b.score
            .unwrap_or(0.0)
            .total_cmp(&a.score.unwrap_or(0.0))
            .then_with(|| b.modified_at.cmp(&a.modified_at))
            .then_with(|| a.entity_key.cmp(&b.entity_key))
    });
    let mut seen = HashSet::new();
    results.retain(|r| seen.insert(r.entity_key.clone()));
    results.truncate(limit);
    results
}

pub(super) fn read_document(
    root: &Path,
    c: &Connection,
    kind: &str,
    id: &str,
) -> Result<String, String> {
    if id.is_empty() || id.len() > 2000 {
        return Err("搜索结果身份无效".into());
    }
    match kind {
        "flashcard" => {
            let (question,answer,explanation,library):(String,String,String,String)=c.query_row("SELECT question,answer,explanation,source_library_id FROM flashcards WHERE id=?1 AND status IN ('active','suspended') AND EXISTS(SELECT 1 FROM flashcard_decks d WHERE d.id=flashcards.deck_id)",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).map_err(|_|"这张闪卡已不存在，请重新搜索")?;
            let db = root.join("craft-search.sqlite3");
            if !library.is_empty()
                && (!visible_library_ids(&db, &c)?.contains(&library)
                    || hidden_library_ids(&db, &c)?.contains(&library))
            {
                return Err("闪卡来源不在当前可见范围，请重新搜索".into());
            }
            Ok(format!(
                "## 问题\n\n{question}\n\n## 答案\n\n{answer}\n\n## 解释\n\n{explanation}"
            ))
        }
        "reading" => {
            let entries = crate::x_bookmarks::evidence_entries(c, &[id.to_owned()], "", 1)?;
            let entry = entries
                .into_iter()
                .find(|e| e.state == "active" && e.status != "abandoned")
                .ok_or("这条阅读资料已移除或归档，请重新搜索")?;
            Ok(crate::x_bookmarks::storage::render_task_content(
                &entry.item,
            ))
        }
        _ => Err("搜索结果类型无效".into()),
    }
}
#[tauri::command]
pub(crate) async fn module_search_document(
    app: AppHandle,
    kind: String,
    id: String,
) -> Result<String, String> {
    let root = active_data_root(&app)?;
    tokio::task::spawn_blocking(move || {
        let _permit = library_runtime::cached_read_permit(&root)?;
        let c = source_evidence::open_read_database(&root)?;
        read_document(&root, &c, &kind, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reading_cjk_prefilter_keeps_escaped_text_ranking_and_unicode_case() {
        let f = source_evidence::tests::Fixture::new();
        f.reading("old", "知识");
        f.reading("new", "其他标题\n知识正文");
        f.reading("metadata", "无关正文");
        f.reading("unicode", "KEY STRAẞE");
        let c = f.c();
        c.execute(
            "UPDATE collection_x_items SET collected_at=3000 WHERE item_key='new'",
            [],
        )
        .unwrap();
        c.execute("UPDATE collection_x_items SET post_json=replace(post_json,'知识','\\u77e5\\u8bc6') WHERE item_key='old'",[]).unwrap();
        c.execute("UPDATE collection_x_items SET post_json=json_set(post_json,'$.author_id','知识') WHERE item_key='metadata'",[]).unwrap();
        let hits = search(&c, "知识", 1, &scope(true), true, false, "all").unwrap();
        assert_eq!(hits[0].document_id, "old");
        let hits = search(&c, "知识", 10, &scope(true), true, false, "all").unwrap();
        assert_eq!(hits.len(), 2);
        assert!(hits.iter().any(|hit| hit.document_id == "new"));
        assert!(!hits.iter().any(|hit| hit.document_id == "metadata"));
        assert_eq!(
            search(&c, "知识", 10, &scope(true), true, false, "title")
                .unwrap()
                .len(),
            1
        );
        for query in ["key", "straße"] {
            let hits = search(&c, query, 10, &scope(true), true, false, "all").unwrap();
            assert_eq!(hits.len(), 1);
            assert_eq!(hits[0].document_id, "unicode");
        }
    }
    #[test]
    fn older_exact_reading_titles_survive_the_limit_and_json_escaping() {
        let f = source_evidence::tests::Fixture::new();
        f.reading("old", "needle");
        f.reading("new", "Other title\nneedle body");
        let c = f.c();
        c.execute(
            "UPDATE collection_x_items SET collected_at=3000 WHERE item_key='new'",
            [],
        )
        .unwrap();
        let hits = search(&c, "needle", 1, &scope(true), true, false, "all").unwrap();
        assert_eq!(hits[0].document_id, "old");
        f.reading("quoted", "hello \"world\" is quoted");
        assert_eq!(
            search(&c, "hello \"world\"", 10, &scope(true), true, false, "all")
                .unwrap()
                .len(),
            1
        );
    }
    #[test]
    fn module_cutoff_keeps_ties_and_preserves_the_requested_scope() {
        assert_eq!(competitive_scope("all", None), Some("all"));
        assert_eq!(competitive_scope("all", Some(4.0)), Some("all"));
        assert_eq!(competitive_scope("all", Some(4.01)), Some("title"));
        assert_eq!(competitive_scope("all", Some(32.0)), Some("title"));
        assert_eq!(competitive_scope("all", Some(32.01)), None);
        assert_eq!(competitive_scope("tag", Some(12.0)), Some("tag"));
        assert_eq!(competitive_scope("title_heading", Some(12.0)), Some("title_heading"));
    }
    #[test]
    fn body_versions_invalidate_previews_without_changing_entity_identity() {
        let f = source_evidence::tests::Fixture::new();
        let c = f.c();
        card(&c, "a", "notes", "first");
        let before = search(&c, "", 10, &scope(false), false, true, "all")
            .unwrap()
            .remove(0);
        assert!(read_document(&f.root, &c, "flashcard", "a")
            .unwrap()
            .contains("first"));
        c.execute(
            "UPDATE flashcards SET explanation='second' WHERE id='a'",
            [],
        )
        .unwrap();
        let after = search(&c, "", 10, &scope(false), false, true, "all")
            .unwrap()
            .remove(0);
        assert_eq!(before.entity_key, after.entity_key);
        assert_ne!(before.id, after.id);
        c.execute("UPDATE libraries SET enabled=0 WHERE id='notes'", [])
            .unwrap();
        assert!(read_document(&f.root, &c, "flashcard", "a").is_err());
    }
    #[test]
    #[ignore = "Explicit daily-data read-only verification; requires HUB_MODULE_SEARCH_REAL_ROOT"]
    fn real_daily_readonly() {
        let root = PathBuf::from(
            std::env::var("HUB_MODULE_SEARCH_REAL_ROOT")
                .expect("Set an explicit existing daily root"),
        );
        let db = root.join("craft-search.sqlite3");
        assert!(db.is_file());
        let c =
            Connection::open_with_flags(&db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        c.execute_batch("PRAGMA query_only=ON").unwrap();
        let hidden = hidden_library_ids(&db, &c).unwrap();
        let libraries = visible_library_ids(&db, &c)
            .unwrap()
            .into_iter()
            .filter(|id| !hidden.contains(id))
            .collect::<Vec<_>>();
        let scope = Scope {
            libraries,
            global: true,
            folders: None,
            documents: None,
            pages: None,
            updated_after: None,
        };
        let selected = serde_json::to_string(&scope.libraries).unwrap();
        let (id,question):(String,String)=c.query_row("SELECT id,question FROM flashcards WHERE length(trim(question))>0 AND (source_library_id='' OR source_library_id IN (SELECT value FROM json_each(?1))) ORDER BY updated_at DESC,id LIMIT 1",[selected],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        let query = question.trim().chars().take(60).collect::<String>();
        let start = std::time::Instant::now();
        let cards = search(&c, &query, 200, &scope, false, true, "all").unwrap();
        assert!(cards.iter().any(|r| r.document_id == id));
        let card_ms = start.elapsed().as_millis();
        assert!(read_document(&root, &c, "flashcard", &id)
            .unwrap()
            .contains(&question));
        let (key,raw):(String,String)=c.query_row("SELECT t.item_key,t.post_json FROM collection_x_items t WHERE COALESCE((SELECT state FROM collection_lifecycle WHERE item_key=t.item_key),'active')='active' AND COALESCE((SELECT status FROM collection_x_properties WHERE item_key=t.item_key),'unread')<>'abandoned' AND length(trim(json_extract(t.post_json,'$.text')))>0 ORDER BY collected_at DESC,item_key LIMIT 1",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        let post: crate::collection_models::Post = serde_json::from_str(&raw).unwrap();
        let query = post.text.trim().chars().take(60).collect::<String>();
        let start = std::time::Instant::now();
        let readings = search(&c, &query, 200, &scope, true, false, "all").unwrap();
        assert!(readings.iter().any(|r| r.document_id == key));
        let reading_ms = start.elapsed().as_millis();
        assert!(!read_document(&root, &c, "reading", &key)
            .unwrap()
            .is_empty());
        let card_count: i64 = c
            .query_row("SELECT count(*) FROM flashcards", [], |r| r.get(0))
            .unwrap();
        let reading_count: i64 = c
            .query_row("SELECT count(*) FROM collection_x_items", [], |r| r.get(0))
            .unwrap();
        eprintln!("Daily readonly: cards={card_count}, readings={reading_count}, card_query_ms={card_ms}, reading_query_ms={reading_ms}, exact targets and previews verified; no source content logged");
    }
    fn scope(global: bool) -> Scope {
        Scope {
            libraries: vec!["notes".into()],
            global,
            folders: None,
            documents: None,
            pages: None,
            updated_after: None,
        }
    }
    fn card(c: &Connection, id: &str, library: &str, explanation: &str) {
        c.execute("INSERT OR IGNORE INTO flashcard_decks(id,name,created_at,updated_at) VALUES('deck','知识',1,1)",[]).unwrap();
        c.execute("INSERT INTO flashcards(id,deck_id,question,answer,explanation,source_library_id,created_at,updated_at,due_at) VALUES(?1,'deck','可见问题','答案',?2,?3,1,1,1)",params![id,explanation,library]).unwrap();
    }
    #[test]
    fn card_fields_respect_scope_title_filter_and_native_identity() {
        let f = source_evidence::tests::Fixture::new();
        let c = f.c();
        card(&c, "a", "notes", "独特解释");
        card(&c, "b", "private", "独特解释");
        card(&c, "own", "", "独特解释");
        let global = search(&c, "独特解释", 20, &scope(true), false, true, "all").unwrap();
        assert_eq!(global.len(), 2);
        assert!(global
            .iter()
            .all(|r| r.provider == "hub" && r.content_type == "flashcard"));
        assert_eq!(
            search(&c, "独特解释", 20, &scope(false), false, true, "all")
                .unwrap()
                .len(),
            1
        );
        assert!(
            search(&c, "独特解释", 20, &scope(true), false, true, "title")
                .unwrap()
                .is_empty()
        );
        let mut empty = scope(false);
        empty.libraries.clear();
        assert!(search(&c, "", 20, &empty, true, true, "all")
            .unwrap()
            .is_empty());
    }
    #[test]
    fn module_changes_are_visible_without_index_rebuild_and_archives_stay_out() {
        let f = source_evidence::tests::Fixture::new();
        let c = f.c();
        card(&c, "a", "notes", "OldWord");
        f.reading("r", "OldWord 阅读正文");
        assert_eq!(
            search(&c, "OldWord", 20, &scope(true), true, true, "all")
                .unwrap()
                .len(),
            2
        );
        c.execute(
            "UPDATE flashcards SET explanation='NewWord',updated_at=2 WHERE id='a'",
            [],
        )
        .unwrap();
        c.execute("UPDATE collection_x_items SET post_json=replace(post_json,'OldWord','NewWord') WHERE item_key='r'",[]).unwrap();
        drop(c);
        let c = f.c();
        assert!(search(&c, "OldWord", 20, &scope(true), true, true, "all")
            .unwrap()
            .is_empty());
        assert_eq!(
            search(&c, "NewWord", 20, &scope(true), true, true, "all")
                .unwrap()
                .len(),
            2
        );
        c.execute(
            "INSERT INTO collection_lifecycle(item_key,state) VALUES('r','archived')",
            [],
        )
        .unwrap();
        c.execute("DELETE FROM flashcards WHERE id='a'", [])
            .unwrap();
        assert!(search(&c, "NewWord", 20, &scope(true), true, true, "all")
            .unwrap()
            .is_empty());
    }
    #[test]
    fn reading_titles_follow_the_transaction_even_when_stored_hash_is_unchanged() {
        let f = source_evidence::tests::Fixture::new();
        f.reading("r", "First title");
        let reader = f.c();
        let writer = f.c();
        let lookup = |c: &Connection, word| {
            search(c, word, 1, &scope(true), true, false, "title")
                .unwrap()
                .into_iter()
                .map(|r| r.title)
                .collect::<Vec<_>>()
        };
        assert_eq!(lookup(&reader, "First"), ["First title"]);
        writer.execute_batch("BEGIN; UPDATE collection_x_items SET post_json=replace(post_json,'First','Second') WHERE item_key='r';").unwrap();
        assert_eq!(lookup(&writer, "Second"), ["Second title"]);
        assert_eq!(lookup(&reader, "First"), ["First title"]);
        writer
            .execute_batch("DELETE FROM collection_x_items WHERE item_key='r'")
            .unwrap();
        assert!(lookup(&writer, "Second").is_empty());
        writer.execute_batch("ROLLBACK").unwrap();
        assert_eq!(lookup(&writer, "First"), ["First title"]);
        writer.execute_batch("UPDATE collection_x_items SET post_json=replace(post_json,'First','Third') WHERE item_key='r';").unwrap();
        assert_eq!(lookup(&reader, "Third"), ["Third title"]);
        writer
            .execute_batch("DELETE FROM collection_x_items WHERE item_key='r'")
            .unwrap();
        assert!(lookup(&reader, "Third").is_empty());
    }
    #[test]
    fn module_identity_deduplicates_within_each_type_and_limit_is_stable() {
        let make = |kind, id| {
            result(
                kind,
                id,
                String::from("标题"),
                String::from("正文"),
                String::new(),
                1,
                "",
            )
        };
        let hits = finish(
            vec![
                make("reading", "same".into()),
                make("flashcard", "same".into()),
                make("reading", "same".into()),
            ],
            10,
        );
        assert_eq!(hits.len(), 2);
        assert_ne!(hits[0].entity_key, hits[1].entity_key);
    }
    #[test]
    fn large_card_catalog_keeps_query_and_result_limit_in_the_database() {
        let f = source_evidence::tests::Fixture::new();
        let mut c = f.c();
        card(&c, "first", "notes", "needle");
        let tx = c.transaction().unwrap();
        {
            let mut insert=tx.prepare("INSERT INTO flashcards(id,deck_id,question,answer,explanation,source_library_id,created_at,updated_at,due_at) VALUES(?1,'deck','Bulk question','Answer',?2,'notes',1,1,1)").unwrap();
            for i in 0..10000 {
                insert
                    .execute(params![
                        format!("bulk-{i}"),
                        if i % 1000 == 0 { "needle" } else { "other" }
                    ])
                    .unwrap();
            }
        }
        tx.commit().unwrap();
        let hits = search(&c, "needle", 4, &scope(false), false, true, "all").unwrap();
        assert_eq!(hits.len(), 4);
        assert!(hits.iter().all(|r| r.snippet.contains("needle")));
    }
}
