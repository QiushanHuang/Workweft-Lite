import Foundation

enum LaunchFailure: LocalizedError {
    case missingPython, missingResources, invalidAddress, timeout, failed, stopped

    var errorDescription: String? {
        switch self {
        case .missingPython:
            return "未找到可用的 Python 3.10 或更高版本。请从 python.org 安装适用于 macOS 的 Python 3，或使用 Homebrew 安装 python，然后点“重试”。无需安装其他 Python 软件包。"
        case .missingResources:
            return "应用缺少本地服务文件。请重新下载完整的应用并解压后再打开。"
        case .invalidAddress:
            return "本地服务返回的地址不符合要求。应用只连接本机的 127.0.0.1 地址。"
        case .timeout:
            return "等待本地服务启动超时。请重试。如仍无法启动，请检查 Python 安装。"
        case .failed:
            return "本地服务未能启动。请检查 Python 安装和应用文件是否完整，然后重试。"
        case .stopped:
            return "本地服务已退出。点“重试”会重新启动服务并回到项目页。"
        }
    }
}

/// Owns at most one child. There is no PID lookup, port scan or fallback to a shared service.
@MainActor
final class LocalService {
    // Finder does not load the user's shell. Do not execute a program from the working
    // directory, an inherited PATH, or the system stub that offers to install developer tools.
    static let interpreters = [
        "/Library/Frameworks/Python.framework/Versions/Current/bin/python3",
        "/opt/homebrew/bin/python3", "/usr/local/bin/python3",
        "/Library/Developer/CommandLineTools/usr/bin/python3",
        "/Applications/Xcode.app/Contents/Developer/usr/bin/python3"
    ].map { URL(fileURLWithPath: $0) }

    private let directory: URL
    private let candidates: [URL]
    private let startupTimeout: Duration
    private var child: Process?
    private var pending: CheckedContinuation<Endpoint?, Error>?
    private var timer: Task<Void, Never>?
    private var output: Pipe?
    private var announcement = Data()
    var onUnexpectedExit: (() -> Void)?

    init(directory: URL, candidates: [URL] = LocalService.interpreters, startupTimeout: Duration = .seconds(12)) {
        self.directory = directory
        self.candidates = candidates
        self.startupTimeout = startupTimeout
    }

    func start() async throws -> Endpoint {
        guard child == nil else { throw LaunchFailure.failed }
        let script = directory.appendingPathComponent("task_monitor.py")
        guard FileManager.default.isReadableFile(atPath: script.path) else { throw LaunchFailure.missingResources }
        var seen = Set<URL>()
        for candidate in candidates where FileManager.default.isExecutableFile(atPath: candidate.path) {
            guard seen.insert(candidate.resolvingSymlinksInPath()).inserted else { continue }
            do {
                _ = try await run(candidate, script: nil)
            } catch LaunchFailure.stopped {
                throw LaunchFailure.stopped
            } catch {
                continue
            }
            guard let endpoint = try await run(candidate, script: script) else { throw LaunchFailure.failed }
            return endpoint
        }
        throw LaunchFailure.missingPython
    }

    private func run(_ executable: URL, script: URL?) async throws -> Endpoint? {
        let process = Process()
        child = process
        process.executableURL = executable
        process.currentDirectoryURL = directory
        process.environment = [
            "PATH": "/usr/bin:/bin", "LC_ALL": "en_US.UTF-8",
            "WORKWEFT_LITE_PARENT_PID": String(ProcessInfo.processInfo.processIdentifier)
        ]
        process.standardInput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.arguments = ["-I", "-B", "-S"] + (script.map {
            ["-u", $0.path, "serve", "--port", "0"]
        } ?? ["-c", "import sys; sys.exit(0 if (3, 10) <= sys.version_info < (4,) else 1)"])

        if script != nil {
            let pipe = Pipe()
            output = pipe
            process.standardOutput = pipe
            // Keep draining after the first line so subsequent log output cannot block the server.
            pipe.fileHandleForReading.readabilityHandler = { [weak self, weak process] handle in
                let bytes = handle.availableData
                guard !bytes.isEmpty else { handle.readabilityHandler = nil; return }
                DispatchQueue.main.async {
                    guard let self, let process, self.child === process, self.pending != nil else { return }
                    self.readAnnouncement(bytes)
                }
            }
        } else {
            process.standardOutput = FileHandle.nullDevice
        }
        process.terminationHandler = { [weak self] exited in
            DispatchQueue.main.async {
                guard let self, self.child === exited else { return }
                let wasStarting = self.pending != nil
                let probeSucceeded = script == nil && exited.terminationReason == .exit && exited.terminationStatus == 0
                self.releaseProcess()
                if wasStarting {
                    self.resume(probeSucceeded ? .success(nil) : .failure(LaunchFailure.failed))
                } else {
                    self.onUnexpectedExit?()
                }
            }
        }

        return try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            do {
                try process.run()
                timer = Task { [weak self] in
                    let delay = script == nil ? Duration.seconds(3) : self?.startupTimeout ?? .seconds(12)
                    do { try await Task.sleep(for: delay) } catch { return }
                    guard self?.child === process, self?.pending != nil else { return }
                    self?.stop(reason: .timeout)
                }
            } catch {
                stop(reason: .failed)
            }
        }
    }

    private func readAnnouncement(_ bytes: Data) {
        let line = bytes.prefix { $0 != 10 }
        guard announcement.count + line.count <= 64 else { stop(reason: .invalidAddress); return }
        announcement.append(contentsOf: line)
        guard line.count < bytes.count else { return }
        guard let endpoint = Endpoint(announcement: String(decoding: announcement, as: UTF8.self)) else {
            stop(reason: .invalidAddress)
            return
        }
        guard child?.isRunning == true else { stop(reason: .failed); return }
        resume(.success(endpoint))
    }

    private func resume(_ result: Result<Endpoint?, Error>) {
        timer?.cancel()
        timer = nil
        let waiting = pending
        pending = nil
        waiting?.resume(with: result)
    }

    private func releaseProcess() {
        child = nil
        output?.fileHandleForReading.readabilityHandler = nil
        output = nil
        announcement.removeAll()
    }

    func stop(reason: LaunchFailure = .stopped) {
        let process = child
        releaseProcess()
        if let process, process.isRunning { process.terminate() }
        resume(.failure(reason))
    }
}
