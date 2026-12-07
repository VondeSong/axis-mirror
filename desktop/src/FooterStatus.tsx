import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Cloud,
  Copy,
  Database,
  FileImage,
  FileWarning,
  LoaderCircle,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  SkipForward,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import { useEffect, useMemo, useRef, useState, type Dispatch, type MouseEvent as ReactMouseEvent, type ReactNode, type SetStateAction } from "react";
import type { FailedIndexItem, IndexStatus } from "./IndexStatusTypes";
import type { LibrarySummary } from "./SearchTypes";
import { librarySyncState, sortLibraryHealth, summarizeSyncHealth } from "./SyncHealthPresentation";
import { CodexSuiteFooter } from "./CodexSuiteFooter";
import { SkippedJobsPanel } from "./SkippedJobsPanel";
import { DownloadFailuresPanel } from "./DownloadFailuresPanel";
import { downloadFailureMessage } from "./DownloadFailureTypes";
import { clearOperationStatus, type OperationStatus } from "./useOperationStatus";
import { requestOpenReadingOperations, useReadingCopyIssues } from "./ReadingCopyIssues";
import "./SyncHealthCenter.css";

type HealthTab = "issues" | "libraries" | "skipped";

type FooterStatusProps = {
  dismissFailedJobs: (options?: { excludeDownloads?: boolean; jobIds?: number[]; skipConfirm?: boolean }) => void | Promise<void>;
  dismissingFailedJobs: boolean;
  indexDetailsOpen: boolean;
  indexJobTypeLabel: (jobType: string) => string;
  indexStatus: IndexStatus | null;
  operationStatus: OperationStatus;
  refreshIndex: () => void | Promise<void>;
  retryFailedJobs: (options?: { excludeDownloads?: boolean; jobIds?: number[] }) => void | Promise<void>;
  retryingFailedJobs: boolean;
  spaces: LibrarySummary[];
  setIndexDetailsOpen: Dispatch<SetStateAction<boolean>>;
  setShowConnection: Dispatch<SetStateAction<boolean>>;
  startWindowDrag: (event: ReactMouseEvent<HTMLElement>) => void;
  syncing: boolean;
  versionLabel: string;
  statusSpaceId?: string | null;
  refreshStatus?: () => Promise<unknown> | unknown;
  flashcardsActive?: boolean;
  mobileNavigation?: ReactNode;
  sidebarCollapsed?: boolean;
  onExpandSidebar?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenLibrarySettings?: () => void;
  onOpenCloudSettings?: () => void;
  onOpenActivityLogs?: () => void;
  onSyncLibrary?: (libraryId: string) => void | Promise<unknown>;
  onLocateFailedDocument?: (libraryId: string, item: FailedIndexItem) => void;
  onOpenReadingOperations?: (detail?: { key?: string; target?: string }) => void;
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
  const elapsed = Date.now() - date.getTime();
  if (elapsed >= 0 && elapsed < 60_000) return "刚刚";
  if (elapsed >= 0 && elapsed < 3_600_000) return `${Math.max(1, Math.floor(elapsed / 60_000))} 分钟前`;
  if (elapsed >= 0 && elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)} 小时前`;
  return date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatRetryTime(value?: number) {
  if (!value) return "稍后自动重试";
  const seconds = value - Math.floor(Date.now() / 1_000);
  if (seconds <= 10) return "即将自动重试";
  if (seconds < 60) return `约 ${seconds} 秒后重试`;
  if (seconds < 3_600) return `约 ${Math.ceil(seconds / 60)} 分钟后重试`;
  return `${new Date(value * 1_000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} 重试`;
}

function failedItemKind(item: FailedIndexItem) {
  if (item.mimeType === "application/pdf") return item.pageNumber !== undefined ? `PDF · 第 ${item.pageNumber} 页` : "PDF";
  if (item.mimeType?.startsWith("image/")) return item.mimeType.slice(6).toUpperCase() || "图片";
  return item.sourceType.includes("attachment") ? "附件" : item.sourceType;
}

function conciseErrorSummary(raw: string) {
  const cleaned = downloadFailureMessage(raw).replace(/\s*[（(]0x[0-9a-fA-F]+[）)]\.?$/g, "").trim();
  return cleaned || "处理未能完成";
}

function failedItemAdvice(item: FailedIndexItem) {
  const message = item.error.toLocaleLowerCase();
  if (message.includes("无法解码图片") || message.includes("0x88982f61")) {
    return "打开原图确认未损坏；能打开时另存为 PNG/JPEG 替换，或直接跳过此项。";
  }
  if (item.mimeType === "application/pdf" || message.includes("pdf")) {
    return "用 PDF 阅读器确认未加密且可打开；异常时重新导出后替换，或跳过此项。";
  }
  if (message.includes("下载") || message.includes("http")) {
    return "确认来源可访问与网络正常后重试；链接失效时请在原文档中重新上传附件。";
  }
  return "核对原文件后可单条重试，或跳过此项归档（原文档保留）。";
}

function isUsefulSourceReference(reference?: string, sourceId?: string) {
  if (!reference) return false;
  const cleaned = downloadFailureMessage(reference).trim();
  if (!cleaned || cleaned === "[附件地址已隐藏]" || cleaned === sourceId) return false;
  return true;
}

function isTopModalOpen() {
  return Boolean(document.querySelector(".settings-overlay, .aw-memory-overlay, dialog[open]"));
}

export function FooterStatus({
  dismissFailedJobs,
  dismissingFailedJobs,
  indexDetailsOpen,
  indexJobTypeLabel,
  indexStatus,
  operationStatus,
  refreshIndex,
  retryFailedJobs,
  retryingFailedJobs,
  spaces,
  setIndexDetailsOpen,
  setShowConnection,
  startWindowDrag,
  syncing,
  versionLabel,
  statusSpaceId = null,
  refreshStatus,
  flashcardsActive = false,
  mobileNavigation,
  sidebarCollapsed = false,
  onExpandSidebar,
  onOpenCommandPalette,
  onOpenLibrarySettings,
  onOpenCloudSettings,
  onOpenActivityLogs,
  onSyncLibrary,
  onLocateFailedDocument,
  onOpenReadingOperations,
}: FooterStatusProps) {
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<HealthTab>("libraries");
  const [downloadsExpanded, setDownloadsExpanded] = useState(false);
  const [busyJobId, setBusyJobId] = useState<number | null>(null);
  const [syncingLibraryId, setSyncingLibraryId] = useState<string | null>(null);
  const [cloudSummary, setCloudSummary] = useState<{
    connected: boolean;
    enabled: boolean;
    autoSync: boolean;
    providerName: string;
    modules: string[];
  } | null>(null);
  const indexButtonRef = useRef<HTMLButtonElement>(null);
  const indexPopoverRef = useRef<HTMLElement>(null);
  const wasOpenRef = useRef(false);
  const readingCopyIssues = useReadingCopyIssues();

  useEffect(() => {
    if (!indexDetailsOpen) return;
    let alive = true;
    void Promise.all([
      invoke<{ enabled: boolean; autoSync: boolean; flashcards: boolean; reading: boolean; skills?: boolean }>("get_cloud_sync_policy").catch(() => null),
      invoke<{ provider: "none" | "oss"; name?: string }>("get_flashcard_cloud_sync_settings").catch(() => null),
    ]).then(([policy, settings]) => {
      if (!alive || (!policy && !settings)) return;
      const modules: string[] = [];
      if (policy?.flashcards) modules.push("闪卡");
      if (policy?.reading) modules.push("阅读");
      if (policy?.skills) modules.push("技能");
      setCloudSummary({
        connected: settings?.provider === "oss",
        enabled: Boolean(policy?.enabled),
        autoSync: Boolean(policy?.autoSync),
        providerName: settings?.name || "阿里云 OSS",
        modules,
      });
    });
    return () => { alive = false; };
  }, [indexDetailsOpen]);

  const connectedById = useMemo(() => new Map(spaces.map((space) => [space.id, space.connected])), [spaces]);
  const {
    actionRequired,
    awaitingRetry,
    tone: healthTone,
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

  const notApplicableDetails = useMemo(
    () => (indexStatus?.jobDetails ?? []).filter((detail) => detail.status === "not_applicable"),
    [indexStatus],
  );

  const runningJobs = Boolean(indexStatus?.jobDetails.some((job) => job.status === "running" && job.count > 0));
  const indexLabel = syncing
    ? "正在同步资料库…"
    : indexStatus
      ? `已索引 ${indexStatus.documentCount} 篇${indexStatus.pendingJobs ? ` · ${runningJobs ? "处理中" : "等待"} ${indexStatus.pendingJobs}` : ""}${attentionCount > 0 ? ` · ${attentionCount} 项需处理` : awaitingRetry.length ? " · 等待自动重试" : ""}`
      : "尚未建立索引";

  const skippedCount = indexStatus?.skippedJobs ?? 0;

  useEffect(() => {
    if (indexDetailsOpen && !wasOpenRef.current) {
      setActiveTab(attentionCount > 0 ? "issues" : "libraries");
      setDownloadsExpanded(failedDownloads > 0 && otherFailedItems.length === 0 && libraryOnlyFailures.length === 0 && readingCopyIssues.length === 0);
    }
    if (!indexDetailsOpen) {
      setDownloadsExpanded(false);
    }
    wasOpenRef.current = indexDetailsOpen;
  }, [indexDetailsOpen, attentionCount, failedDownloads, otherFailedItems.length, libraryOnlyFailures.length, readingCopyIssues.length]);

  useEffect(() => {
    if (!indexDetailsOpen) return;
    const dismissWhenOutside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (indexButtonRef.current?.contains(target) || indexPopoverRef.current?.contains(target)) return;
      if (isTopModalOpen()) return;
      setIndexDetailsOpen(false);
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || isTopModalOpen()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setIndexDetailsOpen(false);
    };
    document.addEventListener("pointerdown", dismissWhenOutside, true);
    window.addEventListener("keydown", dismissWithEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismissWhenOutside, true);
      window.removeEventListener("keydown", dismissWithEscape, true);
    };
  }, [indexDetailsOpen, setIndexDetailsOpen]);

  const openLibrarySettings = () => {
    setIndexDetailsOpen(false);
    if (onOpenLibrarySettings) onOpenLibrarySettings();
    else setShowConnection(true);
  };

  const triggerReadingOperations = (detail?: { key?: string; target?: string }) => {
    setIndexDetailsOpen(false);
    if (onOpenReadingOperations) onOpenReadingOperations(detail);
    else requestOpenReadingOperations(detail);
  };

  const handleOperationAction = () => {
    if (!operationStatus?.action) return;
    if (operationStatus.action.kind === "reading-operations") {
      triggerReadingOperations({ key: operationStatus.action.key, target: operationStatus.action.target });
      return;
    }
    if (operationStatus.action.kind === "sync-health") {
      setActiveTab("issues");
      setIndexDetailsOpen(true);
    }
  };

  const handleSingleRetry = async (jobId: number) => {
    setBusyJobId(jobId);
    try {
      await retryFailedJobs({ excludeDownloads: true, jobIds: [jobId] });
    } finally {
      setBusyJobId(null);
    }
  };

  const handleSingleSkip = async (jobId: number) => {
    setBusyJobId(jobId);
    try {
      await dismissFailedJobs({ excludeDownloads: true, jobIds: [jobId], skipConfirm: true });
    } finally {
      setBusyJobId(null);
    }
  };

  const handleSingleLibrarySync = async (libraryId: string) => {
    if (!onSyncLibrary) return;
    setSyncingLibraryId(libraryId);
    try {
      await onSyncLibrary(libraryId);
      await refreshStatus?.();
    } finally {
      setSyncingLibraryId(null);
    }
  };

  const copyErrors = async () => {
    if (!indexStatus) return;
    const detailedErrors = new Set(otherFailedItems.map(({ item }) => item.error));
    const lines = [
      ...actionRequired
        .filter((item) => !item.failedItems?.length)
        .map((item) => `${item.name}（${PROVIDER_NAMES[item.provider] ?? item.provider}）：${item.lastError ?? `${item.failedJobs} 个任务失败`}`),
      ...otherFailedItems.map(({ library, item }) =>
        [
          `${library.name} / ${item.title}`,
          item.parentTitle ? `所在文档：${item.parentTitle}` : "",
          item.documentPath ? `所在路径：${item.documentPath}` : "",
          `类型：${failedItemKind(item)}；阶段：${indexJobTypeLabel(item.jobType)}；已尝试：${item.attempts} 次`,
          isUsefulSourceReference(item.sourceReference, item.sourceId) ? `来源：${item.sourceReference}` : "",
          `错误：${item.error}`,
          `建议：${failedItemAdvice(item)}`,
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      ...readingCopyIssues.map((issue) => `阅读资料库副本 / ${issue.libraryName} / ${issue.itemTitle}：${issue.message}`),
      ...indexStatus.jobDetails
        .filter((item) => item.jobType !== "download_source" && item.status !== "not_applicable" && item.lastError && !detailedErrors.has(item.lastError))
        .map((item) => `${indexJobTypeLabel(item.jobType)}：${item.lastError}`),
      ...indexStatus.obsidianWatchers.filter((item) => item.lastError).map((item) => `Obsidian 文件监听：${item.lastError}`),
    ];
    await navigator.clipboard.writeText(downloadFailureMessage(lines.join("\n")));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_600);
  };

  const showQueueStrip = Boolean(syncing || (indexStatus && (indexStatus.pendingJobs > 0 || awaitingRetry.length > 0)));

  return (
    <footer className={`footer-bar${mobileNavigation ? " mobile-navigation-footer" : ""}`} onMouseDown={startWindowDrag}>
      {mobileNavigation}
      {!mobileNavigation && sidebarCollapsed && onExpandSidebar && (
        <div className="footer-sidebar-restore">
          <button
            type="button"
            className="footer-restore-btn"
            onClick={onExpandSidebar}
            title="展开左侧导航栏（Ctrl+\）"
            aria-label="展开左侧导航栏"
          >
            <PanelLeft size={13} aria-hidden="true" />
            <span>侧栏</span>
          </button>
          {onOpenCommandPalette && (
            <button
              type="button"
              className="footer-restore-btn"
              onClick={onOpenCommandPalette}
              title="快速搜索、跳转空间或执行命令（Ctrl+P）"
              aria-label="打开命令面板"
            >
              <Search size={13} aria-hidden="true" />
              <span>Ctrl+P</span>
            </button>
          )}
        </div>
      )}
      {!mobileNavigation && <CodexSuiteFooter />}
      <div className={`footer-operation${operationStatus ? ` ${operationStatus.tone}` : ""}`} aria-live="polite" aria-atomic="true">
        {operationStatus && (
          operationStatus.action ? (
            <>
              <button
                type="button"
                className="footer-operation-action"
                onClick={handleOperationAction}
                title={`${operationStatus.text}（点击前往处理）`}
              >
                {operationStatus.tone === "working"
                  ? <LoaderCircle className="spin" size={13} aria-hidden="true" />
                  : operationStatus.tone === "success"
                    ? <CheckCircle2 size={13} aria-hidden="true" />
                    : operationStatus.tone === "warning"
                      ? <AlertTriangle size={13} aria-hidden="true" />
                      : <AlertCircle size={13} aria-hidden="true" />}
                <span>{operationStatus.text}</span>
                {operationStatus.action.label && <em className="footer-operation-cta">{operationStatus.action.label}</em>}
              </button>
              <button
                type="button"
                className="footer-operation-dismiss"
                aria-label="收起底部提示"
                title="暂时收起（仍可在同步健康中心查看）"
                onClick={clearOperationStatus}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              {operationStatus.tone === "working"
                ? <LoaderCircle className="spin" size={14} aria-hidden="true" />
                : operationStatus.tone === "success"
                  ? <CheckCircle2 size={14} aria-hidden="true" />
                  : operationStatus.tone === "warning"
                    ? <AlertTriangle size={14} aria-hidden="true" />
                    : <AlertCircle size={14} aria-hidden="true" />}
              <span title={operationStatus.text}>{operationStatus.text}</span>
              {operationStatus.persistent && (
                <button
                  type="button"
                  className="footer-operation-dismiss"
                  aria-label="收起底部提示"
                  onClick={clearOperationStatus}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </>
          )
        )}
      </div>
      <div className="footer-status">
        <button
          ref={indexButtonRef}
          type="button"
          className={`index-state ${healthTone}`}
          onClick={() => setIndexDetailsOpen((open) => !open)}
          aria-expanded={indexDetailsOpen}
          aria-controls="sync-health-center"
        >
          {healthTone === "failed" ? <AlertTriangle size={15} /> : healthTone === "working" ? <Activity size={15} /> : healthTone === "waiting" ? <Clock3 size={15} /> : <CheckCircle2 size={15} />}
          <span className="footer-index-label">{indexLabel}</span>
          <span className="mobile-footer-label">索引</span>
        </button>

        {indexDetailsOpen && (
          <section
            ref={indexPopoverRef}
            id="sync-health-center"
            className="index-details-popover sync-health-popover"
            role="dialog"
            aria-label="同步健康中心"
          >
            <header className="sync-hc-head">
              <span className={`health-heading ${healthTone}`}>
                {healthTone === "failed" ? <AlertTriangle size={16} /> : healthTone === "working" ? <Activity size={16} /> : healthTone === "waiting" ? <Clock3 size={16} /> : <CheckCircle2 size={16} />}
                <span>
                  <strong>同步健康中心</strong>
                  <small>
                    {syncing
                      ? "后台正在同步资料库…"
                      : attentionCount > 0
                        ? `${attentionCount} 项需要处理`
                        : healthTone === "working"
                          ? "后台任务正在运行"
                          : awaitingRetry.length > 0
                            ? `${awaitingRetry.length} 个资料库等待自动恢复`
                            : "所有资料库运行正常"}
                  </small>
                </span>
              </span>
              <div className="sync-hc-head-actions">
                <button
                  type="button"
                  className="sync-hc-btn is-primary"
                  disabled={syncing}
                  onClick={() => void refreshIndex()}
                >
                  <RefreshCw size={12} className={syncing ? "spin" : ""} aria-hidden="true" />
                  <span>{syncing ? "同步中" : "立即同步"}</span>
                </button>
                <button
                  type="button"
                  className="sync-hc-icon-btn"
                  title="打开资料库与同步设置"
                  aria-label="打开资料库设置"
                  onClick={openLibrarySettings}
                >
                  <Settings size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="sync-hc-icon-btn"
                  aria-label="关闭同步健康中心"
                  onClick={() => setIndexDetailsOpen(false)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </header>

            {showQueueStrip && indexStatus && (
              <div className={`sync-hc-queue-strip${healthTone === "waiting" ? " is-waiting" : ""}`}>
                <span>
                  {syncing
                    ? "正在增量更新资料库"
                    : awaitingRetry.length > 0
                      ? `自动恢复中 · ${formatRetryTime(indexStatus.nextAutoSyncAt)}`
                      : "后台队列运行中"}
                </span>
                <div className="sync-hc-queue-chips">
                  {indexStatus.pendingDownloads > 0 && <span>下载 {indexStatus.pendingDownloads}</span>}
                  {indexStatus.pendingOcrPages > 0 && <span>OCR {indexStatus.pendingOcrPages}</span>}
                  {indexStatus.pendingOtherJobs > 0 && <span>索引 {indexStatus.pendingOtherJobs}</span>}
                </div>
              </div>
            )}

            {indexStatus && (
              <div className="sync-hc-channels" aria-label="双通道同步概览">
                <div className="sync-hc-channel-row">
                  <div className="sync-hc-channel-main">
                    <div className="sync-hc-channel-head">
                      <Database size={13} aria-hidden="true" />
                      <span>资料库与来源</span>
                      <span className={`sync-hc-badge ${attentionCount > 0 ? "warn" : "ok"}`}>
                        {attentionCount > 0 ? `${attentionCount} 项异常` : "正常"}
                      </span>
                    </div>
                    <span className={`sync-hc-channel-sub${attentionCount > 0 ? " is-warn" : ""}`}>
                      {attentionCount > 0
                        ? (otherFailedItems[0]
                            ? `${otherFailedItems[0].library.name}：${conciseErrorSummary(otherFailedItems[0].item.error)}`
                            : readingCopyIssues[0]
                              ? `${readingCopyIssues[0].libraryName}：${readingCopyIssues[0].message}`
                              : libraryOnlyFailures[0]
                                ? `${libraryOnlyFailures[0].name}：${downloadFailureMessage(libraryOnlyFailures[0].lastError || "同步异常")}`
                                : `${failedDownloads} 个附件下载失败`)
                        : `${indexStatus.libraryHealth.length} 个资料库 · 共 ${indexStatus.documentCount} 篇 · ${formatSyncTime(indexStatus.lastSync)}`}
                    </span>
                  </div>
                  {attentionCount > 0 && (
                    <button type="button" className="sync-hc-btn" onClick={() => setActiveTab("issues")}>
                      查看处理
                    </button>
                  )}
                </div>
                <div className="sync-hc-channel-row">
                  <div className="sync-hc-channel-main">
                    <div className="sync-hc-channel-head is-cloud">
                      <Cloud size={13} aria-hidden="true" />
                      <span>跨设备云同步</span>
                      <span
                        className={`sync-hc-badge ${
                          !cloudSummary?.connected
                            ? "neutral"
                            : cloudSummary.enabled
                              ? "ok"
                              : "warn"
                        }`}
                      >
                        {!cloudSummary
                          ? "读取中"
                          : !cloudSummary.connected
                            ? "未连接"
                            : !cloudSummary.enabled
                              ? "本设备已暂停"
                              : cloudSummary.autoSync
                                ? "自动同步"
                                : "仅手动"}
                      </span>
                    </div>
                    <span className="sync-hc-channel-sub">
                      {!cloudSummary
                        ? "阿里云 OSS · 闪卡 / 阅读 / 速记 / 技能"
                        : cloudSummary.connected
                          ? `${cloudSummary.providerName} · ${cloudSummary.modules.length ? cloudSummary.modules.join(" / ") : "未开启模块"}`
                          : "未配置跨设备同步空间"}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="sync-hc-btn is-quiet"
                    onClick={() => {
                      setIndexDetailsOpen(false);
                      if (onOpenCloudSettings) onOpenCloudSettings();
                      else openLibrarySettings();
                    }}
                  >
                    设置
                  </button>
                </div>
              </div>
            )}

            <nav className="sync-hc-tabs" role="tablist" aria-label="同步健康视图">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "issues"}
                onClick={() => setActiveTab("issues")}
              >
                <span>需处理</span>
                <span className={`sync-hc-tab-badge${attentionCount > 0 ? " is-alert" : ""}`}>{attentionCount}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "libraries"}
                onClick={() => setActiveTab("libraries")}
              >
                <span>资料库</span>
                <span className="sync-hc-tab-badge">{indexStatus?.libraryHealth.length ?? 0}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "skipped"}
                onClick={() => setActiveTab("skipped")}
              >
                <span>已跳过</span>
                <span className="sync-hc-tab-badge">{skippedCount}</span>
              </button>
            </nav>

            <div className="sync-hc-body">
              {!indexStatus ? (
                <p className="index-detail-empty">正在读取索引状态…</p>
              ) : activeTab === "issues" ? (
                <>
                  {otherFailedItems.length > 0 && (
                    <section className="sync-hc-section" aria-label="索引与文字识别失败">
                      <div className="sync-hc-section-head">
                        <strong>索引与文字识别失败 ({otherFailedJobs || otherFailedItems.length})</strong>
                        <div className="sync-hc-section-actions">
                          <button
                            type="button"
                            className="sync-hc-btn"
                            disabled={retryingFailedJobs || dismissingFailedJobs}
                            onClick={() => void retryFailedJobs({ excludeDownloads: true })}
                          >
                            <RotateCcw size={12} aria-hidden="true" />
                            <span>{retryingFailedJobs ? "正在重试…" : "重试其他失败任务"}</span>
                          </button>
                          <button
                            type="button"
                            className="sync-hc-btn is-quiet"
                            disabled={retryingFailedJobs || dismissingFailedJobs}
                            onClick={() => void dismissFailedJobs({ excludeDownloads: true })}
                          >
                            <span>{dismissingFailedJobs ? "处理中…" : "跳过并存档"}</span>
                          </button>
                        </div>
                      </div>

                      {otherFailedItems.map(({ library, item }) => {
                        const rowBusy = retryingFailedJobs || dismissingFailedJobs || busyJobId === item.jobId;
                        const canLocate = Boolean(onLocateFailedDocument && (item.documentId || item.parentTitle));
                        const showSourceRef = isUsefulSourceReference(item.sourceReference, item.sourceId);
                        return (
                          <article className="sync-hc-card is-issue" key={item.jobId}>
                            <div className="sync-hc-card-top">
                              <span className="sync-hc-card-title">
                                {item.mimeType === "application/pdf" ? <FileText size={14} aria-hidden="true" /> : <FileImage size={14} aria-hidden="true" />}
                                <strong title={item.title}>{item.title}</strong>
                                <span className="sync-hc-pill">{failedItemKind(item)}</span>
                              </span>
                              <div className="sync-hc-badges">
                                <span className="sync-hc-pill">{library.name} · {PROVIDER_NAMES[library.provider] ?? library.provider}</span>
                              </div>
                            </div>

                            <p className="sync-hc-card-summary">
                              {item.parentTitle && item.parentTitle !== item.title && (
                                <>
                                  所在文档：
                                  {canLocate ? (
                                    <button
                                      type="button"
                                      className="sync-hc-doc-link"
                                      onClick={() => {
                                        setIndexDetailsOpen(false);
                                        onLocateFailedDocument?.(library.libraryId, item);
                                      }}
                                    >
                                      {item.parentTitle}
                                    </button>
                                  ) : (
                                    <strong>{item.parentTitle}</strong>
                                  )}
                                  {" · "}
                                </>
                              )}
                              {conciseErrorSummary(item.error)}
                            </p>

                            <p className="sync-hc-card-advice">{failedItemAdvice(item)}</p>

                            <div className="sync-hc-card-actions">
                              {canLocate && (
                                <button
                                  type="button"
                                  className="sync-hc-btn"
                                  onClick={() => {
                                    setIndexDetailsOpen(false);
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
                                aria-label={`重试 ${item.title}`}
                                onClick={() => void handleSingleRetry(item.jobId)}
                              >
                                <RotateCcw size={12} aria-hidden="true" />
                                <span>单条重试</span>
                              </button>
                              <button
                                type="button"
                                className="sync-hc-btn is-quiet"
                                disabled={rowBusy}
                                aria-label={`跳过 ${item.title}`}
                                onClick={() => void handleSingleSkip(item.jobId)}
                              >
                                <SkipForward size={12} aria-hidden="true" />
                                <span>跳过此项</span>
                              </button>
                            </div>

                            <details className="sync-hc-details">
                              <summary>技术详情（{indexJobTypeLabel(item.jobType)} · 已尝试 {item.attempts} 次）</summary>
                              <div className="sync-hc-details-box">
                                {item.documentPath && <span>路径：{item.documentPath}</span>}
                                {showSourceRef && <span>来源：{downloadFailureMessage(item.sourceReference!)}</span>}
                                <span>错误：{downloadFailureMessage(item.error)}</span>
                              </div>
                            </details>
                          </article>
                        );
                      })}
                    </section>
                  )}

                  {failedDownloads > 0 && (
                    <section className="sync-hc-section" aria-label="附件下载失败">
                      <div className="sync-hc-banner is-alert">
                        <span><strong>附件下载失败 ({failedDownloads})</strong> · 可逐条跳过或重新下载</span>
                        <button
                          type="button"
                          className="sync-hc-btn"
                          aria-expanded={downloadsExpanded}
                          onClick={() => setDownloadsExpanded((open) => !open)}
                        >
                          {downloadsExpanded ? "收起下载清单" : "展开处理"}
                        </button>
                      </div>
                      {downloadsExpanded && (
                        <div className="sync-hc-downloads-wrap">
                          <DownloadFailuresPanel key={statusSpaceId ?? "all"} spaceId={statusSpaceId} onChanged={refreshStatus} />
                        </div>
                      )}
                    </section>
                  )}

                  {libraryOnlyFailures.length > 0 && (
                    <section className="sync-hc-section" aria-label="资料库同步异常">
                      <div className="sync-hc-section-head">
                        <strong>资料库同步异常 ({libraryOnlyFailures.length})</strong>
                      </div>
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
                            {onSyncLibrary ? (
                              <button
                                type="button"
                                className="sync-hc-btn"
                                disabled={syncingLibraryId === health.libraryId}
                                onClick={() => void handleSingleLibrarySync(health.libraryId)}
                              >
                                <RotateCcw size={12} aria-hidden="true" />
                                <span>{syncingLibraryId === health.libraryId ? "正在同步…" : "重试同步"}</span>
                              </button>
                            ) : (
                              <button type="button" className="sync-hc-btn" disabled={syncing} onClick={() => void refreshIndex()}>
                                <RotateCcw size={12} aria-hidden="true" />
                                <span>立即同步</span>
                              </button>
                            )}
                            <button type="button" className="sync-hc-btn is-quiet" onClick={openLibrarySettings}>
                              检查资料库设置
                            </button>
                          </div>
                        </article>
                      ))}
                    </section>
                  )}

                  {readingCopyIssues.length > 0 && (
                    <section className="sync-hc-section" aria-label="阅读资料库副本异常">
                      <div className="sync-hc-section-head">
                        <strong>阅读资料库副本 ({readingCopyIssues.length})</strong>
                      </div>
                      {readingCopyIssues.map((issue) => (
                        <article className="sync-hc-card is-copy" key={issue.id}>
                          <div className="sync-hc-card-top">
                            <span className="sync-hc-card-title">
                              <FileWarning size={14} aria-hidden="true" />
                              <strong>{issue.libraryName}</strong>
                              <span className="sync-hc-pill">资料库副本</span>
                            </span>
                          </div>
                          <p className="sync-hc-card-summary">
                            《{issue.itemTitle}》 · {issue.message}
                          </p>
                          <div className="sync-hc-card-actions">
                            <button
                              type="button"
                              className="sync-hc-btn"
                              onClick={() => triggerReadingOperations({ key: issue.key, target: issue.target })}
                            >
                              <ArrowUpRight size={12} aria-hidden="true" />
                              <span>打开阅读处理方案</span>
                            </button>
                          </div>
                        </article>
                      ))}
                    </section>
                  )}

                  {attentionCount === 0 && (
                    <div className="sync-hc-empty">
                      <CheckCircle2 size={28} aria-hidden="true" />
                      <strong>所有资料库与索引运行正常</strong>
                      <p>共索引 {indexStatus.documentCount} 篇文档{indexStatus.lastSync ? ` · 最近同步 ${formatSyncTime(indexStatus.lastSync)}` : ""}</p>
                    </div>
                  )}

                  {!!indexStatus.policyPausedDownloads && (
                    <div className="sync-hc-banner">
                      <span>{indexStatus.policyPausedDownloads} 个附件按资料库内容设置暂停自动下载</span>
                      <button type="button" className="sync-hc-btn" onClick={openLibrarySettings}>
                        去资料库设置
                      </button>
                    </div>
                  )}
                </>
              ) : activeTab === "libraries" ? (
                <>
                  <div className="sync-hc-lib-list">
                    {sortedLibraries.map((health) => {
                      const connected = connectedById.get(health.libraryId) ?? true;
                      const state = librarySyncState(health, connected);
                      const isRowSyncing = syncingLibraryId === health.libraryId;
                      return (
                        <article className={`sync-hc-lib-row ${state.tone}`} key={health.libraryId}>
                          <div className="sync-hc-lib-left">
                            <i className="sync-hc-lib-dot" aria-hidden="true" />
                            <div className="sync-hc-lib-meta">
                              <div className="sync-hc-lib-name">
                                <strong title={health.name}>{health.name}</strong>
                                <span className="sync-hc-pill">{PROVIDER_NAMES[health.provider] ?? health.provider}</span>
                              </div>
                              <span className="sync-hc-lib-sub">
                                {health.documentCount} 篇 · {formatSyncTime(health.lastSync)}
                                {health.failedJobs > 0 ? ` · ${health.failedJobs} 项失败` : ""}
                              </span>
                              {health.lastError && state.tone === "waiting" && (
                                <p className="sync-hc-lib-err">上次同步未完成，后台将自动重试</p>
                              )}
                              {health.lastError && state.tone === "failed" && !health.failedItems?.length && (
                                <p className="sync-hc-lib-err" title={downloadFailureMessage(health.lastError)}>
                                  {downloadFailureMessage(health.lastError)}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="sync-hc-lib-right">
                            <span className="sync-hc-state-tag">{state.label}</span>
                            {onSyncLibrary && connected && (
                              <button
                                type="button"
                                className="sync-hc-btn"
                                disabled={isRowSyncing}
                                aria-label={`同步 ${health.name}`}
                                onClick={() => void handleSingleLibrarySync(health.libraryId)}
                              >
                                {isRowSyncing ? "同步中" : "同步"}
                              </button>
                            )}
                            <button
                              type="button"
                              className="sync-hc-icon-btn"
                              aria-label={`打开 ${health.name} 设置`}
                              title="打开资料库设置"
                              onClick={openLibrarySettings}
                            >
                              <SlidersHorizontal size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {notApplicableDetails.map((detail) => (
                    <div className="sync-hc-note-row index-detail-row not_applicable" key={`${detail.jobType}:${detail.status}`}>
                      <span>
                        <strong>{indexJobTypeLabel(detail.jobType)}</strong>
                        <small>不适用文字识别 · {detail.count}</small>
                      </span>
                      {detail.lastError && <p>{downloadFailureMessage(detail.lastError)}</p>}
                    </div>
                  ))}

                  {!!indexStatus.policyPausedDownloads && (
                    <div className="sync-hc-banner">
                      <span>{indexStatus.policyPausedDownloads} 个附件按内容设置暂停自动下载</span>
                      <button type="button" className="sync-hc-btn" onClick={openLibrarySettings}>
                        去资料库设置
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <section aria-label="已跳过记录">
                  <SkippedJobsPanel key={statusSpaceId ?? "all"} spaceId={statusSpaceId} onChanged={refreshStatus} />
                </section>
              )}
            </div>

            {indexStatus && (
              <footer className="sync-hc-footer">
                <button
                  type="button"
                  className="sync-hc-footer-link"
                  onClick={() => {
                    setIndexDetailsOpen(false);
                    if (onOpenCloudSettings) onOpenCloudSettings();
                    else openLibrarySettings();
                  }}
                >
                  跨设备云同步设置
                </button>
                <div className="sync-hc-footer-actions">
                  <span title={`共 ${indexStatus.documentCount} 篇文档`}>索引 {versionLabel}</span>
                  {(attentionCount > 0 || actionRequired.length > 0) && (
                    <button type="button" className="sync-hc-btn is-quiet" onClick={() => void copyErrors()}>
                      <Copy size={12} aria-hidden="true" />
                      <span>{copied ? "已复制" : "复制诊断"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="sync-hc-footer-link is-accent"
                    onClick={() => {
                      setIndexDetailsOpen(false);
                      if (onOpenActivityLogs) onOpenActivityLogs();
                      else openLibrarySettings();
                    }}
                  >
                    查看完整活动日志 →
                  </button>
                </div>
              </footer>
            )}
          </section>
        )}

        {flashcardsActive && (
          <button
            type="button"
            className="footer-flashcard-sync"
            onClick={() => window.dispatchEvent(new Event("hub:flashcards-sync"))}
            title="同步闪卡"
            aria-label="同步闪卡"
          >
            <Cloud size={15} />
          </button>
        )}
        <button type="button" className="settings-button" onClick={openLibrarySettings} title="资料库设置">
          <Settings size={15} />
          <span className="mobile-footer-label">设置</span>
        </button>
      </div>
    </footer>
  );
}
