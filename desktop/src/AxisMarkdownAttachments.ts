import { Fragment, type Node as DocNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import {
  maximumAttachmentSize, nativeAxisAttachments, parseAxisAttachment,
  type AxisAttachment, type AxisAttachmentOptions,
} from "./AxisAttachmentSource";
import { markdownNode, markdownRows } from "./AxisMarkdownModel";
import { allocateId, sibling } from "./PreviewBlockOperations";
import type { Row } from "./PreviewEditSync";
import { acquireClipboardFiles, emptyAttachmentClipboard, transferredFiles, type ClipboardFiles } from "./AxisAttachmentClipboard";
import { mountAxisAttachment, observeAxisImageRows } from "./AxisAttachmentPresentation";

const positions = new PluginKey<ReadonlyMap<symbol, number>>("axis-attachment-positions");
const inserted = "axis-attachment-inserted";
const empty = new Map<symbol, number>();
const lostPosition = "导入位置已变更，请重新选择插入位置。";

function writableAtom(node: DocNode | null) {
  return node?.isAtom && node.attrs.row?.group != null && node.type.name !== "protected";
}

export function attachmentInsertionRow(doc: DocNode, pos: number) {
  const point = doc.resolve(pos);
  if (point.parent.isTextblock) return point.parent;
  if (writableAtom(point.nodeBefore)) return point.nodeBefore;
  if (writableAtom(point.nodeAfter)) return point.nodeAfter;
}

function insertAttachments(view: EditorView, pos: number, files: AxisAttachment[]) {
  const { state } = view;
  const point = state.doc.resolve(pos);
  const row = attachmentInsertionRow(state.doc, pos)?.attrs.row as Row | undefined;
  if (!row || row.group === null) return false;
  const rows = markdownRows(state.doc);
  const nodes = files.map(file => markdownNode({
    id: allocateId(rows), text: file.markdown, group: row.group,
    ...(row.moveGroup === undefined ? {} : { moveGroup: row.moveGroup }),
  }));
  const tr = closeHistory(state.tr);
  let at = pos;
  if (point.parent.isTextblock) {
    if (point.parentOffset === 0) at = point.before();
    else {
      const tail = markdownNode(sibling(row, rows, "obsidian", ""));
      tr.split(pos, 1, [{ type: tail.type, attrs: tail.attrs }]);
      at++;
    }
  } else {
    // A reopened attachment-only document needs an editable line after the insert.
    nodes.push(markdownNode(sibling(row, rows, "obsidian", "")));
  }
  tr.insert(at, Fragment.fromArray(nodes));
  tr.setMeta(inserted, { pos, following: at + files.length + 1 });
  if (!point.parent.isTextblock) tr.setSelection(TextSelection.create(tr.doc, at + nodes.length));
  view.dispatch(tr);
  return view.state.doc === tr.doc;
}

export function createMarkdownAttachments(options: () => AxisAttachmentOptions | undefined,
  report: (message: string) => void) {
  let disposed = false;
  let composing = false;
  let resume: (() => void) | undefined;
  let queue: Promise<void> = Promise.resolve();
  const fresh = new Map<string, File>();
  const plugin = new Plugin<ReadonlyMap<symbol, number>>({
    key: positions,
    view: view => ({ destroy: observeAxisImageRows(view.dom) }),
    props: { handleKeyDown(view, event) {
      const { selection, doc } = view.state;
      if (event.key !== "Enter" || event.isComposing || !(selection instanceof NodeSelection) ||
          selection.node.type.name !== "attachment") return false;
      const line = markdownNode(sibling(selection.node.attrs.row, markdownRows(doc), "obsidian", ""));
      const tr = view.state.tr.insert(selection.to, line);
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, selection.to + 1)).scrollIntoView());
      return true;
    } },
    state: {
      init: () => empty,
      apply(tr, previous) {
        const explicit = tr.getMeta(positions);
        if (explicit) return explicit;
        if (!previous.size || !tr.docChanged) return previous;
        const mapped = new Map<symbol, number>();
        previous.forEach((pos, id) => {
          // Multiple pastes at the same caret finish in the order they were started.
          const block = tr.getMeta(inserted);
          if (block?.pos === pos) { mapped.set(id, block.following); return; }
          const next = tr.mapping.mapResult(pos, -1);
          if (!next.deleted && attachmentInsertionRow(tr.doc, next.pos)) mapped.set(id, next.pos);
          else if (next.deleted) {
            const previousPoint = tr.before.resolve(pos);
            if (!previousPoint.parent.isTextblock) return;
            // A grip move replaces a range, but the original paragraph travels intact.
            tr.doc.forEach((node, at) => {
              if (node.isTextblock && node.attrs.row.id === previousPoint.parent.attrs.row.id &&
                  node.eq(previousPoint.parent)) mapped.set(id, at + 1 + previousPoint.parentOffset);
            });
          }
        });
        return mapped;
      },
    },
  });
  function reserve(view: EditorView, pos = view.state.selection instanceof NodeSelection ? view.state.selection.to : view.state.selection.from) {
    if (!options()) return;
    const point = view.state.doc.resolve(pos);
    // Drops on the document padding can resolve to the gap beside a paragraph.
    if (!point.depth && !attachmentInsertionRow(view.state.doc, pos)) {
      if (point.nodeAfter?.isTextblock) pos++;
      else if (point.nodeBefore?.isTextblock) pos--;
    }
    const node = attachmentInsertionRow(view.state.doc, pos);
    if (!node) { report("请在可编辑的正文段落中选择插入位置。"); return; }
    const id = Symbol();
    const map = new Map(positions.getState(view.state));
    map.set(id, pos);
    view.dispatch(view.state.tr.setMeta(positions, map));
    return id;
  }
  function release(view: EditorView, id: symbol) {
    if (disposed || !positions.getState(view.state)?.has(id)) return;
    const map = new Map(positions.getState(view.state));
    map.delete(id);
    view.dispatch(view.state.tr.setMeta(positions, map));
  }
  function importFiles(view: EditorView, source: ClipboardFiles, id: symbol | undefined, explicit = false, success = "") {
    const context = options();
    if (!context || !id) return;
    const originalTarget = context.target();
    const backend = context.backend ?? nativeAxisAttachments;
    const active = () => !disposed && positions.getState(view.state)?.has(id);
    const acquired = acquireClipboardFiles(source);
    const run = async () => {
      const result = await acquired;
      if ("error" in result) throw result.error;
      const { files } = result;
      if (!active()) { if (!disposed) report(lostPosition); return; }
      if (!files.length) { if (explicit) report(emptyAttachmentClipboard); return; }
      const oversized = files.find(file => file.size > maximumAttachmentSize);
      if (oversized) throw Error("附件超过 32 MiB：" + oversized.name);
      report("正在导入附件…");
      const target = originalTarget ?? await (context.target() ?? context.prepare?.());
      if (!target || disposed) { if (!disposed) report(""); return; }
      const sameDocument = () => JSON.stringify(target) === JSON.stringify(options()?.target());
      const added: AxisAttachment[] = [];
      try {
        for (const file of files) {
          if (!active() || !sameDocument()) throw Error(lostPosition);
          const result = await backend.importFile(target, file);
          const parsed = parseAxisAttachment(result.markdown);
          if (!parsed || parsed.href !== result.href || parsed.image !== result.image)
            throw Error("未能识别附件链接。");
          added.push(result);
          if (result.image) fresh.set(result.href, file);
        }
      } finally {
        // Never split the DOM while the IME still owns its composing text.
        while (!disposed && (composing || view.composing)) await new Promise<void>(done => { resume = done; });
        if (added.length && !disposed) {
          const pos = positions.getState(view.state)?.get(id);
          if (pos === undefined || !sameDocument() || !insertAttachments(view, pos, added)) throw Error(lostPosition);
        }
      }
      if (!disposed) report(success);
    };
    const pending = queue = queue.then(run).catch(e => {
      if (!disposed) report(e instanceof Error ? e.message : String(e));
    }).finally(() => { fresh.clear(); release(view, id); });
    if (context.pending) {
      context.pending.current = pending;
      void pending.then(() => { if (context.pending?.current === pending) context.pending.current = null; });
    }
  }
  function transfer(view: EditorView, data: DataTransfer | null, pos?: number) {
    if (!options()) return false;
    const files = transferredFiles(data);
    if (!files.length) return false;
    importFiles(view, files, reserve(view, pos));
    return true;
  }
  function nodeView(node: DocNode): NodeView {
    const file = node.attrs.file as AxisAttachment;
    const dom = document.createElement("div");
    dom.contentEditable = "false";
    dom.dataset.rowId = String(node.attrs.row.id);
    dom.className = "axis-markdown-attachment " + (file.image ? "axis-attachment-image-row" : "axis-attachment-file-row");
    const context = options();
    const backend = context?.backend ?? nativeAxisAttachments;
    if (!context) {
      dom.textContent = file.name;
      return { dom };
    }
    const destroy = mountAxisAttachment(dom, file, () => options()?.target() ?? null, backend, report, fresh.get(file.href));
    return { dom, ignoreMutation: () => true,
      stopEvent: event => event.target instanceof Element && !!event.target.closest("button"), destroy };
  }
  return {
    plugin, nodeView, reserve, release, importFiles, transfer,
    rebind(before: EditorState, after: EditorState, locate: (pos: number) => number | undefined) {
      const previous = positions.getState(before);
      if (!previous?.size) return after;
      const mapped = new Map<symbol, number>();
      previous.forEach((pos, id) => { const next = locate(pos); if (next !== undefined) mapped.set(id, next); });
      return after.apply(after.tr.setMeta(positions, mapped));
    },
    compositionStarted() { composing = true; },
    compositionEnded() { composing = false; resume?.(); resume = undefined; },
    dispose() { disposed = true; resume?.(); fresh.clear(); },
  };
}
