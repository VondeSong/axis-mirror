// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import type { DiskFile, WorkingDocument } from "./document";
import type { JournalDocument } from "./drafts";
import type { Row } from "../PreviewEditSync";

const bridge = vi.hoisted(() => ({ invoke: vi.fn(), setTitle: vi.fn(), onCloseRequested: vi.fn(), destroy: vi.fn() }));
const journal = vi.hoisted(() => ({ list: vi.fn(), change: vi.fn(), recover: vi.fn(), cleanup: vi.fn(), close: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: bridge.invoke }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => bridge }));
vi.mock("./drafts", () => ({ startDraftSession: async () => journal }));
const path = "D:\\笔记\\稿件.md";
const original: DiskFile = { path, name: "稿件.md", content: "甲", version: "v1" };
let startup: DiskFile | null, opened: DiskFile | null, saveError: string;
let root: Root;
let host: HTMLDivElement;
const protectedContent = "![插图](https://private.invalid/image)\n\n<img src='https://private.invalid/track'>";
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [new DOMRect()] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
  startup = original;
  opened = null;
  saveError = "";
  bridge.setTitle.mockResolvedValue(undefined);
  bridge.onCloseRequested.mockResolvedValue(() => {});
  journal.list.mockResolvedValue([]);
  journal.change.mockResolvedValue(undefined);
  bridge.invoke.mockImplementation(async (cmd: string, args?: { content?: string; rows?: Row[]; suggestedName?: string }) => {
    switch (cmd) {
      case "axis_startup_document": return startup;
      case "axis_open_document": return opened;
      case "axis_layout_document": return args?.content === protectedContent ?
        [{ id: 0, text: protectedContent, group: null }] : [{ id: 0, text: args?.content ?? "", group: 0 }];
      case "axis_compose_document": case "axis_source_draft": return args?.rows?.[0].text;
      case "axis_save_document":
        if (saveError) throw saveError;
        return { ...original, content: args?.content, version: "v2" };
      case "axis_save_document_as":
        return { ...original, path: "copy.md", name: args?.suggestedName, content: args?.content, version: "v2" };
      default: throw Error("unexpected command " + cmd);
    }
  });
  host = document.createElement("div");
  document.body.append(host);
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
  vi.useRealTimers();
});
const render = () => act(async () => root.render(<App />));
function click(label: string) {
  const el = [...host.querySelectorAll("button")].find(button => !button.disabled && button.textContent === label);
  if (!el) throw Error("missing button " + label);
  return act(async () => el.click());
}
function source(text: string) {
  return act(async () => {
    const el = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function keyboard(key: string, shiftKey = false) {
  return act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, ctrlKey: true, cancelable: true })); });
}

function offerDraft(draft: JournalDocument) {
  journal.list.mockResolvedValueOnce([{ owner: "previous", name: draft.file?.name ?? "未命名.md", updated: Date.now() }]);
  journal.recover.mockResolvedValue(draft);
}

it.each(["已取消读取。", "CONFLICT:原文件已变更。"])("preserves a restored rich draft and resumes its image after retry (%s)", async reason => {
  startup = reason.startsWith("CONFLICT:") ? original : null;
  const href = "axis-attachments/" + "f".repeat(64) + ".png";
  const image = "![草稿图](" + href + ")";
  const base = { id: 0, text: original.content, group: 0 };
  const rows = [base, { id: -1, text: image, group: 0 }];
  offerDraft({ file: original, body: { mode: "rich", content: original.content, initialRows: [base], rows } });
  const fallback = bridge.invoke.getMockImplementation()!;
  const authorize = vi.fn().mockRejectedValueOnce(reason).mockResolvedValue(undefined);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:recovered"; }
    static revokeObjectURL() {}
  });
  bridge.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "axis_source_draft" || cmd === "axis_compose_document") return args.rows.map((r: Row) => r.text).join("\n\n");
    if (cmd === "axis_recover_attachment_access") return authorize(args);
    if (cmd === "axis_editor_read_attachment") return new ArrayBuffer(1);
    return fallback(cmd, args);
  });
  await render();
  expect(authorize).not.toHaveBeenCalled();
  await click("恢复");
  const editor = host.querySelector<HTMLElement>('[aria-label="文档正文"]')!;
  expect(bridge.invoke).toHaveBeenCalledWith("axis_source_draft", expect.objectContaining({ layoutVersion: 4 }));
  expect(authorize).toHaveBeenCalledWith({ path, expectedVersion: "v1", content: original.content + "\n\n" + image });
  expect(editor.textContent).toContain("甲");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(reason.startsWith("CONFLICT:") ? "请确认原笔记的位置和版本后重试" : reason);
  expect(host.querySelector("footer")?.textContent).toContain("未保存");
  await click("草稿图");
  expect(bridge.invoke.mock.calls.some(([cmd]) => ["axis_editor_read_attachment", "axis_editor_open_attachment", "axis_save_document"].includes(cmd))).toBe(false);
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => "继续" } });
    editor.dispatchEvent(event);
  });
  await click("重试读取附件");
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(host.querySelector("img")?.alt).toBe("草稿图");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(editor.textContent).toContain("继续甲");
  await act(async () => { editor.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); });
  expect(editor.textContent).not.toContain("继续");
  await keyboard("s", true);
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document_as", {
    content: original.content + "\n\n" + image, sourcePath: path, expectedVersion: "v1", suggestedName: original.name,
  });
});

it("requests a read grant for source-mode attachment recovery and retains Ctrl+S conflict handling", async () => {
  const content = "[草稿](axis-attachments/" + "a".repeat(64) + ".pdf)";
  offerDraft({ file: original, body: { mode: "source", content } });
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation((cmd, args) => cmd === "axis_recover_attachment_access" ? Promise.resolve() : fallback(cmd, args));
  await render();
  await click("恢复");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_recover_attachment_access", { path, expectedVersion: "v1", content });
  expect(bridge.invoke.mock.calls.some(([cmd]) => cmd === "axis_save_document")).toBe(false);
  saveError = "CONFLICT:外部修改";
  await keyboard("s");
  expect(host.querySelector("dialog h2")?.textContent).toBe("无法安全写回原文件");
  await click("继续编辑");
  expect(host.querySelector("textarea")?.value).toBe(content);
});

it("abandons pending image reads when leaving a denied draft", async () => {
  const image = "![图片](axis-attachments/" + "c".repeat(64) + ".png)";
  const base = { id: 0, text: original.content, group: 0 };
  offerDraft({ file: original, body: { mode: "rich", content: original.content,
    initialRows: [base], rows: [base, { id: -1, text: image, group: 0 }] } });
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "axis_source_draft") return original.content + "\n\n" + image;
    if (cmd === "axis_recover_attachment_access") throw Error("已取消读取。");
    return fallback(cmd, args);
  });
  await render();
  await click("恢复");
  expect(host.querySelector(".axis-markdown-attachment")).not.toBeNull();
  await keyboard("n");
  await click("放弃更改");
  expect(host.querySelector("footer")?.textContent).toContain("新文档");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(bridge.invoke.mock.calls.some(([cmd]) => cmd === "axis_editor_read_attachment")).toBe(false);
});

it.each([original, null])("recovers plain or untitled drafts without requesting file access", async file => {
  const content = file ? "普通草稿" : "[草稿](axis-attachments/" + "b".repeat(64) + ".pdf)";
  offerDraft({ file, body: { mode: "source", content } });
  await render();
  await click("恢复");
  expect(host.querySelector("textarea")?.value).toBe(content);
  expect(bridge.invoke.mock.calls.some(([cmd]) => cmd === "axis_recover_attachment_access")).toBe(false);
});

it("opens a Windows launch argument, presents an aliased link as inert text and saves to the versioned file", async () => {
  startup = { ...original, content: "参考 [[私人笔记|别名]]" };
  await render();
  expect(host.querySelector(".axis-markdown-link")?.textContent).toBe("别名");
  expect(host.querySelector("a, img")).toBeNull();
  await click("源码");
  await source("[[私人笔记|新别名]]");
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, expectedVersion: "v1", content: "[[私人笔记|新别名]]" });
  expect(host.querySelector("footer")?.textContent).toContain("已保存");
  await source("再改");
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, expectedVersion: "v2", content: "再改" });
});

const pageTarget = "../项目 A/目标.md";
const linked = { path: "D:\\项目 A\\目标.md", name: "目标.md", content: "# 目标\n\n真正的第一段", version: "p1" };
const pageChoice = { target: pageTarget, title: "目标", excerpt: "真正的第一段" };
const pageMarkdown = "[[" + pageTarget + "|目标]]";

function stubPages() {
  const fallback = bridge.invoke.getMockImplementation()!;
  const open = vi.fn().mockResolvedValue(linked);
  const pick = vi.fn().mockResolvedValue(pageChoice);
  const saveAs = vi.fn().mockImplementation(async args => ({ ...original, content: args.content }));
  bridge.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "axis_choose_page") return pick(args);
    if (cmd === "axis_resolve_page") return pageChoice;
    if (cmd === "axis_open_page") return open(args);
    if (cmd === "axis_save_document_as") return saveAs(args);
    if (cmd === "axis_layout_document") return args.content.split(/\r?\n\r?\n/).map((text: string, id: number) => ({ id, text, group: 0 }));
    if (cmd === "axis_compose_document" || cmd === "axis_source_draft") return args.rows.map((r: Row) => r.text).join("\n\n");
    return fallback(cmd, args);
  });
  return { open, pick, saveAs };
}

function visitPage() {
  return act(async () => host.querySelector<HTMLButtonElement>(".axis-md-page-link")!.click());
}

const backPage = () => act(async () => host.querySelector<HTMLButtonElement>('[aria-label="返回父页"]')!.click());
async function pageTitle(value: string) {
  const input = host.querySelector<HTMLInputElement>('[aria-label="页面标题"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function stubChildren() {
  const { saveAs } = stubPages();
  const fallback = bridge.invoke.getMockImplementation()!;
  const files = new Map<string, DiskFile>();
  bridge.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "axis_open_child_page" || cmd === "axis_resolve_child_page") {
      const root = args.owner.path?.replace(/[^\\]*$/, "") ?? "D:\\草稿\\";
      const path = root + args.target.slice(2).replace(/\//g, "\\");
      const file = files.get(path);
      if (cmd === "axis_resolve_child_page") {
        if (!file) return null;
        const [first, ...body] = file.content.split("\n\n");
        return { target: args.target, title: first.startsWith("# ") ? first.slice(2) : "", excerpt: body[0] };
      }
      const child = file ?? { path, name: path.split("\\").pop()!, content: "", version: "child:1" };
      files.set(path, child);
      return child;
    }
    if (cmd === "axis_save_document" && files.has(args.path)) {
      if (saveError) throw saveError;
      const updated = { ...files.get(args.path)!, content: args.content, version: files.get(args.path)!.version + "+" };
      files.set(args.path, updated);
      return updated;
    }
    return fallback(cmd, args);
  });
  return { files, saveAs };
}

it.each([null, original])("keeps the parent edit, scroll and undo while saving and reopening a named child (%j)", async file => {
  startup = file;
  const { files, saveAs } = stubChildren();
  await render();
  await click("页面");
  const main = host.querySelector("main")!;
  main.scrollTop = 167;
  await visitPage();
  expect(files.size).toBe(1);
  expect(saveAs).not.toHaveBeenCalled();
  expect(host.querySelector("dialog")).toBeNull();
  expect(host.querySelector<HTMLInputElement>('[aria-label="页面标题"]')?.value).toBe("");
  if (file) {
    expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", expect.objectContaining({
      path: file.path, automatic: true, content: expect.stringContaining("[[./axis-pages/"),
    }));
    expect(journal.change).toHaveBeenLastCalledWith(null);
  } else {
    expect(journal.change).toHaveBeenLastCalledWith(expect.objectContaining({ parents: [
      expect.objectContaining({ file, draftId: expect.any(String) }),
    ] }));
  }
  await pageTitle("设计笔记");
  const childEditor = host.querySelector<HTMLElement>(".ProseMirror")!;
  await act(async () => {
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { getData: () => "第一段说明" } });
    childEditor.dispatchEvent(paste);
  });
  await backPage();
  const row = host.querySelector<HTMLButtonElement>(".axis-md-page-link")!;
  expect(row.textContent).toContain("设计笔记");
  expect(row.textContent).toContain("第一段说明");
  expect([...files.values()][0].content).toBe("# 设计笔记\n\n第一段说明");
  expect(main.scrollTop).toBe(167);
  for (const key of ["z", "y"]) {
    await act(async () => host.querySelector(".ProseMirror")!.dispatchEvent(
      new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true })));
    expect(!!host.querySelector(".axis-md-page-link")).toBe(key === "y");
  }
  await visitPage();
  expect(host.querySelector<HTMLInputElement>('[aria-label="页面标题"]')?.value).toBe("设计笔记");
  expect(host.querySelector(".ProseMirror")?.textContent).toBe("第一段说明");
  await click("页面");
  await visitPage();
  await pageTitle("孙页");
  await backPage();
  expect(host.querySelector(".axis-md-page-link")?.textContent).toContain("孙页");
  await backPage();
  expect(host.querySelector('[aria-label="返回父页"]')).toBeNull();
  if (!file) {
    await keyboard("s");
    expect(saveAs).toHaveBeenCalledWith(expect.objectContaining({ draftId: expect.any(String),
      importedPages: [expect.stringMatching(/^\.\/axis-pages\/.+\.md$/)], content: expect.stringContaining("[[./axis-pages/") }));
  }
});

it("stays in the edited child on a write conflict or cancelled copy and preserves its parent", async () => {
  startup = null;
  const { files, saveAs } = stubChildren();
  await render();
  await click("页面");
  await visitPage();
  await pageTitle("继续编辑的标题");
  saveError = "CONFLICT:外部修改";
  await keyboard("w");
  await click("取消");
  expect(host.querySelector<HTMLInputElement>('[aria-label="页面标题"]')?.value).toBe("继续编辑的标题");
  expect(bridge.destroy).not.toHaveBeenCalled();
  await backPage();
  await click("继续编辑");
  expect(host.querySelector<HTMLInputElement>('[aria-label="页面标题"]')?.value).toBe("继续编辑的标题");
  saveAs.mockResolvedValueOnce(null);
  await backPage();
  await click("另存副本");
  expect(host.querySelector('[aria-label="返回父页"]')).not.toBeNull();
  saveError = "";
  await backPage();
  expect([...files.values()][0].content).toBe("# 继续编辑的标题");
  expect(host.querySelector(".axis-md-page-link")?.textContent).toContain("继续编辑的标题");
});

it("keeps a parent's failed save separate from automatic saving in its child", async () => {
  vi.useFakeTimers();
  const { files } = stubChildren();
  await render();
  await click("页面");
  saveError = "CONFLICT:外部修改";
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("自动保存已暂停");
  await visitPage();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  saveError = "";
  await pageTitle("子页自动保存");
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  expect([...files.values()][0].content).toBe("# 子页自动保存");
  await backPage();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("自动保存已暂停");
});

it("recovers a child edit together with its untitled parent and original draft folder", async () => {
  startup = null;
  const target = "./axis-pages/12345678-1234-4234-8234-123456789abc.md";
  const draftId = crypto.randomUUID();
  const parent: WorkingDocument = { file: null, draftId, body: { mode: "source", content: "[[" + target + "]]" }, importedPages: [target] };
  const { files } = stubChildren();
  const file = { path: "D:\\草稿\\" + target.slice(2).replace(/\//g, "\\"), name: target.slice(13), content: "", version: "child:1" };
  files.set(file.path, file);
  const record = { parents: [parent], file, body: { mode: "source" as const, content: "# 恢复的子页\n\n正文" } };
  offerDraft(record);
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation((cmd, args) => cmd === "axis_recover_attachment_access" ? Promise.resolve() : fallback(cmd, args));
  await render();
  await click("恢复");
  expect(host.querySelector("textarea")?.value).toBe(record.body.content);
  await backPage();
  expect(files.get(file.path)?.content).toBe(record.body.content);
  expect(host.querySelector("textarea")?.value).toBe(parent.body.content);
  expect(journal.change).toHaveBeenLastCalledWith(parent);
});

it("allows explicit save to restore write access on a clean recovered parent", async () => {
  const target = "./axis-pages/12345678-1234-4234-8234-123456789abc.md";
  const content = "[[" + target + "]]";
  const parent: WorkingDocument = { file: { ...original, content }, body: { mode: "source", content } };
  const childName = target.split("/").pop()!;
  const child = { path: "D:\\笔记\\axis-pages\\" + childName, name: childName, content: "", version: "v1" };
  offerDraft({ file: child, body: { mode: "source", content: "子页改动" }, parents: [parent] });
  stubChildren().files.set(child.path, child);
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation((cmd, args) => cmd === "axis_recover_attachment_access" ? Promise.resolve() : fallback(cmd, args));
  await render();
  await click("恢复");
  await backPage();
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, expectedVersion: "v1", content });
});

it("waits for a recovered page's read grant and refreshes its child summary after retry", async () => {
  startup = null;
  const target = "./axis-pages/12345678-1234-4234-8234-123456789abc.md";
  const content = "[[" + target + "]]";
  const row = { text: content, id: 0, group: 0 };
  offerDraft({ file: { ...original, content }, body: { mode: "rich", content, rows: [row], initialRows: [row], layoutVersion: 5 } });
  const fallback = bridge.invoke.getMockImplementation()!;
  let deny!: (reason: Error) => void;
  const grant = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { deny = reject; })).mockResolvedValue(undefined);
  const resolve = vi.fn().mockResolvedValue({ target, title: "可读取的子页", excerpt: "正文" });
  bridge.invoke.mockImplementation((cmd, args) => cmd === "axis_recover_attachment_access" ? grant() :
    cmd === "axis_resolve_child_page" ? resolve(args) : fallback(cmd, args));
  await render();
  await click("恢复");
  expect(host.querySelector(".axis-md-page-link")).not.toBeNull();
  expect(resolve).not.toHaveBeenCalled();
  await act(async () => deny(Error("已取消读取。")));
  expect(resolve).not.toHaveBeenCalled();
  await click("重试读取附件");
  expect(resolve).toHaveBeenCalledOnce();
  expect(host.querySelector(".axis-md-page-link")?.textContent).toContain("可读取的子页");
});

it("inserts a blank child immediately and picks an existing page only after an explicit change of target", async () => {
  startup = null;
  const { pick, saveAs } = stubPages();
  await render();
  await click("页面");
  expect(pick).not.toHaveBeenCalled();
  expect(saveAs).not.toHaveBeenCalled();
  expect(host.querySelector(".axis-md-page-link")).not.toBeNull();
  const replacePage = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="页面操作"]')!.click());
    await click("更换目标页面");
  };
  saveAs.mockResolvedValueOnce(null);
  await replacePage();
  expect(pick).not.toHaveBeenCalled();
  await replacePage();
  expect(saveAs).toHaveBeenCalledTimes(2);
  expect(pick).toHaveBeenCalledWith({ source: path });
  expect(host.querySelector(".axis-md-page-link strong")?.textContent).toBe("目标");
  expect(host.querySelector(".axis-md-page-link")?.textContent).toContain("真正的第一段");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_resolve_page", { source: path, target: pageTarget });
  await click("源码");
  expect(host.querySelector("textarea")?.value.trim()).toBe(pageMarkdown);
  expect(host.querySelector(".axis-md-page-link")).toBeNull();
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", expect.objectContaining({ path, content: expect.stringContaining(pageMarkdown) }));
});

it("keeps a dirty source through a missing target, cancelled navigation and a save conflict before opening the chosen note", async () => {
  startup = { ...original, content: pageMarkdown };
  const { open } = stubPages();
  await render();
  await click("源码");
  await source("未保存的正文\n\n" + pageMarkdown);
  await click("编辑");
  open.mockRejectedValueOnce("找不到这个页面。");
  await visitPage();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("找不到这个页面");
  expect(host.querySelector("dialog")).toBeNull();
  saveError = "CONFLICT:外部修改";
  await visitPage();
  await click("取消");
  expect(host.querySelector("footer")?.textContent).toContain("未保存");
  expect(host.querySelector('[role="textbox"]')?.textContent).toContain("未保存的正文");
  open.mockResolvedValueOnce(null);
  await visitPage();
  expect(host.querySelector("dialog")).toBeNull();
  await visitPage();
  await click("保存");
  await click("继续编辑");
  expect(host.querySelector("footer")?.textContent).toContain(path);
  await visitPage();
  await click("放弃更改");
  expect(open).toHaveBeenCalledWith({ source: path, target: pageTarget });
  expect(host.querySelector("footer")?.textContent).toContain(linked.path);
  expect(host.querySelector('[role="textbox"]')?.textContent).toContain("真正的第一段");
});
it("saves a new file through Save As with no source path or version", async () => {
  vi.useFakeTimers();
  startup = null;
  await render();
  await click("源码");
  await source("新文件");
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(bridge.invoke.mock.calls.some(([cmd]) => cmd === "axis_save_document" || cmd === "axis_save_document_as")).toBe(false);
  expect(journal.change).toHaveBeenLastCalledWith(expect.objectContaining({ file: null }));
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document_as",
    { content: "新文件", suggestedName: "未命名.md", sourcePath: null, expectedVersion: null });
});
it("reopens an untitled recovery image from its own stage and retains it when a discard-and-close fails", async () => {
  startup = null;
  const draftId = crypto.randomUUID();
  const href = "axis-attachments/" + "e".repeat(64) + ".png";
  const content = "![截图](" + href + ")";
  const recovered: WorkingDocument = { file: null, draftId, body: { mode: "source", content } };
  offerDraft(recovered);
  const fallback = bridge.invoke.getMockImplementation()!;
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:staged"; }
    static revokeObjectURL() {}
  });
  bridge.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "axis_editor_read_attachment") return new ArrayBuffer(1);
    if (cmd === "axis_close_draft") throw Error("窗口仍在使用");
    return fallback(cmd, args);
  });
  await render();
  await click("恢复");
  expect(host.querySelector("textarea")?.value).toBe(content);
  await click("编辑");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_editor_read_attachment", { target: { draftId }, href, raw: true });
  expect(host.querySelector("img")?.alt).toBe("截图");
  expect(bridge.invoke.mock.calls.some(([cmd]) => cmd === "axis_recover_attachment_access")).toBe(false);
  await keyboard("w");
  await click("放弃更改");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_close_draft", { draftId });
  expect(journal.change).toHaveBeenLastCalledWith(expect.objectContaining({ file: null, draftId }));
  expect(host.querySelector("img")?.alt).toBe("截图");
});
it("stages an untitled paste at its original caret and keeps typing and attachments across a cancelled first save", async () => {
  startup = null;
  const href = "axis-attachments/" + "a".repeat(64) + ".pdf";
  const markdown = "[材料.pdf](" + href + ")";
  const originalInvoke = bridge.invoke.getMockImplementation()!;
  let finishImport!: () => void;
  let draftId = "";
  const saveAs = vi.fn().mockResolvedValueOnce(null).mockImplementation(args => ({ ...original, content: args.content }));
  bridge.invoke.mockImplementation(async (cmd, args, options) => {
    if (cmd === "axis_save_document_as") return saveAs(args);
    if (cmd === "axis_editor_import_attachment") {
      expect(args).toBeInstanceOf(ArrayBuffer);
      ({ draftId } = JSON.parse(decodeURIComponent(options.headers["x-axis-target"])));
      expect(draftId).toMatch(/^[a-f0-9-]{36}$/);
      expect(journal.change).toHaveBeenCalledWith(expect.objectContaining({ draftId, file: null }));
      expect(decodeURIComponent(options.headers["x-axis-name"])).toBe("材料.pdf");
      await new Promise<void>(resolve => { finishImport = resolve; });
      return { href, markdown, name: "材料.pdf", image: false };
    }
    if (cmd === "axis_compose_document" || cmd === "axis_source_draft") return args.rows.map((row: Row) => row.text).join("\n\n");
    return originalInvoke(cmd, args);
  });
  await render();
  async function pasteFileOrText(text: string, files: File[] = []) {
    await act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { getData: () => text, files } });
      host.querySelector('[role="textbox"]')!.dispatchEvent(event);
    });
  }
  const file = new File(["pdf"], "材料.pdf");
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(3) });
  await pasteFileOrText("原稿");
  await pasteFileOrText("", [file]);
  expect(saveAs).not.toHaveBeenCalled();
  await pasteFileOrText("继续");
  await act(async () => finishImport());
  expect(saveAs).not.toHaveBeenCalled();
  expect(host.querySelector(".axis-attachment-card strong")?.textContent).toBe("材料.pdf");
  const content = "原稿\n\n" + markdown + "\n\n继续";
  await keyboard("s");
  expect(saveAs).toHaveBeenCalledWith({ draftId, importedHrefs: [href], sourcePath: null, expectedVersion: null, suggestedName: "未命名.md", content });
  expect(host.querySelector("footer")?.textContent).toContain("未保存");
  expect(host.querySelector("footer")?.textContent).toContain("未命名.md");
  await click("源码");
  expect(host.querySelector("textarea")?.value).toBe(content);
  await source(content + "保存");
  await keyboard("s");
  expect(saveAs).toHaveBeenLastCalledWith(expect.objectContaining({ draftId, content: content + "保存" }));
  expect(host.querySelector("footer")?.textContent).toContain("已保存");
  expect(journal.change).toHaveBeenLastCalledWith(null);
  await source(content + "再编辑");
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, expectedVersion: "v1", content: content + "再编辑" });
});
it.each([true, false])("retains image bytes and uses the saved path for image nodes across the first save and reopen (undo=%s)", async undo => {
  startup = null;
  const href = "axis-attachments/" + "c".repeat(64) + ".png";
  const markdown = "![截图.png](" + href + ")";
  const fallback = bridge.invoke.getMockImplementation()!;
  let disk: DiskFile | null = null;
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:image"; }
    static revokeObjectURL() {}
  });
  bridge.invoke.mockImplementation(async (cmd, args, options) => {
    if (cmd === "axis_editor_import_attachment") return { name: "截图.png", href, markdown, image: true };
    if (cmd === "axis_editor_open_attachment" || cmd === "axis_editor_read_attachment") {
      expect(args.target).toEqual({ path });
      return new ArrayBuffer(1);
    }
    if (cmd === "axis_compose_document") return args.rows.map((r: Row) => r.text).join("\n\n");
    if (cmd === "axis_layout_document") return args.content.split("\n\n").map((text: string, id: number) => ({ id, text, group: 0 }));
    if (cmd === "axis_save_document" || cmd === "axis_save_document_as") return disk = { ...original, content: args.content };
    if (cmd === "axis_startup_document") return disk;
    return fallback(cmd, args, options);
  });
  await render();
  const editor = host.querySelector<HTMLElement>(".ProseMirror")!;
  const file = new File(["data"], "截图.png", { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(4) });
  await act(async () => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { files: [file], getData: () => "" } });
    editor.dispatchEvent(e);
  });
  const button = () => host.querySelector<HTMLButtonElement>(".axis-markdown-attachment button");
  const pasted = button();
  expect(pasted?.querySelector("img")?.alt).toBe("截图.png");
  const history = (key: string) => act(async () => {
    editor.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }));
  });
  if (undo) {
    await history("z");
    expect(button()).toBeNull();
  }
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document_as", expect.objectContaining({
    importedHrefs: [href], content: undo ? "" : expect.stringContaining(markdown),
  }));
  if (undo) {
    await history("y");
    expect(button()?.querySelector("img")?.alt).toBe("截图.png");
    await keyboard("s");
    expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", expect.objectContaining({ path, content: expect.stringContaining(markdown) }));
  } else expect(button()).toBe(pasted);
  await act(async () => button()!.click());
  expect(bridge.invoke).toHaveBeenCalledWith("axis_editor_open_attachment", { target: { path }, href });
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
  expect(button()?.querySelector("img")?.alt).toBe("截图.png");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_editor_read_attachment", { target: { path }, href, raw: true });
});
it("backspaces the intended CRLF between two differently terminated blank lines", async () => {
  startup = { ...original, content: "first\r\n\nsecond" };
  await render();
  await click("源码");
  const el = host.querySelector("textarea")!;
  await act(async () => {
    el.focus();
    el.setSelectionRange(6, 6);
    el.dispatchEvent(new Event("select", { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "first\nsecond");
    el.setSelectionRange(5, 5);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
  });
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", {
    path, expectedVersion: "v1", content: "first\nsecond",
  });
});
it("sends an actual rich-editor change through the current layout version before Ctrl+S", async () => {
  await render();
  const editor = host.querySelector<HTMLElement>('[aria-label="文档正文"]')!;
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => "新" } });
    editor.dispatchEvent(event);
  });
  expect(editor.textContent).toBe("新甲");
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_compose_document", {
    content: "甲", rows: [{ id: 0, group: 0, text: "新甲" }], layoutVersion: 5,
  });
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, content: "新甲", expectedVersion: "v1" });
});
it("keeps a dirty draft across a cancelled switch and OS close, then saves a conflict as a copy", async () => {
  await render();
  await click("源码");
  await source("我的编辑");
  saveError = "CONFLICT:外部修改";
  await keyboard("o");
  await click("放弃更改");
  expect(host.querySelector("textarea")?.value).toBe("我的编辑");
  expect(host.querySelector("footer")?.textContent).toContain("未保存");
  const preventDefault = vi.fn();
  await act(async () => { bridge.onCloseRequested.mock.calls[0][0]({ preventDefault }); });
  expect(preventDefault).toHaveBeenCalledOnce();
  await click("取消");
  expect(bridge.destroy).not.toHaveBeenCalled();
  await keyboard("s");
  expect(host.querySelector("dialog h2")?.textContent).toBe("无法安全写回原文件");
  await click("继续编辑");
  expect(host.querySelector("textarea")?.value).toBe("我的编辑");
  await keyboard("s");
  await click("另存副本");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document_as", {
    content: "我的编辑", suggestedName: "稿件 - 副本.md", sourcePath: path, expectedVersion: "v1",
  });
  expect(host.querySelector("footer")?.textContent).toContain("已保存");
});

it("undoes and redoes a saved rich edit after later Markdown byte offsets shift", async () => {
  startup = { ...original, content: "甲\n\n乙" };
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation(async (command, args) => {
    if (command === "axis_layout_document") {
      let offset = 0;
      return args.content.split("\n\n").map((text: string) => {
        const row = { id: offset, text, group: 0 };
        offset += new TextEncoder().encode(text).length + 2;
        return row;
      });
    }
    if (command === "axis_compose_document") return args.rows.map((row: Row) => row.text).join("\n\n");
    return fallback(command, args);
  });
  await render();
  const editor = host.querySelector<HTMLElement>('[aria-label="文档正文"]')!;
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => "新" } });
    editor.dispatchEvent(event);
  });
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, expectedVersion: "v1", content: "新甲\n\n乙" });
  const historyKey = (key: string) => act(async () => {
    editor.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await historyKey("z");
  expect(editor.textContent).toBe("甲乙");
  expect(host.querySelector("footer")?.textContent).toContain("正在保存");
  await historyKey("y");
  expect(editor.textContent).toBe("新甲乙");
  expect(host.querySelector("footer")?.textContent).toContain("已保存");
  await historyKey("z");
  await keyboard("s");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, expectedVersion: "v2", content: "甲\n\n乙" });
});
it("opens a selected document and renders protected remote images without loading resource elements", async () => {
  opened = { ...original, content: protectedContent };
  await render();
  await click("打开");
  expect(host.querySelector(".axis-markdown-protected")?.textContent).toContain("插图");
  expect(host.querySelector("img, iframe, video, audio, object, a")).toBeNull();
  await keyboard("n");
  expect(host.querySelector("footer")?.textContent).toContain("新文档");
});

it("asks for the location of an untitled note before following a typed wikilink", async () => {
  startup = null;
  const { open, saveAs } = stubPages();
  await render();
  await click("源码");
  await source(pageMarkdown);
  await click("编辑");
  saveAs.mockResolvedValueOnce(null);
  await visitPage();
  expect(open).not.toHaveBeenCalled();
  expect(host.querySelector("footer")?.textContent).toContain("未保存");
  await visitPage();
  expect(open).toHaveBeenCalledWith({ source: path, target: pageTarget });
  expect(host.querySelector("footer")?.textContent).toContain(linked.path);
  expect(host.querySelector("dialog")).toBeNull();
});

it("reveals a heading and a subpage without moving the rich selection, resetting undo or following the link", async () => {
  startup = { ...original, content: "# 起点\n\n段落\n\n## 第二节\n\n" + pageMarkdown };
  const { open } = stubPages();
  await render();
  const editor = host.querySelector<HTMLElement>('[aria-label="文档正文"]')!;
  await act(async () => {
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { getData: () => "改" } });
    editor.dispatchEvent(paste);
  });
  const top = host.querySelector<HTMLElement>("main")!;
  vi.spyOn(editor.querySelector("h2")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 500, 100, 20));
  const selection = document.getSelection()!;
  const before = [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset];
  const nav = host.querySelector("#axis-note-nav")!;
  const navButton = (text: string) => [...nav.querySelectorAll("button")].find(button => button.textContent === text)!;
  await act(async () => navButton("第二节").click());
  expect(top.scrollTop).toBe(480);
  await act(async () => navButton("目标").click());
  expect(open).not.toHaveBeenCalled();
  expect([selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]).toEqual(before);
  expect(host.querySelector(".axis-inspector .axis-md-tools")).toBeTruthy();
  expect(top.querySelector(".axis-md-tools")).toBeNull();
  await act(async () => { editor.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); });
  expect(editor.textContent).not.toContain("改");
});

it("lists only the native directory entries and opens one through the existing unsaved-file flow", async () => {
  const { open } = stubPages();
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation(async (cmd, args) => cmd === "axis_list_document_directory" ?
    [{ name: original.name, target: "./" + original.name }, { name: linked.name, target: "./" + linked.name }] : fallback(cmd, args));
  await render();
  await click("源码");
  await source("保留原稿");
  saveError = "CONFLICT:外部修改";
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="浏览文件目录"]')!.click());
  expect(bridge.invoke).toHaveBeenCalledWith("axis_list_document_directory", { source: path });
  await click(linked.name);
  expect(open).toHaveBeenCalledWith({ source: path, target: "./" + linked.name });
  await click("取消");
  expect(host.querySelector("textarea")?.value).toBe("保留原稿");
  await click(linked.name);
  await click("放弃更改");
  expect(host.querySelector(".file-path")?.textContent).toBe(linked.path);
});

it("browses a selected folder one level at a time and keeps the note when a picker or dirty navigation is cancelled", async () => {
  const chosen = { name: "资料库", path: "D:\\资料库" };
  const target = { ...original, name: "分析.md", path: chosen.path + "\\管理\\分析.md" };
  const pick = vi.fn().mockResolvedValueOnce(chosen).mockResolvedValueOnce(null);
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "axis_choose_workspace_folder") return pick();
    if (cmd === "axis_list_workspace_folder") return args.relative === "" ?
      [{ name: "管理", relative: "管理", directory: true }] :
      [{ name: target.name, relative: "管理/分析.md", directory: false }];
    if (cmd === "axis_open_workspace_document") return target;
    return fallback(cmd, args);
  });
  await render();
  await click("源码");
  await source("编辑中的原稿");
  await click("打开文件夹");
  const nav = host.querySelector("#axis-note-nav")!;
  const from = (scope: Element, name: string) => act(async () => [...scope.querySelectorAll("button")].find(b => b.textContent === name)!.click());
  expect(host.querySelector("dialog")).toBeNull();
  expect(bridge.invoke).toHaveBeenCalledWith("axis_list_workspace_folder", { root: chosen.path, relative: "" });
  expect(bridge.invoke).not.toHaveBeenCalledWith("axis_list_workspace_folder", { root: chosen.path, relative: "管理" });
  await from(nav, "管理");
  await from(nav, "打开文件夹");
  expect(nav.textContent).toContain("分析.md");
  saveError = "CONFLICT:外部修改";
  await from(nav, "分析.md");
  await click("取消");
  expect(host.querySelector("textarea")?.value).toBe("编辑中的原稿");
  await from(nav, "分析.md");
  await click("放弃更改");
  expect(bridge.invoke).toHaveBeenCalledWith("axis_open_workspace_document", { root: chosen.path, relative: "管理/分析.md" });
  expect(host.querySelector(".file-path")?.textContent).toBe(target.path);
  const crumb = host.querySelector('nav[aria-label="文档路径"]')!;
  expect(crumb.textContent).toBe("资料库/管理/分析");
  const ancestor = crumb.querySelector<HTMLButtonElement>('[title="管理"]')!;
  ancestor.scrollIntoView = vi.fn();
  await act(async () => ancestor.focus());
  expect(ancestor.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest", behavior: "instant" });
  await from(crumb, "资料库");
  expect(nav.querySelector(".axis-nav-scroll")?.textContent).not.toContain("分析.md");
  await from(crumb, "管理");
  expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe("分析.md");
  await act(async () => crumb.querySelector<HTMLButtonElement>('[aria-label="搜索文件夹"]')!.click());
  const filter = nav.querySelector<HTMLInputElement>('[aria-label="筛选当前文件夹"]')!;
  expect(document.activeElement).toBe(filter);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, "不存在");
    filter.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(nav.querySelectorAll(".axis-nav-line")).toHaveLength(0);
  await act(async () => nav.querySelector<HTMLButtonElement>('[aria-label="上一级文件夹"]')!.click());
  expect(nav.textContent).toContain("管理");
  expect(nav.querySelector("input")).toBeNull();
});

it("retains folder browsing and the current draft if a target disappears or cannot be opened", async () => {
  startup = null;
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "axis_choose_workspace_folder") return { name: "文件夹", path: "D:\\文件夹" };
    if (cmd === "axis_list_workspace_folder") return [{ name: "原文.md", relative: "原文.md", directory: false }];
    if (cmd === "axis_open_workspace_document") throw Error("文件已移动");
    return fallback(cmd, args);
  });
  await render();
  await click("源码");
  await source("还没保存");
  await click("打开文件夹");
  await click("原文.md");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("文件已移动");
  expect(host.querySelector("textarea")?.value).toBe("还没保存");
  expect(host.querySelector("#axis-note-nav")?.textContent).toContain("原文.md");
  expect(host.querySelector("dialog")).toBeNull();
});

it("navigates headings in mixed-EOL source without changing the textarea range or Markdown", async () => {
  startup = { ...original, content: "# 甲\r\n\n正文\r\n\r\n## 第 2 节" };
  await render();
  await click("源码");
  const source = host.querySelector("textarea")!;
  source.setSelectionRange(3, 7, "backward");
  await click("第 2 节");
  expect([source.selectionStart, source.selectionEnd, source.selectionDirection]).toEqual([3, 7, "backward"]);
  expect(host.querySelector(".axis-nav-line[aria-current]")?.textContent).toBe("第 2 节");
  expect(host.querySelector("footer")?.textContent).toContain("已保存");
});

it("reads the unsaved document using the shared renderer and returns to the same editor and undo stack", async () => {
  await render();
  const editor = host.querySelector<HTMLElement>(".ProseMirror")!;
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { getData: () => "未保存" } });
  await act(async () => { editor.dispatchEvent(paste); });
  await click("阅读");
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(host.querySelector(".axis-reading-page .axis-markdown-reading")?.textContent).toContain("未保存甲");
  expect(host.querySelector(".rich-page")?.hasAttribute("hidden")).toBe(true);
  expect(host.querySelector(".axis-inspector")?.hasAttribute("hidden")).toBe(true);
  expect(bridge.invoke.mock.calls.some(([cmd]) => cmd === "axis_save_document")).toBe(false);
  await click("编辑");
  expect(host.querySelector(".ProseMirror")).toBe(editor);
  await act(async () => { editor.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); });
  expect(editor.textContent).toBe("甲");
  expect(host.querySelector("footer")?.textContent).toContain("已保存");
});

it("returns to the same unsaved source and selection after reading", async () => {
  await render();
  await click("源码");
  await source("# 临时标题\n\n这一段保留选区。");
  const input = host.querySelector("textarea")!;
  input.setSelectionRange(7, 11, "backward");
  await click("阅读");
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(host.querySelector(".axis-reading-page")?.textContent).toContain("临时标题");
  await click("源码");
  expect(host.querySelector("textarea")).toBe(input);
  expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([7, 11, "backward"]);
  expect(host.querySelector("footer")?.textContent).toContain("正在保存");
});

it("debounces automatic writes, keeps typing during a write, and uses the new version for the next one", async () => {
  vi.useFakeTimers();
  const fallback = bridge.invoke.getMockImplementation()!;
  let finish!: (file: DiskFile) => void;
  const write = vi.fn().mockImplementationOnce(() => new Promise<DiskFile>(resolve => { finish = resolve; }))
    .mockImplementation(args => Promise.resolve({ ...original, content: args.content, version: "v3" }));
  bridge.invoke.mockImplementation((cmd, args) => cmd === "axis_save_document" ? write(args) : fallback(cmd, args));
  await render();
  await click("源码");
  await source("第一");
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  await source("第一段");
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(write).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(write).toHaveBeenCalledExactlyOnceWith({ path, expectedVersion: "v1", content: "第一段", automatic: true });
  expect(host.querySelector("main")?.inert).toBeFalsy();
  await source("第一段加新字");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(write).toHaveBeenCalledTimes(1);
  await act(async () => finish({ ...original, version: "v2", content: "第一段" }));
  expect(host.querySelector("textarea")?.value).toBe("第一段加新字");
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  expect(write).toHaveBeenLastCalledWith({ path, expectedVersion: "v2", content: "第一段加新字", automatic: true });
  expect(host.querySelector("footer")?.textContent).toContain("已保存");
});

it("waits for composition and quietly pauses on an external edit while keeping the latest draft", async () => {
  vi.useFakeTimers();
  await render();
  await click("源码");
  const input = host.querySelector("textarea")!;
  const composing = (type: string) => act(async () => input.dispatchEvent(new CompositionEvent(type, { bubbles: true })));
  await composing("compositionstart");
  await source("中文");
  await act(async () => { await vi.advanceTimersByTimeAsync(1800); });
  expect(bridge.invoke.mock.calls.some(([cmd]) => cmd === "axis_save_document")).toBe(false);
  saveError = "CONFLICT:外部修改";
  await composing("compositionend");
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, expectedVersion: "v1", content: "中文", automatic: true });
  expect(host.querySelector("dialog")).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("自动保存已暂停");
  await source("中文续写");
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(bridge.invoke.mock.calls.filter(([cmd]) => cmd === "axis_save_document")).toHaveLength(1);
  expect(journal.change).toHaveBeenLastCalledWith(expect.objectContaining({ body: { mode: "source", content: "中文续写" } }));
});

it.each(["w", "n"])("flushes the last edit immediately before Ctrl+%s without prompting", async key => {
  await render();
  await click("源码");
  await source("最后一笔");
  await keyboard(key);
  expect(bridge.invoke).toHaveBeenCalledWith("axis_save_document", { path, expectedVersion: "v1", content: "最后一笔", automatic: true });
  expect(host.querySelector("dialog")).toBeNull();
  if (key === "w") expect(bridge.destroy).toHaveBeenCalledOnce();
  else expect(host.querySelector("footer")?.textContent).toContain("新文档");
});

it("restores theme ink from the legacy gray preset and retains other appearance choices", async () => {
  localStorage.setItem("axis.markdown.appearance.v1", JSON.stringify({ ink: "#555C67", paper: "#fff8e8", wide: true }));
  await render();
  const paper = host.querySelector("main")!;
  expect(paper.style.getPropertyValue("--axis-md-ink")).toBe("");
  expect(paper.style.getPropertyValue("--axis-md-paper")).toBe("#fff8e8");
  expect(paper.dataset.wide).toBe("true");
});

it.each(["阅读", "源码"])("keeps the rich editor when a genuine boundary error prevents opening %s", async mode => {
  await render();
  const editor = host.querySelector(".ProseMirror");
  const fallback = bridge.invoke.getMockImplementation()!;
  bridge.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "axis_source_draft") throw Error("只读块顺序发生变化");
    return fallback(cmd, args);
  });
  // An untouched document can switch from its cached bytes; make this one dirty.
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { getData: () => "未保存" } });
  await act(async () => { editor!.dispatchEvent(paste); });
  await click(mode);
  expect(host.querySelector(".ProseMirror")).toBe(editor);
  expect(editor?.textContent).toBe("未保存甲");
  expect(host.textContent).toContain("只读块顺序发生变化。当前编辑已保留");
  expect(host.textContent).not.toContain("可以切换到源码继续编辑");
});
