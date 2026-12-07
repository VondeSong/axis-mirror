// @vitest-environment jsdom
import {act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {AgentActivity,type ActivityEvent,type ActivityRun} from "./AgentActivity";
import {ActivityIdentity,activityOperation,activitySites} from "./AgentActivityIdentity";
const {invoke}=vi.hoisted(()=>({invoke:vi.fn()}));
it("distinguishes public file acquisition from browser interaction",()=>{
 expect(activityOperation({kind:"tool",operation:"fetchFile"} as ActivityEvent)).toBe("download");
 expect(activityOperation({kind:"tool",operation:"analyzeFiles"} as ActivityEvent)).toBe("compute");
});
vi.mock("@tauri-apps/api/core",()=>({invoke}));
let host:HTMLDivElement,root:Root;
beforeEach(()=>{Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});host=document.createElement("div");document.body.append(host);root=createRoot(host);invoke.mockReset();invoke.mockResolvedValue(null);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
const event=(patch:Partial<ActivityEvent>={}):ActivityEvent=>({id:"search",kind:"tool",operation:"search",label:"读取（旧标题）",state:"completed",createdAt:3000,sequence:1,...patch});
const run=(events:ActivityEvent[]):ActivityRun=>({runId:"r",revision:1,state:"completed",running:false,startedAt:0,finishedAt:5000,steps:events.length,events});
it("updates the same open local receipt when the result arrives",async()=>{
 const pending=event({operation:"capability",toolName:"hub_search_notes",label:"搜索相关笔记",state:"running"});
 const props={...run([pending]),native:true,running:true,workId:"local",currentWorkRevision:1,authorizationVersion:1};
 const render=(events:ActivityEvent[])=>act(async()=>root.render(<AgentActivity value={{...props,events}}/>));
 await render([pending]);
 const group=host.querySelector<HTMLDetailsElement>(".agent-operation-group")!;
 await act(async()=>group.querySelector("summary")!.click());
 const row=group.querySelector<HTMLDetailsElement>(".agent-tool-activity")!;
 await act(async()=>row.querySelector("summary")!.click());
 expect(row.open).toBe(true);
 expect(invoke).not.toHaveBeenCalled();
 await render([{...pending,state:"completed",resultCount:0,label:"搜索相关笔记 · 返回 0 条候选",resultRef:{recordId:"saved",sha256:"a".repeat(64)}}]);
 expect(group.querySelector(".agent-tool-activity")).toBe(row);
 expect(group.open && row.open).toBe(true);
 expect(group.querySelector(".agent-phase-label")?.textContent).toContain("返回 0 条候选");
 expect(row.querySelector("[data-activity-icon]")?.getAttribute("data-activity-icon")).toBe("search");
 expect(invoke).toHaveBeenCalledTimes(1);
});
it.each([
 ["hub_search_notes","search"],["hub_read_note","read"],["hub_list_libraries","directory"],
 ["hub_list_note_sources","sourceList"],["hub_resolve_link","resolveLink"],["unknown","tool"],
])("classifies shared Hub capability %s by its actual name", (toolName,expected)=>{
 expect(activityOperation(event({operation:"capability",toolName}))).toBe(expected);
 expect(activityOperation(event({operation:"mcp",toolName}))).toBe("mcp");
});
it("uses the structured operation icon in the timeline and leaves the timer independent",async()=>{
 const e=event();expect(activityOperation(e)).toBe("search");
 await act(async()=>root.render(<AgentActivity value={run([e])}/>));
 await act(async()=>host.querySelector<HTMLButtonElement>('.agent-activity-toggle')!.click());
 expect(host.querySelector('.agent-activity-toggle')?.textContent).toBe('用时 5 秒');
 expect(host.querySelector('.agent-activity-step [data-activity-icon]')?.getAttribute('data-activity-icon')).toBe('search');
});
it("keeps first sequence and user disclosure when a streamed item has a later update time",async()=>{
 const early=event({id:"early",createdAt:9000,sequence:1,label:"首次事件",detail:"操作详情"});
 const later=event({id:"later",kind:"message",createdAt:2000,sequence:2,label:"后续说明"});
 await act(async()=>root.render(<AgentActivity value={{...run([later,early]),running:true}}/>));
 const group=host.querySelector<HTMLDetailsElement>('.agent-tool-activity')!;
 await act(async()=>group.querySelector('summary')!.click());expect(group.open).toBe(true);
 await act(async()=>root.render(<AgentActivity value={{...run([later,{...early,updatedAt:20000,label:"首次事件更新"}]),running:true}}/>));
 expect(host.querySelector('.agent-activity-events')?.firstElementChild?.contains(group)).toBe(true);
 expect(group.open).toBe(true);expect(group.textContent).toContain('首次事件更新');
});
it("deduplicates real public origins and refuses unsafe website references",()=>{
 const sites=activitySites([event({url:"https://github.com/a",sourceRefs:[{url:"https://github.com/b"},{url:"http://127.0.0.1/x"},{url:"https://user:secret@example.com"},{url:"https://notion.so/doc"}]})]);
 expect(sites.map(s=>new URL(s.url).hostname)).toEqual(["github.com","notion.so"]);
});
it("uses one icon for a main site and its language variant without folding independent subdomains",()=>{
 const sites=activitySites([event({sourceRefs:[
   {url:"https://en.chateauversailles.fr/a"},{url:"https://www.chateauversailles.fr/b"},
   {url:"https://chateauversailles.fr/c"},{url:"https://tickets.chateauversailles.fr/d"},
   {url:"https://fr.example.org/e"},{url:"https://fr.example.net/f"}
 ]})]);
 expect(sites.map(site=>site.hosts)).toEqual([
   ["en.chateauversailles.fr","www.chateauversailles.fr","chateauversailles.fr"],
   ["tickets.chateauversailles.fr"],["fr.example.org"],["fr.example.net"]
 ]);
 expect(sites[0].url).toBe("https://chateauversailles.fr/c");
});
it("keeps a fixed fallback on icon failure and derives avatars only from actual identities",async()=>{
 invoke.mockRejectedValue(new Error("offline"));
 await act(async()=>root.render(<ActivityIdentity workId="identity-failure" events={[event({url:"https://github.com/a",agentIds:["actual-child"]}),event({url:"https://github.com/b",label:"两个代理已完成"})]}/>));
 expect(invoke).toHaveBeenCalledTimes(1);expect(invoke).toHaveBeenCalledWith("agent_investigation",{args:expect.objectContaining({action:"websiteIcon",id:"identity-failure",url:"https://github.com/a"})});expect(host.querySelectorAll('.agent-site-icon')).toHaveLength(1);
 expect(host.querySelectorAll('.agent-avatar')).toHaveLength(1);expect(host.querySelector('.agent-site-icon img')).toBeNull();
 expect(host.querySelector('svg[aria-label="子代理 -child"]')).not.toBeNull();
});

const tinyPng="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6JXsAAAAASUVORK5CYII=";
it.each([[tinyPng,true],["data:image/svg+xml;base64,PHN2Zy8+",false],["https://untrusted.example/icon.png",false]])("accepts only an inert host-approved raster icon (%s)",async(dataUrl,accepted)=>{
 invoke.mockResolvedValue({dataUrl});
 await act(async()=>root.render(<ActivityIdentity workId={'raster-'+dataUrl} events={[event({url:'https://github.com/a'})]}/>));
 const img=host.querySelector('.agent-site-icon img');
 expect(!!img).toBe(accepted);
 if(img){expect(img.getAttribute('width')).toBe('16');expect(img.getAttribute('height')).toBe('16');expect(img.getAttribute('alt')).toBe('');}
});
it("does not let an old icon request replace the current work or survive scope removal",async()=>{
 let resolveOld!:(value:{dataUrl:string})=>void;
 invoke.mockImplementation((_command,{args})=>args.id==='late-icon-old'?new Promise(resolve=>{resolveOld=resolve;}):Promise.resolve({dataUrl:tinyPng}));
 await act(async()=>root.render(<ActivityIdentity workId="late-icon-old" events={[event({url:'https://github.com/a'})]}/>));
 await act(async()=>root.render(<ActivityIdentity workId="late-icon-current" events={[event({url:'https://developers.openai.com/a'})]}/>));
 await act(async()=>resolveOld({dataUrl:'data:image/x-icon;base64,AAAA'}));
 expect(host.querySelector('.agent-site-icon')?.getAttribute('aria-label')).toBe('developers.openai.com');
 expect(host.querySelector('.agent-site-icon img')?.getAttribute('src')).toBe(tinyPng);
 await act(async()=>root.render(<ActivityIdentity events={[event({url:'https://developers.openai.com/a'})]}/>));
 expect(host.querySelector('.agent-site-icon img')).toBeNull();
});
