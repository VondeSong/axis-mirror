import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes } from "mdast";

// Keep examples inside code literal. Elsewhere, the editing view omits source
// comments while the protected node retains the exact string for saving.
export function protectedMarkdown(source: string, describeEmbeds = false, format?: (value: string) => string) {
  if (!format && !/<!--|%%/.test(source) && !(describeEmbeds && source.includes("![["))) return source;
  const formatProse = (value: string) => {
    let prose = value.replace(/<!--[\s\S]*?(?:-->|$)|%%[\s\S]*?(?:%%|$)/g, comment => comment.replace(/[^\r\n]/g, ""));
    if (describeEmbeds) prose = prose.replace(/!\[\[([^\]]+)\]\]/g, "附件：$1");
    return format ? format(prose) : prose;
  };
  if (!/<!--|%%|\[\[|\[!/.test(source)) return format ? format(source) : source;
  if (!/[`~]|^(?: {4}|\t)/m.test(source)) return formatProse(source);

  // Use the Markdown parser's source offsets for nested, tilde and variable-length fences,
  // and for code spans containing their own backtick. Restore their exact source bytes.
  let delimiter = "\uE000";
  while (source.includes(delimiter)) delimiter += "\uE000";
  const literals: string[] = [];
  let masked = "", cursor = 0;
  function visit(node: Nodes) {
    if ((node.type === "code" || node.type === "inlineCode") && node.position) {
      const { start, end } = node.position;
      masked += source.slice(cursor, start.offset) + delimiter + literals.length + delimiter;
      literals.push(source.slice(start.offset, end.offset));
      cursor = end.offset!;
    } else if ("children" in node) node.children.forEach(visit);
  }
  visit(fromMarkdown(source));
  return formatProse(masked + source.slice(cursor)).replace(new RegExp(delimiter + "(\\d+)" + delimiter, "g"),
    (_, index: string) => literals[Number(index)]);
}
