import { useMemo } from "react";
import { FileText, Type } from "lucide-react";
import { parseMarkdownPageLink } from "./AxisMarkdownModel";
import type { Row } from "./PreviewEditSync";

function sourceStatistics(rows: Row[]) {
  // Native spans retain the whitespace around protected blocks. There is no
  // stable on-disk byte count while a draft contains newly inserted paragraphs.
  const source = rows.map(row => row.text).join("\n");
  let characters = 0, nonWhitespace = 0;
  for (const char of source) {
    characters++;
    if (/\S/u.test(char)) nonWhitespace++;
  }
  // Count Han ideographs individually and contiguous letters/numbers as words.
  const words = source.match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu);
  return {
    characters, nonWhitespace, words: words?.length ?? 0,
    pages: rows.filter(row => row.group !== null && !row.editKind && parseMarkdownPageLink(row.text)).length,
  };
}

export default function MarkdownInfo({ rows, title }: { rows: Row[]; title?: string }) {
  const stats = useMemo(() => sourceStatistics(rows), [rows]);
  const values = [
    ["字数", stats.words], ["字符数", stats.characters], ["不包括空格", stats.nonWhitespace],
    ["区块", rows.length], ["页面链接", stats.pages],
  ] as const;
  return <div className="axis-md-info"><h2>页面信息</h2>
    <section><h3>属性</h3>
      {title && <div className="axis-md-info-property"><FileText aria-hidden="true" /><span>名称</span><strong>{title}</strong></div>}
      <div className="axis-md-info-property"><Type aria-hidden="true" /><span>格式</span><strong>Markdown</strong></div>
    </section>
    <section><h3>统计 · 当前 Markdown 原文</h3>
      <dl className="axis-md-tool-info">{values.map(([label, number]) => <div key={label}>
        <dt>{label}</dt><dd>{number.toLocaleString("zh-CN")}</dd>
      </div>)}</dl>
    </section>
  </div>;
}
