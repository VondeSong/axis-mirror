import {
  invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Archive,
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Check,
  Clock3,
  Cloud,
  LockKeyhole,
  Download,
  Globe,
  Image,
  LoaderCircle,
  MessageSquare,
  MoreHorizontal,
  PanelLeft,
  Paperclip,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Square,
  Grid2X2,
  SquareCheck,
  Video,
  X,
} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { todayKey } from "./ActionEvidence";
import { CloudMarkdownTable } from "./CloudMarkdownTable";
import { MobileNavigation, type MobileAgentNavigation } from "./MobileNavigation";
import { loadComposerDrafts, saveComposerDraft, type ComposerDraft } from "./CloudAgentDrafts";
import {
  exactPackedMaterialBytes,
  formatMaterialKb,
  imageUpload,
  MAX_MATERIAL_BYTES,
  outbox,
  setOutboxDelivery,
  stripMaterialKey,
  uploadSize,
  videoUploads,
  type AgentContextMode,
  type CloudSkillPayload,
  type DraftTurn,
  type MaterialSnapshot,
  type ParsedMaterialBundle,
  type PrepareMaterialsResult,
  type RecallMaterialsResult,
  type Upload,
} from "./CloudAgentMedia";
import { ActivityDisclosureProvider, AgentActivity } from "./AgentActivity";
import { mobileAgentActivity, mobileContextReceipt, mobileModelSteps as modelSteps, type MobileAgentProgress as Progress, type MobileModelStep as ModelStep } from "./MobileAgentActivity";
import "./AgentInvestigation.css";
import "./AgentAssistantRefinement.css";
import "./CloudAgents.css";
import { MobileAgentConnections, useMobileAgentLinks } from "./MobileAgentConnections";
import { MobileSessionSheet } from "./MobileSessionSheet";
import { mobileTasks, saveMobileTask } from "./MobileInsightTasks";
import { CloudAgentSheet, CloudAnswerNote, CloudMaterialPicker, currentCloudHistoryState } from "./CloudAgentMaterials";
import { AgentAnswerActions } from "./AgentAnswerActions";
import { runtimeCapabilities } from "./RuntimePlatform";
import { CloudSkillSheet, modelLabel, type CloudAccount, type ModelSelection, type SkillChoice } from "./CloudAgentPreferences";
import { PersonalModelSettings, personalCall, providerLabel, type PersonalConnection } from "./PersonalModelSettings";

type Connection = { endpoint: string; binding: string; provider?: PersonalConnection["provider"]; model?: string; speed?: PersonalConnection["speed"] };
type Account = CloudAccount;
export type CloudThreadSummary = { id: string; title: string; updated: number; archived?: boolean; preview?: string; status?: Turn["status"]; matches?: boolean | number | null };
type Summary = CloudThreadSummary;
export type CloudContinuationPayload = { threadId: string; title: string; text: string };
export type CloudEmbedRequest = { token: number; mode: "thread" | "new" | "settings" | "list"; threadId?: string };
type Attachment = { id: string; name: string; seconds?: number | null };
type Turn = { id: string; attempt?: string; seq: number; created?: number; text: string; answer: string; error?: string; status: "queued" | "running" | "stopping" | "completed" | "failed" | "stopped"; attachments: Attachment[]; material?: MaterialSnapshot; progress?: Progress; selection?: ModelSelection | null };
type Thread = Summary & { turns: Turn[]; before: number | null; skill?: { name: string; version: string; paths: string[] } | null; selection?: ModelSelection | null };
type CacheState = {cached?:boolean;cachedAt?:number;cacheWarning?:string;accessDenied?:boolean;error?:string};
type Snapshot = CacheState & { thread: Thread | null; account?: Account };
type Delivery = { turn: string; phase: "sending" | "checking" | "accepted" | "rejected"; error?: string };
type ChatView = "chat" | "materials" | "results";
const chatView = (value: unknown): ChatView => value === "materials" || value === "results" ? value : "chat";
const active = (turn?: Pick<Turn, "status">) => turn && ["queued", "running", "stopping"].includes(turn.status);
const processKey = (turn: Turn) => `${turn.id}/${turn.attempt ?? ""}`;
const stepLabel = (kind: ModelStep["kind"]) => kind === "thinking" ? "模型思考内容" : kind === "summary" ? "模型公开摘要" : undefined;
const statusText = { queued: "本机已接收，等待执行", running: "正在回复", stopping: "等待停止确认", completed: "已完成", failed: "未完成", stopped: "已停止" };
const mobileModelNames: Record<string, string> = { "deepseek-flash": "DeepSeek V4.1 Flash", "deepseek-v4-pro": "DeepSeek V4 Pro" };
const mobileModelLabel = (id: string) => mobileModelNames[id] || modelLabel(id);
const localMaterialCall = <T,>(op: string, fields: Record<string, unknown> = {}) => invoke<T>("cloud_agents", { action: { op, ...fields } });
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const attachmentLabel = (file: { name: string; seconds?: number | null }) => file.seconds == null ? file.name : `${file.name} · ${file.seconds.toFixed(2)} 秒`;
const asImage = (file: Upload) => `data:${file.mime};base64,${file.data}`;
const stamp = (value: number) => new Date(value).toLocaleString("zh-CN", new Date(value).toDateString() === new Date().toDateString() ? { hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric" });

function dataUrlToFile(src: string, name: string): File | null {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(src);
  if (!match) return null;
  const binary = atob(match[2].replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type: match[1] });
}

function buildLocalContinuation(title: string, turns: Turn[]): string {
  const parts: string[] = [`【来自个人模型会话：${title}】`];
  const recent = turns.slice(-2);
  for (const turn of recent) {
    if (turn.text.trim()) parts.push(`提问：${turn.text.trim()}`);
    if (turn.status === "completed" && turn.answer.trim()) parts.push(`模型回复：${turn.answer.trim()}`);
  }
  const full = parts.join("\n\n");
  if (full.length <= 2350) return full;
  return full.slice(0, 2320) + "\n…（已截断，完整内容请回到本机会话查看）";
}

function AttachmentPreview({ file, local, onAttachToLocal, call }: { call: typeof localMaterialCall; file: Attachment; local?: Upload; onAttachToLocal?: (file: File) => void }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const imageSrc = local ? asImage(local) : url;
  async function toggle() {
    setOpen(true);
    if (url || local || loading) return;
    setError("");
    setLoading(true);
    try { setUrl((await call<{ url: string }>("attachment", { id: file.id })).url); }
    catch (failure) { setError(errorText(failure)); }
    finally { setLoading(false); }
  }
  return <div className="cloud-agent-attachment">
    <button type="button" onClick={() => void toggle()} aria-haspopup="dialog">
      {local ? <img className="cloud-agent-thumbnail" src={asImage(local)} alt="" /> : <Image size={17} />}
      <span>{attachmentLabel(file)}</span>
    </button>
    {open && <CloudAgentSheet title={attachmentLabel(file)} compact onClose={() => setOpen(false)}>
      {imageSrc ? <>
        <img className="cloud-agent-preview" src={imageSrc} alt={attachmentLabel(file)} />
        {!runtimeCapabilities.mobile && <footer className="cloud-agent-attachment-footer">
          <a className="cloud-agent-attachment-link" href={imageSrc} download={file.name}><Download size={14} aria-hidden="true"/>保存图片副本</a>
          {onAttachToLocal && <button type="button" onClick={() => {
            const prepared = dataUrlToFile(imageSrc, file.name);
            if (!prepared) { setError("暂不支持将此格式图片添加到本机对话。"); return; }
            onAttachToLocal(prepared);
            setOpen(false);
          }}>带入本机对话</button>}
        </footer>}
      </> :
        error ? <><p role="alert">{error}</p><button type="button" onClick={() => void toggle()}>重新读取图片</button></> :
          <p role="status">正在读取图片…</p>}
    </CloudAgentSheet>}
  </div>;
}

function elapsedLabel(ms: number) {
  return ms < 1000 ? `${ms} 毫秒` : `${Number((ms / 1000).toFixed(1))} 秒`;
}

function RequestReceipts({ turn }: { turn: Turn }) {
  const requests = turn.progress?.requests;
  if (!requests?.length) return null;
  return <ol>{requests.map((request, index) => <li key={index}>
      {turn.selection?.model && `${mobileModelLabel(turn.selection.model)} · `}
      {"status" in request ? `HTTP ${request.status} · 收到响应头` :
        request.failure === "timeout" ? "等待响应超时" : "连接失败，未收到响应头"} · {elapsedLabel(request.elapsedMs)}
      {"status" in request && request.error && <> · {request.error}</>}
      {"status" in request && request.requestId && <> · 请求编号 <code>{request.requestId}</code></>}
    </li>)}</ol>;
}

function MobileTurnFailure({ turn, keyRejected, actions, draft, canRetry }: { turn: Turn; keyRejected: boolean; actions: ReactNode; draft?: ReactNode; canRetry: boolean }) {
  const error = turn.error || (turn.status === "stopped" ? "已停止生成" : "模型未返回完整回复");
  const code = error.match(/（([a-z][a-z0-9_.-]+)）。?$/i);
  return <section className="bw-turn-failure" data-status={keyRejected ? "auth" : turn.status} aria-label="本轮请求状态">
    {draft && <strong className="bw-partial-label">已保留部分回复 · {turn.status === "stopped" ? "已停止" : "未完整接收"}</strong>}
    <p role="status">{code ? error.slice(0, code.index).replace(/[，。\s]+$/, "") + "。" : error}</p>
    {draft && canRetry && <small>重新请求会替换本轮的部分回复，可先复制草稿。</small>}
    {draft && <details className="bw-partial-preview"><summary>查看草稿预览<ChevronDown size={13} aria-hidden="true"/></summary>
      {draft}<AgentAnswerActions text={turn.answer} label="草稿" buttonText="复制草稿" showLabel/>
    </details>}
    <div className="bw-turn-failure-actions">{actions}</div>
  </section>;
}

type SnapshotItem = ParsedMaterialBundle["items"][number];
function MaterialSnapshotList({ items, onOpen }: { items: SnapshotItem[]; onOpen: (item: SnapshotItem) => void }) {
  if (!items.length) return null;
  return <ul className="bw-context-snapshots" aria-label="本轮资料快照">{items.map((item, index) => <li key={index}>
    <button type="button" aria-label={`查看资料：${item.title}`} onClick={() => onOpen(item)}>
      <FileText size={14} aria-hidden="true"/><span>{item.title}</span><small>{item.source}</small><ChevronRight size={12} aria-hidden="true"/>
    </button>
  </li>)}</ul>;
}

function MobileRunProgress({ turn, provider, waitingToStop, legacyNoMaterial, onOpen }: {
  turn: Turn; provider?: PersonalConnection["provider"]; waitingToStop: boolean; legacyNoMaterial: boolean; onOpen: (item: SnapshotItem) => void;
}) {
  const run = mobileAgentActivity(turn, provider, legacyNoMaterial);
  const context = run.materialContext;
  const delivery = waitingToStop || turn.status === "stopping" ? statusText.stopping
    : turn.status === "queued" ? statusText.queued : undefined;
  const failed = turn.status === "failed" || turn.status === "stopped";
  const code = failed && turn.error?.match(/（([a-z][a-z0-9_.-]+)）。?$/i)?.[1];
  const requestDetails = failed || turn.selection?.model || turn.progress?.requests?.length ? <details className="bw-request-details">
    <summary>请求详情<ChevronRight size={13} aria-hidden="true"/></summary>
    <div>原请求 <code>{turn.id}</code></div>
    {turn.selection?.model && <div>{provider && `${providerLabel(provider)} · `}{mobileModelLabel(turn.selection.model)}</div>}
    {turn.selection?.speed && <div>{turn.selection.speed === "fast" ? "快速" : "标准"}</div>}
    {turn.selection?.effort && <div>推理强度 · {turn.selection.effort}</div>}
    {code && <div>服务商错误码 <code>{code}</code></div>}
    {turn.attachments.length > 0 && <div>{turn.attachments.length} 个附件</div>}
    <RequestReceipts turn={turn}/>
  </details> : undefined;
  return <>
    {delivery && <p className="cloud-agents-answer-state" role="status">{delivery}</p>}
    {(turn.status !== "queued" || run.events.length > 0) &&
      <AgentActivity value={run} mobile showLiveAnswer={false} extraOptions={requestDetails} contextReceipt={context && {
        eventId: "material", hint: context.hint, content: <MaterialSnapshotList items={context.items} onOpen={onOpen}/>,
      }}/>}
  </>;
}

function RunProgress({ turn, waitingToStop }: { turn: Turn; waitingToStop: boolean }) {
  const [open, setOpen] = useState(false);
  const { progress } = turn;
  const steps = modelSteps(progress);
  const state = waitingToStop ? statusText.stopping : statusText[turn.status];
  const latest = steps[steps.length - 1]?.text.trim().split(/\r?\n/, 1)[0].replace(/^#+\s+/, "").replace(/\*\*/g, "");
  return <>
    <button type="button" className="cloud-agents-process" aria-label="查看运行过程" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {active(turn) ? <LoaderCircle size={15} className="cloud-agents-spinner"/> : <Clock3 size={15}/>}
      <span>{latest || (active(turn) ? state : "运行过程")}</span><ChevronRight size={14}/>
    </button>
    {open && <CloudAgentSheet title="运行过程" compact onClose={() => setOpen(false)}>
      <div className="cloud-agents-progress-meta"><span>个人模型</span>
        {progress?.startedAt && progress.finishedAt && <span>{Math.max(1, Math.round((progress.finishedAt - progress.startedAt) / 1000))} 秒</span>}
      </div>
      {steps.length > 0 ? <ol className="cloud-agents-timeline" aria-label="模型进度">{steps.map((step, index) =>
        <li key={index}>{stepLabel(step.kind) && <strong>{stepLabel(step.kind)} </strong>}{step.text}</li>)}</ol>
        : <p>{active(turn) ? "等待模型回复。" : "本轮没有可显示的模型摘要。"}</p>}
      <p className="cloud-agents-progress-state" role="status">
        {active(turn) && <LoaderCircle size={15} className="cloud-agents-spinner"/>}{state}
      </p>
    </CloudAgentSheet>}
  </>;
}

export type CloudCatalogUpdate = { threads: CloudThreadSummary[]; account?: Account; threadManagement: boolean; endpoint?: string };

export default function CloudAgents({
  onClose,
  onOpenTask,
  onOpenJournal,
  selectedLibraryIds = null,
  scopeLabel,
  onOpenScope,
  headerActions,
  initialSettings = false,
  openRecentOnEntry = false,
  mobileDock,
  incomingDraft = "",
  settingsReturnFocus,
  onPersonalSaved,
  embedded = false,
  request,
  onBackToLocal,
  onContinueInLocal,
  onAttachImageToLocal,
  onCatalogUpdated,
}: {
  onClose?: () => void;
  onOpenTask?: (id: string) => void;
  onOpenJournal?: (recordId: string) => void;
  selectedLibraryIds?: string[] | null;
  scopeLabel?: string;
  onOpenScope?: () => void;
  headerActions?: ReactNode;
  initialSettings?: boolean;
  openRecentOnEntry?: boolean;
  mobileDock?: MobileAgentNavigation & { expanded: boolean; setExpanded: (expanded: boolean) => void };
  incomingDraft?: string;
  settingsReturnFocus?: "sessions" | "model";
  onPersonalSaved?: (incomingDraft: string | undefined, returnFocus: "sessions" | "model") => void;
  embedded?: boolean;
  request?: CloudEmbedRequest;
  onBackToLocal?: () => void;
  onContinueInLocal?: (payload: CloudContinuationPayload) => void;
  onAttachImageToLocal?: (file: File) => void;
  onCatalogUpdated?: (update: CloudCatalogUpdate) => void;
}) {
  const [convertedTasks, setConvertedTasks] = useState<Record<string, string>>({});
  const mobile = runtimeCapabilities.mobile;
  const desktopEmbedded = embedded && !mobile;
  const [connection, setConnection] = useState<Connection | null>();
  const call = <T,>(op: string, fields: Record<string, unknown> = {}) =>
    ["skillVersions", "prepareSkill", "prepareMaterials", "recallMaterials"].includes(op)
      ? localMaterialCall<T>(op, fields) : personalCall<T>(op, { binding: connection?.binding, ...fields });
  const [openModel, setOpenModel] = useState(false);
  const links = useMobileAgentLinks(mobile);
  const [checkedApiFailure, setCheckedApiFailure] = useState("");
  const [settings, setSettings] = useState(initialSettings || request?.mode === "settings");
  const [chatOpen, setChatOpen] = useState(!initialSettings && (request?.mode === "thread" || request?.mode === "new"));
  const [view, setView] = useState<ChatView>("chat");
  const settingsTrigger = useRef<HTMLElement | null>(null);
  const sessionTrigger = useRef<HTMLButtonElement>(null);
  const [sheet, setSheet] = useState<"mode" | "attachments" | "attachment-skills" | "skills" | "sessions">();
  const [sessionSearch, setSessionSearch] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [catalogQuery, setCatalogQuery] = useState<string>();
  const [scope, setScope] = useState<"active" | "archived" | "all">("active");
  const [management, setManagement] = useState(false);
  const [rename, setRename] = useState<string>();
  const [updating, setUpdating] = useState(false);
  const [catalog, setCatalog] = useState<Summary[]>([]);
  const allSessions = useRef<{ binding: string; items: Summary[] } | undefined>(undefined);
  const [selected, setSelected] = useState<string | undefined>(!initialSettings && request?.mode === "thread" ? request.threadId : undefined);
  const lastRequestToken = useRef(request?.token ?? 0);
  const onCatalogUpdatedRef = useRef(onCatalogUpdated);
  onCatalogUpdatedRef.current = onCatalogUpdated;
  const [snapshot, setSnapshot] = useState<Thread>();
  const [earlier, setEarlier] = useState<Turn[]>([]);
  const [before, setBefore] = useState<number | null>();
  const [account, setAccount] = useState<Account>();
  const [modelSelection, setModelSelection] = useState<ModelSelection>();
  const [skillError, setSkillError] = useState("");
  const [network, setNetwork] = useState("");
  const [notice, setNotice] = useState("");
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Upload[]>([]);
  const [material, setMaterial] = useState<MaterialSnapshot>();
  const [materials, setMaterials] = useState<MaterialSnapshot[]>([]);
  const [contextMode, setContextMode] = useState<AgentContextMode>("auto-rag");
  const [recalling, setRecalling] = useState(false);
  const [materialPicker, setMaterialPicker] = useState(false);
  const [skills, setSkills] = useState<SkillChoice[]>();
  const [skillVersion, setSkillVersion] = useState("");
  const [skillPaths, setSkillPaths] = useState<string[]>([]);
  const [pending, setPending] = useState<DraftTurn>();
  const [delivery, setDelivery] = useState<Delivery>();
  const [confirmedUpload, setConfirmedUpload] = useState<DraftTurn>();
  const [waitingToStop, setWaitingToStop] = useState<string>();
  const [preview, setPreview] = useState<Upload | MaterialSnapshot | { title: string; source: string; text: string }>();
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [syncVersion, refresh] = useState(0);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const [compactAi, setCompactAi] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const focusNavigation = useRef(false);
  const integratedDock = Boolean(mobile && mobileDock);
  const measureReadingPosition = useCallback((messages: HTMLDivElement) => {
    if (!integratedDock) return;
    const remaining = messages.scrollHeight - messages.clientHeight - messages.scrollTop;
    setAwayFromLatest(remaining > 48);
    setCompactAi(messages.scrollTop > 26 && remaining > 20);
  }, [integratedDock]);
  const isFollowing = useCallback(() => follow.current, []);
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const focusComposerOnReturn = useRef(mobileDock?.expanded === true);
  const composeOnEntry = useRef(mobileDock?.expanded === true);
  const listScroll = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const historyOwner = useRef(
    mobile && window.history.state?.hubCloudAgentChat && typeof window.history.state?.hubCloudAgentOwner === "string"
      ? window.history.state.hubCloudAgentOwner as string
      : crypto.randomUUID(),
  );
  const afterInnerBack = useRef<(() => void) | undefined>(undefined);
  const bindingRef = useRef<string | undefined>(undefined);
  const selectedLibraryIdsRef = useRef<string[] | null>(selectedLibraryIds);
  selectedLibraryIdsRef.current = selectedLibraryIds;
  const scopeSignature = selectedLibraryIds === null ? "*" : selectedLibraryIds.join("\u0000");
  const scopeSignatureRef = useRef(scopeSignature);
  scopeSignatureRef.current = scopeSignature;
  const drafts = useRef(new Map<string, ComposerDraft>());
  const draftOwner = useRef<string | undefined>(undefined);
  const [draftsReady, setDraftsReady] = useState(false);
  const normalizeDraftMaterials = (draft?: ComposerDraft): MaterialSnapshot[] =>
    draft?.materials?.length ? draft.materials : draft?.material ? [draft.material] : [];
  const normalizeDraftMode = (draft?: ComposerDraft, mats: MaterialSnapshot[] = []): AgentContextMode =>
    draft?.contextMode ?? (mats.length > 0 ? "manual" : "auto-rag");
  const current = snapshot?.id === selected ? snapshot : undefined;
  const last = current?.turns[current.turns.length - 1];
  const binding = connection?.binding;
  const composerOwner = binding ?? (mobile && connection === null ? "unconfigured" : undefined);
  bindingRef.current = binding;
  const autoOpenedFor = useRef<string | undefined>(undefined);
  const known = Boolean(current || selected && catalog.some(item => item.id === selected));
  const localPending = pending?.thread === selected ? pending : undefined;
  const displayedPending = localPending && !current?.turns.some(turn => turn.id === localPending.turn) ? localPending : undefined;
  const currentDelivery = delivery?.turn === pending?.turn ? delivery ?? pending?.delivery : pending?.delivery;
  const deliveryPhase = currentDelivery?.phase ?? "checking";
  const legacyPending = Boolean(connection?.provider && pending && !pending.selection?.speed);
  const canPutBack = deliveryPhase === "rejected" || deliveryPhase === "prepared" || (legacyPending && deliveryPhase === "checking");
  const chosenSkill = skills?.find(skill => skill.methodVersion === skillVersion);
  const boundSkill = current?.skill;
  const archived = Boolean(current?.archived ?? catalog.find(item => item.id === selected)?.archived);

  const listSearch = mobile && sheet === "sessions" ? sessionSearch : search;
  useLayoutEffect(() => {
    if (allSessions.current && allSessions.current.binding !== binding) {
      allSessions.current = undefined;
      setCatalog([]);
      setCatalogQuery(undefined);
    }
  }, [binding]);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(listSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [listSearch]);
  useEffect(() => {
    if (!chatOpen && list.current) list.current.scrollTop = listScroll.current;
  }, [chatOpen, settings]);
  useLayoutEffect(() => {
    if ((chatOpen || connection === null) && view === "chat" && focusComposerOnReturn.current && textarea.current && !textarea.current.disabled) {
      focusComposerOnReturn.current = false;
      textarea.current.focus();
    }
    if (!mobileDock?.expanded && focusNavigation.current) {
      focusNavigation.current = false;
      dock.current?.querySelector<HTMLButtonElement>(".mobile-dock-ai")?.focus({ preventScroll: true });
    }
  }, [chatOpen, connection, draftsReady, busy, preparing, view, selected, known, catalogQuery, mobileDock?.expanded]);
  useLayoutEffect(() => {
    const input = textarea.current;
    if (!mobileDock?.expanded || !input || globalThis.CSS?.supports?.("field-sizing", "content")) return;
    // Older Android WebViews need an explicit height when a draft wraps or is restored.
    const fitDraft = () => {
      input.style.height = "0px";
      input.style.height = input.scrollHeight + "px";
    };
    fitDraft();
    window.addEventListener("resize", fitDraft);
    return () => { window.removeEventListener("resize", fitDraft); input.style.height = ""; };
  }, [mobileDock?.expanded, text, chatOpen, view, settings, contextMode]);
  useEffect(() => {
    if (!mobile) return;
    currentCloudHistoryState();
    const pop = () => {
      const state = currentCloudHistoryState();
      // Returning from a nested sheet keeps its parent dialog and unsaved form mounted.
      if (state?.hubCloudDialog) return;
      const own = state?.hubCloudAgentOwner === historyOwner.current;
      const action = afterInnerBack.current;
      afterInnerBack.current = undefined;
      const open = own && Boolean(state?.hubCloudAgentChat);
      if (action && (open || !bindingRef.current || state?.hubMobileRoute === "agents")) {
        action();
        return;
      }
      setChatOpen(open);
      const next = open ? chatView(state?.hubCloudAgentView) : "chat";
      setView(next);
      if (open) remember(selectedRef.current, next);
      setSettings(own && Boolean(state?.hubCloudAgentSettings));
      setRename(undefined);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [mobile]);

  async function showSkills() {
    setSkillError("");
    try {
      const latest = await call<SkillChoice[]>("skillVersions");
      setSkills(current => {
        const pinned = current?.find(item => item.methodVersion === skillVersion);
        return pinned && !latest.some(item => item.methodVersion === pinned.methodVersion) ? [...latest, pinned] : latest;
      });
    }
    catch (error) { setSkillError(errorText(error)); }
  }

  useEffect(() => {
    let live = true;
    void call<Connection | null>("config").then(value => {
      if (live) { setConnection(value); }
    }).catch(error => { if (live) { setConnection(null); setNotice(errorText(error)); } });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!composerOwner || initialSettings) return;
    let live = true;
    draftOwner.current=undefined;
    setDraftsReady(false);
    void Promise.all([binding ? outbox(binding) : Promise.resolve(undefined), mobile ? loadComposerDrafts(composerOwner) : Promise.resolve(new Map<string,ComposerDraft>())]).then(([saved,stored]) => {
      if (!live) return;
      drafts.current=stored;draftOwner.current=composerOwner;setDraftsReady(true);
      if (!binding) {
        const draft = stored.get("new");
        setText(draft?.text ?? "");
        setAttachments(draft?.attachments ?? []);
        const restored = normalizeDraftMaterials(draft);
        setMaterials(restored);
        setContextMode(normalizeDraftMode(draft, restored));
        setSkillVersion(draft?.skillVersion ?? "");
        setSkillPaths(draft?.skillPaths ?? []);
        return;
      }
      if (saved) setPending(saved);
      if (!mobile) {
        if (saved && (!desktopEmbedded || !request)) select(saved.thread, false, true);
        return;
      }
      if (incomingDraft) {
        const existing = stored.get("new");
        stored.set("new", {
          attachments: [], skillVersion: "", skillPaths: [], ...existing,
          text: existing?.text ?? incomingDraft,
          keepsEmptyText: true,
        });
        select(undefined, false, true);
        return;
      }
      const state = window.history.state;
      const ownedChat = state?.hubCloudAgentOwner === historyOwner.current && state.hubCloudAgentChat;
      let previous: { thread?: string; view?: ChatView | "list" } | null = null;
      try { previous = JSON.parse(localStorage.getItem("hub-cloud-last:" + binding) || "null"); } catch { /* Ignore an invalid preference. */ }
      if (!ownedChat && previous?.view === "list") {
        if (composeOnEntry.current) select(undefined, false, true);
        return;
      }
      const entry = ownedChat
        ? { thread: state.hubCloudAgentThread, view: state.hubCloudAgentView }
        : previous;
      const id = typeof entry?.thread === "string" ? entry.thread : saved?.thread ?? (stored.has("new") ? "new" : undefined);
      if (id === undefined) return;
      const threadId = id === "new" ? undefined : id;
      select(threadId, false, true);
      if (composeOnEntry.current && !ownedChat) return;
      if (ownedChat && state.hubCloudAgentPane) {
        setView(chatView(entry?.view));
        remember(threadId, chatView(entry?.view));
      } else if (entry?.view === "materials") {
        changeView("materials", threadId);
      } else if (entry?.view === "results") {
        changeView("results", threadId);
      }
    }).catch(() => { if (live) setNotice("无法读取本机草稿或待重试的消息。原数据已保留，请重新打开后重试。"); });
    return () => { live = false; };
  }, [composerOwner]);

  useEffect(() => {
    if (!desktopEmbedded || !request || request.token === lastRequestToken.current) return;
    lastRequestToken.current = request.token;
    if (request.mode === "settings") {
      setSettings(true);
      setNotice("");
    } else if (request.mode === "list") {
      setSettings(false);
      setRename(undefined);
      setChatOpen(false);
      setView("chat");
    } else if (request.mode === "new") {
      select(undefined);
    } else if (request.mode === "thread" && request.threadId) {
      select(request.threadId);
    }
  }, [desktopEmbedded, request]);

  useEffect(() => {
    if (!mobile || !composerOwner || (binding && !chatOpen) || busy || draftOwner.current !== composerOwner) return;
    const id = selected ?? "new";
    const draft: ComposerDraft = {
      keepsEmptyText: drafts.current.get(id)?.keepsEmptyText,
      text,
      attachments,
      material: materials[0],
      materials: materials.length ? materials : undefined,
      contextMode,
      skillVersion,
      skillPaths,
      selection: modelSelection,
    };
    drafts.current.set(id, draft);
    void saveComposerDraft(composerOwner, id, draft).catch(() => {
      if (draftOwner.current === composerOwner) setNotice("草稿尚未保存，请保留应用并重试。原内容仍在输入框中。");
    });
  }, [mobile, composerOwner, binding, draftsReady, chatOpen, selected, busy, text, attachments, materials, contextMode, skillVersion, skillPaths, modelSelection]);

  useEffect(() => {
    if (!binding || settings) return;
    const outboxKey = binding;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let nextList = 0;
    let missed = 0;
    async function sync() {
      const selectedThread = chatOpen && selected && (known || desktopEmbedded) ? selected : undefined;
      const pendingThread = pending?.delivery?.phase === "prepared" ? undefined : pending?.thread;
      const threads = [...new Set([selectedThread, pendingThread].filter((id): id is string => Boolean(id)))];
      let running = false;
      let cachedAt:number|undefined;
      let cacheWarning:string|undefined;
      function access(data:CacheState){if(data.accessDenied){allSessions.current=undefined;setCatalog([]);setSnapshot(undefined);setChatOpen(false);throw new Error(data.error||"个人模型配置不可用。");}if(data.cached)cachedAt=data.cachedAt;cacheWarning=data.cacheWarning||cacheWarning;}
      const readList = Date.now() >= nextList ? [call<CacheState & { threads: Summary[]; account: Account; threadManagement?: boolean }>("list", { query }).then(data => {
        if (!live) return;
        access(data);
        if (!query) allSessions.current = {binding: outboxKey, items: data.threads};
        setCatalog(data.threads);
        setManagement(Boolean(data.threadManagement));
        setCatalogQuery(query);
        if (!threads.length) setAccount(data.account);
        if (!query) onCatalogUpdatedRef.current?.({ threads: data.threads, account: data.account, threadManagement: Boolean(data.threadManagement), endpoint: connection?.endpoint });
        nextList = Date.now() + 4500;
      })] : [];
      const reads = threads.map(thread => call<Snapshot>("read", {
        thread, missing: thread === pending?.thread && thread !== selectedThread,
      }).then(data => {
        if (!live) return;
        access(data);
        const result = data.thread;
        if (!result) return;
        if (thread === selected) setSnapshot(result);
        if (data.account) setAccount(data.account);
        if (active(result.turns[result.turns.length - 1])) running = true;
        if (pending?.thread === thread && result.turns.some(item => item.id === pending.turn)) {
          setConfirmedUpload(pending);
          setPending(value => value?.turn === pending.turn ? undefined : value);
          void outbox(outboxKey, null, pending.turn).catch(() => {
            if (live) setNotice("本轮已收到。本机记录将在下次打开时重新核对。");
          });
        }
      }));

      const results = await Promise.allSettled([...reads, ...readList]);
      if (!live) return;
      const relevant = threads.length ? results.slice(0, threads.length) : results;
      const failure = relevant.find(item => item.status === "rejected");
      if (relevant.some(item => item.status === "fulfilled")) {
        setNetwork(cachedAt?`显示本机缓存（截至 ${new Date(cachedAt).toLocaleString("zh-CN")}），恢复连接后重新核对。`:"");
        if(cacheWarning)setNotice(cacheWarning);
        missed = 0;
      } else if (failure?.status === "rejected" && (++missed >= 2 || !navigator.onLine)) {
        setNetwork(errorText(failure.reason));
      }
      timer = setTimeout(() => void sync(), running ? 700 : pending ? 1600 : 4500);
    }
    const wake = () => { if (!document.hidden) refresh(value => value + 1); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    void sync();
    return () => { live = false; clearTimeout(timer); document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake); };
  }, [binding, selected, chatOpen, settings, known, pending, syncVersion, query]);

  useEffect(() => {
    const messages = scroll.current;
    if (!messages || view !== "chat") return;
    if (follow.current) messages.scrollTop = messages.scrollHeight;
    measureReadingPosition(messages);
  }, [current, displayedPending, selected, view, chatOpen, measureReadingPosition]);

  useEffect(() => {
    const messages = scroll.current;
    if (!mobile || !chatOpen || view !== "chat" || !messages || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (follow.current) messages.scrollTop = messages.scrollHeight;
      measureReadingPosition(messages);
    });
    observer.observe(messages);
    return () => observer.disconnect();
  }, [mobile, chatOpen, view, settings, measureReadingPosition]);

  function select(id?: string, sent = false, restoring = false, compose = false) {
    if (mobile && !restoring && draftOwner.current !== binding) return;
    const state = window.history.state;
    const ownPane = mobile && state?.hubCloudAgentOwner === historyOwner.current && state.hubCloudAgentPane;
    if (ownPane && !restoring) {
      afterInnerBack.current = () => select(id, sent, false, compose);
      window.history.back();
      return;
    }
    if (!restoring) {
      drafts.current.set(
        selected ?? "new",
        sent
          ? { text: "", attachments: [], materials: undefined, contextMode, skillVersion: "", skillPaths: [] }
          : { keepsEmptyText: drafts.current.get(selected ?? "new")?.keepsEmptyText, text, attachments, material: mobile ? materials[0] : material, materials: mobile && materials.length ? materials : undefined, contextMode, skillVersion, skillPaths, selection: modelSelection },
      );
    }
    const draft = sent ? undefined : drafts.current.get(id ?? "new");
    const restoredMaterials = normalizeDraftMaterials(draft);
    setText(draft?.text ?? "");
    setAttachments(draft?.attachments ?? []);
    setMaterial(draft?.material);
    setMaterials(restoredMaterials);
    setContextMode(sent ? contextMode : normalizeDraftMode(draft, restoredMaterials));
    setMaterialPicker(false);
    setSkillVersion(draft?.skillVersion ?? ""); setSkillPaths(draft?.skillPaths ?? []);
    setModelSelection(draft?.selection);
    follow.current = true;
    setAwayFromLatest(false);
    setCompactAi(false);
    if (mobileDock && !sent && !restoring) {
      mobileDock.setExpanded(compose);
      focusComposerOnReturn.current = compose;
    }
    setSelected(id);
    remember(id, "chat");
    setEarlier([]);
    setBefore(undefined);
    setChatOpen(true); setView("chat"); setSettings(false); setRename(undefined);
    setSheet(undefined); setPreview(undefined);
    if (mobile) {
      const nextHistoryState = {
        ...(state ?? {}),
        hubCloudAgentOwner: historyOwner.current,
        hubCloudAgentChat: true,
        hubCloudAgentSettings: false,
        hubCloudAgentThread: id ?? "new",
        hubCloudAgentView: ownPane && restoring ? chatView(state.hubCloudAgentView) : "chat",
        hubCloudAgentPane: Boolean(ownPane && restoring),
      };
      if (window.history.state?.hubCloudAgentOwner !== historyOwner.current || !window.history.state?.hubCloudAgentChat) {
        window.history.pushState(nextHistoryState, "");
      } else {
        window.history.replaceState(nextHistoryState, "");
      }
    }
    setNotice("");
  }

  useEffect(() => {
    if (!openRecentOnEntry || !mobile || !binding || !draftsReady || draftOwner.current !== binding || settings || query || autoOpenedFor.current === binding) return;
    if (chatOpen) { autoOpenedFor.current = binding; return; }
    if (catalogQuery !== query) return;
    const recent = catalog.find(thread => !thread.archived);
    autoOpenedFor.current = binding;
    try {
      if (JSON.parse(localStorage.getItem("hub-cloud-last:" + binding) || "null")?.view === "list") return;
    } catch { /* Start with the most recent active conversation. */ }
    select(recent?.id, false, true);
  }, [openRecentOnEntry, mobile, binding, draftsReady, settings, query, chatOpen, catalog, catalogQuery]);

  // Wait for the saved thread's read-only state before honoring an explicit AI shortcut.
  useEffect(() => {
    if (!composeOnEntry.current || !draftsReady || (connection && (!chatOpen || catalogQuery !== query))) return;
    composeOnEntry.current = false;
    if (archived) select(undefined, false, false, true);
  }, [draftsReady, connection, chatOpen, catalogQuery, query, archived]);

  function showList() {
    remember(undefined, "list");
    setSettings(false); setRename(undefined); setChatOpen(false); setView("chat");
    const state = window.history.state;
    if (mobile && state?.hubCloudAgentOwner === historyOwner.current && state.hubCloudAgentChat) window.history.go(state.hubCloudAgentPane ? -2 : -1);
  }

  function remember(id: string | undefined, next: ChatView | "list") {
    const binding = bindingRef.current;
    if (!mobile || !binding) return;
    try {
      const entry = next === "list" ? { view: next } : { thread: id ?? "new", view: next };
      localStorage.setItem("hub-cloud-last:" + binding, JSON.stringify(entry));
    } catch { /* A missing preference does not affect the active conversation. */ }
  }
  function changeView(next: ChatView, id = selectedRef.current) {
    const state = window.history.state;
    if (mobile && state?.hubCloudAgentOwner === historyOwner.current && state.hubCloudAgentChat) {
      if (state.hubCloudAgentPane && next === "chat") { window.history.back(); return; }
      const entry = { ...state, hubCloudAgentView: next, hubCloudAgentPane: next !== "chat" };
      if (next !== "chat" && !state.hubCloudAgentPane) window.history.pushState(entry, "");
      else window.history.replaceState(entry, "");
    }
    setView(next);
    remember(id, next);
  }

  function showSettings(event?: { currentTarget: HTMLElement }) {
    openSettingsFrom(event?.currentTarget ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  }

  function openSettingsFrom(trigger: HTMLElement | null) {
    settingsTrigger.current = trigger;
    setOpenModel(false);
    setNotice("");
    setSettings(true);
  }

  useEffect(() => {
    if (!mobile || settings || !settingsTrigger.current) return;
    const trigger = settingsTrigger.current;
    settingsTrigger.current = null;
    const frame = requestAnimationFrame(() => {
      (trigger.isConnected && trigger !== document.body ? trigger : sessionTrigger.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [mobile, settings]);
  function closeSettings() {
    if (initialSettings) { onClose?.(); return; }
    setSettings(false);
    refresh(value => value + 1);
  }

  async function updateThread(changes: { title?: string; archived?: boolean }, sheetThread?: string) {
    const thread = sheetThread ?? selected;
    if (!thread || updating) return;
    const originalBinding = binding;
    setUpdating(true); setNotice("");
    try {
      const result = await call<{ thread: Thread }>("update", { thread, ...changes });
      if (!mounted.current || bindingRef.current !== originalBinding) return;
      const directory = allSessions.current;
      if (directory && directory.binding === originalBinding) {
        directory.items = directory.items.map(item => item.id === thread ? { ...item, ...changes } : item);
      }
      setCatalog(items => items.map(item => item.id === thread ? { ...item, ...changes } : item));
      if (selectedRef.current === thread) {
        setSnapshot(result.thread); setRename(undefined);
        if (changes.archived && !sheetThread) showList();
      }
      refresh(v => v + 1);
    } catch (error) {
      if (sheetThread) throw error;
      if (mounted.current && bindingRef.current === originalBinding) setNotice(errorText(error));
    }
    finally { setUpdating(false); }
  }


  async function send(event?: FormEvent, retry = false) {
    event?.preventDefault();
    if (!binding || mobile && !draftsReady || sending.current || preparing || archived) return;
    if (retry ? !pending || pending.thread !== selected || deliveryPhase === "accepted" || deliveryPhase === "prepared"
      : pending || (!text.trim() && !attachments.length) || active(last)) return;
    if (retry && connection?.provider && !pending?.selection?.speed) {
      setNotice("旧记录缺少原模型或速度。可查询原结果，或取回草稿后确认配置再发送。");
      return;
    }
    const originThread = selected;
    const originBinding = binding;
    const originDraftKey = originThread ?? "new";
    const originScopeSignature = scopeSignatureRef.current;
    const sendText = text.trim();
    const sendAttachments = attachments;
    const sendMaterials = materials;
    const sendMode = contextMode;
    const originalComposer: ComposerDraft = {
      text, attachments, material: mobile ? materials[0] : material,
      materials: mobile ? materials : undefined, contextMode, skillVersion, skillPaths, selection: modelSelection,
    };
    const sameComposer = () => mounted.current && bindingRef.current === originBinding && selectedRef.current === originThread;
    const rangeChanged = () => mobile && sendMode === "auto-rag" && scopeSignatureRef.current !== originScopeSignature;
    const rangeNotice = "资料库范围已变更，已取消本轮自动检索发送；请确认新范围后再发送。草稿已保留。";
    sending.current = true;
    setBusy(true);
    setNotice("");
    let sendingTurn: string | undefined;
    try {
      const skill = !pending && chosenSkill && !boundSkill
        ? await call<CloudSkillPayload>("prepareSkill", { version: chosenSkill.methodVersion, paths: skillPaths })
        : undefined;
      if (!mounted.current || selectedRef.current !== originThread || bindingRef.current !== originBinding) return;
      let resolvedMaterial: MaterialSnapshot | undefined = pending?.material;
      let recall: DraftTurn["recall"];
      if (!pending) {
        if (!mobile) {
          resolvedMaterial = material ? stripMaterialKey(material) : undefined;
        } else if (sendMode === "cloud-only") {
          resolvedMaterial = undefined;
        } else if (sendMode === "manual") {
          if (sendMaterials.length === 0) {
            resolvedMaterial = undefined;
          } else if (sendMaterials.length === 1) {
            resolvedMaterial = stripMaterialKey(sendMaterials[0]);
          } else {
            const keys = sendMaterials.map(item => item.key);
            if (keys.some(k => !k)) {
              setNotice("多份草稿资料需要重新确认定位，请在资料选择器中重新勾选后发送。草稿已保留。");
              return;
            }
            const packed = await call<PrepareMaterialsResult>("prepareMaterials", {
              selections: keys,
              expectedSha256: sendMaterials.map(item => item.sha256),
              mode: "manual",
            });
            if (!mounted.current || selectedRef.current !== originThread || bindingRef.current !== originBinding) return;
            resolvedMaterial = stripMaterialKey(packed.bundle);
          }
        } else if (sendMode === "auto-rag" && sendText && selectedLibraryIdsRef.current?.length !== 0) {
          if (scopeSignatureRef.current !== originScopeSignature) {
            setNotice("资料库范围已变更，已取消本轮自动检索发送；请确认新范围后再发送。草稿已保留。");
            return;
          }
          const liveScopeIds = selectedLibraryIdsRef.current;
          setRecalling(true);
          try {
            const recallQuery = Array.from(sendText).slice(0, 1800).join("");
            const recalled = await call<RecallMaterialsResult>("recallMaterials", {
              query: recallQuery,
              limit: 3,
              maxBytes: MAX_MATERIAL_BYTES,
              ...(liveScopeIds && liveScopeIds.length > 0 ? { spaceIds: liveScopeIds } : {}),
            });
            if (!mounted.current || selectedRef.current !== originThread || bindingRef.current !== originBinding) return;
            if (scopeSignatureRef.current !== originScopeSignature) {
              setNotice("资料库范围已变更，已取消本轮自动检索发送；请确认新范围后再发送。草稿已保留。");
              return;
            }
            resolvedMaterial = recalled?.bundle ? stripMaterialKey(recalled.bundle) : undefined;
            if (connection?.provider && Array.isArray(recalled?.items) && Number.isSafeInteger(recalled.elapsedMs) && recalled.elapsedMs >= 0) {
              recall = { count: recalled.items.length, elapsedMs: recalled.elapsedMs };
            }
          } catch (recallError) {
            if (mounted.current && selectedRef.current === originThread && bindingRef.current === originBinding) {
              setNotice(`本机资料检索失败（${errorText(recallError)}）。草稿已保留，可重试或切至「${directMode}」直接发送。`);
            }
            return;
          } finally {
            if (mounted.current) setRecalling(false);
          }
        }
      }
      if (!mounted.current || selectedRef.current !== originThread || bindingRef.current !== originBinding) return;
      if (!pending && rangeChanged()) {
        setNotice(rangeNotice);
        return;
      }
      const draft: DraftTurn = pending ?? {
        thread: originThread ?? crypto.randomUUID(),
        turn: crypto.randomUUID(),
        text: sendText,
        attachments: sendAttachments,
        skill,
        material: resolvedMaterial,
        ...(recall && { recall }),
        selection: connection?.model ? { model: connection.model, speed: connection.speed ?? "standard" } : undefined,
        ...(mobile && sendMode === "manual" && sendMaterials.length > 0 && { sourceMaterials: sendMaterials }),
        ...(mobile && { contextMode: sendMode }),
        created: Date.now(),
        delivery: { phase: "prepared", composerThread: originDraftKey },
      };
      const restoreUnsent = async (message = rangeNotice) => {
        try {
          await outbox(originBinding, null, draft.turn, originDraftKey, originalComposer);
          if (sameComposer()) setNotice(message);
        } catch {
          if (draft.delivery?.phase === "prepared") {
            await setOutboxDelivery(originBinding, draft.turn, draft.delivery).catch(() => {});
          }
          if (mounted.current && bindingRef.current === originBinding) {
            setPending(draft);
            setNotice("消息尚未发送，原内容保留在发件箱。请处理当前草稿后，再取回原消息。");
          }
        }
      };
      if (!pending) {
        await outbox(originBinding, draft, undefined, originDraftKey);
        if (!sameComposer() || rangeChanged()) { await restoreUnsent(); return; }
      }
      try {
        await setOutboxDelivery(originBinding, draft.turn, { phase: "checking" }, pending ? undefined : "prepared");
      } catch (error) {
        if (!pending) await restoreUnsent(errorText(error));
        else if (sameComposer()) setNotice(errorText(error));
        return;
      }
      if (!sameComposer() || !pending && rangeChanged()) {
        if (!pending) await restoreUnsent();
        return;
      }
      setPending({ ...draft, delivery: { phase: "checking" } });
      if (!pending) {
        drafts.current.delete(originDraftKey);
        drafts.current.delete(draft.thread);
        setText(""); setAttachments([]); setMaterial(undefined); setMaterials([]);
        if (originThread !== draft.thread) select(draft.thread, true);
        setModelSelection(draft.selection);
      }
      follow.current = true;
      if (mobile && !connection?.provider && draft.contextMode === "auto-rag" && draft.text.trim() && !draft.material) {
        try { localStorage.setItem("hub-cloud-zero-recall:" + originBinding + ":" + draft.turn, "1"); } catch { /* Storage can be unavailable. */ }
      }
      sendingTurn = draft.turn;
      setDelivery({ turn: draft.turn, phase: "sending" });
      const receipt = await call<{ id?: string; delivery?: "accepted" | "rejected" | "unknown"; error?: string }>("send", {
        thread: draft.thread, turn: draft.turn, ...(connection?.provider && { requireSelection: true }),
        ...(connection?.provider && draft.recall && { recall: draft.recall }),
        message: { text: draft.text, attachments: draft.attachments, ...(draft.skill && { skill: draft.skill }), ...(draft.material && { material: stripMaterialKey(draft.material) }), ...(draft.selection && { selection: draft.selection }) },
      });
      if (receipt?.delivery === "rejected") {
        const rejected = { phase: "rejected", error: receipt.error } as const;
        if (mounted.current && bindingRef.current === originBinding) setDelivery({ turn: draft.turn, ...rejected });
        try { await setOutboxDelivery(originBinding, draft.turn, rejected); }
        catch { if (mounted.current && bindingRef.current === originBinding) setNotice("拒收状态未能写入本机，原消息已保留。"); }
      } else if (mounted.current && bindingRef.current === originBinding) {
        setDelivery({ turn: draft.turn, phase: receipt?.id === draft.turn ? "accepted" : "checking" });
      }
    } catch (error) {
      if (sendingTurn) setDelivery({ turn: sendingTurn, phase: "checking" });
      else setNotice(errorText(error));
    } finally {
      refresh(v => v + 1);
      sending.current = false;
      setRecalling(false);
      setBusy(false);
    }
  }

  async function stop(turn: string) {
    const identity = last?.id === turn && active(last) ? last.attempt : undefined;
    if (!selected || !identity || waitingToStop === identity) return;
    setWaitingToStop(identity);
    setNotice("");
    try { await call("stop", { thread: selected, turn, attempt: identity }); }
    catch {
      setWaitingToStop(undefined);
      setNotice("暂未确认停止，请查看本轮状态后重试。");
    } finally { refresh(v => v + 1); }
  }

  async function retryModelTurn(turn: Turn) {
    if (!selected || updating || turn.id !== last?.id) return;
    setUpdating(true); setNotice("");
    try { await call("retry", {thread: selected, turn: turn.id, attempt: turn.attempt}); }
    catch (error) {
      if (mounted.current && selectedRef.current === selected && bindingRef.current === binding) setNotice(errorText(error));
    }
    finally { setUpdating(false); refresh(n => n + 1); }
  }

  async function releasePending() {
    if (!binding || !displayedPending || sending.current) return;
    const original = displayedPending;
    const composerThread = original.delivery?.phase === "prepared" ? original.delivery.composerThread : original.thread;
    let restore: ComposerDraft | undefined;
    if (canPutBack) {
      if (mobile && composerThread === original.thread && (text || attachments.length || materials.length || skillVersion)) {
        setNotice("请先处理当前输入框里的草稿，再放回原消息。");
        return;
      }
      const mode = original.contextMode ?? (original.material ? "manual" : contextMode);
      const localMaterials = original.sourceMaterials?.length ? original.sourceMaterials
        : original.material && (!mobile || mode === "manual") ? [original.material] : [];
      restore = {
        text: original.text,
        attachments: original.attachments,
        material: localMaterials[0],
        materials: localMaterials,
        contextMode: mode,
        skillVersion: original.skill?.version ?? "",
        skillPaths: Object.keys(original.skill?.files ?? {}).filter(path => path !== "SKILL.md"),
        selection: original.selection,
      };
    }
    sending.current = true;
    setBusy(true);
    setNotice("");
    try {
      await outbox(binding, null, original.turn, restore && mobile ? composerThread : undefined, mobile ? restore : undefined);
      if (bindingRef.current !== binding) return;
      if (restore && mobile) drafts.current.set(composerThread, restore);
      setPending(value => value?.turn === original.turn ? undefined : value);
      if (!restore || selectedRef.current !== original.thread) return;
      if (mobileDock) {
        focusComposerOnReturn.current = true;
        mobileDock.setExpanded(true);
      }
      if (mobile && composerThread !== original.thread) {
        select(composerThread === "new" ? undefined : composerThread, false, true);
        return;
      }
      setText(restore.text);
      setAttachments(restore.attachments);
      setMaterials(restore.materials ?? []);
      setMaterial(restore.material);
      if (restore.contextMode) setContextMode(restore.contextMode);
      setSkillVersion(restore.skillVersion);
      setSkillPaths(restore.skillPaths);
      setModelSelection(restore.selection);
      setView("chat");
    } catch (error) { setNotice(errorText(error)); }
    finally { sending.current = false; setBusy(false); }
  }

  async function add(files: FileList | null, video = false) {
    if (!files?.length) return;
    const origin = selected;
    const draftKey = origin ?? "new";
    setSheet(undefined);
    setPreparing(true); setNotice("");
    try {
      if (attachments.length + (video ? 1 : files.length) > 6) throw new Error("每条消息最多 6 张图片或视频关键帧。");
      const added = video ? await videoUploads(files[0], 6 - attachments.length) : await Promise.all(Array.from(files, imageUpload));
      const next = [...attachments, ...added];
      if (uploadSize(next) > 12 * 1024 * 1024) throw new Error("一条消息的附件合计最多 12 MiB。");
      if (selectedRef.current === origin) setAttachments(next);
      else {
        const draft = drafts.current.get(draftKey);
        if (draft) drafts.current.set(draftKey, { ...draft, attachments: next });
      }
    } catch (error) { if (selectedRef.current === origin) setNotice(errorText(error)); }
    finally { setPreparing(false); }
  }

  async function loadEarlier() {
    const cursor = before === undefined ? current?.before : before;
    if (!selected || !cursor) return;
    const thread = selected;
    setLoadingEarlier(true);
    try {
      const data = await call<{ thread: Thread }>("read", { thread, before: cursor });
      if (selectedRef.current !== thread) return;
      follow.current = false;
      setEarlier(value => [...data.thread.turns, ...value]);
      setBefore(data.thread.before);
    } catch (error) { setNotice(errorText(error)); }
    finally { setLoadingEarlier(false); }
  }
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const connectionLabel = connection ? providerLabel(connection.provider) + " · 个人 API" : "配置个人 API";
  const turns = [...earlier.filter(item => !current?.turns.some(turn => turn.id === item.id)), ...(current?.turns ?? [])];
  const count = catalog.filter(item => item.archived).length;
  const rows = catalog.filter(item => (scope === "all" || Boolean(item.archived) === (scope === "archived")) &&
    (management ? item.matches : item.title.toLowerCase().includes(query.toLowerCase())));

  const assistantTitle = "手机助手";
  const directMode = "仅问模型";
  const title = selected ? current?.title || catalog.find(item => item.id === selected)?.title ||
    localPending?.text.slice(0, 48) || (localPending?.attachments.length ? "附件对话" : "对话") : "新对话";
  const activeTurn = active(last) ? last?.id : deliveryPhase === "accepted" ? displayedPending?.turn : undefined;
  const stopIdentity = last?.id === activeTurn ? last?.attempt : undefined;
  const stopPending = !stopIdentity || stopIdentity === waitingToStop || last?.status === "stopping";
  const timeoutTurn = mobile && last?.status === "failed" && /timeout|timed out|超时/i.test(last.error ?? "") ? last : undefined;
  const warning = network || "";
  const unsentNewThread = localPending?.delivery?.phase === "prepared" && localPending.delivery.composerThread !== selected;
  const attachDisabled = busy || preparing || archived || (mobile ? !draftsReady || unsentNewThread : Boolean(pending));
  const modelId = connection?.model || account?.model || "";
  const model = mobile ? mobileModelLabel(modelId) : modelLabel(modelId);
  const failureId = [connection?.binding, modelId, last?.id, last?.attempt, last?.error].join("|");
  const lastApiError = checkedApiFailure !== failureId && last?.status === "failed" && (!last.selection?.model || last.selection.model === modelId) ? last.error ?? "" : "";
  const keyRejected = /401|invalid.api.key|密钥无效/i.test(lastApiError);
  const apiWarning = keyRejected ? "上轮 401" : !links.online ? "离线" : /timeout|timed out|超时/i.test(lastApiError) ? "上轮超时" : warning ? "连接异常" : "";
  const modelWarning = [apiWarning, links.ossError && "OSS 同步失败"].filter(Boolean).join(" · ");
  const modelName = connection ? model : "未配置 API";
  const modelDetails = connection ? [modelName, connection.speed === "fast" ? "快速" : "标准", apiWarning || "已配置"].join(" · ") : modelName;
  const sessionName = selected && chatOpen ? title : "新会话";
  const selectedSkill = boundSkill?.name || (!mobile ? localPending?.skill?.name : undefined) || chosenSkill?.title;
  function openSkills() { setSheet("skills"); void showSkills(); }
  const timeoutRequestId = timeoutTurn && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(timeoutTurn.id) ? timeoutTurn.id : undefined;
  const skillsOverMaterials = sheet === "attachment-skills";
  const closeSkills = () => setSheet(skillsOverMaterials ? "attachments" : undefined);

  const materialButton = (file: MaterialSnapshot) => <button type="button" className="cloud-agents-material-open" onClick={() => setPreview(file)}>
    <FileText size={17}/><span><strong>{file.title}</strong><small>{file.source}</small></span>
  </button>;
  const draftFiles = (files: Upload[], remove = false) => files.length > 0 && <div className="cloud-agents-files">
    {files.map((file, index) => <div className={`cloud-agents-file${file.seconds == null ? "" : " is-video-frame"}`} key={`${file.name}-${file.seconds ?? ""}-${index}`}>
      <button type="button" onClick={() => setPreview(file)} aria-label={`预览 ${attachmentLabel(file)}`}>
        <img className="cloud-agent-thumbnail" src={asImage(file)} alt=""/><span>{attachmentLabel(file)}</span>
      </button>
      {remove && <button type="button" className="cloud-agents-remove" disabled={preparing} onClick={() => setAttachments(items => items.filter((_, i) => i !== index))} aria-label={`移除 ${attachmentLabel(file)}`}><X size={14}/></button>}
    </div>)}
  </div>;

  const markdown = (answer: string) => <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{
    table: CloudMarkdownTable,
    img: () => null,
    a: ({ href, children }) => <a href={href} onClick={event => {
      event.preventDefault();
      if (href?.startsWith("https://")) void openUrl(href).catch(() => setNotice("无法打开链接。"));
    }}>{children}</a>,
  }}>{answer}</ReactMarkdown>;

  const followUp = () => {
    if (mobileDock) mobileDock.setExpanded(true);
    if (view === "chat" && textarea.current) textarea.current.focus();
    else {
      focusComposerOnReturn.current = true;
      if (view !== "chat") changeView("chat");
    }
  };

  function startNewSession() {
    if (!connection) { openSettingsFrom(sessionTrigger.current); return; }
    select(undefined, false, false, true);
  }

  async function convertTurnToTask(turn: Turn) {
    const taskId = `agent:${selected || "new"}:${turn.id}`;
    const existing = convertedTasks[turn.id] || mobileTasks().find(item => item.id === taskId)?.id;
    if (existing) {
      onOpenTask?.(existing);
      return;
    }
    try {
      const cleanLine = turn.answer.replace(/[*#>`]/g, "").split("\n").find(line => line.trim())?.trim() || title;
      await saveMobileTask({
        id: taskId,
        title: `跟进：${cleanLine.slice(0, 52)}`,
        note: turn.answer.slice(0, 1200),
        list: "本机任务",
        plannedDay: todayKey(),
        source: `${assistantTitle} · ${title}`,
        created: Date.now(),
        done: false,
      });
      setConvertedTasks(current => ({ ...current, [turn.id]: taskId }));
      setNotice("已一键转为今日任务（再次点击直达查看）");
    } catch (error) {
      setNotice(errorText(error));
    }
  }

  const answerActions = (turn: Turn) => {
    const taskId = convertedTasks[turn.id] || (mobile && turn.status === "completed" ? mobileTasks().find(item => item.id === `agent:${selected || "new"}:${turn.id}`)?.id : undefined);
    if (mobile) {
      return <div className="bw-answer-receipt-bar">
        {turn.status === "completed" && selected && <CloudAnswerNote request={call} compact key={(binding || "") + turn.id} thread={selected} turn={turn.id} onOpenJournal={onOpenJournal}/>}
        {turn.status === "completed" && (
          <button type="button" className={`bw-inline-receipt-btn${taskId ? " is-done" : ""}`} onClick={() => void convertTurnToTask(turn)}>
            {taskId ? <CheckCircle2 size={13} aria-hidden="true"/> : <SquareCheck size={13} aria-hidden="true"/>}
            <span>{taskId ? "已转任务 · 查看" : "转为任务"}</span>
          </button>
        )}
        <AgentAnswerActions showLabel text={turn.answer}/>
        {!archived && turn.status === "completed" && <button type="button" className="bw-inline-receipt-btn" onClick={followUp} disabled={Boolean(pending)}>继续追问</button>}
      </div>;
    }
    return <div className="cloud-agents-answer-actions">
      {desktopEmbedded && <AgentAnswerActions showLabel text={turn.answer}/>}
      {turn.status === "completed" && selected && <CloudAnswerNote request={call} key={(binding || "") + turn.id} thread={selected} turn={turn.id}/>}
    </div>;
  };

  const canContinueInLocal = Boolean(desktopEmbedded && onContinueInLocal && chatOpen && !settings && selected && (turns.length > 0));

  const skillControls = <button type="button" onClick={openSkills}><Sparkles size={17}/>{selectedSkill || "技能"}</button>;

  const attachmentControls = (describe: boolean) => <>
    <label title="拍照"><Camera size={20}/>{describe && <span>相机</span>}
      <input type="file" aria-label="拍照" accept="image/*" capture="environment" disabled={attachDisabled} onChange={event => { void add(event.currentTarget.files); event.currentTarget.value = ""; }}/>
    </label>
    <label title="选择图片"><Image size={20}/>{describe && <span>照片</span>}
      <input type="file" aria-label="选择图片" accept="image/jpeg,image/png,image/webp" multiple disabled={attachDisabled} onChange={event => { void add(event.currentTarget.files); event.currentTarget.value = ""; }}/>
    </label>
    <label title="选择短视频"><Video size={20}/>{describe && <span>短视频</span>}
      <input type="file" aria-label="选择短视频" accept="video/*" disabled={attachDisabled} onChange={event => { void add(event.currentTarget.files, true); event.currentTarget.value = ""; }}/>
    </label>
    <button type="button" disabled={attachDisabled} onClick={() => { setSheet(undefined); setMaterialPicker(true); }}>
      <FileText size={20}/><span>{describe ? "选择已下载资料" : "资料"}{describe && <small>预览并加入一份正文</small>}</span>{describe && <ChevronRight size={16}/>}
    </button>
    {describe && <button type="button" onClick={openSkills}><Sparkles size={20}/><span>技能<small>查看方法，添加到消息</small></span><ChevronRight size={16}/></button>}
  </>;

  const mobileMediaQuickControls = <>
    <label title="拍照"><Camera size={14}/><span>拍照</span>
      <input type="file" aria-label="拍照" accept="image/*" capture="environment" disabled={attachDisabled} onChange={event => { void add(event.currentTarget.files); event.currentTarget.value = ""; }}/>
    </label>
    <label title="选择图片"><Image size={14}/><span>相册</span>
      <input type="file" aria-label="选择图片" accept="image/jpeg,image/png,image/webp" multiple disabled={attachDisabled} onChange={event => { void add(event.currentTarget.files); event.currentTarget.value = ""; }}/>
    </label>
    <label title="选择短视频"><Video size={14}/><span>短视频</span>
      <input type="file" aria-label="选择短视频" accept="video/*" disabled={attachDisabled} onChange={event => { void add(event.currentTarget.files, true); event.currentTarget.value = ""; }}/>
    </label>
    <button type="button" onClick={() => { setSheet("attachment-skills"); void showSkills(); }}><Sparkles size={14}/><span>{selectedSkill ? `/${selectedSkill}` : "挂载 /技能"}</span></button>
  </>;

  const manualKb = mobile ? formatMaterialKb(exactPackedMaterialBytes(materials, "manual")) : "0.0";
  const modeOptions = [["auto-rag", "自动关联", Search], ["manual", "手动指定", Paperclip], ["cloud-only", directMode, Globe]] as const;
  const scopeFiltered = selectedLibraryIds != null;
  const modeLabel = contextMode === "manual" ? (materials.length ? `手动 (${materials.length})` : "手动指定")
    : contextMode === "auto-rag" ? (scopeFiltered ? "限定范围" : "自动关联") : directMode;
  const canSendNow = Boolean(text.trim() || attachments.length > 0);
  const dismissSessionSheet = () => {
    setSheet(undefined);
    requestAnimationFrame(() => sessionTrigger.current?.focus({ preventScroll: true }));
  };
  const closeSessionSheet = (action: () => void) => {
    if (mobile && window.history.state?.hubCloudDialog) {
      afterInnerBack.current = action;
      setSheet(undefined);
    } else {
      setSheet(undefined);
      action();
    }
  };
  const pickerThreadOwner = selected;
  const pickerBindingOwner = binding;

  const pendingContext = mobile && displayedPending
    ? mobileContextReceipt(displayedPending.material, { recall: displayedPending.recall }) : undefined;

  const composer = <form className={`cloud-agents-compose${mobile ? " bw-composer-dock" : ""}`} onSubmit={event => { event.preventDefault(); if (connection) void send(event); else showSettings(); }}>
          {!mobile && skillControls}
          {mobile && contextMode === "manual" && materials.length > 0 && <div className="bw-composer-chips">
            {materials.map(item => <span key={item.id} className="bw-draft-chip">
              <button type="button" className="bw-draft-chip-open" onClick={() => setPreview(item)}>{item.title}</button>
              <button type="button" className="bw-draft-chip-remove" aria-label={`移除资料 ${item.title}`} onClick={() => {
                const next = materials.filter(m => m.id !== item.id);
                setMaterials(next);
                setMaterial(next[0]);
              }}><X size={12}/></button>
            </span>)}
          </div>}
          {selectedSkill && <div className="cloud-agents-skill-chip"><button type="button" onClick={openSkills}><Sparkles size={15}/><span>{selectedSkill}</span><small>{boundSkill ? "本对话" : skillPaths.length ? `${skillPaths.length} 份参考` : ""}</small></button>{!boundSkill && (mobile || !localPending) && <button type="button" aria-label="移除待发送技能" onClick={() => { setSkillVersion(""); setSkillPaths([]); }}><X size={15}/></button>}</div>}
          {pending && pending.thread !== selected && <button type="button" className="cloud-agents-resume" onClick={() => select(pending.thread)}>{deliveryPhase === "prepared" ? "取回未发送消息" : "返回待确认消息"}</button>}
          {!mobile && material && <div className="cloud-agents-draft-material">{materialButton(material)}<button type="button" className="cloud-agents-remove" aria-label="移除本次资料" onClick={() => setMaterial(undefined)}><X size={14}/></button></div>}
          {draftFiles(attachments, true)}
          {attachments.some(file => file.seconds != null) && <small>将发送带时间戳的关键帧，短暂变化可能漏掉。</small>}
          {recalling && <small role="status">正在本机检索相关资料…</small>}
          {mobile && preparing && <small role="status">正在处理附件，完成后可以切换页面。</small>}
          {mobile ? <div className="bw-composer-row">
            {mobileDock && <button type="button" className="mobile-dock-back" aria-label="返回底部导航" disabled={preparing} onClick={() => {
              textarea.current?.blur();
              focusNavigation.current = true;
              mobileDock.setExpanded(false);
            }}><Grid2X2 size={19}/></button>}
            <button type="button" className="bw-compose-plus" aria-label="添加照片或资料" title="添加资料、照片或技能" aria-haspopup="dialog" disabled={attachDisabled} onClick={() => setSheet("attachments")}><Plus size={19}/></button>
            <textarea ref={textarea} className={!connection ? "personal-welcome-draft" : undefined} value={text} onChange={event => setText(event.target.value)} onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") event.currentTarget.blur();
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                if (!attachDisabled && !recalling && canSendNow) { if (connection) void send(); else showSettings(); }
              }
            }} disabled={attachDisabled || recalling} maxLength={20000} placeholder={connection ? "输入问题…" : "先写下问题…"} aria-label={connection ? "消息" : "消息草稿"} enterKeyHint="enter" rows={1}/>
            <button type="button" className="bw-compose-mode" aria-label={`资料模式与检索范围，当前${modeLabel}`} aria-haspopup="dialog" disabled={attachDisabled || recalling} onClick={() => setSheet("mode")}>
              {mobileDock ? contextMode === "manual" ? "手动" : contextMode === "auto-rag" ? "自动" : "纯模型" : modeLabel}<ChevronDown size={12}/>
            </button>
            {activeTurn ? <button type="button" className="cloud-agents-primary" aria-label="停止生成" disabled={stopPending} onClick={() => void stop(activeTurn)}><Square size={16}/></button> :
              <button type="submit" className="cloud-agents-primary" aria-label="发送" title={pending ? "请先确认上一条消息" : undefined} disabled={attachDisabled || Boolean(pending) || recalling || !canSendNow}><ArrowUp size={19}/></button>}
          </div> : <>
            <textarea ref={textarea} className={!connection ? "personal-welcome-draft" : undefined} value={text} onChange={event => setText(event.target.value)} disabled={attachDisabled} maxLength={20000} placeholder={archived ? "恢复会话后可继续提问" : "问一个问题，或接着聊…"} aria-label="消息" rows={2}/>
            <div className="cloud-agents-tools">
              {attachmentControls(false)}
              {preparing && <small role="status">正在处理附件…</small>}
              {activeTurn ? <button type="button" className="cloud-agents-primary" aria-label="停止生成" disabled={stopPending} onClick={() => void stop(activeTurn)}><Square size={17}/></button> :
                <button type="submit" className="cloud-agents-primary" aria-label="发送" disabled={attachDisabled || !canSendNow}><ArrowUp size={21}/></button>}
            </div>
          </>}
        </form>;

  const settingsForm = <PersonalModelSettings openModel={openModel} connectionDetails={mobile ? <MobileAgentConnections provider={connection?.provider} apiWarning={apiWarning} onApiVerified={() => setCheckedApiFailure(failureId)}/> : undefined} connection={connection as PersonalConnection | null} onSaved={async next => {
    if (mobile && connection && binding !== next.binding && !selected) {
      const source = drafts.current.get("new");
      if (source) await saveComposerDraft(connection.binding, "new", { ...source, keepsEmptyText: true });
    }
    if (!connection && mobile) await loadComposerDrafts(next.binding);
    onPersonalSaved?.(connection?.binding !== next.binding ? text : undefined,
      settingsTrigger.current === sessionTrigger.current && sessionTrigger.current ? "sessions" : "model");
  }} onCancel={closeSettings}/>;
  const dockStartsSession = archived || Boolean(connection && !chatOpen);
  const resolvingSavedThread = composeOnEntry.current && selected && !known && catalogQuery !== query;
  const showDockComposer = mobileDock?.expanded && !archived && view === "chat" && (chatOpen || connection === null) && !resolvingSavedThread;
  return <section ref={mobileDock?.onMount} className={`cloud-agents${mobile ? " is-mobile" : ""}${integratedDock ? " has-navigation-dock" : ""}${desktopEmbedded ? " is-desktop-embedded" : ""}`} aria-label={assistantTitle}>
    {desktopEmbedded && <div className="cloud-agents-context-strip" role="region" aria-label="个人模型会话">
      <div className="cloud-agents-context-copy">
        <Cloud size={14} aria-hidden="true"/>
        <strong>个人模型 API</strong>
        <span>{connectionLabel}</span>
      </div>
      <div className="cloud-agents-context-actions">
        {canContinueInLocal && <button type="button" className="cloud-agents-context-btn is-accent" onClick={() => onContinueInLocal?.({ threadId: selected!, title, text: buildLocalContinuation(title, turns) })}>带入本机继续</button>}
        {onBackToLocal && <button type="button" className="cloud-agents-context-btn" onClick={onBackToLocal}>返回本机对话</button>}
      </div>
    </div>}
    {mobile && (sheet === "mode" || sheet === "attachments" || skillsOverMaterials || materialPicker) && <CloudAgentSheet
      title={sheet === "mode" ? "资料模式" : "添加本机资料、照片或技能"}
      closeLabel={sheet === "mode" ? "完成" : undefined}
      compact expanded={sheet !== "mode"} covered={skillsOverMaterials} onClose={() => { setSheet(undefined); setMaterialPicker(false); }}>
      {sheet === "mode" ? <div className="bw-mode-options">
        {modeOptions.map(([id, label, Icon]) => <button type="button" key={id} aria-pressed={contextMode === id} onClick={() => {
          setContextMode(id);
          setSheet(id === "manual" && !materials.length ? "attachments" : undefined);
        }}><Icon size={16}/><span>{label}</span>{contextMode === id && <Check size={16}/>}</button>)}
        {contextMode === "auto-rag" && onOpenScope && <button type="button" onClick={() => closeSessionSheet(onOpenScope)}>
          <span>检索范围</span><small>{scopeLabel || "全部资料库"}</small><ChevronRight size={16}/>
        </button>}
        {contextMode === "manual" && <button type="button" onClick={() => setSheet("attachments")}>
          <span>选择资料</span><small>{materials.length} 份 · {manualKb}/48 KB</small><ChevronRight size={16}/>
        </button>}
      </div> : <CloudMaterialPicker
        embedded
        multiSelect
        selectedMaterials={materials}
        onChangeMaterials={next => {
          if (selectedRef.current !== pickerThreadOwner || bindingRef.current !== pickerBindingOwner) return;
          setMaterials(next);
          setMaterial(next[0]);
          if (next.length > 0) setContextMode("manual");
        }}
        mediaControls={mobileMediaQuickControls}
        onClose={() => { setSheet(undefined); setMaterialPicker(false); }}
      />}
    </CloudAgentSheet>}
    {mobile && sheet === "sessions" && <MobileSessionSheet
      items={catalog} allItems={allSessions.current?.binding === binding ? allSessions.current?.items ?? [] : []}
      selected={selected} search={sessionSearch} onSearch={setSessionSearch}
      loaded={!binding || catalogQuery === sessionSearch.trim()} management={management}
      network={network} updating={updating} canCreate={!busy && !preparing}
      canArchive={item => !(item.status && active({ status: item.status })) && pending?.thread !== item.id && !(item.id === selected && active(last))}
      onPick={id => closeSessionSheet(() => select(id))}
      onNew={() => closeSessionSheet(startNewSession)} onClose={dismissSessionSheet}
      onUpdate={(id, changes) => updateThread(changes, id)} />}
    {(sheet === "skills" || skillsOverMaterials) && <CloudSkillSheet skills={skills} chosen={chosenSkill} paths={skillPaths} bound={boundSkill || (!mobile && localPending?.skill ? { name: localPending.skill.name, version: localPending.skill.version, paths: Object.keys(localPending.skill.files) } : undefined)} loadingError={skillError} onRetry={() => void showSkills()}
      onClose={closeSkills} onChoose={async (skill, paths = []) => { if (skill) await call("prepareSkill", {version:skill.methodVersion,paths}); setSkillVersion(skill?.methodVersion || ""); setSkillPaths(paths); setNotice(""); closeSkills(); }}/>}
    {preview && <CloudAgentSheet title={"data" in preview ? attachmentLabel(preview) : preview.title} compact onClose={() => setPreview(undefined)}>
      {"data" in preview ? <img className="cloud-agent-preview" src={asImage(preview)} alt={attachmentLabel(preview)}/> : <><small>{preview.source}</small><pre>{preview.text}</pre></>}
    </CloudAgentSheet>}
    {!mobile && materialPicker && <CloudMaterialPicker onClose={() => setMaterialPicker(false)} onConfirm={value => { setMaterial(value); setMaterialPicker(false); }}/>}
    {mobile && settings && <CloudAgentSheet title="模型与连接" closeLabel="取消" compact onClose={closeSettings}>{settingsForm}</CloudAgentSheet>}
    {mobile ? <header className="bw-agent-toolbar" aria-label="助手">
      <div className="bw-agent-selectors">
        <button ref={sessionTrigger} autoFocus={settingsReturnFocus === "sessions"} type="button" title={`切换会话：${sessionName}`} aria-label="切换或管理会话" aria-description={sessionName} aria-haspopup="dialog" onClick={() => { setSessionSearch(""); setSheet("sessions"); }}>
          <PanelLeft size={16} aria-hidden="true"/><span>{sessionName}</span><ChevronDown size={13} aria-hidden="true"/>
        </button>
        <button type="button" autoFocus={settingsReturnFocus === "model"} title={`模型与连接：${modelDetails}；资料同步：${links.ossError || links.ossText}`} aria-label="选择模型" aria-description={`${modelDetails}；资料同步：${links.ossError || links.ossText}`} aria-haspopup="dialog" onClick={event => { showSettings(event); setOpenModel(Boolean(connection) && !keyRejected); }}>
          <i className="bw-agent-api-dot" data-state={keyRejected ? "error" : apiWarning || !connection ? "warn" : "ready"} aria-hidden="true"/>
          <span className="bw-agent-model-name"><span>{modelName}</span>{modelWarning && <small>{modelWarning}</small>}</span>
          <ChevronDown size={13}/>
        </button>
      </div>
      {headerActions ? <div className="bw-agent-actions">{headerActions}</div> : onClose && !chatOpen && <button type="button" onClick={onClose} aria-label="关闭手机助手"><X size={20}/></button>}
    </header> : <header className="cloud-agents-header">
      {connection && <button type="button" onClick={showList} aria-label="对话列表"><PanelLeft size={20}/></button>}
      <div><h1>{chatOpen ? title : "助手"}</h1><span>{connectionLabel}</span></div>
      {connection && <button type="button" onClick={() => select()} disabled={busy || preparing} aria-label="新对话"><Plus size={22}/></button>}
      {connection && <button type="button" onClick={settings ? closeSettings : showSettings} disabled={busy || preparing} aria-label="个人模型设置"><Settings2 size={20}/></button>}
      {chatOpen && known && management && <details className="cloud-agents-menu"><summary aria-label="会话选项"><MoreHorizontal size={20}/></summary><div>
        <button type="button" disabled={updating} onClick={event => { event.currentTarget.closest("details")!.open = false; setRename(title); }}>重命名</button>
        <button type="button" disabled={updating || Boolean(active(last)) || Boolean(localPending)} onClick={event => { event.currentTarget.closest("details")!.open = false; void updateThread({ archived: !archived }); }}>{archived ? "恢复会话" : "归档会话"}</button>
      </div></details>}
      {onClose && <button type="button" onClick={onClose} aria-label="关闭手机助手"><X size={21}/></button>}
    </header>}
    {connection === undefined ? <p className="cloud-agents-empty" role="status">正在读取连接…</p> : !connection && (!settings || mobile) ? <><section className="cloud-agents-connect personal-model-welcome">
      <Sparkles size={25} aria-hidden="true"/>
      <h2>欢迎使用手机助手</h2>
      <p>添加 DeepSeek 或 OpenAI 的 API Key，即可开始提问，也可以带上选中的笔记一起聊。</p>
      <button type="button" className="cloud-agents-primary" onClick={showSettings}>配置模型 API</button>
    </section>
      {notice && <p className="cloud-agents-notice" role="status">{notice}</p>}
      {mobile && !integratedDock && composer}
    </> : !connection || (!mobile && settings) ? settingsForm
     : !chatOpen ? <div ref={list} className="cloud-agents-home" onScroll={event => { listScroll.current = event.currentTarget.scrollTop; }}>
      <h2>{"本机对话"}</h2><p className="cloud-agents-lede">在手机上开始，随时接着聊。</p>
      {!mobile && <button type="button" className="cloud-agents-connection-card" onClick={showSettings}><Cloud size={21}/><span><strong>{warning || "个人模型"}</strong><small>{connectionLabel}</small></span><ChevronRight size={18}/></button>}
      <label className="cloud-agents-search"><Search size={20}/><input type="search" aria-label="搜索会话标题或消息" placeholder={management ? "搜索标题或消息" : "搜索会话标题"} maxLength={200} value={search} onChange={event => setSearch(event.target.value)}/></label>
      <div className="cloud-agents-scopes" aria-label="会话范围">{([ ["active", "当前", catalog.length - count], ["archived", "已归档", count], ["all", "全部", catalog.length] ] as const).map(([id,label,total]) => <button type="button" key={id} aria-pressed={scope === id} onClick={() => { setScope(id); listScroll.current = 0; }}>{label} {total}</button>)}</div>
      {(network || notice) && <p role="status" className="cloud-agents-notice">{notice || network} <button type="button" onClick={() => refresh(v => v + 1)}>重新读取</button></p>}
      {pending && <button type="button" className="cloud-agents-resume" onClick={() => select(pending.thread)}>{deliveryPhase === "prepared" ? "有一条未发送消息 · 取回草稿" : "有一条待确认消息 · 返回原会话"}</button>}
      <div className="cloud-agents-list-heading"><h3>会话</h3><button type="button" onClick={startNewSession} disabled={busy || preparing}><Plus size={18}/>新对话</button></div>
      {catalogQuery !== query || search.trim() !== query ? <p role="status">{network ? "恢复连接后继续查找。" : "正在读取会话…"}</p> : rows.length ? <div className="cloud-agents-rows">{rows.map(item => <button type="button" key={item.id} className="cloud-agents-thread" onClick={() => select(item.id)}>
        <span className="cloud-agents-thread-icon">{item.archived ? <Archive size={20}/> : <MessageSquare size={20}/>}</span><span className="cloud-agents-thread-copy"><strong>{item.title}</strong><small>{item.status && active({ status: item.status }) ? statusText[item.status] : item.preview || "打开查看对话"}</small></span><span className="cloud-agents-thread-meta"><time dateTime={new Date(item.updated).toISOString()}>{stamp(item.updated)}</time><ChevronRight size={17}/></span>
      </button>)}</div> : <div className="cloud-agents-home-empty"><MessageSquare size={28}/><h3>{query ? "没有找到这段对话" : scope === "archived" ? "还没有归档会话" : "从一个问题开始"}</h3><p>{query ? "换一个词，或切换会话范围再试。" : scope === "archived" ? "归档只收起会话，消息和附件都会保留。" : "点击新对话，写下你的问题。"}</p></div>}
    </div> : <div className="cloud-agents-body">
      <div className="cloud-agents-chat">
        {mobile && view !== "chat" && <div className="bw-subview-bar">
          <button type="button" onClick={() => changeView("chat")}><ArrowLeft size={14}/>返回对话</button>
          <strong>{view === "materials" ? "会话材料" : "会话成果"}</strong>
        </div>}
        {rename !== undefined && <form className="cloud-agents-rename" aria-label="重命名会话" onSubmit={event => { event.preventDefault(); void updateThread({ title: rename.trim() }); }}><label>会话名称<input autoFocus maxLength={80} value={rename} onChange={event => setRename(event.target.value)}/></label><button type="submit" disabled={updating || !rename.trim()}>保存名称</button><button type="button" disabled={updating} onClick={() => setRename(undefined)}>取消</button></form>}
        {archived && (mobile ? <div className="bw-history-notice"><LockKeyhole size={13} aria-hidden="true"/>已归档会话 · 只读</div>
          : <div className="cloud-agents-archived"><span>这段会话已归档，消息和附件均保留。</span><button type="button" disabled={updating} onClick={() => void updateThread({ archived: false })}>恢复会话</button></div>)}
        {warning && !displayedPending && <div className="cloud-agents-banner" role="status"><span>{warning}{network && activeTurn ? "，正在核对本轮进度" : ""}</span>
          <button type="button" onClick={network ? () => refresh(value => value + 1) : showSettings}>{network ? "重新读取" : "查看连接"}</button>
        </div>}
        {notice && <p className="cloud-agents-notice" role="status">{notice}</p>}
        <div ref={scroll} className="cloud-agents-messages" role="log" aria-label="会话消息" aria-live="off" hidden={view !== "chat"} onClickCapture={event => {
          if (mobile && event.target instanceof Element && event.target.closest(".agent-activity-toggle, .agent-activity summary, .agent-runtime-toggle")) follow.current = false;
        }} onScroll={event => {
          const el = event.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < (mobile ? 36 : 96);
          measureReadingPosition(el);
        }}>
          {(before === undefined ? current?.before : before) && <button type="button" disabled={loadingEarlier} onClick={() => void loadEarlier()}>查看更早消息</button>}
          {turns.length === 0 && !displayedPending && (selected && known ? <p className="cloud-agents-empty" role="status">正在读取对话…</p> :
            <div className="cloud-agents-empty">
              <p>{mobile ? "从一个问题开始" : "新对话"}</p>
            </div>)}
          <ActivityDisclosureProvider key={JSON.stringify([binding, selected])} isFollowing={isFollowing}>
          {turns.map(turn => {
            const key = processKey(turn);
            const stoppingTurn = waitingToStop !== undefined && waitingToStop === turn.attempt && Boolean(active(turn));
            const partial = turn.status === "failed" || turn.status === "stopped";
            let legacyNoMaterial = false;
            if (mobile && !turn.material && !turn.progress?.recall && turn.progress?.sourceRecallCount == null && turn.status === "completed") {
              try { legacyNoMaterial = localStorage.getItem("hub-cloud-zero-recall:" + binding + ":" + turn.id) === "1"; } catch { /* Older turns may have no local metadata. */ }
            }
            const failedBeforeReply = mobile && partial && !turn.answer.trim() && !modelSteps(turn.progress).length;
            const turnKeyRejected = turn.status === "failed" && /401|API Key|密钥/i.test(turn.error ?? "");
            const canRetry = !archived && !pending && turn.id === last?.id && (turn.id !== timeoutTurn?.id || Boolean(timeoutRequestId));
            const failureActions = partial && <>
              {turnKeyRejected && !archived && <button type="button" onClick={showSettings}>更换 API 密钥</button>}
              {canRetry &&
                <button type="button" disabled={updating} onClick={() => void retryModelTurn(turn)}>{failedBeforeReply ? "重试原轮" : "重新请求本轮模型"}</button>}
            </>;
            return <article key={turn.id} className="cloud-agents-turn">
              <div className="cloud-agents-user-message">
                {(!mobile && desktopEmbedded) && turn.created && <div className="cloud-agents-metadata"><span>你</span><time dateTime={new Date(turn.created).toISOString()}>{stamp(turn.created)}</time></div>}
                <div className={`cloud-agents-user${mobile ? " bw-chat-bubble-user" : ""}`}>
                  {turn.text && <div>{turn.text}</div>}
                  {!mobile && turn.material && materialButton(turn.material)}
                  {turn.attachments.map((file, index) => <AttachmentPreview call={call} key={file.id} file={file} local={confirmedUpload?.turn === turn.id ? confirmedUpload.attachments[index] : undefined} onAttachToLocal={desktopEmbedded ? onAttachImageToLocal : undefined}/>)}
                </div>
              </div>
              <div className={`cloud-agents-answer${mobile ? " bw-answer-card" : ""}`}>
                {mobile ? <MobileRunProgress key={key} turn={turn} provider={connection?.provider} waitingToStop={stoppingTurn} legacyNoMaterial={legacyNoMaterial} onOpen={setPreview}/> : (desktopEmbedded && (active(turn) || modelSteps(turn.progress).length > 0)) && <RunProgress key={key} turn={turn} waitingToStop={stoppingTurn}/>}
                {mobile && partial ? <MobileTurnFailure key={`recovery:${key}`} turn={turn} keyRejected={turnKeyRejected} actions={failureActions} canRetry={canRetry}
                  draft={turn.answer.trim() ? <div className="bw-answer-markdown">{markdown(turn.answer)}</div> : undefined}/>
                  : turn.answer ? (mobile ? <div className="bw-answer-markdown">{markdown(turn.answer)}</div> : markdown(turn.answer)) : !mobile && !desktopEmbedded && active(turn) && <p className="cloud-agents-answer-state" role="status">{stoppingTurn ? statusText.stopping : statusText[turn.status]}</p>}
                {!mobile && partial && <><p className="cloud-agents-answer-state" role="status">{turn.error || statusText[turn.status]}</p>{failureActions}</>}
                {turn.answer && turn.status === "completed" && answerActions(turn)}
              </div>
            </article>;
          })}
          </ActivityDisclosureProvider>
          {displayedPending && <article className="cloud-agents-turn is-pending">
            <div className="cloud-agents-user-message">
              {!mobile && <div className="cloud-agents-metadata"><span>你</span>{displayedPending.created && <time dateTime={new Date(displayedPending.created).toISOString()}>{stamp(displayedPending.created)}</time>}</div>}
              {(!mobile || Boolean(displayedPending.text.trim()) || displayedPending.attachments.length > 0) && <div className={`cloud-agents-user${mobile ? " bw-chat-bubble-user" : ""}`}>
                {displayedPending.text && <div>{displayedPending.text}</div>}
                {!mobile && displayedPending.material && materialButton(displayedPending.material)}
                {draftFiles(displayedPending.attachments)}
              </div>}
            </div>
            <div className={mobile ? "bw-outbox-strip" : "cloud-agents-delivery"}>
              {pendingContext && <details className="bw-pending-context"><summary>本机已准备 · {pendingContext.hint}</summary>
                <p>{pendingContext.detail}</p><MaterialSnapshotList items={pendingContext.items} onOpen={setPreview}/>
              </details>}
              {mobile && displayedPending.contextMode === "cloud-only" && <small>仅问模型</small>}
              <p className={mobile ? `bw-outbox-status${deliveryPhase === "rejected" ? " is-rejected" : ""}` : undefined} role="status">
                {(deliveryPhase === "sending" || deliveryPhase === "accepted") && <LoaderCircle size={14} className="cloud-agents-spinner"/>}
                {deliveryPhase === "sending" ? displayedPending.attachments.length ? "正在上传附件…" : "正在发送…" :
                  deliveryPhase === "accepted" ? ("本机已接收，正在请求模型") :
                  currentDelivery?.phase === "rejected" ? currentDelivery.error || ("模型请求未提交。") :
                  deliveryPhase === "prepared" ? "已保存本机，尚未发送" :
                  network ? "暂存本机发件箱 · 联网后将自动核对" : "正在确认是否送达 · 消息已保存在此设备"}
              </p>
              {mobile && <small>原请求 · {providerLabel(connection?.provider)} · {displayedPending.selection?.model ?? "旧记录未保存模型"} · {displayedPending.selection?.speed === "fast" ? "快速" : displayedPending.selection?.speed === "standard" ? "标准" : "速度未记录"} · {displayedPending.material?.title ?? "无本机资料"} · {displayedPending.attachments.length} 个附件</small>}
              {(canPutBack || deliveryPhase === "checking") && !busy && <div className={mobile ? "bw-outbox-actions" : "cloud-agents-pending"}>
                {deliveryPhase === "checking" && <button type="button" onClick={() => refresh(value => value + 1)}>查询原结果</button>}
                {deliveryPhase !== "prepared" && !legacyPending && <button type="button" onClick={() => void send(undefined, true)}>用原编号重试</button>}
                <button type="button" className={mobile && !canPutBack ? "is-danger" : undefined} onClick={() => {
                  if ((canPutBack && !(legacyPending && deliveryPhase === "checking")) || window.confirm(legacyPending ? "模型服务可能已接收这条消息。将旧请求放回草稿，由你确认是否再发送？" : "移除本机的重试记录？模型服务可能已接收这条消息。")) void releasePending();
                }}>{canPutBack ? "放回输入框" : "移除本机重试"}</button>
              </div>}
            </div>
          </article>}
          {mobile && archived && current && <footer className="bw-history-end">
            <strong>已读到这段归档会话的末尾</strong>
            <button type="button" disabled={updating} onClick={() => void updateThread({ archived: false })}>恢复对话<ChevronRight size={14} aria-hidden="true"/></button>
          </footer>}
        </div>
        {mobile && view === "materials" && <div className="cloud-agents-panel" aria-label="会话材料">
          {(attachments.length > 0 || materials.length > 0) && <section className="cloud-agents-panel-card"><h2>待发送</h2>{materials.map(item => <div key={item.id}>{materialButton(item)}</div>)}{draftFiles(attachments)}</section>}
          {displayedPending && (displayedPending.attachments.length > 0 || displayedPending.material) &&
            <section className="cloud-agents-panel-card"><h2>{deliveryPhase === "accepted" ? ("本机已接收") : "待确认"}</h2>{displayedPending.material && materialButton(displayedPending.material)}{draftFiles(displayedPending.attachments)}</section>}
          {turns.filter(turn => turn.material || turn.attachments.length).map(turn => <section className="cloud-agents-panel-card" key={turn.id}>
            <h2>{turn.text.slice(0, 48) || "附件"}{turn.created && <time>{stamp(turn.created)}</time>}</h2>
            {turn.material && materialButton(turn.material)}
            {turn.attachments.map((file, index) => <AttachmentPreview call={call} key={file.id} file={file} local={confirmedUpload?.turn === turn.id ? confirmedUpload.attachments[index] : undefined}/>)}
          </section>)}
          {!(attachments.length || materials.length || displayedPending?.attachments.length || displayedPending?.material || turns.some(turn => turn.material || turn.attachments.length)) &&
            <div className="cloud-agents-empty"><FileText size={27}/><h2>还没有附上材料</h2><p>已选资料、图片和视频关键帧会显示在这里。</p></div>}
          {!archived && <button className="cloud-agents-add-material" type="button" disabled={attachDisabled} onClick={() => setSheet("attachments")}><Plus size={17}/>添加材料</button>}
          {(before === undefined ? current?.before : before) && <button type="button" disabled={loadingEarlier} onClick={() => void loadEarlier()}>查看更早材料</button>}
        </div>}
        {mobile && view === "results" && <div className="cloud-agents-panel" aria-label="会话成果">
          {turns.filter(turn => turn.status === "completed" && turn.answer).reverse().map(turn => <article className="cloud-agents-panel-card cloud-agents-answer" key={turn.id}>
            <h2>{turn.text.slice(0, 48) || title}{turn.created && <time>{stamp(turn.created)}</time>}</h2>{markdown(turn.answer)}{answerActions(turn)}
          </article>)}
          {!turns.some(turn => turn.status === "completed" && turn.answer) && <div className="cloud-agents-empty"><FileText size={27}/><h2>完成的回答会留在这里</h2><button type="button" onClick={() => changeView("chat")}>回到对话</button></div>}
          {(before === undefined ? current?.before : before) && <button type="button" disabled={loadingEarlier} onClick={() => void loadEarlier()}>查看更早成果</button>}
        </div>}
        {!integratedDock && view === "chat" && !(mobile && archived) && composer}
      </div>
    </div>}
    {mobile && mobileDock && <div ref={dock} className="mobile-agent-dock">
      {chatOpen && view === "chat" && awayFromLatest && <button type="button" className="mobile-dock-latest" aria-label="回到最新内容" onClick={() => {
        follow.current = true;
        if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
        setAwayFromLatest(false);
        setCompactAi(false);
      }}><ArrowDown size={18}/></button>}
      {showDockComposer ? composer :
        <MobileNavigation active="agents" dueCount={mobileDock.dueCount} onSelect={mobileDock.onSelect} agentAction={{
          label: dockStartsSession ? "新会话" : "追问",
          compact: chatOpen && view === "chat" && compactAi,
          disabled: !draftsReady || (dockStartsSession && (busy || preparing)),
          onClick: dockStartsSession ? startNewSession : followUp,
        }}/>}
    </div>}
  </section>;
}
