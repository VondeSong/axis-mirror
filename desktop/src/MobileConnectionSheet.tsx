import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { personalCall, providerLabel, type PersonalConnection } from "./PersonalModelSettings";
import { useModalFocus } from "./useModalFocus";
import { todayKey } from "./ActionEvidence";
import type { QuickJournalItem } from "./JournalRecords";
import { QUICK_JOURNAL_UPDATED } from "./QuickJournalEvents";
import type { MobileLinkStatus } from "./MobileHeader";

export type QuickJournalReceiptSummary = {
  today: number;
  localOnly: number;
  uploadedOnly: number;
  applied: number;
};

export type MobileConnectionSnapshot = {
  status: MobileLinkStatus;
  ossText: string;
  ossError?: string;
  modelApiText: string;
  receiptsText: string;
  journalSummary: QuickJournalReceiptSummary | null;
};

let latestSnapshot: MobileConnectionSnapshot = {
  status: { oss: false, modelApi: false, pendingUpload: 0 },
  ossText: "读取中",
  modelApiText: "核对中",
  receiptsText: "",
  journalSummary: null,
};
let activeProbeEpoch = 0;
let inFlightProbe: Promise<MobileConnectionSnapshot> | null = null;
const listeners = new Set<(snapshot: MobileConnectionSnapshot) => void>();

function publishSnapshot(patch: Partial<MobileConnectionSnapshot> & { statusPatch?: Partial<MobileLinkStatus> }) {
  const { statusPatch, ...rest } = patch;
  latestSnapshot = {
    ...latestSnapshot,
    ...rest,
    status: { ...latestSnapshot.status, ...(statusPatch ?? {}) },
  };
  for (const listener of listeners) listener(latestSnapshot);
}

export function getLatestMobileConnectionSnapshot(): MobileConnectionSnapshot {
  return latestSnapshot;
}

export function subscribeMobileConnectionSnapshot(listener: (snapshot: MobileConnectionSnapshot) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function probeMobileConnections(force = false): Promise<MobileConnectionSnapshot> {
  if (inFlightProbe && !force) return inFlightProbe;
  const ticket = ++activeProbeEpoch;
  const contentProbe = (async () => {
    const config = await invoke<{ cloudEnabled?: boolean; settings?: { sync?: boolean }; error?: string }>("get_quick_journal_settings");
    if (activeProbeEpoch !== ticket) return;
    const syncActive = Boolean(config.cloudEnabled && config.settings?.sync !== false);
    const ossText = !config.cloudEnabled ? "未启用 OSS" : syncActive ? "已配置 OSS" : "已暂停同步";
    publishSnapshot({ ossText, ossError: syncActive ? config.error : undefined, statusPatch: { oss: syncActive } });
    const result = await invoke<{ items: QuickJournalItem[]; error?: string }>("list_quick_journal");
    if (activeProbeEpoch !== ticket) return;
    if (result.error) {
      publishSnapshot({ receiptsText: "暂时无法核对速记回执", journalSummary: null });
      return;
    }
    const rows = result.items.filter(item => !item.deleted);
    const today = rows.filter(item => item.record.date === todayKey()).length;
    const applied = rows.filter(item => item.applied).length;
    const uploadedOnly = rows.filter(item => item.uploaded && !item.applied).length;
    const localOnly = rows.length - applied - uploadedOnly;
    const receiptsText = rows.length
      ? `本机 ${localOnly} 条 · 已上传 ${uploadedOnly} 条 · 桌面已写入 ${applied} 条`
      : "暂无速记回执";
    publishSnapshot({
      receiptsText,
      journalSummary: { today, localOnly, uploadedOnly, applied },
      statusPatch: { pendingUpload: localOnly },
    });
  })().catch(() => {
    if (activeProbeEpoch === ticket) {
      publishSnapshot({ ossText: "状态未知", ossError: undefined, statusPatch: { oss: false } });
    }
  });

  const agentProbe = (async () => {
    const config = await personalCall<PersonalConnection | null>("config");
    if (activeProbeEpoch !== ticket) return;
    const label = config ? providerLabel(config.provider) + " 已配置" : "未配置";
    publishSnapshot({ modelApiText: label, statusPatch: { modelApi: Boolean(config), modelApiLabel: label } });
  })().catch(() => {
    if (activeProbeEpoch === ticket) {
      publishSnapshot({ modelApiText: "连接不可用", statusPatch: { modelApi: false, modelApiLabel: "连接不可用" } });
    }
  });

  const combined = Promise.all([contentProbe, agentProbe]).then(() => latestSnapshot).finally(() => {
    if (inFlightProbe === combined) inFlightProbe = null;
  });
  inFlightProbe = combined;
  return combined;
}

export function useMobileConnectionStatus(enabled: boolean, onStatus: (value: MobileLinkStatus) => void) {
  const latest = useRef(onStatus);
  latest.current = onStatus;
  useEffect(() => {
    if (!enabled) return;
    const unsub = subscribeMobileConnectionSnapshot(snapshot => latest.current(snapshot.status));
    const refresh = () => { void probeMobileConnections(true); };
    void probeMobileConnections(false);
    window.addEventListener(QUICK_JOURNAL_UPDATED, refresh);
    window.addEventListener("hub:personal-model-changed", refresh);
    return () => {
      unsub();
      window.removeEventListener(QUICK_JOURNAL_UPDATED, refresh);
      window.removeEventListener("hub:personal-model-changed", refresh);
    };
  }, [enabled]);
}

type Props = { onClose: () => void; onAgents: () => void; onContent: () => void; onStatus: (value: MobileLinkStatus) => void };

export function MobileConnectionSheet({onClose,onAgents,onContent,onStatus}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [snap, setSnap] = useState<MobileConnectionSnapshot>(getLatestMobileConnectionSnapshot);
  useModalFocus({active:true,containerRef:panel,onDismiss:onClose});
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const unsub = subscribeMobileConnectionSnapshot(next => {
      setSnap(next);
      onStatus(next.status);
    });
    void probeMobileConnections(true);
    return () => { unsub(); element?.close(); };
  },[onStatus]);
  return createPortal(<dialog ref={dialog} className="mobile-space-layer" aria-label="连接总览" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <section ref={panel} tabIndex={-1} className="mobile-space-menu bw-connections-sheet">
      <header><div><h2>连接总览 · 双链路独立状态</h2><small>内容同步（OSS）与个人模型 API互不阻塞</small></div><button onClick={onClose}>完成</button></header>
      <div className="bw-connection-cards">
        <button onClick={onContent}>
          <strong>1. 内容同步（阿里云 OSS ↔ 桌面 OS）</strong>
          <b className={`bw-receipt-pill ${snap.ossText === "已配置 OSS" ? "is-os" : "is-local"}`}>{snap.ossText}</b>
          <small>{snap.receiptsText || "查看同步设置与上传队列；桌面关机时速记仍安全保存在本机与 OSS。"}</small>
        </button>
        <button onClick={onAgents}>
          <strong>2. 助手（DeepSeek / OpenAI API）</strong>
          <b className={`bw-receipt-pill ${snap.status.modelApi ? "is-cloud" : "is-local"}`}>{snap.modelApiText}</b>
          <small>手机使用自己的 API Key 直接请求模型 · 点击打开助手</small>
        </button>
      </div>
    </section></dialog>,document.body);
}
