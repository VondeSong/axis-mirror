// @vitest-environment jsdom
import {act,useEffect} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
import type {Flashcard,FlashcardDashboardStats} from "./FlashcardTypes";
import {flashcardPageFixture,flashcardReviewPlanFixture} from "./FlashcardQuery.fixture";
const {invokeMock}=vi.hoisted(()=>({invokeMock:vi.fn()}));
vi.mock("@tauri-apps/api/core",()=>({invoke:invokeMock}));
import {FlashcardsWorkspace} from "./FlashcardsWorkspace";
import {useFlashcardReviewSession} from "./FlashcardReviewSession";
import {useNavigationBadges} from "./useNavigationBadges";
function ResetSession(){const {session}=useFlashcardReviewSession();useEffect(()=>{session.discard();},[session]);return null;}
const card:Flashcard={id:"mobile-card",deckId:"mobile-deck",question:"A real transport fixture",answer:"Answer",explanation:"",cardType:"qa",cardData:{},sourceLibraryId:"",sourceDocumentId:"",sourceBlockId:"",sourceTitle:"",sourcePath:"",sourceHash:"",media:[],tags:[],evidence:"",customFields:{},generation:{},createdAt:1,updatedAt:1,dueAt:1,intervalDays:0,ease:2.5,repetitions:0,lapses:0,sourceChanged:false};
let host:HTMLDivElement,root:Root,stats:FlashcardDashboardStats,available:Flashcard[];
const notices=vi.fn();
const find=(label:string)=>Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(button=>button.textContent?.trim()===label || button.getAttribute("aria-label")===label)!;
const settle=async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});};
beforeEach(()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;document.documentElement.dataset.runtimePlatform="android";
  history.replaceState({ hubFlashcards: true }, "");
  localStorage.clear();sessionStorage.clear();vi.clearAllMocks();available=[{...card}];
  stats={totalCards:1,dueCards:1,newDueCards:1,newCards:1,learningCards:0,masteredCards:0,newStudiedToday:5,totalReviews:5,reviewedToday:5,retentionRate:1,ratingCounts:[0,0,5,0],dailyActivity:[],studyDay:"2026-11-15",extraNewAllowance:0,timedReviewCount:5,averageReviewMs:20000,futureDue:[]};
  invokeMock.mockImplementation(async(command:string,args?:Record<string,unknown>)=>{
    if(command==="list_flashcard_decks")return [{id:"mobile-deck",name:"Mobile deck",cardCount:1,dueCount:1,newCount:1,updatedAt:1}];
    if(command==="list_flashcard_deck_folders"||command==="list_flashcard_drafts")return [];
    if(command==="get_flashcard_dashboard_stats")return {...stats};
    if(command==="get_flashcard_study_settings")return {dailyNewLimit:5,updatedAt:1};
    if(command==="get_flashcard_sync_settings")return {configured:false,autoSync:false};
    if(command==="list_flashcards_page")return flashcardPageFixture(available,args);
    if(command==="flashcard_review_plan")return flashcardReviewPlanFixture(available,args,5+(stats.extraNewAllowance??0),5);
    if(command==="get_flashcards_by_ids")return available.filter(c=>(args?.cardIds as string[]).includes(c.id));
    if(command==="update_flashcard_study_settings"){stats={...stats,extraNewAllowance:Number(args?.extraNewCount)};return {dailyNewLimit:5,updatedAt:1};}
    if(command==="set_flashcard_stage"){available=available.map(c=>({...c,status:"suspended"}));return available[0];}
    throw new Error(`Unhandled native command: ${command}`);
  });
  host=document.createElement("div");document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.render(<ResetSession/>));await act(async()=>root.unmount());host.remove();localStorage.clear();sessionStorage.clear();delete document.documentElement.dataset.runtimePlatform;delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;});
const render=async()=>{await act(async()=>root.render(<FlashcardsWorkspace onClose={()=>undefined} onStatusMessage={notices}/>));await settle();};
it("grants through the native guard without changing preferences or submitting a rating",async()=>{
  await render();const add=find("今日临时增加 1 张新卡额度");expect(add.disabled).toBe(false);
  await act(async()=>add.click());await settle();
  expect(invokeMock).toHaveBeenCalledWith("update_flashcard_study_settings",{dailyNewLimit:5,extraNewCount:1,extraNewDay:"2026-11-15"});
  expect(stats.extraNewAllowance).toBe(1);expect(host.querySelector('.flashcards-review-card')?.textContent).toContain(card.question);
  expect(invokeMock.mock.calls.some(([command])=>command==="review_flashcard")).toBe(false);
});
it("does not claim extra quota works with an older native backend",async()=>{
  delete stats.extraNewAllowance;delete stats.studyDay;
  await render();expect(find("今日临时增加 1 张新卡额度").disabled).toBe(true);
  expect(host.textContent).toContain("更新安卓原生程序");
});
it("retains the native grant error and leaves preferences and card data intact",async()=>{
  const original=invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation((command,args)=>command==="update_flashcard_study_settings"?Promise.reject(new Error("write failed")):original(command,args));
  await render();await act(async()=>find("今日临时增加 1 张新卡额度").click());await settle();
  expect(notices).toHaveBeenCalledWith(expect.stringContaining("write failed"),"error",8000);expect(stats.extraNewAllowance).toBe(0);expect(available[0].status).toBeUndefined();
  expect(invokeMock.mock.calls.filter(([command])=>command==="get_flashcard_dashboard_stats").length).toBeGreaterThan(1);
});
it("starts a chosen deck and pauses its card without submitting a review",async()=>{
  available=[{...card,repetitions:1}];stats.newDueCards=0;stats.newCards=0;
  await render();await act(async()=>find("牌库").click());await settle();
  await act(async()=>find("开始复习 Mobile deck").click());await settle();
  expect(invokeMock).toHaveBeenCalledWith("flashcard_review_plan",expect.objectContaining({deckId:"mobile-deck"}));
  expect(host.textContent).toContain("暂停此卡");
  await act(async()=>find("暂停此卡").click());await settle();
  expect(invokeMock).toHaveBeenCalledWith("set_flashcard_stage",{cardId:card.id,stage:"suspended"});
  expect(invokeMock.mock.calls.some(([command])=>command==="review_flashcard")).toBe(false);
});

it("does not misreport a committed grant as a failed write when later statistics fail",async()=>{
  await render();const original=invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation((command,args)=>command==="get_flashcard_dashboard_stats"?Promise.reject(new Error("stats unavailable")):original(command,args));
  await act(async()=>find("今日临时增加 1 张新卡额度").click());await settle();
  expect(stats.extraNewAllowance).toBe(1);
  expect(notices).toHaveBeenCalledWith(expect.stringContaining("临时额度已保存，但复习或统计刷新失败"),"error",8000);
});

it.each(["cancel", "empty", "failed", "changed page", "back before popstate", "success"] as const)(
  "preserves a paused round until the chosen deck is ready (%s)", async outcome => {
    const nextCard = {...card, id:"second-card", deckId:"second-deck", question:"Second question", repetitions:1};
    available = [{...card, repetitions:1}, nextCard];
    const original = invokeMock.getMockImplementation()!;
    let release: (() => void) | undefined;
    invokeMock.mockImplementation(async (command, args) => {
      if (command === "list_flashcard_decks") return [
        ...(await original(command, args)),
        {id:"second-deck", name:"Second deck", cardCount:1, dueCount:1, newCount:0, updatedAt:1},
      ];
      if (command === "get_flashcards_by_ids" && args?.cardIds?.includes("second-card")) {
        if (outcome === "empty") return [{...nextCard, status:"suspended"}];
        if (outcome === "failed") throw new Error("card read failed");
        if (outcome === "changed page" || outcome === "back before popstate") await new Promise<void>(resolve => { release = resolve; });
      }
      return original(command, args);
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(outcome !== "cancel");
    try {
      await render();
      await act(async () => find("牌库").click());
      await act(async () => find("开始复习 Mobile deck").click());
      await act(async () => host.querySelector<HTMLElement>("#android-study article")!.click());
      await act(async () => find("退出复习").click());
      await vi.waitFor(() => expect(find("继续复习")).toBeDefined());
      await act(async () => find("牌库").click());
      if (outcome === "back before popstate") {
        await act(async () => host.querySelector<HTMLButtonElement>('[data-deck-drop-before="second-deck"]')!.click());
        await act(async () => find("开始复习 1 张").click());
      } else await act(async () => find("开始复习 Second deck").click());
      expect(confirm).toHaveBeenCalledTimes(1);
      if (outcome === "changed page") {
        await act(async () => find("今日").click());
        await act(async () => release!());
      }
      if (outcome === "back before popstate") {
        const goBack = vi.spyOn(history, "back").mockImplementation(() => {});
        try {
          await act(async () => find("返回牌库").click());
          expect(goBack).toHaveBeenCalledOnce();
          await act(async () => release!());
          expect(host.querySelector("#android-study")).toBeNull();
          await act(async () => { window.dispatchEvent(new PopStateEvent("popstate", {state:{hubFlashcards:true}})); });
        } finally { goBack.mockRestore(); }
      }
      if (outcome === "success") {
        expect(host.querySelector("#android-study article")?.textContent).toContain(nextCard.question);
        expect(host.querySelector(".flashcards-answer")).toBeNull();
      } else {
        if (outcome !== "changed page") await act(async () => find("今日").click());
        await act(async () => find("继续复习").click());
        expect(host.querySelector("#android-study article")?.textContent).toContain(card.question);
        expect(host.querySelector("#android-study .flashcards-answer")).toBeTruthy();
      }
      expect(invokeMock.mock.calls.some(([op]) => op === "review_flashcard")).toBe(false);
    } finally { confirm.mockRestore(); }
  }
);

it("browses folder and subdeck rows, exposes their menus and restores expansion after a search", async () => {
  const original = invokeMock.getMockImplementation()!;
  const deck = {cardCount:1, dueCount:0, newCount:0, updatedAt:1};
  invokeMock.mockImplementation((command, args) => {
    if (command === "list_flashcard_deck_folders") return [{id:"folder", name:"课程", sortOrder:0, updatedAt:1}];
    if (command === "list_flashcard_decks") return [
      {...deck, id:"parent", folderId:"folder", name:"物理"},
      {...deck, id:"child", parentDeckId:"parent", name:"力学"},
      {...deck, id:"loose", folderId:"missing", name:"散卡"},
    ];
    return original(command, args);
  });
  await render();
  await act(async () => find("牌库").click());
  const tree = host.querySelector<HTMLElement>('[aria-label="牌组与文件夹"]')!;
  const row = (id:string) => tree.querySelector<HTMLButtonElement>(`[data-deck-drop-before="${id}"]`);
  const search = host.querySelector<HTMLInputElement>('[aria-label="搜索牌组名称"]')!;
  const filter = async (value:string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
    search.dispatchEvent(new Event("input", {bubbles:true}));
  });
  expect(row("loose")).toBeTruthy();
  const folder = find("课程");
  if (folder.getAttribute("aria-expanded") === "false") await act(async () => folder.click());
  await act(async () => find("展开 物理的子牌组").click());
  expect(row("child")).toBeTruthy();
  await act(async () => find("力学的更多操作").click());
  expect(host.querySelector('[role="menu"]')?.textContent).toContain("新建子牌组");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"})); });
  await act(async () => find("课程的更多操作").click());
  expect(host.querySelector('[role="menu"]')?.textContent).toContain("新建牌组到此文件夹");
  const back = vi.spyOn(history, "back");
  try {
    await act(async () => { window.dispatchEvent(new Event("hub:native-back", {cancelable:true})); });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(back).not.toHaveBeenCalled();
  } finally { back.mockRestore(); }
  await act(async () => folder.click());
  for (const query of ["课程", "物理", "力学"]) {
    await filter(query);
    expect(row("parent")).toBeTruthy(); expect(row("child")).toBeTruthy(); expect(row("loose")).toBeNull();
  }
  await filter("");
  expect(row("parent")).toBeNull();
  await act(async () => folder.click());
  await act(async () => row("child")!.click());
  expect(host.querySelector(".flashcards-mobile-topbar")?.textContent).toContain("力学");
});

it("returns from detail review to the same deck, then to the library on native back", async () => {
  available = [{...card, repetitions:1}];
  await render();
  await act(async () => find("牌库").click());
  await act(async () => host.querySelector<HTMLButtonElement>('[data-deck-drop-before="mobile-deck"]')!.click());
  await act(async () => find("开始复习 1 张").click());
  expect(host.querySelector("#android-study article")?.textContent).toContain(card.question);
  await act(async () => find("退出复习").click());
  await vi.waitFor(() => expect(host.querySelector(".flashcards-mobile-topbar")?.textContent).toContain("Mobile deck"));
  expect(history.state.hubFlashcardsSub).toBe("deck");
  await act(async () => { window.dispatchEvent(new Event("hub:native-back", {cancelable:true})); });
  await vi.waitFor(() => expect(host.querySelector('[aria-label="牌组与文件夹"]')).toBeTruthy());
  expect(history.state.hubFlashcardsSub).toBeUndefined();
});

it("protects the stored round during recovery and can retry a failed read", async () => {
  available = [{...card, repetitions:1}];
  const key = "hub.flashcards.review-session.v1";
  const stored = JSON.stringify({version:1, savedAt:1, total:1, label:"Paused", deckId:card.deckId,
    queue:available, response:{answerVisible:true, selectedChoice:null, typedResponse:"", orderingResponse:[]}});
  localStorage.setItem(key, stored);
  let fail!: (reason: Error) => void;
  const original = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation((command, args) => command === "get_flashcards_by_ids"
    ? new Promise((_, reject) => { fail = reject; }) : original(command, args));
  await render();
  expect(find("开始复习 Mobile deck").disabled).toBe(true);
  expect(localStorage.getItem(key)).toBe(stored);
  await act(async () => fail(new Error("read failed")));
  expect(find("开始复习 Mobile deck").disabled).toBe(true);
  invokeMock.mockImplementation(original);
  await act(async () => find("重新读取上次复习进度").click());
  await act(async () => find("继续复习").click());
  expect(host.querySelector("#android-study .flashcards-answer")).toBeTruthy();
});

it("creates a deck in the selected folder in one native operation", async () => {
  const original = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation((command, args) => {
    if (command === "list_flashcard_deck_folders") return [{id:"folder", name:"课程", sortOrder:0, updatedAt:1}];
    if (command === "create_flashcard_deck") return Promise.resolve("created");
    return original(command, args);
  });
  await render();
  await act(async () => find("牌库").click());
  await act(async () => find("课程的更多操作").click());
  await act(async () => find("新建牌组到此文件夹").click());
  const input = host.querySelector<HTMLInputElement>('input[aria-label="牌组名称"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "第一课");
    input.dispatchEvent(new Event("input", {bubbles:true}));
  });
  await act(async () => find("创建牌组").click());
  expect(invokeMock).toHaveBeenCalledWith("create_flashcard_deck", {name:"第一课", folderId:"folder"});
  expect(invokeMock.mock.calls.some(([op]) => op === "move_flashcard_deck")).toBe(false);
});

it("does not offer another deck's waiting new cards when the selected deck is empty",async()=>{
  available=[];stats.newDueCards=8;
  await render();await act(async()=>find("牌库").click());await settle();
  await act(async()=>host.querySelector<HTMLButtonElement>('[data-deck-drop-before="mobile-deck"]')!.click());await settle();
  expect(host.querySelector('.flashcards-session-actions')?.textContent).not.toContain("再学");
  expect(invokeMock.mock.calls.some(([command])=>command==="update_flashcard_study_settings")).toBe(false);
});

it("does not start a round in the background after leaving while a grant is pending",async()=>{
  await render();const original=invokeMock.getMockImplementation()!;let finish!:(value:unknown)=>void;
  const before=invokeMock.mock.calls.filter(([command])=>command==="get_flashcards_by_ids").length;
  invokeMock.mockImplementation((command,args)=>command==="update_flashcard_study_settings"?new Promise(resolve=>{finish=()=>{void Promise.resolve(original(command,args)).then(resolve);};}):original(command,args));
  await act(async()=>find("今日临时增加 1 张新卡额度").click());
  await act(async()=>find("牌库").click());await settle();
  await act(async()=>{finish(null);await Promise.resolve();});await settle();
  expect(stats.extraNewAllowance).toBe(1);expect(host.querySelector('.mobile-page-library')).not.toBeNull();
  expect(invokeMock.mock.calls.filter(([command])=>command==="get_flashcards_by_ids").length).toBe(before);
  expect(host.querySelector('.is-reviewing')).toBeNull();
});

it.each(["qa","cloze","multiple_choice","typed_answer","ordering","image_occlusion"] as const)(
  "opens %s through today's plan, flips back and resumes the same answer without grading",
  async cardType => {
    available=[{...card,cardType,repetitions:1,question:cardType==="cloze"?"其值为 {{42}}":card.question,
      media:cardType==="image_occlusion"?[{title:"图",mimeType:"image/png",url:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3XkAAAAASUVORK5CYII="}]:[],
      cardData:{options:["First","Second"],correctIndex:1,items:["First","Second"],occlusions:[{x:0.1,y:0.2,width:0.4,height:0.3}]}}];
    stats.newDueCards=0;
    await render();
    expect(host.querySelector("#android-study")).toBeNull();
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    await act(async () => find("预览").click());
    const preview = host.querySelector("dialog.flashcard-mobile-preview")!;
    expect(preview.querySelector("h2")?.textContent).toBe(cardType === "cloze" ? "其值为 _____" : card.question);
    if (cardType === "multiple_choice") expect(preview.querySelectorAll(".flashcards-review-choices button")).toHaveLength(2);
    if (cardType === "ordering") expect(preview.querySelectorAll(".flashcards-ordering-response strong")).toHaveLength(2);
    if (cardType === "typed_answer") expect(preview.querySelector("input")).toBeTruthy();
    await act(async () => find("揭晓答案").click());
    expect(preview.querySelector(".flashcards-answer")).toBeTruthy();
    if (cardType === "cloze") expect(preview.querySelector("h2")?.textContent).toBe("其值为 42");
    if (cardType === "image_occlusion") await vi.waitFor(() => expect(preview.querySelector(".revealed img")).toBeTruthy());
    await act(async () => Array.from(preview.querySelectorAll("button")).find(b => b.textContent === "关闭")!.click());

    await act(async()=>find("开始复习").click());await settle();
    const surface=()=>host.querySelector<HTMLElement>("#android-study article")!;
    const reveal=async()=>{
      if(cardType==="multiple_choice") await act(async()=>surface().querySelectorAll<HTMLButtonElement>(".flashcards-review-choices button")[1].click());
      else if(cardType==="typed_answer"){
        const input=surface().querySelector("input")!;
        await act(async()=>{
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"Answer");
          input.dispatchEvent(new Event("input",{bubbles:true}));
        });
        await act(async()=>find("检查答案").click());
      }else if(cardType==="ordering") await act(async()=>find("检查顺序").click());
      else await act(async()=>surface().click());
    };
    if(cardType==="image_occlusion")expect(surface().querySelector(".masked .flashcards-occlusion-mask")).toBeTruthy();
    await reveal();await settle();
    if(cardType==="image_occlusion")expect(surface().querySelector(".revealed img")?.getAttribute("alt")).toBe("图片遮挡卡");
    if(cardType==="cloze")expect(surface().querySelector("h2")?.textContent).toBe("其值为 42");
    expect(host.querySelectorAll(".flashcards-ratings > button")).toHaveLength(4);
    expect(host.querySelector('progress[aria-label="本轮进度"]')?.getAttribute("value")).toBe("0");
    await act(async()=>find("翻回题面").click());
    if(cardType==="typed_answer"){expect(surface().querySelector("input")?.value).toBe("Answer");expect(document.activeElement).toBe(surface().querySelector("input"));}
    if(cardType==="multiple_choice")expect(surface().querySelector(".selected")?.textContent).toContain("Second");
    await reveal();
    await act(async()=>find("退出复习").click());
    await vi.waitFor(() => expect(find("继续复习")).toBeDefined());
    await act(async()=>find("继续复习").click());await settle();
    expect(surface().querySelector(".flashcards-answer")).toBeTruthy();
    expect(invokeMock.mock.calls.some(([command])=>command==="review_flashcard")).toBe(false);
  }
);

it.each([1,2,3,4])("submits grade %i from the Android dock and undoes the final card", async rating => {
  available=[{...card,repetitions:1}];
  const original=invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation(async(command,args)=>{
    if(command==="preview_flashcard_review")return {cardId:card.id,reviewKey:"native-preview",desiredRetention:0.9,
      choices:[600,86400,172800,345600].map((intervalSeconds,index)=>({rating:index+1,intervalSeconds}))};
    if(command==="review_flashcard")return {reviewId:"last-rating"};
    if(command==="undo_flashcard_review")return available[0];
    return original(command,args);
  });
  await render();
  await act(async()=>find("开始复习").click());await settle();
  await act(async()=>find("查看答案").click());await settle();
  await act(async()=>host.querySelector<HTMLButtonElement>(`.flashcards-ratings .rating-${rating}`)!.click());
  expect(invokeMock).toHaveBeenCalledWith("review_flashcard",expect.objectContaining({rating,cardId:card.id,expectedReviewKey:"native-preview"}));
  expect(host.querySelector(".flashcards-review-complete")?.textContent).toContain("1 张本轮已评");
  if (rating === 4) {
    await act(async () => find("返回今日计划").click());
    await vi.waitFor(() => expect(host.querySelector(".mobile-flashcard-today")).toBeTruthy());
  }
  await act(async()=>find("撤销上一次评分").click());await settle();
  expect(invokeMock).toHaveBeenCalledWith("undo_flashcard_review",{cardId:card.id,reviewId:"last-rating"});
  expect(host.querySelector(".flashcards-answer")?.textContent).toContain(card.answer);
});

it("opens the first card editor from an empty Android library", async () => {
  stats.totalCards = stats.dueCards = stats.newCards = stats.newDueCards = 0;
  available = [];
  const original = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation((cmd, args) => cmd === "list_flashcard_decks" ? Promise.resolve([])
    : cmd === "plan_flashcard_review_session" ? Promise.resolve({ sessionIds: [], sessionCount: 0, eligibleCount: 0, newAvailable: 0, newWaiting: 0, revision: "0", asOf: 1 })
    : original(cmd, args));
  await render();
  expect(host.querySelector("#android-flashcards")).toBeTruthy();
  expect(host.querySelector(".mobile-flashcard-today h2")?.textContent).toBe("还没有闪卡");
  expect(host.textContent).not.toContain("学习计划与统计");
  await act(async () => find("牌库").click());
  await vi.waitFor(() => expect(host.querySelector(".study-library-tools")).toBeTruthy());
  expect(host.textContent).not.toContain("管理牌组");
  expect(find("质量与制卡偏好")).toBeTruthy();
  await act(async () => find("数据").click());
  await vi.waitFor(() => expect(host.querySelector(".flashcards-mobile-topbar strong")?.textContent).toBe("学习统计"));
  expect(host.querySelector(".flashcards-overview")).toBeNull();
  await act(async () => find("今日").click());
  await vi.waitFor(() => expect(host.querySelector(".study-today-actions .mobile-flashcard-primary")).toBeTruthy());
  const start = host.querySelector<HTMLButtonElement>(".study-today-actions .mobile-flashcard-primary")!;
  expect(start.textContent).toBe("新建卡片");
  await act(async () => start.click());
  expect(host.querySelector('[role="dialog"][aria-label="新建闪卡"]')).toBeTruthy();
});

it("keeps the published due count and refreshes the quota at the next local midnight", async () => {
  vi.useFakeTimers({shouldAdvanceTime:true});
  try {
    vi.setSystemTime(new Date(2026, 10, 15, 23, 59, 55));
    stats = {...stats, dueCards:4, newDueCards:3, extraNewAllowance:2};
    function Shell({review}: {review:boolean}) {
      const badges = useNavigationBadges({ready:!review});
      return <><output>{badges.flashcardDueCount}</output>{review &&
        <FlashcardsWorkspace onClose={()=>{}} onDueCountChange={badges.updateFlashcardDueCount}/>}</>;
    }
    await act(async () => root.render(<Shell review/>));
    await vi.waitFor(() => expect(host.querySelector("output")?.textContent).toBe("3"));
    const reads = () => invokeMock.mock.calls.filter(([command]) => command === "get_flashcard_dashboard_stats").length;
    const before = reads();
    await act(async () => root.render(<Shell review={false}/>));
    expect(host.querySelector("output")?.textContent).toBe("3");
    expect(reads()).toBe(before);
    stats = {...stats, studyDay:"2026-11-16", extraNewAllowance:0, newStudiedToday:0};
    await act(async () => vi.advanceTimersByTimeAsync(5100));
    expect(host.querySelector("output")?.textContent).toBe("4");
    expect(reads()).toBe(before + 1);
  } finally { vi.useRealTimers(); }
});

it("preserves a paused round on cancel or native back and discards only on confirmation", async () => {
  available = [{...card, repetitions:1}];
  stats.newDueCards = 0;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  await render();
  await act(async () => find("开始复习").click());
  await act(async () => find("退出复习").click());
  await vi.waitFor(() => expect(find("继续复习")).toBeDefined());
  const dialog = () => host.querySelector<HTMLDialogElement>(".study-end-dialog")!;
  for (const method of ["cancel", "back", "confirm"]) {
    await act(async () => find("结束").click());
    expect(dialog().open).toBe(true);
    if (method === "back") {
      await act(async () => { window.dispatchEvent(new Event("hub:native-back", {cancelable:true})); });
    } else {
      const buttons = dialog().querySelectorAll<HTMLButtonElement>("footer button");
      await act(async () => buttons[method === "cancel" ? 0 : 1].click());
    }
    if (method !== "confirm") {
      expect(dialog().open).toBe(false);
      expect(find("继续复习")).toBeTruthy();
    }
  }
  expect(host.querySelector(".study-end-dialog")).toBeNull();
  expect(find("开始复习")).toBeTruthy();
  expect(invokeMock.mock.calls.some(([cmd]) => cmd === "review_flashcard")).toBe(false);
});
