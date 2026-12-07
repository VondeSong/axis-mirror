// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, flushMock, storageMap, stableProfileStatus } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  flushMock: vi.fn(),
  storageMap: new Map<string, string>(),
  stableProfileStatus: { ready: true, saving: false, pending: 0, error: "" },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("./PreviewRenderer", () => ({ PreviewRenderer: () => <p>任务正文内容</p> }));
vi.mock("./UserProfileStorage", () => ({
  userProfileStorage: {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => { storageMap.set(k, v); },
    removeItem: (k: string) => { storageMap.delete(k); },
    clear: () => { storageMap.clear(); },
  },
  flushUserProfileStorage: flushMock,
  subscribeUserProfileStorage: () => () => {},
  getUserProfileStorageStatus: () => stableProfileStatus,
}));

import { TaskWorkspace } from "./TaskWorkspace";
import { UnifiedTaskProvider } from "./UnifiedTaskData";
import { loadPlanningRecords, localDateKey, taskIdentity } from "./TaskPlanning";
import { parseQuickAddInput, resolveQuickAddTarget } from "./TaskPlanningSource";
import { resetWorkspaceSession } from "./useWorkspaceSession";
import type { UnifiedTask } from "./TaskWorkspacePresentation";

const craftTask: UnifiedTask = {
  id: "task-craft-1",
  provider: "craft",
  libraryId: "lib-craft",
  libraryName: "Craft Car",
  sourceId: "craft-src-1",
  parentTaskId: "",
  parentPageId: "",
  documentId: "doc-1",
  documentTitle: "线束验证",
  title: "核对前舱线束防水等级",
  completed: false,
  status: "open",
  isAllDay: true,
  dueAt: "2020-01-01",
  path: "Craft Car/线束验证",
  depth: 0,
  isProject: false,
  linkedProviders: ["craft"],
  syncState: "unlinked",
};

const didaTask: UnifiedTask = {
  id: "task-dida-1",
  provider: "dida365",
  libraryId: "lib-dida",
  libraryName: "滴答个人",
  sourceId: "dida-src-1",
  parentTaskId: "",
  parentPageId: "",
  documentId: "dida-src-1",
  documentTitle: "工程研发",
  title: "跟进测试样件",
  completed: false,
  status: "open",
  isAllDay: true,
  path: "滴答个人/工程研发",
  depth: 0,
  isProject: false,
  collectionId: "proj-eng",
  linkedProviders: ["dida365"],
  syncState: "unlinked",
};

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Quick-add task to real Dida source + today plan", () => {
  let container: HTMLDivElement;
  let root: Root;
  let currentTasks: UnifiedTask[];
  let createTaskHandler: (args: Record<string, unknown>) => Promise<unknown>;
  let createCalls: Array<Record<string, unknown>>;

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Element.prototype.scrollTo = vi.fn();
    storageMap.clear();
    resetWorkspaceSession();
    invokeMock.mockReset();
    flushMock.mockReset();
    flushMock.mockResolvedValue(undefined);
    currentTasks = [craftTask, didaTask];
    createCalls = [];
    createTaskHandler = async (args) => {
      const created: UnifiedTask = {
        id: "dida365:lib-dida:remote-new-1",
        provider: "dida365",
        libraryId: String(args.libraryId || "lib-dida"),
        libraryName: "滴答个人",
        sourceId: "remote-new-1",
        parentTaskId: "",
        parentPageId: "",
        documentId: "remote-new-1",
        documentTitle: args.projectId ? "工程研发" : "收件箱",
        title: String(args.title),
        completed: false,
        status: "open",
        priority: Number(args.priority ?? 0),
        isAllDay: true,
        path: "滴答个人/收件箱",
        depth: 0,
        isProject: false,
        collectionId: String(args.projectId || "inbox10086"),
        linkedProviders: ["dida365"],
        syncState: "unlinked",
      };
      currentTasks = [created, ...currentTasks];
      return {
        id: `create:${String(args.requestId)}`,
        state: "confirmed",
        libraryId: created.libraryId,
        libraryName: "滴答个人",
        projectId: created.collectionId,
        projectName: args.projectId ? "工程研发" : "收件箱",
        sourceId: "remote-new-1",
        taskId: created.id,
        title: created.title,
        priority: created.priority,
        task: created,
        error: null,
        updatedAt: Date.now(),
      };
    };

    invokeMock.mockImplementation(async (command: string, payload?: { args?: Record<string, unknown> }) => {
      if (command === "list_unified_tasks") {
        return { tasks: currentTasks, syncEnabled: true, conflictCount: 0, lastSync: null };
      }
      if (command === "task_planning_source" && payload?.args?.action === "createTask") {
        createCalls.push(payload.args);
        return createTaskHandler(payload.args);
      }
      return "";
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <UnifiedTaskProvider>
          <TaskWorkspace
            desktopSidebarVisible
            libraries={[
              { id: "lib-dida", name: "滴答个人", provider: "dida365", enabled: true } as never,
              { id: "lib-craft", name: "Craft Car", provider: "craft", enabled: true } as never,
            ]}
          />
        </UnifiedTaskProvider>,
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("parses !高 priority and resolves real writable vs read-only targets without silent redirect", () => {
    expect(parseQuickAddInput("核对接口 !高")).toEqual({ title: "核对接口", priority: 5 });
    expect(parseQuickAddInput("！高 准备评审材料")).toEqual({ title: "准备评审材料", priority: 5 });
    expect(parseQuickAddInput("普通任务")).toEqual({ title: "普通任务", priority: 0 });

    const craftTarget = resolveQuickAddTarget({
      sourceFilter: "craft",
      sourceLabel: "Craft",
      didaLibraries: [{ id: "lib-dida", name: "滴答个人" }],
    });
    expect(craftTarget.writable).toBe(false);

    const didaInbox = resolveQuickAddTarget({
      sourceFilter: "all",
      didaLibraries: [{ id: "lib-dida", name: "滴答个人" }],
    });
    expect(didaInbox).toMatchObject({ writable: true, libraryId: "lib-dida", projectName: "收件箱" });
  });

  it("creates remote Dida task with !高 priority, confirms remote identity, and joins today plan", async () => {
    const targetBadge = container.querySelector(".task-quick-add-target")!;
    expect(targetBadge.textContent).toContain("滴答个人 · 收件箱");

    const input = container.querySelector<HTMLInputElement>(".task-quick-add-input")!;
    await act(async () => setInputValue(input, "确认样件交期 !高"));
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]).toMatchObject({
      action: "createTask",
      title: "确认样件交期",
      priority: 5,
      libraryId: "lib-dida",
    });
    expect(input.value).toBe("");

    const records = loadPlanningRecords();
    expect(records).toHaveLength(1);
    expect(records[0].day).toBe(localDateKey());
    expect(records[0].identity).toBe(taskIdentity(currentTasks[0]));
  });

  it("blocks non-writable Craft source instead of silently redirecting to Dida", async () => {
    const craftChip = Array.from(container.querySelectorAll<HTMLButtonElement>(".task-source-chip"))
      .find((b) => b.textContent?.includes("Craft"))!;
    await act(async () => craftChip.click());

    const input = container.querySelector<HTMLInputElement>(".task-quick-add-input")!;
    const targetBadge = container.querySelector(".task-quick-add-target")!;
    expect(input.disabled).toBe(true);
    expect(targetBadge.textContent).toContain("只读");
    expect(createCalls).toHaveLength(0);
  });

  it("prevents duplicate remote creation on rapid double-submit while in flight", async () => {
    let resolveRemote!: (value: unknown) => void;
    createTaskHandler = () => new Promise((resolve) => { resolveRemote = resolve; });

    const input = container.querySelector<HTMLInputElement>(".task-quick-add-input")!;
    await act(async () => setInputValue(input, "防重复提交任务"));

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(createCalls).toHaveLength(1);

    await act(async () => {
      resolveRemote({
        id: "create:req-in-flight",
        state: "unknown",
        libraryId: "lib-dida",
        libraryName: "滴答个人",
        projectId: "inbox10086",
        projectName: "收件箱",
        sourceId: "",
        taskId: "",
        title: "防重复提交任务",
        priority: 0,
        error: "滴答新建结果未知（未自动重试以避免重复创建）：timeout",
        updatedAt: Date.now(),
      });
    });

    // Unknown receipt is preserved, input stays locked, no blind recreate button exists.
    const receipt = container.querySelector(".task-quick-add-receipt.warning")!;
    expect(receipt.textContent).toContain("结果未知（未重复创建）");
    expect(receipt.textContent).toContain("create:req-in-flight");
    expect(input.disabled).toBe(true);
    expect(loadPlanningRecords()).toEqual([]);
  });

  it("keeps remote receipt and retries ONLY local today-plan step when local save fails after remote creation", async () => {
    flushMock.mockRejectedValueOnce(new Error("local profile disk busy"));

    const input = container.querySelector<HTMLInputElement>(".task-quick-add-input")!;
    await act(async () => setInputValue(input, "远端成功本地失败"));
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    expect(createCalls).toHaveLength(1);
    expect(loadPlanningRecords()).toEqual([]);
    const receipt = container.querySelector(".task-quick-add-receipt.warning")!;
    expect(receipt.textContent).toContain("远端已创建");
    expect(receipt.textContent).toContain("remote-new-1");
    expect(receipt.textContent).toContain("local profile disk busy");

    const retryLocalBtn = Array.from(receipt.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => b.textContent?.includes("仅重试加入今日计划"))!;
    expect(retryLocalBtn).toBeDefined();

    await act(async () => retryLocalBtn.click());
    // Remote createTask MUST NOT be called a second time!
    expect(createCalls).toHaveLength(1);
    expect(loadPlanningRecords()).toHaveLength(1);
    expect(loadPlanningRecords()[0].day).toBe(localDateKey());
    expect(container.querySelector(".task-quick-add-receipt")).toBeNull();
  });
});
