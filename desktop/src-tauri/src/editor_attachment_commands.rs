use crate::{
    database_path,
    editor_attachments::{Imported, NoteFolder, Store, Upload},
    obsidian_edit::{self, Snapshot},
    open_database, AppState,
};
use rusqlite::Connection;
use serde::Deserialize;
use std::{collections::HashMap, sync::Mutex};
use tauri::{AppHandle, State};

#[derive(Clone, Deserialize, Eq, PartialEq, Hash)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Target {
    library_id: String,
    document_id: String,
}

#[derive(Default)]
pub(crate) struct Grants(Mutex<HashMap<Target, (String, String, String)>>);

impl Grants {
    pub(crate) fn remember(&self, base: &Snapshot, version: &str) -> Result<(), String> {
        let target = Target {
            library_id: base.library_id.clone(),
            document_id: base.document_id.clone(),
        };
        self.0.lock().map_err(|_| "编辑会话不可用")?.insert(
            target,
            (
                base.vault.clone(),
                base.file_identity.clone(),
                version.into(),
            ),
        );
        Ok(())
    }

    fn store(&self, db: &Connection, target: &Target, create: bool) -> Result<Store, String> {
        let (vault, identity, hash) = self
            .0
            .lock()
            .map_err(|_| "编辑会话不可用")?
            .get(target)
            .cloned()
            .ok_or("请先打开这篇本地 Obsidian 笔记。")?;
        let (root, file, _) = obsidian_edit::path(db, &target.library_id, &target.document_id)?;
        if crate::display_local_path(&root) != vault {
            return Err("资料库已移动，请重新打开笔记。".into());
        }
        let folder = NoteFolder::for_note(&file)?;
        let current = obsidian_edit::snapshot_with_limit(
            db,
            &target.library_id,
            &target.document_id,
            obsidian_edit::NoteLimit::LocalPreviewV4,
        )?;
        if current.vault != vault
            || current.file_identity != identity
            || (create && current.hash != hash)
        {
            return Err("原笔记已变化，请重新打开后再操作附件。".into());
        }
        folder.store(create)
    }
}

#[tauri::command]
pub(crate) async fn axis_editor_import_attachment(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<Imported, String> {
    let upload = Upload::<Target>::parse(&request)?;
    let db = open_database(&database_path(&app)?)?;
    let store = state
        .editor_attachment_grants
        .store(&db, &upload.target, true)?;
    upload.save(&store)
}

#[tauri::command]
pub(crate) async fn axis_editor_read_attachment(
    app: AppHandle,
    state: State<'_, AppState>,
    target: Target,
    href: String,
    raw: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    let db = open_database(&database_path(&app)?)?;
    state
        .editor_attachment_grants
        .store(&db, &target, false)?
        .preview(&href)?
        .response(raw)
}

#[tauri::command]
pub(crate) async fn axis_editor_attachment_size(
    app: AppHandle,
    state: State<'_, AppState>,
    target: Target,
    href: String,
) -> Result<u64, String> {
    let db = open_database(&database_path(&app)?)?;
    state
        .editor_attachment_grants
        .store(&db, &target, false)?
        .size(&href)
}

#[tauri::command]
pub(crate) async fn axis_editor_open_attachment(
    app: AppHandle,
    state: State<'_, AppState>,
    target: Target,
    href: String,
) -> Result<(), String> {
    let db = open_database(&database_path(&app)?)?;
    state
        .editor_attachment_grants
        .store(&db, &target, false)?
        .open(&href)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::obsidian_edit::tests::Fixture;

    #[test]
    fn grants_require_open_enabled_current_obsidian_source() {
        let fixture = Fixture::new();
        let source = "原文".repeat(52_000);
        let document_id = fixture.seed("目录/笔记.md", &source);
        let c = fixture.c();
        let target = Target {
            library_id: "notes".into(),
            document_id,
        };
        let grants = Grants::default();
        assert!(grants.store(&c, &target, true).is_err());
        let before = obsidian_edit::snapshot_with_limit(
            &c,
            &target.library_id,
            &target.document_id,
            obsidian_edit::NoteLimit::LocalPreviewV4,
        )
        .unwrap();
        grants.remember(&before, &before.hash).unwrap();
        let store = grants.store(&c, &target, true).unwrap();
        let upload = store.import("test.gif", b"GIF89a").unwrap();
        assert!(fixture.vault.join("目录").join(&upload.href).is_file());
        drop(store);
        grants
            .store(&c, &target, false)
            .unwrap()
            .preview(&upload.href)
            .unwrap();
        let file = fixture.vault.join("目录/笔记.md");
        std::fs::write(&file, "外部修改").unwrap();
        assert!(grants.store(&c, &target, true).is_err());
        c.execute("UPDATE libraries SET enabled=0 WHERE id='notes'", [])
            .unwrap();
        assert!(grants.store(&c, &target, false).is_err());
        c.execute("UPDATE libraries SET enabled=1 WHERE id='notes'", [])
            .unwrap();
        assert!(grants.store(&c, &target, false).is_ok());
        std::fs::rename(&file, fixture.vault.join("原笔记.md")).unwrap();
        std::fs::write(&file, source).unwrap();
        assert!(grants.store(&c, &target, false).is_err());
    }
}
