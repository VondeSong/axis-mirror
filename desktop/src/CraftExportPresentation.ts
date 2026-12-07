import type { CraftVaultExportProgress, CraftVaultExportSummary } from "./useStorageMaintenance";

export type CraftExportPhaseId = "capture" | "preparing" | "documents" | "attachments";

export const CRAFT_EXPORT_PHASES: { id: CraftExportPhaseId; label: string }[] = [
  { id: "capture", label: "采集并核验原始备份" },
  { id: "preparing", label: "防误写与目录检查" },
  { id: "attachments", label: "整理并校验附件" },
  { id: "documents", label: "生成 Markdown 与双链" },
];

export function craftExportPhaseIndex(phase?: CraftVaultExportProgress["phase"]): number {
  switch (phase) {
    case "capture":
      return 0;
    case "preparing":
      return 1;
    case "attachments":
      return 2;
    case "documents":
      return 3;
    case "completed":
      return 4;
    default:
      return 0;
  }
}

export function craftExportPhaseLabel(phase?: CraftVaultExportProgress["phase"]): string {
  switch (phase) {
    case "capture":
      return "正在采集并核验原始备份";
    case "preparing":
      return "正在准备目标目录并校验防误写";
    case "documents":
      return "正在生成 Markdown 与双链";
    case "attachments":
      return "正在整理离线附件";
    case "completed":
      return "已完成生成与核验";
    default:
      return "正在准备 Vault";
  }
}

export function craftExportProgressPercent(progress: CraftVaultExportProgress | null): number {
  if (!progress) return 0;
  if (progress.phase === "completed") return 100;
  const stepBase = craftExportPhaseIndex(progress.phase) * 25;
  const within = progress.total > 0 ? Math.min(1, progress.completed / progress.total) * 25 : 10;
  return Math.min(99, Math.max(6, Math.round(stepBase + within)));
}

export function formatCraftEpoch(epochSeconds?: number | null, fallback = "尚未完成"): string {
  if (!epochSeconds) return fallback;
  return new Date(epochSeconds * 1000).toLocaleString();
}

export function formatCraftExportOutcomeMessage(summary: CraftVaultExportSummary): string {
  const conflictText = summary.conflicts ? `；保留 ${summary.conflicts} 个本地修改并生成 Craft 更新副本` : "";
  const failedText = summary.failedAttachments ? `；${summary.failedAttachments} 个附件下载失败` : "";
  let message = `原始备份已核验（${summary.snapshotId}）。“${summary.vaultName}”：${summary.exportedDocuments} 篇页面、${summary.exportedAttachments} 个附件；${summary.skippedDocuments + summary.skippedAttachments} 个项目未变化${conflictText}${failedText}。`;
  if (summary.replicaPath) message += " 第二份备份已核验。";
  if (summary.externalReferences) message += ` ${summary.externalReferences} 项外部服务引用仅保留地址，不含对应服务资料。`;
  return message;
}
