// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MobileBrowse } from "./MobileNavigation";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string) => command === "library_contents" ? {
    folders: [{ id: "a", name: "Folder A" }, { id: "a1", name: "Nested", parentId: "a" }, { id: "b", name: "Folder B" }],
    documents: [{ id: "note", title: "Test note", path: "Folder B/note.md", folderId: "b", modifiedAt: 1730000000 }], craftLocationsSynced: false,
  } : command === "recent_documents" ? [{ documentId: "note", snippet: "A **real** excerpt" }] : command === "reading_collection_overview" ? { navigationCounts: { all: 7 } } : { items: [] },
}));

it("reuses ancestor history and saves the directory filter before jumping to scoped search", async () => {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const savedRoute = window.history.state;
  window.history.pushState({ hubMobileRoute: "browse" }, "");
  const scope = vi.fn();
  const click = async (selector: string, label?: string) => {
    const button = [...host.querySelectorAll<HTMLButtonElement>(selector)].find(item => label === undefined || item.textContent?.includes(label));
    expect(button, label ?? selector).toBeDefined();
    const back = button?.getAttribute("aria-label")?.startsWith("返回")
      ? new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }))
      : undefined;
    await act(async () => { button!.click(); await back; });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  };
  const where = () => window.history.state?.hubBrowseLocation?.folder;
  try {
    await act(async () => root.render(<MobileBrowse
      favoriteCount={0} historyCount={0} journalCount={0} tagCount={0} onOpen={vi.fn()}
      onOpenLibraries={vi.fn()} onOpenSettings={vi.fn()} onOpenSyncHealth={vi.fn()} syncNeedsAttention={false}
      libraries={[{ id: "lib", name: "Test library", provider: "obsidian", connected: true, documentCount: 0, excludedPaths: [] }]}
      expandedLibraryIds={new Set(["lib"])} onToggleLibrary={vi.fn()} onScope={scope}
    />));
    expect(host.textContent).toContain("7 篇阅读资料");
    expect(host.querySelectorAll(".bw-tree-folder")).toHaveLength(2);
    await click(".bw-tree-bar button");
    expect(scope).toHaveBeenCalledWith("lib", "");
    await click(".bw-tree-folder", "Folder B");
    expect(host.querySelector(".bw-library-heading")?.textContent).toContain("Folder B");
    expect(host.querySelector(".bw-directory-document")?.textContent).toContain("Folder B/note.md");
    expect(host.querySelector(".bw-directory-document time")?.textContent).toContain("2024");
    expect(host.querySelector(".bw-directory-excerpt")?.textContent).toBe("A real excerpt");
    await click('.bw-task-subhead button[aria-label="返回浏览"]');
    expect(host.querySelector(".bw-tree-folder")).toBeTruthy();
    await click(".bw-lib-main");
    expect(host.querySelector(".bw-library-heading")?.textContent).toContain("2 个一级文件夹 · 0 篇文档");
    await click(".bw-lib-list button", "Folder A");
    await click(".bw-lib-list button", "Nested");
    await click(".bw-breadcrumbs button", "Folder A");
    expect(where()).toBe("a");
    await click('.bw-task-subhead button[aria-label="返回上一级"]');
    expect(where()).toBe("");

    await click(".bw-lib-list button", "Folder A");
    await click(".bw-lib-list button", "Nested");
    await click(".bw-breadcrumbs button", "Folder B");
    expect(where()).toBe("b");
    const input = host.querySelector<HTMLInputElement>('.bw-lib-search input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "filter text");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(".bw-subhead-action");
    expect(scope).toHaveBeenCalledWith("lib", "b");
    expect(window.history.state.hubBrowseLocation.filter).toBe("filter text");
    await click('.bw-task-subhead button[aria-label="返回上一级"]');
    expect(where()).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.history.replaceState(savedRoute, "");
    delete env.IS_REACT_ACT_ENVIRONMENT;
  }
});
