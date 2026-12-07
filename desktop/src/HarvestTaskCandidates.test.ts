import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { collectHarvestTasks, findHarvestCandidates } from "./HarvestTaskCandidates";
import { emptyMeta, identity } from "./ActionState";
import type { UnifiedTask } from "./TaskWorkspacePresentation";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => vi.mocked(invoke).mockReset());
function task(id: string, title: string, extra: Partial<UnifiedTask> = {}): UnifiedTask {
  return {
    id, title, libraryId: "dida", sourceId: id, documentId: id, libraryName: "工作库",
    status: "open", provider: "dida365", documentTitle: "其他清单", ...extra,
  } as UnifiedTask;
}

it("从第 40 项以后找出同名候选，保留各自的上级、等待和来源正文", async () => {
  const unrelated = Array.from({ length: 50 }, (_, i) => task(String(i), "阅读书目"));
  const parent = task("p", "T29 采购评审");
  const a = task("a", "补华通报价", { parentTaskId: "p", collectionName: "第一轮" });
  const b = task("b", "补华通报价", { collectionName: "第二轮" });
  const pool = collectHarvestTasks([...unrelated, parent, a, b], "2026-11-26", t => ({
    ...emptyMeta(), waits: t === a ? [{ id: "w", who: "华通", what: "报价", review: "" }] : [],
  }));
  vi.mocked(invoke).mockImplementation(async (command, args) =>
    command === "local_document" ? "原文 " + (args as { documentId: string }).documentId : []);
  const result = await findHarvestCandidates([{ title: "周会", text: "华通的 T29 报价到了" }], pool);
  expect(result.activeTasks.map(t => t.id)).toEqual(expect.arrayContaining([identity(a), identity(b)]));
  expect(result.activeTasks.find(t => t.id === identity(a))).toMatchObject({
    parentTitle: parent.title, parentId: identity(parent), list: "第一轮", sourceText: "原文 a",
  });
  expect(result.activeWaits.map(w => w.waitId)).toEqual(["w"]);
  expect(result.activeTasks.some(t => t.title === "阅读书目")).toBe(false);
});

it("根据已同步的滴答正文找到标题完全不同的任务，同一编号在别的库不能串用", async () => {
  const target = task("a", "采购准备");
  const pool = collectHarvestTasks([target], "2026-11-26", emptyMeta);
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === "local_document") throw Error("正文暂不可读");
    return ["dida", "elsewhere"].map(spaceId => ({
      id: "hit", provider: "dida365", documentId: "a", spaceId, libraryId: spaceId,
      snippet: spaceId === "dida" ? "确认液冷支架" : "其他库的私有记录",
    }));
  });
  const result = await findHarvestCandidates([{ title: "速记", text: "液冷支架" }], pool);
  expect(result.activeTasks).toHaveLength(1);
  expect(result.activeTasks[0].sourceExcerpt).toBe("确认液冷支架");
  expect(result.activeTasks[0].sourceText).toBeUndefined();
});

it("结合长期记忆别称召回滴答候选，并独立保留活跃等待项及其所属任务与未完成步骤", async () => {
  const quoteTask = task("q1", "拿密封件供应商报价");
  const unrelatedTitleWaitTask = task("w1", "T29 尾盖开发推进");
  const pool = collectHarvestTasks([quoteTask, unrelatedTitleWaitTask], "2026-11-26", t =>
    t === unrelatedTitleWaitTask
      ? {
          ...emptyMeta(),
          steps: [
            { id: "s1", text: "核对耐温曲线", done: false },
            { id: "s2", text: "已完成旧步骤", done: true },
          ],
          waits: [{ id: "wait-quote", who: "供应商", what: "新版报价", review: "2026-11-27" }],
        }
      : emptyMeta(),
  );
  vi.mocked(invoke).mockImplementation(async command => (command === "local_document" ? "" : []));
  const result = await findHarvestCandidates(
    [{ title: "周会", text: "向华通索价，同时确认新版报价是否收到" }],
    pool,
    [{ title: "华通 = 密封件供应商", body: "华通负责 T29 密封件报价与耐温验证。" }],
  );
  expect(result.activeTasks.map(t => t.id)).toEqual(
    expect.arrayContaining([identity(quoteTask), identity(unrelatedTitleWaitTask)]),
  );
  expect(result.activeTasks.find(t => t.id === identity(unrelatedTitleWaitTask))?.steps).toEqual(["核对耐温曲线"]);
  expect(result.activeWaits.map(w => w.waitId)).toEqual(["wait-quote"]);
});
