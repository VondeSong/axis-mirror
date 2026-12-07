// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { previewSourceTarget } from "./PreviewEditableBody";
import { normalizeResults } from "./SearchResultNormalization";
import { prepareQuickSearchResults } from "./QuickSearchGrouping";
import { editKey, pendingDraft, pendingMessage, startPreviewSync } from "./PreviewEditSync";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("keeps the owning page for indexed chunks and expanded submatches", () => {
  const [hit] = normalizeResults([{
    id: "chunk", spaceId: "lib", documentId: "doc", provider: "craft",
    entityKey: "page:lib:doc:child", blockId: "paragraph", contentType: "craft_subpage",
    subMatches: [{ id: "chunk2", blockId: "paragraph2", contentType: "craft_subpage" }],
  }]);
  const results = prepareQuickSearchResults([hit]);
  const targets = results.map(previewSourceTarget);
  expect(targets).toHaveLength(2);
  for (const target of targets) expect(target?.pageId).toBe("child");
  expect(previewSourceTarget({ ...hit, entityKey: "document:lib:doc", pageId: undefined, contentType: "markdown_section" })?.pageId).toBe("doc");
  expect(previewSourceTarget({ ...hit, pageId: undefined, entityKey: "chunk" })).toBeUndefined();
  expect(previewSourceTarget({ ...hit, sourceType: "media_attachment" })).toBeUndefined();
  expect(previewSourceTarget({ ...hit, sourceItemId: "attachment" })).toBeUndefined();
  expect(previewSourceTarget({ ...hit, contentType: "pdf_attachment" })).toBeUndefined();
});

it("retains a paused conflict without retrying when the legacy outbox is explicitly opened", async () => {
  vi.useFakeTimers();
  const target = { libraryId: "lib", documentId: "doc", pageId: "doc", provider: "obsidian" } as const;
  const draft = { identity: "file", version: "old", rows: [{ id: 0, text: "local", group: 0 }] };
  const key = "hub.preview-outbox." + editKey(target);
  localStorage.setItem(key, JSON.stringify({ target, revision: 2, draft, pausedMessage: "冲突：同一段落已修改" }));
  try {
    startPreviewSync();
    await vi.advanceTimersByTimeAsync(2000);
    expect(pendingMessage(target)).toBe("冲突：同一段落已修改");
    expect(pendingDraft(target)).toEqual(draft);
    expect(invoke).not.toHaveBeenCalled();
  } finally {
    localStorage.removeItem(key);
    vi.useRealTimers();
  }
});
