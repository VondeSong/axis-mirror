// @vitest-environment jsdom
import {act, createRef, type ComponentProps} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {GalleryEditorDialog} from "./InsightGalleryEditor";
import {lenses} from "./InsightGalleryHome.catalog";
import {defaultFields, deleteLensCopy, lensFields, saveFeatured, saveLens} from "./InsightGalleryPreferences";
import {loadInsightGallerySkills} from "./InsightGallerySkills";

vi.mock("./InsightGallerySkills", () => ({loadInsightGallerySkills: vi.fn()}));
vi.mock("./InsightGalleryPreferences", async importOriginal => {
  const actual = await importOriginal<typeof import("./InsightGalleryPreferences")>();
  return {...actual, saveLens: vi.fn(actual.saveLens), deleteLensCopy: vi.fn(actual.deleteLensCopy)};
});

type Props = ComponentProps<typeof GalleryEditorDialog>;
const all = lenses.map(lens => ({...lens, baseId: lens.id, recommendedSkills: lens.recommendedSkills ?? []}));
const lens = all[1];
const defaults = all.filter(item => item.featured).map(item => item.id);
const saved = vi.fn(), deleted = vi.fn(), closed = vi.fn();
let root: Root, container: HTMLElement, trigger: HTMLButtonElement;
const returnFocus = createRef<HTMLElement>();

async function open(overrides: Partial<Props> = {}) {
  await act(async () => root.render(<GalleryEditorDialog mode="edit" lens={lens} all={all} initialFeatured
    onSaved={saved} onDelete={deleted} onClose={closed} returnFocus={returnFocus} {...overrides}/>));
}
const button = (label: string) => [...container.querySelectorAll("button")].find(item =>
  (item.getAttribute("aria-label") ?? item.textContent?.trim()) === label)!;
const name = () => container.querySelector<HTMLInputElement>("[data-dialog-focus]")!;
const prompt = () => container.querySelector<HTMLTextAreaElement>("textarea[required]")!;
const featured = () => container.querySelector<HTMLInputElement>(".gallery-editor-featured input")!;

function fill(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", {bubbles: true}));
  });
}
async function click(element: HTMLElement) { await act(async () => element.click()); }
function key(target: HTMLElement, key: string, init: KeyboardEventInit = {}) {
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true, ...init})); });
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(loadInsightGallerySkills).mockReset();
  trigger = document.createElement("button");
  container = document.createElement("div");
  document.body.append(trigger, container);
  returnFocus.current = trigger;
  trigger.focus();
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove(); trigger.remove();
});

it("opens a blank categorized draft and saves exactly 2000 Unicode code points with the requested featured setting", async () => {
  await open({mode: "new"});
  expect(document.activeElement).toBe(name());
  expect(name().value).toBe("");
  expect(prompt().value).toBe("");
  expect(container.querySelector<HTMLInputElement>(".gallery-review input")!.checked).toBe(true);
  expect(featured().checked).toBe(true);
  expect(button("保存").disabled).toBe(true);
  const question = "🙂".repeat(2000);
  fill(name(), " 新问题 ");
  fill(prompt(), question + "问");
  expect(button("保存").disabled).toBe(true);
  key(prompt(), "Enter", {ctrlKey: true});
  expect(saved).not.toHaveBeenCalled();
  fill(prompt(), question);
  key(prompt(), "Enter", {ctrlKey: true, isComposing: true});
  key(prompt(), "Enter", {metaKey: true, keyCode: 229});
  act(() => { prompt().dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true})); });
  key(prompt(), "Enter", {ctrlKey: true});
  expect(saved).not.toHaveBeenCalled();
  act(() => { prompt().dispatchEvent(new CompositionEvent("compositionend", {bubbles: true})); });
  key(prompt(), "Enter", {metaKey: true});
  expect(saveLens).toHaveBeenCalledWith(lens, {
    category: lens.category, name: "新问题", description: "", prompt: question, recommendedSkills: [],
  }, true, true);
  expect(saved).toHaveBeenCalledWith(expect.stringMatching(/^custom-/), expect.objectContaining({prompt: question}), true);
  expect(loadInsightGallerySkills).not.toHaveBeenCalled();
});

it("copies the full lens with a free suggested name and permits the user to keep a duplicate name", async () => {
  await open({mode: "copy", all: [...all, {...lens, name: lens.name + " 副本"}], initialFeatured: false});
  expect(name().value).toBe(lens.name + " 副本 2");
  expect(featured().checked).toBe(false);
  expect(prompt().value).toBe(lens.prompt);
  fill(name(), lens.name);
  await click(button("保存"));
  expect(saveLens).toHaveBeenCalledWith(lens, lensFields(lens), true, undefined);
  expect(saved).toHaveBeenCalledWith(expect.stringMatching(/^custom-/), lensFields(lens), false);
});

it("restores a single built-in card only on save and preserves concurrent featured changes", async () => {
  const modified = {...lens, name: "我的回顾", recommendedSkills: []};
  saveLens(lens, lensFields(modified), false);
  vi.mocked(saveLens).mockClear();
  await open({mode: "reset", lens: modified});
  expect(name().value).toBe(lens.name);
  expect(saveLens).not.toHaveBeenCalled();
  const reordered = defaults.filter(id => id !== lens.id).reverse();
  saveFeatured(defaults, reordered);
  await click(button("保存"));
  expect(saveLens).toHaveBeenCalledWith(modified, defaultFields(lens.baseId), false, undefined);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(() => saveFeatured(reordered, defaults)).not.toThrow();
});

it("saves an explicit featured removal when restoring fields inside the editor", async () => {
  const modified = {...lens, name: "我的回顾", category: "decision" as const};
  saveLens(lens, lensFields(modified), false);
  vi.mocked(saveLens).mockClear();
  await open({lens: modified});
  await click(featured());
  await click(button("恢复默认"));
  expect(name().value).toBe(lens.name);
  expect(featured().checked).toBe(false);
  expect(saveLens).not.toHaveBeenCalled();
  await click(button("保存"));
  expect(saveLens).toHaveBeenCalledWith(modified, defaultFields(lens.baseId), false, false);
  expect(saved).toHaveBeenCalledWith(lens.id, defaultFields(lens.baseId), false);
});

it("retains the draft and reports a conflict if another editor saved the same card", async () => {
  await open();
  fill(name(), "当前草稿");
  const concurrent = {...lens, name: "另一个窗口的修改"};
  saveLens(lens, lensFields(concurrent), false);
  await open({lens: concurrent});
  await click(button("保存"));
  expect(container.querySelector("[role=alert]")?.textContent).toContain("重新打开");
  expect(name().value).toBe("当前草稿");
  expect(saved).not.toHaveBeenCalled();
});

it("keeps edits on Escape until explicitly discarded and returns focus to the card trigger", async () => {
  await open();
  const changed = "换个问题";
  fill(prompt(), changed);
  act(() => prompt().focus());
  key(prompt(), "Escape");
  expect(document.activeElement).toBe(button("继续编辑"));
  expect(closed).not.toHaveBeenCalled();
  await click(button("继续编辑"));
  expect(document.activeElement).toBe(prompt());
  expect(prompt().value).toBe(changed);
  await click(button("关闭对话框"));
  await click(button("放弃修改"));
  expect(closed).toHaveBeenCalledOnce();
  expect(saveLens).not.toHaveBeenCalled();
  act(() => root.render(null));
  expect(document.activeElement).toBe(trigger);
});

it("can save text while preserving recommendations when the catalog fails", async () => {
  vi.mocked(loadInsightGallerySkills).mockRejectedValueOnce(Error("offline"));
  await open();
  await click(button("选择技能"));
  expect(container.querySelector("[role=alert]")?.textContent).toContain("没能读取");
  expect(container.querySelector(".gallery-editor-chips")?.textContent).not.toContain("暂不可用");
  fill(name(), "仍能保存");
  await click(button("保存"));
  expect(saved).toHaveBeenCalledWith(lens.id, expect.objectContaining({recommendedSkills: lens.recommendedSkills}), true);
});

it("retries the catalog, searches by purpose, selects multiple skills and removes an unavailable skill", async () => {
  vi.mocked(loadInsightGallerySkills).mockRejectedValueOnce(Error()).mockResolvedValueOnce([
    {name: "compare", title: "对照记录", description: "把两周的记录放在一起"},
    {name: "trace", title: "追踪变化", description: "比对时间"},
  ]);
  await open({mode: "copy", initialFeatured: false});
  await click(button("选择技能"));
  await click(button("重新读取"));
  expect(container.querySelector(".gallery-editor-chips")?.textContent).toContain("暂不可用");
  const search = container.querySelector<HTMLInputElement>("input[type=search]")!;
  fill(search, "两周");
  const options = () => [...container.querySelectorAll<HTMLInputElement>(".gallery-editor-options input")];
  expect(options()).toHaveLength(1);
  await click(options()[0]);
  fill(search, "");
  await click(options()[1]);
  await click(container.querySelector<HTMLButtonElement>(".gallery-editor-chips button")!);
  await click(button("保存"));
  expect(saved).toHaveBeenLastCalledWith(expect.stringMatching(/^custom-/), expect.objectContaining({
    recommendedSkills: [...lens.recommendedSkills.slice(1), "compare", "trace"],
  }), false);
});

it("only deletes a custom lens after explicit confirmation", async () => {
  await open();
  expect(button("删除视角")).toBeUndefined();
  const id = saveLens(lens, lensFields(lens), true, true);
  const custom = {...lens, id};
  await open({lens: custom});
  await click(button("删除视角"));
  await click(button("继续编辑"));
  expect(deleteLensCopy).not.toHaveBeenCalled();
  await click(button("删除视角"));
  await click(button("确认删除"));
  expect(deleteLensCopy).toHaveBeenCalledWith(custom);
  expect(deleted).toHaveBeenCalledWith(id);
});
