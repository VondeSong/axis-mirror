import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { FileText, Mic } from "lucide-react";
import type { QuickJournalItem } from "./JournalRecords";
import { QuickJournalCard } from "./QuickJournal";
import { openJournalRecord, type JournalRecordTarget } from "./QuickJournalEvents";
import { isJournalAudio } from "./JournalVoice";
import type { PdfPagePreview, SearchResult } from "./SearchTypes";
import { invoke } from "@tauri-apps/api/core";
import { isPdfContent } from "./PdfPreviewModel";
import { journalMaterial, matchingTerms, queryMaterials, terms, type Material } from "./ActionEvidence";

export type RecallCache = Map<string, { items: Material[]; error: string }>;
export function useRecall(
  title: string,
  scope: string[] | null,
  taskTitles: string[] = [],
  cache?: RecallCache,
) {
  const key = JSON.stringify([title, scope, taskTitles]);
  const cached = title ? cache?.get(key) : undefined;
  const [state, setState] = useState({ cache, key: "", items: [] as Material[], error: "" });
  useEffect(() => {
    const controller = new AbortController();
    if (!title) return () => controller.abort();
    const hit = cache?.get(key);
    if (hit) {
      setState({ cache, key, items: hit.items, error: hit.error });
      return () => controller.abort();
    }
    void queryMaterials(title, scope, taskTitles, controller.signal).then(
      ({ items, partialError }) => {
        if (controller.signal.aborted) return;
        if (cache && !partialError) {
          if (cache.size >= 64) cache.clear();
          cache.set(key, { items, error: "" });
        }
        setState({ cache, key, items, error: partialError });
      },
      (e) => {
        if (!controller.signal.aborted) setState({ cache, key, items: [], error: String(e) });
      },
    );
    return () => controller.abort();
  }, [key, cache]);
  return useMemo(() => {
    if (cached) return { key, items: cached.items, error: cached.error, loading: false };
    if (state.key === key && state.cache === cache)
      return { key, items: state.items, error: state.error, loading: false };
    return { key, items: [], error: "", loading: Boolean(title) };
  }, [cached, cache, state, key, title]);
}
export function assembleMaterials(
  title: string | string[],
  journals: QuickJournalItem[],
  docs: Material[],
  links: Material[],
  day: string,
) {
  const subjects = (typeof title === "string" ? [title] : title).map(terms).filter((anchors) => anchors.length);
  const scoreSubject = (text: string) => {
    let best = 0;
    for (const anchors of subjects) {
      const matches = matchingTerms(anchors, text);
      let score = matches.length;
      if (matches.some((term) => /\d/.test(term))) score += 3;
      else if (matches.length < Math.min(2, anchors.length)) continue;
      best = Math.max(best, score);
    }
    return best;
  };
  const recentDate = new Date(day + "T12:00:00");
  recentDate.setDate(recentDate.getDate() - 13);
  const sourceKey = (material: Material) => material.originId ?? material.id;
  const linkedKeys = new Set(links.map(sourceKey));
  const byId = new Map(links.map((m) => [m.id, m]));
  const found = journals
    .filter((j) => j.record.date <= day && new Date(j.record.date + "T12:00:00") >= recentDate)
    .map((j) => ({
      item: j,
      score: scoreSubject((j.body || j.record.text) + " " + j.record.attachments.map((a) => a.name).join(" ")),
    }))
    .filter((v) => v.score > 0)
    .sort((a, b) => b.score - a.score || b.item.record.date.localeCompare(a.item.record.date))
    .slice(0, typeof title === "string" ? 12 : 30);
  for (const m of [
    ...found.map((v) => journalMaterial(v.item)),
    ...docs.filter((d) => scoreSubject(d.title + " " + d.text) > 0),
  ])
    if (!linkedKeys.has(sourceKey(m)) && !byId.has(m.id)) byId.set(m.id, m);
  const recent: Material[] = [],
    long: Material[] = [],
    related: Material[] = [];
  for (const m of byId.values()) {
    const isReference = !m.journalId && /规范|标准|图纸|断面图|\.(?:pdf|dwg|step|xlsx?)\b/i.test(m.title);
    if (isReference) long.push(m);
    else if (m.date && m.date <= day && new Date(m.date + "T12:00:00") >= recentDate) recent.push(m);
    else if (linkedKeys.has(sourceKey(m))) related.push(m);
  }
  return { recent, long, related, all: [...recent, ...long, ...related] };
}
function PdfSource({ result }: { result: SearchResult }) {
  const page = result.pageNumber || 1;
  const [preview, setPreview] = useState<PdfPagePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function open(external = false) {
    setBusy(true);
    setError("");
    try {
      const target = { resultId: result.id, pageNumber: page };
      if (external) await invoke("open_pdf_page", target);
      else {
        const p = await invoke<PdfPagePreview>("local_pdf_page_preview", target);
        if (p.pageNumber !== page) throw Error("返回的页码与引用不符。");
        setPreview(p);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button disabled={busy} onClick={() => void open()}>
        打开来源 · 第 {page} 页
      </button>
      {preview && (
        <figure>
          <figcaption>原 PDF · 第 {page} 页</figcaption>
          {preview.imageDataUrl && (
            <img
              style={{ maxWidth: "100%" }}
              src={preview.imageDataUrl}
              alt={`${result.title} · 第 ${page} 页`}
            />
          )}
          {preview.text && <p>{preview.text}</p>}
          {preview.note && <small>{preview.note}</small>}
        </figure>
      )}
      {(preview || error) && (
        <button disabled={busy} onClick={() => void open(true)}>
          用阅读器打开原 PDF
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
export function Materials({
  items,
  journals,
  onOpen,
  onOpenJournal,
  onPin,
  caption,
  appearance = "full",
}: {
  items: Material[];
  journals: QuickJournalItem[];
  onOpen?: (r: SearchResult) => void;
  onOpenJournal?: (target: JournalRecordTarget) => void;
  onPin?: (m: Material) => void;
  caption?: ReactNode;
  appearance?: "full" | "clue";
}) {
  const [expandedClue, setExpandedClue] = useState("");
  if (!items.length) return null;
  const renderedMedia = new Set<string>();
  const locateJournal = onOpenJournal ?? openJournalRecord;
  return (
    <section className={appearance === "clue" ? "aw-materials aw-clue-material" : "aw-materials"}>
      {caption && <h4>{caption}</h4>}
      {items.map((m) => {
        const j = m.journalId
          ? journals.find((j) => j.record.id === m.journalId && journalMaterial(j).id === (m.originId || m.id))
          : undefined;
        const showMedia = j && j.record.attachments.length > 0 && !renderedMedia.has(j.record.id);
        if (showMedia) renderedMedia.add(j.record.id);
        const media = showMedia && (
          <div className="aw-media-strip">
            <QuickJournalCard item={j} timeline mobile={false} onPreview={onOpen} />
          </div>
        );
        const pdf = !!m.result && (isPdfContent(m.result.contentType) || !!m.result.pageNumber);
        const provider = m.result?.provider;
        const sourceType = j
          ? "日志"
          : provider === "obsidian"
            ? "OS"
            : provider === "craft"
              ? "Craft"
              : provider === "feishu"
                ? "飞书"
                : "文档";
        const extension = m.title.match(/\.(xlsx?|dwg|step)$/i)?.[1].toUpperCase();
        const fileType = pdf ? "PDF" : extension || sourceType;
        const source = m.result;
        const journalTarget = m.journalId
          ? { id: m.journalId, date: j?.record.date || m.date }
          : null;
        const openSource = source ? (
          pdf ? (
            <PdfSource
              key={JSON.stringify([source.id, source.pageNumber, source.modifiedAt])}
              result={source}
            />
          ) : onOpen ? (
            <button type="button" onClick={() => onOpen(source)}>打开来源</button>
          ) : null
        ) : journalTarget ? (
          <button
            type="button"
            onClick={() => locateJournal(journalTarget)}
          >
            定位原日志
          </button>
        ) : null;
        if (appearance === "clue") {
          const clueLabel = (
            <>
              {j?.record.attachments.some((a) => isJournalAudio(a.name)) ? (
                <Mic size={12} aria-hidden="true" />
              ) : (
                <FileText size={12} aria-hidden="true" />
              )}
              <span>{j ? m.title : sourceType + " · " + m.title}</span>
            </>
          );
          if (!media && journalTarget) {
            return (
              <button
                key={m.id}
                type="button"
                className="aw-clue-source"
                title="定位到本条工作日志"
                onClick={() => locateJournal(journalTarget)}
              >
                {clueLabel}
              </button>
            );
          }
          if (!media && !openSource) {
            return (
              <span className="aw-clue-source" key={m.id}>
                {clueLabel}
              </span>
            );
          }
          const expanded = expandedClue === m.id;
          return (
            <div className="aw-clue-disclosure" key={m.id}>
              <button
                type="button"
                className="aw-clue-source"
                aria-expanded={expanded}
                onClick={() => setExpandedClue(expanded ? "" : m.id)}
              >
                {clueLabel}
              </button>
              {expanded && (
                <>
                  {media}
                  {openSource}
                </>
              )}
            </div>
          );
        }
        return (
          <Fragment key={m.id}>
            {media}
            <details>
              <summary>
                <i className="aw-file-icon" data-type={fileType}>
                  {fileType}
                </i>
                <span className="aw-material-name">
                  <b>{m.title}</b>
                  {(m.result?.libraryName || m.date) && <small>{m.result?.libraryName || m.date}</small>}
                </span>
              </summary>
              <blockquote>{m.text}</blockquote>
              {openSource}
              {onPin && <button onClick={() => onPin(m)}>固定到任务备料</button>}
            </details>
          </Fragment>
        );
      })}
    </section>
  );
}
