// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {expect, it, vi} from "vitest";
import {InsightDiscovery} from "./InsightDiscovery";
import {
  autoDiscoveryEnabled,
  dailyObservationLimit,
  setAutoDiscoveryEnabled,
  startInsightChangeMonitor,
} from "./InsightChangeMonitor";
import {
  InsightScopeSettingsDialog,
  insightScopeLabel,
  manualDiscoveryScope,
  readInsightSelection,
  selectedSearchScope,
} from "./InsightSearchScope";
import {flushUserProfileStorage, initializeUserProfileStorage, userProfileStorage, type UserProfileChange} from "./UserProfileStorage";
import type {useInsights} from "./useInsights";

const {invoke} = vi.hoisted(() => ({invoke: vi.fn()}));
vi.mock("@tauri-apps/api/core", () => ({invoke}));
vi.mock("@tauri-apps/api/event", () => ({listen: async () => () => {}}));

it("saves a manually chosen library and individual readings and prepares only the retained IDs", async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal("__TAURI_INTERNALS__", {invoke});
  const key = "hub.insights.search-scope.v1";
  const stored = new Map<string, string>();
  const choices = [
    {key: "bus", post: {text: "周六公交改道"}},
    {key: "market", post: {text: "周六菜市时间"}},
    {key: "library", post: {text: "周六图书馆开放"}},
  ];
  invoke.mockImplementation(async (command, payload) => {
    switch (command) {
      case "load_user_profile":
        return {contextId: "my-library", initialized: true, values: Object.fromEntries(stored)};
      case "save_user_profile_changes":
        expect(payload.contextId).toBe("my-library");
        for (const {key, value} of payload.changes as UserProfileChange[]) {
          if (value === null) stored.delete(key);
          else stored.set(key, value);
        }
        return;
      case "list_libraries": return [{id: "weekend", name: "周末计划", provider: "obsidian"}];
      case "list_collection_items": return {items: choices};
      case "agent_investigation":
        // Stop at the real native prepare boundary, before a model run.
        if (payload.args.action === "insightDiscoveryPrepare") throw Error("预备调用已记录");
        break;
    }
    throw Error("Unexpected command " + command);
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const data = {items: [], more: null, unresolved: null} as unknown as ReturnType<typeof useInsights>;
  const mount = (id: number) => act(async () => root.render(
    <InsightDiscovery key={id} data={data} intent={{question: "周六出门要注意什么？"}} onOpenWork={() => {}} onView={() => {}}/>,
  ));
  const button = (text: string) => {
    const match = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text);
    expect(match, text).toBeDefined();
    return match!;
  };
  async function openScope() {
    const trigger = [...host.querySelectorAll("button")].find(item => item.textContent?.startsWith("范围："))!;
    await act(async () => trigger.click());
    const reading = [...host.querySelectorAll("summary")].find(item => item.textContent?.startsWith("允许查阅的阅读条目"));
    await act(async () => reading!.click());
  }
  try {
    await initializeUserProfileStorage();
    await mount(1);
    await openScope();
    const library = () => host.querySelector<HTMLInputElement>('input[aria-label="允许查找 周末计划"]')!;
    const observe = () => host.querySelector<HTMLInputElement>(".idd-auto-setting input")!;
    expect(observe().disabled).toBe(true);
    await act(async () => library().click());
    expect(observe().checked).toBe(false);
    expect(observe().disabled).toBe(false);
    const query = host.querySelector<HTMLInputElement>('input[aria-label="查找阅读条目"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(query, " 周六 ");
      query.dispatchEvent(new Event("input", {bubbles: true}));
    });
    await act(async () => button("查找阅读条目").click());
    expect(invoke).toHaveBeenCalledWith("list_collection_items", {query: "周六", unreadOnly: false, offset: 0});
    await act(async () => button("周六公交改道").click());
    await act(async () => button("周六菜市时间").click());
    expect(button("周六公交改道").disabled).toBe(true);
    const market = [...host.querySelectorAll("p")].find(row => row.textContent?.includes("周六菜市时间"));
    await act(async () => market!.querySelector("button")!.click());
    await flushUserProfileStorage();
    expect(JSON.parse(stored.get(key)!)).toEqual({
      libraries: [{id: "weekend", name: "周末计划"}], readings: [{id: "bus", name: "周六公交改道"}],
    });
    expect(localStorage.getItem(key)).toBeNull();
    await mount(2);
    await openScope();
    expect(library().checked).toBe(true);
    expect(host.textContent).toContain("周六公交改道");
    expect(host.textContent).not.toContain("周六菜市时间");
    expect(host.textContent).not.toContain("周六图书馆开放");
    await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="关闭对话框"]')!.click());
    expect(host.textContent).toContain("已限定 1 个库、1 条阅读");
    await act(async () => button("提问").click());
    expect(invoke).toHaveBeenCalledWith("agent_investigation", {args: expect.objectContaining({
      action: "insightDiscoveryPrepare", notes: [], searchScope: {libraryIds: ["weekend"], readingItemKeys: ["bus"]},
    })});
  } finally {
    await act(async () => root.unmount());
    await flushUserProfileStorage();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("edits and persists dailyObservationLimit while distinguishing closed, backlog, retrying and isolated states", async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal("__TAURI_INTERNALS__", {invoke});
  const stored = new Map<string, string>();
  invoke.mockReset();
  invoke.mockImplementation(async (command, payload) => {
    switch (command) {
      case "load_user_profile":
        return {contextId: "my-library", initialized: true, values: Object.fromEntries(stored)};
      case "save_user_profile_changes":
        for (const {key, value} of payload.changes as UserProfileChange[]) {
          if (value === null) stored.delete(key);
          else stored.set(key, value);
        }
        return;
      case "list_libraries":
        return [{id: "weekend", name: "周末计划", provider: "obsidian"}];
    }
    throw Error("Unexpected command " + command);
  });
  const host = document.createElement("div");
  document.body.append(host);
  let root = createRoot(host);
  const setInput = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", {bubbles: true}));
  };
  const button = (text: string) => {
    const match = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text);
    expect(match, text).toBeDefined();
    return match!;
  };
  try {
    await initializeUserProfileStorage();
    userProfileStorage.clear();
    await flushUserProfileStorage();

    await act(async () => root.render(<InsightScopeSettingsDialog onClose={() => {}}/>));
    // Closed state shown explicitly when off
    const statusPanel = () => host.querySelector('[aria-label="自动观察状态"]')!;
    expect(statusPanel().textContent).toContain("已关闭");
    const limitInput = () => host.querySelector<HTMLInputElement>('input[aria-label="每日自动调查上限"]')!;
    expect(limitInput().value).toBe("30");

    // Rejects invalid input without overwriting
    await act(async () => setInput(limitInput(), "0"));
    await act(async () => button("保存上限").click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("正整数");
    expect(dailyObservationLimit()).toBe(30);

    // Accepts valid positive integer, persists to userProfileStorage, and reads back across remount
    await act(async () => setInput(limitInput(), "12"));
    await act(async () => button("保存上限").click());
    await flushUserProfileStorage();
    expect(dailyObservationLimit()).toBe(12);
    expect(stored.get("hub.insights.auto-discover.daily-limit.v1")).toBe("12");

    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<InsightScopeSettingsDialog onClose={() => {}}/>));
    expect(limitInput().value).toBe("12");

    // Enable library + auto-observation and seed backlog + retrying + isolated states simultaneously
    const scopeKey = JSON.stringify([["weekend"], []]);
    await act(async () => {
      userProfileStorage.setItem("hub.insights.search-scope.v1", JSON.stringify({
        libraries: [{id: "weekend", name: "周末计划"}],
        readings: [],
      }));
      setAutoDiscoveryEnabled(true);
      userProfileStorage.setItem("hub.insights.auto-discover.progress.v1", JSON.stringify({
        scope: scopeKey,
        checkpoint: "cp-1",
        remaining: 3,
        more: true,
        pending: {
          operationId: "op-retry",
          changes: [{kind: "changed", locator: {kind: "note", libraryId: "weekend", documentId: "doc", pageId: null}}],
          failures: 1,
          retryAt: Date.now() + 60_000,
          retryReason: "transient",
        },
      }));
      userProfileStorage.setItem("hub.insights.auto-discover.isolated.v1.op-iso", JSON.stringify({
        scope: scopeKey,
        batch: {
          operationId: "op-iso",
          failures: 3,
          changes: [{kind: "changed", locator: {kind: "note", libraryId: "weekend", documentId: "other", pageId: null}}],
        },
      }));
      await flushUserProfileStorage();
    });
    expect(statusPanel().textContent).toContain("待重试");
    expect(statusPanel().textContent).toContain("另有 3 条未拉取变化");
    expect(statusPanel().textContent).toContain("临时失败退避（已重试 1 次）");
    expect(statusPanel().textContent).toContain("1 批（需人工核对后重试）");

    // Closing auto-observation clearly switches status back to 已关闭
    await act(async () => { setAutoDiscoveryEnabled(false); });
    expect(statusPanel().textContent).toContain("已关闭");
    expect(statusPanel().textContent).not.toContain("另有 3 条未拉取变化");
  } finally {
    await act(async () => root.unmount());
    await flushUserProfileStorage();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("authorizes future reading collections per source with cancel zero-write, no manual expansion, and full revoke", async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal("__TAURI_INTERNALS__", {invoke});
  const scopePrefKey = "hub.insights.search-scope.v1";
  const stored = new Map<string, string>([
    [scopePrefKey, JSON.stringify({
      libraries: [{id: "weekend", name: "周末计划"}],
      readings: [{id: "bus", name: "周六公交改道"}],
    })],
  ]);
  const revokedWorks: string[] = [];
  invoke.mockReset();
  invoke.mockImplementation(async (command, payload) => {
    switch (command) {
      case "load_user_profile":
        return {contextId: "my-library", initialized: true, values: Object.fromEntries(stored)};
      case "save_user_profile_changes":
        for (const {key, value} of payload.changes as UserProfileChange[]) {
          if (value === null) stored.delete(key);
          else stored.set(key, value);
        }
        return;
      case "list_libraries":
        return [{id: "weekend", name: "周末计划", provider: "obsidian"}];
      case "reading_collection_overview":
        expect(payload).toEqual({source: "all"});
        return {
          sources: [
            {id: "bookmarks", count: 14, connected: true, canResume: false, status: ""},
            {id: "dida", count: 0, connected: false, canResume: false, status: ""},
          ],
        };
      case "list_collection_items":
        expect(payload).toMatchObject({source: "bookmarks", filters: {observationBaseline: true}});
        return {
          baselineKeys: Array.from({length: 135}, (_, index) => "historical-" + index),
        };
      case "agent_investigation":
        if (payload.args.action === "revoke") {
          revokedWorks.push(payload.args.id);
          return {work: {id: payload.args.id, state: "revoked"}};
        }
        break;
    }
    throw Error("Unexpected command " + command);
  });

  const host = document.createElement("div");
  document.body.append(host);
  let root = createRoot(host);
  const button = (text: string) => {
    const match = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text);
    expect(match, text).toBeDefined();
    return match!;
  };
  try {
    await initializeUserProfileStorage();
    userProfileStorage.setItem(scopePrefKey, stored.get(scopePrefKey)!);
    await flushUserProfileStorage();

    await act(async () => root.render(<InsightScopeSettingsDialog onClose={() => {}}/>));
    const sourceDetails = [...host.querySelectorAll("details")].find(el =>
      el.querySelector("summary")?.textContent?.startsWith("按来源观察今后新增收藏"))!;
    await act(async () => {
      sourceDetails.open = true;
      sourceDetails.dispatchEvent(new Event("toggle"));
    });
    await vi.waitFor(() => expect(host.textContent).toContain("X 书签"));
    // Disconnected source cannot be authorized
    const didaRow = [...host.querySelectorAll(".idd-reading-sources-list li")].find(li => li.textContent?.includes("滴答稍后读"))!;
    expect(didaRow.querySelector("button")!.disabled).toBe(true);

    // 1) Open confirm & Cancel -> ZERO writes and ZERO baseline fetch
    const bmRow = [...host.querySelectorAll(".idd-reading-sources-list li")].find(li => li.textContent?.includes("X 书签"))!;
    await act(async () => bmRow.querySelector("button")!.click());
    expect(host.querySelector('[aria-label="确认按来源授权今后新增阅读收藏"]')?.textContent).toContain("不会被回溯读取");
    await act(async () => button("取消").click());
    expect(host.querySelector('[aria-label="确认按来源授权今后新增阅读收藏"]')).toBeNull();
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "list_collection_items")).toHaveLength(0);
    expect(JSON.parse(stored.get(scopePrefKey)!)).toEqual({
      libraries: [{id: "weekend", name: "周末计划"}],
      readings: [{id: "bus", name: "周六公交改道"}],
    });

    // 2) Confirm authorization -> captures baselineKeys, persists, never expands manualDiscoveryScope
    await act(async () => bmRow.querySelector("button")!.click());
    await act(async () => button("确认授权今后新增").click());
    await flushUserProfileStorage();
    const saved = JSON.parse(stored.get(scopePrefKey)!);
    expect(saved.libraries).toEqual([{id: "weekend", name: "周末计划"}]);
    expect(saved.readings).toEqual([{id: "bus", name: "周六公交改道"}]);
    expect(saved.readingSources).toEqual([
      expect.objectContaining({
        id: "bookmarks",
        name: "X 书签",
        authorizedAt: expect.any(Number),
        baselineKeys: Array.from({length: 135}, (_, index) => "historical-" + index),
      }),
    ]);
    // Manual discovery scope must NOT expand with readingSources or historical-1
    expect(manualDiscoveryScope()).toEqual({
      searchScope: {libraryIds: ["weekend"], readingItemKeys: ["bus"]},
    });

    // 3) Remount verifies read-back persistence and Revoke triggers work revocation without touching existing grants
    userProfileStorage.setItem("hub.insights.auto-discover.reading-source-works.v1", JSON.stringify([
      {workId: "work-bm-1", sourceId: "bookmarks", itemKey: "new-item-1"},
      {workId: "work-tg-1", sourceId: "telegram", itemKey: "tg-item-1"},
    ]));
    await flushUserProfileStorage();
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<InsightScopeSettingsDialog onClose={() => {}}/>));
    expect(host.textContent).toContain("已授权观察今后新增的阅读来源（1）");
    await act(async () => button("撤回 X 书签 授权").click());
    await flushUserProfileStorage();

    expect(revokedWorks).toEqual(["work-bm-1"]);
    expect(JSON.parse(stored.get(scopePrefKey)!)).toEqual({
      libraries: [{id: "weekend", name: "周末计划"}],
      readings: [{id: "bus", name: "周六公交改道"}],
    });
    expect(JSON.parse(userProfileStorage.getItem("hub.insights.auto-discover.reading-source-works.v1")!)).toEqual([
      {workId: "work-tg-1", sourceId: "telegram", itemKey: "tg-item-1"},
    ]);
  } finally {
    await act(async () => root.unmount());
    await flushUserProfileStorage();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("selects, previews/cancels, persists and removes exact notePages with duplicate library disambiguation without falling back to all-library auto-observation", async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal("__TAURI_INTERNALS__", {invoke});
  const scopePrefKey = "hub.insights.search-scope.v1";
  const stored = new Map<string, string>();
  const revokedWorks: string[] = [];
  const materialsCalls: unknown[] = [];
  const insightChangesCalls: unknown[] = [];
  const notesCatalog = [
    {
      locator: {kind: "note", libraryId: "lib-alpha", documentId: "doc-plan", pageId: null},
      title: "季度计划",
      path: "工作/季度计划.md",
      libraryName: "工作笔记",
    },
    {
      locator: {kind: "note", libraryId: "lib-beta", documentId: "doc-plan", pageId: "sub-2"},
      title: "季度计划（子页）",
      path: "项目/季度计划",
      libraryName: "工作笔记",
    },
  ];
  invoke.mockReset();
  invoke.mockImplementation(async (command, payload) => {
    switch (command) {
      case "load_user_profile":
        return {contextId: "my-library", initialized: true, values: Object.fromEntries(stored)};
      case "save_user_profile_changes":
        for (const {key, value} of payload.changes as UserProfileChange[]) {
          if (value === null) stored.delete(key);
          else stored.set(key, value);
        }
        return;
      case "list_libraries":
        return [
          {id: "lib-alpha", name: "工作笔记", provider: "obsidian"},
          {id: "lib-beta", name: "工作笔记", provider: "craft"},
        ];
      case "agent_investigation":
        if (payload.args.action === "materials") {
          materialsCalls.push(payload.args.query);
          return {notes: notesCatalog, total: notesCatalog.length, nextOffset: null, snapshot: "snap-1"};
        }
        if (payload.args.action === "revoke") {
          revokedWorks.push(payload.args.id);
          return {work: {id: payload.args.id, state: "revoked"}};
        }
        if (payload.args.action === "insightChanges") {
          insightChangesCalls.push(payload.args.searchScope);
          return {checkpoint: "cp-1", baseline: true, changes: [], remaining: 0};
        }
        if (payload.args.action === "status") {
          return {work: {id: payload.args.id}, lifecycle: {}};
        }
        break;
    }
    throw Error("Unexpected command " + command);
  });

  const host = document.createElement("div");
  document.body.append(host);
  let root = createRoot(host);
  const button = (text: string) => {
    const match = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text);
    expect(match, text).toBeDefined();
    return match!;
  };
  const openNotePicker = async () => {
    const noteDetails = [...host.querySelectorAll(".idd-note-pages details")][0] as HTMLDetailsElement;
    await act(async () => {
      noteDetails.open = true;
      noteDetails.dispatchEvent(new Event("toggle"));
    });
    await vi.waitFor(() => expect(host.textContent).toContain("季度计划（子页）"));
  };
  try {
    await initializeUserProfileStorage();
    userProfileStorage.clear();
    await flushUserProfileStorage();

    await act(async () => root.render(<InsightScopeSettingsDialog onClose={() => {}}/>));
    await openNotePicker();

    // Reuses authorized materials finder with searchLibraryName enabled
    expect(materialsCalls[0]).toMatchObject({searchLibraryName: true});
    // Disambiguates duplicate library names with libraryId and shows path + subpage
    expect(host.textContent).toContain("工作笔记（lib-alpha） · 工作/季度计划.md");
    expect(host.textContent).toContain("工作笔记（lib-beta） · 项目/季度计划 · 页面 sub-2");

    // 1) Select and CANCEL -> zero write to storage
    const checkboxes = () => [...host.querySelectorAll<HTMLInputElement>('.idd-note-pages-picker input[type="checkbox"]')];
    await act(async () => checkboxes()[0].click());
    const confirmBox = () => host.querySelector('[aria-label="确认单篇笔记范围"]');
    expect(confirmBox()?.textContent).toContain("工作笔记（lib-alpha） · 工作/季度计划.md");
    expect(confirmBox()?.textContent).toContain("不授权任何整库");
    await act(async () => button("取消").click());
    expect(confirmBox()).toBeNull();
    await flushUserProfileStorage();
    expect(stored.has(scopePrefKey)).toBe(false);

    // 2) Select BOTH exact notePages (root doc + Craft subpage) and CONFIRM
    await act(async () => checkboxes()[0].click());
    await act(async () => checkboxes()[1].click());
    await act(async () => button("确认加入范围").click());
    await flushUserProfileStorage();

    const saved = JSON.parse(stored.get(scopePrefKey)!);
    expect(saved.libraries).toEqual([]);
    expect(saved.readings).toEqual([]);
    expect(saved.notePages).toEqual([
      {kind: "note", libraryId: "lib-alpha", documentId: "doc-plan", pageId: null},
      {kind: "note", libraryId: "lib-beta", documentId: "doc-plan", pageId: "sub-2"},
    ]);
    // Manual discovery scope carries exact notePages with ZERO libraryIds expansion
    expect(manualDiscoveryScope()).toEqual({
      searchScope: {
        libraryIds: [],
        readingItemKeys: [],
        notePages: [
          {kind: "note", libraryId: "lib-alpha", documentId: "doc-plan", pageId: null},
          {kind: "note", libraryId: "lib-beta", documentId: "doc-plan", pageId: "sub-2"},
        ],
      },
    });
    expect(insightScopeLabel(readInsightSelection())).toBe("已限定 2 篇单篇笔记");

    // 3) Reopen persistence + enable auto-observation on notePages only
    const observeCheckbox = () => host.querySelector<HTMLInputElement>(".idd-auto-setting input")!;
    expect(observeCheckbox().disabled).toBe(false);
    await act(async () => observeCheckbox().click());
    expect(autoDiscoveryEnabled()).toBe(true);
    await flushUserProfileStorage();

    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<InsightScopeSettingsDialog onClose={() => {}}/>));
    await vi.waitFor(() => expect(host.textContent).toContain("已授权的单篇笔记（2）"));
    expect(host.textContent).toContain("工作笔记（lib-alpha） · 工作/季度计划.md");
    expect(host.textContent).toContain("工作笔记（lib-beta） · 项目/季度计划 · 页面 sub-2");
    expect(host.textContent).toContain("仅授权此单篇");
    expect(observeCheckbox().checked).toBe(true);

    // 4) Seed static pending work + isolated batch for first note, remove first note -> revokes & keeps 2nd note
    userProfileStorage.setItem("hub.insights.auto-discover.progress.v1", JSON.stringify({
      scope: "s",
      pending: {
        operationId: "op-note-1",
        workId: "work-note-1",
        changes: [{kind: "updated", locator: {kind: "note", libraryId: "lib-alpha", documentId: "doc-plan", pageId: null}}],
      },
    }));
    userProfileStorage.setItem("hub.insights.auto-discover.isolated.v1.op-iso-note", JSON.stringify({
      scope: "s",
      batch: {
        operationId: "op-iso-note",
        workId: "work-note-iso",
        changes: [{kind: "updated", locator: {kind: "note", libraryId: "lib-alpha", documentId: "doc-plan", pageId: null}}],
      },
    }));
    await flushUserProfileStorage();

    const removeAlpha = host.querySelector<HTMLButtonElement>('button[aria-label*="lib-alpha"]')!;
    await act(async () => removeAlpha.click());
    await flushUserProfileStorage();
    expect(new Set(revokedWorks)).toEqual(new Set(["work-note-1", "work-note-iso"]));
    expect(userProfileStorage.getItem("hub.insights.auto-discover.isolated.v1.op-iso-note")).toBeNull();
    expect(autoDiscoveryEnabled()).toBe(true);
    expect(host.textContent).toContain("已授权的单篇笔记（1）");

    // 5) Remove the LAST note page -> turns OFF auto-observation and NEVER falls back to all-library observation
    const stopMonitor = startInsightChangeMonitor(
      () => selectedSearchScope(readInsightSelection()),
      () => readInsightSelection().readingSources ?? [],
    );
    try {
      const removeBeta = host.querySelector<HTMLButtonElement>('button[aria-label*="lib-beta"]')!;
      await act(async () => removeBeta.click());
      await flushUserProfileStorage();

      expect(autoDiscoveryEnabled()).toBe(false);
      expect(observeCheckbox().checked).toBe(false);
      expect(observeCheckbox().disabled).toBe(true);
      expect(host.querySelector('[aria-label="自动观察状态"]')?.textContent).toContain("已关闭（未选范围）");
      expect(host.textContent).toContain("不会回退到全库自动观察");
      expect(JSON.parse(stored.get(scopePrefKey)!)).toEqual({libraries: [], readings: []});
      expect(insightChangesCalls).toEqual([]);
    } finally {
      stopMonitor();
    }
  } finally {
    await act(async () => root.unmount());
    await flushUserProfileStorage();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("displays truthful mixed-source permissions and leaves reading-source batches untouched for reading-scope-successors", async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal("__TAURI_INTERNALS__", {invoke});
  const scopePrefKey = "hub.insights.search-scope.v1";
  const revokedWorks: string[] = [];
  const stored = new Map<string, string>([
    [scopePrefKey, JSON.stringify({
      libraries: [{id: "lib-a", name: "研究库"}],
      readings: [{id: "read-1", name: "周末攻略"}],
      notePages: [
        {kind: "note", libraryId: "lib-a", documentId: "doc-in-a", pageId: null},
        {kind: "note", libraryId: "lib-b", documentId: "doc-in-b", pageId: "p-3"},
      ],
      notePageLabels: {
        [JSON.stringify(["lib-a", "doc-in-a", null])]: {title: "库内笔记", path: "研究/库内笔记.md", libraryName: "研究库"},
        [JSON.stringify(["lib-b", "doc-in-b", "p-3"])]: {title: "单篇子页", path: "其他/单篇子页", libraryName: "其他库"},
      },
      readingSources: [{id: "bookmarks", name: "X 书签", authorizedAt: 1700000000000, baselineVersion: 2}],
    })],
  ]);
  invoke.mockReset();
  invoke.mockImplementation(async (command, payload) => {
    switch (command) {
      case "load_user_profile":
        return {contextId: "my-library", initialized: true, values: Object.fromEntries(stored)};
      case "save_user_profile_changes":
        for (const {key, value} of payload.changes as UserProfileChange[]) {
          if (value === null) stored.delete(key);
          else stored.set(key, value);
        }
        return;
      case "list_libraries":
        return [
          {id: "lib-a", name: "研究库", provider: "obsidian"},
          {id: "lib-b", name: "其他库", provider: "craft"},
        ];
      case "agent_investigation":
        if (payload.args.action === "revoke") {
          revokedWorks.push(payload.args.id);
          return {work: {id: payload.args.id, state: "revoked"}};
        }
        break;
    }
    throw Error("Unexpected command " + command);
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await initializeUserProfileStorage();
    userProfileStorage.setItem(scopePrefKey, stored.get(scopePrefKey)!);
    // Seed a reading-source pending batch so we verify removing a note does NOT directly revoke/delete reading-source state
    userProfileStorage.setItem("hub.insights.auto-discover.progress.v1", JSON.stringify({
      scope: JSON.stringify([["lib-a"], ["read-1"], [JSON.stringify(["lib-a", "doc-in-a", null]), JSON.stringify(["lib-b", "doc-in-b", "p-3"])], {readingSources: [["bookmarks", 1700000000000]]}]),
      pending: {
        operationId: "op-reading-live",
        workId: "work-reading-live",
        readingSourceId: "bookmarks",
        readingItemKey: "new-bm-1",
        changes: [{kind: "added", locator: {kind: "reading", itemKey: "new-bm-1"}}],
      },
    }));
    await flushUserProfileStorage();

    await act(async () => root.render(<InsightScopeSettingsDialog onClose={() => {}}/>));
    await vi.waitFor(() => expect(host.textContent).toContain("库内笔记（已在已选整库中）"));

    // Truthful mixed-source permission display
    const permBox = host.querySelector('[aria-label="当前生效权限"]')!;
    expect(permBox.textContent).toContain("1 个整库、2 篇单篇笔记、1 条单条阅读（不含按来源订阅的 1 个阅读来源）");
    expect(permBox.textContent).toContain("1 个整库、2 篇单篇笔记（精确到所选单篇，不扩大到未选整库）、1 条单条阅读、1 个阅读来源（仅今后新增，不回溯历史）");
    expect(host.textContent).toContain("单篇子页（仅授权此单篇）");
    expect(insightScopeLabel(readInsightSelection())).toBe("已限定 1 个库、2 篇单篇笔记、1 条阅读 · 自动观察 1 个阅读来源(仅今后新增)");

    // Manual discovery scope excludes readingSources and excludes lib-b from libraryIds
    expect(manualDiscoveryScope()).toEqual({
      searchScope: {
        libraryIds: ["lib-a"],
        readingItemKeys: ["read-1"],
        notePages: [
          {kind: "note", libraryId: "lib-a", documentId: "doc-in-a", pageId: null},
          {kind: "note", libraryId: "lib-b", documentId: "doc-in-b", pageId: "p-3"},
        ],
      },
    });

    // Removing noteInB does NOT directly revoke the active reading-source work (leaving reading-scope-successors in control)
    const removeB = host.querySelector<HTMLButtonElement>('button[aria-label*="单篇子页"]')!;
    await act(async () => removeB.click());
    await flushUserProfileStorage();
    expect(revokedWorks).toEqual([]);
    expect(JSON.parse(stored.get(scopePrefKey)!).notePages).toEqual([
      {kind: "note", libraryId: "lib-a", documentId: "doc-in-a", pageId: null},
    ]);
    expect(JSON.parse(stored.get(scopePrefKey)!).readingSources).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    await flushUserProfileStorage();
    host.remove();
    vi.unstubAllGlobals();
  }
});
