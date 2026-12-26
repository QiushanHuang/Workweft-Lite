# Workweft 织程 Lite

[English](README.md) · **简体中文** · [下载 macOS 版](https://github.com/QiushanHuang/Workweft-Lite/releases/download/v1.5.1/Workweft-Lite-1.5.1-macOS-universal.zip) · [1.5.1 更新说明](docs/releases/v1.5.1.md)

在本机看清几个项目各自进行到了哪一步。点击任务格子，找到正在运行的作业和设备，再把报告放到旁边对照。网页、macOS 客户端和终端都能读取同一组项目数据。

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/workweft-tour.png">
  <img src="docs/images/workweft-tour.gif" width="100%" alt="从切换项目到查看任务矩阵、选择存储盘和分屏阅读报告">
</picture>

横幅使用内置合成示例演示操作流程。[查看静态封面](docs/images/workweft-tour.png) · [查看完整界面](docs/screenshots/board.png)

## 先打开示例

**Mac 用户**可以下载 [Apple Silicon 与 Intel 通用包](https://github.com/QiushanHuang/Workweft-Lite/releases/download/v1.5.1/Workweft-Lite-1.5.1-macOS-universal.zip)，解压后打开「Workweft 织程 Lite」。需要 macOS 14 或更高版本和 Python 3.10+。应用使用本地临时签名，未经 Apple 公证。若系统拦截，可[从源码构建](desktop/README.md)或打开网页版。[下载校验文件](https://github.com/QiushanHuang/Workweft-Lite/releases/download/v1.5.1/SHA256SUMS)

**网页版**在装有 Python 3.10+ 的 macOS 或 Linux 上即可使用。运行以下命令会打开浏览器，并在终端打印本机地址。按 Ctrl+C 停止服务。

```sh
git clone https://github.com/QiushanHuang/Workweft-Lite.git
cd Workweft-Lite
./task-monitor serve --open
```

也可以直接解压[源码包](https://github.com/QiushanHuang/Workweft-Lite/releases/download/v1.5.1/Workweft-Lite-1.5.1-source.zip)，进入解压目录运行 `python3 task_monitor.py serve --open`。看板只依赖 Python 标准库。

## 用一个镜头熟悉看板

1. 打开**项目 → 全部项目**。这里有「Aurora · 极光短片」和「Workweft Lite 开发」两个合成示例。选择另一个项目旁的「分屏」，两边可以独立切换。
2. 在 Aurora 中打开**任务总览 → 镜头渲染 → 晨雾 → A03**。这个格子共 12 帧，已完成 5 帧。在 `job-001` 这一行点击 **Studio · West**，查看正在渲染的设备。
3. 打开**设备与连接 → Studio · East → 存储**，从系统盘切换到「影像资料盘」。如果后续快照中缺少固定盘，界面会保留选择并提示不可用。
4. 切到 **Workweft Lite 开发**。「UI 优化」和「功能迁移」属于同一个项目。试试「新建项目」，再用「添加任务」记录目标。在计划详情里用「更新进度」填写完成量。

<details>
<summary>展开查看项目、设备与报告实图</summary>

**项目看板**可以先预览模板，再选择卡片、调整顺序和宽度。也可以直接打开[图表总览](docs/screenshots/charts.png)。

![项目下拉框、项目总数、监控任务和报告入口](docs/screenshots/board.png)

**短任务**会把设备卡放在任务下方，长矩阵仍可使用左右栏。[查看四项清单示例](docs/screenshots/short-task.png)。如需固定在下方，打开「布局 → 本页 → 设备栏 → 下方」。任务达到 8 项时，切换菜单内可以搜索。

**任务与设备**可以并排查看，拖动分隔线调整宽度。点击放大[任务矩阵](docs/screenshots/matrix.png)或[设备与存储](docs/screenshots/host.png)。

![分屏核对任务矩阵与设备读数](docs/screenshots/split.png)

**研究与证据**直接打开[报告](docs/screenshots/report.png)。选中文字高亮或批注，在「笔记」集中查看。「项目对话」只打开当前项目导入的记录。按 ⌘K 或 Ctrl+K 可快速查找作业、报告等内容。

</details>

## 接入你的项目

每个项目使用一份 [v1 JSON 快照](docs/snapshot.md)，一份快照可以包含多个任务、设备、报告和对话。给每个项目分配独立、稳定的 `project.id`。每多一份文件加一个 `--input`，最多 32 份。只读一个文件时沿用原命令。

```sh
./task-monitor validate --input examples/minimal.json --input examples/development.json
./task-monitor serve --input examples/minimal.json --input examples/development.json --port 48765 --open
```

可以从[最小样例](examples/minimal.json)开始，在仓库外准备自己的导出文件。每次写完新文件后再原子替换旧文件。某个项目读入失败时，它会保留最近一次有效观测并显示提醒。其他项目仍可使用。「布局」里的自动刷新支持 `5s`、`10min` 等间隔，填 `0` 切到手动模式。内置演示数据本身不会随时间推进。

| 用途 | 操作 |
| --- | --- |
| 网页与 Mac 共用同一服务 | 保持上方服务运行，按[桌面说明](desktop/README.md)传入 `--port 48765` 打开应用。 |
| 在终端查看或导出 | 用 `./task-monitor snapshot --project workweft-lite` 导出演示项目，用 `./task-monitor tui --project aurora --once --device east` 查看设备。 |
| 交给 AI 核对 | 在项目详情或任务页点「复制 AI 交接」。可选的[只读 MCP](docs/mcp.md)提供 5 个工具，先用 `list_projects` 确认项目，再带 `project_id` 读取。 |

## 数据放在哪里

服务只监听 `127.0.0.1`，请在可信主机上使用并保持端口私有。公开版读取你指定的快照，不扫描账号或设备，不提交作业，也不会自动把交接发给其他 Agent。

- 默认状态目录为 `~/.local/state/workweft-lite/`，可用 `--state` 更改。看板、布局、批注和计划保存在本机。手动进度不改源文件或上游覆盖率。
- 本地计划按**整组项目 ID 与来源类型**隔离。换一组输入会显示另一份计划，恢复原输入组合和状态目录即可找回。命令行读操作和 MCP 需显式传入 `--state` 才会读计划。
- 对话星标和标签保存在当前浏览器配置及端口下，Mac 客户端的网页存储是临时的。将数据交给模型前，请先核对分享范围。

[数据格式](docs/snapshot.md) · [测试和构建](docs/development.md) · [更新记录](CHANGELOG.md) · [素材署名](THIRD_PARTY_NOTICES.md) · [完整版 Workweft](https://github.com/QiushanHuang/Workweft)
