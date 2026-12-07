# Axis Mirror ($BranchName 分支)

本仓库是 VondeSong/hub-search 的只读精简镜像，专用于满足 Gemini GitHub 导入 < 20 MB 的限制。请勿直接向本仓库提 PR 或反向覆盖主仓库。

- **来源分支 / 提交**：`main` @ `f63c923`（含当前工作区最新未提交源码）
- **同步时间**：2026-12-07 18:07:49 +08:00
- **当前分支视角**：`main`（1130 个文件，约 17.09 MB）
- **视角说明**：桌面端完整前后端生产逻辑（desktop/src-tauri/src Rust + desktop/src TS/TSX）与核心配置；已省略单元测试、CSS 样式、二进制/图片素材、历史文档和独立站点，以保持在 Gemini 20 MB 导入上限内。

## 可用分支一览

- `main`：桌面端完整前后端生产逻辑（Rust + TS/TSX）+ 核心配置（推荐默认导入，看全局与前后端联动）
- `frontend`：桌面端完整前端（含全部 CSS 与前端测试）
- `sites`：网页与手机端原型站点（sites/ + local sites/）

## 主仓库完整目录概览（Top 20，供全局参考）

- `desktop/src` (1060 files)
- `desktop/src-tauri` (874 files)
- `desktop/qa` (324 files)
- `sites/hub-workspace` (312 files)
- `desktop/docs` (271 files)
- `icon/图标分类` (239 files)
- `desktop/assets` (177 files)
- `sites/hub-mobile-lab` (66 files)
- `local sites/media` (35 files)
- `desktop/public` (30 files)
- `desktop/axis-editor-native` (29 files)
- `sites/hub-task-flow-lab` (23 files)
- `desktop/scripts` (16 files)
- `local sites - 复制 (2)/icons` (14 files)
- `local sites - 复制/icons` (14 files)
- `local sites/icons` (14 files)
- `local sites/modules` (13 files)
- `local sites - 复制 (2)/media` (12 files)
- `local sites - 复制/media` (12 files)
- `local sites/vendor` (6 files)