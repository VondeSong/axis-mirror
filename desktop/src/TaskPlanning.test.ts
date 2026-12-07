// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
const { invoke, flush, storage, preferences } = vi.hoisted(() => ({ invoke: vi.fn(), flush: vi.fn(), storage: new Map<string, string>(), preferences: { model: { provider: "deepseek", model: "deepseek-chat" } as { provider: string; model: string } | null } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./UserProfileStorage", () => ({ userProfileStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) }, flushUserProfileStorage: flush }));
vi.mock("./AgentPreferences", () => ({ loadAgentPreferences: () => preferences }));
import { userProfileStorage } from "./UserProfileStorage";
import { analyzeTasks, loadPlanningRecords, planningSuggestions, saveManualPlanningDay, savePlanningSuggestion, saveTaskWaitingCondition, removePlanningDay, stopPlanningWork, taskIdentity, undoPlanningRecordChange, type PlanningView } from "./TaskPlanning";
import type { UnifiedTask } from "./TaskWorkspacePresentation";
const sample = { id: "one", provider: "dida365", libraryId: "personal", libraryName: "个人", sourceId: "remote-1", documentId: "remote-1", documentTitle: "工程", title: "核对接口", status: "open", completed: false, isProject: false, modifiedAt: 1, dueAt: "2026-11-14", collectionId: "project-a" } as UnifiedTask;
const view = { work: { id: "work-1", state: "completed", report: { summary: "已读取", nextSteps: [{ action: "[T1] 核对当前接口版本", reason: "存在版本差异", citations: [{ evidenceId: "e1", quote: "版本B" }] }] } }, evidence: [], validity: "" } as unknown as PlanningView;
beforeEach(() => { preferences.model = { provider: "deepseek", model: "deepseek-chat" }; storage.clear(); invoke.mockReset(); flush.mockReset(); flush.mockResolvedValue(undefined); });
it("binds only explicit in-scope tokens, never similar titles or invented identifiers", () => {
  const report = structuredClone(view);
  report.work.report!.nextSteps.push({ action: "[T2] 不在范围", reason: "", citations: [] }, { action: "核对接口", reason: "", citations: [] });
  const suggestions = planningSuggestions(report, [sample]);
  expect(suggestions).toHaveLength(1); expect(suggestions[0].task).toBe(sample);
  expect(planningSuggestions({ ...view, validity: "来源已变化" }, [sample])).toEqual([]);
  expect(planningSuggestions({ ...view, work: { ...view.work, state: "failed" } }, [sample])).toEqual([]);
  expect(planningSuggestions({ ...view, run: { error: "模型失败但保留旧报告" } }, [sample])).toEqual([]);
});
it("decodes the actual interactive prose contract and ignores invalid targets", () => {
  const current = structuredClone(view);
  current.work.report!.nextSteps = [];
  current.work.report!.prose = { markdown: '已核对。\n```hub-task-plan\n{"suggestions":[{"task":"T1","text":"核对版本","reason":"交付前核对"},{"task":"T9","text":"外部任务","reason":""}]}\n```', citations: [{ evidenceId: "e1", quote: "宿主核验原文" }] };
  const result = planningSuggestions(current, [sample]);
  expect(result).toHaveLength(1); expect(result[0].citations[0].quote).toBe("宿主核验原文");
  current.work.report!.prose.markdown = '```hub-task-plan\n{broken}\n```'; expect(planningSuggestions(current, [sample])).toEqual([]);
});
it("keeps multiple next steps for one task together instead of overwriting adopted notes", () => {
  const current = structuredClone(view);
  current.work.report!.nextSteps.push({ action: "[T1] 再核对责任方", reason: "避免遗漏", citations: [] });
  const result = planningSuggestions(current, [sample]);
  expect(result).toHaveLength(1); expect(result[0].text).toContain("核对当前接口版本"); expect(result[0].text).toContain("再核对责任方");
});
it("preserves original tasks and merges plan and notes under exact source identity", async () => {
  const before = structuredClone(sample), suggestion = planningSuggestions(view, [sample])[0];
  await savePlanningSuggestion(suggestion, sample, "today", suggestion.text, "2026-11-14");
  await savePlanningSuggestion(suggestion, sample, "project", "先核对版本", "2026-11-14");
  await savePlanningSuggestion(suggestion, sample, "project", "先核对版本", "2026-11-14");
  expect(loadPlanningRecords()).toHaveLength(1); expect(loadPlanningRecords()[0]).toMatchObject({ day: "2026-11-14", note: "先核对版本", identity: taskIdentity(sample) });
  expect(sample).toEqual(before); expect(invoke).not.toHaveBeenCalled(); expect(flush).toHaveBeenCalledTimes(3);
});
it("rejects changed, completed, deleted or replaced tasks before writing", async () => {
  const suggestion = planningSuggestions(view, [sample])[0];
  for (const task of [undefined, { ...sample, modifiedAt: 2 }, { ...sample, contentRevision: "changed body, same timestamp" }, { ...sample, completed: true }, { ...sample, libraryId: "other" }]) await expect(savePlanningSuggestion(suggestion, task, "task", "建议", "2026-11-14")).rejects.toThrow();
  expect(storage.size).toBe(0);
});
it("removes only today's reference while keeping the saved recommendation", async () => {
  const suggestion = planningSuggestions(view, [sample])[0];
  await savePlanningSuggestion(suggestion, sample, "today", suggestion.text, "2026-11-14");
  await savePlanningSuggestion(suggestion, sample, "task", "Keep this note", "2026-11-14");
  await removePlanningDay(sample);
  expect(loadPlanningRecords()).toHaveLength(1);
  expect(loadPlanningRecords()[0].note).toBe("Keep this note");
  expect(loadPlanningRecords()[0].day).toBeUndefined();
  expect(invoke).not.toHaveBeenCalled();
});
it("keeps malformed archives and propagates durable-save failure", async () => {
  storage.set("hub.tasks.planning.v1", "broken");
  const s = planningSuggestions(view, [sample])[0];
  await expect(savePlanningSuggestion(s, sample, "today", s.text, "2026-11-14")).rejects.toThrow();
  expect(storage.get("hub.tasks.planning.v1")).toBe("broken"); storage.clear(); flush.mockRejectedValue(Error("磁盘不可用"));
  await expect(savePlanningSuggestion(s, sample, "today", s.text, "2026-11-14")).rejects.toThrow("磁盘不可用");
});
it("uses real agent reports with exact grants and no external-write permissions", async () => {
  invoke.mockResolvedValue(view);
  await analyzeTasks("project", [sample], () => {}, () => false);
  const args = invoke.mock.calls.map(c => c[1].args);
  expect(args.map(a => a.action)).toEqual(["create", "configureAssistant", "message", "respond"]);
  expect(args[0].grant).toEqual({ libraryIds: [], notes: [], readingItemKeys: [], sources: [{ kind: "task", libraryId: sample.libraryId, sourceId: sample.sourceId }] });
  expect(args[1].options).toMatchObject({ researchPolicy: "materials-only", externalMcp: false, autoFlashcardInbox: false, webSearch: "disabled" });
  expect(args[2].text).toContain('"token":"T1"');
});
it("does not start a model after closing or silently truncate a large scope", async () => {
  invoke.mockResolvedValue(view); let closed = false;
  await expect(analyzeTasks("task", [sample], () => { closed = true; }, () => closed)).rejects.toThrow();
  expect(invoke.mock.calls.some(c => c[1].args.action === "respond")).toBe(false);
  invoke.mockClear(); await expect(analyzeTasks("today", Array(33).fill(sample), () => {}, () => false)).rejects.toThrow(); expect(invoke).not.toHaveBeenCalled();
});
it("uses the current default provider when no per-chat model is remembered", async () => {
  preferences.model = null;
  invoke.mockImplementation(async name => name === "model_runtime" ? { settings: { provider: "deepseek", model: "deepseek-reasoner" } } : view);
  await analyzeTasks("task", [sample], () => {}, () => false);
  expect(invoke.mock.calls.find(c => c[1].args.action === "configureAssistant")?.[1].args.options.model.provider).toBe("deepseek");
  expect(invoke.mock.calls.some(c => c[1].args.action === "codexAccounts")).toBe(false);
});
it("closes the admission race before a queued run starts, without stopping finished work", async () => {
  invoke.mockResolvedValue({ ...view, work: { ...view.work, state: "ready", report: null }, lifecycle: { activeRunId: null, controlRevision: 1, workRevision: 2 } });
  await stopPlanningWork("work-1");
  expect(invoke.mock.calls[1][1].args).toMatchObject({ action: "cancel", id: "work-1", expectedRunId: null, expectedControlRevision: 1 });
  invoke.mockReset(); invoke.mockResolvedValue(view); await stopPlanningWork("work-1"); expect(invoke).toHaveBeenCalledTimes(1);
});

it("adds and removes manual today-plan entries while preserving adopted AI notes", async () => {
  await saveManualPlanningDay(sample, "2026-11-24");
  expect(loadPlanningRecords()).toHaveLength(1);
  expect(loadPlanningRecords()[0]).toMatchObject({ taskId: sample.id, identity: taskIdentity(sample), day: "2026-11-24", suggestionId: "manual" });
  const suggestion = planningSuggestions(view, [sample])[0];
  await savePlanningSuggestion(suggestion, sample, "task", "核对线束接口", "2026-11-24");
  await saveManualPlanningDay(sample, "2026-11-25");
  expect(loadPlanningRecords()[0]).toMatchObject({ day: "2026-11-25", note: "核对线束接口" });
  await removePlanningDay(sample);
  expect(loadPlanningRecords()[0].day).toBeUndefined();
  expect(loadPlanningRecords()[0].note).toBe("核对线束接口");
  await expect(saveManualPlanningDay({ ...sample, completed: true }, "2026-11-25")).rejects.toThrow();
});
it("rejects stale undo A after newer adoption B on the same task and preserves B", async () => {
  const [suggestionA] = planningSuggestions(view, [sample]);
  const tokenA = await savePlanningSuggestion(suggestionA, sample, "task", "建议 A", "2026-11-24");
  const tokenB = await savePlanningSuggestion({ ...suggestionA, id: "work-2:0", workId: "work-2" }, sample, "task", "建议 B（较新）", "2026-11-24");

  await expect(undoPlanningRecordChange(sample, tokenA)).rejects.toThrow(/覆盖|最新/);
  expect(loadPlanningRecords()[0]?.note).toBe("建议 B（较新）");

  // Undoing the latest token B succeeds and restores previous note A without clobbering unrelated fields.
  await saveTaskWaitingCondition(sample, { who: "李工", condition: "等测试报告", followUp: "2026-11-26" });
  await undoPlanningRecordChange(sample, tokenB);
  expect(loadPlanningRecords()[0]?.note).toBe("建议 A");
  expect(loadPlanningRecords()[0]?.waiting).toEqual({ who: "李工", condition: "等测试报告", followUp: "2026-11-26" });
});
it("rejects empty waiting form and protects field-level undo for waiting and today day", async () => {
  await expect(saveTaskWaitingCondition(sample, { who: "   ", condition: "" })).rejects.toThrow(/至少填写/);
  const dayToken = await saveManualPlanningDay(sample, "2026-11-24");
  const waitToken = await saveTaskWaitingCondition(sample, { who: "结构组", condition: "等图纸", followUp: "2026-11-25" });
  // Undo day only -> waiting condition remains intact.
  await undoPlanningRecordChange(sample, dayToken);
  expect(loadPlanningRecords()[0]?.day).toBeUndefined();
  expect(loadPlanningRecords()[0]?.waiting).toEqual({ who: "结构组", condition: "等图纸", followUp: "2026-11-25" });
  // Overwrite waiting -> old waitToken must be rejected and newer waiting preserved.
  await saveTaskWaitingCondition(sample, { who: "项目办", condition: "等纪要", followUp: "2026-11-27" });
  await expect(undoPlanningRecordChange(sample, waitToken)).rejects.toThrow(/版本不匹配|发生变化|最新/);
  expect(loadPlanningRecords()[0]?.waiting?.who).toBe("项目办");
});
it("blocks ABA stale undo after A -> B -> same-value A rewrite and verifies taskIdentity", async () => {
  const [suggestionA] = planningSuggestions(view, [sample]);
  const tokenA1 = await savePlanningSuggestion(suggestionA, sample, "task", "建议 A", "2026-11-24");
  await savePlanningSuggestion({ ...suggestionA, id: "work-2:0", workId: "work-2" }, sample, "task", "建议 B", "2026-11-24");
  const tokenA2 = await savePlanningSuggestion({ ...suggestionA, id: "work-3:0", workId: "work-3" }, sample, "task", "建议 A", "2026-11-24");

  // Even though current value is again "建议 A", tokenA1 belongs to an older opId and MUST be rejected.
  await expect(undoPlanningRecordChange(sample, tokenA1)).rejects.toThrow(/版本不匹配/);
  expect(loadPlanningRecords()[0]?.note).toBe("建议 A");

  // Wrong task identity is rejected.
  await expect(undoPlanningRecordChange({ ...sample, id: "other" }, tokenA2)).rejects.toThrow(/身份/);

  // Only tokenA2 (the latest opId) succeeds and restores "建议 B".
  await undoPlanningRecordChange(sample, tokenA2);
  expect(loadPlanningRecords()[0]?.note).toBe("建议 B");
});
it("rolls back in-memory storage when flush fails so retrying add-today or undo never reverses or conflicts", async () => {
  flush.mockRejectedValueOnce(new Error("disk busy"));
  await expect(saveManualPlanningDay(sample, "2026-11-24")).rejects.toThrow("disk busy");
  // Memory must be rolled back so retrying saveManualPlanningDay actually adds instead of seeing a phantom day.
  expect(loadPlanningRecords()).toEqual([]);

  const dayToken = await saveManualPlanningDay(sample, "2026-11-24");
  expect(loadPlanningRecords()[0]?.day).toBe("2026-11-24");

  // Flush fails during undo -> memory stays intact so retrying the same undo succeeds without false conflict.
  flush.mockRejectedValueOnce(new Error("disk busy 2"));
  await expect(undoPlanningRecordChange(sample, dayToken)).rejects.toThrow("disk busy 2");
  expect(loadPlanningRecords()[0]?.day).toBe("2026-11-24");

  await undoPlanningRecordChange(sample, dayToken);
  expect(loadPlanningRecords()).toEqual([]);
});
it("serializes overlapping saves for two different tasks when one flush rejects and the other succeeds", async () => {
  const taskA = { ...sample, id: "task-a", sourceId: "src-a", title: "任务 A" };
  const taskB = { ...sample, id: "task-b", sourceId: "src-b", title: "任务 B" };

  let rejectFirst!: (reason?: unknown) => void;
  let resolveSecond!: () => void;
  const firstFlush = new Promise<void>((_, reject) => { rejectFirst = reject; });
  const secondFlush = new Promise<void>(resolve => { resolveSecond = resolve; });
  flush.mockImplementationOnce(() => firstFlush).mockImplementationOnce(() => secondFlush);

  // Start taskA and taskB overlapping before either flush settles.
  const saveA = saveManualPlanningDay(taskA, "2026-11-24");
  const saveB = saveManualPlanningDay(taskB, "2026-11-24");

  rejectFirst(new Error("flush A failed"));
  await expect(saveA).rejects.toThrow("flush A failed");

  resolveSecond();
  await saveB;

  // Failed taskA must NOT be resurrected, and taskB must be cleanly persisted.
  expect(loadPlanningRecords().map(r => ({ id: r.taskId, day: r.day }))).toEqual([
    { id: "task-b", day: "2026-11-24" },
  ]);

  // Reverse case: taskA succeeds while overlapping taskB flush rejects -> taskA preserved, taskB rolled back.
  let resolveThird!: () => void;
  let rejectFourth!: (reason?: unknown) => void;
  const thirdFlush = new Promise<void>(resolve => { resolveThird = resolve; });
  const fourthFlush = new Promise<void>((_, reject) => { rejectFourth = reject; });
  flush.mockImplementationOnce(() => thirdFlush).mockImplementationOnce(() => fourthFlush);

  const saveA2 = saveManualPlanningDay(taskA, "2026-11-25");
  const saveB2 = saveTaskWaitingCondition(taskB, { who: "王工", condition: "等验收" });

  resolveThird();
  await saveA2;
  rejectFourth(new Error("flush B failed"));
  await expect(saveB2).rejects.toThrow("flush B failed");

  expect(loadPlanningRecords().map(r => ({ id: r.taskId, day: r.day, waiting: r.waiting }))).toEqual([
    { id: "task-b", day: "2026-11-24", waiting: undefined },
    { id: "task-a", day: "2026-11-25", waiting: undefined },
  ]);
});
it("blocks older delete undo from resurrecting stale state after delete -> re-add -> delete", async () => {
  await saveManualPlanningDay(sample, "2026-11-24");
  const deleteToken1 = await removePlanningDay(sample);
  expect(loadPlanningRecords()).toEqual([]);

  await saveManualPlanningDay(sample, "2026-11-25");
  const deleteToken2 = await removePlanningDay(sample);
  expect(loadPlanningRecords()).toEqual([]);

  // Older deleteToken1 MUST be rejected even though active record list is empty.
  await expect(undoPlanningRecordChange(sample, deleteToken1)).rejects.toThrow(/版本不匹配/);
  expect(loadPlanningRecords()).toEqual([]);

  // Latest deleteToken2 succeeds and restores the newer "2026-11-25" value.
  await undoPlanningRecordChange(sample, deleteToken2);
  expect(loadPlanningRecords()[0]?.day).toBe("2026-11-25");
});
it("rolls back memory when userProfileStorage.setItem throws synchronously after mutating (>8MB quota)", async () => {
  await saveManualPlanningDay(sample, "2026-11-24");
  expect(loadPlanningRecords()[0]?.day).toBe("2026-11-24");

  const originalSetItem = userProfileStorage.setItem;
  let throwOnce = true;
  const setItemSpy = vi.spyOn(userProfileStorage, "setItem").mockImplementation((key: string, value: string) => {
    originalSetItem(key, value);
    if (throwOnce) {
      throwOnce = false;
      throw new Error("单项个人数据超过 8 MB，请缩减内容后重试保存");
    }
  });
  try {
    await expect(saveManualPlanningDay(sample, "2026-11-29")).rejects.toThrow(/8 MB/);
    // Previous value must be restored cleanly without leaking the failed "2026-11-29" mutation.
    expect(loadPlanningRecords()[0]?.day).toBe("2026-11-24");
  } finally {
    setItemSpy.mockRestore();
  }
});
