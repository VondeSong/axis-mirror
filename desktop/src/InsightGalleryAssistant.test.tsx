// @vitest-environment jsdom
import {act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {AgentPanelContext,CurrentAssistantChatContext} from "./StandaloneAgentLauncher";
import {useInsightGalleryAssistant} from "./InsightGalleryAssistant";
import {loadInsightGallerySkills} from "./InsightGallerySkills";
import type {Insight} from "./InsightTypes";

const {invoke,start,account}=vi.hoisted(()=>({invoke:vi.fn(),start:vi.fn(),account:{selected:"desktop",loaded:true,busy:false,current:{scopeId:"alpha"}}}));
vi.mock("@tauri-apps/api/core",()=>({invoke}));
vi.mock("./CodexAccounts",()=>({getCodexAccountSnapshot:()=>account,useCodexAccounts:()=>account,refreshCodexAccounts:vi.fn()}));
vi.mock("./InsightDiscovery",()=>({startDiscoveryRun:start}));
let root:Root,bridge:ReturnType<typeof useInsightGalleryAssistant>;
const open=vi.fn();
const finding={id:"a",workId:"source-work",headRevision:2,validity:"available",snapshot:{text:"记录里的这条发现",origin:{runId:"r2",generatedAt:Date.UTC(2026,11,3,12)},findingPointer:"/report/findings/3",sourceCitations:[{evidenceId:"e1"}]}} as unknown as Insight;
const status={work:{id:"chat",revision:1,authorizationVersion:1,state:"ready",grant:{libraryIds:["lib"]}},lifecycle:{}};
let sourceOk=true,failBind=false;
const key="hub.insights.gallery.chat.v1.desktop.alpha";
const actions=()=>invoke.mock.calls.filter(([cmd])=>cmd==="agent_investigation").map(([,payload])=>payload.args);
async function ask(text:string,item?:Insight) {let ok=false;await act(async()=>{ok=await bridge.ask(text,item);});return ok;}
async function askLens(text:string,names:readonly string[]) {let ok=false;await act(async()=>{ok=await bridge.askLens(text,names,"回看本周");});return ok;}
function Harness(){bridge=useInsightGalleryAssistant();return null;}

beforeEach(async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  const {webcrypto}=await vi.importActual<{webcrypto:Crypto}>("node:crypto");
  vi.stubGlobal("crypto",webcrypto);
  localStorage.clear();vi.clearAllMocks();sourceOk=true;failBind=false;account.current.scopeId="alpha";
  start.mockResolvedValue(undefined);
  invoke.mockImplementation(async(cmd,payload)=>{
    if(cmd==="list_libraries")return [{id:"lib",provider:"obsidian"}];
    const args=payload.args;
    if(args.action==="insightDetail")return {...finding,id:args.insightId};
    if(args.action==="insightSource"){if(!sourceOk)throw Error("当前不能访问该修订的来源");return {evidenceId:"e1",excerpt:{title:"原记录"}};}
    if(args.action==="message" && failBind)throw Error("连接中断");
    if(["status","create","message","followup"].includes(args.action))return {...status, work:{...status.work,id:args.id??"chat"}};
    throw Error(args.action);
  });
  root=createRoot(document.createElement("div"));
  await act(async()=>root.render(<AgentPanelContext.Provider value={open}><Harness/></AgentPanelContext.Provider>));
});
afterEach(async()=>{await act(async()=>root.unmount());vi.unstubAllGlobals();});

it("opens the precise verified finding in its original work with prefilled editable draft and resumes without sending another turn",async()=>{
  expect(await ask("继续聊",finding)).toBe(true);
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({workId:"source-work",question:expect.objectContaining({text:"继续聊",finding:{id:"a",revision:2,workId:"source-work"}})}));
  expect(open.mock.lastCall?.[0].gallery.label).toBe("第 4 条发现");
  expect(await ask("",{...finding,id:"b"})).toBe(true);
  expect(open.mock.lastCall?.[0].question.finding.id).toBe("b");
  expect(open.mock.lastCall?.[0].question.text).toBe("");
  await act(async()=>{bridge.resume?.();});
  expect(open.mock.lastCall?.[0].question.text).toBe("");
  expect(actions().map(a=>a.action)).not.toContain("message");
  expect(start).not.toHaveBeenCalled();
  expect(actions().filter(a=>a.action==="insightSource").map(a=>a.insightId)).toEqual(["a","b","b"]);
  sourceOk=false;
  expect(await ask("继续聊",finding)).toBe(false);
  expect(open).toHaveBeenCalledTimes(3);
  expect(await ask("另一个问题")).toBe(true);
  expect(actions().slice(-1)[0]).toMatchObject({action:"message",initialRequest:true,text:"另一个问题"});
});

it("sends an explicitly submitted question bound to a finding directly to its original work",async()=>{
  let ok=false;
  await act(async()=>{ok=await bridge.sendForFinding("建个周末的保养待办",finding);});
  expect(ok).toBe(true);
  expect(actions().slice(-1)[0]).toMatchObject({id:"source-work",action:"message",text:expect.stringContaining("建个周末的保养待办")});
  expect(actions().slice(-1)[0]?.text).toContain("第 4 条发现");
  expect(actions().filter(a=>a.action==="create")).toHaveLength(0);
  expect(start).toHaveBeenCalledTimes(1);
});

it("reuses the first work and message receipt across a failed scope binding and continues committed turns",async()=>{
  localStorage.setItem(key,"{");
  failBind=true;
  expect(await ask("我的问题")).toBe(false);
  expect(start).not.toHaveBeenCalled();expect(open).not.toHaveBeenCalled();
  failBind=false;
  expect(await ask("我的问题")).toBe(true);
  const bindings=actions().filter(a=>a.action==="message");
  expect(bindings).toHaveLength(2);
  expect(bindings[0]).toEqual(bindings[1]);
  expect(bindings[1]).toMatchObject({initialRequest:true,setLibraryIds:["lib"],text:"我的问题"});
  expect(actions().filter(a=>a.action==="create")).toHaveLength(1);
  await act(async()=>{bridge.resume?.();});
  expect(start).toHaveBeenCalledTimes(1);
  expect(await ask("追问")).toBe(true);
  expect(actions().slice(-1)[0]).toMatchObject({id:"chat",action:"message",text:"追问"});
  expect(actions().slice(-1)[0]).not.toHaveProperty("setLibraryIds");
  account.current.scopeId="beta";
  expect(await ask("新账号")).toBe(true);
  expect(actions().filter(a=>a.action==="create")).toHaveLength(2);
});

it("continues an accessible finding by its original report position without saving the source text as a user claim",async()=>{
  await ask("",finding);
  expect(await ask("为什么")).toBe(true);
  expect(actions().slice(-1)[0]).toMatchObject({id:"source-work",action:"message",text:expect.stringContaining("第 4 条发现")});
  expect(actions().slice(-1)[0]?.text).not.toContain("/report/");
  expect(actions().slice(-1)[0]?.text).not.toContain(finding.snapshot!.text);
  expect(actions().filter(a=>a.action==="create")).toHaveLength(0);
});

it("rejects an overlong first turn before allocating a conversation",async()=>{
  expect(await ask("问".repeat(2001))).toBe(false);
  expect(actions()).toHaveLength(0);
});

it("lists only the current implicitly available skills and exposes their catalog labels",async()=>{
  const eligible = {name:"weekly-check",title:"每周核对",description:"对照记录"};
  invoke.mockResolvedValueOnce({skills:[
    {...eligible,available:true,allowImplicitInvocation:true,version:"v1"},
    {...eligible,name:"manual",available:true,allowImplicitInvocation:false},
    {...eligible,name:"paused",available:false,allowImplicitInvocation:true},
  ]});
  expect(await loadInsightGallerySkills()).toEqual([eligible]);
  expect(actions()).toEqual([{action:"skills"}]);
  invoke.mockResolvedValueOnce({skills:[]});
  expect(await loadInsightGallerySkills()).toEqual([]);
});

it("sends lens choices separately from the full opening and reuses the receipt across retries",async()=>{
  const prompt = "$my-explicit " + "问".repeat(2000-"$my-explicit ".length);
  failBind=true;
  expect(await askLens(prompt,["weekly-check","hub-research","weekly-check"])).toBe(false);
  failBind=false;
  expect(await askLens(prompt,["hub-research","weekly-check"])).toBe(true);
  expect(actions().filter(a=>a.action==="create")).toEqual([expect.objectContaining({goal:prompt})]);
  expect(open.mock.lastCall?.[0]).toMatchObject({gallery:{label:"视角 · 回看本周"}});
  await act(async()=>{bridge.resume?.();});
  expect(open.mock.lastCall?.[0]).not.toHaveProperty("question");
  expect(open.mock.lastCall?.[0].gallery.label).toBe("视角 · 回看本周");
  const sent=actions().filter(a=>a.action==="message");
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual(sent[1]);
  expect(sent[1]).toMatchObject({text:prompt,lensSkillNames:["hub-research","weekly-check"],initialRequest:true});
  expect(await askLens("问".repeat(4001),["weekly-check"])).toBe(false);
  expect(await askLens("没有推荐",[])).toBe(true);
  expect(actions().slice(-1)[0]).not.toHaveProperty("lensSkillNames");
  expect(await ask("自由追问")).toBe(true);
  expect(open.mock.lastCall?.[0].gallery.label).toBe("自由提问");
  expect(actions().slice(-1)[0]).not.toHaveProperty("lensSkillNames");
});

it("opens a separate lens while the preceding conversation is running",async()=>{
  await ask("开场白");
  const fallback=invoke.getMockImplementation()!;
  invoke.mockImplementation(async(cmd,payload)=>payload?.args.action==="status" ? {...status,runActive:true} : fallback(cmd,payload));
  expect(await askLens("看看进展",["hub-statistics"])).toBe(true);
  expect(actions().slice(-1)[0]).toMatchObject({action:"message",initialRequest:true,text:"看看进展",lensSkillNames:["hub-statistics"]});
  expect(start).toHaveBeenCalledTimes(2);
  expect(actions().filter(a=>a.action==="create")).toHaveLength(2);
});

it("starts a lens and a free question independently from an open finding",async()=>{
  await ask("",finding);
  expect(await askLens("回看本周",["hub-research"])).toBe(true);
  expect(actions().slice(-1)[0]).toMatchObject({action:"message",id:"chat",initialRequest:true,text:"回看本周",lensSkillNames:["hub-research"]});
  await ask("",finding);
  await act(async()=>{expect(await bridge.askNew("最近有什么变化")).toBe(true);});
  expect(actions().slice(-1)[0]).toMatchObject({id:"chat",initialRequest:true,text:"最近有什么变化"});
  expect(actions().filter(a=>a.action==="create")).toHaveLength(2);
  expect(bridge.resumeTitle).toBe("最近有什么变化");
});

it("resumes the current assistant history selection without resurrecting the former finding",async()=>{
  await ask("",finding);
  invoke.mockClear();
  await act(async()=>root.render(<AgentPanelContext.Provider value={open}><CurrentAssistantChatContext.Provider value={{id:"history-work",title:"另一段历史对话"}}><Harness/></CurrentAssistantChatContext.Provider></AgentPanelContext.Provider>));
  expect(bridge.resumeTitle).toBe("另一段历史对话");
  await act(async()=>{bridge.resume?.();});
  expect(actions()).toEqual([{action:"status",id:"history-work"}]);
  expect(open).toHaveBeenLastCalledWith(null);
  expect(start).not.toHaveBeenCalled();
});

it("grants only exact notePages without expanding to their parent library when asking from gallery",async()=>{
  const notePage={kind:"note" as const,libraryId:"lib",documentId:"doc-only",pageId:"p-1"};
  localStorage.setItem("hub.insights.search-scope.v1",JSON.stringify({libraries:[],readings:[],notePages:[notePage]}));
  expect(await ask("只看这一页")).toBe(true);
  expect(actions().slice(-1)[0]).toMatchObject({
    action:"message",
    initialRequest:true,
    setLibraryIds:[],
    addNotes:[notePage],
    addSources:[],
    text:"只看这一页",
  });
});
