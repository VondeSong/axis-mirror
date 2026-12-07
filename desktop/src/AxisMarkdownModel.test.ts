import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { markdownNode, markdownRows, markdownSchema, parseMarkdownPageLink, protectRows } from "./AxisMarkdownModel";
import type { Row } from "./PreviewEditSync";

function state(rows: Row[]) {
  return EditorState.create({ doc: markdownSchema.nodes.doc.create(null, rows.map(markdownNode)), plugins: [protectRows] });
}

describe("Obsidian sidebar Markdown", () => {
  it("retains source row identity and keeps page links distinct from inline links", () => {
    const rows = ["[[资料/应急手册]]", "[[资料/应急手册|第一页]]", "参见 [[资料/应急手册|原别名]]。",
      "---", "> [!NOTE]", "> 提示 ==关键词==", "不可动的 [[资料]]"].map((text, id) => ({
        id, text, group: id === 6 ? null : 0,
      }));
    const doc = state(rows).doc;
    expect(doc.child(0).type.name).toBe("pageLink");
    expect(doc.child(0).attrs).toMatchObject({ target: "资料/应急手册", alias: null });
    expect(doc.child(1).attrs).toMatchObject({ target: "资料/应急手册", alias: "第一页" });
    expect(doc.child(2).type.name).toBe("row");
    expect(doc.child(2).child(1).marks[0].attrs.kind).toBe("link");
    expect(doc.child(3).type.name).toBe("divider");
    expect(doc.child(4).type.name).toBe("callout");
    expect(doc.child(5).attrs.kind).toBe("quote");
    expect(doc.child(6).type.name).toBe("protected");
    markdownRows(doc).forEach((row, index) => expect(row).toBe(rows[index]));
  });

  it("preserves adjacent source delimiters when editing only one highlight", () => {
    const source = { id: 7, group: 0, text: "左 ==一====二== 与 __三__" };
    const s = state([source]);
    const marks = s.doc.firstChild!.child(1).marks;
    expect(marks[0].type).toBe(markdownSchema.marks.highlight);
    expect(markdownRows(s.doc)[0]).toBe(source);
    const changed = s.apply(s.tr.insertText("甲", 4, 4));
    expect(markdownRows(changed.doc)[0].text).toBe("左 ==一甲====二== 与 __三__");
    const applied = s.apply(s.tr.addMark(1, 2, markdownSchema.marks.highlight.create()));
    expect(markdownRows(applied.doc)[0].text).toBe("==左== ==一====二== 与 __三__");
    const identifier = markdownNode({ id: 1, group: 0, text: "==snake_case_name==" });
    expect(identifier.firstChild!.marks[0].type).toBe(markdownSchema.marks.highlight);
  });

  it("requires a whole page row and retains protected formats", () => {
    for (const source of ["![[图]]", "内联 [[target]]", "[[target]] ", "[[a|b|c]]", "[[a#heading]]",
      "[[a]]\n", " [[a]]", "[[a]] [[b]]", "[[a| ]]", "[[   ]]", "[[!a]]", "[[a|_嵌套_]]"]) {
      expect(parseMarkdownPageLink(source)).toBeNull();
    }
    for (const text of ["> [!NOTE]", "---", "[[a]]", "==亮=="]) {
      expect(markdownNode({ id: 1, group: null, text }).type.name).toBe("protected");
    }
    for (const text of ["==未闭合", "==嵌 **粗体**==", "\\==转义==", "==a== 与 ==", "==_嵌套_=="]) {
      expect(markdownNode({ id: 2, group: 0, text }).type.name).toBe("protected");
    }
  });
});
