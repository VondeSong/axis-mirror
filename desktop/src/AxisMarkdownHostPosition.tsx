import type { Draft, Row } from "./PreviewEditSync";

// Indexed previews may normalize CRLF. Verify every nonblank source line in
// order, since an offset or a paragraph's text alone cannot identify a repeat.
export function readingRow(markdown: string, line: number, source: Draft): Row | undefined {
  const lines = markdown.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0] === "---") {
    const end = lines.findIndex((value, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(value));
    if (end > 0) lines.splice(0, end + 1);
  }
  let index = 0;
  let match: Row | undefined;
  const original = source.originalRows ?? source.rows;
  for (const row of original) {
    for (const text of row.text.split(/\r?\n/)) {
      if (!text.trim()) continue;
      while (index < lines.length && !lines[index].trim()) index++;
      if (lines[index] !== text) return;
      if (index + 1 === line) match = row;
      index++;
    }
  }
  if (lines.slice(index).some(text => text.trim()) || !match || match.group === null) return;
  return source.rows.find(row => row.id === match.id && row.text === match.text && row.group !== null);
}
