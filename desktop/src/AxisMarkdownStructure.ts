import { textareaValue, sourceInput } from "./standalone-editor/document";

export type StructuredMarkdown =
  | { kind: "codeBlock"; language: string; code: string }
  | { kind: "table"; cells: string[][]; lines: string[] };

export function parseStructuredMarkdown(source: string): StructuredMarkdown | null {
  if (!source.startsWith("|") && !source.startsWith("```")) return null;
  const lines = textareaValue(source).split("\n");
  if (source.startsWith("```")) {
    const opening = /^```([\w.+#-]*)$/.exec(lines[0]);
    if (!opening || lines.length < 2 || lines[lines.length - 1] !== "```") return null;
    const body = lines.slice(1, -1);
    if (body.some(line => /^ {0,3}`{3,}[ \t]*$/.test(line))) return null;
    return { kind: "codeBlock", language: opening[1], code: body.join("\n") };
  }
  if (lines.length < 2 || lines.some(line => !line.startsWith("|") || !line.endsWith("|"))) return null;
  const cells = lines.map(line => line.slice(1, -1).split("|"));
  const [heading, separator] = cells;
  if (cells.some(line => line.length !== heading.length) || separator.some(cell => !/^:?-{3,}:?$/.test(cell.trim()))) return null;
  const body = [heading, ...cells.slice(2)];
  if (body.some(row => row.some(cell => /[<>\u0000-\u001f]|\\$|%%/.test(cell)))) return null;
  // Remove at most one formatting space on each edge so intentionally typed
  // spaces are still visible to the cell editor on the following keystroke.
  return { kind: "table", lines, cells: body.map(row => row.map(cell => cell.replace(/^ | $/g, ""))) };
}

export function blankTable(rows: number, columns: number) {
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1 || rows > 5 || columns > 8) return null;
  const line = "|" + "  |".repeat(columns);
  return [line, "|" + " --- |".repeat(columns), ...Array<string>(rows - 1).fill(line)].join("\n");
}

export function changeTableCell(source: string, table: Extract<StructuredMarkdown, { kind: "table" }>, row: number, col: number, value: string) {
  if (/[|<>\u0000-\u001f]|%%/.test(value)) return null;
  const lines = table.lines.slice(), index = row === 0 ? row : row + 1;
  const cells = lines[index].split("|");
  cells[col + 1] = " " + value + " ";
  lines[index] = cells.join("|");
  return sourceInput(source, lines.join("\n"), source);
}

export type TableEdit = "addRow" | "addColumn" | "removeRow" | "removeColumn";

/** Keep each untouched cell and line ending when changing the GFM grid. */
export function editTableGrid(source: string, table: Extract<StructuredMarkdown, { kind: "table" }>,
  row: number, column: number, edit: TableEdit) {
  const { cells } = table;
  if (row < 0 || row >= cells.length || column < 0 || column >= cells[0].length) return null;
  const parts = source.split(/(\r\n|\r|\n)/);
  if (edit === "addColumn" || edit === "removeColumn") {
    if (edit === "removeColumn" && cells[0].length === 1) return null;
    for (let i = 0; i < parts.length; i += 2) {
      const line = parts[i].split("|");
      if (edit === "addColumn") line.splice(column + 2, 0, i === 2 ? " --- " : "  ");
      else line.splice(column + 1, 1);
      parts[i] = line.join("|");
    }
  } else {
    // Markdown's alignment row stays between the heading and the body.
    const index = 2 * (row + 1);
    if (edit === "addRow") {
      parts.splice(index + 1, 0, parts[index + 1] ?? parts[index - 1], "|" + "  |".repeat(cells[0].length));
    } else {
      if (cells.length === 1) return null;
      if (row === 0) parts[0] = parts[4];
      const remove = row === 0 ? 4 : index;
      if (remove + 1 < parts.length) parts.splice(remove, 2);
      else parts.splice(remove - 1, 2);
    }
  }
  return parts.join("");
}
