import { describe, expect, it } from "vitest";
import { mobileAgentActivity, type MobileAgentProgress } from "./MobileAgentActivity";

const turn = { id: "turn", seq: 3, created: 100, attempt: "attempt-1", answer: "", status: "running" } as const;

describe("mobile turns in the desktop activity timeline", () => {
  it("projects real receipts, commentary, reasoning and the answer in their recorded order", () => {
    const progress: MobileAgentProgress = {
      startedAt: 110, answerStartedAt: 150, finishedAt: 180,
      recall: { count: 0, elapsedMs: 12 }, requests: [{ status: 200, elapsedMs: 8 }],
      entries: [{ kind: "update", text: "核对第一组记录" }, { kind: "summary", text: "**摘要**" }, { kind: "update", text: "交叉核对完毕" }],
    };
    const run = mobileAgentActivity({ ...turn, status: "completed", answer: "结论", progress }, "openai");
    expect(run).toMatchObject({ native: true, state: "completed", running: false, steps: 1, startedAt: 110, finishedAt: 180, timingUnavailable: false });
    expect(run.events.map(e => e.kind)).toEqual(["context", "message", "reasoning", "message", "answer"]);
    expect(run.events.map(e => e.sequence)).toEqual([0, 1, 2, 3, 4]);
    expect(run.events[0]).toMatchObject({ label: "已载入上下文 · 本机检索 0 篇", origin: "hub-context", detail: expect.stringMatching(/未找到相关资料.*12 毫秒/) });
    expect(run.events[2]).toMatchObject({ origin: "openai-responses", label: "**摘要**" });
    expect(run.events[4]).toMatchObject({ label: "结论", createdAt: 150 });
  });

  it("keeps transport diagnostics out of the timeline and obtains timing only from the attempt", () => {
    const progress = { startedAt: 160, requests: [{ status: 200, elapsedMs: 10 }] };
    const waiting = mobileAgentActivity({ ...turn, progress });
    expect(waiting).toMatchObject({ events: [], steps: 0, running: true, startedAt: 160, timingUnavailable: false });
    const writing = mobileAgentActivity({ ...turn, progress: { ...progress, answerStartedAt: 200 }, answer: "到达的正文" });
    expect(writing.events).toHaveLength(1);
    expect(writing.events[0]).toMatchObject({ kind: "answer", createdAt: 200 });
    expect(writing.timingUnavailable).toBe(false);
    expect(mobileAgentActivity({ ...turn, progress, answer: "旧版没有记录首段到达时间" }).timingUnavailable).toBe(true);
  });

  it("preserves genuine provider output and neutral provenance for older gateway entries", () => {
    const legacy = mobileAgentActivity({ ...turn, status: "completed", answer: "旧回答", progress: { updates: ["进展"], summary: ["摘要"] } }, "openai");
    expect(legacy.timingUnavailable).toBe(true);
    expect(legacy.events.map(e => [e.kind, e.origin])).toEqual([["message", undefined], ["reasoning", undefined], ["answer", undefined]]);
    const direct = mobileAgentActivity({ ...turn, progress: { entries: [{ kind: "thinking", text: "已收到的思考" }], summary: ["旧字段"] } }, "deepseek");
    expect(direct.events).toHaveLength(1);
    expect(direct.events[0]).toMatchObject({ kind: "reasoning", origin: "deepseek", reasoningField: "reasoning_content", label: "已收到的思考" });
    expect(legacy.events[1].reasoningField).toBeUndefined();
  });

  it("retains published partial text for a failed or stopped attempt and separates retry identity", () => {
    const partial = { ...turn, answer: "已收到的片段", progress: { startedAt: 110, answerStartedAt: 120, finishedAt: 130 } };
    const stopped = mobileAgentActivity({ ...partial, status: "stopped" });
    expect(stopped).toMatchObject({ runId: "turn/attempt-1", state: "interrupted", running: false });
    expect(stopped.events[0]).toMatchObject({ kind: "answer", state: "interrupted", label: "已收到的片段" });
    expect(mobileAgentActivity({ ...partial, status: "failed" }).state).toBe("failed");
    const retry = mobileAgentActivity({ ...turn, attempt: "attempt-2", progress: { startedAt: 200, sourceRecallCount: 0 } });
    expect(retry).toMatchObject({ runId: "turn/attempt-2", steps: 1, events: [{ label: "已载入上下文 · 原轮召回 0 篇", detail: "重试沿用原轮的检索结果（0 篇）。" }] });
    expect(retry.events[0].detail).not.toContain("耗时");
  });

  it("includes actual attached material without inventing a search or network duration", () => {
    const material = { id: "m", title: "项目笔记", source: "资料库", text: "原文", sha256: "digest" };
    const run = mobileAgentActivity({ ...turn, material });
    expect(run.events).toHaveLength(1);
    expect(run.events[0]).toMatchObject({ kind: "context", label: expect.stringContaining("已载入上下文 · 手动指定 1 篇") });
    expect(run.materialContext).toMatchObject({ hint: "引用 1 篇", items: [{ title: "项目笔记", source: "资料库", text: "原文" }] });
    expect(run.events[0].detail).not.toContain("耗时");
    expect(run.events[0].finishedAt).toBeUndefined();
  });
});
