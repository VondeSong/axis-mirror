use super::*;
use std::collections::BTreeMap;

// Store fingerprints and identities, never a historical copy of the user's text.
type Inventory = BTreeMap<String, String>;
const MAX_ITEMS: usize = 20_000;
const RETENTION_MS: i64 = 30 * 24 * 60 * 60 * 1000;

impl EvidenceReader {
    pub(crate) fn changes_tool() -> Value {
        json!({"name":"hub_changes","description":"比较授权资料在本地两次观察之间的变化。旧模式首次省略 checkpoint 建立基线；下次带回 checkpoint，覆盖笔记与原生任务。提供 libraryId 和 mode=incremental（或带回 libraryCursor）可按库读取同步产生的笔记变更及可用的段落差异；省略 libraryId 仅传 mode=incremental（或带回 streamCursor）可读取跨源统一增量流（覆盖笔记、原生任务与已授权阅读来源）。首次不带游标返回当前基线游标。remaining 大于零时可继续。按需通过 hub_read 核对当前原文。observedAt 是本地观察时间。","inputSchema":{"type":"object","properties":{"libraryId":{"type":"string","minLength":1,"maxLength":1024},"checkpoint":{"type":"string","minLength":64,"maxLength":64},"mode":{"type":"string","enum":["incremental"]},"libraryCursor":{"type":"string","minLength":1,"maxLength":128},"streamCursor":{"type":"string","minLength":1,"maxLength":32768},"includeDiffSummary":{"type":"boolean"},"limit":{"type":"integer","minimum":1,"maximum":50}},"required":[],"additionalProperties":false},"annotations":{"title":"查看资料变化","readOnlyHint":true,"destructiveHint":false,"openWorldHint":false}})
    }

    fn inventory_on(&self, c: &Connection, observation: bool) -> Result<Inventory, String> {
        let mut items = Inventory::new();
        for (locator, version) in self.scheduled_library_inventory(c)? {
            items.insert(json!(locator).to_string(), version);
        }
        let libraries = json!(self.scope.library_ids).to_string();
        // Checkboxes in ordinary Markdown are tracked through their parent document.
        // Native tasks have their own identity. Exclude transport-only sync timestamps.
        let mut stmt = c.prepare(
            "SELECT t.library_id,t.task_id,json_array(t.project_id,t.parent_id,t.title,t.evidence_revision,t.status,t.priority,t.start_at,t.due_at,t.completed_at,t.time_zone)
             FROM dida_tasks t WHERE t.library_id IN (SELECT value FROM json_each(?1)) AND UPPER(COALESCE(json_extract(CASE WHEN json_valid(t.raw_json) THEN t.raw_json ELSE '{}' END,'$.kind'),'TEXT'))<>'NOTE'
             UNION ALL SELECT b.space_id,b.block_id,json_array(b.document_id,b.parent_page_id,b.title,b.evidence_revision,b.completed,b.schedule_date,b.deadline_date,b.parent_task_id,b.created_at)
             FROM craft_task_blocks b JOIN documents d ON d.space_id=b.space_id AND d.id=b.document_id
             WHERE b.space_id IN (SELECT value FROM json_each(?1))
             AND NOT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents x WHERE x.library_id=b.space_id AND x.document_id=b.document_id)
             LIMIT 20001"
        ).map_err(|e|e.to_string())?;
        let mut rows = stmt.query([libraries]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            self.checkpoint()?;
            let locator = EvidenceLocator::Task {
                library_id: row.get(0).map_err(|e| e.to_string())?,
                source_id: row.get(1).map_err(|e| e.to_string())?,
            };
            let fields: String = row.get(2).map_err(|e| e.to_string())?;
            items.insert(
                json!(locator).to_string(),
                format!("{:x}", Sha256::digest(fields)),
            );
            if items.len() > MAX_ITEMS {
                return Err("本次资料范围超过变化清单容量，请缩小范围".into());
            }
        }
        let mut selected = self.scope.notes.clone();
        selected.extend(self.scope.sources.iter().cloned());
        if observation && !self.scope.reading_item_keys.is_empty() {
            let mut q = c
                .prepare(
                    "SELECT i.item_key,i.content_hash FROM collection_x_items i
                LEFT JOIN collection_lifecycle l ON l.item_key=i.item_key
                WHERE i.item_key IN (SELECT value FROM json_each(?1))
                AND COALESCE(l.state,'active') IN ('active','archived')",
                )
                .map_err(|e| e.to_string())?;
            let mut rows = q
                .query([json!(self.scope.reading_item_keys).to_string()])
                .map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let locator = EvidenceLocator::Reading {
                    item_key: row.get(0).map_err(|e| e.to_string())?,
                };
                items.insert(
                    json!(locator).to_string(),
                    row.get(1).map_err(|e| e.to_string())?,
                );
            }
        } else {
            selected.extend(self.scope.reading_item_keys.iter().map(|item_key| {
                EvidenceLocator::Reading {
                    item_key: item_key.clone(),
                }
            }));
        }
        // Whole-library notes/tasks were collected above; their identity must have
        // the same fingerprint even if it was additionally selected as a seed.
        selected.retain(|v| !items.contains_key(&json!(v).to_string()));
        for chunk in selected.chunks(64) {
            let hints = self.change_hints_in_transaction(c, chunk)?;
            for entry in hints.as_array().ok_or("无法比较资料版本")? {
                if entry["available"] == true {
                    items.insert(
                        entry["locator"].to_string(),
                        entry["fingerprint"]
                            .as_str()
                            .ok_or("缺少资料版本")?
                            .to_owned(),
                    );
                }
            }
        }
        Ok(items)
    }

    pub(crate) fn review_inventory_fingerprint(&self, c: &Connection) -> Result<String, String> {
        Ok(format!(
            "{:x}",
            Sha256::digest(
                serde_json::to_vec(&self.inventory_on(c, false)?).map_err(|e| e.to_string())?
            )
        ))
    }

    pub(crate) fn changes(&self, args: &Value) -> Result<Value, String> {
        let schema = Self::changes_tool();
        crate::model_runtime::validate_capability_arguments(args, &schema["inputSchema"])?;
        if args["streamCursor"].is_string()
            || (args["mode"] == "incremental"
                && args["libraryId"].is_null()
                && args["libraryCursor"].is_null())
        {
            if args["checkpoint"].is_string() || args["libraryCursor"].is_string() {
                return Err("streamCursor 不能与 checkpoint 或 libraryCursor 同时使用".into());
            }
            return self.stream_incremental_changes(args);
        }
        if args["mode"] == "incremental" || args["libraryCursor"].is_string() {
            if args["checkpoint"].is_string() {
                return Err("checkpoint 与库增量游标不能同时使用".into());
            }
            return self.incremental_changes(args);
        }
        if let Some(id) = args["libraryId"].as_str() {
            if !self.scope.library_ids.iter().any(|allowed| allowed == id) {
                return Err("这座资料库不在当前授权内".into());
            }
            let reader = Self {
                root: self.root.clone(),
                scope: EvidenceScope::new(vec![id.to_owned()], vec![])?,
                control: self.control.clone(),
            };
            return reader.compare_changes(args, false);
        }
        self.compare_changes(args, false)
    }

    pub(crate) fn observation_changes(&self, args: &Value) -> Result<Value, String> {
        crate::model_runtime::validate_capability_arguments(
            args,
            &Self::changes_tool()["inputSchema"],
        )?;
        self.compare_changes(args, true)
    }

    fn compare_changes(&self, args: &Value, observation: bool) -> Result<Value, String> {
        let limit = args["limit"].as_u64().unwrap_or(12) as usize;
        let since = args["checkpoint"].as_str();
        let mut scope_identity = json!([
            self.scope.library_ids,
            self.scope.reading_item_keys,
            self.scope.notes,
            self.scope.sources,
            self.scope.attachment_library_ids
        ]);
        if observation && !self.scope.reading_item_keys.is_empty() {
            scope_identity
                .as_array_mut()
                .unwrap()
                .push(json!("readingContentV1"));
        }
        self.in_snapshot(|c, libraries| {
            let exclusions = path_exclusions::PathExclusions::load(c, libraries)?;
            let scope = if exclusions.rules().is_empty() {
                fingerprint(&scope_identity)
            } else {
                fingerprint(&json!([scope_identity, exclusions.rules()]))
            };
            let current = self.inventory_on(c, observation)?;
            let stamp = chrono::Utc::now().timestamp_millis();
            let (mut cache, _guard) = crate::database::open_write_database(&self.root.join("craft-search.sqlite3"))?;
            let tx = cache.transaction().map_err(|e| e.to_string())?;
            tx.execute_batch("CREATE TABLE IF NOT EXISTS axis_change_checkpoints(
                id TEXT PRIMARY KEY,scope TEXT NOT NULL,inventory TEXT NOT NULL,observed_at INTEGER NOT NULL
            )").map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM axis_change_checkpoints WHERE observed_at<?1", [stamp - RETENTION_MS])
                .map_err(|e| e.to_string())?;
            let (next, changes, remaining) = match since {
                Some(since) => {
                    let raw: String = tx.query_row(
                        "SELECT inventory FROM axis_change_checkpoints WHERE id=?1 AND scope=?2",
                        params![since, scope], |r| r.get(0),
                    ).optional().map_err(|e| e.to_string())?.ok_or("变化基线已失效或资料范围已改变，请建立新基线")?;
                    let mut before = serde_json::from_str(&raw).map_err(|_| "变化基线损坏")?;
                    normalize_inline_obsidian_versions(c, &mut before, &current)?;
                    advance_page(before, &current, limit)?
                }
                None => (current, Vec::new(), 0),
            };
            let raw = serde_json::to_string(&next).map_err(|e| e.to_string())?;
            let id = format!("{:x}", Sha256::digest(format!("{scope}:{raw}")));
            tx.execute("INSERT INTO axis_change_checkpoints(id,scope,inventory,observed_at) VALUES(?1,?2,?3,?4)
                        ON CONFLICT(id) DO UPDATE SET observed_at=excluded.observed_at
                        WHERE observed_at<excluded.observed_at-3600000", params![id,scope,raw,stamp])
                .map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
            Ok(json!({"checkpoint":id, "baseline":since.is_none(), "observedAt":stamp,
                "changes":changes, "remaining":remaining, "coverage":"authorizedLocalCache",
                "bodyRead":false, "sourceFreshness":"notVerifiedWithRemote",
                "coverageDetails":"已授权的笔记、原生任务和逐条授权资料；Markdown 复选项随其笔记比较。这里显示两次本地观察之间的净变化。"}))
        })
    }
}

// Older checkpoints included a null blob hash before the local storage
// backfill. Accept that representation only for the very same visible text,
// title and path; never suppress an edit or the removal of a source.
fn normalize_inline_obsidian_versions(
    c: &Connection,
    before: &mut Inventory,
    current: &Inventory,
) -> Result<(), String> {
    for (key, old) in before {
        let Some(new) = current.get(key).filter(|new| *new != old) else {
            continue;
        };
        let Ok(EvidenceLocator::Note {
            library_id,
            document_id,
            ..
        }) = serde_json::from_str(key)
        else {
            continue;
        };
        let previous = c
            .query_row(
                "SELECT content_hash,title,path FROM documents WHERE space_id=?1 AND id=?2
             AND provider='obsidian' AND (blob_hash IS NULL OR blob_hash=content_hash)",
                params![library_id, document_id],
                |r| {
                    Ok(json!([
                        r.get::<_, String>(0)?,
                        Value::Null,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?
                    ]))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if previous.is_some_and(|fields| fingerprint(&fields) == *old) {
            old.clone_from(new);
        }
    }
    Ok(())
}

fn advance_page(
    mut before: Inventory,
    current: &Inventory,
    limit: usize,
) -> Result<(Inventory, Vec<Value>, usize), String> {
    let keys: std::collections::BTreeSet<_> =
        before.keys().chain(current.keys()).cloned().collect();
    let mut changes = Vec::new();
    let mut remaining = 0;
    for key in keys {
        let new = current.get(&key);
        let old = before.get(&key);
        if old == new {
            continue;
        }
        if changes.len() == limit {
            remaining += 1;
            continue;
        }
        let kind = match (old, new) {
            (None, Some(_)) => "added",
            (_, None) => "missing",
            _ => "changed",
        };
        let locator: EvidenceLocator = serde_json::from_str(&key).map_err(|_| "变化定位损坏")?;
        changes.push(json!({"kind":kind, "locator":locator, "fingerprint":new}));
        if let Some(value) = new {
            before.insert(key, value.clone());
        } else {
            before.remove(&key);
        }
    }
    Ok((before, changes, remaining))
}

fn stream_floor(c: &Connection, sql: &str, key: &str, now: i64) -> Result<Option<i64>, String> {
    c.query_row(sql, params![key, now - RETENTION_MS], |r| r.get(0))
        .map_err(|e| e.to_string())
}

fn stream_position(value: &Value, epoch: &str, high: i64, first: Option<i64>) -> Result<i64, String> {
    value[1].as_i64().filter(|seq| {
        value[0] == epoch && *seq >= first.map_or(high, |first| first - 1) && *seq <= high
    }).ok_or_else(|| "增量游标已失效或超出保留范围，请重新建立基线".into())
}

impl EvidenceReader {
    fn stream_incremental_changes(&self, args: &Value) -> Result<Value, String> {
        let limit = args["limit"].as_u64().unwrap_or(50).clamp(1, 50) as usize;
        let include_diff = args["includeDiffSummary"].as_bool().unwrap_or(true);
        let prior: Option<Value> = match args["streamCursor"].as_str() {
            Some(raw) => Some(
                serde_json::from_str(raw).map_err(|_| "streamCursor 格式无效，请重新建立基线")?,
            ),
            None => None,
        };
        let observed_at = chrono::Utc::now().timestamp_millis();
        self.in_snapshot(|c, visible| {
            let whole: Vec<String> = visible
                .iter()
                .filter(|id| self.scope.library_ids.contains(id))
                .cloned()
                .collect();
            let exclusions = path_exclusions::PathExclusions::load(c, &whole)?;
            let mut note_clocks: BTreeMap<String, (String, i64)> = BTreeMap::new();
            for lib in &whole {
                if let Ok((epoch, seq)) = c.query_row(
                    "SELECT epoch,seq FROM axis_library_change_clock WHERE library_id=?1",
                    [lib],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
                ) {
                    note_clocks.insert(lib.clone(), (epoch, seq));
                }
            }
            let mut task_clocks = BTreeMap::new();
            for lib in &whole {
                let clock = c.query_row(
                    "SELECT epoch,seq FROM axis_task_change_clock WHERE library_id=?1",
                    [lib],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
                ).optional().map_err(|e| e.to_string())?;
                if let Some(clock) = clock {
                    task_clocks.insert(lib.clone(), clock);
                }
            }
            let mut reading_clocks = BTreeMap::new();
            for src in &self.scope.reading_sources {
                let clock = c.query_row(
                    "SELECT epoch,seq FROM axis_reading_change_clock WHERE source=?1",
                    [src],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
                ).optional().map_err(|e| e.to_string())?;
                if let Some(clock) = clock {
                    reading_clocks.insert(src.clone(), clock);
                }
            }
            let profile = fs::canonicalize(&self.root).map_err(|e| e.to_string())?;
            let policy = fingerprint(&json!([profile, whole, exclusions.rules(), self.scope.reading_sources]));
            if prior.is_none() {
                let cursor = json!({
                    "v": 2, "policy": policy,
                    "notes": note_clocks.iter().map(|(k, (e, s))| (k.clone(), json!([e, s]))).collect::<serde_json::Map<String, Value>>(),
                    "tasks": task_clocks.iter().map(|(k, (e, s))| (k.clone(), json!([e, s]))).collect::<serde_json::Map<String, Value>>(),
                    "reading": reading_clocks
                })
                .to_string();
                return Ok(json!({
                    "mode": "incremental",
                    "streamCursor": cursor,
                    "baseline": true,
                    "changes": [],
                    "remaining": 0,
                    "observedAt": observed_at
                }));
            }

            let prior = prior.unwrap();
            if prior["v"] != 2 || prior["policy"] != policy {
                return Err("streamCursor 的版本或当前授权范围已变化，请重新建立基线".into());
            }
            let mut next_notes = BTreeMap::new();
            let mut next_tasks = BTreeMap::new();
            let mut next_reading = BTreeMap::new();
            let mut changes: Vec<Value> = Vec::new();
            let mut remaining: usize = 0;

            // 1. Note changes from axis_library_changes
            for (lib, (epoch, current_seq)) in &note_clocks {
                let first = stream_floor(c, "SELECT MIN(change_seq) FROM axis_library_changes
                    WHERE library_id=?1 AND observed_at>=?2", lib, observed_at)?;
                let prev_seq = stream_position(&prior["notes"][lib], epoch, *current_seq, first)?;
                if prev_seq < *current_seq {
                    let mut stmt = c
                        .prepare(
                            "SELECT a.change_seq,a.document_id,a.op,a.old_path,a.new_path,a.observed_at,a.diff_json,d.path
                             FROM axis_library_changes a
                             LEFT JOIN axis_semantic_notes d ON d.space_id=a.library_id AND d.id=a.document_id
                             WHERE a.library_id=?1 AND a.change_seq>?2
                             AND (a.op='missing' OR (d.id IS NOT NULL AND NOT EXISTS (
                               SELECT 1 FROM task_sync_craft_trash_documents t
                               WHERE t.library_id=d.space_id AND t.document_id=d.id)))
                             ORDER BY a.change_seq",
                        )
                        .map_err(|e| e.to_string())?;
                    let rows = stmt
                        .query_map(params![lib, prev_seq], |r| {
                            Ok((
                                r.get::<_, i64>(0)?,
                                r.get::<_, String>(1)?,
                                r.get::<_, String>(2)?,
                                r.get::<_, Option<String>>(3)?,
                                r.get::<_, Option<String>>(4)?,
                                r.get::<_, i64>(5)?,
                                r.get::<_, Option<String>>(6)?,
                                r.get::<_, Option<String>>(7)?,
                            ))
                        })
                        .map_err(|e| e.to_string())?;
                    let mut advanced = prev_seq;
                    let skipped_before = remaining;
                    for row in rows {
                        self.checkpoint()?;
                        let (seq, doc_id, op, old_path, new_path, obs, diff_raw, current_path) =
                            row.map_err(|e| e.to_string())?;
                        if [old_path, new_path, current_path].iter().flatten().any(|path| exclusions.excludes(lib, path)) {
                            continue;
                        }
                        if changes.len() >= limit {
                            remaining += 1;
                            continue;
                        }
                        let locator = EvidenceLocator::Note { library_id: lib.clone(), document_id: doc_id, page_id: None };
                        let mut entry = json!({
                            "kind": op,
                            "domain": "note",
                            "locator": locator,
                            "changeSeq": seq,
                            "observedAt": obs
                        });
                        if include_diff && op != "missing" {
                            if let Some(mut diff) = diff_raw.and_then(|raw| serde_json::from_str::<Value>(&raw).ok()) {
                                if let Ok(current) = self.snapshot(c, visible, &locator) {
                                    if let (EvidenceLocator::Note { document_id, .. }, Some(pages)) =
                                        (&locator, diff["pages"].as_array_mut())
                                    {
                                        pages.retain(|p| p["pageId"].as_str().is_none_or(|id|
                                            crate::content::craft_page_evidence(&current.body, document_id, id).is_some()
                                        ));
                                    }
                                    entry["diff"] = diff;
                                }
                            }
                        }
                        changes.push(entry);
                        advanced = seq;
                    }
                    next_notes.insert(lib.clone(), json!([epoch, if remaining == skipped_before { *current_seq } else { advanced }]));
                } else {
                    next_notes.insert(lib.clone(), json!([epoch, current_seq]));
                }
            }

            // 2. Task changes from axis_task_changes
            for (lib, (epoch, current_seq)) in &task_clocks {
                let first = stream_floor(c, "SELECT MIN(change_seq) FROM axis_task_changes
                    WHERE library_id=?1 AND observed_at>=?2", lib, observed_at)?;
                let prev_seq = stream_position(&prior["tasks"][lib], epoch, *current_seq, first)?;
                if prev_seq < *current_seq {
                    let mut stmt = c
                        .prepare(
                            "SELECT change_seq,source_id,op,old_status,new_status,old_due_at,new_due_at,observed_at
                             FROM axis_task_changes
                             WHERE library_id=?1 AND change_seq>?2
                             ORDER BY change_seq ASC",
                        )
                        .map_err(|e| e.to_string())?;
                    let rows = stmt
                        .query_map(params![lib, prev_seq], |r| {
                            Ok((
                                r.get::<_, i64>(0)?,
                                r.get::<_, String>(1)?,
                                r.get::<_, String>(2)?,
                                r.get::<_, Option<String>>(3)?,
                                r.get::<_, Option<String>>(4)?,
                                r.get::<_, Option<String>>(5)?,
                                r.get::<_, Option<String>>(6)?,
                                r.get::<_, i64>(7)?,
                            ))
                        })
                        .map_err(|e| e.to_string())?;
                    let mut advanced = prev_seq;
                    let skipped_before = remaining;
                    for row in rows {
                        let (seq, source_id, op, old_st, new_st, old_due, new_due, obs) =
                            row.map_err(|e| e.to_string())?;
                        if changes.len() >= limit {
                            remaining += 1;
                            continue;
                        }
                        let observed_due_changed =
                            op == "changed" && old_due.is_some() && new_due.is_some() && old_due != new_due;
                        changes.push(json!({
                            "kind": op,
                            "domain": "task",
                            "locator": EvidenceLocator::Task { library_id: lib.clone(), source_id },
                            "changeSeq": seq,
                            "oldStatus": old_st,
                            "newStatus": new_st,
                            "oldDueAt": old_due,
                            "newDueAt": new_due,
                            "observedDueChanged": observed_due_changed,
                            "observedAt": obs
                        }));
                        advanced = seq;
                    }
                    next_tasks.insert(lib.clone(), json!([epoch, if remaining == skipped_before { *current_seq } else { advanced }]));
                } else {
                    next_tasks.insert(lib.clone(), json!([epoch, current_seq]));
                }
            }

            for (src, (epoch, high)) in &reading_clocks {
                let first = stream_floor(c, "SELECT MIN(change_seq) FROM axis_reading_changes
                    WHERE source=?1 AND observed_at>=?2", src, observed_at)?;
                let since = stream_position(&prior["reading"][src], epoch, *high, first)?;
                let mut advanced = since;
                let skipped_before = remaining;
                if since < *high {
                    let mut stmt = c.prepare(
                        "SELECT change_seq,item_key,op,collected_at,observed_at
                         FROM axis_reading_changes WHERE source=?1 AND change_seq>?2
                         ORDER BY change_seq"
                    ).map_err(|e| e.to_string())?;
                    let mut rows = stmt.query(params![src, since]).map_err(|e| e.to_string())?;
                    let authorized = std::slice::from_ref(src);
                    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                        self.checkpoint()?;
                        let seq: i64 = row.get(0).map_err(|e| e.to_string())?;
                        let item_key: String = row.get(1).map_err(|e| e.to_string())?;
                        let op: String = row.get(2).map_err(|e| e.to_string())?;
                        if op != "missing" && !x_bookmarks::item_matches_reading_sources(c, &item_key, authorized)? {
                            continue;
                        }
                        if changes.len() >= limit {
                            remaining += 1;
                            continue;
                        }
                        changes.push(json!({
                            "kind":op, "domain":"reading", "readingSource":src,
                            "locator":EvidenceLocator::Reading { item_key },
                            "changeSeq":seq, "collectedAt":row.get::<_,i64>(3).map_err(|e| e.to_string())?,
                            "observedAt":row.get::<_,i64>(4).map_err(|e| e.to_string())?
                        }));
                        advanced = seq;
                    }
                }
                next_reading.insert(src.clone(), json!([epoch, if remaining == skipped_before { *high } else { advanced }]));
            }

            let next_cursor = json!({
                "v": 2, "policy": policy,
                "notes": next_notes,
                "tasks": next_tasks,
                "reading": next_reading
            })
            .to_string();
            Ok(json!({
                "mode": "incremental",
                "streamCursor": next_cursor,
                "baseline": false,
                "changes": changes,
                "remaining": remaining,
                "observedAt": observed_at
            }))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source_evidence::tests::Fixture;

    fn reader(f: &Fixture, libraries: &[&str]) -> EvidenceReader {
        EvidenceReader::new(
            &f.root,
            EvidenceScope::new(libraries.iter().map(|s| s.to_string()).collect(), vec![]).unwrap(),
        )
    }

    #[test]
    fn changes_baseline_pages_retries_scope_and_missing() {
        let f = Fixture::new();
        f.note("notes", "通知", "周六照常开馆");
        let reader = reader(&f, &["notes"]);
        let first = reader.changes(&json!({})).unwrap();
        assert_eq!(first["baseline"], true);
        assert_eq!(first["changes"], json!([]));
        f.note("notes", "通知", "周六闭馆");
        f.note("notes", "新安排", "周六还书");
        f.note("private", "隐私", "另一处安排");
        let request = json!({"checkpoint":first["checkpoint"],"limit":1});
        let page = reader.changes(&request).unwrap();
        assert_eq!(page["remaining"], 1);
        let replay = reader.changes(&request).unwrap();
        assert_eq!(replay["changes"], page["changes"]);
        assert_eq!(replay["checkpoint"], page["checkpoint"]);
        let next = reader
            .changes(&json!({"checkpoint":page["checkpoint"]}))
            .unwrap();
        assert_eq!(next["remaining"], 0);
        assert_ne!(next["changes"][0]["kind"], page["changes"][0]["kind"]);
        let repeat = reader
            .changes(&json!({"checkpoint":next["checkpoint"]}))
            .unwrap();
        assert_eq!(repeat["changes"], json!([]));
        let private = EvidenceReader::new(
            &f.root,
            EvidenceScope::new(vec!["private".into()], vec![]).unwrap(),
        );
        assert!(private.changes(&request).is_err());
        f.c()
            .execute("DELETE FROM documents WHERE id='通知'", [])
            .unwrap();
        let removed = reader
            .changes(&json!({"checkpoint":next["checkpoint"]}))
            .unwrap();
        assert_eq!(removed["changes"][0]["kind"], "missing");
        assert!(removed["changes"][0]["fingerprint"].is_null());
        f.c()
            .execute("UPDATE libraries SET enabled=0 WHERE id='notes'", [])
            .unwrap();
        assert!(reader.changes(&request).is_err());
    }

    #[test]
    fn observation_ignores_reading_activity_but_detects_edited_content_and_removal() {
        let f = Fixture::new();
        f.reading("selected", "原文");
        let reader = EvidenceReader::new(
            &f.root,
            EvidenceScope::new(vec![], vec!["selected".into()]).unwrap(),
        );
        let baseline = reader.observation_changes(&json!({})).unwrap();
        let request = json!({"checkpoint":baseline["checkpoint"]});
        f.c().execute("UPDATE collection_x_items SET read_at=42,read_version=read_version+1 WHERE item_key='selected'",[]).unwrap();
        assert_eq!(
            reader.observation_changes(&request).unwrap()["changes"],
            json!([])
        );
        f.c()
            .execute(
                "UPDATE collection_x_items SET content_hash='new' WHERE item_key='selected'",
                [],
            )
            .unwrap();
        let edited = reader.observation_changes(&request).unwrap();
        assert_eq!(edited["changes"][0]["kind"], "changed");
        f.c()
            .execute(
                "DELETE FROM collection_x_items WHERE item_key='selected'",
                [],
            )
            .unwrap();
        assert_eq!(
            reader
                .observation_changes(&json!({"checkpoint":edited["checkpoint"]}))
                .unwrap()["changes"][0]["kind"],
            "missing"
        );
    }

    #[test]
    fn changes_track_task_completion_without_repeating_sync_timestamps() {
        let f = Fixture::new();
        let reader = reader(&f, &["dida"]);
        let base = reader.changes(&json!({})).unwrap();
        f.c().execute("INSERT INTO dida_tasks(library_id,task_id,project_id,title,raw_json,last_seen_at) VALUES('dida','return','p','到图书馆还书','{}',1)",[]).unwrap();
        let added = reader
            .changes(&json!({"checkpoint":base["checkpoint"]}))
            .unwrap();
        assert_eq!(added["changes"][0]["locator"]["sourceId"], "return");
        f.c()
            .execute("UPDATE dida_tasks SET last_seen_at=2,missing_syncs=1", [])
            .unwrap();
        let request = json!({"checkpoint":added["checkpoint"]});
        assert_eq!(reader.changes(&request).unwrap()["changes"], json!([]));
        f.c().execute("INSERT INTO dida_tasks(library_id,task_id,project_id,title,raw_json,last_seen_at) VALUES('dida','journal','p','memo',?1,1)", [r#"{"kind":"NOTE"}"#]).unwrap();
        assert_eq!(reader.changes(&request).unwrap()["changes"], json!([]));
        f.c().execute("UPDATE dida_tasks SET status=2", []).unwrap();
        assert_eq!(
            reader.changes(&request).unwrap()["changes"][0]["kind"],
            "changed"
        );
    }
}
