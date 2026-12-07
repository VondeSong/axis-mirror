import { useId, useState, type DragEvent } from "react";
import { CodeXml, Columns3, LayoutGrid, SquarePen, Table } from "lucide-react";

const blocks = [
  ["text", "文本"], ["page", "页面"], ["card", "卡片"], ["file", "文件附件"], ["image", "图片"],
  ["unsplash", "插入 Unsplash 图片"], ["codeBlock", "代码块"], ["math", "公式（TeX）"], ["mermaid", "Mermaid 图表"], ["whiteboard", "白板"],
] as const;
const collections = [["table", "表格"], ["gallery", "图库"], ["kanban", "Kanban"]] as const;
const lines = [["dividerDots", "三点分隔线"], ["dividerDotted", "点状分隔线"], ["divider", "分隔线"], ["dividerBold", "粗分隔线"]] as const;
const tools = [...blocks, ...collections, ...lines, ["pageBreak", "分页符"]] as const;
type Tool = typeof tools[number][0];
const unavailable = {
  unsplash: "当前 Markdown 编辑器未接入 Unsplash 图片搜索。可通过“图片”插入已下载的照片。",
  whiteboard: "当前 Markdown 编辑器不支持编辑白板。可通过“图片”插入导出的白板。",
} as const;
function isUnavailable(tool: Tool): tool is keyof typeof unavailable {
  return Object.prototype.hasOwnProperty.call(unavailable, tool);
}
export type AxisInsertItem = Exclude<Tool, keyof typeof unavailable>;
type TableSize = { type: "table"; rows: number; columns: number };
type InsertAction = AxisInsertItem | TableSize;
export const axisToolMime = "application/x-axis-markdown-tool";
export function isInsertItem(value: string): value is AxisInsertItem {
  return tools.some(([kind]) => kind === value && !isUnavailable(kind));
}
export function parseAxisToolPayload(value: string): InsertAction | undefined {
  if (isInsertItem(value)) return value;
  const size = /^table:([1-5])x([1-8])$/.exec(value);
  if (size) return { type: "table", rows: Number(size[1]), columns: Number(size[2]) };
}
function beginDrag(event: DragEvent<HTMLButtonElement>, action: InsertAction) {
  const payload = typeof action === "string" ? action : `table:${action.rows}x${action.columns}`;
  event.dataTransfer.setData(axisToolMime, payload);
  event.dataTransfer.effectAllowed = "copy";
}

function ToolPreview({ kind }: { kind: Tool }) {
  switch (kind) {
    case "page": case "card": case "file": case "image":
      return <i aria-hidden="true" className={"axis-md-insert-picture " + kind} />;
    case "codeBlock": return <CodeXml aria-hidden="true" />;
    case "whiteboard": return <SquarePen aria-hidden="true" />;
    case "table": return <Table aria-hidden="true" />;
    case "gallery": return <LayoutGrid aria-hidden="true" />;
    case "kanban": return <Columns3 aria-hidden="true" />;
    case "pageBreak": return <i aria-hidden="true" className="axis-md-break-sample" />;
    case "dividerDots": case "dividerDotted": case "divider": case "dividerBold":
      return <i aria-hidden="true" className={"axis-md-line-sample " + kind} />;
    default:
      return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {kind === "text" && <><path d="M2 8V6.8A1.8 1.8 0 0 1 3.8 5h16.4A1.8 1.8 0 0 1 22 6.8V8m0 8v1.2a1.8 1.8 0 0 1-1.8 1.8H3.8A1.8 1.8 0 0 1 2 17.2V16M2 11v2m20-2v2" /><path d="m9 15 3-7 3 7m-4.9-2h3.8" strokeWidth="1.4" /></>}
        {kind === "unsplash" && <path fill="currentColor" stroke="none" d="M8.5 2h7v5h-7zM3 10h5.5v6h7v-6H21v11H3z" />}
        {kind === "math" && <path d="m2.2 12.6 2.1-.7 2.2 6.7L10 4.5h11M12.3 9.5l6.4 7.3m-6.4 0 6.4-7.3" />}
        {kind === "mermaid" && <><path d="M12 21v-5c0-4.8-2.4-8.3-6.7-11.1m6.7 10.4c.2-4.3 2.3-7.6 6.5-10.3" /><path d="m2 2.5 6.5.8L4.7 8zm20 0-6.5.8 3.8 4.7z" fill="currentColor" stroke="none" /></>}
      </svg>;
  }
}

function TablePicker({ choose }: { choose: (action: InsertAction) => void }) {
  const [cell, setCell] = useState(-1);
  const [lastFocus, setLastFocus] = useState(0);
  const columns = 8, rows = 5;
  const row = Math.floor(cell / columns), col = cell % columns;
  return <section className="axis-md-insert-group compact"><h2>插入表格</h2>
    <p className="axis-md-tools-hint">{cell < 0 ? "插入一个包含所选行数和列数的表格。" : (row + 1) + " 行 × " + (col + 1) + " 列"}</p>
    <div className="axis-md-table-picker" role="group" aria-label="选择表格行数和列数"
      onMouseLeave={() => setCell(-1)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setCell(-1); }}
      onKeyDown={e => {
        const index = Number((e.target as HTMLElement).dataset.index);
        const r = Math.floor(index / columns), c = index % columns;
        const next = { ArrowUp: Math.max(0, r - 1) * columns + c, ArrowDown: Math.min(rows - 1, r + 1) * columns + c,
          ArrowLeft: r * columns + Math.max(0, c - 1), ArrowRight: r * columns + Math.min(columns - 1, c + 1) }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        e.currentTarget.querySelectorAll("button")[next].focus();
      }}>
      {Array.from({ length: rows * columns }, (_, i) => {
        const r = Math.floor(i / columns), c = i % columns;
        const action: TableSize = { type: "table", rows: r + 1, columns: c + 1 };
        return <button type="button" key={i} data-index={i} aria-label={(r + 1) + " 行 " + (c + 1) + " 列"}
          tabIndex={lastFocus === i ? 0 : -1} data-lit={cell >= 0 && r <= row && c <= col} draggable
          onMouseEnter={() => setCell(i)} onFocus={() => { setLastFocus(i); setCell(i); }}
          onDragStart={e => beginDrag(e, action)} onClick={() => choose(action)} />;
      })}
    </div>
  </section>;
}

export default function AxisMarkdownInsertPanel({ hasFiles, extended, onAction }: {
  hasFiles: boolean; extended: boolean; onAction: (action: InsertAction) => void;
}) {
  const id = useId();
  const [explained, setExplained] = useState<Tool | null>(null);
  function item([kind, label]: typeof tools[number]) {
    const unsupported = isUnavailable(kind);
    const missingFiles = (kind === "image" || kind === "file" || kind === "gallery") && !hasFiles;
    const reason = unsupported ? unavailable[kind] : missingFiles ? "此编辑环境未提供附件选择器。" : "";
    const sample = kind.startsWith("divider") || kind === "pageBreak";
    const title = reason || ({
      file: "从文件选择附件", image: "从文件选择图片", gallery: "选择多张本地图片插入文档",
      card: "插入 Markdown 提示卡片", math: "插入可编辑的 TeX 公式代码块", mermaid: "插入可编辑的 Mermaid 图表代码块",
      kanban: "插入包含待处理、进行中和已完成三列的 Markdown 表格",
    } as Partial<Record<Tool, string>>)[kind] || label;
    return <div key={kind} className="axis-md-insert-entry">
      <button type="button" className="axis-md-tool" data-insert={kind} aria-label={label} title={title}
        aria-disabled={!!reason || undefined} aria-describedby={reason ? id + kind : undefined} draggable={!reason}
        onDragStart={e => { if (unsupported || missingFiles) e.preventDefault(); else beginDrag(e, kind); }}
        onBlur={() => { if (explained === kind) setExplained(null); }}
        onClick={() => { if (unsupported || missingFiles) setExplained(kind); else { setExplained(null); onAction(kind); } }}>
        <ToolPreview kind={kind} />{!sample && <span>{label}</span>}
        <svg className="axis-md-tool-grip" viewBox="0 0 10 16" aria-hidden="true" fill="currentColor">
          <circle cx="2.5" cy="2.5" r="1.5" /><circle cx="7.5" cy="2.5" r="1.5" />
          <circle cx="2.5" cy="8" r="1.5" /><circle cx="7.5" cy="8" r="1.5" />
          <circle cx="2.5" cy="13.5" r="1.5" /><circle cx="7.5" cy="13.5" r="1.5" />
        </svg>
      </button>
      {reason && <small id={id + kind} hidden={explained !== kind} role="status">{reason}</small>}
    </div>;
  }
  return <div className="axis-md-insert">
    <p className="axis-md-tools-hint">将任何项目拖放到文档中</p>
    <div className="axis-md-tool-list">{blocks.filter(([kind]) =>
      extended || kind === "text" || kind === "page" || kind === "file" || kind === "image").map(item)}</div>
    {extended && <section className="axis-md-insert-group"><h2>合集</h2><div className="axis-md-tool-list">{collections.map(item)}</div></section>}
    <section className="axis-md-insert-group"><h2>插入 线</h2>
      <div className="axis-md-line-list">{lines.filter(([kind]) => extended || kind === "divider").map(item)}</div>
    </section>
    {extended && <><section className="axis-md-insert-group compact"><h2>插入分页符</h2>{item(["pageBreak", "分页符"])}</section>
      <TablePicker choose={onAction} /></>}
  </div>;
}
