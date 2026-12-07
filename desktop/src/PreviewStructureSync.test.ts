// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Draft, Row } from "./PreviewEditSync";
import {
  nextCraftStructure,
  checkCraftStructureBase,
  rebindCraftRows,
  verifyStructure,
} from "./PreviewStructureSync";
import { rebindNoteStructure } from "./PreviewNoteStructure";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const target = {
  provider: "craft" as const,
  libraryId: "s",
  documentId: "p",
  pageId: "p",
};
const row = (id: number, text: string, depth = 0): Row => ({
  id,
  text,
  depth,
  blockStyle: "body",
  group: 0,
});
const fresh = (ids: string[], rows: Row[], version: string): Draft => ({
  identity: "p",
  layoutVersion: 3,
  version,
  base: ids.map((id, i) => ({ id, markdown: rows[i].text })),
  rows,
  originalRows: rows,
});
const initial = fresh(
  ["page", "a", "b", "c"],
  [
    { id: 0, text: "Page", group: null, editKind: "pageTitle" },
    row(1, "a"),
    row(2, "b", 1),
    row(3, "c"),
  ],
  "v1",
);
const newRow = row(1_000_000_000, "new");
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.resetModules();
  localStorage.clear();
});
it("undoes a numbered paste and its list conversion without renumbering a pending deletion in Craft", () => {
  const make = (blocks:{id:string; markdown:string; listStyle?:string}[]): Draft => {
    const rows = blocks.map((block,i):Row => ({id:i, text:block.markdown.replace(/^\d+\. /,""), depth:0, group:null,
      blockStyle:block.listStyle === "numbered" ? "numbered" : "body"}));
    return {identity:"page", version:JSON.stringify(blocks), layoutVersion:3, rows, originalRows:rows, base:blocks};
  };
  const blocks = [
    {id:"untouched",markdown:"开头"}, {id:"leader",markdown:"1. 前甲",listStyle:"numbered"},
    {id:"pasted-a",markdown:"2. 乙",listStyle:"numbered"}, {id:"pasted-b",markdown:"3. 丙后",listStyle:"numbered"},
    {id:"neighbor",markdown:"结尾"},
  ];
  const original = make(blocks);
  const wanted:Draft = {...original, createdBindings:{1000000004:"pasted-a",1000000005:"pasted-b"},
    rows:[original.rows[0],{...original.rows[1],text:"前选后",blockStyle:"body"},original.rows[4]]};
  const first = nextCraftStructure(wanted)!;
  expect(first.change).toEqual({kind:"delete",index:3});
  checkCraftStructureBase(first,original);
  const afterFirst = make(blocks.filter(block => block.id !== "pasted-b"));
  verifyStructure(first,afterFirst);
  const external = make(blocks.filter(block => block.id !== "pasted-b").map(block =>
    block.id === "neighbor" ? {...block, markdown:"外部修改"} : block));
  expect(() => verifyStructure(first, external)).toThrow(/其他原生块/);
  const secondDraft = rebindCraftRows(wanted,afterFirst,undefined,undefined,"pasted-b");
  const second = nextCraftStructure(secondDraft)!;
  expect(second.change).toEqual({kind:"delete",index:2});
  const afterBoth = make(blocks.filter(block => !block.id.startsWith("pasted-")));
  verifyStructure(second,afterBoth);
  const lastDraft = rebindCraftRows(secondDraft,afterBoth,undefined,undefined,"pasted-a");
  const last = nextCraftStructure(lastDraft)!;
  expect(last.change).toMatchObject({kind:"update",index:1,value:{text:"前选后",blockStyle:"body"}});
  verifyStructure(last,make([blocks[0],{id:"leader",markdown:"前选后"},blocks[4]]));

  const unproven = nextCraftStructure({...wanted,createdBindings:undefined})!;
  expect(unproven.change.kind).toBe("update");
  const renumbered = make([blocks[0], {id:"leader",markdown:"前选后"},
    {...blocks[2],markdown:"1. 乙"}, {...blocks[3],markdown:"2. 丙后"}, blocks[4]]);
  expect(() => verifyStructure(unproven,renumbered)).toThrow(/其他原生块/);
  expect(nextCraftStructure({...wanted, rows:[...wanted.rows.slice(0,2),original.rows[3],wanted.rows[2]]})!.change.kind).toBe("update");
});

it("groups moves and indentation and deletes children before their parent", () => {
  const [title, a, b, c] = initial.rows;
  const move = nextCraftStructure({ ...initial, rows: [title, c, a, b] })!;
  expect(move.change).toEqual({ kind: "move", start: 3, end: 4, before: 1 });
  const reordered = fresh(
    ["page", "c", "a", "b"],
    [title, row(1, "c"), row(2, "a"), row(3, "b", 1)],
    "v2",
  );
  verifyStructure(move, reordered);
  const indent = nextCraftStructure({
    ...reordered,
    rows: reordered.rows.map((r, i) =>
      i >= 2 ? { ...r, depth: r.depth! + 1 } : r,
    ),
  })!;
  expect(indent.change).toEqual({
    kind: "indent",
    entries: [
      { index: 2, depth: 1 },
      { index: 3, depth: 2 },
    ],
  });
  expect(nextCraftStructure({ ...initial, rows: [title, c] })?.change).toEqual({
    kind: "delete",
    index: 2,
  });
});
it("rebinds the inserted native ID and preserves typing or deletion during the pending request", () => {
  const intent = { ...initial, rows: [...initial.rows, newRow] };
  const step = nextCraftStructure(intent)!;
  const remote = fresh(
    ["page", "a", "b", "c", "created"],
    [...initial.rows, row(4, "new")],
    "v2",
  );
  expect(() => verifyStructure(step, remote)).toThrow(/身份/);
  verifyStructure({ ...step, createdId: "created" }, remote);
  const later = {
    ...intent,
    rows: [...initial.rows, { ...newRow, text: "newer" }],
  };
  const bound = rebindCraftRows(later, remote, {
    localId: newRow.id,
    nativeId: "created",
  });
  expect(bound.rows[4]).toMatchObject({ id: 4, text: "newer" });
  expect(
    rebindCraftRows(initial, remote, {
      localId: newRow.id,
      nativeId: "created",
    }).rows,
  ).toHaveLength(4);
  expect(() =>
    verifyStructure(
      { ...step, createdId: "created" },
      {
        ...remote,
        base: remote.base!.map((b, i) =>
          i === 1 ? { ...b, markdown: "external" } : b,
        ),
      },
    ),
  ).toThrow();
});
it("keeps Markdown empty rows local until typed and rebinds subsequent rows by their written positions", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync"),
    t = { ...target, provider: "obsidian" as const };
  const start: Draft = {
    identity: "p",
    layoutVersion: 3,
    version: "v",
    rows: [{ id: 0, group: 0, text: "first" }],
  };
  const empty = { id: 1_000_000_000, group: 0, text: "" };
  const local = {
    ...start,
    originalRows: start.rows,
    rows: [...start.rows, empty],
  };
  sync.queueEdit(t, local);
  sync.syncNow(t);
  await vi.advanceTimersByTimeAsync(10);
  expect(sync.pendingDraft(t)?.rows).toHaveLength(2);
  expect(invoke).not.toHaveBeenCalled();
  const intent = {
    ...local,
    rows: [start.rows[0], { ...empty, text: "second" }],
  };
  const source = {
    ...start,
    rows: [start.rows[0], { id: 7, group: 0, text: "second" }],
  };
  const later = {
    ...intent,
    rows: [
      start.rows[0],
      { ...empty, text: "next" },
      { id: empty.id + 1, group: 0, text: "third" },
    ],
  };
  expect(
    rebindNoteStructure(intent, later, source).rows.map((r) => r.id),
  ).toEqual([0, 7, empty.id + 1]);
});
it("writes clearing the only Markdown paragraph, then restores its text through the read-back placeholder", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const t = { ...target, provider: "obsidian" as const };
  let source: Draft = {
    identity: "p",
    layoutVersion: 3,
    version: "old",
    rows: [{ id: 0, text: "last", group: 0 }],
  };
  const writes: string[] = [];
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "commit_preview_blocks") {
      const text = (args as { proposal: Row[] }).proposal[0]?.text ?? "";
      writes.push(text);
      source = {
        ...source,
        version: "v" + writes.length,
        rows: [{ id: 0, text, group: 0 }],
      };
      return { version: source.version };
    }
    return source;
  });
  const set = async (text: string) => {
    sync.queueEdit(t, {
      ...source,
      originalRows: source.rows,
      rows: [{ ...source.rows[0], text }],
    });
    sync.syncNow(t);
    await vi.advanceTimersByTimeAsync(20);
  };
  await set("");
  expect(sync.getSyncSnapshot(t).phase).toBe("synced");
  await set("last");
  expect(writes).toEqual(["", "last"]);
});
it("syncs other Markdown edits while a new empty paragraph remains locally available after restart", async () => {
  vi.useFakeTimers();
  let sync = await import("./PreviewEditSync");
  const t = { ...target, provider: "obsidian" as const };
  let source: Draft = {
    identity: "p",
    layoutVersion: 3,
    version: "v1",
    rows: [{ id: 0, text: "old", group: 0 }],
  };
  let writes = 0;
  vi.mocked(invoke).mockImplementation(async (name) => {
    if (name === "commit_preview_blocks") {
      writes++;
      source = {
        ...source,
        version: "v2",
        rows: [{ id: 0, text: "new", group: 0 }],
      };
      return { version: source.version };
    }
    return source;
  });
  sync.queueEdit(t, {
    ...source,
    originalRows: source.rows,
    rows: [
      { ...source.rows[0], text: "new" },
      { id: 1_000_000_123, text: "", group: 0 },
    ],
  });
  sync.syncNow(t);
  await vi.advanceTimersByTimeAsync(20);
  expect(writes).toBe(1);
  expect(sync.pendingDraft(t)?.version).toBe("v2");
  vi.clearAllTimers();
  vi.resetModules();
  sync = await import("./PreviewEditSync");
  sync.startPreviewSync();
  await vi.advanceTimersByTimeAsync(800);
  expect(sync.pendingDraft(t)?.rows.map((r) => r.text)).toEqual(["new", ""]);
  expect(writes).toBe(1);
});

it("keeps composing text on a structural heading and on a server-assigned inserted block", async () => {
  const { mergeCraftComposition } = await import("./PreviewCraftMerge");
  const heading = { ...row(1, "标题"), group: null, blockStyle: "h1" as const };
  const start = fresh(["root", "h"], [initial.rows[0], heading], "v1");
  const typed = {
    ...start,
    rows: [start.rows[0], { ...heading, text: "标题中" }],
  };
  expect(mergeCraftComposition(start, typed, start).rows[1].text).toBe(
    "标题中",
  );
  const local = { ...start, rows: [...start.rows, newRow] };
  const changed = {
    ...local,
    rows: [...start.rows, { ...newRow, text: "输入法文字" }],
  };
  const confirmed = fresh(
    ["root", "h", "new-native"],
    [start.rows[0], heading, row(2, newRow.text)],
    "v2",
  );
  const receipt = rebindCraftRows(local, confirmed, {
    localId: newRow.id,
    nativeId: "new-native",
  });
  expect(mergeCraftComposition(local, changed, receipt).rows[2].text).toBe(
    "输入法文字",
  );
});
