# Axis 手机复习同步核验

入口为同目录的 [mobile.html](mobile.html)。解压整份目录后双击文件，在底栏进入「复习」。现有浏览器资料按原文件路径读取，新浏览器可通过「备份与恢复」导入。

最初对照仓库工作区 2026-11-30 的 Android 可达代码和相关测试。修改前，目标的手机 HTML 与提交 3a7e883 只有离线 Lucide 路径差异，手机 CSS 一致，因此在已有六项修复上增量同步。

## 功能矩阵

| 内容 | Android 源码与验证依据 | Axis 离线入口与实现 |
| --- | --- | --- |
| 复习入口 | desktop/src/App.tsx、MobileTabBar.tsx、MobileFlashcardHome.tsx；MobileFlashcardHome.test.tsx | 底栏「复习」进入今日计划，提供今日、牌库和数据三页。从今日待确认提示或数据页进入 AI 收件箱。搜索结果打开明确的单张卡详情。原型保留显式「开始复习／继续本轮」的入口。 |
| 今日计划 | FlashcardsWorkspace.tsx 的 Android 今日视图、useFlashcardStudyPlan.ts、MobileFlashcardPreview.tsx；useFlashcardStudyPlan.test.tsx、MobileFlashcardPreview.test.tsx | 显示待学和本轮数量、已评、新卡额度与下一批到期。可按全库、指定牌组或所含子牌组开始。预览逐张翻面、前后切换。到期旧卡优先，随后按额度纳入新卡。 |
| 学习偏好 | FlashcardStudyPlan.ts、FlashcardStudyExperience.ts、flashcard_study_settings.rs；FlashcardsWorkspace.mobile-experience.test.tsx | 「复习偏好」保存本轮 10/20/50/100/全部、每日新卡不限或 5/10/20/50。当前范围存在等候新卡时可增加本机当日临时额度，单次最多 5；新的一天重新计算。有效计时样本达 5 个显示预计用时。 |
| 题型与作答 | FlashcardTypes.ts、FlashcardReview.ts、FlashcardPresentation.ts；FlashcardReview.test.ts、FlashcardEditorValidation.test.ts | 问答翻面、填空隐藏与揭晓、选择即核对、输入答案归一化核对、排序逐项移位、图片遮挡及揭晓。选择、输入和排序给出正确性、建议评分；仍由学习者选择最终评分。 |
| 评分与原轮恢复 | FlashcardReviewSession.ts、FlashcardScheduling.ts、flashcard_scheduler.rs、flashcard_profiles.rs；FlashcardReviewSession.test.ts、FlashcardScheduling.test.ts | 四档评分显示按本卡记忆状态计算的间隔。保存评分、间隔、复习日志与本轮进度。撤销恢复原卡调度和最后一次作答。保留稍后再看、暂停本轮、切页续接、结束本轮、暂停此卡和从牌库恢复。在查看出处后返回同一张已翻面的卡。 |
| 来源、搜索与文档 | App.tsx 的 openDocumentFlashcards、PreviewDerivativesFooter.tsx、FlashcardsWorkspace.tsx 的 openCardSource；FlashcardsWorkspace.quality-navigation.test.tsx | 全局搜索直达卡片详情；卡片和收件箱可查看原型内来源或主动打开来源链接。文档底部的「本文闪卡」按文档 ID 列出卡片，「提炼卡」用本地材料建立候选草稿。 |
| 牌库与层级 | FlashcardDeckTree.tsx、FlashcardDeckHierarchy.ts、FlashcardsWorkspace.tsx 的 deckSidebarContents；FlashcardsWorkspace.subdecks.test.tsx、FlashcardDeckTree.test.tsx | 「牌库」可建、搜、置顶、改名、移动或删除文件夹/牌组，展开任意子层级，限制循环移动，撤销上次移动。可保留是否包含子牌组，应用于卡片列表及本轮计划。删除牌组前明确显示影响范围。 |
| 牌组筛选、视图与批量 | FlashcardDeckViews.ts、FlashcardQueries.ts、useFlashcardBrowser.ts；FlashcardDeckViews.test.ts、FlashcardsWorkspace.scale.test.tsx | 词、题型、状态、标签、来源、升降序；列表、画廊及文件原型中的表格和看板。保存、复制、切换或删除自定义视图，配置属性、密度、条件颜色和画廊展示。可批量移组、补标签/字段、暂停、恢复或删除。 |
| 卡片详情与编辑 | FlashcardsWorkspace.tsx 的 renderCardEditor、FlashcardEditorState.ts、FlashcardAttachment.tsx；FlashcardEditorState.test.ts、FlashcardsWorkspace.drag.test.tsx | 库中打开卡片详情或在复习中编辑。手动新卡可选择牌组直接入库，编辑原卡可更改题型、牌组、题面、答案、解释、来源、标签、字段及附件。支持图片遮挡绘制、草稿找回、复制为新卡、删除和学习状态管理。 |
| AI 收件箱 | FlashcardInbox.tsx、FlashcardGenerationDetails.tsx、FlashcardsWorkspace.tsx 的 resolveDrafts；FlashcardsWorkspace.inbox.test.tsx、FlashcardGenerationDetails.test.tsx | 文档草稿和候选 JSON 汇入。先看问题/答案，可进入详情核对依据、来源、解释、题型和生成记录。在答案区展开收起。单张可按推荐牌组采纳，也可搜索目标层级、仅改预选或确认入库。支持批量采纳与撤销；卡片在入库后已修改时保留修改。支持题型与关键词筛选、筛选外已选提示、编辑、反馈、移除和逐张浏览。 |
| 质量与制卡偏好 | FlashcardQuality.tsx、FlashcardQualityAI.tsx、FlashcardQualityHistory.tsx；FlashcardQuality.test.tsx | 记录反馈或同时暂停/编辑，按状态查询与排除再制卡。编辑和启停规则、查看影响范围。可按牌组生成质量报告，输出质量文档、下载 AI 整理请求、导入建议并对照前后，确认替换内容/保留调度或另存新卡。 |
| 学习统计 | StudyDashboard.tsx、FlashcardTodayProgress.tsx、flashcard_study.rs；FlashcardStudyExperience.test.ts、FlashcardsWorkspace.sync.test.tsx | 数据取自本机卡片和真实评分。支持 7/30/90 天趋势、评分分布、近一年日历与明细、未来七天负荷、记忆曲线、遗忘难点与牌组负荷跳转。新浏览器首次打开包含示例记录。已有记录时，可从数据页打开「查看数据填充示例」，在独立的数据区操作。窄屏日历默认显示近期有记录的周。 |
| 备份恢复 | FlashcardBackup.tsx、flashcard_backup.rs；FlashcardBackup.test.tsx | 「备份与恢复」创建可下载的 Axis JSON、本机备份历史、重新下载与恢复。导入验证结构及文件生成时的 SHA-256，先展示数量与变更，再由用户确认合并。包含媒体、评分、收件箱、设置、质量、编辑草稿与本轮状态。 |
| 同步 | CloudSyncEvents.ts、CloudSyncSettingsSection.tsx、flashcard_cloud_sync.rs；FlashcardsWorkspace.sync.test.tsx、CloudSyncSettingsSection.test.tsx | 「云同步 / 文件交换」可从另一浏览器导出和导入实际闪卡交换文件，显示待导出、最近导出与最近导入。按 ID 与修改时间合并，保留删除标记，本轮及编辑草稿的本机状态优先。重复导入可预览为零变更。 |

## 真实浏览器验收

- 打开旧版备份中的手机页面，验证了基础评分、撤销、来源往返和速记，再用该版实际产生的浏览器状态测试升级。新原型保留旧卡数量、已排定到期时间、已翻开的排序答案及原有收件箱、日志、任务、助手数据。
- Windows Chromium 在断网的 320 × 844、390 × 844 视口直接加载 file://。覆盖六种题型、四档评分可点击、最后一张评分前进/返回后的撤销、暂停/刷新续接、统计、层级移动与撤销、视图和批量编辑、带图片的卡片编辑、收件箱及质量工作流。
- 两个独立浏览器资料区实测备份下载、损坏文件拒绝、确认恢复、附件和评分保留、交换文件重复导入。录音通过 Chromium 虚拟麦克风实测暂停、继续、保存、刷新恢复和回听；搜索、浏览、任务和助手入口继续可打开。
- 详细入口可以在三页交叉核对。今日页进入计划、统计和专注复习；牌库页进入管理、卡片和质量；收件箱页进入候选预览、目标牌组和确认入库。

## 原型与原生服务边界

- 原型在浏览器中使用 Hub 默认 FSRS-6 参数与本轮逻辑。本地交换采用时间戳合并和删除标记。OSS 自动同步、账户设置、原生跨端日志重放与云附件下载属于 Android 服务。Android 的 .hubfc 格式由原生 Hub 恢复。
- 原型中的 AI 请求与建议可通过 JSON 交接。自动模型生成、Hub MCP 提交与原生凭据由现用客户端提供。原型对问答、填空和输入题提供文件导入改写，有结构的其他题型可用本地编辑器修改。浏览器附件单文件上限 2 MB，实际可保存量还取决于存储配额。
- 验收环境为 Windows Chromium。Android 实机、物理麦克风、其他浏览器和上述原生服务有待单独验收。

## 交接文件

- [mobile.html](mobile.html) 保留移动端壳层，接入新的复习模块并连接搜索、文档和路由。
- [review.js](review.js) 实现复习各页面、表单、弹窗和事件。
- [review-store.js](review-store.js) 实现迁移、计划、FSRS 计算、统计、备份校验和文件合并。
- [review.css](review.css) 定义复习页面与弹窗样式。[review-fsrs-license.txt](review-fsrs-license.txt) 保存 FSRS 算法移植的上游许可。


## Astra 复习页复刻交接（2026-12-01）

以同目录 mobile.html 加载的 mobile.css、review.css、review-store.js、review.js 为准。桌面入口是 index.html 的手机链接，手机演示框架顶部可返回 index.html。Android 端对应 FlashcardsWorkspace.tsx、MobileFlashcardHome.tsx、MobileFlashcardPreview.tsx 和 FlashcardReviewSession.ts。

| 复刻项 | 尺寸及操作 |
| --- | --- |
| 顶部 | 工具栏最小高度 48 px，退出和编辑点击区至少 44 × 44 px。牌组名与当前张数居中。2.5 px 进度条按已处理张数更新，翻面不推进。 |
| 题面 | 正文区独立滚动，左右留白 14 px，卡片内边距上下 20、左右 18 px。常规题面字号 18 px。问答、填空和遮挡可点卡翻面，选择、输入、排序通过各自的作答控件揭晓。 |
| 答案与评分 | 全题型可翻回题面。长题揭晓时将视野移至答案开头。底部查看答案按钮高至少 48 px；四项评分等宽，高至少 56 px，常规间距 7 px。390 × 844 下问答评分区从 y=763 至屏底，已包含底部 14 px 留白。 |
| 返回与二级操作 | 退出暂停本轮，继续时保留题卡、答面和进度。顶部编辑，卡下打开来源或展开更多操作，可稍后再看、暂停单卡、反馈、撤销评分。今日页可预览、修改偏好或结束本轮。 |
| 完成 | 最后一张评分后显示本轮已评数、下次到期、返回今日和可用的撤销操作。今日无到期卡时显示空态及牌库入口。 |

Chromium 用原型自带九张待复习卡走完六题型、四档评分，核验了翻回再揭晓、进度推进、暂停后刷新续接、来源返回、编辑长题、预览前后切换、偏好与反馈弹窗、延后和暂停单卡、取消结束本轮、末次评分撤销与今日清空。图片遮挡页的原图加载成功；320 × 844 长题揭晓后正文无横向溢出。以上为本地 HTML 浏览器验证，Android 实机体验另行验收。

390 × 844 同宽截图见 [今日](media/review-handoff/today.png)、[题面](media/review-handoff/question.png)、[揭晓与评分](media/review-handoff/answer.png)、[二级操作](media/review-handoff/more.png)、[暂停](media/review-handoff/paused.png)、[长题揭晓](media/review-handoff/long-answer.png)、[遮挡揭晓](media/review-handoff/image-answer.png)、[完成](media/review-handoff/complete.png)、[今日清空](media/review-handoff/after-round.png)。

## 手机助手交接矩阵（2026-12-01）

**还原入口。** 桌面工作台 [index.html](index.html) 与 [手机原型](mobile.html) 双向相连。在手机底栏选「助手」。交互逻辑位于手机 HTML 内联脚本，样式来自 [mobile.css](mobile.css)。下一阶段按这两个文件及下列状态截图对照。Android 底栏经 [App.tsx](../desktop/src/App.tsx) 的 agents 路由，加载 [MobilePersonalAgents](../desktop/src/MobilePersonalAgents.tsx)，实际渲染 [CloudAgents](../desktop/src/CloudAgents.tsx)。通用交互与验收口径沿用 [Agents UI 主方案](../desktop/docs/AGENTS_UI_INTERACTION_PLAN.md)。

| 状态 | 原型位置和操作 | Android 依据、数据与验收边界 |
| --- | --- | --- |
| 首次打开与已配置空态 | `renderAgentsTab`。首次展示欢迎卡和配置按钮；可以先写草稿。设置保存后显示「从一个问题开始」，草稿留在输入区，由用户发送。 | CloudAgents 分别渲染读取连接、欢迎、设置、列表、聊天。Android 首配前即可选择范围、准备材料及编辑草稿。草稿保存在本机，首配成功后由个人模型接续，点击发送才提交。切换提供商优先恢复该提供商自己的草稿与附件。 |
| 密钥、账号模型与速度 | `openPersonalModelSheet`、`PERSONAL_PROVIDERS`。选提供商、填演示值并验证后才能选择样例模型。切换模型重置速度。标准模式始终可见，支持快速模式时才出现第二项。 | [设置组件](../desktop/src/PersonalModelSettings.tsx) 调用 models；[Rust 目录](../desktop/src-tauri/src/cloud_agents/personal/catalog.rs) 向提供商读取当前密钥可访问的模型，再过滤兼容型号。连接时再次检查模型与速度。[请求实现](../desktop/src-tauri/src/cloud_agents/personal.rs) 对 OpenAI 设置 service_tier，对 DeepSeek 快速模式关闭思考。原型不查询账号、余额或费用；保留的推理深度选项仅作示意。 |
| 已配置会话与旧网关 | `openAgentSessionSheet` 支持按标题、归档状态筛选，切换、新建、归档、恢复。历史旧交接带原始归属，保留报告、引用与另开个人 API 会话入口，禁用历史输入。 | 会话按个人服务绑定。会话弹层可只读查看尚存的旧网关草稿、交接文件选择和[本机历史快照](../desktop/src-tauri/src/cloud_agents/retired.rs)，并从草稿另开个人会话。原生启动继续删除退役凭据。旧版已清除的缓存、未下载且没有本机快照的内容无法从此设备恢复。 |
| 上下文与范围 | `inSearchScope` 同时用于搜索和自动关联。助手可打开范围选择器；本地关键词匹配仅取当前范围内命中的文档，空范围或无命中返回零篇。手动选择与纯直连仍可独立使用。 | 空范围直接提交问题，跳过本机检索。其它自动范围按 selectedLibraryIds 检索，发送片段受 48,000 字节预算限制。原型在样例文档上估算 KB，可演示到文件夹的范围；客户端助手传入的是资料库 ID。 |
| 材料、照片、技能 | `openMaterialPickerSheet` 可预览、勾选资料、选照片、移除附件、添加示例帧与挂载示例技能；照片仅使用名称和大小。附件在草稿、发送轮、撤回和重试之间保留。本轮可只发附件。 | [CloudAgentMedia](../desktop/src/CloudAgentMedia.ts) 和 CloudAgents 处理真实图片、视频帧与总大小。原型没有进行图片压缩、视频解码、真实技能执行或上传；媒体上限为 6 项、合计 12 MiB。 |
| 超时、401、离线与重试 | `setApiSimState` 和 `sendOriginalApiTurn`。在宽屏检查器切换模型故障，发送后查看原请求与材料。超时可重试；401 更换原服务商演示密钥后重试；离线可撤回或恢复后逐条送达。 | CloudAgents 分开处理本机待确认请求与已接受的模型轮次，分别提供原编号重试、重新请求本轮模型。发件箱固定原模型、速度、附件及材料。缺少原配置的旧待确认记录只能核对或由用户取回草稿。原型按请求 ID 生成示例回执，实际服务幂等与故障恢复须单验。 |
| 输入、键盘、返回 | 草稿支持多行、Ctrl/Cmd + Enter 发送、Escape 收起输入焦点。范围、材料、设置和会话弹层沿用浏览器 history；底栏与输入区同时可达。 | 浏览器缩短视口只覆盖布局。Android IME、硬件返回、手势边缘、安全区、长文选区和恢复前台需在开发版实测。 |
| 仍需单独比对 | 已有的引用、过程展开、保存笔记、转任务、复制回答和历史报告入口均保留。 | 客户端的生成中停止、进程中断后的待确认请求、真实照片预览、技能版本绑定和真实材料或成果写入，均需真实运行条件。原型立即生成示例回复，没有复现这些运行阶段。 |

**本地浏览器核验。** 使用同一套操作检查 320 × 844 和 390 × 844，禁止 HTTP(S) 请求。核对欢迎、首配前后、型号支持的速度、草稿保留、范围清空、示例帧添加移除、超时重试、离线撤回、401 换钥重试、会话搜索无结果和历史只读；页面宽度均等于视口宽度。输入区另以 460 px 高度检查焦点退出与草稿保留。此阶段交付的是本地原型，Android 开发版的同宽截图、系统键盘和真实账号模型列表留给后续验收。

| 宽度 | 状态截图 |
| --- | --- |
| 320 px | [欢迎](media/assistant-handoff/welcome-320.png)、[密钥](media/assistant-handoff/key-320.png)、[模型](media/assistant-handoff/model-320.png)、[已配置](media/assistant-handoff/configured-320.png)、[超时](media/assistant-handoff/timeout-320.png)、[会话列表](media/assistant-handoff/sessions-320.png)、[旧交接](media/assistant-handoff/legacy-320.png) |
| 390 px | [欢迎](media/assistant-handoff/welcome-390.png)、[密钥](media/assistant-handoff/key-390.png)、[模型](media/assistant-handoff/model-390.png)、[已配置](media/assistant-handoff/configured-390.png)、[超时](media/assistant-handoff/timeout-390.png)、[会话列表](media/assistant-handoff/sessions-390.png)、[旧交接](media/assistant-handoff/legacy-390.png) |
