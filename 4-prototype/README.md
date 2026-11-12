# MDEdit measurement prototype (throwaway)

Milestone 1 a, b, e of `2-architecture/ARCHITECTURE.md` §16; experiments P1, P4, P5, P7, P8 of
`2-architecture/JUDGEMENT.md` §10. Results: [`RESULTS.md`](RESULTS.md). Raw data: `results/*.json`.

This code is not the product. It exists to measure; do not build on it.

## What is here

| Path | What |
|---|---|
| `src-tauri/` | Tauri 2.12.5 app (`mdedit-proto.exe`). `md.rs`: minimal pulldown-cmark 0.13 → ProseMirror JSON (with a `sid` per block). `main.rs`: commands, the `mdimg` image protocol with the network gate, window creation (CSP from `tauri.conf.json`). `win.rs`: WebView2 spikes through webview2-com 0.39.1 — `ContextMenuRequested` with a deferral and custom items, `AcceleratorKeyPressed` for Alt/F10, `SendInput` into our own window, `GetDriveTypeW`, process creation time. |
| `.cargo/config.toml` | `+crt-static` (static C runtime). |
| `src/` | Frontend (Vite 8, no framework). `schema.ts` minimal schema; `pm.ts` ProseMirror open + timing, image node view; `cm.ts` CodeMirror 6 raw view (lazy chunk); `render.ts` KaTeX 0.18.11 + Mermaid 12.3.0 tests (lazy chunk); `main.ts` HTML menu bar with Alt/F10, context-menu spec sender, `window.proto` driver API; `util.ts` latency probes. |
| `tools/gen-docs.mjs` | Generates the C7-style documents into `docs/` (git-ignored, deterministic). |
| `tools/cdp.mjs` | Launches the exe with `--remote-debugging-port` and drives it over the Chrome DevTools Protocol. |
| `tools/run-p1.mjs` … `run-p8.mjs` | One script per experiment; each writes `results/<name>.json`. |
| `tools/uia-menu.ps1` | UI Automation: lists / invokes items of the open native context menu of our process tree. |
| `tools/smb-watch.ps1` | Polls the TCP table every ~10 ms and records new connections to port 445. |
| `tools/capture-window.ps1` | Real screen capture of our window (shows native pop-ups such as the context menu). |
| `tools/summarize-p1.mjs` | Prints the P1 tables from `results/p1-<tag>.json`. |
| `tools/probe-focus.mjs`, `probe-focus2.mjs` | P4 follow-ups: spell checking vs. programmatic focus, click, typing (screenshots `results/p4-focus-*.png`). |
| `tools/probe-single.mjs` | P1 follow-up: the 500 KB paragraph in a plain contenteditable (no ProseMirror). |
| `tools/probe-csp.mjs` | P7 follow-up: effective CSP as delivered by Tauri, eval / inline-script probes. |

## Prerequisites

Rust ≥ 1.90 with the MSVC toolchain (tested: 1.99.1), Visual Studio Build Tools (for `link.exe`; `dumpbin` is used by P7 if present), Node 24, WebView2 Runtime. Everything else is a local npm / cargo dependency.

## Build

```
cd 4-prototype
npm install
node tools/make-icon.mjs      # placeholder icon + docs/test.png
node tools/gen-docs.mjs       # docs/prose-500k.md, tables-500k.md, single-500k.txt, raw-2mib.md, p4-spell.md
npx tauri build --no-bundle   # -> src-tauri/target/release/mdedit-proto.exe (release, LTO, static CRT)
```

## Re-run the measurements

Each script starts the exe itself, opens one window on the desktop, and closes it (and its WebView2
processes) at the end. Leave the machine idle while they run; P4 needs the window in the foreground
for a few seconds (it brings it there itself and only sends OS input while it is the foreground window).

| Experiment | Command | Takes |
|---|---|---|
| P1 open time + typing latency | `node tools/run-p1.mjs` — options: `--only=tiny,prose,tables,single,raw,single-cm,single-cm-plain,prose2m-cm`, `--configs=0,1,2,3` (spell on/off × content-visibility off/on), `--keys=70` per position, `--opens=3`, `--cap=3000` (abandon a position when one key blocks longer), `--css="…"` (inject a CSS lever), `--extra=file.md,…` (more documents from `docs/`), `--tag=name` (output `results/p1-<tag>.json`, saved after every configuration). Then `node tools/summarize-p1.mjs <tag …>`. | ~15 min per 12 configurations; the giant paragraph needs `--keys=20` |
| P4 spell check, context menu, Alt/F10 | `node tools/run-p4.mjs` | ~2 min |
| P5 image protocol + network gate | `node tools/run-p5.mjs` (no open SMB connection to 127.0.0.1 / ::1 may exist beforehand; the script records the baseline) | ~1 min |
| P7 Mermaid/KaTeX under CSP, size, cold start | `node tools/run-p7.mjs [--runs=10]` | ~2 min |
| P8 zoom | `node tools/run-p8.mjs` | ~30 s |

The runs behind RESULTS.md:

```
node tools/run-p1.mjs --tag=main --only=tiny,prose,tables
node tools/run-p1.mjs --tag=single --only=single --configs=0,1 --keys=20
node tools/run-p1.mjs --tag=raw --only=raw
node tools/run-p1.mjs --tag=tables-fixed --only=tables --configs=2,3 --css="#editor .ProseMirror table { table-layout: fixed; width: 100%; }"
node tools/run-p1.mjs --tag=scale --extra=tables-250k.md,tables-125k.md,prose-1m.md --only=tables-125k.md,tables-250k.md,prose-1m.md --configs=2,3
node tools/run-p1.mjs --tag=single-sweep --extra=single-20k.txt,single-50k.txt,single-100k.txt --only=single-20k.txt,single-50k.txt,single-100k.txt --configs=0 --keys=20
node tools/run-p1.mjs --tag=single-sweep-small --extra=single-2k.txt,single-5k.txt,single-10k.txt --only=single-2k.txt,single-5k.txt,single-10k.txt --configs=0 --keys=30
node tools/run-p1.mjs --tag=softbreak-contents --extra=single-20k.txt,single-100k.txt --only=single-20k.txt,single-100k.txt --configs=0 --keys=20 --css=".ProseMirror .sb { display: contents; }"
node tools/run-p1.mjs --tag=cm-levers --only=single-cm,prose2m-cm --configs=0
node tools/run-p1.mjs --tag=cm-plain --only=single-cm-plain --configs=0
node tools/probe-single.mjs
node tools/run-p4.mjs ; node tools/probe-focus.mjs ; node tools/probe-focus2.mjs
node tools/run-p5.mjs
node tools/run-p7.mjs ; node tools/run-p7.mjs --skip-cold ; node tools/probe-csp.mjs
node tools/run-p8.mjs
```

Pitfalls found while building the drivers (keep them in the real test suite):
- CDP `Runtime.evaluate` ignores the page's CSP eval rule unless `allowUnsafeEvalBlockedByCSP: false` is passed (`tools/cdp.mjs` does).
- Spell checking needs an active window and no programmatic `focus()` before the user's first click; P1 and P4 bring the window to the front and place the caret with a click.
- A second instance started while the first one's WebView2 processes are still closing fails with "The requested resource is in use" (shared user-data folder); use a separate `PROTO_DATA_DIR` or wait.

### How the numbers are taken

- **Open time** (P1): `performance.now()` around the whole path inside the page: `invoke("open_doc")` (Rust reads, parses with pulldown-cmark, builds and serializes the JSON tree, returns raw bytes) → `JSON.parse` → `Node.fromJSON` → `EditorState.create` → `new EditorView` → forced style/layout → next frame painted (rAF + message). A 2.5 s "settle" window after that records long tasks (idle spell checking, lazy layout). Each configuration is opened three times, each after a page reload.
- **Typing latency** (P1): keystrokes are sent with CDP `Input.dispatchKeyEvent` (trusted events through the browser's input pipeline) at 10 per second, 70 at each of start, middle and end of the document. Two measures per keystroke: *next paint* = from the `keydown` event's timestamp to the end of the next frame (rAF + MessageChannel), and **Event Timing** entries (`PerformanceObserver` type `event`, `durationThreshold: 16`, the spec minimum: only events ≥ 16 ms are reported; their duration is rounded to 8 ms).
- **Spell check** (P4): screenshots over CDP; red pixels counted under the bounding box of each probe word (`results/p4-*.png` for a human look).
- **Context menu** (P4): right-click via CDP; the native handler logs the default items, takes a deferral, waits for the page's item list (sent from the `contextmenu` DOM listener over IPC), edits the menu, completes. UI Automation reads the menu that is actually on screen and invokes the custom item.
- **Alt / F10** (P4): both CDP key events and real `SendInput` keys; the page logs keydown/keyup and menu-bar state; the native `AcceleratorKeyPressed` handler logs what it sees (log-only and "mark handled + forward" modes).
- **Network gate** (P5): local HTTP test server on `127.0.0.1:<random port>` logs every request; `smb-watch.ps1` records every new TCP connection to port 445; the handler logs its decision per request. Phase 1 before allowing, CSP-bypass injection, phase 2 after `allow_remote(true)` (positive control).
- **Cold start** (P7): the exe is started 10 times with `PROTO_EXIT_AFTER_STARTUP`; the page reports `performance.timeOrigin`, paint timings and the time its empty editor was painted; Rust adds its own process creation time (`GetProcessTimes`). Run 1 uses a fresh WebView2 user-data folder (first launch ever).

### Environment variables understood by the exe

`PROTO_CDP_PORT` (remote debugging), `PROTO_NO_THROTTLE` (disable occlusion/background throttling so measurements do not depend on the window being uncovered), `PROTO_DATA_DIR` (WebView2 user-data folder; default `target/release/proto-webview2-data`), `PROTO_STARTUP_FILE` + `PROTO_EXIT_AFTER_STARTUP` (cold start), `PROTO_ACCEL_FORWARD` (Alt/F10 via `AcceleratorKeyPressed`), `PROTO_VERBOSE` (native log to stderr).
