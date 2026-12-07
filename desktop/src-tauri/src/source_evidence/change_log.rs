use super::*;
use std::collections::BTreeSet;

const RETENTION_MS: i64 = 30 * 24 * 60 * 60 * 1000;
const KEEP_EVENTS: i64 = 1024;
const MAX_DIFF_CHARS: usize = 40_000;
const MAX_DIFF_BYTES: usize = 8_000;
const MAX_PAGE_BYTES: usize = 28_000;

pub(crate) fn migrate(c: &Connection) -> Result<(), String> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS axis_library_change_clock(
            library_id TEXT PRIMARY KEY,
            seq INTEGER NOT NULL,
            epoch TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
         );
         CREATE TABLE IF NOT EXISTS axis_library_changes(
            library_id TEXT NOT NULL, change_seq INTEGER NOT NULL,
            document_id TEXT NOT NULL, op TEXT NOT NULL,
            old_version TEXT, new_version TEXT, old_path TEXT, new_path TEXT,
            observed_at INTEGER NOT NULL, diff_json TEXT,
            PRIMARY KEY(library_id,change_seq)
         ) WITHOUT ROWID;
         CREATE INDEX IF NOT EXISTS axis_library_changes_document
            ON axis_library_changes(library_id,document_id,change_seq);
         INSERT OR IGNORE INTO axis_library_change_clock(library_id,seq)
            SELECT id,0 FROM libraries;
         CREATE TRIGGER IF NOT EXISTS axis_changes_library_insert AFTER INSERT ON libraries BEGIN
            INSERT OR IGNORE INTO axis_library_change_clock(library_id,seq) VALUES(new.id,0);
         END;
         CREATE TRIGGER IF NOT EXISTS axis_changes_library_update AFTER UPDATE ON libraries
         WHEN old.enabled<>new.enabled OR old.location IS NOT new.location OR old.provider<>new.provider
         BEGIN
            DELETE FROM axis_library_changes WHERE library_id=old.id;
            UPDATE axis_library_change_clock SET epoch=lower(hex(randomblob(16))) WHERE library_id=old.id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_changes_library_delete AFTER DELETE ON libraries BEGIN
            DELETE FROM axis_library_changes WHERE library_id=old.id;
            UPDATE axis_library_change_clock SET epoch=lower(hex(randomblob(16))) WHERE library_id=old.id;
         END;",
    ).map_err(|e| e.to_string())?;
    for (op, event, row, changes, fields) in [
        ("added", "INSERT", "new", "", "NULL,new.content_hash,NULL,new.path"),
        ("changed", "UPDATE OF content_hash,title,path,provider", "new",
         "AND (new.content_hash<>old.content_hash OR new.title<>old.title OR new.path<>old.path OR new.provider<>old.provider)",
         "old.content_hash,new.content_hash,old.path,new.path"),
        ("body_changed", "UPDATE OF markdown", "new",
         "AND new.markdown<>old.markdown AND new.content_hash=old.content_hash
          AND new.title=old.title AND new.path=old.path AND new.provider=old.provider",
         "old.content_hash,new.content_hash,old.path,new.path"),
        ("missing", "DELETE", "old", "", "old.content_hash,NULL,old.path,NULL"),
    ] {
        let verb = if op == "body_changed" { "changed" } else { op };
        c.execute_batch(&format!(
            "CREATE TRIGGER IF NOT EXISTS axis_changes_document_{op} AFTER {event} ON documents
             WHEN ({row}.provider<>'dida365' OR EXISTS(
                SELECT 1 FROM dida_tasks WHERE library_id={row}.space_id AND task_id={row}.id AND upper(kind)='NOTE'
             )) AND EXISTS(
                SELECT 1 FROM libraries WHERE id={row}.space_id AND enabled=1
             ) {changes} BEGIN
                INSERT INTO axis_library_change_clock(library_id,seq) VALUES({row}.space_id,1)
                   ON CONFLICT(library_id) DO UPDATE SET seq=seq+1;
                INSERT INTO axis_library_changes(library_id,change_seq,document_id,op,
                                                old_version,new_version,old_path,new_path,observed_at)
                   SELECT library_id,seq,{row}.id,'{verb}',{fields},
                          CAST(unixepoch('subsec')*1000 AS INTEGER)
                   FROM axis_library_change_clock WHERE library_id={row}.space_id;
                DELETE FROM axis_library_changes WHERE library_id={row}.space_id AND (
                   change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_library_change_clock WHERE library_id={row}.space_id)
                   OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
             END;"
        )).map_err(|e| e.to_string())?;
    }
    c.execute_batch(&format!(
        "CREATE TRIGGER IF NOT EXISTS axis_changes_dida_note_added AFTER INSERT ON dida_tasks
         WHEN upper(new.kind)='NOTE'
           AND EXISTS(SELECT 1 FROM libraries WHERE id=new.library_id AND enabled=1)
           AND EXISTS(SELECT 1 FROM documents WHERE space_id=new.library_id AND id=new.task_id)
         BEGIN
            INSERT INTO axis_library_change_clock(library_id,seq) VALUES(new.library_id,1)
                ON CONFLICT(library_id) DO UPDATE SET seq=seq+1;
            INSERT INTO axis_library_changes(library_id,change_seq,document_id,op,new_version,new_path,observed_at)
                SELECT s.library_id,s.seq,d.id,'added',d.content_hash,d.path,CAST(unixepoch('subsec')*1000 AS INTEGER)
                FROM axis_library_change_clock s JOIN documents d ON d.space_id=s.library_id
                WHERE s.library_id=new.library_id AND d.id=new.task_id;
            DELETE FROM axis_library_changes WHERE library_id=new.library_id AND (
                change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_library_change_clock WHERE library_id=new.library_id)
                OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
         END;"
    )).map_err(|e| e.to_string())?;
    c.execute_batch(&format!(
        "CREATE TABLE IF NOT EXISTS axis_task_change_clock(
            library_id TEXT PRIMARY KEY,
            seq INTEGER NOT NULL,
            epoch TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
         );
         CREATE TABLE IF NOT EXISTS axis_task_changes(
            library_id TEXT NOT NULL, change_seq INTEGER NOT NULL,
            source_id TEXT NOT NULL, op TEXT NOT NULL,
            old_status TEXT, new_status TEXT,
            old_due_at TEXT, new_due_at TEXT,
            observed_at INTEGER NOT NULL,
            PRIMARY KEY(library_id,change_seq)
         ) WITHOUT ROWID;
         INSERT OR IGNORE INTO axis_task_change_clock(library_id,seq)
            SELECT id,0 FROM libraries;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_library_insert AFTER INSERT ON libraries BEGIN
            INSERT OR IGNORE INTO axis_task_change_clock(library_id,seq) VALUES(new.id,0);
         END;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_library_update AFTER UPDATE ON libraries
         WHEN old.enabled<>new.enabled OR old.location IS NOT new.location OR old.provider<>new.provider
         BEGIN
            DELETE FROM axis_task_changes WHERE library_id=old.id;
            UPDATE axis_task_change_clock SET epoch=lower(hex(randomblob(16))) WHERE library_id=old.id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_library_delete AFTER DELETE ON libraries BEGIN
            DELETE FROM axis_task_changes WHERE library_id=old.id;
            UPDATE axis_task_change_clock SET epoch=lower(hex(randomblob(16))) WHERE library_id=old.id;
         END;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_dida_insert AFTER INSERT ON dida_tasks
         WHEN upper(COALESCE(new.kind,'TEXT'))<>'NOTE'
           AND EXISTS(SELECT 1 FROM libraries WHERE id=new.library_id AND enabled=1)
         BEGIN
            INSERT INTO axis_task_change_clock(library_id,seq) VALUES(new.library_id,1)
                ON CONFLICT(library_id) DO UPDATE SET seq=seq+1;
            INSERT INTO axis_task_changes(library_id,change_seq,source_id,op,new_status,new_due_at,observed_at)
                SELECT library_id,seq,new.task_id,'added',CAST(new.status AS TEXT),new.due_at,CAST(unixepoch('subsec')*1000 AS INTEGER)
                FROM axis_task_change_clock WHERE library_id=new.library_id;
            DELETE FROM axis_task_changes WHERE library_id=new.library_id AND (
                change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_task_change_clock WHERE library_id=new.library_id)
                OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
         END;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_dida_update AFTER UPDATE ON dida_tasks
         WHEN upper(COALESCE(new.kind,'TEXT'))<>'NOTE'
           AND (old.status<>new.status OR old.due_at IS NOT new.due_at OR old.title<>new.title OR old.evidence_revision<>new.evidence_revision)
           AND EXISTS(SELECT 1 FROM libraries WHERE id=new.library_id AND enabled=1)
         BEGIN
            INSERT INTO axis_task_change_clock(library_id,seq) VALUES(new.library_id,1)
                ON CONFLICT(library_id) DO UPDATE SET seq=seq+1;
            INSERT INTO axis_task_changes(library_id,change_seq,source_id,op,old_status,new_status,old_due_at,new_due_at,observed_at)
                SELECT library_id,seq,new.task_id,'changed',CAST(old.status AS TEXT),CAST(new.status AS TEXT),old.due_at,new.due_at,CAST(unixepoch('subsec')*1000 AS INTEGER)
                FROM axis_task_change_clock WHERE library_id=new.library_id;
            DELETE FROM axis_task_changes WHERE library_id=new.library_id AND (
                change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_task_change_clock WHERE library_id=new.library_id)
                OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
         END;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_dida_delete AFTER DELETE ON dida_tasks
         WHEN upper(COALESCE(old.kind,'TEXT'))<>'NOTE'
           AND EXISTS(SELECT 1 FROM libraries WHERE id=old.library_id AND enabled=1)
         BEGIN
            INSERT INTO axis_task_change_clock(library_id,seq) VALUES(old.library_id,1)
                ON CONFLICT(library_id) DO UPDATE SET seq=seq+1;
            INSERT INTO axis_task_changes(library_id,change_seq,source_id,op,old_status,old_due_at,observed_at)
                SELECT library_id,seq,old.task_id,'missing',CAST(old.status AS TEXT),old.due_at,CAST(unixepoch('subsec')*1000 AS INTEGER)
                FROM axis_task_change_clock WHERE library_id=old.library_id;
            DELETE FROM axis_task_changes WHERE library_id=old.library_id AND (
                change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_task_change_clock WHERE library_id=old.library_id)
                OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
         END;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_craft_insert AFTER INSERT ON craft_task_blocks
         WHEN EXISTS(SELECT 1 FROM libraries WHERE id=new.space_id AND enabled=1)
         BEGIN
            INSERT INTO axis_task_change_clock(library_id,seq) VALUES(new.space_id,1)
                ON CONFLICT(library_id) DO UPDATE SET seq=seq+1;
            INSERT INTO axis_task_changes(library_id,change_seq,source_id,op,new_status,new_due_at,observed_at)
                SELECT library_id,seq,new.block_id,'added',CASE WHEN new.completed<>0 THEN 'completed' ELSE 'open' END,new.deadline_date,CAST(unixepoch('subsec')*1000 AS INTEGER)
                FROM axis_task_change_clock WHERE library_id=new.space_id;
            DELETE FROM axis_task_changes WHERE library_id=new.space_id AND (
                change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_task_change_clock WHERE library_id=new.space_id)
                OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
         END;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_craft_update AFTER UPDATE ON craft_task_blocks
         WHEN (old.completed<>new.completed OR old.deadline_date IS NOT new.deadline_date OR old.title<>new.title OR old.evidence_revision<>new.evidence_revision)
           AND EXISTS(SELECT 1 FROM libraries WHERE id=new.space_id AND enabled=1)
         BEGIN
            INSERT INTO axis_task_change_clock(library_id,seq) VALUES(new.space_id,1)
                ON CONFLICT(library_id) DO UPDATE SET seq=seq+1;
            INSERT INTO axis_task_changes(library_id,change_seq,source_id,op,old_status,new_status,old_due_at,new_due_at,observed_at)
                SELECT library_id,seq,new.block_id,'changed',CASE WHEN old.completed<>0 THEN 'completed' ELSE 'open' END,CASE WHEN new.completed<>0 THEN 'completed' ELSE 'open' END,old.deadline_date,new.deadline_date,CAST(unixepoch('subsec')*1000 AS INTEGER)
                FROM axis_task_change_clock WHERE library_id=new.space_id;
            DELETE FROM axis_task_changes WHERE library_id=new.space_id AND (
                change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_task_change_clock WHERE library_id=new.space_id)
                OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
         END;
         CREATE TRIGGER IF NOT EXISTS axis_task_changes_craft_delete AFTER DELETE ON craft_task_blocks
         WHEN EXISTS(SELECT 1 FROM libraries WHERE id=old.space_id AND enabled=1)
         BEGIN
            INSERT INTO axis_task_change_clock(library_id,seq) VALUES(old.space_id,1)
                ON CONFLICT(library_id) DO UPDATE SET seq=seq+1;
            INSERT INTO axis_task_changes(library_id,change_seq,source_id,op,old_status,old_due_at,observed_at)
                SELECT library_id,seq,old.block_id,'missing',CASE WHEN old.completed<>0 THEN 'completed' ELSE 'open' END,old.deadline_date,CAST(unixepoch('subsec')*1000 AS INTEGER)
                FROM axis_task_change_clock WHERE library_id=old.space_id;
            DELETE FROM axis_task_changes WHERE library_id=old.space_id AND (
                change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_task_change_clock WHERE library_id=old.space_id)
                OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
         END;"
    )).map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn install_reading_stream(c: &Connection) -> Result<(), String> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS axis_reading_change_clock(
            source TEXT PRIMARY KEY, seq INTEGER NOT NULL,
            epoch TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
         );
         CREATE TABLE IF NOT EXISTS axis_reading_changes(
            source TEXT NOT NULL, change_seq INTEGER NOT NULL, item_key TEXT NOT NULL,
            op TEXT NOT NULL, collected_at INTEGER NOT NULL, observed_at INTEGER NOT NULL,
            PRIMARY KEY(source,change_seq)
         ) WITHOUT ROWID;
         INSERT OR IGNORE INTO axis_reading_change_clock(source,seq)
         VALUES('bookmarks',0),('likes',0),('telegram',0),('dida',0),('local',0);",
    ).map_err(|e| e.to_string())?;

    let source = |row: &str| format!(
        "COALESCE(NULLIF(json_extract(CASE WHEN json_valid({row}.post_json) THEN {row}.post_json ELSE '{{}}' END,'$.source'),''),'bookmarks')"
    );
    let new_source = source("new");
    let old_source = source("old");
    for (name, event, row, source, condition, op) in [
        ("insert", "INSERT", "new", &new_source, String::new(), "'added'"),
        ("delete", "DELETE", "old", &old_source, String::new(), "'missing'"),
        ("update", "UPDATE OF post_json,collected_at,read_at,read_version", "new", &new_source,
         "AND (old.post_json IS NOT new.post_json OR old.collected_at IS NOT new.collected_at OR old.read_at IS NOT new.read_at OR old.read_version IS NOT new.read_version)".into(),
         "'changed'"),
        ("moved", "UPDATE OF post_json", "old", &old_source, format!("AND {old_source}<>{new_source}"), "'missing'"),
    ] {
        c.execute_batch(&format!(
            "CREATE TRIGGER IF NOT EXISTS axis_reading_stream_{name} AFTER {event} ON collection_x_items
             WHEN {source} IN ('bookmarks','likes','telegram','dida','local') {condition}
             BEGIN
                UPDATE axis_reading_change_clock SET seq=seq+1 WHERE source={source};
                INSERT INTO axis_reading_changes(source,change_seq,item_key,op,collected_at,observed_at)
                    SELECT source,seq,{row}.item_key,{op},{row}.collected_at,CAST(unixepoch('subsec')*1000 AS INTEGER)
                    FROM axis_reading_change_clock WHERE source={source};
                DELETE FROM axis_reading_changes WHERE source={source} AND (
                    change_seq <= (SELECT seq-{KEEP_EVENTS} FROM axis_reading_change_clock WHERE source={source})
                    OR observed_at < CAST(unixepoch('subsec')*1000 AS INTEGER)-{RETENTION_MS});
             END;"
        )).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(crate) struct PendingDiff {
    after_seq: i64,
    diff: Value,
}

impl PendingDiff {
    pub(crate) fn capture(
        c: &Connection,
        blobs: Option<&BlobStore>,
        library: &str,
        document: &str,
        new_markdown: &str,
    ) -> Result<Option<Self>, String> {
        let old = c
            .query_row(
                "SELECT d.provider,d.markdown,d.blob_hash,COALESCE(s.seq,0)
             FROM axis_semantic_notes d JOIN libraries l ON l.id=d.space_id AND l.enabled=1
             LEFT JOIN axis_library_change_clock s ON s.library_id=d.space_id
             WHERE d.space_id=?1 AND d.id=?2 AND d.markdown<>?3",
                params![library, document, new_markdown],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, i64>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((provider, mut old, old_blob, after_seq)) = old else {
            return Ok(None);
        };
        if let Some(hash) = old_blob.filter(|_| old.is_empty()) {
            let body = blobs
                .and_then(|store| store.read(&hash).ok())
                .filter(|bytes| format!("{:x}", Sha256::digest(bytes)) == hash)
                .and_then(|bytes| String::from_utf8(bytes).ok());
            let Some(body) = body else { return Ok(None) };
            old = body;
        }
        Ok(Some(Self {
            after_seq,
            diff: page_diff(&provider, document, &old, new_markdown),
        }))
    }

    pub(crate) fn save(self, c: &Connection, library: &str, document: &str) -> Result<(), String> {
        c.execute(
            "UPDATE axis_library_changes SET diff_json=?4 WHERE library_id=?1
             AND document_id=?2 AND change_seq>?3 AND op='changed'",
            params![library, document, self.after_seq, self.diff.to_string()],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }
}

fn page_diff(provider: &str, document: &str, before: &str, after: &str) -> Value {
    // Avoid interpreting partial Craft markup as complete page boundaries.
    if before.chars().take(MAX_DIFF_CHARS + 1).count() > MAX_DIFF_CHARS
        || after.chars().take(MAX_DIFF_CHARS + 1).count() > MAX_DIFF_CHARS
    {
        return json!({"pages":[],"truncated":true});
    }
    let mut pages = Vec::new();
    let mut truncated = false;
    if provider == PROVIDER_CRAFT {
        let (before, _) = craft_text::project(before);
        let (after, _) = craft_text::project(after);
        let mut ids = BTreeSet::from([document.to_owned()]);
        for body in [&before, &after] {
            let Ok(nodes) = content::craft_page_nodes(body, document) else {
                return json!({"pages":[],"truncated":true});
            };
            ids.extend(nodes.into_iter().map(|node| node.id));
        }
        for id in ids {
            let old = content::craft_page_evidence(&before, document, &id);
            let new = content::craft_page_evidence(&after, document, &id);
            if old == new {
                continue;
            }
            if pages.len() == 12 {
                truncated = true;
                break;
            }
            pages.push(paragraph_diff(Some(&id), old.as_deref(), new.as_deref()));
        }
    } else {
        let projected = |body: &str| {
            if provider == PROVIDER_FEISHU {
                craft_text::project_feishu(body).0
            } else {
                body.into()
            }
        };
        pages.push(paragraph_diff(
            None,
            Some(&projected(before)),
            Some(&projected(after)),
        ));
    }
    let mut bytes = 0;
    pages.retain(|page| {
        bytes += page.to_string().len();
        if bytes > MAX_DIFF_BYTES {
            truncated = true;
            false
        } else {
            true
        }
    });
    json!({"pages":pages,"truncated":truncated})
}

fn paragraph_diff(page: Option<&str>, old: Option<&str>, new: Option<&str>) -> Value {
    let old_lines = paragraphs(old.unwrap_or_default());
    let new_lines = paragraphs(new.unwrap_or_default());
    let mut prefix = 0;
    while prefix < old_lines.len().min(new_lines.len())
        && old_lines[prefix].1 == new_lines[prefix].1
    {
        prefix += 1;
    }
    let mut end = (old_lines.len(), new_lines.len());
    while end.0 > prefix && end.1 > prefix && old_lines[end.0 - 1].1 == new_lines[end.1 - 1].1 {
        end = (end.0 - 1, end.1 - 1);
    }
    let a = &old_lines[prefix..end.0];
    let b = &new_lines[prefix..end.1];
    let mut truncated = a.len() > 192 || b.len() > 192;
    let a = &a[..a.len().min(192)];
    let b = &b[..b.len().min(192)];
    let mut lcs = vec![vec![0u16; b.len() + 1]; a.len() + 1];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            lcs[i][j] = if a[i].1 == b[j].1 {
                1 + lcs[i + 1][j + 1]
            } else {
                lcs[i + 1][j].max(lcs[i][j + 1])
            };
        }
    }
    let mut edits = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < a.len() || j < b.len() {
        if i < a.len() && j < b.len() && a[i].1 == b[j].1 {
            i += 1;
            j += 1;
            continue;
        }
        if edits.len() == 8 {
            truncated = true;
            break;
        }
        let (side, (start, text)) = if j == b.len() || i < a.len() && lcs[i + 1][j] >= lcs[i][j + 1]
        {
            i += 1;
            ("before", a[i - 1])
        } else {
            j += 1;
            ("after", b[j - 1])
        };
        let len = text.chars().count();
        truncated |= len > 180;
        edits.push(json!({"side":side,"startChar":start,"endChar":start+len,
                         "text":text.chars().take(180).collect::<String>()}));
    }
    json!({"pageId":page,"edits":edits,"truncated":truncated})
}

fn paragraphs(body: &str) -> Vec<(usize, &str)> {
    let mut position = 0;
    body.split_inclusive('\n')
        .filter_map(|line| {
            let offset = position;
            position += line.chars().count();
            let text = line.trim_end_matches(['\r', '\n']);
            (!text.trim().is_empty()).then_some((offset, text))
        })
        .collect()
}

impl EvidenceReader {
    pub(super) fn incremental_changes(&self, args: &Value) -> Result<Value, String> {
        let library = args["libraryId"].as_str().ok_or("库游标需要 libraryId")?;
        if !self.scope.library_ids.iter().any(|id| id == library) {
            return Err("这座资料库不在当前授权内".into());
        }
        let limit = args["limit"].as_u64().unwrap_or(12) as usize;
        let (response, versions) = self.in_snapshot(|c, libraries| {
            if !libraries.iter().any(|id| id == library) {
                return Err("这座资料库当前不可读".into());
            }
            let exclusions = path_exclusions::PathExclusions::load(c, &[library.to_owned()])?;
            let location: Option<String> = c.query_row("SELECT location FROM libraries WHERE id=?1",
                [library], |r| r.get(0)).map_err(|e| e.to_string())?;
            let clock: Option<(String,i64)> = c.query_row(
                "SELECT epoch,seq FROM axis_library_change_clock WHERE library_id=?1",
                [library], |r| Ok((r.get(0)?,r.get(1)?)),
            ).optional().map_err(|e| e.to_string())?;
            let (epoch, high) = clock.ok_or("库游标尚未初始化")?;
            let profile = fs::canonicalize(&self.root).map_err(|e| e.to_string())?;
            let policy = fingerprint(&json!([crate::display_local_path(&profile), library, location, exclusions.rules()]));
            let cursor = |seq: i64| format!("{epoch}.{policy}.{seq}");
            let token = args["libraryCursor"].as_str();
            let Some(token) = token else {
                return Ok((json!({"libraryId":library,"libraryCursor":cursor(high),"baseline":true,
                    "changes":[],"remaining":0,"coverage":"authorizedLocalCache","bodyRead":false}), vec![]));
            };
            let mut parts = token.split('.');
            let epoch_matches = parts.next() == Some(epoch.as_str());
            let policy_matches = parts.next() == Some(&policy);
            let since = parts.next().and_then(|v| v.parse::<i64>().ok()).filter(|seq| *seq>=0 && *seq<=high)
                .ok_or("库游标失效，请重新建立基线")?;
            if !epoch_matches || !policy_matches || parts.next().is_some() {
                return Err("库游标失效，请重新建立基线".into());
            }
            let oldest_time = chrono::Utc::now().timestamp_millis() - RETENTION_MS;
            let first: Option<i64> = c.query_row(
                "SELECT min(change_seq) FROM axis_library_changes WHERE library_id=?1 AND observed_at>=?2",
                params![library,oldest_time], |r| r.get(0),
            ).map_err(|e| e.to_string())?;
            if since < first.unwrap_or(high+1)-1 {
                return Err("库游标超出保留范围，请重新建立基线".into());
            }
            let mut q = c.prepare(
                "SELECT a.change_seq,a.document_id,a.op,a.old_version,a.new_version,a.old_path,a.new_path,
                        a.observed_at,a.diff_json,d.path
                 FROM axis_library_changes a LEFT JOIN axis_semantic_notes d ON d.space_id=a.library_id AND d.id=a.document_id
                 WHERE a.library_id=?1 AND a.change_seq>?2 AND a.observed_at>=?3
                 AND (a.op='missing' OR (d.id IS NOT NULL AND NOT EXISTS(
                     SELECT 1 FROM task_sync_craft_trash_documents t
                     WHERE t.library_id=d.space_id AND t.document_id=d.id
                 )))
                 ORDER BY change_seq"
            ).map_err(|e| e.to_string())?;
            let mut rows = q.query(params![library,since,oldest_time]).map_err(|e| e.to_string())?;
            let mut changes = Vec::new();
            let mut versions = Vec::new();
            let mut snapshots = std::collections::HashMap::<String, Option<Snapshot>>::new();
            let mut next = since;
            let mut remaining = 0;
            let mut body_read = false;
            let mut page_bytes = 0;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                self.checkpoint()?;
                let get = |i| row.get::<_, Option<String>>(i).map_err(|e| e.to_string());
                let seq: i64 = row.get(0).map_err(|e| e.to_string())?;
                let document_id = get(1)?.unwrap_or_default();
                let op = get(2)?.unwrap_or_default();
                let paths = [get(5)?,get(6)?,get(9)?];
                if paths.iter().flatten().any(|path| exclusions.excludes(library,path)) { continue; }
                if changes.len() >= limit || remaining > 0 { remaining += 1; continue; }
                let locator = EvidenceLocator::Note { library_id:library.into(),document_id:document_id.clone(),page_id:None };
                let current = if op == "missing" { None } else {
                    snapshots.entry(document_id.clone())
                        .or_insert_with(|| self.snapshot(c,libraries,&locator).ok()).as_ref()
                };
                if op != "missing" && current.is_none() { continue; }
                let mut diff = get(8)?.and_then(|raw| serde_json::from_str::<Value>(&raw).ok());
                if let (Some(current), Some(diff)) = (current, &mut diff) {
                    if let Some(pages) = diff["pages"].as_array_mut() {
                        pages.retain(|page| page["pageId"].as_str().is_none_or(|id|
                            content::craft_page_evidence(&current.body, &document_id, id).is_some()
                        ));
                    }
                }
                let observed_at: i64 = row.get(7).map_err(|e| e.to_string())?;
                let event = json!({"changeSeq":seq,"locator":locator,"op":op,
                    "oldVersion":get(3)?,"newVersion":get(4)?,"observedAt":observed_at,
                    "oldVersionUnavailable":op=="changed" && diff.is_none(),"diff":diff});
                let bytes = event.to_string().len()+1;
                if page_bytes + bytes > MAX_PAGE_BYTES && !changes.is_empty() {
                    remaining += 1;
                    continue;
                }
                if let Some(current) = current {
                    versions.push((locator.clone(),current.version.clone()));
                }
                body_read |= event["diff"]["pages"].as_array().is_some_and(|pages| pages.iter()
                    .any(|page| page["edits"].as_array().is_some_and(|edits| !edits.is_empty())));
                changes.push(event);
                page_bytes += bytes;
                next = seq;
            }
            if remaining == 0 { next = high; }
            Ok((json!({"libraryId":library,"libraryCursor":cursor(next),"baseline":false,
                "changes":changes,"remaining":remaining,"coverage":"authorizedLocalCache","bodyRead":body_read,
                "sourceFreshness":"notVerifiedWithRemote"}), versions))
        })?;
        if !versions.is_empty() {
            self.verify_bundle(&[], &versions)?;
        }
        Ok(response)
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::Fixture;
    use super::*;

    #[test]
    fn cursor_diff_is_scoped_versioned_and_ignores_repeat_sync() {
        let f = Fixture::new();
        f.note("notes", "item", "前段不变\n\n旧的例外\n\n后段不变");
        let reader = f.reader(&["notes"], &[]);
        let baseline = reader
            .changes(&json!({"libraryId":"notes","mode":"incremental"}))
            .unwrap();
        let cursor = baseline["libraryCursor"].clone();
        f.note("notes", "item", "前段不变\n\n已取消例外\n\n后段不变");
        f.note("notes", "item", "前段不变\n\n已取消例外\n\n后段不变");
        f.note("private", "secret", "other library");
        let args = json!({"libraryId":"notes","libraryCursor":cursor,"limit":1});
        let first = reader.changes(&args).unwrap();
        assert_eq!(first["changes"].as_array().unwrap().len(), 1);
        assert_eq!(first["changes"][0]["op"], "changed");
        assert_eq!(first["changes"][0]["oldVersionUnavailable"], false);
        assert_eq!(
            first["changes"][0]["diff"]["pages"][0]["edits"],
            json!([
                {"side":"before","startChar":6,"endChar":10,"text":"旧的例外"},
                {"side":"after","startChar":6,"endChar":11,"text":"已取消例外"},
            ])
        );
        assert_eq!(first["remaining"], 0);
        assert_eq!(reader.changes(&args).unwrap(), first);
        let exact = EvidenceReader::new(
            &f.root,
            EvidenceScope::new(vec![], vec![])
                .unwrap()
                .with_notes(vec![EvidenceLocator::Note {
                    library_id: "notes".into(),
                    document_id: "item".into(),
                    page_id: None,
                }])
                .unwrap(),
        );
        assert!(exact.changes(&args).is_err());
        f.c()
            .execute(
                "UPDATE libraries SET metadata_json=?1 WHERE id='notes'",
                [json!({"excludedPaths":["item.md"]}).to_string()],
            )
            .unwrap();
        assert!(reader.changes(&args).is_err());
        let reset = reader
            .changes(&json!({"libraryId":"notes","mode":"incremental"}))
            .unwrap();
        f.note("notes", "item", "另一段隐藏内容");
        let excluded = reader
            .changes(&json!({"libraryId":"notes","libraryCursor":reset["libraryCursor"]}))
            .unwrap();
        assert_eq!(excluded["changes"], json!([]));
        f.c()
            .execute("UPDATE libraries SET enabled=0 WHERE id='notes'", [])
            .unwrap();
        assert!(reader.changes(&args).is_err());
        assert_eq!(
            f.c()
                .query_row(
                    "SELECT count(*) FROM axis_library_changes WHERE library_id='notes'",
                    [],
                    |r| r.get::<_, i64>(0)
                )
                .unwrap(),
            0
        );
    }

    #[test]
    fn deleted_document_and_unavailable_old_version_expose_no_historical_body() {
        let f = Fixture::new();
        f.note("notes", "note", "旧正文");
        let reader = f.reader(&["notes"], &[]);
        let baseline = reader
            .changes(&json!({"libraryId":"notes","mode":"incremental"}))
            .unwrap();
        let args = json!({"libraryId":"notes","libraryCursor":baseline["libraryCursor"]});
        f.c()
            .execute(
                "UPDATE documents SET markdown='新正文',content_hash='new' WHERE id='note'",
                [],
            )
            .unwrap();
        let captured = reader.changes(&args).unwrap();
        assert_eq!(captured["changes"][0]["oldVersionUnavailable"], true);
        assert_eq!(captured["changes"][0]["diff"], Value::Null);
        f.note("notes", "note", "再次更新");
        f.c()
            .execute("DELETE FROM documents WHERE id='note'", [])
            .unwrap();
        let deleted = reader.changes(&args).unwrap();
        assert_eq!(deleted["changes"].as_array().unwrap().len(), 1);
        assert_eq!(deleted["changes"][0]["op"], "missing");
        assert!(!deleted.to_string().contains("新正文"));
    }

    #[test]
    fn craft_page_diff_keeps_unchanged_siblings_out() {
        let before = "<content>\n  根说明\n  <page id=\"one\" title=\"一\">\n    旧数据\n  </page>\n  <page id=\"two\" title=\"二\">\n    其他材料\n  </page>\n</content>";
        let diff = page_diff(
            PROVIDER_CRAFT,
            "root",
            before,
            &before.replace("旧数据", "新数据"),
        );
        assert_eq!(diff["pages"].as_array().unwrap().len(), 1);
        assert_eq!(diff["pages"][0]["pageId"], "one");
        assert!(!diff.to_string().contains("其他材料"));
    }

    #[test]
    fn library_cursor_pages_forward_and_rejects_expired_history() {
        let f = Fixture::new();
        let reader = f.reader(&["notes"], &[]);
        let first = reader
            .changes(&json!({"libraryId":"notes","mode":"incremental"}))
            .unwrap();
        f.note("notes", "first", "first");
        f.note("notes", "second", "second");
        let args = json!({"libraryId":"notes","libraryCursor":first["libraryCursor"],"limit":1});
        let next = reader.changes(&args).unwrap();
        assert_eq!(next["remaining"], 1);
        assert_eq!(next["changes"][0]["locator"]["documentId"], "first");
        let last = reader
            .changes(&json!({"libraryId":"notes","libraryCursor":next["libraryCursor"],"limit":1}))
            .unwrap();
        assert_eq!(last["remaining"], 0);
        assert_eq!(last["changes"][0]["locator"]["documentId"], "second");
        f.c().execute("UPDATE axis_library_changes SET observed_at=0 WHERE library_id='notes' AND change_seq=1",[]).unwrap();
        assert!(reader.changes(&args).is_err());
    }
}
