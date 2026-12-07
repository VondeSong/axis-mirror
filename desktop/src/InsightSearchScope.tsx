import type {Insight} from "./InsightTypes";
import {useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore} from "react";
import {invoke} from "@tauri-apps/api/core";
import {AgentLibraryScope, type AgentLibrary} from "./AgentLibraryScope";
import {materialKey, type AgentMaterial} from "./AgentMaterials";
import type {CollectionPage} from "./CollectionPage";
import {
  InsightNotePageScope,
  collectPendingNoteWorkIds,
  normalizeNotePages,
  revokeNotePageObservations,
  sanitizeNotePageLabels,
  type NotePage,
  type NotePageLabel,
} from "./InsightNotePageScope";
import {readObservationBaseline} from "./InsightReadingPages";
import type {CollectionSyncSource} from "./CollectionSyncPanel";
import {useAgentLibraryRegistry} from "./useAgentLibraryRegistry";
import {flushUserProfileStorage, MAX_VALUE_BYTES, subscribeUserProfileStorage, userProfileStorage} from "./UserProfileStorage";
import {
  autoDiscoveryEnabled,
  dailyObservationLimit,
  discoveryNotice,
  discoveryNoticeWork,
  listIsolatedInsights,
  narrowIsolatedNoteBatches,
  observationStatus,
  progressChanged,
  replayIsolatedInsight,
  revokeReadingSourceAuthorization,
  scopeChanged,
  setAutoDiscoveryEnabled,
  setDailyObservationLimit,
  unfinishedReadingRevocation,
  type ObservationStatus,
} from "./InsightChangeMonitor";
import {runtimeCapabilities} from "./RuntimePlatform";
import {AgentPanelContext} from "./StandaloneAgentLauncher";
import {QuestionDialog} from "./InsightQuestionComposer";

export type ReadingSourceId = "bookmarks" | "likes" | "telegram" | "dida";
export type ReadingSourceSubscription = {
  id: ReadingSourceId;
  name: string;
  authorizedAt: number;
  baselineKeys?: string[];
  baselineVersion?: 2;
};
export type InsightSearchScope = {libraryIds: string[]; readingItemKeys?: string[]; notePages?: NotePage[]};
type Selection = {
  libraries: AgentLibrary[];
  readings: AgentLibrary[];
  notePages?: NotePage[];
  notePageLabels?: Record<string, NotePageLabel>;
  readingSources?: ReadingSourceSubscription[];
};
const preference = "hub.insights.search-scope.v1";
const readingSourceNames: Record<ReadingSourceId, string> = {
  bookmarks: "X 书签",
  likes: "X 喜欢",
  telegram: "Telegram",
  dida: "滴答稍后读",
};
const validReadingSourceIds = new Set<string>(["bookmarks", "likes", "telegram", "dida"]);

function formatClock(timestamp: number) {
  return new Intl.DateTimeFormat("zh-CN", {hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false}).format(timestamp);
}
function formatShortTime(timestamp: number) {
  return new Intl.DateTimeFormat("zh-CN", {month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false}).format(timestamp);
}
function statusHeadline(status: ObservationStatus) {
  if (!status.enabled) return status.hasScope ? "已关闭" : "已关闭（未选范围）";
  switch (status.kind) {
    case "retrying": return "待重试";
    case "backlog": return "有积压待核对";
    case "isolatedOnly": return "运行中（含隔离批次）";
    case "awaitingBaseline": return "等待建立基线";
    case "idle": return "运行中 · 无积压";
    default: return "已关闭";
  }
}
function backlogSummary(status: ObservationStatus) {
  if (!status.enabled || !status.hasScope) return "自动观察已关闭";
  if (!status.baselineReady && !status.pendingChanges && !status.remainingChanges && !status.hasMoreUnknownCount) return "等待建立基线";
  const parts: string[] = [];
  if (status.pendingChanges > 0) parts.push(`当前 1 批（${status.pendingChanges} 条变化）待核对`);
  if ((status.remainingChanges ?? 0) > 0) parts.push(`另有 ${status.remainingChanges} 条未拉取变化`);
  else if (status.hasMoreUnknownCount) parts.push("另有更多未拉取变化");
  return parts.length ? parts.join("；") : "无积压";
}
function recentChangeLabel(disposition: ObservationStatus["recentChanges"][number]["disposition"]) {
  switch (disposition) {
    case "baseline": return "仅建基线";
    case "triggered": return "已触发核对";
    case "found": return "已保存发现";
    case "silent": return "安静结束";
    case "incomplete": return "待核对";
    case "isolated": return "已隔离";
  }
}

function formatRecentTime(ts: number | null) {
  if (!ts) return "尚未检查";
  return new Date(ts).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function retryingSummary(status: ObservationStatus) {
  if (!status.retrying) return "无";
  const reasonText = status.retrying.reason === "dailyLimit"
    ? "已达每日上限"
    : status.retrying.reason === "windowLimit"
      ? "已达 10 分钟上限"
      : status.retrying.reason === "transient"
        ? `临时失败退避（已重试 ${status.retrying.failures} 次）`
        : "等待重试";
  const when = status.retrying.retryAt && status.retrying.retryAt > Date.now()
    ? `，预计 ${formatClock(status.retrying.retryAt)} 后继续`
    : "，将在下次检查时重试";
  return `1 批（${status.retrying.changeCount} 条变化 · ${reasonText}${when}）`;
}

const storedScope = () => userProfileStorage.getItem(preference);
function readScopePreference(stored = storedScope()): Selection | null {
  if (stored == null) return {libraries: [], readings: []};
  try {
    const value = JSON.parse(stored);
    const valid = (items: unknown): items is AgentLibrary[] => Array.isArray(items) &&
      items.every(item => item && typeof item.id === "string" && item.id.trim() && typeof item.name === "string");
    const validReadingSources = (items: unknown): items is ReadingSourceSubscription[] => {
      if (!Array.isArray(items) || items.length > 4) return false;
      const seen = new Set<string>();
      return items.every(item => {
        if (!item || typeof item !== "object") return false;
        const entry = item as ReadingSourceSubscription;
        if (typeof entry.id !== "string" || !validReadingSourceIds.has(entry.id) || seen.has(entry.id)) return false;
        seen.add(entry.id);
        if (typeof entry.name !== "string" || !entry.name.trim()) return false;
        if (typeof entry.authorizedAt !== "number" || !Number.isSafeInteger(entry.authorizedAt) || entry.authorizedAt <= 0) return false;
        if (entry.baselineKeys !== undefined && (!Array.isArray(entry.baselineKeys) ||
            !entry.baselineKeys.every(k => typeof k === "string" && k.trim().length > 0))) return false;
        return true;
      });
    };
    if (value && valid(value.libraries) && valid(value.readings) && (value.notePages === undefined ||
        (Array.isArray(value.notePages) && value.notePages.length <= 32 && value.notePages.every((n:NotePage) =>
          n?.kind === "note" && typeof n.libraryId === "string" && n.libraryId.trim() &&
          typeof n.documentId === "string" && n.documentId.trim() && (n.pageId === null || typeof n.pageId === "string")))) &&
        (value.readingSources === undefined || validReadingSources(value.readingSources))) {
      const normalizedNotes = normalizeNotePages(value.notePages);
      const sanitizedLabels = sanitizeNotePageLabels(value.notePageLabels, normalizedNotes);
      return {
        libraries: value.libraries,
        readings: value.readings,
        ...(normalizedNotes.length ? {notePages: normalizedNotes} : {}),
        ...(sanitizedLabels ? {notePageLabels: sanitizedLabels} : {}),
        ...(value.readingSources?.length ? {readingSources: value.readingSources} : {}),
      };
    }
  } catch { /* An unreadable preference cannot grant access. */ }
  return null;
}

export function readInsightSelection(): Selection {
  return readScopePreference() ?? {libraries: [], readings: []};
}

function subscribeScope(update:()=>void){
  const unsubscribe = subscribeUserProfileStorage(update);
  window.addEventListener("storage",update);
  return ()=>{unsubscribe();window.removeEventListener("storage",update);};
}
export function useInsightSelection() {
  const stored = useSyncExternalStore(subscribeScope, storedScope);
  return useMemo(()=>readScopePreference(stored),[stored]);
}

export function insightScopeLabel(selection:Selection|null) {
  if (!selection) return "需核对上次限定";
  const {libraries,readings,readingSources,notePages} = selection;
  const manualParts = [
    libraries.length && `${libraries.length} 个库`,
    notePages?.length && `${notePages.length} 篇单篇笔记`,
    readings.length && `${readings.length} 条阅读`,
  ].filter(Boolean);
  const autoSourceLabel = readingSources?.length ? `${readingSources.length} 个阅读来源(仅今后新增)` : "";
  if (manualParts.length && autoSourceLabel) {
    return `已限定 ${manualParts.join("、")} · 自动观察 ${autoSourceLabel}`;
  }
  if (manualParts.length) return `已限定 ${manualParts.join("、")}`;
  if (autoSourceLabel) return `工作区可查库 · 自动观察 ${autoSourceLabel}`;
  return "工作区可查库";
}

export function manualDiscoveryScope() {
  const selection = readScopePreference();
  if (!selection) throw Error("上次限定的资料范围无法读取，请在查找设置中恢复或重新选择。");
  const searchScope = selectedSearchScope(selection);
  return searchScope ? {searchScope} : {scopePolicy: "workspace" as const};
}

export function selectedSearchScope({libraries, readings, notePages}: Selection): InsightSearchScope | undefined {
  const normalizedNotes = normalizeNotePages(notePages);
  if (!libraries.length && !readings.length && !normalizedNotes.length) return;
  return {
    libraryIds: libraries.map(item => item.id),
    readingItemKeys: readings.map(item => item.id),
    ...(normalizedNotes.length ? {notePages: normalizedNotes} : {}),
  };
}

export function InsightScopeSettingsDialog({onClose, disabled=false, existingWork=false,suggestedFinding,onFindingReady}: {
  onClose:()=>void; disabled?:boolean; existingWork?:boolean; onFindingReady?:()=>void;suggestedFinding?:Insight;
}) {
  const stored = useInsightSelection();
  const value = stored ?? {libraries:[], readings:[]};
  const notePages = useMemo(() => normalizeNotePages(value.notePages), [value.notePages]);
  const notePageLabels = useMemo(() => sanitizeNotePageLabels(value.notePageLabels, notePages), [value.notePageLabels, notePages]);
  const readingSources = value.readingSources ?? [];
  const libraryRegistry = useAgentLibraryRegistry();
  const dailyLimitId = useId();
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<AgentLibrary[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [enabled, setEnabled] = useState(autoDiscoveryEnabled);
  const [dailyLimitDraft, setDailyLimitDraft] = useState(() => String(dailyObservationLimit()));
  const [savedDailyLimit, setSavedDailyLimit] = useState(dailyObservationLimit);
  const [obsStatus, setObsStatus] = useState<ObservationStatus>(() => observationStatus(selectedSearchScope(value), readingSources));
  const [notice, setNotice] = useState(() => discoveryNotice(selectedSearchScope(value), readingSources));
  const [isolated, setIsolated] = useState<Array<{operationId: string; changeCount: number; readingSourceId?: ReadingSourceId}>>(() => {
    const scope = selectedSearchScope(value) ?? (readingSources.length ? {libraryIds: [], readingItemKeys: []} : undefined);
    return scope ? listIsolatedInsights(scope, readingSources) : [];
  });
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [replayStatus, setReplayStatus] = useState("");
  const [availableSources, setAvailableSources] = useState<CollectionSyncSource[]>([]);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesError, setSourcesError] = useState("");
  const [pendingGrantSource, setPendingGrantSource] = useState<CollectionSyncSource | null>(null);
  const [sourceBusyId, setSourceBusyId] = useState<ReadingSourceId | null>(null);
  const openWork = useContext(AgentPanelContext);
  const request = useRef(0);
  const sourceRequest = useRef(0);
  const limitDirtyRef = useRef(false);
  const effectiveObservationScope = useMemo(
    () => selectedSearchScope(value) ?? (readingSources.length ? {libraryIds: [], readingItemKeys: []} : undefined),
    [stored],
  );
  useEffect(() => {
    const update = () => {
      const latestLimit = dailyObservationLimit();
      setSavedDailyLimit(latestLimit);
      if (!limitDirtyRef.current) setDailyLimitDraft(String(latestLimit));
      setEnabled(autoDiscoveryEnabled());
      setObsStatus(observationStatus(effectiveObservationScope, readingSources));
      setNotice(discoveryNotice(effectiveObservationScope, readingSources));
      setIsolated(effectiveObservationScope ? listIsolatedInsights(effectiveObservationScope, readingSources) : []);
    };
    update();
    window.addEventListener(progressChanged, update);
    window.addEventListener(scopeChanged, update);
    return () => {window.removeEventListener(progressChanged, update); window.removeEventListener(scopeChanged, update);};
  }, [stored, effectiveObservationScope]);
  async function loadReadingSources() {
    const ticket = ++sourceRequest.current;
    setSourcesLoading(true);
    setSourcesError("");
    try {
      const overview = await invoke<CollectionPage>("reading_collection_overview", {source: "all"});
      if (ticket !== sourceRequest.current) return;
      const list = (overview?.sources ?? []).filter(source => validReadingSourceIds.has(source.id));
      setAvailableSources(list);
      setSourcesLoaded(true);
    } catch (reason) {
      if (ticket === sourceRequest.current) setSourcesError(String(reason));
    } finally {
      if (ticket === sourceRequest.current) setSourcesLoading(false);
    }
  }
  async function handleConfirmGrantSource(source: CollectionSyncSource) {
    if (disabled || sourceBusyId) return;
    setSourceBusyId(source.id);
    setError("");
    setStatusMessage("");
    try {
      const ticket = sourceRequest.current;
      if (readInsightSelection().readingSources?.some(item => item.id === source.id)) return;
      if (unfinishedReadingRevocation(source.id)) {
        const cleanup = await revokeReadingSourceAuthorization(source.id);
        if (cleanup.failedWorkIds.length) throw Error("上一次来源撤权尚未完成");
        if (ticket !== sourceRequest.current) return;
      }
      const authorizedAt = Date.now();
      const baselineKeys = await readObservationBaseline(source.id);
      if (ticket !== sourceRequest.current) return;
      const nextSub: ReadingSourceSubscription = {
        id: source.id,
        name: readingSourceNames[source.id],
        authorizedAt,
        baselineVersion: 2,
        ...(baselineKeys.length ? {baselineKeys} : {}),
      };
      const latest = readScopePreference();
      if (!latest || latest.readingSources?.some(item => item.id === source.id)) return;
      const nextSources = [...(latest.readingSources ?? []), nextSub];
      if (change({...latest, readingSources: nextSources})) {
        await flushUserProfileStorage();
        setPendingGrantSource(null);
        setStatusMessage(`已授权观察「${readingSourceNames[source.id]}」今后的新增收藏（不回溯历史收藏，也不扩大手动查找范围）。`);
      }
    } catch (reason) {
      setError(`未能建立「${readingSourceNames[source.id]}」的起始基线，未开启来源授权：${String(reason)}`);
    } finally {
      setSourceBusyId(null);
    }
  }
  async function handleRevokeSource(sourceId: ReadingSourceId) {
    if (disabled || sourceBusyId) return;
    setSourceBusyId(sourceId);
    setError("");
    setStatusMessage("");
    if (pendingGrantSource?.id === sourceId) setPendingGrantSource(null);
    try {
      const nextSources = readingSources.filter(item => item.id !== sourceId);
      if (!change({...value, readingSources: nextSources})) return;
      const result = await revokeReadingSourceAuthorization(sourceId);
      if (result.failedWorkIds.length > 0) {
        setError(`已取消「${readingSourceNames[sourceId]}」今后新增收藏授权，但有 ${result.failedWorkIds.length} 项历史自动观察未能完成撤权，请稍后重试。`);
      } else {
        const extra = result.revokedWorkIds.length > 0 ? `，并已撤回 ${result.revokedWorkIds.length} 项关联自动观察授权` : "";
        setStatusMessage(`已撤回「${readingSourceNames[sourceId]}」今后新增收藏授权${extra}；已有资料库和手动选中的单条阅读保持不变。`);
      }
    } catch (reason) {
      setError(`撤回「${readingSourceNames[sourceId]}」授权时出错：${String(reason)}`);
    } finally {
      setSourceBusyId(null);
    }
  }
  async function handleConfirmAddNotePages(draftNotes: AgentMaterial[]): Promise<boolean> {
    if (disabled || noteBusy || !draftNotes.length) return false;
    setNoteBusy(true);
    setError("");
    setStatusMessage("");
    try {
      const latest = readScopePreference() ?? {libraries: [], readings: []};
      const existingNotes = normalizeNotePages(latest.notePages);
      const existingKeys = new Set(existingNotes.map(materialKey));
      const addedNotes = draftNotes.filter(item => !existingKeys.has(materialKey(item.locator)));
      const nextNotePages = normalizeNotePages([...existingNotes, ...draftNotes.map(item => item.locator)]);
      if (nextNotePages.length + latest.readings.length > 32) {
        setError("单篇笔记与单条阅读合计最多 32 份，请先移除部分条目后再添加。");
        return false;
      }
      const mergedLabels: Record<string, NotePageLabel> = {...(latest.notePageLabels ?? {})};
      for (const item of draftNotes) {
        mergedLabels[materialKey(item.locator)] = {
          title: item.title,
          path: item.path,
          libraryName: item.libraryName,
        };
      }
      const nextLabels = sanitizeNotePageLabels(mergedLabels, nextNotePages);
      if (!change({...latest, notePages: nextNotePages, notePageLabels: nextLabels})) return false;
      await flushUserProfileStorage();
      const addedCount = addedNotes.length || draftNotes.length;
      setStatusMessage(
        latest.libraries.length === 0
          ? `已加入 ${addedCount} 篇单篇笔记（共 ${nextNotePages.length} 篇），仅授权所选单篇，不扩大到所在整库。`
          : `已加入 ${addedCount} 篇单篇笔记（共 ${nextNotePages.length} 篇），与已选资料库按实际权限并集生效。`,
      );
      return true;
    } catch (reason) {
      setError(`保存单篇笔记范围失败：${String(reason)}`);
      return false;
    } finally {
      setNoteBusy(false);
    }
  }
  async function handleRemoveNotePage(target: NotePage, displayName: string) {
    if (disabled || noteBusy) return;
    setNoteBusy(true);
    setError("");
    setStatusMessage("");
    try {
      const latest = readScopePreference() ?? {libraries: [], readings: []};
      const targetKey = materialKey(target);
      const nextNotePages = normalizeNotePages(latest.notePages).filter(note => materialKey(note) !== targetKey);
      const nextLabels = sanitizeNotePageLabels(latest.notePageLabels, nextNotePages);
      const removed = latest.libraries.some(lib => lib.id === target.libraryId) ? [] : [target];
      const pendingWorkIds = collectPendingNoteWorkIds(removed);
      const becameEmpty = !latest.libraries.length && !latest.readings.length && !nextNotePages.length && !(latest.readingSources?.length);
      if (!change({...latest, notePages: nextNotePages, notePageLabels: nextLabels})) return;
      await flushUserProfileStorage();
      const result = await revokeNotePageObservations(removed, pendingWorkIds);
      if (result.failedWorkIds.length > 0) {
        setError(`已移除单篇笔记「${displayName}」，但有 ${result.failedWorkIds.length} 项关联自动观察未能完成撤权，请稍后重试。`);
      } else if (becameEmpty) {
        const extra = result.revokedWorkIds.length > 0 ? `，并已撤回 ${result.revokedWorkIds.length} 项关联自动观察授权` : "";
        setStatusMessage(`已移除单篇笔记「${displayName}」${extra}。当前已无观察范围，自动观察已关闭且不会回退到全库自动观察。`);
      } else {
        const extra = result.revokedWorkIds.length > 0 ? `，并已撤回 ${result.revokedWorkIds.length} 项关联自动观察授权` : "";
        setStatusMessage(`已移除单篇笔记「${displayName}」${extra}。`);
      }
    } catch (reason) {
      setError(`移除单篇笔记「${displayName}」时出错：${String(reason)}`);
    } finally {
      setNoteBusy(false);
    }
  }
  async function handleResetWorkspaceScope() {
    if (disabled || sourceBusyId || noteBusy) return;
    const subscribedIds = readingSources.map(item => item.id);
    const removedNotes = notePages;
    const pendingNoteWorkIds = collectPendingNoteWorkIds(removedNotes);
    if (!change({libraries: [], readings: []})) return;
    await flushUserProfileStorage();
    if (!subscribedIds.length && !removedNotes.length) return;
    const [sourceResults, noteResult] = await Promise.all([
      Promise.all(subscribedIds.map(revokeReadingSourceAuthorization)),
      revokeNotePageObservations(removedNotes, pendingNoteWorkIds),
    ]);
    const failed = [...sourceResults.flatMap(result => result.failedWorkIds), ...noteResult.failedWorkIds];
    if (failed.length) {
      setError(`已恢复工作区范围，但有 ${failed.length} 项自动观察撤权未完成。`);
    } else if (subscribedIds.length || removedNotes.length) {
      setStatusMessage("已恢复工作区范围，并关闭自动观察（不会回退到全库自动观察）。");
    }
  }
  function handleSaveDailyLimit() {
    if (disabled) return;
    setError("");
    setStatusMessage("");
    const raw = dailyLimitDraft.trim();
    if (!/^\d+$/.test(raw)) {
      setError("每日调查上限须为正整数");
      return;
    }
    const parsed = Number(raw);
    try {
      setDailyObservationLimit(parsed);
      const readBack = dailyObservationLimit();
      limitDirtyRef.current = false;
      setSavedDailyLimit(readBack);
      setDailyLimitDraft(String(readBack));
      setObsStatus(observationStatus(effectiveObservationScope, readingSources));
      setStatusMessage(`已保存每日自动调查上限：${readBack} 次 / 24 小时。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  async function handleReplayIsolated(operationId: string) {
    if (!effectiveObservationScope || disabled || replayingId) return;
    setReplayingId(operationId);
    setError("");
    setReplayStatus("");
    try {
      const queued = await replayIsolatedInsight(effectiveObservationScope, operationId, readingSources);
      setIsolated(listIsolatedInsights(effectiveObservationScope, readingSources));
      setObsStatus(observationStatus(effectiveObservationScope, readingSources));
      setNotice(discoveryNotice(effectiveObservationScope, readingSources));
      if (queued) {
        setReplayStatus("已将隔离批次重新排队核对（沿用原操作身份，不会重复提醒）。");
      } else {
        setError("当前已有正在处理的自动观察批次或观察范围已变化，暂未重放该隔离批次。");
      }
    } catch (reason) {
      setIsolated(listIsolatedInsights(effectiveObservationScope, readingSources));
      setObsStatus(observationStatus(effectiveObservationScope, readingSources));
      setNotice(discoveryNotice(effectiveObservationScope, readingSources));
      setError(String(reason));
    } finally {
      setReplayingId(null);
    }
  }
  useEffect(() => () => { ++request.current; ++sourceRequest.current; }, []);
  function change(next: Selection) {
    if (disabled) return;
    try {
      const normalizedNotes = normalizeNotePages(next.notePages);
      const normalizedLabels = sanitizeNotePageLabels(next.notePageLabels, normalizedNotes);
      const normalized: Selection = {
        libraries: next.libraries,
        readings: next.readings,
        ...(normalizedNotes.length ? {notePages: normalizedNotes} : {}),
        ...(normalizedLabels ? {notePageLabels: normalizedLabels} : {}),
        ...(next.readingSources?.length ? {readingSources: next.readingSources} : {}),
      };
      const encoded = JSON.stringify(normalized);
      if (new TextEncoder().encode(encoded).byteLength > MAX_VALUE_BYTES) {
        setError("所选范围超过个人设置的单项容量，未保存此次授权。");
        return false;
      }
      narrowIsolatedNoteBatches(selectedSearchScope(normalized) ?? {libraryIds:[]}, normalized.readingSources ?? []);
      userProfileStorage.setItem(preference, encoded);
      if (!selectedSearchScope(normalized) && !normalized.readingSources?.length) setAutoDiscoveryEnabled(false);
      else window.dispatchEvent(new Event(scopeChanged));
      setError("");
      return true;
    } catch { setError("未能记住资料范围，请重试。"); }
  }
  async function search() {
    const ticket = ++request.current;
    setLoading(true); setSearched(false); setMatches([]); setError("");
    try {
      const page = await invoke<CollectionPage>("list_collection_items", {query: query.trim(), unreadOnly: false, offset: 0});
      if (ticket !== request.current) return;
      setMatches(page.items.map(item => ({id: item.key, name: (item.post.text || item.post.origin?.name || item.key).slice(0, 90)})));
      setSearched(true);
    } catch (reason) { if (ticket === request.current) setError(String(reason)); }
    finally { if (ticket === request.current) setLoading(false); }
  }
  const suggestions = new Map<string,string>();
  for (const source of suggestedFinding?.snapshot?.sourceCitations ?? []) {
    const locator=source.excerpt.locator;
    if(locator && typeof locator==="object" && "kind" in locator && locator.kind==="reading" && "itemKey" in locator && typeof locator.itemKey==="string") {
      suggestions.set(locator.itemKey,source.excerpt.title);
    }
  }
  const count = value.libraries.length + value.readings.length + notePages.length + readingSources.length;
  const limitDirty = dailyLimitDraft.trim() !== String(savedDailyLimit);
  const selectedLibraryIds = useMemo(() => new Set(value.libraries.map(item => item.id)), [value.libraries]);
  const standaloneNoteCount = notePages.filter(note => !selectedLibraryIds.has(note.libraryId)).length;
  const manualPermissionSummary = useMemo(() => {
    const parts = [
      value.libraries.length ? `${value.libraries.length} 个整库` : "",
      notePages.length ? `${notePages.length} 篇单篇笔记${standaloneNoteCount > 0 && value.libraries.length === 0 ? "（仅限所选单篇，不含所在整库）" : ""}` : "",
      value.readings.length ? `${value.readings.length} 条单条阅读` : "",
    ].filter(Boolean);
    if (!parts.length) {
      return readingSources.length
        ? "工作区已启用的可查资料库（按来源订阅的阅读来源不加入手动查找）"
        : "工作区已启用的可查资料库（阅读收藏仍须逐条授权）";
    }
    return readingSources.length
      ? `${parts.join("、")}（不含按来源订阅的 ${readingSources.length} 个阅读来源）`
      : parts.join("、");
  }, [value.libraries.length, notePages.length, standaloneNoteCount, value.readings.length, readingSources.length]);
  const autoPermissionSummary = useMemo(() => {
    const parts = [
      value.libraries.length ? `${value.libraries.length} 个整库` : "",
      notePages.length ? `${notePages.length} 篇单篇笔记${standaloneNoteCount > 0 ? "（精确到所选单篇，不扩大到未选整库）" : ""}` : "",
      value.readings.length ? `${value.readings.length} 条单条阅读` : "",
      readingSources.length ? `${readingSources.length} 个阅读来源（仅今后新增，不回溯历史）` : "",
    ].filter(Boolean);
    if (!parts.length) return "未选观察范围（已关闭，不会回退到全库自动观察）";
    return `${parts.join("、")} · ${enabled ? "已开启" : "已关闭"}`;
  }, [value.libraries.length, notePages.length, standaloneNoteCount, value.readings.length, readingSources.length, enabled]);
  return <QuestionDialog title="查找范围与自动观察" onClose={onClose}>
    <div className="idd-scope-settings">
      <p>{existingWork ? "本次调查沿用原有授权。这里更改的范围将用于新提问。" : "默认按需检索工作区中已启用的可查资料库。单篇笔记与阅读收藏可逐项授权，阅读来源可按来源显式授权观察今后新增。"}</p>
      <section className="idd-effective-permissions" aria-label="当前生效权限">
        <strong>当前生效权限</strong>
        <dl className="idd-observe-metrics">
          <div><dt>手动提问</dt><dd>{manualPermissionSummary}</dd></div>
          {runtimeCapabilities.desktop && <div><dt>自动观察</dt><dd>{autoPermissionSummary}</dd></div>}
        </dl>
      </section>
      {!stored && <p role="alert">上次限定的资料范围无法读取。请恢复工作区范围或重新选择。</p>}
      {(!stored || count>0) && <button type="button" disabled={disabled || sourceBusyId !== null || noteBusy} onClick={()=>void handleResetWorkspaceScope()}>恢复工作区范围</button>}
      {suggestions.size>0 && <section aria-label="这条发现引用的收藏"><strong>这条发现引用的收藏</strong>
        <p>所选收藏会记入查找范围。选齐后打开这条发现。</p>
        {Array.from(suggestions,([id,name])=><button key={id} type="button" disabled={disabled || value.readings.some(item=>item.id===id)}
          onClick={()=>{
            const readings=[...value.readings,{id,name}];
            if(change({...value,readings}) && [...suggestions.keys()].every(key=>readings.some(item=>item.id===key)))onFindingReady?.();
          }}>{value.readings.some(item=>item.id===id)?"已选":"选择"} · {name}</button>)}
      </section>}
      <AgentLibraryScope selected={value.libraries} disabled={disabled || noteBusy} registry={libraryRegistry} onChange={libraries => change({...value, libraries})}
        description="允许洞察在所选库查找笔记和任务。以后新建调查时沿用此选择。"/>
      <InsightNotePageScope
        notePages={notePages}
        notePageLabels={notePageLabels}
        selectedLibraries={value.libraries}
        readingCount={value.readings.length}
        readingSourceCount={readingSources.length}
        registry={libraryRegistry}
        disabled={disabled}
        busy={noteBusy}
        onConfirmAdd={handleConfirmAddNotePages}
        onRemove={handleRemoveNotePage}
      />
      <details><summary>允许查阅的阅读条目{value.readings.length ? ` · ${value.readings.length}` : ""}</summary>
        {value.readings.map(item => <p key={item.id}>{item.name} <button type="button" disabled={disabled}
          onClick={() => change({...value, readings: value.readings.filter(row => row.id !== item.id)})}>移除</button></p>)}
        <form onSubmit={event => {event.preventDefault(); if (!disabled && query.trim()) void search();}}>
          <input type="search" aria-label="查找阅读条目" placeholder="输入标题或内容" value={query} disabled={disabled}
            onChange={event => {++request.current; setQuery(event.target.value); setMatches([]); setSearched(false); setLoading(false);}}/>
          <button type="submit" disabled={disabled || loading || !query.trim()}>查找阅读条目</button>
        </form>
        {searched && !matches.length && <p>没有找到匹配的阅读条目。</p>}
        {matches.map(item => <button type="button" key={item.id} disabled={disabled || value.readings.some(row => row.id === item.id) || (value.readings.length + notePages.length >= 32)}
          onClick={() => change({...value, readings: [...value.readings, item]})}>{item.name}</button>)}
      </details>
      {runtimeCapabilities.desktop && <section className="idd-reading-sources" aria-label="按来源授权今后新增阅读收藏">
        {readingSources.length > 0 && <div className="idd-reading-sources-active">
          <strong>已授权观察今后新增的阅读来源（{readingSources.length}）</strong>
          <ul>
            {readingSources.map(sub => <li key={sub.id}>
              <span>{sub.name} <small>仅观察 {formatShortTime(sub.authorizedAt)} 后新增</small></span>
              <button type="button" disabled={disabled || sourceBusyId !== null}
                onClick={() => void handleRevokeSource(sub.id)}>
                {sourceBusyId === sub.id ? "正在撤回…" : `撤回 ${sub.name} 授权`}
              </button>
            </li>)}
          </ul>
        </div>}
        <details onToggle={event => {
          if (event.currentTarget.open && !sourcesLoaded && !sourcesLoading) void loadReadingSources();
        }}>
          <summary>按来源观察今后新增收藏{readingSources.length ? ` · 已授权 ${readingSources.length} 个` : ""}</summary>
          <p className="idd-reading-sources-note">默认关闭。仅观察授权后新同步的收藏，不回溯历史收藏，也不会扩大手动查找或已有单条阅读授权；可随时撤回。</p>
          <div className="idd-reading-sources-toolbar">
            <button type="button" disabled={disabled || sourcesLoading} onClick={() => void loadReadingSources()}>
              {sourcesLoading ? "正在读取来源…" : "刷新阅读来源"}
            </button>
          </div>
          {sourcesError && <p role="alert">{sourcesError}</p>}
          {sourcesLoaded && !sourcesLoading && !sourcesError && !availableSources.length && <p>尚未检测到可用的阅读同步来源。</p>}
          {availableSources.length > 0 && <ul className="idd-reading-sources-list">
            {availableSources.map(source => {
              const activeSub = readingSources.find(sub => sub.id === source.id);
              const label = readingSourceNames[source.id];
              const stateText = source.autoBlocked ? "登录失效" : source.connected ? "已连接" : "未连接";
              return <li key={source.id}>
                <div>
                  <strong>{label}</strong>
                  <small>{stateText} · 本地 {source.count} 条{activeSub ? ` · 观察 ${formatShortTime(activeSub.authorizedAt)} 后新增` : ""}</small>
                </div>
                {activeSub ? (
                  <button type="button" disabled={disabled || sourceBusyId !== null}
                    onClick={() => void handleRevokeSource(source.id)}>
                    {sourceBusyId === source.id ? "正在撤回…" : "撤回授权"}
                  </button>
                ) : (
                  <button type="button" disabled={disabled || sourceBusyId !== null || !source.connected}
                    title={!source.connected ? "请先在阅读同步面板连接此来源" : `授权观察 ${label} 今后新增的收藏`}
                    onClick={() => {setError(""); setStatusMessage(""); setPendingGrantSource(source);}}>
                    授权今后新增
                  </button>
                )}
              </li>;
            })}
          </ul>}
          {pendingGrantSource && <div className="idd-source-confirm" role="region" aria-label="确认按来源授权今后新增阅读收藏">
            <strong>确认授权「{readingSourceNames[pendingGrantSource.id]}」今后新增收藏？</strong>
            <p>仅对确认之后新同步到本机的收藏逐条发起观察；此前的 {pendingGrantSource.count} 条历史收藏不会被回溯读取，也不会自动加入手动查找范围。</p>
            <div className="idd-source-confirm-actions">
              <button type="button" disabled={sourceBusyId !== null} onClick={() => setPendingGrantSource(null)}>取消</button>
              <button type="button" disabled={disabled || sourceBusyId !== null} onClick={() => void handleConfirmGrantSource(pendingGrantSource)}>
                {sourceBusyId === pendingGrantSource.id ? "正在建立基线…" : "确认授权今后新增"}
              </button>
            </div>
          </div>}
        </details>
      </section>}
      {runtimeCapabilities.desktop && <section className="idd-auto-setting"><label><input type="checkbox" checked={enabled} disabled={disabled || !count}
        onChange={event => {try {setAutoDiscoveryEnabled(event.target.checked);} catch {setError("未能保存自动发现设置。");}}}/>
        资料变化时自动观察</label><small>{count ? "所选范围发生变化时，自动查找并保存有依据的发现。" : "先选择允许自动观察的资料库、单篇笔记、阅读条目或阅读来源。"}</small>
        <div className="idd-daily-limit">
          <label htmlFor={dailyLimitId}>每日自动调查上限（次 / 24 小时）</label>
          <div className="idd-daily-limit-row">
            <input
              id={dailyLimitId}
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              aria-label="每日自动调查上限"
              value={dailyLimitDraft}
              disabled={disabled}
              onChange={event => {limitDirtyRef.current = true; setDailyLimitDraft(event.target.value);}}
              onKeyDown={event => {if (event.key === "Enter") {event.preventDefault(); handleSaveDailyLimit();}}}
            />
            <button type="button" disabled={disabled || !limitDirty} onClick={handleSaveDailyLimit}>保存上限</button>
          </div>
          <small>滑动限额：近 24 小时已启动 {obsStatus.dailyUsed} / {obsStatus.dailyLimit} 次 · 近 10 分钟 {obsStatus.windowUsed} / {obsStatus.windowLimit} 次（默认 30 次/日、5 次/10 分钟）。</small>
        </div>
        <div className="idd-observe-status" aria-label="自动观察状态">
          <div className="idd-observe-status-head">
            <strong>观察状态：{statusHeadline(obsStatus)}</strong>
          </div>
          {!obsStatus.enabled || !obsStatus.hasScope ? (
            <p>{!obsStatus.hasScope ? "当前未选择观察范围，自动观察处于关闭状态，不会监听资料变化。" : "自动观察已关闭，当前不会监听资料变化或发起后台调查。"}</p>
          ) : (
            <dl className="idd-observe-metrics">
              <div><dt>上次检查</dt><dd>{formatRecentTime(obsStatus.lastCheckedAt)}</dd></div>
              <div><dt>积压</dt><dd>{backlogSummary(obsStatus)}</dd></div>
              <div><dt>待重试</dt><dd>{retryingSummary(obsStatus)}</dd></div>
              <div><dt>已隔离</dt><dd>{obsStatus.isolatedCount > 0 ? `${obsStatus.isolatedCount} 批（需人工核对后重试）` : "无"}</dd></div>
            </dl>
          )}
          <details className="idd-recent-changes">
            <summary>最近变化{obsStatus.recentChanges.length ? ` · ${obsStatus.recentChanges.length} 条记录` : ""}</summary>
            {obsStatus.recentChanges.length === 0 ? (
              <p>当前范围尚未记录到新的资料变化；开启观察并完成同步后，会在这里列出各库增改与处理结果（查看此列表不会调用模型）。</p>
            ) : (
              <ul>
                {obsStatus.recentChanges.map((entry) => (
                  <li key={entry.id}>
                    <span>
                      <strong>{entry.sourceLabel}</strong>
                      {" · "}
                      {recentChangeLabel(entry.disposition)}
                      {entry.changeCount > 0 ? `（${entry.changeCount} 条变化）` : ""}
                      {" · "}
                      <small>{formatRecentTime(entry.at)}</small>
                    </span>
                    {entry.detail && <small style={{ display: "block" }}>{entry.detail}</small>}
                    {entry.workId && openWork && (
                      <button type="button" onClick={() => openWork({ workId: entry.workId! })}>打开原调查</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </details>
        </div>
      </section>}
      {notice && <details><summary>查看最近一次自动核对</summary><p>{obsStatus.noticeDetail ? `${notice} ${obsStatus.noticeDetail}` : notice}</p>
        {openWork && discoveryNoticeWork(effectiveObservationScope, readingSources) && <button type="button" onClick={() => {
          const id = discoveryNoticeWork(effectiveObservationScope, readingSources);
          if (id) openWork({workId: id});
        }}>打开原调查</button>}</details>}
      {runtimeCapabilities.desktop && isolated.length > 0 && (
        <section className="idd-isolated-list" aria-label="已隔离的自动观察批次">
          <strong>已隔离的变化批次（{isolated.length}）</strong>
          <p>连续遇到写锁或超时后已安全隔离，不阻塞后续观察。核对后可显式重试单批事件。</p>
          <ul>
            {isolated.map((item) => (
              <li key={item.operationId}>
                <span>
                  {item.changeCount} 条资料变化 · 批次 {item.operationId.slice(0, 8)}
                </span>
                <button
                  type="button"
                  disabled={disabled || replayingId !== null}
                  onClick={() => void handleReplayIsolated(item.operationId)}
                >
                  {replayingId === item.operationId ? "正在排队重试…" : "重试这批变化"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {statusMessage && <p role="status">{statusMessage}</p>}
      {replayStatus && <p role="status">{replayStatus}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </QuestionDialog>;
}
