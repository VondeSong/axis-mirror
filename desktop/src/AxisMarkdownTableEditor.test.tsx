// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@tiptap/pm/view";
import { expect, it, vi } from "vitest";
import AxisMarkdownEditor from "./AxisMarkdownEditor";
import { editTableGrid, parseStructuredMarkdown } from "./AxisMarkdownStructure";
import type { Row } from "./PreviewEditSync";

const source = "| **一** | 二 |\r\n| :--- | ---: |\n| 三 | 四 |";
it("keeps unrelated bytes and alignment when the table grows and shrinks", () => {
  const data = parseStructuredMarkdown(source)!;
  if (data.kind !== "table") throw Error();
  expect(editTableGrid(source, data, 1, 0, "addColumn")).toBe("| **一** |  | 二 |\r\n| :--- | --- | ---: |\n| 三 |  | 四 |");
  expect(editTableGrid(source, data, 0, 0, "addRow")).toBe("| **一** | 二 |\r\n| :--- | ---: |\n|  |  |\n| 三 | 四 |");
  expect(editTableGrid(source, data, 0, 0, "removeRow")).toBe("| 三 | 四 |\r\n| :--- | ---: |");
});

it("edits the clicked cell directly, navigates, changes dimensions and undoes in the real editor", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  const change = vi.fn<(rows: Row[]) => void>();
  const cells = () => host.querySelector<HTMLTableElement>(".axis-md-edit-grid table")!.rows;
  const field = () => host.querySelector<HTMLInputElement>(".axis-md-edit-grid input")!;
  const btn = (label: string) => [...host.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === label || b.textContent === label)!;
  const press = (key: string, extras: KeyboardEventInit = {}) => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extras }));
  });
  const text = (value: string) => act(async () => {
    const input = field();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await act(async () => root.render(<AxisMarkdownEditor rows={[{ id: 0, text: source, group: 0 }]}
      documentKey="grid" onChange={change} />));
    expect(cells()[0].cells[0].querySelector("strong")?.textContent).toBe("一");
    expect(field()).toBeNull();
    await act(async () => cells()[1].cells[1].click());
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe("四");
    await text("中文");
    expect(change.mock.lastCall?.[0][0].text).toBe(source.replace("四", "中文"));
    await press("z", { ctrlKey: true });
    expect(change.mock.lastCall?.[0][0].text).toBe(source);
    await press("y", { ctrlKey: true });
    expect(field().value).toBe("中文");
    await press("ArrowUp", { isComposing: true });
    expect(field().getAttribute("aria-label")).toBe("第 2 行第 2 列");
    await press("ArrowUp");
    expect(field().value).toBe("二");
    await text("标题修改");
    await press("z", { ctrlKey: true });
    expect(field().value).toBe("二");
    expect(cells()[1].cells[1].textContent).toBe("中文");
    await press("Tab", { shiftKey: true });
    expect(field().value).toBe("**一**");
    await act(async () => btn("在表格底部添加行").click());
    expect(cells()).toHaveLength(3);
    expect(field().getAttribute("aria-label")).toBe("第 3 行第 1 列");
    await act(async () => btn("单元格操作").click());
    await act(async () => btn("在右侧插入列").click());
    expect(cells()[0].cells).toHaveLength(3);
    expect(field().getAttribute("aria-label")).toBe("第 3 行第 2 列");
    await press("Escape");
    expect(field()).toBeNull();
    expect(host.querySelector(".axis-table-more")).toBeNull();
    expect(cells()[0].cells[0].querySelector("strong")?.textContent).toBe("一");
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});

it("preserves horizontal scroll on a pointer click and reveals an offscreen keyboard destination", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(async () => root.render(<AxisMarkdownEditor rows={[{ id: 0, text: source, group: 0 }]}
      documentKey="partially-visible-cell" onChange={() => {}} />));
    const port = host.querySelector<HTMLElement>(".axis-md-table")!;
    const [first, last] = Array.from(port.querySelectorAll("th"));
    vi.spyOn(port, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 160, 64));
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 90, 32));
    vi.spyOn(last, "getBoundingClientRect").mockReturnValue(new DOMRect(90, 0, 90, 32));
    await act(async () => last.click());
    expect(port.scrollLeft).toBe(0);
    expect(last.querySelector("input")).toBe(document.activeElement);
    await act(async () => first.click());
    await act(async () => {
      first.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(port.scrollLeft).toBe(20);
    expect(last.querySelector("input")).toBe(document.activeElement);
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});

it("moves a whole table past a divider by its grip while preserving cells, history and protected boundaries", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom has no caret rectangles for ProseMirror's scroll after undo.
  const caret = vi.spyOn(EditorView.prototype, "coordsAtPos").mockReturnValue(new DOMRect());
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  const rows: Row[] = [source, "---", "下方", "<!-- 保留 -->", "下一组"].map((text, i) => ({
    id: i, text, group: i === 3 ? null : i === 4 ? 1 : 0,
  }));
  const change = vi.fn<(rows: Row[]) => void>();
  const row = (id: number) => host.querySelector<HTMLElement>(`.ProseMirror > [data-row-id="${id}"]`)!;
  const grip = () => row(0).querySelector<HTMLButtonElement>(":scope > .axis-markdown-grip")!;
  const fire = (name: string, target: Element) => act(async () => {
    target.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, clientY: 10 }));
  });
  const press = (target: HTMLElement, key: string, init: KeyboardEventInit) => act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, ...init, bubbles: true, cancelable: true }));
  });
  try {
    await act(async () => root.render(<AxisMarkdownEditor rows={rows} documentKey="table-drag" onChange={change} />));
    const doc = host.querySelector<HTMLElement>(".ProseMirror")!;
    expect(grip().getAttribute("aria-label")).toContain("拖动表格");
    expect(grip().draggable).toBe(true);
    const cell = row(0).querySelector("td")!;
    await fire("click", cell);
    expect(row(0).querySelector("input")).toBe(document.activeElement);
    await fire("dragstart", cell);
    expect(host.querySelector(".axis-md-drag-preview")).toBeNull();
    await fire("dragstart", grip());
    expect(host.querySelector(".axis-md-drag-preview table")?.textContent).toContain("四");
    await fire("dragover", row(4));
    expect(host.querySelector<HTMLElement>(".axis-md-row-drop-line")!.hidden).toBe(true);
    await fire("dragover", row(2));
    expect(host.querySelector<HTMLElement>(".axis-md-row-drop-line")!.hidden).toBe(false);
    await fire("drop", row(2));
    expect(change.mock.lastCall?.[0]).toEqual([rows[1], rows[2], rows[0], rows[3], rows[4]]);
    expect(host.querySelector(".axis-md-drag-preview")).toBeNull();
    await press(doc, "z", { ctrlKey: true, keyCode: 90 });
    expect(change.mock.lastCall?.[0]).toEqual(rows);
    await press(doc, "y", { ctrlKey: true, keyCode: 89 });
    expect(change.mock.lastCall?.[0]?.[2]).toEqual(rows[0]);
    await press(grip(), "ArrowUp", { altKey: true });
    expect(change.mock.lastCall?.[0]?.[1]).toEqual(rows[0]);
    await fire("click", row(0).querySelector("td")!);
    const field = document.activeElement as HTMLInputElement;
    expect(field.value).toBe("三");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "移动后");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(change.mock.lastCall?.[0][1].text).toBe(source.replace("三", "移动后"));
  } finally {
    await act(async () => root.unmount()); host.remove(); caret.mockRestore(); vi.unstubAllGlobals();
  }
});
