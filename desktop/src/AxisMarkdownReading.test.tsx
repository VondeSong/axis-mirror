// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import AxisMarkdownReading, { HubPreviewDocument } from "./AxisMarkdownReading";

const code = "  [[页面|别名]]\n\n\t> [!NOTE] 原样\n![[示例.png]] %%字面值%%\n";
const markdown = ["<!--内部标记", "结束-->", "", "## 章节", "", "阅读 **粗体** 和 *斜体*。", "",
  "| 字段 | 值 |", "| --- | ---: |", "| **甲** | ==乙== |", "", "~~~~md", code, "~~~~~", "",
  "> [!NOTE] 提醒", "> 提示正文", "", "最后 [[页面|实际别名]]。 ^end"].join("\n");
const hub = { provider: "obsidian" as const, documentId: "test", spaceId: "vault", title: "test" };
const pages = { choose: vi.fn(), resolve: vi.fn(), open: vi.fn().mockResolvedValue(undefined) };
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each([false, true])("renders selectable, searchable Markdown with the same block structure (Hub %s)", async embedded => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const clipboard = vi.fn().mockResolvedValue(undefined);
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onOpen = vi.fn();
  try {
    await act(async () => root.render(embedded
      ? <HubPreviewDocument selected={hub} markdown={markdown} hasSectionContext={false} onOpenLink={onOpen} matchTerms={["原样"]} />
      : <AxisMarkdownReading markdown={markdown} pages={pages} onOpenLink={onOpen} matchTerms={["原样"]} />));
    expect(host.querySelector("[contenteditable], .axis-md-tools")).toBeNull();
    const article = host.querySelector(".axis-markdown-reading")!;
    expect(article.querySelector("h2")?.getAttribute("data-axis-source-line")).toBe("4");
    expect(article.querySelector('h2[id="preview-heading-4"]')?.textContent).toBe("章节");
    expect(article.querySelector(".axis-md-table td strong")?.textContent).toBe("甲");
    expect(article.querySelector(".axis-md-table td mark")?.textContent).toBe("乙");
    expect(article.querySelectorAll("td")[1].style.textAlign).toBe("right");
    expect(article.querySelector(".axis-md-note-title")?.textContent).toBe("提醒");
    expect(article.querySelector(".axis-md-note p:last-child")?.textContent).toBe("提示正文");
    const frame = article.querySelector(".axis-md-code")!;
    expect(frame.querySelector(".axis-md-code-gutter")?.getAttribute("data-numbers")).toBe("1\n2\n3\n4\n5");
    expect(frame.querySelector("[data-search-hit=true]")?.textContent).toBe("原样");
    expect(frame.querySelector("pre code")?.textContent).toBe(code);
    const range = document.createRange();
    range.selectNodeContents(frame);
    expect(range.toString()).toBe(code);
    await act(async () => article.querySelector<HTMLButtonElement>('[aria-label="自动换行"]')!.click());
    expect(article.querySelector("pre code")?.textContent).toBe(code);
    await act(async () => article.querySelector<HTMLButtonElement>('[aria-label="复制代码"]')!.click());
    expect(clipboard).toHaveBeenCalledExactlyOnceWith(code);
    const link = article.querySelector<HTMLAnchorElement>('a[href^="#obsidian-wikilink="]')!;
    await act(async () => link.click());
    if (embedded) expect(onOpen).toHaveBeenCalledWith(link.getAttribute("href"));
    else expect(pages.open).toHaveBeenCalledWith("页面");
    expect(article.querySelector('[id="^end"]')).toBeTruthy();
    expect(article.textContent).not.toContain("内部标记");
    expect(article.querySelector("img")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it.each([false, true])("keeps completed captions searchable and nested tasks independently read-only (Hub %s)", async embedded => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const text = "- [x] 完成 **复核**\n  - [ ] 继续处理\n\n- [ ] 普通事项";
  try {
    await act(async () => root.render(embedded
      ? <HubPreviewDocument selected={hub} markdown={text} hasSectionContext={false} onOpenLink={vi.fn()} matchTerms={["完成"]} />
      : <AxisMarkdownReading markdown={text} matchTerms={["完成"]} />));
    const boxes = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(boxes.map(box => [box.disabled, box.checked])).toEqual([[true, true], [true, false], [true, false]]);
    const caption = host.querySelector("del.axis-md-task-finished")!;
    expect(caption.textContent).toBe("完成 复核");
    expect(caption.querySelector("[data-search-hit]")?.textContent).toBe("完成");
    expect(caption.querySelector("strong")?.textContent).toBe("复核");
    expect(boxes[1].closest("del")).toBeNull();
    boxes[1].click();
    expect(boxes[1].checked).toBe(false);
  } finally { await act(async () => root.unmount()); }
});

it("retains CRLF and intentional trailing blank code lines after YAML frontmatter", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const text = ["---", "title: Example", "---", "```", "one", "", "two", "", "```"].join("\r\n");
  try {
    await act(async () => root.render(<AxisMarkdownReading markdown={text} />));
    expect(host.querySelector(".preview-properties")).toBeTruthy();
    expect(host.querySelector("pre code")?.textContent).toBe("one\r\n\r\ntwo\r\n");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="自动换行"]')!.click());
    expect(host.querySelector("pre code")?.textContent).toBe("one\r\n\r\ntwo\r\n");
  } finally { await act(async () => root.unmount()); }
});

it("shows only managed local images in the standalone reader and releases their URLs", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  const objectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:sample");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const href = "axis-attachments/" + "a".repeat(64) + ".png";
  const backend = { importFile: vi.fn(), readImage: vi.fn().mockResolvedValue(new Blob()), openFile: vi.fn().mockResolvedValue(undefined) };
  const target = { path: "笔记.md" };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AxisMarkdownReading markdown={`![本地](${href})\n\n![外部](https://example.org/p.png)`}
      attachmentTarget={target} attachmentBackend={backend} />));
    expect(backend.readImage).toHaveBeenCalledExactlyOnceWith(target, href);
    expect(host.querySelectorAll("img")).toHaveLength(1);
    expect(host.querySelector("img")?.getAttribute("src")).toBe("blob:sample");
    await act(async () => host.querySelector<HTMLButtonElement>(".axis-markdown-attachment button")!.click());
    expect(backend.openFile).toHaveBeenCalledExactlyOnceWith(target, href);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    try { expect(revoke).toHaveBeenCalledWith("blob:sample"); }
    finally { objectUrl.mockRestore(); revoke.mockRestore(); }
  }
});

it.each(["\r\n", "\r", "\n"])("reads draft attachment rows in source order, pairs neighboring screenshots and keeps original filenames (%j)", async eol => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
  const base = "axis-attachments/" + "d".repeat(64);
  const target = { draftId: "unsaved" };
  const backend = { importFile: vi.fn(), readImage: vi.fn().mockResolvedValue(new Blob()),
    statFile: vi.fn().mockResolvedValue({ size: 1126 }), openFile: vi.fn().mockResolvedValue(undefined) };
  const text = ["开头", `![宽图](${base}.png)`, "", `![第二张](${base}.jpg)`, `![竖图](${base}.gif)`,
    `[LICENSE](${base}.bin)`, `[零件_*A*.dwg](${base}.bin)`, "结尾"].join(eol);
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(async () => root.render(<AxisMarkdownReading markdown={text} attachmentTarget={target} attachmentBackend={backend} />));
    const paper = host.querySelector(".axis-markdown-document")!;
    const rows = Array.from(paper.children) as HTMLElement[];
    expect(rows.map(row => row.dataset.axisSourceLine)).toEqual(["1", "2", "4", "5", "6", "7", "8"]);
    expect(rows.map(row => row.dataset.axisPair)).toEqual([undefined, undefined, "first", "last", undefined, undefined, undefined]);
    const wide = rows[2].querySelector("img")!, narrow = rows[3].querySelector("img")!;
    Object.defineProperties(wide, { naturalWidth: { value: 1500 }, naturalHeight: { value: 1000 } });
    Object.defineProperties(narrow, { naturalWidth: { value: 700 }, naturalHeight: { value: 1000 } });
    wide.dispatchEvent(new Event("load"));
    expect(parseFloat(rows[2].style.getPropertyValue("--axis-pair-share"))).toBeCloseTo(68.18, 2);
    expect(rows[3].style.getPropertyValue("--axis-pair-height")).toBe(rows[2].style.getPropertyValue("--axis-pair-height"));
    expect(rows[4].querySelector(".axis-attachment-file-icon")?.textContent).toBe("LICE");
    expect(rows[4].textContent).toContain("LICENSE File1.1 KB");
    expect(rows[5].querySelector("strong")?.textContent).toBe("零件_*A*.dwg");
    expect(rows[5].textContent).toContain("DWG File");
    expect(backend.statFile.mock.calls).toEqual([[target, base + ".bin"], [target, base + ".bin"]]);
    expect(backend.readImage).toHaveBeenCalledTimes(3);
    await act(async () => rows[4].querySelector("button")!.click());
    expect(backend.openFile).toHaveBeenCalledExactlyOnceWith(target, base + ".bin");
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it("lets the reader retry a failed image and open its file independently", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:retry"), revokeObjectURL: vi.fn() }));
  const href = "axis-attachments/" + "c".repeat(64) + ".png";
  const target = { path: "note.md" };
  const backend = { importFile: vi.fn(), readImage: vi.fn().mockRejectedValueOnce("读取失败").mockResolvedValue(new Blob()),
    openFile: vi.fn().mockResolvedValue(undefined) };
  const host = document.createElement("div"), root = createRoot(host);
  try {
    await act(async () => root.render(<AxisMarkdownReading markdown={`![截图](${href})`} attachmentTarget={target} attachmentBackend={backend} />));
    await act(async () => host.querySelector<HTMLButtonElement>(".axis-attachment-canvas")!.click());
    expect(backend.openFile).toHaveBeenCalledExactlyOnceWith(target, href);
    await act(async () => host.querySelector<HTMLButtonElement>(".axis-attachment-retry")!.click());
    expect(backend.readImage).toHaveBeenCalledTimes(2);
    expect(host.querySelector("img")?.src).toBe("blob:retry");
    expect(host.querySelector(".axis-attachment-retry")).toBeNull();
  } finally { await act(async () => root.unmount()); }
});
