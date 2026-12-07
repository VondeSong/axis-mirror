import { JournalVoiceHost } from "./JournalVoice";
import { MobileJournal } from "./MobileJournal";
import { MobileSearchOverview } from "./MobileSearchOverview";
import { MobileConnectionSheet, useMobileConnectionStatus } from "./MobileConnectionSheet";
import { MobileDocumentDock } from "./MobileDocumentDock";
import { MobileHeader, MobileHeaderControls, type MobileLinkStatus } from "./MobileHeader";
import { filterMobileFavorites, matchesMobileCollection } from "./MobileCollectionSearch";
import { consumeJournalMobileAction, verifyModuleSearchDocument } from "./AppNativeIntents";
import { OPEN_JOURNAL_RECORD, OPEN_QUICK_JOURNAL, type JournalRecordTarget } from "./QuickJournalEvents";
import type { QuickJournalSaved } from "./QuickJournal";
import { AgentPanelProvider, galleryReturnEvent, type GalleryReturnTarget } from "./StandaloneAgentLauncher";
import { useMobileOverlayHistory } from "./useMobileOverlayHistory";
import { useAgentConditionNotices } from "./useAgentConditionNotices";
import { useMarkdownLinkOpening } from "./useMarkdownLinkOpening";
import { normalizeResults } from "./SearchResultNormalization";
import { useLibraryRegistry } from "./useLibraryRegistry";
import { useLibraryConnections } from "./useLibraryConnections";
import { useManagedLibraryOperations } from "./useManagedLibraryOperations";
import { useSearchResultData } from "./useSearchResultData";
import { useWorkspaceIndexing } from "./useWorkspaceIndexing";
import { useJournalCreation } from "./useJournalCreation";
import { useResultActions } from "./useResultActions";
import { useNavigationBadges } from "./useNavigationBadges";
import { useWindowLifecycleControls } from "./useWindowLifecycleControls";
import { useStorageMaintenance } from "./useStorageMaintenance";
import { useSavedResults } from "./useSavedResults";
import { useSearchWorkspaceState, updatedAfter } from "./useSearchWorkspaceState";
import { useJournalPage } from "./useJournalPage";
import { useSearchFacets, useSidebarTags } from "./useSidebarTags";
import { canOpenResultSource } from "./ResultOpening";
import IsolatedRuntimeProbe from "./IsolatedRuntimeProbe";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import "./App.css";
import { shortcutFromKeyboardEvent } from "./KeyboardShortcut";
import { canHandleSearchWorkspaceKeyboard, isInsideKeyboardDialog } from "./AppKeyboardScope";
import "./WorkspaceRefresh.css";
import "./InterfaceSelection.css";
import "./LiquidWorkspace.css";
import "./BaseWhiteTheme.css";
import "./DisplayPreferences.css";
import "./JournalWorkspace.css";
import "./MobileExperience.css";
import "./MobileDesign.css";
import "./MobileGlass.css";
import "./MobileNavigationDesign.css";
import "./MobilePrototype.css";
import "./MobileV13.css";
import "./MobileBaseWhite.css";
import "./MobileNavigationDock.css";
import "./FavoritesWorkspace.css";
import "./DesktopPaneScrollbars.css";
import "./DesktopContextNavSpacing.css";
import { GlobalExclusionReviewProvider } from "./GlobalExclusionReviewReminder";
import { CollectionViewsProvider } from "./CollectionViews";
import { JournalRecordsProvider } from "./JournalRecords";
import { JournalViewsContext, useJournalViewStore } from "./JournalViews";
import { UnifiedTaskProvider, useUnifiedTasks } from "./UnifiedTaskData";
import { readAdjacentJournalPreview } from "./JournalPreviewNavigation";
import { appShellStyle } from "./AppSettings";
import { DesktopAppLayout, MobileAppLayout, type AppLayoutProps } from "./AppLayout";
import { CommandPalette } from "./CommandPalette";
import { displayedResultIndex, selectedInsightMaterial } from "./InvestigationSource";
import type { AgentMaterial } from "./AgentMaterials";
import type { CommandPaletteItem, CommandPaletteMode, ShortcutHelpGroup } from "./CommandPaletteTypes";
import { CreateJournalDialog } from "./CreateJournalDialog";
import { STANDARD_SIDEBAR_NAV_VIEWS, type DesktopSidebarView, type SidebarTagSummary } from "./DesktopSidebar";
import { formatFileSize } from "./FileFormatting";
import { useMobileSearch } from "./useMobileSearch";
import type { ObsidianWatchStatus } from "./IndexStatusTypes";
import { LibraryIcon } from "./LibraryIcon";
import { LibraryIconCrop } from "./LibraryIconCrop";
import { MobileBrowse, MobileConnections, MobileNavigation, type MobileBrowseView, type MobileDestination } from "./MobileNavigation";
import { providerName, providerUnavailableLabel } from "./ProviderLabels";
import { EMPTY_PREVIEW_NAVIGATION, movePreviewNavigation, pushPreviewNavigation } from "./PreviewNavigation";
import { pageFavoriteKey } from "./PageFavorites";
import { runtimeCapabilities } from "./RuntimePlatform";
import { queryTerms, resultDisplayTitle, resultSectionTitle } from "./SearchResultPresentation";
import { groupQuickSearchResults, resultMatchTerms, searchResultSummary } from "./QuickSearchGrouping";
import { userProfileStorage } from "./UserProfileStorage";
import { deriveSearchWorkspaceResults, findMatchingResultIndex, journalDateKey } from "./SearchWorkspacePresentation";
import { buildSearchSuggestions, searchSyntaxHints, type SearchSuggestion } from "./SearchSuggestions";
import { type SmartCollection } from "./SmartCollections";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import { resolveTagColor } from "./TagProperties";
import type { SettingsContentProps } from "./SettingsContent";
import type { SettingsCategory } from "./SettingsDialog";
import { createSettingsNavigation } from "./SettingsNavigation";
import type { WorkspaceProps } from "./Workspace";
import { useIndexStatus } from "./useIndexStatus";
import { useAppSettings } from "./useAppSettings";
import { TaskStatusStyleProvider } from "./TaskCompletionIcon";
import { useOperationStatus } from "./useOperationStatus";
import { requestOpenReadingOperations } from "./ReadingCopyIssues";
import { useLibraryManagement } from "./LibraryManagement";
import { useExternalLinkOpener } from "./useExternalLinkOpener";
import { usePreviewController } from "./usePreviewController";
import { useResultOpener } from "./useResultOpener";
import { browseSubpage, LibraryBrowse, useLibraryBrowseNavigation } from "./LibraryBrowse";
import { loadLibraryBrowseState } from "./LibraryBrowseState";
import { PreviewPane } from "./PreviewPane";
import { PreviewDerivativesFooter, type DerivativeDocumentTarget } from "./PreviewDerivativesFooter";
import { markReadingEntry } from "./ReadingPerformance";
import { journalDataVersion, useJournalData } from "./useJournalData";
const LazyPreviewRenderer = lazy(() => import("./AxisMarkdownReading").then((module) => ({ default: module.HubPreviewDocument })));
const LazyMobileQuickCapture = lazy(() => import("./MobileQuickCapture").then(m => ({ default: m.MobileQuickCapture })));
const LazySettingsOverlay = lazy(() => import("./AppSettingsOverlay").then((module) => ({ default: module.AppSettingsOverlay })));
const LazyMobileInsights = lazy(() => import("./MobileInsightTasks").then(m=>({default:m.MobileInsightList})));
const LazyInsightsWorkspace = lazy(() => import("./InsightsWorkspace").then((module) => ({ default: module.InsightsWorkspace })));
const LazyTaskWorkspace = lazy(() => import("./ActionWorkspace").then((module) => ({ default: module.TaskWorkspace })));
const LazyCollectionsWorkspace = lazy(() => import("./CollectionsWorkspace").then((module) => ({ default: module.CollectionsWorkspace })));
const LazyCloudAgents = lazy(() => import("./MobilePersonalAgents"));
const LazyFlashcardsWorkspace = lazy(async () => {
  try {
    return { default: (await import("./FlashcardsWorkspace")).FlashcardsWorkspace };
  } catch (error) {
    console.error("闪卡模块加载失败", error);
    return { default: () => <div role="alert" className="workspace-lazy-loading">
      闪卡未能加载。<button type="button" onClick={() => window.location.reload()}>重新加载</button>
    </div> };
  }
});

function indexJobTypeLabel(jobType: string): string {
  const labels: Record<string, string> = {
    download_source: "下载远程内容",
    import_local_source: "导入本地内容",
    extract_source: "提取正文",
    ocr_page: "图片 / PDF OCR",
    upsert_lexical: "写入全文索引",
    delete_lexical: "清理全文索引",
    discover_sources: "发现图片和附件",
  };
  return labels[jobType] ?? jobType.replace(/_/g, " ");
}

function syncPhaseLabel(phase?: string): string {
  if (!phase) return "空闲";
  if (phase === "listing") return "枚举远端文档";
  if (phase === "fetching") return "读取变更内容";
  if (phase === "committing") return "提交本地快照";
  if (phase === "failed") return "上次同步失败";
  if (phase === "completed:full") return "完整核对完成";
  if (phase === "completed:incremental") return "轻量同步完成";
  return phase;
}

function obsidianWatchLabel(status?: ObsidianWatchStatus): string {
  if (!status) return "正在读取监听状态";
  if (!status.watching) return status.lastError ? "监听中断" : "未建立监听";
  if (status.pendingPaths) return `监听中 · 待处理 ${status.pendingPaths} 个文件`;
  if (status.lastSuccessAt) {
    const time = new Date(status.lastSuccessAt * 1000).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    return `监听中 · 最近增量 ${time}`;
  }
  if (status.lastEventAt) return "监听中 · 已收到文件变化";
  return "监听中 · 等待文件变化";
}

function AppContent() {
  const flashcardLibrary = useRef<import("./FlashcardsWorkspace").FlashcardLibrarySnapshot | null>(null);
  useAgentConditionNotices();
  const journalViewStore = useJournalViewStore();
  const [error, setError] = useState("");
  const { appSettings, loadAppSettings, saveSettings, updatingShortcut, shortcutMessage, changeToggleShortcut, changeAutoSync, changeRecentGroupingSetting, changeCraftOpenMode } = useAppSettings(setError);
  const { operationStatus, showOperationStatus } = useOperationStatus();
  const { searchHistory, favoriteResults, viewHistory, favoriteFilter, setFavoriteFilter, filteredFavorites, snippetFavoriteIds, favoriteIds, rememberQuery, clearSearchHistory, removeSearchHistoryItem, toggleFavorite, rememberViewedResult } = useSavedResults({ searchHistoryEnabled: appSettings.searchHistoryEnabled });
  const { spaces, ready, reloadSpaces, reconcileCounts, registryError } = useLibraryRegistry();
  const { prepareResultLink, copyResultValue, revealResult, dragResult } = useResultActions({ showOperationStatus });

  const [spaceMenuOpen, setSpaceMenuOpen] = useState(false);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const [searchScopeMenuOpen, setSearchScopeMenuOpen] = useState(false);
  const [showConnection, setShowConnection] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteMode, setCommandPaletteMode] = useState<CommandPaletteMode>("commands");
  const [settingsNavigation] = useState(createSettingsNavigation);
  const { query, setQuery, selectedLibraryIds, selectedLibraryIdSet, activeSpaces, currentSpaceIds, currentStatusSpaceArg, folders, folderId, setFolderId, dateFilter, setDateFilter, sourceFilters, setSourceFilters, searchScope, setSearchScope, desktopSidebarEnabled, changeDesktopSidebarSetting, smartCollections, currentSpaceName, selectedFolder, activeSmartCollectionId, filterSummary, activeFilterCount, effectiveSpaceIds, effectiveFolderId, toggleLibrarySelection, selectLibraries, removeLibrarySelection, selectOnlyLibrary, selectAllLibraries, toggleAllLibraries, addSmartCollection, applySmartCollectionFilters, renameSmartCollection, deleteSmartCollection } = useSearchWorkspaceState({ spaces, ready, registryAvailable: !registryError, showOperationStatus });

  const [searchFocused, setSearchFocused] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const [previewNavigation, setPreviewNavigation] = useState(EMPTY_PREVIEW_NAVIGATION);
  const [previewPinned, setPreviewPinned] = useState(false);
  const [previewHistoryActive, setPreviewHistoryActive] = useState(false);
  const [previewFocusMode, setPreviewFocusMode] = useState(false);
  const isMobileLayout = runtimeCapabilities.mobile;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [resultsCompactPref, setResultsCompactPref] = useState<"auto" | "compact" | "detail">(() => {
    try {
      const saved = userProfileStorage.getItem("hub.results.compact");
      return saved === "true" ? "compact" : saved === "false" ? "detail" : "auto";
    } catch {
      return "auto";
    }
  });
  const effectiveResultsCompact = resultsCompactPref === "auto"
    ? !(query.trim() || activeFilterCount > 0)
    : resultsCompactPref === "compact";
  const updateResultsCompact = useCallback((nextCompact: boolean) => {
    setResultsCompactPref(nextCompact ? "compact" : "detail");
    try {
      userProfileStorage.setItem("hub.results.compact", String(nextCompact));
    } catch {
      // Session preference remains usable.
    }
  }, []);
  const [mobileJournalFilter, setMobileJournalFilter] = useState(false);
  const resetAllSearchFilters = useCallback(() => {
    setMobileJournalFilter(false);
    setFolderId("");
    setDateFilter("any");
    setSearchScope("all");
    setSourceFilters({ craft: true, task: true, pdf: true, media: true, attachment: true, reading: true, flashcard: true });
  }, [setDateFilter, setFolderId, setSearchScope, setSourceFilters]);
  const clearActiveSmartCollection = useCallback(() => {
    setQuery("");
    resetAllSearchFilters();
    selectAllLibraries();
  }, [resetAllSearchFilters, selectAllLibraries, setQuery]);
  const searchGloballyFromCollection = useCallback((nextQuery: string) => {
    setDesktopSidebarView("home");
    setQuery(nextQuery);
    setSelectedIndex(0);
  }, [setQuery]);
  const [desktopSidebarView, setDesktopSidebarView] = useState<DesktopSidebarView>("home");
  const mobileSearchRoute = isMobileLayout && desktopSidebarView === "home";
  const { position: libraryPosition, setPosition: setLibraryPosition, preview: libraryPreview, setPreview: setLibraryPreview } = useLibraryBrowseNavigation();
  const [mobileBrowseOpen, setMobileBrowseOpen] = useState(false);
  const [browseExpansion, setMobileBrowseExpanded] = useState<ReadonlySet<string> | null>(null);
  const firstBrowseLibrary = spaces[0]?.id;
  const mobileBrowseExpanded = useMemo(() => browseExpansion ?? new Set(firstBrowseLibrary ? [firstBrowseLibrary] : []), [browseExpansion, firstBrowseLibrary]);
  const [mobileAgentsOpen, setMobileAgentsOpen] = useState(false);
  const [agentDockMounted, setAgentDockMounted] = useState(false);
  const composeOnAgentEntry = useRef(false);
  const mountAgentDock = useCallback((screen: HTMLElement | null) => {
    setAgentDockMounted(Boolean(screen));
    if (screen) composeOnAgentEntry.current = false;
  }, []);
  const [showConnectionSheet,setShowConnectionSheet]=useState(false);
  const [linkStatus,setLinkStatus]=useState<MobileLinkStatus>({oss:false,modelApi:false});
  useMobileConnectionStatus(isMobileLayout, setLinkStatus);
  const [mobileConnectionsOpen, setMobileConnectionsOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [journalTarget,setJournalTarget]=useState("");
  useEffect(() => {
    if (!runtimeCapabilities.mobile) return;
    const open = () => setQuickCaptureOpen(true);
    window.addEventListener(OPEN_QUICK_JOURNAL, open);
    return () => window.removeEventListener(OPEN_QUICK_JOURNAL, open);
  }, []);
  const [flashcardsStandaloneOpen, setFlashcardsStandaloneOpen] = useState(false);
  const [tagOverviewMode, setTagOverviewMode] = useState<"all" | "cleanup">("all");
  const [selectedJournalDate, setSelectedJournalDate] = useState("");
  const [indexDetailsOpen, setIndexDetailsOpen] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const restoreMobileSearchFocus = useRef(false);
  const { resultsPanePercent, setResultsPanePercent, savePreviewSplit, resetPreviewSplit, startWindowDrag, hideWindow } = useWindowLifecycleControls({ appSettings, loadAppSettings, searchInput });
  const [favoritesPanePercent, setFavoritesPanePercent] = useState(46);

  const mobileSearch = useMobileSearch({ enabled: isMobileLayout, query, setQuery, input: searchInput });
  const workspaceRef = useRef<HTMLElement>(null);
  const openExternalLink = useExternalLinkOpener({ showStatus: showOperationStatus });

  useEffect(() => {
    const openCodexSettings = () => {
      if (runtimeCapabilities.mobile) return;
      settingsNavigation.select("codex");
      setShowConnection(true);
    };
    window.addEventListener("hub:open-codex-settings", openCodexSettings);
    return () => window.removeEventListener("hub:open-codex-settings", openCodexSettings);
  }, [settingsNavigation]);

  const [taskSourceDocFilter, setTaskSourceDocFilter] = useState<DerivativeDocumentTarget | null>(null);
  const [flashcardSourceDocFilter, setFlashcardSourceDocFilter] = useState<DerivativeDocumentTarget | null>(null);
  const [favoriteSourceDocFilter, setFavoriteSourceDocFilter] = useState<DerivativeDocumentTarget | null>(null);
  const [pendingTaskTarget, setPendingTaskTarget] = useState<{ taskId: string; libraryId: string; insightId?: string } | null>(null);
  const [pendingInsightId, setPendingInsightId] = useState<string>("");
  const [insightLaunch, setInsightLaunch] = useState<{ materials: AgentMaterial[]; launchKey: string }>();
  const [galleryReturn,setGalleryReturn]=useState<GalleryReturnTarget>();
  const finishGalleryReturn=useCallback(()=>setGalleryReturn(undefined),[]);
  const moduleQueries = useRef<Partial<Record<DesktopSidebarView, string>>>({});
  const selectDesktopSidebarView = useCallback((view: DesktopSidebarView) => {
    if (view !== "tasks") setTaskSourceDocFilter(null);
    if (view !== "flashcards") setFlashcardSourceDocFilter(null);
    if (view !== "favorites") setFavoriteSourceDocFilter(null);
    if (view === desktopSidebarView) return;
    if (view === "collections") markReadingEntry();
    moduleQueries.current[desktopSidebarView] = query;
    setPreviewHistoryActive(false);
    setQuery(moduleQueries.current[view] ?? "");
    setDesktopSidebarView(view);
    setSelectedIndex(0);
    setSpaceMenuOpen(false);
  }, [desktopSidebarView, query]);
  useEffect(()=>{
    const returnToGallery=(event:Event)=>{
      setFlashcardsStandaloneOpen(false);
      setInsightLaunch(undefined);
      setPendingInsightId("");
      setGalleryReturn((event as CustomEvent<GalleryReturnTarget>).detail);
      selectDesktopSidebarView("insights");
    };
    window.addEventListener(galleryReturnEvent,returnToGallery);
    return ()=>window.removeEventListener(galleryReturnEvent,returnToGallery);
  },[selectDesktopSidebarView]);
  const openDocumentTasks = useCallback((target: DerivativeDocumentTarget) => {
    setPreviewFocusMode(false);
    setTaskSourceDocFilter(target);
    selectDesktopSidebarView("tasks");
  }, [selectDesktopSidebarView]);
  const openDocumentFlashcards = useCallback((target: DerivativeDocumentTarget) => {
    setPreviewFocusMode(false);
    setFlashcardSourceDocFilter(target);
    selectDesktopSidebarView("flashcards");
  }, [selectDesktopSidebarView]);

  useEffect(() => {
    if (runtimeCapabilities.mobile) return;
    const onOpenJournalRecord = (event: Event) => {
      const detail = (event as CustomEvent<JournalRecordTarget>).detail;
      if (!detail?.id) return;
      setShowConnection(false);
      setPreviewFocusMode(false);
      setFlashcardsStandaloneOpen(false);
      setQuery("");
      selectDesktopSidebarView("journals");
      const validDate = detail.date && /^\d{4}-\d{2}-\d{2}$/.test(detail.date) ? detail.date : "";
      journalViewStore.update({
        layout: "stream",
        period: validDate ? "day" : "all",
        ...(validDate ? { day: validDate, month: validDate.slice(0, 7) } : {}),
        query: "",
        recordFilter: "all",
        libraries: null,
      });
      if (validDate) setSelectedJournalDate(validDate);
      setJournalTarget(detail.id);
    };
    window.addEventListener(OPEN_JOURNAL_RECORD, onOpenJournalRecord);
    return () => window.removeEventListener(OPEN_JOURNAL_RECORD, onOpenJournalRecord);
  }, [journalViewStore, selectDesktopSidebarView, setQuery]);
  const openDocumentSnippets = useCallback((target: DerivativeDocumentTarget) => {
    setPreviewFocusMode(false);
    setFavoriteSourceDocFilter(target);
    setFavoriteFilter("snippet");
    selectDesktopSidebarView("favorites");
  }, [selectDesktopSidebarView, setFavoriteFilter]);

  const openHubSearch = useCallback(() => {
    setCommandPaletteOpen(false);
    setSpaceMenuOpen(false);
    setSearchScopeMenuOpen(false);
    setFolderMenuOpen(false);
    setDateMenuOpen(false);
    setFlashcardsStandaloneOpen(false);
    selectDesktopSidebarView("home");
    setSelectedSidebarTag("");
    setSelectedJournalDate("");
    setSelectedIndex(0);
    if (spaces.length > 0) setShowConnection(false);
    window.setTimeout(() => {
      searchInput.current?.focus();
      searchInput.current?.select();
    }, 50);
  }, [spaces.length, selectDesktopSidebarView]);

  const resizePreviewPanes = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const workspace = workspaceRef.current;
    if (!workspace) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    handle.setPointerCapture?.(pointerId);
    const favoritesSplit = handle.closest(".favorites-split-stage");
    const bounds = (favoritesSplit ?? workspace).getBoundingClientRect();
    const setSplit = favoritesSplit ? setFavoritesPanePercent : setResultsPanePercent;
    if (bounds.width <= 0) return;
    const minimum = Math.min(42, Math.max(25, (320 / bounds.width) * 100));
    const clamp = (clientX: number) =>
      Math.min(100 - minimum, Math.max(minimum, ((clientX - bounds.left) / bounds.width) * 100));
    let dragged = false;
    let latest = favoritesSplit ? favoritesPanePercent : resultsPanePercent;
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (!dragged) {
        if (Math.abs(moveEvent.clientX - startX) < 3) return;
        dragged = true;
        document.body.classList.add("resizing-panes");
      }
      latest = clamp(moveEvent.clientX);
      setSplit(latest);
    };
    const cleanup = () => {
      document.body.classList.remove("resizing-panes");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    };
    const finish = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      if (dragged) {
        latest = clamp(upEvent.clientX);
        setSplit(latest);
        if (!favoritesSplit) savePreviewSplit(latest);
      }
      cleanup();
    };
    const cancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      if (dragged && !favoritesSplit) savePreviewSplit(latest);
      cleanup();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
  }, [favoritesPanePercent, resultsPanePercent, savePreviewSplit, setResultsPanePercent]);
  const { indexStatus, refreshStatus } = useIndexStatus(ready, currentStatusSpaceArg);
  const { storageInfo, storageMode, setStorageMode, storageCustomPath, setStorageCustomPath, changingStorage, chooseStorageFolder, applyStorageLocation, revealStorageLocation, cleaning, cleanupLocalData, retryingOcr, retryFailedOcr, retryingFailedJobs, retryFailedJobs, dismissingFailedJobs, dismissFailedJobs, restartingWatcher, restartWatcher, exportingLibraryId, exportProgress, lastExportPath, lastExportSummary, exportError, exportCraftVault, chooseExportDirectory, openExportInObsidian, openExportPath, maintenanceMessage, setMaintenanceMessage } = useStorageMaintenance({ statusSpaceId: currentStatusSpaceArg, refreshStatus, settingsOpen: showConnection });
  useEffect(() => { if (maintenanceMessage) showOperationStatus(maintenanceMessage, "success", 6000); }, [maintenanceMessage, showOperationStatus]);

  const { sidebarTags, selectedSidebarTag, setSelectedSidebarTag, selectWorkspaceTopic, tagResults, tagResultsFor, tagsLoading, favoriteSidebarTags, recentSidebarTags, sidebarTagGroups, tagProperties, selectedTagTaxonomy, tagTaxonomyRevision, tagResultContext, cleanupSidebarTags, selectedSidebarTagSummary, selectedSidebarTagGroup, selectedSidebarTagLibraryCount, selectedSidebarTagLastUpdated, selectedSidebarTagRelated, toggleFavoriteSidebarTag, rememberSidebarTag, createSidebarTagGroup, deleteSidebarTagGroup, assignSidebarTagToGroup, updateSidebarTagProperty, createSidebarTopic, refreshSidebarTags } = useSidebarTags({ ready, libraryCount: spaces.length, currentSpaceIds, effectiveSpaceIds, effectiveFolderId, dateFilter, sourceFilters, activeView: desktopSidebarView, normalizeResults, setError });
  const libraryManagement = useLibraryManagement(ready, async () => { await reloadSpaces(); refreshSidebarTags(); });
  const { syncing, refreshIndex } = useWorkspaceIndexing({ ready, spaces, activeSpaces, selectedLibraryIds, documentCount: indexStatus?.documentCount, libraryManagement, reloadSpaces, refreshStatus, setError, showOperationStatus });
const searchUpdatedAfter = useMemo(() => updatedAfter(dateFilter), [dateFilter]);
const showingLocalSearch = useRef(false);
showingLocalSearch.current = !desktopSidebarEnabled || isMobileLayout || !!query.trim() || desktopSidebarView === "home";
const { results, searching, resultsCurrent, selectedIndex, setSelectedIndex, triggerExpandedSearch, expandedState } = useSearchResultData({
    selectionActive: showingLocalSearch.current,
    refreshRevision: tagTaxonomyRevision,
    queryExpansionEnabled: appSettings.searchQueryExpansionEnabled,
    ready,
    hasSpaces: spaces.length > 0,
    syncing,
    isComposing,
    query,
    spaceIds: effectiveSpaceIds,
    folderId: effectiveFolderId,
    updatedAfter: searchUpdatedAfter,
    sourceFilters,
    searchScope,
    recentPageLimit: appSettings.recentPageLimit,
    recentTaskLimit: appSettings.recentTaskLimit,
    normalizeResults,

    setError,
  });
  const { dynamicFacets, displayedSidebarTags } = useSearchFacets({
    ready, libraryCount: spaces.length, dateFilter, documentCount: indexStatus?.documentCount,
    query, searchScope, dynamicFacetCountsEnabled: appSettings.dynamicFacetCountsEnabled,
    tagTaxonomyRevision, sidebarTags, defer: isComposing || searching,
  });
  const { createJournalDate, setCreateJournalDate, creatingJournal, createSelectedJournals } = useJournalCreation({ reloadSpaces, refreshStatus, setError });
  const { mcpUrl,setMcpUrl,craftApiUrl,setCraftApiUrl,craftApiKey,setCraftApiKey,obsidianPath,setObsidianPath,connectingAction,connectionError,setConnectionError,connectionErrorProvider,setConnectionErrorProvider,feishuAppId,setFeishuAppId,feishuAppSecret,setFeishuAppSecret,feishuAuthorization,setFeishuAuthorization,selectedFeishuSpaceIds,setSelectedFeishuSpaceIds,feishuBitableUrl,setFeishuBitableUrl,feishuBitableSourceId,setFeishuBitableSourceId,connect,saveCraftApiConnection,connectDida365,connectFeishu,addSelectedFeishuSpaces,addFeishuBitable,addObsidian } = useLibraryConnections({ ready, spaces, registryError, reloadSpaces, refreshStatus, libraryManagement, selectOnlyLibrary, selectLibraries, searchInput, showOperationStatus });
  const { editingExclusions,setEditingExclusions,exclusionDraft,setExclusionDraft,savingExclusions,renamingLibraryId,setRenamingLibraryId,libraryNameDraft,setLibraryNameDraft,iconCrop,setIconCrop,relocatingLibraryId,relocateObsidian,removeSpace,editExclusions,saveExclusions,updateLibraryIcon,resetLibraryIcon,beginRenameLibrary,saveLibraryName,commitLibraryIcon } = useManagedLibraryOperations({ libraryManagement, reloadSpaces, refreshStatus, removeLibrarySelection, setConnectionError, setConnectionErrorProvider, setMaintenanceMessage });
  useEffect(() => { if (connectionError) showOperationStatus(connectionError, "error", 10000); }, [connectionError, showOperationStatus]);
  const {
    openFlashcards: openStandaloneFlashcards, closeFlashcards: closeStandaloneFlashcards,
    openPreview: openMobilePreview, closePreview: closeMobilePreview, bindRoute: bindMobileRoute,
    openRouteFromPreview, openRouteFromFlashcards, settingsPage: mobileSettingsPage,
    openSettingsPage: openMobileSettingsPage, backSettingsPage: backMobileSettingsPage,
  } = useMobileOverlayHistory({
    enabled: isMobileLayout, filtersOpen, settingsOpen: showConnection, captureOpen: quickCaptureOpen, setCaptureOpen: setQuickCaptureOpen,
    setFiltersOpen, setSettingsOpen: setShowConnection, setPreviewOpen: setMobilePreviewOpen,
    setFlashcardsOpen: setFlashcardsStandaloneOpen, setSelectedTag: setSelectedSidebarTag,
    consumeSearchBack: mobileSearch.consumeBack,
  });
  const openSettingsCategory = useCallback((category: SettingsCategory) => {
    if (isMobileLayout) {
      openMobileSettingsPage({ category });
      return;
    }
    settingsNavigation.select(category);
    setShowConnection(true);
  }, [isMobileLayout, openMobileSettingsPage, settingsNavigation]);
  useEffect(() => {
    const openCloudSettings = (event: Event) => {
      const sourceCleanup = (event as CustomEvent<string>).detail === "dida-cleanup";
      openSettingsCategory(sourceCleanup && !isMobileLayout ? "libraries" : "cloud");
    };
    window.addEventListener("hub:open-cloud-sync-settings", openCloudSettings);
    return () => window.removeEventListener("hub:open-cloud-sync-settings", openCloudSettings);
  }, [openSettingsCategory, isMobileLayout]);
  const initialLibrariesPresented = useRef(false);
  useEffect(() => { if (!ready || initialLibrariesPresented.current) return; initialLibrariesPresented.current = true; setShowConnection((!isMobileLayout && spaces.length === 0) || Boolean(registryError)); }, [ready, registryError, spaces.length, isMobileLayout]);


  const { summary: journalSummary, results: journalResults, loading: journalsLoading } = useJournalData({
    enabled: ready && (desktopSidebarEnabled || isMobileLayout),
    active: false,
    spaceIds: currentSpaceIds,
    dataVersion: journalDataVersion(indexStatus, currentSpaceIds),
    selectedDate: selectedJournalDate,
    normalize: normalizeResults,
  });
  const journalDates = journalSummary.dates;
  const [mobileCollectionQueries, setMobileCollectionQueries] = useState({ favorites: "", tags: "" });
  const mobileFavorites = useMemo(() => isMobileLayout ? filterMobileFavorites(filteredFavorites, mobileCollectionQueries.favorites) : filteredFavorites, [filteredFavorites, isMobileLayout, mobileCollectionQueries.favorites]);
  const searchingJournals = isMobileLayout && desktopSidebarView === "home" && mobileJournalFilter;
  const mobileJournalPage = useJournalPage(
    { ...journalViewStore.view, layout: "stream", period: "all", libraries: null, query },
    effectiveSpaceIds, journalDataVersion(indexStatus, effectiveSpaceIds), searchingJournals,
  );
  const searchItems = useMemo(() => {
    if (!searchingJournals) return results;
    const after = updatedAfter(dateFilter);
    const folder = selectedFolder?.path.replace(/\\/g, "/").replace(/\/$/, "");
    if (mobileJournalPage.loading || mobileJournalPage.error) return [];
    return mobileJournalPage.items.filter(item => {
      if (after && (item.modifiedAt ?? 0) < after) return false;
      if (folder && !item.path.replace(/\\/g, "/").startsWith(folder + "/")) return false;
      if (searchScope !== "all" && query.trim()) return findMatchingResultIndex(results, item) >= 0;
      return true;
    });
  }, [searchingJournals, results, mobileJournalPage, dateFilter, selectedFolder, searchScope, query]);
  const searchWorkspacePresentation = useMemo(() => deriveSearchWorkspaceResults({
    desktopSidebarEnabled,
    isMobileLayout,
    query,
    view: desktopSidebarView === "collections" || desktopSidebarView === "insights" || desktopSidebarView === "libraries" ? "home" : desktopSidebarView,
    results: searchItems,
    journalResults,
    favoriteResults: mobileFavorites,
    historyResults: viewHistory,
    tagResults,
    selectedLibraryIdSet,
    selectedJournalDate,
    dateFilter,
    groupRecentByDateWhenUnlimited: appSettings.groupRecentByDateWhenUnlimited,
  }), [appSettings.groupRecentByDateWhenUnlimited, dateFilter, desktopSidebarEnabled, desktopSidebarView, mobileFavorites, isMobileLayout, journalResults, query, searchItems, selectedJournalDate, selectedLibraryIdSet, tagResults, viewHistory]);
  const { visibleResults, groups: recentGroups, journalDayCount } = searchWorkspacePresentation;
  const selected = visibleResults[selectedIndex];
  const flashcardsActive = flashcardsStandaloneOpen || desktopSidebarView === "flashcards";
  const showMobileHeader = isMobileLayout && !mobilePreviewOpen
    && (flashcardsActive || (!mobileAgentsOpen && desktopSidebarView !== "journals"));
  const { flashcardDueCount, taskOpenCount, updateFlashcardDueCount, updateTaskOpenCount } = useNavigationBadges({ ready: ready && !(isMobileLayout && flashcardsActive) });

  const insightsActive = desktopSidebarView === "insights" && !flashcardsStandaloneOpen;
  const tasksActive = desktopSidebarView === "tasks" && !flashcardsStandaloneOpen;
  const collectionsActive = desktopSidebarView === "collections" && !flashcardsStandaloneOpen;
  const librariesActive = !isMobileLayout && desktopSidebarView === "libraries" && !flashcardsStandaloneOpen;
  const browseLibraries = spaces;
  const browsingPreview = browseLibraries.some(space => space.id === libraryPreview?.libraryId) ? libraryPreview : undefined;
  const sharedTasks = useUnifiedTasks({ enabled: ready && !flashcardsStandaloneOpen && (tasksActive || insightsActive || desktopSidebarView === "journals") });
  useEffect(() => { if (sharedTasks.ready && !sharedTasks.loading) updateTaskOpenCount(sharedTasks.dashboard.tasks.filter(task=>task.provider==="dida365"&&!task.isProject&&task.status==="open").length); }, [sharedTasks.dashboard.tasks, sharedTasks.ready, sharedTasks.loading, updateTaskOpenCount]);
  const taskRegistryKey = JSON.stringify(spaces.map(space => [space.id, space.name, space.provider, space.connected]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  const taskRegistryVersion = useRef("");
  useEffect(() => {
    if (!ready) return;
    const previous = taskRegistryVersion.current;
    taskRegistryVersion.current = taskRegistryKey;
    if (previous && previous !== taskRegistryKey && sharedTasks.ready) void sharedTasks.refresh();
  }, [ready, taskRegistryKey, sharedTasks.ready, sharedTasks.refresh]);

  const previewHistoryResult = previewNavigation.index >= 0 ? previewNavigation.entries[previewNavigation.index] : undefined;
  const previewSelected = librariesActive ? browsingPreview : (previewPinned || previewHistoryActive) && previewHistoryResult ? previewHistoryResult : selected;
  const pushPreviewHistory = useCallback((result: SearchResult) => {
    setPreviewNavigation((current) => pushPreviewNavigation(current, result));
  }, []);
  const navigatePreviewHistory = useCallback((direction: -1 | 1) => {
    const next = movePreviewNavigation(previewNavigation, direction);
    const target = next.index >= 0 ? next.entries[next.index] : undefined;
    setPreviewNavigation(next);
    setPreviewHistoryActive(true);
    setSelectedIndex(findMatchingResultIndex(visibleResults, target));
  }, [previewNavigation, visibleResults]);
  const togglePreviewPinned = useCallback(() => {
    setPreviewPinned((current) => {
      if (!current && previewSelected) pushPreviewHistory(previewSelected);
      if (current) {
        if (selected) pushPreviewHistory(selected);
        setPreviewHistoryActive(desktopSidebarView === "journals" && !selected && !!previewSelected);
      }
      return !current;
    });
  }, [previewSelected, pushPreviewHistory, selected, desktopSidebarView]);
  useEffect(() => {
    setSelectedIndex((current) => Math.min(current, Math.max(visibleResults.length - 1, 0)));
  }, [visibleResults.length]);
  const showingTagOverview = (desktopSidebarEnabled || isMobileLayout)
    && desktopSidebarView === "tags"
    && !selectedSidebarTag
    && !query.trim();
  const preservePreviewOnViewSwitch = useRef(false);
  const preserveHistoryOnQueryChange = useRef(false);
  const pendingSelectionSyncRef = useRef<SearchResult | null>(null);
  const prevQueryRef = useRef(query);
  useEffect(() => {
    if (prevQueryRef.current === query) return;
    prevQueryRef.current = query;
    if (preserveHistoryOnQueryChange.current) {
      preserveHistoryOnQueryChange.current = false;
      return;
    }
    pendingSelectionSyncRef.current = null;
    setPreviewHistoryActive(false);
  }, [query]);
  useEffect(() => {
    if (preservePreviewOnViewSwitch.current) {
      preservePreviewOnViewSwitch.current = false;
      return;
    }
    if (desktopSidebarEnabled && desktopSidebarView === "home" && !query.trim()) {
      setSelectedIndex(-1);
      setPreviewOpen(false);
    }
  }, [desktopSidebarEnabled, desktopSidebarView, query]);
  useEffect(() => {
    const target = pendingSelectionSyncRef.current;
    if (!target) return;
    if (desktopSidebarView === "tasks" || desktopSidebarView === "collections" || desktopSidebarView === "insights" || desktopSidebarView === "flashcards" || desktopSidebarView === "libraries") {
      return;
    }
    pendingSelectionSyncRef.current = null;
    const matchedIndex = findMatchingResultIndex(visibleResults, target);
    setSelectedIndex(matchedIndex);
    if (matchedIndex >= 0 && (visibleResults[matchedIndex].entityKey === target.entityKey || visibleResults[matchedIndex].id === target.id)) {
      setPreviewHistoryActive(false);
    }
  }, [desktopSidebarView, visibleResults]);
  const showPreviewPane = librariesActive ? Boolean(browsingPreview) : !collectionsActive && !tasksActive && !insightsActive && !flashcardsActive && previewOpen && (!isMobileLayout || mobilePreviewOpen) && (!showingTagOverview || previewHistoryActive) && (!!previewSelected || visibleResults.length > 0);
  const activeResult = (showPreviewPane ? previewSelected : undefined) ?? selected;
  useEffect(() => {
    if (!showPreviewPane) setPreviewFocusMode(false);
  }, [showPreviewPane]);
  useEffect(() => {
    setPreviewFocusMode(false);
  }, [desktopSidebarView]);
  const togglePreviewFocus = useCallback(() => setPreviewFocusMode((current) => !current), []);
  const toggleSnippetFavorite = useCallback((result: SearchResult) => toggleFavorite({ ...result, favoriteKind: "snippet" }), [toggleFavorite]);
  const notifyPreviewAction = useCallback((message: string, tone: "success" | "error" = "success") => showOperationStatus(message, tone, tone === "error" ? 6000 : 2500), [showOperationStatus]);
  const selectedMatchTerms = useMemo(
    () => previewSelected ? resultMatchTerms(previewSelected, query) : queryTerms(query),
    [previewSelected, query],
  );
  const selectedHasSectionContext = Boolean(
    previewSelected?.documentTitle?.trim()
      && previewSelected.documentTitle.trim() !== previewSelected.title.trim(),
  );
  const selectedSectionTitle = previewSelected ? resultSectionTitle(previewSelected) : undefined;
  const libraryById = useMemo(() => new Map(spaces.map((space) => [space.id, space])), [spaces]);
  useEffect(() => { if (indexStatus && reconcileCounts(indexStatus.libraryHealth)) refreshSidebarTags(); }, [indexStatus, reconcileCounts, refreshSidebarTags]);

  const searchSuggestions = useMemo(() => appSettings.searchSuggestionsEnabled
    ? buildSearchSuggestions({
        query,
        history: appSettings.searchHistoryEnabled ? searchHistory : [],
        results,
        tags: sidebarTags,
        folders,
      })
    : [], [appSettings.searchHistoryEnabled, appSettings.searchSuggestionsEnabled, folders, query, results, searchHistory, sidebarTags]);
  const syntaxHints = useMemo(
    () => appSettings.searchSuggestionsEnabled ? searchSyntaxHints(query) : [],
    [appSettings.searchSuggestionsEnabled, query],
  );

  const applySmartCollection = useCallback((collection: SmartCollection) => {
    applySmartCollectionFilters(collection);
    setDesktopSidebarView("home");
    setSelectedSidebarTag("");
    setSelectedJournalDate("");
    setSelectedIndex(0);
    setSpaceMenuOpen(false);
    setMobilePreviewOpen(false);

  }, [applySmartCollectionFilters, setSelectedSidebarTag]);

  const applySearchSuggestion = useCallback((suggestion: SearchSuggestion) => {
    if (suggestion.folderId) {
      setFolderId(suggestion.folderId);
      setFiltersOpen(true);
    } else if (suggestion.query !== undefined) {
      setQuery(suggestion.query);
    }
    setDesktopSidebarView("home");
    setSelectedSidebarTag("");
    setSelectedJournalDate("");
    setSelectedIndex(0);
  }, []);

  const selectResultForPreview = useCallback((index: number) => {
    setSelectedIndex(index);
    const result = visibleResults[index];
    if (result) {
      rememberViewedResult(result);
      if (!previewPinned) {
        pushPreviewHistory(result);
        setPreviewHistoryActive(false);
      }
    }
    setPreviewOpen(true);
    if (!isMobileLayout) return;
    openMobilePreview();
    setFiltersOpen(false);
    setSpaceMenuOpen(false);
  }, [isMobileLayout, openMobilePreview, previewPinned, pushPreviewHistory, rememberViewedResult, visibleResults]);

  const [moduleTarget,setModuleTarget]=useState<{kind:"reading"|"flashcard";id:string;query?:string;context?:string}>();
  const moduleOpenSequence=useRef(0);
  const clearModuleTarget=useCallback(()=>setModuleTarget(undefined),[]);
  const openResult = useResultOpener({
    settings: appSettings,
    showOperationStatus,
  });
  const openSelectedResult = useCallback((result?: SearchResult, source: "result" | "preview" = "result") => {
    const ticket=++moduleOpenSequence.current;
    if(result?.provider==="hub"&&(result.contentType==="reading"||result.contentType==="flashcard")){
      const kind=result.contentType,id=result.documentId;
      void verifyModuleSearchDocument(kind, id).then(()=>{
        if(moduleOpenSequence.current===ticket)setModuleTarget({kind,id,query:query.trim(),context:result.snippet});
      }).catch(e=>showOperationStatus(String(e),"error"));return;
    }
    if (result) rememberViewedResult(result);
    openResult(result, source);
  }, [openResult, rememberViewedResult,showOperationStatus,query]);

  const {
    preview,
    ocrImagePreview,
    pdfPreview,
    pdfPreviewPage,
    setPdfPreviewPage,
    previewLoading,
    previewMatchCount,
    previewMatchIndex,
    copiedResultId,
    previewCard,
    pendingPreviewDirection,
    navigatePreviewMatch,
    copySelectedLink,
  } = usePreviewController({
    selected: previewSelected,
    results: visibleResults,
    selectedIndex,
    selectedMatchTerms,
    showPreviewPane,
    showOperationStatus,
  });
  const previewInlinePage = useCallback((result: SearchResult) => {
    pushPreviewHistory(result);
    setPreviewHistoryActive(true);
    setPreviewOpen(true);
  }, [pushPreviewHistory]);
  const openMarkdownLink = useMarkdownLinkOpening({ previewSelected, openResult, openExternalLink, showOperationStatus, previewInApp: isMobileLayout ? previewInlinePage : undefined });
  const previewLibraryResult = useCallback((result: SearchResult) => {
    rememberViewedResult(result);
    setLibraryPreview(result);
  }, [rememberViewedResult]);
  const openLibraryPreviewLink = useCallback((href?: string, title?: string) => {
    const subpage = browseSubpage(browsingPreview, href, title);
    if (subpage) previewLibraryResult(subpage);
    else openMarkdownLink(href, title);
  }, [browsingPreview, previewLibraryResult, openMarkdownLink]);


useEffect(() => {
    if (filtersOpen) return;
    setDateMenuOpen(false);
    setFolderMenuOpen(false);
    setSearchScopeMenuOpen(false);
  }, [filtersOpen]);

  useEffect(() => {
    if (!isMobileLayout) setMobilePreviewOpen(false);
  }, [isMobileLayout]);

  useEffect(() => {
    if (query.trim() && desktopSidebarView !== "home") {
      restoreMobileSearchFocus.current = isMobileLayout && document.activeElement === searchInput.current;
      setDesktopSidebarView("home");
      setSelectedIndex(0);
    }
  }, [desktopSidebarView, isMobileLayout, query]);

  useLayoutEffect(() => {
    if (!mobileSearchRoute || !restoreMobileSearchFocus.current) return;
    restoreMobileSearchFocus.current = false;
    searchInput.current?.focus();
  }, [mobileSearchRoute]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.target as HTMLElement | null)?.closest(".shortcut-setting-control")) return;
      if (event.defaultPrevented || event.isComposing) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        event.stopImmediatePropagation();
        window.dispatchEvent(new Event("hub-close-result-context-menu"));
        setCommandPaletteMode("commands");
        setCommandPaletteOpen((open) => !open);
        return;
      }
      if (event.key === "Escape") {
        if (document.querySelector(".result-context-menu")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          window.dispatchEvent(new Event("hub-close-result-context-menu"));
          return;
        }
        if (isInsideKeyboardDialog(event.target)) return;
        if (!commandPaletteOpen && document.querySelector(".agent-panel:not([hidden])")) return;
        event.preventDefault();
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
          return;
        }
        if (document.activeElement === searchInput.current) {
          setQuery("");
          return;
        }
        if (previewFocusMode) {
          if (document.querySelector(".preview-toc-popover, details.preview-more-menu[open]")) return;
          setPreviewFocusMode(false);
          return;
        }
        if (isMobileLayout && mobilePreviewOpen) setMobilePreviewOpen(false);
        else if (spaceMenuOpen) setSpaceMenuOpen(false);
        else if (searchScopeMenuOpen) setSearchScopeMenuOpen(false);
        else if (folderMenuOpen) setFolderMenuOpen(false);
        else if (dateMenuOpen) setDateMenuOpen(false);
        else if (filtersOpen) setFiltersOpen(false);
        else if (showConnection && spaces.length) setShowConnection(false);
        else void hideWindow();
        return;
      }
      if (commandPaletteOpen) return;
      if (document.querySelector(".result-context-menu")) return;
      const target = event.target as HTMLElement | null;
      const editing = Boolean(target?.closest("input, textarea, select, [contenteditable='true'], .flashcards-table-text-cell"));
      if (event.key === "?" && !event.ctrlKey && !event.metaKey && !event.altKey && !editing && !showConnection) {
        event.preventDefault();
        setCommandPaletteMode("shortcuts");
        setCommandPaletteOpen(true);
        return;
      }
      if (showConnection) return;
      if (desktopSidebarEnabled && !isMobileLayout && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !editing && !isInsideKeyboardDialog(event.target) && /^[1-8]$/.test(event.key)) {
        const navTarget = STANDARD_SIDEBAR_NAV_VIEWS[Number(event.key) - 1];
        if (navTarget) {
          event.preventDefault();
          selectDesktopSidebarView(navTarget);
          return;
        }
      }
      const searchWorkspaceActive = !insightsActive && !collectionsActive && !tasksActive && !flashcardsActive && !librariesActive
        && !(isMobileLayout && mobileBrowseOpen) && !showingTagOverview;
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        if (searchWorkspaceActive) {
          event.preventDefault();
          setFiltersOpen((open) => !open);
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openHubSearch();
        return;
      }
      if (!canHandleSearchWorkspaceKeyboard(event, searchWorkspaceActive)) return;
      if (searchFocused && ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(event.key)) return;
      if (event.key === "F12" && previewOpen) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const direction = event.shiftKey ? -1 : 1;
        if (previewMatchCount) navigatePreviewMatch(direction);
        else pendingPreviewDirection.current = direction;
      } else if (event.key === "F12" && activeResult) {
        event.preventDefault();
        event.stopImmediatePropagation();
        pendingPreviewDirection.current = event.shiftKey ? -1 : 1;
        setPreviewOpen(true);
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowLeft" && previewNavigation.index > 0) {
        event.preventDefault();
        navigatePreviewHistory(-1);
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowRight" && previewNavigation.index >= 0 && previewNavigation.index < previewNavigation.entries.length - 1) {
        event.preventDefault();
        navigatePreviewHistory(1);
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setPreviewOpen((open) => !open);
      } else if (event.key === "ArrowDown" || event.key === "PageDown") {
        event.preventDefault();
        if (visibleResults.length === 0) return;
        setPreviewHistoryActive(false);
        setPreviewOpen(true);
        const step = event.key === "PageDown" ? 8 : 1;
        setSelectedIndex((index) => index < 0 ? 0 : Math.min(index + step, visibleResults.length - 1));
      } else if (event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        if (visibleResults.length === 0) return;
        setPreviewHistoryActive(false);
        setPreviewOpen(true);
        const step = event.key === "PageUp" ? 8 : 1;
        setSelectedIndex((index) => index < 0 ? 0 : Math.max(index - step, 0));
      } else if (event.key === "Home") {
        event.preventDefault();
        if (visibleResults.length === 0) return;
        setPreviewHistoryActive(false);
        setPreviewOpen(true);
        setSelectedIndex(0);
      } else if (event.key === "End") {
        event.preventDefault();
        if (visibleResults.length === 0) return;
        setPreviewHistoryActive(false);
        setPreviewOpen(true);
        setSelectedIndex(visibleResults.length - 1);
      } else if (event.key === "Enter" && activeResult && !searchFocused && !editing) {
        event.preventDefault();
        rememberQuery(query);
        openSelectedResult(activeResult);
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && !searchFocused && !editing) {
        searchInput.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeResult, insightsActive, collectionsActive, commandPaletteOpen, dateMenuOpen, desktopSidebarEnabled, filtersOpen, flashcardsActive, folderMenuOpen, isMobileLayout, librariesActive, mobileBrowseOpen, mobilePreviewOpen, navigatePreviewHistory, navigatePreviewMatch, openHubSearch, openSelectedResult, previewFocusMode, previewMatchCount, previewNavigation.entries.length, previewNavigation.index, previewOpen, query, rememberQuery, searchFocused, searchScopeMenuOpen, selectDesktopSidebarView, showConnection, showingTagOverview, spaceMenuOpen, spaces.length, tasksActive, visibleResults.length]);

  const restoredResultIndex = useRef<number | null>(null);
  const restoreResultSelection = useCallback((index: number) => {
    if (previewHistoryActive || pendingSelectionSyncRef.current) return;
    restoredResultIndex.current = index;
    setSelectedIndex(index);
  }, [previewHistoryActive]);
  useEffect(() => {
    if (restoredResultIndex.current !== null) {
      if (selectedIndex === restoredResultIndex.current) restoredResultIndex.current = null;
      return;
    }
    if (mobileSearchRoute && document.activeElement === searchInput.current) return;
    document.querySelector<HTMLElement>(".quick-craft-result-block.selected, .result-group.selected .result-row, .recent-item.selected .recent-row")
      ?.scrollIntoView({ block: "nearest" });
  }, [mobileSearchRoute, selectedIndex]);
  const resultLabel = useMemo(() => {
    if (!query.trim() && (desktopSidebarEnabled || isMobileLayout) && desktopSidebarView === "tags" && !selectedSidebarTagSummary) {
      return tagOverviewMode === "cleanup"
        ? `待整理标签 · ${cleanupSidebarTags.length}`
        : `标签 · ${sidebarTags.length}`;
    }
    if (syncing) return "正在更新本地索引";
    if (journalsLoading && desktopSidebarView === "journals") return "正在读取日志";
    if (searching) return "正在搜索";
    if (!query.trim() && (desktopSidebarEnabled || isMobileLayout) && desktopSidebarView === "journals") {
      return `日志 · ${journalDayCount} 天`;
    }
    if (!query.trim() && (desktopSidebarEnabled || isMobileLayout) && desktopSidebarView === "favorites") return `收藏 · ${visibleResults.length}`;
    if (!query.trim() && (desktopSidebarEnabled || isMobileLayout) && desktopSidebarView === "history") return `最近浏览 · ${visibleResults.length}`;
    if (!query.trim() && (desktopSidebarEnabled || isMobileLayout) && desktopSidebarView === "tags") {
      if (selectedSidebarTagSummary) return `搜索结果 · ${visibleResults.length}`;
      return tagOverviewMode === "cleanup"
        ? `待整理标签 · ${cleanupSidebarTags.length}`
        : `标签 · ${sidebarTags.length}`;
    }
    if (query.trim()) return searchResultSummary(visibleResults, query);
    return "";
  }, [cleanupSidebarTags.length, desktopSidebarEnabled, desktopSidebarView, isMobileLayout, journalDayCount, journalsLoading, query, searching, selectedSidebarTagSummary, sidebarTags.length, syncing, tagOverviewMode, visibleResults]);

  const searchResultCountLabel = useMemo(() => {
    if (syncing) return "同步中…";
    if (searching) return "搜索中…";
    if (query.trim()) {
      const pageCount = groupQuickSearchResults(visibleResults).length;
      return `${pageCount} 篇`;
    }
    if (desktopSidebarView === "home" || desktopSidebarView === "favorites" || desktopSidebarView === "history") {
      return `${visibleResults.length} 篇`;
    }
    if (desktopSidebarView === "tags" && selectedSidebarTagSummary) {
      return `${visibleResults.length} 篇`;
    }
    return "";
  }, [desktopSidebarView, query, searching, selectedSidebarTagSummary, syncing, visibleResults]);

  const renderedPreviewMarkdown = useMemo(() => {
    if (!previewSelected || !preview) return null;
    return <Suspense fallback={<div className="preview-lazy-loading">正在准备预览…</div>}>
      <LazyPreviewRenderer
        selected={previewSelected}
        markdown={preview}
        matchTerms={selectedMatchTerms}
        hasSectionContext={selectedHasSectionContext}
        libraryLayout={librariesActive}
        onOpenLink={librariesActive ? openLibraryPreviewLink : openMarkdownLink}
      />
    </Suspense>;
  }, [librariesActive, openLibraryPreviewLink, openMarkdownLink, preview, previewSelected, selectedHasSectionContext, selectedMatchTerms]);

  const previewJournalDate = desktopSidebarView === "journals" ? journalDateKey(previewSelected) : "";
  const journalPreviewRequest = useRef(0);
  useEffect(() => { journalPreviewRequest.current += 1; }, [previewSelected?.entityKey, desktopSidebarView]);
  const navigatePreviewJournalDate = useCallback((direction: -1 | 1) => {
    const current = journalDateKey(previewSelected) || selectedJournalDate || journalDates[0]?.date;
    const request = ++journalPreviewRequest.current;
    const view = journalViewStore.view;
    const scope = currentSpaceIds === null ? view.libraries : view.libraries === null ? currentSpaceIds : currentSpaceIds.filter(id => view.libraries!.includes(id));
    void readAdjacentJournalPreview(current, direction, journalDates, scope, view.query).then(next => {
      if (!next || request !== journalPreviewRequest.current) return;
      const date = journalDateKey(next);
      setSelectedJournalDate(date);
      journalViewStore.navigate(date);
      rememberViewedResult(next);
      pushPreviewHistory(next);
      setPreviewHistoryActive(true);
      setPreviewOpen(true);
    }).catch(reason => { if (request === journalPreviewRequest.current) setError(String(reason)); });
  }, [journalDates, previewSelected, selectedJournalDate, currentSpaceIds, journalViewStore, pushPreviewHistory, rememberViewedResult]);

  const discoverFromMaterial = useCallback((material: AgentMaterial) => {
    setPendingInsightId("");
    setInsightLaunch({ materials: [material], launchKey: crypto.randomUUID() });
    selectDesktopSidebarView("insights");
  }, [selectDesktopSidebarView]);
  const displayedSelection = displayedResultIndex(desktopSidebarView, query, previewOpen, selectedIndex);
  const selectedListRow = showingTagOverview ? undefined : visibleResults[displayedSelection];
  const commandPaletteItems = useMemo<CommandPaletteItem[]>(() => {
    const material = isMobileLayout || showConnection || flashcardsActive ? undefined : selectedInsightMaterial(
      desktopSidebarView, showPreviewPane ? previewSelected : undefined, selectedListRow,
    );
    const openCollectionView = (view: "journals" | "favorites" | "tags" | "collections") => {
      if (!desktopSidebarEnabled) changeDesktopSidebarSetting(true);
      setQuery("");
      setDesktopSidebarView(view);
      setSelectedSidebarTag("");
      if (view !== "journals") setSelectedJournalDate("");
      setSelectedIndex(0);
      setSpaceMenuOpen(false);
    };
    const items: CommandPaletteItem[] = [
      { id: "navigation:collections", label: "打开阅读", description: "同步 X、Telegram 和滴答稍后读，阅读保存的内容", category: "navigation", keywords: ["X", "书签", "bookmark", "待读"], run: () => openCollectionView("collections") },
      {
        id: "navigation:favorites",
        label: "打开收藏",
        description: `${favoriteResults.length} 个收藏文档`,
        category: "navigation",
        keywords: ["星标", "favorite", "star"],
        run: () => openCollectionView("favorites"),
      },
      {
        id: "navigation:journals",
        label: "打开日志",
        description: `${journalSummary.count} 个日志页面`,
        category: "navigation",
        keywords: ["日期", "journal", "daily"],
        run: () => openCollectionView("journals"),
      },
      {
        id: "navigation:tags",
        label: "打开标签",
        description: `${sidebarTags.length} 个标签`,
        category: "navigation",
        keywords: ["tag", "分类"],
        run: () => openCollectionView("tags"),
      },
      {
        id: "library:all",
        label: "切换到全部资料库",
        description: `搜索全部 ${spaces.length} 个资料库`,
        category: "library",
        keywords: ["library", "来源", "全部"],
        run: () => {
          selectAllLibraries();
          setFolderId("");
          setDesktopSidebarView("home");
        },
      },
      ...spaces.map((space): CommandPaletteItem => ({
        id: `library:${space.id}`,
        label: `切换资料库 · ${space.name}`,
        description: `${providerName(space.provider)} · ${space.documentCount} ${space.provider === "dida365" ? "项" : "篇"}`,
        category: "library",
        keywords: ["library", "来源", providerName(space.provider), space.name],
        disabled: !space.connected,
        run: () => {
          selectOnlyLibrary(space.id);
          setFolderId("");
          setDesktopSidebarView("home");
        },
      })),
      {
        id: "search:focus",
        label: "聚焦搜索框",
        description: "返回搜索并开始输入",
        category: "search",
        shortcut: "Ctrl+F",
        keywords: ["find", "query", "查找"],
        run: () => {
          window.requestAnimationFrame(() => searchInput.current?.focus());
        },
      },
      {
        id: "search:clear-filters",
        label: "清除筛选",
        description: activeFilterCount ? `清除 ${activeFilterCount} 组当前筛选` : "当前没有生效的筛选",
        category: "search",
        keywords: ["reset", "过滤", "类型", "时间", "文件夹"],
        disabled: activeFilterCount === 0,
        run: () => {
          setFolderId("");
          setDateFilter("any");
          setSearchScope("all");
          setSourceFilters({ craft: true, task: true, pdf: true, media: true, attachment: true, reading: true, flashcard: true });
          setFiltersOpen(false);
          showOperationStatus("已清除搜索筛选", "success");
        },
      },
      {
        id: "search:sync",
        label: selectedLibraryIds === null ? "同步全部资料库" : "同步所选资料库",
        description: syncing ? "同步正在进行" : `${activeSpaces.length} 个资料库将更新本地索引`,
        category: "search",
        keywords: ["更新", "refresh", "index", "索引"],
        disabled: syncing || !spaces.some((space) => space.connected),
        run: () => void refreshIndex(),
      },
      {
        id: "result:discover",
        label: "从当前资料发现",
        description: material?.title || "先在搜索结果或资料库中选中一份笔记",
        category: "result",
        keywords: ["洞察", "线索", "insight"],
        disabled: !material,
        run: () => { if (material) discoverFromMaterial(material); },
      },
      {
        id: "result:copy-link",
        label: "复制当前结果链接",
        description: activeResult ? resultDisplayTitle(activeResult) : "尚未选择搜索结果",
        category: "result",
        keywords: ["copy", "link", "链接"],
        disabled: !activeResult,
        run: () => void copySelectedLink(),
      },
      {
        id: "result:open-original",
        label: "在原应用中打开",
        description: activeResult ? `${providerName(activeResult.provider)} · ${resultDisplayTitle(activeResult)}` : "尚未选择搜索结果",
        category: "result",
        shortcut: "Enter",
        keywords: ["open", "original", "原文"],
        disabled: !canOpenResultSource(activeResult, spaces, runtimeCapabilities.platform),
        run: () => openSelectedResult(activeResult),
      },
      {
        id: "view:preview",
        label: previewOpen ? "隐藏预览" : "显示预览",
        description: previewOpen ? "关闭右侧预览窗格" : "打开右侧预览窗格",
        category: "view",
        shortcut: "Alt+P",
        keywords: ["preview", "窗格", "阅读"],
        run: () => setPreviewOpen((open) => !open),
      },
      {
        id: "view:filters",
        label: filtersOpen ? "收起筛选栏" : "展开筛选栏",
        description: activeFilterCount ? `${activeFilterCount} 组筛选正在生效` : "查看搜索范围与内容类型",
        category: "view",
        shortcut: "Ctrl+Shift+F",
        keywords: ["filter", "过滤", "范围"],
        run: () => setFiltersOpen((open) => !open),
      },
    ];
    return items;
  }, [
    activeFilterCount, activeResult, activeSpaces.length, changeDesktopSidebarSetting, copySelectedLink,
    desktopSidebarView, discoverFromMaterial, flashcardsActive, isMobileLayout, previewSelected, selectedListRow,
    showConnection, showPreviewPane,
    desktopSidebarEnabled, favoriteResults.length, filtersOpen, journalSummary.count,
    openSelectedResult, previewOpen, refreshIndex, selectedLibraryIds,
    showOperationStatus, sidebarTags.length, spaces, syncing,
  ]);
  const shortcutHelpGroups = useMemo<ShortcutHelpGroup[]>(() => [
    {
      title: "全局与导航",
      items: [
        { keys: ["Ctrl", "P"], label: "打开命令面板" },
        { keys: ["Ctrl", "1~8"], label: "切换左侧工作区主视图" },
        { keys: ["Ctrl", "\\"], label: "折叠或展开左侧栏" },
        { keys: ["?"], label: "打开快捷键帮助" },
        { keys: appSettings.toggleShortcut.split("+"), label: "显示或隐藏 Hub" },
        { keys: ["Esc"], label: "关闭菜单、返回或隐藏 Hub" },
      ],
    },
    {
      title: "搜索与结果",
      items: [
        { keys: ["Ctrl", "F"], label: "聚焦搜索框" },
        { keys: ["Ctrl", "Shift", "F"], label: "展开或收起筛选" },
        { keys: ["↑", "↓"], label: "选择上一项或下一项" },
        { keys: ["PageUp", "PageDown"], label: "按页浏览结果" },
        { keys: ["Home", "End"], label: "跳到首个或末个结果" },
        { keys: ["Enter"], label: "打开当前结果" },
      ],
    },
    {
      title: "预览",
      items: [
        { keys: ["Alt", "P"], label: "显示或隐藏预览" },
        { keys: ["Alt", "←"], label: "后退到上一个预览" },
        { keys: ["Alt", "→"], label: "前进到下一个预览" },
        { keys: ["F12"], label: "下一个预览命中" },
        { keys: ["Shift", "F12"], label: "上一个预览命中" },
      ],
    },
  ], [appSettings.toggleShortcut]);

  const renderResultLibraryIcon = useCallback((result: SearchResult, name: string) => (
    <LibraryIcon
      provider={result.provider}
      name={name}
      iconSvg={libraryById.get(result.libraryId)?.iconSvg}
      defaultIconUrl={libraryById.get(result.libraryId)?.defaultIconUrl}
      compact
    />
  ), [libraryById]);

  const renderCompactLibraryIcon = useCallback((space: LibrarySummary) => (
    <LibraryIcon
      provider={space.provider}
      name={space.name}
      iconSvg={space.iconSvg}
      defaultIconUrl={space.defaultIconUrl}
      compact
    />
  ), []);

  const locateInLibrary = (result: SearchResult) => {
    setLibraryPosition({ libraryId: result.libraryId, folderId: result.folderId ?? "", documentId: result.documentId });
    previewLibraryResult(result);
    selectDesktopSidebarView("libraries");
  };

  const [captureCitation,setCaptureCitation]=useState("");
  useEffect(() => { if (!quickCaptureOpen) setCaptureCitation(""); },[quickCaptureOpen]);
  const [mobileTaskTarget,setMobileTaskTarget]=useState("");
  const [advancedInsights,setAdvancedInsights]=useState(false);
  const applyMobileRoute = useCallback((route: string) => {
    if (route !== "agents") composeOnAgentEntry.current = false;
    setFiltersOpen(false);
    setSpaceMenuOpen(false);
    setMobileBrowseOpen(route === "browse");
    setMobileAgentsOpen(route === "agents");
    setMobileConnectionsOpen(route === "connections");
    if (route==="search" && typeof window.history.state?.hubSearchQuery==="string") setQuery(window.history.state.hubSearchQuery);
    setMobileTaskTarget(route === "tasks" ? window.history.state?.hubInsightTask || "" : "");
    setAdvancedInsights(route === "insight-tools");
    if (route === "search" || route === "browse" || route === "agents" || route === "connections") selectDesktopSidebarView("home");
    else if (route === "insight-tools") selectDesktopSidebarView("insights");
    else if (route === "tasks" || route === "favorites" || route === "history" || route === "journals" || route === "tags" || route === "collections" || route === "insights") {
      selectDesktopSidebarView(route);
      if (route !== "tasks") setQuery("");
      if (route === "tags") {
        setSelectedSidebarTag("");
        setTagOverviewMode("all");
      }
    }
  }, [selectDesktopSidebarView]);
  bindMobileRoute(applyMobileRoute);

  const pushMobileRoute = useCallback((route: string) => {
    if (openRouteFromFlashcards(route)) return;
    if (window.history.state?.hubMobileRoute !== route) {
      if (window.history.state?.hubReadingPreview || window.history.state?.hubQuickCapture) {
        window.history.replaceState({ hubMobileRoute: route }, "");
      } else {
        window.history.pushState({ hubMobileRoute: route }, "");
      }
    }
    applyMobileRoute(route);
  }, [applyMobileRoute, openRouteFromFlashcards]);

  useEffect(()=>{
    if(!runtimeCapabilities.mobile||!ready)return;
    let consuming=false;
    const consume=async()=>{if(consuming)return;consuming=true;try{const result=await consumeJournalMobileAction();if(result.action==="capture"){setQuickCaptureOpen(true);window.dispatchEvent(new Event("hub:journal-capture-focus"));}else if(result.action==="record"&&/^[a-f0-9]{32}$/.test(result.recordId)){pushMobileRoute("journals");setJournalTarget(result.recordId);}}catch{}finally{consuming=false;}};
    void consume();window.addEventListener("hub:journal-action-available",consume);window.addEventListener("focus",consume);
    return()=>{window.removeEventListener("hub:journal-action-available",consume);window.removeEventListener("focus",consume);};
  },[ready,pushMobileRoute]);

  const closeMobileAgents = useCallback(() => {
    mobileSearch.consumeBack();
    window.history.replaceState({ hubMobileRoute: "search" }, "");
    applyMobileRoute("search");
  }, [applyMobileRoute, mobileSearch.consumeBack]);

  const navigateMobile = useCallback((destination: MobileDestination) => {
    if (destination === "review") {
      openStandaloneFlashcards();
      return;
    }
    pushMobileRoute(destination);
  }, [openStandaloneFlashcards, pushMobileRoute]);
  useEffect(()=>{
    if(!moduleTarget)return;
    if(moduleTarget.kind==="reading"){
      if(isMobileLayout){
        if (!openRouteFromPreview("collections")) {
          window.history.replaceState({...window.history.state,hubSearchQuery:moduleTarget.query||""},"");
          pushMobileRoute("collections");
        }
        window.history.replaceState({...window.history.state,hubExternalReading:true},"");
      }
      else selectDesktopSidebarView("collections");
    }else openStandaloneFlashcards();
  },[moduleTarget,isMobileLayout,openRouteFromPreview,pushMobileRoute,selectDesktopSidebarView,openStandaloneFlashcards]);

  const openMobileCollection = useCallback((view: MobileBrowseView) => {
    pushMobileRoute(view);
  }, [pushMobileRoute]);

  const openDesktopLibraryManagement = useCallback(() => {
    openSettingsCategory("libraries");
  }, [openSettingsCategory]);

  const openPinnedLibrary = useCallback((libraryId: string) => {
    setFlashcardsStandaloneOpen(false);
    const savedFolderId = loadLibraryBrowseState().positions?.[libraryId] ?? "";
    setLibraryPosition({ libraryId, folderId: savedFolderId });
    selectDesktopSidebarView("libraries");
  }, [selectDesktopSidebarView, setLibraryPosition]);

  const openLibraryLocation = useCallback((libraryId: string, folderId: string, documentId?: string, previewResult?: SearchResult) => {
    setFlashcardsStandaloneOpen(false);
    setLibraryPosition({ libraryId, folderId, documentId });
    if (previewResult) previewLibraryResult(previewResult);
    else setLibraryPreview(undefined);
    selectDesktopSidebarView("libraries");
  }, [previewLibraryResult, selectDesktopSidebarView, setLibraryPosition, setLibraryPreview]);

  const openPinnedResult = useCallback((result: SearchResult) => {
    rememberViewedResult(result);
    pushPreviewHistory(result);
    setPreviewPinned(false);
    setPreviewOpen(true);
    setFlashcardsStandaloneOpen(false);
    const switchingFromStandalone = desktopSidebarView === "tasks" || desktopSidebarView === "collections" || desktopSidebarView === "insights" || desktopSidebarView === "flashcards" || desktopSidebarView === "libraries";
    if (switchingFromStandalone) {
      preservePreviewOnViewSwitch.current = true;
      if (query) preserveHistoryOnQueryChange.current = true;
      pendingSelectionSyncRef.current = result;
      setSelectedIndex(-1);
      setPreviewHistoryActive(true);
      moduleQueries.current[desktopSidebarView] = query;
      setQuery("");
      setDesktopSidebarView("home");
      return;
    }
    const matchedIndex = findMatchingResultIndex(visibleResults, result);
    setSelectedIndex(matchedIndex);
    const exactMatch = matchedIndex >= 0 && (visibleResults[matchedIndex].entityKey === result.entityKey || visibleResults[matchedIndex].id === result.id);
    setPreviewHistoryActive(!exactMatch);
    if (desktopSidebarView === "history") {
      pendingSelectionSyncRef.current = result;
    }
  }, [desktopSidebarView, pushPreviewHistory, query, rememberViewedResult, setQuery, visibleResults]);

  const hoverResult = useCallback((index: number) => {
    if (!previewPinned && !previewHistoryActive) setSelectedIndex(index);
  }, [previewHistoryActive, previewPinned]);

  const selectDesktopJournalDate = useCallback((date: string) => {
    setSelectedJournalDate(date);
    setSelectedIndex(0);
  }, []);

  const selectSidebarTagOverview = useCallback(() => {
    setPreviewHistoryActive(false);
    setQuery("");
    setDesktopSidebarView("tags");
    setSelectedSidebarTag("");
    setTagOverviewMode("all");
    setSelectedIndex(0);
  }, []);

  const selectSidebarTagCleanup = useCallback(() => {
    setPreviewHistoryActive(false);
    setQuery("");
    setDesktopSidebarView("tags");
    setSelectedSidebarTag("");
    setTagOverviewMode("cleanup");
    setSelectedIndex(0);
  }, []);

  const selectDesktopSidebarTag = useCallback((tag: SidebarTagSummary) => {
    setPreviewHistoryActive(false);
    setQuery("");
    setDesktopSidebarView("tags");
    setSelectedSidebarTag(tag.normalizedName);
    rememberSidebarTag(tag.normalizedName);
    setSelectedIndex(0);
  }, [rememberSidebarTag]);

  const collapseDesktopSidebar = useCallback(() => {
    changeDesktopSidebarSetting(false);
  }, [changeDesktopSidebarSetting]);

  const shellStyle = appShellStyle(appSettings);
  const workspaceProps: WorkspaceProps = {
    workspaceRef,
    desktopTopicCatalog: desktopSidebarView === "tags" && !isMobileLayout ? {
      tags: sidebarTags,
      groups: sidebarTagGroups,
      properties: tagProperties,
      favorites: favoriteSidebarTags,
      recent: recentSidebarTags,
      cleanupCount: cleanupSidebarTags.length,
      onCloseCleanup: selectSidebarTagOverview,
      onSearch: (name) => { selectDesktopSidebarView("home"); setQuery(name); },
      onCreate: createSidebarTopic,
    } : undefined,
    showPreviewPane,
    previewFocusMode,
    resultsPanePercent: desktopSidebarView === "favorites" && !isMobileLayout && !query.trim() ? favoritesPanePercent : resultsPanePercent,
    onResizePreviewPanes: resizePreviewPanes,
    onResetPreviewSplit: desktopSidebarView === "favorites" && !isMobileLayout && !query.trim() ? () => setFavoritesPanePercent(46) : resetPreviewSplit,
    resultsPaneProps: {
      resultLabel: resultLabel,
      navigationContext: JSON.stringify([desktopSidebarView, query, desktopSidebarView === "tags" ? selectedSidebarTag : "", desktopSidebarView === "journals" ? selectedJournalDate : "", selectedLibraryIds, folderId, dateFilter, searchScope, sourceFilters]),
      contextReady: query.trim() || desktopSidebarView === "home" ? resultsCurrent : desktopSidebarView === "journals" ? !journalsLoading : desktopSidebarView === "tags" ? !selectedSidebarTag || tagResultsFor === tagResultContext : true,
      onRestoreSelection: restoreResultSelection,
      selectionManagedByData: showingLocalSearch.current,
      scopeLabel: desktopSidebarView === "home" && !query.trim() && selectedLibraryIds === null
        ? undefined
        : selectedLibraryIds === null
          ? "全部资料库"
          : activeSpaces.map(space => `${space.name} · ${providerName(space.provider)}`).join("、") || "未选择资料库",
      tagLibraries: spaces,
      tagsLoading,
      selectedTagLibraryIds: selectedLibraryIds,
      onChangeTagLibraries: selectLibraries,
      onClearScope: selectedLibraryIds === null ? undefined : () => selectAllLibraries(),
      activeFilterCount,
      onResetFilters: resetAllSearchFilters,
      compact: desktopSidebarEnabled && !isMobileLayout ? effectiveResultsCompact : undefined,
      onChangeCompact: desktopSidebarEnabled && !isMobileLayout ? updateResultsCompact : undefined,
      hideDensityToggle: desktopSidebarEnabled && !isMobileLayout,
      hideResultLabel: desktopSidebarEnabled && !isMobileLayout && (desktopSidebarView === "home" || Boolean(query.trim())),
      error: searchingJournals ? mobileJournalPage.error || error : error,
      searching: (searchingJournals && mobileJournalPage.loading) || searching || (journalsLoading && desktopSidebarView === "journals"),
      query,
      results: visibleResults,
      recentGroups,
      selectedIndex,
      showSelection: displayedSelection >= 0,
      isMobileLayout,
      semanticRecentDates: appSettings.semanticRecentDates,
      onHoverResult: hoverResult,
      onSelectResult: (index) => {
        const result = visibleResults[index];
        if (isMobileLayout && result?.provider === "hub" && result.contentType === "reading") openSelectedResult(result);
        else selectResultForPreview(index);
      },
      onOpenResult: openSelectedResult,
      onPreviewEvidence: (result) => {
        rememberViewedResult(result);
        pushPreviewHistory(result);
        const matchedIndex = findMatchingResultIndex(visibleResults, result);
        setSelectedIndex(matchedIndex);
        setPreviewHistoryActive(true);
        setPreviewPinned(false);
        setPreviewOpen(true);
        if (isMobileLayout) {
          openMobilePreview();
        }
      },
      onPrepareResultLink: prepareResultLink,
      onDragResult: dragResult,
      onCopyResultLink: (result) => copyResultValue(result, "link"),
      onCopyResultMarkdown: (result) => copyResultValue(result, "markdown"),
      onCopyResultTitle: (result) => copyResultValue(result, "title"),
      onCopyResultSummary: (result) => copyResultValue(result, "summary"),
      onRevealResult: revealResult,
      canRevealResult: (result) => result.provider === "obsidian" && Boolean(libraryById.get(result.libraryId)?.location),
      onLocateInLibrary: !isMobileLayout && desktopSidebarEnabled ? locateInLibrary : undefined,
      renderLibraryIcon: renderResultLibraryIcon,
      collectionView: (desktopSidebarEnabled || isMobileLayout) && desktopSidebarView !== "home" && desktopSidebarView !== "flashcards" && desktopSidebarView !== "tasks" && desktopSidebarView !== "collections" && desktopSidebarView !== "insights" && desktopSidebarView !== "libraries" && !query.trim() ? desktopSidebarView : undefined,
      selectedCollectionTag: desktopSidebarView === "tags" ? selectedSidebarTagSummary : undefined,
      collectionQuery: isMobileLayout && (desktopSidebarView === "tags" || desktopSidebarView === "favorites") ? mobileCollectionQueries[desktopSidebarView] : undefined,
      selectedTagColor: selectedSidebarTagSummary
        ? resolveTagColor(tagProperties, selectedSidebarTagSummary.normalizedName)
        : undefined,
      selectedTagDescription: selectedSidebarTagSummary
        ? tagProperties[selectedSidebarTagSummary.normalizedName]?.description
        : undefined,
      selectedTagParent: selectedSidebarTagSummary
        ? tagProperties[selectedSidebarTagSummary.normalizedName]?.parent
        : undefined,
      selectedTagAliases: selectedSidebarTagSummary
        ? tagProperties[selectedSidebarTagSummary.normalizedName]?.aliases
        : undefined,
      selectedTagTaxonomy,
      selectedTagGroup: selectedSidebarTagGroup,
      selectedTagLibraryCount: selectedSidebarTagLibraryCount,
      selectedTagLastUpdated: selectedSidebarTagLastUpdated,
      selectedTagRelated: selectedSidebarTagRelated,
      selectedTagFavorite: selectedSidebarTagSummary
        ? favoriteSidebarTags.includes(selectedSidebarTagSummary.normalizedName)
        : false,
      onChangeSelectedTagColor: selectedSidebarTagSummary
        ? (color) => updateSidebarTagProperty(selectedSidebarTagSummary.normalizedName, { color })
        : undefined,
      onChangeSelectedTagDescription: selectedSidebarTagSummary
        ? (description) => updateSidebarTagProperty(selectedSidebarTagSummary.normalizedName, { description })
        : undefined,
      onToggleSelectedTagFavorite: selectedSidebarTagSummary
        ? () => toggleFavoriteSidebarTag(selectedSidebarTagSummary.normalizedName)
        : undefined,
      onSelectedTagTaxonomyChanged: () => refreshSidebarTags(),
      collectionTags: desktopSidebarView === "tags"
        ? (tagOverviewMode === "cleanup" ? cleanupSidebarTags : sidebarTags).filter(tag => !isMobileLayout || matchesMobileCollection(mobileCollectionQueries.tags, tag.name))
        : undefined,
      collectionTagColors: desktopSidebarView === "tags"
        ? Object.fromEntries(sidebarTags.map((tag) => [tag.normalizedName, resolveTagColor(tagProperties, tag.normalizedName)]))
        : undefined,
      tagOverviewMode,
      tagOverviewAllCount: desktopSidebarView === "tags" ? sidebarTags.length : undefined,
      tagOverviewCleanupCount: desktopSidebarView === "tags" ? cleanupSidebarTags.length : undefined,
      onChangeTagOverviewMode: desktopSidebarEnabled && !isMobileLayout
        ? (mode) => (mode === "cleanup" ? selectSidebarTagCleanup() : selectSidebarTagOverview())
        : undefined,
      onSelectCollectionTag: (tag) => {
        if (isMobileLayout) {
          window.history.pushState({ ...(window.history.state ?? {}), hubMobileRoute: "tags", hubMobileTag: tag.normalizedName }, "");
          setSelectedSidebarTag(tag.normalizedName);
        } else {
          setPreviewHistoryActive(false);
          selectWorkspaceTopic(tag);
        }
        rememberSidebarTag(tag.normalizedName);
        setSelectedIndex(0);
      },
      favoriteIds: desktopSidebarEnabled || isMobileLayout ? favoriteIds : undefined,
      allFavorites: desktopSidebarEnabled && !isMobileLayout ? favoriteResults : undefined,
      favoriteDocumentFilter: desktopSidebarEnabled && !isMobileLayout ? favoriteSourceDocFilter : null,
      onClearFavoriteDocumentFilter: () => setFavoriteSourceDocFilter(null),
      snippetFavoriteIds,
      onToggleSnippetFavorite: (result) => toggleFavorite({ ...result, favoriteKind: "snippet" }),
      favoriteFilter,
      onFavoriteFilterChange: setFavoriteFilter,
      onToggleFavorite: desktopSidebarEnabled || isMobileLayout ? toggleFavorite : undefined,
      onSearchGlobally: desktopSidebarEnabled && !isMobileLayout ? searchGloballyFromCollection : undefined,
      selectedJournalDate,
      journalDataVersion: journalDataVersion(indexStatus, currentSpaceIds),
      journalSelectedKey: desktopSidebarView === "journals" ? previewSelected?.entityKey : undefined,
      journalTargetRecordId: journalTarget || undefined,
      onJournalTargetHandled: () => setJournalTarget(""),
      onNavigateJournalDate: setSelectedJournalDate,
      onCreateJournalDate: setCreateJournalDate,
      onClearJournalDate: () => setSelectedJournalDate(""),
      onCreateJournal: selectedJournalDate.length === 10
        ? () => setCreateJournalDate(selectedJournalDate)
        : undefined,
    },
    previewPaneProps: {
      onAskInsight: isMobileLayout ? undefined : discoverFromMaterial,
      selected: previewSelected,
      canGoBack: !librariesActive && previewNavigation.index > 0,
      canGoForward: !librariesActive && previewNavigation.index >= 0 && previewNavigation.index < previewNavigation.entries.length - 1,
      previewPinned: !librariesActive && previewPinned,
      onNavigatePreviewHistory: navigatePreviewHistory,
      onOpenPage: librariesActive ? previewLibraryResult : previewInlinePage,
      onTogglePreviewPinned: librariesActive ? undefined : togglePreviewPinned,
      onLocateInLibrary: !isMobileLayout && desktopSidebarEnabled && !librariesActive ? locateInLibrary : undefined,
      selectedMatchTerms,
      selectedSectionTitle,
      previewMatchCount,
      previewMatchIndex,
      copiedResultId,
      spaces,
      pdfPreview,
      pdfPreviewPage,
      pdfQuery: query,
      ocrImagePreview,
      previewLoading,
      previewMarkdown: preview,
      renderedPreviewMarkdown,
      onOpenLink: librariesActive ? openLibraryPreviewLink : openMarkdownLink,
      previewCard,
      startWindowDrag,
      onCloseMobilePreview: closeMobilePreview,
      setPdfPreviewPage,
      navigatePreviewMatch,
      copySelectedLink,
      openSelectedResult,
      providerName,
      journalDate: previewJournalDate,
      canNavigateJournalOlder: desktopSidebarView === "journals" && journalDates.some((item) => item.date < previewJournalDate),
      canNavigateJournalNewer: desktopSidebarView === "journals" && journalDates.some((item) => item.date > previewJournalDate),
      onNavigateJournalDate: navigatePreviewJournalDate,
      isFavorite: previewSelected ? favoriteIds.has(pageFavoriteKey(previewSelected)) : false,
      snippetFavoriteIds: !isMobileLayout ? snippetFavoriteIds : undefined,
      onToggleFavorite: toggleFavorite,
      onToggleSnippetFavorite: !isMobileLayout ? toggleSnippetFavorite : undefined,
      previewFocusMode,
      onTogglePreviewFocus: !isMobileLayout ? togglePreviewFocus : undefined,
      onNotify: notifyPreviewAction,
      mobileDock: isMobileLayout && previewSelected && previewSelected.provider !== "hub" ? <MobileDocumentDock key={previewSelected.id} document={previewSelected} body={preview || ""}
        onAgents={() => {if (!openRouteFromPreview("agents")) navigateMobile("agents");}}
        onCapture={citation => {setCaptureCitation(citation);setQuickCaptureOpen(true);}}
        onTask={id => {
          if (!openRouteFromPreview("tasks")) navigateMobile("tasks");
          window.history.replaceState({...window.history.state,hubInsightTask:id},"");setMobileTaskTarget(id);
        }}/> : undefined,
      footer: desktopSidebarEnabled && !isMobileLayout && previewSelected && previewSelected.provider !== "hub" ? (
        <PreviewDerivativesFooter
          selected={previewSelected}
          favorites={favoriteResults}
          onOpenTasks={openDocumentTasks}
          onOpenFlashcards={openDocumentFlashcards}
          onOpenSnippets={openDocumentSnippets}
        />
      ) : undefined,
    },
  };
  const mobileSettingsLibraryId = mobileSettingsPage?.library?.kind === "detail" ? mobileSettingsPage.library.id : null;
  const settingsContentProps: Omit<SettingsContentProps, "category"> = {
    mobilePage: isMobileLayout ? mobileSettingsPage : null,
    onOpenMobilePage: openMobileSettingsPage,
    managedSpaces: {
      allowVaultExport: runtimeCapabilities.localVault,
      spaces,
      renderLibraryIcon: (space) => (
        <LibraryIcon provider={space.provider} name={space.name} iconSvg={space.iconSvg} defaultIconUrl={space.defaultIconUrl} />
      ),
      indexStatus,
      renamingLibraryId,
      libraryRuntime: libraryManagement.libraries,
      acceptingLibrary: libraryManagement.accepting,
      controlLibrary: (space, action) => libraryManagement.act(space.id, action),
      libraryNameDraft,
      exportingLibraryId,
      exportProgress,
      lastExportPath,
      lastExportSummary,
      exportError,
      maintenanceMessage,
      editingExclusions,
      exclusionDraft,
      savingExclusions,
      restartingWatcher,
      relocatingLibraryId,
      relocateObsidian,
      providerName,
      providerUnavailableLabel,
      obsidianWatchLabel,
      beginRenameLibrary,
      saveLibraryName,
      updateLibraryIcon,
      resetLibraryIcon,
      chooseExportDirectory,
      exportCraftVault,
      editExclusions,
      restartWatcher,
      removeSpace,
      saveExclusions,
      openExportPath,
      openExportInObsidian,
      setRenamingLibraryId,
      setLibraryNameDraft,
      setEditingExclusions,
      setExclusionDraft,
    },
    storageSync: {
      runtimeCapabilities,
      storageInfo,
      storageMode,
      storageCustomPath,
      changingStorage,
      autoSyncMinutes: appSettings.autoSyncMinutes,
      formatFileSize,
      revealStorageLocation,
      chooseStorageFolder,
      applyStorageLocation,
      changeAutoSync,
      setStorageMode,
      setStorageCustomPath,
    },
    display: {
      mobile: isMobileLayout,
      appSettings,
      saveSettings,
      changeRecentGroupingSetting,
      desktopSidebarEnabled,
      changeDesktopSidebarSetting,
    },
    behavior: {
      shortcutMessage,
      runtimeCapabilities,
      appSettings,
      updatingShortcut,
      saveSettings,
      changeToggleShortcut,
      clearSearchHistory,
      changeCraftOpenMode,
      shortcutFromKeyboardEvent,
    },
    indexMaintenance: {
      runtimeCapabilities,
      indexStatus,
      cleaning,
      retryingOcr,
      syncPhaseLabel,
      reloadAppSettings: loadAppSettings,
      cleanupLocalData,
      retryFailedOcr,
    },
    connections: {
      runtimeCapabilities,
      spaces,
      feishuAuthorization,
      feishuAppId,
      feishuAppSecret,
      selectedFeishuSpaceIds,
      feishuBitableSourceId,
      feishuBitableUrl,
      obsidianPath,
      mcpUrl,
      craftApiUrl,
      craftApiKey,
      connectingAction,
      connectionError,
      connectionErrorProvider,
      setFeishuAuthorization,
      setFeishuAppId,
      setFeishuAppSecret,
      setSelectedFeishuSpaceIds,
      setFeishuBitableSourceId,
      setFeishuBitableUrl,
      setObsidianPath,
      setMcpUrl,
      setCraftApiUrl,
      setCraftApiKey,
      connectFeishu,
      addSelectedFeishuSpaces,
      addFeishuBitable,
      connectDida365,
      addObsidian,
      connect,
      saveCraftApiConnection,
    },
    syncLogs: {
      indexStatus,
      spaces,
      syncing,
      statusSpaceId: currentStatusSpaceArg,
      versionLabel: "v85",
      indexJobTypeLabel,
      refreshIndex,
      refreshStatus,
      retryFailedJobs,
      dismissFailedJobs,
      retryingFailedJobs,
      dismissingFailedJobs,
      onSyncLibrary: (libraryId: string) => libraryManagement.act(libraryId, "sync"),
      onLocateFailedDocument: (libraryId: string, item) => {
        if (item.documentId) {
          openLibraryLocation(libraryId, "", item.documentId);
          return;
        }
        if (item.parentTitle) {
          setFlashcardsStandaloneOpen(false);
          selectOnlyLibrary(libraryId);
          setQuery(item.parentTitle);
          selectDesktopSidebarView("home");
        }
      },
      onOpenReadingOperations: (detail) => {
        setFlashcardsStandaloneOpen(false);
        requestOpenReadingOperations(detail ?? {});
        selectDesktopSidebarView("collections");
      },
      onJumpCategory: openSettingsCategory,
      onCloseSettings: () => setShowConnection(false),
    },
  };
  const AppLayout = isMobileLayout ? MobileAppLayout : DesktopAppLayout;
  const savedMobileCapture = (record: QuickJournalSaved) => {
    setShowConnection(false);
    selectAllLibraries(); setQuery("");
    journalViewStore.update({ layout: "records", period: "day", day: record.date, month: record.date.slice(0, 7), libraries: null, query: "" });
    pushMobileRoute("journals"); setQuickCaptureOpen(false);
    showOperationStatus(record.notice, "success", 5000);
  };
  const openCaptureSyncSettings = () => {
    if (window.history.state?.hubQuickCapture) window.history.replaceState({ hubMobileRoute: window.history.state.hubMobileRoute || "browse", hubSettings: true }, "");
    setQuickCaptureOpen(false);
    openSettingsCategory("cloud");
  };
  const availableLibraryIds = new Set(spaces.map(space => space.id));
  const effectiveMobileLibraryIds = selectedLibraryIds === null
    ? null
    : selectedLibraryIds.filter(id => availableLibraryIds.has(id));
  const mobileSpaceActions = {
    onLibraries: () => setFiltersOpen(true),
    onConnections: () => setShowConnectionSheet(true),
    onAppearance: () => openSettingsCategory("display"),
  };
  const mobileAgentsScopeLabel = effectiveMobileLibraryIds === null
    ? "全部资料库"
    : effectiveMobileLibraryIds.length === 0
      ? `未选资料库 (0/${spaces.length})`
      : activeSpaces.length === 1
        ? activeSpaces[0].name
        : `已选 ${activeSpaces.length}/${spaces.length} 库`;
  const mobileScopeLabel = selectedFolder
    ? `${selectedFolder.libraryName} / ${selectedFolder.path}`
    : mobileAgentsScopeLabel;
  const appLayoutProps: AppLayoutProps = {
    filtersOpen,
    mobilePreviewOpen,
    searchResultCountLabel,
    searchResultCountTitle: resultLabel,
    resultsCompact: effectiveResultsCompact,
    onChangeResultsCompact: updateResultsCompact,
    onClearActiveSmartCollection: clearActiveSmartCollection,
    mobileFilterLibraryOnly: isMobileLayout && mobileAgentsOpen && !flashcardsActive,
    onSelectMobileLibraries: selectLibraries,
    mobileJournalFilter, onMobileJournalFilter: setMobileJournalFilter,
    mobileCollectionSearch: isMobileLayout && (desktopSidebarView === "favorites" || (desktopSidebarView === "tags" && !selectedSidebarTag)) ? {
      label: desktopSidebarView === "favorites" ? "搜索收藏" : "搜索标签",
      value: mobileCollectionQueries[desktopSidebarView as "favorites" | "tags"],
      onChange: (value: string) => setMobileCollectionQueries(current => ({ ...current, [desktopSidebarView]: value })),
    } : undefined,
    mobileSearchRoute,
    mobileOverview: mobileSearchRoute && !query.trim() && !searchFocused ? <MobileSearchOverview due={flashcardDueCount} tasks={taskOpenCount} topics={sidebarTags.filter(tag => tag.count > 0).sort((a,b) => b.count - a.count).slice(0,6).map(t=>t.name)} onSearch={setQuery} onGo={dest=>dest==="insights"?pushMobileRoute(dest):navigateMobile(dest)}/> : undefined,
    mobileHeader: showMobileHeader ? <MobileHeader connection={linkStatus} title={flashcardsActive?"复习":mobileConnectionsOpen?"连接总览":mobileBrowseOpen?"浏览":({home:"搜索",tasks:"任务",collections:"阅读",favorites:"收藏",history:"最近浏览",tags:"标签",insights:"洞察"} as {[key:string]:string})[desktopSidebarView]} onBack={!flashcardsActive && ((!["home", "tasks"].includes(desktopSidebarView) && !mobileBrowseOpen) || mobileConnectionsOpen) ? () => window.history.state?.hubMobileRoute ? window.history.back() : navigateMobile("browse") : undefined} onSettings={() => setShowConnection(true)} spaceActions={mobileSpaceActions} /> : undefined,
    style: shellStyle,
    startWindowDrag,
    mainContent: isMobileLayout && mobileAgentsOpen && !flashcardsActive ? <Suspense fallback={<div className="workspace-lazy-loading">正在打开助手…</div>}><LazyCloudAgents composeOnEntry={composeOnAgentEntry.current} mobileNavigation={{ onMount: mountAgentDock, onSelect: navigateMobile, dueCount: flashcardDueCount }} openRecentOnEntry onClose={closeMobileAgents} selectedLibraryIds={effectiveMobileLibraryIds} scopeLabel={mobileAgentsScopeLabel} onOpenScope={() => setFiltersOpen(true)} onOpenJournal={id => { setJournalTarget(id); pushMobileRoute("journals"); }} onOpenTask={id => { window.history.pushState({ hubMobileRoute: "tasks", hubInsightTask: id }, ""); applyMobileRoute("tasks"); }} headerActions={<MobileHeaderControls showConnection={false} connection={linkStatus} onSettings={() => setShowConnection(true)} spaceActions={mobileSpaceActions} />} /></Suspense> : isMobileLayout && mobileConnectionsOpen && !flashcardsActive ? <MobileConnections onContent={() => openSettingsCategory("cloud")} onAgents={() => navigateMobile("agents")} /> : isMobileLayout && mobileBrowseOpen && !flashcardsActive ? <MobileBrowse
      favoriteCount={favoriteResults.length}
      historyCount={viewHistory.length}
      journalCount={journalDates.length}
      tagCount={sidebarTags.length}
      onOpen={openMobileCollection}
      expandedLibraryIds={mobileBrowseExpanded}
      onToggleLibrary={id => setMobileBrowseExpanded(current => {
        const next = new Set(current ?? mobileBrowseExpanded);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
      })}
      libraries={spaces} selectedLibraryIds={effectiveMobileLibraryIds} hasActiveFolder={Boolean(selectedFolder)} scopeLabel={mobileScopeLabel} linkStatus={linkStatus} onDocument={result=>{applyMobileRoute("search");previewInlinePage(result);openMobilePreview();}} onScope={(id,folder)=>{pushMobileRoute("search");selectLibraries([id]);setFolderId(folder ? id+"\u0000"+folder : "");}}
      onOpenInsights={() => pushMobileRoute("insights")}
      onOpenLibraries={() => setFiltersOpen(true)}
      onOpenSettings={() => setShowConnection(true)}
      onOpenSyncHealth={() => setShowConnectionSheet(true)}
      syncNeedsAttention={Boolean(indexStatus?.failedJobs)}
    /> : isMobileLayout && desktopSidebarView==="journals" ? <MobileJournal onBack={()=>window.history.state?.hubMobileRoute === "journals" ? window.history.back() : navigateMobile("browse")} onInsights={()=>pushMobileRoute("insights")} targetId={journalTarget} onTargetHandled={()=>setJournalTarget("")}/> : librariesActive ? <LibraryBrowse
      libraries={browseLibraries}
      favorites={favoriteResults}
      onToggleFavorite={toggleFavorite}
      position={libraryPosition}
      onPosition={setLibraryPosition}
      selected={browsingPreview}
      onPreview={previewLibraryResult}
      onClosePreview={() => setLibraryPreview(undefined)}
      onExit={() => selectDesktopSidebarView("home")}
      focusMode={previewFocusMode}
      onExitFocusMode={() => setPreviewFocusMode(false)}
      preview={browsingPreview && <PreviewPane {...workspaceProps.previewPaneProps} libraryLayout label="文档预览" onClose={() => setLibraryPreview(undefined)} />}
    /> : insightsActive ? <Suspense fallback={<div className="workspace-lazy-loading">正在打开洞察…</div>}>{isMobileLayout && !advancedInsights ? <LazyMobileInsights advanced={()=>pushMobileRoute("insight-tools")} openTask={id=>{window.history.pushState({hubMobileRoute:"tasks",hubInsightTask:id},"");applyMobileRoute("tasks");}} onOpenCitation={source => {
      const locator = source.excerpt.locator && typeof source.excerpt.locator === "object" ? source.excerpt.locator as Record<string, unknown> : null;
      const libraryId = typeof locator?.libraryId === "string" ? locator.libraryId : typeof locator?.spaceId === "string" ? locator.spaceId : "";
      const documentId = typeof locator?.documentId === "string" ? locator.documentId : typeof locator?.itemKey === "string" ? locator.itemKey : "";
      if (libraryId && documentId) {
        const lib = spaces.find(item => item.id === libraryId);
        applyMobileRoute("search");
        previewInlinePage({
          id: `${libraryId}:${documentId}`,
          entityKey: `${libraryId}:${documentId}`,
          spaceId: libraryId,
          libraryId,
          spaceName: lib?.name || "",
          libraryName: lib?.name || "",
          provider: lib?.provider || "craft",
          contentType: "craft_page",
          sourceType: "page",
          documentId,
          documentTitle: source.excerpt.title || "原文依据",
          title: source.excerpt.title || "原文依据",
          snippet: source.quote || source.excerpt.content || "",
          path: typeof locator?.path === "string" ? locator.path : "",
          modifiedAt: undefined,
          score: 1,
          matchTerms: [],
          matchField: "body",
          matchCount: 0,
          subMatches: [],
        });
        openMobilePreview();
      } else if (source.excerpt.title) {
        pushMobileRoute("search");
        setQuery(source.excerpt.title);
      }
    }}/> : <LazyInsightsWorkspace
      libraries={spaces}
      galleryReturn={galleryReturn} onGalleryReturned={finishGalleryReturn}
      initialLaunch={insightLaunch}
      onLaunchHandled={()=>setInsightLaunch(undefined)}
      initialInsightId={pendingInsightId || undefined}
      onInitialInsightHandled={() => setPendingInsightId("")}
      onOpenTask={(target) => {
        setPendingTaskTarget(target);
        setTaskSourceDocFilter(null);
        selectDesktopSidebarView("tasks");
      }}
    />}</Suspense> : collectionsActive ? <Suspense fallback={<div className="workspace-lazy-loading">正在打开阅读…</div>}><LazyCollectionsWorkspace
      initialItemKey={moduleTarget?.kind==="reading"?moduleTarget.id:undefined}
      initialQuery={moduleTarget?.query} initialContext={moduleTarget?.context}
      onSearchTargetHandled={clearModuleTarget}
      onOpenLibrarySettings={() => openSettingsCategory("libraries")}
      onToggleDesktopSidebar={!isMobileLayout ? () => changeDesktopSidebarSetting(!desktopSidebarEnabled) : undefined}
    /></Suspense> : tasksActive ? <Suspense fallback={<div className="workspace-lazy-loading">正在打开任务…</div>}><LazyTaskWorkspace
      mobileTarget={mobileTaskTarget} onBackToInsight={()=>window.history.back()}
      initialTaskTarget={pendingTaskTarget}
      onInitialTaskTargetHandled={() => setPendingTaskTarget(null)}
      onOpenInsight={(insightId) => {
        setPendingInsightId(insightId);
        selectDesktopSidebarView("insights");
      }}
      libraries={spaces}
      selectedLibraryIds={selectedLibraryIds}
      onClearLibraryScope={selectAllLibraries}
      desktopSidebarVisible={desktopSidebarEnabled && !isMobileLayout}
      onCountChange={updateTaskOpenCount}
      onOpenResult={openSelectedResult}
      onStatusMessage={showOperationStatus}
      onToggleDesktopSidebar={!isMobileLayout ? () => changeDesktopSidebarSetting(!desktopSidebarEnabled) : undefined}
      favoriteIds={favoriteIds}
      snippetFavoriteIds={snippetFavoriteIds}
      onToggleFavorite={toggleFavorite}
      onToggleSnippetFavorite={toggleSnippetFavorite}
      sourceDocumentFilter={taskSourceDocFilter}
      onClearSourceDocumentFilter={() => setTaskSourceDocFilter(null)}
    /></Suspense> : flashcardsActive ? <Suspense fallback={<div className="workspace-lazy-loading">正在打开闪卡…</div>}><LazyFlashcardsWorkspace
      librarySnapshot={isMobileLayout ? undefined : flashcardLibrary}
      initialCardId={moduleTarget?.kind==="flashcard"?moduleTarget.id:undefined}
      onSearchTargetHandled={clearModuleTarget}
      sourceDocumentFilter={flashcardSourceDocFilter}
      onClearSourceDocumentFilter={() => setFlashcardSourceDocFilter(null)}
      onDueCountChange={updateFlashcardDueCount}
      desktopSidebarVisible={desktopSidebarEnabled && !isMobileLayout}
      sourceOpenMode={appSettings.craftResultOpenMode}
      onStatusMessage={showOperationStatus}
      onToggleDesktopSidebar={!isMobileLayout ? () => changeDesktopSidebarSetting(!desktopSidebarEnabled) : undefined}
      onClose={() => {
        closeStandaloneFlashcards();
        if (desktopSidebarView === "flashcards") setDesktopSidebarView("home");
      }}
    /></Suspense> : undefined,
    headerProps: {
      activeFilterCount,
      activeSpaces,
      currentSpaceName,
      filtersOpen,
      isComposing,
      isMobileLayout,
      mobilePreviewOpen,
      query,
      searchFocused,
      mobileSearchExpanded: mobileSearch.expanded,
      onCancelMobileSearch: mobileSearch.cancel,
      onSubmitExpandedSearch: triggerExpandedSearch,
      expansionState: expandedState,
      searchHistory,
      searchHistoryEnabled: appSettings.searchHistoryEnabled,
      searchSuggestionsEnabled: appSettings.searchSuggestionsEnabled,
      searchInput,
      suggestions: searchSuggestions,
      syntaxHints,
      filterSummary,
      searching,
      selected: activeResult,
      selectedLibraryIds,
      showPreviewPane,
      spaceMenuOpen,
      spaces,
      libraryFacetCounts: appSettings.dynamicFacetCountsEnabled ? dynamicFacets.libraries : undefined,
      facetCountsTruncated: appSettings.dynamicFacetCountsEnabled && dynamicFacets.truncated,
      clearSearchHistory,
      openSelectedResult,
      providerName,
      providerUnavailableLabel,
      rememberQuery,
      removeSearchHistoryItem,
      onApplySuggestion: applySearchSuggestion,
      renderLibraryIcon: renderCompactLibraryIcon,
      setFiltersOpen,
      setIsComposing,
      setMobilePreviewOpen,
      setPreviewOpen,
      setQuery,
      setSearchFocused,
      setShowConnection,
      setSpaceMenuOpen,
      startWindowDrag,
      toggleAllLibraries,
      toggleLibrarySelection,
      desktopSidebarEnabled,
      toggleDesktopSidebar: () => changeDesktopSidebarSetting(!desktopSidebarEnabled),
      flashcardsActive,
      onOpenFlashcards: isMobileLayout || !desktopSidebarEnabled ? openStandaloneFlashcards : undefined,
    },
    filterBarProps: {
      activeSpaces,
      dateFilter,
      dateMenuOpen,
      folderId,
      folderMenuOpen,
      folders,
      searchScope,
      searchScopeMenuOpen,
      selectedFolder,
      selectedLibraryIds,
      sourceFilters,
      spaces,
      syncing,
      sourceFacetCounts: appSettings.dynamicFacetCountsEnabled ? dynamicFacets.sources : undefined,
      folderFacetCounts: appSettings.dynamicFacetCountsEnabled ? dynamicFacets.folders : undefined,
      facetTotal: dynamicFacets.total,
      facetCountsTruncated: appSettings.dynamicFacetCountsEnabled && dynamicFacets.truncated,
      refreshIndex,
      setDateFilter,
      setDateMenuOpen,
      setFolderId,
      setFolderMenuOpen,
      setSearchScope,
      setSearchScopeMenuOpen,
      setSourceFilters: isMobileLayout ? next => { setMobileJournalFilter(false); setSourceFilters(next); } : setSourceFilters,
      startWindowDrag,
    },
    workspaceProps,
    footerStatusProps: {
      statusSpaceId: currentStatusSpaceArg,
      refreshStatus,
      dismissFailedJobs,
      dismissingFailedJobs,
      indexDetailsOpen,
      indexJobTypeLabel,
      indexStatus,
      operationStatus,
      refreshIndex,
      retryFailedJobs,
      retryingFailedJobs,
      spaces,
      setIndexDetailsOpen,
      setShowConnection,
      startWindowDrag,
      syncing,
      versionLabel: "v85",
      flashcardsActive,
      onOpenLibrarySettings: openDesktopLibraryManagement,
      onOpenCloudSettings: () => openSettingsCategory("cloud"),
      onOpenActivityLogs: () => openSettingsCategory("logs"),
      onSyncLibrary: (libraryId: string) => libraryManagement.act(libraryId, "sync"),
      onLocateFailedDocument: (libraryId: string, item) => {
        if (item.documentId) {
          openLibraryLocation(libraryId, "", item.documentId);
          return;
        }
        if (item.parentTitle) {
          setFlashcardsStandaloneOpen(false);
          selectOnlyLibrary(libraryId);
          setQuery(item.parentTitle);
          selectDesktopSidebarView("home");
        }
      },
      onOpenReadingOperations: (detail) => {
        setFlashcardsStandaloneOpen(false);
        requestOpenReadingOperations(detail ?? {});
        selectDesktopSidebarView("collections");
      },
      mobileNavigation: isMobileLayout && <>{(!agentDockMounted || !mobileAgentsOpen || flashcardsActive) && <MobileNavigation
        active={flashcardsActive ? "review" : mobileAgentsOpen ? "agents" : mobileBrowseOpen || mobileConnectionsOpen || (["favorites", "history", "journals", "tags", "collections", "insights"] as DesktopSidebarView[]).includes(desktopSidebarView) ? "browse" : tasksActive ? "tasks" : "search"}
        onSelect={destination => {
          composeOnAgentEntry.current = destination === "agents";
          navigateMobile(destination);
        }}
        dueCount={flashcardDueCount}
      />}</>,
    },
    settingsDialog: <>
      {isMobileLayout && <JournalVoiceHost onOpen={() => setQuickCaptureOpen(false)} />}
      {isMobileLayout && showConnectionSheet && <MobileConnectionSheet onClose={() => setShowConnectionSheet(false)} onStatus={setLinkStatus}
        onContent={() => { setShowConnectionSheet(false); openSettingsCategory("cloud"); }}
        onAgents={() => {setShowConnectionSheet(false);navigateMobile("agents");}}/>}
      {isMobileLayout && quickCaptureOpen && <Suspense fallback={null}><LazyMobileQuickCapture citation={captureCitation} onClose={() => {setQuickCaptureOpen(false);setCaptureCitation("");}} onSaved={savedMobileCapture} onSyncSettings={openCaptureSyncSettings} /></Suspense>}
      {showConnection ? (
      <Suspense fallback={<div className="connection-overlay"><div className="settings-lazy-loading">正在打开设置…</div></div>}>
        <LazySettingsOverlay
          navigation={settingsNavigation}
          content={settingsContentProps}
          mobile={isMobileLayout}
          mobilePage={mobileSettingsPage}
          mobileLibraryTitle={mobileSettingsLibraryId === null ? undefined : spaces.find(space => space.id === mobileSettingsLibraryId)?.name}
          onOpenMobilePage={openMobileSettingsPage}
          appIcon={appSettings.appIcon}
          appVersion="v0.16.396"
          librariesHasIssue={Boolean(indexStatus && (indexStatus.failedJobs > 0 || indexStatus.libraryHealth.some((h) => h.consecutiveFailures >= 3)))}
          logsIssueCount={indexStatus?.failedJobs ?? 0}
          canClose={!iconCrop}
          externalModalOpen={Boolean(iconCrop)}
          onClose={isMobileLayout ? backMobileSettingsPage : () => setShowConnection(false)}
        />
      </Suspense>
      ) : null}
      {iconCrop && <LibraryIconCrop source={iconCrop.source} name={iconCrop.space.name} onCancel={()=>setIconCrop(null)} onSave={iconSvg => commitLibraryIcon(iconCrop.space, iconSvg)}/>}
      {createJournalDate && <CreateJournalDialog
        date={createJournalDate}
        spaces={spaces}
        creating={creatingJournal}
        onClose={() => setCreateJournalDate("")}
        onCreate={(libraryIds) => void createSelectedJournals(libraryIds)}
      />}
      <CommandPalette
        open={commandPaletteOpen}
        mode={commandPaletteMode}
        commands={commandPaletteItems}
        shortcutGroups={shortcutHelpGroups}
        onModeChange={setCommandPaletteMode}
        onClose={() => setCommandPaletteOpen(false)}
      />
    </>,
    desktopSidebarProps: desktopSidebarEnabled && !isMobileLayout ? {
      activeView: desktopSidebarView,
      smartCollections,
      activeSmartCollectionId,
      currentSearchCanBeSaved: Boolean(query.trim() || activeFilterCount > 0 || selectedLibraryIds !== null),
      spaces,
      selectedLibraryIds,
      activeLibraryId: libraryPosition?.libraryId,
      activeFolderId: libraryPosition?.folderId,
      hasActiveSearchConstraint: Boolean(query.trim() || activeFilterCount > 0),
      libraryFacetCounts: appSettings.dynamicFacetCountsEnabled ? dynamicFacets.libraries : undefined,
      facetCountsTruncated: appSettings.dynamicFacetCountsEnabled && dynamicFacets.truncated,
      renderLibraryIcon: renderCompactLibraryIcon,
      onSelectView: selectDesktopSidebarView,
      onToggleLibrary: toggleLibrarySelection,
      onToggleAllLibraries: toggleAllLibraries,
      onSelectLibraryOnly: selectOnlyLibrary,
      onSelectAllLibrariesOnly: selectAllLibraries,
      onSelectLibraries: selectLibraries,
      onManageLibraries: openDesktopLibraryManagement,
      favoriteCount: favoriteResults.length,
      favoriteResults,
      viewHistory,
      onOpenPinnedLibrary: openPinnedLibrary,
      onOpenLibraryLocation: openLibraryLocation,
      onChangeLibraryIcon: updateLibraryIcon,
      onResetLibraryIcon: resetLibraryIcon,
      onOpenPinnedResult: openPinnedResult,
      taskOpenCount,
      journalCount: journalSummary.count,
      journalDates,
      selectedJournalDate,
      onSelectJournalDate: selectDesktopJournalDate,
      historyCount: viewHistory.length,
      flashcardDueCount,
      tags: displayedSidebarTags,
      selectedTag: selectedSidebarTag,
      tagOverviewMode,
      favoriteTags: favoriteSidebarTags,
      recentTags: recentSidebarTags,
      customTagGroups: sidebarTagGroups,
      tagProperties,
      tagsLoading,
      onSelectTagsOverview: selectSidebarTagOverview,
      onSelectCleanupTags: selectSidebarTagCleanup,
      onSelectTag: selectDesktopSidebarTag,
      onToggleFavoriteTag: toggleFavoriteSidebarTag,
      onCreateTagGroup: createSidebarTagGroup,
      onDeleteTagGroup: deleteSidebarTagGroup,
      onAssignTagToGroup: assignSidebarTagToGroup,
      onCreateSmartCollection: addSmartCollection,
      onApplySmartCollection: applySmartCollection,
      onRenameSmartCollection: renameSmartCollection,
      onDeleteSmartCollection: deleteSmartCollection,
      onCollapse: collapseDesktopSidebar,
      onOpenCommandPalette: () => { setCommandPaletteMode("commands"); setCommandPaletteOpen(true); },
      onOpenSettings: () => setShowConnection(true),
    } : undefined,
  };

  return <TaskStatusStyleProvider style={appSettings.taskStatusStyle}><JournalViewsContext.Provider value={journalViewStore}><JournalRecordsProvider enabled={runtimeCapabilities.desktop && desktopSidebarView === "journals"} dataVersion={journalDataVersion(indexStatus, currentSpaceIds)} scope={currentSpaceIds}><IsolatedRuntimeProbe /><CollectionViewsProvider><GlobalExclusionReviewProvider active={runtimeCapabilities.desktop}><AppLayout {...appLayoutProps} /></GlobalExclusionReviewProvider></CollectionViewsProvider></JournalRecordsProvider></JournalViewsContext.Provider></TaskStatusStyleProvider>;
}

function App() {
  return <UnifiedTaskProvider dataVersion="app-session"><AgentPanelProvider><AppContent /></AgentPanelProvider></UnifiedTaskProvider>;
}

export default App;

