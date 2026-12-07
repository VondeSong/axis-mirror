use super::*;
use pulldown_cmark::{Event, LinkType, Options, Parser, Tag};

pub(super) fn backlink_inventory(
    reader: &EvidenceReader,
    c: &Connection,
    library: &str,
    anchor: &str,
) -> Result<Vec<(String, String)>, String> {
    let selected: Vec<_> = reader
        .scope
        .notes
        .iter()
        .filter_map(|locator| match locator {
            EvidenceLocator::Note {
                library_id,
                document_id,
                page_id: None,
            } if library_id == library => Some(document_id),
            _ => None,
        })
        .collect();
    let whole = reader.scope.library_ids.iter().any(|id| id == library);
    let mut stmt = c
        .prepare(
            "SELECT id,content_hash,path FROM documents WHERE space_id=?1 AND provider='obsidian'
        AND id<>?2 AND (?3 OR id IN (SELECT value FROM json_each(?4))) ORDER BY id",
        )
        .map_err(|e| e.to_string())?;
    let mut rows = stmt
        .query(params![library, anchor, whole, json!(selected).to_string()])
        .map_err(|e| e.to_string())?;
    let mut result = Vec::new();
    let patterns = crate::library_excluded_paths(c, library)?;
    while let Some(r) = rows.next().map_err(|e| e.to_string())? {
        reader.checkpoint()?;
        if path_exclusions::excludes_path(
            &r.get::<_, String>(2).map_err(|e| e.to_string())?,
            &patterns,
        ) {
            continue;
        }
        result.push((
            r.get(0).map_err(|e| e.to_string())?,
            r.get(1).map_err(|e| e.to_string())?,
        ));
    }
    Ok(result)
}

pub(super) fn targets(
    reader: &EvidenceReader,
    c: &Connection,
    library: &str,
    path: &str,
    body: &str,
) -> Result<BTreeSet<String>, String> {
    let mut result = BTreeSet::new();
    let patterns = crate::library_excluded_paths(c, library)?;
    let mut seen = BTreeSet::new();
    let source_path = path.replace('\\', "/");
    let folder = source_path.rsplit_once('/').map(|p| p.0).unwrap_or("");
    for event in Parser::new_ext(body, Options::ENABLE_WIKILINKS) {
        let Event::Start(Tag::Link {
            link_type,
            dest_url,
            ..
        }) = event
        else {
            continue;
        };
        reader.checkpoint()?;
        let wiki = matches!(link_type, LinkType::WikiLink { .. });
        let raw = dest_url.split('#').next().unwrap_or_default();
        if raw.is_empty() || raw.len() > 4096 || raw.starts_with("//") || raw.contains(['?', ':']) {
            continue;
        }
        let target = if wiki {
            raw.into()
        } else {
            let Ok(decoded) = percent_encoding::percent_decode_str(raw).decode_utf8() else {
                continue;
            };
            if !decoded.to_ascii_lowercase().ends_with(".md") {
                continue;
            }
            decoded
        };
        if !seen.insert((wiki, target.to_string())) {
            continue;
        }
        let relative = normalize_obsidian_relative_path(&format!("{folder}/{target}"));
        let root = normalize_obsidian_relative_path(&target);
        let candidates = [
            if target.starts_with('/') {
                root.as_ref()
            } else {
                relative.as_ref()
            },
            if wiki { root.as_ref() } else { None },
        ];
        let mut ids = Vec::new();
        for candidate in candidates.into_iter().flatten() {
            if path_exclusions::excludes_path(&obsidian_path_with_extension(candidate), &patterns) {
                continue;
            }
            let mut q=c.prepare_cached("SELECT id FROM documents WHERE space_id=?1 AND provider='obsidian' AND path=?2 COLLATE NOCASE LIMIT 2").map_err(|e|e.to_string())?;
            ids = q
                .query_map(
                    params![library, obsidian_path_with_extension(candidate)],
                    |r| r.get::<_, String>(0),
                )
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            if !ids.is_empty() {
                break;
            }
        }
        if ids.is_empty() && wiki && !target.contains(['/', '\\']) {
            let name = obsidian_path_with_extension(&target);
            let alias = name[..name.len() - 3].to_lowercase();
            let mut q=c.prepare_cached("SELECT d.id,d.path FROM documents d WHERE d.space_id=?1 AND d.provider='obsidian'
                AND (lower(d.title)=?2 OR EXISTS (SELECT 1 FROM obsidian_aliases a WHERE a.space_id=d.space_id AND a.document_id=d.id AND a.normalized_alias=?2))").map_err(|e|e.to_string())?;
            let mut rows = q
                .query(params![library, alias])
                .map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                reader.checkpoint()?;
                if !path_exclusions::excludes_path(
                    &row.get::<_, String>(1).map_err(|e| e.to_string())?,
                    &patterns,
                ) {
                    ids.push(row.get::<_, String>(0).map_err(|e| e.to_string())?);
                    if ids.len() > 1 {
                        break;
                    }
                }
            }
        }
        if let [id] = ids.as_slice() {
            result.insert(id.clone());
        }
    }
    Ok(result)
}
