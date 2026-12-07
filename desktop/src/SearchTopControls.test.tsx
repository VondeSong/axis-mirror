// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchDensitySegment, SearchSmartCollectionsBar } from "./SearchTopControls";
import { RecentResultList } from "./RecentResultList";
import { SearchResultsPane } from "./SearchResultsPane";
import { useSidebarLayout } from "./useSidebarLayout";
import { FooterStatus } from "./FooterStatus";
import { PreviewPane } from "./PreviewPane";
import { DesktopSidebar } from "./DesktopSidebar";
import { isInsideKeyboardDialog } from "./AppKeyboardScope";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import type { SmartCollection } from "./SmartCollections";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

async function mount(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(element));
}

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  localStorage.clear();
});

const spaces: LibrarySummary[] = [
  { id: "lib-craft", name: "Main", provider: "craft", connected: true, documentCount: 12, excludedPaths: [] },
];

const sampleCollection: SmartCollection = {
  id: "sc-1",
  name: "线束文档",
  query: "线束",
  libraryIds: null,
  folderId: "",
  folderLabel: "",
  dateFilter: "any",
  sourceFilters: { craft: true, task: true, pdf: true, media: true, attachment: true, reading: true, flashcard: true },
  searchScope: "all",
  createdAt: 1,
  updatedAt: 1,
};

const sampleResult: SearchResult = {
  id: "doc-1",
  entityKey: "craft:lib-craft:doc-1",
  documentId: "doc-1",
  contentType: "document",
  sourceType: "document",
  provider: "craft",
  libraryId: "lib-craft",
  libraryName: "Main",
  spaceId: "lib-craft",
  spaceName: "Main",
  title: "线束接口规范",
  path: "工程/线束",
  snippet: "定义了整车线束连接器的引脚编号、防水等级与装配验收规范。",
  modifiedAt: 1795400000,
  matchTerms: [],
  matchField: "title",
  matchCount: 1,
  subMatches: [],
};

describe("SearchTopControls & empty-query density parity", () => {
  it("renders mutually exclusive 紧凑 | 详情 density controls and dispatches explicit selections", async () => {
    const onChange = vi.fn();
    await mount(<SearchDensitySegment compact={true} onChange={onChange} />);
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label="列表密度"] button'));
    expect(buttons.map((b) => b.textContent)).toEqual(["紧凑", "详情"]);
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1].getAttribute("aria-pressed")).toBe("false");

    await act(async () => buttons[1].click());
    expect(onChange).toHaveBeenCalledWith(false);

    await act(async () => root.render(<SearchDensitySegment compact={false} onChange={onChange} />));
    expect(buttons[0].getAttribute("aria-pressed")).toBe("false");
    expect(buttons[1].getAttribute("aria-pressed")).toBe("true");
    await act(async () => buttons[0].click());
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("applies saved smart collections and supports inline creation without browser prompt", async () => {
    const onApply = vi.fn();
    const onCreate = vi.fn(() => true);
    await mount(
      <SearchSmartCollectionsBar
        smartCollections={[sampleCollection]}
        activeSmartCollectionId=""
        canSave={true}
        defaultDraftName="线束接口"
        spaces={spaces}
        onApply={onApply}
        onCreate={onCreate}
      />,
    );
    const chip = container.querySelector<HTMLButtonElement>(".search-smart-chip")!;
    expect(chip.textContent).toContain("线束文档");
    await act(async () => chip.click());
    expect(onApply).toHaveBeenCalledWith(sampleCollection);

    const saveTrigger = container.querySelector<HTMLButtonElement>(".search-smart-save-trigger")!;
    await act(async () => saveTrigger.click());
    const input = container.querySelector<HTMLInputElement>('input[aria-label="智能集合名称"]')!;
    expect(input.value).toBe("线束接口");
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="保存智能集合"]')!.click());
    expect(onCreate).toHaveBeenCalledWith("线束接口");
  });

  it("renders empty-query compact time-grouped inset rows and switches to floating detail cards with snippet", async () => {
    const noop = () => {};
    const groupProps = {
      recentGroups: [{ key: "today", label: "今天", entries: [{ result: sampleResult, index: 0 }] }],
      selectedIndex: 0,
      isMobileLayout: false,
      semanticRecentDates: false,
      onHoverResult: noop,
      onSelectResult: noop,
      onOpenResult: noop,
      onContextResult: noop,
      onPrepareResultLink: noop,
      onDragResult: noop,
      renderLibraryIcon: () => <span className="library-icon" />,
    };
    await mount(<RecentResultList {...groupProps} compact={true} />);
    expect(container.querySelector(".recent-list-compact .recent-group-items")).not.toBeNull();
    expect(container.querySelector(".recent-item.detail-card")).toBeNull();
    expect(container.querySelector(".recent-detail-snippet")).toBeNull();

    await act(async () => root.render(<RecentResultList {...groupProps} compact={false} />));
    expect(container.querySelector(".recent-list-detail .recent-group-cards")).not.toBeNull();
    expect(container.querySelector(".recent-item.detail-card")).not.toBeNull();
    expect(container.querySelector(".recent-detail-snippet")?.textContent).toContain("整车线束连接器");
  });

  it("hides duplicate in-list density button when controlled by top bar and exposes empty-state filter recovery", async () => {
    const noop = () => {};
    const onResetFilters = vi.fn();
    const onClearScope = vi.fn();
    await mount(
      <SearchResultsPane
        resultLabel="0 篇"
        error=""
        searching={false}
        query="无命中关键词"
        results={[]}
        recentGroups={[]}
        selectedIndex={-1}
        isMobileLayout={false}
        semanticRecentDates={false}
        compact={true}
        onChangeCompact={noop}
        hideDensityToggle={true}
        hideResultLabel={true}
        activeFilterCount={2}
        onResetFilters={onResetFilters}
        scopeLabel="Main"
        onClearScope={onClearScope}
        onHoverResult={noop}
        onSelectResult={noop}
        onOpenResult={noop}
        onPrepareResultLink={noop}
        onDragResult={noop}
        onCopyResultLink={noop}
        onCopyResultMarkdown={noop}
        onCopyResultTitle={noop}
        onCopyResultSummary={noop}
        onRevealResult={noop}
        canRevealResult={() => false}
        renderLibraryIcon={() => null}
      />,
    );
    expect(container.querySelector(".section-label")).toBeNull();
    expect(container.querySelector(".result-density")).toBeNull();
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>(".empty-state-action"));
    expect(buttons.map((b) => b.textContent)).toEqual(["重置筛选条件", "扩大到全部资料库"]);
    await act(async () => buttons[0].click());
    await act(async () => buttons[1].click());
    expect(onResetFilters).toHaveBeenCalledOnce();
    expect(onClearScope).toHaveBeenCalledOnce();
  });

  it("opens the current sidebar for legacy compact settings, and expands focus back to standard", async () => {
    function Harness() {
      const layout = useSidebarLayout("home");
      return (
        <div>
          <output>{layout.mode}</output>
          <button type="button" className="toggle" onClick={layout.togglePanel}>toggle</button>
        </div>
      );
    }

    localStorage.setItem("hub.sidebar.mode", "compact");
    await mount(<Harness />);
    expect(container.querySelector("output")?.textContent).toBe("standard");
    await act(async () => root.unmount());
    container.remove();

    localStorage.setItem("hub.sidebar.mode", "focus");
    await mount(<Harness />);
    expect(container.querySelector("output")?.textContent).toBe("focus");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(container.querySelector("output")?.textContent).toBe("standard");
  });

  it("shows bottom-left sidebar restore button when collapsed in focus mode", async () => {
    const onExpand = vi.fn();
    const onPalette = vi.fn();
    await mount(
      <FooterStatus
        dismissFailedJobs={() => {}}
        dismissingFailedJobs={false}
        indexDetailsOpen={false}
        indexJobTypeLabel={(v) => v}
        indexStatus={null}
        operationStatus={null}
        refreshIndex={() => {}}
        retryFailedJobs={() => {}}
        retryingFailedJobs={false}
        spaces={spaces}
        setIndexDetailsOpen={() => {}}
        setShowConnection={() => {}}
        startWindowDrag={() => {}}
        syncing={false}
        versionLabel="v0.16"
        sidebarCollapsed={true}
        onExpandSidebar={onExpand}
        onOpenCommandPalette={onPalette}
      />,
    );
    const restoreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="展开左侧导航栏"]')!;
    expect(restoreBtn).not.toBeNull();
    expect(restoreBtn.textContent).toContain("侧栏");
    await act(async () => restoreBtn.click());
    expect(onExpand).toHaveBeenCalledOnce();
  });

  it("exposes prototype preview slot controls (locate in library, pin, hit pill, TOC, focus, favorite, more menu) and closes menu on outside click", async () => {
    const onLocate = vi.fn();
    const onPin = vi.fn();
    const onFocus = vi.fn();
    const onCopy = vi.fn();
    const onOpen = vi.fn();
    const onNavigateHistory = vi.fn();
    await mount(
      <PreviewPane
        selected={sampleResult}
        canGoBack={true}
        canGoForward={false}
        previewPinned={false}
        onNavigatePreviewHistory={onNavigateHistory}
        onTogglePreviewPinned={onPin}
        onLocateInLibrary={onLocate}
        selectedMatchTerms={[]}
        previewMatchCount={3}
        previewMatchIndex={0}
        copiedResultId=""
        spaces={spaces}
        pdfPreview={null}
        ocrImagePreview={null}
        previewLoading={false}
        previewMarkdown="# 标题\n\n## 小节一\n\n正文内容"
        renderedPreviewMarkdown={<div className="preview-document"><h1>标题</h1><h2>小节一</h2><p>正文内容</p></div>}
        onOpenLink={() => {}}
        previewCard={{ current: null }}
        startWindowDrag={() => {}}
        onCloseMobilePreview={() => {}}
        setPdfPreviewPage={() => {}}
        navigatePreviewMatch={() => {}}
        copySelectedLink={onCopy}
        openSelectedResult={onOpen}
        providerName={() => "Craft"}
        isFavorite={false}
        onToggleFavorite={() => undefined}
        previewFocusMode={false}
        onTogglePreviewFocus={onFocus}
      />,
    );

    expect(container.querySelector(".preview-pane.preview-unified-bar")).not.toBeNull();
    expect(container.querySelector(".preview-path")?.getAttribute("title")).toBe("Main / 工程/线束");
    expect(container.querySelector(".preview-match-pill .match-counter")?.textContent).toBe("1/3");

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="在资料库层级中打开"]')!.click());
    expect(onLocate).toHaveBeenCalledWith(sampleResult);

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="固定预览"]')!.click());
    expect(onPin).toHaveBeenCalledOnce();

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="全宽专注阅读"]')!.click());
    expect(onFocus).toHaveBeenCalledOnce();

    const menu = container.querySelector<HTMLDetailsElement>(".preview-more-menu")!;
    menu.open = true;
    await act(async () => container.querySelector<HTMLButtonElement>(".preview-more-menu .preview-copy-action")!.click());
    expect(onCopy).toHaveBeenCalledOnce();
    expect(menu.open).toBe(false);

    menu.open = true;
    await act(async () => {
      document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(menu.open).toBe(false);
  });

  it("clears an active smart collection when clicked again", async () => {
    const onApply = vi.fn();
    const onClearActive = vi.fn();
    await mount(
      <SearchSmartCollectionsBar
        smartCollections={[sampleCollection]}
        activeSmartCollectionId={sampleCollection.id}
        canSave={false}
        defaultDraftName=""
        spaces={spaces}
        onApply={onApply}
        onClearActive={onClearActive}
        onCreate={() => true}
      />,
    );
    const chip = container.querySelector<HTMLButtonElement>(".search-smart-chip.active")!;
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    await act(async () => chip.click());
    expect(onClearActive).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("supports desktop Favorites local filter, sort with preserved indices, scope telemetry, global-search fallback, and undo removal", async () => {
    const olderPage: SearchResult = { ...sampleResult, id: "fav-old", entityKey: "fav-old", title: "早期结构规范", modifiedAt: 1700000000, favoriteKind: "page" };
    const newerPage: SearchResult = { ...sampleResult, id: "fav-new", entityKey: "fav-new", title: "最新电气定义", modifiedAt: 1800000000, favoriteKind: "page" };
    const snippetItem: SearchResult = { ...sampleResult, id: "fav-snip", entityKey: "fav-snip", title: "线束摘录", snippet: "防水等级 IP67", modifiedAt: 1750000000, favoriteKind: "snippet" };
    const hiddenOtherLib: SearchResult = { ...sampleResult, id: "fav-other", entityKey: "fav-other", libraryId: "lib-obs", libraryName: "Vault", title: "未选库收藏", favoriteKind: "page" };
    const inScope = [olderPage, newerPage, snippetItem];
    const allFavs = [...inScope, hiddenOtherLib];
    const onSelectResult = vi.fn();
    const onToggleFavorite = vi.fn();
    const onClearScope = vi.fn();
    const onSearchGlobally = vi.fn();
    const noop = () => {};

    await mount(
      <SearchResultsPane
        resultLabel="收藏 · 3"
        error=""
        searching={false}
        query=""
        results={inScope}
        recentGroups={[{ key: "fav", label: "", entries: inScope.map((result, index) => ({ result, index })) }]}
        selectedIndex={0}
        isMobileLayout={false}
        semanticRecentDates={false}
        collectionView="favorites"
        favoriteFilter="all"
        allFavorites={allFavs}
        favoritesPreview={<div className="mock-favorites-preview">预览内容</div>}
        tagLibraries={[...spaces, { id: "lib-obs", name: "Vault", provider: "obsidian", connected: true, documentCount: 5, excludedPaths: [] }]}
        selectedTagLibraryIds={["lib-craft"]}
        scopeLabel="Main · Craft"
        onClearScope={onClearScope}
        onToggleFavorite={onToggleFavorite}
        onSearchGlobally={onSearchGlobally}
        onHoverResult={noop}
        onSelectResult={onSelectResult}
        onOpenResult={noop}
        onPrepareResultLink={noop}
        onDragResult={noop}
        onCopyResultLink={noop}
        onCopyResultMarkdown={noop}
        onCopyResultTitle={noop}
        onCopyResultSummary={noop}
        onRevealResult={noop}
        canRevealResult={() => false}
        renderLibraryIcon={() => null}
      />,
    );

    // Per-kind counts + quota + cross-source scope banner
    expect(container.querySelector(".favorites-quota-pill")?.textContent).toBe("4 / 200");
    expect(container.querySelector(".favorites-scope-banner")?.textContent).toContain("其余 1 项位于未选资料库");
    await act(async () => container.querySelector<HTMLButtonElement>(".favorites-scope-banner button")!.click());
    expect(onClearScope).toHaveBeenCalledOnce();

    const sourceSelect = container.querySelector<HTMLSelectElement>(".favorites-compact-source select")!;
    await act(async () => {
      sourceSelect.focus();
      sourceSelect.value = "lib-obs";
      sourceSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(isInsideKeyboardDialog(document.body)).toBe(true);
    expect(container.querySelector(".favorites-header-count")?.textContent).toBe("0");
    expect(container.querySelector(".favorites-toolbar-wrap .fav-kind-count")?.textContent).toBe("0");
    expect(container.querySelector(".favorites-split-stage")?.classList.contains("is-empty")).toBe(true);
    expect(container.querySelector(".favorites-split-stage")?.classList.contains("has-preview")).toBe(false);
    expect(container.querySelector(".mock-favorites-preview")).toBeNull();
    expect(container.querySelector(".empty-state strong")?.textContent).toContain("Vault");
    const resetFavorites = Array.from(container.querySelectorAll<HTMLButtonElement>(".empty-state-action"))
      .find((button) => button.textContent === "重置筛选")!;
    await act(async () => { sourceSelect.blur(); resetFavorites.click(); });
    expect(isInsideKeyboardDialog(document.body)).toBe(false);
    expect(sourceSelect.value).toBe("all");
    expect(container.querySelector(".favorites-split-stage")?.classList.contains("is-empty")).toBe(false);
    expect(container.querySelector(".favorites-split-stage")?.classList.contains("has-preview")).toBe(true);
    expect(container.querySelector(".mock-favorites-preview")).toBeTruthy();
    expect(container.querySelectorAll(".recent-row")).toHaveLength(3);

    // Sort by modified date: newerPage (original index 1) moves to top and preserves index 1 on click
    await act(async () => container.querySelector<HTMLButtonElement>(".favorites-sort-btn")!.click());
    expect(container.querySelector(".favorites-sort-btn")?.textContent).toContain("最近更新");
    const sortedRows = container.querySelectorAll<HTMLButtonElement>(".recent-row");
    expect(sortedRows[0].textContent).toContain("最新电气定义");
    await act(async () => sortedRows[0].click());
    expect(onSelectResult).toHaveBeenCalledWith(1);

    // Local filter: filters locally and preserves original index 2 for snippetItem
    const filterInput = container.querySelector<HTMLInputElement>('input[aria-label="在收藏中筛选"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filterInput, "IP67");
      filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelectorAll(".recent-row")).toHaveLength(1);
    await act(async () => container.querySelector<HTMLButtonElement>(".recent-row")!.click());
    expect(onSelectResult).toHaveBeenLastCalledWith(2);

    // Removing favorite triggers undo banner and restores exact item
    await act(async () => container.querySelector<HTMLButtonElement>(".result-favorite-toggle")!.click());
    expect(onToggleFavorite).toHaveBeenCalledWith(snippetItem);
    expect(container.querySelector(".favorites-undo-banner")?.textContent).toContain("线束摘录");
    await act(async () => container.querySelector<HTMLButtonElement>(".favorites-undo-btn")!.click());
    expect(onToggleFavorite).toHaveBeenCalledTimes(2);
    expect(container.querySelector(".favorites-undo-banner")).toBeNull();

    // Unmatched local filter exposes global search jump
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filterInput, "不存在的词");
      filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector(".empty-state")?.textContent).toContain("不存在的词");
    await act(async () => container.querySelector<HTMLButtonElement>(".empty-state-action.primary")!.click());
    expect(onSearchGlobally).toHaveBeenCalledWith("不存在的词");
  });

  it("separates library browsing from scope selection, keeps row order stable, and restores menu trigger focus", async () => {
    const onToggleLibrary = vi.fn();
    const onSelectLibraryOnly = vi.fn();
    const onSelectAllLibrariesOnly = vi.fn();
    const onOpenPinnedLibrary = vi.fn();
    const noop = () => {};
    await mount(
      <DesktopSidebar
        activeView="home"
        smartCollections={[]}
        activeSmartCollectionId=""
        currentSearchCanBeSaved={false}
        spaces={[...spaces, { ...spaces[0], id: "lib-archive", name: "Archive" }]}
        selectedLibraryIds={["lib-archive"]}
        renderLibraryIcon={() => <span />}
        onSelectView={noop}
        onToggleLibrary={onToggleLibrary}
        onToggleAllLibraries={noop}
        onSelectLibraryOnly={onSelectLibraryOnly}
        onSelectAllLibrariesOnly={onSelectAllLibrariesOnly}
        onManageLibraries={noop}
        onOpenPinnedLibrary={onOpenPinnedLibrary}
        favoriteCount={0}
        taskOpenCount={0}
        journalCount={0}
        journalDates={[]}
        selectedJournalDate=""
        onSelectJournalDate={noop}
        historyCount={0}
        flashcardDueCount={0}
        tags={[]}
        selectedTag=""
        tagOverviewMode="all"
        favoriteTags={[]}
        recentTags={[]}
        customTagGroups={[]}
        tagProperties={{}}
        tagsLoading={false}
        onSelectTagsOverview={noop}
        onSelectCleanupTags={noop}
        onSelectTag={noop}
        onToggleFavoriteTag={noop}
        onCreateTagGroup={noop}
        onDeleteTagGroup={noop}
        onAssignTagToGroup={noop}
        onCreateSmartCollection={() => true}
        onApplySmartCollection={noop}
        onRenameSmartCollection={() => true}
        onDeleteSmartCollection={noop}
        onCollapse={noop}
      />,
    );
    const libraryRows = [...container.querySelectorAll<HTMLDivElement>(".sidebar-library-row")];
    expect(libraryRows.map((row) => row.querySelector(".sidebar-library-name")?.textContent)).toEqual(["Main", "Archive"]);
    expect(libraryRows.map((row) => row.classList.contains("selected"))).toEqual([false, true]);
    expect(container.querySelector(".lib-scope-pill-main")?.textContent).toBe("1/2");

    // Single click opens library space directly
    const openMain = libraryRows[0].querySelector<HTMLButtonElement>(".sidebar-library-open")!;
    await act(async () => openMain.click());
    expect(onOpenPinnedLibrary).toHaveBeenCalledWith("lib-craft");
    expect(onToggleLibrary).not.toHaveBeenCalled();

    // Alt+click solos a library; Ctrl+click toggles multi-select
    await act(async () => openMain.dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true })));
    expect(onSelectLibraryOnly).toHaveBeenCalledWith("lib-craft");
    await act(async () => openMain.dispatchEvent(new MouseEvent("click", { ctrlKey: true, bubbles: true })));
    expect(onToggleLibrary).toHaveBeenCalledWith("lib-craft");

    // Hover dock '+' includes excluded library without leaving current view
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="将 Main 纳入搜索范围"]')!.click());
    expect(onToggleLibrary).toHaveBeenCalledTimes(2);
    expect(onOpenPinnedLibrary).toHaveBeenCalledTimes(1);

    // Clicking 1/2 pill opens Scope Multi-Select Card; Escape closes it
    await act(async () => container.querySelector<HTMLButtonElement>(".lib-scope-pill-main")!.click());
    expect(container.querySelector(".lib-scope-card")).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="勾选 Main 纳入范围"]')!.click());
    expect(onToggleLibrary).toHaveBeenCalledTimes(3);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(container.querySelector(".lib-scope-card")).toBeNull();

    // Clicking '×' on scope pill restores all libraries
    await act(async () => container.querySelector<HTMLButtonElement>(".lib-scope-pill-clear")!.click());
    expect(onSelectAllLibrariesOnly).toHaveBeenCalledTimes(1);

    const menuTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="更多资料库操作"]')!;
    await act(async () => menuTrigger.click());
    const menuItem = container.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(isInsideKeyboardDialog(document.body)).toBe(true);
    await act(async () => {
      menuItem.focus();
      menuItem.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(isInsideKeyboardDialog(document.body)).toBe(false);
    expect(document.activeElement).toBe(menuTrigger);
  });

  it("matches prototype 8-item NAV_ITEMS order, labels, badges/shortcuts, and keeps libraries + full history reachable", async () => {
    const onSelectView = vi.fn();
    const noop = () => {};
    await mount(
      <DesktopSidebar
        activeView="home"
        smartCollections={[]}
        activeSmartCollectionId=""
        currentSearchCanBeSaved={false}
        spaces={spaces}
        selectedLibraryIds={null}
        renderLibraryIcon={() => <span />}
        onSelectView={onSelectView}
        onToggleLibrary={noop}
        onToggleAllLibraries={noop}
        onManageLibraries={noop}
        favoriteCount={12}
        taskOpenCount={5}
        journalCount={9}
        journalDates={[]}
        selectedJournalDate=""
        onSelectJournalDate={noop}
        historyCount={7}
        flashcardDueCount={4}
        tags={[{ name: "线束", normalizedName: "线束", count: 3 }]}
        selectedTag=""
        tagOverviewMode="all"
        favoriteTags={[]}
        recentTags={[]}
        customTagGroups={[]}
        tagProperties={{}}
        tagsLoading={false}
        onSelectTagsOverview={noop}
        onSelectCleanupTags={noop}
        onSelectTag={noop}
        onToggleFavoriteTag={noop}
        onCreateTagGroup={noop}
        onDeleteTagGroup={noop}
        onAssignTagToGroup={noop}
        onCreateSmartCollection={() => true}
        onApplySmartCollection={noop}
        onRenameSmartCollection={() => true}
        onDeleteSmartCollection={noop}
        onCollapse={noop}
      />,
    );

    const navButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".sidebar-primary-nav > button"));
    expect(navButtons.map((b) => b.dataset.nav)).toEqual([
      "home", "favorites", "collections", "tasks", "journals", "flashcards", "insights", "tags",
    ]);
    expect(navButtons.map((b) => b.querySelector("span")?.textContent)).toEqual([
      "搜索与全部", "收藏", "稍后阅读", "任务", "每日日志", "闪卡复习", "洞察", "标签",
    ]);

    expect(navButtons.every((button) => !button.querySelector("kbd"))).toBe(true);
    expect(navButtons[1].querySelector(".sidebar-nav-badge")?.textContent).toBe("12");
    expect(navButtons[3].querySelector(".sidebar-nav-badge")?.textContent).toBe("5");
    expect(navButtons[5].querySelector(".sidebar-nav-badge")?.textContent).toBe("4");
    expect(navButtons[7].querySelector(".sidebar-nav-badge")?.textContent).toBe("1");

    // Libraries browse (via ··· menu) and full history remain reachable in their respective sections.
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="更多资料库操作"]')!.click());
    await act(async () => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((btn) => btn.textContent?.includes("浏览资料库目录"))!.click());
    expect(onSelectView).toHaveBeenCalledWith("libraries");

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="查看完整最近浏览"]')!.click());
    expect(onSelectView).toHaveBeenCalledWith("history");
  });

  it("opens right-click context menu on a library row and dispatches solo / browse actions", async () => {
    const onOpenPinnedLibrary = vi.fn();
    const onSelectLibraryOnly = vi.fn();
    const onManageLibraries = vi.fn();
    const noop = () => {};
    await mount(
      <DesktopSidebar
        activeView="home"
        smartCollections={[]}
        activeSmartCollectionId=""
        currentSearchCanBeSaved={false}
        spaces={[...spaces, { ...spaces[0], id: "lib-archive", name: "Archive" }]}
        selectedLibraryIds={null}
        renderLibraryIcon={() => <span />}
        onSelectView={noop}
        onToggleLibrary={noop}
        onToggleAllLibraries={noop}
        onSelectLibraryOnly={onSelectLibraryOnly}
        onManageLibraries={onManageLibraries}
        onOpenPinnedLibrary={onOpenPinnedLibrary}
        favoriteCount={0}
        taskOpenCount={0}
        journalCount={0}
        journalDates={[]}
        selectedJournalDate=""
        onSelectJournalDate={noop}
        historyCount={0}
        flashcardDueCount={0}
        tags={[]}
        selectedTag=""
        tagOverviewMode="all"
        favoriteTags={[]}
        recentTags={[]}
        customTagGroups={[]}
        tagProperties={{}}
        tagsLoading={false}
        onSelectTagsOverview={noop}
        onSelectCleanupTags={noop}
        onSelectTag={noop}
        onToggleFavoriteTag={noop}
        onCreateTagGroup={noop}
        onDeleteTagGroup={noop}
        onAssignTagToGroup={noop}
        onCreateSmartCollection={() => true}
        onApplySmartCollection={noop}
        onRenameSmartCollection={() => true}
        onDeleteSmartCollection={noop}
        onCollapse={noop}
      />,
    );

    const row = container.querySelectorAll<HTMLDivElement>(".sidebar-library-row")[1];
    await act(async () => {
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 220 }));
    });
    const ctxMenu = document.body.querySelector<HTMLElement>(".lib-context-menu");
    expect(ctxMenu).not.toBeNull();
    expect(ctxMenu?.textContent).toContain("Archive");

    const soloBtn = Array.from(ctxMenu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((btn) => btn.textContent?.includes("仅筛选此资料库"))!;
    await act(async () => soloBtn.click());
    expect(onSelectLibraryOnly).toHaveBeenCalledWith("lib-archive");
    expect(document.body.querySelector(".lib-context-menu")).toBeNull();
  });
});
