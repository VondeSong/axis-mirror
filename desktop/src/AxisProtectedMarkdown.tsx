import Markdown, { type Components } from "react-markdown";
import { useState, type ReactNode } from "react";
import { WrapText } from "lucide-react";
import { AgentAnswerActions } from "./AgentAnswerActions";
import { type Element, type Root } from "hast";
import type { Nodes, Paragraph, PhrasingContent, Root as MarkdownRoot } from "mdast";
import type { VFile } from "vfile";
import remarkGfm from "remark-gfm";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { dividerStyle, insertDividers } from "./AxisMarkdownDivider";
import "./AxisMarkdownDivider.css";

export function remarkAxisNotes() {
  return (tree: MarkdownRoot, file: VFile) => {
    for (const [index, block] of tree.children.entries()) {
      if (block.type === "html" && block.value === insertDividers.pageBreak) {
        tree.children[index] = { type: "thematicBreak", position: block.position, data: { hProperties: { "data-axis-rule": "pageBreak" } } };
      } else if (block.type === "thematicBreak" && block.position) {
        const style = dividerStyle(String(file.value).slice(block.position.start.offset, block.position.end.offset));
        if (style) block.data = { ...block.data, hProperties: { "data-axis-rule": style } };
      }
    }
    function visit(node: Nodes) {
      if (!("children" in node)) return;
      const first = node.children[0];
      // Only the task's caption is finished. Nested tasks keep their own state.
      if (node.type === "listItem" && node.checked && first?.type === "paragraph") {
        first.children = [{ type: "delete", children: first.children, data: { hProperties: { className: ["axis-md-task-finished"] } } }];
      }
      if (node.type === "blockquote" && first?.type === "paragraph" && first.children[0]?.type === "text") {
        const marker = /^\[!([\w-]+)\][+-]?[ \t]*/.exec(first.children[0].value);
        if (marker) {
          const title: PhrasingContent[] = [], body: PhrasingContent[] = [];
          let inBody = false;
          first.children[0].value = first.children[0].value.slice(marker[0].length);
          for (const child of first.children) {
            if (inBody) { body.push(child); continue; }
            if (child.type === "break") { inBody = true; continue; }
            const end = child.type === "text" ? child.value.indexOf("\n") : -1;
            if (child.type === "text" && end >= 0) {
              if (end) title.push({ type: "text", value: child.value.slice(0, end) });
              if (end + 1 < child.value.length) body.push({ type: "text", value: child.value.slice(end + 1) });
              inBody = true;
            } else if (child.type !== "text" || child.value) title.push(child);
          }
          if (!title.length) title.push({ type: "text", value: marker[1].toUpperCase() === "NOTE" ? "提示" : marker[1].toUpperCase() });
          const heading: Paragraph = { ...first, children: title, data: { hProperties: { className: ["axis-md-note-title"] } } };
          node.data = { ...node.data, hProperties: { className: ["axis-md-note"] } };
          node.children.splice(0, 1, heading, ...(body.length ? [{ type: "paragraph" as const, children: body }] : []));
        }
      }
      node.children.forEach(visit);
    }
    visit(tree);
  };
}

// Highlight text after parsing. Code, HTML and escaped delimiters remain literal.
export function protectedHighlights() {
  return (tree: Root, file: VFile) => {
    const source = String(file.value);
    function visit(parent: Root | Element) {
      if (parent.type === "element" && ["pre", "code"].includes(parent.tagName)) return;
      for (let i = 0; i < parent.children.length; i++) {
        const node = parent.children[i];
        if (node.type === "element") { visit(node); continue; }
        if (node.type !== "text" || !node.value.includes("==") || !node.position) continue;
        const raw = source.slice(node.position.start.offset, node.position.end.offset);
        if (raw !== node.value) continue;
        let cursor = 0;
        const fragments: Element["children"] = [];
        for (const match of raw.matchAll(/==(?:\{(#[\da-fA-F]{6}|#[\da-fA-F]{3})\})?([^=\n]+)==/g)) {
          if (!match[1] && match[2].startsWith("{")) continue;
          if (match.index > cursor) fragments.push({ type: "text", value: raw.slice(cursor, match.index) });
          fragments.push({ type: "element", tagName: "mark", properties: match[1] ? { style: "background-color:" + match[1] + ";color:#252a31" } : {},
            children: [{ type: "text", value: match[2] }] });
          cursor = match.index + match[0].length;
        }
        if (!cursor) continue;
        if (cursor < raw.length) fragments.push({ type: "text", value: raw.slice(cursor) });
        parent.children.splice(i, 1, ...fragments);
        i += fragments.length - 1;
      }
    }
    visit(tree);
  };
}

function NumberedCode({ value, language, highlight }: { value: string; language?: string; highlight?: (value: string) => ReactNode }) {
  const [wrap, setWrap] = useState(false);
  const lines = value.split(/\r\n?|\n/);
  const endings = wrap ? value.match(/\r\n?|\n/g) ?? [] : [];
  return <div className="axis-md-code-block">
    <div className="axis-md-code" data-wrap={wrap || undefined}>
      {!wrap && <span className="axis-md-code-gutter" aria-hidden="true" data-numbers={lines.map((_, i) => i + 1).join("\n")} />}
      <pre tabIndex={0} aria-label={language ? language + "代码" : "代码块"}><code className={language ? "language-" + language : undefined}>
        {wrap ? lines.map((line, i) => <span className="axis-md-wrap-line" data-line={i + 1} key={i}>
          <span>{highlight ? highlight(line) : line}</span>{endings[i] && <span hidden>{endings[i]}</span>}
        </span>) : highlight ? highlight(value) : value}
      </code></pre>
    </div>
    <div className="axis-md-code-tools">
      <button type="button" aria-label="自动换行" title={wrap ? "保持原始行宽" : "自动换行"} aria-pressed={wrap}
        onClick={() => setWrap(current => !current)}><WrapText size={15} aria-hidden="true" /></button>
      <AgentAnswerActions text={value} label="代码" />
    </div>
  </div>;
}

export function axisMarkdownBlocks(highlight?: (value: ReactNode) => ReactNode): Components {
  return {
    del: ({ className, children }) => <del className={className}>{highlight ? highlight(children) : children}</del>,
    input: ({ checked }) => <input type="checkbox" checked={checked} disabled aria-label={checked ? "已完成" : "待办"} />,
    pre({ node, children }) {
      const code = node?.children[0];
      const literal = code?.type === "element" && code.tagName === "code" ? code.children[0] : null;
      if (!code || code.type !== "element" || (literal && literal.type !== "text")) return <pre>{children}</pre>;
      // mdast-to-hast appends one LF to a nonempty code value. Keep every source LF.
      const value = (literal?.value ?? "").replace(/\n$/, "");
      const language = String(code.properties.className ?? "").match(/language-([^\s,]+)/)?.[1];
      return <NumberedCode value={value} language={language} highlight={highlight} />;
    },
    table({ node, children }) {
      const head = node?.children.find(child => child.type === "element" && child.tagName === "thead");
      const row = head?.type === "element" && head.children.find(child => child.type === "element" && child.tagName === "tr");
      const columns = row && row.type === "element" ? row.children.filter(child => child.type === "element").length : 1;
      return <div className="axis-md-table" role="region" aria-label="表格，可横向滚动" tabIndex={0}>
        <table style={{ minWidth: columns * 6 + "em" }}>{children}</table>
      </div>;
    },
  };
}

const protectedElements: Components = {
  ...axisMarkdownBlocks(),
  a: ({ href, children }) => <span className="axis-markdown-link" title={href}>{children}</span>,
  img: ({ alt }) => <span>{alt ? "附件：" + alt : "附件"}</span>,
};

export default function AxisProtectedMarkdown({ source, cells }: { source: string; cells?: Pick<Components, "th" | "td"> }) {
  return <Markdown skipHtml remarkPlugins={[remarkGfm, remarkAxisNotes]} rehypePlugins={[protectedHighlights, rehypeKatex]}
    components={cells ? { ...protectedElements, ...cells } : protectedElements}>{source}</Markdown>;
}
