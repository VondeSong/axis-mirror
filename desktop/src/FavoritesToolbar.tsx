import { useContext, useState } from "react";
import { ArrowUpDown, PanelLeft, Search, Sparkles, X } from "lucide-react";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import type { DesktopFavoriteKind } from "./PageFavorites";
import { WorkspaceHeaderContext } from "./WorkspaceChrome";

export type FavoriteSortMode = "favorited" | "modified";

export function FavoritesToolbar({
  favoriteFilter,
  onFavoriteFilterChange,
  allCount,
  pageCount,
  snippetCount,
  taskCount = 0,
  visibleCount,
  headerTitle,
  navOpen,
  onToggleNav,
  showWorkspaceActions = true,
  sourceFilter,
  totalFavoriteCount,
  hiddenByLibraryCount,
  localQuery,
  onLocalQueryChange,
  sortMode,
  onToggleSort,
  compact,
  onChangeCompact,
  visibleSnippetCount = 0,
  onSendSnippetsToAssistant,
  onClearScope,
  lastRemoved,
  onUndoRemove,
  onDismissUndo,
  sourceDocumentFilter,
  onClearSourceDocumentFilter,
}: {
  favoriteFilter: DesktopFavoriteKind;
  onFavoriteFilterChange?: (filter: DesktopFavoriteKind) => void;
  allCount: number;
  pageCount: number;
  snippetCount: number;
  taskCount?: number;
  visibleCount?: number;
  headerTitle?: string;
  navOpen?: boolean;
  onToggleNav?: () => void;
  showWorkspaceActions?: boolean;
  sourceFilter?: {
    libraries: Pick<LibrarySummary, "id" | "name">[];
    counts: ReadonlyMap<string, number>;
    globalIds: string[] | null;
    activeId: string;
    onChange: (id: string) => void;
  };
  totalFavoriteCount: number;
  hiddenByLibraryCount: number;
  localQuery: string;
  onLocalQueryChange: (value: string) => void;
  sortMode: FavoriteSortMode;
  onToggleSort: () => void;
  compact?: boolean;
  onChangeCompact?: (compact: boolean) => void;
  visibleSnippetCount?: number;
  onSendSnippetsToAssistant?: () => void;
  onClearScope?: () => void;
  lastRemoved: SearchResult | null;
  onUndoRemove: () => void;
  onDismissUndo: () => void;
  sourceDocumentFilter?: { libraryId: string; documentId: string; title: string } | null;
  onClearSourceDocumentFilter?: () => void;
}) {
  const shell = useContext(WorkspaceHeaderContext);
  const [searchFocused, setSearchFocused] = useState(false);
  const [sourceFocused, setSourceFocused] = useState(false);
  const counts: Record<DesktopFavoriteKind, number> = {
    all: allCount,
    page: pageCount,
    snippet: snippetCount,
    task: taskCount,
  };
  const resolvedTitle =
    headerTitle ??
    (favoriteFilter === "page" ? "页面" : favoriteFilter === "snippet" ? "片段" : "全部收藏");
  const resolvedCount = visibleCount ?? counts[favoriteFilter];

  return (
    <div className={`favorites-toolbar-wrap${navOpen ? " has-nav-open" : ""}`}>
      <div className="favorites-toolbar-row" onMouseDown={shell?.onMouseDown}>
        <div className="favorites-toolbar-left">
          {onToggleNav && (
            <button
              type="button"
              className="favorites-nav-toggle"
              aria-expanded={Boolean(navOpen)}
              aria-label={navOpen ? "收起收藏导航" : "展开收藏导航"}
              title={navOpen ? "收起收藏导航" : "展开收藏导航"}
              onClick={onToggleNav}
            >
              <PanelLeft size={14} aria-hidden="true" />
            </button>
          )}
          <span className="favorites-header-title" title={resolvedTitle}>{resolvedTitle}</span>
          <span className="favorites-header-count">{resolvedCount}</span>
          <div className="favorite-kind-filter" role="group" aria-label="收藏类型">
            {([["all", "全部"], ["page", "页面"], ["snippet", "片段"], ["task", "任务"]] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="result-density"
                aria-pressed={favoriteFilter === value}
                onClick={() => onFavoriteFilterChange?.(value)}
              >
                <span>{label}</span>
                <small className="fav-kind-count">{counts[value]}</small>
              </button>
            ))}
          </div>
          {visibleSnippetCount >= 2 && onSendSnippetsToAssistant && (
            <button
              type="button"
              className="favorites-batch-ai-btn"
              title="将当前可见片段汇总挂载到 Hub 助手"
              onClick={onSendSnippetsToAssistant}
            >
              <Sparkles size={12} aria-hidden="true" />
              <span>汇总 {visibleSnippetCount} 条片段发给助手</span>
            </button>
          )}
        </div>

        <div className="favorites-toolbar-controls">
          <label
            className="favorites-local-search"
            data-hub-keyboard-scope="favorites-search"
            data-keyboard-open={searchFocused || localQuery.trim().length > 0 ? "true" : undefined}
          >
            <Search size={13} aria-hidden="true" />
            <input
              type="text"
              value={localQuery}
              aria-label="在收藏中筛选"
              placeholder={`在 ${allCount} 项收藏中筛选…`}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                if (localQuery) {
                  onLocalQueryChange("");
                } else {
                  event.currentTarget.blur();
                }
              }}
              onChange={(event) => onLocalQueryChange(event.target.value)}
            />
            {localQuery && (
              <button
                type="button"
                className="favorites-local-clear"
                aria-label="清空收藏筛选"
                title="清空筛选"
                onClick={() => onLocalQueryChange("")}
              >
                <X size={12} />
              </button>
            )}
          </label>

          <button
            type="button"
            className="favorites-sort-btn"
            aria-label={`排序方式：${sortMode === "favorited" ? "最近收藏" : "最近更新"}`}
            title="切换收藏排序依据"
            onClick={onToggleSort}
          >
            <ArrowUpDown size={13} aria-hidden="true" />
            <span>{sortMode === "favorited" ? "最近收藏" : "最近更新"}</span>
          </button>

          {typeof compact === "boolean" && onChangeCompact && (
            <div className="search-density-segment" role="group" aria-label="收藏列表密度">
              <button
                type="button"
                className={compact ? "active" : ""}
                aria-pressed={compact}
                onClick={() => onChangeCompact(true)}
              >
                紧凑
              </button>
              <button
                type="button"
                className={!compact ? "active" : ""}
                aria-pressed={!compact}
                onClick={() => onChangeCompact(false)}
              >
                详情
              </button>
            </div>
          )}

          <span className="favorites-quota-pill" title="本地 Profile 收藏配额">
            {totalFavoriteCount} / 200
          </span>
          {showWorkspaceActions && shell?.actions && <div className="favorites-workspace-actions">{shell.actions}</div>}
        </div>
      </div>

      {sourceFilter && sourceFilter.libraries.length > 0 && (
        <label
          className="favorites-compact-source"
          data-hub-keyboard-scope="favorites-source"
          data-keyboard-open={sourceFocused ? "true" : undefined}
        >
          <span>来源资料库</span>
          <select
            value={sourceFilter.activeId}
            onFocus={() => setSourceFocused(true)}
            onBlur={() => setSourceFocused(false)}
            onChange={(event) => sourceFilter.onChange(event.target.value)}
          >
            <option value="all">全部来源</option>
            {sourceFilter.libraries.map((library) => (
              <option key={library.id} value={library.id}>
                {library.name} · {sourceFilter.counts.get(library.id) ?? 0}
                {sourceFilter.globalIds && !sourceFilter.globalIds.includes(library.id) ? "（未在全局范围选中）" : ""}
              </option>
            ))}
          </select>
        </label>
      )}

      {sourceDocumentFilter && (
        <div className="favorites-scope-banner" role="status">
          <span>来源文档精确筛选：<strong>{sourceDocumentFilter.title}</strong></span>
          {onClearSourceDocumentFilter && (
            <button type="button" onClick={onClearSourceDocumentFilter}>
              显示全部收藏
            </button>
          )}
        </div>
      )}

      {hiddenByLibraryCount > 0 && (
        <div className="favorites-scope-banner" role="status">
          <span>
            当前资料库范围显示 {totalFavoriteCount - hiddenByLibraryCount}/{totalFavoriteCount} 项收藏，其余 {hiddenByLibraryCount} 项位于未选资料库
          </span>
          {onClearScope && (
            <button type="button" onClick={onClearScope}>
              显示全部收藏
            </button>
          )}
        </div>
      )}

      {lastRemoved && (
        <div className="favorites-undo-banner" role="status" aria-live="polite">
          <span>已移出收藏「{lastRemoved.title}」</span>
          <div className="favorites-undo-actions">
            <button type="button" className="favorites-undo-btn" onClick={onUndoRemove}>
              撤销恢复
            </button>
            <button
              type="button"
              className="favorites-undo-dismiss"
              aria-label="关闭撤回提示"
              title="关闭"
              onClick={onDismissUndo}
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
