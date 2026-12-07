import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { LatestRequestGate } from "./LatestRequestGate";
import type { SearchResult } from "./SearchTypes";
import { normalizeSourceFilters, type SourceFilters } from "./SearchSourceFilters";
export type { SourceFilters } from "./SearchSourceFilters";

export type SearchScope = "all" | "title" | "title_heading";

export type SearchExpansionState = {
  query: string;
  status: "idle" | "expanding" | "expanded" | "fallback";
  terms: string[];
  reason?: string;
};

const IDLE_EXPANSION: SearchExpansionState = { query: "", status: "idle", terms: [] };

export function isQueryEligibleForExpansion(query: string, searchScope: SearchScope): boolean {
  const trimmed = query.trim();
  if (searchScope !== "all") return false;
  if (Array.from(trimmed).length < 6) return false;
  if (trimmed.includes(":") || trimmed.includes('"')) return false;
  return true;
}

type SearchRequestOptions = {
  query: string;
  spaceIds: string[] | null;
  folderId: string;
  updatedAfter: number | null;
  sourceFilters: SourceFilters;
  searchScope: SearchScope;
  recentPageLimit: number;
  recentTaskLimit: number;
};

export function buildLocalSearchRequest(options: SearchRequestOptions) {
  const sources=normalizeSourceFilters(options.sourceFilters);
  return {
    query: options.query.trim(),
    limit: 60,
    spaceIds: options.spaceIds,
    folderId: options.folderId || null,
    updatedAfter: options.updatedAfter,
    includeCraftPages: options.sourceFilters.craft,
    includeDidaTasks: options.sourceFilters.task,
    includeImageOcr: options.sourceFilters.media,
    includePdf: options.sourceFilters.pdf,
    includePdfOcr: options.sourceFilters.pdf,
    includeAttachments: options.sourceFilters.attachment,
    includeReading: sources.reading,
    includeFlashcards: sources.flashcard,
    searchScope: options.searchScope,
  };
}

export function buildRecentDocumentsRequest(options: Pick<SearchRequestOptions, "spaceIds" | "folderId" | "updatedAfter" | "recentPageLimit" | "recentTaskLimit">) {
  return {
    pageLimit: options.recentPageLimit,
    taskLimit: options.recentTaskLimit,
    spaceIds: options.spaceIds,
    folderId: options.folderId || null,
    updatedAfter: options.updatedAfter,
  };
}

export function usesFilteredEmptySearch(options: Pick<SearchRequestOptions, "sourceFilters" | "searchScope">): boolean {
  return options.searchScope !== "all" || Object.values(options.sourceFilters).some((enabled) => !enabled);
}

type UseLocalSearchOptions = SearchRequestOptions & {
  refreshRevision?: number;
  queryExpansionEnabled?: boolean;
  ready: boolean;
  hasSpaces: boolean;
  syncing: boolean;
  isComposing: boolean;
  normalizeResults: (value: unknown) => SearchResult[];
  publishResults: (next: SearchResult[], keepSelection: boolean, visibleQuery?: string) => void;
  setError: Dispatch<SetStateAction<string>>;
};

export function useLocalSearch(options: UseLocalSearchOptions) {
  const [searching, setSearching] = useState(false);
  const [expandedState, setExpandedState] = useState<SearchExpansionState>(IDLE_EXPANSION);
  const query = options.query.trim();
  const requestKey = JSON.stringify(buildLocalSearchRequest(options));
  const [settledKey, setSettledKey] = useState("");
  const requestGate = useRef(new LatestRequestGate());
  const expansionGate = useRef(new LatestRequestGate());
  const expandedQueryRef = useRef<string>("");
  const publishedKey = useRef<string | null>(null);
  const completedGeneration = useRef<string | null>(null);
  const queryBeforeComposition = useRef<string | null>(null);
  const reads = useRef<{ active: number; queued: (() => void) | null }>({ active: 0, queued: null });
  const libraryPreviewPending = useRef(false);
  const {
    ready, hasSpaces, syncing, isComposing, normalizeResults,
    publishResults, setError, queryExpansionEnabled = false,
  } = options;
  const sourceTypes=normalizeSourceFilters(options.sourceFilters);
  const canSearch=hasSpaces||(options.spaceIds===null&&(sourceTypes.reading||sourceTypes.flashcard));
  const generation = JSON.stringify([requestKey, options.refreshRevision, hasSpaces, options.recentPageLimit, options.recentTaskLimit]);

  const runSearch = useCallback(async (command: "recent_documents" | "local_search", args: Record<string, unknown>) => {
    const sequence = requestGate.current.begin();
    const pending = reads.current;
    pending.active++;
    setSearching(true);
    setError("");
    let finished = false;
    let showedPreview = false;
    // A slow mixed-source request can show library hits while reading/flashcards
    // are still being searched. A fast or already displayed query needs no extra read.
    const mayPreview = command === "local_search" && hasSpaces && typeof args.query === "string" && args.query.length >= 2
      && (args.includeCraftPages || args.includeDidaTasks) && (args.includeReading || args.includeFlashcards)
      && publishedKey.current !== requestKey;
    const previewTimer = mayPreview ? window.setTimeout(async () => {
      if (!requestGate.current.isCurrent(sequence) || pending.active !== 1 || libraryPreviewPending.current) return;
      libraryPreviewPending.current = true;
      try {
        const value = await invoke<unknown>("local_search", { ...args, includeReading: false, includeFlashcards: false });
        if (finished || !requestGate.current.isCurrent(sequence)) return;
        const preview = normalizeResults(value);
        if (preview.length) {
          showedPreview = true;
          publishedKey.current = null;
          setSettledKey("");
          publishResults(preview, false);
        }
      } catch {
        // The complete request below owns the final result and error state.
      } finally {
        libraryPreviewPending.current = false;
      }
    }, 180) : undefined;
    try {
      const result = await invoke<unknown>(command, args);
      if (!requestGate.current.isCurrent(sequence)) return;
      const next = normalizeResults(result);
      const keepSelection = publishedKey.current === requestKey || showedPreview;
      publishedKey.current = requestKey;
      completedGeneration.current = generation;
      publishResults(next, keepSelection, showedPreview ? query : undefined);
      setSettledKey(requestKey);
    } catch (reason) {
      if (requestGate.current.isCurrent(sequence)) {
        completedGeneration.current = null;
        setError(String(reason));
      }
    } finally {
      finished = true;
      window.clearTimeout(previewTimer);
      if (requestGate.current.isCurrent(sequence)) setSearching(false);
      pending.active--;
      if (pending.queued && pending.active < 2) {
        const next = pending.queued;
        pending.queued = null;
        next();
      }
    }
  }, [generation, hasSpaces, normalizeResults, publishResults, query, requestKey, setError]);

  const loadRecent = useCallback(async () => {
    if (!ready || !canSearch) return;
    return hasSpaces
      ? runSearch("recent_documents", buildRecentDocumentsRequest(options))
      : runSearch("local_search", buildLocalSearchRequest(options));
  }, [hasSpaces, canSearch, ready, runSearch]);

  useEffect(() => {
    const before = queryBeforeComposition.current;
    queryBeforeComposition.current = isComposing ? query : null;
    const available = ready && canSearch && !syncing;
    if (!available) completedGeneration.current = null;
    if (!available || isComposing || (before !== null && completedGeneration.current === generation)) {
      requestGate.current.invalidate();
      setSearching(false);
      return;
    }
    const committed = before !== null && before !== query && query !== "";
    const pending = reads.current;
    const run = () => {
      if (!query && !usesFilteredEmptySearch(options)) void loadRecent();
      else void runSearch("local_search", buildLocalSearchRequest(options));
    };
    // Merge adjacent IME commits. A later ordinary edit keeps its own deadline,
    // even when native reads from an obsolete composition are still running.
    const timer = window.setTimeout(() => {
      if (committed && pending.active >= 2) {
        pending.queued = run;
        setSearching(true);
      } else run();
    }, committed && pending.active === 0 ? 140 : 280);
    return () => {
      window.clearTimeout(timer);
      if (pending.queued === run) pending.queued = null;
      requestGate.current.invalidate();
      setSearching(false);
    };
  }, [
    canSearch, generation, isComposing, loadRecent, query, runSearch, ready, syncing,
  ]);

  useEffect(() => {
    expansionGate.current.invalidate();
    expandedQueryRef.current = "";
    setExpandedState((current) => (current.status === "idle" && current.query === "" ? current : IDLE_EXPANSION));
  }, [requestKey, queryExpansionEnabled]);

  const triggerExpandedSearch = useCallback((): boolean => {
    if (!queryExpansionEnabled || !ready || !canSearch || syncing || isComposing) return false;
    if (!isQueryEligibleForExpansion(query, options.searchScope)) return false;
    if (expandedQueryRef.current === query) return false;
    expandedQueryRef.current = query;
    const expSeq = expansionGate.current.begin();
    const baseArgs = buildLocalSearchRequest(options);
    const targetKey = requestKey;
    const targetQuery = query;
    setExpandedState({ query: targetQuery, status: "expanding", terms: [] });
    void (async () => {
      try {
        const response = await invoke<{
          queries?: string[];
          expanded?: boolean;
          reason?: string;
        }>("expand_search_queries", { query: targetQuery });
        if (!expansionGate.current.isCurrent(expSeq)) return;
        const queries = Array.isArray(response?.queries)
          ? response.queries.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          : [];
        if (!response?.expanded || queries.length <= 1) {
          setExpandedState({ query: targetQuery, status: "fallback", terms: [], reason: response?.reason });
          return;
        }
        const searchSeq = requestGate.current.begin();
        setSearching(true);
        setError("");
        try {
          const result = await invoke<unknown>("local_search", { ...baseArgs, queries });
          if (!expansionGate.current.isCurrent(expSeq) || !requestGate.current.isCurrent(searchSeq)) return;
          const next = normalizeResults(result);
          publishedKey.current = targetKey;
          completedGeneration.current = generation;
          publishResults(next, true, targetQuery);
          setSettledKey(targetKey);
          setExpandedState({ query: targetQuery, status: "expanded", terms: queries.slice(1) });
        } catch {
          if (expansionGate.current.isCurrent(expSeq)) {
            setExpandedState({ query: targetQuery, status: "fallback", terms: [], reason: "search_error" });
          }
        } finally {
          if (requestGate.current.isCurrent(searchSeq)) setSearching(false);
        }
      } catch {
        if (expansionGate.current.isCurrent(expSeq)) {
          setExpandedState({ query: targetQuery, status: "fallback", terms: [], reason: "invoke_error" });
        }
      }
    })();
    return true;
  }, [canSearch, generation, isComposing, normalizeResults, options, publishResults, query, queryExpansionEnabled, ready, requestKey, setError, syncing]);

  return { searching, loadRecent, resultsCurrent: settledKey === requestKey, triggerExpandedSearch, expandedState };
}
