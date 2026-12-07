import {useState} from "react";
import {AgentImageCards} from "./AgentFileInputs";
import type {ImageGrant} from "./AgentImages";

export type Followup = {clientMessageId:string;editVersion:number;state:string;deliveryMode:"steer"|"queue";error?:string;payload:{text:string;addNotes:Record<string,unknown>[];addSources?:Record<string,unknown>[];addImages:ImageGrant[]}};
const labels:Record<string,string>={queued:"已排队",held:"已暂停",saved:"已保存为下一轮要求",sending:"正在投递",received:"运行时已接收",unconfirmed:"投递结果待核对",failed:"未发送",cancelled:"已取消"};
export function AgentFollowups({items,busy,active,canSteer,onAction,onResume}:{items:Followup[];busy:boolean;active:boolean;canSteer:boolean;onAction:(item:Followup,operation:string,payload?:Record<string,unknown>)=>Promise<void>;onResume:()=>void}){
 const pending=items.filter(m=>!["cancelled","received","saved"].includes(m.state));
 const recent=items.filter(m=>["received","saved"].includes(m.state)).slice(-2);
 if(!pending.length&&!recent.length)return null;
 return <section className="agent-followups" aria-label="补充消息">
  <ul>{[...pending,...recent].map(item=><FollowupRow key={item.clientMessageId} item={item} disabled={busy} canSend={!active||canSteer} onAction={onAction}/>)}</ul>
  {active&&!canSteer&&pending.some(m=>["held","queued","failed"].includes(m.state))&&<p className="agent-followups-hint" role="status">当前运行不支持即时追加，请保留队列，等待本轮结束。</p>}
  {!active&&pending.some(m=>["held","queued"].includes(m.state))&&<div className="agent-followups-footer"><button type="button" className="agent-followups-resume" disabled={busy} onClick={onResume}>继续发送队列</button></div>}
 </section>;
}
function FollowupRow({item,disabled,canSend,onAction}:{item:Followup;disabled:boolean;canSend:boolean;onAction:(item:Followup,operation:string,payload?:Record<string,unknown>)=>Promise<void>}){
 const [edit,setEdit]=useState(false),[text,setText]=useState(""),[images,setImages]=useState<ImageGrant[]>([]),[notes,setNotes]=useState<Record<string,unknown>[]>([]),[sources,setSources]=useState<Record<string,unknown>[]>([]),[error,setError]=useState("");
 const editable=["queued","held","failed"].includes(item.state);
 const act=async(operation:string,payload?:Record<string,unknown>)=>{setError("");try{await onAction(item,operation,payload);setEdit(false);}catch(reason){setError(String(reason));}};
 const materialCount=item.payload.addNotes.length+(item.payload.addSources?.length||0);
 return <li className="agent-followup-item" data-state={item.state}>
  {edit&&editable?<div className="agent-followup-editor">
   <small className="agent-followup-badge">{labels[item.state]||item.state} · {item.deliveryMode==="queue"?"下一轮":"追加"}</small>
   <label>编辑待发内容<textarea aria-label="编辑待发内容" value={text} maxLength={4000} disabled={disabled} onChange={e=>setText(e.target.value)}/></label>
   {!!images.length&&<AgentImageCards images={images} disabled={disabled} pending onRemove={image=>setImages(current=>current.filter(g=>g!==image))}/>}
   {[...notes,...sources].map((note,i)=><div key={i} className="agent-followup-attachment"><span>资料 {i+1}</span><button type="button" disabled={disabled} onClick={()=>{setNotes(current=>current.filter(n=>n!==note));setSources(current=>current.filter(n=>n!==note));}}>移除此资料</button></div>)}
   <div className="agent-followup-editor-actions">
    <button type="button" className="agent-followup-save" disabled={disabled||(!text.trim()&&!images.length&&!notes.length&&!sources.length)} onClick={()=>void act("edit",{text,addNotes:notes,addImages:images,...(item.payload.addSources?.length?{addSources:sources}:{})})}>保存待发修改</button>
    <button type="button" onClick={()=>setEdit(false)}>取消编辑</button>
   </div>
  </div>:<div className="agent-followup-row">
   <div className="agent-followup-main">
    <small className="agent-followup-badge">{labels[item.state]||item.state} · {item.deliveryMode==="queue"?"下一轮":"追加"}</small>
    <p className="agent-followup-text" title={item.payload.text||"附件消息"}>{item.payload.text||"附件消息"}</p>
    {(!!item.payload.addImages.length||!!materialCount)&&<span className="agent-followup-meta">{!!item.payload.addImages.length&&<small>{item.payload.addImages.length} 张图片</small>}{!!materialCount&&<small>{materialCount} 份资料</small>}</span>}
   </div>
   {editable&&<div className="agent-followup-actions">
    <button type="button" disabled={disabled||!canSend} title={canSend?"立即发送": "当前运行不支持即时追加，请等待本轮结束"} onClick={()=>void act("send")}>立即发送</button>
    <button type="button" disabled={disabled} title="编辑待发消息" onClick={()=>{setText(item.payload.text);setImages(item.payload.addImages);setNotes(item.payload.addNotes);setSources(item.payload.addSources||[]);setEdit(true);}}>编辑</button>
    <button type="button" className="agent-followup-cancel" disabled={disabled} aria-label="删除待发消息" title="撤回待发消息" onClick={()=>void act("cancel")}>撤回</button>
   </div>}
  </div>}
  {(error||item.error)&&<p className="agent-followup-error" role="alert">{error||item.error}</p>}
 </li>;
}
