import { invoke } from "@tauri-apps/api/core";
import { createContext, useContext, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeResults } from "./SearchResultNormalization";
import type { SearchResult } from "./SearchTypes";
import { journalMonthDays, shiftJournalDay, normalizeJournalView, type JournalViewConfig } from "./JournalViews";

export type JournalPage = { items: SearchResult[]; total: number; days: number; libraries: number; revision: string };
type LastJournalPage = { key: string; page: JournalPage };
export const JournalPageCache = createContext<(RefObject<LastJournalPage | null> & { epoch: number }) | null>(null);
// Let rapid navigation finish before competing with the next workspace for native reads.
export const JOURNAL_REVALIDATE_DELAY_MS = 1_500;
const PAGE_SIZE = 200;
const EMPTY_PAGE: JournalPage = { items: [], total: 0, days: 0, libraries: 0, revision: "" };
export function journalRange(value: JournalViewConfig) {
  const view = normalizeJournalView(value);
  // Day scope is an explicit filter. Ordinary day selection lives in the UI
  // and leaves this range unchanged; all-scope calendars still read one grid.
  if (view.period === "day") return { from: view.day, to: view.day };
  if (view.period === "all" && view.layout !== "calendar") return { from: null, to: null };
  const days = journalMonthDays(view.month, view.layout === "calendar");
  return { from: days[0], to: days[days.length - 1] };
}
function canonicalScope(ids: string[] | null) { return ids === null ? null : [...new Set(ids)].sort(); }
function validPage(page: JournalPage) {
  return page && Array.isArray(page.items) && typeof page.revision === "string"
    && [page.total, page.days, page.libraries].every(count => Number.isSafeInteger(count) && count >= 0);
}
export function useJournalPage(view: JournalViewConfig, scope: string[] | null, revision: string, enabled = true, dateWindow?: { from: string; to: string; dates?: string[] }, extendHistory = false) {
  const cache = useContext(JournalPageCache);
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [reload, setReload] = useState(0), [pageLimit, setPageLimit] = useState({ key: "", count: PAGE_SIZE });
  const completed = useRef<{ key: string; reload: number; page: JournalPage } | null>(null);
  const coverage = useRef<{ context: string; from: string; to: string; daysKey: string; page: JournalPage } | null>(null);
  const range = dateWindow || journalRange(view);
  const selectedScope = scope === null ? view.libraries : view.libraries === null ? scope : scope.filter(id => view.libraries!.includes(id));
  const scopeKey = JSON.stringify(canonicalScope(selectedScope));
  const query = view.query.trim();
  const key = JSON.stringify([scopeKey, range, query, view.sort, view.ascending, revision, cache?.epoch]);
  const context = JSON.stringify([scopeKey, query, view.sort, view.ascending, revision, cache?.epoch, reload]);
  const autoComplete = view.layout === "calendar" || view.layout === "stream";
  const [page, setPage] = useState<JournalPage>(() =>
    enabled && autoComplete && cache?.current?.key === key ? cache.current.page : EMPTY_PAGE);
  const daysKey = JSON.stringify(dateWindow?.dates ?? null);
  const dates = useMemo(() => JSON.parse(daysKey) as string[] | null, [daysKey]);
  const request = useMemo(() => ({ spaceIds: JSON.parse(scopeKey) as string[] | null, options: { from: range.from, to: range.to, ...(dates ? {dates} : {}), query, sort: view.sort, ascending: view.ascending } }), [scopeKey, range.from, range.to, dates, query, view.sort, view.ascending]);
  const count = pageLimit.key === key ? pageLimit.count : PAGE_SIZE;
  useEffect(() => {
    if (!enabled) {
      coverage.current = null; completed.current = null; setPage(EMPTY_PAGE); setLoading(false); setError(""); return;
    }
    let cancelled = false;
    const cached = completed.current?.key === key && completed.current.reload === reload ? completed.current.page : null;
    if (cached && (cached.items.length >= cached.total || (!autoComplete && cached.items.length >= count))) {
      setPage(cached); setLoading(false); setError(""); return;
    }
    // A remount can show the previous complete page while a new native read
    // verifies external changes. Never reuse its revision as a paging cursor.
    const previous = autoComplete && reload === 0 && cache?.current?.key === key ? cache.current.page : null;
    if (previous && !cached) {
      setPage(previous);
      if (extendHistory && range.from && range.to) coverage.current = { context, from: range.from, to: range.to, daysKey, page: previous };
    }
    setLoading(!previous); setError("");
    async function read() {
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          let first = attempt === 0 ? cached : null;
          const covered = coverage.current;
          const prior = attempt === 0 && extendHistory && covered?.context === context
            && range.from && covered.to === range.to && range.from < covered.from
            && (!dates || JSON.stringify(dates.filter(day => day >= covered.from)) === covered.daysKey)
            ? covered : null;
          const options = prior ? { ...request.options, ...(dates ? {dates: dates.filter(day => day < prior.from)} : {}), to: shiftJournalDay(prior.from, -1) } : request.options;
          const items = first ? [...first.items] : [];
          const identities = new Set(items.map(item => JSON.stringify([item.provider, item.libraryId, item.documentId])));
          let changed = false;
          do {
            const next = await invoke<JournalPage>("journal_page", { ...request, options: { ...options, offset: items.length, limit: PAGE_SIZE } });
            if (cancelled) return;
            if (!validPage(next)) throw new Error("日志返回数据无效，请重试");
            if (prior && prior.page.revision !== next.revision) { changed = true; break; }
            if (first && first.revision !== next.revision) { changed = true; break; }
            if (first && (first.total !== next.total || first.days !== next.days || first.libraries !== next.libraries)) throw new Error("日志统计不一致，请重试");
            first = first || next;
            const normalized = normalizeResults(next.items);
            if (normalized.length !== next.items.length || (!normalized.length && items.length < next.total) || items.length + normalized.length > next.total) throw new Error("日志读取不完整，请重试");
            for (const item of normalized) {
              const identity = JSON.stringify([item.provider, item.libraryId, item.documentId]);
              if (identities.has(identity)) throw new Error("日志读取不完整，请重试");
              identities.add(identity);
            }
            items.push(...normalized);
          } while (items.length < first!.total && (autoComplete || items.length < count));
          if (changed) continue;
          const complete = { ...first!, items };
          if (prior) {
            complete.items = [...prior.page.items, ...items];
            complete.total += prior.page.total;
            complete.days += prior.page.days;
            complete.libraries = new Set(complete.items.map(item => item.libraryId)).size;
          }
          if (extendHistory && range.from && range.to) coverage.current = { context, from: range.from, to: range.to, daysKey, page: complete };
          completed.current = { key, reload, page: complete };
          if (autoComplete && cache && complete.items.length === complete.total) cache.current = { key, page: complete };
          setPage(complete); setLoading(false); return;
        }
        throw new Error("日志正在更新，请稍后重试");
      } catch (e) { if (!cancelled) { setError(e instanceof Error ? e.message : String(e)); setLoading(false); } }
    }
    const timer = previous ? window.setTimeout(() => void read(), JOURNAL_REVALIDATE_DELAY_MS) : undefined;
    if (!previous) queueMicrotask(() => { if (!cancelled) void read(); });
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [request, key, count, autoComplete, reload, enabled, cache, extendHistory, context, range.from, range.to, dates, daysKey]);
  const retry = useCallback(() => setReload(n => n + 1), []);
  const loadMore = useCallback(() => setPageLimit(current => ({ key, count: (current.key === key ? current.count : PAGE_SIZE) + PAGE_SIZE })), [key]);
  const awaitingWindow = extendHistory && enabled && !error && completed.current?.key !== key && cache?.current?.key !== key;
  return useMemo(() => ({ ...page, loading: loading || awaitingWindow, error, retry, loadMore }), [page, loading, awaitingWindow, error, retry, loadMore]);
}

