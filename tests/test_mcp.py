"""Optional protocol check. A real client starts a fresh stdio subprocess."""
import importlib.util
import json
from pathlib import Path
import sys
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
            self.assertEqual({t.name for t in tools}, {"get_dashboard", "get_task", "get_device", "read_report"})
            self.assertTrue(all(t.annotations.readOnlyHint and not t.annotations.openWorldHint for t in tools))
            resources = (await client.list_resources()).resources
            data = json.loads((await client.read_resource(resources[0].uri)).contents[0].text)
            self.assertTrue(data["demo"])
            self.assertNotIn("conversations", data)
            for name, kwargs, field in [
                ("get_dashboard", {}, "tasks"),
                ("get_task", {"task_id": "render"}, "groups"),
                ("get_task", {"task_id": "render", "group_id": "scene-0", "limit": 2}, "items"),
                ("get_device", {"device_id": "east"}, "device"),
                ("read_report", {"report_id": "review", "limit": 50}, "text"),
            ]:
                result = await client.call_tool(name, kwargs)
                self.assertFalse(result.isError)
                obj = json.loads(result.content[0].text)
                self.assertTrue(obj[field])
                if field == "items":
                    self.assertEqual(len(obj[field]), 2)
                if field == "text":
                    self.assertEqual(len(obj[field]), 50)
            self.assertTrue((await client.call_tool("read_report", {"report_id": "../other"})).isError)
