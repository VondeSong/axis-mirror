import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import "./PersonalModelSettings.css";

export type PersonalProvider = "deepseek" | "openai";
type ReplySpeed = "standard" | "fast";
type SavedModel = { model: string; speed?: ReplySpeed };
type ModelOption = { id: string; name: string; fast: boolean };
export type PersonalConnection = SavedModel & { endpoint: string; binding: string; provider: PersonalProvider };
export const personalCall = <T,>(op: string, fields: Record<string, unknown> = {}) =>
  invoke<T>("cloud_agents", { action: { op: "personal", request: { ...fields, op } } });
export const providerLabel = (value?: string) => value === "openai" ? "OpenAI" : "DeepSeek";

export function PersonalModelSettings({ connection, onSaved, onCancel, openModel = false, connectionDetails }: {
  connection?: PersonalConnection | null;
  openModel?: boolean;
  connectionDetails?: ReactNode;
  onSaved: (connection: PersonalConnection) => void;
  onCancel: () => void;
}) {
  const [provider, setProvider] = useState<PersonalProvider>(connection?.provider ?? "deepseek");
  const [profiles, setProfiles] = useState<Partial<Record<PersonalProvider, SavedModel>>>(
    connection ? { [connection.provider]: connection } : {},
  );
  const [visible, setVisible] = useState(false);
  const [key, setKey] = useState("");
  const [models, setModels] = useState<ModelOption[]>();
  const [modelId, setModelId] = useState("");
  const [speed, setSpeed] = useState<ReplySpeed>("standard");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const submitLock = useRef(false);
  const keyHint = useId();
  const modelLabel = useId();
  const speedName = useId();
  const selected = models?.find(model => model.id === modelId);
  const verified = Boolean(selected);
  const saved = profiles[provider];
  const speedHint = provider === "openai"
    ? speed === "fast" ? "请求 OpenAI Fast，费用高于标准速度。可用性取决于项目的服务层级权限。" : "使用 OpenAI 标准费率。"
    : speed === "fast" ? "关闭 DeepSeek 思考，以更快获得回复。" : "沿用 DeepSeek 模型的默认思考模式。";
  const query = filter.trim().toLowerCase();
  const visibleModels = models?.filter(model => `${model.name} ${model.id}`.toLowerCase().includes(query));

  useEffect(() => {
    mounted.current = true;
    void personalCall<typeof profiles>("profiles")
      .then(value => { if (mounted.current) setProfiles(current => ({ ...current, ...value })); })
      .catch(() => { /* A new key can still be validated on this screen. */ });
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!openModel || !connection) return;
    let live = true;
    setBusy(true);
    void personalCall<ModelOption[]>("models", {provider: connection.provider, key: ""}).then(list => {
      if (!live) return;
      const current = list.find(item => item.id === connection.model) ?? list[0];
      if (!current) return;
      setModels(list); setModelId(current.id);
      setSpeed(current.fast && current.id === connection.model ? connection.speed ?? "standard" : "standard");
    }).catch(e => { if (live) setError(String(e)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [openModel, connection]);
  function chooseProvider(next: PersonalProvider) {
    if (next === provider) return;
    setProvider(next);
    setVisible(false);
    setKey("");
    setError("");
  }

  function editKey() {
    setModels(undefined);
    setFilter("");
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitLock.current || (!key.trim() && !saved)) return;
    submitLock.current = true;
    setBusy(true);
    setError("");
    try {
      if (!selected) {
        const list = await personalCall<ModelOption[]>("models", { provider, key: key.trim() });
        if (!mounted.current) return;
        const next = list.find(model => model.id === saved?.model) ?? list[0];
        if (!next) throw new Error("该密钥下没有可用于对话的模型。");
        setModels(list);
        setModelId(next.id);
        setSpeed(next.fast && next.id === saved?.model ? saved.speed ?? "standard" : "standard");
        return;
      }
      const value = await personalCall<PersonalConnection>("connect", {
        provider, key: key.trim(), model: selected.id, speed,
      });
      if (!mounted.current) return;
      setKey("");
      window.dispatchEvent(new Event("hub:personal-model-changed"));
      await onSaved(value);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      submitLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <form className="personal-model-form" aria-label="个人模型设置" aria-busy={busy} onSubmit={submit}>
    {selected ? <>
      <div className="personal-model-verified">
        <span className="personal-model-status-dot" aria-hidden="true" /><strong>{providerLabel(provider)}</strong><span>密钥已验证</span>
        <button type="button" className="personal-model-quiet" disabled={busy} onClick={editKey}>更换密钥</button>
      </div>
      <div className="personal-model-card">
        <div className="personal-model-row">
          <span className="personal-model-label" id={modelLabel}>模型</span>
          <details className="personal-model-picker" onToggle={event => {
            if (!event.currentTarget.open) setFilter("");
          }}>
            <summary aria-labelledby={modelLabel + " " + modelLabel + "-value"}>
              <span id={modelLabel + "-value"}>{selected.name}{selected.id !== selected.name && <small>{selected.id}</small>}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </summary>
            {(models?.length ?? 0) > 8 && <input type="search" className="personal-model-filter" aria-label="搜索模型"
              placeholder="搜索模型" value={filter} onChange={event => setFilter(event.target.value)} />}
            <div className="personal-model-options">
              {visibleModels?.map(model => <button key={model.id} type="button" disabled={busy}
                aria-pressed={model.id === modelId} onClick={event => {
                  if (model.id !== modelId) {
                    setModelId(model.id);
                    setSpeed("standard");
                    setError("");
                  }
                  const picker = event.currentTarget.closest("details");
                  if (picker) {
                    picker.open = false;
                    picker.querySelector("summary")?.focus();
                  }
                }}>
                <span>{model.name}{model.id !== model.name && <small>{model.id}</small>}</span>
                {model.id === modelId && <Check size={15} aria-hidden="true" />}
              </button>)}
              {!visibleModels?.length && <p>没有匹配的模型。</p>}
            </div>
          </details>
        </div>
        <div className="personal-model-row personal-model-speed" role="group" aria-label="回复速度">
          <span className="personal-model-label" aria-hidden="true">回复速度</span>
          <div className="personal-model-segment">
            <label><input type="radio" name={speedName} disabled={busy} checked={speed === "standard"} onChange={() => setSpeed("standard")} />标准</label>
            {selected.fast && <label><input type="radio" name={speedName} disabled={busy} checked={speed === "fast"} onChange={() => setSpeed("fast")} />快速</label>}
          </div>
        </div>
      </div>
      <p className="personal-model-note">{speedHint}</p>
    </> : <>
      <div className="personal-model-card">
        <div className="personal-model-row" role="group" aria-label="提供商">
          <span className="personal-model-label" aria-hidden="true">提供商</span>
          <div className="personal-model-segment">
            {(["deepseek", "openai"] as const).map(value => <button key={value} type="button" disabled={busy}
              aria-pressed={provider === value} onClick={() => chooseProvider(value)}>{providerLabel(value)}</button>)}
          </div>
        </div>
        <div className="personal-model-row personal-model-key">
          <label htmlFor={keyHint + "-input"} className="personal-model-label">API 密钥</label>
          <input id={keyHint + "-input"} type={visible ? "text" : "password"} value={key} disabled={busy} required={!saved} maxLength={2048}
            onChange={event => { setKey(event.target.value); setError(""); }} autoComplete="off"
            autoCapitalize="none" spellCheck={false} aria-describedby={keyHint}
            placeholder={saved ? "已保存，留空沿用" : "粘贴密钥"} />
          <button type="button" disabled={busy} aria-label={visible ? "隐藏密钥" : "显示密钥"} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? "隐藏" : "显示"}</button>
        </div>
      </div>
      <p className="personal-model-note" id={keyHint}>验证后显示可用模型。密钥保存在本机。</p>
    </>}
    {error && <p className="personal-model-error" role="alert">{error}</p>}
    {connectionDetails}
    <div className="personal-model-actions">
      <button type="button" className="personal-model-quiet" disabled={busy} onClick={onCancel}>取消</button>
      <button type="submit" className="personal-model-primary" disabled={busy || (!key.trim() && !saved)}>
        {busy ? verified ? "正在保存…" : "正在读取模型…" : verified ? "保存配置" : "验证密钥"}
      </button>
    </div>
    {verified && <p className="personal-model-note personal-model-privacy">发送消息时，对话和所选材料会直接发给 {providerLabel(provider)}。</p>}
  </form>;
}
