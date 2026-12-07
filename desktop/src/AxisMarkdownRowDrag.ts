import type { Node as DocNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { applyRows } from "./AxisMarkdownCommands";
import { markdownRows } from "./AxisMarkdownModel";
import { inspectBlock, placeBlocks, stepBlocks, subtreeEnd } from "./PreviewBlockOperations";
import type { Draft, Row } from "./PreviewEditSync";

export function rowGrip(label = "段落", selectBlocks = false) {
  const grip = document.createElement("button");
  grip.type = "button";
  grip.className = "axis-markdown-grip";
  grip.draggable = true;
  grip.contentEditable = "false";
  grip.title = "拖动" + label + "（Alt + ↑ / ↓ 移动）" +
    (selectBlocks ? "。单击选中，Shift 连选，Ctrl / ⌘ 多选。再次单击已选文字块可打开格式。" : "");
  grip.setAttribute("aria-label", grip.title);
  grip.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
  if (selectBlocks) grip.setAttribute("aria-pressed", "false");
  return grip;
}

function canPass(doc: DocNode, index: number, source: DocNode) {
  const node = doc.maybeChild(index), row: Row | undefined = node?.attrs.row;
  if (!node || !row || row.group === null || row.group !== source.attrs.row.group || row.moveGroup !== source.attrs.row.moveGroup)
    return false;
  return node.isTextblock || node.type.name === "attachment" || node.type.name === "pageLink" || node.type.name === "webLink" ||
    node.attrs.kind === "table" || (source.attrs.kind === "table" && node.type.name === "divider");
}

// List moves can include descendants beyond the hovered row. Check the entire
// replaced range against the original editor nodes, including non-movable atoms.
function allowedOrder(doc: DocNode, rows: Row[], next: Row[] | null, source: DocNode) {
  if (!next) return null;
  const first = rows.findIndex((row, i) => row !== next[i]);
  if (first < 0) return null;
  let last = rows.length - 1;
  while (rows[last] === next[last]) last--;
  for (let i = first; i <= last; i++) {
    if (!canPass(doc, i, source)) return null;
  }
  return next;
}

// Carry list children with each selected parent. A multi-block move keeps the
// original indentation and atom boundaries, even for a disjoint selection.
function placeSelection(draft: Draft, selected: Set<number>, to: number, side: "before" | "after") {
  const { rows } = draft;
  const target = rows[to], depth = inspectBlock(target, "obsidian").depth;
  const moving = new Set<number>();
  for (let i = 0; i < rows.length; i++) {
    if (!selected.has(rows[i].id) || moving.has(rows[i].id)) continue;
    if (inspectBlock(rows[i], "obsidian").depth !== depth || rows[i].group !== target.group ||
        rows[i].moveGroup !== target.moveGroup) return null;
    const end = subtreeEnd(draft, i, "obsidian");
    for (let j = i; j < end; j++) moving.add(rows[j].id);
  }
  if (moving.has(target.id)) return null;
  const at = side === "before" ? to : subtreeEnd(draft, to, "obsidian");
  const kept = (r: Row) => !moving.has(r.id);
  return [...rows.slice(0, at).filter(kept), ...rows.filter(r => moving.has(r.id)), ...rows.slice(at).filter(kept)];
}

export function stepRow(view: EditorView, id: number | undefined, direction: -1 | 1) {
  const rows = markdownRows(view.state.doc), index = rows.findIndex(row => row.id === id);
  if (index < 0) return false;
  const next = stepBlocks({ rows, identity: "", version: "", layoutVersion: 4 }, index, direction, "obsidian");
  return applyRows(view, rows, allowedOrder(view.state.doc, rows, next, view.state.doc.child(index)));
}

function targetRow(view: EditorView, event: DragEvent) {
  const target = event.target instanceof Element ? event.target : null;
  const row = target?.closest<HTMLElement>("[data-row-id]");
  if (row?.parentElement === view.dom) return { row };
  // Whitespace between blocks and the paper margins are also valid targets.
  // Distance on both axes distinguishes tiles that share the same vertical band.
  if (target !== view.dom && target !== view.dom.parentElement && target !== view.dom.closest(".axis-md-writing")) return;
  let nearest: HTMLElement | undefined, distance = Infinity;
  for (const candidate of view.dom.children) {
    if (!(candidate instanceof HTMLElement) || !candidate.hasAttribute("data-row-id")) continue;
    const box = candidate.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    if (candidate.dataset.axisPair === "last" && candidate.previousElementSibling instanceof HTMLElement &&
        event.clientX < box.left && event.clientY >= box.top && event.clientY <= box.bottom) {
      const previous = candidate.previousElementSibling.getBoundingClientRect();
      if (previous.right <= event.clientX && Math.abs(previous.top - box.top) < 1)
        return { row: candidate, before: true };
    }
    const dx = Math.max(0, box.left - event.clientX, event.clientX - box.right);
    const dy = Math.max(0, box.top - event.clientY, event.clientY - box.bottom);
    if (dx * dx + dy * dy < distance) {
      nearest = candidate;
      distance = dx * dx + dy * dy;
    }
  }
  if (nearest) return { row: nearest };
}

export function installRowDrag(view: EditorView, canMove: () => boolean) {
  const paper = view.dom.closest<HTMLElement>(".axis-md-writing")!;
  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };
  let active: {
    doc: DocNode; rows: Row[]; from: number; source: HTMLElement; selected: Set<number>;
    preview: HTMLElement; line: HTMLElement; offsetX: number; offsetY: number;
    target?: number; side?: "before" | "after"; next?: Row[] | null; edge?: Element | null;
  } | undefined;
  function clear() {
    if (!active) return;
    active.source.classList.remove("axis-md-drag-source");
    active.preview.remove();
    active.line.remove();
    active = undefined;
  }
  function positionPreview(event: DragEvent) {
    if (!active) return;
    active.preview.style.transform = "translate(" + (event.clientX + active.offsetX) + "px, " +
      (event.clientY + active.offsetY) + "px)";
  }
  paper.addEventListener("dragstart", event => {
    clear();
    const grip = event.target instanceof Element && event.target.closest(".axis-markdown-grip");
    const source = grip && grip.closest<HTMLElement>("[data-row-id]");
    if (!source || source.parentElement !== view.dom) return;
    event.stopPropagation();
    if (!canMove()) { event.preventDefault(); return; }
    const doc = view.state.doc, rows = markdownRows(doc);
    const from = rows.findIndex(row => row.id === Number(source.dataset.rowId));
    if (from < 0) { event.preventDefault(); return; }
    const selected = new Set<number>();
    if (source.hasAttribute("data-axis-block-selected")) {
      view.dom.querySelectorAll<HTMLElement>(":scope > [data-axis-block-selected]").forEach(el => selected.add(Number(el.dataset.rowId)));
    }
    const rect = source.getBoundingClientRect();
    const preview = document.createElement("div"), line = document.createElement("div");
    preview.className = "axis-markdown-document axis-md-drag-preview";
    preview.inert = true;
    preview.setAttribute("aria-hidden", "true");
    preview.style.width = rect.width + "px";
    const copy = source.cloneNode(true) as HTMLElement;
    copy.classList.remove("ProseMirror-selectednode");
    copy.classList.add("axis-md-drag-copy");
    const canvas = copy.querySelector<HTMLElement>(".axis-attachment-canvas");
    // A paired image normally measures itself against its two-column paper.
    // The floating preview contains only one tile, so freeze its rendered height.
    if (canvas) canvas.style.height = rect.height + "px";
    preview.append(copy);
    if (selected.size > 1) preview.dataset.count = String(selected.size);
    line.className = "axis-md-row-drop-line";
    line.hidden = true;
    line.setAttribute("aria-hidden", "true");
    paper.append(preview, line);
    const table = source.querySelector(".axis-md-table"), tableCopy = copy.querySelector(".axis-md-table");
    if (table && tableCopy) tableCopy.scrollLeft = table.scrollLeft;
    source.classList.add("axis-md-drag-source");
    active = { doc, rows, from, source, selected, preview, line,
      offsetX: rect.left - event.clientX, offsetY: rect.top - event.clientY };
    positionPreview(event);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/x-axis-row", String(rows[from].id));
      // Chromium scales native drag images. Keep its bitmap transparent and
      // render the complete card at the original size in the editor instead.
      const blank = document.createElement("canvas");
      blank.width = blank.height = 1;
      event.dataTransfer.setDragImage(blank, 0, 0);
    }
  }, capture);
  function track(event: DragEvent) {
    const drag = active;
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    if (view.state.doc !== drag.doc || !canMove()) { clear(); return; }
    positionPreview(event);
    const hit = targetRow(view, event), target = hit?.row;
    const rect = target?.getBoundingClientRect();
    const id = target ? Number(target.dataset.rowId) : undefined;
    const side = hit?.before || (rect && event.clientY < rect.top + rect.height / 2) ? "before" : "after";
    if (id !== drag.target || side !== drag.side) {
      drag.target = id;
      drag.side = side;
      const to = drag.rows.findIndex(row => row.id === id);
      const draft = { rows: drag.rows, identity: "", version: "", layoutVersion: 4 };
      const source = drag.doc.child(drag.from);
      let next = null;
      if (to >= 0 && canPass(drag.doc, to, source)) {
        next = drag.selected.size > 1 ? placeSelection(draft, drag.selected, to, side)
          : placeBlocks(draft, drag.from, to, side, "obsidian");
      }
      drag.next = allowedOrder(drag.doc, drag.rows, next, source);
      drag.edge = target;
      if (drag.next && side === "after") {
        const last = subtreeEnd(draft, to, "obsidian") - 1;
        if (last !== to) drag.edge = view.dom.querySelector('[data-row-id="' + drag.rows[last].id + '"]');
      }
    }
    drag.line.hidden = !rect || !drag.next;
    if (rect && drag.next) {
      const paperRect = view.dom.getBoundingClientRect();
      drag.line.style.left = paperRect.left + 4 + "px";
      drag.line.style.width = Math.max(0, paperRect.width - 8) + "px";
      const edge = drag.edge && drag.edge !== target ? drag.edge.getBoundingClientRect() : rect;
      drag.line.style.top = (side === "before" ? edge.top : edge.bottom) + "px";
    }
    if (event.dataTransfer) event.dataTransfer.dropEffect = drag.next ? "move" : "none";
    if (event.type === "drop") {
      clear();
      if (applyRows(view, drag.rows, drag.next ?? null)) view.focus();
    }
  }
  paper.addEventListener("dragenter", track, capture);
  paper.addEventListener("dragover", track, capture);
  paper.addEventListener("drop", track, capture);
  paper.addEventListener("dragleave", event => {
    if (!(event.relatedTarget instanceof Node && paper.contains(event.relatedTarget))) clear();
  }, capture);
  paper.addEventListener("keydown", event => {
    const grip = event.target instanceof Element && event.target.closest(".axis-markdown-grip");
    if (!grip || !event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    const id = Number(grip.closest<HTMLElement>("[data-row-id]")?.dataset.rowId);
    event.preventDefault();
    event.stopPropagation();
    if (canMove() && stepRow(view, id, event.key === "ArrowUp" ? -1 : 1)) {
      view.dom.querySelector<HTMLElement>('[data-row-id="' + id + '"] .axis-markdown-grip')?.focus();
    }
  }, capture);
  window.addEventListener("dragend", clear, capture);
  window.addEventListener("blur", clear, { signal: listeners.signal });
  window.addEventListener("keydown", e => { if (e.key === "Escape") clear(); }, capture);
  return () => { clear(); listeners.abort(); };
}
