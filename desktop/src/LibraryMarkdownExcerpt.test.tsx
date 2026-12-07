// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LibraryMarkdownExcerpt } from "./LibraryMarkdownExcerpt";
import type { SearchResult } from "./SearchTypes";

function render(markdown: string, provider: SearchResult["provider"] = "craft") {
  const card = document.createElement("button");
  card.innerHTML = renderToStaticMarkup(<LibraryMarkdownExcerpt markdown={markdown} provider={provider} />);
  return card;
}

describe("LibraryMarkdownExcerpt", () => {
  it("preserves emphasis, code and ordered lists in Craft exports without nested controls", () => {
    const card = render('<page id="p">\n<content>\n  **粗体** *强调* [来源](https://example.com) `<content>`\n\n  3. 一\n  4. 二\n</content>\n</page>');
    expect(card.querySelector("strong")?.textContent).toBe("粗体");
    expect(card.querySelector("em")?.textContent).toBe("强调");
    expect(card.querySelector("code")?.textContent).toBe("<content>");
    expect(card.querySelector(".library-excerpt-link")?.textContent).toBe("来源");
    expect([...card.querySelectorAll('[role="listitem"]')].map(item => item.textContent?.trim())).toEqual(["3. 一", "4. 二"]);
    expect(card.querySelector("a, button, page, content, ol, li, p")).toBeNull();
  });

  it("renders Obsidian aliases and attachments as text without executing HTML or exposing link targets", () => {
    const card = render("---\ntags: [test]\n---\n[[路径/笔记|标签]] ![图注](https://example.com/image.png) `[[代码|原样]]`\n\n<script>alert(1)</script>\n\n![截断图片](https://example.com/par", "obsidian");
    expect(card.textContent).toContain("标签 图注");
    expect(card.querySelector("code")?.textContent).toBe("[[代码|原样]]");
    expect(card.textContent).toContain("截断图片");
    expect(card.textContent).not.toMatch(/example\.com|路径\/笔记|tags:|alert\(1\)/);
    expect(card.querySelector("img, a, script, button, iframe")).toBeNull();
  });

  it("reads Craft's spaced label delimiters, GFM tables and literal asterisks", () => {
    const card = render("**标签： **接地\n\n**名称：**线束\n\n| 信号 | 数量 |\n| --- | ---: |\n| 地线 | 2 |\n\n`**代码： **` 与 3 * 4");
    expect([...card.querySelectorAll("strong")].map(el => el.textContent?.trim())).toEqual(["标签：", "名称：", "信号", "数量"]);
    expect([...card.querySelectorAll(".library-excerpt-row")]).toHaveLength(2);
    expect(card.textContent).not.toContain("---");
    expect(card.querySelector("code")?.textContent).toBe("**代码： **");
    expect(card.textContent).toContain("3 * 4");
  });

  it("keeps an unfinished fenced code excerpt literal and drops raw active HTML", () => {
    const card = render("<script>alert(1)</script>\n\n```xml\n<content>**标签： **</content>\n<page");
    expect(card.querySelector("code")?.textContent).toContain("<content>**标签： **</content>\n<page");
    expect(card.textContent).not.toContain("alert(1)");
  });

  it("finishes the paragraph when emphasis or a link crosses the preview target", () => {
    const prefix = "文".repeat(1388) + " ";
    const label = "跨预览边界的完整文字".repeat(4);
    const emphasized = render(prefix + "**" + label + "**\r\n\r\n后续独立段落", "obsidian");
    expect(emphasized.querySelector("strong")?.textContent).toBe(label);
    expect(emphasized.textContent).not.toContain("后续独立段落");
    const linked = render(prefix + "[" + label + "](https://example.com/document)", "obsidian");
    expect(linked.querySelector(".library-excerpt-link")?.textContent).toBe(label);
    expect(linked.textContent).not.toContain("https://");
  });

  it("limits parsing even when one Markdown paragraph spans an entire document", () => {
    const body = "普通文字".repeat(75000);
    const card = render(body + "不可见尾部", "obsidian");
    expect(card.textContent!.length).toBeLessThanOrEqual(6001);
    expect(card.textContent).not.toContain("不可见尾部");
  });
});
