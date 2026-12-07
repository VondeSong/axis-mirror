import {useMemo, useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import type {AgentLibrary} from "./AgentLibraryScope";
import {AgentMaterials, materialKey, type AgentMaterial, type NoteLocator} from "./AgentMaterials";
import {progressChanged} from "./InsightChangeMonitor";
import type {AgentLibraryRegistry} from "./useAgentLibraryRegistry";
import {flushUserProfileStorage, userProfileKeys, userProfileStorage} from "./UserProfileStorage";

export type NotePage = NoteLocator;
export type NotePageLabel = {title: string; path: string; libraryName: string};

const progressKey = "hub.insights.auto-discover.progress.v1";
const isolatedPrefix = "hub.insights.auto-discover.isolated.v1.";

function locatorMatchesRemoved(locator: unknown, removedKeys: ReadonlySet<string>): boolean {
  if (!locator || typeof locator !== "object") return false;
  const candidate = locator as Partial<NoteLocator>;
  if (candidate.kind !== "note" || typeof candidate.libraryId !== "string" || typeof candidate.documentId !== "string") return false;
  const exact = materialKey({
    kind: "note",
    libraryId: candidate.libraryId,
    documentId: candidate.documentId,
    pageId: typeof candidate.pageId === "string" ? candidate.pageId : null,
  });
  return removedKeys.has(exact);
}

function batchTouchesRemovedNotes(batch: unknown, removedKeys: ReadonlySet<string>): boolean {
  if (!batch || typeof batch !== "object") return false;
  const changes = (batch as {changes?: unknown}).changes;
  return Array.isArray(changes) && changes.length > 0 && changes.every(change =>
    Boolean(change && typeof change === "object" && locatorMatchesRemoved((change as {locator?: unknown}).locator, removedKeys)));
}

export function collectPendingNoteWorkIds(removedPages: readonly NotePage[]): string[] {
  if (!removedPages.length) return [];
  const removedKeys = new Set(removedPages.map(materialKey));
  const workIds = new Set<string>();
  try {
    const rawProgress = userProfileStorage.getItem(progressKey);
    const parsed = rawProgress ? JSON.parse(rawProgress) : null;
    const pending = parsed?.pending;
    if (
      pending &&
      !pending.readingSourceId &&
      batchTouchesRemovedNotes(pending, removedKeys) &&
      typeof pending.workId === "string" &&
      pending.workId.trim()
    ) {
      workIds.add(pending.workId);
    }
  } catch { /* Leave unreadable progress untouched. */ }
  return [...workIds];
}

export async function revokeNotePageObservations(
  removedPages: readonly NotePage[],
  preCapturedWorkIds: readonly string[] = [],
): Promise<{
  revokedWorkIds: string[];
  failedWorkIds: string[];
  removedIsolatedCount: number;
}> {
  if (!removedPages.length && !preCapturedWorkIds.length) {
    return {revokedWorkIds: [], failedWorkIds: [], removedIsolatedCount: 0};
  }
  const removedKeys = new Set(removedPages.map(materialKey));
  const workIds = new Set<string>(preCapturedWorkIds.filter(id => typeof id === "string" && id.trim()));
  let removedIsolatedCount = 0;

  for (const id of collectPendingNoteWorkIds(removedPages)) {
    workIds.add(id);
  }

  for (const key of userProfileKeys(isolatedPrefix)) {
    try {
      const saved = JSON.parse(userProfileStorage.getItem(key) || "null");
      if (!saved?.batch?.readingSourceId && batchTouchesRemovedNotes(saved?.batch, removedKeys)) {
        if (typeof saved?.batch?.workId === "string" && saved.batch.workId.trim()) workIds.add(saved.batch.workId);
        userProfileStorage.removeItem(key);
        removedIsolatedCount++;
      }
    } catch { /* Leave unreadable unrelated records untouched. */ }
  }

  const revokedWorkIds: string[] = [];
  const failedWorkIds: string[] = [];
  for (const workId of workIds) {
    try {
      await invoke("agent_investigation", {args: {action: "revoke", id: workId}});
      revokedWorkIds.push(workId);
    } catch (reason) {
      const text = reason instanceof Error ? reason.message : String(reason);
      if (text.includes("调查不存在")) revokedWorkIds.push(workId);
      else failedWorkIds.push(workId);
    }
  }

  if (removedIsolatedCount > 0 || revokedWorkIds.length > 0) {
    await flushUserProfileStorage();
    window.dispatchEvent(new Event(progressChanged));
  }
  return {revokedWorkIds, failedWorkIds, removedIsolatedCount};
}

export function normalizeNotePages(pages?: readonly NotePage[]): NotePage[] {
  if (!pages?.length) return [];
  const deduped = new Map<string, NotePage>();
  for (const note of pages) {
    const clean: NotePage = {
      kind: "note",
      libraryId: note.libraryId,
      documentId: note.documentId,
      pageId: note.pageId ?? null,
    };
    const key = materialKey(clean);
    if (!deduped.has(key)) deduped.set(key, clean);
  }
  return [...deduped.values()];
}

export function sanitizeNotePageLabels(
  labels: unknown,
  notePages?: readonly NotePage[],
): Record<string, NotePageLabel> | undefined {
  if (!labels || typeof labels !== "object" || Array.isArray(labels) || !notePages?.length) return undefined;
  const allowed = new Set(notePages.map(materialKey));
  const result: Record<string, NotePageLabel> = {};
  for (const [key, entry] of Object.entries(labels as Record<string, unknown>)) {
    if (!allowed.has(key) || !entry || typeof entry !== "object") continue;
    const value = entry as Partial<NotePageLabel>;
    if (typeof value.title === "string" && typeof value.path === "string" && typeof value.libraryName === "string") {
      result[key] = {title: value.title, path: value.path, libraryName: value.libraryName};
    }
  }
  return Object.keys(result).length ? result : undefined;
}

export function InsightNotePageScope({
  notePages,
  notePageLabels,
  selectedLibraries,
  readingCount,
  readingSourceCount,
  registry,
  disabled,
  busy = false,
  onConfirmAdd,
  onRemove,
}: {
  notePages: NotePage[];
  notePageLabels?: Record<string, NotePageLabel>;
  selectedLibraries: AgentLibrary[];
  readingCount: number;
  readingSourceCount: number;
  registry: AgentLibraryRegistry;
  disabled: boolean;
  busy?: boolean;
  onConfirmAdd: (notes: AgentMaterial[]) => Promise<boolean> | boolean;
  onRemove: (note: NotePage, displayName: string) => Promise<void> | void;
}) {
  const [finderOpen, setFinderOpen] = useState(false);
  const [draftNotes, setDraftNotes] = useState<AgentMaterial[]>([]);
  const [resolvedLabels, setResolvedLabels] = useState<Record<string, NotePageLabel>>({});

  const selectedLibraryIds = useMemo(() => new Set(selectedLibraries.map(l => l.id)), [selectedLibraries]);

  const libraryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const lib of registry.libraries) map.set(lib.id, lib.name);
    for (const lib of selectedLibraries) if (!map.has(lib.id)) map.set(lib.id, lib.name);
    return map;
  }, [registry.libraries, selectedLibraries]);

  const duplicateLibraryNames = useMemo(() => {
    const idsByName = new Map<string, Set<string>>();
    const record = (name: string | undefined, id: string) => {
      if (!name) return;
      const set = idsByName.get(name) ?? new Set<string>();
      set.add(id);
      idsByName.set(name, set);
    };
    for (const lib of registry.libraries) record(lib.name, lib.id);
    for (const lib of selectedLibraries) record(lib.name, lib.id);
    for (const note of notePages) {
      const key = materialKey(note);
      const label = notePageLabels?.[key] ?? resolvedLabels[key];
      record(label?.libraryName ?? libraryNameById.get(note.libraryId), note.libraryId);
    }
    for (const note of draftNotes) record(note.libraryName, note.locator.libraryId);
    const duplicates = new Set<string>();
    for (const [name, ids] of idsByName) if (ids.size > 1) duplicates.add(name);
    return duplicates;
  }, [registry.libraries, selectedLibraries, notePages, notePageLabels, resolvedLabels, draftNotes, libraryNameById]);

  const remainingCapacity = Math.max(0, 32 - notePages.length - readingCount);

  function describeNote(note: NotePage, explicit?: NotePageLabel) {
    const key = materialKey(note);
    const meta = explicit ?? notePageLabels?.[key] ?? resolvedLabels[key];
    const title = meta?.title || note.documentId;
    const rawLibrary = libraryNameById.get(note.libraryId) || meta?.libraryName || "";
    const libraryUnavailable = registry.loaded && !registry.libraries.some(lib => lib.id === note.libraryId);
    const ambiguous = !rawLibrary || duplicateLibraryNames.has(rawLibrary);
    const source = ambiguous
      ? `${rawLibrary || "来源"}（${note.libraryId}）`
      : rawLibrary;
    const path = meta?.path || note.documentId;
    const pageSuffix = note.pageId ? ` · 页面 ${note.pageId}` : "";
    return {title, source, path, pageSuffix, libraryUnavailable, fullLocation: `${source} · ${path}${pageSuffix}`};
  }

  function handleLoadedNotes(loaded: AgentMaterial[]) {
    if (!loaded.length || !notePages.length) return;
    const wanted = new Set(notePages.map(materialKey));
    const updates: Record<string, NotePageLabel> = {};
    for (const item of loaded) {
      const key = materialKey(item.locator);
      if (wanted.has(key)) {
        updates[key] = {title: item.title, path: item.path, libraryName: item.libraryName};
      }
    }
    if (Object.keys(updates).length) {
      setResolvedLabels(prev => ({...prev, ...updates}));
    }
  }

  const confirmedScopeSummary = useMemo(() => {
    const resultingNotes = notePages.length + draftNotes.length;
    const manualParts = [
      selectedLibraries.length ? `${selectedLibraries.length} 个资料库` : "",
      `${resultingNotes} 篇单篇笔记`,
      readingCount ? `${readingCount} 条阅读` : "",
    ].filter(Boolean);
    const autoParts = [
      ...manualParts,
      readingSourceCount ? `${readingSourceCount} 个阅读来源（仅今后新增）` : "",
    ].filter(Boolean);
    if (!selectedLibraries.length && !readingCount && !readingSourceCount) {
      return `确认后实际范围：仅 ${resultingNotes} 篇单篇笔记（不授权任何整库，也不扩大到同库其他笔记）；移除全部范围后将关闭自动观察且不会退回全库。`;
    }
    if (!selectedLibraries.length && !readingCount && readingSourceCount) {
      return `确认后实际范围：手动查找仅限 ${resultingNotes} 篇单篇笔记（不授权任何整库，也不含按来源订阅）；自动观察覆盖 ${autoParts.join("、")}。`;
    }
    return `确认后实际范围：手动查找为 ${manualParts.join("、")}；自动观察为 ${autoParts.join("、")}。单篇笔记仅精确授权自身；移除整库后仍保留单篇笔记，移除全部范围后将关闭自动观察且不会退回全库。`;
  }, [notePages.length, draftNotes.length, selectedLibraries.length, readingCount, readingSourceCount]);

  async function confirmDraft() {
    if (disabled || busy || !draftNotes.length) return;
    const committed = await onConfirmAdd(draftNotes);
    if (committed) setDraftNotes([]);
  }

  const blocked = disabled || busy;

  return <section className="idd-note-pages" aria-label="允许查阅与观察的单篇笔记">
    {notePages.length > 0 && <div className="idd-note-pages-active">
      <strong>已授权的单篇笔记（{notePages.length}）</strong>
      <small>
        {selectedLibraries.length === 0
          ? "仅授权这些具体笔记，不扩大到所在整库；移除最后一篇且无其他范围时将停止自动观察。"
          : "与已选资料库取并集；取消整库授权后仍保留这些单篇笔记。"}
      </small>
      <ul>
        {notePages.map(note => {
          const key = materialKey(note);
          const info = describeNote(note);
          const inSelectedLibrary = selectedLibraryIds.has(note.libraryId);
          return <li key={key}>
            <div>
              <strong>
                {info.title}
                {inSelectedLibrary ? "（已在已选整库中）" : info.libraryUnavailable ? "（所属库当前不可用）" : "（仅授权此单篇）"}
              </strong>
              <small>{info.fullLocation}</small>
            </div>
            <button
              type="button"
              disabled={blocked}
              aria-label={`移除单篇笔记 ${info.title}（${info.fullLocation}）`}
              onClick={() => void onRemove(note, info.title)}
            >
              移除
            </button>
          </li>;
        })}
      </ul>
    </div>}
    <details
      open={finderOpen}
      onToggle={event => setFinderOpen(event.currentTarget.open)}
    >
      <summary>选择单篇笔记{notePages.length ? ` · 已选 ${notePages.length} 篇` : ""}</summary>
      <div className="idd-note-pages-picker">
        {remainingCapacity <= 0 && <p className="idd-reading-sources-note" role="status">
          单篇笔记与单条阅读合计已达 32 份上限，请先移除部分条目后再添加。
        </p>}
        {finderOpen && <AgentMaterials
          embedded
          hideFooter
          searchLibraryName
          duplicateLibraryNames={duplicateLibraryNames}
          onLoadedNotes={handleLoadedNotes}
          description="通过受权笔记查找器按标题、路径或来源库名查找。勾选后需确认才会写入范围；取消不做任何变更。"
          selected={draftNotes}
          retained={notePages}
          disabled={blocked}
          maxNewNotes={remainingCapacity}
          onChange={setDraftNotes}
        />}
        {draftNotes.length > 0 && <div className="idd-source-confirm" role="region" aria-label="确认单篇笔记范围">
          <strong>确认将 {draftNotes.length} 篇单篇笔记加入洞察范围？</strong>
          <ul className="idd-note-confirm-list">
            {draftNotes.map(item => {
              const pageSuffix = item.locator.pageId ? ` · 页面 ${item.locator.pageId}` : "";
              const inLibrary = selectedLibraryIds.has(item.locator.libraryId);
              return <li key={materialKey(item.locator)}>
                <strong>{item.title}{inLibrary ? "（已在已选整库中）" : ""}</strong>
                <small>{item.libraryName || "未命名资料库"}（{item.locator.libraryId}） · {item.path}{pageSuffix}</small>
              </li>;
            })}
          </ul>
          <p>{confirmedScopeSummary}</p>
          <div className="idd-source-confirm-actions">
            <button type="button" disabled={busy} onClick={() => setDraftNotes([])}>取消</button>
            <button type="button" disabled={blocked} onClick={() => void confirmDraft()}>
              {busy ? "正在保存…" : "确认加入范围"}
            </button>
          </div>
        </div>}
      </div>
    </details>
  </section>;
}
