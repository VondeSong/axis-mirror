// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { mergeCraft, mergeCraftComposition, mergeText } from "./PreviewCraftMerge";
import type { Draft } from "./PreviewEditSync";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const target = {
  provider: "obsidian" as const,
  libraryId: "vault",
  documentId: "doc",
  pageId: "page",
};
const draft = (text: string, version = "v1") => ({
  identity: "file",
  version,
  rows: [{ id: 0, text, group: 0 }],
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.resetModules();
  vi.resetAllMocks();
  localStorage.clear();
});
it("reports a verified write with an outstanding index without replaying the note", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const phases: string[] = [];
  const unsubscribe = sync.subscribePreviewSync(target, snapshot => phases.push(snapshot.phase));
  vi.mocked(invoke).mockImplementation(async name => name === "commit_preview_blocks"
    ? { version:"v2", cacheUpdated:true, indexFlushed:false, indexWarning:"索引待刷新" }
    : draft("new", "v2"));
  sync.queueEdit(target, draft("new"));
  await vi.advanceTimersByTimeAsync(1100);
  sync.syncNow(target);
  await vi.advanceTimersByTimeAsync(100);
  expect(phases).toEqual(["dirty", "saved_local", "syncing", "synced_index_warn"]);
  expect(sync.pendingDraft(target)).toBeUndefined();
  const reads = vi.mocked(invoke).mock.calls.filter(([name]) => name === "load_preview_blocks");
  expect(reads).toHaveLength(1);
  expect(reads[0][1]).toMatchObject({refreshCache:true, knownVersion:"v2"});
  sync.syncNow(target);
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "commit_preview_blocks")).toHaveLength(1);
  unsubscribe();
});

it("reads new Obsidian notes as v4 and replays a persisted v3 draft on its source layout", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const legacy = { ...draft("old"), layoutVersion: 3 };
  vi.mocked(invoke).mockResolvedValue(legacy);
  await sync.readSource(target);
  expect(invoke).toHaveBeenLastCalledWith("load_preview_blocks", expect.objectContaining({layoutVersion:4}));
  localStorage.setItem("hub.preview-outbox." + sync.editKey(target), JSON.stringify({target, draft:legacy, revision:1}));
  sync.startPreviewSync();
  expect(() => sync.queueEdit(target, {...legacy,layoutVersion:4})).toThrow("布局版本");
  await sync.readSource(target);
  expect(invoke).toHaveBeenLastCalledWith("load_preview_blocks", expect.objectContaining({layoutVersion:3}));
  const {canonicalNoteMatch} = await import("./PreviewNoteStructure");
  expect(canonicalNoteMatch(legacy,{...legacy,layoutVersion:4})).toBe(false);
  await vi.advanceTimersByTimeAsync(600);
  expect(invoke).toHaveBeenCalledWith("commit_preview_blocks", expect.objectContaining({layoutVersion:3, rows:legacy.rows}));
  expect(sync.pendingDraft(target)).toBeUndefined();
});

it("restores a long v4 draft and verifies the complete protected JSON after a write", async () => {
  vi.useFakeTimers();
  let sync = await import("./PreviewEditSync");
  const protectedRow = { id: 5, group: null, text: '~~~json\n{"data":"' + "内容".repeat(72_000) + '"}\n~~~' };
  const original = { ...draft("old"), layoutVersion: 4, rows: [...draft("old").rows, protectedRow] };
  const wanted = { ...original, originalRows: original.rows, rows: [...draft("new").rows, protectedRow] };
  const key = "hub.preview-outbox." + sync.editKey(target);
  sync.queueEdit(target, wanted);
  sync.flushDocument(target);
  vi.clearAllTimers();
  vi.resetModules();
  sync = await import("./PreviewEditSync");
  let remote = original;
  let writes = 0;
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name !== "commit_preview_blocks") return remote;
    const journal = localStorage.getItem(key)!;
    const inFlight = JSON.parse(journal).inFlight;
    expect(new TextEncoder().encode(journal).byteLength).toBeLessThan(8 * 1024 * 1024);
    expect(inFlight.step.rows).toEqual(wanted.rows);
    expect((args as Draft).rows).toEqual(wanted.rows);
    writes++;
    remote = { ...original, version: "v2", rows: wanted.rows };
    return { version: "v2", indexFlushed: true };
  });
  sync.startPreviewSync();
  expect(sync.pendingDraft(target)).toEqual(wanted);
  await vi.advanceTimersByTimeAsync(1000);
  expect(writes).toBe(1);
  expect(sync.getSyncSnapshot(target).phase).toBe("synced");
  expect(localStorage.getItem(key)).toBeNull();
});

it("pauses a rejected v4 file-size proposal and commits a corrected revision", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  let remote = { ...draft("original"), layoutVersion: 4 };
  const writes: string[] = [];
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "load_preview_blocks") return remote;
    const text = (args as Draft).rows[0].text;
    writes.push(text);
    if (text.length > 512 * 1024) throw "修改后的笔记超过 512 KiB";
    remote = {...draft(text, "v2"), layoutVersion: 4};
    return {version:"v2"};
  });
  const oversized = {...remote, rows: draft("x".repeat(512 * 1024 + 1)).rows, originalRows: remote.rows};
  sync.queueEdit(target, oversized);
  await vi.advanceTimersByTimeAsync(6000);
  expect(writes).toHaveLength(1);
  expect(sync.pendingDraft(target)).toBe(oversized);
  expect(sync.getSyncSnapshot(target).phase).toBe("blocked");
  expect(JSON.parse(localStorage.getItem("hub.preview-outbox." + sync.editKey(target))!).inFlight).toBeUndefined();
  sync.queueEdit(target, {...oversized, rows: draft("fits").rows});
  await vi.advanceTimersByTimeAsync(3500);
  expect(writes[1]).toBe("fits");
  expect(sync.getSyncSnapshot(target).phase).toBe("synced");
});

it("keeps a v4 draft when its replay record exceeds the profile limit and permits a smaller edit", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const { initializeUserProfileStorage } = await import("./UserProfileStorage");
  const key = "hub.preview-outbox." + sync.editKey(target);
  const values: Record<string, string> = {};
  const rows = Array.from({length: 42_000}, (_, i) => ({id: i * 3, group: 0, text: "A"}));
  const original = { ...draft("unused"), layoutVersion: 4, rows };
  const wanted = { ...original, originalRows: rows, rows: [{...rows[0], text:"B"}, ...rows.slice(1)] };
  let remote: Draft = original;
  const writes: string[] = [];
  vi.stubGlobal("__TAURI_INTERNALS__", {invoke});
  try {
    vi.mocked(invoke).mockImplementation(async (name, args) => {
      if (name === "load_user_profile") return {contextId:"profile", initialized:true, values};
      if (name === "save_user_profile_changes") {
        for (const {key, value} of (args as {changes: {key:string; value:string|null}[]}).changes)
          if (value === null) delete values[key]; else values[key] = value;
        return;
      }
      if (name === "load_preview_blocks") return remote;
      if (name !== "commit_preview_blocks") throw Error(String(name));
      const proposed = (args as Draft).rows;
      writes.push(proposed[0].text);
      remote = {...original, version:"v2", rows:proposed};
      return {version:"v2"};
    });
    await initializeUserProfileStorage();
    sync.queueEdit(target, wanted);
    await vi.advanceTimersByTimeAsync(3500);
    expect(writes).toEqual([]);
    expect(sync.getSyncSnapshot(target).message).toContain("8 MB");
    expect(JSON.parse(values[key]).draft.rows[0].text).toBe("B");
    expect(JSON.parse(values[key]).inFlight).toBeUndefined();

    const tooLarge = { ...wanted, rows: [{...rows[0], text:"X".repeat(8 * 1024 * 1024)}] };
    sync.queueEdit(target, tooLarge);
    await vi.advanceTimersByTimeAsync(3500);
    expect(sync.pendingDraft(target)).toBe(tooLarge);
    expect(sync.getSyncSnapshot(target).phase).not.toBe("saved_local");
    expect(sync.getSyncSnapshot(target).message).toContain("8 MB");
    expect(JSON.parse(values[key]).draft.rows[0].text).toBe("B");
    expect(writes).toEqual([]);
    sync.queueEdit(target, { ...wanted, rows: [{...rows[0], text:"C"}] });
    await vi.advanceTimersByTimeAsync(3500);
    expect(writes).toEqual(["C"]);
    expect(sync.getSyncSnapshot(target).phase).toBe("synced");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("preserves legacy Craft drafts without retrying or checkpointing them", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const craft = {...target, provider: "craft" as const};
  const key = "hub.preview-outbox." + sync.editKey(craft);
  const legacyKey = "hub.preview-edit." + sync.editKey(craft);
  const saved = JSON.stringify({target: craft, draft: draft("saved"), revision: 1});
  localStorage.setItem(key, saved);
  localStorage.setItem(legacyKey, "old editor draft");
  sync.startPreviewSync();
  sync.queueEdit(craft, draft("changed"));
  sync.syncNow(craft);
  await sync.retryPreviewIndex(craft);
  sync.resolveFromSource(craft);
  await expect(sync.discardDraft(craft)).rejects.toThrow("只读");
  sync.checkpointPreviewEdits();
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(16000);
  expect(sync.listPendingTargets()).toEqual([]);
  expect(sync.pendingDraft(craft)).toBeUndefined();
  expect(localStorage.getItem(key)).toBe(saved);
  expect(localStorage.getItem(legacyKey)).toBe("old editor draft");
  expect(invoke).not.toHaveBeenCalled();
  vi.mocked(invoke).mockResolvedValue(draft("live"));
  await sync.readSource(craft, true);
  expect(invoke).toHaveBeenCalledWith("load_craft_preview_blocks", expect.objectContaining({
    refreshCache: true, layoutVersion: 3, includePageTitle: true,
  }));
});

it.each(["retained", "rollback", "same paragraph", "replacement", "swapped", "duplicate", "changed after review"])(
  "reconciles late full-note saves against the write receipt (%s)", async kind => {
    vi.useFakeTimers();
    let sync = await import("./PreviewEditSync");
    const snapshot = (a: string, b: string, version: string): Draft => ({
      identity: "file", version,
      rows: [{ id: 0, text: a, group: 0 }, { id: a.length + 2, text: b, group: 0 }],
    });
    let remote = snapshot("A", "B", "base");
    const local = { ...remote, originalRows: remote.rows, rows: remote.rows.map(
      (r, i) => i === 0 ? { ...r, text: "axis" } : r) };
    const writes: string[][] = [];
    vi.mocked(invoke).mockImplementation(async (name, args) => {
      if (name === "load_preview_blocks") return remote;
      const texts = (args as Draft).rows.map(r => r.text);
      writes.push(texts);
      if (writes.length === 1) {
        sync.queueEdit(target, { ...local, rows: [{ ...local.rows[0], text: "axis typing" }, local.rows[1]] });
        remote = snapshot(kind === "retained" ? "axis" : kind === "same paragraph" ? "external A" : "A", "external B", "late");
        if (kind === "replacement") remote.identity = "replacement";
        if (kind === "swapped") remote = snapshot("B", "A", "moved");
        if (kind === "duplicate") remote = snapshot("A", "A", "ambiguous");
      } else remote = snapshot(texts[0], texts[1], "merged");
    });
    sync.queueEdit(target, local);
    await vi.advanceTimersByTimeAsync(12000);
    if (kind !== "retained") {
      expect(writes).toEqual([["axis", "B"]]);
      vi.resetModules();
      sync = await import("./PreviewEditSync");
      sync.startPreviewSync();
      await vi.advanceTimersByTimeAsync(120000);
      const review = await sync.reviewNoteRecovery(target);
      expect(writes).toHaveLength(1);
      if (["replacement", "swapped", "duplicate", "same paragraph"].includes(kind)) {
        expect(review.merged).toBeUndefined();
        expect(review.differences.length).toBeGreaterThan(0);
        return;
      }
      expect(review.merged?.rows.map(r => r.text)).toEqual(["axis typing", "external B"]);
      if (kind === "changed after review") remote = snapshot("A", "newer B", "later");
      sync.applyNoteRecovery(target, review);
      await vi.advanceTimersByTimeAsync(6000);
      if (kind === "changed after review") {
        expect(writes).toHaveLength(1);
        expect(sync.pendingMessage(target)).toContain("重新查看差异");
        expect((await sync.reviewNoteRecovery(target)).merged?.rows.map(r => r.text))
          .toEqual(["axis typing", "newer B"]);
        return;
      }
    }
    expect(writes).toEqual([["axis", "B"], ["axis typing", "external B"]]);
    expect(sync.pendingDraft(target)).toBeUndefined();
  },
);

it("pauses after three proven pre-write rejections and retains the note", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const source = draft("base");
  vi.mocked(invoke).mockImplementation(async name => {
    if (name === "load_preview_blocks") return source;
    throw "原笔记已变化或被替换；草稿已保留，请重新准备修改";
  });
  const wanted = { ...draft("wanted"), originalRows: source.rows };
  sync.queueEdit(target, wanted);
  await vi.advanceTimersByTimeAsync(120000);
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "commit_preview_blocks")).toHaveLength(3);
  expect(sync.pendingDraft(target)).toEqual(wanted);
});

it.each(["other paragraph", "same paragraph", "replacement"])(
  "rechecks the source after losing the note lock race (%s)",
  async (change) => {
    vi.useFakeTimers();
    const sync = await import("./PreviewEditSync");
    let remote: Draft = {
      ...draft("base"),
      rows: ["one", "two"].map((text, id) => ({ id, text, group: 0 })),
    };
    let attempts = 0;
    vi.mocked(invoke).mockImplementation(async (name, args) => {
      if (name === "load_preview_blocks") return remote;
      if (++attempts === 1) {
        remote = {
          ...remote, version: "v2",
          identity: change === "replacement" ? "other file" : remote.identity,
          rows: remote.rows.map((r, i) => i === (change === "same paragraph" ? 1 : 0)
            ? { ...r, text: "external" } : r),
        };
        throw "原笔记已变化或被替换；草稿已保留，请重新准备修改";
      }
      remote = { ...remote, rows: (args as Draft).rows };
    });
    const wanted = {
      ...remote, originalRows: remote.rows,
      rows: [remote.rows[0], { ...remote.rows[1], text: "local" }],
    };
    sync.queueEdit(target, wanted);
    await vi.advanceTimersByTimeAsync(10000);
    if (change === "other paragraph") {
      expect(attempts).toBe(2);
      expect(remote.rows.map(r => r.text)).toEqual(["external", "local"]);
      expect(sync.pendingDraft(target)).toBeUndefined();
    } else {
      expect(attempts).toBe(1);
      expect(sync.pendingDraft(target)).toEqual(wanted);
    }
  },
);
describe("双端编辑", () => {
  function richPage(label: string, title: string, destination = "block://original"): Draft {
    const markdown = "[" + label + "](" + destination + ")";
    return {
      identity: "page", version: markdown + title,
      base: [{ id: "link", markdown }, { id: "child", title }],
      rows: [
        { id: 0, text: markdown, group: null, moveGroup: 0, editKind: "rich",
          rich: { runs: [{ start: 1, end: 1 + label.length, marks: ["link"] }] } },
        { id: 1, text: title, group: null, moveGroup: 0, editKind: "pageTitle" },
      ],
    };
  }
  it("keeps the remote link target and offers local labels only on compatible markup", () => {
    const before = richPage("旧名称", "子页");
    const wanted = { ...before, rows: richPage("新名称更长", "子页").rows };
    for (const [target, allowLocal] of [["block://original", true], ["block://other", false]] as const) {
      const remote = richPage("来源文字", "子页", target);
      const conflict = mergeCraft(wanted, remote);
      expect(conflict.proposal.rows[0]).toEqual(remote.rows[0]);
      expect(conflict.draft.rows[0]).toEqual(wanted.rows[0]);
      expect(conflict.draft.conflicts?.link).toMatchObject({allowLocal, remoteRich: remote.rows[0].rich});
    }
    const merged = mergeCraft(wanted, richPage("旧名称", "外部改子页"));
    expect(merged.conflicted).toBe(false);
    expect(merged.proposal.rows[0]).toEqual(wanted.rows[0]);
    expect(merged.proposal.rows[1].text).toBe("外部改子页");
  });
  it("puts composed text on its acknowledged native ID after rows move and preserves other remote edits", () => {
    const start = richPage("第一次", "子页");
    const typed = {...start, rows: richPage("第二次输入", "子页").rows};
    const remote = richPage("第一次", "远端子页");
    const receipt = {...remote, base: [...remote.base!].reverse(),
      rows: [...remote.rows].reverse().map((row, id) => ({...row, id}))};
    const merged = mergeCraftComposition(start, typed, receipt);
    expect(merged.base).toBe(receipt.base);
    expect(merged.rows).toEqual([receipt.rows[0], {...typed.rows[0], id: 1}]);
    expect(merged.conflicts).toEqual({});
  });
  it("combines disjoint Chinese edits and identifies overlapping edits", () => {
    expect(mergeText("第一段结尾", "甲第一段结尾", "第一段结尾乙")).toBe(
      "甲第一段结尾乙",
    );
    expect(mergeText("正文", "甲", "乙")).toBeNull();
  });
  it("keeps a conflicting block and propagates the other block", () => {
    const page = {
      identity: "page",
      version: "a",
      base: [
        { id: "A", markdown: "一" },
        { id: "B", markdown: "二" },
      ],
      rows: [
        { id: 0, group: 0, text: "甲" },
        { id: 1, group: 0, text: "乙" },
      ],
    };
    const latest = {
      ...page,
      version: "b",
      base: [
        { id: "A", markdown: "丙" },
        { id: "B", markdown: "二" },
      ],
      rows: [
        { id: 0, group: 0, text: "丙" },
        { id: 1, group: 0, text: "二" },
      ],
    };
    const merged = mergeCraft(page, latest);
    expect(merged.proposal.rows.map((r) => r.text)).toEqual(["丙", "乙"]);
    expect(merged.draft.conflicts?.A).toEqual({
      base: "一",
      local: "甲",
      remote: "丙",
    });
  });
  it("coalesces typing, retains new input while awaiting acknowledgement", async () => {
    vi.useFakeTimers();
    const sync = await import("./PreviewEditSync");
    let release!: () => void;
    vi.mocked(invoke).mockImplementation(async (name) => {
      if (name === "commit_preview_blocks")
        return new Promise<void>((r) => {
          release = r;
        });
      return draft("第二次", "v2");
    });
    sync.queueEdit(target, draft("第一次"));
    await vi.advanceTimersByTimeAsync(600);
    sync.queueEdit(target, draft("第二次"));
    await vi.advanceTimersByTimeAsync(999);
    expect(localStorage.length).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(localStorage.length).toBe(1);
    expect(invoke).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    sync.queueEdit(target, draft("第三次"));
    release();
    await vi.advanceTimersByTimeAsync(1);
    expect(sync.pendingDraft(target)?.rows[0].text).toBe("第三次");
    expect(sync.pendingDraft(target)?.version).toBe("v2");
  });
  it("resumes on startup and retries only the read after a confirmed write", async () => {
    vi.useFakeTimers();
    const sync = await import("./PreviewEditSync");
    const d = draft("在线后保存");
    localStorage.setItem(
      "hub.preview-outbox." + sync.editKey(target),
      JSON.stringify({ target, draft: d, revision: 6 }),
    );
    vi.mocked(invoke)
      .mockResolvedValueOnce("ok")
      .mockRejectedValueOnce("读取超时")
      .mockResolvedValueOnce({ ...d, version: "v2" });
    sync.startPreviewSync();
    await vi.advanceTimersByTimeAsync(3501);
    expect(vi.mocked(invoke).mock.calls.map((c) => c[0])).toEqual([
      "commit_preview_blocks",
      "load_preview_blocks",
      "load_preview_blocks",
    ]);
    expect(sync.pendingDraft(target)).toBeUndefined();
  });
  it("checkpoints continuous input at five seconds and starts a batch by fifteen", async () => {
    vi.useFakeTimers();
    const sync = await import("./PreviewEditSync");
    vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
    for (let i = 0; i < 30; i++) {
      sync.queueEdit(target, draft(String(i)));
      await vi.advanceTimersByTimeAsync(500);
      if (i === 9) expect(localStorage.length).toBe(1);
      if (i < 29) expect(invoke).not.toHaveBeenCalled();
    }
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

it("rebinds note byte offsets and preserves external edits in another paragraph", async () => {
  vi.useFakeTimers();
  const sync = await import("./PreviewEditSync");
  const originalRows = [
    { id: 0, group: 0, text: "one" },
    { id: 5, group: 0, text: "two" },
  ];
  let remote = {
    identity: "file",
    version: "v2",
    rows: [
      { id: 0, group: 0, text: "longer one" },
      { id: 12, group: 0, text: "two" },
    ],
  };
  vi.mocked(invoke).mockImplementation(async (name, args) => {
    if (name === "load_preview_blocks") return remote;
    const sent = args as typeof remote;
    expect(sent.version).toBe("v2");
    expect(sent.rows.map((r) => r.id)).toEqual([0, 12]);
    remote = { ...remote, rows: sent.rows, version: "v3" };
  });
  sync.queueEdit(target, {
    identity: "file",
    version: "v1",
    originalRows,
    rows: [originalRows[0], { ...originalRows[1], text: "updated two" }],
  });
  await vi.advanceTimersByTimeAsync(3000);
  expect(remote.rows.map((r) => r.text)).toEqual(["longer one", "updated two"]);
  expect(sync.pendingDraft(target)).toBeUndefined();
});

it.each(["file", "replacement"])(
  "keeps a legacy successful write receipt when readback differs (%s)",
  async (identity) => {
    vi.useFakeTimers();
    const sync = await import("./PreviewEditSync");
    const wanted = draft("local");
    const key = "hub.preview-outbox." + sync.editKey(target);
    localStorage.setItem(
      key,
      JSON.stringify({
        target,
        revision: 8,
        draft: wanted,
        confirmed: wanted,
        confirmedRevision: 8,
      }),
    );
    vi.mocked(invoke).mockResolvedValue({
      ...draft("external", "v2"),
      identity,
    });
    sync.startPreviewSync();
    await vi.advanceTimersByTimeAsync(501);
    expect(vi.mocked(invoke).mock.calls.map((c) => c[0])).toEqual([
      "load_preview_blocks",
    ]);
    expect(sync.pendingDraft(target)).toEqual(wanted);
    expect(JSON.parse(localStorage.getItem(key)!).confirmed).toEqual(wanted);
  },
);
