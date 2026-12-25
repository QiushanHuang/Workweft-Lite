# Changelog · 更新记录

## [1.4.0](https://github.com/QiushanHuang/Workweft-Lite/releases/tag/v1.4.0) · 2026-12-26

First standalone public release of Workweft Lite. The number follows the Lite client line. [Release notes and installation](docs/releases/v1.4.0.md)

### Project review

- Trace an item from a matrix or list to a job and its device. Inspect scheduling queues separately from host CPU, GPU, memory and I/O.
- Choose a board from visual previews. Arrange up to 18 cards, compare completion and utilization, or read historical observations along a timeline.
- Split the workspace horizontally, vertically or into a mixed layout. Resize, swap, zoom or equalize panes. The macOS client also supports detachable tabs and multiple windows.
- Read the first report immediately. Highlight text, comment, pin memos, and jump back to a passage. Browse imported conversations, copy IDs and revisit starred turns.

### Reliability and privacy

- An unchanged observation can return HTTP 304. Split panes share in-flight reads. Refreshing a queue keeps the selected filter and reading position.
- An invalid update preserves the last valid snapshot with a warning. Invalid counts, duplicate coordinates, unsupported fields and mismatched references fail validation.
- Local layouts and annotations are scoped to a project. Demo state is isolated from file input. A page left open on a previous project cannot write into a new one.
- A synthetic dataset replaces deployment-specific sources. The optional MCP server has four read-only tools. No accounts or compute services are contacted by the dashboard.

### 中文摘要

这是 Lite 独立仓库的首个公开版本，版本号沿用 Lite 客户端。新增通用 JSON 接入、可重建的演示项目和只读 MCP。看板支持模板预览、卡片重排、进度图和混合分屏。矩阵可追到作业与设备，报告支持直接阅读与批注，对话支持搜索、标星和定位。

刷新会保留队列筛选和阅读位置。输入异常时保留上次有效快照。演示数据与文件项目分开保存，旧页面对新项目的写入会被拒绝。[安装与使用说明](docs/releases/v1.4.0.md)
