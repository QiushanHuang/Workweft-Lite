#!/bin/bash
# Tests bind their own ephemeral loopback sockets and require no running app or server.
set -euo pipefail
cd "$(dirname "$0")"
test_dir="$(mktemp -d "${TMPDIR:-/tmp}/workweft-tests.XXXXXX")"
trap 'rm -rf -- "$test_dir"' EXIT
mkdir "$test_dir/service"
python3 -I -B -S tests/test_resources.py
python="$(python3 -I -B -S -c 'import sys; assert sys.version_info >= (3,10), "Python 3.10+ required"; print(sys.executable)')"
compiler=(xcrun --sdk macosx swiftc -swift-version 6 -module-cache-path "$test_dir/cache")
"${compiler[@]}" Endpoint.swift tests/EndpointTests.swift -o "$test_dir/EndpointTests"
"$test_dir/EndpointTests"
"${compiler[@]}" Endpoint.swift LocalService.swift tests/LocalServiceTests.swift -o "$test_dir/LocalServiceTests"
"$test_dir/LocalServiceTests" "$test_dir/service" "$python"
if [[ "${1:-}" == "--ui" ]]; then
    python3 -I -B -S stage_resources.py "$test_dir/site"
    "${compiler[@]}" {Endpoint,LocalService,Downloads,Page,TabStrip,Window,App}.swift \
        tests/WorkspaceTests.swift -o "$test_dir/WorkspaceTests"
    "$test_dir/WorkspaceTests" "$test_dir/site" "$python"
fi
