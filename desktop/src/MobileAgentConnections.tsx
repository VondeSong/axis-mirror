import { invoke } from "@tauri-apps/api/core";
import { ChevronRight } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { CloudAgentSheet } from "./CloudAgentMaterials";
import "./MobileAgentToolbar.css";
import type { QuickJournalItem } from "./JournalRecords";
import { getLatestMobileConnectionSnapshot, probeMobileConnections, subscribeMobileConnectionSnapshot } from "./MobileConnectionSheet";
import { personalCall, providerLabel, type PersonalProvider } from "./PersonalModelSettings";

const watchConnectivity = (notify: () => void) => {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify); };
};

const skipSubscription = () => () => {};

export function useMobileAgentLinks(enabled = true) {
  const snapshot = useSyncExternalStore(enabled ? subscribeMobileConnectionSnapshot : skipSubscription, getLatestMobileConnectionSnapshot);
  const online = useSyncExternalStore(enabled ? watchConnectivity : skipSubscription, () => navigator.onLine !== false);
  return { ...snapshot, online };
}

export function MobileAgentConnections({ provider, apiWarning, onApiVerified }: { provider?: PersonalProvider; apiWarning: string; onApiVerified: () => void }) {
  const { ossText, ossError, receiptsText, status } = useMobileAgentLinks();
  const [busy, setBusy] = useState<"api" | "oss">();
  const [apiResult, setApiResult] = useState("");
  const [syncResult, setSyncResult] = useState("");
  const [receipts, setReceipts] = useState<QuickJournalItem[]>();
  const [receiptError, setReceiptError] = useState("");
  const [showReceipts, setShowReceipts] = useState(false);

  async function readReceipts() {
    setReceiptError("");
    try {
      const result = await invoke<{ items: QuickJournalItem[]; error?: string }>("list_quick_journal");
      setReceipts(result.items.filter(item => !item.deleted));
      setReceiptError(result.error || "");
    } catch (error) { setReceipts([]); setReceiptError(String(error)); }
  }

  async function checkApi() {
    setBusy("api");
    try {
      await personalCall("models", { provider, key: "" });
      setApiResult("模型目录读取成功");
      onApiVerified();
    } catch (error) { setApiResult(String(error)); }
    finally { setBusy(undefined); }
  }

  async function syncJournal() {
    setBusy("oss");
    try {
      await invoke("sync_quick_journal");
      const next = await probeMobileConnections(true);
      setSyncResult(next.ossError || next.receiptsText);
      if (receipts) await readReceipts();
    } catch (error) { setSyncResult(String(error)); await probeMobileConnections(true); }
    finally { setBusy(undefined); }
  }

  return <details className="personal-model-card agent-connection-details" onToggle={e => { if (e.currentTarget.open) void probeMobileConnections(); }}>
    <summary>连接详情<ChevronRight size={14} aria-hidden="true"/></summary>
    <section aria-label="模型 API">
      <div><strong>模型 API</strong><small data-state={apiWarning.includes("401") ? "error" : apiWarning || !provider ? "warn" : "ok"}>{apiWarning || (provider ? providerLabel(provider) + " 已配置" : "未配置")}</small></div>
      {provider && apiWarning && <button type="button" disabled={Boolean(busy)} onClick={() => void checkApi()}>{busy === "api" ? "正在检查…" : "重新检查 API"}</button>}
      {apiResult && <p role="status">{apiResult}</p>}
    </section>
    <section aria-label="资料同步（OSS）">
      <div><strong>资料同步（OSS）</strong><small data-state={ossError ? "error" : status.oss ? "ok" : "warn"}>{ossError ? "同步失败" : ossText}</small></div>
      <p>{ossError || receiptsText}</p>
      <button type="button" aria-haspopup="dialog" onClick={() => { setShowReceipts(true); void readReceipts(); }}>查看日志回执</button>
      {showReceipts && <CloudAgentSheet title="日志回执" compact onClose={() => setShowReceipts(false)}>
        {receiptError && <p role="alert">{receiptError}</p>}
        {receipts?.length ? <ul>{receipts.map(item => <li key={item.record.id}>
          <span>{item.record.date} · {item.record.text.slice(0, 36) || "附件速记"}</span>
          <small>{item.applied ? "桌面已写入" : item.uploaded ? "已上传" : "本机待上传"}</small>
        </li>)}</ul> : !receiptError && <p>{receipts ? "暂无速记回执" : "正在读取回执…"}</p>}
      </CloudAgentSheet>}
      {status.oss && (ossError || Boolean(status.pendingUpload)) && <button type="button" disabled={Boolean(busy)} onClick={() => void syncJournal()}>{busy === "oss" ? "正在同步…" : "重试 OSS 同步"}</button>}
      {syncResult && <p role="status">{syncResult}</p>}
    </section>
  </details>;
}
