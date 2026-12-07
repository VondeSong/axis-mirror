// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FavoritesSidebar } from "./FavoritesSidebar";
import { FavoritesToolbar } from "./FavoritesToolbar";
import type { LibrarySummary } from "./SearchTypes";

describe("favorites workspace", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("shows scoped favorite sources and clears only the favorites search on Escape", async () => {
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
            navOpen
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
    const onOuterKey = vi.fn();
    document.addEventListener("keydown", onOuterKey);
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    document.removeEventListener("keydown", onOuterKey);
    expect(onQuery).toHaveBeenCalledWith("");
    expect(onOuterKey).not.toHaveBeenCalled();
  });
});
