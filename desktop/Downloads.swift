import AppKit
import WebKit

/// Use WebKit for attachment and blob downloads. A partial transfer never replaces a file.
@MainActor
final class Downloads: NSObject, WKDownloadDelegate {
    private struct Transfer {
        let download: WKDownload
        let staging: URL
        let destination: URL
        let replacing: Bool
    }

    typealias DestinationPicker = @MainActor (NSWindow, String, @escaping @MainActor (URL?) -> Void) -> Void
    private let pick: DestinationPicker
    private let endpoint: Endpoint
    private var pending: [ObjectIdentifier: Transfer] = [:]
    private let files = FileManager.default

    init(endpoint: Endpoint, pick: @escaping DestinationPicker = Downloads.savePanel) {
        self.endpoint = endpoint
        self.pick = pick
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping @MainActor (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(endpoint.contains(request.url) ? .allow : .cancel)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping @MainActor (URL?) -> Void) {
        guard let window = download.webView?.window ?? NSApp.keyWindow else {
            completionHandler(nil)
            return
        }
        pick(window, (suggestedFilename as NSString).lastPathComponent) { [self] target in
            guard let target else {
                completionHandler(nil)
                return
            }
            do {
                // WKDownload requires a non-existent file. Stage it on the target volume.
                let directory = try files.url(for: .itemReplacementDirectory, in: .userDomainMask,
                                               appropriateFor: target, create: true)
                let temp = directory.appendingPathComponent("download")
                pending[ObjectIdentifier(download)] = Transfer(download: download, staging: temp, destination: target,
                                                               replacing: files.fileExists(atPath: target.path))
                completionHandler(temp)
            } catch {
                completionHandler(nil)
                NSApp.presentError(error)
            }
        }
    }

    static func savePanel(window: NSWindow, filename: String, completion: @escaping @MainActor (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.title = "保存下载文件"
        panel.isExtensionHidden = false
        panel.nameFieldStringValue = filename
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { result in
            completion(result == .OK ? panel.url : nil)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let transfer = pending.removeValue(forKey: ObjectIdentifier(download)) else { return }
        defer { cleanup(transfer) }
        do {
            if transfer.replacing {
                _ = try files.replaceItemAt(transfer.destination, withItemAt: transfer.staging)
            } else {
                try files.moveItem(at: transfer.staging, to: transfer.destination)
            }
            NSWorkspace.shared.noteFileSystemChanged(transfer.destination.path)
        } catch {
            NSApp.presentError(error)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let transfer = pending.removeValue(forKey: ObjectIdentifier(download)) { cleanup(transfer) }
        if (error as? URLError)?.code != .cancelled { NSApp.presentError(error) }
    }

    func cancelAll() {
        for transfer in pending.values {
            transfer.download.cancel { _ in }
            cleanup(transfer)
        }
        pending.removeAll()
    }

    private func cleanup(_ transfer: Transfer) {
        try? files.removeItem(at: transfer.staging.deletingLastPathComponent())
    }
}
