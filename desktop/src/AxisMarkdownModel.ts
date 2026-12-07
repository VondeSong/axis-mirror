import { Schema, type Node as DocNode, type DOMOutputSpec, type Mark } from "@tiptap/pm/model";
import { Plugin, type Transaction } from "@tiptap/pm/state";
import { dividerStyle } from "./AxisMarkdownDivider";
import { protectedMarkdown } from "./AxisProtectedSource";
export { protectedMarkdown } from "./AxisProtectedSource";
import { inspectBlock } from "./PreviewBlockOperations";
import { parseAxisAttachment } from "./AxisAttachmentSource";
import { parseAxisWebLink } from "./AxisWebLink";
import { parseStructuredMarkdown } from "./AxisMarkdownStructure";
import type { Row } from "./PreviewEditSync";


function protectedDOM(row: Row): DOMOutputSpec {
  return ["div", { contenteditable: "false", class: "axis-markdown-protected", "data-row-id": row.id }, protectedMarkdown(row.text, true)];
}

// Both native hosts keep nested emphasis, strikethrough/subscript and math
// protected. An underscore inside a filename or identifier remains literal.
function hasNestedInline(text: string) {
  return /(?:^|[^\p{L}\p{N}_])(_{1,2})[^_]+?\1(?![\p{L}\p{N}_])|~[^~]+~|\$[^$]+\$/u.test(text);
}

export function parseMarkdownPageLink(text: string) {
  const match = /^\[\[([^|#^*\[\]\\`<>\r\n]+)(?:\|([^|*\[\]\\`<>\r\n]+))?\]\]$/u.exec(text);
  if (!match || match[0] !== text || !match[1].trim() || (match[2] !== undefined && !match[2].trim()) ||
      /\p{Cc}|==|%%|::|\^|\[!/u.test(text) || (match[2] && hasNestedInline(match[2]))) return null;
  return { target: match[1], alias: match[2] ?? null };
}

function validHighlightText(text: string) {
  return text.trim().length > 0 && !/[\r\n*\[\]\\`<>]|==|^=|=$/.test(text) && !hasNestedInline(text);
}

export const markdownSchema = new Schema({
  nodes: {
    doc: { content: "(row | protected | attachment | pageLink | webLink | divider | callout | structuredBlock)*" },
    row: {
      content: "text*", attrs: { row: {}, prefix: {}, kind: {} },
      toDOM(node): DOMOutputSpec {
        const { row, prefix, kind } = node.attrs;
        const tag = /^h[1-6]$/.test(kind) ? kind : kind === "quote" ? "blockquote" : "p";
        const marker = kind === "task" ? (/\[x\]/i.test(prefix) ? "☑" : "☐") :
          kind === "bullet" ? "•" : kind === "numbered" ? prefix.trim() : "";
        const indent = prefix.length - prefix.trimStart().length;
        const style = [
          indent ? "margin-inline-start:" + indent + "ch" : "",
          kind === "numbered" ? "--axis-marker-width:" + (marker.length + 1) + "ch" : "",
        ].filter(Boolean).join(";");
        return [tag, { "data-row-id": row.id, "data-kind": kind, "data-marker": marker,
          "data-soft-break": row.softBreakBefore ? "true" : null, style: style || null }, 0];
      },
    },
    protected: {
      attrs: { row: {} }, atom: true, isolating: true, selectable: false,
      toDOM: n => protectedDOM(n.attrs.row),
    },
    attachment: {
      attrs: { row: {}, file: {} }, atom: true,
      toDOM: n => ["div", { contenteditable: "false", "data-row-id": n.attrs.row.id }, n.attrs.file.name],
    },
    pageLink: {
      attrs: { row: {}, target: {}, alias: { default: null } }, atom: true,
      toDOM: n => ["div", { contenteditable: "false", "data-row-id": n.attrs.row.id, "data-kind": "pageLink" }, n.attrs.alias ?? n.attrs.target],
    },
    webLink: {
      attrs: { row: {}, href: {}, label: { default: null } }, atom: true,
      leafText: n => n.attrs.row.text,
      toDOM: n => ["div", { contenteditable: "false", "data-row-id": n.attrs.row.id, "data-kind": "webLink" }, n.attrs.row.text],
    },
    divider: {
      attrs: { row: {} }, atom: true,
      toDOM: n => ["hr", { "data-row-id": n.attrs.row.id, "data-kind": "divider", "data-axis-rule": dividerStyle(n.attrs.row.text) }],
    },
    callout: {
      attrs: { row: {} }, atom: true,
      toDOM: n => ["div", { contenteditable: "false", "data-row-id": n.attrs.row.id, "data-kind": "callout" }, "提示"],
    },
    structuredBlock: {
      attrs: { row: {}, kind: {} }, atom: true, isolating: true,
      toDOM: n => ["div", { contenteditable: "false", "data-row-id": n.attrs.row.id, "data-kind": n.attrs.kind }, n.attrs.row.text],
    },
    text: { group: "inline" },
  },
  marks: {
    sourceMark: {
      attrs: { open: {}, close: {}, kind: {}, target: { default: "" }, start: {} },
      excludes: "sourceMark highlight",
      inclusive: true,
      toDOM(mark): DOMOutputSpec {
        const { kind, target } = mark.attrs;
        return [kind === "bold" ? "strong" : kind === "italic" ? "em" : kind === "strike" ? "del" : kind === "code" ? "code" : "span",
          kind === "link" ? { class: "axis-markdown-link", title: target } : {}, 0];
      },
    },
    highlight: {
      attrs: { kind: { default: "highlight" }, open: { default: "==" }, close: { default: "==" }, start: { default: null } },
      excludes: "sourceMark highlight",
      toDOM: () => ["mark", 0],
    },
  },
});

export function markdownNode(row: Row) {
  return markdownNodeForVersion(row, true);
}

export function markdownNodeForVersion(row: Row, extended: boolean) {
  if (row.group !== null && !row.editKind) {
    const block = extended && parseStructuredMarkdown(row.text);
    if (block) return markdownSchema.nodes.structuredBlock.create({ row, kind: block.kind });
    if (row.text === "---" || (extended && dividerStyle(row.text))) return markdownSchema.nodes.divider.create({ row });
    if (row.text === "> [!NOTE]") return markdownSchema.nodes.callout.create({ row });
    const page = parseMarkdownPageLink(row.text);
    if (page) return markdownSchema.nodes.pageLink.create({ row, ...page });
    const file = parseAxisAttachment(row.text);
    if (file) return markdownSchema.nodes.attachment.create({ row, file });
    const link = parseAxisWebLink(row.text);
    if (link) return markdownSchema.nodes.webLink.create({ row, ...link });
  }
  const { body, type, indent, marker } = inspectBlock(row, "obsidian");
  const locked = () => markdownSchema.nodes.protected.create({ row });
  if (row.group === null || row.editKind || /[\r\n]|!\[|<!--|%%|^\s*\||^\s*(?:~~~|```)/.test(row.text) ||
      (/^\s*#{4}/.test(row.text) && !(extended && /^#{4,6} /.test(row.text)))) return locked();
  const pattern = /\[\[([^\[\]|]+)(?:\|([^\[\]|]+))?\]\]|\[([^\[\]]+)\]\(([^()\s]+)\)|(\*\*|__|\*|_)([^*_]+?)\5|==(.+?)==|~~([^~]+?)~~|`([^`]+?)`/g;
  const nodes: DocNode[] = [];
  let end = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(body)) !== null) {
    const [raw, wiki, alias, label, url, delimiter, styled, highlight, strike, code] = m;
    // CommonMark treats intraword underscores in identifiers as literal text.
    if (delimiter?.startsWith("_") && (/\p{L}|\p{N}/u.test(body[m.index - 1] ?? "") ||
        /\p{L}|\p{N}/u.test(body[m.index + raw.length] ?? ""))) {
      pattern.lastIndex = m.index + delimiter.length;
      continue;
    }
    if (m.index > 0 && body[m.index - 1] === "\\") return locked();
    const before = body.slice(end, m.index);
    if (before.includes("==")) return locked();
    if (before) nodes.push(markdownSchema.text(before));
    if (strike !== undefined || code !== undefined) {
      if (!extended) return locked();
      const value = strike ?? code, token = strike === undefined ? "`" : "~~";
      nodes.push(markdownSchema.text(value, [markdownSchema.marks.sourceMark.create({
        open: token, close: token, kind: strike === undefined ? "code" : "strike", start: m.index,
      })]));
      end = m.index + raw.length;
      continue;
    }
    if (highlight !== undefined) {
      if (!validHighlightText(highlight)) return locked();
      nodes.push(markdownSchema.text(highlight, [markdownSchema.marks.highlight.create({ start: m.index })]));
      end = m.index + raw.length;
      continue;
    }
    if (raw.includes("==")) return locked();
    const value = alias ?? wiki ?? label ?? styled;
    const open = delimiter ?? (wiki ? (alias ? "[[" + wiki + "|" : "[[") : "[");
    const close = delimiter ?? (wiki ? "]]" : "](" + url + ")");
    if (open + value + close !== raw) return locked();
    const mark = markdownSchema.marks.sourceMark.create({ open, close, target: wiki ?? url ?? "", start: m.index,
      kind: delimiter ? delimiter.length === 2 ? "bold" : "italic" : "link" });
    nodes.push(markdownSchema.text(value, [mark]));
    end = m.index + raw.length;
  }
  const tail = body.slice(end);
  if (tail.includes("==")) return locked();
  if (tail) nodes.push(markdownSchema.text(tail));
  const kind = /^#{4,6} /.test(marker) ? "h" + marker.trim().length : type;
  return markdownSchema.nodes.row.create({ row, prefix: indent + marker, kind }, nodes);
}

function markedText(text: string, mark?: Mark) {
  if (!mark) return text;
  const { open, close, target } = mark.attrs;
  return (open === "[[" && text !== target ? "[[" + target + "|" : open) + text + close;
}
export function markdownRow(node: DocNode): Row {
  const row: Row = node.attrs.row;
  if (!node.isTextblock) return row;
  let text = String(node.attrs.prefix);
  node.forEach(inline => { text += markedText(inline.text!, inline.marks[0]); });
  return text === row.text ? row : { ...row, text };
}
export function markdownRows(doc: DocNode): Row[] {
  const rows: Row[] = [];
  doc.forEach(node => rows.push(markdownRow(node)));
  return rows;
}

export function allowedChange(tr: Transaction) {
  if (!tr.docChanged) return true;
  for (let i = 0; i < tr.steps.length; i++) {
    let allowed = true;
    tr.steps[i].getMap().forEach((from, to) => {
      const doc = tr.docs[i];
      let group: number | undefined;
      doc.nodesBetween(from, to, node => {
        if (node.type.name === "protected") allowed = false;
        else {
          const next = node.attrs.row.group;
          if (group !== undefined && group !== next) allowed = false;
          group = next;
        }
        return false;
      });
    });
    if (!allowed) return false;
  }
  const ids = new Set<number>();
  const protectedNodes: DocNode[] = [];
  const segments = new Map<number, number>();
  tr.before.forEach(node => {
    if (node.type.name !== "protected") segments.set(node.attrs.row.id, protectedNodes.length);
    else protectedNodes.push(node);
  });
  let segment = 0;
  let valid = true;
  tr.doc.forEach(node => {
    const id = node.attrs.row.id;
    if (ids.has(id)) valid = false;
    ids.add(id);
    if (node.type.name !== "protected") {
      if (segments.has(id) && segments.get(id) !== segment) valid = false;
      if (!node.isTextblock) return;
      const body = node.textContent;
      if (/[\r\n]|!\[|<!--|%%|^\s*\||^\s*(?:~~~|```)/.test(body)) valid = false;
      node.forEach(inline => {
        const mark = inline.marks[0];
        if (!mark) return;
        const text = inline.text!;
        if (mark.type === markdownSchema.marks.highlight ? !validHighlightText(text) :
            mark.attrs.kind === "link" ? /[\[\]]/.test(text) || (mark.attrs.open.startsWith("[[") && text.includes("|"))
            : text.includes(mark.attrs.open)) valid = false;
      });
    } else {
      if (!protectedNodes[segment]?.eq(node)) valid = false;
      segment++;
    }
  });
  return valid && segment === protectedNodes.length;
}
export const protectRows = new Plugin({ filterTransaction: allowedChange });
