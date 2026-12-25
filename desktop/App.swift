import AppKit
import WebKit

/// Owns the windows and tabs of a single, validated loopback endpoint.
@MainActor
final class App: NSObject, NSMenuDelegate {
    let dataStore = WKWebsiteDataStore.nonPersistent()
    let endpoint: Endpoint
    let downloads: Downloads
    private var windows: [ObjectIdentifier: WorkspaceWindow] = [:]
    private var tabShortcut: Any?

    init(endpoint: Endpoint, pick: @escaping Downloads.DestinationPicker = Downloads.savePanel) {
        self.endpoint = endpoint
        downloads = Downloads(endpoint: endpoint, pick: pick)
    }

    func show() {
        NSWindow.allowsAutomaticWindowTabbing = false
        setupMenu()
        // Handle Control-Tab before an embedded document processes keyboard focus.
        tabShortcut = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            let flags = event.modifierFlags.intersection([.command, .option, .control, .shift])
            guard event.keyCode == 48, flags == [.control] || flags == [.control, .shift],
                  let controller = NSApp.keyWindow?.windowController as? WorkspaceWindow,
                  controller.window?.attachedSheet == nil, controller.tabCount > 1 else { return event }
            controller.cycle(by: flags.contains(.shift) ? -1 : 1)
            return nil
        }
        newWindow(nil)
        NSApp.activate()
    }

    func reopen() { newWindow(nil) }

    func close() {
        if let tabShortcut { NSEvent.removeMonitor(tabShortcut) }
        downloads.cancelAll()
        for controller in Array(windows.values) { controller.close() }
    }

    @objc private func newWindow(_ sender: Any?) {
        makeWindow().open(endpoint.home)
    }

    func makeWindow(configuration: WKWebViewConfiguration? = nil, asTabOf parent: NSWindow? = nil,
                    moving page: WorkspacePage? = nil) -> WorkspaceWindow {
        let page = page ?? WorkspacePage(app: self, configuration: configuration ?? WorkspacePage.configuration(for: endpoint, dataStore: dataStore))
        if let controller = parent?.windowController as? WorkspaceWindow {
            controller.addTab(page)
            return controller
        }
        let last = NSApp.keyWindow
        let controller = WorkspaceWindow(app: self, initial: page)
        windows[ObjectIdentifier(controller)] = controller
        if let last {
            _ = controller.window?.cascadeTopLeft(from: NSPoint(x: last.frame.minX + 22, y: last.frame.maxY - 22))
        }
        controller.showWindow(nil)
        return controller
    }

    func destinations(excluding source: NSWindow) -> [WorkspaceWindow] {
        NSApp.orderedWindows.compactMap { target in
            guard target !== source, target.isVisible, target.attachedSheet == nil else { return nil }
            return target.windowController as? WorkspaceWindow
        }
    }

    func forget(_ controller: WorkspaceWindow) {
        windows.removeValue(forKey: ObjectIdentifier(controller))
    }

    // Build on demand so closed windows are never retained by the menu.
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        guard let source = NSApp.mainWindow, source.windowController is WorkspaceWindow else { return }
        for controller in destinations(excluding: source) {
            guard let target = controller.window else { continue }
            let count = controller.tabCount
            let title = "\(menu.items.count + 1). " + target.title + (count > 1 ? "（\(count) 个标签页）" : "")
            let item = menu.addItem(withTitle: title, action: #selector(WorkspaceWindow.moveTab(_:)), keyEquivalent: "")
            item.tag = target.windowNumber
        }
        if menu.items.isEmpty {
            menu.addItem(withTitle: "没有其他窗口", action: nil, keyEquivalent: "")
        }
    }

    private func setupMenu() {
        let bar = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let item = bar.addItem(withTitle: title, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: title)
            item.submenu = menu
            return menu
        }
        let name = "Workweft 织程 Lite"
        let app = submenu(name)
        app.addItem(withTitle: "关于 " + name, action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 " + name, action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
            .keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "显示全部", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "退出 " + name, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let file = submenu("文件")
        file.addItem(withTitle: "新建窗口", action: #selector(newWindow(_:)), keyEquivalent: "n").target = self
        file.addItem(withTitle: "在新标签页中打开当前页", action: #selector(WorkspaceWindow.newWindowForTab(_:)), keyEquivalent: "t")
        file.addItem(withTitle: "在新窗口中打开当前页", action: #selector(WorkspaceWindow.openInNewWindow), keyEquivalent: "N")
        file.addItem(withTitle: "关闭当前页", action: #selector(WorkspaceWindow.closeCurrentTab(_:)), keyEquivalent: "w")
        file.addItem(.separator())
        file.addItem(withTitle: "在浏览器中打开", action: #selector(WorkspaceWindow.openInBrowser), keyEquivalent: "O")
        file.addItem(withTitle: "复制当前链接", action: #selector(WorkspaceWindow.copyLink), keyEquivalent: "L")
        file.addItem(.separator())
        file.addItem(withTitle: "打印…", action: #selector(WorkspaceWindow.printPage), keyEquivalent: "p")

        let edit = submenu("编辑")
        for (label, selector, key) in [
            ("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"),
            ("复制", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")
        ] {
            edit.addItem(withTitle: label, action: Selector(selector), keyEquivalent: key)
        }

        let view = submenu("显示")
        view.addItem(withTitle: "重新载入", action: #selector(WorkspaceWindow.reload), keyEquivalent: "r")
        view.addItem(.separator())
        for (label, key, direction) in [("放大", "=", 1), ("缩小", "-", -1), ("实际大小", "0", 0)] {
            view.addItem(withTitle: label, action: #selector(WorkspaceWindow.zoomPage(_:)), keyEquivalent: key).tag = direction
        }
        view.addItem(withTitle: "进入全屏幕", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
            .keyEquivalentModifierMask = [.command, .control]

        view.addItem(.separator())
        for (label, action) in [("向右分屏", "right"), ("向下分屏", "down"), ("均分区域", "equal"),
                                ("放大或恢复当前区域", "focus"), ("退出分屏", "exit")] {
            view.addItem(withTitle: label, action: #selector(WorkspaceWindow.splitPane(_:)), keyEquivalent: "")
                .representedObject = action
        }
        let go = submenu("前往")
        go.addItem(withTitle: "后退", action: #selector(WorkspaceWindow.back), keyEquivalent: "[")
        go.addItem(withTitle: "前进", action: #selector(WorkspaceWindow.forward), keyEquivalent: "]")
        go.addItem(.separator())
        let tabs = [("项目", "projects"), ("研究与证据", "research"), ("资料库", "library"),
                    ("任务总览", "/"), ("设备与连接", "devices"), ("历史任务", "history"), ("项目对话", "agents/chats")]
        for (i, tab) in tabs.enumerated() {
            go.addItem(withTitle: tab.0, action: #selector(WorkspaceWindow.visit(_:)), keyEquivalent: String(i + 1))
                .representedObject = tab.1
        }

        go.addItem(.separator())
        for (label, route) in [("Agent 拓扑", "agents"), ("Agent 观察", "agents/observer")] {
            go.addItem(withTitle: label, action: #selector(WorkspaceWindow.visit(_:)), keyEquivalent: "")
                .representedObject = route
        }
        let window = submenu("窗口")
        window.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        window.addItem(.separator())
        window.addItem(withTitle: "显示上一个标签页", action: #selector(WorkspaceWindow.previousPage(_:)), keyEquivalent: "\t")
            .keyEquivalentModifierMask = [.control, .shift]
        window.addItem(withTitle: "显示下一个标签页", action: #selector(WorkspaceWindow.nextPage(_:)), keyEquivalent: "\t")
            .keyEquivalentModifierMask = [.control]
        window.addItem(withTitle: "将标签页移到新窗口", action: #selector(WorkspaceWindow.detachTab(_:)), keyEquivalent: "d")
            .keyEquivalentModifierMask = [.command, .control, .shift]
        let destinations = NSMenu(title: "移至其他窗口")
        destinations.delegate = self
        window.addItem(withTitle: destinations.title, action: nil, keyEquivalent: "").submenu = destinations
        window.addItem(withTitle: "合并所有窗口", action: #selector(WorkspaceWindow.mergeWindows(_:)), keyEquivalent: "m")
            .keyEquivalentModifierMask = [.command, .control, .shift]
        window.addItem(.separator())
        window.addItem(withTitle: "前置全部窗口", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        NSApp.windowsMenu = window
        NSApp.mainMenu = bar
    }
}
