import { useState } from "react";
import { Check, Pencil } from "lucide-react";
import AxisProtectedMarkdown from "./AxisProtectedMarkdown";
import { parseStructuredMarkdown } from "./AxisMarkdownStructure";
import AxisMarkdownTableEditor from "./AxisMarkdownTableEditor";
import { sourceInput } from "./standalone-editor/document";

export default function AxisStructuredBlock({ source, write, history }: {
  source: string; write: (source: string, separateHistory?: boolean) => boolean; history: (redo: boolean) => boolean;
}) {
  const [editing, setEditing] = useState(false), [error, setError] = useState("");
  const data = parseStructuredMarkdown(source);
  if (!data) return null;
  if (data.kind === "table") return <AxisMarkdownTableEditor source={source} data={data} write={write} history={history} />;
  const title = "代码块";
  function commit(next: string | null) {
    if (next !== null && parseStructuredMarkdown(next) && write(next)) setError("");
    else setError("语言标识或围栏包含特殊字符，请在源码模式中编辑。");
  }
  return <div className="axis-md-structured" onDoubleClick={() => setEditing(true)} onKeyDown={e => {
    if (!editing || e.nativeEvent.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && ["y", "z"].includes(e.key.toLowerCase())) {
      e.preventDefault(); e.stopPropagation(); history(e.shiftKey || e.key.toLowerCase() === "y");
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); setEditing(false); setError("");
    }
  }}>
    <button type="button" className="axis-md-structure-toggle" aria-label={(editing ? "完成编辑" : "编辑") + title}
      title={(editing ? "完成编辑" : "编辑") + title} onClick={() => { setEditing(!editing); setError(""); }}>
      {editing ? <Check /> : <Pencil />}</button>
    {!editing ? <AxisProtectedMarkdown source={source} /> : <>
      <label className="axis-md-code-language">语言
        <input aria-label="代码语言" value={data.language} onChange={e => commit(source.replace(/^`{3}[^\r\n]*/, () => "```" + e.target.value))} />
      </label>
      <div className="axis-md-code"><span className="axis-md-code-gutter" aria-hidden="true"
        data-numbers={data.code.split("\n").map((_, i) => i + 1).join("\n")} />
        <textarea autoFocus aria-label="代码内容" wrap="off" spellCheck={false} className="axis-md-code-input"
          value={data.code} rows={Math.max(1, data.code.split("\n").length)}
          onChange={e => commit(sourceInput(source, "```" + data.language + "\n" + e.target.value + "\n```", source))} />
      </div>
    </>}
    {error && <span role="status">{error}</span>}
  </div>;
}
