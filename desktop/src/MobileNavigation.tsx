import { Layers, Bookmark, BookOpen, ChevronDown, Compass, SquareCheck, ChevronRight, ArrowLeft, ArrowUpRight, Cloud, FolderOpen, MessageSquare, Search, Sparkles } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatDate } from "./SearchResultPresentation";
import { cleanSearchSnippet } from "./ResultExcerpt";
import { todayKey } from "./ActionEvidence";
import type { QuickJournalItem } from "./JournalRecords";
import { browseTrail, rootResult, groupBrowseContents } from "./LibraryBrowse";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import { QUICK_JOURNAL_UPDATED, openQuickJournalCapture } from "./QuickJournalEvents";
import type { DesktopSidebarView } from "./DesktopSidebar";
import type { MobileLinkStatus } from "./MobileHeader";
import { getLatestMobileConnectionSnapshot, subscribeMobileConnectionSnapshot, type QuickJournalReceiptSummary } from "./MobileConnectionSheet";
import { MobileTabBar } from "./MobileTabBar";
import { providerName } from "./ProviderLabels";
import { MobileLibraryBadge } from "./MobileLibraryBadge";

export type MobileDestination = "search" | "browse" | "tasks" | "review" | "agents";
export type MobileBrowseView = Extract<DesktopSidebarView, "favorites" | "history" | "journals" | "tags" | "collections">;

type MobileNavigationProps = {
  active: MobileDestination;
  onSelect: (destination: MobileDestination) => void;
  dueCount: number;
  agentAction?: { label: string; compact: boolean; disabled: boolean; onClick: () => void };
};

export type MobileAgentNavigation = Pick<MobileNavigationProps, "onSelect" | "dueCount"> & {
  onMount: (screen: HTMLElement | null) => void;
};

export function MobileNavigation({ active, onSelect, dueCount, agentAction }: MobileNavigationProps) {
  const destinations = [
    { key: "search", label: "搜索", icon: Search },
    { key: "browse", label: "浏览", icon: Compass },
    { key: "tasks", label: "任务", icon: SquareCheck },
    { key: "review", label: "复习", icon: Layers, count: dueCount, countLabel: "今天待复习" },
  ] as const;
  return <MobileTabBar items={destinations} active={active} onSelect={(key) => onSelect(key as MobileDestination)} label="主要导航"
    trailingAction={<button type="button" className="mobile-dock-ai" data-compact={agentAction?.compact || undefined}
      aria-label={agentAction?.label ?? "助手"} aria-current={active === "agents" && !agentAction ? "page" : undefined}
      disabled={agentAction?.disabled} onClick={agentAction?.onClick ?? (() => onSelect("agents"))}>
      <Sparkles size={18} aria-hidden="true"/><span>{agentAction?.label ?? "AI"}</span>
    </button>} />;
}

type MobileBrowseProps = {
  favoriteCount: number;
  historyCount: number;
  journalCount: number;
  tagCount: number;
  onOpen: (view: MobileBrowseView) => void;
  libraries?: LibrarySummary[];
  expandedLibraryIds: ReadonlySet<string>;
  onToggleLibrary: (id: string) => void;
  selectedLibraryIds?: string[] | null;
  hasActiveFolder?: boolean;
  scopeLabel?: string;
  linkStatus?: MobileLinkStatus;
  onScope?: (id: string, folder?: string) => void;
  onDocument?: (result: SearchResult) => void;
  onOpenInsights?: () => void;
  onOpenLibraries: () => void;
  onOpenSettings: () => void;
  onOpenSyncHealth: () => void;
  syncNeedsAttention: boolean;
};

type BrowseLocation = { id: string; folder: string; trail?: string[]; filter?: string; limit?: number; scrollTop?: number };
type BrowseTree = { tree?: ReturnType<typeof groupBrowseContents>; error?: string; sync?: string };

function readBrowseLocation(): BrowseLocation {
  const state = window.history.state;
  const saved = state?.hubMobileRoute === "browse" && state.hubBrowseLocation;
  return saved && typeof saved.id === "string" && typeof saved.folder === "string" ? saved : { id: "", folder: "" };
}

export function MobileBrowse({
  favoriteCount,
  historyCount,
  journalCount,
  tagCount,
  onOpen,
  onOpenInsights,
  onOpenLibraries,
  onOpenSyncHealth,
  syncNeedsAttention,
  libraries = [],
  expandedLibraryIds,
  onToggleLibrary,
  selectedLibraryIds = null,
  hasActiveFolder = false,
  scopeLabel,
  linkStatus,
  onScope,
  onDocument,
}: MobileBrowseProps) {
  const [location, setLocation] = useState(readBrowseLocation);
  const locationRef = useRef(location);
  locationRef.current = location;
  const nextBranch = useRef<{ anchor: BrowseLocation; target?: BrowseLocation } | null>(null);
  const detail = useRef<HTMLElement>(null);
  const [libFilter, setLibFilter] = useState(location.filter ?? "");
  const [trees, setTrees] = useState<Record<string, BrowseTree>>({});
  const treeCache = useRef(trees);
  treeCache.current = trees;
  const [limit, setLimit] = useState(location.limit ?? 40);
  const [journalSummary,setJournalSummary]=useState<QuickJournalReceiptSummary | null>(() => getLatestMobileConnectionSnapshot().journalSummary);
  const [attentionInsights,setAttentionInsights]=useState<string | null>(null);
  const [readingCount, setReadingCount] = useState<number>();
  const journalEpoch = useRef(0);
  useEffect(() => {
    let live=true;
    void invoke<{ navigationCounts?: { all: number } }>("reading_collection_overview", { source: "all" })
      .then(result => { if (live) setReadingCount(result?.navigationCounts?.all); })
      .catch(() => {});
    const unsub = subscribeMobileConnectionSnapshot(snap => {
      if (live && snap.journalSummary !== null) {
        journalEpoch.current++;
        setJournalSummary(snap.journalSummary);
      }
    });
    const loadJournal = () => {
      const ticket = ++journalEpoch.current;
      invoke<{items:QuickJournalItem[]}>("list_quick_journal").then(result => {
        if(!live || journalEpoch.current !== ticket) return;
        const rows = result.items.filter(item => !item.deleted);
        const today = rows.filter(item => item.record.date === todayKey()).length;
        const applied = rows.filter(item => item.applied).length;
        const uploadedOnly = rows.filter(item => item.uploaded && !item.applied).length;
        const localOnly = rows.length - applied - uploadedOnly;
        setJournalSummary({ today, localOnly, uploadedOnly, applied });
      }).catch(() => {});
    };
    if (getLatestMobileConnectionSnapshot().journalSummary === null) loadJournal();
    window.addEventListener(QUICK_JOURNAL_UPDATED, loadJournal);
    invoke<{ items: { processingState?: string }[]; hasMore?: boolean }>("agent_investigation", { args: { action: "insightList" } })
      .then(result => {
        if (!live) return;
        const count = result.items.filter(item => item.processingState === "attention").length;
        setAttentionInsights(
          result.hasMore
            ? (count > 0 ? `至少 ${count} 条待关注 · 查看依据与关联任务` : "当前页 0 条待关注（更多待读取）")
            : `${count} 条待关注 · 查看依据与关联任务`,
        );
      })
      .catch(() => {});
    return () => {
      live=false;
      unsub();
      window.removeEventListener(QUICK_JOURNAL_UPDATED, loadJournal);
    };
  }, []);
  useEffect(() => {
    const visible = libraries.filter(lib => location.id ? lib.id === location.id : expandedLibraryIds.has(lib.id));
    let live = true;
    for (const { id, lastSync } of visible) {
      const cached = treeCache.current[id];
      if (cached?.tree && cached.sync === lastSync) continue;
      const save = (entry: BrowseTree) => {
        if (live) setTrees(current => ({ ...current, [id]: entry }));
      };
      void invoke<Parameters<typeof groupBrowseContents>[0]>("library_contents", { libraryId: id }).then(
        contents => save({ tree: groupBrowseContents(contents), sync: lastSync }),
        error => save({ error: String(error), sync: lastSync }),
      );
    }
    return () => { live = false; };
  }, [libraries, location.id, expandedLibraryIds]);

  useEffect(() => {
    const restore = () => {
      let next = readBrowseLocation();
      const branch = nextBranch.current;
      nextBranch.current = null;
      if (branch?.target && window.history.state?.hubMobileRoute === "browse" && next.id === branch.anchor.id && next.folder === branch.anchor.folder) {
        next = branch.target;
        window.history.pushState({ ...window.history.state, hubBrowseLocation: next }, "");
      }
      const prev = locationRef.current;
      if (next.id !== prev.id || next.folder !== prev.folder) {
        setLocation(next);
        setLibFilter(next.filter ?? "");
        setLimit(next.limit ?? 40);
      }
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  function rememberDirectory() {
    if (window.history.state?.hubBrowseLocation?.id === location.id && location.id) {
      window.history.replaceState({ ...window.history.state, hubBrowseLocation: {
        ...location, filter: libFilter, limit, scrollTop: detail.current?.parentElement?.scrollTop ?? 0,
      } }, "");
    }
  }

  function drill(id: string, folder = "") {
    if (nextBranch.current || location.id === id && location.folder === folder) return;
    let trail = [folder];
    if (window.history.state?.hubMobileRoute === "browse") {
      rememberDirectory();
      if (location.id === id) {
        const visited = location.trail ?? [location.folder];
        const existing = visited.lastIndexOf(folder);
        if (existing >= 0) {
          nextBranch.current = { anchor: { id, folder } };
          window.history.go(existing + 1 - visited.length);
          return;
        }

        // Reuse the common parent on a branch change, so Back never points into a child or a sibling.
        const parents = new Set(activeTree && folder ? ["", ...browseTrail(activeTree, folder).slice(0, -1).map(item => item.id)] : []);
        let base = visited.length - 1;
        while (base >= 0 && !parents.has(visited[base])) base--;
        trail = [...visited.slice(0, base + 1), folder];
        if (base < visited.length - 1) {
          nextBranch.current = {
            anchor: base >= 0 ? { id, folder: visited[base] } : { id: "", folder: "" },
            target: { id, folder, trail },
          };
          window.history.go(base + 1 - visited.length);
          return;
        }
      }
      window.history.pushState({ ...window.history.state, hubBrowseLocation: { id, folder, trail } }, "");
    }
    setLocation({ id, folder, trail });
    setLibFilter("");
    setLimit(40);
  }

  const activeEntry = location.id ? trees[location.id] : undefined;
  const activeTree = activeEntry?.tree;
  useLayoutEffect(() => {
    const container = detail.current?.parentElement;
    if (container && activeEntry) container.scrollTop = location.scrollTop ?? 0;
  }, [location, activeEntry]);
  const [directoryExcerpts, setDirectoryExcerpts] = useState<ReadonlyMap<string, string>>(new Map());
  const librarySync = libraries.find(library => library.id === location.id)?.lastSync;
  useEffect(() => {
    let active = true;
    setDirectoryExcerpts(new Map());
    if (!location.id) return;
    const count = Math.min(500, Math.max(40, limit));
    void invoke<SearchResult[]>("recent_documents", {
      spaceId: location.id, folderId: location.folder || null, pageLimit: count, taskLimit: count,
    }).then(results => {
      if (active) setDirectoryExcerpts(new Map(results.map(result => [result.documentId, cleanSearchSnippet((result.snippet || "").replace(/^\uFEFF?---[^\S\r\n]*\r?\n[\s\S]*?(?:\r?\n---(?:\r?\n|$)|$)/, "").replace(/!?\[\[[^\]]*$/, ""))])));
    }).catch(() => {});
    return () => { active = false; };
  }, [location.id, location.folder, librarySync, limit]);
  const libraryDocuments = useMemo(() => activeTree
    ? Array.from(activeTree.pages.values()).flat().sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
    : [], [activeTree]);
  if (location.id) {
    const lib = libraries.find(item => item.id === location.id);
    const insideDirectory = (location.trail?.length ?? (location.folder ? 2 : 1)) > 1;
    const missingFolder = Boolean(location.folder && activeTree && !activeTree.nodes.has(location.folder));
    const breadcrumbs = activeTree ? browseTrail(activeTree, location.folder) : [];
    const q = libFilter.trim().toLowerCase();
    const rawFolders = activeTree?.children.get(location.folder) || [];
    const rawDocs = location.folder ? activeTree?.pages.get(location.folder) || [] : libraryDocuments;
    const folders = q ? rawFolders.filter(folder => folder.name.toLowerCase().includes(q)) : rawFolders;
    const docs = q ? rawDocs.filter(doc => `${doc.title} ${doc.path} ${directoryExcerpts.get(doc.id) ?? ""}`.toLowerCase().includes(q)) : rawDocs;
    const header = document.querySelector(".mobile-hub-header");
    const subhead = (
      <div className="bw-task-subhead bw-library-subhead">
        <button type="button" aria-label={insideDirectory ? "返回上一级" : "返回浏览"} onClick={() => window.history.state?.hubBrowseLocation?.id ? window.history.back() : setLocation({ id: "", folder: "" })}><ArrowLeft size={18} /></button>
        <span className="bw-library-heading"><strong>{lib?.name || "资料库"}</strong>
          {lib && <small>{location.folder ? breadcrumbs[breadcrumbs.length - 1]?.name : activeTree ? `全部 ${rawFolders.length} 个一级文件夹 · ${lib.documentCount} 篇文档` : providerName(lib.provider)}</small>}
        </span>
        <span className="bw-subhead-actions">
          {lib && !missingFolder && <button type="button" className="bw-subhead-action" onClick={() => {
            rememberDirectory();
            onScope?.(location.id, location.folder);
          }}><Search size={12} />{location.folder ? "仅搜此夹" : "仅搜此库"}</button>}
        </span>
      </div>
    );
    return (
      <section ref={detail} className="bw-browse bw-library-screen" aria-label={lib ? `${lib.name} 目录浏览` : "资料库浏览"}>
        {header ? createPortal(subhead, header) : subhead}
        <label className="bw-lib-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label="筛选当前目录内容"
            placeholder={`筛选「${breadcrumbs[breadcrumbs.length - 1]?.name || lib?.name || "此库"}」中的文件夹或文档…`}
            value={libFilter}
            onChange={e => setLibFilter(e.target.value)}
          />
        </label>
        <nav className="bw-breadcrumbs" aria-label="文件夹路径">
          <button type="button" aria-current={!location.folder ? "page" : undefined} onClick={() => location.folder && drill(location.id, "")}>全部目录</button>
          {(activeTree?.children.get("") ?? []).map(folder => <button key={folder.id} type="button" aria-pressed={breadcrumbs[0]?.id === folder.id} onClick={() => drill(location.id, folder.id)}>{folder.name}</button>)}
          {breadcrumbs.slice(1).map((crumb, idx) => (
            <button key={crumb.id} type="button" aria-current={idx === breadcrumbs.length - 2 ? "page" : undefined} onClick={() => idx < breadcrumbs.length - 2 && drill(location.id, crumb.id)}>
              › {crumb.name}
            </button>
          ))}
        </nav>
        <div className="bw-lib-list">
          {!lib || missingFolder ? <p role="status">{lib ? "此文件夹已不可用，可返回资料库目录。" : "此资料库已不可用。"}</p> : activeEntry?.error ? <p role="alert">{activeEntry.error}</p> : !activeTree ? <p>正在读取目录…</p> : <>
            {!!folders.length && <h2>文件夹层级 ({folders.length})</h2>}
            {!!folders.length && <div className="bw-card">{folders.map(folder => (
              <button key={folder.id} type="button" className="bw-row" onClick={() => drill(location.id, folder.id)}>
                <FolderOpen /><span><b>{folder.name}</b><small>文件夹</small></span><ChevronRight />
              </button>
            ))}</div>}
            {!!docs.length && <h2>{location.folder ? "文档" : "最新同步文档"} ({docs.length})</h2>}
            {docs.slice(0, limit).map(doc => (
              <button key={doc.nodeId || doc.id} type="button" className="bw-directory-document" onClick={() => {
                rememberDirectory();
                if (lib) onDocument?.(rootResult(lib, doc));
              }}>
                <span className="bw-directory-meta"><span><FolderOpen size={12} />{doc.path || lib?.name}</span>{doc.modifiedAt && <time>{formatDate(doc.modifiedAt)}</time>}</span>
                <strong>{doc.title}</strong>
                {directoryExcerpts.get(doc.id) && <span className="bw-directory-excerpt">{directoryExcerpts.get(doc.id)}</span>}
              </button>
            ))}
            {docs.length > limit && <button type="button" className="bw-row" onClick={() => setLimit(n => n + 40)}>显示更多文档（还有 {docs.length - limit} 篇）</button>}
            {!folders.length && !docs.length && <p>{q ? "当前目录没有匹配的文件夹或文档" : "此层暂无内容"}</p>}
          </>}
        </div>
      </section>
    );
  }
  const scopeFiltered = selectedLibraryIds !== null || hasActiveFolder;
  const receiptBadge = journalSummary
    ? journalSummary.localOnly > 0
      ? { tone: "is-local", text: `待上传 ${journalSummary.localOnly} 条` }
      : journalSummary.uploadedOnly > 0
        ? { tone: "is-cloud", text: `已上传 ${journalSummary.uploadedOnly} 条` }
        : journalSummary.applied > 0
          ? { tone: "is-os", text: "已写入 OS" }
          : null
    : null;
  const connectionSummary = linkStatus
    ? `OSS（${linkStatus.pendingUpload ? `待上传 ${linkStatus.pendingUpload} 条` : linkStatus.oss ? "已配置" : "未开启"}）· 模型 API（${linkStatus.modelApiLabel || (linkStatus.modelApi ? "在线" : "未连接")}）`
    : syncNeedsAttention
      ? "有事项需要查看"
      : "内容同步与个人模型";
  return <section className="bw-browse" aria-label="浏览">
    <header><h2>创作与个人收集</h2><button onClick={openQuickJournalCapture}>＋ 记一条</button></header>
    <div className="bw-card"><button className="bw-row" onClick={()=>onOpen("journals")}><BookOpen className="bw-row-icon is-journal"/><span><b className="bw-row-title-line"><span>日志 · 按天</span>{receiptBadge && <em className={`bw-receipt-pill ${receiptBadge.tone}`}>{receiptBadge.text}</em>}</b><small>{journalSummary !== null ? `今日已记 ${journalSummary.today} 条 · 支持多段语音补录与 OS 归档回执` : journalCount ? `${journalCount} 个记录日期` : "按日期查看记录"}</small></span><ChevronRight/></button>
    <button className="bw-row" onClick={()=>onOpen("collections")}><Bookmark className="bw-row-icon is-reading"/><span><b>阅读 · 稍后读</b><small>{readingCount === undefined ? "阅读资料与上次阅读位置" : `${readingCount} 篇阅读资料`}</small></span><ChevronRight/></button>
    <div className="bw-three">{([["⭐","收藏",favoriteCount,"favorites"],["🕘","最近",historyCount,"history"],["🏷️","标签",tagCount,"tags"]] as const).map(([icon,label,count,key])=><button key={key} onClick={()=>onOpen(key)}><b><span aria-hidden="true">{icon}</span> {label}</b><small>{count} {key === "tags" ? "个" : "项"}</small></button>)}</div></div>
    <header><h2>我的资料库 · 结构浏览与范围 ({libraries.length})</h2><button onClick={onOpenLibraries}>{scopeFiltered && scopeLabel ? `已筛：${scopeLabel}` : "筛选搜索范围"}</button></header>
    <div className="bw-card">{!libraries.length&&<p>暂无已接入的资料库</p>}{libraries.map(lib=>{
      const isExpanded = expandedLibraryIds.has(lib.id);
      const isInScope = selectedLibraryIds !== null && selectedLibraryIds.includes(lib.id);
      const inlineEntry = trees[lib.id];
      const rootFolders = inlineEntry?.tree?.children.get("") ?? [];
      const treeId = `mobile-library-tree-${encodeURIComponent(lib.id)}`;
      return <div key={lib.id}>
        <div className="bw-lib-row-wrap">
          <button type="button" className="bw-row bw-lib-main" onClick={()=>drill(lib.id,"")}>
            <MobileLibraryBadge library={lib} />
            <span>
              <b className="bw-row-title-line">
                <span>{lib.name}</span>
                {isInScope && <em className="bw-scope-tag">已选范围</em>}
              </b>
              <small>{providerName(lib.provider)} · {lib.lastSync ? "已同步" : "本地索引"}{inlineEntry?.tree ? ` · ${rootFolders.length} 个一级文件夹` : ""}</small>
            </span>
          </button>
          <span className="bw-lib-count">{lib.documentCount}</span>
          <button type="button" className={`bw-lib-expand${isExpanded ? " is-open" : ""}`} aria-expanded={isExpanded} aria-controls={isExpanded ? treeId : undefined} aria-label={`${isExpanded ? "收起" : "展开"} ${lib.name} 文件夹树`} onClick={() => onToggleLibrary(lib.id)}>
            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>
        </div>
        {isExpanded && <div id={treeId} className="bw-tree">
          <div className="bw-tree-bar">
            <small>点按文件夹直接进入浏览</small>
            <button type="button" onClick={() => onScope?.(lib.id, "")}>仅搜此库 →</button>
          </div>
          {inlineEntry?.error ? <p role="alert">{inlineEntry.error}</p> : !inlineEntry?.tree ? <p>正在读取目录…</p> : <>
            {rootFolders.map(folder => <button className="bw-tree-folder" type="button" key={folder.id} onClick={() => drill(lib.id, folder.id)}><FolderOpen size={15} aria-hidden="true"/><span>{folder.name}</span><small title="此目录直属文档数">{inlineEntry.tree?.pages.get(folder.id)?.length ?? 0}</small><ArrowUpRight size={13} aria-hidden="true"/></button>)}
            {!rootFolders.length && <small>此库暂无文件夹，点库名可查看文档。</small>}
          </>}
        </div>}
      </div>;
    })}</div>
    <header><h2>发现与连接</h2></header><div className="bw-card"><button className="bw-row" onClick={onOpenInsights}><Sparkles className="bw-row-icon is-insights"/><span><b>洞察 · 发现与阶段回顾</b><small>{attentionInsights ?? "发现与稍后再看"}</small></span><ChevronRight/></button><button className="bw-row" onClick={onOpenSyncHealth}><Cloud className="bw-row-icon is-sync"/><span><b>连接总览 · 内容同步与个人模型</b><small>{connectionSummary}</small></span><ChevronRight/></button></div>
  </section>;
}

export function MobileConnections({ onContent, onAgents }: { onContent: () => void; onAgents: () => void }) {
  return <section className="mobile-browse-screen" aria-label="连接总览"><div className="mobile-browse-scroll">
    <h1>连接总览</h1><p className="mobile-browse-intro">查看内容同步和个人模型 API 的配置。</p>
    <h2>内容同步</h2><div className="mobile-browse-group"><button onClick={onContent}><Cloud size={20} aria-hidden="true"/><span><strong>阿里云内容同步</strong><small>速记、阅读、闪卡与上传队列</small></span><ChevronRight size={18} aria-hidden="true"/></button></div>
    <h2>个人模型</h2><div className="mobile-browse-group"><button onClick={onAgents}><MessageSquare size={20} aria-hidden="true"/><span><strong>助手会话</strong><small>个人模型 API、密钥设置与本机会话</small></span><ChevronRight size={18} aria-hidden="true"/></button></div>
    <p className="mobile-connection-help">内容已上传不代表电脑已写入日记；助手连接正常也不代表内容同步已经开启。</p>
  </div></section>;
}
