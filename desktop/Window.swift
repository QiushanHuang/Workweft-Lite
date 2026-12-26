import AppKit
import WebKit

@MainActor
final class WorkspaceWindow: NSWindowController, NSWindowDelegate, NSToolbarDelegate,
                             NSMenuItemValidation, NSToolbarItemValidation {
    private static let tabsID = NSToolbarItem.Identifier("pageTabs")
    private unowned let app: App
    private var endpoint: Endpoint { app.endpoint }
    private let strip = TabStrip()
    private var pages: [WorkspacePage]
    private(set) var selectedIndex = 0
    var tabCount: Int { pages.count }
    private var selectedPage: WorkspacePage { pages[selectedIndex] }
    var web: WKWebView { selectedPage.web }
    private var currentURL: URL { selectedPage.currentURL }

    init(app: App, initial: WorkspacePage) {
        self.app = app
        pages = [initial]
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1360, height: 900),
                              styleMask: [.titled, .closable, .resizable, .miniaturizable],
                              backing: .buffered, defer: false)
        super.init(window: window)
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 520, height: 400)
        window.tabbingMode = .disallowed
        window.titleVisibility = .hidden
        window.delegate = self
        window.toolbarStyle = .unified
        strip.owner = self
        strip.fit(windowWidth: window.frame.width)
        let toolbar = NSToolbar(identifier: "WorkweftLite")
        toolbar.delegate = self
        toolbar.displayMode = .iconOnly
        toolbar.centeredItemIdentifiers = [Self.tabsID]
        window.toolbar = toolbar
        window.center()
        initial.owner = self
        selectTab(at: 0)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func windowDidResize(_ notification: Notification) {
        if let window { strip.fit(windowWidth: window.frame.width) }
    }

    func windowWillClose(_ notification: Notification) {
        for page in pages { page.dispose() }
        pages.removeAll()
        strip.owner = nil
        app.forget(self)
    }

    func updateChrome() {
        guard let window, !pages.isEmpty else { return }
        // Retain the real window title for the Window menu, accessibility and Mission Control.
        window.title = selectedPage.title
        strip.update(titles: pages.map(\.title), selection: selectedIndex)
        window.toolbar?.validateVisibleItems()
    }

    func open(_ url: URL) { selectedPage.open(url) }

    func selectTab(at index: Int) {
        guard pages.indices.contains(index), let content = window?.contentView else { return }
        selectedIndex = index
        let page = selectedPage
        if page.superview !== content {
            content.subviews.first?.removeFromSuperview()
            page.frame = content.bounds
            content.addSubview(page)
        }
        page.focusContent()
        updateChrome()
    }

    func addTab(_ page: WorkspacePage) {
        page.owner = self
        pages.insert(page, at: selectedIndex + 1)
        selectTab(at: selectedIndex + 1)
    }

    func cycle(by offset: Int) {
        guard tabCount > 1 else { return }
        selectTab(at: (selectedIndex + offset + tabCount) % tabCount)
    }

    @objc func previousPage(_ sender: Any?) { cycle(by: -1) }
    @objc func nextPage(_ sender: Any?) { cycle(by: 1) }
    @objc func closeCurrentTab(_ sender: Any?) { closeTab(at: selectedIndex) }

    func closePage(_ page: WorkspacePage) {
        if let index = pages.firstIndex(of: page) { closeTab(at: index) }
    }

    func closeTab(at index: Int) {
        guard pages.indices.contains(index), window?.attachedSheet == nil else { return }
        if tabCount == 1 { window?.performClose(nil); return }
        takePage(at: index).dispose()
    }

    private func takePage(at index: Int) -> WorkspacePage {
        let page = pages.remove(at: index)
        page.owner = nil
        page.removeFromSuperview()
        if pages.isEmpty {
            close()
        } else if index == selectedIndex {
            selectTab(at: min(index, tabCount - 1))
        } else {
            if index < selectedIndex { selectedIndex -= 1 }
            updateChrome()
        }
        return page
    }

    func movePage(at index: Int, to target: WorkspaceWindow, at position: Int) {
        guard pages.indices.contains(index), window?.attachedSheet == nil, target.window?.attachedSheet == nil,
              (0...target.tabCount).contains(position) else { return }
        if self === target {
            let destination = position > index ? position - 1 : position
            let page = pages.remove(at: index)
            pages.insert(page, at: destination)
            selectTab(at: destination)
        } else {
            let page = takePage(at: index)
            page.owner = target
            target.pages.insert(page, at: position)
            target.selectTab(at: position)
            target.window?.makeKeyAndOrderFront(nil)
        }
    }

    @objc func detachTab(_ sender: Any?) {
        detachPage(at: selectedIndex)
    }

    func detachPage(at index: Int) {
        guard tabCount > 1, pages.indices.contains(index), window?.attachedSheet == nil else { return }
        _ = app.makeWindow(moving: takePage(at: index))
    }

    @objc func mergeWindows(_ sender: Any?) {
        guard let window, window.attachedSheet == nil else { return }
        for source in app.destinations(excluding: window) {
            for page in source.pages {
                page.removeFromSuperview()
                page.owner = self
                pages.append(page)
            }
            source.pages.removeAll()
            source.close()
        }
        updateChrome()
        window.makeKeyAndOrderFront(nil)
    }

    override func newWindowForTab(_ sender: Any?) {
        guard let window else { return }
        let url = currentURL
        app.makeWindow(asTabOf: window).open(url)
    }

    @objc func openInNewWindow() {
        app.makeWindow().open(currentURL)
    }

    @objc func moveTab(_ sender: NSMenuItem) {
        guard let target = NSApp.window(withWindowNumber: sender.tag)?.windowController as? WorkspaceWindow,
              target !== self else { return }
        movePage(at: selectedIndex, to: target, at: target.selectedIndex + 1)
    }

    private var splitOpen: Bool {
        endpoint.contains(web.url) && web.url?.path(percentEncoded: true) == "/split/"
    }

    @objc func splitPane(_ sender: NSMenuItem) {
        guard let action = sender.representedObject as? String,
              endpoint.contains(web.url), splitOpen || web.url?.path == "/" else { return }
        web.callAsyncJavaScript("window.workweftSplit?.act(action)", arguments: ["action": action],
                                in: nil, in: .page, completionHandler: nil)
    }

    @objc func visit(_ sender: NSMenuItem) {
        guard let route = sender.representedObject as? String else { return }
        if splitOpen {
            web.callAsyncJavaScript("window.workweftSplit?.visit(hash)", arguments: ["hash": "#" + route],
                                    in: nil, in: .page, completionHandler: nil)
            return
        }
        // Keep the project selected in this tab, even when another window
        // has since changed the startup project.
        let page = currentURL
        let base = endpoint.contains(page) && page.path == "/" ? page : endpoint.home
        if var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) {
            parts.fragment = route
            if let url = parts.url, endpoint.contains(url) { open(url) }
        }
    }

    @objc func openInBrowser() {
        NSWorkspace.shared.open(currentURL)
    }

    @objc func copyLink() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(currentURL.absoluteString, forType: .string)
    }

    @objc func printPage() {
        guard let window else { return }
        let operation = web.printOperation(with: .shared)
        operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }

    @objc func zoomPage(_ sender: NSMenuItem) {
        web.pageZoom = sender.tag == 0 ? 1 : min(3, max(0.5, web.pageZoom + CGFloat(sender.tag) * 0.1))
    }

    @objc func reload() { selectedPage.reload() }

    @objc func back() { web.goBack() }
    @objc func forward() { web.goForward() }

    private func enabled(_ action: Selector?) -> Bool {
        switch action {
        case #selector(back): return web.canGoBack
        case #selector(forward): return web.canGoForward
        case #selector(printPage), #selector(zoomPage(_:)): return selectedPage.available
        case #selector(nextPage(_:)), #selector(previousPage(_:)), #selector(detachTab(_:)):
            return tabCount > 1
        case #selector(mergeWindows(_:)):
            return window.map { !app.destinations(excluding: $0).isEmpty } ?? false
        default: return true
        }
    }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        if menuItem.action == #selector(splitPane(_:)) {
            guard selectedPage.available, endpoint.contains(web.url),
                  let action = menuItem.representedObject as? String else { return false }
            return splitOpen || (web.url?.path == "/" && ["right","down"].contains(action))
        }
        return enabled(menuItem.action)
    }
    func validateToolbarItem(_ item: NSToolbarItem) -> Bool { enabled(item.action) }

    private var actions: [(id: String, title: String, symbol: String, action: Selector)] {
        [
            ("back", "后退", "chevron.left", #selector(back)),
            ("forward", "前进", "chevron.right", #selector(forward)),
            ("tab", "在新标签页中打开当前页", "plus", #selector(newWindowForTab(_:))),
            ("window", "在新窗口中打开当前页", "macwindow.badge.plus", #selector(openInNewWindow)),
            ("reload", "重新载入", "arrow.clockwise", #selector(reload)),
            ("browser", "在浏览器中打开", "safari", #selector(openInBrowser))
        ]
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        let items = actions.map { NSToolbarItem.Identifier($0.id) }
        return Array(items.prefix(2)) + [.flexibleSpace, Self.tabsID, .flexibleSpace] + items.dropFirst(2)
    }

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        toolbarDefaultItemIdentifiers(toolbar)
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier,
                 willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        if id == Self.tabsID {
            let item = NSToolbarItem(itemIdentifier: id)
            item.label = "网页标签"
            item.view = strip
            item.isBordered = false
            item.visibilityPriority = .high
            return item
        }
        guard let action = actions.first(where: { $0.id == id.rawValue }) else { return nil }
        let item = NSToolbarItem(itemIdentifier: id)
        item.label = action.title
        item.toolTip = action.title
        item.image = NSImage(systemSymbolName: action.symbol, accessibilityDescription: action.title)
        item.isNavigational = action.action == #selector(back) || action.action == #selector(forward)
        if item.isNavigational || action.action == #selector(newWindowForTab(_:)) {
            item.visibilityPriority = .high
        } else if action.action == #selector(openInBrowser) {
            item.visibilityPriority = .low
        }
        item.target = self
        item.action = action.action
        return item
    }

}
