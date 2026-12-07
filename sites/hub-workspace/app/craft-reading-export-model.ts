export type ExportPhase = "capture" | "preparing" | "documents" | "attachments" | "completed";

export type CraftExportMode = "normal" | "partial-copy" | "offline-restore";

export type SampleSpaceId = "notes-complete" | "archive-partial" | "studio-first-run";

export type TargetPresetId =
  | "independent-vault"
  | "custom-independent"
  | "guard-hub-data"
  | "guard-raw-backup"
  | "guard-unmanaged";

export interface SampleAttempt {
  id: string;
  startedLabel: string;
  documents: number;
  availableAttachments: number;
  missingAttachments: number;
  unresolvedLinks: number;
  issues: {
    kind: "missing-attachment" | "corrupt-file" | "unresolved-link";
    page: string;
    detail: string;
  }[];
}

export interface SampleSnapshot {
  id: string;
  startedLabel: string;
  documents: number;
  attachments: number;
  checkedObjects: number;
  externalReferences: number;
  corruptedDemo?: boolean;
}

export interface SampleCraftSpace {
  id: SampleSpaceId;
  name: string;
  summary: string;
  stateTag: "完整可打开" | "仅未完成采集" | "首次生成 / 库缺失";
  stateTone: "ok" | "warn" | "neutral";
  documentCount: number;
  attachmentCount: number;
  rawBackupRoot: string;
  configuredVaultName: string;
  configuredVaultPath: string;
  vaultExists: boolean;
  vaultGeneratedLabel: string | null;
  lastCaptureLabel: string;
  lastCaptureStatus: "complete" | "partial" | "none";
  lastCompleteLabel: string | null;
  lastError: string | null;
  intervalMinutes: number;
  replicaPath: string | null;
  snapshots: SampleSnapshot[];
  attempts: SampleAttempt[];
}

export interface TargetValidation {
  allowed: boolean;
  tone: "ok" | "blocked";
  resolvedPath: string;
  reason: string;
}

export interface ExportProgressState {
  mode: CraftExportMode;
  phase: ExportPhase;
  stepIndex: number;
  completed: number;
  total: number;
  current: string;
}

export interface ExportOutcome {
  kind: "complete" | "partial" | "blocked";
  mode: CraftExportMode;
  spaceId: SampleSpaceId;
  spaceName: string;
  title: string;
  summary: string;
  destination: string;
  backupComplete: boolean;
  snapshotOrAttemptId: string;
  exportedDocuments: number;
  skippedDocuments: number;
  exportedAttachments: number;
  failedAttachments: number;
  conflicts: number;
  unresolvedLinks: number;
  externalReferences: number;
  normalVaultUntouched: boolean;
  autoBackupUntouched: boolean;
  issues: SampleAttempt["issues"];
}

export interface RawVerificationResult {
  spaceId: SampleSpaceId;
  snapshotId: string;
  valid: boolean;
  checkedObjects: number;
  message: string;
}

export const EXPORT_PHASES: { id: ExportPhase; label: string }[] = [
  { id: "capture", label: "核验原始对象" },
  { id: "preparing", label: "防误写与目录检查" },
  { id: "attachments", label: "整理离线附件" },
  { id: "documents", label: "生成 Markdown 与双链" },
];

export const TARGET_PRESETS: {
  id: TargetPresetId;
  label: string;
  path: string;
  hint: string;
  safe: boolean;
}[] = [
  {
    id: "independent-vault",
    label: "独立 Obsidian 副本目录（推荐）",
    path: "示例位置 / Obsidian 副本",
    hint: "位于 Hub 数据目录与原始备份之外，按空间创建独立子目录。",
    safe: true,
  },
  {
    id: "custom-independent",
    label: "自定义独立位置",
    path: "示例位置 / 个人归档 / 阅读库",
    hint: "手动输入外部路径，运行前仍会执行防误写校验。",
    safe: true,
  },
  {
    id: "guard-hub-data",
    label: "演示拦截：Hub 数据目录内",
    path: "示例位置 / Hub 数据目录 / external-sources",
    hint: "用于演示防误写：不允许将独立副本写入 Hub 内部数据目录。",
    safe: false,
  },
  {
    id: "guard-raw-backup",
    label: "演示拦截：Craft 原始备份目录",
    path: "示例位置 / Craft 原始备份 / 示例空间 - 备份",
    hint: "用于演示防误写：不能覆盖含 archive.json 的原始核验归档。",
    safe: false,
  },
  {
    id: "guard-unmanaged",
    label: "演示拦截：已有普通文件夹（非受管）",
    path: "示例位置 / 我的工作文档（非受管目录）",
    hint: "用于演示防误写：无本空间清单标识的非空目录不会被接管或覆盖。",
    safe: false,
  },
];

export const SAMPLE_CRAFT_SPACES: SampleCraftSpace[] = [
  {
    id: "notes-complete",
    name: "示例空间 · 研发手记",
    summary: "完整恢复点已核验，正常阅读库存在，可直接打开或增量更新并保留本地修改。",
    stateTag: "完整可打开",
    stateTone: "ok",
    documentCount: 42,
    attachmentCount: 118,
    rawBackupRoot: "示例位置 / Hub 数据目录 / external-sources / 研发手记 - 备份",
    configuredVaultName: "研发手记 - Craft",
    configuredVaultPath: "示例位置 / Obsidian 副本 / 研发手记 - Craft",
    vaultExists: true,
    vaultGeneratedLabel: "11 月 28 日 18:40",
    lastCaptureLabel: "11 月 28 日 18:38",
    lastCaptureStatus: "complete",
    lastCompleteLabel: "11 月 28 日 18:40",
    lastError: null,
    intervalMinutes: 1440,
    replicaPath: "示例外置盘 / Craft 第二份备份",
    snapshots: [
      {
        id: "snap-demo-20261128",
        startedLabel: "11 月 28 日 18:38",
        documents: 42,
        attachments: 118,
        checkedObjects: 160,
        externalReferences: 2,
      },
      {
        id: "snap-demo-20261121",
        startedLabel: "11 月 21 日 09:15",
        documents: 39,
        attachments: 109,
        checkedObjects: 148,
        externalReferences: 1,
      },
    ],
    attempts: [],
  },
  {
    id: "archive-partial",
    name: "示例空间 · 项目归档",
    summary: "最近一次采集因源端附件不可用未通过完整校验；正常阅读库尚未生成，可输出独立缺项阅读副本。",
    stateTag: "仅未完成采集",
    stateTone: "warn",
    documentCount: 64,
    attachmentCount: 196,
    rawBackupRoot: "示例位置 / Hub 数据目录 / external-sources / 项目归档 - 备份",
    configuredVaultName: "项目归档 - Craft",
    configuredVaultPath: "示例位置 / Obsidian 副本 / 项目归档 - Craft",
    vaultExists: false,
    vaultGeneratedLabel: null,
    lastCaptureLabel: "11 月 27 日 21:12",
    lastCaptureStatus: "partial",
    lastCompleteLabel: null,
    lastError: "最近采集有 5 项待核对记录（4 件源端附件不可用、1 件图片损坏），未发布完整恢复点，已有文件未改动。",
    intervalMinutes: 360,
    replicaPath: null,
    snapshots: [],
    attempts: [
      {
        id: "attempt-demo-20261127",
        startedLabel: "11 月 27 日 21:12",
        documents: 64,
        availableAttachments: 191,
        missingAttachments: 5,
        unresolvedLinks: 3,
        issues: [
          {
            kind: "missing-attachment",
            page: "架构评审 / 2026-Q4 方案.md",
            detail: "3 件附件源端返回 HTTP 404，正文附近已标记离线不可用",
          },
          {
            kind: "corrupt-file",
            page: "原型记录 / 交互草图.md",
            detail: "1 件 JPEG 原件校验损坏，未写入附件目录",
          },
          {
            kind: "missing-attachment",
            page: "会议纪要 / 11-24 同步.md",
            detail: "1 件空白原件（0 字节），已列入导出报告供追溯",
          },
          {
            kind: "unresolved-link",
            page: "项目索引.md",
            detail: "3 处未解析本地引用已原样保留并报告，未猜测同名页或创建空笔记",
          },
        ],
      },
    ],
  },
  {
    id: "studio-first-run",
    name: "示例空间 · 个人资料",
    summary: "保留 11 月 18 日的完整恢复点，但当前配置路径下的正常阅读库已移动或未生成，需重新生成或另存独立副本。",
    stateTag: "首次生成 / 库缺失",
    stateTone: "neutral",
    documentCount: 28,
    attachmentCount: 54,
    rawBackupRoot: "示例位置 / Hub 数据目录 / external-sources / 个人资料 - 备份",
    configuredVaultName: "个人资料 - Craft",
    configuredVaultPath: "示例位置 / Obsidian 副本 / 个人资料 - Craft",
    vaultExists: false,
    vaultGeneratedLabel: null,
    lastCaptureLabel: "11 月 18 日 14:20",
    lastCaptureStatus: "complete",
    lastCompleteLabel: "11 月 18 日 14:22",
    lastError: null,
    intervalMinutes: 0,
    replicaPath: null,
    snapshots: [
      {
        id: "snap-demo-20261118",
        startedLabel: "11 月 18 日 14:20",
        documents: 28,
        attachments: 54,
        checkedObjects: 82,
        externalReferences: 1,
      },
      {
        id: "snap-demo-20261105-corrupt",
        startedLabel: "11 月 05 日 10:05（演示损坏核验）",
        documents: 24,
        attachments: 49,
        checkedObjects: 73,
        externalReferences: 0,
        corruptedDemo: true,
      },
    ],
    attempts: [],
  },
];

export function defaultModeForSpace(space: SampleCraftSpace): CraftExportMode {
  if (space.snapshots.length === 0 && space.attempts.length > 0) return "partial-copy";
  return "normal";
}

export function validateExportTarget(
  space: SampleCraftSpace,
  mode: CraftExportMode,
  presetId: TargetPresetId,
  customPath: string,
): TargetValidation {
  const preset = TARGET_PRESETS.find((item) => item.id === presetId) ?? TARGET_PRESETS[0];
  const basePath = (presetId === "custom-independent" ? customPath : preset.path).trim();

  if (!basePath) {
    return {
      allowed: false,
      tone: "blocked",
      resolvedPath: "",
      reason: "请先选择或填写一个位于 Hub 数据目录之外的目标文件夹。",
    };
  }

  const normalized = basePath.replaceAll("\\", "/").toLowerCase();
  if (
    presetId === "guard-hub-data" ||
    normalized.includes("hub 数据目录") ||
    normalized.includes("external-sources")
  ) {
    return {
      allowed: false,
      tone: "blocked",
      resolvedPath: basePath,
      reason: "已拦截：目标位于 Hub 数据目录内。独立 Obsidian 副本必须存放在 Hub 数据目录之外，防止混入运行数据。",
    };
  }

  if (
    presetId === "guard-raw-backup" ||
    normalized.includes("原始备份") ||
    normalized.endsWith("- 备份") ||
    normalized.includes("/objects")
  ) {
    return {
      allowed: false,
      tone: "blocked",
      resolvedPath: basePath,
      reason: "已拦截：不能覆盖 Craft 原始备份目录。原始对象归档（archive.json / objects）与 Markdown 副本必须分离。",
    };
  }

  if (presetId === "guard-unmanaged" || normalized.includes("非受管")) {
    return {
      allowed: false,
      tone: "blocked",
      resolvedPath: basePath,
      reason: "已拦截：目标文件夹已存在且缺少本空间 .hub-export/manifest.json 标识，为防误写拒绝接管。",
    };
  }

  const suffix =
    mode === "partial-copy"
      ? `${space.configuredVaultName} - 阅读副本（有缺项）`
      : mode === "offline-restore"
        ? `${space.configuredVaultName} - 离线副本`
        : space.configuredVaultName;

  const trimmed = basePath.replace(/[/\\]+$/, "");
  const resolvedPath = `${trimmed} / ${suffix}`;
  return {
    allowed: true,
    tone: "ok",
    resolvedPath,
    reason:
      mode === "partial-copy"
        ? "独立子目录校验通过：不会覆盖正常阅读库，也不会改动自动备份设置。"
        : "目标路径校验通过：独立于原始备份目录，重复导出时保留本地修改（冲突另存为“Craft 更新”）。",
  };
}

export function buildProgressSteps(
  space: SampleCraftSpace,
  mode: CraftExportMode,
): ExportProgressState[] {
  const totalDocs = space.documentCount;
  const totalAssets = space.attachmentCount;
  if (mode === "partial-copy") {
    const attempt = space.attempts[0];
    const available = attempt?.availableAttachments ?? Math.max(totalAssets - 4, 0);
    return [
      {
        mode,
        phase: "capture",
        stepIndex: 0,
        completed: 1,
        total: 1,
        current: `读取未完成采集 ${attempt?.id ?? "attempt-demo"}（不联网、不发布恢复点）`,
      },
      {
        mode,
        phase: "preparing",
        stepIndex: 1,
        completed: 1,
        total: 1,
        current: "确认独立子目录与清单 v7 标识，隔离正常阅读库",
      },
      {
        mode,
        phase: "attachments",
        stepIndex: 2,
        completed: available,
        total: totalAssets,
        current: `已复制 ${available} 件可校验原件并建立映射，记录 ${attempt?.missingAttachments ?? 0} 件不可用附件`,
      },
      {
        mode,
        phase: "documents",
        stepIndex: 3,
        completed: totalDocs,
        total: totalDocs,
        current: `已写出 ${totalDocs} / ${totalDocs} 篇正文，缺失附件在正文旁标明离线不可用`,
      },
    ];
  }

  if (mode === "offline-restore") {
    const snap = space.snapshots[0];
    return [
      {
        mode,
        phase: "capture",
        stepIndex: 0,
        completed: snap?.checkedObjects ?? totalDocs + totalAssets,
        total: snap?.checkedObjects ?? totalDocs + totalAssets,
        current: `离线校验本地恢复点 ${snap?.id ?? "archive.json"} 原始对象哈希`,
      },
      {
        mode,
        phase: "preparing",
        stepIndex: 1,
        completed: 1,
        total: 1,
        current: "检查独立目标目录，写入 .obsidian 配置与导出清单 v7",
      },
      {
        mode,
        phase: "attachments",
        stepIndex: 2,
        completed: totalAssets,
        total: totalAssets,
        current: `已核对 ${totalAssets} 件原始附件并写入 attachments/ 映射`,
      },
      {
        mode,
        phase: "documents",
        stepIndex: 3,
        completed: totalDocs,
        total: totalDocs,
        current: `从本地恢复点生成 ${totalDocs} 篇 Markdown 与相对双链`,
      },
    ];
  }

  return [
    {
      mode,
      phase: "capture",
      stepIndex: 0,
      completed: totalDocs,
      total: totalDocs,
      current: "采集最新 Craft 文档结构并逐项核验原始附件哈希",
    },
    {
      mode,
      phase: "preparing",
      stepIndex: 1,
      completed: 1,
      total: 1,
      current: "核对目标 Vault 标识（.hub-export/manifest.json）并保护本地编辑",
    },
    {
      mode,
      phase: "attachments",
      stepIndex: 2,
      completed: totalAssets,
      total: totalAssets,
      current: `核验 ${totalAssets} 件附件并建立本地路径映射`,
    },
    {
      mode,
      phase: "documents",
      stepIndex: 3,
      completed: totalDocs,
      total: totalDocs,
      current: `导出 ${totalDocs} 篇 Markdown 与双链（跳过未变化页面，冲突另存为 Craft 更新）`,
    },
  ];
}

export function buildExportOutcome(
  space: SampleCraftSpace,
  mode: CraftExportMode,
  validation: TargetValidation,
  snapshotId?: string,
): ExportOutcome {
  if (!validation.allowed) {
    return {
      kind: "blocked",
      mode,
      spaceId: space.id,
      spaceName: space.name,
      title: "已阻止写入：目标路径未通过防误写校验",
      summary: validation.reason,
      destination: validation.resolvedPath,
      backupComplete: false,
      snapshotOrAttemptId: "",
      exportedDocuments: 0,
      skippedDocuments: 0,
      exportedAttachments: 0,
      failedAttachments: 0,
      conflicts: 0,
      unresolvedLinks: 0,
      externalReferences: 0,
      normalVaultUntouched: true,
      autoBackupUntouched: true,
      issues: [],
    };
  }

  if (mode === "normal" && space.lastCaptureStatus === "partial") {
    const attempt = space.attempts[0];
    return {
      kind: "blocked",
      mode,
      spaceId: space.id,
      spaceName: space.name,
      title: "完整备份未通过校验，未更新正常阅读库",
      summary:
        "采集存在不可用原附件，按严格门槛未发布新恢复点，也未改动已有正常阅读库。如需先离线阅读已有正文，请切换到「生成独立阅读副本（有缺项）」。",
      destination: space.configuredVaultPath,
      backupComplete: false,
      snapshotOrAttemptId: attempt?.id ?? "attempt-demo",
      exportedDocuments: 0,
      skippedDocuments: 0,
      exportedAttachments: 0,
      failedAttachments: attempt?.missingAttachments ?? 5,
      conflicts: 0,
      unresolvedLinks: attempt?.unresolvedLinks ?? 0,
      externalReferences: 0,
      normalVaultUntouched: true,
      autoBackupUntouched: true,
      issues: attempt?.issues ?? [],
    };
  }

  if (mode === "partial-copy") {
    const attempt = space.attempts[0];
    return {
      kind: "partial",
      mode,
      spaceId: space.id,
      spaceName: space.name,
      title: "独立阅读副本已生成（有缺项 · 不是完整备份）",
      summary:
        "仅从本地可校验的正文和可用原件生成到独立子目录。正常阅读库、完整恢复点状态与自动备份设置均未改变。",
      destination: validation.resolvedPath,
      backupComplete: false,
      snapshotOrAttemptId: attempt?.id ?? "attempt-demo",
      exportedDocuments: attempt?.documents ?? space.documentCount,
      skippedDocuments: 0,
      exportedAttachments: attempt?.availableAttachments ?? 0,
      failedAttachments: attempt?.missingAttachments ?? 0,
      conflicts: 1,
      unresolvedLinks: attempt?.unresolvedLinks ?? 0,
      externalReferences: 1,
      normalVaultUntouched: true,
      autoBackupUntouched: true,
      issues: attempt?.issues ?? [],
    };
  }

  const snap =
    space.snapshots.find((item) => item.id === snapshotId) ?? space.snapshots[0];
  if (snap?.corruptedDemo) {
    return {
      kind: "blocked",
      mode,
      spaceId: space.id,
      spaceName: space.name,
      title: "恢复点原始对象校验失败，已停止生成",
      summary: `恢复点 ${snap.id} 存在 1 件原始附件哈希不一致，未写入目标目录，已有文件未改动。`,
      destination: validation.resolvedPath,
      backupComplete: false,
      snapshotOrAttemptId: snap.id,
      exportedDocuments: 0,
      skippedDocuments: 0,
      exportedAttachments: 0,
      failedAttachments: 1,
      conflicts: 0,
      unresolvedLinks: 0,
      externalReferences: 0,
      normalVaultUntouched: true,
      autoBackupUntouched: true,
      issues: [
        {
          kind: "corrupt-file",
          page: "原始对象存储 / objects",
          detail: "附件原件 SHA-256 与清单不一致，已阻止导出以免输出损坏副本",
        },
      ],
    };
  }

  const unchanged = mode === "normal" && space.vaultExists ? Math.max(space.documentCount - 6, 0) : 0;
  const exportedDocs = space.documentCount - unchanged;
  const conflicts = mode === "normal" && space.vaultExists ? 1 : 0;

  return {
    kind: "complete",
    mode,
    spaceId: space.id,
    spaceName: space.name,
    title:
      mode === "offline-restore"
        ? "已从本地恢复点生成 Obsidian 副本（完整）"
        : "完整备份已核验，Obsidian 阅读库已更新",
    summary:
      mode === "offline-restore"
        ? "全程离线读取已核验的本地恢复点生成独立副本，未连接 Craft，自动备份设置未改变。"
        : "全部原始正文与附件哈希核验通过。已有本地修改已保留，冲突内容另存为“Craft 更新”。",
    destination: validation.resolvedPath,
    backupComplete: true,
    snapshotOrAttemptId: snap?.id ?? "snap-demo-latest",
    exportedDocuments: exportedDocs,
    skippedDocuments: unchanged,
    exportedAttachments: space.attachmentCount,
    failedAttachments: 0,
    conflicts,
    unresolvedLinks: 0,
    externalReferences: snap?.externalReferences ?? 0,
    normalVaultUntouched: mode === "offline-restore",
    autoBackupUntouched: true,
    issues: [],
  };
}

export function verifySampleSnapshot(
  space: SampleCraftSpace,
  snapshotId: string,
): RawVerificationResult {
  const snap =
    space.snapshots.find((item) => item.id === snapshotId) ?? space.snapshots[0];
  if (!snap) {
    return {
      spaceId: space.id,
      snapshotId: "",
      valid: false,
      checkedObjects: 0,
      message: "当前空间尚无完整恢复点可核验。",
    };
  }
  if (snap.corruptedDemo) {
    return {
      spaceId: space.id,
      snapshotId: snap.id,
      valid: false,
      checkedObjects: snap.checkedObjects,
      message: `核验失败：在 ${snap.checkedObjects} 个原始对象中发现 1 件附件原件哈希损坏。`,
    };
  }
  return {
    spaceId: space.id,
    snapshotId: snap.id,
    valid: true,
    checkedObjects: snap.checkedObjects,
    message: `核验通过：${snap.checkedObjects} 个原始文档与附件对象完整，可离线生成 Obsidian 副本。`,
  };
}
