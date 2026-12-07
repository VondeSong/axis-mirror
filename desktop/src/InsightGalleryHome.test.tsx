// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InsightGalleryHome, resetGalleryFindingsGeometryForTest } from "./InsightGalleryHome";
import { defaultFields, deleteLensCopy, lensFields, saveFeatured, saveLens, useGalleryPreferences } from "./InsightGalleryPreferences";
import { userProfileStorage } from "./UserProfileStorage";

const onAsk = vi.fn(), onFinding = vi.fn(), onLens = vi.fn();
let root: Root, host: HTMLDivElement, prefs: ReturnType<typeof useGalleryPreferences>;
function Harness() {
  prefs = useGalleryPreferences();
  return <InsightGalleryHome findings={[{ id: "finding", title: "最近的发现条目" }]}
    onAsk={onAsk} onFinding={onFinding} onLens={onLens}/>;
}
async function render() { await act(async () => root.render(<Harness/>)); }
async function remount() {
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
}
const galleryNames = () => Array.from(host.querySelectorAll(".gallery-card-open strong"), el => el.textContent);
async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button, selector).toBeTruthy();
  await act(async () => button!.click());
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear(); vi.clearAllMocks(); resetGalleryFindingsGeometryForTest();
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host); await render();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("opens a configured lens with its own wording and optional skills while direct questions and findings remain independent", async () => {
  expect(prefs.all).toHaveLength(14);
  expect(galleryNames()).toHaveLength(6);
  const lens = prefs.all.find(lens => lens.id === "weekly-review")!;
  const fields = { ...lensFields(lens), name: "回看本周", prompt: "这周哪件事值得再想想？", recommendedSkills: ["shared"] };
  await act(async () => { saveLens(lens, fields, false); });
  await remount();
  await click("article:has([aria-label='管理「回看本周」']) .gallery-card-open");
  expect(onLens).not.toHaveBeenCalled();
  expect(onAsk).not.toHaveBeenCalled();
  const input = host.querySelector("textarea")!;
  expect(input.value).toBe(fields.prompt);
  expect(document.activeElement).toBe(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "随便聊聊");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  onLens.mockResolvedValueOnce(false);
  await click(".gallery-send");
  expect(input.value).toBe("随便聊聊");
  await click(".gallery-send");
  expect(onLens).toHaveBeenCalledTimes(2);
  expect(input.value).toBe("");
  expect(onAsk).not.toHaveBeenCalled();
  expect(onLens).toHaveBeenCalledWith(expect.objectContaining({...fields, id:lens.id}), host.querySelector("article:has([aria-label='管理「回看本周」']) .gallery-card-open"), "随便聊聊");
  await click(".gallery-capsule");
  expect(onFinding.mock.calls).toEqual([["finding", host.querySelector(".gallery-capsule")]]);
});

it("persists ordered and empty featured sets, independent copies, and a move between categories", async () => {
  const [first, second] = prefs.all;
  let copyId = "";
  await act(async () => { copyId = saveLens(first, { ...lensFields(first), name: "我的回顾", recommendedSkills: [] }, true, true); });
  await act(async () => { saveFeatured(prefs.featured, [copyId, second.id]); });
  await remount();
  expect(galleryNames()).toEqual(["我的回顾", second.name]);
  const copy = prefs.all.find(item => item.id === copyId)!;
  await click(".gallery-card-open");
  expect(host.querySelector("textarea")!.value).toBe(copy.prompt);
  expect(onLens).not.toHaveBeenCalled();
  await act(async () => { saveLens(copy, { ...lensFields(copy), category: "decision" }, false, false); });
  expect(galleryNames()).toEqual([second.name]);
  await click("[role='tab'][id$='-decision']");
  expect(galleryNames()).toContain("我的回顾");
  expect(prefs.all[0]).toMatchObject({ name: first.name, category: "review" });
  await act(async () => { saveFeatured(prefs.featured, []); });
  await remount();
  expect(galleryNames()).toEqual([]);
  expect(host.querySelector(".gallery-empty")?.textContent).toContain("去挑几个精选");
  expect(onAsk).not.toHaveBeenCalled(); expect(onLens).not.toHaveBeenCalled();
  await act(async () => { deleteLensCopy(prefs.all.find(item => item.id === copyId)!); });
  expect(prefs.all).toHaveLength(14);
});

it("restores factory wording independently of featured membership and rejects stale saves without discarding a newer edit", async () => {
  const original = prefs.all[1], fields = lensFields(original), initial = [...prefs.featured];
  await act(async () => { saveLens(original, { ...fields, prompt: "新问题", recommendedSkills: [] }, false, false); });
  expect(() => saveLens(original, fields, false)).toThrow("重新打开");
  expect(() => saveFeatured(initial, [])).toThrow("重新打开");
  await act(async () => { saveLens(prefs.all[1], defaultFields(original.baseId), false); });
  expect(lensFields(prefs.all[1])).toEqual(fields);
  expect(prefs.featured).not.toContain(original.id);
  expect(() => saveLens(prefs.all[1], { ...fields, prompt: "问".repeat(2001) }, false)).toThrow("2000");
  await act(async () => { saveFeatured(prefs.featured, initial); });
  expect(localStorage.length).toBe(0);
});

it("lets the user preview or unfeature a card from its keyboard menu without starting a conversation", async () => {
  const selector = "[aria-label='管理「最近有什么变化」']";
  await click(selector);
  const menu = host.querySelector<HTMLElement>("[role='menu']")!;
  expect(document.activeElement?.textContent).toBe("看看会怎么问");
  await act(async () => { menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  expect(document.activeElement?.textContent).toBe("编辑视角");
  await act(async () => { menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(document.activeElement).toBe(host.querySelector(selector));
  await click(selector); await click("[role='menuitem']");
  expect(host.querySelector(".gallery-lens-preview")?.textContent).toContain(prefs.all[0].prompt);
  await click(selector);
  const remove = Array.from(host.querySelectorAll<HTMLButtonElement>("[role='menuitem']")).find(el => el.textContent === "移出首页精选")!;
  await act(async () => remove.click());
  expect(galleryNames()).toHaveLength(5);
  expect(onLens).not.toHaveBeenCalled();
});

it("reads the built-in catalog and preserves unreadable settings until they can be recovered", async () => {
  const key = "hub.insights.gallery.preferences.v1";
  await act(async () => userProfileStorage.setItem(key, "{broken"));
  expect(galleryNames()).toHaveLength(6); expect(prefs.error).toContain("暂时无法读取");
  expect(() => saveFeatured(prefs.featured, [])).toThrow();
  expect(localStorage.getItem(key)).toBe("{broken");
});

it("restores the selected category and lens after remount, falling back to the question for a removed lens", async () => {
  for (const key of ["lens:sat-vs-sun","lens:removed"]) {
    const returned = vi.fn();
    await act(async () => root.render(<InsightGalleryHome findings={[]} onAsk={onAsk} onFinding={onFinding} onLens={onLens}
      returnTarget={{key,category:"decision"}} onReturned={returned}/>));
    await vi.waitFor(() => expect(returned).toHaveBeenCalled());
    expect((document.activeElement as HTMLElement).dataset.galleryKey).toBe(key === "lens:removed" ? "input" : key);
  }
});

it("avoids flashing empty or loading copy during brief rechecks while showing a skeleton only for slow cold loads", async () => {
  vi.useFakeTimers();
  try {
    await act(async () => root.render(<InsightGalleryHome findings={[]} checking loading onAsk={onAsk} onFinding={onFinding} onLens={onLens}/>));
    expect(host.textContent).not.toContain("正在读取最近的发现");
    expect(host.textContent).not.toContain("这里还没有新的发现");
    expect(host.querySelector(".gallery-findings-skeleton")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(host.querySelector(".gallery-findings-skeleton")).not.toBeNull();
    await act(async () => root.render(<InsightGalleryHome findings={[]} checking={false} loading={false} onAsk={onAsk} onFinding={onFinding} onLens={onLens}/>));
    expect(host.querySelector(".gallery-findings-skeleton")).toBeNull();
    expect(host.textContent).toContain("这里还没有新的发现");
  } finally {
    vi.useRealTimers();
  }
});

it("explicitly distinguishes unknown, revoked, and empty findings states while keeping geometry hold without leaking old text", async () => {
  const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("gallery-capsules")) {
      return { x: 0, y: 0, width: 640, height: 148, top: 0, left: 0, right: 640, bottom: 148, toJSON: () => ({}) } as DOMRect;
    }
    return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) } as DOMRect;
  });
  try {
    await act(async () => root.render(<InsightGalleryHome findings={[
      { id: "f1", title: "私密标题甲", summary: "私密摘要甲" },
      { id: "f2", title: "私密标题乙", summary: "私密摘要乙" },
    ]} findingsState="ready" onAsk={onAsk} onFinding={onFinding} onLens={onLens}/>));
    // Unmount and remount in unknown state: keeps non-private reserved height and row count without showing old private text or false empty.
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<InsightGalleryHome findings={[]} findingsState="unknown" loading onAsk={onAsk} onFinding={onFinding} onLens={onLens}/>));
    expect(host.querySelector(".gallery-findings")?.getAttribute("data-findings-state")).toBe("unknown");
    expect(host.querySelector(".gallery-findings-empty")).toBeNull();
    expect(host.querySelector(".gallery-findings-revoked")).toBeNull();
    const hold = host.querySelector<HTMLElement>(".gallery-findings-hold")!;
    expect(hold).not.toBeNull();
    expect(hold.style.minHeight).toBe("148px");
    expect(hold.querySelectorAll(".gallery-hold-row")).toHaveLength(2);
    expect(host.textContent).not.toContain("私密标题");
    expect(host.textContent).not.toContain("这里还没有新的发现");
    // Revoked state is distinct from true empty and exposes no stale text.
    await act(async () => root.render(<InsightGalleryHome findings={[]} findingsState="revoked" unavailableFindingsCount={2} onAsk={onAsk} onFinding={onFinding} onLens={onLens}/>));
    expect(host.querySelector(".gallery-findings")?.getAttribute("data-findings-state")).toBe("revoked");
    expect(host.querySelector(".gallery-findings-revoked")?.textContent).toContain("授权已撤回");
    expect(host.querySelector(".gallery-findings-empty")).toBeNull();
    expect(host.textContent).not.toContain("私密标题");
    // True empty state is distinct from revoked.
    await act(async () => root.render(<InsightGalleryHome findings={[]} findingsState="empty" onAsk={onAsk} onFinding={onFinding} onLens={onLens}/>));
    expect(host.querySelector(".gallery-findings")?.getAttribute("data-findings-state")).toBe("empty");
    expect(host.querySelector(".gallery-findings-empty")?.textContent).toContain("这里还没有新的发现");
    expect(host.querySelector(".gallery-findings-revoked")).toBeNull();
  } finally {
    rectSpy.mockRestore();
  }
});
