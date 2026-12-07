// @vitest-environment jsdom
import {act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {InsightDiscovery,startDiscoveryRun} from "./InsightDiscovery";
import type {useInsights} from "./useInsights";
import type {Insight} from "./InsightTypes";
const {invoke,listeners,handlers}=vi.hoisted(()=>({invoke:vi.fn(),listeners:new Map<string,(e?:{payload:unknown})=>void>(),handlers:new Map<string,Set<(e?:{payload:unknown})=>void>>()}));
vi.mock("@tauri-apps/api/core",()=>({invoke}));
vi.mock("@tauri-apps/api/event",()=>({listen:vi.fn(async(name:string,fn:(e?:{payload:unknown})=>void)=>{const set=handlers.get(name)??new Set<(e?:{payload:unknown})=>void>();set.add(fn);handlers.set(name,set);listeners.set(name,e=>set.forEach(handler=>handler(e)));return()=>{set.delete(fn);if(!set.size){handlers.delete(name);listeners.delete(name);}};})}));
let host:HTMLDivElement,root:Root,finished:boolean,revoked:boolean,prepares:Record<string,unknown>[];let candidateCount=1;
const source={title:"旧复盘",sourcePath:"旧复盘.md",content:"先做小样验证。",startChar:0,endChar:8,totalChars:8,truncated:false,locator:{kind:"note",libraryId:"notes",documentId:"one",pageId:null},version:{kind:"document",fingerprint:"v1"}};
const origin={workId:"work",runId:"run",deliveryRecordId:"delivery",deliveryHash:"hash",generatedAt:1};
const candidate={sharedMemoryDependencies:[{id:"memory-internal",version:2,kind:"rule",projectId:"project-internal",workProjectId:"project-internal",title:"小样验证规则"}],methodDependencies:[{kind:"skillInstructions",title:"资料分析与核对"}],findingPointer:"/report/findings/0",eligibility:"verifiedSources",text:"用旧复盘的小样方法先验证。",sourceCitations:[{evidenceId:"e1",excerpt:source}]};
const saved:Insight={id:"saved",workId:"work",rowRevision:1,headRevision:1,createdAt:1,updatedAt:1,processingState:"attention",snoozeUntil:null,followed:true,validity:"available",reasons:[],snapshot:{text:candidate.text,origin,sourceCitations:candidate.sourceCitations,contextDependencies:[],userContextRefs:[]}};
const saveCandidate=vi.fn(async()=>({item:saved}));
const data={unresolved:null,saveCandidate} as unknown as ReturnType<typeof useInsights>;
function button(label:string){const b=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===label);if(!b)throw Error('Missing '+label);return b;}
async function click(label:string){await act(async()=>button(label).click());}
async function mount(){await act(async()=>root.render(<InsightDiscovery data={data} onOpenWork={vi.fn()} onView={vi.fn()}/>));}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});localStorage.clear();finished=false;revoked=false;prepares=[];candidateCount=1;listeners.clear();handlers.clear();saveCandidate.mockClear();invoke.mockReset();host=document.createElement('div');document.body.append(host);root=createRoot(host);
 invoke.mockImplementation(async(_command:string,{args}:{args:Record<string,unknown>})=>{
  const config={question:"找联系",previousText:"",...prepares[prepares.length-1]};
  switch(args.action){
   case 'materials':return {notes:[{locator:source.locator,title:source.title,path:source.sourcePath,libraryName:"本地笔记"}],total:1,nextOffset:null,snapshot:"notes-v1"};
   case 'insightHistoryLibraries':return {libraries:[{libraryId:'old',name:'历史库'}]};
   case 'insightHistorySearch':return {candidates:[{...source,locator:{...source.locator,libraryId:'old',documentId:'old'},title:'找回的旧资料',path:'old.md',libraryName:'历史库',snippet:'小样经验',matchedTerms:['小样']}],queries:['小样'],limitReached:false,unavailableCandidates:0};
   case 'insightDiscoveryPrepare':prepares.push(args);return {workId:"work",workRevision:2,config,sources:[{title:source.title,path:source.sourcePath,locator:source.locator,version:source.version}],results:null};
   case 'status':return {work:{id:"work",revision:2,state:finished?"completed":"ready",report:finished?{summary:"完整答复"}:null},runActive:false,lifecycle:{requiresExplicitResume:false,executionModes:{quick:true}},assistantOptions:{model:{provider:"test"}}};
   case 'respond':finished=true;return {};
   case 'insightDiscoveryRead':if(revoked)throw Error("资料范围已改变");return {workId:"work",workRevision:2,config,sources:[{title:source.title,path:source.sourcePath,locator:source.locator,version:source.version}],results:finished?{origin,candidates:Array.from({length:candidateCount},(_,i)=>({...candidate,findingPointer:`/report/findings/${i}`})),contextOptions:[]}:null};
   case 'insightDiscoveryPreview':
   case 'insightDiscoverySource':return source;
   case 'insightDetail':return saved;
   default:throw Error(String(args.action));
  }
 });
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
it("retains the observation mode and revision checks on explicit resume", async () => {
  invoke.mockResolvedValueOnce({});
  await startDiscoveryRun("work", {
    work: {id:"work", revision:4, state:"paused"},
    assistantOptions:{model:{provider:"test"}},
    lifecycle: {schemaVersion:1, controlRevision:2, workRevision:4, activeRunId:null,
      state:"paused", requiresExplicitResume:true, canResume:true, recoveryMode:"resume",
      runsUsed:1, runLimit:2, unresolvedActions:0, reason:"", recordedUsage:{}},
  }, "observe");
  expect(invoke).toHaveBeenCalledWith("agent_investigation", {args:expect.objectContaining({
    action:"resume", id:"work", mode:"observe", expectedWorkRevision:4, expectedControlRevision:2,
    expectedRunId:null, commandId:expect.any(String),
  })});
});
it('reads selectable local materials without running, then delivers and saves in the same view',async()=>{
 await mount();await click('查看原文');expect(host.querySelector('blockquote')?.textContent).toBe(source.content);await click('返回发现');expect(invoke.mock.calls.some(([,v])=>v.args.action==='respond')).toBe(false);expect(button('开始发现').disabled).toBe(true);
 await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());await click('开始发现');
 expect(prepares[0].notes).toEqual([source.locator]);expect(host.textContent).toContain(candidate.text);expect(host.textContent).toContain('分析方法与工作约定');expect(host.textContent).toContain('不计为资料事实依据');expect(host.textContent).toContain('共享记忆依赖');expect(host.textContent).toContain('小样验证规则 · 规则 · 版本 2');expect(host.textContent).not.toContain('project-internal');expect(button('保留这条发现').disabled).toBe(false);
 await click('保留这条发现');
 expect(saveCandidate).toHaveBeenCalledOnce();expect(host.textContent).toContain('已保留');await click('刷新结果');
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==='respond')).toHaveLength(1);
});
it('carries the saved identity into a follow-up and keeps an explicit maintain outcome',async()=>{
 await mount();await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());await click('开始发现');await click('保留这条发现');await click('加入后续记录');
 await click('核对这次变化');expect(prepares[prepares.length-1]).toMatchObject({targetInsightId:'saved',targetRevision:1,id:'work'});
 await click('维持判断并留记录');
 expect(saveCandidate.mock.calls[saveCandidate.mock.calls.length-1]).toEqual([origin,candidate,saved,[],[],'maintain']);
 await act(async()=>root.unmount());root=createRoot(host);await mount();
 expect(host.textContent).toContain('原判断');expect(button('维持判断并留记录')).toBeDefined();expect(host.textContent).not.toContain('保留这条发现');
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==='respond')).toHaveLength(2);
 await click('另开始一次发现');expect(button('开始发现').disabled).toBe(true);expect(host.textContent).not.toContain('原判断');
});
it('can investigate a single lead in the selected library without making the user write a prompt',async()=>{
 localStorage.setItem("hub.insights.search-scope.v1",JSON.stringify({libraries:[{id:"notes",name:"笔记"}],readings:[]}));
 await mount();
 expect(button('开始发现').disabled).toBe(true);
 await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());
 await click('开始发现');
 expect(prepares).toHaveLength(1);
 expect(prepares[0]).toMatchObject({notes:[source.locator],searchScope:{libraryIds:["notes"],readingItemKeys:[]}});
 expect(prepares[0].question).toEqual(expect.any(String));
});
it('hides the displayed answer and source when current authorization becomes unreadable',async()=>{
 await mount();await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());await click('开始发现');await click('旧复盘');expect(host.querySelector('blockquote')?.textContent).toBe(source.content);
 revoked=true;await act(async()=>listeners.get('library-runtime-updated')?.());
 expect(host.querySelector('blockquote')).toBeNull();expect(host.textContent).not.toContain(candidate.text);expect(host.textContent).not.toContain('完整答复');expect(saveCandidate).not.toHaveBeenCalled();
});

it('rejects a late preview after a real source change before any work has been created',async()=>{
 await mount();let complete:((value:typeof source)=>void)|undefined;
 const original=invoke.getMockImplementation()!;
 invoke.mockImplementation((command,request)=>request.args.action==='insightDiscoveryPreview'?new Promise(resolve=>{complete=resolve;}):original(command,request));
 await act(async()=>button('查看原文').click());
 await act(async()=>listeners.get('library-runtime-updated')?.());
 await act(async()=>complete!(source));
 expect(host.querySelector('.idd-source')).toBeNull();expect(prepares).toHaveLength(0);
});

it('keeps an unrelated sync from interrupting a preview while still rejecting changes to its own library',async()=>{
 await mount();let complete:((value:typeof source)=>void)|undefined;
 const original=invoke.getMockImplementation()!;
 invoke.mockImplementation((command,request)=>request.args.action==='insightDiscoveryPreview'?new Promise(resolve=>{complete=resolve;}):original(command,request));
 await act(async()=>button('查看原文').click());
 await act(async()=>listeners.get('library-runtime-updated')?.({payload:{libraryId:'unrelated',state:'idle'}}));
 await act(async()=>complete!(source));expect(host.querySelector('blockquote')?.textContent).toBe(source.content);
 await act(async()=>listeners.get('library-runtime-updated')?.({payload:{libraryId:'notes'}}));
 expect(host.querySelector('.idd-source')).toBeNull();
});

it('treats a restoring work scope as unknown and rejects its late initial scope after invalidation',async()=>{
 let completeScope:((value:unknown)=>void)|undefined,completeRead:((value:unknown)=>void)|undefined;
 const original=invoke.getMockImplementation()!;
 invoke.mockImplementation((command,request)=>{
  if(request.args.action==='insightAnalysisScope')return new Promise(resolve=>{completeScope=resolve;});
  if(request.args.action==='insightDiscoveryRead')return new Promise(resolve=>{completeRead=resolve;});
  return original(command,request);
 });
 await act(async()=>root.render(<InsightDiscovery data={data} target={saved} onOpenWork={vi.fn()} onView={vi.fn()}/>));
 await click('查看原文');expect(host.querySelector('.idd-source')).not.toBeNull();
 await act(async()=>listeners.get('library-runtime-updated')?.({payload:{libraryId:'inherited-other',state:'idle'}}));
 expect(host.querySelector('.idd-source')).toBeNull();expect(completeRead).toBeDefined();
 await act(async()=>completeScope!({sources:[{title:'stale-inherited-source',locator:source.locator,sourcePath:'old.md'}]}));
 expect(host.textContent).not.toContain('stale-inherited-source');
});

it('allows an unrelated preview while a valid initial inherited scope is still loading',async()=>{
 let completeScope:((value:unknown)=>void)|undefined;const original=invoke.getMockImplementation()!;
 invoke.mockImplementation((command,request)=>request.args.action==='insightAnalysisScope'?new Promise(resolve=>{completeScope=resolve;}):original(command,request));
 await act(async()=>root.render(<InsightDiscovery data={data} target={saved} onOpenWork={vi.fn()} onView={vi.fn()}/>));
 await click('查看原文');expect(host.querySelector('.idd-source')).not.toBeNull();
 await act(async()=>completeScope!({sources:[{title:'valid-inherited-source',locator:source.locator,sourcePath:'old.md'}]}));
 await click('返回发现');expect(host.textContent).toContain('valid-inherited-source');
});
it('formats Craft source with the shared reader while keeping exact text available',async()=>{
 await mount();const raw='<page id="one">\n<pageTitle>旧复盘</pageTitle>\n<content>\n  **先做小样验证。**\n</content>\n</page>';
 invoke.mockImplementationOnce(async()=>({...source,content:raw,facts:{provider:'craft'}}));await click('查看原文');
 expect(host.querySelector('.idd-source-text strong')?.textContent).toBe('先做小样验证。');
 expect(host.querySelector('.idd-source-text')?.textContent).not.toContain('<page');
 expect(host.querySelector('blockquote')?.textContent).toBe(raw);
 expect(invoke.mock.calls.some(([,v])=>v.args.action==='respond')).toBe(false);
});

it('keeps the current lookup when previewing a historical candidate and returning',async()=>{
 await mount();await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());
 await act(async()=>{const details=host.querySelector<HTMLDetailsElement>('.idd-history-lookup')!;details.open=true;details.dispatchEvent(new Event('toggle'));});
 await act(async()=>host.querySelector<HTMLInputElement>('.idd-history-lookup fieldset input')!.click());await click('查找可能相关的旧资料');
 await act(async()=>host.querySelector<HTMLButtonElement>('.idd-history-lookup article button')!.click());
 expect(host.querySelector<HTMLElement>('.idd-history-lookup')?.closest('[hidden]')).not.toBeNull();
 await click('返回发现');expect(host.querySelector('[aria-label="历史资料候选"]')?.textContent).toContain('找回的旧资料');
 expect(host.querySelector<HTMLInputElement>('.idd-history-lookup fieldset input')!.checked).toBe(true);
 await click('加入本次资料');expect(host.textContent).toContain('待添加 · 2');
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==='insightHistorySearch')).toHaveLength(1);
 expect(invoke.mock.calls.some(([,v])=>v.args.action==='respond')).toBe(false);
});

it('rechecks an open preview on focus and preserves it only while its version is readable',async()=>{
 await mount();await click('查看原文');
 await act(async()=>window.dispatchEvent(new Event('focus')));
 expect(host.querySelector('blockquote')?.textContent).toBe(source.content);
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==='insightDiscoveryPreview')).toHaveLength(2);
 const original=invoke.getMockImplementation()!;
 invoke.mockImplementation((command,request)=>request.args.action==='insightDiscoveryPreview'?Promise.reject(Error('原文版本已变化')):original(command,request));
 await act(async()=>window.dispatchEvent(new Event('focus')));
 expect(host.querySelector('blockquote')).toBeNull();expect(host.textContent).toContain('原文版本已变化');
 expect(invoke.mock.calls.some(([,v])=>v.args.action==='respond')).toBe(false);
});

it('uses the current work when rechecking a delivered source after starting and replacing a discovery',async()=>{
 await mount();await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());await click('开始发现');await click('旧复盘');
 await act(async()=>window.dispatchEvent(new Event('focus')));
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==='insightDiscoverySource').map(([,v])=>v.args.id)).toEqual(['work','work']);
 await click('返回发现');await click('另开始一次发现');
 const original=invoke.getMockImplementation()!;
 invoke.mockImplementation(async(command,request)=>{const value=await original(command,request);if(request.args.action==='insightDiscoveryPrepare')return {...value,workId:'new-work'};return value;});
 await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());await click('开始发现');await click('旧复盘');
 await act(async()=>window.dispatchEvent(new Event('focus')));
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==='insightDiscoverySource').slice(-2).map(([,v])=>v.args.id)).toEqual(['new-work','new-work']);
});

it('keeps the original judgment visible when every new candidate needs rechecking',async()=>{
 finished=true;prepares.push({targetInsightId:saved.id,previousText:saved.snapshot!.text});
 const current=invoke.getMockImplementation()!;
 invoke.mockImplementation(async(command,request)=>{
  const result=await current(command,request);
  if(request.args.action==='insightDiscoveryRead'&&result.results)result.results.candidates=[{...candidate,eligibility:'unavailable',reason:'资料内容已变化'}];
  return result;
 });
 await act(async()=>root.render(<InsightDiscovery data={data} target={saved} onOpenWork={vi.fn()} onView={vi.fn()}/>));
 await act(async()=>listeners.get('library-runtime-updated')?.());
 expect(host.querySelector('.idd-original')?.textContent).toContain(saved.snapshot!.text);
 expect(host.querySelector('.idd-compare-grid')).toBeNull();
 expect(host.textContent).toContain('资料内容已变化');
 expect(invoke.mock.calls.some(([,v])=>v.args.action==='respond')).toBe(false);
});

it('starts with three results and expands the remainder without another model run',async()=>{
 candidateCount=4;await mount();await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());await click('开始发现');
 expect(host.querySelectorAll('.idd-finding')).toHaveLength(3);await click('再看 1 条发现');expect(host.querySelectorAll('.idd-finding')).toHaveLength(4);
 expect(invoke.mock.calls.filter(([,v])=>v.args.action==='respond')).toHaveLength(1);
});

it('restores the chosen judgment after a source refresh without treating its earlier analysis as a follow-up',async()=>{
 finished=true;await act(async()=>root.render(<InsightDiscovery data={data} target={saved} onOpenWork={vi.fn()} onView={vi.fn()}/>));
 await act(async()=>listeners.get('library-runtime-updated')?.());
 expect(host.querySelector('.idd-original')?.textContent).toContain(saved.snapshot!.text);
 expect(host.querySelector('.idd-results')).toBeNull();expect(host.querySelector('.idd-answer')).toBeNull();
 expect(invoke.mock.calls.some(([,v])=>v.args.action==='respond')).toBe(false);
});

it('waits for a slow status refresh before scheduling the next poll',async()=>{
 await mount();await act(async()=>host.querySelector<HTMLInputElement>('.agent-material-choice input')!.click());
 const original=invoke.getMockImplementation()!;const releases:Array<()=>void>=[];
 invoke.mockImplementation((command:string,value:{args:Record<string,unknown>})=>value.args.action==='insightDiscoveryRead'?new Promise(resolve=>releases.push(()=>resolve(original(command,value)))):original(command,value));
 vi.useFakeTimers();
 try{
  await act(async()=>button('开始发现').click());
  await act(async()=>vi.advanceTimersByTimeAsync(5000));
  expect(releases).toHaveLength(2);
  await act(async()=>releases.forEach(release=>release()));
  expect(host.textContent).toContain(candidate.text);
 }finally{vi.useRealTimers();}
});
