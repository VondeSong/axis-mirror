import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft, ChevronDown, ClipboardPaste, FilePlus2, Folder, FolderOpen, PanelLeft, PanelRight, Paperclip, Save, SaveAll, Search } from "lucide-react";
import AxisMarkdownEditor, { type AxisEditorHistorySlot } from "../AxisMarkdownEditor";
import { isAttachmentPasteSurface, listenForAttachmentPaste, type AttachmentPaste, type ClipboardFiles } from "../AxisAttachmentClipboard";
import { readClipboardFiles } from "./clipboardFiles";
import { useReadingAttachmentPaste } from "./useReadingAttachmentPaste";
import { appearanceStyle, useMarkdownAppearance } from "../AxisMarkdownAppearance";
import { nativeAxisAttachments, type AxisAttachmentBackend } from "../AxisAttachmentSource";
import axisIcon from "../../axis-editor-native/icons/icon.ico?url";
import { isAxisChildPageTarget, newAxisChildPageTarget, type AxisPageChoice, type AxisPageLinks } from "../AxisPageLinks";
import { startDraftSession, type DraftSession, type JournalDocument, type Recoverable } from "./drafts";
import { attachmentTarget, documentName, isChildFile, isDirty, layoutDocument, sourceInput, textareaValue, type DiskFile, type WorkingDocument } from "./document";
import { deferRecoveredAttachments, native, pageOwner, type WorkspaceFolder } from "./native";
import { folderName, NoteNavigator, noteTitle } from "./NoteNavigator";
import { containingDirectory, WorkspaceDirectory, type FolderView } from "./WorkspaceDirectory";
import "./editor.css";
import "./folderNavigation.css";

type PageAction = "choosePage" | { target: string; generation: number };
type Action = PageAction | { folder: string; relative: string } | "chooseFolder" | "back" | "new" | "open" | "save" | "saveAs" | "close" | "source" | "rich" | "read" | "recover" | "retryAttachments" | "discardDraft";
type Choice = { title: string; detail: string; options: { label: string; value: string }[] };
const cancel = { label: "取消", value: "cancel" };
const autoSaveDelay = 850;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const initialPositions = () => ({ rich: 0, read: 0, source: 0, start: 0, end: 0, direction: "none" as HTMLTextAreaElement["selectionDirection"] });
type Reader = { markdown: string; View: typeof import("../AxisMarkdownReading").default };
type PageFrame = { doc: WorkingDocument; positions: ReturnType<typeof initialPositions>; reader: Reader | null;
  history: AxisEditorHistorySlot; access: ReturnType<typeof deferRecoveredAttachments> | null; attachmentError: string; saveError: string };

function recoveredAccess(doc: WorkingDocument) {
  const needsAccess = (s: string) => /axis-(?:attachments|pages)/.test(s);
  return doc.file && (isChildFile(doc.file) || doc.importedPages?.length || needsAccess(doc.body.content) ||
    (doc.body.mode === "rich" && doc.body.rows.some(row => needsAccess(row.text)))) ? deferRecoveredAttachments() : null;
}

function Prompt({ choice, answer }: { choice: Choice; answer: (value: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLButtonElement>("button")?.focus();
    return () => el.close();
  }, [choice]);
  return <dialog ref={dialog} aria-labelledby="prompt-title" aria-describedby="prompt-detail"
    onCancel={event => { event.preventDefault(); answer("cancel"); }}>
    <h2 id="prompt-title">{choice.title}</h2>
    <p id="prompt-detail">{choice.detail}</p>
    <div className="dialog-actions">{choice.options.map(option =>
      <button key={option.value} onClick={() => answer(option.value)}>{option.label}</button>)}</div>
  </dialog>;
}

export default function App() {
  const [doc, setDoc] = useState<WorkingDocument | null>(null);
  const current = useRef(doc);
  const [generation, nextGeneration] = useState(0);
  const [busy, setBusy] = useState(true);
  const locked = useRef(true);
  const composing = useRef(false);
  const [error, setError] = useState("");
  const [autoSaveError, setAutoSaveError] = useState("");
  const autoSaveFailure = useRef("");
  const pendingAutoSave = useRef<Promise<boolean> | null>(null);
  const [storageError, setStorageError] = useState("");
  const [attachmentError, setAttachmentError] = useState("");
  const recoveryAccess = useRef<ReturnType<typeof deferRecoveredAttachments> | null>(null);
  const recoveredFiles = useRef(new Set<string>());
  const [drafts, setDrafts] = useState<Recoverable[]>([]);
  const journal = useRef<DraftSession | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const resolveChoice = useRef<((value: string) => void) | null>(null);
  const selectStart = useRef<number | undefined>(undefined);
  const workspace = useRef<HTMLElement>(null);
  const fileMenu = useRef<HTMLDetailsElement>(null);
  const [inspectorHost, setInspectorHost] = useState<HTMLDivElement | null>(null);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [appearance, setAppearance] = useMarkdownAppearance();
  const [compact, setCompact] = useState(() => window.matchMedia?.("(max-width: 860px)").matches ?? false);
  const [drawer, setDrawer] = useState<"left" | "right" | null>(null);
  const [folderRoot, setFolderRoot] = useState<WorkspaceFolder | null>(null);
  const crumbTrail = useRef<HTMLSpanElement>(null);
  const [folderView, setFolderView] = useState<FolderView | null>(null);
  function browseFolder(relative: string | null, search = false) {
    setFolderView({ relative, search });
    if (compact) setDrawer("left");
    else setLeftOpen(true);
  }
  const [reader, setReader] = useState<Reader | null>(null);
  const reading = reader?.markdown ?? null;
  const positions = useRef(initialPositions());
  const history = useRef<AxisEditorHistorySlot>({});
  const parents = useRef<PageFrame[]>([]);
  const readingAnchor = useRef<{ element: HTMLElement; top: number } | null>(null);
  const attachmentPicker = useRef<HTMLInputElement>(null);
  const pasteIntoEditor = useRef<AttachmentPaste | null>(null);
  const readingPaste = useReadingAttachmentPaste(doc, reading, generation, pasteIntoEditor, body => {
    const active = current.current!;
    rememberPosition();
    flushSync(() => {
      if (body !== active.body) edit({ ...active, body });
      setError("");
      setReader(null);
      setDrawer(null);
    });
    focusWorkspace();
  }, setError);
  const importing = useRef<Promise<void> | null>(null);
  const dispatch = useRef<(action: Action) => void>(() => {});
  const pageAction = useRef<(action: PageAction) => Promise<AxisPageChoice | null>>(async () => null);
  const dirty = !!doc && isDirty(doc);
  function focusWorkspace() {
    workspace.current?.querySelector<HTMLElement>('.axis-reading-page, .page:not([hidden]) .ProseMirror, .source-page:not([hidden]) textarea')?.focus({ preventScroll: true });
  }
  function rememberPosition() {
    const source = workspace.current?.querySelector<HTMLTextAreaElement>(".source-page:not([hidden]) textarea");
    if (source) Object.assign(positions.current, { source: source.scrollTop, start: source.selectionStart,
      end: source.selectionEnd, direction: source.selectionDirection });
    else positions.current[reading === null ? "rich" : "read"] = workspace.current?.scrollTop ?? 0;
  }
  function resetPosition() {
    positions.current = initialPositions();
    if (workspace.current) workspace.current.scrollTop = 0;
    setReader(null);
    setDrawer(null);
  }

  function assign(next: WorkingDocument) {
    current.current = next;
    setDoc(next);
  }
  function snapshot(active: WorkingDocument, stack = parents.current): JournalDocument | null {
    if (!stack.length) return isDirty(active) || active.draftId ? active : null;
    const ancestors = stack.map(frame => frame.doc);
    return [active, ...ancestors].some(page => isDirty(page) || page.draftId) ? { ...active, parents: ancestors } : null;
  }
  function edit(next: WorkingDocument) {
    assign(next);
    if (journal.current) void journal.current.change(snapshot(next))
      .then(() => setStorageError(""), e => setStorageError("无法保存恢复草稿，建议先保存文件。" + message(e)));
  }
  function ask(prompt: Choice) {
    setChoice(prompt);
    return new Promise<string>(resolve => { resolveChoice.current = resolve; });
  }
  function answer(value: string) {
    setChoice(null);
    resolveChoice.current?.(value);
    resolveChoice.current = null;
  }
  async function refreshDrafts() {
    if (journal.current) setDrafts(await journal.current.list());
  }
  async function cleanupAttachments() {
    try { await journal.current?.cleanup(native.discardAttachments); }
    catch (e) { setStorageError("暂存附件清理失败，将在下次打开时重试。" + message(e)); }
  }
  async function prepareDraftTarget() {
    const active = current.current;
    if (!active) return null;
    const target = attachmentTarget(active);
    if (target) return target;
    if (!journal.current) throw Error("草稿存储不可用。请先保存这份笔记。");
    const draftId = crypto.randomUUID();
    assign({ ...active, draftId });
    try {
      // Commit ownership before creating a child or importing bytes under an untitled note.
      await journal.current.change(snapshot(current.current!));
    } catch (e) {
      if (current.current?.draftId === draftId) edit({ ...current.current, draftId: undefined });
      throw e;
    }
    return { draftId };
  }
  const attachmentBackend: AxisAttachmentBackend = {
    ...nativeAxisAttachments,
    async importFile(target, file) {
      const added = await nativeAxisAttachments.importFile(target, file);
      const active = current.current;
      if ("draftId" in target && active?.draftId === target.draftId && !active.importedHrefs?.includes(added.href)) {
        // Undo can remove the last reference and redo it after the first save.
        edit({ ...active, importedHrefs: [...active.importedHrefs ?? [], added.href] });
      }
      return added;
    },
  };
  function finishAttachmentRecovery(file: DiskFile | null) {
    recoveryAccess.current?.finish(file);
    recoveryAccess.current = null;
    setAttachmentError("");
  }
  function forgetParents() {
    for (const frame of parents.current) frame.access?.finish(null);
    parents.current = [];
  }
  function showAutoSaveError(detail: string) {
    autoSaveFailure.current = detail;
    setAutoSaveError(detail);
  }
  async function allowRecoveredAttachments(restored: WorkingDocument) {
    if (!restored.file || !recoveryAccess.current) return;
    try {
      const content = await native.serialize(restored, true);
      await native.recoverAttachmentAccess(restored.file, content, restored.importedPages);
      finishAttachmentRecovery(restored.file);
    } catch (e) {
      const detail = message(e);
      setAttachmentError("文字草稿已恢复。暂时无法读取附件。" + (detail.startsWith("CONFLICT:") ?
        "原笔记已变更、移动或被占用。请确认原笔记的位置和版本后重试。" : detail));
    }
  }
  async function openFile(file: DiskFile | null) {
    const content = file?.content ?? "";
    const next = await layoutDocument(file, content, native.layout);
    await journal.current?.change(null);
    finishAttachmentRecovery(null);
    forgetParents();
    recoveredFiles.current.clear();
    showAutoSaveError("");
    history.current = {};
    assign(next);
    resetPosition();
    nextGeneration(n => n + 1);
    await cleanupAttachments();
  }
  async function save(as = false, automatic = false): Promise<boolean> {
    const active = current.current!;
    if (!as && active.file && !isDirty(active) && !recoveredFiles.current.has(active.file.path)) return true;
    const content = await native.serialize(active);
    let saved: DiskFile | null;
    try {
      saved = as || !active.file ? await native.saveAs(active, content, false) : await native.save(active.file, content, automatic);
    } catch (e) {
      if (automatic || !message(e).startsWith("CONFLICT:")) throw e;
      const result = await ask({ title: "无法安全写回原文件", detail: "原文件可能已更改或被占用。当前编辑已保留，可以另存一份副本。",
        options: [{ label: "继续编辑", value: "cancel" }, { label: "另存副本", value: "copy" }] });
      if (result !== "copy") return false;
      saved = await native.saveAs(active, content, true);
    }
    if (!saved) return false;
    showAutoSaveError("");
    recoveredFiles.current.delete(saved.path);
    finishAttachmentRecovery(saved);
    // Native row IDs refer to byte offsets in the opened Markdown. Keep that
    // baseline for this editing session so a save preserves selection and undo.
    const latest = current.current!;
    const latestBody = latest.body;
    const next: WorkingDocument = { file: saved, ...(latest.importedPages ? { importedPages: latest.importedPages } : {}), body: active.body.mode === "rich" && latestBody.mode === "rich"
      ? { ...latestBody, savedRows: active.body.rows, savedTitle: active.body.title }
      : latestBody === active.body ? { mode: "source", content: saved.content } : latestBody };
    assign(next);
    try { await journal.current?.change(snapshot(next)); }
    catch (e) { setStorageError("文件已保存，恢复草稿未能清除。" + message(e)); }
    if (active.draftId) await cleanupAttachments();
    return true;
  }
  function canAutoSave(active: WorkingDocument | null) {
    return !!active?.file && !autoSaveFailure.current && !recoveredFiles.current.has(active.file.path);
  }
  async function saveAutomatically() {
    try {
      return await save(false, true);
    } catch (e) {
      const detail = message(e);
      showAutoSaveError(detail.startsWith("CONFLICT:")
        ? "原文件已有变化，自动保存已暂停。当前更改仍在草稿中。"
        : "自动保存失败，当前更改已保留。" + detail);
      return false;
    }
  }
  useEffect(() => {
    if (busy || !dirty || !canAutoSave(doc)) return;
    let timer: ReturnType<typeof setTimeout>;
    function flush() {
      if (locked.current || current.current !== doc || !canAutoSave(doc)) return;
      if (composing.current || importing.current || readingPaste.pending.current || pendingAutoSave.current) {
        timer = setTimeout(flush, autoSaveDelay);
        return;
      }
      const task = saveAutomatically();
      pendingAutoSave.current = task;
      void task.finally(() => { pendingAutoSave.current = null; });
    }
    timer = setTimeout(flush, autoSaveDelay);
    return () => clearTimeout(timer);
  }, [doc, dirty, busy]);
  async function enterChild(active: WorkingDocument, target: string) {
    if (canAutoSave(active) && isDirty(active) && !await saveAutomatically()) return;
    let owner = pageOwner(current.current);
    if (!owner) {
      await prepareDraftTarget();
      owner = pageOwner(current.current);
    }
    if (!owner) throw Error("无法为这份草稿打开子页。");
    const file = await native.openChild(owner, target);
    recoveredFiles.current.delete(file.path);
    const child = await layoutDocument(file, file.content, native.layout);
    const source = current.current!;
    const parent = source.importedPages?.includes(target) ? source : { ...source, importedPages: [...source.importedPages ?? [], target] };
    rememberPosition();
    const stack = [...parents.current, { doc: parent, positions: positions.current, reader, history: history.current,
      access: recoveryAccess.current, attachmentError, saveError: autoSaveFailure.current }];
    await journal.current?.change(snapshot(child, stack));
    parents.current = stack;
    recoveryAccess.current = null;
    setAttachmentError("");
    showAutoSaveError("");
    history.current = {};
    assign(child);
    resetPosition();
    nextGeneration(n => n + 1);
  }
  async function returnToParent() {
    const parent = parents.current[parents.current.length - 1];
    if (!parent || (isDirty(current.current!) && !await save())) return false;
    const stack = parents.current.slice(0, -1);
    await journal.current?.change(snapshot(parent.doc, stack));
    finishAttachmentRecovery(null);
    parents.current = stack;
    history.current = parent.history;
    positions.current = parent.positions;
    recoveryAccess.current = parent.access;
    setAttachmentError(parent.attachmentError);
    showAutoSaveError(parent.saveError);
    assign(parent.doc);
    setReader(parent.reader);
    setDrawer(null);
    nextGeneration(n => n + 1);
    if (parent.access && !parent.attachmentError) await allowRecoveredAttachments(parent.doc);
    return true;
  }
  async function canLeave() {
    if (canAutoSave(current.current) && isDirty(current.current!)) await saveAutomatically();
    if (parents.current.length && current.current) {
      const dirty = [...parents.current.map(frame => frame.doc), current.current].filter(isDirty);
      if (!dirty.length) return true;
      const result = await ask({ title: "要保存未保存的页面吗？", detail: dirty.map(page => "「" + documentName(page) + "」").join("、"),
        options: [cancel, { label: "放弃更改", value: "discard" }, { label: "保存", value: "save" }] });
      if (result !== "save") return result === "discard";
      while (parents.current.length) if (!await returnToParent()) return false;
      return !isDirty(current.current!) || await save();
    }
    if (!current.current || !isDirty(current.current)) return true;
    const result = await ask({ title: "要保存对「" + documentName(current.current) + "」的更改吗？",
      detail: "选择放弃后，本次未保存的编辑将被清除。", options: [cancel, { label: "放弃更改", value: "discard" }, { label: "保存", value: "save" }] });
    return result === "discard" || (result === "save" && await save());
  }
  async function run(action: Action, candidate?: Recoverable): Promise<AxisPageChoice | null> {
    if (locked.current || composing.current) return null;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      // Flush pending browser input before reading the ProseMirror model.
      if (document.activeElement instanceof HTMLElement && workspace.current?.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      await Promise.resolve();
      await readingPaste.pending.current;
      await importing.current;
      await pendingAutoSave.current;
      const active = current.current;
      if (action === "chooseFolder") {
        const chosen = await native.chooseFolder();
        if (chosen) {
          setFolderRoot(chosen);
          browseFolder("");
        }
      } else if (typeof action === "object" && "folder" in action) {
        if (action.folder !== folderRoot?.path) return null;
        const file = await native.openFolderDocument(action.folder, action.relative);
        if (file.path !== active?.file?.path && await canLeave() && file.path !== current.current?.file?.path) await openFile(file);
      } else if (action === "choosePage") {
        if (!active || (!active.file && !await save(true))) return null;
        const file = current.current?.file;
        return file ? await native.choosePage(file.path) : null;
      } else if (action === "back") {
        await returnToParent();
      } else if (typeof action === "object") {
        if (!active || action.generation !== generation) return null;
        if (isAxisChildPageTarget(action.target)) {
          await enterChild(active, action.target);
          return null;
        }
        if (!active.file && !await save(true)) return null;
        const source = current.current?.file;
        if (!source) return null;
        // Locate the target before asking to leave, so a missing or cancelled
        // page never consumes the current draft or triggers an unwanted save.
        const file = await native.openPage(source.path, action.target);
        if (!file || file.path === source.path || !await canLeave()) return null;
        // A conflict can be saved as a copy over the destination in the meantime.
        if (file.path !== current.current?.file?.path) await openFile(file);
      } else if (action === "save" || action === "saveAs") {
        if (active) await save(action === "saveAs");
      } else if (action === "retryAttachments") {
        if (active) await allowRecoveredAttachments(active);
      } else if (action === "read" || action === "rich" || action === "source") {
        if (!active || (reading === null ? active.body.mode : "read") === action) return null;
        rememberPosition();
        setDrawer(null);
        if (action === "read") {
          const [markdown, module] = await Promise.all([native.serialize(active, true), import("../AxisMarkdownReading")]);
          setReader({ markdown, View: module.default });
          return null;
        }
        if (active.body.mode === action) { setReader(null); return null; }
        const content = await native.serialize(active, true);
        const body = action === "rich" ? (await layoutDocument(active.file, content, native.layout)).body :
          { mode: "source" as const, content };
        edit({ ...active, body });
        setReader(null);
      } else if (action === "discardDraft" && candidate) {
        const confirmed = await ask({ title: "删除「" + candidate.name + "」的恢复草稿？",
          detail: "此操作将永久删除这份未保存的草稿。", options: [cancel, { label: "删除草稿", value: "delete" }] });
        if (confirmed === "delete") {
          await journal.current?.recover(candidate.owner, true);
          await cleanupAttachments();
          await refreshDrafts();
        }
      } else if (await canLeave()) {
        if (action === "new") await openFile(null);
        else if (action === "open") {
          const file = await native.open();
          if (file) await openFile(file);
        } else if (action === "close") {
          // Keep the editing state intact if the OS refuses to close.
          await journal.current?.change(null);
          try { await native.destroy(parents.current[0]?.doc.draftId ?? current.current?.draftId); }
          catch (e) {
            if (current.current) await journal.current?.change(snapshot(current.current));
            throw e;
          }
        } else if (action === "recover" && candidate && journal.current) {
          const record: JournalDocument | null = await journal.current.recover(candidate.owner);
          if (record) {
            const { parents: ancestors = [], ...restored } = record;
            finishAttachmentRecovery(null);
            forgetParents();
            showAutoSaveError("");
            recoveredFiles.current = new Set([...ancestors, restored].flatMap(page => page.file ? [page.file.path] : []));
            if (restored.body.mode === "rich") restored.body.layoutVersion ??= 4;
            parents.current = ancestors.map(doc => ({ doc, positions: initialPositions(), reader: null, history: {},
              access: recoveredAccess(doc), attachmentError: "", saveError: "" }));
            history.current = {};
            recoveryAccess.current = recoveredAccess(restored);
            assign(restored);
            resetPosition();
            nextGeneration(n => n + 1);
            await allowRecoveredAttachments(restored);
            await cleanupAttachments();
          } else setError("这份草稿已在其他窗口处理。");
          await refreshDrafts();
        }
      }
    } catch (e) {
      const detail = message(e);
      const richError = typeof action === "string" && action !== "choosePage" &&
        /Markdown|只读块|受保护|段落/.test(detail) && current.current?.body.mode === "rich";
      setError(richError ? detail + (action === "source" || action === "read" ?
        "。当前编辑已保留，可撤销最近的段落调整后重试。" : "。可以切换到源码继续编辑。") : detail);
    } finally {
      locked.current = false;
      setBusy(false);
      requestAnimationFrame(focusWorkspace);
    }
    return null;
  }
  dispatch.current = action => { void run(action); };
  pageAction.current = action => run(action);
  const pageSource = doc?.file?.path;
  const pageVersion = doc?.file?.version;
  const draftId = doc?.draftId;
  const pages = useMemo<AxisPageLinks>(() => {
    const access = recoveryAccess.current;
    return {
      createChild: newAxisChildPageTarget,
      choose: () => pageAction.current("choosePage"),
      resolve: async target => {
        // The native recovery prompt also covers local child previews. Old rows may
        // still be waiting when the user leaves or saves the recovery as another file.
        if (access && (await access.permission)?.path !== pageSource) return null;
        if (isAxisChildPageTarget(target)) {
          const owner = pageSource && pageVersion ? { path: pageSource, expectedVersion: pageVersion } : draftId ? { draftId } : null;
          return owner ? native.resolveChild(owner, target) : null;
        }
        return pageSource ? native.resolvePage(pageSource, target) : null;
      },
      open: async target => { await pageAction.current({ generation, target }); },
    };
  }, [pageSource, pageVersion, draftId, generation]);

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    async function initialize() {
      try {
        unlisten = await native.onClose(() => dispatch.current("close"));
        if (!alive) { unlisten(); return; }
        try {
          const session = await startDraftSession();
          if (!alive) { session.close(); return; }
          journal.current = session;
          await refreshDrafts();
        } catch (e) { setStorageError("此窗口暂时无法保存恢复草稿。" + message(e)); }
        let file = null;
        try { file = await native.startup(); } catch (e) { setError(message(e)); }
        if (alive) await openFile(file);
      } catch (e) {
        if (alive) setError("无法初始化编辑器。" + message(e));
      } finally {
        if (alive) { locked.current = false; setBusy(false); }
      }
    }
    void initialize();
    function key(event: KeyboardEvent) {
      if (event.isComposing || event.altKey || !event.ctrlKey) return;
      const shortcuts: Record<string, Action> = { n: "new", o: "open", s: event.shiftKey ? "saveAs" : "save", w: "close" };
      const action = shortcuts[event.key.toLowerCase()];
      if (action) { event.preventDefault(); if (!event.repeat) dispatch.current(action); }
    }
    const focus = () => { if (alive) void refreshDrafts().catch(e => setStorageError(message(e))); };
    window.addEventListener("keydown", key, true);
    window.addEventListener("focus", focus);
    return () => {
      alive = false;
      unlisten?.();
      journal.current?.close();
      journal.current = null;
      recoveryAccess.current?.finish(null);
      recoveryAccess.current = null;
      forgetParents();
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("focus", focus);
    };
  }, []);
  const name = documentName(doc);
  const mode = reading === null ? doc?.body.mode : "read";
  function pasteClipboard(source: ClipboardFiles, target: EventTarget | null, explicit = false) {
    if (locked.current || attachmentError || !doc) return false;
    if (mode === "rich") return pasteIntoEditor.current?.(source, "caret", explicit) ?? false;
    return readingPaste.paste(source, target, explicit);
  }
  const pasteHost = useRef(pasteClipboard);
  pasteHost.current = pasteClipboard;
  useEffect(() => listenForAttachmentPaste(
    target => !locked.current && isAttachmentPasteSurface(target),
    (files, target) => pasteHost.current(files, target), readClipboardFiles), []);
  const pasteButton = () => { pasteClipboard(readClipboardFiles, null, true); };
  const showLeft = compact ? drawer === "left" : leftOpen;
  const showRight = mode === "rich" && (compact ? drawer === "right" : rightOpen);
  function togglePanel(side: "left" | "right") {
    if (compact) { setDrawer(value => value === side ? null : side); return; }
    const main = workspace.current;
    if (main && main.scrollTop > 0) {
      const rect = main.getBoundingClientRect();
      const element = document.elementFromPoint?.(rect.left + rect.width / 2, rect.top + 12)
        ?.closest<HTMLElement>("[data-row-id], [data-axis-source-line]");
      if (element && main.contains(element)) readingAnchor.current = { element, top: element.getBoundingClientRect().top };
    }
    if (side === "left") setLeftOpen(value => !value);
    else setRightOpen(value => !value);
  }
  useLayoutEffect(() => {
    const anchor = readingAnchor.current;
    if (anchor && workspace.current?.contains(anchor.element)) {
      workspace.current.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
    }
    readingAnchor.current = null;
  }, [showLeft, showRight]);
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 860px)");
    const resize = () => { setCompact(media.matches); setDrawer(null); };
    const dismiss = (event: PointerEvent) => {
      if (fileMenu.current && !fileMenu.current.contains(event.target as Node)) fileMenu.current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (fileMenu.current?.open) { fileMenu.current.open = false; fileMenu.current.querySelector("summary")?.focus(); }
      setDrawer(null);
    };
    media?.addEventListener("change", resize);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      media?.removeEventListener("change", resize);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  useLayoutEffect(() => {
    const main = workspace.current;
    if (!main) return;
    const source = main.querySelector<HTMLTextAreaElement>(".source-page:not([hidden]) textarea");
    if (source) {
      source.setSelectionRange(positions.current.start, positions.current.end, positions.current.direction);
      source.scrollTop = positions.current.source;
    } else main.scrollTop = positions.current[mode === "read" ? "read" : "rich"];
  }, [mode, generation]);
  useEffect(() => { document.title = (dirty ? "* " : "") + name + " — Axis Editor";
    void native.title(document.title).catch(() => {}); }, [dirty, name]);
  useEffect(() => {
    if (!busy) focusWorkspace();
  }, [generation, busy]);
  const parent = parents.current[parents.current.length - 1];
  const owner = parents.current[0]?.doc ?? doc;
  const ownerPath = owner?.file?.path;
  const currentDir = containingDirectory(folderRoot, ownerPath);
  const rootCrumb = folderRoot && (currentDir !== null || !ownerPath) ? folderRoot : null;
  const crumbs = rootCrumb ? [rootCrumb.name, ...(currentDir ? currentDir.split("/") : [])] :
    ownerPath && !parent ? [folderName(ownerPath)].filter(Boolean) : [];
  useLayoutEffect(() => {
    const trail = crumbTrail.current;
    if (!trail) return;
    const revealCurrent = () => {
      const focused = trail.querySelector<HTMLButtonElement>("button:focus-visible");
      if (focused) focused.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
      else trail.scrollLeft = trail.scrollWidth;
    };
    revealCurrent();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealCurrent);
    observer.observe(trail);
    return () => observer.disconnect();
  }, [ownerPath, rootCrumb?.path, name]);
  function openBreadcrumbSearch() {
    if (!ownerPath && !folderRoot) { void run("chooseFolder"); return; }
    browseFolder(rootCrumb ? currentDir ?? "" : null, true);
  }
  return <div className="window axis-editor-window" data-left={showLeft} data-right={showRight}>
    <header className="toolbar" aria-label="文件操作">
      <div className="axis-top-left">
        <details ref={fileMenu} className="axis-file-menu">
          <summary aria-label="文件菜单" title="文件菜单"><span aria-hidden="true" style={{ backgroundImage: "url(" + axisIcon + ")" }} /></summary>
          <div className="file-actions" onClick={() => { if (fileMenu.current) fileMenu.current.open = false; }}>
            <button title="新建 (Ctrl+N)" disabled={busy} onClick={() => void run("new")}><FilePlus2 />新建</button>
            <button title="打开 (Ctrl+O)" disabled={busy} onClick={() => void run("open")}><FolderOpen />打开</button>
            <button disabled={busy} onClick={() => void run("chooseFolder")}><Folder />打开文件夹</button>
            <button title="另存为 (Ctrl+Shift+S)" disabled={busy || !doc} onClick={() => void run("saveAs")}><SaveAll />另存为</button>
            {mode === "rich" && <button disabled={busy || !!attachmentError} onClick={() => attachmentPicker.current?.click()}><Paperclip />从文件选择附件</button>}
          </div>
        </details>
        <button className="axis-panel-button" aria-label="笔记导航" title="笔记导航" aria-expanded={showLeft} aria-controls="axis-note-nav"
          onMouseDown={event => event.preventDefault()} onClick={() => togglePanel("left")}><PanelLeft /><ChevronDown /></button>
        {(mode === "rich" || mode === "read") && <button type="button" disabled={busy || !!attachmentError}
          title={mode === "read" ? "切换到编辑，在文末粘贴剪贴板中的图片或文件" : "在光标处粘贴剪贴板中的图片或文件"}
          onMouseDown={event => event.preventDefault()} onClick={pasteButton}><ClipboardPaste /><span>粘贴附件</span></button>}
      </div>
      <nav className="axis-breadcrumb" aria-label="文档路径">
        <button className="axis-crumb-find" type="button" aria-label="搜索文件夹" title="搜索文件夹" disabled={busy} onClick={openBreadcrumbSearch}><Search /></button>
        <span ref={crumbTrail} className="axis-crumb-trail" onFocus={event => {
          if (event.target.matches("button:focus-visible")) {
            event.target.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
          }
        }}>
          {crumbs.map((label, i) => <span key={i} className="axis-crumb">
            <button type="button" title={label} disabled={busy} onClick={() => browseFolder(rootCrumb ? crumbs.slice(1, i + 1).join("/") : null)}>
              {i === 0 && <Folder aria-hidden="true" />}<span>{label}</span></button><i aria-hidden="true">/</i></span>)}
          {parent && <><button type="button" className="axis-parent-link" aria-label="返回父页"
            title={"返回「" + noteTitle(documentName(parent.doc)) + "」"} disabled={busy}
            onClick={() => void run("back")}><ArrowLeft /><span>{noteTitle(documentName(parent.doc))}</span></button><i aria-hidden="true">/</i></>}
          <button className="axis-crumb-current" type="button" title={doc?.file?.path ?? name} aria-current="page" disabled={busy}
            onClick={openBreadcrumbSearch}><strong>{noteTitle(name)}</strong></button>
        </span>
      </nav>
      <div className="axis-top-right">
        <div className="mode-switch" role="group" aria-label="编辑模式">
          <button aria-pressed={mode === "read"} disabled={busy || !doc} onClick={() => void run("read")}>阅读</button>
          <button aria-pressed={mode === "rich"} disabled={busy || !doc} onClick={() => void run("rich")}>编辑</button>
          <button aria-pressed={mode === "source"} disabled={busy || !doc} onClick={() => void run("source")}>源码</button>
        </div>
        {doc && (!doc.file || recoveredFiles.current.has(doc.file.path)) &&
          <button className="axis-save" title={doc.file ? "保存恢复的草稿" : "选择保存位置 (Ctrl+S)"}
            aria-label={doc.file ? "保存恢复的草稿" : "选择保存位置"} disabled={busy} onClick={() => void run("save")}>
            <Save />{dirty && <i aria-hidden="true" />}</button>}
        <button className="axis-panel-button" aria-label="编辑工具" title="编辑工具" disabled={mode !== "rich"} aria-controls="axis-inspector"
          aria-expanded={showRight} onMouseDown={event => event.preventDefault()} onClick={() => togglePanel("right")}><PanelRight /><ChevronDown /></button>
      </div>
    </header>
    {(error || storageError) && <div className="alert" role="alert">{[error, storageError].filter(Boolean).join(" ")}</div>}
    {autoSaveError && <div className="alert" role="alert">{autoSaveError}{" "}
      <button disabled={busy} onClick={() => void run("save")}>处理保存</button></div>}
    {attachmentError && <div className="alert" role="alert">{attachmentError}{" "}
      <button disabled={busy} onClick={() => void run("retryAttachments")}>重试读取附件</button></div>}
    {drafts.length > 0 && <aside className="recovery" aria-label="可恢复的草稿">{drafts.map(item =>
      <div className="draft" key={item.owner}><span title={item.name}>未保存的草稿 · <strong>{item.name}</strong></span>
        <time dateTime={new Date(item.updated).toISOString()}>{new Date(item.updated).toLocaleString("zh-CN")}</time>
        <button disabled={busy} onClick={() => void run("recover", item)}>恢复</button>
        <button disabled={busy} onClick={() => void run("discardDraft", item)}>删除</button>
      </div>)}</aside>}
    <div className="axis-editor-workspace">
    <NoteNavigator doc={doc} reading={reading} dirty={dirty} busy={busy} hidden={!showLeft} workspace={workspace}
      waitingToSave={dirty && canAutoSave(doc)}
      directory={folderView && <WorkspaceDirectory root={folderRoot} view={folderView} path={doc?.file?.path}
        choose={() => void run("chooseFolder")} navigate={relative => browseFolder(relative)}
        open={target => { if (folderRoot && folderView.relative !== null) void run({ folder: folderRoot.path, relative: target });
          else void run({ generation, target }); }} />}
      showDirectory={() => browseFolder(folderRoot ? currentDir ?? "" : null)} showOutline={() => setFolderView(null)}
      onJump={() => { if (compact) { setDrawer(null); requestAnimationFrame(focusWorkspace); } }} />
    {compact && drawer && <button className="axis-drawer-shade" aria-label="收起侧栏" onClick={() => setDrawer(null)} />}
    <main className="axis-scroll" ref={workspace} style={appearanceStyle(appearance)} data-wide={appearance.wide}
      inert={busy || (compact && !!drawer)} onCompositionStartCapture={() => { composing.current = true; }}
      onCompositionEndCapture={() => { composing.current = false; }}>
      {doc && <div className={"page " + (doc.body.mode === "rich" ? "rich-page" : "source-page")} key={generation} hidden={reading !== null}
        data-child-page={doc.body.mode === "rich" && doc.body.title !== undefined || undefined}>
        {doc.body.mode === "rich" ? <>
          {doc.body.title !== undefined && <input className="axis-child-title" type="text" aria-label="页面标题" placeholder="页面标题"
            value={doc.body.title} onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); focusWorkspace(); }
            }} onChange={event => {
              const active = current.current;
              if (active?.body.mode === "rich") edit({ ...active, body: { ...active.body, title: event.target.value } });
            }} />}
          <AxisMarkdownEditor appendOnPaperClick blockSelection clipboardSource={doc.body.content}
            documentKey={String(generation)} sourceVersion={doc.file?.version ?? "new"} historySlot={history.current}
            attachmentPaste={pasteIntoEditor} onPasteClipboard={attachmentError ? undefined : pasteButton}
            sidebarHost={inspectorHost} documentTitle={noteTitle(name)} layoutVersion={doc.body.layoutVersion ?? 4} pages={pages}
            appearance={appearance} onAppearanceChange={setAppearance}
            attachments={{
              picker: attachmentPicker, pending: importing, backend: recoveryAccess.current?.backend ?? attachmentBackend,
              target: () => attachmentTarget(current.current),
              prepare: prepareDraftTarget,
            }}
            rows={doc.body.rows} onChange={rows => {
              const active = current.current;
              if (active?.body.mode === "rich") edit({ ...active, body: { ...active.body, rows } });
            }} />
        </> : <textarea aria-label="Markdown 源码" spellCheck={false} placeholder="输入 Markdown…"
            value={textareaValue(doc.body.content)}
            onSelect={e => { selectStart.current = e.currentTarget.selectionStart; }}
            onBeforeInput={e => { selectStart.current = e.currentTarget.selectionStart; }}
            onChange={e => {
              const active = current.current;
              if (active?.body.mode !== "source") return;
              // Backspace collapses the caret before the deleted characters.
              // Adjacent blank lines can have different original line endings.
              const type = (e.nativeEvent as InputEvent).inputType ?? "";
              const start = type.startsWith("delete") ? e.target.selectionStart : selectStart.current;
              const content = sourceInput(active.body.content, e.target.value, active.file?.content ?? "", start);
              selectStart.current = e.target.selectionStart;
              edit({ ...active, body: { mode: "source", content } });
            }} />}
      </div>}
      {doc && reader && <div className="axis-reading-page" tabIndex={0} aria-label="阅读正文">
        <reader.View markdown={reader.markdown} title={noteTitle(name)} pages={pages}
          attachmentTarget={attachmentTarget(doc) ?? undefined}
          attachmentBackend={recoveryAccess.current?.backend ?? nativeAxisAttachments} />
      </div>}
    </main>
    <div ref={setInspectorHost} id="axis-inspector" className="axis-inspector" hidden={!showRight} inert={busy} />
    </div>
    {choice && <Prompt choice={choice} answer={answer} />}
  </div>;
}
