import {useLayoutEffect, useRef, type ReactNode, type RefObject} from "react";
import {ArrowUp, ChevronDown, FileText, Plus, X} from "lucide-react";
import type {AgentMaterial} from "./AgentMaterials";
import type {InsightCandidate,InsightSource} from "./InsightTypes";
import {findingSections} from "./InsightFindingText";
import "./InsightQuestionComposer.css";

export type InsightQuestionIntent = {question?: string; materials?: AgentMaterial[]; launchKey?: string};
export type FindingCommand = "keep" | "maintain" | "revise";

// Only explicit save requests take action. Questions and ordinary prose always go to the model.
export function findingCommand(value: string): FindingCommand | undefined {
  const command = value.trim().replace(/[。！!]$/, "").replace(/^请(?:帮我)?|^帮我/, "");
  if (/^(更新这条(?:判断|发现|洞察)?|采用这次修订|采纳这次修订)$/.test(command)) return "revise";
  if (/^(维持原判断|维持这条判断|维持判断并留记录)$/.test(command)) return "maintain";
  if (/^(保留(?:这条(?:发现|判断|洞察)?)?|保存这条(?:发现|判断|洞察)?)$/.test(command)) return "keep";
}

export function QuestionCitations({items,label,onRead}:{
  items:InsightSource[];label:string;onRead:(source:InsightSource["excerpt"])=>void;
}) {
  return <>{items.map((s,index)=><details className="insight-question-result" key={s.evidenceId+index}>
    <summary>{label} · {s.excerpt.title}</summary>
    <blockquote>{s.quote||s.excerpt.content.slice(0,280)}</blockquote>
    <button type="button" onClick={()=>onRead(s.excerpt)}>查看原文位置</button>
  </details>)}</>;
}

export function QuestionDialog({title, onClose, children, footer, returnFocus}: {title:string; onClose:()=>void; children:ReactNode; footer?:ReactNode; returnFocus?:RefObject<HTMLElement|null>}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    const trigger = document.activeElement;
    if (node.showModal) node.showModal(); else node.open = true;
    const first = node.querySelector<HTMLElement>('input[type="search"]:not(:disabled), [data-dialog-focus]');
    (first ?? node.querySelector("button"))?.focus({preventScroll:true});
    return () => {
      node.close?.();
      const target = returnFocus?.current ?? trigger;
      if (target instanceof HTMLElement && target.isConnected) target.focus({preventScroll:true});
    };
  }, [returnFocus]);
  return <dialog ref={ref} className="insights-dialog insight-question-dialog" aria-label={title}
    onKeyDown={e=>{if(e.key==="Escape"&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();e.stopPropagation();onClose();}}}
    onCancel={e=>{e.preventDefault();onClose();}}
    onClick={e=>{if(e.target===e.currentTarget){const rect=e.currentTarget.getBoundingClientRect(); if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)onClose();}}}>
    <header><h2>{title}</h2><button type="button" className="icon-button" aria-label="关闭对话框" onClick={onClose}><X size={18}/></button></header>
    <div className="insight-question-dialog-body">{children}</div>
    {footer&&<footer>{footer}</footer>}
  </dialog>;
}

export function InsightQuestionComposer({value, setValue, busy, hasAnswer, hasTarget, sources, inputRef,
  scopeLabel, onScope, onMaterials, onSubmit, message, choices, onChoose}: {
  value: string; setValue: (v:string)=>void; busy:boolean; hasAnswer:boolean; hasTarget:boolean;
  sources:string[]; inputRef:RefObject<HTMLTextAreaElement|null>; scopeLabel:string; onScope?:()=>void;
  onMaterials:()=>void; onSubmit:()=>void; message:string;
  choices:InsightCandidate[]; onChoose:(candidate:InsightCandidate)=>void;
}) {
  const composing = useRef(false);
  function submit() {
    if (busy || !value.trim()) return;
    if (value.trim() === "/资料") {setValue(""); onMaterials(); return;}
    onSubmit();
  }
  return <section className="insight-question-panel" aria-label="向资料提问">
    {(hasAnswer || hasTarget) && <label htmlFor="insight-question-input">{hasAnswer ? "继续追问" : "想核对这条判断的哪一点？"}</label>}
    <form onSubmit={event=>{event.preventDefault();submit();}}>
      <textarea ref={inputRef} id="insight-question-input" aria-label="洞察问题" rows={hasAnswer ? 2 : 3} maxLength={1200} value={value} disabled={busy}
        placeholder={hasAnswer ? "还想核对什么？" : "直接写下问题，也可以输入 /资料 添加具体笔记"}
        onChange={event=>setValue(event.target.value)}
        onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}}
        onKeyDown={event=>{if(event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !composing.current && event.keyCode!==229) {
          event.preventDefault();submit();
        }}}/>
      {sources.length>0&&<ul aria-label="本次资料">{sources.map((title,i)=><li key={i}><FileText size={13}/>{title}</li>)}</ul>}
      <div className="insight-question-actions">
        <button type="button" disabled={busy} onClick={onMaterials} title="添加资料线索（/资料）" aria-haspopup="dialog"><Plus size={14}/>添加线索</button>
        {onScope && <button type="button" disabled={busy} onClick={onScope} aria-haspopup="dialog">范围：{scopeLabel}<ChevronDown size={13}/></button>}
        <button type="submit" className="insights-primary" disabled={busy||!value.trim()}><ArrowUp size={14}/>{hasAnswer ? "发送" : "提问"}</button>
      </div>
    </form>
    {message&&<p role="status">{message}</p>}
    {choices.length>0&&<div className="insight-question-options">{choices.map(candidate=><button type="button"
      disabled={busy} key={candidate.findingPointer} onClick={()=>onChoose(candidate)}>
      {(findingSections(candidate.text??"").body || candidate.text || "选择发现").slice(0,100)}
    </button>)}</div>}
  </section>;
}
