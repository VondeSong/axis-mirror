export type MemoryScope = 'general' | 'hub' | 't29';
export type MemoryBrowseScope = 'all' | MemoryScope;
export type MemoryUse = 'always' | 'relevant';
export type MemoryPreference = { memoryEnabled: boolean; memoryScope: MemoryScope };
export type MemoryContent = { id: string; title: string; body: string; scope: MemoryScope; use: MemoryUse; source: string };
export type MemoryRevision = { at: number; before: Pick<MemoryContent, 'title' | 'body' | 'use'>; after: Pick<MemoryContent, 'title' | 'body' | 'use'> };
export type MemoryEntry = MemoryContent & { state: 'active' | 'inactive'; history?: MemoryRevision[] };
export type MemoryState = { version: 1; entries: MemoryEntry[]; proposals: MemoryContent[] };
export type ScopedMemoryAudit = {
  scope: MemoryScope;
  scopeLabel: string;
  provided: MemoryEntry[];
  omittedByScope: number;
  omittedByRelevance: number;
  omittedByBudget: number;
};
export type MemoryAction =
  | { type: 'create'; title: string; body: string; scope: MemoryScope; use: MemoryUse; source?: string }
  | { type: 'accept'; id: string; title?: string; body?: string; use?: MemoryUse }
  | { type: 'dismiss'; id: string }
  | { type: 'edit'; id: string; title: string; body: string; use: MemoryUse }
  | { type: 'toggle'; id: string }
  | { type: 'forget'; id: string };

export const memoryStorageKey = 'hub-proto-memory-content-v2';
export const memoryPreferenceKey = 'hub-proto-memory-preference-v1';

const VALID_SCOPES: MemoryScope[] = ['general', 'hub', 't29'];
function isValidScope(value: unknown): value is MemoryScope {
  return typeof value === 'string' && VALID_SCOPES.includes(value as MemoryScope);
}

export function readMemoryPreference(value: unknown): MemoryPreference {
  if (value && typeof value === 'object') {
    const raw = value as Record<string, unknown>;
    if (typeof raw.memoryEnabled === 'boolean' && isValidScope(raw.memoryScope)) {
      return { memoryEnabled: raw.memoryEnabled, memoryScope: raw.memoryScope };
    }
  }
  return { memoryEnabled: false, memoryScope: 'general' };
}

export function loadMemoryPreference(): MemoryPreference {
  try { return readMemoryPreference(JSON.parse(localStorage.getItem(memoryPreferenceKey) || 'null')); }
  catch { return readMemoryPreference(null); }
}

export function rememberMemoryPreference(value: MemoryPreference): boolean {
  try { localStorage.setItem(memoryPreferenceKey, JSON.stringify(readMemoryPreference(value))); return true; }
  catch { return false; }
}

export function memoryScopeLabel(scope: string) {
  if (scope === 'hub') return 'Hub 开发';
  if (scope === 't29') return 'T29 线束';
  return '个人通用';
}
export function memoryUseLabel(enabled: boolean, scope: string) {
  if (!enabled) return '已关闭';
  if (scope === 'hub') return '个人＋Hub 开发';
  if (scope === 't29') return '个人＋T29 线束';
  return '个人通用';
}

export function createMemoryDemoState(): MemoryState {
  return {
    version: 1,
    entries: [
      {
        id: 'sample-response-style',
        title: '回答的表达方式',
        body: '先给结论，再列出依据。',
        scope: 'general',
        use: 'always',
        state: 'active',
        source: '示例：用户明确确认的个人表达偏好。',
      },
      {
        id: 'sample-norm-boundary',
        title: '规范条款与个人行动的边界',
        body: '通用规范与流程要求（如“所有报价单应注明税率”）不作为个人待办；若原文明确写“周五我核对这份报价单的税率”，即使未打复选框也应提取。',
        scope: 'general',
        use: 'always',
        state: 'active',
        source: '示例：行动捕手统一 Skill 判别规则，经用户确认。',
      },
      {
        id: 'sample-mobile-focus',
        title: '移动端近期重点',
        body: '移动端优先完成 Agents 的基础对话能力。',
        scope: 'hub',
        use: 'relevant',
        state: 'active',
        source: '示例：项目规划讨论，经确认保存。',
      },
      {
        id: 'sample-hub-archive-rule',
        title: '助手工作过程方案归档规则',
        body: 'Hub 助手思维链与时间线方案统一原位更新到 desktop/docs/AGENTS_PROCESS_VIDEO_REVIEW_20261120.md，过时状态标为历史。',
        scope: 'hub',
        use: 'always',
        state: 'active',
        source: '示例：Hub 开发项目约定，经确认保存。',
      },
      {
        id: 'sample-t29-huatong',
        title: '华通 = T29 密封件供应商',
        body: '华通负责 T29 尾盖密封件耐温报告与试装配合，常规复核节点为每周五——注意：仅适用于试装阶段，量产冻结后自动失效。',
        scope: 't29',
        use: 'relevant',
        state: 'active',
        source: '示例：飞书《T29 周会》确认的供应商对应关系。',
      },
      {
        id: 'sample-t29-insight-boundary',
        title: '工程资料整理的事实与建议边界',
        body: '整理工程资料时区分方法建议、提示词模板和已执行事实；PARA 的 Archives 与工程交付物的旧版、作废版不是一回事，应按资料用途和版本状态分别判断。',
        scope: 't29',
        use: 'relevant',
        state: 'active',
        source: '示例：由「洞察」沉淀并经用户确认的长期原则。',
      },
      {
        id: 'sample-old-weekly-format',
        title: '旧版周报汇总口径（已停用）',
        body: '早期按自然周日汇总 Craft 周报，现已改为飞书工作知识库倒序周会记录。',
        scope: 'general',
        use: 'relevant',
        state: 'inactive',
        source: '示例：历史规则，已手动停用，不再注入模型。',
      },
    ],
    proposals: [
      {
        id: 'sample-skills-source',
        title: '技能来源',
        body: 'Skills 以本地文件夹＋GitHub 为主要来源。',
        scope: 'hub',
        use: 'relevant',
        source: '示例：来自「技能来源方案」讨论，尚未确认。',
      },
      {
        id: 'sample-feishu-reverse-order',
        title: '飞书《T29 周会》倒序更新习惯',
        body: '《T29 周会》每周倒序插入文档顶部，增量扫描仅针对新增或改动的周会段落提取个人行动与等待进展。',
        scope: 't29',
        use: 'always',
        source: '示例：来自飞书周会工作流整理，待你确认保存。',
      },
    ],
  };
}

function readContent(value: unknown): MemoryContent | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 100 ||
      typeof raw.title !== 'string' || !raw.title.trim() || raw.title.length > 90 ||
      typeof raw.body !== 'string' || !raw.body.trim() || raw.body.length > 1800 ||
      !isValidScope(raw.scope) ||
      (raw.use !== 'always' && raw.use !== 'relevant') || typeof raw.source !== 'string' || raw.source.length > 400) return null;
  return { id: raw.id, title: raw.title, body: raw.body, scope: raw.scope, use: raw.use, source: raw.source };
}

export function readMemoryState(value: unknown): MemoryState | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || !Array.isArray(raw.entries) || !Array.isArray(raw.proposals) || raw.entries.length > 80 || raw.proposals.length > 20) return null;
  const entries: MemoryEntry[] = [], proposals: MemoryContent[] = [];
  for (const candidate of raw.entries) {
    const item = readContent(candidate);
    if (!item || !candidate || (candidate.state !== 'active' && candidate.state !== 'inactive') || entries.some(entry => entry.id === item.id)) return null;
    const history: MemoryRevision[] = [];
    if (candidate.history !== undefined) {
      if (!Array.isArray(candidate.history) || candidate.history.length > 20) return null;
      for (const revision of candidate.history) {
        if (!revision || !Number.isSafeInteger(revision.at) || revision.at < 0 || !revision.before || !revision.after) return null;
        const before = readContent({ ...item, title: revision.before.title, body: revision.before.body, use: revision.before.use }), after = readContent({ ...item, title: revision.after.title, body: revision.after.body, use: revision.after.use });
        if (!before || !after) return null;
        history.push({ at: revision.at, before: { title: before.title, body: before.body, use: before.use }, after: { title: after.title, body: after.body, use: after.use } });
      }
    }
    entries.push({ ...item, state: candidate.state, ...(history.length ? { history } : {}) });
  }
  for (const candidate of raw.proposals) {
    const item = readContent(candidate);
    if (!item || proposals.some(proposal => proposal.id === item.id)) return null;
    proposals.push(item);
  }
  return { version: 1, entries, proposals };
}

export function changeMemoryState(state: MemoryState, action: MemoryAction): MemoryState {
  if (action.type === 'create') {
    if (state.entries.length >= 80) return state;
    const id = 'saved-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    const content = readContent({
      id,
      title: action.title.trim(),
      body: action.body.trim(),
      scope: action.scope,
      use: action.use,
      source: (action.source || '示例：由用户手动确认保存。').slice(0, 400),
    });
    if (!content) return state;
    return { ...state, entries: [{ ...content, state: 'active' }, ...state.entries] };
  }
  if (action.type === 'accept') {
    const proposal = state.proposals.find(item => item.id === action.id);
    if (!proposal) return state;
    const content = readContent({ ...proposal, title: action.title === undefined ? proposal.title : action.title.trim(), body: action.body === undefined ? proposal.body : action.body.trim(), use: action.use || proposal.use });
    if (!content) return state;
    const id = 'saved-' + proposal.id;
    if (id.length > 100 || state.entries.length >= 80 || state.entries.some(item => item.id === id)) return state;
    return { ...state, proposals: state.proposals.filter(item => item.id !== action.id), entries: [...state.entries, { ...content, id, source: proposal.source.replace('尚未确认', '已由你确认').slice(0, 400), state: 'active' }] };
  }
  if (action.type === 'dismiss') return state.proposals.some(item => item.id === action.id) ? { ...state, proposals: state.proposals.filter(item => item.id !== action.id) } : state;
  const entry = state.entries.find(item => item.id === action.id);
  if (!entry) return state;
  if (action.type === 'forget') return { ...state, entries: state.entries.filter(item => item.id !== action.id) };
  if (action.type === 'toggle') return { ...state, entries: state.entries.map(item => item.id === action.id ? { ...item, state: item.state === 'active' ? 'inactive' : 'active' } : item) };
  const content = readContent({ ...entry, title: action.title.trim(), body: action.body.trim(), use: action.use });
  if (!content || (content.title === entry.title && content.body === entry.body && content.use === entry.use)) return state;
  const revision: MemoryRevision = { at: Date.now(), before: { title: entry.title, body: entry.body, use: entry.use }, after: { title: content.title, body: content.body, use: content.use } };
  return { ...state, entries: state.entries.map(item => item.id === action.id ? { ...content, state: item.state, history: [...(item.history || []), revision].slice(-20) } : item) };
}

function extractTerms(text: string): string[] {
  const stop = new Set(['负责', '应该', '可以', '这个', '那个', '已经', '没有', '需要', '进行', '工作', '问题', '情况', '内容', '记录', '资料', '确认', '使用', '方式', '阶段', '项目', '示例']);
  const out = new Set<string>();
  const lower = text.toLowerCase();
  for (const part of lower.split(/[\s，,。；;：:、/()（）【】=＝—-]+/)) {
    if (part.length >= 2 && !stop.has(part)) out.add(part);
    const cjk = part.replace(/[^\u4e00-\u9fff]/g, '');
    for (let i = 0; i + 1 < cjk.length; i += 1) {
      const bi = cjk.slice(i, i + 2);
      if (!stop.has(bi)) out.add(bi);
    }
  }
  return [...out];
}

/**
 * Mirrors desktop harvest selection: isolate by project scope (general + target project),
 * match relevant decisions against material text, and enforce an atomic whole-entry byte budget
 * so an entry's applicability condition is never truncated mid-sentence.
 */
export function selectScopedMemoryForBatch(
  state: MemoryState,
  targetScope: MemoryScope,
  materialText: string,
  maxBytes = 4000,
): ScopedMemoryAudit {
  const haystack = materialText.toLowerCase();
  const scopeLabel = targetScope === 'general' ? '个人通用' : `个人通用 + ${memoryScopeLabel(targetScope)}`;
  let omittedByScope = 0;
  let omittedByRelevance = 0;
  let omittedByBudget = 0;
  const candidates: MemoryEntry[] = [];
  for (const entry of state.entries) {
    if (entry.state !== 'active') continue;
    if (entry.scope !== 'general' && entry.scope !== targetScope) {
      omittedByScope += 1;
      continue;
    }
    if (entry.use === 'always') {
      candidates.push(entry);
      continue;
    }
    const tokens = extractTerms(entry.title + ' ' + entry.body);
    const hit = tokens.some(tok => haystack.includes(tok));
    if (!hit) {
      omittedByRelevance += 1;
      continue;
    }
    candidates.push(entry);
  }
  candidates.sort((a, b) => (a.use === 'always' ? 0 : 1) - (b.use === 'always' ? 0 : 1));
  const provided: MemoryEntry[] = [];
  const encoder = new TextEncoder();
  for (const entry of candidates) {
    const trial = [...provided, entry];
    const bytes = encoder.encode(JSON.stringify(trial.map(item => ({ id: item.id, scope: item.scope, title: item.title, body: item.body })))).length;
    if (bytes > maxBytes) {
      omittedByBudget += 1;
      continue;
    }
    provided.push(entry);
  }
  return { scope: targetScope, scopeLabel, provided, omittedByScope, omittedByRelevance, omittedByBudget };
}
