// @vitest-environment jsdom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GalleryFeaturedDialog } from "./InsightGalleryFeatured";
import { lenses } from "./InsightGalleryHome.catalog";
import { saveFeatured, useGalleryPreferences } from "./InsightGalleryPreferences";
import { userProfileStorage } from "./UserProfileStorage";

const defaults = lenses.filter(lens => lens.featured);
const defaultIds = defaults.map(lens => lens.id);
const defaultNames = defaults.map(lens => lens.name);
let host: HTMLDivElement, root: Root;

function Harness() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { all, featured } = useGalleryPreferences();
  return <>
    <button ref={trigger} onClick={() => setOpen(true)}>调整精选</button>
    {open && <GalleryFeaturedDialog all={all} initial={featured} returnFocus={trigger} onClose={() => setOpen(false)}/>}
  </>;
}

function button(name: string) {
  const found = [...host.querySelectorAll("button")].find(node =>
    (node.getAttribute("aria-label") ?? node.textContent) === name);
  if (!found) throw Error(`找不到按钮「${name}」`);
  return found;
}

function click(name: string) {
  act(() => { const node = button(name); node.focus(); node.click(); });
}

function names() {
  return [...host.querySelectorAll(".gallery-featured-name")].map(node => node.firstChild?.textContent);
}

function escape() {
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Harness/>));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("appends a lens from its category, reorders by keyboard and reopens in the saved order", () => {
  click("调整精选");
  expect(button("上移「最近有什么变化」").disabled).toBe(true);
  const add = button("加入「上次的经验」");
  expect(add.closest(".gallery-featured-group")?.querySelector("h4")?.textContent).toBe("回顾");
  click("加入「上次的经验」");
  expect(names()).toEqual([...defaultNames, "上次的经验"]);
  expect(document.activeElement).toBe(button("移出「上次的经验」"));
  expect(button("下移「上次的经验」").disabled).toBe(true);

  click("上移「回看这几次」");
  expect(document.activeElement).toBe(button("下移「回看这几次」"));
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); });
  expect(names()).toEqual([...defaultNames, "上次的经验"]);
  expect(document.activeElement?.tagName).toBe("LI");
  expect(host.querySelector('[role="status"]')?.textContent).toContain("已移到第 2 位");
  expect(localStorage.length).toBe(0);
  click("保存");
  expect(document.activeElement).toBe(button("调整精选"));
  click("调整精选");
  expect(names()).toEqual([...defaultNames, "上次的经验"]);
});

it("opens a discard prompt for dirty Escape or close, preserves the draft on continue and restores trigger focus", () => {
  click("调整精选");
  click("移出「最近有什么变化」");
  const neighbor = button("移出「回看这几次」");
  expect(document.activeElement).toBe(neighbor);
  escape();
  expect(document.activeElement).toBe(button("继续编辑"));
  click("继续编辑");
  expect(document.activeElement).toBe(neighbor);
  expect(names()).toEqual(defaultNames.slice(1));
  click("关闭对话框");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("尚未保存");
  click("放弃修改");
  expect(document.activeElement).toBe(button("调整精选"));
  expect(localStorage.length).toBe(0);

  click("调整精选");
  click("移出「最近有什么变化」");
  click("恢复默认精选");
  escape();
  expect(host.querySelector("dialog")).toBeNull();
  expect(localStorage.length).toBe(0);
});

it("persists an empty selection and only restores the catalog defaults on explicit save", () => {
  click("调整精选");
  for (const name of defaultNames) click(`移出「${name}」`);
  expect(host.textContent).toContain("首页精选还没有放入视角");
  expect(localStorage.length).toBe(0);
  click("保存");
  click("调整精选");
  expect(names()).toEqual([]);
  click("恢复默认精选");
  expect(names()).toEqual(defaultNames);
  click("取消");
  click("放弃修改");
  click("调整精选");
  expect(names()).toEqual([]);
  click("恢复默认精选");
  click("保存");
  click("调整精选");
  expect(names()).toEqual(defaultNames);
});

it("keeps the draft after a failed save so the same changes can be retried", () => {
  click("调整精选");
  click("下移「最近有什么变化」");
  const next = names();
  vi.spyOn(userProfileStorage, "setItem").mockImplementationOnce(() => { throw Error("暂时无法写入个人设置"); });
  click("保存");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("暂时无法写入个人设置");
  expect(names()).toEqual(next);
  click("重试保存");
  expect(host.querySelector("dialog")).toBeNull();
  click("调整精选");
  expect(names()).toEqual(next);
});

it("detects another writer while the dialog is open and preserves that writer's selection", () => {
  click("调整精选");
  click("移出「最近有什么变化」");
  act(() => saveFeatured(defaultIds, []));
  click("保存");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("精选刚刚改过");
  expect(names()).toEqual(defaultNames.slice(1));
  click("取消");
  click("放弃修改");
  click("调整精选");
  expect(names()).toEqual([]);
});

it("shows the pointer insertion position, cancels a drag and commits a completed drop only to the draft", () => {
  click("调整精选");
  const [first, second] = host.querySelectorAll<HTMLLIElement>("ol li");
  const grip = first.querySelector<HTMLElement>(".gallery-featured-grip")!;
  const hitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  let hit: Element = second;
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => hit });
  grip.setPointerCapture = vi.fn();
  vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 10, 320, 40));
  function pointerEvent(type: string) {
    act(() => { grip.dispatchEvent(new PointerEvent(type, { pointerId: 3, button: 0, clientY: 46, bubbles: true })); });
  }
  try {
    pointerEvent("pointerdown");
    pointerEvent("pointermove");
    expect(host.querySelectorAll("ol li")[2].getAttribute("data-insert")).toBe("before");
    pointerEvent("pointercancel");
    expect(names()).toEqual(defaultNames);
    expect(host.querySelector("[data-insert]")).toBeNull();
    pointerEvent("pointerdown");
    hit = host.querySelector("ol")!;
    vi.spyOn(hit.children[2], "getBoundingClientRect").mockReturnValue(new DOMRect(0, 52, 320, 40));
    pointerEvent("pointerup");
    expect(names()).toEqual([defaultNames[1], defaultNames[0], ...defaultNames.slice(2)]);
    expect(document.activeElement).toBe(first);
    expect(localStorage.length).toBe(0);
  } finally {
    if (hitTest) Object.defineProperty(document, "elementFromPoint", hitTest);
    else Reflect.deleteProperty(document, "elementFromPoint");
  }
});
