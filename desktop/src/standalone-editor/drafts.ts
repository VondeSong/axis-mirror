import { documentName, type WorkingDocument } from "./document";

const storeName = "drafts";
const retired = "retiredAttachmentFolders";
export type JournalDocument = WorkingDocument & { parents?: WorkingDocument[] };
type Draft = { owner: string; updated: number; doc: JournalDocument };
type Retired = { draftId: string; owner: string };
export type Recoverable = { owner: string; name: string; updated: number };
const lockName = (owner: string) => "axis-editor-draft:" + owner;

function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? Error("草稿存储事务失败"));
  });
}

// Each window holds its own Web Lock until teardown. The browser releases
// it on process death. An atomic transfer makes a crashed draft belong to
// exactly one restoring window even when two recovery lists were open.
export async function startDraftSession() {
  const owner = crypto.randomUUID();
  let release!: () => void;
  const lifetime = new Promise<void>(resolve => { release = resolve; });
  await new Promise<void>((resolve, reject) => {
    navigator.locks.request(lockName(owner), async () => { resolve(); await lifetime; }).catch(reject);
  });
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("axis-editor-recovery", 2);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(Error("请关闭仍在使用旧版草稿库的编辑器窗口，再重新打开。")); };
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName, { keyPath: "owner" });
      request.result.createObjectStore(retired, { keyPath: "draftId" });
    };
    request.onsuccess = () => { if (blocked) request.result.close(); else resolve(request.result); };
    request.onerror = () => reject(request.error);
  }).catch(error => { release(); throw error; });

  function change(record: JournalDocument | null) {
    const tx = db.transaction([storeName, retired], "readwrite", { durability: "strict" });
    const store = tx.objectStore(storeName);
    const previous = store.get(owner) as IDBRequest<Draft | undefined>;
    previous.onsuccess = () => {
      retireReplaced(tx, previous.result?.doc, record);
      if (record) store.put({ owner, doc: record, updated: Date.now() } satisfies Draft);
      else store.delete(owner);
    };
    return done(tx);
  }
  // Journal the cleanup in the transaction that relinquishes the old folder.
  // A crash between committing it and removing the native files is retryable.
  function retireReplaced(tx: IDBTransaction, before?: JournalDocument, after?: JournalDocument | null) {
    const queue = tx.objectStore(retired);
    const ids = (doc?: JournalDocument | null) => new Set(
      (doc ? [doc, ...doc.parents ?? []] : []).flatMap(page => page.draftId ? [page.draftId] : []));
    const old = ids(before), active = ids(after);
    for (const draftId of old) if (!active.has(draftId)) queue.put({ draftId, owner } satisfies Retired);
    for (const draftId of active) if (!old.has(draftId)) queue.delete(draftId);
  }
  async function cleanup(remove: (draftId: string) => Promise<void>) {
    const tx = db.transaction(retired);
    const entries = tx.objectStore(retired).getAll() as IDBRequest<Retired[]>;
    await done(tx);
    let failure: unknown;
    for (const item of entries.result) {
      const erase = async () => {
        // Recheck inside the owner lock. A failed OS close may have restored the draft.
        const check = db.transaction(retired);
        const current = check.objectStore(retired).get(item.draftId) as IDBRequest<Retired | undefined>;
        await done(check);
        if (current.result?.owner !== item.owner) return;
        await remove(item.draftId);
        const forget = db.transaction(retired, "readwrite", { durability: "strict" });
        forget.objectStore(retired).delete(item.draftId);
        await done(forget);
      };
      try {
        if (item.owner === owner) await erase();
        else await navigator.locks.request(lockName(item.owner), { ifAvailable: true }, lock => lock && erase());
      } catch (e) { failure ??= e; }
    }
    if (failure) throw failure;
  }
  async function list(): Promise<Recoverable[]> {
    const tx = db.transaction(storeName);
    const all = tx.objectStore(storeName).getAll() as IDBRequest<Draft[]>;
    await done(tx);
    const items: Recoverable[] = [];
    for (const record of all.result) {
      if (record.owner === owner) continue;
      await navigator.locks.request(lockName(record.owner), { ifAvailable: true }, lock => {
        if (lock) items.push({ owner: record.owner, updated: record.updated, name: documentName(record.doc.parents?.[0] ?? record.doc) });
      });
    }
    return items.sort((a, b) => b.updated - a.updated);
  }
  function recover(id: string, discard = false) {
    if (id === owner) return Promise.resolve(null);
    return navigator.locks.request(lockName(id), { ifAvailable: true }, async lock => {
      if (!lock) return null;
      const tx = db.transaction([storeName, retired], "readwrite", { durability: "strict" });
      const store = tx.objectStore(storeName);
      const request = store.get(id) as IDBRequest<Draft | undefined>;
      request.onsuccess = () => {
        const record = request.result;
        if (!record) return;
        if (discard) retireReplaced(tx, record.doc);
        else {
          const previous = store.get(owner) as IDBRequest<Draft | undefined>;
          previous.onsuccess = () => {
            retireReplaced(tx, previous.result?.doc, record.doc);
            store.put({ ...record, owner });
          };
        }
        store.delete(id);
      };
      await done(tx);
      return request.result?.doc ?? null;
    });
  }
  return { change, list, recover, cleanup, close() { db.close(); release(); } };
}
export type DraftSession = Awaited<ReturnType<typeof startDraftSession>>;
