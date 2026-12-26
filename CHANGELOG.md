# Changelog · 更新记录

## [1.5.1](https://github.com/QiushanHuang/Workweft-Lite/releases/tag/v1.5.1) · 2026-12-26

[Release notes · 更新说明](docs/releases/v1.5.1.md)

- Short tasks put devices below the board. The panel sizes to its contents, including in narrow panes and with larger type. A user can prefer either side, keep the panel below or hide it.
- A single task menu replaces crowded controls. It indicates the current task, supports keyboard navigation and adds search for eight or more tasks.
- Host updates retain keyboard focus across refresh and reordering. New browser checks measure card clipping inside the panel, including after resizing a split.
- 短任务不再挤压设备卡，长矩阵仍可使用侧栏。统一任务切换的字体、间距与交互，刷新和设备排序变化后保留键盘焦点。无需迁移 1.5.0 快照。

## [1.5.0](https://github.com/QiushanHuang/Workweft-Lite/releases/tag/v1.5.0) · 2026-12-26

[Release notes and downloads · 更新说明与下载](docs/releases/v1.5.0.md)

### Projects

- Compare the two synthetic examples side by side, or serve up to 32 distinct v1 snapshots with repeated `--input`. Each tab and pane retains its project ID, including when a native menu command changes the view.
- The project switcher shows the total number of projects, task counts, local plans and archived tasks. Conversation links identify their destination.
- Create a project, add a local plan and record completed units. Concurrent saves check the previous count and revision. Imported progress and timestamps stay intact.
- A stale page cannot save to a different input collection. Projects without a device rail keep task controls accessible on wide displays.

### Devices and AI handoff

- Host cards include storage. Pin a reported volume or return to automatic selection. Unplugged volumes keep their identity. Existing `disk` snapshots still work.
- Copy a project or task summary for review. MCP adds `list_projects`, explicit project scoping, volume readings without mount paths, and `workweft://handoff`. Multi-project clients must pass `project_id` or set `--project` at startup.
- Reorganized both quick starts around one traceable job, with a looping tour, static alternative, updated screenshots and a multi-project example.

### 中文摘要

支持跨项目切换与分屏、新建本地计划、手动填写进度以及按主机固定存储盘。项目入口与项目对话分开。修正无设备项目的按钮遮挡、原生菜单项目丢失及旧页面跨清单误写。只读 MCP 按项目定位，复制交接时附带来源和时间。单项目快照仍可使用。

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
