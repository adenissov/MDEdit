# MDEdit 0.1.0-rc.1 — results sheet

Date: 2026-11-15. Milestone 10 (ARCHITECTURE §16 row 10). Raw data: `6-milestones/evidence/M10/`.

## The release candidate

| | |
|---|---|
| File | `mdedit/target/release/mdedit.exe` (built by `npm run tauri:build` in `mdedit/ui`, `--no-bundle`: no installer, ARCHITECTURE §12.4) |
| Version | 0.1.0-rc.1 (file and product version in the exe's version resource; Help > About) |
| Size | 20,827,136 bytes (19.86 MiB) |
| SHA-256 | `06F0E88DC71CFADCC6FFD026B2555FB5F3F86BE5C104057A6E7C2FFB33432141` |
| Signature | none (NF-7; `Get-AuthenticodeSignature`: NotSigned) |
| Test-only code | none of `e2e_clipboard`, `e2e_drop`, `e2e_dialog_answer`, `e2e_context_menu`, `MDEDIT_E2E`, `MDEDIT_E2E_TIMING`, `MDEDIT_WEBVIEW_DATA`, `MDEDIT_LOCAL_DATA`, `MDEDIT_SETTINGS_DIR`, `MDEDIT_INSTANCE`, `mdedit-e2e-env.json`, `MDEditTest`, `mdetest`, `MDEdit.Test`, `mdedit-e2etest.exe` is in the exe (ASCII and UTF-16 search: 0 each). `MDEDIT_WEBVIEW_DATA` was found once in the first RC build (a variable read and then ignored); fixed in `docwin.rs` before this build. The page's test hooks (`window.mdedit`, `mdeditSanitize`) are absent from the release bundle `ui/dist` (the frontend is compressed inside the exe, so it is checked before compression). |

## Machine and method

| | |
|---|---|
| PC | the test PC: a 2015 dual-core laptop CPU, 2 cores / 4 threads, 2.2 GHz (2015 laptop part, below F-10's "mid-range PC"; prototype RESULTS.md estimates about half a current mid-range CPU's single-thread speed), limited RAM (about 2–3 GB free during the runs), SSD |
| OS | Windows 11 |
| WebView2 | 157.0.4341.46 |
| Load | ordinary background programs (browser, terminal, cloud sync) running; no build, suite or fuzz running during the timed runs below unless stated |
| Cold start and open time | `e2e/coldstart.ps1`: wall time from process creation to the moment the process has a visible window titled "… MDEdit". The window is created hidden and shown by the page after the document is rendered (§7.6), so this is "an editable window with the document". The **shipped exe** (`-Release`): copied to a fresh folder per series (its portable settings go there) and started directly (not through the shell) with `LOCALAPPDATA` pointing into that folder (recovery and WebView2 data), so nothing of the user's is used or recorded. Run 1 of each series has a new WebView2 profile ("first start ever"); runs 2–6 reuse it ("warm"). 3 rounds × 6 runs for NF-1; 6 runs per document and view for F-10. A truly cold start (operating-system file cache empty, after a reboot) was not measured: it needs a reboot of the user's PC. |
| Typing latency | `e2e/run10.mjs` `perf` (e2e build, WebDriver): the window brought to the front; the caret placed by a real click at 5 %, 50 % and 95 % of the document; 20 letters typed at each place (60 per document and view) at about 8 keys per second as trusted WebDriver key events; per key the **Event Timing** duration (the longest entry of the key's interaction: from the hardware timestamp to the next frame presented; entries under 16 ms are not reported and count as 8 ms, as in prototype P1). Also the next-frame time (keydown to the end of the next frame). Spell check on (the app's default). |
| Memory | after open + 5 s and after typing: the sum over the process tree (mdedit.exe and its 6 WebView2 processes) of private bytes, and of working sets (the latter counts shared pages more than once). |

## F-10 — 500 KB opens in the formatted view in under 2 s; typing latency under 50 ms; above 2 MB raw view

Open time (shipped exe, process creation → window shown with the document; ms; warm runs 2–6: min / median / max; first start with a new WebView2 profile):

| Document | View | Warm min / median / max | First start | Target < 2,000 | 
|---|---|---|---|---|
| prose 500 KB | formatted | 1,360 / **1,414** / 1,737 | 2,103 | **pass** (warm); first start misses by 0.1 s |
| prose 500 KB | raw (`--raw`) | 1,330 / **1,374** / 1,451 | 2,066 | **pass** (warm) |
| tables and lists 500 KB | formatted | 1,870 / **1,914** / 2,004 | 2,774 | **pass, tight** (median 86 ms under; one run of five 4 ms over) |
| tables and lists 500 KB | raw | 1,283 / **1,337** / 1,466 | 2,118 | **pass** (warm) |
| one paragraph 500 KB | formatted | 1,254 / **1,286** / 1,385 | 2,023 | **pass** (warm) |
| one paragraph 500 KB | raw (plain-text mode) | 1,508 / **1,607** / 2,108 | 2,242 | **pass** (median) |
| prose 2 MB (2,000,073 bytes, opens formatted: under the 2 MiB limit) | formatted | 2,171 / **2,282** / 2,295 | 3,094 | outside F-10's 500 KB; **miss** if read as a target |
| prose 2 MB | raw | 1,423 / **1,484** / 1,568 | 2,360 | **pass** |

These times include the whole application start (NF-1 below, about 1.2 s), so the document's own share is
0.1–0.7 s. The "first start" column is the first launch after copying the exe (WebView2 creates its
profile); every later start is "warm".

Typing latency (e2e build, Event Timing per key, ms, 60 keys per row; next-frame p95 in brackets):

| Document | View | p50 | **p95** | max | Target p95 < 50 |
|---|---|---|---|---|---|
| prose 500 KB | formatted | 32 | **40** (31) | 72 | **pass** |
| prose 500 KB | raw | 24 | **32** (26) | 48 | **pass** |
| tables and lists 500 KB | formatted | 32 | **32** (25) | 56 | **pass** (the prototype missed this one: 64–72 ms; content-visibility on every block) |
| tables and lists 500 KB | raw | 16 | **32** (23) | 56 | **pass** |
| one paragraph 500 KB | formatted | 112 | **192** (196) | 208 | **miss** by 142 ms (the prototype measured seconds per key; Chromium lays out the whole paragraph on every key) |
| one paragraph 500 KB | raw (plain-text mode) | 32 | **40** (26) | 72 | **pass** |
| prose 2 MB | formatted | 80 | **120** (116) | 120 | **miss** (outside F-10's 500 KB; opens formatted because it is under 2 MiB) |
| prose 2 MB | raw | 32 | **32** (23) | 40 | **pass** |

The same measurement in an earlier run of the suite (`evidence/M10/run10` is the second run) gave the same
p95 for every row but one (2 MB raw: 48 instead of 32); the 500 KB paragraph in the formatted view was not
measured there (the caret click missed; fixed). Measurement floor on this machine: prototype P1 measured p50 16 / p95 32 ms
on a 0.5 KB document; Event Timing rounds to 8 ms.

**F-10 verdict:** open < 2 s **pass** for every 500 KB document in both views (warm; tables tight;
the very first start after copying the exe takes 2.0–2.8 s); typing p95 < 50 ms **pass** for prose and for
tables and lists in the formatted view and for everything in the raw view; **miss** for a 500 KB single
paragraph in the formatted view (192 ms; known since the prototype, ARCHITECTURE §16 allows reporting it).
Above 2 MiB a file opens in the raw view (contract B19); a 2 MB file just under 2 MiB opens formatted and
types at 120 ms p95 — see "decisions for the user".

## NF-1 — cold start to an editable window under 1.5 s

Shipped exe, untitled window and a 20 KB README (`corpus/c5/docs/sharkdp--fd--readme.md`), 3 rounds × 6 runs
each, quiet machine (`evidence/M10/coldstart.txt`):

| Start | Runs | min | **median** | max | Target < 1,500 |
|---|---|---|---|---|---|
| untitled, warm | 15 | 1,121 | **1,205** | 1,835 | **pass** (13 of 15 under 1.5 s) |
| README, warm | 15 | 1,150 | **1,321** | 1,606 | **pass** (11 of 15 under 1.5 s) |
| first start ever (new WebView2 profile) | 6 | 1,947 | 2,056 | 2,636 | **miss** by about 0.5 s (once per copy of the exe) |

Where the time goes (e2e build's timing marks, ms since process creation, quiet run; `coldstart.ps1`
prints them): `main` 19, settings and file read and parse done 48–65, **WebView2 environment and window
built 940–990** (WebView2's browser process start: about 0.9 s, outside MDEdit's code), page loaded and its
script run until `session_init` 1,180–1,270 (about 270 ms: HTML 130 ms, the 836 KB main script fetched in
45 ms and evaluated in about 200 ms), document sent 1,190–1,285, window shown 1,280–1,357 (editor built
and painted, about 80 ms). A CPU profile of a page load (DevTools protocol) shows about 100 ms in MDEdit's
JavaScript, of which most is building the editor, and 220–290 ms in the engine's own work (parsing,
compiling, style and layout).

Improving it: WebView2's 0.9 s cannot be shortened by MDEdit. The rest could lose perhaps 50–100 ms by
splitting the main script (CodeMirror's view, the shell's dialogs) into lazily loaded parts; that changes
the controller's synchronous model the contract driver uses (milestone 4 deviation 5), so it was not done
in the release candidate. Under load (a build or a test suite running) the same exe measured 1.6–2.1 s
(`open-time` runs during the helper's fuzzing, not kept as evidence of NF-1).

**NF-1 verdict:** **pass** for a normal (warm) start on a quiet machine: median 1.21 s untitled, 1.32 s with
a document, with single runs up to 1.8 s; **miss** by about 0.5 s on the very first start of a copy and on a
busy machine.

## NF-2 — portable package under 30 MB; memory

| | Measured | Target | |
|---|---|---|---|
| Executable (the whole package) | **20,827,136 bytes = 19.9 MiB (20.8 MB)** | < 30 MB | **pass** (9.2 MB to spare) |
| e2e build (not shipped) | 23.7 MB | — | — |

Memory with the C7 documents (no target in the requirements; private bytes of the process tree after
typing, working set in brackets, MB; e2e build):

| Document | Formatted | Raw |
|---|---|---|
| prose 500 KB | 266 (461) | 206 (393) |
| tables and lists 500 KB | 319 (507) | 241 (423) |
| one paragraph 500 KB | 364 (553) | 253 (435) |
| prose 2 MB | 447 (634) | 279 (461) |

The JS heap is 7–35 MB; the rest is WebView2's processes (renderer DOM and layout, GPU, browser).

## NF-3 — security (sanitizing, CSP, no remote code, image access)

| Check | Result |
|---|---|
| Sanitizer vectors (P12): 40 vectors (19 added in milestone 10) through DOMPurify (view) and ammonia (export) | **pass**: no script, handler or remote reference survives in either (`ui/src/render/sanitize.test.ts`, `mdedit-core` `the_shared_vectors_pass`); the two agree on 39 of 40; the mutation-XSS vector is parsed differently, both outputs inert (`evidence/M10/p12-sanitizer-outputs.txt`) |
| Image protocol | **pass**: only image bytes (by content, not name) are served; network paths need the user's permission; `..`, `\\?\`, `\\.\`, alternate data streams and device names are refused (`evidence/M10/p12-image-protocol.txt`) |
| CSP | `default-src 'none'; script-src 'self'` … (`tauri.conf.json`), unchanged since milestone 7 |
| End-to-end flow 10 (a document with `<script>`, `onerror=`, `javascript:` sets no flag) | **pass** (`run7.mjs`, features) |

## NF-4 — atomic save

Saves write a temp file and replace (§8.3); end-to-end flows 1, 6, 7 (`run5.mjs`, 217 of 217) and the
contract suite's save checks pass. **pass**.

## NF-5 — accessibility

| Check | Result |
|---|---|
| axe-core 4.14.0 (WCAG 2.0/2.1/2.2 A and AA, best practice) on 29 states of the shell | **0 violations** after the milestone 10 fixes. Left with a reason: `region` (the menu bar, toolbar and info bars are application chrome, not page landmarks); on one element each: `page-has-heading-one` (whether the user's document has a level-one heading) and `scrollable-region-focusable` on the raw view's scroller (its textbox takes the focus) |
| Roles and names (Chromium's accessibility tree, what Narrator reads) | menu bar, toolbar "Formatting" with 15 named buttons and pressed states, formatted view "Document" (multi-line textbox), raw view "Markdown source", status bar (landmark, not a live region), main landmark: **pass** |
| Keyboard only | every menu, every dialog, F6 panes, toolbar arrows, focus always visible: **pass** (`run10` keys, 50 checks) plus `run6`'s walk of every command (184 checks) |
| Contrast themes (emulated `forced-colors`, dark and light palettes) | every visible text ≥ 4.5:1, Highlight for pressed and focused, Mark for find matches, LinkText for links, frames for tables, alerts and code: **pass** (`run10` contrast, 22 checks) |
| Narrator, a real Windows contrast theme | manual checklist sections E and F |

## NF-6 — testing

| | Result |
|---|---|
| Contract suite (runner, suite + holdout + properties) | 409 of 409; must 0/828 failures, should 0/180 |
| `cargo test --workspace` | 174 passed, 1 ignored (P11 and P12 tests included) |
| `npm test` (ui) | 127 passed |
| Fuzz | seeds 1–40: 19,520 saves, 98.8 % accepted at level 0, 0 crashes, 0 undo mismatches, 52 fidelity warnings, all in triaged kinds (`evidence/M10/fuzz-summary.txt`) |
| End-to-end (`e2e/all.mjs`, one suite at a time) | run (flows 3, 4) all pass; run5 217/217; run6 184/184; run7 105/105; run8 98/98; run9 65/65 (with the real-shell section); run10 135/135 — see M10-REPORT §3 for the order of runs and the two fixes made between them |

## NF-7 — unsigned, private use

The exe is unsigned (`NotSigned`); the README says what SmartScreen shows on another PC. **As required.**

## Decisions for the user

1. **Files between 500 KB and 2 MiB in the formatted view.** A 2 MB file opens formatted (2,000,073 <
   2,097,152 bytes) and types at 120 ms p95; a long single paragraph types at about 190 ms even at 500 KB.
   Options: keep B19's 2 MiB rule (current); lower the raw-view threshold; or the prototype's
   structure-based rule (raw view for a paragraph over ~10 KB), which BRIEF §5 keeps for your decision.
2. **First start after copying the exe** takes 2.0–2.8 s (WebView2 creates its profile once). Accept, or
   pursue a smaller main script (est. 50–100 ms) in a later release.
