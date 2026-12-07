import { useEffect, useRef, useState } from "react";
import type { AxisPageChoice } from "./AxisPageLinks";
import "./AxisPagePicker.css";

export type PageOption = AxisPageChoice & { path: string };

export default function AxisPagePicker({ load, finish }: {
  load: () => Promise<PageOption[]>;
  finish: (choice: AxisPageChoice | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState<PageOption[]>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    let active = true;
    const el = dialog.current;
    if (typeof el?.showModal === "function") el.showModal();
    else el?.setAttribute("open", "");
    void load().then(items => { if (active) setOptions(items); },
      reason => { if (active) setError(String(reason)); });
    return () => { active = false; if (el?.open) el.close?.(); };
  }, [load]);
  const search = query.trim().toLocaleLowerCase();
  const visible = options?.filter(item => !search ||
    [item.title, item.path, item.target].some(value => value.toLocaleLowerCase().includes(search))).slice(0, 60);
  return <dialog ref={dialog} className="axis-page-picker" aria-label="插入页面"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); finish(null); }}
    onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault(); finish(null);
    } }}>
    <header><h2>插入页面</h2><button type="button" onClick={() => finish(null)}>取消</button></header>
    <input type="search" autoFocus aria-label="搜索笔记名称或路径" placeholder="搜索笔记名称或路径" value={query}
      onChange={event => setQuery(event.target.value)} onKeyDown={event => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing && visible?.length === 1) {
          event.preventDefault(); finish(visible[0]);
        }
      }} />
    {error ? <p role="alert">{error}</p> : !options ? <p role="status">正在读取笔记…</p> : !visible?.length
      ? <p role="status">没有找到匹配的笔记</p> :
      <ul>{visible.map(item => <li key={item.path}><button type="button" onClick={() => finish(item)}>
        <strong>{item.title}</strong><small>{item.path}</small></button></li>)}</ul>}
  </dialog>;
}
