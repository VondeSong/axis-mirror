"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileWarning,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  buildExportOutcome,
  buildProgressSteps,
  defaultModeForSpace,
  EXPORT_PHASES,
  SAMPLE_CRAFT_SPACES,
  TARGET_PRESETS,
  validateExportTarget,
  verifySampleSnapshot,
  type CraftExportMode,
  type ExportOutcome,
  type ExportProgressState,
  type RawVerificationResult,
  type SampleSpaceId,
  type TargetPresetId,
} from "./craft-reading-export-model";
import { CraftSharePackage } from "./CraftSharePackage";
import "./craft-reading-export.css";

interface CraftReadingExportProps {
  mode?: "modal" | "page";
  initialSpaceId?: SampleSpaceId;
}

// Interactive prototype using explicitly labeled sample data only; never reads real Craft accounts or local paths.
export function CraftReadingExport({
  mode = "modal",
  initialSpaceId = "archive-partial",
}: CraftReadingExportProps) {
  const [spaceId, setSpaceId] = useState<SampleSpaceId>(initialSpaceId);
  const space = useMemo(
    () =>
      SAMPLE_CRAFT_SPACES.find((item) => item.id === spaceId) ??
      SAMPLE_CRAFT_SPACES[0],
    [spaceId],
  );

  const [exportMode, setExportMode] = useState<CraftExportMode>(() =>
    defaultModeForSpace(
      SAMPLE_CRAFT_SPACES.find((item) => item.id === initialSpaceId) ??
        SAMPLE_CRAFT_SPACES[0],
    ),
  );
  const [purpose, setPurpose] = useState("个人阅读");
  const [presetId, setPresetId] = useState<TargetPresetId>("independent-vault");
  const [customPath, setCustomPath] = useState("示例位置 / 个人归档 / 阅读库");
  const [selectedSnapshotId, setSelectedSnapshotId] = useState(
    space.snapshots[0]?.id ?? "",
  );
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ExportProgressState | null>(null);
  const [outcome, setOutcome] = useState<ExportOutcome | null>(null);
  const [verification, setVerification] =
    useState<RawVerificationResult | null>(null);
  const [showReport, setShowReport] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [vaultGeneratedBySpace, setVaultGeneratedBySpace] = useState<
    Partial<Record<SampleSpaceId, string>>
  >({});

  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const selectSpace = (nextId: SampleSpaceId) => {
    clearTimer();
    const next =
      SAMPLE_CRAFT_SPACES.find((item) => item.id === nextId) ??
      SAMPLE_CRAFT_SPACES[0];
    setSpaceId(next.id);
    setExportMode(defaultModeForSpace(next));
    setSelectedSnapshotId(next.snapshots[0]?.id ?? "");
    setRunning(false);
    setProgress(null);
    setOutcome(null);
    setVerification(null);
    setShowReport(false);
    setStatusMessage("");
  };

  const validation = useMemo(
    () => validateExportTarget(space, exportMode, presetId, customPath),
    [space, exportMode, presetId, customPath],
  );

  const activeNormalVaultPath =
    vaultGeneratedBySpace[space.id] ??
    (space.vaultExists ? space.configuredVaultPath : null);
  const normalVaultAvailable = Boolean(activeNormalVaultPath);

  const startExport = () => {
    clearTimer();
    setStatusMessage("");
    setShowReport(false);

    if (!validation.allowed) {
      setProgress(null);
      setOutcome(
        buildExportOutcome(space, exportMode, validation, selectedSnapshotId),
      );
      return;
    }

    const steps = buildProgressSteps(space, exportMode);
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const stepDelay = reducedMotion ? 90 : 320;

    setRunning(true);
    setOutcome(null);
    setProgress(steps[0]);

    const runStep = (index: number) => {
      if (index >= steps.length) {
        const result = buildExportOutcome(
          space,
          exportMode,
          validation,
          selectedSnapshotId,
        );
        setRunning(false);
        setProgress(null);
        setOutcome(result);
        if (result.kind === "complete" && exportMode === "normal") {
          setVaultGeneratedBySpace((prev) => ({
            ...prev,
            [space.id]: result.destination,
          }));
        }
        return;
      }
      setProgress(steps[index]);
      timerRef.current = window.setTimeout(() => runStep(index + 1), stepDelay);
    };

    timerRef.current = window.setTimeout(() => runStep(1), stepDelay);
  };

  const runVerification = () => {
    const result = verifySampleSnapshot(space, selectedSnapshotId);
    setVerification(result);
    setStatusMessage(result.message);
  };

  const workbench = (
    <div
      className={`craft-export-workbench${mode === "page" ? " is-page" : ""}`}
    >
      <header className="craft-export-header">
        <div>
          {mode === "page" ? (
            <h3>Craft 导出 Obsidian 工作区</h3>
          ) : (
            <h4>Craft 导出 Obsidian 工作区</h4>
          )}
          <p>
            严格区分 Craft 原始核验备份与 Obsidian Markdown 阅读副本；独立目标位置带防误写校验，失败采集绝不覆盖正常阅读库。
          </p>
        </div>
        <span className="craft-export-sample-tag">
          <ShieldCheck size={14} aria-hidden="true" />
          交互示例 · 非真实账号与本机路径
        </span>
      </header>

      <div
        className="craft-export-spaces"
        role="group"
        aria-label="选择示例 Craft 空间"
      >
        {SAMPLE_CRAFT_SPACES.map((item) => (
          <button
            key={item.id}
            type="button"
            className="craft-export-space-btn"
            aria-pressed={item.id === space.id}
            disabled={running}
            onClick={() => selectSpace(item.id)}
          >
            <span className="craft-export-space-top">
              <strong>{item.name}</strong>
              <span
                className="craft-export-pill"
                data-tone={item.stateTone}
              >
                {item.stateTag}
              </span>
            </span>
            <span className="craft-export-space-meta">
              {item.documentCount} 篇文档 · {item.attachmentCount} 件附件
            </span>
          </button>
        ))}
      </div>

      <div className="craft-export-modes" role="group" aria-label="导出用途">
        {["个人阅读", "原始恢复", "对外分享"].map(name =>
          <button type="button" className="craft-export-mode-btn" disabled={running} key={name}
            aria-pressed={purpose === name} onClick={() => {setPurpose(name); setStatusMessage(""); setOutcome(null); setVerification(null);}}>
            {name}
          </button>)}
      </div>
      {purpose === "对外分享" ? <CraftSharePackage key={space.id} space={space.name}/> : <>
      <div
        className="craft-export-split"
        aria-label="Craft 原始备份与 Obsidian Markdown 副本对照"
      >
        <section className="craft-export-artifact">
          <div className="craft-export-artifact-head">
            <span className="craft-export-artifact-title">
              <Archive size={16} aria-hidden="true" />
              Craft 原始备份（核验归档）
            </span>
            <span
              className="craft-export-pill"
              data-tone={space.snapshots.length > 0 ? "ok" : "warn"}
            >
              {space.snapshots.length > 0
                ? `${space.snapshots.length} 个完整恢复点`
                : "尚无完整恢复点"}
            </span>
          </div>
          <p>
            仅当全部原始正文与附件通过哈希校验才发布恢复点，保存在 Hub 数据目录内；旧恢复点永久保留，不随云端删除。
          </p>
          <code className="craft-export-path">{space.rawBackupRoot}</code>
          <p>
            最近采集：{space.lastCaptureLabel} ·{" "}
            {space.lastCompleteLabel
              ? `最近完整备份：${space.lastCompleteLabel}`
              : "尚无通过校验的完整备份"}
          </p>
          {space.lastError && (
            <p role="alert" style={{ color: "var(--ce-warn)" }}>
              {space.lastError}
            </p>
          )}
          {purpose === "原始恢复" && <label>选择原始恢复点 <select value={selectedSnapshotId} onChange={e => {setSelectedSnapshotId(e.target.value); setVerification(null); setStatusMessage("");}}>
            {space.snapshots.map(point => <option key={point.id} value={point.id}>{point.startedLabel}</option>)}
          </select></label>}
          <div className="craft-export-inline-actions">
            <button
              type="button"
              className="ce-btn"
              disabled={running || space.snapshots.length === 0}
              onClick={runVerification}
            >
              <ShieldCheck size={14} aria-hidden="true" />
              核验原始备份
            </button>
          </div>
          {purpose === "原始恢复" && verification?.valid && <button type="button" className="ce-btn ce-primary"
            onClick={() => setStatusMessage(`演示恢复完成 · 已将所选快照的正文、附件和原始清单另存至独立恢复目录。原快照与阅读库均保留。`)}>
            演示另存原始恢复包
          </button>}
          {verification && verification.spaceId === space.id && (
            <p
              role={verification.valid ? "status" : "alert"}
              style={{
                color: verification.valid
                  ? "var(--ce-ok)"
                  : "var(--ce-danger)",
              }}
            >
              {verification.message}
            </p>
          )}
        </section>

        {purpose === "个人阅读" && <section className="craft-export-artifact">
          <div className="craft-export-artifact-head">
            <span className="craft-export-artifact-title">
              <BookOpen size={16} aria-hidden="true" />
              Obsidian Markdown 副本（正常阅读库）
            </span>
            <span
              className="craft-export-pill"
              data-tone={normalVaultAvailable ? "ok" : "neutral"}
            >
              {normalVaultAvailable ? "已生成 · 可打开" : "未找到当前副本"}
            </span>
          </div>
          <p>
            {normalVaultAvailable
              ? `配置路径存在已生成的阅读库（生成时间：${space.vaultGeneratedLabel ?? "刚刚演示生成"}）。文件存在不等于完整性已核验。`
              : "当前配置路径未找到已生成的正常阅读库；不会把旧位置副本或有缺项副本当作当前正常阅读库。"}
          </p>
          <code className="craft-export-path">
            {activeNormalVaultPath ?? space.configuredVaultPath}
          </code>
          <p>
            重复导出只增量更新变更项，保留你在 Obsidian 中的本地修改，冲突内容另存为“Craft 更新”。
          </p>
          <div className="craft-export-inline-actions">
            <button
              type="button"
              className="ce-btn"
              disabled={running || !normalVaultAvailable}
              onClick={() =>
                setStatusMessage(
                  `演示：已向 Obsidian 发送打开请求（${activeNormalVaultPath}）。首次打开需在仓库管理器中选择该目录。`,
                )
              }
            >
              <ExternalLink size={14} aria-hidden="true" />
              打开正常阅读库
            </button>
            <button
              type="button"
              className="ce-btn"
              disabled={running || !normalVaultAvailable}
              onClick={() =>
                setStatusMessage(
                  `演示：已在文件管理器定位 ${activeNormalVaultPath}。`,
                )
              }
            >
              <FolderOpen size={14} aria-hidden="true" />
              显示文件夹
            </button>
          </div>
        </section>}
      </div>

      {purpose === "个人阅读" && <>
      <details className="craft-export-section"><summary>阅读目录与旧库升级</summary>
        <p>阅读导航和检索仅收录可读正文。内部材料、回收站及原始清单保留在恢复资料中。</p>
        <p>旧库首次升级时先核对上次清单。保留手工笔记和已修改文件，冲突版本另存为“Craft 更新”。无法识别的目录请选择新位置。</p>
      </details>
      <section className="craft-export-section" aria-label="选择导出方式与目标位置">
        <div className="craft-export-section-head">
          <h4>导出方式与目标位置（防误写保护）</h4>
          <small>
            不同用途相互隔离，均不回写 Craft 云端，也不改动自动备份计划
          </small>
        </div>

        <div
          className="craft-export-modes"
          role="group"
          aria-label="选择导出模式"
        >
          <button
            type="button"
            className="craft-export-mode-btn"
            aria-pressed={exportMode === "normal"}
            disabled={running}
            onClick={() => {
              setExportMode("normal");
              setOutcome(null);
            }}
          >
            <HardDrive size={14} aria-hidden="true" />
            完整备份并更新正常阅读库
          </button>
          <button
            type="button"
            className="craft-export-mode-btn"
            aria-pressed={exportMode === "partial-copy"}
            disabled={running || space.attempts.length === 0}
            onClick={() => {
              setExportMode("partial-copy");
              setOutcome(null);
            }}
          >
            <FileWarning size={14} aria-hidden="true" />
            生成独立阅读副本（有缺项）
          </button>
          <button
            type="button"
            className="craft-export-mode-btn"
            aria-pressed={exportMode === "offline-restore"}
            disabled={running || space.snapshots.length === 0}
            onClick={() => {
              setExportMode("offline-restore");
              setOutcome(null);
            }}
          >
            <Archive size={14} aria-hidden="true" />
            从本地恢复点另存（离线）
          </button>
        </div>

        <div className="craft-export-fields">
          <div className="craft-export-field">
            <label htmlFor={`ce-target-preset-${mode}`}>
              目标父目录（体验防误写规则）
            </label>
            <div className="craft-export-select-wrap">
              <select
                id={`ce-target-preset-${mode}`}
                disabled={running}
                value={presetId}
                onChange={(e) => {
                  setPresetId(e.target.value as TargetPresetId);
                  setOutcome(null);
                }}
              >
                {TARGET_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={15}
                className="craft-export-select-chevron"
                aria-hidden="true"
              />
            </div>
          </div>

          {presetId === "custom-independent" ? (
            <div className="craft-export-field">
              <label htmlFor={`ce-custom-path-${mode}`}>示例自定义路径</label>
              <input
                id={`ce-custom-path-${mode}`}
                className="craft-export-input"
                value={customPath}
                disabled={running}
                onChange={(e) => {
                  setCustomPath(e.target.value);
                  setOutcome(null);
                }}
                placeholder="输入位于 Hub 数据目录之外的示例路径"
              />
            </div>
          ) : exportMode === "offline-restore" && space.snapshots.length > 0 ? (
            <div className="craft-export-field">
              <label htmlFor={`ce-snapshot-${mode}`}>选择本地完整恢复点</label>
              <div className="craft-export-select-wrap">
                <select
                  id={`ce-snapshot-${mode}`}
                  disabled={running}
                  value={selectedSnapshotId}
                  onChange={(e) => {
                    setSelectedSnapshotId(e.target.value);
                    setOutcome(null);
                  }}
                >
                  {space.snapshots.map((snap) => (
                    <option key={snap.id} value={snap.id}>
                      {snap.startedLabel} · {snap.documents} 页 /{" "}
                      {snap.attachments} 附件
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={15}
                  className="craft-export-select-chevron"
                  aria-hidden="true"
                />
              </div>
            </div>
          ) : (
            <div className="craft-export-field">
              <label>来源依据</label>
              <code className="craft-export-path">
                {exportMode === "partial-copy" && space.attempts[0]
                  ? `未完成采集 ${space.attempts[0].id}（${space.attempts[0].documents} 页 / ${space.attempts[0].missingAttachments} 件缺项）`
                  : space.snapshots[0]
                    ? `完整恢复点 ${space.snapshots[0].id}（已校验）`
                    : "需先完成全量采集与哈希核验"}
              </code>
            </div>
          )}
        </div>

        <div
          className="craft-export-guard"
          data-tone={validation.tone}
          role={validation.allowed ? "status" : "alert"}
        >
          {validation.allowed ? (
            <ShieldCheck size={16} aria-hidden="true" />
          ) : (
            <ShieldAlert size={16} aria-hidden="true" />
          )}
          <div>
            <strong>
              {validation.allowed
                ? "目标独立且通过防误写检查"
                : "防误写保护已拦截此路径"}
            </strong>
            <span>{validation.reason}</span>
            {validation.resolvedPath && (
              <code>输出目录：{validation.resolvedPath}</code>
            )}
          </div>
        </div>

        <div className="craft-export-run-bar">
          <span className="craft-export-run-note">
            {exportMode === "partial-copy"
              ? "将生成带明确缺项标记的独立目录，正常阅读库与自动备份设置保持不变。"
              : exportMode === "offline-restore"
                ? "无需联网，仅读取已核验的本地恢复点，另存为独立 Obsidian 副本。"
                : "全量核验通过后才会更新正常阅读库；采集若存在缺项将中止发布并保留原有文件。"}
          </span>
          <div className="craft-export-btn-row">
            <button
              type="button"
              className="ce-btn ce-primary"
              disabled={running}
              onClick={startExport}
            >
              {running ? (
                <>
                  <LoaderCircle
                    size={15}
                    className="craft-export-spin"
                    aria-hidden="true"
                  />
                  正在执行…
                </>
              ) : exportMode === "partial-copy" ? (
                "生成独立阅读副本（有缺项）"
              ) : exportMode === "offline-restore" ? (
                "离线生成 Obsidian 副本"
              ) : normalVaultAvailable ? (
                "核验并更新 Obsidian 阅读库"
              ) : (
                "首次生成 Obsidian 阅读库"
              )}
            </button>
          </div>
        </div>
      </section>

      {running && progress && (
        <section
          className="craft-export-progress"
          role="status"
          aria-live="polite"
          aria-label="导出实时进展"
        >
          <div className="craft-export-progress-top">
            <span>
              <LoaderCircle
                size={15}
                className="craft-export-spin"
                aria-hidden="true"
              />
              {EXPORT_PHASES[progress.stepIndex]?.label ?? "正在处理"}
            </span>
            <span className="craft-export-progress-count">
              步骤 {progress.stepIndex + 1} / {EXPORT_PHASES.length} ·{" "}
              {progress.completed} / {Math.max(progress.total, 1)}
            </span>
          </div>
          <div className="craft-export-bar" aria-hidden="true">
            <span
              style={{
                width: `${Math.round(((progress.stepIndex + 1) / EXPORT_PHASES.length) * 100)}%`,
              }}
            />
          </div>
          <p style={{ margin: 0, fontSize: "12px", color: "var(--muted)" }}>
            {progress.current}
          </p>
          <ol className="craft-export-steps">
            {EXPORT_PHASES.map((step, index) => {
              const state =
                index < progress.stepIndex
                  ? "done"
                  : index === progress.stepIndex
                    ? "active"
                    : "pending";
              return (
                <li key={step.id} data-state={state}>
                  {state === "done" ? (
                    <CheckCircle2 size={13} aria-hidden="true" />
                  ) : (
                    <span aria-hidden="true">·</span>
                  )}
                  <span>{step.label}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {outcome && (
        <section
          className="craft-export-result"
          data-kind={outcome.kind}
          role={outcome.kind === "blocked" ? "alert" : "status"}
          aria-label="本次导出结果"
        >
          <div className="craft-export-result-head">
            <div className="craft-export-result-title">
              {outcome.kind === "complete" ? (
                <CheckCircle2
                  size={18}
                  style={{ color: "var(--ce-ok)", flexShrink: 0, marginTop: 2 }}
                  aria-hidden="true"
                />
              ) : outcome.kind === "partial" ? (
                <AlertTriangle
                  size={18}
                  style={{
                    color: "var(--ce-warn)",
                    flexShrink: 0,
                    marginTop: 2,
                  }}
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert
                  size={18}
                  style={{
                    color: "var(--ce-danger)",
                    flexShrink: 0,
                    marginTop: 2,
                  }}
                  aria-hidden="true"
                />
              )}
              <div>
                <strong>{outcome.title}</strong>
                <p>{outcome.summary}</p>
              </div>
            </div>

            {outcome.kind !== "blocked" && (
              <div className="craft-export-btn-row">
                <button
                  type="button"
                  className="ce-btn ce-primary"
                  onClick={() =>
                    setStatusMessage(
                      `演示：已打开 Obsidian 仓库管理器。首次打开，请选「打开本地仓库」，再选择 ${outcome.destination}。`,
                    )
                  }
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  {outcome.backupComplete
                    ? "在 Obsidian 中打开"
                    : "打开阅读副本（有缺项）"}
                </button>
                <button
                  type="button"
                  className="ce-btn"
                  onClick={() =>
                    setStatusMessage(
                      `演示：已定位副本文件夹 ${outcome.destination}。`,
                    )
                  }
                >
                  <FolderOpen size={14} aria-hidden="true" />
                  显示文件夹
                </button>
                {outcome.issues.length > 0 && (
                  <button
                    type="button"
                    className="ce-btn"
                    aria-expanded={showReport}
                    onClick={() => setShowReport((v) => !v)}
                  >
                    {showReport ? "收起缺项报告" : "查看缺项说明"}
                  </button>
                )}
              </div>
            )}
          </div>

          {outcome.destination && (
            <code className="craft-export-path">{outcome.destination}</code>
          )}

          {outcome.kind !== "blocked" && (
            <dl className="craft-export-metrics">
              <div>
                <dt>已写出 / 跳过页面</dt>
                <dd>
                  {outcome.exportedDocuments} / {outcome.skippedDocuments} 篇
                </dd>
              </div>
              <div>
                <dt>可用 / 不可用附件</dt>
                <dd>
                  {outcome.exportedAttachments} / {outcome.failedAttachments} 件
                </dd>
              </div>
              <div>
                <dt>本地修改保护</dt>
                <dd>{outcome.conflicts} 处另存“Craft 更新”</dd>
              </div>
              <div>
                <dt>完整性口径</dt>
                <dd>
                  {outcome.backupComplete ? "完整恢复点" : "非完整备份"}
                </dd>
              </div>
            </dl>
          )}

          {(showReport || outcome.kind === "blocked") &&
            outcome.issues.length > 0 && (
              <div className="craft-export-issues">
                <strong style={{ fontSize: "13px" }}>
                  缺项与核对明细（共 {outcome.issues.length} 条）
                </strong>
                <ul>
                  {outcome.issues.map((issue, idx) => (
                    <li key={idx}>
                      <strong>{issue.page}</strong>
                      <span>{issue.detail}</span>
                      <span>{issue.kind === "unresolved-link" ? "按原页面核对目标，再重新生成副本。" : issue.kind === "missing-attachment" ? "从原页补取附件，重新采集后核验。" : "检查原件并重新采集，保留上次完整恢复点。"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
        </section>
      )}

      </>}
      </>}
      {statusMessage && (
        <p className="craft-export-status-line" role="status">
          {statusMessage}
        </p>
      )}

      <p className="craft-export-boundaries">
        边界说明：导出清单 v7 保留原始文档身份、哈希与生成时间；集合导出为静态正文与原始数据，白板需 Excalidraw 插件查看，不宣称完整还原 Craft 交互布局。重复生成始终保护你的本地编辑。
      </p>
    </div>
  );

  if (mode === "page") return workbench;

  return (
    <details
      className="craft-export-modal-disclosure craft-reading-export"
      open
    >
      <summary>
        <span>
          <BookOpen size={16} aria-hidden="true" />
          Craft 导出 Obsidian（备份与阅读副本）
        </span>
        <small>选空间 · 防误写 · 进展与缺项演示</small>
      </summary>
      <div style={{ paddingTop: "12px" }}>{workbench}</div>
    </details>
  );
}
