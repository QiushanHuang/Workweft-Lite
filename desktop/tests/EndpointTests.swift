import Foundation

@main
struct EndpointTests {
    static func main() {
        precondition(LaunchMode(arguments: ["WorkweftLite", "-psn_0_1"]) == .bundled)
        precondition(LaunchMode(arguments: ["WorkweftLite", "--port", "48765"]) == .connect(48765))
        precondition(LaunchMode(arguments: ["--port=48765"]) == .connect(48765))
        let live = Endpoint(announcement: "http://127.0.0.1:41001/")!
        precondition(live.home.absoluteString == "http://127.0.0.1:41001/#projects")
        let preview = Endpoint(connectingTo: 48765)
        precondition(preview.home.absoluteString == "http://127.0.0.1:48765/#projects")
        precondition(!preview.contains(live.home) && !live.contains(preview.home))
        for invalid in ["", "http://localhost:1234/", "https://127.0.0.1:1234/", "http://127.0.0.1:0/",
                        "http://127.0.0.1:65536/", "http://127.0.0.1:048765/", "http://127.0.0.1:48765",
                        "http://127.0.0.1:48765/#", "http://127.0.0.1:48765/path", "http://127.0.0.1:48765@evil.invalid/"] {
            precondition(Endpoint(announcement: invalid) == nil)
        }
        for args in [["--port"], ["--port="], ["--port", "0"], ["--port", "65536"],
                     ["--port", "http://example.com/"], ["--port=48765", "--port", "41001"],
                     ["--host", "example.com"], ["--port", "41001@host"]] {
            precondition(LaunchMode(arguments: args) == nil)
        }
        for path in ["/#research", "/api/v1/research/evidence/id/download", "/#library",
                     "/#devices", "/api/v1/library/source/报告.html?case=a"] {
            precondition(live.contains(URL(string: live.origin + path)))
        }
        for candidate in ["http://127.0.0.1:41001.example.com", "http://127.0.0.1:41001@foo.com",
                          "http://127.0.0.1.example.org:41001/", "http://user@127.0.0.1:41001/",
                          "http://localhost:41001", "https://127.0.0.1:41001", "http://127.0.0.1",
                          "file:///tmp/a", "data:text/html,hello", "javascript:alert(1)",
                          "blob:http://127.0.0.1:48765/uuid", "blob:https://example.com/uuid"] {
            let url = URL(string: candidate)
            precondition(!live.contains(url) && !live.allowsDownload(url, fromSubframe: true))
        }
        let review = URL(string: "blob:\(live.origin)/uuid")
        let report = URL(string: "blob:null/uuid")
        precondition(!live.contains(review) && live.allowsDownload(review, fromSubframe: false))
        precondition(!live.contains(report) && !live.allowsDownload(report, fromSubframe: false))
        precondition(live.allowsDownload(report, fromSubframe: true))
        precondition(live.isSubdocument(URL(string: "about:srcdoc")))
        precondition(!live.isSubdocument(URL(string: "about:config")))

        let evidence = URL(string: live.origin + "/api/v1/research/evidence/abc")!
        func command(_ body: Any, main: Bool = true, document: URL? = nil,
                     source: URL? = nil, current: URL? = nil) -> (WindowAction, URL)? {
            live.windowCommand(body, mainFrame: main, document: document ?? live.home,
                               source: source ?? live.home, current: current ?? live.home)
        }
        for path in ["/split/#p1=projects", "/#projects", "/#research", "/#library", "/#/", "/#devices",
                     "/#history", "/#agents", "/#agents/chats", "/#agents/observer"] {
            let dest = URL(string: live.origin + path)!
            for action: WindowAction in [.tab, .window, .merge, .detach] {
                let body = ["action":action.rawValue, "href":dest.absoluteString]
                let result = command(body, source: dest, current: dest)
                precondition(result?.0 == action && result?.1 == dest)
                precondition(command(body, main: false) == nil)
                // A history edit must not turn a previously loaded report into a trusted app page.
                precondition(command(body, document: evidence, source: dest, current: dest) == nil)
                precondition(command(body, source: evidence) == nil)
                precondition(command(body, current: evidence) == nil)
                precondition(command(body, source: preview.home) == nil)
            }
        }
        for target in [live.origin + "/pane/?slot=1#projects", evidence.absoluteString, preview.home.absoluteString, "/#research", "javascript:noop",
                       live.origin + "/%2F#x", live.origin + "/reports/../", "http://user@127.0.0.1:41001/",
                       "file:///tmp/example.html", "https://example.org", "about:srcdoc",
                       live.origin + "/#" + String(repeating: "x", count: 8192)] {
            precondition(command(["action":"tab", "href":target]) == nil)
        }
        precondition(command(["action":"delete", "href":live.home.absoluteString]) == nil)
        precondition(command(["action":"window", "href":1] as [String: Any]) == nil)
        precondition(command(["action":"tab", "href":live.home.absoluteString, "extra":"ignored"]) == nil)
        let title = "项目 · Workweft 织程 lite"
        precondition(live.windowTitle(title, url: live.home) == "项目")
        precondition(preview.windowTitle(title, url: preview.home) == "项目 · 本地端口 48765")
        precondition(live.windowTitle("任务总览 · Workweft 织程 Lite", url: live.home) == "任务总览")
        precondition(live.windowTitle(title, url: URL(string: live.origin + "/#agents/chats")!) == "项目对话")
        precondition(live.windowTitle(title, url: URL(string: live.origin + "/#agents/observer")!) == "Agent 观察")
        precondition(command(["action":"tab", "href":live.origin + "/reports/"]) == nil)
        print("Endpoint tests passed")
    }
}
