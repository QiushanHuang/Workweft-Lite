"""Explicit v1 sources and revisioned local planning records. No task runner."""
from datetime import datetime, timezone
import fcntl
from hashlib import sha256
import json
from pathlib import Path
from uuid import uuid4

from dashboard import atomic_write
from snapshots import (DEMO, SnapshotSource, identifier, normalize, number, record,
                       require, rows, text, timestamp, unique)
from workspace_prefs import canonical_json


MAX_PLANS = 4 * 1024 * 1024
MAX_PROJECTS = 32
MAX_TASKS = 200


def sources(paths=None):
    files = paths or (DEMO, DEMO.with_name("development.json"))
    require(len(files) <= MAX_PROJECTS, "At most 32 input snapshots")
    return [SnapshotSource(path) for path in files]


def _name(value):
    value = text(value, "title").strip()
    require(value.isprintable(), "名称不能包含换行或控制字符")
    return value


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _validate(plans, ids):
    record(plans, "revision projects tasks selected")
    number(plans.get("revision"), "revision")
    valid = set(ids)
    for project in rows(plans.get("projects"), "id title description created_at", MAX_PROJECTS):
        require(project["id"] not in valid and project["id"].startswith("local-"), "Invalid local project")
        valid.add(project["id"])
        _name(project["title"])
        text(project.get("description"), "description", 1024, optional=True)
        timestamp(project.get("created_at"))
    if "selected" in plans:
        require(identifier(plans["selected"]) in valid, "Invalid selected project")
    tasks = plans.get("tasks")
    require(isinstance(tasks, dict) and tasks.keys() <= valid, "Invalid project binding")
    for group in tasks.values():
        for task in rows(group, "id title description target created_at done updated_at", MAX_TASKS):
            require(task["id"].startswith("plan-"), "Invalid planning id")
            _name(task["title"])
            text(task.get("description"), "description", 1024, optional=True)
            timestamp(task.get("created_at"))
            require(number(task.get("target"), "target", 10**9) > 0, "目标数量须大于零")
            number(task.get("done", 0), "done", task["target"])
            if "updated_at" in task:
                timestamp(task["updated_at"])
    return plans


class ProjectCatalog:
    """A collection's planning ledger is scoped to its exact set of inputs.

    Only the web service calls change(). Terminal and MCP readers never create
    directories, locks, or files. A bad ledger is not an empty editable ledger.
    """
    def __init__(self, inputs, state=None, default=None):
        self.inputs = {s.project_id: s for s in inputs}
        require(0 < len(self.inputs) == len(inputs) <= MAX_PROJECTS, "Snapshot project IDs must be distinct")
        identity = sorted((key, source.demo) for key, source in self.inputs.items())
        self.key = sha256(canonical_json(identity).encode()).hexdigest()[:24]
        self.path = Path(state) / ("collection-" + self.key) / "plans.json" if state else None
        self.default = default or next(iter(self.inputs))
        self.explicit_default = bool(default)
        if default:
            require(identifier(default) in self.ids(), "Unknown project id")

    def plans(self):
        if self.path:
            try:
                if self.path.is_symlink() or self.path.parent.is_symlink():
                    raise OSError("Linked planning stores are not supported")
                with self.path.open("rb") as f:
                    raw = f.read(MAX_PLANS + 1)
                require(len(raw) <= MAX_PLANS, "Oversized plans")
                return _validate(json.loads(raw.decode("utf-8"), object_pairs_hook=unique), self.inputs)
            except FileNotFoundError:
                pass
            except (ValueError, RecursionError, TypeError) as exc:
                raise OSError("Invalid local project store") from exc
        return dict(revision=0, projects=[], tasks={})

    def ids(self, plans=None):
        return [*self.inputs, *(p["id"] for p in (plans or self.plans())["projects"])]

    def initial(self):
        return self.default if self.explicit_default else self.plans().get("selected", self.default)

    def origin(self, key):
        source = self.inputs.get(key)
        return "local" if not source else "demo" if source.demo else "file"

    def read(self, project_id=None, force=False, *, plans=None):
        key = identifier(project_id if project_id is not None else self.default)
        plans = plans or self.plans()
        local = plans["tasks"].get(key, [])
        meta = next((p for p in plans["projects"] if p["id"] == key), None)
        source = self.inputs.get(key)
        require(source or meta, "Unknown project id")
        if source and not local:
            return source.read(force=force)
        project = dict(id=key, title=meta["title"] if meta else key,
                       description=meta["description"] if meta else "")
        tasks = [dict(id=t["id"], title=t["title"], description=t["description"],
                      observed_at=t.get("updated_at", t["created_at"]), unit_label="项",
                      groups=[dict(id="plan", title="本地规划", items=[
                          dict(id="goal", title=t["title"], done=t.get("done", 0), target=t["target"])])]) for t in local]
        at = max((t["observed_at"] for t in tasks), default=meta["created_at"] if meta else None)
        data = normalize(dict(schema_version=1, captured_at=at, project=project, tasks=tasks))
        for t in data["tasks"]:
            t["local_plan"] = True
        if not source:
            return dict(data, local_project=True)
        # The capture time, upstream coverage and device queues remain untouched.
        original = source.read(force=force)
        occupied = {t["id"] for t in original["tasks"]}
        extra = [t for t in data["tasks"] if t["id"] not in occupied]
        result = dict(original, tasks=original["tasks"] + extra)
        if len(extra) != len(data["tasks"]):
            result["collection_error"] = "输入任务与本地规划 ID 冲突，保留原规划并仅展示同 ID 的输入任务"
        return result

    def index(self):
        plans = self.plans()
        projects = []
        for key in self.ids(plans):
            data = self.read(key, plans=plans)
            project = data["project"]
            active = [t for t in data["tasks"] if not t["archived"]]
            projects.append(dict(id=key, title=project["title"], source=self.origin(key),
                                 captured_at=data["captured_at"], warning=data.get("collection_error"),
                                 active=len(active), planned=sum(bool(t.get("local_plan")) for t in active),
                                 archived=len(data["tasks"])-len(active), counts=project["counts"]))
        return dict(projects=projects, revision=plans["revision"], default=self.default)

    def change(self, key, body):
        require(self.path, "A local state directory is required")
        record(body, "action project revision title description target selected task done previous")
        require(identifier(body.get("project")) == key, "项目已切换，请刷新后重试")
        action = body.get("action")
        require(action in ("select", "create_project", "add_task", "set_progress"), "未知的项目操作")
        if action == "select":
            record(body, "action project selected")
        elif action == "set_progress":
            record(body, "action project revision task done previous")
            number(body.get("revision"), "revision")
            task_id = identifier(body.get("task"))
            number(body.get("done"), "done")
            number(body.get("previous"), "previous")
        else:
            record(body, "action project revision title description target")
            number(body.get("revision"), "revision")
            title = _name(body.get("title"))
            desc = text(body.get("description", ""), "description", 1024, optional=True).strip()
        require(not self.path.parent.is_symlink(), "Linked project stores are not supported")
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with self.path.with_suffix(".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            plans = self.plans()
            require(key in self.ids(plans), "未知项目")
            if action == "select":
                chosen = identifier(body.get("selected"))
                require(chosen in self.ids(plans), "未知项目")
                if plans.get("selected") == chosen:
                    return dict(project=chosen), 200
                plans["selected"] = chosen
                result = dict(project=chosen)
            elif action == "set_progress":
                plan = next((t for t in plans["tasks"].get(key, []) if t["id"] == task_id), None)
                require(plan is not None, "只能更新本项目的本地规划")
                rows_now = self.read(key, plans=plans)["tasks"]
                require(any(t["id"] == task_id and t.get("local_plan") for t in rows_now),
                        "上游任务 ID 与本地规划冲突，不能更新")
                done = number(body["done"], "done", plan["target"])
                previous = plan.get("done", 0)
                if done == previous:
                    return dict(project=key, task=task_id, revision=plans["revision"]), 200
                if body["revision"] != plans["revision"] or body["previous"] != previous:
                    return dict(error="进度已更新，请核对后重试", revision=plans["revision"]), 409
                plan.update(done=done, updated_at=_now())
                plans["revision"] += 1
                result = dict(project=key, task=task_id, revision=plans["revision"])
            else:
                if body["revision"] != plans["revision"]:
                    return dict(error="项目清单已更新，请检查后再次保存", revision=plans["revision"]), 409
                if action == "create_project":
                    record(body, "action project revision title description")
                    names = [p["title"] for p in plans["projects"]]
                    names += [s.read()["project"]["title"] for s in self.inputs.values()]
                    items = plans["projects"]
                    require(len(items) < MAX_PROJECTS, "本地项目已达 32 个")
                    new_id = "local-" + uuid4().hex
                    result = dict(project=new_id)
                    entry = {}
                else:
                    data = self.read(key, plans=plans)
                    items = plans["tasks"].setdefault(key, [])
                    require(len(items) < MAX_TASKS, "该项目本地规划已达 200 项")
                    names = [t["title"] for t in data["tasks"]]
                    target = number(body.get("target", 1), "target", 10**9)
                    require(target > 0, "目标数量须大于零")
                    new_id = "plan-" + uuid4().hex
                    require(all(t["id"] != new_id for t in data["tasks"]), "任务 ID 冲突，请重试")
                    result = dict(project=key, task=new_id)
                    entry = dict(target=target)
                require(all(name.strip().casefold() != title.casefold() for name in names),
                        "名称已存在，请换一个名称")
                items.append(dict(id=new_id, title=title, description=desc, created_at=_now(), **entry))
                plans["revision"] += 1
                result["revision"] = plans["revision"]
            payload = canonical_json(_validate(plans, self.inputs)).encode()
            require(len(payload) <= MAX_PLANS, "本地规划记录已达容量上限")
            atomic_write(self.path, payload)
            return result, 200
