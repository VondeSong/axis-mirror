import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { userProfileStorage } from "./UserProfileStorage";

type Bookmark = {
  key: string;
  title: string;
  paragraph: number;
  fraction: number;
};
export type ReadingAnchor =
  | { query: string; context?: string; occurrence?: number }
  | { bookmark: Bookmark };
const storageKey = "hub.mobile.reading.position.v1";

function readBookmark(): Bookmark | null {
  try {
    const mark = JSON.parse(userProfileStorage.getItem(storageKey) || "null");
    return mark &&
      typeof mark.key === "string" &&
      typeof mark.title === "string" &&
      Number.isInteger(mark.paragraph) &&
      Number.isFinite(mark.fraction)
      ? mark
      : null;
  } catch {
    return null;
  }
}

export function useMobileReadingPosition(
  ref: RefObject<HTMLDivElement | null>,
  key: string | undefined,
  title: string,
) {
  const [bookmark, setBookmark] = useState(readBookmark);
  const pending = useRef<ReadingAnchor | null>(null);
  useLayoutEffect(() => {
    const pane = ref.current;
    if (!pane || !key) return;
    const paragraphs = Array.from(
      pane.querySelectorAll<HTMLElement>(
        ".collection-post-text :is(p,li,h1,h2,h3,h4),.collection-public-snapshot [data-reading-line]:not(:empty)",
      ),
    );
    const anchor = pending.current;
    pending.current = null;
    let match: HTMLElement | undefined;
    const ranges: Range[] = [];
    const fallbackMarks: HTMLElement[] = [];
    const collectRanges = (rootEl: HTMLElement, literal: string) => {
      const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
      const nodes: { node: Node; start: number; end: number }[] = [];
      let offset = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const end = offset + (node.textContent?.length ?? 0);
        if (end > offset) nodes.push({ node, start: offset, end });
        offset = end;
      }
      let cursor = 0;
      const found: Range[] = [];
      for (const hit of (rootEl.textContent ?? "").matchAll(new RegExp(literal, "giu"))) {
        const start = hit.index!;
        const end = start + hit[0].length;
        while (cursor < nodes.length && nodes[cursor].end <= start) cursor++;
        const first = nodes[cursor];
        while (cursor < nodes.length && nodes[cursor].end < end) cursor++;
        const last = nodes[cursor];
        if (!first || !last) continue;
        const range = document.createRange();
        range.setStart(first.node, start - first.start);
        range.setEnd(last.node, end - last.start);
        found.push(range);
      }
      return found;
    };
    const applyFallbackMarks = (rootEl: HTMLElement, literal: string) => {
      const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
      const textNodes: Text[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.TEXT_NODE && node.textContent) textNodes.push(node as Text);
      }
      const regex = new RegExp(literal, "giu");
      for (const node of textNodes) {
        const text = node.textContent ?? "";
        const matches = [...text.matchAll(regex)];
        if (!matches.length || !node.parentNode) continue;
        const frag = document.createDocumentFragment();
        let lastIndex = 0;
        for (const m of matches) {
          const idx = m.index!;
          if (idx > lastIndex) frag.appendChild(document.createTextNode(text.slice(lastIndex, idx)));
          const mark = document.createElement("mark");
          mark.className = "mobile-reading-mark";
          mark.textContent = m[0];
          frag.appendChild(mark);
          fallbackMarks.push(mark);
          lastIndex = idx + m[0].length;
        }
        if (lastIndex < text.length) frag.appendChild(document.createTextNode(text.slice(lastIndex)));
        node.parentNode.replaceChild(frag, node);
      }
    };
    if (anchor && "query" in anchor && anchor.query.trim()) {
      const needle = anchor.query.trim().toLowerCase();
      const hits = paragraphs.filter((p) =>
        p.textContent?.toLowerCase().includes(needle),
      );
      const context = anchor.context
        ?.replace(/<\/?mark>/gi, "")
        .replace(/^[…\s]+|[…\s]+$/g, "")
        .toLowerCase();
      match =
        (context &&
          hits.find((p) => {
            const text = p.textContent?.trim().toLowerCase();
            return text && (text.includes(context) || context.includes(text));
          })) ||
        hits[anchor.occurrence || 0] ||
        hits[0];
      const literal = anchor.query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const titleEl = pane.closest(".collection-detail")?.querySelector<HTMLElement>(".preview-title");
      const highlightTargets = [...(titleEl && titleEl.textContent?.toLowerCase().includes(needle) ? [titleEl] : []), ...hits];
      if (highlightTargets.length) {
        if (typeof Highlight !== "undefined") {
          for (const target of highlightTargets) ranges.push(...collectRanges(target, literal));
          if (ranges.length) CSS.highlights.set("mobile-reading-match", new Highlight(...ranges));
        } else {
          for (const target of highlightTargets) applyFallbackMarks(target, literal);
        }
      }
      if (match) match.classList.add("mobile-reading-hit");
    }
    const saved =
      anchor && "bookmark" in anchor
        ? anchor.bookmark
        : !anchor && window.history.state?.hubReadingPreview
          ? readBookmark()
          : null;
    const para =
      match || (saved?.key === key ? paragraphs[saved.paragraph] : undefined);
    if (para)
      pane.scrollTop +=
        para.getBoundingClientRect().top -
        pane.getBoundingClientRect().top +
        (match ? -8 : para.offsetHeight * (saved?.fraction || 0));
    const save = () => {
      const rect = pane.getBoundingClientRect();
      const top = rect.top;
      const threshold = top + (pane.scrollTop > 0 ? 48 : 9);
      let index = -1;
      for (const [i, p] of paragraphs.entries()) {
        if (p.getBoundingClientRect().top > threshold) break;
        index = i;
      }
      // If metadata header sits above paragraph 0 and user scrolled slightly into visible body, track paragraph 0.
      if (index === -1 && pane.scrollTop > 0 && paragraphs[0]) {
        const firstTop = paragraphs[0].getBoundingClientRect().top;
        if (firstTop < rect.bottom - 24) index = 0;
      }
      const p = paragraphs[index];
      const mark = {
        key,
        title,
        paragraph: index,
        fraction: p
          ? Math.max(
              0,
              Math.min(
                1,
                (top - p.getBoundingClientRect().top) /
                  Math.max(1, p.offsetHeight),
              ),
            )
          : 0,
      };
      userProfileStorage.setItem(storageKey, JSON.stringify(mark));
      setBookmark(mark);
    };
    // A short article can show the whole hit without enough space to align it at the top.
    if (para) {
      const mark = {
        key,
        title,
        paragraph: paragraphs.indexOf(para),
        fraction: match ? 0 : saved?.fraction || 0,
      };
      userProfileStorage.setItem(storageKey, JSON.stringify(mark));
      setBookmark(mark);
    } else save();
    let moved = false;
    let timer: ReturnType<typeof setTimeout>;
    const scroll = () => {
      moved = true;
      clearTimeout(timer);
      timer = setTimeout(save, 180);
    };
    pane.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("pagehide", save);
    return () => {
      clearTimeout(timer);
      if (moved && pane.isConnected) save();
      pane.removeEventListener("scroll", scroll);
      window.removeEventListener("pagehide", save);
      match?.classList.remove("mobile-reading-hit");
      for (const mark of fallbackMarks) {
        const parent = mark.parentNode;
        if (parent) {
          parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
          parent.normalize();
        }
      }
      if (typeof Highlight !== "undefined")
        CSS.highlights.delete("mobile-reading-match");
    };
  }, [ref, key, title]);
  return { bookmark, pending };
}
