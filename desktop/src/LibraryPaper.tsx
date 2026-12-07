import { invoke } from "@tauri-apps/api/core";
import { FileSpreadsheet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CustomPageIcon } from "./CustomPageIcon";
import { formatFileSize } from "./FileFormatting";
import { LIBRARY_EXCERPT_LIMIT, LibraryMarkdownExcerpt } from "./LibraryMarkdownExcerpt";
import type { SearchResult } from "./SearchTypes";
import "./LibraryPaper.css";

type PaperProps = { result: SearchResult; mode: "cards" | "list"; hasSubpages?: boolean };

export function LibraryPaper({ result, mode, hasSubpages }: PaperProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [content, setContent] = useState<{ markdown: string; bytes: number }>();
  const { spaceId, documentId, pageId, id, snippet, modifiedAt, provider, title } = result;
  const card = mode === "cards";
  useEffect(() => {
    setContent(undefined);
    if ((!card && snippet) || !ref.current || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void invoke<string>("local_document", { spaceId, documentId, pageId, resultId: id }).then(text => {
        if (!active || typeof text !== "string") return;
        const markdown = text.slice(0, LIBRARY_EXCERPT_LIMIT).replace(/^\s*#\s+([^\n]+)\r?\n/, (heading, name: string) =>
          name.trim() === title.trim() ? "" : heading);
        setContent({ markdown, bytes: card ? new Blob([text]).size : 0 });
      }).catch(() => { /* A saved snippet remains available when the source cannot be read. */ });
    });
    observer.observe(ref.current);
    return () => { active = false; observer.disconnect(); };
  }, [card, spaceId, documentId, pageId, id, snippet, modifiedAt, title]);

  const sheet = /sheet|table/.test(result.contentType);
  const format = sheet ? "TABLE" : provider === "obsidian" || /\.md$/i.test(title) ? "MD"
    : pageId && pageId !== documentId ? "子页" : provider === "dida365" ? "滴答" : "DOC";
  const Icon = sheet ? FileSpreadsheet : CustomPageIcon;
  const markdown = content?.markdown.trim() || snippet;
  const heading = <span className="library-paper-title">
    <Icon size={14} aria-hidden="true" />
    <span>{/[*_`~\[<>\\&#]/.test(title) ? <LibraryMarkdownExcerpt markdown={title} provider={provider} inline /> : title}</span>
  </span>;
  const excerpt = <span className="library-paper-text">
    {markdown ? <LibraryMarkdownExcerpt markdown={markdown} provider={provider} inline={!card} /> : result.path}
  </span>;

  return <span ref={ref} className="library-paper">
    {card ? <>
      {heading}
      {excerpt}
      <span className="library-paper-footer">
        <span className="library-paper-format">{format}</span>
        {!hasSubpages && !!content?.bytes && <span className="library-paper-size" title="本地预览正文大小">{formatFileSize(content.bytes)}</span>}
        {modifiedAt ? <time>{new Date(modifiedAt < 1e12 ? modifiedAt * 1000 : modifiedAt).toLocaleDateString()}</time> : null}
      </span>
    </> : <>
      <span className="library-paper-thumb" aria-hidden="true"><i /><i /><i /><i /></span>
      <span className="library-paper-copy">{heading}{excerpt}</span>
    </>}
  </span>;
}
