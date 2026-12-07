// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@tiptap/pm/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AxisMarkdownEditor, { type AxisMarkdownEditorProps } from "./AxisMarkdownEditor";
import AxisMarkdownInsertPanel, { parseAxisToolPayload } from "./AxisMarkdownInsertPanel";
import type { AxisPageChoice } from "./AxisPageLinks";
import { axisToolMime } from "./AxisMarkdownSidebar";
import type { Row } from "./PreviewEditSync";

const row = (id: number, text: string, group: number | null = 0): Row => ({ id, text, group });
const original = [row(7, "首段"), row(14, "<!--不可改-->", null), row(28, "末段", 2)];
const change = vi.fn<(rows: Row[]) => void>();
const pages = { choose: vi.fn<() => Promise<AxisPageChoice | null>>(),
  resolve: vi.fn<(target: string) => Promise<AxisPageChoice | null>>(), open: vi.fn(async () => {}) };
let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  pages.resolve.mockImplementation(async target => ({ target, title: "目标标题", excerpt: "来自目标文件的摘要" }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
const render = (props: Partial<AxisMarkdownEditorProps> = {}) => act(async () => root.render(
  <AxisMarkdownEditor documentKey="A" sourceVersion="v1" rows={original} initialRowId={7}
    onChange={change} pages={pages} {...props} />));
const button = (name: string) => Array.from(host.querySelectorAll("button"))
  .find(el => el.textContent === name || el.getAttribute("aria-label") === name || el.title === name)!;
const click = (name: string) => act(async () => button(name).click());
const editor = () => host.querySelector<HTMLElement>(".axis-markdown-document")!;
const texts = () => change.mock.lastCall![0].map(r => r.text);
const undo = () => act(async () => {
  editor().dispatchEvent(new KeyboardEvent("keydown", { key: "z", keyCode: 90, ctrlKey: true, bubbles: true }));
});
async function select(fromId: number, from: number, toId: number, to: number) {
  const text = (id: number) => editor().querySelector('[data-row-id="' + id + '"]')!.lastChild!;
  await act(async () => {
    editor().focus();
    window.getSelection()!.setBaseAndExtent(text(fromId), from, text(toId), to);
    document.dispatchEvent(new Event("selectionchange"));
  });
}
async function drop(name: string, target: Element) {
  const values = new Map<string, string>();
  const data = { setData: (type: string, value: string) => values.set(type, value),
    getData: (type: string) => values.get(type) ?? "", get types() { return Array.from(values.keys()); } };
  const drag = (type: string) => {
    const event = new MouseEvent(type, { clientY: 30, bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: data });
    return event;
  };
  await act(async () => {
    button(name).dispatchEvent(drag("dragstart"));
    expect(values.has(axisToolMime)).toBe(true);
    target.dispatchEvent(drag("dragover"));
    const event = drag("drop");
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
}

it("shows the Markdown tabs by default, collapses independently, and inserts an undoable text paragraph", async () => {
  await render();
  const body = editor();
  expect(Array.from(host.querySelectorAll('[role="tab"]')).map(el => el.textContent)).toEqual(["插入","格式","样式","信息"]);
  await click("收起 Markdown 工具栏");
  expect(host.querySelector('[role="tabpanel"]')?.hasAttribute("hidden")).toBe(true);
  await click("展开 Markdown 工具栏");
  expect(editor()).toBe(body);
  await click("文本");
  expect(texts()).toEqual(["首段", "", "<!--不可改-->", "末段"]);
  await undo();
  expect(change.mock.lastCall![0]).toEqual(original);
  await click("信息");
  expect(host.querySelector("dl")?.textContent).toBe("字数7字符数16不包括空格14区块3页面链接0");
});

it("orders the insert rows like the reference and sends identical commands on click and drag", async () => {
  const action = vi.fn();
  await act(async () => root.render(<AxisMarkdownInsertPanel hasFiles extended onAction={action} />));
  const items = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-insert]"));
  expect(items.map(el => el.dataset.insert)).toEqual([
    "text", "page", "card", "file", "image", "unsplash", "codeBlock", "math", "mermaid", "whiteboard",
    "table", "gallery", "kanban", "dividerDots", "dividerDotted", "divider", "dividerBold", "pageBreak",
  ]);
  expect(host.querySelectorAll(".axis-md-table-picker button")).toHaveLength(40);
  expect(host.textContent).not.toMatch(/粘贴附件|提示块/);
  for (const el of [...items, button("3 行 4 列")]) {
    action.mockClear();
    await act(async () => el.click());
    const drag = new Event("dragstart", { bubbles: true, cancelable: true });
    const setData = vi.fn<(type: string, value: string) => void>();
    Object.defineProperty(drag, "dataTransfer", { value: { setData } });
    el.dispatchEvent(drag);
    if (el.getAttribute("aria-disabled")) {
      expect(action).not.toHaveBeenCalled();
      expect(setData).not.toHaveBeenCalled();
      expect(document.getElementById(el.getAttribute("aria-describedby")!)?.hidden).toBe(false);
      expect(el.draggable).toBe(false);
    } else {
      expect(el.draggable).toBe(true);
      expect(setData.mock.calls[0][0]).toBe(axisToolMime);
      expect(action).toHaveBeenCalledExactlyOnceWith(parseAxisToolPayload(setData.mock.calls[0][1]));
    }
  }
  expect(action).toHaveBeenCalledExactlyOnceWith({ type: "table", rows: 3, columns: 4 });
  for (const invalid of ["table:6x8", "table:0x2", "table:2x9", "table:3x4extra", "unsplash", "whiteboard", "note"])
    expect(parseAxisToolPayload(invalid)).toBeUndefined();
  const first = button("1 行 1 列");
  await act(async () => first.focus());
  for (const key of ["ArrowDown", "ArrowRight"])
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  expect(document.activeElement).toBe(button("2 行 2 列"));
  expect(host.querySelectorAll(".axis-md-table-picker [data-lit=true]")).toHaveLength(4);
});

it("writes portable Markdown for the line samples, page break, code templates and collection, each in one undo step", async () => {
  await render();
  const expected: [string, string[]][] = [
    ["卡片", ["> [!NOTE]", "> "]],
    ["表格", ["|  |  |  |  |\n| --- | --- | --- | --- |\n|  |  |  |  |\n|  |  |  |  |"]],
    ["公式（TeX）", ["```math\nx^2\n```"]],
    ["Mermaid 图表", ["```mermaid\nflowchart LR\n  A --> B\n```"]],
    ["Kanban", ["| 待处理 | 进行中 | 已完成 |\n| --- | --- | --- |\n|  |  |  |"]],
    ["三点分隔线", ["***"]], ["点状分隔线", ["- - -"]], ["分隔线", ["---"]], ["粗分隔线", ["___"]],
    ["分页符", ['<div class="page-break"></div>']],
  ];
  for (const [label, markdown] of expected) {
    await click(label);
    expect(texts()).toEqual(["首段", ...markdown, "<!--不可改-->", "末段"]);
    await undo();
    expect(change.mock.lastCall![0]).toEqual(original);
  }
});

it("formats the live selection, preserves protected groups, and inserts a callout header and editable quote in one undo", async () => {
  await render();
  await click("格式");
  await click("二级标题");
  expect(editor().querySelector("h2")?.textContent).toBe("首段");
  await undo();
  await select(7, 0, 7, 2);
  await click("高亮");
  expect(texts()[0]).toBe("==首段==");
  expect(editor().querySelector("mark")?.textContent).toBe("首段");
  await undo();
  await select(7, 0, 28, 1);
  const count = change.mock.calls.length;
  await click("粗体");
  await click("提示块");
  expect(change).toHaveBeenCalledTimes(count);
  await select(28, 1, 28, 1);
  await click("提示块");
  expect(texts().slice(-2)).toEqual(["> [!NOTE]", "> "]);
  expect(change.mock.lastCall![0].slice(-1)[0]).toMatchObject({ group: 2, softBreakBefore: true });
  const caret = window.getSelection()?.anchorNode;
  expect((caret instanceof Element ? caret : caret?.parentElement)?.closest("blockquote")).toBeTruthy();
  await undo();
  expect(change.mock.lastCall![0]).toEqual(original);
  await click("提示块");
  await act(async () => { editor().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true })); });
  expect(change.mock.lastCall![0].slice(-2).map(r => [r.text, r.softBreakBefore])).toEqual([["> ", true], ["> ", true]]);
});

it("renders only whole page links, resolves their excerpt, opens, replaces and deletes a page with undo", async () => {
  const rows = [row(7,"内联 [[目标|别名]]"), row(12,"[[目标|别名]]"), row(34,"[[另一目标]]")];
  await render({ rows });
  expect(editor().querySelectorAll(".axis-md-page-link")).toHaveLength(2);
  expect(editor().querySelector(".axis-markdown-link")?.textContent).toBe("别名");
  const card = editor().querySelector<HTMLButtonElement>(".axis-md-page-link")!;
  expect(card.querySelector("strong")?.textContent).toBe("别名");
  expect(card.textContent).toContain("来自目标文件的摘要");
  expect(editor().querySelectorAll(".axis-md-page-link strong")[1].textContent).toBe("目标标题");
  await act(async () => card.click());
  expect(pages.open).toHaveBeenCalledWith("目标");
  pages.choose.mockResolvedValue({ target: "目录/新页面", title: "新页面" });
  await click("页面操作");
  await click("更换目标页面");
  expect(texts()).toEqual([rows[0].text, "[[目录/新页面|新页面]]", rows[2].text]);
  await click("页面操作");
  await click("删除页面链接");
  expect(texts()).toEqual([rows[0].text, rows[2].text]);
  await undo();
  expect(texts()[1]).toBe("[[目录/新页面|新页面]]");
});

it("uses the drop row and group for divider and page, refuses a protected target, and discards a late page after navigation", async () => {
  await render();
  const last = () => editor().querySelector('[data-row-id="28"]')!;
  await drop("分隔线", last());
  expect(change.mock.lastCall![0].slice(-1)[0]).toMatchObject({ text: "---", group: 2 });
  expect(editor().querySelector("hr")).toBeTruthy();
  const count = change.mock.calls.length;
  await drop("文本", editor().querySelector(".axis-markdown-protected")!);
  expect(change).toHaveBeenCalledTimes(count);
  pages.choose.mockResolvedValueOnce({ target: "链接", title: "链接" });
  await drop("页面", last());
  expect(change.mock.lastCall![0].slice(-2).map(r => [r.text, r.group])).toEqual([["[[链接]]", 2], ["---", 2]]);
  let finish!: (choice: AxisPageChoice | null) => void;
  pages.choose.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click("页面");
  await render({ documentKey: "B", rows: [row(7, "另一文档")] });
  await act(async () => finish({ target: "迟到", title: "迟到" }));
  expect(editor().textContent).toBe("另一文档");
  expect(change).toHaveBeenCalledTimes(count + 1);
});

it("filters the image picker, keeps a selected atom as its async file anchor across a save, and resets the generic picker", async () => {
  const picker = createRef<HTMLInputElement>();
  const href = "axis-attachments/" + "a".repeat(64) + ".pdf", markdown = "[档案.pdf](" + href + ")";
  const backend = { importFile: vi.fn(async () => ({ name: "档案.pdf", image: false, href, markdown })),
    openFile: vi.fn(), readImage: vi.fn() };
  const attachments = { picker, target: () => ({ path: "A.md" }), backend };
  const files = (name: string) => Object.defineProperty(picker.current!, "files", { configurable: true, value: [new File(["x"], name)] });
  const changed = () => act(async () => { picker.current!.dispatchEvent(new Event("change")); });
  await render({ rows: [row(7, "[[目标]]")], attachments });
  await click("图片");
  expect(picker.current!.accept).toContain(".webp");
  files("档案.pdf");
  await changed();
  expect(backend.importFile).not.toHaveBeenCalled();
  expect(host.textContent).toContain("请选择 PNG");
  await click("文件附件");
  expect(picker.current!.accept).toBe("");
  await render({ rows: [row(40, "[[目标]]")], sourceVersion: "v2", attachments });
  files("档案.pdf");
  await changed();
  expect(texts()).toEqual(["[[目标]]", markdown, ""]);
  expect(change.mock.lastCall![0][0].id).toBe(40);
});

it("opens a file picker at the drop instead of the prior selection", async () => {
  const picker = createRef<HTMLInputElement>();
  const href = "axis-attachments/" + "a".repeat(64) + ".pdf", markdown = "[文档.pdf](" + href + ")";
  const backend = { importFile: vi.fn(async () => ({ href, markdown, name: "文档.pdf", image: false })),
    openFile: vi.fn(), readImage: vi.fn() };
  await render({ attachments: { picker, backend, target: () => ({ path: "A.md" }) } });
  vi.spyOn(EditorView.prototype, "posAtCoords").mockReturnValue({ pos: 7, inside: 5, affinity: 1 });
  await drop("文件附件", editor().querySelector('[data-row-id="28"]')!);
  Object.defineProperty(picker.current!, "files", { value: [new File(["x"], "文档.pdf")] });
  await act(async () => { picker.current!.dispatchEvent(new Event("change")); });
  expect(change.mock.lastCall![0].slice(-3).map(r => [r.text,r.group])).toEqual([["末",2],[markdown,2],["段",2]]);
});

it("promotes only complete pasted link paragraphs, including the middle of a multiline paste, in one undo step", async () => {
  const rows = [row(7, "")];
  await render({ rows });
  const paste = (text: string) => act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
    editor().dispatchEvent(event);
  });
  await paste("[[页面]]");
  expect(editor().querySelectorAll(".axis-md-page-link")).toHaveLength(1);
  await paste("替换所选页面");
  expect(texts()).toEqual(["替换所选页面"]);
  await undo();
  expect(texts()).toEqual(["[[页面]]"]);
  await undo();
  expect(change.mock.lastCall![0]).toEqual(rows);
  await paste("前言\n[[目标|别名]]\n结尾 [[内联]]");
  expect(texts()).toEqual(["前言", "[[目标|别名]]", "结尾 [[内联]]"]);
  expect(editor().querySelectorAll(".axis-md-page-link")).toHaveLength(1);
  expect(editor().querySelector(".axis-markdown-link")?.textContent).toBe("内联");
  await undo();
  expect(change.mock.lastCall![0]).toEqual(rows);
});

it("accepts a typed page target when the host has no page chooser and cancelling leaves the document intact", async () => {
  await render({ pages: undefined });
  await click("页面");
  await click("取消");
  expect(change).not.toHaveBeenCalled();
  await click("页面");
  const input = host.querySelector<HTMLInputElement>(".axis-md-page-target input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "资料/页面");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("插入页面链接");
  expect(texts()[1]).toBe("[[资料/页面]]");
});

it("loads only nearby page excerpts, shares concurrent reads, and lets users open a page before its preview loads", async () => {
  let emit!: (entries: { target: Element; isIntersecting: boolean }[]) => void;
  const observed = new Set<Element>();
  const start = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: typeof emit, options: IntersectionObserverInit) {
      emit = callback;
      start(options.rootMargin);
    }
    observe(element: Element) { observed.add(element); }
    unobserve(element: Element) { observed.delete(element); }
    disconnect() { observed.clear(); }
  });
  const rows = Array.from({ length: 100 }, (_, i) => row(i, "[[页面" + (i < 2 ? 0 : i) + "]]"));
  await render({ rows });
  expect(start.mock.calls).toEqual([["320px"]]);
  expect(observed.size).toBe(100);
  expect(pages.resolve).not.toHaveBeenCalled();
  const cards = Array.from(editor().querySelectorAll<HTMLButtonElement>(".axis-md-page-link"));
  await act(async () => cards[20].click());
  expect(pages.open).toHaveBeenCalledWith("页面20");
  expect(pages.resolve).not.toHaveBeenCalled();
  const visible = cards.slice(0, 2).map(target => ({ target, isIntersecting: true }));
  await act(async () => { emit([...visible, { target: cards[2], isIntersecting: false }]); emit(visible); });
  expect(pages.resolve.mock.calls).toEqual([["页面0"]]);
  expect(observed.size).toBe(98);
  await render({ rows: rows.slice(), pages: { ...pages } });
  expect(start).toHaveBeenCalledTimes(1);
  expect(pages.resolve).toHaveBeenCalledTimes(1);
  expect(cards[1].textContent).toContain("来自目标文件的摘要");
});
