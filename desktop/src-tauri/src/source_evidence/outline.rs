use super::*;
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use std::collections::BTreeMap;

const DEFAULT_LIMIT: usize = 24;

impl EvidenceReader {
    pub(crate) fn outline_tool() -> Value {
        json!({"name":"hub_outline","description":"浏览已授权资料的目录或标题大纲。整库授权用 libraryId，可加相对目录 pathPrefix。单篇用 note locator，返回 Markdown 标题的字符区间或 Craft 子页定位。两种模式均可按 nextCursor 翻页。用 hub_read 读取和引用原文；大纲只作导航。",
            "inputSchema":{"type":"object","required":[],"additionalProperties":false,
            "oneOf":[{"required":["libraryId"]},{"required":["locator"]}],"properties":{
                "libraryId":{"type":"string","minLength":1,"maxLength":1024},
                "pathPrefix":{"type":"string","maxLength":4096},
                "locator":identity_schemas().0["anyOf"][0],
                "limit":{"type":"integer","minimum":1,"maximum":50},
                "cursor":{"type":"string","minLength":1,"maxLength":96}
            }},"annotations":{"title":"浏览目录和标题大纲","readOnlyHint":true,"destructiveHint":false,"openWorldHint":false}})
    }

    pub(crate) fn outline(&self, args: &Value) -> Result<Value, String> {
        crate::model_runtime::validate_capability_arguments(
            args,
            &Self::outline_tool()["inputSchema"],
        )?;
        let limit = args["limit"].as_u64().map_or(DEFAULT_LIMIT, |n| n as usize);
        let limit = limit.clamp(1, MAX_RESULTS);
        let cursor = args["cursor"].as_str();
        self.in_snapshot(|c, libraries| self.outline_on(c, libraries, args, limit, cursor))
    }

    fn outline_on(
        &self,
        c: &Connection,
        libraries: &[String],
        args: &Value,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<Value, String> {
        match (args.get("locator"), args["libraryId"].as_str()) {
            (Some(raw), None) if args.get("pathPrefix").is_none() => {
                let locator: EvidenceLocator =
                    serde_json::from_value(raw.clone()).map_err(|_| "笔记定位无效")?;
                self.note_outline(c, libraries, &locator, limit, cursor)
            }
            (None, Some(id))
                if self
                    .scope
                    .whole_libraries()
                    .iter()
                    .any(|library| library == id) =>
            {
                let prefix = path_prefix(args["pathPrefix"].as_str().unwrap_or_default())?;
                if !libraries.iter().any(|library| library == id) {
                    return Err("资料库当前不可访问".into());
                }
                self.directory_outline(c, id, &prefix, limit, cursor)
            }
            (None, Some(_)) => Err("浏览目录需要整库授权".into()),
            _ => Err("请选择整库目录或单篇笔记大纲".into()),
        }
    }

    pub(crate) fn verify_outline_on(&self, c: &Connection, value: &Value) -> Result<(), String> {
        let request = if value["mode"] == "directory" {
            json!({"libraryId":value["libraryId"],"pathPrefix":value["pathPrefix"]})
        } else {
            json!({"locator":value["locator"]})
        };
        let current = self.outline_on(c, &self.visible(c)?, &request, 1, None)?;
        if current["outlineVersion"] != value["outlineVersion"] {
            return Err("大纲的资料或访问范围已经变化，请重新查询".into());
        }
        Ok(())
    }

    fn directory_outline(
        &self,
        c: &Connection,
        library: &str,
        prefix: &str,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<Value, String> {
        let exclusions = path_exclusions::PathExclusions::load(c, &[library.to_owned()])?;
        if exclusions.excludes(library, prefix) {
            return Err(NOTE_PATH_EXCLUDED.into());
        }
        let stem = if prefix.is_empty() {
            String::new()
        } else {
            format!("{prefix}/")
        };
        let provider: String = c
            .query_row(
                "SELECT provider FROM libraries WHERE id=?1",
                [library],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let craft = provider == PROVIDER_CRAFT;
        let mut folders = BTreeMap::<String, usize>::new();
        let mut craft_paths = BTreeMap::new();
        let folder_sql = if craft {
            // The cached documents.path for Craft is a display name. Follow
            // native parent IDs to represent nested folders, including empty ones.
            "WITH RECURSIVE segments(id,parent,segment) AS (
                SELECT id,COALESCE(parent_id,''),CASE WHEN name IN ('.','..') THEN replace(name,'.','%2E')
                    ELSE replace(replace(replace(replace(name,'%','%25'),'/','%2F'),char(92),'%5C'),':','%3A') END
                FROM folders WHERE space_id=?1 AND trim(name)<>'' AND id<>'trash'
             ), tree(id,path) AS (
                SELECT id,segment FROM segments WHERE parent=''
                UNION ALL
                SELECT f.id,p.path||'/'||f.segment FROM segments f JOIN tree p ON f.parent=p.id
             ) SELECT id,path FROM tree"
        } else {
            "SELECT id,path FROM folders WHERE space_id=?1"
        };
        let mut folder_query = c.prepare(folder_sql).map_err(|e| e.to_string())?;
        let mut folder_rows = folder_query.query([library]).map_err(|e| e.to_string())?;
        while let Some(row) = folder_rows.next().map_err(|e| e.to_string())? {
            self.checkpoint()?;
            let path = row
                .get::<_, String>(1)
                .map_err(|e| e.to_string())?
                .replace('\\', "/");
            if exclusions.excludes(library, &path) {
                continue;
            }
            if let Some(relative) = path
                .strip_prefix(&stem)
                .filter(|relative| !relative.is_empty())
            {
                folders
                    .entry(relative.split('/').next().unwrap().into())
                    .or_default();
            }
            if craft {
                craft_paths.insert(row.get::<_, String>(0).map_err(|e| e.to_string())?, path);
            }
        }
        // Inventory contains metadata only. Apply current trash and exclusions
        // before building derived folder names, counts or cursor fingerprints.
        let mut query = c
            .prepare(
                "SELECT d.id,d.title,d.path,d.content_hash,d.folder_id FROM documents d
             WHERE d.space_id=?1 AND (?3 OR substr(replace(d.path,char(92),'/'),1,length(?2))=?2)
             AND (d.provider<>'dida365' OR EXISTS(SELECT 1 FROM dida_tasks t
                 WHERE t.library_id=d.space_id AND t.task_id=d.id AND upper(t.kind)='NOTE'))
             AND NOT EXISTS(SELECT 1 FROM task_sync_craft_trash_documents t
                 WHERE t.library_id=d.space_id AND t.document_id=d.id)
             ORDER BY d.path,d.id",
            )
            .map_err(|e| e.to_string())?;
        let mut rows = query
            .query(params![library, stem, craft])
            .map_err(|e| e.to_string())?;
        let mut documents = Vec::new();
        let mut total = 0;
        let offset = cursor_offset(cursor)?;
        let mut digest = Sha256::new();
        digest.update(json!(["directory", library, prefix]).to_string().as_bytes());
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            self.checkpoint()?;
            let path: String = row.get(2).map_err(|e| e.to_string())?;
            if exclusions.excludes(library, &path) {
                continue;
            }
            let directory = if craft {
                match row.get::<_, Option<String>>(4).map_err(|e| e.to_string())? {
                    Some(id) if !id.is_empty() => {
                        let Some(folder) = craft_paths.get(&id) else {
                            continue;
                        };
                        folder.clone()
                    }
                    _ => String::new(),
                }
            } else {
                path.replace('\\', "/")
                    .rsplit_once('/')
                    .map_or_else(String::new, |(folder, _)| folder.into())
            };
            let child = if directory == prefix {
                None
            } else if let Some(relative) = directory.strip_prefix(&stem) {
                relative.split('/').next()
            } else {
                continue;
            };
            total += 1;
            if let Some(folder) = child {
                *folders.entry(folder.into()).or_default() += 1;
                continue;
            }
            let id: String = row.get(0).map_err(|e| e.to_string())?;
            let title: String = row.get(1).map_err(|e| e.to_string())?;
            let hash: String = row.get(3).map_err(|e| e.to_string())?;
            digest.update(json!([id, title, path, hash]).to_string().as_bytes());
            documents.push((id, title, path, hash));
        }
        let direct_count = documents.len();
        let folder_count = folders.len();
        digest.update(json!(folders).to_string().as_bytes());
        let stamp = format!("{:x}", digest.finalize());
        let next = next_cursor(cursor, offset, &stamp, limit, folder_count + direct_count)?;
        let folders: Vec<_> = folders
            .into_iter()
            .skip(offset)
            .take(limit)
            .map(|(name, count)| {
                let label = if craft {
                    name.replace("%2E", ".")
                        .replace("%3A", ":")
                        .replace("%5C", "\\")
                        .replace("%2F", "/")
                        .replace("%25", "%")
                } else {
                    name.clone()
                };
                json!({"name":label,"pathPrefix":format!("{stem}{name}"),"documentCount":count})
            })
            .collect();
        let documents: Vec<_> = documents
            .into_iter()
            .skip(offset.saturating_sub(folder_count))
            .take(limit - folders.len())
            .map(|(id, title, path, hash)| {
                json!({"title":title,"path":path,"locator":note_locator(library,&id,None),
                    "versionSummary":{"sourceHash":hash}})
            })
            .collect();
        Ok(
            json!({"mode":"directory","libraryId":library,"pathPrefix":prefix,
            "documentCount":total,"directDocumentCount":direct_count,"folders":folders,
            "documents":documents,"nextCursor":next,"outlineVersion":stamp}),
        )
    }

    fn note_outline(
        &self,
        c: &Connection,
        libraries: &[String],
        locator: &EvidenceLocator,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<Value, String> {
        let EvidenceLocator::Note {
            library_id,
            document_id,
            page_id,
        } = locator
        else {
            return Err("大纲仅支持笔记".into());
        };
        let snapshot = self.snapshot(c, libraries, locator)?;
        let mut title = snapshot.title;
        let total_chars = snapshot.body.chars().count();
        let offset = cursor_offset(cursor)?;
        let craft = snapshot.facts["provider"] == PROVIDER_CRAFT;
        let (rows, count) = if craft {
            let full = if page_id.is_some() {
                let record = document_record(c, library_id, document_id)?;
                craft_text::project(&record.body(&self.root)?).0
            } else {
                snapshot.body
            };
            let current = page_id.as_deref().unwrap_or(document_id);
            let pages = content::craft_page_nodes(&full, document_id)?;
            if let Some(page) = pages.iter().find(|page| page.id == current) {
                title = page.title.clone();
            }
            let mut rows = Vec::new();
            let mut count = 0;
            for page in pages.into_iter().filter(|page| page.parent_id == current) {
                self.checkpoint()?;
                let target = note_locator(library_id, document_id, Some(page.id));
                if self.scope.permits_note(&target) {
                    if count >= offset && rows.len() < limit {
                        rows.push(json!({"title":page.title.chars().take(500).collect::<String>(),"locator":target}));
                    }
                    count += 1;
                }
            }
            (rows, count)
        } else {
            heading_outline(&snapshot.body, offset, limit, || self.checkpoint())?
        };
        let stamp = fingerprint(&json!([
            "document",
            snapshot.version,
            locator,
            self.scope.whole_libraries(),
            self.scope.notes
        ]));
        let next = next_cursor(cursor, offset, &stamp, limit, count)?;
        let (headings, children) = if craft {
            (vec![], rows)
        } else {
            (rows, vec![])
        };
        Ok(
            json!({"mode":"document","locator":locator,"version":snapshot.version,
            "title":title,"path":snapshot.path,"totalChars":total_chars,
            "headings":headings,"children":children,"nextCursor":next,"outlineVersion":stamp}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source_evidence::tests::Fixture;

    #[test]
    fn directory_outline_requires_whole_library_and_filters_before_counting_and_paging() {
        let f = Fixture::new();
        for id in [
            "root",
            "plans/one",
            "plans/deep/two",
            "plans-old/three",
            "secret/hidden",
        ] {
            f.note("notes", id, "# 原文");
        }
        f.c()
            .execute(
                "UPDATE libraries SET metadata_json=?1 WHERE id='notes'",
                [json!({"excludedPaths":["secret"]}).to_string()],
            )
            .unwrap();
        let exact = EvidenceReader::new(
            &f.root,
            EvidenceScope::new(vec![], vec![])
                .unwrap()
                .with_notes(vec![note_locator("notes", "root", None)])
                .unwrap(),
        );
        assert!(exact.outline(&json!({"libraryId":"notes"})).is_err());
        assert!(exact
            .outline(&json!({"locator":note_locator("notes","plans/one",None)}))
            .is_err());
        let reader = f.reader(&["notes"], &[]);
        let top = reader
            .outline(&json!({"libraryId":"notes","limit":1}))
            .unwrap();
        assert_eq!(top["documentCount"], 4);
        assert_eq!(
            top["folders"],
            json!([{"name":"plans","pathPrefix":"plans","documentCount":2}])
        );
        assert!(!top.to_string().contains("secret"));
        let next = reader
            .outline(&json!({"libraryId":"notes","cursor":top["nextCursor"],"limit":2}))
            .unwrap();
        assert_eq!(next["folders"][0]["pathPrefix"], "plans-old");
        assert_eq!(next["documents"][0]["title"], "root");
        assert!(next["documents"][0]["versionSummary"]["sourceHash"].is_string());
        let inner = reader
            .outline(&json!({"libraryId":"notes","pathPrefix":"plans/"}))
            .unwrap();
        assert_eq!(inner["documentCount"], 2);
        assert_eq!(inner["documents"].as_array().unwrap().len(), 1);
        assert!(reader
            .outline(&json!({"libraryId":"notes","pathPrefix":"../secret"}))
            .is_err());
        assert!(reader
            .outline(&json!({"libraryId":"notes","locator":note_locator("notes","root",None)}))
            .is_err());
        f.note("notes", "plans-old/four", "# 新增");
        assert!(reader
            .outline(&json!({"libraryId":"notes","cursor":top["nextCursor"]}))
            .is_err());
        f.c()
            .execute("UPDATE libraries SET enabled=0 WHERE id='notes'", [])
            .unwrap();
        assert!(reader.outline(&json!({"libraryId":"notes"})).is_err());
        assert!(exact
            .outline(&json!({"locator":note_locator("notes","root",None)}))
            .is_err());
    }

    #[test]
    fn markdown_outline_uses_unicode_offsets_and_supports_exact_source_reads() {
        let f = Fixture::new();
        let body = "---\nname: test\n---\n开头🌱\n\n## 方案 **甲**\n说明\n\n```text\n# 伪标题\n```\n\n附录\n====\n";
        f.note("notes", "one", body);
        let locator = note_locator("notes", "one", None);
        let reader = EvidenceReader::new(
            &f.root,
            EvidenceScope::new(vec![], vec![])
                .unwrap()
                .with_notes(vec![locator.clone()])
                .unwrap(),
        );
        let first = reader
            .outline(&json!({"locator":locator,"limit":1}))
            .unwrap();
        let heading = &first["headings"][0];
        assert_eq!(first["totalChars"], body.chars().count());
        assert_eq!(heading["heading"], "方案 甲");
        assert_eq!(heading["level"], 2);
        let (start, end) = (
            heading["startChar"].as_u64().unwrap() as usize,
            heading["endChar"].as_u64().unwrap() as usize,
        );
        let version = serde_json::from_value(first["version"].clone()).unwrap();
        let read = reader
            .read(&locator, start, end - start, Some(&version))
            .unwrap();
        assert_eq!(read.content.trim_end(), "## 方案 **甲**");
        let last = reader
            .outline(&json!({"locator":locator,"cursor":first["nextCursor"]}))
            .unwrap();
        assert_eq!(last["headings"].as_array().unwrap().len(), 1);
        assert_eq!(last["headings"][0]["heading"], "附录");
        let c = f.c();
        reader.verify_outline_on(&c, &first).unwrap();
        c.execute(
            "UPDATE libraries SET metadata_json=?1 WHERE id='notes'",
            [json!({"excludedPaths":["one.md"]}).to_string()],
        )
        .unwrap();
        assert!(reader.verify_outline_on(&c, &first).is_err());
    }

    #[test]
    fn craft_outline_hides_trash_and_ungranted_siblings_and_descendants() {
        let f = Fixture::new();
        f.note("craft", "doc", "<page id=\"doc\" title=\"根页\">\n<page id=\"child\" title=\"子页\">\n<content>\n真实正文\n</content>\n<page id=\"grandchild\" title=\"孙页\">\n<content>\n孙页正文\n</content>\n</page>\n</page>\n<page id=\"sibling\" title=\"兄弟页\">\n<content>\n其他正文\n</content>\n</page>\n</page>");
        f.note("craft", "trash", "回收站正文");
        f.c()
            .execute_batch(
                "UPDATE documents SET provider='craft' WHERE space_id='craft';
            INSERT INTO folders(space_id,id,name,path,parent_id) VALUES
                ('craft','main','主要资料','主要资料',NULL),
                ('craft','nested','归档','归档','main'),
                ('craft','empty','空目录','空目录','main'),
                ('craft','trash','废纸篓','废纸篓',NULL);
            UPDATE documents SET folder_id='nested' WHERE id='doc' AND space_id='craft';
            UPDATE documents SET folder_id='trash' WHERE id='trash' AND space_id='craft';
            INSERT INTO task_sync_craft_trash_documents VALUES('craft','trash',1)",
            )
            .unwrap();
        let reader = f.reader(&["craft"], &[]);
        let tree = reader.outline(&json!({"libraryId":"craft"})).unwrap();
        assert_eq!(tree["documentCount"], 1);
        assert_eq!(
            tree["folders"],
            json!([{"name":"主要资料","pathPrefix":"主要资料","documentCount":1}])
        );
        let folder = reader
            .outline(&json!({"libraryId":"craft","pathPrefix":"主要资料"}))
            .unwrap();
        assert!(folder["folders"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["name"] == "空目录" && row["documentCount"] == 0));
        let nested = reader
            .outline(&json!({"libraryId":"craft","pathPrefix":"主要资料/归档"}))
            .unwrap();
        assert_eq!(nested["documents"][0]["title"], "doc");
        assert!(reader
            .outline(&json!({"locator":note_locator("craft","trash",None)}))
            .is_err());
        let root = reader
            .outline(&json!({"locator":note_locator("craft","doc",None)}))
            .unwrap();
        assert_eq!(root["children"].as_array().unwrap().len(), 2);
        let child = note_locator("craft", "doc", Some("child".into()));
        assert_eq!(root["children"][0]["locator"], json!(child));
        let exact = EvidenceReader::new(
            &f.root,
            EvidenceScope::new(vec![], vec![])
                .unwrap()
                .with_notes(vec![child.clone()])
                .unwrap(),
        );
        let allowed = exact.outline(&json!({"locator":child})).unwrap();
        assert_eq!(allowed["title"], "子页");
        assert_eq!(allowed["children"], json!([]));
        assert!(!allowed.to_string().contains("兄弟页"));
        assert!(!allowed.to_string().contains("孙页"));
    }
}

fn path_prefix(value: &str) -> Result<String, String> {
    let normalized = value.replace('\\', "/");
    let prefix = normalized.trim_end_matches('/');
    if normalized.starts_with('/')
        || normalized.contains([':', '\0'])
        || (!prefix.is_empty()
            && prefix
                .split('/')
                .any(|part| matches!(part, "" | "." | "..")))
    {
        return Err("目录必须是资料库内的相对路径".into());
    }
    Ok(prefix.to_owned())
}

fn note_locator(library: &str, document: &str, page_id: Option<String>) -> EvidenceLocator {
    EvidenceLocator::Note {
        library_id: library.into(),
        document_id: document.into(),
        page_id,
    }
}

fn cursor_offset(cursor: Option<&str>) -> Result<usize, String> {
    cursor.map_or(Ok(0), |value| {
        value
            .split_once('.')
            .and_then(|(offset, _)| offset.parse::<usize>().ok())
            .ok_or_else(|| "大纲分页游标无效，请从第一页重新查".into())
    })
}

fn next_cursor(
    cursor: Option<&str>,
    offset: usize,
    stamp: &str,
    limit: usize,
    count: usize,
) -> Result<Option<String>, String> {
    if offset > count || cursor.is_some_and(|value| value != format!("{offset}.{stamp}")) {
        return Err("大纲范围或资料版本已变化，请从第一页重新查".into());
    }
    let next = offset.saturating_add(limit);
    Ok((next < count).then(|| format!("{next}.{stamp}")))
}

fn heading_outline(
    body: &str,
    offset: usize,
    limit: usize,
    checkpoint: impl Fn() -> Result<(), String>,
) -> Result<(Vec<Value>, usize), String> {
    let mut heading = None;
    let mut rows = Vec::new();
    let (mut count, mut byte, mut chars) = (0, 0, 0);
    for (event, span) in Parser::new_ext(
        body,
        Options::ENABLE_YAML_STYLE_METADATA_BLOCKS
            | Options::ENABLE_PLUSES_DELIMITED_METADATA_BLOCKS,
    )
    .into_offset_iter()
    {
        checkpoint()?;
        match event {
            Event::Start(Tag::Heading { level, .. }) if count >= offset && rows.len() < limit => {
                chars += body[byte..span.start].chars().count();
                byte = span.start;
                heading = Some((level as u8, chars, String::new(), 500));
            }
            Event::Text(value) | Event::Code(value) => {
                if let Some((_, _, title, remaining)) = &mut heading {
                    for ch in value.chars().take(*remaining) {
                        title.push(ch);
                        *remaining -= 1;
                    }
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                if let Some((_, _, title, remaining)) = &mut heading {
                    if *remaining > 0 {
                        title.push(' ');
                        *remaining -= 1;
                    }
                }
            }
            Event::End(TagEnd::Heading(_)) => {
                count += 1;
                if let Some((level, start, title, _)) = heading.take() {
                    chars += body[byte..span.end].chars().count();
                    byte = span.end;
                    rows.push(
                        json!({"level":level,"heading":title,"startChar":start,"endChar":chars}),
                    );
                }
            }
            _ => (),
        }
    }
    Ok((rows, count))
}
