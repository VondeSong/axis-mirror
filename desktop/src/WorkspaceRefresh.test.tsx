// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { journalDateLabel } from "./SearchWorkspacePresentation";
import { formatDate, formatSemanticDate, recentDateGroup } from "./SearchResultPresentation";
const { recentResultListRender } = vi.hoisted(() => ({ recentResultListRender: vi.fn() }));
vi.mock("./TagPropertiesCard", () => ({ TagPropertiesCard: () => <header>标签属性</header> }));
vi.mock("./TagGovernanceInbox", () => ({ TagGovernanceInbox: () => <div>关系建议</div> }));
vi.mock("./TagAssignmentInbox", () => ({ TagAssignmentInbox: () => { const [value,setValue] = useState(""); return <input aria-label="定义草稿" value={value} onChange={e => setValue(e.target.value)} />; } }));
vi.mock("./RecentResultList", () => ({ RecentResultList: (props: unknown) => { recentResultListRender(props); return <div>笔记列表</div>; } }));
import { SearchResultsPane } from "./SearchResultsPane";
import { normalizeQuickSearchResults } from "./SearchResultTestData";
const noop=()=>{};

it("toggles detail and compact search modes and remembers the selection", async () => {
  localStorage.removeItem("hub.results.compact");
  const node = document.createElement("div"); let root = createRoot(node);
  const results = normalizeQuickSearchResults([{ id: "hit", spaceId: "main", title: "页面", snippet: "历史正文", matchField: "body", matchTerms: ["历史"] }]);
  const props = { resultLabel: "搜索结果", error: "", searching: false, query: "历史", results, recentGroups: [], selectedIndex: -1, isMobileLayout: false, semanticRecentDates: false,
    onHoverResult: noop, onSelectResult: noop, onOpenResult: noop, onPrepareResultLink: noop, onDragResult: noop, onCopyResultLink: noop, onCopyResultMarkdown: noop, onCopyResultTitle: noop, onCopyResultSummary: noop, onRevealResult: noop, canRevealResult: () => false, renderLibraryIcon: () => null };
  try {
    await act(async () => root.render(<SearchResultsPane {...props} />));
    const segButtons = () => Array.from(node.querySelectorAll<HTMLButtonElement>(".search-density-segment > button"));
    expect(segButtons().map((b) => b.textContent)).toEqual(["紧凑", "详情"]);
    expect(segButtons()[0].getAttribute("aria-pressed")).toBe("false");
    expect(segButtons()[1].getAttribute("aria-pressed")).toBe("true");
    expect(node.querySelector(".grouped-page-summary")).not.toBeNull();
    await act(async () => segButtons()[0].click());
    expect(segButtons()[0].getAttribute("aria-pressed")).toBe("true");
    expect(segButtons()[1].getAttribute("aria-pressed")).toBe("false");
    expect(node.querySelector(".grouped-page-summary")).toBeNull();
    expect(localStorage.getItem("hub.results.compact")).toBe("true");
    await act(async () => root.unmount()); root = createRoot(node);
    await act(async () => root.render(<SearchResultsPane {...props} />));
    expect(segButtons()[0].getAttribute("aria-pressed")).toBe("true");
    await act(async () => segButtons()[1].click());
    expect(node.querySelector(".grouped-page-summary")).not.toBeNull();
  } finally { await act(async () => root.unmount()); localStorage.removeItem("hub.results.compact"); }
});
afterEach(()=>{ document.body.innerHTML=""; });
it("preserves an unsaved definition while switching between content and management", async()=>{
  const container=document.createElement("div");document.body.append(container);const root=createRoot(container);
  const changed=vi.fn();
  const props:any={resultLabel:"内容",error:"",searching:false,query:"",results:[],recentGroups:[],selectedIndex:0,isMobileLayout:false,semanticRecentDates:false,collectionView:"tags",selectedCollectionTag:{name:"成果",normalizedName:"成果",count:1},onHoverResult:noop,onSelectResult:noop,onOpenResult:noop,onPrepareResultLink:noop,onDragResult:noop,onCopyResultLink:noop,onCopyResultMarkdown:noop,onCopyResultTitle:noop,onCopyResultSummary:noop,onRevealResult:noop,canRevealResult:()=>false,renderLibraryIcon:noop,onTagTabChange:changed};
  await act(async()=>root.render(<SearchResultsPane {...props}/>));
  const buttons=container.querySelectorAll<HTMLButtonElement>('.tag-workspace-tabs button');
  const input=container.querySelector<HTMLInputElement>('input')!;
  expect(input.closest('[hidden]')).not.toBeNull();
  await act(async()=>buttons[1].click());
  expect(input.closest('[hidden]')).toBeNull();
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'保留我的定义');input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>buttons[2].click());
  await act(async()=>buttons[1].click());
  expect(container.querySelector('input')).toBe(input);
  expect(input.value).toBe('保留我的定义');
  await act(async()=>buttons[0].click());
  expect(changed).toHaveBeenLastCalledWith(false);
  await act(async()=>root.unmount());
});
it("renders unknown dates safely instead of crashing the list",()=>{
  expect(journalDateLabel("")).toBe("日期待核对");
  expect(journalDateLabel("2026-02-31")).toBe("日期待核对");
  expect(formatDate(Infinity)).toBe("");
  expect(formatSemanticDate(NaN)).toBe("");
  expect(recentDateGroup(Infinity).key).toBe("unknown");
});
it("marks the empty-query content view as the search landing surface", async()=>{
  const container=document.createElement("div");document.body.appendChild(container);const root=createRoot(container);
  const hoverResult=vi.fn();
  const props:any={resultLabel:"",error:"",searching:false,query:"",results:[],recentGroups:[],selectedIndex:0,isMobileLayout:false,semanticRecentDates:true,onHoverResult:hoverResult,onSelectResult:noop,onOpenResult:noop,onPrepareResultLink:noop,onDragResult:noop,onCopyResultLink:noop,onCopyResultMarkdown:noop,onCopyResultTitle:noop,onCopyResultSummary:noop,onRevealResult:noop,canRevealResult:()=>false,renderLibraryIcon:noop};
  await act(async()=>root.render(<SearchResultsPane {...props}/>));
  expect(container.querySelector(".results-pane")?.classList.contains("search-home-results")).toBe(true);
  expect(container.querySelector(".results-pane")?.classList.contains("empty-results")).toBe(true);
  recentResultListRender.mock.calls[recentResultListRender.mock.calls.length - 1]?.[0].onHoverResult(0);
  expect(hoverResult).not.toHaveBeenCalled();
  await act(async()=>root.render(<SearchResultsPane {...props} query="线束"/>));
  expect(container.querySelector(".results-pane")?.classList.contains("search-home-results")).toBe(false);
  expect(container.querySelector(".results-pane")?.classList.contains("empty-results")).toBe(true);
  for (const collectionView of ["journals", "favorites", "history"] as const) {
    await act(async()=>root.render(<SearchResultsPane {...props} query="" collectionView={collectionView}/>));
    expect(container.querySelector(".results-pane")?.classList.contains("collection-list-results")).toBe(true);
    recentResultListRender.mock.calls[recentResultListRender.mock.calls.length - 1]?.[0].onHoverResult(0);
    expect(hoverResult).not.toHaveBeenCalled();
  }
  await act(async()=>root.render(<SearchResultsPane {...props} query="" collectionView="tags"/>));
  expect(container.querySelector(".results-pane")?.classList.contains("collection-list-results")).toBe(false);
  await act(async()=>root.unmount());
});

it("renders desktop tag overview mode segment and filters tags inline without leaving overview", async()=>{
  const container=document.createElement("div");document.body.appendChild(container);const root=createRoot(container);
  const onChangeMode=vi.fn();
  const props:any={
    resultLabel:"标签",error:"",searching:false,query:"",results:[],recentGroups:[],selectedIndex:0,isMobileLayout:false,semanticRecentDates:true,
    onHoverResult:noop,onSelectResult:noop,onOpenResult:noop,onPrepareResultLink:noop,onDragResult:noop,onCopyResultLink:noop,onCopyResultMarkdown:noop,onCopyResultTitle:noop,onCopyResultSummary:noop,onRevealResult:noop,canRevealResult:()=>false,renderLibraryIcon:noop,
    collectionView:"tags",
    tagOverviewMode:"all",
    tagOverviewAllCount:2,
    tagOverviewCleanupCount:1,
    onChangeTagOverviewMode:onChangeMode,
    collectionTags:[
      {name:"线束防水",normalizedName:"线束防水",count:5},
      {name:"FSRS记忆",normalizedName:"fsrs记忆",count:2},
    ],
  };
  try {
    await act(async()=>root.render(<SearchResultsPane {...props}/>));
    const modeBtns=Array.from(container.querySelectorAll<HTMLButtonElement>(".tag-overview-mode-segment > button"));
    expect(modeBtns.map((b)=>b.querySelector("span")?.textContent)).toEqual(["全部标签","待整理标签"]);
    expect(modeBtns[0].getAttribute("aria-pressed")).toBe("true");
    await act(async()=>modeBtns[1].click());
    expect(onChangeMode).toHaveBeenCalledWith("cleanup");

    const input=container.querySelector<HTMLInputElement>(".tag-overview-search input")!;
    expect(container.querySelectorAll(".tag-overview-grid button")).toHaveLength(2);
    await act(async()=>{
      const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!;
      setter.call(input,"FSRS");
      input.dispatchEvent(new Event("input",{bubbles:true}));
      input.dispatchEvent(new Event("change",{bubbles:true}));
    });
    expect(container.querySelectorAll(".tag-overview-grid button")).toHaveLength(1);
    expect(container.querySelector(".tag-overview-grid button span")?.textContent).toBe("FSRS记忆");
  } finally {
    await act(async()=>root.unmount());
  }
});
