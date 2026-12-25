# Workweft Lite · 织程

**English** · [简体中文](README.zh-CN.md) · [Download v1.4.0](https://github.com/QiushanHuang/Workweft-Lite/releases/tag/v1.4.0) · [What changed](CHANGELOG.md)

Follow a project from the first running job to the report that explains the result. Workweft Lite puts task matrices, device queues, reports and agent conversations on one local dashboard. Open a cell to trace its jobs, or keep the matrix and a device side by side.

![A render matrix and a worker's CPU, GPU and jobs side by side in Workweft Lite](docs/screenshots/split.png)

The interface is in Simplified Chinese. The screenshots use **Aurora**, a fictional render project included with the app. The demo stays fixed. Use **分屏** to recreate the view above.

## Try it locally

Use Python 3.10+ on macOS or Linux. The web server and terminal use the standard library. No account, API key, Node.js or frontend build is needed to try the dashboard.

```sh
git clone https://github.com/QiushanHuang/Workweft-Lite.git
cd Workweft-Lite
./task-monitor serve --open
```

The terminal prints a local URL and opens it in your browser. If a browser does not open, copy that URL. Press Ctrl+C in the terminal to stop the server. Run `python3 task_monitor.py serve --open` if you downloaded the source ZIP and the launcher lost its executable bit.

| Start here | What to try |
| --- | --- |
| **项目** · Project | Choose **图表总览** to compare progress and load. Use **新建看板** to preview a template, move cards and save your layout. |
| **任务总览** · Tasks | Open **镜头渲染 → 晨雾 → A03**. This cell has 5 of 12 frames complete and one running. Follow the job to its device. |
| **研究与证据** · Research | The report opens immediately. Select a passage to highlight it or add a comment. Find saved excerpts under **笔记**. |
| **项目对话** · Conversations | Search the imported threads, expand a turn, copy its ID or star a reply. **我的标记** takes you back to it. |
| **分屏** · Split view | Drag a divider, rotate a pair, or zoom one of up to four panes. Use **⌘K** or **Ctrl+K** to jump to a job by ID. |

<details>
<summary>See the default project board and the four chart views</summary>

![Project coverage, evidence, tasks and devices](docs/screenshots/board.png)

![Progress over time, project coverage, task comparison and device load](docs/screenshots/charts.png)

</details>

## Bring your own data

Point the reader at a single [v1 JSON snapshot](docs/snapshot.md). Start with [the five-unit example](examples/minimal.json) or inspect the [complete demo](examples/demo.json). Keep project files outside the checkout.

```sh
./task-monitor validate --input examples/minimal.json
./task-monitor serve --input examples/minimal.json --port 48765 --open
```

Replace the input file atomically when your producer has a new observation. **刷新** checks for changes. The automatic interval under **布局** accepts `5s`, `10min`, `1h` or `0` to turn it off. A failed read keeps the last valid snapshot visible with a warning. Refreshing never changes the source timestamp.

## Other ways to use Lite

| Client | Entry point |
| --- | --- |
| **macOS** | [Download the universal app](https://github.com/QiushanHuang/Workweft-Lite/releases/tag/v1.4.0). Requires macOS 14+ and a local Python 3.10+ installation. The binary is ad-hoc signed and has no Apple notarization. If macOS blocks it, [build locally](desktop/README.md) or use the web client. |
| **Terminal** | Run `./task-monitor tui` for the keyboard view, `./task-monitor tui --once --device east` for a single reading, or `./task-monitor snapshot > progress.md` for Markdown. Each command accepts `--input`. |
| **MCP** | [Connect a local client](docs/mcp.md) to the optional read-only stdio server. Four tools expose the project index, task groups, device readings and report excerpts. |

To share the same service between the app and browser, start the server on the fixed port above and launch the app with `--port 48765`. [Window shortcuts and service ownership](desktop/README.md) are documented separately.

## Data boundaries

Lite reads only the selected snapshot. It has no automatic account discovery, machine probes or job controls. Conversations are records supplied in the file. The dashboard never sends messages to an agent. Saved boards, view settings and annotations live under `~/.local/state/workweft-lite/` unless you specify `--state`. Conversation stars and labels are tied to the browser profile and port. Reuse a fixed port to find them again. The Mac app uses temporary web storage.

The server listens on `127.0.0.1` and assumes a trusted local machine. Local programs can read its API. Keep private files out of Git, avoid forwarding the port, and review any snapshot before sharing it with an MCP client.

[Snapshot format](docs/snapshot.md) · [Testing and builds](docs/development.md) · [Release notes](docs/releases/v1.4.0.md) · [Asset attribution](THIRD_PARTY_NOTICES.md) · [Workweft](https://github.com/QiushanHuang/Workweft)
