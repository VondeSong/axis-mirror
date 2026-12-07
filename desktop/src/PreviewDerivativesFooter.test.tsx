// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { PreviewDerivativesFooter, countDocumentSnippets, type DocumentDerivatives } from "./PreviewDerivativesFooter";
import type { SearchResult } from "./SearchTypes";

function makeResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: "craft:space-car:doc-1",
    entityKey: "craft:space-car:doc-1",
    documentId: "doc-1",
    blockId: "block-1",
    contentType: "craft_page",
    sourceType: "craft_page",
    provider: "craft",
    libraryId: "space-car",
    libraryName: "Car",
    spaceId: "space-car",
    spaceName: "Car",
    title: "前舱线束防水设计",
    documentTitle: "前舱线束防水设计",
    path: "Car/线束/前舱线束防水设计",
    snippet: "正文摘录",
    matchTerms: [],
    matchField: "",
    matchCount: 0,
    subMatches: [],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  invokeMock.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
});

describe("PreviewDerivativesFooter (Option B)", () => {
  it("counts only exact snippet favorites matching libraryId and documentId", () => {
    const doc = makeResult();
    const favorites: SearchResult[] = [
      makeResult({ id: "s1", entityKey: "s1", favoriteKind: "snippet", snippet: "摘录 A" }),
      makeResult({ id: "s2", entityKey: "s2", favoriteKind: "snippet", snippet: "摘录 B" }),
      makeResult({ id: "p1", entityKey: "p1", favoriteKind: "page" }),
      makeResult({ id: "other-doc", entityKey: "other-doc", documentId: "doc-2", favoriteKind: "snippet" }),
      makeResult({ id: "other-lib", entityKey: "other-lib", libraryId: "space-main", spaceId: "space-main", favoriteKind: "snippet" }),
    ];
    expect(countDocumentSnippets(favorites, doc)).toBe(2);
  });

  it("renders exact Craft task/flashcard/snippet counts and triggers exact jump callbacks", async () => {
    const payload: DocumentDerivatives = {
      libraryId: "space-car",
      documentId: "doc-1",
      provider: "craft",
      tasks: { supported: true, count: 3, openCount: 2 },
      flashcards: { supported: true, count: 4, openCount: 1 },
      backlinks: { supported: false, count: 0, openCount: 0, unsupportedReason: "跨来源反向链接尚未建立关系索引" },
    };
    invokeMock.mockResolvedValue(payload);

    const onOpenTasks = vi.fn();
    const onOpenFlashcards = vi.fn();
    const onOpenSnippets = vi.fn();
    const selected = makeResult();
    const favorites = [
      makeResult({ id: "s1", entityKey: "s1", favoriteKind: "snippet", snippet: "IP67 防护" }),
    ];

    await act(async () => {
      root.render(
        <PreviewDerivativesFooter
          selected={selected}
          favorites={favorites}
          onOpenTasks={onOpenTasks}
          onOpenFlashcards={onOpenFlashcards}
          onOpenSnippets={onOpenSnippets}
        />,
      );
    });

    expect(invokeMock).toHaveBeenCalledWith("get_document_derivatives", {
      libraryId: "space-car",
      documentId: "doc-1",
      provider: "craft",
    });

    const backlinks = container.querySelector('[data-derivative="backlinks"]')!;
    expect(backlinks.getAttribute("data-state")).toBe("unsupported");
    expect(backlinks.textContent).toContain("暂未支持");

    const tasksBtn = container.querySelector<HTMLButtonElement>('button[data-derivative="tasks"]')!;
    expect(tasksBtn.getAttribute("data-state")).toBe("ready");
    expect(tasksBtn.textContent).toContain("3 条任务（2 待办）");

    const cardsBtn = container.querySelector<HTMLButtonElement>('button[data-derivative="flashcards"]')!;
    expect(cardsBtn.getAttribute("data-state")).toBe("ready");
    expect(cardsBtn.textContent).toContain("4 张闪卡（1 到期）");

    const snippetsBtn = container.querySelector<HTMLButtonElement>('button[data-derivative="snippets"]')!;
    expect(snippetsBtn.getAttribute("data-state")).toBe("ready");
    expect(snippetsBtn.textContent).toContain("1 条摘录");

    await act(async () => {
      tasksBtn.click();
      cardsBtn.click();
      snippetsBtn.click();
    });

    const expectedTarget = {
      provider: "craft",
      libraryId: "space-car",
      documentId: "doc-1",
      title: "前舱线束防水设计",
    };
    expect(onOpenTasks).toHaveBeenCalledWith(expectedTarget);
    expect(onOpenFlashcards).toHaveBeenCalledWith(expectedTarget);
    expect(onOpenSnippets).toHaveBeenCalledWith(expectedTarget);
  });

  it("distinguishes supported zero counts from unsupported providers without faking zero", async () => {
    invokeMock.mockResolvedValueOnce({
      libraryId: "lib-obsidian",
      documentId: "notes/a.md",
      provider: "obsidian",
      tasks: { supported: true, count: 0, openCount: 0 },
      flashcards: { supported: true, count: 0, openCount: 0 },
      backlinks: { supported: false, count: 0, openCount: 0 },
    } satisfies DocumentDerivatives);

    await act(async () => {
      root.render(
        <PreviewDerivativesFooter
          selected={makeResult({ provider: "obsidian", libraryId: "lib-obsidian", spaceId: "lib-obsidian", documentId: "notes/a.md" })}
          favorites={[]}
          onOpenTasks={vi.fn()}
          onOpenFlashcards={vi.fn()}
          onOpenSnippets={vi.fn()}
        />,
      );
    });

    expect(container.querySelector('[data-derivative="tasks"]')?.getAttribute("data-state")).toBe("zero");
    expect(container.querySelector('[data-derivative="tasks"]')?.textContent).toContain("0 条任务");
    expect(container.querySelector('[data-derivative="flashcards"]')?.getAttribute("data-state")).toBe("zero");
    expect(container.querySelector('[data-derivative="snippets"]')?.getAttribute("data-state")).toBe("zero");
    expect(container.querySelector('button[data-derivative="tasks"]')).toBeNull();

    invokeMock.mockResolvedValueOnce({
      libraryId: "lib-feishu",
      documentId: "fs-1",
      provider: "feishu",
      tasks: { supported: false, count: 0, openCount: 0, unsupportedReason: "飞书文档暂不支持按文档精确聚合任务" },
      flashcards: { supported: true, count: 0, openCount: 0 },
      backlinks: { supported: false, count: 0, openCount: 0 },
    } satisfies DocumentDerivatives);

    await act(async () => {
      root.render(
        <PreviewDerivativesFooter
          selected={makeResult({ provider: "feishu", libraryId: "lib-feishu", spaceId: "lib-feishu", documentId: "fs-1" })}
          favorites={[]}
          onOpenTasks={vi.fn()}
          onOpenFlashcards={vi.fn()}
          onOpenSnippets={vi.fn()}
        />,
      );
    });

    expect(container.querySelector('[data-derivative="tasks"]')?.getAttribute("data-state")).toBe("unsupported");
    expect(container.querySelector('[data-derivative="tasks"]')?.textContent).toContain("任务：未支持");
  });

  it("renders honest unavailable state on backend IPC failure instead of reporting 0", async () => {
    invokeMock.mockRejectedValueOnce(new Error("database locked"));

    await act(async () => {
      root.render(
        <PreviewDerivativesFooter
          selected={makeResult()}
          favorites={[]}
          onOpenTasks={vi.fn()}
          onOpenFlashcards={vi.fn()}
          onOpenSnippets={vi.fn()}
        />,
      );
    });

    expect(container.querySelector('[data-derivative="tasks"]')?.getAttribute("data-state")).toBe("unavailable");
    expect(container.querySelector('[data-derivative="tasks"]')?.textContent).toContain("暂不可用");
    expect(container.querySelector('[data-derivative="flashcards"]')?.getAttribute("data-state")).toBe("unavailable");
    expect(container.querySelector('[data-derivative="tasks"]')?.textContent).not.toContain("0");
  });
});
