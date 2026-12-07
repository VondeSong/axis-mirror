// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
const { listenMock } = vi.hoisted(() => ({ listenMock: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: listenMock }));
import { useFlashcardDataRefresh } from "./useFlashcardDataRefresh";

function Consumer({ refresh }: { refresh: () => Promise<unknown> }) { useFlashcardDataRefresh(refresh); return null; }
it("reads the navigation badge once when it takes over from the review workspace", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const refresh = vi.fn().mockResolvedValue(undefined);
  function Badge({ enabled }: { enabled: boolean }) {
    useFlashcardDataRefresh(refresh, refresh, 0, enabled);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Badge enabled={false} />));
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => root.render(<Badge enabled />));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<Badge enabled={false} />));
    await act(async () => { window.dispatchEvent(new Event("hub:cloud-data-changed")); });
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  }
});
afterEach(() => { delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; });
describe("committed flashcard sync updates", () => {
  it("coalesces overlapping events and reads the latest data after the in-flight refresh", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const detach = vi.fn();
    listenMock.mockResolvedValue(detach);
    let finish!: () => void;
    const refresh = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; })).mockResolvedValue(undefined);
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Consumer refresh={refresh} />));
    const listener = listenMock.mock.calls.find(([event]) => event === "flashcards-data-changed")![1];
    await act(async () => { listener({}); listener({}); finish(); });
    expect(refresh).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
    expect(detach).toHaveBeenCalledOnce();
    await listener({});
    expect(refresh).toHaveBeenCalledTimes(2);
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  });
});

it("cancels short cached visits and initializes immediately on a committed change", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const initialize = vi.fn(), refresh = vi.fn();
  function Cached() { useFlashcardDataRefresh(refresh, initialize, 150); return null; }
  const root = createRoot(document.createElement("div"));
  vi.useFakeTimers();
  try {
    await act(async () => root.render(<Cached />));
    await act(async () => root.render(null));
    await vi.advanceTimersByTimeAsync(200);
    expect(initialize).not.toHaveBeenCalled();
    await act(async () => root.render(<Cached />));
    await act(async () => { window.dispatchEvent(new Event("hub:cloud-data-changed")); });
    await vi.advanceTimersByTimeAsync(200);
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); vi.useRealTimers(); }
});
