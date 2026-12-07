import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes } from "mdast";
import { parseAxisAttachment } from "../AxisAttachmentSource";
import { parseMarkdownPageLink } from "../AxisMarkdownModel";
import { isAxisChildPageTarget } from "../AxisPageLinks";
import type { Row } from "../PreviewEditSync";
import { textareaValue, type Body } from "./document";

export type NoteEntry = {
  kind: "heading" | "page" | "task" | "attachment" | "match";
  text: string;
  offset: number;
  rowId?: number;
  level?: number;
  headingIndex?: number;
  checked?: boolean;
};

function inlineText(node: Nodes): string {
  if ("value" in node) return node.value;
  if ("children" in node) return node.children.map(inlineText).join("");
  return node.type === "image" ? node.alt ?? "" : "";
}

function lineEntry(line: string, offset: number, rowId?: number): NoteEntry | undefined {
  const task = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+)/.exec(line);
  if (task) return { kind: "task", text: task[2], checked: task[1] !== " ", offset, rowId };
  const text = line.trim();
  const page = parseMarkdownPageLink(text);
  if (page) return { kind: "page", text: page.alias || (isAxisChildPageTarget(page.target) ? "子页面" :
    page.target.split("/").pop() || page.target), offset, rowId };
  const attachment = parseAxisAttachment(text);
  if (attachment) return { kind: "attachment", text: attachment.name, offset, rowId };
}

function structure(raw: string, rowId?: number): NoteEntry[] {
  // Spaces retain textarea offsets and keep metadata out of the outline.
  const text = rowId === undefined ? raw.replace(/^\uFEFF?---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?=\n|$)/,
    prefix => prefix.replace(/[^\n]/g, " ")) : raw;
  if (!text.includes("\n") && !/^ {0,3}#{1,6}[ \t]/.test(text)) {
    const entry = lineEntry(text, 0, rowId);
    return entry ? [entry] : [];
  }
  const result: NoteEntry[] = [];
  let headingIndex = 0;
  function visit(node: Nodes) {
    const offset = node.position?.start.offset ?? 0;
    if (node.type === "heading") {
      result.push({ kind: "heading", text: inlineText(node), level: node.depth, headingIndex: headingIndex++, offset, rowId });
    } else if (node.type === "listItem") {
      const end = text.indexOf("\n", offset);
      const item = lineEntry(text.slice(offset, end < 0 ? undefined : end), offset, rowId);
      if (item?.kind === "task") result.push(item);
      node.children.forEach(visit);
    } else if (node.type === "paragraph") {
      let start = offset;
      for (const line of text.slice(start, node.position?.end.offset).split("\n")) {
        const item = lineEntry(line, start, rowId);
        if (item && item.kind !== "task") result.push(item);
        start += line.length + 1;
      }
    } else if ("children" in node) node.children.forEach(visit);
  }
  visit(fromMarkdown(text));
  return result;
}

// Native rows retain identity for untouched paragraphs. Typing in one row
// must not invoke the Markdown parser again for every heading in a long note.
const cachedRows = new WeakMap<Row, NoteEntry[]>();
export function noteEntries(body: Body) {
  if (body.mode === "source") return structure(textareaValue(body.content));
  return body.rows.flatMap(row => {
    let entries = cachedRows.get(row);
    if (!entries) {
      entries = structure(textareaValue(row.text), row.id);
      cachedRows.set(row, entries);
    }
    return entries;
  });
}

export function searchNote(body: Body, query: string): NoteEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const matches: NoteEntry[] = [];
  function scan(raw: string, rowId?: number) {
    let offset = 0;
    for (const line of textareaValue(raw).split("\n")) {
      const at = line.toLocaleLowerCase().indexOf(needle);
      if (at >= 0) matches.push({ kind: "match", text: line.trim(), offset: offset + at, rowId });
      offset += line.length + 1;
    }
  }
  if (body.mode === "source") scan(body.content);
  else body.rows.forEach(row => scan(row.text, row.id));
  return matches;
}

export function revealNoteEntry(main: HTMLElement, entry?: NoteEntry, reading: string | null = null) {
  const source = main.querySelector<HTMLTextAreaElement>(".source-page:not([hidden]) textarea");
  if (!entry) {
    (source ?? main).scrollTop = 0;
  } else if (source) {
    // A hidden mirror measures the wrapped line. Setting a textarea selection
    // to scroll it would replace the user's caret (and their next edit).
    const mirror = document.createElement("div");
    mirror.className = "source-position";
    mirror.style.width = source.clientWidth + "px";
    mirror.textContent = source.value.slice(0, entry.offset);
    const point = document.createElement("span");
    point.textContent = "\u200b";
    mirror.append(point);
    // Include the remainder of the word for the same soft-wrap decision.
    const tail = source.value.indexOf("\n", entry.offset);
    mirror.append(source.value.slice(entry.offset, tail < 0 ? undefined : tail));
    source.parentElement!.append(mirror);
    source.scrollTop = Math.max(0, point.offsetTop - 20);
    mirror.remove();
  } else if (reading !== null) {
    const page = main.querySelector(".axis-reading-page");
    const line = textareaValue(reading).slice(0, entry.offset).split("\n").length;
    const annotated = page?.querySelector('[data-axis-source-line="' + line + '"]');
    const heading = entry.headingIndex === undefined ? null : page?.querySelectorAll("h1,h2,h3,h4,h5,h6")[entry.headingIndex];
    const nearest = Array.from(page?.querySelectorAll<HTMLElement>("[data-axis-source-line]") ?? [])
      .filter(el => Number(el.dataset.axisSourceLine) <= line).pop();
    const target = annotated ?? heading ?? nearest;
    if (target) main.scrollTop += target.getBoundingClientRect().top - main.getBoundingClientRect().top - 20;
  } else if (entry.rowId !== undefined) {
    const row = main.querySelector<HTMLElement>('[data-row-id="' + entry.rowId + '"]');
    if (!row) return;
    const heading = entry.headingIndex === undefined ? null : row.querySelectorAll("h1,h2,h3,h4,h5,h6")[entry.headingIndex];
    const target = heading ?? row;
    main.scrollTop += target.getBoundingClientRect().top - main.getBoundingClientRect().top - 20;
  }
}
