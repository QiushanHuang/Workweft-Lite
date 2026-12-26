"""Optional protocol check. A real client starts a fresh stdio subprocess."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest


@unittest.skipUnless(importlib.util.find_spec("mcp"), "optional MCP SDK is not installed")
class StdioTests(unittest.IsolatedAsyncioTestCase):
    async def test_protocol(self):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        file = Path(__file__).resolve().parents[1] / "workweft_mcp.py"
        params = StdioServerParameters(command=sys.executable, args=["-B", str(file)])
        async with stdio_client(params) as io, ClientSession(*io) as client:
            init = await client.initialize()
            self.assertEqual(init.serverInfo.name, "Workweft Lite")
            tools = (await client.list_tools()).tools
            self.assertEqual({t.name for t in tools}, {"list_projects", "get_dashboard", "get_task", "get_device", "read_report"})
            self.assertTrue(all(t.annotations.readOnlyHint and not t.annotations.openWorldHint for t in tools))
            resources = (await client.list_resources()).resources
            uris = {str(r.uri):r.uri for r in resources}
            self.assertEqual(set(uris), {"workweft://dashboard", "workweft://projects", "workweft://handoff"})
            data = json.loads((await client.read_resource(uris["workweft://dashboard"])).contents[0].text)
            projects = json.loads((await client.read_resource(uris["workweft://projects"])).contents[0].text)
            self.assertEqual([p["id"] for p in projects["projects"]], ["aurora", "workweft-lite"])
            self.assertIn("project_id", (await client.read_resource(uris["workweft://handoff"])).contents[0].text)
            self.assertEqual(projects, json.loads((await client.call_tool("list_projects", {})).content[0].text))
            self.assertTrue((await client.call_tool("get_dashboard", {})).isError)
            self.assertTrue((await client.call_tool("get_dashboard", {"project_id": "../bad"})).isError)
            self.assertTrue((await client.call_tool("get_task", {"project_id":"workweft-lite", "task_id":"render"})).isError)
            report = await client.call_tool("read_report", {"project_id":"workweft-lite", "report_id":"review"})
            self.assertIn("界面与迁移", json.loads(report.content[0].text)["title"])
            self.assertTrue(data["demo"])
            self.assertNotIn("conversations", data)
            for name, kwargs, field in [
                ("get_dashboard", {}, "tasks"),
                ("get_task", {"task_id": "render"}, "groups"),
                ("get_task", {"task_id": "render", "group_id": "scene-0", "limit": 2}, "items"),
                ("get_device", {"device_id": "east"}, "device"),
                ("read_report", {"report_id": "review", "limit": 50}, "text"),
            ]:
                result = await client.call_tool(name, dict(kwargs, project_id="aurora"))
                self.assertFalse(result.isError)
                obj = json.loads(result.content[0].text)
                self.assertTrue(obj[field])
                self.assertEqual(obj["project_id"], "aurora")
                if field == "device":
                    volumes = obj["device"]["telemetry"]["storage_volumes"]
                    self.assertEqual(len(volumes), 2)
                    self.assertNotIn("path", volumes[0])
                if field == "items":
                    self.assertEqual(len(obj[field]), 2)
                if field == "text":
                    self.assertEqual(len(obj[field]), 50)
            self.assertTrue((await client.call_tool("read_report", {"project_id":"aurora", "report_id": "../other"})).isError)

    async def test_read_local_plans_without_mutating_state(self):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client
        from projects import ProjectCatalog, sources
        from snapshots import DEMO

        script = DEMO.parents[1] / "workweft_mcp.py"
        file = DEMO.with_name("minimal.json")
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder)
            catalog = ProjectCatalog(sources([file]), state)
            created, _ = catalog.change("example", dict(action="create_project", project="example",
                                                        title="Local only", revision=0))
            project = created["project"]
            task, _ = catalog.change(project, dict(action="add_task", project=project,
                                                   title="A local test", target=8, revision=1))

            def fingerprint():
                return {p: (p.stat().st_mtime_ns, p.read_bytes()) for p in state.rglob("*") if p.is_file()}

            original = fingerprint()
            for use_state in (False, True):
                args = ["-B", str(script), "--input", str(file)]
                if use_state:
                    args.extend(("--state", str(state)))
                params = StdioServerParameters(command=sys.executable, args=args)
                async with stdio_client(params) as io, ClientSession(*io) as client:
                    await client.initialize()
                    result = await client.call_tool("get_dashboard", {})
                    # Legacy ID-less calls are unambiguous for a single input.
                    self.assertEqual(result.isError, use_state)
                    result = await client.call_tool("get_task", dict(project_id=project,
                                                                   task_id=task["task"], group_id="plan"))
                    self.assertEqual(result.isError, not use_state)
                    if use_state:
                        payload = json.loads(result.content[0].text)
                        self.assertTrue(payload["local_plan"])
                        self.assertEqual(payload["source"], "local")
                        self.assertEqual(payload["items"][0]["target"], 8)
                        self.assertEqual(payload["items"][0]["job_count"], 0)
            self.assertEqual(original, fingerprint())
