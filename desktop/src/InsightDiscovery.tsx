import {useEffect,useRef,useState,type ReactNode} from "react";
import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {ArrowLeft,ArrowRight,BookOpen,Brain,Check,CheckCircle2,GitBranch,Plus,RefreshCw,TriangleAlert} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {renderableCraftMarkdown} from "./CraftDisplayMarkdown";
import {AgentMaterials,materialKey,type AgentMaterial} from "./AgentMaterials";
import {canRunMode,lifecycleRequest,type Lifecycle} from "./AgentLifecycle";
import {getCodexAccountSnapshot,refreshCodexAccounts} from "./CodexAccounts";
import {userProfileStorage} from "./UserProfileStorage";
import type {Insight,InsightCandidates,InsightCandidate,InsightSource} from "./InsightTypes";
import type {useInsights} from "./useInsights";
import {InsightMethods,InsightSharedMemory} from "./InsightMethods";
import {findingSections,InsightFindingText} from "./InsightFindingText";
import {findingCommand,QuestionCitations,QuestionDialog,InsightQuestionComposer,type FindingCommand,type InsightQuestionIntent} from "./InsightQuestionComposer";
export type {InsightQuestionIntent} from "./InsightQuestionComposer";
import {InsightInlineHistory} from "./InsightInlineHistory";
import {InsightHistoryLookup} from "./InsightHistoryLookup";
import {InsightScopeSettingsDialog,insightScopeLabel,manualDiscoveryScope,selectedSearchScope,useInsightSelection,type InsightSearchScope} from "./InsightSearchScope";
import {insightSourceChanged} from "./InsightTypes";
import {runtimeCapabilities} from "./RuntimePlatform";
import "./InsightDiscovery.css";

const call=<T,>(args:Record<string,unknown>)=>invoke<T>("agent_investigation",{args});
const LAST="hub.insights.discovery.last.v1",PENDING="hub.insights.discovery.prepare.v1";
const shortcutQuestion="从所选资料出发，查查它和我正在做的事有什么值得知道的联系。自己决定还需要查什么，没有值得提醒的发现就结束。";
type Discovery={workId:string;workRevision:number;config:{question:string;targetInsightId?:string;targetRevision?:number;previousText:string;searchScope?:InsightSearchScope};sources:{title:string;path:string;locator:unknown;version:unknown}[];results:InsightCandidates|null;discoveryOutcome?:"found"|"noFinding"|"incomplete"|null};
type Status={work:{id:string;revision:number;state:string;report?:{summary:string;prose?:{markdown:string}}|null};runActive?:boolean;run?:{error?:string}|null;lifecycle?:Lifecycle;assistantOptions?:{model?:{provider?:string}};modelSelection?:{provider?:string}};
function topicFromResult(bundle:Discovery,status:Status,pointer?:string){
 const {workId,config,results,discoveryOutcome}=bundle;
 if(!workId||results?.origin.workId!==workId||status.work.id!==workId||bundle.workRevision!==status.work.revision||status.runActive||status.lifecycle?.activeRunId||status.run?.error)return;
 const title=config.question===shortcutQuestion?bundle.sources.map(s=>s.title).join("、"):config.question?.trim();
 if(!title)return;
 if(discoveryOutcome==="noFinding"&&!pointer&&!results.candidates.length&&status.work.report)
  return {workId,title,body:status.work.report.summary};
 if(pointer&&(!discoveryOutcome||discoveryOutcome==="found")){
  const candidate=results.candidates.find(c=>c.findingPointer===pointer&&c.eligibility==="verifiedSources");
  if(candidate?.text)return {workId,title,body:findingSections(candidate.text).body||candidate.text};
 }
}
export async function startDiscoveryRun(id:string,status:Status,mode:"quick"|"observe"="quick"){
 if(!status.lifecycle||!canRunMode(status.lifecycle,"quick"))throw Error("当前分析不能开始，请查看原分析的额度或待处理结果");
 let codexScopeId:string|undefined;
 if((status.assistantOptions?.model?.provider??status.modelSelection?.provider??"codex")==="codex"){
  if(!getCodexAccountSnapshot().loaded||getCodexAccountSnapshot().loading)await refreshCodexAccounts();
  codexScopeId=getCodexAccountSnapshot().current?.scopeId;if(!codexScopeId)throw Error("当前 Codex 账号不可用，请在助手设置中刷新登录状态");
 }
 if(status.lifecycle.requiresExplicitResume&&!status.lifecycle.canResume)throw Error("这次分析还有待核对结果，请先打开原分析处理");
 await call({action:status.lifecycle.requiresExplicitResume?"resume":"respond",id,mode,...(status.lifecycle.requiresExplicitResume?lifecycleRequest(status.lifecycle,crypto.randomUUID()):{}),...(codexScopeId?{codexScopeId}:{})});
}
export type QuestionSessionControls = {
 onTrackTopic?:(draft:{title:string;workId:string;body?:string})=>void;
 onSessionStateChange?:(hasSession:boolean)=>void;
 onBusyChange?:(busy:boolean)=>void;
 scopeRequest?:number;
};
type DiscoveryProps = QuestionSessionControls & {
 data:ReturnType<typeof useInsights>; target?:Insight; intent?:InsightQuestionIntent; shortcuts?:ReactNode;
 onOpenWork:(id:string)=>void; onView:(item:Insight)=>void; onShowFollowedChanges?:()=>void; onDraftChange?:(draft:InsightQuestionIntent)=>void;
};
export function InsightDiscovery({data,target,intent,shortcuts,onOpenWork,onView,onShowFollowedChanges,onDraftChange,onTrackTopic,onSessionStateChange,onBusyChange,scopeRequest}:DiscoveryProps){
 const [id,setId]=useState(target?.workId??(intent?"":userProfileStorage.getItem(LAST)??""));
 const [question,setQuestion]=useState(intent?.question??(target?"这些新记录是否影响原判断？请说明应该维持还是调整，以及依据。":""));
 const [materials,setMaterials]=useState<AgentMaterial[]>(intent?.materials??[]),[bundle,setBundle]=useState<Discovery|null>(null),[status,setStatus]=useState<Status|null>(null);
 const selection=useInsightSelection();
 const [loadedScope,setLoadedScope]=useState<{workId:string;scope?:InsightSearchScope}>();
 const activeSearch=id
  ? (bundle?.workId===id ? bundle.config.searchScope : loadedScope?.workId===id ? loadedScope.scope : undefined)
  : selection ? selectedSearchScope(selection) : undefined;
 const draftListener=useRef(onDraftChange);draftListener.current=onDraftChange;
 useEffect(()=>{draftListener.current?.({question,materials});},[question,materials]);
 const [selecting,setSelecting]=useState(false),[notice,setNotice]=useState(""),[choice,setChoice]=useState<{command:FindingCommand;delivery:string}|null>(null);
 const [scopeOpen,setScopeOpen]=useState(false),[restoredWork,setRestoredWork]=useState("");
 const inputRef=useRef<HTMLTextAreaElement>(null), resultHeading=useRef<HTMLHeadingElement>(null);
 const sourceTrigger=useRef<HTMLElement|null>(null), sourceBack=useRef<HTMLButtonElement>(null);
 const [showShortcutQuestion,setShowShortcutQuestion]=useState(false);
 const [deferredShortcut,setDeferredShortcut]=useState(false);
 const consumedShortcut=useRef<string | undefined>(undefined);
 const shortcutView=!!intent?.launchKey&&!showShortcutQuestion;
 const [inherited,setInherited]=useState<{title:string;locator:unknown;sourcePath:string}[]>([]);
 const [activity,setActivity]=useState<"run"|"restore"|"save"|"track"|null>(null),[error,setError]=useState(""),[source,setSource]=useState<InsightSource["excerpt"]|null>(null);
 const busy=activity!==null;
 const [saved,setSaved]=useState<Record<string,Insight>>({}),[targetItem,setTargetItem]=useState(target);
 const [pendingPreparation,setPendingPreparation]=useState(false),[previewing,setPreviewing]=useState(false),[showAll,setShowAll]=useState(false);
 const [useMemory,setUseMemory]=useState(false),[memoryProjectId,setMemoryProjectId]=useState(""),[memoryProjects,setMemoryProjects]=useState<{id:string;name:string}[]>([]),[memoryLoaded,setMemoryLoaded]=useState(false);
 const alive=useRef(true),request=useRef(0),locked=useRef(false),pending=useRef<Record<string,unknown>|null>(null),currentId=useRef(id);
 const restoreQuestion=useRef(!target&&!intent);
 const currentTarget=useRef(targetItem);currentTarget.current=targetItem;
 const openSource=useRef({source,previewing});openSource.current={source,previewing};
 const scope=useRef<string[]>([]),readingLibrary=useRef<string|undefined>(undefined);scope.current=[...(activeSearch?.libraryIds??[]),...(activeSearch?.notePages?.map(n=>n.libraryId)??[]),...materials.map(m=>m.locator.libraryId),...inherited.map(s=>(s.locator as {libraryId?:string})?.libraryId)].filter((id):id is string=>typeof id==="string");
 const scopeWork=useRef(""),scopeEpoch=useRef(0);
 currentId.current=id;
 useEffect(()=>{try{pending.current=JSON.parse(userProfileStorage.getItem(PENDING)||"null");setPendingPreparation(!!pending.current);}catch{}},[]);
 async function refresh(workId:string){
  const ticket=++request.current;
  try{
   const [next,work]=await Promise.all([call<Discovery>({action:"insightDiscoveryRead",id:workId}),call<Status>({action:"status",id:workId})]);
   const targetId=currentTarget.current?.id??next.config.targetInsightId;
   const restored=targetId?await call<Insight>({action:"insightDetail",insightId:targetId}):null;
   if(!alive.current||currentId.current!==workId||ticket!==request.current)return;
   const currentBundle=targetId&&next.config.targetInsightId!==targetId?null:next;
   scopeWork.current=workId;setLoadedScope({workId,scope:next.config.searchScope});setBundle(currentBundle);setStatus(work);if(restored)setTargetItem(restored);setInherited(next.sources.map(s=>({title:s.title,locator:s.locator,sourcePath:s.path})));if(restoreQuestion.current){setQuestion(next.config.question);restoreQuestion.current=false;}setError("");
   if(currentBundle)return {bundle:currentBundle,status:work,target:restored};
  }catch(e){if(alive.current&&ticket===request.current){scopeWork.current="";setBundle(null);setSource(null);setStatus(null);setInherited([]);setTargetItem(old=>old?{...old,snapshot:undefined}:old);setError(String(e));}}
 }
 useEffect(()=>{
  alive.current=true;let disposed=false;const stops:(()=>void)[]=[];
  if(id){
   if(target){const epoch=scopeEpoch.current;void Promise.all([call<Status>({action:"status",id}),call<{sources:typeof inherited;searchScope?:InsightSearchScope}>({action:"insightAnalysisScope",id})]).then(([v,s])=>{if(!disposed&&epoch===scopeEpoch.current&&currentId.current===id){scopeWork.current=id;setLoadedScope({workId:id,scope:s.searchScope});setStatus(v);setInherited(s.sources);}},e=>{if(!disposed&&epoch===scopeEpoch.current){setError(String(e));setTargetItem(old=>old?{...old,snapshot:undefined}:old);}});}
   else void refresh(id);
  }
  for(const event of ["library-registry-updated","library-runtime-updated","data-portability-updated","hub-shared-memory-changed"]){void listen(event,e=>{if(disposed||!insightSourceChanged(event,e?.payload,currentId.current&&scopeWork.current!==currentId.current?undefined:[...scope.current,...(readingLibrary.current?[readingLibrary.current]:[])]))return;++request.current;++scopeEpoch.current;scopeWork.current="";readingLibrary.current=undefined;setBundle(null);setSource(null);setStatus(null);setInherited([]);setTargetItem(old=>old?{...old,snapshot:undefined}:old);if(currentId.current)void refresh(currentId.current);}).then(stop=>disposed?stop():stops.push(stop));}
  const focus=()=>{const open=openSource.current;if(open.source)void readSource(open.source,open.source.startChar,open.previewing,true);else if(currentId.current)void refresh(currentId.current);};window.addEventListener("focus",focus);
  return()=>{alive.current=false;disposed=true;++request.current;stops.forEach(stop=>stop());window.removeEventListener("focus",focus);};
 },[]);
 useEffect(()=>{if(!id||(activity!=="run"&&!status?.runActive&&!status?.lifecycle?.activeRunId))return;let stopped=false;let timer:ReturnType<typeof setTimeout>;const poll=async()=>{await refresh(id);if(!stopped)timer=setTimeout(()=>void poll(),2000);};timer=setTimeout(()=>void poll(),2000);return()=>{stopped=true;clearTimeout(timer);};},[id,activity,status?.runActive,status?.lifecycle?.activeRunId]);
 useEffect(()=>setShowAll(false),[bundle?.results?.origin.deliveryRecordId]);
 const running=!!status?.runActive||!!status?.lifecycle?.activeRunId;
 const blocked=busy||running||pendingPreparation||!!data.unresolved;
 useEffect(()=>{onSessionStateChange?.(!!id);},[id,onSessionStateChange]);
 useEffect(()=>{onBusyChange?.(blocked);},[blocked,onBusyChange]);
 useEffect(()=>{if(scopeRequest){setSelecting(false);setScopeOpen(true);}},[scopeRequest]);
 useEffect(()=>{
  if(intent&&!intent.launchKey&&runtimeCapabilities.desktop&&!inputRef.current?.closest("[hidden]"))inputRef.current?.focus({preventScroll:true});
 },[]);
 useEffect(()=>{
  const key=intent?.launchKey;
  if(!key||consumedShortcut.current===key||!intent.materials?.length||data.unresolved)return;
  consumedShortcut.current=key;
  if(pending.current && pending.current.operationId!==key){
   setDeferredShortcut(true);return;
  }
  void start(undefined,key);
 },[intent?.launchKey,data.unresolved,deferredShortcut]);
 async function start(nextTarget=targetItem,launchKey?:string){
  if(locked.current||data.unresolved)return;locked.current=true;setActivity("run");setError("");setRestoredWork("");setSource(null);
  try{
   const q=question.trim()||shortcutQuestion;
   const workId=nextTarget?.workId??id;
   const current=workId?await call<Status>({action:"status",id:workId}):null;
   const searchOptions:{searchScope?:InsightSearchScope;scopePolicy?:"workspace"}=workId?{}:manualDiscoveryScope();
   const {searchScope}=searchOptions;
   if(!workId&&JSON.stringify(searchScope)!==JSON.stringify(activeSearch))throw Error("资料范围已更新，请核对后再开始。");
   if(!workId){
    const combinedNotes=new Set([...(searchScope?.notePages?.map(materialKey)??[]),...materials.map(m=>materialKey(m.locator))]);
    if(combinedNotes.size+(searchScope?.readingItemKeys?.length??0)>32)throw Error("单独选择的笔记和阅读条目合计最多 32 份。");
   }
   const args={action:"insightDiscoveryPrepare",id:workId,expectedRevision:current?.work.revision,question:q,notes:materials.map(m=>m.locator),...searchOptions,...(nextTarget?{targetInsightId:nextTarget.id,targetRevision:nextTarget.rowRevision}:{})};
   const old=pending.current;const {operationId:_,expectedRevision:__,...oldRequest}=old??{};const {expectedRevision:___,...identity}=args;
   if(old&&JSON.stringify(oldRequest)!==JSON.stringify(identity))throw Error("请先核对上次准备的结果，再开始不同的分析");
   if(!old)pending.current={...args,operationId:launchKey??crypto.randomUUID()};
   userProfileStorage.setItem(PENDING,JSON.stringify(pending.current));
   if(nextTarget)setTargetItem(nextTarget);
   setPendingPreparation(true);await completePreparation();
  }catch(e){if(alive.current)setError(String(e));}finally{locked.current=false;if(alive.current)setActivity(null);}
 }
 function launchDeferredShortcut(){
  if(busy||running||pending.current||!intent?.materials?.length)return;
  fresh();setMaterials(intent.materials);setQuestion(intent.question??"");
  consumedShortcut.current=undefined;setShowShortcutQuestion(false);setDeferredShortcut(false);setSelecting(false);setChoice(null);setNotice("");
 }
 function releasePreparation(operationId:unknown){
  if(pending.current?.operationId!==operationId)return;
  const stored=JSON.parse(userProfileStorage.getItem(PENDING)||"null");
  if(stored?.operationId===operationId)userProfileStorage.removeItem(PENDING);
  pending.current=null;setPendingPreparation(false);
 }
 async function completePreparation(){
  const request=pending.current;
  if(!request)return;
  let prepared:Discovery|{prepareState:"superseded"|"committedUnavailable";workId:string}|{prepareState:"conflict"};
  try{prepared=await call<typeof prepared>(request);}
  catch(error){
   if(!alive.current)return;
   const message=error instanceof Error?error.message:String(error);
   const rejected="INSIGHT_PREPARE_REJECTED: ";
   if(!message.startsWith(rejected))throw error;
   releasePreparation(request.operationId);
   throw Error(message.slice(rejected.length));
  }
  if(!alive.current)return;
  if("prepareState" in prepared){
   releasePreparation(request.operationId);
   if(prepared.prepareState==="conflict")throw Error("上次请求与当前草稿不一致，请重新开始。");
   fresh();currentId.current=prepared.workId;setId(prepared.workId);userProfileStorage.setItem(LAST,prepared.workId);
   if(prepared.prepareState==="committedUnavailable")throw Error("这次调查的资料权限已改变，请按当前范围开始新的调查。");
   await refresh(prepared.workId);
   return;
  }
  ++scopeEpoch.current;scopeWork.current="";currentId.current=prepared.workId;setId(prepared.workId);setBundle(prepared);setMaterials([]);setSaved({});
  setInherited(prepared.sources.map(s=>({title:s.title,locator:s.locator,sourcePath:s.path})));
  if(intent){setQuestion("");setSelecting(false);setNotice("");setChoice(null);}
  userProfileStorage.setItem(LAST,prepared.workId);releasePreparation(request.operationId);
  if(!prepared.results)await run(prepared.workId,request.operationId===intent?.launchKey);else await refresh(prepared.workId);
 }
 async function toggleMemory(enabled:boolean){
  setUseMemory(enabled);
  if(enabled&&!memoryLoaded){
   try{
    const view=await invoke<{projects?:{id:string;name:string}[]}>("shared_memory",{args:{action:"status",prepareRuntime:false}});
    if(alive.current){setMemoryProjects(Array.isArray(view?.projects)?view.projects:[]);setMemoryLoaded(true);}
   }catch(e){if(alive.current)setError(String(e));}
  }
 }
 async function run(workId:string,fromShortcut=false){
  const value=await call<Status>({action:"status",id:workId});if(alive.current)setStatus(value);
  if(value.runActive||value.lifecycle?.activeRunId)return;
  if(fromShortcut&&(value.lifecycle?.runsUsed??0)>0){await refresh(workId);return;}
  if(useMemory){
   await invoke("shared_memory",{args:{action:"selectScope",workId,projectId:memoryProjectId,enabled:true,prepareRuntime:false}});
  }
  await startDiscoveryRun(workId,value);await refresh(workId);
 }
 async function readSource(value:{locator:unknown;version?:unknown;startChar?:number},startChar=value.startChar??0,preview=false,recheck=false){
  if(!recheck&&!source&&document.activeElement instanceof HTMLElement)sourceTrigger.current=document.activeElement;
  const ticket=++request.current;readingLibrary.current=(value.locator as {libraryId?:string})?.libraryId;if(!recheck)setSource(null);setPreviewing(preview);
  try{const result=await call<InsightSource["excerpt"]>({action:preview?"insightDiscoveryPreview":"insightDiscoverySource",id:currentId.current,locator:value.locator,version:value.version,startChar});if(alive.current&&ticket===request.current)setSource(result);}catch(e){if(alive.current&&ticket===request.current){scopeWork.current="";setSource(null);setBundle(null);setStatus(null);setInherited([]);setTargetItem(old=>old?{...old,snapshot:undefined}:old);setError(String(e));}}
 }
 async function save(candidate:InsightCandidate,outcome?:"maintain"|"revise"){
  if(!bundle?.results||candidate.eligibility!=="verifiedSources"||locked.current||data.unresolved||running)return;
  if(savedFindings[candidate.findingPointer]){setNotice("这份成果已经保留，无需重复保存。");return;}
  if(targetItem&&bundle.config.targetRevision!=null&&bundle.config.targetRevision!==targetItem.rowRevision){
   setError("原判断已更新，请重新核对后再保存。");return;
  }
  locked.current=true;setActivity("save");setError("");
  try{
   const result=await data.saveCandidate(bundle.results.origin,candidate,targetItem,[],bundle.results.contextOptions?.map(v=>v.evidenceId)??[],outcome);
   if(alive.current){setSaved(old=>({...old,[candidate.findingPointer]:result.item}));if(targetItem)setTargetItem(result.item);
    if(intent){setQuestion("");setChoice(null);setNotice(result.existingOrigin||result.replayed?`这份成果此前已保留（沿用原记录 v${result.item.headRevision}，未重复写入）。`:`已保存到这条发现的 v${result.item.headRevision}。`);}}
  }catch(e){if(alive.current)setError(String(e));}finally{locked.current=false;if(alive.current)setActivity(null);}
 }
 function fresh(){++request.current;++scopeEpoch.current;scopeWork.current="";readingLibrary.current=undefined;currentId.current="";setId("");setTargetItem(undefined);setBundle(null);setStatus(null);setInherited([]);setMaterials([]);setQuestion("");setSource(null);setSaved({});if(!intent)userProfileStorage.removeItem(LAST);setError("");}
 const investigating=running||activity==="run";
 const results=investigating||status?.run?.error?null:bundle?.results;
 const savedFindings={...saved};
 if(intent&&results)for(const item of data.items??[]){
  const snapshot=item.snapshot;
  if(item.checking||item.validity==="unavailable"||!snapshot||item.workId!==results.origin.workId||
     snapshot.origin.deliveryRecordId!==results.origin.deliveryRecordId||snapshot.origin.deliveryHash!==results.origin.deliveryHash)continue;
  if("findingPointer" in snapshot&&typeof snapshot.findingPointer==="string")savedFindings[snapshot.findingPointer]=item;
 }
 const lastWork=intent&&!targetItem&&!intent.launchKey&&!intent.question&&!intent.materials?.length&&!id&&!materials.length&&!question.trim()?userProfileStorage.getItem(LAST):null;
 const [readableLast,setReadableLast]=useState("");
 useEffect(()=>{
  let live=true;
  if(lastWork&&!pending.current)void call<Discovery>({action:"insightDiscoveryRead",id:lastWork}).then(value=>{
   if(live)setReadableLast(value.workId===lastWork?lastWork:"");
  },()=>{if(live)setReadableLast("");});
  return ()=>{live=false;};
 },[lastWork,pendingPreparation,data.generation]);
 async function resumeLast(workId:string){
  if(locked.current||busy||running)return;
  locked.current=true;setActivity("restore");setError("");currentId.current=workId;setId(workId);
  try{if(await refresh(workId))setRestoredWork(workId);}finally{locked.current=false;if(alive.current)setActivity(null);}
 }
 const reviewing=!!bundle?.config.targetInsightId;
 const memoryNeedsReview=targetItem?.canRevise||targetItem?.reasons?.some(reason=>reason.active&&reason.kind==="sharedMemoryChanged");
 const targetReadable=targetItem?.snapshot&&!targetItem.checking&&targetItem.validity!=="unavailable";
 const previousText=targetItem?(targetReadable?(bundle?.config.previousText||targetItem.snapshot!.text):"当前来源不可访问"):undefined;
 const comparisonText=intent&&previousText?(findingSections(previousText).body||previousText):previousText;
 const eligible=results?.candidates.filter(candidate=>candidate.eligibility==="verifiedSources")??[];
 function chooseCommand(command:FindingCommand,candidate:InsightCandidate){
  if(!results||candidate.eligibility!=="verifiedSources")return;
  if(savedFindings[candidate.findingPointer]){setNotice("这份成果已经保留，无需重复保存。");setQuestion("");setChoice(null);return;}
  if(reviewing&&command==="keep"){
   setNotice("要保留原判断，还是采用本次结果？请选择「维持原判断并留记录」或「采用这次修订」。");
   setChoice(null);return;
  }
  if(command!=="keep"&&!reviewing){setNotice("当前没有要更新的原判断。可以先保留本次发现，或回到一条已保存发现核对变化。");return;}
  void save(candidate,reviewing?(command==="maintain"?"maintain":"revise"):undefined);
 }
 function submitQuestion(){
  if(busy||running||locked.current||!question.trim())return;
  setNotice("");setChoice(null);setError("");
  if(onShowFollowedChanges&&question.trim()==="/关注"){
   setQuestion("");onShowFollowedChanges();return;
  }
  const command=findingCommand(question);
  if(command){
   if(!eligible.length){setNotice("还没有可以保存的核对结果。请先结合资料提问。");return;}
   if(eligible.length>1){setChoice({command,delivery:results!.origin.deliveryRecordId});setNotice("本次有多条发现，请选择要处理的一条。");return;}
   chooseCommand(command,eligible[0]);return;
  }
  const retained=Object.values(savedFindings);
  void start(targetItem??(retained.length===1?retained[0]:undefined));
 }
 function follow(item:Insight){setShowShortcutQuestion(true);setSelecting(false);setNotice("");setChoice(null);setTargetItem(item);setBundle(null);setSaved({});setMaterials([]);setQuestion("这些后续记录是否影响原判断？请说明维持还是调整，以及依据。");}
 const seedSources=bundle?.sources??(deferredShortcut||id?[]:intent?.materials??[]);
 const seedTitle=(shortcutView||bundle?.config.question===shortcutQuestion)?seedSources.map(s=>s.title).join("、"):"";
 const canTrack=!!onTrackTopic&&!blocked&&!error&&(!targetItem||!!targetReadable);
 function trackButton(pointer?:string){
  if(!canTrack||!bundle||!status||!topicFromResult(bundle,status,pointer))return null;
  const origin=bundle.results!.origin;
  return <button type="button" onClick={async()=>{
   if(locked.current)return;
   locked.current=true;setActivity("track");
   try{
    const current=await refresh(bundle.workId);
    if(!current)return;
    const updated=current.bundle.results?.origin;
    const readable=!current.target||(current.target.snapshot&&!current.target.checking&&current.target.validity!=="unavailable");
    const draft=readable&&updated?.deliveryRecordId===origin.deliveryRecordId&&updated.deliveryHash===origin.deliveryHash
     ? topicFromResult(current.bundle,current.status,pointer):undefined;
    if(draft)onTrackTopic?.(draft);
    else setNotice("本次成果或来源状态已变化，请先查看最新结果。");
   }finally{locked.current=false;if(alive.current)setActivity(null);}
  }}>转为持续留意</button>;
 }
 const lastDelivery=results?.origin.deliveryRecordId;
 useEffect(()=>{
  if(intent&&lastDelivery&&!resultHeading.current?.closest("[hidden]"))resultHeading.current?.focus({preventScroll:true});
 },[lastDelivery]);
 useEffect(()=>{if(source)sourceBack.current?.focus({preventScroll:true});},[!!source]);
 function openMaterials(){
  setShowShortcutQuestion(true);setSelecting(true);
 }
 function closeMaterials(){
  if(readingLibrary.current)++request.current;
  readingLibrary.current=undefined;setSelecting(false);setSource(null);
 }
 function beginWithNewScope(){
  const draftQuestion=question.trim()||(bundle?.config.question===shortcutQuestion?"":bundle?.config.question??"");
  fresh();setQuestion(draftQuestion);setMaterials(materials);setShowShortcutQuestion(true);setUseMemory(false);setMemoryProjectId("");setRestoredWork("");setNotice("");setChoice(null);setScopeOpen(true);
 }
 async function retryCurrentRun(){
  const current=await refresh(id);
  if(current&&!current.bundle.results&&!current.status.runActive&&!current.status.lifecycle?.activeRunId)await run(id);
 }
 async function retry(action:()=>Promise<void>){
  if(locked.current||running||data.unresolved)return;
  locked.current=true;setActivity("run");setError("");setRestoredWork("");
  try{await action();}catch(e){if(alive.current)setError(String(e));}finally{locked.current=false;if(alive.current)setActivity(null);}
 }
 const report=results&&bundle&&status&&bundle.workId===status.work.id&&bundle.workRevision===status.work.revision
  &&results.candidates.every(c=>c.eligibility==="verifiedSources")?status.work.report:null;
 const noFinding=bundle?.discoveryOutcome==="noFinding"&&results?.candidates.length===0&&!!report;
 const incomplete=bundle?.discoveryOutcome==="incomplete";
 const problem=error||status?.run?.error;
 const retryable=!!bundle&&!results&&!!status?.lifecycle&&canRunMode(status.lifecycle,"quick")&&(!status.lifecycle.requiresExplicitResume||status.lifecycle.canResume);
 function closeSource(){
  ++request.current;readingLibrary.current=undefined;setSource(null);
  requestAnimationFrame(()=>sourceTrigger.current?.focus({preventScroll:true}));
 }
 const sourceView=source&&<section className="idd-source"><button ref={sourceBack} type="button" onClick={closeSource}> <ArrowLeft size={14}/>返回发现</button><h3>{source.title}</h3><p className="insights-muted">{source.sourcePath} · 第{source.startChar+1}–{source.endChar} / {source.totalChars}字符</p><div className="idd-source-text"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{img:({alt})=><span>［图片：{alt||"未读取"}］</span>,a:({children})=><span>{children}</span>}}>{source.facts?.provider==="craft"?renderableCraftMarkdown(source.content):source.content}</ReactMarkdown></div>{(source.facts?.unreadImageCount??0)>0&&<p className="insights-muted">以下为读取的文字；图片内容未读取，图片访问地址已省略。</p>}<details><summary>{(source.facts?.unreadImageCount??0)>0?"核对本次读取的文字":"逐字核对原文"}</summary><blockquote>{source.content}</blockquote></details>{source.startChar>0&&<button type="button" onClick={()=>void readSource(source,0,previewing)}>从头阅读</button>}{source.endChar<source.totalChars&&<button type="button" onClick={()=>void readSource(source,source.endChar,previewing)}>继续读原文</button>}</section>;
 const materialFields=<>
   {!!inherited.length&&<details className="idd-scope"><summary>继续使用的 {inherited.length} 份资料</summary>{inherited.map((s,i)=><p key={i}>{s.title}<small> · {s.sourcePath}</small></p>)}</details>}
   <details className="idd-materials" open={intent?true:undefined}><summary>{id?"加入后续本地记录":"添加笔记线索"}{materials.length?` · 已选 ${materials.length} 份`:""}</summary><AgentMaterials onPreview={note=>void readSource({locator:note.locator},0,true)} description="选中的笔记会作为这次查找的起点。" maxNewNotes={Math.max(0,32-inherited.length-(id?0:(activeSearch?.notePages?.length??0))-(activeSearch?.readingItemKeys?.length??0))} embedded hideFooter selected={materials} retained={inherited.map(s=>s.locator) as AgentMaterial["locator"][]} disabled={busy||running} onChange={setMaterials}/></details>
   <InsightHistoryLookup notes={[...inherited.map(s=>s.locator),...materials.map(s=>s.locator)] as AgentMaterial["locator"][]} disabled={busy||running} onPreview={note=>void readSource(note,0,true)} onAdd={note=>setMaterials(old=>old.some(s=>JSON.stringify(s.locator)===JSON.stringify(note.locator))?old:[...old,note])}/>
   <div className="idd-memory-bar">
    <label><input type="checkbox" disabled={busy||running} checked={useMemory} onChange={e=>void toggleMemory(e.target.checked)}/><Brain size={14}/>参考已确认的长期记忆</label>
    {useMemory&&<select aria-label="洞察参考的记忆项目" disabled={busy||running} value={memoryProjectId} onChange={e=>setMemoryProjectId(e.target.value)}><option value="">仅个人通用</option>{memoryProjects.map(p=><option key={p.id} value={p.id}>个人通用 + {p.name}</option>)}</select>}
    <small>{useMemory?"本次发现将按所选范围只读带入全 Hub 共享记忆，不修改记忆内容":"默认关闭；开启后仅按所选项目隔离带入"}</small>
   </div>
 </>;
 return <div className="insight-discovery-flow">
  {source&&!selecting&&sourceView}
  <div hidden={!!source&&!selecting}>
   {pendingPreparation&&!busy&&<div className="idd-progress" role="status">
    <p>上次准备的结果需要核对。将按原问题和原资料恢复。</p>
    <button type="button" disabled={!!data.unresolved} onClick={()=>void retry(completePreparation)}>核对上次准备并继续</button>
   </div>}
   {id&&!intent&&<button type="button" disabled={blocked} onClick={()=>{fresh();setChoice(null);setNotice("");setSelecting(false);setShowShortcutQuestion(true);}}> <Plus size={14}/>另开始一次发现</button>}
   {deferredShortcut&&!pendingPreparation&&!busy&&!running&&<button type="button" onClick={launchDeferredShortcut}>从「{intent?.materials?.map(m=>m.title).join("、")}」开始新发现</button>}
   {intent&&!shortcutView&&!bundle?.config.question&&!investigating&&activity!=="restore"&&<h2 className="idd-ask-heading">{targetItem?"核对这条判断的新变化":"你想从资料里弄清什么？"}</h2>}
   {bundle?.config.question&&bundle.config.question!==shortcutQuestion&&<h2 ref={resultHeading} tabIndex={-1} className="idd-result-heading" aria-label="本次问题">{bundle.config.question}</h2>}
   {seedTitle&&<h2 ref={bundle?.config.question===shortcutQuestion?resultHeading:undefined} tabIndex={-1} className="idd-result-heading" aria-label="查找起点">{seedTitle}</h2>}
   {restoredWork&&restoredWork===id&&bundle&&<p className="idd-restored" role="status">已恢复上次调查（未重新运行）</p>}
   {!pendingPreparation&&!problem&&id&&(bundle||loadedScope?.workId===id)&&<small className="idd-work-scope">{activeSearch
    ? `本次查找范围 · ${[activeSearch.libraryIds.length?`${activeSearch.libraryIds.length} 个资料库`:"",activeSearch.notePages?.length?`${activeSearch.notePages.length} 篇单篇笔记`:"",activeSearch.readingItemKeys?.length?`${activeSearch.readingItemKeys.length} 条阅读收藏`:""].filter(Boolean).join("、")}`
    : "本次查找范围 · 原事项指定的资料"}</small>}
   {targetItem&&!eligible.length&&<section className="idd-original"><p className="idd-kicker">原判断 · 历史保留</p><ReactMarkdown remarkPlugins={[remarkGfm]} components={{img:()=>null,a:({children})=><span>{children}</span>}}>{previousText}</ReactMarkdown></section>}
   {investigating&&<div className="idd-progress idd-state" role="status"><RefreshCw size={17}/>
    <p>正在查找相关资料并核对原文…</p><button type="button" disabled={!status?.lifecycle||!running} onClick={()=>{if(status?.lifecycle)void call({action:"cancel",id,...lifecycleRequest(status.lifecycle,crypto.randomUUID())}).then(()=>refresh(id)).catch(e=>setError(String(e)));}}>停止本轮</button></div>}
   {activity==="restore"&&<p className="idd-restored" role="status">正在读取上次调查…</p>}
   {problem&&!investigating&&<section className="idd-state idd-failure" role="alert"><TriangleAlert size={18}/><div>
    <h3>{!results?"本次调查未能完成":"本次操作未能完成"}</h3><p>{problem}</p>
    {id&&<div className="idd-state-actions">{retryable?<button type="button" disabled={blocked} onClick={()=>void retry(retryCurrentRun)}>重试本轮调查</button>:<button type="button" onClick={()=>onOpenWork(id)}>打开原分析处理</button>}
    <button type="button" disabled={busy} onClick={()=>void refresh(id)}>核对运行状态</button></div>}
   </div></section>}
   {id&&!investigating&&!busy&&!problem&&!results&&bundle&&<div className="idd-state"><TriangleAlert size={18}/><div><h3>尚无可读取的本轮成果</h3>
    <p>{status?.lifecycle?.reason||"可以核对运行状态，或在原分析中查看进展。"}</p>
    <div className="idd-state-actions"><button type="button" disabled={busy} onClick={()=>void refresh(id)}>核对运行状态</button>
    {retryable?<button type="button" disabled={blocked} onClick={()=>void retry(retryCurrentRun)}>继续本次分析</button>:<button type="button" onClick={()=>onOpenWork(id)}>打开原分析处理</button>}</div></div></div>}
   {results&&<section aria-label="本次发现" className="idd-results">
    {noFinding?<div className="idd-state idd-no-finding"><CheckCircle2 size={19}/><div><h3>已查完，本次没有值得提醒的发现</h3><p>{report?.summary}</p>
     <div className="idd-state-actions">{trackButton()}</div></div></div>
    :incomplete?<div className="idd-state idd-incomplete"><TriangleAlert size={19}/><div><h3>关键资料不足，本次未能查完</h3>
     <p>{report?.summary||"可以补充相关笔记继续核对。扩大资料库范围需要新建提问。"}</p>
     {intent&&<div className="idd-state-actions"><button type="button" disabled={blocked} onClick={openMaterials}>补充线索并继续</button><button type="button" disabled={blocked} onClick={beginWithNewScope}>调整查找范围并新提问</button></div>}</div></div>
    :eligible.length?<p className="idd-kicker">本次发现</p>:<p className="idd-state">{results.reason||"当前没有可读取并保留的发现。请核对来源或查看原分析。"}</p>}
    {(showAll?results.candidates:results.candidates.slice(0,3)).map(candidate=><article className="idd-finding" key={candidate.findingPointer}>{candidate.eligibility!=="verifiedSources"?<p className="insights-muted">{candidate.reason??"此条依据当前不可采用"}</p>:<>
    <InsightFindingText text={candidate.text??""} previous={comparisonText}/>
    {intent&&targetReadable&&targetItem?.snapshot&&bundle?.config.targetRevision===targetItem.rowRevision&&<QuestionCitations items={targetItem.snapshot.sourceCitations} label="原判断依据" onRead={s=>void readSource(s)}/>}
    {intent&&<QuestionCitations items={candidate.sourceCitations??[]} label="本次原文依据" onRead={s=>void readSource(s)}/>}
    {!!results.contextOptions?.length&&<details><summary>本轮共同背景 · {results.contextOptions.length}份</summary>{results.contextOptions.map(c=><button type="button" key={c.evidenceId} onClick={()=>void readSource(c)}>{c.title}</button>)}</details>}<InsightMethods entries={candidate.methodDependencies}/><InsightSharedMemory entries={candidate.sharedMemoryDependencies}/>{!intent&&<div className="idd-evidence">{candidate.sourceCitations?.filter((s,i,all)=>all.findIndex(x=>JSON.stringify([x.excerpt.locator,x.excerpt.version,x.excerpt.startChar,x.excerpt.endChar])===JSON.stringify([s.excerpt.locator,s.excerpt.version,s.excerpt.startChar,s.excerpt.endChar]))===i).map((s,i)=><button key={i} type="button" onClick={()=>void readSource(s.excerpt)}><BookOpen size={14}/>{s.excerpt.title}</button>)}</div>}
    {targetItem&&<p className="insights-muted">维持会保留原判断文字，将本次说明与新依据存入修订历史；采用修订则使用上面的新正文。来源已变化时须先重新核对。</p>}
    {savedFindings[candidate.findingPointer]?<div className="idd-saved" role="status"><Check size={16}/>{reviewing?"本次复核已保存，原历史保留。":"已保留，已进入发现列表。"}<button type="button" onClick={()=>onView(savedFindings[candidate.findingPointer])}>查看历史与纠正</button>{trackButton(candidate.findingPointer)}<button type="button" onClick={()=>follow(savedFindings[candidate.findingPointer])}><GitBranch size={14}/>加入后续记录</button></div>:<footer>{reviewing?<><button type="button" disabled={busy||running||!!data.unresolved||memoryNeedsReview} onClick={()=>chooseCommand("maintain",candidate)}>{intent?"维持原判断并留记录":"维持判断并留记录"}</button><button type="button" className="insights-primary" disabled={busy||running||!!data.unresolved} onClick={()=>chooseCommand("revise",candidate)}>采用这次修订</button></>:<button type="button" className="insights-primary" disabled={busy||running||!!data.unresolved} onClick={()=>chooseCommand("keep",candidate)}><Plus size={15}/>保留这条发现</button>}{trackButton(candidate.findingPointer)}</footer>}
   </>}</article>)}{!showAll&&results.candidates.length>3&&<button type="button" onClick={()=>setShowAll(true)}>再看 {results.candidates.length-3} 条发现</button>}</section>}
   {!investigating&&activity!=="restore"&&(shortcutView?<div className="idd-shortcut">
    {notice&&<p role="status">{notice}</p>}
    {results&&<button type="button" onClick={()=>{setShowShortcutQuestion(true);requestAnimationFrame(()=>inputRef.current?.focus());}}>进一步追问</button>}
    {error&&!deferredShortcut&&!id&&!busy&&!pendingPreparation&&<button type="button" onClick={()=>void start(undefined,intent?.launchKey)}>重试这次发现</button>}
   </div>:intent?<InsightQuestionComposer value={question} setValue={value=>{setQuestion(value);setChoice(null);setNotice("");}}
     inputRef={inputRef} busy={blocked} hasAnswer={!!results} hasTarget={!!targetItem}
     sources={[...inherited.map(s=>s.title),...materials.map(s=>s.title)]} onMaterials={openMaterials}
     scopeLabel={insightScopeLabel(selection)} onScope={id?undefined:()=>setScopeOpen(true)} onSubmit={submitQuestion} message={notice}
     choices={choice&&results?.origin.deliveryRecordId===choice.delivery?eligible:[]}
     onChoose={candidate=>{if(choice)chooseCommand(choice.command,candidate);}}/>:
    <label className="idd-question">{targetItem?"这次要核对什么":"当前关心什么"}<textarea aria-label="发现问题" rows={2} maxLength={1200} disabled={busy||running} value={question} onChange={e=>setQuestion(e.target.value)} placeholder="例如：这些旧经验能怎样帮助目前的工作？也可以留空，开放探索。"/></label>)}
   {intent&&!id&&!shortcutView&&!pendingPreparation&&!busy&&<div className="insight-question-links">
    {lastWork&&readableLast===lastWork&&<button type="button" disabled={blocked} onClick={()=>void resumeLast(lastWork)}>恢复上次调查（不重新运行）</button>}{shortcuts}
   </div>}
   {!intent&&!id&&<button type="button" aria-haspopup="dialog" disabled={blocked} onClick={()=>setScopeOpen(true)}>范围：{insightScopeLabel(selection)}</button>}
   {!intent&&materialFields}
   {!intent&&<div className="idd-start"><p className="insights-muted">给一个问题或选一条线索，洞察会在允许的范围里核对原文。</p><button type="button" className="insights-primary" disabled={busy||running||(!materials.length&&!inherited.length&&!question.trim())||!!data.unresolved} onClick={()=>void start()}>{busy||running?"正在核对…":targetItem?"核对这次变化":id?"结合新记录再发现":"开始发现"}<ArrowRight size={15}/></button></div>}
   {(targetItem||Object.values(saved)[0])&&<InsightInlineHistory item={targetItem??Object.values(saved)[0]} generation={data.generation} onReadSource={s=>void readSource(s)}/>}
   {report&&<details className="idd-answer"><summary>查看完整回答与说明</summary><ReactMarkdown remarkPlugins={[remarkGfm]} components={{img:()=>null,a:({children})=><span>{children}</span>}}>{report.prose?.markdown??report.summary}</ReactMarkdown></details>}
   {id&&<footer className="idd-run-footer"><button type="button" onClick={()=>onOpenWork(id)}>查看原分析与用量<ArrowRight size={14}/></button><button type="button" disabled={busy} onClick={()=>void refresh(id)}>刷新结果</button></footer>}
  </div>
  {selecting&&<QuestionDialog title="添加本次起点线索" onClose={closeMaterials} returnFocus={inputRef} footer={!source&&
   <button type="button" onClick={closeMaterials}>完成选择{materials.length>0?`（${materials.length} 份）`:""}</button>}>
   {sourceView}<div hidden={!!source}>{materialFields}</div>{error&&<p role="alert">{error}</p>}
  </QuestionDialog>}
  {scopeOpen&&<InsightScopeSettingsDialog existingWork={!!id} disabled={blocked} onClose={()=>{
   setScopeOpen(false);requestAnimationFrame(()=>{if(document.activeElement===document.body)inputRef.current?.focus({preventScroll:true});});
  }}/>}
 </div>;
}
