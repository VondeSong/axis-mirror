import { Archive, Check, CircleX, MoreHorizontal, Pencil, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CloudThreadSummary } from "./CloudAgents";
import { CloudAgentSheet } from "./CloudAgentMaterials";
import "./MobileSessionSheet.css";

type Changes = { title?: string; archived?: boolean };
type Action = { id: string; kind: "menu" | "rename" };
type Props = {
  items: CloudThreadSummary[];
  allItems: CloudThreadSummary[];
  selected?: string;
  search: string;
  onSearch: (value: string) => void;
  loaded: boolean;
  management: boolean;
  network: string;
  updating: boolean;
  canCreate: boolean;
  canArchive: (item: CloudThreadSummary) => boolean;
  onPick: (id: string) => void;
  onNew: () => void;
  onClose: () => void;
  onUpdate: (id: string, changes: Changes) => Promise<void>;
};

export function MobileSessionSheet({ items, allItems, selected, search, onSearch, loaded, management, network, updating,
  canCreate, canArchive, onPick, onNew, onClose, onUpdate }: Props) {
  const [archived, setArchived] = useState(false);
  const [action, setAction] = useState<Action>();
  const [draft, setDraft] = useState("");
  const [inputQuery, setInputQuery] = useState(search);
  const [error, setError] = useState("");
  const [undo, setUndo] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const isSearching = search.trim() !== "";
  const matches = items.filter(item => !isSearching || (management ? Boolean(item.matches)
    : item.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
  const recentMatches = archived ? [] : matches.filter(item => !item.archived);
  const archivedMatches = archived || isSearching ? matches.filter(item => item.archived) : [];
  const archivedCount = allItems.filter(item => item.archived).length;
  const groups = [
    { id: "recent", rows: recentMatches },
    { id: "archived", title: isSearching && !archived ? "已归档" : undefined, rows: archivedMatches },
  ];

  useEffect(() => {
    const allowComposition = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (event.isComposing || event.keyCode === 229 || composing.current)
        && event.target instanceof HTMLInputElement && (event.target === searchInput.current || list.current?.contains(event.target))) {
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", allowComposition, true);
    return () => window.removeEventListener("keydown", allowComposition, true);
  }, []);

  useEffect(() => {
    if (!undo) return;
    const timeout = window.setTimeout(() => setUndo(undefined), 5500);
    return () => window.clearTimeout(timeout);
  }, [undo]);

  function focusRow(id?: string) {
    requestAnimationFrame(() => {
      const trigger = [...list.current?.querySelectorAll<HTMLButtonElement>("[data-session-action]") ?? []]
        .find(button => button.dataset.sessionAction === id);
      (trigger ?? archiveButton.current ?? list.current)?.focus({ preventScroll: true });
    });
  }

  function cancelAction() {
    focusRow(action?.id);
    setAction(undefined);
    setError("");
  }

  function changeSearch(value: string) {
    setAction(undefined);
    setError("");
    onSearch(value);
  }

  function clearSearch() {
    setInputQuery("");
    changeSearch("");
    searchInput.current?.focus({ preventScroll: true });
  }

  function toggleArchived() {
    setArchived(!archived);
    setInputQuery("");
    changeSearch("");
    if (list.current) list.current.scrollTop = 0;
    focusRow();
  }

  async function save(item: CloudThreadSummary, changes: Changes) {
    setError("");
    try {
      await onUpdate(item.id, changes);
      setAction(undefined);
      if (changes.archived !== undefined) setUndo(changes.archived ? item.id : undefined);
      focusRow(item.id);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  const back = action ? cancelAction : archived ? toggleArchived : undefined;
  const undoItem = undo && allItems.find(item => item.id === undo && item.archived);
  return <CloudAgentSheet title={archived ? "已归档会话" : "切换会话"} compact busy={updating} onClose={onClose} onBack={back}
    headerAction={<>
      <span className="mobile-session-count">{archived ? archivedCount : allItems.length - archivedCount}</span>
      {(archived || archivedCount > 0) && <button type="button" ref={archiveButton} className="mobile-session-archive"
        disabled={updating} aria-pressed={archived} onClick={toggleArchived}>{archived ? "返回" : `已归档 ${archivedCount}`}</button>}
    </>}>
    <div ref={list} className="mobile-session-list" tabIndex={-1} data-modal-initial-focus role="region" aria-label={archived ? "已归档会话" : "最近会话"}>
      {!loaded ? <p role="status">{network || "正在查找会话…"}</p> : recentMatches.length || archivedMatches.length ? groups.map(group => group.rows.length > 0 &&
        <section key={group.id}>{group.title && <h3>{group.title}</h3>}<div className="mobile-session-well">{group.rows.map(item => {
          const rowAction = item.id === action?.id ? action.kind : undefined;
          const date = new Date(item.updated);
          const current = selected === item.id;
          const moreLabel = `更多操作，${item.title}`;
          return <div key={item.id} className="mobile-session-row" data-action={rowAction} data-current={current || undefined}>
            {rowAction === "rename" ? <form className="mobile-session-rename" aria-label="重命名会话" onSubmit={event => {
              event.preventDefault();
              if (draft.trim() && !updating && !composing.current) void save(item, { title: draft.trim() });
            }}>
              <input autoFocus aria-label="会话名称" value={draft} maxLength={80} disabled={updating}
                onFocus={event => event.target.select()} onChange={event => setDraft(event.target.value)}
                onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
                onBlur={() => { composing.current = false; }}
                onKeyDown={event => { if (event.key === "Enter" && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }}/>
              <div><button type="button" disabled={updating} onClick={cancelAction}>取消</button>
                <button type="submit" disabled={updating || !draft.trim()}>保存</button></div>
            </form> : rowAction === "menu" ? <div className="mobile-session-actions" role="group" aria-label={moreLabel}>
              <button type="button" autoFocus disabled={updating} onClick={() => { setDraft(item.title); setAction({ id: item.id, kind: "rename" }); }}>
                <Pencil size={16} aria-hidden="true"/>重命名</button>
              <button type="button" className="mobile-session-do-archive" aria-label="归档会话" disabled={updating || !canArchive(item)}
                onClick={() => void save(item, { archived: true })}><Archive size={16} aria-hidden="true"/>归档</button>
              <button type="button" aria-label="返回行内容" className="mobile-session-icon" disabled={updating} onClick={cancelAction}><X size={18}/></button>
            </div> : <>
              <button type="button" className="mobile-session-pick" aria-current={current || undefined}
                disabled={updating} onClick={() => onPick(item.id)}>
                <span className="mobile-session-mark" aria-hidden="true">
                  {item.archived ? <Archive size={16}/> : current ? <Check size={18}/> : <i/>}
                </span>
                <span className="mobile-session-title">{item.title}</span>
                {Number.isFinite(date.getTime()) && <time dateTime={date.toISOString()}>{date.toLocaleString("zh-CN",
                  date.toDateString() === new Date().toDateString() ? { hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric" })}</time>}
              </button>
              {management && (item.archived ? <button type="button" className="mobile-session-restore" data-session-action={item.id}
                aria-label={`恢复会话，${item.title}`} disabled={updating || !canArchive(item)} onClick={() => void save(item, { archived: false })}>恢复</button>
                : <button type="button" className="mobile-session-icon" data-session-action={item.id} aria-label={moreLabel} disabled={updating}
                  onClick={() => { setError(""); setUndo(undefined); setAction({ id: item.id, kind: "menu" }); }}>
                  <MoreHorizontal size={19} aria-hidden="true"/></button>)}
            </>}
          </div>;
        })}</div></section>) : <p>{network || (isSearching ? "没有符合条件的会话。" : archived ? "暂无已归档会话" : "暂无会话，点击下方新会话")}</p>}
    </div>
    {error && <p className="mobile-session-error" role="alert">{error}</p>}
    {undoItem && <div className="mobile-session-toast">
      <span role="status">已归档「{undoItem.title}」</span>
      <button type="button" disabled={updating || !canArchive(undoItem)} onClick={() => void save(undoItem, { archived: false })}>撤销</button>
    </div>}
    <footer className="mobile-session-footer">
      <div className="mobile-session-search"><Search size={17} aria-hidden="true"/>
        <input ref={searchInput} type="search" aria-label="搜索会话" placeholder="搜索会话…" maxLength={200} value={inputQuery} disabled={updating}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={event => { composing.current = false; changeSearch(event.currentTarget.value); }}
          onBlur={() => { composing.current = false; }}
          onChange={event => { setInputQuery(event.target.value); if (!composing.current) changeSearch(event.target.value); }}/>
        {inputQuery && <button type="button" className="mobile-session-icon" aria-label="清除搜索" disabled={updating} onClick={clearSearch}>
          <CircleX size={16} aria-hidden="true"/></button>}
      </div>
      <button type="button" className="mobile-session-new" disabled={!canCreate || updating} onClick={onNew}>
        <Plus size={17} aria-hidden="true"/>新会话</button>
    </footer>
  </CloudAgentSheet>;
}
