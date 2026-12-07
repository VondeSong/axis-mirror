import { CalendarCheck2, Check, ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  TASK_PLANNING_CONSTRAINTS,
  useTaskPlanningSnapshot,
  type TaskPlanningCandidate,
} from "./AgentTaskPlanning";
import "./AgentTaskPlanning.css";

export function AgentTaskPlanningBar({
  disabled,
  latestAnswerText = "",
  onApplyConstraint,
  onInjectSnapshot,
  onExit,
}: {
  disabled: boolean;
  latestAnswerText?: string;
  onApplyConstraint: (constraintText: string) => void;
  onInjectSnapshot: () => void;
  onExit: () => void;
}) {
  const snapshot = useTaskPlanningSnapshot();
  const [expanded, setExpanded] = useState(false);
  const [planningId, setPlanningId] = useState<string | null>(null);
  const [planError, setPlanError] = useState("");
  const [localPlannedIds, setLocalPlannedIds] = useState<Set<string>>(() => new Set());

  const matchedCandidates = useMemo(() => {
    if (!snapshot || !latestAnswerText.trim()) return [];
    const normalized = latestAnswerText.toLowerCase();
    return snapshot.candidates.filter((item) => {
      const title = item.title.trim().toLowerCase();
      return title.length >= 2 && normalized.includes(title);
    });
  }, [snapshot, latestAnswerText]);

  const isPlanned = (item: TaskPlanningCandidate) => item.plannedToday || localPlannedIds.has(item.id);
  const effectivePlannedCount = snapshot
    ? snapshot.plannedCount + snapshot.candidates.filter((c) => !c.plannedToday && localPlannedIds.has(c.id)).length
    : 0;
  const planFull = snapshot ? effectivePlannedCount >= snapshot.planLimit : false;

  async function handlePlan(item: TaskPlanningCandidate) {
    if (!snapshot?.onPlanTask || planningId || isPlanned(item) || planFull) return;
    setPlanningId(item.id);
    setPlanError("");
    try {
      await snapshot.onPlanTask(item.id);
      setLocalPlannedIds((prev) => new Set(prev).add(item.id));
    } catch (reason) {
      setPlanError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPlanningId(null);
    }
  }

  return (
    <section className="agent-mode-context agent-plan-context" aria-label="任务规划模式">
      <div className="agent-plan-head">
        <div className="agent-plan-title">
          <CalendarCheck2 size={14} aria-hidden="true" />
          <strong>任务规划</strong>
          {snapshot ? (
            <span className="agent-plan-meta">
              今日已排 {effectivePlannedCount}/{snapshot.planLimit} · 候选 {snapshot.candidates.length} 项
              {snapshot.blockedCount > 0 ? `（已排除 ${snapshot.blockedCount} 项阻塞）` : ""}
            </span>
          ) : (
            <span className="agent-plan-meta">打开「任务」视图或点击「AI 安排今天」可自动带入实时待办</span>
          )}
        </div>
        <div className="agent-plan-head-actions">
          {snapshot && (
            <>
              <button
                type="button"
                className="agent-plan-mini-btn"
                disabled={disabled}
                onClick={onInjectSnapshot}
                title="将最新待办清单重新填入当前对话"
              >
                带入最新清单
              </button>
              <button
                type="button"
                className="agent-plan-mini-btn"
                aria-expanded={expanded}
                onClick={() => setExpanded((v) => !v)}
              >
                <span>候选 ({snapshot.candidates.length})</span>
                {expanded ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
              </button>
            </>
          )}
          <button
            type="button"
            className="agent-mode-exit"
            aria-label="退出任务规划模式"
            disabled={disabled}
            onClick={onExit}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="agent-plan-constraints" role="group" aria-label="快捷排期约束">
        {TASK_PLANNING_CONSTRAINTS.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className="agent-plan-chip"
            disabled={disabled}
            onClick={() => onApplyConstraint(chip.text)}
          >
            + {chip.label}
          </button>
        ))}
      </div>

      {snapshot && matchedCandidates.length > 0 && (
        <div className="agent-plan-matched" aria-label="助手建议的一键排入项">
          <span className="agent-plan-matched-label">识别到助手推荐的任务，可直接落地排入今天：</span>
          <div className="agent-plan-matched-list">
            {matchedCandidates.map((item) => {
              const done = isPlanned(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`agent-plan-adopt-btn${done ? " is-done" : ""}`}
                  disabled={done || planFull || planningId === item.id || !snapshot.onPlanTask}
                  onClick={() => void handlePlan(item)}
                >
                  {done ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                  <span>{item.title}</span>
                  <em>{done ? "已排入" : planningId === item.id ? "排入中…" : "排入今天"}</em>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {snapshot && expanded && (
        <div className="agent-plan-drawer" aria-label="全部非阻塞候选任务">
          {snapshot.candidates.length === 0 ? (
            <p className="agent-plan-empty">当前范围内暂无未排期的非阻塞候选任务。</p>
          ) : (
            <ul className="agent-plan-list">
              {snapshot.candidates.slice(0, 15).map((item) => {
                const done = isPlanned(item);
                return (
                  <li key={item.id} className="agent-plan-row">
                    <div className="agent-plan-row-info">
                      <strong title={item.title}>{item.title}</strong>
                      <small>
                        {[
                          item.collectionName,
                          item.dueAt ? `截止 ${item.dueAt}` : "",
                          item.priority ? `P${item.priority}` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ") || "普通待办"}
                      </small>
                    </div>
                    <button
                      type="button"
                      className={`agent-plan-row-btn${done ? " is-done" : ""}`}
                      disabled={done || planFull || planningId === item.id || !snapshot.onPlanTask}
                      onClick={() => void handlePlan(item)}
                    >
                      {done ? "已排入今天" : planningId === item.id ? "处理中…" : "排入今天"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {planError && (
        <p className="agent-plan-error" role="alert">
          {planError}
        </p>
      )}
    </section>
  );
}
