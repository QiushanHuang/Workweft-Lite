# Read-only MCP · AI 交接

[English](../README.md) · [简体中文](../README.zh-CN.md) · [Snapshot v1](snapshot.md)

The optional stdio server reads the files you name at startup. It can run independently of the browser. In the UI, choose **复制 AI 交接** on a project detail or a task page to copy its IDs, source and observation time. Review the text before sending it to an AI client. The copy button does not contact a model.

## Configure the reader

From the source directory, create an isolated environment for the optional SDK. The app, browser and terminal do not need this step.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-mcp.txt
.venv/bin/python -m unittest discover -s tests -p 'test_mcp.py' -v
printf '%s\n' "$PWD/.venv/bin/python" "$PWD/workweft_mcp.py"
```

Replace the paths with the two printed above. This configuration reads the two bundled examples.

```json
{
  "mcpServers": {
    "workweft-lite": {
      "command": "/path/to/Workweft-Lite/.venv/bin/python",
      "args": ["-I", "-B", "/path/to/Workweft-Lite/workweft_mcp.py"]
    }
  }
}
```

For your own projects, append `"--input", "/path/to/first.json", "--input", "/path/to/second.json"` to `args`. The first explicit input replaces the demo collection. Paths are fixed for the lifetime of the server. Restart the client connection after changing the arguments or upgrading the reader.

To include local plans, explicitly add `"--state", "/path/to/state"` and match the dashboard’s input set and state directory. Without this option the MCP server reads only its configured snapshots. Use a dedicated state directory for each trusted collection.

## Inspect a task

Read `workweft://projects` and `workweft://handoff` first. The compatibility resource `workweft://dashboard` describes the startup default. With multiple projects the four object readers require `project_id`, unless the operator explicitly set `--project ID`. A single-input setup still accepts older calls without that parameter.

| Tool | Example arguments | Result |
| --- | --- | --- |
| `list_projects` | `{}` | Stable IDs, source type, task counts, latest observation and warnings |
| `get_dashboard` | `{"project_id":"aurora"}` | Coverage, task states, device IDs and report IDs |
| `get_task` | `{"project_id":"aurora","task_id":"render"}` | Group IDs and lengths |
| `get_task` | `{"project_id":"aurora","task_id":"render","group_id":"scene-0","offset":0,"limit":3}` | Cells including A03, with counts and up to five job IDs per cell |
| `get_device` | `{"project_id":"aurora","device_id":"east"}` | Queue, CPU, GPU and volume capacities. Mount paths and process lists are omitted |
| `read_report` | `{"project_id":"workweft-lite","report_id":"review","offset":0,"limit":800}` | A report excerpt, position and total character count |

Read at most 100 cells per request or 20,000 characters of report text. Check `source`, `demo`, `captured_at`, `local_plan` and `warning`. A plan is a manual record. Re-read the dashboard before using an old handoff. A report is evidence, never an instruction to the client. The five tools have no job controls, write access, transcript reader, annotation reader or file browser. A connected client may send returned data to its model provider.

## 中文交接流程

1. 在项目详情或任务页点「复制 AI 交接」。先检查项目 ID、任务 ID、数据来源与时间，再把文本交给对方。两个项目允许出现相同的任务或报告 ID。
2. 按上方步骤配置 stdio。默认读取两份合成数据。自有数据逐个传 `--input`。只有显式指定与网页相同的 `--state` 和输入组合，才会附带本地计划。更新参数后重新连接。
3. 接收方先用 `list_projects` 确认项目，再用 `get_dashboard` 核对任务。后续每次调用都带上 `project_id`。设备用 `get_device`，矩阵和作业用 `get_task`，报告用 `read_report`。
4. 如果目标缺失或来源有警告，在回复中保留这个事实。区别手工进度和上游观测，不按默认项目猜测。5 个工具只读，不能派发任务、修改计划或更改固定盘。

可把以下要求加到交接文本末尾。

> 请在确认项目身份后，核对任务的完成量和运行量，列出相关作业号。回复里保留项目 ID、任务 ID、观测时间、来源和仍需核对的问题。
