import type { Draft, Row } from "./PreviewEditSync";

export const movementGroup = (row: Row) => row.moveGroup ?? row.group;
export const canEditCraftRow = (row: Row) => row.group !== null || !!row.editKind;
export function craftSourceText(block: { markdown?: string; title?: string; textStyle?: string } | undefined, kind: Row["editKind"]) {
  if (!kind && block?.textStyle && /^h[123]$/.test(block.textStyle)) {
    const prefix = "#".repeat(Number(block.textStyle[1])) + " ";
    if (block.markdown?.startsWith(prefix)) return block.markdown.slice(prefix.length);
  }
  return kind === "pageTitle" ? block?.title ?? block?.markdown : block?.markdown;
}

type NativeBlock = NonNullable<Draft["base"]>[number];
export function isCraftRootTitle(row: Row, draft: Draft) {
  const block = draft.base?.[row.id];
  return row.editKind === "pageTitle" && !!block &&
    (block.__axisPageTitle === true || block.id.toLowerCase() === draft.identity.toLowerCase());
}
export function craftBlockWithText(block: NativeBlock, row: Row): NativeBlock {
  const result = {...block};
  if (typeof result.markdown === "string") result.markdown = row.text;
  if (row.editKind === "pageTitle" && typeof result.title === "string") result.title = row.text;
  return result;
}

function change(base: string, text: string) {
  const a = Array.from(base),
    b = Array.from(text);
  let start = 0,
    suffix = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (
    suffix < a.length - start &&
    suffix < b.length - start &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++;
  return {
    start,
    end: a.length - suffix,
    value: b.slice(start, b.length - suffix),
  };
}
export function mergeText(base: string, local: string, remote: string) {
  if (local === base || local === remote) return remote;
  if (remote === base) return local;
  const edits = [change(base, local), change(base, remote)].sort(
    (a, b) => a.start - b.start,
  );
  const [first, second] = edits;
  if (first.start === second.start || first.end > second.start) return null;
  const result = Array.from(base);
  for (const e of edits.reverse())
    result.splice(e.start, e.end - e.start, ...e.value);
  return result.join("");
}
export type Conflict = {
  base: string;
  local: string;
  remote: string;
  localKind?: Row["editKind"];
  remoteRich?: Row["rich"];
  allowLocal?: boolean;
  protectedStructure?: boolean;
};

// Craft returns JSON objects whose property order can differ between reads.
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  const right = b as Record<string, unknown>;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k, v]) => Object.prototype.hasOwnProperty.call(right, k) && sameJson(v, right[k]));
}

export function protectedCraftFieldsMatch(before: Draft, wanted: Row, after: Draft, observed: Row, checkChildren = false) {
  if (!wanted.editKind) return true;
  const original = before.base?.[wanted.id];
  const current = after.base?.[observed.id];
  if (!original || !current || wanted.editKind !== observed.editKind) return false;
  const expected = craftBlockWithText(original, observed);
  if (!sameJson(expected, current)) return false;
  if (wanted.editKind === "rich" && richStructure(wanted) !== richStructure(observed)) return false;
  if (checkChildren && isCraftRootTitle(wanted, before)) {
    return sameJson(before.base!.filter(b => b.id !== original.id), after.base!.filter(b => b.id !== original.id));
  }
  return true;
}

// Older confirmed jobs kept a post-write snapshot but did not verify the original root's children.
export function legacyRootChildrenMatch(intent: Draft, fresh: Draft, writtenIds: ReadonlySet<string>) {
  if (!intent.base || !fresh.base) return false;
  const expected = intent.rows.map(row => {
    const block = intent.base![row.id];
    return writtenIds.has(block.id) ? craftBlockWithText(block, row) : block;
  });
  return sameJson(expected.filter(b => !b.__axisPageTitle && b.id.toLowerCase() !== intent.identity.toLowerCase()),
    fresh.base.filter(b => !b.__axisPageTitle && b.id.toLowerCase() !== fresh.identity.toLowerCase()));
}

// While the IME owns the DOM, a receipt may replace the baseline and renumber rows.
// Rebase only composition edits; the receipt owns all other row positions and drafts.
export function mergeCraftComposition(start: Draft, typed: Draft, receipt: Draft): Draft {
  if (!start.base || !receipt.base || start.identity !== receipt.identity) return typed;
  const structuralComposition = typed.rows.some(row => row.blockStyle &&
    start.rows.find(previous=>previous.id===row.id)?.text!==row.text);
  if (structuralComposition || typed.rows.some(r=>!start.base![r.id]) || receipt.rows.some(r=>!receipt.base![r.id])) {
    const rows = receipt.rows.slice();
    const conflicts = {...receipt.conflicts};
    let structureConflict = receipt.structureConflict;
    for (const row of typed.rows) {
      const old = start.rows.find(r=>r.id===row.id);
      if (!old || old.text===row.text) continue;
      const id = start.base[row.id]?.id ?? receipt.createdBindings?.[row.id];
      const index = rows.findIndex(r=>id ? receipt.base?.[r.id]?.id===id : r.id===row.id);
      const current = rows[index];
      if (!current || (current.text!==old.text && current.text!==row.text)) {
        structureConflict = [structureConflict,"输入期间来源段落已变化。本机保留的文字："+row.text].filter(Boolean).join("\n");
      } else {
        rows[index] = {...current,text:row.text,rich:row.rich};
        if (id && conflicts[id]) conflicts[id] = {...conflicts[id],local:row.text};
      }
    }
    return {...receipt,rows,conflicts,structureConflict};
  }
  const base: NativeBlock[] = [];
  const rows: Row[] = [];
  const conflicts = {...receipt.conflicts};
  for (const row of typed.rows) {
    const previous = start.rows.find(r => r.id === row.id);
    if (!previous || previous.text === row.text) continue;
    const block = start.base[row.id];
    base.push(craftBlockWithText(block, previous));
    rows.push({...row, id: rows.length});
    if (conflicts[block.id]) conflicts[block.id] = {...conflicts[block.id], local: row.text};
  }
  if (!rows.length) return receipt;
  const visibleBase = receipt.base.slice();
  for (const row of receipt.rows) visibleBase[row.id] = craftBlockWithText(visibleBase[row.id], row);
  const merged = mergeCraft({...start, base, rows, conflicts}, {...receipt, base: visibleBase}).draft;
  return {...receipt, rows: merged.rows, conflicts: {...merged.conflicts, ...conflicts},
    structureConflict: merged.structureConflict ?? receipt.structureConflict};
}

// Compare protected markup (including link destinations) without comparing editable characters.
function richStructure(row: Row) {
  if (!row.rich?.runs.length) return;
  let offset = 0;
  const parts = [];
  for (const run of row.rich.runs) {
    if (run.start < offset || run.end < run.start || run.end > row.text.length) return;
    parts.push([row.text.slice(offset, run.start), run.marks, run.color]);
    offset = run.end;
  }
  return JSON.stringify([row.rich.level, parts, row.text.slice(offset)]);
}
export function craftConflict(base: string, wanted: Row, remote: Row): Conflict {
  const conflict = { base, local: wanted.text, remote: remote.text };
  if (!wanted.editKind && !remote.editKind) return conflict;
  const shape = wanted.editKind === "rich" ? richStructure(wanted) : undefined;
  return {
    ...conflict,
    localKind: wanted.editKind,
    remoteRich: remote.rich,
    allowLocal: !!wanted.editKind && wanted.editKind === remote.editKind &&
      (wanted.editKind === "pageTitle" || (!!shape && shape === richStructure(remote))),
  };
}
export function mergeCraft(local: Draft, remote: Draft) {
  if (!local.base || !remote.base || remote.identity !== local.identity)
    throw Error("冲突：来源身份已变化");
  const byNative = new Map(
    local.rows.map((row) => [local.base![row.id].id, row]),
  );
  const conflicts: Record<string, Conflict> = {};
  const proposal: Row[] = remote.rows.map((row) => {
    const id = remote.base![row.id].id,
      wanted = byNative.get(id);
    if (!wanted) return row;
    const prior = local.conflicts?.[id];
    const base = prior?.base ?? craftSourceText(local.base![wanted.id], wanted.editKind);
    if (prior && (prior.protectedStructure || row.text !== wanted.text)) {
      conflicts[id] = craftConflict(prior.base, { ...wanted, editKind: prior.localKind ?? wanted.editKind }, row);
      if (prior.allowLocal === false) conflicts[id].allowLocal = false;
      if (prior.protectedStructure) conflicts[id].protectedStructure = true;
      return row;
    }
    if (!canEditCraftRow(wanted) || base === undefined || wanted.text === base) return row;
    if (wanted.editKind && !protectedCraftFieldsMatch(local, wanted, remote, row)) {
      conflicts[id] = {...craftConflict(base, wanted, row), allowLocal: false, protectedStructure: true};
      return row;
    }
    if (wanted.text === row.text) return row;
    if (wanted.editKind || row.editKind) {
      if (row.editKind === wanted.editKind && row.text === base)
        return { ...row, text: wanted.text, rich: wanted.rich };
      conflicts[id] = craftConflict(base, wanted, row);
      return row;
    }
    const merged = mergeText(base, wanted.text, row.text);
    if (merged !== null && row.group !== null) return { ...row, text: merged };
    conflicts[id] = craftConflict(base, wanted, row);
    return row;
  });
  const remoteIds = new Map(remote.base.map((r, i) => [r.id, i]));
  let desiredOrder = local.desiredOrder;
  const issues = new Set(
    local.structureConflict ? [local.structureConflict] : [],
  );
  for (const [id, w] of byNative) {
    if (
      !remoteIds.has(id) &&
      (local.conflicts?.[id]?.protectedStructure ||
        (canEditCraftRow(w) && craftSourceText(local.base[w.id], w.editKind) !== w.text))
    )
      issues.add("段落已移出此页。本机保留的文字：" + w.text);
  }
  if (local.rows.some((r, i) => r.id !== i)) {
    const desired = local.rows.map((r) => local.base![r.id].id).join(",");
    const actual = remote.base.map((r) => r.id).join(",");
    if (desired !== actual) {
      const reordered = local.rows.map(
        (r) => proposal[remoteIds.get(local.base![r.id].id)!],
      );
      if (
        local.base.map((r) => r.id).join(",") !== actual ||
        reordered.some(
          (r, i) =>
            !r ||
            movementGroup(r) !== movementGroup(remote.rows[i]) ||
            (movementGroup(r) === null && r.id !== remote.rows[i].id),
        )
      ) {
        desiredOrder = local.rows.map((r) => local.base![r.id].id);
        issues.add("同父顺序或锚点已变化，请核对来源顺序。");
      } else {
        proposal.splice(0, proposal.length, ...reordered);
      }
    }
  }
  const draft: Draft = {
    ...remote,
    rows: proposal.map(r => {
      const id = remote.base![r.id].id;
      return conflicts[id] ? { ...r, text: conflicts[id].local, rich: byNative.get(id)?.rich } : r;
    }),
    desiredOrder,
    conflicts,
    structureConflict: [...issues].join("\n") || undefined,
  };
  return {
    draft,
    proposal: { ...remote, rows: proposal },
    conflicted: issues.size > 0 || Object.keys(conflicts).length > 0,
  };
}
