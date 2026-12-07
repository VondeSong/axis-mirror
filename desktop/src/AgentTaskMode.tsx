import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { policyNames, type ResearchTopic } from "./AgentResearch";
import { CalendarCheck2, Check, ChevronDown, FolderBookmark, Goal, PinOff, Sparkles, Tags, X } from "lucide-react";
import { useAgentPopover } from "./useAgentPopover";

export function AgentTaskMode({ title, disabled, tagMode = false, goalMode = false, planMode = false, goalDisabled = false, activeTopic, onGeneral, onGoal, onPlan, onTag, onTopics, onUsage, onTopic, onUnpinTopic }: {
  title: string; disabled: boolean; selectedSkills?: string[]; tagMode?: boolean;
  goalMode?: boolean; planMode?: boolean; goalDisabled?: boolean; onGoal?: () => void; onPlan?: () => void;
  onGeneral: () => void; onTag: () => void;
  activeTopic?: ResearchTopic; onUnpinTopic?: (topic:ResearchTopic)=>Promise<void>;
  onTopic?:(topic:ResearchTopic)=>void;onTopics: () => void; onUsage: () => void;
}) {
  const popover = useAgentPopover();
  const [topics,setTopics]=useState<ResearchTopic[]>([]);
  const [error,setError]=useState("");
  const choose = (action: () => void) => { popover.close(); action(); };
  const mode = tagMode ? "标签助手" : planMode ? "任务规划" : goalMode ? "目标模式" : activeTopic ? "专题" : "标准";
  const pinned = topics.filter(topic => topic.pinned);
  return <details ref={popover.ref} className="agent-task-mode" data-mode={mode} name="hub-agent-header" onToggle={event=>{if(event.target===event.currentTarget&&event.currentTarget.open){setError("");void invoke<{topics:ResearchTopic[]}>("agent_investigation",{args:{action:"researchTopics"}}).then(v=>setTopics(Array.isArray(v?.topics)?v.topics:[])).catch(e=>{setTopics([]);setError(String(e));});}}}>
    <summary aria-label="任务模式" title={tagMode ? "标签助手" : planMode ? "任务规划" : activeTopic?.title || title} aria-description={`当前模式：${mode}`}>
      {mode!=="标准" && <i className="agent-mode-dot" data-mode={mode} aria-hidden="true"/>}
      <span className="agent-mode-title">{activeTopic && mode==="专题" ? activeTopic.title : mode}</span><ChevronDown size={13} aria-hidden="true"/>
    </summary>
    <section className="agent-mode-menu" aria-label="任务模式">
      <div className="agent-mode-heading"><strong>任务模式</strong><button type="button" aria-label="关闭任务模式" onClick={() => popover.close(true)}><X size={16}/></button></div>
      <button type="button" className="agent-menu-choice" disabled={disabled} aria-pressed={mode==="标准"} onClick={() => choose(onGeneral)}><i className="agent-mode-glyph"><Sparkles size={14} aria-hidden="true"/></i><span><strong>通用助手</strong><small>自由提问，保留当前对话与设置</small></span>{mode==="标准" && <Check size={14} aria-hidden="true"/>}</button>
      {onPlan && <button type="button" className="agent-menu-choice" data-mode="plan" disabled={disabled} aria-pressed={planMode} onClick={() => choose(onPlan)}><i className="agent-mode-glyph"><CalendarCheck2 size={14} aria-hidden="true"/></i><span><strong>任务规划</strong><small>带入实时待办与配额约束，对话调整并一键排入今天</small></span>{planMode && <Check size={14} aria-hidden="true"/>}</button>}
      {onGoal && <button type="button" className="agent-menu-choice" data-mode="goal" disabled={disabled || goalDisabled} aria-pressed={goalMode} onClick={() => choose(onGoal)}><i className="agent-mode-glyph"><Goal size={14} aria-hidden="true"/></i><span><strong>目标模式</strong><small>按完成条件推进，遇到阻碍时暂停</small></span>{goalMode && <Check size={14} aria-hidden="true"/>}</button>}
      <button type="button" className="agent-menu-choice" data-mode="tag" disabled={disabled} aria-pressed={tagMode} onClick={() => choose(onTag)}><i className="agent-mode-glyph"><Tags size={14} aria-hidden="true"/></i><span><strong>标签助手</strong><small>起草定义、查找漏标、比较关系</small></span>{tagMode && <Check size={14} aria-hidden="true"/>}</button>

      <div className="agent-mode-group">
        <div className="agent-mode-group-heading"><strong>置顶专题</strong><button type="button" className="agent-mode-link" onClick={() => choose(onTopics)}>全部专题 ({topics.length}) ›</button></div>
        {onTopic&&pinned.map(topic=><div className="agent-mode-pin-row" key={topic.id}><button type="button" className="agent-menu-choice" data-mode="topic" disabled={disabled} aria-current={activeTopic?.id===topic.id||undefined} onClick={()=>choose(()=>onTopic(topic))}><i className="agent-mode-glyph"><FolderBookmark size={14} aria-hidden="true"/></i><span><strong>{topic.title}</strong><small>{policyNames[topic.policy]} · {topic.grant.notes.length} 篇 · {topic.grant.libraryIds.length} 库</small></span>{activeTopic?.id===topic.id&&<Check size={14} aria-hidden="true"/>}</button>{onUnpinTopic&&<button type="button" className="agent-mode-unpin" disabled={disabled} aria-label={`取消置顶专题 ${topic.title}`} onClick={()=>void onUnpinTopic(topic).then(()=>setTopics(current=>current.map(t=>t.id===topic.id?{...t,pinned:false}:t))).catch(e=>setError(String(e)))}><PinOff size={14}/></button>}</div>)}
      </div>
      {error&&<p role="alert">{error}</p>}
      <footer className="agent-mode-footer"><span>执行安排 · 自动</span><button type="button" className="agent-mode-link" onClick={() => choose(onUsage)}>查看任务状态</button></footer>
    </section>
  </details>;
}
