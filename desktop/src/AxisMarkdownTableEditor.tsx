import { createContext, memo, useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Ellipsis, MoreVertical } from "lucide-react";
import type { Components } from "react-markdown";
import AxisProtectedMarkdown from "./AxisProtectedMarkdown";
import { changeTableCell, editTableGrid, type StructuredMarkdown, type TableEdit } from "./AxisMarkdownStructure";
import "./AxisMarkdownTableEditor.css";

type Table = Extract<StructuredMarkdown, { kind: "table" }>;
type Cell = HTMLTableCellElement;
type Focus = { row: number; col: number };
function coordinates(cell: Cell): Focus {
  return { row: (cell.parentElement as HTMLTableRowElement).rowIndex, col: cell.cellIndex };
}
const Editing = createContext<{
  active: Cell | null;
  select(cell: Cell): void;
  data: Table;
  input: React.RefObject<HTMLInputElement | null>;
  change(value: string): void;
  menu(open: "cell"): void;
  keys(event: KeyboardEvent<HTMLInputElement>): void;
} | null>(null);

function GridCell({ tag: Tag, align, children }: { tag: "td" | "th"; align?: "left" | "center" | "right" | "justify" | "char"; children?: ReactNode }) {
  const grid = useContext(Editing)!;
  const cell = useRef<Cell>(null);
  const active = grid.active && cell.current === grid.active ? coordinates(grid.active) : null;
  return <Tag ref={cell} align={align} data-editing={active ? "true" : undefined}
    onMouseDown={e => {
      if (e.button === 0 && !e.currentTarget.querySelector("input")) e.preventDefault();
    }}
    onClick={() => { if (cell.current && !active) grid.select(cell.current); }}>
    {active ? <>
      <span className="axis-table-cell-measure" aria-hidden="true">{children || "\u00a0"}</span>
      <input ref={grid.input} type="text" aria-label={`第 ${active.row + 1} 行第 ${active.col + 1} 列`}
        value={grid.data.cells[active.row]?.[active.col] ?? ""} autoComplete="off"
        onChange={e => grid.change(e.target.value)} onKeyDown={grid.keys} />
      <button type="button" className="axis-table-cell-more" aria-label="单元格操作" title="单元格操作"
        onMouseDown={e => e.preventDefault()} onClick={() => grid.menu("cell")}><MoreVertical /></button>
    </> : children}
  </Tag>;
}

const editableCells: Pick<Components, "td" | "th"> = {
  td: ({ children, align }) => <GridCell tag="td" align={align}>{children}</GridCell>,
  th: ({ children, align }) => <GridCell tag="th" align={align}>{children}</GridCell>,
};
const TableMarkdown = memo(AxisProtectedMarkdown);

export default function AxisMarkdownTableEditor({ source, data, write, history }: {
  source: string; data: Table; write(source: string, separateHistory?: boolean): boolean; history(redo: boolean): boolean;
}) {
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const pending = useRef<Focus | null>(null);
  const newCellGroup = useRef(true);
  const [active, setActive] = useState<Cell | null>(null), [menu, setMenu] = useState<"cell" | "table" | null>(null);
  const [error, setError] = useState("");
  const select = (cell: Cell) => {
    newCellGroup.current = true; setError(""); setMenu(null); setActive(cell);
    if (active === cell) input.current?.focus({ preventScroll: true });
  };
  const leave = () => { setMenu(null); setActive(null); setError(""); };
  const table = () => root.current?.querySelector("table");
  const viewport = () => root.current?.querySelector<HTMLElement>(".axis-md-table");
  function revealAndSelect(cell: Cell) {
    const port = viewport();
    if (port) {
      const bounds = port.getBoundingClientRect(), rect = cell.getBoundingClientRect();
      if (rect.right > bounds.right) port.scrollLeft += rect.right - bounds.right;
      else if (rect.left < bounds.left) port.scrollLeft += rect.left - bounds.left;
    }
    select(cell);
  }

  useLayoutEffect(() => {
    const next = pending.current;
    if (next) {
      pending.current = null;
      const cell = table()?.rows[next.row]?.cells[next.col];
      if (cell) revealAndSelect(cell);
    } else if (active && !root.current?.contains(active)) leave();
  }, [source, active]);

  useLayoutEffect(() => {
    if (!active || !input.current) return;
    input.current.focus({ preventScroll: true });
    const port = viewport(), shell = root.current;
    if (!port || !shell) return;
    function position() {
      const cell = active!.getBoundingClientRect(), box = shell!.getBoundingClientRect();
      const x = cell.left - box.left + cell.width / 2, y = cell.top - box.top + cell.height / 2;
      shell!.style.setProperty("--cell-x", x + "px");
      shell!.style.setProperty("--cell-y", y + "px");
      shell!.toggleAttribute("data-column-visible", x >= 0 && x <= box.width);
    }
    position();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(position);
    observer?.observe(active); observer?.observe(shell);
    port.addEventListener("scroll", position, { passive: true });
    // The writing surface itself need not take focus when blank paper is clicked.
    const outside = (e: PointerEvent) => { if (!shell.contains(e.target as Node)) leave(); };
    document.addEventListener("pointerdown", outside, true);
    return () => {
      observer?.disconnect(); port.removeEventListener("scroll", position);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [active]);

  function edit(dim: TableEdit, atEnd = false) {
    if (!active) return;
    const { row, col } = coordinates(active);
    const r = atEnd && dim === "addRow" ? data.cells.length - 1 : row;
    const c = atEnd && dim === "addColumn" ? data.cells[0].length - 1 : col;
    const next = editTableGrid(source, data, r, c, dim);
    if (next === null) return;
    pending.current = {
      row: dim === "addRow" ? r + 1 : dim === "removeRow" ? Math.min(r, data.cells.length - 2) : r,
      col: dim === "addColumn" ? c + 1 : dim === "removeColumn" ? Math.min(c, data.cells[0].length - 2) : c,
    };
    setMenu(null);
    if (!write(next, true)) { pending.current = null; setError("未能更改表格，当前内容已保留。"); }
  }
  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (!active || e.nativeEvent.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    const { row, col } = coordinates(active);
    const cols = data.cells[0].length;
    let r = row, c = col;
    if (e.key === "Tab") {
      const i = row * cols + col + (e.shiftKey ? -1 : 1);
      r = Math.floor(i / cols); c = i % cols;
    } else if (e.key === "Enter" || e.key === "ArrowUp" || e.key === "ArrowDown") {
      r += e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1;
      if (e.key === "Enter" && r === data.cells.length) {
        e.preventDefault(); e.stopPropagation(); edit("addRow"); return;
      }
    } else return;
    const cell = table()?.rows[r]?.cells[c];
    if (cell) { e.preventDefault(); e.stopPropagation(); revealAndSelect(cell); }
  }

  return <div ref={root} className="axis-md-edit-grid" data-active={active ? "true" : undefined}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) leave(); }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (active && (e.ctrlKey || e.metaKey) && !e.altKey && ["z", "y"].includes(e.key.toLowerCase())) {
        e.preventDefault(); e.stopPropagation(); newCellGroup.current = true; history(e.key.toLowerCase() === "y" || e.shiftKey);
      } else if (e.key === "Escape" && active) {
        e.preventDefault(); e.stopPropagation();
        if (menu) { setMenu(null); input.current?.focus(); }
        else { leave(); viewport()?.focus({ preventScroll: true }); }
      } else if (e.target === viewport() && (e.key === "Enter" || e.key === "F2")) {
        const first = table()?.rows[0]?.cells[0];
        if (first) { e.preventDefault(); e.stopPropagation(); revealAndSelect(first); }
      }
    }}>
    <Editing.Provider value={{ active, select, data, input, menu: setMenu, keys,
      change(value) {
        if (!active) return;
        const { row, col } = coordinates(active), next = changeTableCell(source, data, row, col, value);
        if (next !== null && write(next, newCellGroup.current)) {
          newCellGroup.current = false; setError("");
        } else setError("该单元格只支持单行 Markdown，竖线、HTML 和注释请在源码中编辑。");
      },
    }}><TableMarkdown source={source} cells={editableCells} /></Editing.Provider>
    {active && <>
      <span className="axis-table-col-mark" aria-hidden="true" /><span className="axis-table-row-mark" aria-hidden="true" />
      <button className="axis-table-grow row" type="button" aria-label="在表格底部添加行" title="在表格底部添加行" onClick={() => edit("addRow", true)} />
      <button className="axis-table-grow col" type="button" aria-label="在表格右侧添加列" title="在表格右侧添加列" onClick={() => edit("addColumn", true)} />
      <button type="button" className="axis-table-more" aria-label="表格操作" title="表格操作" aria-expanded={!!menu}
        onClick={() => setMenu(menu ? null : "table")}><Ellipsis /></button>
      {menu && <div className="axis-table-actions" role="group" aria-label={menu === "cell" ? "当前单元格操作" : "表格行列操作"}>
        <button type="button" onClick={() => edit("addRow")}>在下方插入行</button>
        <button type="button" onClick={() => edit("addColumn")}>在右侧插入列</button>
        <button type="button" disabled={data.cells.length <= 1} onClick={() => edit("removeRow")}>删除当前行</button>
        <button type="button" disabled={data.cells[0].length <= 1} onClick={() => edit("removeColumn")}>删除当前列</button>
      </div>}
    </>}
    {error && <div role="status">{error}</div>}
  </div>;
}
