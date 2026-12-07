// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { DEFAULT_APP_SETTINGS } from "./AppSettings";
import { loadComposerDrafts, saveComposerDraft } from "./CloudAgentDrafts";
import { imageUpload, outbox, type Upload } from "./CloudAgentMedia";
import MobilePersonalAgents from "./MobilePersonalAgents";
import { runtimeCapabilities } from "./RuntimePlatform";

const { invoke, personal } = vi.hoisted(() => ({ invoke: vi.fn(), personal: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (path: string) => path }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({
  onMoved: async () => () => {}, onResized: async () => () => {}, onFocusChanged: async () => () => {},
  isVisible: async () => true, isMinimized: async () => false,
}) }));
vi.mock("./CloudAgentDrafts", () => ({ loadComposerDrafts: vi.fn(), saveComposerDraft: vi.fn() }));
vi.mock("./CloudAgentMedia", async original => {
  const media = await original<typeof import("./CloudAgentMedia")>();
  return { ...media, imageUpload: vi.fn(media.imageUpload), outbox: vi.fn(), setOutboxDelivery: async () => undefined };
});

const profile = { binding: "personal-api-v1-deepseek", provider: "deepseek", model: "deepseek-v4-pro", speed: "fast" };
const catalog = [
  { id: "current", title: "当前会话", archived: false, updated: 2 },
  { id: "archived", title: "归档会话", archived: true, updated: 1 },
];
let configured: boolean, running: boolean, node: HTMLDivElement, root: Root;
const originalPlatform = { ...runtimeCapabilities };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  Object.assign(runtimeCapabilities, { mobile: true, desktop: false, platform: "android" });
  localStorage.clear(); sessionStorage.clear();
  window.history.replaceState({ hubMobileRoute: "search" }, "");
  configured = true; running = false;
  node = document.createElement("div"); document.body.append(node); root = createRoot(node);
  vi.mocked(loadComposerDrafts).mockReset().mockResolvedValue(new Map());
  vi.mocked(saveComposerDraft).mockReset().mockResolvedValue();
  vi.mocked(outbox).mockReset().mockResolvedValue(undefined);
  personal.mockReset().mockImplementation(async request => {
    if (request.op === "config") return configured ? profile : null;
    if (request.op === "profiles") return {};
    if (request.op === "models") return [];
    if (request.op === "list") return { threads: catalog, account: { state: "ready" }, threadManagement: true };
    if (request.op === "send") return { delivery: "accepted", id: request.turn };
    if (request.op === "stop") { running = false; return {}; }
    if (request.op === "read") return { thread: {
      ...catalog.find(thread => thread.id === request.thread),
      turns: [{ id: "turn", seq: 1, attempt: "attempt", text: "问题", answer: "回答", attachments: [], status: running ? "running" : "completed" }],
    } };
    throw Error(request.op);
  });
  invoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "cloud_agents") {
      if (args.action.op === "personal") return personal(args.action.request);
      if (args.action.op === "recallMaterials") return { items: [], bundle: null, elapsedMs: 1 };
      return { items: [] };
    }
    if (command === "get_settings") return DEFAULT_APP_SETTINGS;
    if (command === "index_status") return { journalVersions: [], documentCount: 0, pendingJobs: 0, pendingDownloads: 0, pendingOcrPages: 0, pendingOtherJobs: 0, deferredOcrSources: 0, failedJobs: 0, failedOcrPages: 0, pendingLexicalJobs: 0, rateLimitEvents: 0, libraryHealth: [], jobDetails: [], obsidianWatchers: [] };
    if (command === "list_quick_journal" || command === "agent_investigation" || command === "tag_assignment") return { items: [] };
    if (command === "reading_collection_overview") return { navigationCounts: { all: 0 } };
    if (command === "dynamic_search_facets") return { total: 0, sources: {}, libraries: {}, folders: {}, tags: {} };
    if (command === "library_control") return { libraries: [] };
    if (command === "journal_summary") return { count: 0, dates: [] };
    if (command === "get_isolated_runtime_status") return { enabled: false };
    if (command === "get_window_visibility") return { visible: true, minimized: false, foreground: true };
    return [];
  });
});
afterEach(async () => {
  await act(async () => root.unmount()); node.remove();
  localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, "");
  Object.assign(runtimeCapabilities, originalPlatform); vi.unstubAllGlobals();
});
const renderAssistant = async (composeOnEntry = false) => {
  window.history.replaceState({ hubMobileRoute: "agents" }, "");
  await act(async () => root.render(<MobilePersonalAgents composeOnEntry={composeOnEntry} openRecentOnEntry mobileNavigation={{ onMount: () => {}, onSelect: vi.fn(), dueCount: 2 }}/>));
};
const composer = () => node.querySelector<HTMLTextAreaElement>(".mobile-agent-dock textarea");
const button = (label: string) => [...node.querySelectorAll<HTMLButtonElement>("button")].find(
  element => element.getAttribute("aria-label") === label || element.textContent?.trim() === label,
);
async function click(label: string) {
  const target = button(label);
  expect(target, label).toBeTruthy();
  expect(target!.disabled, label).toBe(false);
  await act(async () => target!.click());
}
async function type(text: string) {
  const input = composer()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it.each(["选择模型", "切换或管理会话"])("restores focus to %s after saving a personal provider", async trigger => {
  configured = trigger === "选择模型";
  const openai = { ...profile, binding: "personal-api-v1-openai", provider: "openai", model: "test-model" };
  const original = personal.getMockImplementation()!;
  let saved = false;
  personal.mockImplementation(async request => {
    if (request.op === "config" && saved) return openai;
    if (request.op === "profiles") return { openai };
    if (request.op === "models") {
      const id = request.provider === "openai" ? openai.model : profile.model;
      return [{ id, name: id, fast: true }];
    }
    if (request.op === "connect") { saved = true; return openai; }
    return original(request);
  });
  await renderAssistant();
  const originalButton = button(trigger);
  await click(trigger);
  if (trigger === "选择模型") await click("更换密钥");
  else await click("新会话");
  await vi.waitFor(() => expect(button("OpenAI")).toBeTruthy());
  await click("OpenAI");
  await click("验证密钥");
  await click("保存配置");
  await vi.waitFor(() => {
    expect(originalButton?.isConnected).toBe(false);
    expect(document.activeElement).toBe(button(trigger));
  });
});

it("navigates from the App browse route to the assistant, opens its only input, and returns through the real tab", async () => {
  configured = false;
  await act(async () => root.render(<App/>));
  await click("浏览");
  expect(window.history.state.hubMobileRoute).toBe("browse");
  await click("助手");
  await act(async () => vi.dynamicImportSettled());
  expect(window.history.state.hubMobileRoute).toBe("agents");
  expect(node.querySelectorAll('nav[aria-label="主要导航"]')).toHaveLength(0);
  expect(document.activeElement).toBe(composer());
  await type("未配置时也能留草稿");
  await click("发送");
  expect(node.querySelector('[role="dialog"] input[type="password"]')).not.toBeNull();
  await click("取消");
  await click("返回底部导航");
  await click("浏览");
  expect(window.history.state.hubMobileRoute).toBe("browse");
  expect(node.querySelector(".mobile-agent-dock")).toBeNull();
});

it("keeps a selected photo with its draft when switching tabs after encoding", async () => {
  const stored = new Map<string, import("./CloudAgentDrafts").ComposerDraft>();
  vi.mocked(loadComposerDrafts).mockImplementation(async () => new Map(stored));
  vi.mocked(saveComposerDraft).mockImplementation(async (_owner, id, draft) => { stored.set(id, draft); });
  let finish!: (photo: Upload) => void;
  vi.mocked(imageUpload).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(<App/>));
  await click("助手");
  await act(async () => vi.dynamicImportSettled());
  await vi.waitFor(() => expect(composer()).toBeTruthy());
  await type("附件草稿");
  await click("添加照片或资料");
  const picker = node.querySelector<HTMLInputElement>('input[aria-label="选择图片"]')!;
  Object.defineProperty(picker, "files", {value: [new File(["data"], "note.png", {type: "image/png"})]});
  await act(async () => picker.dispatchEvent(new Event("change", {bubbles: true})));
  expect(button("返回底部导航")?.disabled).toBe(true);
  expect(node.textContent).toContain("正在处理附件");
  await act(async () => finish({name: "note.png", mime: "image/png", data: "AQ=="}));
  await click("返回底部导航");
  await click("搜索");
  await vi.waitFor(() => expect(node.querySelector(".mobile-agent-dock")).toBeNull());
  await act(async () => node.querySelector<HTMLButtonElement>(".mobile-navigation-footer .mobile-dock-ai")!.click());
  await act(async () => vi.dynamicImportSettled());
  await vi.waitFor(() => expect(composer()?.value).toBe("附件草稿"));
  expect(button("预览 note.png")).toBeTruthy();
});

it("sizes wrapped drafts on older WebViews and leaves native content sizing in control when available", async () => {
  const supports = vi.fn().mockReturnValue(false);
  vi.stubGlobal("CSS", { ...globalThis.CSS, supports });
  await renderAssistant();
  await click("追问");
  const input = composer()!;
  Object.defineProperty(input, "scrollHeight", { configurable: true, get: () => input.value.length > 10 ? 80 : 44 });
  await type("需要在窄屏里换行显示的草稿内容");
  expect(input.style.height).toBe("80px");
  await type("短草稿");
  expect(input.style.height).toBe("44px");
  supports.mockReturnValue(true);
  await type("支持自动行高");
  expect(input.style.height).toBe("");
});

it("preserves draft text and attachments across the two dock modes, ignores IME confirmation, and keeps composing after a send", async () => {
  vi.mocked(loadComposerDrafts).mockResolvedValue(new Map([["new", {
    text: "输入法", attachments: [{ name: "image.png", mime: "image/png", data: "AQ==" }],
    skillVersion: "", skillPaths: [], contextMode: "cloud-only",
  }]]));
  await renderAssistant();
  await click("追问");
  expect(composer()?.value).toBe("输入法");
  expect(button("预览 image.png")).toBeTruthy();
  await type("确认候选词");
  await act(async () => composer()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true, bubbles: true })));
  expect(personal.mock.calls.some(([r]) => r.op === "send")).toBe(false);
  await click("返回底部导航");
  expect(composer()).toBeNull();
  expect(document.activeElement).toBe(button("追问"));
  await click("追问");
  expect(composer()?.value).toBe("确认候选词");
  expect(button("预览 image.png")).toBeTruthy();
  await click("发送");
  expect(personal).toHaveBeenCalledWith(expect.objectContaining({ op: "send", message: expect.objectContaining({
    text: "确认候选词", attachments: [expect.objectContaining({ name: "image.png" })],
  }) }));
  expect(composer()?.value).toBe("");
  expect(node.querySelector(".mobile-split-dock")).toBeNull();
});

it("shrinks the AI action while reading, jumps to the latest message, and stops the original running attempt", async () => {
  running = true;
  await renderAssistant();
  const log = node.querySelector<HTMLElement>('[role="log"]')!;
  Object.defineProperties(log, { scrollHeight: { value: 1600 }, clientHeight: { value: 400 } });
  log.scrollTop = 500;
  await act(async () => log.dispatchEvent(new Event("scroll")));
  expect(button("追问")?.dataset.compact).toBe("true");
  await click("回到最新内容");
  expect(log.scrollTop).toBe(1600);
  expect(button("回到最新内容")).toBeUndefined();
  expect(button("追问")?.dataset.compact).toBeUndefined();
  await click("追问");
  await click("停止生成");
  expect(personal).toHaveBeenCalledWith(expect.objectContaining({ op: "stop", thread: "current", turn: "turn", attempt: "attempt" }));
});

it("reads an archived thread, then creates an editable new session without writing to the archive", async () => {
  await renderAssistant();
  await click("切换或管理会话");
  const archiveList = node.querySelector<HTMLButtonElement>(".mobile-session-archive")!;
  await act(async () => archiveList.click());
  const archived = node.querySelector<HTMLButtonElement>(".mobile-session-pick")!;
  await act(async () => archived.click());
  await act(async () => {
    await vi.waitFor(() => expect(window.history.state.hubCloudAgentThread).toBe("archived"));
  });
  expect(composer()).toBeNull();
  await click("新会话");
  expect(window.history.state.hubCloudAgentThread).toBe("new");
  expect(document.activeElement).toBe(composer());
  expect(personal.mock.calls.some(([r]) => r.op === "send" || r.op === "update")).toBe(false);
});

it("opens a new composer when the AI shortcut would otherwise restore an archived thread", async () => {
  localStorage.setItem("hub-cloud-last:" + profile.binding, JSON.stringify({ thread: "archived", view: "chat" }));
  await renderAssistant(true);
  expect(window.history.state.hubCloudAgentThread).toBe("new");
  expect(composer()).not.toBeNull();
  expect(document.activeElement).toBe(composer());
  expect(personal.mock.calls.some(([request]) => request.op === "update" || request.op === "send")).toBe(false);
});

it("returns an interrupted delivery to the real composer without resending it", async () => {
  vi.mocked(outbox).mockResolvedValueOnce({
    thread: "current", turn: "unsent", text: "取回这条原消息", attachments: [],
    selection: { model: profile.model, speed: "fast" }, delivery: { phase: "rejected" },
  });
  await renderAssistant();
  expect(composer()).toBeNull();
  await click("放回输入框");
  expect(composer()?.value).toBe("取回这条原消息");
  expect(document.activeElement).toBe(composer());
  expect(personal.mock.calls.some(([request]) => request.op === "send")).toBe(false);
});
