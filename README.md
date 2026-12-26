# Workweft Lite · 织程

**English** · [简体中文](README.zh-CN.md) · [Download for macOS](https://github.com/QiushanHuang/Workweft-Lite/releases/download/v1.5.1/Workweft-Lite-1.5.1-macOS-universal.zip) · [What’s new in 1.5.1](docs/releases/v1.5.1.md)

Follow several projects on one local dashboard. Pick a task, trace a running job to its machine, and keep the report beside the numbers. Use the same project snapshots in a browser, the macOS app or a terminal.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/workweft-tour.png">
  <img src="docs/images/workweft-tour.gif" width="100%" alt="Switch between two projects, inspect a task matrix, select a storage volume and compare a report with a progress chart.">
</picture>

The interface is in Simplified Chinese. The animation uses the bundled examples. [Open the still image](docs/images/workweft-tour.png) or [see the full dashboard](docs/screenshots/board.png).

## Open the demo

**Mac app** · Download the [universal ZIP](https://github.com/QiushanHuang/Workweft-Lite/releases/download/v1.5.1/Workweft-Lite-1.5.1-macOS-universal.zip), extract it and open **Workweft 织程 Lite**. Requires macOS 14+ and Python 3.10+. The app is ad-hoc signed and has no Apple notarization. If macOS blocks it, [build from source](desktop/README.md) or use the browser. [Checksums](https://github.com/QiushanHuang/Workweft-Lite/releases/download/v1.5.1/SHA256SUMS)

**Browser** · On macOS or Linux with Python 3.10+, run these commands. The server uses the standard library and prints a local address. Stop it with Ctrl+C.

```sh
git clone https://github.com/QiushanHuang/Workweft-Lite.git
cd Workweft-Lite
./task-monitor serve --open
```

If you extracted the [source ZIP](https://github.com/QiushanHuang/Workweft-Lite/releases/download/v1.5.1/Workweft-Lite-1.5.1-source.zip), run `python3 task_monitor.py serve --open` from the extracted directory.

## Try one workflow

1. Open **项目 → 全部项目**. The two sample projects are a short film and a software release. Choose **分屏** to compare them. Each pane keeps its own project.
2. In **Aurora · 极光短片**, open **任务总览 → 镜头渲染 → 晨雾 → A03**. Five of twelve frames are complete. In the `job-001` row, choose **Studio · West** to see where the running frame is being rendered.
3. Open **设备与连接 → Studio · East → 存储**. Switch from the system drive to **影像资料盘**. A pinned volume that disappears stays marked unavailable until it returns or you change the selection.
4. Choose **Workweft Lite 开发**. **UI 优化** and **功能迁移** are tasks within this project. **新建项目** starts an empty local project. **添加任务** records a goal, and **更新进度** changes its completed count.

<details>
<summary>Compare project boards, device readings and reports</summary>

**Projects** · Preview a board before choosing it. Reorder and resize its cards, or open the [four chart views](docs/screenshots/charts.png).

![Project selector with two projects above a board of tasks, sources and devices](docs/screenshots/board.png)

**Short tasks** · A [four-item checklist](docs/screenshots/short-task.png) places the device cards below the task. Long boards can keep them on either side. Choose **布局 → 本页 → 设备栏 → 下方** to keep the panel below. With eight or more tasks, the switcher includes search.

**Monitoring** · Follow a job from the [matrix](docs/screenshots/matrix.png) to its queue or inspect [storage and hardware](docs/screenshots/host.png). Drag the divider to give either pane more room.

![A task matrix and device readings in two adjustable panes](docs/screenshots/split.png)

**Reading** · Open [the report](docs/screenshots/report.png) directly, select a passage, and revisit highlights under **笔记**. **项目对话** opens imported conversations for the current project. Use **⌘K** or **Ctrl+K** to find a job or report.

</details>

## Connect your projects

Use one [v1 JSON file](docs/snapshot.md) per project. A file can contain many tasks, devices, reports and conversations. Give every project a distinct, stable `project.id`. Repeat `--input` for up to 32 files. A single input still works.

```sh
./task-monitor validate --input examples/minimal.json --input examples/development.json
./task-monitor serve --input examples/minimal.json --input examples/development.json --port 48765 --open
```

Try replacing [the small sample](examples/minimal.json) with your own export. Publish changes by atomically replacing the file. An invalid update keeps the last valid reading visible with a warning for that project. Set automatic refresh under **布局** to `5s`, `10min` or `0` for manual checks. The bundled examples are fixed observations.

| Use another client | How |
| --- | --- |
| Share the browser’s service on a Mac | With that server running, use [the app’s `--port 48765` launch option](desktop/README.md). |
| Print a report or check a device | Run `./task-monitor snapshot --project workweft-lite` or `./task-monitor tui --project aurora --once --device east` for the built-in examples. |
| Hand off a task to an AI client | **复制 AI 交接** copies the selected scope. The optional [read-only MCP server](docs/mcp.md) exposes five tools. Start with `list_projects` and pass `project_id` to subsequent reads. |

## What stays local

Lite binds to `127.0.0.1`. Use it on a trusted machine and keep the port private. It displays observations supplied by your exporter. It does not discover accounts, probe devices, submit jobs or send messages to agents.

- Plans, layouts, boards and annotations live under `~/.local/state/workweft-lite/` unless you set `--state`. Local progress never changes an imported file or its coverage.
- Plans follow the **set of input project IDs and source modes**. Restore the same set and state directory to reopen them. CLI and MCP readers load plans only when given `--state`.
- Conversation stars and labels are specific to the browser profile and port. The Mac app uses temporary web storage. Review exported data before sharing it with a model provider.

[Input reference](docs/snapshot.md) · [Build and test](docs/development.md) · [Changelog](CHANGELOG.md) · [Asset credits](THIRD_PARTY_NOTICES.md) · [Workweft](https://github.com/QiushanHuang/Workweft)
