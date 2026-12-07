// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@tiptap/pm/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AxisMarkdownEditor from "./AxisMarkdownEditor";
import type { Row } from "./PreviewEditSync";

const row = (id: number, text: string, group: number | null = 0): Row => ({ id, text, group });
const examples = [row(3, "# 一"), row(22, "**二**"), { ...row(27, "三"), softBreakBefore: true }, row(45, "[[四|目标]]")];
let host: HTMLElement, root: ReturnType<typeof createRoot>;
let generation = 0;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(EditorView.prototype, "coordsAtPos").mockReturnValue(new DOMRect());
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function open(rows = examples) {
  const change = vi.fn<(value: Row[]) => void>();
  await act(async () => root.render(<AxisMarkdownEditor blockSelection clipboardSource={"中文\r\n"} rows={rows}
    initialRowId={3} documentKey={String(++generation)} onChange={change} />));
  return change;
}
const rowsOnPaper = () => Array.from(host.querySelectorAll<HTMLElement>(".ProseMirror > [data-row-id]"));
const selected = () => rowsOnPaper().filter(el => el.hasAttribute("data-axis-block-selected")).map(el => Number(el.dataset.rowId));
const paper = () => host.querySelector<HTMLElement>(".axis-md-writing")!;
const grip = (id: number) => rowsOnPaper().find(el => Number(el.dataset.rowId) === id)!.querySelector<HTMLButtonElement>(".axis-markdown-grip")!;
const click = (id: number, opts: MouseEventInit = {}) => act(async () => {
  grip(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...opts }));
});
const key = (key: string, options: KeyboardEventInit = {}) => act(async () => {
  (document.activeElement ?? paper()).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
});
const clipboard = async (type: "copy" | "cut") => {
  const data = new Map<string, string>();
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { setData: (type: string, text: string) => data.set(type, text) } });
  await act(async () => { document.activeElement?.dispatchEvent(e); });
  return data;
};
const pointer = (el: EventTarget, type: string, x: number, y: number) => act(async () => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(event, "pointerId", { value: 1 });
  el.dispatchEvent(event);
});

it("selects continuous and separated blocks by their grips and copies their actual Markdown in document order", async () => {
  const change = await open();
  await click(3);
  expect(grip(3).getAttribute("aria-pressed")).toBe("true");
  await click(27, { shiftKey: true });
  expect(selected()).toEqual([3, 22, 27]);
  expect((await clipboard("copy")).get("text/markdown")).toBe("# 一\r\n\r\n**二**\r\n三");
  await click(22, { ctrlKey: true });
  await click(45, { metaKey: true });
  expect(selected()).toEqual([3, 27, 45]);
  expect(grip(22).getAttribute("aria-pressed")).toBe("false");
  expect((await clipboard("copy")).get("text/plain")).toBe("# 一\r\n\r\n三\r\n\r\n[[四|目标]]");
  await key("Escape");
  expect(selected()).toEqual([]);
  expect(change).not.toHaveBeenCalled();
});

it("keeps typing off the old caret and cuts exactly the selected blocks as a single undoable edit", async () => {
  const change = await open();
  await click(22); await click(45, { ctrlKey: true });
  await key("x");
  expect(document.activeElement).toBe(paper());
  expect(change).not.toHaveBeenCalled();
  expect(selected()).toEqual([22, 45]);
  expect((await clipboard("cut")).get("text/plain")).toBe("**二**\r\n\r\n[[四|目标]]");
  expect(change.mock.lastCall?.[0]).toEqual([examples[0], examples[2]]);
  expect(selected()).toEqual([]);
  await key("z", { ctrlKey: true, keyCode: 90 });
  expect(change.mock.lastCall?.[0]).toEqual(examples);
});

it("preserves the blank writing row after deleting all and refuses a whole edit across hidden protected Markdown", async () => {
  const change = await open();
  await click(3); await click(45, { shiftKey: true }); await key("Delete");
  expect(change.mock.lastCall?.[0].map(item => item.text)).toEqual([""]);
  await key("z", { ctrlKey: true, keyCode: 90 });
  expect(change.mock.lastCall?.[0]).toEqual(examples);
  const next = await open([row(3, "甲"), row(16, "<!--作者的注释-->", null), row(45, "乙", 1)]);
  await click(3); await click(45, { shiftKey: true }); await key("Backspace");
  expect(selected()).toEqual([3, 45]);
  expect(next).not.toHaveBeenCalled();
  expect(host.textContent).toContain("跨过受保护内容");
  expect((await clipboard("cut")).get("text/plain")).toBe("甲\r\n\r\n乙");
  expect(next).not.toHaveBeenCalled();
});

it("sweeps in either direction from the paper gutter, clears on a text press, and keeps a second-click formatting menu", async () => {
  const change = await open();
  const editor = host.querySelector<HTMLElement>(".ProseMirror")!;
  vi.spyOn(editor, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 8, 400, 200));
  rowsOnPaper().forEach((el, i) => vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 10 + i * 40, 400, 30)));
  await pointer(paper(), "pointerdown", 52, 95);
  expect(editor.classList.contains("axis-md-range-selecting")).toBe(true);
  await pointer(window, "pointermove", 133, 15);
  expect(selected()).toEqual([3, 22, 27]);
  await pointer(window, "pointerup", 133, 15);
  expect(editor.classList.contains("axis-md-range-selecting")).toBe(false);
  await pointer(rowsOnPaper()[2], "pointerdown", 105, 95);
  expect(selected()).toEqual([]);
  await click(22); await click(22);
  expect(host.querySelector('[aria-label="段落格式"]')).not.toBeNull();
  expect(change).not.toHaveBeenCalled();
});
