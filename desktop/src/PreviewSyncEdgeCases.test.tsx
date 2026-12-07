// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Draft } from "./PreviewEditSync";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const obsidian = { provider: "obsidian" as const, libraryId: "vault", documentId: "file", pageId: "file" };
function note(texts: string[], version: string): Draft {
  let offset = 0;
  return { identity: "file", version, rows: texts.map(text => {
    const row = { id: offset, text, group: 0 };
    offset += text.length + 2;
    return row;
  }) };
}
function editFirst(base: Draft, text: string): Draft {
  return { ...base, originalRows: base.rows, rows: [{ ...base.rows[0], text }, ...base.rows.slice(1)] };
}
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.resetModules();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("keeps text selectable and links actionable when clicking an Obsidian reading heading", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const {PreviewEditableBody} = await import("./PreviewEditableBody");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const followLink = vi.fn();
  try {
    await act(async () => root.render(createElement(PreviewEditableBody, {
      target:obsidian, result:{id:"file"} as import("./SearchTypes").SearchResult, onOpenOriginal() {},
      children:<div className="preview-document-obsidian"><h2>正文标题</h2><p>
        <a href="#target" onClick={event => { event.preventDefault(); followLink(); }}>链接</a></p></div>,
    })));
    const heading = host.querySelector("h2")!;
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(heading);
    selection.removeAllRanges();
    selection.addRange(range);
    await act(async () => heading.click());
    expect(selection.toString()).toBe("正文标题");
    selection.collapse(heading.firstChild, 2);
    await act(async () => heading.click());
    expect(selection.anchorNode).toBe(heading.firstChild);
    expect(selection.anchorOffset).toBe(2);
    await act(async () => host.querySelector("a")!.click());
    expect(followLink).toHaveBeenCalledOnce();
    expect(host.querySelector(".preview-block-editor,[contenteditable=true],textarea,dialog")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it.each([
  { base: ["Same", "Same", "Third"], remote: ["Same", "External", "Third"] },
  { base: ["First", "Second", "Third"], remote: ["First", "First", "Third"] },
  { base: ["First", "Second", "Third"], remote: ["Second", "Third", "First"] },
])("retains the local draft and never commits with an ambiguous paragraph $base -> $remote", async ({base, remote}) => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const before = note(base, "base");
  const after = note(remote, "external");
  const writes: unknown[] = [];
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "load_preview_blocks") return after;
    writes.push(args);
    return {};
  });
  sync.queueEdit(obsidian, editFirst(before, "First edited"));
  sync.syncNow(obsidian);
  await vi.advanceTimersByTimeAsync(100);
  expect(sync.getSyncSnapshot(obsidian).phase).toBe("conflict");
  const review = await sync.reviewNoteRecovery(obsidian);
  expect(review.differences.length).toBeGreaterThan(0);
  expect(review.merged).toBeUndefined();
  expect(() => sync.applyNoteRecovery(obsidian, {...review, merged: {...after, rows: editFirst(after, "First edited").rows}})).toThrow();
  await vi.advanceTimersByTimeAsync(10001);
  expect(writes).toEqual([]);
  expect(sync.pendingDraft(obsidian)?.rows[0].text).toBe("First edited");
  expect(after.rows.map(row => row.text)).toEqual(remote);
});

it("rechecks the reviewed Obsidian version when a paragraph moves after the user saw the proposal", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const base = note(["First", "Second"], "base");
  let remote = base;
  let attempts = 0;
  vi.mocked(invoke).mockImplementation(async (name) => {
    if (name === "load_preview_blocks") return remote;
    attempts++;
    throw Error("unknown write acknowledgement");
  });
  sync.queueEdit(obsidian, editFirst(base, "First edited"));
  sync.syncNow(obsidian);
  await vi.advanceTimersByTimeAsync(10000);
  expect(sync.getSyncSnapshot(obsidian).phase).toBe("conflict");
  const review = await sync.reviewNoteRecovery(obsidian);
  expect(review.merged?.rows[0].text).toBe("First edited");
  remote = note(["Second", "First"], "moved-during-review");
  sync.applyNoteRecovery(obsidian, review);
  await vi.advanceTimersByTimeAsync(10000);
  expect(attempts).toBe(1);
  expect(sync.getSyncSnapshot(obsidian).phase).toBe("conflict");
  expect(remote.rows.map(r => r.text)).toEqual(["Second", "First"]);
});

it.each([false, true])("skips an undone Obsidian write and attributes the version correctly (external save: %s)", async (externalSave) => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  let remote = note(["First", "Second"], "base");
  const events: [string, string][] = [];
  const listener = (e: Event) => {
    const {source, version} = (e as CustomEvent).detail;
    events.push([source,version]);
  };
  window.addEventListener("hub:preview-blocks-committed", listener);
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "load_preview_blocks") return remote;
    const texts = (args as Draft).rows.map(row => row.text);
    if (texts[0] !== remote.rows[0].text) remote = note(texts, "saved");
    return {version:remote.version,indexFlushed:true};
  });
  try {
    const base = await sync.readSource(obsidian);
    sync.queueEdit(obsidian, editFirst(base, "Edited"));
    sync.syncNow(obsidian);
    await vi.advanceTimersByTimeAsync(150);
    expect(events).toEqual([["local","saved"]]);
    const prior = await sync.readSource(obsidian);
    sync.queueEdit(obsidian, editFirst(prior, "Undo this edit"));
    sync.queueEdit(obsidian, prior);
    if (externalSave) remote = note(["External edit", "Second"], "external");
    sync.syncNow(obsidian);
    await vi.advanceTimersByTimeAsync(150);
    expect(sync.getSyncSnapshot(obsidian).phase).toBe("synced");
    expect(events).toEqual(externalSave ? [["local", "saved"], ["external", "external"]] : [["local", "saved"]]);
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "commit_preview_blocks")).toHaveLength(1);
  } finally {
    window.removeEventListener("hub:preview-blocks-committed", listener);
  }
});

it("refreshes the Obsidian reading body from the original after a cache retry despite a historical draft", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const sync = await import("./PreviewEditSync");
  const {PreviewEditableBody} = await import("./PreviewEditableBody");
  const {usePreviewController} = await import("./usePreviewController");
  const result = { id:"file", entityKey:"file", libraryId:"vault", spaceId:"vault", documentId:"file",
    title:"Test note", provider:"obsidian", sourceType:"obsidian_markdown", contentType:"obsidian_markdown",
    libraryName:"Vault", spaceName:"Vault", path:"Test note.md", matchField:"title", matchCount:1, matchTerms:[], subMatches:[], snippet:"" } as import("./SearchTypes").SearchResult;
  let body = "Old cache";
  let refreshes = 0;
  const version = note(["New body"], "external");
  const historical = note(["Unsaved local text"], "old");
  const legacyKey = "hub.preview-edit." + sync.editKey(obsidian);
  const outboxKey = "hub.preview-outbox." + sync.editKey(obsidian);
  const record = JSON.stringify({ target: obsidian, revision: 1, draft: historical });
  localStorage.setItem(legacyKey, JSON.stringify(historical));
  localStorage.setItem(outboxKey, record);
  vi.mocked(invoke).mockImplementation(async name => {
    if (name === "local_document") return body;
    if (name === "load_preview_blocks") {
      refreshes++;
      if (refreshes === 1) return {...version, indexFlushed:false, cacheUpdated:false, indexWarning:"缓存刷新失败"};
      body = "New body";
      return {...version, indexFlushed:true, cacheUpdated:true};
    }
  });
  function Reader() {
    const {preview} = usePreviewController({selected:result, results:[], selectedIndex:0, selectedMatchTerms:[],
      showPreviewPane:true,showOperationStatus(){}});
    return createElement(PreviewEditableBody,{result,target:obsidian,onOpenOriginal(){},children:createElement("output",null,preview)});
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  try {
    sync.observeVersion(obsidian,"base");
    await act(async () => root.render(createElement(Reader)));
    await act(async () => vi.advanceTimersByTimeAsync(1100));
    expect(sync.getSyncSnapshot(obsidian).phase).toBe("synced_index_warn");
    expect(host.querySelector("output")?.textContent).toBe("Old cache");
    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(refreshes).toBe(2);
    expect(sync.getSyncSnapshot(obsidian).phase).toBe("synced");
    expect(host.querySelector("output")?.textContent).toBe("New body");
    expect(invoke).toHaveBeenCalledWith("load_preview_blocks", expect.objectContaining({ ...obsidian, refreshCache: true, layoutVersion: 4 }));
    expect(vi.mocked(invoke).mock.calls.some(([name]) => name === "commit_preview_blocks")).toBe(false);
    expect(sync.pendingDraft(obsidian)).toBeUndefined();
    expect(localStorage.getItem(legacyKey)).toBe(JSON.stringify(historical));
    expect(localStorage.getItem(outboxKey)).toBe(record);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  }
});
