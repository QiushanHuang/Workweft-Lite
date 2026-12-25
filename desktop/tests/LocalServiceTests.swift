import Foundation

@main @MainActor
struct LocalServiceTests {
    private static let fixture = """
    import http.server, os, pathlib, sys, threading, time
    assert sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site
    assert sys.argv[1:] == ['serve', '--port', '0']
    assert not any(key.startswith('PYTHON') for key in os.environ)
    parent = int(os.environ['WORKWEFT_LITE_PARENT_PID'])
    assert parent == os.getppid()
    def watch():
        while parent == os.getppid():
            time.sleep(.1)
        os._exit(0)
    threading.Thread(target=watch, daemon=True).start()
    mode = pathlib.Path('mode').read_text()
    if mode == 'invalid':
        print('http://example.invalid:80/', flush=True)
        time.sleep(5)
    if mode == 'long':
        print('x'*65, end='', flush=True)
        time.sleep(5)
    if mode == 'timeout':
        time.sleep(5)
    if mode == 'exit':
        sys.exit(2)
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.end_headers()
            self.wfile.write(str(os.getpid()).encode())
    server = http.server.HTTPServer(('127.0.0.1', 0), Handler)
    print('http://127.0.', end='', flush=True)
    time.sleep(.02)
    print('0.1:%d/' % server.server_port, flush=True)
    if mode == 'crash':
        time.sleep(.2)
        sys.exit(3)
    print('x'*140000, flush=True)
    server.serve_forever()
    """

    private static func expectFailure(_ service: LocalService, _ expected: LaunchFailure) async {
        do {
            _ = try await service.start()
            service.stop()
            preconditionFailure("Unexpected start")
        } catch let failure as LaunchFailure {
            precondition(failure == expected, "Unexpected error: \(failure), expected: \(expected)")
        } catch {
            preconditionFailure("Unexpected error: \(error)")
        }
    }

    private static func pid(_ endpoint: Endpoint) async -> Int? {
        var request = URLRequest(url: endpoint.home, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 2)
        request.httpShouldHandleCookies = false
        guard let (body, _) = try? await URLSession.shared.data(for: request) else { return nil }
        return Int(String(decoding: body, as: UTF8.self))
    }

    static func main() async {
        do {
            try await run()
        } catch {
            FileHandle.standardError.write(Data("Local service test failed (requires loopback access): \(error)\n".utf8))
            exit(1)
        }
    }

    private static func run() async throws {
        let temp = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let python = URL(fileURLWithPath: CommandLine.arguments[2])
        let service = LocalService(directory: temp, candidates: [python], startupTimeout: .seconds(2))
        await expectFailure(service, .missingResources)
        try fixture.write(to: temp.appendingPathComponent("task_monitor.py"), atomically: true, encoding: .utf8)
        await expectFailure(LocalService(directory: temp, candidates: []), .missingPython)
        await expectFailure(LocalService(directory: temp, candidates: [URL(fileURLWithPath: "/usr/bin/false")]),
                            .missingPython)
        precondition(LaunchFailure.missingPython.localizedDescription.contains("3.10"))

        func mode(_ value: String) throws {
            try value.write(to: temp.appendingPathComponent("mode"), atomically: true, encoding: .utf8)
        }
        for (value, error) in [("exit", LaunchFailure.failed), ("invalid", .invalidAddress),
                               ("long", .invalidAddress), ("timeout", .timeout)] {
            try mode(value)
            await expectFailure(service, error)
        }

        var exited = false
        service.onUnexpectedExit = { exited = true }
        try mode("crash")
        _ = try await service.start()
        for _ in 0..<100 where !exited { try await Task.sleep(for: .milliseconds(20)) }
        precondition(exited)
        exited = false

        try mode("ready")
        let second = LocalService(directory: temp, candidates: [URL(fileURLWithPath: "/usr/bin/false"), python])
        defer { service.stop(); second.stop() }
        let firstURL = try await service.start()
        let secondURL = try await second.start()
        precondition(firstURL.port != secondURL.port)
        let firstPID = await pid(firstURL)
        let secondPID = await pid(secondURL)
        precondition(firstPID != nil && secondPID != nil && firstPID != secondPID)
        service.stop()
        service.stop()
        var alive = await pid(firstURL)
        for _ in 0..<50 where alive != nil {
            try await Task.sleep(for: .milliseconds(20))
            alive = await pid(firstURL)
        }
        let unaffected = await pid(secondURL)
        precondition(alive == nil && unaffected == secondPID && !exited)
        precondition(!FileManager.default.fileExists(atPath: temp.appendingPathComponent("__pycache__").path))
        print("Local service tests passed")
    }
}
