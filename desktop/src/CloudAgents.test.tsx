// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CloudAgents from "./CloudAgents";
import MobilePersonalAgents from "./MobilePersonalAgents";
import { probeMobileConnections } from "./MobileConnectionSheet";
import { imageUpload, outbox, setOutboxDelivery, type DraftTurn } from "./CloudAgentMedia";
import { runtimeCapabilities } from "./RuntimePlatform";
import { loadComposerDrafts, saveComposerDraft } from "./CloudAgentDrafts";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string, args?: { action: { op: string; request?: unknown } }) => invoke(cmd, useChatFixture && args?.action.op === "personal" ? { action: args.action.request } : args) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("./CloudAgentMedia", async importOriginal => {
  const actual = await importOriginal<typeof import("./CloudAgentMedia")>();
  return { ...actual, outbox: vi.fn(async () => undefined), setOutboxDelivery: vi.fn(async () => undefined), uploadSize: () => 0, imageUpload: vi.fn(), videoUploads: vi.fn() };
});
vi.mock("./RuntimePlatform", () => ({ runtimeCapabilities: { mobile: false } }));
vi.mock("./CloudAgentDrafts", () => ({ loadComposerDrafts: vi.fn(async () => new Map()), saveComposerDraft: vi.fn(async () => {}) }));

let node: HTMLDivElement, root: Root;
let entries: { id: string; title: string; archived: boolean; updated: number; preview: string; status: string; matches: boolean }[];
let running = false;
let useChatFixture = true;
const click = async (label: string) => {
  const element = [...node.querySelectorAll<HTMLElement>("button,summary")].find(el => el.getAttribute("aria-label") === label || el.textContent?.trim() === label);
  expect(element, label).toBeTruthy();
  await act(async () => element!.click());
};
const openMode = async () => {
  await act(async () => node.querySelector<HTMLButtonElement>(".bw-compose-mode")!.click());
};
const type = async (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const waitSearch = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 280)); }); };
const settleHistory = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); }); };
const chooseSessionAction = async (label: string) => {
  await click("切换或管理会话");
  const sheet = node.querySelector('[role="dialog"]')!;
  const button = [...sheet.querySelectorAll("button")].find(el => el.textContent?.trim() === label || el.getAttribute("aria-label") === label);
  expect(button, label).toBeTruthy();
  const sheetEntry = window.history.state?.hubCloudDialog;
  const closed = sheetEntry ? new Promise<void>(resolve => {
    window.addEventListener("popstate", () => resolve(), { once: true });
  }) : Promise.resolve();
  await act(async () => button!.click());
  await act(async () => { await closed; });
};
const historyBack = () => new Promise<void>(resolve => {
  window.addEventListener("popstate", () => resolve(), { once: true });
  window.history.back();
});
const androidBack = async () => {
  await act(async () => {
    if (window.dispatchEvent(new Event("hub:native-back", { cancelable: true }))) await historyBack();
  });
  await settleHistory();
};
const render = async () => { await act(async () => root.render(<CloudAgents onClose={vi.fn()}/>)); };
beforeEach(() => {
  useChatFixture = true;
  localStorage.clear();
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  node = document.createElement("div"); document.body.append(node); root = createRoot(node);
  runtimeCapabilities.mobile = false; running = false;
  vi.mocked(imageUpload).mockReset();
  vi.mocked(outbox).mockReset().mockResolvedValue(undefined);
  vi.mocked(setOutboxDelivery).mockReset().mockResolvedValue(undefined);
  vi.mocked(loadComposerDrafts).mockReset().mockResolvedValue(new Map());
  vi.mocked(saveComposerDraft).mockReset().mockResolvedValue();
  window.history.replaceState({ hubMobileRoute: "agents" }, "");
  entries = [
    { id: "one", title: "设计复核", updated: Date.now(), archived: false, preview: "已找到参考依据", status: "completed", matches: true },
    { id: "two", title: "已归档的记录", updated: Date.now() - 86400000, archived: true, preview: "以前的结果", status: "completed", matches: true },
  ];
  invoke.mockReset().mockImplementation(async (_cmd, { action }) => {
    if (action.op === "config") return { endpoint: "https://example.test", binding: "device" };
    if (action.op === "list") return { threads: entries.map(item => ({ ...item, matches: !action.query || item.title.includes(action.query) || (item.id === "one" && action.query === "正文独有词") })), threadManagement: true, account: { state: "ready", model: "model", plan: "plan" } };
    if (action.op === "materials") return { items: [], more: false };
    if (action.op === "recallMaterials") return { items: [], bundle: null, totalBytes: 0, elapsedMs: 5 };
    const summary = entries.find(item => item.id === action.thread)!;
    const thread = () => ({ ...summary, before: null, turns: [{ id: "turn", seq: 1, text: "原问题", answer: "原回答", attachments: [], status: running ? "running" : "completed" }] });
    if (action.op === "read") return { thread: thread(), account: { state: "ready" } };
    if (action.op === "update") {
      if (action.title !== undefined) summary.title = action.title;
      if (action.archived !== undefined) summary.archived = action.archived;
      return { thread: thread() };
    }
    throw new Error("Unexpected action " + action.op);
  });
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); window.history.replaceState(null, ""); });

it("opens personal settings without probing the gateway and sends only on explicit submit", async () => {
  useChatFixture = false;
  runtimeCapabilities.mobile = true;
  const profile = { binding: "personal-api-v1-deepseek", provider: "deepseek", model: "deepseek-v4-pro", speed: "fast", endpoint: "https://api.deepseek.com/chat/completions" };
  let saved = false;
  const requests: string[] = [];
  invoke.mockImplementation(async (_cmd, { action }) => {
    if (action.op === "recallMaterials") return { items: [], bundle: null, elapsedMs: 5 };
    expect(action.op).toBe("personal");
    const request = action.request;
    requests.push(request.op);
    if (request.op === "config") return saved ? profile : null;
    if (request.op === "profiles") return {};
    if (request.op === "models") {
      if (request.key === "invalid-test-key") throw new Error("API 密钥无效");
      expect(request.key).toBe("unit-test-key");
      expect(request.provider).toBe("deepseek");
      return [
        { id: "deepseek-flash", name: "DeepSeek V4.1 Flash", fast: true },
        { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", fast: true },
      ];
    }
    if (request.op === "connect") {
      expect(request).toEqual({ op: "connect", key: "unit-test-key", provider: "deepseek", model: profile.model, speed: "fast" });
      saved = true;
      return profile;
    }
    expect(request.binding).toBe(profile.binding);
    if (request.op === "list") return { threads: [], threadManagement: true, account: { state: "ready" } };
    if (request.op === "send") {
      expect(request.message.text).toBe("个人会话");
      expect(request.message.selection).toEqual({ model: profile.model, speed: "fast" });
      expect(request.recall).toEqual({ count: 0, elapsedMs: 5 });
      expect(request.message).not.toHaveProperty("recall");
      return { delivery: "accepted", id: request.turn };
    }
    return { thread: null };
  });
  await act(async () => root.render(<MobilePersonalAgents />));
  expect(node.textContent).toContain("欢迎使用手机助手");
  expect(node.querySelector(".retired-agent-drafts[open]")).toBeNull();
  expect(node.querySelector('input[type="password"]')).toBeNull();
  await type(node.querySelector("textarea")!, "第一行\n第二行");
  await click("配置模型 API");
  await androidBack();
  expect(node.textContent).toContain("欢迎使用手机助手");
  await click("配置模型 API");
  await type(node.querySelector('input[type="password"]')!, "discarded");
  await click("取消");
  await settleHistory();
  expect(requests).not.toContain("connect");
  await click("配置模型 API");
  expect(node.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("");
  expect(node.querySelector(".personal-model-picker")).toBeNull();
  expect(node.querySelector(".personal-model-speed")).toBeNull();
  await type(node.querySelector('input[type="password"]')!, "invalid-test-key");
  await click("验证密钥");
  expect(node.querySelector('[role="alert"]')?.textContent).toBe("API 密钥无效");
  expect(node.querySelector(".personal-model-picker")).toBeNull();
  await type(node.querySelector('input[type="password"]')!, "unit-test-key");
  await click("验证密钥");
  expect(node.querySelector('input[type="password"]')).toBeNull();
  expect(node.querySelector(".personal-model-picker summary")?.textContent).toContain("DeepSeek V4.1 Flash");
  await act(async () => { node.querySelector<HTMLDetailsElement>(".personal-model-picker")!.open = true; });
  const pro = [...node.querySelectorAll<HTMLButtonElement>(".personal-model-options button")].find(button => button.textContent?.includes("DeepSeek V4 Pro"))!;
  await act(async () => pro.click());
  await act(async () => node.querySelectorAll<HTMLInputElement>('.personal-model-speed input[type="radio"]')[1].click());
  expect(requests).not.toContain("connect");
  expect(requests).not.toContain("send");
  await click("保存配置");
  expect(node.querySelector('input[type="password"]')).toBeNull();
  expect(loadComposerDrafts).toHaveBeenCalledWith(profile.binding);
  expect(node.querySelector("textarea")?.value).toBe("第一行\n第二行");
  await type(node.querySelector("textarea")!, "个人会话");
  expect(requests).not.toContain("send");
  await click("发送");
  expect(requests.filter(op => op === "send")).toHaveLength(1);
});

it("restores an unsent mobile question after remount without sending it", async () => {
  runtimeCapabilities.mobile = true;
  const saved = new Map();
  vi.mocked(loadComposerDrafts).mockImplementation(async () => new Map(saved));
  vi.mocked(saveComposerDraft).mockImplementation(async (_binding, id, value) => { saved.set(id, value); });
  await render(); await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await type(node.querySelector("textarea")!, "前门线束待核对项有哪些？");
  await act(async () => root.unmount()); root = createRoot(node);
  await render();
  expect(node.querySelector("textarea")?.value).toBe("前门线束待核对项有哪些？");
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "send")).toBe(false);
});

it("stops each retry using the attempt displayed for the latest turn", async () => {
  useChatFixture = false;
  runtimeCapabilities.mobile = true;
  let status = "running", attempt = "first";
  const stops: string[] = [];
  invoke.mockImplementation(async (_cmd, { action: { request } }) => {
    if (request.op === "config") return {binding:"personal-api-v1-openai", provider:"openai", model:"gpt-test"};
    if (request.op === "list") return {threads:[{id:"one", title:"原会话", matches:true, updated:1}], threadManagement:true, account:{state:"ready"}};
    if (request.op === "read") return {thread:{id:"one",title:"原会话",before:null,turns:[{id:"turn",seq:1,text:"问题",answer:"",attachments:[],status,attempt}]}};
    if (request.op === "stop") { stops.push(request.attempt); status = "stopped"; return {}; }
    if (request.op === "retry") { expect(request.attempt).toBe("first"); attempt = "second"; status = "running"; return {}; }
    throw Error(request.op);
  });
  await act(async () => root.render(<CloudAgents />));
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await click("停止生成");
  await click("重试原轮");
  await click("停止生成");
  expect(stops).toEqual(["first", "second"]);
});

it("does not replace a saved new-chat draft with the initial empty composer", async () => {
  runtimeCapabilities.mobile = true;
  const draft = { text: "请解释报告中的变化", attachments: [], skillVersion: "", skillPaths: [] };
  vi.mocked(loadComposerDrafts).mockResolvedValue(new Map([["new", draft]]));
  await render();
  expect(node.querySelector("textarea")?.value).toBe(draft.text);
  expect(saveComposerDraft).toHaveBeenCalledWith("device", "new", expect.objectContaining({ text: draft.text }));
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "send")).toBe(false);
});

it("preserves unreadable local drafts and prevents editing over them", async () => {
  runtimeCapabilities.mobile = true;
  vi.mocked(loadComposerDrafts).mockRejectedValue(new Error("unreadable"));
  await render(); await chooseSessionAction("新会话");
  expect(node.textContent).toContain("原数据已保留");
  expect(node.querySelector("textarea")).toBeNull();
  expect(saveComposerDraft).not.toHaveBeenCalled();
});

it("opens the real conversation list with summaries, dates and archive counts", async () => {
  await render();
  expect(node.querySelector("textarea")).toBeNull();
  expect(node.textContent).toContain("已找到参考依据");
  expect(node.querySelectorAll("time")).toHaveLength(1);
  expect(node.textContent).toContain("当前 1");
  await click("已归档 1");
  expect(node.textContent).toContain("已归档的记录");
  expect(node.textContent).not.toContain("已找到参考依据");
});
it("searches real message matches and preserves query, scroll and chat drafts on return", async () => {
  await render();
  await type(node.querySelector('input[type="search"]')!, "正文独有词"); await waitSearch();
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "list" && args.action.query === "正文独有词")).toBe(true);
  expect(node.querySelector(".cloud-agents-thread")?.textContent).toContain("设计复核");
  const home = node.querySelector<HTMLDivElement>(".cloud-agents-home")!;
  home.scrollTop = 120; await act(async () => home.dispatchEvent(new Event("scroll", { bubbles: true })));
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  expect(node.textContent).toContain("原回答");
  await type(node.querySelector("textarea")!, "尚未发送的内容");
  await click("对话列表");
  expect(node.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe("正文独有词");
  expect(node.querySelector<HTMLDivElement>(".cloud-agents-home")?.scrollTop).toBe(120);
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  expect(node.querySelector("textarea")?.value).toBe("尚未发送的内容");
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "send")).toBe(false);
});

it("renames and archives on the server, and restores before allowing follow-up", async () => {
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await click("会话选项"); await click("重命名");
  await type(node.querySelector('.cloud-agents-rename input')!, "新的名称"); await click("保存名称");
  expect(entries[0].title).toBe("新的名称");
  await click("归档会话");
  expect(entries[0].archived).toBe(true);
  expect(node.querySelector(".cloud-agents-home")).not.toBeNull();
  await click("已归档 2");
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  expect(node.querySelector("textarea")?.disabled).toBe(true);
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-archived button")!.click());
  expect(node.querySelector("textarea")?.disabled).toBe(false);
  expect(entries[0].archived).toBe(false);
});

it("keeps original messages and the rename input when the server rejects an update", async () => {
  const handler = invoke.getMockImplementation()!;
  invoke.mockImplementation((cmd, args) => args.action.op === "update" ? Promise.reject(new Error("云端暂时不可用")) : handler(cmd, args));
  await render(); await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await click("会话选项"); await click("重命名"); await type(node.querySelector('.cloud-agents-rename input')!, "保留待重试名称"); await click("保存名称");
  expect(node.textContent).toContain("云端暂时不可用");
  expect(node.querySelector<HTMLInputElement>('.cloud-agents-rename input')?.value).toBe("保留待重试名称");
  expect(node.textContent).toContain("原回答"); expect(entries[0].title).toBe("设计复核");
});

it("returns to the list on Android back without leaving the Agents route", async () => {
  runtimeCapabilities.mobile = true;
  await render(); await chooseSessionAction("新会话");
  expect(window.history.state.hubCloudAgentChat).toBe(true);
  await act(historyBack);
  expect(node.querySelector(".cloud-agents-home")).not.toBeNull();
  expect(window.history.state.hubMobileRoute).toBe("agents");
});

it("keeps the mobile chat-close action separate from leaving the Agents page", async () => {
  runtimeCapabilities.mobile = true;
  const onClose = vi.fn();
  await act(async () => root.render(<CloudAgents onClose={onClose} />));
  const returnToList = androidBack;
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await type(node.querySelector("textarea")!, "保留这条尚未发送的草稿");
  await returnToList();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  expect(node.querySelector("textarea")?.value).toBe("保留这条尚未发送的草稿");
  await returnToList(); await click("关闭手机助手");
  expect(onClose).toHaveBeenCalledOnce();
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "send")).toBe(false);
});

it("disables archive while a real turn is still running", async () => {
  running = true;
  await render(); await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await click("会话选项");
  expect([...node.querySelectorAll("button")].find(el => el.textContent === "归档会话")?.disabled).toBe(true);
});

it("keeps a new draft separate from the selected historical conversation", async () => {
  await render(); await click("新对话"); await type(node.querySelector("textarea")!, "新会话草稿");
  await click("对话列表"); await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  expect(node.querySelector("textarea")?.value).toBe("");
  await click("对话列表"); await click("新对话");
  expect(node.querySelector("textarea")?.value).toBe("新会话草稿");
});

it("ignores an older search result that arrives after the new query", async () => {
  const handler = invoke.getMockImplementation()!;
  let resolveOld: (value: unknown) => void = () => {};
  invoke.mockImplementation((cmd, args) => args.action.op === "list" && args.action.query === "旧查询" ? new Promise(resolve => { resolveOld = resolve; }) : handler(cmd, args));
  await render(); await type(node.querySelector('input[type="search"]')!, "旧查询"); await waitSearch();
  await type(node.querySelector('input[type="search"]')!, "正文独有词"); await waitSearch();
  await act(async () => resolveOld({ threads: [], threadManagement: true, account: { state: "ready" } }));
  expect(node.querySelector(".cloud-agents-thread")?.textContent).toContain("设计复核");
});

it("keeps the photo visible and reconciles a lost upload receipt even before the thread reaches the list", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  let submitted: { thread: string; turn: string } | undefined;
  let delivered = false;
  invoke.mockImplementation((cmd, args) => {
    const { action } = args;
    if (action.op === "send") {
      submitted = action;
      return Promise.reject(new Error("无法连接 VPS"));
    }
    if (action.op === "read" && action.thread === submitted?.thread) {
      if (!delivered) return Promise.resolve({ thread: null });
      return Promise.resolve({ thread: {
        id: submitted?.thread, title: "附件对话", before: null,
        turns: [{ id: submitted?.turn, text: "", answer: "原图片已收到", status: "completed", attachments: [{ id: "photo", name: "截图.jpg" }] }],
      } });
    }
    return handler(cmd, args);
  });
  vi.mocked(imageUpload).mockResolvedValue({ name: "截图.jpg", mime: "image/jpeg", data: "/9j/" });

  await render();
  await chooseSessionAction("新会话");
  await click("添加照片或资料");
  const input = node.querySelector<HTMLInputElement>('input[aria-label="选择图片"]')!;
  Object.defineProperty(input, "files", { value: [new File(["fixture"], "截图.jpg", { type: "image/jpeg" })] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(node.querySelector(".cloud-agents-compose .cloud-agent-thumbnail")).not.toBeNull();
  await click("发送");
  expect(node.querySelector(".is-pending .cloud-agent-thumbnail")).not.toBeNull();
  expect(node.textContent).toContain("正在确认是否送达");
  expect(node.textContent).not.toContain("无法连接 VPS");

  delivered = true;
  await click("查询原结果");
  expect(node.textContent).toContain("原图片已收到");
  expect(node.querySelector(".is-pending")).toBeNull();
  expect(node.textContent).not.toContain("正在确认是否送达");
  expect(invoke.mock.calls.filter(([, args]) => args.action.op === "send")).toHaveLength(1);
  expect(outbox).toHaveBeenCalledWith("device", null, submitted?.turn);
});

it("keeps empty runs free of invented steps and shows the real waiting or failure status", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  const turns = [
    { status: "completed", answer: "简短回答", progress: { summary: [" "], updates: ["\n"] } },
    { status: "failed", error: "连接中断" },
    { status: "stopped" },
    { status: "queued" },
    { status: "stopping" },
    { status: "running" },
  ].map((turn, index) => ({ id: String(index), seq: index + 1, text: "问题", answer: "", attachments: [], ...turn }));
  invoke.mockImplementation((cmd, args) => args.action.op === "read" ? Promise.resolve({
    thread: { ...entries[0], before: null, turns },
  }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());

  const rows = [...node.querySelectorAll(".cloud-agents-turn")];
  expect(rows).toHaveLength(turns.length);
  expect(rows.filter(row => row.querySelector(".bw-answer-card"))).toHaveLength(6);
  expect(node.querySelector(".agent-operation-group, .agent-context-event, .agent-commentary, [aria-label='思考摘要']")).toBeNull();
  expect(node.textContent).not.toMatch(/(?:已处理|用时)\s*\d/);
  expect(rows[0].textContent).toContain("简短回答");
  expect(rows[1].querySelector(".bw-turn-failure")?.textContent).toContain("连接中断");
  expect(rows[2].querySelector(".bw-turn-failure")?.textContent).toContain("已停止");
  expect(rows[3].textContent).toContain("本机已接收，等待执行");
  expect(rows[4].textContent).toContain("等待停止确认");
  expect(rows[5].querySelector(".agent-live-status")?.textContent).toBe("正在思考");
});

it("keeps retired gateway snapshots out of the mobile session switcher", async () => {
  runtimeCapabilities.mobile = true;
  await render();
  await click("切换或管理会话");
  const sheet = node.querySelector('[role="dialog"]')!;
  expect(sheet.textContent).not.toMatch(/旧网关|会话材料|会话成果|全部会话与搜索/);
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "retiredSnapshots")).toBe(false);
  await androidBack();
  expect(node.querySelector('[role="dialog"]')).toBeNull();
});

it("searches answer text and manages another row without switching the current chat or losing its draft", async () => {
  runtimeCapabilities.mobile = true;
  entries.push({ ...entries[0], id: "three", title: "明日安排" });
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await type(node.querySelector("textarea")!, "草稿留在原会话");
  await click("切换或管理会话");
  const sheet = node.querySelector('[role="dialog"]')!;
  const search = sheet.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(sheet.querySelector("header h2")?.textContent).toBe("切换会话");
  expect(sheet.querySelector("footer")?.contains(search)).toBe(true);
  expect(sheet.querySelector("footer .mobile-session-new")?.textContent).toBe("新会话");
  expect(sheet.querySelector(".mobile-session-pick[aria-current] .mobile-session-title")?.textContent).toBe("设计复核");
  await act(async () => search.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
  await type(search, "zheng");
  await waitSearch();
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "list" && args.action.query === "zheng")).toBe(false);
  await type(search, "正文独有词");
  await act(async () => search.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await waitSearch();
  expect([...sheet.querySelectorAll(".mobile-session-title")].map(el => el.textContent)).toEqual(["设计复核"]);
  await type(search, "已归档的记录");
  await waitSearch();
  expect(sheet.querySelector("h3")?.textContent).toBe("已归档");
  expect(sheet.querySelector(".mobile-session-title")?.textContent).toBe("已归档的记录");
  await click("清除搜索");
  await waitSearch();
  await click("更多操作，明日安排");
  const swapped = sheet.querySelector(".mobile-session-row[data-action='menu']")!;
  expect(swapped.querySelector(".mobile-session-pick")).toBeNull();
  expect(swapped.querySelector('[aria-label="返回行内容"]')).not.toBeNull();
  await click("返回行内容");
  await click("更多操作，明日安排");
  await click("重命名");
  const field = () => sheet.querySelector<HTMLInputElement>('[aria-label="会话名称"]')!;
  expect(field().value).toBe("明日安排");
  await type(field(), "丢弃这个名称");
  await act(async () => {
    field().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape", isComposing: true }));
    const enter = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", isComposing: true });
    expect(field().dispatchEvent(enter)).toBe(false);
  });
  expect(field()?.value).toBe("丢弃这个名称");
  await androidBack();
  expect(sheet.querySelector('[aria-label="会话名称"]')).toBeNull();
  expect(entries[2].title).toBe("明日安排");
  await click("更多操作，明日安排");
  await click("重命名");
  await type(field(), "新日程");
  await click("保存");
  expect(entries[2].title).toBe("新日程");
  await click("更多操作，新日程");
  await click("归档会话");
  expect(entries[2].archived).toBe(true);
  expect([...sheet.querySelectorAll(".mobile-session-title")].map(el => el.textContent)).toEqual(["设计复核"]);
  expect(sheet.querySelector(".mobile-session-toast")?.textContent).toContain("新日程");
  await click("撤销");
  expect(entries[2].archived).toBe(false);
  await click("更多操作，新日程");
  await click("归档会话");
  await act(async () => sheet.querySelector<HTMLButtonElement>(".mobile-session-archive")!.click());
  expect(sheet.querySelector("header h2")?.textContent).toBe("已归档会话");
  await click("恢复会话，新日程");
  expect(entries[2].archived).toBe(false);
  await androidBack();
  expect(sheet.querySelector(".mobile-session-archive")).not.toBeNull();
  await androidBack();
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  expect(node.querySelector("textarea")?.value).toBe("草稿留在原会话");
  expect(window.history.state?.hubCloudAgentThread).toBe("one");
  expect(invoke.mock.calls.filter(([, args]) => args.action.op === "update").map(([, args]) => [args.action.thread, args.action.archived]))
    .toEqual([["three", undefined], ["three", true], ["three", false], ["three", true], ["three", false]]);
});

it("opens actual material receipts during a run and remembers a manual collapse", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  const material = {
    id: "receipt", title: "资料快照", source: "本机自动召回 · 1 份 · 0.1 KB",
    text: "【本机自动召回 · 1 份资料】\n\n### [资料1] 架构说明（Car）\n原文片段", sha256: "sha",
  };
  invoke.mockImplementation((cmd, args) => args.action.op === "read" ? Promise.resolve({
    thread: { ...entries[0], before: null, turns: [{
      id: "active", seq: 1, text: "架构", answer: "", status: "running", material, attachments: [],
    }] },
  }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  const process = node.querySelector<HTMLButtonElement>(".agent-activity-toggle")!;
  expect(process.getAttribute("aria-expanded")).toBe("true");
  const receipt = node.querySelector<HTMLDetailsElement>(".agent-context-event details")!;
  await act(async () => receipt.querySelector("summary")!.click());
  expect(receipt.open).toBe(true);
  expect(receipt.querySelector("summary")?.textContent).toContain("已载入上下文 · 本机自动召回 1 篇");
  await click("查看资料：架构说明");
  expect(node.querySelector('[role="dialog"] pre')?.textContent).toBe("原文片段");
  await click("关闭");
  await settleHistory();
  await act(async () => process.click());
  expect(process.getAttribute("aria-expanded")).toBe("false");
  expect(process.textContent).toContain("引用 1 篇");
  expect(node.querySelector(".agent-activity-events")).toBeNull();
});

it.each([
  { scenario: "reads earlier steps", distances: [340], manual: undefined, staysOpen: true },
  { scenario: "opens the process without scrolling before the answer arrives", distances: [], manual: "open", staysOpen: true },
  { scenario: "moves just outside the mobile follow range", distances: [48], manual: undefined, staysOpen: true },
  { scenario: "stays at the latest step", distances: [0], manual: undefined, staysOpen: false },
  { scenario: "returns to the latest step", distances: [340, 0], manual: undefined, staysOpen: false },
  { scenario: "explicitly reopens the process before returning", distances: [340, 0], manual: "open", staysOpen: true },
  { scenario: "explicitly closes the process before reading earlier messages", distances: [340], manual: "close", staysOpen: false },
])("respects the mobile reader who $scenario when an answer arrives", async ({ distances, manual, staysOpen }) => {
  runtimeCapabilities.mobile = true;
  let answer = "", status = "running";
  const handler = invoke.getMockImplementation()!;
  invoke.mockImplementation((cmd, args) => args.action.op === "read" ? Promise.resolve({ thread: {
    ...entries[0], before: null, turns: [{
      id: "active", seq: 1, text: "问题", answer, status, attachments: [],
      progress: { updates: Array.from({ length: 24 }, (_, i) => `步骤 ${i + 1}`) },
    }],
  } }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  const messages = node.querySelector<HTMLDivElement>(".cloud-agents-messages")!;
  Object.defineProperties(messages, { scrollHeight: { value: 1600 }, clientHeight: { value: 480 } });
  const header = messages.querySelector<HTMLButtonElement>(".agent-activity-toggle")!;
  expect(header.getAttribute("aria-expanded")).toBe("true");
  if (manual) {
    await act(async () => header.click());
    if (manual === "open") await act(async () => header.click());
  }
  for (const distance of distances) {
    messages.scrollTop = messages.scrollHeight - messages.clientHeight - distance;
    await act(async () => messages.dispatchEvent(new Event("scroll")));
  }
  const readingPosition = messages.scrollTop;
  answer = "答复";
  for (status of ["running", "completed"]) {
    await act(async () => window.dispatchEvent(new Event("online")));
    expect(messages.textContent).toContain(answer);
    expect(messages.querySelector(".bw-answer-markdown")?.textContent).toBe(answer);
    expect(messages.querySelector(".agent-activity")?.textContent).not.toContain(answer);
    expect(header.getAttribute("aria-expanded")).toBe(String(staysOpen));
    if (!distances.length || distances[distances.length - 1] > 0) expect(messages.scrollTop).toBe(readingPosition);
  }
});

it("reads personal API process snapshots separately from the answer across updates and attempts", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  const turn = {
    id: "turn", seq: 1, attempt: "first", text: "问题", answer: "", status: "running", attachments: [],
    progress: { entries: [{ kind: "thinking", text: "比较方案" }] },
  };
  invoke.mockImplementation((cmd, args) => args.action.op === "read" ? Promise.resolve({
    thread: { ...entries[0], before: null, turns: [structuredClone(turn)] },
  }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  const refresh = () => act(async () => { window.dispatchEvent(new Event("online")); });
  const process = () => node.querySelector<HTMLElement>(".agent-activity")!;
  expect(process().querySelector('[aria-label="思考摘要"]')?.textContent).toBe("比较方案");
  turn.progress.entries[0].text += "的差别";
  await refresh();
  expect([...process().querySelectorAll('[aria-label="思考摘要"]')].map(e => e.textContent)).toEqual(["比较方案的差别"]);
  await act(async () => process().querySelector("button")!.click());
  turn.status = "failed";
  await refresh();
  expect(process().querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
  turn.attempt = "second";
  turn.status = "running";
  turn.progress.entries = [{ kind: "summary", text: "重新核对" }, { kind: "update", text: "查到两项" }];
  await refresh();
  expect(process().querySelector('[aria-label="思考摘要"]')?.textContent).toBe("重新核对");
  expect(process().querySelector(".agent-commentary")?.textContent).toBe("查到两项");
  expect(node.textContent).not.toContain("比较方案");
  const messages = node.querySelector<HTMLDivElement>(".cloud-agents-messages")!;
  Object.defineProperties(messages, { scrollHeight: { value: 1600 }, clientHeight: { value: 480 } });
  messages.scrollTop = 1120;
  await act(async () => messages.dispatchEvent(new Event("scroll")));
  turn.answer = "最终答案";
  turn.status = "completed";
  await refresh();
  expect(process().textContent).not.toContain("重新核对");
  await act(async () => process().querySelector("button")!.click());
  expect(process().textContent).toContain("重新核对");
  expect(process().textContent).not.toContain("最终答案");
  expect(node.textContent).toContain("最终答案");
});

it("freezes the process heading at first answer and retains interrupted text separately from completed results", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  const startedAt = Date.now() - 5000;
  const summary = "核对这一轮的参考资料。".repeat(10);
  const turn = {
    id: "partial", seq: 1, text: "问题", answer: "", status: "running", error: "", attachments: [],
    progress: { startedAt, answerStartedAt: undefined as number | undefined, finishedAt: undefined as number | undefined,
      entries: [{ kind: "summary", text: summary }], requests: [{ status: 200, elapsedMs: 1200 }] },
  };
  invoke.mockImplementation((cmd, args) => args.action.op === "read" ? Promise.resolve({
    thread: { ...entries[0], before: null, turns: [structuredClone(turn)] },
  }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  const card = node.querySelector<HTMLElement>(".bw-answer-card")!;
  const header = card.querySelector<HTMLButtonElement>(".agent-activity-toggle")!;
  expect(header.textContent).toContain("已处理");
  expect(card.querySelector<HTMLDetailsElement>("details.agent-reasoning")?.open).toBe(false);
  turn.answer = "已经接收的一段回复";
  turn.progress.answerStartedAt = startedAt + 2000;
  const refresh = () => act(async () => { window.dispatchEvent(new Event("online")); });
  await refresh();
  expect(header.textContent).toBe("工作过程· 2 秒");
  expect(header.getAttribute("aria-expanded")).toBe("false");
  for (turn.status of ["failed", "stopped"]) {
    turn.error = turn.status === "failed" ? "模型回复未完整结束。" : "";
    turn.progress.finishedAt = startedAt + 4500;
    await refresh();
    expect(header.querySelector(".agent-run-time")?.textContent).toBe("· 4 秒");
    expect(card.querySelector(".bw-partial-label")?.textContent).toContain(turn.status === "failed" ? "未完整接收" : "已停止");
    const draft = card.querySelector<HTMLDetailsElement>(".bw-partial-preview")!;
    if (!draft.open) await act(async () => draft.querySelector("summary")!.click());
    expect(draft.querySelector(".bw-answer-markdown")?.textContent).toBe(turn.answer);
    expect(draft.querySelector('button[aria-label="复制草稿"]')).not.toBeNull();
    expect(card.textContent).toContain("重新请求会替换本轮的部分回复");
    expect(card.textContent?.split(turn.answer)).toHaveLength(2);
    expect(card.querySelector(".bw-answer-receipt-bar")).toBeNull();
    expect(card.textContent).toContain("重新请求本轮模型");
  }
  await act(async () => header.click());
  const longSummary = card.querySelector<HTMLDetailsElement>("details.agent-reasoning")!;
  expect(longSummary.open).toBe(false);
  await act(async () => longSummary.querySelector("summary")!.click());
  expect(longSummary.open).toBe(true);
  expect(longSummary.querySelector("p")?.textContent).toBe(summary);
  expect(card.querySelector(".bw-answer-receipt-bar")).toBeNull();
});

it("keeps a pre-answer failure beside its real context receipt, retry and transport details", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  invoke.mockImplementation((cmd, args) => args.action.op === "read" ? Promise.resolve({ thread: {
    ...entries[0], before: null, turns: [{
      id: "old", seq: 1, text: "问题", answer: "", status: "failed", error: "当前 API 项目额度不足（insufficient_quota）。", attachments: [],
      progress: { recall: { count: 0, elapsedMs: 12 }, requests: [{ status: 200, elapsedMs: 1200 }] },
    }],
  } }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  const receipt = node.querySelector<HTMLElement>(".bw-answer-card > .bw-turn-failure")!;
  expect(receipt.querySelector('[role="status"]')?.textContent).toBe("当前 API 项目额度不足。");
  expect(receipt.textContent).toContain("重试原轮");
  expect(receipt.textContent).not.toContain("HTTP");
  expect(receipt.querySelector(".bw-partial-preview")).toBeNull();
  await act(async () => node.querySelector<HTMLButtonElement>(".agent-activity-toggle")!.click());
  expect(node.querySelector(".agent-context-event")?.textContent).toContain("检索耗时 12 毫秒");
  await click("过程选项");
  await click("请求详情");
  expect(node.querySelector(".bw-request-details[open]")?.textContent).toContain("insufficient_quota");
  expect(node.querySelector(".bw-request-details[open]")?.textContent).toContain("HTTP 200");
  await click("过程选项");
  expect(node.textContent).not.toContain("HTTP");
  expect(invoke.mock.calls.filter(([, args]) => ["send", "retry"].includes(args.action.op))).toHaveLength(0);
});

it("keeps a provider's public progress in the shared timeline when the turn fails before its answer", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  invoke.mockImplementation((cmd, args) => args.action.op === "read" ? Promise.resolve({ thread: {
    ...entries[0], before: null, turns: [{
      id: "failed-after-progress", seq: 1, text: "问题", answer: "", status: "failed", attachments: [],
      progress: { entries: [{ kind: "update", text: "已找到原始资料" }] },
    }],
  } }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  const card = node.querySelector<HTMLElement>(".bw-answer-card")!;
  const toggle = card.querySelector<HTMLButtonElement>(".agent-activity-toggle")!;
  if (toggle.getAttribute("aria-expanded") !== "true") await act(async () => toggle.click());
  expect(card.querySelector(".agent-commentary")?.textContent).toContain("已找到原始资料");
  expect(card.querySelector(".bw-turn-failure")).not.toBeNull();
  expect(node.querySelector(".bw-partial-preview, .bw-answer-markdown")).toBeNull();
});

it("renders zero-hit search and public Markdown in the timeline, with transport receipts in separate details", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  invoke.mockImplementation((cmd, args) => args.action.op === "config"
    ? Promise.resolve({ endpoint: "https://api.openai.com/v1/responses", binding: "personal-api-v1-openai", provider: "openai" })
    : args.action.op === "read" ? Promise.resolve({ thread: {
    ...entries[0], before: null, turns: [{
      id: "research", seq: 1, text: "调研一下拿破仑", status: "completed", attachments: [],
      answer: "# 拿破仑简明调研\n\n| 时间 | 事件 |\n|---|---|\n| 1769 | 出生 |",
      progress: {
        startedAt: 500, finishedAt: 40500, recall: { count: 0, elapsedMs: 0 },
        requests: [{ status: 400, elapsedMs: 24, error: "当前项目不支持推理摘要", requestId: "req_123" }, { status: 200, elapsedMs: 1370 }],
        entries: [
          { kind: "summary", text: "准备核对资料" },
          { kind: "summary", text: "**Considering reliable sources**\n\n" + "对照隔年出版的两份史料，区分当时的表述与后人的转述。".repeat(3) + "\n\n- 一项依据" },
          { kind: "update", text: "已核对两项" },
          { kind: "summary", text: "**核对结论**\n\n末段" },
        ],
      },
    }],
  } }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  const card = node.querySelector<HTMLElement>(".bw-answer-card")!;
  const header = card.querySelector<HTMLButtonElement>(".agent-activity-toggle")!;
  expect(header.getAttribute("aria-expanded")).toBe("false");
  expect(header.textContent).toContain("本机检索 0 篇");
  expect(card.querySelector(".bw-answer-markdown")?.textContent).toContain("拿破仑简明调研");
  expect(card.querySelector(".agent-activity-events")).toBeNull();
  await act(async () => header.click());
  const timeline = card.querySelector<HTMLElement>(".agent-activity-events")!;
  expect(timeline.firstElementChild?.textContent).toContain("已载入上下文 · 本机检索 0 篇");
  expect(node.querySelector(".bw-turn-context-strip")).toBeNull();
  expect(timeline.textContent).not.toContain("HTTP");
  expect(header.textContent).toBe("工作过程· 40 秒");
  expect(card.querySelector(".agent-activity-options")).toBeNull();
  await click("过程选项");
  await click("请求详情");
  expect([...card.querySelectorAll(".agent-activity-options li")].map(item => item.textContent)).toEqual([
    "HTTP 400 · 收到响应头 · 24 毫秒 · 当前项目不支持推理摘要 · 请求编号 req_123", "HTTP 200 · 收到响应头 · 1.4 秒",
  ]);
  const group = timeline.querySelector<HTMLDetailsElement>(".agent-operation-group")!;
  expect(group.open).toBe(false);
  expect(group.querySelector("summary")?.textContent).toContain("准备核对资料另 1 条");
  await act(async () => group.querySelector("summary")!.click());
  expect(group.open).toBe(true);
  const longSummary = group.querySelector<HTMLDetailsElement>("details.agent-reasoning")!;
  expect(longSummary.open).toBe(false);
  await act(async () => longSummary.querySelector("summary")!.click());
  expect(longSummary.querySelector("strong")?.textContent).toBe("Considering reliable sources");
  expect(longSummary.querySelector("li")?.textContent).toBe("一项依据");
  const commentary = timeline.querySelector(".agent-commentary")!;
  expect(commentary.textContent).toBe("已核对两项");
  expect(longSummary.compareDocumentPosition(commentary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(timeline.querySelector('[aria-label="思考摘要"]')?.textContent).toContain("核对结论");
  expect(card.querySelector(".bw-answer-markdown h1")?.textContent).toBe("拿破仑简明调研");
  expect(card.querySelector(".bw-answer-markdown .cloud-markdown-table table")).toBeTruthy();
  expect(card.textContent).not.toContain("回放过程");
  expect(invoke.mock.calls.some(([, args]) => args?.action?.op === "send")).toBe(false);
});

it("keeps the process, attached image and answer actions inside the conversation on mobile", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  invoke.mockImplementation((cmd, args) => args.action.op === "read" ? Promise.resolve({ thread: {
    ...entries[0], before: null, turns: [{
      id: "turn", seq: 1, text: "原问题", answer: "从照片得出的回答", status: "completed",
      progress: { startedAt: 1000, finishedAt: 4000, summary: ["核对图片中的日期。"], updates: ["已读取用户选定的图片。"] },
      attachments: [{ id: "photo", name: "截图.jpg" }],
    }],
  } }) : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  // Only one model trigger exists in the mobile chat view (no duplicate in composer).
  expect(node.querySelectorAll('button[aria-label="选择模型"]')).toHaveLength(1);
  // Collapsible process expands in place without a modal dialog.
  const header = node.querySelector<HTMLButtonElement>(".agent-activity-toggle")!;
  expect(header.getAttribute("aria-expanded")).toBe("false");
  await act(async () => header.click());
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  expect(node.querySelector(".agent-commentary")?.textContent).toBe("已读取用户选定的图片。");
  expect(node.querySelector('[aria-label="思考摘要"]')?.textContent).toBe("核对图片中的日期。");
  expect(node.textContent).toContain("3 秒");
  await act(async () => header.click());
  expect(node.textContent).not.toContain("已读取用户选定的图片。");
  expect(node.querySelector(".cloud-agent-attachment")?.textContent).toContain("截图.jpg");
  expect(node.querySelector(".bw-answer-markdown")?.textContent).toContain("从照片得出的回答");
  expect(node.querySelector('button[aria-label="复制回答"]')).not.toBeNull();
  await click("切换或管理会话");
  expect(node.querySelector('[role="dialog"]')?.textContent).not.toMatch(/查看会话材料|查看会话成果/);
  await androidBack();
  expect(node.querySelector(".cloud-agents-compose")).not.toBeNull();
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "send")).toBe(false);
});


it("shows the material of an older pending turn without an empty message bubble", async () => {
  runtimeCapabilities.mobile = true;
  vi.mocked(outbox).mockResolvedValueOnce({
    thread: "one",
    turn: "legacy-pending",
    text: "",
    contextMode: "manual",
    attachments: [],
    material: { id: "legacy-material", title: "待发送资料", source: "本机资料库", text: "正文快照", sha256: "hash" },
  });
  await render();
  const pending = node.querySelector(".is-pending");
  expect(pending?.textContent).toContain("待发送资料");
  expect(pending?.querySelector(".bw-chat-bubble-user")).toBeNull();
  expect(node.querySelector("textarea")?.disabled).toBe(false);
});

it.each(["message", "receipt"])("keeps the original draft when scope changes during the %s write", async (write) => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  const material = { id: "m", title: "Original range", source: "old-lib", text: "fixture", sha256: "hash" };
  let finishWrite: (() => void) | undefined;
  const pause = () => new Promise<void>(resolve => { finishWrite = resolve; });
  if (write === "message") vi.mocked(outbox).mockImplementation(async (_, queued) => {
    if (queued) await pause();
    return undefined;
  });
  else vi.mocked(setOutboxDelivery).mockImplementation(async (_, __, delivery) => {
    if (delivery.phase === "checking") await pause();
  });
  invoke.mockImplementation(async (command, args) => {
    if (args.action.op === "recallMaterials") return { items: [material], bundle: material, totalBytes: 7, elapsedMs: 1 };
    if (args.action.op === "send") return { delivery: "unknown" };
    return handler(command, args);
  });
  await act(async () => root.render(<CloudAgents selectedLibraryIds={["old-lib"]}/>));
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await type(node.querySelector("textarea")!, " Original draft ");
  await click("发送");
  expect(finishWrite).toBeTypeOf("function");
  await act(async () => root.render(<CloudAgents selectedLibraryIds={["new-lib"]}/>));
  await act(async () => finishWrite!());
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "send")).toBe(false);
  expect(node.querySelector("textarea")?.value).toBe(" Original draft ");
  expect(node.textContent).toContain("资料库范围已变更");
  expect(outbox).toHaveBeenCalledWith("device", null, expect.any(String), "one", expect.objectContaining({ text: " Original draft " }));
});

it("keeps a rejected message recoverable after reopening the chat", async () => {
  runtimeCapabilities.mobile = true;
  let stored: DraftTurn | undefined;
  vi.mocked(outbox).mockImplementation(async (_, queued) => {
    if (queued === undefined) return stored;
    stored = queued ?? undefined;
    return undefined;
  });
  vi.mocked(setOutboxDelivery).mockImplementation(async (_, turn, delivery) => {
    if (stored?.turn === turn) stored = { ...stored, delivery };
  });
  const handler = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command, args) => args.action.op === "send"
    ? { delivery: "rejected", error: "明确拒收" } : handler(command, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await type(node.querySelector("textarea")!, "未被接收的原内容");
  await click("发送");
  await act(async () => root.unmount());
  root = createRoot(node);
  await render();
  expect(node.textContent).toContain("明确拒收");
  await click("放回输入框");
  expect(node.querySelector("textarea")?.value).toBe("未被接收的原内容");
  expect(stored).toBeUndefined();
  expect(invoke.mock.calls.filter(([, args]) => args.action.op === "send")).toHaveLength(1);
});

it("restores an interrupted first send to the new composer, without resending the saved scope", async () => {
  runtimeCapabilities.mobile = true;
  vi.mocked(outbox).mockResolvedValueOnce({
    thread: "not-created-on-server", turn: "prepared", text: "还没发出的首条消息", attachments: [],
    contextMode: "auto-rag", delivery: { phase: "prepared", composerThread: "new" },
  });
  await render();
  expect(node.textContent).toContain("尚未发送");
  expect(node.textContent).not.toContain("用原编号重试");
  expect(node.querySelector("textarea")?.disabled).toBe(true);
  await click("放回输入框");
  expect(node.querySelector("textarea")?.value).toBe("还没发出的首条消息");
  expect(node.querySelector("textarea")?.disabled).toBe(false);
  expect(window.history.state?.hubCloudAgentThread).toBe("new");
  expect(invoke.mock.calls.some(([, args]) => args.action.op === "send")).toBe(false);
});

it("returns from skills to the same material picker before going back to chat", async () => {
  runtimeCapabilities.mobile = true;
  const handler = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (cmd, args) => args.action.op === "skillVersions" ? [] : handler(cmd, args));
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await click("添加照片或资料");
  const picker = node.querySelector('[aria-label="添加本机资料、照片或技能"]')!;
  const owner = window.history.state.hubCloudDialog;
  await type(picker.querySelector<HTMLInputElement>('input[aria-label="搜索已下载资料"]')!, "本机资料筛选");
  await click("挂载 /技能");
  expect(picker.closest("[hidden]")).not.toBeNull();
  await androidBack();
  expect(picker.closest("[hidden]")).toBeNull();
  expect(picker.querySelector<HTMLInputElement>('input[aria-label="搜索已下载资料"]')?.value).toBe("本机资料筛选");
  await vi.waitFor(() => expect(window.history.state.hubCloudDialog).toBe(owner));
  await androidBack();
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  expect(window.history.state.hubCloudDialog).toBeUndefined();
  expect(node.querySelector(".cloud-agents-compose")).not.toBeNull();
});

it("returns to the list on the first attempt when another visit left stale chat history flags", async () => {
  runtimeCapabilities.mobile=true;
  window.history.replaceState({hubMobileRoute:"browse",hubCloudAgentChat:true},"");
  window.history.pushState({hubMobileRoute:"agents",hubCloudAgentChat:true},"");
  await render();
  await act(async()=>node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  expect(node.querySelector("textarea")).not.toBeNull();
  await androidBack();
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});
  expect(node.querySelector(".cloud-agents-home")).not.toBeNull();
  expect(node.querySelector("textarea")).toBeNull();
});

it("places mobile connection status in the assistant header and opens real settings", async () => {
  runtimeCapabilities.mobile = true;
  await render();
  const toolbar = node.querySelector(".bw-agent-toolbar")!;
  expect(toolbar.querySelector("h1")).toBeNull();
  expect(toolbar.querySelector('[aria-label="切换或管理会话"]')).not.toBeNull();
  expect(toolbar.querySelector('[aria-label="选择模型"]')?.textContent).toContain("model");
  expect(node.querySelector(".cloud-agents-connection-card")).toBeNull();
  await click("选择模型");
  expect(node.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("模型与连接");
  expect(node.querySelector(".agent-connection-details[open]")).toBeNull();
  expect(node.querySelector("input[type=password]")).not.toBeNull();
  expect(node.querySelector("input[type=url]")).toBeNull();
  await click("取消"); await settleHistory();
  expect(node.querySelector(".cloud-agents-home")).not.toBeNull();
});

it("keeps the model visible through independent API and OSS failures and restores the key editor from receipts", async () => {
  runtimeCapabilities.mobile = true;
  const original = invoke.getMockImplementation()!;
  let ossError = "上传失败";
  const model = "deepseek-flash";
  invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "get_quick_journal_settings") return { cloudEnabled: true, settings: { sync: true }, error: ossError };
    if (cmd === "list_quick_journal") return { items: [{ record: { id: "receipt", date: "2026-12-01", text: "回执测试" }, uploaded: !ossError, applied: false }] };
    if (cmd === "sync_quick_journal") { ossError = ""; return {}; }
    if (args.action.op === "config") return { binding: "personal", provider: "deepseek", model };
    if (args.action.op === "models") return [{ id: model, name: "DeepSeek V4.1 Flash", fast: true }];
    if (args.action.op === "read") return { thread: { ...entries[0], before: null, turns: [{ id: "failure", status: "failed", error: "API 密钥无效", selection: { model }, text: "", answer: "", attachments: [] }] } };
    return original(cmd, args);
  });
  await render();
  await act(async () => { await probeMobileConnections(true); });
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  const chip = node.querySelector('[aria-label="选择模型"]')!;
  expect(chip.textContent).toContain("DeepSeek V4.1 Flash");
  expect(chip.textContent).toContain("上轮 401 · OSS 同步失败");
  expect(chip.querySelector("i")?.dataset.state).toBe("error");
  await click("选择模型");
  await type(node.querySelector('input[type="password"]')!, "draft-test-value");
  await click("连接详情");
  await click("查看日志回执");
  expect(node.querySelector('[role="dialog"][aria-label="日志回执"]')?.textContent).toContain("本机待上传");
  await androidBack();
  expect(node.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("draft-test-value");
  await click("重新检查 API");
  expect(chip.querySelector("i")?.dataset.state).toBe("ready");
  expect(chip.textContent).toContain("OSS 同步失败");
  await click("重试 OSS 同步");
  expect(chip.textContent).toBe("DeepSeek V4.1 Flash");
  expect(node.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("draft-test-value");
});

it("supports auto-rag recall, aborts safely on recall failure, and reuses frozen bundle on retry", async () => {
  runtimeCapabilities.mobile = true;
  const previous = invoke.getMockImplementation()!;
  let failRecall = true;
  const bundle = {
    id: "bundle-rag-1",
    title: "自动关联 1 份资料：混合检索方案",
    source: "本机自动召回 · 1 份 · 0.1 KB",
    text: "【本机自动召回 · 1 份资料】\n\n### [资料1] 混合检索方案（Car）\nP99 延迟 14ms",
    sha256: "sha-rag-1",
  };
  invoke.mockImplementation(async (cmd, args) => {
    const { action } = args;
    if (action.op === "recallMaterials") {
      if (failRecall) throw new Error("索引正忙");
      return { items: [bundle], bundle, totalBytes: 80, elapsedMs: 11 };
    }
    if (action.op === "read") return { thread: null };
    if (action.op === "send") return { delivery: "unknown" };
    return previous(cmd, args);
  });
  await render();
  await chooseSessionAction("新会话");
  await type(node.querySelector("textarea")!, "延迟是多少？");
  await click("发送");
  expect(node.textContent).toContain("本机资料检索失败");
  expect(node.querySelector("textarea")?.value).toBe("延迟是多少？");
  expect(invoke.mock.calls.some(([, a]) => a.action.op === "send")).toBe(false);

  failRecall = false;
  await click("发送");
  const sends1 = invoke.mock.calls.filter(([, a]) => a.action.op === "send").map(([, a]) => a.action);
  expect(sends1).toHaveLength(1);
  expect(sends1[0].message.material).toEqual(bundle);
  expect(node.querySelector(".is-pending .bw-pending-context summary")?.textContent).toBe("本机已准备 · 引用 1 篇");

  // Retry must reuse frozen bundle without re-running recallMaterials.
  const recallCountBeforeRetry = invoke.mock.calls.filter(([, a]) => a.action.op === "recallMaterials").length;
  await click("用原编号重试");
  expect(invoke.mock.calls.filter(([, a]) => a.action.op === "recallMaterials")).toHaveLength(recallCountBeforeRetry);
  const sends2 = invoke.mock.calls.filter(([, a]) => a.action.op === "send").map(([, a]) => a.action);
  expect(sends2).toHaveLength(2);
  expect(sends2[1]).toEqual(sends2[0]);
});

it("supports manual multi-material selection with hash verification, cloud-only mode, and rejected draft recovery", async () => {
  runtimeCapabilities.mobile = true;
  const previous = invoke.getMockImplementation()!;
  const docA = { id: "id-a", title: "方案A", source: "Car", text: "内容A", sha256: "sha-a" };
  const docB = { id: "id-b", title: "方案B", source: "Car", text: "内容B", sha256: "sha-b" };
  const packed = {
    id: "bundle-ab",
    title: "已选 2 份资料：方案A、方案B",
    source: "手动指定 · 2 份 · 0.1 KB",
    text: "【手动指定 · 2 份资料】\n\n### [资料1] 方案A（Car）\n内容A\n\n---\n\n### [资料2] 方案B（Car）\n内容B",
    sha256: "sha-ab",
  };
  let rejectNextSend = true;
  invoke.mockImplementation(async (cmd, args) => {
    const { action } = args;
    if (action.op === "materials") {
      return {
        items: [
          { key: { kind: "document", id: "a", libraryId: "car" }, title: "方案A", source: "Car", chars: 3, bytes: 9, preview: "内容A" },
          { key: { kind: "document", id: "b", libraryId: "car" }, title: "方案B", source: "Car", chars: 3, bytes: 9, preview: "内容B" },
        ],
        more: false,
      };
    }
    if (action.op === "material") return action.selection.id === "a" ? docA : docB;
    if (action.op === "prepareMaterials") return { bundle: packed, items: [docA, docB], totalBytes: 120 };
    if (action.op === "read") return { thread: null };
    if (action.op === "send") {
      if (rejectNextSend) { rejectNextSend = false; return { delivery: "rejected", error: "服务端暂时拒绝" }; }
      return { delivery: "accepted", id: action.turn };
    }
    return previous(cmd, args);
  });
  await render();
  await chooseSessionAction("新会话");
  await openMode();
  await click("手动指定");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 260)); });
  const checkboxes = [...node.querySelectorAll<HTMLInputElement>('.bw-multi-material-row input[type="checkbox"]')];
  expect(checkboxes).toHaveLength(2);
  await act(async () => checkboxes[0].click());
  await act(async () => checkboxes[1].click());
  expect(node.textContent).toContain("完成 (2)");
  await click("完成 (2)");
  // Material-only send with empty text and no photo must be disabled (matches server.py).
  expect(node.querySelector<HTMLButtonElement>('button[aria-label="发送"]')?.disabled).toBe(true);
  await type(node.querySelector("textarea")!, "对比这两篇");
  await click("发送");
  const prepareCall = invoke.mock.calls.find(([, a]) => a.action.op === "prepareMaterials")![1].action;
  expect(prepareCall.expectedSha256).toEqual(["sha-a", "sha-b"]);
  const sentManual = invoke.mock.calls.find(([, a]) => a.action.op === "send")![1].action;
  expect(sentManual.message.material).toEqual(packed);
  expect(sentManual.message.sourceMaterials).toBeUndefined();

  // Rejected multi-material turn restores individual editable materials with keys.
  await type(node.querySelector("textarea")!, "正在写的新草稿");
  await click("放回输入框");
  expect(node.querySelector("textarea")?.value).toBe("正在写的新草稿");
  expect(node.querySelector(".is-pending")).not.toBeNull();
  await type(node.querySelector("textarea")!, "");
  await click("放回输入框");
  expect(node.querySelector("textarea")?.value).toBe("对比这两篇");
  expect(node.querySelectorAll(".bw-draft-chip")).toHaveLength(2);

  // Switching to cloud-only sends without calling recallMaterials and without attaching material.
  const recallBeforeCloudOnly = invoke.mock.calls.filter(([, a]) => a.action.op === "recallMaterials").length;
  await openMode();
  await click("仅问模型");
  await click("发送");
  expect(invoke.mock.calls.filter(([, a]) => a.action.op === "recallMaterials")).toHaveLength(recallBeforeCloudOnly);
  const cloudOnlySend = invoke.mock.calls.filter(([, a]) => a.action.op === "send")[1][1].action;
  expect(cloudOnlySend.message.material).toBeUndefined();
});

it("returns from session search to the open conversation and shows the turn's own model", async () => {
  runtimeCapabilities.mobile = true;
  const previous = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (cmd, args) => {
    if (args.action.op === "read") {
      return {
        thread: {
          ...entries[0], before: null,
          turns: [{ id: "t1", seq: 1, text: "旧问题", answer: "旧回答", status: "completed", attachments: [], selection: { model: "gpt-old-sol", effort: "low" } }],
        },
        account: { state: "ready" },
      };
    }
    return previous(cmd, args);
  });
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await click("过程选项");
  await click("请求详情");
  expect(node.querySelector(".bw-request-details[open]")?.textContent).toContain("GPT-old Sol");

  await click("切换或管理会话");
  const sheet = node.querySelector('[role="dialog"]')!;
  await type(sheet.querySelector('input[aria-label="搜索会话"]')!, "不存在的会话");
  await waitSearch();
  expect(sheet.textContent).toContain("没有符合条件的会话");
  await androidBack();
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  expect(node.querySelector("textarea")).not.toBeNull();
  await androidBack();
  expect(node.querySelector(".cloud-agents-home")).not.toBeNull();
});

it("prevents late material picker toggle and in-flight outbox write from polluting another session", async () => {
  runtimeCapabilities.mobile = true;
  const previous = invoke.getMockImplementation()!;
  let releaseMaterial!: (value: unknown) => void;
  invoke.mockImplementation(async (cmd, args) => {
    const { action } = args;
    if (action.op === "materials") {
      return { items: [{ key: { kind: "document", id: "slow", libraryId: "car" }, title: "慢资料", source: "Car", chars: 4, bytes: 12, preview: "慢内容" }], more: false };
    }
    if (action.op === "material") return new Promise(resolve => { releaseMaterial = resolve; });
    return previous(cmd, args);
  });
  await render();
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await openMode();
  await click("手动指定");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 260)); });
  await act(async () => node.querySelector<HTMLInputElement>('.bw-multi-material-row input[type="checkbox"]')!.click());
  // Close picker and switch to a fresh thread before the slow material response arrives.
  await click("完成 (0)");
  await chooseSessionAction("新会话");
  await act(async () => releaseMaterial({ id: "slow-id", title: "慢资料", source: "Car", text: "慢内容", sha256: "sha-slow" }));
  expect(node.querySelectorAll(".bw-draft-chip")).toHaveLength(0);
});

it("respects selectedLibraryIds in auto-rag, blocks zero-library recall without falling back, and opens scope selector", async () => {
  runtimeCapabilities.mobile = true;
  const previous = invoke.getMockImplementation()!;
  const recallCalls: Record<string, unknown>[] = [];
  invoke.mockImplementation(async (cmd, args) => {
    const { action } = args;
    if (action.op === "recallMaterials") {
      recallCalls.push(action);
      return { bundle: null, items: [], totalBytes: 0, elapsedMs: 5 };
    }
    return previous(cmd, args);
  });
  const openScope = vi.fn();
  // 1) Explicit empty library scope ([]) must block recall rather than searching all libraries.
  await act(async () => root.render(
    <CloudAgents selectedLibraryIds={[]} scopeLabel="未选资料库 (0/2)" onOpenScope={openScope} />,
  ));
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  expect(node.querySelector(".bw-compose-mode")?.textContent).toContain("限定范围");
  await openMode();
  await click("检索范围未选资料库 (0/2)");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
  expect(openScope).toHaveBeenCalledOnce();
  await type(node.querySelector("textarea")!, "请查一下架构笔记");
  await click("发送");
  expect(recallCalls).toHaveLength(0);
  const sent = invoke.mock.calls.find(([,args]) => args.action.op === "send");
  expect(sent?.[1].action.message).toMatchObject({text:"请查一下架构笔记"});
  expect(sent?.[1].action.message.material).toBeUndefined();
  await act(async () => root.unmount());
  root = createRoot(node);

  // 2) Subset scope passes spaceIds to recallMaterials.
  await act(async () => root.render(
    <CloudAgents selectedLibraryIds={["craft-1"]} scopeLabel="Craft" onOpenScope={openScope} />,
  ));
  if (!node.querySelector("textarea")) await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await type(node.querySelector("textarea")!, "再次检索");
  await click("发送");
  expect(recallCalls).toHaveLength(1);
  expect(recallCalls[0].spaceIds).toEqual(["craft-1"]);
});

it("aborts auto-rag send if library scope changes mid-recall and avoids duplicate history entry on return from tasks", async () => {
  runtimeCapabilities.mobile = true;
  const previous = invoke.getMockImplementation()!;
  let releaseRecall!: (value: unknown) => void;
  invoke.mockImplementation(async (cmd, args) => {
    const { action } = args;
    if (action.op === "recallMaterials") {
      return new Promise(resolve => { releaseRecall = resolve; });
    }
    return previous(cmd, args);
  });
  await act(async () => root.render(<CloudAgents selectedLibraryIds={null} scopeLabel="全部资料库" />));
  await act(async () => node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
  await type(node.querySelector("textarea")!, "范围变更边界测试");
  await act(async () => {
    [...node.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === "发送")!.click();
  });
  await act(async () => { await Promise.resolve(); });
  // Narrow scope while recallMaterials is still in flight.
  await act(async () => root.render(<CloudAgents selectedLibraryIds={["craft-1"]} scopeLabel="Craft" />));
  await act(async () => releaseRecall({
    items: [{ id: "old", title: "旧库笔记", source: "Other", text: "旧内容", sha256: "h" }],
    bundle: { id: "old", title: "旧库笔记", source: "本机自动召回 · 1 份 · 0.1 KB", text: "旧内容", sha256: "h" },
    totalBytes: 12,
    elapsedMs: 4,
  }));
  expect(invoke.mock.calls.some(([, a]) => a.action.op === "send")).toBe(false);
  expect(node.textContent).toContain("资料库范围已变更");
  expect(node.querySelector("textarea")?.value).toBe("范围变更边界测试");

  // Returning to an already-owned chat history entry must NOT push a duplicate chat entry.
  const owner = window.history.state?.hubCloudAgentOwner;
  expect(typeof owner).toBe("string");
  const pushSpy = vi.spyOn(window.history, "pushState");
  try {
    await act(async () => root.render(<CloudAgents key="remount-return" selectedLibraryIds={["craft-1"]} scopeLabel="Craft" />));
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(pushSpy).not.toHaveBeenCalled();
    expect(node.querySelector("textarea")).not.toBeNull();
  } finally {
    pushSpy.mockRestore();
    window.history.replaceState({}, "");
  }
});

it("clears already visible cloud content when device access is rejected",async()=>{
 await render();await act(async()=>node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());expect(node.textContent).toContain("原回答");
 const handler=invoke.getMockImplementation()!;invoke.mockImplementation(async(cmd,args)=>args.action.op==="read"?{thread:null,accessDenied:true,error:"设备密钥已被撤销"}:handler(cmd,args));
 await act(async()=>window.dispatchEvent(new Event("online")));
 expect(node.textContent).not.toContain("原回答");expect(node.querySelector(".cloud-agents-home")).not.toBeNull();
});
it("renders cloud answer tables with actual header and value cells",async()=>{
 const handler=invoke.getMockImplementation()!;
 invoke.mockImplementation(async(cmd,args)=>args.action.op==="read"?{thread:{...entries[0],before:null,turns:[{id:"turn",seq:1,text:"数量和变化",answer:"| 变化 | 数量 |\n|---|---:|\n| 新增 | 7 |\n| 删除 | 0 |",attachments:[],status:"completed"}]},account:{state:"ready"}}:handler(cmd,args));
 await render();await act(async()=>node.querySelector<HTMLButtonElement>(".cloud-agents-thread")!.click());
 const region=node.querySelector<HTMLElement>('[role="region"][aria-label="表格，可横向滚动"]');
 expect(region?.tabIndex).toBe(0);expect(region?.querySelectorAll('thead th')).toHaveLength(2);
 expect([...region!.querySelectorAll('tbody td')].map(cell=>cell.textContent)).toEqual(["新增","7","删除","0"]);
});
