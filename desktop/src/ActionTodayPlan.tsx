import { useContext, useEffect, useMemo, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { generate, shiftDay, type Claim } from "./ActionEvidence";
import { archiveAction } from "./ActionJournal";
import { hasBlockingWait, identity, type ActionMeta } from "./ActionState";
import type { UnifiedTask } from "./TaskWorkspacePresentation";
import { AgentPanelContext, AgentTextMaterialContext } from "./StandaloneAgentLauncher";
import {
  buildTaskPlanningMaterialText,
  buildTaskPlanningPrompt,
  publishTaskPlanningContext,
  requestAgentTaskPlanning,
  type TaskPlanningSnapshot,
} from "./AgentTaskPlanning";

export function ActionTodayPlan({
  tasks,
  day,
  planFull = false,
  meta,
  onPlan,
}: {
  tasks: UnifiedTask[];
  day: string;
  planFull?: boolean;
  meta: (t: UnifiedTask) => ActionMeta;
  onPlan: (t: UnifiedTask) => Promise<void>;
}) {
  const agent = useContext(AgentPanelContext);
  const materialContext = useContext(AgentTextMaterialContext);
  const [items, setItems] = useState<Claim[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [show, setShow] = useState(false);
  const popoverOpen = show && (items.length > 0 || Boolean(error));

  const planningSnapshot = useMemo<TaskPlanningSnapshot>(() => {
    const openAll = tasks.filter((t) => t.status === "open");
    const plannedCount = openAll.filter((t) => meta(t).day === day).length;
    const blockedCount = openAll.filter((t) => hasBlockingWait(meta(t))).length;
    const candidates = openAll
      .filter((t) => !hasBlockingWait(meta(t)) && meta(t).day !== day)
      .slice(0, 32)
      .map((t) => {
        const m = meta(t);
        return {
          id: identity(t),
          title: t.title,
          collectionName: t.collectionName || undefined,
          dueAt: t.dueAt || undefined,
          priority: t.priority || undefined,
          stepsDone: m.steps.filter((s) => s.done).length,
          stepsTotal: m.steps.length,
          parallelWaits: m.waits.filter((w) => !w.resolved && !w.blocking).map((w) => `${w.who}·${w.what}`),
          plannedToday: m.day === day,
        };
      });
    return {
      day,
      plannedCount,
      planLimit: 5,
      blockedCount,
      candidates,
      onPlanTask: async (taskId: string) => {
        const target = tasks.find((t) => identity(t) === taskId);
        if (target) await onPlan(target);
      },
    };
  }, [tasks, day, meta, onPlan]);

  useEffect(() => {
    publishTaskPlanningContext(planningSnapshot);
  }, [planningSnapshot]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (
        document.querySelector(
          'dialog[open], [aria-modal="true"], .result-context-menu, .agent-panel:not([hidden])',
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setShow(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [popoverOpen]);

  async function suggest() {
    setBusy(true);
    setError("");
    setItems([]);
    try {
      const open = tasks
        .filter((t) => t.status === "open" && !hasBlockingWait(meta(t)) && meta(t).day !== day)
        .slice(0, 32);
      if (!open.length) throw Error("范围内没有可排入今天的非阻塞行动。");
      const sources = open.map((t) => {
        const m = meta(t);
        const parallelWaits = m.waits.filter((w) => !w.resolved && !w.blocking);
        return {
          id: identity(t),
          title: t.title,
          text: [
            t.title,
            t.collectionName && "专题 " + t.collectionName,
            t.dueAt && "截止 " + t.dueAt,
            t.priority && "优先级 " + t.priority,
            m.steps.length && `步骤 ${m.steps.filter((s) => s.done).length}/${m.steps.length}`,
            parallelWaits.length &&
              "并行等待（不阻塞主线）" + parallelWaits.map((w) => `${w.who}·${w.what}`).join("、"),
          ]
            .filter(Boolean)
            .join("\n"),
        };
      });
      setItems((await generate("plan", sources)).slice(0, 5));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  function openInAgentPlanningMode() {
    if (!agent || !materialContext) return false;
    setShow(false);
    requestAgentTaskPlanning(planningSnapshot);
    materialContext.setPending({
      kind: "text",
      title: `今日待办候选（${day} · ${planningSnapshot.candidates.length} 项）`,
      text: buildTaskPlanningMaterialText(planningSnapshot),
      suggestedPrompt: buildTaskPlanningPrompt(planningSnapshot),
    });
    agent(null);
    return true;
  }

  return (
    <div className="aw-today-plan">
      <button
        type="button"
        className="aw-ai"
        disabled={busy || planFull}
        title={planFull ? "今日计划已满" : agent && materialContext ? "在助手「任务规划」模式中带入待办交互排期" : "AI 安排今天"}
        onClick={() => {
          if (openInAgentPlanningMode()) return;
          setShow(true);
          void suggest();
        }}
      >
        <Sparkles size={14} aria-hidden="true" />
        <span>{busy ? "正在安排…" : "AI 安排今天"}</span>
      </button>
      {popoverOpen && (
        <div
          className="aw-suggestions"
          role="dialog"
          aria-label="今日排期建议"
          data-hub-keyboard-scope="action-today-plan"
          data-keyboard-open="true"
        >
          <div className="aw-suggestions-head">
            <strong>今日排期建议 · {day}</strong>
            <button type="button" aria-label="关闭" onClick={() => setShow(false)}>
              <X size={13} aria-hidden="true" /> 关闭
            </button>
          </div>
          <div className="aw-suggestions-body">
            {items.map((item, i) => {
              const t = tasks.find((t) => identity(t) === item.source);
              const planned = t ? meta(t).day === day : false;
              return (
                t &&
                t.status === "open" && (
                  <article className="aw-suggestion-card" key={i}>
                    <strong>{t.title}</strong>
                    <p>{item.text}</p>
                    <div className="aw-suggestion-card-actions">
                      <button
                        type="button"
                        className="aw-suggestion-adopt"
                        disabled={planFull || planned}
                        onClick={() => void onPlan(t).catch((e) => setError(String(e)))}
                      >
                        {planned ? "已排入今天" : "排入今天"}
                      </button>
                    </div>
                  </article>
                )
              );
            })}
            {error && <p role="alert">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export function ActionEodReview({
  tasks,
  day,
  meta,
  onDeferTask,
}: {
  tasks: UnifiedTask[];
  day: string;
  meta: (t: UnifiedTask) => ActionMeta;
  onDeferTask: (t: UnifiedTask, nextDay: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [isError, setIsError] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (
        document.querySelector(
          'dialog[open], [aria-modal="true"], .result-context-menu, .agent-panel:not([hidden])',
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open]);
  const reviewTasks = open ? tasks : [];
  const doneToday = reviewTasks.filter(
    (t) => t.completed && (!t.completedAt || t.completedAt.slice(0, 10) === day),
  );
  const unfinishedPlan = reviewTasks.filter((t) => t.status === "open" && meta(t).day === day);
  const resolvedWaits = reviewTasks.flatMap((t) =>
    meta(t)
      .waits.filter((w) => w.resolved === day)
      .map((w) => ({ taskTitle: t.title, who: w.who, what: w.what })),
  );
  const tomorrow = shiftDay(day, 1);
  async function deferAll() {
    setBusy(true);
    setStatus("");
    setIsError(false);
    try {
      for (const task of unfinishedPlan) {
        await onDeferTask(task, tomorrow);
      }
      setStatus(`已将 ${unfinishedPlan.length} 项未完计划顺延至 ${tomorrow}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
      setIsError(true);
    } finally {
      setBusy(false);
    }
  }
  async function archiveEod() {
    setBusy(true);
    setStatus("");
    setIsError(false);
    try {
      const lines = [
        `今日收工复盘（${day}）`,
        `已闭环（${doneToday.length}）：${doneToday.map((t) => t.title).join("、") || "无"}`,
        `今日新收件（${resolvedWaits.length}）：${resolvedWaits.map((w) => `${w.who}·${w.what}`).join("、") || "无"}`,
        `未完今日计划（${unfinishedPlan.length}）：${unfinishedPlan.map((t) => t.title).join("、") || "无"}`,
      ].join("\n");
      setStatus(await archiveAction("eod." + day, lines, day));
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
      setIsError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="aw-today-plan">
      <button type="button" className="aw-eod-btn" onClick={() => setOpen((v) => !v)}>
        ✦ 日终复盘
      </button>
      {open && (
        <div
          className="aw-suggestions aw-eod-panel"
          role="dialog"
          aria-label="今日收工复盘"
          data-hub-keyboard-scope="action-eod-review"
          data-keyboard-open="true"
        >
          <div className="aw-eod-head">
            <strong>今日收工复盘 · {day}</strong>
            <button type="button" onClick={() => setOpen(false)}>关闭</button>
          </div>
          <p>
            已闭环 {doneToday.length} 项 · 新收件 {resolvedWaits.length} 项 · 未完计划 {unfinishedPlan.length} 项
          </p>
          {unfinishedPlan.length > 0 && (
            <ul>
              {unfinishedPlan.map((t) => (
                <li key={identity(t)}>{t.title}</li>
              ))}
            </ul>
          )}
          <div className="aw-tools">
            {unfinishedPlan.length > 0 && (
              <button type="button" disabled={busy} onClick={() => void deferAll()}>
                一键顺延未完计划至明天
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => void archiveEod()}>
              归档今日小结至日志
            </button>
          </div>
          {status && <p role={isError ? "alert" : "status"}>{status}</p>}
        </div>
      )}
    </div>
  );
}
