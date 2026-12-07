// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { nativeAxisAttachments } from "../AxisAttachmentSource";
import App from "./App";
import { readClipboardFiles } from "./clipboardFiles";
import { native } from "./native";
import type { Row } from "../PreviewEditSync";

vi.hoisted(() => vi.resetModules());
vi.mock("./clipboardFiles", () => ({ readClipboardFiles: vi.fn() }));
vi.mock("./native", () => ({ native: {
  startup: vi.fn(), layout: vi.fn(), serialize: vi.fn(), onClose: vi.fn(), title: vi.fn(), open: vi.fn(), save: vi.fn(),
} }));
vi.mock("./drafts", () => ({ startDraftSession: async () => ({
  list: async () => [], change: async () => {}, cleanup: async () => {}, close: () => {},
}) }));
afterAll(() => {
  vi.doUnmock("./clipboardFiles");
  vi.doUnmock("./native");
  vi.doUnmock("./drafts");
  vi.resetModules();
});
const target = { path: "D:/笔记/正文.md" };
const href = "axis-attachments/" + "b".repeat(64) + ".pdf";
const file = new File(["report"], "报告.pdf", { type: "application/pdf" });
const initial = [{ id: 0, text: "第一段", group: 0 }, { id: 10, text: "末段", group: 0 }];
let root: Root;
let host: HTMLElement;
const editor = () => host.querySelector<HTMLElement>(".ProseMirror")!;
const button = (text: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent === text)!;
const blockLabel = (row: Element) => row.querySelector(".axis-attachment-card strong")?.textContent ?? row.textContent;
async function click(text: string) {
  await act(async () => button(text).click());
  if (text === "阅读") await act(async () => { await vi.dynamicImportSettled(); });
}
function key(target: EventTarget, type: string, name = "v") {
  target.dispatchEvent(new KeyboardEvent(type, { key: name, ctrlKey: true, bubbles: true, cancelable: true }));
}
function paste(target: EventTarget, files: File[] = [], text = "", types = files.length ? ["Files"] : ["text/plain"]) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files, types, getData: (type: string) => type === "text/plain" ? text : "" } });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}
async function render(rows: Row[] = initial) {
  const content = rows.map(row => row.text).join("\n\n");
  vi.mocked(native.startup).mockResolvedValue({ ...target, name: "正文.md", content, version: "1" });
  vi.mocked(native.layout).mockResolvedValue(rows);
  vi.mocked(native.serialize).mockResolvedValue(content);
  await act(async () => root.render(<App />));
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [new DOMRect()] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
  vi.mocked(native.title).mockResolvedValue(undefined);
  vi.mocked(native.onClose).mockResolvedValue(() => {});
  vi.mocked(readClipboardFiles).mockResolvedValue([file]);
  vi.spyOn(nativeAxisAttachments, "importFile").mockResolvedValue({ href, image: false, name: file.name,
    markdown: "[" + file.name + "](" + href + ")" });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Reflect.deleteProperty(Range.prototype, "getClientRects");
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("accepts a toolbar paste once, leaves ordinary text alone, and uses the native reader when the shortcut has no paste event", async () => {
  await render();
  const toolbar = button("编辑");
  await act(async () => {
    toolbar.focus();
    key(toolbar, "keydown");
    expect(paste(toolbar, [file], "可选文字")).toBe(true);
    key(toolbar, "keyup");
    expect(paste(toolbar, [], "普通文字")).toBe(false);
  });
  expect(readClipboardFiles).not.toHaveBeenCalled();
  expect(nativeAxisAttachments.importFile).toHaveBeenCalledExactlyOnceWith(target, file);
  await act(async () => {
    key(toolbar, "keydown");
    key(toolbar, "keyup");
  });
  expect(readClipboardFiles).toHaveBeenCalledTimes(1);
  expect(editor().querySelectorAll(".axis-markdown-attachment")).toHaveLength(2);
});

it("accepts an item-only screenshot and reads Explorer files natively when the WebView exposes only the Files marker", async () => {
  await render();
  const shot = new File(["pixels"], "截图.png", { type: "image/png" });
  const imageHref = href.replace(".pdf", ".png");
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:screenshot"; }
    static revokeObjectURL() {}
  });
  vi.mocked(nativeAxisAttachments.importFile).mockResolvedValueOnce({
    href: imageHref, image: true, name: shot.name, markdown: "![" + shot.name + "](" + imageHref + ")",
  });
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: {
      files: [], items: [{ kind: "file", getAsFile: () => shot }], types: ["Files"], getData: () => "",
    } });
    editor().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
  expect(readClipboardFiles).not.toHaveBeenCalled();
  expect(editor().querySelector("img")?.alt).toBe(shot.name);
  await act(async () => { expect(paste(editor(), [], "", ["Files"])).toBe(true); });
  expect(readClipboardFiles).toHaveBeenCalledTimes(1);
  expect(nativeAxisAttachments.importFile).toHaveBeenLastCalledWith(target, file);
});

it.each(["编辑", "源码"])("pastes a file in reading mode reached from %s at the end and undoes it in a single edit", async from => {
  await render();
  if (from === "源码") await click(from);
  await click("阅读");
  const reader = host.querySelector(".axis-reading-page")!;
  await act(async () => { expect(paste(reader, [], "文本")).toBe(false); });
  expect(button("阅读").getAttribute("aria-pressed")).toBe("true");
  await act(async () => { expect(paste(reader, [file])).toBe(true); });
  expect(button("编辑").getAttribute("aria-pressed")).toBe("true");
  expect(Array.from(editor().children, blockLabel)).toEqual(["第一段", "末段", file.name, ""]);
  await act(async () => key(editor(), "keydown", "z"));
  expect(editor().querySelector(".axis-markdown-attachment")).toBeNull();
  expect(readClipboardFiles).not.toHaveBeenCalled();
});

it("the paste button reports an empty or denied clipboard and only the explicit file action opens the picker", async () => {
  await render();
  const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const open = vi.spyOn(picker, "click");
  vi.mocked(readClipboardFiles).mockResolvedValueOnce([]).mockRejectedValueOnce(Error("无法读取剪贴板，访问被拒绝。"));
  await click("粘贴附件");
  expect(host.textContent).toContain("剪贴板中没有图片或文件");
  await click("粘贴附件");
  expect(host.textContent).toContain("访问被拒绝");
  expect(open).not.toHaveBeenCalled();
  await click("从文件选择附件");
  expect(open).toHaveBeenCalledTimes(1);
  expect(nativeAxisAttachments.importFile).not.toHaveBeenCalled();
});

it("leaves source, search, protected paragraphs and modal dialogs in charge of paste", async () => {
  await render([initial[0], { id: 12, group: null, text: "**只读段**" }]);
  const protectedRow = editor().querySelector(".axis-markdown-protected")!;
  await act(async () => { expect(paste(protectedRow, [file])).toBe(false); });
  await click("源码");
  await act(async () => { expect(paste(host.querySelector("textarea")!, [file])).toBe(false); });
  await click("编辑");
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="搜索"]')!.click());
  await act(async () => { expect(paste(host.querySelector('input[type="search"]')!, [file])).toBe(false); });
  await act(async () => { paste(editor(), [], "新文字"); });
  await click("新建");
  const dialog = host.querySelector("dialog")!;
  await act(async () => { expect(paste(dialog.querySelector("button")!, [file])).toBe(false); });
  expect(readClipboardFiles).not.toHaveBeenCalled();
  expect(nativeAxisAttachments.importFile).not.toHaveBeenCalled();
});

it("pastes after the selected reading paragraph even when the note ends with protected content", async () => {
  await render([initial[0], { id: 12, group: null, text: "只读段" }]);
  await click("阅读");
  await click("粘贴附件");
  expect(host.textContent).toContain("文末无法插入附件");
  expect(nativeAxisAttachments.importFile).not.toHaveBeenCalled();
  const reader = host.querySelector(".axis-reading-page")!;
  const row = reader.querySelector('[data-axis-source-line="1"]')!;
  await act(async () => { expect(paste(reader.querySelector('[data-axis-source-line="3"]')!, [file])).toBe(false); });
  await act(async () => {
    document.getSelection()!.collapse(row.firstChild, 1);
    expect(paste(reader, [file])).toBe(true);
  });
  const blocks = Array.from(editor().children, blockLabel);
  expect(blocks[0]).toBe("第一段");
  expect(blocks[1]).toBe(file.name);
  expect(blocks[blocks.length - 1]).toContain("只读段");
});

it("keeps two reading-mode clipboard reads in gesture order and saves both when Ctrl+S follows immediately", async () => {
  await render();
  await click("阅读");
  const second = new File(["other"], "汇总.pdf");
  let resolveFirst!: (files: File[]) => void;
  vi.mocked(readClipboardFiles).mockImplementationOnce(() => new Promise(done => { resolveFirst = done; }))
    .mockResolvedValueOnce([second]);
  vi.mocked(nativeAxisAttachments.importFile).mockImplementation(async (_, item) => ({
    href, image: false, name: item.name, markdown: "[" + item.name + "](" + href + ")",
  }));
  vi.mocked(native.serialize).mockImplementation(async doc => doc.body.mode === "rich" ?
    doc.body.rows.map(row => row.text).join("\n\n") : doc.body.content);
  vi.mocked(native.save).mockImplementation(async (disk, content) => ({ ...disk, content, version: "2" }));
  await act(async () => {
    button("粘贴附件").click();
    key(window, "keydown");
    key(window, "keyup");
    key(window, "keydown", "s");
  });
  expect(native.save).not.toHaveBeenCalled();
  await act(async () => resolveFirst([file]));
  expect(Array.from(editor().querySelectorAll(".axis-attachment-card strong"), el => el.textContent)).toEqual([file.name, second.name]);
  expect(native.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(target),
    expect.stringMatching(/末段[\s\S]*报告\.pdf[\s\S]*汇总\.pdf/), false);
});

it("finishes a delayed paste in its original document before switching to a new one", async () => {
  await render();
  await click("阅读");
  let finish!: (files: File[]) => void;
  vi.mocked(readClipboardFiles).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click("粘贴附件");
  await click("新建");
  expect(host.querySelector("dialog")).toBeNull();
  await act(async () => finish([file]));
  expect(host.querySelector("dialog h2")?.textContent).toContain("要保存对「正文.md」的更改吗");
  expect(nativeAxisAttachments.importFile).toHaveBeenCalledExactlyOnceWith(target, file);
  await click("放弃更改");
  expect(host.textContent).toContain("新文档");
  expect(editor().querySelector(".axis-markdown-attachment")).toBeNull();
});
