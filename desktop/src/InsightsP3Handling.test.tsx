// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InsightsWorkspace } from "./InsightsWorkspace";
import { InsightScopeSettingsDialog } from "./InsightSearchScope";
import { AgentPanelContext } from "./StandaloneAgentLauncher";
import { flushUserProfileStorage, userProfileStorage } from "./UserProfileStorage";
import { setAutoDiscoveryEnabled } from "./InsightChangeMonitor";
import type { Insight } from "./InsightTypes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { invoke, listeners, store } = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (event: unknown) => void>(),
  store: {
    items: [] as Insight[],
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./CodexAccounts", () => ({
  getCodexAccountSnapshot: () => ({
    loaded: true,
    loading: false,
    selected: "desktop",
    current: { scopeId: "a".repeat(64) },
  }),
  refreshCodexAccounts: vi.fn(async () => undefined),
  useCodexAccounts: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (e: unknown) => void) => {
    listeners.set(name, handler);
    return () => listeners.delete(name);
  }),
}));

let root: Root | undefined;
let host: HTMLDivElement | undefined;
const openWork = vi.fn();

const sourceA = {
  evidenceId: "e1",
  quote: "VFF 阶段需额外确认主线束卡扣 2 的防水栓贴合度",
  excerpt: {
    title: "T29 线束变更通知",
    sourcePath: "工程/T29/变更通知.md",
    content: "说明：VFF 阶段需额外确认主线束卡扣 2 的防水栓贴合度，其余分支不变。",
    startChar: 3,
    endChar: 28,
    totalChars: 36,
    truncated: false,
    locator: { kind: "note", libraryId: "eng", documentId: "doc-1", pageId: null },
    version: { kind: "document", fingerprint: "v1" },
  },
};

const sourceB = {
  evidenceId: "e2",
  quote: "旧分线会签稿仅记录了卡扣 1",
  excerpt: {
    title: "旧分线会签记录",
    sourcePath: "工程/T29/会签-202609.md",
    content: "历史记录：旧分线会签稿仅记录了卡扣 1，未覆盖新增防水栓。",
    startChar: 5,
    endChar: 19,
    totalChars: 29,
    truncated: false,
    locator: { kind: "note", libraryId: "eng", documentId: "doc-2", pageId: null },
    version: { kind: "document", fingerprint: "v1" },
  },
};

const formatTime = (at: number) =>
  new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(at);

function makeInsight(id = "one", overrides: Partial<Insight> = {}): Insight {
  const generatedAt = new Date("2026-12-05T09:30:00+08:00").getTime();
  return {
    id,
    workId: "work-a",
    workTitle: "T29 VFF 变更是否遗漏会签项",
    headRevision: 1,
    rowRevision: 2,
    createdAt: generatedAt,
    updatedAt: generatedAt + 120_000,
    processingState: "attention",
    snoozeUntil: null,
    followed: true,
    validity: "available",
    reasons: [],
    snapshot: {
      text: [
        "## 发现",
        "VFF 变更要求补充卡扣 2 防水栓检查，旧会签稿尚未纳入。",
        "## 为什么现在有关",
        "工程库新增《T29 线束变更通知》，与正在推进的 VFF 装车清单直接相关。",
        "## 适用条件",
        "仅适用于 T29 VFF 阶段样车，不含早期 Mule 车。",
        "## 限制与未知",
        "当前尚未核实供应商是否已在新批次物料中预装改进防水栓。",
      ].join("\n"),
      origin: {
        workId: "work-a",
        runId: "run-a",
        deliveryRecordId: "delivery-a",
        deliveryHash: "hash-a",
        generatedAt,
      },
      sourceCitations: [sourceA, sourceB],
      contextDependencies: [],
      userContextRefs: [],
    },
    events: [],
    ...overrides,
  };
}

function findButton(label: string) {
  const match = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (btn) => btn.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

async function clickButton(label: string) {
  await act(async () => {
    findButton(label).click();
  });
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

async function mountWorkspace(
  props: Parameters<typeof InsightsWorkspace>[0] = {},
  openAllList = true,
) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <AgentPanelContext.Provider value={openWork}>
        <InsightsWorkspace {...props} />
      </AgentPanelContext.Provider>,
    );
  });
  if (openAllList && !props.initialInsightId) {
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('[data-gallery-key="all-findings"]')!.click();
    });
  }
}

beforeEach(async () => {
  localStorage.clear();
  listeners.clear();
  invoke.mockReset();
  openWork.mockReset();
  const { webcrypto } = await vi.importActual<{ webcrypto: Crypto }>("node:crypto");
  vi.stubGlobal("crypto", webcrypto);
  store.items = [makeInsight("one")];
  invoke.mockImplementation(async (_command: string, payload?: { args?: Record<string, unknown> }) => {
    const args = payload?.args ?? {};
    const current = store.items.find((item) => item.id === (args.insightId ?? "one")) ?? store.items[0];
    switch (args.action) {
      case "insightList":
        return structuredClone({ items: store.items, hasMore: false, nextBefore: null });
      case "insightDetail":
        return structuredClone({ ...current, contentRevision: Number(args.revision ?? current.headRevision) });
      case "insightSource": {
        const idx = Number(args.sourceIndex ?? 0);
        return structuredClone(current.snapshot?.sourceCitations[idx] ?? sourceA);
      }
      case "insightStatus":
        current.processingState = args.state as Insight["processingState"];
        current.rowRevision += 1;
        return structuredClone({ committed: true, item: current });
      case "list":
        return { works: [{ id: "work-a", goal: "T29 VFF 变更核对", state: "completed" }], nextCursor: null };
      case "insightDeliveries":
        return {
          items: [
            {
              deliveryRecordId: "delivery-a",
              deliveryHash: "hash-a",
              generatedAt: Date.now(),
              findingCount: 1,
              status: "completed",
              runId: "run-a",
            },
          ],
          nextBeforeRecordId: null,
        };
      case "insightCandidates":
        return {
          origin: store.items[0].snapshot!.origin,
          candidates: [
            {
              findingPointer: "/report/findings/0",
              text: "VFF 阶段需补充卡扣 2 检查。",
              eligibility: "verifiedSources",
              sourceCitations: [sourceA],
            },
          ],
          contextOptions: [],
        };
      case "insightImport":
        return structuredClone({ committed: true, existingOrigin: true, item: store.items[0] });
      default:
        throw new Error(`Unexpected command: ${String(_command)} / ${String(args.action)}`);
    }
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = undefined;
  }
  host?.remove();
  host = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("separates generatedAt from observation.observedAt, lists verified changes, labels model analysis, and keeps citation switching", async () => {
  const observedAt = new Date("2026-12-05T08:15:00+08:00").getTime();
  const generatedAt = new Date("2026-12-05T09:30:00+08:00").getTime();
  store.items = [
    makeInsight("one", {
      observation: {
        observedAt,
        changes: [
          { kind: "added", sourceKind: "note" },
          { kind: "changed", sourceKind: "task" },
          { kind: "missing", sourceKind: "reading" },
        ],
      },
    }),
  ];
  await mountWorkspace();
  await act(async () => {
    host!.querySelector<HTMLButtonElement>(".insights-card-open")!.click();
  });

  const briefing = host!.querySelector(".insights-reading-context")!;
  expect(briefing).not.toBeNull();
  const rows = Object.fromEntries(
    [...briefing.querySelectorAll(".insights-trigger-grid > div")].map((div) => [
      div.querySelector("dt")?.textContent?.trim(),
      div.querySelector("dd")?.textContent?.trim(),
    ]),
  );
  expect(rows["发现生成时间"]).toContain(formatTime(generatedAt));
  expect(rows["发现生成时间"]).not.toContain(formatTime(observedAt));
  expect(rows["本地观察时间"]).toBe(formatTime(observedAt));
  expect(rows["观察到的变化"]).toBe("笔记新增（1 项）、任务变更（1 项）、阅读收藏缺失（1 项）");
  expect(briefing.textContent).not.toContain("触发时间");
  expect(briefing.textContent).not.toContain("触发原因");
  expect(briefing.textContent).toContain("判断依据（模型分析）");
  expect(briefing.textContent).toContain("工程库新增《T29 线束变更通知》");
  expect(briefing.textContent).toContain("工程/T29/变更通知.md · 第 4–28 字符");
  expect(briefing.textContent).toContain("当前尚未核实供应商是否已在新批次物料中预装改进防水栓。");
  expect(briefing.textContent).toContain("仅适用于 T29 VFF 阶段样车");

  await clickButton("定位引用原文");
  expect(invoke).toHaveBeenCalledWith("agent_investigation", {
    args: { action: "insightSource", insightId: "one", revision: 1, sourceIndex: 0 },
  });
  expect(document.querySelector('[aria-label="引用定位"]')?.textContent).toContain("已定位引用原文");
  expect(document.querySelector('nav[aria-label="同轮来源"]')?.textContent).toContain("旧分线会签记录");

  await clickButton("旧分线会签记录");
  expect(invoke).toHaveBeenCalledWith("agent_investigation", {
    args: { action: "insightSource", insightId: "one", revision: 1, sourceIndex: 1 },
  });
  expect(document.querySelector('[aria-label="引用定位"]')?.textContent).toContain("旧分线会签稿仅记录了卡扣 1");
});

it("handles legacy records honestly: null observedAt stays unrecorded and missing observation never infers source facts", async () => {
  const generatedAt = new Date("2026-12-05T09:30:00+08:00").getTime();
  store.items = [
    makeInsight("legacy-observed", {
      workTitle: "旧自动观察记录",
      observation: {
        observedAt: null,
        changes: [{ kind: "changed", sourceKind: "note" }],
      },
      snapshot: {
        ...makeInsight("legacy-observed").snapshot!,
        text: "旧自动观察正文，无结构化小节。",
        sourceCitations: [],
      },
    }),
    makeInsight("legacy-plain", {
      workTitle: "旧版效率反思",
      updatedAt: generatedAt - 60_000,
      observation: undefined,
      snapshot: {
        ...makeInsight("legacy-plain").snapshot!,
        text: "旧记录正文，无结构化小节。",
        sourceCitations: [],
      },
    }),
  ];
  await mountWorkspace();

  await act(async () => {
    host!.querySelector<HTMLButtonElement>('button[data-insight-row-id="legacy-observed"]')!.click();
  });
  let briefing = host!.querySelector(".insights-reading-context")!;
  let rows = Object.fromEntries(
    [...briefing.querySelectorAll(".insights-trigger-grid > div")].map((div) => [
      div.querySelector("dt")?.textContent?.trim(),
      div.querySelector("dd")?.textContent?.trim(),
    ]),
  );
  expect(rows["发现生成时间"]).toContain(formatTime(generatedAt));
  expect(rows["本地观察时间"]).toBe("未记录");
  expect(rows["观察到的变化"]).toBe("笔记变更（1 项）");
  expect(briefing.textContent).not.toContain("判断依据（模型分析）");

  await act(async () => {
    host!.querySelector<HTMLButtonElement>('button[data-insight-row-id="legacy-plain"]')!.click();
  });
  briefing = host!.querySelector(".insights-reading-context")!;
  rows = Object.fromEntries(
    [...briefing.querySelectorAll(".insights-trigger-grid > div")].map((div) => [
      div.querySelector("dt")?.textContent?.trim(),
      div.querySelector("dd")?.textContent?.trim(),
    ]),
  );
  expect(rows["发现生成时间"]).toContain(formatTime(generatedAt));
  expect(rows["本地观察时间"]).toBe("未记录");
  expect(rows["观察到的变化"]).toBeUndefined();
  expect(briefing.textContent).not.toContain("旧版效率反思");
  expect(briefing.textContent).not.toContain("触发原因");
  expect(briefing.textContent).not.toContain("观察到的变化");
  expect(briefing.textContent).toContain("这条发现没有保存直接引文。");
  expect(briefing.textContent).toContain("这条发现未单独记录限制与未知。");
});

it("keeps manual investigation free of inferred observation clues and labels model prose as judgment basis", async () => {
  const generatedAt = new Date("2026-12-05T09:30:00+08:00").getTime();
  store.items = [makeInsight("manual", { observation: undefined })];
  await mountWorkspace();
  await act(async () => {
    host!.querySelector<HTMLButtonElement>('button[data-insight-row-id="manual"]')!.click();
  });

  const briefing = host!.querySelector(".insights-reading-context")!;
  const rows = Object.fromEntries(
    [...briefing.querySelectorAll(".insights-trigger-grid > div")].map((div) => [
      div.querySelector("dt")?.textContent?.trim(),
      div.querySelector("dd")?.textContent?.trim(),
    ]),
  );
  expect(rows["发现生成时间"]).toContain(formatTime(generatedAt));
  expect(rows["本地观察时间"]).toBe("未记录");
  expect(rows["观察到的变化"]).toBeUndefined();
  expect(briefing.textContent).not.toContain("观察到的变化");
  expect(briefing.textContent).not.toContain("触发时间");
  expect(briefing.textContent).not.toContain("触发原因");
  expect(briefing.textContent).toContain("判断依据（模型分析）");
  expect(briefing.textContent).toContain("工程库新增《T29 线束变更通知》");
});

it("clears observation clues on post-revocation refresh and never borrows current clues on historical revisions", async () => {
  vi.useFakeTimers();
  const rev1GeneratedAt = new Date("2026-12-04T11:00:00+08:00").getTime();
  const rev2ObservedAt = new Date("2026-12-05T08:15:00+08:00").getTime();
  const rev2GeneratedAt = new Date("2026-12-05T09:30:00+08:00").getTime();

  let currentObservation: Insight["observation"] = {
    observedAt: rev2ObservedAt,
    changes: [{ kind: "added", sourceKind: "reading" }],
  };
  let fullyRevoked = false;

  const headItem = makeInsight("versioned", {
    headRevision: 2,
    rowRevision: 4,
    snapshot: {
      ...makeInsight("versioned").snapshot!,
      origin: {
        ...makeInsight("versioned").snapshot!.origin,
        generatedAt: rev2GeneratedAt,
      },
    },
  });
  store.items = [headItem];

  const baseImpl = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string, payload?: { args?: Record<string, unknown> }) => {
    const args = payload?.args ?? {};
    if (command === "agent_investigation" && args.action === "insightList") {
      if (fullyRevoked) {
        return structuredClone({
          items: [{ ...headItem, snapshot: undefined, validity: "unavailable", reasons: [], observation: undefined }],
          hasMore: false,
          nextBefore: null,
        });
      }
      return structuredClone({ items: [headItem], hasMore: false, nextBefore: null });
    }
    if (command === "agent_investigation" && args.action === "insightDetail") {
      if (fullyRevoked) {
        return structuredClone({
          ...headItem,
          contentRevision: Number(args.revision ?? headItem.headRevision),
          snapshot: undefined,
          observation: undefined,
          validity: "unavailable",
          reasons: [],
          unavailableReason: "来源权限已撤回，正文与观察线索均已隐藏",
        });
      }
      const rev = Number(args.revision ?? headItem.headRevision);
      if (rev === 1) {
        return structuredClone({
          ...headItem,
          contentRevision: 1,
          observation: undefined,
          snapshot: {
            ...headItem.snapshot!,
            text: "## 发现\n初版手动结论。",
            origin: {
              ...headItem.snapshot!.origin,
              runId: "run-v1",
              deliveryRecordId: "delivery-v1",
              generatedAt: rev1GeneratedAt,
            },
          },
        });
      }
      return structuredClone({
        ...headItem,
        contentRevision: 2,
        ...(currentObservation ? { observation: currentObservation } : {}),
      });
    }
    return baseImpl(command, payload);
  });

  await mountWorkspace();
  await act(async () => {
    host!.querySelector<HTMLButtonElement>('button[data-insight-row-id="versioned"]')!.click();
  });

  // 1) Current revision v2 shows its own verified observation clues
  expect(host!.querySelector(".insights-reading-context")?.textContent).toContain(formatTime(rev2ObservedAt));
  expect(host!.querySelector(".insights-reading-context")?.textContent).toContain("阅读收藏新增（1 项）");

  // 2) Switch to historical revision v1 -> must NOT borrow v2's observation clues or observedAt
  const revSelect = host!.querySelector<HTMLSelectElement>('select[aria-label="查看内容版本"]')!;
  await act(async () => {
    revSelect.value = "1";
    revSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host!.querySelector(".insights-reading-context")).toBeNull();
  await act(async () => {
    host!.querySelector<HTMLButtonElement>('button[aria-label="版本与溯源"]')!.click();
  });
  const provenanceDrawer = host!.querySelector('aside[aria-label="右侧洞察边栏"]')!;
  expect(provenanceDrawer.textContent).toContain(formatTime(rev1GeneratedAt));
  expect(provenanceDrawer.textContent).toContain("本地观察时间未记录");
  expect(provenanceDrawer.textContent).not.toContain(formatTime(rev2ObservedAt));
  expect(provenanceDrawer.textContent).not.toContain("阅读收藏新增");

  // 3) Return to current revision v2 -> observation clues reappear
  await clickButton("切换至当前版本");
  expect(host!.querySelector(".insights-reading-context")?.textContent).toContain(formatTime(rev2ObservedAt));
  expect(host!.querySelector(".insights-reading-context")?.textContent).toContain("阅读收藏新增（1 项）");

  // 4) Clue/authorization revocation followed by source event refresh -> masks during checking, then clears observation
  currentObservation = undefined;
  const registryHandler = listeners.get("library-registry-updated")!;
  await act(async () => {
    registryHandler({ payload: {} });
  });
  expect(host!.querySelector(".insights-reading-context")).toBeNull();
  expect(host!.textContent).not.toContain("阅读收藏新增");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(160);
  });
  const afterPartialRevoke = host!.querySelector(".insights-reading-context")!;
  expect(afterPartialRevoke.textContent).toContain("本地观察时间未记录");
  expect(afterPartialRevoke.textContent).not.toContain(formatTime(rev2ObservedAt));
  expect(afterPartialRevoke.textContent).not.toContain("阅读收藏新增");

  // 5) Full revocation followed by refresh -> hides snapshot & observation completely
  fullyRevoked = true;
  await act(async () => {
    registryHandler({ payload: {} });
    await vi.advanceTimersByTimeAsync(160);
  });
  expect(host!.querySelector(".insights-reading-context")).toBeNull();
  expect(host!.textContent).toContain("来源权限已撤回");
  expect(host!.textContent).not.toContain("阅读收藏新增");
});

it("promotes memory with frozen insightId/insightRevision, zero-write cancel, idempotent lost-reply retry, separate edited/project writes, and revocation guard", async () => {
  const memoryStore = new Map<
    string,
    { id: string; topicKey: string; projectId: string; title: string; body: string; kind: string; version: number; state: string }
  >();
  const requestKeys = new Map<string, string>();
  const putPayloads: Record<string, unknown>[] = [];
  let dropFirstReply = true;
  let rejectWithRevoked = false;

  const baseImpl = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string, payload?: { args?: Record<string, unknown> }) => {
    if (command === "shared_memory") {
      const args = payload?.args ?? {};
      const projects = [
        { id: "p-t29", name: "T29 线束" },
        { id: "p-t2x", name: "T2X 平台" },
      ];
      if (args.action === "status") {
        return { configured: true, projects, entries: [...memoryStore.values()], proposals: [] };
      }
      if (args.action === "put") {
        putPayloads.push(args);
        if (rejectWithRevoked) {
          throw new Error("来源授权已撤回或发现版本已变化，请刷新后再核对");
        }
        const reqKey = String(args.requestKey);
        const topicKey = String(args.topicKey);
        const projectId = String(args.projectId ?? "");
        const mapKey = `${projectId}::${topicKey}`;
        if (!requestKeys.has(reqKey)) {
          if (memoryStore.has(mapKey)) {
            throw new Error("记忆版本已变化，请刷新后再确认");
          }
          memoryStore.set(mapKey, {
            id: `hm-${memoryStore.size + 1}`,
            topicKey,
            projectId,
            title: String(args.title),
            body: String(args.body),
            kind: String(args.kind),
            version: 1,
            state: "active",
          });
          requestKeys.set(reqKey, mapKey);
        }
        if (dropFirstReply) {
          dropFirstReply = false;
          throw new Error("模拟回执丢失");
        }
        return { configured: true, projects, entries: [...memoryStore.values()], proposals: [] };
      }
    }
    return baseImpl(command, payload);
  });

  await mountWorkspace();
  await act(async () => {
    host!.querySelector<HTMLButtonElement>(".insights-card-open")!.click();
  });

  // 1) Pre-confirm preview + Cancel produces zero writes
  await clickButton("沉淀为长期记忆");
  expect(document.querySelector('[aria-label="写回目标与内容确认"]')?.textContent).toContain("确认版本 r2");
  await clickButton("取消");
  expect(putPayloads).toHaveLength(0);
  expect(document.body.textContent).toContain("已取消沉淀，未写入共享记忆");

  // 2) First write succeeds on backend but reply is lost; background rowRevision advances to 3;
  //    retry MUST replay the exact previewed revision (2) & identical topicKey/requestKey -> still 1 record!
  await clickButton("沉淀为长期记忆");
  const scopeSelect = () => document.querySelector<HTMLSelectElement>('select[aria-label="长期记忆归属范围"]')!;
  await act(async () => {
    scopeSelect().value = "p-t29";
    scopeSelect().dispatchEvent(new Event("change", { bubbles: true }));
  });
  await clickButton("确认并记住");
  expect(putPayloads).toHaveLength(1);
  expect(memoryStore.size).toBe(1);
  expect(document.body.textContent).toContain("重试将沿用同一预览版本与请求回执");

  // Simulate background revision advance while dialog stays open
  store.items[0].rowRevision = 3;
  await clickButton("按同一回执重试");
  expect(putPayloads).toHaveLength(2);
  expect(putPayloads[0]).toMatchObject({
    action: "put",
    insightId: "one",
    insightRevision: 2,
    projectId: "p-t29",
  });
  expect(putPayloads[1].insightRevision).toBe(2);
  expect(putPayloads[1].topicKey).toBe(putPayloads[0].topicKey);
  expect(putPayloads[1].requestKey).toBe(putPayloads[0].requestKey);
  expect(memoryStore.size).toBe(1);
  expect(document.body.textContent).toContain("已沉淀为「T29 线束」长期记忆（已回读确认 · 版本 v1）");

  // 3) Edited content uses a distinct topicKey/requestKey -> creates a second entry cleanly
  await clickButton("沉淀为长期记忆");
  await act(async () => {
    scopeSelect().value = "p-t29";
    scopeSelect().dispatchEvent(new Event("change", { bubbles: true }));
    const textarea = document.querySelector<HTMLTextAreaElement>(".insights-memory-form textarea")!;
    setInputValue(textarea, "补充后的规则正文：所有 VFF 样车均需拍照留档。");
  });
  await clickButton("确认并记住");
  expect(putPayloads).toHaveLength(3);
  expect(putPayloads[2].topicKey).not.toBe(putPayloads[0].topicKey);
  expect(putPayloads[2].requestKey).not.toBe(putPayloads[0].requestKey);
  expect(memoryStore.size).toBe(2);

  // 4) Different project uses a distinct topicKey/requestKey -> separate entry
  await clickButton("沉淀为长期记忆");
  await act(async () => {
    scopeSelect().value = "p-t2x";
    scopeSelect().dispatchEvent(new Event("change", { bubbles: true }));
  });
  await clickButton("确认并记住");
  expect(putPayloads).toHaveLength(4);
  expect(putPayloads[3].projectId).toBe("p-t2x");
  expect(putPayloads[3].topicKey).not.toBe(putPayloads[0].topicKey);
  expect(memoryStore.size).toBe(3);

  // 5) Revoked or stale revision shows real error, requires re-reading, and disables submit without upgrading revision
  rejectWithRevoked = true;
  await clickButton("沉淀为长期记忆");
  await clickButton("确认并记住");
  expect(document.body.textContent).toContain("来源授权已撤回或发现版本已变化");
  expect(document.body.textContent).toContain("未自动切换最新版本，请关闭窗口重新阅读当前发现后再确认");
  const submitBtn = document.querySelector<HTMLButtonElement>('.insights-memory-form button[type="submit"]')!;
  expect(submitBtn.disabled).toBe(true);
  expect(findButton("关闭并重新阅读")).toBeTruthy();
  await clickButton("关闭并重新阅读");
});

it("never lets stale memory promotion receipts override current authoritative status on replay or fresh write", async () => {
  type MemoryMockEntry = {
    id: string;
    topicKey: string;
    projectId: string;
    title: string;
    body?: string | null;
    kind: string;
    version: number;
    state: string;
    detail?: string;
  };
  let statusProjects = [{ id: "p-t29", name: "T29 线束" }];
  let statusEntries: MemoryMockEntry[] = [];
  let putEntries: MemoryMockEntry[] = [];
  let failPostPutStatus = false;
  let statusCalls = 0;
  let putCalls = 0;

  const baseImpl = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string, payload?: { args?: Record<string, unknown> }) => {
    if (command === "shared_memory") {
      const args = payload?.args ?? {};
      if (args.action === "status") {
        statusCalls += 1;
        if (failPostPutStatus && args.projectId !== undefined) {
          throw new Error("当前权限下无法读取共享记忆状态");
        }
        return { configured: true, projects: statusProjects, entries: statusEntries, proposals: [] };
      }
      if (args.action === "put") {
        putCalls += 1;
        return { configured: true, projects: statusProjects, entries: putEntries, proposals: [] };
      }
    }
    return baseImpl(command, payload);
  });

  await mountWorkspace();
  await act(async () => {
    host!.querySelector<HTMLButtonElement>(".insights-card-open")!.click();
  });

  const openAndSubmit = async (project = "p-t29", overrideBody?: string) => {
    await clickButton("沉淀为长期记忆");
    const scopeSelect = document.querySelector<HTMLSelectElement>('select[aria-label="长期记忆归属范围"]')!;
    await act(async () => {
      scopeSelect.value = project;
      scopeSelect.dispatchEvent(new Event("change", { bubbles: true }));
      if (overrideBody !== undefined) {
        const textarea = document.querySelector<HTMLTextAreaElement>(".insights-memory-form textarea")!;
        setInputValue(textarea, overrideBody);
      }
    });
    await clickButton("确认并记住");
  };

  // Seed first active commit so a genuine local receipt is stored
  const baseBody = "VFF 变更要求补充卡扣 2 防水栓检查，旧会签稿尚未纳入。";
  const capturePutEntry = async () => {
    let captured: MemoryMockEntry | undefined;
    const prev = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, payload?: { args?: Record<string, unknown> }) => {
      if (command === "shared_memory" && payload?.args?.action === "put") {
        const args = payload.args;
        captured = {
          id: "hm-1",
          topicKey: String(args.topicKey),
          projectId: String(args.projectId),
          title: String(args.title),
          body: String(args.body),
          kind: String(args.kind),
          version: 1,
          state: "active",
        };
        putEntries = [captured];
        statusEntries = [captured];
      }
      return prev(command, payload);
    });
    await openAndSubmit("p-t29");
    invoke.mockImplementation(prev);
    return captured!;
  };

  const committed = await capturePutEntry();
  expect(committed.body).toBe(baseBody);
  expect(document.body.textContent).toContain("已沉淀为「T29 线束」长期记忆（已回读确认 · 版本 v1）");
  expect(document.body.textContent).toContain("均可按项目引用");
  expect(statusCalls).toBeGreaterThanOrEqual(2);

  // 1) Old successful receipt exists + put replays stale active view, BUT authoritative status is now `review`
  putEntries = [{ ...committed, state: "active" }];
  statusEntries = [{ ...committed, state: "review" }];
  const putCountBeforeReview = putCalls;
  await openAndSubmit("p-t29");
  expect(putCalls).toBe(putCountBeforeReview + 1);
  expect(document.body.textContent).toContain("待复核状态（review");
  expect(document.body.textContent).toContain("忽略旧回执");
  expect(document.body.textContent).toContain("勿重复写入");
  expect(document.body.textContent).not.toContain("均可按项目引用");
  expect(document.body.textContent).not.toContain("已回读确认");

  // Re-seed local active receipt, then remove entry from authoritative status -> must NOT claim citable
  statusEntries = [{ ...committed, state: "active" }];
  await openAndSubmit("p-t29");
  expect(document.body.textContent).toContain("均可按项目引用");

  // 2) Old successful receipt exists + authoritative status has NO entry (deleted/forgotten)
  putEntries = [{ ...committed, state: "active" }];
  statusEntries = [];
  await openAndSubmit("p-t29");
  expect(document.body.textContent).toContain("未找到「T29 线束」下的对应记忆条目");
  expect(document.body.textContent).toContain("当前状态待核实");
  expect(document.body.textContent).toContain("忽略旧回执");
  expect(document.body.textContent).toContain("勿重复写入");
  expect(document.body.textContent).not.toContain("均可按项目引用");

  // 3) Pending state -> reports pending / 待核实, NOT citable
  statusEntries = [{ ...committed, state: "pending" }];
  await openAndSubmit("p-t29");
  expect(document.body.textContent).toContain("待发布状态（pending");
  expect(document.body.textContent).toContain("勿重复写入");
  expect(document.body.textContent).not.toContain("均可按项目引用");

  // 4) Revoked / restricted state -> reports 已撤回或受限, NOT citable
  statusEntries = [{ ...committed, state: "revoked" }];
  await openAndSubmit("p-t29");
  expect(document.body.textContent).toContain("已撤回或受限");
  expect(document.body.textContent).toContain("勿重复写入");
  expect(document.body.textContent).not.toContain("均可按项目引用");

  // 5) Body mismatch on authoritative active entry -> reports 正文与本次预览不一致 / 待核实, NOT citable
  statusEntries = [{ ...committed, state: "active", body: "远端已被改写为其他内容" }];
  await openAndSubmit("p-t29");
  expect(document.body.textContent).toContain("正文与本次预览不一致");
  expect(document.body.textContent).toContain("勿重复写入");
  expect(document.body.textContent).not.toContain("均可按项目引用");

  // 6) Restricted/unreadable body (`body: null`) -> reports 受限或不可读取, NOT citable
  statusEntries = [{ ...committed, state: "active", body: null, detail: "来源校验失败" }];
  await openAndSubmit("p-t29");
  expect(document.body.textContent).toContain("正文当前受限或不可读取");
  expect(document.body.textContent).toContain("勿重复写入");
  expect(document.body.textContent).not.toContain("均可按项目引用");

  // 7) Target projectId mismatch -> reports 目标范围与本次预览不匹配, NOT citable
  statusEntries = [{ ...committed, projectId: "p-other", state: "active" }];
  await openAndSubmit("p-t29");
  expect(document.body.textContent).toContain("目标范围与本次预览「T29 线束」不匹配或受限");
  expect(document.body.textContent).toContain("勿重复写入");
  expect(document.body.textContent).not.toContain("均可按项目引用");

  // 8) Readback status throws -> reports 回读共享记忆失败 / 待核实, NOT citable (even when put returned active entry)
  putEntries = [{ ...committed, state: "active" }];
  statusEntries = [{ ...committed, state: "active" }];
  failPostPutStatus = true;
  await openAndSubmit("p-t29");
  expect(document.body.textContent).toContain("回读共享记忆失败");
  expect(document.body.textContent).toContain("当前状态待核实");
  expect(document.body.textContent).toContain("勿重复写入");
  expect(document.body.textContent).not.toContain("均可按项目引用");
  failPostPutStatus = false;
  statusProjects = [{ id: "p-t29", name: "T29 线束" }];
});

it("handles Dida write-back preview, cancel zero-write, unknown-receipt retry, and idempotent feedback", async () => {
  const createCalls: Record<string, unknown>[] = [];
  let unknownOnce = true;
  const didaLib = { id: "dida-work", name: "滴答工作", provider: "dida365", status: "connected", path: "", documentCount: 1, enabled: true };
  const existingTask = {
    id: "dida-existing-1",
    sourceId: "dida-existing-1",
    libraryId: "dida-work",
    libraryName: "滴答工作",
    provider: "dida365",
    documentId: "dida-existing-1",
    documentTitle: "核对卡扣 2",
    collectionId: "proj-vff",
    collectionName: "VFF 装车",
    title: "核对卡扣 2",
    status: "open",
    completed: false,
    isProject: false,
    priority: 0,
  };

  const baseImpl = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string, payload?: { args?: Record<string, unknown> }) => {
    if (command === "list_unified_tasks") {
      return { tasks: [existingTask], total: 1, open: 1, completed: 0, craft: 0, dida365: 1, obsidian: 0, linked: 0, syncEnabled: true, backgroundSyncIntervalMinutes: 15, lastSyncFailed: 0, syncReviews: [] };
    }
    if (command === "task_planning_source" && payload?.args?.action === "createTask") {
      createCalls.push(payload.args);
      if (unknownOnce) {
        unknownOnce = false;
        return { id: String(payload.args.requestId), state: "unknown", libraryId: "dida-work", error: "远端回执待核对" };
      }
      return {
        id: String(payload.args.requestId),
        state: "confirmed",
        libraryId: "dida-work",
        libraryName: "滴答工作",
        projectId: "proj-vff",
        projectName: "VFF 装车",
        sourceId: "dida-new-1",
        taskId: "dida-new-1",
        title: String(payload.args.title),
        priority: Number(payload.args.priority ?? 0),
        task: { ...existingTask, id: "dida-new-1", sourceId: "dida-new-1", title: String(payload.args.title) },
        updatedAt: Date.now(),
      };
    }
    return baseImpl(command, payload);
  });

  await mountWorkspace({ libraries: [didaLib as any], initialInsightId: "one" }, false);

  // Cancel -> zero writes
  await clickButton("创建 / 关联滴答任务");
  expect(host!.textContent).toContain("写回目标与来源确认");
  await clickButton("取消");
  expect(createCalls).toHaveLength(0);
  expect(host!.textContent).toContain("已取消操作，未写入滴答或修改本机关联。");

  // Unknown receipt -> retry reuses exact requestId -> single confirmed task
  await clickButton("创建 / 关联滴答任务");
  const titleInput = host!.querySelector<HTMLInputElement>('input[aria-label="滴答任务标题"]')!;
  await act(async () => setInputValue(titleInput, "装车拍照确认卡扣 2 防水栓"));
  await clickButton("确认创建并关联");
  expect(createCalls).toHaveLength(1);
  expect(findButton("核对上次写入回执（不重复创建）")).toBeTruthy();

  await clickButton("核对上次写入回执（不重复创建）");
  expect(createCalls).toHaveLength(2);
  expect(createCalls[1].requestId).toBe(createCalls[0].requestId);
  expect(host!.textContent).toContain("已回读确认");

  // Repeat identical create -> idempotent feedback
  await clickButton("创建 / 关联滴答任务");
  const titleInputAgain = host!.querySelector<HTMLInputElement>('input[aria-label="滴答任务标题"]')!;
  await act(async () => setInputValue(titleInputAgain, "装车拍照确认卡扣 2 防水栓"));
  await clickButton("确认创建并关联");
  expect(host!.textContent).toContain("此前已创建并关联，沿用原回执，未重复新建");
});

it("reports existingOrigin idempotent replay in ResultPicker and keeps cancel zero-write", async () => {
  await mountWorkspace();
  const more = host!.querySelector<HTMLElement>('summary[aria-label="洞察更多操作"]')!;
  await act(async () => more.click());
  await clickButton("从已有分析导入");

  const checkbox = document.querySelector<HTMLInputElement>('dialog input[name="insightCandidate"]')!;
  await act(async () => checkbox.click());
  expect(document.querySelector('dialog [aria-label="写回目标与内容确认"]')?.textContent).toContain("取消不会写入任何内容");
  await clickButton("取消");
  expect(invoke.mock.calls.filter(([, p]) => p?.args?.action === "insightImport")).toHaveLength(0);

  await act(async () => more.click());
  await clickButton("从已有分析导入");
  await act(async () => document.querySelector<HTMLInputElement>('dialog input[name="insightCandidate"]')!.click());
  const confirmBox = [...document.querySelectorAll<HTMLLabelElement>("dialog label")]
    .find((label) => label.textContent?.includes("已核对所选发现"))!
    .querySelector<HTMLInputElement>("input")!;
  await act(async () => confirmBox.click());
  await clickButton("保存所选发现");
  expect(document.querySelector("dialog")?.textContent).toContain("已核实 1 条此前已保存（沿用原记录，未重复写入）");
});

it("keeps auto-observation off by default and provides explicit isolated-batch replay with success and failure branches", async () => {
  const scopeKey = JSON.stringify([["eng"], []]);
  const journalKey = "hub.insights.auto-discover.progress.v1";
  const isolatedKey = "hub.insights.auto-discover.isolated.v1.op-iso-1";

  invoke.mockImplementation(async (command: string) => {
    if (command === "list_libraries") return [{ id: "eng", name: "工程库", provider: "obsidian" }];
    if (command === "save_user_profile_changes") return undefined;
    throw new Error(`Unexpected command: ${command}`);
  });

  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);

  // 1) Default state: no selected source -> auto-observation OFF and disabled
  await act(async () => {
    root!.render(<InsightScopeSettingsDialog onClose={() => {}} />);
  });
  const toggle = () => host!.querySelector<HTMLInputElement>(".idd-auto-setting input")!;
  expect(toggle().checked).toBe(false);
  expect(toggle().disabled).toBe(true);
  expect(host!.querySelector(".idd-isolated-list")).toBeNull();

  // 2) User selects library and enables observation; seed an isolated batch + an active pending batch (forces replay=false)
  await act(async () => {
    userProfileStorage.setItem(
      "hub.insights.search-scope.v1",
      JSON.stringify({ libraries: [{ id: "eng", name: "工程库" }], readings: [] }),
    );
    setAutoDiscoveryEnabled(true);
    userProfileStorage.setItem(
      journalKey,
      JSON.stringify({
        scope: scopeKey,
        checkpoint: "cp-1",
        pending: { operationId: "op-busy", changes: [{ kind: "updated", locator: { kind: "note" } }] },
        notice: "这批变化已隔离，可核对后重放。",
      }),
    );
    userProfileStorage.setItem(
      isolatedKey,
      JSON.stringify({
        scope: scopeKey,
        batch: { operationId: "op-iso-1", failures: 3, changes: [{ kind: "added", locator: { kind: "note" } }, { kind: "updated", locator: { kind: "note" } }] },
      }),
    );
    await flushUserProfileStorage();
  });

  await act(async () => {
    root!.render(<InsightScopeSettingsDialog onClose={() => {}} />);
  });

  expect(host!.querySelector(".idd-isolated-list")?.textContent).toContain("已隔离的变化批次（1）");
  expect(host!.querySelector(".idd-isolated-list")?.textContent).toContain("2 条资料变化");

  // Failure branch: replayIsolatedInsight returns false while another batch is pending -> stays isolated + shows error
  await clickButton("重试这批变化");
  expect(host!.textContent).toContain("暂未重放该隔离批次");
  expect(host!.querySelector(".idd-isolated-list")).not.toBeNull();

  // Success branch: pending batch finishes -> replayIsolatedInsight returns true -> refreshes same scope & clears isolated item
  await act(async () => {
    userProfileStorage.setItem(
      journalKey,
      JSON.stringify({ scope: scopeKey, checkpoint: "cp-1", notice: "这批变化已隔离，可核对后重放。" }),
    );
    await flushUserProfileStorage();
  });

  await clickButton("重试这批变化");
  expect(host!.textContent).toContain("已将隔离批次重新排队核对");
  expect(host!.querySelector(".idd-isolated-list")).toBeNull();
  const updatedJournal = JSON.parse(userProfileStorage.getItem(journalKey)!);
  expect(updatedJournal.pending.operationId).toBe("op-iso-1");
});

it("restores list scroll and returns focus to the original or adjacent row after focus mode and status filtering", async () => {
  const first = makeInsight("one", { updatedAt: Date.now() });
  const second = makeInsight("two", {
    updatedAt: Date.now() - 10_000,
    snapshot: { ...makeInsight("two").snapshot!, text: "第二条发现正文。" },
  });
  store.items = [first, second];

  await mountWorkspace();
  const grid = host!.querySelector<HTMLElement>(".insights-grid")!;
  grid.scrollTop = 96;

  // Open second row -> enter focus mode (simulate browser resetting hidden scrollTop to 0) -> close -> returns to row two + restores scroll
  const rowTwo = host!.querySelector<HTMLButtonElement>('button[data-insight-row-id="two"]')!;
  await act(async () => rowTwo.click());
  await clickButton("专注阅读");
  grid.scrollTop = 0;
  await clickButton("返回列表");
  await vi.waitFor(() => {
    expect(document.activeElement).toBe(host!.querySelector<HTMLButtonElement>('button[data-insight-row-id="two"]'));
  });
  expect(grid.scrollTop).toBe(96);

  // Filter to 待关注 -> open row one -> mark 已处理 (removes row one from visible) -> close -> falls back cleanly to remaining row two
  const attentionTab = [...host!.querySelectorAll<HTMLButtonElement>(".insights-scope-pills button")].find((b) =>
    b.textContent?.startsWith("待关注"),
  )!;
  await act(async () => attentionTab.click());
  await act(async () => host!.querySelector<HTMLButtonElement>('button[data-insight-row-id="one"]')!.click());
  await clickButton("已处理");
  await clickButton("返回列表");
  await vi.waitFor(() => {
    expect(document.activeElement).toBe(host!.querySelector<HTMLButtonElement>('button[data-insight-row-id="two"]'));
  });
});
