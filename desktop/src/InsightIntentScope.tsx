import {useEffect,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {ChevronDown} from "lucide-react";
import {InsightScopeSettingsDialog,insightScopeLabel,manualDiscoveryScope,useInsightSelection} from "./InsightSearchScope";

export function InsightIntentScope({existing=false,disabled=false,generation=0,onAvailable}:{existing?:boolean;disabled?:boolean;generation?:number;onAvailable?:(available:boolean)=>void}){
 const selection=useInsightSelection(),[open,setOpen]=useState(false),[error,setError]=useState("");
 useEffect(()=>{
  if(!onAvailable||existing)return;
  let active=true;
  onAvailable(false);setError("");
  void Promise.resolve().then(()=>invoke<{available:boolean}>("agent_investigation",{args:{action:"insightReviewAvailability",...manualDiscoveryScope()}}))
   .then(value=>{if(active)onAvailable(value?.available===true);},reason=>{if(active)setError(String(reason));});
  return ()=>{active=false;};
 },[selection,generation,existing,onAvailable]);
 return <><button type="button" disabled={disabled} aria-haspopup="dialog" onClick={()=>setOpen(true)}>范围：{existing?"原事项授权":insightScopeLabel(selection)}<ChevronDown size={13}/></button>
  {error&&<span className="stage-review-error" role="alert">{error}</span>}
  {open&&<InsightScopeSettingsDialog existingWork={existing} onClose={()=>setOpen(false)}/>}</>;
}
