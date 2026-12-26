"""Synthetic multi-project fixtures. Neither reads nor creates the default state."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import http.client
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
import uuid

from projects import ProjectCatalog, sources
from snapshots import DEMO, normalize
from task_monitor import Dashboard

ROOT = DEMO.parents[1]
DEV = DEMO.with_name("development.json")
MINIMAL = DEMO.with_name("minimal.json")


class CatalogTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.state = Path(temp.name)
        self.files = [self.state / "one.json", self.state / "two.json"]
        for i, path in enumerate(self.files):
            data = json.loads(MINIMAL.read_bytes())
            data["project"]["id"] = ["one", "two"][i]
            data["tasks"][0]["groups"][0]["items"][0]["done"] = i
            path.write_text(json.dumps(data))
        self.catalog = ProjectCatalog(sources(self.files), self.state)

    def test_both_demo_generators_and_labels(self):
        generated = subprocess.check_output([sys.executable, "-I", "-X", "utf8", "-B",
                                             DEMO.with_name("make_demo.py"), "--development"])
        self.assertEqual(generated, DEV.read_bytes())
        items = ProjectCatalog(sources()).index()["projects"]
        self.assertEqual([(i["id"], i["source"]) for i in items], [("aurora", "demo"), ("workweft-lite", "demo")])
        self.assertFalse(self.catalog.path.exists())

    def test_validation_and_cli(self):
        with self.assertRaisesRegex(ValueError, "distinct"):
            ProjectCatalog(sources([MINIMAL, MINIMAL]))
        with self.assertRaises(ValueError):
            ProjectCatalog(sources(self.files), self.state, "hidden")
        def cli(command, *args):
            return subprocess.run([sys.executable, "-I", "-B", "-S", str(ROOT / "task_monitor.py"), command,
                                   "--input", str(self.files[0]), "--input", str(self.files[1]), *args],
                                  capture_output=True, text=True)
        self.assertEqual(cli("validate").stdout.count("OK ·"), 2)
        self.assertIn("1/5", cli("snapshot", "--project", "two").stdout)
        self.assertIn("0/5", cli("tui", "--project", "one", "--once").stdout)
        self.assertNotEqual(cli("snapshot", "--project", "unknown").returncode, 0)

    def test_volume_fields(self):
        volume = json.loads(DEMO.read_bytes())["devices"][1]["telemetry"]["storage_volumes"][0]
        for key, value in (("id","../wrong"), ("kind","remote"), ("total_bytes",0), ("used_bytes", -1),
                           ("free_bytes", volume["total_bytes"]), ("path",None), ("executable","no")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                row = json.loads(DEMO.read_bytes())
                row["devices"][1]["telemetry"]["storage_volumes"][0][key] = value
                normalize(row)
        row = json.loads(DEMO.read_bytes())
        row["devices"][1]["telemetry"]["storage_volumes"].append(volume)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            normalize(row)

    def test_manual_counts_are_scoped_and_revision_checked(self):
        first = self.catalog.read("one")
        created, _ = self.catalog.change("one", dict(action="add_task", project="one", title="Local", target=4, revision=0))
        body = dict(action="set_progress", project="one", task=created["task"], revision=1, done=3, previous=0)
        self.assertEqual(self.catalog.change("one", body)[0]["revision"], 2)
        self.assertEqual(self.catalog.change("one", body)[0]["revision"], 2)
        self.assertEqual(self.catalog.change("one", dict(body, done=1))[1], 409)
        for bad in [dict(body, done=5), dict(body, done=True), dict(body, task="build"), dict(body, project="two")]:
            with self.assertRaises(ValueError):
                self.catalog.change(bad["project"], bad)
        fresh = ProjectCatalog(sources(self.files), self.state).read("one")
        self.assertEqual(fresh["tasks"][-1]["done"], 3)
        self.assertEqual(fresh["project"]["counts"], first["project"]["counts"])
        self.assertEqual(fresh["captured_at"], first["captured_at"])
        self.assertEqual(ProjectCatalog(sources(self.files)).read("one"), first)

    def test_read_through_and_conflict(self):
        original = [sha256(p.read_bytes()).hexdigest() for p in self.files]
        create = dict(project="one", action="create_project", title="New plan", revision=0)
        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(lambda _: self.catalog.change("one", create), (1,2)))
        self.assertEqual(sorted(code for _,code in results), [200,409])
        key = next(reply["project"] for reply,code in results if code == 200)
        self.assertTrue(self.catalog.read(key)["local_project"])
        with self.assertRaises(ValueError):
            self.catalog.change("one", dict(create, revision=1))
        with self.assertRaises(ValueError):
            self.catalog.change("two", dict(create, revision=1))
        task = dict(action="add_task", title="Next", target=12, project="one", revision=1)
        first, code = self.catalog.change("one", task)
        self.assertEqual(code, 200)
        one = self.catalog.read("one")
        self.assertEqual(one["tasks"][-1]["id"], first["task"])
        self.assertEqual(one["tasks"][-1]["target"], 12)
        self.assertTrue(one["tasks"][-1]["local_plan"])
        self.assertEqual(one["project"]["counts"]["missing"], 4)
        self.assertEqual(len(self.catalog.read("two")["tasks"]), 1)
        self.catalog.change(key, dict(task, project=key, revision=2))
        self.catalog.change("one", dict(action="select", project="one", selected=key))
        resumed = ProjectCatalog(sources(list(reversed(self.files))), self.state)
        self.assertEqual(resumed.initial(), key)
        self.assertEqual(resumed.read(key)["tasks"][0]["running"], 0)
        self.assertEqual(resumed.read(key)["tasks"][0]["queued"], 0)
        self.assertEqual(resumed.read(key)["tasks"][0]["groups"][0]["items"][0].get("jobs", []), [])
        self.assertEqual(original, [sha256(p.read_bytes()).hexdigest() for p in self.files])
        self.assertEqual(len(ProjectCatalog(sources(self.files[:1]), self.state).ids()), 1)

    def test_source_collision_preserves_both_inputs(self):
        reply, _ = self.catalog.change("one", dict(action="add_task", project="one", title="Local", revision=0))
        source = self.files[0]
        first = source.read_bytes()
        raw = json.loads(first)
        raw["tasks"][0].update(id=reply["task"], title="Upstream")
        source.write_text(json.dumps(raw))
        saved = self.catalog.path.read_bytes()
        result = self.catalog.read("one")
        self.assertEqual([t["title"] for t in result["tasks"]], ["Upstream"])
        self.assertIn("冲突", result["collection_error"])
        self.assertEqual(json.loads(source.read_bytes()), raw)
        self.assertEqual(saved, self.catalog.path.read_bytes())
        source.write_bytes(first)
        restored = self.catalog.read("one")
        self.assertEqual(restored["tasks"][-1]["title"], "Local")
        self.assertNotIn("collection_error", restored)

    def test_preserve_invalid_ledger_and_source(self):
        self.catalog.change("one", dict(project="one", action="create_project", title="Local", revision=0))
        self.files[1].write_text("{")
        self.assertTrue(self.catalog.index()["projects"][1]["warning"])
        self.assertNotIn("collection_error", self.catalog.read("one"))
        self.catalog.path.write_bytes(b"{")
        with self.assertRaises(OSError):
            self.catalog.change("one", dict(project="one", action="create_project", title="Local", revision=0))
        self.assertEqual(self.catalog.path.read_bytes(), b"{")


class ProjectServiceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.app = Dashboard(sources(), Path(temp.name), 0)
        threading.Thread(target=self.app.serve_forever, kwargs={"poll_interval":0.01}, daemon=True).start()
        self.addCleanup(self.app.server_close)
        self.addCleanup(self.app.shutdown)

    def http(self, path, project="", body=None, status=200, **headers):
        if project:
            headers = {"X-Workweft-Project":project, "X-Workweft-Scope":self.app.view(project).scope, **headers}
        if body is not None:
            headers.setdefault("Origin",self.app.origin)
            headers["Content-Type"] = "application/json"
        conn = http.client.HTTPConnection("127.0.0.1", self.app.server_port, timeout=4)
        try:
            conn.request("POST" if body is not None else "GET",path,json.dumps(body) if body is not None else None,headers)
            res = conn.getresponse()
            raw = res.read()
            self.assertEqual(res.status,status,(path,raw[:80]))
            return json.loads(raw) if "application/json" in res.headers["Content-Type"] else raw.decode()
        finally:
            conn.close()

    def test_isolated_tasks_reports_and_exports(self):
        one, two = "aurora", "workweft-lite"
        self.assertIn(self.app.view(two).scope,self.http("/?project="+two))
        self.assertEqual(self.http("/api/v1/current",two)["tasks"][0]["id"],"ui")
        self.assertEqual(self.http("/api/v1/current",one)["tasks"][0]["id"],"render")
        self.assertEqual(self.http("/api/v1/workweft/board",two)["tasks"][0]["id"],"ui")
        self.assertIn("UI 优化", self.http("/snapshot.md?project="+two))
        self.assertNotIn("镜头渲染", self.http("/snapshot.md?project="+two))
        h = self.http("/api/v1/current",two)["reports"][0]["fingerprint"]
        route = "/api/v1/research/evidence/"+h
        self.assertIn("迁移",self.http(route+"?project="+two))
        self.http(route+"?project="+one,status=404)
        self.http("/?project="+two+"&project="+one,status=400)
        self.http("/?project=unknown",status=404)
        self.http("/api/v1/current",two,status=412,**{"X-Workweft-Scope":self.app.view(one).scope})
        self.assertEqual(self.http("/api/v1/current?project="+two)["project"]["id"],two)
        self.http("/api/v1/current?project="+two,one,status=400)
        self.http("/api/v1/projects",one,dict(project=one,action="create_project",title="stale",revision=0),
                  412,**{"X-Workweft-Collection":"stale"})
        self.assertEqual(len(self.http("/api/v1/projects")["projects"]),2)

    def test_isolated_annotation_board_and_preferences(self):
        first, second = "aurora", "workweft-lite"
        args = dict(id=str(uuid.uuid4()), expected_revision=0, scope="global", title="Memo", route="#projects",
                    body="only first", kind="memo")
        self.http("/api/v1/annotations", first, args)
        self.assertFalse(self.http("/api/v1/annotations", second)["items"])
        board = self.http("/api/v1/observer", first, dict(action="preview_board", prompt="任务进度",
                                                        revision=0, project=first))["board"]
        self.http("/api/v1/observer", first, dict(action="save_board", board=board, revision=0, project=first))
        self.assertFalse(self.http("/api/v1/observer",second)["boards"])
        self.http("/api/v1/workspace", first, dict(revision=0,preferences={"volume:east":"archive"}))
        self.assertEqual(self.http("/api/v1/workspace", first)["preferences"],{"volume:east":"archive"})
        self.assertEqual(self.http("/api/v1/workspace", second)["preferences"],{})

    def test_plan_write_boundaries(self):
        args = dict(project="aurora",action="create_project",title="Test",revision=0)
        self.http("/api/v1/projects","aurora",args,403,Origin="null")
        self.http("/api/v1/projects","",args,412)
        self.http("/api/v1/projects","workweft-lite",args,400)
        self.http("/api/v1/projects","aurora",dict(args,path="/tmp/any"),400)
        self.http("/api/v1/projects","aurora",dict(args,action="execute"),400)
        res = self.http("/api/v1/projects","aurora",args)
        self.http("/api/v1/projects","aurora",args,409)
        self.assertIn(res["project"],self.http("/?project="+res["project"]))
        self.assertEqual(len(self.http("/api/v1/projects")["projects"]),3)
        self.http("/api/v1/projects","aurora",dict(project="aurora",action="select",selected=res["project"]))
        self.assertIn(res["project"],self.http("/"))
        self.http("/plans.json", status=404)
