import { describe, expect, it } from "vitest";
import { displayedResultIndex, selectedInsightMaterial } from "./InvestigationSource";
import type { SearchResult } from "./SearchTypes";

const page: SearchResult = {
  id: "child", entityKey: "craft:child", documentId: "parent", pageId: "child", blockId: "block",
  contentType: "page", sourceType: "craft_block", provider: "craft", libraryId: "recipes", libraryName: "食谱",
  spaceId: "recipes", spaceName: "食谱", title: "周六晚饭", path: "家庭/周末", snippet: "",
  matchTerms: [], matchField: "title", matchCount: 1, subMatches: [],
};
const otherPage: SearchResult = { ...page, documentId: "old", pageId: "old", title: "另一条结果" };

describe("从当前资料发现", () => {
  it("leaves the first recent note unselected when the unfiltered home page has no preview", () => {
    const rows = [page];
    const selected = (query: string, previewOpen: boolean) => rows[displayedResultIndex("home", query, previewOpen, 0)];
    expect(selectedInsightMaterial("home", undefined, selected("  ", false))).toBeUndefined();
    expect(selected("晚饭", false)).toBe(page);
    expect(selected("", true)).toBe(page);
  });

  it("keeps the displayed Craft child page, even if the list selection is different", () => {
    expect(selectedInsightMaterial("libraries", page, otherPage)).toEqual({
      locator: { kind: "note", libraryId: "recipes", documentId: "parent", pageId: "child" },
      title: "周六晚饭", path: "家庭/周末", libraryName: "食谱",
    });
    expect(selectedInsightMaterial("home", page, otherPage)?.title).toBe("周六晚饭");
    expect(selectedInsightMaterial("favorites", undefined, page)?.title).toBe("周六晚饭");
  });

  it("never borrows a search row from a different workspace", () => {
    expect(selectedInsightMaterial("libraries", undefined, otherPage)).toBeUndefined();
    expect(selectedInsightMaterial("journals", undefined, otherPage)).toBeUndefined();
    for (const view of ["insights", "tasks", "collections", "flashcards"] as const) {
      expect(selectedInsightMaterial(view, page, otherPage)).toBeUndefined();
    }
  });

  it("does not silently turn an attachment or a task into its parent note", () => {
    expect(selectedInsightMaterial("home", { ...page, contentType: "pdf_page", sourceItemId: "receipt", pageNumber: 1 }, otherPage)).toBeUndefined();
    expect(selectedInsightMaterial("home", { ...page, contentType: "task", taskSourceId: "buy" }, otherPage)).toBeUndefined();
  });
});
