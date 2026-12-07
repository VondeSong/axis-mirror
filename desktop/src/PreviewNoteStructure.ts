import type { Draft, Row } from "./PreviewEditSync";

export function structuredNote(draft: Draft) {
  return draft.layoutVersion === 3 || draft.layoutVersion === 4;
}

export function noteStructureChanged(draft: Draft) {
  return (
    !!draft.originalRows &&
    (draft.rows.length !== draft.originalRows.length ||
      draft.rows.some(
        (row, i) =>
          row.id !== draft.originalRows![i]?.id ||
          !!row.softBreakBefore !== !!draft.originalRows![i]?.softBreakBefore,
      ))
  );
}

// A blank Markdown row exists only in the editor until it acquires content.
// Deleting all text, editing another row, moving or deleting any nonempty row still writes.
export function onlyTransientNoteRows(draft: Draft) {
  if (!structuredNote(draft) || !draft.originalRows) return false;
  const rows = draft.rows.filter((row) => row.text !== "");
  const original = draft.originalRows.filter((row) => row.text !== "");
  return (
    draft.rows.some(
      (row) =>
        !row.text &&
        !draft.originalRows!.some((old) => old.id === row.id && !old.text),
    ) &&
    rows.length === original.length &&
    rows.every(
      (row, i) =>
        row.id === original[i].id &&
        row.text === original[i].text &&
        row.group === original[i].group &&
        !!row.softBreakBefore === !!original[i].softBreakBefore,
    )
  );
}

// Native Markdown can absorb empty rows into separators and combine adjacent read-only ranges.
export function canonicalNoteMatch(a: Draft, b: Draft) {
  if (
    !structuredNote(a) ||
    a.layoutVersion !== b.layoutVersion ||
    a.identity !== b.identity
  )
    return false;
  const signature = (rows: Row[]) =>
    rows.flatMap((r) =>
      r.text
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => JSON.stringify([r.group !== null, line])),
    );
  const left = signature(a.rows),
    right = signature(b.rows);
  return (
    left.length === right.length && left.every((line, i) => line === right[i])
  );
}

// Preserve inserted rows and continue typing after native byte offsets change. An empty
// editable row has no durable Markdown identity and keeps a temporary ID until it has text.
export function rebindNoteStructure(
  intent: Draft,
  local: Draft,
  fresh: Draft,
): Draft {
  if (intent.layoutVersion !== local.layoutVersion || !canonicalNoteMatch(intent, fresh))
    throw Error("冲突：继续编辑时 Markdown 结构已变化");
  const mapping = new Map<number, Row>(),
    groups = new Map<number, number>();
  const visible = fresh.rows.filter((row) => row.text !== "");
  let index = 0;
  for (const row of intent.rows) {
    if (!row.text) continue;
    const observed = visible[index++];
    if (
      !observed ||
      row.text !== observed.text ||
      (row.group === null) !== (observed.group === null)
    )
      throw Error("冲突：Markdown 只读范围已重新分组，请核对草稿");
    mapping.set(row.id, observed);
    if (row.group !== null && observed.group !== null)
      groups.set(row.group, observed.group);
  }
  const prior = new Map(intent.rows.map((row) => [row.id, row]));
  const used = new Set(local.rows.map((row) => row.id));
  let serial = 1_000_000_000;
  const rows = local.rows.map((row) => {
    const observed = mapping.get(row.id);
    if (observed)
      return {
        ...observed,
        text: row.text,
        softBreakBefore:
          row.softBreakBefore === prior.get(row.id)?.softBreakBefore
            ? observed.softBreakBefore
            : row.softBreakBefore,
      };
    const empty =
      fresh.rows.length === 1 &&
      fresh.rows[0].text === "" &&
      intent.rows[0]?.id === row.id;
    if (empty)
      return {
        ...fresh.rows[0],
        text: row.text,
        softBreakBefore: row.softBreakBefore,
      };
    if (row.group === null) throw Error("冲突：只读段落已变化");
    const group =
      groups.get(row.group) ??
      (fresh.rows.some((r) => r.group === row.group) ? row.group : undefined);
    if (group === undefined) throw Error("冲突：新增段落的来源位置不明确");
    if (row.id >= 1_000_000_000) return { ...row, group };
    while (used.has(serial)) serial++;
    return { ...row, group, id: serial++ };
  });
  return { ...fresh, rows };
}
