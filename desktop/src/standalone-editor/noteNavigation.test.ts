import { describe, expect, it } from "vitest";
import { richDocument } from "./document";
import { noteEntries, searchNote } from "./noteNavigation";

describe("Markdown note navigation", () => {
  it("omits metadata and fenced examples, keeps repeated headings distinct and uses LF textarea offsets", () => {
    const content = ["---", "# metadata", "---", "# **重复**", "", "```md", "# 示例", "```", "",
      "重复", "----", "", "- [X] 已处理", "", "[[./目标.md|子页]]"].join("\r\n");
    const entries = noteEntries({ mode: "source", content });
    expect(entries.map(({ kind, text }) => [kind, text])).toEqual([
      ["heading", "重复"], ["heading", "重复"], ["task", "已处理"], ["page", "子页"],
    ]);
    expect(entries[1].offset).toBe(content.replace(/\r/g, "").indexOf("\n重复\n") + 1);
    expect(entries[2].checked).toBe(true);
  });
  it("follows current row identities, categorizes managed attachments and searches edited text", () => {
    const rows = [{ id: 93, group: 0, text: "## 新章节" }, { id: 21, group: 0, text: "修改过的文字" },
      { id: 173, group: 0, text: "[资料](axis-attachments/" + "c".repeat(64) + ".pdf)" }];
    const { body } = richDocument(null, "", rows);
    expect(noteEntries(body).map(entry => [entry.kind, entry.rowId])).toEqual([["heading", 93], ["attachment", 173]]);
    expect(searchNote(body, "文字")).toEqual([{ kind: "match", text: "修改过的文字", rowId: 21, offset: 4 }]);
  });
});
