// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AxisMarkdownEditor from "./AxisMarkdownEditor";
import { markdownNode, markdownRows, markdownSchema } from "./AxisMarkdownModel";
import type { Row } from "./PreviewEditSync";

const href = "https://platform.openai.com/home";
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

const row = (text: string, id = 0): Row => ({ group: 0, id, text });
async function mount(text = "") {
  const onChange = vi.fn<(rows: Row[]) => void>();
  await act(async () => root.render(<AxisMarkdownEditor documentKey="bookmarks" rows={[row(text)]}
    onChange={onChange} initialRowId={0} initialOffset={text.length} />));
  return { editor: host.querySelector<HTMLElement>(".ProseMirror")!, onChange };
}
function paste(editor: HTMLElement, text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: (format: string) => format === "text/plain" ? text : "", files: [], items: [] } });
  return act(async () => { editor.dispatchEvent(event); });
}
const card = () => host.querySelector('[data-kind="webLink"]');
const key = (editor: HTMLElement, name: string, code: number, ctrl = false) => act(async () => {
  editor.dispatchEvent(new KeyboardEvent("keydown", { key: name, keyCode: code, ctrlKey: ctrl, bubbles: true, cancelable: true }));
});

it("round trips URL spelling, labels and ordinary inline links", () => {
  const sources = [href, `[手册](${href})`, `<${href}>`, "请看 " + href, "`" + href + "`", "[[页面]]"];
  const rows = sources.map((s, id) => row(s, id));
  const doc = markdownSchema.nodes.doc.create(null, rows.map(markdownNode));
  expect(Array.from({ length: rows.length }, (_, i) => doc.child(i).type.name))
    .toEqual(["webLink", "webLink", "webLink", "row", "row", "pageLink"]);
  expect(markdownRows(doc)).toEqual(rows);
});
it("pastes a bookmark once, can continue below it and undo the paste", async () => {
  const { editor, onChange } = await mount();
  await paste(editor, href);
  expect(card()).toBeTruthy();
  expect(onChange.mock.lastCall?.[0].map(r => r.text)).toEqual([href]);
  await key(editor, "z", 90, true);
  expect(card()).toBeNull();
  await key(editor, "y", 89, true);
  expect(card()).toBeTruthy();
  await key(editor, "Enter", 13);
  expect(onChange.mock.lastCall?.[0].map(r => r.text)).toEqual([href, ""]);
});
it("keeps links pasted into a sentence inline", async () => {
  const { editor, onChange } = await mount("请看 ");
  await paste(editor, href);
  expect(card()).toBeNull();
  expect(onChange.mock.lastCall?.[0][0].text).toBe("请看 " + href);
});
it.each(["Enter", "blur"])("finishes a manually typed URL on %s", async finish => {
  const { editor } = await mount();
  await act(async () => {
    const p = editor.querySelector("p")!;
    const text = document.createTextNode(href);
    p.insertBefore(text, p.querySelector("br"));
    document.getSelection()?.collapse(text, text.length);
    await new Promise(done => setTimeout(done, 30));
  });
  expect(card()).toBeNull();
  if (finish === "Enter") await key(editor, "Enter", 13);
  else await act(async () => editor.blur());
  expect(card()).toBeTruthy();
});
