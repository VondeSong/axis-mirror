import type { Draft, Row } from "./PreviewEditSync";
import { isCraftRootTitle } from "./PreviewCraftMerge";

const levels: Record<string, number> = {title: 1, subtitle: 2, heading: 3, strong: 4};
const tags = ["p", "h1", "h2", "h3", "h4", "h5", "h6"] as const;

export function craftTextTag(row: Row, textStyle?: string, documentTitle = false) {
  const level = documentTitle ? 1 : row.rich?.level ?? levels[textStyle ?? ""] ?? Number(/^h([1-6])$/.exec(textStyle ?? "")?.[1] ?? 0);
  return tags[level] ?? "p";
}

// Coalesce adjacent equal styles: reading highlights and text nodes may split a single Craft run.
type StyleRun = { length: number; style: string };
function append(runs: StyleRun[], length: number, marks: string[], color?: string) {
  if (!length) return;
  const style = JSON.stringify([[...new Set(marks)].sort(), color?.toLowerCase()]);
  const last = runs[runs.length - 1];
  if (last?.style === style) last.length += length;
  else runs.push({length, style});
}

export function craftReadingStyle(element: Element) {
  const runs: StyleRun[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const marks = [];
    let color: string | undefined;
    for (let node = walker.currentNode.parentElement; node && node !== element; node = node.parentElement) {
      if (node.matches("strong,b")) marks.push("bold");
      if (node.matches("em,i")) marks.push("italic");
      if (node.matches("a")) marks.push("link");
      if (node.matches("mark.preview-source-highlight")) {
        marks.push("highlight");
        color = node.getAttribute("data-color") ?? "yellow";
      }
      if (node.matches("code,del,s,u,sub,sup")) marks.push(node.tagName.toLowerCase());
    }
    append(runs, walker.currentNode.textContent?.length ?? 0, marks, color);
  }
  return JSON.stringify([element.tagName.toLowerCase(), runs]);
}

export function craftRowStyle(row: Row, source: Draft) {
  const tag = craftTextTag(row, source.base?.[row.id]?.textStyle, isCraftRootTitle(row, source));
  const runs: StyleRun[] = [];
  if (row.rich) {
    for (const run of row.rich.runs) {
      append(runs, run.end - run.start, run.marks, run.marks.includes("highlight") ? run.color ?? "yellow" : undefined);
    }
  } else append(runs, row.text.length, []);
  return JSON.stringify([tag, runs]);
}
