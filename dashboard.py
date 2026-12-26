"""Small, project-local view models. No task execution or network adapters."""
import fcntl
from html import escape
import json
import os
from pathlib import Path
import re
import tempfile

from annotation_bridge import decorate_annotations
from observer_boards import propose_board, validate_board
from snapshots import require
from workspace_prefs import canonical_json


def atomic_write(path, payload):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as dest:
        try:
            dest.write(payload)
            dest.flush()
            os.fsync(dest.fileno())
            os.replace(dest.name, path)
        finally:
            Path(dest.name).unlink(missing_ok=True)


def active_tasks(data):
    return [t for t in data["tasks"] if not t["archived"]]


def select(obj, fields):
    return {key: obj[key] for key in fields.split() if key in obj}


def board_summary(data):
    devices = []
    for device in data["devices"]:
        d = select(device, "id title kind observation connection running_jobs queued")
        d["telemetry"] = select(device.get("telemetry", {}), "cpu_percent observation")
        devices.append(d)
    return {**select(data, "captured_at collection_error"), "devices": devices,
            "tasks": [select(t, "id title nav_title done target observed_at local_plan") for t in active_tasks(data)]}


def research_summary(data):
    questions = data["questions"]
    return dict(questions=questions, edges=[[p, q["id"]] for q in questions for p in q.get("dependencies", [])],
                report=dict(available=bool(data["reports"]),
                            label=data["reports"][0]["title"] if data["reports"] else "研究问题"))


def observer_summary(data, saved):
    tasks = [select(t, "id title done target running queued observed_at quality history local_plan") for t in active_tasks(data)]
    devices = []
    for d in data["devices"]:
        cluster = d["kind"] == "Slurm"
        tele = d.get("telemetry", {})
        fresh = tele.get("observation", {}).get("quality") == "fresh"
        devices.append(dict(id=d["id"], title=d["title"], cluster=cluster,
                            observed_at=tele.get("observed_at", d["observed_at"]),
                            cpu=tele.get("cpu_percent") if not cluster and fresh else None))
    lines = [dict(source=t["title"], text=f'{t["done"]:,} / {t["target"]:,} · 运行 {t["running"]} · 排队 {t["queued"]}',
                  url="#/" + t["id"]) for t in tasks]
    return dict(**saved, project=data["project"]["id"], tasks=tasks, sources=data["agents"], devices=devices,
                chatItems=[select(c, "id title goal updated_at") for c in data["conversations"]],
                brief=dict(label="当前任务", lines=lines))


class Boards:
    def __init__(self, state):
        self.path = state / "boards.json"

    def _load(self):
        try:
            data = json.loads(self.path.read_bytes())
            if not (isinstance(data, dict) and type(data.get("revision")) is int
                    and isinstance(data.get("boards"), list)):
                raise ValueError
            return data
        except FileNotFoundError:
            return {"revision": 0, "boards": []}
        except (ValueError, RecursionError) as exc:
            raise OSError("Invalid board store") from exc

    def read(self, data):
        return observer_summary(data, self._load())

    def change(self, data, body):
        require(isinstance(body, dict) and body.get("project") == data["project"]["id"]
                and type(body.get("revision")) is int, "看板所属项目或修订无效")
        allowed = {"tasks": [t["id"] for t in active_tasks(data)], "devices": [d["id"] for d in data["devices"]]}
        sources = data["agents"]
        with self.path.with_suffix(".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            saved = self._load()
            if saved["revision"] != body["revision"]:
                return {"error": "另一窗口已修改看板，请重新载入", "revision": saved["revision"]}, 409
            action = body.get("action")
            if action == "preview_board":
                return {"board": propose_board(body.get("prompt"), body.get("base"), sources, allowed)}, 200
            boards = saved["boards"]
            if action == "save_board":
                board = validate_board(body.get("board"), [s["id"] for s in sources], allowed)
                for index, current in enumerate(boards):
                    if board["id"] == current["id"]:
                        boards[index] = board
                        break
                else:
                    require(len(boards) < 32, "每个项目最多保存 32 个看板")
                    boards.append(board)
            elif action == "delete_board":
                keep = [b for b in boards if b["id"] != body.get("id")]
                require(len(keep) != len(boards), "看板不存在")
                saved["boards"] = keep
            else:
                raise ValueError("未知的看板操作")
            saved["revision"] += 1
            atomic_write(self.path, canonical_json(saved).encode())
            return observer_summary(data, saved), 200


def markdown(data):
    def cell(value):
        return re.sub(r"([\\|\[\]*_\x60~])", r"\\\1", escape(" ".join(value.split())))

    lines = ["# " + cell(data["project"]["title"]), "", data["captured_at"], ""]
    if data["demo"]:
        lines.extend(["> Synthetic demo · 合成演示", ""])
    if data.get("local_project"):
        lines.extend(["> 本地规划 · 仅记录，不执行或调度", ""])
    if data.get("collection_error"):
        lines.extend(["> " + data["collection_error"], ""])
    for task in data["tasks"]:
        lines.extend(["## " + ("本地规划 · " if task.get("local_plan") else "") + cell(task["title"]), "",
                      f'{task["done"]} / {task["target"]} · 运行 {task["running"]} · 排队 {task["queued"]}', ""])
        for group in task["groups"]:
            lines.extend(["### " + cell(group["title"]), ""])
            if group["kind"] == "matrix":
                lookup = {(i["row"], i["column"]): f'{i["done"]}/{i["target"]}' for i in group["items"]}
                cols = group["columns"]
                lines.append("| " + cell(group["row_label"]) + " / " + cell(group["column_label"]) +
                             " | " + " | ".join(map(cell, cols)) + " |")
                lines.append("|" + "---|" * (len(cols) + 1))
                for r in group["rows"]:
                    lines.append(f"| {cell(r)} | " + " | ".join(lookup.get((r, c), "—") for c in cols) + " |")
            else:
                lines += [f'- {cell(i["title"])} · {i["done"]}/{i["target"]}' for i in group["items"]]
            lines.append("")
    return "\n".join(lines).encode()


def reader(report, size="normal", width="standard"):
    """Render escaped text and section headings only. No author-supplied HTML."""
    content = []
    for line in report["body"].splitlines():
        if not line.strip():
            continue
        tag = "h2" if line.startswith("## ") else "p"
        body = line[3:] if tag == "h2" else line
        content.append(f"<{tag}>{escape(body)}</{tag}>")
    font = {"small": 15, "large": 20}.get(size, 17)
    measure = {"narrow": 35, "wide": 62}.get(width, 46)
    title = escape(report["title"])
    page = f"""<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
body{{font:{font}px/1.9 system-ui,sans-serif;margin:auto;max-width:{measure}em;
padding:clamp(16px,4vw,52px);color:#223c3a;overflow-wrap:anywhere}}
h1,h2{{text-wrap:balance;line-height:1.35;letter-spacing:-.02em}}
h1{{font-size:clamp(1.5em,4vw,2.1em);margin:0 0 1em}}
h2{{font-size:1.16em;margin:1.75em 0 .55em;color:#146657}}
p{{margin:.4em 0 1em}} ::selection{{background:#cceade}}
</style></head><body><article><h1>{title}</h1>{''.join(content)}</article></body></html>"""
    return decorate_annotations(page.encode())
