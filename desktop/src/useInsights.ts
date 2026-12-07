import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {canRunMode,lifecycleRequest,type Lifecycle} from "./AgentLifecycle";
import {getCodexAccountSnapshot,refreshCodexAccounts} from "./CodexAccounts";
import {userProfileStorage} from "./UserProfileStorage";
import type {Insight,InsightCandidate,InsightCandidates,InsightDelivery,InsightList,InsightOrigin,InsightSource} from "./InsightTypes";
import type {WorkSummary} from "./AgentConversationHistoryData";
import type {InvestigationLocator} from "./AgentInvestigation";
import {insightSourceChanged} from "./InsightTypes";

const call=<T,>(args:Record<string,unknown>)=>invoke<T>("agent_investigation",{args});
const pendingKey="hub.insights.pending-write.v1";
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
type Result={item:Insight;committed?:boolean;replayed?:boolean;existingOrigin?:boolean;operation?:Record<string,unknown>};
type Pending=Record<string,unknown> & {operationId:string};

function readableInsight(item:Insight):Insight {
 if(!item.checking && item.validity!=="unavailable")return item;
 return {...item,snapshot:undefined,workTitle:undefined,events:undefined,observation:undefined,reasons:[]};
}

// Keep last verified list in process memory across sidebar tab switches so returning
// to Insights never flashes skeleton placeholders. Cleared immediately on any
// library/permission/portability invalidation event.
let sessionItemsCache: { items: Insight[]; nextBefore: InsightList["nextBefore"] } | null = null;

export function resetInsightsSessionCacheForTest() {
 sessionItemsCache = null;
}

export function useInsights(){
 const [items,setItems]=useState<Insight[]>(()=>sessionItemsCache?.items??[]),[detail,setDetail]=useState<Insight|null>(null);
 const [loading,setLoading]=useState(()=>sessionItemsCache===null),[initialized,setInitialized]=useState(()=>sessionItemsCache!==null),[checking,setChecking]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [generation,setGeneration]=useState(0);
 const [more,setMore]=useState<InsightList["nextBefore"]>(()=>sessionItemsCache?.nextBefore??null);
 const [pendingChecked,setPendingChecked]=useState(false);
 const [unresolved,setUnresolved]=useState<Pending|null>(()=>{try{return JSON.parse(userProfileStorage.getItem(pendingKey)||"null") as Pending|null;}catch{return null;}});
 const alive=useRef(true),sequence=useRef(0),accessEpoch=useRef(0),detailSequence=useRef(0),lock=useRef(false),detailId=useRef<string|null>(null),detailRevision=useRef<number|undefined>(undefined);
 detailId.current=detail?.id??null;
 const accept=useCallback((item:Insight)=>{if(!alive.current)return;setItems(old=>{const at=old.findIndex(v=>v.id===item.id);const next=at<0?[item,...old]:old.map(v=>v.id===item.id?item:v);if(sessionItemsCache)sessionItemsCache={...sessionItemsCache,items:next};return next;});setDetail(old=>old?.id===item.id?item:old);},[]);
 const refresh=useCallback(async(append=false)=>{
  const ticket=++sequence.current;setLoading(true);
  const selectedId=detailId.current,detailTicket=detailSequence.current,selectedRevision=detailRevision.current;
  try{
   const [result,detailValue]=await Promise.all([
    call<InsightList>({action:"insightList",...(append&&more?{before:more}:{})}),
    selectedId
     ? call<Insight>({action:"insightDetail",insightId:selectedId,...(selectedRevision?{revision:selectedRevision}:{})})
     : Promise.resolve(null),
   ]);
   if(!alive.current||ticket!==sequence.current)return;
   setItems(old=>{
    const next=append?[...old,...result.items.filter(v=>!old.some(o=>o.id===v.id))]:result.items;
    sessionItemsCache={items:next,nextBefore:result.nextBefore??null};
    return next;
   });
   setMore(result.nextBefore??null);setError("");setInitialized(true);
   if(selectedId&&detailValue&&detailId.current===selectedId&&detailTicket===detailSequence.current)setDetail(detailValue);
  }catch(e){if(alive.current&&ticket===sequence.current){sessionItemsCache=null;setError(message(e));setItems([]);setDetail(old=>old?{...old,snapshot:undefined,events:undefined,observation:undefined,reasons:[],validity:"unavailable",checking:false}:null);}}
  finally{if(alive.current&&ticket===sequence.current){setLoading(false);setChecking(false);}}
 },[more]);
 const refreshRef=useRef(refresh);refreshRef.current=refresh;
 const softRefresh=useCallback(async()=>{
  const ticket=++sequence.current;
  const selectedId=detailId.current,detailTicket=detailSequence.current,selectedRevision=detailRevision.current;
  try{
   const [result,detailValue]=await Promise.all([
    call<InsightList>({action:"insightList"}),
    selectedId
     ? call<Insight>({action:"insightDetail",insightId:selectedId,...(selectedRevision?{revision:selectedRevision}:{})})
     : Promise.resolve(null),
   ]);
   if(!alive.current||ticket!==sequence.current)return;
   sessionItemsCache={items:result.items,nextBefore:result.nextBefore??null};
   setItems(result.items);setMore(result.nextBefore??null);setError("");setInitialized(true);
   if(selectedId&&detailValue&&detailId.current===selectedId&&detailTicket===detailSequence.current)setDetail(detailValue);
  }catch{
   // Seamless background refresh preserves current readable items on transient failure.
  }
 },[]);
 const softRefreshRef=useRef(softRefresh);softRefreshRef.current=softRefresh;
 useEffect(()=>{
  alive.current=true;
  if(sessionItemsCache)void softRefreshRef.current();
  else void refreshRef.current();
  let unlisten:(()=>void)[]=[];let disposed=false;let timer:ReturnType<typeof setTimeout>|undefined;let softTimer:ReturnType<typeof setTimeout>|undefined;
  const invalidate=()=>{sessionItemsCache=null;++accessEpoch.current;++sequence.current;++detailSequence.current;setGeneration(n=>n+1);setChecking(true);setItems(old=>old.map(item=>({...item,snapshot:undefined,workTitle:undefined,events:undefined,observation:undefined,reasons:[],validity:"unavailable",checking:true})));setDetail(old=>old?{...old,snapshot:undefined,events:undefined,observation:undefined,reasons:[],validity:"unavailable",checking:true}:null);clearTimeout(timer);clearTimeout(softTimer);timer=setTimeout(()=>void refreshRef.current(),60);};
  const scheduleSoftRefresh=()=>{clearTimeout(softTimer);softTimer=setTimeout(()=>void softRefreshRef.current(),60);};
  window.addEventListener("focus",scheduleSoftRefresh);
  for(const name of ["library-registry-updated","library-runtime-updated","data-portability-updated","hub-shared-memory-changed"]){void listen<{eventCategory?:string}>(name,event=>{if(disposed||event.payload?.eventCategory==="publicStream"||!insightSourceChanged(name,event.payload))return;invalidate();}).then(stop=>{if(disposed)stop();else unlisten.push(stop);}).catch(()=>{if(!disposed)setError("无法订阅资料变化；请用核对按钮读取当前依据。");});}
  for(const name of ["agent-work-updated","task-list-updated","task-sync-updated"]){void listen<{eventCategory?:string}>(name,event=>{if(disposed||event.payload?.eventCategory==="publicStream"||!insightSourceChanged(name,event.payload))return;scheduleSoftRefresh();}).then(stop=>{if(disposed)stop();else unlisten.push(stop);}).catch(()=>{});}
  const onVisible=()=>{if(document.visibilityState==="visible")scheduleSoftRefresh();};document.addEventListener("visibilitychange",onVisible);
  return()=>{disposed=true;alive.current=false;++sequence.current;clearTimeout(timer);clearTimeout(softTimer);unlisten.forEach(f=>f());window.removeEventListener("focus",scheduleSoftRefresh);document.removeEventListener("visibilitychange",onVisible);};
 },[]);
 const open=useCallback(async(id:string,revision?:number)=>{
  const ticket=++detailSequence.current,epoch=accessEpoch.current;detailRevision.current=revision;
  try{const value=await call<Insight>({action:"insightDetail",insightId:id,...(revision?{revision}:{})});if(alive.current&&ticket===detailSequence.current&&epoch===accessEpoch.current){setDetail(value);setError("");}return value;}
  catch(e){if(alive.current&&ticket===detailSequence.current&&epoch===accessEpoch.current){setError(message(e));setDetail(null);}throw e;}
 },[]);
 const execute=useCallback(async(args:Record<string,unknown>,retry?:Pending)=>{
  if(unresolved&&!retry)throw new Error("请先核对上一次操作的提交结果");
  if(lock.current)throw new Error("上一项操作尚未结束");lock.current=true;setBusy(true);setError("");
  const epoch=accessEpoch.current;
  const pending:Pending=retry??{...args,operationId:crypto.randomUUID()};
  userProfileStorage.setItem(pendingKey,JSON.stringify(pending));setUnresolved(pending);setPendingChecked(false);
  try{const result=await call<Result>(pending);if(alive.current){if(epoch===accessEpoch.current)accept(result.item);if(detailId.current===result.item.id){++detailSequence.current;detailRevision.current=undefined;}setUnresolved(null);}userProfileStorage.removeItem(pendingKey);
   let committedItem=result.item;
   if(detailId.current===result.item.id){try{const fresh=await call<Insight>({action:"insightDetail",insightId:result.item.id});if(alive.current&&epoch===accessEpoch.current)setDetail(fresh);committedItem=fresh;}catch(e){if(alive.current){setDetail(null);setError(`操作已提交，详情需重新读取：${message(e)}`);}}}
   return {...result,item:committedItem};}
  catch(e){if(alive.current)setError(`${message(e)}。操作记录已保留，可先核对提交结果。`);throw e;}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 },[accept,unresolved]);
 const inspectPending=useCallback(async()=>{
  if(!unresolved)return;setBusy(true);const epoch=accessEpoch.current;
  try{const v=await call<{committed:boolean;item?:Insight}>({action:"insightOperation",operationId:unresolved.operationId});if(v.committed&&v.item){if(detailId.current===v.item.id){++detailSequence.current;detailRevision.current=undefined;}if(epoch===accessEpoch.current)accept(v.item);userProfileStorage.removeItem(pendingKey);setUnresolved(null);setError("");}else{setPendingChecked(true);setError("未找到该操作的提交记录；可按原请求重试。");}}
  catch(e){setError(message(e));}finally{setBusy(false);}
 },[unresolved,accept]);
 const selectWorks=(before?:unknown,query="")=>call<{works:WorkSummary[];nextCursor:unknown}>({action:"list",anchor:null,...(before?{before}:{}),...(query?{query}:{})});
 const deliveries=(id:string,beforeRecordId?:string)=>call<{items:InsightDelivery[];nextBeforeRecordId?:string|null}>({action:"insightDeliveries",id,...(beforeRecordId?{beforeRecordId}:{})});
 const candidates=(id:string,deliveryRecordId:string)=>call<InsightCandidates>({action:"insightCandidates",id,deliveryRecordId});
 const saveCandidate=(origin:InsightOrigin,candidate:InsightCandidate,target?:Insight,feedbackIds:string[]=[],contextEvidenceIds:string[]=[],reviewOutcome?:"maintain"|"revise")=>execute({action:target?"insightUpdate":"insightImport",id:origin.workId,...(target?{insightId:target.id,expectedRevision:target.rowRevision}:{}),deliveryRecordId:origin.deliveryRecordId,deliveryHash:origin.deliveryHash,findingPointer:candidate.findingPointer,confirmDependencies:true,feedbackIds,confirmFeedbackHandled:feedbackIds.length>0,contextEvidenceIds,...(reviewOutcome?{reviewOutcome}:{})});
 const change=(item:Insight,action:string,fields:Record<string,unknown>={})=>execute({action,insightId:item.id,expectedRevision:item.rowRevision,...fields});
 const source=async(item:Insight,index:number)=>{const epoch=accessEpoch.current;const value=await call<InsightSource>({action:"insightSource",insightId:item.id,revision:item.contentRevision??item.headRevision,sourceIndex:index});if(epoch!==accessEpoch.current)throw new Error("引用读取期间访问状态已改变，请重新核对");return value;};
 const runReview=async(item:Insight,feedbackIds:string[],onOpenWork:(id:string)=>void)=>{
  if(unresolved)throw new Error("请先核对上一次操作的提交结果");
  type ReviewStatus={work:{revision:number;report:unknown};lifecycle?:Lifecycle;assistantOptions?:{model?:{provider?:string}};modelSelection?:{provider?:string}};
  let status=await call<ReviewStatus>({action:"status",id:item.workId});
  const queued=status.work.report==null&&(item.events??[]).some(event=>event.kind==="insightContinue"&&event.targetRevision===item.headRevision&&event.body?.workRevision===status.work.revision&&Array.isArray(event.body.feedbackIds)&&event.body.feedbackIds.length===feedbackIds.length&&feedbackIds.every(id=>(event.body!.feedbackIds as unknown[]).includes(id)));
  const saved=queued?{item}:await change(item,"insightContinue",{feedbackIds});
  if(!queued)status=await call<ReviewStatus>({action:"status",id:item.workId});
  onOpenWork(item.workId);setBusy(true);
  try{
   if(!status.lifecycle||!canRunMode(status.lifecycle,"quick"))throw new Error("当前原事项不能开始新分析，请在原事项核对额度与待处理结果");
   let codexScopeId:string|undefined;
   if((status.assistantOptions?.model?.provider??status.modelSelection?.provider??"codex")==="codex"){
    if(!getCodexAccountSnapshot().loaded||getCodexAccountSnapshot().loading)await refreshCodexAccounts();
    codexScopeId=getCodexAccountSnapshot().current?.scopeId;
    if(!codexScopeId)throw new Error("当前 Codex 账号不可用，请在原事项刷新登录状态");
   }
   const recovery=status.lifecycle.requiresExplicitResume;
   if(recovery&&!status.lifecycle.canResume)throw new Error("原事项仍有待核对结果，当前不能恢复运行");
   await call({action:recovery?"resume":"respond",id:item.workId,mode:"quick",...(recovery?lifecycleRequest(status.lifecycle,crypto.randomUUID()):{}),...(codexScopeId?{codexScopeId}:{})});await refreshRef.current();
  }catch(e){setError(`本次核对未完成：${message(e)}。原发现与反馈已保留，请在原事项查看实际状态。`);}
  finally{if(alive.current)setBusy(false);}return saved;
 };
 const discardPending=()=>{if(!pendingChecked)return;userProfileStorage.removeItem(pendingKey);setUnresolved(null);setError("");void refreshRef.current();};
 const closeDetail=()=>{++detailSequence.current;detailRevision.current=undefined;setDetail(null);};
 const readableItems=useMemo(()=>items.map(readableInsight),[items]);
 return {generation,items:readableItems,detail:detail&&readableInsight(detail),closeDetail,loading,initialized,checking,busy,error,setError,more,refresh,open,execute,unresolved,pendingChecked,discardPending,inspectPending,retryPending:()=>unresolved?execute(unresolved,unresolved):Promise.resolve(),selectWorks,deliveries,candidates,saveCandidate,change,source,runReview};
}

export function useInsightWork(workId:string){
 const [source,setSource]=useState<{id:string;anchor:InvestigationLocator|null}|null>(null),[error,setError]=useState("");
 useEffect(()=>{let active=true;setSource(null);setError("");void call<{work:{id:string;anchor?:InvestigationLocator|null}}>({action:"status",id:workId}).then(v=>{if(active)setSource({id:v.work.id,anchor:v.work.anchor??null});}).catch(e=>{if(active)setError(message(e));});return()=>{active=false;};},[workId]);
 return {source,error};
}
