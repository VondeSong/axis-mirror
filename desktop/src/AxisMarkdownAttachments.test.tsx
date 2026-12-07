// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@tiptap/pm/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AxisMarkdownEditor from "./AxisMarkdownEditor";
import { maximumAttachmentSize, type AxisAttachment } from "./AxisAttachmentSource";
import type { Row } from "./PreviewEditSync";

const path = { path: "D:/notes/a.md" };
const picker = createRef<HTMLInputElement>();
const makeFile = (name: string, image = false) => {
  const href = "axis-attachments/" + "f".repeat(64) + (image ? ".png" : ".pdf");
  return { href, name, image, markdown: (image ? "!" : "") + "[" + name + "](" + href + ")" };
};
const backend = { importFile: vi.fn(), readImage: vi.fn(), openFile: vi.fn(), statFile: vi.fn() };
const initial = [{ id: 0, text: "甲乙", group: 0 }];
const change = vi.fn<(rows: Row[]) => void>();
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.resetAllMocks();
  backend.statFile.mockResolvedValue({ size: 1126 });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() }));
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [new DOMRect()] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Reflect.deleteProperty(Range.prototype, "getClientRects");
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const render = (rows: Row[] = initial, key = "A", version = "v1") => act(async () => root.render(
  <AxisMarkdownEditor documentKey={key} sourceVersion={version} rows={rows} onChange={change}
    initialRowId={rows[0].id} initialOffset={1}
    attachments={{ picker, backend, target: () => key === "A" ? path : { path: "D:/notes/b.md" } }} />));
const editor = () => host.querySelector<HTMLElement>('[role="textbox"]')!;
function paste(text: string, files: File[] = []) {
  return act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files, getData: () => text } });
    editor().dispatchEvent(event);
  });
}
function deferred() {
  let finish!: (value: AxisAttachment) => void;
  backend.importFile.mockImplementationOnce(() => new Promise<AxisAttachment>(resolve => { finish = resolve; }));
  return (item: AxisAttachment) => act(async () => finish(item));
}

it("maps the pasted screenshot before subsequent typing, keeps the live caret, previews without rereading and undoes the insertion alone", async () => {
  await render();
  const item = makeFile("截图.png", true), file = new File(["pixels"], item.name);
  const finish = deferred();
  await paste("clipboard fallback", [file]);
  await paste("继续");
  expect(change.mock.lastCall?.[0][0].text).toBe("甲继续乙");
  await finish(item);
  expect(backend.importFile).toHaveBeenCalledWith(path, file);
  expect(change.mock.lastCall?.[0].map(r => r.text)).toEqual(["甲", item.markdown, "继续乙"]);
  expect(editor().querySelector<HTMLImageElement>("img")?.alt).toBe(item.name);
  expect(backend.readImage).not.toHaveBeenCalled();
  expect(document.getSelection()?.anchorOffset).toBe(2);
  await act(async () => { editor().dispatchEvent(new KeyboardEvent("keydown", { key: "z", keyCode: 90, ctrlKey: true, bubbles: true })); });
  expect(change.mock.lastCall?.[0].map(r => r.text)).toEqual(["甲继续乙"]);
});
it("uses the picker and drop coordinates, opens a saved file, reads a reopened picture, and blocks drops on protected content", async () => {
  const picture = makeFile("重开.png", true), item = makeFile("报告.pdf");
  backend.readImage.mockResolvedValue(new Blob(["pixels"]));
  backend.importFile.mockResolvedValue(item);
  backend.openFile.mockResolvedValue(undefined);
  await render([initial[0], { id: 3, group: 0, text: picture.markdown },
    { id: 6, text: "<!--不可改-->", group: null }, { id: 11, group: 1, text: "末段" }]);
  expect(backend.readImage).toHaveBeenCalledWith(path, picture.href);
  expect(editor().querySelector<HTMLImageElement>("img")?.alt).toBe(picture.name);
  const file = new File(["bytes"], item.name);
  Object.defineProperty(picker.current!, "files", { configurable: true, value: [file] });
  await act(async () => { picker.current!.click(); picker.current!.dispatchEvent(new Event("change")); });
  const open = editor().querySelector<HTMLButtonElement>(".axis-attachment-card")!;
  expect(open.querySelector("strong")?.textContent).toBe(item.name);
  expect(open.textContent).toContain("1.1 KB");
  expect(backend.statFile).toHaveBeenCalledWith(path, item.href);
  await act(async () => open.click());
  expect(backend.openFile).toHaveBeenCalledWith(path, item.href);
  const rows = change.mock.lastCall![0];
  const lastPos = rows.slice(0, -1).reduce((pos, row) => pos + (row.text === picture.markdown || row.text === item.markdown || row.group === null ? 1 : row.text.length + 2), 0);
  vi.spyOn(EditorView.prototype, "posAtCoords").mockReturnValue({ pos: lastPos + 2, inside: lastPos, affinity: 0 });
  async function drop(target: Element) {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [file], types: ["Files"] } });
    await act(async () => { target.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  }
  await drop(editor().querySelector('[data-row-id="11"]')!);
  expect(change.mock.lastCall![0].slice(-3).map(r => [r.text, r.group])).toEqual([["末", 1], [item.markdown, 1], ["段", 1]]);
  await drop(editor().querySelector(".axis-markdown-protected")!);
  expect(backend.importFile).toHaveBeenCalledTimes(2);
});
it("inserts successive pastes in their original order when both start at the same caret", async () => {
  await render();
  const first = makeFile("第一份.pdf"), second = makeFile("第二份.pdf");
  const finish = deferred();
  backend.importFile.mockResolvedValueOnce(second);
  await paste("", [new File(["a"], first.name)]);
  await paste("", [new File(["b"], second.name)]);
  await finish(first);
  expect(change.mock.lastCall![0].map(r => r.text)).toEqual(["甲", first.markdown, second.markdown, "乙"]);
});
it("holds the insert until Chinese composition has ended and follows an unambiguous native row rebind", async () => {
  await render();
  const finish = deferred(), item = makeFile("附件.pdf");
  await paste("", [new File(["x"], item.name)]);
  await render([{ id: 42, text: "甲乙", group: 0 }], "A", "v2");
  await act(async () => { editor().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await finish(item);
  expect(change).not.toHaveBeenCalled();
  await act(async () => {
    const text = Array.from(editor().querySelector("p")!.childNodes).find(n => n.nodeType === Node.TEXT_NODE) as Text;
    text.insertData(1, "候选");
    editor().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 60));
  });
  expect(change.mock.lastCall![0].map(r => r.text)).toEqual(["甲", item.markdown, "候选乙"]);
  expect(change.mock.lastCall![0][0].id).toBe(42);
});
it("rejects oversized files before IPC and never inserts a late result into a different document", async () => {
  await render();
  const huge = new File([], "大文件.pdf");
  Object.defineProperty(huge, "size", { value: maximumAttachmentSize + 1 });
  await paste("", [huge]);
  expect(backend.importFile).not.toHaveBeenCalled();
  expect(host.textContent).toContain("32 MiB");
  const finish = deferred(), item = makeFile("迟到.pdf");
  await paste("", [new File(["x"], item.name)]);
  await render([{ id: 0, text: "另一个文档", group: 0 }], "B");
  await finish(item);
  expect(editor().textContent).toBe("另一个文档");
  expect(change).not.toHaveBeenCalled();
});
