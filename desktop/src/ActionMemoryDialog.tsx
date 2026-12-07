import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { Brain, CheckCircle2, ChevronDown, ChevronRight, Database, Folder, FolderOpen, Globe, Layers, Plus, ShieldCheck, X } from "lucide-react";
import { useSharedMemory, type MemoryContent, type MemoryEntry, type MemoryKind } from "./useSharedMemory";
import type { HarvestTaskContext } from "./ActionEvidence";
import type { HarvestMemoryAudit, HarvestProvidedMemory } from "./ActionState";
import type { MemorySelection } from "./AgentPreferences";

const usageLabel = (kind: string) => (kind === "rule" ? "每次使用" : "相关时参考");
const stateLabel: Record<string, string> = {
  pending: "等待核验",
  inactive: "已停用",
  review: "待重新确认",
  deleting: "清理未完成",
};

function InlineMemoryForm({
  initial,
  projectId,
  projects,
  fixedScope,
  disabled,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  initial: MemoryContent;
  projectId: string;
  projects: { id: string; name: string }[];
  fixedScope: boolean;
  disabled: boolean;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (content: MemoryContent, targetProjectId: string) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const [kind, setKind] = useState<MemoryKind>(initial.kind);
  const [targetProject, setTargetProject] = useState(projectId);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (disabled || saving || !title.trim() || !body.trim()) return;
    setSaving(true);
    try {
      const ok = await onSubmit({ title: title.trim(), body: body.trim(), kind }, targetProject);
      if (ok) onCancel();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="aw-memory-form" onSubmit={(event) => void handleSubmit(event)}>
      <label>
        标题
        <input
          required
          maxLength={90}
          disabled={disabled || saving}
          placeholder="如：华通 = T29 密封件供应商"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        完整正文（建议一条只写一个意思，连同适用条件一起保存，发送时绝不截断）
        <textarea
          required
          rows={3}
          maxLength={1800}
          disabled={disabled || saving}
          placeholder="例如：华通负责 T29 尾盖密封件耐温报告与试装配合，仅适用于试装阶段。"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div className="aw-memory-form-row">
        <label>
          使用方式
          <select disabled={disabled || saving} value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)}>
            <option value="decision">相关时参考（事实/决定）</option>
            <option value="rule">每次使用（个人/项目规则）</option>
          </select>
        </label>
        <label>
          归属范围
          {fixedScope ? (
            <input
              readOnly
              disabled
              value={projects.find((p) => p.id === targetProject)?.name || (targetProject ? "原项目" : "个人通用")}
            />
          ) : (
            <select
              disabled={disabled || saving}
              value={targetProject}
              onChange={(e) => setTargetProject(e.target.value)}
            >
              <option value="">个人通用</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          )}
        </label>
      </div>
      <div className="aw-memory-form-actions">
        <button type="button" disabled={saving} onClick={onCancel}>
          取消
        </button>
        <button type="submit" className="aw-primary" disabled={disabled || saving || !title.trim() || !body.trim()}>
          {saving ? "保存中…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

export function ActionMemoryDialog({
  open,
  onClose,
  taskContext,
  recentAudits,
}: {
  open: boolean;
  onClose: () => void;
  taskContext: HarvestTaskContext;
  recentAudits: Array<{ unitTitle: string; audit: HarvestMemoryAudit }>;
}) {
  const [tab, setTab] = useState<"memory" | "progress">("memory");
  const [scopeFilter, setScopeFilter] = useState<string>("__all__");
  const [showInactive, setShowInactive] = useState(false);
  const [showEmptyProjects, setShowEmptyProjects] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [forgettingId, setForgettingId] = useState<string | null>(null);
  const [selection, setSelection] = useState<MemorySelection>({ projectId: "", enabled: true });
  const headingId = useId();
  const memory = useSharedMemory({
    active: false,
    blocked: false,
    selection,
    onSelectionChange: setSelection,
  });

  useEffect(() => {
    if (open) {
      const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
      memory.openManager(trigger);
    }
  }, [open]);

  const allEntries = memory.view?.entries ?? [];
  const projects = memory.view?.projects ?? [];
  const activeEntries = useMemo(() => allEntries.filter((entry) => entry.state === "active"), [allEntries]);
  const inactiveCount = useMemo(
    () => allEntries.filter((entry) => entry.state === "inactive").length,
    [allEntries],
  );
  const visibleEntries = useMemo(
    () => allEntries.filter((entry) => showInactive || entry.state !== "inactive"),
    [allEntries, showInactive],
  );
  const projectCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of visibleEntries) {
      map.set(entry.projectId, (map.get(entry.projectId) || 0) + 1);
    }
    return map;
  }, [visibleEntries]);
  const populatedProjects = useMemo(
    () => projects.filter((p) => (projectCounts.get(p.id) || 0) > 0),
    [projects, projectCounts],
  );
  const emptyProjects = useMemo(
    () => projects.filter((p) => (projectCounts.get(p.id) || 0) === 0),
    [projects, projectCounts],
  );

  const filteredEntries = useMemo(() => {
    return visibleEntries.filter((entry) => {
      if (scopeFilter === "__all__") return true;
      return entry.projectId === scopeFilter;
    });
  }, [visibleEntries, scopeFilter]);

  const providedSummary = useMemo(() => {
    const byId = new Map<string, { item: HarvestProvidedMemory; scopes: Set<string> }>();
    let omittedByScope = 0;
    let omittedByRelevance = 0;
    let omittedByBudget = 0;
    const scopeLabels = new Set<string>();
    for (const row of recentAudits) {
      scopeLabels.add(row.audit.scopeLabel);
      omittedByScope = Math.max(omittedByScope, row.audit.omittedByScope);
      omittedByRelevance = Math.max(omittedByRelevance, row.audit.omittedByRelevance);
      omittedByBudget = Math.max(omittedByBudget, row.audit.omittedByBudget);
      for (const item of row.audit.provided) {
        const key = `${item.id}:${item.version}`;
        const existing = byId.get(key);
        if (existing) {
          existing.scopes.add(row.audit.scopeLabel);
        } else {
          byId.set(key, { item, scopes: new Set([row.audit.scopeLabel]) });
        }
      }
    }
    return {
      items: [...byId.values()],
      scopeLabels: [...scopeLabels],
      omittedByScope,
      omittedByRelevance,
      omittedByBudget,
    };
  }, [recentAudits]);

  if (!open) return null;

  const scopeNameOf = (projectId: string) =>
    !projectId ? "个人通用" : projects.find((p) => p.id === projectId)?.name || "原项目";
  const activeScopeTitle = scopeFilter === "__all__" ? "全部范围" : scopeNameOf(scopeFilter);
  const activeScopeSubtitle =
    scopeFilter === "__all__"
      ? "父级归属 · 汇总全部记忆（发送模型时仍按项目隔离）"
      : scopeFilter === ""
        ? "父级归属 · 所有项目扫描时共用"
        : "所属项目 · 仅关联该项目时提供给模型";

  return (
    <div
      className="aw-memory-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="aw-memory-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <header className="aw-memory-head">
          <div className="aw-memory-title">
            <Brain size={15} aria-hidden="true" />
            <h3 id={headingId}>行动捕手参考上下文</h3>
          </div>
          <div className="aw-memory-tabs" role="tablist" aria-label="上下文视图">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "memory"}
              onClick={() => setTab("memory")}
            >
              长期记忆 ({activeEntries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "progress"}
              onClick={() => setTab("progress")}
            >
              当前任务进展 ({taskContext.activeTasks.length + taskContext.activeWaits.length})
            </button>
          </div>
          <button type="button" className="aw-memory-close" aria-label="关闭参考上下文" onClick={onClose}>
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="aw-memory-body">
          {tab === "memory" ? (
            <div className="aw-memory-working">
              <p className="aw-memory-note">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>
                  长期记忆保存在本机 SQLite 与 Markdown（全 Hub 聊天、行动捕手与洞察共用，切换模型通用）。洞察中的阶段性发现留在洞察面板，仅经您确认的长期原则与项目共识保存在这里；发送时按项目隔离并完整发送正文，绝不截断适用条件。
                </span>
              </p>

              <section className="aw-memory-section aw-memory-provided-section">
                <div className="aw-memory-section-head">
                  <h4>最近扫描实际提供的长期记忆 ({providedSummary.items.length})</h4>
                  {providedSummary.scopeLabels.length > 0 && (
                    <small>涉及范围：{providedSummary.scopeLabels.join(" / ")}</small>
                  )}
                </div>
                {recentAudits.length === 0 ? (
                  <p className="aw-memory-empty">
                    尚未完成本轮文档扫描；扫描完成后会在此透明列出每次实际提供给模型的条目与版本。
                  </p>
                ) : providedSummary.items.length > 0 ? (
                  <>
                    <ul className="aw-memory-cards">
                      {providedSummary.items.map(({ item }) => (
                        <li key={`${item.id}:${item.version}`} className="aw-memory-card is-provided">
                          <div className="aw-memory-card-head">
                            <strong>
                              <CheckCircle2 size={12} aria-hidden="true" /> {item.title || item.id}
                            </strong>
                            <div className="aw-memory-badges">
                              <span>{item.scopeName}</span>
                              <span>{usageLabel(item.kind)}</span>
                              <span>第 {item.version} 版</span>
                            </div>
                          </div>
                          <p className="aw-memory-card-body">{item.body}</p>
                        </li>
                      ))}
                    </ul>
                    {(providedSummary.omittedByScope > 0 ||
                      providedSummary.omittedByRelevance > 0 ||
                      providedSummary.omittedByBudget > 0) && (
                      <p className="aw-memory-omit">
                        未带入统计：
                        {providedSummary.omittedByScope > 0 &&
                          ` 其他项目隔离 ${providedSummary.omittedByScope} 条`}
                        {providedSummary.omittedByRelevance > 0 &&
                          ` · 与材料不相关跳过 ${providedSummary.omittedByRelevance} 条`}
                        {providedSummary.omittedByBudget > 0 &&
                          ` · 超出预算整条跳过 ${providedSummary.omittedByBudget} 条（不截断正文）`}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="aw-memory-empty">
                    最近扫描没有向模型提供长期记忆
                    {providedSummary.omittedByScope > 0
                      ? `（已按项目隔离排除 ${providedSummary.omittedByScope} 条其他项目记忆）`
                      : providedSummary.omittedByRelevance > 0
                        ? `（${providedSummary.omittedByRelevance} 条事实记忆与近期文档主题无关）`
                        : "。"}
                  </p>
                )}
              </section>

              <section className="aw-memory-section aw-memory-saved-section">
                <div className="aw-memory-section-head">
                  <h4>
                    全部已保存的长期记忆（{activeEntries.length} 条启用
                    {inactiveCount > 0 ? ` · ${inactiveCount} 条停用` : ""}）
                  </h4>
                  <small>左侧选择父级归属（项目 / 个人通用），右侧查看与管理该归属下的记忆</small>
                </div>

                <div className="aw-memory-browser">
                  <aside className="aw-memory-scope-pane" aria-label="记忆归属项目目录">
                    <div className="aw-memory-scope-head">
                      <span className="aw-memory-scope-title">归属范围 / 项目</span>
                      <button
                        type="button"
                        className="aw-memory-add-btn"
                        disabled={memory.blocked || !memory.view}
                        onClick={() => setCreatingProject((v) => !v)}
                      >
                        <Plus size={12} aria-hidden="true" /> 新建项目
                      </button>
                    </div>

                    {creatingProject && (
                      <form
                        className="aw-memory-project-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const clean = newProjectName.trim();
                          if (!clean || memory.blocked) return;
                          void memory
                            .perform({ action: "createProject", name: clean }, `已新建项目「${clean}」`)
                            .then((ok) => {
                              if (ok) {
                                setNewProjectName("");
                                setCreatingProject(false);
                                setShowEmptyProjects(true);
                              }
                            });
                        }}
                      >
                        <input
                          aria-label="新项目名称"
                          required
                          maxLength={80}
                          placeholder="输入项目名称，如：T29 线束"
                          value={newProjectName}
                          onChange={(e) => setNewProjectName(e.target.value)}
                        />
                        <div className="aw-memory-project-form-actions">
                          <button
                            type="button"
                            onClick={() => {
                              setCreatingProject(false);
                              setNewProjectName("");
                            }}
                          >
                            取消
                          </button>
                          <button type="submit" className="aw-primary" disabled={memory.blocked || !newProjectName.trim()}>
                            创建
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="aw-memory-scope-list" role="group" aria-label="按范围筛选已保存记忆">
                      <div className="aw-memory-scope-item">
                        <button
                          type="button"
                          className="aw-memory-scope-btn"
                          aria-pressed={scopeFilter === "__all__"}
                          onClick={() => setScopeFilter("__all__")}
                        >
                          <Layers size={13} aria-hidden="true" />
                          <span className="aw-memory-scope-name">全部</span>
                          <span className="aw-memory-scope-count"> ({visibleEntries.length})</span>
                        </button>
                      </div>
                      <div className="aw-memory-scope-item">
                        <button
                          type="button"
                          className="aw-memory-scope-btn"
                          aria-pressed={scopeFilter === ""}
                          onClick={() => setScopeFilter("")}
                        >
                          <Globe size={13} aria-hidden="true" />
                          <span className="aw-memory-scope-name">个人通用</span>
                          <span className="aw-memory-scope-count"> ({projectCounts.get("") || 0})</span>
                        </button>
                      </div>

                      {(populatedProjects.length > 0 || emptyProjects.length > 0) && (
                        <div className="aw-memory-scope-group-label">按项目隔离</div>
                      )}

                      {populatedProjects.map((project) => {
                        const count = projectCounts.get(project.id) || 0;
                        const active = scopeFilter === project.id;
                        return (
                          <div key={project.id} className="aw-memory-scope-item">
                            <button
                              type="button"
                              className="aw-memory-scope-btn"
                              aria-pressed={active}
                              title={project.name}
                              onClick={() => setScopeFilter(project.id)}
                            >
                              {active ? <FolderOpen size={13} aria-hidden="true" /> : <Folder size={13} aria-hidden="true" />}
                              <span className="aw-memory-scope-name">{project.name}</span>
                              <span className="aw-memory-scope-count"> ({count})</span>
                            </button>
                          </div>
                        );
                      })}

                      {emptyProjects.length > 0 && (
                        <button
                          type="button"
                          className="aw-memory-empty-projects-toggle"
                          aria-expanded={showEmptyProjects}
                          onClick={() => setShowEmptyProjects((v) => !v)}
                        >
                          {showEmptyProjects ? (
                            <ChevronDown size={12} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={12} aria-hidden="true" />
                          )}
                          <span>{showEmptyProjects ? "收起空项目" : `显示空项目 (${emptyProjects.length})`}</span>
                        </button>
                      )}

                      {showEmptyProjects &&
                        emptyProjects.map((project) => {
                          const totalEntriesInProject = allEntries.filter(
                            (entry) => entry.projectId === project.id && entry.state !== "forgotten",
                          ).length;
                          const active = scopeFilter === project.id;
                          return (
                            <div key={project.id} className="aw-memory-scope-item is-empty">
                              <button
                                type="button"
                                className="aw-memory-scope-btn"
                                aria-pressed={active}
                                title={project.name}
                                onClick={() => setScopeFilter(project.id)}
                              >
                                {active ? <FolderOpen size={13} aria-hidden="true" /> : <Folder size={13} aria-hidden="true" />}
                                <span className="aw-memory-scope-name">{project.name}</span>
                                <span className="aw-memory-scope-count"> (0)</span>
                              </button>
                              {totalEntriesInProject === 0 && (
                                <button
                                  type="button"
                                  className="aw-memory-delete-project"
                                  aria-label={`删除空项目 ${project.name}`}
                                  title={`删除空项目「${project.name}」`}
                                  disabled={memory.blocked}
                                  onClick={() => {
                                    void memory
                                      .perform(
                                        { action: "deleteProject", projectId: project.id },
                                        `已删除空项目「${project.name}」`,
                                      )
                                      .then((ok) => {
                                        if (ok && scopeFilter === project.id) setScopeFilter("__all__");
                                      });
                                  }}
                                >
                                  <X size={11} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  </aside>

                  <div className="aw-memory-detail-pane" aria-label="当前归属下的记忆条目">
                    <div className="aw-memory-detail-head">
                      <div className="aw-memory-detail-crumb">
                        <span className="aw-memory-detail-eyebrow">{activeScopeSubtitle}</span>
                        <div className="aw-memory-detail-title">
                          {scopeFilter === "__all__" ? (
                            <Layers size={14} aria-hidden="true" />
                          ) : scopeFilter === "" ? (
                            <Globe size={14} aria-hidden="true" />
                          ) : (
                            <FolderOpen size={14} aria-hidden="true" />
                          )}
                          <strong title={activeScopeTitle}>{activeScopeTitle}</strong>
                          <span className="aw-memory-detail-count">{filteredEntries.length} 条记忆</span>
                        </div>
                      </div>
                      <div className="aw-memory-head-tools">
                        <label className="aw-memory-toggle">
                          <input
                            type="checkbox"
                            checked={showInactive}
                            onChange={(e) => setShowInactive(e.target.checked)}
                          />
                          显示已停用{inactiveCount > 0 ? ` (${inactiveCount})` : ""}
                        </label>
                        <button
                          type="button"
                          className="aw-memory-add-btn"
                          disabled={memory.blocked || !memory.view}
                          onClick={() => setEditingId("new")}
                        >
                          <Plus size={12} aria-hidden="true" /> 新建记忆
                        </button>
                      </div>
                    </div>

                    <div className="aw-memory-detail-scroll">
                      {memory.error && (
                        <p role="alert" className="aw-memory-error">
                          {memory.error}{" "}
                          <button type="button" onClick={() => void memory.retryRead()}>
                            重试读取
                          </button>
                        </p>
                      )}
                      {memory.notice && !memory.error && (
                        <p role="status" className="aw-memory-status">
                          {memory.notice}
                        </p>
                      )}

                      {editingId === "new" && (
                        <InlineMemoryForm
                          key={`new:${scopeFilter}`}
                          initial={{ title: "", body: "", kind: "decision" }}
                          projectId={scopeFilter === "__all__" ? "" : scopeFilter}
                          projects={projects}
                          fixedScope={false}
                          disabled={memory.blocked}
                          submitLabel="确认并记住"
                          onCancel={() => setEditingId(null)}
                          onSubmit={(content, targetProjectId) =>
                            memory.save(
                              content,
                              { projectId: targetProjectId, topicKey: content.title, expectedVersion: 0 },
                              `已记住 · ${scopeNameOf(targetProjectId)}`,
                            )
                          }
                        />
                      )}

                      {!memory.view ? (
                        <p className="aw-memory-empty">{memory.loading ? "正在读取本地长期记忆…" : "暂无法读取记忆。"}</p>
                      ) : filteredEntries.length ? (
                        <ul className="aw-memory-cards">
                          {filteredEntries.map((entry: MemoryEntry) => (
                            <li key={entry.id} className="aw-memory-card" data-state={entry.state}>
                              {editingId === entry.id ? (
                                <InlineMemoryForm
                                  initial={{ title: entry.title, body: entry.body ?? "", kind: entry.kind }}
                                  projectId={entry.projectId}
                                  projects={projects}
                                  fixedScope={true}
                                  disabled={memory.blocked}
                                  submitLabel={
                                    entry.state === "inactive" || entry.state === "review" ? "重新确认" : "保存新版本"
                                  }
                                  onCancel={() => setEditingId(null)}
                                  onSubmit={(content) =>
                                    memory.save(
                                      content,
                                      {
                                        projectId: entry.projectId,
                                        topicKey: entry.topicKey,
                                        expectedVersion: entry.version,
                                      },
                                      "已保存新版本",
                                    )
                                  }
                                />
                              ) : (
                                <>
                                  <div className="aw-memory-card-head">
                                    <strong>{entry.title}</strong>
                                    <div className="aw-memory-badges">
                                      {scopeFilter === "__all__" && <span>{scopeNameOf(entry.projectId)}</span>}
                                      <span>{usageLabel(entry.kind)}</span>
                                      <span>第 {entry.version} 版</span>
                                      {stateLabel[entry.state] && <span className="is-muted">{stateLabel[entry.state]}</span>}
                                    </div>
                                  </div>
                                  <p className="aw-memory-card-body">{entry.body ?? entry.detail ?? "正文暂不可用"}</p>
                                  {forgettingId === entry.id ? (
                                    <div className="aw-memory-forget-bar">
                                      <span>确认彻底遗忘这条记忆及历史正文？</span>
                                      <button
                                        type="button"
                                        className="aw-memory-danger"
                                        disabled={memory.blocked}
                                        onClick={() =>
                                          void memory
                                            .perform(
                                              { action: "forget", id: entry.id, expectedVersion: entry.version, confirmed: true },
                                              "已遗忘这条记忆",
                                            )
                                            .then(() => setForgettingId(null))
                                        }
                                      >
                                        确认遗忘
                                      </button>
                                      <button type="button" onClick={() => setForgettingId(null)}>
                                        取消
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="aw-memory-card-actions">
                                      {["active", "inactive", "review"].includes(entry.state) && (
                                        <button
                                          type="button"
                                          disabled={memory.blocked}
                                          onClick={() => setEditingId(entry.id)}
                                        >
                                          {entry.state === "inactive" || entry.state === "review" ? "重新确认" : "编辑"}
                                        </button>
                                      )}
                                      {entry.state === "active" && (
                                        <button
                                          type="button"
                                          disabled={memory.blocked}
                                          onClick={() =>
                                            void memory.perform(
                                              { action: "deactivate", id: entry.id, expectedVersion: entry.version },
                                              "已停用这条记忆",
                                            )
                                          }
                                        >
                                          停用
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={memory.blocked}
                                        onClick={() => setForgettingId(entry.id)}
                                      >
                                        遗忘
                                      </button>
                                    </div>
                                  )}
                                </>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="aw-memory-empty-state">
                          <p className="aw-memory-empty">「{activeScopeTitle}」下暂无已保存的长期记忆。</p>
                          {!memory.blocked && memory.view && (
                            <button
                              type="button"
                              className="aw-memory-add-btn"
                              onClick={() => setEditingId("new")}
                            >
                              <Plus size={12} aria-hidden="true" /> 在「{activeScopeTitle}」下新建记忆
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          ) : (
            <div className="aw-memory-working is-progress">
              <p className="aw-memory-note">
                <Database size={14} aria-hidden="true" />
                <span>
                  以下数据直接从任务面板实时读取（{taskContext.day}），不属于长期记忆。你在任务面板更新状态或收件后，下次扫描自动按新状态判重，不把昨天的状态固化成长期规则。
                </span>
              </p>

              <section className="aw-memory-section">
                <h4>当前外部等待项 ({taskContext.activeWaits.length})</h4>
                {taskContext.activeWaits.length ? (
                  <ul>
                    {taskContext.activeWaits.map((wait, idx) => (
                      <li key={`${wait.taskId}-${idx}`}>
                        <strong>
                          等 {wait.who} · {wait.what}
                        </strong>
                        <small>
                          关联任务：{wait.taskTitle}
                          {wait.review ? ` · 回看 ${wait.review}` : ""}
                          {wait.blocking ? " · 阻塞" : ""}
                        </small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="aw-memory-empty">当前暂无进行中的外部等待项。</p>
                )}
              </section>

              <section className="aw-memory-section">
                <h4>当前活跃待办 ({taskContext.activeTasks.length})</h4>
                {taskContext.activeTasks.length ? (
                  <ul>
                    {taskContext.activeTasks.map((task) => (
                      <li key={task.id}>
                        <strong>{task.title}</strong>
                        <small>
                          {task.list || "收件箱"}
                          {task.due ? ` · 截止 ${task.due}` : ""}
                        </small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="aw-memory-empty">当前暂无未完成的活跃任务。</p>
                )}
              </section>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
