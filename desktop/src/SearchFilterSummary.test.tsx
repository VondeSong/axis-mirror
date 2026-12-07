// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SearchFilterSummary } from "./FilterBar";
it("shows exclusions explicitly and resets filters without changing library scope", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const props: ComponentProps<typeof SearchFilterSummary> = {
    activeSpaces: [], spaces: [], folders: [], selectedLibraryIds: ["one"],
    dateFilter: "7", folderId: "folder", searchScope: "title", sourceFilters: { craft: true, task: true, pdf: false, media: true, attachment: true },
    dateMenuOpen: false, folderMenuOpen: false, searchScopeMenuOpen: false, syncing: false,
    refreshIndex: vi.fn(), startWindowDrag: vi.fn(), setDateFilter: vi.fn(), setDateMenuOpen: vi.fn(), setFolderId: vi.fn(), setFolderMenuOpen: vi.fn(), setSearchScope: vi.fn(), setSearchScopeMenuOpen: vi.fn(), setSourceFilters: vi.fn(),
  };
  try {
    await act(async () => root.render(<SearchFilterSummary {...props} />));
    expect(host.textContent).toContain("排除PDF"); expect(host.textContent).toContain("最近 7 天");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "清除筛选")!.click());
    expect(props.setDateFilter).toHaveBeenCalledWith("any"); expect(props.setFolderId).toHaveBeenCalledWith(""); expect(props.setSearchScope).toHaveBeenCalledWith("all");
    expect(props.selectedLibraryIds).toEqual(["one"]);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it("renders interactive library scope chips and adjust/restore actions when libraryScopeControls are passed", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const onRemoveLibrary = vi.fn();
  const onAdjustLibraries = vi.fn();
  const onRestoreAllLibraries = vi.fn();
  const spaceA = { id: "a", name: "Craft Car", provider: "craft" as const, connected: true, documentCount: 10, excludedPaths: [] };
  const spaceB = { id: "b", name: "Obsidian OS", provider: "obsidian" as const, connected: true, documentCount: 20, excludedPaths: [] };
  const props: ComponentProps<typeof SearchFilterSummary> = {
    activeSpaces: [spaceA, spaceB], spaces: [spaceA, spaceB], folders: [], selectedLibraryIds: ["a", "b"],
    dateFilter: "any", folderId: "", searchScope: "all", sourceFilters: { craft: true, task: true, pdf: true, media: true, attachment: true },
    dateMenuOpen: false, folderMenuOpen: false, searchScopeMenuOpen: false, syncing: false,
    refreshIndex: vi.fn(), startWindowDrag: vi.fn(), setDateFilter: vi.fn(), setDateMenuOpen: vi.fn(), setFolderId: vi.fn(), setFolderMenuOpen: vi.fn(), setSearchScope: vi.fn(), setSearchScopeMenuOpen: vi.fn(), setSourceFilters: vi.fn(),
    libraryScopeControls: { onRemoveLibrary, onAdjustLibraries, onRestoreAllLibraries },
  };
  try {
    await act(async () => root.render(<SearchFilterSummary {...props} />));
    expect(host.textContent).toContain("Craft Car");
    expect(host.textContent).toContain("Obsidian OS");
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="从搜索范围移除 Craft Car"]')!.click());
    expect(onRemoveLibrary).toHaveBeenCalledWith("a");
    await act(async () => host.querySelector<HTMLButtonElement>(".workspace-scope-adjust-btn")!.click());
    expect(onAdjustLibraries).toHaveBeenCalledTimes(1);
    await act(async () => host.querySelector<HTMLButtonElement>(".workspace-scope-reset-btn")!.click());
    expect(onRestoreAllLibraries).toHaveBeenCalledTimes(1);
  } finally { await act(async () => root.unmount()); host.remove(); }
});
