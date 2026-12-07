use crate::{database_path, obsidian_edit};
use rusqlite::{Connection, OpenFlags};
use std::{
    fs::File,
    path::{Component, Path, PathBuf, Prefix},
    process::{Command, Stdio},
};
use tauri::AppHandle;
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

const EDITOR: &str = "axis-editor.exe";
const INSTALL_DIR_KEY: &str = r"Software\Axis\Axis Editor";
const OPEN_WITH_KEY: &str = r"Software\Classes\AxisEditor.Markdown\shell\open\command";
const INSTALL: &str =
    "未找到可用的 Axis Editor。请为当前 Windows 用户安装 Axis Editor 独立版，再点击「编辑」。";

fn local_disk_path(path: &Path) -> bool {
    let mut parts = path.components();
    let Some(Component::Prefix(prefix)) = parts.next() else {
        return false;
    };
    if !matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
        || parts.next() != Some(Component::RootDir)
    {
        return false;
    }
    parts.all(|part| match part {
        Component::Normal(name) => !name.to_string_lossy().contains([':', '"', '\0']),
        _ => false,
    })
}

fn checked_editor(path: &Path) -> Option<PathBuf> {
    if !local_disk_path(path) || !path.file_name()?.eq_ignore_ascii_case(EDITOR) {
        return None;
    }
    crate::craft_backup::reject_links(path).ok()?;
    path.is_file().then(|| path.to_owned())
}

fn open_with_path(command: &str) -> Option<&Path> {
    // The quoted template is owned by axis-editor-native/windows/open-with.nsh.
    // Only extract its executable. No registry arguments are ever executed.
    let path = command.strip_prefix('"')?.strip_suffix(r#"" "%1""#)?;
    Some(Path::new(path))
}

fn installed_editor(read_value: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    // Tauri NSIS records the user's chosen installation directory, including
    // installations on another drive. Older Open With registrations also work.
    if let Some(dir) = read_value(INSTALL_DIR_KEY) {
        if let Some(editor) = checked_editor(&Path::new(&dir).join(EDITOR)) {
            return Some(editor);
        }
    }
    let command = read_value(OPEN_WITH_KEY)?;
    checked_editor(open_with_path(&command)?)
}

fn locate_editor() -> Option<PathBuf> {
    #[cfg(dev)]
    {
        let built = Path::new(env!("CARGO_MANIFEST_DIR"))
            .with_file_name("axis-editor-native")
            .join("target/x86_64-pc-windows-msvc/release")
            .join(EDITOR);
        if let Some(editor) = checked_editor(&built) {
            return Some(editor);
        }
    }
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    installed_editor(|key| hkcu.open_subkey(key).ok()?.get_value("").ok())
}

fn note_path(db: &Connection, library_id: &str, document_id: &str) -> Result<PathBuf, String> {
    let (_, file, _) = obsidian_edit::path(db, library_id, document_id)?;
    if !local_disk_path(&file) {
        return Err("请选择本地磁盘上的 Obsidian Markdown 文件。".into());
    }
    // Enforce the same hard-link policy as the old Hub editing entry point
    // without reading the body or imposing its embedded-preview size limit.
    obsidian_edit::identity(&File::open(&file).map_err(|_| "无法读取这篇 Obsidian 笔记。")?)?;
    Ok(file)
}

fn editor_command(editor: &Path, note: &Path) -> Command {
    let mut command = Command::new(editor);
    command
        .arg(note)
        .current_dir(editor.parent().expect("checked absolute editor path"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    command
}

#[tauri::command]
pub(crate) async fn open_obsidian_in_axis_editor(
    app: AppHandle,
    library_id: String,
    document_id: String,
) -> Result<(), String> {
    let db_path = database_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let db = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| format!("无法读取本地资料库索引：{e}"))?;
        let file = note_path(&db, &library_id, &document_id)?;
        let editor = locate_editor().ok_or(INSTALL)?;
        editor_command(&editor, &file)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法启动 Axis Editor，请检查或重新安装独立版后重试。{e}"))
    })
    .await
    .map_err(|e| format!("打开 Axis Editor 时出错：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::obsidian_edit::tests::Fixture;
    use std::fs;

    #[test]
    fn prefers_the_registered_install_dir_and_falls_back_if_it_is_stale() {
        let temp = tempfile::tempdir().unwrap();
        let make_install = |name| {
            let dir = temp.path().join(name);
            fs::create_dir(&dir).unwrap();
            let exe = dir.join(EDITOR);
            fs::write(&exe, []).unwrap();
            exe
        };
        let primary = make_install("NSIS 自选目录");
        let fallback = make_install("打开方式");
        let read = |key: &str| match key {
            INSTALL_DIR_KEY => Some(primary.parent().unwrap().to_str().unwrap().to_owned()),
            OPEN_WITH_KEY => Some(format!(r#""{}" "%1""#, fallback.display())),
            _ => None,
        };
        assert_eq!(installed_editor(read), Some(primary.clone()));
        fs::remove_file(&primary).unwrap();
        assert_eq!(installed_editor(read), Some(fallback.clone()));
        fs::remove_file(&fallback).unwrap();
        assert_eq!(installed_editor(read), None);
    }

    #[test]
    fn accepts_the_installers_open_with_template_and_rejects_other_commands() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("中文 安装目录");
        fs::create_dir(&dir).unwrap();
        let editor = dir.join(EDITOR);
        fs::write(&editor, []).unwrap();

        let hook = include_str!("../../axis-editor-native/windows/open-with.nsh");
        let registration = hook
            .lines()
            .find(|line| line.contains(r"\shell\open\command"))
            .unwrap();
        let template = registration.split('\'').nth(1).unwrap();
        let command = template.replace("$INSTDIR", dir.to_str().unwrap());
        let resolve = |cmd: &str| open_with_path(cmd).and_then(checked_editor);
        assert_eq!(resolve(&command), Some(editor.clone()));
        assert_eq!(resolve(&command.replace(EDITOR, "other.exe")), None);
        assert_eq!(
            resolve(&command.replace(EDITOR, r"..\中文 安装目录\axis-editor.exe")),
            None
        );
        assert_eq!(resolve(&format!("{command} --extra")), None);
        assert_eq!(
            resolve(&command.replace(r#"" "%1""#, r#"" "--flag" "%1""#)),
            None
        );
        assert_eq!(resolve(r#""axis-editor.exe" "%1""#), None);
        assert_eq!(resolve(r#""\\remote\share\axis-editor.exe" "%1""#), None);
        assert_eq!(resolve(r#""\\.\pipe\axis-editor.exe" "%1""#), None);
        fs::remove_file(editor).unwrap();
        assert_eq!(resolve(&command), None);
    }

    #[test]
    fn passes_the_note_as_one_os_argument() {
        let editor = Path::new(r"C:\中文 程序\axis-editor.exe");
        for note in [
            Path::new(r"C:\工作 资料\“决议” & '草案' (1).md"),
            // Literal ASCII quotes cannot occur in Windows filenames, but must
            // never alter the argument structure even for an in-memory value.
            Path::new(r#"C:\笔记\A "B".md"#),
        ] {
            let command = editor_command(editor, note);
            assert_eq!(command.get_program(), editor.as_os_str());
            assert_eq!(command.get_args().collect::<Vec<_>>(), [note.as_os_str()]);
            assert_eq!(command.get_current_dir(), editor.parent());
        }
    }

    #[test]
    fn resolves_only_the_enabled_librarys_current_ordinary_note() {
        let f = Fixture::new();
        let rel = "中文 资料/工作 & '笔记'.md";
        let document_id = f.seed(rel, "原文");
        let db = f.c();
        let note = f.vault.join(rel).canonicalize().unwrap();
        assert_eq!(note_path(&db, "notes", &document_id).unwrap(), note);
        assert!(note_path(&db, "other", &document_id).is_err());
        assert!(note_path(&db, "notes", rel).is_err());
        fs::hard_link(&note, f.root.join("outside.md")).unwrap();
        assert!(note_path(&db, "notes", &document_id).is_err());
        fs::remove_file(f.root.join("outside.md")).unwrap();
        db.execute("UPDATE libraries SET enabled=0", []).unwrap();
        assert!(note_path(&db, "notes", &document_id).is_err());
        db.execute("UPDATE libraries SET enabled=1", []).unwrap();
        fs::rename(note, f.vault.join("已移动.md")).unwrap();
        assert!(note_path(&db, "notes", &document_id).is_err());
    }
}
