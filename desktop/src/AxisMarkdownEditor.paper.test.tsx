// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AxisMarkdownEditor from "./AxisMarkdownEditor";
import type { Row } from "./PreviewEditSync";

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [new DOMRect()] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Reflect.deleteProperty(Range.prototype, "getClientRects");
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  vi.unstubAllGlobals();
});

async function mount(rows: Row[], enabled = true) {
  const changed = vi.fn<(next: Row[]) => void>();
  function Host() {
    const [value, setValue] = useState(rows);
    return <AxisMarkdownEditor documentKey="paper" appendOnPaperClick={enabled} extendedMarkdown rows={value}
      onChange={next => { changed(next); setValue(next); }} />;
  }
  await act(async () => root.render(<Host />));
  const paper = host.querySelector<HTMLElement>(".axis-md-writing")!;
  const editor = paper.querySelector<HTMLElement>('[role="textbox"]')!;
  const press = (target: Element, y = 120, button = 0) => act(async () => {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientY: y, button }));
  });
  return { changed, editor, paper, press };
}

it.each(["___", "| A |\n| --- |\n| B |", "最后一段", "[[子页]]"])(
  "places the caret in a single new body paragraph below %s", async last => {
    const original = { id: 25, text: last, group: 3 };
    const { editor, paper, changed, press } = await mount([original]);
    await press(paper);
    const body = editor.lastElementChild!;
    expect(body).toMatchObject({ tagName: "P" });
    expect(body.getAttribute("data-kind")).toBe("body");
    expect(changed.mock.lastCall?.[0]).toEqual([original, expect.objectContaining({ group: 3, text: "" })]);
    expect(document.activeElement).toBe(editor);
    expect(body.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
    await press(editor);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(editor.lastElementChild).toBe(body);
    await act(async () => {
      const typed = document.createTextNode("续写");
      body.insertBefore(typed, body.querySelector("br"));
      document.getSelection()?.collapse(typed, typed.length);
      await new Promise(done => setTimeout(done, 30));
    });
    expect(changed.mock.lastCall?.[0].map(row => row.text)).toEqual([last, "续写"]);
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent("keydown", { key: "z", keyCode: 90, ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(changed.mock.lastCall?.[0][0]).toEqual(original);
    expect(editor.textContent).not.toContain("续写");
  }
);

it.each([
  { name: "empty child-page body", rows: [{ id: 0, text: "", group: 0 }] },
  { name: "insertion slot after protected source", rows: [
    { id: 0, text: "<!--original-->", group: null }, { id: 15, text: "", group: 1 },
  ] },
])("reuses the $name without modifying the document", async ({ rows }) => {
  const { editor, paper, changed, press } = await mount(rows);
  const existing = editor.lastElementChild!;
  await press(paper);
  await press(paper);
  expect(editor.lastElementChild).toBe(existing);
  expect(existing.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
  expect(changed).not.toHaveBeenCalled();
});

it("ignores clicks beside existing content and secondary clicks", async () => {
  const { editor, paper, changed, press } = await mount([{ id: 0, text: "正文", group: 0 }]);
  vi.spyOn(editor.lastElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 320, 40));
  await press(paper, 35);
  await press(paper, 100, 2);
  expect(changed).not.toHaveBeenCalled();
});

it("keeps a closed-over editing surface and an unclosed protected tail immutable", async () => {
  let mounted = await mount([{ id: 0, text: "正文", group: 0 }], false);
  await mounted.press(mounted.paper);
  expect(mounted.changed).not.toHaveBeenCalled();
  mounted = await mount([{ id: 0, text: "~~~\n未闭合", group: null }]);
  await mounted.press(mounted.paper);
  expect(mounted.changed).not.toHaveBeenCalled();
});
