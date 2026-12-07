import {invoke} from "@tauri-apps/api/core";
import {lifecycleRequest} from "./AgentLifecycle";
import type {Evidence,Report} from "./AgentDelivery";
import type {startDiscoveryRun} from "./InsightDiscovery";
import type {NotebookBoard,NotebookEntry} from "./InsightNotebook";
import {manualDiscoveryScope} from "./InsightSearchScope";
import type {TopicSource} from "./InsightReviewSources";

export const insightWorkCall=<T,>(args:Record<string,unknown>)=>invoke<T>("agent_investigation",{args});
export type InsightWorkStatus=Parameters<typeof startDiscoveryRun>[1] & {
  work:{updatedAt:number;report?:Report|null}; evidence?:Evidence[];
  validity?:string; run?:{id?:string;state?:string;error?:string}|null;
};
export const insightWorkStatus=(id:string)=>insightWorkCall<InsightWorkStatus>({action:"status",id});
export const workRunning=(status:InsightWorkStatus)=>!!(status.runActive||status.lifecycle?.activeRunId);
export async function runInsightWork(id:string,expectedRevision:number){
  const status=await insightWorkStatus(id);
  if(status.work.revision!==expectedRevision)throw Error("原事项已变化，请核对后再开始。");
  if(workRunning(status))throw Error("原事项已有一轮调查正在进行。");
  const {startDiscoveryRun:start}=await import("./InsightDiscovery");
  await start(id,status);
  return insightWorkStatus(id);
}
export async function stopInsightWork(id:string){
  const current=await insightWorkStatus(id);
  if(current.lifecycle && workRunning(current))await insightWorkCall({action:"cancel",id,...lifecycleRequest(current.lifecycle,crypto.randomUUID())});
}
async function currentEntry(id:string){
  const board=await insightWorkCall<NotebookBoard>({action:"insightWorkspace"});
  const entry=board.items.find(row=>row.id===id);
  if(!entry)throw Error("该留意问题已取消或当前不可访问。");
  return entry;
}
async function enable(entry:NotebookEntry,status:InsightWorkStatus){
  if(!status.work.report || status.work.state==="expired" || status.work.state==="revoked" || status.run?.error || workRunning(status)){
    throw Error(status.run?.error||"本轮尚无可核对的交付，复查未启用。");
  }
  await insightWorkCall({action:"configureWatch",id:entry.workId,onChange:true,confirmed:true,
    topicEntryId:entry.id,expectedEntryVersion:entry.version,expectedRevision:status.work.revision});
  return currentEntry(entry.id);
}
export async function continueInsightTopic(saved:NotebookEntry,forceRun=false){
  let entry=await currentEntry(saved.id);
  if(entry.version!==saved.version)throw Error("留意问题已更新，请查看最新版本。");
  let status=await insightWorkStatus(entry.workId);
  if(!forceRun && entry.watch?.enabled)return entry;
  if(!forceRun && entry.hasDelivery && status.work.report)return enable(entry,status);
  if(entry.state!=="provided" || (forceRun && status.work.report)){
    const result=await insightWorkCall<{entry:NotebookEntry}>({action:"insightEntryAdopt",entryId:entry.id,expectedVersion:entry.version,
      operationId:"topic-provide:"+entry.id+":"+entry.version});
    entry=result.entry;status=await insightWorkStatus(entry.workId);
  }
  const completed=await runInsightWork(entry.workId,status.work.revision);
  return enable(entry,completed);
}

/** A click owns one durable save. Retry an uncertain save against the same operation receipt. */
export async function trackInsightSource(source:TopicSource,operationId:string,reuseDelivery=true){
  const prior=await insightWorkCall<{committed:boolean;entry?:NotebookEntry}>({action:"insightEntryOperation",operationId});
  let entry=prior.entry;
  if(!prior.committed){
    const status=source.workId?await insightWorkStatus(source.workId):undefined;
    if(status && (status.work.state==="revoked" || status.work.state==="expired"))throw Error("原事项或依据已变化，请先重新核对。");
    const saved=await insightWorkCall<{entry:NotebookEntry}>({action:"insightEntrySave",operationId,workId:source.workId,trackIntent:true,
      ...(status?{expectedWorkRevision:status.work.revision,reuseDelivery:reuseDelivery&&!!status.work.report}:manualDiscoveryScope()),
      entry:{kind:"topic",title:source.title.trim().slice(0,200),body:source.body?.slice(0,3000)??"",assumptions:[]}});
    entry=saved.entry;
  }
  if(!entry || entry.state==="cancelled" || (prior.committed && entry.state==="paused"))throw Error("本次留意已暂停或取消。");
  return continueInsightTopic(entry);
}
export const pauseInsightTopic=(entry:NotebookEntry)=>insightWorkCall({action:"insightEntryPause",entryId:entry.id,expectedVersion:entry.version,operationId:crypto.randomUUID()});
export const cancelInsightTopic=(entry:NotebookEntry)=>insightWorkCall({action:"insightEntryCancel",entryId:entry.id,expectedVersion:entry.version,operationId:crypto.randomUUID()});
