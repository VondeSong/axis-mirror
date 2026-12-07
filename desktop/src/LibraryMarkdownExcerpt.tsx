import { Children, isValidElement, memo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { renderableCraftMarkdown } from "./CraftDisplayMarkdown";
import type { SearchResult } from "./SearchTypes";

// Rows are buttons. Keep the excerpt phrasing-only and never fetch or navigate to linked resources.
function block({ children }: { children?: ReactNode }) {
  return <span className="library-excerpt-block">{children} </span>;
}

function heading({ children }: { children?: ReactNode }) {
  return <span className="library-excerpt-block"><strong>{children}</strong> </span>;
}

function excerptList(children: ReactNode, start?: number) {
  return <span className="library-excerpt-block" role="list">
    {Children.toArray(children).filter(isValidElement).map((item, index) =>
      <span key={item.key} role="listitem" className="library-excerpt-list-item">
        {start === undefined ? "• " : `${start + index}. `}{item}{" "}
      </span>
    )}
  </span>;
}

const components: Components = {
  p: block, blockquote: block, pre: block,
  h1: heading, h2: heading, h3: heading, h4: heading, h5: heading, h6: heading,
  a: ({ children }) => <span className="library-excerpt-link">{children}</span>,
  img: ({ alt }) => alt || null,
  ul: ({ children }) => excerptList(children),
  ol: ({ children, start }) => excerptList(children, Number(start ?? 1)),
  li: ({ children }) => <>{children}</>,
  input: ({ checked }) => checked ? "☑ " : "☐ ",
  table: ({ children }) => <span className="library-excerpt-table">{children}</span>,
  tr: ({ children }) => <span className="library-excerpt-row">{children} </span>,
  td: ({ children }) => <span className="library-excerpt-cell">{children} </span>,
  th: ({ children }) => <strong className="library-excerpt-cell">{children} </strong>,
};
const allowed = [...Object.keys(components), "strong", "em", "code", "del", "br"];
const inlineComponents: Components = { ...components, br: () => " " };

type ExcerptNode = { type: string; value?: string; children?: ExcerptNode[] };

// Work on parsed text nodes so that literal Markdown inside code survives.
function excerptText({ obsidian }: { obsidian: boolean }) {
  return (tree: ExcerptNode) => {
    function visit(node: ExcerptNode) {
      // GFM can turn the unfinished destination into a separate bare-link node.
      const children = node.children;
      const last = children?.[children.length - 1];
      const prefix = children?.[children.length - 2];
      if (last?.type === "link" && prefix?.type === "text" && /!?\[[^\]\n]+\]\($/.test(prefix.value ?? "")) {
        node.children?.pop();
      }
      if (node.type === "text" && node.value) {
        if (obsidian) {
          node.value = node.value.replace(/!?\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, target: string, alias?: string) => alias || target);
        }
        // Search snippets or the preview budget can end inside a link destination.
        node.value = node.value.replace(/!?\[([^\]\n]+)\]\([^\s)]*$/, "$1");
      }
      node.children?.forEach(visit);
    }
    visit(tree);
  };
}

const obsidianPlugins: NonNullable<Parameters<typeof ReactMarkdown>[0]["remarkPlugins"]> = [remarkGfm, [excerptText, { obsidian: true }]];
const standardPlugins: typeof obsidianPlugins = [remarkGfm, [excerptText, { obsidian: false }]];

function craftExcerpt(text: string) {
  // The excerpt may stop before the closing fence. Protect the literal code before stripping Craft tags.
  const code: string[] = [];
  let marker = "\uE000excerpt:";
  while (text.includes(marker)) marker += "x";
  const codeSpans = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))|(`+)[\s\S]*?\2(?!`)/gm;
  const prose = text.replace(codeSpans, literal => `${marker}${code.push(literal) - 1}\uE001`)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    // A space inside the closing marks or Chinese text directly after label punctuation prevents CommonMark strong.
    .replace(/(\*\*[^*\n]{1,48}?[：:])[ \t]*\*\*[ \t]*/g, "$1** ")
    .replace(/<\/?(?:page|pageTitle|content|property|collection|collectionItem|callout)\b[^>\n]*$/i, "");
  return renderableCraftMarkdown(prose).replace(new RegExp(`${marker}(\\d+)\uE001`, "g"), (_, index: string) => code[Number(index)]);
}

const EXCERPT_TARGET = 1400;
export const LIBRARY_EXCERPT_LIMIT = 6000;

function excerptSource(markdown: string) {
  const text = markdown.slice(0, LIBRARY_EXCERPT_LIMIT).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (text.length <= EXCERPT_TARGET) return text;

  // Inline formatting and links can continue across a soft line break.
  // Finish their paragraph if it fits, otherwise keep the preceding complete blocks.
  let lastBoundary = 0;
  for (const boundary of text.matchAll(/\n[ \t]*\n/g)) {
    if (boundary.index! >= EXCERPT_TARGET) return text.slice(0, boundary.index);
    lastBoundary = boundary.index!;
  }
  if (markdown.length >= LIBRARY_EXCERPT_LIMIT && lastBoundary > 0) return text.slice(0, lastBoundary);
  return text.replace(/[\uD800-\uDBFF]$/, "");
}

export const LibraryMarkdownExcerpt = memo(function LibraryMarkdownExcerpt({ markdown, provider, inline = false }: {
  markdown: string;
  provider: SearchResult["provider"];
  inline?: boolean;
}) {
  let text = excerptSource(markdown);
  if (provider === "craft") {
    text = craftExcerpt(text);
  } else if (provider === "obsidian") {
    text = text.replace(/^---\n(?=[\w\p{L}-]+:)[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/u, "");
  }
  return <span className={inline ? "library-markdown-excerpt library-markdown-excerpt-inline" : "library-markdown-excerpt"}>
    <ReactMarkdown skipHtml allowedElements={allowed} unwrapDisallowed components={inline ? inlineComponents : components}
      remarkPlugins={provider === "obsidian" ? obsidianPlugins : standardPlugins}>{text}</ReactMarkdown>
  </span>;
});
