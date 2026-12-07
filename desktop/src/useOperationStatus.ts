import { useSyncExternalStore } from "react";

export type OperationTone = "working" | "success" | "warning" | "error";
export type OperationAction = {
  label?: string;
  kind: "reading-operations" | "sync-health";
  key?: string;
  target?: string;
};
export type OperationStatus = {
  text: string;
  tone: OperationTone;
  action?: OperationAction;
  persistent?: boolean;
} | null;

let current: OperationStatus = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const subscribers = new Set<() => void>();
const notify = () => subscribers.forEach(callback => callback());
export const clearOperationStatus = () => {
  clearTimeout(timer); timer = undefined; current = null; notify();
};
const apply = (text: string, tone: OperationTone, duration: number, action?: OperationAction) => {
  clearTimeout(timer); timer = undefined;
  current = action
    ? { text, tone, action, ...(duration === 0 ? { persistent: true } : {}) }
    : { text, tone };
  notify();
  if (duration > 0) timer = setTimeout(clearOperationStatus, duration);
};
const receive = (event: Event) => {
  const detail = (event as CustomEvent).detail;
  if (!detail || typeof detail.text !== "string" || !detail.text.trim()) return;
  if (!["working", "success", "warning", "error"].includes(detail.tone)) return;
  const action: OperationAction | undefined =
    detail.action && typeof detail.action === "object" && (detail.action.kind === "reading-operations" || detail.action.kind === "sync-health")
      ? detail.action
      : undefined;
  apply(detail.text, detail.tone, typeof detail.duration === "number" && Number.isFinite(detail.duration) ? detail.duration : 3_200, action);
};
const subscribe = (callback: () => void) => {
  if (subscribers.size === 0) window.addEventListener("hub:operation-status", receive);
  subscribers.add(callback);
  return () => {
    subscribers.delete(callback);
    if (subscribers.size === 0) window.removeEventListener("hub:operation-status", receive);
  };
};
export const showOperationStatus = (text: string, tone: OperationTone = "working", duration = 3_200, action?: OperationAction) => {
  // All callers publish; the single receiver applies without publishing again.
  if (subscribers.size === 0) apply(text, tone, duration, action);
  window.dispatchEvent(new CustomEvent("hub:operation-status", { detail: { text, tone, duration, action } }));
};
export function useOperationStatus() {
  const operationStatus = useSyncExternalStore(subscribe, () => current);
  return { operationStatus, showOperationStatus, clearOperationStatus };
}
