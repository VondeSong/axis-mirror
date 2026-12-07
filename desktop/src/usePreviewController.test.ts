import { contentPrefix } from "./PreviewContentDependency";
import { describe, expect, it } from "vitest";
import type { SearchResult } from "./SearchTypes";
import { mcpToolText, previewDocumentKey } from "./usePreviewController";

const result = {
  id: "result-1", entityKey: "entity-1", documentId: "doc-1", contentType: "page",
  sourceType: "page", provider: "craft", libraryId: "library-1", libraryName: "Main",
  spaceId: "space-1", spaceName: "Main", title: "标题", path: "path", modifiedAt: 42,
  snippet: "", matchTerms: [], matchField: "title", matchCount: 1, subMatches: [],
} satisfies SearchResult;

describe("preview controller policy", () => {
  it("keys cached previews by page entity so parent and child pages cannot share content", () => {
    expect(previewDocumentKey(result)).toBe("library-1\u0000doc-1\u0000craft\u0000doc-1\u0000space-1\u0000entity-1\u000042");
    expect(previewDocumentKey({ ...result, entityKey: "page:space-1:doc-1:child" }))
      .not.toBe(previewDocumentKey(result));
  });

  it("invalidates every hit for the committed Craft page and keeps sibling page caches", () => {
    const target = {provider:"craft" as const, libraryId:result.libraryId, documentId:result.documentId, pageId:"child"};
    const prefix = contentPrefix(target);
    expect(previewDocumentKey({...result, pageId:"child", blockId:"paragraph"}).startsWith(prefix)).toBe(true);
    expect(previewDocumentKey({...result, entityKey:"page:library-1:doc-1:child"}).startsWith(prefix)).toBe(true);
    expect(previewDocumentKey({...result, pageId:"child-two"}).startsWith(prefix)).toBe(false);
    expect(previewDocumentKey(result).startsWith(prefix)).toBe(false);
  });

  it("reloads a Dida preview when its completion state changes without a timestamp change", () => {
    const task = { ...result, provider: "dida365" as const, taskStatus: 0 };
    expect(previewDocumentKey({ ...task, taskStatus: 2 })).not.toBe(previewDocumentKey(task));
  });

  it("extracts textual MCP content blocks", () => {
    expect(mcpToolText({ content: [{ type: "text", text: "第一段" }, { type: "image" }, { type: "text", text: "第二段" }] }))
      .toBe("第一段\n第二段");
  });

  it("invalidates extracted file text even when the parent document timestamp is unchanged", () => {
    const file = { ...result, contentType: "file_attachment", sourceItemId: "source-1", id: "source-1:file:version-1:0" };
    expect(previewDocumentKey({ ...file, id: "source-1:file:version-2:0" })).not.toBe(previewDocumentKey(file));
  });
});
