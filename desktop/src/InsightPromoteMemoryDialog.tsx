import { useEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Brain, Check, Plus, X } from "lucide-react";
import { userProfileStorage } from "./UserProfileStorage";
import type { MemoryKind } from "./useSharedMemory";

type ProjectOption = { id: string; name: string };
type MemoryEntrySummary = {
  id: string;
  topicKey: string;
  projectId: string;
  version: number;
  state: string;
  title: string;
  body?: string | null;
  detail?: string;
};
type MemoryStatusView = {
  projects?: ProjectOption[];
  entries?: MemoryEntrySummary[];
};

const MEMORY_RECEIPT_PREFIX = "hub.insights.memory-promote.v1.";
const normalizeMemoryBody = (value: string) => value.replace(/\r\n/g, "\n").trim();

function isAuthoritativeActiveMatch(
  entry: MemoryEntrySummary | undefined,
  expected: { projectId: string; topicKey: string; body: string },
): entry is MemoryEntrySummary & { body: string } {
  return Boolean(
    entry &&
      entry.projectId === expected.projectId &&
      entry.topicKey === expected.topicKey &&
      entry.state === "active" &&
      typeof entry.version === "number" &&
      Number.isInteger(entry.version) &&
      entry.version > 0 &&
      typeof entry.body === "string" &&
      normalizeMemoryBody(entry.body) === normalizeMemoryBody(expected.body),
  );
}

async function memoryIntentFingerprint(intent: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle?.digest) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(intent));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < intent.length; i++) {
    const c = intent.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x01000193) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function InsightPromoteMemoryDialog({
  insightId,
  insightRevision,
  initialTitle,
  initialBody,
  sourceLabel,
  onClose,
  onSaved,
  onCancelled,
}: {
  insightId?: string;
  insightRevision?: number;
  initialTitle: string;
  initialBody: string;
  sourceLabel: string;
  onClose: () => void;
  onSaved: (message: string) => void;
  onCancelled?: (message: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Freeze the previewed insight identity/revision for the lifetime of this confirmation dialog.
  // Retries must always replay the exact revision the user previewed, never silently jump to a newer one.
  const [previewInsightId] = useState(insightId);
  const [previewRevision] = useState(insightRevision);
  const [title, setTitle] = useState(initialTitle.slice(0, 90));
  const [body, setBody] = useState(initialBody.slice(0, 1800));
  const [kind, setKind] = useState<MemoryKind>("decision");
  const [projectId, setProjectId] = useState("");
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [entries, setEntries] = useState<MemoryEntrySummary[]>([]);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pendingRetry, setPendingRetry] = useState(false);
  const [staleOrRevoked, setStaleOrRevoked] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const node = ref.current;
    if (node?.showModal) node.showModal();
    else if (node) node.open = true;
    return () => {
      node?.close?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    void invoke<MemoryStatusView>("shared_memory", {
      args: { action: "status", prepareRuntime: false },
    })
      .then((view) => {
        if (!active) return;
        const list = Array.isArray(view?.projects) ? view.projects : [];
        setProjects(list);
        setEntries(Array.isArray(view?.entries) ? view.entries : []);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function handleCancel() {
    if (saving) return;
    onCancelled?.("已取消沉淀，未写入共享记忆。");
    onClose();
  }

  async function handleCreateProject() {
    const clean = newProjectName.trim();
    if (!clean || saving) return;
    setSaving(true);
    setError("");
    try {
      const next = await invoke<MemoryStatusView>("shared_memory", {
        args: { action: "createProject", name: clean, prepareRuntime: false },
      });
      const list = Array.isArray(next?.projects) ? next.projects : [];
      setProjects(list);
      if (Array.isArray(next?.entries)) setEntries(next.entries);
      const created = list.find((p) => p.name === clean);
      if (created) {
        setProjectId(created.id);
        setPendingRetry(false);
      }
      setNewProjectName("");
      setCreatingProject(false);
      window.dispatchEvent(new CustomEvent("hub:shared-memory-content-changed"));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody || saving || staleOrRevoked) return;
    setSaving(true);
    setError("");
    try {
      const intentKey = JSON.stringify([
        previewInsightId || sourceLabel,
        previewRevision ?? 0,
        projectId,
        kind,
        cleanTitle,
        cleanBody,
      ]);
      const fingerprint = await memoryIntentFingerprint(intentKey);
      const topicKey = `insight-${fingerprint.slice(0, 16)}`;
      const requestKey = `insight-memory-${fingerprint.slice(0, 24)}`;
      const receiptStorageKey = `${MEMORY_RECEIPT_PREFIX}${fingerprint.slice(0, 24)}`;
      const hadPriorReceipt = Boolean(userProfileStorage.getItem(receiptStorageKey));
      const hadActiveBeforeSubmit = entries.some((entry) =>
        isAuthoritativeActiveMatch(entry, { projectId, topicKey, body: cleanBody }),
      );

      await invoke<MemoryStatusView | undefined>("shared_memory", {
        args: {
          action: "put",
          projectId,
          topicKey,
          title: cleanTitle,
          body: cleanBody,
          kind,
          expectedVersion: 0,
          confirmed: true,
          requestKey,
          ...(previewInsightId !== undefined ? { insightId: previewInsightId } : {}),
          ...(previewRevision !== undefined ? { insightRevision: previewRevision } : {}),
          changeReason: `洞察沉淀：${sourceLabel}`.slice(0, 200),
          prepareRuntime: false,
        },
      });
      let readbackFailed = false;
      let authoritativeEntries: MemoryEntrySummary[] = [];
      let authoritativeProjects: ProjectOption[] = projects;
      try {
        const verified = await invoke<MemoryStatusView | undefined>("shared_memory", {
          args: { action: "status", projectId, prepareRuntime: false },
        });
        if (Array.isArray(verified?.projects)) {
          authoritativeProjects = verified.projects;
          setProjects(verified.projects);
        }
        if (Array.isArray(verified?.entries)) {
          authoritativeEntries = verified.entries;
          setEntries(verified.entries);
        } else {
          readbackFailed = true;
        }
      } catch {
        readbackFailed = true;
      }

      const targetProject = projectId ? authoritativeProjects.find((p) => p.id === projectId) : undefined;
      const targetScopeAccessible = !projectId || Boolean(targetProject);
      const scopeName = projectId
        ? targetProject?.name || projects.find((p) => p.id === projectId)?.name || "选定项目"
        : "个人通用";
      const exactEntry = !readbackFailed
        ? authoritativeEntries.find((entry) => entry.topicKey === topicKey && entry.projectId === projectId)
        : undefined;
      const mismatchedTargetEntry =
        !readbackFailed && !exactEntry
          ? authoritativeEntries.find((entry) => entry.topicKey === topicKey && entry.projectId !== projectId)
          : undefined;
      const confirmedCitable =
        !readbackFailed &&
        targetScopeAccessible &&
        isAuthoritativeActiveMatch(exactEntry, { projectId, topicKey, body: cleanBody });

      if (confirmedCitable && exactEntry) {
        userProfileStorage.setItem(
          receiptStorageKey,
          JSON.stringify({ topicKey, requestKey, projectId, version: exactEntry.version }),
        );
      } else if (hadPriorReceipt) {
        userProfileStorage.removeItem(receiptStorageKey);
      }
      setPendingRetry(false);
      window.dispatchEvent(new CustomEvent("hub:shared-memory-content-changed"));

      if (confirmedCitable && exactEntry) {
        if (hadPriorReceipt || hadActiveBeforeSubmit) {
          onSaved(
            `该内容已沉淀为「${scopeName}」长期记忆（已回读确认 · 版本 v${exactEntry.version}），沿用同一请求回执，未重复写入；聊天助手、行动捕手与洞察均可按项目引用。`,
          );
        } else {
          onSaved(
            `已沉淀为「${scopeName}」长期记忆（已回读确认 · 版本 v${exactEntry.version}），聊天助手、行动捕手与洞察均可按项目引用。`,
          );
        }
      } else if (readbackFailed) {
        onSaved(
          `「${scopeName}」写入请求已提交，但按当前权限回读共享记忆失败，当前状态待核实${hadPriorReceipt ? "（已以当前回读结果为准，忽略旧回执）" : ""}。请先在共享记忆中核对实际条目，勿重复写入。`,
        );
      } else if (mismatchedTargetEntry || !targetScopeAccessible) {
        onSaved(
          `按当前权限回读到的目标范围与本次预览「${scopeName}」不匹配或受限，当前状态待核实${hadPriorReceipt ? "（已以当前状态为准，忽略旧回执）" : ""}。请先在共享记忆中核对目标范围，勿重复写入。`,
        );
      } else if (!exactEntry) {
        onSaved(
          `按当前权限回读未找到「${scopeName}」下的对应记忆条目，当前状态待核实${hadPriorReceipt ? "（已以当前状态为准，忽略旧回执）" : ""}。请先在共享记忆中核对是否已撤回或遗忘，勿重复写入。`,
        );
      } else if (exactEntry.state === "pending") {
        onSaved(
          `按当前权限回读，「${scopeName}」中的该条目处于待发布状态（pending${exactEntry.version > 0 ? ` · 版本 v${exactEntry.version}` : ""}），当前待核实${hadPriorReceipt ? "（已以当前状态为准，忽略旧回执）" : ""}。请先在共享记忆中核对发布结果，勿重复写入。`,
        );
      } else if (exactEntry.state === "review") {
        onSaved(
          `按当前权限回读，「${scopeName}」中的该条目当前处于待复核状态（review${exactEntry.version > 0 ? ` · 版本 v${exactEntry.version}` : ""}），当前待核实${hadPriorReceipt ? "（已以当前状态为准，忽略旧回执）" : ""}。请先在共享记忆中完成复核，勿重复写入。`,
        );
      } else if (
        ["revoked", "withdrawn", "deleting", "forgotten", "unavailable", "restricted"].includes(exactEntry.state)
      ) {
        onSaved(
          `按当前权限回读，「${scopeName}」中的该条目当前已撤回或受限（状态：${exactEntry.state}）${hadPriorReceipt ? "，已以当前状态为准，忽略旧回执" : ""}。请先在共享记忆中核对条目状态，勿重复写入。`,
        );
      } else if (exactEntry.state !== "active") {
        onSaved(
          `按当前权限回读，「${scopeName}」中的该条目当前状态为「${exactEntry.state || "未知"}」，当前待核实${hadPriorReceipt ? "（已以当前状态为准，忽略旧回执）" : ""}。请先在共享记忆中核对，勿重复写入。`,
        );
      } else if (!Number.isInteger(exactEntry.version) || exactEntry.version <= 0) {
        onSaved(
          `按当前权限回读，「${scopeName}」中的该条目缺少当前有效版本，状态待核实${hadPriorReceipt ? "（已以当前状态为准，忽略旧回执）" : ""}。请先在共享记忆中核对，勿重复写入。`,
        );
      } else if (typeof exactEntry.body !== "string") {
        onSaved(
          `按当前权限回读，「${scopeName}」中的该条目（版本 v${exactEntry.version}）正文当前受限或不可读取${exactEntry.detail ? `（${exactEntry.detail}）` : ""}，状态待核实${hadPriorReceipt ? "（已以当前状态为准，忽略旧回执）" : ""}。请先在共享记忆中核对，勿重复写入。`,
        );
      } else {
        onSaved(
          `按当前权限回读，「${scopeName}」中的该条目（版本 v${exactEntry.version}）正文与本次预览不一致，状态待核实${hadPriorReceipt ? "（已以当前状态为准，忽略旧回执）" : ""}。请先在共享记忆中核对实际正文，勿重复写入。`,
        );
      }
      onClose();
    } catch (reason) {
      const reasonText = reason instanceof Error ? reason.message : String(reason);
      if (/撤回|撤权|不可访问|版本已变化|版本失效|已更新|权限/u.test(reasonText)) {
        setStaleOrRevoked(true);
        setPendingRetry(false);
        setError(`${reasonText}。原发现版本或访问权限已变化，未自动切换最新版本，请关闭窗口重新阅读当前发现后再确认。`);
      } else {
        setPendingRetry(true);
        setError(`${reasonText}（重试将沿用同一预览版本与请求回执，不会重复创建）`);
      }
    } finally {
      setSaving(false);
    }
  }

  const scopeName = projectId ? projects.find((p) => p.id === projectId)?.name || "选定项目" : "个人通用";
  const kindLabel = kind === "rule" ? "每次使用（长期规则）" : "相关时参考（事实/共识）";

  return (
    <dialog
      ref={ref}
      className="insights-dialog insights-memory-dialog"
      aria-label="沉淀为全 Hub 长期记忆"
      onCancel={(event) => {
        event.preventDefault();
        handleCancel();
      }}
    >
      <header>
        <h2>
          <Brain size={16} aria-hidden="true" /> 沉淀为全 Hub 长期记忆
        </h2>
        <button type="button" className="icon-button" aria-label="关闭对话框" disabled={saving} onClick={handleCancel}>
          <X size={19} />
        </button>
      </header>
      <form className="insights-memory-form" onSubmit={(e) => void handleSubmit(e)}>
        <p className="insights-dialog-intro">
          洞察中的阶段性发现默认留在洞察面板。仅将经你确认的长期原则或项目共识保存到本机共享记忆（SQLite + Markdown），连同适用条件一起发送，绝不截断。
        </p>
        <label>
          记忆标题
          <input
            required
            maxLength={90}
            disabled={saving}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setPendingRetry(false);
            }}
            placeholder="简洁概括一条长期事实或规则"
          />
        </label>
        <div className="insights-memory-row">
          <label>
            归属范围
            <select
              aria-label="长期记忆归属范围"
              disabled={loading || saving}
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setPendingRetry(false);
              }}
            >
              <option value="">个人通用</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            使用方式
            <select
              aria-label="长期记忆使用方式"
              disabled={saving}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as MemoryKind);
                setPendingRetry(false);
              }}
            >
              <option value="decision">相关时参考（事实/共识）</option>
              <option value="rule">每次使用（长期规则）</option>
            </select>
          </label>
        </div>
        <div className="insights-memory-project-tools">
          {!creatingProject ? (
            <button
              type="button"
              className="insights-link-btn"
              disabled={loading || saving}
              onClick={() => setCreatingProject(true)}
            >
              <Plus size={13} aria-hidden="true" /> 新建项目范围
            </button>
          ) : (
            <div className="insights-memory-new-project">
              <input
                aria-label="新建记忆项目名"
                maxLength={80}
                placeholder="如：T29 线束"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
              />
              <button
                type="button"
                disabled={saving || !newProjectName.trim()}
                onClick={() => void handleCreateProject()}
              >
                创建
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setCreatingProject(false);
                  setNewProjectName("");
                }}
              >
                取消
              </button>
            </div>
          )}
        </div>
        <label>
          完整正文（建议保留适用条件与边界）
          <textarea
            required
            rows={5}
            maxLength={1800}
            disabled={saving}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              setPendingRetry(false);
            }}
          />
        </label>
        <section className="insights-writeback-preview" aria-label="写回目标与内容确认">
          <strong>写回目标与确认</strong>
          <p>
            将写入 <strong>本机共享记忆（SQLite + Markdown）· {scopeName}</strong>（{kindLabel}），标题为「
            <strong>{title.trim() || "请先填写标题"}</strong>」，来源：{sourceLabel}
            {previewRevision !== undefined ? `（确认版本 r${previewRevision}）` : ""}。
          </p>
          <p className="insights-muted">
            确认一次仅产生一条可回读记录；重复确认同一内容将沿用同一预览版本与请求回执，不会重复创建；取消不会写入任何内容。
          </p>
        </section>
        {error && (
          <p className="insights-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" disabled={saving} onClick={handleCancel}>
            {staleOrRevoked ? "关闭并重新阅读" : "取消"}
          </button>
          <button
            type="submit"
            className="insights-primary"
            disabled={saving || loading || staleOrRevoked || !title.trim() || !body.trim()}
          >
            <Check size={15} aria-hidden="true" />{" "}
            {saving ? "保存中…" : pendingRetry ? "按同一回执重试" : "确认并记住"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
