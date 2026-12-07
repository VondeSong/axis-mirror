use super::{image_href, label_char, leaf, DIR};
use percent_encoding::percent_decode_str;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::windows::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Path, PathBuf},
};
use tauri::ipc::{InvokeBody, Request, Response};
use windows_sys::Win32::{
    Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ,
    },
    System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    },
    UI::{
        Shell::{
            ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems, ShellExecuteExW,
            SEE_MASK_NOASYNC, SHELLEXECUTEINFOW,
        },
        WindowsAndMessaging::SW_SHOWNORMAL,
    },
};

pub(crate) const MAX_BYTES: usize = 32 * 1024 * 1024;

#[derive(Serialize, Debug)]
pub struct Imported {
    pub markdown: String,
    pub href: String,
    pub name: String,
    pub image: bool,
}

#[derive(Serialize)]
pub struct Preview {
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

impl Preview {
    pub fn response(self, raw: Option<bool>) -> Result<Response, String> {
        if raw == Some(true) {
            Ok(Response::new(self.bytes))
        } else {
            Ok(Response::new(
                serde_json::to_string(&self).map_err(|e| e.to_string())?,
            ))
        }
    }
}

pub struct Upload<'a, T> {
    pub target: T,
    name: String,
    bytes: Cow<'a, [u8]>,
}

impl<'a, T: DeserializeOwned> Upload<'a, T> {
    pub fn parse(request: &'a Request<'_>) -> Result<Self, String> {
        match request.body() {
            InvokeBody::Raw(bytes) => {
                check_size(bytes.len() as u64)?;
                let header = |key| {
                    let value = request
                        .headers()
                        .get(key)
                        .and_then(|v| v.to_str().ok())
                        .ok_or("附件请求缺少名称或目标")?;
                    percent_decode_str(value)
                        .decode_utf8()
                        .map_err(|_| "附件请求头编码无效")
                };
                Ok(Self {
                    target: serde_json::from_str(&header("x-axis-target")?)
                        .map_err(|e| e.to_string())?,
                    name: header("x-axis-name")?.into_owned(),
                    bytes: Cow::Borrowed(bytes),
                })
            }
            InvokeBody::Json(json) => {
                let data = json.get("bytes").ok_or("附件请求缺少内容")?;
                check_size(data.as_array().ok_or("附件内容格式无效")?.len() as u64)?;
                Ok(Self {
                    target: T::deserialize(json.get("target").ok_or("附件请求缺少目标")?)
                        .map_err(|e| e.to_string())?,
                    name: json
                        .get("name")
                        .and_then(|s| s.as_str())
                        .ok_or("附件缺少文件名")?
                        .into(),
                    bytes: Cow::Owned(Vec::<u8>::deserialize(data).map_err(|e| e.to_string())?),
                })
            }
        }
    }

    pub fn save(self, store: &Store) -> Result<Imported, String> {
        store.import(&self.name, &self.bytes)
    }
}

pub(crate) fn check_size(len: u64) -> Result<(), String> {
    if len > MAX_BYTES as u64 {
        Err("单个附件最多支持 32 MiB。".into())
    } else {
        Ok(())
    }
}

pub(crate) fn image_mime(ext: &str, bytes: &[u8]) -> Option<&'static str> {
    match ext {
        "png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => Some("image/png"),
        "jpg" | "jpeg" if bytes.starts_with(b"\xff\xd8\xff") => Some("image/jpeg"),
        "gif" if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") => Some("image/gif"),
        "webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => {
            Some("image/webp")
        }
        _ => None,
    }
}

fn io_error(e: io::Error) -> String {
    e.to_string()
}

fn pin_directory(path: &Path) -> Result<File, String> {
    let handle = OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .map_err(io_error)?;
    let meta = handle.metadata().map_err(io_error)?;
    if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err("附件目录不能通过符号链接或目录联接访问。".into());
    }
    Ok(handle)
}

/// Keep the note's actual ancestors pinned while the two hosts validate their
/// respective grants and operate in the one permitted child directory.
pub struct NoteFolder {
    path: PathBuf,
    pins: Vec<File>,
}

impl NoteFolder {
    pub fn for_note(note: &Path) -> Result<Self, String> {
        let path = note.parent().ok_or("无法确定笔记的绝对目录。")?;
        Self::for_directory(path)
    }

    pub fn for_directory(path: &Path) -> Result<Self, String> {
        if !path.is_absolute()
            || path
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("笔记路径无效。".into());
        }
        let mut ancestors: Vec<_> = path.ancestors().collect();
        ancestors.reverse();
        let pins = ancestors
            .into_iter()
            .map(pin_directory)
            .collect::<Result<_, _>>()?;
        Ok(Self {
            path: path.into(),
            pins,
        })
    }

    pub fn directory_handle(&self) -> &File {
        // An absolute path always has at least the pinned drive root.
        self.pins.last().expect("pinned directory")
    }

    pub fn store(mut self, create: bool) -> Result<Store, String> {
        let path = self.path.join(DIR);
        if create {
            if let Err(e) = fs::create_dir(&path) {
                if e.kind() != io::ErrorKind::AlreadyExists {
                    return Err(io_error(e));
                }
            }
        }
        self.pins.push(pin_directory(&path)?);
        Ok(Store {
            path,
            _pins: self.pins,
        })
    }
}

pub struct Store {
    path: PathBuf,
    _pins: Vec<File>,
}

impl Store {
    pub fn import(&self, original: &str, bytes: &[u8]) -> Result<Imported, String> {
        check_size(bytes.len() as u64)?;
        if original.trim().is_empty() || original.contains(['/', '\\', ':', '\0']) {
            return Err("附件需要单独的文件名。".into());
        }
        let name: String = original
            .trim()
            .chars()
            .take(150)
            .map(|c| if label_char(c) { c } else { '-' })
            .collect();
        let ext = Path::new(original)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let digest = format!("{:x}", Sha256::digest(bytes));
        let mut href = format!("{DIR}/{digest}.{ext}");
        if leaf(&href).is_none() {
            href = format!("{DIR}/{digest}.bin");
        }
        let image = image_href(&href);
        if image && image_mime(&ext, bytes).is_none() {
            return Err("图片内容与扩展名不一致。".into());
        }
        self.publish(&href, bytes)?;
        let mark = if image { "!" } else { "" };
        Ok(Imported {
            markdown: format!("{mark}[{name}]({href})"),
            name,
            href,
            image,
        })
    }

    // All callers supply the exact content checked against the destination digest.
    fn publish(&self, href: &str, bytes: &[u8]) -> Result<(), String> {
        let (digest, ext) = leaf(href).ok_or("附件引用无效。")?;
        let dest = self.path.join(format!("{digest}.{ext}"));
        let mut temp = tempfile::NamedTempFile::new_in(&self.path).map_err(io_error)?;
        temp.write_all(bytes)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(io_error)?;
        match temp.persist_noclobber(dest) {
            Ok(_) => Ok(()),
            Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => {
                self.verified(href)?;
                Ok(())
            }
            Err(e) => Err(io_error(e.error)),
        }
    }

    fn managed_file<'a>(&self, href: &'a str) -> Result<(File, u64, &'a str), String> {
        let (digest, ext) = leaf(href).ok_or("仅能访问此笔记的受管附件。")?;
        let file = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(self.path.join(format!("{digest}.{ext}")))
            .map_err(|e| format!("附件无法读取。{e}"))?;
        let meta = file.metadata().map_err(io_error)?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // file owns the handle for the complete call and subsequent integrity check.
        if !meta.is_file()
            || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
            || info.nNumberOfLinks != 1
        {
            return Err("仅支持普通附件文件。".into());
        }
        check_size(meta.len())?;
        Ok((file, meta.len(), digest))
    }

    pub fn size(&self, href: &str) -> Result<u64, String> {
        self.managed_file(href).map(|(_, size, _)| size)
    }

    fn verified(&self, href: &str) -> Result<(File, Vec<u8>), String> {
        let (mut file, size, digest) = self.managed_file(href)?;
        let mut bytes = Vec::with_capacity(size as usize);
        (&mut file)
            .take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(io_error)?;
        check_size(bytes.len() as u64)?;
        if format!("{:x}", Sha256::digest(&bytes)) != digest {
            return Err("附件内容已被外部修改，请重新导入。".into());
        }
        Ok((file, bytes))
    }

    pub fn preview(&self, href: &str) -> Result<Preview, String> {
        if !image_href(href) {
            return Err("仅支持预览 PNG、JPEG、GIF 和 WebP 图片。".into());
        }
        let (_, bytes) = self.verified(href)?;
        let mime = image_mime(leaf(href).unwrap().1, &bytes).ok_or("图片格式与内容不一致。")?;
        Ok(Preview { mime, bytes })
    }

    pub fn open(&self, href: &str) -> Result<(), String> {
        let (_pin, bytes) = self.verified(href)?;
        let (digest, ext) = leaf(href).unwrap();
        let path = self.path.join(format!("{digest}.{ext}"));
        if image_href(href) && image_mime(ext, &bytes).is_none() {
            return Err("图片格式与内容不一致。".into());
        }
        let wide: Vec<_> = dunce::simplified(&path)
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let select = ext == "bin" || bytes.starts_with(b"MZ");
        // A fresh STA supports shell extensions without changing the Tauri worker's
        // COM apartment. Keep the verified file pinned until Windows accepts the request.
        std::thread::Builder::new()
            .spawn(move || shell_open(&wide, select))
            .map_err(io_error)?
            .join()
            .map_err(|_| "系统附件查看器异常。")?
    }

    pub fn copy_to(&self, dest: &Store, href: &str) -> Result<(), String> {
        let (_pin, bytes) = self.verified(href)?;
        dest.publish(href, &bytes)
    }
}

fn shell_open(path: &[u16], select: bool) -> Result<(), String> {
    // The caller owns the nul-terminated path for the full lifetime of these calls.
    unsafe {
        let init = CoInitializeEx(
            std::ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        );
        if init < 0 {
            return Err(format!("无法初始化系统附件查看器（{init:#x}）。"));
        }
        let result = if select {
            let item = ILCreateFromPathW(path.as_ptr());
            if item.is_null() {
                Err("系统无法定位此附件。".into())
            } else {
                // Passing the absolute item with count zero selects it in its parent.
                let status = SHOpenFolderAndSelectItems(item, 0, std::ptr::null(), 0);
                ILFree(item);
                if status < 0 {
                    Err(format!("系统无法定位此附件（{status:#x}）。"))
                } else {
                    Ok(())
                }
            }
        } else {
            let verb = [b'o' as u16, b'p' as u16, b'e' as u16, b'n' as u16, 0];
            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_NOASYNC,
                lpVerb: verb.as_ptr(),
                lpFile: path.as_ptr(),
                nShow: SW_SHOWNORMAL,
                ..Default::default()
            };
            if ShellExecuteExW(&mut info) == 0 {
                Err(format!(
                    "系统无法打开此附件。{}",
                    io::Error::last_os_error()
                ))
            } else {
                Ok(())
            }
        };
        CoUninitialize();
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editor_attachment_import_preserves_distinct_content_and_validates_each_read() {
        let dir = tempfile::tempdir().unwrap();
        let store = NoteFolder::for_note(&dir.path().join("note.md"))
            .unwrap()
            .store(true)
            .unwrap();
        let bytes = b"GIF89atest";
        let a = store.import("截图[一].GIF", bytes).unwrap();
        let same = store.import("其他名字.gif", bytes).unwrap();
        let b = store.import("截图[一].GIF", b"GIF89aother").unwrap();
        assert!(a.image);
        assert_eq!(a.name, "截图-一-.GIF");
        assert_eq!(a.href, same.href);
        assert_eq!(store.size(&a.href).unwrap(), bytes.len() as u64);
        assert_ne!(a.href, b.href);
        assert_eq!(store.preview(&a.href).unwrap().mime, "image/gif");
        for bad in [
            "../image.gif",
            "/outside/file.gif",
            "C:\\test.gif",
            "https://host/file",
            "axis-attachments/../file",
            "axis-attachments/name.gif:payload",
        ] {
            assert!(store.verified(bad).is_err());
            assert!(store.size(bad).is_err());
        }
        for name in ["", "../x", "a\\b", "test.gif:meta"] {
            assert!(store.import(name, bytes).is_err());
        }
        assert!(store.import("pretend.gif", b"other").is_err());
        assert!(check_size(MAX_BYTES as u64 + 1).is_err());
        assert!(check_size(MAX_BYTES as u64).is_ok());
        for name in [
            "unknown",
            "run.cmd",
            "active.html",
            "shortcut.lnk",
            "image.svg",
            "file.exe",
        ] {
            let file = store.import(name, b"example").unwrap();
            assert!(file.href.ends_with(".bin"));
            assert!(!file.image);
            assert!(store.preview(&file.href).is_err());
        }
        let path = dir.path().join(&a.href);
        let other = dir.path().join("elsewhere.gif");
        fs::hard_link(&path, &other).unwrap();
        assert!(store.size(&a.href).is_err());
        assert!(store.preview(&a.href).is_err());
        fs::remove_file(other).unwrap();
        fs::write(&path, b"GIF89aexternally changed").unwrap();
        assert!(store.preview(&a.href).is_err());
        assert!(store.import("again.gif", bytes).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"GIF89aexternally changed");
    }

    #[test]
    fn attachment_directory_must_be_a_directory_on_the_granted_path() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(DIR), b"preexisting").unwrap();
        let folder = NoteFolder::for_note(&dir.path().join("note.md")).unwrap();
        assert!(folder.store(true).is_err());
        assert_eq!(fs::read(dir.path().join(DIR)).unwrap(), b"preexisting");
    }
}
