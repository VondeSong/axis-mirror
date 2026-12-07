import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BookOpen, Cloud, Layers, LoaderCircle, PencilLine, RefreshCw, Sparkles } from "lucide-react";
import { CloudConnectionOptions, type CloudSettings } from "./CloudConnectionOptions";
import {
  CloudAttachmentPolicies,
  CloudAttachmentPresetSettings,
  ModuleIcon,
  moduleNames,
  type Transfers,
  type Module,
  type Selection,
} from "./CloudAttachmentPolicies";
import { ReadingCacheSettings } from "./ReadingCacheSettings";
import type { LibrarySummary } from "./SearchTypes";
import { ReadingNetworkSettings } from "./ReadingNetworkSettings";
import { ReadingSourceCleanupSettings } from "./ReadingSourceRecovery";
import { runtimeCapabilities } from "./RuntimePlatform";
import { CloudMaintenance } from "./CloudMaintenance";
import { consumeCloudSyncSettingsSection } from "./CloudSyncEvents";
import { useVisiblePolling } from "./useVisiblePolling";
import { SettingsBadge, SettingsGroup, SettingsRow, SettingsSegments, SettingsSwitch } from "./SettingsInset";
import "./ReadingAttachments.css";
import type {
  FlashcardSyncHistoryItem,
  FlashcardSyncSettings,
} from "./FlashcardTypes";
import "./CloudSyncSettingsSection.css";

export type CloudSyncPolicy = {
  skills?: boolean;
  enabled: boolean;
  autoSync: boolean;
  flashcards: boolean;
  reading: boolean;
};
export type ReadingReport = {
  uploaded: number;
  downloaded: number;
  pending: number;
  completedAt: number;
  media?: {
    uploaded: number;
    downloaded: number;
    failed: number;
    pending: number;
  };
  copies?: { uploaded: number; downloaded: number; pending: number };
};
export type ReadingSyncState = {
  supported: boolean;
  running: boolean;
  lastError: string;
  report: ReadingReport | null;
};
const time = (value?: number) =>
  value ? new Date(value * 1000).toLocaleString() : "尚未同步";

type QuickSettings = {
  libraryId: string;
  folder: string;
  dateFolders: boolean;
  sync: boolean;
};
type QuickState = {
  settings: QuickSettings;
  supported: boolean;
  error: string;
  report?: { pendingUpload: number; awaitingOs: number; written: number };
};
const deviceModes = [["auto", "自动同步"], ["manual", "仅手动"], ["paused", "暂停本机"]] as const;
const desktopModules = [
  { id: "flashcards", label: "闪卡", icon: Layers, detail: "含复习记录与媒体" },
  { id: "reading", label: "阅读", icon: BookOpen, detail: "正文、阅读状态与标签" },
  { id: "quick", label: "速记", icon: PencilLine, detail: "手机上传，电脑作为唯一写入端" },
  { id: "skills", label: "技能（Agents Skills）", icon: Sparkles, detail: "Agents 文本技能包与版本" },
] as const;
const attachmentModules = ["flashcards", "reading", "quick"] as const;

export function CloudSyncSettingsSection({
  active = true,
  desktop = false,
  onOpenLogs,
  onOpenData,
  onOpenSources,
  onStatusTone,
}: {
  active?: boolean;
  desktop?: boolean;
  onOpenLogs?: () => void;
  onOpenData?: () => void;
  onOpenSources?: () => void;
  onStatusTone?: (tone: "ok" | "warn" | "idle") => void;
} = {}) {
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupRequest, setCleanupRequest] = useState(0);
  const [quickLocationOpen, setQuickLocationOpen] = useState(false);
  const [page, setPage] = useState<
    "overview" | "preferences" | "connection" | "advanced"
  >("overview");
  const [transfers, setTransfers] = useState<Transfers | null>(null),
    [quick, setQuick] = useState<QuickState | null>(null);
  const [libraries, setLibraries] = useState<LibrarySummary[]>([]),
    [quickDraft, setQuickDraft] = useState<QuickSettings | null>(null);
  const [policy, setPolicy] = useState<CloudSyncPolicy | null>(null);
  const [connection, setConnection] = useState<FlashcardSyncSettings | null>(
    null,
  );
  const [reading, setReading] = useState<ReadingSyncState | null>(null);
  const [history, setHistory] = useState<FlashcardSyncHistoryItem[]>([]);
  const [provider, setProvider] = useState<"none" | "oss">("none");
  const [cloud, setCloud] = useState<CloudSettings | null>(null);
  const [busy, setBusy] = useState("");
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [error, setError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [skillsStatus, setSkillsStatus] = useState<{ text: string; failed?: boolean }>();
  const [notice, setNotice] = useState("");
  const running = useRef(false);
  const operation = useRef(0);
  const mounted = useRef(true);
  const sectionRef = useRef<HTMLElement>(null);
  const handledCleanupRequest = useRef(0);
  useEffect(() => {
    if (desktop || !active || !policy) return;
    const openCleanup = () => {
      if (consumeCloudSyncSettingsSection() !== "dida-cleanup") return;
      setPage("preferences");
      setCleanupOpen(true);
      setCleanupRequest(value => value + 1);
    };
    openCleanup();
    window.addEventListener("hub:open-cloud-sync-settings", openCleanup);
    return () => window.removeEventListener("hub:open-cloud-sync-settings", openCleanup);
  }, [active, Boolean(policy), desktop]);
  useEffect(() => {
    if (!desktop && active && cleanupOpen && cleanupRequest !== handledCleanupRequest.current && page === "preferences") {
      handledCleanupRequest.current = cleanupRequest;
      const target = sectionRef.current?.querySelector<HTMLElement>(
        "#dida-reading-cleanup-settings",
      );
      target?.scrollIntoView?.({ block: "center" });
      target?.focus({ preventScroll: true });
    }
  }, [active, cleanupOpen, cleanupRequest, desktop, page]);
  const refresh = async () => {
    const [
      settings,
      status,
      recent,
      readingState,
      attachmentPolicies,
      quickState,
      cloudState,
    ] = await Promise.all([
      invoke<CloudSyncPolicy>("get_cloud_sync_policy"),
      invoke<FlashcardSyncSettings>("get_flashcard_sync_settings"),
      invoke<FlashcardSyncHistoryItem[]>("list_flashcard_sync_history", {
        limit: 20,
      }),
      invoke<ReadingSyncState>("get_reading_sync_status"),
      invoke<Transfers>("get_cloud_attachment_policies"),
      invoke<QuickState>("get_quick_journal_settings"),
      invoke<CloudSettings>("get_flashcard_cloud_sync_settings"),
    ]);
    if (!mounted.current) return;
    setPolicy(settings);
    setConnection(status);
    setHistory(recent);
    setReading(readingState);
    setTransfers(attachmentPolicies);
    setQuick(quickState);
    setQuickDraft(quickState?.settings ?? null);
    setProvider(cloudState.provider);
    setCloud(cloudState);
    return status;
  };
  useEffect(() => {
    mounted.current = true;
    void refresh()
      .then(() => {
        void invoke<LibrarySummary[]>("list_libraries")
          .then(setLibraries)
          .catch(() => {});
      })
      .catch((e) => {
        if (mounted.current) setError(String(e));
      });
    return () => {
      mounted.current = false;
    };
  }, []);
  useVisiblePolling(
    async () => {
      if (running.current) return;
      const version = operation.current;
      const [nextConnection, nextReading, nextQuick] = await Promise.all([
        invoke<FlashcardSyncSettings>("get_flashcard_sync_settings"),
        invoke<ReadingSyncState>("get_reading_sync_status"),
        invoke<QuickState>("get_quick_journal_settings"),
      ]);
      if (!mounted.current || running.current || version !== operation.current)
        return;
      setConnection(nextConnection);
      setReading(nextReading);
      setQuick(nextQuick);
      if (
        !(policy?.flashcards && nextConnection.lastError) &&
        !(policy?.reading &&
          (nextReading.running ||
            nextReading.lastError ||
            nextReading.report?.media?.failed)) &&
        !(nextQuick.settings.sync && nextQuick.supported && nextQuick.error) &&
        !(policy?.skills && skillsStatus?.failed)
      ) {
        setSyncError("");
      }
    },
    active && Boolean(policy),
    5000,
    { initialDelayMs: 5000 },
  );
  const run = async (label: string, action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    operation.current += 1;
    setBusy(label);
    setError("");
    setSyncError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      running.current = false;
      if (mounted.current) setBusy("");
    }
  };
  const updatePolicy = (change: Partial<CloudSyncPolicy>) => {
    if (!policy) return;
    void run("正在保存；如有传输，等待本次结束…", async () => {
      const next = await invoke<CloudSyncPolicy>("update_cloud_sync_policy", {
        settings: { ...policy, ...change },
      });
      if (mounted.current) {
        setPolicy(next);
        setNotice("本设备的同步设置已保存");
      }
    });
  };
  const changed = async () => {
    // Consumers refresh their lists, while their active review/editor session stays intact.
    window.dispatchEvent(new Event("hub:cloud-data-changed"));
    await refresh();
  };
  const sync = () =>
    void run("正在同步…", async () => {
      const failures: string[] = [];
      for (const [enabled, name, command] of [
        [policy?.flashcards, "闪卡", "sync_flashcards"],
        [policy?.reading, "阅读", "sync_reading"],
        [quick?.settings.sync && quick.supported, "速记", "sync_quick_journal"],
        [policy?.skills, "技能", "syncAgentSkills"],
      ] as const) {
        if (!enabled) continue;
        setBusy(`正在同步${name}…`);
        try {
          if (command === "syncAgentSkills") {
            const report = await invoke<{ uploaded: number; received: number; conflicts: { name: string; candidates: { version: string; device: string }[] }[] }>("agent_investigation", { args: { action: command } });
            setSkillsStatus(report.conflicts.length
              ? { text: `${report.conflicts.length} 项版本冲突`, failed: true }
              : { text: `已同步 · 上传 ${report.uploaded} / 收到 ${report.received}` });
            for (const conflict of report.conflicts) {
              failures.push(`技能「${conflict.name}」有多个候选版本，请在技能包中采用一个版本。候选：${conflict.candidates.map(item => `${item.device} · ${item.version}`).join("、")}`);
            }
          } else await invoke(command);
        } catch (e) {
          if (command === "syncAgentSkills") setSkillsStatus({ text: "同步失败", failed: true });
          failures.push(`${name}：${String(e)}`);
        }
      }
      window.dispatchEvent(new Event("hub:reading-data-changed"));
      await changed();
      if (failures.length) setSyncError(failures.join("；"));
      else setNotice("本轮同步结束，结果见各模块状态。");
    });
  const updateQuick = (value: QuickSettings) =>
    void run("正在保存速记设置…", async () => {
      await invoke("save_quick_journal_settings", { value });
      await refresh();
      setNotice("速记设置已保存");
    });
  const updateAttachments = (
    id: Module,
    direction: "upload" | "download",
    selection: Selection,
  ) => {
    if (!transfers) return;
    updateAttachmentPolicies({ [id]: { ...transfers[id], [direction]: selection } });
  };
  const updateAttachmentPolicies = (changes: Partial<Transfers>) => {
    if (!attachmentModules.some(id => changes[id])) return;
    void run("正在保存附件策略…", async () => {
      const failures: string[] = [];
      for (const id of attachmentModules) {
        const settings = changes[id];
        if (!settings) continue;
        try {
          const next = await invoke<Transfers[Module]>("update_cloud_attachment_policy", { module: id, settings });
          if (mounted.current) setTransfers(previous => previous && { ...previous, [id]: next });
        } catch (reason) { failures.push(`${moduleNames[id]}：${String(reason)}`); }
      }
      if (failures.length) throw new Error(`部分附件策略未保存：${failures.join("；")}`);
      if (mounted.current) setNotice("附件策略已保存，下次传输生效");
    });
  };
  const locked =
    Boolean(busy) ||
    connectionBusy ||
    maintenanceBusy ||
    !policy ||
    !connection;
  const needsAttention = Boolean(
    (policy?.flashcards && connection?.lastError) ||
      (policy?.reading &&
        (reading?.lastError || reading?.report?.media?.failed)) ||
      (quick?.settings.sync && quick.error) ||
      (policy?.skills && skillsStatus?.failed),
  );
  const syncDisabled = locked || !policy?.enabled || !connection?.configured || reading?.running ||
    !(policy.flashcards || policy.reading || policy.skills || (quick?.settings.sync && quick.supported));
  const statusTone = !policy || !connection?.configured ? "idle" : !policy.enabled || needsAttention || !cloud?.hasSecret ? "warn" : "ok";
  useEffect(() => {
    onStatusTone?.(statusTone);
  }, [statusTone, onStatusTone]);
  const moduleStatus = (id: Module) => {
    const enabled = id === "quick" ? quick?.settings.sync : policy?.[id];
    if (!enabled) return "未开启";
    if (!policy?.enabled) return "已暂停";
    if (id === "quick") {
      if (!quick?.supported) return "当前连接不支持";
      if (quick.error) return quick.error;
      const report = quick.report;
      if (report?.pendingUpload) return `${report.pendingUpload} 条待上传`;
      if (report?.awaitingOs) return `${report.awaitingOs} 条等待电脑写入`;
      if (desktop) {
        if (!report?.written) return "尚未写入日记";
        const target = libraries.find(library => library.id === quick.settings.libraryId);
        return [`已写入 ${report.written} 条`, target?.name, quick.settings.folder].filter(Boolean).join(" · ");
      }
      return `已写入 ${report?.written ?? 0} 条日记`;
    }
    if (id === "reading") {
      if (reading?.running) return "正在同步";
      if (reading?.lastError) return reading.lastError;
      if (reading?.report?.media?.failed)
        return `${reading.report.media.failed} 个附件未完成`;
      if (reading?.report?.pending) return `${reading.report.pending} 条待同步`;
      return reading?.report
        ? `最近一轮 ${time(reading.report.completedAt)}`
        : "尚未同步";
    }
    return connection?.lastError || (connection?.lastSyncAt ? `最近成功 ${time(connection.lastSyncAt)}` : "尚未同步");
  };
  const downloadCaption = (id: Module) => {
    const selection = transfers?.[id].download;
    if (!selection) return "";
    const names = (
      [
        ["image", "图片"],
        ["video", "视频"],
        ["pdf", "PDF"],
        ["other", "其他"],
      ] as const
    )
      .filter(([key]) => selection[key])
      .map(([, name]) => name);
    return names.length
      ? `${names.join("、")} · 单个 ≤ ${selection.maxMb} MB`
      : "附件仅手动下载";
  };
  const quickLocation = quickDraft && <>
    <p>速记通过 OSS 上传，由一台电脑写入日记。</p>
    {!runtimeCapabilities.mobile && <>
      <label>
        目标 Obsidian 资料库
        <select aria-label="速记 OS 资料库" disabled={locked} value={quickDraft.libraryId}
          onChange={event => setQuickDraft({ ...quickDraft, libraryId: event.target.value })}>
          <option value="">请选择</option>
          {libraries.filter(library => library.provider === "obsidian").map(library => (
            <option key={library.id} value={library.id}>{library.name}</option>
          ))}
        </select>
      </label>
      <label>
        日记目录
        <input aria-label="速记日记目录" disabled={locked} value={quickDraft.folder}
          onChange={event => setQuickDraft({ ...quickDraft, folder: event.target.value })} />
      </label>
      <label>
        <input type="checkbox" disabled={locked} checked={quickDraft.dateFolders}
          onChange={event => setQuickDraft({ ...quickDraft, dateFolders: event.target.checked })} />
        按日期分年/月目录
      </label>
    </>}
    <button type="button" className={desktop ? "settings-inset-primary" : undefined} disabled={locked}
      onClick={() => updateQuick(quickDraft)}>保存速记位置</button>
  </>;
  const pendingStatus = <>
    {busy && <p role="status"><LoaderCircle size={15} className="spin" />{busy}</p>}
    {(error || syncError) && <p role="alert">{error || syncError}</p>}
    {!busy && notice && <p role="status">{notice}</p>}
    {!policy && !busy && (error || !desktop) && <button type="button" className={desktop ? "settings-inset-pill" : undefined}
      onClick={() => void run("正在读取设置…", async () => { await refresh(); })}>重新读取设置</button>}
  </>;
  if (desktop) {
    const enabled = (id: (typeof desktopModules)[number]["id"]) => Boolean(id === "quick" ? quick?.settings.sync : policy?.[id]);
    const flags = { flashcards: enabled("flashcards"), reading: enabled("reading"), quick: Boolean(quick?.supported && enabled("quick")) };
    const connected = connection?.configured && cloud?.provider === "oss";
    const syncing = reading?.running || busy.startsWith("正在同步");
    const connectionLabel = !policy ? "正在读取设置…" : !connected ? "阿里云 OSS 未连接" : !cloud.hasSecret ? "缺少连接凭据" :
      !policy.enabled ? "本设备已暂停" : syncing ? "正在同步…" : "阿里云 OSS 已连接";
    const connectionTone = !policy || !connected ? "neutral" : !cloud.hasSecret || !policy.enabled ? "warn" : syncing ? "info" : "ok";
    const deviceMode = policy ? !policy.enabled ? "paused" : policy.autoSync ? "auto" : "manual" : undefined;
    return <section ref={sectionRef} className="settings-category cloud settings-inset-page cloud-inset" aria-label="云同步设置">
      <div className="cloud-inset-banner">
        <span>跨设备同步闪卡、阅读、速记与技能（阿里云 OSS）。</span>
      </div>
      <SettingsGroup title="云空间与总控" action={onOpenLogs && <button type="button" className="settings-inset-link" onClick={onOpenLogs}>查看活动与日志 →</button>}>
        <SettingsRow icon={<span className={`cloud-inset-space-icon${connected && policy?.enabled ? "" : " is-muted"}`}><Cloud size={20} aria-hidden="true" /></span>}
          title={<span>{cloud?.name || "我的 Hub 云空间"}</span>} badge={<SettingsBadge tone={connectionTone}>{connectionLabel}</SettingsBadge>}
          detail={<span className="settings-inset-mono">{connected && cloud.oss ? [cloud.oss.bucket, cloud.oss.region, cloud.oss.prefix].join(" · ") : "电脑和手机使用同一个云空间"}</span>}>
          <button type="button" className="settings-inset-primary" disabled={syncDisabled || !cloud?.hasSecret} onClick={sync}>
            <RefreshCw size={14} aria-hidden="true" className={syncing ? "spin" : undefined} />
            {syncing ? "同步中…" : "立即同步"}
          </button>
        </SettingsRow>
        <CloudConnectionOptions syncing={Boolean(busy) || maintenanceBusy || !policy || !connection}
          onBusyChange={setConnectionBusy} onProviderChange={setProvider} transfersAllowed={Boolean(policy?.enabled)} onChanged={changed}
          deviceMode={<div className="settings-inset-controls">
            <span>本设备同步方式</span>
            <SettingsSegments label="本设备同步方式" options={deviceModes} value={deviceMode} disabled={locked}
              onChange={mode => updatePolicy({ enabled: mode !== "paused", ...(mode !== "paused" && { autoSync: mode === "auto" }) })} />
          </div>} />
        <div className="cloud-sync-notice cloud-inset-notice" aria-live="polite">{pendingStatus}</div>
      </SettingsGroup>
      <SettingsGroup title="同步内容">
        {desktopModules.map(({ id, label, icon: Icon, detail }) => {
          const checked = enabled(id);
          const moduleError = id === "flashcards" ? connection?.lastError : id === "reading" ? reading?.lastError || reading?.report?.media?.failed :
            id === "quick" ? quick?.error : skillsStatus?.failed;
          const status = !policy ? "正在读取…" : !checked ? "未开启" : !policy.enabled ? "已暂停" : id === "skills" ? skillsStatus?.text ?? "手动同步更新" : moduleStatus(id);
          const tone = !policy || !checked || !connected || status === "尚未同步" ? "neutral" :
            !policy.enabled || (id === "quick" && !quick?.supported) ? "warn" : moduleError ? "err" : status === "正在同步" ? "info" : "ok";
          return <div key={id} className="cloud-inset-module">
            <SettingsRow title={<span>{label}</span>} icon={<Icon size={16} aria-hidden="true" className={`settings-inset-icon${checked && policy?.enabled ? "" : " is-muted"}`} />}
              badge={<SettingsBadge tone={tone}>{status}</SettingsBadge>}
              detail={<span className="cloud-inset-module-caption">{detail}
                {id === "quick" && <button type="button" className="settings-inset-link" disabled={!quickDraft} aria-expanded={quickLocationOpen}
                  onClick={() => setQuickLocationOpen(open => !open)}>{quickLocationOpen ? "收起日记写入位置" : "配置日记写入位置 →"}</button>}
              </span>}>
              <SettingsSwitch label={id === "skills" ? "同步技能" : `同步${label}`} checked={checked}
                disabled={locked || (id === "quick" && !quick?.supported && !quick?.settings.sync)}
                onChange={checked => id === "quick" ? quick && updateQuick({ ...quick.settings, sync: checked }) : updatePolicy({ [id]: checked })} />
            </SettingsRow>
            {id === "quick" && quickLocationOpen && <div className="settings-inset-drawer cloud-inset-quick">{quickLocation}</div>}
          </div>;
        })}
      </SettingsGroup>
      <SettingsGroup title="附件与网络策略">
        {transfers ? <CloudAttachmentPresetSettings value={transfers} modules={flags} disabled={locked} onApply={updateAttachmentPolicies} />
          : <SettingsRow title="附件同步方案" detail={error ? "未能读取附件策略" : "正在读取附件策略…"} />}
        <ReadingNetworkSettings active={active} inset disabled={locked} />
      </SettingsGroup>
      <SettingsGroup title="设备与维护">
        <CloudMaintenance inset blocked={locked || !policy?.enabled || !connection?.configured} onBusyChange={setMaintenanceBusy} />
        {(onOpenData || onOpenSources) && <div className="cloud-inset-related" aria-label="相关设置">
          {onOpenData && <button type="button" className="settings-inset-link" onClick={onOpenData}>本机阅读缓存</button>}
          {onOpenSources && <button type="button" className="settings-inset-link" onClick={onOpenSources}>滴答来源清理</button>}
        </div>}
      </SettingsGroup>
    </section>;
  }
  return (
    <section
      ref={sectionRef}
      className="settings-category cloud cloud-sync-center"
      aria-label="云同步设置"
    >
      <header>
        <Cloud size={22} />
        <div>
          <h2>{page === "overview" ? "云同步" : page === "preferences" ? "同步设置" : page === "connection" ? "云连接" : "同步诊断与修复"}</h2>
          {page === "overview" && <p>闪卡、阅读与速记，在设备间接着用。</p>}
        </div>
      </header>
      <div className="cloud-sync-notice" aria-live="polite">{pendingStatus}</div>
      <nav className="cloud-page-nav" aria-label="云同步导航">
        {(
          [
            ["overview", "概览"],
            ["preferences", "同步设置"],
            ["connection", "云连接"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            aria-current={page === id ? "page" : undefined}
            disabled={Boolean(busy) || connectionBusy || maintenanceBusy}
            onClick={() => setPage(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {page === "overview" && (
        <>
          <section className="cloud-overview-status">
            <Cloud size={26} />
            <div>
              <h3>
                {busy ||
                  (!policy
                    ? "正在读取云同步设置…"
                    : !policy.enabled
                      ? "这台设备已暂停同步"
                      : !connection?.configured
                        ? "连接云空间，开始同步"
                        : needsAttention
                          ? "有项目需要处理"
                          : "云同步")}
              </h3>
              <p>
                {connection?.configured
                  ? provider === "oss"
                    ? cloud?.name || "阿里云 OSS"
                    : "尚未连接云空间"
                  : "尚未连接"}
              </p>
            </div>
            <button
              className="cloud-primary"
              disabled={syncDisabled}
              onClick={sync}
            >
              <RefreshCw size={14} />
              立即同步
            </button>
          </section>
          <div className="cloud-module-results">
            {(["flashcards", "reading", "quick"] as Module[]).map((id) => {
              return (
                <div key={id}>
                  <ModuleIcon id={id} />
                  <strong>{moduleNames[id]}</strong>
                  <span>
                    {moduleStatus(id)}
                    <small className="cloud-result-detail">
                      {downloadCaption(id)}
                    </small>
                  </span>
                </div>
              );
            })}
          </div>
          <div className="cloud-overview-footer">
            <span>{policy?.autoSync ? "自动同步" : "手动同步"} · 本设备</span>
            <button
              disabled={locked}
              onClick={() => updatePolicy({ enabled: !policy?.enabled })}
            >
              {policy?.enabled ? "暂停此设备" : "恢复此设备"}
            </button>
          </div>
          <details>
            <summary>最近同步记录</summary>
            {history.length ? (
              history.map((item) => (
                <p key={item.id}>
                  {time(item.completedAt)} ·{" "}
                  {item.status === "success"
                    ? "闪卡同步完成"
                    : item.error || "闪卡未完成"}
                </p>
              ))
            ) : (
              <p>尚无闪卡同步记录。</p>
            )}
            {reading?.report && (
              <p>
                阅读最近一轮：{time(reading.report.completedAt)} · 附件未完成{" "}
                {reading.report.media?.failed ?? 0} 项
              </p>
            )}
            {quick?.error && <p role="alert">速记：{quick.error}</p>}
          </details>
        </>
      )}
      {page === "preferences" && (
        <>
          <section className="cloud-general">
            <label className="cloud-sync-switch">
              <span>
                <strong>同步方式</strong>
                <small>管理这台设备的同步</small>
              </span>
              <select
                aria-label="同步方式"
                value={
                  !policy?.enabled
                    ? "paused"
                    : policy.autoSync
                      ? "auto"
                      : "manual"
                }
                disabled={locked}
                onChange={(e) =>
                  updatePolicy({
                    enabled: e.target.value !== "paused",
                    autoSync:
                      e.target.value === "paused"
                        ? policy?.autoSync
                        : e.target.value === "auto",
                  })
                }
              >
                <option value="auto">自动同步</option>
                <option value="manual">仅手动同步</option>
                <option value="paused">暂停此设备</option>
              </select>
            </label>
            <div className="cloud-scope">
              <span>同步内容</span>
              {(["flashcards", "reading", "quick"] as Module[]).map((id) => (
                <label key={id}>
                  {moduleNames[id]}
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={`同步${moduleNames[id]}`}
                    checked={Boolean(
                      id === "quick" ? quick?.settings.sync : policy?.[id],
                    )}
                    disabled={
                      locked ||
                      (id === "quick" &&
                        !quick?.supported &&
                        !quick?.settings.sync)
                    }
                    onChange={(e) =>
                      id === "quick"
                        ? quick &&
                          updateQuick({
                            ...quick.settings,
                            sync: e.target.checked,
                          })
                        : updatePolicy({ [id]: e.target.checked })
                    }
                  />
                </label>
              ))}
              <label>
                技能（手动）
                <input type="checkbox" role="switch" aria-label="同步技能"
                  checked={Boolean(policy?.skills)} disabled={locked}
                  onChange={event => updatePolicy({ skills: event.target.checked })}/>
              </label>
            </div>
          </section>
          {transfers && (
            <CloudAttachmentPolicies
              value={transfers}
              modules={{
                flashcards: Boolean(policy?.flashcards),
                reading: Boolean(policy?.reading),
                quick: Boolean(quick?.settings.sync && quick.supported),
              }}
              disabled={locked}
              onChange={updateAttachments}
            />
          )}
          <details>
            <summary>更多设置与同步说明</summary>
            <p>
              其他附件包含音频及已支持的其他格式。速记通过 OSS
              上传，由电脑写入日记。附件未下载不影响正文写入，可从速记记录手动下载并补全。
            </p>
            <ReadingNetworkSettings active={active} />
          </details>
          <details>
            <summary>管理本机附件缓存与固定离线</summary>
            <ReadingCacheSettings />
          </details>
          <details>
            <summary>速记保存位置与电脑写入</summary>
            {quickLocation}
          </details>
          {runtimeCapabilities.desktop && (
            <details
              open={cleanupOpen}
              onToggle={(e) => setCleanupOpen(e.currentTarget.open)}
            >
              <summary>来源采集与清理</summary>
              <ReadingSourceCleanupSettings
                blocked={locked || !policy?.enabled || !policy?.reading}
              />
            </details>
          )}
          <button
            className="cloud-related-link"
            onClick={() => setPage("connection")}
          >
            云连接 · {provider === "oss" ? "阿里云 OSS" : "未连接"}
          </button>
          <button
            className="cloud-related-link"
            onClick={() => setPage("advanced")}
          >
            同步诊断与修复
          </button>
        </>
      )}
      <div hidden={page !== "connection"}>
        <section
          className="cloud-sync-card cloud-sync-settings"
          aria-label="云连接"
        >
          <CloudConnectionOptions
            syncing={Boolean(busy) || maintenanceBusy || !policy || !connection}
            onBusyChange={setConnectionBusy}
            onProviderChange={setProvider}
            transfersAllowed={Boolean(policy?.enabled)}
            onChanged={changed}
          />
        </section>
      </div>
      {page === "advanced" && (
        <>
          <button onClick={() => setPage("preferences")}>返回同步设置</button>
          <CloudMaintenance
            blocked={locked || !policy?.enabled || !connection?.configured}
            onBusyChange={setMaintenanceBusy}
          />
        </>
      )}
    </section>
  );
}
