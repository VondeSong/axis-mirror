import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {ArrowUpRight,ChevronDown,RefreshCw} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";

export type ReviewPlan={perspective:"open"|"month"|"year";question:string;themes:string[];focus:string;month:string;cutoff:string;dateOnly:boolean;extraDiscoveries:boolean};
export type ReviewInput={id?:string;version?:number;text:string;nature:"selfReport"|"repost"|"quotation"|"unknown";withdrawn?:boolean};
export type ReviewView={answer?:{markdown:string;createdAt:number};workId:string;revision:number;config:Omit<ReviewPlan,"month"|"cutoff"> & Partial<Pick<ReviewPlan,"month"|"cutoff">> & {windows:{label:string;start:string;end:string}[];methodVersion:string;asOf:string;calendarNote?:string;calendarWindows?:{label:string;start:string;end:string}[]};inputs:ReviewInput[];scope:{description:string;count:number};calculations?:{id:string;current?:boolean;metrics:{label:string;unit:string;current:string|null;previous:string|null;difference:string|null;percent:string|null;status:string}[];excluded:number;createdAt:number}[]};
export type ReviewWork={id:string;goal:string};
type ScopePreview={description:string;count:number;items:{title:string;path:string}[]};
type Props={generation?:number;renderAnswer?:(markdown:string)=>ReactNode;preview?:(id:string)=>Promise<ScopePreview>;demo?:boolean;loadWorks:()=>Promise<ReviewWork[]>;read:(id:string)=>Promise<ReviewView|null>;prepare:(plan:ReviewPlan,input:ReviewInput,workId:string)=>Promise<ReviewView>;onOpenWork:(id:string)=>void;revise?:(workId:string,input:ReviewInput,revision:number)=>Promise<ReviewView>};
const displayTime=(value:string,dateOnly=false)=>{const date=new Date(value);return Number.isFinite(date.getTime())?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",...(!dateOnly?{hour:"2-digit",minute:"2-digit",hour12:false}:{})}).format(date):value;};
const natureNames={selfReport:"本人记录",repost:"转贴材料",quotation:"引用他人",unknown:"性质未明确"};
export function initialReviewPlan(now=new Date()):ReviewPlan{
 const shanghai=new Date(now.getTime()+8*3600000).toISOString();
 return {perspective:"open",question:"",themes:[],focus:"",month:shanghai.slice(0,7),cutoff:shanghai.slice(0,19)+"+08:00",dateOnly:true,extraDiscoveries:true};
}
const emptyInput=():ReviewInput=>({text:"",nature:"unknown"});

function MaterialInput({input,onChange}:{input:ReviewInput;onChange:(value:ReviewInput)=>void}){
 return <div className="review-material-input">
  <label>材料原文<textarea aria-label="回顾笔记" maxLength={3000} rows={4} value={input.text}
   placeholder="贴入原始记述，保留其中的日期和上下文。"
   onChange={e=>onChange({...input,text:e.target.value})}/></label>
  <label className="review-nature">材料性质<select aria-label="笔记性质" value={input.nature}
   onChange={e=>onChange({...input,nature:e.target.value as ReviewInput["nature"]})}>
   {Object.entries(natureNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  <p className="stage-review-muted">本人记录、转贴与引用分开保留。材料中有歧义的地方会保留为未知。</p>
 </div>;
}

function ReviewWindow({view}:{view:ReviewView}){
 const {config,scope}=view;
 return <div className="review-window-summary">
  <p>{scope.description} · {scope.count} 份资料{view.inputs.some(i=>!i.withdrawn)&&"（含 "+view.inputs.filter(i=>!i.withdrawn).length+" 份贴入材料）"}</p>
  <p className="stage-review-muted">保存于 {displayTime(config.asOf)} · {config.methodVersion==="stage-review-v1"?"阶段回顾方法 · 第 1 版":config.methodVersion}</p>
  {config.windows.length===0?<p>开放探索 · 未限定时间窗口</p>:config.windows.map(w=><p key={w.label} className="stage-review-window"><strong>{w.label}</strong>{displayTime(w.start,config.dateOnly)} 至 {displayTime(w.end,config.dateOnly)}（不含截止）</p>)}
  {config.calendarNote&&<p className="stage-review-muted">{config.calendarNote}</p>}
  {!!config.calendarWindows?.length&&<details className="stage-review-sources"><summary>各期月历</summary>{config.calendarWindows.map(w=><p key={w.label}>{w.label} · {displayTime(w.start,true)} 至 {displayTime(w.end,true)}（不含截止）</p>)}</details>}
 </div>;
}

export function StageReviewForm({renderAnswer,preview,demo,loadWorks,read,prepare,onOpenWork,revise,generation=0}:Props){
 const [plan,setPlan]=useState(initialReviewPlan),[paste,setPaste]=useState(emptyInput),[supplement,setSupplement]=useState(emptyInput);
 const [sourceMode,setSourceMode]=useState<"paste"|"work">("paste"),[showOptions,setShowOptions]=useState(false),[addMaterial,setAddMaterial]=useState(false);
 const [works,setWorks]=useState<ReviewWork[]>([]),[workId,setWorkId]=useState(""),[view,setView]=useState<ReviewView|null>(null);
 const [scopePreview,setScopePreview]=useState<ScopePreview|null>(null),[verifiedId,setVerifiedId]=useState("");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[listError,setListError]=useState("");
 const [adjusting,setAdjusting]=useState(false),[editing,setEditing]=useState<ReviewInput|null>(null);
 const request=useRef(0), selected=useRef(""),writing=useRef(false),currentGeneration=useRef(generation);
 const result=useRef<HTMLElement>(null),firstMode=useRef<HTMLButtonElement>(null),focusResult=useRef(false);
 const update=<K extends keyof ReviewPlan>(key:K,value:ReviewPlan[K])=>setPlan(p=>({...p,[key]:value}));
 const preset=plan.perspective!=="open",showSetup=!view||adjusting;
 const materials=sourceMode==="paste"?paste:addMaterial?supplement:emptyInput();
 const canPrepare=sourceMode==="paste"?!!paste.text.trim():!!workId&&verifiedId===workId;

 function forgetView(){
  setView(null);setEditing(null);setScopePreview(null);setVerifiedId("");
 }
 async function inspect(id:string,fromSelection:boolean){
  const ticket=++request.current;
  selected.current=id;setWorkId(id);forgetView();setError("");setBusy(!!id);
  if(fromSelection){setAdjusting(false);setAddMaterial(false);setSupplement(emptyInput());}
  if(!id)return;
  try{
   const [value,scope]=await Promise.all([read(id),preview?.(id)]);
   if(ticket!==request.current)return;
   if(value && value.workId!==id)throw Error("回顾所属事项已变化，请重新选择。");
   setView(value);setScopePreview(scope??null);setVerifiedId(id);
   if(value&&fromSelection)focusResult.current=true;
  }catch(e){if(ticket===request.current){setError(String(e));if(!fromSelection)setAdjusting(false);}}
  finally{if(ticket===request.current)setBusy(false);}
 }
 useLayoutEffect(()=>{
  currentGeneration.current=generation;
  if(selected.current && !writing.current)void inspect(selected.current,false);
  return ()=>{++request.current;};
 },[generation]);
 useEffect(()=>{
  let active=true;setWorks([]);setListError("");
  void loadWorks().then(value=>{if(active)setWorks(value);},reason=>{if(active)setListError(String(reason));});
  return ()=>{active=false;};
 },[loadWorks,generation]);
 useLayoutEffect(()=>{
  if(!showSetup&&view&&focusResult.current){
   focusResult.current=false;
   if(result.current?.closest("[hidden]"))return;
   result.current?.focus({preventScroll:true});
   result.current?.scrollIntoView?.({block:"start",behavior:window.matchMedia?.("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
  }
 },[showSetup,view]);
 async function submit(){
  if(busy||writing.current||!canPrepare)return;
  const ticket=++request.current, epoch=currentGeneration.current;
  writing.current=true;setBusy(true);setError("");
  try{
   const value=await prepare(plan,materials,sourceMode==="work"?workId:"");
   if(epoch!==currentGeneration.current){if(selected.current===workId)await inspect(value.workId,true);return;}
   if(ticket!==request.current)return;
   focusResult.current=true;selected.current=value.workId;setWorkId(value.workId);setVerifiedId(value.workId);
   setView(value);setSourceMode("work");setAdjusting(false);setEditing(null);
   if(sourceMode==="paste")setPaste(emptyInput());
   setAddMaterial(false);setSupplement(emptyInput());
   setWorks(old=>old.some(w=>w.id===value.workId)?old:[{id:value.workId,goal:value.config.question},...old]);
  }catch(e){if(ticket===request.current)setError(String(e));}
  finally{writing.current=false;if(ticket===request.current)setBusy(false);}
 }
 async function edit(value:ReviewInput){
  if(!view||!revise||busy||writing.current)return;
  const ticket=++request.current, epoch=currentGeneration.current;
  writing.current=true;setBusy(true);setError("");
  try{const next=await revise(view.workId,value,view.revision);
   if(epoch!==currentGeneration.current){await inspect(view.workId,false);return;}
   if(ticket===request.current){setView(next);setEditing(null);}
  }catch(e){if(ticket===request.current)setError(String(e));}
  finally{writing.current=false;if(ticket===request.current)setBusy(false);}
 }
 function adjust(){
  if(!view)return;
  const {perspective,question,themes,focus,month,cutoff,dateOnly,extraDiscoveries}=view.config;
  const now=initialReviewPlan();
  setPlan({perspective,question,themes,focus,month:month??now.month,cutoff:cutoff??now.cutoff,dateOnly,extraDiscoveries});
  setSourceMode("work");setAdjusting(true);setShowOptions(false);setEditing(null);
  if(preview&&!scopePreview)void inspect(view.workId,false);
 }
 function newReview(){
  void inspect("",true);setPlan(initialReviewPlan());setPaste(emptyInput());setSourceMode("paste");setShowOptions(false);
  requestAnimationFrame(()=>firstMode.current?.focus());
 }

 return <div className="stage-review-scroll"><article className="stage-review-article stage-review-flow">
  <header className="review-page-head"><h1>阶段回顾</h1><p className="stage-review-deck">把一段时间或手头的记录连起来看。先保存准备，再到助手确认开始。</p></header>
  {demo&&<p className="stage-review-demo">交互演示 · 使用示例资料</p>}
  {error&&<p className="stage-review-error" role="alert">{error}</p>}
  {showSetup?<form className="review-setup" onSubmit={e=>{e.preventDefault();void submit();}}>
   <fieldset className="review-setup-fields" disabled={writing.current}>
    <section className="stage-review-section review-perspective" aria-label="回顾方式">
     <div className="stage-review-modes" role="group" aria-label="回顾方式">{([["open","开放探索"],["month","本月回顾"],["year","对比去年同期"]] as const).map(([key,label])=><button ref={key==="open"?firstMode:undefined} type="button" key={key} aria-pressed={plan.perspective===key} onClick={()=>update("perspective",key)}>{label}</button>)}</div>
     {preset&&<div className="stage-review-period"><label>回顾月份<input type="month" required aria-label="回顾月份" value={plan.month} onChange={e=>update("month",e.target.value)}/></label>
      <label>数据截止（上海时间）<input type="datetime-local" required aria-label="回顾截止时间" value={plan.cutoff.slice(0,19)} onChange={e=>update("cutoff",e.target.value?e.target.value+(e.target.value.length===16?":00+08:00":"+08:00"):"")}/></label>
      <label className="stage-review-check"><input type="checkbox" checked={plan.dateOnly} onChange={e=>update("dateOnly",e.target.checked)}/>仅按日期比较</label>
      <p>按事件发生日期归期，同比对齐相同日期与截止，缺失不填零。</p></div>}
    </section>
    <section className="stage-review-section" aria-label="回顾材料"><h2>这次看哪些资料</h2>
     <div className="stage-review-modes review-source-modes" role="group" aria-label="材料来源">{([["paste","贴入本次材料"],["work","接续已有事项"]] as const).map(([key,label])=><button type="button" key={key} aria-pressed={sourceMode===key} onClick={()=>{if(key===sourceMode)return;void inspect("",true);setSourceMode(key);}}>{label}</button>)}</div>
     {sourceMode==="paste"?<MaterialInput input={paste} onChange={setPaste}/>:<>
      <label>原事项<select aria-label="回顾资料事项" value={workId} onChange={e=>void inspect(e.target.value,true)}><option value="">选择已有事项</option>{works.map(w=><option key={w.id} value={w.id}>{w.goal}</option>)}</select></label>
      {listError&&<p className="stage-review-error" role="alert">{listError}</p>}
      <p className="stage-review-muted">沿用原事项当前的授权与预算。需要更多资料时，在原事项中调整。</p>
      {busy&&!writing.current&&<p className="stage-review-muted" role="status">正在核对事项与资料范围…</p>}
      {scopePreview&&<details className="stage-review-sources"><summary>本次可用 {scopePreview.count} 份资料</summary><p>{scopePreview.description}</p>{scopePreview.items.map((s,i)=><p key={i}>{s.title}{s.path&&" · "+s.path}</p>)}</details>}
      {workId&&verifiedId===workId&&<><button className="review-disclosure" type="button" aria-expanded={addMaterial} onClick={()=>setAddMaterial(!addMaterial)}>补贴新材料<ChevronDown size={14}/></button>
       {addMaterial&&<MaterialInput input={supplement} onChange={setSupplement}/>}</>}
      {workId&&!busy&&!verifiedId&&<button type="button" onClick={()=>void inspect(workId,false)}>重新核对事项</button>}
     </>}
    </section>
    <section className="stage-review-section" aria-label="回顾问题与选项">
     <label className="review-question-label">想弄清什么（选填）<textarea aria-label="回顾问题" maxLength={1200} rows={2} value={plan.question} placeholder="留空时，按所选方式回看这次材料。" onChange={e=>update("question",e.target.value)}/></label>
     <button className="review-disclosure" aria-expanded={showOptions} type="button" onClick={()=>setShowOptions(!showOptions)}>可选切面与补充选项<ChevronDown size={14}/></button>
     {showOptions&&<div className="review-options"><fieldset><legend>可选切面（留空则不限）</legend><div className="stage-review-themes">{["消费","健康","阅读","影视娱乐"].map(theme=><button type="button" key={theme} aria-pressed={plan.themes.includes(theme)} onClick={()=>update("themes",plan.themes.includes(theme)?plan.themes.filter(t=>t!==theme):[...plan.themes,theme])}>{theme}</button>)}</div></fieldset>
      <label>其他关注点<input maxLength={200} value={plan.focus} onChange={e=>update("focus",e.target.value)}/></label>
      <label className="stage-review-check"><input type="checkbox" checked={plan.extraDiscoveries} onChange={e=>update("extraDiscoveries",e.target.checked)}/>回答后补充值得留意的线索</label>
     </div>}
    </section>
   </fieldset>
   <footer className="stage-review-footer"><p className="stage-review-muted">{!canPrepare?"贴入一段材料，或选择一个已有事项后即可保存准备。":"保存问题与材料后，由你在助手中确认开始。"}</p>
    <div className="review-actions">{view&&adjusting&&<button type="button" onClick={()=>setAdjusting(false)}>返回本次回顾</button>}
    <button type="submit" className="stage-review-primary" disabled={busy||!canPrepare}>保存准备（不启动模型）</button></div></footer>
  </form>:view&&<section ref={result} tabIndex={-1} className="stage-review-section review-result" aria-label="已保存回顾">
   <div className="stage-review-section-heading"><span className={"review-badge "+(view.answer?"is-active":"is-pending")}>{view.answer?"已有回顾结果":"已准备 · 待助手确认"}</span><button type="button" disabled={busy} onClick={()=>void inspect(view.workId,false)}><RefreshCw size={14}/>核对更新</button></div>
   <h2>本次回顾</h2><h3 className="review-result-question">{view.config.question}</h3>
   {view.answer?<><section className="stage-review-answer" aria-label="回顾正文"><p className="stage-review-muted">生成于 {displayTime(new Date(view.answer.createdAt).toISOString())} · 仅覆盖本次所示资料</p>
    {renderAnswer?renderAnswer(view.answer.markdown):<p className="review-lines">{view.answer.markdown}</p>}</section>
    <details className="stage-review-sources"><summary>本次范围与时间窗口</summary><ReviewWindow view={view}/></details></>:<ReviewWindow view={view}/>}
   {view.calculations?.map(calc=><div key={calc.id} className="stage-review-calculation"><h3>已核对字段的计算 {calc.current===false&&<span className="review-badge is-pending">待复核</span>}</h3>
    <div className="stage-review-table" tabIndex={0} aria-label="回顾指标计算表"><table><thead><tr><th>指标</th><th>本期</th><th>上期</th><th>差额</th><th>同比</th></tr></thead><tbody>{calc.metrics.map((m,i)=><tr key={i}><th>{m.label}<small>{m.unit} · {m.status}</small></th><td>{m.current??"资料不足"}</td><td>{m.previous??"资料不足"}</td><td>{m.difference??"不可比"}</td><td>{m.percent==null?"—":m.percent+"%"}</td></tr>)}</tbody></table></div>
    <p className="stage-review-muted">排除或待核对 {calc.excluded} 条，计算仅覆盖所示资料。</p></div>)}
   {view.inputs.length>0&&<details className="stage-review-sources"><summary><FileText size={14}/>查看或更正已贴入原文与版本</summary>
    {view.inputs.map(item=><div className="stage-review-input" key={item.id}><span>{natureNames[item.nature]} · 版本 {item.version}{item.withdrawn?" · 已撤回":""}</span>
     {!item.withdrawn&&<blockquote>{item.text}</blockquote>}{revise&&!item.withdrawn&&<div><button type="button" disabled={busy} onClick={()=>setEditing({...item})}>更正原文</button><button type="button" disabled={busy} onClick={()=>void edit({...item,withdrawn:true})}>撤回这段材料</button></div>}</div>)}</details>}
   {editing&&<div className="stage-review-edit"><label>更正原文<textarea aria-label="更正回顾笔记" maxLength={3000} rows={4} value={editing.text} onChange={e=>setEditing({...editing,text:e.target.value})}/></label>
    <button type="button" disabled={busy||!editing.text.trim()} onClick={()=>void edit(editing)}>保存新版本</button><button type="button" disabled={busy} onClick={()=>setEditing(null)}>取消</button><p className="stage-review-muted">旧版本保留，依赖这段材料的内容需重新核对。</p></div>}
   <div className="review-actions review-secondary"><button type="button" disabled={busy} onClick={adjust}>调整回顾设置</button><button type="button" disabled={busy} onClick={newReview}>新建另一份回顾</button></div>
   <footer className="stage-review-footer">{!view.answer&&<p className="stage-review-muted">问题与材料已保存。前往助手确认范围与额度后开始回顾。</p>}
    <button type="button" className="stage-review-primary" disabled={busy} onClick={()=>onOpenWork(view.workId)}>{view.answer?"查看原回答与引用":"去助手确认并开始回顾"}<ArrowUpRight size={15}/></button></footer>
  </section>}
 </article></div>;
}
