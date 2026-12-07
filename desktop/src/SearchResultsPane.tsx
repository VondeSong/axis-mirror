import { useContext } from "react";
import { AgentPanelContext, AgentTagRequestContext, AgentTextMaterialContext } from "./StandaloneAgentLauncher";
import { resultDisplayTitle } from "./SearchResultPresentation";
import { userProfileStorage } from "./UserProfileStorage";
import { CalendarDays, Grid2X2, List, Plus, Search, StarOff, Tags, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { FavoritesToolbar, type FavoriteSortMode } from "./FavoritesToolbar";
import { FavoritesSidebar } from "./FavoritesSidebar";
import { tagCleanupReason } from "./DesktopSidebar";
import type { SidebarTagSummary } from "./DesktopSidebar";
import { RecentResultList, type RecentGroup } from "./RecentResultList";
import { QuickSearchResultList } from "./QuickSearchResultList";
import { ResultContextMenu, type ResultContextMenuState } from "./ResultContextMenu";
import type { SearchResult } from "./SearchTypes";
import { TagPropertiesCard } from "./TagPropertiesCard";
import { TagRelationGraph } from "./TagRelationGraph";
import { TagGovernanceInbox } from "./TagGovernanceInbox";
import { TagAssignmentInbox } from "./TagAssignmentInbox";
import type { TagTaxonomySummary } from "./TagTaxonomy";
import { TagLibraryFilter } from "./TagLibraryFilter";
import type { LibrarySummary } from "./SearchTypes";
import { useResultContextMemory } from "./useResultContextMemory";
import { desktopFavoriteKind, snippetFavoriteKey, type DesktopFavoriteKind } from "./PageFavorites";
import { journalScopeTitle } from "./JournalPresentation";
import { JournalWorkspace } from "./JournalWorkspace";
import { useJournalViews } from "./JournalViews";

type SearchResultsPaneProps = {
  snippetFavoriteIds?: Set<string>;
  onToggleSnippetFavorite?: (result: SearchResult) => void;
  favoriteFilter?: "all" | "page" | "snippet";
  onFavoriteFilterChange?: (filter: "all" | "page" | "snippet") => void;
  navigationContext?: string;
  contextReady?: boolean;
  onRestoreSelection?: (index: number) => void;
  selectionManagedByData?: boolean;
  resultLabel: string;
  error: string;
  searching: boolean;
  query: string;
  results: SearchResult[];
  recentGroups: RecentGroup[];
  selectedIndex: number;
  showSelection?: boolean;
  isMobileLayout: boolean;
  semanticRecentDates: boolean;
  onHoverResult: (index: number) => void;
  onSelectResult: (index: number) => void;
  onOpenResult: (result: SearchResult) => void;
  onPrepareResultLink: (result: SearchResult) => void;
  onDragResult: (event: ReactDragEvent, result: SearchResult) => void;
  onCopyResultLink: (result: SearchResult) => void | Promise<void>;
  onCopyResultMarkdown: (result: SearchResult) => void | Promise<void>;
  onCopyResultTitle: (result: SearchResult) => void | Promise<void>;
  onCopyResultSummary: (result: SearchResult) => void | Promise<void>;
  onRevealResult: (result: SearchResult) => void | Promise<void>;
  canRevealResult: (result: SearchResult) => boolean;
  onLocateInLibrary?: (result: SearchResult) => void;
  renderLibraryIcon: (result: SearchResult, name: string) => ReactNode;
  collectionView?: "journals" | "favorites" | "history" | "tags";
  collectionQuery?: string;
  selectedCollectionTag?: SidebarTagSummary;
  selectedTagColor?: string;
  selectedTagDescription?: string;
  selectedTagParent?: string;
  selectedTagAliases?: string[];
  selectedTagTaxonomy?: TagTaxonomySummary | null;
  selectedTagGroup?: string;
  selectedTagLibraryCount?: number;
  selectedTagLastUpdated?: string;
  selectedTagRelated?: Array<SidebarTagSummary & { color: string }>;
  selectedTagFavorite?: boolean;
  onChangeSelectedTagColor?: (color: string) => void;
  onChangeSelectedTagDescription?: (description: string) => void;
  onToggleSelectedTagFavorite?: () => void;
  onSelectedTagTaxonomyChanged?: () => void;
  collectionTags?: SidebarTagSummary[];
  collectionTagColors?: Record<string, string>;
  onSelectCollectionTag?: (tag: SidebarTagSummary) => void;
  tagOverviewMode?: "all" | "cleanup";
  tagOverviewAllCount?: number;
  tagOverviewCleanupCount?: number;
  onChangeTagOverviewMode?: (mode: "all" | "cleanup") => void;
  tagLibraries?: LibrarySummary[];
  tagsLoading?: boolean;
  selectedTagLibraryIds?: string[] | null;
  onChangeTagLibraries?: (ids: string[] | null) => void;
  favoriteIds?: Set<string>;
  allFavorites?: SearchResult[];
  favoritesPreview?: ReactNode;
  favoritePreviewHasActions?: boolean;
  favoriteDocumentFilter?: { libraryId: string; documentId: string; title: string } | null;
  onClearFavoriteDocumentFilter?: () => void;
  onToggleFavorite?: (result: SearchResult) => void;
  onSearchGlobally?: (query: string) => void;
  onCreateJournal?: () => void;
  selectedJournalDate?: string;
  journalDataVersion?: string;
  journalSelectedKey?: string;
  journalTargetRecordId?: string;
  onJournalTargetHandled?: () => void;
  onNavigateJournalDate?: (date: string) => void;
  onCreateJournalDate?: (date: string) => void;
  onClearJournalDate?: () => void;
  scopeLabel?: string;
  onClearScope?: () => void;
  mobileSearchIntro?: ReactNode;
  mobileEmptyAction?: { label: string; onClick: () => void };
  activeFilterCount?: number;
  onResetFilters?: () => void;
  compact?: boolean;
  onChangeCompact?: (compact: boolean) => void;
  hideDensityToggle?: boolean;
  hideResultLabel?: boolean;
  onTagTabChange?: (management: boolean) => void;
  onPreviewEvidence?: (result: SearchResult) => void;
};

export function SearchResultsPane({
  snippetFavoriteIds, onToggleSnippetFavorite, favoriteFilter = "all", onFavoriteFilterChange,
  selectedJournalDate = "", onClearJournalDate, journalDataVersion = "", journalSelectedKey, journalTargetRecordId, onJournalTargetHandled, onNavigateJournalDate, onCreateJournalDate,
  navigationContext = "", contextReady = true, onRestoreSelection, selectionManagedByData = false,
  resultLabel, error, searching, query, results, recentGroups, selectedIndex, showSelection = true,
  isMobileLayout, semanticRecentDates, onHoverResult, onSelectResult,
  onOpenResult, onPrepareResultLink, onDragResult, onCopyResultLink, onCopyResultMarkdown,
  onCopyResultTitle, onCopyResultSummary, onRevealResult, canRevealResult, onLocateInLibrary, renderLibraryIcon, collectionView, collectionQuery = "", selectedCollectionTag,
  collectionTags, onSelectCollectionTag, tagOverviewMode = "all", tagOverviewAllCount, tagOverviewCleanupCount, onChangeTagOverviewMode, favoriteIds, allFavorites, favoritesPreview, favoritePreviewHasActions, favoriteDocumentFilter = null, onClearFavoriteDocumentFilter, onToggleFavorite, onSearchGlobally,
  collectionTagColors = {},
  tagLibraries = [], tagsLoading = false, selectedTagLibraryIds = null, onChangeTagLibraries,
  selectedTagColor = "#4C8FD4", selectedTagDescription = "", selectedTagGroup = "未分组",
  selectedTagParent = "", selectedTagAliases = [], selectedTagTaxonomy,
  selectedTagLibraryCount = 0, selectedTagLastUpdated = "暂无", selectedTagRelated = [],
  selectedTagFavorite = false, onChangeSelectedTagColor, onChangeSelectedTagDescription,
  onToggleSelectedTagFavorite, onSelectedTagTaxonomyChanged, onCreateJournal,
  scopeLabel, onClearScope, activeFilterCount = 0, onResetFilters,
  compact: compactProp, onChangeCompact, hideDensityToggle = false, hideResultLabel = false,
  onTagTabChange, onPreviewEvidence, mobileSearchIntro, mobileEmptyAction,
}: SearchResultsPaneProps) {
  const journalViews = useJournalViews();
  const resultMemory = useResultContextMemory(
    navigationContext, results, selectedIndex, contextReady && !searching,
    onRestoreSelection, selectionManagedByData, Boolean(mobileSearchIntro),
  );
  const [tagView, setTagView] = useState<{ tag: string; tab: "content" | "assignment" | "relations" }>({ tag: "", tab: "content" });
  const assistantPanel=useContext(AgentPanelContext),tagAssistant=useContext(AgentTagRequestContext),textMaterial=useContext(AgentTextMaterialContext);
  const tab = isMobileLayout ? "content" : tagView.tag === selectedCollectionTag?.normalizedName ? tagView.tab : "content";
  const tagPage = collectionView === "tags" && !!selectedCollectionTag && !query.trim();
  const showContent = !tagPage || tab === "content";
  const [tagSort, setTagSort] = useState<"name" | "count">("name");
  const [internalCompact, setInternalCompact] = useState(() => { try { return userProfileStorage.getItem("hub.results.compact") === "true"; } catch { return false; } });
  const compact = compactProp ?? internalCompact;
  const setCompact = useCallback((next: boolean) => {
    if (onChangeCompact) {
      onChangeCompact(next);
      return;
    }
    setInternalCompact(next);
    try { userProfileStorage.setItem("hub.results.compact", String(next)); } catch { /* Keep the selection for this session. */ }
  }, [onChangeCompact]);
  const [tagLayout, setTagLayout] = useState<"grid" | "list">("grid");
  const [localTagQuery, setLocalTagQuery] = useState("");
  const [localFavQuery, setLocalFavQuery] = useState("");
  const [favSortMode, setFavSortMode] = useState<FavoriteSortMode>("favorited");
  const [favNavOpen, setFavNavOpen] = useState(true);
  const [favNavLib, setFavNavLib] = useState("all");
  const [favoriteTaskOnly, setFavoriteTaskOnly] = useState(false);
  const desktopFavoriteFilter = favoriteTaskOnly && favoriteFilter === "all" ? "task" : favoriteFilter;
  const selectFavoriteKind = (filter: DesktopFavoriteKind) => {
    setFavoriteTaskOnly(filter === "task");
    onFavoriteFilterChange?.(filter === "task" ? "all" : filter);
  };
  const [lastRemovedFav, setLastRemovedFav] = useState<SearchResult | null>(null);
  useEffect(() => {
    if (collectionView !== "favorites") {
      setLocalFavQuery("");
      setFavNavLib("all");
      setFavoriteTaskOnly(false);
      setLastRemovedFav(null);
    }
    if (collectionView !== "tags" || selectedCollectionTag) {
      setLocalTagQuery("");
    }
  }, [collectionView, selectedCollectionTag]);
  const [contextMenu, setContextMenu] = useState<ResultContextMenuState | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const openContextMenu = useCallback((event: ReactMouseEvent, result: SearchResult, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    onSelectResult(index);
    if(result.provider==="hub"){setContextMenu(null);return;}
    onPrepareResultLink(result);
    setContextMenu({ result, x: event.clientX, y: event.clientY });
  }, [onPrepareResultLink, onSelectResult]);
  const showTagOverview = collectionView === "tags" && !selectedCollectionTag && !query.trim();
  const sortedCollectionTags = useMemo(() => {
    const term = !isMobileLayout ? localTagQuery.trim().toLocaleLowerCase() : "";
    const filtered = term
      ? (collectionTags ?? []).filter((tag) => tag.name.toLocaleLowerCase().includes(term))
      : [...(collectionTags ?? [])];
    return filtered.sort((left, right) => (
      tagSort === "name"
        ? left.name.localeCompare(right.name, "zh-CN") || right.count - left.count
        : right.count - left.count || left.name.localeCompare(right.name, "zh-CN")
    ));
  }, [collectionTags, isMobileLayout, localTagQuery, tagSort]);
  const desktopFavoritesMode = collectionView === "favorites" && !query.trim() && !isMobileLayout;
  const favoritesPool = allFavorites ?? results;
  const favoritesInScope = useMemo(() => {
    if (!desktopFavoritesMode) return [];
    if (selectedTagLibraryIds === null) return favoritesPool;
    const allowed = new Set(selectedTagLibraryIds);
    return favoritesPool.filter((item) => allowed.has(item.libraryId));
  }, [desktopFavoritesMode, favoritesPool, selectedTagLibraryIds]);
  const favSnippetCount = useMemo(() => favoritesInScope.filter((item) => item.favoriteKind === "snippet").length, [favoritesInScope]);
  const favTaskCount = favoritesInScope.filter((item) => desktopFavoriteKind(item) === "task").length;
  const favPageCount = favoritesInScope.length - favSnippetCount - favTaskCount;
  const favoritesInNavScope = favNavLib === "all"
    ? favoritesInScope
    : favoritesInScope.filter((result) => result.libraryId === favNavLib || result.spaceId === favNavLib);
  const navFavoriteSnippetCount = favoritesInNavScope.filter((item) => item.favoriteKind === "snippet").length;
  const navFavoriteTaskCount = favoritesInNavScope.filter((item) => desktopFavoriteKind(item) === "task").length;
  const favLibraryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of favoritesInScope) {
      counts.set(item.libraryId, (counts.get(item.libraryId) ?? 0) + 1);
    }
    return counts;
  }, [favoritesInScope]);
  const favHiddenByLibraryCount = desktopFavoritesMode ? Math.max(0, favoritesPool.length - favoritesInScope.length) : 0;
  const displayedRecentGroups = useMemo(() => {
    if (!desktopFavoritesMode) return recentGroups;
    const term = localFavQuery.trim().toLocaleLowerCase();
    const entries = recentGroups.flatMap((group) => group.entries).filter(({ result }) => {
      if (desktopFavoriteFilter !== "all" && desktopFavoriteKind(result) !== desktopFavoriteFilter) return false;
      if (favNavLib !== "all" && result.libraryId !== favNavLib && result.spaceId !== favNavLib) return false;
      if (favoriteDocumentFilter && (
        (result.libraryId !== favoriteDocumentFilter.libraryId && result.spaceId !== favoriteDocumentFilter.libraryId)
        || result.documentId !== favoriteDocumentFilter.documentId
      )) return false;
      return !term || `${result.title} ${result.snippet} ${result.path} ${result.libraryName}`.toLocaleLowerCase().includes(term);
    });
    if (favSortMode === "modified") {
      entries.sort((left, right) => (right.result.modifiedAt ?? 0) - (left.result.modifiedAt ?? 0));
    }
    return entries.length ? [{ key: "favorites", label: "", entries }] : [];
  }, [desktopFavoritesMode, desktopFavoriteFilter, favNavLib, favSortMode, favoriteDocumentFilter, localFavQuery, recentGroups]);
  useEffect(() => {
    if (!desktopFavoritesMode || searching) return;
    const entries = displayedRecentGroups[0]?.entries;
    if (entries?.length && !entries.some((entry) => entry.index === selectedIndex)) {
      onSelectResult(entries[0].index);
    }
  }, [desktopFavoritesMode, displayedRecentGroups, onSelectResult, searching, selectedIndex]);
  const favVisibleCount = useMemo(
    () => (desktopFavoritesMode ? displayedRecentGroups.reduce((sum, group) => sum + group.entries.length, 0) : 0),
    [desktopFavoritesMode, displayedRecentGroups],
  );
  const favHeaderTitle = useMemo(() => {
    const kindLabel = { all: "全部收藏", page: "页面", snippet: "片段", task: "任务" }[desktopFavoriteFilter];
    if (favNavLib === "all") return kindLabel;
    const libName = tagLibraries.find((lib) => lib.id === favNavLib)?.name;
    return libName ? `${libName} · ${kindLabel}` : kindLabel;
  }, [desktopFavoriteFilter, favNavLib, tagLibraries]);
  const hasVisibleFavorites = !desktopFavoritesMode || displayedRecentGroups.some((group) => group.entries.length > 0);
  const visibleFavoriteSnippets = useMemo(
    () => (desktopFavoritesMode ? displayedRecentGroups.flatMap((group) => group.entries.map((entry) => entry.result).filter((item) => item.favoriteKind === "snippet")) : []),
    [desktopFavoritesMode, displayedRecentGroups],
  );
  const handleAskAssistant = useCallback((result: SearchResult) => {
    if (!assistantPanel) return;
    if (result.favoriteKind === "snippet" && textMaterial && result.snippet.trim()) {
      const trimmed = result.snippet.trim();
      textMaterial.setPending({
        kind: "text",
        title: resultDisplayTitle(result),
        text: trimmed.length <= 2450 ? trimmed : `${trimmed.slice(0, 2430)}…（已按助手字数上限节选）`,
      });
      assistantPanel(null);
      return;
    }
    assistantPanel({ result });
  }, [assistantPanel, textMaterial]);
  const handleSendSnippetsToAssistant = useCallback(() => {
    if (!assistantPanel || !textMaterial || visibleFavoriteSnippets.length < 2) return;
    const formatted = visibleFavoriteSnippets
      .map((item, idx) => `【片段 ${idx + 1}】${resultDisplayTitle(item)}（${item.libraryName}${item.path ? ` / ${item.path}` : ""}）\n${item.snippet.trim()}`)
      .join("\n\n");
    textMaterial.setPending({
      kind: "text",
      title: `收藏片段汇总（${visibleFavoriteSnippets.length} 条）`,
      text: formatted.length <= 2450 ? formatted : `${formatted.slice(0, 2430)}…（已按助手字数上限节选）`,
    });
    assistantPanel(null);
  }, [assistantPanel, textMaterial, visibleFavoriteSnippets]);
  const handleToggleFavorite = useCallback((result: SearchResult) => {
    if (!onToggleFavorite) return;
    if (desktopFavoritesMode) {
      setLastRemovedFav(result);
    }
    onToggleFavorite(result);
  }, [desktopFavoritesMode, onToggleFavorite]);
  const handleUndoRemoveFavorite = useCallback(() => {
    if (!lastRemovedFav || !onToggleFavorite) return;
    const target = lastRemovedFav;
    setLastRemovedFav(null);
    onToggleFavorite(target);
  }, [lastRemovedFav, onToggleFavorite]);

  const activeFavQuery = desktopFavoritesMode ? localFavQuery.trim() : collectionQuery.trim();
  const hasFavoriteFilters = desktopFavoritesMode && (Boolean(activeFavQuery) || desktopFavoriteFilter !== "all" || favNavLib !== "all");
  const favSourceName = desktopFavoritesMode ? tagLibraries.find((library) => library.id === favNavLib)?.name : undefined;
  const emptyTitle = collectionView === "journals"
    ? selectedJournalDate ? `${journalScopeTitle(selectedJournalDate)}还没有日志` : "还没有日志页面"
    : collectionView === "favorites"
    ? activeFavQuery ? `收藏中未找到“${activeFavQuery}”` : favSourceName ? `「${favSourceName}」没有符合筛选的收藏` : desktopFavoriteFilter === "task" ? "当前分类下暂无收藏任务" : favoriteFilter === "snippet" ? "当前范围没有收藏片段" : favoriteFilter === "page" ? "当前范围没有收藏页面" : "当前分类下暂无收藏"
    : collectionView === "history"
      ? "还没有浏览记录"
      : collectionView === "tags"
        ? selectedCollectionTag ? `#${selectedCollectionTag.name} 暂无匹配文档` : "从左侧选择一个标签"
        : "没有找到匹配内容";
  const emptyHint = collectionView === "journals"
    ? selectedJournalDate ? "选择日历中带圆点的日期，或返回全部日志。" : "Craft 日期页面和 Obsidian Journals 文件会显示在这里"
    : collectionView === "favorites"
    ? "可切换资料库查看其他收藏，或点击内容旁的星标添加收藏"
    : collectionView === "history"
      ? "打开或预览过的文档会出现在这里"
      : collectionView === "tags"
        ? selectedCollectionTag ? "可调整资料库或日期筛选范围" : "这里汇总 Craft、Obsidian 和滴答清单中的标签"
        : "尝试更短的关键词，或清除筛选条件";

  const searchLanding = !query.trim() && !collectionView;
  const mobileSearchPage = isMobileLayout && !collectionView;
  const collectionList = !query.trim() && (collectionView === "journals" || collectionView === "favorites" || collectionView === "history");
  const emptyResults = showContent && !error && !searching && !showTagOverview && (results.length === 0 || !hasVisibleFavorites);
  const displayedSelectedIndex = showSelection ? selectedIndex : -1;

  if (collectionView === "journals" && !query.trim() && journalViews) return <JournalWorkspace
    libraries={tagLibraries} scope={selectedTagLibraryIds} dataVersion={journalDataVersion}
    selectedDate={selectedJournalDate} selectedKey={journalSelectedKey}
    targetRecordId={journalTargetRecordId} onTargetRecordHandled={onJournalTargetHandled}
    onNavigateDate={onNavigateJournalDate}
    onPreview={onPreviewEvidence ?? onOpenResult} onOpen={onOpenResult} onCreate={onCreateJournalDate}
    renderIcon={renderLibraryIcon} favoriteIds={favoriteIds} onFavorite={onToggleFavorite} />;

  const favoritesToolbar = desktopFavoritesMode && (
        <FavoritesToolbar
          favoriteFilter={desktopFavoriteFilter}
          onFavoriteFilterChange={selectFavoriteKind}
          allCount={favoritesInNavScope.length}
          pageCount={favoritesInNavScope.length - navFavoriteSnippetCount - navFavoriteTaskCount}
          snippetCount={navFavoriteSnippetCount}
          taskCount={navFavoriteTaskCount}
          visibleCount={favVisibleCount}
          headerTitle={favHeaderTitle}
          navOpen={favNavOpen}
          onToggleNav={() => setFavNavOpen((open) => !open)}
          showWorkspaceActions={!hasVisibleFavorites || !favoritePreviewHasActions}
          sourceFilter={{ libraries: tagLibraries, counts: favLibraryCounts, globalIds: selectedTagLibraryIds, activeId: favNavLib, onChange: setFavNavLib }}
          totalFavoriteCount={favoritesPool.length}
          hiddenByLibraryCount={favHiddenByLibraryCount}
          localQuery={localFavQuery}
          onLocalQueryChange={setLocalFavQuery}
          sortMode={favSortMode}
          onToggleSort={() => setFavSortMode((current) => current === "favorited" ? "modified" : "favorited")}
          compact={compact}
          onChangeCompact={setCompact}
          visibleSnippetCount={visibleFavoriteSnippets.length}
          onSendSnippetsToAssistant={assistantPanel && textMaterial ? handleSendSnippetsToAssistant : undefined}
          onClearScope={onClearScope}
          lastRemoved={lastRemovedFav}
          onUndoRemove={handleUndoRemoveFavorite}
          onDismissUndo={() => setLastRemovedFav(null)}
          sourceDocumentFilter={favoriteDocumentFilter}
          onClearSourceDocumentFilter={onClearFavoriteDocumentFilter}
        />
  );

  const paneNode = (
    <div ref={resultMemory.ref} onScroll={resultMemory.onScroll} className={`results-pane ${compact ? "compact-results" : ""} ${collectionView === "journals" ? "journal-results" : ""} ${searchLanding ? "search-home-results" : ""} ${collectionList ? "collection-list-results" : ""} ${emptyResults ? "empty-results" : ""} ${scopeLabel && scopeLabel !== "全部资料库" ? "scoped-results" : ""} ${mobileSearchPage ? "mobile-search-results" : ""}`}>
      {mobileSearchIntro}
      {!desktopFavoritesMode && collectionView === "favorites" && !query.trim() && <div className="favorite-kind-filter" role="group" aria-label="收藏类型">
        {([['all', '全部'], ['page', '页面'], ['snippet', '片段']] as const).map(([value, label]) => <button key={value} className="result-density" aria-pressed={favoriteFilter === value} onClick={() => onFavoriteFilterChange?.(value)}>{label}</button>)}
      </div>}
      {!mobileSearchPage && scopeLabel && scopeLabel !== "全部资料库" && !(desktopFavoritesMode && favHiddenByLibraryCount > 0) && <div className="workspace-scope"><span>当前范围：{scopeLabel}</span>{onClearScope && <button onClick={onClearScope}>查看全部资料库</button>}</div>}
      {collectionView === "tags" && selectedCollectionTag && !query.trim() && (
        <>
        <TagPropertiesCard
          tag={selectedCollectionTag}
          color={selectedTagColor}
          description={selectedTagDescription}
          parent={selectedTagParent}
          aliases={selectedTagAliases}
          taxonomy={selectedTagTaxonomy}
          groupLabel={selectedTagGroup}
          libraryCount={selectedTagLibraryCount}
          lastUpdatedLabel={selectedTagLastUpdated}
          relatedTags={selectedTagRelated}
          favorite={selectedTagFavorite}
          readOnly={isMobileLayout}
          onChangeColor={(color) => onChangeSelectedTagColor?.(color)}
          onChangeDescription={(description) => onChangeSelectedTagDescription?.(description)}
          onToggleFavorite={() => onToggleSelectedTagFavorite?.()}
          onSelectRelatedTag={(tag) => onSelectCollectionTag?.(tag)}
        />
        {!isMobileLayout && <nav className="tag-workspace-tabs" aria-label="标签工作区">
          {assistantPanel&&tagAssistant&&<button type="button" onClick={()=>{tagAssistant.setPending({tagId:selectedCollectionTag.normalizedName,label:selectedCollectionTag.name,task:tab==="relations"?"relations":tab==="assignment"?"missing":"definition"});assistantPanel(null);}}>交给标签助手</button>}
          {([['content', '内容'], ['assignment', '内容补标'], ['relations', '标签关系']] as const).map(([value, label]) => <button key={value} aria-current={tab === value ? 'page' : undefined} onClick={() => { setTagView({ tag: selectedCollectionTag.normalizedName, tab: value }); onTagTabChange?.(value !== "content"); }}>{label}</button>)}
        </nav>}
        {!isMobileLayout && <div hidden={tab !== "relations"}>
          <TagRelationGraph
            tag={selectedCollectionTag}
            color={selectedTagColor}
            description={selectedTagDescription}
            groupLabel={selectedTagGroup}
            libraryCount={selectedTagLibraryCount}
            lastUpdatedLabel={selectedTagLastUpdated}
            taxonomy={selectedTagTaxonomy}
            relatedTags={selectedTagRelated}
            allTags={collectionTags}
            onSelectTag={onSelectCollectionTag}
          />
          <TagGovernanceInbox tagId={selectedCollectionTag.normalizedName} onOpenEvidence={onPreviewEvidence ?? onOpenResult} onTaxonomyChanged={onSelectedTagTaxonomyChanged} />
        </div>}
        {!isMobileLayout && <div hidden={tab !== "assignment"}>
        <TagAssignmentInbox key={selectedCollectionTag.normalizedName} tagId={selectedCollectionTag.normalizedName} userDescription={selectedTagDescription} onOpenEvidence={onPreviewEvidence ?? onOpenResult} onChanged={onSelectedTagTaxonomyChanged} onDescriptionSaved={onChangeSelectedTagDescription} />

        </div>}
        </>
      )}
      {!isMobileLayout && showTagOverview && tagOverviewMode === "cleanup" && <TagGovernanceInbox onOpenEvidence={onPreviewEvidence ?? onOpenResult} />}
      {!isMobileLayout && showTagOverview && tagOverviewMode === "cleanup" && <TagAssignmentInbox key="global-assignments" onOpenEvidence={onPreviewEvidence ?? onOpenResult} onChanged={onSelectedTagTaxonomyChanged} />}
      {collectionView === "journals" && !query.trim() && <header className="journal-workspace-heading">
        <div className="journal-workspace-copy">
          <span className="journal-workspace-eyebrow">{selectedJournalDate.length === 10 ? `${selectedJournalDate.slice(0, 4)}年 · ${new Intl.DateTimeFormat("zh-CN", { weekday: "long" }).format(new Date(`${selectedJournalDate}T12:00:00`))}` : "日常记录"}</span>
          <h1>{journalScopeTitle(selectedJournalDate)}</h1>
          <p role="status">{searching ? "正在读取日志…" : `${recentGroups.length} 天 · ${results.length} 篇日志`}</p>
        </div>
        <div className="journal-workspace-actions">
          {selectedJournalDate && onClearJournalDate && <button onClick={onClearJournalDate}>全部日志</button>}
          {results.length > 0 && (!isMobileLayout ? (
            <div className="search-density-segment" role="group" aria-label="列表密度">
              <button type="button" className={compact ? "active" : ""} aria-pressed={compact} onClick={() => { setCompact(true); try { userProfileStorage.setItem("hub.results.compact", "true"); } catch { /* Session preference remains usable. */ } }}>紧凑</button>
              <button type="button" className={!compact ? "active" : ""} aria-pressed={!compact} onClick={() => { setCompact(false); try { userProfileStorage.setItem("hub.results.compact", "false"); } catch { /* Session preference remains usable. */ } }}>详情</button>
            </div>
          ) : <button aria-label={`显示模式：${compact ? "紧凑" : "详情"}，切换为${compact ? "详情" : "紧凑"}`} aria-pressed={compact} onClick={() => { setCompact(!compact); try { userProfileStorage.setItem("hub.results.compact", String(!compact)); } catch { /* Session preference remains usable. */ } }}>{compact ? "紧凑" : "详情"}</button>)}
          {onCreateJournal && <button className="journal-create-action" onClick={onCreateJournal}><Plus size={15} />写这一天</button>}
        </div>
      </header>}
      {showContent && resultLabel && !hideResultLabel && !mobileSearchPage && !desktopFavoritesMode && !(collectionView === "journals" && !query.trim()) && <div className={`section-label ${collectionView === "journals" ? "journal-section-label" : ""}`}>
        <span className="section-label-text">{resultLabel}</span>
        {!hideDensityToggle && !showTagOverview && results.length > 0 && (!isMobileLayout ? (
          <div className="search-density-segment" role="group" aria-label="列表密度">
            <button type="button" className={compact ? "active" : ""} aria-pressed={compact} onClick={() => setCompact(true)}>紧凑</button>
            <button type="button" className={!compact ? "active" : ""} aria-pressed={!compact} onClick={() => setCompact(false)}>详情</button>
          </div>
        ) : <button className="result-density" aria-label={`显示模式：${compact ? "紧凑" : "详情"}，切换为${compact ? "详情" : "紧凑"}`} aria-pressed={compact} onClick={() => setCompact(!compact)}>{compact ? "紧凑" : "详情"}</button>)}
        {collectionView === "journals" && results.length === 0 && onCreateJournal && (
          <button className="create-journal-trigger" onClick={onCreateJournal} title="新建这一天的日志" aria-label="新建这一天的日志"><Plus size={15} /></button>
        )}
      </div>}
      {error && <div className="message error-message">{error}</div>}
      {mobileSearchPage && showContent && !error && !searching && (
        <h2 className="bw-search-section-title">{searchLanding ? "最近更新与命中" : "检索结果"} ({results.length})</h2>
      )}
      {emptyResults && mobileSearchPage && (
        <section className="bw-search-empty">
          <strong>当前范围内未找到匹配内容</strong>
          <p>可尝试放宽资料库范围或切换内容类型。</p>
          {mobileEmptyAction && <button type="button" onClick={mobileEmptyAction.onClick}>{mobileEmptyAction.label}</button>}
        </section>
      )}
      {emptyResults && !mobileSearchPage && (
        <div className="empty-state">
          {collectionView === "journals"
            ? <CalendarDays size={30} />
            : collectionView === "favorites"
              ? <span className="empty-state-icon" aria-hidden="true"><StarOff size={20} /></span>
              : <Search size={30} />}
          <strong>{emptyTitle}</strong>
          <span>{emptyHint}</span>
          {(Boolean(activeFilterCount) && onResetFilters || onClearScope || hasFavoriteFilters) && (
            <div className="empty-state-actions">
              {desktopFavoritesMode && localFavQuery.trim() && onSearchGlobally && (
                <button type="button" className="empty-state-action primary" onClick={() => onSearchGlobally(localFavQuery.trim())}>
                  在全部资料库中搜索 “{localFavQuery.trim()}”
                </button>
              )}
              {hasFavoriteFilters && (
                <button type="button" className="empty-state-action" onClick={() => { setLocalFavQuery(""); setFavNavLib("all"); selectFavoriteKind("all"); }}>
                  重置筛选
                </button>
              )}
              {Boolean(activeFilterCount) && onResetFilters && (
                <button type="button" className="empty-state-action" onClick={onResetFilters}>重置筛选条件</button>
              )}
              {onClearScope && (
                <button type="button" className="empty-state-action primary" onClick={onClearScope}>扩大到全部资料库</button>
              )}
            </div>
          )}
        </div>
      )}
      {showTagOverview ? (
        <section className="tag-overview" aria-label="全部标签" aria-busy={tagsLoading}>
          <div className="tag-overview-heading">
            <div className="tag-overview-title">
              {!isMobileLayout && onChangeTagOverviewMode ? (
                <div className="tag-overview-mode-segment" role="group" aria-label="标签概览模式">
                  <button
                    type="button"
                    aria-pressed={tagOverviewMode === "all"}
                    onClick={() => onChangeTagOverviewMode("all")}
                  >
                    <span>全部标签</span>
                    <small>{tagOverviewAllCount ?? collectionTags?.length ?? 0}</small>
                  </button>
                  <button
                    type="button"
                    aria-pressed={tagOverviewMode === "cleanup"}
                    onClick={() => onChangeTagOverviewMode("cleanup")}
                  >
                    <span>待整理标签</span>
                    {typeof tagOverviewCleanupCount === "number" && <small>{tagOverviewCleanupCount}</small>}
                  </button>
                </div>
              ) : (
                <>
                  <strong>{tagOverviewMode === "cleanup" ? "待整理标签" : "全部标签"}</strong>
                  <small>{collectionTags?.length ?? 0} 个</small>
                </>
              )}
              {tagOverviewMode === "cleanup" && <span><TriangleAlert size={13} />仅供整理参考，不修改原始资料</span>}
            </div>
            <div className="tag-overview-tools">
              {!isMobileLayout && (
                <label className="tag-overview-search">
                  <Search size={13} aria-hidden="true" />
                  <input
                    type="text"
                    value={localTagQuery}
                    aria-label="筛选标签名称"
                    placeholder="筛选标签…"
                    onChange={(event) => setLocalTagQuery(event.target.value)}
                  />
                  {localTagQuery && (
                    <button
                      type="button"
                      className="favorites-local-clear"
                      aria-label="清空标签筛选"
                      title="清空筛选"
                      onClick={() => setLocalTagQuery("")}
                    >
                      <X size={12} />
                    </button>
                  )}
                </label>
              )}
              {onChangeTagLibraries && tagLibraries.length > 0 && <TagLibraryFilter libraries={tagLibraries} selectedIds={selectedTagLibraryIds} onChange={onChangeTagLibraries} />}
              <select value={tagSort} onChange={(event) => setTagSort(event.target.value as "name" | "count")} aria-label="标签排序">
                <option value="name">按名称 A-Z</option>
                <option value="count">按使用频率</option>
              </select>
              <div className="tag-layout-switch" role="group" aria-label="标签布局">
                <button className={tagLayout === "grid" ? "active" : ""} onClick={() => setTagLayout("grid")} title="网格视图" aria-label="网格视图"><Grid2X2 size={15} /></button>
                <button className={tagLayout === "list" ? "active" : ""} onClick={() => setTagLayout("list")} title="列表视图" aria-label="列表视图"><List size={16} /></button>
              </div>
            </div>
          </div>
          {sortedCollectionTags.length ? (
            <div className={`tag-overview-grid ${tagLayout}`}>
              {sortedCollectionTags.map((tag) => (
                  <button
                    key={tag.normalizedName}
                    draggable onDragStart={event=>{event.dataTransfer.setData("application/x-hub-tag",JSON.stringify({tagId:tag.normalizedName,label:tag.name}));event.dataTransfer.effectAllowed="copy";}}
                    onClick={() => onSelectCollectionTag?.(tag)}
                    style={{ "--tag-color": collectionTagColors[tag.normalizedName] ?? "#4C8FD4" } as CSSProperties}
                  >
                    <i className="tag-overview-dot" aria-hidden="true" />
                    <span>{tag.name}</span>
                    {tagOverviewMode === "cleanup" && <em>{tagCleanupReason(tag)}</em>}
                    <small>{tag.count}</small>
                  </button>
                ))}
            </div>
          ) : (
            <div className="empty-state"><Tags size={30} /><strong>{localTagQuery.trim() || collectionQuery.trim() ? "没有匹配的标签" : "当前资料库暂无标签"}</strong></div>
          )}
        </section>
      ) : !showContent || (mobileSearchPage && emptyResults) ? null : !query.trim() ? (
        <RecentResultList
          deferOffscreen={searchLanding && compact && !isMobileLayout}
          compact={compact}
          favoritesSort={desktopFavoritesMode ? favSortMode : undefined}
          recentGroups={displayedRecentGroups}
          selectedIndex={displayedSelectedIndex}
          isMobileLayout={isMobileLayout}
          semanticRecentDates={semanticRecentDates}
          onHoverResult={searchLanding || collectionList ? () => undefined : onHoverResult}
          onSelectResult={onSelectResult}
          onOpenResult={onOpenResult}
          onContextResult={openContextMenu}
          onPrepareResultLink={onPrepareResultLink}
          onDragResult={onDragResult}
          renderLibraryIcon={renderLibraryIcon}
          favoriteIds={favoriteIds}
          snippetFavoriteIds={snippetFavoriteIds}
          onToggleFavorite={onToggleFavorite ? handleToggleFavorite : undefined}
          onLocateInLibrary={onLocateInLibrary}
          onAskAssistant={!isMobileLayout && assistantPanel ? handleAskAssistant : undefined}
        />
      ) : (
        <QuickSearchResultList
          compact={compact}
          query={query}
          results={results}
          selectedIndex={displayedSelectedIndex}
          isMobileLayout={isMobileLayout}
          onHoverResult={onHoverResult}
          onSelectResult={onSelectResult}
          onOpenResult={onOpenResult}
          onContextResult={openContextMenu}
          onPrepareResultLink={onPrepareResultLink}
          onDragResult={onDragResult}
          renderLibraryIcon={renderLibraryIcon}
          favoriteIds={favoriteIds}
          snippetFavoriteIds={snippetFavoriteIds}
          onToggleSnippetFavorite={onToggleSnippetFavorite}
          onToggleFavorite={onToggleFavorite}
        />
      )}
      {contextMenu && <ResultContextMenu
        state={contextMenu}
        snippetSaved={snippetFavoriteIds?.has(snippetFavoriteKey(contextMenu.result))}
        onToggleSnippetFavorite={onToggleSnippetFavorite}
        canReveal={canRevealResult(contextMenu.result)}
        onClose={closeContextMenu}
        onOpen={onOpenResult}
        onCopyLink={onCopyResultLink}
        onCopyMarkdown={onCopyResultMarkdown}
        onCopyTitle={onCopyResultTitle}
        onCopySummary={onCopyResultSummary}
        onReveal={onRevealResult}
        onLocateInLibrary={onLocateInLibrary}
      />}
    </div>
  );

  if (!desktopFavoritesMode) return paneNode;

  return (
    <div className={`favorites-workspace-shell${favNavOpen ? " nav-open" : ""}`}>
      {favNavOpen && (
        <FavoritesSidebar
          favoriteFilter={desktopFavoriteFilter}
          onFavoriteFilterChange={selectFavoriteKind}
          allCount={favoritesInScope.length}
          pageCount={favPageCount}
          snippetCount={favSnippetCount}
          taskCount={favTaskCount}
          totalFavoriteCount={favoritesPool.length}
          libraries={tagLibraries}
          selectedGlobalLibraryIds={selectedTagLibraryIds}
          selectedNavLibraryId={favNavLib}
          onSelectNavLibraryId={setFavNavLib}
          libraryCounts={favLibraryCounts}
        />
      )}
      <div className="favorites-content">
        {favoritesToolbar}
        <div className={`favorites-split-stage${hasVisibleFavorites && favoritesPreview ? " has-preview" : ""}${!hasVisibleFavorites ? " is-empty" : ""}`}>
          {paneNode}
          {hasVisibleFavorites && favoritesPreview}
        </div>
      </div>
    </div>
  );
}
