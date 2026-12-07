// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ActivityDisclosureProvider, AgentActivity, type ActivityRun } from "./AgentActivity";
import { AgentConversation, type Conversation, type Report } from "./AgentDelivery";

let host:HTMLDivElement,root:Root;
beforeEach(()=>{Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.useRealTimers();});
it("keeps one time disclosure above the timeline and preserves the user's collapse during streaming",async()=>{
 await act(async()=>root.render(<AgentActivity value={run}/>));
 const toggle=host.querySelector<HTMLButtonElement>('.agent-activity-toggle')!;
 expect(host.querySelector('.agent-activity-heading')?.firstElementChild).toBe(toggle);
 expect(toggle.querySelector('.agent-run-time')?.textContent).toMatch(/^已处理 /);
 expect(toggle.getAttribute('aria-expanded')).toBe('true');
 expect(host.querySelector('.agent-spinning')).toBeNull();
 await act(async()=>toggle.click());
 expect(host.querySelector('.agent-activity-events')).toBeNull();
 await act(async()=>root.render(<AgentActivity value={{...run,events:[...run.events,{id:'next',kind:'message',state:'completed',label:'第二次进展',createdAt:2000}]}}/>));
 expect(host.querySelector('.agent-activity-heading')?.firstElementChild).toBe(toggle);
 expect(toggle.getAttribute('aria-expanded')).toBe('false');
 expect(host.querySelector('.agent-live-progress')).toBeNull();
 await expandProcess();
 expect(host.querySelectorAll('.agent-commentary')).toHaveLength(2);
 const group=host.querySelector<HTMLDetailsElement>('.agent-operation-group')!;
 expect(group.open).toBe(false);
 await act(async()=>group.querySelector('summary')!.click());
 expect(group.open).toBe(true);
});
async function expandProcess(){const button=host.querySelector<HTMLButtonElement>(".agent-activity-toggle");if(button?.getAttribute("aria-expanded")==="false")await act(async()=>button.click());}

it("preserves an open diff and two command receipts across a parent toggle and public progress",async()=>{
 const edit:ActivityRun['events'][number]={id:'edit',kind:'tool',origin:'codex-native',operation:'edit',state:'completed',label:'编辑工作区文件',createdAt:2000,detail:'config/settings.yml',fileChanges:[{path:'config/settings.yml',patch:'@@ -4 +4 @@\n-compact: false\n+compact: true',added:1,removed:1}]};
 const command:ActivityRun['events'][number]={id:'command',kind:'tool',origin:'codex-native',operation:'command',state:'running',label:'运行工作区命令',createdAt:2100,detail:'git diff',commandOutput:'正在检查'};
 const previous:ActivityRun['events'][number]={...command,id:'previous',createdAt:2050,state:'completed',commandOutput:'检查完成',exitCode:0};
 const draw=(events:ActivityRun['events'])=>act(async()=>root.render(<ActivityDisclosureProvider isFollowing={()=>true}><AgentActivity value={{...run,native:true,events,workspaceChanges:{files:1,added:1,removed:1,patch:edit.fileChanges![0].patch}}}/></ActivityDisclosureProvider>));
 await draw([edit,previous,command]);
 const select=(s:string)=>host.querySelector<HTMLElement>(s)!;
 const click=(s:string)=>act(async()=>select(s).click());
 async function open(item:HTMLDetailsElement) {await act(async()=>{item.open=true;item.dispatchEvent(new Event('toggle'));});}
 await open(host.querySelector('.agent-operation-group')!);
 for (const item of [...host.querySelectorAll<HTMLDetailsElement>('.agent-tool-activity')]) await open(item);
 await open(host.querySelector('.agent-tool-activity .agent-patch-details')!);
 const fileSummary='.agent-tool-activity .agent-patch-details > summary';
 expect(select(fileSummary).textContent).toContain('settings.yml');
 expect(select(fileSummary).textContent).not.toContain('config/');
 expect(select(fileSummary).title).toBe('config/settings.yml');
 await open(host.querySelector('.agent-patch-details .agent-technical-record')!);
 expect(select('.agent-patch-added').textContent).toContain('+compact: true');
 expect(select('pre[aria-label="当前命令输出"]').textContent).toBe('正在检查');
 expect(select('pre[aria-label="命令输出"]').textContent).toBe('检查完成');
 await click('.agent-activity-toggle');
 expect(host.querySelector('.agent-activity-events')).toBeNull();
 expect(select('.agent-activity > .agent-patch-details > summary').textContent).toContain('本轮文件变更 · 1 个文件');
 await click('.agent-activity-toggle');
 expect(host.querySelectorAll('.agent-tool-activity[open]')).toHaveLength(3);
 expect(select('.agent-patch-added').textContent).toContain('+compact: true');
 expect(select('.agent-patch-details .agent-technical-record[open] pre').textContent).toBe('config/settings.yml');
 const progress:ActivityRun['events'][number]={id:'progress',kind:'message',state:'completed',label:'已核对配置，接着检查预览。',createdAt:2200};
 await draw([edit,previous,{...command,state:'completed',exitCode:0},progress,{...command,id:'new',createdAt:2300}]);
 expect(host.querySelectorAll('.agent-operation-group')).toHaveLength(2);
 expect(select('.agent-operation-group').hasAttribute('open')).toBe(true);
 expect(select('.agent-commentary').textContent).toBe(progress.label);
 expect(host.querySelector('.agent-native-answer')).toBeNull();
});

it("treats commentary before more tools differently from the first final answer",async()=>{
 const progress:ActivityRun['events'][number]={id:'progress',kind:'message',state:'running',label:'检查还在继续。',createdAt:2000};
 const tool:ActivityRun['events'][number]={id:'edit',kind:'tool',operation:'edit',state:'running',label:'检查文件',createdAt:2100};
 const draw=(events:ActivityRun['events'])=>act(async()=>root.render(<ActivityDisclosureProvider isFollowing={()=>true}><AgentActivity value={{...run,native:true,events}}/></ActivityDisclosureProvider>));
 await draw([progress]);
 expect(host.querySelector('.agent-activity-toggle')?.getAttribute('aria-expanded')).toBe('true');
 expect(host.querySelector('.agent-commentary')?.textContent).toBe(progress.label);
 expect(host.querySelector('.agent-native-answer')).toBeNull();
 await draw([{...progress,state:'completed'},tool]);
 expect(host.querySelector('.agent-activity-toggle')?.getAttribute('aria-expanded')).toBe('true');
 await draw([{...progress,state:'completed'},{...tool,state:'completed'},{...progress,id:'answer',kind:'answer',label:'检查完成。',createdAt:2500}]);
 expect(host.querySelector('.agent-activity-toggle')?.getAttribute('aria-expanded')).toBe('false');
 expect(host.querySelector('.agent-native-answer')?.textContent).toBe('检查完成。');
});
it("shows connected operations and permissions without opening the underlying receipts",async()=>{
 const service="app:connector_76869538009648d5b282a4bb21c3d157";
 const browser="browser:https://developers.openai.com";
 const events:ActivityRun["events"]=[
  {id:"issue",kind:"tool",operation:"mcp",toolName:"github.fetch_issue",serviceId:service,state:"completed",label:"读取 GitHub 议题",createdAt:1200},
  {id:"navigate",kind:"tool",operation:"mcp",toolName:"browser_navigate",serviceId:browser,state:"completed",label:"打开网页",detail:"已打开 · developers.openai.com/plugins/concepts/skills",createdAt:1300},
 ];
 await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:"completed",events,capabilities:{webSearch:"disabled",externalTools:[
  {server:service,tools:["github.fetch_issue","github.add_comment_to_issue"],writeRepository:"example/repo"},
  {server:browser,tools:["browser_navigate","browser_snapshot"]},
 ]}}}/>));
 await expandProcess();
 expect(host.querySelector(".agent-activity-toggle")?.textContent).toMatch(/^用时 /);
 expect(host.querySelector(".agent-operation-group")).toBeNull();
 const step=[...host.querySelectorAll<HTMLDetailsElement>(".agent-tool-activity")].find(element=>element.querySelector("summary")?.textContent?.includes("打开网页"))!;
 expect(step.querySelector("summary")?.textContent).toContain("打开网页");
 await act(async()=>step.querySelector("summary")!.click());
 expect(step.open).toBe(true);
 expect(step.textContent).toContain("已打开 · developers.openai.com/plugins/concepts/skills");
 expect(step.textContent).toContain("工具 · browser_navigate");
 expect(host.querySelector(".agent-runtime-details")).toBeNull();
 await act(async()=>host.querySelector<HTMLButtonElement>(".agent-runtime-toggle")!.click());
 const settings=host.querySelector(".agent-runtime-details")!;
 expect(settings.textContent).toContain("内置网页搜索 · 关闭");
 expect(settings.textContent).toContain("GitHub · 读取议题、准备评论草稿");
 expect(settings.textContent).toContain("独立浏览器 · https://developers.openai.com");
});

it("shows the query in the closed row and only attributes explicit matches",async()=>{
 const event:ActivityRun["events"][number]={
  id:"search-with-sources",kind:"webSearch",action:"search",state:"completed",label:"搜索网页",createdAt:2100,
  queries:["第一条问题","第二条问题"],sourceRefs:[
   {url:"https://example.org/from-second",title:"第二条的结果",query:"第二条问题"},
   {url:"https://example.com/batch",title:'<table id="e1">'},
   {url:"https://example.net/unknown",title:"来源归属未知",query:"第三条问题"},
  ],
 };
 await act(async()=>root.render(<AgentActivity value={{...run,events:[event]}}/>));
 const group=host.querySelector<HTMLDetailsElement>(".agent-operation-group")!;
 await act(async()=>group.querySelector("summary")!.click());
 const batch=group.querySelector<HTMLDetailsElement>(".agent-web-activity")!;
 expect(batch.open).toBe(false);
 expect(batch.querySelector(".agent-source-chips")).toBeNull();
 expect(batch.querySelector("summary")?.textContent).toBe("搜索网页 · 第一条问题另 1 条查询");
 await act(async()=>{
   batch.querySelector("summary")!.click();
   await new Promise(resolve=>setTimeout(resolve,0));
 });
 const queries=[...batch.querySelectorAll(".agent-web-queries > li")];
 expect(queries[0].querySelector("a")).toBeNull();
 expect(queries[1].querySelector("a")?.getAttribute("href")).toBe("https://example.org/from-second");
 const unassigned=batch.querySelector('[aria-label="本批返回的来源"]')!;
 expect(unassigned.closest("details")?.querySelector("summary")?.textContent).toBe("本批来源 · 2");
 expect(unassigned.querySelector("a")?.textContent).toBe("example.com");
 expect(unassigned.textContent).toContain("来源归属未知");
 await act(async()=>root.render(<AgentActivity value={{...run,events:[{...event,queries:["第二条问题"]}]}}/>));
 expect(batch.querySelectorAll(".agent-web-queries a")).toHaveLength(3);
 expect(batch.querySelector('[aria-label="本批返回的来源"]')).toBeNull();
});

it("puts a recorded exit code above the closed native command",async()=>{
 const command:ActivityRun["events"][number]={id:"cmd",kind:"tool",operation:"command",origin:"codex-native",
  state:"failed",label:"运行工作区命令",detail:"git status --short\n退出码 9",exitCode:9,createdAt:2100};
 await act(async()=>root.render(<AgentActivity value={{...run,native:true,events:[command]}}/>));
 await act(async()=>host.querySelector<HTMLDetailsElement>(".agent-operation-group")!.querySelector("summary")!.click());
 const step=host.querySelector<HTMLDetailsElement>(".agent-tool-activity")!;
 expect(step.querySelector("summary")?.textContent).toContain("运行工作区命令 · git status");
 expect(step.querySelector(".agent-script-status")?.textContent).toBe("未完成 · 退出码 9");
 expect(step.querySelector<HTMLDetailsElement>("details")?.open).toBe(false);
 expect(step.querySelector("pre")?.textContent).toBe("git status --short");
 await act(async()=>root.render(<AgentActivity value={{...run,native:true,events:[{...command,exitCode:undefined}]}}/>));
 expect(step.querySelector(".agent-script-status")?.textContent).toBe("未完成");
 expect(step.querySelector("pre")?.textContent).toContain("退出码 9");
});

it.each(["following","reading above","opened a step"])("decides once at the first answer when %s",async mode=>{
 const render=(value:ActivityRun)=>act(async()=>root.render(<ActivityDisclosureProvider isFollowing={()=>mode!=="reading above"}>
   <AgentActivity value={value}/>
 </ActivityDisclosureProvider>));
 await render(run);
 const timer=host.querySelector<HTMLButtonElement>(".agent-activity-toggle")!;
 const group=host.querySelector<HTMLDetailsElement>(".agent-operation-group")!;
 if(mode==="opened a step") await act(async()=>group.querySelector("summary")!.click());
 const firstAnswer={id:"stream-answer",kind:"answer" as const,state:"running",label:"首段答复",createdAt:3000};
 await render({...run,events:[...run.events,firstAnswer]});
 expect(timer.getAttribute("aria-expanded")).toBe(mode==="following" ? "false" : "true");
 if(mode==="opened a step") expect(group.open).toBe(true);
 if(mode==="following") await act(async()=>timer.click());
 await render({...run,events:[...run.events,{...firstAnswer,label:"首段答复与增量"}]});
 expect(timer.getAttribute("aria-expanded")).toBe("true");
 expect(host.querySelector('[aria-label="正在生成回答"]')?.textContent).toBe("首段答复与增量");
});
it("keeps public reasoning visible between collapsed tool groups in chronological order",async()=>{
 const events:ActivityRun['events']=[run.events[1],{id:'reason',kind:'reasoning',state:'running',label:'核对两份来源的差异',createdAt:1750},run.events[2]];
 await act(async()=>root.render(<AgentActivity value={{...run,events}}/>));
 const reasoning=host.querySelector('[aria-label="思考摘要"]')!;
 expect(reasoning.textContent).toBe('核对两份来源的差异');
 expect(reasoning.closest('details')).toBeNull();
 expect(reasoning.previousElementSibling?.classList.contains('agent-operation-group')).toBe(true);
 expect(reasoning.nextElementSibling?.classList.contains('agent-operation-group')).toBe(true);
 expect([...host.querySelectorAll<HTMLDetailsElement>('.agent-operation-group')].every(group=>!group.open)).toBe(true);
});
it("keeps unknown web actions grouped and history oldest first",async()=>{
 const events:ActivityRun['events']=[{id:'new',kind:'webSearch',state:'running',label:'最新网页操作',createdAt:3000},{id:'old',kind:'webSearch',state:'completed',label:'最早网页操作',createdAt:1000}];
 await act(async()=>root.render(<AgentActivity value={{...run,events}}/>));
 const phase=host.querySelector<HTMLDetailsElement>('.agent-operation-group')!;
 expect(phase.querySelector('summary')?.textContent).toBe('网页操作 · 2 步');
 await act(async()=>phase.querySelector('summary')!.click());
 const rows=phase.querySelectorAll('.agent-web-activity > summary');
 expect(rows[0].textContent).toContain('最早网页操作');
 expect(rows[1].textContent).toContain('最新网页操作');
 expect(host.textContent).not.toContain('联网记录说明');
});

it("keeps the live web summary steady across successive queries and publishes the final site count",async()=>{
 const sources=(first:number)=>Array.from({length:4},(_,index)=>({url:`https://site-${first+index}.example.org/article`}));
 const search:ActivityRun['events'][number]={id:'first',kind:'webSearch',action:'search',state:'completed',label:'搜索网页',queries:['第一批查询'],sourceRefs:sources(1),errorCount:1,createdAt:3000};
 const next:ActivityRun['events'][number]={...search,id:'second',action:'other',state:'running',queries:[],sourceRefs:[],errorCount:0,createdAt:4000};
 const draw=(events:ActivityRun['events'],running=true)=>act(async()=>root.render(<AgentActivity value={{...run,events,running,state:running?'investigating':'completed',finishedAt:running?null:6000}}/>));
 await draw([]);
 expect(host.querySelector('.agent-live-status')?.textContent).toBe('正在思考');
 await draw([search]);
 const phase=host.querySelector<HTMLDetailsElement>('.agent-operation-group')!;
 const summary=phase.querySelector('summary')!;
 const label=summary.querySelector('.agent-phase-label')!;
 expect(label.textContent).toBe('网页检索 · 1 步');
 expect(phase.querySelector('.agent-web-details')?.textContent).toContain('本批 1 项未能获取');
 expect(summary.querySelectorAll('.agent-site-icon')).toHaveLength(3);
 expect(summary.textContent).not.toContain('个站点');
 expect(host.querySelector('.agent-live-status')).toBeNull();
 await act(async()=>summary.click());
 await draw([search,next]);
 expect(label.textContent).toBe('网页检索 · 2 步');
 expect(phase.classList.contains('agent-operation-active')).toBe(true);
 expect(host.querySelector('.agent-live-status')).toBeNull();
 await draw([search,{...next,action:'search',state:'completed',queries:['第二批查询'],sourceRefs:sources(5)}]);
 expect(label.textContent).toBe('网页检索 · 2 步');
 expect(phase.classList.contains('agent-operation-active')).toBe(false);
 expect(host.querySelector('.agent-live-status')).toBeNull();
 expect(summary.textContent).not.toContain('个站点');
 expect(phase.open).toBe(true);
 const queries=[...phase.querySelectorAll('.agent-web-activity > summary')].map(row=>row.textContent);
 expect(queries).toEqual(['搜索网页 · 第一批查询','搜索网页 · 第二批查询']);
 await draw([search,{...next,action:'search',state:'completed',queries:['第二批查询'],sourceRefs:sources(5)}],false);
 expect(label.textContent).toBe('网页检索 · 2 步');
 expect(summary.textContent).not.toContain('个站点');
 expect(phase.open).toBe(true);
});
it("updates a phase title and preserves its disclosure when tools and summaries arrive",async()=>{
 const initial:ActivityRun={...run,events:[run.events[0],{...run.events[1],state:'running'}]};
 await act(async()=>root.render(<AgentActivity value={initial}/>));
 const phase=host.querySelector<HTMLDetailsElement>('.agent-operation-group')!;
 expect(phase.querySelector('summary')?.textContent).toBe('正在读取原文');
 await act(async()=>phase.querySelector('summary')!.click());
 await act(async()=>root.render(<AgentActivity value={{...run,events:[...run.events,{id:'thinking',kind:'reasoning',state:'running',label:'核对引用范围',createdAt:2000}]}}/>));
 expect(host.querySelector('.agent-operation-group')).toBe(phase);
 expect(phase.open).toBe(true);
 expect(phase.querySelector('summary')?.textContent).toBe('读取资料、调用工具');
 expect(phase.nextElementSibling?.textContent).toBe('核对引用范围');
 expect(phase.nextElementSibling?.closest('.agent-operation-group')).toBeNull();
 await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:'completed',events:run.events.map(e=>({...e,state:'completed'}))}}/>));
 expect(phase.open).toBe(true);
 expect(phase.querySelector('summary')?.textContent).toBe('已读取资料、调用工具');
});
it("does not count failed or unresolved operations as completed",async()=>{
 await act(async()=>root.render(<AgentActivity value={{...run,events:[run.events[1],{...run.events[2],state:'failed'}, {id:'pending',kind:'tool',state:'queued',label:'尚未执行',createdAt:3000}]}}/>));
 const summary=host.querySelector('.agent-operation-group > summary')!;
 expect(summary.textContent).toContain('部分未完成');
 expect(summary.textContent).not.toContain('已完成');
});
const run:ActivityRun={runId:"r",revision:1,state:"investigating",running:true,startedAt:1000,steps:2,events:[
  {id:"1",kind:"message",state:"completed",label:"两份材料的适用范围不同，我先核对原文。",createdAt:1200},
  {id:"2",kind:"tool",state:"completed",label:"读取原文",createdAt:1300,finishedAt:1700},
  {id:"3",kind:"tool",state:"running",label:"检查草稿",createdAt:1800}
]};
it.each([false,true])("preserves process identity and user collapse=%s when the final answer is published",async collapsed=>{
 const conversation:Conversation={hasEarlier:false,messages:[{id:'user',role:'user',revision:1,text:'核对资料',createdAt:1}]};
 const activity={...run,events:run.events.map(e=>({...e,detail:e.kind==='tool'?'原文已核对':undefined}))};
 const render=(finished:boolean)=>root.render(<AgentConversation revoked={false} onOpenCitation={()=>{}} conversation={finished?{...conversation,messages:[...conversation.messages,{id:'answer',role:'assistant',runId:'r',revision:1,createdAt:5000,report:{status:'completed',summary:'最终核对结果',findings:[],nextSteps:[],questions:[],limitations:[],waitCondition:''}}]}:conversation} activity={[finished?{...activity,running:false,state:'completed',finishedAt:5000}:activity]}/>);
 await act(async()=>render(false));
 const section=host.querySelector('[aria-label="本轮工作过程"]');
 const toggle=host.querySelector<HTMLButtonElement>('.agent-activity-toggle')!;
 const group=host.querySelector<HTMLDetailsElement>('.agent-operation-group')!;
 await act(async()=>group.querySelector('summary')!.click());
 const detail=host.querySelector<HTMLDetailsElement>('.agent-tool-activity')!;
 await act(async()=>detail.querySelector('summary')!.click());
 if(collapsed)await act(async()=>toggle.click());
 await act(async()=>render(true));
 expect(host.querySelector('[aria-label="本轮工作过程"]')).toBe(section);
 expect(host.querySelector('.agent-activity-toggle')).toBe(toggle);
 expect(toggle.getAttribute('aria-expanded')).toBe(String(!collapsed));
 if(!collapsed){expect(host.querySelector('.agent-operation-group')).toBe(group);expect(group.open).toBe(true);expect(host.querySelector('.agent-tool-activity')).toBe(detail);expect(detail.open).toBe(true);}
 expect(host.textContent?.match(/最终核对结果/g)).toHaveLength(1);
 expect(section!.compareDocumentPosition(host.querySelector('[aria-label="助手回答"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
it.each(['status','tool','reasoning'] as const)("renders %s thinking placeholders once without a completion icon",async kind=>{
 const events:ActivityRun['events']=[{id:'one',kind,state:'completed',label:'正在思考',createdAt:1},{id:'two',kind,state:'running',label:'正在思考',createdAt:2}];
 await act(async()=>root.render(<AgentActivity value={{...run,events}}/>));
 expect(host.textContent?.match(/正在思考/g)).toHaveLength(1);
 expect(host.querySelector('.agent-live-status')?.querySelector('svg')).toBeNull();
 expect(host.querySelector('.lucide-check')).toBeNull();
 await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:'completed',finishedAt:5000,events}}/>));
 expect(host.textContent).not.toContain('正在思考');
});
it("shows honest waiting then a direct answer without an empty or invented process",async()=>{
 const user:Conversation['messages']=[{id:'u',role:'user',revision:1,text:'比较人物',createdAt:1}];
 const render=(activity:ActivityRun,messages=user)=>root.render(<AgentConversation conversation={{hasEarlier:false,messages}} activity={[activity]} revoked={false} onOpenCitation={()=>{}}/>);
 await act(async()=>render({...run,events:[]}));
 expect(host.textContent?.match(/正在思考/g)).toHaveLength(1);
 expect(host.querySelector('.agent-activity-toggle')).toBeNull();
 const answer={id:'answer',kind:'answer' as const,state:'running',label:'直接回答的正文',createdAt:4000};
 await act(async()=>render({...run,events:[answer]}));
 expect(host.textContent).not.toContain('正在思考');
 expect(host.querySelector('[aria-label="完整工作过程"]')).toBeNull();
 expect(host.querySelector('[aria-label="正在生成回答"]')?.textContent).toBe('直接回答的正文');
 const streamingCode={...answer,label:'下面是脚本。\n\n```python\nprint("就绪")'};
 await act(async()=>render({...run,events:[streamingCode]}));
 const streamingBlock=host.querySelector('[aria-label="正在生成回答"] .agent-markdown-code');
 expect(streamingBlock?.querySelector('.agent-markdown-code-language')?.textContent).toBe('Python');
 expect(streamingBlock?.querySelector('pre code')?.textContent).toBe('print("就绪")\n');
 await act(async()=>render({...run,running:false,state:'completed',finishedAt:5000,events:[answer]},[...user,{id:'a',role:'assistant',runId:'r',revision:1,createdAt:5000,report:{status:'completed',summary:'直接回答的正文',findings:[],nextSteps:[],questions:[],limitations:[],waitCondition:''}}]));
 expect(host.textContent?.match(/直接回答的正文/g)).toHaveLength(1);
 expect(host.querySelector('[aria-label="完整工作过程"]')).toBeNull();
 expect(host.querySelector('[aria-label="正在生成回答"]')).toBeNull();
 expect(host.querySelector('.agent-elapsed')?.textContent).toBe('用时 4 秒');
});
it("stops phase thinking placeholders as soon as answer text starts streaming",async()=>{
 await act(async()=>root.render(<AgentActivity value={{...run,events:[{...run.events[1],state:'completed'},{id:'answer',kind:'answer',state:'running',label:'核对结果',createdAt:4000}]}}/>));
 expect(host.textContent).not.toContain('正在思考');
 expect(host.querySelector('.agent-operation-group > summary')?.textContent).toBe('已读取资料');
 expect(host.querySelector('[aria-label="正在生成回答"]')?.textContent).toBe('核对结果');
});
it("does not hide a failed thinking-status record with a diagnostic",async()=>{
 await act(async()=>root.render(<AgentActivity value={{...run,events:[{id:'fail',kind:'status',state:'failed',label:'正在思考',detail:'连接已中断',createdAt:1}]}}/>));
 expect(host.textContent).toContain('未完成');
 expect(host.textContent).toContain('连接已中断');
});
it("keeps chronological work flat without hiding public updates or partial failures", async()=>{
  const events:ActivityRun["events"]=[
    {id:"message",kind:"message",state:"completed",label:"先核对一手来源",createdAt:1},
    {id:"reason",kind:"reasoning",state:"completed",label:"核对不同版本",createdAt:2},
    {id:"web",kind:"webSearch",state:"completed",label:"访问网页",action:"openPage",errorCount:1,resultCount:2,createdAt:3},
    {id:"tool",kind:"tool",state:"completed",label:"读取原文",createdAt:4},
    {id:"update",kind:"message",state:"completed",label:"已找到两个版本",createdAt:5}
  ];
  await act(async()=>root.render(<AgentActivity value={{...run,events,running:false,state:"completed"}}/>));
  await expandProcess();
  expect(host.querySelector('.agent-activity-group')).toBeNull();
  expect(host.querySelectorAll('.agent-commentary')).toHaveLength(2);
  const timeline=host.querySelector('.agent-activity-events')!;
  expect(timeline.textContent!.indexOf('先核对一手来源')).toBeLessThan(timeline.textContent!.indexOf('读取原文'));
  expect(timeline.textContent!.indexOf('读取原文')).toBeLessThan(timeline.textContent!.indexOf('已找到两个版本'));
  expect(host.querySelector('.agent-web-activity > summary')?.textContent).toBe('打开网页');
  expect(host.textContent).toContain('当前展示记录未包含具体原因');
  expect(host.querySelector('.agent-spinning')).toBeNull();
});
it("renders native answer deltas outside process details and removes the preview after publication", async()=>{
  const streamed={...run,events:[...run.events,{id:"a",kind:"answer" as const,state:"running",label:"直接回答 **问题**。[1]",createdAt:2000}]};
  await act(async()=>root.render(<AgentActivity value={streamed}/>));
  const answer=host.querySelector('[aria-label="正在生成回答"]')!;
  expect(answer.textContent).toContain("直接回答 问题。[1]");
  expect(answer.getAttribute("aria-busy")).toBe("true");
  expect(answer.querySelector('a')).toBeNull();
  expect(host.querySelector('[aria-label="当前进展"]')).toBeNull();
  await expandProcess();
  expect(host.querySelector('.agent-activity-events')?.textContent).not.toContain("直接回答");
  await act(async()=>root.render(<AgentActivity value={{...streamed,state:"completed",running:false,finishedAt:3000}}/>));
  expect(host.querySelector('[aria-label="正在生成回答"]')).toBeNull();
});
it("labels host-loaded context separately from model tool calls",async()=>{
  await act(async()=>root.render(<AgentActivity value={{...run,steps:0,events:[{id:"ctx",kind:"context",state:"completed",label:"已载入材料「当前笔记」",createdAt:1100}]}}/>));
  await expandProcess();
  expect(host.querySelector('.agent-context-event')?.textContent).toContain('已载入材料');
  expect(host.querySelector('.agent-step-completed')).toBeNull();
  expect(host.querySelector('.agent-activity-toggle')?.textContent).not.toContain('个步骤');
});
it("groups adjacent material receipts apart from commands and preserves an open rule when more material arrives",async()=>{
  const rule:ActivityRun["events"][number]={id:"rule",kind:"context",state:"completed",origin:"hub-context",label:"已加载知识库工作规则",detail:"规则版本 42",createdAt:1000};
  const preview={...rule,id:"preview",label:"已读取数据预览「表格」",detail:null,createdAt:1100};
  const missed={...rule,id:"missed",state:"failed",label:"添加的资料未读入",detail:"读取预算已用尽",createdAt:1200};
  const progress:ActivityRun["events"][number]={id:"progress",kind:"message",state:"completed",label:"已核对范围，开始分析。",createdAt:1300};
  const command:ActivityRun["events"][number]={id:"command",kind:"tool",operation:"command",origin:"codex-native",state:"completed",label:"运行工作区命令",exitCode:0,createdAt:1400};
  const draw=(events:ActivityRun["events"])=>act(async()=>root.render(<ActivityDisclosureProvider><AgentActivity value={{...run,native:true,events}}/></ActivityDisclosureProvider>));
  await draw([rule]);
  expect(host.querySelector('.agent-operation-group')).toBeNull();
  const ruleDetails=host.querySelector<HTMLDetailsElement>('.agent-context-event details')!;
  await act(async()=>{
    const toggled=new Promise(resolve=>ruleDetails.addEventListener('toggle',resolve,{once:true}));
    ruleDetails.querySelector<HTMLElement>('summary')!.click();
    await toggled;
  });
  expect(ruleDetails.open).toBe(true);
  await draw([rule,preview,missed,progress,command,{...command,id:"command-2",createdAt:1500}]);
  const [materials,commands]=host.querySelectorAll<HTMLDetailsElement>('.agent-operation-group');
  expect(materials.querySelector('.agent-phase-label')?.textContent).toBe('已载入上下文 · 2 项材料回执 · 1 条规则');
  expect(materials.open).toBe(true);
  expect(materials.querySelector('.agent-context-event details[open] p')?.textContent).toBe(rule.detail);
  expect(materials.querySelectorAll('.agent-context-event > span')).toHaveLength(1);
  expect(host.querySelector('.agent-commentary')?.previousElementSibling).toBe(materials);
  expect(commands.querySelector('.agent-phase-label')?.textContent).toBe('已运行命令 · 2 条');
  await act(async()=>materials.querySelector('summary')!.click());
  await vi.waitFor(()=>expect(materials.querySelector('.agent-phase-warning')?.textContent).toBe('部分未完成'));
});
it("shows selected-material read coverage and failures without claiming adoption",async()=>{
  await act(async()=>root.render(<AgentActivity value={{...run,steps:0,events:[
    {id:"read",kind:"context",state:"completed",label:"已读取部分资料「笔记」",detail:"已读取 0–6000 / 7000 字符，模型自行判断是否采用",createdAt:1100},
    {id:"failed",kind:"context",state:"failed",label:"添加的资料未读入",detail:"本轮资料读取预算已用尽",createdAt:1200}
  ]}}/>));
  await expandProcess();
  const entries=host.querySelectorAll('.agent-context-event');
  expect(entries).toHaveLength(2);
  expect(entries[0].querySelector('summary')?.textContent).toContain('已读取部分资料');
  expect(entries[0].querySelector('p')?.textContent).toContain('模型自行判断是否采用');
  expect(entries[1].querySelector('p')?.textContent).toContain('预算已用尽');
  expect(host.textContent).not.toContain('已采用');
});
it("shows an actual skill load with provenance and keeps its details expandable",async()=>{
  await act(async()=>root.render(<AgentActivity value={{...run,steps:1,events:[{id:"skill",kind:"skill",state:"completed",label:"已读取「有来源的闪卡」技能",detail:"Hub 内置 · 模型选择读取 · 版本 abc123",createdAt:1100,finishedAt:1200}]}}/>));
  await expandProcess();
  expect(host.querySelector('.agent-step-completed summary')?.textContent).toContain('有来源的闪卡');
  expect(host.querySelector('.agent-step-completed details')?.textContent).toContain('模型选择读取');
  expect(host.querySelector('.agent-commentary')).toBeNull();
});
it("keeps the actual process beside its completed answer and reopens it without running work",async()=>{
  const report:Report={status:"completed",summary:"",findings:[],nextSteps:[],questions:[],limitations:[],waitCondition:"",
    prose:{markdown:"共同方法是先测量再加工。[1]\n\n| 方法 | 条件 |\n|---|---|\n| 测量 | 加工之前 |",citations:[{evidenceId:"e1",quote:"先测量再加工"}]}};
  const evidence=[{title:"加工条件",sourcePath:"条件.md",content:"先测量再加工",startChar:0,endChar:6,totalChars:6,truncated:false}];
  const citation=vi.fn();
  await act(async()=>root.render(<AgentConversation revoked={false} conversation={{hasEarlier:false,messages:[{id:"a",role:"assistant",runId:"r",createdAt:2,report,evidence}]}} activity={[{...run,running:false,state:"completed",finishedAt:4100}]} onOpenCitation={citation}/>));
  expect(host.textContent).not.toContain("查明的情况");
  expect(host.querySelector("table")?.textContent).toContain("加工之前");
  expect(host.querySelector('[aria-label="本轮工作过程"]')).not.toBeNull();
  expect(host.querySelector(".agent-commentary")).toBeNull();
  await expandProcess();
  expect(host.textContent).toContain("两份材料的适用范围不同");
  await act(async()=>host.querySelector<HTMLButtonElement>(".agent-inline-citation")!.click());
  expect(citation).toHaveBeenCalledWith("r",0,"先测量再加工");
});
it("shows pending and failed steps distinctly and stops the clock at the committed finish time",async()=>{
  vi.useFakeTimers();vi.setSystemTime(5000);
  await act(async()=>root.render(<AgentActivity value={run}/>));
  expect(host.textContent).toContain("4 秒");
  expect(host.querySelector(".agent-step-running")?.textContent).toContain("检查草稿");
  expect(host.querySelector(".agent-live-status")).toBeNull();
  await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:"interrupted",finishedAt:6000,events:[{...run.events[2],state:"failed",detail:"引文未通过核对"}]}}/>));
  await expandProcess();
  expect(host.textContent).toContain("未完成");
  expect(host.textContent).toContain("5 秒");
  await act(async()=>vi.advanceTimersByTime(90000));
  expect(host.textContent).toContain("5 秒");
});
it("places live work and prepared drafts after the user message without duplicating the process",async()=>{
  await act(async()=>root.render(<AgentConversation revoked={false} conversation={{hasEarlier:false,messages:[{id:"u",role:"user",revision:1,text:"整理笔记并制卡",createdAt:1}]}} activity={[run]} onOpenCitation={()=>{}} renderAfter={()=><div aria-label="已准备的草稿">两张闪卡草稿</div>}/>));
  const user=host.querySelector('[aria-label="你的消息"]')!;
  const process=host.querySelector('[aria-label="本轮工作过程"]')!;
  const drafts=host.querySelector('[aria-label="已准备的草稿"]')!;
  expect(user.contains(drafts)).toBe(false);
  expect(user.compareDocumentPosition(process) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(process.compareDocumentPosition(drafts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.querySelectorAll('[aria-label="本轮工作过程"]')).toHaveLength(1);
});
it("keeps DeepSeek streamed summaries and answer previews provisional",async()=>{
 const current={...run,events:[{id:"reason",origin:"deepseek",kind:"reasoning" as const,state:"running",label:"核对原文的日期范围",createdAt:1200},{id:"answer",origin:"deepseek",kind:"answer" as const,state:"running",label:"第一段",createdAt:1300}]};
 await act(async()=>root.render(<AgentActivity value={current}/>));
 expect(host.textContent).toContain("核对原文的日期范围");
 expect(host.querySelector('[aria-label="正在生成回答"]')?.textContent).toContain("完整接收并核验后交付");
 await act(async()=>root.render(<AgentActivity value={{...current,events:[current.events[0],{...current.events[1],label:"第一段，第二段"}]}}/>));
 expect(host.querySelectorAll('[aria-label="正在生成回答"]')).toHaveLength(1);
 expect(host.textContent).toContain("第一段，第二段");
 await act(async()=>root.render(<AgentActivity value={{...current,running:false,state:"interrupted",events:[current.events[0],{...current.events[1],kind:"unpublishedAnswer",state:"unverified"}]}}/>));
 expect(host.querySelector('[aria-label="正在生成回答"]')).toBeNull();
 expect(host.textContent).toContain("查看未发布的模型答复");
});
it("shows a DeepSeek public summary once when the validated intent repeats it",async()=>{
 const summary={id:"r",origin:"deepseek",kind:"reasoning" as const,state:"completed",label:"核对资料后直接回答",createdAt:10};
 const intent={id:"i",kind:"message" as const,state:"completed",label:summary.label,createdAt:11};
 await act(async()=>root.render(<AgentActivity value={{...run,events:[summary,intent]}}/>));
 expect(host.textContent?.split(summary.label)).toHaveLength(2);
 expect(host.querySelector('.agent-commentary')).toBeNull();
});
it("keeps a full 1000-character DeepSeek public intent available once after completion",async()=>{
 const text="公开😀".repeat(332)+"末尾核对";
 const summary={id:"r",origin:"deepseek",kind:"reasoning" as const,state:"completed",label:text,createdAt:10};
 const intent={id:"i",kind:"message" as const,state:"completed",label:text,createdAt:11};
 await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:"completed",events:[summary,intent]}}/>));
 await act(async()=>host.querySelector<HTMLButtonElement>('.agent-activity-toggle')!.click());
 expect(host.querySelectorAll('.agent-reasoning')).toHaveLength(1);
 expect(host.querySelector('.agent-reasoning details, details.agent-reasoning div')?.textContent).toContain("末尾核对");
 expect(host.querySelector('.agent-commentary')).toBeNull();
});
it("keeps a non-BMP character intact at the public summary disclosure boundary",async()=>{
 const label="字".repeat(71)+"😀末尾";
 await act(async()=>root.render(<AgentActivity value={{...run,events:[{id:"r",origin:"deepseek",kind:"reasoning",state:"running",label,createdAt:10}]}}/>));
 expect(host.querySelector('details.agent-reasoning > summary span')?.textContent).toBe("字".repeat(71)+"😀…");
 expect(host.querySelector('details.agent-reasoning > div')?.textContent).toBe(label);
});
it("explains a capped DeepSeek preview while receiving and after interruption",async()=>{
 const answer={id:"answer",origin:"deepseek",kind:"answer" as const,state:"running",label:"部分正文",truncated:true,createdAt:1300};
 await act(async()=>root.render(<AgentActivity value={{...run,events:[answer]}}/>));
 expect(host.querySelector('[aria-label="正在生成回答"]')?.textContent).toContain("预览已达显示上限，仍在接收");
 await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:"interrupted",events:[{...answer,kind:"unpublishedAnswer"}]}}/>));
 const details=host.querySelector<HTMLDetailsElement>('.agent-tool-result')!;
 await act(async()=>{details.open=true;details.dispatchEvent(new Event('toggle'));});
 expect(details.textContent).toContain("仅保留了部分回答预览");
});
it("streams public summaries without presenting them as completed tool actions",async()=>{
  const current={...run,native:true,events:[{id:"summary",kind:"reasoning" as const,state:"running",label:"核对日期范围",createdAt:1200},run.events[1]]};
  await act(async()=>root.render(<AgentActivity value={current}/>));
  expect(host.querySelector('.agent-reasoning')?.textContent).toBe('核对日期范围');
  expect(host.querySelector('.agent-reasoning summary')).toBeNull();
  await act(async()=>root.render(<AgentActivity value={{...current,events:[{...current.events[0],label:"核对日期范围后发现重复，需要重新计算。"},run.events[1]]}}/>));
  expect(host.querySelectorAll('.agent-reasoning')).toHaveLength(1);
  expect(host.querySelector('.agent-reasoning')?.textContent).toContain('发现重复');
  expect(host.textContent?.match(/发现重复/g)).toHaveLength(1);
  expect(host.querySelectorAll('.agent-activity-step:not(.agent-reasoning)')).toHaveLength(1);
  await expandProcess();
  expect(host.querySelectorAll('.agent-activity-step:not(.agent-reasoning)')).toHaveLength(1);
});

it("foregrounds actual public updates while keeping repeated tool receipts out of the default view",async()=>{
  const scoped={...run,workId:"work",currentWorkRevision:1,authorizationVersion:1,events:[...run.events,
    {id:"4",kind:"message" as const,state:"completed",label:"两篇已核对，R02为重复记录；接下来核对合计。",createdAt:2000},
    {id:"5",kind:"tool" as const,state:"running",label:"核对报告",createdAt:2100,resultRef:{recordId:"stored",sha256:"hash"}}]};
  await act(async()=>root.render(<AgentActivity value={scoped}/>));
  expect(host.querySelectorAll('.agent-commentary')[1]?.textContent).toContain('R02为重复记录');
  expect(host.querySelector('.agent-operation-group')?.hasAttribute('open')).toBe(false);
  expect(host.textContent).toContain('两份材料的适用范围不同');
  expect(host.querySelector('.agent-activity-toggle')?.getAttribute('aria-expanded')).toBe('true');
  await expandProcess();
  expect(host.textContent).toContain('两份材料的适用范围不同');
  expect(host.textContent).toContain('查看完整工具记录');
  await act(async()=>root.render(<AgentActivity value={{...scoped,running:false,state:"completed",finishedAt:3000}}/>));
  expect(host.querySelector('.agent-activity-toggle')?.getAttribute('aria-expanded')).toBe('false');
});

it("does not manufacture a narrative when the provider gives none, and exposes an actual failure while collapsed",async()=>{
  await act(async()=>root.render(<AgentActivity value={{...run,events:[]}}/>));
  expect(host.querySelector('.agent-commentary')).toBeNull();
  expect(host.querySelector('.agent-live-status')?.textContent).toBe('正在思考');
  await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:"failed",events:[{id:"failed",kind:"tool",state:"failed",label:"读取原文",detail:"来源已撤权",createdAt:2000}]}}/>));
  expect(host.querySelector('.agent-process-failure')?.textContent).toContain('来源已撤权');
  expect(host.querySelector('.agent-activity-toggle')?.getAttribute('aria-expanded')).toBe('false');
});

it("prioritizes the public update and retains reasoning in the expanded process",async()=>{
  await act(async()=>root.render(<AgentActivity value={{...run,events:[...run.events,{id:"reason",kind:"reasoning",state:"completed",label:"公开摘要中的分析",createdAt:2100}]}}/>));
  expect(host.querySelector('.agent-commentary')?.textContent).toContain("适用范围不同");
  expect(host.querySelector('.agent-reasoning')?.textContent).toContain('公开摘要中的分析');
  await expandProcess();
  expect(host.querySelector('.agent-reasoning')?.textContent).toContain("公开摘要中的分析");
});

it("marks completed public reasoning as historical without altering its text",async()=>{
 await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:"completed",finishedAt:3000,events:[{id:"reason",kind:"reasoning",state:"completed",label:"**正在核对研究来源**",createdAt:2100}]}}/>));
 await expandProcess();
 expect(host.querySelector('.agent-reasoning')?.textContent).toBe('正在核对研究来源');
 expect(host.querySelector('.agent-reasoning .agent-spinning')).toBeNull();
 expect(host.querySelector('.agent-reasoning .lucide-circle')).toBeNull();
});

it("does not show a completed, failed or interrupted tool as still running",async()=>{
  for(const state of ["completed","failed","interrupted"]) {
    await act(async()=>root.render(<AgentActivity value={{...run,events:[{...run.events[1],state}]}}/>));
    expect(host.querySelector('.agent-operation-group > summary')?.textContent).toContain('读取资料');
    expect(host.querySelector('.agent-live-status')?.textContent).toBe('正在思考');
    expect(host.querySelector('.agent-activity-step')?.textContent).toContain('读取原文');
    expect(host.querySelector('.agent-live-status .agent-spinning')).toBeNull();
  }
  await act(async()=>root.render(<AgentActivity value={run}/>));
  expect(host.querySelector('.agent-spinning')).toBeNull();
});

it("CN03 shows the native plan without counting it as a business completion",async()=>{
  await act(async()=>root.render(<AgentActivity value={{...run,steps:0,events:[{id:"p",kind:"plan",state:"completed",label:"1. 阅读资料 — 模型标记完成",createdAt:1200}]}}/>));
  expect(host.textContent).toContain("工作计划");expect(host.textContent).not.toContain("实际成果与保存结果以交付记录为准");expect(host.querySelector('.agent-step-completed')).toBeNull();
  await expandProcess();expect(Array.from(host.querySelectorAll('summary')).filter(e=>e.textContent?.includes('工作计划'))).toHaveLength(1);
});

it("keeps long reasoning available and preserves a failure after an answer preview",async()=>{
  const text="核对材料中的日期与适用范围。".repeat(10);
  await act(async()=>root.render(<AgentActivity value={{...run,events:[{id:"long",kind:"reasoning",state:"running",label:text,createdAt:1}]}}/>));
  expect(host.querySelector('details.agent-reasoning summary')?.textContent).toContain('…');
  expect(host.querySelector('details.agent-reasoning div')?.textContent).toBe(text);
  await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:"failed",events:[{id:"a",kind:"answer",state:"completed",label:"部分回答",createdAt:1},{id:"f",kind:"tool",state:"failed",label:"保存失败",detail:"连接中断",createdAt:2}]}}/>));
  expect(host.querySelector('.agent-step-failed')?.textContent).toContain('连接中断');
});
it("keeps a plain timer for legacy answers without process metadata",async()=>{
  await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:"completed",finishedAt:5000,events:[{id:"a",kind:"answer",state:"completed",label:"直接回答",createdAt:2000}]}}/>));
  expect(host.querySelector('.agent-activity-toggle')).toBeNull();
  expect(host.textContent).toBe('用时 4 秒');
});

it("lets a direct native answer disclose the absence of public process events",async()=>{
  const answer={id:"a",kind:"answer" as const,state:"completed",label:"直接回答",createdAt:2000};
  const value={...run,native:true,capabilities:{webSearch:"disabled"},events:[],startedAt:1000};
  await act(async()=>root.render(<AgentActivity value={value}/>));
  const toggle=host.querySelector<HTMLButtonElement>('.agent-activity-toggle')!;
  expect(toggle.querySelector('svg')).not.toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  await act(async()=>root.render(<AgentActivity value={{...value,running:false,state:"completed",finishedAt:5000,events:[answer]}}/>));
  expect(host.querySelector('.agent-activity-toggle')).toBe(toggle);
  expect(toggle.title).toBe('展开工作过程');
  expect(toggle.textContent).toBe('用时 4 秒');
  expect(host.querySelector('.agent-activity-events')).toBeNull();
  await act(async()=>toggle.click());
  expect(toggle.title).toBe('收起工作过程');
  expect(host.querySelector('.agent-activity-events')?.textContent).toBe('本轮暂无可回看的公开过程。');
  await act(async()=>toggle.click());
  expect(host.querySelector('.agent-activity-events')).toBeNull();
});


it("keeps long tool labels and records inside one disclosure without losing full text",async()=>{
 const label='读取已授权原文 '+ 'very-long-source-name '.repeat(12);
 await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:'completed',finishedAt:2000,events:[{id:'long',kind:'tool',state:'completed',label,detail:'完整操作说明',createdAt:1}]}}/>));
 await expandProcess();
 const detail=host.querySelector<HTMLDetailsElement>('.agent-tool-activity')!;
 expect(detail.open).toBe(false);
 expect(detail.querySelector('summary')?.getAttribute('title')).toBe(label);
 await act(async()=>detail.querySelector('summary')!.click());
 expect(detail.open).toBe(true);
 expect(detail.querySelector('p')?.textContent).toBe(label);
 expect(detail.textContent).toContain('完整操作说明');
});

it("replays waiting, tools, answer streaming and completion without resetting either disclosure",async()=>{
 vi.useFakeTimers();vi.setSystemTime(5000);
 const draw=async(events:ActivityRun['events'],running=true)=>act(async()=>root.render(<AgentActivity value={{...run,events,running,capabilities:{webSearch:'live'},state:running?'investigating':'completed',finishedAt:running?null:9000}}/>));
 await draw([]);
 const section=host.querySelector('.agent-activity')!;
 const heading=section.querySelector('.agent-activity-heading')!;
 expect(heading.querySelector('.agent-activity-toggle')?.textContent).toBe('已处理 4 秒');
 expect(section.firstElementChild).toBe(heading);
 expect(host.querySelector('.agent-live-status')?.textContent).toBe('正在思考');
 const tool={...run.events[1],state:'running',detail:'原文已分段读取'};
 await draw([run.events[0],tool]);
 const phase=host.querySelector<HTMLDetailsElement>('.agent-operation-group')!;
 const title=phase.querySelector('summary')!;
 expect(title.textContent).toBe('正在读取原文');
 expect(heading.querySelector('.agent-activity-toggle')?.textContent).toBe('已处理 4 秒');
 await act(async()=>{title.click();});
 const detail=phase.querySelector<HTMLDetailsElement>('.agent-tool-activity')!;
 await act(async()=>{detail.querySelector('summary')!.click();});
 await draw([run.events[0],{...tool,state:'completed'}]);
 expect(title.textContent).toBe('已读取资料');
 expect(title.querySelectorAll('svg')).toHaveLength(2);
 expect(host.querySelector('.agent-live-status')?.textContent).toBe('正在思考');
 expect(phase.open&&detail.open).toBe(true);
 await draw([run.events[0],{...tool,state:'completed'},run.events[2]]);
 expect(title.textContent).toBe('正在检查草稿');
 expect(phase.querySelector('.agent-tool-activity')).toBe(detail);
 expect(detail.open).toBe(true);
 const finished=[run.events[0],{...tool,state:'completed'},{...run.events[2],state:'completed'}];
 const answer={id:'a',kind:'answer' as const,state:'running',label:'已核对',createdAt:7000};
 await draw([...finished,answer]);
 expect(host.querySelector('.agent-run-time')?.textContent).toBe('用时 6 秒');
 expect(section.firstElementChild).toBe(heading);
 await act(async()=>vi.advanceTimersByTime(2000));
 expect(host.querySelector('.agent-run-time')?.textContent).toBe('用时 6 秒');
 expect(host.querySelector('[aria-label="正在生成回答"]')?.closest('.agent-activity-events')).toBeNull();
 await draw([...finished,{...answer,state:'completed'}],false);
 expect(phase.open&&detail.open).toBe(true);
 expect(title.textContent).toBe('已读取资料、调用工具');
 expect(host.textContent).not.toContain('正在思考');
 expect(host.querySelector('.agent-run-time')?.textContent).toBe('用时 8 秒');
 expect(section.firstElementChild).toBe(heading);
});

it("closes a previous phase at a public update while the newest phase owns the live status",async()=>{
 const events:ActivityRun['events']=[...run.events.map(e=>({...e,state:'completed'})),{id:'update',kind:'message',state:'completed',label:'已发现差异，继续验证。',createdAt:2500},{id:'next',kind:'tool',state:'running',label:'验证差异',createdAt:3000}];
 await act(async()=>root.render(<AgentActivity value={{...run,events}}/>));
 const phases=host.querySelectorAll('.agent-operation-group > summary');
 expect(phases[0].textContent).toBe('已读取资料、调用工具');
 expect(phases[1].textContent).toBe('正在验证差异');
 expect(phases[0].parentElement?.classList.contains('agent-operation-active')).toBe(false);
 expect(phases[1].parentElement?.classList.contains('agent-operation-active')).toBe(true);
 expect(host.querySelectorAll('.agent-commentary')).toHaveLength(2);
 const latest=events[events.length-1];
 await act(async()=>root.render(<AgentActivity value={{...run,events:[...events.slice(0,-1),{...latest,state:'queued'}]}}/>));
 expect(phases[1].textContent).toBe('等待：验证差异');
 expect(host.querySelector('.agent-operation-active')).toBeNull();
 await act(async()=>root.render(<AgentActivity value={{...run,running:false,state:'completed',events}}/>));
 expect(host.querySelector('.agent-operation-active')).toBeNull();
});

it("appends new steps and restores a receipt past the first page after folding the run",async()=>{
  const tools:ActivityRun['events']=Array.from({length:8},(_,i)=>({id:`tool-${i}`,kind:'tool',operation:'command',state:'completed',label:`运行命令 ${i+1}`,detail:'运行回执',createdAt:1400+i}));
  const latest={id:'read-comments',kind:'tool' as const,operation:'mcp',toolName:'github.fetch_issue_comments',state:'running',label:'github.fetch_issue_comments',createdAt:1500};
  const render=(steps:ActivityRun['events'],running=true)=>act(async()=>root.render(
    <ActivityDisclosureProvider><AgentActivity value={{...run,native:true,events:[run.events[0],...steps],running}}/></ActivityDisclosureProvider>,
  ));
  await render(tools);
  const phase=host.querySelector<HTMLDetailsElement>('.agent-operation-group')!;
  const title=phase.querySelector('summary')!;
  await act(async()=>title.click());
  const receipt=phase.querySelector<HTMLDetailsElement>('.agent-tool-activity')!;
  await act(async()=>receipt.querySelector('summary')!.click());
  await render([...tools,latest]);
  expect(title.textContent).toBe('正在读取 GitHub 评论');
  expect(phase.querySelectorAll('.agent-activity-step')).toHaveLength(9);
  expect(phase.querySelector('.agent-activity-step:last-child')?.textContent).toContain(latest.toolName);
  await render([...tools,{...latest,state:'completed'}]);
  expect(title.textContent).toBe('已读取 GitHub 评论');
  const lateReceipt=phase.querySelector<HTMLDetailsElement>('.agent-activity-step:last-child .agent-tool-activity')!;
  await act(async()=>lateReceipt.querySelector('summary')!.click());
  await render([...tools,{...latest,state:'completed'}],false);
  expect(phase.open && receipt.open).toBe(true);
  expect(phase.querySelector('.agent-tool-activity')).toBe(receipt);
  expect(phase.querySelectorAll('.agent-activity-step')).toHaveLength(9);
  await act(async()=>host.querySelector<HTMLButtonElement>('.agent-activity-toggle')!.click());
  await expandProcess();
  const restored=host.querySelector<HTMLDetailsElement>('.agent-operation-group')!;
  expect(restored.open).toBe(true);
  expect(restored.querySelectorAll('.agent-activity-step')).toHaveLength(9);
  expect(restored.querySelector('.agent-activity-step:first-child .agent-tool-activity[open]')).not.toBeNull();
  expect(restored.querySelector('.agent-activity-step:last-child .agent-tool-activity[open]')).not.toBeNull();
});

it("restores the displayed source-list state when an open web receipt was refined",async()=>{
  const start:ActivityRun['events'][number]={id:'search',kind:'webSearch',action:'other',state:'running',label:'查阅网页资料',createdAt:1300};
  const result={...start,action:'search',state:'completed',label:'搜索网页',queries:['开放标准','键盘交互'],sourceRefs:[{url:'https://www.w3.org/'}]};
  const render=(event:ActivityRun['events'][number],running:boolean)=>act(async()=>root.render(
    <ActivityDisclosureProvider><AgentActivity value={{...run,native:true,running,events:[run.events[0],event]}}/></ActivityDisclosureProvider>,
  ));
  await render(start,true);
  await act(async()=>host.querySelector<HTMLElement>('.agent-operation-group > summary')!.click());
  await act(async()=>host.querySelector<HTMLElement>('.agent-web-activity > summary')!.click());
  await render(result,false);
  const sources=()=>host.querySelector<HTMLDetailsElement>('.agent-web-details > details');
  expect(sources()?.open).toBe(false);
  await act(async()=>host.querySelector<HTMLButtonElement>('.agent-activity-toggle')!.click());
  await expandProcess();
  expect(host.querySelector('.agent-web-activity[open]')).not.toBeNull();
  expect(sources()?.open).toBe(false);
});


it("keeps an open local receipt and its Codex summary when a separate web phase arrives",async()=>{
  const tool={id:"script",kind:"tool" as const,state:"running",operation:"analyzeFiles",label:"分析附件",createdAt:1300};
  const summary={id:"summary",kind:"reasoning" as const,state:"running",origin:"codex-app-server",label:"Preparing offline PE parsing",createdAt:1400};
  const next={id:"web",kind:"webSearch" as const,state:"completed",action:"search",label:"搜索网页",queries:["核对分发记录"],createdAt:1500};
  const nativeRun={...run,native:true};
  const draw=(events:ActivityRun["events"])=>act(async()=>root.render(<AgentActivity value={{...nativeRun,events}}/>));

  await draw([run.events[0],tool]);
  const phase=host.querySelector<HTMLDetailsElement>(".agent-operation-group")!;
  await act(async()=>phase.querySelector("summary")!.click());
  await draw([run.events[0],{...tool,state:"completed"},summary]);
  expect(host.querySelector(".agent-operation-group")).toBe(phase);
  expect(phase.open).toBe(true);
  expect(host.querySelector(".agent-live-status")?.textContent).toBe("正在思考");

  await draw([run.events[0],{...tool,state:"completed"},{...summary,state:"completed"},next]);
  const rows=phase.querySelector(".agent-operation-children")!.children;
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toContain(tool.label);
  expect(rows[1].textContent).toBe(summary.label);
  const webPhase=phase.nextElementSibling as HTMLDetailsElement;
  expect(webPhase.querySelector(".agent-phase-label")?.textContent).toBe("网页检索 · 1 步");
  expect(webPhase.open).toBe(false);
  await act(async()=>webPhase.querySelector("summary")!.click());
  expect(webPhase.querySelector(".agent-web-activity > summary")?.textContent).toBe("搜索网页 · 核对分发记录");
  expect(phase.open).toBe(true);
  expect(host.querySelector(".agent-show-more")).toBeNull();
});

it("shows a lone Codex summary directly after an independent image receipt",async()=>{
  const events:ActivityRun["events"]=[
    {id:"image",kind:"context",operation:"imageInput",state:"completed",label:"已发送 1 张授权原图",createdAt:1300},
    {id:"reason",kind:"reasoning",origin:"codex-app-server",state:"completed",label:"Assessing screenshot evidence",createdAt:1400},
  ];
  await act(async()=>root.render(<AgentActivity value={{...run,native:true,running:false,events}}/>));
  await expandProcess();
  const image=host.querySelector(".agent-context-event");
  const note=host.querySelector('[aria-label="思考摘要"]');
  expect(image?.querySelector("summary")?.textContent).toBe(events[0].label);
  expect(image?.nextElementSibling).toBe(note);
  expect(note?.textContent).toBe(events[1].label);
  expect(host.querySelector(".agent-operation-group")).toBeNull();
});

it("uses the first summary as the heading when a phase contains only multiple summaries",async()=>{
  const events:ActivityRun["events"]=["核对截图里的标题","回看证据边界"].map((label,index)=>({
    id:`reason-${index}`,kind:"reasoning",origin:"codex-app-server",state:"completed",label,createdAt:1300+index,
  }));
  await act(async()=>root.render(<AgentActivity value={{...run,native:true,running:false,events}}/>));
  await expandProcess();
  const group=host.querySelector<HTMLDetailsElement>(".agent-operation-group")!;
  expect(group.open).toBe(false);
  expect(group.querySelector(".agent-phase-label")?.textContent).toBe(events[0].label);
  expect(group.querySelector("summary small")?.textContent).toBe("另 1 条");
  await act(async()=>group.querySelector("summary")!.click());
  expect(group.open).toBe(true);
  expect(group.querySelector(".agent-operation-children")?.textContent).toBe(events[1].label);
});

it("keeps a failed search in its phase after the streamed answer is replaced by the published report",async()=>{
  const search={id:"search",kind:"webSearch" as const,state:"completed",label:"搜索网页",action:"search",errorCount:1,createdAt:1300};
  const activity={...run,native:true,events:[run.events[0],search],running:false,state:"completed"};
  const conversation:Conversation={hasEarlier:false,messages:[
    {id:"user",role:"user",revision:1,text:"核对资料",createdAt:1},
    {id:"report",role:"assistant",runId:run.runId,revision:1,createdAt:3000,report:{status:"completed",summary:"已核对可访问的来源",findings:[],nextSteps:[],questions:[],limitations:[],waitCondition:""}},
  ]};
  await act(async()=>root.render(<AgentConversation conversation={conversation} activity={[activity]} revoked={false} onOpenCitation={()=>{}}/>));
  expect(host.querySelector(".agent-activity-toggle")?.textContent).toMatch(/^用时 [^·]+$/);
  await expandProcess();
  expect(host.querySelector(".agent-phase-warning")).toBeNull();
  const group=host.querySelector<HTMLDetailsElement>(".agent-operation-group")!;
  await act(async()=>group.querySelector("summary")!.click());
  const receipt=group.querySelector<HTMLDetailsElement>(".agent-web-activity")!;
  if(!receipt.open)await act(async()=>receipt.querySelector("summary")!.click());
  expect(receipt.querySelector(".agent-process-failure")?.textContent).toContain("本批 1 项未能获取。");
  expect(host.querySelector('[aria-label="助手回答"]')?.textContent).toContain("已核对可访问的来源");
});

it("collapses paused turns by default, merges repeated read and retained excerpt receipts by real source, and hides private reasoning",async()=>{
  const openSource=vi.fn();
  const events:ActivityRun["events"]=[
    {id:"rule",kind:"context",origin:"hub-context",state:"completed",label:"已加载知识库工作规则",createdAt:1000},
    {id:"intro",kind:"message",origin:"codex-app-server",state:"completed",label:"我会先对照近期记录，找出顺利与卡住的经历。",createdAt:1100},
    {id:"skill",kind:"skill",operation:"loadSkill",state:"completed",label:"已读取「资料分析与核对」技能说明",createdAt:1200},
    {id:"search",kind:"tool",operation:"search",state:"completed",label:"搜索本地资料 · 返回 6 条候选",resultCount:6,createdAt:1300},
    {id:"r1",kind:"tool",operation:"read",state:"completed",label:"已读取资料 · 2026-11-28",sourceLocator:{kind:"note",libraryId:"lib",documentId:"a",pageId:"root"},sourceRecordId:"rec-r1",readSpan:{title:"2026-11-28",start:0,end:120,total:300},createdAt:1400},
    {id:"e1",kind:"context",origin:"hub-context",state:"completed",label:"已留存原文节选「2026-11-28」",sourceLocator:{kind:"note",libraryId:"lib",documentId:"a",pageId:"root"},sourceRecordId:"rec-e1",createdAt:1410},
    {id:"r2",kind:"tool",operation:"read",state:"completed",label:"已读取资料 · 2026-11-27",sourceLocator:{kind:"note",libraryId:"lib",documentId:"b",pageId:"root"},sourceRecordId:"rec-r2",readSpan:{title:"2026-11-27",start:0,end:90,total:200},createdAt:1500},
    {id:"e2",kind:"context",origin:"hub-context",state:"completed",label:"已留存原文节选「2026-11-27」",sourceLocator:{kind:"note",libraryId:"lib",documentId:"b",pageId:"root"},sourceRecordId:"rec-e2",createdAt:1510},
    {id:"other-source",kind:"context",origin:"hub-context",state:"completed",label:"已留存原文节选「2026-11-28」",sourceRecordId:"other",createdAt:1540},
    {id:"priv",kind:"reasoning",origin:"private",state:"completed",label:"PRIVATE CHAIN OF THOUGHT SHOULD NEVER APPEAR",createdAt:1550},
  ];
  await act(async()=>root.render(<AgentActivity value={{...run,runId:"paused-merge",native:true,running:false,state:"interrupted",workId:"w1",currentWorkRevision:1,authorizationVersion:1,events}} onOpenActivitySource={openSource}/>));
  expect(host.querySelector(".agent-activity-toggle")?.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector(".agent-activity-events")).toBeNull();
  expect(host.textContent).not.toContain("PRIVATE CHAIN OF THOUGHT");
  await expandProcess();
  expect(host.textContent).not.toContain("PRIVATE CHAIN OF THOUGHT");
  const groups=host.querySelectorAll<HTMLDetailsElement>(".agent-operation-group");
  expect(groups).toHaveLength(1);
  expect(groups[0].open).toBe(false);
  expect(groups[0].querySelector(".agent-phase-label")?.textContent).toContain("读取「2026-11-28」、「2026-11-27」");
  await act(async()=>groups[0].querySelector("summary")!.click());
  const readRows=[...groups[0].querySelectorAll(".agent-script-label")].map(el=>el.textContent);
  expect(readRows.filter(label=>label?.includes("2026-11-28"))).toHaveLength(1);
  expect(groups[0].querySelector(".agent-context-event summary")?.textContent).toContain("已留存原文节选「2026-11-28」");
  expect(readRows.filter(label=>label?.includes("2026-11-27"))).toHaveLength(1);
  expect(groups[0].textContent).toContain("已留存节选");
  const read28=Array.from(groups[0].querySelectorAll<HTMLElement>(".agent-tool-activity > summary")).find(el=>el.textContent?.includes("2026-11-28"))!;
  await act(async()=>read28.click());
  const sourceButtons=groups[0].querySelectorAll<HTMLButtonElement>("[data-activity-source]");
  expect(sourceButtons.length).toBeGreaterThanOrEqual(2);
  await act(async()=>sourceButtons[0].click());
  expect(openSource).toHaveBeenCalledWith("paused-merge","rec-r1");
});

it("keeps same-title pages and unidentified legacy receipts separate and opens each recorded range", async () => {
  const openSource = vi.fn();
  const title = "同名资料";
  const page = (documentId: string) => ({kind: "note", libraryId: "lib", documentId, pageId: "root"});
  const read = (id: string, createdAt: number, start: number, locator?: object): ActivityRun["events"][number] => ({
    id, createdAt, kind: "tool", operation: "read", state: "completed", label: "已读取资料",
    readSpan: {title, start, end: start + 20, total: 100},
    ...(locator && {sourceLocator: locator, sourceRecordId: `receipt-${id}`}),
  });
  const retained = (id: string, createdAt: number, sourceLocator?: object): ActivityRun["events"][number] => ({
    id, createdAt, kind: "context", origin: "hub-context", state: "completed", label: `已留存原文节选「${title}」`, sourceLocator,
  });
  const a = page("a");
  const events = [read("a1", 1001, 0, a), retained("a-excerpt", 1002, a),
    read("b1", 1003, 0, page("b")), read("a2", 1004, 20, a),
    read("legacy1", 1005, 0), read("legacy2", 1006, 0),
    retained("legacy3", 1007), retained("legacy4", 1008)];
  await act(async () => root.render(<AgentActivity value={{...run, runId: "same-title", workId: "w1", currentWorkRevision: 1, authorizationVersion: 1, native: true, running: false, state: "interrupted", events}} onOpenActivitySource={openSource}/>));
  await expandProcess();
  await act(async () => host.querySelector<HTMLElement>(".agent-operation-group > summary")!.click());
  const rows = [...host.querySelectorAll<HTMLDetailsElement>(".agent-tool-activity")];
  expect(rows).toHaveLength(4);
  expect(host.querySelectorAll(".agent-context-event")).toHaveLength(2);
  expect(rows[0].querySelector("summary")?.textContent).toContain("已留存节选");
  for (const row of rows) await act(async () => row.querySelector("summary")!.click());
  const buttons = [...host.querySelectorAll<HTMLButtonElement>("[data-activity-source]")];
  expect(buttons.map(button => button.dataset.activitySource)).toEqual(["receipt-a1", "receipt-a2", "receipt-b1"]);
  for (const button of buttons) await act(async () => button.click());
  expect(openSource.mock.calls).toEqual([["same-title", "receipt-a1"], ["same-title", "receipt-a2"], ["same-title", "receipt-b1"]]);
});
