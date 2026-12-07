// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LibraryDualPaperView } from "./LibraryDualPaperView";
import { ResultContextMenu } from "./ResultContextMenu";
import { FavoritesSidebar } from "./FavoritesSidebar";
import { FavoritesToolbar } from "./FavoritesToolbar";
import { AgentPanelContext, AgentTextMaterialContext } from "./StandaloneAgentLauncher";
import type { LibrarySummary, SearchResult } from "./SearchTypes";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("./PreviewRenderer", () => ({
  PreviewRenderer: ({ markdown }: { markdown: string }) => <div className="mock-md">{markdown}</div>,
}));

function makeResult(overrides: Partial<SearchResult>): SearchResult {
  return {
    id: "doc-1",
    entityKey: "document:lib-1:doc-1",
    documentId: "doc-1",
    blockId: "doc-1",
    provider: "obsidian",
    libraryId: "lib-1",
    libraryName: "主力库",
    spaceId: "lib-1",
    spaceName: "主力库",
    contentType: "obsidian_markdown",
    sourceType: "obsidian_page",
    title: "默认标题",
    documentTitle: "默认标题",
    path: "工程/默认.md",
    snippet: "默认摘要",
    matchTerms: [],
    matchField: "",
    matchCount: 0,
    subMatches: [],
    ...overrides,
  };
}

describe("LibraryDualPaperView & FavoritesSidebar 1:1 parity", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    invokeMock.mockReset();
    invokeMock.mockImplementation((_cmd: string, args: { documentId?: string }) =>
      Promise.resolve(`# 正文内容 ${args?.documentId ?? ""}\n` + "甲乙丙丁戊己庚辛壬癸".repeat(600)),
    );
  });

  afterEach(() => {
    container.remove();
  });

  it("reloads only the committed child when both sheets share a Craft document", async () => {
    const child = (pageId: string) => makeResult({provider:"craft", pageId, blockId:pageId, id:pageId, contentType:"craft_subpage"});
    const root = createRoot(container);
    try {
      await act(async () => root.render(<LibraryDualPaperView papers={[child("left"), child("right")]} onSwap={vi.fn()} onClose={vi.fn()} onFocusSingle={vi.fn()}/>));
      invokeMock.mockClear();
      await act(async () => {
        window.dispatchEvent(new CustomEvent("hub:preview-blocks-committed", {detail:{target:{provider:"craft", libraryId:"lib-1", documentId:"doc-1", pageId:"left"}}}));
      });
      expect(invokeMock.mock.calls.filter(([name]) => name === "local_document").map(([,args]) => args.pageId)).toEqual(["left"]);
    } finally { await act(async () => root.unmount()); }
  });

  it("renders dual paper sheets, swaps left/right, hands off to assistant, and closes on Escape", async () => {
    const left = makeResult({ id: "doc-a", entityKey: "document:lib-1:doc-a", documentId: "doc-a", title: "线束方案 A" });
    const right = makeResult({ id: "doc-b", entityKey: "document:lib-1:doc-b", documentId: "doc-b", title: "线束方案 B" });
    const onSwap = vi.fn();
    const onClose = vi.fn();
    const onFocusSingle = vi.fn();
    const openAssistant = vi.fn();
    const setPending = vi.fn();

    const root = createRoot(container);
    await act(async () => {
      root.render(
        <AgentPanelContext.Provider value={openAssistant}>
          <AgentTextMaterialContext.Provider value={{ selection: null, clearSelection: vi.fn(), pending: null, setPending }}>
            <LibraryDualPaperView
              papers={[left, right]}
              onSwap={onSwap}
              onClose={onClose}
              onFocusSingle={onFocusSingle}
            />
          </AgentTextMaterialContext.Provider>
        </AgentPanelContext.Provider>,
      );
    });

    expect(container.textContent).toContain("双白纸并排对照");
    expect(container.textContent).toContain("线束方案 A");
    expect(container.textContent).toContain("线束方案 B");

    const readCount = (id: string) => invokeMock.mock.calls.filter(([cmd,args]) => cmd === "local_document" && args.documentId === id).length;
    const leftReads = readCount("doc-a"), rightReads = readCount("doc-b");
    await act(async () => {
      window.dispatchEvent(new CustomEvent("hub:preview-blocks-committed", {detail:{target:{libraryId:"lib-1",documentId:"doc-a"}}}));
    });
    expect(readCount("doc-a")).toBe(leftReads + 1);
    expect(readCount("doc-b")).toBe(rightReads);
    const swapBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("左右互换"));
    expect(swapBtn).toBeTruthy();
    await act(async () => swapBtn!.click());
    expect(onSwap).toHaveBeenCalledTimes(1);

    const aiBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("让助手对比这两张纸"),
    );
    expect(aiBtn).toBeTruthy();
    await act(async () => aiBtn!.click());
    expect(setPending).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "text",
        title: expect.stringContaining("线束方案 A vs 线束方案 B"),
      }),
    );
    const pendingArg = setPending.mock.calls[0]?.[0] as { text?: string };
    expect((pendingArg?.text ?? "").length).toBeLessThanOrEqual(2500);
    expect(openAssistant).toHaveBeenCalledWith({ result: left });

    const dualView = container.querySelector(".library-dual-view")!;
    expect(dualView.getAttribute("data-hub-keyboard-scope")).toBe("library-dual-paper");
    expect(dualView.getAttribute("data-keyboard-open")).toBe("true");
    await act(async () => {
      dualView.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // D07 regression: Escape also closes dual paper view when focus stays outside (e.g. sidebar list).
    const externalFocus = document.createElement("button");
    document.body.appendChild(externalFocus);
    externalFocus.focus();
    await act(async () => {
      externalFocus.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    // Higher-priority modal open on top must receive Escape first without closing dual paper view.
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    document.body.appendChild(modal);
    await act(async () => {
      externalFocus.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
    modal.remove();
    externalFocus.remove();

    await act(async () => root.unmount());
  });

  it("renders 208px FavoritesSidebar with kind & library counts and protects Esc in FavoritesToolbar search", async () => {
    const libraries: LibrarySummary[] = [
      { id: "lib-craft", provider: "craft", name: "Craft 主库", connected: true, documentCount: 12, excludedPaths: [] },
      { id: "lib-ob", provider: "obsidian", name: "Obsidian 笔记", connected: true, documentCount: 20, excludedPaths: [] },
    ];
    const onKind = vi.fn();
    const onLib = vi.fn();
    const onQuery = vi.fn();
    const counts = new Map([
      ["lib-craft", 4],
      ["lib-ob", 2],
    ]);

    const root = createRoot(container);
    await act(async () => {
      root.render(
        <div>
          <FavoritesSidebar
            favoriteFilter="all"
            onFavoriteFilterChange={onKind}
            allCount={6}
            pageCount={4}
            snippetCount={2}
            totalFavoriteCount={6}
            libraries={libraries}
            selectedGlobalLibraryIds={["lib-craft"]}
            selectedNavLibraryId="all"
            onSelectNavLibraryId={onLib}
            libraryCounts={counts}
          />
          <FavoritesToolbar
            favoriteFilter="all"
            onFavoriteFilterChange={onKind}
            allCount={6}
            pageCount={4}
            snippetCount={2}
            visibleCount={6}
            headerTitle="全部收藏"
            navOpen={true}
            onToggleNav={vi.fn()}
            totalFavoriteCount={6}
            hiddenByLibraryCount={0}
            localQuery="线束"
            onLocalQueryChange={onQuery}
            sortMode="favorited"
            onToggleSort={vi.fn()}
            lastRemoved={null}
            onUndoRemove={vi.fn()}
            onDismissUndo={vi.fn()}
          />
        </div>,
      );
    });

    expect(container.textContent).toContain("收藏类型");
    expect(container.textContent).toContain("来源资料库");
    expect(container.textContent).toContain("6 / 200");

    const outOfScopeBtn = container.querySelector(".favorites-nav-item.is-out-of-scope");
    expect(outOfScopeBtn?.textContent).toContain("Obsidian 笔记");

    const craftBtn = Array.from(container.querySelectorAll(".favorites-nav-item")).find((b) =>
      b.textContent?.includes("Craft 主库"),
    ) as HTMLButtonElement | undefined;
    expect(craftBtn).toBeTruthy();
    await act(async () => craftBtn!.click());
    expect(onLib).toHaveBeenCalledWith("lib-craft");

    const searchLabel = container.querySelector(".favorites-local-search")!;
    expect(searchLabel.getAttribute("data-hub-keyboard-scope")).toBe("favorites-search");
    expect(searchLabel.getAttribute("data-keyboard-open")).toBe("true");
    const searchInput = searchLabel.querySelector("input")!;
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onQuery).toHaveBeenCalledWith("");

    await act(async () => root.unmount());
  });

  it("D03: ResultContextMenu consumes Escape without letting trailing window hide listeners fire", async () => {
    const onClose = vi.fn();
    const trailingHide = vi.fn();
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ResultContextMenu
          state={{ result: makeResult({ title: "T2 搜索结果" }), x: 100, y: 100 }}
          canReveal={false}
          onClose={onClose}
          onOpen={vi.fn()}
          onCopyLink={vi.fn()}
          onCopyMarkdown={vi.fn()}
          onCopyTitle={vi.fn()}
          onCopySummary={vi.fn()}
          onReveal={vi.fn()}
        />,
      );
    });
    const menu = document.querySelector(".result-context-menu")!;
    expect(menu).not.toBeNull();
    expect(menu.getAttribute("data-hub-keyboard-scope")).toBe("result-context-menu");
    expect(menu.getAttribute("data-keyboard-open")).toBe("true");
    // Simulate App.tsx re-registering its capture keydown listener after ResultContextMenu mounted.
    const trailingListener = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) trailingHide();
    };
    window.addEventListener("keydown", trailingListener, true);
    try {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(trailingHide).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", trailingListener, true);
      await act(async () => root.unmount());
    }
  });
});
