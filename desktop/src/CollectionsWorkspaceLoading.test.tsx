// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CollectionsWorkspace } from "./CollectionsWorkspace";
import { CollectionViewsProvider, useCollectionViews, type CollectionViewsContextValue } from "./CollectionViews";
import { clearOperationStatus } from "./useOperationStatus";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("./AgentInvestigation", () => ({ ReadingInvestigation: () => <button type="button">询问助手</button> }));

const item = { key: "x:loading-test", collectedAt: 1791763200000, read: false, status: "unread", lifecycle: "active", tags: [], post: { id: "loading-test", text: "读取完成的本地正文", authorName: "本地作者", authorHandle: "fixture", publishedAt: "2026-10-12", url: "https://x.com/fixture/status/loading-test", links: [], media: [], quotedText: "", source: "bookmarks" } };
const page = { items: [item], total: 814, unread: 814, matched: 814, connected: true, running: false, canResume: false, status: "", sources: [{ id: "bookmarks", count: 753, connected: true, canResume: false, status: "" }, { id: "likes", count: 19, connected: true, canResume: false, status: "" }, { id: "telegram", count: 2, connected: true, canResume: false, status: "" }, { id: "dida", count: 40, connected: true, canResume: false, status: "" }] };
const storage = { config: { mode: "database", vaultPath: "", downloadMedia: true, autoSyncMinutes: 30 }, running: false, status: "" };
function pending<T = unknown>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }

let container: HTMLDivElement, root: Root, model: CollectionViewsContextValue;
function Probe() { model = useCollectionViews(); return null; }
function Route() { const [reading, setReading] = useState(true); return <><Probe /><button onClick={() => setReading(!reading)}>{reading ? "离开阅读" : "回到阅读"}</button>{reading && <CollectionsWorkspace />}</>; }
async function mount() { await act(async () => root.render(<CollectionViewsProvider><Route /></CollectionViewsProvider>)); await act(async () => vi.advanceTimersByTimeAsync(160)); }
async function click(label: string) { const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(value => value.textContent === label || value.getAttribute("aria-label") === label); expect(button).toBeTruthy(); await act(async () => button!.click()); }
const row = () => container.querySelector<HTMLElement>(".collection-row");

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); clearOperationStatus();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  invoke.mockReset(); invoke.mockImplementation(async command => command === "list_collection_items" ? page : command === "get_collection_storage" ? storage : []);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); invoke.mockReset(); });

it("requests an uncached entry before auxiliary reads and coalesces typed filters", async () => {
  await act(async () => root.render(<CollectionViewsProvider><Route /></CollectionViewsProvider>));
  const commands = invoke.mock.calls.map(([command]) => command);
  expect(commands).toContain("list_collection_items");
  expect(commands.indexOf("get_collection_storage")).toBeGreaterThan(commands.indexOf("list_collection_items"));
  invoke.mockClear();
  await act(async () => model.updateView({ query: "中" }));
  await act(async () => model.updateView({ query: "中文" }));
  expect(invoke).not.toHaveBeenCalledWith("list_collection_items", expect.anything());
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(invoke.mock.calls.filter(([name]) => name === "list_collection_items")).toHaveLength(1);
  expect(invoke).toHaveBeenCalledWith("list_collection_items", expect.objectContaining({ query: "中文" }));
});

it("shows local rows and source counts before slow storage, library and copy status finish", async () => {
  const status = pending();
  invoke.mockImplementation(command => command === "list_collection_items" ? Promise.resolve(page) : status.promise);
  await mount();
  expect(row()?.textContent).toContain(item.post.text);
  expect(container.querySelector(".collections-empty")).toBeNull();
  expect(container.querySelector(".collection-chip-bookmarks strong")?.textContent).toBe("753");
  expect(container.querySelector(".task-source-chip strong")?.textContent).toBe("814");
  // A new filter still starts its own page read while auxiliary status is slow.
  await act(async () => model.updateView({ source: "telegram" }));
  await act(async () => vi.advanceTimersByTimeAsync(160));
  expect(invoke).toHaveBeenCalledWith("list_collection_items", expect.objectContaining({ source: "telegram" }));
  expect(invoke.mock.calls.filter(([command]) => command === "get_collection_storage")).toHaveLength(1);
  await act(async () => status.resolve([]));
});

it("reuses the visible article on return and reloads it after its revision changes", async () => {
  let revision = "one";
  const bodyRead = vi.fn(() => ({ ...item.post, text: "完整正文 " + revision }));
  invoke.mockImplementation(async command => {
    if (command === "list_collection_items") return { ...page, items: [{ ...item, summaryRevision: revision }] };
    if (command === "reading_collection_post") return bodyRead();
    return command === "get_collection_storage" ? storage : [];
  });
  await mount();
  expect(container.querySelector(".collection-posts")?.textContent).toContain("完整正文 one");
  await click("离开阅读"); await click("回到阅读");
  expect(container.querySelector(".collection-posts")?.textContent).toContain("完整正文 one");
  expect(bodyRead).toHaveBeenCalledTimes(1);
  revision = "two";
  await act(async () => vi.advanceTimersByTimeAsync(165));
  expect(container.querySelector(".collection-posts")?.textContent).toContain("完整正文 two");
  expect(bodyRead).toHaveBeenCalledTimes(2);
});

it("loads a visible article when a retained list predates the body cache", async () => {
  const bodyRead = vi.fn(async () => ({ ...item.post, text: "restored article body" }));
  invoke.mockImplementation(async command => {
    if (command === "list_collection_items") return { ...page, items: [{ ...item, summaryRevision: "one" }] };
    if (command === "reading_collection_post") return bodyRead();
    return command === "get_collection_storage" ? storage : [];
  });
  await mount(); await click("离开阅读");
  delete model.pageSnapshot.current!.bodyReads;
  await click("回到阅读");
  expect(container.querySelector(".collection-posts")?.textContent).toContain("restored article body");
  expect(bodyRead).toHaveBeenCalledTimes(2);
});

it("joins an in-flight article read across tab switches and retains its result while closed", async () => {
  const request = pending();
  const bodyRead = vi.fn(() => request.promise);
  invoke.mockImplementation(async command => {
    if (command === "list_collection_items") return { ...page, items: [{ ...item, summaryRevision: "one" }] };
    if (command === "reading_collection_post") return bodyRead();
    return command === "get_collection_storage" ? storage : [];
  });
  await mount();
  await click("离开阅读"); await click("回到阅读");
  expect(bodyRead).toHaveBeenCalledTimes(1);
  await click("离开阅读");
  await act(async () => request.resolve({ ...item.post, text: "离开期间返回的正文" }));
  await click("回到阅读");
  expect(container.querySelector(".collection-posts")?.textContent).toContain("离开期间返回的正文");
  expect(bodyRead).toHaveBeenCalledTimes(1);
});

it("ignores a pre-invalidation article result even when the replacement uses the same summary revision", async () => {
  const old = pending(), fresh = pending();
  const bodyRead = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
  invoke.mockImplementation(async command => {
    if (command === "list_collection_items") return { ...page, items: [{ ...item, summaryRevision: "one" }] };
    if (command === "reading_collection_post") return bodyRead();
    return command === "get_collection_storage" ? storage : [];
  });
  await mount(); await click("离开阅读");
  await act(async () => window.dispatchEvent(new Event("hub:reading-data-changed")));
  await click("回到阅读");
  expect(bodyRead).toHaveBeenCalledTimes(2);
  await act(async () => fresh.resolve({ ...item.post, text: "恢复后的正文" }));
  await act(async () => old.resolve({ ...item.post, text: "恢复前的正文" }));
  await click("离开阅读"); await click("回到阅读");
  expect(container.querySelector(".collection-posts")?.textContent).toContain("恢复后的正文");
  expect(container.querySelector(".collection-posts")?.textContent).not.toContain("恢复前的正文");
  expect(bodyRead).toHaveBeenCalledTimes(2);
});

it("restores the same reading page and scroll position immediately, then accepts the fresh local read", async () => {
  await mount();
  const database = container.querySelector<HTMLElement>(".collection-database")!;
  database.scrollTop = 280; await act(async () => database.dispatchEvent(new Event("scroll", { bubbles: true })));
  await click("离开阅读");
  const fresh = pending();
  invoke.mockImplementation(command => command === "list_collection_items" ? fresh.promise : Promise.resolve(command === "get_collection_storage" ? storage : []));
  await click("回到阅读");
  expect(row()?.textContent).toContain(item.post.text);
  expect(container.querySelector(".collection-chip-bookmarks strong")?.textContent).toBe("753");
  expect(container.querySelector<HTMLElement>(".collection-database")?.scrollTop).toBe(280);
  expect(container.querySelector(".collections-empty")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(160));
  await act(async () => fresh.resolve({ ...page, items: [{ ...item, post: { ...item.post, text: "后台校验后的最新正文" } }] }));
  expect(row()?.textContent).toContain("后台校验后的最新正文");
});

it.each([
  ["source", () => model.updateView({ source: "telegram" })],
  ["query", () => model.updateView({ query: "新的搜索" })],
  ["tags", () => model.updateView({ tags: ["新的标签"] })],
  ["status", () => model.updateView({ status: "read" })],
  ["media", () => model.updateView({ media: "photo" })],
  ["destination", () => model.updateView({ destinationId: "another-library" })],
  ["date", () => model.updateView({ dateFilter: "7" })],
  ["board inclusion", () => model.selectLayout("board")],
  ["sorting", () => model.updateView({ sorts: [{ id: "sort-author", field: "author", ascending: true }] })],
  ["paging", () => model.updateSession({ offset: 60 })],
] as const)("does not reuse retained rows after changing %s while reading is unmounted", async (_name, change) => {
  await mount(); await click("离开阅读");
  invoke.mockImplementation(command => command === "list_collection_items" ? pending().promise : Promise.resolve(command === "get_collection_storage" ? storage : []));
  await act(async () => change()); await click("回到阅读");
  expect(row()).toBeNull();
  expect(container.querySelector(".collections-empty")?.textContent).toContain("正在读取本地阅读内容");
});

it.each(["read", "archive", "delete", "refresh"])("does not resurrect old retained rows after a successful %s while an old poll is in flight", async action => {
  await mount();
  const oldPoll = pending(), newest = pending(); let reads = 0;
  invoke.mockImplementation(command => {
    if (command === "list_collection_items") return ++reads === 1 ? oldPoll.promise : newest.promise;
    return Promise.resolve(command === "get_collection_storage" ? storage : command === "set_collection_lifecycle" || command === "refresh_collection_content" ? "已保存" : []);
  });
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  if (action === "read") await click(`标为已读：${item.post.text}`);
  else {
    await act(async () => row()!.click());
    if (action === "refresh") await click("更新内容");
    else {
      await click("阅读状态"); await click(action === "archive" ? "归档" : "删除");
      if (action === "delete") await click("删除页面和附件");
    }
  }
  expect(invoke.mock.calls.some(([command]) => command === (action === "read" ? "set_collection_read" : action === "refresh" ? "refresh_collection_content" : "set_collection_lifecycle"))).toBe(true);
  await act(async () => oldPoll.resolve(page));
  await click("离开阅读"); await click("回到阅读");
  expect(row()).toBeNull();
  expect(container.querySelector(".collections-empty")).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(160));
  await act(async () => newest.resolve({ ...page, items: [], total: 0, matched: 0 }));
  expect(row()).toBeNull();
});

it("releases the retained page when its navigation provider is replaced", async () => {
  await mount();
  invoke.mockImplementation(command => command === "list_collection_items" ? pending().promise : Promise.resolve(command === "get_collection_storage" ? storage : []));
  await act(async () => root.render(<CollectionViewsProvider key="new-session"><Route /></CollectionViewsProvider>));
  expect(row()).toBeNull();
  expect(container.querySelector(".collections-empty")).toBeTruthy();
});

it("refreshes the current query when an earlier query's pending lifecycle write finishes", async () => {
  await mount(); const saved = pending();
  const telegram = { ...item, key: "telegram:current", post: { ...item.post, source: "telegram", text: "当前 Telegram 阅读内容" } };
  invoke.mockImplementation((command, args) => command === "set_collection_lifecycle" ? saved.promise : Promise.resolve(command === "list_collection_items" ? { ...page, items: args.source === "telegram" ? [telegram] : [item] } : command === "get_collection_storage" ? storage : []));
  await act(async () => row()!.click()); await click("阅读状态"); await click("归档");
  await act(async () => model.updateView({ source: "telegram" }));
  await act(async () => vi.advanceTimersByTimeAsync(160));
  expect(row()?.textContent).toContain(telegram.post.text);
  await act(async () => saved.resolve("已归档"));
  expect(row()?.textContent).toContain(telegram.post.text);
  expect(invoke.mock.calls.filter(([command]) => command === "list_collection_items").map(([, args]) => args.source)).toEqual(["all", "telegram", "telegram"]);
});

it("rejects a new owner's pre-write read when an unmounted owner's pending write finishes", async () => {
  await mount(); const saved = pending(), oldRead = pending(), newest = pending(); let reads = 0;
  invoke.mockImplementation(command => command === "set_collection_lifecycle" ? saved.promise : command === "list_collection_items" ? (++reads === 1 ? oldRead.promise : newest.promise) : Promise.resolve(command === "get_collection_storage" ? storage : []));
  await act(async () => row()!.click()); await click("阅读状态"); await click("归档");
  await click("离开阅读"); await click("回到阅读");
  await act(async () => vi.advanceTimersByTimeAsync(160));
  expect(reads).toBe(1);
  await act(async () => saved.resolve("已归档"));
  expect(reads).toBe(1); // The unmounted owner cannot restart its old query.
  await act(async () => oldRead.resolve(page));
  await click("离开阅读"); await click("回到阅读");
  expect(row()).toBeNull(); // The other owner's old read cannot repopulate the cache.
  await act(async () => vi.advanceTimersByTimeAsync(160));
  await act(async () => newest.resolve({ ...page, items: [], total: 0, matched: 0 }));
  expect(row()).toBeNull();
});

it("invalidates the retained page when cloud or recovery changes local reading data while it is closed", async () => {
  await mount(); await click("离开阅读");
  await act(async () => window.dispatchEvent(new Event("hub:reading-data-changed")));
  invoke.mockImplementation(command => command === "list_collection_items" ? pending().promise : Promise.resolve(command === "get_collection_storage" ? storage : []));
  await click("回到阅读"); expect(row()).toBeNull();
  expect(container.querySelector(".collections-empty")).toBeTruthy();
});

it("keeps the selected article when an earlier full-text read finishes late", async () => {
  const first = pending(), second = pending();
  const rows = [item, {...item,key:"x:second",post:{...item.post,text:"第二篇摘要"}}].map(row=>({...row,summaryRevision:"r1"}));
  invoke.mockImplementation(async (command,args) => {
    if(command==="list_collection_items") return {...page,items:rows};
    if(command==="reading_collection_post") return args.key===item.key ? first.promise : second.promise;
    return command==="get_collection_storage" ? storage : [];
  });
  await mount();
  const entries=container.querySelectorAll<HTMLElement>(".collection-row");
  await act(async()=>entries[0].click());
  await act(async()=>entries[1].click());
  await act(async()=>second.resolve({...item.post,text:"第二篇摘要\n第二篇完整正文"}));
  await act(async()=>first.resolve({...item.post,text:"第一篇延迟返回的正文"}));
  expect(container.textContent).toContain("第二篇完整正文");
  expect(container.textContent).not.toContain("第一篇延迟返回的正文");
  await act(async () => entries[0].click());
  expect(container.querySelector(".collection-posts")?.textContent).toContain("第一篇延迟返回的正文");
  expect(invoke.mock.calls.filter(([command]) => command === "reading_collection_post")).toHaveLength(2);
});

it("checks the revision without rereading an unchanged page and reuses it after returning", async () => {
  const version={rows:"local:1",properties:0};
  invoke.mockImplementation(async command => {
    if(command==="list_collection_items") return {...page,viewRevision:version};
    if(command==="reading_collection_changes") return {version,auxiliary:0,activity:{}};
    return command==="get_collection_storage" ? storage : [];
  });
  await mount();
  const first = row();
  expect(first).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(row()).toBe(first);
  const calls = (name: string) => invoke.mock.calls.filter(([command])=>command===name);
  expect(calls("reading_collection_changes").length).toBeGreaterThan(1);
  expect(calls("list_collection_items")).toHaveLength(1);
  await click("离开阅读");
  await click("回到阅读");
  expect(row()?.textContent).toContain(item.post.text);
  await act(async () => vi.advanceTimersByTimeAsync(160));
  expect(calls("list_collection_items")).toHaveLength(1);
});

it.each([false,true])("rereads only if status affects the row order (sorted by status: %s)", async sorted => {
  let read=false;
  const stamp=()=>({rows:"local:1",properties:Number(read)});
  invoke.mockImplementation(async (command,args) => {
    if(command==="list_collection_items") return {...page,viewRevision:stamp(),
      items:[{...item,read,status:read?"read":"unread"}]};
    if(command==="reading_collection_changes") return {version:stamp(),auxiliary:0,activity:{},
      property:read && args.known.properties===0 ? {key:item.key,read:true,status:"read",tags:[]} : null};
    if(command==="set_collection_read") { read=true; return "已保存"; }
    return command==="get_collection_storage" ? storage : [];
  });
  await mount();
  if(sorted) {
    await act(async()=>model.updateView({sorts:[{id:"status",field:"status",ascending:true}]}));
    await act(async()=>vi.advanceTimersByTimeAsync(160));
  }
  const before=invoke.mock.calls.filter(([command])=>command==="list_collection_items").length;
  await click(`标为已读：${item.post.text}`);
  expect(row()?.dataset.readingState).toBe("read");
  expect(invoke.mock.calls.filter(([command])=>command==="list_collection_items"))
    .toHaveLength(before+Number(sorted));
});

it("applies a single refresh for a committed batch while keeping the reader and list position", async () => {
  let revision=1;
  invoke.mockImplementation(async command => {
    const version={rows:`local:${revision}`,properties:0};
    if(command==="list_collection_items") return {...page,viewRevision:version,
      items:revision===1 ? [item] : [{...item,key:"x:new",post:{...item.post,text:"新增文章"}},item]};
    if(command==="reading_collection_changes") return {version,auxiliary:0,activity:{}};
    return command==="get_collection_storage" ? storage : [];
  });
  await mount();
  await act(async()=>row()!.click());
  const database=container.querySelector<HTMLElement>(".collection-database")!;
  database.scrollTop=280;
  await act(async()=>database.dispatchEvent(new Event("scroll")));
  revision=5;
  await act(async()=>vi.advanceTimersByTimeAsync(6_000));
  expect(row()?.textContent).toContain("新增文章");
  expect(container.querySelector(".collection-row.selected")?.textContent).toContain(item.post.text);
  expect(database.scrollTop).toBe(280);
  expect(invoke.mock.calls.filter(([command])=>command==="list_collection_items")).toHaveLength(2);
});

it("mounts the visible table rows first on return and preserves them when the rest become available", async () => {
  const items = Array.from({ length: 60 }, (_, index) => ({ ...item, key: String(index), post: { ...item.post, text: "阅读条目 " + index } }));
  const tablePage = { ...page, items };
  invoke.mockImplementation(async command => command === "list_collection_items" ? tablePage : command === "get_collection_storage" ? storage : []);
  const idle = vi.fn<() => void>();
  vi.stubGlobal("innerHeight", 768);
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => { idle.mockImplementation(callback); return 1; });
  vi.stubGlobal("cancelIdleCallback", () => {});
  const rows = () => container.querySelectorAll<HTMLElement>(".collection-table-wrap tbody tr");
  const revisit = async () => { await click("离开阅读"); await click("回到阅读"); };
  try {
    await mount();
    await act(async () => model.selectLayout("table"));
    await act(async () => vi.advanceTimersByTimeAsync(160));
    expect(rows()).toHaveLength(60);
    await revisit();
    const first = rows()[0];
    expect(rows()).toHaveLength(21);
    await act(async () => idle());
    expect(rows()).toHaveLength(60);
    expect(rows()[0]).toBe(first);
    expect(rows()[59].textContent).toContain("阅读条目 59");

    await revisit();
    expect(rows().length).toBeLessThan(60);
    await act(async () => window.dispatchEvent(new Event("beforeprint")));
    expect(rows()).toHaveLength(60);
    await revisit();
    await act(async () => rows()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(rows()).toHaveLength(60);
    await act(async () => rows()[59].click());
    await revisit();
    expect(rows()).toHaveLength(60);
    expect(rows()[59].classList.contains("selected")).toBe(true);
    await act(async () => rows()[0].click());
    const database = container.querySelector<HTMLElement>(".collection-database")!;
    database.scrollTop = 650;
    await act(async () => database.dispatchEvent(new Event("scroll")));
    await revisit();
    expect(rows()).toHaveLength(60);
    expect(container.querySelector<HTMLElement>(".collection-database")?.scrollTop).toBe(650);
  } finally { vi.unstubAllGlobals(); }
});
