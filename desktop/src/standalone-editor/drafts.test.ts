import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startDraftSession, type DraftSession } from "./drafts";
import type { WorkingDocument } from "./document";

const sessions: DraftSession[] = [];
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  const held = new Set<string>();
  Object.defineProperty(navigator, "locks", { configurable: true, value: {
    async request(name: string, options: object | ((lock: object) => unknown), callback?: (lock: object | null) => unknown) {
      const handle = typeof options === "function" ? options : callback!;
      if (held.has(name)) return callback!(null);
      held.add(name);
      try { return await handle({ name }); } finally { held.delete(name); }
    },
  } });
});
afterEach(() => {
  for (const session of sessions.splice(0)) session.close();
  Reflect.deleteProperty(navigator, "locks");
  vi.unstubAllGlobals();
});
async function windowSession() {
  const session = await startDraftSession();
  sessions.push(session);
  return session;
}
const doc = (content: string): WorkingDocument => ({ file: null, body: { mode: "source", content } });

it("upgrades the existing journal without losing older drafts without a staging folder", async () => {
  const previous = doc("旧版尚未保存的文字");
  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("axis-editor-recovery", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("drafts", { keyPath: "owner" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("drafts", "readwrite");
      tx.objectStore("drafts").put({ owner: "previous", doc: previous, updated: Date.now() });
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  });
  const session = await windowSession();
  expect((await session.list()).map(item => item.owner)).toEqual(["previous"]);
  expect(await session.recover("previous")).toEqual(previous);
  const remove = vi.fn();
  await session.cleanup(remove);
  expect(remove).not.toHaveBeenCalled();
});

it("protects a live window, atomically transfers an abandoned draft once and isolates the other window", async () => {
  const original = await windowSession(), left = await windowSession(), right = await windowSession();
  await original.change(doc("尚未保存的正文"));
  await right.change(doc("另一个窗口"));
  expect(await left.list()).toEqual([]);
  original.close();
  const [item] = await left.list();
  expect(await right.list()).toEqual([item]);
  const recovered = await Promise.all([left.recover(item.owner), right.recover(item.owner)]);
  expect(recovered).toEqual([doc("尚未保存的正文"), null]);
  await left.change(null);
  right.close();
  const [other] = await left.list();
  expect(await left.recover(other.owner)).toEqual(doc("另一个窗口"));
});

it("persists the latest edit in write order and deletes only the selected abandoned draft", async () => {
  const a = await windowSession(), b = await windowSession();
  await Promise.all([a.change(doc("甲")), a.change(doc("乙"))]);
  a.close();
  const [item] = await b.list();
  expect(await b.recover(item.owner, true)).toEqual(doc("乙"));
  expect(await b.list()).toEqual([]);
});

it("transfers attachment ownership on recovery and retries only retired folders after a crash", async () => {
  const a = await windowSession(), b = await windowSession(), c = await windowSession();
  const left = { ...doc("图片"), draftId: crypto.randomUUID() };
  const right = { ...doc("另一个窗口的附件"), draftId: crypto.randomUUID() };
  const replaced = { ...doc("放弃并恢复"), draftId: crypto.randomUUID() };
  const remove = vi.fn().mockResolvedValue(undefined);
  await a.change(left);
  await b.change(right);
  await c.change(replaced);
  a.close();
  const [available] = await c.list();
  expect(await c.recover(available.owner)).toEqual(left);
  await c.cleanup(remove);
  expect(remove.mock.calls).toEqual([[replaced.draftId]]);
  await c.change(null);
  // Another live process cannot race a failed OS close / restoration.
  await b.cleanup(remove);
  await c.change(left);
  await c.cleanup(remove);
  expect(remove).toHaveBeenCalledTimes(1);
  c.close();
  const [discarded] = await b.list();
  expect(await b.recover(discarded.owner, true)).toEqual(left);
  remove.mockRejectedValueOnce(Error("文件正被占用"));
  await expect(b.cleanup(remove)).rejects.toThrow("占用");
  b.close();
  const restarted = await windowSession();
  await restarted.cleanup(remove);
  expect(remove.mock.calls).toEqual([[replaced.draftId], [left.draftId], [left.draftId]]);
  const [other] = await restarted.list();
  expect(await restarted.recover(other.owner)).toEqual(right);
  await restarted.cleanup(remove);
  expect(remove).toHaveBeenCalledTimes(3);
});

it("retains an untitled parent's folder through nested navigation and crash recovery", async () => {
  const editing = await windowSession();
  const parent = { ...doc("父页"), draftId: crypto.randomUUID() };
  const child = doc("子页"), leaf = doc("孙页");
  await editing.change(parent);
  await editing.change({ ...child, parents: [parent] });
  await editing.change({ ...leaf, parents: [parent, child] });
  const remove = vi.fn();
  await editing.cleanup(remove);
  expect(remove).not.toHaveBeenCalled();
  editing.close();
  const reopened = await windowSession();
  const [item] = await reopened.list();
  expect(await reopened.recover(item.owner)).toEqual({ ...leaf, parents: [parent, child] });
  await reopened.change(parent);
  await reopened.cleanup(remove);
  expect(remove).not.toHaveBeenCalled();
  await reopened.change(null);
  await reopened.cleanup(remove);
  expect(remove.mock.calls).toEqual([[parent.draftId]]);
});
