import { useLayoutEffect, useRef, useState } from "react";
import { formatDate } from "./SearchResultPresentation";

/** Keep both ends of a path, using the actual available width rather than a character limit. */
export function middleEllipsis(text: string, width: number, measure: (value: string) => number): string {
  if (measure(text) <= width) return text;
  const chars = Array.from(text);
  let low = 0, high = chars.length - 1, best = "…";
  while (low <= high) {
    const count = Math.floor((low + high) / 2);
    const head = Math.ceil(count * 0.4), tail = count - head;
    const candidate = chars.slice(0, head).join("") + "…" + (tail ? chars.slice(-tail).join("") : "");
    if (measure(candidate) <= width) { best = candidate; low = count + 1; }
    else high = count - 1;
  }
  return best;
}

let pathMeasure: CanvasRenderingContext2D | null = null;

export function SearchResultContext({ path, modifiedAt }: { path: string; modifiedAt?: number }) {
  const pathRef = useRef<HTMLSpanElement>(null);

  const [shortened, setShortened] = useState({ path, text: path });
  const date = formatDate(modifiedAt);
  useLayoutEffect(() => {
    const element = pathRef.current;
    if (!element) return;
    let disposed = false;
    let lastWidth = 0;
    const update = (width: number, force = false) => {
      if (disposed || width <= 0 || (!force && width === lastWidth)) return;
      const context = pathMeasure ??= document.createElement("canvas").getContext("2d");
      if (!context) return;
      lastWidth = width;
      const style = getComputedStyle(element);
      context.font = style.font || [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
      context.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
      const text = middleEllipsis(path, width + 0.01, value => context.measureText(value).width);
      setShortened(previous => previous.path === path && previous.text === text ? previous : { path, text });
    };
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(([entry]) => update(entry.contentRect.width));
    if (observer) observer.observe(element);
    else update(element.clientWidth);
    if (document.fonts?.status === "loading") document.fonts.ready.then(() => update(lastWidth, true));
    return () => { disposed = true; observer?.disconnect(); };
  }, [path, date]);
  return <span className="grouped-page-context" title={`${path} · ${date ? `更新于 ${date}` : "更新日期未知"}`}>
    <span className="grouped-context-path" ref={pathRef} aria-label={path}>
      <span className="grouped-context-full" aria-hidden="true">{path}</span>
      <span className="grouped-context-visible" aria-hidden="true">{shortened.path === path ? shortened.text : path}</span>
    </span>
    <span className="grouped-context-date">· {date ? <time dateTime={new Date(modifiedAt! * 1000).toISOString()}>更新于 {date}</time> : "更新日期未知"}</span>
  </span>;
}
