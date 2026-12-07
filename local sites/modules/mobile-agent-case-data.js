// Recorded public activity from the approved mobile and desktop prototypes.
const mobileAgentCaseData = (() => {
  const DOC_SNAPSHOTS = {
    "doc-1": {
      title: "Hub 混合检索架构 v4",
      meta: "Craft · 8.6 KB",
      body: "手机端通过同步下来的 SQLite FTS5 本地索引，在提问时毫秒级执行 Top-K 召回（上限 32 KB）。仅发送命中的高相关片段给个人 API，绝不上传私有整库，Windows 关机后手机端仍可本机检索，联网后可直连模型问答。"
    },
    "doc-2": {
      title: "个人 API 与云端 Agents 协同规范",
      meta: "Obsidian · 5.6 KB",
      body: "手机端直连个人 API（DeepSeek / OpenAI Responses）后，不再需要租赁 24 小时个人 VPS。历史 VPS/Codex 会话保留只读归档，新会话支持在单流对话中一键沉淀为日志或待办任务。"
    },
    "doc-gua": {
      title: "仪表线束 GUA - 数模原理图待查清单",
      meta: "飞书 / Obsidian · 当前材料",
      body: "包含 10 项数模与原理图接口待查条目：主搭铁点位置核对、CAN 终端电阻阻值确认、仪表电源保险丝容量复查及线束过孔防水胶套型号比对。"
    },
    "rule-os": {
      title: "OS 知识库工作规则 (AGENTS.md · ae2f4fc)",
      meta: "本地规则 · D:\\...\\Obsidian\\OS\\AGENTS.md",
      body: "整理工程资料时，区分方法建议、原始问题与已核对事实；缺少实际操作记录时不声称已完成迁移；引用本地文档须标明原文来源。"
    }
  };

  const WEB_SOURCES = [
    { title: "WCAG 4.1.3 Status Messages", host: "w3.org", badge: "W3C" },
    { title: "WAI-ARIA 1.2 · status & log role", host: "w3.org", badge: "W3C" },
    { title: "MDN · ARIA: log role & live regions", host: "developer.mozilla.org", badge: "MDN" },
    { title: "WHATWG HTML · The details & summary element", host: "html.spec.whatwg.org", badge: "WHATWG" },
    { title: "CSS Scroll Anchoring Module Level 1", host: "drafts.csswg.org", badge: "W3C" },
    { title: "MDN · prefers-reduced-motion media feature", host: "developer.mozilla.org", badge: "MDN" },
    { title: "WAI · Keyboard Focus Management Practices", host: "w3.org/WAI", badge: "WAI" }
  ];

  const CASES = {
    recall: {
      title: "多模态检索架构探讨",
      vendor: "DS",
      modelShort: "V4.1 Flash",
      readOnly: false,
      turns: [
        {
          id: "c-recall",
          userText: "结合我最近在 Craft 里记的混合检索方案和个人 API 规范，总结一下移动端资料库和助手是怎么协同的？",
          duration: "1.8 秒",
          recallHint: "引用 2 篇本机资料",
          sourcesCount: 2,
          sourceKind: "local",
          httpReceipt: "HTTP 200 · 首字 0.7s · 总耗时 1.8s · req_8f21a",
          cotOpenDefault: true,
          timeline: [
            {
              type: "contextPrep",
              id: "r-ctx",
              summary: "已载入上下文 · 2 篇召回 (14.2 KB) · 1 条规则",
              openDefault: true,
              items: [
                { id: "doc-1", kind: "doc", name: "Hub 混合检索架构 v4", meta: "8.6 KB" },
                { id: "doc-2", kind: "doc", name: "个人 API 与云端 Agents 协同规范", meta: "5.6 KB" },
                { id: "rule-os", kind: "rule", name: "OS 知识库工作规则", file: "AGENTS.md", hash: "ae2f4fc" }
              ]
            },
            {
              type: "thought",
              text: "我会对照两份笔记中的 `SQLite FTS5` 本地检索边界与个人 API 直连链路，梳理手机端脱离 VPS 后的协同方式。"
            },
            {
              type: "status",
              text: "Verifying 32 KB snippet budget & offline fallback"
            }
          ],
          answerHtml: `
            <p>手机端通过<strong>「本机 Local RAG 检索 + 个人 API 直连推理」</strong>协同，实现低延迟、不传整库的私人知识问答：</p>
            <ol>
              <li><strong>检索在本机，推理在模型</strong>：提问后手机在本地 <code class="inline-code">SQLite FTS5</code> 索引中 12ms 召回 2 篇最相关片段（共 14.2 KB），仅将命中摘录发往个人 API。</li>
              <li><strong>电脑关机也完全可用</strong>：不再依赖 Windows 常驻或租赁个人 VPS，手机端随时独立检索并直连推理。</li>
              <li><strong>单流对话与一键沉淀</strong>：回答下方直接提供复制、存入笔记与创建任务，过程细节按需展开复核。</li>
            </ol>
          `
        }
      ]
    },

    report: {
      title: "Hub 助手工作过程和展示方案",
      vendor: "OAI",
      modelShort: "6.2 Sol",
      readOnly: false,
      turns: [
        {
          id: "c-report",
          userText: "请为 Hub 桌面助手做一份「流式状态与工作过程证据复核」。查清：一、进展和回执怎么播报；二、展开回执后的滚动锚定与焦点；三、回到最新按钮与减少动态效果偏好。整理成 15 条桌面测试项。",
          duration: "4 分 7 秒",
          recallHint: "14 个网页来源 · 节选 7",
          sourcesCount: 14,
          sourceKind: "web",
          httpReceipt: "HTTP 200 · 3 轮网页检索 · 15 步 · req_w3c91",
          cotOpenDefault: true,
          timeline: [
            {
              type: "contextPrep",
              id: "rep-ctx",
              summary: "已载入上下文 · 1 份材料 · 1 条规则",
              openDefault: false,
              items: [
                { id: "doc-gua", kind: "doc", name: "仪表线束 GUA - 数模原理图待查清单", meta: "飞书 / Obsidian" },
                { id: "rule-os", kind: "rule", name: "OS 知识库工作规则", file: "AGENTS.md", hash: "ae2f4fc" }
              ]
            },
            {
              type: "thought",
              text: "我会分三轮核对公开原文，依次查播报语义、展开回执后的滚动与焦点，以及回到最新与减少动态效果。每轮核对后会简短汇报，再整理成 15 条桌面测试。"
            },
            {
              type: "toolGroup",
              id: "rep-g1",
              icon: "search",
              title: "网页检索 · 5 步",
              badges: ["W3C", "MDN", "WAI"],
              openDefault: true,
              steps: [
                { icon: "search", label: "搜索网页", detail: "site:w3.org WAI ARIA Recommendation log status implicit aria-live polite", extra: "另 2 条查询" },
                { icon: "globe", label: "网页操作", detail: "打开 WAI-ARIA 1.2 Role Definitions" },
                { icon: "fileSearch", label: "在网页内查找", detail: "new information is added in meaningful order" },
                { icon: "globe", label: "网页操作", detail: "对照 MDN ARIA: status role 说明" },
                { type: "status", text: "Preparing atomic reference check" },
                { icon: "fileSearch", label: "在网页内查找", detail: "have an implicit `aria-atomic` value of `false`" }
              ]
            },
            {
              type: "thought",
              text: "第一轮查明了两种角色的默认行为。`log` 适合逐条通知的事件，`status` 适合简短当前状态。Hub 的回执可保留为普通列表，由一处状态区播报关键变化。接下来核对回执展开后的滚动锚定与焦点。"
            },
            {
              type: "toolGroup",
              id: "rep-g2",
              icon: "search",
              title: "网页检索 · 4 步",
              badges: ["WHATWG", "MDN"],
              openDefault: false,
              steps: [
                { icon: "search", label: "搜索网页", detail: "CSS Scroll Anchoring overflow-anchor details summary focus preservation", extra: "另 1 条查询" },
                { icon: "globe", label: "网页操作", detail: "打开 WHATWG HTML The details element" },
                { icon: "fileSearch", label: "在网页内查找", detail: "scroll anchoring adjusts the scroll position" },
                { icon: "globe", label: "网页操作", detail: "核对 MDN Keyboard focus management" }
              ]
            },
            {
              type: "thought",
              text: "第二轮确认了两个边界：原生 `summary` 切换展开状态，新回执或首段答案到达时需保留现有节点与视口焦点。接下来核对「回到最新」与减少动态效果。"
            },
            {
              type: "toolGroup",
              id: "rep-g3",
              icon: "search",
              title: "网页检索 · 6 步（节选 3 步）",
              badges: ["W3C", "MDN"],
              openDefault: false,
              steps: [
                { icon: "search", label: "搜索网页", detail: "prefers-reduced-motion scroll-behavior smooth vs auto accessibility", extra: "另 3 条查询" },
                { icon: "globe", label: "网页操作", detail: "打开 MDN prefers-reduced-motion" },
                { icon: "fileSearch", label: "在网页内查找", detail: "reduced motion should disable smooth scrolling" }
              ]
            },
            {
              type: "thought",
              text: "第三轮核对完毕。减少动态效果偏好指导滚动过渡，是否继续跟随仍由用户操作决定。下面整理正式复核报告与测试清单。"
            },
            { type: "status", text: "Defining start-once test" }
          ],
          report: {
            title: "Hub 桌面助手｜流式状态与工作过程证据复核",
            summary: "建议采用普通回执列表和一处 `status` 状态区。用户展开回执或离开列表末尾后，Hub 继续接收结果并保留阅读位置与焦点；按「回到最新」恢复跟随。减少动态效果偏好仅决定滚动过渡表现。",
            tableRows: [
              { item: "播报语义", decision: "普通回执列表 + 独立 status 区", evidence: "log 适合按序追加事件；用单独的 status 播报关键切换", cite: "WAI-ARIA 1.2" },
              { item: "展开锚定", decision: "保留 DOM 节点 + 锁定阅读位置", evidence: "summary 提供原生展开行为；更新时保留原节点与焦点", cite: "WHATWG" },
              { item: "回底动效", decision: "手动恢复跟随；服从系统偏好", evidence: "reduced-motion 下将 smooth 降级为 instant", cite: "MDN" }
            ],
            bullets: [
              { title:"流式追加不抢占视口", body:"上翻阅读历史回执时暂停跟随，点「回到最新」再恢复。", source:4, cite:"CSS Anchoring" },
              { title:"焦点与展开状态持久化", body:"新步骤或首段答案到达时保留当前回执节点和键盘焦点。", source:6, cite:"WAI Focus" }
            ],
            checklist: [
              { id: 1, title: '首条工具调用到达时，仅 status 区播报一次阶段摘要', env: '读屏器' },
              { id: 2, title: '连续 5 步网页检索过程中，回执列表不触发高频语音打断', env: '读屏器' },
              { id: 3, title: '用户展开任意历史工具组后，新流式文本到达保持展开态', env: '桌面端' },
              { id: 4, title: '键盘 Tab 聚焦在 summary 上时，流式更新不丢失焦点', env: '键盘' },
              { id: 5, title: '向上滚动超过 40px 后，自动跟随立即暂停并显示「回到最新」', env: '桌面端' },
              { id: 6, title: '点击「回到最新」后平滑滚至底部并重新恢复自动吸底', env: '桌面端' },
              { id: 7, title: '系统开启减少动态效果时，滚动切换为无过渡 instant 模式', env: '系统偏好' },
              { id: 8, title: '流式输出完成瞬间，状态栏更新为“已完成”且不强制拉回视口', env: '桌面端' }
            ]
          }
        }
      ]
    },

    interrupted: {
      title: "近期任务排查与安排",
      vendor: "DS",
      modelShort: "V4.1 Flash",
      readOnly: false,
      turns: [
        {
          id: "c-int",
          userText: "找一下我最近的任务，帮我安排一下",
          duration: "38 秒",
          statusBadge: "已暂停",
          httpReceipt: "部分工具参数异常已重试 · 等待用户确认范围",
          cotOpenDefault: true,
          timeline: [
            {
              type: "contextPrep",
              id: "int-ctx",
              summary: "已载入上下文 · 1 份材料 · 1 条规则",
              openDefault: true,
              items: [
                { id: "doc-gua", kind: "doc", name: "仪表线束 GUA - 数模原理图待查清单", meta: "当前材料" },
                { id: "rule-os", kind: "rule", name: "OS 知识库工作规则", file: "AGENTS.md", hash: "ae2f4fc" }
              ]
            },
            {
              type: "thought",
              text: "我先查 Hub 里能看到的任务，再按截止时间和优先级排一份近期计划。"
            },
            {
              type: "toolGroup",
              id: "int-g1",
              icon: "wrench",
              title: "检索 Hub 任务 · 10 次调用",
              badges: ["Hub"],
              warnBadge: "1 项参数异常",
              openDefault: true,
              steps: [
                { icon: "database", label: "列出 Hub 资料库", detail: "hub_list_libraries · 已连接 6 个资料库" },
                {
                  id: "int-err-step",
                  icon: "alertTriangle",
                  label: "搜索相关任务",
                  detail: "首次查询词为空，已自动调整后重试",
                  isWarning: true,
                  countBadge: "× 8 次",
                  techJson: '{\n  "error": "取证查询需要 1-200 个字符",\n  "origin": "host"\n}'
                },
                { type: "status", text: "Checking available sources" },
                { icon: "fileText", label: "读取授权材料列表", detail: "已核对当前对话可访问的任务与收件箱范围" }
              ]
            }
          ],
          interruptedCard: {
            title: "未完成最终核验，已为你保留草稿",
            desc: "部分任务检索未返回完整结果，为避免遗漏已暂停直接输出。你可以核对资料范围后继续，或先查看草稿。",
            draftTitle: "近期任务安排（草稿 · 未核验）",
            draftItems: [
              "【高优】核对仪表线束 GUA 数模原理图待查清单（10 项待查）",
              "【中优】完成 Hub 助手流式状态与工作过程 15 项验证",
              "【待确认】滴答清单 / 收件箱尚有未授权读取的逾期任务"
            ]
          }
        }
      ]
    },

    zero: {
      title: "历史人物调研",
      vendor: "OAI",
      modelShort: "6.2 Sol",
      readOnly: false,
      turns: [
        {
          id: "c-zero",
          userText: "调研一下拿破仑关于命运的态度",
          duration: "45.4 秒",
          recallHint: "未命中本地笔记",
          httpReceipt: "HTTP 200 · 首字 45.4s · 完成 91.4s · resp_09c4e",
          cotOpenDefault: false,
          timeline: [
            {
              type: "contextPrep",
              id: "z-ctx",
              summary: "已载入上下文 · 本机检索 0 篇 (9ms)",
              openDefault: false,
              items: []
            },
            {
              type: "thought",
              text: "本地资料库未命中拿破仑相关笔记，我直接基于公开史料整理他在不同时期的命运观演变。"
            },
            {
              type: "status",
              text: "Structuring early career, imperial era & St. Helena reflections"
            }
          ],
          answerHtml: `
            <p>拿破仑对「命运」的态度并非消极宿命论，而是一种<strong>将个人意志与历史机遇绑定的行动哲学</strong>：</p>
            <ol>
              <li><strong>早期的“星宿”信念</strong>：意大利战役与雾月政变前后，他常以「我的星宿（mon étoile）」强化自身崛起的必然性。</li>
              <li><strong>成熟期的现实主义</strong>：提出「政治就是命运」，将命运视为客观格局与审时度势的产物。</li>
              <li><strong>流放期的自我叙事</strong>：在圣赫勒拿岛回忆录中，把滑铁卢等转折归因于时代潮流与偶然因素的叠加。</li>
            </ol>
          `
        }
      ]
    },

    readonly: {
      title: "多模态检索架构探讨",
      vendor: "DS",
      modelShort: "历史交接",
      readOnly: true,
      turns: [
        {
          id: "c-ro",
          userText: "结合我最近在 Craft 里记的混合检索方案和 VPS 规范，总结一下移动端资料库和云端助手是怎么协同的？",
          duration: "1.8 秒",
          recallHint: "引用 2 篇 · 历史只读",
          sourcesCount: 2,
          sourceKind: "local",
          httpReceipt: "历史归档快照 · 原 VPS / Codex 记录（只读）",
          cotOpenDefault: false,
          timeline: [
            {
              type: "contextPrep",
              id: "ro-ctx",
              summary: "已载入上下文 · 2 篇历史召回快照 (14.2 KB · 12ms)",
              openDefault: false,
              items: [
                { id: "doc-1", kind: "doc", name: "Hub 混合检索架构 v4", meta: "8.6 KB" },
                { id: "doc-2", kind: "doc", name: "个人 API 与云端 Agents 协同规范", meta: "5.6 KB" }
              ]
            },
            {
              type: "thought",
              text: "核对旧版 VPS Codex 与手机本机 FTS5 索引的双轨协同边界。"
            }
          ],
          answerHtml: `
            <p>通过「手机本机检索召回 (Local RAG) + 个人 VPS Codex 云端推理」协同，移动端实现了零繁琐操作的全库问答：</p>
            <ol>
              <li><strong>检索在本机、推理在 VPS</strong>：提问时先在本地 SQLite 索引中毫秒级召回最相关片段（≤32KB），既无需手动翻找，也不必将私人整库存在 VPS 硬盘。</li>
              <li><strong>Windows 关机仍可全库问答</strong>：检索依赖本机索引，推理依赖云端服务，电脑关机完全不阻塞。</li>
              <li><strong>纯粹单流对话与一键沉淀</strong>：这份记录保留当时的 VPS 方案和原文。可在新的个人 API 会话中继续讨论。</li>
            </ol>
          `
        }
      ]
    }
  };

  return { cases: CASES, docs: DOC_SNAPSHOTS, web: WEB_SOURCES };
})();
