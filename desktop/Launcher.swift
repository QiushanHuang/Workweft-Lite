import AppKit

@main @MainActor
final class Launcher: NSObject, NSApplicationDelegate {
    static func main() {
        guard let mode = LaunchMode(arguments: CommandLine.arguments) else {
            FileHandle.standardError.write(Data("请使用 --port 1 至 65535 之间的整数。\n".utf8))
            exit(64)
        }
        let app = NSApplication.shared
        let delegate = Launcher(mode: mode)
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    private let mode: LaunchMode
    private var workspace: App?
    private var service: LocalService?
    private var quitting = false

    init(mode: LaunchMode) {
        self.mode = mode
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.activate()
        switch mode {
        case .connect(let port):
            show(Endpoint(connectingTo: port))
        case .bundled:
            let resources = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/service", isDirectory: true)
            let local = LocalService(directory: resources)
            local.onUnexpectedExit = { [weak self] in self?.retry(LaunchFailure.stopped) }
            service = local
            start(local)
        }
    }

    private func start(_ local: LocalService) {
        Task {
            do {
                let endpoint = try await local.start()
                if !quitting { show(endpoint) }
            } catch {
                retry(error)
            }
        }
    }

    private func show(_ endpoint: Endpoint) {
        workspace = App(endpoint: endpoint)
        workspace?.show()
    }

    private func retry(_ error: Error) {
        guard !quitting, let service else { return }
        workspace?.close()
        workspace = nil
        let alert = NSAlert()
        alert.messageText = "无法连接 Workweft 织程 Lite"
        alert.informativeText = error.localizedDescription
        alert.addButton(withTitle: "重试")
        alert.addButton(withTitle: "退出").keyEquivalent = "\u{1b}"
        if alert.runModal() == .alertFirstButtonReturn {
            start(service)
        } else {
            NSApp.terminate(nil)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { workspace?.reopen() }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        service?.stop()
        workspace?.close()
    }
}
