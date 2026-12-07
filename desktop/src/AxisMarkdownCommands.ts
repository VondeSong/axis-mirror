import { Fragment } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { AllSelection, NodeSelection, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { allocateId, changeDepth, convertBlock, inspectBlock, sibling, stepBlocks, type BlockType } from "./PreviewBlockOperations";
import type { Row } from "./PreviewEditSync";
import { markdownNode, markdownRows, markdownSchema } from "./AxisMarkdownModel";

export function applyRows(view: EditorView, before: Row[], after: Row[] | null) {
  if (!after) return false;
  let first = 0;
  while (first < before.length && before[first] === after[first]) first++;
  if (first === before.length) return false;
  let end = before.length;
  while (end > first && before[end-1] === after[end-1]) end--;
  const positions: number[] = [];
  view.state.doc.forEach((_, pos) => { positions.push(pos); });
  positions.push(view.state.doc.content.size);
  const selection = view.state.selection;
  const tr = closeHistory(view.state.tr).replaceWith(positions[first], positions[end],
    Fragment.fromArray(after.slice(first,end).map(markdownNode)));
  if (selection instanceof TextSelection) {
    let anchor: number | undefined, head: number | undefined;
    tr.doc.forEach((node, pos) => {
      if (!node.isTextblock) return;
      if (node.attrs.row.id === selection.$anchor.parent.attrs.row?.id)
        anchor = pos + 1 + Math.min(node.content.size, selection.$anchor.parentOffset);
      if (node.attrs.row.id === selection.$head.parent.attrs.row?.id)
        head = pos + 1 + Math.min(node.content.size, selection.$head.parentOffset);
    });
    if (anchor !== undefined && head !== undefined) tr.setSelection(TextSelection.create(tr.doc, anchor, head));
  }
  view.dispatch(tr);
  return view.state.doc.eq(tr.doc);
}
export function changeBlock(view: EditorView, id: number, action: BlockType | -1 | 1 | "check" | "insert" | "indent" | "outdent") {
  const rows = markdownRows(view.state.doc);
  const index = rows.findIndex(row => row.id === id);
  if (index < 0 || rows[index].group === null) return false;
  const draft = { rows, identity: "", version: "", layoutVersion: 4 };
  if (action === "insert") {
    const next = markdownNode(sibling(rows[index], rows, "obsidian", ""));
    let pos = 0;
    for (let i = 0; i <= index; i++) pos += view.state.doc.child(i).nodeSize;
    const tr = view.state.tr.insert(pos, next);
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)));
    return true;
  }
  if (action === "indent" || action === "outdent")
    return applyRows(view, rows, changeDepth(draft, index, action === "outdent", "obsidian"));
  if (action === "check") {
    const text = rows[index].text.replace(/^(\s*(?:[-+*]|\d+[.)])\s+\[)([ xX])(\])/, (_, a, flag, b) =>
      a + (flag === " " ? "x" : " ") + b);
    return applyRows(view, rows, rows.map((row, i) => i === index ? { ...row, text } : row));
  }
  return applyRows(view, rows, typeof action === "number" ? stepBlocks(draft,index,action,"obsidian")
    : convertBlock(draft,index,"obsidian",action));
}
export type AxisInlineStyle = "bold" | "italic" | "highlight" | "strike" | "code";
export type AxisTextBlock = BlockType | "h4" | "h5" | "h6";
const tokens: Record<AxisInlineStyle, string> = { bold: "**", italic: "*", highlight: "==", strike: "~~", code: "`" };

export function styleSelection(view: EditorView, kind: AxisInlineStyle) {
  const { state } = view;
  const { from, to, $from, empty } = state.selection;
  const first = state.selection instanceof AllSelection ? state.doc.firstChild : $from.parent;
  if (!first?.isTextblock) return false;
  const type = kind === "highlight" ? markdownSchema.marks.highlight : markdownSchema.marks.sourceMark;
  let any = false, allSelected = true, blocked = false;
  state.doc.nodesBetween(from, to, node => {
    if (node.isBlock && (!node.isTextblock || node.attrs.row.group !== first.attrs.row.group)) blocked = true;
    if (!node.isText) return;
    const mark = type.isInSet(node.marks);
    any = true;
    if (node.marks.some(existing => existing.type !== type || existing.attrs.kind !== kind)) blocked = true;
    if (!mark) allSelected = false;
  });
  const marks = state.storedMarks ?? $from.marks();
  const current = type.isInSet(marks);
  if (blocked || (empty && marks.some(m => m.type !== type || m.attrs.kind !== kind))) return false;
  const token = tokens[kind];
  const mark = kind === "highlight" ? type.create() : type.create({ kind, open: token, close: token, start: from });
  const tr = closeHistory(state.tr);
  if (empty) {
    if (current) tr.removeStoredMark(type);
    else tr.addStoredMark(mark);
  } else if (any && allSelected) tr.removeMark(from, to, type);
  else tr.addMark(from, to, mark);
  view.dispatch(tr);
  return view.state.doc === tr.doc;
}
export interface AxisBlockAnchor { id: number; side: "before" | "after" }

export function selectedBlock(state: EditorState): AxisBlockAnchor | undefined {
  const selection = state.selection;
  const node = selection instanceof AllSelection ? state.doc.lastChild :
    selection instanceof NodeSelection ? selection.node : selection.$head.parent;
  if (!node) return;
  const row: Row | undefined = node.attrs.row;
  if (!row || row.group === null || node.type.name === "protected") return;
  let safe = true;
  state.doc.nodesBetween(selection.from, selection.to, other => {
    if (other.type.name === "protected" || other.attrs.row?.group !== row.group) safe = false;
    return false;
  });
  if (safe) return { id: row.id, side: node.isTextblock && !node.content.size ? "before" : "after" };
}

export function sidebarFormat(state: EditorState) {
  const { selection } = state;
  const anchor = selectedBlock(state);
  if (!anchor) return { block: "", mark: "", writable: false, anchored: false };
  const isText = selection instanceof TextSelection || selection instanceof AllSelection;
  let block: string | undefined, mark: string | undefined;
  if (selection.empty && isText) {
    block = selection.$head.parent.attrs.kind;
    mark = (state.storedMarks ?? selection.$head.marks())[0]?.attrs.kind;
  } else {
    state.doc.nodesBetween(selection.from, selection.to, node => {
      if (node.isBlock) {
        const kind = node.isTextblock ? node.attrs.kind : node.type.name;
        block = block === undefined || block === kind ? kind : "";
      }
      if (node.isText) {
        const kind = node.marks[0]?.attrs.kind ?? "";
        mark = mark === undefined || mark === kind ? kind : "";
      }
    });
  }
  return { block: block ?? "", mark: mark ?? "", writable: isText, anchored: true };
}

export function formatSelectedBlocks(view: EditorView, type: AxisTextBlock) {
  if (!selectedBlock(view.state)) return false;
  const selection = view.state.selection, rows = markdownRows(view.state.doc);
  const first = selection.$from.index(0), last = Math.min(selection.$to.index(0), rows.length - 1);
  let after = rows;
  for (let i = first; i <= last; i++) {
    if (!view.state.doc.child(i).isTextblock) return false;
    const heading = /^h[1-6]$/.test(type);
    const next = convertBlock({ rows: after, identity: "", version: "", layoutVersion: 4 }, i, "obsidian",
      heading ? "h1" : type as BlockType);
    if (!next) return false;
    if (heading) {
      const text = "#".repeat(Number(type[1])) + " " + inspectBlock(after[i], "obsidian").body;
      if (after[i].text !== text) {
        after = next.slice();
        after[i] = { ...after[i], text };
      }
    } else after = next;
  }
  return after === rows || applyRows(view, rows, after);
}

export function editSidebarBlock(view: EditorView, anchor: AxisBlockAnchor,
  kind: "text" | "page" | "divider" | "note" | "codeBlock" | "table" | "replacePage" | "deletePage", pageSource?: string) {
  const { state } = view;
  const rows = markdownRows(state.doc);
  const index = rows.findIndex(row => row.id === anchor.id);
  if (index < 0) return false;
  const base = rows[index], node = state.doc.child(index);
  if (base.group === null || node.type.name === "protected") return false;
  const from = state.doc.resolve(0).posAtIndex(index);
  const tr = closeHistory(state.tr);
  if (kind === "replacePage" || kind === "deletePage") {
    if (node.type.name !== "pageLink") return false;
    if (kind === "deletePage") tr.delete(from, from + node.nodeSize);
    else {
      if (!pageSource) return false;
      const replacement = markdownNode({ ...base, text: pageSource });
      if (replacement.type.name !== "pageLink") return false;
      tr.replaceWith(from, from + node.nodeSize, replacement);
    }
  } else {
    const at = anchor.side === "before" ? from : from + node.nodeSize;
    const newRow = (text: string): Row => ({
      id: allocateId(rows), text, group: base.group,
      ...(base.moveGroup === undefined ? {} : { moveGroup: base.moveGroup }),
    });
    const block = markdownNode(newRow(kind === "note" ? "> [!NOTE]" : pageSource ?? (kind === "divider" ? "---" : "")));
    if (kind === "page" && block.type.name !== "pageLink") return false;
    if ((kind === "codeBlock" || kind === "table") && (block.type.name !== "structuredBlock" || block.attrs.kind !== kind)) return false;
    if (kind === "note") {
      const body = markdownNode({ ...newRow("> "), softBreakBefore: true });
      tr.insert(at, [block, body]);
      tr.setSelection(TextSelection.create(tr.doc, at + block.nodeSize + 1));
    } else {
      tr.insert(at, block);
      tr.setSelection(block.isTextblock ? TextSelection.create(tr.doc, at + 1) : NodeSelection.create(tr.doc, at));
    }
  }
  view.dispatch(tr.scrollIntoView());
  return view.state.doc.eq(tr.doc);
}

export function replacement(state: EditorState, from: number, to: number, text: string) {
  const selection = state.selection;
  if (selection instanceof NodeSelection && selection.from === from && selection.to === to &&
      selection.node.isAtom && selection.node.type.name !== "protected")
    return closeHistory(state.tr).replaceWith(from, to, markdownNode({ ...selection.node.attrs.row, text }));
  if (from === 0 && to === state.doc.content.size && state.doc.firstChild?.isTextblock) {
    const first = state.doc.firstChild;
    return state.tr.replaceWith(from, to, first.copy(Fragment.from(markdownSchema.text(text))));
  }
  const $from = state.doc.resolve(from);
  const inline = $from.nodeAfter;
  if (from !== to && inline?.isText && inline.marks.length && to-from <= inline.nodeSize)
    return state.tr.replaceWith(from,to,markdownSchema.text(text,inline.marks));
  return state.tr.insertText(text,from,to);
}
