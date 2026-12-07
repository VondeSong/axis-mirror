import { useSyncExternalStore } from "react";

export type ReadingCopyIssue = {
  id: string;
  key?: string;
  target: string;
  libraryName: string;
  itemTitle: string;
  phase: string;
  message: string;
  updatedAt?: number;
};

let current: ReadingCopyIssue[] = [];
const subscribers = new Set<() => void>();

function emit(next: ReadingCopyIssue[]) {
  if (JSON.stringify(current) === JSON.stringify(next)) return;
  current = next;
  subscribers.forEach((listener) => listener());
}

export function publishReadingCopyIssues(issues: ReadingCopyIssue[]) {
  emit(issues);
}

export function useReadingCopyIssues() {
  return useSyncExternalStore(
    (listener) => {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    () => current,
    () => current,
  );
}

export const OPEN_READING_OPERATIONS_EVENT = "hub:open-reading-operations";

export type OpenReadingOperationsDetail = {
  key?: string;
  target?: string;
};

let pendingOpen: OpenReadingOperationsDetail | null = null;

export function requestOpenReadingOperations(detail: OpenReadingOperationsDetail = {}) {
  pendingOpen = detail;
  window.dispatchEvent(new CustomEvent<OpenReadingOperationsDetail>(OPEN_READING_OPERATIONS_EVENT, { detail }));
}

export function consumePendingReadingOperations(): OpenReadingOperationsDetail | null {
  const next = pendingOpen;
  pendingOpen = null;
  return next;
}
