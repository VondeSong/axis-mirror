import AxisMarkdownEditor from "./AxisMarkdownEditor";
import { useHubEditorPages } from "./HubEditorPages";
import { runtimeCapabilities } from "./RuntimePlatform";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { EditorContent, useEditor } from "@tiptap/react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { FileText, Plus, GripVertical, MoreHorizontal, Paperclip, Redo2, Undo2 } from "lucide-react";
import { remarkBlockAnchors, renderablePreviewMarkdown } from "./PreviewRenderer";
import { PreviewMarkdownMedia } from "./PreviewMarkdown";
import { CraftFormattedVersion, PreviewCraftRichText } from "./PreviewCraftRichText";
import { isCraftRootTitle, mergeCraftComposition } from "./PreviewCraftMerge";
import { PreviewBlockInput } from "./PreviewBlockInput";
import { copyDisplaySelection } from "./PreviewBlockClipboard";
import { allocateId, blockLabels, blockTypes, changeDepth, convert, convertBlock, inspectBlock, listPasteBodies, placeBlocks, sibling, stepBlocks, structural, subtreeEnd, withBody, type BlockType, type Placement } from "./PreviewBlockOperations";
import "./PreviewBlockEditor.css";
import { userProfileStorage } from "./UserProfileStorage";
import {
  movementGroup,
  editKey,
  queueEdit,
  pendingDraft,
  pendingMessage,
  flushDocument,
  readSource,
  discardDraft,
  getSyncSnapshot,
  syncNow,
  retryPreviewIndex,
  reviewNoteRecovery,
  noteNeedsReview,
  applyNoteRecovery,
  type Draft,
  type Row,
} from "./PreviewEditSync";
const schema = [
  Document.extend({ content: "paragraph" }),
  Paragraph.extend({
    addAttributes() {
      return { sourceBlockId: { default: null, rendered: false } };
    },
  }),
  Text,
];

type SourceBlock = { id: string; type?: string; title?: string; markdown?: string; textStyle?: string; content?: SourceBlock[] };

const ReadonlyBlock = memo(function ReadonlyBlock({ text, provider, block, libraryId, documentId }: {
  text: string;
  provider: "craft" | "obsidian";
  block?: SourceBlock;
  libraryId: string;
  documentId: string;
}) {
  const level = /^h([1-6])$/.exec(block?.textStyle ?? "")?.[1];
  const markdown = renderablePreviewMarkdown(provider, block?.type === "page" ? block.title ?? text : text);
  const heading = level && !/^#{1,6}\s/.test(markdown.trimStart()) ? "#".repeat(Number(level)) + " " : "";
  return <>
    {block?.type === "page" && <FileText className="preview-edit-page-icon" size={16} aria-hidden="true" />}
    <Markdown remarkPlugins={[remarkGfm, remarkBlockAnchors]} skipHtml components={{
      a: ({ href, children }) => href?.startsWith("#preview-highlight=")
        ? <mark className="preview-source-highlight" data-color={href.slice("#preview-highlight=".length)}>{children}</mark>
        : <span className="preview-edit-link">{children}</span>,
      img: ({ alt, src }) => <PreviewMarkdownMedia src={src} alt={alt} provider={provider} spaceId={libraryId} documentId={documentId} />,
    }}>{heading + markdown}</Markdown>
    {block?.type !== "page" && Array.isArray(block?.content) && block.content.map(child => <div className="preview-edit-child" key={child.id}>
      <ReadonlyBlock provider={provider} libraryId={libraryId} documentId={documentId} block={child} text={child.markdown ?? child.title ?? child.type ?? ""} />
    </div>)}
  </>;
});

function ParagraphInput({
  row,
  caret,
  sourceBlockId,
  paragraph,
  change,
  report,
}: {
  row: Row;
  caret: number | "end";
  sourceBlockId: string;
  paragraph: number;
  change: (text: string) => void;
  report: (message: string) => void;
}) {
  const editor = useEditor({
    extensions: schema,
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { sourceBlockId },
          content: row.text ? [{ type: "text", text: row.text }] : [],
        },
      ],
    },
    autofocus: caret,
    editorProps: {
      handlePaste: (_view, event, slice) => {
        const data = event.clipboardData;
        const html = data?.getData("text/html") || "";
        if (
          slice.content.childCount > 1 ||
          /[\r\n]/.test(data?.getData("text/plain") || "") ||
          (html.match(/<(?:p|div|li|h[1-6])\b/gi)?.length ?? 0) > 1 ||
          /<(?:br|hr)\b/i.test(html)
        ) {
          report("每个块只支持一段文字，请分段粘贴。");
          return true;
        }
        return false;
      },
      attributes: {
        role: "textbox",
        "aria-label": `编辑第 ${paragraph} 段正文`,
        "aria-multiline": "false",
      },
    },
    onUpdate: ({ editor }) => change(editor.getText()),
  });
  useEffect(() => {
    if (!editor || editor.isDestroyed || editor.view.composing) return;
    const previous = editor.getText();
    if (previous === row.text) return;
    let start = 0,
      end = 0;
    while (
      start < previous.length &&
      start < row.text.length &&
      previous[start] === row.text[start]
    )
      start++;
    while (
      end < previous.length - start &&
      end < row.text.length - start &&
      previous[previous.length - 1 - end] ===
        row.text[row.text.length - 1 - end]
    )
      end++;
    editor.view.dispatch(
      editor.state.tr
        .insertText(
          row.text.slice(start, row.text.length - end),
          start + 1,
          previous.length - end + 1,
        )
        .setMeta("preventUpdate", true),
    );
  }, [editor, row.text]);
  return <EditorContent editor={editor} />;
}

type BlockSelection = { index: number; start: number; end: number; direction?: HTMLTextAreaElement["selectionDirection"] };
type PasteHistory = { target: string; identity: string; before: BlockSelection; after: BlockSelection };
type HistoryEntry = { rows: Row[]; paste?: PasteHistory };

type EditorProps = {
  libraryId: string;
  documentId: string;
  pageId: string;
  provider: "craft" | "obsidian";
  focusStatus?: boolean;
  initialRead?: Promise<Draft> | null;
  initialBlockId?: string;
  initialSource?: { identity?: string; version?: string; text?: string };
  initialTextOffset?: number;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  previewTitle?: string;
  readingBody?: React.ReactNode;
  onOpenOriginal: () => void | Promise<void>;
  onClose: () => void;
};

export default function PreviewBlockEditor(props: EditorProps) {
  if (props.provider === "craft") return <>{props.readingBody}</>;
  return <ObsidianBlockEditor {...props} />;
}

function ObsidianBlockEditor({
  libraryId,
  documentId,
  pageId,
  provider,
  onOpenOriginal,
  focusStatus = false,
  initialRead,
  initialBlockId,
  initialSource,
  initialTextOffset,
  previewTitle,
  readingBody,
  expanded,
  onToggleExpanded,
  onClose,
}: EditorProps) {
  const key =
    "hub.preview-edit." +
    JSON.stringify([provider, libraryId, documentId, pageId]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const attachmentPicker = useRef<HTMLInputElement>(null);
  const pages = useHubEditorPages();
  const allowAttachments = runtimeCapabilities.localVault && provider === "obsidian" && draft?.layoutVersion === 4 &&
    !draft.structureConflict && !Object.keys(draft.conflicts ?? {}).length;
  const labels=useMemo(()=>blockLabels(draft?.rows ?? [],provider),[draft?.rows,provider]);
  const [message, setMessage] = useState("");
  const [review, setReview] = useState<Awaited<ReturnType<typeof reviewNoteRecovery>>>();
  const [legacy, setLegacy] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [over, setOver] = useState<{index:number; placement:Placement} | null>(null);
  const [openMenu,setOpenMenu] = useState<number|null>(null);
  const reloadButton = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLElement>(null);
  const textPress = useRef<{ x: number; y: number } | null>(null);
  const dragDraft = useRef<Draft | null>(null);
  const drag = useRef<number | null>(null);
  const stopTrackingDrag = useRef<() => void>(() => {});
  const history = useRef<HistoryEntry[]>([]);
  const redoStack = useRef<HistoryEntry[]>([]);
  const [restoredSelection, setRestoredSelection] = useState<BlockSelection | null>(null);
  useLayoutEffect(() => {
    // The active textarea consumes this request in its layout effect.
    if (restoredSelection) setRestoredSelection(null);
  }, [restoredSelection]);
  const composing = useRef(false);
  const compositionStart = useRef<Draft | null>(null);
  const compositionReceipt = useRef<Draft | null>(null);
  const confirmedCompositionReceipt = useRef(false);
  const present = useRef<(value:Draft,confirmed:boolean)=>void>(()=>{});
  const caret = useRef<number | "end">("end");
  const current = useRef<Draft | null>(null);
  const renderProtected = useCallback((row: Row) =>
    <ReadonlyBlock text={row.text} provider={provider} libraryId={libraryId} documentId={documentId} />,
    [provider, libraryId, documentId]);
  const target = { provider, libraryId, documentId, pageId };
  const viewKeys = useRef(new Map<number, string>());
  const edited = useRef(false);
  useEffect(() => {
    let openRequestedBlock = Boolean(initialBlockId);
    const initialFocus = focusStatus ? region.current?.querySelector<HTMLElement>(".preview-edit-sync-message") : region.current;
    initialFocus?.focus({preventScroll:true});
    let live = true,
      reading = false,
      failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const t = { provider, libraryId, documentId, pageId };
    function show(next: Draft, confirmed = false) {
      if (openRequestedBlock && initialBlockId) {
        openRequestedBlock = false;
        const row = next.rows.find(r => provider === "obsidian"
          ? String(r.id) === initialBlockId
          : next.base?.[r.id]?.id.toLowerCase() === initialBlockId.toLowerCase());
        const id = row && (provider === "obsidian" ? String(row.id) : next.base?.[row.id]?.id);
        if (row && id && !next.conflicts?.[id] && (row.editKind || row.group !== null || structural(next,row,provider))) {
          caret.current = initialTextOffset === undefined ? "end" : Math.max(0, initialTextOffset) + 1;
          setActive(id);
        }
      }
      const old = current.current;
      const layoutChanged = (old?.layoutVersion ?? 1) !== (next.layoutVersion ?? 1);
      if (old && (old.version !== next.version || old.identity !== next.identity || layoutChanged)) {
        const sameContent = confirmed && !layoutChanged && old.identity === next.identity &&
          old.rows.length === next.rows.length && old.rows.every((row, i) => {
            const fresh = next.rows[i];
            return row.text === fresh.text && (row.blockStyle !== undefined || (row.group === null) === (fresh.group === null)) &&
              row.blockStyle === fresh.blockStyle && !!row.checked === !!fresh.checked && (row.depth ?? 0) === (fresh.depth ?? 0) &&
              (movementGroup(row) === movementGroup(fresh) || !!row.blockStyle) &&
              (old.base?.[row.id]?.id === next.base?.[fresh.id]?.id || row.id >= 1_000_000_000);
          });
        if (sameContent) {
          // Native readback assigns fresh byte offsets (Obsidian) or sibling indexes (Craft).
          const byOldId = new Map(old.rows.map((row, i) => [row.id, next.rows[i]]));
          const restoredIds = new Map<number,number>();
          function rebindRow(row: Row) {
            const fresh=byOldId.get(row.id);
            if (fresh) return {...fresh, text:row.text, rich:row.rich, blockStyle:row.blockStyle,
              depth:row.depth, checked:row.checked, softBreakBefore:row.softBreakBefore};
            // Deleted rows no longer own a native ID. Undo recreates their content.
            if (!restoredIds.has(row.id)) restoredIds.set(row.id,allocateId(next.rows));
            return {...row,id:restoredIds.get(row.id)!};
          }
          // The selection indexes belong to each snapshot, whose order stays intact.
          const rebind = (stack: HistoryEntry[]) => stack.map(entry => ({...entry, rows:entry.rows.map(rebindRow)}));
          history.current = rebind(history.current);
          redoStack.current = rebind(redoStack.current);
          if (provider==="craft") {
            const keys=viewKeys.current;
            viewKeys.current=new Map(next.rows.map((row,i)=>[row.id,keys.get(old.rows[i].id) ?? old.base?.[old.rows[i].id]?.id ?? String(old.rows[i].id)]));
            setActive(id=>{
              const index=old.rows.findIndex(row=>(old.base?.[row.id]?.id ?? String(row.id))===id);
              return index<0 ? id : next.base?.[next.rows[index].id]?.id ?? String(next.rows[index].id);
            });
          }
        } else {
          history.current = [];
          redoStack.current = [];
          if (provider==="craft") viewKeys.current.clear();
        }
      }
      if (old && provider === "obsidian" && (old.version !== next.version || layoutChanged || old.identity !== next.identity)) {
        const oldKeys = viewKeys.current;
        const sameShape =
          !layoutChanged && old.identity === next.identity &&
          old.rows.length === next.rows.length &&
          old.rows.every((r, i) => r.group === next.rows[i].group);
        viewKeys.current = new Map(
          next.rows.map((r, i) => [
            r.id,
            sameShape
              ? (oldKeys.get(old.rows[i].id) ?? String(old.rows[i].id))
              : [next.identity, next.version, next.layoutVersion ?? 1, r.id].join("/"),
          ]),
        );
        setActive((id) => {
          const index = old.rows.findIndex((r) => String(r.id) === id);
          return sameShape &&
            index >= 0 &&
            next.rows[index]?.text === old.rows[index].text
            ? String(next.rows[index].id)
            : null;
        });
      }
      if (next.structureConflict || Object.keys(next.conflicts ?? {}).length) {
        history.current = [];
        redoStack.current = [];
      }
      current.current = next;
      setDraft(next);
    }
    present.current=show;
    function update(e: Event) {
      const d = (e as CustomEvent).detail;
      if (d.key !== editKey(t)) return;
      const confirmed = d.sourceReceipt === true || (provider === "craft" &&
        (d.snapshot?.phase === "synced" || d.snapshot?.phase === "synced_index_warn"));
      if (d.draft && composing.current) {
        compositionReceipt.current = d.draft;
        confirmedCompositionReceipt.current = confirmed;
      } else if (d.draft && !composing.current) {
        show(d.draft, confirmed);
        userProfileStorage.removeItem(key);
      }
      setMessage(d.message);
      if (d.draft) setReview(undefined);
    }
    let firstRead = initialRead;
    async function pull() {
      clearTimeout(timer);
      if (reading) return;
      reading = true;
      try {
        if (
          !pendingDraft(t) &&
          !composing.current &&
          (!document.hidden || !current.current) &&
          (!userProfileStorage.getItem(key) || edited.current)
        ) {
          const before = current.current;
          const request = firstRead ?? readSource(t);
          firstRead = null;
          const fresh = await request;
          if (
            live &&
            !composing.current &&
            current.current === before &&
            !pendingDraft(t) &&
            (fresh.layoutVersion !== before?.layoutVersion || fresh.version !== before?.version ||
              fresh.identity !== before?.identity)
          )
            show(fresh);
          failures = 0;
        }
      } catch (e) {
        if (live) setMessage(String(e));
        failures++;
      } finally {
        reading = false;
        if (live)
          timer = setTimeout(
            pull,
            Math.min(120000, 10000 * 2 ** Math.min(failures, 4)),
          );
      }
    }
    const restored = pendingDraft(t);
    const old = userProfileStorage.getItem(key);
    if (restored || old) firstRead = null;
    if (restored) {
      show(restored);
      setMessage(pendingMessage(t));
    } else if (old) {
      try {
        show(JSON.parse(old));
        setLegacy(true);
        setMessage("已恢复上次未同步草稿");
      } catch (e) {
        setMessage(String(e));
      }
    }
    if (!restored && !old) setMessage(getSyncSnapshot(t).message);
    if (!old || restored) void pull();
    window.addEventListener("hub:preview-sync", update);
    window.addEventListener("focus", pull);
    document.addEventListener("visibilitychange", pull);
    return () => {
      live = false;
      stopTrackingDrag.current();
      if (composing.current && document.activeElement instanceof HTMLElement && region.current?.contains(document.activeElement)) document.activeElement.blur();
      if (composing.current && edited.current && current.current) queueEdit(t, current.current);
      clearTimeout(timer);
      flushDocument(t);
      window.removeEventListener("hub:preview-sync", update);
      window.removeEventListener("focus", pull);
      document.removeEventListener("visibilitychange", pull);
    };
  }, [key, libraryId, documentId, pageId, provider, focusStatus, initialRead, initialBlockId, initialTextOffset]);
  function apply(rows: Row[], undo = false, paste?: PasteHistory) {
    const previous = current.current;
    if (!previous) return;
    if (!undo && (!composing.current || previous === compositionStart.current)) {
      history.current = [...history.current.slice(-49), {rows:previous.rows, paste}];
      redoStack.current = [];
    }
    const next = { ...previous, rows };
    current.current = next;
    setDraft(next);
    setLegacy(false);
    edited.current = true;
    if (!composing.current) queueEdit(target, next);
  }
  function activateRow(row: Row, offset: number | "end" = "end") {
    caret.current = offset === "end" ? offset : offset + 1;
    setActive(current.current?.base?.[row.id]?.id ?? String(row.id));
  }
  function editRows(index:number, action:"before"|"after"|"duplicate"|"delete") {
    const d=current.current;
    if (!d || composing.current || !structural(d,d.rows[index],provider)) return;
    const rows=d.rows.slice(), source=rows[index], end=subtreeEnd(d,index,provider);
    if (action === "delete") {
      rows.splice(index,end-index);
      if (!rows.length) rows.push(convert(sibling(source,rows,provider,""),provider,"body"));
      apply(rows);
      setActive(null);
      focusRow(Math.min(index,rows.length-1));
      return;
    }
    if (action === "duplicate") {
      const clones=rows.slice(index,end).map(row=>({...row,id:allocateId(rows)}));
      rows.splice(end,0,...clones);
      apply(rows);
      activateRow(clones[0]);
      return;
    }
    const row=sibling(source,rows,provider,"");
    rows.splice(action === "before" ? index : end,0,row);
    apply(rows);
    activateRow(row,0);
  }
  function splitRow(index:number, start:number, end:number, parts:string[], soft:boolean, direction?: HTMLTextAreaElement["selectionDirection"]) {
    const d=current.current;
    if (!d || composing.current) return;
    const rows=d.rows.slice(), row=rows[index], info=inspectBlock(row,provider);
    const head=info.body.slice(0,start), tail=info.body.slice(end);
    rows[index]=withBody(row,provider,head+parts[0]);
    const inserted:Row[]=[];
    for (const part of parts.slice(1)) {
      const previous=inserted[inserted.length-1] ?? row;
      let next=sibling(previous,rows,provider,part);
      if (soft) next={...convert(next,provider,"body"),softBreakBefore:true};
      inserted.push(next);
    }
    const last=inserted[inserted.length-1];
    const lastBody=inspectBlock(last,provider).body;
    inserted[inserted.length-1]=withBody(last,provider,lastBody+tail);
    const at = subtreeEnd(d,index,provider);
    rows.splice(at,0,...inserted);
    apply(rows, false, direction === undefined ? undefined : {
      target:key, identity:d.identity,
      before:{index, start, end, direction},
      after:{index:at + inserted.length - 1, start:lastBody.length, end:lastBody.length},
    });
    activateRow(last,lastBody.length);
  }
  function mergePrevious(index:number) {
    const d=current.current;
    if (!d || index<1 || composing.current) return;
    const previous=d.rows[index-1], row=d.rows[index];
    if (!structural(d,previous,provider) || (provider === "obsidian" && previous.group !== row.group)) return;
    const a=inspectBlock(previous,provider), b=inspectBlock(row,provider);
    if (a.depth !== b.depth || subtreeEnd(d,index,provider)>index+1) return;
    const rows=d.rows.slice();
    const merged=withBody(previous,provider,a.body+b.body);
    rows.splice(index-1,2,merged);
    apply(rows);
    activateRow(merged,a.body.length);
  }
  function changeType(index:number,type:BlockType) {
    const d=current.current;
    if (!d) return;
    const rows=convertBlock(d,index,provider,type);
    if (!rows) {setMessage("请先将嵌套列表移到同级，再转换为此类型。");return;}
    if (rows!==d.rows) apply(rows);
  }
  function nestRow(index:number,outdent:boolean) {
    const d=current.current;
    const rows=d && changeDepth(d,index,outdent,provider);
    if (!rows) return false;
    apply(rows);
    return true;
  }
  function rowAt(x: number, y: number) {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-row-index]");
    return row && region.current?.contains(row) ? Number(row.dataset.rowIndex) : null;
  }
  function allowed(from: number, to: number) {
    const rows = current.current?.rows;
    return (
      rows &&
      from !== to &&
      rows[from] && rows[to] &&
      movementGroup(rows[from]) != null &&
      movementGroup(rows[from]) === movementGroup(rows[to])
    );
  }
  function move(from: number, to: number) {
    if (!allowed(from, to) || composing.current) return;
    const rows = current.current!.rows.slice();
    rows.splice(to, 0, rows.splice(from, 1)[0]);
    apply(rows);
    focusRow(to);
  }
  function step(index:number, direction:number) {
    const d=current.current;
    if (!d) return;
    if (!structural(d,d.rows[index],provider)) return move(index,index+direction);
    const rows=stepBlocks(d,index,direction,provider);
    if (rows) {
      apply(rows);
      focusRow(rows.findIndex(row=>row.id===d.rows[index].id));
    }
  }
  function focusRow(index: number, part?: string) {
    const previous = document.activeElement;
    requestAnimationFrame(() => {
      if (document.activeElement === previous || document.activeElement === document.body)
        region.current?.querySelector<HTMLElement>(`[data-row-index="${index}"] ${part !== undefined ? `[data-rich-part="${part}"]` : ":is(.preview-edit-text, .preview-edit-run[tabindex], .preview-edit-readonly[tabindex])"}`)?.focus();
    });
  }
  function save() {
    if (composing.current || !current.current) return;
    if (!pendingDraft(target) && userProfileStorage.getItem(key)) queueEdit(target, current.current);
    setLegacy(false);
    syncNow(target);
  }
  async function reload() {
    if (!confirmReload && (pendingDraft(target) || userProfileStorage.getItem(key))) {
      setActive(null);
      setConfirmReload(true);
      return;
    }
    setPending(true);
    try {
      const fresh = await discardDraft(target);
      redoStack.current = [];
      current.current = fresh;
      setDraft(fresh);
      setActive(null);
      history.current = [];
      setLegacy(false);
      setMessage("已读取最新来源");
      setReview(undefined);
    } catch (error) {
      setMessage(String(error));
    } finally {
      setPending(false);
      setConfirmReload(false);
    }
  }
  function restoreHistory(forward: boolean) {
    const d = current.current;
    const from = forward ? redoStack.current : history.current;
    const entry = from[from.length - 1];
    if (!d || !entry || composing.current) return;
    const {rows, paste} = entry;
    if (paste && (paste.target !== key || paste.identity !== d.identity)) return;
    const selection = (forward ? paste?.after : paste?.before) ?? null;
    if (selection && (!rows[selection.index] || !structural(d,rows[selection.index],provider))) return;
    from.pop();
    (forward ? history.current : redoStack.current).push({...entry, rows:d.rows});
    apply(rows, true);
    if (selection) activateRow(rows[selection.index], selection.start);
    else setActive(null);
    setRestoredSelection(selection);
  }
  function undo() { restoreHistory(false); }
  function redo() { restoreHistory(true); }
  function conflictCard(row: Row, i: number) {
    const id = draft?.base?.[row.id]?.id;
    const conflict = id && draft?.conflicts?.[id];
    if (!id || !conflict) return null;
    function choose(text: string, rich: Row["rich"]) {
      const next = {
        ...draft!,
        conflicts: { ...draft!.conflicts },
        rows: draft!.rows.map((r) =>
          r.id === row.id ? { ...r, text, rich } : r,
        ),
      };
      delete next.conflicts[id!];
      current.current = next;
      setDraft(next);
      queueEdit(target, next);
    }
    const structured = Boolean(row.editKind || conflict.localKind);
    const version = (text: string, title: boolean, rich?: Row["rich"]) => rich
      ? <CraftFormattedVersion text={text} rich={rich} />
      : structured && !title
      ? <ReadonlyBlock provider={provider} libraryId={libraryId} documentId={documentId} text={text} />
      : text;
    return (
      <aside>
        {conflict.protectedStructure && <p>来源的格式或子页结构已变化。请核对来源版本，或复制本机文本。</p>}
        <button type="button" onClick={event => {
          const cards = region.current?.querySelectorAll<HTMLButtonElement>(".preview-conflict-next");
          if (cards?.length) cards[(Array.from(cards).indexOf(event.currentTarget) + 1) % cards.length].focus();
        }} className="preview-conflict-next" aria-label={`从第 ${i + 1} 段跳到下一处冲突`}>下一处冲突</button>
        <div>基线：{version(conflict.base, conflict.localKind === "pageTitle")}</div>
        <div>来源版本：{version(conflict.remote, row.editKind === "pageTitle", conflict.remoteRich)}</div>
        <div>本机：{version(row.text, conflict.localKind === "pageTitle", row.rich)}</div>
        {row.group !== null && !structured && <form onSubmit={event => { event.preventDefault(); const text = new FormData(event.currentTarget).get("merged"); if (typeof text === "string") choose(text, undefined); }}>
          <input name="merged" aria-label={`合并第 ${i + 1} 段`} defaultValue={row.text} /><button aria-label={`应用第 ${i + 1} 段合并文本`}>应用合并文本</button>
        </form>}
        {(structured ? conflict.allowLocal === true : row.group !== null) && <button aria-label={`保留第 ${i + 1} 段本机修改`} onClick={() => choose(row.text, row.rich)}>
          保留此段本机修改
        </button>}
        <button aria-label={`采用第 ${i + 1} 段来源版本`} onClick={() => choose(conflict.remote, conflict.remoteRich)}>
          采用此段来源版本
        </button>
      </aside>
    );
  }
  return (
    <section
      ref={region}
      data-hub-keyboard-scope="preview-block-editor"
      tabIndex={-1}
      className="preview-block-editor"
      aria-label="原件块编辑"
      onPointerDownCapture={event => {
        const text = (event.target as Element).closest<HTMLElement>(".preview-edit-text, .preview-edit-run[role=button]");
        textPress.current = text && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
        if (event.pointerType === "mouse" && event.button === 0 && text?.matches(".preview-edit-run[tabindex]")) {
          // Chromium can consume a drag starting at the edge of a focusable inline run.
          // Keep mouse selection native. A click focuses the input and Tab still reaches the run.
          text.removeAttribute("tabindex");
          requestAnimationFrame(() => { text.tabIndex = 0; });
        }
      }}
      onClickCapture={event => {
        const press = textPress.current;
        textPress.current = null;
        if (press && event.detail && (Math.abs(press.x - event.clientX) > 1 || Math.abs(press.y - event.clientY) > 1 || event.shiftKey) &&
            document.getSelection()?.isCollapsed === false) event.stopPropagation();
      }}
      onCopy={event => {
        const editor = event.currentTarget;
        const selection = document.getSelection();
        if (!selection?.rangeCount || selection.isCollapsed || (event.target as Element).closest("input, textarea, select, [contenteditable]")) return;
        if (event.clipboardData && copyDisplaySelection(editor, selection, event.clipboardData)) {
          event.preventDefault();
          return;
        }
        // Let the browser serialize the selection with its formatting, excluding editor menus.
        editor.classList.add("preview-copying");
        requestAnimationFrame(() => editor.classList.remove("preview-copying"));
      }}
      onKeyDownCapture={(event) => {
        if (pending || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
          if (event.key === "Escape" || event.key === "Enter") event.stopPropagation();
          return;
        }
        if ((event.target as Element).closest(".axis-editor-input")) {
          if (event.key === "Escape" && (event.target as Element).closest(".axis-markdown-menu")) return;
          if (event.key === "Escape") {
            event.preventDefault(); event.stopPropagation(); onClose(); return;
          }
          if ((event.ctrlKey || event.metaKey) && ["z","y"].includes(event.key.toLowerCase())) {
            event.preventDefault();
            event.stopPropagation();
            restoreHistory(event.shiftKey || event.key.toLowerCase() === "y");
            return;
          }
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
            event.preventDefault(); event.stopPropagation(); save();
          }
          return;
        }
        const command = event.ctrlKey || event.metaKey;
        const row = (event.target as Element).closest<HTMLElement>("[data-row-index]");
        const index = Number(row?.dataset.rowIndex);
        if ((event.target as Element).closest(".preview-block-picker") ||
          (event.key === "Escape" && (event.target as Element).matches(".preview-edit-field"))) return;
        if (event.key === "Escape" || (event.key === "Enter" && active && (event.target as Element).closest("[contenteditable]"))) {
          event.preventDefault(); event.stopPropagation();
          const menu = (event.target as Element).closest<HTMLDetailsElement>(".preview-edit-actions[open], .preview-edit-tools[open]");
          if (confirmReload) { setConfirmReload(false); reloadButton.current?.focus(); }
          else if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
          else if (active) { setActive(null); focusRow(index, (event.target as HTMLElement).dataset.richPart); }
          else onClose();
          return;
        }
        if (command && event.key.toLowerCase() === "s") { event.preventDefault(); event.stopPropagation(); save(); return; }
        if (command && (event.key.toLowerCase() === "y" || event.shiftKey && event.key.toLowerCase() === "z")) { event.preventDefault(); redo(); return; }
        if (event.altKey && row && ["ArrowLeft","ArrowRight"].includes(event.key) && current.current &&
            structural(current.current,current.current.rows[index],provider)) {
          event.preventDefault(); event.stopPropagation();
          const id=current.current.rows[index].id;
          if (nestRow(index,event.key==="ArrowLeft") && !active) focusRow(current.current.rows.findIndex(r=>r.id===id));
          return;
        }
        if (event.altKey && row && ["ArrowUp", "ArrowDown"].includes(event.key)) {
          event.preventDefault(); setActive(null); step(index,event.key === "ArrowUp" ? -1 : 1); return;
        }
        if (
          (event.ctrlKey || event.metaKey) &&
          !event.shiftKey &&
          event.key.toLowerCase() === "z"
        ) {
          event.preventDefault();
          event.stopPropagation();
          undo();
        }
      }}
      onCompositionStart={() => {
        composing.current = true;
        compositionStart.current = current.current;
        compositionReceipt.current = null;
        confirmedCompositionReceipt.current = false;
      }}
      onCompositionEnd={event => {
        const finish = () => {
          composing.current = false;
          const receipt = compositionReceipt.current;
          const start = compositionStart.current;
          compositionReceipt.current = compositionStart.current = null;
          if (start && receipt && current.current) {
            const typed=current.current;
            // An acknowledged local write can change byte offsets or assign a Craft block ID.
            // Transfer the finalized composition only after checking the original row identities.
            const sameIntent=confirmedCompositionReceipt.current && start.identity===receipt.identity &&
              start.rows.length===receipt.rows.length && start.rows.every((row,i)=>{
                const fresh=receipt.rows[i];
                return row.text===fresh.text && row.blockStyle===fresh.blockStyle && row.editKind===fresh.editKind &&
                  (provider!=="craft" || (start.base?.[row.id]?.id ?? receipt.createdBindings?.[row.id])===receipt.base?.[fresh.id]?.id);
              });
            if (sameIntent && typed.rows.length === start.rows.length &&
                typed.rows.every((row,i) => row.id === start.rows[i].id)) {
              current.current=start;
              present.current(receipt,true);
              if (typed!==start) {
                const rows=receipt.rows.map((row,i)=>({...row,text:typed.rows[i].text,rich:typed.rows[i].rich}));
                apply(rows,true);
              }
              return;
            }
            if (provider==="obsidian") {
              if (typed===start) present.current(receipt,false);
              else queueEdit(target,typed); // The native version guard will review a concurrent source edit.
              return;
            }
            const merged = mergeCraftComposition(start, typed, receipt);
            // Undo must not restore earlier versions of other rows changed during composition.
            const sameRows = receipt.rows.length === start.rows.length && receipt.rows.every((row, i) => {
              const previous = start.rows[i];
              return row.id === previous.id && row.text === previous.text && row.editKind === previous.editKind &&
                receipt.base?.[row.id]?.id === start.base?.[previous.id]?.id;
            });
            if (!sameRows) {
              history.current = merged !== receipt && !Object.keys(merged.conflicts ?? {}).length ? [{rows:receipt.rows}] : [];
              redoStack.current = [];
            }
            current.current = merged;
            setDraft(merged);
            userProfileStorage.removeItem(key);
            if (merged !== receipt) queueEdit(target, merged);
            return;
          }
          if (edited.current && current.current)
            queueEdit(target, current.current);
        };
        // The editor flushes final composition mutations in a microtask.
        if ((event.target as Element).closest(".axis-editor-input")) queueMicrotask(finish);
        else finish();
      }}
    >
      <fieldset disabled={pending}>
        <legend className="preview-edit-destination">
          {provider === "craft" ? "写入 Craft 原文" : draft?.writeTarget?.craftReadingCopy
            ? "写入本地 Craft 阅读副本" : "写入 Obsidian 笔记"}
          {provider === "obsidian" && draft?.writeTarget && <small>
            {draft.writeTarget.vault} / {draft.writeTarget.path}
          </small>}
        </legend>
        <div className="preview-edit-toolbar" role="group" aria-label="文档操作">
        <button onClick={onClose}>返回阅读</button>
        {allowAttachments && <button type="button" onClick={() => attachmentPicker.current?.click()}><Paperclip size={15}/>插入附件</button>}
        {onToggleExpanded && <button onClick={onToggleExpanded}>{expanded ? "返回预览栏" : "全宽编辑"}</button>}
        <button disabled={!getSyncSnapshot(target).canSyncNow && !userProfileStorage.getItem(key)} onClick={save}>{getSyncSnapshot(target).canRetry ? "立即重试" : "立即同步"}</button>
        {getSyncSnapshot(target).phase === "synced_index_warn" && <button onClick={async () => {
          setPending(true);
          try { await retryPreviewIndex(target); } catch (e) { setMessage(String(e)); } finally { setPending(false); }
        }}>重试刷新索引</button>}
        <button title="撤销" disabled={!history.current.length} onClick={undo}><Undo2 size={15}/><span className="preview-edit-sr">撤销</span></button>
        <button title="重做" disabled={!redoStack.current.length} onClick={redo}><Redo2 size={15}/><span className="preview-edit-sr">重做</span></button>
        <details className="preview-edit-tools"><summary aria-label="更多文档操作"><MoreHorizontal size={16}/></summary><div>
        <button onClick={() => void onOpenOriginal()}>在 {provider === "craft" ? "Craft" : "Obsidian"} 中打开</button>
        <button ref={reloadButton} onClick={() => void reload()}>
          {confirmReload ? "确认用原件替换草稿" : "重新读取原件"}
        </button>
        {confirmReload && (
          <button onClick={() => { setConfirmReload(false); reloadButton.current?.focus(); }}>保留草稿</button>
        )}
        </div></details></div>
        {legacy && <div><button onClick={() => { setLegacy(false); region.current?.querySelector<HTMLButtonElement>(".preview-edit-text")?.focus(); }}>继续编辑</button><button onClick={() => void reload()}>放弃草稿并读取原件</button></div>}
        {draft && draft.rows.every(row => row.group === null && !row.editKind && !structural(draft,row,provider)) && <p className="preview-edit-hint">
          {draft.rows.some((_, i) => allowed(i, i + 1))
            ? "可拖动块调整顺序。文字和格式请在原件中编辑。"
            : "文字和格式请在原件中编辑。"}
        </p>}
        <div tabIndex={-1} className="preview-edit-sync-message" role={["conflict","blocked"].includes(getSyncSnapshot(target).phase) ? "alert" : "status"}>{message || (!draft ? "正在读取原件…" : "")}</div>
        {noteNeedsReview(target) && (
          <button disabled={reviewLoading} onClick={async () => {
            setReviewLoading(true);
            try { setReview(await reviewNoteRecovery(target)); }
            catch (error) { setMessage(String(error)); }
            finally { setReviewLoading(false); }
          }}>{reviewLoading ? "正在读取原件…" : "查看原件与草稿差异"}</button>
        )}
        {(review || draft?.structureConflict || Object.keys(draft?.conflicts ?? {}).length > 0) && <button onClick={async () => { try { await navigator.clipboard.writeText([draft?.structureConflict, ...(draft?.rows.map(r => r.text) ?? [])].filter(Boolean).join("\n")); setMessage("已复制本机文本"); } catch { setMessage("剪贴板不可用，请选择并复制本机文本"); } }}>复制本机文本</button>}
        {review && (
          <aside>
            {review.differences.map(d => <div key={d.paragraph}>
              <strong>第 {d.paragraph} 段</strong>
              <p>基线：{d.base ?? "无"}</p><p>原件：{d.remote ?? "无"}</p>
              <p>本机：{d.local ?? "无"}</p>
              {review.merged && <p>合并结果：{review.merged.rows[d.paragraph - 1]?.text}</p>}
            </div>)}
            {review.merged ? <button onClick={() => {
              try { applyNoteRecovery(target, review); }
              catch (error) { setMessage(String(error)); setReview(undefined); }
            }}>应用此合并结果</button> : <p>文件身份或段落结构已变化，请按上述差异在原件中核对。</p>}
          </aside>
        )}
        {draft?.structureConflict && (
          <aside>
            <p>{draft.structureConflict}</p>
            {draft.desiredOrder && (
              <p>
                本机目标顺序：
                {draft.desiredOrder
                  .map(
                    (id) =>
                      draft.rows.find((r) => draft.base?.[r.id]?.id === id)
                        ?.text ?? id,
                  )
                  .join(" → ")}
              </p>
            )}
            <button
              onClick={() => {
                const next = {
                  ...draft,
                  structureConflict: undefined,
                  desiredOrder: undefined,
                };
                current.current = next;
                setDraft(next);
                queueEdit(target, next);
              }}
            >
              已核对，采用来源位置
            </button>
          </aside>
        )}
        <div className="preview-edit-document">
        {draft?.layoutVersion === 4 && !draft.structureConflict && !Object.keys(draft.conflicts ?? {}).length ?
          <div className="axis-editor-input"><AxisMarkdownEditor rows={draft.rows} onChange={apply}
            pages={pages}
            renderProtected={renderProtected}
            attachments={allowAttachments ? { picker: attachmentPicker, target: () => ({ libraryId, documentId }) } : undefined}
            documentKey={JSON.stringify([key, draft.identity])} sourceVersion={draft.version} initialRowId={draft.identity === initialSource?.identity && draft.version === initialSource.version &&
              draft.rows.some(row => String(row.id) === initialBlockId && row.text === initialSource.text) ? Number(initialBlockId) : undefined}
            initialOffset={initialTextOffset} /></div> : draft?.rows.map((row, i) => {
          const base = draft.base?.[row.id];
          const nativeId = base?.id ?? String(row.id);
          const canStructure = structural(draft,row,provider);
          const info = inspectBlock(row,provider);
          const isSelfTitle = isCraftRootTitle(row, draft);
          const sameTitle = isSelfTitle && previewTitle && [row.text, base?.title, base?.markdown].some(text => text?.trim() === previewTitle.trim());
          const conflict = draft.conflicts?.[nativeId];
          return (
            <div
              className="preview-edit-row"
              key={
                viewKeys.current.get(row.id) ??
                draft.base?.[row.id]?.id ??
                String(row.id)
              }
              style={canStructure ? {marginInlineStart:labels[i].depth*20} : undefined}
              data-placement={over?.index === i ? over.placement : undefined}
              data-soft-break-before={row.softBreakBefore || undefined}
              data-block-type={canStructure ? info.type : undefined}
              data-row-index={i}
              data-page-title={isSelfTitle || undefined}
              data-same-preview-title={sameTitle || undefined}
            >
              {canStructure && <button className="preview-edit-add" type="button" title="在下方添加块"
                aria-label={`在第 ${i+1} 段下方添加块`} onClick={()=>editRows(i,"after")}><Plus size={15}/></button>}
              {(canStructure || movementGroup(row) != null) && <>
              <button
                className="preview-edit-grip"
                title="拖动段落，或按 Alt + ↑ / ↓ 移动"
                aria-label={`拖动第 ${i + 1} 段`}
                onPointerDown={(event) => {
                  if (!event.isPrimary || event.button !== 0) return;
                  event.preventDefault();
                  stopTrackingDrag.current();
                  const handle = event.currentTarget;
                  const pointerId = event.pointerId;
                  handle.setPointerCapture(pointerId);
                  drag.current = i;
                  dragDraft.current = current.current;
                  let scrollFrame = 0;
                  let pointer:PointerEvent|null=null;
                  let scrolling:HTMLElement|null=handle.parentElement;
                  while (scrolling && !(scrolling.scrollHeight > scrolling.clientHeight &&
                    /auto|scroll/.test(getComputedStyle(scrolling).overflowY))) scrolling=scrolling.parentElement;
                  function destination(e:PointerEvent) {
                    const to=rowAt(e.clientX,e.clientY), d=current.current;
                    if (!d || to===null || i===to) return null;
                    const element=region.current?.querySelector<HTMLElement>(`[data-row-index="${to}"]`);
                    if (!element) return null;
                    const box=element.getBoundingClientRect();
                    const relative=box.height ? (e.clientY-box.top)/box.height : (i>to?0:1);
                    const nested=relative>=.25 && relative<=.75 && e.clientX>box.left+24;
                    let placement:Placement=nested?"inside":relative<.5?"before":"after";
                    if (canStructure && structural(d,d.rows[to],provider)) {
                      if (placeBlocks(d,i,to,placement,provider)) return {index:to,placement};
                      if (placement!=="inside") return null;
                      placement=relative<.5?"before":"after";
                      return placeBlocks(d,i,to,placement,provider) ? {index:to,placement} : null;
                    }
                    return allowed(i,to) ? {index:to,placement:i>to?"before" as const:"after" as const} : null;
                  }
                  function autoScroll() {
                    scrollFrame=0;
                    if (!pointer || !scrolling) return;
                    const rect=scrolling.getBoundingClientRect();
                    const speed=pointer.clientY<rect.top+32 ? -10 : pointer.clientY>rect.bottom-32 ? 10 : 0;
                    if (!speed) return;
                    const before=scrolling.scrollTop;
                    scrolling.scrollTop+=speed;
                    if (scrolling.scrollTop===before) return;
                    setOver(destination(pointer));
                    scrollFrame=requestAnimationFrame(autoScroll);
                  }
                  function track(e: PointerEvent) {
                    if (e.pointerId !== pointerId) return;
                    pointer=e;
                    setOver(destination(e));
                    if (!scrollFrame) scrollFrame=requestAnimationFrame(autoScroll);
                  }
                  function finish(e: PointerEvent) {
                    if (e.pointerId !== pointerId) return;
                    const drop=e.type==="pointerup" ? destination(e) : null;
                    if (drop && dragDraft.current === current.current && !composing.current) {
                      const d=current.current!;
                      if (canStructure && structural(d,d.rows[drop.index],provider)) {
                        const rows=placeBlocks(d,i,drop.index,drop.placement,provider);
                        if (rows) {apply(rows); focusRow(rows.findIndex(r=>r.id===row.id));}
                      } else move(i,drop.index);
                    }
                    stopTrackingDrag.current();
                  }
                  function cleanup() {
                    if (scrollFrame) cancelAnimationFrame(scrollFrame);
                    window.removeEventListener("pointermove", track);
                    window.removeEventListener("pointerup", finish, true);
                    window.removeEventListener("pointercancel", finish, true);
                    window.removeEventListener("blur", cleanup);
                    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
                    drag.current = null;
                    dragDraft.current = null;
                    setOver(null);
                    stopTrackingDrag.current = () => {};
                  }
                  stopTrackingDrag.current = cleanup;
                  window.addEventListener("pointermove", track);
                  window.addEventListener("pointerup", finish, true);
                  window.addEventListener("pointercancel", finish, true);
                  window.addEventListener("blur", cleanup);
                }}
              >
                <GripVertical size={16} />
              </button>
              <details className="preview-edit-actions" onToggle={event=>{
                const open=event.currentTarget.open;
                setOpenMenu(id=>open ? row.id : id===row.id ? null : id);
              }} onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.open = false;
              }}>
                <summary aria-label={`第 ${i + 1} 段更多操作`}><MoreHorizontal size={16} /></summary>
                <div>
                  <button onClick={async event => {
                    const rowElement = event.currentTarget.closest("[data-row-index]");
                    const text = rowElement?.querySelector(".preview-edit-readonly")?.textContent ?? row.text;
                    event.currentTarget.closest("details")!.open = false;
                    focusRow(i);
                    try { await navigator.clipboard.writeText(text); }
                    catch { setMessage("剪贴板不可用，请选择并复制正文"); }
                  }}>复制文本</button>
                  {canStructure && <>
                    {([["before","在上方添加"],["after","在下方添加"],["duplicate","创建副本"],["delete","删除块"]] as const).map(([action,label]) =>
                      <button key={action} onClick={event=>{event.currentTarget.closest("details")!.open=false;editRows(i,action);}}>{label}</button>)}
                    {([false,true] as const).map(outdent=><button key={String(outdent)} disabled={openMenu===row.id && !changeDepth(draft,i,outdent,provider)}
                      onClick={event=>{event.currentTarget.closest("details")!.open=false;nestRow(i,outdent);}}>{outdent?"减少缩进":"增加缩进"}</button>)}
                    <select aria-label={`第 ${i+1} 段块类型`} value={info.type} onChange={event=>changeType(i,event.target.value as BlockType)}>
                      {(Object.entries(blockTypes) as [BlockType,string][])
                        .map(([type,label])=><option value={type} key={type}>{label}</option>)}
                    </select>
                  </>}
                  {([-1, 1] as const).map(offset => <button key={offset} disabled={canStructure ? openMenu===row.id && !stepBlocks(draft,i,offset,provider) : !allowed(i, i + offset)}
                  onClick={event => {
                    event.currentTarget.closest("details")!.open = false;
                    step(i,offset);
                  }}>{offset < 0 ? "上移" : "下移"}</button>)}</div>
              </details>
              </>}
              {conflictCard(row, i)}
              {canStructure && info.type==="task" && <input type="checkbox" className="preview-block-marker preview-block-check"
                aria-label={`第 ${i+1} 段任务完成状态`} checked={provider==="craft" ? !!row.checked : /\[[xX]\]/.test(info.marker)}
                onChange={event=>{
                  const checked=event.target.checked;
                  apply(current.current!.rows.map(r=>r.id!==row.id ? r : provider==="craft" ? {...r,checked}
                    : {...r,text:info.indent+info.marker.replace(/\[[ xX]\]/,checked?"[x]":"[ ]")+info.body}));
                }}/>}
              {canStructure && ["bullet","numbered","quote"].includes(info.type) &&
                <span className="preview-block-marker" aria-hidden="true">{info.type==="bullet" ? "•" : info.type==="quote" ? "│" : labels[i].number}</span>}
              {(row.editKind === "rich" && row.rich?.runs.length || row.editKind === "pageTitle") && !conflict ? (
                <PreviewCraftRichText row={row} paragraph={i + 1}
                  documentTitle={isSelfTitle}
                  textStyle={base?.textStyle}
                  initialOffset={nativeId === initialBlockId ? initialTextOffset : undefined}
                  active={active === nativeId}
                  activate={() => setActive(nativeId)}
                  change={updated => apply(current.current!.rows.map(r => r.id === updated.id ? updated : r))}
                  report={setMessage} />
              ) : (!canStructure && row.group === null) || conflict?.localKind ? (
                <div className="preview-edit-readonly" tabIndex={movementGroup(row) != null ? 0 : undefined}>
                  <ReadonlyBlock provider={provider} libraryId={libraryId} documentId={documentId} block={draft.base?.[row.id]}
                    text={conflict?.remote ?? row.text} />
                </div>
              ) : active === (draft.base?.[row.id]?.id ?? String(row.id)) ? (
                canStructure ? <PreviewBlockInput report={setMessage} body={info.body} caret={caret.current} paragraph={i+1}
                  selection={restoredSelection?.index === i ? restoredSelection : null}
                  softBreak={provider==="obsidian" && info.type==="body"}
                  change={body=>apply(current.current!.rows.map(r=>r.id===row.id?withBody(r,provider,body):r))}
                  split={(start,end,soft)=>splitRow(i,start,end,["",""],soft)}
                  paste={(start,end,lines,direction)=>splitRow(i,start,end,listPasteBodies(info.type,lines),false,direction)}
                  nest={outdent=>nestRow(i,outdent)} merge={()=>mergePrevious(i)} format={type=>changeType(i,type)}
                  exit={()=>{setActive(null);focusRow(i);}}/> :
                <ParagraphInput
                  row={row} paragraph={i + 1} caret={caret.current}
                  sourceBlockId={draft.base?.[row.id]?.id ?? String(row.id)}
                  report={setMessage}
                  change={(text) =>
                    apply(
                      current.current!.rows.map((r) =>
                        r.id === row.id ? { ...r, text } : r,
                      ),
                    )
                  }
                />
              ) : (
                <button
                  className="preview-edit-text"
                  aria-label={`编辑第 ${i + 1} 段：${row.text || "空段落"}`}
                  onClick={event => {
                    const range = event.detail ? document.caretRangeFromPoint?.(event.clientX, event.clientY) : null;
                    caret.current = range?.startContainer === event.currentTarget.firstChild
                      ? Math.min(row.text.length, range.startOffset) + 1 : "end";
                    setActive(draft.base?.[row.id]?.id ?? String(row.id));
                  }}
                >
                  {canStructure ? info.body : row.text}
                </button>
              )}
            </div>
          );
        })}
        {draft && provider==="craft" && (draft.layoutVersion ?? 1)>=3 && draft.base && !draft.structureConflict &&
          !Object.keys(draft.conflicts ?? {}).length && <button type="button" className="preview-document-add"
            onClick={()=>{
              const d=current.current;
              if (!d || composing.current) return;
              const row:Row={id:allocateId(d.rows),text:"",group:0,blockStyle:"body",depth:0};
              apply([...d.rows,row]);
              activateRow(row,0);
            }}><Plus size={14}/>添加正文块</button>}
        </div>
      </fieldset>
      {!draft && readingBody}
    </section>
  );
}
