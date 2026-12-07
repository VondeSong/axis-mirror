// @vitest-environment jsdom
import { act } from "react";
import ReactDOM from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import * as sync from "./PreviewEditSync";
import { userProfileStorage } from "./UserProfileStorage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main" }) }));
vi.mock("./App", () => ({ default: () => <main>Hub ready</main> }));
vi.mock("./InsightChangeMonitor", () => ({ startInsightChangeMonitor: () => () => {} }));
vi.mock("./InsightSearchScope", () => ({ readInsightSelection: vi.fn(), selectedSearchScope: vi.fn() }));

it("loads Hub and flushes profile changes on native exit without restoring or checkpointing old preview edits", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  const target = { libraryId: "vault", documentId: "file", pageId: "file", provider: "obsidian" } as const;
  const draft = { identity: "file", version: "old", rows: [{ id: 0, text: "Unpublished edit", group: 0 }] };
  const legacyKey = "hub.preview-edit." + sync.editKey(target);
  const outboxKey = "hub.preview-outbox." + sync.editKey(target);
  const values = {
    [legacyKey]: JSON.stringify(draft),
    [outboxKey]: JSON.stringify({ target, draft, revision: 1 }),
  };
  const restore = vi.spyOn(sync, "startPreviewSync");
  const checkpoint = vi.spyOn(sync, "checkpointPreviewEdits");
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === "user_profile_exit_ready") return { requestId: null };
    if (command === "load_user_profile") return { initialized: true, contextId: "profile", values };
    if (command === "save_user_profile_changes" || command === "confirm_user_profile_exit") return;
    throw Error("Unexpected command: " + command);
  });
  const host = document.body.appendChild(document.createElement("div"));
  host.id = "root";
  const createRoot = vi.spyOn(ReactDOM, "createRoot");
  try {
    await act(async () => { await import("./main"); await vi.dynamicImportSettled(); });
    expect(host.querySelector("main")?.textContent).toBe("Hub ready");
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(restore).not.toHaveBeenCalled();
    expect(sync.pendingDraft(target)).toBeUndefined();

    const exit = vi.mocked(listen).mock.calls.find(([name]) => name === "hub:flush-user-profile-before-exit")!;
    await act(async () => {
      userProfileStorage.setItem("hub.reading-setting", "on");
      exit[1]({ event: "hub:flush-user-profile-before-exit", id: 1, payload: { requestId: "exit-1" } });
      await vi.advanceTimersByTimeAsync(2000);
    });
    const commands = vi.mocked(invoke).mock.calls;
    expect(commands.filter(([name]) => name === "save_user_profile_changes" || name === "confirm_user_profile_exit")).toEqual([
      ["save_user_profile_changes", { contextId: "profile", changes: [{ key: "hub.reading-setting", value: "on" }] }],
      ["confirm_user_profile_exit", { requestId: "exit-1" }],
    ]);
    expect(checkpoint).not.toHaveBeenCalled();
    expect(commands.some(([name]) => ["load_preview_blocks", "commit_preview_blocks"].includes(name))).toBe(false);
    expect(userProfileStorage.getItem(legacyKey)).toBe(values[legacyKey]);
    expect(userProfileStorage.getItem(outboxKey)).toBe(values[outboxKey]);
  } finally {
    await act(async () => createRoot.mock.results[0]?.value?.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
