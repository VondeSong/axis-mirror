import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Link2 } from "lucide-react";
import type { AxisWebLink } from "./AxisWebLink";
import { HighlightedText } from "./SearchPresentation";
import { observeAxisPreview } from "./observeAxisPreview";
import "./AxisWebLinkCard.css";

interface Preview { title: string | null; image: string | null; icon: string | null }
const unavailable: Preview = { title: null, image: null, icon: null };
const previews = new Map<string, Promise<Preview>>();

function preview(href: string) {
  let request = previews.get(href);
  if (!request) {
    request = invoke<Preview>("axis_web_link_preview", { url: href }).then(value => value || unavailable).catch(() => {
      previews.delete(href);
      return unavailable;
    });
    if (previews.size >= 32) previews.delete(previews.keys().next().value!);
    previews.set(href, request);
  }
  return request;
}

export default function AxisWebLinkCard({ href, label, matchTerms, onOpen }: AxisWebLink & {
  matchTerms?: readonly string[];
  onOpen?: (href: string, title: string) => void;
}) {
  const root = useRef<HTMLAnchorElement>(null);
  const [result, setResult] = useState<{ href: string; data: Preview } | null>(null);
  const [openError, setOpenError] = useState("");
  useEffect(() => {
    let current = true;
    const fetchPreview = () => { void preview(href).then(data => { if (current) setResult({ href, data }); }); };
    const stop = root.current && observeAxisPreview(root.current, fetchPreview);
    setOpenError("");
    return () => { current = false; stop?.(); };
  }, [href]);
  const data = result?.href === href ? result.data : null;
  const url = new URL(href);
  const address = url.host + (url.pathname === "/" ? "" : url.pathname) + url.search + url.hash;
  const title = label || data?.title || url.host;
  const highlight = (text: string) => matchTerms?.length ? <HighlightedText text={text} terms={matchTerms} navigable /> : text;
  return <><a ref={root} className="axis-web-card" data-loading={!data || undefined} href={href}
    target="_blank" rel="noopener noreferrer" draggable={false} aria-label={`${title} · ${address}`} aria-busy={!data} title={href} onClick={event => {
      if (!onOpen && !("__TAURI_INTERNALS__" in window)) return;
      event.preventDefault();
      if (onOpen) { onOpen(href, title); return; }
      void invoke("open_external_url", { url: href }).catch(() => setOpenError("无法打开此链接"));
    }}>
    <span className="axis-web-card-body">
      {!data ? <><Link2 aria-hidden="true" /><span className="axis-web-skeleton"><i /><i /></span></> :
        <>{data.image && <img className="axis-web-art" src={data.image} alt="" draggable={false} />}<strong>{highlight(title)}</strong></>}
    </span>
    <span className="axis-web-card-address">{!data ? <><i /><i /><i /></> :
      <>{data.icon ? <img src={data.icon} alt="" draggable={false} /> : <Link2 aria-hidden="true" />}<span>{highlight(address)}</span></>}</span>
  </a>{openError && <span role="alert">{openError}</span>}</>;
}
