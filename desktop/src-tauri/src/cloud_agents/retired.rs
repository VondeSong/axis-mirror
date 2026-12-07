use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn report(root: &Path, file: &Value) -> Option<String> {
    let name = file["name"].as_str()?.to_lowercase();
    let hash = file["sha256"].as_str()?;
    if !digest(hash)
        || ![".md", ".txt", ".markdown"]
            .iter()
            .any(|ext| name.ends_with(ext))
    {
        return None;
    }
    let path = root.join("blobs-v1").join(&hash[..2]).join(hash);
    crate::craft_backup::reject_links(&path).ok()?;
    let len = fs::metadata(&path).ok()?.len();
    if len > 10 * 1024 * 1024 || Some(len) != file["bytes"].as_u64() {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    if format!("{:x}", Sha256::digest(&bytes)) != hash {
        return None;
    }
    String::from_utf8(bytes).ok()
}

pub(super) fn snapshots(root: &Path) -> Result<Value, String> {
    let cache = root.join("cloud-agents-cache");
    crate::craft_backup::reject_links(&cache)?;
    if !cache.exists() {
        return Ok(json!([]));
    }
    let mut rows = Vec::new();
    for binding in fs::read_dir(cache).map_err(|e| e.to_string())?.flatten() {
        let owner = binding.file_name().to_string_lossy().into_owned();
        if !digest(&owner) || !binding.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        crate::craft_backup::reject_links(&binding.path())?;
        for item in fs::read_dir(binding.path())
            .map_err(|e| e.to_string())?
            .flatten()
        {
            let path = item.path();
            if path.extension().and_then(|x| x.to_str()) != Some("json")
                || !item.file_type().is_ok_and(|t| t.is_file())
                || !item.metadata().is_ok_and(|m| m.len() <= 16 * 1024 * 1024)
            {
                continue;
            }
            crate::craft_backup::reject_links(&path)?;
            let Some(saved) = fs::read(path)
                .ok()
                .and_then(|s| serde_json::from_slice::<Value>(&s).ok())
            else {
                continue;
            };
            let data = &saved["data"];
            let thread = &data["thread"];
            let mut threads: Vec<&Value> =
                data["threads"].as_array().into_iter().flatten().collect();
            if thread.is_object() {
                threads.push(thread);
            }
            for t in threads {
                let Some(id) = t["id"].as_str() else {
                    continue;
                };
                let mut lines = Vec::new();
                for turn in t["turns"].as_array().into_iter().flatten() {
                    for field in ["text", "answer"] {
                        if let Some(s) = turn[field].as_str() {
                            lines.push(s.to_owned());
                        }
                    }
                    if let Some(title) = turn["material"]["title"].as_str() {
                        lines.push(format!("引用 · {title}"));
                    }
                }
                if t["handoff"]["state"] == "published" {
                    let manifest = &t["handoff"]["manifest"];
                    for field in ["title", "summary"] {
                        if let Some(s) = manifest[field].as_str() {
                            lines.push(s.to_owned());
                        }
                    }
                    let inline = &manifest["report"];
                    let body = inline["text"].as_str().filter(|text| {
                        text.len() <= 48000
                            && inline["sha256"].as_str()
                                == Some(&format!("{:x}", Sha256::digest(text.as_bytes())))
                    });
                    if let Some(text) = body {
                        lines.push(text.to_owned());
                    }
                    for file in manifest["files"].as_array().into_iter().flatten() {
                        if let Some(name) = file["name"].as_str() {
                            lines.push(format!("成果 · {name}"));
                        }
                        if body.is_none() && file["sha256"] == inline["sha256"] {
                            if let Some(text) = report(root, file) {
                                lines.push(text);
                            }
                        }
                    }
                    for reference in manifest["origin"]["inputs"]
                        .as_array()
                        .into_iter()
                        .flatten()
                    {
                        if let Some(title) = reference["title"].as_str() {
                            lines.push(format!(
                                "引用 · {title} · {}",
                                reference["sha256"].as_str().unwrap_or("")
                            ));
                        }
                    }
                }
                rows.push(json!({"owner":owner,"thread":id,"title":t["title"].as_str().unwrap_or(id),"lines":lines,"savedAt":saved["savedAt"]}));
            }
        }
    }
    Ok(json!(rows))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_published_report_and_original_input_without_exporting_other_fields() {
        let fixture = crate::source_evidence::tests::Fixture::new();
        let dir = fixture
            .root
            .join("cloud-agents-cache")
            .join("ab".repeat(32));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("thread.json");
        let saved = json!({"savedAt":42,"data":{"token":"hidden-cache-value","thread":{"id":"thread","title":"history","handoff":{"state":"published","manifest":{"report":{"text":"report","sha256":format!("{:x}",Sha256::digest(b"report"))},"origin":{"inputs":[{"title":"reference","sha256":"hash"}]},"files":[]}}}}});
        fs::write(&path, saved.to_string()).unwrap();
        let result = snapshots(&fixture.root).unwrap().to_string();
        assert!(result.contains("report") && result.contains("reference"));
        assert!(!result.contains("hidden-cache-value"));
        assert_eq!(fs::read_to_string(path).unwrap(), saved.to_string());
    }
}
