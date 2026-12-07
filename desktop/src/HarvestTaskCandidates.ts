import { invoke } from "@tauri-apps/api/core";
import { normalizeResults } from "./SearchResultNormalization";
import { dueDay, identity, type ActionMeta } from "./ActionState";
import { matchingTerms, terms } from "./ActionEvidence";
import type { UnifiedTask } from "./TaskWorkspacePresentation";

type Source = { title: string; text: string; sectionHeading?: string };
export type HarvestMemoryHint = { title?: string; body?: string };
type TaskContext = ReturnType<typeof collectHarvestTasks>;
const common = new Set("日志 飞书 记录 项目 明天 周五 需要 本周 之后 可以 工作 任务 负责 确认 供应商".split(" "));

export function collectHarvestTasks(tasks: UnifiedTask[], day: string, meta: (task: UnifiedTask) => ActionMeta) {
  const byId = new Map(tasks.map(task => [identity(task), task]));
  const activeTasks = [];
  const activeWaits = [];
  for (const task of tasks) {
    if (task.provider !== "dida365" || task.status !== "open" || task.completed || task.isProject) continue;
    const id = identity(task);
    const details = meta(task);
    const parent = byId.get(JSON.stringify([task.libraryId, task.parentTaskId]));
    const steps = details.steps
      .filter(step => !step.done && step.text.trim())
      .map(step => step.text.trim().slice(0, 120))
      .slice(0, 8);
    activeTasks.push({
      id, title: task.title, list: task.collectionName || task.documentTitle, library: task.libraryName,
      due: dueDay(task) || undefined, parentTitle: parent?.title, parentId: parent && identity(parent),
      steps: steps.length ? steps : undefined,
      note: details.note, libraryId: task.libraryId, documentId: task.documentId,
    });
    for (const wait of details.waits) {
      if (!wait.resolved) activeWaits.push({
        waitId: wait.id, taskId: id, taskTitle: task.title, who: wait.who, what: wait.what,
        review: wait.review || undefined, blocking: Boolean(wait.blocking),
      });
    }
  }
  return { day, activeTasks, activeWaits };
}

function expandMemoryAliases(anchors: string[], memoryHints: HarvestMemoryHint[]): string[] {
  if (!anchors.length || !memoryHints.length) return anchors;
  const expanded = new Set(anchors);
  for (const hint of memoryHints) {
    const raw = [hint.title, hint.body].filter(Boolean).join(" ").trim();
    if (!raw) continue;
    const hitTerms = matchingTerms(anchors, raw);
    if (!hitTerms.length) continue;
    for (const aliasTerm of terms(raw)) {
      if (!common.has(aliasTerm)) expanded.add(aliasTerm);
      if (expanded.size >= 24) break;
    }
  }
  return [...expanded];
}

/** Match the current batch against the scoped task list and synced Dida document index. */
export async function findHarvestCandidates(
  sources: Source[],
  pool: TaskContext,
  memoryHints: HarvestMemoryHint[] = [],
) {
  const libraries = [...new Set(pool.activeTasks.map(task => task.libraryId))];
  const baseWords = sources.map(source => terms([source.sectionHeading, source.text, source.title].join(" ")).filter(word => !common.has(word)));
  const words = baseWords.map(row => expandMemoryAliases(row, memoryHints));
  const queries = libraries.length ? [...new Set(words.flatMap(row => row.slice(0, 4)))].slice(0, 12) : [];
  const hits = new Map<string, string>();
  const searches = await Promise.allSettled(queries.map(query => invoke<unknown>("local_search", {
    query, limit: 12, spaceIds: libraries, includeDidaTasks: true, includeCraftPages: false,
    includeImageOcr: false, includePdf: false, includePdfOcr: false, includeAttachments: false,
    includeReading: false, includeFlashcards: false,
  })));
  for (const result of searches) {
    if (result.status !== "fulfilled") continue;
    for (const hit of normalizeResults(result.value)) {
      if (hit.provider === "dida365" && hit.snippet) hits.set(JSON.stringify([hit.libraryId, hit.documentId]), hit.snippet);
    }
  }
  const waits = new Map<string, typeof pool.activeWaits>();
  for (const wait of pool.activeWaits) {
    const group = waits.get(wait.taskId) ?? [];
    group.push(wait);
    waits.set(wait.taskId, group);
  }
  const taskById = new Map(pool.activeTasks.map(task => [task.id, task]));
  const selected = new Map<string, TaskContext["activeTasks"][number]>();
  for (const anchors of words) {
    const ranked = pool.activeTasks.map(task => {
      const note = hits.get(JSON.stringify([task.libraryId, task.documentId])) ?? "";
      const pending = (waits.get(task.id) ?? []).map(w => w.who + " " + w.what).join(" ");
      const stepText = (task.steps ?? []).join(" ");
      const subjects = matchingTerms(anchors, [task.title, task.parentTitle, pending, stepText, task.note, note].join(" "));
      const list = matchingTerms(anchors, task.list ?? "");
      const score = subjects.length * 3 + matchingTerms(anchors, task.title).length + list.length;
      return { task, score };
    }).filter(row => row.score > 0).sort((a, b) => b.score - a.score);
    for (const row of ranked.slice(0, 6)) {
      if (selected.size < 18) selected.set(row.task.id, row.task);
    }
  }
  const allAnchors = [...new Set(words.flat())];
  const rankedWaits = pool.activeWaits
    .map(wait => ({
      wait,
      score: matchingTerms(allAnchors, [wait.who, wait.what, wait.taskTitle].join(" ")).length,
    }))
    .sort((a, b) => b.score - a.score);
  const selectedWaits: typeof pool.activeWaits = [];
  for (const row of rankedWaits) {
    const shouldInclude = row.score > 0 || selected.has(row.wait.taskId) || selectedWaits.length < 12;
    if (!shouldInclude) continue;
    selectedWaits.push(row.wait);
    if (!selected.has(row.wait.taskId) && selected.size < 24) {
      const owner = taskById.get(row.wait.taskId);
      if (owner) selected.set(owner.id, owner);
    }
    if (selectedWaits.length >= 25) break;
  }
  const activeTasks = await Promise.all([...selected.values()].map(async task => {
    const { libraryId, documentId, note, ...fields } = task;
    const snippet = hits.get(JSON.stringify([libraryId, documentId]));
    let body: unknown;
    try { body = await invoke("local_document", { spaceId: libraryId, documentId }); } catch { /* The local snapshot may be missing. */ }
    return { ...fields, note: note?.slice(0, 300), sourceExcerpt: snippet?.slice(0, 350),
      sourceText: typeof body === "string" ? body.slice(0, 550) : undefined };
  }));
  return { day: pool.day, activeTasks, activeWaits: selectedWaits };
}
