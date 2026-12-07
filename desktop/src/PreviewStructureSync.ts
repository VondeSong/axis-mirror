import type { Draft, Row } from "./PreviewEditSync";

type Text = Pick<Row, "text"> & {
  blockStyle: NonNullable<Row["blockStyle"]>;
  depth: number;
  checked: boolean;
};
export type Change =
  | { kind: "insert" | "update"; index: number; value: Text }
  | { kind: "delete"; index: number }
  | { kind: "move"; start: number; end: number; before: number }
  | { kind: "indent"; entries: { index: number; depth: number }[] };
export type StructuralStep = {
  change: Change;
  rowId: number;
  before: Draft;
  returned?: boolean;
  createdId?: string;
};

const value = (row: Row): Text => ({
  text: row.text,
  blockStyle: row.blockStyle ?? "body",
  depth: row.depth ?? 0,
  checked: row.blockStyle === "task" && !!row.checked,
});
// Craft recomputes the Markdown ordinals of trailing siblings when their leading item
// stops being numbered. Remove a tail created by this editor before changing its leader.
function deletedNumberedTail(draft: Draft, leader: Row, retained: Set<number>) {
  const created = new Set(Object.values(draft.createdBindings ?? {}));
  if (!created.size) return;
  const depth = leader.depth ?? 0;
  const original = draft.originalRows!;
  let tail: Row | undefined;
  for (let i = leader.id + 1; i < original.length; i++) {
    const next = original[i];
    const level = next.depth ?? 0;
    if (level > depth) return;
    if (level < depth || next.blockStyle !== "numbered") break;
    const block = draft.base![next.id];
    if (!block || retained.has(next.id) || !created.has(block.id)) return;
    tail = next;
  }
  return tail;
}
export function nextCraftStructure(draft: Draft): StructuralStep | undefined {
  if (draft.layoutVersion !== 3 || !draft.base || !draft.originalRows) return;
  const before = { ...draft, rows: draft.originalRows };
  const retained = new Set(draft.rows.map((row) => row.id));
  for (const [i, row] of draft.rows.entries()) {
    if (!draft.base[row.id]) {
      if (row.id < 1_000_000_000 || !row.blockStyle)
        throw Error("冲突：新增段落身份无效");
      const next = draft.rows.slice(i + 1).find((r) => draft.base![r.id]);
      return {
        before,
        rowId: row.id,
        change: {
          kind: "insert",
          index: next?.id ?? draft.base.length,
          value: value(row),
        },
      };
    }
  }
  if (draft.rows.length === draft.base.length) {
    const beforeIndex = draft.rows.findIndex((row, i) => row.id !== i);
    if (beforeIndex >= 0) {
      const start = draft.rows[beforeIndex].id;
      let count = 1;
      while (
        beforeIndex + count < draft.rows.length &&
        draft.rows[beforeIndex + count].id === start + count
      )
        count++;
      const end = start + count;
      if (
        draft.originalRows
          .slice(beforeIndex, end)
          .every((row) => row.blockStyle)
      )
        return {
          before,
          rowId: start,
          change: { kind: "move", start, end, before: beforeIndex },
        };
    }
    const entries = draft.rows
      .filter(
        (row) =>
          row.blockStyle &&
          (draft.originalRows![row.id]?.depth ?? 0) !== (row.depth ?? 0),
      )
      .map((row) => ({ index: row.id, depth: row.depth ?? 0 }));
    if (entries.length)
      return {
        before,
        rowId: entries[0].index,
        change: { kind: "indent", entries },
      };
  }
  for (const row of draft.rows) {
    const original = draft.originalRows[row.id];
    if (
      row.blockStyle &&
      original &&
      (original.blockStyle !== row.blockStyle ||
        !!original.checked !== !!row.checked ||
        (original.depth ?? 0) !== (row.depth ?? 0) ||
        (original.text !== row.text &&
          (row.blockStyle !== "body" ||
            row.depth ||
            !row.text ||
            !original.text ||
            /[\[\]{}<>#^*_`~|!\\$%&]/.test(row.text) ||
            draft.rows.length !== draft.base.length ||
            original.group === null)))
    ) {
      if (original.blockStyle === "numbered" && row.blockStyle !== "numbered") {
        const tail = deletedNumberedTail(draft, original, retained);
        if (tail) return {before, rowId:tail.id, change:{kind:"delete", index:tail.id}};
      }
      return {
        before,
        rowId: row.id,
        change: { kind: "update", index: row.id, value: value(row) },
      };
    }
  }
  const removed = draft.originalRows
    .slice()
    .reverse()
    .find((row) => !retained.has(row.id));
  if (removed)
    return {
      before,
      rowId: removed.id,
      change: { kind: "delete", index: removed.id },
    };
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a !== "object" ||
    !a ||
    typeof b !== "object" ||
    !b ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const right = b as Record<string, unknown>;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(
      ([k, v]) =>
        Object.prototype.hasOwnProperty.call(right, k) && sameJson(v, right[k]),
    )
  );
}

export function rebindCraftRows(
  local: Draft,
  fresh: Draft,
  created?: { localId: number; nativeId: string },
  priorIntent?: Draft,
  deletedNative?: string,
): Draft {
  const positions = new Map(fresh.base!.map((block, i) => [block.id, i]));
  const prior = new Map(
    priorIntent?.rows.map((row) => [priorIntent.base![row.id].id, row]),
  );
  if (
    priorIntent &&
    (prior.size !== positions.size ||
      [...prior.keys()].some((id) => !positions.has(id)))
  ) {
    throw Error("冲突：继续结构编辑时同页原生块的身份发生变化");
  }
  if (priorIntent) {
    const retainedIds = new Set(
      local.rows.map((row) => local.base?.[row.id]?.id),
    );
    for (const [id, previous] of prior) {
      const observed = fresh.rows[positions.get(id)!];
      if (
        !retainedIds.has(id) &&
        (observed.text !== previous.text ||
          observed.blockStyle !== previous.blockStyle ||
          observed.depth !== previous.depth ||
          observed.checked !== previous.checked)
      ) {
        throw Error("冲突：待删除段落已被其他编辑修改");
      }
    }
  }
  const createdBindings = created
    ? { ...local.createdBindings, [created.localId]: created.nativeId }
    : local.createdBindings;
  const usedIds = new Set(local.rows.map((row) => row.id));
  let nextId = 1_000_000_000;
  return {
    ...fresh,
    createdBindings,
    rows: local.rows.map((row) => {
      const native =
        row.id === created?.localId
          ? created.nativeId
          : local.base?.[row.id]?.id;
      if (!native && row.id >= 1_000_000_000) return row;
      const i = native === undefined ? undefined : positions.get(native);
      if (i === undefined) {
        if (deletedNative && native === deletedNative && row.blockStyle) {
          while (usedIds.has(nextId)) nextId++;
          return { ...row, id: nextId++ };
        }
        throw Error("冲突：继续编辑的段落已移出页面");
      }
      const source = fresh.rows[i];
      const previous = prior.get(native!);
      if (
        previous &&
        previous.text !== source.text &&
        row.text !== previous.text &&
        row.text !== source.text
      )
        throw Error("冲突：继续结构编辑期间同一段落已变化");
      return {
        ...source,
        text: previous && row.text === previous.text ? source.text : row.text,
        rich: previous && row.text === previous.text ? source.rich : row.rich,
        blockStyle:
          previous && row.blockStyle === previous.blockStyle
            ? source.blockStyle
            : row.blockStyle,
        depth:
          previous && row.depth === previous.depth ? source.depth : row.depth,
        checked:
          previous && row.checked === previous.checked
            ? source.checked
            : row.checked,
      };
    }),
    conflicts: local.conflicts,
    structureConflict: local.structureConflict,
    desiredOrder: local.desiredOrder,
  };
}

export function verifyStructure(step: StructuralStep, remote: Draft) {
  const previous = step.before.base!,
    current = remote.base!;
  const { change } = step;
  if (step.before.identity !== remote.identity)
    throw Error("冲突：来源身份已变化");
  const expected = [...previous];
  if (change.kind === "delete") expected.splice(change.index, 1);
  else if (change.kind === "move") {
    expected.splice(
      change.before,
      0,
      ...expected.splice(change.start, change.end - change.start),
    );
  } else if (change.kind === "indent") {
    for (const { index, depth } of change.entries) {
      const old = { ...previous[index] } as Record<string, unknown>,
        now = current[index] as Record<string, unknown>;
      if (!now || remote.rows[index]?.depth !== depth)
        throw Error("冲突：缩进未获来源确认");
      if ("indentationLevel" in now)
        old.indentationLevel = now.indentationLevel;
      else delete old.indentationLevel;
      if (!sameJson(old, now)) throw Error("冲突：缩进期间段落内容已变化");
      expected[index] = current[index];
    }
  } else {
    const observed = remote.rows[change.index],
      block = current[change.index];
    if (
      !observed ||
      !block ||
      !sameJson(value(observed), change.value) ||
      !observed.blockStyle
    )
      throw Error("冲突：Craft 段落样式或文字未获回读确认");
    if (change.kind === "insert") {
      if (
        !step.createdId ||
        block.id !== step.createdId ||
        previous.some((b) => b.id === step.createdId)
      )
        throw Error("冲突：Craft 新增块身份未经确认，已保留草稿");
      expected.splice(change.index, 0, block);
    } else {
      if (previous[change.index]?.id !== block.id)
        throw Error("冲突：Craft 段落身份已变化");
      expected[change.index] = block;
    }
  }
  if (!sameJson(expected, current))
    throw Error("冲突：Craft 其他原生块或顺序已变化");
}

// A pending structure edit requires the exact native baseline used for its positions.
export function checkCraftStructureBase(step: StructuralStep, remote: Draft) {
  if (
    step.before.identity !== remote.identity ||
    step.before.version !== remote.version ||
    !sameJson(step.before.base, remote.base)
  )
    throw Error("冲突：Craft 页面已变化，请核对后继续结构编辑");
}
