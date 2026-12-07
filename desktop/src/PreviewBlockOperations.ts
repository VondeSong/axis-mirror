import type { Draft, Row } from "./PreviewEditSync";

export const blockTypes = {
  body: "正文",
  h1: "一级标题",
  h2: "二级标题",
  h3: "三级标题",
  bullet: "项目符号列表",
  numbered: "编号列表",
  task: "待办事项",
  quote: "引用",
} as const;
export type BlockType = keyof typeof blockTypes;
export type Placement = "before" | "after" | "inside";
type Provider = "craft" | "obsidian";
export function structural(draft: Draft, row: Row, provider: Provider) {
  return (
    (draft.layoutVersion ?? 1) >= 3 &&
    !row.editKind &&
    !draft.structureConflict &&
    !Object.keys(draft.conflicts ?? {}).length &&
    (provider === "obsidian" ? row.group !== null : row.blockStyle !== undefined)
  );
}
const markdownMarker =
  /^( *)(#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d+[.)][ \t]+|>[ \t]?)/;
const markers: Record<BlockType, string> = {
  body: "",
  h1: "# ",
  h2: "## ",
  h3: "### ",
  bullet: "- ",
  numbered: "1. ",
  task: "- [ ] ",
  quote: "> ",
};
export function inspectBlock(row: Row, provider: Provider) {
  if (provider === "craft")
    return { type: row.blockStyle ?? "body", depth: row.depth ?? 0, indent: "", marker: "", body: row.text };
  const match = markdownMarker.exec(row.text);
  const indent = match?.[1] ?? "",
    marker = match?.[2] ?? "";
  const type: BlockType = marker.startsWith("#")
    ? (["h1", "h2", "h3"] as const)[Math.min(3, marker.trim().length) - 1]
    : marker.startsWith(">")
      ? "quote"
      : marker.includes("[")
        ? "task"
        : /^\d/.test(marker)
          ? "numbered"
          : marker
            ? "bullet"
            : "body";
  return { type, depth: indent.length, indent, marker, body: row.text.slice((match?.[0] ?? "").length) };
}
export function isList(type: BlockType) {
  return type === "bullet" || type === "numbered" || type === "task";
}
export function listPasteBodies(type: BlockType, lines: string[]): string[] {
  if (type !== "bullet" && type !== "numbered") return lines;
  const marker = type === "bullet" ? /^[-+*] / : /^\d{1,9}[.)] /;
  const bodies: string[] = [];
  let marked = 0;
  for (const line of lines) {
    if (line === "") {
      bodies.push("");
      continue;
    }
    const prefix = marker.exec(line);
    if (!prefix) return lines;
    const body = line.slice(prefix[0].length);
    // Nested blocks, tasks and indented text keep their literal clipboard content.
    if (markdownMarker.test(body) || /^(?:\s|\[[ xX]\](?:\s|$)|`{3,}|~{3,})/.test(body)) return lines;
    bodies.push(body);
    marked++;
  }
  return marked >= 2 ? bodies : lines;
}
export function withBody(row: Row, provider: Provider, body: string) {
  const { indent, marker } = inspectBlock(row, provider);
  return { ...row, text: indent + marker + body };
}
export function convert(row: Row, provider: Provider, type: BlockType): Row {
  const info = inspectBlock(row, provider);
  if (provider === "craft")
    return { ...row, blockStyle: type, checked: type === "task" ? (row.checked ?? false) : undefined };
  return { ...row, text: (isList(type) ? info.indent : "") + markers[type] + info.body };
}
let nextLocalId = 1_000_000_000;
export function allocateId(rows: Row[]) {
  const ids = new Set(rows.map((row) => row.id));
  while (ids.has(nextLocalId)) nextLocalId++;
  return nextLocalId++;
}
export function sibling(row: Row, rows: Row[], provider: Provider, body: string): Row {
  const info = inspectBlock(row, provider);
  const base: Row = {
    id: allocateId(rows),
    text: body,
    group: row.group ?? 0,
    ...(row.moveGroup === undefined ? {} : { moveGroup: row.moveGroup }),
  };
  if (provider === "craft")
    return {
      ...base,
      blockStyle: isList(info.type) || info.type === "quote" ? info.type : "body",
      depth: info.depth,
      ...(info.type === "task" ? { checked: false } : {}),
    };
  if (!isList(info.type) && info.type !== "quote") return base;
  let marker = info.marker;
  if (info.type === "task") marker = marker.replace(/\[[xX]\]/, "[ ]");
  if (/^\d/.test(marker))
    marker = marker.replace(/^\d+/, (n) => String(Math.min(999_999_999, Number(n) + 1)));
  return { ...base, text: info.indent + marker + body };
}
function atDepth(row: Row, provider: Provider, depth: number, extraSpaces: number) {
  if (provider === "craft") return { ...row, depth };
  const { indent, marker, body } = inspectBlock(row, provider);
  return { ...row, text: " ".repeat(Math.max(0, indent.length + extraSpaces)) + marker + body };
}
export function subtreeEnd(draft: Draft, index: number, provider: Provider) {
  const root = draft.rows[index];
  const level = inspectBlock(root, provider).depth;
  let end = index + 1;
  while (end < draft.rows.length) {
    const child = draft.rows[end];
    if (
      !structural(draft, child, provider) ||
      (provider === "obsidian" && child.group !== root.group) ||
      inspectBlock(child, provider).depth <= level
    )
      break;
    end++;
  }
  return end;
}
export function convertBlock(draft: Draft, index: number, provider: Provider, type: BlockType): Row[] | null {
  const row = draft.rows[index],
    original = inspectBlock(row, provider);
  if (original.type === type) return draft.rows;
  const replacement = convert(row, provider, type);
  const rows = draft.rows.slice();
  rows[index] = replacement;
  if (provider === "craft") return rows;
  const end = subtreeEnd(draft, index, provider);
  // A Markdown paragraph cannot own list children or stay within a list as a sibling item.
  if ((end > index + 1 || original.depth > 0) && !isList(type)) return null;
  const changedWidth = markerWidth(inspectBlock(replacement, provider).marker) - markerWidth(original.marker);
  for (let i = index + 1; changedWidth && i < end; i++) rows[i] = atDepth(rows[i], provider, 0, changedWidth);
  return rows;
}
function markerWidth(marker: string) {
  return /^(?:[-*+]|\d+[.)])\s+/.exec(marker)?.[0].length ?? 2;
}
export function placeBlocks(
  draft: Draft,
  from: number,
  to: number,
  placement: Placement,
  provider: Provider,
): Row[] | null {
  const rows = draft.rows,
    root = rows[from],
    target = rows[to];
  if (
    !root ||
    !target ||
    from === to ||
    (provider === "obsidian" && root.group !== target.group) ||
    !structural(draft, root, provider) ||
    !structural(draft, target, provider)
  )
    return null;
  if (
    provider === "craft" &&
    rows.slice(Math.min(from, to), Math.max(from, to) + 1).some((row) => !structural(draft, row, provider))
  )
    return null;
  const end = subtreeEnd(draft, from, provider);
  if (to >= from && to < end) return null;
  const a = inspectBlock(root, provider),
    b = inspectBlock(target, provider);
  const level = b.depth + Number(placement === "inside");
  if (
    provider === "obsidian" &&
    ((level > 0 && !isList(a.type)) || (placement === "inside" && !isList(b.type)))
  )
    return null;
  const offset = level - a.depth;
  // Markdown child indentation follows the parent marker width and padding.
  const itemWidth = markerWidth(b.marker);
  const extraSpaces = b.indent.length - a.indent.length + (placement === "inside" ? itemWidth : 0);
  const moved = rows.slice(from, end);
  if (provider === "craft" && moved.some((row) => inspectBlock(row, provider).depth + offset > 3))
    return null;
  let at = placement === "before" ? to : subtreeEnd(draft, to, provider);
  if (at >= end) at -= moved.length;
  if (at === from && !(provider === "craft" ? offset : extraSpaces)) return null;
  const result = rows.slice();
  result.splice(from, moved.length);
  result.splice(
    at,
    0,
    ...moved.map((row) =>
      offset || extraSpaces
        ? atDepth(row, provider, inspectBlock(row, provider).depth + offset, extraSpaces)
        : row,
    ),
  );
  return result;
}
export function changeDepth(draft: Draft, index: number, outdent: boolean, provider: Provider) {
  const row = draft.rows[index];
  const depth = inspectBlock(row, provider).depth;
  for (let i = index - 1; i >= 0; i--) {
    const previous = draft.rows[i];
    if (!structural(draft, previous, provider) || (provider === "obsidian" && previous.group !== row.group))
      break;
    const level = inspectBlock(previous, provider).depth;
    if (outdent ? level < depth : level === depth)
      return placeBlocks(draft, index, i, outdent ? "after" : "inside", provider);
    if (level < depth) break;
  }
  return null;
}

export function stepBlocks(draft: Draft, index: number, direction: number, provider: Provider) {
  const rows = draft.rows,
    root = rows[index];
  if (!root || !structural(draft, root, provider)) return null;
  const depth = inspectBlock(root, provider).depth;
  let neighbor = direction > 0 ? subtreeEnd(draft, index, provider) : index - 1;
  while (neighbor >= 0 && neighbor < rows.length) {
    const other = rows[neighbor];
    if (!structural(draft, other, provider)) return null;
    const level = inspectBlock(other, provider).depth;
    if (level === depth)
      return placeBlocks(draft, index, neighbor, direction > 0 ? "after" : "before", provider);
    if (level < depth || direction > 0) return null;
    neighbor--;
  }
  return null;
}

export function blockLabels(rows: Row[], provider: Provider) {
  const ancestors: number[] = [];
  const counters: number[] = [];
  return rows.map((row) => {
    const info = inspectBlock(row, provider);
    let depth = info.depth;
    if (provider === "obsidian") {
      if (row.group === null || !isList(info.type)) ancestors.length = 0;
      while (ancestors.length && ancestors[ancestors.length - 1] >= info.indent.length) ancestors.pop();
      depth = ancestors.length;
      if (isList(info.type) && row.group !== null) ancestors.push(info.indent.length);
    }
    counters.length = depth + 1;
    counters[depth] = info.type === "numbered" ? (counters[depth] ?? 0) + 1 : 0;
    return { depth, number: provider === "craft" ? counters[depth] + "." : info.marker.trim() };
  });
}
