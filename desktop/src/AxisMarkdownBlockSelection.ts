import { closeHistory, redo, undo } from "@tiptap/pm/history";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { markdownRow } from "./AxisMarkdownModel";

interface Blocks { ids: Set<number>; anchor?: number }
interface Selected extends Blocks { decorations: DecorationSet }
const selectionKey = new PluginKey<Selected>("axis-block-selection");
const empty: Selected = { ids: new Set(), decorations: DecorationSet.empty };

export function blockSelectionPlugin(available: () => boolean, menu: (id: number) => void,
  notice: (message: string) => void, newline: () => string) {
  return new Plugin<Selected>({
    key: selectionKey,
    state: {
      init: () => empty,
      apply(tr, previous) {
        const change: Blocks | undefined = tr.getMeta(selectionKey);
        if (!change && (!tr.docChanged || !previous.ids.size)) return previous;
        const selected = change ?? previous;
        if (!selected.ids.size) return empty;
        // Match by immutable row identities, including a reorder or undo that
        // replaces a whole range. Position mapping alone drops those nodes.
        const ids = new Set<number>(), marks: Decoration[] = [];
        tr.doc.forEach((node, pos) => {
          const id = node.attrs.row.id;
          if (!selected.ids.has(id)) return;
          ids.add(id);
          marks.push(Decoration.node(pos, pos + node.nodeSize, { "data-axis-block-selected": "true" }));
        });
        if (!ids.size) return empty;
        return { ids, anchor: ids.has(selected.anchor!) ? selected.anchor : ids.values().next().value,
          decorations: DecorationSet.create(tr.doc, marks) };
      },
    },
    props: { decorations: state => selectionKey.getState(state)?.decorations },
    view: view => bindBlockSelection(view, available, menu, notice, newline),
  });
}

function bindBlockSelection(view: EditorView, available: () => boolean, menu: (id: number) => void,
  notice: (message: string) => void, newline: () => string) {
  const paper = view.dom.closest<HTMLElement>(".axis-md-writing")!;
  const oldTabIndex = paper.getAttribute("tabindex");
  paper.tabIndex = -1;
  const events = new AbortController();
  const capture = { capture: true, signal: events.signal };
  const state = () => selectionKey.getState(view.state) ?? empty;
  let selectionNotice = false;
  const report = (message: string) => { selectionNotice = true; notice(message); };
  const rows = () => Array.from(view.dom.children).filter((el): el is HTMLElement =>
    el instanceof HTMLElement && el.hasAttribute("data-row-id") && !el.hidden);
  const rowId = (el: HTMLElement) => Number(el.dataset.rowId);
  const gripRow = (event: MouseEvent) => {
    const grip = event.target instanceof Element && event.target.closest(".axis-markdown-grip");
    const row = grip && grip.closest<HTMLElement>("[data-row-id]");
    return row && row.parentElement === view.dom ? row : null;
  };
  function select(ids: Set<number>, anchor?: number, atom?: HTMLElement) {
    if (selectionNotice) { selectionNotice = false; notice(""); }
    const tr = view.state.tr.setMeta(selectionKey, { ids, anchor });
    if (atom) {
      const pos = view.posAtDOM(atom, 0), node = view.state.doc.nodeAt(pos);
      if (node?.isAtom && NodeSelection.isSelectable(node)) tr.setSelection(NodeSelection.create(tr.doc, pos));
    }
    view.dispatch(tr);
  }
  function range(order: number[], from: number, to: number) {
    const start = order.indexOf(from), end = order.indexOf(to);
    return start < 0 || end < 0 ? [to] : order.slice(Math.min(start, end), Math.max(start, end) + 1);
  }
  const preserveFocus = () => paper.focus({ preventScroll: true });
  paper.addEventListener("click", event => {
    const row = gripRow(event);
    if (!row) {
      if (state().ids.size && event.target instanceof Element && view.dom.contains(event.target) &&
          event.target.closest("[data-row-id]")) select(new Set());
      return;
    }
    if (!available()) return;
    event.preventDefault();
    event.stopPropagation();
    const id = rowId(row), previous = state();
    const toggle = event.ctrlKey || event.metaKey;
    if (event.shiftKey && previous.anchor !== undefined) {
      const ids = range(rows().map(rowId), previous.anchor, id);
      select(new Set(toggle ? [...previous.ids, ...ids] : ids), previous.anchor);
    } else if (toggle) {
      const ids = new Set(previous.ids);
      if (ids.has(id)) ids.delete(id); else ids.add(id);
      select(ids, ids.has(id) ? id : previous.anchor);
    } else if (previous.ids.size === 1 && previous.ids.has(id) && row.matches("p,h1,h2,h3,h4,h5,h6,blockquote")) {
      menu(id);
      return;
    } else {
      select(new Set([id]), id, row);
    }
    // While blocks own the selection, IME/ordinary typing must never enter the
    // previous text caret. The explicit selection keeps its own keyboard focus.
    preserveFocus();
  }, capture);

  let sweep: { pointer: number; origin: number; last?: number; base: number[]; top: number;
    bands: { id: number; top: number; bottom: number }[] } | undefined;
  function finish() {
    if (!sweep) return;
    const pointer = sweep.pointer;
    sweep = undefined;
    if (paper.hasPointerCapture?.(pointer)) paper.releasePointerCapture(pointer);
    view.dom.classList.remove("axis-md-range-selecting");
  }
  function nearest(y: number, bands: NonNullable<typeof sweep>["bands"]) {
    return bands.reduce((best, item) => {
      const distance = (band: typeof item) => Math.max(band.top - y, y - band.bottom, 0);
      return distance(item) < distance(best) ? item : best;
    });
  }
  paper.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.isPrimary === false || !available() || gripRow(event)) return;
    const docRect = view.dom.getBoundingClientRect(), previous = state();
    if (event.pointerType === "touch" || event.clientX >= docRect.left ||
        (event.target instanceof Element && event.target.closest("a,button,input,textarea"))) {
      if (previous.ids.size) select(new Set());
      return;
    }
    const bands = rows().map(row => {
      const { top, bottom } = row.getBoundingClientRect();
      return { id: rowId(row), top, bottom };
    }).filter(band => band.bottom > band.top);
    if (!bands.length || event.clientY < bands[0].top || event.clientY > bands[bands.length-1].bottom) {
      if (previous.ids.size) select(new Set());
      return;
    }
    event.preventDefault();
    const id = nearest(event.clientY, bands).id;
    const origin = event.shiftKey ? previous.anchor ?? id : id;
    const base = event.ctrlKey || event.metaKey ? [...previous.ids] : [];
    sweep = { pointer: event.pointerId, origin, base, last: id, top: docRect.top, bands };
    if (event.isTrusted) paper.setPointerCapture?.(event.pointerId);
    select(new Set([...base, ...range(bands.map(b => b.id), origin, id)]), origin);
    view.dom.classList.add("axis-md-range-selecting");
    preserveFocus();
  }, capture);
  window.addEventListener("pointermove", event => {
    if (!sweep || sweep.pointer !== event.pointerId) return;
    const id = nearest(event.clientY + sweep.top - view.dom.getBoundingClientRect().top, sweep.bands).id;
    if (id === sweep.last) return;
    sweep.last = id;
    select(new Set([...sweep.base, ...range(sweep.bands.map(b => b.id), sweep.origin, id)]), sweep.origin);
  }, capture);
  const endPointer = (event: PointerEvent) => { if (sweep?.pointer === event.pointerId) finish(); };
  window.addEventListener("pointerup", endPointer, capture);
  window.addEventListener("pointercancel", endPointer, capture);
  paper.addEventListener("lostpointercapture", endPointer, capture);
  window.addEventListener("blur", finish, { signal: events.signal });
  function removeBlocks() {
    if (!available()) return false;
    const { ids } = state(), doc = view.state.doc;
    const spans: { pos: number; end: number; index: number }[] = [];
    doc.forEach((node, pos, index) => {
      if (ids.has(node.attrs.row.id)) spans.push({ pos, end: pos + node.nodeSize, index });
    });
    if (!spans.length) return false;
    const first = spans[0].index, last = spans[spans.length - 1].index;
    const group = doc.child(first).attrs.row.group;
    for (let i = first; i <= last; i++) {
      const node = doc.child(i);
      if (node.type.name === "protected" || node.attrs.row.group !== group) {
        report("选区包含或跨过受保护内容，无法整体删除。");
        return false;
      }
    }
    const tr = closeHistory(view.state.tr);
    for (const span of spans.reverse()) tr.delete(span.pos, span.end);
    view.dispatch(tr.setMeta(selectionKey, { ids: new Set() }));
    view.focus();
    return true;
  }
  function copyBlocks(event: ClipboardEvent) {
    const { ids } = state();
    if (!ids.size || !event.clipboardData) return;
    const parts: string[] = [], eol = newline();
    let last = -2;
    view.state.doc.forEach((node, _, index) => {
      if (!ids.has(node.attrs.row.id)) return;
      const row = markdownRow(node);
      if (parts.length) parts.push(row.softBreakBefore && index === last + 1 ? eol : eol + eol);
      parts.push(row.text);
      last = index;
    });
    const text = parts.join("");
    event.clipboardData.setData("text/plain", text);
    event.clipboardData.setData("text/markdown", text);
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "cut") removeBlocks();
  }
  paper.addEventListener("copy", copyBlocks, capture);
  paper.addEventListener("cut", copyBlocks, capture);
  paper.addEventListener("keydown", event => {
    const { ids } = state();
    if (!ids.size || event.isComposing || (event.target instanceof Element && event.target.closest(".axis-markdown-menu"))) return;
    if (event.key === "Escape") {
      finish();
      select(new Set());
      view.focus();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      removeBlocks();
    } else if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
      const command = event.shiftKey || event.key.toLowerCase() === "y" ? redo : undo;
      if (available()) command(view.state, view.dispatch);
    } else if (event.key === "Enter" || (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1)) {
      report("已选中块，点击正文可继续输入。");
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }, capture);
  function guardInput(event: Event) {
    if (!state().ids.size) return;
    event.preventDefault();
    event.stopPropagation();
    preserveFocus();
    report("已选中块，点击正文可继续输入。");
  }
  paper.addEventListener("beforeinput", guardInput, capture);
  paper.addEventListener("compositionstart", guardInput, capture);
  const pressed = new Set<HTMLElement>();
  return {
    update(next: EditorView, previous: typeof view.state) {
      if (state() === selectionKey.getState(previous) && next.state.doc === previous.doc) return;
      for (const grip of pressed) grip.setAttribute("aria-pressed", "false");
      pressed.clear();
      if (!state().ids.size) return;
      next.dom.querySelectorAll<HTMLElement>(":scope > [data-axis-block-selected] .axis-markdown-grip").forEach(grip => {
        grip.setAttribute("aria-pressed", "true");
        pressed.add(grip);
      });
    },
    destroy() {
      finish(); events.abort();
      if (oldTabIndex === null) paper.removeAttribute("tabindex"); else paper.setAttribute("tabindex", oldTabIndex);
    },
  };
}
