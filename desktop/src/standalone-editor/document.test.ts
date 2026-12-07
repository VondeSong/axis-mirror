import { describe, expect, it } from "vitest";
import { isDirty, richDocument, sourceInput, splitPageTitle, textareaValue, withPageTitle } from "./document";

describe("source editing", () => {
  const original = "---\r\ntitle: 中文\n---\r\n甲\r乙\n";
  it("keeps mixed line endings around a raw edit and its undo", () => {
    const next = textareaValue(original).replace("中文", "文稿");
    const edited = sourceInput(original, next, original);
    expect(edited).toBe(original.replace("中文", "文稿"));
    expect(sourceInput(edited, textareaValue(original), original)).toBe(original);
  });
  it("applies deletions of a selected blank line to the intended original line ending", () => {
    expect(sourceInput("a\r\n\nb", "a\nb", "", 1)).toBe("a\nb");
    expect(sourceInput("a\r\n\nb", "a\nb", "", 2)).toBe("a\r\nb");
  });
  it("preserves unmodified delimiters when pasting multiline text", () => {
    expect(sourceInput("one\r\ntwo\nend", "one\ntwo\nnew\nend", "")).toBe("one\r\ntwo\nnew\nend");
    expect(sourceInput("", "甲\n乙", "")).toBe("甲\r\n乙");
  });
  it("recognizes structurally identical rows after undo", () => {
    const row = { id: 0, group: 0, text: "甲" };
    const file = { name: "文档.md", path: "文档.md", version: "v1", content: "甲" };
    const clean = richDocument(file, file.content, [row]);
    if (clean.body.mode !== "rich") throw Error("expected rich editor");
    expect(isDirty({ ...clean, body: { ...clean.body, rows: [{ ...row }] } })).toBe(false);
    expect(isDirty({ ...clean, body: { ...clean.body, rows: [{ ...row, text: "乙" }] } })).toBe(true);
  });
});

it("stores the child title as a leading H1 and preserves untouched body bytes", () => {
  const markdown = "\uFEFF  # 原标题\r\n\r\n正文\n\n## 子节";
  const { body, title } = splitPageTitle(markdown);
  expect(title).toBe("原标题");
  expect(withPageTitle(markdown, title, body)).toBe(markdown);
  expect(withPageTitle(markdown, "", body)).toBe("\uFEFF正文\n\n## 子节");
  expect(withPageTitle(markdown, "新标题", body)).toBe("\uFEFF  # 新标题\r\n\r\n正文\n\n## 子节");
  expect(withPageTitle("# 标题", "标题", "正文")).toBe("# 标题\n\n正文");
  expect(splitPageTitle("普通正文\n# 文内标题").title).toBe("");
});
