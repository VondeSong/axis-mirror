import { useId, useState, type FormEvent } from "react";
import {
  Bold, Code2, FileText, Highlighter, Info, Italic, List, ListOrdered,
  PanelRightClose, PanelRightOpen, Quote, SquareCheck, Strikethrough, Table2,
} from "lucide-react";
import type { Row } from "./PreviewEditSync";
import { appearanceStyle, MarkdownAppearancePanel, type MarkdownAppearance } from "./AxisMarkdownAppearance";
import type { AxisInlineStyle, AxisTextBlock, sidebarFormat } from "./AxisMarkdownCommands";
import MarkdownInfo from "./AxisMarkdownInfo";
import AxisMarkdownInsertPanel, { type AxisInsertItem } from "./AxisMarkdownInsertPanel";
import "./AxisMarkdownSidebar.css";

export { axisToolMime, isInsertItem, parseAxisToolPayload, type AxisInsertItem } from "./AxisMarkdownInsertPanel";
const headingTiles = [
  ["h1", "标题", "一级标题"], ["h2", "副标题", "二级标题"], ["h3", "标题", "三级标题"],
  ["h4", "小标题", "四级标题"], ["body", "正文", "正文"], ["h6", "说明", "六级标题"],
] as const;
const formatGroups = [
  [["bold", "粗体", Bold], ["italic", "斜体", Italic], ["strike", "删除线", Strikethrough], ["code", "行内代码", Code2]],
  [["task", "待办事项", SquareCheck], ["quote", "引用", Quote], ["bullet", "项目符号列表", List], ["numbered", "编号列表", ListOrdered]],
] as const;
export type AxisSidebarAction = AxisInsertItem | "note" | AxisTextBlock | AxisInlineStyle | { type: "table"; rows: number; columns: number };

const tabs = ["插入", "格式", "样式", "信息"] as const;
export default function AxisMarkdownSidebar({ onAction, hasFiles, rows, open, toggle, format, appearance,
  onAppearance, documentTitle, extended }: {
  onAction: (action: AxisSidebarAction) => void;
  hasFiles: boolean;
  rows: Row[];
  open: boolean;
  toggle?: () => void;
  format: ReturnType<typeof sidebarFormat>;
  appearance: MarkdownAppearance;
  onAppearance: (value: MarkdownAppearance) => void;
  documentTitle?: string;
  extended: boolean;
}) {
  const [tab, setTab] = useState<typeof tabs[number]>("插入");
  const id = useId();
  const title = documentTitle || rows.find(row => /^# [^\n]+$/.test(row.text))?.text.slice(2);
  return <aside className="axis-md-tools" aria-label="Markdown 工具栏" style={appearanceStyle(appearance)}>
    <div className="axis-md-tools-head">
      {open && <div role="tablist" aria-label="Markdown 工具" onKeyDown={event => {
        const index = tabs.indexOf(tab);
        const next = event.key === "ArrowRight" ? (index + 1) % tabs.length :
          event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length :
          event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault();
        setTab(tabs[next]);
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next].focus();
      }}>{tabs.map((name, index) => <button key={name} type="button" role="tab" id={id + index}
        aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} aria-controls={id + "panel"}
        onClick={() => setTab(name)}>{name}</button>)}</div>}
      {toggle && <button type="button" className="axis-md-tools-toggle" title={open ? "收起 Markdown 工具栏" : "展开 Markdown 工具栏"}
        aria-expanded={open} aria-controls={id + "panel"} onClick={toggle}>
        {open ? <PanelRightClose /> : <PanelRightOpen />}
      </button>}
    </div>
    <div role="tabpanel" id={id + "panel"} aria-labelledby={open ? id + tabs.indexOf(tab) : undefined}
      hidden={!open} className="axis-md-tools-panel">
      {open && tab === "插入" && <AxisMarkdownInsertPanel hasFiles={hasFiles} extended={extended} onAction={onAction} />}
      {open && tab === "格式" && <>
        <section className="axis-md-format-section"><h3>文本</h3>
          <div className="axis-md-format-grid">{headingTiles.filter(([key]) => extended || (key !== "h4" && key !== "h6")).map(([key, name, label]) =>
            <button type="button" key={key} data-format={key} title={label} aria-label={label} disabled={!format.writable}
              aria-pressed={format.block === key} onMouseDown={e => e.preventDefault()} onClick={() => onAction(key)}>{name}</button>)}</div>
        </section>
        <section className="axis-md-format-section"><h3>分组</h3>
          <div className="axis-md-format-pair"><button type="button" onClick={() => onAction("page")} disabled={!format.anchored}><FileText />页面</button>
            {extended && <button type="button" onClick={() => onAction("table")} disabled={!format.anchored}><Table2 />表格</button>}</div>
        </section>
        <div className="axis-md-format-bars">{formatGroups.map((group, index) => <div key={index} role="group" aria-label={index ? "段落格式" : "文字格式"}>
          {group.filter(([key]) => extended || (key !== "strike" && key !== "code")).map(([key, label, Icon]) =>
            <button key={key} type="button" aria-label={label} title={label} disabled={!format.writable}
              aria-pressed={format.block === key || format.mark === key} onMouseDown={e => e.preventDefault()}
              onClick={() => onAction(key)}><Icon aria-hidden="true" /></button>)}</div>)}</div>
        <section className="axis-md-format-section"><h3>装饰</h3>
          <div className="axis-md-format-pair"><button type="button" aria-pressed={format.mark === "highlight"} disabled={!format.writable}
            onMouseDown={e => e.preventDefault()} onClick={() => onAction("highlight")}><Highlighter />高亮</button>
            <button type="button" disabled={!format.anchored} onClick={() => onAction("note")}><Info />提示块</button></div>
        </section>
        {extended && <details className="axis-md-more-formats" open={format.block === "h5" || undefined}><summary>更多标题</summary>
          <button type="button" disabled={!format.writable} aria-pressed={format.block === "h5"} onMouseDown={e => e.preventDefault()}
            onClick={() => onAction("h5")}>五级标题</button></details>}
      </>}
      {open && tab === "样式" && <MarkdownAppearancePanel value={appearance} onChange={onAppearance} title={title} />}
      {open && tab === "信息" && <MarkdownInfo rows={rows} title={title} />}
    </div>
  </aside>;
}

export function AxisPageTargetForm({ finish }: { finish: (target: string | null) => void }) {
  const [value, setValue] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    if (value.trim()) finish(value.trim());
  }
  return <form className="axis-md-page-target" onSubmit={submit} onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); finish(null); }
  }}>
    <label>目标页面<input autoFocus value={value} onChange={e => setValue(e.target.value)} required /></label>
    <button type="submit" disabled={!value.trim()}>插入页面链接</button>
    <button type="button" onClick={() => finish(null)}>取消</button>
  </form>;
}
