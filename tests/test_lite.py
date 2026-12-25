import http.client
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
import uuid

from dashboard import markdown, reader
from monitor_tui import View, make_page, parse_interval, plain
from snapshots import DEMO, SnapshotSource, normalize
from task_monitor import Dashboard

ROOT = DEMO.parents[1]
MINIMAL = DEMO.with_name("minimal.json")


def fixture():
    return json.loads(MINIMAL.read_bytes())


class InputTests(unittest.TestCase):
    def test_demo_matches_generator(self):
        output = subprocess.check_output([sys.executable, "-I", "-X", "utf8", "-B", DEMO.with_name("make_demo.py")])
        self.assertEqual(output, DEMO.read_bytes())
        data = SnapshotSource().read()
        self.assertEqual(data["project"]["counts"], dict(present=1934, missing=557, running=29))
        self.assertTrue(data["demo"])
        self.assertFalse(SnapshotSource(MINIMAL).read()["demo"])

    def test_disjoint_counts(self):
        for key, value in (("running", 3), ("done", 6), ("done", True), ("done", -2), ("queued", 1.4)):
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                data = fixture()
                data["tasks"][0]["groups"][0]["items"][0][key] = value
                normalize(data)

    def test_reject_unknown_fields_or_duplicate_keys(self):
        with self.assertRaises(ValueError):
            normalize({**fixture(), "extra": "not in schema"})
        with tempfile.TemporaryDirectory() as temp:
            p = Path(temp) / "input.json"
            p.write_text('{"schema_version":1,"schema_version":2}')
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                SnapshotSource(p)

    def test_reject_bad_references(self):
        data = fixture()
        data["agents"] = [dict(id="a", title="Agent", status="idle", parent_id="a")]
        with self.assertRaisesRegex(ValueError, "Cyclic"):
            normalize(data)
        data = fixture()
        data["questions"] = [dict(id="q", title="Q", status="open", report_id="missing")]
        with self.assertRaisesRegex(ValueError, "Unknown report"):
            normalize(data)

    def test_no_unused_axes(self):
        data = fixture()
        data["tasks"][0]["groups"][0]["rows"] = [{"extra": "unused"}]
        with self.assertRaisesRegex(ValueError, "axes"):
            normalize(data)

    def test_unique_coordinates(self):
        data = json.loads(DEMO.read_bytes())
        items = data["tasks"][0]["groups"][0]["items"]
        items[1]["column"] = items[0]["column"]
        with self.assertRaisesRegex(ValueError, "coordinate"):
            normalize(data)

    def test_reload_retains_evidence(self):
        with tempfile.TemporaryDirectory() as temp:
            p = Path(temp) / "in.json"
            p.write_bytes(MINIMAL.read_bytes())
            source = SnapshotSource(p)
            first = source.read()
            self.assertIs(first, source.read())
            p.write_text("{")
            self.assertEqual(source.read()["captured_at"], first["captured_at"])
            self.assertIn("collection_error", source.read())
            p.write_bytes(DEMO.read_bytes())
            self.assertEqual(source.read()["project"]["id"], "example")
            new = fixture()
            new["tasks"][0]["groups"][0]["items"][0]["done"] = 4
            p.write_text(json.dumps(new))
            self.assertEqual(source.read()["tasks"][0]["done"], 4)
            self.assertNotIn("collection_error", source.read())

    def test_queue_counts(self):
        data = SnapshotSource().read()
        for d in data["devices"][:3]:
            self.assertEqual(d["running_jobs"], len(d["jobs"]))
            for j in d["jobs"]:
                self.assertEqual(j["device"], d["id"])
                self.assertIn(j["task_id"], [t["id"] for t in data["tasks"]])
        data = json.loads(DEMO.read_bytes())
        data["devices"][1]["running_jobs"] = 0
        with self.assertRaisesRegex(ValueError, "More jobs"):
            normalize(data)

    def test_sanitized_rendering(self):
        sample = "<em>unsafe</em>\n## <script>alert(0)</script>"
        rendered = reader(dict(title=sample, body=sample)).decode()
        self.assertNotIn("<em>unsafe", rendered)
        self.assertIn("&lt;script&gt;", rendered)
        self.assertEqual(rendered.count('<script id="ww-notes-bridge">'), 1)

    def test_terminal_views(self):
        data = SnapshotSource().read()
        self.assertIn("1027/1440", plain(data))
        self.assertIn("66.0%", plain(data, "east"))
        self.assertIn("镜头渲染", markdown(data).decode())
        for path in [("home",), ("devices",), ("group","render","scene-0"), ("device","east"),
                     ("device","pool"), ("cell","render","scene-0","s0-A03")]:
            page = make_page(data, View(path), 100)
            self.assertTrue(page.lines, path)
        for raw, seconds in [("5s",5), ("10min",600), ("1h",3600), ("关闭",0)]:
            self.assertEqual(parse_interval(raw), seconds)
        with self.assertRaises(ValueError):
            parse_interval("25h")

    def test_cli_path_relative_to_caller(self):
        with tempfile.TemporaryDirectory() as temp:
            (Path(temp) / "sample.json").write_bytes(MINIMAL.read_bytes())
            output = subprocess.check_output([ROOT / "task-monitor", "validate", "--input", "sample.json"], cwd=temp)
            self.assertIn(b"example", output)


class ServiceTests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.state = Path(d.name)
        self.server = Dashboard(SnapshotSource(), self.state, 0)
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def http(self, path, obj=None, headers=None, expect=200, method=None):
        method = method or ("POST" if obj is not None else "GET")
        h = {"Origin": self.server.origin, "Content-Type": "application/json"} if obj is not None else {}
        if obj is not None:
            h["X-Workweft-Scope"] = self.server.scope
        h.update(headers or {})
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        try:
            conn.request(method, path, None if obj is None else json.dumps(obj), h)
            res = conn.getresponse()
            body = res.read()
            self.assertEqual(res.status, expect, (path, body[:80]))
            return res.headers, body
        finally:
            conn.close()

    def api(self, path, *args, **kw):
        return json.loads(self.http("/api/v1/"+path, *args, **kw)[1])

    def test_allowlist(self):
        for name in ("/", "/pane/", "/split/", "/app.js", "/workspace-catalog.json", "/workweft-logo.png"):
            self.assertTrue(self.http(name)[1])
        for path in ("/task_monitor.py","/examples/demo.json","/desktop-resources.txt","/state/annotations.sqlite3","/unknown"):
            self.http(path, expect=404)

    def test_local_boundary(self):
        self.http("/", headers={"Host":"example.invalid"}, expect=403)
        self.http("/api/v1/annotations", headers={"Sec-Fetch-Site":"cross-site"}, expect=403)
        self.api("workspace", {}, headers={"Origin":"null"}, expect=403)
        self.http("/api/v1/refresh", method="POST", expect=403)
        self.api("current", {}, expect=405)

    def test_project_isolation(self):
        for shell in ("/", "/pane/", "/split/"):
            self.assertIn(self.server.scope.encode(), self.http(shell)[1])
        copy = self.state / "copy.json"
        copy.write_bytes(DEMO.read_bytes())
        with Dashboard(SnapshotSource(copy), self.state, 0) as other:
            self.assertNotEqual(other.scope, self.server.scope)
            for target in ("observer", "annotations", "workspace"):
                self.api(target, {}, headers={"X-Workweft-Scope": other.scope}, expect=412)

    def test_etags_and_export(self):
        header, content = self.http("/api/v1/current")
        self.assertTrue(header["ETag"])
        _, same = self.http("/api/v1/current", headers={"If-None-Match":header["ETag"]}, expect=304)
        self.assertEqual(same, b"")
        self.assertEqual(self.api("refresh", {}), json.loads(content))
        headers, body = self.http("/snapshot.md")
        self.assertIn("attachment", headers["Content-Disposition"])
        self.assertIn("Synthetic demo", body.decode())

    def test_reader_policy(self):
        report = self.api("current")["reports"][0]
        h, body = self.http("/api/v1/research/evidence/"+report["fingerprint"])
        self.assertIn("sandbox allow-scripts", h["Content-Security-Policy"])
        self.assertNotIn("allow-same-origin", h["Content-Security-Policy"])
        self.assertIn("script-src 'sha256-", h["Content-Security-Policy"])
        self.assertIn(report["title"], body.decode())

    def test_workspace_conflicts(self):
        draft = dict(revision=0, preferences={"density":"standard"})
        self.assertEqual(self.api("workspace", draft)["revision"], 1)
        self.api("workspace", draft, expect=409)
        self.assertEqual(self.api("workspace")["preferences"], draft["preferences"])
        self.http("/api/v1/workspace?since=1", expect=204)

    def test_boards(self):
        def change(action, revision=0, expect=200, **kw):
            return self.api("observer", dict(project="aurora", action=action, revision=revision, **kw), expect=expect)
        preview = change("preview_board", prompt="任务进度，设备负载")["board"]
        self.assertEqual([c["kind"] for c in preview["cards"]], ["tasks", "resources"])
        self.assertEqual(self.api("observer")["boards"], [])
        self.assertEqual(change("save_board", board=preview)["revision"], 1)
        change("delete_board", id=preview["id"], expect=409)
        self.assertEqual(self.api("observer")["boards"], [preview])
        self.assertFalse(change("delete_board", revision=1, id=preview["id"])["boards"])
        change("preview_board", revision=2, prompt="unsupported action", expect=400)

    def test_annotations(self):
        key = str(uuid.uuid4())
        args = dict(id=key, expected_revision=0, scope="global", title="Demo", route="#projects", body="test", kind="memo")
        before = self.server.workspace.notes
        result = self.api("annotations", args)
        self.assertEqual(result["item"]["revision"], 1)
        self.assertGreater(self.server.workspace.notes, before)
        self.assertFalse(self.api("annotations", args)["changed"])
        self.api("annotations", {**args, "body":"stale"}, expect=409)
        for i, deleted in enumerate((True, False), start=1):
            self.api("annotations", dict(id=key, expected_revision=i, deleted=deleted))
        self.assertEqual(self.api("annotations?id="+key)["item"]["body"], "test")
        self.http("/api/v1/annotations?since=3", expect=204)


if __name__ == "__main__":
    unittest.main()
