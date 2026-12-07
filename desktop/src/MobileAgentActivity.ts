import type { ActivityEvent, ActivityRun } from "./AgentActivity";
import { formatMaterialKb, parseMaterialBundle, type DraftTurn, type MaterialSnapshot, type ParsedMaterialBundle } from "./CloudAgentMedia";

export type MobileModelStep = { kind: "update" | "summary" | "thinking"; text: string };
export type MobileAgentProgress = {
  startedAt?: number;
  answerStartedAt?: number;
  finishedAt?: number;
  recall?: DraftTurn["recall"];
  sourceRecallCount?: number;
  requests?: Array<{ elapsedMs: number } & ({ status: number; error?: string; requestId?: string } | { failure: "timeout" | "connection" })>;
  entries?: MobileModelStep[];
  summary?: string[];
  updates?: string[];
};

type MobileTurn = {
  id: string;
  seq: number;
  attempt?: string;
  created?: number;
  answer: string;
  status: "queued" | "running" | "stopping" | "completed" | "failed" | "stopped";
  material?: MaterialSnapshot;
  progress?: MobileAgentProgress;
};

export function mobileModelSteps(progress?: MobileAgentProgress): MobileModelStep[] {
  const entries = progress?.entries ?? [
    ...(progress?.updates ?? []).map(text => ({ kind: "update" as const, text })),
    ...(progress?.summary ?? []).map(text => ({ kind: "summary" as const, text })),
  ];
  return entries.filter(entry => entry.text.trim());
}

export function mobileContextReceipt(material?: MaterialSnapshot, progress?: MobileAgentProgress, legacyNoMaterial = false) {
  const bundle = parseMaterialBundle(material);
  const recall = progress?.recall;
  const originalCount = progress?.sourceRecallCount;
  if (!bundle && !recall && originalCount == null && !legacyNoMaterial) return undefined;
  const items: ParsedMaterialBundle["items"] = bundle?.items ?? [];
  const hint = items.length ? `引用 ${items.length} 篇` :
    recall ? `本机检索 ${recall.count} 篇` : originalCount != null ? `原轮召回 ${originalCount} 篇` : "未附本机资料";
  const summary = bundle
    ? `${bundle.mode === "auto-rag" ? "本机自动召回" : "手动指定"} ${items.length} 篇（${formatMaterialKb(bundle.totalBytes)} KB）`
    : hint;
  const detail = recall
    ? `${recall.count === 0 ? "已检索当前范围，未找到相关资料。" : `本机检索命中 ${recall.count} 篇。`}检索耗时 ${recall.elapsedMs} 毫秒。`
    : originalCount != null ? `重试沿用原轮的检索结果（${originalCount} 篇）。`
    : items.length ? "本轮请求附带的资料快照" : "本机记录显示该请求没有附带资料。";
  return { label: `已载入上下文 · ${summary}`, hint, detail, items };
}

export function mobileAgentActivity(
  turn: MobileTurn, provider?: "openai" | "deepseek", legacyNoMaterial = false,
): ActivityRun & { materialContext?: ReturnType<typeof mobileContextReceipt> } {
  const { progress } = turn;
  const running = turn.status === "queued" || turn.status === "running" || turn.status === "stopping";
  const state = turn.status === "stopped" ? "interrupted" : turn.status;
  // Older records have ordered entries but no per-entry clocks. Sequence orders them;
  // the run start is only an anchor and is never presented as an individual duration.
  const startedAt = progress?.startedAt ?? turn.created ?? 0;
  const events: ActivityEvent[] = [];
  const materialContext = mobileContextReceipt(turn.material, progress, legacyNoMaterial);
  if (materialContext) {
    events.push({
      id: "material", sequence: events.length, kind: "context", origin: "hub-context", state: "completed",
      label: materialContext.label, detail: materialContext.detail,
      createdAt: startedAt,
    });
  }

  const origin = progress?.entries && (provider === "openai" ? "openai-responses" : provider);
  for (const [index, step] of mobileModelSteps(progress).entries()) {
    events.push({
      id: `model-${index}-${step.kind}`, sequence: events.length, kind: step.kind === "update" ? "message" : "reasoning",
      reasoningField: step.kind === "thinking" && provider === "deepseek" ? "reasoning_content" : undefined,
      origin, state: "completed", label: step.text, createdAt: startedAt,
    });
  }
  if (turn.answer.trim()) {
    events.push({
      id: "answer", sequence: events.length, kind: "answer", state, label: turn.answer,
      createdAt: progress?.answerStartedAt ?? progress?.finishedAt ?? startedAt,
    });
  }
  const hasEnd = running ? !turn.answer.trim() || progress?.answerStartedAt != null : progress?.finishedAt != null;
  return {
    runId: `${turn.id}/${turn.attempt ?? ""}`, revision: turn.seq, state, running, native: true, events,
    startedAt, finishedAt: progress?.finishedAt, steps: materialContext ? 1 : 0, materialContext,
    timingUnavailable: progress?.startedAt == null || !hasEnd,
  };
}
