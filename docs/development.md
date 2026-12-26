# Development and verification

Run the commands below in a fresh checkout on macOS or Linux. The core uses Python 3.10+ and native browser modules. Use a recent browser with popovers, modules, container queries and the Fetch API. There is no asset compilation step.

## Automated checks

```sh
python3 -B -m unittest discover -s tests -v
node --test tests/*.test.mjs
```

The Python suite creates temporary loopback listeners and state directories. The MCP subprocess test is skipped when the [optional SDK](mcp.md) is absent. Use Node.js 22.12+ or 24 for the JavaScript tests.

To exercise the browser flows with an existing Chrome installation, install Playwright locally in a disposable checkout and run the following commands.

```sh
npm install --no-save --package-lock=false playwright
CHROME_CHANNEL=chrome node tests/browser.cjs
CHROME_CHANNEL=chrome node tests/projects-browser.cjs
CHROME_CHANNEL=chrome node tests/responsive-browser.cjs
```

The browser test starts a fresh service and uses only a temporary copy of the demo. It checks board editing and switching, keyboard navigation, job links, refresh recovery, report selection, cross-window notes, search, split views and 24 viewport/route combinations. It flags unexpected network requests. The project suite checks two inputs with overlapping report IDs, a local plan and a restart, scope conflicts, manual progress, project-aware handoff text, separate split panes and fixed-volume sync.

The responsive suite checks inside the device panel as well as the viewport. It measures a four-item task beside six devices, scaled type, long boards, fixed placement, host reordering, task search, keyboard focus and a dragged divider.

On macOS with Swift 6 and the macOS SDK, run `bash desktop/test.sh --ui`. This starts test windows on isolated ports. See the [macOS guide](../desktop/README.md) for packaging and shortcuts.

## Source map

| Path | Responsibility |
| --- | --- |
| `snapshots.py` | Read a bounded JSON file, validate references and totals, preserve the last valid observation |
| `projects.py` | Input catalog, remembered selection, local project and progress records, revision checks |
| `task_monitor.py` | CLI, loopback server, resource allowlist, response caching |
| `dashboard.py`, `observer_boards.py` | Presentation models, board validation and finite layout commands |
| `workspace_prefs.py`, `annotations.py`, `annotation_bridge.py` | Revisioned layout, local SQLite annotations and the report selection bridge |
| `web/` | UI, charting, reading, conversation marks and independent split panes |
| `monitor_tui.py` | Terminal rendering, navigation and one-shot output |
| `desktop/` | AppKit windows, WebKit, service lifetime and bundle creation |
| `workweft_mcp.py` | Five optional read-only stdio tools for project-scoped inspection |

## Public release checklist

- Validate `examples/minimal.json`, `examples/demo.json` and `examples/development.json`. Compare the bundled examples with `python3 examples/make_demo.py` and `python3 examples/make_demo.py --development`. The desktop staging step checks the expected fingerprint so a modified example cannot silently ship.
- Review the staged paths, user data, screenshot content and license notices. Keep state files, environment files, local application bundles and credentials outside Git. Check the staged contents even when the ignore rules are in place.
- Build from a clean tree. Package only the paths in `desktop-resources.txt` as service resources. Check both slices of the universal executable and verify the bundle signature after extraction.
- Run the tests against the clean tree, publish the corresponding commit and verify the downloaded release artifacts against `SHA256SUMS`.
