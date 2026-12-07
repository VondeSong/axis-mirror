import { structuredNote, canonicalNoteMatch, noteStructureChanged, onlyTransientNoteRows, rebindNoteStructure } from "./PreviewNoteStructure";
import type { Conflict } from "./PreviewCraftMerge";
import { invoke } from "@tauri-apps/api/core";
import {
  flushUserProfileStorage,
  USER_PROFILE_PREPARE_FLUSH_EVENT,
  userProfileKeys,
  userProfileStorage,
} from "./UserProfileStorage";

export { movementGroup } from "./PreviewCraftMerge";
export type Row = {
  id: number;
  text: string;
  group: number | null;
  moveGroup?: number;
  blockStyle?: "body" | "h1" | "h2" | "h3" | "bullet" | "numbered" | "task" | "quote";
  checked?: boolean;
  depth?: number;
  softBreakBefore?: boolean;
  editKind?: "rich" | "pageTitle";
  rich?: { level?: number; runs: { start: number; end: number; marks: string[]; color?: string }[] };
};
type IndexReceipt = { version?: string; cacheUpdated?: boolean; indexFlushed?: boolean; indexWarning?: string };
export type Draft = IndexReceipt & {
  writeTarget?: { vault: string; path: string; craftReadingCopy: boolean };
  identity: string;
  version: string;
  layoutVersion?: number;
  rows: Row[];
  base?: { id: string; markdown?: string; title?: string; textStyle?: string; __axisPageTitle?: boolean }[];
  originalRows?: Row[];
  createdBindings?: Record<number,string>;
  conflicts?: Record<string, Conflict>;
  desiredOrder?: string[];
  structureConflict?: string;
};
export type Target = {
  provider: "craft" | "obsidian";
  libraryId: string;
  documentId: string;
  pageId: string;
};
type Job = {
  indexReceipt?: IndexReceipt;
  reviewedVersion?: string;
  noteRejections?: number;
  pausedMessage?: string;
  target: Target;
  draft: Draft;
  revision: number;
  inFlight?: {
    draft: Draft;
    revision: number;
    step?: Draft;
  };
  confirmed?: Draft;
  confirmedWithoutWrite?: boolean;
  confirmedRevision?: number;
  confirmedIntent?: Draft;
};
const prefix = "hub.preview-outbox.";
const maxNoteRejections = 3;
export const editKey = (t: Target) =>
  JSON.stringify([t.provider, t.libraryId, t.documentId, t.pageId]);
export const readSource = (
  t: Target,
  refreshCache = false,
  knownVersion?: string,
  layoutVersion?: number,
) =>
  invoke<Draft>(
    t.provider === "craft"
      ? "load_craft_preview_blocks"
      : "load_preview_blocks",
    { ...t, refreshCache, knownVersion, ...(t.provider === "obsidian"
      ? { layoutVersion: layoutVersion ?? draftLayoutVersion(t) }
      : { includePageTitle: (layoutVersion ?? draftLayoutVersion(t)) >= 2, layoutVersion: layoutVersion ?? draftLayoutVersion(t) }) },
  ).then((d) =>
    t.provider === "obsidian" || d.layoutVersion === 3 ? { ...d, originalRows: d.rows } : d,
  );
function draftLayoutVersion(target: Target) {
  if (target.provider === "craft") return 3;
  const saved = pendingDraft(target);
  if (saved) return saved.layoutVersion ?? 1;
  return userProfileStorage.getItem("hub.preview-edit." + editKey(target)) ? 1 : 4;
}
type Slot = {
  job: Job;
  dirty: boolean;
  busy: boolean;
  failure: number;
  paused: boolean;
  localAt: number;
  remoteAt: number;
  retryAt?: number;
  local?: ReturnType<typeof setTimeout>;
  remote?: ReturnType<typeof setTimeout>;
};
const slots = new Map<string, Slot>();
type Phase = "idle" | "dirty" | "saved_local" | "syncing" | "synced" | "synced_index_warn" | "offline" | "retry_scheduled" | "conflict" | "blocked";
export type PreviewSyncSnapshot = { key: string; phase: Phase; message: string; updatedAt: number; hasDraft: boolean; canSyncNow: boolean; canRetry: boolean; needsReview: boolean; hasCraftConflicts: boolean; indexWarning?: string; retryAt?: number; lastCommittedVersion?: string };
const observedVersions = new Map<string, string>();
export const observedVersion = (target: Target) => observedVersions.get(editKey(target));
export function observeVersion(target: Target, version: string) {
  const key = editKey(target);
  if (observedVersions.get(key) === version) return false;
  observedVersions.delete(key);
  observedVersions.set(key, version);
  if (observedVersions.size > 128) observedVersions.delete(observedVersions.keys().next().value!);
  return true;
}
const snapshots = new Map<string, PreviewSyncSnapshot>();
function changed(key: string, message: string, draft?: Draft, phase: Phase = "dirty", sourceReceipt = false) {
  const slot = slots.get(key);
  const snapshot = { key, phase, message, updatedAt: Date.now(), hasDraft: !!slot,
    canSyncNow: !!slot && !slot.paused && phase !== "syncing",
    canRetry: phase === "retry_scheduled" || phase === "offline",
    needsReview: !!slot?.paused && slot.job.target.provider === "obsidian",
    hasCraftConflicts: !!slot?.job.draft.structureConflict || !!Object.keys(slot?.job.draft.conflicts ?? {}).length,
    retryAt: phase === "retry_scheduled" ? slot?.retryAt : undefined,
    lastCommittedVersion: phase === "synced" || phase === "synced_index_warn" ? draft?.version ?? snapshots.get(key)?.lastCommittedVersion : snapshots.get(key)?.lastCommittedVersion,
    indexWarning: phase === "synced_index_warn" ? message : phase === "synced" ? undefined : snapshots.get(key)?.indexWarning };
  snapshots.delete(key);
  snapshots.set(key, snapshot);
  if (snapshots.size > slots.size + 128) {
    for (const recent of snapshots.keys()) {
      if (!slots.has(recent)) { snapshots.delete(recent); break; }
    }
  }
  window.dispatchEvent(new CustomEvent("hub:preview-sync", { detail: { key, message, draft, snapshot, sourceReceipt } }));
}
export function getSyncSnapshot(target: Target): PreviewSyncSnapshot {
  const key = editKey(target);
  return snapshots.get(key) ?? { key, phase: "idle", message: "", updatedAt: 0, hasDraft: false, canSyncNow: false, canRetry: false, needsReview: false, hasCraftConflicts: false };
}
export function subscribePreviewSync(target: Target, listener: (snapshot: PreviewSyncSnapshot, draft?: Draft) => void) {
  const key = editKey(target);
  function receive(event: Event) {
    const {detail} = event as CustomEvent;
    if (detail.key === key) listener(detail.snapshot, detail.draft);
  }
  window.addEventListener("hub:preview-sync", receive);
  return () => window.removeEventListener("hub:preview-sync", receive);
}
export function reportIndexRefresh(target: Target, fresh: Draft) {
  if (pendingDraft(target)) return;
  if (fresh.indexWarning) changed(editKey(target), "原件已保存 · 索引待刷新：" + fresh.indexWarning, undefined, "synced_index_warn");
  else if (fresh.indexFlushed && getSyncSnapshot(target).phase === "synced_index_warn") changed(editKey(target), "已同步", undefined, "synced");
}
export async function retryPreviewIndex(target: Target) {
  if (target.provider !== "obsidian" || pendingDraft(target)) return;
  const fresh = await readSource(target, true);
  if (pendingDraft(target)) return;
  observeVersion(target, fresh.version);
  reportIndexRefresh(target, fresh);
  window.dispatchEvent(new CustomEvent("hub:preview-blocks-committed", { detail: {target, version:fresh.version, source:"index", indexFlushed:fresh.indexFlushed, indexWarning:fresh.indexWarning} }));
}
export function listPendingTargets() {
  return Array.from(slots.values(), s => getSyncSnapshot(s.job.target));
}
export function syncNow(target: Target) {
  const key = editKey(target), slot = slots.get(key);
  if (slot && !slot.busy && !slot.paused) {
    clearTimeout(slot.remote);
    void deliver(key, slot);
  }
}
export async function discardDraft(target: Target) {
  if (target.provider !== "obsidian") throw Error("Craft 预览为只读");
  const slot = slots.get(editKey(target)), revision = slot?.job.revision;
  if (slot?.busy) throw Error("正在同步，请稍后重读");
  const fresh = await readSource(target, false, undefined, 4);
  if (slots.get(editKey(target)) !== slot || slot?.job.revision !== revision) throw Error("草稿已变化，请重新核对");
  resolveFromSource(target);
  userProfileStorage.removeItem("hub.preview-edit." + editKey(target));
  await flushUserProfileStorage();
  return fresh;
}
const errorMessage = (e: unknown) => String(e);
function persist(key: string, s: Slot) {
  if (!s.dirty) return;
  userProfileStorage.setItem(prefix + key, JSON.stringify(s.job));
  const legacyKey = "hub.preview-edit." + key;
  if (userProfileStorage.getItem(legacyKey) !== null)
    userProfileStorage.removeItem(legacyKey);
  s.dirty = false;
  s.localAt = 0;
}
function later(key: string, s: Slot, delay: number) {
  clearTimeout(s.remote);
  s.remote = setTimeout(() => void deliver(key, s), delay);
}
function checkpoint(key: string, s: Slot) {
  try {
    persist(key, s);
    const revision = s.job.revision;
    void flushUserProfileStorage()
      .then(() => {
        if (slots.get(key) === s && s.job.revision === revision && !s.paused && !s.busy)
          changed(
            key,
            "本机已保存 · 待同步",
            undefined, "saved_local",
          );
      })
      .catch((e) => changed(key, errorMessage(e)));
  } catch (e) {
    changed(key, "本机保存失败 " + errorMessage(e));
  }
}
export function queueEdit(target: Target, draft: Draft) {
  if (target.provider !== "obsidian") return;
  const key = editKey(target);
  let s = slots.get(key);
  if (!s) {
    s = {
      job: { target, draft, revision: 0 },
      busy: false,
      dirty: false,
      failure: 0,
      paused: false,
      localAt: 0,
      remoteAt: 0,
    };
    slots.set(key, s);
  }
  if (s.job.draft.identity !== draft.identity) throw Error("文件身份已变更");
  if ((s.job.draft.layoutVersion ?? 1) !== (draft.layoutVersion ?? 1))
    throw Error("冲突：已有草稿使用不同的布局版本");
  if ((s.job.noteRejections ?? 0) >= maxNoteRejections)
    s.job = { ...s.job, noteRejections: undefined };
  s.job = { ...s.job, pausedMessage: undefined, draft, revision: s.job.revision + 1 };
  s.dirty = true;
  s.paused = false;
  const now = Date.now();
  s.localAt ||= now;
  s.remoteAt ||= now;
  clearTimeout(s.local);
  const slot = s;
  s.local = setTimeout(
    () => checkpoint(key, slot),
    Math.max(0, Math.min(1000, s.localAt + 5000 - now)),
  );
  if (!s.busy && !s.paused)
    later(key, s, Math.max(0, Math.min(3000, s.remoteAt + 15000 - now)));
  changed(key, "待同步 · 正在保存本机草稿");
}
export function pendingMessage(t: Target) {
  if (t.provider !== "obsidian") return "";
  return slots.get(editKey(t))?.job.pausedMessage ?? (getSyncSnapshot(t).message || "本机已保存 · 待同步");
}
export function pendingDraft(t: Target) {
  return slots.get(editKey(t))?.job.draft;
}
export function noteNeedsReview(t: Target) {
  return t.provider === "obsidian" && !!slots.get(editKey(t))?.paused;
}
export function flushDocument(t: Target) {
  const key = editKey(t),
    s = slots.get(key);
  if (s) checkpoint(key, s);
}
export function resolveFromSource(t: Target) {
  if (t.provider !== "obsidian") return;
  const key = editKey(t),
    s = slots.get(key);
  if (s?.busy) throw Error("正在核对来源");
  clearTimeout(s?.remote);
  clearTimeout(s?.local);
  slots.delete(key);
  userProfileStorage.removeItem(prefix + key);
  changed(key, "", undefined, "idle");
}
function sameLayout(a: Draft, b: Draft) {
  return (
    (a.layoutVersion ?? 1) === (b.layoutVersion ?? 1) && a.identity === b.identity &&
    a.rows.length === b.rows.length &&
    a.rows.every(
      (r, i) => r.text === b.rows[i].text && r.group === b.rows[i].group && !!r.softBreakBefore === !!b.rows[i].softBreakBefore,
    )
  );
}
function uniqueParagraphAt(rows: Row[], text: string, index: number) {
  return rows[index]?.text === text && rows.findIndex(row => row.text === text) === index &&
    !rows.slice(index + 1).some(row => row.text === text);
}
function mergeNote(local: Draft, remote: Draft): Draft {
  const base = local.originalRows!;
  if (structuredNote(local) && noteStructureChanged(local)) throw Error("冲突：结构编辑期间原笔记已变化，本机草稿已保留");
  if (
    base.length !== remote.rows.length ||
    base.some((r, i) => r.group !== remote.rows[i].group)
  )
    throw Error("冲突：原件结构已变化");
  if (
    local.rows.some((r, i) => r.id !== base[i].id) &&
    base.some((r, i) => r.text !== remote.rows[i].text)
  )
    throw Error("冲突：排序期间原件发生变化，本机目标已保留");
  const positions = new Map(base.map((r, i) => [r.id, i]));
  const rows = local.rows.map((r) => {
    const i = positions.get(r.id)!;
    const current = remote.rows[i];
    if (
      !current ||
      (r.text !== base[i].text &&
        (!uniqueParagraphAt(base, base[i].text, i) || !uniqueParagraphAt(remote.rows, base[i].text, i)))
    )
      throw Error("冲突：同一段落已修改");
    return {
      ...current,
      text: r.text === base[i].text ? current.text : r.text,
    };
  });
  return { ...remote, rows };
}
function orderedNote(d: Draft) {
  return !!d.originalRows && d.rows.length === d.originalRows.length &&
    d.rows.every((r, i) => r.id === d.originalRows![i].id && r.group === d.originalRows![i].group && !!r.softBreakBefore===!!d.originalRows![i].softBreakBefore);
}
function sameNoteShape(a: Draft, b: Draft) {
  return (a.layoutVersion ?? 1) === (b.layoutVersion ?? 1) && a.identity === b.identity && a.rows.length === b.rows.length &&
    a.rows.every((r, i) => r.group === b.rows[i].group);
}
function retainedNoteEdits(ack: Draft, fresh: Draft) {
  return orderedNote(ack) && sameNoteShape(ack, fresh) &&
    ack.rows.every((r, i) => r.text === ack.originalRows![i].text || r.text === fresh.rows[i].text);
}
const reviewedNotes = new WeakMap<Job, Draft>();
export async function reviewNoteRecovery(t: Target) {
  const slot = slots.get(editKey(t));
  if (t.provider !== "obsidian" || !slot?.paused || slot.busy) throw Error("请等待来源核对完成");
  const job = slot.job;
  const fresh = await readSource(t);
  if (slot.job !== job || !slot.paused) throw Error("草稿已变化，请重新查看差异");
  const local = job.draft;
  const ack = job.confirmed ?? job.inFlight?.step;
  const intent = job.confirmedIntent && job.confirmed ? job.confirmedIntent : job.inFlight?.draft ?? local;
  const aligned = orderedNote(local) && sameNoteShape(local, fresh) &&
    (!ack || (orderedNote(ack) && orderedNote(intent) && sameNoteShape(local, ack) &&
      sameNoteShape(local, intent) && intent.rows.every((r, i) => r.id === local.rows[i].id)));
  const differences = [];
  const rows = fresh.rows.slice();
  const baseline = (ack ?? local).originalRows ?? [];
  // Markdown offsets change after an external save. Match a unique known
  // paragraph at the destination before offering to replace its text.
  let canApply = aligned;
  for (let i = 0; i < Math.max(local.rows.length, fresh.rows.length); i++) {
    const base = (ack ?? local).originalRows?.[i]?.text;
    const remote = fresh.rows[i]?.text;
    const typed = local.rows[i]?.text;
    const wanted = ack && typed === intent.rows[i]?.text ? ack.rows[i]?.text : typed;
    const restore = wanted !== base || (!!ack && typed !== intent.rows[i]?.text);
    if (wanted !== remote || remote !== base)
      differences.push({ paragraph: i + 1, base, remote, local: wanted });
    if (canApply && restore && wanted !== remote) {
      canApply = base !== undefined && uniqueParagraphAt(baseline, base, i) &&
        remote !== undefined && uniqueParagraphAt(fresh.rows, remote, i) &&
        (uniqueParagraphAt(baseline, remote, i) || (!!ack && uniqueParagraphAt(ack.rows, remote, i)));
      if (canApply) rows[i] = { ...rows[i], text: wanted! };
    }
  }
  const merged = canApply ? { ...fresh, rows } : undefined;
  if (merged) reviewedNotes.set(job, merged);
  else reviewedNotes.delete(job);
  return { differences, merged, job };
}
export function applyNoteRecovery(t: Target, review: Awaited<ReturnType<typeof reviewNoteRecovery>>) {
  const slot = slots.get(editKey(t));
  if (!review.merged || reviewedNotes.get(review.job) !== review.merged || !slot?.paused || slot.busy || slot.job !== review.job)
    throw Error("草稿已变化，请重新查看差异");
  slot.job = { target: t, revision: slot.job.revision, draft: review.merged, reviewedVersion: review.merged.version };
  queueEdit(t, review.merged);
  flushDocument(t);
  changed(editKey(t), "待同步", review.merged);
}
async function deliver(key: string, s: Slot) {
  if (
    s.busy || s.paused || slots.get(key) !== s ||
    (s.job.noteRejections ?? 0) >= maxNoteRejections
  ) return;
  s.busy = true;
  s.remoteAt = 0;
  const sent = s.job,
    t = sent.target;
  let rejectedBeforeWrite = false;
  let fileLocked = false;
  try {
    persist(key, s);
    await flushUserProfileStorage();
    if (t.provider === "obsidian" && !sent.confirmed && !sent.inFlight && onlyTransientNoteRows(sent.draft)) {
      changed(key,"空段已保存在本机，输入正文后同步",undefined,"saved_local");
      return;
    }
    changed(key, "正在同步", undefined, "syncing");
    const batch = sent.inFlight ?? {
      draft: sent.draft,
      revision: sent.revision,
    };
    let ack = sent.confirmed ?? batch.draft;
    let needsWrite = true;
    if (!sent.confirmed) {
      ack = sent.inFlight?.step ?? batch.draft;
      if (ack.originalRows || sent.inFlight) {
        const remote = await readSource(t, false, undefined, ack.layoutVersion ?? 1);
        if ((remote.layoutVersion ?? 1) !== (ack.layoutVersion ?? 1)) throw Error("冲突：草稿与来源布局版本不一致");
        if (ack.identity !== remote.identity)
          throw Error("冲突：文件身份已变化，提交状态待核对");
        if (!sent.inFlight && sent.reviewedVersion && sent.reviewedVersion !== remote.version)
          throw Error("冲突：核对差异后原件又有修改，请重新查看差异");
        if (sent.inFlight && ack.layoutVersion !== 4 && sameLayout(ack, remote)) needsWrite = false;
        else if (sent.inFlight) {
          // Native v3 compares the original file identity and hash, or verifies
          // the exact proposal's recorded post-write hash. This also covers
          // Markdown removing an empty row when a response was lost.
          if (!structuredNote(ack) || (remote.version !== ack.version && !canonicalNoteMatch(ack,remote)))
            throw Error("冲突：写入结果未知，原件已有其他版本");
        }
        else {
          const unchanged = ack.originalRows && ack.rows.length === ack.originalRows.length &&
            ack.rows.every((row, i) => row.id === ack.originalRows![i].id && row.text === ack.originalRows![i].text && !!row.softBreakBefore === !!ack.originalRows![i].softBreakBefore);
          if (unchanged) ack = remote;
          else if (remote.version !== ack.version) ack = mergeNote(ack, remote);
          needsWrite = !sameLayout(ack, remote);
        }
      }
      if (needsWrite) {
        s.job = { ...s.job, inFlight: { ...batch, step: ack } };
        s.dirty = true;
        try {
          persist(key, s);
          await flushUserProfileStorage();
        } catch (error) {
          // The command has not been sent. Keep the latest editable draft if
          // the larger replay record cannot be stored. An earlier send still
          // needs its original receipt check after restart.
          if (!sent.inFlight) {
            s.job = { ...s.job, inFlight: undefined };
            s.dirty = true;
            persist(key, s);
          }
          throw error;
        }
        try {
          const receipt = await invoke<IndexReceipt>("commit_preview_blocks", {
            ...t,
            ...ack,
            proposal: ack.rows,
          });
          s.job = { ...s.job, indexReceipt: receipt };
        } catch (e) {
          fileLocked = ["笔记正在被其他程序使用，请关闭该文件的占用后重试", "笔记正被其他程序写入，请稍后重试",
            "无法锁定资料库位置", "无法锁定笔记所在目录"].includes(e instanceof Error ? e.message : String(e));
          // Both native preconditions return before any bytes are written.
          rejectedBeforeWrite = !sent.inFlight && !!ack.originalRows && [
            "原件内容已变化，草稿已保留",
            "原笔记已变化或被替换；草稿已保留，请重新准备修改",
          ].includes(e instanceof Error ? e.message : String(e));
          throw e;
        }
      }
      s.job = {
        ...s.job,
        confirmed: ack,
        confirmedWithoutWrite: !needsWrite && !sent.inFlight,
        reviewedVersion: undefined,
        noteRejections: undefined,
        inFlight: undefined,
        confirmedRevision: batch.revision,
        confirmedIntent: batch.draft,
      };
      s.dirty = true;
      persist(key, s);
      await flushUserProfileStorage();
    }
    const receipt = s.job.indexReceipt;
    const refreshCache = !receipt || typeof receipt !== "object" || !!receipt.version;
    const fresh = await readSource(t, refreshCache, receipt?.version, ack.layoutVersion ?? 1);
    const newer = s.job.revision !== (s.job.confirmedRevision ?? sent.revision);
    const writtenNoteVersion = t.provider === "obsidian" && !!receipt?.version && receipt.version === fresh.version;
    const exactNoteReceipt = writtenNoteVersion && canonicalNoteMatch(ack,fresh);
    const localNoteReceipt = !s.job.confirmedWithoutWrite && (exactNoteReceipt ||
      (writtenNoteVersion && !structuredNote(ack) && sameLayout(ack,fresh)));
    if (t.provider === "obsidian" && !exactNoteReceipt && !sameLayout(ack, fresh) && !retainedNoteEdits(ack, fresh))
      throw Error(
        ack.identity !== fresh.identity
          ? "冲突：提交返回成功，回读文件身份已变化"
          : "冲突：提交返回成功，回读正文已有后续修改",
      );
    if (newer) {
      // Obsidian offsets change after writing. Rebind only to the verified written layout.
      const intent = s.job.confirmedIntent ?? ack;
      if (structuredNote(intent) && (noteStructureChanged(intent) || noteStructureChanged(s.job.draft) || exactNoteReceipt && !sameLayout(ack,fresh))) {
        const draft = rebindNoteStructure(intent,s.job.draft,fresh);
        s.job = {...s.job,draft,confirmed:undefined,indexReceipt:undefined};
        s.dirty = true;
        persist(key,s);
        changed(key,"待同步",draft,"dirty",localNoteReceipt);
        later(key,s,0);
        return;
      }
      const layoutChanged = !sameLayout(ack, fresh);
      const mapping = new Map(
        intent.rows.map((row, i) => [row.id, { row, index: i, fresh: fresh.rows[i], written: ack.rows[i] }]),
      );
      const draft = {
        ...fresh,
        rows: s.job.draft.rows.map((r) => {
          const aligned = mapping.get(r.id);
          if (!aligned) throw Error("冲突：待提交段落身份变化");
          if (r.text !== aligned.row.text && aligned.fresh.text !== r.text && layoutChanged &&
              (!uniqueParagraphAt(ack.rows, aligned.written.text, aligned.index) ||
               !uniqueParagraphAt(fresh.rows, aligned.written.text, aligned.index)))
            throw Error("冲突：继续输入期间段落位置或身份不明确");
          if (r.text !== aligned.row.text && aligned.fresh.text !== r.text &&
              (aligned.fresh.text !== aligned.written.text || aligned.written.text !== aligned.row.text))
            throw Error("冲突：继续输入期间同一段落已修改");
          return {
            ...aligned.fresh,
            text: r.text === aligned.row.text ? aligned.fresh.text : r.text,
          };
        }),
      };
      s.job = { ...s.job, draft, confirmed: undefined };
      s.dirty = true;
      persist(key, s);
      changed(key, "待同步", draft, "dirty", localNoteReceipt);
      later(key, s, 3000);
    } else {
      clearTimeout(s.local);
      const receipt = t.provider === "obsidian" && s.job.indexReceipt && typeof s.job.indexReceipt === "object" && (!s.job.indexReceipt.version || s.job.indexReceipt.version === fresh.version) ? s.job.indexReceipt : fresh;
      const cacheRecovered = !!getSyncSnapshot(t).indexWarning && fresh.cacheUpdated && !receipt.indexWarning;
      const keepCaret = exactNoteReceipt && ack.rows.some(row => row.text === "") && ack.rows.length !== fresh.rows.length;
      let display = sent.draft.createdBindings ? {...fresh,createdBindings:sent.draft.createdBindings} : fresh;
      if (keepCaret) {
        try { display = rebindNoteStructure(ack,ack,fresh); } catch { /* Source merged adjacent protected ranges. */ }
      }
      const versionSource = s.job.confirmedWithoutWrite ? "external" : "local";
      if (t.provider === "obsidian" && onlyTransientNoteRows(display)) {
        s.job = {target:t, draft:display, revision:s.job.revision};
        s.dirty = true;
        persist(key,s);
        changed(key, receipt.indexWarning ? "原件已保存 · 索引待刷新："+receipt.indexWarning : "正文已同步，空段已保存在本机",display,receipt.indexWarning ? "synced_index_warn" : "saved_local",localNoteReceipt);
      } else {
        slots.delete(key);
        userProfileStorage.removeItem(prefix+key);
        changed(key, receipt.indexWarning ? "原件已保存 · 索引待刷新：" + receipt.indexWarning : "已同步", display, receipt.indexWarning ? "synced_index_warn" : "synced", localNoteReceipt);
      }
      const versionChanged = observeVersion(t, fresh.version);
      if (versionChanged || cacheRecovered) window.dispatchEvent(new CustomEvent("hub:preview-blocks-committed", {detail:{target:t, version:fresh.version, source:versionChanged ? versionSource : "index", indexFlushed:receipt.indexFlushed, indexWarning:receipt.indexWarning}}));
    }
    s.failure = 0;
  } catch (e) {
    const rejectionCount = rejectedBeforeWrite
      ? (sent.noteRejections ?? 0) + 1
      : 0;
    const rejectionLimit = rejectionCount >= maxNoteRejections;
    const message = rejectionLimit
      ? "冲突：原件连续变化，已暂停重试，草稿已保留"
      : errorMessage(e);
    const invalid = message.includes("修改后的笔记超过 512 KiB") ||
      /无法应用跨结构修改|仅支持单行纯文本段落|改变了 Markdown 结构|段落数量不匹配|无法跨越只读块|只读块发生变化|无法修改只读块|只读块顺序发生变化|段落包含不支持|修改改变了受保护|新增段落身份无效|段落所在分组无效|段落身份重复/.test(
        message,
      );
    const conflict = /冲突|身份已变化|原件内容已变化/.test(message);
    const rejectedRevision = s.job.inFlight?.revision ?? sent.revision;
    s.paused = invalid || (rejectedBeforeWrite ? rejectionLimit : conflict);
    if ((invalid || rejectedBeforeWrite || fileLocked) && s.job.inFlight) {
      s.job = { ...s.job, noteRejections: rejectionCount, inFlight: undefined };
      s.dirty = true;
      persist(key, s);
    }
    if (invalid && s.job.revision > rejectedRevision) s.paused = false;
    const status = conflict ? message : (t.provider === "obsidian" && s.job.inFlight
      ? "提交结果待核对 · " : "待同步 · ") + message;
    if (s.paused) {
      s.job = { ...s.job, pausedMessage: status };
      s.dirty = true;
      persist(key, s);
    }
    const retryDelay = Math.min(120000, 3000 * 2 ** Math.min(6, s.failure));
    s.retryAt = s.paused ? undefined : Date.now() + retryDelay;
    changed(key, status, undefined, s.paused ? (invalid ? "blocked" : "conflict") : "retry_scheduled");
    if (!s.paused) { s.failure++; later(key, s, retryDelay); }
  } finally {
    s.busy = false;
  }
}
export function checkpointPreviewEdits() {
  for (const [key, slot] of slots) persist(key, slot);
}
let started = false;
export function startPreviewSync() {
  if (started) return;
  started = true;
  for (const k of userProfileKeys(prefix)) {
    try {
      const job: Job = JSON.parse(userProfileStorage.getItem(k)!);
      if (job.target.provider !== "obsidian" || k !== prefix + editKey(job.target)) continue;
      const s: Slot = {
        job,
        busy: false,
        dirty: false,
        paused: !!job.pausedMessage,
        failure: 0,
        localAt: 0,
        remoteAt: 0,
      };
      slots.set(editKey(job.target), s);
      changed(editKey(job.target), job.pausedMessage ?? "本机已保存 · 待同步", undefined, s.paused ? "conflict" : "saved_local");
      if (!s.paused) later(editKey(job.target), s, 500);
    } catch {
      /* Keep unreadable records for recovery. */
    }
  }
  window.addEventListener(
    USER_PROFILE_PREPARE_FLUSH_EVENT,
    checkpointPreviewEdits,
  );
  window.addEventListener("online", () => {
    for (const [key, s] of slots) if (!s.paused) later(key, s, 100);
  });
}
