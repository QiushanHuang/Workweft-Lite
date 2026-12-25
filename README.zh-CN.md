# Workweft Lite · 织程

[English](README.md) · **简体中文** · [下载 v1.4.0](https://github.com/QiushanHuang/Workweft-Lite/releases/tag/v1.4.0) · [更新记录](CHANGELOG.md)

在同一个看板里追踪任务、设备和研究结论。点开矩阵里的一格，就能沿着作业号找到执行设备。需要对照时，把进度、资源曲线和报告放进同一扇窗口。

![左侧查看渲染任务矩阵，右侧查看对应主机的 CPU、GPU 和作业清单](docs/screenshots/split.png)

界面使用简体中文。截图来自随附的虚构短片项目 **Aurora**。演示数据固定，方便你对照下面的步骤试用。

## 启动网页

在 macOS 或 Linux 上使用 Python 3.10 及以上版本。网页和终端只依赖 Python 标准库，首次使用无需账号、API 密钥、Node.js 或前端编译。

```sh
git clone https://github.com/QiushanHuang/Workweft-Lite.git
cd Workweft-Lite
./task-monitor serve --open
```

终端会打印本机地址并尝试打开浏览器。若未自动打开，复制该地址即可。按 Ctrl+C 停止服务。若下载源码 ZIP 后启动器缺少执行权限，可运行 `python3 task_monitor.py serve --open`。

## 用一条作业熟悉看板

1. 在 **项目 → 图表总览** 查看完成率趋势、覆盖分布、任务进度和设备负载。点 **新建看板**，先预览模板，再调整卡片和列宽。
2. 进入 **任务总览 → 镜头渲染 → 晨雾**，点 A 行 03 列。`5/12` 表示 12 帧已完成 5 帧，`R1` 表示还有 1 帧在运行。点设备名可查看主机曲线或调度队列。
3. 用 **分屏** 把任务和设备放在一起。拖动分隔线调整比例，可上下、左右或混合排列，最多四格。按 ⌘K 或 Ctrl+K 可直接查找作业号。
4. 打开 **研究与证据** 即可阅读报告。选中文字添加高亮或批注，在 **笔记** 集中查看摘录、全局备忘和任务便签。
5. 在 **项目对话** 搜索导入的记录，展开某一轮，复制对话 ID 或标星。下次从 **我的标记** 回到原处。

<details>
<summary>展开查看项目看板与图表总览</summary>

![项目覆盖、研究与证据、任务进度和设备](docs/screenshots/board.png)

![历史进度、覆盖占比、任务对比与设备负载](docs/screenshots/charts.png)

</details>

## 接入自己的项目

先用[最小样例](examples/minimal.json)熟悉字段，再按[数据格式](docs/snapshot.md)输出 JSON。完整示例包含[矩阵、作业、报告和对话](examples/demo.json)。建议把真实文件保存在仓库外。

```sh
./task-monitor validate --input examples/minimal.json
./task-monitor serve --input examples/minimal.json --port 48765 --open
```

数据更新时，让上游程序先写临时文件，写完后再原子替换。**刷新** 会重新读取数据。**布局** 中可以输入 `5s`、`10min`、`1h` 或 `0` 关闭自动刷新。读到损坏文件时，页面会提示异常并保留上次有效快照。刷新不会改变来源时间。

## 其他入口

| 入口 | 使用方法 |
| --- | --- |
| **macOS 客户端** | [下载通用版应用](https://github.com/QiushanHuang/Workweft-Lite/releases/tag/v1.4.0)，需要 macOS 14+ 和本机 Python 3.10+。该包采用本地临时签名，未经 Apple 公证。系统若拦截，建议[从源码构建](desktop/README.md)或使用网页。 |
| **终端** | `./task-monitor tui` 进入交互界面，`./task-monitor tui --once --device east` 查看单次读数，`./task-monitor snapshot > progress.md` 导出进度。三条命令都可追加 `--input`。 |
| **MCP** | [接入说明](docs/mcp.md)提供四个只读工具，按需读取项目索引、任务分组、设备读数与报告片段。 |

要让网页和客户端共用同一份快照、看板与笔记，先按上面的命令启动固定端口服务，再用 `--port 48765` 打开应用。[窗口快捷键与服务管理](desktop/README.md)包含完整命令。

## 数据保存在哪里

Lite 只读指定的快照，对话、作业与设备读数均由文件提供。它不会自动扫描账号、探测设备、提交作业或向 Agent 发送消息。看板、布局及阅读笔记默认写进 `~/.local/state/workweft-lite/`，可用 `--state` 更改。对话星标和标注跟随当前浏览器及端口，长期使用建议固定端口。Mac 客户端的网页存储会在退出后清空。

服务仅监听 `127.0.0.1`，同机程序可访问接口。请在可信设备上使用，避免转发端口。把快照提供给 MCP 客户端之前，应先核对可见字段。

[数据格式](docs/snapshot.md) · [测试与构建](docs/development.md) · [本版说明](docs/releases/v1.4.0.md) · [图标来源](THIRD_PARTY_NOTICES.md) · [完整版 Workweft](https://github.com/QiushanHuang/Workweft)
