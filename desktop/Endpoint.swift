import Foundation

enum WindowAction: String {
    case tab, window, merge, detach
}

enum LaunchMode: Equatable {
    case bundled
    case connect(UInt16)

    init?(arguments: [String]) {
        var port: UInt16?
        var iterator = arguments.makeIterator()
        while let argument = iterator.next() {
            // Finder and AppKit can supply single-dash process arguments.
            guard argument.hasPrefix("--") else { continue }
            let value: String
            if argument == "--port", let next = iterator.next() {
                value = next
            } else if argument.hasPrefix("--port=") {
                value = String(argument.dropFirst("--port=".count))
            } else {
                return nil
            }
            guard port == nil, value.allSatisfy({ $0.isASCII && $0.isNumber }),
                  let number = UInt16(value), number > 0 else { return nil }
            port = number
        }
        self = port.map(Self.connect) ?? .bundled
    }
}

/// Neither the command line nor the service can supply a different host or scheme.
struct Endpoint: Equatable {
    let port: UInt16
    let managed: Bool

    init(connectingTo port: UInt16) {
        precondition(port != 0)
        self.port = port
        managed = false
    }

    init?(announcement: String) {
        let prefix = "http://127.0.0.1:"
        guard announcement.hasPrefix(prefix), announcement.hasSuffix("/"),
              let port = UInt16(announcement.dropFirst(prefix.count).dropLast()), port > 0,
              announcement == prefix + String(port) + "/" else { return nil }
        self.port = port
        managed = true
    }

    var origin: String { "http://127.0.0.1:\(port)" }
    var home: URL { URL(string: origin + "/#projects")! }

    func contains(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == "http" && url.host(percentEncoded: true) == "127.0.0.1"
            && (url.port ?? 80) == Int(port) && url.user == nil && url.password == nil
    }

    // Reports and attachments share the origin. Only the app shells may control windows.
    private static let shells = ["/", "/split/"]

    var nativeMarkerScript: String {
        let paths = Self.shells.map { "'\($0)'" }.joined(separator: ",")
        return """
        (() => {
          const origin = new URL('\(origin)').origin;
          const isShell = url => url.origin === origin && [\(paths)].includes(url.pathname);
          if (!isShell(location)) return;
          document.documentElement.dataset.native = 'mac';
          // A hash-only click can change the current page before WebKit asks its navigation delegate.
          window.addEventListener('click', event => {
            if (!event.isTrusted || event.defaultPrevented || !event.metaKey || event.altKey ||
                event.ctrlKey || event.button !== 0 || !isShell(location)) return;
            const link = event.target.closest?.('a[href]:not([download])');
            const href = link?.getAttribute('href');
            if (!href || href === '#') return;
            let target;
            try { target = new URL(href, link.baseURI); } catch { return; }
            if (!isShell(target) || target.username || target.password || target.href.length > 8192) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            window.webkit.messageHandlers.workweft.postMessage({ action: 'tab', href: target.href });
          }, true);
        })();
        """
    }

    private func isShell(_ url: URL?) -> Bool {
        guard let url, contains(url) else { return false }
        return Self.shells.contains(url.path(percentEncoded: true))
    }

    func windowCommand(_ body: Any, mainFrame: Bool, document: URL?, source: URL?, current: URL?) -> (WindowAction, URL)? {
        guard mainFrame, isShell(document), isShell(source), isShell(current),
              let fields = body as? [String: String], fields.count == 2,
              let action = fields["action"].flatMap(WindowAction.init(rawValue:)),
              let href = fields["href"], href.utf8.count <= 8192,
              let target = URL(string: href, encodingInvalidCharacters: false),
              isShell(target) else { return nil }
        return (action, target)
    }

    func windowTitle(_ pageTitle: String?, url: URL) -> String {
        let brand = "Workweft 织程 Lite"
        let suffix = " · " + brand
        var title = pageTitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if title.lowercased().hasSuffix(suffix.lowercased()) { title.removeLast(suffix.count) }
        if title.isEmpty || title.lowercased() == brand.lowercased() { title = "Workweft" }
        if isShell(url), let fragment = url.fragment, let path = fragment.split(separator: "?").first {
            switch path {
            case "agents/chats": title = "项目对话"
            case "agents": title = "Agent 拓扑"
            case "agents/observer": title = "Agent 观察"
            default: break
            }
        }
        if title.count > 32 { title = String(title.prefix(31)) + "…" }
        return title + (managed ? "" : " · 本地端口 \(port)")
    }

    // The review exporter uses object URLs. A sandboxed report has an opaque origin.
    // These are allowed only as downloads, never as a document in our application.
    func allowsDownload(_ url: URL?, fromSubframe: Bool) -> Bool {
        if contains(url) { return true }
        guard let url, url.scheme == "blob" else { return false }
        if fromSubframe && url.absoluteString.hasPrefix("blob:null/") { return true }
        return contains(URL(string: String(url.absoluteString.dropFirst("blob:".count))))
    }

    func isSubdocument(_ url: URL?) -> Bool {
        url?.absoluteString == "about:blank" || url?.absoluteString == "about:srcdoc"
    }
}
