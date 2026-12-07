// @vitest-environment jsdom

import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { LibraryBrowse } from "./LibraryBrowse";
import { PreviewPane, type PreviewPaneProps } from "./PreviewPane";
import { runtimeCapabilities } from "./RuntimePlatform";
import { TaskWorkspace } from "./TaskWorkspace";
import { UnifiedTaskProvider } from "./UnifiedTaskData";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import type { UnifiedTask } from "./TaskWorkspacePresentation";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

const containers: HTMLElement[] = [];

afterEach(() => {
  containers.splice(0).forEach((container) => container.remove());
  window.localStorage.clear();
  vi.clearAllMocks();
});

function baseResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: "doc-1",
    entityKey: "craft:doc-1",
    documentId: "doc-1",
    blockId: "doc-1",
    contentType: "document",
    sourceType: "craft_page",
    provider: "craft",
    libraryId: "lib-car",
    libraryName: "Car",
    spaceId: "lib-car",
    spaceName: "Car",
    title: "测试页面",
    documentTitle: "测试页面",
    path: "Car/测试页面",
    snippet: "",
    matchTerms: [],
    matchField: "title",
    matchCount: 0,
    subMatches: [],
    ...overrides,
  };
}

function basePreviewProps(overrides: Partial<PreviewPaneProps> = {}): PreviewPaneProps {
  return {
    selected: baseResult(),
    canGoBack: false,
    canGoForward: false,
    previewPinned: false,
    onNavigatePreviewHistory: () => undefined,
    onTogglePreviewPinned: () => undefined,
    selectedMatchTerms: [],
    previewMatchCount: 0,
    previewMatchIndex: 0,
    copiedResultId: "",
    spaces: [],
    pdfPreview: null,
    ocrImagePreview: null,
    previewLoading: false,
    renderedPreviewMarkdown: <p>测试正文</p>,
    onOpenLink: () => undefined,
    previewCard: createRef<HTMLElement>(),
    startWindowDrag: () => undefined,
    onCloseMobilePreview: () => undefined,
    setPdfPreviewPage: () => undefined,
    navigatePreviewMatch: () => undefined,
    copySelectedLink: () => undefined,
    openSelectedResult: () => undefined,
    providerName: (provider) => provider === "hub" ? "Hub" : "Craft",
    ...overrides,
  };
}

describe("Phase 1 preview & split integration", () => {
  it("keeps the library toolbar and return button outside the scrolling paper", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    containers.push(container);
    const root = createRoot(container);
    const previewCard = createRef<HTMLElement>();
    const props = basePreviewProps({ libraryLayout: true, previewCard });
    await act(async () => root.render(<PreviewPane {...props} />));

    const scroll = container.querySelector<HTMLDivElement>(".preview-library-scroll")!;
    const heading = container.querySelector(".preview-heading");
    expect(scroll.previousElementSibling).toBe(heading);
    expect(scroll.firstElementChild).toBe(previewCard.current);
    expect(previewCard.current?.querySelector(".preview-content p")?.textContent).toBe("测试正文");

    const scrollTo = vi.fn();
    Object.defineProperties(scroll, {
      scrollTop: { value: 300, writable: true },
      clientHeight: { value: 500 },
      scrollHeight: { value: 1600 },
      scrollTo: { value: scrollTo },
    });
    await act(async () => scroll.dispatchEvent(new Event("scroll")));
    const topButton = container.querySelector<HTMLButtonElement>(".preview-scroll-top")!;
    expect(topButton.parentElement).toBe(scroll.parentElement);
    await act(async () => topButton.click());
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });

    await act(async () => root.render(<PreviewPane {...props} selected={baseResult({ id: "doc-2" })} />));
    expect(scroll.scrollTop).toBe(0);
    await act(async () => root.unmount());
  });

  it("merges moreMenuItems with wide-text toggle into one menu and hides hub favorites", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    containers.push(container);
    const root = createRoot(container);

    const onToggleFavorite = vi.fn();
    const onTogglePreviewFocus = vi.fn();
    await act(async () =>
      root.render(
        <PreviewPane
          {...basePreviewProps({
            onToggleFavorite,
            onTogglePreviewFocus,
            moreMenuItems: <button type="button" className="danger">保留 Craft，移除滴答</button>,
          })}
        />,
      ),
    );

    // Exactly one overflow menu combining custom task action + wide-text toggle
    const menus = container.querySelectorAll(".preview-more-menu");
    expect(menus).toHaveLength(1);
    expect(menus[0].textContent).toContain("保留 Craft，移除滴答");
    expect(menus[0].textContent).toContain("宽松行宽");
    expect(container.querySelector(".preview-favorite-btn")).not.toBeNull();
    expect(container.querySelector(".preview-focus-btn")).not.toBeNull();

    // Hub items must not show external-library page favorite star
    await act(async () =>
      root.render(
        <PreviewPane
          {...basePreviewProps({
            selected: baseResult({
              provider: "hub",
              contentType: "reading",
              libraryId: "@hub:reading",
              spaceId: "@hub:reading",
            }),
            onToggleFavorite,
            onTogglePreviewFocus,
          })}
        />,
      ),
    );
    expect(container.querySelector(".preview-favorite-btn")).toBeNull();
    expect(container.querySelector(".preview-focus-btn")).not.toBeNull();

    await act(async () => root.unmount());
  });

  it("renders resizable reader split and focus-mode Escape exit in LibraryBrowse", async () => {
    vi.mocked(invoke).mockResolvedValue({ folders: [], documents: [], craftLocationsSynced: true });
    const container = document.createElement("div");
    document.body.appendChild(container);
    containers.push(container);
    const root = createRoot(container);

    const space: LibrarySummary = {
      id: "lib-car",
      provider: "craft",
      name: "Car",
      connected: true,
      documentCount: 12,
      excludedPaths: [],
    };
    const onExitFocusMode = vi.fn();
    const selected = baseResult();

    await act(async () =>
      root.render(
        <LibraryBrowse
          libraries={[space]}
          position={{ libraryId: "lib-car", folderId: "" }}
          onPosition={() => undefined}
          selected={selected}
          onPreview={() => undefined}
          onClosePreview={() => undefined}
          focusMode
          onExitFocusMode={onExitFocusMode}
          preview={<div>mock preview</div>}
        />,
      ),
    );

    const browser = container.querySelector<HTMLDivElement>(".library-browser")!;
    expect(browser.classList.contains("library-focus-mode")).toBe(true);

    const resizer = container.querySelector<HTMLDivElement>(".library-reader-resizer")!;
    const libraryBody = container.querySelector<HTMLDivElement>(".library-browser-body")!;
    libraryBody.getBoundingClientRect = () => ({
      left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, x: 0, y: 0, toJSON: () => ({}),
    });
    resizer.getBoundingClientRect = () => ({
      left: 300, top: 0, right: 305, bottom: 700, width: 5, height: 700, x: 300, y: 0, toJSON: () => ({}),
    });
    expect(resizer).not.toBeNull();
    expect(resizer.getAttribute("aria-valuenow")).toBe("70");

    // Drag from the divider's trailing edge, reserving its 5px hit area.
    await act(async () => {
      resizer.dispatchEvent(new MouseEvent("pointerdown", { clientX: 302, bubbles: true }));
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 382, bubbles: true }));
      window.dispatchEvent(new MouseEvent("pointerup", { clientX: 382, bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("62");
    expect(window.localStorage.getItem("hub.library-browse.reader-percent.v1")).toBe("61.5");

    // Off-center single click inside the 6px hit zone must NOT shift width
    resizer.getBoundingClientRect = () => ({
      left: 374, top: 0, right: 380, bottom: 700, width: 6, height: 700, x: 374, y: 0, toJSON: () => ({}),
    });
    await act(async () => {
      resizer.dispatchEvent(new MouseEvent("pointerdown", { clientX: 375, bubbles: true }));
      window.dispatchEvent(new MouseEvent("pointerup", { clientX: 375, bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("62");
    expect(window.localStorage.getItem("hub.library-browse.reader-percent.v1")).toBe("61.5");

    // Off-center double click resets the balance to the prototype default.
    await act(async () => {
      resizer.dispatchEvent(new MouseEvent("pointerdown", { clientX: 375, bubbles: true }));
      window.dispatchEvent(new MouseEvent("pointerup", { clientX: 375, bubbles: true }));
      resizer.dispatchEvent(new MouseEvent("dblclick", { clientX: 375, bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("70");
    expect(window.localStorage.getItem("hub.library-browse.reader-percent.v1")).toBe("70");

    await act(async () => {
      resizer.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("72");
    expect(window.localStorage.getItem("hub.library-browse.reader-percent.v1")).toBe("72");

    await act(async () => {
      resizer.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("70");

    await act(async () => {
      browser.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onExitFocusMode).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
  });

  it("wires task preview favorites, focus mode, merged more menu, and split resizer", async () => {
    const linkedTask: UnifiedTask = {
      id: "craft:task-1",
      provider: "craft",
      libraryId: "lib-car",
      libraryName: "Car",
      sourceId: "block-1",
      documentId: "doc-task-1",
      documentTitle: "底盘试装",
      path: "Car/底盘试装",
      title: "核对卡扣顺序",
      status: "open",
      completed: false,
      isAllDay: true,
      parentTaskId: "",
      parentPageId: "doc-task-1",
      depth: 0,
      isProject: false,
      linkedProviders: ["craft", "dida365"],
      syncState: "linked",
    };

    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "list_unified_tasks") {
        return {
          tasks: [linkedTask],
          syncReviews: [],
          total: 1,
          open: 1,
          completed: 0,
          craft: 1,
          dida365: 0,
          obsidian: 0,
          linked: 1,
        };
      }
      if (command === "local_document") {
        return "# 底盘试装\n\n## 卡扣检查\n\n核对左前门卡扣顺序。";
      }
      return undefined;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    containers.push(container);
    const root = createRoot(container);
    const onToggleFavorite = vi.fn(() => "added" as const);
    const onToggleSnippetFavorite = vi.fn(() => "added" as const);

    await act(async () =>
      root.render(
        <UnifiedTaskProvider dataVersion="phase1-test">
          <TaskWorkspace
            desktopSidebarVisible
            favoriteIds={new Set()}
            snippetFavoriteIds={new Set()}
            onToggleFavorite={onToggleFavorite}
            onToggleSnippetFavorite={onToggleSnippetFavorite}
          />
        </UnifiedTaskProvider>,
      ),
    );

    const openScopeBtn = Array.from(container.querySelectorAll<HTMLButtonElement>(".task-status-segment button")).find((b) =>
      b.textContent?.includes("全部待办"),
    );
    if (openScopeBtn) await act(async () => openScopeBtn.click());

    const row = container.querySelector<HTMLElement>(".task-row")!;
    expect(row).not.toBeNull();
    await act(async () => row.click());

    // Resizer supports real drag, ignores off-center single click, and resets on off-center double click
    const taskBody = container.querySelector<HTMLDivElement>(".task-workspace-body")!;
    const resizer = container.querySelector<HTMLDivElement>(".task-workspace-body > .pane-resizer")!;
    taskBody.getBoundingClientRect = () => ({
      left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, x: 0, y: 0, toJSON: () => ({}),
    });
    resizer.getBoundingClientRect = () => ({
      left: 554, top: 0, right: 560, bottom: 700, width: 6, height: 700, x: 554, y: 0, toJSON: () => ({}),
    });
    expect(resizer).not.toBeNull();
    expect(resizer.getAttribute("aria-valuenow")).toBe("44");

    await act(async () => {
      resizer.dispatchEvent(new MouseEvent("pointerdown", { clientX: 555, bubbles: true }));
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 455, bubbles: true }));
      window.dispatchEvent(new MouseEvent("pointerup", { clientX: 455, bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("54");
    expect(window.localStorage.getItem("hub.tasks.preview-percent.v1")).toBe("54");

    // Off-center single click does not alter width
    resizer.getBoundingClientRect = () => ({
      left: 454, top: 0, right: 460, bottom: 700, width: 6, height: 700, x: 454, y: 0, toJSON: () => ({}),
    });
    await act(async () => {
      resizer.dispatchEvent(new MouseEvent("pointerdown", { clientX: 455, bubbles: true }));
      window.dispatchEvent(new MouseEvent("pointerup", { clientX: 455, bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("54");

    // Off-center double click resets to 44%
    await act(async () => {
      resizer.dispatchEvent(new MouseEvent("pointerdown", { clientX: 455, bubbles: true }));
      window.dispatchEvent(new MouseEvent("pointerup", { clientX: 455, bubbles: true }));
      resizer.dispatchEvent(new MouseEvent("dblclick", { clientX: 455, bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("44");

    await act(async () => {
      resizer.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("46");
    expect(window.localStorage.getItem("hub.tasks.preview-percent.v1")).toBe("46");
    await act(async () => {
      resizer.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(resizer.getAttribute("aria-valuenow")).toBe("44");

    const moreMenus = container.querySelectorAll(".task-preview-menu-host .preview-more-menu");
    expect(moreMenus).toHaveLength(1);
    expect(moreMenus[0].textContent).toContain("保留 Craft，移除滴答");
    expect(moreMenus[0].textContent).toContain("宽松行宽");
    const moreButtons = [...moreMenus[0].querySelectorAll<HTMLButtonElement>("button")];
    const favorite = moreButtons.find(button => button.textContent?.trim() === "收藏本页")!;
    expect(favorite).toBeDefined();
    await act(async () => favorite.click());
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);

    // Focus mode toggles on click and exits on Escape
    const focusBtn = moreButtons.find(button => button.textContent?.trim() === "全宽专注阅读")!;
    await act(async () => focusBtn.click());
    const body = container.querySelector<HTMLDivElement>(".task-workspace-body")!;
    expect(body.classList.contains("task-focus-mode")).toBe(true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(body.classList.contains("task-focus-mode")).toBe(false);

    await act(async () => root.unmount());
  });

  it("collapses search workspace grid to single track and centers focus-mode paper across all four workspaces", async () => {
    const fsSpec = "node:fs";
    const { existsSync, readFileSync } = await import(/* @vite-ignore */ fsSpec) as {
      existsSync: (path: string) => boolean;
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssPath = existsSync("src/BaseWhiteTheme.css")
      ? "src/BaseWhiteTheme.css"
      : "desktop/src/BaseWhiteTheme.css";
    const baseWhiteCss = readFileSync(cssPath, "utf8");
    expect(baseWhiteCss).toContain(".workspace.with-preview.preview-focus-mode");
    expect(baseWhiteCss).toContain(".unified-shell .workspace.with-preview.preview-focus-mode");
    expect(baseWhiteCss).toContain(".workspace.with-preview.preview-focus-mode:has(.agent-panel:not([hidden]))");
    expect(baseWhiteCss).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(baseWhiteCss).toContain("grid-column: 1 / -1;");
    expect(baseWhiteCss).toContain(".collections-workspace .collection-body.reading-focus-mode > .collection-detail.preview-pane:not(:has(> .agent-panel:not([hidden]))) > .preview-card");
    expect(baseWhiteCss).toContain(".task-workspace-body.task-focus-mode > .task-preview-pane:not(:has(> .agent-panel:not([hidden]))) > .preview-card");
    expect(baseWhiteCss).toContain(".library-browser.library-focus-mode .library-browser-reader > .preview-pane:not(:has(> .agent-panel:not([hidden]))) > .preview-card");
    expect(baseWhiteCss).toContain(".library-browser-body.library-browser-reading:not(:has(> .library-browser-reader[hidden])) > .library-browser-reader");
    expect(baseWhiteCss).toContain("margin-inline: auto;");
    // TOC popover & LibraryBrowse preview-actions overflow/button specificity checks
    expect(baseWhiteCss).toContain("overflow: visible;");
    expect(baseWhiteCss).toContain(".preview-actions .preview-toc-wrap > button.preview-toc-trigger.active");
    expect(baseWhiteCss).toContain(".desktop-app-shell .preview-actions .preview-toc-popover button.preview-toc-item");
    expect(baseWhiteCss).toContain("display: block;");
    expect(baseWhiteCss).toContain("text-overflow: ellipsis;");
    expect(baseWhiteCss).toContain("white-space: nowrap;");
    expect(baseWhiteCss).toContain(".preview-toc-popover button.preview-toc-item.level-2");
    expect(baseWhiteCss).toContain(".preview-toc-popover button.preview-toc-item.level-3");
    expect(baseWhiteCss).toContain(".desktop-app-shell .library-browser-reader .preview-actions .preview-more-menu > div button");
  });
});


it.each([{}, { favoritesLayout: true }, { libraryLayout: true }])("opens the local Obsidian note only from its Windows preview title %j", async layout => {
  const original = { ...runtimeCapabilities };
  Object.assign(runtimeCapabilities, { platform: "windows", desktop: true, mobile: false, localVault: true });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const selected = baseResult({
    provider: "obsidian", sourceType: "obsidian_markdown", contentType: "markdown_section",
    libraryId: "vault-id", documentId: "file-id", id: "search-hit", blockId: "matched-paragraph",
  });
  const openSelectedResult = vi.fn();
  const launchCalls = () => vi.mocked(invoke).mock.calls.filter(([name]) => name === "open_obsidian_in_axis_editor");
  try {
    const props = basePreviewProps({ ...layout, selected, openSelectedResult,
      renderedPreviewMarkdown: <div className="preview-document-obsidian"><p>原件正文</p></div>,
    });
    await act(async () => root.render(<PreviewPane {...props} />));
    const paragraph = host.querySelector<HTMLElement>(".preview-document-obsidian p")!;
    await act(async () => { host.querySelector<HTMLElement>(".preview-title-row h1")!.click(); paragraph.click(); });
    expect(host.querySelector("dialog,[contenteditable=true],textarea")).toBeNull();
    expect(launchCalls()).toEqual([]);
    expect(openSelectedResult).not.toHaveBeenCalled();
    const launch = host.querySelector<HTMLButtonElement>('.preview-title-row [aria-label="在 Axis Editor 中编辑"]')!;
    await act(async () => launch.click());
    expect(launchCalls()).toEqual([["open_obsidian_in_axis_editor", { libraryId: "vault-id", documentId: "file-id" }]]);
    expect(paragraph.isConnected).toBe(true);
    expect(host.querySelector("dialog,[contenteditable=true],textarea")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    Object.assign(runtimeCapabilities, original);
  }
});

it("reads an Obsidian note on Android without a Windows editor action", async () => {
  const original = { ...runtimeCapabilities };
  Object.assign(runtimeCapabilities, { platform: "android", desktop: false, mobile: true, localVault: false });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<PreviewPane {...basePreviewProps({
      selected: baseResult({ provider: "obsidian", sourceType: "obsidian_markdown" }),
    })} />));
    const paragraph = host.querySelector<HTMLElement>(".preview-content p")!;
    expect(paragraph.textContent).toBe("测试正文");
    await act(async () => paragraph.click());
    expect(host.querySelector('[aria-label="在 Axis Editor 中编辑"],dialog,[contenteditable=true],textarea')).toBeNull();
    expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "open_obsidian_in_axis_editor")).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    Object.assign(runtimeCapabilities, original);
  }
});

it.each([{}, { favoritesLayout: true }, { libraryLayout: true }])("opens the selected Craft source from a read-only preview %j", async layout => {
  const host = document.body.appendChild(document.createElement("div"));
  containers.push(host);
  const root = createRoot(host);
  const selected = baseResult({ contentType: "markdown_section", blockId: "paragraph" });
  const openSelectedResult = vi.fn();
  try {
    await act(async () => root.render(<PreviewPane {...basePreviewProps({
      ...layout, selected, openSelectedResult,
      renderedPreviewMarkdown: <div className="preview-document-craft"><p>正文</p></div>,
    })}/>));
    await act(async () => {
      host.querySelector<HTMLElement>(".preview-title-row h1")!.click();
      host.querySelector<HTMLElement>(".preview-document-craft p")!.click();
    });
    expect(host.querySelector('.preview-block-editor, .preview-edit-status, .preview-inline-title, [aria-label="在 Axis Editor 中编辑"], [contenteditable=true]')).toBeNull();
    expect(openSelectedResult).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.library-paper-edit[aria-label="在 Craft 中打开"]')!.click());
    expect(openSelectedResult).toHaveBeenCalledWith({ ...selected, pageId: selected.documentId }, "preview");
  } finally {
    await act(async () => root.unmount());
  }
});

it("retries Craft reading refresh with an old draft and ignores a response after the preview closes", async () => {
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const selected = baseResult();
  const key = JSON.stringify(["craft", selected.libraryId, selected.documentId, selected.documentId]);
  localStorage.setItem("hub.preview-edit." + key, "old draft");
  let finish!: () => void;
  const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockImplementation(() =>
    new Promise(resolve => { finish = () => resolve({ version: "changed", rows: [] }); }));
  vi.mocked(invoke).mockImplementation(async command => command === "load_craft_preview_blocks" ? read() : undefined);
  const refreshed = vi.fn();
  window.addEventListener("hub:preview-blocks-committed", refreshed);
  const host = document.body.appendChild(document.createElement("div"));
  containers.push(host);
  const root = createRoot(host);
  let mounted = true;
  try {
    await act(async () => root.render(<PreviewPane {...basePreviewProps({ selected })}/>));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenCalledWith("load_craft_preview_blocks", expect.objectContaining({refreshCache:true, layoutVersion:3}));
    await act(async () => root.unmount());
    mounted = false;
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(120000); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(refreshed).not.toHaveBeenCalled();
  } finally {
    if (mounted) await act(async () => root.unmount());
    window.removeEventListener("hub:preview-blocks-committed", refreshed);
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
