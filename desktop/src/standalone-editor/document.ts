import type { Row } from "../PreviewEditSync";
import { isAxisChildPageTarget } from "../AxisPageLinks";

export type DiskFile = { path: string; name: string; content: string; version: string };
export type Body =
  | { mode: "source"; content: string }
  | { mode: "rich"; content: string; initialRows: Row[]; rows: Row[]; savedRows?: Row[]; layoutVersion?: 4 | 5;
      title?: string; savedTitle?: string };
export type WorkingDocument = { file: DiskFile | null; body: Body; draftId?: string; importedHrefs?: string[]; importedPages?: string[] };

export function isChildFile(file: DiskFile | null) {
  return !!file && isAxisChildPageTarget("./" + file.path.split(/[\\/]/).slice(-2).join("/"));
}

// Keep the original heading, separators and BOM byte-for-byte until edited.
export function splitPageTitle(content: string) {
  const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
  const raw = content.slice(bom.length);
  const heading = /^( {0,3}#[ \t]+)([^\r\n]*)((?:\r\n|\r|\n){0,2})/.exec(raw);
  return { bom, title: heading?.[2] ?? "", prefix: heading?.[0] ?? "",
    body: raw.slice(heading?.[0].length ?? 0) };
}

export function withPageTitle(original: string, title: string, body: string) {
  const parts = splitPageTitle(original);
  if (title === parts.title && (!title || !body || /[\r\n]$/.test(parts.prefix))) return parts.bom + parts.prefix + body;
  if (!title.trim()) return parts.bom + body;
  const newline = /\r\n|\r|\n/.exec(original)?.[0] ?? "\n";
  const heading = parts.prefix ? parts.prefix.replace(/^( {0,3}#[ \t]+)[^\r\n]*/, (_, marker: string) => marker + title) : "# " + title;
  return parts.bom + heading + (body && !/[\r\n]$/.test(heading) ? newline + newline : "") + body;
}

export function documentName(doc: WorkingDocument | null) {
  if (doc && isChildFile(doc.file)) {
    const title = doc.body.mode === "rich" ? doc.body.title : splitPageTitle(doc.body.content).title;
    return (title?.trim() || "未命名页面") + ".md";
  }
  return doc?.file?.name ?? "未命名.md";
}

export function attachmentTarget(doc: WorkingDocument | null) {
  if (doc?.file) return { path: doc.file.path };
  return doc?.draftId ? { draftId: doc.draftId } : null;
}

export function richDocument(file: DiskFile | null, content: string, rows: Row[]): WorkingDocument {
  return { file, body: { mode: "rich", content, initialRows: rows, rows, layoutVersion: 5 } };
}

export async function layoutDocument(file: DiskFile | null, content: string, layout: (markdown: string) => Promise<Row[]>) {
  const page = isChildFile(file) ? splitPageTitle(content) : null;
  const doc = richDocument(file, content, await layout(page?.body ?? content));
  if (doc.body.mode === "rich" && page) doc.body.title = page.title;
  return doc;
}

export function rowsChanged(body: Extract<Body, { mode: "rich" }>, baseline = body.initialRows) {
  return body.rows !== baseline && (body.rows.length !== baseline.length ||
    body.rows.some((row, i) => {
      const old = baseline[i];
      return row.id !== old.id || row.text !== old.text || row.softBreakBefore !== old.softBreakBefore;
    }));
}

export function isDirty({ file, body }: WorkingDocument) {
  if (body.mode === "rich" && body.savedRows) return rowsChanged(body, body.savedRows) || body.title !== body.savedTitle;
  return body.content !== (file?.content ?? "") || (body.mode === "rich" &&
    (rowsChanged(body) || (body.title !== undefined && body.title !== splitPageTitle(body.content).title)));
}

export const textareaValue = (text: string) => text.replace(/\r\n?/g, "\n");

// Textareas expose LF even for CRLF input. Splice the changed range into
// the original, choosing a nearby line ending only for inserted newlines.
export function sourceInput(raw: string, next: string, baseline: string, selectionStart?: number) {
  const previous = textareaValue(raw);
  if (previous === next) return raw;
  if (textareaValue(baseline) === next) return baseline;
  let first = 0;
  const prefixLimit = Math.min(previous.length, next.length, selectionStart ?? Infinity);
  while (first < prefixLimit && previous[first] === next[first]) first++;
  let oldEnd = previous.length, newEnd = next.length;
  while (oldEnd > first && newEnd > first && previous[oldEnd - 1] === next[newEnd - 1]) {
    oldEnd--; newEnd--;
  }
  // An IME or word-delete can change text before the reported selection.
  while (first < oldEnd && first < newEnd && previous[first] === next[first]) first++;
  let startOffset = first, endOffset = oldEnd;
  for (const match of raw.matchAll(/\r\n/g)) {
    if (match.index! < startOffset) startOffset++;
    if (match.index! < endOffset) endOffset++;
    else break;
  }
  const head = raw.slice(0, startOffset), tail = raw.slice(endOffset);
  const eol = /\r\n|\r|\n/.exec(raw.slice(startOffset))?.[0] ??
    head.match(/(?:\r\n|\r|\n)(?=[^\r\n]*$)/)?.[0] ?? "\r\n";
  return head + next.slice(first, newEnd).replace(/\n/g, eol) + tail;
}
