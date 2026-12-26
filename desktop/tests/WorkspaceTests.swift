import AppKit
import WebKit

/// An optional AppKit/WebKit test. It uses its own service and never attaches to an existing desktop.
@main @MainActor
final class WorkspaceTests: NSObject, NSApplicationDelegate {
    struct Failure: Error { let check: String }

    static func main() {
        let app = NSApplication.shared
        let tests = WorkspaceTests()
        app.setActivationPolicy(.accessory)
        app.delegate = tests
        withExtendedLifetime(tests) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        Task {
            let service = LocalService(directory: URL(fileURLWithPath: CommandLine.arguments[1]),
                                       candidates: [URL(fileURLWithPath: CommandLine.arguments[2])])
            do {
                let destination = URL(fileURLWithPath: CommandLine.arguments[1]).deletingLastPathComponent()
                    .appendingPathComponent(UUID().uuidString + ".md")
                defer { try? FileManager.default.removeItem(at: destination) }
                let app = App(endpoint: try await service.start()) { _, _, finish in finish(destination) }
                app.show()
                defer { app.close() }
                try await check(app, destination: destination)
            } catch {
                service.stop()
                FileHandle.standardError.write(Data("Workspace test failed: \(error)\n".utf8))
                exit(1)
            }
            service.stop()
            print("Workspace tests passed")
            NSApp.terminate(nil)
        }
    }

    private func wait(_ check: String, until ready: () async -> Bool) async throws {
        for _ in 0..<160 {
            if await ready() { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        throw Failure(check: check)
    }

    private func js(_ window: WorkspaceWindow, _ expression: String) async -> Bool {
        await withCheckedContinuation { result in
            window.web.evaluateJavaScript(expression) { value, _ in result.resume(returning: value as? Bool == true) }
        }
    }

    private func check(_ app: App, destination: URL) async throws {
        guard let window = NSApp.windows.compactMap({ $0.windowController as? WorkspaceWindow }).first,
              let host = window.window, let bar = NSApp.mainMenu,
              let go = bar.items.compactMap(\.submenu).first(where: { $0.title == "前往" }),
              let view = bar.items.compactMap(\.submenu).first(where: { $0.title == "显示" }) else {
            throw Failure(check: "initial window and menus")
        }
        let routes = go.items.filter { $0.representedObject is String }
        let expected = ["projects", "research", "library", "/", "devices", "history",
                        "agents/chats", "agents", "agents/observer"]
        guard routes.compactMap({ $0.representedObject as? String }) == expected,
              routes.prefix(7).map(\.keyEquivalent) == (1...7).map(String.init) else {
            throw Failure(check: "route order and shortcuts")
        }
        try await wait("project page and native shell") {
            await js(window, "location.hash === '#projects' && document.documentElement.dataset.native === 'mac' && !!window.workweftSplit")
        }
        try await wait("switchable synthetic project directory") {
            await js(window, "document.querySelector('[data-project-select]')?.options.length === 2")
        }
        _ = await js(window, """
        (() => {const s=document.querySelector('[data-project-select]');
         s.value='workweft-lite';s.dispatchEvent(new Event('change',{bubbles:true}));return true})()
        """)
        try await wait("switch the project before exporting") {
            await js(window, "document.querySelector('[data-project-select]')?.value==='workweft-lite' && new URL(document.querySelector('a[download]#markdown').href).searchParams.get('project')==='workweft-lite'")
        }
        window.visit(routes[3])
        try await wait("menu honours the project in this tab") {
            await js(window, "location.hash==='#/' && location.search.includes('project=workweft-lite') && document.querySelector('#markdown')?.search==='?project=workweft-lite'")
        }
        window.visit(routes[0])
        try await wait("scoped Markdown download link") {
            await js(window, "location.hash==='#projects' && document.querySelector('a[download]#markdown')?.search==='?project=workweft-lite'")
        }
        _ = await js(window, "document.querySelector('a[download]#markdown').click();true")
        try await wait("download the selected project's Markdown without replacing the page") {
            guard let body = try? String(contentsOf: destination, encoding: .utf8) else { return false }
            return body.hasPrefix("# Workweft Lite") && !body.contains("Aurora") && window.web.url?.fragment == "projects"
        }
        let original = window.web
        _ = await js(window, """
        window.webkit.messageHandlers.workweft.postMessage({action:'tab',href:location.origin+'/#research'});true
        """)
        try await wait("open a tab through the main-frame bridge") {
            window.tabCount == 2 && window.web.url?.fragment == "research" && !window.web.isLoading
        }
        let second = window.web
        window.previousPage(nil)
        guard window.web === original else { throw Failure(check: "previous tab") }
        window.nextPage(nil)
        window.detachTab(nil)
        try await wait("detach without reloading") { app.destinations(excluding: host).first?.web === second }
        window.mergeWindows(nil)
        window.selectTab(at: 1)
        guard window.tabCount == 2, window.web === second else { throw Failure(check: "merge retains web views") }
        window.closeCurrentTab(nil)
        guard window.tabCount == 1, window.web === original else { throw Failure(check: "close only active tab") }

        for (item, route) in zip(routes, expected) {
            window.visit(item)
            try await wait("visit #\(route)") { window.web.url?.fragment == route && !window.web.isLoading }
        }
        window.visit(routes[0])
        try await wait("restore projects") { window.web.url?.fragment == "projects" && !window.web.isLoading }

        func split(_ action: String) throws {
            guard let item = view.items.first(where: { $0.representedObject as? String == action }),
                  window.validateMenuItem(item) else { throw Failure(check: "menu action \(action)") }
            window.splitPane(item)
        }
        try split("right")
        try await wait("two pane documents without native privileges") {
            await js(window, """
            location.pathname === '/split/' && document.querySelectorAll('iframe').length === 2 &&
            [...document.querySelectorAll('iframe')].every(f=>f.contentWindow.wwPane && !f.contentDocument.documentElement.dataset.native)
            """)
        }
        _ = await js(window, """
        const selector=document.querySelector('.desk-jump select');
        selector.selectedIndex=1;selector.dispatchEvent(new Event('change'));true
        """)
        try await wait("select the second pane") {
            await js(window, "new URLSearchParams(location.hash.slice(1)).get('active')==='2'")
        }
        window.visit(routes[4])
        try await wait("only the active pane changes") {
            await js(window, """
            (()=>{const q=new URLSearchParams(location.hash.slice(1));return q.get('p1')==='projects' && q.get('p2')==='devices'})()
            """)
        }
        try split("focus")
        try await wait("focus pane") { await js(window, "location.hash.includes('focus=1')") }
        try split("equal")
        try await wait("restore all panes") { await js(window, "!location.hash.includes('focus=1')") }
        try split("exit")
        try await wait("exit keeps active route") {
            await js(window, "location.pathname==='/' && location.hash==='#devices'")
        }
    }
}
