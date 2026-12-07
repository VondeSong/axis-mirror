import type { DocumentNode } from "./LibraryBrowse";
import { isAxisChildPageTarget } from "./AxisPageLinks";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { PhrasingContent } from "mdast";

const markdownExtension = /\.md$/i;
const unsupportedTarget = /[\x00-\x1f\[\]|#^:*?<>]/;
const comparable = (path: string) => path.replace(/\\/g, "/").replace(markdownExtension, "").toLowerCase();

export function noteLinkFrom(source: string, path: string) {
  const from = source.replace(/\\/g, "/").split("/").slice(0, -1);
  const to = path.replace(/\\/g, "/").replace(markdownExtension, "").split("/");
  while (from.length && to.length > 1 && from[0].toLowerCase() === to[0].toLowerCase()) {
    from.shift();
    to.shift();
  }
  return (from.length ? "../".repeat(from.length) : "./") + to.join("/");
}

export function linkableNote(note: DocumentNode) {
  return /\.(?:md|markdown)$/i.test(note.path) && !unsupportedTarget.test(note.path);
}

/** Selected links carry an explicit path. A hand-written short title must resolve unambiguously. */
export function linkedNote(notes: DocumentNode[], source: string, target: string) {
  if (!target.trim() || unsupportedTarget.test(target) || /^[\\/]/.test(target)) return;
  const key = comparable(target.trim());
  const base = comparable(source).split("/").slice(0, -1);
  for (const part of key.split("/")) {
    if (part === "..") {
      if (!base.length) return;
      base.pop();
    } else if (part && part !== ".") base.push(part);
  }
  const byPath = (path: string) => notes.find(note => comparable(note.path) === path);
  if (/^\.{1,2}\//.test(key)) return byPath(base.join("/"));
  if (key.includes("/")) return byPath(key) ?? byPath(base.join("/"));
  const nearby = byPath(base.join("/"));
  if (nearby) return nearby;
  const matches = notes.filter(note => comparable(note.path).split("/").pop() === key || note.title.toLowerCase() === key);
  return matches.length === 1 ? matches[0] : undefined;
}

export function firstPageText(markdown: string) {
  let text = markdown.slice(0, 8192).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/^---[ \t]*\n/.test(text)) {
    const end = /\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
    if (end) text = text.slice(end.index + end[0].length);
  }
  let hidden = false;
  function visible(node: PhrasingContent): string {
    if (node.type === "text") {
      const pieces = node.value.split("%%");
      let result = "";
      for (const [i, piece] of pieces.entries()) {
        if (i) hidden = !hidden;
        if (!hidden) result += piece;
      }
      return result.replace(/!\[\[[^\]\n]+\]\]/g, "").replace(/==([^=]+)==/g, "$1")
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) =>
          isAxisChildPageTarget(target) ? "" : alias || target);
    }
    if (node.type === "inlineCode") return hidden ? "" : node.value;
    if (node.type === "break") return " ";
    if ("children" in node) return node.children.map(visible).join("");
    return "";
  }
  const blocks = [...fromMarkdown(text).children];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.type === "blockquote" || block.type === "listItem" || block.type === "list") {
      blocks.splice(i + 1, 0, ...block.children);
    } else if (block.type === "paragraph" && block.position) {
      const raw = text.slice(block.position.start.offset, block.position.end.offset);
      if (/^[^\n]*\|[^\n]*\n[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*(?:\n|$)/.test(raw)) continue;
      const prose = block.children.map(visible).join("").replace(/\s+/g, " ").trim();
      if (prose) return Array.from(prose).slice(0, 180).join("");
    }
  }
  return "";
}
