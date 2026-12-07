import { Check, Info, Search, X } from "lucide-react";
import { useState } from "react";
import { CloudAgentSheet } from "./CloudAgentMaterials";

export type ModelSelection = { model: string; speed?: "standard" | "fast"; effort?: string };
export type CloudAccount = { state: "unknown" | "ready" | "login" | "quota"; plan?: string; model?: string; limits?: { usedPercent?: number; windowDurationMins?: number; resetsAt?: number }[] };
export type SkillChoice = { name: string; title: string; description?: string; methodVersion: string; paths: string[] };
export type BoundSkill = { name: string; version: string; paths: string[] };
export const modelLabel = (model: string) => model.replace(/^gpt-/i, "GPT-").replace(/-(sol|astra|terra|luna)$/i, " $1").replace(/\b(sol|astra|terra|luna)\b/gi, value => value[0].toUpperCase() + value.slice(1).toLowerCase());
export function CloudSkillSheet({ skills, chosen, paths, bound, loadingError, onRetry, onChoose, onClose }: {
  skills?: SkillChoice[]; chosen?: SkillChoice; paths: string[]; bound?: BoundSkill; loadingError?: string;
  onRetry: () => void; onChoose: (skill?: SkillChoice, paths?: string[]) => void | Promise<void>; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [picked, setDetail] = useState<SkillChoice | undefined>(chosen);
  const detail = picked ?? (bound ? skills?.find(item => item.methodVersion === bound.version) : undefined);
  const [files, setFiles] = useState(paths);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const fixed = Boolean(bound);
  const referencePaths = fixed ? bound!.paths.filter(path => path !== "SKILL.md") : detail?.paths ?? [];
  const showFixed = fixed && !detail;
  const visible = skills?.filter(item => `${item.title} ${item.name} ${item.description || ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  async function choose(skill?: SkillChoice, selectedPaths: string[] = []) {
    if (adding) return;
    setAdding(true); setError("");
    try { await onChoose(skill, selectedPaths); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); if (skill) { setDetail(skill); setFiles(selectedPaths); } }
    finally { setAdding(false); }
  }
  return <CloudAgentSheet title={showFixed ? "本对话的技能" : detail ? `/${detail.name}` : "技能"} compact expanded={Boolean(detail || (skills?.length ?? 0) > 3)} busy={adding} onClose={onClose} onBack={detail && !fixed ? () => setDetail(undefined) : undefined}>
    {error && <p role="alert">{error}</p>}
    {showFixed ? <div className="cloud-preferences-body"><h3>{bound!.name}</h3><p className="cloud-preferences-note">此版本已固定到本对话。新建对话可使用其他技能或版本。</p><ul className="cloud-skill-bound-files">{bound!.paths.map(path => <li key={path}>{path}</li>)}</ul></div> : detail ? <>
      <div className="cloud-preferences-body"><h3 className="cloud-preferences-heading">{detail.title}</h3><p className="cloud-skill-description">{detail.description || "使用此技能的已保存文字方法协助回答。"}</p>
        <details className="cloud-skill-resources"><summary>配套文件 · {referencePaths.length}</summary>
          <p className="cloud-preferences-note">默认加入配套文字。正文引用的文件需保留，正文与配套文字合计最多 48 KiB。</p>
          <div className="cloud-skill-files">{referencePaths.map(path => fixed ? <div className="cloud-skill-fixed-file" key={path}><Check size={19} aria-hidden="true"/><span>{path.split("/").pop()}<small>{path.slice(0, path.lastIndexOf("/") + 1)}</small></span><small>已加入</small></div> : <label key={path}><input type="checkbox" disabled={adding} checked={files.includes(path)}
            onChange={event => setFiles(old => event.target.checked ? [...old, path] : old.filter(value => value !== path))}/><span>{path.split("/").pop()}<small>{path.slice(0, path.lastIndexOf("/") + 1)}</small></span></label>)}</div>
        </details>
        <details className="cloud-skill-version"><summary>版本信息</summary><p>{detail.methodVersion}</p></details>
      </div><footer className="cloud-preferences-footer"><p className="cloud-preferences-note">{fixed ? "本对话已固定此版本；新建对话可更换技能。" : "添加后仍需发送消息；首次发送会固定此版本。"}</p>
        {!fixed && <button type="button" className="cloud-agents-primary" disabled={adding} onClick={() => void choose(detail, files)}>{adding ? "正在检查技能文件…" : "添加到消息"}</button>}</footer>
    </> : <>
      <label className="cloud-skill-search"><Search size={18}/><input aria-label="搜索技能" placeholder="搜索技能" value={query} onChange={event => setQuery(event.target.value)}/>{query && <button type="button" aria-label="清除技能搜索" onClick={() => setQuery("")}><X size={16}/></button>}</label>
      <div className="cloud-preferences-body cloud-skill-list">{loadingError ? <><p role="alert">{loadingError}</p><button type="button" onClick={onRetry}>重新读取技能</button></> : !skills ? <p role="status">正在读取本机技能…</p> : !visible?.length ? <p>{query ? "没有匹配的技能。" : "本机还没有可用的文字技能。"}</p> : visible.map(item => <div className="cloud-skill-row" key={item.methodVersion}>
        <button type="button" disabled={adding} aria-label={`添加技能 ${item.title}`} onClick={() => void choose(item, chosen?.methodVersion === item.methodVersion ? paths : item.paths)}><span><strong>/{item.name}</strong><span>{item.description || item.title}</span><small>{item.paths.length ? `附 ${item.paths.length} 份配套文字` : "文字技能"}</small></span>{chosen?.methodVersion === item.methodVersion && <Check size={18}/>}</button>
        <button type="button" disabled={adding} className="cloud-skill-info" aria-label={`查看技能 ${item.title} 的详情`} onClick={() => { setError(""); setFiles(chosen?.methodVersion === item.methodVersion ? paths : item.paths); setDetail(item); }}><Info size={19}/></button>
      </div>)}</div>
      <p className="cloud-preferences-note">{adding ? "正在检查技能文件…" : "添加的技能与配套文字会随下一条消息发送。"}</p>
      {chosen && <button type="button" disabled={adding} onClick={() => void choose()}>移除待发送技能</button>}
    </>}
  </CloudAgentSheet>;
}
