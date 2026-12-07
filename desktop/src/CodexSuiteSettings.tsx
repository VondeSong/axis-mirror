import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { RefreshCw } from "lucide-react";
import { CODEX_EFFORT_LABELS, loadCodexSuiteModels, modelProviderLabel, publishCodexNotice, saveCodexSuite, useCodexSuite, type CodexModel, type CodexSettings, type ModelProvider } from "./CodexSuite";
import "./CodexSuiteSettings.css";
import { CodexAccountsSettings } from "./CodexAccountsSettings";
import { useCodexAccounts } from "./CodexAccounts";
import { loadMemoryPreference } from "./AgentPreferences";
import { useSharedMemory } from "./useSharedMemory";
import { MemoryManager } from "./SharedMemory";
import { McpSettingsSection } from "./McpSettingsSection";
import { SettingsBadge, SettingsGroup, SettingsRow, SettingsSegments, SettingsSwitch } from "./SettingsInset";

type ProviderPanel = "codex" | "deepseek";

function AiProviders({ active, credential, configured, credentialError }: {
  active: boolean;
  credential: ReactNode;
  configured: boolean | null;
  credentialError: string;
}) {
  const accounts = useCodexAccounts(active);
  const [expanded, setExpanded] = useState<ProviderPanel>();
  const account = accounts.current;
  const toggle = (provider: ProviderPanel) => setExpanded(previous => previous === provider ? undefined : provider);
  return <SettingsGroup title="模型提供方">
    <SettingsRow title={<span>Codex · 本机外部 CLI</span>}
      badge={<SettingsBadge tone={account ? "ok" : accounts.error || accounts.requestError ? "warn" : "neutral"}>
        {account ? ["已连接", account.plan].filter(Boolean).join(" · ") : accounts.error || accounts.requestError ? "读取失败" : accounts.loaded ? "未登录" : "正在读取…"}
      </SettingsBadge>}
      detail={account ? [account.label, account.workspaceLabel].filter(Boolean).join(" · ") : "使用本机 Codex CLI 和已有登录"}>
      <button type="button" className="settings-inset-pill" aria-expanded={expanded === "codex"} onClick={() => toggle("codex")}>{expanded === "codex" ? "收起" : "管理账号"}</button>
    </SettingsRow>
    {expanded === "codex" && <div className="settings-inset-drawer"><CodexAccountsSettings active={active} /></div>}
    <SettingsRow title={<span>DeepSeek · 直接 API</span>} badge={<SettingsBadge tone={configured ? "ok" : credentialError ? "warn" : "neutral"}>
      {configured ? "密钥已安全保存" : credentialError ? "读取失败" : configured === null ? "正在读取…" : "未配置"}
    </SettingsBadge>} detail="直连 DeepSeek API，可用于标签综述和日常摘要">
      <button type="button" className="settings-inset-pill" aria-expanded={expanded === "deepseek"} onClick={() => toggle("deepseek")}>{expanded === "deepseek" ? "收起" : configured ? "更新密钥" : "配置密钥"}</button>
    </SettingsRow>
    {expanded === "deepseek" && <div className="settings-inset-drawer">{credential}{credentialError && <p role="alert">{credentialError}</p>}</div>}
  </SettingsGroup>;
}

function SharedMemorySettings() {
  const [selection, setSelection] = useState(loadMemoryPreference);
  const memory = useSharedMemory({ selection, onSelectionChange: setSelection, active: false, blocked: false });
  return <SettingsGroup title="规则与共享记忆">
    <SettingsRow title="跨对话共享记忆" detail="设置新对话是否使用共享记忆。单次对话仍可调整。">
      <div className="settings-inset-actions">
        <button type="button" className="settings-inset-pill" aria-expanded={memory.managerOpen}
          onClick={event => memory.managerOpen ? memory.closeManager() : memory.openManager(event.currentTarget)}>
          {memory.managerOpen ? "收起" : "管理记忆与规则 →"}
        </button>
        <SettingsSwitch label="跨对话共享记忆" checked={selection.enabled} disabled={memory.busy}
          onChange={enabled => memory.select({ ...selection, enabled })} />
      </div>
    </SettingsRow>
    {memory.managerOpen && <div className="settings-inset-drawer ai-inset-memory">
      <MemoryManager model={memory} materialsOnly={false} />
    </div>}
  </SettingsGroup>;
}

export function CodexSuiteSettings({ active = true }: {
  active?: boolean;
} = {}) {
  const suite = useCodexSuite(active);
  const [draft, setDraft] = useState<CodexSettings>(suite.settings);
  const [dirty, setDirty] = useState(false);
  const [models, setModels] = useState<CodexModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [credentialError, setCredentialError] = useState("");
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [credentialRevision, setCredentialRevision] = useState(0);
  const provider = (dirty ? draft : suite.settings).provider ?? "codex";
  useEffect(() => { if (!dirty && suite.loaded) setDraft(suite.settings); }, [suite.settings, suite.loaded, dirty]);
  useEffect(() => {
    if (!suite.loaded) return;
    let alive = true; setLoading(true); setCatalogLoaded(false); setModels([]); setCatalogError("");
    void loadCodexSuiteModels(provider, credentialRevision > 0).then(value => { if (alive) { setModels(value); setCatalogLoaded(true); } }).catch(reason => { if (alive) setCatalogError(String(reason)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [provider, suite.loaded, credentialRevision]);
  useEffect(() => {
    let alive = true;
    setCredentialError("");
    void invoke<{ deepseekConfigured: boolean }>("model_runtime", { args: { action: "credentialStatus" } })
      .then(value => { if (alive) setConfigured(value.deepseekConfigured); })
      .catch(reason => { if (alive) setCredentialError(String(reason)); });
    return () => { alive = false; };
  }, [credentialRevision]);
  const refresh = () => setCredentialRevision(value => value + 1);
  const change = (value: Partial<CodexSettings>) => { setDirty(true); setDraft(old => ({ ...old, ...value })); };
  const changeProvider = (next: ModelProvider) => {
    change({ provider: next, model: next === "deepseek" ? "deepseek-flash" : "", reasoningEffort: next === "deepseek" ? "none" : "", fast: false });
  };
  const selected = models.find(model => model.id === draft.model);
  const levels = selected?.reasoningLevels ?? [];
  const valid = provider === "codex" && !draft.model ? !draft.reasoningEffort && !draft.fast : !!selected && (!draft.reasoningEffort || levels.includes(draft.reasoningEffort)) && (!draft.fast || !!selected.fastDescription);
  const save = async () => {
    if (!valid || !suite.loaded || saving) return;
    setSaving(true);
    try { await saveCodexSuite(draft); setDirty(false); publishCodexNotice("模型设置已保存，后续请求使用新设置", "success"); }
    catch (reason) { publishCodexNotice(`保存模型设置失败：${String(reason)}`, "error", 6000); }
    finally { setSaving(false); }
  };
  const saveCredential = async (fromFile: boolean) => {
    if (credentialBusy) return;
    setCredentialBusy(true);
    try {
      let args: object;
      if (fromFile) {
        const path = await open({ title: "选择 DeepSeek 密钥文件", multiple: false, filters: [{ name: "文本文件", extensions: ["txt"] }] });
        if (!path) return;
        args = { action: "importCredential", path };
      } else args = { action: "setCredential", apiKey };
      await invoke("model_runtime", { args });
      setConfigured(true); setApiKey(""); refresh();
      publishCodexNotice("DeepSeek 密钥已保存到系统凭据库", "success");
    } catch (reason) { publishCodexNotice(String(reason), "error", 6000); }
    finally { setCredentialBusy(false); }
  };
  const credential = <div className="model-provider-credential">
    <label>API 密钥<input aria-label="DeepSeek API 密钥" type="password" autoComplete="new-password" value={apiKey} onChange={event => setApiKey(event.target.value)} placeholder={configured ? "已保存，输入新密钥可替换" : "输入 DeepSeek API 密钥"} disabled={credentialBusy} /></label>
    <div className="settings-inset-actions"><button type="button" className="settings-inset-primary" disabled={credentialBusy || !apiKey.trim()} onClick={() => void saveCredential(false)}>保存密钥</button><button type="button" className="settings-inset-pill" disabled={credentialBusy} onClick={() => void saveCredential(true)}>从文件导入</button></div>
    <small>{configured ? "密钥已保存到系统凭据库。" : "需要自己的 DeepSeek API 密钥。"}材料会发送给 DeepSeek，按提供方实际用量计费。</small>
  </div>;
  const modelControl = <select className="settings-inset-select" aria-label="模型" disabled={!suite.loaded || loading || saving} value={draft.model}
    onChange={event => change({ model: event.target.value, reasoningEffort: "", fast: false })}>
    {provider === "codex" && <option value="">CLI 默认模型</option>}
    {draft.model && !selected && <option value={draft.model}>{draft.model}（当前不可用）</option>}
    {models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
  </select>;
  const providerControl = <select className="settings-inset-select" aria-label="模型入口" disabled={!suite.loaded || saving}
    value={provider} onChange={event => changeProvider(event.target.value as ModelProvider)}>
    <option value="deepseek">DeepSeek · 直接 API</option><option value="codex">Codex · 外部 CLI</option>
  </select>;
  const speed = <select aria-label="速度" className="settings-inset-select" disabled={!selected?.fastDescription || saving}
    value={draft.fast ? "fast" : "standard"} onChange={event => change({ fast: event.target.value === "fast" })}>
    <option value="standard">标准速度</option>{selected?.fastDescription && <option value="fast">Fast</option>}
  </select>;
  const speedDetail = selected?.fastDescription ? selected.fastDescription.replace(/([\d.]+)x speed, increased usage/i, "$1 倍速，用量更多") : "Fast 由所选模型的实际能力决定";
  const saveControl = <button type="button" className="settings-inset-primary" disabled={!dirty || !suite.loaded || !valid || loading || saving}
    onClick={() => void save()}>{saving ? "正在保存…" : "保存模型设置"}</button>;
  const activeModel = `当前生效：${modelProviderLabel(suite.settings.provider)} · ${suite.settings.model || "CLI 默认模型"}`;
  return <section className="settings-category codex settings-inset-page ai-inset" aria-label="模型运行设置">
    <AiProviders active={active} credential={credential} configured={configured} credentialError={credentialError} />
    <SettingsGroup title="默认运行策略">
      <SettingsRow title="默认对话模型" detail="新建助手对话与调查任务的默认模型">
        <div className="settings-inset-actions ai-inset-model-controls">{providerControl}{modelControl}
          <button type="button" className="settings-inset-pill" aria-label="刷新模型" title="刷新模型" disabled={loading || saving} onClick={refresh}><RefreshCw size={14} className={loading ? "spin" : ""} aria-hidden="true" /></button>
        </div>
      </SettingsRow>
      <SettingsRow title="默认推理强度" detail="平衡响应速度和复杂问题的推理深度">
        <SettingsSegments label="推理强度" options={[["", selected?.defaultReasoning ? `默认（${CODEX_EFFORT_LABELS[selected.defaultReasoning] ?? selected.defaultReasoning}）` : "默认"], ...levels.map(level => [level, CODEX_EFFORT_LABELS[level] ?? level] as const)]}
          value={draft.reasoningEffort} disabled={!selected || !levels.length || saving} onChange={reasoningEffort => change({ reasoningEffort })} />
      </SettingsRow>
      <SettingsRow title="后台轻量任务模型" detail="适用于标签综述等 Hub 内置模型任务">
        <SettingsBadge>沿用模型设置</SettingsBadge>
      </SettingsRow>
      {provider === "codex" && <SettingsRow title="速度" detail={speedDetail}>{speed}</SettingsRow>}
      <SettingsRow title="同时运行上限" detail="所有入口共用上限。排队请求保留提交时的模型和参数。">
        <SettingsSegments label="同时运行数量" options={[["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]]} value={String(draft.maxConcurrent)}
          disabled={saving} onChange={count => change({ maxConcurrent: Number(count) })} />
      </SettingsRow>
      {(catalogError || suite.error) && <p role="alert" className="settings-inset-status">{catalogError || suite.error}</p>}
      {catalogLoaded && !valid && <p role="alert" className="settings-inset-status">所选模型或参数当前不可用，请调整后保存。</p>}
      <SettingsRow title={<small className="ai-inset-active-model">{suite.loaded ? activeModel : "正在读取模型设置…"}</small>}>{saveControl}</SettingsRow>
    </SettingsGroup>
    <SharedMemorySettings />
    <McpSettingsSection />
  </section>;
}
