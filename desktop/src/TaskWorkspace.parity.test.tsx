// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("./PreviewRenderer", () => ({ PreviewRenderer: () => <p>任务正文内容</p> }));

import { TaskWorkspace } from "./TaskWorkspace";
import { isInsideKeyboardDialog } from "./AppKeyboardScope";
import { AgentPanelContext, AgentTextMaterialContext } from "./StandaloneAgentLauncher";
import { UnifiedTaskProvider } from "./UnifiedTaskData";
import { resetWorkspaceSession } from "./useWorkspaceSession";
import type { UnifiedTask } from "./TaskWorkspacePresentation";

const overdueCraftTask: UnifiedTask = {
  id: "task-craft-1",
  provider: "craft",
  libraryId: "lib-craft",
  libraryName: "Car",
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
  path: "Car/线束验证",
  depth: 0,
  isProject: false,
  linkedProviders: ["craft"],
  syncState: "unlinked",
};

const backlogObsidianTask: UnifiedTask = {
  id: "task-obs-3",
  provider: "obsidian",
  libraryId: "lib-obs",
  libraryName: "OS",
  sourceId: "obs-src-3",
  parentTaskId: "",
  parentPageId: "",
  documentId: "doc-obs-3",
  documentTitle: "研发记录",
  title: "优化 SQLite 预加载逻辑",
  completed: false,
  status: "open",
  isAllDay: true,
  dueAt: "2099-12-31",
  path: "OS/研发记录",
  depth: 0,
  isProject: false,
  linkedProviders: ["obsidian"],
  syncState: "unlinked",
};

const doneDidaTask: UnifiedTask = {
  id: "task-dida-2",
  provider: "dida365",
  libraryId: "lib-dida",
  libraryName: "滴答清单",
  sourceId: "dida-src-2",
  parentTaskId: "",
  parentPageId: "",
  documentId: "dida-src-2",
  documentTitle: "收件箱",
  title: "归档历史接口记录",
  completed: true,
  status: "completed",
  isAllDay: true,
  path: "收件箱",
  depth: 0,
  isProject: false,
  linkedProviders: ["dida365"],
  syncState: "unlinked",
};

let container: HTMLDivElement;
let root: Root;
const originalScrollTo = HTMLElement.prototype.scrollTo;

beforeEach(async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetWorkspaceSession();
  HTMLElement.prototype.scrollTo = vi.fn();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string) => {
    if (command === "list_unified_tasks") {
      return {
        tasks: [overdueCraftTask, backlogObsidianTask, doneDidaTask],
        total: 3,
        open: 2,
        completed: 1,
        craft: 1,
        dida365: 1,
        obsidian: 1,
        linked: 0,
        syncEnabled: true,
        backgroundSyncIntervalMinutes: 15,
        lastSyncFailed: 0,
        syncReviews: [],
      };
    }
    if (command === "local_document") return "# 核对前舱线束防水等级\n\n正文说明";
    return undefined;
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <UnifiedTaskProvider>
        <TaskWorkspace desktopSidebarVisible />
      </UnifiedTaskProvider>,
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  HTMLElement.prototype.scrollTo = originalScrollTo;
  delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
});

describe("TaskWorkspace desktop prototype parity", () => {
  it("renders 4-segment focus topbar, 3-tier focus groups without duplicates, and collapsible sidebar", async () => {
    expect(container.querySelector('.task-module-sidebar [aria-label="任务项目与清单"]')).not.toBeNull();
    expect(container.querySelector('.task-module-sidebar [aria-label="来源资料库"]')).not.toBeNull();
    expect(container.querySelector(".task-sidebar-sync-footer")).not.toBeNull();
    const collectionRows = container.querySelectorAll('.task-sidebar-group[aria-label="任务项目与清单"] .task-sidebar-inset > button');
    expect(collectionRows).toHaveLength(4);
    expect(container.querySelector('.task-sidebar-group[aria-label="任务项目与清单"] .task-planning-project-action')).toBeNull();
    expect(container.querySelector('section[aria-label="等待跟进 / 阻塞项"] .task-focus-empty')?.textContent).toBe("当前分组暂无任务");
    expect(container.querySelector('section[aria-label="今日计划"] .task-focus-empty')?.textContent).toBe("当前分组暂无任务");

    // Collapse & restore sidebar cleanly.
    const collapseBtn = container.querySelector<HTMLButtonElement>(".task-nav-collapse-btn")!;
    expect(collapseBtn.getAttribute("aria-expanded")).toBe("true");
    await act(async () => collapseBtn.click());
    expect(container.querySelector(".task-module-sidebar")).toBeNull();
    await act(async () => collapseBtn.click());
    expect(container.querySelector(".task-module-sidebar")).not.toBeNull();

    // 4-segment control matches local benchmark: 今日聚焦 / 全部待办 / 等待跟进 / 已完成
    const segButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".task-status-segment > button"));
    expect(segButtons.map((b) => b.querySelector("span")?.textContent)).toEqual(["今日聚焦", "全部待办", "等待跟进", "已完成"]);
    expect(segButtons[0].classList.contains("active")).toBe(true);
    expect(segButtons[0].querySelector("small")?.textContent).toBe("1"); // only overdueCraftTask in focus initially
    expect(segButtons[1].querySelector("small")?.textContent).toBe("2"); // 2 open tasks
    expect(segButtons[2].querySelector("small")?.textContent).toBe("0"); // 0 waiting tasks
    expect(segButtons[3].querySelector("small")?.textContent).toBe("1"); // 1 completed task

    // Focus 3-tier sections render with overdue task in 到期与逾期承诺
    const dueSection = container.querySelector('section[aria-label="到期与逾期承诺"]')!;
    expect(dueSection.querySelectorAll(".task-row")).toHaveLength(1);
    expect(dueSection.querySelector(".task-row time.overdue")).not.toBeNull();
    expect(container.querySelector('section[aria-label="今日计划"]')?.querySelectorAll(".task-row")).toHaveLength(0);

    // Switch to 全部待办 -> both open tasks visible
    await act(async () => segButtons[1].click());
    expect(container.querySelectorAll(".task-row")).toHaveLength(2);

    // Switch to 已完成 -> only doneDidaTask visible
    await act(async () => segButtons[3].click());
    expect(container.querySelectorAll(".task-row")).toHaveLength(1);
    expect(container.querySelector(".task-row")?.textContent).toContain("归档历史接口记录");

    const board = container.querySelector<HTMLButtonElement>('button[aria-label="看板视图"]')!;
    await act(async () => board.click());
    expect(container.querySelectorAll(".task-focus-board article")).toHaveLength(1);
    expect(container.querySelector(".task-focus-board article")?.textContent).toContain("归档历史接口记录");
    await act(async () => segButtons[0].click());
    expect(container.querySelectorAll(".task-focus-board-col")).toHaveLength(3);
    expect(container.querySelector(".task-focus-board")?.textContent).not.toContain("归档历史接口记录");
  });

  it("supports manual today plan, waiting condition editor/recovery, local undo strip, and non-overlapping focus deduplication", async () => {
    const segButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".task-status-segment > button"));

    // Mark overdue task as planned today: it should stay only in 到期与逾期承诺 (deduped from 今日计划), while capacity counter becomes 今日 1/5
    const overdueTodayBtn = container.querySelector<HTMLButtonElement>(".task-row-today-btn")!;
    await act(async () => overdueTodayBtn.click());
    expect(container.querySelector(".task-today-capacity-pill")?.textContent).toContain("今日 1/5");
    expect(container.querySelector('section[aria-label="到期与逾期承诺"]')?.querySelectorAll(".task-row")).toHaveLength(1);
    expect(container.querySelector('section[aria-label="今日计划"]')?.querySelectorAll(".task-row")).toHaveLength(0);

    // Undo strip appears and can revert local change cleanly
    const undoBtn = container.querySelector<HTMLButtonElement>(".task-codex-undo-strip button")!;
    expect(undoBtn.textContent).toBe("撤销");
    await act(async () => undoBtn.click());
    expect(container.querySelector(".task-today-capacity-pill")?.textContent).toContain("今日 0/5");

    // Switch to 全部待办, add backlogObsidianTask to 今日计划, and mark overdueCraftTask as 等待跟进
    await act(async () => segButtons[1].click());
    const rows = Array.from(container.querySelectorAll<HTMLElement>(".task-row"));
    const obsRow = rows.find((r) => r.textContent?.includes("优化 SQLite 预加载逻辑"))!;
    await act(async () => obsRow.querySelector<HTMLButtonElement>(".task-row-today-btn")!.click());
    expect(container.querySelector(".task-today-capacity-pill")?.textContent).toContain("今日 1/5");

    // Open detail for overdueCraftTask and add waiting condition
    const craftRow = Array.from(container.querySelectorAll<HTMLElement>(".task-row")).find((r) => r.textContent?.includes("核对前舱线束防水等级"))!;
    await act(async () => craftRow.click());
    const waitTrigger = Array.from(container.querySelectorAll<HTMLButtonElement>(".task-detail-pill-row > button"))
      .find((b) => b.textContent?.includes("标记等待条件"))!;
    await act(async () => waitTrigger.click());

    const whoInput = container.querySelector<HTMLInputElement>('input[aria-label="等待对象"]')!;
    const condInput = container.querySelector<HTMLInputElement>('input[aria-label="等待条件或阻塞原因"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(whoInput, "李工");
      whoInput.dispatchEvent(new Event("input", { bubbles: true }));
      setter.call(condInput, "等供应商老化报告");
      condInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveWaitBtn = container.querySelector<HTMLButtonElement>(".task-waiting-editor-actions button.primary")!;
    await act(async () => saveWaitBtn.click());

    // Waiting count becomes 1; back in 今日聚焦, overdueCraftTask moves to 等待跟进 (no longer in 到期与逾期承诺), backlogObsidianTask is in 今日计划
    expect(segButtons[2].querySelector("small")?.textContent).toBe("1");
    await act(async () => segButtons[0].click());
    expect(container.querySelector('section[aria-label="到期与逾期承诺"]')?.querySelectorAll(".task-row")).toHaveLength(0);
    expect(container.querySelector('section[aria-label="今日计划"]')?.querySelectorAll(".task-row")).toHaveLength(1);
    expect(container.querySelector('section[aria-label="等待跟进 / 阻塞项"]')?.querySelectorAll(".task-row")).toHaveLength(1);
    expect(container.querySelector(".task-row-waiting-meta")?.textContent).toContain("等 李工 · 等供应商老化报告");

    // Recover waiting condition from detail summary card
    const recoverBtn = container.querySelector<HTMLButtonElement>(".task-waiting-summary-card button")!;
    await act(async () => recoverBtn.click());
    expect(segButtons[2].querySelector("small")?.textContent).toBe("0");
    expect(container.querySelector('section[aria-label="到期与逾期承诺"]')?.querySelectorAll(".task-row")).toHaveLength(1);

  });

  it("opens the assistant with an unfinished task snapshot and a proposed question", async () => {
    const open = vi.fn();
    const setPending = vi.fn();
    await act(async () => root.render(
      <AgentPanelContext.Provider value={open}>
        <AgentTextMaterialContext.Provider value={{ selection: null, clearSelection: vi.fn(), pending: null, setPending }}>
          <UnifiedTaskProvider><TaskWorkspace desktopSidebarVisible /></UnifiedTaskProvider>
        </AgentTextMaterialContext.Provider>
      </AgentPanelContext.Provider>,
    ));
    await act(async () => container.querySelector<HTMLButtonElement>(".task-ai-plan-trigger")!.click());
    expect(open).toHaveBeenCalledWith(null);
    expect(setPending).toHaveBeenCalledWith(expect.objectContaining({
      kind: "text",
      title: expect.stringContaining("2 项待办"),
      text: expect.stringContaining(overdueCraftTask.title),
      suggestedPrompt: expect.stringContaining("今日 3–5 项"),
    }));
    expect(setPending.mock.calls[0][0].text).not.toContain(doneDidaTask.title);
    expect(container.querySelector(".task-planning-panel")).toBeNull();
  });

  it("filters strictly by exact sourceDocumentFilter and clears cleanly", async () => {
    const onClearSourceDocumentFilter = vi.fn();
    await act(async () => {
      root.render(
        <UnifiedTaskProvider>
          <TaskWorkspace
            desktopSidebarVisible
            sourceDocumentFilter={{ provider: "craft", libraryId: "lib-craft", documentId: "doc-1", title: "线束验证" }}
            onClearSourceDocumentFilter={onClearSourceDocumentFilter}
          />
        </UnifiedTaskProvider>,
      );
    });

    expect(container.querySelectorAll(".task-row")).toHaveLength(1);
    expect(container.querySelector(".task-row")?.textContent).toContain("核对前舱线束防水等级");
    const docPill = Array.from(container.querySelectorAll<HTMLButtonElement>(".task-topbar-active-pill"))
      .find((btn) => btn.textContent?.includes("来源：线束验证"));
    expect(docPill).toBeDefined();

    await act(async () => docPill!.click());
    expect(onClearSourceDocumentFilter).toHaveBeenCalledTimes(1);
  });

  it("preserves selected task across scope/source switches and validates empty waiting form plus evidence filter", async () => {
    // Select overdueCraftTask in focus view
    const craftRow = container.querySelector<HTMLElement>(".task-row")!;
    await act(async () => craftRow.click());
    expect(container.querySelector(".task-preview-pane")).not.toBeNull();

    // Switch scope to 已完成 (where overdueCraftTask is not listed): detail stays on selected task because it is still accessible
    const segButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".task-status-segment > button"));
    await act(async () => segButtons[3].click());
    expect(container.querySelector(".task-preview-pane")?.textContent).toContain("核对前舱线束防水等级");

    // Empty waiting form shows inline error and does not silently close
    const waitTrigger = Array.from(container.querySelectorAll<HTMLButtonElement>(".task-detail-pill-row > button"))
      .find((b) => b.textContent?.includes("标记等待条件"))!;
    await act(async () => waitTrigger.click());
    const saveWaitBtn = container.querySelector<HTMLButtonElement>(".task-waiting-editor-actions button.primary")!;
    await act(async () => saveWaitBtn.click());
    expect(container.querySelector(".task-waiting-error")?.textContent).toContain("至少填写");
    expect(container.querySelector(".task-waiting-editor")).not.toBeNull();

    // Evidence filter keeps Craft/Obsidian tasks and excludes standalone Dida task
    await act(async () => segButtons[3].click()); // 已完成 has only doneDidaTask (unlinked dida)
    const evidenceBtn = container.querySelector<HTMLButtonElement>(".task-evidence-filter-btn")!;
    await act(async () => evidenceBtn.click());
    expect(container.querySelectorAll(".task-row")).toHaveLength(0);
    await act(async () => segButtons[1].click()); // 全部待办 has Craft + Obsidian (both have document evidence)
    expect(container.querySelectorAll(".task-row")).toHaveLength(2);

    // Compact layout toggle and overflow menu expose all secondary tools for narrow windows
    expect(container.querySelectorAll(".task-topbar-layout-toggle > button")).toHaveLength(2);
    const overflowMenuButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".workspace-secondary-menu div button"));
    expect(overflowMenuButtons.some((b) => b.textContent?.includes("表格视图"))).toBe(true);
    expect(overflowMenuButtons.some((b) => b.textContent?.includes("详情衬线体阅读"))).toBe(true);
    expect(overflowMenuButtons.some((b) => b.textContent?.includes("切换看板视图"))).toBe(true);
    expect(overflowMenuButtons.some((b) => b.textContent?.includes("收起右侧详情栏"))).toBe(true);
  });

  it("uses AppKeyboardScope to keep App window capture Esc from hiding Hub while search or more menu is open, restores focus, and preserves selection from compact detail", async () => {
    const hideWindowSpy = vi.fn();
    // Register capture listener on window BEFORE remounting TaskWorkspace to match real App.tsx listener order.
    const onAppCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isInsideKeyboardDialog(event.target)) return;
      hideWindowSpy();
    };
    window.addEventListener("keydown", onAppCaptureKeyDown, true);
    try {
      await act(async () => {
        root.unmount();
        root = createRoot(container);
        root.render(
          <UnifiedTaskProvider>
            <TaskWorkspace desktopSidebarVisible />
          </UnifiedTaskProvider>,
        );
      });

      // 1. Open search popover via trigger -> sets keyboard scope + focuses input immediately
      const searchTrigger = container.querySelector<HTMLButtonElement>(".task-topbar-search-trigger")!;
      const searchBox = container.querySelector<HTMLLabelElement>(".task-topbar-search")!;
      const searchInput = container.querySelector<HTMLInputElement>('.task-topbar-search input[aria-label="筛选任务"]')!;
      await act(async () => searchTrigger.click());
      expect(searchBox.classList.contains("expanded")).toBe(true);
      expect(searchBox.getAttribute("data-hub-keyboard-scope")).toBe("task-search");
      expect(searchBox.getAttribute("data-keyboard-open")).toBe("true");
      expect(searchTrigger.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).toBe(searchInput);

      // 2. Press Esc while search is open -> App capture listener sees isInsideKeyboardDialog=true (no hideWindow),
      //    TaskWorkspace closes search popover and restores focus to trigger.
      await act(async () => {
        searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(searchBox.classList.contains("expanded")).toBe(false);
      expect(searchBox.hasAttribute("data-hub-keyboard-scope")).toBe(false);
      expect(searchTrigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(searchTrigger);
      expect(hideWindowSpy).not.toHaveBeenCalled();

      // 3. Open more menu -> press Esc (even retargeted to body as WebView can do) -> no hideWindow, closes menu & focuses summary
      const moreMenu = container.querySelector<HTMLDetailsElement>(".workspace-secondary-menu")!;
      const moreSummary = moreMenu.querySelector<HTMLElement>("summary")!;
      await act(async () => {
        moreMenu.open = true;
        moreSummary.focus();
      });
      expect(moreMenu.getAttribute("data-hub-keyboard-scope")).toBe("task-more-menu");
      await act(async () => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(moreMenu.open).toBe(false);
      expect(document.activeElement).toBe(moreSummary);
      expect(hideWindowSpy).not.toHaveBeenCalled();

      // 3b. Wide desktop inline search (databaseSearchOpen=false): focus inline input directly, type query, press Esc ->
      //     protected by AppKeyboardScope (no hideWindow), preserves query & selection, blurs input without focusing hidden trigger.
      const craftRowBeforeInline = container.querySelector<HTMLElement>(".task-row")!;
      await act(async () => craftRowBeforeInline.click());
      expect(container.querySelector(".task-preview-pane")?.textContent).toContain("核对前舱线束防水等级");
      await act(async () => {
        searchInput.focus();
      });
      expect(searchBox.classList.contains("expanded")).toBe(false);
      expect(searchBox.getAttribute("data-hub-keyboard-scope")).toBe("task-search");
      expect(searchBox.getAttribute("data-keyboard-open")).toBe("true");
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
        setter?.call(searchInput, "防水");
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(searchInput.value).toBe("防水");
      await act(async () => {
        searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(hideWindowSpy).not.toHaveBeenCalled();
      expect(searchInput.value).toBe("防水");
      expect(document.activeElement).not.toBe(searchInput);
      expect(document.activeElement).not.toBe(searchTrigger);
      expect(searchBox.hasAttribute("data-hub-keyboard-scope")).toBe(false);
      expect(container.querySelector(".task-preview-pane")?.textContent).toContain("核对前舱线束防水等级");

      // 4. Once all local popovers are closed and focus is on body, global capture Esc reaches App hideWindow as expected
      await act(async () => {
        moreSummary.blur();
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(hideWindowSpy).toHaveBeenCalledTimes(1);

      // 5. Compact detail back button hides preview while keeping selected task intact; re-opening restores same task
      const craftRow = container.querySelector<HTMLElement>(".task-row")!;
      await act(async () => craftRow.click());
      expect(container.querySelector(".task-preview-pane")?.textContent).toContain("核对前舱线束防水等级");
      const backBtn = container.querySelector<HTMLButtonElement>(".task-compact-detail-back-btn")!;
      await act(async () => backBtn.click());
      expect(container.querySelector(".task-preview-pane")).toBeNull();

      // Re-open detail via overflow menu -> same task is still selected
      const openDetailBtn = Array.from(container.querySelectorAll<HTMLButtonElement>(".workspace-secondary-menu div button"))
        .find((b) => b.textContent?.includes("展开右侧详情栏"))!;
      await act(async () => openDetailBtn.click());
      expect(container.querySelector(".task-preview-pane")?.textContent).toContain("核对前舱线束防水等级");
    } finally {
      window.removeEventListener("keydown", onAppCaptureKeyDown, true);
    }
  });
});
