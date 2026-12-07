// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Preload the lazy panel so its module load is complete before testing window interactions.
import "./AgentInvestigation";
import { runtimeCapabilities } from "./RuntimePlatform";
import { SearchHeaderActions } from "./SearchHeaderActions";
import { AgentPanelProvider, StandaloneAgentLauncher } from "./StandaloneAgentLauncher";

const { invoke, save } = vi.hoisted(() => ({ invoke: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("./CodexSuite", async importOriginal => {
  const actual = await importOriginal<typeof import("./CodexSuite")>();
  return {
    ...actual,
    useCodexSuite: () => ({ loaded: true, settings: { provider: "codex", model: "gpt-5.3-codex", reasoningEffort: "medium" }, accounts: [], refresh: vi.fn() }),
    codexSelectionLabel: (value?: { model?: string }) => value?.model || "Codex",
  };
});
vi.mock("./CodexAccounts", () => ({
  authorizeCodexConversation: vi.fn(async () => {}),
  getCodexAccountSnapshot: () => ({ loaded: true, loading: false, current: { scopeId: "acct-1" } }),
  refreshCodexAccounts: vi.fn(async () => {}),
}));
vi.mock("./CodexAccountsSettings", () => ({
  CodexAccountBadge: () => null,
  CodexAccountContext: () => null,
  CodexAccountDialog: () => null,
}));
vi.mock("./useSharedMemory", () => ({
  useSharedMemory: () => ({
    selection: { enabled: false, projectId: "" },
    busy: false,
    managerOpen: false,
    proposals: [],
    openManager: vi.fn(),
    closeManager: vi.fn(),
    projectLabel: () => "个人通用",
  }),
}));
vi.mock("./SharedMemory", () => ({
  InlineMemoryProposals: () => null,
  MemoryAndSavePopover: () => null,
  MemoryManager: () => null,
  MemoryToolbarButton: () => null,
  wrapDialogTab: () => {},
}));

let host: HTMLDivElement;
let root: Root;

const flush = async () => {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });
};

async function render(node: ReactNode) {
  await act(async () => root.render(node));
  await flush();
}

function findButton(label: string, scope: ParentNode = document.body): HTMLElement {
  const match = [...scope.querySelectorAll<HTMLElement>("button, summary")].find(
    el => el.getAttribute("aria-label") === label || el.textContent?.trim() === label,
  );
  expect(match, `Missing button/summary: ${label}`).toBeTruthy();
  return match!;
}

async function click(label: string, scope: ParentNode = document.body) {
  const el = findButton(label, scope);
  await act(async () => {
    el.focus();
    el.click();
  });
  await flush();
}

async function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
}

function makeWorkView() {
  return {
    recordVersion: 1,
    conversationTitle: "线束复核工作",
    work: {
      id: "work-1",
      anchor: null,
      goal: "整理线束异常统计",
      revision: 1,
      authorizationVersion: 1,
      state: "completed",
      report: {
        status: "completed",
        summary: "已汇总 5 个月异常统计",
        findings: [],
        nextSteps: [],
        questions: [],
        limitations: [],
        waitCondition: "",
        prose: { markdown: "已汇总 5 个月线束异常与复核记录。", citations: [] },
      },
      grant: { libraryIds: [], notes: [], readingItemKeys: [] },
    },
    evidence: [],
    decisions: [],
    run: { id: "run-1", usage: {} },
    validity: "",
    conversation: {
      hasEarlier: false,
      messages: [
        { id: "m-u1", role: "user", text: "整理线束异常统计", revision: 1, createdAt: 1000 },
        {
          id: "m-a1",
          role: "assistant",
          runId: "run-1",
          revision: 1,
          createdAt: 2000,
          report: {
            status: "completed",
            summary: "已汇总 5 个月异常统计",
            findings: [],
            nextSteps: [],
            questions: [],
            limitations: [],
            waitCondition: "",
            prose: { markdown: "已汇总 5 个月线束异常与复核记录。", citations: [] },
          },
          evidence: [],
        },
      ],
    },
    fileAnalyses: [],
  };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  sessionStorage.clear();
  runtimeCapabilities.desktop = true;
  runtimeCapabilities.mobile = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  invoke.mockReset();
  save.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("Local assistant windows", () => {
  it("keeps a single assistant entry in SearchHeaderActions", async () => {
    const noop = vi.fn();
    await render(
      <AgentPanelProvider>
        <SearchHeaderActions
          showAgent
          activeFilterCount={0}
          filtersOpen={false}
          hasSelectedResult={false}
          isMobileLayout={false}
          mobilePreviewOpen={false}
          searching={false}
          showPreviewPane={false}
          setFiltersOpen={noop}
          setMobilePreviewOpen={noop}
          setPreviewOpen={noop}
        />
      </AgentPanelProvider>,
    );
    expect(document.querySelectorAll('button[aria-label="Hub 助手"]')).toHaveLength(1);
    expect(document.querySelector('button[aria-label="云端助手"]')).toBeNull();
  });

  it("opens a clean parallel second assistant from the layout menu and Alt+J (without binding WebView2 Ctrl+Shift+J) while preserving both drafts", async () => {
    invoke.mockImplementation(async (command, payload) => {
      if (command === "agent_investigation" && payload.args.action === "list") return { works: [], nextCursor: null };
      return makeWorkView();
    });

    await render(
      <AgentPanelProvider>
        <StandaloneAgentLauncher />
      </AgentPanelProvider>,
    );
    await click("Hub 助手");
    const main = document.querySelector<HTMLElement>(".agent-panel:not([data-agent-extra])")!;
    const mainInput = main.querySelector<HTMLTextAreaElement>('[name="investigationGoal"]')!;
    await typeInto(mainInput, "主助手草稿");

    await click("对话历史", main);
    expect(main.querySelector(".agent-history-source-tabs")).toBeNull();
    expect(invoke.mock.calls.some(([command]) => command === "cloud_agents")).toBe(false);
    await click("关闭对话历史", main);
    expect(mainInput.value).toBe("主助手草稿");

    // Verify Ctrl+Shift+J is NOT intercepted by frontend (WebView2 reserves it for DevTools).
    await act(async () => {
      mainInput.dispatchEvent(new KeyboardEvent("keydown", { key: "J", code: "KeyJ", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    });
    await flush();
    expect(document.querySelector(".agent-panel[data-agent-extra]")).toBeNull();

    await click("切换窗口形态", main);
    expect(main.querySelector(".agent-window-menu")?.textContent).toContain("多窗口与并行");
    expect(main.querySelector(".agent-window-menu")?.textContent).toContain("Alt+J");
    expect(main.querySelector(".agent-window-menu")?.textContent).not.toContain("Ctrl+Shift+J");
    expect(main.querySelector(".agent-window-menu")?.textContent).toContain("独立桌面窗口");
    expect(main.querySelector(".agent-window-menu")?.textContent).toContain("Ctrl+Alt+J");
    await click("双开第二个助手", main);

    const second = document.querySelector<HTMLElement>(".agent-panel[data-agent-extra]")!;
    expect(second.hidden).toBe(false);
    expect(second.querySelector(".agent-window-badge")?.textContent).toBe("窗口 2");
    await typeInto(second.querySelector<HTMLTextAreaElement>('[name="investigationGoal"]')!, "窗口 2 并行草稿");

    await click("关闭第二个助手", second);
    expect(second.hidden).toBe(true);
    expect(main.hidden).toBe(false);
    expect(mainInput.value).toBe("主助手草稿");

    // Verify Alt+J works even when focus is inside the main assistant's composer textarea!
    await act(async () => {
      mainInput.focus();
      mainInput.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", altKey: true, bubbles: true, cancelable: true }));
    });
    await flush();
    expect(second.hidden).toBe(false);
    expect(second.querySelector<HTMLTextAreaElement>('[name="investigationGoal"]')?.value).toBe("窗口 2 并行草稿");

    // Verify Alt+J is safely ignored while recording a shortcut inside .shortcut-setting-control.
    await click("关闭第二个助手", second);
    expect(second.hidden).toBe(true);
    const recorder = document.createElement("div");
    recorder.className = "shortcut-setting-control";
    const recorderButton = document.createElement("button");
    recorder.append(recorderButton);
    document.body.append(recorder);
    await act(async () => {
      recorderButton.focus();
      recorderButton.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", altKey: true, bubbles: true, cancelable: true }));
    });
    await flush();
    expect(second.hidden).toBe(true);
    recorder.remove();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", altKey: true, bubbles: true, cancelable: true }));
    });
    await flush();
    expect(second.hidden).toBe(false);

    await click("关闭助手", main);
    expect(main.hidden).toBe(true);
    expect(second.hidden).toBe(false);
    expect(second.querySelector<HTMLTextAreaElement>('[name="investigationGoal"]')?.value).toBe("窗口 2 并行草稿");

    await click("切换窗口形态", second);
    await click("切换到主助手", second);
    expect(main.hidden).toBe(false);
    expect(main.querySelector<HTMLTextAreaElement>('[name="investigationGoal"]')?.value).toBe("主助手草稿");
  });
});
