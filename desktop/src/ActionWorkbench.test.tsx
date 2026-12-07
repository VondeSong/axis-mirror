// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { archiveAction } from "./ActionJournal";
import { resetCodexSuiteForTests } from "./CodexSuite";
import { HARVEST_RULE_VERSION, groupsFor, emptyMeta, identity, write, read, type ActionMeta } from "./ActionState";
import {
  detectMeasurementConflicts,
  extractClues,
  generate,
  isReferenceMaterial,
  matchExisting,
  parseWaitFromText,
  queryMaterials,
  type Material,
} from "./ActionEvidence";
import { runtimeCapabilities } from "./RuntimePlatform";
import { ActionHarvester } from "./ActionHarvester";
import { ActionDetail } from "./ActionDetail";
import { ActionEodReview, ActionTodayPlan } from "./ActionTodayPlan";
import { Materials, assembleMaterials } from "./ActionMaterials";
import type { SearchResult } from "./SearchTypes";
import { ActionTopic } from "./ActionTopic";
import { TaskWorkspace } from "./ActionWorkspace";
import type { LibrarySummary } from "./SearchTypes";
import type { UnifiedTask } from "./TaskWorkspacePresentation";
import type { QuickJournalItem } from "./JournalRecords";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./QuickJournal", () => ({ QuickJournalCard: () => null }));
const profile = vi.hoisted(() => new Map<string, string>());
const flush = vi.hoisted(() => vi.fn(async () => {}));
const dashboard = vi.hoisted(() => ({ tasks: [] as UnifiedTask[], loading: false, ready: true }));
vi.mock("./UnifiedTaskData", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./UnifiedTaskData")>()),
  useUnifiedTasks: () => ({
    dashboard: { tasks: dashboard.tasks },
    loading: dashboard.loading,
    ready: dashboard.ready,
    refresh: async () => {},
    taskBusyIds: new Set(),
    taskStatusTargets: new Map(),
  }),
}));
vi.mock("./UserProfileStorage", () => ({
  userProfileStorage: {
    getItem: (k: string) => profile.get(k) ?? null,
    setItem: (k: string, v: string) => profile.set(k, v),
    flush: async () => {},
  },
  userProfileKeys: (prefix: string) => [...profile.keys()].filter((k) => k.startsWith(prefix)),
  flushUserProfileStorage: flush,
}));
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetCodexSuiteForTests();
  vi.unstubAllGlobals();
});
async function render(node: ReactNode) {
  await act(async () => root.render(node));
}
const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes(label))!;
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
};
const day = "2026-11-25";
const t = {
  id: "hub",
  provider: "dida365",
  libraryId: "lib",
  libraryName: "工作",
  documentId: "a",
  sourceId: "a",
  documentTitle: "T29",
  collectionId: "project",
  title: "验证管夹改为 120mm 后的安装间距",
  status: "open",
  completed: false,
  isProject: false,
  tags: [],
  sourceRefs: [],
  isAllDay: true,
  contentRevision: "rev",
  syncState: "unlinked",
} as unknown as UnifiedTask;
const journal: QuickJournalItem = {
  libraryId: "notes",
  applied: false,
  uploaded: false,
  path: "",
  namespace: "",
  record: { version: 1, id: "record", date: day, text: "待确认：管夹改为 120mm 后的安装间距", attachments: [] },
  body: "待确认：管夹改为 120mm 后的安装间距",
};
const wait = { id: "one", who: "结构组", what: "支架数模", review: day, blocking: true };
const parallel = { id: "two", who: "供应商", what: "耐温报告", review: "2026-11-28", blocking: false };
const defaultSuiteSnapshot = {
  settings: { provider: "codex" as const, model: "gpt-5.3-codex", reasoningEffort: "medium", fast: false, maxConcurrent: 2 },
  jobs: [],
  revision: 1,
};
beforeEach(() => {
  resetCodexSuiteForTests();
  profile.clear();
  flush.mockReset();
  flush.mockResolvedValue(undefined);
  dashboard.tasks = [];
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "list_quick_journal") return { items: [], error: "" };
    if (command === "get_quick_journal_settings") return { settings: { libraryId: "notes" } };
    if (command === "model_runtime") return defaultSuiteSnapshot;
    return [];
  });
});

const dida = { id: "lib", name: "滴答清单", provider: "dida365" } as LibrarySummary;
const workbenchAction = (params: unknown) => (params as { args?: { action?: string } } | undefined)?.args?.action;

describe("行动工作台", () => {
  it("手机采纳后先显示确认清单和回执，点击后打开回读的任务", async () => {
    const previousMobile = runtimeCapabilities.mobile;
    runtimeCapabilities.mobile = true;
    try {
      const selected = vi.fn();
      const created = {...t, id: "receipt-target", sourceId: "receipt-target", collectionName: "工作清单"};
      vi.mocked(invoke).mockImplementation(async (_, params) =>
        workbenchAction(params) === "createTask" ? {state: "confirmed", task: created} : []);
      await render(<ActionHarvester tasks={[]} journals={[journal]} scope={null} libraries={[dida]} day={day}
        onUpdate={async () => {}} onRefresh={async () => {}} onSelect={selected} revision={0}/>);
      await click(button("行动捕手"));
      await click(host.querySelector<HTMLButtonElement>(".bw-clue-row")!);
      await click(button("＋ 采纳到待办"));
      await click(button("确认采纳到待办"));
      const receipt = host.querySelector('[aria-label="处理回执"]');
      expect(receipt?.textContent).toContain(created.collectionName);
      expect(selected).not.toHaveBeenCalled();
      await click(button("打开对应任务"));
      expect(selected).toHaveBeenCalledWith(created);
    } finally {
      runtimeCapabilities.mobile = previousMobile;
    }
  });

  it("自动扫描能把第 40 项后的同名任务交给模型，回到候选卡仍由用户选择清单", async () => {
    vi.useFakeTimers();
    const first = { ...t, id: "first", sourceId: "first", documentId: "first", title: "华通报价", collectionName: "第一轮" };
    const second = { ...first, id: "second", sourceId: "second", documentId: "second", collectionName: "第二轮" };
    const others = Array.from({ length: 45 }, (_, i) => ({
      ...t, id: String(i), sourceId: String(i), documentTitle: "日常", title: "阅读书目",
    }));
    let provided: string[] = [];
    const quote = "华通报价改到周五。";
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (workbenchAction(params) === "workbenchDocuments") return [{
        id: "doc:feishu:meeting", unitId: "doc:feishu:meeting", documentId: "meeting", spaceId: "feishu",
        provider: "feishu", title: "采购周会", path: "项目/采购", contentHash: "h", snippet: quote,
      }];
      if (workbenchAction(params) === "workbenchModel") {
        const { memory } = (params as { args: { memory: { activeTasks: Array<{ id: string }> } } }).args;
        provided = memory.activeTasks.map(task => task.id);
        return { ruleVersion: HARVEST_RULE_VERSION, items: [{
          source: "1", text: "核对本次改期", quote, verdict: "action", relatedTaskId: identity(first),
        }] };
      }
      return [];
    });
    try {
      await render(<ActionHarvester tasks={[...others, first, second]} journals={[]} scope={null} libraries={[dida]}
        day={day} revision={0} onUpdate={async () => {}} onRefresh={async () => {}} onSelect={() => {}} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(provided.sort()).toEqual([identity(first), identity(second)].sort());
      await click(button("行动捕手 · 1 条"));
      await click(button("发现 2 项相似任务"));
      const select = host.querySelector<HTMLSelectElement>("select[aria-label='关联已有任务']")!;
      expect(select.value).toBe("");
      expect(select.textContent).toContain("第一轮");
      expect(select.textContent).toContain("第二轮");
    } finally {
      vi.useRealTimers();
    }
  });
  it("周五记录的下周一回看是三天后，未写日期保留空白", () => {
    expect(parseWaitFromText("下周一回看报价", "2026-11-27").review).toBe("2026-11-30");
    expect(parseWaitFromText("本周五回看报价", "2026-11-27").review).toBe("2026-11-27");
    expect(parseWaitFromText("等供应商补报告", "2026-11-27").review).toBe("");
  });
  it("采纳未约日期的等待项，保存后不进入今日催办", async () => {
    const body = "- [ ] 等供应商补发报告";
    const source = { ...journal, body, record: { ...journal.record, text: body } };
    let saved = emptyMeta();
    vi.mocked(invoke).mockImplementation(async (_command, params) =>
      workbenchAction(params) === "createTask" ? { state: "confirmed", task: t } : []);
    await render(<ActionHarvester tasks={[]} journals={[source]} scope={null} libraries={[dida]} day={day}
      onUpdate={async (_task, change) => { saved = change(saved); }} onSelect={() => {}}
      onRefresh={async () => {}} revision={0} />);
    await click(button("行动捕手"));
    await click(button("设为等待"));
    const form = host.querySelector<HTMLFormElement>(".aw-clue-drawer")!;
    const date = form.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(date.value).toBe("");
    expect(date.required).toBe(false);
    await act(async () => form.requestSubmit());
    expect(saved.waits).toHaveLength(1);
    expect(saved.waits[0].review).toBe("");
    expect(groupsFor([t], () => saved, day).due).toHaveLength(0);
  });
  it("切换到单库后快速新建只写当前库", async () => {
    const libraries = [dida, { ...dida, id: "second", name: "第二库" }];
    const writes: string[] = [];
    vi.mocked(invoke).mockImplementation(async (cmd, params) => {
      if (workbenchAction(params) === "createTask") {
        writes.push((params as { args: { libraryId: string } }).args.libraryId);
        return { state: "confirmed", task: { ...t, libraryId: "second" } };
      }
      if (cmd === "list_quick_journal") return { items: [] };
      return [];
    });
    await render(<TaskWorkspace libraries={libraries} desktopSidebarVisible />);
    const select = host.querySelector<HTMLSelectElement>('[aria-label="新建目标资料库"]')!;
    await act(async () => { select.value = dida.id; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await render(<TaskWorkspace libraries={libraries} selectedLibraryIds={["second"]} desktopSidebarVisible />);
    const input = host.querySelector<HTMLInputElement>('[aria-label="新建行动"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "核对试装");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(writes).toEqual(["second"]);
  });
  it("同名报价线索保留不同原句，未约回看日保持空白", async () => {
    const { harvestUnits } = await import("./ActionEvidence");
    const quotes = ["等甲方补报价", "等乙方补报价"];
    vi.mocked(invoke).mockResolvedValue({ items: quotes.map((quote, i) => ({
      source: "1", quote, text: "核对报价", verdict: "wait", waitWho: i ? "乙方" : "甲方", waitReview: "",
    })) });
    const text = quotes.join("。");
    const result = await harvestUnits([{ unitId: "u", title: "采购", text, material: { id: "m", title: "采购", text },
      sourceKind: "journal", contentHash: "v1" }], { day, activeTasks: [], activeWaits: [] });
    expect(result.byUnit.u.map(item => item.quote)).toEqual(quotes);
    expect(result.byUnit.u.map(item => item.waitDraft?.review)).toEqual(["", ""]);
  });
  it("滴答已建而本地计划未保存时，保留原请求并使用同一个回执恢复", async () => {
    const ids: string[] = [];
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "list_quick_journal") return { items: [], error: "" };
      if (command === "get_quick_journal_settings") return { settings: { libraryId: "notes" } };
      if (workbenchAction(params) === "createTask") {
        ids.push((params as { args: { requestId: string } }).args.requestId);
        dashboard.tasks = [t];
        if (ids.length === 1) flush.mockRejectedValueOnce(new Error("本地保存失败"));
        return { state: "confirmed", task: t };
      }
      return [];
    });
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    const input = host.querySelector<HTMLInputElement>('input[aria-label="新建行动"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, t.title);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(host.textContent).toContain("本地保存失败");
    expect(Object.keys(read("quick.requests", {}))).toHaveLength(1);
    await click(button("核对原请求"));
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(read("quick.requests", {})).toEqual({});
    expect(host.querySelector('section[aria-label="今日计划（额外自选）"]')?.textContent).toContain(t.title);
  });

  it("今日计划满五项时不再排入，快捷输入仍可采纳到待办", async () => {
    dashboard.tasks = Array.from({ length: 6 }, (_, i) => ({
      ...t,
      id: "hub-" + i,
      sourceId: "source-" + i,
      title: "工程检查 " + i,
    }));
    const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
    for (const task of dashboard.tasks.slice(0, 5)) {
      await write("task." + identity(task), { ...emptyMeta(), day: today });
    }
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    expect(host.textContent).toContain("计划 5/5");
    expect(button("AI 安排今天").disabled).toBe(true);
    expect(host.querySelector('input[aria-label="新建行动"]')?.getAttribute("placeholder")).toBe(
      "随手记一条行动，回车同步滴答…",
    );
  });

  it("同一行动只进一组；按到期、今日计划、未来等待的顺序展示", () => {
    const m = { ...emptyMeta(), day, waits: [wait, parallel] };
    const a = { ...t, dueAt: day },
      b = { ...t, id: "b", sourceId: "b" },
      c = { ...t, id: "c", sourceId: "c" };
    const g = groupsFor(
      [a, b, c],
      (task) => (task === a ? m : task === b ? { ...m, waits: [parallel] } : { ...m, day: "", waits: [parallel] }),
      day,
    );
    expect(g.due).toEqual([a]);
    expect(g.plan).toEqual([b]);
    expect(g.waiting).toEqual([c]);
  });
  it("已完成和已放弃的任务不会因旧催办重返今日", () => {
    const m = { ...emptyMeta(), day, waits: [wait] };
    const done = { ...t, completed: true, status: "completed" as const },
      abandoned = { ...t, status: "abandoned" as const };
    const g = groupsFor([done, abandoned], () => m, day);
    expect(g.done).toEqual([done]);
    expect(g.due).toEqual([]);
  });
  it("不必在日志里打 TODO 就能捕捉口语里的后续承诺", () => {
    const implicit = "VX74 防水接头耐温偏低，周一得找结构组复核报告";
    const text =
      "待确认：验证 VX74 水密探头安装间距。\n" +
      implicit +
      "。规范不得确认缺失信息。明天要问结构组验收时间。周五得催供应商。";
    const clues = extractClues([{ id: "sample", title: "试装", text }]).map((clue) => clue.material.text);
    expect(clues).toEqual([
      "待确认：验证 VX74 水密探头安装间距",
      implicit,
      "明天要问结构组验收时间",
      "周五得催供应商",
    ]);
  });
  it("专题按每项行动检索，不遗漏靠后的任务，也不叠加不同标题的泛词", () => {
    const late = { ...journal, body: "记录 VX74 水密探头的实测间距" };
    const irrelevant = { ...journal, record: { ...journal.record, id: "other" }, body: "外观报告填写规则" };
    const subjects = [
      "BEV",
      "左门检查外观",
      "核对试验报告",
      "电池接线",
      "更新管路",
      "检查支架",
      "验收 VX74 水密探头",
    ];
    expect(assembleMaterials(subjects, [irrelevant, late], [], [], day).recent.map((item) => item.text)).toEqual([
      late.body,
    ]);
  });
  it("检索靠后行动的独有型号，其他检索失败时保留已取得的结果", async () => {
    const late = {
      id: "late-spec",
      documentId: "late",
      provider: "craft",
      libraryId: "lib",
      spaceId: "lib",
      title: "VX74 水密探头规范",
      snippet: "实测水密探头",
      contentType: "document",
    };
    vi.mocked(invoke).mockImplementation(async (_, params) => {
      const query = (params as { query: string }).query;
      if (query === "bev") throw Error("本地检索暂不可用");
      return query === "vx74" ? [late] : [];
    });
    const tasks = Array.from({ length: 27 }, (_, index) => "QA" + index + " 安装复核");
    tasks.push("VX74 水密探头");
    expect((await queryMaterials("BEV", null, tasks)).items.map((material) => material.title)).toEqual([
      late.title,
    ]);
  });
  it("同一日志已关联的不同摘录分别保留，不额外显示自动召回的重复卡片", () => {
    const original = { id: JSON.stringify(["journal", journal.libraryId, journal.record.id]), text: journal.body };
    const excerpts = ["待确认：验证 VX74 间距", "周一得找结构组提供耐温报告"].map((text, index) => ({
      id: "quote-" + index,
      originId: original.id,
      journalId: journal.record.id,
      title: "试装",
      text,
      date: day,
    }));
    const result = assembleMaterials("VX74", [{ ...journal, body: "VX74 试装" }], [], excerpts, day);
    expect(result.recent.map((material) => material.text)).toEqual(excerpts.map((quote) => quote.text));
  });
  it("原段落稳定去重，具体尺寸可匹配不同措辞的滴答任务", () => {
    const source = { id: "src", title: "试装", text: journal.body + "。\n- [x] 完成试装。" };
    const clues = extractClues([source, source]);
    expect(clues).toHaveLength(1);
    expect(matchExisting(clues[0], [t])).toEqual([t]);
  });
  it("同型号但交付对象不同的线索不推荐关联到同一任务", () => {
    const [clue] = extractClues([{ id: "log", title: "现场", text: "VX74 售后工位，周二得复核绝缘夹具" }]);
    const differentTask = { ...t, title: "VX74 防水接头耐温偏低，周一得找结构组复核报告" };
    expect(matchExisting(clue, [differentTask])).toEqual([]);
    const [sameWeekday] = extractClues([{ id: "log2", title: "现场", text: "VX74 售后工位，周一得复核绝缘夹具" }]);
    expect(matchExisting(sameWeekday, [differentTask])).toEqual([]);
    const [sameVerb] = extractClues([{ id: "log3", title: "现场", text: "待确认：VX74 绝缘夹具需要明天提供" }]);
    const differentDeliverable = { ...t, title: "VX74 耐温报告需要明天提供" };
    expect(matchExisting(sameVerb, [differentDeliverable])).toEqual([]);
  });
  it("拒绝虚构引用，对原话未包含的数值标记待核实", async () => {
    const sources: Material[] = [{ id: "rec", title: "录音", text: "基本满足要求" }];
    vi.mocked(invoke).mockResolvedValue({
      items: [
        { source: "1", text: "实测 210mm", quote: "基本满足要求" },
        { source: "1", text: "其他结论", quote: "没有说过" },
      ],
    });
    expect(await generate("draft", sources)).toEqual([
      { source: "rec", text: "实测 210mm", quote: "基本满足要求", verify: true },
    ]);
  });
  it("工程尺寸单位发生变化时标记待核实", async () => {
    const sources: Material[] = [
      { id: "record", title: "实测", text: "实测间距为 120 mm，温度为 30 °C，低温上限 ≤ −30 ℃" },
    ];
    vi.mocked(invoke).mockResolvedValue({
      items: [
        { source: "1", text: "间距为 120cm", quote: "实测间距为 120 mm" },
        { source: "1", text: "间距为 120mm", quote: "实测间距为 120 mm" },
        { source: "1", text: "间距为 120 ㎝", quote: "实测间距为 120 mm" },
        { source: "1", text: "温度为 −30 ℃", quote: "温度为 30 °C" },
        { source: "1", text: "温度为 30 ℃", quote: "温度为 30 °C" },
        { source: "1", text: "间距须 ≤ 120mm", quote: "实测间距为 120 mm" },
        { source: "1", text: "≥ −30 ℃", quote: "低温上限 ≤ −30 ℃" },
        { source: "1", text: "−30 ℃", quote: "低温上限 ≤ −30 ℃" },
        { source: "1", text: "<= -30 °C", quote: "低温上限 ≤ −30 ℃" },
      ],
    });
    expect((await generate("draft", sources)).map((item) => item.verify)).toEqual([
      true,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
      false,
    ]);
  });
  it("备料排除只共享泛词的日志，保留同型号现场记录与早期规范", () => {
    const docs = [
      { id: "bios", title: "BIOS 更新", text: "整理开发流程经验", date: day },
      { id: "field", title: "T29 尾盖检查", text: "T29 现场", date: day },
      { id: "spec", title: "T29 尾盖设计标准", text: "T29 线束", date: "2024-01-01" },
    ];
    const pack = assembleMaterials("T29 加速度传感器尾盖供应商开发流程沉淀", [], docs, [], day);
    expect(pack.recent.map((m) => m.id)).toEqual(["field"]);
    expect(pack.long.map((m) => m.id)).toEqual(["spec"]);
  });
  it("默认收合线索，关联已有任务先预览再追加来源，不创建任务或改变排期，并分开回执", async () => {
    vi.mocked(invoke).mockImplementation(async (_command, params) => {
      const action = workbenchAction(params);
      if (action === "prepareNote") {
        return { state: "prepared", id: "receipt", before: "原任务备注", after: "原任务备注\n\n---\nHub 建议\n120mm" };
      }
      if (action === "submitNote") return { state: "confirmed", id: "receipt", before: "原任务备注", after: "原任务备注\n\n---\nHub 建议\n120mm" };
      return [];
    });
    let meta = emptyMeta();
    await render(
      <ActionHarvester
        tasks={[t]}
        journals={[journal]}
        scope={null}
        libraries={[]}
        day={day}
        onUpdate={async (_, f) => {
          meta = f(meta);
        }}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    const toggle = button("行动捕手 · 1 条");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await click(toggle);
    await click(button("关联并补充至已有任务"));
    // Preview must open BEFORE submitNote or local mutation
    expect(host.querySelector('[aria-label="滴答远端追加预览"]')).not.toBeNull();
    expect(meta.links.length).toBe(0);
    expect(vi.mocked(invoke).mock.calls.map((call) => (call[1] as any)?.args?.action)).not.toContain("submitNote");

    await click(button("确认追加到滴答"));
    expect(meta.links.length).toBe(1);
    expect(meta.note).toContain("120mm");
    expect(meta.day).toBeUndefined();
    expect(vi.mocked(invoke).mock.calls.map((call) => (call[1] as any)?.args?.action)).not.toContain("createTask");
    const splitReceipt = host.querySelector('[aria-label="行动捕手分开回执"]');
    expect(splitReceipt?.textContent).toContain("本地回执");
    expect(splitReceipt?.textContent).toContain("滴答远端回执");
  });
  it("线索只展示来源标签，点开后才挂载日志照片预览", async () => {
    const item = {
      ...journal,
      record: {
        ...journal.record,
        attachments: [{ hash: "photo", name: "照片.jpg", size: 24, image: true }],
      },
    };
    const material: Material = {
      id: "quote",
      originId: JSON.stringify(["journal", item.libraryId, item.record.id]),
      journalId: item.record.id,
      title: "现场日志",
      text: item.body,
    };
    await render(<Materials items={[material]} journals={[item]} appearance="clue" />);
    const source = button("现场日志");
    expect(source.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector(".aw-media-strip")).toBeNull();
    await click(source);
    expect(source.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector(".aw-media-strip")).not.toBeNull();
    await click(source);
    expect(host.querySelector(".aw-media-strip")).toBeNull();
  });
  it("跨清单同名任务要求明确选择，选项标明清单", async () => {
    const sameTitle = {
      ...t,
      id: "same-id",
      sourceId: "same-source",
      collectionId: "second",
      collectionName: "第二清单",
    };
    await render(
      <ActionHarvester
        tasks={[t, sameTitle]}
        journals={[journal]}
        scope={null}
        libraries={[dida]}
        day={day}
        onUpdate={async () => {}}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    await click(button("行动捕手"));
    expect(button("关联并补充至已有任务")).toBeUndefined();
    expect(host.querySelector('select[aria-label="关联已有任务"]')).toBeNull();
    await click(button("发现 2 项相似任务"));
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="关联已有任务"]')!;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "选择已有任务",
      t.title + " · T29 · 工作",
      t.title + " · 第二清单 · 工作",
    ]);
    await act(async () => {
      select.value = identity(sameTitle);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(button("关联并补充至已有任务")).toBeDefined();
  });
  it("从跨库笔记保留复选框和行边界，只有未完成原句进入候选", async () => {
    vi.mocked(invoke).mockResolvedValue([
      {
        id: "block",
        spaceId: "craft",
        provider: "craft",
        title: "试装笔记",
        snippet: "- [ ] 将图纸交给结构组\n- [x] 提交扭矩表",
      },
    ]);
    await render(
      <ActionHarvester
        tasks={[]}
        journals={[]}
        scope={null}
        libraries={[dida]}
        day={day}
        onUpdate={async () => {}}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    expect(button("行动捕手 · 1 条")).toBeDefined();
    await click(button("行动捕手"));
    const title = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="候选行动标题"]');
    expect(title?.value).toBe("将图纸交给结构组");
    expect(host.textContent).toContain("- [ ] 将图纸交给结构组");
    expect(host.textContent).not.toContain("提交扭矩表");
  });
  it("临时状态无法确认时用原请求恢复排期，不重复采纳", async () => {
    const ids: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_command, params) => {
      if (workbenchAction(params) === "createTask") {
        ids.push((params as { args: { requestId: string } }).args.requestId);
        return ids.length === 1 ? { state: "unknown" } : { state: "confirmed", task: t };
      }
      return [];
    });
    let meta = emptyMeta();
    await render(
      <ActionHarvester
        tasks={[]}
        journals={[journal]}
        scope={null}
        libraries={[dida]}
        day={day}
        onUpdate={async (_, update) => {
          meta = update(meta);
        }}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    await click(button("行动捕手"));
    await click(button("＋ 采纳到待办"));
    const todayCheck = host.querySelector<HTMLInputElement>('input[aria-label="同时排入今日计划"]')!;
    await click(todayCheck);
    await click(button("确认采纳并排入今天"));
    expect(button("＋ 采纳到待办")).toBeUndefined();
    expect(button("关联并补充至已有任务")).toBeUndefined();
    await click(button("核对采纳回执"));
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
    expect(meta.day).toBe(day);
    expect(meta.links).toHaveLength(1);
  });
  it("已知远端任务 ID 的核对抛错后，仍只允许采用同一个来源", async () => {
    vi.mocked(invoke).mockImplementation(async (_command, params) => {
      if (workbenchAction(params) === "createTask") return { state: "unknown", sourceId: "new" };
      return [];
    });
    const props = {
      journals: [journal],
      scope: null,
      libraries: [dida],
      day,
      onUpdate: async () => {},
      onRefresh: async () => {},
      onSelect: () => {},
      revision: 0,
    };
    await render(<ActionHarvester {...props} tasks={[]} />);
    await click(button("行动捕手"));
    await click(button("＋ 采纳到待办"));
    await click(button("确认采纳到待办"));
    const matchingTitle = extractClues([{ id: "j", title: "日志", text: journal.body }])[0].title;
    await render(
      <ActionHarvester
        {...props}
        tasks={[
          { ...t, title: matchingTitle, sourceId: "old" },
          { ...t, id: "new-id", title: matchingTitle, sourceId: "new" },
        ]}
      />,
    );
    vi.mocked(invoke).mockRejectedValueOnce(new Error("网络中断"));
    await click(button("核对采纳回执"));
    const adopt = [...host.querySelectorAll("button")].filter((b) => b.textContent?.includes("采用已同步的任务"));
    expect(adopt).toHaveLength(1);
    expect(adopt[0].textContent).toMatch(/new$/);
  });
  it("临近编号不会误入备料，近期固定现场保留在近期分组", () => {
    const recent = { id: "field", title: "现场记录", text: "T29 120mm", date: day, journalId: "record" };
    const wrong = { id: "wrong", title: "其他图纸", text: "T290 1120mm", date: day };
    const old = { id: "old", title: "旧日志", text: "原文", date: "2024-02-01", journalId: "old-record" };
    const pack = assembleMaterials("T29 核对 120mm 安装间距", [], [wrong], [recent, old], day);
    expect(pack.recent).toEqual([recent]);
    expect(pack.long).toEqual([]);
    expect(pack.related).toEqual([old]);
  });

  it("PDF 引用读取指定原页，绕过通用文档打开入口", async () => {
    const result = { id: "attachment-p5", title: "图纸", pageNumber: 5, contentType: "pdf_page" } as SearchResult;
    const open = vi.fn();
    vi.mocked(invoke).mockResolvedValue({ pageNumber: 5, text: "原页文字" });
    await render(
      <Materials items={[{ id: "m", title: "现场图纸", text: "摘要", result }]} journals={[]} onOpen={open} />,
    );
    await click(button("打开来源 · 第 5 页"));
    expect(invoke).toHaveBeenCalledWith("local_pdf_page_preview", { resultId: result.id, pageNumber: 5 });
    expect(host.textContent).toContain("原页文字");
    expect(open).not.toHaveBeenCalled();
  });
  it("同一日相同进展重复记入使用同一个回执 ID，显示同步警告", async () => {
    const { webcrypto } = await vi.importActual<{ webcrypto: Crypto }>("node:crypto");
    vi.stubGlobal("crypto", webcrypto);
    const ids: string[] = [];
    vi.mocked(invoke).mockImplementation(((_command: string, params: { record: { id: string } }) => {
      ids.push(params.record.id);
      return Promise.resolve({ id: params.record.id, warning: "同步等待网络" });
    }) as typeof invoke);
    expect(await archiveAction("task-1", "已核对现场照片", day)).toContain("同步等待网络");
    await archiveAction("task-1", "已核对现场照片", day);
    await archiveAction("task-1", "已收到结构回复", day);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[1]).not.toBe(ids[2]);
  });
  it("只有并行等待的任务仍显示在专题下一步行动", async () => {
    dashboard.tasks = [t];
    await write("task." + identity(t), { ...emptyMeta(), waits: [{ ...wait, resolved: day }, parallel] });
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    await click(button("T29"));
    expect(host.querySelector('section[aria-label="下一步行动"]')?.textContent).toContain(t.title);
    expect(host.querySelector('section[aria-label="当前外部阻塞"]')?.textContent).not.toContain(t.title);
    expect(host.textContent).toContain("当前无阻塞项，仍有 1 项并行等回复");
  });
  it("旧催办草稿在对应等待未明时不能追加，标记收到时撤下", async () => {
    let meta: ActionMeta = {
      ...emptyMeta(),
      waits: [wait, parallel],
      draft: { mode: "followup", claims: [{ source: "w", text: "请回复", quote: "支架数模" }], sources: [] },
    };
    await render(
      <ActionDetail
        {...{ task: t, meta, journals: [], scope: null, day, onClose: () => {} }}
        update={async (fn) => {
          meta = fn(meta);
        }}
      />,
    );
    expect(button("复制草稿").disabled).toBe(true);
    await click(button("标记已收到"));
    expect(meta.draft).toBeUndefined();
    expect(meta.waits[1].resolved).toBeUndefined();
  });
  it("两个交付独立收件，专题的阻塞与并行数立即变化", async () => {
    let meta: ActionMeta = { ...emptyMeta(), waits: [wait, parallel] };
    const props = {
      task: t,
      meta,
      update: async (f: (m: ActionMeta) => ActionMeta) => {
        meta = f(meta);
      },
      journals: [],
      scope: null,
      day,
      onClose: () => {},
    };
    await render(<ActionDetail {...props} />);
    await click(button("标记已收到"));
    expect(meta.waits[0].resolved).toBeTruthy();
    expect(meta.waits[1].resolved).toBeUndefined();
    await render(
      <ActionTopic
        topic={{ key: "p", name: "T29", libraryId: "lib", collection: "project" }}
        tasks={[t]}
        meta={() => meta}
        journals={[]}
        scope={null}
        day={day}
      >
        {null}
      </ActionTopic>,
    );
    expect(host.textContent).toContain("当前无阻塞项，仍有 1 项并行等回复（供应商 · 耐温报告）");
    expect(identity(t)).toBe(JSON.stringify(["lib", "a"]));
    await render(<ActionDetail {...props} meta={meta} />);
    await click(button("恢复等待"));
    expect(meta.waits[0].resolved).toBeUndefined();
    expect(meta.waits[1]).toEqual(parallel);
  });
  it("专题证据墙在部分跨库检索失败时，同时保留已找到材料并显示错误提示", async () => {
    const lateSpec = {
      id: "late-spec",
      documentId: "late",
      provider: "craft",
      libraryId: "notes",
      spaceId: "notes",
      title: "VX74 水密探头规范",
      snippet: "实测水密探头间距",
      contentType: "document",
    };
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "local_search") {
        const query = (params as { query: string }).query;
        if (query === "bev") throw new Error("本地检索暂不可用");
        return query === "vx74" ? [lateSpec] : [];
      }
      return [];
    });
    const probeTask = { ...t, id: "vx", sourceId: "vx", title: "VX74 水密探头" };
    await render(
      <ActionTopic
        topic={{ key: "bev", name: "BEV", libraryId: "lib", collection: "bev" }}
        tasks={[probeTask]}
        meta={() => emptyMeta()}
        journals={[]}
        scope={null}
        day={day}
      >
        {null}
      </ActionTopic>,
    );
    await click(button("专题素材与证据墙"));
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("部分跨库检索失败");
    expect(alert?.textContent).toContain("本地检索暂不可用");
    expect(host.textContent).toContain("VX74 水密探头规范");
  });
  it("已完成任务的旧等待项不触发等待催办红点，也不在已闭环列表显示今天回看", async () => {
    const completedTask = { ...t, completed: true, status: "completed" as const };
    dashboard.tasks = [completedTask];
    const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
    await write("task." + identity(completedTask), {
      ...emptyMeta(),
      waits: [{ ...wait, review: today }],
    });
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    const waitingNav = button("等待催办");
    expect(waitingNav.querySelector(".aw-alert-dot")).toBeNull();
    await click(button("已闭环"));
    expect(host.textContent).toContain(completedTask.title);
    expect(host.textContent).not.toContain("今天回看");
  });
  it("等待催办视图按最早回看日升序排列", async () => {
    const laterTask = { ...t, id: "later", sourceId: "later", title: "Alpha 晚回看任务" };
    const urgentTask = { ...t, id: "urgent", sourceId: "urgent", title: "Zeta 今天回看任务" };
    dashboard.tasks = [laterTask, urgentTask];
    const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
    await write("task." + identity(laterTask), {
      ...emptyMeta(),
      waits: [{ ...wait, id: "w-later", review: "2099-12-31" }],
    });
    await write("task." + identity(urgentTask), {
      ...emptyMeta(),
      waits: [{ ...wait, id: "w-urgent", review: today }],
    });
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    await click(button("等待催办"));
    const titles = Array.from(host.querySelectorAll('section[aria-label="等待催办"] .aw-row strong')).map(
      (el) => el.textContent,
    );
    expect(titles).toEqual([urgentTask.title, laterTask.title]);
  });
  it("行动捕手在刷新时保留已有跨库笔记线索不闪烁，且关联筛选不区分大小写", async () => {
    let calls = 0;
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (workbenchAction(params) === "workbenchDocuments") {
        calls += 1;
        if (calls === 1) {
          return [
            {
              id: "block-1",
              unitId: "doc:craft:block-1",
              spaceId: "craft",
              provider: "craft",
              title: "试装笔记",
              snippet: "- [ ] 将图纸交给结构组",
              contentHash: "h-block-1",
            },
          ];
        }
        return new Promise(() => {});
      }
      return [];
    });
    const upperTask = { ...t, id: "bev-1", sourceId: "bev-1", title: "BEV 电池包支架复核" };
    const props = {
      tasks: [upperTask],
      journals: [],
      scope: null,
      libraries: [dida],
      day,
      onUpdate: async () => {},
      onRefresh: async () => {},
      onSelect: () => {},
    };
    await render(<ActionHarvester {...props} revision={0} />);
    await click(button("行动捕手 · 1 条"));
    expect(host.querySelector('input[aria-label="筛选可关联任务"]')).toBeNull();
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="关联已有任务"]')!);
    const filterInput = host.querySelector<HTMLInputElement>('input[aria-label="筛选可关联任务"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filterInput, "bev");
      filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="关联已有任务"]')!;
    expect([...select.options].some((option) => option.textContent?.includes("BEV 电池包支架复核"))).toBe(true);
    await render(<ActionHarvester {...props} revision={1} />);
    expect(host.textContent).toContain("- [ ] 将图纸交给结构组");
  });
  it("同一工作台会话内切回同一专题时复用跨库检索缓存，不重复查询 local_search", async () => {
    let searchCalls = 0;
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "list_quick_journal") return { items: [], error: "" };
      if (command === "get_quick_journal_settings") return { settings: { libraryId: "notes" } };
      if (command === "local_search") {
        searchCalls += 1;
        return [];
      }
      return [];
    });
    dashboard.tasks = [t];
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    await click(button("T29"));
    const afterFirstVisit = searchCalls;
    expect(afterFirstVisit).toBeGreaterThan(0);
    await click(button("← 今日聚焦"));
    await click(button("T29"));
    expect(searchCalls).toBe(afterFirstVisit);

    // Refocusing invalidates the cache even when the topic stays on screen.
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(searchCalls).toBeGreaterThan(afterFirstVisit);
  });
  it("专题证据墙在部分跨库检索失败时，同时保留已找到材料并显示错误提示", async () => {
    const lateSpec = {
      id: "late-spec",
      documentId: "late",
      provider: "craft",
      libraryId: "notes",
      spaceId: "notes",
      title: "VX74 水密探头规范",
      snippet: "实测水密探头间距",
      contentType: "document",
    };
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "local_search") {
        const query = (params as { query: string }).query;
        if (query === "bev") throw new Error("本地检索暂不可用");
        return query === "vx74" ? [lateSpec] : [];
      }
      return [];
    });
    const probeTask = { ...t, id: "vx", sourceId: "vx", title: "VX74 水密探头" };
    await render(
      <ActionTopic
        topic={{ key: "bev", name: "BEV", libraryId: "lib", collection: "bev" }}
        tasks={[probeTask]}
        meta={() => emptyMeta()}
        journals={[]}
        scope={null}
        day={day}
      >
        {null}
      </ActionTopic>,
    );
    await click(button("专题素材与证据墙"));
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("部分跨库检索失败");
    expect(alert?.textContent).toContain("本地检索暂不可用");
    expect(host.textContent).toContain("VX74 水密探头规范");
  });
  it("已完成任务的旧等待项不触发等待催办红点，也不在已闭环列表显示今天回看", async () => {
    const completedTask = { ...t, completed: true, status: "completed" as const };
    dashboard.tasks = [completedTask];
    const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
    await write("task." + identity(completedTask), {
      ...emptyMeta(),
      waits: [{ ...wait, review: today }],
    });
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    const waitingNav = button("等待催办");
    expect(waitingNav.querySelector(".aw-alert-dot")).toBeNull();
    await click(button("已闭环"));
    expect(host.textContent).toContain(completedTask.title);
    expect(host.textContent).not.toContain("今天回看");
  });
  it("等待催办视图按最早回看日升序排列", async () => {
    const laterTask = { ...t, id: "later", sourceId: "later", title: "Alpha 晚回看任务" };
    const urgentTask = { ...t, id: "urgent", sourceId: "urgent", title: "Zeta 今天回看任务" };
    dashboard.tasks = [laterTask, urgentTask];
    const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
    await write("task." + identity(laterTask), {
      ...emptyMeta(),
      waits: [{ ...wait, id: "w-later", review: "2099-12-31" }],
    });
    await write("task." + identity(urgentTask), {
      ...emptyMeta(),
      waits: [{ ...wait, id: "w-urgent", review: today }],
    });
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    await click(button("等待催办"));
    const titles = Array.from(host.querySelectorAll('section[aria-label="等待催办"] .aw-row strong')).map(
      (el) => el.textContent,
    );
    expect(titles).toEqual([urgentTask.title, laterTask.title]);
  });
  it("行动捕手在刷新时保留已有跨库笔记线索不闪烁，且关联筛选不区分大小写", async () => {
    let calls = 0;
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (workbenchAction(params) === "workbenchDocuments") {
        calls += 1;
        if (calls === 1) {
          return [
            {
              id: "block-1",
              unitId: "doc:craft:block-1",
              spaceId: "craft",
              provider: "craft",
              title: "试装笔记",
              snippet: "- [ ] 将图纸交给结构组",
              contentHash: "h-block-1",
            },
          ];
        }
        return new Promise(() => {});
      }
      return [];
    });
    const upperTask = { ...t, id: "bev-1", sourceId: "bev-1", title: "BEV 电池包支架复核" };
    const props = {
      tasks: [upperTask],
      journals: [],
      scope: null,
      libraries: [dida],
      day,
      onUpdate: async () => {},
      onRefresh: async () => {},
      onSelect: () => {},
    };
    await render(<ActionHarvester {...props} revision={0} />);
    await click(button("行动捕手 · 1 条"));
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="关联已有任务"]')!);
    const filterInput = host.querySelector<HTMLInputElement>('input[aria-label="筛选可关联任务"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filterInput, "bev");
      filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="关联已有任务"]')!;
    expect([...select.options].some((option) => option.textContent?.includes("BEV 电池包支架复核"))).toBe(true);
    await render(<ActionHarvester {...props} revision={1} />);
    expect(host.textContent).toContain("- [ ] 将图纸交给结构组");
  });
  it("同一工作台会话内切回同一专题时复用跨库检索缓存，不重复查询 local_search", async () => {
    let searchCalls = 0;
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "list_quick_journal") return { items: [], error: "" };
      if (command === "get_quick_journal_settings") return { settings: { libraryId: "notes" } };
      if (command === "local_search") {
        searchCalls += 1;
        return [];
      }
      return [];
    });
    dashboard.tasks = [t];
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    await click(button("T29"));
    const afterFirstVisit = searchCalls;
    expect(afterFirstVisit).toBeGreaterThan(0);
    await click(button("← 今日聚焦"));
    await click(button("T29"));
    expect(searchCalls).toBe(afterFirstVisit);
  });
  it("推进台支持删除步骤、撤销已收件等待项，并在保存失败时以 alert 展示错误", async () => {
    let meta: ActionMeta = {
      ...emptyMeta(),
      waits: [{ ...wait, resolved: day }],
      steps: [{ id: "step-1", text: "核对安装间隙", done: false }],
    };
    const renderDetail = (shouldFail = false) =>
      render(
        <ActionDetail
          task={t}
          meta={meta}
          update={async (fn) => {
            if (shouldFail) throw new Error("保存失败：今日计划已满");
            meta = fn(meta);
          }}
          journals={[]}
          scope={null}
          day={day}
          onClose={() => {}}
        />,
      );
    await renderDetail();
    await click(button("恢复等待"));
    expect(meta.waits[0].resolved).toBeUndefined();
    await renderDetail();
    const removeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="删除步骤：核对安装间隙"]')!;
    await click(removeBtn);
    expect(meta.steps).toEqual([]);
    await renderDetail(true);
    await click(button("加入今日计划"));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("保存失败：今日计划已满");
  });
  it("顶部搜索框提供清空按钮，可一键恢复列表", async () => {
    dashboard.tasks = [t, { ...t, id: "other", sourceId: "other", title: "无关任务" }];
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    await click(button("全部行动"));
    const searchInput = host.querySelector<HTMLInputElement>('input[aria-label="搜索行动"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(searchInput, "120mm");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.textContent).not.toContain("无关任务");
    const clearBtn = host.querySelector<HTMLButtonElement>('button[aria-label="清空搜索"]')!;
    await click(clearBtn);
    expect(searchInput.value).toBe("");
    expect(host.textContent).toContain("无关任务");
  });
  it("全部行动可搜索首批之外的任务，清空后复用原行并继续分页", async () => {
    dashboard.tasks = Array.from({ length: 123 }, (_, index) => {
      const id = String(index + 1).padStart(3, "0");
      return { ...t, id, sourceId: id, documentId: id, title: `巡检 ${id}` };
    });
    const firstTitle = dashboard.tasks[0].title;
    const lastTitle = dashboard.tasks[122].title;
    const renderWorkspace = () => render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    await renderWorkspace();
    await click(button("全部行动"));
    const input = host.querySelector<HTMLInputElement>('input[aria-label="搜索行动"]')!;
    const search = async (query: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const hidden = '[hidden], [aria-hidden="true"], [inert]';
    const visibleRows = () => [...host.querySelectorAll(".aw-list .aw-row")].filter(row => !row.closest(hidden));
    const titleOf = (row: Element) => row.querySelector("strong")?.textContent;
    const firstPage = visibleRows();
    expect(firstPage).toHaveLength(60);
    expect(titleOf(firstPage[0])).toBe(firstTitle);
    expect(firstPage.map(titleOf)).not.toContain(lastTitle);

    await search(lastTitle);
    expect(visibleRows().map(titleOf)).toEqual([lastTitle]);
    expect(firstPage[0].closest(hidden)).toBeTruthy();
    await search("没有对应的巡检项目");
    expect(visibleRows()).toHaveLength(0);

    const updatedTitle = firstTitle + "（已复核）";
    dashboard.tasks = dashboard.tasks.map((task, index) => index === 0 ? { ...task, title: updatedTitle } : task);
    await renderWorkspace();
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="清空搜索"]')!);
    expect(visibleRows()).toHaveLength(60);
    expect(visibleRows()[0]).toBe(firstPage[0]);
    expect(titleOf(firstPage[0])).toBe(updatedTitle);
    const more = button("显示更多（已显示 60 / 123）");
    more.focus();
    expect(document.activeElement).toBe(more);
    await click(more);
    expect(visibleRows()).toHaveLength(120);
    expect(visibleRows()[0]).toBe(firstPage[0]);
    expect(button("显示更多（已显示 120 / 123）")).toBe(more);
    expect(document.activeElement).toBe(more);
    await click(more);
    expect(visibleRows()).toHaveLength(123);
    expect(titleOf(visibleRows()[122])).toBe(lastTitle);
    expect(button("显示更多")).toBeUndefined();
  });
  it("推进台支持原地编辑等待项并更新回看日，以及删除错录等待项并清理关联催办草稿", async () => {
    let meta: ActionMeta = {
      ...emptyMeta(),
      waits: [wait, parallel],
      draft: {
        mode: "followup",
        waitId: wait.id,
        claims: [{ source: "w", text: "请更新支架数模", quote: "支架数模" }],
        sources: [],
      },
    };
    const renderDetail = () =>
      render(
        <ActionDetail
          task={t}
          meta={meta}
          update={async (fn) => {
            meta = fn(meta);
          }}
          journals={[]}
          scope={null}
          day={day}
          onClose={() => {}}
        />,
      );
    await renderDetail();
    await click(button("编辑"));
    const dateInput = host.querySelector<HTMLInputElement>('input[type="date"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(dateInput, "2026-11-30");
      dateInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => dateInput.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(meta.waits[0].id).toBe(wait.id);
    expect(meta.waits[0].review).toBe("2026-11-30");
    expect(meta.draft).toBeUndefined();
    await renderDetail();
    await click(button("删除"));
    expect(meta.waits.map((item) => item.id)).toEqual([parallel.id]);
  });
  it("等待四元组解析、工程参数冲突雷达与多源引用联合数值校验准确生效", async () => {
    const parsed = parseWaitFromText("等密封件供应商明天补发批次 #12A 耐温报告，否则卡住试装", "2026-11-26");
    expect(parsed.who).toBe("密封件供应商");
    expect(parsed.review).toBe("2026-11-27");
    expect(parsed.blocking).toBe(true);
    expect(parsed.what).toContain("耐温报告");

    const spec: Material = { id: "spec", title: "Q/CAR-308 规范.pdf", text: "管夹间距应 ≥ 125 mm" };
    const field: Material = { id: "field", title: "11-25 现场日志", text: "现场实测管夹间距 120 mm" };
    const conflicts = detectMeasurementConflicts([field], [spec]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].unit).toBe("mm");

    vi.mocked(invoke).mockResolvedValue({
      items: [
        {
          source: "1",
          quote: "管夹间距应 ≥ 125 mm",
          text: "规范要求 ≥ 125mm，实测 120mm",
          citations: [
            { source: "1", quote: "管夹间距应 ≥ 125 mm" },
            { source: "2", quote: "现场实测管夹间距 120 mm" },
          ],
        },
      ],
    });
    const claims = await generate("draft", [spec, field]);
    expect(claims).toHaveLength(1);
    expect(claims[0].verify).toBe(false);
    expect(claims[0].citations).toHaveLength(2);
    vi.mocked(invoke).mockResolvedValue({
      items: [
        {
          source: "1",
          quote: spec.text,
          text: "规范要求 ≥ 125mm，实测 120mm",
          citations: [{ source: "1", quote: spec.text }, { source: "2", quote: "模型编造的原文" }],
        },
      ],
    });
    const [unverified] = await generate("draft", [spec, field]);
    expect(unverified).toMatchObject({ source: "spec", quote: spec.text, verify: true });
    expect(unverified.citations).toBeUndefined();
  });
  it("等待项支持 +1天 快捷顺延并自动撤下过时催办草稿", async () => {
    let meta: ActionMeta = {
      ...emptyMeta(),
      waits: [{ ...wait, review: "2026-11-26" }],
      draft: {
        mode: "followup",
        waitId: wait.id,
        claims: [{ source: "w", text: "请回复", quote: "支架数模" }],
        sources: [],
      },
    };
    await render(
      <ActionDetail
        task={t}
        meta={meta}
        update={async (fn) => {
          meta = fn(meta);
        }}
        journals={[]}
        scope={null}
        day="2026-11-26"
        onClose={() => {}}
      />,
    );
    await click(button("+1天"));
    expect(meta.waits[0].review).toBe("2026-11-27");
    expect(meta.draft).toBeUndefined();
  });
  it("AI 安排今天仅排除阻塞项，保留并行等待任务参与排期", async () => {
    const blockedTask = { ...t, id: "blk", sourceId: "blk", title: "被阻塞任务" };
    const parallelTask = { ...t, id: "par", sourceId: "par", title: "并行等待任务" };
    let sentMaterials: Array<{ title: string }> = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, params) => {
      const args = (params as { args?: { action?: string; materials?: Array<{ title: string }> } })?.args;
      if (args?.action === "workbenchModel") {
        sentMaterials = args.materials || [];
        return { items: [{ source: "1", text: "并行等待任务可先推进", quote: "并行等待任务" }] };
      }
      return [];
    });
    await render(
      <ActionTodayPlan
        tasks={[blockedTask, parallelTask]}
        day={day}
        meta={(task) =>
          task.id === "blk" ? { ...emptyMeta(), waits: [wait] } : { ...emptyMeta(), waits: [parallel] }
        }
        onPlan={async () => {}}
      />,
    );
    await click(button("AI 安排今天"));
    expect(sentMaterials.map((m) => m.title)).toEqual(["并行等待任务"]);
  });
  it("日终复盘支持一键将未完今日计划顺延至明天", async () => {
    const deferred: Array<{ id: string; nextDay: string }> = [];
    await render(
      <ActionEodReview
        tasks={[t]}
        day="2026-11-26"
        meta={() => ({ ...emptyMeta(), day: "2026-11-26" })}
        onDeferTask={async (task, nextDay) => {
          deferred.push({ id: task.id, nextDay });
        }}
      />,
    );
    await click(button("日终复盘"));
    await click(button("一键顺延未完计划至明天"));
    expect(deferred).toEqual([{ id: t.id, nextDay: "2026-11-27" }]);
  });
  it("行动捕手先确认采纳去向，核对回执时恢复原请求和各项选择", async () => {
    const payloads: Record<string, unknown>[] = [];
    vi.mocked(invoke).mockImplementation(async (_command, params) => {
      if (workbenchAction(params) === "createTask") {
        payloads.push((params as { args: Record<string, unknown> }).args);
        if (payloads.length === 1) return { state: "unknown", sourceId: "created" };
        return { state: "confirmed", task: { ...t, id: "created", sourceId: "created" } };
      }
      return [];
    });
    let savedMeta = emptyMeta();
    const projectSeed = { ...t, id: "other-project-task", sourceId: "other-project-task", title: "其他项目参考任务" };
    await render(
      <ActionHarvester
        tasks={[projectSeed]}
        journals={[journal]}
        scope={null}
        libraries={[dida]}
        day={day}
        onUpdate={async (_, fn) => {
          savedMeta = fn(savedMeta);
        }}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    await click(button("行动捕手"));
    await click(button("＋ 采纳到待办"));
    expect(payloads).toHaveLength(0);
    const drawer = host.querySelector<HTMLFormElement>(".aw-clue-drawer")!;
    const selects = drawer.querySelectorAll("select");
    await act(async () => {
      selects[0].value = "project";
      selects[0].dispatchEvent(new Event("change", { bubbles: true }));
      selects[1].value = "5";
      selects[1].dispatchEvent(new Event("change", { bubbles: true }));
    });
    const todayCheck = drawer.querySelector<HTMLInputElement>('input[aria-label="同时排入今日计划"]')!;
    await click(todayCheck);
    await click(button("设为等待"));
    await click(button("+3天"));
    await click(button("＋ 采纳到待办"));
    await click(button("设为等待"));
    expect(drawer.querySelector<HTMLInputElement>('input[type="date"]')?.value).toBe("2026-11-28");
    await click(button("＋ 采纳到待办"));
    expect(payloads).toHaveLength(0);
    await click(button("确认采纳并排入今天"));
    expect(payloads[0]).toMatchObject({ projectId: "project", priority: 5 });
    await click(button("核对采纳回执"));
    expect(payloads).toHaveLength(2);
    expect(payloads[1]).toEqual(payloads[0]);
    expect(savedMeta.day).toBe(day);
  });

  it("来源隔离：规范/标准/参考资料/模板文档仅提取显式复选框或 TODO，速记日志与普通笔记正常扫描", () => {
    const specResult = {
      id: "spec-1",
      documentId: "spec-doc",
      spaceId: "craft",
      libraryId: "craft",
      libraryName: "2_规范与标准",
      spaceName: "2_规范与标准",
      provider: "craft" as const,
      title: "Q-CAR-308 密封圈规范",
      path: "2_规范与标准/Q-CAR-308 密封圈规范.md",
      snippet: "规范要求必须得找质量部核对参数。待确认：条款 3.2 仅作背景。\n- [ ] 更新表 3 耐温限值",
      contentType: "block",
      sourceType: "block",
      entityKey: "spec-1",
      matchTerms: [],
      matchField: "",
      matchCount: 0,
      subMatches: [],
    };
    const templateResult = {
      ...specResult,
      id: "tpl-1",
      documentId: "tpl-doc",
      libraryName: "项目空间",
      spaceName: "项目空间",
      title: "评审纪要模板",
      path: "模板/评审纪要模板.md",
      snippet: "需要跟进的问题请写在此处。\nTODO: 补充模板版本号",
    };
    const refResult = {
      ...specResult,
      id: "ref-1",
      documentId: "ref-doc",
      libraryName: "项目空间",
      spaceName: "项目空间",
      title: "历史试验参考资料",
      path: "参考资料/历史试验.md",
      snippet: "去年我负责整理数据，回头要核对趋势。",
    };
    const normalNote = {
      ...specResult,
      id: "note-1",
      documentId: "note-doc",
      libraryName: "日常工作",
      spaceName: "日常工作",
      title: "VX74 试装记录",
      path: "项目/VX74 试装记录.md",
      snippet: "明天得找结构组复核安装支架",
    };
    const journalNote: Material = {
      id: "j-1",
      journalId: "j-1",
      title: "2026-11-25 现场日志",
      text: "今天读了 2_规范与标准，回头要问张工确认密封尺寸",
    };

    expect(isReferenceMaterial({ id: "s", title: specResult.title, text: specResult.snippet, result: specResult })).toBe(
      true,
    );
    expect(isReferenceMaterial({ id: "n", title: normalNote.title, text: normalNote.snippet, result: normalNote })).toBe(
      false,
    );
    expect(isReferenceMaterial(journalNote)).toBe(false);

    const extracted = extractClues([
      journalNote,
      { id: "n", title: normalNote.title, text: normalNote.snippet, result: normalNote },
      { id: "s", title: specResult.title, text: specResult.snippet, result: specResult },
      { id: "t", title: templateResult.title, text: templateResult.snippet, result: templateResult },
      { id: "r", title: refResult.title, text: refResult.snippet, result: refResult },
    ]);
    expect(extracted.map((clue) => clue.title)).toEqual([
      "今天读了 2_规范与标准，回头要问张工确认密封尺寸",
      "明天得找结构组复核安装支架",
      "更新表 3 耐温限值",
      "补充模板版本号",
    ]);
  });

  it("方案B 文档级内容哈希增量提取：附带工作记忆、0ms 命中缓存、仅改动文档重扫，严守只读边界", async () => {
    vi.useFakeTimers();
    const modelPayloads: Array<Record<string, unknown>> = [];
    const writeCalls: string[] = [];
    let currentDocs = [
      {
        id: "doc:craft:harness",
        unitId: "doc:craft:harness",
        documentId: "harness",
        spaceId: "craft",
        provider: "craft",
        title: "1 线束",
        path: "项目/1 线束.md",
        contentHash: "hash-v1",
        snippet:
          "T29：精确测量端点、工况、适用车型及数模版本待确认，实车干涉与验证结果未见记录。\n周五前把样品寄给老张。",
      },
      {
        id: "doc:craft:spec",
        unitId: "doc:craft:spec",
        documentId: "spec",
        spaceId: "craft",
        provider: "craft",
        title: "Q-CAR-308 规范",
        path: "2_规范与标准/Q-CAR-308 规范.md",
        contentHash: "hash-spec",
        snippet: "所有报价单应注明税率。\n周五我核对这份报价单的税率。",
      },
    ];
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") return currentDocs;
      if (action === "workbenchModel") {
        const args = (params as { args: Record<string, unknown> }).args;
        modelPayloads.push(args);
        const materials = (args.materials as Array<{ id: string; text: string }>) || [];
        return {
          deferred: false,
          ruleVersion: HARVEST_RULE_VERSION,
          modelSelection: { provider: "codex", model: "gpt-5.3-codex", reasoningEffort: "medium", fast: false },
          items: materials.flatMap((m) => {
            if (m.text.includes("周五前把样品寄给老张")) {
              return [
                {
                  source: m.id,
                  verdict: "action",
                  confidence: "high",
                  text: "寄送样品给老张",
                  quote: "周五前把样品寄给老张。",
                  reason: "本人在笔记中的明确寄送承诺",
                  verify: false,
                  relatedTaskId: "",
                  waitWho: "",
                  waitWhat: "",
                  waitReview: "",
                  waitBlocking: false,
                },
              ];
            }
            if (m.text.includes("周五我核对这份报价单的税率")) {
              return [
                {
                  source: m.id,
                  verdict: "action",
                  confidence: "high",
                  text: "核对报价单税率",
                  quote: "周五我核对这份报价单的税率。",
                  reason: "规范文档中的本人核对行动",
                  verify: false,
                  relatedTaskId: "",
                  waitWho: "",
                  waitWhat: "",
                  waitReview: "",
                  waitBlocking: false,
                },
              ];
            }
            if (m.text.includes("补发耐温报告")) {
              return [
                {
                  source: m.id,
                  verdict: "wait",
                  confidence: "high",
                  text: "跟进华通补发耐温报告",
                  quote: "等华通明天补发耐温报告",
                  reason: "等待供应商交付报告",
                  verify: false,
                  relatedTaskId: "",
                  waitWho: "华通",
                  waitWhat: "耐温报告",
                  waitReview: "2026-11-26",
                  waitBlocking: true,
                },
              ];
            }
            return [];
          }),
        };
      }
      if (action === "createTask" || action === "prepareNote" || action === "submitNote") {
        writeCalls.push(action);
      }
      return [];
    });

    const props = {
      tasks: [t],
      meta: () => ({ ...emptyMeta(), waits: [wait] }),
      journals: [],
      scope: null,
      libraries: [dida],
      day,
      onUpdate: async () => {},
      onRefresh: async () => {},
      onSelect: () => {},
    };

    try {
      await render(<ActionHarvester {...props} revision={0} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      // Unified Skill evaluates all selected-library docs (notes & norms alike) in one batch.
      expect(modelPayloads).toHaveLength(1);
      expect((modelPayloads[0].materials as Array<{ title: string }>).map((m) => m.title)).toEqual([
        "1 线束",
        "Q-CAR-308 规范",
      ]);
      expect(modelPayloads[0].background).toBe(true);
      expect((modelPayloads[0].memory as { activeTasks: unknown[]; activeWaits: unknown[] }).activeTasks).toHaveLength(1);
      expect((modelPayloads[0].memory as { activeWaits: unknown[] }).activeWaits).toHaveLength(1);
      expect(writeCalls).toEqual([]);

      // Main list has both personal actions (including non-checkbox action in norm doc), while generic norm rule and archive note are skipped!
      await click(button("行动捕手 · 2 条"));
      expect(host.textContent).toContain("寄送样品给老张");
      expect(host.textContent).toContain("核对报价单税率");
      expect(host.textContent).not.toContain("精确测量端点");
      expect(host.textContent).not.toContain("所有报价单应注明税率");
      expect(host.textContent).toContain("已增量阅读 2 段日志与文档");

      // Remounting with identical contentHash reads 0ms cache without invoking workbenchModel again.
      await render(<div />);
      await render(<ActionHarvester {...props} revision={0} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(modelPayloads).toHaveLength(1);

      // Updating 1 doc's contentHash triggers incremental re-scan for ONLY that changed doc.
      currentDocs = [
        {
          ...currentDocs[0],
          contentHash: "hash-v2",
          snippet: "周五前把样品寄给老张。\n等华通明天补发耐温报告。",
        },
        currentDocs[1],
      ];
      await render(<ActionHarvester {...props} revision={1} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(modelPayloads).toHaveLength(2);
      expect((modelPayloads[1].materials as Array<{ title: string }>)).toHaveLength(1);
      expect(writeCalls).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("后台让位返回 deferred 时保留进度且不误报离线；模型标签仅跟踪 action-harvest 不与 task-workbench 混淆", async () => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") {
        return {
          settings: {
            provider: "deepseek",
            model: "deepseek-chat",
            reasoningEffort: "none",
            fast: false,
            maxConcurrent: 2,
          },
          jobs: [
            {
              id: "job-report",
              workflow: "task-workbench",
              label: "任务工作台",
              state: "running",
              provider: "codex",
              model: "other-report-model",
              reasoningEffort: "high",
              fast: true,
            },
          ],
          revision: 3,
        };
      }
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") {
        return [
          {
            id: "doc:craft:n1",
            unitId: "doc:craft:n1",
            documentId: "n1",
            spaceId: "craft",
            provider: "craft",
            title: "现场随记",
            path: "日常/现场随记.md",
            contentHash: "h-n1",
            snippet: "- [ ] 核对管夹间距",
          },
        ];
      }
      if (action === "workbenchModel") {
        return { deferred: true, reason: "foreground_busy", ruleVersion: HARVEST_RULE_VERSION, items: [] };
      }
      return [];
    });

    try {
      await render(
        <ActionHarvester
          tasks={[]}
          journals={[]}
          scope={null}
          libraries={[dida]}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={0}
        />,
      );
      await click(button("行动捕手 · 1 条"));
      // Model badge does NOT adopt unrelated task-workbench job's model, and foreground job defers background harvest cleanly.
      const modelBtn = host.querySelector<HTMLButtonElement>(".aw-harvester-model-btn")!;
      expect(modelBtn.textContent).toContain("deepseek-chat · 无推理 · DeepSeek");
      expect(modelBtn.textContent).not.toContain("other-report-model");
      expect(host.textContent).toContain("已为前台操作让位");
      expect(host.textContent).not.toContain("离线或未配置模型");

      // Clear foreground job snapshot and verify backend deferred response also preserves progress without offline degradation.
      resetCodexSuiteForTests();
      let backendDeferredCalled = 0;
      vi.mocked(invoke).mockImplementation(async (command, params) => {
        if (command === "model_runtime") return defaultSuiteSnapshot;
        if (workbenchAction(params) === "workbenchDocuments") {
          return [
            {
              id: "doc:craft:n1",
              unitId: "doc:craft:n1",
              documentId: "n1",
              spaceId: "craft",
              provider: "craft",
              title: "现场随记",
              path: "日常/现场随记.md",
              contentHash: "h-n1",
              snippet: "- [ ] 核对管夹间距",
            },
          ];
        }
        if (workbenchAction(params) === "workbenchModel") {
          backendDeferredCalled += 1;
          return { deferred: true, reason: "preempted", ruleVersion: "action-harvest-v1", items: [] };
        }
        return [];
      });
      await render(
        <ActionHarvester
          key="after-clear"
          tasks={[]}
          journals={[]}
          scope={["craft"]}
          libraries={[dida]}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={1}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      await click(button("行动捕手 · 1 条"));
      expect(backendDeferredCalled).toBe(1);
      expect(host.textContent).toContain("已为前台操作让位");
      expect(host.textContent).not.toContain("离线或未配置模型");
    } finally {
      vi.useRealTimers();
    }
  });

  it("离线或未配置模型时自动降级为显式复选框预筛并提示状态", async () => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") {
        return [
          {
            id: "doc:craft:spec-off",
            unitId: "doc:craft:spec-off",
            documentId: "spec-off",
            spaceId: "craft",
            provider: "craft",
            title: "装配规范",
            path: "2_规范与标准/装配规范.md",
            contentHash: "h-spec-off",
            snippet: "规范条款：必须得找工程部确认尺寸。\n- [ ] 更新规范附录版本",
          },
          {
            id: "doc:craft:note-off",
            unitId: "doc:craft:note-off",
            documentId: "note-off",
            spaceId: "craft",
            provider: "craft",
            title: "现场随记",
            path: "日常/现场随记.md",
            contentHash: "h-note-off",
            snippet: "明天得找结构组确认夹具\n- [ ] 补拍线束照片",
          },
        ];
      }
      if (action === "workbenchModel") {
        throw new Error("未配置模型或网络离线");
      }
      return [];
    });

    try {
      await render(
        <ActionHarvester
          tasks={[]}
          journals={[]}
          scope={null}
          libraries={[dida]}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={0}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      await click(button("行动捕手 · 2 条"));
      expect(host.textContent).toContain("已降级为显式复选框");
      expect(button("重试 AI 扫描")).toBeDefined();
      expect(host.textContent).toContain("更新规范附录版本");
      expect(host.textContent).toContain("补拍线束照片");
      expect(host.textContent).not.toContain("必须得找工程部确认尺寸");
    } finally {
      vi.useRealTimers();
    }
  });

  it("支持 wait 预填等待抽屉、AI 关联已有任务、已扫文档单篇重扫与去套壳参考上下文弹窗", async () => {
    vi.useFakeTimers();
    const writes: string[] = [];
    let harvestCalls = 0;
    const fullMemoryBody =
      "负责 T29 尾盖密封件耐温报告，常规节点每周五复核——仅适用于试装阶段，量产冻结后自动失效。";
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (command === "shared_memory") {
        return {
          configured: true,
          entries: [
            {
              id: "mem-1",
              topicKey: "huatong",
              projectId: "proj-t29",
              title: "华通 = T29 密封件供应商",
              kind: "decision",
              version: 2,
              state: "active",
              body: fullMemoryBody,
            },
            {
              id: "mem-2",
              topicKey: "old-rule",
              projectId: "",
              title: "旧版周报口径",
              kind: "rule",
              version: 1,
              state: "inactive",
              body: "早期停用的规则",
            },
          ],
          proposals: [],
          projects: [
            { id: "proj-t29", name: "T29 线束" },
            { id: "proj-hub", name: "Hub 开发" },
          ],
          selection: { projectId: "", enabled: true },
        };
      }
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") {
        return [
          {
            id: "doc:craft:mix-1",
            unitId: "doc:craft:mix-1",
            documentId: "mix-1",
            spaceId: "craft",
            provider: "craft",
            title: "T29 线束试装协调",
            path: "项目/T29 线束/试装协调.md",
            contentHash: "h-mix-1",
            snippet: [
              "等密封件供应商明天补发耐温报告，否则卡住试装",
              "华通那边报告发过来了",
              "待确认：旧图纸有歧义",
            ].join("\n"),
          },
        ];
      }
      if (action === "workbenchModel") {
        harvestCalls += 1;
        return {
          deferred: false,
          ruleVersion: HARVEST_RULE_VERSION,
          memoryAudit: {
            projectId: "proj-t29",
            scopeLabel: "个人通用 + T29 线束",
            provided: [
              {
                id: "mem-1",
                version: 2,
                kind: "decision",
                projectId: "proj-t29",
                scopeName: "T29 线束",
                title: "华通 = T29 密封件供应商",
                body: fullMemoryBody,
              },
            ],
            omittedByScope: 1,
            omittedByRelevance: 0,
            omittedByBudget: 0,
          },
          items: [
            {
              source: "1",
              verdict: "uncertain",
              confidence: "low",
              text: "确认旧图纸歧义",
              quote: "待确认：旧图纸有歧义",
              reason: "归属人尚不明确",
              verify: true,
              relatedTaskId: "",
              waitWho: "",
              waitWhat: "",
              waitReview: "",
              waitBlocking: false,
            },
            {
              source: "1",
              verdict: "wait",
              confidence: "high",
              text: "跟进密封件供应商耐温报告",
              quote: "等密封件供应商明天补发耐温报告，否则卡住试装",
              reason: "等待供应商交付且阻塞试装",
              verify: false,
              relatedTaskId: "",
              waitWho: "密封件供应商",
              waitWhat: "耐温报告",
              waitReview: "2026-11-26",
              waitBlocking: true,
            },
            {
              source: "1",
              verdict: "action",
              confidence: "high",
              text: "核对华通发来的耐温报告",
              quote: "华通那边报告发过来了",
              reason: "已有任务的新进展回复",
              verify: false,
              relatedTaskId: identity(t),
              waitWho: "",
              waitWhat: "",
              waitReview: "",
              waitBlocking: false,
            },
          ],
        };
      }
      if (action === "createTask" || action === "prepareNote" || action === "submitNote") {
        writes.push(action);
      }
      return [];
    });

    try {
      await render(
        <ActionHarvester
          tasks={[t]}
          meta={() => ({ ...emptyMeta(), waits: [wait] })}
          journals={[]}
          scope={null}
          libraries={[dida]}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={0}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });

      await click(button("行动捕手 · 3 条"));
      const titles = Array.from(host.querySelectorAll<HTMLTextAreaElement>("textarea.aw-clue-title")).map(
        (el) => el.value,
      );
      // High-confidence wait/action appear before uncertain item.
      expect(titles).toEqual(["跟进密封件供应商耐温报告", "核对华通发来的耐温报告", "确认旧图纸歧义"]);
      // AI relatedTaskId links short log directly to existing task.
      expect(host.textContent).toContain("匹配已有任务：" + t.title);

      // Wait guidance opens pre-filled wait drawer directly.
      await click(button("建议设为等待 · 等 密封件供应商"));
      const drawer = host.querySelector<HTMLFormElement>(".aw-clue-drawer")!;
      expect(drawer).not.toBeNull();
      const textInputs = drawer.querySelectorAll<HTMLInputElement>('input:not([type="date"]):not([type="checkbox"])');
      expect(textInputs[0].value).toBe("密封件供应商");
      expect(textInputs[1].value).toContain("耐温报告");
      expect(drawer.querySelector<HTMLInputElement>('input[type="date"]')?.value).toBe("2026-11-26");
      expect(drawer.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);

      // Scanned docs drawer lists scanned unit and supports single-doc rescan.
      await click(button("已增量阅读 1 段日志与文档"));
      expect(host.textContent).toContain("T29 线束试装协调");
      await click(button("重扫此篇"));
      expect(harvestCalls).toBe(2);

      // Un-nested context dialog shows provided memories (full text + scope), all saved memories by default (even when personal scope is empty), and live task progress without chat-specific wording.
      await click(button("记忆与进展"));
      expect(host.textContent).toContain("行动捕手参考上下文");
      expect(host.textContent).not.toContain("本对话记忆");
      expect(host.textContent).toContain("最近扫描实际提供的长期记忆 (1)");
      expect(host.textContent).toContain("华通 = T29 密封件供应商");
      expect(host.textContent).toContain("仅适用于试装阶段，量产冻结后自动失效");
      expect(host.textContent).toContain("其他项目隔离 1 条");
      expect(host.textContent).toContain("1 条启用 · 1 条停用");
      expect(host.textContent).toContain("全部 (1)");
      expect(host.textContent).toContain("显示空项目 (1)");
      expect(host.textContent).not.toContain("Hub 开发 (0)");
      await click(button("显示空项目 (1)"));
      expect(host.textContent).toContain("Hub 开发 (0)");
      await click(button("当前任务进展"));
      expect(host.textContent).toContain(t.title);
      expect(host.textContent).toContain("支架数模");
      expect(writes).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("按材料所属项目分批调用模型，隔离甲乙项目长期记忆不串味", async () => {
    vi.useFakeTimers();
    const batches: Array<{ projectId: unknown; titles: string[] }> = [];
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (command === "shared_memory") {
        return {
          configured: true,
          entries: [],
          proposals: [],
          projects: [
            { id: "proj-t29", name: "T29 线束" },
            { id: "proj-hub", name: "Hub 开发" },
          ],
          selection: { projectId: "", enabled: true },
        };
      }
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") {
        return [
          {
            id: "doc:craft:t29",
            unitId: "doc:craft:t29",
            documentId: "t29",
            spaceId: "craft",
            provider: "craft",
            title: "T29 线束排查",
            path: "项目/T29 线束/排查.md",
            contentHash: "h-t29",
            snippet: "明天核对华通耐温报告。",
          },
          {
            id: "doc:craft:hub",
            unitId: "doc:craft:hub",
            documentId: "hub",
            spaceId: "craft",
            provider: "craft",
            title: "Hub 开发周记",
            path: "项目/Hub 开发/周记.md",
            contentHash: "h-hub",
            snippet: "周五前整理原型差异。",
          },
          {
            id: "doc:craft:daily",
            unitId: "doc:craft:daily",
            documentId: "daily",
            spaceId: "craft",
            provider: "craft",
            title: "日常随记",
            path: "随记/日常.md",
            contentHash: "h-daily",
            snippet: "买明天回苏州的车票。",
          },
        ];
      }
      if (action === "workbenchModel") {
        const args = (params as { args: Record<string, unknown> }).args;
        const materials = (args.materials as Array<{ title: string }>) || [];
        batches.push({
          projectId: args.memoryProjectId,
          titles: materials.map((m) => m.title),
        });
        return {
          deferred: false,
          ruleVersion: HARVEST_RULE_VERSION,
          items: [],
        };
      }
      return [];
    });

    try {
      await render(
        <ActionHarvester
          tasks={[]}
          journals={[]}
          scope={null}
          libraries={[dida]}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={0}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      // Three documents from 3 distinct memory scopes MUST be sent in 3 separate batches, never mixed!
      expect(batches).toEqual([
        { projectId: "proj-t29", titles: ["T29 线束排查"] },
        { projectId: "proj-hub", titles: ["Hub 开发周记"] },
        { projectId: "", titles: ["日常随记"] },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("行动捕手状态条右侧复用全局模型状态展示当前生效模型，并可一键直达模型设置", async () => {
    const openedSettings = vi.fn();
    window.addEventListener("hub:open-codex-settings", openedSettings);
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "model_runtime") {
        return {
          settings: {
            provider: "deepseek",
            model: "deepseek-chat",
            reasoningEffort: "none",
            fast: false,
            maxConcurrent: 2,
          },
          jobs: [],
          revision: 2,
        };
      }
      return [];
    });
    try {
      await render(
        <ActionHarvester
          tasks={[]}
          journals={[journal]}
          scope={null}
          libraries={[dida]}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={0}
        />,
      );
      await click(button("行动捕手 · 1 条"));
      const modelBtn = host.querySelector<HTMLButtonElement>(".aw-harvester-model-btn")!;
      expect(modelBtn).not.toBeNull();
      expect(modelBtn.textContent).toContain("deepseek-chat · 无推理 · DeepSeek");
      await click(modelBtn);
      expect(openedSettings).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("hub:open-codex-settings", openedSettings);
    }
  });

  it("库级范围默认选中飞书工作库与工作日志，关闭与勾选持久化保留，并分开显示同步时间与待读进度", async () => {
    vi.useFakeTimers();
    const feishuLib: LibrarySummary = {
      id: "feishu-work",
      provider: "feishu",
      name: "飞书工作知识库",
      connected: true,
      documentCount: 18,
      lastSync: "23:15",
      excludedPaths: [],
    };
    const craftLib: LibrarySummary = {
      id: "craft-proj",
      provider: "craft",
      name: "Craft 项目库",
      connected: true,
      documentCount: 42,
      lastSync: "22:40",
      excludedPaths: [],
    };
    const obsidianLib: LibrarySummary = {
      id: "obs-notes",
      provider: "obsidian",
      name: "Obsidian 笔记库",
      connected: true,
      documentCount: 200,
      lastSync: "21:00",
      excludedPaths: [],
    };
    const docScopes: Array<unknown> = [];
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") {
        const args = (params as { args: Record<string, unknown> }).args;
        docScopes.push(args.scope);
        const scopeIds = Array.isArray(args.scope) ? (args.scope as string[]) : [];
        const units = [];
        if (scopeIds.includes("feishu-work")) {
          units.push({
            id: "doc:feishu-work:m1",
            unitId: "doc:feishu-work:m1",
            documentId: "m1",
            spaceId: "feishu-work",
            provider: "feishu",
            title: "T29 周会",
            path: "飞书/T29 周会.md",
            contentHash: "h-fs-1",
            snippet: "周五我找供应商要新版报价。",
          });
        }
        if (scopeIds.includes("craft-proj")) {
          units.push({
            id: "doc:craft-proj:c1",
            unitId: "doc:craft-proj:c1",
            documentId: "c1",
            spaceId: "craft-proj",
            provider: "craft",
            title: "线束评审",
            path: "项目/线束评审.md",
            contentHash: "h-cr-1",
            snippet: "下周二复核线束固定点。",
          });
        }
        return { units, hasMore: false, nextCursor: null, totalDocs: units.length, pageDocCount: units.length };
      }
      if (action === "workbenchModel") {
        return { deferred: false, ruleVersion: HARVEST_RULE_VERSION, items: [] };
      }
      return [];
    });

    const allLibs = [dida, feishuLib, craftLib, obsidianLib];
    try {
      await render(
        <ActionHarvester
          tasks={[]}
          journals={[journal]}
          scope={null}
          libraries={allLibs}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={0}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      // Default scope selects ONLY Feishu library (plus journals), NOT Craft or Obsidian.
      expect(docScopes[0]).toEqual(["feishu-work"]);

      await click(button("行动捕手"));
      // Sync time and harvest completion are displayed distinctly.
      expect(host.textContent).toContain("来源同步：飞书工作知识库 同步至 23:15 · 工作日志已启用");
      expect(host.textContent).toContain("捕手已读完");

      // Open source picker, turn OFF Feishu and turn ON Craft.
      await click(button("读取范围 (2)"));
      const checkboxes = Array.from(host.querySelectorAll<HTMLInputElement>('.aw-harvester-sources input[type="checkbox"]'));
      // Order: [工作日志, 飞书工作知识库, Craft 项目库, Obsidian 笔记库]
      expect(checkboxes.map((cb) => cb.checked)).toEqual([true, true, false, false]);
      await act(async () => {
        checkboxes[1].click(); // Turn off Feishu
      });
      await act(async () => {
        checkboxes[2].click(); // Turn on Craft
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(docScopes[docScopes.length - 1]).toEqual(["craft-proj"]);

      // Remounting persists user's disabled Feishu & enabled Craft choices across restarts!
      docScopes.length = 0;
      await render(<div />);
      await render(
        <ActionHarvester
          tasks={[]}
          journals={[journal]}
          scope={null}
          libraries={allLibs}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={1}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(docScopes[0]).toEqual(["craft-proj"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("游标分页突破 40 篇上限，连续拉取多页不遗漏", async () => {
    vi.useFakeTimers();
    const feishuLib: LibrarySummary = {
      id: "feishu-work",
      provider: "feishu",
      name: "飞书工作知识库",
      connected: true,
      documentCount: 45,
      lastSync: "23:18",
      excludedPaths: [],
    };
    const pageRequests: Array<Record<string, unknown>> = [];
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") {
        const args = (params as { args: Record<string, unknown> }).args;
        pageRequests.push(args);
        if (!args.cursor) {
          const page1 = Array.from({ length: 40 }, (_, i) => ({
            id: `doc:feishu-work:d${i}`,
            unitId: `doc:feishu-work:d${i}`,
            documentId: `d${i}`,
            spaceId: "feishu-work",
            provider: "feishu",
            title: `周会 ${i}`,
            path: `周会/周会-${i}.md`,
            contentHash: `h-${i}`,
            snippet: `记录 ${i}`,
          }));
          return {
            units: page1,
            hasMore: true,
            nextCursor: { modifiedAt: 1000, spaceId: "feishu-work", docId: "d39" },
            totalDocs: 45,
            pageDocCount: 40,
          };
        }
        const page2 = Array.from({ length: 5 }, (_, i) => ({
          id: `doc:feishu-work:d${40 + i}`,
          unitId: `doc:feishu-work:d${40 + i}`,
          documentId: `d${40 + i}`,
          spaceId: "feishu-work",
          provider: "feishu",
          title: `周会 ${40 + i}`,
          path: `周会/周会-${40 + i}.md`,
          contentHash: `h-${40 + i}`,
          snippet: `记录 ${40 + i}`,
        }));
        return {
          units: page2,
          hasMore: false,
          nextCursor: null,
          totalDocs: 45,
          pageDocCount: 5,
        };
      }
      if (action === "workbenchModel") {
        return { deferred: false, ruleVersion: HARVEST_RULE_VERSION, items: [] };
      }
      return [];
    });

    try {
      await render(
        <ActionHarvester
          tasks={[]}
          journals={[]}
          scope={null}
          libraries={[dida, feishuLib]}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={0}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(pageRequests).toHaveLength(2);
      expect(pageRequests[0].paginated).toBe(true);
      expect(pageRequests[1].cursor).toEqual({ modifiedAt: 1000, spaceId: "feishu-work", docId: "d39" });
      await click(button("行动捕手"));
      expect(host.textContent).toContain("已按内容哈希缓存 45 段（45 篇文档）");
    } finally {
      vi.useRealTimers();
    }
  });

  it("周四收到报价等待回传联动：一键标为已收到解除原等待项并加入下一步，保留出处不重复建任务", async () => {
    vi.useFakeTimers();
    const quoteWait = {
      id: "w-quote",
      who: "供应商",
      what: "新版报价",
      review: "2026-11-27",
      blocking: true,
    };
    let taskMeta: ActionMeta = { ...emptyMeta(), waits: [quoteWait], steps: [] };
    const noteActions: string[] = [];
    const bodies: string[] = [];
    const createdTasks: unknown[] = [];

    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") {
        return [
          {
            id: "doc:feishu:t29-meet@chunk:abcdef0123456789",
            unitId: "doc:feishu:t29-meet@chunk:abcdef0123456789",
            documentId: "t29-meet",
            spaceId: "feishu",
            provider: "feishu",
            title: "T29 周会",
            path: "飞书/T29 周会.md",
            sectionHeading: "2026-11-26 周会",
            contentHash: "h-thu-1",
            snippet: "报价收到了，明天我核一下运费。",
          },
        ];
      }
      if (action === "workbenchModel") {
        const args = (params as { args: { memory: { activeWaits: Array<{ waitId: string }> } } }).args;
        // Verify waitId is passed into activeWaits context!
        expect(args.memory.activeWaits[0]?.waitId).toBe("w-quote");
        return {
          deferred: false,
          ruleVersion: HARVEST_RULE_VERSION,
          items: [
            {
              source: "1",
              verdict: "action",
              confidence: "high",
              text: "核对运费",
              quote: "报价收到了，明天我核一下运费。",
              reason: "等待项已收到并提出下一步",
              verify: false,
              relatedTaskId: identity(t),
              resolveWaitId: "w-quote",
              nextStepText: "核对运费",
              waitWho: "",
              waitWhat: "",
              waitReview: "",
              waitBlocking: false,
            },
          ],
        };
      }
      if (action === "prepareNote") {
        noteActions.push("prepareNote");
        bodies.push((params as { args: { text: string } }).args.text);
        return { id: "note-1", state: "prepared" };
      }
      if (action === "inspectNote") {
        expect((params as {args: {id: string}}).args.id).toBe("note-1");
        noteActions.push("inspectNote");
        return { id: "note-1", state: "retryable" };
      }
      if (action === "submitNote") {
        noteActions.push("submitNote");
        return { id: "note-1", state: noteActions.includes("inspectNote") ? "confirmed" : "unknown" };
      }
      if (action === "createTask") {
        createdTasks.push(params);
      }
      return [];
    });

    const onSelect = vi.fn();
    try {
      await render(
        <ActionHarvester
          tasks={[t]}
          meta={() => taskMeta}
          journals={[]}
          scope={null}
          libraries={[dida]}
          day={day}
          onUpdate={async (_task, change) => {
            taskMeta = change(taskMeta);
          }}
          onRefresh={async () => {}}
          onSelect={onSelect}
          revision={0}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      await click(button("行动捕手 · 1 条"));
      expect(host.textContent).toContain("等待回传进展");
      expect(host.textContent).toContain("建议将原任务等待项「等 供应商 · 新版报价」标为已收到，并加入下一步「核对运费」");

      await click(button("标为已收到并加下一步"));
      expect(host.querySelector('[aria-label="滴答远端追加预览"]')).not.toBeNull();
      expect(noteActions).toEqual(["prepareNote"]);
      await click(button("确认追加到滴答"));
      expect(taskMeta.waits[0].resolved).toBe(day);
      expect(taskMeta.steps.map((s) => ({ text: s.text, done: s.done }))).toEqual([{ text: "核对运费", done: false }]);
      expect(taskMeta.links).toHaveLength(1);
      expect(taskMeta.note).toContain("报价收到了，明天我核一下运费。");
      await click(button("继续核对并追加到原任务"));
      expect(host.querySelector('[aria-label="滴答远端追加预览"]')).not.toBeNull();
      await click(button("确认追加到滴答"));
      expect(bodies[0]).toContain("下一步：核对运费");
      expect(bodies).toHaveLength(1);
      expect(taskMeta.steps).toHaveLength(1);
      expect(noteActions).toEqual(["prepareNote", "submitNote", "inspectNote", "submitNote"]);
      expect(createdTasks).toEqual([]);
      expect(onSelect).toHaveBeenCalledWith(t);
    } finally {
      vi.useRealTimers();
    }
  });

  it("同句拆出两条不同行动不会因相同 quote 被去重吞掉；且存在同名任务时精确 resolveWaitId 仍自动展示等待回传进展", async () => {
    vi.useFakeTimers();
    const sameTitleA = {
      ...t,
      id: "task-quote-1",
      sourceId: "task-quote-1",
      documentId: "task-quote-1",
      title: "核对华通报价",
      collectionName: "第一轮",
    };
    const sameTitleB = {
      ...t,
      id: "task-quote-2",
      sourceId: "task-quote-2",
      documentId: "task-quote-2",
      title: "核对华通报价",
      collectionName: "第二轮",
    };
    const metaA: ActionMeta = {
      ...emptyMeta(),
      waits: [{ id: "w-huatong", who: "华通", what: "新版报价", review: "2026-11-27" }],
    };
    const quote = "华通的新版报价收到了，明天我核运费，顺便约结构组复核支架。";
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (command === "shared_memory") return { projects: [], entries: [] };
      const action = workbenchAction(params);
      if (action === "workbenchDocuments") {
        return {
          units: [
            {
              id: "doc:feishu:t29-multi",
              unitId: "doc:feishu:t29-multi",
              spaceId: "feishu",
              libraryId: "feishu",
              documentId: "t29-multi",
              title: "T29 周会",
              path: "T29/周会.md",
              provider: "feishu",
              modifiedAt: 1795600000,
              contentHash: "hash-multi",
              snippet: quote,
            },
          ],
          hasMore: false,
          nextCursor: null,
          totalDocs: 1,
          pageDocCount: 1,
        };
      }
      if (action === "workbenchModel") {
        return {
          deferred: false,
          ruleVersion: HARVEST_RULE_VERSION,
          items: [
            {
              source: "1",
              verdict: "action",
              confidence: "high",
              text: "核对运费",
              quote,
              reason: "华通报价已到，解除对应等待项",
              verify: false,
              relatedTaskId: identity(sameTitleA),
              resolveWaitId: "w-huatong",
              nextStepText: "核对运费",
              waitWho: "",
              waitWhat: "",
              waitReview: "",
              waitBlocking: false,
            },
            {
              source: "1",
              verdict: "action",
              confidence: "high",
              text: "约结构组复核支架",
              quote,
              reason: "同句中另一项独立行动",
              verify: false,
              relatedTaskId: "",
              resolveWaitId: "",
              nextStepText: "",
              waitWho: "",
              waitWhat: "",
              waitReview: "",
              waitBlocking: false,
            },
          ],
        };
      }
      return [];
    });

    try {
      await render(
        <ActionHarvester
          tasks={[sameTitleA, sameTitleB]}
          meta={(task) => (task.id === sameTitleA.id ? metaA : emptyMeta())}
          journals={[]}
          scope={null}
          libraries={[dida]}
          day={day}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
          revision={0}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      // Both actions split from the exact same quote MUST survive!
      await click(button("行动捕手 · 2 条"));
      expect(host.textContent).toContain("等待回传进展");
      expect(host.textContent).toContain("标为已收到并加下一步");
      const titles = [...host.querySelectorAll<HTMLTextAreaElement>("textarea.aw-clue-title")].map((el) => el.value);
      expect(titles).toEqual(expect.arrayContaining(["核对运费", "约结构组复核支架"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("已匹配线索操作栏仅展示关联、仍新建待办与忽略；未匹配线索记住上次所选滴答清单且支持 Esc 关闭抽屉", async () => {
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (command === "shared_memory") return { projects: [], entries: [] };
      if (workbenchAction(params) === "createTask") {
        return { state: "confirmed", task: { ...t, id: "created-1", sourceId: "created-1", collectionName: "T29" } };
      }
      return [];
    });
    const unmatchedJournal: QuickJournalItem = {
      ...journal,
      record: { ...journal.record, id: "r-unmatched", text: "待确认：周五前整理线束评审清单" },
      body: "待确认：周五前整理线束评审清单",
    };
    await render(
      <ActionHarvester
        tasks={[t]}
        journals={[journal, unmatchedJournal]}
        scope={null}
        libraries={[dida]}
        day={day}
        onUpdate={async () => {}}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    await click(button("行动捕手"));
    const cards = [...host.querySelectorAll<HTMLElement>(".aw-clue-list > article")];
    expect(cards).toHaveLength(2);
    // Card 1 matches `t`: clean 3-button bar without cluttering `采纳并排入今天` / `设为等待`.
    expect(cards[0].textContent).toContain("关联并补充至已有任务");
    expect(cards[0].textContent).toContain("仍新建待办");
    expect(cards[0].textContent).not.toContain("采纳并排入今天");
    // Clicking `仍新建待办` opens drawer where all 3 modes are available, and Esc closes it.
    await click([...cards[0].querySelectorAll("button")].find((b) => b.textContent?.includes("仍新建待办"))!);
    const drawer = cards[0].querySelector<HTMLFormElement>(".aw-clue-drawer")!;
    expect(drawer).toBeTruthy();
    expect(drawer.querySelector(".aw-clue-drawer-tabs")).toBeTruthy();
    await act(async () => {
      drawer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(cards[0].querySelector(".aw-clue-drawer")).toBeNull();

    // Card 2 is unmatched: shows clean 2 primary actions (no duplicate "采纳并排入今天"); drawer puts "同时排入今日计划" as a checkbox!
    expect(cards[1].textContent).toContain("＋ 采纳到待办");
    expect(cards[1].textContent).not.toContain("采纳并排入今天");
    expect(cards[1].textContent).toContain("设为等待");
    await click([...cards[1].querySelectorAll("button")].find((b) => b.textContent?.includes("＋ 采纳到待办"))!);
    expect(cards[1].querySelector(".aw-clue-drawer-tabs")).toBeNull();
    expect(cards[1].querySelector('input[aria-label="同时排入今日计划"]')).toBeTruthy();
    const select = cards[1].querySelector<HTMLSelectElement>('select[aria-label="目标清单"]')!;
    await act(async () => {
      select.value = "project";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(button("确认采纳到待办"));
    expect(read<string>("harvester.lastProject", "")).toBe("project");
    expect(host.textContent).toContain("已写入滴答");
  });

  it("行动捕手参考上下文支持新建项目与清理 0 条记忆的空项目", async () => {
    const actions: Array<Record<string, unknown>> = [];
    let projects = [
      { id: "p-hub", name: "Hub 开发" },
      { id: "p-old", name: "HBM-01B 联合验收 A" },
    ];
    const entries = [
      {
        id: "m-hub",
        projectId: "p-hub",
        topicKey: "rule-1",
        title: "归档规则",
        kind: "rule",
        version: 1,
        state: "active",
        body: "保持原位更新。",
      },
    ];
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (command === "shared_memory") {
        const args = (params as { args: Record<string, unknown> }).args;
        actions.push(args);
        if (args.action === "createProject") {
          projects = [...projects, { id: "p-t29", name: String(args.name) }];
        } else if (args.action === "deleteProject") {
          projects = projects.filter((p) => p.id !== args.projectId);
        }
        return { configured: true, projects, entries, proposals: [], selection: { projectId: "", enabled: true } };
      }
      return [];
    });
    await render(
      <ActionHarvester
        tasks={[t]}
        journals={[]}
        scope={null}
        libraries={[dida]}
        day={day}
        onUpdate={async () => {}}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    await click(button("行动捕手"));
    await click(button("记忆与进展"));
    await act(async () => {});
    // Expand empty projects and delete the leftover 0-entry test project.
    await click(button("显示空项目 (1)"));
    const delBtn = host.querySelector<HTMLButtonElement>('button[aria-label="删除空项目 HBM-01B 联合验收 A"]')!;
    expect(delBtn).toBeTruthy();
    await click(delBtn);
    expect(actions.some((a) => a.action === "deleteProject" && a.projectId === "p-old")).toBe(true);
    // Create a new project right inside the dialog.
    await click(button("新建项目"));
    const input = host.querySelector<HTMLInputElement>('input[aria-label="新项目名称"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "T29 线束");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("创建"));
    expect(actions.some((a) => a.action === "createProject" && a.name === "T29 线束")).toBe(true);
  });

  it("D01：AI 判为独立新建的线索不因共享批次词预选其他任务，仍保留手动关联入口", async () => {
    vi.useFakeTimers();
    const existingQuoteTask = {
      ...t,
      id: "t1",
      sourceId: "t1",
      documentId: "t1",
      title: "Axis 测试 Q1127A T1 岩松报价复核",
    };
    const quote = "明天我需要整理 Axis 测试 Q1127A 灰鹭测试托架打包单";
    const logItem = {
      ...journal,
      body: quote,
      record: { ...journal.record, id: "j1-pack", date: day, text: quote },
    };
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (workbenchAction(params) === "workbenchModel") {
        return {
          ruleVersion: HARVEST_RULE_VERSION,
          items: [
            {
              source: "1",
              text: "整理 Axis 测试 Q1127A 灰鹭测试托架打包单",
              quote,
              verdict: "action",
              confidence: "high",
              reason: "与岩松报价复核可分别交付，建议独立新建。",
              relatedTaskId: "",
            },
          ],
        };
      }
      return [];
    });
    try {
      await render(
        <ActionHarvester
          tasks={[existingQuoteTask]}
          journals={[logItem]}
          scope={null}
          libraries={[dida]}
          day={day}
          revision={0}
          onUpdate={async () => {}}
          onRefresh={async () => {}}
          onSelect={() => {}}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
      await click(button("行动捕手 · 1 条"));
      expect(button("关联并补充至已有任务")).toBeUndefined();
      expect(button("＋ 采纳到待办")).toBeDefined();
      expect(button("发现 1 项名称相近任务")).toBeDefined();
      await click(button("发现 1 项名称相近任务"));
      const select = host.querySelector<HTMLSelectElement>('select[aria-label="关联已有任务"]')!;
      expect(select.value).toBe("");
      await act(async () => {
        select.value = identity(existingQuoteTask);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(button("关联并补充至已有任务")).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("D03：捕手读取范围与 AI 安排弹层按 Esc 优先关闭自身且不穿透到主窗隐藏监听", async () => {
    const { isInsideKeyboardDialog } = await import("./AppKeyboardScope");
    const windowHideCalls: string[] = [];
    const appEscapeListener = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !isInsideKeyboardDialog(event.target)) {
        windowHideCalls.push("hide");
      }
    };
    window.addEventListener("keydown", appEscapeListener, true);
    try {
      await render(
        <>
          <ActionHarvester
            tasks={[t]}
            journals={[]}
            scope={null}
            libraries={[dida]}
            day={day}
            revision={0}
            onUpdate={async () => {}}
            onRefresh={async () => {}}
            onSelect={() => {}}
          />
          <ActionTodayPlan tasks={[]} day={day} meta={() => emptyMeta()} onPlan={async () => {}} />
        </>,
      );
      await click(button("行动捕手"));
      await click(button("读取范围"));
      expect(host.querySelector(".aw-harvester-sources")).not.toBeNull();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector(".aw-harvester-sources")).toBeNull();
      expect(windowHideCalls).toEqual([]);

      await click(button("AI 安排今天"));
      expect(host.querySelector(".aw-suggestions")).not.toBeNull();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(host.querySelector(".aw-suggestions")).toBeNull();
      expect(windowHideCalls).toEqual([]);
    } finally {
      window.removeEventListener("keydown", appEscapeListener, true);
    }
  });

  it("D04：纯文字工作日志在线索与备料卡均提供逐条定位原日志入口", async () => {
    const pureTextJournal: QuickJournalItem = {
      ...journal,
      record: { ...journal.record, id: "j1-pure-text", date: "2026-11-27", text: "纯文字现场记录", attachments: [] },
      body: "纯文字现场记录",
    };
    const material: Material = {
      id: "quote-j1",
      originId: JSON.stringify(["journal", pureTextJournal.libraryId, pureTextJournal.record.id]),
      journalId: pureTextJournal.record.id,
      title: "2026-11-27 现场日志",
      date: "2026-11-27",
      text: pureTextJournal.body,
    };
    const located: Array<{ id: string; date?: string }> = [];
    await render(
      <>
        <Materials
          items={[material]}
          journals={[pureTextJournal]}
          appearance="clue"
          onOpenJournal={(target) => located.push(target)}
        />
        <Materials
          items={[material]}
          journals={[pureTextJournal]}
          appearance="full"
          onOpenJournal={(target) => located.push(target)}
        />
      </>,
    );
    const clueBtn = host.querySelector<HTMLButtonElement>("button.aw-clue-source")!;
    expect(clueBtn).not.toBeNull();
    await click(clueBtn);
    expect(located).toEqual([{ id: "j1-pure-text", date: "2026-11-27" }]);

    const locateBtn = button("定位原日志");
    expect(locateBtn).toBeDefined();
    await click(locateBtn);
    expect(located).toEqual([
      { id: "j1-pure-text", date: "2026-11-27" },
      { id: "j1-pure-text", date: "2026-11-27" },
    ]);
  });

  it("D05：宽窗默认展开的详情移出今日计划后保持原任务，不静默切到另一条任务", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
    const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
    const taskA = { ...t, id: "task-a", sourceId: "task-a", title: "Q1127A T1 岩松报价" };
    const taskB = { ...t, id: "task-b", sourceId: "task-b", title: "Q1127A T0 另一条任务" };
    dashboard.tasks = [taskB, taskA];
    await write("task." + identity(taskA), { ...emptyMeta(), day: today });
    await render(<TaskWorkspace libraries={[dida]} desktopSidebarVisible />);
    const detailHeading = () => host.querySelector("aside.aw-detail h2")?.textContent;
    expect(detailHeading()).toBe(taskA.title);
    await click(button("已在今日计划"));
    expect(detailHeading()).toBe(taskA.title);
    expect(read<ActionMeta>("task." + identity(taskA), emptyMeta()).day).toBe("");
    await click(button("加入今日计划"));
    expect(detailHeading()).toBe(taskA.title);
    expect(read<ActionMeta>("task." + identity(taskA), emptyMeta()).day).toBe(today);
    expect(read<ActionMeta>("task." + identity(taskB), emptyMeta()).day).toBeUndefined();
  });

  it("D06：滴答字段编辑取消预览后调用后端撤销，重开不再恢复旧确认，且保留 unknown 回执", async () => {
    const { ActionSourceFields } = await import("./ActionSourceFields");
    let currentState: "none" | "prepared" | "cancelled" | "unknown" = "none";
    const row = () => ({
      id: "field-preview-1",
      taskId: t.id,
      sourceId: t.sourceId,
      libraryName: "滴答",
      state: currentState,
      before: "",
      after: "",
      changes: { title: "修改后的标题" },
      updatedAt: 1,
    });
    vi.mocked(invoke).mockImplementation(async (_command, params) => {
      const action = workbenchAction(params);
      if (action === "prepareFields") {
        currentState = "prepared";
        return row();
      }
      if (action === "cancelNote") {
        if (currentState === "prepared") currentState = "cancelled";
        return row();
      }
      if (action === "listFields") return currentState === "none" ? [] : [row()];
      return [];
    });
    await render(<ActionSourceFields task={t} />);
    const details = host.querySelector<HTMLDetailsElement>("details")!;
    details.open = true;
    const input = host.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "修改后的标题");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("核对滴答原任务"));
    expect(button("确认修改滴答")).toBeDefined();
    await click(button("取消"));
    expect(currentState).toBe("cancelled");
    expect(button("确认修改滴答")).toBeUndefined();
    expect(input.disabled).toBe(false);
    // Close and reopen <details>: cancelled preview must NOT resurrect.
    await act(async () => {
      details.open = false;
      details.dispatchEvent(new Event("toggle"));
    });
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
    });
    expect(button("确认修改滴答")).toBeUndefined();
    expect(button("核对滴答原任务")).toBeDefined();

    // Unknown write receipt must still be recovered on reopen.
    currentState = "unknown";
    await act(async () => {
      details.open = false;
      details.dispatchEvent(new Event("toggle"));
    });
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
    });
    expect(button("核对原操作")).toBeDefined();
    expect(button("取消")).toBeUndefined();
  });

  it("行动捕手参考上下文采用左父级归属右子项记忆结构，切换空项目时不跳位不丢焦点", async () => {
    const projects = [
      { id: "p-hub", name: "Hub 开发" },
      { id: "p-empty", name: "HBM-01B 联合验收 A" },
    ];
    const entries = [
      {
        id: "m-hub",
        projectId: "p-hub",
        topicKey: "rule-1",
        title: "助手工作过程方案归档规则",
        kind: "rule",
        version: 1,
        state: "active",
        body: "保持原位更新。",
      },
    ];
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (command === "shared_memory") {
        return { configured: true, projects, entries, proposals: [], selection: { projectId: "", enabled: true } };
      }
      return [];
    });
    await render(
      <ActionHarvester
        tasks={[t]}
        journals={[]}
        scope={null}
        libraries={[dida]}
        day={day}
        onUpdate={async () => {}}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    await click(button("行动捕手"));
    await click(button("记忆与进展"));
    await act(async () => {});

    const scopePane = host.querySelector<HTMLElement>(".aw-memory-scope-pane")!;
    const detailPane = host.querySelector<HTMLElement>(".aw-memory-detail-pane")!;
    expect(scopePane).toBeTruthy();
    expect(detailPane).toBeTruthy();
    expect(detailPane.querySelector(".aw-memory-detail-title")?.textContent).toContain("全部范围");

    // Switching to a populated project updates the right child panel heading and filters child memories.
    await click(button("Hub 开发 (1)"));
    expect(detailPane.querySelector(".aw-memory-detail-title")?.textContent).toContain("Hub 开发");
    expect(detailPane.textContent).toContain("助手工作过程方案归档规则");

    // Expanding and clicking an empty project must keep the exact same button instance in place (no jump/remount).
    await click(button("显示空项目 (1)"));
    const emptyBtnBefore = [...scopePane.querySelectorAll<HTMLButtonElement>(".aw-memory-scope-btn")].find((b) =>
      b.textContent?.includes("HBM-01B 联合验收 A (0)"),
    )!;
    expect(emptyBtnBefore).toBeTruthy();
    const indexBefore = [...scopePane.querySelectorAll<HTMLButtonElement>(".aw-memory-scope-btn")].indexOf(
      emptyBtnBefore,
    );
    emptyBtnBefore.focus();
    await click(emptyBtnBefore);

    const buttonsAfter = [...scopePane.querySelectorAll<HTMLButtonElement>(".aw-memory-scope-btn")];
    expect(buttonsAfter[indexBefore]).toBe(emptyBtnBefore);
    expect(emptyBtnBefore.getAttribute("aria-pressed")).toBe("true");
    expect(detailPane.querySelector(".aw-memory-detail-title")?.textContent).toContain("HBM-01B 联合验收 A");
    expect(detailPane.textContent).toContain("「HBM-01B 联合验收 A」下暂无已保存的长期记忆。");
  });

  it("点击 AI 安排今天在存在助手上下文时进入任务规划模式并自动填充非阻塞候选清单", async () => {
    const { AgentPanelContext, AgentTextMaterialContext } = await import("./StandaloneAgentLauncher");
    const { consumeAgentTaskPlanningRequest, useTaskPlanningSnapshot } = await import("./AgentTaskPlanning");
    const openAgent = vi.fn();
    let pendingMaterial: unknown = null;
    const setPending = vi.fn((val) => {
      pendingMaterial = val;
    });
    const blockedTask: UnifiedTask = { ...t, id: "t-blocked", sourceId: "t-blocked", documentId: "t-blocked", title: "被外部阻塞的任务" };
    const openTask: UnifiedTask = { ...t, id: "t-open", sourceId: "t-open", documentId: "t-open", title: "核对尾盖流程记录", dueAt: "2026-07-04", priority: 3 };
    const blockedMeta: ActionMeta = { ...emptyMeta(), waits: [{ id: "w1", who: "供应商", what: "回复", review: "2026-11-28", blocking: true }] };
    let latestSnapshot: ReturnType<typeof useTaskPlanningSnapshot> = null;
    function SnapshotProbe() {
      latestSnapshot = useTaskPlanningSnapshot();
      return null;
    }
    await render(
      <AgentPanelContext.Provider value={openAgent}>
        <AgentTextMaterialContext.Provider value={{ selection: null, clearSelection: () => {}, pending: null, setPending }}>
          <SnapshotProbe />
          <ActionTodayPlan
            tasks={[blockedTask, openTask]}
            day={day}
            meta={(task) => (task.id === "t-blocked" ? blockedMeta : emptyMeta())}
            onPlan={async () => {}}
          />
        </AgentTextMaterialContext.Provider>
      </AgentPanelContext.Provider>,
    );
    await click(button("AI 安排今天"));
    expect(openAgent).toHaveBeenCalledWith(null);
    expect(consumeAgentTaskPlanningRequest()).toBe(true);
    expect(setPending).toHaveBeenCalledTimes(1);
    const mat = pendingMaterial as { title: string; text: string; suggestedPrompt?: string };
    expect(mat.title).toContain("今日待办候选");
    expect(mat.text).toContain("核对尾盖流程记录");
    expect(mat.text).not.toContain("被外部阻塞的任务");
    expect(mat.suggestedPrompt).toContain("今日重点计划");
    expect(latestSnapshot).not.toBeNull();
    const snap = latestSnapshot as unknown as NonNullable<ReturnType<typeof useTaskPlanningSnapshot>>;
    expect(snap.blockedCount).toBe(1);
    expect(snap.candidates.map((c) => c.title)).toEqual(["核对尾盖流程记录"]);
  });

  it("今日聚焦优先今日计划与今日到期、折叠历史逾期，并区分异步加载与真实 0 项", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (command === "shared_memory") return { projects: [], entries: [] };
      return [];
    });
    const todayStr = new Date().toISOString().slice(0, 10);
    const localToday = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`;
    // 1. Async loading must NOT show true zero
    dashboard.tasks = [];
    dashboard.loading = true;
    dashboard.ready = false;
    await render(
      <TaskWorkspace
        libraries={[dida]}
        selectedLibraryIds={null}
        desktopSidebarVisible={true}
      />,
    );
    expect(host.querySelector('[aria-label="异步读取滴答任务"]')).not.toBeNull();
    expect(host.textContent).not.toContain("真实 0 项");

    // 2. Loaded with 0 tasks explicitly indicates Dida scope and true zero
    dashboard.loading = false;
    dashboard.ready = true;
    await render(
      <TaskWorkspace
        libraries={[dida]}
        selectedLibraryIds={null}
        desktopSidebarVisible={true}
      />,
    );
    expect(host.textContent).toContain("滴答范围");
    expect(host.textContent).toContain("真实 0 项");

    // 3. With today commitment + historical overdue: historical overdue is collapsed inside <details>
    const dueTodayTask: UnifiedTask = {
      ...t,
      id: "task-due-today",
      sourceId: "task-due-today",
      documentId: "task-due-today",
      title: "今日到期的核心评审",
      dueAt: `${localToday}T10:00:00`,
    };
    const overdueTask: UnifiedTask = {
      ...t,
      id: "task-old-overdue",
      sourceId: "task-old-overdue",
      documentId: "task-old-overdue",
      title: "十天前的历史逾期任务",
      dueAt: "2020-01-05T10:00:00",
    };
    dashboard.tasks = [dueTodayTask, overdueTask];
    expect(todayStr).toBeTruthy();
    await render(
      <TaskWorkspace
        libraries={[dida]}
        selectedLibraryIds={null}
        desktopSidebarVisible={true}
      />,
    );
    const todaySection = host.querySelector('section[aria-label="今日到期与到点催办"]');
    expect(todaySection?.textContent).toContain("今日到期的核心评审");
    expect(todaySection?.textContent).not.toContain("十天前的历史逾期任务");
    const overdueDetails = host.querySelector<HTMLDetailsElement>('details[aria-label="历史逾期"]');
    expect(overdueDetails).not.toBeNull();
    expect(overdueDetails!.open).toBe(false);
    expect(overdueDetails!.textContent).toContain("十天前的历史逾期任务");
  });

  it("行动捕手远端追加预览支持取消与仅保留本地关联，均调用 cancelNote 并分开回执", async () => {
    const cancelledIds: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_command, params) => {
      const action = workbenchAction(params);
      if (action === "prepareNote") return { state: "prepared", id: "note-preview-1", before: "原内容", after: "原内容\n\n---\nHub 建议\n新线索" };
      if (action === "cancelNote") {
        cancelledIds.push((params as { args: { id: string } }).args.id);
        return { state: "cancelled", id: "note-preview-1", before: "原内容", after: "原内容" };
      }
      if (action === "submitNote") throw new Error("should not submit when cancelled or local-only");
      return [];
    });
    let meta = emptyMeta();
    await render(
      <ActionHarvester
        tasks={[t]}
        journals={[journal]}
        scope={null}
        libraries={[]}
        day={day}
        onUpdate={async (_, f) => {
          meta = f(meta);
        }}
        onRefresh={async () => {}}
        onSelect={() => {}}
        revision={0}
      />,
    );
    await click(button("行动捕手 · 1 条"));
    await click(button("关联并补充至已有任务"));
    expect(host.querySelector('[aria-label="滴答远端追加预览"]')).not.toBeNull();

    // Cancel leaves local & remote untouched
    await click(button("取消"));
    expect(cancelledIds).toEqual(["note-preview-1"]);
    expect(meta.links).toHaveLength(0);
    expect(host.querySelector('[aria-label="行动捕手分开回执"]')?.textContent).toContain("已取消关联");
    expect(host.querySelector('[aria-label="行动捕手分开回执"]')?.textContent).toContain("已取消滴答远端追加预览");

    // Open preview again and choose local-only
    await click(button("关联并补充至已有任务"));
    await click(button("仅保留本地关联"));
    expect(cancelledIds).toEqual(["note-preview-1", "note-preview-1"]);
    expect(meta.links).toHaveLength(1);
    expect(host.querySelector('[aria-label="行动捕手分开回执"]')?.textContent).toContain("已关联至");
    expect(host.querySelector('[aria-label="行动捕手分开回执"]')?.textContent).toContain("原任务内容未改动");
  });

  it("每周回顾集中展示到期等待、长期逾期与无下一步重点专题，支持直接处理与设回看", async () => {
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "model_runtime") return defaultSuiteSnapshot;
      if (command === "shared_memory") return { projects: [], entries: [] };
      const action = workbenchAction(params);
      if (action === "createTask") {
        const args = (params as { args: { title: string; libraryId: string; projectId?: string } }).args;
        return {
          state: "confirmed",
          id: "req-weekly-1",
          libraryId: args.libraryId,
          projectId: args.projectId || "",
          projectName: "尾盖项目",
          taskId: "created-next-step",
          title: args.title,
          priority: 0,
          updatedAt: Date.now(),
        };
      }
      return [];
    });
    const dueWaitTask: UnifiedTask = {
      ...t,
      id: "task-wait-due",
      sourceId: "task-wait-due",
      documentId: "task-wait-due",
      title: "等待客户确认端子型号",
      collectionId: "col-a",
      collectionName: "尾盖项目",
    };
    const longOverdueTask: UnifiedTask = {
      ...t,
      id: "task-long-overdue",
      sourceId: "task-long-overdue",
      documentId: "task-long-overdue",
      title: "补齐旧版试验报告",
      dueAt: "2020-02-01T10:00:00",
      collectionId: "col-a",
      collectionName: "尾盖项目",
    };
    await write("task." + identity(dueWaitTask), {
      ...emptyMeta(),
      waits: [{ id: "w-due-1", who: "客户", what: "端子型号确认", review: "2020-01-01", blocking: true }],
    });
    dashboard.tasks = [dueWaitTask, longOverdueTask];
    dashboard.loading = false;
    dashboard.ready = true;
    await render(
      <TaskWorkspace
        libraries={[dida]}
        selectedLibraryIds={null}
        desktopSidebarVisible={true}
      />,
    );
    await click(button("每周回顾"));
    expect(host.querySelector('[aria-label="每周回顾"]')).not.toBeNull();
    expect(host.querySelector('section[aria-label="到期等待"]')?.textContent).toContain("等待客户确认端子型号");
    expect(host.querySelector('section[aria-label="长期逾期"]')?.textContent).toContain("补齐旧版试验报告");
    expect(host.querySelector('section[aria-label="无下一步的重点专题"]')?.textContent).toContain("尾盖项目");

    // Mark due waiting as received directly
    await click(button("标记已收到"));
    const savedWaitMeta = read<ActionMeta>("task." + identity(dueWaitTask), emptyMeta());
    expect(savedWaitMeta.waits[0].resolved).toBeTruthy();

    // Set local review date on long overdue task
    const reviewBtn = host.querySelector('section[aria-label="长期逾期"]')?.querySelectorAll("button");
    const nextMonBtn = Array.from(reviewBtn || []).find((b) => b.textContent?.includes("下周一"))!;
    await click(nextMonBtn);
    const savedOverdueMeta = read<ActionMeta>("task." + identity(longOverdueTask), emptyMeta());
    expect(savedOverdueMeta.reviewDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("任务详情读取关联洞察并支持点击回跳到对应洞察详情", async () => {
    const onOpenInsight = vi.fn();
    profile.set(
      'hub.tasks.insight-link.v1.["dida","task-1","ins-99"]',
      JSON.stringify({ insightId: "ins-99", taskId: t.id, libraryId: t.libraryId }),
    );
    vi.mocked(invoke).mockImplementation(async (command, params) => {
      if (command === "agent_investigation" && (params as any)?.args?.action === "insightDetail") {
        return {
          id: "ins-99",
          workTitle: "台架专项",
          processingState: "attention",
          validity: "available",
          snapshot: { text: "图纸已完成静态核对，需补台架验证。" },
        };
      }
      return [];
    });
    await render(
      <ActionDetail
        task={t}
        topicClick={() => {}}
        completion={null}
        topics={[]}
        meta={emptyMeta()}
        update={async () => {}}
        journals={[]}
        scope={null}
        day={day}
        onOpenInsight={onOpenInsight}
        onClose={() => {}}
      />,
    );
    const section = host.querySelector('section[aria-label="关联洞察"]');
    expect(section?.textContent).toContain("图纸已完成静态核对，需补台架验证。");
    await click(button("回到洞察详情"));
    expect(onOpenInsight).toHaveBeenCalledWith("ins-99");
  });
});
