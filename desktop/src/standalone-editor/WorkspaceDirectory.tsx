import { useEffect, useRef, useState } from "react";
import { ArrowUp, FileText, Folder, FolderOpen, Search } from "lucide-react";
import { native, type FolderEntry, type WorkspaceFolder } from "./native";

// A null directory uses the current document's existing sibling-file permission.
export type FolderView = { relative: string | null; search: boolean };

export function containingDirectory(root: WorkspaceFolder | null, file?: string): string | null {
  if (!root || !file) return null;
  const prefix = root.path.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  const path = file.replace(/\\/g, "/");
  if (!path.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  return path.slice(prefix.length).split("/").slice(0, -1).join("/");
}

type Props = {
  root: WorkspaceFolder | null;
  view: FolderView;
  path?: string;
  choose: () => void;
  navigate: (relative: string) => void;
  open: (relative: string) => void;
};

export function WorkspaceDirectory({ root, view, path, choose, navigate, open }: Props) {
  const [entries, setEntries] = useState<FolderEntry[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const relative = view.relative;
  const folder = relative === null ? null : root;
  const source = folder ? undefined : path;
  useEffect(() => {
    let active = true;
    setError("");
    setQuery("");
    setEntries(null);
    const load = folder && relative !== null ? native.folderEntries(folder.path, relative)
      : source ? native.directory(source).then(items => items.map(item => ({ name: item.name, relative: item.target, directory: false })))
      : Promise.resolve([]);
    load.then(items => { if (active) setEntries(items); }, reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, [folder, relative, source]);
  useEffect(() => {
    if (view.search) search.current?.focus();
    else setQuery("");
  }, [view]);
  const parent = relative?.split("/").slice(0, -1).join("/") ?? "";
  const currentDir = containingDirectory(folder, path);
  const currentName = path?.split(/[\\/]/).pop();
  const title = folder ? relative?.split("/").pop() || folder.name : path?.split(/[\\/]/).slice(-2, -1)[0];
  const filtered = entries?.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="axis-folder-heading">
      {folder && relative && <button type="button" aria-label="上一级文件夹" title="上一级文件夹" onClick={() => navigate(parent)}><ArrowUp /></button>}
      {title && <strong title={folder ? [folder.path, relative].filter(Boolean).join("/") : title}><FolderOpen />{title}</strong>}
      <button type="button" className="axis-nav-browse" aria-label="选择文件夹" onClick={choose}><FolderOpen />打开文件夹</button>
    </div>
    {view.search && <label className="axis-nav-find"><Search /><input ref={search} type="search" aria-label="筛选当前文件夹"
      placeholder="筛选当前文件夹" value={query} onChange={event => setQuery(event.target.value)} /></label>}
    {error && <p role="alert" className="axis-nav-empty">无法读取此目录。{error}</p>}
    {!error && entries !== null && !filtered?.length && <p className="axis-nav-empty">{query ? "没有匹配的文件或文件夹。"
      : title ? "此目录没有可浏览的 Markdown 文档或文件夹。" : "打开本地文件夹以浏览 Markdown 文档。"}</p>}
    {filtered?.map(item => {
      const selected = !item.directory && item.name === currentName && (!folder || currentDir === relative);
      return <button type="button" key={item.relative} className="axis-nav-line" title={item.name}
        aria-current={selected ? "page" : undefined} onClick={() => {
          if (item.directory) navigate(item.relative);
          else if (!selected) open(item.relative);
        }}>{item.directory ? <Folder /> : <FileText />}<span>{item.name}</span></button>;
    })}
  </>;
}
