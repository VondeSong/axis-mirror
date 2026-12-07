import { useDeferredValue, useMemo, useState, type ReactNode, type RefObject } from "react";
import { CircleCheck, File, FileText, Folder, List, Paperclip, Search, Square, SquareCheck } from "lucide-react";
import { documentName, type Body, type WorkingDocument } from "./document";
import { noteEntries, revealNoteEntry, searchNote, type NoteEntry } from "./noteNavigation";

const sections = [
  { id: "outline", label: "目录", icon: List },
  { id: "tasks", label: "待办事项", icon: CircleCheck },
  { id: "attachments", label: "附件", icon: Paperclip },
  { id: "search", label: "搜索", icon: Search },
] as const;
type Section = typeof sections[number]["id"];

export function noteTitle(name: string) { return name.replace(/\.(?:md|markdown)$/i, "") || name; }
export function folderName(path?: string) { return path?.split(/[\\/]/).slice(-2, -1)[0] ?? ""; }

export function NoteNavigator({ doc, reading, dirty, waitingToSave, busy, workspace, directory, showDirectory, showOutline, onJump, hidden }: {
  doc: WorkingDocument | null; reading: string | null; dirty: boolean; waitingToSave: boolean; busy: boolean; hidden: boolean;
  workspace: RefObject<HTMLElement | null>; directory: ReactNode; showDirectory: () => void; showOutline: () => void; onJump: () => void;
}) {
  const files = Boolean(directory);
  const [section, setSection] = useState<Section>("outline");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [limit, setLimit] = useState(100);
  const activeBody = useMemo<Body | undefined>(() => reading === null ? doc?.body : { mode: "source", content: reading }, [doc?.body, reading]);
  const body = useDeferredValue(activeBody);
  const entries = useMemo(() => body && !hidden && !files ? noteEntries(body) : [], [body, hidden, files]);
  const matches = useMemo(() => body && !hidden && !files && section === "search" ? searchNote(body, search) : [],
    [body, hidden, files, section, search]);
  const name = documentName(doc);
  const title = noteTitle(name);
  const folder = folderName(doc?.file?.path);
  const shown = section === "search" ? matches : entries.filter(item => section === "outline"
    ? item.kind === "heading" || item.kind === "page" : item.kind === (section === "tasks" ? "task" : "attachment"));
  const headingBase = section === "outline" ? shown.reduce((min, item) => Math.min(min, item.level ?? 6), 6) : 1;
  const status = !doc ? busy ? "正在打开…" : "未打开文档" : waitingToSave ? "正在保存…" : dirty ? "未保存" : doc.file ? "已保存" : "新文档";
  const keyOf = (entry: NoteEntry) => [entry.kind, entry.rowId, entry.offset].join(".");
  function jump(entry?: NoteEntry) {
    if (!workspace.current || body !== activeBody) return;
    revealNoteEntry(workspace.current, entry, reading);
    setSelected(entry ? keyOf(entry) : "title");
    onJump();
  }
  return <aside className="axis-note-nav" id="axis-note-nav" aria-label="本地笔记导航" hidden={hidden} inert={busy}
    onMouseDown={event => { if ((event.target as Element).closest("button") && event.button === 0) event.preventDefault(); }}>
    <div className="axis-note-summary">
      <span className="axis-note-thumbnail" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      <div><strong title={name}>{title}</strong>
        <footer><span className="file-path" title={doc?.file?.path}>{doc?.file?.path ?? name}</span>
          {folder && <span className="axis-in-folder" title={folder}>在 {folder} · </span>}
          <span role="status" className={dirty ? "modified" : ""}>{status}</span>
        </footer>
      </div>
    </div>
    {!files && <div className="axis-nav-sections" role="group" aria-label="笔记导航视图">
      {sections.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={section === id}
        title={label} aria-label={label} onClick={() => { setSection(id); setLimit(100); }}><Icon /></button>)}
    </div>}
    <div className="axis-nav-scroll">
      <h2>{files ? "文件目录" : sections.find(item => item.id === section)!.label}</h2>
      {files ? directory : <>
        {section === "outline" && <button type="button" className="axis-nav-root" onClick={() => jump()}>{title}</button>}
        {section === "search" && <label className="axis-nav-find"><Search /><input type="search" aria-label="搜索当前笔记"
          placeholder="搜索当前笔记" value={search} onChange={event => { setSearch(event.target.value); setLimit(100); }} /></label>}
        {shown.slice(0, section === "search" ? limit : undefined).map(item => {
          const key = keyOf(item);
          const Icon = item.kind === "attachment" ? Paperclip : item.kind === "task" ? item.checked ? SquareCheck : Square :
            item.kind === "page" ? FileText : undefined;
          return <button type="button" className="axis-nav-line" title={item.text} key={key}
            aria-current={selected === key ? "location" : undefined}
            style={{ paddingInlineStart: 8 + (item.level ? Math.min(4, item.level - headingBase) * 12 : item.kind === "page" ? 15 : 0) }}
            onClick={() => jump(item)}>{Icon && <Icon />}<span>{item.text}</span></button>;
        })}
        {section === "search" && shown.length > limit && <button className="axis-nav-browse" onClick={() => setLimit(limit + 100)}>更多结果</button>}
        {!shown.length && section !== "outline" && (section !== "search" || search.trim()) && <p className="axis-nav-empty">
          {section === "tasks" ? "当前笔记没有待办事项。" : section === "attachments" ? "当前笔记没有本地托管附件。" : "没有匹配的内容。"}</p>}
      </>}
    </div>
    <div className="axis-nav-dock" role="group" aria-label="导航范围">
      <button type="button" aria-label="浏览文件目录" title="浏览文件目录" aria-pressed={files} onClick={showDirectory}><Folder /></button>
      <button type="button" aria-label="浏览当前笔记" title="浏览当前笔记" aria-pressed={!files} onClick={showOutline}><File /></button>
    </div>
  </aside>;
}
