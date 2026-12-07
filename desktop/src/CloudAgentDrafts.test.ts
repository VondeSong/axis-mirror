import "fake-indexeddb/auto";
import { readRetiredDrafts } from "./RetiredAgentDrafts";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it } from "vitest";
import { composerDraftKey, flushComposerDrafts, loadComposerDrafts, saveComposerDraft, type ComposerDraft } from "./CloudAgentDrafts";
import { outbox, setOutboxDelivery, type DraftTurn } from "./CloudAgentMedia";
import { openCloudAgentLocalStorage } from "./CloudAgentLocalStorage";

const draft = (text: string): ComposerDraft => ({ text, attachments: [], skillVersion: "", skillPaths: [] });
const turn = (id: string): DraftTurn => ({ thread: "thread", turn: id, text: "已点击发送的问题", attachments: [], created: 1 });
beforeEach(async () => { await flushComposerDrafts(); globalThis.indexedDB = new IDBFactory(); });

it("reopens separate drafts with their images/material/model and isolates device bindings", async () => {
  const full = { ...draft("请核对报告"), attachments: [{ name: "原图.png", mime: "image/png", data: "YQ==" }], material: { id: "doc", title: "资料", source: "local", text: "原文", sha256: "sha" }, selection: { model: "model", effort: "low" } };
  await Promise.all([saveComposerDraft("device", "thread", full), saveComposerDraft("device", "new", draft("另一个问题")), saveComposerDraft("other", "thread", draft("其他连接"))]);
  expect(await loadComposerDrafts("device")).toEqual(new Map([["new", draft("另一个问题")], ["thread", full]]));
  expect(await loadComposerDrafts("other")).toEqual(new Map([["thread", draft("其他连接")]]));
  expect(await outbox("device")).toBeUndefined();
});

it("serializes edits and deletes only an explicitly emptied draft", async () => {
  await Promise.all([saveComposerDraft("device", "one", draft("旧内容")), saveComposerDraft("device", "one", draft("最新内容")), saveComposerDraft("device", "two", draft("保留"))]);
  expect((await loadComposerDrafts("device")).get("one")?.text).toBe("最新内容");
  await saveComposerDraft("device", "one", draft(""));
  expect(await loadComposerDrafts("device")).toEqual(new Map([["two", draft("保留")]]));
});

it("atomically hands the composer to the outbox without reviving an already sent question", async () => {
  const saving = saveComposerDraft("device", "thread", draft("请核对报告"));
  await outbox("device", turn("first"), undefined, "thread");
  await saving;
  expect(await loadComposerDrafts("device")).toEqual(new Map());
  expect(await outbox("device")).toEqual(turn("first"));
  await outbox("device", null, "unrelated");
  expect(await outbox("device")).toEqual(turn("first"));
  await outbox("device", null, "first");
  expect(await outbox("device")).toBeUndefined();
});

it("keeps both drafts and the original pending turn when a second send conflicts", async () => {
  await outbox("device", turn("first"));
  await saveComposerDraft("device", "thread", draft("不覆盖旧请求"));
  await expect(outbox("device", turn("second"), undefined, "thread")).rejects.toThrow("另有一条消息待确认");
  expect(await outbox("device")).toEqual(turn("first"));
  expect((await loadComposerDrafts("device")).get("thread")?.text).toBe("不覆盖旧请求");
});

it("restores a rejected turn to an empty composer without overwriting a newer draft", async () => {
  const original = turn("old");
  const restored = draft(original.text);
  await outbox("device", original);
  await saveComposerDraft("device", original.thread, draft("New draft"));
  await expect(outbox("device", null, original.turn, original.thread, restored)).rejects.toThrow("当前输入框");
  expect(await outbox("device")).toEqual(original);
  expect((await loadComposerDrafts("device")).get(original.thread)).toEqual(draft("New draft"));
  await saveComposerDraft("device", original.thread, draft(""));
  await outbox("device", null, original.turn, original.thread, restored);
  expect(await outbox("device")).toBeUndefined();
  expect((await loadComposerDrafts("device")).get(original.thread)).toEqual(restored);
});

it("persists delivery receipts without changing the frozen message or reviving a removed turn", async () => {
  const original = { ...turn("first"), attachments: [{ name: "file.png", mime: "image/png", data: "YQ==" }] };
  const prepared = { phase: "prepared", composerThread: "new" } as const;
  await outbox("device", { ...original, delivery: prepared });
  expect(await outbox("device")).toEqual({ ...original, delivery: prepared });
  await setOutboxDelivery("device", original.turn, { phase: "checking" }, "prepared");
  await expect(setOutboxDelivery("device", original.turn, { phase: "checking" }, "prepared")).rejects.toThrow("状态已更新");
  const rejected = { phase: "rejected", error: "明确拒收" } as const;
  await setOutboxDelivery("device", original.turn, rejected);
  expect(await outbox("device")).toEqual({ ...original, delivery: rejected });
  await outbox("device", null, original.turn);
  await expect(setOutboxDelivery("device", original.turn, rejected)).rejects.toThrow("状态已更新");
  expect(await outbox("device")).toBeUndefined();
});

it("can retry an older outbox record that has no persisted receipt", async () => {
  const legacy = turn("legacy");
  const db = await openCloudAgentLocalStorage();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("pending", "readwrite");
    tx.objectStore("pending").put(legacy, "device");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  expect(await outbox("device")).toEqual(legacy);
  await setOutboxDelivery("device", legacy.turn, { phase: "checking" });
  expect(await outbox("device")).toEqual(legacy);
});

it("reports an unreadable draft without deleting it or a historical outbox", async () => {
  const db = await openCloudAgentLocalStorage();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("pending", "readwrite");
    tx.objectStore("pending").put({ text: 123 }, composerDraftKey("device", "thread"));
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
  db.close();
  await outbox("device", turn("first"));
  await expect(loadComposerDrafts("device")).rejects.toThrow("原数据已保留");
  expect(await outbox("device")).toEqual(turn("first"));
  await expect(loadComposerDrafts("device")).rejects.toThrow();
});

it("reads surviving retired gateway drafts without exposing personal drafts or consuming the outbox", async () => {
  const binding = "a".repeat(64);
  await saveComposerDraft(binding, "new", draft("旧草稿"));
  await saveComposerDraft("personal-api-v1-openai", "new", draft("个人草稿"));
  await outbox(binding, turn("original"));
  const items = await readRetiredDrafts();
  expect(items.map(item => item.text).sort()).toEqual(["已点击发送的问题", "旧草稿"].sort());
  expect(await outbox(binding)).toEqual(turn("original"));
});

it("claims an unconfigured draft once even when the WebView reopened after native setup", async () => {
  const initial = {...draft("第一行\n第二行"), attachments:[{name:"photo.png",mime:"image/png",data:"YQ=="}]};
  await saveComposerDraft("unconfigured","new",initial);
  expect((await loadComposerDrafts("personal-api-v1-deepseek")).get("new")).toEqual(initial);
  expect((await loadComposerDrafts("unconfigured")).size).toBe(0);
  expect((await loadComposerDrafts("personal-api-v1-openai")).size).toBe(0);
  expect(await outbox("personal-api-v1-deepseek")).toBeUndefined();
});
it("keeps a deliberately cleared transferred draft independent of the other provider", async () => {
  await saveComposerDraft("personal-api-v1-openai","new",{...draft(""),keepsEmptyText:true});
  expect((await loadComposerDrafts("personal-api-v1-openai")).get("new")?.text).toBe("");
});
