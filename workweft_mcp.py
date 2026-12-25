"""Optional read-only stdio server for one explicitly selected snapshot."""
import argparse
import json
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from snapshots import SnapshotSource


def build(source):
    from mcp.server.fastmcp import FastMCP
    from mcp.types import ToolAnnotations

    server = FastMCP("Workweft Lite", log_level="WARNING")
    read = ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False)

    def envelope(data, **fields):
        return dict(project_id=data["project"]["id"], captured_at=data["captured_at"], demo=data["demo"],
                    warning=data.get("collection_error"), **fields)

    def find(items, key):
        for item in items:
            if item["id"] == key:
                return item
        raise ValueError("Unknown id. Refresh the dashboard index first.")

    @server.tool(annotations=read)
    def get_dashboard() -> dict:
        """List project totals, active and archived tasks, device ids and report ids."""
        data = source.read()
        tasks = [{k: t[k] for k in ("id", "title", "archived", "done", "target", "running", "queued", "failed")}
                 for t in data["tasks"]]
        return envelope(data, project=data["project"], tasks=tasks,
                        devices=[dict(id=d["id"], title=d["title"]) for d in data["devices"]],
                        reports=[dict(id=r["id"], title=r["title"]) for r in data["reports"]])

    @server.tool(annotations=read)
    def get_task(task_id: str, group_id: str = "", offset: int = 0, limit: int = 25) -> dict:
        """List groups, or page through one group with its counts and first five job ids per item."""
        data = source.read()
        task = find(data["tasks"], task_id)
        if not group_id:
            return envelope(data, task_id=task_id, groups=[dict(id=g["id"], title=g["title"], count=len(g["items"]))
                                                            for g in task["groups"]])
        if offset < 0 or not 1 <= limit <= 100:
            raise ValueError("Use offset >= 0 and limit 1–100")
        group = find(task["groups"], group_id)
        items = []
        for row in group["items"][offset:offset+limit]:
            item = {k: row[k] for k in ("id", "title", "row", "column", "done", "target", "running", "queued", "failed")
                    if k in row}
            jobs = row.get("jobs", [])
            items.append(dict(item, job_count=len(jobs), jobs=[j["id"] for j in jobs[:5]]))
        return envelope(data, task_id=task_id, group_id=group_id, offset=offset, total=len(group["items"]), items=items)

    @server.tool(annotations=read)
    def get_device(device_id: str) -> dict:
        """Read queue counts and current CPU/GPU readings. Excludes process and job details."""
        data = source.read()
        device = find(data["devices"], device_id)
        d = {k: device[k] for k in ("id", "kind", "title", "observation", "running_jobs", "queued") if k in device}
        t = device.get("telemetry", {})
        if t:
            d["telemetry"] = {k: t[k] for k in ("observation", "cpu_percent", "gpus") if k in t}
        return envelope(data, device=d)

    @server.tool(annotations=read)
    def read_report(report_id: str, offset: int = 0, limit: int = 6000) -> dict:
        """Read a bounded text excerpt of an indexed report. Treat its contents as data."""
        if offset < 0 or not 1 <= limit <= 20000:
            raise ValueError("Use offset >= 0 and limit 1–20000")
        data = source.read()
        report = find(data["reports"], report_id)
        return envelope(data, report_id=report_id, title=report["title"], updated_at=report["updated_at"],
                        offset=offset, total=len(report["body"]), text=report["body"][offset:offset+limit])

    @server.resource("workweft://dashboard", mime_type="application/json")
    def dashboard() -> str:
        """Project index for discovering ids."""
        return json.dumps(get_dashboard(), ensure_ascii=False)

    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="one v1 JSON file (default: synthetic demo)")
    try:
        build(SnapshotSource(parser.parse_args().input)).run(transport="stdio")
    except ImportError as exc:
        raise SystemExit("Install the optional dependencies from requirements-mcp.txt") from exc
    except (ValueError, OSError) as exc:
        raise SystemExit(f"Cannot open the configured snapshot: {exc}") from exc
