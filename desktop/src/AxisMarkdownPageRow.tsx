import { useEffect, useRef, useState } from "react";
import { isAxisChildPageTarget, type AxisPageChoice, type AxisPageLinks } from "./AxisPageLinks";
import { observeAxisPreview } from "./observeAxisPreview";
import "./AxisMarkdownSidebar.css";
import "./AxisMarkdownPageRow.css";

type ResolvePage = AxisPageLinks["resolve"];
const inFlight = new WeakMap<ResolvePage, Map<string, Promise<AxisPageChoice | null>>>();
function readPage(resolve: ResolvePage, target: string) {
  const requests = inFlight.get(resolve) ?? new Map<string, Promise<AxisPageChoice | null>>();
  inFlight.set(resolve, requests);
  const pending = requests.get(target);
  if (pending) return pending;
  const next = resolve(target).finally(() => requests.delete(target));
  requests.set(target, next);
  return next;
}

export default function AxisMarkdownPageRow({ target, alias, pages }: {
  target: string;
  alias?: string | null;
  pages?: AxisPageLinks;
}) {
  const [page, setPage] = useState<AxisPageChoice | null>(null);
  const [error, setError] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const resolve = pages?.resolve;
  useEffect(() => {
    let live = true;
    setPage(null);
    setError("");
    if (!resolve || !button.current) return;
    const stop = observeAxisPreview(button.current, () => {
      void readPage(resolve, target).then(result => {
        if (live) setPage(result);
      }).catch(() => { if (live) setError("无法读取目标摘要"); });
    });
    return () => { live = false; stop?.(); };
  }, [resolve, target]);
  const child = isAxisChildPageTarget(target);
  const emptyTitle = child && !alias && !page?.title;
  const title = alias || page?.title || (child ? "页面标题" : target);
  const description = error || page?.excerpt?.trim() || (child ? "页面预览将显示在此处。单击以添加内容。" : title === target ? "暂无正文摘要" : target);
  return <button ref={button} type="button" className="axis-md-page-link" data-child-page={child || undefined}
    data-empty-title={emptyTitle || undefined} title={child ? title : target} disabled={!pages}
    onClick={() => {
      if (pages) void pages.open(target).catch(cause => setError(cause instanceof Error ? cause.message : String(cause)));
    }}>
    <span className="axis-md-page-paper" aria-hidden="true" />
    <span className="axis-md-page-copy"><strong>{title}</strong><span>{description}</span></span>
  </button>;
}
