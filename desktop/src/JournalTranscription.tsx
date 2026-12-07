export type Transcript={id:string;recordId:string;source:string;provider:string;binding:string;state:string;text:string;offset:number;replay?:boolean;error?:string;edited?:string;applied?:boolean;audioHash?:string;cancelPending?:boolean;model?:string;mode?:"file"|"realtime"};
export function JournalTranscript({value,onChange,onApply}:{value:Transcript;onChange:(value:Transcript)=>void;onApply:()=>void}) {
 const text=value.edited??value.text;
 const provider=value.provider==="openai"?"OpenAI":"阿里";
 return <section className="journal-transcript" aria-label={provider+"识别文字"}>
  <header><strong>{provider} · {text.trim() ? "已保存的转写文字" : "没有转写文字"}</strong></header>
  <textarea aria-label={provider+"转写结果"} value={text} readOnly={value.applied} onChange={e=>onChange({...value,edited:e.target.value})}/>
  <button type="button" disabled={!text.trim()||value.applied} onClick={onApply}>{value.applied?"已加入文字":"加入补充文字"}</button>
 </section>;
}
