// @vitest-environment jsdom
import {act,StrictMode} from "react";
import {createRoot,type Root} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {InsightDiscovery, type QuestionSessionControls} from "./InsightDiscovery";
import type {InsightQuestionIntent} from "./InsightQuestionComposer";
import type {Insight} from "./InsightTypes";
import type {useInsights} from "./useInsights";
import type {AgentMaterial} from "./AgentMaterials";

const {invoke}=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock("@tauri-apps/api/core",()=>({invoke}));
vi.mock("@tauri-apps/api/event",()=>({listen:async()=>()=>{}}));
const material:AgentMaterial={locator:{kind:"note",libraryId:"notes",documentId:"picnic",pageId:null},title:"周末野餐记录",path:"周末/野餐",libraryName:"周报"};
const excerpt={title:material.title,sourcePath:material.path,locator:material.locator,version:{digest:"original"},content:"公园周六下雨，场地改到活动室。",startChar:0,endChar:17,totalChars:17};
const origin={workId:"work",deliveryRecordId:"delivery",deliveryHash:"hash",runId:"run",generatedAt:1};
const citation={evidenceId:"e1",quote:"场地改到活动室",excerpt};
const saved={id:"picnic-finding",workId:"work",headRevision:3,rowRevision:5,validity:"available",snapshot:{text:"原计划在公园野餐。",sourceCitations:[citation],contextDependencies:[],origin,userContextRefs:[]}} as unknown as Insight;
const save=vi.fn(),followed=vi.fn();
let host:HTMLDivElement,root:Root,count:number,workConfig:Record<string,unknown>,items:Insight[],finished:boolean;

function buttons(name:string){return [...host.querySelectorAll("button")].filter(button=>button.textContent?.trim()===name);}
async function click(name:string){const b=buttons(name)[0];expect(b).toBeTruthy();await act(async()=>b.click());}
async function type(value:string){
 const area=host.querySelector<HTMLTextAreaElement>('textarea[aria-label="洞察问题"]')!;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(area,value);
   area.dispatchEvent(new Event("input",{bubbles:true}));});
}
async function mount(intent:InsightQuestionIntent={},target?:Insight,onDraftChange?:(draft:InsightQuestionIntent)=>void,controls:QuestionSessionControls={}){
 const data={items,more:null,unresolved:null,saveCandidate:save} as unknown as ReturnType<typeof useInsights>;
 await act(async()=>root.render(<StrictMode><InsightDiscovery {...controls} data={data} target={target} intent={intent} onDraftChange={onDraftChange} onShowFollowedChanges={followed} onOpenWork={()=>{}} onView={()=>{}}/></StrictMode>));
}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 localStorage.clear();items=[];finished=false;count=1;workConfig={};
 host=document.createElement("div");document.body.append(host);root=createRoot(host);
 save.mockReset().mockResolvedValue({item:saved});followed.mockClear();
 invoke.mockReset().mockImplementation(async(_cmd,{args})=>{
  const sources=[{title:material.title,path:material.path,locator:material.locator,version:excerpt.version}];
  const candidates=Array.from({length:count},(_,i)=>({eligibility:"verifiedSources",findingPointer:"/findings/"+i,
    text:"## 发现\n"+["野餐改在活动室","食物安排沿用原计划"][i]+"\n## 限制与未知\n人数尚未确认。",sourceCitations:[citation]}));
  const read=()=>({workId:"work",workRevision:7,config:workConfig,sources,results:finished?{origin,candidates,contextOptions:[]}:null});
  switch(args.action){
   case "insightDiscoveryPrepare":workConfig={...args,previousText:items.find(item=>item.id===args.targetInsightId)?.snapshot?.text??""};finished=false;return read();
   case "status":return {work:{id:"work",revision:7,report:finished?{summary:"正式分析回答"}:null},runActive:false,lifecycle:{requiresExplicitResume:false,executionModes:{quick:true}},assistantOptions:{model:{provider:"test"}}};
   case "respond":finished=true;return {};
   case "insightDiscoveryRead":return read();
   case "insightAnalysisScope":return {sources:sources.map(s=>({...s,sourcePath:s.path}))};
   case "insightDetail":return saved;
   case "insightDiscoverySource":return excerpt;
   case "insightHistoryLibraries":return {libraries:[]};
   case "materials":return {notes:[material],snapshot:"1",total:1,nextOffset:null};
   default:throw Error("Unexpected action "+args.action);
  }
 });
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
it("does not resume unrelated work or run a model to list changes",async()=>{
 localStorage.setItem("hub.insights.discovery.last.v1","other");
 await mount({question:"/关注"});await click("提问");
 expect(followed).toHaveBeenCalledOnce();expect(invoke).not.toHaveBeenCalled();
 await type("我关注的事情最近有什么变化？");await click("提问");
 expect(workConfig).toMatchObject({question:"我关注的事情最近有什么变化？",scopePolicy:"workspace",notes:[],id:""});
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==="respond")).toHaveLength(1);
});
it("starts from a question in the remembered scope and keeps that Work's grant for follow-ups",async()=>{
 localStorage.setItem("hub.insights.search-scope.v1",JSON.stringify({libraries:[{id:"notes",name:"笔记"}],readings:[{id:"reading-1",name:"预约公告"}]}));
 await mount({question:"下周末的预约有变化吗？"});
 expect(invoke).not.toHaveBeenCalled();
 await click("提问");
 expect(workConfig).toMatchObject({notes:[],searchScope:{libraryIds:["notes"],readingItemKeys:["reading-1"]}});
 localStorage.setItem("hub.insights.search-scope.v1",JSON.stringify({libraries:[{id:"other",name:"其他库"}],readings:[]}));
 await type("再看看周六的安排");await click("发送");
 expect(workConfig.id).toBe("work");expect(workConfig.searchScope).toBeUndefined();
 const heading=host.querySelector('h2[aria-label="本次问题"]')!;
 const findings=host.querySelector('.idd-results')!, followup=host.querySelector('textarea')!;
 expect(heading.textContent).toBe("再看看周六的安排");
 expect(heading.compareDocumentPosition(findings)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(findings.compareDocumentPosition(followup)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

});
it("stops on an unreadable scope preference",async()=>{
 localStorage.setItem("hub.insights.search-scope.v1",'{"libraries":"all","readings":[]}');
 await mount({question:"这周有什么变化？"});await click("提问");
 expect(host.textContent).toContain("上次限定的资料范围无法读取");
 expect(invoke.mock.calls.some(([,v])=>v?.args?.action==="insightDiscoveryPrepare")).toBe(false);
});
it("lets the user correct a rejected scope but preserves an unanswered request for an exact retry",async()=>{
 await mount({question:"周末在哪里见？",materials:[material]});
 invoke.mockRejectedValueOnce("INSIGHT_PREPARE_REJECTED: 所选资料已停用");
 await click("提问");
 const key="hub.insights.discovery.prepare.v1";
 expect(localStorage.getItem(key)).toBeNull();
 expect(host.textContent).toContain("所选资料已停用");
 invoke.mockRejectedValueOnce("连接中断");
 await click("提问");
 const pending=JSON.parse(localStorage.getItem(key)!);
 expect(pending.question).toBe("周末在哪里见？");
 await click("核对上次准备并继续");
 const attempts=invoke.mock.calls.map(([,v])=>v.args).filter(a=>a.action==="insightDiscoveryPrepare");
 expect(attempts[1]).toEqual(attempts[2]);
 expect(localStorage.getItem(key)).toBeNull();
});
it("opens a newer investigation without starting another run or erasing another window's pending request",async()=>{
 const key="hub.insights.discovery.prepare.v1";
 localStorage.setItem(key,JSON.stringify({operationId:"older",action:"insightDiscoveryPrepare"}));
 await mount();
 localStorage.setItem(key,JSON.stringify({operationId:"other-window"}));
 invoke.mockResolvedValueOnce({prepareState:"superseded",workId:"work"});
 await click("核对上次准备并继续");
 expect(JSON.parse(localStorage.getItem(key)!)).toEqual({operationId:"other-window"});
 expect(invoke.mock.calls.some(([,v])=>v.args.action==="insightDiscoveryRead"&&v.args.id==="work")).toBe(true);
 expect(invoke.mock.calls.some(([,v])=>v.args.action==="respond")).toBe(false);
});
it("hides a committed preparation when its source grant has changed",async()=>{
 const key="hub.insights.discovery.prepare.v1";
 localStorage.setItem(key,JSON.stringify({operationId:"reopened",action:"insightDiscoveryPrepare"}));
 await mount();
 invoke.mockResolvedValueOnce({prepareState:"committedUnavailable",workId:"work"});
 await click("核对上次准备并继续");
 expect(localStorage.getItem(key)).toBeNull();
 expect(localStorage.getItem("hub.insights.discovery.last.v1")).toBe("work");
 expect(host.textContent).toContain("资料权限已改变");
 expect(invoke.mock.calls.some(([,v])=>v.args.action==="respond")).toBe(false);
});
it("compares a matched real locator in the original Work, exposes quotes, and updates once",async()=>{
 const oldText="## 发现\n原计划在公园野餐。\n## 适用条件\n天气晴朗时适用。";
 items=[{...saved,snapshot:{...saved.snapshot!,text:oldText}}];
 await mount({materials:[material],question:"这会改变我上次的判断吗？"},items[0]);
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==="insightDiscoveryPrepare")).toHaveLength(0);await click("提问");
 expect(workConfig).toMatchObject({id:"work",targetInsightId:saved.id,targetRevision:5,notes:[material.locator]});
 expect(host.textContent).toContain("场地改到活动室");expect(host.textContent).toContain("人数尚未确认");
 expect(host.querySelector(".idd-compare-grid section")?.textContent).toContain("原计划在公园野餐");
 expect(host.querySelector(".idd-compare-grid section")?.textContent).not.toContain("天气晴朗时适用");
 await click("查看原文位置");expect(host.textContent).toContain(excerpt.content);await click("返回发现");
 await type("保留这条");await click("发送");expect(save).not.toHaveBeenCalled();
 expect(host.textContent).toContain("要保留原判断，还是采用本次结果");
 await type("更新这条");await click("发送");expect(save).toHaveBeenCalledOnce();
 expect(save.mock.calls[0]).toEqual([origin,expect.objectContaining({findingPointer:"/findings/0"}),saved,[],[],"revise"]);
 await type("更新这条");await click("发送");expect(save).toHaveBeenCalledOnce();
});
it("asks which candidate to retain, then carries the saved identity into a real follow-up",async()=>{
 count=2;await mount({materials:[material],question:"周六怎么安排？"});await click("提问");
 await type("保留这条");await click("发送");expect(save).not.toHaveBeenCalled();
 await click("食物安排沿用原计划");expect(save.mock.calls[0][1].findingPointer).toBe("/findings/1");
 await type("那人数有没有变化？");await click("发送");
 expect(workConfig).toMatchObject({id:"work",question:"那人数有没有变化？",targetInsightId:saved.id,targetRevision:5});
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==="respond")).toHaveLength(2);
});
it("uses the selected page as the starting point exactly once for a shortcut",async()=>{
 const selected={...material,locator:{...material.locator,pageId:"chapter-2"}};
 await mount({materials:[selected],launchKey:"command-one"});
 const calls=invoke.mock.calls.map(([,v])=>v.args);
 expect(calls.filter(c=>c.action==="insightDiscoveryPrepare")).toHaveLength(1);
 expect(workConfig).toMatchObject({id:"",operationId:"command-one",notes:[selected.locator],scopePolicy:"workspace"});
 expect(workConfig.targetInsightId).toBeUndefined();
 expect(calls.filter(c=>c.action==="respond")).toHaveLength(1);
 expect(host.querySelector("textarea")).toBeNull();expect(host.textContent).toContain("野餐改在活动室");
 await click("进一步追问");expect(host.querySelector("textarea")).toBeTruthy();
});
it("continues a saved shortcut finding with the original work and sources",async()=>{
 await mount({materials:[material],launchKey:"follow-shortcut"});
 await click("保留这条发现");await click("加入后续记录");
 expect(host.querySelector("textarea")).toBeTruthy();
 await type("再核对一下集合地点");await click("提问");
 expect(workConfig).toMatchObject({id:"work",targetInsightId:saved.id,targetRevision:5,question:"再核对一下集合地点"});
 expect(workConfig.scopePolicy).toBeUndefined();
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==="respond")).toHaveLength(2);
});
it("keeps a recovered investigation distinct and starts the requested shortcut in one click afterwards",async()=>{
 const deferred={...material,title:"新选中的笔记",locator:{...material.locator,documentId:"new-note"}};
 const oldQuestion="原先在核对哪一天？";
 localStorage.setItem("hub.insights.discovery.prepare.v1",JSON.stringify({operationId:"recover-A",action:"insightDiscoveryPrepare",id:"",question:oldQuestion,notes:[material.locator]}));
 await mount({materials:[deferred],launchKey:"start-B"});
 expect(invoke.mock.calls.some(([,v])=>v.args.action==="respond")).toBe(false);
 await click("核对上次准备并继续");
 expect(host.querySelector('[aria-label="本次问题"]')?.textContent).toBe(oldQuestion);
 expect(host.querySelector('[aria-label="查找起点"]')?.textContent).toBe(material.title);
 expect(workConfig.operationId).toBe("recover-A");
 await click("从「新选中的笔记」开始新发现");
 expect(workConfig).toMatchObject({id:"",operationId:"start-B",notes:[deferred.locator],scopePolicy:"workspace"});
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==="respond")).toHaveLength(2);
});
it("does not infer a previous finding from a question or matching source",async()=>{
 items=[saved];await mount({materials:[material],question:"这会改变我上次的判断吗？"});await click("提问");
 expect(workConfig).toMatchObject({id:"",question:"这会改变我上次的判断吗？"});
 expect(workConfig.targetInsightId).toBeUndefined();
});
it("opens clues on Enter, preserves IME and Shift+Enter, and restores focus without granting a library",async()=>{
 await mount({question:"/资料"});
 const input=host.querySelector("textarea")!;
 const enter=(options:KeyboardEventInit={})=>act(async()=>{input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true,...options}));});
 expect(document.activeElement).toBe(input);
 expect(host.querySelector("dialog, .agent-material-picker, .agent-library-picker")).toBeNull();
 await enter({isComposing:true});await enter({keyCode:229});await enter({shiftKey:true});
 expect(invoke).not.toHaveBeenCalled();
 await enter();expect(host.querySelector('dialog[aria-label="添加本次起点线索"] .idd-materials')).toBeTruthy();
 expect(host.querySelector(".agent-library-picker")).toBeNull();
 await act(async()=>host.querySelector<HTMLInputElement>(".agent-material-choice input")!.click());
 await act(async()=>document.activeElement!.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})));
 expect(host.querySelector("dialog")).toBeNull();
 expect(document.activeElement).toBe(input);
 expect(host.querySelector('[aria-label="本次资料"]')?.textContent).toBe(material.title);
 expect(localStorage.getItem("hub.insights.search-scope.v1")).toBeNull();
 expect(invoke.mock.calls.some(([,v])=>v.args.action==="respond")).toBe(false);
});
it("explicitly restores a delivered finding without running or duplicating an already saved origin",async()=>{
 localStorage.setItem("hub.insights.discovery.last.v1","work");finished=true;
 items=[{...saved,snapshot:{...saved.snapshot!,findingPointer:"/findings/0"} as Insight["snapshot"]}];
 await mount();expect(invoke.mock.calls.every(([,v])=>v.args.action==="insightDiscoveryRead")).toBe(true);await click("恢复上次调查（不重新运行）");
 expect(host.textContent).toContain("已恢复上次调查（未重新运行）");
 expect(host.textContent).toContain("已保留，已进入发现列表");
 await type("保留这条");await click("发送");expect(host.textContent).toContain("已经保留");
 expect(save).not.toHaveBeenCalled();expect(invoke.mock.calls.filter(([,v])=>v.args.action==="respond")).toHaveLength(0);
});
it("reports the current question and selected notes for a host-selected comparison",async()=>{
 const listener=vi.fn();
 await mount({materials:[material]},undefined,listener);await type("和上周相比，集合地点变了吗？");
 expect(listener.mock.calls[listener.mock.calls.length-1][0]).toEqual({question:"和上周相比，集合地点变了吗？",materials:[material]});
 expect(invoke).not.toHaveBeenCalled();
});

it("tracks an authorized result before or after retention, and rechecks its origin at handoff",async()=>{
 const track=vi.fn(), session=vi.fn(),busy=vi.fn();
 await mount({question:"周末如何安排？"},undefined,undefined,{onTrackTopic:track,onSessionStateChange:session,onBusyChange:busy});
 expect(session).toHaveBeenLastCalledWith(false);
 await click("提问");expect(session).toHaveBeenLastCalledWith(true);expect(busy).toHaveBeenCalledWith(true);expect(busy).toHaveBeenLastCalledWith(false);
 await click("转为持续留意");
 expect(track).toHaveBeenCalledWith({workId:"work",title:"周末如何安排？",body:"野餐改在活动室"});
 expect(save).not.toHaveBeenCalled();await click("保留这条发现");expect(buttons("转为持续留意")).toHaveLength(1);
 const original=invoke.getMockImplementation()!;
 invoke.mockImplementation(async(command,payload)=>{
  const value=await original(command,payload);
  if(payload.args.action==="insightDiscoveryRead")value.results.candidates=[{eligibility:"unavailable",reason:"原文权限已改变",findingPointer:"/findings/0"}];
  return value;
 });
 await click("转为持续留意");
 expect(track).toHaveBeenCalledTimes(1);expect(buttons("转为持续留意")).toHaveLength(0);
 expect(host.textContent).not.toContain("野餐改在活动室");expect(host.textContent).not.toContain("正式分析回答");
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==="respond")).toHaveLength(1);
});

it.each(["noFinding","incomplete"] as const)("preserves the %s outcome, and only a completed check can become a topic",async outcome=>{
 const track=vi.fn();
 const original=invoke.getMockImplementation()!;
 invoke.mockImplementation(async(command,payload)=>{
  const value=await original(command,payload);
  if(payload.args.action==="insightDiscoveryRead"){value.discoveryOutcome=outcome;value.results.candidates=[];}
  return value;
 });
 await mount({question:"这周有什么变化？"},undefined,undefined,{onTrackTopic:track});await click("提问");
 if(outcome==="noFinding"){
  expect(host.textContent).toContain("已查完，本次没有值得提醒的发现");await click("转为持续留意");
  expect(track).toHaveBeenCalledWith({workId:"work",title:"这周有什么变化？",body:"正式分析回答"});
 }else{
  expect(host.textContent).toContain("关键资料不足，本次未能查完");expect(buttons("转为持续留意")).toHaveLength(0);
  await click("补充线索并继续");expect(host.querySelector("dialog .idd-materials")).toBeTruthy();
  await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="关闭对话框"]')!.click());
  expect(document.activeElement).toBe(host.querySelector("textarea"));
  await click("调整查找范围并新提问");expect(host.querySelector('dialog[aria-label="查找范围与自动观察"]')).toBeTruthy();
  expect(host.querySelector('[aria-label="本次发现"]')).toBeNull();
  expect(localStorage.getItem("hub.insights.discovery.last.v1")).toBe("work");
 }
 expect(invoke.mock.calls.filter(([,v])=>v?.args?.action==="respond")).toHaveLength(1);
});

it("hides a stale last-work link and does not start an investigation while checking it",async()=>{
 localStorage.setItem("hub.insights.discovery.last.v1","missing");
 invoke.mockRejectedValue(new Error("调查已不可用"));
 await mount();expect(buttons("恢复上次调查（不重新运行）")).toHaveLength(0);
 expect(invoke.mock.calls.every(([,v])=>v.args.action==="insightDiscoveryRead")).toBe(true);
});

it("lets a question use the 32nd note when no slot is reserved for a current page",async()=>{
 const selected=Array.from({length:31},(_,i)=>({...material,locator:{...material.locator,documentId:String(i)}}));
 await mount({question:"周末有哪些变更？",materials:selected});
 await click("添加线索");
 const checkbox=host.querySelector<HTMLInputElement>(".agent-material-choice input")!;
 expect(checkbox.disabled).toBe(false);await act(async()=>checkbox.click());
 await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="关闭对话框"]')!.click());
 await click("提问");expect(workConfig.notes).toHaveLength(32);
});

it("reconciles a failed run acknowledgement before retrying so a delivered result is never run twice",async()=>{
 const original=invoke.getMockImplementation()!;
 invoke.mockImplementation(async(command,payload)=>{
  const value=await original(command,payload);
  if(payload.args.action==="respond")throw Error("未收到运行回执");
  return value;
 });
 await mount({question:"周末还有变化吗？"});await click("提问");
 expect(host.querySelector('[role="alert"]')?.textContent).toContain("未收到运行回执");
 expect(buttons("转为持续留意")).toHaveLength(0);
 await click("重试本轮调查");expect(host.querySelector(".idd-finding")?.textContent).toContain("野餐改在活动室");
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==="respond")).toHaveLength(1);
});
