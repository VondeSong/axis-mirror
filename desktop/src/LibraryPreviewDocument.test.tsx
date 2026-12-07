// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryPreviewComparison, LibraryPreviewDocument } from "./LibraryPreviewDocument";

function createPaperRoot() {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  roots.push({ container, root });
  return { container, root };
}

const roots: { container: HTMLElement; root: ReturnType<typeof createRoot> }[] = [];
afterEach(async () => {
  for (const { container, root } of roots.splice(0)) {
    await act(async () => root.unmount());
    container.remove();
  }
});

describe("library preview navigation", () => {
  it("uses the headings in the current paper when two papers contain the same anchor", async () => {
    const paper = <LibraryPreviewDocument title="文档" onOpenSubpage={vi.fn()}>
      <div className="preview-document">
        <h1 id="preview-heading-1">文档</h1>
        <h2 id="preview-heading-3">正文标题</h2>
      </div>
    </LibraryPreviewDocument>;
    const { container, root } = createPaperRoot();
    await act(async () => root.render(<>{paper}{paper}</>));
    const headings = container.querySelectorAll<HTMLHeadingElement>("h2");
    headings[0].scrollIntoView = vi.fn();
    headings[1].scrollIntoView = vi.fn();
    const secondContents = container.querySelectorAll("nav[aria-label='本页目录']")[1];
    const buttons = secondContents.querySelectorAll("button");

    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toBe("正文标题");
    await act(async () => buttons[0].click());

    expect(headings[0].scrollIntoView).not.toHaveBeenCalled();
    expect(headings[1].scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(document.activeElement).toBe(headings[1]);
  });

  it("deduplicates real subpage links and clears their controls when the document changes", async () => {
    const open = vi.fn();
    const compare = vi.fn();
    const { container, root } = createPaperRoot();
    await act(async () => root.render(<LibraryPreviewComparison.Provider value={compare}>
      <LibraryPreviewDocument title="文档" onOpenSubpage={open}>
        <div className="preview-document">
          <a className="preview-subpage-card" href="#craft-subpage=child">子页面</a>
          <a className="preview-subpage-card" href="#craft-subpage=child">相同页面的另一处链接</a>
          <a href="https://example.com">外部链接</a>
        </div>
      </LibraryPreviewDocument>
    </LibraryPreviewComparison.Provider>));
    const children = container.querySelector("section[aria-label='下级子页面']")!;

    expect(children.querySelectorAll("li")).toHaveLength(1);
    await act(async () => children.querySelector<HTMLButtonElement>("button[title='子页面']")!.click());
    await act(async () => children.querySelector<HTMLButtonElement>("button[aria-label='并排对照 子页面']")!.click());
    expect(open).toHaveBeenCalledWith("#craft-subpage=child", "子页面");
    expect(compare).toHaveBeenCalledWith("#craft-subpage=child", "子页面");

    await act(async () => root.render(<LibraryPreviewDocument title="另一篇文档" onOpenSubpage={open}>
      <div className="preview-document"><p>正文</p></div>
    </LibraryPreviewDocument>));
    expect(container.querySelector("section[aria-label='下级子页面']")).toBeNull();
    expect(container.querySelector("nav[aria-label='本页目录']")).toBeNull();
  });
});
