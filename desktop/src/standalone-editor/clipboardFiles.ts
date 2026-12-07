import { invoke } from "@tauri-apps/api/core";
import { maximumAttachmentSize } from "../AxisAttachmentSource";

type Snapshot = { sequence: number; names: string[] };

const fileTypes = new Map(Object.entries({
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  pdf: "application/pdf", txt: "text/plain", csv: "text/csv", zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
}));

export async function readClipboardFiles(): Promise<File[]> {
  const { sequence, names } = await invoke<Snapshot>("axis_editor_clipboard_snapshot");
  const files: File[] = [];
  let remainingBytes = 4 * maximumAttachmentSize;
  for (const [index, name] of names.entries()) {
    // Each binary response belongs to the same clipboard snapshot. Rejecting any
    // member discards the whole batch before the caller inserts attachments.
    const bytes = await invoke<ArrayBuffer>("axis_editor_clipboard_file", { sequence, index, remainingBytes });
    if (!(bytes instanceof ArrayBuffer)) throw new Error("剪贴板没有返回文件数据。");
    if (bytes.byteLength > maximumAttachmentSize) throw new Error("单个附件最多支持 32 MiB。");
    if (bytes.byteLength > remainingBytes) throw new Error("一次最多粘贴 128 MiB 的剪贴板文件，请分批粘贴。");
    remainingBytes -= bytes.byteLength;
    const extension = name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? "";
    const type = fileTypes.get(extension) ?? "application/octet-stream";
    files.push(new File([bytes], name, { type }));
  }
  return files;
}
