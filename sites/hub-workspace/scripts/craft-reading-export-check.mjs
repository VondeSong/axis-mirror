import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const source = fs.readFileSync(
  new URL("../app/craft-reading-export-model.ts", import.meta.url),
  "utf8",
);
const js = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const mod = await import(
  "data:text/javascript;base64," + Buffer.from(js).toString("base64")
);

const {
  EXPORT_PHASES,
  SAMPLE_CRAFT_SPACES,
  defaultModeForSpace,
  validateExportTarget,
  buildProgressSteps,
  buildExportOutcome,
  verifySampleSnapshot,
} = mod;

assert.deepEqual(
  EXPORT_PHASES.map((p) => p.id),
  ["capture", "preparing", "attachments", "documents"],
  "export phase order must match Rust craft_export emit order",
);

assert.equal(SAMPLE_CRAFT_SPACES.length, 3, "should provide 3 distinct sample spaces");

const completeSpace = SAMPLE_CRAFT_SPACES.find((s) => s.id === "notes-complete");
const partialSpace = SAMPLE_CRAFT_SPACES.find((s) => s.id === "archive-partial");
const firstRunSpace = SAMPLE_CRAFT_SPACES.find((s) => s.id === "studio-first-run");

assert.ok(completeSpace && partialSpace && firstRunSpace);
assert.equal(defaultModeForSpace(completeSpace), "normal");
assert.equal(defaultModeForSpace(partialSpace), "partial-copy");
assert.equal(defaultModeForSpace(firstRunSpace), "normal");
assert.equal(firstRunSpace.vaultExists, false, "first-run/moved space must not claim normal vault exists");

// Guard-rail checks: Hub data dir, raw backup dir, unmanaged folder must all be blocked
for (const blockedPreset of ["guard-hub-data", "guard-raw-backup", "guard-unmanaged"]) {
  const res = validateExportTarget(partialSpace, "partial-copy", blockedPreset, "");
  assert.equal(res.allowed, false, `${blockedPreset} must be blocked`);
  assert.equal(res.tone, "blocked");
  const blockedOutcome = buildExportOutcome(partialSpace, "partial-copy", res);
  assert.equal(blockedOutcome.kind, "blocked");
  assert.equal(blockedOutcome.normalVaultUntouched, true);
  assert.equal(blockedOutcome.autoBackupUntouched, true);
}

// Custom path containing Hub data dir or raw backup keywords is also blocked
assert.equal(
  validateExportTarget(completeSpace, "normal", "custom-independent", "示例 / Hub 数据目录 / vault").allowed,
  false,
);
assert.equal(
  validateExportTarget(completeSpace, "normal", "custom-independent", "示例 / Craft 原始备份").allowed,
  false,
);
assert.equal(
  validateExportTarget(completeSpace, "normal", "custom-independent", "示例 / 独立盘 / 笔记").allowed,
  true,
);

// Normal export on partial space must refuse to publish a recovery point or update normal vault
const safeNormalTarget = validateExportTarget(partialSpace, "normal", "independent-vault", "");
assert.equal(safeNormalTarget.allowed, true);
const normalOnPartial = buildExportOutcome(partialSpace, "normal", safeNormalTarget);
assert.equal(normalOnPartial.kind, "blocked");
assert.equal(normalOnPartial.backupComplete, false);
assert.equal(normalOnPartial.normalVaultUntouched, true);

// Partial reading copy must succeed into an isolated folder and keep backupComplete=false
const safePartialTarget = validateExportTarget(partialSpace, "partial-copy", "independent-vault", "");
assert.equal(safePartialTarget.allowed, true);
assert.match(safePartialTarget.resolvedPath, /阅读副本（有缺项）/);
const partialSteps = buildProgressSteps(partialSpace, "partial-copy");
assert.deepEqual(
  partialSteps.map((s) => s.phase),
  ["capture", "preparing", "attachments", "documents"],
);
assert.deepEqual(
  buildProgressSteps(completeSpace, "normal").map((s) => s.phase),
  ["capture", "preparing", "attachments", "documents"],
);
assert.deepEqual(
  buildProgressSteps(firstRunSpace, "offline-restore").map((s) => s.phase),
  ["capture", "preparing", "attachments", "documents"],
);
const partialOutcome = buildExportOutcome(partialSpace, "partial-copy", safePartialTarget);
assert.equal(partialOutcome.kind, "partial");
assert.equal(partialOutcome.backupComplete, false);
assert.equal(partialOutcome.normalVaultUntouched, true);
assert.equal(partialOutcome.autoBackupUntouched, true);
assert.ok(partialOutcome.failedAttachments > 0);
assert.ok(partialOutcome.issues.length > 0);

// Complete space normal export succeeds and preserves local edits
const completeTarget = validateExportTarget(completeSpace, "normal", "independent-vault", "");
const completeOutcome = buildExportOutcome(completeSpace, "normal", completeTarget);
assert.equal(completeOutcome.kind, "complete");
assert.equal(completeOutcome.backupComplete, true);
assert.equal(completeOutcome.failedAttachments, 0);
assert.equal(completeOutcome.conflicts, 1);

// Verification distinguishes valid vs corrupted raw snapshot
const validCheck = verifySampleSnapshot(firstRunSpace, "snap-demo-20261118");
assert.equal(validCheck.valid, true);
const corruptCheck = verifySampleSnapshot(firstRunSpace, "snap-demo-20261105-corrupt");
assert.equal(corruptCheck.valid, false);
const corruptRestore = buildExportOutcome(
  firstRunSpace,
  "offline-restore",
  validateExportTarget(firstRunSpace, "offline-restore", "independent-vault", ""),
  "snap-demo-20261105-corrupt",
);
assert.equal(corruptRestore.kind, "blocked");

// Ensure zero real user paths or real Craft space IDs leak into the prototype data
assert.doesNotMatch(source, /D:\\03_Resources|C:\\Users|e3205b22|Car|Main|Private/i);

console.log(
  "通过：Craft 导出 Obsidian 原型状态机（三类示例空间、防误写拦截、完整/缺项区分、4 阶段进度、离线核验与无真实路径泄漏）",
);
