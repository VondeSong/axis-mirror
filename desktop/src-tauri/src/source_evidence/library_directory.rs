use super::*;

pub(crate) const DESCRIPTION: &str = "按需查看当前范围内的资料库名称、来源、可搜索的资料类型和少量真实目录名，帮助决定去哪儿查。也可直接用 hub_search 跨库搜索，再按 libraryId 缩小范围。目录只提供定位线索。";

pub(crate) fn connected_directory(root: &Path) -> Result<Value, String> {
    let mut scope = EvidenceScope::new(vec![], vec![])?
        .with_reading_sources(crate::hub_capabilities::mcp_authorized_reading_sources(root))?;
    // These IDs come from the local library registry. Listing the connected
    // libraries is pageless, including when the registry exceeds a Work grant.
    scope.library_ids = crate::hub_mcp::connected_library_ids(root)?;
    EvidenceReader::new(root, scope).library_directory(true)
}

/// Resolve once for a new user-initiated investigation. The Work persists these
/// identities, so enabling another library cannot expand an existing grant.
pub(crate) fn workspace_ids(root: &Path, c: &Connection) -> Result<Vec<String>, String> {
    let visible = visible_library_ids(&root.join("craft-search.sqlite3"), c)?;
    let mut stmt = c
        .prepare(
            "SELECT id FROM libraries WHERE id IN (SELECT value FROM json_each(?1))
         AND provider IN ('craft','obsidian','feishu','dida365') ORDER BY id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([json!(visible).to_string()], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// The initial model request only needs scope size. Actual library identities
/// and routing hints are supplied on demand or alongside real search hits.
pub(crate) fn summary(catalog: &Value) -> Value {
    json!({
        "libraryCount": catalog["libraries"].as_array().map_or(0,Vec::len),
        "selectedReadingCount":catalog["readingItemKeys"].as_array().map_or(0,Vec::len),
        "coverage":catalog["coverage"], "sourceFreshness":catalog["sourceFreshness"]
    })
}

impl EvidenceReader {
    pub(crate) fn library_directory(&self, include_locations: bool) -> Result<Value, String> {
        self.in_snapshot(|c, ids| {
            let exclusions = path_exclusions::PathExclusions::load(c, ids)?;
            let mut libraries = Vec::with_capacity(ids.len());
            for id in ids {
                self.checkpoint()?;
                let (name, provider, location): (String,String,String) = c.query_row(
                    "SELECT name,provider,COALESCE(location,'') FROM libraries WHERE id=?1",
                    [id], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?))
                ).map_err(|e|e.to_string())?;
                let whole = self.scope.library_ids.contains(id);
                let notes = whole || self.scope.notes.iter().any(|n| matches!(n, EvidenceLocator::Note{library_id,..} if library_id == id));
                let tasks = (whole && matches!(provider.as_str(),"craft"|"obsidian"|"dida365")) ||
                    self.scope.sources.iter().any(|s| matches!(s,EvidenceLocator::Task{library_id,..} if library_id == id));
                let mut kinds = Vec::new();
                if notes { kinds.push("note"); }
                if tasks { kinds.push("task"); }
                let mut row = json!({"libraryId":id,"name":name,"provider":provider,
                    "scope":if whole {"wholeLibrary"} else {"selectedItems"}, "searchableKinds":kinds});
                if whole {
                    // Prefer shallow, named folders. A grant to one page must
                    // never reveal names of other folders in its library.
                    let mut folders=c.prepare_cached("SELECT substr(name,1,100),path FROM folders
                        WHERE space_id=?1 AND trim(name)<>'' GROUP BY name
                        ORDER BY MIN(length(path)),name COLLATE NOCASE,name")
                        .map_err(|e|e.to_string())?;
                    let mut examples = Vec::new();
                    let mut rows = folders.query([id]).map_err(|e| e.to_string())?;
                    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                        self.checkpoint()?;
                        let path: String = row.get(1).map_err(|e| e.to_string())?;
                        if !exclusions.excludes(id, &path) {
                            examples.push(row.get::<_,String>(0).map_err(|e| e.to_string())?);
                            if examples.len() == 4 { break; }
                        }
                    }
                    row["folderExamples"] = json!(examples);
                }
                if include_locations { row["location"]=json!(location); }
                libraries.push(row);
            }
            if include_locations {
                // Preserve the external MCP directory's name ordering.
                libraries.sort_by_cached_key(|row| (
                    row["name"].as_str().unwrap_or_default().to_ascii_lowercase(),
                    row["libraryId"].as_str().unwrap_or_default().to_owned()
                ));
            }
            let authorized_reading_sources = x_bookmarks::authorized_reading_source_summaries(
                c,
                &self.scope.reading_sources,
            )?;
            let mut directory = json!({
                "count": libraries.len(),
                "libraries": libraries,
                "selectedReadingCount": self.scope.reading_item_keys.len(),
                "authorizedReadingSources": authorized_reading_sources,
                "coverage": "authorizedLocalCache"
            });
            if !include_locations {
                let entries = libraries.iter().map(|row| json!({
                    "libraryId":row["libraryId"], "name":row["name"], "provider":row["provider"]
                })).collect::<Vec<_>>();
                directory["scope"] = self.catalog_from_entries(&entries);
            }
            Ok(directory)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source_evidence::tests::Fixture;

    #[test]
    fn discovery_directory_accepts_only_permitted_metadata_and_keeps_old_mcp_fields() {
        let f = Fixture::new();
        f.note("notes", "seed", "选中的这条");
        f.c().execute("INSERT INTO folders(space_id,id,name,path) VALUES ('notes','one','库内目录样例','目录'),('private','two','其他目录','目录')",[]).unwrap();
        let mut mcp = crate::hub_capabilities::Session::mcp(&f.root).unwrap();
        let all = mcp.call("hub_list_libraries", &json!({}), "").unwrap();
        let library = all["libraries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["libraryId"] == "notes")
            .unwrap();
        assert_eq!(library["searchableKinds"], json!(["note", "task"]));
        assert_eq!(library["folderExamples"], json!(["库内目录样例"]));
        assert!(library["location"].is_string());
        let grant = EvidenceScope::new(vec![], vec![])
            .unwrap()
            .with_notes(vec![EvidenceLocator::Note {
                library_id: "notes".into(),
                document_id: "seed".into(),
                page_id: None,
            }])
            .unwrap();
        let directory = EvidenceReader::new(&f.root, grant)
            .library_directory(false)
            .unwrap();
        assert_eq!(directory["count"], 1);
        assert_eq!(directory["libraries"][0]["scope"], "selectedItems");
        assert_eq!(
            directory["libraries"][0]["searchableKinds"],
            json!(["note"])
        );
        assert!(!directory.to_string().contains("其他目录"));
        assert!(directory["libraries"][0].get("folderExamples").is_none());
        assert!(directory["libraries"][0].get("location").is_none());
    }
}
