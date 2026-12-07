import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useModalFocus } from "./useModalFocus";

type Draft = { document:string; draftToken:string };
const call = <T,>(args:Record<string,unknown>) => invoke<T>("agent_investigation",{args});
export const skillPackagesChanged = "hub:agent-skill-packages-changed";

export function AgentInvestigationSkillDraft({workId,runId,disabled}: {workId:string;runId:string;disabled:boolean}) {
  const [open,setOpen]=useState(false),[draft,setDraft]=useState<Draft|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const trigger=useRef<HTMLButtonElement>(null),dialog=useRef<HTMLElement>(null);
  const mounted=useRef(false),inFlight=useRef(false),requestId=useRef<string|null>(null);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  function close() {
    if(inFlight.current)return;
    setOpen(false);setDraft(null);setError("");requestId.current=null;
    requestAnimationFrame(()=>trigger.current?.focus());
  }
  useModalFocus({active:open,containerRef:dialog,onDismiss:close});
  async function run(operation:()=>Promise<void>) {
    if(disabled||inFlight.current)return;
    inFlight.current=true;setBusy(true);setError("");
    try{await operation();}
    catch(reason){if(mounted.current)setError(String(reason));}
    finally{inFlight.current=false;if(mounted.current)setBusy(false);}
  }
  const generate=()=>run(async()=>{
    setNotice("");setOpen(true);
    const next=await call<Draft>({action:"skillPackageInvestigationDraft",workId,runId});
    if(mounted.current)setDraft(next);
  });
  const save=()=>run(async()=>{
    if(!draft)return;
    requestId.current??=crypto.randomUUID();
    await call({action:"skillPackageSaveInvestigationDraft",workId,runId,...draft,clientRequestId:requestId.current,confirmed:true});
    window.dispatchEvent(new Event(skillPackagesChanged));
    if(mounted.current){
      setOpen(false);setDraft(null);requestId.current=null;
      setNotice("已保存到技能包，可在后续调查中选用。");
      requestAnimationFrame(()=>trigger.current?.focus());
    }
  });
  const size=new TextEncoder().encode(draft?.document??"").length;
  return <>
    <button ref={trigger} type="button" disabled={disabled||busy} onClick={()=>void generate()}>提炼为技能草稿</button>
    {notice&&<p role="status" className="agent-note">{notice}</p>}
    {open&&createPortal(<div className="agent-reference-overlay">
      <section ref={dialog} className="agent-reference-modal agent-memory-manager" role="dialog" aria-modal="true" aria-label="审阅技能草稿" tabIndex={-1}>
        <header className="agent-popover-header"><strong>审阅技能草稿</strong>
          <button type="button" aria-label="关闭技能草稿" disabled={busy} onClick={close}><X size={17}/></button>
        </header>
        <div className="agent-memory-list">
          {draft?<form className="agent-memory-editor" onSubmit={event=>{event.preventDefault();void save();}}>
            <label>SKILL.md<textarea rows={16} value={draft.document} disabled={busy||disabled} onChange={event=>{
              requestId.current=null;setDraft({...draft,document:event.target.value});
            }}/></label>
            {size>65_536&&<p role="alert">SKILL.md 须在 64 KiB 以内。</p>}
            <div className="agent-memory-actions">
              <button type="submit" className="agent-memory-primary" disabled={busy||disabled||!draft.document.trim()||size>65_536}>确认保存为技能包</button>
              <button type="button" disabled={busy} onClick={close}>取消</button>
            </div>
          </form>:busy&&<p role="status">正在提炼取证步骤…</p>}
          {error&&<p role="alert">{error}</p>}
        </div>
      </section>
    </div>,document.body)}
  </>;
}
