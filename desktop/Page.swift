import AppKit
import WebKit

/// One document keeps its web view, history, draft and error state when moved between windows.
@MainActor
final class WorkspacePage: NSView, WKNavigationDelegate, WKUIDelegate {
    private unowned let app: App
    private var endpoint: Endpoint { app.endpoint }
    let web: WKWebView
    weak var owner: WorkspaceWindow?
    private let errorMessage = NSTextField(wrappingLabelWithString: "")
    private let offline = NSStackView()
    private var failedURL: URL?
    private var committedDocument: URL?
    private var observations: [NSKeyValueObservation] = []

    // WebKit can reuse the user content controller for target="_blank". Resolve
    // each sender from its web view instead of retaining a window in the handler.
    private final class Bridge: NSObject, WKScriptMessageHandler {
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let web = message.webView, let window = web.window,
                  let owner = window.windowController as? WorkspaceWindow,
                  owner.web === web, let page = web.uiDelegate as? WorkspacePage, page.owner === owner, window.attachedSheet == nil else { return }
            let origin = message.frameInfo.securityOrigin
            guard origin.protocol == "http", origin.host == "127.0.0.1",
                  (origin.port == 0 ? 80 : origin.port) == Int(page.endpoint.port),
                  let (action, url) = page.endpoint.windowCommand(message.body,
                      mainFrame: message.frameInfo.isMainFrame, document: page.committedDocument,
                      source: message.frameInfo.request.url, current: web.url) else { return }
            switch action {
            case .tab: page.app.makeWindow(asTabOf: window).open(url)
            case .window: page.app.makeWindow().open(url)
            case .merge: owner.mergeWindows(nil)
            case .detach: owner.detachTab(nil)
            }
        }
    }

    static func configuration(for endpoint: Endpoint, dataStore: WKWebsiteDataStore) -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = dataStore
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.userContentController.addUserScript(WKUserScript(
            source: endpoint.nativeMarkerScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.add(Bridge(), name: "workweft")
        return configuration
    }

    init(app: App, configuration: WKWebViewConfiguration) {
        self.app = app
        web = WKWebView(frame: .zero, configuration: configuration)
        super.init(frame: .zero)
        autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.translatesAutoresizingMaskIntoConstraints = false
        addSubview(web)

        let heading = NSTextField(labelWithString: "暂时无法打开页面")
        heading.font = .preferredFont(forTextStyle: .title2)
        errorMessage.textColor = .secondaryLabelColor
        errorMessage.alignment = .center
        let retry = NSButton(title: "重新连接", target: self, action: #selector(reload))
        retry.bezelStyle = .rounded
        offline.orientation = .vertical
        offline.alignment = .centerX
        offline.spacing = 14
        offline.translatesAutoresizingMaskIntoConstraints = false
        offline.addArrangedSubview(heading)
        offline.addArrangedSubview(errorMessage)
        offline.addArrangedSubview(retry)
        offline.isHidden = true
        addSubview(offline)
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: leadingAnchor),
            web.trailingAnchor.constraint(equalTo: trailingAnchor),
            web.topAnchor.constraint(equalTo: topAnchor),
            web.bottomAnchor.constraint(equalTo: bottomAnchor),
            offline.centerXAnchor.constraint(equalTo: centerXAnchor),
            offline.centerYAnchor.constraint(equalTo: centerYAnchor),
            errorMessage.widthAnchor.constraint(equalToConstant: 450)
        ])
        // Hash navigation updates the back list without a page-load callback.
        observations = [
            web.observe(\.canGoBack) { [weak self] _, _ in Task { @MainActor in self?.owner?.updateChrome() } },
            web.observe(\.canGoForward) { [weak self] _, _ in Task { @MainActor in self?.owner?.updateChrome() } },
            web.observe(\.url) { [weak self] _, _ in Task { @MainActor in self?.owner?.updateChrome() } },
            web.observe(\.title) { [weak self] _, _ in Task { @MainActor in self?.owner?.updateChrome() } }
        ]
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func dispose() {
        owner = nil
        observations.removeAll()
        web.navigationDelegate = nil
        web.uiDelegate = nil
        web.stopLoading()
        removeFromSuperview()
    }

    var title: String { endpoint.windowTitle(web.title, url: currentURL) }
    var available: Bool { failedURL == nil }

    func focusContent() {
        window?.makeFirstResponder(available ? web : offline.arrangedSubviews.last)
    }

    var currentURL: URL {
        if let failedURL { return failedURL }
        if let url = web.url, endpoint.contains(url) { return url }
        return endpoint.home
    }

    func open(_ url: URL) {
        guard endpoint.contains(url) else { return }
        web.load(URLRequest(url: url))
    }

    @objc func reload() {
        if let failedURL { open(failedURL) }
        else if web.url == nil { open(endpoint.home) }
        else { web.reload() }
    }

    // WebKit keeps the site's original frame sandbox, CSP, session data and download semantics.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.shouldPerformDownload {
            decisionHandler(endpoint.allowsDownload(url, fromSubframe: !action.sourceFrame.isMainFrame) ? .download : .cancel)
        } else if endpoint.contains(url) || (action.targetFrame?.isMainFrame == false && endpoint.isSubdocument(url)) {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
               endpoint.contains(webView.url), let url, url.scheme == "https", url.host != nil,
               url.user == nil, url.password == nil {
                NSWorkspace.shared.open(url)
            }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigation: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        let response = navigation.response
        guard endpoint.contains(response.url) || (!navigation.isForMainFrame && endpoint.isSubdocument(response.url))
        else { return decisionHandler(.cancel) }
        let http = response as? HTTPURLResponse
        if let status = http?.statusCode, status >= 400 {
            if navigation.isForMainFrame {
                showError(response.url, reason: "本地服务返回 HTTP \(status)。")
                return decisionHandler(.cancel)
            }
            return decisionHandler(.allow)
        }
        let disposition = http?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        let attachment = disposition.lowercased().hasPrefix("attachment")
        decisionHandler(attachment || !navigation.canShowMIMEType ? .download : .allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard action.targetFrame == nil, endpoint.contains(action.request.url) else { return nil }
        return app.makeWindow(configuration: configuration).web
    }

    func webViewDidClose(_ webView: WKWebView) { owner?.closePage(self) }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = app.downloads
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = app.downloads
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        // Same-document history edits can change both the frame request and web.url.
        // Remember whether the document itself was a trusted shell when it committed.
        committedDocument = webView.url
        failedURL = nil
        offline.isHidden = true
        web.isHidden = false
        owner?.updateChrome()
        if window?.isKeyWindow == true { focusContent() }
    }

    private func showError(_ url: URL?, reason: String) {
        committedDocument = nil
        failedURL = url.flatMap { endpoint.contains($0) ? $0 : nil } ?? currentURL
        errorMessage.stringValue = endpoint.origin + "\n" + reason
        web.isHidden = true
        offline.isHidden = false
        owner?.updateChrome()
        focusContent()
    }

    private func handleFailure(_ error: Error) {
        let failure = error as NSError
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        // Policy changes (including download conversions) are not connection failures.
        if failure.domain == "WebKitErrorDomain" && failure.code == 102 { return }
        showError(failure.userInfo[NSURLErrorFailingURLErrorKey] as? URL, reason: failure.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleFailure(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleFailure(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        showError(web.url, reason: "网页进程已退出。重新连接可恢复当前页面。")
    }
}
