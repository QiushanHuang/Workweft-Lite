"""Local-only Workweft Lite. Run 'python3 task_monitor.py --help'."""
import argparse
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sys
import threading
from urllib.parse import parse_qs, urlencode, urlsplit
import webbrowser

ROOT = Path(__file__).resolve().parent
if __name__ == "__main__":
    # Desktop launch uses Python's isolated mode with no third-party imports.
    sys.path.insert(0, str(ROOT))

from annotation_bridge import BRIDGE_SOURCE
from annotations import AnnotationStore
from dashboard import Boards, atomic_write, board_summary, markdown, reader, research_summary
from projects import ProjectCatalog, sources
from snapshots import identifier, unique
from workspace_prefs import WorkspacePreferences, canonical_json

VERSION = "1.5.0"
HTTP_TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
              ".js": "text/javascript; charset=utf-8", ".png": "image/png",
              ".json": "application/json; charset=utf-8"}
DEFAULT_STATE = Path.home() / ".local" / "state" / "workweft-lite"


def fingerprint(body):
    return '"' + sha256(body).hexdigest() + '"'


def static_assets():
    assets = {}
    for path in (ROOT / "desktop-resources.txt").read_text(encoding="utf-8").splitlines():
        if not re.fullmatch(r"web/[A-Za-z0-9_-]+\.(?:js|css|html|png|json)", path):
            continue
        file = ROOT / path
        if file.is_symlink() or (ROOT / "web").is_symlink():
            raise ValueError("Linked web assets are not supported")
        body = file.read_bytes()
        assets["/" + file.name] = (body, HTTP_TYPES[file.suffix], fingerprint(body))
    assets["/pane/"] = assets["/"] = assets.pop("/index.html")
    assets["/split/"] = assets.pop("/split.html")
    return assets


class ProjectView:
    """Per-project stores and response cache, preserving 1.4 state paths."""
    def __init__(self, state, mode, project_id):
        self.serial_lock = threading.Lock()
        self.serial_data = self.serial_result = None
        project_dir = Path(state) / (mode + "-" + sha256(project_id.encode()).hexdigest()[:24])
        self.scope = sha256(os.fsencode(project_dir.resolve())).hexdigest()[:24]
        if project_dir.is_symlink():
            raise OSError("Linked project stores are not supported")
        project_dir.mkdir(mode=0o700, exist_ok=True, parents=True)
        self.workspace = WorkspacePreferences(project_dir, atomic_write)
        self.notes = AnnotationStore(project_dir)
        self.boards = Boards(project_dir)

    def current(self, data):
        with self.serial_lock:
            if self.serial_data is not data:
                body = canonical_json(data).encode()
                self.serial_result = body, fingerprint(body)
                self.serial_data = data
            return self.serial_result


class Dashboard(ThreadingHTTPServer):
    request_queue_size = 32

    def __init__(self, source, state=DEFAULT_STATE, port=8765, project=None):
        inputs = source if isinstance(source, list) else [source]
        self.catalog = ProjectCatalog(inputs, state, project)
        self.state = Path(state)
        self.collection = sha256(os.fsencode(self.catalog.path.parent.resolve())).hexdigest()[:24]
        self.assets = static_assets()
        self.views = {}
        self.views_lock = threading.Lock()
        default = self.view(self.catalog.default)
        self.scope, self.workspace = default.scope, default.workspace
        super().__init__(("127.0.0.1", port), Handler)
        self.host = "127.0.0.1:" + str(self.server_port)
        self.origin = "http://" + self.host

    def view(self, key):
        with self.views_lock:
            if key not in self.views:
                self.views[key] = ProjectView(self.state, self.catalog.origin(key), key)
            return self.views[key]

    def notify_catalog(self):
        with self.views_lock:
            for view in self.views.values():
                view.workspace.notify("/api/v1/projects")


class Handler(BaseHTTPRequestHandler):
    server_version = "WorkweftLite/" + VERSION
    sys_version = ""
    timeout = 25

    def log_message(self, *args):
        # Do not put query strings, annotation IDs or conversation titles in logs.
        pass

    def send(self, status, body, content_type="text/plain; charset=utf-8", *, etag=None,
             frame=False, reading=False, download=False):
        if etag and self.command != "POST" and status == 200 and self.headers.get("If-None-Match") == etag:
            status, body = 304, b""
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        if status not in (204, 304):
            self.send_header("Content-Length", str(len(body)))
        if etag:
            self.send_header("ETag", etag)
        self.send_header("Cache-Control", "private, no-cache" if etag and not reading else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        policy = ("default-src 'none'; base-uri 'none'; form-action 'none'; "
                  "style-src 'self' 'unsafe-inline'; img-src 'self' data:; ")
        policy += "frame-ancestors 'self'; " if frame else "frame-ancestors 'none'; "
        if reading:
            policy += "sandbox allow-scripts; script-src " + BRIDGE_SOURCE
        else:
            policy += "script-src 'self'; connect-src 'self'; frame-src 'self'"
        self.send_header("Content-Security-Policy", policy)
        if download:
            self.send_header("Content-Disposition", 'attachment; filename="workweft-snapshot.md"')
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def send_json(self, data, status=200):
        self.send(status, canonical_json(data).encode(), HTTP_TYPES[".json"])

    def failure(self, message, code=400):
        return self.send_json({"error": message}, code)

    def do_GET(self):
        try:
            self.dispatch()
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except (ValueError, TypeError, RecursionError, OverflowError):
            self.failure("请求内容或参数无效")
        except OSError:
            self.failure("本机存储暂不可用", 503)

    do_HEAD = do_GET
    do_POST = do_GET

    def action(self):
        lengths = self.headers.get_all("Content-Length", [])
        if (len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,6}", lengths[0])
                or int(lengths[0]) > 65536 or self.headers.get_content_type() != "application/json"):
            raise ValueError("Expected small JSON action")
        raw = self.rfile.read(int(lengths[0]))
        if len(raw) != int(lengths[0]):
            raise ValueError("Incomplete action")
        return json.loads(raw.decode(), object_pairs_hook=unique)

    def dispatch(self):
        app = self.server
        post = self.command == "POST"
        if (self.headers.get_all("Host") != [app.host] or "Transfer-Encoding" in self.headers
                or self.headers.get("Sec-Fetch-Site") in ("same-site", "cross-site")
                or ((post or "Origin" in self.headers) and self.headers.get_all("Origin") != [app.origin])):
            return self.failure("请从本机同源页面访问", 403)
        url = urlsplit(self.path)
        path = url.path
        if url.scheme or url.netloc or url.fragment or len(self.path) > 8192:
            return self.failure("无效地址")
        if post and path not in ("/api/v1/refresh", "/api/v1/workspace", "/api/v1/annotations", "/api/v1/observer", "/api/v1/projects"):
            return self.failure("不支持该操作", 405)
        shell = path in ("/", "/pane/", "/split/")
        catalog = app.catalog
        ids = self.headers.get_all("X-Workweft-Project", [])
        if not post and url.query:
            params = parse_qs(url.query, keep_blank_values=True, max_num_fields=16)
            selected = params.pop("project", [])
            if selected:
                if len(selected) > 1 or (ids and selected != ids):
                    return self.failure("请指定一个项目")
                ids = selected
                url = url._replace(query=urlencode(params, doseq=True))
        if len(ids) > 1:
            return self.failure("请指定一个项目")
        collection = self.headers.get_all("X-Workweft-Collection", [])
        if collection and collection != [app.collection]:
            return self.failure("本机项目清单已切换，请重新加载页面再操作", 412)
        key = identifier(ids[0]) if ids else catalog.initial() if shell else catalog.default
        if key not in catalog.inputs and key not in catalog.ids():
            if shell:
                body = ('<!doctype html><meta charset="utf-8"><title>未找到项目</title>'
                        '<p>当前清单没有这个项目，请确认启动的输入文件。</p><a href="/#projects">返回项目看板</a>')
                return self.send(404, body.encode(), HTTP_TYPES[".html"], frame=path == "/pane/")
            return self.failure("未找到指定项目，请返回项目看板", 404)
        view = app.view(key)
        self.workspace = view.workspace
        scope = self.headers.get_all("X-Workweft-Scope", [])
        writes = post and path != "/api/v1/refresh"
        if (writes or scope) and scope != [view.scope]:
            return self.failure("本机项目已切换，请重新加载页面再操作", 412)
        if path in app.assets:
            body, kind, tag = app.assets[path]
            if shell:
                meta = (f'<meta name="ww-scope" content="{view.scope}">'
                        f'<meta name="ww-project" content="{key}">'
                        f'<meta name="ww-collection" content="{app.collection}">').encode()
                body = body.replace(b"<head>", b"<head>" + meta, 1)
                tag = fingerprint(body)
            return self.send(200, body, kind, etag=tag, frame=path == "/pane/")
        if path == "/api/v1/health":
            return self.send_json(dict(version=VERSION, source=catalog.origin(key)))
        if path in ("/api/v1/workspace", "/api/v1/annotations"):
            if self.command == "HEAD":
                return self.failure("请使用 GET", 405)
            store = view.workspace if path.endswith("workspace") else view.notes
            return store.serve(self, url)
        if post and url.query:
            return self.failure("不支持写入查询参数")
        if path == "/api/v1/projects":
            if not post:
                return self.send_json(dict(catalog.index(), current=key))
            action = self.action()
            try:
                result, status = catalog.change(key, action)
            except ValueError as exc:
                return self.failure(str(exc))
            if status == 200 and action["action"] != "select":
                app.notify_catalog()
            return self.send_json(result, status)
        data = catalog.read(key, force=post and path == "/api/v1/refresh")
        if path == "/api/v1/current" or (post and path == "/api/v1/refresh"):
            body, tag = view.current(data)
            return self.send(200, body, HTTP_TYPES[".json"], etag=tag)
        if path == "/api/v1/research":
            return self.send_json(research_summary(data))
        if path == "/api/v1/workweft/board":
            return self.send_json(board_summary(data))
        if path == "/snapshot.md":
            return self.send(200, markdown(data), "text/markdown; charset=utf-8", download=True)
        if path == "/api/v1/observer":
            if not post:
                return self.send_json(view.boards.read(data))
            action = self.action()
            try:
                result, status = view.boards.change(data, action)
            except ValueError as exc:
                return self.failure(str(exc))
            if status == 200 and action.get("action") != "preview_board":
                view.workspace.notify(path)
            return self.send_json(result, status)
        match = re.fullmatch(r"/api/v1/research/evidence/([a-f0-9]{24})", path)
        if match:
            for report in data["reports"]:
                if match[1] == report["fingerprint"]:
                    prefs = parse_qs(url.query, max_num_fields=3)
                    body = reader(report, prefs.get("size", ["normal"])[0], prefs.get("width", ["standard"])[0])
                    return self.send(200, body, HTTP_TYPES[".html"], frame=True, reading=True)
            return self.failure("报告版本已更新，请刷新页面", 404)
        return self.failure("未找到此页面", 404)


def watch_parent(server, pid):
    # A forced quit may bypass the macOS termination callback.
    wait = threading.Event()
    while os.getppid() == pid:
        wait.wait(2)
    server.shutdown()


def main(argv=None):
    parser = argparse.ArgumentParser(description="Workweft Lite · local project dashboards")
    parser.add_argument("--version", action="version", version=VERSION)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("serve", "tui", "validate", "snapshot"):
        cmd = commands.add_parser(name)
        cmd.add_argument("--input", type=Path, action="append", help="v1 JSON file, repeat per project (default: two demos)")
        cmd.add_argument("--project", help="project ID (default: first input)")
        cmd.add_argument("--state", type=Path, default=DEFAULT_STATE if name == "serve" else None,
                         help="local state directory, opt into local plans for read commands")
        if name == "serve":
            cmd.add_argument("--port", type=int, default=0, help="loopback port, 0 chooses a free port")
            cmd.add_argument("--open", action="store_true", help="open the local page in a browser")
        if name == "tui":
            cmd.add_argument("--interval", default="20s")
            cmd.add_argument("--once", action="store_true")
            cmd.add_argument("--device")
    args = parser.parse_args(argv)
    try:
        inputs = sources(args.input)
        catalog = ProjectCatalog(inputs, args.state, args.project)
        if args.command == "validate":
            for key in [args.project] if args.project else catalog.ids():
                data = catalog.read(key)
                print(f'OK · {key} · {len(data["tasks"])} tasks · {len(data["devices"])} devices')
        elif args.command == "snapshot":
            sys.stdout.buffer.write(markdown(catalog.read()))
        elif args.command == "tui":
            import monitor_tui
            return monitor_tui.run(lambda force: catalog.read(force=force), monitor_tui.parse_interval(args.interval), args.once, args.device)
        else:
            if not 0 <= args.port <= 65535:
                parser.error("port must be 0–65535")
            with Dashboard(inputs, args.state, args.port, args.project) as server:
                print(server.origin + "/", flush=True)
                if pid := os.environ.get("WORKWEFT_LITE_PARENT_PID"):
                    threading.Thread(target=watch_parent, args=(server, int(pid)), daemon=True).start()
                if args.open:
                    webbrowser.open(server.origin + "/")
                server.serve_forever()
    except KeyboardInterrupt:
        return 130
    except (ValueError, OSError, ImportError) as exc:
        parser.exit(1, f"Workweft Lite: {exc}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
