use serde::Deserialize;
use serde_json::Value;
use tauri::AppHandle;

mod materials;
mod personal;
mod retired;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub(crate) enum Action {
    RetiredSnapshots,
    Personal {
        request: Value,
    },
    Materials {
        kind: String,
        query: String,
        offset: u32,
    },
    Material {
        selection: Value,
    },
    PrepareMaterials {
        selections: Vec<Value>,
        #[serde(default)]
        mode: Option<String>,
        #[serde(default, rename = "expectedSha256")]
        expected_sha256: Option<Vec<String>>,
    },
    RecallMaterials {
        query: String,
        #[serde(default)]
        limit: Option<u32>,
        #[serde(default, rename = "maxBytes")]
        max_bytes: Option<u32>,
        #[serde(default, rename = "spaceIds")]
        space_ids: Option<Vec<String>>,
    },
    SkillVersions,
    PrepareSkill {
        version: String,
        paths: Vec<String>,
    },
}

fn id(value: &str) -> Result<&str, String> {
    if value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)
            }
        })
    {
        Ok(value)
    } else {
        Err("会话或消息编号无效。".into())
    }
}

#[tauri::command]
pub(crate) async fn cloud_agents(app: AppHandle, action: Action) -> Result<Value, String> {
    match action {
        Action::RetiredSnapshots => retired::snapshots(&crate::active_data_root(&app)?),
        Action::Personal { request } => personal::run(&app, request).await,
        Action::Materials {
            kind,
            query,
            offset,
        } => materials::list(&crate::active_data_root(&app)?, &kind, &query, offset),
        Action::Material { selection } => {
            materials::prepare(&crate::active_data_root(&app)?, selection)
        }
        Action::PrepareMaterials {
            selections,
            mode,
            expected_sha256,
        } => materials::prepare_bundle(
            &crate::active_data_root(&app)?,
            selections,
            mode,
            expected_sha256,
        ),
        Action::RecallMaterials {
            query,
            limit,
            max_bytes,
            space_ids,
        } => materials::recall(
            &crate::active_data_root(&app)?,
            &query,
            limit,
            max_bytes,
            space_ids,
        ),
        Action::SkillVersions => {
            crate::agent_work::skills::cloud_skill_versions(&crate::active_data_root(&app)?)
        }
        Action::PrepareSkill { version, paths } => crate::agent_work::skills::cloud_skill_payload(
            &crate::active_data_root(&app)?,
            &version,
            &paths,
        ),
    }
}

pub(crate) fn clear_retired_vps(app: &AppHandle, root: &std::path::Path) -> Result<(), String> {
    clear_retired_credential(app, root)
}

fn clear_retired_credential(app: &AppHandle, _root: &std::path::Path) -> Result<(), String> {
    const CREDENTIAL: &str = "hub-cloud-agents-v1";
    #[cfg(mobile)]
    {
        let _ = app;
        let directory = _root.join("mobile-secrets-v1");
        crate::craft_backup::reject_links(&directory)?;
        crate::mobile_secrets::delete(&directory, CREDENTIAL)
    }
    #[cfg(not(mobile))]
    {
        if crate::isolated_runtime::enabled() {
            crate::stored_secret_delete(app, CREDENTIAL);
            return Ok(());
        }
        match crate::credential_entry(CREDENTIAL)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}
