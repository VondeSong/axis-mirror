use super::*;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum NoteFilterOutcome {
    Include,
    IncludeUndated,
    ExcludeMissingModified,
    ExcludeMissingFileDate,
    Exclude,
}

pub(super) const MAX_QUERIES: usize = 4;

pub(crate) const DESCRIPTION: &str = "搜索本次授权的本地笔记、任务和阅读，默认跨类型。支持 query（单查询）或 queries（1–4 个互补检索视角，如 [原问, 标准实体/对象名, 规则/约束动作词]，服务端单次并发做词法+向量 RRF 融合以提升异词与跨概念召回）；笔记命中页附 extraPassages（同页额外至多 2 条去重高相关原段及 matchStartChar），可用 retrievalMode=lexical 只查词法。可仅凭笔记路径/编辑日/文件名日期、任务状态/截止日/安排日、阅读来源/收藏日/状态浏览而省略 query 与 queries。libraryId 将笔记和任务限定到一座已授权的库。笔记支持 pathPrefix、modifiedFrom/modifiedThrough（最后修改日，不代表事件发生时间）、fileDateFrom/fileDateTo（严格 YYYY-MM-DD 文件名/标题日）与 includeUndated。任务支持 taskStatus（open/completed/abandoned）、dueFrom/dueThrough（截止日）与 scheduledFrom/scheduledThrough（安排日）。阅读支持 readingSource（bookmarks/likes/telegram/dida/local）、collectedFrom/collectedThrough（收藏日）与 readingStatus（unread/in_progress/read/abandoned）。跨类型专属过滤不可混传。coverage 说明查过哪些来源与缺字段计数，摘要只用于定位。以相同条件带回 nextCursor 续页；每类至多 50 个候选，达到上限可缩小条件。";

pub(crate) fn schema() -> Value {
    json!({"type":"object","additionalProperties":false,"required":[],"properties":{
        "query":{"type":"string","maxLength":200},
        "queries":{"type":"array","minItems":1,"maxItems":MAX_QUERIES,"items":{"type":"string","minLength":1,"maxLength":200}},
        "sourceKind":{"type":"string","enum":["all","note","task","reading"]},
        "retrievalMode":{"type":"string","enum":["hybrid","lexical"]},
        "limit":{"type":"integer","minimum":1,"maximum":MAX_RESULTS},
        "cursor":{"type":"string","minLength":1,"maxLength":96},
        "libraryId":{"type":"string","minLength":1,"maxLength":1024},
        "pathPrefix":{"type":"string","minLength":1,"maxLength":512},
        "modifiedFrom":{"type":"string","minLength":10,"maxLength":10},
        "modifiedThrough":{"type":"string","minLength":10,"maxLength":10},
        "fileDateFrom":{"type":"string","minLength":10,"maxLength":10},
        "fileDateTo":{"type":"string","minLength":10,"maxLength":10},
        "includeUndated":{"type":"boolean"},
        "taskStatus":{"type":"string","enum":["open","completed","abandoned"]},
        "dueFrom":{"type":"string","minLength":10,"maxLength":10},
        "dueThrough":{"type":"string","minLength":10,"maxLength":10},
        "scheduledFrom":{"type":"string","minLength":10,"maxLength":10},
        "scheduledThrough":{"type":"string","minLength":10,"maxLength":10},
        "readingSource":{"type":"string","enum":["bookmarks","likes","telegram","dida","local"]},
        "collectedFrom":{"type":"string","minLength":10,"maxLength":10},
        "collectedThrough":{"type":"string","minLength":10,"maxLength":10},
        "readingStatus":{"type":"string","enum":["unread","in_progress","read","abandoned"]}
    }})
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub(crate) struct SearchRequest {
    #[serde(skip_serializing_if = "String::is_empty")]
    query: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    queries: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    retrieval_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    limit: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cursor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) library_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) path_prefix: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) modified_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) modified_through: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) file_date_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) file_date_to: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) include_undated: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    task_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    due_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    due_through: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scheduled_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scheduled_through: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) reading_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) collected_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) collected_through: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) reading_status: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SearchPage {
    pub(crate) candidates: Vec<EvidenceCandidate>,
    next_cursor: Option<String>,
    coverage: BTreeMap<&'static str, Value>,
    exhaustive: bool,
    body_read: bool,
    candidate_window_per_kind: usize,
    unavailable_libraries: Value,
    source_freshness: Value,
    // Preserve the old single-kind runner summary fields.
    retrieval: &'static str,
    limit_reached: bool,
    unavailable_candidates: usize,
}

impl SearchPage {
    pub(crate) fn checked_empty(&self) -> bool {
        self.candidates.is_empty()
            && !self.limit_reached
            && self.unavailable_candidates == 0
            && self.unavailable_libraries.as_u64() == Some(0)
            && self.coverage.values().any(|v| v["status"] == "searched")
            && self.coverage.values().all(|v| v["status"] != "unavailable")
    }
}

impl SearchRequest {
    pub(super) fn effective_queries(&self) -> Vec<String> {
        let mut out = Vec::new();
        let primary = self.query.trim();
        if !primary.is_empty() {
            out.push(primary.to_owned());
        }
        if let Some(list) = &self.queries {
            for item in list {
                let trimmed = item.trim();
                if !trimmed.is_empty() && !out.iter().any(|existing| existing == trimmed) {
                    out.push(trimmed.to_owned());
                }
            }
        }
        out
    }

    pub(super) fn includes_library(&self, id: &str) -> bool {
        self.library_id
            .as_deref()
            .is_none_or(|selected| selected == id)
    }

    pub(super) fn has_note_filter(&self) -> bool {
        self.path_prefix.is_some()
            || self.modified_from.is_some()
            || self.modified_through.is_some()
            || self.file_date_from.is_some()
            || self.file_date_to.is_some()
    }

    pub(super) fn has_note_modified_filter(&self) -> bool {
        self.modified_from.is_some() || self.modified_through.is_some()
    }

    pub(super) fn has_note_file_date_filter(&self) -> bool {
        self.file_date_from.is_some() || self.file_date_to.is_some()
    }

    pub(super) fn has_task_filter(&self) -> bool {
        self.task_status.is_some()
            || self.due_from.is_some()
            || self.due_through.is_some()
            || self.scheduled_from.is_some()
            || self.scheduled_through.is_some()
    }

    pub(super) fn has_reading_filter(&self) -> bool {
        self.reading_source.is_some()
            || self.collected_from.is_some()
            || self.collected_through.is_some()
            || self.reading_status.is_some()
    }

    pub(super) fn has_any_filter(&self) -> bool {
        self.has_note_filter() || self.has_task_filter() || self.has_reading_filter()
    }

    pub(super) fn include_undated(&self) -> bool {
        self.include_undated.unwrap_or(false)
    }

    pub(super) fn collected_from_ms(&self) -> Option<i64> {
        let day = self.collected_from.as_deref()?;
        let date = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
        let dt = date.and_hms_opt(0, 0, 0)?;
        Some(dt.and_utc().timestamp_millis())
    }

    pub(super) fn collected_through_ms(&self) -> Option<i64> {
        let day = self.collected_through.as_deref()?;
        let date = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
        let dt = date.and_hms_milli_opt(23, 59, 59, 999)?;
        Some(dt.and_utc().timestamp_millis())
    }

    pub(super) fn matches_note_filters(
        &self,
        path: &str,
        modified_day: Option<&str>,
        file_date: Option<&str>,
    ) -> NoteFilterOutcome {
        if let Some(prefix) = self.path_prefix.as_deref() {
            let norm_path = path.replace('\\', "/").to_lowercase();
            let normalized = prefix.trim().replace('\\', "/").to_lowercase();
            let norm_prefix = normalized.trim_end_matches('/');
            if norm_path != norm_prefix
                && !norm_path.strip_prefix(norm_prefix).is_some_and(|suffix| suffix.starts_with('/'))
            {
                return NoteFilterOutcome::Exclude;
            }
        }
        let mut date_unknown = false;
        if self.has_note_modified_filter() {
            match modified_day {
                Some(day) => {
                    if self.modified_from.as_deref().is_some_and(|from| day < from)
                        || self
                            .modified_through
                            .as_deref()
                            .is_some_and(|to| day > to)
                    {
                        return NoteFilterOutcome::Exclude;
                    }
                }
                None => {
                    if self.include_undated() {
                        date_unknown = true;
                    } else {
                        return NoteFilterOutcome::ExcludeMissingModified;
                    }
                }
            }
        }
        if self.has_note_file_date_filter() {
            match file_date {
                Some(day) => {
                    if self.file_date_from.as_deref().is_some_and(|from| day < from)
                        || self.file_date_to.as_deref().is_some_and(|to| day > to)
                    {
                        return NoteFilterOutcome::Exclude;
                    }
                }
                None => {
                    if self.include_undated() {
                        date_unknown = true;
                    } else {
                        return NoteFilterOutcome::ExcludeMissingFileDate;
                    }
                }
            }
        }
        if date_unknown {
            NoteFilterOutcome::IncludeUndated
        } else {
            NoteFilterOutcome::Include
        }
    }

    fn validate(&self) -> Result<(), String> {
        if self
            .limit
            .is_some_and(|limit| !(1..=MAX_RESULTS).contains(&limit))
        {
            return Err(format!("每页候选数应在 1–{MAX_RESULTS} 之间"));
        }
        if self
            .library_id
            .as_deref()
            .is_some_and(|id| id.trim().is_empty() || id.chars().count() > 1024)
            || self
                .cursor
                .as_deref()
                .is_some_and(|cursor| cursor.is_empty() || cursor.len() > 96)
            || self
                .path_prefix
                .as_deref()
                .is_some_and(|p| p.trim().is_empty() || p.chars().count() > 512)
        {
            return Err("资料库标识、目录前缀或续页位置无效".into());
        }
        if let Some(list) = &self.queries {
            if list.is_empty() || list.len() > MAX_QUERIES {
                return Err(format!("queries 应包含 1–{MAX_QUERIES} 个检索视角。"));
            }
            for item in list {
                let trimmed = item.trim();
                if trimmed.is_empty() || trimmed.chars().count() > 200 {
                    return Err("queries 中每条检索词应为 1–200 个非空字符。".into());
                }
            }
        }
        let effective = self.effective_queries();
        if self.query.chars().count() > 200
            || effective.len() > MAX_QUERIES
            || (effective.is_empty() && !self.has_any_filter())
        {
            return Err("请输入关键词（query 或至多 4 条 queries），或给出有效的笔记、任务或阅读筛选条件。".into());
        }
        if !matches!(
            self.source_kind.as_deref(),
            None | Some("all" | "note" | "task" | "reading")
        ) || !matches!(
            self.retrieval_mode.as_deref(),
            None | Some("hybrid" | "lexical")
        ) || !matches!(
            self.task_status.as_deref(),
            None | Some("open" | "completed" | "abandoned")
        ) || !matches!(
            self.reading_source.as_deref(),
            None | Some("bookmarks" | "likes" | "telegram" | "dida" | "local")
        ) || !matches!(
            self.reading_status.as_deref(),
            None | Some("unread" | "in_progress" | "read" | "abandoned")
        ) {
            return Err("未知的来源类型、任务状态或阅读筛选值".into());
        }
        let active_domains = usize::from(self.has_note_filter())
            + usize::from(self.has_task_filter())
            + usize::from(self.has_reading_filter());
        if active_domains > 1 {
            return Err("跨类型专属过滤条件不能混传（笔记、任务、阅读专属筛选请分开查询）。".into());
        }
        if self.has_task_filter() && matches!(self.source_kind.as_deref(), Some("note" | "reading"))
        {
            return Err("任务状态和日期筛选只能用于任务。".into());
        }
        if self.has_note_filter() && matches!(self.source_kind.as_deref(), Some("task" | "reading"))
        {
            return Err("笔记路径、最后修改日和文件名日期筛选只能用于笔记。".into());
        }
        if self.has_reading_filter()
            && matches!(self.source_kind.as_deref(), Some("note" | "task"))
        {
            return Err("阅读来源、收藏日期和阅读状态筛选只能用于阅读。".into());
        }
        if self.has_reading_filter() && self.library_id.is_some() {
            return Err("阅读筛选不能与 libraryId 同时使用。".into());
        }
        for (label, from, through) in [
            ("截止日期", self.due_from.as_deref(), self.due_through.as_deref()),
            (
                "安排日期",
                self.scheduled_from.as_deref(),
                self.scheduled_through.as_deref(),
            ),
            (
                "最后修改日期",
                self.modified_from.as_deref(),
                self.modified_through.as_deref(),
            ),
            (
                "文件名日期",
                self.file_date_from.as_deref(),
                self.file_date_to.as_deref(),
            ),
            (
                "收藏日期",
                self.collected_from.as_deref(),
                self.collected_through.as_deref(),
            ),
        ] {
            for date in [from, through].into_iter().flatten() {
                if date.len() != 10 || task_dates::valid_date(date).as_deref() != Some(date) {
                    return Err(format!("{label}应为有效的 YYYY-MM-DD"));
                }
            }
            if from.zip(through).is_some_and(|(a, b)| a > b) {
                return Err(format!("{label}范围的起点不能晚于终点"));
            }
        }
        Ok(())
    }

    pub(super) fn match_task(
        &self,
        mut snapshot: Snapshot,
        needle: &str,
    ) -> Option<(usize, Snapshot)> {
        if self.library_id.is_none() && !self.has_task_filter() {
            return task_match_score(&snapshot.body.to_lowercase(), needle)
                .map(|score| (score, snapshot));
        }
        // A bound task may have several authorized source copies. All conditions
        // must hold on the same copy. Keep the full authorized version for read().
        let (score, fact) = snapshot.facts["sourceFacts"]
            .as_array()?
            .iter()
            .filter(|fact| {
                if !fact["libraryId"]
                    .as_str()
                    .is_some_and(|library| self.includes_library(library))
                    || self
                        .task_status
                        .as_deref()
                        .is_some_and(|s| fact["status"].as_str() != Some(s))
                {
                    return false;
                }
                if self.due_from.is_some() || self.due_through.is_some() {
                    let Some(date) = fact["dueAt"].as_str().and_then(task_dates::valid_date) else {
                        return false;
                    };
                    let day = &date[..10];
                    if self.due_from.as_deref().is_some_and(|start| day < start)
                        || self.due_through.as_deref().is_some_and(|end| day > end)
                    {
                        return false;
                    }
                }
                if self.scheduled_from.is_some() || self.scheduled_through.is_some() {
                    let raw = fact["scheduledAt"]
                        .as_str()
                        .or_else(|| fact["startAt"].as_str());
                    let Some(date) = raw.and_then(task_dates::valid_date) else {
                        return false;
                    };
                    let day = &date[..10];
                    if self
                        .scheduled_from
                        .as_deref()
                        .is_some_and(|start| day < start)
                        || self
                            .scheduled_through
                            .as_deref()
                            .is_some_and(|end| day > end)
                    {
                        return false;
                    }
                }
                true
            })
            .filter_map(|fact| {
                let text = ["title", "description", "documentTitle", "collectionName"]
                    .iter()
                    .filter_map(|key| fact[*key].as_str())
                    .collect::<Vec<_>>()
                    .join("\n");
                task_match_score(&text.to_lowercase(), needle).map(|score| (score, fact))
            })
            .reduce(|best, row| if row.0 > best.0 { row } else { best })?;
        snapshot.locator = EvidenceLocator::Task {
            library_id: fact["libraryId"].as_str()?.into(),
            source_id: fact["sourceId"].as_str()?.into(),
        };
        snapshot.title = fact["title"].as_str()?.into();
        snapshot.body = [
            "title",
            "status",
            "dueAt",
            "description",
            "documentTitle",
            "collectionName",
        ]
        .iter()
        .filter_map(|key| fact[*key].as_str())
        .filter(|text| !text.trim().is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
        Some((score, snapshot))
    }

    pub(crate) fn run(
        &self,
        reader: &EvidenceReader,
        max_page: usize,
    ) -> Result<SearchPage, String> {
        self.validate()?;
        if max_page == 0 {
            return Err("检索摘要预算已用尽".into());
        }
        let kind = self.source_kind.as_deref().unwrap_or("all");
        let queries = self.effective_queries();
        let scope = reader.catalog()?;
        let has = |key: &str| scope[key].as_array().is_some_and(|items| !items.is_empty());
        let permitted_id = |v: &Value| v.as_str().is_some_and(|s| self.includes_library(s));
        let whole = scope["wholeLibraryIds"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(permitted_id));
        let exact = |key: &str, kind: &str| {
            scope[key].as_array().is_some_and(|a| {
                a.iter()
                    .any(|v| v["kind"] == kind && permitted_id(&v["libraryId"]))
            })
        };
        let mut coverage = BTreeMap::new();
        let mut batches = Vec::new();
        let mut retrieval = "local_lexical";
        let mut reached = false;
        let mut unavailable = 0;
        for (name, source, granted) in [
            (
                "note",
                EvidenceKind::Note,
                whole || exact("exactNotes", "note"),
            ),
            (
                "task",
                EvidenceKind::Task,
                whole || exact("exactSources", "task"),
            ),
            (
                "reading",
                EvidenceKind::Reading,
                has("readingItemKeys") || has("readingSources"),
            ),
        ] {
            if kind != "all" && kind != name {
                continue;
            }
            if (self.has_task_filter() && name != "task")
                || (self.has_note_filter() && name != "note")
                || (self.has_reading_filter() && name != "reading")
                || (self.library_id.is_some() && name == "reading")
            {
                coverage.insert(name, json!({"status":"notApplicableToFilter"}));
                continue;
            }
            if !granted {
                coverage.insert(name, json!({"status":"outsideGrantedScope"}));
                continue;
            }
            if self.library_id.as_deref().is_some_and(|id| {
                id != local_text::LIBRARY
                    && !scope["libraries"]
                        .as_array()
                        .is_some_and(|libs| libs.iter().any(|lib| lib["libraryId"] == id))
            }) {
                coverage.insert(
                    name,
                    json!({"status":"unavailable","reason":"本次授权中的资料库当前不可读取"}),
                );
                continue;
            }
            match reader.search_filtered_queries(
                source,
                &queries,
                MAX_RESULTS,
                self,
                self.retrieval_mode.as_deref() != Some("lexical"),
            ) {
                Ok(found) => {
                    if kind != "all" || self.has_task_filter() || found.retrieval == "local_hybrid"
                    {
                        retrieval = found.retrieval;
                    }
                    reached |= found.limit_reached;
                    unavailable += found.unavailable_candidates;
                    let mut checked = json!({"status":"searched","retrieval":found.retrieval,"candidateCount":found.candidates.len(),"limitReached":found.limit_reached,"unavailableCandidates":found.unavailable_candidates});
                    if let Some(vector) = found.vector_coverage {
                        checked["vectorCoverage"] = json!(vector);
                    }
                    if let Some(fallback) = found.lexical_fallback_mode {
                        checked["lexicalFallbackMode"] = json!(fallback);
                    }
                    if let (Some(field), Some(count)) =
                        (found.unknown_field_name, found.unknown_field_count)
                    {
                        checked[field] = json!(count);
                    }
                    if let Some(note) = found.date_note {
                        checked["dateNote"] = json!(note);
                    }
                    if name == "task" && (self.due_from.is_some() || self.due_through.is_some()) {
                        checked["dateCoverage"]=json!("仅比较来源明确记录的截止日期。没有截止日期或仅有安排日期的任务未计入。");
                    }
                    if name == "task"
                        && (self.scheduled_from.is_some() || self.scheduled_through.is_some())
                    {
                        checked["scheduledDateCoverage"]=json!("仅比较来源明确记录的安排/开始日期，与截止日期、完成日期严格区分。");
                    }
                    coverage.insert(name, checked);
                    batches.push(found.candidates.into_iter());
                }
                Err(reason) => {
                    reader.checkpoint()?;
                    coverage.insert(name, json!({"status":"unavailable","reason":reason}));
                }
            }
        }
        if reader.catalog()? != scope {
            return Err("检索期间可访问来源已改变，请重新检索".into());
        }
        let mut ordered = Vec::new();
        while batches.iter().any(|batch| batch.len() > 0) {
            ordered.extend(batches.iter_mut().filter_map(Iterator::next));
        }
        let digest = fingerprint(&json!([
            scope,
            kind,
            queries,
            self.library_id,
            self.retrieval_mode,
            self.path_prefix,
            self.modified_from,
            self.modified_through,
            self.file_date_from,
            self.file_date_to,
            self.include_undated,
            self.task_status,
            self.due_from,
            self.due_through,
            self.scheduled_from,
            self.scheduled_through,
            self.reading_source,
            self.collected_from,
            self.collected_through,
            self.reading_status,
            coverage,
            ordered
        ]));
        let offset = if let Some(cursor) = self.cursor.as_deref() {
            let (offset, key) = cursor.split_once('.').ok_or("检索续页位置无效")?;
            let n = offset.parse::<usize>().map_err(|_| "检索续页位置无效")?;
            if key != digest || n == 0 || n >= ordered.len() {
                return Err("检索范围、查询或候选已改变，请从第一页重新检索".into());
            }
            n
        } else {
            0
        };
        let limit = self.limit.unwrap_or(15).min(max_page);
        let end = (offset + limit).min(ordered.len());
        let next_cursor = (end < ordered.len()).then(|| format!("{end}.{digest}"));
        Ok(SearchPage {
            candidates: ordered.drain(offset..end).collect(),
            next_cursor,
            coverage,
            exhaustive: false,
            body_read: false,
            candidate_window_per_kind: MAX_RESULTS,
            unavailable_libraries: scope["unavailableLibraries"].clone(),
            source_freshness: scope["sourceFreshness"].clone(),
            retrieval,
            limit_reached: reached || end < ordered.len(),
            unavailable_candidates: unavailable,
        })
    }
}

/// Preserve phrase matches and status-only order. Partial multiword queries need
/// at least two distinct terms from the same authorized task.
fn task_match_score(text: &str, needle: &str) -> Option<usize> {
    if text.contains(needle) {
        return Some(usize::MAX);
    }
    let mut terms: Vec<_> = needle.split_whitespace().collect();
    terms.sort_unstable();
    terms.dedup();
    if terms.len() < 2 {
        return None;
    }
    let matches = terms.iter().filter(|term| text.contains(**term)).count();
    (matches >= 2).then_some(matches)
}

#[cfg(test)]
mod task_query_tests {
    use super::task_match_score;
    #[test]
    fn ranks_phrases_ahead_of_partial_multiword_matches() {
        assert_eq!(
            task_match_score("给全家人买保险", "保险 保障 家人"),
            Some(2)
        );
        assert_eq!(
            task_match_score("给全家人买保险", "给全家人买保险"),
            Some(usize::MAX)
        );
        assert_eq!(task_match_score("无关保险推销", "保险 保险 家人"), None);
    }
}
