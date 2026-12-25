# Snapshot v1 · 项目快照

[English README](../README.md) · [中文首页](../README.zh-CN.md) · [Minimal file](../examples/minimal.json) · [Complete example](../examples/demo.json)

The file is a point-in-time description of one project. A producer writes it, and Lite reads it. The reader does not start workers or query machines. A producer can be as simple as an export script for a build queue.

一个文件对应一个项目。让现有的任务系统按下列约定导出 JSON。应用根据文件里的时间和作业记录展示状态，不主动访问设备。请把真实文件保存在仓库外。

## A first project

```json
{
  "schema_version": 1,
  "captured_at": "2026-06-14T08:30:00Z",
  "project": {"id": "example", "title": "My first board"},
  "tasks": [{
    "id": "build", "title": "Build",
    "groups": [{
      "id": "checks", "title": "Checks",
      "items": [{"id": "tests", "title": "Tests", "done": 3, "running": 1, "target": 5}]
    }]
  }]
}
```

```sh
./task-monitor validate --input examples/minimal.json
./task-monitor serve --input examples/minimal.json --port 48765 --open
```

This displays three completed units, one in progress and one unstarted. Every item has a target. Totals are sums of items, including archived tasks in the project coverage card. The current-task card excludes archived tasks.

## Replace a snapshot safely

Give each project a stable, distinct `project.id`. From the checkout, the following optional exercise creates and updates a file in a fresh temporary directory. The source examples stay unchanged.

```sh
demo_dir="$(mktemp -d)"
cp examples/minimal.json "$demo_dir/current.json"
./task-monitor serve --input "$demo_dir/current.json" --open &
reader_pid=$!
```

Once the browser shows 3/5, return to the same terminal and run the update.

```sh
python3 - "$demo_dir/current.json" <<'PY'
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

path = Path(sys.argv[1])
snapshot = json.loads(path.read_text(encoding="utf-8"))
task = snapshot["tasks"][0]
row = task["groups"][0]["items"][0]
task["history"] = [{"at": snapshot["captured_at"], "done": row["done"]}]
row.update(done=4, running=0)
snapshot["captured_at"] = datetime.now(timezone.utc).isoformat()
temporary = path.with_suffix(".tmp")
temporary.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
temporary.replace(path)
PY
```

Click **刷新**. The task should show 4/5. Run `kill "$reader_pid"` in that shell when finished. For a production exporter, validate the temporary file before replacing the destination and use a single writer.

If the first input is invalid, the service exits with an error. If a later update is invalid or the file disappears, the running reader retains the previous valid snapshot in memory and exposes `collection_error`. A valid replacement clears the warning. Restart the reader to switch project IDs. Set `quality` explicitly when upstream telemetry is stale. Quality is reported at capture time and does not advance automatically.

## Field reference

Use UTF-8 JSON up to 8 MiB. Unknown fields and duplicate keys are rejected. IDs use 1–96 ASCII letters, digits, periods, underscores or hyphens, beginning with a letter or digit. IDs must be unique in their collection. Use timestamps with a time and offset, for example `2026-06-14T08:30:00Z`. The web UI displays UTC+8. The terminal uses the system time zone.

| Object | Required | Optional |
| --- | --- | --- |
| Root | `schema_version` equal to 1, `captured_at`, `project` | `tasks`, `devices`, `reports`, `questions`, `agents`, `conversations` are arrays |
| Project | `id`, `title` | `category`, `description` |
| Task | `id`, `title`, `groups` | `archived` boolean, `description`, `nav_title`, `unit_label`, `observed_at`, `quality`, `history` |
| List group | `id`, `title`, `items` | `kind` defaults to `list` |
| Matrix group | `id`, `title`, `kind` set to `matrix`, `rows`, `columns`, `items` | `row_label`, `column_label` |
| Item | `id`, `title`, `done`, `target`. A matrix item also needs `row` and `column` | `running`, `queued`, `failed`, `jobs`, `evidence` |
| Job | `id`, `device`, `status` | `batch`, `submitted_at`, `started_at`, `elapsed`, `location`, `phase`, `pid`, `last_step`, `target_step`, `evidence_at` |
| Device | `id`, `title`, `kind` | `alias`, `route`, `connection`, `observed_at`, `quality`, `running_jobs`, `queued`, `telemetry` or `scheduler_history` |
| Report | `id`, `title`, `body` | `summary`, `updated_at` |
| Question | `id`, `title`, `status` | `answer`, `report_id`, `dependencies` as question IDs |
| Agent | `id`, `title`, `status` | `role`, `summary`, `updated_at`, `parent_id`, `task_ids` |
| Conversation | `id`, `title`, `agent_id`, `turns` | `updated_at`, `goal` |
| Turn | `id`, `request`, `reply`, `at`, `status` | — |

### Tasks and matrices

- `done`, `running`, `queued` and `failed` count disjoint units. Each is a nonnegative integer. Their sum cannot exceed `target`. Omitted optional counts are zero. A target of zero has no completion percentage.
- `history` is an array of `{"at":"2026-06-14T08:00:00Z","done":2,"target":5}`. Omitting the historical target uses the task's current total. On the chart a current observation at the same timestamp supersedes a historical one.
- IDs of items are unique across all groups within the same task. Axes contain distinct strings, at most 80 per axis. Every coordinate must be on both axes. Each task can render up to 20,000 positions.
- `R` means running, `Q` queued and `F` failed. A missing coordinate is shown as a dash. On the project card `present` is the completed total and `missing` is the target minus the completed and running units.

![Four matrices with proportional fills and a right-hand device column](screenshots/matrix.png)

[See the same matrix on a 390 px screen](screenshots/mobile.png)

### Device readings

`kind` is `Slurm`, `Studio` or `Host`. `connection` is `reported`, `local`, `error` or `unknown`. `quality` is `fresh`, `stale` or `unknown`. Slurm accepts `scheduler_history` samples with `observed_at`, `running` and `queued`. A compute host accepts `telemetry` with the following optional fields.

| Key | Contents |
| --- | --- |
| `observed_at`, `quality` | Source time and quality of this reading |
| `cpu_model`, `logical_cpus`, `cpu_percent`, `per_cpu_percent`, `load_avg` | Model, core count, 0–100 percent, per-core readings and up to three load averages |
| `gpus` | Array with a `name` and optional `percent`, `memory_used_bytes`, `memory_total_bytes` |
| `memory`, `disk` | Each has `used_bytes` and `total_bytes` |
| `network_io` | `rx_bytes_s`, `tx_bytes_s` and optional `interface` |
| `history` | Timestamped readings with `observed_at` and optional `cpu_percent`, `gpu_percent`, `memory_percent` |
| `processes` | Array with `name`, `pid`, `cpu_percent`, `rss_bytes` |

A job references a device ID and has status `running`, `queued`, `failed` or `done`. Active jobs are grouped by device. A producer may supply larger summary counts than the available job list. Smaller counts are rejected. Item counts refer to work units and can differ from job counts.

### Reports and conversations

Use ordinary text for `body`. A line starting with `## ` begins a section. HTML is escaped. Keep the report ID stable for annotations. The first report opens on the research page. Questions use `open`, `partial` or `done` and may link to a report or earlier questions.

Agents, turns and goals use `active`, `done`, `waiting`, `blocked`, `idle` or `failed`. A goal has `text`, `status` and an optional `at`. Conversation text can contain a display-only Markdown subset. External links and arbitrary HTML are not activated.

![A report opened directly in the local reader](screenshots/report.png)

## Local API and state

| Read endpoint | Returns |
| --- | --- |
| `GET /api/v1/health` | Version and demo/file mode |
| `GET /api/v1/current` | Full normalized snapshot with derived progress and queues. Supports `If-None-Match` and 304. |
| `GET /api/v1/workweft/board` | Current task totals and selected device metrics |
| `GET /api/v1/research` | Questions, relations and report availability |
| `GET /snapshot.md` | Downloadable Markdown progress tables |

The response includes derived fields. Use the input schema above for a producer. Reports, job text and conversations can be visible to other processes on the same machine. The local API has no account system. Do not expose it through a public proxy.

One service should own a project's state. Point other windows or the desktop app at that service. Layout and annotation updates carry a project scope and revision. Demo mode and file input use separate state directories, including when a file reuses the demo ID. Keep a copy of your input and `--state` directory before upgrading. Reusing a file-mode project ID intentionally reuses that project's saved state.

## 中文速查

- 先从[最小样例](../examples/minimal.json)开始。任务按组组织，分组支持列表和矩阵。矩阵轴和坐标都用字符串，每个条目在同一任务内应有唯一 ID。
- 完成、运行、排队和失败数量互斥，总和不能超过目标。项目覆盖包含已归档任务，当前看板只展示活跃任务。作业按设备汇总，任务按工作单元求和。
- 服务启动时会校验文件。运行期间若新文件无效，会显示最近一次有效记录与警告。更换项目 ID 时重启服务。设备质量由上游按观测时刻填写。
- 文件模式按项目 ID 复用本地状态。不同项目应使用不同 ID，同一项目的多个窗口请连接同一个服务。真实报告、对话与作业清单应保存在仓库外。
