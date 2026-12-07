"use client";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode} from "react";
import {ArrowUpRight,
  Plus,
  RefreshCw,
  GitBranch,
} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import type {AgentCondition} from "./AgentConditions";
import type {ReviewWork,TopicSource} from "./InsightReviewSources";
import "./StageReview.css";
export type NotebookEntry={id:string;kind:"topic"|"decision"|"draft";workId:string;workTitle?:string;version:number;title:string;body:string;choice?:string;reasons?:string;options?:string;trigger?:string;decidedAt?:string;createdAt:number;updatedAt:number;state:string;providedAt?:number;hasDelivery?:boolean;assumptions:{id?:string;version?:number;text:string}[];observations:{id:string;text:string;assumptionId:string;assumptionVersion?:number;assumptionText?:string;occurredAt:string;recordedAt:number;nature:string}[];watch?:AgentCondition|null};
export type NotebookBoard={items:NotebookEntry[];drafts:{id:string;workId:string;workTitle:string;kind:string;state:string}[];nextBefore?:unknown};
export type TopicEntryProps={initialDraft?:(TopicSource & {key:string})|null;onDraftConsumed?:()=>void;recentFindings?:TopicSource[];onGoAsk?:()=>void};
type Props=TopicEntryProps & {kind:NotebookEntry["kind"];demo?:boolean;query?:string;read:(before?:unknown)=>Promise<NotebookBoard>;loadWorks:()=>Promise<ReviewWork[]>;readInvestigation?:(work:ReviewWork)=>Promise<TopicSource|null>;mutate:(args:Record<string,unknown>)=>Promise<{entry?:NotebookEntry;committed?:boolean;versions?:NotebookEntry[];nextBefore?:number|null}>;onOpenWork:(id:string)=>void;scope?:(id:string)=>ReactNode;watch?:(entry:NotebookEntry,onChanged:()=>void)=>ReactNode;storage?:Pick<Storage,"getItem"|"setItem"|"removeItem">;generation?:number};
const names={topic:"留意问题",decision:"决定与条件",draft:"工作草稿"};
const noFindings:TopicSource[]=[];
const pendingKey="hub.insights.notebook.pending.v1";
const stamp=(at:number)=>new Date(at).toLocaleString("zh-CN");
function blank(kind:NotebookEntry["kind"]):NotebookEntry{return {id:"",kind,workId:"",version:0,title:"",body:"",createdAt:0,updatedAt:0,state:"draft",assumptions:[],observations:[]};}
export function InsightNotebook({kind,demo,query="",read,loadWorks,readInvestigation,mutate,onOpenWork,scope,watch,storage,generation=0,initialDraft,onDraftConsumed,recentFindings=noFindings,onGoAsk}:Props){
 const [board,setBoard]=useState<NotebookBoard|null>(null),[works,setWorks]=useState<ReviewWork[]|null>(null),[editor,setEditor]=useState<NotebookEntry|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [refreshIndex,setRefreshIndex]=useState(0),[recent,setRecent]=useState<TopicSource[]|null>(null);
 const [expandedWatch,setExpandedWatch]=useState<string|null>(null);
 const [sourceNote,setSourceNote]=useState("");
 const consumed=useRef(""), inherited=useRef<{generation:number;source:TopicSource;finding:boolean}|null>(null);
 const titleInput=useRef<HTMLInputElement>(null);
 const [observation,setObservation]=useState<{entry:NotebookEntry;text:string;at:string;assumptionId:string}|null>(null);
 const [history,setHistory]=useState<Record<string,{versions:NotebookEntry[];nextBefore?:number|null}>>({});
 const [adopting,setAdopting]=useState<{entry:NotebookEntry;ids:string[]}|null>(null);
 const [pending,setPending]=useState<Record<string,unknown>|null>(null);
 const sequence=useRef(0),alive=useRef(true),locked=useRef(false);
 const persistence=storage??(typeof window!=="undefined"?window.localStorage:undefined);
 async function refresh(before?:unknown){const ticket=++sequence.current;try{const value=await read(before);if(alive.current&&ticket===sequence.current)setBoard(old=>before&&old?{...value,drafts:[...old.drafts,...value.drafts.filter(v=>!old.drafts.some(o=>o.id===v.id))]}:value);}catch(e){if(alive.current&&ticket===sequence.current){setBoard(null);setError(String(e));}}}
 useLayoutEffect(()=>{let active=true;alive.current=true;setBoard(null);setWorks(null);setRecent(null);setHistory({});setError("");setAdopting(null);setObservation(null);void refresh();void loadWorks().then(v=>{if(active)setWorks(v);},e=>{if(active)setError(String(e));});try{setPending(JSON.parse(persistence?.getItem(pendingKey)||"null"));}catch{setError("无法读取上次保存身份，请先恢复本机存储后再保存。");}return()=>{active=false;alive.current=false;++sequence.current;};},[read,loadWorks,generation,refreshIndex]);
 const emptyTopics=kind==="topic" && !!board && !board.items.some(e=>e.kind==="topic");
 useEffect(()=>{
  if(!emptyTopics || !works || editor)return;
  let active=true;
  async function loadRecent(){
   const rows:TopicSource[]=[];
   for(const work of works!){
    if(!active || rows.length===3)break;
    const source=readInvestigation?await readInvestigation(work):{workId:work.id,title:work.goal};
    if(source)rows.push(source);
   }
   if(active)setRecent(rows);
  }
  void loadRecent().catch(e=>{if(active)setError(String(e));});
  return ()=>{active=false;};
 },[emptyTopics,works,readInvestigation,!!editor]);
 const matchesFinding=(source:TopicSource)=>recentFindings.some(v=>v.workId===source.workId && v.title===source.title && v.body===source.body);
 function fromSource(source:TopicSource){
  inherited.current={generation,source,finding:matchesFinding(source)};
  setEditor({...blank("topic"),workId:source.workId,title:source.title.slice(0,200),body:source.body?.slice(0,3000)??""});
  setSourceNote("");setError("");setObservation(null);
 }
 function detachSource(workId=""){
  const prior=inherited.current;
  if(!prior)return;
  inherited.current=null;
  setEditor(old=>old?{...old,workId,title:"",body:prior.source.body?"":old.body}:old);
  setSourceNote("来源已变化，已移除带入的内容。可以重新选择资料或填写问题。");
 }
 useLayoutEffect(()=>{
  const prior=inherited.current;
  if(prior && (prior.generation!==generation || (prior.finding && !matchesFinding(prior.source))))detachSource();
  if(kind==="topic" && initialDraft && consumed.current!==initialDraft.key){
   consumed.current=initialDraft.key;
   fromSource(initialDraft);onDraftConsumed?.();
  }
 },[kind,generation,initialDraft,recentFindings,onDraftConsumed]);
 useEffect(()=>{if(editor && !titleInput.current?.closest("[hidden]"))titleInput.current?.focus();},[!!editor,editor?.id]);
 async function send(args:Record<string,unknown>,replaying=false){
  if(locked.current)return;setError("");
  if(pending&&!replaying){setError("请先核对上一次保存，不重复创建记录。");return;}
  const request=replaying?args:{...args,operationId:crypto.randomUUID()};
  const receipt=inherited.current && args.action==="insightEntrySave"?{operationId:request.operationId,probeOnly:true}:request;
  try{if(!persistence)throw new Error("本机操作身份存储不可用，未提交");persistence.setItem(pendingKey,JSON.stringify(receipt));setPending(receipt);}catch(e){setError(String(e));return;}
  locked.current=true;setBusy(true);
  try{const result=await mutate(request);if(!result.entry)throw new Error("保存未返回记录，请核对结果");persistence?.removeItem(pendingKey);if(!alive.current)return;setPending(null);setEditor(null);setObservation(null);await refresh();if(request.action==="insightEntryAdopt")onOpenWork(result.entry.workId);}
  catch(e){if(alive.current)setError(`${String(e)}。保存结果未确认，请按原请求核对。`);}
  finally{locked.current=false;if(alive.current)setBusy(false);}
 }
 async function versions(entry:NotebookEntry,before?:number){if(locked.current)return;locked.current=true;setBusy(true);setError("");try{const value=await mutate({action:"insightEntryHistory",entryId:entry.id,before});if(!value.versions)throw new Error("未返回历史记录");if(alive.current)setHistory(old=>({...old,[entry.id]:{versions:before?[...(old[entry.id]?.versions??[]),...value.versions!]:value.versions!,nextBefore:value.nextBefore}}));}catch(e){if(alive.current)setError(String(e));}finally{locked.current=false;if(alive.current)setBusy(false);}}
 async function probe(){if(!pending||locked.current)return;locked.current=true;setBusy(true);setError("");try{const result=await mutate({action:"insightEntryOperation",operationId:pending.operationId});if(typeof result.committed!=="boolean")throw new Error("未得到明确保存结果");persistence?.removeItem(pendingKey);if(alive.current){setPending(null);await refresh();}}catch(e){if(alive.current)setError(String(e));}finally{locked.current=false;if(alive.current)setBusy(false);}}
 function adopt(entry:NotebookEntry){if(entry.kind==="decision"){setAdopting({entry,ids:entry.observations.slice(-5).map(o=>o.id)});}else void send({action:"insightEntryAdopt",entryId:entry.id,expectedVersion:entry.version});}
 function edit(value:NotebookEntry){inherited.current=null;setSourceNote("");setError("");setEditor(structuredClone(value));setObservation(null);}
 const change=(key:string,value:unknown)=>setEditor(old=>old?{...old,[key]:value}:old);
 const items=(board?.items??[]).filter(e=>e.kind===kind&&`${e.title} ${e.body} ${e.reasons??""} ${e.choice??""}`.toLowerCase().includes(query.trim().toLowerCase()));
 const editorVisible=editor&&(!editor.id||board?.items.some(e=>e.id===editor.id));
 const hasSources=recentFindings.length>0 || !!recent?.length;
 const cold=emptyTopics && recent!==null && !hasSources && !query.trim();
 const freshEditor=editor && !editor.id && !!editor.workId && inherited.current;
 return <div className="stage-review-scroll"><article className="stage-review-article insight-notebook" aria-label={names[kind]}>
  {kind!=="topic"&&<div className="stage-review-eyebrow">{kind==="decision"?<GitBranch size={17}/>:<FileText size={17}/>}<span>从发现，接着做下去</span></div>}
  <div className="stage-review-section-heading"><h1>{names[kind]}</h1><div className="review-actions">
   <button className="review-icon" type="button" aria-label="读取最新记录" title="读取最新记录" disabled={busy} onClick={()=>setRefreshIndex(n=>n+1)}><RefreshCw size={15}/></button>
   {!editorVisible && !cold && <button type="button" className="stage-review-primary" onClick={()=>edit(blank(kind))} disabled={busy}><Plus size={15}/>{kind==="decision"?"记录决定":kind==="topic"?"留意一个问题":"新建草稿"}</button>}
  </div></div>
  <p className="stage-review-deck">{kind==="decision"?"留下当时的选择与理由，再用后来的观察逐项回看。":kind==="topic"?"把一件值得回看的具体问题留下来。完成首轮核对后，可开启 7 天内最多 3 轮的有限复查。":"先改好一份草稿，再决定采用。保存到来源的结果以真实回执为准。"}</p>
  {demo&&<p className="stage-review-demo">交互演示 · 数据保存在当前浏览器，不调用真实模型或来源。</p>}
  {error&&<p className="stage-review-error" role="alert">{error}</p>}
  {pending&&<section className="stage-review-section" role="status"><p>有一项保存需要核对。</p>{pending.probeOnly!==true&&<button type="button" disabled={busy} onClick={()=>void send(pending,true)}>按原请求核对与重试</button>}<button type="button" disabled={busy} onClick={()=>void probe()}>核对保存结果</button></section>}
  {editorVisible&&<form className="stage-review-section" aria-label="编辑洞察记录" onSubmit={e=>{e.preventDefault();void send({action:"insightEntrySave",entryId:editor.id||undefined,workId:editor.workId,expectedVersion:editor.version,entry:editor});}}>
   <h2>{kind==="topic"?(editor.id?"编辑留意的问题":"留意一个新问题"):(editor.id?"编辑记录":"留下新的记录")}</h2>
   {sourceNote&&<p role="status" className="stage-review-muted">{sourceNote}</p>}
   <label>{kind==="topic"?"问题标题":"标题"}<input ref={titleInput} required maxLength={200} value={editor.title} onChange={e=>change("title",e.target.value)}/></label>
   {!editor.id?<label>关联事项<select aria-label="记录所属事项" value={editor.workId} onChange={e=>{if(inherited.current)detachSource(e.target.value);else change("workId",e.target.value);}}><option value="">创建新事项，仅用本次输入</option>{editor.workId&&!works?.some(w=>w.id===editor.workId)&&<option value={editor.workId}>当前关联的原事项</option>}{works?.map(w=><option key={w.id} value={w.id}>{w.goal}</option>)}</select></label>:<p className="stage-review-muted">关联事项 · {editor.workTitle||"本记录的原事项"}</p>}
   {editor.workId&&kind==="topic"&&<p className="stage-review-muted">沿用原事项当前的授权与预算。</p>}
   <label>{kind==="draft"?"草稿正文":kind==="topic"?"背景与当前判断（选填）":"背景与原始记述"}<textarea rows={4} maxLength={3000} value={editor.body} onChange={e=>change("body",e.target.value)}/></label>
   {kind==="topic"&&<><label>什么变化值得回看（选填）<textarea rows={2} maxLength={1000} value={editor.trigger??""} onChange={e=>change("trigger",e.target.value)}/></label><p className="stage-review-muted">{editor.id?"保存修改会暂停原事项的有限复查，核对后可再启用。":editor.workId?"只保存问题记录。原事项如已开启复查，保存后将暂停。":"保存后，由你决定是否送入原事项核对。"}</p></>}
   {kind==="decision"&&<><label>决定发生日期（未知可留空）<input type="date" value={editor.decidedAt??""} onChange={e=>change("decidedAt",e.target.value)}/></label><label>当时考虑的选项<textarea maxLength={1500} value={editor.options??""} onChange={e=>change("options",e.target.value)}/></label><label>当时选择（尚未决定可留空）<input maxLength={500} value={editor.choice??""} onChange={e=>change("choice",e.target.value)}/></label><label>当时的理由<textarea maxLength={1500} value={editor.reasons??""} onChange={e=>change("reasons",e.target.value)}/></label><h3>关键假设</h3>{editor.assumptions.map((a,i)=><label key={a.id??i}>假设 {i+1}<input maxLength={500} required value={a.text} onChange={e=>change("assumptions",editor.assumptions.map((item,index)=>index===i?{...item,text:e.target.value}:item))}/></label>)}<button type="button" disabled={editor.assumptions.length>=12} onClick={()=>change("assumptions",[...editor.assumptions,{text:""}])}>增加一项假设</button><p className="stage-review-muted">发生日期与本次记录时间分别保留；补写是用户回忆，不伪装成当时已有的独立证据。改变假设会新增其版本，原观察仍绑定旧版本。</p></>}
   <div className="stage-review-footer"><button type="button" onClick={()=>{inherited.current=null;setEditor(null);}}>取消返回</button><button className="stage-review-primary" type="submit" disabled={busy||!!pending||!editor.title.trim()||!!freshEditor&&!board}>保存记录（不启动模型）</button></div>
  </form>}
  {!board?!error&&<p role="status">正在读取记录…</p>:!items.length&&!editorVisible&&(
   query.trim()?<p className="stage-review-muted">没有匹配的记录。</p>:kind!=="topic"?<section className="stage-review-section"><h2>{kind==="decision"?"让下一次回顾，有迹可循":"还没有记录"}</h2><p>从一条具体问题或草稿开始，资料与运行授权沿原事项管理。</p></section>:
   cold?<section className="stage-review-section notebook-start"><h2>从一件想弄清的具体问题开始</h2><p>你还没有已保存的发现或近期调查。可以先向资料提问，看到结果后再决定是否持续留意。</p>
    <ol><li>记下问题，保存时不启动模型</li><li>在原事项确认并完成首轮核对</li><li>按需启用 7 天内最多 3 轮复查</li></ol>
    <div className="review-actions">{onGoAsk&&<button className="stage-review-primary" type="button" onClick={onGoAsk}>先去向资料提问</button>}<button type="button" className={!onGoAsk?"stage-review-primary":undefined} onClick={()=>edit(blank(kind))}>直接记下一个问题</button></div>
   </section>:<section className="stage-review-section notebook-start"><h2>还没有持续留意的问题</h2><p>从已有发现或最近调查接续，也可以新建一个问题。有限复查只使用这个问题的原事项范围。</p>
    {([["最近发现",recentFindings.slice(0,3),"转为留意"],["最近调查",recent??[],"接续留意"]] as const).map(([label,rows,action])=>rows.length>0&&<section className="notebook-suggestions" key={label}><h3>{label}</h3><ul>{rows.map((row,i)=><li key={row.workId+i}><span>{row.title}</span><button type="button" onClick={()=>fromSource(row)}>{action}</button></li>)}</ul></section>)}
    {!recent&&!error&&<p className="stage-review-muted" role="status">正在核对最近调查…</p>}
    {onGoAsk&&<button type="button" onClick={onGoAsk}>先去向资料提问</button>}
   </section>)}
  {items.filter(()=>kind!=="topic"||!editorVisible).map(entry=><section className="stage-review-section" key={entry.id} aria-label={entry.title}>
   {kind==="topic"&&<span className={"review-badge "+(entry.watch?.enabled?"is-active":entry.state==="provided"&&!entry.hasDelivery?"is-pending":"")}>{entry.watch?.enabled?"有限复查已启用 · 余 "+(entry.watch.remaining??0)+"/3 轮":entry.watch?.expiresAt?"复查已暂停":entry.hasDelivery?"已首轮核对 · 可启用有限复查":entry.state==="provided"?"待助手确认运行":"草稿已保存 · 尚未核对"}</span>}
   <div className="stage-review-section-heading"><h2>{entry.title}</h2><button type="button" disabled={busy} onClick={()=>edit(entry)}>编辑</button></div>
   <p className="stage-review-muted">版本 {entry.version} · 记录于 {stamp(entry.createdAt)} · {entry.workTitle??"关联事项"}</p>
   {entry.body&&<p style={{whiteSpace:"pre-wrap"}}>{entry.body}</p>}{entry.trigger&&<p>回看条件：{entry.trigger}</p>}
   {kind==="decision"&&<><p>当时选择：{entry.choice||"尚待决定"}{entry.decidedAt?` · 发生于 ${entry.decidedAt}`:" · 发生日期未记录"}</p>{entry.options&&<p>考虑过：{entry.options}</p>}{entry.reasons&&<blockquote>当时理由（用户自述）：{entry.reasons}</blockquote>}<ul>{entry.assumptions.map(a=><li key={a.id}>{a.text} <small>假设版本 {a.version}</small></li>)}</ul><h3>后续观察</h3>{!entry.observations.length&&<p className="stage-review-muted">尚无后续记录，不能根据预期推断结果。</p>}{entry.observations.map(o=><blockquote key={o.id}><p>{o.text}</p>{o.assumptionText&&<p>对应假设：{o.assumptionText} · 版本 {o.assumptionVersion}</p>}<small>{o.occurredAt?`事件日期 ${o.occurredAt}`:"事件日期未知"} · 补充于 {stamp(o.recordedAt)} · 用户自述</small></blockquote>)}<button type="button" disabled={busy} onClick={()=>setObservation({entry,text:"",at:"",assumptionId:""})}>补充一次观察</button></>}
   {observation?.entry.id===entry.id&&<form aria-label="补充观察" onSubmit={e=>{e.preventDefault();void send({action:"insightEntryObserve",entryId:entry.id,expectedVersion:entry.version,text:observation.text,occurredAt:observation.at,assumptionId:observation.assumptionId});}}><label>对应的假设<select value={observation.assumptionId} onChange={e=>setObservation({...observation,assumptionId:e.target.value})}><option value="">整个决定的补充</option>{entry.assumptions.map(a=><option value={a.id} key={a.id}>{a.text}</option>)}</select></label><label>事件发生日期<input type="date" value={observation.at} onChange={e=>setObservation({...observation,at:e.target.value})}/></label><label>实际观察<textarea required maxLength={2000} value={observation.text} onChange={e=>setObservation({...observation,text:e.target.value})}/></label><button type="submit" disabled={busy||!!pending||!observation.text.trim()}>保存观察</button><button type="button" onClick={()=>setObservation(null)}>取消</button></form>}
   {kind!=="topic"&&<div className="stage-review-footer"><button type="button" disabled={busy||!!pending} onClick={()=>adopt(entry)}>{kind==="draft"?"将草稿送入原事项":"在原事项回顾这项决定"}<ArrowUpRight size={14}/></button><button type="button" onClick={()=>onOpenWork(entry.workId)}>打开原事项</button></div>}
   {adopting?.entry.id===entry.id&&<fieldset className="stage-review-section"><legend>本轮采用哪些后续观察</legend><p>已选 {adopting.ids.length} / {entry.observations.length} 次，最多8次。其余历史继续保留；本轮结论只对应选中部分。</p>{entry.observations.map(o=><label key={o.id}><input type="checkbox" checked={adopting.ids.includes(o.id)} disabled={!adopting.ids.includes(o.id)&&adopting.ids.length>=8} onChange={()=>setAdopting({...adopting,ids:adopting.ids.includes(o.id)?adopting.ids.filter(id=>id!==o.id):[...adopting.ids,o.id]})}/>{o.text}</label>)}<button type="button" disabled={busy||!!pending} onClick={()=>{void send({action:"insightEntryAdopt",entryId:entry.id,expectedVersion:entry.version,observationIds:adopting.ids});setAdopting(null);}}>采用所选观察，送入原事项</button><button type="button" onClick={()=>setAdopting(null)}>取消</button></fieldset>}
   {entry.state==="provided"&&<p className="stage-review-muted">材料已送入原事项；需在助手中明确开始，外部保存仍按实际回执显示。</p>}
   {kind!=="draft"&&scope?.(entry.workId)}
   {watch&&kind!=="draft"&&<details open={expandedWatch===entry.id} onToggle={e=>{const open=e.currentTarget.open;setExpandedWatch(id=>open?entry.id:id===entry.id?null:id);}}><summary>有限复查设置（7 天内最多 3 轮）</summary>
    {!entry.hasDelivery&&!entry.watch?.enabled&&<p className="stage-review-muted">请先在原事项完成首轮核对，之后才能启用有限复查。</p>}
    {watch(entry,()=>void refresh())}</details>}
   <details onToggle={e=>{if(e.currentTarget.open&&!history[entry.id])void versions(entry);}}><summary>{kind==="topic"?"记录版本历史":"记录版本与当时理由"}</summary>{history[entry.id]?.versions.map(v=><blockquote key={v.version}><strong>版本 {v.version} · {stamp(v.updatedAt)}</strong><p>{v.title}</p><p>{v.body}</p>{v.choice&&<p>当时选择：{v.choice}</p>}{v.reasons&&<p>理由（用户自述）：{v.reasons}</p>}{v.assumptions.map(a=><p key={a.id}>{a.text} · 假设版本 {a.version}</p>)}{kind==="decision"&&<small>后续观察 {v.observations.length} 次</small>}</blockquote>)}{history[entry.id]?.nextBefore!=null&&<button type="button" disabled={busy} onClick={()=>void versions(entry,history[entry.id].nextBefore!)}>更早的记录版本</button>}</details>
   {kind==="topic"&&<div className="stage-review-footer">
    {entry.hasDelivery && !entry.watch?.enabled && watch?<button type="button" className="stage-review-primary" onClick={e=>{setExpandedWatch(entry.id);const details=e.currentTarget.closest("section")?.querySelector(".agent-conditions")?.closest("details");details?.querySelector("summary")?.focus();}}>设置有限复查</button>:
     <button type="button" className="stage-review-primary" disabled={busy||!!pending} onClick={()=>entry.watch?.enabled||entry.state==="provided"||entry.hasDelivery?onOpenWork(entry.workId):adopt(entry)}>{entry.watch?.enabled||entry.hasDelivery?"打开原事项查看进展":entry.state==="provided"?"去助手确认首轮核对":"在原事项核对这个问题"}<ArrowUpRight size={14}/></button>}
    {entry.watch?.enabled&&<span>仅在 Windows Hub 运行时执行{entry.watch.expiresAt?" · 至 "+stamp(entry.watch.expiresAt)+" 到期":""}</span>}
   </div>}
  </section>)}
  {kind==="draft"&&!!board?.drafts.length&&<section className="stage-review-section"><h2>原事项中的业务草稿与保存回执</h2><p className="stage-review-muted">这里只展示实际记录。准备、执行中、结果未知和已核验分别保留；当前可否采用、是否已失效，在原事项重新核对。</p>{board.drafts.map(d=><div className="stage-review-input" key={d.id}><strong>{d.workTitle}</strong><p>{({answerSave:"回答保存",archiveCopy:"归档草稿",flashcardDrafts:"闪卡草稿",tagProposal:"标签草稿",archive:"归档草稿",flashcards:"闪卡草稿",tags:"标签草稿"} as Record<string,string>)[d.kind]??d.kind} · {({prepared:"待采用",executing:"执行中",unknown:"结果待核对",verified:"已核验",draft:"草稿",applied:"已执行",failed:"失败",cancelled:"已取消",saved:"已保存"} as Record<string,string>)[d.state]??d.state}</p><button type="button" onClick={()=>onOpenWork(d.workId)}>在原事项编辑或核对<ArrowUpRight size={14}/></button></div>)}{board.nextBefore!=null&&<button type="button" disabled={busy} onClick={()=>void refresh(board.nextBefore)}>载入更早草稿与回执</button>}</section>}
 </article></div>;
}
