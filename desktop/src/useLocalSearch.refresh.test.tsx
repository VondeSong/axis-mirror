// @vitest-environment jsdom
import { act, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSearchResultData } from "./useSearchResultData";
import { normalizeResults } from "./SearchResultNormalization";
import type { SearchResult } from "./SearchTypes";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const normalize = (value: unknown) => value as SearchResult[];
const filters = { craft:true, task:true, pdf:true, media:true, attachment:true };
const result = (id: string, libraryId="os") => ({id,entityKey:id,libraryId,title:id}) as SearchResult;
let root: Root;
let host: HTMLDivElement;
let current: {
  selected?: SearchResult;
  choose:(index:number)=>void;
  error:string;
  triggerExpandedSearch: () => boolean;
  expandedState: { query: string; status: string; terms: string[] };
};
const observed: string[] = [];
function Harness({query="",syncing=false,revision=0,selectionActive=true,isComposing=false,folderId="",queryExpansionEnabled=false}) {
  const [error,setError]=useState("");
  const {results,selectedIndex:index,setSelectedIndex:choose,triggerExpandedSearch,expandedState}=useSearchResultData({query,syncing,refreshRevision:revision,selectionActive,ready:true,hasSpaces:true,isComposing,queryExpansionEnabled,
    spaceIds:null,folderId,updatedAfter:null,sourceFilters:filters,searchScope:"all",recentPageLimit:100,recentTaskLimit:100,
    normalizeResults:normalize,setError});
  current={selected:results[index],choose,error,triggerExpandedSearch,expandedState};
  observed.push(current.selected?.id ?? "empty");
  return <div>{results[index]?.title}</div>;
}
async function render(props={}, elapsed=300) {await act(async()=>{root.render(<StrictMode><Harness {...props}/></StrictMode>);});await act(async()=>{await vi.advanceTimersByTimeAsync(elapsed);});}
beforeEach(()=>{vi.useFakeTimers();invoke.mockReset();host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.useRealTimers();});
it.each(["recent","search"])("keeps the chosen source through background refresh and reordering: %s",async mode=>{
  const query=mode==="search"?"skill":"";
  invoke.mockResolvedValueOnce([result("first"),result("tabweave")]);
  await render({query});
  await act(async()=>current.choose(1));
  observed.length=0;
  invoke.mockResolvedValueOnce([result("tabweave"),result("first")]);
  await render({query,syncing:true});await render({query,syncing:false,revision:1});
  expect(current.selected?.id).toBe("tabweave");
  expect(observed.length).toBeGreaterThan(0);
  expect(observed.every(id => id === "tabweave")).toBe(true);
  expect(invoke).toHaveBeenCalledTimes(2);
  invoke.mockResolvedValueOnce([result("other"),result("tabweave")]);
  await render({query:"changed query",revision:1});
  expect(current.selected?.id).toBe("other");
});
it("does not retain a removed source or substitute the same id from another library",async()=>{
  invoke.mockResolvedValueOnce([result("first"),result("tabweave")]);await render();
  await act(async()=>current.choose(1));
  invoke.mockResolvedValueOnce([result("safe"),result("tabweave","other-library")]);
  await render({revision:1});expect(current.selected?.id).toBe("safe");
});
it("leaves a sidebar selection position alone while refreshing inactive local search",async()=>{
  invoke.mockResolvedValueOnce([result("first"),result("second")]);await render();
  await act(async()=>current.choose(1));
  invoke.mockResolvedValueOnce([result("second"),result("first")]);
  await render({selectionActive:false,revision:1});
  expect(current.selected?.id).toBe("first");
});

it("reuses settled results across navigation without issuing another native read",async()=>{
  invoke.mockResolvedValue([result("one"),result("two")]);
  await render();
  await act(async()=>current.choose(1));
  await render({selectionActive:false});await render({selectionActive:true});
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(current.selected?.id).toBe("two");
});

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function deferredRead() {
  let resolve!: (rows: SearchResult[]) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<SearchResult[]>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

it.each([true, false])("shows early library hits and preserves an explicit choice on completion (%s)", async chose => {
  const full = deferredRead(), early = deferredRead();
  const rows = normalizeResults(["a", "b", "c"].map(id => ({
    id, spaceId: "library", documentId: id, title: id, snippet: "hit", matchField: "body", matchTerms: ["hit"],
  })));
  invoke.mockReturnValueOnce(full.promise).mockReturnValueOnce(early.promise);
  await render({ query: "hit" }, 280);
  await advance(180);
  expect(invoke.mock.calls[1][1]).toMatchObject({query:"hit",includeReading:false,includeFlashcards:false});
  await act(async () => early.resolve([rows[0], rows[1]]));
  expect(current.selected?.id).toBe("a");
  if (chose) await act(async () => current.choose(1));
  await act(async () => full.resolve([rows[2], rows[0], rows[1]]));
  expect(current.selected?.id).toBe(chose ? "b" : "c");
});

it("drops late previews after completion and after changing the query", async () => {
  const full = deferredRead(), early = deferredRead();
  invoke.mockReturnValueOnce(full.promise).mockReturnValueOnce(early.promise).mockResolvedValueOnce([result("latest")]);
  await render({query:"earlier"},280);
  await advance(180);
  await act(async () => full.resolve([result("complete")]));
  expect(current.selected?.id).toBe("complete");
  await render({query:"later"},280);
  await act(async () => early.resolve([result("obsolete")]));
  expect(current.selected?.id).toBe("latest");
});

async function compose(previous: string, next: string, elapsed: number) {
  await render({ query: previous, isComposing: true }, 20);
  await render({ query: next }, elapsed);
}

it("coalesces five 100 ms IME confirmations and starts the final one at 140 ms", async () => {
  invoke.mockResolvedValue([]);
  await render({ query: "start" });
  invoke.mockClear();
  let previous = "start";
  for (const term of ["中文", "日本語", "한국어", "漢字", "검색"]) {
    await compose(previous, term, 80);
    previous = term;
  }
  await advance(59);
  expect(invoke).not.toHaveBeenCalled();
  await advance(1);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("local_search", expect.objectContaining({ query: "검색" }));
});

it("reuses a settled equivalent term or blank query on cancellation, including whitespace edits", async () => {
  invoke.mockResolvedValue([]);
  await render({ query: "词" });
  invoke.mockClear();
  await render({ query: " 词 " });
  await compose(" 词 ", " 词 ", 350);
  await compose(" 词 ", "词  ", 350);
  expect(invoke).not.toHaveBeenCalled();
  await compose("词", "   ", 279);
  expect(invoke).not.toHaveBeenCalled();
  await advance(1);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("recent_documents", expect.anything());
  await compose("   ", " ", 350);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("keeps only the latest waiting composition when two native reads are still pending", async () => {
  const first = deferredRead(), second = deferredRead(), last = deferredRead();
  invoke.mockResolvedValueOnce([]).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(last.promise);
  await render({ query: "seed" });
  invoke.mockClear();
  await compose("seed", "一", 140);
  await compose("一", "二", 280);
  await compose("二", "三", 280);
  await compose("三", "四", 280);
  expect(invoke.mock.calls.map(([, args]) => args.query)).toEqual(["一", "二"]);
  await act(async () => first.reject(Error("obsolete")));
  expect(invoke.mock.calls.map(([, args]) => args.query)).toEqual(["一", "二", "四"]);
  await act(async () => last.resolve([result("newest")]));
  await act(async () => second.resolve([result("obsolete")]));
  expect(current.selected?.id).toBe("newest");
  expect(current.error).toBe("");
});

it("ordinary edits and changed scopes keep their deadline even with slow obsolete reads", async () => {
  const first = deferredRead(), second = deferredRead();
  invoke.mockResolvedValueOnce([]).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockResolvedValue([result("right scope")]);
  await render({ query: "seed" });
  invoke.mockClear();
  await compose("seed", "一", 140);
  await compose("一", "二", 280);
  await compose("二", "三", 280);
  await render({ query: "seed", folderId: "folder" }, 279);
  expect(invoke).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(invoke).toHaveBeenLastCalledWith("local_search", expect.objectContaining({ query: "seed", folderId: "folder" }));
  await act(async () => second.reject(Error("stale")));
  await act(async () => first.resolve([result("stale")]));
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(current.selected?.id).toBe("right scope");
  expect(current.error).toBe("");
});

it("refetches a cancelled term across scope changes, sync, refresh and an earlier failure", async () => {
  invoke.mockResolvedValue([result("seed")]);
  await render({ query: "seed" });
  await render({ query: "seed", isComposing: true }, 20);
  await render({ query: "seed ", folderId: "new scope" }, 280);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith("local_search", expect.objectContaining({ query: "seed", folderId: "new scope" }));
  await render({ query: "seed", folderId: "new scope", isComposing: true, syncing: true }, 300);
  await render({ query: "seed", folderId: "new scope", syncing: true }, 300);
  expect(invoke).toHaveBeenCalledTimes(2);
  await render({ query: "seed", folderId: "new scope" }, 280);
  expect(invoke).toHaveBeenCalledTimes(3);
  await render({ query: "seed", folderId: "new scope", isComposing: true, revision: 1 }, 20);
  invoke.mockRejectedValueOnce(Error("current failed"));
  await render({ query: "seed", folderId: "new scope", revision: 1 }, 280);
  expect(current.error).toMatch(/current failed/);
  await render({ query: "seed", folderId: "new scope", isComposing: true, revision: 1 }, 20);
  await render({ query: "seed", folderId: "new scope", revision: 1 }, 280);
  expect(invoke).toHaveBeenCalledTimes(5);
  expect(current.error).toBe("");
});

it("retries a cancelled term before it settles, and discards delayed work on unmount", async () => {
  const first = deferredRead(), second = deferredRead();
  invoke.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await render({ query: "词" });
  await compose("词", "词  ", 280);
  expect(invoke).toHaveBeenCalledTimes(2);
  await compose("词", "新词", 280);
  expect(invoke).toHaveBeenCalledTimes(2);
  await act(async () => root.render(null));
  await act(async () => first.resolve([result("stale")]));
  await act(async () => second.reject(Error("obsolete")));
  await advance(1000);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(observed).not.toContain("stale");
});

it("runs two-stage Enter query expansion with local multi-view search and silent fallback", async () => {
  const longQuery = "我上次和谁讨论了怎么买房";
  invoke.mockResolvedValue([result("stage1")]);
  await render({ query: longQuery, queryExpansionEnabled: true });
  expect(current.selected?.id).toBe("stage1");

  // Short queries or disabled toggle do not trigger expansion
  await render({ query: "短查询", queryExpansionEnabled: true });
  expect(current.triggerExpandedSearch()).toBe(false);
  await render({ query: longQuery, queryExpansionEnabled: false });
  expect(current.triggerExpandedSearch()).toBe(false);

  // Eligible long query triggers expand_search_queries -> local_search(queries)
  await render({ query: longQuery, queryExpansionEnabled: true });
  invoke.mockReset();
  invoke.mockResolvedValueOnce({
    original: longQuery,
    queries: [longQuery, "买房 讨论", "购房 沟通"],
    expanded: true,
    provider: "deepseek",
    cached: false,
  });
  invoke.mockResolvedValueOnce([result("stage2-hit"), result("stage1")]);

  let triggered = false;
  await act(async () => {
    triggered = current.triggerExpandedSearch();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(triggered).toBe(true);
  expect(invoke).toHaveBeenCalledWith("expand_search_queries", { query: longQuery });
  expect(invoke).toHaveBeenLastCalledWith(
    "local_search",
    expect.objectContaining({
      query: longQuery,
      queries: [longQuery, "买房 讨论", "购房 沟通"],
    }),
  );
  expect(current.selected?.id).toBe("stage2-hit");
  expect(current.expandedState.status).toBe("expanded");
  expect(current.expandedState.terms).toEqual(["买房 讨论", "购房 沟通"]);
  // Second Enter for the same query returns false so the UI opens the selected hit
  expect(current.triggerExpandedSearch()).toBe(false);

  // Silent fallback when expand_search_queries fails
  const fallbackQuery = "如果模型掉线也不应该报错吧";
  invoke.mockReset();
  invoke.mockResolvedValueOnce([result("local-only")]);
  await render({ query: fallbackQuery, queryExpansionEnabled: true });
  invoke.mockRejectedValueOnce(new Error("offline"));
  await act(async () => {
    expect(current.triggerExpandedSearch()).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(current.error).toBe("");
  expect(current.selected?.id).toBe("local-only");
  expect(current.expandedState.status).toBe("fallback");
});
