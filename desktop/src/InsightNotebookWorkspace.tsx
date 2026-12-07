import {useCallback,useEffect,useMemo,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {InsightNotebook,type NotebookBoard,type NotebookEntry,type TopicEntryProps} from "./InsightNotebook";
import {AgentConditions} from "./AgentConditions";
import {loadInsightWorks,recentInvestigationReader} from "./InsightReviewSources";
import {userProfileStorage} from "./UserProfileStorage";

const call=<T,>(args:Record<string,unknown>)=>invoke<T>("agent_investigation",{args});

export function InsightNotebookWorkspace({kind,query,onOpenWork,generation=0,...topic}:TopicEntryProps & {
  generation?:number; kind:NotebookEntry["kind"]; query:string; onOpenWork:(id:string)=>void;
}){
  const read=useCallback((before?:unknown)=>call<NotebookBoard>({action:"insightWorkspace",before}),[]);
  const investigation=useMemo(recentInvestigationReader,[]);
  const mutate=useCallback((args:Record<string,unknown>)=>call<{entry?:NotebookEntry;committed?:boolean;versions?:NotebookEntry[];nextBefore?:number|null}>(args),[]);
  return <InsightNotebook {...topic} generation={generation} kind={kind} query={query} read={read}
    loadWorks={loadInsightWorks} readInvestigation={investigation} mutate={mutate} storage={userProfileStorage} onOpenWork={onOpenWork}
    scope={id=><NotebookScope key={id} id={id}/>}
    watch={(entry,refresh)=><AgentConditions value={entry.watch} disabled={!entry.hasDelivery && !entry.watch?.enabled}
      active={!!entry.watch?.running} onAction={async args=>{await call({...args,id:entry.workId});refresh();}}/>}/>;
}

type SourceScope={description:string;count:number;items:{title:string;path:string}[]};

function NotebookScope({id}:{id:string}){
  const [scope,setScope]=useState<SourceScope|null>(null),[error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    void call<SourceScope>({action:"insightReviewScope",id}).then(value=>{if(active)setScope(value);},e=>{if(active)setError(String(e));});
    return ()=>{active=false;};
  },[id]);
  return <details className="stage-review-sources"><summary>原事项资料范围{scope && "（"+scope.count+" 份）"}</summary>
    {error?<p role="alert">{error}</p>:scope?<><p>{scope.description}</p>{scope.items.map((source,i)=><p key={i}>{source.title}{source.path && " · "+source.path}</p>)}</>:<p>正在核对资料范围…</p>}
  </details>;
}
