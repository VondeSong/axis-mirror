import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp } from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import type { Evidence } from "./AgentDelivery";

export type CitationSibling = { key: string; title: string; active: boolean; onSelect: () => void };
export type CitationLocation = { excerpt: Evidence; quote: string; onReturn: () => void; siblings?: CitationSibling[] };

export function citationMatches(content: string, quote: string): number[] {
  if (!quote) return [];
  const matches: number[] = [];
  for (let at = content.indexOf(quote); at !== -1; at = content.indexOf(quote, at + 1)) matches.push(at);
  return matches;
}

type CitationSegment = { text: string; matchIndex?: number; active?: boolean };

function buildCitationSegments(content: string, quote: string, matches: number[], activeIndex: number): CitationSegment[] {
  if (!quote || !matches.length) return [{ text: content }];
  const selected = Math.min(Math.max(activeIndex, 0), matches.length - 1);
  const activeStart = matches[selected];
  const activeEnd = activeStart + quote.length;
  const spans: { start: number; end: number; matchIndex: number; active: boolean }[] = [];
  let cursor = 0;
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i];
    const end = start + quote.length;
    if (i === selected) continue;
    if (end <= activeStart || start >= activeEnd) {
      if (start >= cursor) {
        spans.push({ start, end, matchIndex: i, active: false });
        cursor = end;
      }
    }
  }
  spans.push({ start: activeStart, end: activeEnd, matchIndex: selected, active: true });
  spans.sort((a, b) => a.start - b.start);
  const nonOverlapping: typeof spans = [];
  for (const span of spans) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (!prev || span.start >= prev.end) nonOverlapping.push(span);
    else if (span.active) nonOverlapping[nonOverlapping.length - 1] = span;
  }
  const segments: CitationSegment[] = [];
  let pos = 0;
  for (const span of nonOverlapping) {
    if (span.start > pos) segments.push({ text: content.slice(pos, span.start) });
    segments.push({ text: content.slice(span.start, span.end), matchIndex: span.matchIndex, active: span.active });
    pos = span.end;
  }
  if (pos < content.length) segments.push({ text: content.slice(pos) });
  return segments;
}

// Render the authorized source response, never an unverified stale preview cache.
export function AgentCitationPreview({ value, closeLabel = "返回回答", returnText = "返回回答", metaBadge }: { value: CitationLocation; closeLabel?: string; returnText?: string; metaBadge?: string }) {
  const root = useRef<HTMLElement>(null);
  const { excerpt, quote, siblings } = value;
  const matches = citationMatches(excerpt.content, quote);
  const [activeMatch, setActiveMatch] = useState(0);
  useEffect(() => { setActiveMatch(0); }, [excerpt, quote]);
  const clampedMatch = matches.length ? Math.min(activeMatch, matches.length - 1) : 0;
  useLayoutEffect(() => {
    const activeMark = root.current?.querySelector<HTMLElement>('mark[data-active="true"]') ?? root.current?.querySelector<HTMLElement>("mark");
    const target = matches.length >= 1 ? activeMark : root.current;
    target?.scrollIntoView?.({ block: quote ? "center" : "start", behavior: "instant" });
    if (!quote) {
      const reader = root.current?.closest<HTMLElement>(".agent-body-citation");
      if (reader) reader.scrollTop = 0;
    }
  }, [excerpt, quote, matches.length, clampedMatch]);
  useLayoutEffect(() => {
    root.current?.querySelector<HTMLButtonElement>("header button")?.focus({ preventScroll: true });
  }, [excerpt, quote]);
  const segments = buildCitationSegments(excerpt.content, quote, matches, clampedMatch);
  const stepMatch = (delta: number) => {
    if (matches.length <= 1) return;
    setActiveMatch(current => (current + delta + matches.length) % matches.length);
  };
  return <section ref={root} className="agent-citation-preview" aria-label="引用定位">
    <header><div><strong><FileText size={15} aria-hidden="true"/>{excerpt.title}{metaBadge && <span className="agent-citation-version-badge">{metaBadge}</span>}</strong><p>{excerpt.sourcePath}</p></div><button type="button" aria-label={closeLabel} onClick={value.onReturn}><ArrowLeft size={14} aria-hidden="true"/>{returnText}</button></header>
    {!!siblings && siblings.length > 1 && <nav className="agent-citation-siblings" aria-label="同轮来源">
      {siblings.map(item => <button type="button" key={item.key} aria-pressed={item.active} title={item.title} onClick={item.onSelect}><FileText size={12} aria-hidden="true"/><span>{item.title}</span></button>)}
    </nav>}
    <div className="agent-citation-status-bar">
      <p className="agent-citation-status" role="status">{!quote ? "已打开原文" : matches.length === 1 ? "已定位引用原文" : matches.length > 1 ? `原文中有 ${matches.length} 处相同文字，无法唯一定位；请结合上下文核对。` : "当前原文未找到该引用，请核对来源变化。"} · 第 {excerpt.startChar + 1}–{excerpt.endChar} / {excerpt.totalChars} 字符{excerpt.truncated ? "（节选）" : ""}</p>
      {matches.length > 1 && <div className="agent-citation-match-nav" role="group" aria-label="匹配位置切换">
        <span className="agent-citation-match-count" aria-live="polite">{clampedMatch + 1} / {matches.length}</span>
        <button type="button" aria-label="上一处匹配" title="上一处" onClick={() => stepMatch(-1)}><ChevronUp size={13} aria-hidden="true"/></button>
        <button type="button" aria-label="下一处匹配" title="下一处" onClick={() => stepMatch(1)}><ChevronDown size={13} aria-hidden="true"/></button>
      </div>}
    </div>
    <div className="agent-citation-text">{segments.map((segment, idx) => segment.matchIndex !== undefined ? <mark key={idx} tabIndex={-1} data-match-index={segment.matchIndex} data-active={segment.active ? "true" : undefined}>{segment.text}</mark> : <Fragment key={idx}>{segment.text}</Fragment>)}</div>
  </section>;
}
