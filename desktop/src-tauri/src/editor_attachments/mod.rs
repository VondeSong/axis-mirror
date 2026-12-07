//! Both Windows hosts use the same on-disk format and IPC payloads.
const DIR: &str = "axis-attachments";

pub(crate) fn leaf(href: &str) -> Option<(&str, &str)> {
    let (dir, file) = href.split_once('/')?;
    let (digest, ext) = file.split_once('.')?;
    (dir == DIR
        && digest.len() == 64
        && digest
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        && matches!(
            ext,
            "png"
                | "jpg"
                | "jpeg"
                | "gif"
                | "webp"
                | "pdf"
                | "txt"
                | "csv"
                | "docx"
                | "xlsx"
                | "pptx"
                | "zip"
                | "mp3"
                | "wav"
                | "m4a"
                | "mp4"
                | "mov"
                | "webm"
                | "bin"
        ))
    .then_some((digest, ext))
}

pub(crate) fn image_href(href: &str) -> bool {
    leaf(href).is_some_and(|(_, ext)| matches!(ext, "png" | "jpg" | "jpeg" | "gif" | "webp"))
}

pub(crate) fn label_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, ' ' | '.' | '-')
}

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;
