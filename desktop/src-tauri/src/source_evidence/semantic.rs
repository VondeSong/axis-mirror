//! Rebuildable paragraph vectors. The primary database owns visibility and
//! removes deleted/disabled records in the same transaction as the source.
use super::*;
use crate::shared_memory::embedding;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const CHUNK_CHARS: usize = 320;
const DOCUMENT_BATCH: usize = 16;
const MODEL: &str = embedding::MODEL;
const PARAGRAPH_FORMAT: &str = "semantic-paragraph-v2-body";
static BUILD: Mutex<()> = Mutex::new(());

#[cfg(windows)]
mod vector_index;

#[cfg(test)]
mod tests;

pub(crate) fn migrate(c: &Connection) -> Result<(), String> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS axis_semantic_documents(
            library_id TEXT NOT NULL,document_id TEXT NOT NULL,model_id TEXT NOT NULL,
            binding TEXT NOT NULL,content_hash TEXT NOT NULL,dirty INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(library_id,document_id)
         ) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS axis_semantic_chunks(
            library_id TEXT NOT NULL,document_id TEXT NOT NULL,page_id TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,heading TEXT NOT NULL,start_char INTEGER NOT NULL,
            end_char INTEGER NOT NULL,chunk_sha256 TEXT NOT NULL,model_id TEXT NOT NULL,
            vector_blob BLOB NOT NULL,
            PRIMARY KEY(library_id,document_id,page_id,chunk_index)
         ) WITHOUT ROWID;
         CREATE VIEW IF NOT EXISTS axis_semantic_notes AS
            SELECT d.* FROM documents d WHERE d.provider<>'dida365' OR EXISTS(
                SELECT 1 FROM dida_tasks t WHERE t.library_id=d.space_id AND t.task_id=d.id
                AND upper(t.kind)='NOTE'
            );
         CREATE TRIGGER IF NOT EXISTS axis_semantic_document_dirty
         AFTER UPDATE OF content_hash,title,path,provider,blob_hash ON documents
         WHEN old.content_hash<>new.content_hash OR old.title<>new.title OR old.path<>new.path
              OR old.provider<>new.provider OR old.blob_hash IS NOT new.blob_hash
         BEGIN
            UPDATE axis_semantic_documents SET dirty=1 WHERE library_id=old.space_id AND document_id=old.id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_semantic_body_dirty AFTER UPDATE OF markdown ON documents
         WHEN old.markdown<>new.markdown
         BEGIN
            UPDATE axis_semantic_documents SET dirty=1 WHERE library_id=old.space_id AND document_id=old.id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_semantic_document_delete AFTER DELETE ON documents BEGIN
            DELETE FROM axis_semantic_documents WHERE library_id=old.space_id AND document_id=old.id;
            DELETE FROM axis_semantic_chunks WHERE library_id=old.space_id AND document_id=old.id;
            UPDATE axis_library_changes SET diff_json=NULL WHERE library_id=old.space_id AND document_id=old.id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_semantic_trash_insert AFTER INSERT ON task_sync_craft_trash_documents BEGIN
            DELETE FROM axis_semantic_documents WHERE library_id=new.library_id AND document_id=new.document_id;
            DELETE FROM axis_semantic_chunks WHERE library_id=new.library_id AND document_id=new.document_id;
            UPDATE axis_library_changes SET diff_json=NULL WHERE library_id=new.library_id AND document_id=new.document_id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_semantic_library_update AFTER UPDATE ON libraries
         WHEN new.enabled=0 AND old.enabled<>0 OR old.location IS NOT new.location OR old.provider<>new.provider
         BEGIN
            DELETE FROM axis_semantic_documents WHERE library_id=old.id;
            DELETE FROM axis_semantic_chunks WHERE library_id=old.id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_semantic_library_delete AFTER DELETE ON libraries BEGIN
            DELETE FROM axis_semantic_documents WHERE library_id=old.id;
            DELETE FROM axis_semantic_chunks WHERE library_id=old.id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_semantic_dida_kind_update AFTER UPDATE OF kind ON dida_tasks
         WHEN upper(old.kind)='NOTE' AND upper(new.kind)<>'NOTE'
         BEGIN
            DELETE FROM axis_semantic_documents WHERE library_id=old.library_id AND document_id=old.task_id;
            DELETE FROM axis_semantic_chunks WHERE library_id=old.library_id AND document_id=old.task_id;
            UPDATE axis_library_changes SET diff_json=NULL WHERE library_id=old.library_id AND document_id=old.task_id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_semantic_dida_delete AFTER DELETE ON dida_tasks
         WHEN upper(old.kind)='NOTE'
         BEGIN
            DELETE FROM axis_semantic_documents WHERE library_id=old.library_id AND document_id=old.task_id;
            DELETE FROM axis_semantic_chunks WHERE library_id=old.library_id AND document_id=old.task_id;
         END;",
    ).map_err(|e| e.to_string())
}

pub(crate) fn clear_for_backup(c: &Connection) -> Result<(), String> {
    // Old portable formats never had these rebuildable tables.
    if c.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='axis_semantic_documents')",
        [],
        |r| r.get::<_, bool>(0),
    )
    .map_err(|e| e.to_string())?
    {
        c.execute_batch("PRAGMA secure_delete=ON; DELETE FROM axis_semantic_chunks; DELETE FROM axis_semantic_documents;")
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Debug)]
struct Chunk {
    page: String,
    index: usize,
    heading: String,
    start: usize,
    end: usize,
    hash: String,
    input: String,
}

fn chunk_hash(heading: &str, body: &str) -> String {
    // The same source span must be re-encoded when the embedding input changes.
    fingerprint(&json!([PARAGRAPH_FORMAT, heading, body]))
}

fn chunks_for_page(page: &str, title: &str, body: &str, chunks: &mut Vec<Chunk>) {
    let mut heading: String = title.chars().take(180).collect();
    let mut index = 0;
    let mut position = 0;
    let mut paragraph_start = 0;
    let mut paragraph = String::new();
    let mut push_paragraph = |paragraph: &mut String, start: usize, heading: &str| {
        let chars: Vec<_> = paragraph.chars().collect();
        for (i, part) in chars.chunks(CHUNK_CHARS).enumerate() {
            let text: String = part.iter().collect();
            if text.trim().is_empty() {
                continue;
            }
            let start = start + i * CHUNK_CHARS;
            chunks.push(Chunk {
                page: page.into(),
                index,
                heading: heading.into(),
                start,
                end: start + part.len(),
                hash: chunk_hash(heading, &text),
                input: text,
            });
            index += 1;
        }
        paragraph.clear();
    };
    for line in body.split_inclusive('\n') {
        let trimmed = line.trim();
        let heading_text = trimmed
            .strip_prefix('#')
            .and_then(|text| text.trim_start_matches('#').strip_prefix(' '));
        let separate = heading_text.is_some()
            || trimmed.is_empty()
            || trimmed.starts_with("- ")
            || trimmed.starts_with("* ")
            || trimmed.starts_with("> ");
        if separate {
            push_paragraph(&mut paragraph, paragraph_start, &heading);
        }
        if let Some(text) = heading_text {
            heading = text.trim().chars().take(180).collect();
        }
        if !trimmed.is_empty() {
            if paragraph.is_empty() {
                paragraph_start = position;
            }
            paragraph.push_str(line);
        }
        position += line.chars().count();
        if heading_text.is_some() {
            push_paragraph(&mut paragraph, paragraph_start, &heading);
        }
    }
    push_paragraph(&mut paragraph, paragraph_start, &heading);
}

fn chunks_for_document(
    provider: &str,
    document: &str,
    snapshot: &Snapshot,
) -> Result<Vec<Chunk>, String> {
    let mut chunks = Vec::new();
    if provider == PROVIDER_CRAFT {
        let pages = content::craft_page_nodes(&snapshot.body, document)?;
        let mut entries =
            std::collections::BTreeMap::from([(document.to_owned(), snapshot.title.clone())]);
        entries.extend(pages.into_iter().map(|page| (page.id, page.title)));
        for (id, title) in entries {
            if let Some(body) = content::craft_page_evidence(&snapshot.body, document, &id) {
                chunks_for_page(&id, &title, &body, &mut chunks);
            }
        }
    } else {
        chunks_for_page("", &snapshot.title, &snapshot.body, &mut chunks);
    }
    Ok(chunks)
}

fn vector_bytes(vector: &[f32]) -> Vec<u8> {
    vector.iter().flat_map(|x| x.to_le_bytes()).collect()
}

fn binding(root: &Path) -> Result<String, String> {
    let root = fs::canonicalize(root).map_err(|e| e.to_string())?;
    Ok(fingerprint(&json!([
        crate::display_local_path(&root),
        PARAGRAPH_FORMAT
    ])))
}

fn purge(
    c: &Connection,
    visible: &[String],
    exclusions: &path_exclusions::PathExclusions,
) -> Result<(), String> {
    let rules = json!(visible).to_string();
    for table in ["axis_semantic_chunks", "axis_semantic_documents"] {
        c.execute(
            &format!(
                "DELETE FROM {table} WHERE library_id NOT IN (SELECT value FROM json_each(?1))"
            ),
            [&rules],
        )
        .map_err(|e| e.to_string())?;
    }
    if exclusions.rules().is_empty() {
        return Ok(());
    }
    let mut q = c
        .prepare(
            "SELECT s.library_id,s.document_id,d.path FROM axis_semantic_documents s
         JOIN documents d ON d.space_id=s.library_id AND d.id=s.document_id",
        )
        .map_err(|e| e.to_string())?;
    let rows = q
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    for (lib, doc, path) in rows {
        if exclusions.excludes(&lib, &path) {
            for table in ["axis_semantic_chunks", "axis_semantic_documents"] {
                c.execute(
                    &format!("DELETE FROM {table} WHERE library_id=?1 AND document_id=?2"),
                    params![lib, doc],
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

pub(crate) fn refresh(root: &Path, library: Option<&str>) -> Result<usize, String> {
    let _build = BUILD.lock().map_err(|_| "语义索引任务状态不可用")?;
    let db = root.join("craft-search.sqlite3");
    let permit = library_runtime::cached_read_permit(root)?;
    let c = open_read_database(root)?;
    let visible = visible_library_ids(&db, &c)?;
    if library.is_some_and(|id| !visible.iter().any(|allowed| allowed == id)) {
        return Err("资料库当前不可用于语义索引".into());
    }
    let exclusions = path_exclusions::PathExclusions::load(&c, &visible)?;
    // Use a write transaction only if there is something to remove.
    let has_purge = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM axis_semantic_documents WHERE library_id NOT IN (SELECT value FROM json_each(?1)))",
        [json!(visible).to_string()], |r| r.get::<_,bool>(0),
    ).map_err(|e| e.to_string())?;
    if has_purge || !exclusions.rules().is_empty() {
        let (mut writer, _lock) = crate::database::open_write_database(&db)?;
        let tx = writer.transaction().map_err(|e| e.to_string())?;
        let current = visible_library_ids(&db, &tx)?;
        let rules = path_exclusions::PathExclusions::load(&tx, &current)?;
        purge(&tx, &current, &rules)?;
        permit.commit(|| tx.commit().map_err(|e| e.to_string()))?;
    }
    let key = binding(root)?;
    let reader = EvidenceReader::new(root, EvidenceScope::new(visible.clone(), vec![])?);
    let mut stmt = c.prepare(
        "SELECT d.space_id,d.id,d.path,d.provider,l.location FROM axis_semantic_notes d
         JOIN libraries l ON l.id=d.space_id AND l.enabled=1
         LEFT JOIN axis_semantic_documents s ON s.library_id=d.space_id AND s.document_id=d.id
         WHERE d.space_id IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR d.space_id=?2)
         AND (s.document_id IS NULL OR s.content_hash<>d.content_hash
            OR s.dirty<>0 OR s.binding<>?3 OR s.model_id<>?4)
         AND NOT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents t WHERE t.library_id=d.space_id AND t.document_id=d.id)
         ORDER BY d.space_id,d.id"
    ).map_err(|e| e.to_string())?;
    let mut rows = stmt
        .query(params![json!(visible).to_string(), library, key, MODEL])
        .map_err(|e| e.to_string())?;
    let mut documents = Vec::new();
    while documents.len() < DOCUMENT_BATCH {
        let Some(row) = rows.next().map_err(|e| e.to_string())? else {
            break;
        };
        let lib: String = row.get(0).map_err(|e| e.to_string())?;
        let id: String = row.get(1).map_err(|e| e.to_string())?;
        let path: String = row.get(2).map_err(|e| e.to_string())?;
        if exclusions.excludes(&lib, &path) {
            continue;
        }
        let provider: String = row.get(3).map_err(|e| e.to_string())?;
        let location: Option<String> = row.get(4).map_err(|e| e.to_string())?;
        let locator = EvidenceLocator::Note {
            library_id: lib.clone(),
            document_id: id.clone(),
            page_id: None,
        };
        let Ok(snapshot) = reader.snapshot(&c, &visible, &locator) else {
            continue;
        };
        let Ok(chunks) = chunks_for_document(&provider, &id, &snapshot) else {
            continue;
        };
        documents.push((
            lib,
            id,
            provider,
            location,
            locator,
            snapshot.version,
            chunks,
        ));
    }
    drop(rows);
    drop(stmt);
    let mut worker = None;
    let mut completed = 0;
    for (lib, id, provider, location, locator, version, chunks) in documents {
        permit.checkpoint()?;
        let mut vectors = HashMap::new();
        let mut cached = c
            .prepare_cached(
                "SELECT DISTINCT chunk_sha256,vector_blob FROM axis_semantic_chunks
             WHERE library_id=?1 AND document_id=?2 AND model_id=?3",
            )
            .map_err(|e| e.to_string())?;
        for row in cached
            .query_map(params![lib, id, MODEL], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
            })
            .map_err(|e| e.to_string())?
        {
            let (hash, bytes) = row.map_err(|e| e.to_string())?;
            if bytes.len() == embedding::DIMENSIONS * 4 {
                vectors.insert(hash, bytes);
            }
        }
        drop(cached);
        let mut new = Vec::new();
        let mut seen = HashSet::new();
        for chunk in &chunks {
            if !vectors.contains_key(&chunk.hash) && seen.insert(&chunk.hash) {
                new.push(chunk);
            }
        }
        for batch in new.chunks(embedding::BATCH) {
            permit.checkpoint()?;
            if worker.is_none() {
                worker = Some(embedding::Worker::start(root, true)?);
            }
            let texts: Vec<_> = batch.iter().map(|chunk| chunk.input.clone()).collect();
            let embedded =
                worker
                    .as_mut()
                    .unwrap()
                    .embed(&texts, false, Duration::from_secs(45))?;
            for (chunk, vector) in batch.iter().zip(embedded) {
                vectors.insert(chunk.hash.clone(), vector_bytes(&vector));
            }
        }
        let (mut writer, _lock) = crate::database::open_write_database(&db)?;
        let tx = writer.transaction().map_err(|e| e.to_string())?;
        if reader.version_in_transaction(&tx, &locator).ok().as_ref() != Some(&version) {
            continue;
        }
        let hash: Option<String> = tx
            .query_row(
                "SELECT d.content_hash FROM axis_semantic_notes d JOIN libraries l ON l.id=d.space_id
                 WHERE d.space_id=?1 AND d.id=?2 AND d.provider=?3 AND l.location IS ?4",
                params![lib, id, provider, location],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(hash) = hash else { continue };
        store(&tx, &lib, &id, &key, &hash, &chunks, &vectors)?;
        permit.commit(|| tx.commit().map_err(|e| e.to_string()))?;
        completed += 1;
    }
    Ok(completed)
}

fn store(
    c: &Connection,
    lib: &str,
    doc: &str,
    binding: &str,
    hash: &str,
    chunks: &[Chunk],
    vectors: &HashMap<String, Vec<u8>>,
) -> Result<(), String> {
    c.execute(
        "DELETE FROM axis_semantic_chunks WHERE library_id=?1 AND document_id=?2",
        params![lib, doc],
    )
    .map_err(|e| e.to_string())?;
    let mut insert = c
        .prepare_cached("INSERT INTO axis_semantic_chunks VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)")
        .map_err(|e| e.to_string())?;
    for chunk in chunks {
        let vector = vectors.get(&chunk.hash).ok_or("缺少语义段落向量")?;
        insert
            .execute(params![
                lib,
                doc,
                chunk.page,
                chunk.index,
                chunk.heading,
                chunk.start,
                chunk.end,
                chunk.hash,
                MODEL,
                vector
            ])
            .map_err(|e| e.to_string())?;
    }
    c.execute(
        "INSERT OR REPLACE INTO axis_semantic_documents VALUES(?1,?2,?3,?4,?5,0)",
        params![lib, doc, MODEL, binding, hash],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub(super) fn trashed(c: &Connection, library: &str, document: &str) -> Result<bool, String> {
    c.query_row("SELECT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents WHERE library_id=?1 AND document_id=?2)",
        params![library,document],|r|r.get(0)).map_err(|e|e.to_string())
}

const MAX_PASSAGES_PER_PAGE: usize = 3;

struct PassageHit {
    heading: String,
    start: usize,
    end: usize,
    hash: String,
    score: f32,
}

struct Hit {
    locator: EvidenceLocator,
    heading: String,
    start: usize,
    end: usize,
    hash: String,
    score: f32,
    extras: Vec<PassageHit>,
}

fn spans_overlap_substantially(a_start: usize, a_end: usize, b_start: usize, b_end: usize) -> bool {
    let overlap = a_end.min(b_end).saturating_sub(a_start.max(b_start));
    let min_len = a_end
        .saturating_sub(a_start)
        .min(b_end.saturating_sub(b_start));
    overlap > 0 && overlap * 2 >= min_len.max(1)
}

pub(super) fn decompose_query(query: &str) -> Vec<String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if trimmed.chars().count() < 8 {
        return vec![trimmed.to_owned()];
    }
    const STOP_FRAMES: &[&str] = &[
        "请问", "帮我找一下", "帮我找", "帮我查一下", "帮我查", "查找", "查询", "搜索",
        "我想知道", "想知道", "有没有", "是否", "我在", "我之前", "之前", "上次", "最近",
        "哪里", "哪个", "哪些", "什么", "怎么", "如何", "为什么", "为何",
    ];
    let mut stripped = trimmed.to_owned();
    for frame in STOP_FRAMES {
        stripped = stripped.replace(frame, " ");
    }
    const SEPARATORS: &[&str] = &[
        "的时候", "时候", "之后", "之前", "里面", "当中", "里的", "中的", "关于", "有关",
        "以及", "并且", "或者", "但是", "还是", "怎么", "如何", "什么", "哪些", "哪个",
        "有没有", "是否", "的", "在", "对", "把", "将", "与", "和", "及", "，", ",", "。",
        ".", "?", "？", "!", "！", ";", "；", ":", "：", "、",
    ];
    for sep in SEPARATORS {
        stripped = stripped.replace(sep, " ");
    }
    let mut parts = Vec::<String>::new();
    for token in stripped.split_whitespace() {
        if token.chars().count() >= 2 && token != trimmed && !parts.iter().any(|p| p == token) {
            parts.push(token.to_owned());
        }
    }
    if parts.len() < 2 {
        return vec![trimmed.to_owned()];
    }
    let mut subs = vec![trimmed.to_owned()];
    if parts.len() == 2 {
        subs.extend(parts);
    } else {
        let mid = parts.len() / 2;
        let left = parts[..mid].join(" ");
        let right = parts[mid..].join(" ");
        let last = parts.last().cloned().unwrap_or_default();
        for candidate in [left, right, last] {
            if !candidate.is_empty() && !subs.iter().any(|s| s == &candidate) && subs.len() < 4 {
                subs.push(candidate);
            }
        }
    }
    subs
}

pub(super) fn available(
    reader: &EvidenceReader,
    c: &Connection,
    libraries: &[String],
    filter: &search::SearchRequest,
) -> Result<bool, String> {
    let key = binding(&reader.root)?;
    let selected: Vec<_> = libraries
        .iter()
        .filter(|lib| filter.includes_library(lib))
        .cloned()
        .collect();
    if selected.is_empty() {
        return Ok(false);
    }
    let exclusions = path_exclusions::PathExclusions::load(c, &selected)?;
    let mut q = c.prepare_cached(
        "SELECT i.library_id,i.document_id,d.path
         FROM axis_semantic_documents i
         JOIN axis_semantic_notes d ON d.space_id=i.library_id AND d.id=i.document_id
         WHERE i.dirty=0 AND i.content_hash=d.content_hash AND i.binding=?2 AND i.model_id=?3
         AND i.library_id IN (SELECT value FROM json_each(?1))
         AND (i.library_id IN (SELECT value FROM json_each(?4)) OR EXISTS (
            SELECT 1 FROM json_each(?5) j
             WHERE json_extract(j.value,'$.libraryId')=i.library_id AND json_extract(j.value,'$.documentId')=i.document_id
         ))
         AND NOT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents t WHERE t.library_id=i.library_id AND t.document_id=i.document_id)
         AND EXISTS(
            SELECT 1 FROM axis_semantic_chunks s
            WHERE s.library_id=i.library_id AND s.document_id=i.document_id AND s.model_id=?3
            AND (i.library_id IN (SELECT value FROM json_each(?4)) OR EXISTS (
                SELECT 1 FROM json_each(?5) j
                WHERE json_extract(j.value,'$.libraryId')=s.library_id AND json_extract(j.value,'$.documentId')=s.document_id
                AND (json_extract(j.value,'$.pageId') IS NULL OR json_extract(j.value,'$.pageId')=s.page_id)
            ))
         )"
    ).map_err(|e| e.to_string())?;
    let mut rows = q
        .query(params![
            json!(selected).to_string(),
            key,
            MODEL,
            json!(reader.scope.library_ids).to_string(),
            json!(reader.scope.notes).to_string()
        ])
        .map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let library: String = row.get(0).map_err(|e| e.to_string())?;
        let path: String = row.get(2).map_err(|e| e.to_string())?;
        if !exclusions.excludes(&library, &path) {
            return Ok(true);
        }
    }
    Ok(false)
}

struct PageMatch {
    locator: EvidenceLocator,
    passages: Vec<PassageHit>,
}

impl PageMatch {
    fn new(locator: EvidenceLocator) -> Self {
        Self {
            locator,
            passages: Vec::with_capacity(MAX_PASSAGES_PER_PAGE),
        }
    }

    fn record(&mut self, score: f32, row: &rusqlite::Row<'_>) -> Result<(), String> {
        if score < 0.36 {
            return Ok(());
        }
        if self.passages.len() == MAX_PASSAGES_PER_PAGE
            && self
                .passages
                .last()
                .is_some_and(|tail| score <= tail.score)
        {
            return Ok(());
        }
        let start: usize = row.get(2).map_err(|e| e.to_string())?;
        let end: usize = row.get(3).map_err(|e| e.to_string())?;
        if self.passages.iter().any(|existing| {
            existing.score >= score
                && spans_overlap_substantially(existing.start, existing.end, start, end)
        }) {
            return Ok(());
        }
        self.passages.retain(|existing| {
            existing.score >= score
                || !spans_overlap_substantially(existing.start, existing.end, start, end)
        });
        let entry = PassageHit {
            heading: row.get(1).map_err(|e| e.to_string())?,
            start,
            end,
            hash: row.get(4).map_err(|e| e.to_string())?,
            score,
        };
        let pos = self
            .passages
            .partition_point(|existing| existing.score >= entry.score);
        if pos < MAX_PASSAGES_PER_PAGE {
            self.passages.insert(pos, entry);
            self.passages.truncate(MAX_PASSAGES_PER_PAGE);
        }
        Ok(())
    }

    fn retain(self, best: &mut Vec<Hit>, limit: usize) {
        let mut iter = self.passages.into_iter();
        let Some(primary) = iter.next() else {
            return;
        };
        let hit = Hit {
            locator: self.locator,
            heading: primary.heading,
            start: primary.start,
            end: primary.end,
            hash: primary.hash,
            score: primary.score,
            extras: iter.collect(),
        };
        let index = best.partition_point(|previous| {
            previous.score > hit.score
                || (previous.score == hit.score
                    && note_order(&previous.locator) <= note_order(&hit.locator))
        });
        if index < limit {
            best.insert(index, hit);
            best.truncate(limit);
        }
    }
}

fn note_order(locator: &EvidenceLocator) -> Option<(&str, &str, Option<&str>)> {
    if let EvidenceLocator::Note {
        library_id,
        document_id,
        page_id,
    } = locator
    {
        Some((library_id, document_id, page_id.as_deref()))
    } else {
        None
    }
}

#[allow(dead_code)]
pub(super) fn search(
    reader: &EvidenceReader,
    c: &Connection,
    libraries: &[String],
    filter: &search::SearchRequest,
    query_vector: &[f32],
    limit: usize,
) -> Result<(Vec<EvidenceCandidate>, bool), String> {
    let mut doc_cache = NoteDocCache::default();
    search_multi(
        reader,
        c,
        libraries,
        filter,
        &[query_vector.to_vec()],
        limit,
        &mut doc_cache,
    )
}

pub(super) fn search_multi(
    reader: &EvidenceReader,
    c: &Connection,
    libraries: &[String],
    filter: &search::SearchRequest,
    query_vectors: &[Vec<f32>],
    limit: usize,
    doc_cache: &mut NoteDocCache,
) -> Result<(Vec<EvidenceCandidate>, bool), String> {
    let Some(query_vector) = query_vectors.first() else {
        return Ok((Vec::new(), true));
    };
    let key = binding(&reader.root)?;
    let selected: Vec<_> = libraries
        .iter()
        .filter(|lib| filter.includes_library(lib))
        .cloned()
        .collect();
    let exclusions = path_exclusions::PathExclusions::load(c, &selected)?;
    // Check document eligibility once, before fetching any of its vectors.
    let mut documents = c.prepare_cached(
        "SELECT i.library_id,i.document_id,d.path,
                json_array(i.content_hash,d.title,d.path,d.provider,d.blob_hash)
         FROM axis_semantic_documents i
         JOIN axis_semantic_notes d ON d.space_id=i.library_id AND d.id=i.document_id
         JOIN libraries l ON l.id=i.library_id AND l.enabled=1
         WHERE i.library_id IN (SELECT value FROM json_each(?1))
         AND (i.library_id IN (SELECT value FROM json_each(?2)) OR EXISTS (
             SELECT 1 FROM json_each(?3) j
             WHERE json_extract(j.value,'$.libraryId')=i.library_id AND json_extract(j.value,'$.documentId')=i.document_id
         ))
         AND i.dirty=0 AND i.binding=?4 AND i.model_id=?5 AND i.content_hash=d.content_hash
         AND NOT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents t WHERE t.library_id=i.library_id AND t.document_id=i.document_id)
         ORDER BY i.library_id,i.document_id"
    ).map_err(|e| e.to_string())?;
    let mut chunks = c
        .prepare_cached(
            "SELECT page_id,heading,start_char,end_char,chunk_sha256,vector_blob
         FROM axis_semantic_chunks
         WHERE library_id=?1 AND document_id=?2 AND model_id=?3
         AND (?4 OR page_id IN (SELECT value FROM json_each(?5)))
         ORDER BY page_id,chunk_index",
        )
        .map_err(|e| e.to_string())?;
    let mut documents = documents
        .query(params![
            json!(selected).to_string(),
            json!(reader.scope.library_ids).to_string(),
            json!(reader.scope.notes).to_string(),
            key,
            MODEL
        ])
        .map_err(|e| e.to_string())?;

    let mut best = Vec::new();
    let deadline = Instant::now() + Duration::from_millis(950);
    let deadline = reader
        .control
        .as_ref()
        .map_or(deadline, |control| control.deadline(deadline));
    let mut eligible = Vec::new();
    while let Some(row) = documents.next().map_err(|e| e.to_string())? {
        if Instant::now() >= deadline {
            return Ok((Vec::new(), false));
        }
        let library_id: String = row.get(0).map_err(|e| e.to_string())?;
        let path: String = row.get(2).map_err(|e| e.to_string())?;
        if exclusions.excludes(&library_id, &path) {
            continue;
        }
        let document_id: String = row.get(1).map_err(|e| e.to_string())?;
        let version: String = row.get(3).map_err(|e| e.to_string())?;
        eligible.push((library_id, document_id, version));
    }
    #[cfg(windows)]
    if !eligible.is_empty() {
        if let Some(cached) =
            vector_index::search(reader, &mut eligible, query_vectors, limit, deadline)
        {
            best = cached;
        }
    }
    let mut complete = true;
    for (library_id, document_id, _version) in eligible {
        if Instant::now() >= deadline {
            complete = false;
            break;
        }
        let document_locator = EvidenceLocator::Note {
            library_id: library_id.clone(),
            document_id: document_id.clone(),
            page_id: None,
        };
        let all_pages = reader.scope.permits_note(&document_locator);
        let exact_pages = if all_pages {
            "[]".into()
        } else {
            let pages: Vec<_> = reader
                .scope
                .notes
                .iter()
                .filter_map(|note| match note {
                    EvidenceLocator::Note {
                        library_id: lib,
                        document_id: doc,
                        page_id: Some(page),
                    } if lib == &library_id && doc == &document_id => Some(page),
                    _ => None,
                })
                .collect();
            json!(pages).to_string()
        };
        let mut rows = chunks
            .query(params![
                library_id,
                document_id,
                MODEL,
                all_pages,
                exact_pages
            ])
            .map_err(|e| e.to_string())?;
        let mut page_id = None;
        let mut page: Option<PageMatch> = None;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            if Instant::now() >= deadline {
                complete = false;
                break;
            }
            let id = row
                .get_ref(0)
                .map_err(|e| e.to_string())?
                .as_str()
                .map_err(|e| e.to_string())?;
            if page_id.as_deref() != Some(id) {
                if let Some(previous) = page.take() {
                    previous.retain(&mut best, limit);
                }
                page_id = Some(id.to_owned());
                let locator = EvidenceLocator::Note {
                    library_id: library_id.clone(),
                    document_id: document_id.clone(),
                    page_id: (!id.is_empty()).then(|| id.to_owned()),
                };
                if reader.scope.permits_note(&locator) {
                    page = Some(PageMatch::new(locator));
                }
            }
            let Some(page) = page.as_mut() else {
                continue;
            };
            let score = row
                .get_ref(5)
                .map_err(|e| e.to_string())?
                .as_blob()
                .ok()
                .and_then(|vector| similarity(vector, query_vector));
            if let Some(score) = score {
                page.record(score, row)?;
            }
        }
        if !complete {
            break;
        }
        if let Some(page) = page {
            page.retain(&mut best, limit);
        }
    }
    Ok((verified_hits(reader, c, libraries, best, doc_cache)?, complete))
}

/// Rank each query view independently (using the shared vector mirror or one SQLite pass)
/// so callers with explicit multi-view `queries[]` can fuse per-view ranked lists via RRF
/// without averaging away single-view hits.
pub(super) fn search_views(
    reader: &EvidenceReader,
    c: &Connection,
    libraries: &[String],
    filter: &search::SearchRequest,
    query_vectors: &[Vec<f32>],
    limit: usize,
    doc_cache: &mut NoteDocCache,
) -> Result<(Vec<Vec<EvidenceCandidate>>, bool), String> {
    if query_vectors.is_empty() {
        return Ok((Vec::new(), true));
    }
    let key = binding(&reader.root)?;
    let selected: Vec<_> = libraries
        .iter()
        .filter(|lib| filter.includes_library(lib))
        .cloned()
        .collect();
    let exclusions = path_exclusions::PathExclusions::load(c, &selected)?;
    let mut documents = c.prepare_cached(
        "SELECT i.library_id,i.document_id,d.path,
                json_array(i.content_hash,d.title,d.path,d.provider,d.blob_hash)
         FROM axis_semantic_documents i
         JOIN axis_semantic_notes d ON d.space_id=i.library_id AND d.id=i.document_id
         JOIN libraries l ON l.id=i.library_id AND l.enabled=1
         WHERE i.library_id IN (SELECT value FROM json_each(?1))
         AND (i.library_id IN (SELECT value FROM json_each(?2)) OR EXISTS (
             SELECT 1 FROM json_each(?3) j
             WHERE json_extract(j.value,'$.libraryId')=i.library_id AND json_extract(j.value,'$.documentId')=i.document_id
         ))
         AND i.dirty=0 AND i.binding=?4 AND i.model_id=?5 AND i.content_hash=d.content_hash
         AND NOT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents t WHERE t.library_id=i.library_id AND t.document_id=i.document_id)
         ORDER BY i.library_id,i.document_id"
    ).map_err(|e| e.to_string())?;
    let mut chunks = c
        .prepare_cached(
            "SELECT page_id,heading,start_char,end_char,chunk_sha256,vector_blob
         FROM axis_semantic_chunks
         WHERE library_id=?1 AND document_id=?2 AND model_id=?3
         AND (?4 OR page_id IN (SELECT value FROM json_each(?5)))
         ORDER BY page_id,chunk_index",
        )
        .map_err(|e| e.to_string())?;
    let mut documents = documents
        .query(params![
            json!(selected).to_string(),
            json!(reader.scope.library_ids).to_string(),
            json!(reader.scope.notes).to_string(),
            key,
            MODEL
        ])
        .map_err(|e| e.to_string())?;

    let mut per_view_best: Vec<Vec<Hit>> = (0..query_vectors.len()).map(|_| Vec::new()).collect();
    let deadline = Instant::now() + Duration::from_millis(1200);
    let deadline = reader
        .control
        .as_ref()
        .map_or(deadline, |control| control.deadline(deadline));
    let mut eligible = Vec::new();
    while let Some(row) = documents.next().map_err(|e| e.to_string())? {
        if Instant::now() >= deadline {
            return Ok((Vec::new(), false));
        }
        let library_id: String = row.get(0).map_err(|e| e.to_string())?;
        let path: String = row.get(2).map_err(|e| e.to_string())?;
        if exclusions.excludes(&library_id, &path) {
            continue;
        }
        let document_id: String = row.get(1).map_err(|e| e.to_string())?;
        let version: String = row.get(3).map_err(|e| e.to_string())?;
        eligible.push((library_id, document_id, version));
    }
    #[cfg(windows)]
    if !eligible.is_empty() {
        if let Some(cached) =
            vector_index::search_views(reader, &mut eligible, query_vectors, limit, deadline)
        {
            per_view_best = cached;
        }
    }
    let mut complete = true;
    for (library_id, document_id, _version) in eligible {
        if Instant::now() >= deadline {
            complete = false;
            break;
        }
        let document_locator = EvidenceLocator::Note {
            library_id: library_id.clone(),
            document_id: document_id.clone(),
            page_id: None,
        };
        let all_pages = reader.scope.permits_note(&document_locator);
        let exact_pages = if all_pages {
            "[]".into()
        } else {
            let pages: Vec<_> = reader
                .scope
                .notes
                .iter()
                .filter_map(|note| match note {
                    EvidenceLocator::Note {
                        library_id: lib,
                        document_id: doc,
                        page_id: Some(page),
                    } if lib == &library_id && doc == &document_id => Some(page),
                    _ => None,
                })
                .collect();
            json!(pages).to_string()
        };
        let mut rows = chunks
            .query(params![
                library_id,
                document_id,
                MODEL,
                all_pages,
                exact_pages
            ])
            .map_err(|e| e.to_string())?;
        let mut page_id = None;
        let mut view_pages: Option<Vec<PageMatch>> = None;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            if Instant::now() >= deadline {
                complete = false;
                break;
            }
            let id = row
                .get_ref(0)
                .map_err(|e| e.to_string())?
                .as_str()
                .map_err(|e| e.to_string())?;
            if page_id.as_deref() != Some(id) {
                if let Some(previous) = view_pages.take() {
                    for (view_idx, page) in previous.into_iter().enumerate() {
                        page.retain(&mut per_view_best[view_idx], limit);
                    }
                }
                page_id = Some(id.to_owned());
                let locator = EvidenceLocator::Note {
                    library_id: library_id.clone(),
                    document_id: document_id.clone(),
                    page_id: (!id.is_empty()).then(|| id.to_owned()),
                };
                if reader.scope.permits_note(&locator) {
                    view_pages = Some(
                        (0..query_vectors.len())
                            .map(|_| PageMatch::new(locator.clone()))
                            .collect(),
                    );
                }
            }
            let Some(pages) = view_pages.as_mut() else {
                continue;
            };
            let Ok(blob) = row.get_ref(5).map_err(|e| e.to_string())?.as_blob() else {
                continue;
            };
            for (view_idx, qvec) in query_vectors.iter().enumerate() {
                if let Some(score) = similarity(blob, qvec) {
                    pages[view_idx].record(score, row)?;
                }
            }
        }
        if !complete {
            break;
        }
        if let Some(previous) = view_pages {
            for (view_idx, page) in previous.into_iter().enumerate() {
                page.retain(&mut per_view_best[view_idx], limit);
            }
        }
    }
    let mut verified_views = Vec::with_capacity(per_view_best.len());
    for best in per_view_best {
        verified_views.push(verified_hits(reader, c, libraries, best, doc_cache)?);
    }
    Ok((verified_views, complete))
}

fn verified_hits(
    reader: &EvidenceReader,
    c: &Connection,
    libraries: &[String],
    best: Vec<Hit>,
    doc_cache: &mut NoteDocCache,
) -> Result<Vec<EvidenceCandidate>, String> {
    let mut results = Vec::new();
    for hit in best {
        reader.checkpoint()?;
        let Ok(current) = reader.snapshot_cached(c, libraries, &hit.locator, doc_cache) else {
            continue;
        };
        let Some(len) = hit
            .end
            .checked_sub(hit.start)
            .filter(|size| *size <= CHUNK_CHARS)
        else {
            continue;
        };
        let text: String = current.body.chars().skip(hit.start).take(len).collect();
        if chunk_hash(&hit.heading, &text) != hit.hash {
            continue;
        }
        let mut kept_spans = vec![(hit.start, hit.end)];
        let mut extras = Vec::new();
        for extra in hit.extras {
            if extras.len() + 1 >= MAX_PASSAGES_PER_PAGE {
                break;
            }
            if kept_spans
                .iter()
                .any(|&(s, e)| spans_overlap_substantially(s, e, extra.start, extra.end))
            {
                continue;
            }
            let Some(extra_len) = extra
                .end
                .checked_sub(extra.start)
                .filter(|size| *size <= CHUNK_CHARS)
            else {
                continue;
            };
            let extra_text: String = current
                .body
                .chars()
                .skip(extra.start)
                .take(extra_len)
                .collect();
            if extra_text == text || chunk_hash(&extra.heading, &extra_text) != extra.hash {
                continue;
            }
            kept_spans.push((extra.start, extra.end));
            extras.push(EvidencePassage {
                snippet: extra_text,
                match_start_char: extra.start,
                heading: (!extra.heading.trim().is_empty()).then_some(extra.heading),
            });
        }
        let meta = Some(candidate_meta_for_snapshot(&current, false));
        results.push(EvidenceCandidate {
            locator: hit.locator,
            version: current.version,
            title: current.title,
            snippet: text,
            match_start_char: Some(hit.start),
            meta,
            extra_passages: (!extras.is_empty()).then_some(extras),
        });
    }
    Ok(results)
}

#[tauri::command]
pub(crate) async fn rebuild_semantic_library(
    app: tauri::AppHandle,
    library_id: String,
) -> Result<(), String> {
    let root = crate::active_data_root(&app)?;
    let c = open_read_database(&root)?;
    if !visible_library_ids(&root.join("craft-search.sqlite3"), &c)?.contains(&library_id) {
        return Err("资料库当前不可用于语义索引".into());
    }
    tauri::async_runtime::spawn(async move {
        while let Ok(Ok(n)) = tokio::task::spawn_blocking({
            let root = root.clone();
            let id = library_id.clone();
            move || refresh(&root, Some(&id))
        })
        .await
        {
            if n == 0 {
                break;
            }
        }
    });
    Ok(())
}

#[cfg(windows)]
#[allow(dead_code)]
fn register_vector_functions(c: &Connection) -> Result<(), String> {
    use rusqlite::ffi;
    type Initialize = unsafe extern "C" fn(
        *mut ffi::sqlite3,
        *mut *mut std::ffi::c_char,
        *const ffi::sqlite3_api_routines,
    ) -> std::ffi::c_int;
    // The crate compiles SQLite-vec with SQLITE_CORE. The linked entry point
    // uses bundled SQLite directly and registers on this connection only.
    let status = unsafe {
        let initialize: Initialize = std::mem::transmute(sqlite_vec::sqlite3_vec_init as *const ());
        initialize(c.handle(), std::ptr::null_mut(), std::ptr::null())
    };
    if status == ffi::SQLITE_OK {
        Ok(())
    } else {
        Err(format!("无法初始化本地向量检索：SQLite {status}"))
    }
}

fn similarity(blob: &[u8], query: &[f32]) -> Option<f32> {
    if blob.len() != embedding::DIMENSIONS * 4 || query.len() != embedding::DIMENSIONS {
        return None;
    }
    let score: f32 = blob
        .chunks_exact(4)
        .zip(query)
        .map(|(bytes, q)| f32::from_le_bytes(bytes.try_into().unwrap()) * q)
        .sum();
    score.is_finite().then_some(score)
}

pub(crate) fn idle_prewarm(root: &Path) {
    if vector_index::has_ready(root) {
        return;
    }
    let has_vectors = open_read_database(root)
        .ok()
        .and_then(|c| {
            c.query_row(
                "SELECT EXISTS(SELECT 1 FROM axis_semantic_chunks WHERE model_id=?1 LIMIT 1)",
                [MODEL],
                |r| r.get::<_, bool>(0),
            )
            .ok()
        })
        .unwrap_or(false);
    if has_vectors {
        vector_index::schedule(root);
    }
}

fn merge_candidate_passages(target: &mut EvidenceCandidate, incoming: EvidenceCandidate) {
    if target.match_start_char.is_none() && incoming.match_start_char.is_some() {
        let old_extras = target.extra_passages.take();
        *target = incoming;
        if let Some(old_extras) = old_extras {
            let mut merged = target.extra_passages.take().unwrap_or_default();
            for extra in old_extras {
                if merged.len() + 1 >= MAX_PASSAGES_PER_PAGE {
                    break;
                }
                if target.match_start_char == Some(extra.match_start_char)
                    || merged
                        .iter()
                        .any(|p| p.match_start_char == extra.match_start_char)
                {
                    continue;
                }
                merged.push(extra);
            }
            if !merged.is_empty() {
                target.extra_passages = Some(merged);
            }
        }
        return;
    }
    let mut merged = target.extra_passages.take().unwrap_or_default();
    if merged.len() + 1 < MAX_PASSAGES_PER_PAGE {
        if let Some(start) = incoming.match_start_char {
            if target.match_start_char != Some(start)
                && incoming.snippet != target.snippet
                && !merged.iter().any(|p| p.match_start_char == start)
            {
                merged.push(EvidencePassage {
                    snippet: incoming.snippet,
                    match_start_char: start,
                    heading: None,
                });
            }
        }
    }
    if let Some(extras) = incoming.extra_passages {
        for extra in extras {
            if merged.len() + 1 >= MAX_PASSAGES_PER_PAGE {
                break;
            }
            if target.match_start_char == Some(extra.match_start_char)
                || merged
                    .iter()
                    .any(|p| p.match_start_char == extra.match_start_char)
            {
                continue;
            }
            merged.push(extra);
        }
    }
    if !merged.is_empty() {
        target.extra_passages = Some(merged);
    }
}

pub(super) fn fuse_lists(
    lists: Vec<(f64, Vec<EvidenceCandidate>)>,
    queries: &[String],
) -> Vec<EvidenceCandidate> {
    let key = |candidate: &EvidenceCandidate| {
        let mut locator = candidate.locator.clone();
        if let EvidenceLocator::Note {
            document_id,
            page_id,
            ..
        } = &mut locator
        {
            if page_id.as_ref() == Some(document_id) {
                *page_id = None;
            }
        }
        json!(locator).to_string()
    };
    let normalized_queries: Vec<String> = queries
        .iter()
        .map(|q| q.trim().to_lowercase())
        .filter(|q| !q.is_empty())
        .collect();
    let is_exact_title = |candidate: &EvidenceCandidate| {
        if normalized_queries.is_empty() {
            return false;
        }
        if !matches!(
            &candidate.locator,
            EvidenceLocator::Note {
                document_id,
                page_id,
                ..
            } if page_id.as_ref().is_none_or(|page| page == document_id)
        ) {
            return false;
        }
        let title = candidate.title.trim().to_lowercase();
        normalized_queries.iter().any(|q| *q == title)
    };
    let mut ranked = Vec::<(bool, f64, EvidenceCandidate)>::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for (weight, list) in lists {
        if weight <= 0.0 {
            continue;
        }
        for (rank, candidate) in list.into_iter().enumerate() {
            let score = weight / (60 + rank) as f64;
            let exact = is_exact_title(&candidate);
            let k = key(&candidate);
            if let Some(i) = index.get(&k).copied() {
                ranked[i].0 |= exact;
                ranked[i].1 += score;
                merge_candidate_passages(&mut ranked[i].2, candidate);
            } else {
                index.insert(k, ranked.len());
                ranked.push((exact, score, candidate));
            }
        }
    }
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.total_cmp(&a.1)));
    ranked
        .into_iter()
        .map(|(_, _, candidate)| candidate)
        .collect()
}

pub(super) fn fuse(
    lexical: Vec<EvidenceCandidate>,
    semantic: Vec<EvidenceCandidate>,
    query: &str,
    lexical_weight: f64,
) -> Vec<EvidenceCandidate> {
    fuse_lists(
        vec![(lexical_weight, lexical), (1.0, semantic)],
        &[query.to_owned()],
    )
}
