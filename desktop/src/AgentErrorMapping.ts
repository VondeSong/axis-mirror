export type MappedRecoveryError = {
  badge: string;
  title: string;
  explanation: string;
  diagnostic: string | null;
};

type RecoveryErrorRule = {
  match: RegExp;
  title: string;
  explanation: string;
};

const recoveryErrorRules: readonly RecoveryErrorRule[] = [
  {
    match: /取证实体预算已用尽/,
    title: "本轮查阅的资料数量已达上限",
    explanation: "查过的资料已保留。点「继续调查」接着查，也可以先缩小资料范围。",
  },
  {
    match: /取证正文预算已用尽|取证正文预算不足|分析原文超过取证正文预算/,
    title: "本轮读取的正文字数已达上限",
    explanation: "本轮读取的原文内容已达到单轮字数上限，因此先停在这里。问题、资料范围与已读进展已保留，建议缩小资料范围或分批提问后再继续；系统不会自动反复重试。",
  },
  {
    match: /取证步骤预算已用尽|工具步骤预算已用尽|外部会话工具步骤预算已用尽/,
    title: "本轮操作步骤已达上限",
    explanation: "助手已完成本轮允许的查找与工具步骤，现有进展已保留。你可以直接继续下一轮，或将问题拆小后继续；系统不会自动反复重试。",
  },
  {
    match: /检索摘要预算已用尽/,
    title: "本轮检索结果已达上限",
    explanation: "本轮搜索命中的候选记录较多，已达到单轮摘要上限。你可以直接继续，或先缩小资料范围、换更具体的关键词后再继续；系统不会自动反复重试。",
  },
  {
    match: /模型调用预算已用尽/,
    title: "本轮分析轮次已达上限",
    explanation: "本轮允许的分析调用次数已用完，当前进展已保留在对话中。你可以直接继续下一轮分析；系统不会自动反复重试。",
  },
  {
    match: /本次调查记录预算已用尽/,
    title: "当前对话记录已达上限",
    explanation: "这条对话保存的运行记录较多，已达到单次调查上限。已有记录会保留，建议新建对话并带上关键结论继续。",
  },
  {
    match: /本轮累计请求材料达到预算限制/,
    title: "本轮累计送入材料已达上限",
    explanation: "本轮累计读取与送入的材料已达到上限，当前进展已保留。请核对资料范围与已有结果后再决定下一步；系统不会自动反复重试。",
  },
  {
    match: /资料库已停用或不可访问|取证来源资格已改变|读取期间来源已变化|业务回执或审核状态已改变/,
    title: "相关资料或授权状态已变化",
    explanation: "本轮依赖的资料范围或来源内容发生了变化，系统已暂停当前轮次。请先核对资料范围，确认后再继续；不会自动反复重试。",
  },
  {
    match: /生成超时|请求超时|连接超时|timeout/i,
    title: "本轮响应超时，已先停在这里",
    explanation: "等待模型返回的时间超过本轮上限，问题、资料选择与已收到的进展均已保留。你可以直接继续，或缩小问题范围后再试；不会自动反复重试。",
  },
  {
    match: /追加要求已保存.*恢复次数已用尽/,
    title: "追加要求已保存，请继续下一轮",
    explanation: "刚才补充的要求已保存，本轮自动衔接次数已达上限。点击继续即可基于已有进展完成回复。",
  },
  {
    match: /原图仅支持\s*Codex\s*原生接入/i,
    title: "包含原图时需使用 Codex 模型",
    explanation: "当前对话包含授权原图，仅支持通过 Codex 原生接入处理。请先切换回 Codex 后再继续同一对话。",
  },
];

function stateBadge(workState?: string, explicitResume?: boolean): string {
  if (workState === "interrupted") return "已中断，可继续";
  if (workState === "failed") return "本轮未完成";
  if (workState === "paused" || explicitResume) return "任务已暂停";
  if (workState === "expired") return "来源待重新核对";
  return "已暂停";
}

export function mapAgentRecoveryError(input: {
  rawError?: string | null;
  workState?: string;
  hasDraft?: boolean;
  explicitResume?: boolean;
}): MappedRecoveryError {
  const raw = input.rawError?.trim() || "";
  const badge = stateBadge(input.workState, input.explicitResume);
  if (raw) {
    for (const rule of recoveryErrorRules) {
      if (rule.match.test(raw)) {
        return {
          badge,
          title: input.hasDraft ? `${rule.title}，已为你保留草稿` : rule.title,
          explanation: rule.explanation,
          diagnostic: raw,
        };
      }
    }
  }
  if (input.hasDraft) {
    return {
      badge,
      title: "未完成最终核验，已为你保留草稿",
      explanation: raw
        ? `${raw}。问题与资料选择保留在本对话中，可核对资料范围后继续，或先查看保留的草稿；不会自动反复重试。`
        : "本轮答复尚未核验。问题与资料选择保留在本对话中，可核对资料范围后继续，或先查看保留的草稿；不会自动反复重试。",
      diagnostic: raw || null,
    };
  }
  const fallbackTitle = input.workState === "interrupted"
    ? "本轮已中断，可继续"
    : input.workState === "failed"
      ? "本轮未能完成"
      : "任务已暂停";
  return {
    badge,
    title: fallbackTitle,
    explanation: raw
      ? `${raw}。问题与资料选择保留在本对话中，可核对资料范围后再继续；不会自动反复重试。`
      : "问题与资料选择保留在本对话中，可核对资料范围后再继续；不会自动反复重试。",
    diagnostic: raw || null,
  };
}
