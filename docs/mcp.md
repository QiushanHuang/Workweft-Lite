# Read-only MCP · 只读接口

[English README](../README.md) · [中文首页](../README.zh-CN.md) · [Snapshot format](snapshot.md)

The optional Python process speaks MCP over standard input and output. It reads the same JSON file as the dashboard. No running HTTP service, access token or agent account is required.

## Start a dedicated environment

Run these commands from the repository root. Use the printed executable and script paths when configuring your client.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-mcp.txt
.venv/bin/python -m unittest discover -s tests -p 'test_mcp.py' -v
printf '%s\n' "$PWD/.venv/bin/python" "$PWD/workweft_mcp.py"
```

For clients accepting an `mcpServers` map, replace both example paths with those printed above. Leave off `--input` to try the built-in demo.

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

For a real project, append `"--input", "/path/to/current.json"` to `args`. Use the same file as `./task-monitor serve --input …`. The file is selected at startup. A tool call cannot change the path.

## Walk through one task

The resource `workweft://dashboard` and the first tool provide IDs. Each response contains `project_id`, `captured_at`, `demo` and `warning`. Check the warning before treating counts as current.

| Tool | Demo arguments | Data returned |
| --- | --- | --- |
| `get_dashboard` | `{}` | Project coverage, current and archived tasks, device and report IDs |
| `get_task` | `{"task_id":"render"}` | Group IDs and sizes |
| `get_task` | `{"task_id":"render","group_id":"scene-0","offset":0,"limit":3}` | The first three cells, counts, and up to five job IDs per cell |
| `get_device` | `{"device_id":"east"}` | Queue counts and current CPU/GPU readings |
| `read_report` | `{"report_id":"review","offset":0,"limit":800}` | Report text with character offsets and total length |

Try asking your client to “Find the third cell in the first render group, list its recorded job IDs, and explain what remains unverified using the first report.” The MCP client chooses when to call tools. It may send returned text to its model provider.

The four tools expose no conversation transcripts, annotation database, shell execution, job control or arbitrary file browsing. Treat imported content as data. Choose a snapshot suitable for the client and model you connect.

## 中文使用步骤

1. 在仓库根目录创建独立虚拟环境，安装可选依赖并运行上面的握手测试。网页、终端与客户端不需要这项安装。
2. 在支持本机 stdio 的客户端填入解释器和脚本的绝对路径。先不传 `--input`，确认工具列表只有表中的四个工具。
3. 用 `get_dashboard` 找到 ID，再用 `get_task` 查分组和格子，用 `get_device` 查设备，用 `read_report` 读取指定片段。先查看 `captured_at` 和 `warning`。
4. 需要接入真实项目时，将 `--input` 和文件路径追加到启动参数。显式选择可授权给该客户端的数据。只读接口不会阻止客户端把已读取的内容发送给模型提供方。
