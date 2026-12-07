import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  FileImage,
  FileWarning,
  RefreshCw,
  RotateCcw,
  SkipForward,
} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import { useEffect, useMemo, useState } from "react";
import type { FailedIndexItem, IndexStatus } from "./IndexStatusTypes";
import type { LibrarySummary } from "./SearchTypes";
import { librarySyncState, sortLibraryHealth, summarizeSyncHealth } from "./SyncHealthPresentation";
import { DownloadFailuresPanel } from "./DownloadFailuresPanel";
import { SkippedJobsPanel } from "./SkippedJobsPanel";
import { downloadFailureMessage } from "./DownloadFailureTypes";
import { requestOpenReadingOperations, useReadingCopyIssues } from "./ReadingCopyIssues";
import type { SettingsCategory } from "./SettingsDialog";
import type { FlashcardSyncHistoryItem } from "./FlashcardTypes";

type ChannelFilter = "all" | "issue" | "libraries" | "cloud" | "skipped";

type CloudSummary = {
  connected: boolean;
  enabled: boolean;
  autoSync: boolean;
  providerName: string;
  activeModules: string[];
  history: FlashcardSyncHistoryItem[];
};

const PROVIDER_NAMES: Record<string, string> = {
  craft: "Craft",
  obsidian: "Obsidian",
  dida365: "滴答清单",
  feishu: "飞书",
};

function formatSyncTime(value?: string | number) {
  if (value === undefined || value === null || value === "") return "尚未同步";
  const numeric = Number(value);
  const date = Number.isFinite(numeric)
    ? new Date(numeric < 10_000_000_000 ? numeric * 1_000 : numeric)
    : new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  return date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function failedItemKind(item: FailedIndexItem) {
  if (item.mimeType === "application/pdf") return item.pageNumber !== undefined ? `PDF · 第 ${item.pageNumber} 页` : "PDF";
  if (item.mimeType?.startsWith("image/")) return item.mimeType.slice(6).toUpperCase() || "图片";
  return item.sourceType.includes("attachment") ? "附件" : item.sourceType;
}

function conciseErrorSummary(raw: string) {
  return downloadFailureMessage(raw).replace(/\s*[（(]0x[0-9a-fA-F]+[）)]\.?$/g, "").trim() || "处理未能完成";
}

function failedItemAdvice(item: FailedIndexItem) {
  const message = item.error.toLocaleLowerCase();
  if (message.includes("无法解码图片") || message.includes("0x88982f61")) {
    return "打开原图确认未损坏；能打开时另存为 PNG/JPEG 替换，或直接跳过此项。";
  }
  if (item.mimeType === "application/pdf" || message.includes("pdf")) {
    return "用 PDF 阅读器确认未加密且可打开；异常时重新导出后替换，或跳过此项。";
  }
  return "核对原文件后可单条重试，或跳过此项归档（原文档保留）。";
}

export type SyncActivityLogsSectionProps = {
  indexStatus: IndexStatus | null;
  spaces: LibrarySummary[];
  syncing: boolean;
  statusSpaceId?: string | null;
  versionLabel: string;
  indexJobTypeLabel: (jobType: string) => string;
  refreshIndex: () => void | Promise<void>;
  refreshStatus?: () => Promise<unknown> | unknown;
  retryFailedJobs: (options?: { excludeDownloads?: boolean; jobIds?: number[] }) => void | Promise<void>;
  dismissFailedJobs: (options?: { excludeDownloads?: boolean; jobIds?: number[]; skipConfirm?: boolean }) => void | Promise<void>;
  retryingFailedJobs: boolean;
  dismissingFailedJobs: boolean;
  onSyncLibrary?: (libraryId: string) => void | Promise<unknown>;
  onLocateFailedDocument?: (libraryId: string, item: FailedIndexItem) => void;
  onOpenReadingOperations?: (detail?: { key?: string; target?: string }) => void;
  onJumpCategory: (category: SettingsCategory) => void;
  onCloseSettings?: () => void;
};

export function SyncActivityLogsSection({
  indexStatus,
  spaces,
  syncing,
  statusSpaceId = null,
  versionLabel,
  indexJobTypeLabel,
  refreshIndex,
  refreshStatus,
  retryFailedJobs,
  dismissFailedJobs,
  retryingFailedJobs,
  dismissingFailedJobs,
  onSyncLibrary,
  onLocateFailedDocument,
  onOpenReadingOperations,
  onJumpCategory,
  onCloseSettings,
}: SyncActivityLogsSectionProps) {
  const [filter, setFilter] = useState<ChannelFilter>("all");
  const [copied, setCopied] = useState(false);
  const [busyJobId, setBusyJobId] = useState<number | null>(null);
  const [syncingLibraryId, setSyncingLibraryId] = useState<string | null>(null);
  const [cloud, setCloud] = useState<CloudSummary | null>(null);
  const readingCopyIssues = useReadingCopyIssues();

  useEffect(() => {
    let alive = true;
    void Promise.all([
      invoke<{ enabled: boolean; autoSync: boolean; flashcards: boolean; reading: boolean; skills?: boolean }>("get_cloud_sync_policy").catch(() => null),
      invoke<{ provider: "none" | "oss"; name?: string }>("get_flashcard_cloud_sync_settings").catch(() => null),
      invoke<FlashcardSyncHistoryItem[]>("list_flashcard_sync_history", { limit: 12 }).catch(() => []),
    ]).then(([policy, cloudSettings, history]) => {
      if (!alive) return;
      const modules: string[] = [];
      if (policy?.flashcards) modules.push("闪卡");
      if (policy?.reading) modules.push("阅读");
      if (policy?.skills) modules.push("技能");
      setCloud({
        connected: cloudSettings?.provider === "oss",
        enabled: Boolean(policy?.enabled),
        autoSync: Boolean(policy?.autoSync),
        providerName: cloudSettings?.name || "阿里云 OSS",
        activeModules: modules,
        history: Array.isArray(history) ? history : [],
      });
    });
    return () => { alive = false; };
  }, []);

  const connectedById = useMemo(() => new Map(spaces.map((space) => [space.id, space.connected])), [spaces]);
  const {
    actionRequired,
    failedDownloads,
    otherFailedJobs,
    libraryOnlyFailures,
    attentionCount,
  } = summarizeSyncHealth(indexStatus, syncing, readingCopyIssues.length);

  const otherFailedItems = useMemo(
    () =>
      (indexStatus?.libraryHealth ?? []).flatMap((library) =>
        (library.failedItems ?? [])
          .filter((item) => item.jobType !== "download_source")
          .map((item) => ({ library, item })),
      ),
    [indexStatus],
  );

  const sortedLibraries = useMemo(
    () => sortLibraryHealth(indexStatus?.libraryHealth ?? [], connectedById),
    [indexStatus, connectedById],
  );

  const copyDiagnostics = async () => {
    if (!indexStatus) return;
    const lines = [
      `本地索引：${indexStatus.documentCount} 篇（${versionLabel}）· 需处理 ${attentionCount} 项`,
      ...otherFailedItems.map(({ library, item }) => `${library.name} / ${item.title}（${item.parentTitle || "无父文档"}）：${downloadFailureMessage(item.error)}`),
      ...libraryOnlyFailures.map((lib) => `${lib.name}：${downloadFailureMessage(lib.lastError || "同步异常")}`),
      ...readingCopyIssues.map((issue) => `阅读资料库副本 / ${issue.libraryName} / ${issue.itemTitle}：${issue.message}`),
    ];
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const cloudModeText = !cloud?.connected
    ? "未连接"
    : !cloud.enabled
      ? "本设备已暂停"
      : cloud.autoSync
        ? "自动同步"
        : "仅手动";

  return (
    <section className="settings-category logs sync-logs-section" aria-label="同步活动与日志">
      <div className="sync-logs-status-strip">
        <div className="sync-logs-strip-item">
          <Database size={14} aria-hidden="true" />
          <span>
            资料库拉取：<strong>{spaces.filter((s) => s.connected).length} 个已连接</strong>
            {indexStatus ? ` · 共 ${indexStatus.documentCount} 篇（${versionLabel}）` : ""}
          </span>
          <button type="button" className="sync-logs-link" onClick={() => onJumpCategory("libraries")}>
            调整
          </button>
        </div>
        <span className="sync-logs-sep" aria-hidden="true">|</span>
        <div className="sync-logs-strip-item">
          <Cloud size={14} aria-hidden="true" />
          <span>
            跨设备云同步：<strong>{cloudModeText}</strong>
            {cloud?.connected && cloud.activeModules.length > 0 ? `（${cloud.activeModules.join(" / ")}）` : ""}
          </span>
          <button type="button" className="sync-logs-link" onClick={() => onJumpCategory("cloud")}>
            调整
          </button>
        </div>
      </div>

      <div className="sync-logs-toolbar">
        <div className="sync-logs-seg" role="tablist" aria-label="筛选活动与健康记录">
          {(
            [
              ["all", "全部"],
              ["issue", attentionCount > 0 ? `仅异常 (${attentionCount})` : "仅异常"],
              ["libraries", `资料库 (${sortedLibraries.length})`],
              ["cloud", "云同步"],
              ["skipped", `已跳过 (${indexStatus?.skippedJobs ?? 0})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={filter === id ? "active" : ""}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="sync-logs-actions">
          <button type="button" className="sync-hc-btn" onClick={() => void copyDiagnostics()}>
            <Copy size={12} aria-hidden="true" />
            <span>{copied ? "已复制诊断" : "复制诊断"}</span>
          </button>
          <button type="button" className="sync-hc-btn is-primary" disabled={syncing} onClick={() => void refreshIndex()}>
            <RefreshCw size={12} className={syncing ? "spin" : ""} aria-hidden="true" />
            <span>{syncing ? "正在同步…" : "全部同步一次"}</span>
          </button>
        </div>
      </div>

      {(filter === "all" || filter === "issue") && (
        <div className="sync-logs-block">
          <div className="sync-hc-section-head">
            <strong>待处理同步与索引异常 ({attentionCount})</strong>
            {otherFailedItems.length > 0 && (
              <div className="sync-hc-section-actions">
                <button
                  type="button"
                  className="sync-hc-btn"
                  disabled={retryingFailedJobs || dismissingFailedJobs}
                  onClick={() => void retryFailedJobs({ excludeDownloads: true })}
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span>{retryingFailedJobs ? "正在重试…" : `重试全部 (${otherFailedJobs || otherFailedItems.length})`}</span>
                </button>
                <button
                  type="button"
                  className="sync-hc-btn is-quiet"
                  disabled={retryingFailedJobs || dismissingFailedJobs}
                  onClick={() => void dismissFailedJobs({ excludeDownloads: true })}
                >
                  跳过全部
                </button>
              </div>
            )}
          </div>

          {attentionCount === 0 ? (
            <div className="sync-logs-clean-card">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>当前全部资料库、附件下载与阅读副本均运行正常，无待处理异常。</span>
            </div>
          ) : (
            <div className="sync-hc-section">
              {otherFailedItems.map(({ library, item }) => {
                const rowBusy = retryingFailedJobs || dismissingFailedJobs || busyJobId === item.jobId;
                const canLocate = Boolean(onLocateFailedDocument && (item.documentId || item.parentTitle));
                return (
                  <article className="sync-hc-card is-issue" key={item.jobId}>
                    <div className="sync-hc-card-top">
                      <span className="sync-hc-card-title">
                        {item.mimeType === "application/pdf" ? <FileText size={14} aria-hidden="true" /> : <FileImage size={14} aria-hidden="true" />}
                        <strong>{item.title}</strong>
                        <span className="sync-hc-pill">{failedItemKind(item)}</span>
                      </span>
                      <span className="sync-hc-pill">{library.name} · {PROVIDER_NAMES[library.provider] ?? library.provider}</span>
                    </div>
                    <p className="sync-hc-card-summary">
                      {item.parentTitle && item.parentTitle !== item.title ? `所在文档：${item.parentTitle} · ` : ""}
                      {conciseErrorSummary(item.error)}
                    </p>
                    <p className="sync-hc-card-advice">{failedItemAdvice(item)}</p>
                    <div className="sync-hc-card-actions">
                      {canLocate && (
                        <button
                          type="button"
                          className="sync-hc-btn"
                          onClick={() => {
                            onCloseSettings?.();
                            onLocateFailedDocument?.(library.libraryId, item);
                          }}
                        >
                          <ArrowUpRight size={12} aria-hidden="true" />
                          <span>定位原文档</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="sync-hc-btn"
                        disabled={rowBusy}
                        onClick={() => {
                          setBusyJobId(item.jobId);
                          void Promise.resolve(retryFailedJobs({ excludeDownloads: true, jobIds: [item.jobId] })).finally(() => setBusyJobId(null));
                        }}
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        <span>单条重试</span>
                      </button>
                      <button
                        type="button"
                        className="sync-hc-btn is-quiet"
                        disabled={rowBusy}
                        onClick={() => {
                          setBusyJobId(item.jobId);
                          void Promise.resolve(dismissFailedJobs({ excludeDownloads: true, jobIds: [item.jobId], skipConfirm: true })).finally(() => setBusyJobId(null));
                        }}
                      >
                        <SkipForward size={12} aria-hidden="true" />
                        <span>跳过此项</span>
                      </button>
                    </div>
                    <details className="sync-hc-details">
                      <summary>技术详情（{indexJobTypeLabel(item.jobType)} · 已尝试 {item.attempts} 次）</summary>
                      <div className="sync-hc-details-box">
                        {item.documentPath && <span>路径：{item.documentPath}</span>}
                        <span>错误：{downloadFailureMessage(item.error)}</span>
                      </div>
                    </details>
                  </article>
                );
              })}

              {libraryOnlyFailures.map((health) => (
                <article className="sync-hc-card is-issue" key={health.libraryId}>
                  <div className="sync-hc-card-top">
                    <span className="sync-hc-card-title">
                      <AlertTriangle size={14} aria-hidden="true" />
                      <strong>{health.name}</strong>
                      <span className="sync-hc-pill">{PROVIDER_NAMES[health.provider] ?? health.provider}</span>
                    </span>
                    <span className="sync-hc-pill">
                      {health.consecutiveFailures > 0 ? `连续失败 ${health.consecutiveFailures} 次` : "需要处理"}
                    </span>
                  </div>
                  {health.lastError && <p className="sync-hc-card-summary">{downloadFailureMessage(health.lastError)}</p>}
                  <div className="sync-hc-card-actions">
                    {onSyncLibrary && (
                      <button
                        type="button"
                        className="sync-hc-btn"
                        disabled={syncingLibraryId === health.libraryId}
                        onClick={() => {
                          setSyncingLibraryId(health.libraryId);
                          void Promise.resolve(onSyncLibrary(health.libraryId))
                            .then(() => refreshStatus?.())
                            .finally(() => setSyncingLibraryId(null));
                        }}
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        <span>重试同步</span>
                      </button>
                    )}
                    <button type="button" className="sync-hc-btn is-quiet" onClick={() => onJumpCategory("libraries")}>
                      检查资料库设置
                    </button>
                  </div>
                </article>
              ))}

              {readingCopyIssues.map((issue) => (
                <article className="sync-hc-card is-copy" key={issue.id}>
                  <div className="sync-hc-card-top">
                    <span className="sync-hc-card-title">
                      <FileWarning size={14} aria-hidden="true" />
                      <strong>{issue.libraryName}</strong>
                      <span className="sync-hc-pill">阅读资料库副本</span>
                    </span>
                  </div>
                  <p className="sync-hc-card-summary">
                    《{issue.itemTitle}》 · {issue.message}
                  </p>
                  <div className="sync-hc-card-actions">
                    <button
                      type="button"
                      className="sync-hc-btn"
                      onClick={() => {
                        onCloseSettings?.();
                        if (onOpenReadingOperations) onOpenReadingOperations({ key: issue.key, target: issue.target });
                        else requestOpenReadingOperations({ key: issue.key, target: issue.target });
                      }}
                    >
                      <ArrowUpRight size={12} aria-hidden="true" />
                      <span>打开阅读处理方案</span>
                    </button>
                  </div>
                </article>
              ))}

              {failedDownloads > 0 && (
                <div className="sync-hc-downloads-wrap">
                  <div className="sync-hc-section-head">
                    <strong>附件下载失败明细 ({failedDownloads})</strong>
                  </div>
                  <DownloadFailuresPanel key={statusSpaceId ?? "all"} spaceId={statusSpaceId} onChanged={refreshStatus} />
                </div>
              )}
            </div>
          )}

          {!!indexStatus?.policyPausedDownloads && (
            <div className="sync-hc-banner">
              <span>{indexStatus.policyPausedDownloads} 个附件按资料库内容设置暂停自动下载</span>
              <button type="button" className="sync-hc-btn" onClick={() => onJumpCategory("libraries")}>
                去资料库设置
              </button>
            </div>
          )}
        </div>
      )}

      {(filter === "all" || filter === "libraries") && (
        <div className="sync-logs-block">
          <div className="sync-hc-section-head">
            <strong>资料库同步状态 ({sortedLibraries.length})</strong>
            <small>{actionRequired.length > 0 ? `${actionRequired.length} 个需要处理` : "全部连接正常"}</small>
          </div>
          <div className="sync-hc-lib-list">
            {sortedLibraries.map((health) => {
              const connected = connectedById.get(health.libraryId) ?? true;
              const state = librarySyncState(health, connected);
              return (
                <article className={`sync-hc-lib-row ${state.tone}`} key={health.libraryId}>
                  <div className="sync-hc-lib-left">
                    <i className="sync-hc-lib-dot" aria-hidden="true" />
                    <div className="sync-hc-lib-meta">
                      <div className="sync-hc-lib-name">
                        <strong>{health.name}</strong>
                        <span className="sync-hc-pill">{PROVIDER_NAMES[health.provider] ?? health.provider}</span>
                      </div>
                      <span className="sync-hc-lib-sub">
                        {health.documentCount} 篇 · 最近同步 {formatSyncTime(health.lastSync)}
                      </span>
                    </div>
                  </div>
                  <div className="sync-hc-lib-right">
                    <span className="sync-hc-state-tag">{state.label}</span>
                    {onSyncLibrary && connected && (
                      <button
                        type="button"
                        className="sync-hc-btn"
                        disabled={syncingLibraryId === health.libraryId}
                        onClick={() => {
                          setSyncingLibraryId(health.libraryId);
                          void Promise.resolve(onSyncLibrary(health.libraryId))
                            .then(() => refreshStatus?.())
                            .finally(() => setSyncingLibraryId(null));
                        }}
                      >
                        {syncingLibraryId === health.libraryId ? "同步中" : "同步"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {(filter === "all" || filter === "cloud") && (
        <div className="sync-logs-block">
          <div className="sync-hc-section-head">
            <strong>跨设备云同步记录</strong>
            <button type="button" className="sync-logs-link" onClick={() => onJumpCategory("cloud")}>
              云同步设置 →
            </button>
          </div>
          {cloud && cloud.history.length > 0 ? (
            <div className="sync-hc-lib-list">
              {cloud.history.map((item) => (
                <article className={`sync-hc-lib-row ${item.status === "failed" ? "failed" : "healthy"}`} key={item.id}>
                  <div className="sync-hc-lib-left">
                    <i className="sync-hc-lib-dot" aria-hidden="true" />
                    <div className="sync-hc-lib-meta">
                      <div className="sync-hc-lib-name">
                        <strong>{cloud.providerName} · 闪卡云同步</strong>
                        <span className="sync-hc-pill">{formatSyncTime(item.completedAt || item.startedAt)}</span>
                      </div>
                      <span className="sync-hc-lib-sub">
                        {item.status === "failed" && item.error
                          ? item.error
                          : `上传 ${item.uploadedCards} 卡 · 拉取 ${item.downloadedCards} 卡 · 合并复习 ${item.mergedReviews} 条`}
                      </span>
                    </div>
                  </div>
                  <span className="sync-hc-state-tag">{item.status === "failed" ? "失败" : "成功"}</span>
                </article>
              ))}
            </div>
          ) : (
            <div className="sync-logs-clean-card">
              <Cloud size={16} aria-hidden="true" />
              <span>{cloud?.connected ? "暂无近期云同步记录，触发一次同步后会显示明细。" : "尚未连接阿里云 OSS 跨设备云同步。"}</span>
            </div>
          )}
        </div>
      )}

      {filter === "skipped" && (
        <div className="sync-logs-block">
          <div className="sync-hc-section-head">
            <strong>已跳过任务存档</strong>
          </div>
          <SkippedJobsPanel key={statusSpaceId ?? "all"} spaceId={statusSpaceId} onChanged={refreshStatus} />
        </div>
      )}
    </section>
  );
}
