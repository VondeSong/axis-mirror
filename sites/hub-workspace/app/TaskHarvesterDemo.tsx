"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Hourglass,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  memoryScopeLabel,
  selectScopedMemoryForBatch,
  type MemoryScope,
  type MemoryUse,
} from "./assistant-memory";
import { useAssistantMemory } from "./AssistantMemory";
import type { AnalysisMemory, AnalysisTask } from "./task-analysis-model";

type DemoSourceLibrary = {
  id: string;
  provider: "feishu" | "craft" | "obsidian";
  providerLabel: string;
  name: string;
  docCount: number;
  chunkCount: number;
  lastSync: string;
  defaultEnabled: boolean;
};

type DemoClue = {
  id: string;
  sourceId: string;
  sourceLabel: string;
  docTitle: string;
  chunkBadge: string;
  scope: MemoryScope;
  verdict: "action" | "wait" | "resolve-wait" | "dedupe";
  title: string;
  reason: string;
  quote: string;
  waitWho?: string;
  waitWhat?: string;
  nextStepText?: string;
  relatedTaskTitle?: string;
  skippedNote?: string;
};

const SOURCE_PREFS_KEY = "hub-proto-harvester-sources-v1";

const DEMO_LIBRARIES: DemoSourceLibrary[] = [
  {
    id: "feishu-work",
    provider: "feishu",
    providerLabel: "飞书",
    name: "飞书工作知识库",
    docCount: 48,
    chunkCount: 54,
    lastSync: "23:15",
    defaultEnabled: true,
  },
  {
    id: "craft-proj",
    provider: "craft",
    providerLabel: "Craft",
    name: "Craft 项目工作空间",
    docCount: 36,
    chunkCount: 41,
    lastSync: "22:40",
    defaultEnabled: false,
  },
  {
    id: "obsidian-eng",
    provider: "obsidian",
    providerLabel: "Obsidian",
    name: "Obsidian 工程与阅读库",
    docCount: 206,
    chunkCount: 224,
    lastSync: "21:10",
    defaultEnabled: false,
  },
];

const DEMO_CLUES: DemoClue[] = [
  {
    id: "clue-thu-resolve",
    sourceId: "feishu-work",
    sourceLabel: "飞书 · T29 周会",
    docTitle: "T29 周会 · 2026-11-26 周会（顶部新增块）",
    chunkBadge: "@chunk:7f91c2a0 · 顶部倒序插段，旧 9 块 0ms 跳过",
    scope: "t29",
    verdict: "resolve-wait",
    title: "核对供应商新版报价运费",
    reason: "等待项已收到并提出下一步",
    quote: "报价收到了，明天我核一下运费。",
    waitWho: "供应商",
    waitWhat: "新版报价",
    nextStepText: "核对运费",
    relatedTaskTitle: "核对 T29 新版报价与运费",
  },
  {
    id: "clue-norm-action",
    sourceId: "feishu-work",
    sourceLabel: "飞书 · 报价与采购规范",
    docTitle: "报价与采购规范（统一 Skill 判别）",
    chunkBadge: "全文增量 · 规范文档中的本人行动",
    scope: "t29",
    verdict: "action",
    title: "周五核对这份报价单的税率",
    reason: "统一 Skill 区分本人核对动作与通用要求",
    quote: "周五我核对这份报价单的税率。",
    skippedNote: "同篇「所有报价单应注明税率」属通用规范条款，已自动跳过。",
  },
  {
    id: "clue-mid-wait",
    sourceId: "feishu-work",
    sourceLabel: "飞书 · T29 周会",
    docTitle: "T29 周会 · 第 5/10 块（中间补读）",
    chunkBadge: "@chunk:3b4e9012 · 长文中间改动精准补读",
    scope: "t29",
    verdict: "wait",
    title: "跟进华通明天补发耐温报告",
    reason: "结合 T29 长期记忆识别华通为密封件供应商且阻塞试装",
    quote: "等华通明天补发耐温报告，否则卡住试装。",
    waitWho: "华通",
    waitWhat: "耐温报告",
  },
  {
    id: "clue-journal-dedupe",
    sourceId: "journal",
    sourceLabel: "工作日志 · 2026-11-26",
    docTitle: "2026-11-26 速记日志",
    chunkBadge: "跨来源去重归并",
    scope: "t29",
    verdict: "dedupe",
    title: "跟进供应商新版报价进度",
    reason: "已有相同任务，建议追加日志出处不重复建任务",
    quote: "晚上复盘：记得把飞书周会里提的新版报价跟进记录同步核对。",
    relatedTaskTitle: "核对 T29 新版报价与运费",
  },
  {
    id: "clue-craft-hub",
    sourceId: "craft-proj",
    sourceLabel: "Craft · Hub 迭代周记",
    docTitle: "Hub 迭代周记",
    chunkBadge: "独立按 Hub 开发项目批次隔离扫描",
    scope: "hub",
    verdict: "action",
    title: "核对手机端基础对话里的共享记忆显示",
    reason: "结合 Hub 开发项目长期记忆提取的本人核对动作",
    quote: "移动端近期重点先收口基础对话，周五前核对手机端共享记忆的显示效果。",
  },
  {
    id: "clue-obs-photo",
    sourceId: "obsidian-eng",
    sourceLabel: "Obsidian · 试装复核清单",
    docTitle: "试装复核清单",
    chunkBadge: "显式复选框 + 语义提取",
    scope: "t29",
    verdict: "action",
    title: "补拍线束卡扣实车干涉照片",
    reason: "未完成个人检查项",
    quote: "- [ ] 补拍线束卡扣实车干涉照片",
  },
];

type DemoSourcePrefs = {
  includeJournals: boolean;
  disabledIds: string[];
  enabledIds: string[];
  lookbackDays: number;
};

const DEFAULT_PREFS: DemoSourcePrefs = {
  includeJournals: true,
  disabledIds: [],
  enabledIds: [],
  lookbackDays: 14,
};

const LOOKBACKS = [
  { days: 14, label: "近 14 天" },
  { days: 30, label: "近 30 天" },
  { days: 90, label: "近 90 天" },
  { days: 0, label: "全部历史" },
];

export default function TaskHarvesterDemo({
  tasks,
  analysisMemory,
  today,
}: {
  tasks: AnalysisTask[];
  analysisMemory: AnalysisMemory;
  today: string;
}) {
  const [open, setOpen] = useState(true);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [prefs, setPrefs] = useState<DemoSourcePrefs>(DEFAULT_PREFS);
  const [handled, setHandled] = useState<Record<string, string>>({});
  const [waitResolved, setWaitResolved] = useState(false);
  const [addedSteps, setAddedSteps] = useState<string[]>([]);
  const [contextOpen, setContextOpen] = useState(false);
  const [contextTab, setContextTab] = useState<"memory" | "progress">("memory");
  const [auditScope, setAuditScope] = useState<MemoryScope>("t29");
  const [scopeFilter, setScopeFilter] = useState<"all" | MemoryScope | "empty-archive">("all");
  const [showInactive, setShowInactive] = useState(false);
  const [showEmptyProjects, setShowEmptyProjects] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newScope, setNewScope] = useState<MemoryScope>("t29");
  const [newUse, setNewUse] = useState<MemoryUse>("relevant");
  const [scannedOpen, setScannedOpen] = useState(false);
  const [rescanNotice, setRescanNotice] = useState("");
  const [previewAppend, setPreviewAppend] = useState<{
    clue: DemoClue;
    mode: "resolve-wait" | "dedupe";
    targetTitle: string;
    targetList: string;
    before: string;
    appendText: string;
    after: string;
  } | null>(null);
  const [splitReceipt, setSplitReceipt] = useState<{
    clueTitle: string;
    localReceipt: string;
    remoteReceipt: string;
    remoteTone: "confirmed" | "cancelled" | "skipped";
  } | null>(null);
  const memory = useAssistantMemory(() => {});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SOURCE_PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DemoSourcePrefs>;
        setPrefs({ ...DEFAULT_PREFS, ...parsed });
      }
    } catch {
      /* ignore */
    }
  }, []);

  function updatePrefs(next: DemoSourcePrefs) {
    setPrefs(next);
    try {
      localStorage.setItem(SOURCE_PREFS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }

  function isLibEnabled(lib: DemoSourceLibrary) {
    return lib.defaultEnabled ? !prefs.disabledIds.includes(lib.id) : prefs.enabledIds.includes(lib.id);
  }

  function toggleLib(lib: DemoSourceLibrary) {
    const enabled = isLibEnabled(lib);
    if (lib.defaultEnabled) {
      const disabledIds = enabled
        ? [...new Set([...prefs.disabledIds, lib.id])]
        : prefs.disabledIds.filter((id) => id !== lib.id);
      updatePrefs({ ...prefs, disabledIds });
    } else {
      const enabledIds = enabled
        ? prefs.enabledIds.filter((id) => id !== lib.id)
        : [...new Set([...prefs.enabledIds, lib.id])];
      updatePrefs({ ...prefs, enabledIds });
    }
  }

  const enabledLibraries = useMemo(() => DEMO_LIBRARIES.filter(isLibEnabled), [prefs]);
  const enabledSourceIds = useMemo(() => {
    const set = new Set(enabledLibraries.map((lib) => lib.id));
    if (prefs.includeJournals) set.add("journal");
    return set;
  }, [enabledLibraries, prefs.includeJournals]);

  const visibleClues = useMemo(
    () => DEMO_CLUES.filter((clue) => enabledSourceIds.has(clue.sourceId) && !handled[clue.id]),
    [enabledSourceIds, handled],
  );

  const totalDocs = enabledLibraries.reduce((sum, lib) => sum + lib.docCount, 0);
  const totalChunks =
    enabledLibraries.reduce((sum, lib) => sum + lib.chunkCount, 0) + (prefs.includeJournals ? 12 : 0);
  const cursorPages = Math.max(1, Math.ceil(totalDocs / 40));

  const syncLineParts = [
    ...enabledLibraries.map((lib) => `${lib.name} 同步至 ${lib.lastSync}`),
    ...(prefs.includeJournals ? ["工作日志已启用"] : []),
  ];

  const auditMaterialText =
    auditScope === "t29"
      ? "T29 周会：报价收到了，明天我核一下运费。等华通明天补发耐温报告，否则卡住试装。整理工程资料时核对归档边界。"
      : auditScope === "hub"
        ? "Hub 迭代周记：移动端近期重点先收口基础对话，周五前核对手机端共享记忆的显示效果。"
        : "日常随记：下周三去现场复核夹具间隙，记得提前一天买车票。";

  const audit = useMemo(
    () => selectScopedMemoryForBatch(memory.state, auditScope, auditMaterialText),
    [memory.state, auditScope, auditMaterialText],
  );

  const activeEntries = useMemo(
    () => memory.state.entries.filter((entry) => entry.state === "active"),
    [memory.state.entries],
  );
  const inactiveCount = useMemo(
    () => memory.state.entries.filter((entry) => entry.state === "inactive").length,
    [memory.state.entries],
  );
  const visibleMemoryEntries = useMemo(
    () => memory.state.entries.filter((entry) => showInactive || entry.state !== "inactive"),
    [memory.state.entries, showInactive],
  );
  const filteredEntries = useMemo(() => {
    if (scopeFilter === "empty-archive") return [];
    return visibleMemoryEntries.filter((entry) => scopeFilter === "all" || entry.scope === scopeFilter);
  }, [visibleMemoryEntries, scopeFilter]);

  const openTasks = useMemo(() => tasks.filter((t) => t.status !== "done"), [tasks]);
  const waitingRows = useMemo(() => {
    const base = openTasks
      .filter((t) => t.status === "waiting" || Boolean(analysisMemory.waiting?.[t.id]))
      .map((t) => ({
        id: t.id,
        title: t.title,
        who: analysisMemory.waiting?.[t.id]?.person || "外部协同方",
        what: analysisMemory.waiting?.[t.id]?.reason || t.description || "等待外部条件满足",
        review: analysisMemory.waiting?.[t.id]?.reviewDate || "",
        resolved: false,
      }));
    return [
      {
        id: "demo-wait-quote",
        title: "核对 T29 新版报价与运费",
        who: "供应商",
        what: "新版报价",
        review: "2026-11-27",
        resolved: waitResolved,
      },
      ...base,
    ];
  }, [openTasks, analysisMemory.waiting, waitResolved]);

  function handleCreateMemory(event: FormEvent) {
    event.preventDefault();
    if (!newTitle.trim() || !newBody.trim()) return;
    const ok = memory.act(
      {
        type: "create",
        title: newTitle.trim(),
        body: newBody.trim(),
        scope: newScope,
        use: newUse,
        source: "示例：在行动捕手参考上下文中手动确认保存。",
      },
      `已记住 · ${memoryScopeLabel(newScope)}（示例）`,
    );
    if (ok) {
      setNewTitle("");
      setNewBody("");
      setCreating(false);
    }
  }

  return (
    <section className="tw-harvester-demo" aria-label="行动捕手增量阅读示例">
      <button
        type="button"
        className="tw-harvester-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="tw-harvester-toggle-left">
          <Sparkles size={14} aria-hidden="true" />
          <strong>
            行动捕手 · {visibleClues.length} 条新线索 · 已读 {totalChunks} 段
          </strong>
          <small>默认飞书+日志 · 内容哈希块级书签 · 只读不自动写入滴答</small>
        </span>
        <span className="tw-harvester-toggle-right">
          {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          {open ? "收起" : "展开处理"}
        </span>
      </button>

      {open && (
        <div className="tw-harvester-body">
          <div className="tw-harvester-status">
            <div className="tw-harvester-status-lines">
              <span className="tw-harvester-sync-line">
                来源同步：{syncLineParts.length ? syncLineParts.join(" · ") : "尚未勾选任何来源"}
              </span>
              <span>
                捕手已读完：已按内容哈希缓存 <strong>{totalChunks} 段</strong>
                {totalDocs > 0
                  ? `（${totalDocs} 篇文档 · ${cursorPages} 页游标无 40 篇截断，只读不自动写入滴答）`
                  : "（仅工作日志）"}
              </span>
            </div>
            <div className="tw-harvester-status-actions">
              <button
                type="button"
                className={`tw-harvester-ctx-btn${sourcesOpen ? " is-active" : ""}`}
                aria-expanded={sourcesOpen}
                onClick={() => setSourcesOpen((v) => !v)}
              >
                <SlidersHorizontal size={12} aria-hidden="true" />
                <span>读取范围 ({enabledLibraries.length + (prefs.includeJournals ? 1 : 0)})</span>
              </button>
              <button type="button" className="tw-harvester-ctx-btn" onClick={() => setContextOpen(true)}>
                <Brain size={12} aria-hidden="true" />
                <span>记忆与进展 ({activeEntries.length})</span>
              </button>
            </div>
          </div>

          {sourcesOpen && (
            <div className="tw-harvester-sources" aria-label="行动捕手读取范围设置">
              <div className="tw-harvester-sources-head">
                <strong>选择要读取的知识库与日志</strong>
                <small>默认选中飞书工作知识库与工作日志；关闭过的库下次打开仍保持关闭。</small>
              </div>
              <div className="tw-harvester-source-grid">
                <label className="tw-harvester-source-item">
                  <input
                    type="checkbox"
                    checked={prefs.includeJournals}
                    onChange={() => updatePrefs({ ...prefs, includeJournals: !prefs.includeJournals })}
                  />
                  <span>
                    <strong>工作日志</strong>
                    <small>默认开启 · 12 条速记与现场日志</small>
                  </span>
                </label>
                {DEMO_LIBRARIES.map((lib) => (
                  <label className="tw-harvester-source-item" key={lib.id}>
                    <input
                      type="checkbox"
                      checked={isLibEnabled(lib)}
                      onChange={() => toggleLib(lib)}
                    />
                    <span>
                      <strong>
                        {lib.name} <em>{lib.providerLabel}</em>
                      </strong>
                      <small>
                        {lib.docCount} 篇 · 同步至 {lib.lastSync}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
              <div className="tw-harvester-lookback" role="group" aria-label="补读时间范围">
                <span>补读范围：</span>
                {LOOKBACKS.map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    aria-pressed={prefs.lookbackDays === opt.days}
                    onClick={() => updatePrefs({ ...prefs, lookbackDays: opt.days })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {rescanNotice && (
            <p className="tw-harvester-feedback" role="status">
              {rescanNotice}
            </p>
          )}

          {splitReceipt && (
            <div className="tw-harvester-split-receipt" role="status" aria-label="行动捕手分开回执">
              <div className="tw-split-receipt-head">
                <strong>处理回执 · {splitReceipt.clueTitle}</strong>
                <button type="button" aria-label="关闭回执" onClick={() => setSplitReceipt(null)}>
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
              <div className="tw-split-receipt-rows">
                <div className="tw-receipt-row is-local">
                  <span>本地回执</span>
                  <p>{splitReceipt.localReceipt}</p>
                </div>
                <div className={`tw-receipt-row is-${splitReceipt.remoteTone}`}>
                  <span>滴答远端回执</span>
                  <p>{splitReceipt.remoteReceipt}</p>
                </div>
              </div>
            </div>
          )}

          <div className="tw-harvester-clues">
            {visibleClues.map((clue) => {
              const isPreviewing = previewAppend?.clue.id === clue.id;
              const openRemotePreview = (mode: "resolve-wait" | "dedupe") => {
                const targetTitle = clue.relatedTaskTitle || "核对 T29 新版报价与运费";
                const before =
                  "保留原滴答备注：收齐供应商新版报价并确认运费核算标准（示例原任务正文，追加时绝不覆盖）。";
                const appendText =
                  mode === "resolve-wait"
                    ? `${clue.sourceLabel}\n${clue.quote}\n（已收到「${clue.waitWhat}」，下一步：${clue.nextStepText}）`
                    : `${clue.sourceLabel}\n${clue.quote}`;
                const after = `${before}\n\n---\nHub 建议\n${appendText}`;
                setPreviewAppend({
                  clue,
                  mode,
                  targetTitle,
                  targetList: "线束项目（滴答示例）",
                  before,
                  appendText,
                  after,
                });
                setRescanNotice("");
              };
              const commitRemoteAppend = (writeRemote: boolean) => {
                if (!previewAppend) return;
                if (previewAppend.mode === "resolve-wait") {
                  setWaitResolved(true);
                  if (clue.nextStepText) {
                    setAddedSteps((prev) =>
                      prev.includes(clue.nextStepText!) ? prev : [...prev, clue.nextStepText!],
                    );
                  }
                  setHandled((prev) => ({ ...prev, [clue.id]: writeRemote ? "resolved" : "resolved-local" }));
                  setSplitReceipt({
                    clueTitle: clue.title,
                    localReceipt: `已将「等 ${clue.waitWho} · ${clue.waitWhat}」标为已收到，并添加本地下一步「${clue.nextStepText}」与出处关联（未重复建任务）。`,
                    remoteReceipt: writeRemote
                      ? `已回读确认向滴答「${previewAppend.targetTitle}」末尾追加备注，原正文与排期保留（原型模拟）。`
                      : `已取消远端追加，滴答原任务「${previewAppend.targetTitle}」备注保持原样未修改。`,
                    remoteTone: writeRemote ? "confirmed" : "skipped",
                  });
                } else {
                  setHandled((prev) => ({ ...prev, [clue.id]: writeRemote ? "linked" : "linked-local" }));
                  setSplitReceipt({
                    clueTitle: clue.title,
                    localReceipt: `已将「${clue.sourceLabel}」出处关联至本机工作台「${previewAppend.targetTitle}」。`,
                    remoteReceipt: writeRemote
                      ? `已回读确认向滴答「${previewAppend.targetTitle}」末尾追加出处备注（原型模拟）。`
                      : `已取消远端追加，仅保留本地关联，滴答原任务保持未改动。`,
                    remoteTone: writeRemote ? "confirmed" : "skipped",
                  });
                }
                setPreviewAppend(null);
              };
              return (
              <article key={clue.id} className="tw-harvester-clue">
                <header>
                  <strong>{clue.title}</strong>
                  <span
                    className={
                      clue.verdict === "resolve-wait"
                        ? "is-resolve"
                        : clue.verdict === "wait"
                          ? "is-wait"
                          : "is-action"
                    }
                  >
                    {clue.verdict === "resolve-wait"
                      ? "等待回传进展"
                      : clue.verdict === "wait"
                        ? `建议设为等待 · 等 ${clue.waitWho}`
                        : clue.verdict === "dedupe"
                          ? "匹配已有任务"
                          : "AI 提取"}
                  </span>
                </header>
                <div className="tw-harvester-clue-meta">
                  <span>{clue.sourceLabel}</span>
                  <span>{clue.chunkBadge}</span>
                </div>
                <p className="tw-harvester-reason">依据：{clue.reason}</p>
                <blockquote>{clue.quote}</blockquote>
                {clue.skippedNote && <p className="tw-harvester-skipped-note">{clue.skippedNote}</p>}
                {clue.verdict === "resolve-wait" && (
                  <div className="tw-harvester-resolve-banner">
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <span>
                      建议将原任务「{clue.relatedTaskTitle}」的等待项
                      <strong>「等 {clue.waitWho} · {clue.waitWhat}」</strong>标为已收到，并加入下一步
                      <strong>「{clue.nextStepText}」</strong>
                    </span>
                  </div>
                )}
                <div className="tw-harvester-clue-actions">
                  {clue.verdict === "resolve-wait" ? (
                    <button
                      type="button"
                      className="is-primary"
                      aria-expanded={isPreviewing}
                      onClick={() => (isPreviewing ? setPreviewAppend(null) : openRemotePreview("resolve-wait"))}
                    >
                      <CheckCircle2 size={12} aria-hidden="true" /> 预览追加并标为已收到
                    </button>
                  ) : clue.verdict === "dedupe" ? (
                    <button
                      type="button"
                      className="is-primary"
                      aria-expanded={isPreviewing}
                      onClick={() => (isPreviewing ? setPreviewAppend(null) : openRemotePreview("dedupe"))}
                    >
                      <Link2 size={12} aria-hidden="true" /> 预览关联并补充出处
                    </button>
                  ) : clue.verdict === "wait" ? (
                    <button
                      type="button"
                      className="is-primary"
                      onClick={() => {
                        setHandled((prev) => ({ ...prev, [clue.id]: "adopted-wait" }));
                        setSplitReceipt({
                          clueTitle: clue.title,
                          localReceipt: `已记录等待项「等 ${clue.waitWho} · ${clue.waitWhat}」并保留原句来源。`,
                          remoteReceipt: "已新建示例滴答等待任务（原型模拟）。",
                          remoteTone: "confirmed",
                        });
                      }}
                    >
                      <Hourglass size={12} aria-hidden="true" /> 设为等待
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="is-primary"
                      onClick={() => {
                        setHandled((prev) => ({ ...prev, [clue.id]: "adopted" }));
                        setSplitReceipt({
                          clueTitle: clue.title,
                          localReceipt: `已保留原句来源与出处索引。`,
                          remoteReceipt: `已写入示例滴答待办「${clue.title}」（原型模拟）。`,
                          remoteTone: "confirmed",
                        });
                      }}
                    >
                      ＋ 采纳到待办
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (isPreviewing) setPreviewAppend(null);
                      setHandled((prev) => ({ ...prev, [clue.id]: "ignored" }));
                      setRescanNotice(`已忽略「${clue.title}」。`);
                    }}
                  >
                    忽略
                  </button>
                </div>
                {isPreviewing && previewAppend && (
                  <div className="tw-harvester-append-preview" role="region" aria-label="远端追加预览">
                    <div className="tw-append-preview-head">
                      <strong>向滴答远端追加前预览</strong>
                      <span>
                        目标：{previewAppend.targetTitle} · {previewAppend.targetList}
                      </span>
                    </div>
                    <p className="tw-append-preview-note">
                      仅在原备注末尾追加，不覆盖标题、日期与已有正文；可随时取消或仅保留本地关联。
                    </p>
                    <pre className="tw-append-preview-diff">{previewAppend.after}</pre>
                    <div className="tw-append-preview-actions">
                      <button
                        type="button"
                        className="is-primary"
                        onClick={() => commitRemoteAppend(true)}
                      >
                        确认追加到滴答
                      </button>
                      <button type="button" onClick={() => commitRemoteAppend(false)}>
                        仅保留本地关联
                      </button>
                      <button
                        type="button"
                        className="is-ghost"
                        onClick={() => {
                          setPreviewAppend(null);
                          setSplitReceipt({
                            clueTitle: clue.title,
                            localReceipt: "已取消，未修改本地关联或等待状态。",
                            remoteReceipt: "已取消本次远端追加预览，滴答原任务未修改。",
                            remoteTone: "cancelled",
                          });
                        }}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </article>
              );
            })}
            {visibleClues.length === 0 && (
              <p className="tw-ctx-empty">
                当前勾选来源下的示例线索已处理完毕。
                <button
                  type="button"
                  className="tw-harvester-reset-btn"
                  onClick={() => {
                    setHandled({});
                    setWaitResolved(false);
                    setAddedSteps([]);
                    setPreviewAppend(null);
                    setSplitReceipt(null);
                    setRescanNotice("已恢复本轮示例线索，可重新体验。");
                  }}
                >
                  重置示例线索
                </button>
              </p>
            )}
          </div>

          <div className="tw-harvester-scanned">
            <button
              type="button"
              className="tw-harvester-scanned-toggle"
              aria-expanded={scannedOpen}
              onClick={() => setScannedOpen((v) => !v)}
            >
              {scannedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>已增量阅读 {totalChunks} 段日志与文档 · 查看书签/单篇重扫</span>
            </button>
            {scannedOpen && (
              <ul className="tw-harvester-scanned-list">
                <li>
                  <span>
                    <strong>T29 周会 · 2026-11-26 周会</strong>
                    <small>飞书 · 内容哈希 @chunk:7f91c2a0 · 顶部新增，旧 9 块 0ms 命中书签</small>
                  </span>
                  <button
                    type="button"
                    onClick={() => setRescanNotice("已单篇重扫《T29 周会 · 2026-11-26 周会》，未改动旧段保持缓存。")}
                  >
                    <RefreshCw size={11} /> 重扫此篇
                  </button>
                </li>
                <li>
                  <span>
                    <strong>报价与采购规范</strong>
                    <small>飞书 · 统一 Skill 已提取 1 条本人行动，自动跳过「所有报价单应注明税率」</small>
                  </span>
                  <button
                    type="button"
                    onClick={() => setRescanNotice("已单篇重扫《报价与采购规范》（统一 Skill 判别）。")}
                  >
                    <RefreshCw size={11} /> 重扫此篇
                  </button>
                </li>
              </ul>
            )}
          </div>
        </div>
      )}

      {contextOpen && (
        <div
          className="tw-ctx-overlay"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setContextOpen(false);
          }}
        >
          <section
            className="tw-ctx-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="行动捕手参考上下文"
            onKeyDown={(e) => {
              if (e.key === "Escape") setContextOpen(false);
            }}
          >
            <header className="tw-ctx-head">
              <div className="tw-ctx-title">
                <Brain size={15} aria-hidden="true" />
                <h3>行动捕手参考上下文</h3>
              </div>
              <div className="tw-ctx-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={contextTab === "memory"}
                  onClick={() => setContextTab("memory")}
                >
                  长期记忆 ({activeEntries.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={contextTab === "progress"}
                  onClick={() => setContextTab("progress")}
                >
                  当前任务进展 ({waitingRows.filter((w) => !w.resolved).length + openTasks.length})
                </button>
              </div>
              <button type="button" aria-label="关闭参考上下文" onClick={() => setContextOpen(false)}>
                <X size={15} aria-hidden="true" />
              </button>
            </header>

            <div className="tw-ctx-body">
              {contextTab === "memory" ? (
                <>
                  <p className="tw-ctx-note">
                    <ShieldCheck size={14} aria-hidden="true" />
                    <span>
                      长期记忆由全 Hub 聊天、行动捕手与洞察共用（切换模型通用）。洞察中的阶段性发现留在洞察面板，仅经确认的长期原则与项目共识保存在这里；发送时按项目隔离并完整发送正文，绝不截断适用条件。
                    </span>
                  </p>

                  <section className="tw-ctx-section">
                    <div className="tw-ctx-section-head">
                      <h4>最近扫描实际提供的长期记忆 ({audit.provided.length})</h4>
                      <select
                        aria-label="切换查看扫描批次"
                        value={auditScope}
                        onChange={(e) => setAuditScope(e.target.value as MemoryScope)}
                      >
                        <option value="t29">批次：个人通用 + T29 线束</option>
                        <option value="hub">批次：个人通用 + Hub 开发</option>
                        <option value="general">批次：仅个人通用（日常随记）</option>
                      </select>
                    </div>
                    {audit.provided.length > 0 ? (
                      <ul className="tw-ctx-cards">
                        {audit.provided.map((entry) => (
                          <li key={entry.id} className="is-provided">
                            <div className="tw-ctx-card-head">
                              <strong>
                                <CheckCircle2 size={12} aria-hidden="true" /> {entry.title}
                              </strong>
                              <span>
                                {memoryScopeLabel(entry.scope)} · {entry.use === "always" ? "每次使用" : "相关时参考"}
                              </span>
                            </div>
                            <p>{entry.body}</p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="tw-ctx-empty">本批次没有命中的长期记忆。</p>
                    )}
                    {(audit.omittedByScope > 0 || audit.omittedByRelevance > 0 || audit.omittedByBudget > 0) && (
                      <p className="tw-ctx-omit">
                        未带入统计：
                        {audit.omittedByScope > 0 ? ` 其他项目隔离 ${audit.omittedByScope} 条` : ""}
                        {audit.omittedByRelevance > 0 ? ` · 与内容无关跳过 ${audit.omittedByRelevance} 条` : ""}
                        {audit.omittedByBudget > 0 ? ` · 超预算整条跳过 ${audit.omittedByBudget} 条（不截断正文）` : ""}
                      </p>
                    )}
                  </section>

                  <section className="tw-ctx-section">
                    <div className="tw-ctx-section-head">
                      <h4>
                        全部已保存的长期记忆（{activeEntries.length} 条启用
                        {inactiveCount > 0 ? ` · ${inactiveCount} 条停用` : ""}）
                      </h4>
                      <div className="tw-ctx-head-tools">
                        <label>
                          <input
                            type="checkbox"
                            checked={showInactive}
                            onChange={(e) => setShowInactive(e.target.checked)}
                          />
                          显示已停用{inactiveCount > 0 ? ` (${inactiveCount})` : ""}
                        </label>
                        <button type="button" className="tw-ctx-add-btn" onClick={() => setCreating((v) => !v)}>
                          <Plus size={12} aria-hidden="true" /> 新建记忆
                        </button>
                      </div>
                    </div>

                    {creating && (
                      <form className="tw-ctx-form" onSubmit={handleCreateMemory}>
                        <input
                          required
                          maxLength={90}
                          placeholder="标题，如：华通 = T29 密封件供应商"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                        />
                        <textarea
                          required
                          rows={2}
                          maxLength={1800}
                          placeholder="完整正文（连同适用条件一起保存，发送时绝不截断）"
                          value={newBody}
                          onChange={(e) => setNewBody(e.target.value)}
                        />
                        <div className="tw-ctx-form-row">
                          <select value={newScope} onChange={(e) => setNewScope(e.target.value as MemoryScope)}>
                            <option value="general">个人通用</option>
                            <option value="t29">T29 线束</option>
                            <option value="hub">Hub 开发</option>
                          </select>
                          <select value={newUse} onChange={(e) => setNewUse(e.target.value as MemoryUse)}>
                            <option value="relevant">相关时参考</option>
                            <option value="always">每次使用</option>
                          </select>
                          <button type="submit" className="is-primary">
                            确认并记住
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="tw-ctx-scopes" role="group" aria-label="按范围筛选长期记忆">
                      <button
                        type="button"
                        aria-pressed={scopeFilter === "all"}
                        onClick={() => setScopeFilter("all")}
                      >
                        全部 ({visibleMemoryEntries.length})
                      </button>
                      <button
                        type="button"
                        aria-pressed={scopeFilter === "general"}
                        onClick={() => setScopeFilter("general")}
                      >
                        个人通用 ({visibleMemoryEntries.filter((e) => e.scope === "general").length})
                      </button>
                      <button
                        type="button"
                        aria-pressed={scopeFilter === "t29"}
                        onClick={() => setScopeFilter("t29")}
                      >
                        T29 线束 ({visibleMemoryEntries.filter((e) => e.scope === "t29").length})
                      </button>
                      <button
                        type="button"
                        aria-pressed={scopeFilter === "hub"}
                        onClick={() => setScopeFilter("hub")}
                      >
                        Hub 开发 ({visibleMemoryEntries.filter((e) => e.scope === "hub").length})
                      </button>
                      {showEmptyProjects && (
                        <button
                          type="button"
                          aria-pressed={scopeFilter === "empty-archive"}
                          onClick={() => setScopeFilter("empty-archive")}
                        >
                          历史验收归档 (0)
                        </button>
                      )}
                      <button
                        type="button"
                        className="tw-ctx-empty-toggle"
                        aria-expanded={showEmptyProjects}
                        onClick={() => setShowEmptyProjects((v) => !v)}
                      >
                        {showEmptyProjects ? "收起空项目" : "显示空项目 (1)"}
                      </button>
                    </div>
                    <ul className="tw-ctx-cards">
                      {filteredEntries.map((entry) => (
                        <li key={entry.id} data-state={entry.state}>
                          <div className="tw-ctx-card-head">
                            <strong>{entry.title}</strong>
                            <span>
                              {memoryScopeLabel(entry.scope)} · {entry.use === "always" ? "每次使用" : "相关时参考"}
                              {entry.state === "inactive" ? " · 已停用" : ""}
                            </span>
                          </div>
                          <p>{entry.body}</p>
                          <small className="tw-ctx-source">{entry.source}</small>
                          <div className="tw-ctx-card-actions">
                            <button
                              type="button"
                              onClick={() =>
                                memory.act(
                                  { type: "toggle", id: entry.id },
                                  entry.state === "active" ? "已停用这条记忆示例" : "已重新启用这条记忆示例",
                                )
                              }
                            >
                              {entry.state === "active" ? "停用" : "重新启用"}
                            </button>
                            <button
                              type="button"
                              onClick={() => memory.act({ type: "forget", id: entry.id }, "已遗忘这条记忆示例")}
                            >
                              遗忘
                            </button>
                          </div>
                        </li>
                      ))}
                      {filteredEntries.length === 0 && (
                        <li>
                          <p className="tw-ctx-empty">当前筛选范围内暂无已保存的长期记忆。</p>
                        </li>
                      )}
                    </ul>
                  </section>
                </>
              ) : (
                <>
                  <p className="tw-ctx-note">
                    <Database size={14} aria-hidden="true" />
                    <span>
                      以下内容实时读取自任务面板（{today}），不属于长期记忆；在捕手点「标为已收到」或更新任务状态后，下次扫描自动参考最新进展。
                    </span>
                  </p>
                  <section className="tw-ctx-section">
                    <h4>当前外部等待项 ({waitingRows.filter((w) => !w.resolved).length} 进行中)</h4>
                    <ul className="tw-ctx-cards">
                      {waitingRows.map((row) => (
                        <li key={row.id} data-state={row.resolved ? "inactive" : "active"}>
                          <div className="tw-ctx-card-head">
                            <strong>
                              等 {row.who} · {row.what}
                            </strong>
                            <span>{row.resolved ? "已收到（本轮联动解除）" : row.review ? `回看 ${row.review}` : "等待跟进"}</span>
                          </div>
                          <p>关联任务：{row.title}</p>
                        </li>
                      ))}
                    </ul>
                  </section>
                  {addedSteps.length > 0 && (
                    <section className="tw-ctx-section">
                      <h4>本轮联动新增的下一步步骤 ({addedSteps.length})</h4>
                      <ul className="tw-ctx-cards">
                        {addedSteps.map((step) => (
                          <li key={step} className="is-provided">
                            <div className="tw-ctx-card-head">
                              <strong>□ {step}</strong>
                              <span>来自飞书《T29 周会》等待收件联动</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <section className="tw-ctx-section">
                    <h4>当前活跃任务 ({openTasks.length})</h4>
                    <ul className="tw-ctx-cards">
                      {openTasks.slice(0, 12).map((task) => (
                        <li key={task.id}>
                          <div className="tw-ctx-card-head">
                            <strong>{task.title}</strong>
                            <span>
                              {task.project} · {task.source}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
