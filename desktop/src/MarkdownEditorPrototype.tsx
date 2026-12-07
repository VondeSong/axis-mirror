import { useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import AxisMarkdownEditor from "./AxisMarkdownEditor";
import AxisMarkdownReading from "./AxisMarkdownReading";
import type { AxisPageChoice, AxisPageLinks } from "./AxisPageLinks";
import AxisPagePicker from "./AxisPagePicker";
import { maximumAttachmentSize, type AxisAttachmentBackend } from "./AxisAttachmentSource";
import type { Row } from "./PreviewEditSync";

// The prototype uses in-memory copies of the document and attachments.
const sample = [
  "## 核对报价",
  "请复核 **报价**，见 [[线束方案|方案]]。",
  "[[线束方案]]",
  "| 项目 | 记录 |\n| --- | --- |\n| 运输费用 | **待核对** |",
  "```text\n报价单\n运输记录\n```",
  "明天确认运输费用。",
  "把核对结果补到清单。",
  "> 保留供应商发来的原始报价。",
  "- [ ] 更新核对记录",
];

function sourceRows(lines: string[]) {
  let offset = 0;
  const encoder = new TextEncoder();
  return lines.map(text => {
    const row: Row = { id: offset, group: 0, text };
    offset += encoder.encode(text).length + 2;
    return row;
  });
}

function MarkdownEditorPrototype() {
  const [reading, setReading] = useState(true);
  const picker = useRef<HTMLInputElement>(null);
  const attachments = useMemo(() => {
    const files = new Map<string, File>();
    const backend: AxisAttachmentBackend = {
      async importFile(_target, file) {
        if (file.size > maximumAttachmentSize) throw new Error("单个附件最大 32 MiB。");
        const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        const sha = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
        const name = file.name.replace(/[^\p{L}\p{N}. -]/gu, "-").trim().slice(0, 120) || "附件";
        const extension = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? "bin";
        const image = /^(png|jpe?g|gif|webp)$/.test(extension) && /^image\/(png|jpeg|gif|webp)$/.test(file.type);
        const href = `axis-attachments/${sha}.${extension}`;
        files.set(href, file);
        return { href, name, image, markdown: `${image ? "!" : ""}[${name}](${href})` };
      },
      async readImage(_target, href) {
        const file = files.get(href);
        if (!file) throw new Error("附件已随原型页面关闭。");
        return file;
      },
      async statFile(_target, href) {
        const file = files.get(href);
        if (!file) throw new Error("附件已随原型页面关闭。");
        return { size: file.size };
      },
      async openFile(_target, href) {
        const file = files.get(href);
        if (!file) throw new Error("附件已随原型页面关闭。");
        const url = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
    };
    return { target: () => ({ path: "local-prototype.md" }), picker, backend };
  }, []);
  const [documentName, setDocumentName] = useState("核对报价");
  const [notes, setNotes] = useState<Record<string, Row[]>>(() => ({
    核对报价: sourceRows(sample),
    线束方案: sourceRows(["## 线束方案", "核对连接器选型、分支长度及固定点位置。", "[[核对报价]]"]),
  }));
  const noteRef = useRef(notes);
  noteRef.current = notes;
  const pick = useRef<((value: AxisPageChoice | null) => void) | null>(null);
  const [choosing, setChoosing] = useState(false);
  const pages = useMemo<AxisPageLinks>(() => ({
    choose: () => new Promise(resolve => { pick.current = resolve; setChoosing(true); }),
    async resolve(target) {
      if (!Object.prototype.hasOwnProperty.call(noteRef.current, target)) return null;
      const rows = noteRef.current[target];
      return rows ? { target, title: target, excerpt: rows[1]?.text } : null;
    },
    async open(target) {
      if (!Object.prototype.hasOwnProperty.call(noteRef.current, target)) throw new Error("示例中没有这个页面。");
      setDocumentName(target);
    },
  }), []);
  const options = useMemo(() => async () => Object.keys(noteRef.current).filter(title => title !== documentName)
    .map(title => ({ title, target: title, path: title + ".md" })), [documentName]);
  return <main>
    <header><h1>{documentName}</h1><p>示例笔记 · 正文和附件仅在本页保留</p>
      <button type="button" onClick={() => setReading(value => !value)}>{reading ? "体验独立编辑器" : "返回阅读"}</button>
      {!reading && <button type="button" onClick={() => picker.current?.click()}>插入附件</button>}
    </header>
    {reading ? <AxisMarkdownReading markdown={notes[documentName].map(row => row.text).join("\n\n")} title={documentName} pages={pages}
      attachmentTarget={attachments.target()} attachmentBackend={attachments.backend} /> : <AxisMarkdownEditor documentKey={documentName} rows={notes[documentName]}
      onChange={rows => setNotes(previous => ({ ...previous, [documentName]: rows }))} attachments={attachments} pages={pages} />}
    {choosing && <AxisPagePicker load={options} finish={choice => {
      setChoosing(false); pick.current?.(choice); pick.current = null;
    }} />}
  </main>;
}

createRoot(document.getElementById("root")!).render(<MarkdownEditorPrototype />);
