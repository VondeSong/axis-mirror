//! A disposable, per-process in-memory mirror of the existing paragraph vectors.
//! Eligibility and evidence validation always use the caller's source snapshot.
use super::*;
use std::sync::{Arc, OnceLock};

/// Hard ceiling for the disposable in-memory vector mirror (256 MiB).
/// Libraries exceeding this fall back to the canonical SQLite scan instead of
/// risking unbounded RAM growth or OOM during background refreshes.
const MAX_INDEX_VECTOR_BYTES: usize = 256 * 1024 * 1024;

struct Document {
    hash: String,
    pages: Vec<usize>,
}

struct Passage {
    page: usize,
    heading: String,
    start: usize,
    end: usize,
    hash: String,
}

type EligibleDocument = (String, String, String);

pub(super) struct Index {
    root: PathBuf,
    documents: HashMap<(String, String), Document>,
    pages: Vec<EvidenceLocator>,
    page_ranges: Vec<(usize, usize)>,
    passages: Vec<Passage>,
    /// Contiguous L2-normalized vectors: `passages.len() * embedding::DIMENSIONS`.
    vectors: Vec<f32>,
}

#[inline]
fn dot_product(a: &[f32], b: &[f32]) -> f32 {
    let mut s0 = 0.0f32;
    let mut s1 = 0.0f32;
    let mut s2 = 0.0f32;
    let mut s3 = 0.0f32;
    let mut s4 = 0.0f32;
    let mut s5 = 0.0f32;
    let mut s6 = 0.0f32;
    let mut s7 = 0.0f32;
    let mut chunks_a = a.chunks_exact(8);
    let mut chunks_b = b.chunks_exact(8);
    for (ca, cb) in chunks_a.by_ref().zip(chunks_b.by_ref()) {
        s0 += ca[0] * cb[0];
        s1 += ca[1] * cb[1];
        s2 += ca[2] * cb[2];
        s3 += ca[3] * cb[3];
        s4 += ca[4] * cb[4];
        s5 += ca[5] * cb[5];
        s6 += ca[6] * cb[6];
        s7 += ca[7] * cb[7];
    }
    let mut sum = (s0 + s1) + (s2 + s3) + (s4 + s5) + (s6 + s7);
    for (x, y) in chunks_a.remainder().iter().zip(chunks_b.remainder()) {
        sum += x * y;
    }
    sum
}

#[inline]
fn normalize_vector(v: &[f32]) -> Option<Vec<f32>> {
    if v.len() != embedding::DIMENSIONS {
        return None;
    }
    let norm_sq: f32 = v.iter().map(|x| x * x).sum();
    if !norm_sq.is_finite() || norm_sq <= 0.0 {
        return None;
    }
    let inv = norm_sq.sqrt().recip();
    Some(v.iter().map(|x| x * inv).collect())
}

impl Index {
    pub(super) fn build(root: &Path) -> Result<Self, String> {
        Self::build_with_limit(root, MAX_INDEX_VECTOR_BYTES)
    }

    pub(super) fn build_with_limit(root: &Path, max_vector_bytes: usize) -> Result<Self, String> {
        let source = open_read_database(root)?;
        let permit = library_runtime::cached_read_permit(root)?;
        let transaction = source.unchecked_transaction().map_err(|e| e.to_string())?;
        let visible = visible_library_ids(&root.join("craft-search.sqlite3"), &transaction)?;
        let exclusions = path_exclusions::PathExclusions::load(&transaction, &visible)?;
        let mut documents = HashMap::new();
        let mut pages = Vec::new();
        let mut page_ranges = Vec::<(usize, usize)>::new();
        let mut passages = Vec::new();
        let mut vectors = Vec::<f32>::new();
        {
            let mut documents_query = transaction
                .prepare(
                    "SELECT s.library_id,s.document_id,
                            json_array(s.content_hash,d.title,d.path,d.provider,d.blob_hash),d.path
                     FROM axis_semantic_documents s
                     JOIN axis_semantic_notes d ON d.space_id=s.library_id AND d.id=s.document_id
                     WHERE s.dirty=0 AND s.binding=?1 AND s.model_id=?2 AND s.content_hash=d.content_hash
                     AND s.library_id IN (SELECT value FROM json_each(?3))
                     AND NOT EXISTS(
                         SELECT 1 FROM task_sync_craft_trash_documents t
                         WHERE t.library_id=s.library_id AND t.document_id=s.document_id
                     )
                     ORDER BY s.library_id,s.document_id",
                )
                .map_err(|e| e.to_string())?;
            let mut source_docs = documents_query
                .query(params![binding(root)?, MODEL, json!(visible).to_string()])
                .map_err(|e| e.to_string())?;
            let mut chunks = transaction
                .prepare(
                    "SELECT page_id,heading,start_char,end_char,chunk_sha256,vector_blob
                     FROM axis_semantic_chunks
                     WHERE library_id=?1 AND document_id=?2 AND model_id=?3
                     ORDER BY page_id,chunk_index",
                )
                .map_err(|e| e.to_string())?;
            let mut buf = vec![0.0f32; embedding::DIMENSIONS];
            while let Some(row) = source_docs.next().map_err(|e| e.to_string())? {
                permit.checkpoint()?;
                let library: String = row.get(0).map_err(|e| e.to_string())?;
                let id: String = row.get(1).map_err(|e| e.to_string())?;
                let hash: String = row.get(2).map_err(|e| e.to_string())?;
                let path: String = row.get(3).map_err(|e| e.to_string())?;
                if exclusions.excludes(&library, &path) {
                    continue;
                }
                let mut document = Document {
                    hash,
                    pages: Vec::new(),
                };
                let mut rows = chunks
                    .query(params![library, id, MODEL])
                    .map_err(|e| e.to_string())?;
                let mut previous: Option<String> = None;
                while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                    let blob = row
                        .get_ref(5)
                        .map_err(|e| e.to_string())?
                        .as_blob()
                        .map_err(|e| e.to_string())?;
                    if blob.len() != embedding::DIMENSIONS * 4 {
                        continue;
                    }
                    let mut norm_sq = 0.0f32;
                    for (slot, bytes) in buf.iter_mut().zip(blob.chunks_exact(4)) {
                        let value = f32::from_le_bytes(bytes.try_into().unwrap());
                        *slot = value;
                        norm_sq += value * value;
                    }
                    if !norm_sq.is_finite() || norm_sq <= 0.0 {
                        continue;
                    }
                    let inv = norm_sq.sqrt().recip();
                    let page_id: String = row.get(0).map_err(|e| e.to_string())?;
                    if previous.as_ref() != Some(&page_id) {
                        if let Some(last) = page_ranges.last_mut() {
                            last.1 = passages.len();
                        }
                        document.pages.push(pages.len());
                        pages.push(EvidenceLocator::Note {
                            library_id: library.clone(),
                            document_id: id.clone(),
                            page_id: (!page_id.is_empty()).then(|| page_id.clone()),
                        });
                        page_ranges.push((passages.len(), passages.len()));
                        previous = Some(page_id);
                    }
                    let page = pages.len() - 1;
                    if (vectors.len() + embedding::DIMENSIONS) * std::mem::size_of::<f32>()
                        > max_vector_bytes
                    {
                        return Err("语义向量内存镜像超过容量上限，回退到常规检索".into());
                    }
                    vectors.extend(buf.iter().map(|x| x * inv));
                    passages.push(Passage {
                        page,
                        heading: row.get(1).map_err(|e| e.to_string())?,
                        start: row.get(2).map_err(|e| e.to_string())?,
                        end: row.get(3).map_err(|e| e.to_string())?,
                        hash: row.get(4).map_err(|e| e.to_string())?,
                    });
                }
                if let Some(last) = page_ranges.last_mut() {
                    last.1 = passages.len();
                }
                documents.insert((library, id), document);
            }
        }
        permit.checkpoint()?;
        pages.shrink_to_fit();
        page_ranges.shrink_to_fit();
        passages.shrink_to_fit();
        vectors.shrink_to_fit();
        Ok(Self {
            root: root.into(),
            documents,
            pages,
            page_ranges,
            passages,
            vectors,
        })
    }

    pub(super) fn allowed_pages<'a>(
        &self,
        reader: &EvidenceReader,
        eligible: impl IntoIterator<Item = &'a EligibleDocument>,
    ) -> Option<Vec<usize>> {
        let mut allowed = Vec::new();
        for (lib, id, hash) in eligible {
            let doc = self.documents.get(&(lib.clone(), id.clone()))?;
            if doc.hash != *hash {
                return None;
            }
            allowed.extend(
                doc.pages
                    .iter()
                    .copied()
                    .filter(|key| reader.scope.permits_note(&self.pages[*key])),
            );
        }
        Some(allowed)
    }

    fn current(&self, (library, id, hash): &EligibleDocument) -> bool {
        self.documents
            .get(&(library.clone(), id.clone()))
            .is_some_and(|record| record.hash == *hash)
    }

    #[allow(dead_code)]
    pub(super) fn rank(
        &self,
        pages: &[usize],
        vector: &[f32],
        limit: usize,
        deadline: Instant,
    ) -> Option<Vec<Hit>> {
        self.rank_multi(pages, &[vector.to_vec()], limit, deadline)
    }

    /// Rank allowed pages in one contiguous pass over L2-normalized passage vectors.
    /// When multiple query expressions are supplied (full query + entity/intent clauses),
    /// scores each page by combining top-2 complementary full-query passages with
    /// page-level sub-query MaxSim across complementary passages, while returning the
    /// best original passage for verbatim `hub_read`.
    pub(super) fn rank_multi(
        &self,
        pages: &[usize],
        query_vectors: &[Vec<f32>],
        limit: usize,
        deadline: Instant,
    ) -> Option<Vec<Hit>> {
        if pages.is_empty() || limit == 0 || query_vectors.is_empty() {
            return Some(Vec::new());
        }
        let mut normalized = Vec::with_capacity(query_vectors.len());
        for q in query_vectors {
            normalized.push(normalize_vector(q)?);
        }
        let dim = embedding::DIMENSIONS;
        let q0 = &normalized[0];
        let extra = &normalized[1..];
        let n_sub = normalized.len();
        let mut ranked =
            Vec::<(f32, [(f32, usize); MAX_PASSAGES_PER_PAGE])>::with_capacity(
                pages.len().min(limit * 4),
            );
        let mut sub_max = vec![f32::NEG_INFINITY; extra.len()];

        for (step, &page_idx) in pages.iter().enumerate() {
            if step & 63 == 0 && Instant::now() >= deadline {
                return None;
            }
            let &(start, end) = self.page_ranges.get(page_idx)?;
            if start >= end {
                continue;
            }
            let mut top = [(f32::NEG_INFINITY, start); MAX_PASSAGES_PER_PAGE];
            for slot in &mut sub_max {
                *slot = f32::NEG_INFINITY;
            }
            for id in start..end {
                let offset = id * dim;
                let vec = &self.vectors[offset..offset + dim];
                let s0 = dot_product(vec, q0);
                if !s0.is_finite() {
                    return None;
                }
                if s0 > top[0].0 {
                    top[2] = top[1];
                    top[1] = top[0];
                    top[0] = (s0, id);
                } else if s0 > top[1].0 {
                    top[2] = top[1];
                    top[1] = (s0, id);
                } else if s0 > top[2].0 {
                    top[2] = (s0, id);
                }
                for (slot, qj) in sub_max.iter_mut().zip(extra.iter()) {
                    let sj = dot_product(vec, qj);
                    if sj > *slot {
                        *slot = sj;
                    }
                }
            }
            let best1 = top[0].0;
            let best2 = top[1].0;
            if best1 < 0.36 {
                continue;
            }
            let page_score = if extra.is_empty() {
                best1
            } else {
                let second = if best2.is_finite() {
                    best2
                } else {
                    best1 * 0.5
                };
                let multi2 = 0.75 * best1 + 0.25 * second;
                let sub_sum: f32 = best1 + sub_max.iter().copied().sum::<f32>();
                let sub_mean = sub_sum / (n_sub as f32);
                0.5 * multi2 + 0.5 * sub_mean
            };
            ranked.push((page_score, top));
        }
        if Instant::now() >= deadline {
            return None;
        }
        if ranked.len() > limit {
            ranked.select_nth_unstable_by(limit, |a, b| {
                b.0.total_cmp(&a.0).then(a.1[0].1.cmp(&b.1[0].1))
            });
            ranked.truncate(limit);
        }
        ranked.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1[0].1.cmp(&b.1[0].1)));
        Some(
            ranked
                .into_iter()
                .map(|(score, top)| {
                    let p = &self.passages[top[0].1];
                    let mut kept = vec![(p.start, p.end)];
                    let mut extras = Vec::new();
                    for &(extra_score, extra_id) in &top[1..] {
                        if !extra_score.is_finite() || extra_score < 0.36 || extra_id == top[0].1 {
                            continue;
                        }
                        let ep = &self.passages[extra_id];
                        if kept
                            .iter()
                            .any(|&(s, e)| spans_overlap_substantially(s, e, ep.start, ep.end))
                        {
                            continue;
                        }
                        kept.push((ep.start, ep.end));
                        extras.push(PassageHit {
                            heading: ep.heading.clone(),
                            start: ep.start,
                            end: ep.end,
                            hash: ep.hash.clone(),
                            score: extra_score,
                        });
                    }
                    Hit {
                        locator: self.pages[p.page].clone(),
                        heading: p.heading.clone(),
                        start: p.start,
                        end: p.end,
                        hash: p.hash.clone(),
                        score,
                        extras,
                    }
                })
                .collect(),
        )
    }
}

#[derive(Default)]
struct Cache {
    index: Option<Arc<Index>>,
    building: bool,
    last_build: Option<(PathBuf, Instant)>,
}

static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();

pub(super) fn has_ready(root: &Path) -> bool {
    CACHE
        .get_or_init(Default::default)
        .try_lock()
        .ok()
        .is_some_and(|state| {
            state
                .index
                .as_ref()
                .is_some_and(|index| index.root == root && !index.passages.is_empty())
        })
}

pub(super) fn schedule(root: &Path) {
    let cache = CACHE.get_or_init(Default::default);
    let Ok(mut state) = cache.try_lock() else {
        return;
    };
    if state.building
        || state
            .last_build
            .as_ref()
            .is_some_and(|(path, start)| path == root && start.elapsed() < Duration::from_secs(30))
    {
        return;
    }
    state.building = true;
    state.last_build = Some((root.to_owned(), Instant::now()));
    let root = root.to_owned();
    std::thread::spawn(move || {
        let index = Index::build(&root);
        if let Ok(mut state) = cache.lock() {
            state.building = false;
            if let Ok(index) = index {
                state.index = Some(Arc::new(index));
            }
        }
    });
}

pub(super) fn search(
    reader: &EvidenceReader,
    pending: &mut Vec<EligibleDocument>,
    query_vectors: &[Vec<f32>],
    limit: usize,
    deadline: Instant,
) -> Option<Vec<Hit>> {
    // Clone the Arc under a brief lock so concurrent searches scan the matrix
    // in parallel without blocking each other or starving background swaps.
    let index = {
        let cache = CACHE.get_or_init(Default::default).try_lock().ok()?;
        cache
            .index
            .as_ref()
            .filter(|index| index.root == reader.root)
            .cloned()
    };
    let result = if let Some(index) = index {
        let pages =
            index.allowed_pages(reader, pending.iter().filter(|row| index.current(row)))?;
        let results = index.rank_multi(&pages, query_vectors, limit, deadline)?;
        pending.retain(|row| !index.current(row));
        Some(results)
    } else {
        None
    };
    // The caller scores documents absent from this snapshot from canonical data.
    // Refresh the mirror in the background without taking the current one offline.
    if !pending.is_empty() {
        schedule(&reader.root);
    }
    result
}

pub(super) fn search_views(
    reader: &EvidenceReader,
    pending: &mut Vec<EligibleDocument>,
    query_vectors: &[Vec<f32>],
    limit: usize,
    deadline: Instant,
) -> Option<Vec<Vec<Hit>>> {
    let index = {
        let cache = CACHE.get_or_init(Default::default).try_lock().ok()?;
        cache
            .index
            .as_ref()
            .filter(|index| index.root == reader.root)
            .cloned()
    };
    let result = if let Some(index) = index {
        let pages =
            index.allowed_pages(reader, pending.iter().filter(|row| index.current(row)))?;
        let mut per_view = Vec::with_capacity(query_vectors.len());
        let mut ok = true;
        for q in query_vectors {
            match index.rank_multi(&pages, std::slice::from_ref(q), limit, deadline) {
                Some(hits) => per_view.push(hits),
                None => {
                    ok = false;
                    break;
                }
            }
        }
        if ok {
            pending.retain(|row| !index.current(row));
            Some(per_view)
        } else {
            None
        }
    } else {
        None
    };
    if !pending.is_empty() {
        schedule(&reader.root);
    }
    result
}
