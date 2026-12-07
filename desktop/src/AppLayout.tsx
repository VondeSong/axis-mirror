import { AgentCitationBody } from "./StandaloneAgentLauncher";
import type { ComponentProps, ComponentType, CSSProperties, ReactNode } from "react";
import type { AppEntryProps } from "./AppEntryTypes";
import { DesktopAppEntry } from "./DesktopAppEntry";
import { DesktopSidebar } from "./DesktopSidebar";
import { CollectionNavigation } from "./CollectionNavigation";
import { DesktopSearchFilters, FilterBar, SearchFilterSummary } from "./FilterBar";
import { FooterStatus } from "./FooterStatus";
import { MobileAppEntry } from "./MobileAppEntry";
import { SearchHeader } from "./SearchHeader";
import { activeDesktopTopicCatalog, DesktopWorkspace, MobileWorkspace, type WorkspaceProps } from "./Workspace";
import { WorkspaceChrome, WorkspaceHeaderContext, WorkspaceModeControl } from "./WorkspaceChrome";
import { SearchDensitySegment, SearchSmartCollectionsBar } from "./SearchTopControls";
import { useSidebarLayout } from "./useSidebarLayout";
import { PanelRight } from "lucide-react";
import "./SearchToolbar.css";
import { MobileScopeButton, MobileSearchControls, MobileSearchFilterForm, resetMobileSearchFilters } from "./MobileSearchControls";
import { MobileFilterSheet } from "./MobileFilterSheet";
import { MobileCollectionSearch, type MobileCollectionSearchProps } from "./MobileCollectionSearch";

export type AppLayoutProps = {
  filtersOpen: boolean;
  mobilePreviewOpen: boolean;
  style: CSSProperties;
  startWindowDrag: ComponentProps<typeof SearchHeader>["startWindowDrag"];
  headerProps: ComponentProps<typeof SearchHeader>;
  filterBarProps: ComponentProps<typeof FilterBar>;
  workspaceProps: WorkspaceProps;
  footerStatusProps: ComponentProps<typeof FooterStatus>;
  settingsDialog: ReactNode;
  mainContent?: ReactNode;
  mobileHeader?: ReactNode;
  mobileSearchRoute?: boolean;
  mobileOverview?: ReactNode;
  mobileJournalFilter?: boolean;
  onMobileJournalFilter?: (enabled: boolean) => void;
  mobileCollectionSearch?: MobileCollectionSearchProps;
  mobileFilterLibraryOnly?: boolean;
  onSelectMobileLibraries?: (ids: string[] | null) => void;
  desktopSidebarProps?: ComponentProps<typeof DesktopSidebar>;
  searchResultCountLabel?: string;
  searchResultCountTitle?: string;
  resultsCompact?: boolean;
  onChangeResultsCompact?: (compact: boolean) => void;
  onClearActiveSmartCollection?: () => void;
};

type AppLayoutContentProps = AppLayoutProps & {
  AppEntry: ComponentType<AppEntryProps>;
  Workspace: ComponentType<WorkspaceProps>;
  mobile?: boolean;
};

function AppLayoutContent({
  filtersOpen,
  mobilePreviewOpen,
  style,
  startWindowDrag,
  headerProps,
  filterBarProps,
  workspaceProps,
  footerStatusProps,
  settingsDialog,
  mainContent,
  mobileHeader,
  mobileSearchRoute = false,
  mobileOverview, mobileJournalFilter, onMobileJournalFilter,
  mobileCollectionSearch,
  mobileFilterLibraryOnly = false,
  onSelectMobileLibraries,
  AppEntry,
  Workspace,
  mobile = false,
}: AppLayoutContentProps) {
  const resultsPane = workspaceProps.resultsPaneProps;
  const mobileSearchPage = mobile && !mobileCollectionSearch && !resultsPane.collectionView;
  const scrollMobileSearch = mobileSearchPage && mobileSearchRoute;
  const openMobileFilters = () => headerProps.setFiltersOpen(true);
  const mobileFiltersActive = mobileJournalFilter || filterBarProps.selectedLibraryIds !== null ||
    Boolean(filterBarProps.folderId) || filterBarProps.dateFilter !== "any" ||
    filterBarProps.searchScope !== "all" || Object.values(filterBarProps.sourceFilters).some(enabled => !enabled);
  const mobileEmptyAction = mobileFiltersActive ? {
    label: "清除筛选",
    onClick: () => {
      onSelectMobileLibraries?.(null);
      onMobileJournalFilter?.(false);
      resetMobileSearchFilters(filterBarProps);
    },
  } : { label: "调整搜索范围", onClick: openMobileFilters };
  const mobileCounts = resultsPane.contextReady && !resultsPane.searching && !resultsPane.error
    ? resultsPane.results
    : undefined;
  const mobileTopArea = mobile && (
    <div className={`mobile-top-area${mobileSearchPage ? " mobile-search-page" : ""}`}>
      {!scrollMobileSearch && mobileHeader}
      {mobileCollectionSearch ? <MobileCollectionSearch {...mobileCollectionSearch} /> : (
        <SearchHeader {...headerProps} mobileScopeControl={mobileSearchPage && <MobileScopeButton filters={filterBarProps} onOpen={openMobileFilters} />} />
      )}
      {!resultsPane.collectionView && <MobileSearchControls
        journalFilter={mobileJournalFilter}
        onJournalFilter={onMobileJournalFilter}
        inlineScope={!mobileCollectionSearch}
        results={mobileCounts}
        filters={filterBarProps}
        onSelectLibraries={onSelectMobileLibraries}
        onOpenFilters={openMobileFilters}
      />}
      {mobileOverview}
    </div>
  );

  return (
    <AppEntry filtersOpen={filtersOpen} previewOpen={mobilePreviewOpen} style={style}>
      <div className="drag-strip" onMouseDown={startWindowDrag} />
      {mainContent ? <>{mobile && mobileHeader}<div className="main-content-override">{mainContent}</div><FooterStatus {...footerStatusProps} /></> : <>
        {mobile ? (scrollMobileSearch ? mobileHeader : mobileTopArea) : <SearchHeader {...headerProps} />}
        {!mobile && filtersOpen && <FilterBar {...filterBarProps} />}
        <Workspace {...workspaceProps} resultsPaneProps={mobileSearchPage ? {
          ...resultsPane,
          mobileSearchIntro: scrollMobileSearch ? mobileTopArea : undefined,
          mobileEmptyAction,
        } : resultsPane} />
        <FooterStatus {...footerStatusProps} />
      </>}
      {mobile && <MobileFilterSheet open={filtersOpen} onClose={() => headerProps.setFiltersOpen(false)} draft title={mobileFilterLibraryOnly ? "选择助手自动关联资料库" : undefined}>{filtersOpen && <MobileSearchFilterForm filters={filterBarProps} libraryOnly={mobileFilterLibraryOnly} onSelectLibraries={onSelectMobileLibraries} onApply={() => headerProps.setFiltersOpen(false)} />}</MobileFilterSheet>}
      {settingsDialog}
    </AppEntry>
  );
}

export function DesktopAppLayout(props: AppLayoutProps) {
  const {
    mode: sidebarMode, drawerOpen, togglePanel, panelExpanded, collapsePanel,
    readingPanelExpanded, toggleReadingPanel,
    sidebarWidth, globalSidebarWidth, sidebarWidthMin, sidebarWidthMax,
    resizeSidebar, resizeGlobalSidebar, resizeSidebarWithKeyboard, resizeGlobalSidebarWithKeyboard,
    resetSidebarWidth, resetGlobalSidebarWidth,
  } = useSidebarLayout(props.desktopSidebarProps?.activeView);
  if (props.desktopSidebarProps) {
    const {
      filtersOpen, mobilePreviewOpen, style, startWindowDrag, headerProps,
      filterBarProps, workspaceProps, footerStatusProps, settingsDialog, mainContent, desktopSidebarProps,
      searchResultCountLabel, searchResultCountTitle, resultsCompact, onChangeResultsCompact,
      onClearActiveSmartCollection,
    } = props;
    const insightsLayout = desktopSidebarProps.activeView === "insights";
    const hasSearchQuery = Boolean(headerProps.query.trim());
    const journalLayout = desktopSidebarProps.activeView === "journals" && !hasSearchQuery;
    const favoritesLayout = desktopSidebarProps.activeView === "favorites" && !hasSearchQuery && !headerProps.isMobileLayout;
    const resultToolbarIntegrated = journalLayout || favoritesLayout;
    const librariesLayout = Boolean(mainContent) && desktopSidebarProps.activeView === "libraries";
    const readingLayout = Boolean(mainContent) && desktopSidebarProps.activeView === "collections";
    const tasksLayout = Boolean(mainContent) && desktopSidebarProps.activeView === "tasks";
    const integratedHeader = Boolean(mainContent) && (readingLayout || insightsLayout || librariesLayout || tasksLayout);
    const showSearchDensityBar = !mainContent && !resultToolbarIntegrated && onChangeResultsCompact !== undefined && (
      desktopSidebarProps.activeView === "home"
      || desktopSidebarProps.activeView === "history"
      || hasSearchQuery
      || (desktopSidebarProps.activeView === "tags" && Boolean(desktopSidebarProps.selectedTag))
    );
    const showSmartCollectionsRow = !mainContent && !resultToolbarIntegrated && (
      desktopSidebarProps.activeView === "home" || hasSearchQuery
    );
    const footerProps = {
      ...footerStatusProps,
      sidebarCollapsed: !panelExpanded,
      onExpandSidebar: togglePanel,
      onOpenCommandPalette: desktopSidebarProps.onOpenCommandPalette,
    };
    return (
      <DesktopAppEntry filtersOpen={filtersOpen} previewOpen={mobilePreviewOpen} style={{ ...style, "--context-sidebar-width": `${sidebarWidth}px`, "--global-sidebar-width": `${globalSidebarWidth}px` } as CSSProperties} sidebarEnabled sidebarMode={drawerOpen ? "standard" : sidebarMode} workspaceView={desktopSidebarProps.activeView} sidebarDrawerOpen={drawerOpen}>
        <div className="drag-strip" onMouseDown={startWindowDrag} />
        <DesktopSidebar {...desktopSidebarProps} hideJournalNavigation={journalLayout} hideTagNavigation={!mainContent && Boolean(activeDesktopTopicCatalog(workspaceProps))} onCollapse={collapsePanel} onOpenSettings={desktopSidebarProps.onOpenSettings ?? (() => footerStatusProps.setShowConnection(true))} />
        <div
          className="context-sidebar-resizer"
          role="separator"
          aria-label="调整左侧边栏宽度"
          aria-orientation="vertical"
          aria-valuemin={sidebarWidthMin}
          aria-valuemax={sidebarWidthMax}
          aria-valuenow={globalSidebarWidth}
          tabIndex={0}
          title="拖动调整左侧边栏宽度；双击恢复默认"
          onPointerDown={resizeGlobalSidebar}
          onDoubleClick={resetGlobalSidebarWidth}
          onKeyDown={resizeGlobalSidebarWithKeyboard}
        />
        <div className={`desktop-main-layout ${filtersOpen ? "filters-open" : ""}`}>
          <AgentCitationBody/>
          {!integratedHeader && !resultToolbarIntegrated && <WorkspaceChrome
            search={!mainContent && <SearchHeader {...headerProps} hideLibrarySwitcher hidePreviewToggle
              filterPopover={filtersOpen ? <DesktopSearchFilters {...filterBarProps} setOpen={headerProps.setFiltersOpen} /> : null} />}
            searchExtras={showSearchDensityBar ? (
              <div className="search-top-meta">
                <SearchDensitySegment compact={Boolean(resultsCompact)} onChange={onChangeResultsCompact!} />
                {searchResultCountLabel && (
                  <span className="search-result-count" title={searchResultCountTitle || searchResultCountLabel}>
                    {searchResultCountLabel}
                  </span>
                )}
              </div>
            ) : undefined}
            subRow={showSmartCollectionsRow ? (
              <SearchSmartCollectionsBar
                smartCollections={desktopSidebarProps.smartCollections}
                activeSmartCollectionId={desktopSidebarProps.activeSmartCollectionId}
                canSave={desktopSidebarProps.currentSearchCanBeSaved}
                defaultDraftName={headerProps.query.trim()}
                spaces={desktopSidebarProps.spaces}
                onApply={desktopSidebarProps.onApplySmartCollection}
                onClearActive={onClearActiveSmartCollection}
                onCreate={desktopSidebarProps.onCreateSmartCollection}
              />
            ) : undefined}
            actions={!mainContent && <button className={`workspace-preview-toggle ${headerProps.showPreviewPane ? "active" : ""}`} aria-label="显示预览窗格" title="显示预览窗格" aria-pressed={headerProps.showPreviewPane} onClick={() => headerProps.setPreviewOpen(value => !value)}><PanelRight size={17} /></button>}
            onTogglePanel={togglePanel}
            panelExpanded={panelExpanded}
            view={desktopSidebarProps.activeView}
            spaces={desktopSidebarProps.spaces}
            selectedLibraryIds={desktopSidebarProps.selectedLibraryIds}
            onToggleLibrary={desktopSidebarProps.onToggleLibrary}
            onSelectAll={desktopSidebarProps.onSelectAllLibrariesOnly ?? desktopSidebarProps.onToggleAllLibraries}
            onManage={desktopSidebarProps.onManageLibraries}
          />}
          {mainContent ? <div className="main-content-override"><WorkspaceHeaderContext.Provider value={integratedHeader ? {
            actions: <WorkspaceModeControl expanded={panelExpanded} onToggle={togglePanel} />,
            onMouseDown: startWindowDrag,
            readingNavigation: readingLayout && readingPanelExpanded ? <aside className="reading-context-navigation" id="reading-context-navigation"><CollectionNavigation libraries={desktopSidebarProps.spaces} /></aside> : undefined,
            onToggleReadingNavigation: readingLayout ? toggleReadingPanel : undefined,
            readingNavigationExpanded: readingLayout ? readingPanelExpanded : undefined,
            navigationResizer: librariesLayout || (readingLayout && readingPanelExpanded) ? <div className="context-sidebar-resizer" role="separator"
              aria-label={readingLayout ? "调整阅读导航宽度" : "调整资料库导航宽度"} aria-orientation="vertical" tabIndex={0}
              aria-valuemin={sidebarWidthMin} aria-valuemax={sidebarWidthMax} aria-valuenow={sidebarWidth}
              title={readingLayout ? "拖动调整阅读导航宽度；双击恢复默认" : "拖动调整资料库导航宽度；双击恢复默认"}
              onPointerDown={resizeSidebar} onDoubleClick={resetSidebarWidth} onKeyDown={resizeSidebarWithKeyboard} /> : undefined,
          } : null}>{mainContent}</WorkspaceHeaderContext.Provider></div> : <>
            {!resultToolbarIntegrated && (desktopSidebarProps.activeView === "home" || hasSearchQuery) && <SearchFilterSummary
              {...filterBarProps}
              libraryScopeControls={{
                renderLibraryIcon: desktopSidebarProps.renderLibraryIcon,
                onRemoveLibrary: desktopSidebarProps.onToggleLibrary,
                onAdjustLibraries: () => {
                  if (!panelExpanded) togglePanel();
                  window.requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("hub:open-library-scope-mode")));
                },
                onRestoreAllLibraries: desktopSidebarProps.onSelectAllLibrariesOnly ?? desktopSidebarProps.onToggleAllLibraries,
              }}
            />}
            <WorkspaceHeaderContext.Provider value={resultToolbarIntegrated ? {
              actions: <><WorkspaceModeControl expanded={panelExpanded} onToggle={togglePanel}/><button className={`workspace-preview-toggle ${headerProps.showPreviewPane ? "active" : ""}`} title="显示预览窗格" aria-label="显示预览窗格" aria-pressed={headerProps.showPreviewPane} onClick={()=>headerProps.setPreviewOpen(value=>!value)}><PanelRight size={17}/></button></>,
              onMouseDown: startWindowDrag,
              journalNavigation: journalLayout ? { dates: desktopSidebarProps.journalDates, onSelectDate: desktopSidebarProps.onSelectJournalDate } : undefined,
            } : null}><DesktopWorkspace {...workspaceProps}/></WorkspaceHeaderContext.Provider>
          </>}
        </div>
        <FooterStatus {...footerProps} />
        {settingsDialog}
      </DesktopAppEntry>
    );
  }
  return <AppLayoutContent {...props} AppEntry={DesktopAppEntry} Workspace={DesktopWorkspace} />;
}

export function MobileAppLayout(props: AppLayoutProps) {
  return <AppLayoutContent {...props} AppEntry={MobileAppEntry} Workspace={MobileWorkspace} mobile />;
}
