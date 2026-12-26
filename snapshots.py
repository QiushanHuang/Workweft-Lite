"""Workweft Lite v1 file input. Normalize once for the UI, terminal and MCP."""
from datetime import datetime
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import threading

DEMO = Path(__file__).resolve().parent / "examples" / "demo.json"
MAX_INPUT = 8 * 1024 * 1024
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}")
UNSAFE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]")
COUNTS = ("done", "target", "running", "queued", "failed")
STATES = ("active", "done", "waiting", "blocked", "idle", "failed")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def text(value, key, maximum=200, *, optional=False):
    require(isinstance(value, str) and len(value) <= maximum and (optional or value.strip())
            and not UNSAFE.search(value), f"Invalid text for {key} (max {maximum})")
    return value


def identifier(value):
    require(isinstance(value, str) and ID.fullmatch(value) and
            value not in {"constructor", "prototype"}, "Invalid identifier")
    return value


def timestamp(value):
    text(value, "timestamp", 48)
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("Expected an ISO 8601 timestamp") from None
    require("T" in value and stamp.tzinfo, "Timestamps require a time and UTC offset")
    return value


def number(value, key, maximum=2**53-1, integer=True):
    require((type(value) is int or (not integer and type(value) is float))
            and 0 <= value <= maximum and math.isfinite(value), f"Invalid {key}")
    return value


def record(obj, keys):
    require(isinstance(obj, dict), "Expected an object")
    require(obj.keys() <= set(keys.split()), "Unexpected field. See docs/snapshot.md")
    return obj


def values(value, limit=1000):
    require(isinstance(value, list) and len(value) <= limit, f"Expected a list of at most {limit} items")
    return value


def rows(value, keys, limit=1000, *, named=True):
    seen = set()
    for obj in values(value, limit):
        record(obj, keys)
        key = identifier(obj.get("id"))
        require(key not in seen, "Duplicate id in collection")
        seen.add(key)
        if named:
            text(obj.get("title"), "title")
        yield obj


def optional_text(obj, fields, limit=1024):
    for key in fields.split():
        if key in obj:
            text(obj[key], key, limit, optional=True)


def observation(obj, fallback):
    at = timestamp(obj.setdefault("observed_at", fallback))
    quality = obj.get("quality", "fresh")
    require(quality in ("fresh", "stale", "unknown"), "Invalid quality")
    obj["observation"] = {"quality": quality, "observed_at": at}


def normalize_task(task, captured_at, devices):
    optional_text(task, "description unit_label nav_title")
    observation(task, captured_at)
    require(type(task.setdefault("archived", False)) is bool, "archived must be a boolean")
    cells = set()
    totals = dict.fromkeys(COUNTS, 0)
    groups = task.get("groups")
    slots = 0
    for group in rows(groups, "id title kind rows columns row_label column_label items", 100):
        matrix = group.setdefault("kind", "list") == "matrix"
        require(group["kind"] in ("matrix", "list"), "Unknown group kind")
        if matrix:
            for axis, label in (("rows", "row_label"), ("columns", "column_label")):
                names = [text(s, axis, 36) for s in values(group.get(axis), 80)]
                require(names and len(set(names)) == len(names), "Matrix axes need unique labels")
                text(group.setdefault(label, axis), label, 25)
        else:
            require(not (group.keys() & {"rows", "columns", "row_label", "column_label"}),
                    "List groups must omit matrix axes")
        slots += len(group["rows"]) * len(group["columns"]) if matrix else len(values(group.get("items"), 6400))
        require(slots <= 20000, "At most 20000 rendered cells per task")
        coordinates = set()
        for item in rows(group.get("items"), "id title row column done target running queued failed jobs evidence", 6400):
            require(item["id"] not in cells, "Item ids must be unique within a task")
            cells.add(item["id"])
            optional_text(item, "evidence", 4000)
            if matrix:
                point = (item.get("row"), item.get("column"))
                require(point[0] in group["rows"] and point[1] in group["columns"]
                        and point not in coordinates, "Invalid or duplicate matrix coordinate")
                coordinates.add(point)
            else:
                require("row" not in item and "column" not in item, "Use a matrix for coordinates")
            for key in COUNTS:
                if key not in ("target", "done"):
                    item.setdefault(key, 0)
                totals[key] += number(item.get(key), key, 10**9)
            require(sum(item[k] for k in COUNTS if k != "target") <= item["target"],
                    "Disjoint item counts exceed target")
            item["state"] = next((k for k in ("failed", "running", "queued") if item[k]), None) or (
                "complete" if item["done"] and item["done"] == item["target"]
                else "partial" if item["done"] else "zero")
            for job in rows(item.get("jobs", []), "id device status batch submitted_at started_at elapsed location pid phase last_step target_step evidence_at", named=False):
                device = devices.get(identifier(job.get("device")))
                require(device is not None, "Unknown job device")
                status = job.get("status")
                require(status in ("running", "queued", "failed", "done"), "Unknown job status")
                for key in ("submitted_at", "started_at", "evidence_at"):
                    if key in job:
                        timestamp(job[key])
                for key in ("pid", "last_step", "target_step"):
                    if key in job:
                        number(job[key], key)
                optional_text(job, "batch elapsed location phase", 160)
                job.update(task=item["title"], task_id=task["id"], cell_id=item["id"])
                if status in ("running", "queued"):
                    require(job["id"] not in device["_active"], "Duplicate active job on a device")
                    device["_active"].add(job["id"])
                    job["state"] = "RUNNING" if status == "running" else "PENDING"
                    device["jobs" if status == "running" else "pending_jobs"].append(job)
    require(all(v < 2**53 for v in totals.values()), "Task totals too large")
    task.update(totals)
    task["status"] = ("done" if task["target"] and task["done"] == task["target"] else
                      "active" if task["running"] else "blocked" if task["failed"] else "waiting")
    for point in values(task.get("history", []), 1000):
        record(point, "at done target")
        timestamp(point.get("at"))
        number(point.get("done"), "done", number(point.setdefault("target", task["target"]), "target"))


def normalize_device(device, captured_at):
    observation(device, captured_at)
    optional_text(device, "route alias")
    require(device.get("kind") in ("Slurm", "Studio", "Host"), "Device kind must be Slurm, Studio or Host")
    require(device.setdefault("connection", "unknown") in ("reported", "unknown", "error", "local"),
            "Unknown connection state")
    device.setdefault("route", device.get("alias") or device["title"])
    device.update(jobs=[], pending_jobs=[], _active=set())
    if device["kind"] == "Slurm":
        require("telemetry" not in device, "Slurm devices take queue history only")
        for sample in values(device.get("scheduler_history", [])):
            record(sample, "observed_at running queued")
            timestamp(sample.get("observed_at"))
            for key in ("running", "queued"):
                number(sample.get(key), key)
        return
    require("scheduler_history" not in device, "Queue history requires Slurm")
    if "telemetry" not in device:
        return
    t = record(device["telemetry"], "cpu_model logical_cpus cpu_percent per_cpu_percent load_avg gpus "
               "memory disk storage_volumes network_io history processes observed_at quality")
    observation(t, device["observed_at"])
    if "quality" not in t:
        t["observation"]["quality"] = device["observation"]["quality"]
    optional_text(t, "cpu_model")
    if "logical_cpus" in t:
        number(t["logical_cpus"], "logical_cpus", 16384)
    if "cpu_percent" in t:
        number(t["cpu_percent"], "cpu_percent", 100, False)
    for k, limit in (("load_avg", 3), ("per_cpu_percent", 4096)):
        for v in values(t.get(k, []), limit):
            number(v, k, 100 if k == "per_cpu_percent" else 10**7, False)
    for gpu in values(t.get("gpus", []), 64):
        record(gpu, "name percent memory_used_bytes memory_total_bytes")
        text(gpu.get("name"), "GPU name")
        for k in ("memory_used_bytes", "memory_total_bytes"):
            if k in gpu:
                number(gpu[k], k)
        if "percent" in gpu:
            number(gpu["percent"], "GPU percent", 100, False)
    for k in ("memory", "disk"):
        if k in t:
            stat = record(t[k], "used_bytes total_bytes")
            number(stat.get("used_bytes"), k, number(stat.get("total_bytes"), k))
    for volume in rows(t.get("storage_volumes", []),
                       "id title path kind total_bytes used_bytes free_bytes", 128):
        text(volume.get("path"), "volume path", 1024)
        require(volume.get("kind") in ("system", "internal", "external", "local"), "Unknown storage kind")
        size = number(volume.get("total_bytes"), "volume total")
        require(size > 0, "Volume capacity must be positive")
        used = number(volume.get("used_bytes"), "volume usage", size)
        if "free_bytes" in volume:
            number(volume["free_bytes"], "free space", size - used)
    if "network_io" in t:
        io = record(t["network_io"], "interface rx_bytes_s tx_bytes_s")
        optional_text(io, "interface")
        for k in ("rx_bytes_s", "tx_bytes_s"):
            number(io.get(k), k, integer=False)
    for point in values(t.get("history", [])):
        record(point, "observed_at cpu_percent gpu_percent memory_percent")
        timestamp(point.get("observed_at"))
        for k in point.keys() - {"observed_at"}:
            number(point[k], k, 100, False)
    for process in values(t.get("processes", []), 100):
        record(process, "name pid cpu_percent rss_bytes")
        text(process.get("name"), "process name")
        for k in ("pid", "cpu_percent", "rss_bytes"):
            number(process.get(k), k, integer=k != "cpu_percent")


def normalize_content(data):
    by_id = {k: set() for k in ("agents", "tasks", "reports", "questions")}
    by_id["tasks"] = {t["id"] for t in data["tasks"]}
    for report in rows(data["reports"], "id title summary body updated_at", 100):
        by_id["reports"].add(report["id"])
        text(report.get("body"), "report body", 500_000)
        optional_text(report, "summary")
        timestamp(report.setdefault("updated_at", data["captured_at"]))
        report["fingerprint"] = sha256(json.dumps([report["id"], report["title"], report["body"]]).encode()).hexdigest()[:24]
    for q in rows(data["questions"], "id title status answer report_id dependencies", 300):
        by_id["questions"].add(q["id"])
        require(q.get("status") in ("done", "partial", "open"), "Invalid question status")
        optional_text(q, "answer", 10000)
        if "report_id" in q:
            require(identifier(q["report_id"]) in by_id["reports"], "Unknown report")
    for q in data["questions"]:
        for dep in values(q.get("dependencies", []), 300):
            require(identifier(dep) in by_id["questions"] and dep != q["id"], "Invalid dependency")
    for a in rows(data["agents"], "id title role status summary updated_at parent_id task_ids", 200):
        by_id["agents"].add(a["id"])
        optional_text(a, "role summary", 2000)
        require(a.get("status") in STATES, "Unknown agent status")
        timestamp(a.setdefault("updated_at", data["captured_at"]))
        for key in values(a.get("task_ids", [])):
            require(identifier(key) in by_id["tasks"], "Unknown agent task")
    parents = {a["id"]: identifier(a["parent_id"]) for a in data["agents"] if "parent_id" in a}
    for key in parents:
        seen = set()
        while key in parents:
            require(key not in seen, "Cyclic agent tree")
            seen.add(key)
            key = parents[key]
        require(key in by_id["agents"], "Unknown parent agent")
    for chat in rows(data["conversations"], "id title agent_id updated_at goal turns", 500):
        require(identifier(chat.get("agent_id")) in by_id["agents"], "Unknown conversation agent")
        timestamp(chat.setdefault("updated_at", data["captured_at"]))
        if "goal" in chat:
            goal = record(chat["goal"], "text status at")
            text(goal.get("text"), "goal", 4000)
            require(goal.get("status") in STATES, "Unknown goal status")
            timestamp(goal.setdefault("at", chat["updated_at"]))
        for turn in rows(chat.get("turns"), "id request reply at status", 1000, named=False):
            timestamp(turn.get("at"))
            require(turn.get("status") in STATES, "Unknown turn status")
            for k in ("request", "reply"):
                text(turn.get(k), k, 50000, optional=True)


def normalize(data, *, demo=False):
    """Validate a freshly parsed object, then enrich it for readers. Does not write input."""
    record(data, "schema_version captured_at project tasks devices reports questions agents conversations")
    require(type(data.get("schema_version")) is int and data["schema_version"] == 1, "Expected schema_version 1")
    captured_at = timestamp(data.get("captured_at"))
    project = record(data.get("project"), "id title category description")
    identifier(project.get("id"))
    text(project.get("title"), "project title")
    optional_text(project, "category description", 4096)
    for key in ("reports", "questions", "agents", "conversations", "tasks", "devices"):
        data.setdefault(key, [])
    devices = {}
    for d in rows(data["devices"], "id title kind alias route connection quality observed_at "
                  "running_jobs queued scheduler_history telemetry", 256):
        normalize_device(d, captured_at)
        devices[d["id"]] = d
    for task in rows(data["tasks"], "id title nav_title description unit_label archived groups history observed_at quality", 200):
        normalize_task(task, captured_at, devices)
    for d in devices.values():
        del d["_active"]
        for key, jobs in (("running_jobs", "jobs"), ("queued", "pending_jobs")):
            if d[jobs] or key in d:
                require(number(d.setdefault(key, len(d[jobs])), key) >= len(d[jobs]), "More jobs than reported")
    normalize_content(data)
    items = [i for t in data["tasks"] for g in t["groups"] for i in g["items"]]
    total, done, running = (sum(i[k] for i in items) for k in ("target", "done", "running"))
    require(total < 2**53, "Project totals too large")
    project.update(source_observed_at=captured_at, counts=dict(present=done, missing=total-done-running, running=running))
    data["demo"] = demo
    return data


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "Duplicate JSON key")
    return obj


def read_input(path, demo=False):
    with path.open("rb") as source:
        raw = source.read(MAX_INPUT + 1)
    require(len(raw) <= MAX_INPUT, "Snapshot exceeds 8 MiB")
    try:
        value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
        return normalize(value, demo=demo)
    except (UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise ValueError("Invalid UTF-8 JSON or excessive nesting") from exc


class SnapshotSource:
    """Cache by file identity. Never reinterpret a read failure as zero work."""
    def __init__(self, path=None):
        self.path = Path(path) if path else DEMO
        self.demo = not path or self.path.resolve() in (DEMO, DEMO.with_name("development.json"))
        self.lock = threading.Lock()
        self.stamp = self.current = self.error = None
        self.project_id = self.read()["project"]["id"]

    def read(self, force=False):
        with self.lock:
            try:
                stat = self.path.stat()
                stamp = (stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
                if not force and stamp == self.stamp and not self.error:
                    return self.current
                fresh = read_input(self.path, self.demo)
                if self.current and self.project_id != fresh["project"]["id"]:
                    raise ValueError("Project changed. Restart with the new file.")
            except (ValueError, OSError) as exc:
                if not self.current:
                    raise
                self.error = "数据源不可用或格式无效，保留上次有效快照"
                return {**self.current, "collection_error": self.error}
            self.stamp, self.current, self.error = stamp, fresh, None
            return self.current
