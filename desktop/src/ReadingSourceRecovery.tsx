import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { runtimeCapabilities } from "./RuntimePlatform";
import { consumeCloudSyncSettingsSection } from "./CloudSyncEvents";
import type { CloudSettings } from "./CloudConnectionOptions";
import type { CloudSyncPolicy } from "./CloudSyncSettingsSection";
import { SettingsBadge, SettingsGroup, SettingsRow } from "./SettingsInset";

type Plan = { token: string; downloadBytes: number; sourceBytes: number; cleanupEnabled: boolean; recovery: { total: number; actionable: boolean; warnings: string[] } };
type Report = { complete: boolean; checkedAt: number; verified: number; total: number; failures: string[] };
export function ReadingSourceRecovery({ itemKey, revision }: { itemKey: string; revision: string }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [result, setResult] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  useEffect(() => {
    const reset = () => { generation.current++; setPlan(null); setResult(null); setError(""); setBusy(false); };
    const attachment = (event: Event) => { if ((event as CustomEvent).detail === itemKey) reset(); };
    reset(); window.addEventListener("hub:reading-data-changed", reset); window.addEventListener("hub:reading-attachment-ready", attachment);
    return () => { generation.current++; window.removeEventListener("hub:reading-data-changed", reset); window.removeEventListener("hub:reading-attachment-ready", attachment); };
  }, [itemKey, revision]);
  if (!runtimeCapabilities.desktop || !itemKey.startsWith("dida:")) return null;
  const run = async (check: boolean) => {
    if (busy || (check && !plan?.recovery.actionable)) return;
    const stamp = generation.current;
    setBusy(true); setError(""); setResult(null);
    try {
      if (check) {
        const report = await invoke<Report>("check_reading_source_recovery", { key: itemKey, token: plan!.token });
        if (generation.current === stamp) setResult(report);
      } else {
        setPlan(null);
        const next = await invoke<Plan>("preview_reading_source_recovery", { key: itemKey });
        if (generation.current === stamp) setPlan(next);
      }
    } catch (reason) { if (generation.current === stamp) { setError(String(reason)); setPlan(null); } }
    finally { if (generation.current === stamp) setBusy(false); }
  };
  return <details className="reading-attachments reading-recovery"><summary>检查滴答内容与附件备份</summary>
    <p>检查这条滴答内容的正文和全部附件是否能从云端完整取回。检查会保存滴答原始内容和附件列表，方便以后恢复。</p>
    <button disabled={busy} onClick={() => void run(false)}>{busy ? "正在检查…" : "查看要检查的内容"}</button>
    {plan && <div><p>需要检查正文和 {plan.recovery.total} 个附件，预计传输不超过 {(plan.downloadBytes / 1048576).toFixed(1)} MB，计入阅读附件额度。</p>
      {plan.recovery.warnings.map(w => <p key={w}>{w}</p>)}
      <button disabled={busy || !plan.recovery.actionable} onClick={() => void run(true)}>检查云端备份</button>
    </div>}
    {result && <p role="status">{result.complete ? "正文和全部附件都已确认可以从云端完整取回。" : `云端备份还没全部检查通过，已确认附件 ${result.verified} / ${result.total} 个。滴答原内容继续保留。`}{result.checkedAt ? ` 检查于 ${new Date(result.checkedAt * 1000).toLocaleString()}` : ""}</p>}
    {(error || result?.failures.length) && <p role="alert">{error || result?.failures.join("\n")}</p>}
    <p>这次检查不会删除滴答里的原内容。只有开启“保存完整后，删除滴答里的原内容”，并在删除前再次确认账号、正文和全部附件都完整，才会删除。</p>
  </details>;
}

export function DesktopReadingSourceCleanupSettings({ onOpenCloud }: { onOpenCloud?: () => void }) {
  const [unavailableReason, setUnavailableReason] = useState("正在读取阅读云同步状态…");
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    let revision = 0;
    const refresh = () => {
      const current = ++revision;
      void Promise.all([
        invoke<CloudSyncPolicy>("get_cloud_sync_policy"),
        invoke<CloudSettings>("get_flashcard_cloud_sync_settings"),
      ]).then(([policy, cloud]) => {
        if (!active || revision !== current) return;
        const reason = cloud?.provider !== "oss" || !cloud.hasSecret
          ? "连接阿里云 OSS 后可以开启。"
          : !policy?.enabled || !policy.reading ? "开启本设备的阅读云同步后可以开启。" : "";
        setUnavailableReason(reason);
      }).catch(() => {
        if (active && revision === current) setUnavailableReason("暂时无法读取阅读云同步状态。");
      });
    };
    const focusRequestedSection = () => {
      if (consumeCloudSyncSettingsSection() !== "dida-cleanup") return;
      target.current?.scrollIntoView?.({ block: "nearest" });
      target.current?.focus({ preventScroll: true });
    };
    refresh();
    focusRequestedSection();
    window.addEventListener("hub:cloud-data-changed", refresh);
    window.addEventListener("hub:open-cloud-sync-settings", focusRequestedSection);
    return () => {
      active = false;
      window.removeEventListener("hub:cloud-data-changed", refresh);
      window.removeEventListener("hub:open-cloud-sync-settings", focusRequestedSection);
    };
  }, []);
  return <div ref={target} id="dida-reading-cleanup-settings" tabIndex={-1}
    className="settings-category libraries settings-inset-page" aria-label="滴答来源清理">
    <SettingsGroup title="阅读采集">
      <ReadingSourceCleanupSettings inset blocked={Boolean(unavailableReason)} unavailableReason={unavailableReason} onOpenCloud={onOpenCloud} />
    </SettingsGroup>
  </div>;
}

export function ReadingSourceCleanupSettings({ blocked, unavailableReason, inset = false, onOpenCloud }: {
  blocked: boolean;
  unavailableReason?: string;
  inset?: boolean;
  onOpenCloud?: () => void;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState(false);
  useEffect(() => {
    let active = true;
    void invoke<boolean>("get_reading_source_cleanup").then(v => { if (active) setEnabled(v); }).catch(e => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, []);
  const save = async (next: boolean) => {
    if (busy || (next && blocked)) return;
    setBusy(true); setError("");
    try {
      setEnabled(await invoke<boolean>("set_reading_source_cleanup", { enabled: next }));
      setReview(false);
      window.dispatchEvent(new Event("hub:reading-data-changed"));
    }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  if (inset) return <>
    <SettingsRow title="归档后删除滴答原文"
      badge={enabled !== null && <SettingsBadge tone={enabled ? "warn" : "neutral"}>{enabled ? "已开启" : "已关闭"}</SettingsBadge>}
      detail={unavailableReason || (enabled ? "校验不完整时保留原文。" : "原文保留在滴答。仅适用于「稍后读」。")}>
      <div className="settings-inset-actions">
        {blocked && onOpenCloud && <button type="button" className="settings-inset-link" onClick={onOpenCloud}>阅读云同步</button>}
        <button type="button" className="settings-inset-pill" disabled={busy || enabled === null || blocked && !enabled}
          aria-expanded={enabled === false ? review : undefined} onClick={() => enabled ? void save(false) : setReview(true)}>
          {busy ? "正在保存…" : enabled ? "关闭" : "设置删除策略"}
        </button>
      </div>
    </SettingsRow>
    <details className="settings-inset-disclosure">
      <summary>查看删除条件</summary>
      <p>仅处理标有「稍后读」的滴答内容。正文和全部原附件须在本机与云端通过校验，还需核验原设备恢复凭证，并在删除前复核滴答内容。附件列表无法确认、云同步暂停或原文发生变化时，保留原文。</p>
    </details>
    {review && <div className="settings-inset-drawer" role="group" aria-label="开启滴答原文自动删除">
      <p>开启后，通过校验的滴答原文将被自动删除。关闭此策略后，后续归档会保留原文。</p>
      <div className="settings-inset-actions">
        <button type="button" className="settings-inset-pill" disabled={busy} onClick={() => setReview(false)}>取消</button>
        <button type="button" className="settings-inset-primary" disabled={blocked || busy} onClick={() => void save(true)}>开启自动删除</button>
      </div>
    </div>}
    {error && <p role="alert" className="settings-inset-status">{error}</p>}
    {busy && <p role="status" className="settings-inset-status">正在保存；等待当前阅读传输结束…</p>}
  </>;
  return <section id="dida-reading-cleanup-settings" tabIndex={-1} className="cloud-sync-card" aria-label="滴答来源清理"><h3>滴答来源清理</h3>
    <label className="cloud-sync-switch"><span><strong>保存完整后，删除滴答里的原内容</strong><small>仅处理标有“稍后读”的滴答内容。默认关闭；开启后，正文和全部附件在本机与云端都检查通过，才会删除滴答里的原内容。</small></span><input type="checkbox" aria-label="保存完整后，删除滴答里的原内容" checked={enabled === true} disabled={busy || enabled === null || (blocked && enabled !== true)} onChange={e => void save(e.target.checked)} /></label>
    {unavailableReason&&<p>{unavailableReason}</p>}
    <p>附件列表读不到、文件没保存完整、云同步暂停，或滴答内容发生变化时，都保留原内容。关闭此开关即可停止本设备的自动删除。</p>
    <details><summary>为什么还要检查附件？</summary><p>任务正文里的链接不一定包含全部附件。Hub 还需要读取滴答返回的附件列表，下载原文件，再确认本机和云端副本都能完整读取。</p><p>没有返回附件列表，不等于没有附件，也不代表附件丢失。Hub 会补查；仍无法确认就保留滴答原内容，避免误删。</p></details>
    {error && <p role="alert">{error}</p>}{busy && <p role="status">正在保存；等待当前阅读传输结束…</p>}
  </section>;
}
