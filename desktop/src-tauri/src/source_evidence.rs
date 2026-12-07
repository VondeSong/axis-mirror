//! Shared cached evidence for host-controlled investigations. A scope is granted
//! by the caller, never deserialized from a model's tool arguments. This layer
//! does not invoke models, capture activity, synchronize or mutate source data.
use super::*;
use rusqlite::OpenFlags;
use sha2::{Digest, Sha256};
pub(crate) mod analysis;
mod attachment;
mod change_hints;
pub(crate) mod change_log;
mod craft_text;
pub(crate) mod library_directory;
mod links;
pub(crate) mod local_text;
mod outline;
mod path_exclusions;
pub(crate) mod search;
pub(crate) mod semantic;
mod task_hints;

#[cfg(test)]
pub(crate) mod tests;

pub(crate) const MAX_RESULTS: usize = 50;
pub(crate) const NOTE_PATH_EXCLUDED: &str = "该笔记所在路径已排除";
pub(crate) const NOTE_UNAVAILABLE: &str = "内容已不存在或资料库未启用";
const MAX_READ_CHARS: usize = 20_000;
pub(crate) fn default_read_chars() -> usize {
    6000
}
pub(crate) fn read_schema() -> Value {
    let (locator, version) = identity_schemas();
    json!({"type":"object","required":["locator"],"additionalProperties":false,"properties":{
        "locator":locator,"startChar":{"type":"integer","minimum":0},
        "maxChars":{"type":"integer","minimum":1,"maximum":MAX_READ_CHARS},
        "expectedVersion":{"anyOf":[version,{"type":"null"}]}
    }})
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum EvidenceLocator {
    Note {
        library_id: String,
        document_id: String,
        page_id: Option<String>,
    },
    Attachment {
        library_id: String,
        document_id: String,
        source_item_id: String,
        chunk_id: String,
        page_number: Option<i64>,
    },
    Task {
        library_id: String,
        source_id: String,
    },
    Reading {
        item_key: String,
    },
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum EvidenceKind {
    Note,
    Task,
    Reading,
}

/// Both the Work runner and external MCP accept the same source identities.
pub(crate) fn identity_schemas() -> (Value, Value) {
    fn object(properties: Value) -> Value {
        let required: Vec<_> = properties.as_object().unwrap().keys().collect();
        json!({"type":"object","properties":properties,"required":required,"additionalProperties":false})
    }
    let string = json!({"type":"string"});
    let note = object(
        json!({"kind":{"type":"string","enum":["note"]},"libraryId":string,"documentId":string,"pageId":{"type":["string","null"]}}),
    );
    let task = object(
        json!({"kind":{"type":"string","enum":["task"]},"libraryId":string,"sourceId":string}),
    );
    let reading = object(json!({"kind":{"type":"string","enum":["reading"]},"itemKey":string}));
    let attachment = object(
        json!({"kind":{"type":"string","enum":["attachment"]},"libraryId":string,"documentId":string,"sourceItemId":string,"chunkId":string,"pageNumber":{"type":["integer","null"]}}),
    );
    let version = object(
        json!({"kind":{"type":"string","enum":["document","taskFacts","readingState","attachmentInput"]},"fingerprint":string}),
    );
    (json!({"anyOf":[note,task,reading,attachment]}), version)
}

/// Deliberately not Deserialize: a later Agent dispatcher must retain this
/// host-issued scope while the model supplies only queries and locators.
#[derive(Clone)]
pub(crate) struct EvidenceScope {
    library_ids: Vec<String>,
    reading_item_keys: Vec<String>,
    reading_sources: Vec<String>,
    notes: Vec<EvidenceLocator>,
    sources: Vec<EvidenceLocator>,
    attachment_library_ids: Vec<String>,
}

impl EvidenceScope {
    pub(crate) fn new(
        library_ids: Vec<String>,
        reading_item_keys: Vec<String>,
    ) -> Result<Self, String> {
        fn normalize(mut values: Vec<String>) -> Result<Vec<String>, String> {
            if values.len() > 256
                || values
                    .iter()
                    .any(|s| s.trim().is_empty() || s.len() > 1024 || s.trim() != s)
            {
                return Err("取证授权范围无效".into());
            }
            values.sort();
            values.dedup();
            Ok(values)
        }
        Ok(Self {
            library_ids: normalize(library_ids)?,
            reading_item_keys: normalize(reading_item_keys)?,
            reading_sources: Vec::new(),
            notes: Vec::new(),
            sources: Vec::new(),
            attachment_library_ids: Vec::new(),
        })
    }
    pub(crate) fn with_reading_sources(mut self, mut sources: Vec<String>) -> Result<Self, String> {
        for s in &sources {
            if !matches!(
                s.as_str(),
                "bookmarks" | "likes" | "telegram" | "dida" | "local"
            ) {
                return Err("未知的阅读来源授权标识".into());
            }
        }
        sources.sort();
        sources.dedup();
        self.reading_sources = sources;
        Ok(self)
    }
    pub(crate) fn reading_sources(&self) -> &[String] {
        &self.reading_sources
    }
    /// Exact note/page grants do not grant sibling notes, tasks or attachments.
    pub(crate) fn with_notes(mut self, notes: Vec<EvidenceLocator>) -> Result<Self, String> {
        if notes.len() > 32 {
            return Err("一次最多授权 32 篇笔记".into());
        }
        for note in &notes {
            let EvidenceLocator::Note {
                library_id,
                document_id,
                page_id,
            } = note
            else {
                return Err("对象授权仅支持笔记页面".into());
            };
            for id in [Some(library_id), Some(document_id), page_id.as_ref()]
                .into_iter()
                .flatten()
            {
                if id.is_empty() || id.trim() != id || id.len() > 1024 {
                    return Err("笔记授权标识无效".into());
                }
            }
        }
        self.notes = notes;
        Ok(self)
    }
    /// Only host-confirmed, frozen manifest members use this path.
    /// Manual selection remains bounded by with_notes above.
    pub(crate) fn with_frozen_notes(mut self, notes: Vec<EvidenceLocator>) -> Result<Self, String> {
        if notes.is_empty()
            || notes.len() > 5000
            || serde_json::to_vec(&notes).map_err(|e| e.to_string())?.len() > 32768
        {
            return Err("固定材料范围为空或超过容量上限".into());
        }
        for chunk in notes.chunks(32) {
            Self::new(vec![], vec![])?.with_notes(chunk.to_vec())?;
        }
        for note in notes {
            if !self.notes.contains(&note) {
                self.notes.push(note);
            }
        }
        Ok(self)
    }
    pub(crate) fn permits_note(&self, locator: &EvidenceLocator) -> bool {
        let EvidenceLocator::Note {
            library_id,
            document_id,
            page_id,
        } = locator
        else {
            return false;
        };
        self.library_ids.contains(library_id) || self.notes.iter().any(|n| matches!(n,
            EvidenceLocator::Note { library_id:l,document_id:d,page_id:p } if l==library_id && d==document_id && (p.is_none() || p==page_id)))
    }
    pub(crate) fn with_sources(mut self, sources: Vec<EvidenceLocator>) -> Result<Self, String> {
        if sources.len() > 64 {
            return Err("一次最多授权 64 个任务或附件来源".into());
        }
        for locator in &sources {
            let ids = match locator {
                EvidenceLocator::Task {
                    library_id,
                    source_id,
                } => vec![library_id, source_id],
                EvidenceLocator::Attachment {
                    library_id,
                    document_id,
                    source_item_id,
                    chunk_id,
                    ..
                } => vec![library_id, document_id, source_item_id, chunk_id],
                _ => return Err("精确来源授权仅支持任务或附件".into()),
            };
            if ids
                .iter()
                .any(|v| v.trim().is_empty() || v.trim() != v.as_str() || v.len() > 1024)
            {
                return Err("来源授权标识无效".into());
            }
        }
        self.sources = sources;
        Ok(self)
    }
    pub(crate) fn permits_source(&self, locator: &EvidenceLocator) -> bool {
        let library = match locator {
            EvidenceLocator::Task { library_id, .. } => self.library_ids.contains(library_id),
            EvidenceLocator::Attachment { library_id, .. } => {
                self.attachment_library_ids.contains(library_id)
            }
            _ => return false,
        };
        library || self.sources.contains(locator)
    }
    pub(crate) fn with_attachment_libraries(
        mut self,
        libraries: Vec<String>,
    ) -> Result<Self, String> {
        let checked = Self::new(libraries, vec![])?;
        self.attachment_library_ids = checked.library_ids;
        Ok(self)
    }

    pub(crate) fn whole_libraries(&self) -> &[String] {
        &self.library_ids
    }

    pub(crate) fn in_library(&self, id: &str) -> Result<Self, String> {
        let mut scope = self.clone();
        scope.library_ids.retain(|v| v == id);
        scope
            .notes
            .retain(|v| matches!(v, EvidenceLocator::Note { library_id, .. } if library_id == id));
        scope.sources.retain(|v| matches!(v, EvidenceLocator::Task { library_id, .. } | EvidenceLocator::Attachment { library_id, .. } if library_id == id));
        scope.attachment_library_ids.retain(|v| v == id);
        scope.reading_item_keys.clear();
        scope.reading_sources.clear();
        if scope.library_ids.is_empty()
            && scope.notes.is_empty()
            && scope.sources.is_empty()
            && scope.attachment_library_ids.is_empty()
        {
            return Err("资料库不在本次授权范围".into());
        }
        Ok(scope)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", content = "fingerprint", rename_all = "camelCase")]
pub(crate) enum EvidenceVersion {
    Document(String),
    TaskFacts(String),
    ReadingState(String),
    AttachmentInput(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EvidenceExcerpt {
    pub(crate) locator: EvidenceLocator,
    pub(crate) version: EvidenceVersion,
    pub(crate) title: String,
    pub(crate) source_path: String,
    pub(crate) content: String,
    pub(crate) start_char: usize,
    pub(crate) end_char: usize,
    pub(crate) total_chars: usize,
    pub(crate) truncated: bool,
    pub(crate) facts: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EvidencePassage {
    pub(crate) snippet: String,
    pub(crate) match_start_char: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) heading: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EvidenceCandidate {
    pub(crate) locator: EvidenceLocator,
    pub(crate) version: EvidenceVersion,
    pub(crate) title: String,
    pub(crate) snippet: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) match_start_char: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) extra_passages: Option<Vec<EvidencePassage>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) meta: Option<Value>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EvidenceSearch {
    pub(crate) candidates: Vec<EvidenceCandidate>,
    pub(crate) retrieval: &'static str,
    pub(crate) exhaustive: bool,
    pub(crate) limit_reached: bool,
    pub(crate) unavailable_candidates: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) vector_coverage: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) lexical_fallback_mode: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) unknown_field_name: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) unknown_field_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) date_note: Option<String>,
}

pub(crate) struct EvidenceReader {
    root: PathBuf,
    scope: EvidenceScope,
    control: Option<crate::model_runtime::Control>,
}

#[derive(Clone)]
struct Snapshot {
    locator: EvidenceLocator,
    version: EvidenceVersion,
    title: String,
    path: String,
    body: String,
    facts: Value,
}

fn fingerprint(value: &Value) -> String {
    format!("{:x}", Sha256::digest(value.to_string().as_bytes()))
}

pub(crate) fn open_read_database(root: &Path) -> Result<Connection, String> {
    let c = Connection::open_with_flags(
        root.join("craft-search.sqlite3"),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|e| format!("无法打开已有取证数据库：{e}"))?;
    c.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    let schema: String = c
        .query_row(
            "SELECT value FROM metadata WHERE key='schema_version'",
            [],
            |r| r.get(0),
        )
        .map_err(|_| "取证数据库尚未初始化，请先打开 Hub")?;
    if schema.parse::<i64>().ok() != Some(DATABASE_SCHEMA_VERSION) {
        return Err("取证数据库版本与当前 Hub 不兼容，请先使用匹配版本的 Hub 完成初始化".into());
    }
    Ok(c)
}

pub(crate) fn open_search_index(root: &Path, c: &Connection) -> Result<SearchIndex, String> {
    let relative: String = c.query_row(
        "SELECT relative_path FROM search_index_generations WHERE status='active' AND schema_version=?1 ORDER BY activated_at DESC LIMIT 1",
        params![SEARCH_INDEX_SCHEMA_VERSION], |r| r.get(0)
    ).map_err(|e| format!("Hub 没有可用的活动搜索索引：{e}"))?;
    SearchIndex::open_existing(&safe_generation_path(
        &root.join("tantivy-generations-v1"),
        &relative,
    )?)
}

fn open_search_index_cached(
    root: &Path,
    c: &Connection,
) -> Result<std::sync::Arc<SearchIndex>, String> {
    use std::sync::{Arc, Mutex, OnceLock};
    type Entry = (PathBuf, Arc<SearchIndex>);
    static CACHE: OnceLock<Mutex<Option<Entry>>> = OnceLock::new();
    let relative: String = c.query_row(
        "SELECT relative_path FROM search_index_generations WHERE status='active' AND schema_version=?1 ORDER BY activated_at DESC LIMIT 1",
        params![SEARCH_INDEX_SCHEMA_VERSION], |r| r.get(0)
    ).map_err(|e| format!("Hub 没有可用的活动搜索索引：{e}"))?;
    let path = safe_generation_path(&root.join("tantivy-generations-v1"), &relative)?;
    let cache = CACHE.get_or_init(Default::default);
    let cached = cache.lock().ok().and_then(|guard| {
        guard
            .as_ref()
            .filter(|(cached_path, _)| cached_path == &path)
            .map(|(_, index)| Arc::clone(index))
    });
    if let Some(index) = cached {
        // Ensure in-place commits to the active generation are visible immediately
        // instead of waiting on OnCommitWithDelay, and verify meta.json still exists.
        if path.join("meta.json").is_file() && index.reload().is_ok() {
            return Ok(index);
        }
        if let Ok(mut guard) = cache.lock() {
            if guard
                .as_ref()
                .is_some_and(|(cached_path, _)| cached_path == &path)
            {
                *guard = None;
            }
        }
    }
    let opened = Arc::new(SearchIndex::open_existing(&path)?);
    if let Ok(mut guard) = cache.lock() {
        *guard = Some((path, Arc::clone(&opened)));
    }
    Ok(opened)
}

#[derive(Default)]
pub(super) struct NoteDocCache {
    docs: HashMap<(String, String), Result<CachedNoteDoc, String>>,
}

struct CachedNoteDoc {
    title: String,
    path: String,
    provider: String,
    content_hash: String,
    modified_at: Option<i64>,
    full_body: String,
    unread_images: usize,
    /// Pre-hashed prefix `{"body":<json_body>,"hash":<json_hash>,"locator":`
    version_prefix: Sha256,
    /// Pre-serialized suffix `,"path":<json_path>,"title":<json_title>}`
    version_suffix: String,
    craft_pages: HashMap<String, Option<String>>,
}

impl CachedNoteDoc {
    fn version_for(&self, locator: &EvidenceLocator) -> EvidenceVersion {
        let mut hasher = self.version_prefix.clone();
        let loc_json = json!(locator).to_string();
        hasher.update(loc_json.as_bytes());
        hasher.update(self.version_suffix.as_bytes());
        EvidenceVersion::Document(format!("{:x}", hasher.finalize()))
    }
}

pub(crate) struct DocumentRecord {
    pub(crate) title: String,
    pub(crate) path: String,
    pub(crate) markdown: String,
    pub(crate) blob_hash: Option<String>,
    pub(crate) provider: String,
    pub(crate) content_hash: String,
    pub(crate) library_name: String,
    pub(crate) modified_at: Option<i64>,
}

/// Shared authoritative record; domain consumers keep their own page/tag rules.
pub(crate) fn document_record(
    c: &Connection,
    library_id: &str,
    document_id: &str,
) -> Result<DocumentRecord, String> {
    let (record, metadata) = c.query_row(
        "SELECT d.title,d.path,d.markdown,d.blob_hash,d.provider,d.content_hash,l.name,d.modified_at,l.metadata_json
         FROM documents d JOIN libraries l ON l.id=d.space_id
         WHERE d.space_id=?1 AND d.id=?2 AND l.enabled=1",
        params![library_id, document_id],
        |r| {
            Ok((DocumentRecord {
                title: r.get(0)?,
                path: r.get(1)?,
                markdown: r.get(2)?,
                blob_hash: r.get(3)?,
                provider: r.get(4)?,
                content_hash: r.get(5)?,
                library_name: r.get(6)?,
                modified_at: r.get(7)?,
            }, r.get::<_, Option<String>>(8)?))
        },
    )
    .optional()
    .map_err(|error| error.to_string())?
    .ok_or(NOTE_UNAVAILABLE)?;
    if record.provider == PROVIDER_OBSIDIAN
        && path_exclusions::excludes_path(
            &record.path,
            &crate::excluded_paths_from_metadata(metadata.as_deref()),
        )
    {
        return Err(NOTE_PATH_EXCLUDED.into());
    }
    Ok(record)
}

impl DocumentRecord {
    pub(crate) fn body(&self, root: &Path) -> Result<String, String> {
        if !self.markdown.is_empty() {
            return Ok(self.markdown.clone());
        }
        let hash = self
            .blob_hash
            .as_deref()
            .ok_or("这篇 Hub 笔记没有可用正文")?;
        let bytes = BlobStore::open_existing(&root.join("blobs-v1"))?.read(hash)?;
        if format!("{:x}", Sha256::digest(&bytes)) != hash.to_ascii_lowercase() {
            return Err("笔记 Blob 内容校验失败".into());
        }
        String::from_utf8(bytes).map_err(|_| "Hub 笔记正文不是 UTF-8 文本".into())
    }
}

/// Legacy MCP keeps its response shape and media presentation. Both it and
/// investigations now use the same cached record and exact body producer.
/// Resolve a selected indexed Craft block to its actual page. Unknown or
/// ambiguous locations never fall back to the enclosing document.
pub(crate) fn resolve_note_page(
    root: &Path,
    c: &Connection,
    locator: EvidenceLocator,
) -> Result<EvidenceLocator, String> {
    let EvidenceLocator::Note {
        library_id,
        document_id,
        page_id: Some(page),
    } = &locator
    else {
        return Ok(locator);
    };
    if page == document_id {
        return Ok(locator);
    }
    // A page's own ID can also identify its card in the parent index. Preserve
    // the actual page before considering a block-to-page mapping, including
    // empty pages. Unavailable source content cannot authorize a broader page.
    let Ok(record) = document_record(c, library_id, document_id) else {
        return Ok(locator);
    };
    if record.provider != PROVIDER_CRAFT {
        return Ok(locator);
    }
    let Ok(body) = record.body(root) else {
        return Ok(locator);
    };
    if content::craft_page_evidence(&body, document_id, page).is_some() {
        return Ok(locator);
    }
    let mut q=c.prepare("SELECT DISTINCT page_id FROM content_items WHERE provider='craft' AND space_id=?1 AND document_id=?2 AND block_id=?3 AND COALESCE(source_item_id,'')='' AND length(trim(COALESCE(page_id,'')))>0 LIMIT 2").map_err(|_|"无法核对当前笔记的页面身份")?;
    let pages = q
        .query_map(params![library_id, document_id, page], |r| {
            r.get::<_, String>(0)
        })
        .map_err(|_| "无法读取当前笔记的页面身份")?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "当前笔记的页面身份无效")?;
    match pages.as_slice() {
        [] => Ok(locator),
        [page] => Ok(EvidenceLocator::Note {
            library_id: library_id.clone(),
            document_id: document_id.clone(),
            page_id: Some(page.clone()),
        }),
        _ => Err("该正文块对应多个页面，请重新同步后再调查".into()),
    }
}

pub(crate) fn note_body(
    root: &Path,
    c: &Connection,
    library: &str,
    document: &str,
    block: &str,
) -> Result<(DocumentRecord, String), String> {
    let record = document_record(c, library, document)?;
    let body = record.body(root)?;
    let body = if record.provider == PROVIDER_CRAFT && !block.is_empty() {
        craft_page_preview(&body, document, block)
    } else {
        body
    };
    Ok((record, body))
}

pub(crate) fn search_note_hits(
    root: &Path,
    c: &Connection,
    libraries: &[String],
    query: &str,
    limit: usize,
) -> Result<Vec<search_index::SearchHit>, String> {
    note_hits(root, c, libraries, query, limit, true).map(|(hits, _)| hits)
}

fn note_modified_day_and_iso(ts: Option<i64>) -> Option<(String, String)> {
    let raw = ts?;
    if raw <= 0 {
        return None;
    }
    let secs = if raw > 10_000_000_000 { raw / 1000 } else { raw };
    let dt = chrono::DateTime::from_timestamp(secs, 0)?;
    Some((dt.format("%Y-%m-%d").to_string(), dt.to_rfc3339()))
}

fn extract_file_date(path: &str, title: &str) -> Option<String> {
    fn leading_date(s: &str) -> Option<String> {
        let trimmed = s.trim();
        let bytes = trimmed.as_bytes();
        if bytes.len() < 10 {
            return None;
        }
        let prefix = std::str::from_utf8(&bytes[..10]).ok()?;
        if bytes.len() > 10 && bytes[10].is_ascii_digit() {
            return None;
        }
        crate::task_dates::valid_date(prefix)
    }
    let file_name = path
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(path)
        .trim_end_matches(".md")
        .trim_end_matches(".markdown");
    leading_date(file_name).or_else(|| leading_date(title))
}

fn candidate_meta_for_snapshot(s: &Snapshot, date_unknown: bool) -> Value {
    match &s.locator {
        EvidenceLocator::Note { .. } => {
            let mut m = json!({
                "sourcePath": s.path,
                "provider": s.facts["provider"],
                "modifiedAt": s.facts["modifiedAt"],
                "fileDate": s.facts["fileDate"]
            });
            if date_unknown {
                m["dateUnknown"] = json!(true);
            }
            m
        }
        EvidenceLocator::Task {
            library_id,
            source_id,
        } => {
            let today = chrono::Utc::now().format("%Y-%m-%d").to_string();
            let fact = s.facts["sourceFacts"]
                .as_array()
                .and_then(|arr| {
                    arr.iter()
                        .find(|f| {
                            f["libraryId"].as_str() == Some(library_id.as_str())
                                && f["sourceId"].as_str() == Some(source_id.as_str())
                        })
                        .or_else(|| arr.first())
                });
            if let Some(f) = fact {
                let status = f["status"].as_str().unwrap_or("");
                let due_at = f["dueAt"].as_str();
                let scheduled_at = f["scheduledAt"]
                    .as_str()
                    .or_else(|| f["startAt"].as_str());
                let is_overdue = status == "open"
                    && due_at
                        .and_then(crate::task_dates::valid_date)
                        .is_some_and(|d| d.as_str() < today.as_str());
                json!({
                    "status": f["status"],
                    "dueAt": f["dueAt"],
                    "scheduledAt": scheduled_at,
                    "collectionName": f["collectionName"],
                    "isOverdue": is_overdue
                })
            } else {
                json!({})
            }
        }
        EvidenceLocator::Reading { .. } => json!({
            "readingSource": s.facts["source"],
            "collectedAt": s.facts["collectedAt"],
            "publishedAt": s.facts["publishedAt"],
            "status": s.facts["status"]
        }),
        EvidenceLocator::Attachment { page_number, .. } => json!({
            "sourcePath": s.path,
            "pageNumber": page_number
        }),
    }
}

fn note_hits(
    root: &Path,
    c: &Connection,
    libraries: &[String],
    query: &str,
    limit: usize,
    attachments: bool,
) -> Result<(Vec<search_index::SearchHit>, bool), String> {
    let (hits, window_full, _) =
        note_hits_with_fallback(root, c, libraries, query, limit, attachments)?;
    Ok((hits, window_full))
}

fn note_hits_with_fallback(
    root: &Path,
    c: &Connection,
    libraries: &[String],
    query: &str,
    limit: usize,
    attachments: bool,
) -> Result<(Vec<search_index::SearchHit>, bool, Option<&'static str>), String> {
    if libraries.is_empty() {
        return Ok((Vec::new(), false, None));
    }
    let (mut hits, fallback) = open_search_index_cached(root, c)?
        .search_with_space_ids_and_soft_fallback(
            query,
            limit.clamp(1, MAX_RESULTS),
            Some(libraries),
            true,
            attachments,
            attachments,
            attachments,
            attachments,
        )?;
    let exclusions = path_exclusions::PathExclusions::load(c, libraries)?;
    let window_full = hits.len() >= limit;
    hits.retain(|hit| !exclusions.excludes(&hit.space_id, &hit.path));
    Ok((hits, window_full, fallback))
}

impl EvidenceReader {
    pub(crate) fn reading_sources(&self) -> &[String] {
        self.scope.reading_sources()
    }

    pub(crate) fn new(root: &Path, scope: EvidenceScope) -> Self {
        Self {
            root: root.into(),
            scope,
            control: None,
        }
    }
    pub(crate) fn controlled(mut self, control: crate::model_runtime::Control) -> Self {
        self.control = Some(control);
        self
    }
    fn checkpoint(&self) -> Result<(), String> {
        self.control.as_ref().map_or(Ok(()), |c| c.check())
    }

    fn visible(&self, c: &Connection) -> Result<Vec<String>, String> {
        let visible = visible_library_ids(&self.root.join("craft-search.sqlite3"), c)?;
        let mut ids = self.scope.library_ids.clone();
        ids.extend(self.scope.notes.iter().filter_map(|n| {
            if let EvidenceLocator::Note { library_id, .. } = n {
                Some(library_id.clone())
            } else {
                None
            }
        }));
        ids.extend(self.scope.sources.iter().filter_map(|s| match s {
            EvidenceLocator::Task { library_id, .. }
            | EvidenceLocator::Attachment { library_id, .. } => Some(library_id.clone()),
            _ => None,
        }));
        ids.extend(self.scope.attachment_library_ids.clone());
        ids.sort();
        ids.dedup();
        Ok(ids
            .iter()
            .filter(|id| visible.contains(id))
            .cloned()
            .collect())
    }

    fn in_snapshot<T>(
        &self,
        read: impl FnOnce(&Connection, &[String]) -> Result<T, String>,
    ) -> Result<T, String> {
        self.checkpoint()?;
        let permit = library_runtime::cached_read_permit(&self.root)?;
        let c = open_read_database(&self.root)?;
        if let Some(control) = &self.control {
            c.busy_timeout(
                control
                    .deadline(std::time::Instant::now() + std::time::Duration::from_secs(5))
                    .saturating_duration_since(std::time::Instant::now()),
            )
            .map_err(|e| e.to_string())?;
            let interrupt = control.clone();
            c.progress_handler(1000, Some(move || interrupt.check().is_err()));
        }
        c.execute_batch("BEGIN DEFERRED")
            .map_err(|e| e.to_string())?;
        let libraries = self.visible(&c)?;
        let exclusions = path_exclusions::PathExclusions::load(&c, &libraries)?;
        let result = read(&c, &libraries)?;
        c.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        // Do not keep a long-lived transaction across model calls. Re-check
        // eligibility outside the read snapshot before returning evidence.
        if self.visible(&c)? != libraries
            || exclusions != path_exclusions::PathExclusions::load(&c, &libraries)?
        {
            return Err("取证期间来源资格已改变，请重新取证".into());
        }
        permit.checkpoint()?;
        self.checkpoint()?;
        Ok(result)
    }

    pub(crate) fn catalog(&self) -> Result<Value, String> {
        self.in_snapshot(|c,libraries| {
            let mut sources = Vec::new();
            for id in libraries {
                sources.push(c.query_row("SELECT id,name,provider FROM libraries WHERE id=?1",[id],|r| Ok(json!({
                    "libraryId":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"provider":r.get::<_,String>(2)?
                }))).map_err(|e| e.to_string())?);
            }
            let mut catalog = self.catalog_from_entries(&sources);
            if !self.scope.reading_sources.is_empty() {
                catalog["authorizedReadingSources"] = json!(
                    x_bookmarks::authorized_reading_source_summaries(
                        c,
                        &self.scope.reading_sources
                    )?
                );
            }
            let exclusions = path_exclusions::PathExclusions::load(c, libraries)?;
            if !exclusions.rules().is_empty() {
                // Invalidate earlier folder hints and observations before another model call.
                catalog["pathPolicyVersion"] = json!(fingerprint(&json!(exclusions.rules())));
            }
            Ok(catalog)
        })
    }

    fn catalog_from_entries(&self, sources: &[Value]) -> Value {
        json!({"libraries":sources,"wholeLibraryIds":self.scope.library_ids,"attachmentLibraryIds":self.scope.attachment_library_ids,"exactNotes":self.scope.notes,"exactSources":self.scope.sources,"readingItemKeys":self.scope.reading_item_keys,"readingSources":self.scope.reading_sources,
                "unavailableLibraries":self.scope.library_ids.iter().chain(self.scope.attachment_library_ids.iter()).chain(self.scope.sources.iter().filter_map(|s|match s {EvidenceLocator::Task{library_id,..}|EvidenceLocator::Attachment{library_id,..}=>Some(library_id),_=>None})).chain(self.scope.notes.iter().filter_map(|n|if let EvidenceLocator::Note {library_id,..}=n {Some(library_id)} else {None})).filter(|id|id.as_str()!=local_text::LIBRARY).collect::<HashSet<_>>().len().saturating_sub(sources.len()),
                "coverage":"authorizedLocalCache","sourceFreshness":"notVerifiedWithRemote",
                "capabilities":{"notes":true,"tasks":true,"reading":true,"attachmentCitations":!self.scope.attachment_library_ids.is_empty() || self.scope.sources.iter().any(|s|matches!(s,EvidenceLocator::Attachment{..})),"attachmentCoverage":"versionBoundExtractedChunksOnly"},
                "retrieval":"lexical","exhaustive":false})
    }

    pub(crate) fn search(
        &self,
        kind: EvidenceKind,
        query: &str,
        limit: usize,
    ) -> Result<EvidenceSearch, String> {
        self.search_filtered(kind, query, limit, &search::SearchRequest::default(), false)
    }

    pub(crate) fn search_desktop_notes_hybrid(
        root: &Path,
        library_ids: &[String],
        queries: &[String],
        limit: usize,
        budget_ms: u64,
    ) -> Result<Vec<EvidenceCandidate>, String> {
        if library_ids.is_empty() || queries.is_empty() {
            return Ok(Vec::new());
        }
        let scope = EvidenceScope::new(library_ids.to_vec(), vec![])?;
        let reader = EvidenceReader::new(root, scope)
            .controlled(crate::model_runtime::Control::bounded(
                std::time::Duration::from_millis(budget_ms.max(150)),
            ));
        let capped: Vec<String> = queries
            .iter()
            .map(|q| q.trim().to_owned())
            .filter(|q| !q.is_empty() && q.chars().count() <= 200)
            .take(search::MAX_QUERIES)
            .collect();
        if capped.is_empty() {
            return Ok(Vec::new());
        }
        let found = reader.search_filtered_queries(
            EvidenceKind::Note,
            &capped,
            limit.clamp(1, MAX_RESULTS),
            &search::SearchRequest::default(),
            true,
        )?;
        Ok(found.candidates)
    }

    fn search_filtered(
        &self,
        kind: EvidenceKind,
        query: &str,
        limit: usize,
        filter: &search::SearchRequest,
        hybrid: bool,
    ) -> Result<EvidenceSearch, String> {
        let trimmed = query.trim();
        let queries = if trimmed.is_empty() {
            Vec::new()
        } else {
            vec![trimmed.to_owned()]
        };
        self.search_filtered_queries(kind, &queries, limit, filter, hybrid)
    }

    pub(super) fn search_filtered_queries(
        &self,
        kind: EvidenceKind,
        queries: &[String],
        limit: usize,
        filter: &search::SearchRequest,
        hybrid: bool,
    ) -> Result<EvidenceSearch, String> {
        let query = queries.first().map(|s| s.trim()).unwrap_or("");
        let multi_view = queries.len() >= 2;
        let allow_empty = (matches!(kind, EvidenceKind::Task) && filter.has_task_filter())
            || (matches!(kind, EvidenceKind::Note) && filter.has_note_filter())
            || (matches!(kind, EvidenceKind::Reading) && filter.has_reading_filter());
        if queries.len() > search::MAX_QUERIES
            || (queries.is_empty() && !allow_empty)
            || queries.iter().any(|q| q.trim().is_empty() || q.chars().count() > 200)
        {
            return Err("取证查询需要 1–4 条、每条 1–200 个字符".into());
        }
        let limit = limit.clamp(1, MAX_RESULTS);
        let mut vector_coverage = None;
        let embed_deadline = std::time::Instant::now() + std::time::Duration::from_millis(1250);
        let embed_deadline = self
            .control
            .as_ref()
            .map_or(embed_deadline, |control| control.deadline(embed_deadline));
        let embed_rx = if hybrid && matches!(kind, EvidenceKind::Note) && !queries.is_empty() {
            let available = self
                .in_snapshot(|c, libraries| semantic::available(self, c, libraries, filter))
                .unwrap_or(false);
            if available {
                let batch_queries = if multi_view {
                    queries.to_vec()
                } else {
                    semantic::decompose_query(query)
                };
                let rx = crate::shared_memory::embedding::start_query_batch(
                    &self.root,
                    batch_queries,
                    embed_deadline,
                );
                if rx.is_none() {
                    vector_coverage = Some("runtimeUnavailable");
                }
                rx
            } else {
                vector_coverage = Some("emptyOrBuilding");
                None
            }
        } else {
            None
        };
        let found = self.in_snapshot(|c,libraries| {
            let mut snapshots: Vec<(Snapshot, bool)> = Vec::new();
            let mut multi_lexical_lists: Vec<(f64, Vec<EvidenceCandidate>)> = Vec::new();
            let mut doc_cache = NoteDocCache::default();
            let mut unavailable = 0;
            let mut reached = false;
            let mut retrieval;
            let mut lexical_fallback_mode = None;
            let mut unknown_modified_count: usize = 0;
            let mut unknown_file_date_count: usize = 0;
            let build_candidates = |snaps: Vec<(Snapshot, bool)>, q_str: &str| -> Vec<EvidenceCandidate> {
                let mut seen = HashSet::new();
                snaps
                    .into_iter()
                    .filter(|(s, _)| seen.insert(serde_json::to_string(&s.locator).unwrap_or_default()))
                    .map(|(s, date_unknown)| {
                        let meta = Some(candidate_meta_for_snapshot(&s, date_unknown));
                        EvidenceCandidate {
                            match_start_char: if q_str.is_empty()
                                || matches!(s.locator, EvidenceLocator::Task { .. })
                                    && (filter.library_id.is_some() || filter.has_task_filter())
                            {
                                None
                            } else {
                                s.body
                                    .find(q_str)
                                    .map(|byte| s.body[..byte].chars().count())
                            },
                            locator: s.locator,
                            version: s.version,
                            title: s.title,
                            snippet: make_search_snippet(&s.body, &[q_str.to_string()])
                                .chars()
                                .take(600)
                                .collect(),
                            extra_passages: None,
                            meta,
                        }
                    })
                    .collect()
            };
            match kind {
                EvidenceKind::Note => {
                    let whole: Vec<_> = libraries.iter().filter(|l| self.scope.library_ids.contains(l) && filter.includes_library(l)).cloned().collect();
                    if query.is_empty() && filter.has_note_filter() {
                        retrieval = if filter.has_note_modified_filter() {
                            "modified_window_browse"
                        } else if filter.has_note_file_date_filter() {
                            "file_date_window_browse"
                        } else {
                            "path_window_browse"
                        };
                        let exclusions = path_exclusions::PathExclusions::load(c, &whole)?;
                        let mut matched_docs: Vec<(bool, String, i64, String, EvidenceLocator)> = Vec::new();
                        if !whole.is_empty() {
                            let libs_json = serde_json::to_string(&whole).map_err(|e| e.to_string())?;
                            let mut stmt = c.prepare(
                                "SELECT d.space_id,d.id,d.path,d.title,d.modified_at
                                 FROM documents d JOIN libraries l ON l.id=d.space_id AND l.enabled=1
                                 WHERE d.space_id IN (SELECT value FROM json_each(?1))
                                 AND NOT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents t WHERE t.library_id=d.space_id AND t.document_id=d.id)"
                            ).map_err(|e| e.to_string())?;
                            let rows = stmt.query_map([libs_json], |r| {
                                Ok((
                                    r.get::<_, String>(0)?,
                                    r.get::<_, String>(1)?,
                                    r.get::<_, String>(2)?,
                                    r.get::<_, String>(3)?,
                                    r.get::<_, Option<i64>>(4)?,
                                ))
                            }).map_err(|e| e.to_string())?;
                            for row in rows {
                                let (space_id, doc_id, path, title, modified_at) = row.map_err(|e| e.to_string())?;
                                if exclusions.excludes(&space_id, &path) {
                                    continue;
                                }
                                let mod_day = note_modified_day_and_iso(modified_at).map(|(d, _)| d);
                                let f_date = extract_file_date(&path, &title);
                                match filter.matches_note_filters(&path, mod_day.as_deref(), f_date.as_deref()) {
                                    search::NoteFilterOutcome::Include => {
                                        let sort_day = if filter.has_note_file_date_filter() {
                                            f_date.unwrap_or_default()
                                        } else {
                                            mod_day.unwrap_or_default()
                                        };
                                        let mod_sec = modified_at.unwrap_or(0);
                                        matched_docs.push((false, sort_day, mod_sec, path, EvidenceLocator::Note { library_id: space_id, document_id: doc_id, page_id: None }));
                                    }
                                    search::NoteFilterOutcome::IncludeUndated => {
                                        if filter.has_note_modified_filter() && mod_day.is_none() {
                                            unknown_modified_count += 1;
                                        }
                                        if filter.has_note_file_date_filter() && f_date.is_none() {
                                            unknown_file_date_count += 1;
                                        }
                                        matched_docs.push((true, String::new(), 0, path, EvidenceLocator::Note { library_id: space_id, document_id: doc_id, page_id: None }));
                                    }
                                    search::NoteFilterOutcome::ExcludeMissingModified => unknown_modified_count += 1,
                                    search::NoteFilterOutcome::ExcludeMissingFileDate => unknown_file_date_count += 1,
                                    search::NoteFilterOutcome::Exclude => {}
                                }
                            }
                        }
                        for locator in &self.scope.notes {
                            if let EvidenceLocator::Note { library_id, .. } = locator {
                                if !filter.includes_library(library_id) || whole.contains(library_id) {
                                    continue;
                                }
                            }
                            match self.snapshot_cached(c, libraries, locator, &mut doc_cache) {
                                Ok(value) => {
                                    let mod_day = value.facts["modifiedAt"].as_str().map(|s| s.chars().take(10).collect::<String>());
                                    let f_date = value.facts["fileDate"].as_str().map(str::to_string);
                                    match filter.matches_note_filters(&value.path, mod_day.as_deref(), f_date.as_deref()) {
                                        search::NoteFilterOutcome::Include => {
                                            let sort_day = if filter.has_note_file_date_filter() {
                                                f_date.unwrap_or_default()
                                            } else {
                                                mod_day.unwrap_or_default()
                                            };
                                            matched_docs.push((false, sort_day, 0, value.path.clone(), locator.clone()));
                                        }
                                        search::NoteFilterOutcome::IncludeUndated => {
                                            if filter.has_note_modified_filter() && mod_day.is_none() {
                                                unknown_modified_count += 1;
                                            }
                                            if filter.has_note_file_date_filter() && f_date.is_none() {
                                                unknown_file_date_count += 1;
                                            }
                                            matched_docs.push((true, String::new(), 0, value.path.clone(), locator.clone()));
                                        }
                                        search::NoteFilterOutcome::ExcludeMissingModified => unknown_modified_count += 1,
                                        search::NoteFilterOutcome::ExcludeMissingFileDate => unknown_file_date_count += 1,
                                        search::NoteFilterOutcome::Exclude => {}
                                    }
                                }
                                Err(_) => unavailable += 1,
                            }
                        }
                        matched_docs.sort_by(|a, b| {
                            a.0.cmp(&b.0)
                                .then_with(|| b.1.cmp(&a.1))
                                .then_with(|| b.2.cmp(&a.2))
                                .then_with(|| a.3.cmp(&b.3))
                        });
                        reached = matched_docs.len() > limit;
                        for (undated, _, _, _, locator) in matched_docs.into_iter().take(limit) {
                            match self.snapshot_cached(c, libraries, &locator, &mut doc_cache) {
                                Ok(value) => snapshots.push((value, undated)),
                                Err(_) => unavailable += 1,
                            }
                        }
                    } else if multi_view {
                        retrieval = if hybrid { "local_lexical" } else { "tantivy_lexical" };
                        let attachments = !self.scope.attachment_library_ids.is_empty() || self.scope.sources.iter().any(|source| matches!(source,EvidenceLocator::Attachment{..}));
                        let view_limit = limit.min(20);
                        let fetch_limit = if filter.has_note_filter() { MAX_RESULTS } else { view_limit };
                        for q_view in queries {
                            let q_view = q_view.trim();
                            let (hits, window_full, fallback) = note_hits_with_fallback(&self.root,c,&whole,q_view,fetch_limit,attachments)?;
                            if lexical_fallback_mode.is_none() {
                                lexical_fallback_mode = fallback;
                            }
                            let mut view_snaps: Vec<(Snapshot, bool)> = Vec::new();
                            for hit in hits {
                                let locator = if !hit.source_item_id.is_empty() {
                                    let locator = EvidenceLocator::Attachment { library_id:hit.space_id,document_id:hit.document_id,
                                        source_item_id:hit.source_item_id,chunk_id:hit.item_id,page_number:hit.page_number };
                                    if !self.scope.permits_source(&locator) { continue; }
                                    locator
                                } else {
                                    let page_id = if hit.provider==PROVIDER_CRAFT {
                                        c.query_row("SELECT COALESCE(NULLIF(page_id,''),document_id) FROM content_items WHERE id=?1 AND space_id=?2 AND document_id=?3",
                                            params![hit.item_id,hit.space_id,hit.document_id],|r| r.get::<_,String>(0)).optional().map_err(|e|e.to_string())?
                                    } else { None };
                                    if hit.provider==PROVIDER_CRAFT && page_id.is_none() { unavailable+=1; continue; }
                                    EvidenceLocator::Note { library_id:hit.space_id,document_id:hit.document_id,page_id }
                                };
                                match self.snapshot_cached(c,libraries,&locator,&mut doc_cache) {
                                    Ok(value) => {
                                        if filter.has_note_filter() {
                                            let mod_day = value.facts["modifiedAt"].as_str().map(|s| s.chars().take(10).collect::<String>());
                                            let f_date = value.facts["fileDate"].as_str().map(str::to_string);
                                            match filter.matches_note_filters(&value.path, mod_day.as_deref(), f_date.as_deref()) {
                                                search::NoteFilterOutcome::Include => view_snaps.push((value, false)),
                                                search::NoteFilterOutcome::IncludeUndated => {
                                                    if filter.has_note_modified_filter() && mod_day.is_none() { unknown_modified_count += 1; }
                                                    if filter.has_note_file_date_filter() && f_date.is_none() { unknown_file_date_count += 1; }
                                                    view_snaps.push((value, true));
                                                }
                                                search::NoteFilterOutcome::ExcludeMissingModified => unknown_modified_count += 1,
                                                search::NoteFilterOutcome::ExcludeMissingFileDate => unknown_file_date_count += 1,
                                                search::NoteFilterOutcome::Exclude => {}
                                            }
                                        } else {
                                            view_snaps.push((value, false));
                                        }
                                    }
                                    Err(_) => unavailable += 1,
                                }
                            }
                            let q_lower = q_view.to_lowercase();
                            for locator in &self.scope.notes {
                                if let EvidenceLocator::Note{library_id,..}=locator {
                                    if !filter.includes_library(library_id) {continue;}
                                }
                                match self.snapshot_cached(c,libraries,locator,&mut doc_cache) {
                                    Ok(value) if value.body.to_lowercase().contains(&q_lower) || value.title.to_lowercase().contains(&q_lower) => {
                                        if filter.has_note_filter() {
                                            let mod_day = value.facts["modifiedAt"].as_str().map(|s| s.chars().take(10).collect::<String>());
                                            let f_date = value.facts["fileDate"].as_str().map(str::to_string);
                                            match filter.matches_note_filters(&value.path, mod_day.as_deref(), f_date.as_deref()) {
                                                search::NoteFilterOutcome::Include => view_snaps.push((value, false)),
                                                search::NoteFilterOutcome::IncludeUndated => view_snaps.push((value, true)),
                                                search::NoteFilterOutcome::ExcludeMissingModified => unknown_modified_count += 1,
                                                search::NoteFilterOutcome::ExcludeMissingFileDate => unknown_file_date_count += 1,
                                                search::NoteFilterOutcome::Exclude => {}
                                            }
                                        } else {
                                            view_snaps.push((value, false));
                                        }
                                    }
                                    Err(_) => unavailable += 1,
                                    _ => (),
                                }
                            }
                            reached |= window_full || view_snaps.len() > view_limit;
                            view_snaps.truncate(view_limit);
                            let weight = if fallback.is_some() { 0.5 } else { 1.0 };
                            multi_lexical_lists.push((weight, build_candidates(view_snaps, q_view)));
                        }
                    } else {
                        retrieval = if hybrid { "local_lexical" } else { "tantivy_lexical" };
                        let attachments = !self.scope.attachment_library_ids.is_empty() || self.scope.sources.iter().any(|source| matches!(source,EvidenceLocator::Attachment{..}));
                        let fetch_limit = if filter.has_note_filter() { MAX_RESULTS } else { limit };
                        let (hits, window_full, fallback) = note_hits_with_fallback(&self.root,c,&whole,query,fetch_limit,attachments)?;
                        lexical_fallback_mode = fallback;
                        for hit in hits {
                            let locator = if !hit.source_item_id.is_empty() {
                                let locator = EvidenceLocator::Attachment { library_id:hit.space_id,document_id:hit.document_id,
                                    source_item_id:hit.source_item_id,chunk_id:hit.item_id,page_number:hit.page_number };
                                if !self.scope.permits_source(&locator) { continue; }
                                locator
                            } else {
                                let page_id = if hit.provider==PROVIDER_CRAFT {
                                    c.query_row("SELECT COALESCE(NULLIF(page_id,''),document_id) FROM content_items WHERE id=?1 AND space_id=?2 AND document_id=?3",
                                        params![hit.item_id,hit.space_id,hit.document_id],|r| r.get::<_,String>(0)).optional().map_err(|e|e.to_string())?
                                } else { None };
                                if hit.provider==PROVIDER_CRAFT && page_id.is_none() { unavailable+=1; continue; }
                                EvidenceLocator::Note { library_id:hit.space_id,document_id:hit.document_id,page_id }
                            };
                            match self.snapshot_cached(c,libraries,&locator,&mut doc_cache) {
                                Ok(value) => {
                                    if filter.has_note_filter() {
                                        let mod_day = value.facts["modifiedAt"].as_str().map(|s| s.chars().take(10).collect::<String>());
                                        let f_date = value.facts["fileDate"].as_str().map(str::to_string);
                                        match filter.matches_note_filters(&value.path, mod_day.as_deref(), f_date.as_deref()) {
                                            search::NoteFilterOutcome::Include => snapshots.push((value, false)),
                                            search::NoteFilterOutcome::IncludeUndated => {
                                                if filter.has_note_modified_filter() && mod_day.is_none() { unknown_modified_count += 1; }
                                                if filter.has_note_file_date_filter() && f_date.is_none() { unknown_file_date_count += 1; }
                                                snapshots.push((value, true));
                                            }
                                            search::NoteFilterOutcome::ExcludeMissingModified => unknown_modified_count += 1,
                                            search::NoteFilterOutcome::ExcludeMissingFileDate => unknown_file_date_count += 1,
                                            search::NoteFilterOutcome::Exclude => {}
                                        }
                                    } else {
                                        snapshots.push((value, false));
                                    }
                                }
                                Err(_) => unavailable += 1,
                            }
                        }
                        for locator in &self.scope.notes {
                            if let EvidenceLocator::Note{library_id,..}=locator {
                                if !filter.includes_library(library_id) {continue;}
                            }
                            match self.snapshot_cached(c,libraries,locator,&mut doc_cache) {
                                Ok(value) if value.body.to_lowercase().contains(&query.to_lowercase()) || value.title.to_lowercase().contains(&query.to_lowercase()) => {
                                    if filter.has_note_filter() {
                                        let mod_day = value.facts["modifiedAt"].as_str().map(|s| s.chars().take(10).collect::<String>());
                                        let f_date = value.facts["fileDate"].as_str().map(str::to_string);
                                        match filter.matches_note_filters(&value.path, mod_day.as_deref(), f_date.as_deref()) {
                                            search::NoteFilterOutcome::Include => snapshots.push((value, false)),
                                            search::NoteFilterOutcome::IncludeUndated => snapshots.push((value, true)),
                                            search::NoteFilterOutcome::ExcludeMissingModified => unknown_modified_count += 1,
                                            search::NoteFilterOutcome::ExcludeMissingFileDate => unknown_file_date_count += 1,
                                            search::NoteFilterOutcome::Exclude => {}
                                        }
                                    } else {
                                        snapshots.push((value, false));
                                    }
                                }
                                Err(_) => unavailable += 1,
                                _ => (),
                            }
                        }
                        reached = window_full || snapshots.len() > limit;
                        snapshots.truncate(limit);
                    }
                }
                EvidenceKind::Task => {
                    retrieval = "task_facts_lexical";
                    let all_tasks = self.task_snapshots(c,libraries)?;
                    if multi_view {
                        for q_view in queries {
                            let q_lower = q_view.trim().to_lowercase();
                            let mut ranked: Vec<_> = all_tasks.iter().cloned()
                                .filter_map(|s| filter.match_task(s,&q_lower)).collect();
                            ranked.sort_by_key(|row| std::cmp::Reverse(row.0));
                            let mut view_snaps: Vec<_> = ranked.into_iter().map(|(_, snapshot)| (snapshot, false)).collect();
                            reached |= view_snaps.len() > limit;
                            view_snaps.truncate(limit);
                            multi_lexical_lists.push((1.0, build_candidates(view_snaps, q_view.trim())));
                        }
                    } else {
                        let query = query.to_lowercase();
                        let mut ranked: Vec<_> = all_tasks.into_iter()
                            .filter_map(|s| filter.match_task(s,&query)).collect();
                        ranked.sort_by_key(|row| std::cmp::Reverse(row.0));
                        snapshots = ranked.into_iter().map(|(_, snapshot)| (snapshot, false)).collect();
                        reached = snapshots.len()>limit;
                        snapshots.truncate(limit);
                    }
                }
                EvidenceKind::Reading => {
                    retrieval = "collection_lexical";
                    if multi_view {
                        for q_view in queries {
                            let q_view = q_view.trim();
                            let entries = x_bookmarks::evidence_entries_filtered(
                                c,
                                &x_bookmarks::ReadingEvidenceFilter {
                                    authorized_keys: &self.scope.reading_item_keys,
                                    authorized_sources: &self.scope.reading_sources,
                                    query: q_view,
                                    reading_source: filter.reading_source.as_deref(),
                                    collected_from_ms: filter.collected_from_ms(),
                                    collected_through_ms: filter.collected_through_ms(),
                                    reading_status: filter.reading_status.as_deref(),
                                    limit: limit + 1,
                                },
                            )?;
                            reached |= entries.len() > limit;
                            let view_snaps: Vec<_> = entries.into_iter().take(limit).map(|e| (reading_snapshot(e), false)).collect();
                            multi_lexical_lists.push((1.0, build_candidates(view_snaps, q_view)));
                        }
                    } else {
                        let entries = x_bookmarks::evidence_entries_filtered(
                            c,
                            &x_bookmarks::ReadingEvidenceFilter {
                                authorized_keys: &self.scope.reading_item_keys,
                                authorized_sources: &self.scope.reading_sources,
                                query,
                                reading_source: filter.reading_source.as_deref(),
                                collected_from_ms: filter.collected_from_ms(),
                                collected_through_ms: filter.collected_through_ms(),
                                reading_status: filter.reading_status.as_deref(),
                                limit: limit + 1,
                            },
                        )?;
                        reached = entries.len()>limit;
                        snapshots = entries.into_iter().take(limit).map(|e| (reading_snapshot(e), false)).collect();
                    }
                }
            }
            let mut candidates: Vec<EvidenceCandidate> = if multi_view {
                Vec::new()
            } else {
                build_candidates(snapshots, query)
            };
            let vectors = if let Some(rx) = embed_rx {
                let got = rx
                    .recv_timeout(embed_deadline.saturating_duration_since(std::time::Instant::now()))
                    .ok()
                    .flatten();
                vector_coverage = Some(if got.is_some() {
                    "ready"
                } else {
                    "runtimeUnavailable"
                });
                got
            } else {
                None
            };
            if multi_view {
                if let Some(vectors) = &vectors {
                    let view_limit = if filter.has_note_filter() { limit } else { limit.min(20) };
                    match semantic::search_views(self,c,libraries,filter,vectors,view_limit,&mut doc_cache) {
                        Ok((view_hits, complete)) => {
                            let mut all_lists = multi_lexical_lists;
                            for mut hits in view_hits {
                                if filter.has_note_filter() {
                                    hits.retain_mut(|cand| {
                                        let path = cand.meta.as_ref().and_then(|m| m["sourcePath"].as_str()).unwrap_or("").to_string();
                                        let mod_day = cand.meta.as_ref().and_then(|m| m["modifiedAt"].as_str()).map(|s| s.chars().take(10).collect::<String>());
                                        let f_date = cand.meta.as_ref().and_then(|m| m["fileDate"].as_str()).map(str::to_string);
                                        match filter.matches_note_filters(&path, mod_day.as_deref(), f_date.as_deref()) {
                                            search::NoteFilterOutcome::Include => true,
                                            search::NoteFilterOutcome::IncludeUndated => {
                                                if let Some(m) = cand.meta.as_mut().and_then(Value::as_object_mut) {
                                                    m.insert("dateUnknown".into(), json!(true));
                                                }
                                                true
                                            }
                                            _ => false,
                                        }
                                    });
                                }
                                all_lists.push((1.0, hits));
                            }
                            retrieval = "local_hybrid";
                            vector_coverage = Some(if complete { "indexedDocuments" } else { "scanBudgetExceeded" });
                            candidates = semantic::fuse_lists(all_lists, queries);
                            reached |= candidates.len() > limit;
                            candidates.truncate(limit);
                        }
                        Err(_) => {
                            vector_coverage = Some("indexUnavailable");
                            candidates = semantic::fuse_lists(multi_lexical_lists, queries);
                            reached |= candidates.len() > limit;
                            candidates.truncate(limit);
                        }
                    }
                } else {
                    candidates = semantic::fuse_lists(multi_lexical_lists, queries);
                    reached |= candidates.len() > limit;
                    candidates.truncate(limit);
                }
            } else if let Some(vectors) = &vectors {
                match semantic::search_multi(self,c,libraries,filter,vectors,limit,&mut doc_cache) {
                    Ok((mut hits, complete)) => {
                        if filter.has_note_filter() {
                            hits.retain_mut(|cand| {
                                let path = cand.meta.as_ref().and_then(|m| m["sourcePath"].as_str()).unwrap_or("").to_string();
                                let mod_day = cand.meta.as_ref().and_then(|m| m["modifiedAt"].as_str()).map(|s| s.chars().take(10).collect::<String>());
                                let f_date = cand.meta.as_ref().and_then(|m| m["fileDate"].as_str()).map(str::to_string);
                                match filter.matches_note_filters(&path, mod_day.as_deref(), f_date.as_deref()) {
                                    search::NoteFilterOutcome::Include => true,
                                    search::NoteFilterOutcome::IncludeUndated => {
                                        if let Some(m) = cand.meta.as_mut().and_then(Value::as_object_mut) {
                                            m.insert("dateUnknown".into(), json!(true));
                                        }
                                        true
                                    }
                                    _ => false,
                                }
                            });
                        }
                        retrieval = "local_hybrid";
                        vector_coverage = Some(if complete { "indexedDocuments" } else { "scanBudgetExceeded" });
                        let lex_weight = if lexical_fallback_mode.is_some() { 0.5 } else { 1.0 };
                        candidates = semantic::fuse(candidates, hits, query, lex_weight);
                        reached |= candidates.len() > limit;
                        candidates.truncate(limit);
                    }
                    Err(_) => vector_coverage = Some("indexUnavailable"),
                }
            }
            let (unknown_field_name, unknown_field_count, date_note) = if matches!(kind, EvidenceKind::Note) && filter.has_note_modified_filter() {
                (
                    Some("unknownModifiedAtCount"),
                    Some(unknown_modified_count),
                    Some(format!(
                        "modifiedFrom/modifiedThrough 仅比较来源记录的最后修改时间，不代表正文所述事件发生时间；{unknown_modified_count} 篇缺少修改时间的旧笔记未纳入或标注为未知。"
                    )),
                )
            } else if matches!(kind, EvidenceKind::Note) && filter.has_note_file_date_filter() {
                (
                    Some("unknownFileDateCount"),
                    Some(unknown_file_date_count),
                    Some(format!(
                        "fileDateFrom/fileDateTo 仅比较严格 YYYY-MM-DD 文件名或标题前缀日期，不代表正文事件发生时间；{unknown_file_date_count} 篇非日期命名笔记未纳入或标注为未知。"
                    )),
                )
            } else {
                (None, None, None)
            };
            Ok(EvidenceSearch {
                candidates,
                retrieval,
                exhaustive:false,
                limit_reached:reached,
                unavailable_candidates:unavailable,
                vector_coverage,
                lexical_fallback_mode,
                unknown_field_name,
                unknown_field_count,
                date_note,
            })
        })?;
        if found.retrieval == "local_hybrid" {
            let versions: Vec<_> = found
                .candidates
                .iter()
                .map(|candidate| (candidate.locator.clone(), candidate.version.clone()))
                .collect();
            self.verify_bundle(&[], &versions)?;
        }
        Ok(found)
    }

    pub(crate) fn read(
        &self,
        locator: &EvidenceLocator,
        start_char: usize,
        max_chars: usize,
        expected: Option<&EvidenceVersion>,
    ) -> Result<EvidenceExcerpt, String> {
        if max_chars == 0 || max_chars > MAX_READ_CHARS {
            return Err("读取长度需要在 1–20000 字符之间".into());
        }
        self.in_snapshot(|c, libraries| {
            let s = self.snapshot(c, libraries, locator)?;
            if expected.is_some_and(|v| v != &s.version) {
                return Err("证据版本已改变，请重新检索或读取".into());
            }
            let total_chars = s.body.chars().count();
            if start_char > total_chars {
                return Err("字符起点超出当前证据范围".into());
            }
            let content: String = s.body.chars().skip(start_char).take(max_chars).collect();
            let end_char = start_char + content.chars().count();
            let mut facts = s.facts;
            // Full source facts belong to the ranged body, not an unbounded
            // metadata side channel that could bypass the excerpt limit.
            if let Some(fields) = facts.as_object_mut() {
                fields.remove("sourceFacts");
                fields.insert("sourceFreshness".into(), json!("notVerifiedWithRemote"));
            }
            Ok(EvidenceExcerpt {
                locator: s.locator,
                version: s.version,
                title: s.title,
                source_path: s.path,
                content,
                start_char,
                end_char,
                total_chars,
                truncated: start_char > 0 || end_char < total_chars,
                facts,
            })
        })
    }

    /// A domain owner can check current reachability separately from staleness,
    /// using the same authorization and database snapshot as its state commit.
    pub(crate) fn version_in_transaction(
        &self,
        c: &Connection,
        locator: &EvidenceLocator,
    ) -> Result<EvidenceVersion, String> {
        self.checkpoint()?;
        let libraries = self.visible(c)?;
        Ok(self.snapshot(c, &libraries, locator)?.version)
    }

    /// Re-read rather than trusting a remembered citation or an index hit.
    pub(crate) fn verify(&self, excerpt: &EvidenceExcerpt) -> Result<(), String> {
        let current = self.read(
            &excerpt.locator,
            excerpt.start_char,
            (excerpt.end_char - excerpt.start_char).max(1),
            Some(&excerpt.version),
        )?;
        if current.content != excerpt.content || current.end_char != excerpt.end_char {
            return Err("引用与当前来源不一致".into());
        }
        Ok(())
    }

    /// Old summaries are input too. Before another model request, check both
    /// read ranges and candidates against one current authorization snapshot.
    pub(crate) fn verify_bundle(
        &self,
        excerpts: &[EvidenceExcerpt],
        candidates: &[(EvidenceLocator, EvidenceVersion)],
    ) -> Result<(), String> {
        self.in_snapshot(|c, _| {
            self.verify_in_transaction(c, excerpts)?;
            self.verify_candidates_in_transaction(c, candidates)
        })
    }

    pub(crate) fn verify_candidates_in_transaction(
        &self,
        c: &Connection,
        candidates: &[(EvidenceLocator, EvidenceVersion)],
    ) -> Result<(), String> {
        let libraries = self.visible(c)?;
        let mut doc_cache = NoteDocCache::default();
        for (locator, version) in candidates {
            self.checkpoint()?;
            if self.snapshot_cached(c, &libraries, locator, &mut doc_cache)?.version != *version {
                return Err("检索候选已改变，请继续新一轮调查".into());
            }
        }
        Ok(())
    }

    /// Publication uses the caller's write transaction so evidence and work
    /// revisions are checked against the same snapshot as the result commit.
    pub(crate) fn verify_in_transaction(
        &self,
        c: &Connection,
        excerpts: &[EvidenceExcerpt],
    ) -> Result<(), String> {
        let libraries = self.visible(c)?;
        for excerpt in excerpts {
            if excerpt.start_char > excerpt.end_char {
                return Err("引用范围无效".into());
            }
            let s = self.snapshot(c, &libraries, &excerpt.locator)?;
            let current: String = s
                .body
                .chars()
                .skip(excerpt.start_char)
                .take(excerpt.end_char.saturating_sub(excerpt.start_char))
                .collect();
            if s.version != excerpt.version
                || current != excerpt.content
                || excerpt.end_char > s.body.chars().count()
            {
                return Err("证据已改变，请继续调查后再采用结果".into());
            }
        }
        Ok(())
    }

    /// Coverage uses the caller snapshot and the real source length, never a
    /// historical receipt's unverified totalChars claim. No body is returned.
    pub(crate) fn verified_extent_on(
        &self,
        c: &Connection,
        excerpt: &EvidenceExcerpt,
    ) -> Result<usize, String> {
        self.verify_in_transaction(c, std::slice::from_ref(excerpt))?;
        let libraries = self.visible(c)?;
        Ok(self
            .snapshot(c, &libraries, &excerpt.locator)?
            .body
            .chars()
            .count())
    }

    fn snapshot(
        &self,
        c: &Connection,
        libraries: &[String],
        locator: &EvidenceLocator,
    ) -> Result<Snapshot, String> {
        let mut cache = NoteDocCache::default();
        self.snapshot_cached(c, libraries, locator, &mut cache)
    }

    fn snapshot_cached(
        &self,
        c: &Connection,
        libraries: &[String],
        locator: &EvidenceLocator,
        doc_cache: &mut NoteDocCache,
    ) -> Result<Snapshot, String> {
        if local_text::is_local(locator) {
            if !self.scope.notes.contains(locator) {
                return Err("文本附件未获明确授权".into());
            }
            return local_text::snapshot(&self.root, locator);
        }
        let library = match locator {
            EvidenceLocator::Note { library_id, .. }
            | EvidenceLocator::Attachment { library_id, .. }
            | EvidenceLocator::Task { library_id, .. } => Some(library_id),
            EvidenceLocator::Reading { item_key } => {
                if !self.scope.reading_item_keys.contains(item_key)
                    && !x_bookmarks::item_matches_reading_sources(
                        c,
                        item_key,
                        &self.scope.reading_sources,
                    )?
                {
                    return Err("阅读条目不在本次授权范围".into());
                }
                None
            }
        };
        if library.is_some_and(|id| !libraries.contains(id)) {
            return Err("资料库不在本次有效授权范围".into());
        }
        match locator {
            EvidenceLocator::Note { .. } if !self.scope.permits_note(locator) => {
                return Err("笔记不在本次授权范围".into())
            }
            EvidenceLocator::Task { library_id, .. }
            | EvidenceLocator::Attachment { library_id, .. }
                if !self.scope.permits_source(locator) =>
            {
                return Err("该来源未获资料库授权".into())
            }
            _ => (),
        }
        match locator {
            EvidenceLocator::Note {
                library_id,
                document_id,
                page_id,
            } => {
                let key = (library_id.clone(), document_id.clone());
                let entry = doc_cache.docs.entry(key).or_insert_with(|| {
                    if semantic::trashed(c, library_id, document_id)? {
                        return Err(NOTE_UNAVAILABLE.into());
                    }
                    let record = document_record(c, library_id, document_id)?;
                    let raw_body = record.body(&self.root)?;
                    let (full_body, unread_images) = if record.provider == PROVIDER_CRAFT {
                        craft_text::project(&raw_body)
                    } else if record.provider == PROVIDER_FEISHU {
                        craft_text::project_feishu(&raw_body)
                    } else {
                        (raw_body, 0)
                    };
                    let hash_field = if unread_images > 0 {
                        format!("{:x}", Sha256::digest(full_body.as_bytes()))
                    } else {
                        record.content_hash.clone()
                    };
                    // Pre-hash `{"body":<json_body>,"hash":<json_hash>,"locator":` once per document
                    // in this read transaction (exact byte-for-byte match with `fingerprint(&json!({...}))`).
                    let mut version_prefix = Sha256::new();
                    version_prefix.update(b"{\"body\":");
                    version_prefix.update(
                        serde_json::to_string(&full_body)
                            .unwrap_or_default()
                            .as_bytes(),
                    );
                    version_prefix.update(b",\"hash\":");
                    version_prefix.update(
                        serde_json::to_string(&hash_field)
                            .unwrap_or_default()
                            .as_bytes(),
                    );
                    version_prefix.update(b",\"locator\":");
                    let version_suffix = format!(
                        ",\"path\":{},\"title\":{}}}",
                        serde_json::to_string(&record.path).unwrap_or_default(),
                        serde_json::to_string(&record.title).unwrap_or_default(),
                    );
                    Ok(CachedNoteDoc {
                        title: record.title,
                        path: record.path,
                        provider: record.provider,
                        content_hash: record.content_hash,
                        modified_at: record.modified_at,
                        full_body,
                        unread_images,
                        version_prefix,
                        version_suffix,
                        craft_pages: HashMap::new(),
                    })
                });
                let cached = match entry {
                    Ok(doc) => doc,
                    Err(err) => return Err(err.clone()),
                };
                let body = if let Some(page) = page_id {
                    if cached.provider != PROVIDER_CRAFT {
                        return Err("该笔记不支持页面定位".into());
                    }
                    let projected = cached
                        .craft_pages
                        .entry(page.clone())
                        .or_insert_with(|| {
                            content::craft_page_evidence(&cached.full_body, document_id, page)
                        });
                    projected
                        .clone()
                        .ok_or("Craft 页面已不存在或无法精确定位")?
                } else {
                    cached.full_body.clone()
                };
                let version = cached.version_for(locator);
                let modified_iso = note_modified_day_and_iso(cached.modified_at).map(|(_, iso)| iso);
                let file_date = extract_file_date(&cached.path, &cached.title);
                Ok(Snapshot {
                    locator: locator.clone(),
                    version,
                    title: cached.title.clone(),
                    path: cached.path.clone(),
                    body,
                    facts: json!({
                        "sourceHash": cached.content_hash,
                        "provider": cached.provider,
                        "unreadImageCount": cached.unread_images,
                        "modifiedAt": modified_iso,
                        "fileDate": file_date
                    }),
                })
            }
            EvidenceLocator::Attachment { .. } => self.attachment_snapshot(c, locator),
            EvidenceLocator::Task {
                library_id,
                source_id,
            } => {
                self.task_snapshots(c, libraries)?
                    .into_iter()
                    .find_map(|mut snapshot| {
                        if &snapshot.locator == locator {
                            return Some(snapshot);
                        }
                        let fact = snapshot.facts["sourceFacts"].as_array()?.iter().find(|r| {
                            r["libraryId"] == *library_id && r["sourceId"] == *source_id
                        })?;
                        // Reading a linked copy keeps the exact identity returned by a
                        // library-filtered search and the shared, version-bound body.
                        snapshot.locator = locator.clone();
                        snapshot.title = fact["title"].as_str()?.into();
                        snapshot.path = format!("{library_id}/{}", fact["documentId"].as_str()?);
                        Some(snapshot)
                    })
                    .ok_or_else(|| "任务已不存在或不在本次授权范围".into())
            }
            EvidenceLocator::Reading { item_key } => {
                x_bookmarks::evidence_entries(c, &[item_key.clone()], "", 1)?
                    .into_iter()
                    .next()
                    .map(reading_snapshot)
                    .ok_or_else(|| "阅读条目已不存在或不可读取".into())
            }
        }
    }

    fn task_snapshots(
        &self,
        c: &Connection,
        libraries: &[String],
    ) -> Result<Vec<Snapshot>, String> {
        if libraries.is_empty() {
            return Ok(Vec::new());
        }
        let whole: Vec<_> = libraries
            .iter()
            .filter(|l| self.scope.library_ids.contains(l))
            .cloned()
            .collect();
        let mut tasks = unified_task_read::load(c, Some(&whole))?;
        let selected: Vec<_> = self
            .scope
            .sources
            .iter()
            .filter_map(|v| match v {
                EvidenceLocator::Task {
                    library_id,
                    source_id,
                } if libraries.contains(library_id) && !whole.contains(library_id) => {
                    Some((library_id.clone(), source_id.clone()))
                }
                _ => None,
            })
            .collect();
        if !selected.is_empty() {
            tasks.extend(unified_task_read::load_selected(c, &selected)?);
        }
        let exclusions = path_exclusions::PathExclusions::load(c, libraries)?;
        tasks.retain(|task| !exclusions.excludes(&task.library_id, &task.path));
        let mut source_facts = HashMap::new();
        for task in &tasks {
            self.checkpoint()?;
            let document_hash = if task.source_id.contains(":line:") {
                let document = document_record(c, &task.library_id, &task.document_id)?;
                Some(fingerprint(
                    &json!({"hash":document.content_hash,"body":document.body(&self.root)?}),
                ))
            } else {
                None
            };
            let description = if task.provider == PROVIDER_DIDA365 {
                c.query_row("SELECT content || char(10) || description FROM dida_tasks WHERE library_id=?1 AND task_id=?2",
                    params![task.library_id,task.source_id],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?
            } else if task.provider == PROVIDER_CRAFT && !task.is_project {
                c.query_row(
                    "SELECT content FROM craft_task_blocks WHERE space_id=?1 AND block_id=?2",
                    params![task.library_id, task.source_id],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .unwrap_or_default()
            } else {
                String::new()
            };
            let facts = json!({"provider":task.provider,"libraryId":task.library_id,"sourceId":task.source_id,
                "documentId":task.document_id,"documentTitle":task.document_title,"title":task.title,
                "status":task.status,"statusProvenance":if task.is_project {"derivedFromCachedChildren"} else {"source"},
                "completed":task.completed,"isProject":task.is_project,"parentTaskId":task.parent_task_id,
                "startAt":task.start_at,"dueAt":task.due_at,"scheduledAt":task.scheduled_at,"isAllDay":task.is_all_day,
                "timeZone":task.time_zone,"createdAt":task.created_at,"completedAt":task.completed_at,
                "collectionId":task.collection_id,"collectionName":task.collection_name,"description":description,"documentHash":document_hash});
            source_facts.insert((task.library_id.clone(), task.source_id.clone()), facts);
        }
        // Filtered source rows enter binding projection; excluded copies cannot
        // lend their titles, dates, descriptions or library facets to evidence.
        apply_task_bindings(c, &mut tasks)?;
        tasks.sort_by(|a, b| a.id.cmp(&b.id));
        let mut snapshots = Vec::new();
        for task in tasks {
            let sources = serde_json::to_value(&task.source_refs).map_err(|e| e.to_string())?;
            let dependencies = sources
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|r| {
                    source_facts
                        .get(&(
                            r["libraryId"].as_str()?.into(),
                            r["sourceId"].as_str()?.into(),
                        ))
                        .cloned()
                })
                .collect::<Vec<_>>();
            let facts = json!({"hubTaskId":task.id,"sources":sources,"sourceFacts":dependencies,"syncState":task.sync_state});
            let body = serde_json::to_string_pretty(&facts).map_err(|e| e.to_string())?;
            snapshots.push(Snapshot {
                locator: EvidenceLocator::Task {
                    library_id: task.library_id,
                    source_id: task.source_id,
                },
                version: EvidenceVersion::TaskFacts(fingerprint(&facts)),
                title: task.title,
                path: task.path,
                body,
                facts,
            });
        }
        Ok(snapshots)
    }
}

fn reading_snapshot(entry: x_bookmarks::EvidenceEntry) -> Snapshot {
    let title = x_bookmarks::storage::display_title(&entry.item);
    let body = x_bookmarks::storage::render_task_content(&entry.item);
    let source = if entry.item.post.source.is_empty() {
        "bookmarks"
    } else {
        &entry.item.post.source
    };
    let mut facts = json!({"source":source,"sourceHash":entry.source_hash,"status":entry.status,"tags":entry.tags,
        "state":entry.state,"lifecycleRevision":entry.lifecycle_revision,"readVersion":entry.read_version,
        "readStateRecorded":entry.item.read,"collectedAt":entry.item.collected_at});
    let version = EvidenceVersion::ReadingState(fingerprint(
        &json!({"facts":facts,"body":body,"title":title,"url":entry.item.post.url}),
    ));
    let published_at = (!entry.item.post.published_at.trim().is_empty())
        .then_some(entry.item.post.published_at);
    facts["publishedAt"] = json!(published_at);
    Snapshot {
        locator: EvidenceLocator::Reading {
            item_key: entry.item.key,
        },
        version,
        title,
        path: entry.item.post.url,
        body,
        facts,
    }
}
