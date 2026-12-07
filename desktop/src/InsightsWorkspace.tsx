import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref} from "react";
import {ArrowDownUp,
  ArrowUpRight,
  Bell,
  BellOff,
  BookOpen,
  Brain,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileSearch,
  Globe2,
  History,
  LayoutGrid,
  Layers3,
  Lock,
  MessageSquare,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  TriangleAlert,
  X,
} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import ReactMarkdown from "react-markdown";
import {useInsights} from "./useInsights";
import {correctionSourcesChanged, extractCorrectionProposals} from "./useSharedMemory";
import {InsightNotebookWorkspace} from "./InsightNotebookWorkspace";
import {InsightHistory} from "./InsightHistory";
import {InsightGalleryHome, type InsightGalleryFindingsState} from "./InsightGalleryHome";
import {useInsightGalleryAssistant} from "./InsightGalleryAssistant";
import {InsightScopeSettingsDialog,selectedSearchScope,useInsightSelection,insightScopeLabel} from "./InsightSearchScope";
import {observationStatus,progressChanged,scopeChanged} from "./InsightChangeMonitor";
import {InsightCases} from "./InsightCases";
import {StageReview} from "./StageReview";
import {InsightRecall} from "./InsightRecall";
import {InsightDiscovery} from "./InsightDiscovery";
import {InsightQuestionHome, type QuestionSession} from "./InsightQuestionHome";
import type {AgentMaterial} from "./AgentMaterials";
import {InsightMethods,InsightSharedMemory} from "./InsightMethods";
import {InsightPromoteMemoryDialog} from "./InsightPromoteMemoryDialog";
import {INSIGHT_TASK_LINKS_CHANGED, InsightTaskLinkSection} from "./InsightTaskLinkSection";
import {listInsightTaskLinks} from "./InsightActionLinks";
import {findingSections} from "./InsightFindingText";
import {insightSuggestedReplies,type Insight,type InsightCandidates,type InsightDelivery,type InsightEvent,type InsightObservationChange,type InsightSource} from "./InsightTypes";
import type {LibrarySummary} from "./SearchTypes";
import type {WorkSummary} from "./AgentConversationHistoryData";
import {AgentFloatingYieldContext,AgentPanelContext,type GalleryReturnTarget} from "./StandaloneAgentLauncher";
import {AgentCitationPreview} from "./AgentCitationPreview";
import {WorkspaceHeaderContext} from "./WorkspaceChrome";
import {userProfileStorage} from "./UserProfileStorage";
import "./InsightsWorkspace.css";

const stateNames={attention:"待关注",later:"稍后",done:"已处理"};
const validityNames={available:"出处已核对",review:"待复核",unavailable:"来源不可用"};
const perspectiveNames:Record<string,string>={knowledge:"知识与工作",life:"生活与进展",decision:"决定与变化"};
const stateTabs=["all","attention","later","done"] as const;
const defaultListWidth=344;
const minimumListWidth=260;
const maximumListWidth=500;
const INSIGHTS_LIST_WIDTH_KEY="hub.insights.list-width.v1";
const SPLIT_DRAG_THRESHOLD_PX=3;
const clampListWidth=(width:number)=>Math.max(minimumListWidth,Math.min(maximumListWidth,Math.round(width)));
const loadInsightsListWidth=()=>{
 try{
  const raw=userProfileStorage.getItem(INSIGHTS_LIST_WIDTH_KEY);
  if(raw===null)return defaultListWidth;
  const parsed=Number(raw);
  return Number.isFinite(parsed)?clampListWidth(parsed):defaultListWidth;
 }catch{return defaultListWidth;}
};
const saveInsightsListWidth=(width:number)=>{
 try{userProfileStorage.setItem(INSIGHTS_LIST_WIDTH_KEY,String(clampListWidth(width)));}catch{
  // Ignore storage errors so resizing remains responsive.
 }
};
const reviewNatureNames={fact:"资料陈述",selfReported:"用户自述",coOccurrence:"共同出现",inference:"模型推测"};
const inputNatureNames:Record<string,string>={selfReport:"本人记录",repost:"转贴材料",quotation:"引用他人",unknown:"性质未明确"};
const reasonNames:Record<string,string>={sharedMemoryChanged:"共享记忆依赖已变化，请重新核对",methodContextChanged:"分析方法或工作约定已变化",sourceChanged:"资料内容已变化",sourceUnavailable:"资料已删除或撤回访问",feedback:"有待处理的用户纠正",restore:"恢复后需要核对来源",userContextChanged:"已采用的用户补充发生变化",reviewDependencyChanged:"回顾的材料、窗口或覆盖发生变化"};
const observationSourceNames:Record<string,string>={note:"笔记",task:"任务",reading:"阅读收藏"};
const observationKindNames:Record<string,string>={added:"新增",changed:"变更",missing:"缺失"};
function formatObservationChanges(changes?:InsightObservationChange[]){
 if(!changes?.length)return [];
 const counts=new Map<string,{sourceKind:string;kind:string;count:number}>();
 for(const change of changes){
  if(!change||typeof change.kind!=="string"||typeof change.sourceKind!=="string")continue;
  const key=`${change.sourceKind}:${change.kind}`;
  const existing=counts.get(key);
  if(existing)existing.count+=1;
  else counts.set(key,{sourceKind:change.sourceKind,kind:change.kind,count:1});
 }
 return [...counts.values()].map(entry=>`${observationSourceNames[entry.sourceKind]??"来源"}${observationKindNames[entry.kind]??"变化"}（${entry.count} 项）`);
}
const dateTimeFmt=new Intl.DateTimeFormat("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
const shortDateFmt=new Intl.DateTimeFormat("zh-CN",{month:"numeric",day:"numeric"});
const time=(at:number)=>dateTimeFmt.format(at);
type Data=ReturnType<typeof useInsights>;

let sharedCardResizeObserver:ResizeObserver|null=null;
function getSharedCardResizeObserver(){
 if(typeof ResizeObserver==="undefined")return null;
 if(!sharedCardResizeObserver){
  sharedCardResizeObserver=new ResizeObserver(entries=>{
   for(const entry of entries){
    // Always measure border-box height to match the initial getBoundingClientRect() measurement.
    const height=entry.target.getBoundingClientRect().height;
    if(height>0)(entry.target as HTMLElement).style.setProperty("--finding-card-height",`${height}px`);
   }
  });
 }
 return sharedCardResizeObserver;
}

function FindingCard({checking,className,children}:{checking?:boolean;className:string;children:ReactNode}){
 const card=useRef<HTMLElement>(null);
 useLayoutEffect(()=>{
  const node=card.current;
  if(!node||checking)return;
  // Remember only the geometry while the finding is visible. Its text is removed during access checks.
  const height=node.getBoundingClientRect().height;
  if(height>0)node.style.setProperty("--finding-card-height",`${height}px`);
  const observer=getSharedCardResizeObserver();
  observer?.observe(node);
  return ()=>observer?.unobserve(node);
 },[checking]);
 return <article ref={card} className={className} data-checking={checking||undefined}>{children}</article>;
}

type TopicSource = {title:string;workId:string;body?:string};

function topicFromFinding(item:Insight):TopicSource {
 const preview=findingPreview(item.snapshot!.text);
 const question=item.workTitle?.trim();
 return {workId:item.workId,title:question||preview.title,body:(question?[preview.title,preview.body].filter(Boolean).join(" "):preview.body).slice(0,300)};
}

function FindingQuickActions({item,data,onReview,onSnooze,onTrack}:{onTrack?:(item:Insight)=>void;item:Insight;data:Data;onReview:(item:Insight)=>void;onSnooze:(item:Insight)=>void}){
 const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
 const [open,setOpen]=useState(false);
 useLayoutEffect(()=>{
  const button=trigger.current,popup=panel.current;
  if(!open||!button||!popup)return;
  const list=button.closest(".insights-content"),grid=button.closest(".insights-grid");
  const viewport=window.visualViewport;
  const position=()=>{
   if(button.closest("[hidden]")){popup.hidePopover();return;}
   if(!popup.getClientRects().length)return;
   const anchor=button.getBoundingClientRect(),clip=list?.getBoundingClientRect();
   if(!anchor.width||!anchor.height||(clip&&(anchor.bottom<=clip.top||anchor.top>=clip.bottom||anchor.right<=clip.left||anchor.left>=clip.right))){
    popup.hidePopover();return;
   }
   const left=(viewport?.offsetLeft??0)+8,top=(viewport?.offsetTop??0)+8;
   const right=left+(viewport?.width??window.innerWidth)-16,bottom=top+(viewport?.height??window.innerHeight)-16;
   popup.style.maxWidth=`${Math.max(0,right-left)}px`;
   const above=anchor.top-4-top,below=bottom-anchor.bottom-4;
   const fullHeight=popup.scrollHeight+popup.offsetHeight-popup.clientHeight;
   const placeAbove=above>=fullHeight||(below<fullHeight&&above>=below);
   popup.style.maxHeight=`${Math.max(0,placeAbove?above:below)}px`;
   const size=popup.getBoundingClientRect();
   popup.style.left=`${Math.max(left,Math.min(anchor.right-size.width,right-size.width))}px`;
   popup.style.top=`${placeAbove?anchor.top-4-size.height:anchor.bottom+4}px`;
   popup.dataset.positioned="";
  };
  position();
  const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(position);
  for(const node of [button,popup,list,grid])if(node)observer?.observe(node);
  popup.addEventListener("toggle",position);
  window.addEventListener("scroll",position,true);window.addEventListener("resize",position);
  viewport?.addEventListener("scroll",position);viewport?.addEventListener("resize",position);
  return ()=>{
   delete popup.dataset.positioned;
   observer?.disconnect();popup.removeEventListener("toggle",position);
   window.removeEventListener("scroll",position,true);window.removeEventListener("resize",position);
   viewport?.removeEventListener("scroll",position);viewport?.removeEventListener("resize",position);
  };
 },[open,item]);
 const disabled=data.busy||!item.snapshot;
 const close=()=>panel.current?.hidePopover();
 const run=(action:()=>void)=>{
  close();
  trigger.current?.focus({preventScroll:true});
  action();
 };
 return <div className="insights-card-menu"
  onBlur={event=>{if(open&&event.relatedTarget instanceof Node&&!event.currentTarget.contains(event.relatedTarget))close();}}
  onKeyDown={event=>{
   if(!open||event.nativeEvent.isComposing)return;
   if(event.key==="Escape"){event.preventDefault();close();trigger.current?.focus({preventScroll:true});}
   event.stopPropagation();
  }}>
  <button ref={trigger} type="button" className="insights-card-menu-trigger" aria-label="发现快捷操作" popoverTarget={id} aria-expanded={open}><MoreHorizontal size={17}/></button>
  <div ref={panel} id={id} popover="auto" className="insights-menu-content insights-card-popover" role="group" aria-label="发现快捷操作"
   data-hub-keyboard-scope="insight-actions" data-keyboard-open={open} onBeforeToggle={event=>{
    const opening=event.newState==="open";
    if(opening)event.currentTarget.closest(".insights-workspace")?.querySelectorAll<HTMLDetailsElement>("details.insights-menu[open]").forEach(menu=>{menu.open=false;});
    setOpen(opening);
   }}>
   {open&&<>
    {onTrack&&<button type="button" disabled={disabled} onClick={()=>run(()=>onTrack(item))}>转为持续留意</button>}
    <button type="button" disabled={disabled} onClick={()=>run(()=>onReview(item))}>加入后续记录并核对</button>
    <button type="button" disabled={disabled} onClick={()=>run(()=>onSnooze(item))}>选择稍后时间</button>
    {(["attention","later","done"] as const).map(state=><button type="button" key={state} disabled={disabled}
     onClick={()=>run(()=>{void data.change(item,"insightStatus",{state,...(state==="later"?{snoozeUntil:Date.now()+86400000}:{})}).catch(()=>undefined);})}>{stateNames[state]}{state==="later"?"一天":""}</button>)}
   </>}
  </div>
 </div>;
}

function InsightDialog({title,children,onClose,wide=false,inline=false,className=""}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean;inline?:boolean;className?:string}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(inline)return;const node=ref.current;if(node?.showModal)node.showModal();else if(node)node.open=true;return()=>{node?.close?.();};},[inline]);
 if(inline)return <section className="insights-inline-detail" aria-label={title}><header><h2>{title}</h2><button type="button" aria-label="关闭详情" onClick={onClose}><X size={18}/></button></header>{children}</section>;
 return <dialog ref={ref} className={`insights-dialog${wide?" insights-dialog-wide":""} ${className}`} aria-label={title} onCancel={event=>{event.preventDefault();onClose();}}>
  <header><h2>{title}</h2><button type="button" className="icon-button" aria-label="关闭对话框" onClick={onClose}><X size={19}/></button></header>{children}
 </dialog>;
}

function ResultPicker({data,target,onClose,onOpenWork}:{data:Data;target?:Insight;onClose:()=>void;onOpenWork:(id:string)=>void}){
 const [works,setWorks]=useState<WorkSummary[]>([]),[workId,setWorkId]=useState(target?.workId??""),[workQuery,setWorkQuery]=useState(""),[worksLoading,setWorksLoading]=useState(false);
 const [deliveries,setDeliveries]=useState<InsightDelivery[]>([]),[before,setBefore]=useState<string|null>(null),[deliveryId,setDeliveryId]=useState("");
 const [candidates,setCandidates]=useState<InsightCandidates|null>(null),[selected,setSelected]=useState<string[]>([]),[contexts,setContexts]=useState<string[]>([]),[checked,setChecked]=useState(false);
 const [feedbacks,setFeedbacks]=useState<string[]>([]),[error,setError]=useState(""),[loading,setLoading]=useState(true),[saved,setSaved]=useState(0),[replayed,setReplayed]=useState(0),[workCursor,setWorkCursor]=useState<unknown>(null);
 const deliveriesRequest=useRef(0),candidatesRequest=useRef(0),saving=useRef(false),verifiedCandidates=useRef(""),pickerBody=useRef<HTMLDivElement>(null),pickerScroll=useRef(0);
 // Work metadata belongs to the user; registry refreshes revalidate the selected
 // delivery below without resetting pagination through the user's Work history.
 useEffect(()=>{let active=true;setWorksLoading(true);void data.selectWorks(undefined,workQuery.trim()).then(v=>{if(!active)return;setWorks(v.works);setWorkCursor(v.nextCursor);if(!target)setWorkId(v.works[0]?.id??"");}).catch(e=>active&&setError(String(e))).finally(()=>{if(active){setLoading(false);setWorksLoading(false);}});return()=>{active=false;};},[workQuery]);
 useEffect(()=>{if(!workId)return;const ticket=++deliveriesRequest.current;setLoading(true);setError("");setCandidates(null);setSelected([]);setChecked(false);setContexts([]);setDeliveries([]);setDeliveryId("");void data.deliveries(workId).then(v=>{if(ticket!==deliveriesRequest.current)return;setDeliveries(v.items);setBefore(v.nextBeforeRecordId??null);setDeliveryId(v.items[0]?.deliveryRecordId??"");}).catch(e=>ticket===deliveriesRequest.current&&setError(String(e))).finally(()=>ticket===deliveriesRequest.current&&setLoading(false));return()=>{++deliveriesRequest.current;};},[workId]);
 useEffect(()=>{if(!deliveryId)return;const ticket=++candidatesRequest.current;setLoading(true);setCandidates(null);void data.candidates(workId,deliveryId).then(v=>{if(ticket!==candidatesRequest.current)return;const signature=JSON.stringify(v);if(signature!==verifiedCandidates.current){pickerScroll.current=0;setChecked(false);setContexts([]);setSelected([]);}verifiedCandidates.current=signature;setCandidates(v);}).catch(e=>{if(ticket===candidatesRequest.current){verifiedCandidates.current="";setChecked(false);setSelected([]);setError(String(e));}}).finally(()=>ticket===candidatesRequest.current&&setLoading(false));return()=>{++candidatesRequest.current;};},[workId,deliveryId,data.generation]);
 useEffect(()=>{if(!loading&&pickerBody.current)pickerBody.current.scrollTop=pickerScroll.current;},[loading]);
 const pendingFeedback=(target?.events??[]).filter(e=>e.kind==="insightFeedback"&&e.body?.kind==="correction"&&target?.reasons.some(r=>r.active&&r.kind==="feedback"&&r.reference?.feedbackId===e.id));
 const toggle=(values:string[],key:string)=>values.includes(key)?values.filter(v=>v!==key):[...values,key];
 const save=async()=>{
  if(!candidates||saving.current||!checked)return;saving.current=true;setError("");
  try{for(const candidate of candidates.candidates.filter(v=>selected.includes(v.findingPointer))){const result=await data.saveCandidate(candidates.origin,candidate,target,feedbacks,contexts);setSelected(old=>old.filter(v=>v!==candidate.findingPointer));if(result.existingOrigin||result.replayed)setReplayed(n=>n+1);else setSaved(n=>n+1);}await data.refresh();if(target)onClose();}
  catch(e){setError(String(e));}finally{saving.current=false;}
 };
 return <InsightDialog title={target?"更新这条发现":"从已有成果保存发现"} onClose={onClose} wide className="insights-result-picker">
  <p className="insights-dialog-intro">选择已发布、带可核对引用的结构化发现。浏览与保存不会启动分析。</p>
  {!target&&<div className="insights-picker-controls"><label>搜索事项<input aria-label="搜索成果事项" placeholder="按事项标题查找…" maxLength={200} value={workQuery} onChange={e=>{setWorkQuery(e.target.value);setWorkId("");setCandidates(null);setChecked(false);setSelected([]);}}/></label></div>}
  <div className="insights-picker-controls"><label>事项<select aria-label="成果事项" value={workId} disabled={!!target||loading||worksLoading} onChange={e=>setWorkId(e.target.value)}><option value="">选择事项</option>{works.map(w=><option key={w.id} value={w.id}>{w.goal}</option>)}{target&&!works.some(w=>w.id===target.workId)&&<option value={target.workId}>原事项</option>}</select></label>
   {workCursor!=null&&!target&&<button type="button" disabled={worksLoading} onClick={()=>{setWorksLoading(true);void data.selectWorks(workCursor,workQuery.trim()).then(v=>{setWorks(old=>[...old,...v.works.filter(w=>!old.some(o=>o.id===w.id))]);setWorkCursor(v.nextCursor);}).catch(e=>setError(String(e))).finally(()=>setWorksLoading(false));}}>更多事项</button>}
   <label>已发布成果<select aria-label="选择固定成果" value={deliveryId} disabled={loading} onChange={e=>setDeliveryId(e.target.value)}><option value="">选择成果</option>{deliveries.map(d=><option key={d.deliveryRecordId} value={d.deliveryRecordId}>{time(d.generatedAt)} · {d.findingCount} 条候选</option>)}</select></label>
   {before&&<button type="button" disabled={loading} onClick={()=>void data.deliveries(workId,before).then(v=>{setDeliveries(old=>[...old,...v.items]);setBefore(v.nextBeforeRecordId??null);}).catch(e=>setError(String(e)))}>更早的成果</button>}
  </div>
  {candidates&&<p className="insights-dialog-intro">成果生成于 {time(candidates.origin.generatedAt)}。下方逐条列出实际依据；核对范围是 Hub 当前已同步的内容，远端最新状态仍需到来源查看。</p>}
  <div className="insights-picker-body" ref={pickerBody} onScroll={e=>{if(!loading)pickerScroll.current=e.currentTarget.scrollTop;}} aria-busy={loading}>{loading?<p role="status">正在核对成果和当前依据…</p>:!workId?<p>尚无可选择的事项。先在 Hub 助手中分析授权资料，明确要求“给出有依据的结构化发现”。</p>:!deliveryId?<p>该事项尚无已发布成果，可在原事项中继续。</p>:candidates?.reason?<p role="status">{candidates.reason}</p>:candidates?.candidates.map(candidate=><div className="insights-candidate" key={candidate.findingPointer}>
   {candidate.eligibility==="unavailable"?<p className="insights-notice">{candidate.reason}</p>:<><label><input type={target?"radio":"checkbox"} name="insightCandidate" checked={selected.includes(candidate.findingPointer)} onChange={()=>{setSelected(target?[candidate.findingPointer]:toggle(selected,candidate.findingPointer));setChecked(false);}}/><span className="insights-candidate-text"><ReactMarkdown skipHtml allowedElements={["strong","em","code","br"]} unwrapDisallowed>{candidate.text}</ReactMarkdown></span></label>
    {candidate.reviewDependency&&<div className="insights-notice"><p>{reviewNatureNames[candidate.reviewDependency.nature]} · 回顾依据</p>{candidate.reviewDependency.dependencies.filter(d=>d.kind==="userInput").map((d,i)=><blockquote key={i}>{d.quote}<small>{inputNatureNames[d.nature??"unknown"]} · 版本 {d.version}</small></blockquote>)}</div>}
    <InsightMethods entries={candidate.methodDependencies}/><InsightSharedMemory entries={candidate.sharedMemoryDependencies}/><div className="insights-source-list">{candidate.sourceCitations?.map((source,index)=><details key={index}><summary><FileText size={14}/>{source.excerpt.title} · 已核对版本</summary><blockquote>{source.quote}</blockquote><small>{source.excerpt.sourcePath} · 第 {source.excerpt.startChar+1}–{source.excerpt.endChar} 字符</small></details>)}</div></>}
   </div>)}
   {!!candidates?.candidates.some(v=>v.eligibility==="verifiedSources")&&<fieldset className="insights-background"><legend>影响判断的共同背景（如有）</legend><p>这里只列出本次成果实际读取且当前可用的材料；按选中发现的实际依赖选择。</p>{candidates.contextOptions?.map(context=><label key={context.evidenceId}><input type="checkbox" checked={contexts.includes(context.evidenceId)} onChange={()=>{setContexts(toggle(contexts,context.evidenceId));setChecked(false);}}/>{context.title}</label>)}
    <label className="insights-confirm"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>已核对所选发现的依据及列出的依赖</label></fieldset>}
   {!!pendingFeedback.length&&<fieldset className="insights-background"><legend>这次成果已按哪些补充修正</legend><p>只选择本次实际送入运行、并已在新结论中处理的补充；未选项继续待复核。</p>{pendingFeedback.map(f=><label key={f.id}><input type="checkbox" checked={feedbacks.includes(f.id)} onChange={()=>setFeedbacks(toggle(feedbacks,f.id))}/>{f.body?.text}</label>)}</fieldset>}
  </div>
  {selected.length>0&&<div className="insights-writeback-preview" aria-label="写回目标与内容确认"><strong>写回目标与确认</strong><p>{target?`将更新原发现至版本 v${target.headRevision+1}（保留历史版本与已有处理状态），已选 ${selected.length} 条成果。`:`将把所选 ${selected.length} 条发现写入本机洞察库，保留原文出处。`} 重复选择同一出处不会新增重复发现；取消不会写入任何内容。</p></div>}
  {error&&<p className="insights-error" role="alert">{error}</p>}{(saved>0||replayed>0)&&<p role="status">{saved>0?`已保存 ${saved} 条`:""}{saved>0&&replayed>0?"；":""}{replayed>0?`已核实 ${replayed} 条此前已保存（沿用原记录，未重复写入）`:""}；重复选择不会新增发现或重置状态。</p>}
  {data.unresolved&&<p className="insights-dialog-intro" role="status">有一项保存结果需要核对，已确认保存的内容会保留。关闭此窗口后，可在发现页核对提交结果。</p>}
  <footer>{workId&&<button type="button" onClick={()=>onOpenWork(workId)}>查看原事项</button>}<button type="button" onClick={onClose}>取消</button><button type="button" className="insights-primary" disabled={!selected.length||!checked||data.busy||loading||!!data.unresolved} onClick={()=>void save()}><Check size={16}/>{data.busy?"正在保存…":target?"确认更新这条发现":"保存所选发现"}</button></footer>
 </InsightDialog>;
}

function InsightDetail({data,item,onClose,onUpdate,onOpenWork,libraries,onOpenTask,inline=false,embeddedFeed=false,onPrevious,onNext,focus,onFocus,initialFeedback,onFeedback,onSnooze,desktop=false,closeRef,onReview,onTrack,onAskFinding,onPrefillReply,onOpenDesktopCitation,onToggleDesktopInspector,desktopInspectorTab,onYieldFloatingAgent,onQuickTriage,taskDrawerRequest}:{onAskFinding?:(trigger:HTMLButtonElement,question?:string)=>void;onPrefillReply?:(item:Insight,reply:string)=>void;onOpenDesktopCitation?:(item:Insight,index:number,trigger?:HTMLElement|null)=>void;onToggleDesktopInspector?:(tab:"source"|"log",trigger?:HTMLElement|null)=>void;desktopInspectorTab?:"scope"|"source"|"notes"|"drafts"|"log"|null;onYieldFloatingAgent?:()=>void;onQuickTriage?:(item:Insight,state:"done"|"later")=>void;taskDrawerRequest?:{key:number;title?:string}|null;data:Data;onTrack?:(item:Insight)=>void;desktop?:boolean;embeddedFeed?:boolean;closeRef?:Ref<HTMLButtonElement>;onReview:()=>void;item:Insight;initialFeedback:string;onFeedback:(value:string)=>void;onSnooze:()=>void;onPrevious?:()=>void;onNext?:()=>void;focus:boolean;onFocus:()=>void;onClose:()=>void;onUpdate:()=>void;onOpenWork:(id:string)=>void;libraries?:LibrarySummary[];onOpenTask?:(target:{taskId:string;libraryId:string;insightId:string})=>void;inline?:boolean}){
 const citationTrigger=useRef<HTMLElement|null>(null);
 const citationTicket=useRef(0);
 const [feedback,setFeedbackState]=useState(initialFeedback),[kind,setKind]=useState("correction"),[source,setSource]=useState<InsightSource|null>(null),[sourceIndex,setSourceIndex]=useState<number|null>(null),[error,setError]=useState(""),[sendFeedbackIds,setSendFeedbackIds]=useState<string[]>([]),[restoreConfirmed,setRestoreConfirmed]=useState(false),[promoteMemory,setPromoteMemory]=useState(false),[memoryNotice,setMemoryNotice]=useState("");
 const [extracting,setExtracting]=useState(false),[applicability,setApplicability]=useState(""),[exceptions,setExceptions]=useState("");
 const [hasLinkedTask,setHasLinkedTask]=useState(()=>{
  try{return listInsightTaskLinks().some(l=>l.insightId===item.id);}catch{return false;}
 });
 useEffect(()=>{
  const sync=()=>{
   try{setHasLinkedTask(listInsightTaskLinks().some(l=>l.insightId===item.id));}
   catch{setHasLinkedTask(false);}
  };
  sync();
  window.addEventListener(INSIGHT_TASK_LINKS_CHANGED,sync);
  return()=>window.removeEventListener(INSIGHT_TASK_LINKS_CHANGED,sync);
 },[item.id]);
 useEffect(()=>{
  ++citationTicket.current;
  setSource(null);
  setSourceIndex(null);
 },[item.checking,item.contentRevision,item.snapshot]);
 const setFeedback=(value:string)=>{setFeedbackState(value);onFeedback(value);};
 const current=(item.contentRevision??item.headRevision)===item.headRevision;
 const act=(action:string,fields:Record<string,unknown>={})=>data.change(item,action,fields).then(result=>{
  if(action==="insightWithdrawFeedback")correctionSourcesChanged();
  return result;
 }).catch(e=>setError(String(e)));
 const pending=item.events?.filter(e=>e.kind==="insightFeedback"&&e.body?.kind==="correction"&&item.reasons.some(r=>r.active&&r.kind==="feedback"&&r.reference?.feedbackId===e.id))??[];
 const lastStatus=[...(item.events??[])].reverse().find(e=>e.kind==="insightStatus");
 const submit=async()=>{try{
  await data.change(item,"insightFeedback",{text:feedback.trim(),kind,...(kind==="correction"&&{
   applicability:applicability.trim()||undefined,exceptions:exceptions.trim()||undefined,
  })});
  setFeedback("");setApplicability("");setExceptions("");
 }catch(e){setError(String(e));}};
 const extract=async()=>{
  setExtracting(true);setError("");
  try{setMemoryNotice(await extractCorrectionProposals({insightId:item.id}));}
  catch(e){setError(String(e));}
  finally{setExtracting(false);}
 };
 const restoreCitationFocus=()=>{
  const target=citationTrigger.current;
  citationTrigger.current=null;
  requestAnimationFrame(()=>{if(target?.isConnected)target.focus({preventScroll:true});});
 };
 const openCitation=async(index:number,trigger?:HTMLElement|null)=>{
  if(desktop&&onOpenDesktopCitation){
   onOpenDesktopCitation(item,index,trigger);
   return;
  }
  const ticket=++citationTicket.current;
  if(trigger)citationTrigger.current=trigger;
  if(desktop)onYieldFloatingAgent?.();
  try{
   const value=await data.source(item,index);
   if(ticket!==citationTicket.current)return;
   setSource(value);setSourceIndex(index);
  }catch(error){if(ticket===citationTicket.current)setError(String(error));}
 };
 const returnFromCitation=()=>{
  setSource(null);
  setSourceIndex(null);
  restoreCitationFocus();
 };
 const contentRevision=item.contentRevision??item.headRevision;
 const versionBadge=current?`内容版本 ${contentRevision}（当前）`:`历史版本 ${contentRevision} / ${item.headRevision}`;
 const text=item.snapshot?.text??"";
 const sections=findingSections(text);
 const title=findingPreview(text).title;
 const sourceCitations=item.snapshot?.sourceCitations??[];
 const firstQuoteIndex=sourceCitations.findIndex(citation=>citation.quote?.trim());
 const firstQuote=firstQuoteIndex>=0?sourceCitations[firstQuoteIndex]:undefined;
 const citationSiblings=sourceCitations.length>1?sourceCitations.map((citation,index)=>({
  key:`${citation.evidenceId}-${index}`,
  title:citation.excerpt.title,
  active:sourceIndex===index,
  onSelect:()=>{void openCitation(index);},
 })):undefined;
 const generatedAt=item.snapshot?.origin.generatedAt??item.createdAt;
 const observation=item.observation;
 const observedAt=observation&&typeof observation.observedAt==="number"&&Number.isFinite(observation.observedAt)&&observation.observedAt>0?observation.observedAt:null;
 const observationChanges=formatObservationChanges(observation?.changes);
 const rawTitle=findingPreview(text,false).title;
 const readerText=desktop?text.trimStart().replace(/^#{1,3}[ \t]+发现[ \t]*[:：]?[ \t]*\r?\n\s*/u,""):text;
 const titleLine=desktop?readerText.match(/^(?:\*\*([^*\r\n]+)\*\*|#{1,6}[ \t]+([^\r\n]+))[ \t]*(?:\r?\n|$)/u):null;
 const readerTitle=titleLine ? (titleLine[1]??titleLine[2]).trim() : desktop&&rawTitle&&readerText.startsWith(rawTitle) ? rawTitle : "";
 const displayedText=readerTitle?readerText.slice(titleLine?.[0].length??readerTitle.length).replace(/^\s*(?:\[\d+\][ \t]*)+(?:\r?\n|$)/u,"").trimStart():readerText;
 const hasStructuredSections=Boolean(sections.why||sections.conditions||sections.limits||sections.comparison);
 const conclusionSource=current&&hasStructuredSections?sections.body:readerText;
 const conclusionTitleLine=desktop?conclusionSource.match(/^(?:\*\*([^*\r\n]+)\*\*|#{1,6}[ \t]+([^\r\n]+))[ \t]*(?:\r?\n|$)/u):null;
 const conclusionBody=readerTitle
  ?(conclusionSource.startsWith(conclusionTitleLine?.[0]??"")&&conclusionTitleLine
     ?conclusionSource.slice(conclusionTitleLine[0].length)
     :conclusionSource.startsWith(rawTitle)?conclusionSource.slice(rawTitle.length):conclusionSource)
    .replace(/^\s*(?:\[\d+\][ \t]*)+(?:\r?\n|$)/u,"").trimStart()
  :conclusionSource;
 const hasDraftFeedback=Boolean(feedback.trim());
 const revisions=<label className="insights-revisions"><span>{desktop?"内容版本":"查看内容版本"}</span><select aria-label="查看内容版本" value={item.contentRevision??item.headRevision} onChange={e=>void data.open(item.id,Number(e.target.value)).catch(e=>setError(String(e)))}>{Array.from({length:item.headRevision},(_,i)=>i+1).reverse().map(n=><option key={n} value={n}>版本 {n}{n===item.headRevision?"（当前）":""}</option>)}</select></label>;
 const citations=<div className="insights-source-list">{sourceCitations.map((citation,index)=><article key={index}><strong>{citation.excerpt.title}</strong><small className="insights-source-path">{citation.excerpt.sourcePath} · 第 {citation.excerpt.startChar+1}–{citation.excerpt.endChar} 字符</small><blockquote>{citation.quote}</blockquote><button type="button" disabled={data.busy} onClick={e=>void openCitation(index,e.currentTarget)}>查看引用原文 <ArrowUpRight size={13}/></button></article>)}</div>;
 const navigation=<div className="insights-detail-navigation"><button type="button" disabled={!onPrevious} onClick={onPrevious}>上一条</button><button type="button" disabled={!onNext} onClick={onNext}>下一条</button><button type="button" aria-pressed={focus} onClick={onFocus}>{focus?"退出专注":"专注阅读"}</button>
   {desktop&&<div className="insights-detail-tools">
    <button type="button" className="icon-button insights-tool-quote" aria-label="原文引文核对" title="原文引文核对" aria-expanded={desktopInspectorTab==="source"} disabled={!item.snapshot||item.checking} onClick={e=>onToggleDesktopInspector?.("source",e.currentTarget)}>{item.validity==="review"&&<span className="insights-review-dot" aria-hidden="true"/>}<FileSearch size={16}/></button>
    <button type="button" className="icon-button" aria-label="版本与溯源" title="版本与溯源" aria-expanded={desktopInspectorTab==="log"} disabled={!item.snapshot||item.checking} onClick={e=>onToggleDesktopInspector?.("log",e.currentTarget)}><ShieldCheck size={16}/></button>
   </div>}
 </div>;
 const body=<>
  {(!inline||!desktop)&&navigation}
  <div className="insights-detail-body"><div className="insights-detail-article">{!desktop&&source&&item.snapshot&&!item.checking?<AgentCitationPreview value={{excerpt:source.excerpt,quote:source.quote??"",onReturn:returnFromCitation,siblings:citationSiblings}} closeLabel="返回发现" returnText="返回发现" metaBadge={versionBadge}/>:<>
   {!embeddedFeed&&readerTitle&&<h2 className="insights-finding-heading">{plainFindingText(readerTitle)}</h2>}
   {!embeddedFeed&&<div className="insights-detail-meta">{desktop?<><FindingStatus item={item}/><FindingValidity item={item}/></>:<><span>{stateNames[item.processingState]}</span><span>{validityNames[item.validity]}</span></>}
    {!desktop&&<span>内容版本 {item.contentRevision??item.headRevision}</span>}
    {desktop&&item.snapshot&&current&&<button type="button" className="insights-star" disabled={data.busy} aria-label={item.starred?"取消星标":"星标发现"} aria-pressed={!!item.starred} onClick={()=>void act("insightStar",{starred:!item.starred})}><Star size={15} fill={item.starred?"currentColor":"none"}/></button>}
    {!desktop&&<span>{time(item.updatedAt)}</span>}
   </div>}
   {desktop&&!embeddedFeed&&<div className="insights-detail-divider" aria-hidden="true"/>}
   {!item.snapshot?<section className="insights-notice"><p>{item.checking?"正在重新核对当前访问；未保存的补充已暂时保留。":item.restorePending?"这条发现来自恢复的备份。请重新确认原事项的资料访问，旧授权不会自动恢复。":(item.unavailableReason??"来源或原事项当前不可访问，已隐藏正文、引文与历史内容。")}</p>{current&&item.canRevise&&!item.checking&&<><button type="button" onClick={()=>onOpenWork(item.workId)}>到原事项重新核对</button><button type="button" disabled={data.busy} onClick={onUpdate}>选择新成果修订</button></>}{!current&&<button type="button" onClick={()=>void data.open(item.id).catch(e=>setError(String(e)))}>切换至当前版本</button>}{item.restorePending&&<><button type="button" onClick={()=>onOpenWork(item.workId)}>到原事项查看资料范围</button><label className="insights-confirm"><input type="checkbox" checked={restoreConfirmed} onChange={e=>setRestoreConfirmed(e.target.checked)}/>我已核对当前本机资料的访问范围；远端最新状态仍需在来源库核对</label><button type="button" disabled={data.busy||!restoreConfirmed} onClick={()=>void act("insightRestoreAccess",{confirmCurrentAccess:true})}>重新确认原事项的本机访问</button></>}</section>:<>
    {desktop&&!current&&<div className="insights-notice insights-readonly" role="status"><History size={15}/><span>正在查看历史版本 {item.contentRevision}</span>{revisions}<button type="button" onClick={()=>void data.open(item.id).catch(e=>setError(String(e)))}>切换至当前版本</button></div>}
    {item.validity==="review"&&<section className={desktop?"insights-notice insights-evidence-review":"insights-notice"} aria-label="依据待复核">
     {desktop&&<strong><TriangleAlert size={16}/>依据待复核</strong>}
     {item.reasons.filter(r=>r.active).map(r=><p key={r.id}>{reasonNames[r.kind]??"依据或适用条件需要重新核对"}</p>)}
     {desktop&&current&&<button type="button" disabled={data.busy} onClick={onReview}><RefreshCw size={14}/>加入新记录并核对</button>}
    </section>}
    {current?<div className="insights-reading-context" aria-label="发现的依据与限制">
     {(conclusionBody||sections.why)&&<section className="insights-reading-section" aria-label="结论">
      {conclusionBody&&<div className="insights-finding-text"><ReactMarkdown skipHtml allowedElements={["p","h2","h3","h4","strong","em","code","br","ul","ol","li","blockquote"]} unwrapDisallowed>{conclusionBody}</ReactMarkdown></div>}
      {sections.why&&<div className="insights-reading-basis"><strong>判断依据（模型分析）</strong><p>{sections.why}</p></div>}
     </section>}
     <section className="insights-reading-section insights-reading-unknowns" aria-label="关键未知">
      <h3>关键未知</h3>
      <p>{sections.limits || "这条发现未单独记录限制与未知。"}</p>
      {sections.conditions&&<div className="insights-reading-conditions"><strong>适用条件</strong><p>{sections.conditions}</p></div>}
     </section>
     <section className="insights-reading-section insights-reading-quotes" aria-label="相关原文">
      <div className="insights-reading-context-head">
       <h3>相关原文</h3>
       {firstQuote&&<div className="insights-reading-context-actions">
        <button type="button" className="insights-link-btn" disabled={data.busy} onClick={e=>void openCitation(firstQuoteIndex,e.currentTarget)}>定位引用原文 <ArrowUpRight size={13}/></button>
        {desktop&&sourceCitations.length>1&&<button type="button" className="insights-link-btn" disabled={data.busy} onClick={e=>onToggleDesktopInspector?.("source",e.currentTarget)}>全部 {sourceCitations.length} 处依据</button>}
       </div>}
      </div>
      {firstQuote ? <blockquote>{firstQuote.quote} <cite>《{firstQuote.excerpt.title}》</cite></blockquote> : <p className="insights-muted">这条发现没有保存直接引文。</p>}
     </section>
     {desktop&&<section className="insights-reading-section insights-reading-next-section" aria-label="下一步">
      {item.snapshot&&current&&<div className="insights-inline-triage" aria-label="快捷处理">
       <button type="button" className="insights-triage-btn is-primary" disabled={data.busy} onClick={()=>onQuickTriage?onQuickTriage(item,"done"):void act("insightStatus",{state:"done"})}><CheckCircle2 size={14}/>知道了</button>
       <button type="button" className="insights-triage-btn" disabled={data.busy} onClick={()=>onQuickTriage?onQuickTriage(item,"later"):void act("insightStatus",{state:"later",snoozeUntil:Date.now()+86_400_000})}><Clock3 size={14}/>稍后一天</button>
       <button type="button" className="insights-triage-btn" disabled={data.busy} onClick={onSnooze}>选择稍后时间</button>
       {onTrack&&<button type="button" className="insights-triage-btn" disabled={data.busy} onClick={()=>onTrack(item)}><Bell size={14}/>转为持续留意</button>}
       {embeddedFeed&&<button type="button" className={`insights-triage-btn${item.starred?" is-active":""}`} disabled={data.busy} aria-pressed={!!item.starred} onClick={()=>void act("insightStar",{starred:!item.starred})}><Star size={14} fill={item.starred?"currentColor":"none"}/>{item.starred?"已星标":"星标"}</button>}
       {embeddedFeed&&lastStatus&&<button type="button" className="insights-triage-btn" disabled={data.busy} onClick={()=>void act("insightUndoStatus",{eventId:lastStatus.id})}>撤销上次处理</button>}
      </div>}
      <div className="insights-reading-next">
       {onAskFinding&&item.validity==="available"&&!item.checking&&<button type="button" className="insights-primary" onClick={e=>onAskFinding(e.currentTarget)}><Sparkles size={14}/>继续追问</button>}
       <button type="button" disabled={data.busy} onClick={onReview}><RefreshCw size={14}/>继续核对</button>
      </div>
      {item.snapshot&&!item.checking&&<div className="insights-suggested-replies" aria-label="快捷回复建议">
       {insightSuggestedReplies(item,{hasLinkedTask}).map(reply=><button type="button" key={reply} className="insights-suggest-pill" disabled={data.busy} onClick={()=>{
        if(item.validity==="review")setFeedback(reply);
        if(onPrefillReply){onPrefillReply(item,reply);return;}
        setFeedback(reply);
       }}>{reply}</button>)}
      </div>}
     </section>}
     {desktop&&current&&<InsightTaskLinkSection insight={item} insightTitle={title} libraries={libraries} onOpenTask={onOpenTask} disabled={!current||data.busy} externalOpenDraft={taskDrawerRequest}/>}
     {(() => {
      const triggerKind = item.observation && (item.observation.observedAt !== null || item.observation.changes.length > 0)
       ? "资料变化（自动观察）"
       : item.snapshot.reviewOutcome
        ? "我安排的复查"
        : "我发起的提问";
      const citedPages = new Set(sourceCitations.map(c => c.excerpt.sourcePath || c.excerpt.title).filter(Boolean)).size;
      const reusedPages = new Set((item.snapshot.contextDependencies ?? []).map(c => c.excerpt.sourcePath || c.excerpt.title).filter(Boolean)).size;
      return <section className="insights-reading-section insights-why-reminded" aria-label="为什么提醒我">
       <h3>为什么提醒我</h3>
       <p>
        触发来源：<strong>{triggerKind}</strong>
        {citedPages > 0 ? ` · 本轮核对原文 ${citedPages} 页（${sourceCitations.length} 处引文）` : ""}
        {reusedPages > 0 ? ` · 复用已核对资料 ${reusedPages} 页` : ""}
       </p>
       {observationChanges.length > 0 && <small className="insights-muted">本轮触发变化：{observationChanges.join("、")}</small>}
      </section>;
     })()}
     <details className="insights-reading-secondary">
      <summary><span>记录详情与版本</span><small>{versionBadge} · {time(generatedAt)}</small><ChevronDown size={14} aria-hidden="true"/></summary>
      <div className="insights-reading-secondary-body">
       {desktop&&revisions}
       <dl className="insights-trigger-grid">
        <div><dt>发现生成时间</dt><dd><time dateTime={new Date(generatedAt).toISOString()}>{time(generatedAt)}</time>{Math.abs(item.updatedAt-generatedAt)>=60_000&&<span className="insights-muted"> · 最近更新 {time(item.updatedAt)}</span>}</dd></div>
        <div><dt>本地观察时间</dt><dd>{observedAt!==null?<time dateTime={new Date(observedAt).toISOString()}>{time(observedAt)}</time>:"未记录"}</dd></div>
        {observationChanges.length>0&&<div className="insights-observation-changes"><dt>观察到的变化</dt><dd>{observationChanges.join("、")}</dd></div>}
       </dl>
       {firstQuote&&<small className="insights-source-path">来源路径：{firstQuote.excerpt.sourcePath} · 第 {firstQuote.excerpt.startChar+1}–{firstQuote.excerpt.endChar} 字符</small>}
       {desktop&&!!sourceCitations.length&&desktopInspectorTab!=="source"&&<details className="insights-reading-evidence"><summary><FileSearch size={15}/>全部原文依据 · {sourceCitations.length} 处</summary>{citations}</details>}
       {item.snapshot.reviewOutcome&&<details className="insights-review-outcome"><summary>{item.snapshot.reviewOutcome.kind==="maintain"?"本次核对：维持原判断":"本次核对：采用修订"}</summary><p className="insights-muted">对照修订 {item.snapshot.reviewOutcome.previousRevision}；原判断与本次新依据均在历史中保留。</p><ReactMarkdown skipHtml allowedElements={["p","strong","em","code","br","ul","ol","li","blockquote"]} unwrapDisallowed>{item.snapshot.reviewOutcome.comparison}</ReactMarkdown></details>}
       {sections.comparison&&!item.snapshot.reviewOutcome&&<section><h4>核对说明</h4><ReactMarkdown skipHtml allowedElements={["p","strong","em","code","br","ul","ol","li","blockquote"]} unwrapDisallowed>{sections.comparison}</ReactMarkdown></section>}
       <label className="insights-perspective-field"><span>发现视角</span><select aria-label="发现视角" value={item.perspective??""} disabled={data.busy} onChange={e=>void act("insightPerspective",{perspective:e.target.value})}><option value="">未指定</option><option value="knowledge">知识与工作</option><option value="life">生活与进展</option><option value="decision">决定与变化</option></select></label>
       <InsightMethods entries={item.snapshot.methodDependencies}/><InsightSharedMemory entries={item.snapshot.sharedMemoryDependencies}/>
       {item.snapshot.reviewDependency&&<section><h4>回顾依据 · {{fact:"资料陈述",selfReported:"用户自述",coOccurrence:"共同出现",inference:"模型推测"}[item.snapshot.reviewDependency.nature]}</h4><p className="insights-muted">性质保留于保存时；“出处已核对”表示出处可用。</p>{item.snapshot.reviewDependency.dependencies.filter(d=>d.kind==="userInput").map((d,i)=><blockquote key={i}>{d.quote}<small>贴入材料 · {inputNatureNames[d.nature??"unknown"]} · 版本 {d.version}</small></blockquote>)}</section>}
       {!!item.snapshot.contextDependencies.length&&<section><h4>共同背景</h4>{item.snapshot.contextDependencies.map((context,index)=><p key={index}>{context.excerpt.title}</p>)}</section>}
       {!!item.snapshot.userContextRefs.length&&<section><h4>已采用的用户补充</h4>{item.snapshot.userContextRefs.map(ref=><blockquote key={ref.feedbackId}>{ref.text}<small>用户自述 · 经明确确认采用</small></blockquote>)}</section>}
       <details className="insights-record-history"><summary>历史与用户记录</summary>{!desktop&&revisions}
        <ol className="insights-events">{item.events?.map(event=><li key={event.id}><span>{time(event.createdAt)}</span><p>{event.restricted?"该修订当前不可访问":event.body?.text??eventLabel(event)}</p>{current&&!event.restricted&&event.kind==="insightFeedback"&&event.body?.kind==="correction"&&item.reasons.some(r=>r.active&&r.reference?.feedbackId===event.id)&&<button type="button" disabled={data.busy} onClick={()=>void act("insightWithdrawFeedback",{feedbackId:event.id})}>撤回这条纠正</button>}</li>)}</ol>
       </details>
      </div>
     </details>
    </div>:<div className="insights-finding-text"><ReactMarkdown skipHtml allowedElements={["p","h2","h3","h4","strong","em","code","br","ul","ol","li","blockquote"]} unwrapDisallowed>{displayedText}</ReactMarkdown></div>}
    {!desktop&&<><h4>资料依据</h4><p className="insights-muted">保存时的精确引文；查看原文时会再次核对当前权限和版本。</p>
    {citations}</>}
    {current&&<details className="insights-reading-secondary insights-secondary-actions" open={hasDraftFeedback||undefined}>
     <summary><span>补充纠正与更多操作</span>{hasDraftFeedback&&<small className="insights-draft-pill">有未保存草稿</small>}<ChevronDown size={14} aria-hidden="true"/></summary>
     <div className="insights-reading-secondary-body">
      <div className="insights-detail-actions">
       <button type="button" onClick={()=>onOpenWork(item.workId)}><ArrowUpRight size={15}/>原事项</button>
       <button type="button" disabled={!current||data.busy} onClick={()=>void act("insightFollow",{followed:!item.followed})}>{desktop?<Bell size={15}/>:<Star size={15}/>}{item.followed?"不再关注":"重新关注"}</button>
       <button type="button" disabled={!current||data.busy} onClick={onUpdate}><RefreshCw size={15}/>选择新成果更新</button>
       <button type="button" disabled={!current||data.busy} onClick={()=>{setMemoryNotice("");setPromoteMemory(true);}}><Brain size={15}/>沉淀为长期记忆</button>
      </div>
      {!desktop&&<InsightTaskLinkSection insight={item} insightTitle={title} libraries={libraries} onOpenTask={onOpenTask} disabled={!current||data.busy}/>}
      <details className="insights-feedback" open={hasDraftFeedback||undefined}><summary>补充与纠正</summary><label>反馈类型<select aria-label="反馈类型" value={kind} onChange={e=>setKind(e.target.value)}><option value="correction">事实或关联需要纠正</option><option value="notNeeded">现在不需要</option></select></label><label>你的补充<textarea aria-label="你的补充" rows={3} maxLength={3000} value={feedback} onChange={e=>setFeedback(e.target.value)} placeholder="说明哪一点需要补充或纠正…"/></label>
       {kind==="correction"&&<details><summary>补充适用范围</summary>
        <label>适用条件<input maxLength={300} value={applicability} onChange={e=>setApplicability(e.target.value)}/></label>
        <label>例外提醒<input maxLength={300} value={exceptions} onChange={e=>setExceptions(e.target.value)}/></label>
       </details>}
       <div className="insights-detail-actions">
        <button type="button" disabled={data.busy||!feedback.trim()} onClick={()=>void submit()}><MessageSquare size={15}/>保存反馈</button>
        <button type="button" disabled={data.busy||extracting} onClick={()=>void extract()}>从历史纠正提炼规则候选</button>
       </div>
       {!!pending.length&&<div className="insights-review-action"><p>已保存 {pending.length} 条待处理纠正。选择本轮补充，在原事项中运行助手；生成后仍需选择新成果明确更新。</p>{pending.map(f=><label className="insights-feedback-choice" key={f.id}><input type="checkbox" checked={sendFeedbackIds.includes(f.id)} onChange={()=>setSendFeedbackIds(old=>old.includes(f.id)?old.filter(id=>id!==f.id):[...old,f.id])}/>{f.body?.text}</label>)}<button type="button" disabled={data.busy||!sendFeedbackIds.some(id=>pending.some(f=>f.id===id))} onClick={()=>void data.runReview(item,sendFeedbackIds.filter(id=>pending.some(f=>f.id===id)),onOpenWork).catch(e=>setError(String(e)))}><RefreshCw size={15}/>按补充继续核对</button></div>}
      </details>
      <ReplacementRelations data={data} item={item}/>
     </div>
    </details>}
    {memoryNotice&&<p className="insights-memory-notice" role="status">{memoryNotice}</p>}
    {promoteMemory&&<InsightPromoteMemoryDialog insightId={item.id} insightRevision={item.rowRevision} initialTitle={title||item.workTitle||"洞察沉淀"} initialBody={sections.body||text} sourceLabel={item.workTitle||title||item.id} onClose={()=>setPromoteMemory(false)} onSaved={message=>setMemoryNotice(message)} onCancelled={message=>setMemoryNotice(message)}/>}
    {!current&&<details className="insights-reading-secondary insights-record-history"><summary><span>历史与用户记录</span><ChevronDown size={14} aria-hidden="true"/></summary>
     <div className="insights-reading-secondary-body">{!desktop&&revisions}
      <ol className="insights-events">{item.events?.map(event=><li key={event.id}><span>{time(event.createdAt)}</span><p>{event.restricted?"该修订当前不可访问":event.body?.text??eventLabel(event)}</p></li>)}</ol>
     </div>
    </details>}
   </>}
  </>}{error&&<p className="insights-error" role="alert">{error}</p>}</div></div>
  {!embeddedFeed&&<footer>{item.snapshot&&current&&<><button type="button" disabled={data.busy} onClick={()=>void act("insightStatus",{state:"attention"})}>待关注</button><button type="button" disabled={data.busy} onClick={()=>void act("insightStatus",{state:"later",snoozeUntil:Date.now()+86_400_000})}><Clock3 size={15}/>稍后一天</button><button type="button" disabled={data.busy} onClick={onSnooze}>选择稍后时间</button><button type="button" disabled={data.busy} onClick={()=>void act("insightStatus",{state:"done"})}><CheckCircle2 size={15}/>已处理</button>{lastStatus&&<button type="button" disabled={data.busy} onClick={()=>void act("insightUndoStatus",{eventId:lastStatus.id})}>撤销上次处理</button>}</>}<button type="button" onClick={onClose}>返回列表</button></footer>}
 </>;
 if(embeddedFeed&&desktop)return <div className="insights-g-embedded-detail" aria-label="发现与依据">{body}</div>;
 if(!inline||!desktop)return <InsightDialog title="发现与依据" onClose={onClose} wide inline={inline}>{body}</InsightDialog>;
 return <section className="insights-inline-detail insights-v4-detail" aria-label="发现与依据">
  <header className="insights-reading-toolbar">
   <span className="insights-reading-work" title={item.snapshot?item.workTitle:undefined}>{item.snapshot?item.workTitle??"发现与依据":"发现与依据"}</span>
   {navigation}
   <button type="button" ref={closeRef} className="icon-button" aria-label="关闭详情" title="关闭详情" onClick={onClose}><X size={17}/></button>
  </header>
  {body}
 </section>;
}
function ReplacementRelations({data,item}:{data:Data;item:Insight}){
 const [chosen,setChosen]=useState(item.supersedes??[]),[confirmed,setConfirmed]=useState(false),[error,setError]=useState(""),[expanded,setExpanded]=useState(false);
 useEffect(()=>{setChosen(item.supersedes??[]);setConfirmed(false);setError("");},[item.rowRevision]);
 const eligible=data.items.filter(other=>other.id!==item.id&&other.workId===item.workId&&other.snapshot);
 const ids=[...new Set([...eligible.map(other=>other.id),...(item.supersedes??[])])];
 const unchanged=JSON.stringify([...chosen].sort())===JSON.stringify([...(item.supersedes??[])].sort());
 return <details className="insights-relations" onToggle={e=>setExpanded(e.currentTarget.open)}><summary>替换或合并旧发现 · {item.supersedes?.length??0} 条<ChevronDown size={14}/></summary>{expanded&&<><p className="insights-muted">拆分或合并后，先将新发现单独保存，再关联它替代的原发现。原发现、处理状态和任务均会保留。</p>
  {ids.map(id=>{const other=data.items.find(value=>value.id===id);return <label key={id}><input type="checkbox" aria-label={other?.snapshot?`替代：${findingPreview(other.snapshot.text).title}`:"移除当前无法读取的替代关系"} checked={chosen.includes(id)} disabled={data.busy||(!chosen.includes(id)&&chosen.length>=12)} onChange={()=>{setChosen(old=>old.includes(id)?old.filter(value=>value!==id):[...old,id]);setConfirmed(false);}}/><span>{other?.snapshot?findingPreview(other.snapshot.text).title:other?"关联发现当前不可访问":"尚未载入的已关联发现"}{other?.snapshot?` · ${stateNames[other.processingState]}`:""}</span></label>;})}
  {!ids.length&&<p className="insights-muted">当前已载入的发现中，没有属于同一事项的其他可访问发现。</p>}
  {data.more&&<button type="button" disabled={data.loading||data.busy} onClick={()=>void data.refresh(true)}>载入更多已保存发现</button>}
  <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>我已核对这些发现的对应关系；旧内容和处理状态仍保留</span></label>
  <button type="button" disabled={!confirmed||unchanged||data.busy||!!data.unresolved} onClick={()=>void data.change(item,"insightRelate",{supersedes:chosen}).then(()=>setConfirmed(false)).catch(e=>setError(String(e)))}>保存替代关系</button>{error&&<p className="insights-error" role="alert">{error}</p>}
 </>}</details>;
}

function FindingStatus({item}:{item:Insight}){
 return <span className="insights-processing" data-state={item.processingState}><i aria-hidden="true"/>{stateNames[item.processingState]}</span>;
}
function FindingValidity({item}:{item:Insight}){
 return <span className={`insights-validity insights-validity-${item.checking?"checking":item.validity}`}>{item.checking?"正在核对访问":validityNames[item.validity]}</span>;
}

function eventLabel(event:InsightEvent){const labels:Record<string,string>={content:"保存了内容修订",existingOrigin:"确认了已有出处",reconcile:"核对了来源和出现时间",restore:"恢复后等待来源校验",insightStatus:"更新了处理状态",insightContinue:"将所选反馈送入原事项",insightWithdrawFeedback:"撤回了纠正，保留历史与依赖影响",insightFollow:"更新了关注设置",insightStar:"更新了星标",insightPerspective:"更新了发现视角",insightRelate:"关联了替代关系",insightUndoStatus:"撤销了处理动作"};return labels[event.kind]??"保存了用户操作";}

// Presentation only: shorten the heading without changing the saved finding or its evidence.
function plainFindingText(text:string){
 return text.replace(/\*\*(.+?)\*\*/gu,"$1").replace(/\[\d+\](?!\()/gu,"").trim();
}
function findingPreview(text:string,plain=true){
 text=findingSections(text).body;
 const heading=text.match(/^\*\*(.+?[。！？])\*\*\s*/u);
 if(heading)return {title:heading[1],body:plain?plainFindingText(text.slice(heading[0].length)):text.slice(heading[0].length).trim()};
 const firstLine=text.split(/\n/)[0].trim();
 const sentence=firstLine.match(/^.{1,90}?[。！？](?:[”’」』])?/u)?.[0];
 const title=sentence??(firstLine.length<=90?firstLine:`${firstLine.slice(0,72)}…`);
 const rest=text.startsWith(title)?text.slice(title.length).trim():text;
 return plain?{title:plainFindingText(title),body:plainFindingText(rest)}:{title,body:rest};
}

export type InsightsWorkspaceProps = {
 galleryReturn?:GalleryReturnTarget; onGalleryReturned?:()=>void;
 initialLaunch?: { materials: AgentMaterial[]; launchKey: string };
 onLaunchHandled?: () => void;
 libraries?: LibrarySummary[];
 initialInsightId?: string;
 onInitialInsightHandled?: () => void;
 onOpenTask?: (target: { taskId: string; libraryId: string; insightId: string }) => void;
};

type InsightComposerDockProps={
 boundFinding:Insight|null;
 detailIsHistorical:boolean;
 composerDetached:boolean;
 detail:Insight|null;
 prefill:{text:string;key:number;focus?:boolean}|null;
 plusOpen:boolean;
 onTogglePlus:()=>void;
 onClosePlus:()=>void;
 onDetach:()=>void;
 onReturnCurrent:(id:string)=>void;
 onSubmitText:(payload:string,rawText:string,trigger:HTMLButtonElement)=>Promise<"sent"|"intent"|"blocked">;
 onOpenScope:()=>void;
 onOpenImport:()=>void;
 onOpenRecall:()=>void;
 onOpenStageReview:()=>void;
 resume?:(trigger?:HTMLElement)=>void;
 resumeTitle?:string;
 scopeLabel:string;
 busy:boolean;
 error:string;
 overlaySlot?:ReactNode;
};
const QUICK_COMPOSER_LENSES=["冲突与到期","反复出现的主题","旧决定复盘"] as const;
type ComposerIntent={findingId:string;rowRevision:number;contentRevision:number;finding:Insight;kind:"memory"|"task";rawText:string;fullPayload:string};
function detectComposerIntent(rawUserText:string):ComposerIntent["kind"]|null{
 const normalized=rawUserText.trim();
 if(!normalized)return null;
 // Never intercept genuine questions.
 if(/[?？]$/u.test(normalized)||/(?:为什么|为何|吗[？?]?$|是否|怎么|有没有|同步了吗|呢[？?]?$)/u.test(normalized))return null;
 if(/^(?:不对[，,]|以后按|记住|帮我记住|记一条规矩|把.{1,24}改(?:成|为)|我改(?:成|为))/u.test(normalized))return "memory";
 if(/^(?:提醒我|帮我(?:建|创建|加|关联).{0,16}(?:待办|滴答|任务)|(?:建|创建|加|转为|关联).{0,16}(?:待办|滴答|任务))/u.test(normalized))return "task";
 return null;
}

function InsightComposerDock({boundFinding,detailIsHistorical,composerDetached,detail,prefill,plusOpen,onTogglePlus,onClosePlus,onDetach,onReturnCurrent,onSubmitText,onOpenScope,onOpenImport,onOpenRecall,onOpenStageReview,resume,resumeTitle,scopeLabel,busy,error,overlaySlot}:InsightComposerDockProps){
 const [text,setText]=useState("");
 const [attachedNote,setAttachedNote]=useState<{title:string;findingId:string;revision:number}|null>(null);
 const [activeLens,setActiveLens]=useState<string|null>(null);
 const [lensPickerOpen,setLensPickerOpen]=useState(false);
 const inputRef=useRef<HTMLInputElement>(null);
 const composerRef=useRef<HTMLFormElement>(null);
 const boundRevision=boundFinding?(boundFinding.contentRevision??boundFinding.headRevision):null;
 const primarySourceTitle=boundFinding?.snapshot?.sourceCitations?.[0]?.excerpt.title?.trim()||null;
 // Invalidate any attached finding note whenever the bound finding, revision, or snapshot changes.
 useEffect(()=>{
  setAttachedNote(prev=>{
   if(!prev)return null;
   if(!boundFinding||!boundFinding.snapshot||prev.findingId!==boundFinding.id||prev.revision!==boundRevision)return null;
   return prev;
  });
 },[boundFinding?.id,boundRevision,boundFinding?.snapshot]);
 useEffect(()=>{
  if(!plusOpen){setLensPickerOpen(false);return;}
  const onPointerDown=(event:PointerEvent)=>{
   if(composerRef.current&&event.target instanceof Node&&!composerRef.current.contains(event.target)){
    onClosePlus();
   }
  };
  document.addEventListener("pointerdown",onPointerDown);
  return()=>document.removeEventListener("pointerdown",onPointerDown);
 },[plusOpen,onClosePlus]);
 useEffect(()=>{
  if(!prefill)return;
  setText(prefill.text);
  if(prefill.focus!==false)requestAnimationFrame(()=>inputRef.current?.focus({preventScroll:true}));
 },[prefill]);
 const handleSubmit=async(trigger:HTMLButtonElement)=>{
  const trimmed=text.trim();
  if(!trimmed||busy)return;
  onClosePlus();
  const prefixes:string[]=[];
  if(activeLens)prefixes.push(`[观察视角：${activeLens}]`);
  if(attachedNote&&boundFinding&&attachedNote.findingId===boundFinding.id&&attachedNote.revision===boundRevision){
   prefixes.push(`[参考笔记：${attachedNote.title}]`);
  }
  const payload=prefixes.length?`${prefixes.join(" ")} ${trimmed}`:trimmed;
  const outcome=await onSubmitText(payload,trimmed,trigger);
  if(outcome==="sent"){
   setText("");
   setAttachedNote(null);
   setActiveLens(null);
  }
 };
 return <div className="insights-g-composer-dock" aria-label="洞察内置助手输入框">
  {overlaySlot}
  <form ref={composerRef} className="insights-g-composer" onSubmit={e=>{e.preventDefault();const btn=e.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]')!;void handleSubmit(btn);}}>
   {(boundFinding||attachedNote||activeLens)&&<div className="insights-g-composer-ctx">
    <div className="insights-g-ctx-chips">
     {boundFinding&&<span className="insights-g-ctx-chip" title={findingPreview(boundFinding.snapshot!.text).title}>回复 · {findingPreview(boundFinding.snapshot!.text).title}</span>}
     {attachedNote&&<span className="insights-g-ctx-chip is-meta">@ {attachedNote.title}<button type="button" aria-label="移除挂载笔记" onClick={()=>setAttachedNote(null)}>×</button></span>}
     {activeLens&&<span className="insights-g-ctx-chip is-meta">/ {activeLens}<button type="button" aria-label="移除观察视角" onClick={()=>setActiveLens(null)}>×</button></span>}
    </div>
    {boundFinding&&<button type="button" className="insights-link-btn" onClick={()=>{setAttachedNote(null);onDetach();inputRef.current?.focus({preventScroll:true});}}>改为新问题</button>}
   </div>}
   {!boundFinding&&detailIsHistorical&&!composerDetached&&detail&&<div className="insights-g-composer-ctx">
    <span className="insights-g-ctx-chip">正在查看历史版本 v{detail.contentRevision}（不绑定追问）</span>
    <button type="button" className="insights-link-btn" onClick={()=>onReturnCurrent(detail.id)}>切回当前版本</button>
   </div>}
   {plusOpen&&<div className="insights-g-plus-menu" role="menu" aria-label="更多助手入口">
    {primarySourceTitle&&boundFinding&&boundRevision!==null&&<button type="button" role="menuitem" onClick={()=>{setAttachedNote({title:primarySourceTitle,findingId:boundFinding.id,revision:boundRevision});onClosePlus();inputRef.current?.focus({preventScroll:true});}}><FileText size={14}/><span>@ 挂载来源笔记 · {primarySourceTitle}</span></button>}
    <button type="button" role="menuitem" onClick={()=>setLensPickerOpen(v=>!v)}><Sparkles size={14}/><span>/ 切换观察角度</span></button>
    {lensPickerOpen&&<div className="insights-g-lens-row" role="group" aria-label="选择观察角度">
     {QUICK_COMPOSER_LENSES.map(lens=><button key={lens} type="button" className={activeLens===lens?"is-active":""} onClick={()=>{setActiveLens(lens);onClosePlus();inputRef.current?.focus({preventScroll:true});}}>{lens}</button>)}
    </div>}
    <button type="button" role="menuitem" onClick={()=>{onClosePlus();onOpenScope();}}><SlidersHorizontal size={14}/><span>调整范围与自动观察</span></button>
    <button type="button" role="menuitem" onClick={()=>{onClosePlus();onOpenImport();}}><Plus size={14}/><span>从助手已有分析导入</span></button>
    <button type="button" role="menuitem" onClick={()=>{onClosePlus();onOpenRecall();}}><BookOpen size={14}/><span>寻找旧知识</span></button>
    <button type="button" role="menuitem" onClick={()=>{onClosePlus();onOpenStageReview();}}><CalendarDays size={14}/><span>阶段回顾</span></button>
    {resume&&<button type="button" role="menuitem" onClick={e=>{onClosePlus();resume(e.currentTarget);}}><History size={14}/><span>继续上次对话 · {resumeTitle||"洞察对话"}</span></button>}
   </div>}
   <div className="insights-g-composer-row">
    <button type="button" className={`insights-g-plus-btn${plusOpen?" is-active":""}`} aria-label="更多输入操作" aria-expanded={plusOpen} title="调整范围、导入、寻找旧知识或阶段回顾" onClick={onTogglePlus}><Plus size={15}/></button>
    <input ref={inputRef} className="insights-g-composer-input" aria-label="在发现页向 Axis 助手提问" value={text} onChange={e=>setText(e.target.value)} placeholder={boundFinding?(boundFinding.validity==="review"?"输入补充或核对问题，发送后进入核对…":"接着这条发现问助手，或编辑快捷建议后发送…"):"问一个新问题，或点选上方任意一条发现直接回复…"}/>
    <span className="insights-g-composer-meta">{scopeLabel}</span>
    <button type="submit" className="insights-primary insights-g-send-btn" disabled={busy||!text.trim()}>{busy?"发送中…":"发送"}</button>
   </div>
   {error&&<p className="insights-error insights-g-composer-error" role="alert">{error}</p>}
  </form>
 </div>;
}

type FindingListCardProps={
 item:Insight;
 split:boolean;
 desktop:boolean;
 layout:"cards"|"split"|"table";
 isCurrent:boolean;
 isChecked:boolean;
 canChoose:boolean;
 data:Data;
 onToggleRow:(id:string)=>void;
 onOpen:(item:Insight,fromPointer?:boolean)=>void;
 onReview:(item:Insight)=>void;
 onSnooze:(item:Insight)=>void;
 onTrack?:(item:Insight)=>void;
};
const FindingListCard=memo(function FindingListCard({item,split,desktop,layout,isCurrent,isChecked,canChoose,data,onToggleRow,onOpen,onReview,onSnooze,onTrack}:FindingListCardProps){
 const preview=useMemo(()=>findingPreview(item.snapshot?.text??(item.checking?"正在核对这条发现的依据":"这条发现的来源当前不可访问")),[item.snapshot?.text,item.checking]);
 const category=item.snapshot&&item.workTitle?item.workTitle:item.perspective?perspectiveNames[item.perspective]:item.snapshot?.reviewDependency?reviewNatureNames[item.snapshot.reviewDependency.nature]:"已保存发现";
 const evidenceCount=item.snapshot?item.snapshot.sourceCitations.length+(item.snapshot.reviewDependency?.dependencies.filter(d=>d.kind==="userInput").length??0):0;
 const showValidityBadge=item.checking||item.validity!=="available";
 return <FindingCard checking={item.checking} className={`insights-card${isCurrent?" is-current":""}${isChecked?" is-checked":""}`}>
  {split&&<input className="insights-card-check" type="checkbox" aria-label="选择发现" disabled={!canChoose||!item.snapshot||item.checking} checked={isChecked&&!!item.snapshot} onChange={()=>onToggleRow(item.id)}/>}
  <div className="insights-card-main">
   <div className="insights-card-meta"><span className="insights-category" title={item.snapshot?item.workTitle:undefined}>{!split&&<Sparkles size={13}/>}{category}</span>
    {!split&&showValidityBadge&&<FindingValidity item={item}/>}
    <time dateTime={new Date(item.updatedAt).toISOString()} title={time(item.updatedAt)}>{shortDateFmt.format(item.updatedAt)}</time>
    <button type="button" className="insights-star" aria-label={item.starred?"取消星标":"星标发现"} aria-pressed={!!item.starred} disabled={data.busy||!item.snapshot} onClick={()=>void data.change(item,"insightStar",{starred:!item.starred}).catch(()=>undefined)}><Star size={15} fill={item.starred?"currentColor":"none"}/></button>
   </div>
   <button type="button" className="insights-card-open" data-insight-row-id={item.id} aria-current={isCurrent||undefined} aria-label={item.snapshot?preview.title:"查看来源不可用的发现"} onClick={e=>onOpen(item,e.detail>0)}>
    <h2>{preview.title}</h2>
    {split&&preview.body&&<span className="insights-card-summary">{preview.body}</span>}
   </button>
   {!split&&preview.body&&<p className="insights-card-summary">{preview.body}</p>}
   {!split&&<p className="insights-card-sources"><Layers3 size={14}/><span>{item.snapshot?item.workTitle??item.snapshot.sourceCitations.map(s=>s.excerpt.title).join(" · "):"正文已隐藏"}</span></p>}
   {!split&&(item.processingState!=="attention"||!item.followed)&&<p className="insights-card-state">{stateNames[item.processingState]}{!item.followed&&<> · <BellOff size={12}/>不再关注</>}</p>}
  </div>
  <footer>{split?<div className="insights-stream-properties"><FindingStatus item={item}/>{showValidityBadge&&<FindingValidity item={item}/>}{item.headRevision>1&&<span>v{item.headRevision}</span>}</div>:<span><Layers3 size={14}/>{item.snapshot?`${evidenceCount} 处依据`:"正文已隐藏"}{item.headRevision>1?` · 修订 ${item.headRevision}`:""}</span>}
   <FindingQuickActions key={layout} item={item} data={data} onReview={onReview} onSnooze={onSnooze} onTrack={desktop?onTrack:undefined}/>
   {!split&&<button type="button" onClick={()=>onOpen(item)}>{item.validity==="review"?"核对这条发现":"查看发现"}<ArrowUpRight size={14}/></button>}
  </footer>
 </FindingCard>;
});

type SchemeGFeedRowProps={
 item:Insight;
 expanded:boolean;
 data:Data;
 onToggle:(item:Insight,fromPointer?:boolean)=>void;
 onQuickDone:(item:Insight)=>void;
 expandedContent?:ReactNode;
};
const SchemeGFeedRow=memo(function SchemeGFeedRow({item,expanded,data,onToggle,onQuickDone,expandedContent}:SchemeGFeedRowProps){
 const preview=useMemo(()=>findingPreview(item.snapshot?.text??(item.checking?"正在核对这条发现的依据":"这条发现的来源当前不可访问")),[item.snapshot?.text,item.checking]);
 if(!item.snapshot&&!item.checking&&!item.restorePending&&!expanded){
  return <div className="insights-g-quiet-row" data-insight-row-id={item.id}>
   <div className="insights-g-quiet-row-left">
    <Lock size={13} aria-hidden="true"/>
    <span>{item.unavailableReason??"有 1 条发现来自已撤回授权或不可访问的来源，内容已即时隐藏。"}</span>
   </div>
   <div className="insights-g-quiet-row-right">
    {item.canRevise&&<button type="button" className="insights-link-btn" onClick={e=>onToggle(item,e.detail>0)}>查看处理</button>}
    <span className="insights-g-tag">已撤权</span>
   </div>
  </div>;
 }
 const badgeTone=item.validity==="review"?"warn":item.processingState==="done"?"ok":item.followed&&item.processingState==="attention"?"accent":"muted";
 const badgeText=item.checking?"核对中"
  :item.restorePending?"待确认授权"
  :item.validity==="review"?"待复核"
  :item.processingState==="done"?"已处理"
  :item.processingState==="later"?"稍后"
  :item.headRevision>1?`v${item.headRevision}`
  :shortDateFmt.format(item.updatedAt);
 return <article className={`insights-g-item${expanded?" is-expanded":""}`} data-insight-row-id={item.id}>
  <div className="insights-g-item-head">
   <button type="button" className="insights-g-item-trigger" data-insight-row-id={item.id} aria-expanded={expanded} onClick={e=>onToggle(item,e.detail>0)}>
    <h3 className="insights-g-item-title">{item.starred&&<span className="insights-g-star-mark" aria-hidden="true">★</span>}{preview.title}</h3>
    {!expanded&&preview.body&&<p className="insights-g-item-summary">{preview.body}</p>}
   </button>
   <div className="insights-g-item-right">
    {!expanded&&item.snapshot&&!item.checking&&<span className="insights-g-hover-tools">
     <button type="button" className={`insights-g-mini-act${item.starred?" is-starred":""}`} aria-label={item.starred?"取消星标":"星标发现"} aria-pressed={!!item.starred} disabled={data.busy} onClick={()=>void data.change(item,"insightStar",{starred:!item.starred}).catch(()=>undefined)}>{item.starred?"★":"☆"}</button>
     {item.processingState!=="done"&&<button type="button" className="insights-g-mini-act" disabled={data.busy} onClick={()=>onQuickDone(item)}>知道了</button>}
    </span>}
    <span className={`insights-g-tag insights-g-tag-${badgeTone}`}>
     {badgeTone==="warn"&&<span className="insights-g-dot insights-g-dot-warn" aria-hidden="true"/>}
     {badgeText}
    </span>
    {expanded&&<button type="button" className="insights-g-mini-act" onClick={e=>onToggle(item,e.detail>0)}>收起</button>}
   </div>
  </div>
  {expanded&&expandedContent&&<div className="insights-g-item-body">{expandedContent}</div>}
 </article>;
});

export function InsightsWorkspace(props: InsightsWorkspaceProps = {}){
 const { libraries, initialInsightId, onInitialInsightHandled, onOpenTask, initialLaunch, onLaunchHandled } = props;
 const desktop=document.documentElement.dataset.runtimePlatform!=="android";
 const [section,setSection]=useState<"home"|"ask"|"discoveries"|"stageReview"|"cases"|"topic"|"draft"|"decision"|"history">(
  initialLaunch ? "ask" : "discoveries"
 );
 const [feedTab,setFeedTab]=useState<"now"|"watch"|"all">("now");
 const [allSubFilter,setAllSubFilter]=useState<"all"|"review"|"starred"|"revised"|"later"|"done">("all");
 const [session,setSession]=useState<QuestionSession>(()=>({key:0,intent:initialLaunch??{}}));
 const [topicDraft,setTopicDraft]=useState<(TopicSource & {key:string})|null>(null);
 const [scopeFinding,setScopeFinding]=useState<Insight|null>(null);
 const findingTrigger=useRef<HTMLButtonElement|null>(null);
 const galleryScope=useInsightSelection();
 const [scopeSettings,setScopeSettings]=useState(false);
 const [serifReading,setSerifReading]=useState(false);
 const [inspectorOpen,setInspectorOpen]=useState(false);
 const [inspectorTab,setInspectorTab]=useState<"scope"|"source"|"notes"|"drafts"|"log">("scope");
 const [sidebarSource,setSidebarSource]=useState<InsightSource|null>(null);
 const [sidebarSourceIndex,setSidebarSourceIndex]=useState<number|null>(null);
 const [sidebarDirectCitation,setSidebarDirectCitation]=useState(false);
 const [sidebarError,setSidebarError]=useState("");
 const sidebarCitationTrigger=useRef<HTMLElement|null>(null);
 const sidebarCitationTicket=useRef(0);
 const [composerPrefill,setComposerPrefill]=useState<{text:string;key:number;focus?:boolean}|null>(null);
 const [composerDetached,setComposerDetached]=useState(false);
 const [composerPlusOpen,setComposerPlusOpen]=useState(false);
 const [inlineIntent,setInlineIntent]=useState<ComposerIntent|null>(null);
 const [inlinePromoteMemory,setInlinePromoteMemory]=useState<{finding:Insight;text:string}|null>(null);
 const [taskDrawerRequest,setTaskDrawerRequest]=useState<{key:number;title?:string}|null>(null);
 const [shortcutsOpen,setShortcutsOpen]=useState(false);
 const [triageToast,setTriageToast]=useState<{id:number;message:string;undoing?:boolean;error?:string;undo?:()=>Promise<void>}|null>(null);
 const openedByPointerRef=useRef(false);
 const latestDetailIdRef=useRef<string|undefined>(undefined);
 const sidebarReturnFocusRef=useRef<HTMLElement|null>(null);
 const sidebarCloseBtnRef=useRef<HTMLButtonElement>(null);
 const pendingFindingQuestion=useRef<{text:string;submit:boolean}|null>(null);
 const [hasQuestionSession,setHasQuestionSession]=useState(false),[questionBusy,setQuestionBusy]=useState(false);
 const handledLaunch=useRef(initialLaunch?.launchKey);
 const data=useInsights(),openAgent=useContext(AgentPanelContext),yieldFloatingAgent=useContext(AgentFloatingYieldContext),chrome=useContext(WorkspaceHeaderContext);
 const galleryAssistant=useInsightGalleryAssistant();
 useEffect(()=>{
  if(!props.galleryReturn)return;
  setSection(desktop?"discoveries":"home");
  if(desktop)props.onGalleryReturned?.();
 },[props.galleryReturn,desktop,props.onGalleryReturned]);
 const [filter,setFilter]=useState<Insight["processingState"]|"all">(desktop?"all":"attention"),[query,setQuery]=useState(""),[days,setDays]=useState(0),[picker,setPicker]=useState<{target?:Insight}|null>(null);
 const [discovery,setDiscovery]=useState<{target?:Insight}|null>(null);
 const [recall,setRecall]=useState(false),[decisions,setDecisions]=useState(false),[snooze,setSnooze]=useState<Insight|null>(null),[snoozeDate,setSnoozeDate]=useState("");
 const localDate=(hours:number)=>{const d=new Date(Date.now()+hours*3600000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
 const openSnooze=(item:Insight)=>{setSnooze(item);setSnoozeDate(localDate(24));};
 const [workFilter,setWorkFilter]=useState(""),[focus,setFocus]=useState(false);
 const detailDrafts=useRef<Record<string,string>>({});
 const navigationClose=useRef<HTMLButtonElement>(null),navigationTrigger=useRef<HTMLButtonElement>(null);
 const [scope,setScope]=useState<"all"|"review"|"starred"|"knowledge"|"life"|"decision">("all"),[perspectiveFilter,setPerspectiveFilter]=useState<""|"knowledge"|"life"|"decision">(""),[validity,setValidity]=useState("all"),[layout,setLayout]=useState<"cards"|"split"|"table">(desktop?"split":"cards"),[navigation,setNavigation]=useState<"auto"|"open"|"closed">("auto");
 const [sortOldest,setSortOldest]=useState(false),[listWidth,setListWidth]=useState(loadInsightsListWidth);
 const [checkedIds,setCheckedIds]=useState<string[]>([]),[batchBusy,setBatchBusy]=useState(false),[batchResult,setBatchResult]=useState("");
 const splitDrag=useRef<{pointerId:number;x:number;width:number;dragged:boolean}|null>(null), listPane=useRef<HTMLDivElement>(null),navPane=useRef<HTMLElement>(null);
 const [direct,setDirect]=useState(false);
 const homeOrigin=useRef("all-findings");
 const [homeReturn,setHomeReturn]=useState<GalleryReturnTarget>();
 const visitedSections=useRef(new Set<typeof section>(["discoveries"]));
 if(desktop)visitedSections.current.add(section);
 const searchInput=useRef<HTMLInputElement>(null),tableClose=useRef<HTMLButtonElement>(null),tableRowTrigger=useRef<HTMLButtonElement|null>(null);
 const returnRowRef=useRef<{id:string;index:number}|null>(null),savedListScroll=useRef<number[]|null>(null);
 const scrollTargets=()=>Array.from(listPane.current?.querySelectorAll<HTMLElement>(".insights-content, .insights-grid, .insights-table-scroll")??[]);
 const captureListScroll=()=>{savedListScroll.current=scrollTargets().map(node=>node.scrollTop);};
 const restoreListScroll=(snapshot:number[]|null)=>{
  if(!snapshot)return;
  scrollTargets().forEach((node,index)=>{const prev=snapshot[index]??0;if(prev>0&&node.scrollTop===0)node.scrollTop=prev;});
 };
 const [obsStatus,setObsStatus]=useState(()=>observationStatus(galleryScope?selectedSearchScope(galleryScope):undefined,galleryScope?.readingSources??[]));
 useEffect(()=>{
  const update=()=>setObsStatus(observationStatus(galleryScope?selectedSearchScope(galleryScope):undefined,galleryScope?.readingSources??[]));
  update();
  window.addEventListener(progressChanged,update);
  window.addEventListener(scopeChanged,update);
  return()=>{window.removeEventListener(progressChanged,update);window.removeEventListener(scopeChanged,update);};
 },[galleryScope]);
 const galleryObservationBadges=useMemo(()=>{
  if(!obsStatus.enabled)return " · 自动观察已关闭";
  const parts:string[]=[];
  if(obsStatus.retrying)parts.push("1 批待重试");
  if(obsStatus.pendingChanges>0||(obsStatus.remainingChanges??0)>0||obsStatus.hasMoreUnknownCount){
   const exact=!obsStatus.hasMoreUnknownCount?obsStatus.pendingChanges+(obsStatus.remainingChanges??0):0;
   parts.push(exact>0?`${exact} 条积压`:"有积压");
  }
  if(obsStatus.isolatedCount>0)parts.push(`${obsStatus.isolatedCount} 批已隔离`);
  if(obsStatus.notice&&obsStatus.noticeWork)parts.push("1 条待核对");
  return parts.length?` · ${parts.join(" · ")}`:"";
 },[obsStatus]);

 useEffect(()=>{if(desktop)return;if(navigation==="open")navigationClose.current?.focus();else if(navigation==="closed"&&navPane.current?.contains(document.activeElement))navigationTrigger.current?.focus();},[desktop,navigation]);
 useEffect(()=>{
  if(!desktop||!focus)return;
  const onWindowKeyDown=(event:KeyboardEvent)=>{
   if(event.key!=="Escape"||event.defaultPrevented)return;
   const target=event.target instanceof Element?event.target:null;
   if(target?.closest("dialog, input, textarea, select, [contenteditable]"))return;
   event.preventDefault();
   toggleFocusMode(false);
  };
  window.addEventListener("keydown",onWindowKeyDown);
  return()=>window.removeEventListener("keydown",onWindowKeyDown);
 },[desktop,focus]);
 const openWork=(id:string,question?:string)=>{data.closeDetail();setPicker(null);setRecall(false);setDecisions(false);setDiscovery(null);openAgent?.({workId:id,...(question?{question:{id:crypto.randomUUID(),text:question}}:{})});};
 const visible=useMemo(()=>{
  const q=query.trim().toLowerCase();
  const nowTs=Date.now();
  const rows=data.items.filter(item=>{
   if(desktop){
    if(feedTab==="now"){
     if(item.processingState==="done")return false;
     if(item.processingState==="later"&&item.snoozeUntil&&item.snoozeUntil>nowTs)return false;
    }else if(feedTab==="watch"){
     if(!item.followed||item.validity==="unavailable")return false;
    }else if(feedTab==="all"){
     if(allSubFilter==="review"&&item.validity!=="review")return false;
     if(allSubFilter==="starred"&&(!item.starred||item.validity==="unavailable"))return false;
     if(allSubFilter==="revised"&&item.headRevision<=1)return false;
     if(allSubFilter==="later"&&item.processingState!=="later")return false;
     if(allSubFilter==="done"&&item.processingState!=="done")return false;
    }
   }else{
    if(filter!=="all"&&item.processingState!==filter)return false;
    if(scope==="review"&&item.validity!=="review")return false;
    if(scope==="starred"&&!item.starred)return false;
    if(["knowledge","life","decision"].includes(scope)&&item.perspective!==scope)return false;
   }
   if(perspectiveFilter&&item.perspective!==perspectiveFilter)return false;
   if(workFilter&&item.workId!==workFilter)return false;
   if(validity!=="all"&&item.validity!==validity)return false;
   if(days&&item.createdAt<nowTs-days*86_400_000)return false;
   if(q){
    if(!item.snapshot)return false;
    const hitText=item.snapshot.text.toLowerCase().includes(q);
    const hitCite=item.snapshot.sourceCitations.some(s=>`${s.excerpt.title} ${s.quote??""} ${s.excerpt.content??""}`.toLowerCase().includes(q));
    const hitWork=`${item.workTitle??""} ${item.workId}`.toLowerCase().includes(q);
    if(!hitText&&!hitCite&&!hitWork)return false;
   }
   return true;
  });
  return desktop?rows.sort((first,second)=>sortOldest?first.updatedAt-second.updatedAt:second.updatedAt-first.updatedAt):rows;
 },[data.items,desktop,feedTab,allSubFilter,filter,query,days,scope,perspectiveFilter,validity,workFilter,sortOldest]);
 const desktopNowCount=useMemo(()=>{
  const nowTs=Date.now();
  return data.items.filter(item=>item.validity!=="unavailable"&&item.processingState!=="done"&&!(item.processingState==="later"&&item.snoozeUntil&&item.snoozeUntil>nowTs)).length;
 },[data.items]);
 const desktopTodayLabel=useMemo(()=>{
  const now=new Date();
  return `${now.getMonth()+1}月${now.getDate()}日`;
 },[]);
 const recentFindings=useMemo(()=>data.items
  .filter(item=>item.snapshot&&!item.checking&&item.validity!=="unavailable")
  .sort((a,b)=>b.updatedAt-a.updatedAt)
  .map(topicFromFinding),[data.items]);
 const itemCounts=useMemo(()=>{
  let attention=0,later=0,done=0,review=0,starred=0,knowledge=0,life=0,decision=0;
  for(const item of data.items){
   if(item.processingState==="attention")attention++;
   else if(item.processingState==="later")later++;
   else if(item.processingState==="done")done++;
   if(item.validity==="review")review++;
   if(item.starred)starred++;
   if(item.perspective==="knowledge")knowledge++;
   else if(item.perspective==="life")life++;
   else if(item.perspective==="decision")decision++;
  }
  return {attention,later,done,review,starred,knowledge,life,decision};
 },[data.items]);
 const attentionCount=itemCounts.attention;
 const reviewCount=itemCounts.review;
 const starredCount=itemCounts.starred;
 const filtered=days!==0||validity!=="all"||!!workFilter;
 const hasActiveFilter=filtered||(desktop?(feedTab==="all"&&allSubFilter!=="all"):(filter!=="all"||scope!=="all"))||!!perspectiveFilter||!!query.trim();
 const reset=()=>{setFilter("all");setAllSubFilter("all");setFeedTab("all");setQuery("");setDays(0);setValidity("all");setScope("all");setPerspectiveFilter("");setWorkFilter("");};
 const openPlainScopeSettings=()=>{
  setScopeFinding(null);
  pendingFindingQuestion.current=null;
  findingTrigger.current=null;
  setScopeSettings(true);
 };
 const openFinding=(item:Insight,fromDirect=false,fromPointer=false)=>{
  openedByPointerRef.current=fromPointer;
  latestDetailIdRef.current=item.id;
  if(desktop)yieldFloatingAgent?.();
  if(!fromDirect&&!direct){
   const index=visible.findIndex(v=>v.id===item.id);
   returnRowRef.current={id:item.id,index:index>=0?index:0};
   captureListScroll();
  }
  void data.open(item.id).catch(()=>undefined);
 };
 const openFindingRef=useRef(openFinding);
 openFindingRef.current=openFinding;
 const handleListOpen=useCallback((target:Insight,fromPointer?:boolean)=>{
  openFindingRef.current(target,false,fromPointer);
 },[]);
 useEffect(()=>{
  latestDetailIdRef.current=data.detail?.id;
 },[data.detail?.id]);
 useEffect(()=>{
  if(!triageToast||triageToast.undoing)return;
  const timer=window.setTimeout(()=>setTriageToast(current=>current?.id===triageToast.id?null:current),5000);
  return()=>window.clearTimeout(timer);
 },[triageToast]);
 const toggleFocusMode=(next:boolean)=>{
  if(next){
   captureListScroll();
   setFocus(true);
   return;
  }
  const restoreScroll=savedListScroll.current;
  const activeId=data.detail?.id??returnRowRef.current?.id;
  setFocus(false);
  requestAnimationFrame(()=>{
   restoreListScroll(restoreScroll);
   if(activeId){
    const row=Array.from(listPane.current?.querySelectorAll<HTMLButtonElement>(".insights-table-open, .insights-card-open")??[]).find(el=>el.dataset.insightRowId===activeId);
    row?.scrollIntoView?.({block:"nearest",inline:"nearest"});
   }
  });
 };
 const galleryFindings=useMemo(()=>data.items
  .filter(item=>item.validity==="available"&&!item.checking&&item.snapshot?.text.trim()&&item.processingState!=="done"&&!(item.processingState==="later"&&item.snoozeUntil&&item.snoozeUntil>Date.now()))
  .sort((a,b)=>b.updatedAt-a.updatedAt)
  .slice(0,5)
  .map(item=>{
   const {title,body}=findingPreview(item.snapshot!.text);
   return {id:item.id,title,summary:body};
  }),[data.items]);
 const findingsChecking=data.checking||data.items.some(item=>item.checking);
 const unavailableFindingsCount=data.items.filter(item=>item.validity==="unavailable"&&!item.checking).length;
 const galleryFindingsState:InsightGalleryFindingsState=data.error?"error"
  :galleryFindings.length>0?"ready"
  :(!data.initialized||data.loading||findingsChecking)?"unknown"
  :unavailableFindingsCount>0?"revoked"
  :"empty";
 const askAboutFinding=(id:string,trigger:HTMLButtonElement,question?:string,submit=false)=>{
  if(data.detail?.id===id&&(data.detail.contentRevision??data.detail.headRevision)!==data.detail.headRevision)return Promise.resolve(false);
  const item=data.items.find(row=>row.id===id) ?? (data.detail?.id===id ? data.detail : undefined);
  if(item?.snapshot&&!item.checking&&item.validity==="available"){
   setScopeFinding(item);
   findingTrigger.current=trigger;
   const needsReading=item.snapshot.sourceCitations.some(source=>{
     const locator=source.excerpt.locator;
     return locator && typeof locator==="object" && "kind" in locator && locator.kind==="reading" &&
       "itemKey" in locator && !galleryScope?.readings.some(reading=>reading.id===locator.itemKey);
   });
   if(needsReading){
    pendingFindingQuestion.current={text:question??"",submit};
    setScopeSettings(true);
    return Promise.resolve(false);
   }
   pendingFindingQuestion.current=null;
   return submit
    ? galleryAssistant.sendForFinding(question??"",item,trigger)
    : galleryAssistant.ask(question??"",item,trigger);
  }
  return Promise.resolve(false);
 };
 useEffect(()=>{
  setComposerDetached(false);
  setInlineIntent(null);
  setTaskDrawerRequest(null);
 },[data.detail?.id]);
 useEffect(()=>{
  setInlineIntent(prev=>{
   if(!prev)return null;
   const currentRev=data.detail?(data.detail.contentRevision??data.detail.headRevision):null;
   if(!data.detail||data.detail.id!==prev.findingId||data.detail.rowRevision!==prev.rowRevision||currentRev!==prev.contentRevision)return null;
   return prev;
  });
 },[data.detail?.id,data.detail?.rowRevision,data.detail?.contentRevision,data.detail?.headRevision]);
 useEffect(()=>{
  ++sidebarCitationTicket.current;
  setSidebarSource(null);
  setSidebarSourceIndex(null);
  setSidebarDirectCitation(false);
  setSidebarError("");
 },[data.detail?.id,data.detail?.checking,data.detail?.contentRevision,data.detail?.snapshot]);
 const restoreSidebarFocus=()=>{
  const target=sidebarCitationTrigger.current;
  sidebarCitationTrigger.current=null;
  requestAnimationFrame(()=>{if(target?.isConnected)target.focus({preventScroll:true});});
 };
 const closeDesktopInspector=(restoreFocus=false)=>{
  ++sidebarCitationTicket.current;
  setInspectorOpen(false);
  setSidebarSource(null);
  setSidebarSourceIndex(null);
  setSidebarDirectCitation(false);
  setSidebarError("");
  if(restoreFocus)restoreSidebarFocus();
 };
 const toggleDesktopInspector=(tab:"scope"|"source"|"notes"|"drafts"|"log",trigger?:HTMLElement|null)=>{
  if(inspectorOpen&&inspectorTab===tab&&!sidebarSource){
   closeDesktopInspector(true);
   return;
  }
  if(trigger)sidebarCitationTrigger.current=trigger;
  if(desktop)yieldFloatingAgent?.();
  ++sidebarCitationTicket.current;
  setSidebarSource(null);
  setSidebarSourceIndex(null);
  setSidebarDirectCitation(false);
  setSidebarError("");
  setInspectorTab(tab);
  setInspectorOpen(true);
 };
 const openDesktopCitation=async(item:Insight,index:number,trigger?:HTMLElement|null)=>{
  const ticket=++sidebarCitationTicket.current;
  if(trigger)sidebarCitationTrigger.current=trigger;
  const openedDirectly=!inspectorOpen||inspectorTab!=="source";
  if(desktop)yieldFloatingAgent?.();
  setSidebarError("");
  try{
   const value=await data.source(item,index);
   if(ticket!==sidebarCitationTicket.current)return;
   setSidebarSource(value);
   setSidebarSourceIndex(index);
   setSidebarDirectCitation(openedDirectly);
   setInspectorTab("source");
   setInspectorOpen(true);
  }catch(reason){
   if(ticket===sidebarCitationTicket.current){
    setSidebarError(String(reason));
    setInspectorTab("source");
    setInspectorOpen(true);
   }
  }
 };
 const returnFromSidebarCitation=()=>{
  if(sidebarDirectCitation){
   closeDesktopInspector(true);
   return;
  }
  setSidebarSource(null);
  setSidebarSourceIndex(null);
  restoreSidebarFocus();
 };
 const detailIsHistorical=Boolean(data.detail&&(data.detail.contentRevision??data.detail.headRevision)!==data.detail.headRevision);
 const boundFinding=desktop&&!composerDetached&&!detailIsHistorical&&data.detail?.snapshot&&!data.detail.checking&&data.detail.validity!=="unavailable"?data.detail:null;
 const prefillReplyComposer=(item:Insight,reply:string)=>{
  setComposerDetached(false);
  setComposerPrefill(prev=>({text:reply,key:(prev?.key??0)+1,focus:true}));
  setComposerPlusOpen(false);
  if(item.validity==="review")detailDrafts.current[item.id]=reply;
 };
 const submitComposerText=async(payload:string,rawText:string,trigger:HTMLButtonElement,bypassIntent=false):Promise<"sent"|"intent"|"blocked">=>{
  if(!payload||galleryAssistant.busy)return "blocked";
  setComposerPlusOpen(false);
  if(boundFinding){
   if(!bypassIntent){
    const detected=detectComposerIntent(rawText);
    if(detected){
     setInlineIntent({
      findingId:boundFinding.id,
      rowRevision:boundFinding.rowRevision,
      contentRevision:boundFinding.contentRevision??boundFinding.headRevision,
      finding:boundFinding,
      kind:detected,
      rawText,
      fullPayload:payload,
     });
     return "intent";
    }
   }
   setInlineIntent(null);
   if(boundFinding.validity==="review"){
    ask(boundFinding,undefined,payload);
    return "sent";
   }
   const ok=await askAboutFinding(boundFinding.id,trigger,payload,true);
   return ok?"sent":"blocked";
  }
  setInlineIntent(null);
  const ok=await galleryAssistant.askNew(payload,trigger);
  return ok?"sent":"blocked";
 };
 const trackTopic=(source:TopicSource)=>{
  setTopicDraft({...source,key:crypto.randomUUID()});setSection("topic");setFocus(false);data.closeDetail();
 };
 const trackFinding=(item:Insight)=>{
  if(item.snapshot&&!item.checking&&item.validity!=="unavailable")trackTopic(topicFromFinding(item));
 };
 const ask=(target?:Insight, materials?:AgentMaterial[], question?:string)=>{
  setSection("ask");setFocus(false);
  setSession(last=>({key:last.key+1,target,intent:{materials,
   question:question?.trim()||(target?"这份资料会改变我上次的判断吗？":"")}}));
 };
 const reviewFinding=(item:Insight)=>desktop?ask(item):setDiscovery({target:item});
 useEffect(()=>{
  if(!initialLaunch)return;
  if(handledLaunch.current!==initialLaunch.launchKey){
   handledLaunch.current=initialLaunch.launchKey;
   setSection("ask");setFocus(false);
   setSession(last=>({key:last.key+1,intent:initialLaunch}));
  }
  onLaunchHandled?.();
 },[initialLaunch,onLaunchHandled]);
 useEffect(()=>{
  if(!initialInsightId)return;
  setDirect(false);
  setSection("discoveries");
  setFeedTab("all");
  setAllSubFilter("all");
  setScope("all");
  setPerspectiveFilter("");
  setFilter("all");
  setQuery("");
  setValidity("all");
  setDays(0);
  setWorkFilter("");

  void data.open(initialInsightId).catch(()=>undefined);
  onInitialInsightHandled?.();
 },[initialInsightId,data.open,onInitialInsightHandled]);
 const readerRows=direct?data.items.filter(item=>galleryFindings.some(recent=>recent.id===item.id)).sort((a,b)=>b.updatedAt-a.updatedAt):visible;
 const position=readerRows.findIndex(i=>i.id===data.detail?.id);
 const go=(delta:number)=>{const item=readerRows[position+delta];if(item)openFinding(item);};
 const quickTriageFinding=async(item:Insight,state:"done"|"later")=>{
  if(data.busy||!item.snapshot)return;
  const activeAtStart=item.id;
  const currentIdx=readerRows.findIndex(row=>row.id===item.id);
  // Only advance forward to an unfinished, readable finding (never jump backward or into already-done items).
  const nextRow=currentIdx>=0
   ?readerRows.slice(currentIdx+1).find(row=>row.id!==item.id&&row.processingState!=="done"&&row.snapshot&&!row.checking)
   :undefined;
  const labelTitle=findingPreview(item.snapshot.text).title.slice(0,18);
  try{
   const updated=await data.change(item,"insightStatus",{state,...(state==="later"?{snoozeUntil:Date.now()+86_400_000}:{})});
   const committedItem=updated&&typeof updated==="object"&&"item" in updated&&(updated as unknown as {item?:Insight}).item
    ?(updated as unknown as {item:Insight}).item
    :updated&&typeof updated==="object"&&"insight" in updated&&(updated as unknown as {insight?:Insight}).insight
     ?(updated as unknown as {insight:Insight}).insight
     :undefined;
   const statusEvent=committedItem?.events
    ?[...committedItem.events].reverse().find(ev=>ev.kind==="insightStatus")
    :undefined;
   const toastId=Date.now();
   setTriageToast({
    id:toastId,
    message:`${state==="done"?"已标为「知道了」":"已延后至明天"}${labelTitle?` · ${labelTitle}`:""}`,
    undo:committedItem&&statusEvent?async()=>{
     setTriageToast(curr=>curr?.id===toastId?{...curr,undoing:true,error:undefined}:curr);
     try{
      await data.change(committedItem,"insightUndoStatus",{eventId:statusEvent.id});
      setTriageToast(curr=>curr?.id===toastId?null:curr);
      void data.open(committedItem.id).catch(()=>undefined);
     }catch(err){
      setTriageToast(curr=>curr?.id===toastId?{...curr,undoing:false,error:String(err)}:curr);
     }
    }:undefined,
   });
   // Only auto-advance if the user has not manually switched to a different finding while the write was in flight.
   if(desktop&&nextRow&&latestDetailIdRef.current===activeAtStart){
    openFinding(nextRow,false,openedByPointerRef.current);
   }
  }catch{
   // Error state is handled inside useInsights.
  }
 };
 const navigate=(value:typeof section)=>{
  if(section===value)return;
  if(value==="home")setHomeReturn({key:homeOrigin.current});
  setDirect(false);
  setSection(value);setCheckedIds([]);setFocus(false);data.closeDetail();
 };
 const selectedRows=visible.filter(item=>item.snapshot&&!item.checking&&checkedIds.includes(item.id));
 const canChoose=!data.busy&&!data.unresolved&&!batchBusy;
 const toggleRow=(id:string)=>setCheckedIds(previous=>previous.includes(id)?previous.filter(value=>value!==id):[...previous,id]);
 const chooseScope=(value:typeof scope)=>{setSection("discoveries");setScope(value);setPerspectiveFilter(value==="knowledge"||value==="life"||value==="decision"?value:"");setFilter(value==="all"?"attention":"all");setCheckedIds([]);};
 const canBatch=selectedRows.length>0&&canChoose;
 const applyBatch=async(action:"done"|"later"|"unfollow")=>{
  if(!canBatch)return;
  setBatchBusy(true);setBatchResult("");
  const until=Date.now()+86_400_000;
  let completed=0;
  try{
   for(const item of selectedRows){
    if(action==="unfollow")await data.change(item,"insightFollow",{followed:false});
    else await data.change(item,"insightStatus",{state:action,...(action==="later"?{snoozeUntil:until}:{})});
    completed++;
    setCheckedIds(previous=>previous.filter(id=>id!==item.id));
   }
   setBatchResult(`已处理 ${completed} 条发现`);
  }catch{
   setBatchResult(`已确认 ${completed} / ${selectedRows.length} 条，批量操作已暂停。请先核对当前操作的提交结果。`);
  }finally{setBatchBusy(false);}
 };
 const focusListEntry=useRef(false);
 useLayoutEffect(()=>{
  if(section==="discoveries"&&!direct&&focusListEntry.current){
   focusListEntry.current=false;
   searchInput.current?.closest(".insights-topbar")?.querySelector<HTMLButtonElement>(".insights-home-link")?.focus();
  }
 },[section,direct]);
 const allFindings=()=>{
  if(section==="home")reset();
  focusListEntry.current=true;
  homeOrigin.current="all-findings"; setDirect(false); setFocus(false);
  if(section==="discoveries")data.closeDetail();else navigate("discoveries");
 };
 const closeFinding=()=>{
  if(direct){navigate("home");return;}
  const targetId=data.detail?.id??returnRowRef.current?.id;
  const fallbackIndex=returnRowRef.current?.index??0;
  const scrollToRestore=savedListScroll.current;
  setFocus(false);data.closeDetail();
  requestAnimationFrame(()=>{
   restoreListScroll(scrollToRestore);
   const rows=Array.from(listPane.current?.querySelectorAll<HTMLButtonElement>(".insights-table-open, .insights-card-open")??[]);
   const byId=targetId?rows.find(row=>row.dataset.insightRowId===targetId):undefined;
   const fallback=rows.length?rows[Math.max(0,Math.min(rows.length-1,fallbackIndex))]:undefined;
   const trigger=byId??(tableRowTrigger.current?.isConnected?tableRowTrigger.current:undefined)??fallback;
   trigger?.scrollIntoView?.({block:"nearest",inline:"nearest"});
   trigger?.focus({preventScroll:true});
  });
 };
 useEffect(()=>{if(desktop&&data.detail?.id&&!openedByPointerRef.current&&(direct||document.activeElement!==searchInput.current))tableClose.current?.focus({preventScroll:true});},[desktop,direct,layout,data.detail?.id]);
 const handleSearchChange=(value:string)=>{
  setQuery(value);
  setCheckedIds([]);
  if(desktop&&section!=="discoveries"&&value.trim()){
   setSection("discoveries");
   setFocus(false);
  }
 };
 const clearSearch=()=>{
  setQuery("");
  setCheckedIds([]);
  searchInput.current?.focus();
 };
 const statusTabs=<div className="insights-tabs" role="tablist" aria-label="发现处理状态">
  {(desktop?stateTabs:[...stateTabs.slice(1),stateTabs[0]]).map((state,index,states)=><button type="button" key={state} role="tab" aria-selected={filter===state} tabIndex={filter===state?0:-1}
   onClick={()=>{setFilter(state);setCheckedIds([]);}}
   onKeyDown={e=>{if(e.key!=="ArrowLeft"&&e.key!=="ArrowRight")return;e.preventDefault();const next=(index+(e.key==="ArrowRight"?1:-1)+states.length)%states.length;setFilter(states[next]);setCheckedIds([]);(e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();}}>
   {state==="all"?"全部":stateNames[state]}<span>{data.items.filter(i=>state==="all"||i.processingState===state).length}</span>
  </button>)}
 </div>;
 const primaryModes=[["discoveries","发现"],["ask","提问"],["topic","留意问题"],["stageReview","阶段回顾"]] as const;
 const secondarySectionNames:Record<string,string>={cases:"真实案例",draft:"工作草稿",history:"处理记录",decision:"决定与条件"};
 const modeSwitch=<div className="insights-mode-switch" role="tablist" aria-label="洞察工作区视图">
  {primaryModes.map(([mode,label],index)=><button type="button" key={mode} role="tab" className={section===mode?"active":""} aria-selected={section===mode}
   onClick={()=>navigate(mode)}
   onKeyDown={e=>{if(e.key!=="ArrowLeft"&&e.key!=="ArrowRight")return;e.preventDefault();const next=(index+(e.key==="ArrowRight"?1:-1)+primaryModes.length)%primaryModes.length;navigate(primaryModes[next][0]);(e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();}}>
   <span>{label}</span>
   {mode==="discoveries"&&<span className="insights-mode-count">{data.items.length}{data.more?"+":""}</span>}
  </button>)}
 </div>;
 const desktopOverflowMenu=<details className="insights-menu"><summary aria-label="洞察更多操作"><MoreHorizontal size={desktop?16:18}/></summary><div className="insights-menu-content">
  {desktop&&(section==="home"||section==="discoveries")&&primaryModes.slice(1).map(([mode,label])=><button key={mode} type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");navigate(mode);}}>{label}</button>)}
  {desktop&&<button type="button" onClick={e=>{
   const menu=e.currentTarget.closest("details");
   menu?.removeAttribute("open");menu?.querySelector("summary")?.focus({preventScroll:true});openPlainScopeSettings();
  }}>查找范围与自动观察…</button>}
  <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setPicker({});}}>从已有分析导入</button>
  {data.detail?.snapshot&&<button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");reviewFinding(data.detail!);}}>加入新记录并核对当前发现</button>}
  <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setRecall(true);}}><BookOpen size={15}/>寻找旧知识</button>
  <button type="button" aria-label="核对当前来源" disabled={data.loading||data.busy} onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");void data.refresh();}}><RefreshCw size={15}/>核对当前来源</button>
  {desktop&&<>
   <div className="insights-menu-sep" role="separator"/>
   <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");navigate("draft");}}><FileText size={15}/>工作草稿</button>
   <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");navigate("history");}}><History size={15}/>处理记录</button>
   <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");navigate("cases");}}><Globe2 size={15}/>真实案例</button>
   {chrome?.actions&&<div className="insights-shell-controls">{chrome.actions}</div>}
   <p className="insights-menu-storage-note">洞察保存在本机，资料按 Hub 当前同步内容核对。</p>
  </>}
 </div></details>;
 const mainActions=<div className="insights-header-actions">
  {(scope==="decision"||perspectiveFilter==="decision")&&<button type="button" onClick={()=>setDecisions(true)}>记录与回顾决定</button>}
   {(!desktop||(section==="ask"&&hasQuestionSession))&&<button type="button" className={section==="ask"?"insights-new-question":"insights-primary"} disabled={desktop&&questionBusy} onClick={()=>desktop?ask():setDiscovery({})}><Plus size={desktop?13.5:14}/>{desktop?"新提问":"开始发现"}</button>}
  {desktop&&<button type="button" className={`insights-v4-chip-btn${serifReading?" is-active":""}`} aria-pressed={serifReading} title="切换长文衬线阅读字体" onClick={()=>setSerifReading(v=>!v)}>Aa</button>}
  {desktop&&<button type="button" className="insights-v4-chip-btn" aria-label="键盘快捷键" title="键盘快捷键 (?)" onClick={()=>setShortcutsOpen(true)}>?</button>}
  {desktop&&<button type="button" className={`insights-v4-chip-btn${inspectorOpen?" is-active":""}`} aria-expanded={inspectorOpen} title="打开或收起右侧洞察边栏（范围 / 原文 / 备忘 / 草稿 / 记录）" onClick={e=>{if(inspectorOpen){closeDesktopInspector(false);if(sidebarReturnFocusRef.current?.isConnected){sidebarReturnFocusRef.current.focus({preventScroll:true});sidebarReturnFocusRef.current=null;}}else{sidebarReturnFocusRef.current=e.currentTarget;setInspectorOpen(true);}}}><PanelRight size={14}/><span>边栏</span></button>}
  {desktopOverflowMenu}
 </div>;
 const desktopFeedTopbar=<header className="insights-g-topbar" onMouseDown={chrome?.onMouseDown}>
  <div className="insights-g-topbar-inner">
   <div className="insights-g-topbar-row">
    <div className="insights-g-title-group">
     <h1 className="insights-g-page-title">洞察</h1>
     <span className="insights-g-page-meta">{desktopTodayLabel} · {desktopNowCount} 条待看</span>
    </div>
    <div className="insights-g-top-controls" onMouseDown={e=>e.stopPropagation()}>
     <button type="button" className={`insights-g-boundary-pill${inspectorOpen&&inspectorTab==="scope"?" is-active":""}`} title="查看并调整观察范围" onClick={e=>toggleDesktopInspector("scope",e.currentTarget)}>
      <span className={`insights-g-dot ${!obsStatus.enabled?"insights-g-dot-muted":obsStatus.retrying||obsStatus.isolatedCount>0?"insights-g-dot-warn":"insights-g-dot-ok"}`} aria-hidden="true"/>
      <span>{obsStatus.enabled?insightScopeLabel(galleryScope):"自动观察已关"}</span>
     </button>
     <button type="button" className={`insights-g-icon-btn${serifReading?" is-active":""}`} aria-pressed={serifReading} title="切换长文衬线阅读字体" onClick={()=>setSerifReading(v=>!v)}>Aa</button>
     <button type="button" className={`insights-g-icon-btn${inspectorOpen?" is-active":""}`} aria-expanded={inspectorOpen} title="打开或收起右侧洞察边栏（范围 / 原文 / 备忘 / 草稿 / 记录）" onClick={e=>{if(inspectorOpen){closeDesktopInspector(false);if(sidebarReturnFocusRef.current?.isConnected){sidebarReturnFocusRef.current.focus({preventScroll:true});sidebarReturnFocusRef.current=null;}}else{sidebarReturnFocusRef.current=e.currentTarget;setInspectorOpen(true);}}}><PanelRight size={14}/><span>边栏</span></button>
     {desktopOverflowMenu}
    </div>
   </div>
   <div className="insights-g-toolbar" onMouseDown={e=>e.stopPropagation()}>
    <div className="insights-g-segmented" role="tablist" aria-label="洞察视图切换">
     <button type="button" role="tab" className={`insights-g-seg-btn${feedTab==="now"?" is-active":""}`} aria-selected={feedTab==="now"} onClick={()=>{setFeedTab("now");setCheckedIds([]);}}>现在 <span className="insights-g-seg-count">{desktopNowCount}</span></button>
     <button type="button" role="tab" className={`insights-g-seg-btn${feedTab==="watch"?" is-active":""}`} aria-selected={feedTab==="watch"} onClick={()=>{setFeedTab("watch");setCheckedIds([]);}}>持续留意</button>
     <button type="button" role="tab" className={`insights-g-seg-btn${feedTab==="all"?" is-active":""}`} aria-selected={feedTab==="all"} onClick={()=>{setFeedTab("all");setCheckedIds([]);}}>全部</button>
    </div>
    <label className="insights-g-search-wrap">
     <Search size={13} aria-hidden="true"/>
     <input ref={searchInput} aria-label="搜索发现与依据" value={query} onChange={e=>handleSearchChange(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&query.trim()){e.preventDefault();if(visible.length===0){setComposerDetached(true);setComposerPrefill(prev=>({text:query.trim(),key:(prev?.key??0)+1,focus:true}));setQuery("");}}}} placeholder="搜索发现，搜不到回车问助手…"/>
     {query?<button type="button" className="insights-search-clear" aria-label="清除搜索" onClick={clearSearch}><X size={12}/></button>:<span className="insights-search-kbd" aria-hidden="true">/</span>}
    </label>
    <button type="button" className="insights-g-icon-btn" aria-label="键盘快捷键" title="键盘快捷键 (?)" onClick={()=>setShortcutsOpen(true)}>?</button>
   </div>
  </div>
 </header>;
 const topbar=<div className="insights-topbar">
  <div className="insights-breadcrumb" onMouseDown={chrome?.onMouseDown}>
   {!desktop&&<button type="button" ref={navigationTrigger} className="insights-nav-trigger icon-button" aria-label="展开洞察侧边栏" title="展开洞察侧边栏" onClick={()=>setNavigation(navigation==="open"||(navigation==="auto"&&!!navPane.current?.offsetWidth)?"closed":"open")}><PanelLeft size={16}/></button>}
   {!desktop&&<><span>我的 Hub</span><ChevronRight size={14}/><span>洞察</span></>}
   {desktop&&<button type="button" className="insights-home-link" onClick={()=>navigate("discoveries")}>← 返回洞察</button>}
   {desktop&&modeSwitch}
   {desktop&&secondarySectionNames[section]&&<span className="insights-secondary-badge">{secondarySectionNames[section]}</span>}
  </div>
  {(!desktop||section!=="discoveries"||!direct)&&<label className="insights-search"><Search size={desktop?13.5:14}/><input ref={searchInput} aria-label="搜索发现与依据" value={query} onChange={e=>handleSearchChange(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&desktop&&query.trim()){e.preventDefault();if(section!=="discoveries"){setSection("discoveries");setFocus(false);}else if(visible.length===0){setComposerDetached(true);setComposerPrefill(prev=>({text:query.trim(),key:(prev?.key??0)+1,focus:true}));setQuery("");}}}} placeholder="搜索发现、事项与依据…"/>{query?<button type="button" className="insights-search-clear" aria-label="清除搜索" onClick={clearSearch}><X size={12}/></button>:desktop?<span className="insights-search-kbd" aria-hidden="true">/</span>:null}</label>}
  {desktop&&mainActions}
  {!desktop&&chrome?.actions}
 </div>;
 const desktopViewTools=<div className="insights-view-tools">
  <button type="button" className="insights-sort" aria-pressed={sortOldest} aria-label={sortOldest?"按最早更新排序":"按最近更新排序"} title={sortOldest?"当前按最早更新排序，点击切换":"当前按最近更新排序，点击切换"} onClick={()=>setSortOldest(!sortOldest)}><ArrowDownUp size={12}/><span>{sortOldest?"最早":"最近"}</span></button>
  <details className="insights-menu insights-filter-menu"><summary aria-label="筛选发现" title="更多筛选（处理状态、关联事项、时间与出处状态）" className={filtered||filter!=="all"?"is-filtered":""}><SlidersHorizontal size={13}/>{(filtered||filter!=="all")&&<b>{Number(days!==0)+Number(validity!=="all")+Number(!!workFilter)+Number(filter!=="all")}</b>}</summary><div className="insights-filter-popover"><header><strong>筛选发现</strong><button type="button" onClick={()=>{setFilter("all");setDays(0);setValidity("all");setWorkFilter("");}}>重置</button></header><label>处理状态<select aria-label="按处理状态筛选" value={filter} onChange={e=>{setFilter(e.target.value as typeof filter);setCheckedIds([]);}}><option value="all">全部状态</option><option value="attention">待关注</option><option value="later">稍后</option><option value="done">已处理</option></select></label><label>关联事项<select aria-label="关联事项" value={workFilter} onChange={e=>setWorkFilter(e.target.value)}><option value="">全部事项</option>{[...new Set(data.items.map(i=>i.workId))].map(id=><option key={id} value={id}>{data.items.find(i=>i.workId===id)?.workTitle??id}</option>)}</select></label><label>时间范围<select aria-label="发现时间" value={days} onChange={e=>setDays(Number(e.target.value))}><option value={0}>全部时间</option><option value={7}>最近 7 天</option><option value={30}>最近 30 天</option></select></label><label>出处状态<select aria-label="出处状态" value={validity} onChange={e=>setValidity(e.target.value)}><option value="all">全部出处状态</option><option value="available">出处已核对</option><option value="review">待复核</option><option value="unavailable">来源不可用</option></select></label><button type="button" className="insights-primary" onClick={e=>e.currentTarget.closest("details")?.removeAttribute("open")}>完成</button></div></details>
 </div>;

 return <section className={`insights-workspace${desktop?" insights-v4 insights-base-white":` insights-navigation-${navigation}`}${(focus||direct)?" insights-focus":""}${serifReading?" insights-serif-reading":""}${inspectorOpen?" insights-inspector-open":""}`} aria-label="洞察发现工作区" data-hub-keyboard-scope="insights"
  onKeyDown={e=>{
   if(!desktop||e.isDefaultPrevented()||e.ctrlKey||e.metaKey||e.nativeEvent.isComposing)return;
   const target=e.target as HTMLElement;
   if(target.closest("dialog,[role=dialog],[popover]"))return;
   const inEditable=Boolean(target.closest("input,textarea,select,[contenteditable]"));
   const back=e.key==="Escape"||(e.altKey&&e.key==="ArrowLeft");
   if(back&&section==="discoveries"){
    const menu=target.closest("details[open]");
    if(menu){menu.removeAttribute("open");menu.querySelector("summary")?.focus();}
    else if(inlineIntent){setInlineIntent(null);}
    else if(composerPlusOpen){setComposerPlusOpen(false);}
    else if(inspectorOpen){
     closeDesktopInspector(sidebarDirectCitation);
     if(!sidebarDirectCitation&&sidebarReturnFocusRef.current?.isConnected){
      sidebarReturnFocusRef.current.focus({preventScroll:true});
      sidebarReturnFocusRef.current=null;
     }
    }
    else if(e.key==="Escape"&&target===searchInput.current&&query)clearSearch();
    else if(inEditable&&e.key==="Escape"){return;}
    else if(focus)toggleFocusMode(false);
    else if(data.detail||direct)closeFinding();
    else return;
    e.preventDefault();return;
   }
   if(e.altKey||inEditable)return;
   if(e.key==="?"){e.preventDefault();setShortcutsOpen(v=>!v);return;}
   if(e.key==="/"&&searchInput.current){e.preventDefault();searchInput.current.focus();return;}
   if(e.key==="]"){
    e.preventDefault();
    if(inspectorOpen){
     closeDesktopInspector(false);
     if(sidebarReturnFocusRef.current?.isConnected){sidebarReturnFocusRef.current.focus({preventScroll:true});sidebarReturnFocusRef.current=null;}
    }else{
     sidebarReturnFocusRef.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
     setInspectorOpen(true);
     requestAnimationFrame(()=>sidebarCloseBtnRef.current?.focus({preventScroll:true}));
    }
    return;
   }
   if(section!=="discoveries")return;
   if(e.key.toLowerCase()==="e"&&!e.repeat&&data.detail?.snapshot&&(data.detail.contentRevision??data.detail.headRevision)===data.detail.headRevision){
    e.preventDefault();
    void quickTriageFinding(data.detail,"done");
    return;
   }
   if(e.key.toLowerCase()==="j"||e.key.toLowerCase()==="k"){
    e.preventDefault();
    const delta=e.key.toLowerCase()==="j"?1:-1;
    if(data.detail){go(delta);return;}
    const rows=Array.from(listPane.current?.querySelectorAll<HTMLButtonElement>(".insights-g-item-trigger,.insights-card-open,.insights-table-open")??[]);
    rows[Math.max(0,Math.min(rows.length-1,rows.indexOf(target as HTMLButtonElement)+delta))]?.focus();
   }
  }}>
  {desktop&&data.loading&&data.items.length>0&&<div className="insights-sweep-bar" aria-hidden="true"/>}
  {desktop&&section!=="home"&&section!=="discoveries"&&topbar}
  {!desktop&&<aside ref={navPane} className="insights-navigation" aria-label="洞察导航" onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setNavigation("closed");}}}>
   <header><strong>洞察</strong><button type="button" ref={navigationClose} className="icon-button" aria-label="收起洞察侧边栏" onClick={()=>setNavigation("closed")}><PanelLeft size={17}/></button></header>
   <nav aria-label="我的洞察"><p>我的洞察</p><button type="button" className={section==="discoveries"&&scope==="all"?"selected":""} aria-current={section==="discoveries"&&scope==="all"?"page":undefined} onClick={()=>chooseScope("all")}><Sparkles size={18}/><span>发现</span><small>{data.items.length}{data.more?"+":""}</small></button>
    <button type="button" className={section==="cases"?"selected":""} aria-current={section==="cases"?"page":undefined} onClick={()=>navigate("cases")}><Globe2 size={18}/><span>真实案例</span><small>5</small></button>
    <button type="button" className={section==="stageReview"?"selected":""} aria-current={section==="stageReview"?"page":undefined} onClick={()=>navigate("stageReview")}><CalendarDays size={18}/><span>阶段回顾</span></button>
    {([["topic",SlidersHorizontal,"关注主题"],["draft",FileText,"工作草稿"],["history",History,"处理记录"]] as const).map(([value,Glyph,label])=><button type="button" key={value} className={section===value?"selected":""} aria-current={section===value?"page":undefined} onClick={()=>navigate(value)}><Glyph size={18}/><span>{label}</span></button>)}
    <p>我的筛选</p><button type="button" className={section==="discoveries"&&scope==="review"?"selected":""} onClick={()=>chooseScope("review")}><History size={18}/><span>待复核</span><small>{reviewCount}</small></button><button type="button" className={scope==="starred"&&section==="discoveries"?"selected":""} onClick={()=>chooseScope("starred")}><Star size={18}/><span>星标发现</span><small>{starredCount}</small></button>
    <p>发现视角</p>{([["knowledge",BookOpen,"知识与工作"],["life",CalendarDays,"生活与进展"],["decision",ArrowUpRight,"决定与变化"]] as const).map(([value,Glyph,label])=><button type="button" key={value} className={section==="discoveries"&&scope===value?"selected":""} onClick={()=>chooseScope(value)}><Glyph size={18}/><span>{label}</span><small>{itemCounts[value]}</small></button>)}
    <p>探索示例</p><button type="button" onClick={()=>navigate("cases")}><Layers3 size={18}/><span>更多发现示例</span></button>
   </nav><footer><BookOpen size={16}/><p>每条发现都保留依据。<br/>先理解，再决定下一步。</p></footer>
  </aside>}
  <div className={`insights-page${section==="home"?" insights-gallery-page":""}`}>
   {!desktop&&topbar}
   {section==="home"&&
    <InsightGalleryHome scopeControl={<button type="button" className="gallery-scope" onClick={()=>{if(!galleryAssistant.error)setScopeFinding(null);setScopeSettings(true);}}>查找范围 · {insightScopeLabel(galleryScope)}{galleryScope && !galleryScope.readings.length && !(galleryScope.readingSources?.length) ? " · 未选阅读收藏" : ""}{galleryObservationBadges}</button>} findings={galleryFindings} findingsState={galleryFindingsState} unavailableFindingsCount={unavailableFindingsCount} loading={data.loading||!data.initialized} checking={findingsChecking} disabled={galleryAssistant.busy}
     returnTarget={props.galleryReturn??homeReturn} onReturned={()=>{setHomeReturn(undefined);props.onGalleryReturned?.();}} resumeTitle={galleryAssistant.resumeTitle}
     onAsk={galleryAssistant.askNew} onFinding={id=>{const item=data.items.find(row=>row.id===id);if(item){navigate("discoveries");homeOrigin.current="finding:"+id;setDirect(true);setLayout("split");openFinding(item,true);}}}
     onLens={(lens,trigger,question)=>galleryAssistant.askLens(question,lens.recommendedSkills ?? [],lens.name,trigger,lens.id)}
     onResume={galleryAssistant.resume} onTitleMouseDown={chrome?.onMouseDown}
     assistantError={galleryAssistant.error} findingsError={data.error} onRetryFindings={()=>void data.refresh()}
     headerActions={mainActions} allFindingsAction={<button type="button" data-gallery-key="all-findings" className="insights-home-link" onClick={allFindings}>{data.initialized?`查看全部 (${data.items.length}${data.more?"+":""})`:"查看全部"}</button>}/>}
   {desktop?<>
    {visitedSections.current.has("stageReview")&&<div className="insights-panel-slot" hidden={section!=="stageReview"}><StageReview generation={data.generation} onOpenWork={openWork}/></div>}
    {visitedSections.current.has("topic")&&<div className="insights-panel-slot" hidden={section!=="topic"}><InsightNotebookWorkspace generation={data.generation} kind="topic" query="" onOpenWork={openWork} initialDraft={topicDraft} onDraftConsumed={()=>setTopicDraft(null)} recentFindings={recentFindings} onGoAsk={()=>ask()}/></div>}
    {visitedSections.current.has("draft")&&<div className="insights-panel-slot" hidden={section!=="draft"}><InsightNotebookWorkspace generation={data.generation} kind="draft" query="" onOpenWork={openWork}/></div>}
    {section==="decision"&&<InsightNotebookWorkspace key="decision" generation={data.generation} kind="decision" query="" onOpenWork={openWork}/>}
    {section==="cases"&&<InsightCases query="" onDraft={()=>navigate("draft")}/>}
    {section==="history"&&<InsightHistory key={data.generation} query="" label={eventLabel} onOpen={id=>{setSection("discoveries");void data.open(id);}}/>}
   </>:(section==="stageReview"?<StageReview generation={data.generation} onOpenWork={openWork}/>:section==="cases"?<InsightCases query={query} onDraft={()=>navigate("draft")}/>:section==="history"?<InsightHistory key={data.generation} query={query} label={eventLabel} onOpen={id=>{setSection("discoveries");void data.open(id);}}/>:["topic","draft","decision"].includes(section)?<InsightNotebookWorkspace key={section} generation={data.generation} kind={section as "topic"|"draft"|"decision"} query={query} onOpenWork={openWork}/>:null)}
   {(!desktop||section!=="discoveries")&&(section==="discoveries"||section==="ask")&&data.unresolved&&!data.busy&&<div className="insights-notice" role="status"><p>上一次操作的提交结果需要核对。</p><button type="button" onClick={()=>void data.inspectPending()}>核对提交结果</button><button type="button" onClick={()=>void data.retryPending().catch(()=>undefined)}>按原请求重试</button>{data.pendingChecked&&<button type="button" onClick={data.discardPending}>放弃未提交请求并刷新</button>}</div>}
   {(!desktop||section!=="discoveries")&&(section==="home"||section==="discoveries")&&obsStatus.enabled&&obsStatus.notice&&<div className="insights-notice" role="status"><p>{obsStatus.noticeDetail?`${obsStatus.notice} ${obsStatus.noticeDetail}`:obsStatus.notice}</p>{obsStatus.noticeWork&&<button type="button" onClick={()=>openWork(obsStatus.noticeWork!)}>打开原调查</button>}</div>}
   {section==="discoveries"&&desktop&&(()=>{
    const toggleFeedRow=(item:Insight,fromPointer=false)=>{
     if(data.detail?.id===item.id){closeFinding();return;}
     openFinding(item,false,fromPointer);
    };
    const renderRow=(item:Insight)=>{
     const expanded=data.detail?.id===item.id;
     return <SchemeGFeedRow key={item.id} item={item} expanded={expanded} data={data} onToggle={toggleFeedRow} onQuickDone={target=>{void quickTriageFinding(target,"done");}} expandedContent={expanded&&data.detail?<InsightDetail key={data.detail.id} desktop={desktop} embeddedFeed onYieldFloatingAgent={yieldFloatingAgent??undefined} onQuickTriage={(target,state)=>{void quickTriageFinding(target,state);}} taskDrawerRequest={taskDrawerRequest} onTrack={trackFinding} onAskFinding={(trigger,q)=>{void askAboutFinding(data.detail!.id,trigger,q);}} onPrefillReply={prefillReplyComposer} onOpenDesktopCitation={(finding,index,trigger)=>{void openDesktopCitation(finding,index,trigger);}} onToggleDesktopInspector={(tab,trigger)=>toggleDesktopInspector(tab,trigger)} desktopInspectorTab={inspectorOpen?inspectorTab:null} closeRef={tableClose} onReview={()=>reviewFinding(data.detail!)} inline onSnooze={()=>openSnooze(data.detail!)} initialFeedback={detailDrafts.current[data.detail.id]??""} onFeedback={value=>{detailDrafts.current[data.detail!.id]=value;}} focus={false} onFocus={()=>{}} onPrevious={position>0?()=>go(-1):undefined} onNext={position>=0&&position<readerRows.length-1?()=>go(1):undefined} data={data} item={data.detail} libraries={libraries} onOpenTask={onOpenTask} onClose={closeFinding} onUpdate={()=>setPicker({target:data.detail!})} onOpenWork={openWork}/>:undefined}/>;
    };
    const askGroup=feedTab==="now"&&!query.trim()?visible.filter(i=>i.validity==="review"):[];
    const todayGroup=feedTab==="now"&&!query.trim()?visible.filter(i=>i.validity!=="review"&&i.validity!=="unavailable"):[];
    const revokedGroup=feedTab==="now"&&!query.trim()?visible.filter(i=>i.validity==="unavailable"):[];
    return <>
     {desktopFeedTopbar}
     <div className="insights-g-feed-scroll" ref={listPane} aria-busy={data.loading}>
      <div className="insights-g-feed-col">
       {data.unresolved&&!data.busy&&<div className="insights-g-notice-bar" role="status"><div className="insights-g-notice-left"><span className="insights-g-dot insights-g-dot-warn" aria-hidden="true"/><span>上一次操作的提交结果需要核对。</span></div><div className="insights-g-notice-actions"><button type="button" className="insights-link-btn" onClick={()=>void data.inspectPending()}>核对提交结果</button><button type="button" className="insights-link-btn" onClick={()=>void data.retryPending().catch(()=>undefined)}>按原请求重试</button>{data.pendingChecked&&<button type="button" className="insights-link-btn is-muted" onClick={data.discardPending}>放弃</button>}</div></div>}
       {obsStatus.enabled&&obsStatus.notice&&<div className="insights-g-notice-bar" role="status"><div className="insights-g-notice-left"><span className="insights-g-dot insights-g-dot-ok" aria-hidden="true"/><span>{obsStatus.noticeDetail?`${obsStatus.notice} ${obsStatus.noticeDetail}`:obsStatus.notice}</span></div>{obsStatus.noticeWork&&<div className="insights-g-notice-actions"><button type="button" className="insights-link-btn" onClick={()=>openWork(obsStatus.noticeWork!)}>打开原调查</button></div>}</div>}
       {data.error&&<p className="insights-error" role="alert">{data.error}</p>}
       {feedTab==="all"&&<div className="insights-g-subfilter-bar">
        <div className="insights-g-chip-row" role="group" aria-label="按类型筛选">
         {([["all","全部"],["review","待复核"],["starred","★ 星标"],["revised","改过"],["later","稍后"],["done","已处理"]] as const).map(([key,label])=><button key={key} type="button" className={`insights-g-filter-chip${allSubFilter===key?" is-active":""}`} aria-pressed={allSubFilter===key} onClick={()=>setAllSubFilter(key)}>{label}</button>)}
        </div>
        <div className="insights-g-subfilter-right">
         <select className="insights-g-sort-select" aria-label="发现排序" value={sortOldest?"oldest":"newest"} onChange={e=>setSortOldest(e.target.value==="oldest")}>
          <option value="newest">最新优先</option>
          <option value="oldest">最早优先</option>
         </select>
         {desktopViewTools}
        </div>
       </div>}
       {(!data.initialized||data.loading||data.checking)&&!data.items.length
        ?<div className="insights-g-empty" role="status">正在读取发现和核对依据…</div>
        :!visible.length
         ?<div className="insights-g-empty">
          <strong>{data.items.length?(query.trim()?`当前筛选下没有匹配「${query.trim()}」的发现`:"当前视图下没有待看发现"):"今天没什么需要操心的了"}</strong>
          <p>{data.items.length?"调整筛选条件，或按回车直接交给底部助手提问。":"选中一篇笔记，或直接在下方输入一个你想弄清的问题。"}</p>
          {data.items.length>0&&<button type="button" className="insights-link-btn" onClick={reset}>查看全部发现</button>}
         </div>
         :feedTab==="now"&&!query.trim()
          ?<>
           {askGroup.length>0&&<section className="insights-g-section" aria-label="等你一句话">
            <div className="insights-g-section-head"><span className="insights-g-section-label"><span className="insights-g-dot insights-g-dot-warn" aria-hidden="true"/>等你一句话</span></div>
            <div className="insights-g-inset-group">{askGroup.map(renderRow)}</div>
           </section>}
           {todayGroup.length>0&&<section className="insights-g-section" aria-label="今天">
            <div className="insights-g-section-head"><span className="insights-g-section-label"><span className="insights-g-dot insights-g-dot-accent" aria-hidden="true"/>今天 · 按更新排序</span></div>
            <div className="insights-g-inset-group">{todayGroup.map(renderRow)}</div>
           </section>}
           {revokedGroup.length>0&&<section className="insights-g-section" aria-label="来源权限变动">
            <div className="insights-g-inset-group">{revokedGroup.map(renderRow)}</div>
           </section>}
          </>
          :<div className="insights-g-inset-group">{visible.map(renderRow)}</div>}
       {data.more&&<div className="insights-g-load-more"><button type="button" className="insights-link-btn" disabled={data.loading} onClick={()=>void data.refresh(true)}>加载更多发现</button></div>}
      </div>
     </div>
     <InsightComposerDock
      boundFinding={boundFinding}
      detailIsHistorical={detailIsHistorical}
      composerDetached={composerDetached}
      detail={data.detail}
      prefill={composerPrefill}
      plusOpen={composerPlusOpen}
      onTogglePlus={()=>setComposerPlusOpen(v=>!v)}
      onClosePlus={()=>setComposerPlusOpen(false)}
      onDetach={()=>setComposerDetached(true)}
      onReturnCurrent={id=>{void data.open(id);}}
      onSubmitText={submitComposerText}
      onOpenScope={openPlainScopeSettings}
      onOpenImport={()=>setPicker({})}
      onOpenRecall={()=>setRecall(true)}
      onOpenStageReview={()=>navigate("stageReview")}
      resume={galleryAssistant.resume}
      resumeTitle={galleryAssistant.resumeTitle}
      scopeLabel={insightScopeLabel(galleryScope)}
      busy={galleryAssistant.busy}
      error={galleryAssistant.error}
      overlaySlot={(triageToast||(inlineIntent&&boundFinding&&inlineIntent.findingId===boundFinding.id))?<div className="insights-composer-overlays">
       {triageToast&&<div className="insights-undo-toast" role="status" aria-live="polite">
        <span>{triageToast.undoing?"正在撤销…":triageToast.error?`撤销失败：${triageToast.error}`:triageToast.message}</span>
        {triageToast.undo&&!triageToast.undoing&&<button type="button" onClick={()=>{void triageToast.undo?.();}}>撤销</button>}
        <button type="button" className="insights-undo-toast-close" aria-label="关闭提示" onClick={()=>setTriageToast(null)}><X size={13}/></button>
       </div>}
       {inlineIntent&&boundFinding&&inlineIntent.findingId===boundFinding.id&&<div className="insights-inline-confirm-card" role="region" aria-label="单步意图确认">
        <div className="insights-inline-confirm-head">
         <strong>{inlineIntent.kind==="memory"?"把这句话记为新规矩？":"创建或关联滴答任务？"}</strong>
         <span>确认前不会写入外部库或修改原笔记</span>
        </div>
        <p className="insights-inline-confirm-preview">「{inlineIntent.rawText}」</p>
        <div className="insights-inline-confirm-actions">
         {inlineIntent.kind==="memory"
          ?<button type="button" className="insights-primary" onClick={()=>{const frozen=inlineIntent;setInlineIntent(null);setComposerPrefill(prev=>({text:"",key:(prev?.key??0)+1,focus:false}));setInlinePromoteMemory({finding:frozen.finding,text:frozen.rawText});}}>确认记住</button>
          :<button type="button" className="insights-primary" disabled={data.busy} onClick={()=>{const frozen=inlineIntent;setInlineIntent(null);setComposerPrefill(prev=>({text:"",key:(prev?.key??0)+1,focus:false}));setTaskDrawerRequest({key:Date.now(),title:frozen.rawText});}}>去创建 / 关联滴答任务</button>}
         <button type="button" onClick={e=>{const frozen=inlineIntent;setInlineIntent(null);void submitComposerText(frozen.fullPayload,frozen.rawText,e.currentTarget,true).then(res=>{if(res==="sent")setComposerPrefill(prev=>({text:"",key:(prev?.key??0)+1,focus:false}));});}}>改为问助手</button>
         <button type="button" onClick={()=>setInlineIntent(null)}>算了</button>
        </div>
       </div>}
      </div>:null}
     />
    </>;
   })()}
   {section==="discoveries"&&!desktop&&<>
   {!desktop&&<header className="insights-heading"><div className="insights-title"><div className="insights-title-icon" aria-hidden="true"><Sparkles size={25}/></div><div><span className="insights-overline">让已有的积累，接着发挥作用</span><h1>洞察</h1><p>看见资料里的变化与关联，找到可以继续的一步。</p></div></div>{mainActions}</header>}
   {!desktop&&<div className="insights-controls">{statusTabs}<div className="insights-view-tools"><details className="insights-menu insights-filter-menu"><summary aria-label="筛选发现" className={filtered?"is-filtered":""}><SlidersHorizontal size={16}/><span>筛选</span>{filtered&&<b>{Number(days!==0)+Number(validity!=="all")+Number(!!workFilter)}</b>}</summary><div className="insights-filter-popover"><header><strong>筛选发现</strong><button type="button" onClick={()=>{setDays(0);setValidity("all");setWorkFilter("");}}>重置</button></header><label>关联事项<select aria-label="关联事项" value={workFilter} onChange={e=>setWorkFilter(e.target.value)}><option value="">全部事项</option>{[...new Set(data.items.map(i=>i.workId))].map(id=><option key={id} value={id}>{data.items.find(i=>i.workId===id)?.workTitle??id}</option>)}</select></label><label>时间范围<select aria-label="发现时间" value={days} onChange={e=>setDays(Number(e.target.value))}><option value={0}>全部时间</option><option value={7}>最近 7 天</option><option value={30}>最近 30 天</option></select></label><label>出处状态<select aria-label="出处状态" value={validity} onChange={e=>setValidity(e.target.value)}><option value="all">全部出处状态</option><option value="available">出处已核对</option><option value="review">待复核</option><option value="unavailable">来源不可用</option></select></label><button type="button" className="insights-primary" onClick={e=>e.currentTarget.closest("details")?.removeAttribute("open")}>完成</button></div></details><span className="insights-toolbar-divider"/><div className="insights-layout-switch" aria-label="发现布局"><button type="button" aria-label="卡片浏览" aria-pressed={layout==="cards"} onClick={()=>setLayout("cards")}><LayoutGrid size={16}/></button><button type="button" aria-label="列表与详情" aria-pressed={layout==="split"} onClick={()=>setLayout("split")}><PanelRight size={16}/></button></div></div></div>}
   {data.error&&<p className="insights-error" role="alert">{data.error}</p>}
   <div className={`insights-panels insights-layout-${layout}${visible.length===0?" is-empty":""}${data.detail?" has-detail":""}`} style={{"--insights-list-width":`${listWidth}px`} as CSSProperties}>
    <div className="insights-browse" ref={listPane}>
     {desktop?<div className="insights-list-header">
      <div className="insights-scope-pills" role="tablist" aria-label="快捷范围">
       <button type="button" role="tab" className={`insights-scope-pill${scope==="all"&&filter==="all"?" active":""}`} aria-selected={scope==="all"&&filter==="all"} onClick={()=>{setScope("all");setPerspectiveFilter("");setFilter("all");setCheckedIds([]);}}><span>全部</span><span className="insights-pill-num">{data.items.length}{data.more?"+":""}</span></button>
       <button type="button" role="tab" className={`insights-scope-pill${scope==="all"&&filter==="attention"?" active":""}`} aria-selected={scope==="all"&&filter==="attention"} onClick={()=>{setScope("all");setPerspectiveFilter("");setFilter("attention");setCheckedIds([]);}}><span>待关注</span><span className="insights-pill-num">{attentionCount}</span></button>
       <button type="button" role="tab" className={`insights-scope-pill${reviewCount>0?" has-review":""}${scope==="review"?" active":""}`} aria-selected={scope==="review"} onClick={()=>{setScope("review");setPerspectiveFilter("");setFilter("all");setCheckedIds([]);}}>{reviewCount>0&&<span className="insights-review-dot" aria-hidden="true"/>}<span>待复核</span><span className="insights-pill-num">{reviewCount}</span></button>
       <button type="button" role="tab" className={`insights-scope-pill${scope==="starred"?" active":""}`} aria-selected={scope==="starred"} onClick={()=>{setScope("starred");setPerspectiveFilter("");setFilter("all");setCheckedIds([]);}}><span>星标</span><span className="insights-pill-num">{starredCount}</span></button>
      </div>
      <div className="insights-filter-row">
       <div className="insights-filter-selects">
        <select className={`insights-mini-select${perspectiveFilter?" is-filtered":""}`} aria-label="按视角筛选" value={perspectiveFilter} onChange={e=>{const next=e.target.value as ""|"knowledge"|"life"|"decision";setPerspectiveFilter(next);if(["knowledge","life","decision"].includes(scope))setScope("all");setCheckedIds([]);}}>
         <option value="">全部视角</option>
         <option value="knowledge">知识与工作</option>
         <option value="decision">决定与变化</option>
         <option value="life">生活与进展</option>
        </select>
        {(filter==="later"||filter==="done")&&<button type="button" className="insights-active-filter-chip" onClick={()=>{setFilter("all");setCheckedIds([]);}}>状态：{stateNames[filter]} ×</button>}
       </div>
       {desktopViewTools}
      </div>
     </div>:<div className="insights-list-heading"><h2>{scope==="review"?"需要重新核对":filter==="later"?"留给稍后的发现":filter==="done"?"已经留下的收获":filter==="all"?"全部已保存发现":"值得留意"}<span>{visible.length}{data.more?"+":""}</span></h2><span>每个发现，都能回到依据</span></div>}
     <div className={`insights-content${selectedRows.length?" has-selection":""}`} aria-busy={data.loading}>
      {layout==="cards"&&!query&&scope==="all"&&filter==="attention"&&<button type="button" className="insights-case-intro" onClick={()=>navigate("cases")}><span className="insights-case-intro-icon"><Globe2 size={22}/></span><span><strong>从一个真实案例，理解洞察</strong><small>5 个案例 · 官方资料、应用场景和可尝试的下一步</small></span><span className="insights-case-intro-link">浏览案例<ArrowUpRight size={16}/></span></button>}
      {!!selectedRows.length&&desktop&&<div className="insights-batch" aria-label="批量处理所选发现"><span>已选 {selectedRows.length} 条</span>
       <button type="button" disabled={!canBatch} onClick={()=>void applyBatch("done")}>批量标为已处理</button>
       <button type="button" disabled={!canBatch} onClick={()=>void applyBatch("later")}>批量稍后一天</button>
       <button type="button" disabled={!canBatch} onClick={()=>void applyBatch("unfollow")}>批量取消关注</button>
       <button type="button" className="icon-button" aria-label="清除选择" disabled={batchBusy} onClick={()=>setCheckedIds([])}><X size={15}/></button>
      </div>}{batchResult&&<p className="insights-batch-result" role="status">{batchResult}</p>}
      {(!data.initialized||data.loading||data.checking)&&!data.items.length?<p role="status">正在读取发现和核对依据…</p>:!visible.length?<div className="insights-empty"><Sparkles size={26}/><h2>{data.items.length?"没有符合筛选条件的发现":"今天没什么需要操心的了"}</h2><p>{data.items.length?"调整状态、时间或搜索条件，或按回车直接问底部助手。":desktop?"选中一篇笔记，按 Ctrl+P 选择「从当前资料发现」，也可以直接在下方提问。":"从一个想弄清的问题开始。"}</p><button type="button" onClick={()=>data.items.length?reset():desktop?ask():setDiscovery({})}>{data.items.length?"显示全部发现":desktop?"向资料提一个问题":"开始发现"}</button></div>:<div className="insights-grid">{visible.map(item=><FindingListCard key={item.id} item={item} split={desktop&&layout==="split"} desktop={desktop} layout={layout} isCurrent={data.detail?.id===item.id} isChecked={checkedIds.includes(item.id)} canChoose={canChoose} data={data} onToggleRow={toggleRow} onOpen={handleListOpen} onReview={reviewFinding} onSnooze={openSnooze} onTrack={desktop?trackFinding:undefined}/>)}</div>}
      {!desktop&&data.more&&<button type="button" className="insights-load-more" disabled={data.loading} onClick={()=>void data.refresh(true)}>再看更多发现<ChevronDown size={14}/></button>}
     </div>
     {desktop&&<div className="insights-list-footer"><div><span>共 {visible.length}{data.more?"+":""} 条发现</span>{hasActiveFilter&&<button type="button" className="insights-link-btn" onClick={reset}>重置筛选</button>}</div>{data.more&&<button type="button" className="insights-link-btn" disabled={data.loading} onClick={()=>void data.refresh(true)}>加载更多</button>}</div>}
    </div>
    {desktop&&data.detail&&!direct&&visible.length>0&&layout==="split"&&<div className="insights-split-gutter" role="separator" aria-label="调整洞察列表宽度" aria-orientation="vertical"
     aria-valuemin={minimumListWidth} aria-valuemax={maximumListWidth} aria-valuenow={listWidth} tabIndex={0}
     title="拖动或用方向键调整，双击恢复默认" onDoubleClick={()=>{setListWidth(defaultListWidth);saveInsightsListWidth(defaultListWidth);}}
     onPointerDown={event=>{if(event.button!==0)return;event.preventDefault();event.currentTarget.focus();event.currentTarget.setPointerCapture?.(event.pointerId);splitDrag.current={pointerId:event.pointerId,x:event.clientX,width:listPane.current?.offsetWidth||listWidth,dragged:false};}}
     onPointerMove={event=>{const drag=splitDrag.current;if(!drag||event.pointerId!==drag.pointerId)return;if(!drag.dragged){if(Math.abs(event.clientX-drag.x)<SPLIT_DRAG_THRESHOLD_PX)return;drag.dragged=true;document.body.classList.add("resizing-panes");}const next=clampListWidth(drag.width+event.clientX-drag.x);setListWidth(next);}}
     onPointerUp={event=>{const drag=splitDrag.current;if(!drag||event.pointerId!==drag.pointerId)return;if(drag.dragged){const next=clampListWidth(drag.width+event.clientX-drag.x);setListWidth(next);saveInsightsListWidth(next);}document.body.classList.remove("resizing-panes");if(event.currentTarget.hasPointerCapture?.(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);splitDrag.current=null;}}
     onPointerCancel={event=>{const drag=splitDrag.current;if(!drag||event.pointerId!==drag.pointerId)return;if(drag.dragged)saveInsightsListWidth(listWidth);document.body.classList.remove("resizing-panes");if(event.currentTarget.hasPointerCapture?.(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);splitDrag.current=null;}}
     onLostPointerCapture={()=>{document.body.classList.remove("resizing-panes");splitDrag.current=null;}}
     onKeyDown={event=>{if(event.key==="Home"){event.preventDefault();setListWidth(minimumListWidth);saveInsightsListWidth(minimumListWidth);return;}if(event.key==="End"){event.preventDefault();setListWidth(maximumListWidth);saveInsightsListWidth(maximumListWidth);return;}if(event.key==="Enter"){event.preventDefault();setListWidth(defaultListWidth);saveInsightsListWidth(defaultListWidth);return;}if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;event.preventDefault();const next=clampListWidth(listWidth+(event.key==="ArrowRight"?16:-16));setListWidth(next);saveInsightsListWidth(next);}}/>}
    {direct&&!data.detail&&!data.error&&<p role="status">正在读取发现…</p>}
    {data.detail&&<InsightDetail key={data.detail.id} desktop={desktop} onYieldFloatingAgent={yieldFloatingAgent??undefined} onQuickTriage={desktop?(target,state)=>{void quickTriageFinding(target,state);}:undefined} taskDrawerRequest={taskDrawerRequest} onTrack={desktop?trackFinding:undefined} onAskFinding={desktop?(trigger,q)=>{void askAboutFinding(data.detail!.id,trigger,q);} : undefined} onPrefillReply={desktop?prefillReplyComposer:undefined} onOpenDesktopCitation={desktop?(finding,index,trigger)=>{void openDesktopCitation(finding,index,trigger);} : undefined} onToggleDesktopInspector={desktop?(tab,trigger)=>toggleDesktopInspector(tab,trigger):undefined} desktopInspectorTab={inspectorOpen?inspectorTab:null} closeRef={desktop?tableClose:undefined} onReview={()=>reviewFinding(data.detail!)} inline={desktop||(layout!=="cards"&&!focus)} onSnooze={()=>openSnooze(data.detail!)} initialFeedback={detailDrafts.current[data.detail.id]??""} onFeedback={value=>{detailDrafts.current[data.detail!.id]=value;}} focus={focus||direct} onFocus={()=>direct?allFindings():toggleFocusMode(!focus)} onPrevious={position>0?()=>go(-1):undefined} onNext={position>=0&&position<readerRows.length-1?()=>go(1):undefined} data={data} item={data.detail} libraries={libraries} onOpenTask={onOpenTask} onClose={closeFinding} onUpdate={()=>setPicker({target:data.detail!})} onOpenWork={openWork}/>}
    {!desktop&&layout==="split"&&!data.detail&&visible.length>0&&<div className="insights-detail-empty"><Sparkles size={30}/><h2>从一条发现，接着看下去</h2><p>选择左侧发现，查看资料依据与处理记录。</p></div>}
   </div>
   {desktop&&<InsightComposerDock
    boundFinding={boundFinding}
    detailIsHistorical={detailIsHistorical}
    composerDetached={composerDetached}
    detail={data.detail}
    prefill={composerPrefill}
    plusOpen={composerPlusOpen}
    onTogglePlus={()=>setComposerPlusOpen(v=>!v)}
    onClosePlus={()=>setComposerPlusOpen(false)}
    onDetach={()=>setComposerDetached(true)}
    onReturnCurrent={id=>{void data.open(id);}}
    onSubmitText={submitComposerText}
    onOpenScope={openPlainScopeSettings}
    onOpenImport={()=>setPicker({})}
    onOpenRecall={()=>setRecall(true)}
    onOpenStageReview={()=>navigate("stageReview")}
    resume={galleryAssistant.resume}
    resumeTitle={galleryAssistant.resumeTitle}
    scopeLabel={insightScopeLabel(galleryScope)}
    busy={galleryAssistant.busy}
    error={galleryAssistant.error}
    overlaySlot={(triageToast||(inlineIntent&&boundFinding&&inlineIntent.findingId===boundFinding.id))?<div className="insights-composer-overlays">
     {triageToast&&<div className="insights-undo-toast" role="status" aria-live="polite">
      <span>{triageToast.undoing?"正在撤销…":triageToast.error?`撤销失败：${triageToast.error}`:triageToast.message}</span>
      {triageToast.undo&&!triageToast.undoing&&<button type="button" onClick={()=>{void triageToast.undo?.();}}>撤销</button>}
      <button type="button" className="insights-undo-toast-close" aria-label="关闭提示" onClick={()=>setTriageToast(null)}><X size={13}/></button>
     </div>}
     {inlineIntent&&boundFinding&&inlineIntent.findingId===boundFinding.id&&<div className="insights-inline-confirm-card" role="region" aria-label="单步意图确认">
      <div className="insights-inline-confirm-head">
       <strong>{inlineIntent.kind==="memory"?"把这句话记为新规矩？":"创建或关联滴答任务？"}</strong>
       <span>确认前不会写入外部库或修改原笔记</span>
      </div>
      <p className="insights-inline-confirm-preview">「{inlineIntent.rawText}」</p>
      <div className="insights-inline-confirm-actions">
       {inlineIntent.kind==="memory"
        ?<button type="button" className="insights-primary" onClick={()=>{const frozen=inlineIntent;setInlineIntent(null);setComposerPrefill(prev=>({text:"",key:(prev?.key??0)+1,focus:false}));setInlinePromoteMemory({finding:frozen.finding,text:frozen.rawText});}}>确认记住</button>
        :<button type="button" className="insights-primary" disabled={data.busy} onClick={()=>{const frozen=inlineIntent;setInlineIntent(null);setComposerPrefill(prev=>({text:"",key:(prev?.key??0)+1,focus:false}));setTaskDrawerRequest({key:Date.now(),title:frozen.rawText});}}>去创建 / 关联滴答任务</button>}
       <button type="button" onClick={e=>{const frozen=inlineIntent;setInlineIntent(null);void submitComposerText(frozen.fullPayload,frozen.rawText,e.currentTarget,true).then(res=>{if(res==="sent")setComposerPrefill(prev=>({text:"",key:(prev?.key??0)+1,focus:false}));});}}>改为问助手</button>
       <button type="button" onClick={()=>setInlineIntent(null)}>算了</button>
      </div>
     </div>}
    </div>:null}
   />}
   {!desktop&&<p className="insights-footnote">{data.more?"当前数量仅含已载入发现 · ":""}保存在本机 · 资料按 Hub 当前同步内容核对 · 打开和筛选不会启动分析</p>}</>}
   {desktop&&visitedSections.current.has("ask")&&<div className="insights-panel-slot" hidden={section!=="ask"}><InsightQuestionHome key={session.intent.launchKey ?? session.key} data={data} session={session}
    onReview={(item,draft)=>ask(item,draft.materials,draft.question)} onOpenWork={openWork}
    onTrackTopic={trackTopic} onSessionStateChange={setHasQuestionSession} onBusyChange={setQuestionBusy}
    onView={item=>{navigate("discoveries");openFinding(item);}}/></div>}
  </div>
  {desktop&&inspectorOpen&&(()=>{
   const activeDetail=data.detail;
   const detailReadable=Boolean(activeDetail?.snapshot&&!activeDetail.checking);
   const detailRevision=activeDetail?(activeDetail.contentRevision??activeDetail.headRevision):1;
   const detailCurrent=activeDetail?detailRevision===activeDetail.headRevision:true;
   const detailVersionBadge=activeDetail?(detailCurrent?`内容版本 ${detailRevision}（当前）`:`历史版本 ${detailRevision} / ${activeDetail.headRevision}`):"";
   const detailCitations=detailReadable?(activeDetail!.snapshot!.sourceCitations??[]):[];
   const detailObservedAt=detailReadable&&activeDetail!.observation&&typeof activeDetail!.observation.observedAt==="number"&&Number.isFinite(activeDetail!.observation.observedAt)&&activeDetail!.observation.observedAt>0?activeDetail!.observation.observedAt:null;
   const detailObservationChanges=detailReadable?formatObservationChanges(activeDetail!.observation?.changes):[];
   const sidebarSiblings=detailCitations.length>1&&activeDetail?detailCitations.map((citation,index)=>({
    key:`${citation.evidenceId}-${index}`,
    title:citation.excerpt.title,
    active:sidebarSourceIndex===index,
    onSelect:()=>{void openDesktopCitation(activeDetail,index);},
   })):undefined;
   return <><div className="insights-g-sidebar-scrim" aria-hidden="true" onClick={()=>closeDesktopInspector(false)}/><aside className="insights-g-sidebar" aria-label="右侧洞察边栏">
   <header className="insights-g-sb-head">
    <div className="insights-g-sb-top">
     <strong>洞察边栏</strong>
     <button type="button" ref={sidebarCloseBtnRef} className="icon-button" aria-label="关闭洞察边栏" onClick={()=>{closeDesktopInspector(sidebarDirectCitation);if(!sidebarDirectCitation&&sidebarReturnFocusRef.current?.isConnected){sidebarReturnFocusRef.current.focus({preventScroll:true});sidebarReturnFocusRef.current=null;}}}><X size={15}/></button>
    </div>
    <div className="insights-g-sb-tabs" role="tablist" aria-label="洞察边栏视图">
     {([["scope","范围"],["source","原文"],["notes","备忘"],["drafts","草稿"],["log","记录"]] as const).map(([key,label],index,tabs)=><button key={key} type="button" role="tab" aria-selected={inspectorTab===key} tabIndex={inspectorTab===key?0:-1} className={inspectorTab===key?"is-active":""} onClick={()=>{setInspectorTab(key);if(key!=="source"){setSidebarSource(null);setSidebarSourceIndex(null);setSidebarDirectCitation(false);}}} onKeyDown={e=>{if(e.altKey||e.ctrlKey||e.metaKey||(e.key!=="ArrowLeft"&&e.key!=="ArrowRight"))return;e.preventDefault();const next=(index+(e.key==="ArrowRight"?1:-1)+tabs.length)%tabs.length;const nextKey=tabs[next][0];setInspectorTab(nextKey);if(nextKey!=="source"){setSidebarSource(null);setSidebarSourceIndex(null);setSidebarDirectCitation(false);}(e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();}}>{label}</button>)}
    </div>
   </header>
   <div className="insights-g-sb-body">
    {inspectorTab==="scope"&&<>
     <div className="insights-g-sb-card">
      <div className="insights-g-sb-card-head"><strong>观察范围与自动观察</strong><button type="button" className="insights-link-btn" onClick={openPlainScopeSettings}>调整范围</button></div>
      <p>{insightScopeLabel(galleryScope)}</p>
      <small>{obsStatus.enabled?"自动观察已开启":"自动观察已暂停"}{galleryObservationBadges}</small>
     </div>
     <div className="insights-g-sb-card">
      <div className="insights-g-sb-card-head"><strong>来源核对</strong><button type="button" className="insights-link-btn" disabled={data.loading||data.busy} onClick={()=>void data.refresh()}>立即核对</button></div>
      <p>按 Hub 当前已同步的本地资料核对依据与访问权限。</p>
     </div>
    </>}
    {inspectorTab==="source"&&<>
     {sidebarError&&<p className="insights-error" role="alert">{sidebarError}</p>}
     {detailReadable&&activeDetail?(sidebarSource?<AgentCitationPreview value={{excerpt:sidebarSource.excerpt,quote:sidebarSource.quote??"",onReturn:returnFromSidebarCitation,siblings:sidebarSiblings}} closeLabel={sidebarDirectCitation?"返回发现":"返回引文"} returnText={sidebarDirectCitation?"返回发现":"返回引文"} metaBadge={detailVersionBadge}/>:<>
      <div className="insights-g-sb-label">当前发现原文依据 · {detailCitations.length} 处</div>
      {detailCitations.length>0?<div className="insights-source-list">{detailCitations.map((citation,index)=><article key={index} className="insights-g-sb-card"><strong>{citation.excerpt.title}</strong><small className="insights-source-path">{citation.excerpt.sourcePath} · 第 {citation.excerpt.startChar+1}–{citation.excerpt.endChar} 字符</small><blockquote>{citation.quote}</blockquote><button type="button" className="insights-link-btn" disabled={data.busy} onClick={e=>void openDesktopCitation(activeDetail,index,e.currentTarget)}>查看引用原文 <ArrowUpRight size={13}/></button></article>)}</div>:<div className="insights-g-sb-card"><p>当前发现没有保存直接引文。</p></div>}
     </>):<div className="insights-g-sb-card"><p>{activeDetail?.checking?"正在核对当前访问权限，原文暂不显示。":"打开左侧任意一条发现后，可在此核对原文依据。"}</p></div>}
     <div className="insights-g-sb-card">
      <div className="insights-g-sb-card-head"><strong>本地旧知识检索</strong><button type="button" className="insights-link-btn" onClick={()=>setRecall(true)}>寻找旧知识</button></div>
      <p>仅在已授权的本地资料中检索，不调用模型。</p>
     </div>
    </>}
    {inspectorTab==="notes"&&<>
     <div className="insights-g-sb-card">
      <div className="insights-g-sb-card-head"><strong>决定与条件</strong><button type="button" className="insights-link-btn" onClick={()=>setDecisions(true)}>打开备忘</button></div>
      <p>记录与回顾长期约定、适用条件及变更前提。</p>
     </div>
     <div className="insights-g-sb-card">
      <div className="insights-g-sb-card-head"><strong>真实案例</strong><button type="button" className="insights-link-btn" onClick={()=>{closeDesktopInspector(false);navigate("cases");}}>浏览案例</button></div>
      <p>查看由公开资料支持的洞察应用场景与可尝试步骤。</p>
     </div>
     {detailReadable&&activeDetail&&((activeDetail.snapshot!.sharedMemoryDependencies?.length??0)>0||(activeDetail.snapshot!.methodDependencies?.length??0)>0)&&<div className="insights-g-sb-card">
      <strong>当前发现依赖的方法与记忆</strong>
      <InsightMethods entries={activeDetail.snapshot!.methodDependencies}/>
      <InsightSharedMemory entries={activeDetail.snapshot!.sharedMemoryDependencies}/>
     </div>}
    </>}
    {inspectorTab==="drafts"&&<>
     <div className="insights-g-sb-card">
      <div className="insights-g-sb-card-head"><strong>工作草稿</strong><button type="button" className="insights-link-btn" onClick={()=>{closeDesktopInspector(false);navigate("draft");}}>打开草稿</button></div>
      <p>管理待确认写入的笔记与整理草稿，确认前不改动原库。</p>
     </div>
     <div className="insights-g-sb-card">
      <div className="insights-g-sb-card-head"><strong>从助手导入</strong><button type="button" className="insights-link-btn" onClick={()=>setPicker({})}>选择成果</button></div>
      <p>从已发布的助手结构化成果中核对依据并导入发现。</p>
     </div>
    </>}
    {inspectorTab==="log"&&<>
     <div className="insights-g-sb-label">当前发现的版本与溯源</div>
     {detailReadable&&activeDetail?<div className="insights-g-sb-card">
      <strong>{findingPreview(activeDetail.snapshot!.text).title}</strong>
      <label className="insights-revisions insights-g-sb-rev"><span>内容版本</span><select aria-label="边栏内容版本" value={detailRevision} onChange={e=>void data.open(activeDetail.id,Number(e.target.value)).catch(err=>setSidebarError(String(err)))}>{Array.from({length:activeDetail.headRevision},(_,i)=>i+1).reverse().map(n=><option key={n} value={n}>v{n}{n===activeDetail.headRevision?"（当前）":""}</option>)}</select></label>
      {!detailCurrent&&<button type="button" className="insights-link-btn" onClick={()=>void data.open(activeDetail.id).catch(err=>setSidebarError(String(err)))}>切换至当前版本</button>}
      <dl className="insights-provenance">
       <dt>原事项</dt><dd>{activeDetail.workTitle??"原事项"}</dd>
       <dt>当前内容</dt><dd>版本 {detailRevision} / {activeDetail.headRevision}</dd>
       <dt>行修订</dt><dd>{activeDetail.rowRevision}</dd>
       <dt>出处状态</dt><dd>{validityNames[activeDetail.validity]}</dd>
       <dt>发现生成时间</dt><dd><time dateTime={new Date(activeDetail.snapshot!.origin.generatedAt).toISOString()}>{time(activeDetail.snapshot!.origin.generatedAt)}</time></dd>
       <dt>本地观察时间</dt><dd>{detailObservedAt!==null?<time dateTime={new Date(detailObservedAt).toISOString()}>{time(detailObservedAt)}</time>:"未记录"}</dd>
       {detailObservationChanges.length>0&&<><dt>观察到的变化</dt><dd>{detailObservationChanges.join("、")}</dd></>}
      </dl>
      <InsightMethods entries={activeDetail.snapshot!.methodDependencies}/>
      {activeDetail.snapshot!.reviewOutcome&&<section><h4>与版本 {activeDetail.snapshot!.reviewOutcome.previousRevision} 的对照</h4><ReactMarkdown skipHtml allowedElements={["p","strong","em","code","br","ul","ol","li","blockquote"]} unwrapDisallowed>{activeDetail.snapshot!.reviewOutcome.comparison}</ReactMarkdown></section>}
      {!!activeDetail.events?.length&&<ol className="insights-g-sb-events">{activeDetail.events.slice(-6).reverse().map(ev=><li key={ev.id}><span>{ev.restricted?"受限修订":ev.body?.text??eventLabel(ev)}</span><time>{time(ev.createdAt)}</time></li>)}</ol>}
     </div>:<div className="insights-g-sb-card"><p>{activeDetail?"来源不可用或正在核对权限，历史与依据已隐藏。":"打开左侧任意一条发现后，可在此查看该条发现的版本演变、观察记录与事件历史。"}</p></div>}
     <div className="insights-g-sb-card">
      <div className="insights-g-sb-card-head"><strong>跨发现处理记录</strong><button type="button" className="insights-link-btn" onClick={()=>{closeDesktopInspector(false);navigate("history");}}>查看全部</button></div>
      <p>追踪所有发现的状态变更、修订与来源核对记录。</p>
     </div>
    </>}
   </div>
  </aside></>;})()}
  {scopeSettings&&<InsightScopeSettingsDialog suggestedFinding={scopeFinding ?? undefined} onFindingReady={()=>{const targetFinding=scopeFinding;const trigger=findingTrigger.current;const pending=pendingFindingQuestion.current;setScopeSettings(false);setScopeFinding(null);pendingFindingQuestion.current=null;findingTrigger.current=null;
   if(!targetFinding||!trigger)return;
   const current=data.items.find(row=>row.id===targetFinding.id);
   if(current?.snapshot&&!current.checking&&current.validity==="available"&&current.headRevision===targetFinding.headRevision){
    const promise=pending?.submit?galleryAssistant.sendForFinding(pending.text,current,trigger):galleryAssistant.ask(pending?.text??"",current,trigger);
    void promise.then(ok=>{if(ok&&pending?.submit)setComposerPrefill(prev=>({text:"",key:(prev?.key??0)+1,focus:false}));});
   }}} existingWork={section==="ask"&&hasQuestionSession} onClose={()=>{setScopeFinding(null);pendingFindingQuestion.current=null;findingTrigger.current=null;setScopeSettings(false);}}/>}
  {decisions&&<InsightDialog title="决定与条件" wide onClose={()=>setDecisions(false)}><InsightNotebookWorkspace generation={data.generation} kind="decision" query="" onOpenWork={openWork}/></InsightDialog>}
  {snooze&&<InsightDialog title="什么时候再看？" onClose={()=>setSnooze(null)}><p className="insights-dialog-intro">稍后只控制这条发现出现的时间，不改变事实判断或原任务。</p><div className="insights-picker-body"><div className="insights-detail-actions">{[["两小时后",2],["明天此时",24],["一周后",168]].map(([name,h])=><button type="button" key={name} onClick={()=>setSnoozeDate(localDate(Number(h)))}>{name}</button>)}</div><label>明确的稍后时间<input type="datetime-local" value={snoozeDate} onChange={e=>setSnoozeDate(e.target.value)}/></label><p>到期后，在下一次打开面板时回到待关注。关闭期间不发送提醒。</p></div>{data.error&&<p role="alert">{data.error}</p>}<footer><button type="button" onClick={()=>setSnooze(null)}>取消</button><button type="button" disabled={data.busy||!snoozeDate||!Number.isFinite(new Date(snoozeDate).getTime())||new Date(snoozeDate).getTime()<=Date.now()} onClick={()=>void data.change(snooze,"insightStatus",{state:"later",snoozeUntil:new Date(snoozeDate).getTime()}).then(()=>setSnooze(null)).catch(()=>undefined)}>保存稍后时间</button></footer></InsightDialog>}
  {discovery&&<InsightDialog title="从当前事情，发现联系与变化" wide onClose={()=>setDiscovery(null)}><InsightDiscovery key={discovery.target?.id??"new"} data={data} target={discovery.target} onOpenWork={openWork} onView={item=>{setDiscovery(null);void data.open(item.id);}}/></InsightDialog>}
  {recall&&<InsightDialog title="寻找旧知识" onClose={()=>setRecall(false)}><InsightRecall data={data} onOpenWork={openWork}/></InsightDialog>}
  {inlinePromoteMemory&&<InsightPromoteMemoryDialog insightId={inlinePromoteMemory.finding.id} insightRevision={inlinePromoteMemory.finding.rowRevision} initialTitle={inlinePromoteMemory.text.slice(0,48)} initialBody={inlinePromoteMemory.text} sourceLabel={inlinePromoteMemory.finding.workTitle||inlinePromoteMemory.finding.id} onClose={()=>setInlinePromoteMemory(null)} onSaved={message=>{setInlinePromoteMemory(null);setTriageToast({id:Date.now(),message});}} onCancelled={message=>{setInlinePromoteMemory(null);if(message)setTriageToast({id:Date.now(),message});}}/>}
  {shortcutsOpen&&<InsightDialog title="键盘快捷键" onClose={()=>setShortcutsOpen(false)}><div className="insights-shortcuts-list"><div><span>上下切换发现</span><kbd>J / K</kbd></div><div><span>标为「知道了」并切下一条</span><kbd>E</kbd></div><div><span>聚焦顶部搜索（无结果回车问助手）</span><kbd>/</kbd></div><div><span>展开或收起右侧洞察边栏</span><kbd>]</kbd></div><div><span>在标签栏内左右切换</span><kbd>← / →</kbd></div><div><span>打开快捷键说明</span><kbd>?</kbd></div><div><span>收起弹层、边栏或返回</span><kbd>Esc</kbd></div></div><footer><button type="button" className="insights-primary" onClick={()=>setShortcutsOpen(false)}>知道了</button></footer></InsightDialog>}
  {picker&&<ResultPicker key={picker.target?.id??"import"} data={data} target={picker.target} onClose={()=>setPicker(null)} onOpenWork={openWork}/>}
 </section>;
}
