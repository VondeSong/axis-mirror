import { describe, expect, it } from "vitest";
import {
  CRAFT_EXPORT_PHASES,
  craftExportPhaseIndex,
  craftExportPhaseLabel,
  craftExportProgressPercent,
  formatCraftEpoch,
  formatCraftExportOutcomeMessage,
} from "./CraftExportPresentation";

describe("CraftExportPresentation", () => {
  it("maps real Tauri export phases to ordered step indices and labels", () => {
    expect(CRAFT_EXPORT_PHASES.map((phase) => phase.id)).toEqual([
      "capture",
      "preparing",
      "attachments",
      "documents",
    ]);
    expect(craftExportPhaseIndex("capture")).toBe(0);
    expect(craftExportPhaseIndex("preparing")).toBe(1);
    expect(craftExportPhaseIndex("attachments")).toBe(2);
    expect(craftExportPhaseIndex("documents")).toBe(3);
    expect(craftExportPhaseIndex("completed")).toBe(4);
    expect(craftExportPhaseLabel("capture")).toContain("原始备份");
    expect(craftExportPhaseLabel("attachments")).toContain("附件");
    expect(craftExportPhaseLabel("documents")).toContain("Markdown");
  });

  it("computes monotonic bounded progress percentages matching Rust emit order", () => {
    expect(craftExportProgressPercent(null)).toBe(0);
    const pCapture = craftExportProgressPercent({
      libraryId: "space",
      phase: "capture",
      completed: 1,
      total: 2,
      current: "capture",
    });
    const pPreparing = craftExportProgressPercent({
      libraryId: "space",
      phase: "preparing",
      completed: 0,
      total: 0,
      current: "prepare",
    });
    const pAttachments = craftExportProgressPercent({
      libraryId: "space",
      phase: "attachments",
      completed: 5,
      total: 10,
      current: "a.png",
    });
    const pDocuments = craftExportProgressPercent({
      libraryId: "space",
      phase: "documents",
      completed: 10,
      total: 20,
      current: "doc.md",
    });
    const pCompleted = craftExportProgressPercent({
      libraryId: "space",
      phase: "completed",
      completed: 1,
      total: 1,
      current: "",
    });
    expect(pCapture).toBeLessThan(pPreparing);
    expect(pPreparing).toBeLessThan(pAttachments);
    expect(pAttachments).toBeLessThan(pDocuments);
    expect(pDocuments).toBe(88);
    expect(pDocuments).toBeLessThan(pCompleted);
    expect(pCompleted).toBe(100);
  });

  it("formats empty epoch timestamps with honest fallbacks", () => {
    expect(formatCraftEpoch(null)).toBe("尚未完成");
    expect(formatCraftEpoch(undefined, "旧版本未记录")).toBe("旧版本未记录");
  });

  it("formats complete export summary with conflicts, replica, and external refs", () => {
    const text = formatCraftExportOutcomeMessage({
      destination: "D:/vault",
      vaultName: "Notes - Craft",
      exportedDocuments: 12,
      skippedDocuments: 5,
      exportedAttachments: 8,
      skippedAttachments: 3,
      conflicts: 2,
      failedAttachments: 0,
      backupRoot: "D:/backup",
      snapshotId: "snap-1",
      backupComplete: true,
      issues: [],
      replicaPath: "E:/replica",
      externalReferences: 1,
    });
    expect(text).toContain("snap-1");
    expect(text).toContain("保留 2 个本地修改");
    expect(text).toContain("第二份备份已核验");
    expect(text).toContain("1 项外部服务引用");
  });
});
