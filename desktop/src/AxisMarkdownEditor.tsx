import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import AxisPageMenu from "./AxisPageMenu";
import { insertDividers } from "./AxisMarkdownDivider";
import AxisProtectedMarkdown from "./AxisProtectedMarkdown";
import { changeBlock, editSidebarBlock, formatSelectedBlocks, replacement, selectedBlock, sidebarFormat, styleSelection, type AxisBlockAnchor } from "./AxisMarkdownCommands";
import { installRowDrag, rowGrip, stepRow } from "./AxisMarkdownRowDrag";
import { blockSelectionPlugin } from "./AxisMarkdownBlockSelection";
import AxisMarkdownSidebar, { AxisPageTargetForm, axisToolMime, parseAxisToolPayload, type AxisSidebarAction } from "./AxisMarkdownSidebar";
import { appearanceStyle, useMarkdownAppearance, type MarkdownAppearance } from "./AxisMarkdownAppearance";
import { blankTable } from "./AxisMarkdownStructure";
import AxisStructuredBlock from "./AxisStructuredBlock";
import AxisMarkdownPageRow from "./AxisMarkdownPageRow";
import AxisWebLinkCard from "./AxisWebLinkCard";
import { parseAxisWebLink } from "./AxisWebLink";
import type { AxisPageChoice, AxisPageLinks } from "./AxisPageLinks";
import { attachmentInsertionRow, createMarkdownAttachments } from "./AxisMarkdownAttachments";
import { isAttachmentPasteSurface, type AttachmentPaste, type AttachmentPasteRef } from "./AxisAttachmentClipboard";
import type { AxisAttachmentOptions } from "./AxisAttachmentSource";
import { Fragment, Slice, type Node as DocNode } from "@tiptap/pm/model";
import { AllSelection, EditorState, NodeSelection, Plugin, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";
import { keymap } from "@tiptap/pm/keymap";
import { ReplaceStep } from "@tiptap/pm/transform";
import { baseKeymap } from "@tiptap/pm/commands";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { markdownSchema, markdownNode, markdownNodeForVersion, markdownRow, markdownRows, parseMarkdownPageLink, protectedMarkdown, protectRows } from "./AxisMarkdownModel";
import { blockTypes, sibling, type BlockType } from "./PreviewBlockOperations";
import type { Row } from "./PreviewEditSync";
import "./AxisMarkdownEditor.css";

export interface AxisEditorHistorySlot { state?: EditorState }
export interface AxisMarkdownEditorProps {
  appendOnPaperClick?: boolean;
  blockSelection?: boolean;
  clipboardSource?: string;
  historySlot?: AxisEditorHistorySlot;
  layoutVersion?: number;
  appearance?: MarkdownAppearance;
  onAppearanceChange?: (appearance: MarkdownAppearance) => void;
  extendedMarkdown?: boolean;
  documentTitle?: string;
  /** The standalone window owns the inspector column. Embedded previews keep it alongside the editor. */
  sidebarHost?: HTMLElement | null;
  pages?: AxisPageLinks;
  attachments?: AxisAttachmentOptions;
  attachmentPaste?: AttachmentPasteRef;
  onPasteClipboard?: () => void;
  rows: Row[];
  documentKey: string;
  sourceVersion?: string;
  initialRowId?: number;
  initialOffset?: number;
  renderProtected?: (row: Row) => ReactNode;
  onChange: (rows: Row[]) => void;
}
// Portals retain the same immutable rows between edits in a writable paragraph.
// Keep the Markdown parsers out of the host's per-keystroke React render.
const ProtectedBlocks = memo(function ProtectedBlocks({ blocks, render }: {
  blocks: { dom: HTMLElement; row: Row }[];
  render: AxisMarkdownEditorProps["renderProtected"];
}) {
  return blocks.map(({ dom, row }) => createPortal(
    render ? render({ ...row, text: protectedMarkdown(row.text) }) :
      <AxisProtectedMarkdown source={protectedMarkdown(row.text, true)} />,
    dom, String(row.id)));
});
function cursor(doc: DocNode, id: number | undefined, offset: number, fallback: number) {
  let result = Math.min(fallback, doc.content.size);
  doc.forEach((node, pos) => {
    if (node.isTextblock && node.attrs.row.id === id) result = pos + 1 + Math.min(node.content.size, Math.max(0, offset));
  });
  return Selection.near(doc.resolve(result));
}
// A native byte offset may belong to a different paragraph after a save.
function matchingRow(before: Row[], after: Row[], index: number) {
  const row = before[index];
  if (!row) return -1;
  const matches = (candidate: Row) => candidate.text === row.text && (candidate.group === null) === (row.group === null);
  if (before.length === after.length && before.every((r, i) => r.text === after[i].text &&
      (r.group === null) === (after[i].group === null))) return index;
  if (before.filter(matches).length !== 1) return -1;
  const found = after.findIndex(matches);
  return found >= 0 && !after.slice(found + 1).some(matches) ? found : -1;
}
// A pasted link may join text on either side of the caret. Inspect the finished
// paragraph before promoting standalone Markdown to a block.
function formatPastedBlocks(tr: Transaction) {
  const blocks: { pos: number; size: number; block: DocNode }[] = [];
  tr.steps[tr.steps.length - 1]?.getMap().forEach((_oldStart, _oldEnd, from, to) => {
    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock || node.childCount !== 1) return false;
      const row = markdownRow(node);
      if (row.text !== "---" && row.text !== "> [!NOTE]" && !parseMarkdownPageLink(row.text) && !parseAxisWebLink(row.text)) return false;
      const block = markdownNode(row);
      if (block.isAtom && block.type.name !== "protected") blocks.push({ pos, size: node.nodeSize, block });
      return false;
    });
  });
  for (const { pos, size, block } of blocks.reverse()) {
    const selected = tr.selection.empty && tr.selection.from > pos && tr.selection.to < pos + size;
    tr.replaceWith(pos, pos + size, block);
    if (selected) tr.setSelection(NodeSelection.create(tr.doc, pos));
  }
  return tr;
}

// Keep a URL editable while it is being typed. Finish it when the writer
// leaves that paragraph, without normalizing its Markdown spelling.
function finishWebLink(tr: Transaction, pos: number) {
  const node = tr.doc.nodeAt(pos);
  if (!node?.isTextblock || node.attrs.kind !== "body" || node.childCount !== 1) return;
  const row = markdownRow(node);
  const link = parseAxisWebLink(row.text);
  if (!link) return;
  const selected = tr.selection.empty && tr.selection.from > pos && tr.selection.to < pos + node.nodeSize;
  tr.replaceWith(pos, pos + node.nodeSize, markdownSchema.nodes.webLink.create({ row, ...link }));
  if (selected) tr.setSelection(NodeSelection.create(tr.doc, pos));
}

function insertLines(view: EditorView, lines: string[]) {
  const { state } = view;
  if (state.selection instanceof NodeSelection) {
    const atom = state.selection.node;
    if (!atom.isAtom || atom.type.name === "protected") return true;
    const existing = markdownRows(state.doc);
    const base: Row = atom.attrs.row;
    const blocks = lines.map((text, index) => markdownNode(index ? { ...sibling(base, existing, "obsidian", ""), text } : { ...base, text }));
    if (blocks.every(block => block.type.name !== "protected"))
      view.dispatch(state.tr.replaceWith(state.selection.from, state.selection.to, blocks).scrollIntoView());
    return true;
  }
  const all = state.selection instanceof AllSelection;
  const row = all ? state.doc.firstChild : state.selection.$from.parent;
  if (!row?.isTextblock) return true;
  const existing = markdownRows(state.doc);
  const nodes = [row.copy(lines[0] ? Fragment.from(markdownSchema.text(lines[0])) : Fragment.empty)];
  let source = row.attrs.row as Row;
  let quoteStart = state.selection.$from.index(0);
  while (quoteStart > 0 && existing[quoteStart]?.softBreakBefore && state.doc.child(quoteStart).attrs.kind === "quote") quoteStart--;
  const inCallout = row.attrs.kind === "quote" && state.doc.child(quoteStart).type.name === "callout";
  for (const text of lines.slice(1)) {
    source = sibling(source, existing, "obsidian", text);
    if (inCallout) source.softBreakBefore = true;
    const next = markdownNode(source);
    // An open slice can join its last paragraph to existing text. Keep these
    // lines open until the replacement has established their actual boundaries.
    nodes.push(["pageLink", "webLink", "divider", "callout"].includes(next.type.name)
      ? markdownSchema.nodes.row.create({ row: source, kind: "body", prefix: "" }, markdownSchema.text(source.text))
      : next);
  }
  if (nodes.some(n => !n.isTextblock)) return true;
  const tr = state.tr.replaceSelection(new Slice(Fragment.fromArray(nodes), all ? 0 : 1, all ? 0 : 1));
  view.dispatch(formatPastedBlocks(tr).scrollIntoView());
  return true;
}
function handles(selectBlocks = false) {
  function build(doc: DocNode) {
    const widgets: Decoration[] = [];
    let inCallout = false;
    doc.forEach((node, pos) => {
      inCallout = node.type.name === "callout" || (inCallout && node.attrs.kind === "quote" && node.attrs.row.softBreakBefore === true);
      if (inCallout && node.attrs.kind === "quote")
        widgets.push(Decoration.node(pos, pos + node.nodeSize, { "data-callout-body": "true" }));
      if (!node.isTextblock) return;
      if (node.attrs.kind === "task") {
        const checked = /\[x\]/i.test(node.attrs.prefix);
        widgets.push(Decoration.widget(pos + 1, view => {
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.checked = checked;
          checkbox.setAttribute("aria-label", "切换待办完成状态");
          checkbox.onchange = () => { changeBlock(view, node.attrs.row.id, "check"); };
          return checkbox;
        }, { side: -1, key: "check-" + node.attrs.row.id + checked, stopEvent: () => true }));
      }
      widgets.push(Decoration.widget(pos + 1, () => rowGrip("段落", selectBlocks), { side: -1, key: String(node.attrs.row.id),
        // ProseMirror cancels mousedown for text selection, which prevents native grip drags.
        stopEvent: e => e.type === "mousedown" || e.type === "dragstart" ||
          (e instanceof KeyboardEvent && (e.key === "Enter" || e.key === " ")),
      }));
    });
    return DecorationSet.create(doc, widgets);
  }
  return new Plugin<DecorationSet>({ state: {
    init: (_, state) => build(state.doc),
    apply(tr, widgets) {
      if (!tr.docChanged) return widgets;
      const step = tr.steps[0];
      // A closed inline replacement within one row cannot change its task
      // state, grip or identity. Structural commands can change all three.
      if (tr.steps.length === 1 && step instanceof ReplaceStep && !step.slice.openStart && !step.slice.openEnd &&
          (!step.slice.size || step.slice.content.firstChild?.isInline)) {
        const from = tr.before.resolve(step.from);
        if (from.parent.isTextblock && from.sameParent(tr.before.resolve(step.to))) return widgets.map(tr.mapping, tr.doc);
      }
      return build(tr.doc);
    },
  }, props: {
    decorations(state) { return this.getState(state); },
    handleDOMEvents: {
      drop(view, e) {
        if (!view.dragging?.move) return false;
        const destination = view.posAtCoords({ left: e.clientX, top: e.clientY });
        if (!destination) return false;
        const selection = view.state.selection;
        const group = selection.$from.parent.attrs.row?.group;
        let blocked = false;
        view.state.doc.nodesBetween(Math.min(selection.from, destination.pos), Math.max(selection.to, destination.pos), node => {
          if (!node.isTextblock || node.attrs.row.group !== group) blocked = true;
          return false;
        });
        if (blocked) e.preventDefault();
        return blocked;
      },
    },
  } });
}

export default function AxisMarkdownEditor(props: AxisMarkdownEditorProps) {
  const root = useRef<HTMLDivElement>(null);
  const dropMarker = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const refresh = useRef<() => void>(() => {});
  const editor = useRef<EditorView | null>(null);
  type ToolCommand = AxisSidebarAction | "replacePage" | "deletePage";
  const tool = useRef<(action: ToolCommand, anchor?: AxisBlockAnchor, pos?: number) => void>(() => {});
  const [toolsOpen, setToolsOpen] = useState(true);
  const layoutRoot = useRef<HTMLDivElement>(null);
  const [ownAppearance, setOwnAppearance] = useMarkdownAppearance();
  const appearance = props.appearance ?? ownAppearance;
  const setAppearance = props.onAppearanceChange ?? setOwnAppearance;
  const [format, setFormat] = useState({ block: "", mark: "", anchored: false, writable: false });
  const extended = props.extendedMarkdown !== false && (props.layoutVersion ?? 5) >= 5;
  const updateFormat = (state: EditorState) => {
    const next = sidebarFormat(state);
    setFormat(prev => prev.block === next.block && prev.mark === next.mark && prev.anchored === next.anchored &&
      prev.writable === next.writable ? prev : next);
  };
  useLayoutEffect(() => {
    if (!layoutRoot.current || props.sidebarHost !== undefined || typeof ResizeObserver === "undefined") return;
    let narrow: boolean | undefined;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (!width || narrow === (width <= 650)) return;
      narrow = width <= 650;
      setToolsOpen(!narrow);
    });
    observer.observe(layoutRoot.current);
    return () => observer.disconnect();
  }, [props.sidebarHost]);
  const [targetForm, setTargetForm] = useState(false);
  const manualChoice = useRef<(target: string | null) => void>(() => {});
  const [attachmentStatus, setAttachmentStatus] = useState("");
  const [notice, setNotice] = useState("");
  const [menu, setMenu] = useState<{ id: number; top: number } | null>(null);
  const openMenu = (id: number) => {
    const container = root.current;
    const row = container?.querySelector<HTMLElement>('[data-row-id="' + id + '"]');
    if (container && row) setMenu({ id, top: row.getBoundingClientRect().bottom - container.getBoundingClientRect().top });
  };
  const [protectedBlocks, setProtectedBlocks] = useState<{ dom: HTMLElement; row: Row }[]>([]);
  const [pageBlocks, setPageBlocks] = useState<{ dom: HTMLElement; node: DocNode }[]>([]);
  useLayoutEffect(() => {
    let rows = latest.current.rows;
    let version = latest.current.sourceVersion;
    setNotice("");
    let needsSelection = false;
    let compositionBase: Row[] | undefined;
    // The WebView owns the composing DOM until compositionend. Hold source
    // updates here so accepting an IME candidate cannot overwrite another row.
    let pending: { base: Row[] } | undefined;
    const makeDoc = (input: Row[]) => markdownSchema.nodes.doc.create(null, input.map(row => markdownNodeForVersion(row, extended)));
    setAttachmentStatus("");
    const attachments = createMarkdownAttachments(() => latest.current.attachments, setAttachmentStatus);
    const blockSelections = latest.current.blockSelection ? [blockSelectionPlugin(
      () => !needsSelection && !pending && !editor.current?.composing, openMenu, setNotice,
      () => /\r\n|\r|\n/.exec(latest.current.clipboardSource ?? "")?.[0] ?? "\n",
    )] : [];
    const plugins = [protectRows, attachments.plugin, history(), handles(latest.current.blockSelection), ...blockSelections, keymap({
      "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo,
      "Mod-b": (_, __, v) => { if (v) styleSelection(v, "bold"); return true; },
      "Mod-i": (_, __, v) => { if (v) styleSelection(v, "italic"); return true; },
      "Alt-ArrowUp": (s, _, v) => !!v && stepRow(v, s.selection.$head.parent.attrs.row?.id, -1),
      "Alt-ArrowDown": (s, _, v) => !!v && stepRow(v, s.selection.$head.parent.attrs.row?.id, 1),
      "Alt-ArrowLeft": (s, _, v) => !!v && changeBlock(v, s.selection.$head.parent.attrs.row?.id, "outdent"),
      "Alt-ArrowRight": (s, _, v) => !!v && changeBlock(v, s.selection.$head.parent.attrs.row?.id, "indent"),
      Enter: (state, __, v) => {
        if (!v) return false;
        if (state.selection instanceof NodeSelection) {
          const anchor = selectedBlock(state);
          return !!anchor && editSidebarBlock(v, anchor, "text");
        }
        return insertLines(v, ["", ""]);
      },
    }), keymap(baseKeymap)];
    const doc = makeDoc(rows);
    const historySlot = latest.current.historySlot;
    const retained = historySlot?.state;
    const portals = new Map<HTMLElement, Row>();
    const pagePortals = new Map<HTMLElement, DocNode>();
    let pagePortalsChanged = true;
    const updatePagePortals = () => {
      if (!pagePortalsChanged) return;
      pagePortalsChanged = false;
      setPageBlocks(Array.from(pagePortals, ([dom, node]) => ({ dom, node })));
    };
    const updatePortals = () => {
      setProtectedBlocks(Array.from(portals, ([dom, row]) => ({ dom, row })));
      updatePagePortals();
    };
    const view = new EditorView(root.current!, {
      state: retained?.doc.eq(doc) ? retained.reconfigure({ plugins }) :
        EditorState.create({ doc, plugins, selection: cursor(doc, latest.current.initialRowId, latest.current.initialOffset ?? 0, 0) }),
      attributes: { role: "textbox", "aria-label": "文档正文", "aria-multiline": "true", class: "axis-markdown-document" },
      nodeViews: {
        attachment(node) {
          const result = attachments.nodeView(node);
          if (result.dom instanceof HTMLElement) result.dom.append(rowGrip("附件", latest.current.blockSelection));
          return result;
        },
        structuredBlock(node) {
          const dom = document.createElement("div");
          dom.contentEditable = "false"; dom.dataset.rowId = String(node.attrs.row.id); dom.dataset.kind = node.attrs.kind;
          if (node.attrs.kind === "table") dom.append(rowGrip("表格", latest.current.blockSelection));
          pagePortals.set(dom, node); pagePortalsChanged = true;
          return { dom, ignoreMutation: () => true,
            stopEvent: event => event.target instanceof Element && !!event.target.closest(".axis-md-edit-grid, button, input, textarea"),
            update(next) {
              if (next.type !== node.type || next.attrs.row.id !== node.attrs.row.id || next.attrs.kind !== node.attrs.kind) return false;
              pagePortals.set(dom, next); pagePortalsChanged = true;
              return true;
            },
            destroy() { pagePortals.delete(dom); pagePortalsChanged = true; } };
        },
        pageLink: linkView,
        webLink: linkView,
        protected(node) {
          const dom = document.createElement("div");
          dom.setAttribute("contenteditable", "false");
          dom.className = "axis-markdown-protected";
          const row = node.attrs.row as Row;
          dom.dataset.rowId = String(row.id);
          dom.hidden = !protectedMarkdown(row.text).trim();
          portals.set(dom, row);
          return { dom, ignoreMutation: () => true, stopEvent: () => true, destroy() { portals.delete(dom); } };
        },
      },
      handleDOMEvents: {
        blur(v) {
          const { selection, tr } = v.state;
          if (!v.composing && !needsSelection && !pending && selection.empty && selection.$from.parent.isTextblock) {
            finishWebLink(tr, selection.$from.before());
            if (tr.docChanged) v.dispatch(tr);
          }
          return false;
        },
        mousedown() {
          if (needsSelection && !pending) { needsSelection = false; setNotice(""); }
          return false;
        },
      },
      handleKeyDown(v, event) {
        if (needsSelection && !pending && ["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key)) {
          needsSelection = false;
          setNotice("");
        }
        const parent = v.state.selection.$head.parent;
        if (event.key !== "/" || event.isComposing || !parent.isTextblock) return false;
        if (!v.state.selection.empty || v.state.selection.$head.parentOffset !== 0) return false;
        openMenu(parent.attrs.row.id);
        return true;
      },
      handleTextInput(v, from, to, text) {
        if (from === to || v.composing) return false;
        v.dispatch(replacement(v.state, from, to, text));
        return true;
      },
      handlePaste(v, event) {
        const text = event.clipboardData?.getData("text/plain");
        if (!text) return true;
        if (!/[\r\n]/.test(text)) {
          v.dispatch(formatPastedBlocks(replacement(v.state, v.state.selection.from, v.state.selection.to, text)));
          return true;
        }
        return insertLines(v, text.split(/\r\n?|\n/));
      },
      dispatchTransaction(this: EditorView, tr) {
        const prev = this.state;
        const oldCaret = prev.selection.$from;
        if (prev.selection.empty && oldCaret.parent.isTextblock && tr.selection.empty && !this.composing &&
            oldCaret.parent.attrs.row.id !== tr.selection.$from.parent.attrs.row?.id) {
          const pos = tr.mapping.map(oldCaret.before(), -1);
          if (tr.doc.nodeAt(pos)?.attrs.row?.id === oldCaret.parent.attrs.row.id) finishWebLink(tr, pos);
        }
        const first = prev.doc.firstChild;
        if (tr.docChanged && !tr.doc.childCount && first && first.type.name !== "protected")
          tr.insert(0, markdownNode({ ...first.attrs.row, text: "" }));
        if (needsSelection && tr.docChanged) { this.updateState(prev); return; }
        const next = prev.apply(tr);
        this.updateState(next);
        if (next !== prev) updateFormat(next);
        updatePagePortals();
        if (!prev.doc.eq(next.doc)) {
          rows = markdownRows(next.doc);
          if (!pending) latest.current.onChange(rows);
        }
      },
    });
    function linkView(node: DocNode) {
      const dom = document.createElement("div");
      dom.contentEditable = "false";
      dom.className = node.type.name === "pageLink" ? "axis-md-page-node" : "axis-md-web-link-node";
      dom.dataset.rowId = String(node.attrs.row.id);
      dom.dataset.kind = node.type.name;
      dom.append(rowGrip(node.type.name === "pageLink" ? "页面" : "网页链接", latest.current.blockSelection));
      pagePortals.set(dom, node);
      pagePortalsChanged = true;
      return { dom, ignoreMutation: () => true,
        stopEvent: (event: Event) => event.target instanceof Element && !!event.target.closest("button, a"),
        destroy() { pagePortals.delete(dom); pagePortalsChanged = true; } };
    }
    editor.current = view;
    const paper = root.current!.parentElement!;
    const paperPress = (event: MouseEvent) => {
      if (!latest.current.appendOnPaperClick || needsSelection || pending || view.composing ||
          event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target !== paper && event.target !== root.current && event.target !== view.dom) return;
      const { doc } = view.state, last = doc.lastChild;
      const lastElement = view.dom.lastElementChild;
      if (!last || !lastElement || event.clientY < lastElement.getBoundingClientRect().bottom) return;
      if (last.isTextblock && last.attrs.kind === "body" && !last.content.size) {
        view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, doc.content.size - 1)));
      } else if (!editSidebarBlock(view, { id: last.attrs.row.id, side: "after" }, "text")) return;
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
      view.focus();
    };
    paper.addEventListener("mousedown", paperPress, true);
    const removeRowDrag = installRowDrag(view, () => !needsSelection && !pending && !view.composing);
    updateFormat(view.state);
    const picker = latest.current.attachments?.picker.current;
    let choice: symbol | undefined;
    let pickRequest: { image: boolean; pos?: number } | undefined;
    let imageOnly = false;
    const imageExtensions = /\.(?:png|jpe?g|webp|gif)$/i;
    const imageAccept = ".png,.jpg,.jpeg,.gif,.webp";
    const pick = (event: Event) => {
      if (choice) attachments.release(view, choice);
      imageOnly = !!pickRequest?.image;
      if (picker) picker.accept = imageOnly ? imageAccept : "";
      choice = needsSelection || view.composing ? undefined : attachments.reserve(view, pickRequest?.pos);
      if (!choice) event.preventDefault();
    };
    const selected = () => {
      const files = Array.from(picker?.files ?? []);
      if (imageOnly && files.some(file => !imageExtensions.test(file.name))) {
        if (choice) attachments.release(view, choice);
        setAttachmentStatus("请选择 PNG、JPEG、GIF 或 WebP 图片。");
      } else if (files.length && !needsSelection) {
        attachments.importFiles(view, files, choice ?? attachments.reserve(view));
        view.focus();
      } else if (choice) attachments.release(view, choice);
      choice = undefined;
      imageOnly = false;
      if (picker) { picker.value = ""; picker.accept = ""; }
    };
    const cancel = () => {
      if (choice) attachments.release(view, choice);
      choice = undefined;
      imageOnly = false;
      if (picker) picker.accept = "";
    };
    let choosing: { anchor?: AxisBlockAnchor } | undefined;
    async function choosePage(anchor: AxisBlockAnchor, replace: boolean) {
      if (choosing) return;
      const request: { anchor?: AxisBlockAnchor } = { anchor };
      choosing = request;
      try {
        const pages = latest.current.pages;
        const page = pages ? await pages.choose() : await new Promise<AxisPageChoice | null>(resolve => {
          manualChoice.current = target => resolve(target ? { target, title: target } : null);
          setTargetForm(true);
        });
        if (!page || editor.current !== view) return;
        const target = page.target.trim(), title = page.title.trim();
        const plain = "[[" + target + "]]", named = "[[" + target + "|" + title + "]]";
        if (!parseMarkdownPageLink(plain)) {
          setNotice("无法将这个目标保存为页面链接，请选择有效的 Markdown 页面名称。");
          return;
        }
        const source = title !== target && parseMarkdownPageLink(named) ? named : plain;
        if (!request.anchor || needsSelection || view.composing ||
            !editSidebarBlock(view, request.anchor, replace ? "replacePage" : "page", source))
          setNotice("原插入位置已变更，请重新选择段落。");
      } catch (error) {
        if (editor.current === view) setNotice(error instanceof Error ? error.message : String(error));
      } finally {
        choosing = undefined;
        if (editor.current === view) { setTargetForm(false); view.focus(); }
      }
    }
    tool.current = (action, at, pos) => {
      if (needsSelection || pending || view.composing) return;
      const anchor = at ?? selectedBlock(view.state);
      if (!anchor) { setNotice("请在同一可编辑区域内选择正文。"); return; }
      setNotice("");
      setMenu(null);
      if (typeof action === "object" || action === "table" || action === "kanban" || action === "codeBlock" ||
        action === "math" || action === "mermaid") {
        if (!extended) return;
        const isCode = action === "codeBlock" || action === "math" || action === "mermaid";
        const source = action === "kanban" ? "| 待处理 | 进行中 | 已完成 |\n| --- | --- | --- |\n|  |  |  |" :
          action === "math" ? "```math\nx^2\n```" : action === "mermaid" ? "```mermaid\nflowchart LR\n  A --> B\n```" :
          isCode ? "```\n\n```" : typeof action === "object" ? blankTable(action.rows, action.columns) : blankTable(3, 4);
        if (!source || !editSidebarBlock(view, anchor, isCode ? "codeBlock" : "table", source)) setNotice("请选择可插入的位置。");
        view.focus();
        return;
      }
      if (action === "image" || action === "gallery" || action === "file") {
        if (!picker) return;
        pickRequest = { image: action !== "file", pos };
        picker.click();
        pickRequest = undefined;
        return;
      }
      if (action === "page" && latest.current.pages?.createChild) {
        const target = latest.current.pages.createChild();
        if (!editSidebarBlock(view, anchor, "page", "[[" + target + "]]")) setNotice("请选择可插入页面的位置。");
        view.focus();
        return;
      }
      if (action === "page" || action === "replacePage") { void choosePage(anchor, action === "replacePage"); return; }
      if (action === "dividerDots" || action === "dividerDotted" || action === "dividerBold" || action === "pageBreak") {
        editSidebarBlock(view, anchor, "divider", insertDividers[action]);
        view.focus();
        return;
      }
      if (action === "card") { editSidebarBlock(view, anchor, "note"); view.focus(); return; }
      if (action === "bold" || action === "italic" || action === "highlight" || action === "strike" || action === "code") {
        if (!styleSelection(view, action)) setNotice("请选择可应用此样式的纯文本。");
      }
      else if (action === "text" || action === "note" || action === "divider" || action === "deletePage")
        editSidebarBlock(view, anchor, action);
      else if (!formatSelectedBlocks(view, action)) setNotice("请选择可以应用此格式的正文段落。");
      view.focus();
    };
    const pasteFiles: AttachmentPaste = (files, placement, explicit) => {
      if (needsSelection || pending) { setAttachmentStatus("请在可编辑的正文段落中选择插入位置。"); return false; }
      if (placement !== "caret") {
        const { doc } = view.state;
        const index = placement === "end" ? doc.childCount - 1 : rows.findIndex(row => row.id === placement.afterRow);
        const node = index < 0 ? null : doc.child(index);
        if (!node || node.type.name === "protected") {
          setAttachmentStatus("请选择可编辑的正文段落后粘贴。");
          return false;
        }
        const start = doc.resolve(0).posAtIndex(index);
        const selection = node.isTextblock ? TextSelection.create(doc, start + node.nodeSize - 1) : NodeSelection.create(doc, start);
        view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
      }
      if (!selectedBlock(view.state)) { setAttachmentStatus("请在可编辑的正文段落中选择插入位置。"); return false; }
      const position = attachments.reserve(view);
      if (!position) return false;
      attachments.importFiles(view, files, position, explicit, placement === "end" ? "附件已粘贴到文末。" :
        placement === "caret" ? "" : "附件已粘贴到所选段落之后。");
      return true;
    };
    const pasteRef = latest.current.attachmentPaste;
    if (pasteRef) pasteRef.current = pasteFiles;
    const paste = (event: ClipboardEvent) => {
      if (!pasteRef && !needsSelection && !pending && isAttachmentPasteSurface(event.target) &&
          selectedBlock(view.state) && attachments.transfer(view, event.clipboardData)) {
        event.preventDefault(); event.stopPropagation();
      }
    };
    const dropRow = (event: DragEvent) => {
      let dom = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-row-id]") : null;
      if (!dom && event.target === view.dom) {
        const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (hit) {
          const point = view.state.doc.resolve(hit.pos);
          const index = Math.min(point.index(0), view.state.doc.childCount - 1);
          if (index >= 0) {
            const element = view.nodeDOM(view.state.doc.resolve(0).posAtIndex(index));
            if (element instanceof HTMLElement) dom = element;
          }
        }
      }
      if (!dom || dom.classList.contains("axis-markdown-protected")) return;
      const rect = dom.getBoundingClientRect();
      const before = event.clientY < rect.top + rect.height / 2;
      const anchor: AxisBlockAnchor = { id: Number(dom.dataset.rowId), side: before ? "before" : "after" };
      return { anchor, top: before ? rect.top : rect.bottom };
    };
    const fileDropPosition = (event: DragEvent, anchor: AxisBlockAnchor) => {
      const index = rows.findIndex(row => row.id === anchor.id);
      if (index < 0) return;
      const doc = view.state.doc, node = doc.child(index), start = doc.resolve(0).posAtIndex(index);
      if (!node.isTextblock) return start + node.nodeSize;
      const point = view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (point) return Math.max(start + 1, Math.min(point.pos, start + node.nodeSize - 1));
    };
    const clearDrop = () => { if (dropMarker.current) dropMarker.current.hidden = true; };
    const dragover = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes(axisToolMime)) {
        event.preventDefault();
        const hit = dropRow(event);
        if (event.dataTransfer) event.dataTransfer.dropEffect = hit ? "copy" : "none";
        const marker = dropMarker.current;
        if (marker && hit && root.current) {
          marker.hidden = false;
          marker.style.top = hit.top - root.current.getBoundingClientRect().top + "px";
        } else clearDrop();
        return;
      }
      if (latest.current.attachments && Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      const data = event.dataTransfer;
      clearDrop();
      if (data && Array.from(data.types ?? []).includes(axisToolMime)) {
        event.preventDefault();
        event.stopPropagation();
        const kind = parseAxisToolPayload(data.getData(axisToolMime)), hit = dropRow(event);
        if (!hit) { setNotice("请将工具拖到可编辑的正文段落。"); return; }
        if (!kind) return;
        let pos: number | undefined;
        if (kind === "file" || kind === "image" || kind === "gallery") {
          pos = fileDropPosition(event, hit.anchor);
          if (pos === undefined) { setNotice("没有找到文件插入位置。"); return; }
        }
        tool.current(kind, hit.anchor, pos);
        return;
      }
      if (!latest.current.attachments || !data || !(data.files?.length || Array.from(data.types ?? []).includes("Files"))) return;
      event.preventDefault();
      event.stopPropagation();
      const hit = dropRow(event);
      const pos = hit && fileDropPosition(event, hit.anchor);
      if (typeof pos === "number") attachments.transfer(view, data, pos);
      else setAttachmentStatus("请将附件拖到可编辑的正文段落。");
    };
    picker?.addEventListener("click", pick);
    picker?.addEventListener("change", selected);
    picker?.addEventListener("cancel", cancel);
    view.dom.addEventListener("paste", paste, true);
    view.dom.addEventListener("dragover", dragover, true);
    view.dom.addEventListener("drop", drop, true);
    view.dom.addEventListener("dragleave", clearDrop);
    updatePortals();
    setMenu(null);
    setTargetForm(false);
    if (latest.current.initialRowId !== undefined) view.focus();
    refresh.current = () => {
      let input = latest.current.rows;
      if (!pending && (input === rows || JSON.stringify(rows) === JSON.stringify(input))) {
        version = latest.current.sourceVersion;
        return;
      }
      if (view.composing) { pending ??= { base: compositionBase ?? rows }; return; }
      let publish = false;
      if (pending) {
        const base = pending.base;
        if (base.length !== rows.length || base.some((row, i) => row.id !== rows[i].id)) {
          needsSelection = true;
          setNotice("正文结构已变更，请先复制当前输入，再重新打开正文。");
          return;
        }
        const merged = input.slice();
        for (const [i, row] of rows.entries()) {
          if (row.text === base[i]?.text) continue;
          const j = matchingRow(base, input, i);
          if (j < 0 || row.id !== base[i]?.id || input[j].group === null) {
            // Keep the composing DOM as a local copy until the conflict is resolved.
            needsSelection = true;
            setNotice("来源已更改，请先复制当前输入，再重新打开正文。");
            return;
          }
          merged[j] = { ...input[j], text: row.text };
          publish = true;
        }
        input = merged;
        pending = undefined;
      }
      setMenu(null);
      const old = view.state.selection;
      const doc = makeDoc(input);
      const sameRevision = version === latest.current.sourceVersion;
      if (choosing?.anchor) {
        const id = choosing.anchor.id;
        const index = rows.findIndex(row => row.id === id);
        const next = sameRevision ? input.findIndex(row => row.id === id) : matchingRow(rows, input, index);
        choosing.anchor = next < 0 ? undefined : { ...choosing.anchor, id: input[next].id };
      }
      const locate = (p: typeof old.$anchor) => {
        const sameRevision = version !== undefined && version === latest.current.sourceVersion;
        const i = p.index(0);
        const j = sameRevision ? input.findIndex(row => row.id === p.parent.attrs.row?.id) : matchingRow(rows, input, i);
        if (j < 0 && p.parent.isTextblock) {
          if (!sameRevision) needsSelection = true;
          else if (i > 0) {
            // Undoing Enter removes the new row. Return to the split point in its predecessor.
            const previous = view.state.doc.child(i - 1);
            return cursor(doc, previous.attrs.row.id, previous.content.size + p.parentOffset, p.pos).head;
          }
        }
        return cursor(doc, input[j]?.id, p.parentOffset, p.pos).head;
      };
      const anchor = locate(old.$anchor), head = locate(old.$head);
      let selection: Selection = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
      if (old instanceof NodeSelection) {
        const index = old.$from.index(0);
        const mapped = sameRevision ? input.findIndex(row => row.id === old.node.attrs.row.id) : matchingRow(rows, input, index);
        if (mapped >= 0 && doc.child(mapped).type === old.node.type) selection = NodeSelection.create(doc, doc.resolve(0).posAtIndex(mapped));
      }
      if (needsSelection) setNotice("段落位置已变更，请点击正文或使用方向键重新定位。");
      const next = attachments.rebind(view.state, EditorState.create({ doc, plugins, selection }), pos => {
        const p = view.state.doc.resolve(pos);
        const source = attachmentInsertionRow(view.state.doc, pos);
        if (!source) return;
        const i = rows.findIndex(row => row.id === source.attrs.row.id);
        const j = sameRevision ? input.findIndex(row => row.id === rows[i]?.id) : matchingRow(rows, input, i);
        if (j < 0 || input[j].text !== rows[i]?.text) return;
        return p.parent.isTextblock ? cursor(doc, input[j].id, p.parentOffset, pos).head :
          doc.resolve(0).posAtIndex(j) + (p.nodeBefore === source ? doc.child(j).nodeSize : 0);
      });
      version = latest.current.sourceVersion;
      rows = input;
      view.updateState(next);
      updateFormat(next);
      updatePortals();
      if (publish) latest.current.onChange(input);
    };
    let timer: ReturnType<typeof setTimeout>;
    const started = () => { clearTimeout(timer); compositionBase = rows; attachments.compositionStarted(); };
    const ended = () => {
      timer = setTimeout(() => { if (pending) refresh.current(); attachments.compositionEnded(); }, 25);
      compositionBase = undefined;
    };
    view.dom.addEventListener("compositionstart", started);
    view.dom.addEventListener("compositionend", ended);
    return () => {
      manualChoice.current(null);
      manualChoice.current = () => {};
      tool.current = () => {};
      attachments.dispose();
      removeRowDrag();
      paper.removeEventListener("mousedown", paperPress, true);
      if (pasteRef?.current === pasteFiles) pasteRef.current = null;
      picker?.removeEventListener("click", pick);
      picker?.removeEventListener("change", selected);
      picker?.removeEventListener("cancel", cancel);
      view.dom.removeEventListener("paste", paste, true);
      view.dom.removeEventListener("dragover", dragover, true);
      view.dom.removeEventListener("drop", drop, true);
      view.dom.removeEventListener("dragleave", clearDrop);
      clearTimeout(timer);
      view.dom.removeEventListener("compositionstart", started);
      view.dom.removeEventListener("compositionend", ended);
      refresh.current = () => {};
      editor.current = null;
      if (historySlot) historySlot.state = view.state;
      view.destroy();
    };
  }, [props.documentKey, extended]);
  useLayoutEffect(() => refresh.current(), [props.rows, props.sourceVersion]);
  const sidebar = <AxisMarkdownSidebar onAction={action => tool.current(action)} hasFiles={!!props.attachments} rows={props.rows}
    open={props.sidebarHost ? true : toolsOpen} toggle={props.sidebarHost ? undefined : () => setToolsOpen(open => !open)}
    format={format} appearance={appearance} onAppearance={setAppearance} documentTitle={props.documentTitle} extended={extended} />;
  return <div className="axis-markdown-editor" ref={layoutRoot} style={appearanceStyle(appearance)}>
    {props.attachments && <input key={props.documentKey} hidden type="file" multiple ref={props.attachments.picker} aria-label="选择附件文件" />}
    {attachmentStatus && <div role="status">{attachmentStatus}</div>}
    {notice && <div role="status">{notice}</div>}
    {targetForm && <AxisPageTargetForm finish={target => manualChoice.current(target)} />}
    <div className="axis-md-layout" data-tools-open={toolsOpen} data-wide={appearance.wide}>
      <div className="axis-md-writing">
        <div ref={root} onClick={e => {
          const grip = (e.target as HTMLElement).closest(".axis-markdown-grip");
          const row = grip?.closest<HTMLElement>("[data-row-id]");
          if (row?.matches('.axis-markdown-attachment,.axis-md-page-node,.axis-md-web-link-node,[data-kind="table"]') && editor.current) {
            const view = editor.current;
            const pos = view.posAtDOM(row, 0);
            view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
            view.focus();
            setMenu(null);
          } else if (row) openMenu(Number(row.dataset.rowId));
          else setMenu(null);
        }} />
        <div ref={dropMarker} className="axis-md-drop-marker" aria-hidden="true" hidden />
        {menu !== null && <div className="axis-markdown-menu" style={{ top: menu.top }} role="group" aria-label="段落格式" onKeyDown={e => {
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setMenu(null); editor.current?.focus(); }
        }}>{(Object.keys(blockTypes) as BlockType[]).map(type =>
          <button key={type} autoFocus={type === "body"} type="button" onClick={() => {
            if (editor.current) changeBlock(editor.current, menu.id, type);
            setMenu(null); editor.current?.focus();
          }}>{blockTypes[type]}</button>)}
          <button type="button" onClick={() => {
            if (editor.current) changeBlock(editor.current, menu.id, "insert");
            setMenu(null); editor.current?.focus();
          }}>在下方插入段落</button></div>}
      </div>
      {props.sidebarHost === undefined ? sidebar : props.sidebarHost && createPortal(sidebar, props.sidebarHost)}
    </div>
    <ProtectedBlocks blocks={protectedBlocks} render={props.renderProtected} />
    {pageBlocks.map(({ dom, node }) => createPortal(node.type.name === "structuredBlock" ?
      <AxisStructuredBlock source={node.attrs.row.text} history={forward => {
        const view = editor.current;
        return !!view && (forward ? redo : undo)(view.state, view.dispatch);
      }} write={(source, separateHistory) => {
        const view = editor.current;
        if (!view || view.composing) return false;
        const pos = view.posAtDOM(dom, 0);
        const current = view.state.doc.nodeAt(pos);
        const row = node.attrs.row as Row;
        // Reordering can reuse this node view for an equal node from history.
        if (!current?.eq(node)) return false;
        const next = markdownNode({ ...row, text: source });
        if (next.type !== node.type || next.attrs.kind !== node.attrs.kind) return false;
        const tr = separateHistory ? closeHistory(view.state.tr) : view.state.tr;
        tr.replaceWith(pos, pos + node.nodeSize, next);
        view.dispatch(tr);
        return view.state.doc === tr.doc;
      }} /> : node.type.name === "webLink" ? <AxisWebLinkCard href={node.attrs.href} label={node.attrs.label ?? undefined} /> : <>
      <AxisMarkdownPageRow pages={props.pages} target={node.attrs.target} alias={node.attrs.alias} />
      <AxisPageMenu replace={() => tool.current("replacePage", { id: node.attrs.row.id, side: "after" })}
        remove={() => tool.current("deletePage", { id: node.attrs.row.id, side: "after" })} />
    </>, dom, String(node.attrs.row.id)))}
  </div>;
}
