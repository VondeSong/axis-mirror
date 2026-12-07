# Craft Search workspace

开发协作入口：[Issues](https://github.com/VondeSong/hub-search/issues) · [开发总看板](https://github.com/users/VondeSong/projects/2/views/1) · [项目协作规则](AGENTS.md)。

助手界面：[Agents UI 与交互主方案](desktop/docs/AGENTS_UI_INTERACTION_PLAN.md)（长期原位维护，任务 [#64](https://github.com/VondeSong/hub-search/issues/64)）；[公开工作过程专题](desktop/docs/AGENTS_PROCESS_VIDEO_REVIEW_20261120.md)保留为该专题的唯一详细方案。

任务完成并通过必要检查后，按项目规则自动创建中文 Git 提交并同步。新功能、重要规划与阶段目标进入开发总看板，普通小 Bug、文案及局部调整留在 Issues。看板按“功能模块父任务 → 具体功能子任务”组织：[模块总览](https://github.com/users/VondeSong/projects/2/views/1)查看模块与子事项进度，[全部任务](https://github.com/users/VondeSong/projects/2/views/8)查看具体功能，[任务看板](https://github.com/users/VondeSong/projects/2/views/15)按状态分列；桌面、跨端等另用平台字段区分。其他聊天新增需求或更新进展时，先核对当前规则与已有事项，自动归入对应模块和具体 Issue，混合主题分别记录。归属、父子层级和关联不表示执行顺序，整理规划不代表开始实现，发布时机由用户决定。

- 桌面应用：[desktop](./desktop)
- Hub 能力定位、Codex 取舍与后续实施：[能力总规划](desktop/docs/HUB_CAPABILITY_PLAN_20261117.md) · [完整化 #58](https://github.com/VondeSong/hub-search/issues/58)（规划已同步，实施待处理）
- 站点原型源码与同步说明：[sites](./sites)（工作台与手机端；供 Codex / Claude Code 接续编辑）
- MCP OAuth 能力探针：[scripts/probe-mcp.mjs](./scripts/probe-mcp.mjs)

实际产品代码位于 `desktop` 目录。
