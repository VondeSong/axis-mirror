import { useSyncExternalStore } from "react";

export type TaskPlanningCandidate = {
  id: string;
  title: string;
  collectionName?: string;
  dueAt?: string;
  priority?: number;
  stepsDone: number;
  stepsTotal: number;
  parallelWaits: string[];
  plannedToday: boolean;
};

export type TaskPlanningSnapshot = {
  day: string;
  plannedCount: number;
  planLimit: number;
  blockedCount: number;
  candidates: TaskPlanningCandidate[];
  onPlanTask?: (taskId: string) => Promise<void>;
};

export const TASK_PLANNING_CONSTRAINTS = [
  { id: "light", label: "轻量最多 3 项", text: "今天精力有限，请精选最多 3 项最核心任务。" },
  { id: "overdue", label: "先清逾期高优", text: "请优先安排已逾期或截止最早、优先级高的任务。" },
  { id: "meeting", label: "下午有会，上午深度", text: "我下午有会议安排，请把需要深度思考的任务放上午，零碎跟进放下午。" },
  { id: "waits", label: "推进并行等待", text: "优先把带有并行外部等待、需要主动跟进的事项纳入今天。" },
] as const;

let currentSnapshot: TaskPlanningSnapshot | null = null;
let pendingOpenPlanMode = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

export function publishTaskPlanningContext(snapshot: TaskPlanningSnapshot | null) {
  currentSnapshot = snapshot;
  notify();
}

export function requestAgentTaskPlanning(snapshot?: TaskPlanningSnapshot) {
  if (snapshot) currentSnapshot = snapshot;
  pendingOpenPlanMode = true;
  notify();
  window.dispatchEvent(new CustomEvent("hub:agent-task-planning"));
}

export function consumeAgentTaskPlanningRequest(): boolean {
  if (!pendingOpenPlanMode) return false;
  pendingOpenPlanMode = false;
  return true;
}

export function useTaskPlanningSnapshot(): TaskPlanningSnapshot | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => currentSnapshot,
    () => currentSnapshot,
  );
}

export function buildTaskPlanningMaterialText(snapshot: TaskPlanningSnapshot): string {
  const remaining = Math.max(0, snapshot.planLimit - snapshot.plannedCount);
  const header = [
    `规划日期：${snapshot.day}`,
    `今日已排：${snapshot.plannedCount}/${snapshot.planLimit}（还可排入 ${remaining} 项）`,
    `可排非阻塞候选：${snapshot.candidates.length} 项（已自动排除 ${snapshot.blockedCount} 项被外部阻塞的等待任务）`,
    "",
    "候选任务列表：",
  ];
  const lines: string[] = [...header];
  for (const [index, item] of snapshot.candidates.slice(0, 32).entries()) {
    const metaParts = [
      item.collectionName ? `专题:${item.collectionName}` : "",
      item.dueAt ? `截止:${item.dueAt}` : "",
      item.priority ? `P${item.priority}` : "",
      item.stepsTotal > 0 ? `步骤:${item.stepsDone}/${item.stepsTotal}` : "",
      item.parallelWaits.length > 0 ? `并行等待:${item.parallelWaits.join("、")}` : "",
      item.plannedToday ? "已在今日计划" : "",
    ].filter(Boolean);
    const line = `${index + 1}. ${item.title}${metaParts.length ? `（${metaParts.join(" · ")}）` : ""}`;
    if (lines.join("\n").length + line.length + 1 > 2350) break;
    lines.push(line);
  }
  return lines.join("\n").slice(0, 2450);
}

export function buildTaskPlanningPrompt(snapshot: TaskPlanningSnapshot): string {
  const remaining = Math.max(1, snapshot.planLimit - snapshot.plannedCount);
  return `请基于已附带的 ${snapshot.day} 非阻塞待办清单，为我挑选并安排今日重点计划（建议最多 ${remaining} 项，总计不超过 ${snapshot.planLimit} 项）。请按推荐执行顺序输出每项的「原任务标题」「推荐理由」和「建议第一步」，如我有额外时间限制我会继续和你调整。`;
}
