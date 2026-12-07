import { CraftExportQualityPanel, type CraftExportQuality } from "./CraftExportQualityPanel";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { formatDataPath } from "./DataManagementFormat";
import {
  CRAFT_EXPORT_PHASES,
  craftExportPhaseIndex,
  craftExportPhaseLabel,
  craftExportProgressPercent,
  formatCraftEpoch,
} from "./CraftExportPresentation";
import type { CraftVaultExportProgress } from "./useStorageMaintenance";
import "./CraftObsidianExport.css";

type Snapshot = {
  id: string;
  libraryId: string;
  libraryName: string;
  startedAt: number;
  documents: unknown[];
  attachments: unknown[];
  limitations: string[];
  externalReferences?: unknown[];
};

type History = {
  backupRoot: string | null;
  snapshots: Snapshot[];
  warnings?: string[];
  reading?: {
    vaultPath: string | null;
    vaultExists: boolean;
    qualityReportPath?: string;
    generatedAt: number | null;
    attempts: {
      id: string;
      libraryId: string;
      libraryName: string;
      startedAt: number;
      documents: number;
      issues: number;
    }[];
  };
  config: {
    destination: string;
    vaultName: string;
    replicaDestination: string | null;
    intervalMinutes: number;
    lastError: string | null;
    lastSuccessAt: number | null;
    lastAttemptAt?: number;
  } | null;
};

type Verification = {
  valid: boolean;
  checkedObjects: number;
  issues: { message: string }[];
};

type PartialCopyResult = CraftExportQuality & {
  destination: string;
  backupComplete: boolean;
  exportedDocuments: number;
  skippedDocuments: number;
  failedAttachments: number;
  conflicts: number;
};

type RestoreResult = CraftExportQuality & {
  destination: string;
  vaultName?: string;
  exportedDocuments?: number;
  skippedDocuments?: number;
  exportedAttachments?: number;
  failedAttachments?: number;
  conflicts?: number;
  issues: { message: string }[];
};

export function CraftBackupHistory({
  libraryId,
  disabled = false,
}: {
  libraryId?: string;
  disabled?: boolean;
}) {
  const [history, setHistory] = useState<History | null>(null);
  const [snapshotId, setSnapshotId] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("");
  const [restoreProgress, setRestoreProgress] =
    useState<CraftVaultExportProgress | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [attemptId, setAttemptId] = useState("");
  const [copyResult, setCopyResult] = useState<PartialCopyResult | null>(null);
  const [restoreOutcome, setRestoreOutcome] = useState<CraftExportQuality & {
    destination: string;
    label: string;
    exportedDocuments?: number;
    skippedDocuments?: number;
    exportedAttachments?: number;
    conflicts?: number;
  } | null>(null);
  const [verifyBadge, setVerifyBadge] = useState<{
    valid: boolean;
    text: string;
  } | null>(null);
  const activeRestoreLibraryIdRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!libraryId) return;
    try {
      const value = await invoke<History>("craft_backup_history", {
        libraryId,
        root: null,
      });
      setHistory(value);
      setSnapshotId((old) =>
        value.snapshots.some((s) => s.id === old)
          ? old
          : value.snapshots[0]?.id || "",
      );
    } catch (reason) {
      setError(String(reason));
    }
  }, [libraryId]);

  useEffect(() => {
    setCopyResult(null);
    setRestoreOutcome(null);
    setVerifyBadge(null);
    setAttemptId("");
    setMessage("");
    setError("");
    void refresh();
    let disposed = false;
    let unlistenUpdated: (() => void) | undefined;
    let unlistenProgress: (() => void) | undefined;
    void listen<{ libraryId?: string } | undefined>("craft-backup-updated", (event) => {
      const updatedId = event?.payload?.libraryId;
      if (!updatedId || !libraryId || updatedId === libraryId) void refresh();
    }).then((fn) => {
      if (disposed) fn();
      else unlistenUpdated = fn;
    });
    void listen<CraftVaultExportProgress>("craft-vault-export-progress", (event) => {
      const activeLibrary = activeRestoreLibraryIdRef.current;
      if (
        !disposed &&
        activeLibrary &&
        event?.payload?.libraryId === activeLibrary
      ) {
        setRestoreProgress(event.payload);
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenProgress = fn;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlistenUpdated?.();
      unlistenProgress?.();
    };
  }, [refresh]);

  const selected = history?.snapshots.find((s) => s.id === snapshotId);
  const attempt =
    history?.reading?.attempts.find((a) => a.id === attemptId) ??
    history?.reading?.attempts[0];
  const copyPath = copyResult?.destination ?? "";

  const run = async (
    label: string,
    action: () => Promise<void>,
    progressLibraryId?: string,
  ) => {
    setBusy(true);
    setBusyLabel(label);
    setRestoreProgress(null);
    activeRestoreLibraryIdRef.current = progressLibraryId ?? null;
    setMessage("");
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(String(reason));
    } finally {
      activeRestoreLibraryIdRef.current = null;
      setBusy(false);
      setBusyLabel("");
      setRestoreProgress(null);
    }
  };

  const revealFolder = async (targetPath: string) => {
    try {
      await openPath(targetPath);
    } catch (reason) {
      setError(`无法打开文件夹：${String(reason)}`);
    }
  };

  const showArtifactSplit = Boolean(
    history?.backupRoot || history?.reading?.vaultPath || history?.config,
  );
  const activePhaseIndex = craftExportPhaseIndex(restoreProgress?.phase);

  return (
    <details className="craft-backup-history settings-category libraries">
      <summary>
        <span className="craft-backup-summary-main">
          {libraryId ? (
            <Archive size={16} aria-hidden="true" />
          ) : (
            <BookOpen size={16} aria-hidden="true" />
          )}
          <span className="craft-backup-summary-text">
            <span>
              {libraryId
                ? "自动备份设置与本地恢复点"
                : "从已有备份生成 Obsidian 库（无需 Craft 连接）"}
            </span>
            <small>
              {libraryId
                ? "Craft 原始核验备份、正常阅读库状态与独立缺项阅读副本"
                : "离线选择含 archive.json 的 Craft 备份目录，校验后另存为独立 Obsidian 副本"}
            </small>
          </span>
        </span>
        <ChevronRight
          size={16}
          className="craft-backup-summary-chevron"
          aria-hidden="true"
        />
      </summary>

      <div className="craft-backup-history-content">
        <div className="craft-backup-toolbar">
          <p>
            只有全部原始数据和附件通过校验的备份才会成为恢复点。未完成的采集报告保存在备份目录的
            attempts 文件夹中。
          </p>
          <div className="craft-backup-actions">
            {libraryId && (
              <button
                type="button"
                disabled={busy || disabled}
                onClick={() => void run("正在刷新备份与恢复点…", refresh)}
              >
                <RefreshCw size={14} aria-hidden="true" />
                刷新
              </button>
            )}
            <button
              type="button"
              disabled={busy || disabled}
              onClick={() =>
                void run("正在读取备份目录…", async () => {
                  const root = await open({
                    directory: true,
                    multiple: false,
                    title: "选择含 archive.json 的 Craft 备份目录",
                  });
                  if (typeof root !== "string") return;
                  const value = await invoke<History>("inspect_craft_backup", {
                    root,
                  });
                  setCopyResult(null);
                  setRestoreOutcome(null);
                  setVerifyBadge(null);
                  setAttemptId("");
                  setHistory(value);
                  setSnapshotId(value.snapshots[0]?.id || "");
                  if (!value.snapshots.length) {
                    setMessage("该目录尚无完整恢复点，请查看采集报告。");
                  }
                })
              }
            >
              <FolderOpen size={14} aria-hidden="true" />
              选择已有备份…
            </button>
          </div>
        </div>

        {history?.warnings?.map((warning, index) => (
          <p key={index} role="alert" className="vault-export-error">
            {warning}
          </p>
        ))}

        {showArtifactSplit && (
          <div
            className="craft-artifact-split"
            aria-label="Craft 原始备份与 Obsidian 阅读库对照"
          >
            <section className="craft-artifact-pane">
              <div className="craft-artifact-head">
                <span className="craft-artifact-title">
                  <Archive size={15} aria-hidden="true" />
                  Craft 原始备份（核验归档）
                </span>
                <span
                  className="craft-status-pill"
                  data-tone={history?.snapshots.length ? "ok" : "warn"}
                >
                  {history?.snapshots.length
                    ? `${history.snapshots.length} 个完整恢复点`
                    : "尚无完整恢复点"}
                </span>
              </div>
              {history?.backupRoot && (
                <p className="library-location">
                  原始备份目录：{formatDataPath(history.backupRoot)}
                </p>
              )}
              {history?.config && (
                <>
                  <p>
                    最近完整备份：
                    {formatCraftEpoch(history.config.lastSuccessAt)}
                  </p>
                  {!!history.config.lastAttemptAt && (
                    <p>
                      最近采集尝试：
                      {formatCraftEpoch(history.config.lastAttemptAt)}
                      （不表示已完成）
                    </p>
                  )}
                  <p>
                    Obsidian 库：{history.config.vaultName}；原始备份另存于“
                    {history.config.vaultName} - 备份”，用于核验和恢复。
                  </p>
                  {history.config.lastError && (
                    <p role="alert" className="vault-export-error">
                      {history.config.lastError}
                    </p>
                  )}
                </>
              )}
            </section>

            <section className="craft-artifact-pane">
              <div className="craft-artifact-head">
                <span className="craft-artifact-title">
                  <BookOpen size={15} aria-hidden="true" />
                  Obsidian Markdown 副本（正常阅读库）
                </span>
                <span
                  className="craft-status-pill"
                  data-tone={history?.reading?.vaultExists ? "ok" : "neutral"}
                >
                  {history?.reading?.vaultExists
                    ? "已生成 · 可打开"
                    : "未找到当前副本"}
                </span>
              </div>
              {history?.reading?.vaultPath ? (
                <>
                  <p className="library-location">
                    正常阅读库实际路径：
                    {formatDataPath(history.reading.vaultPath)}
                  </p>
                  <p>
                    {history.reading.vaultExists
                      ? `已找到阅读库；生成时间：${formatCraftEpoch(history.reading.generatedAt, "旧版本未记录")}。文件存在不等于完整性已核验。`
                      : "当前配置路径未找到已生成的阅读库；不会将旧位置副本当作当前版本。"}
                  </p>
                  <div className="craft-backup-actions">
                    <button
                      type="button"
                      className={
                        history.reading.vaultExists
                          ? "craft-btn-primary"
                          : undefined
                      }
                      disabled={
                        busy || disabled || !history.reading.vaultExists
                      }
                      onClick={() =>
                        void run("正在打开正常阅读库…", async () => {
                          setMessage(await invoke<string>("open_craft_export_in_obsidian", {
                            path: history.reading!.vaultPath,
                          }));
                        })
                      }
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      打开正常阅读库
                    </button>
                    <button
                      type="button"
                      disabled={
                        busy || disabled || !history.reading.vaultExists
                      }
                      onClick={() =>
                        void revealFolder(history.reading!.vaultPath!)
                      }
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                      显示文件夹
                    </button>
                  </div>
                  <CraftExportQualityPanel result={history.reading} />
                </>
              ) : (
                <p>
                  当前为外部备份目录检查模式，不会自动关联或覆盖任何配置中的正常阅读库；可在下方选择恢复点另存为独立
                  Obsidian 副本。
                </p>
              )}
            </section>
          </div>
        )}

        {!!history?.reading?.attempts.length && (
          <section
            className="craft-subsection is-partial"
            aria-label="有缺项的独立阅读副本"
          >
            <div className="craft-subsection-head">
              <h4>阅读已保存内容（有缺项）</h4>
              <span className="craft-status-pill" data-tone="warn">
                <AlertTriangle size={13} aria-hidden="true" />
                不是完整备份 · 独立目录
              </span>
            </div>
            <p>
              独立副本不是完整备份，不替换正常阅读库，不更改自动备份设置。仅输出通过校验的正文与可用原件；缺失附件会在正文附近提示，未解析链接保留并报告。
            </p>
            <label>
              选择未完成采集
              <select
                disabled={busy || disabled}
                value={attempt?.id ?? ""}
                onChange={(e) => {
                  setAttemptId(e.target.value);
                  setCopyResult(null);
                  setMessage("");
                }}
              >
                {history.reading.attempts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.libraryName} · {new Date(a.startedAt * 1000).toLocaleString()} ·{" "}
                    {a.documents} 页 / {a.issues} 条待核对记录
                  </option>
                ))}
              </select>
            </label>
            <div className="craft-backup-actions">
              <button
                type="button"
                className="craft-btn-primary"
                disabled={busy || disabled || !attempt}
                onClick={() =>
                  void run("正在核对并生成独立阅读副本（有缺项）…", async () => {
                    const destination = await open({
                      directory: true,
                      multiple: false,
                      title: "选择独立阅读副本的父目录（不覆盖正常库）",
                    });
                    if (typeof destination !== "string") return;
                    const result = await invoke<PartialCopyResult>(
                      "export_craft_reading_copy",
                      {
                        root: history.backupRoot,
                        attemptId: attempt!.id,
                        libraryId: attempt!.libraryId,
                        destination,
                      },
                    );
                    if (result.backupComplete) {
                      throw new Error(
                        "阅读副本返回了不一致的完整性状态，请查看报告。",
                      );
                    }
                    setCopyResult(result);
                    setMessage(
                      `独立阅读副本已生成：${result.exportedDocuments + result.skippedDocuments} 页，${result.failedAttachments} 件附件不可用，${result.conflicts} 项本地修改已保护。缺项以副本说明和导出报告为准；这不是完整恢复点。`,
                    );
                  })
                }
              >
                生成阅读副本（有缺项）…
              </button>
            </div>
            {copyResult && copyPath && <CraftExportQualityPanel result={copyResult} />}
            {copyResult && copyPath && (
              <div className="craft-outcome-banner" data-kind="partial">
                <div className="craft-outcome-head">
                  <div className="craft-outcome-copy">
                    <AlertTriangle
                      size={16}
                      style={{ color: "var(--ce-warn, #8a5311)" }}
                      aria-hidden="true"
                    />
                    <div>
                      <strong>独立阅读副本已就绪（有缺项 · 非完整备份）</strong>
                      <p className="library-location">
                        独立阅读副本：{formatDataPath(copyPath)}
                      </p>
                    </div>
                  </div>
                  <div className="craft-backup-actions">
                    <button
                      type="button"
                      className="craft-btn-primary"
                      disabled={busy || disabled}
                      onClick={() =>
                        void run("正在 Obsidian 中打开阅读副本…", async () => {
                          setMessage(await invoke<string>("open_craft_export_in_obsidian", {
                            path: copyPath,
                          }));
                        })
                      }
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      打开阅读副本（有缺项）
                    </button>
                    <button
                      type="button"
                      disabled={busy || disabled}
                      onClick={() => void revealFolder(copyPath)}
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                      显示文件夹
                    </button>
                  </div>
                </div>
                <dl className="craft-outcome-metrics">
                  <div>
                    <dt>已生成页面</dt>
                    <dd>
                      {copyResult.exportedDocuments +
                        copyResult.skippedDocuments}{" "}
                      篇
                    </dd>
                  </div>
                  <div>
                    <dt>不可用附件</dt>
                    <dd>{copyResult.failedAttachments} 件</dd>
                  </div>
                  <div>
                    <dt>本地修改保护</dt>
                    <dd>{copyResult.conflicts} 项</dd>
                  </div>
                  <div>
                    <dt>完整性口径</dt>
                    <dd>不是完整恢复点</dd>
                  </div>
                </dl>
              </div>
            )}
            <p>
              集合为静态内容与原始资料，白板需
              Excalidraw；不能完整还原 Craft 布局与交互。重复生成保留本地修改，冲突内容另存为“Craft
              更新”。
            </p>
          </section>
        )}

        {!!history?.snapshots.length && (
          <section className="craft-subsection" aria-label="已核验的本地恢复点">
            <div className="craft-subsection-head">
              <h4>从已核验恢复点生成 Obsidian 库（离线可用）</h4>
              {verifyBadge && (
                <span
                  className="craft-status-pill"
                  data-tone={verifyBadge.valid ? "ok" : "danger"}
                >
                  {verifyBadge.text}
                </span>
              )}
            </div>
            {!!selected?.externalReferences?.length && (
              <p role="status">
                该恢复点有 {selected.externalReferences.length}{" "}
                项外部服务引用：保留原始地址，不含对应外部网页或服务资料。
              </p>
            )}
            <label>
              选择恢复点
              <select
                disabled={busy || disabled}
                value={snapshotId}
                onChange={(e) => {
                  setSnapshotId(e.target.value);
                  setVerifyBadge(null);
                  setMessage("");
                }}
              >
                {history.snapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.libraryName} · {new Date(s.startedAt * 1000).toLocaleString()} ·{" "}
                    {s.documents.length} 页 / {s.attachments.length} 附件
                  </option>
                ))}
              </select>
            </label>
            <div className="craft-backup-actions">
              {history.config && (
                <button
                  type="button"
                  className="craft-btn-primary"
                  disabled={busy || disabled || !selected}
                  onClick={() =>
                    void run("正在从本地恢复点生成 Obsidian 库…", async () => {
                      const result = await invoke<RestoreResult>(
                        "restore_craft_backup",
                        {
                          root: history.backupRoot,
                          snapshotId,
                          useConfiguredDestination: true,
                          options: {
                            libraryId: selected!.libraryId,
                            destination: history.config!.destination,
                            vaultName: history.config!.vaultName,
                          },
                        },
                      );
                      setRestoreOutcome({
                        ...result,
                        destination: result.destination,
                        label: "正常阅读库已从本地恢复点更新",
                        exportedDocuments: result.exportedDocuments,
                        skippedDocuments: result.skippedDocuments,
                        exportedAttachments: result.exportedAttachments,
                        conflicts: result.conflicts,
                      });
                      setMessage(
                        `Obsidian 库已更新：${result.destination}。自动备份设置不变。`,
                      );
                    }, selected!.libraryId)
                  }
                >
                  生成 Obsidian 库（原位置）
                </button>
              )}
              <button
                type="button"
                disabled={busy || disabled || !selected}
                onClick={() =>
                  void run("正在核验原始备份对象…", async () => {
                    const result = await invoke<Verification>(
                      "verify_craft_backup",
                      {
                        root: history.backupRoot,
                        snapshotId,
                        libraryId: selected!.libraryId,
                      },
                    );
                    if (!result.valid) {
                      setVerifyBadge({ valid: false, text: "核验未通过" });
                      throw new Error(
                        `核验失败：${result.issues.map((i) => i.message).join("；")}`,
                      );
                    }
                    setVerifyBadge({
                      valid: true,
                      text: `已核验 ${result.checkedObjects} 对象`,
                    });
                    setMessage(
                      `核验通过，${result.checkedObjects} 个原始文件完整。`,
                    );
                  })
                }
              >
                <ShieldCheck size={14} aria-hidden="true" />
                核验原始备份
              </button>
              <button
                type="button"
                disabled={busy || disabled || !selected}
                onClick={() =>
                  void run("正在另存独立 Obsidian 副本…", async () => {
                    const destination = await open({
                      directory: true,
                      multiple: false,
                      title: "选择 Obsidian 库副本的保存位置",
                    });
                    if (typeof destination !== "string") return;
                    const result = await invoke<RestoreResult>(
                      "restore_craft_backup",
                      {
                        root: history.backupRoot,
                        snapshotId,
                        useConfiguredDestination: false,
                        options: {
                          libraryId: selected!.libraryId,
                          destination,
                          vaultName: `${selected!.libraryName} - Obsidian 副本 - ${snapshotId}`,
                          includeImages: true,
                          includeVideos: true,
                          includeOtherAttachments: true,
                          exportDailyNotes: true,
                          createObsidianConfig: true,
                        },
                      },
                    );
                    setRestoreOutcome({
                      ...result,
                      destination: result.destination,
                      label: "独立 Obsidian 副本已生成",
                      exportedDocuments: result.exportedDocuments,
                      skippedDocuments: result.skippedDocuments,
                      exportedAttachments: result.exportedAttachments,
                      conflicts: result.conflicts,
                    });
                    setMessage(
                      `Obsidian 库副本已生成：${result.destination}。自动备份位置不变。`,
                    );
                  }, selected!.libraryId)
                }
              >
                生成 Obsidian 库（另存为）…
              </button>
            </div>

            {restoreOutcome && <CraftExportQualityPanel result={restoreOutcome} />}
            {restoreOutcome && (
              <div className="craft-outcome-banner" data-kind="complete">
                <div className="craft-outcome-head">
                  <div className="craft-outcome-copy">
                    <CheckCircle2
                      size={16}
                      style={{ color: "var(--ce-ok, #1f7a4c)" }}
                      aria-hidden="true"
                    />
                    <div>
                      <strong>{restoreOutcome.label}</strong>
                      <code className="craft-path-chip">
                        {formatDataPath(restoreOutcome.destination)}
                      </code>
                    </div>
                  </div>
                  <div className="craft-backup-actions">
                    <button
                      type="button"
                      className="craft-btn-primary"
                      disabled={busy || disabled}
                      onClick={() =>
                        void run("正在 Obsidian 中打开副本…", async () => {
                          setMessage(await invoke<string>("open_craft_export_in_obsidian", {
                            path: restoreOutcome.destination,
                          }));
                        })
                      }
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      在 Obsidian 中打开
                    </button>
                    <button
                      type="button"
                      disabled={busy || disabled}
                      onClick={() => void revealFolder(restoreOutcome.destination)}
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                      显示文件夹
                    </button>
                  </div>
                </div>
              </div>
            )}

            <p>
              生成 Obsidian
              库只读取已核验的本地恢复点，无需联网。原位置会保留本地修改；另存为生成额外副本，不更改自动备份设置。
            </p>
            {libraryId && (
              <p>
                已校验的备份附件也供 Hub
                本地预览使用，无需重复下载。文件附件打开时使用工作副本，保留备份原件。
              </p>
            )}
          </section>
        )}

        {history?.config && (
          <section className="craft-subsection" aria-label="自动备份计划与第二份备份">
            <h4>自动备份计划与存储边界</h4>
            <div className="craft-config-grid">
              <div className="craft-config-item">
                <span>自动与手动备份保存位置</span>
                <p className="library-location">
                  自动与手动备份保存位置：
                  {formatDataPath(history.config.destination)}
                </p>
              </div>
              <label>
                自动备份间隔
                <select
                  disabled={busy || disabled}
                  value={history.config.intervalMinutes}
                  onChange={(e) =>
                    void run("正在保存自动备份间隔…", async () => {
                      await invoke("set_craft_backup_interval", {
                        libraryId,
                        intervalMinutes: Number(e.target.value),
                      });
                      await refresh();
                    })
                  }
                >
                  <option value={0}>仅手动</option>
                  <option value={60}>每小时</option>
                  <option value={360}>每 6 小时</option>
                  <option value={1440}>每天</option>
                </select>
              </label>
            </div>
            <p>
              原件随 Hub 数据目录保存。更改位置请使用“数据管理”中的“更改数据位置”。Hub
              运行且连接可用时执行；每次核对全量内容，重复文件共用存储。旧恢复点保留，不随云端删除。
            </p>
            <p className="library-location">
              第二份备份：{history.config.replicaDestination || "尚未设置"}
            </p>
            <div className="craft-backup-actions">
              <button
                type="button"
                disabled={busy || disabled}
                onClick={() =>
                  void run("正在设置第二份备份位置…", async () => {
                    const destination = await open({
                      directory: true,
                      multiple: false,
                      title: "选择第二份备份位置",
                    });
                    if (typeof destination !== "string") return;
                    await invoke("set_craft_backup_replica", {
                      libraryId,
                      destination,
                    });
                    await refresh();
                    setMessage(
                      "第二份备份位置已设置，将在下次完整备份时生成并核验。",
                    );
                  })
                }
              >
                设置第二份备份…
              </button>
              {history.config.replicaDestination && (
                <button
                  type="button"
                  disabled={busy || disabled}
                  onClick={() =>
                    void run("正在停止第二份备份…", async () => {
                      await invoke("set_craft_backup_replica", {
                        libraryId,
                        destination: null,
                      });
                      await refresh();
                      setMessage("已停止更新第二份备份，原有文件保留。");
                    })
                  }
                >
                  停止更新第二份备份
                </button>
              )}
            </div>
          </section>
        )}

        {busy &&
          (restoreProgress ? (
            <div className="craft-progress-box" role="status" aria-live="polite">
              <div className="craft-progress-head">
                <span>
                  <LoaderCircle className="spin" size={15} aria-hidden="true" />
                  {craftExportPhaseLabel(restoreProgress.phase)}
                </span>
                <span className="craft-progress-count">
                  {restoreProgress.completed} / {Math.max(restoreProgress.total, 1)}
                </span>
              </div>
              <progress
                max={100}
                value={craftExportProgressPercent(restoreProgress)}
              />
              {restoreProgress.current && (
                <p className="craft-progress-current">
                  {restoreProgress.current}
                </p>
              )}
              <ol className="craft-progress-steps">
                {CRAFT_EXPORT_PHASES.map((step, index) => (
                  <li
                    key={step.id}
                    data-state={
                      index < activePhaseIndex
                        ? "done"
                        : index === activePhaseIndex
                          ? "active"
                          : "pending"
                    }
                  >
                    <span>{step.label}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <p role="status">
              {busyLabel || "正在处理，请保持 Hub 运行…"}
            </p>
          ))}
        {message && <p role="status">{message}</p>}
        {error && (
          <p role="alert" className="vault-export-error">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
