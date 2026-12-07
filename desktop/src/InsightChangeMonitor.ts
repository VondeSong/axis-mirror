import {invoke} from "@tauri-apps/api/core";
import {emitTo, listen} from "@tauri-apps/api/event";
import {lifecycleRequest} from "./AgentLifecycle";
import {readObservationLenses} from "./InsightGalleryPreferences";
import {forgetObservationScan, readObservationBaseline, readObservationItems} from "./InsightReadingPages";
import type {startDiscoveryRun} from "./InsightDiscovery";
import type {InsightSearchScope, ReadingSourceId, ReadingSourceSubscription} from "./InsightSearchScope";
import {insightSourceChanged, type InsightCandidates, type InsightReviewTarget} from "./InsightTypes";
import {flushUserProfileStorage, getUserProfileStorageStatus, userProfileKeys, userProfileStorage} from "./UserProfileStorage";

const optIn = "hub.insights.auto-discover.enabled.v1";
const journal = "hub.insights.auto-discover.progress.v1";
const reservations = "hub.insights.auto-discover.starts.v1";
const dailyLimitKey = "hub.insights.auto-discover.daily-limit.v1";
const readingSourceWorksKey = "hub.insights.auto-discover.reading-source-works.v1";
export const dailyObservationLimit = () => {
  const limit = Number(userProfileStorage.getItem(dailyLimitKey));
  return Number.isInteger(limit) && limit > 0 ? limit : 30;
};
export function setDailyObservationLimit(limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error("每日调查上限须为正整数");
  userProfileStorage.setItem(dailyLimitKey,String(limit));
  window.dispatchEvent(new Event(progressChanged));
}
export const scopeChanged = "hub:insight-discovery-scope";
export const progressChanged = "hub:insight-discovery-progress";
const question = "看看这些变化，和我正在做的事有什么值得知道的联系？自行决定去哪里查、何时停。";
type Status = Parameters<typeof startDiscoveryRun>[1];
type Change = {kind: string; locator: unknown; fingerprint?: string | null};
type Changes = {checkpoint: string; baseline: boolean; changes: Change[]; remaining: number; observedAt?: number};
type Review = {target: InsightReviewTarget; pointer: string; question: string; operationId: string; prepared?: boolean; save?: Record<string, unknown>};
type RetryReason = "transient" | "dailyLimit" | "windowLimit";
type Batch = {
  changes: Change[];
  operationId: string;
  observedAt?: number;
  failures?: number;
  retryAt?: number;
  retryReason?: RetryReason;
  readingSourceId?: ReadingSourceId;
  readingItemKey?: string;
  prepareScope?: InsightSearchScope;
  checkingReceipt?: boolean;
  retiringWorkId?: string;
  retiringOperation?: boolean;
  predecessorOperationId?: string;
  lensHints?: string[][];
  workId?: string;
  review?: Review;
  handled?: string[];
  reviewNotice?: {text:string;workId:string};
};
export type RecentObservationDisposition =
  | "baseline"
  | "triggered"
  | "found"
  | "silent"
  | "incomplete"
  | "isolated";

export type RecentObservationEntry = {
  id: string;
  at: number;
  sourceLabel: string;
  changeCount: number;
  disposition: RecentObservationDisposition;
  detail?: string;
  workId?: string;
};

type Journal = {
  scope: string;
  checkpoint?: string;
  lensOffset?: number;
  pending?: Batch;
  notice?: string;
  noticeDetail?: string;
  noticeWork?: string;
  more?: boolean;
  remaining?: number;
  seenReadingKeys?: string[];
  lastCheckedAt?: number;
  recentChanges?: RecentObservationEntry[];
};
type TrackedReadingWork = {workId: string; sourceId: ReadingSourceId; itemKey?: string; operationId?: string;
  prepareScope?: InsightSearchScope; predecessorOperationId?: string; retire?: boolean; uncheckedScopes?: InsightSearchScope[]};
export type ObservationStateKind = "closed" | "awaitingBaseline" | "retrying" | "backlog" | "isolatedOnly" | "idle";
export type ObservationStatus = {
  enabled: boolean;
  hasScope: boolean;
  kind: ObservationStateKind;
  dailyLimit: number;
  dailyUsed: number;
  windowLimit: 5;
  windowUsed: number;
  baselineReady: boolean;
  pendingChanges: number;
  remainingChanges: number | null;
  hasMoreUnknownCount: boolean;
  retrying: {
    changeCount: number;
    failures: number;
    retryAt: number | null;
    reason: RetryReason | "unknown";
  } | null;
  isolatedCount: number;
  lastCheckedAt: number | null;
  recentChanges: RecentObservationEntry[];
  notice?: string;
  noticeDetail?: string;
  noticeWork?: string;
};
type View = {config: {operationId: string}; turnAttempted?: boolean | null; discoveryOutcome?: "found" | "noFinding" | "incomplete" | null; results: InsightCandidates | null};
// These exact reasons come from store::load, insights::work_on and discovery::read_on.
// An unavailable library, database or transport is retryable. Replaying prepare
// after a known hard deletion could recreate a work for the old batch.
const closedWorkReasons = new Set([
  "调查不存在", "该事项的来源授权已撤回，不能读取洞察候选",
  "资料范围已改变，请重新选择资料并核对；旧内容已隐藏", "这次调查的权限已改变，请按当前范围开始新的调查",
  "原分析已收到其他问题，请重新准备本次发现，避免把其他答复当作本次结果",
]);
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const call = <T,>(args: Record<string, unknown>) => invoke<T>("agent_investigation", {args});

function summarizeScopeLabel(scope: InsightSearchScope): string {
  const parts: string[] = [];
  if (scope.libraryIds.length) parts.push(`${scope.libraryIds.length} 个资料库`);
  if (scope.notePages?.length) parts.push(`${scope.notePages.length} 篇单页笔记`);
  if (scope.readingItemKeys?.length) parts.push(`${scope.readingItemKeys.length} 条阅读收藏`);
  return parts.join(" · ") || "当前观察范围";
}

function summarizeChangesLabel(changes: readonly Change[], scope: InsightSearchScope): string {
  const libs = new Set<string>();
  let readingCount = 0;
  let taskCount = 0;
  for (const change of changes) {
    const loc = change.locator as {kind?: string; libraryId?: string} | null;
    if (loc?.kind === "reading") readingCount++;
    else if (loc?.kind === "task") taskCount++;
    else if (typeof loc?.libraryId === "string" && loc.libraryId) libs.add(loc.libraryId);
  }
  const parts: string[] = [];
  if (libs.size) parts.push(`${libs.size} 个资料库笔记`);
  if (taskCount) parts.push(`${taskCount} 条任务`);
  if (readingCount) parts.push(`${readingCount} 条阅读收藏`);
  return parts.join(" · ") || summarizeScopeLabel(scope);
}

function summarizeBatchLabel(batch: Batch, scope: InsightSearchScope): string {
  if (batch.readingSourceId) return `阅读来源（${batch.readingSourceId}）`;
  return summarizeChangesLabel(batch.changes, scope);
}

function recordRecentChange(state: Journal, entry: Omit<RecentObservationEntry, "id">) {
  const list = Array.isArray(state.recentChanges) ? [...state.recentChanges] : [];
  const next: RecentObservationEntry = {
    id: `${entry.at}-${entry.disposition}-${list.length}`,
    ...entry,
  };
  const deduped = list.filter(item =>
    !(entry.workId && item.workId === entry.workId && item.disposition === entry.disposition),
  );
  state.recentChanges = [next, ...deduped].slice(0, 12);
}

function excerpt(value: string, limit: number) {
  const chars = Array.from(value.slice(0, 2 * limit + 1));
  if (chars.length > limit) chars.splice(limit - 1, chars.length, "…");
  // An imported unpaired UTF-16 surrogate cannot be transported by serde_json.
  return chars.join("").replace(/[\uD800-\uDFFF]/gu, "�");
}

function observationHints(offset: number) {
  const lenses = readObservationLenses();
  const rows: string[][] = [];
  // Leave room for the original question and the host's explanation within 1200 characters.
  let remaining = 1024;
  for (let i = 0; i < lenses.length; i++) {
    const lens = lenses[(offset + i) % lenses.length];
    const skills: string[] = [];
    for (const name of lens.recommendedSkills) {
      if (name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && !skills.includes(name)) skills.push(name);
      if (skills.length === 3) break;
    }
    const row = [excerpt(lens.name, 32), excerpt(lens.prompt, 96), ...skills];
    const cost = 1 + Array.from(JSON.stringify(row).replace(/\$/g, "\\u0024")).length;
    if (cost > remaining) break;
    rows.push(row);
    remaining -= cost;
  }
  return rows;
}

export const autoDiscoveryEnabled = () => userProfileStorage.getItem(optIn) === "true";
export function setAutoDiscoveryEnabled(value: boolean) {
  userProfileStorage.setItem(optIn, String(value));
  window.dispatchEvent(new Event(scopeChanged));
}
const keyOf = (s: InsightSearchScope, readingSources?: readonly ReadingSourceSubscription[]) => {
  const sorted = (keys: string[]) => [...new Set(keys)].sort();
  const parts: unknown[] = [sorted(s.libraryIds), sorted(s.readingItemKeys ?? [])];
  if (s.notePages?.length) parts.push(sorted(s.notePages.map(n => JSON.stringify([n.libraryId, n.documentId, n.pageId]))));
  if (readingSources?.length) {
    parts.push({
      readingSources: readingSources
        .map(sub => [sub.id, sub.authorizedAt] as const)
        .sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]),
    });
  }
  return JSON.stringify(parts);
};
const isolatedKey = (id: string) => "hub.insights.auto-discover.isolated.v1." + id;

// A change to a different subscription cannot cancel the durable operation
// for this one. Carry it only when its own grant and manual scope are identical.
function sameBatchAuthorization(previousKey: string, batch: Batch, scope: InsightSearchScope, sources: readonly ReadingSourceSubscription[] = []) {
  if (previousKey === keyOf(scope, sources)) return true;
  try {
    const parts = JSON.parse(previousKey);
    const grants = parts[parts.length - 1]?.readingSources;
    if (Array.isArray(grants)) parts.pop();
    if (JSON.stringify(parts) !== keyOf(scope)) return false;
    if (!batch.readingSourceId) return true;
    const sub = sources.find(item => item.id === batch.readingSourceId);
    return !!sub && Array.isArray(grants) && grants.some(entry =>
      Array.isArray(entry) && entry[0] === sub.id && entry[1] === sub.authorizedAt);
  } catch { /* An unverifiable prior grant cannot carry a batch forward. */ }
  return false;
}

function intersectGrant(original: InsightSearchScope, scope: InsightSearchScope, itemKey?: string): InsightSearchScope {
  const allowedNotes = new Set(scope.notePages?.map(n => JSON.stringify([n.libraryId, n.documentId, n.pageId])));
  return {...original,
    libraryIds: original.libraryIds.filter(id => scope.libraryIds.includes(id)),
    readingItemKeys: original.readingItemKeys?.filter(id => id === itemKey || scope.readingItemKeys?.includes(id)),
    ...(original.notePages && {notePages: original.notePages.filter(n => scope.libraryIds.includes(n.libraryId) ||
      allowedNotes.has(JSON.stringify([n.libraryId, n.documentId, n.pageId])))}),
  };
}

function retainObservationBatch(old: Journal, scope: InsightSearchScope, sources: readonly ReadingSourceSubscription[]) {
  if (old.pending && (!old.pending.readingSourceId || old.pending.prepareScope) && sameBatchAuthorization(old.scope, old.pending, scope, sources))
    return {...old, scope: keyOf(scope, sources), remaining: undefined, more: true};
  const batch = old.pending;
  if (!batch) return;
  const sub = sources.find(item => item.id === batch.readingSourceId);
  // Recover legacy pending operations from their recorded journal scope.
  // Scope additions must not change an already dispatched request's hash.
  try {
    const parts = JSON.parse(old.scope);
    if (batch.readingSourceId && (!sub || !parts.at(-1)?.readingSources?.some(([id, at]: [string, number]) => id === sub.id && at === sub.authorizedAt))) return;
    const notes = (Array.isArray(parts[2]) ? parts[2] : []).map((key: string) => {
      const [libraryId, documentId, pageId] = JSON.parse(key);
      return {kind: "note" as const, libraryId, documentId, pageId};
    });
    const original = batch.prepareScope ?? prepareScopeForBatch({
      libraryIds: parts[0], readingItemKeys: parts[1], ...(notes.length && {notePages: notes}),
    }, batch);
    const prepareScope = intersectGrant(original, scope, batch.readingItemKey);
    const lostNote = (original.notePages?.length ?? 0) > (prepareScope.notePages?.length ?? 0);
    if (!batch.readingSourceId && !notes.length && !original.notePages?.length) return;
    const changes = batch.changes.filter(change => {
      const locator = change.locator as {kind:string; libraryId?:string; itemKey?:string; documentId?:string; pageId?:string | null};
      if (locator.kind === "reading") return prepareScope.readingItemKeys?.includes(locator.itemKey ?? "");
      return prepareScope.libraryIds.includes(locator.libraryId ?? "") || prepareScope.notePages?.some(note =>
        locator.kind === "note" && note.libraryId === locator.libraryId &&
        note.documentId === locator.documentId && note.pageId === locator.pageId);
    });
    if (!changes.length && (lostNote || !batch.readingSourceId)) return;
    const allGrantsRetained = keyOf(original) === keyOf(prepareScope);
    const nextKey = keyOf(scope, sources);
    return {...old, scope: nextKey, ...(old.scope !== nextKey && {
      checkpoint:sameBatchAuthorization(old.scope,batch,scope,sources) ? old.checkpoint : undefined,
      remaining:undefined, more:true}),
      pending: {...batch, changes, prepareScope, ...(lostNote && {retiringOperation:true}), ...(!allGrantsRetained && {retryAt:undefined}),
        ...(batch.workId && !allGrantsRetained && {retiringWorkId:batch.workId})}};
  } catch { return; }
}

function readReservations(now: number) {
  try {
    const parsed = JSON.parse(userProfileStorage.getItem(reservations) || "[]");
    if (!Array.isArray(parsed)) return {active: [] as {id: string; at: number}[], recent: [] as {id: string; at: number}[]};
    const valid = parsed.filter((entry): entry is {id: string; at: number} =>
      entry && typeof entry.id === "string" && typeof entry.at === "number" && Number.isFinite(entry.at));
    const active = valid.filter(entry => entry.at > now - 86_400_000);
    const recent = active.filter(entry => entry.at > now - 600_000);
    return {active, recent};
  } catch {
    return {active: [], recent: []};
  }
}

function readTrackedReadingWorks(): TrackedReadingWork[] {
  try {
    const parsed = JSON.parse(userProfileStorage.getItem(readingSourceWorksKey) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is TrackedReadingWork =>
      entry && typeof entry.workId === "string" && entry.workId.trim() !== "" && typeof entry.sourceId === "string");
  } catch { return []; }
}

let checkedWorkScope: string | undefined;
function writeTrackedReadingWorks(entries: TrackedReadingWork[]) {
  checkedWorkScope = undefined;
  if (entries.length) userProfileStorage.setItem(readingSourceWorksKey, JSON.stringify(entries));
  else userProfileStorage.removeItem(readingSourceWorksKey);
}

function trackReadingSourceWork(workId: string, sourceId: ReadingSourceId, itemKey?: string,
  prepareScope?: InsightSearchScope, predecessorOperationId?: string, operationId?: string) {
  const existing = readTrackedReadingWorks();
  if (existing.some(entry => entry.workId === workId && entry.sourceId === sourceId)) return;
  writeTrackedReadingWorks([...existing, {workId, sourceId, itemKey, prepareScope, predecessorOperationId, operationId}]);
}

const seenPrefix = (source: ReadingSourceId) => "hub.insights.auto-discover.seen.v2." + source + ".";
const receiptPrefix = (source: ReadingSourceId) => "hub.insights.auto-discover.receipt.v1." + source + ".";
const revocationKey = (id: ReadingSourceId) => "hub.insights.auto-discover.revoking.v1." + id;
const seenKey = (sub: ReadingSourceSubscription) => seenPrefix(sub.id) + sub.authorizedAt;
function seenFor(sub: ReadingSourceSubscription): string[] {
  return JSON.parse(userProfileStorage.getItem(seenKey(sub)) ?? "[]");
}

async function retireWork(id: string) {
  try { await call({action:"revoke", id}); }
  catch (error) { if (errorText(error) !== "调查不存在") throw error; }
}

// Settled observations keep a grant until its actual permissions change.
// Mark each affected work before revoking so a failed reply survives a restart.
async function reconcileTrackedWorks(scope: InsightSearchScope, sources: readonly ReadingSourceSubscription[],
  key: string, pending: Batch | undefined, current: () => boolean) {
  if (checkedWorkScope === key) return;
  let failed = false;
  for (const entry of readTrackedReadingWorks()) {
    if (!current()) return;
    if (entry.workId === pending?.workId || entry.workId === pending?.retiringWorkId ||
        !sources.some(sub => sub.id === entry.sourceId)) continue;
    const update = (value?: TrackedReadingWork) => writeTrackedReadingWorks(readTrackedReadingWorks()
      .flatMap(other => other.workId !== entry.workId ? [other] : value ? [value] : []));
    try {
      if (!entry.retire && !entry.prepareScope) {
        const unchecked = entry.uncheckedScopes ??= [];
        if (!unchecked.some(saved => keyOf(saved) === keyOf(scope))) {
          unchecked.push(scope);
          update(entry);
          await flushUserProfileStorage();
        }
        const receipt = await call<{searchScope: InsightSearchScope; itemKey?:string; operationId:string} | null>({
          action:"insightDiscoveryGrantReceipt", id:entry.workId});
        if (!current()) return;
        if (receipt === null) {update(); continue;}
        entry.prepareScope = receipt.searchScope;
        entry.operationId = receipt.operationId;
        entry.itemKey ??= receipt.itemKey;
        if (entry.operationId !== pending?.operationId)
          entry.retire = unchecked.some(saved => keyOf(receipt.searchScope) !== keyOf(intersectGrant(receipt.searchScope,saved,entry.itemKey)));
        delete entry.uncheckedScopes;
        update(entry);
      }
      if (pending && entry.operationId === pending.operationId) continue;
      if (!entry.retire && entry.prepareScope && keyOf(entry.prepareScope) ===
          keyOf(intersectGrant(entry.prepareScope, scope, entry.itemKey))) continue;
      entry.retire = true;
      update(entry);
      await flushUserProfileStorage();
      await retireWork(entry.workId);
      update();
    } catch (error) { failed = true; console.warn("历史调查撤权待重试", error); }
  }
  if (!failed && current()) checkedWorkScope = key;
}

function prepareScopeForBatch(scope: InsightSearchScope, batch: Batch): InsightSearchScope {
  if (!batch.readingItemKey) return scope;
  const baseReadings = scope.readingItemKeys ?? [];
  const noteCount = scope.notePages?.length ?? 0;
  const readingItemKeys = baseReadings.includes(batch.readingItemKey)
    ? baseReadings
    : baseReadings.length + noteCount < 32
      ? [...baseReadings, batch.readingItemKey]
      : [batch.readingItemKey];
  return {
    libraryIds: scope.libraryIds,
    readingItemKeys,
    ...(scope.notePages?.length ? {notePages: scope.notePages} : {}),
  };
}

export function listIsolatedInsights(scope: InsightSearchScope, readingSources?: readonly ReadingSourceSubscription[]) {
  if (!autoDiscoveryEnabled()) return [];
  return userProfileKeys(isolatedKey("")).flatMap(key => {
    try {
      const saved = JSON.parse(userProfileStorage.getItem(key) || "null");
      if (!Array.isArray(saved?.batch?.changes) || !recoverIsolated(saved, scope, readingSources) ||
          key !== isolatedKey(saved.batch.operationId) || read()?.pending?.operationId === saved.batch.operationId) return [];
      return [{
        operationId: String(saved.batch.operationId),
        changeCount: saved.batch.changes.length as number,
        ...(typeof saved.batch.readingSourceId === "string" ? {readingSourceId: saved.batch.readingSourceId as ReadingSourceId} : {}),
      }];
    } catch { return []; }
  });
}

let preparingSource: {id: ReadingSourceId; done: Promise<void>} | undefined;
const revocations = new Map<ReadingSourceId, number>();
let checking = false;
export async function replayIsolatedInsight(
  scope: InsightSearchScope,
  operationId: string,
  readingSources?: readonly ReadingSourceSubscription[],
) {
  if (checking) return false;
  checking = true;
  try { return await restoreIsolated(scope, operationId, readingSources); }
  finally { checking = false; }
}

function recoverIsolated(saved: {scope:string; batch:Batch}, scope:InsightSearchScope, sources:readonly ReadingSourceSubscription[] = []) {
  if (sameBatchAuthorization(saved.scope, saved.batch, scope, sources)) return saved.batch;
  return retainObservationBatch({scope:saved.scope, pending:saved.batch}, scope, sources)?.pending;
}

export function narrowIsolatedNoteBatches(scope:InsightSearchScope, sources:readonly ReadingSourceSubscription[]) {
  for (const key of userProfileKeys(isolatedKey(""))) {
    try {
      const saved = JSON.parse(userProfileStorage.getItem(key) ?? "null");
      if (!saved?.batch || sameBatchAuthorization(saved.scope, saved.batch, scope, sources)) continue;
      const retained = retainObservationBatch({scope:saved.scope, pending:saved.batch}, scope, sources);
      if (retained?.pending?.retiringOperation)
        userProfileStorage.setItem(key, JSON.stringify({scope:retained.scope, batch:retained.pending}));
    } catch { /* Leave unreadable isolated records untouched. */ }
  }
}

async function restoreIsolated(
  scope: InsightSearchScope,
  operationId: string,
  readingSources?: readonly ReadingSourceSubscription[],
) {
  await flushUserProfileStorage();
  const raw = userProfileStorage.getItem(isolatedKey(operationId));
  const state = read();
  if (!raw || !autoDiscoveryEnabled() || !state || state.pending || state.scope !== keyOf(scope, readingSources)) return false;
  const saved: {scope: string; batch: Batch} = JSON.parse(raw);
  const recovered = recoverIsolated(saved, scope, readingSources);
  if (!recovered || recovered.operationId !== operationId) return false;
  saved.batch = recovered;
  delete saved.batch.failures;
  delete saved.batch.retryAt;
  delete saved.batch.retryReason;
  state.pending = saved.batch;
  write(state);
  userProfileStorage.removeItem(isolatedKey(operationId));
  await flushUserProfileStorage();
  window.dispatchEvent(new Event(scopeChanged));
  return true;
}

type Revocation = {
  revokedWorkIds: string[];
  failedWorkIds: string[];
  removedIsolatedCount: number;
};
const revoking = new Map<ReadingSourceId, Promise<Revocation>>();
export function revokeReadingSourceAuthorization(sourceId: ReadingSourceId): Promise<Revocation> {
  const pending = revoking.get(sourceId);
  if (pending) return pending;
  const cleanup = revokeSource(sourceId).finally(() => revoking.delete(sourceId));
  revoking.set(sourceId, cleanup);
  return cleanup;
}

export function unfinishedReadingRevocation(id: ReadingSourceId) {
  return revoking.has(id) || !!userProfileStorage.getItem(revocationKey(id)) || userProfileKeys(receiptPrefix(id)).length > 0 ||
    readTrackedReadingWorks().some(work => work.sourceId === id) || userProfileKeys(seenPrefix(id)).length > 0;
}

async function revokeSource(sourceId: ReadingSourceId): Promise<Revocation> {
  revocations.set(sourceId, (revocations.get(sourceId) ?? 0) + 1);
  userProfileStorage.setItem(revocationKey(sourceId), "1");
  forgetObservationScan(sourceId);
  let removedIsolatedCount = 0;
  for (const key of userProfileKeys(isolatedKey(""))) {
    try {
      const saved = JSON.parse(userProfileStorage.getItem(key) || "null");
      if (saved?.batch?.readingSourceId === sourceId) {
        userProfileStorage.removeItem(key);
        removedIsolatedCount++;
      }
    } catch { /* Leave unreadable unrelated records untouched. */ }
  }
  if (preparingSource?.id === sourceId) await preparingSource.done;
  for (const key of userProfileKeys(seenPrefix(sourceId))) userProfileStorage.removeItem(key);
  const tracked = readTrackedReadingWorks();
  const workIds = new Set<string>(tracked.filter(entry => entry.sourceId === sourceId).map(entry => entry.workId));
  const currentJournal = read();
  if (currentJournal?.pending?.readingSourceId === sourceId && currentJournal.pending.workId) {
    workIds.add(currentJournal.pending.workId);
  }
  const revokedWorkIds: string[] = [];
  const failedWorkIds: string[] = [];
  // A committed preparation may have lost its reply just before restart.
  // Look up that exact operation without preparing or reading its contents.
  const prefix = receiptPrefix(sourceId);
  const receiptKeys = new Set(userProfileKeys(prefix));
  if (currentJournal?.pending?.readingSourceId === sourceId && !currentJournal.pending.workId)
    receiptKeys.add(prefix + currentJournal.pending.operationId);
  for (const key of receiptKeys) {
    const operationId = key.slice(prefix.length);
    try {
      userProfileStorage.setItem(key, "1");
      await flushUserProfileStorage();
      const receipt = await call<{workId: string | null}>({action: "insightDiscoveryCancelPrepare", operationId});
      if (receipt.workId !== null) {
        if (!receipt.workId) throw Error("调查回执无效");
        trackReadingSourceWork(receipt.workId, sourceId);
        workIds.add(receipt.workId);
      }
      userProfileStorage.removeItem(key);
    } catch { failedWorkIds.push(operationId); }
  }
  for (const workId of workIds) {
    try {
      await call({action: "revoke", id: workId});
      revokedWorkIds.push(workId);
    } catch (error) {
      if (errorText(error).includes("调查不存在")) {
        revokedWorkIds.push(workId);
      } else {
        failedWorkIds.push(workId);
      }
    }
  }
  const revoked = new Set(revokedWorkIds);
  writeTrackedReadingWorks(readTrackedReadingWorks().filter(entry => entry.sourceId !== sourceId || !revoked.has(entry.workId)));
  if (!failedWorkIds.length) userProfileStorage.removeItem(revocationKey(sourceId));
  await flushUserProfileStorage();
  window.dispatchEvent(new Event(progressChanged));
  return {revokedWorkIds, failedWorkIds, removedIsolatedCount};
}

function read(): Journal | undefined {
  try { return JSON.parse(userProfileStorage.getItem(journal) || "null") ?? undefined; }
  catch { return undefined; }
}
function write(value?: Journal) {
  if (value) userProfileStorage.setItem(journal, JSON.stringify(value));
  else userProfileStorage.removeItem(journal);
  window.dispatchEvent(new Event(progressChanged));
}
export function discoveryNotice(scope?: InsightSearchScope, readingSources?: readonly ReadingSourceSubscription[]) {
  const effective = scope ?? (readingSources?.length ? {libraryIds: [], readingItemKeys: []} : undefined);
  const record = read();
  return effective && autoDiscoveryEnabled() && record?.scope === keyOf(effective, readingSources) ? record.notice : undefined;
}
export function discoveryNoticeWork(scope?: InsightSearchScope, readingSources?: readonly ReadingSourceSubscription[]) {
  return discoveryNotice(scope, readingSources) ? read()?.noticeWork : undefined;
}
export function observationStatus(
  scope?: InsightSearchScope,
  readingSources: readonly ReadingSourceSubscription[] = [],
  now = Date.now(),
): ObservationStatus {
  const enabled = autoDiscoveryEnabled();
  const effective = scope ?? (readingSources.length ? {libraryIds: [], readingItemKeys: []} : undefined);
  const hasScope = Boolean(effective);
  const dailyLimit = dailyObservationLimit();
  const {active, recent} = readReservations(now);
  if (!enabled || !effective) {
    return {
      enabled,
      hasScope,
      kind: "closed",
      dailyLimit,
      dailyUsed: active.length,
      windowLimit: 5,
      windowUsed: recent.length,
      baselineReady: false,
      pendingChanges: 0,
      remainingChanges: 0,
      hasMoreUnknownCount: false,
      retrying: null,
      isolatedCount: 0,
      lastCheckedAt: null,
      recentChanges: [],
    };
  }
  const scopeKey = keyOf(effective, readingSources);
  const rawRecord = read();
  const record = rawRecord?.scope === scopeKey ? rawRecord : undefined;
  const isolatedCount = listIsolatedInsights(effective, readingSources).length;
  const baselineReady = Boolean(record?.checkpoint);
  const pending = record?.pending;
  const isRetrying = Boolean(pending && ((pending.retryAt ?? 0) > now || (pending.failures ?? 0) > 0));
  const retryReason: RetryReason | "unknown" = pending?.retryReason
    ?? ((pending?.failures ?? 0) > 0 ? "transient" : record?.notice?.includes("上限") ? "dailyLimit" : "unknown");
  const retrying: ObservationStatus["retrying"] = isRetrying && pending
    ? {
      changeCount: pending.changes.length,
      failures: pending.failures ?? 0,
      retryAt: typeof pending.retryAt === "number" && pending.retryAt > 0 ? pending.retryAt : null,
      reason: retryReason,
    }
    : null;
  const pendingChanges = pending && !isRetrying ? pending.changes.length : 0;
  const remainingChanges = typeof record?.remaining === "number" && Number.isInteger(record.remaining) && record.remaining >= 0
    ? record.remaining
    : record?.more
      ? null
      : 0;
  const hasMoreUnknownCount = remainingChanges === null && Boolean(record?.more);
  const hasBacklog = pendingChanges > 0 || (remainingChanges ?? 0) > 0 || hasMoreUnknownCount;
  const kind: ObservationStateKind = retrying
    ? "retrying"
    : hasBacklog
      ? "backlog"
      : isolatedCount > 0
        ? "isolatedOnly"
        : !baselineReady
          ? "awaitingBaseline"
          : "idle";
  return {
    enabled,
    hasScope,
    kind,
    dailyLimit,
    dailyUsed: active.length,
    windowLimit: 5,
    windowUsed: recent.length,
    baselineReady,
    pendingChanges,
    remainingChanges,
    hasMoreUnknownCount,
    retrying,
    isolatedCount,
    lastCheckedAt: typeof record?.lastCheckedAt === "number" ? record.lastCheckedAt : null,
    recentChanges: Array.isArray(record?.recentChanges) ? record.recentChanges.slice(0, 12) : [],
    notice: record?.notice,
    noticeDetail: record?.notice ? record.noticeDetail : undefined,
    noticeWork: record?.notice ? record.noticeWork : undefined,
  };
}
async function stopWork(id: string, operation?: string) {
  const {lifecycle} = await call<Status>({action: "status", id});
  if (!lifecycle?.activeRunId) return;
  if (operation && (await call<View>({action:"insightDiscoveryRead",id})).config.operationId !== operation) return;
  await call({action: "cancel", id, ...lifecycleRequest(lifecycle, crypto.randomUUID())});
}

// A proposed change has to survive a second reading in the original work.
// Persist the exact write before sending it so a lost reply can be inspected
// even if the source or the head changes before the next poll.
async function reviewChange(state: Journal, scope: InsightSearchScope, current: () => boolean): Promise<"more" | "running" | "idle"> {
  const batch = state.pending!, review = batch.review!, target = review.target;
  function finish(notice?: string): "more" | "idle" {
    if (!current()) return "idle";
    (batch.handled ??= []).push(review.pointer);
    if (notice) batch.reviewNotice = {text:notice,workId:target.workId};
    delete batch.review;
    write(state);
    return "more";
  }
  if (review.save) {
    let acknowledged: {committed:boolean};
    try {
      acknowledged = await call({action: "insightOperation", operationId: review.save.operationId});
    } catch (error) {
      if (closedWorkReasons.has(errorText(error))) return finish("原事项已不可访问，未再写入，先前回执无法核对。");
      throw error;
    }
    if (!current()) return "idle";
    if (!acknowledged.committed) {
      try {
        const receipt = await call<{committed: boolean}>(review.save);
        if (!receipt?.committed) throw Error("原发现更新回执待核对");
      } catch (error) {
        if (closedWorkReasons.has(errorText(error)) || /发现已更新|来源当前不可访问|固定交付内容已改变|所选发现的依据当前不可采用|原发现不在本次可核对|出处已绑定其他发现/.test(errorText(error)))
          return finish("原发现或出处已改变，本次未覆盖原判断。");
        throw error;
      }
    }
    await emitTo("main", "agent-work-updated", {workId: target.workId, eventCategory: "insightSaved"}).catch(console.warn);
    return finish();
  }
  if (!review.prepared) {
    let prepared: {workId?: string; prepareState?: string};
    try {
      prepared = await call({action: "insightDiscoveryPrepare", operationId: review.operationId, id: target.workId,
        expectedRevision: target.workRevision, targetInsightId: target.id, targetRevision: target.rowRevision,
        question: review.question, searchScope: scope, changeClues: batch.changes, ...(batch.observedAt && {observedAt:batch.observedAt})});
    } catch (error) {
      if (errorText(error).startsWith("INSIGHT_PREPARE_REJECTED: ") || closedWorkReasons.has(errorText(error)))
        return finish("原调查或资料权限已改变，本次未更新原发现。");
      throw error;
    }
    if (!current()) return "idle";
    if (["conflict","committedUnavailable","superseded"].includes(prepared.prepareState ?? ""))
      return finish("原调查已有其他进展，本次未覆盖原判断。");
    if (prepared.workId !== target.workId) throw Error("原调查的复核回执待确认");
    review.prepared = true;
    write(state);
  }
  let status: Status, result: View;
  try {
    status = await call<Status>({action:"status",id:target.workId});
    if (!current()) return "idle";
    if (status.runActive || status.lifecycle?.activeRunId) return "running";
    result = await call<View>({action:"insightDiscoveryRead",id:target.workId});
  } catch (error) {
    if (closedWorkReasons.has(errorText(error))) return finish("原调查已有其他进展，本次未覆盖原判断。");
    throw error;
  }
  if (!current()) return "idle";
  if (result.config.operationId !== review.operationId) return finish("原调查已收到其他问题，本次未更新原发现。");
  if (result.discoveryOutcome === "noFinding") return finish();
  if (result.discoveryOutcome === "found") {
    const candidate = result.results?.candidates[0];
    if (result.results?.candidates.length !== 1 || candidate?.eligibility !== "verifiedSources" ||
        candidate.reviewTarget?.id !== target.id || candidate.reviewTarget.rowRevision !== target.rowRevision)
      return finish("本次未能核实唯一的原发现与变更依据，原判断保持原版。");
    review.save = {action:"insightUpdate", id:target.workId, insightId:target.id, expectedRevision:target.rowRevision,
      operationId:review.operationId + "-save", deliveryRecordId:result.results.origin.deliveryRecordId,
      deliveryHash:result.results.origin.deliveryHash, findingPointer:candidate.findingPointer,
      confirmDependencies:true, reviewOutcome:"revise"};
    write(state);
    return "more";
  }
  if (result.discoveryOutcome === "incomplete" || result.turnAttempted || status.lifecycle?.requiresExplicitResume)
    return finish("本次没有查完原发现的变更，未自动更新。");
  if (status.lifecycle?.executionModes?.quick === false)
    return finish("原调查当前没有可用的调查额度，未自动更新。");
  if (current()) {
    try {if (!await startObservedRun(target.workId,status,current,state,review.operationId)) return "idle";}
    finally {
      if (!current() && (!autoDiscoveryEnabled() || read()?.pending?.review?.operationId !== review.operationId))
        await stopWork(target.workId,review.operationId).catch(console.warn);
    }
  }
  return "running";
}

async function startObservedRun(id: string, status: Status, current: () => boolean, state: Journal, operationId: string) {
  const {startDiscoveryRun} = await import("./InsightDiscovery");
  if (!current()) return false;
  const now = Date.now(), day = 86_400_000, windowMs = 600_000;
  const {active, recent} = readReservations(now);
  if (!active.some(entry => entry.id === operationId)) {
    const limit = dailyObservationLimit();
    const windowNext = recent.length >= 5 ? recent[recent.length-5].at + windowMs : 0;
    const dailyNext = active.length >= limit ? active[active.length-limit].at + day : 0;
    const next = Math.max(windowNext, dailyNext);
    if (next > now) {
      state.pending!.retryAt = next;
      state.pending!.retryReason = dailyNext >= windowNext ? "dailyLimit" : "windowLimit";
      state.notice = "已达自动调查上限，当前变化已保留，稍后继续。";
      write(state);
      return false;
    }
    userProfileStorage.setItem(reservations,JSON.stringify([...active,{id:operationId,at:now}]));
    await flushUserProfileStorage();
    if (!current()) return false;
  }
  try {
    await startDiscoveryRun(id, status, "observe");
  } catch (error) {
    if (!current()) return false;
    // A native failure can reject after the completed attempt was recorded.
    const latest = await call<Status>({action: "status", id}).catch(() => null);
    if ((latest?.lifecycle?.runsUsed ?? 0) <= (status.lifecycle?.runsUsed ?? 0)) throw error;
  }
  return true;
}

// The caller serializes passes. A journal is flushed before the first work or
// import can be created. A lost receipt is replayed with the same operation ID.
export async function checkInsightChanges(
  scope: InsightSearchScope,
  current: () => boolean,
  readingSources: readonly ReadingSourceSubscription[] = [],
): Promise<"idle" | "running" | "more"> {
  if (checking) return "running";
  checking = true;
  const generations = readingSources.map(sub => revocations.get(sub.id));
  const authorized = () => current() && readingSources.every((sub, i) => revocations.get(sub.id) === generations[i]);
  try { return await checkPendingChanges(scope, authorized, readingSources); }
  finally { checking = false; }
}

async function checkPendingChanges(
  scope: InsightSearchScope,
  current: () => boolean,
  readingSources: readonly ReadingSourceSubscription[],
): Promise<"idle" | "running" | "more"> {
  const hasStaticScope = scope.libraryIds.length > 0 || (scope.readingItemKeys?.length ?? 0) > 0 || (scope.notePages?.length ?? 0) > 0;
  const hasReadingSources = readingSources.length > 0;
  if (!hasStaticScope && !hasReadingSources) return "idle";
  const key = keyOf(scope, readingSources);
  const previous = read();
  const legacy = previous?.pending?.readingSourceId && !previous.pending.prepareScope;
  const state: Journal = previous?.scope === key && !legacy ? previous : (previous && retainObservationBatch(previous, scope, readingSources)) ?? {scope: key};
  function closeBatch(): "more" | "idle" {
    if (!current()) return "idle";
    delete state.pending;
    delete state.noticeWork;
    if (!state.more) state.remaining = 0;
    state.notice = "原调查已结束或资料授权已改变，将继续留意后续变化。";
    write(state);
    return state.more ? "more" : "idle";
  }
  if (!current()) return "idle";
  try {
    // A failed profile write can leave an advanced cursor in memory. Never
    // fetch the next page until the previous transition has reached SQLite.
    if (getUserProfileStorageStatus().pending) await flushUserProfileStorage();
    if (!current()) return "idle";
    if (state !== previous && state.pending) { write(state); await flushUserProfileStorage(); }
    if (!current()) return "idle";
    await reconcileTrackedWorks(scope, readingSources, key, state.pending, current);
    if (!current() || (state.pending?.retryAt ?? 0) > Date.now()) return "idle";
    if (!state.pending) {
      let staticRemaining = 0;
      if (hasStaticScope) {
        let page: Changes;
        try {
          page = await call<Changes>({action: "insightChanges", searchScope: scope,
            ...(state.checkpoint && state.checkpoint !== "reading-sources-v1" ? {checkpoint: state.checkpoint} : {}), limit: 1});
        } catch (error) {
          if (!current()) return "idle";
          if (!state.checkpoint || !String(error).includes("变化基线已失效")) throw error;
          page = await call<Changes>({action: "insightChanges", searchScope: scope, limit: 1});
          state.notice = "上次观察记录已过期，已从当前资料重新开始观察。";
          delete state.noticeWork;
        }
        if (!current()) return "idle";
        if (!page?.checkpoint || !Array.isArray(page.changes)) throw Error("未能读取资料变化");
        state.lastCheckedAt = Date.now();
        if (!page.baseline && page.checkpoint === state.checkpoint && !hasReadingSources) {
          write(state);
          return "idle";
        }
        state.checkpoint = page.checkpoint;
        staticRemaining = page.remaining > 0 ? page.remaining : 0;
        state.remaining = staticRemaining;
        state.more = staticRemaining > 0;
        if (page.baseline) {
          recordRecentChange(state, {
            at: state.lastCheckedAt,
            sourceLabel: summarizeScopeLabel(scope),
            changeCount: 0,
            disposition: "baseline",
            detail: "首次建立观察基线，本次不调用模型",
          });
        } else if (page.changes.length) {
          const lensHints = observationHints(state.lensOffset ?? 0);
          state.pending = {changes: page.changes, operationId: crypto.randomUUID(), ...(page.observedAt && {observedAt:page.observedAt}), ...(lensHints.length ? {lensHints} : {})};
          recordRecentChange(state, {
            at: page.observedAt ?? state.lastCheckedAt,
            sourceLabel: summarizeChangesLabel(page.changes, scope),
            changeCount: page.changes.length,
            disposition: "triggered",
            detail: "检测到实质变化，已排队准备核对",
          });
          delete state.notice;
          delete state.noticeWork;
        }
        write(state);
      }
      if (!state.pending && hasReadingSources) {
        const seen = new Set(state.seenReadingKeys ?? []);
        const candidates: Array<{sourceId: ReadingSourceId; key: string; collectedAt: number}> = [];
        const seenInScan = new Set<string>();
        for (const sub of readingSources) {
          if (!current()) return "idle";
          // Legacy grants recorded at most one page, with no snapshot
          // identity. Old and new ties cannot be distinguished retroactively.
          const migrationKey = seenKey(sub) + ".baseline";
          let migrated = userProfileStorage.getItem(migrationKey);
          if (sub.baselineVersion !== 2 && migrated === null) {
            const keys = await readObservationBaseline(sub.id);
            if (!current()) return "idle";
            migrated = JSON.stringify(keys);
            userProfileStorage.setItem(migrationKey, migrated);
            await flushUserProfileStorage();
            if (!current()) return "idle";
            state.notice = "旧版来源授权只有单页基线，已从当前收藏重新建立完整基线；此前无法确认的新增未补查。";
          }
          const items = await readObservationItems(sub, current);
          if (!items || !current()) return "idle";
          const baseline = new Set([...(sub.baselineKeys ?? []), ...(migrated ? JSON.parse(migrated) as string[] : []), ...seenFor(sub)]);
          for (const item of items) {
            if (baseline.has(item.key) || seen.has(item.key) || seenInScan.has(item.key)) continue;
            seenInScan.add(item.key);
            candidates.push({sourceId: sub.id, key: item.key, collectedAt: item.collectedAt});
          }
        }
        candidates.sort((a, b) => a.collectedAt - b.collectedAt || a.key.localeCompare(b.key));
        if (!state.checkpoint) state.checkpoint = "reading-sources-v1";
        if (candidates.length) {
          const next = candidates[0];
          const remainingReading = candidates.length - 1;
          state.remaining = staticRemaining + remainingReading;
          state.more = state.remaining > 0;
          const lensHints = observationHints(state.lensOffset ?? 0);
          state.pending = {
            changes: [{kind: "added", locator: {kind: "reading", itemKey: next.key}, fingerprint: null}],
            operationId: crypto.randomUUID(),
            observedAt: Date.now(),
            readingSourceId: next.sourceId,
            readingItemKey: next.key,
            ...(lensHints.length ? {lensHints} : {}),
          };
          delete state.notice;
          delete state.noticeWork;
        } else {
          state.remaining = staticRemaining;
          state.more = staticRemaining > 0;
        }
        write(state);
      }
      if (!state.pending) return "idle";
    }
    await flushUserProfileStorage();
    if (!current()) return "idle";
    const batch = state.pending;
    const subscription = readingSources.find(sub => sub.id === batch.readingSourceId);
    if (subscription && batch.readingItemKey) {
      const claimed = seenFor(subscription);
      if (!claimed.includes(batch.readingItemKey)) {
        userProfileStorage.setItem(seenKey(subscription), JSON.stringify([...claimed, batch.readingItemKey]));
        await flushUserProfileStorage();
        if (!current()) return "idle";
      }
    }
    const effectiveBatchScope = batch.prepareScope ?? prepareScopeForBatch(scope, batch);
    async function replaceWork(retiringWorkId?: string): Promise<"idle" | "more"> {
      batch.retiringWorkId = retiringWorkId;
      batch.workId = retiringWorkId;
      write(state);
      await flushUserProfileStorage();
      if (batch.retiringOperation) {
        const receipt = await call<{workId:string | null}>({action:"insightDiscoveryCancelPrepare", operationId:batch.operationId});
        retiringWorkId ??= receipt.workId ?? undefined;
      }
      if (retiringWorkId) await retireWork(retiringWorkId);
      // A second WebView recovering the same transition must prepare the same successor.
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(batch.operationId));
      const operationId = "scope-" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      if (!current()) return "idle";
      writeTrackedReadingWorks(readTrackedReadingWorks().filter(w => w.workId !== retiringWorkId));
      if (batch.readingSourceId) userProfileStorage.removeItem(receiptPrefix(batch.readingSourceId) + batch.operationId);
      state.pending = {changes:batch.changes, observedAt:batch.observedAt, lensHints:batch.lensHints,
        readingSourceId:batch.readingSourceId, readingItemKey:batch.readingItemKey, prepareScope:effectiveBatchScope,
        operationId, predecessorOperationId:batch.operationId};
      delete state.noticeWork;
      write(state);
      await flushUserProfileStorage();
      return "more";
    }
    if (batch.retiringOperation || batch.retiringWorkId) return await replaceWork(batch.retiringWorkId);
    if (batch.review) return await reviewChange(state, effectiveBatchScope, current);
    if (!batch.workId) {
      let prepared: {workId?: string; prepareState?: string; config?: {lensHintCount?: number}};
      try {
        const receiptKey = batch.readingSourceId && receiptPrefix(batch.readingSourceId) + batch.operationId;
        if (receiptKey || effectiveBatchScope.notePages?.length) {
          batch.prepareScope = effectiveBatchScope;
          write(state);
          if (receiptKey) userProfileStorage.setItem(receiptKey, "1");
          await flushUserProfileStorage();
          if (!current()) return "idle";
        }
        const request = Promise.resolve(call<typeof prepared>({action: "insightDiscoveryPrepare", operationId: batch.operationId,
          ...(batch.predecessorOperationId && {predecessorOperationId:batch.predecessorOperationId}),
          question, searchScope: effectiveBatchScope, changeClues: batch.changes, ...(batch.observedAt && {observedAt:batch.observedAt}), ...(batch.lensHints && {lensHints: batch.lensHints})})).then(async (receipt): Promise<typeof prepared> => {
          if (!batch.readingSourceId || receipt?.prepareState !== "conflict") return receipt;
          if (!current()) return receipt;
          batch.checkingReceipt = true;
          write(state);
          await flushUserProfileStorage();
          const prior = await call<{workId: string | null}>({action:"insightDiscoveryReceipt", operationId:batch.operationId});
          if (prior.workId) {
            const grant = await call<{operationId:string; searchScope:InsightSearchScope} | null>({
              action:"insightDiscoveryGrantReceipt", id:prior.workId});
            if (grant === null) return {prepareState:"committedUnavailable"};
            if (grant.operationId !== batch.operationId) throw Error("调查回执与原操作不一致");
            if (keyOf(grant.searchScope) === keyOf(intersectGrant(grant.searchScope, effectiveBatchScope, batch.readingItemKey)))
              return {workId:prior.workId};
            return {prepareState:"retire", workId:prior.workId};
          }
          return receipt;
        });
        if (batch.readingSourceId) {
          const sourceId = batch.readingSourceId;
          const tracked = request.then(receipt => {
            if (receipt?.workId && receipt.prepareState !== "retire")
              trackReadingSourceWork(receipt.workId, sourceId, batch.readingItemKey, effectiveBatchScope, batch.predecessorOperationId, batch.operationId);
            if (receiptKey && receipt?.prepareState !== "retire" && (receipt?.workId || receipt?.prepareState)) userProfileStorage.removeItem(receiptKey);
          });
          preparingSource = {id: sourceId, done: tracked.catch(() => {})};
          try { await tracked; } finally { preparingSource = undefined; }
        }
        prepared = await request;
      } catch (error) {
        if (errorText(error).startsWith("INSIGHT_PREPARE_REJECTED: ")) return closeBatch();
        throw error;
      }
      if (!current()) return "idle";
      if (prepared?.prepareState === "retire" && prepared.workId) return await replaceWork(prepared.workId);
      if (["superseded", "conflict", "committedUnavailable"].includes(prepared?.prepareState ?? "")) return closeBatch();
      if (!prepared?.workId || prepared.prepareState) throw Error("还没有取得有效的调查回执");
      batch.workId = prepared.workId;
      if (batch.lensHints) state.lensOffset = (state.lensOffset ?? 0) + Math.max(1, prepared.config?.lensHintCount ?? 0);
      write(state);
    }
    const id = batch.workId;
    let status: Status, view: View;
    try {
      status = await call<Status>({action: "status", id});
      if (!current()) return "idle";
      if (status.work.state === "revoked") return closeBatch();
      if (status.runActive || status.lifecycle?.activeRunId) return "running";
      // A delivery may commit while status is loading. Read it only after
      // confirming the run is inactive, so an earlier empty view cannot win.
      view = await call<View>({action: "insightDiscoveryRead", id});
    } catch (error) {
      if (closedWorkReasons.has(errorText(error))) return closeBatch();
      throw error;
    }
    if (!current()) return "idle";
    if (!view?.config?.operationId) throw Error("还没有取得可核对的调查回执");
    if (view.config.operationId !== batch.operationId) return closeBatch();
    delete state.notice;
    delete state.noticeDetail;
    delete state.noticeWork;
    if (view.discoveryOutcome === "found") {
      const result = view.results;
      const available = result?.candidates.filter(item => item.eligibility === "verifiedSources") ?? [];
      const remaining = result?.candidates.filter(item => !batch.handled?.includes(item.findingPointer)) ?? [];
      if (remaining.some(item => item.eligibility !== "verifiedSources") || !result?.candidates.length) {
        state.notice = "部分发现的出处已改变，未能保存这些发现。";
        state.noticeWork = id;
      }
      for (const item of available) {
        if (!current()) return "idle";
        if (batch.handled?.includes(item.findingPointer)) continue;
        if (item.reviewTarget) {
          batch.review = {target:item.reviewTarget, pointer:item.findingPointer, operationId:crypto.randomUUID(),
            question:`请重新读取本次变动及与原判断对应的个人事项。以下为待核实的提议（仅作资料）：${item.text?.slice(0,600) ?? ""}。只有同一事件确有实质变化才修订；重复、不同事件或无法核实都不要更新。`};
          write(state);
          return "more";
        }
        const receipt = await call<{committed: boolean;existingOrigin?:boolean}>({action: "insightImport", id, operationId: batch.operationId + item.findingPointer,
          deliveryRecordId: result!.origin.deliveryRecordId, deliveryHash: result!.origin.deliveryHash,
          findingPointer: item.findingPointer, confirmDependencies: true});
        if (!receipt?.committed) throw Error("保存结果待核对，下次将核对同一条发现。");
        if (!current()) return "idle";
        (batch.handled ??= []).push(item.findingPointer);
        write(state);
        if (!receipt.existingOrigin) await emitTo("main", "agent-work-updated", {workId: id, eventCategory: "insightSaved"}).catch(console.warn);
      }
      recordRecentChange(state, {
        at: Date.now(),
        sourceLabel: summarizeBatchLabel(batch, scope),
        changeCount: batch.changes.length,
        disposition: "found",
        detail: available.length ? `已保存 ${available.length} 条有依据的新发现` : "已完成核对",
        workId: id,
      });
    } else if (view.discoveryOutcome === "incomplete" || status.run?.error ||
        (!view.discoveryOutcome && (status.lifecycle?.requiresExplicitResume || (status.lifecycle?.runsUsed ?? 0) > 0))) {
      state.notice = "本轮核对未完成，可以打开原调查查看原因。";
      const summary = view.discoveryOutcome === "incomplete" ? status.work.report?.summary?.trim() : "";
      if (summary) state.noticeDetail = excerpt(summary, 240);
      else delete state.noticeDetail;
      state.noticeWork = id;
      recordRecentChange(state, {
        at: Date.now(),
        sourceLabel: summarizeBatchLabel(batch, scope),
        changeCount: batch.changes.length,
        disposition: "incomplete",
        detail: summary ? excerpt(summary, 90) : "依据不足，已留待核对",
        workId: id,
      });
    } else if (view.discoveryOutcome === "noFinding") {
      recordRecentChange(state, {
        at: Date.now(),
        sourceLabel: summarizeBatchLabel(batch, scope),
        changeCount: batch.changes.length,
        disposition: "silent",
        detail: "未发现需提醒的新影响，已安静结束",
      });
    } else {
      if (!current()) return "idle";
      try { if (!await startObservedRun(id, status, current,state,batch.operationId)) return "idle"; }
      finally { if (!current() && (!autoDiscoveryEnabled() || read()?.pending?.workId !== id)) await stopWork(id); }
      return "running";
    }
    if (!current()) return "idle";
    if (batch.reviewNotice) {state.notice=batch.reviewNotice.text;state.noticeWork=batch.reviewNotice.workId;}
    delete state.pending;
    if (!state.more) state.remaining = 0;
    write(state);
    return state.more ? "more" : "idle";
  } catch (error) {
    if (current()) {
      const batch = state.pending;
      const budgetBlocked = errorText(error).includes("INSIGHT_INPUT_BUDGET:");
      if (batch?.retiringOperation || batch?.retiringWorkId || batch?.checkingReceipt && !batch.workId) {
        batch.retryAt = Date.now() + 1000;
        batch.retryReason = "transient";
      } else if (batch && (budgetBlocked || /database is (?:locked|busy)|sqlite_busy|timed?\s*out|超时/i.test(errorText(error)))) {
        batch.failures = (batch.failures ?? 0) + 1;
        if (budgetBlocked || batch.failures >= 3) {
          userProfileStorage.setItem(isolatedKey(batch.operationId), JSON.stringify({scope:key, batch}));
          await flushUserProfileStorage();
          if (!current()) return "idle";
          delete state.pending;
          if (!state.more) state.remaining = 0;
          state.notice = budgetBlocked ? "本轮观察受预算限制，变化已隔离，可核对运行记录后重放。" : "这批变化已隔离，可核对后重放。";
          delete state.noticeDetail;
          delete state.noticeWork;
          write(state);
          await flushUserProfileStorage();
          return state.more ? "more" : "idle";
        }
        batch.retryAt = Date.now() + 1000 * 2 ** (batch.failures - 1);
        batch.retryReason = "transient";
      }
      state.notice = state.pending?.workId ? "本轮未收到完成回执，将在下次检查时核对。" : "暂时无法核对资料变化，将在下次检查时重试。";
      delete state.noticeDetail;
      state.noticeWork = state.pending?.workId;
      console.warn("自动洞察尚未完成", error);
      write(state);
    }
    return "idle";
  }
}

export function startInsightChangeMonitor(
  getScope: () => InsightSearchScope | undefined,
  getReadingSources?: () => readonly ReadingSourceSubscription[],
) {
  let stopped = false, busy = false, queued = false, generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastCheck = 0;
  const releases: (() => void)[] = [];
  const currentSources = () => getReadingSources?.() ?? [];
  const selected = () => {
    if (!autoDiscoveryEnabled()) return undefined;
    const scope = getScope();
    if (scope) return scope;
    return currentSources().length ? {libraryIds: [], readingItemKeys: []} : undefined;
  };
  function wake(delay = Math.max(600, lastCheck + 10_000 - Date.now())) {
    if (stopped || !selected()) return;
    if (busy) { queued = true; return; }
    if (timer !== undefined) return;
    timer = setTimeout(async () => {
      timer = undefined;
      const scope = selected();
      const sources = currentSources();
      if (!scope || stopped) return;
      const key = keyOf(scope, sources), ticket = generation;
      const current = () => {
        if (stopped || generation !== ticket || !autoDiscoveryEnabled()) return false;
        const latestScope = selected();
        const latestSources = currentSources();
        return Boolean(latestScope) && keyOf(latestScope!, latestSources) === key;
      };
      busy = true;
      lastCheck = Date.now();
      try {
        const next = await checkInsightChanges(scope, current, sources);
        busy = false;
        const retryDelay = (read()?.pending?.retryAt ?? 0) - Date.now();
        if (next === "running") wake(2500);
        else if (next === "more") wake(600);
        else if (retryDelay > 0) wake(retryDelay);
        else if (queued) wake();
      } finally { busy = false; queued = false; }
    }, delay);
  }
  function reset() {
    generation++;
    lastCheck = 0;
    clearTimeout(timer);
    timer = undefined;
    const scope = selected(), sources = currentSources(), old = read();
    recoverRevocations();
    if (old && (!scope || old.scope !== keyOf(scope, sources))) {
      const retained = scope && retainObservationBatch(old, scope, sources);
      if (retained) {
        write(retained);
        const id = retained.pending?.retiringWorkId;
        // A native respond call can still be waiting for its run. Revoking
        // its grant also interrupts the run; waiting for the poll would leave it authorized.
        if (busy && id) void flushUserProfileStorage().then(() => retireWork(id)).catch(console.warn);
        wake(0);
        return;
      }
      write();
      if (old.pending?.review) void stopWork(old.pending.review.target.workId,old.pending.review.operationId).catch(console.error);
      if (old.pending?.workId && (!old.pending.readingSourceId || sources.some(s => s.id === old.pending?.readingSourceId)))
        void stopWork(old.pending.workId).catch(console.error);
    }
    wake(0);
  }
  const focus = () => wake();
  // Some source adapters synchronize without emitting a per-document event.
  function recoverRevocations() {
    if (!getReadingSources) return;
    const subscribed = new Set(currentSources().map(sub => sub.id));
    const previous = read(), pending = previous?.pending;
    let priorSources: Array<[string, number]> = [];
    try { priorSources = JSON.parse(previous?.scope ?? "[]").at(-1)?.readingSources ?? []; }
    catch { /* Explicit revocation markers still recover without a journal. */ }
    for (const id of ["bookmarks", "likes", "telegram", "dida"] as const) {
      if (subscribed.has(id)) continue;
      if (pending?.readingSourceId === id) {
        if (pending.workId) trackReadingSourceWork(pending.workId, id, pending.readingItemKey);
        else userProfileStorage.setItem(receiptPrefix(id) + pending.operationId, "1");
      }
      if (userProfileStorage.getItem(revocationKey(id)) || pending?.readingSourceId === id ||
          priorSources.some(([source]) => source === id) && unfinishedReadingRevocation(id))
        void revokeReadingSourceAuthorization(id).catch(console.warn);
    }
  }
  const periodic = setInterval(() => {recoverRevocations(); focus();}, 5 * 60_000);
  window.addEventListener(scopeChanged, reset);
  window.addEventListener("focus", focus);
  window.addEventListener("hub:preview-blocks-committed", focus);
  for (const name of ["library-registry-updated", "library-runtime-updated", "obsidian-documents-changed", "task-list-updated",
    "collections-updated", "hub-reading-cloud-changed", "data-portability-updated"]) {
    void listen(name, event => {
      if (insightSourceChanged(name, event.payload, selected()?.libraryIds)) wake();
    }).then(stop => stopped ? stop() : releases.push(stop)).catch(console.error);
  }
  reset();
  return () => {
    stopped = true;
    clearInterval(periodic);
    clearTimeout(timer);
    releases.forEach(stop => stop());
    window.removeEventListener(scopeChanged, reset);
    window.removeEventListener("focus", focus);
    window.removeEventListener("hub:preview-blocks-committed", focus);
  };
}
