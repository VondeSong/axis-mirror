import { RotateCcw } from "lucide-react";
import type { RuntimeCapabilities } from "./RuntimePlatform";
import { LibraryContentPolicyEditor } from "./LibraryContentPolicyEditor";
import { SettingsBadge, SettingsRow } from "./SettingsInset";

type IndexStatus = {
  pendingLexicalJobs?: number;
  rateLimitEvents?: number;
  rateLimitedUntil?: number;
  syncPhase?: string;
  failedOcrPages?: number;
};

type IndexMaintenanceSettingsSectionProps = {
  runtimeCapabilities: RuntimeCapabilities;
  indexStatus: IndexStatus | null;
  cleaning: boolean;
  retryingOcr: boolean;
  syncPhaseLabel: (phase?: string) => string;
  reloadAppSettings: () => void | Promise<unknown>;
  cleanupLocalData: () => void | Promise<void>;
  retryFailedOcr: () => void | Promise<void>;
  inset?: "cleanup" | "diagnostics" | "policy";
  blocked?: boolean;
};

export function IndexMaintenanceSettingsSection({
  runtimeCapabilities,
  indexStatus,
  cleaning,
  retryingOcr,
  syncPhaseLabel,
  reloadAppSettings,
  cleanupLocalData,
  retryFailedOcr,
  inset,
  blocked = false,
}: IndexMaintenanceSettingsSectionProps) {
  const cleanupNote = "保留两个可回退索引；仅清理已满 7 天且无引用的附件缓存。";
  const cleanup = () => {
    if (window.confirm("清理孤立缓存与旧索引？\n\n将移除后台判定无引用且已满 7 天的附件缓存、过期索引与临时文件。正文和仍被引用的附件保留。此操作不能撤销。")) void cleanupLocalData();
  };
  const diagnostic = `${syncPhaseLabel(indexStatus?.syncPhase)} · 待提交 ${indexStatus?.pendingLexicalJobs ?? 0}`;
  const limited = `${indexStatus?.rateLimitEvents ? `Craft 限流 ${indexStatus.rateLimitEvents} 次` : ""}${indexStatus?.rateLimitedUntil ? ` · 冷却至 ${new Date(indexStatus.rateLimitedUntil * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : ""}`;
  const ocr = indexStatus?.failedOcrPages ?? 0;
  if (inset === "cleanup") return <SettingsRow title="孤立缓存与旧搜索索引" detail={cleanupNote}>
    <button type="button" className="settings-inset-pill" disabled={cleaning || blocked} onClick={cleanup}>{cleaning ? "清理中…" : "清理孤立缓存…"}</button>
  </SettingsRow>;
  if (inset === "policy") return <LibraryContentPolicyEditor onSaved={reloadAppSettings} />;
  if (inset === "diagnostics") return <SettingsRow title={<span>本地索引引擎</span>}
    badge={indexStatus && <SettingsBadge tone={ocr || indexStatus.rateLimitedUntil ? "warn" : indexStatus.syncPhase && indexStatus.syncPhase !== "idle" ? "info" : "ok"}>{diagnostic}</SettingsBadge>}
    detail={!indexStatus ? "暂未读取索引状态" : [
      runtimeCapabilities.nativeOcr ? ocr ? `${ocr} 个页面已停止自动重试` : "当前没有失败的 OCR 页面" : undefined,
      limited || undefined,
    ].filter(Boolean).join(" · ")}>
    {runtimeCapabilities.nativeOcr && <button type="button" className="settings-inset-pill" disabled={retryingOcr || !ocr} onClick={() => void retryFailedOcr()}>
      {retryingOcr ? "重试中…" : ocr ? `重新排队 OCR（${ocr}）` : "无失败项"}
    </button>}
  </SettingsRow>;
  return (
    <>
      <div className="settings-category index"><LibraryContentPolicyEditor onSaved={reloadAppSettings} /></div>
      <div className="background-setting-row settings-category index">
        <span><strong>后台诊断</strong><small>{syncPhaseLabel(indexStatus?.syncPhase)} · 待提交索引 {indexStatus?.pendingLexicalJobs ?? 0}{indexStatus?.rateLimitEvents ? ` · Craft 限流 ${indexStatus.rateLimitEvents} 次` : ""}{indexStatus?.rateLimitedUntil ? ` · 冷却至 ${new Date(indexStatus.rateLimitedUntil * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : ""}</small></span>
      </div>
      <div className="background-setting-row settings-category index">
        <span><strong>孤立缓存与旧索引</strong><small>{cleanupNote}</small></span>
        <button className="maintenance-button" disabled={cleaning} onClick={cleanup}>{cleaning ? "清理中…" : "清理孤立缓存…"}</button>
      </div>
      {runtimeCapabilities.nativeOcr && <div className="background-setting-row settings-category index">
        <span><strong>失败 OCR</strong><small>{indexStatus?.failedOcrPages ? `${indexStatus.failedOcrPages} 个页面已停止自动重试` : "当前没有失败的 OCR 页面"}</small></span>
        <button className="maintenance-button retry-button" disabled={retryingOcr || !indexStatus?.failedOcrPages} onClick={() => void retryFailedOcr()}><RotateCcw size={14} />{retryingOcr ? "重试中…" : "重新排队"}</button>
      </div>}
    </>
  );
}
