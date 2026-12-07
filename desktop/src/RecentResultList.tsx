import { cleanSearchSnippet } from "./ResultExcerpt";
import "./ResultFavoriteToggle.css";
import { ChevronRight, FolderSearch, Sparkles, Star, StarOff } from "lucide-react";
import { memo, useEffect, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { TaskCompletionIcon } from "./TaskCompletionIcon";
import {
  compactRecentPath,
  didaResultStatusLabel,
  formatDate,
  formatSemanticDate,
  recentDateGroup,
  resultDisplayTitle,
  sourceTypeLabel,
} from "./SearchResultPresentation";
import { providerName } from "./ProviderLabels";
import type { SearchResult } from "./SearchTypes";
import { desktopFavoriteKind, favoriteDate, favoriteSourceColor, pageFavoriteKey, snippetFavoriteKey } from "./PageFavorites";
import type { FavoriteSortMode } from "./FavoritesToolbar";
import { journalEntryTitle } from "./JournalPresentation";

export type RecentGroup = {
  key: string;
  label: string;
  entries: Array<{ result: SearchResult; index: number }>;
  hideEntryDates?: boolean;
};

const MOBILE_RESULT_TIME = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function mobileRecentSourceLabel(result: SearchResult, path: string) {
  const type = sourceTypeLabel(result);
  const category = result.journalDate ? "日志" : ["页面", "子页面", "Markdown", "飞书文档"].includes(type) ? "资料" : type;
  const folder = path.split(" / ").pop();
  return [...new Set([category, result.libraryName, providerName(result.provider), folder].filter(Boolean))].join(" · ");
}

export type RecentResultListProps = {
  deferOffscreen?: boolean;
  compact?: boolean;
  favoritesSort?: FavoriteSortMode;
  recentGroups: RecentGroup[];
  selectedIndex: number;
  isMobileLayout: boolean;
  semanticRecentDates: boolean;
  onHoverResult: (index: number) => void;
  onSelectResult: (index: number) => void;
  onOpenResult: (result: SearchResult) => void;
  onContextResult: (event: ReactMouseEvent, result: SearchResult, index: number) => void;
  onPrepareResultLink: (result: SearchResult) => void;
  onDragResult: (event: ReactDragEvent, result: SearchResult) => void;
  renderLibraryIcon: (result: SearchResult, name: string) => ReactNode;
  favoriteIds?: Set<string>;
  snippetFavoriteIds?: Set<string>;
  onToggleFavorite?: (result: SearchResult) => void;
  onLocateInLibrary?: (result: SearchResult) => void;
  onAskAssistant?: (result: SearchResult) => void;
};

type RecentResultRowProps = {
  compact: boolean;
  favoritesSort?: FavoriteSortMode;
  result: SearchResult;
  index: number;
  selected: boolean;
  hideEntryDate: boolean;
  isMobileLayout: boolean;
  mobileCard: boolean;
  semanticRecentDates: boolean;
  favorite: boolean;
  onHoverResult: (index: number) => void;
  onSelectResult: (index: number) => void;
  onOpenResult: (result: SearchResult) => void;
  onContextResult: (event: ReactMouseEvent, result: SearchResult, index: number) => void;
  onPrepareResultLink: (result: SearchResult) => void;
  onDragResult: (event: ReactDragEvent, result: SearchResult) => void;
  renderLibraryIcon: (result: SearchResult, name: string) => ReactNode;
  onToggleFavorite?: (result: SearchResult) => void;
  onLocateInLibrary?: (result: SearchResult) => void;
  onAskAssistant?: (result: SearchResult) => void;
};

const RecentResultRow = memo(function RecentResultRow({
  compact, favoritesSort, result, index, selected, hideEntryDate, isMobileLayout, mobileCard, semanticRecentDates, favorite,
  onHoverResult, onSelectResult, onOpenResult, onContextResult, onPrepareResultLink,
  onDragResult, renderLibraryIcon, onToggleFavorite, onLocateInLibrary, onAskAssistant,
}: RecentResultRowProps) {
  const absoluteDate = formatDate(result.modifiedAt);
  const mobileDay = mobileCard ? recentDateGroup(result.modifiedAt) : undefined;
  const displayedDate = result.modifiedAt && (mobileDay?.key === "today" || mobileDay?.key === "yesterday")
    ? `${mobileDay.label} ${MOBILE_RESULT_TIME.format(result.modifiedAt * 1000)}`
    : semanticRecentDates ? formatSemanticDate(result.modifiedAt) : absoluteDate;
  const contextPath = compactRecentPath(result).trim();
  const showContextPath = Boolean(contextPath) && contextPath !== resultDisplayTitle(result).trim();
  const mobileSourceLabel = mobileCard ? mobileRecentSourceLabel(result, showContextPath ? contextPath : "") : "";
  const canFavorite = !mobileCard && Boolean(onToggleFavorite) && result.provider !== "hub";
  const taskStatusLabel = didaResultStatusLabel(result);
  const taskCompleted = taskStatusLabel === "已完成";
  // Page favorites deliberately omit search snippets; that is not empty-page evidence.
  const dimEmptyContent = !favorite && !result.favoriteKind && !result.snippet.trim();
  const displayedTitle = hideEntryDate ? journalEntryTitle(result) : resultDisplayTitle(result);
  const detailCard = !compact && !isMobileLayout;
  const detailSnippet = detailCard && result.favoriteKind !== "snippet" && result.snippet.trim()
    ? cleanSearchSnippet(result.snippet).slice(0, 180)
    : "";
  const canLocate = !isMobileLayout && Boolean(onLocateInLibrary) && result.provider !== "hub";
  const canAsk = !isMobileLayout && Boolean(onAskAssistant) && result.provider !== "hub";
  const kind = favoritesSort ? desktopFavoriteKind(result) : undefined;
  const savedDate = favoritesSort === "favorited" ? favoriteDate(result.favoritedAt) : "";
  const rowDate = savedDate || favoriteDate(result.modifiedAt);
  const rowDateTitle = savedDate ? `收藏于 ${savedDate}` : `原文更新于 ${rowDate}`;
  const sourceColor = favoriteSourceColor(result.provider);
  const Mark = favoritesSort ? StarOff : Star;

  return (
    <div
      className={`recent-item ${detailCard ? "detail-card" : ""} ${result.favoriteKind === "snippet" ? "saved-snippet" : ""} ${result.provider} ${canFavorite ? "has-favorite-action" : ""} ${canLocate ? "has-locate-action" : ""} ${canAsk ? "has-ask-action" : ""} ${dimEmptyContent ? "empty-content" : ""} ${taskCompleted ? "task-completed" : ""} ${selected ? "selected" : ""}`}
      onMouseEnter={() => {
        if (!isMobileLayout) onHoverResult(index);
        if (result.provider !== "hub") onPrepareResultLink(result);
      }}
      onContextMenu={(event) => onContextResult(event, result, index)}
    >
      <button
        className="recent-row"
        role="option"
        aria-selected={selected}
        draggable={!isMobileLayout && result.provider !== "hub"}
        onPointerDown={() => { if (result.provider !== "hub") onPrepareResultLink(result); }}
        onDragStart={isMobileLayout || result.provider === "hub" ? undefined : (event) => onDragResult(event, result)}
        onClick={() => onSelectResult(index)}
        onDoubleClick={isMobileLayout ? undefined : () => onOpenResult(result)}
      >
        {kind ? <>
          <span className={`favorite-row-copy ${kind}`}>
            {kind === "snippet" ? <>
              <span className="favorite-row-quote">“{cleanSearchSnippet(result.snippet)}”</span>
              <span className="favorite-row-context">
                <span className="favorite-row-dot" style={{ background: sourceColor }} aria-hidden="true" />
                <span title={displayedTitle}>{displayedTitle}</span>
                {result.sourceTitle && <span>· {result.sourceTitle}</span>}
                {result.pageNumber && <span className="favorite-row-page">· P.{result.pageNumber}</span>}
              </span>
            </> : <>
              <span className="favorite-row-title">
                {kind === "task"
                  ? <span className={`favorite-row-task${taskCompleted ? " done" : ""}`} title={taskStatusLabel ?? "未完成"}>{taskCompleted && <TaskCompletionIcon />}</span>
                  : <span className="favorite-row-dot" style={{ background: sourceColor }} title={result.libraryName} />}
                <span title={displayedTitle}>{displayedTitle}</span>
              </span>
              {contextPath && <span className="favorite-row-context" title={result.path}>{contextPath}</span>}
              {detailSnippet && <span className="favorite-row-excerpt">{detailSnippet}</span>}
            </>}
          </span>
          {rowDate && <time className="favorite-row-date" dateTime={rowDate} title={rowDateTitle}>{rowDate}</time>}
        </> : <>
        {!detailCard && renderLibraryIcon(result, result.libraryName)}
        <span className="recent-copy">
          {detailCard && (
            <span className="recent-detail-meta">
              {renderLibraryIcon(result, result.libraryName)}
              <span className="recent-detail-library">{result.libraryName}</span>
              {showContextPath && <span className="recent-detail-path" title={`${result.libraryName} / ${result.path}`}>{contextPath}</span>}
              {result.modifiedAt && absoluteDate && !hideEntryDate && (
                <time className="recent-date" dateTime={new Date(result.modifiedAt * 1000).toISOString()} title={absoluteDate}>
                  {displayedDate}
                </time>
              )}
            </span>
          )}
          {result.favoriteKind === "snippet" && <span className="saved-snippet-excerpt">「{result.snippet}」</span>}
          <strong className="recent-title" title={resultDisplayTitle(result)}>
            <span className="recent-title-text">{displayedTitle}</span>
            {taskStatusLabel && (taskCompleted
              ? <small className="dida-result-status completed" role="img" aria-label="已完成" title="已完成"><TaskCompletionIcon /></small>
              : <small className="dida-result-status abandoned">{taskStatusLabel}</small>)}
          </strong>
          {detailSnippet && <span className="recent-detail-snippet">{detailSnippet}</span>}
          {!isMobileLayout && !detailCard && showContextPath && <>
            <span className="recent-separator" aria-hidden="true">—</span>
            <span className="recent-path" title={`${result.libraryName} / ${result.path}`}>{contextPath}</span>
          </>}
          {isMobileLayout && result.favoriteKind!=="snippet" && result.snippet.trim() && <span className="mobile-result-summary">{cleanSearchSnippet(result.snippet).slice(0,120)}</span>}
          {isMobileLayout && <span className="mobile-recent-meta">
            {mobileCard
              ? <span className="mobile-recent-library" title={mobileSourceLabel}><span>{mobileSourceLabel}</span></span>
              : <>
                <span className="mobile-recent-library">{result.libraryName}</span>
                {showContextPath && <span className="recent-path" title={`${result.libraryName} / ${result.path}`}>{contextPath}</span>}
              </>}
            {result.modifiedAt && absoluteDate && !hideEntryDate && <time className="recent-date" dateTime={new Date(result.modifiedAt * 1000).toISOString()} title={absoluteDate}>{displayedDate}</time>}
          </span>}
        </span>
        {!isMobileLayout && !detailCard && result.modifiedAt && absoluteDate && !hideEntryDate && (
          <time className="recent-date" dateTime={new Date(result.modifiedAt * 1000).toISOString()} title={absoluteDate}>
            {displayedDate}
          </time>
        )}
        {mobileCard
          ? <span className="mobile-recent-details">详情与操作 <ChevronRight size={12} aria-hidden="true" /></span>
          : isMobileLayout && <span className="mobile-result-disclosure" aria-hidden="true">›</span>}
        </>}
      </button>
      {canAsk && onAskAssistant && <button
        type="button"
        className="result-ask-toggle"
        onClick={(event) => { event.stopPropagation(); onAskAssistant(result); }}
        aria-label="发给 Hub 助手"
        title="发给 Hub 助手"
      ><Sparkles size={13} /></button>}
      {canLocate && onLocateInLibrary && <button
        type="button"
        className="result-locate-toggle"
        onClick={(event) => { event.stopPropagation(); onLocateInLibrary(result); }}
        aria-label="在资料库层级中打开"
        title="在资料库层级中打开"
      ><FolderSearch size={14} /></button>}
      {canFavorite && onToggleFavorite && <button
        className={`result-favorite-toggle recent ${favorite ? "active" : ""}`}
        onClick={(event) => { event.stopPropagation(); onToggleFavorite(result); }}
        aria-label={result.favoriteKind === "snippet" ? "取消收藏此片段" : favorite ? "取消收藏页面" : "收藏页面"}
        title={result.favoriteKind === "snippet" ? "取消收藏此片段" : favorite ? "取消收藏页面" : "收藏整个页面"}
        aria-pressed={favorite}
      ><Mark size={14} fill={!favoritesSort && favorite ? "currentColor" : "none"} /></button>}
    </div>
  );
});

export function RecentResultList({
  deferOffscreen = false,
  compact = true,
  favoritesSort,
  recentGroups,
  selectedIndex,
  isMobileLayout,
  semanticRecentDates,
  onHoverResult,
  onSelectResult,
  onOpenResult,
  onContextResult,
  onPrepareResultLink,
  onDragResult,
  renderLibraryIcon,
  favoriteIds,
  snippetFavoriteIds,
  onToggleFavorite,
  onLocateInLibrary,
  onAskAssistant,
}: RecentResultListProps) {
  const list = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const defer = deferOffscreen && typeof IntersectionObserver !== "undefined";
  const firstScreen = defer ? Math.ceil(window.innerHeight / 32) + 6 : 0;
  useEffect(() => {
    if (!defer || !list.current) return;
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting);
      if (visible.length) setRevealed(previous => {
        const next = new Set(previous);
        for (const entry of visible) next.add(Number((entry.target as HTMLElement).dataset.recentIndex));
        return next;
      });
    }, { root: list.current.closest(".results-pane"), rootMargin: "320px 0px" });
    list.current.querySelectorAll("[data-recent-index]").forEach(row => observer.observe(row));
    return () => observer.disconnect();
  }, [defer, recentGroups, revealed, selectedIndex]);
  return (
    <div className={`recent-list ${favoritesSort ? `favorite-result-list ${compact ? "compact" : "detail"}` : !compact && !isMobileLayout ? "recent-list-detail" : "recent-list-compact"}`} role="listbox" ref={list}>
      {recentGroups.map((group) => (
        <section className={`recent-group ${isMobileLayout && group.key === "recent" ? "mobile-recent-cards" : ""} ${group.hideEntryDates ? "journal-day-group" : ""}`} key={group.key}>
          {group.label && (
            <h2 className="recent-group-label">
              <span>{group.label}</span>
              <small className="recent-group-count">{isMobileLayout ? (group.entries.length > 1 ? `${group.entries.length} 项` : "") : group.entries.length}</small>
            </h2>
          )}
          <div className={`recent-group-items${!favoritesSort && !compact && !isMobileLayout ? " recent-group-cards" : ""}`}>
            {group.entries.map(({ result, index }) => defer && index >= firstScreen && index !== selectedIndex && !revealed.has(index) ? (
              <div key={result.entityKey} className="recent-item" data-recent-index={index} aria-hidden="true"><span className="recent-row" /></div>
            ) : <RecentResultRow
                key={result.entityKey}
                compact={compact}
                favoritesSort={favoritesSort}
                result={result}
                index={index}
                selected={index === selectedIndex}
                hideEntryDate={Boolean(group.hideEntryDates)}
                isMobileLayout={isMobileLayout}
                mobileCard={isMobileLayout && group.key === "recent"}
                semanticRecentDates={semanticRecentDates}
                favorite={result.favoriteKind === "snippet" ? snippetFavoriteIds?.has(snippetFavoriteKey(result)) ?? false : favoriteIds?.has(pageFavoriteKey(result)) ?? false}
                onHoverResult={onHoverResult}
                onSelectResult={onSelectResult}
                onOpenResult={onOpenResult}
                onContextResult={onContextResult}
                onPrepareResultLink={onPrepareResultLink}
                onDragResult={onDragResult}
                renderLibraryIcon={renderLibraryIcon}
                onToggleFavorite={onToggleFavorite}
                onLocateInLibrary={onLocateInLibrary}
                onAskAssistant={onAskAssistant}
              />)}
          </div>
        </section>
      ))}
    </div>
  );
}
