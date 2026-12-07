use super::*;
use std::collections::BTreeMap;

/// The cache may still contain excluded files while a vault is paused, offline
/// or being reindexed. Use the current settings in the caller's read snapshot.
#[derive(PartialEq)]
pub(super) struct PathExclusions(BTreeMap<String, Vec<String>>);

impl PathExclusions {
    pub(super) fn load(c: &Connection, libraries: &[String]) -> Result<Self, String> {
        let mut stmt = c.prepare_cached("SELECT id,metadata_json FROM libraries WHERE provider='obsidian' AND id IN (SELECT value FROM json_each(?1))").map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([json!(libraries).to_string()], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| e.to_string())?;
        let mut rules = BTreeMap::new();
        for row in rows {
            let (id, metadata) = row.map_err(|e| e.to_string())?;
            let paths = crate::excluded_paths_from_metadata(metadata.as_deref());
            if !paths.is_empty() {
                rules.insert(id, paths);
            }
        }
        Ok(Self(rules))
    }

    pub(super) fn excludes(&self, library: &str, path: &str) -> bool {
        self.0
            .get(library)
            .is_some_and(|patterns| excludes_path(path, patterns))
    }

    pub(super) fn rules(&self) -> &BTreeMap<String, Vec<String>> {
        &self.0
    }
}

pub(super) fn excludes_path(path: &str, patterns: &[String]) -> bool {
    if patterns.is_empty() {
        return false;
    }
    // The indexer prunes a directory before descending. A wildcard can
    // match that directory exactly without matching its children.
    let path = path.replace('\\', "/");
    let mut prefix = path.as_str();
    loop {
        if crate::sources::obsidian_path_is_excluded(prefix, patterns) {
            return true;
        }
        let Some((parent, _)) = prefix.rsplit_once('/') else {
            return false;
        };
        prefix = parent;
    }
}
