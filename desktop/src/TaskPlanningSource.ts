import { invoke } from "@tauri-apps/api/core";
import type { TaskSuggestion } from "./TaskPlanning";
import type { UnifiedTask } from "./TaskWorkspacePresentation";

export type TaskReadReceipt = { taskId: string; provider: string; libraryName: string; state: "confirmed" | "cached" | "failed"; checkedAt: number; indexedAt?: number; error?: string };
export type TaskNoteAction = { id: string; taskId: string; sourceId: string; title?: string; libraryName: string; state: "prepared" | "retryable" | "writing" | "confirmed" | "unknown" | "conflict" | "cancelled"; before: string; after: string; error?: string; updatedAt: number };
export type TaskCreateReceipt = {
  id: string;
  state: "writing" | "confirmed" | "unknown" | "failed";
  libraryId: string;
  libraryName: string;
  projectId: string;
  projectName: string;
  sourceId: string;
  taskId: string;
  title: string;
  priority: number;
  task?: UnifiedTask;
  error?: string | null;
  updatedAt: number;
};

export type QuickAddTarget =
  | {
    writable: true;
    libraryId: string;
    libraryName: string;
    projectId?: string;
    projectName: string;
    badge: string;
  }
  | {
    writable: false;
    badge: string;
    reason: string;
  };

export const taskSourceCall = <T,>(args: Record<string, unknown>) => invoke<T>("task_planning_source", { args });
export const refreshPlanningSources = (taskIds: string[]) => taskSourceCall<{ receipts: TaskReadReceipt[]; coverage: string; inventoryComplete: boolean }>({ action: "refresh", taskIds });
export const prepareSourceNote = (s: TaskSuggestion, text: string) => taskSourceCall<TaskNoteAction>({ action: "prepareNote", taskId: s.task.id, contentRevision: s.task.contentRevision, workId: s.workId, text });
export const createDidaTaskSource = (args: { requestId: string; title: string; priority: 0 | 5; libraryId?: string; projectId?: string }) =>
  taskSourceCall<TaskCreateReceipt>({ action: "createTask", ...args });

export function parseQuickAddInput(raw: string): { title: string; priority: 0 | 5 } {
  const highMarker = /[!！]高/g;
  const hasHigh = highMarker.test(raw);
  const title = raw.replace(highMarker, " ").replace(/\s+/g, " ").trim();
  return { title, priority: hasHigh ? 5 : 0 };
}

export function resolveQuickAddTarget(params: {
  sourceFilter: string;
  sourceLabel?: string;
  sourceDocumentFilter?: { provider: string; title: string } | null;
  activeCollection?: { id: string; name: string; provider: string; libraryId: string; libraryName: string } | null;
  didaLibraries: Array<{ id: string; name: string }>;
}): QuickAddTarget {
  const { sourceFilter, sourceLabel, sourceDocumentFilter, activeCollection, didaLibraries } = params;
  if (sourceDocumentFilter && sourceDocumentFilter.provider !== "dida365") {
    return {
      writable: false,
      badge: "只读来源文档",
      reason: `当前限定在只读来源文档「${sourceDocumentFilter.title}」，未自动改投；请清除文档筛选或切到滴答清单`,
    };
  }
  if (sourceFilter !== "all" && sourceFilter !== "dida365") {
    const label = sourceLabel || sourceFilter;
    return {
      writable: false,
      badge: `${label} 只读`,
      reason: `当前来源「${label}」不支持从 Hub 直接新建任务，未自动改投到滴答清单`,
    };
  }
  if (activeCollection) {
    if (activeCollection.provider !== "dida365") {
      return {
        writable: false,
        badge: `${activeCollection.name} 只读`,
        reason: `当前清单「${activeCollection.name}」不属于滴答清单，未自动改投；请切到滴答清单或全部来源`,
      };
    }
    return {
      writable: true,
      libraryId: activeCollection.libraryId,
      libraryName: activeCollection.libraryName,
      projectId: activeCollection.id,
      projectName: activeCollection.name,
      badge: `写入 ${activeCollection.libraryName} · ${activeCollection.name}`,
    };
  }
  if (didaLibraries.length === 0) {
    return {
      writable: false,
      badge: "未启用滴答",
      reason: "尚未启用可写入的滴答清单资料库，无法快速新建远端任务",
    };
  }
  if (didaLibraries.length > 1) {
    return {
      writable: false,
      badge: "需选定滴答清单",
      reason: "存在多个已启用的滴答清单资料库，请先在左侧选择具体滴答清单再新建",
    };
  }
  const [dida] = didaLibraries;
  return {
    writable: true,
    libraryId: dida.id,
    libraryName: dida.name,
    projectId: undefined,
    projectName: "收件箱",
    badge: `写入 ${dida.name} · 收件箱`,
  };
}

export function sourceNoteStatus(action: TaskNoteAction) {
  return action.state === "confirmed" ? action.error ? "来源已确认，本地刷新待重试" : "已回读确认写入滴答"
    : action.state === "conflict" ? "来源已变化，未覆盖原文"
    : action.state === "cancelled" ? "已取消本次修改预览"
    : action.state === "prepared" ? "尚未提交来源"
    : action.state === "retryable" ? "来源仍为原文，可以重新确认同一变更" : "写入结果待核对，未重复提交";
}
