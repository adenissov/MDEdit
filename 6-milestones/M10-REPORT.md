# Milestone 10 report — Hardening

Date: 2026-11-14/15. Base: commit 0814f24; range `0814f24..HEAD` (14 commits). Brief: `6-milestones/BRIEF.md`.
ARCHITECTURE §16 row 10: accessibility pass, contrast themes, full end-to-end suite, performance gates,
fuzzing time, P11 and P12 triage, manual checklist. **Ends with:** a release candidate with a results
sheet for F-10, NF-1, NF-2. The core items (P11, P12, fuzz, M7 F10) were done by a helper agent of this
milestone on the same branch (commits `e8d3d33`, `f2e88c2`, `d2c57c3`, `63f041b`, `7c99165`).

## 1. Done

| Item | What | Where |
|---|---|---|
| NF-5 accessibility pass (§11.9) | axe-core 4.14.0 (WCAG 2.0/2.1/2.2 A and AA plus best practice) on 29 states of the shell: window in both views and both themes, every menu and a submenu, the toolbar's heading list, the status bar's two menus, eight dialogs, the save prompt, find and replace with matches, three info bars. Roles and names read from Chromium's accessibility tree (what UI Automation and Narrator get). **Fixes:** the views are in `<main>`; the status bar is a `contentinfo` landmark named "Status bar" and **no longer a live region** (with `role=status` on the whole bar a screen reader would announce the word count and caret position after every key; now only the notice is `role=status`); the heading list's accessible name contains its visible text ("Heading 1, Paragraph style", WCAG 2.5.3); the formatted view is `role=textbox aria-multiline=true` as §11.9 says; task checkboxes are named ("Done"); the focused menu item's shortcut text reaches 4.5:1; muted form text and the raw view's syntax colour reach 4.5:1 (light and dark); the find bar's option faces (Aa, ab, .*) are drawn by CSS, the names are their labels. | `ui/src/App.svelte`, `shell/statusbar.ts`, `shell/toolbar.ts`, `shell/findbar.ts`, `app/editor.ts`, `pm/schema.ts`, `main.ts`, `strings/en.json`, `app/window.css` |
| Keyboard-only pass (UI-7, NF-5) | Extends `run6.mjs` (which runs every command by access keys and shortcut, 184 checks) with where the focus goes: F10 → menu bar; Down opens File on its first item; Down / Up walk every menu; Right opens the next; Esc, Esc returns to the editor; each of eight dialogs: focus starts inside, Tab / Shift+Tab stay inside, every focused control shows a visible focus, Esc closes and the editor has the focus again; F6 visits menu bar, toolbar, info bar, editor, status bar; the toolbar's Right / End / Home. No product change needed. | `e2e/hardening.mjs` `keyboardPass` |
| Contrast themes (NF-5, §11.6) | Emulated in the page with the DevTools protocol (`Emulation.setEmulatedMedia`: `forced-colors: active` with the dark and the light palette), through the debugging port Edge WebDriver already has; **Windows' theme is never read or changed**. Checks: every visible text ≥ 4.5:1 on its background (chrome and document, both views); pressed toolbar buttons and focused menu items in Highlight; icons in the text colour; focus rings; the Settings dialog framed; find matches in Mark, the current one in Highlight; table borders, the alert bar, code blocks framed; links in LinkText. **Fixes:** find matches in the raw view and the current match (both views), links inside the editor (they were CanvasText), code-block frames. | `e2e/cdp.mjs`, `hardening.mjs` `contrast`, `app/window.css` |
| Full end-to-end suite | `e2e/all.mjs`: every suite (`run`, `run5` … `run10`) one at a time; before each, every process a suite can leave (the e2e exe, its WebView2 processes, tauri-driver, Edge WebDriver) is ended, and the next waits for 1,200 MB free (skipped after two minutes, no retry loop); output streamed; one summary. | `e2e/all.mjs` |
| Performance gates (F-10, NF-1, NF-2) | `run10.mjs` `perf`: each C7 document in both views: Event Timing per key at 5 / 50 / 95 % of the document, next-frame time, memory of the process tree, JS heap. Open time and cold start by `coldstart.ps1` without WebDriver (WebDriver's debugging attach slows WebView2's start by 1–10 s, so its open times are not used): now starts the exe directly (no shell), takes `-AppArgs` (`--raw`), and `-Release` measures the **shipped** exe in a private folder with `LOCALAPPDATA` redirected, then removes Windows' display-name cache values of its copies. | `hardening.mjs` `perf`, `e2e/coldstart.ps1`; `RESULTS-RC.md` |
| Fuzzing time (helper) | Seeds 1–40: 19,520 saves, 98.8 % accepted at level 0, 0 crashes, 0 undo mismatches, 52 fidelity warnings. Kinds: **D fixed** (reference definitions at the start of a list item or quote were missing from the tree; test fails on the old code); **A** (48) emphasis delimiters that flanking rules cannot open or close there — not expressible in Markdown (the base's known class, CONTEST-REPORT §4); **B** (3) a task box on an item whose first block is not a paragraph — not expressible in GFM; **C** (1) an item holding only a hard break. Seeds 1–3: 1 / 0 / 2, kinds A; none; A+B (the base's known failures), no new kind. | `crates/mdedit-core/src/parse/extents.rs`; `evidence/M10/fuzz-*.txt` |
| P11 (helper) | Block skeleton and text of every text block, MDEdit's parse against comrak 0.59.0 with the runner's own GitHub options and B14–B16 (the runner crate as a dev-dependency; nothing copied, runner unchanged) on 1,134 documents (C1 652, C5 28, the visible suite's 454 input and target texts; C2–C4 do not exist in `corpus/`). Differences adjudicated with cmark-gfm 0.29.0.gfm.13. The test fails on an untriaged difference or a stale list entry. **Found and fixed:** `<a id="x"></a>` anchors (4 C5 documents) vanished from the tree, so editing their paragraph deleted them silently. **Listed (4):** an unreferenced footnote definition (2 cases; comrak and GitHub drop it when rendering, MDEdit must keep it); `H~2~O` (pulldown-cmark does not strike a single-tilde run inside a word); `[a][^1]` (pulldown makes `[a]` a link, GitHub does not). All rendering-only; bytes unchanged. | `crates/mdedit-core/tests/p11_dialect.rs`, `p11_known.txt`, `parse/html_pair.rs`; `evidence/M10/p11-*.txt` |
| P12 (helper) | 40 vectors (19 added: SVG and MathML links, `srcset`, `style` url/expression, `@import`, `formaction`, `xlink:href`, meta refresh, `<base>`, encoded `javascript:`, non-image `data:`, `object`/`embed`, `<link>`, `ping`/`lowsrc`/`background`, `file:`/`ms-settings:`/`search-ms:`, mutation XSS, handlers on allowed elements). DOMPurify and ammonia: nothing executable or remote survives; they agree on 39 of 40 (the mutation-XSS vector: parsers differ, both inert). **Image protocol hardened:** alternate data streams (`a.png:evil`) and reserved device names (NUL, CON, COM1 …) are refused before any open; tests for content sniffing, gated network paths, `..`, `\\?\`, `\\.\`. | `ui/src/render/sanitize-vectors.json`, `src-tauri/src/images.rs`, `protocol.rs`; `evidence/M10/p12-*.txt` |
| M7 review F10 (helper) | **Fixed:** at escalation levels 1–3 an untouched ordered item keeps its number; at levels 1–2 a table keeps its style. Level 3 (the last resort) still writes the default table style. P-15 / P-16's known-failure counting removed: such cases now fail. Tests `an_escalated_list_keeps_its_item_numbers`, `an_escalated_table_keeps_its_style` fail on the old code. ARCHITECTURE §4.4 note. | `crates/mdedit-core/src/emit/walker.rs`, `ui/src/properties.test.ts` |
| M8 wide formula | A display formula wider than the printed text is scaled to fit (measured on the overlay laid out off screen at the text width; not below 40 %). | `ui/src/app/export.ts` `fitWideFormulas`; run8 `pages` checks |
| M8 F14 (uncancellable print step) | Documented: README "Known limitations" and manual checklist section I. | — |
| Manual checklist | One consolidated list: prerequisites, 16 sections A–P, 114 steps, each with what to do, the expected result and a box (registration on a clean machine with the M9 review additions, two monitors, physical keys and mouse, non-US layouts, follow-Windows theme and contrast themes, Narrator, spell check with a mouse, Word / Google Docs paste, printing to a printer of the user's choice, DOCX in current Word and LibreOffice, github.com comparison, remote images over HTTPS, links / network drives / large files, crash recovery and the crash-loop guard, missing WebView2, cleanup). | `6-milestones/MANUAL-CHECKLIST.md` |
| Release candidate | Version **0.1.0-rc.1** (`tauri.conf.json`; the exe's version resource and Help > About). README: running, where settings, recovery and WebView2 data live, registering, building and testing, known limitations. A test-only variable name (`MDEDIT_WEBVIEW_DATA`) was found in the first RC build and removed (`docwin.rs`). | `mdedit/README.md`, `src-tauri/tauri.conf.json`, `src-tauri/src/docwin.rs` |

## 2. "Ends with": release candidate and results sheet

- **Release candidate:** `mdedit/target/release/mdedit.exe`, rebuilt after the review fixes from commit
  `08ff841` with `git status --porcelain` empty: **20,827,136 bytes**, SHA-256
  `6D40A629842933F840984827E4C311891F3885BE3D347D722C72DE4DE4F373CB`, version 0.1.0-rc.1, unsigned (the first
  RC build, `06F0E88D…`, is superseded).
  Test-only names in the exe: 0 each for the brief's list plus `e2e_context_menu`, `MDEDIT_E2E_TIMING`,
  `MDEDIT_WEBVIEW_DATA`, `MDEDIT_LOCAL_DATA`, `MDEDIT_SETTINGS_DIR`, `MDEDIT_INSTANCE`.
- **Results sheet:** `6-milestones/RESULTS-RC.md`. Summary (machine: the test PC,
  Windows 11, WebView2 157):

| Target | Measured | Verdict |
|---|---|---|
| F-10 open 500 KB < 2 s (shipped exe, process start → document shown, warm medians) | prose 1.41 s formatted / 1.37 s raw; tables 1.91 / 1.34; one paragraph 1.29 / 1.61 | **pass** (tables tight); the first start after copying the exe: 2.0–2.8 s |
| F-10 typing p95 < 50 ms (Event Timing; 3 runs, median; review F1) | formatted: prose 48, tables 48, one paragraph **144**; raw: prose 48, tables 48, one paragraph **64** (32–64) | **marginal** (one 8-ms step under the limit, not robust) for prose and tables in both views; **miss** for the 500 KB single paragraph, formatted and (2 of 3 runs) raw |
| F-10 > 2 MB opens raw | **Not as worded:** contract B19 uses 2 MiB, so the 2,000,073-byte C7 file opens formatted (open 2.28 s, typing p95 112 ms); raw 1.48 s, 48 ms | as B19 specifies; decision 1 below |
| NF-1 cold start < 1.5 s (shipped exe, warm process starts) | earlier build, 3 rounds: untitled median **1.21 s** (14 of 15 under), document **1.32 s** (11 of 15; one round median 1.52 s); final build, 2 rounds: document 1.34 s (10 of 10), untitled 1.51 s (5 of 10); first start 1.98 s median | **met for warm starts only, marginally**; first start of a copy **missed** by ~0.5 s; a start after a reboot **not measured** |
| NF-2 package < 30 MB | 19.9 MiB (20.8 MB) | **pass** |
| NF-2 memory (no target) | 206–319 MB private for 500 KB documents, 279–447 MB for 2 MB (process tree) | reported |
| NF-3 … NF-7 | sanitizers, image protocol, CSP; atomic save; axe 0 violations, keyboard, contrast; tests; unsigned | **pass** (Narrator and a real contrast theme on the manual checklist) |

Where the cold-start time goes (e2e timing marks, quiet run): `main` 19 ms; settings, file read and parse
done by 48–65 ms; **WebView2 environment and window built at 940–990 ms** (WebView2's browser process start,
outside MDEdit); page HTML 130 ms, main script fetched in 45 ms and evaluated in about 200 ms, `session_init`
at 1,180–1,270 ms; document shown at 1,280–1,357 ms. A CPU profile of a page load shows about 100 ms of
MDEdit's JavaScript (mostly building the editor) and 220–290 ms of the engine's own parsing, compiling and
layout. Improving it further means splitting the 836 KB main script (CodeMirror's view, the shell's
dialogs) into lazy parts — an estimated 50–100 ms, at the price of making the controller's synchronous
model (which the contract driver uses, milestone 4 deviation 5) asynchronous. Not done in the release
candidate; NF-1 passes for warm starts without it.

## 3. Gates

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties), after the last code commit | **409 of 409; must 0/828, should 0/180**; 15 properties ok (P-15, P-16 not implemented in the runner) |
| `cargo test --workspace` | **174 passed, 0 failed, 1 ignored** |
| `npm test` (ui) | **127 passed** (10 files); `svelte-check` 0 errors |
| Fuzz seeds 1–3 | **1 / 0 / 2** failures (488 saves each; 98.8 / 99.4 / 99.0 % at level 0): the base's known kinds, no crash, no new kind |
| `npm run tauri:build` | built (20,827,136 bytes) |
| `e2e/all.mjs` (with `MDEDIT_E2E_SHELL_TESTS=1`), first full pass on the e2e build of `9b981b3`+`d2c57c3` | run5 217/217, run6 184/184, run7 105/105, run9 65/65 (real-shell section; its own before/after check clean); **run: 1 failure** (flow 3 scroll anchor), **run8: 1 failure** (sanitizer agreement, the new mutation-XSS vector) |
| Fixes, then `all.mjs --only run,run8,run10` on the final e2e build | run8 **96/96** (+2 later: 98/98 with the wide-formula checks, `--only pages` 6/6), run10 **135/135**; `run.mjs` alone after the flow-3 fix: **all pass** |

The two failures of the first pass were in the tests, caused by the helper's correct core changes:
- **run flow 3:** keeping `<a id>` anchors (P11) moved the Rust-book page so that the raw view's top word
  was a code fence's info string (` ```console `), which in the formatted view is the code block's language
  field, not text. The harness now skips fence lines when it picks an anchor word.
- **run8 sanitizer agreement:** the new mutation-XSS vector is parsed differently by html5ever and the
  browser (both outputs inert, triaged in P12); the check allows that one vector only while the export's
  block holds none of its forbidden markup and no source.

## 4. Tests added

- **`e2e/run10.mjs` (135 checks):** `perf` 8 (with the measurements), `a11y` 54 (axe on 29 states;
  accessibility tree: menu bar, toolbar and its 15 named buttons, the two editors, status bar landmark and
  live notice, main), `keys` 50, `contrast` 22, the user's state 1.
- **`e2e/export.mjs` `pages`:** a display formula wider than the text is inside the text width in the PDF
  and in a dialog-like print (2).
- **Helper (core):** `p11_dialect.rs` (dialect check over 1,134 documents; an empty HTML pair survives an
  edit of its paragraph); `path_tricks_are_refused`, `dot_dot_stays_on_its_root`,
  `only_image_bytes_are_served_whatever_the_name`, `network_paths_are_gated`; 19 sanitizer vectors (both
  sanitizers); `an_escalated_list_keeps_its_item_numbers`, `an_escalated_table_keeps_its_style`; the
  reference-definition fuzz finding.
- **Tools:** `e2e/all.mjs`, `e2e/cdp.mjs`, `coldstart.ps1 -Release -AppArgs`.

## 5. Deviations

- **§13.5 item 13 (accessibility) and §11.6 (high contrast):** contrast themes are tested by emulating
  `forced-colors` in WebView2 through the DevTools protocol (the brief forbids switching the user's
  Windows theme). The emulation applies the forced palette for real (Chromium's renderer), but it is not
  Windows' own theme: the title bar, native menus and dialogs are not covered — manual checklist E.
- **§13.5 item 12 (performance):** open time is measured by `coldstart.ps1` on the shipped exe, not
  through WebDriver; typing latency through WebDriver (trusted key events, as prototype P1 used CDP).
- **§11.9:** the status bar is a landmark, not a live region (only its notice is live). §11.2 did not say;
  a live status bar would read the word count after every key.
- **Helper:** mdedit-core has `comrak` and `mdedit-test-runner` as dev-dependencies (oracle only);
  ARCHITECTURE §4.4 note on escalation keeping sid-derived hints.

## 6. Decisions made (please confirm)

1. The status bar is not announced while typing; its notice (save messages) is.
2. The heading list's accessible name is "<current style>, Paragraph style".
3. The task checkbox is named "Done" (Narrator: "Done, checkbox, checked").
4. In a contrast theme the current find match is Highlight, the others Mark; links LinkText; code blocks
   get a frame.
5. A display formula wider than the printed text is scaled down to fit, not below 40 % (GitHub's printed
   pages let it overflow; scaling keeps it on the page).
6. axe rules left with a reason: `region` (application chrome is not a page landmark); on one element
   each, `page-has-heading-one` (the user's document decides) and `scrollable-region-focusable` on the raw
   view's scroller (its textbox takes the focus).
7. `con.png`, `nul.png` and other device names are never served as images (helper).
8. Version 0.1.0-rc.1.

**Decisions still open for the user:**
- **Formatted view of large or single-paragraph files:** keep B19's 2 MiB rule (a 2 MB file types at
  ~112 ms, a 500 KB paragraph at ~144 ms formatted and ~64 ms raw), lower the threshold, or adopt the prototype's structure-based
  rule (BRIEF §5 keeps it for your decision).
- **First start of a copied exe** (2.0–2.8 s): accept, or pursue a smaller main script later.
- **M9 decision 4** (the repair bar at every start for an intentional second copy): add "Don't ask for
  this copy"? Not built.
- **Fuzz kind B:** should the editor refuse a task box on an item whose first block is not a paragraph?
- **Typing robustness near the limit** (review F1): 48 ms p95 for prose and tables in both views, one 8-ms
  step under 50 ms on this below-mid-range PC; the single paragraph misses in the raw view too.
- **Fuzz kinds E and F** (review F4, F5): display math right after a paragraph, or a paragraph moved above
  a definitions block, in a tight list item: write a blank line (the list becomes loose) or keep the
  fidelity warning the save shows today?
- **P-16 seed 1823** (fails at 400 property runs, also on the old code, unrelated to F10): investigate?
- **Git history** still holds the user name in two old versions of an M8 evidence PDF (M8 F13): rewrite
  history before the repository is shared, or not.

## 7. Known gaps

- **F-10 misses:** typing in the formatted view of a 500 KB single paragraph (p95 192 ms) and of the
  2 MB prose document (120 ms); the first start after copying the exe exceeds 2 s for a 500 KB document.
- **NF-1** is met warm on a quiet machine only; first start ~2 s; under load 1.6–2.1 s.
- **Not measured:** a truly cold start after a reboot (needs a reboot of the user's PC); a mid-range CPU
  (this one is below the class F-10 names).
- **Residual escalation case:** level 3 still writes the default table style (P-15 seed 1808 at 400 runs).
- **The wide-formula checks** were added after the fix and not run against the old code.
- **Manual only:** Narrator, a real contrast theme, everything in `MANUAL-CHECKLIST.md`.
- **Fuzz kinds A, B, C** are listed, not fixed (not expressible in Markdown; the save warns).

## 8. Blocking issues

None.

## 9. Shared desktop state touched (BRIEF §4)

Snapshots (`e2e/os-hkcu-snapshot.ps1`, full: `Software\Classes` incl. `MuiCache` and `BagMRU`,
`RegisteredApplications`, `FileExts`, `RecentDocs`, `ApplicationAssociationToasts`, the PCA store, the
Recent folder, `AutomaticDestinations`, `CustomDestinations`) were taken at the start (after one early
`coldstart.ps1` run of the e2e build, whose display-name value already existed: `MuiCache` held 217 values
and the PCA store 412, the same counts as after milestone 9's cleanup), in the middle and at the end.
`run9` and `run10` also compare their own before/after.

| Area | Before → after | Cause, action |
|---|---|---|
| `MuiCache` (display-name cache) | **+28 values** after the release-exe timing runs → **removed** → 217 values, identical to the start | Windows caches the name of every exe that shows a window, even one started without the shell; 14 copies under `%TEMP%\mdedit-coldstart-*\exe\`. Deleted by that pattern only; `coldstart.ps1 -Release` now removes its own after a pause (checked: 217 / 412 after a run). |
| `Shell\BagMRU` and `Shell\Bags\1855` (Explorer's folder-view memory) | **+1 node** (`BagMRU\5\1\1\0\15` for a `mdedit-e2e5-*` test folder, its `MRUListEx` entry, one `NodeSlots` byte, `Bags\1855\ComDlg`) → **restored** to the start state | Written by `run5.mjs`'s real Save As / Open dialog checks (milestone 5's suite; M9 review noted it). Backed up first; value `15` and both added keys deleted, `MRUListEx` and `NodeSlots` set back to their start bytes. Afterwards `Software\Classes` differs from the start only in Windows' own entries below. |
| PCA store, `RegisteredApplications`, `FileExts` (incl. every `UserChoice`), `RecentDocs`, `ApplicationAssociationToasts`, Recent folder, `AutomaticDestinations`, `HKCU\Software\MDEditTest` | **unchanged** | run9's real-shell section wrote test names only and removed them (its final check: 7 cache values naming the run removed, state equal). |
| Usage counters of Store apps (`…\HAM\AUI\…\LU`), `NotificationData`, a resource-string cache entry "Internet Shortcut", two other programs' `customDestinations` files | changed | Windows' and other programs' own activity, not the tests. One of the counters is the App Installer's "PythonRedirector": an early probe of mine ran `python`, which is not installed, and Windows' alias stub counted it. Left as is. |
| Clipboard, input language, theme, display settings, default apps, Windows Settings, `SHAddToRecentDocs`, MDEdit's real names | **not touched** | The clipboard checks ran with the fake clipboard (`MDEDIT_E2E_CLIPBOARD` not set); contrast themes only emulated in the page. |
| The user's MDEdit folders | **not used** | Every run had its own settings, recovery and WebView2 folders; the shipped exe ran with `LOCALAPPDATA` redirected and settings in its own folder. `%APPDATA%\MDEdit` does not exist; `%LOCALAPPDATA%\MDEdit` holds only the `WebView2` folder it held before. |
| Printers | only "Microsoft Print to PDF" (run8, test paths) | — |
| A stray file | one build log written to `D:\<dir>\m10-build.log` (outside the project) by a wrong relative path | deleted at once |

Every process started was closed (`all.mjs` ends leftovers before each suite and at the end); the
unrelated an unrelated process was left alone.

## 10. Review fixes (2026-11-15)

The review (`6-milestones/M10-REVIEW.md`, "accept with fixes": 0 blocker, 1 major, 9 minor) is answered in
`55d1433`, `08ff841`, `57e3f92` and this report's commit.

| Finding | Fix | Evidence |
|---|---|---|
| **F1** (major) typing verdicts single-run and marginal | `run10` `perf` records a verdict per row by an explicit rule (p95 < 40 ms pass, 40–49 marginal, ≥ 50 miss; data, never a gate); `e2e/perf-summary.mjs` combines runs (median, range, "not robust" when runs disagree). Three separate runs on a quiet machine: prose and tables **48 ms in both views: marginal**; one paragraph **144 ms formatted, 64 ms raw (2 of 3 runs): miss**; 2 MB 112 / 48. The results sheet and §2 now say so, and that run10 does not gate them. | `evidence/M10/perf-runs/run1..3`, `summary.md`; `RESULTS-RC.md` F-10 |
| **F2** NF-1 wording and counts | Untitled 14 of 15 under 1.5 s; first-start median 1,980 ms; README round 3 median 1,516 ms named; verdict "met for warm process starts only, marginally; a start after a reboot not measured". A confirmation on the final build: document 1.34 s (10 of 10), untitled 1.51 s (5 of 10); a first attempt during another program's activity 1.56 / 2.24 s, kept in the file. | `evidence/M10/coldstart-final.txt`; `RESULTS-RC.md` NF-1 |
| **F3** `coldstart.ps1` | The running-instance filter is `*\target\e2e\*` again (a TAB had replaced `\t`); leftover WebView2 processes are found by `Win32_Process` command lines (Windows PowerShell 5.1) and only those naming this run's folder are ended. Also found while re-measuring: Windows wrote two display-name cache values ~10 s after a run, later than the old 9 s cleanup; the cleanup now repeats for 24 s and, at the start of a `-Release` run, also removes values of earlier runs whose folder no longer exists (only names under `%TEMP%\mdedit-coldstart-`). MuiCache 217 values after the last runs, as at the start. | `e2e/coldstart.ps1` |
| **F4, F5** fuzz kinds E and F | Not fixed in the core: the only Markdown form is a blank line that makes the whole list loose, which changes the spacing of every item; the save keeps the text and warns today. Listed as kinds E and F, and added to the open decisions. | `evidence/M10/fuzz-summary.txt`; §6 |
| **F6** axe allow-list | Every node of a violation is checked (not the 5 printed). The menu bar, toolbar, find bar and info bars are in a `<header>` (banner landmark): `region` now passes for the window, both views, both themes, every dialog and every bar; it is left only for open pop-up menus (`role=menu`, checked per node). New check: the banner holds menu bar, toolbar and info bars. | `ui/src/App.svelte`, `app/window.css`, `e2e/hardening.mjs` |
| **F7** checklist gaps | Section Q (Q1–Q12): power loss during a save, a full disk, a USB stick removed, a CJK system code page, two copies sharing `%APPDATA%\MDEdit\settings.json`, Ctrl+click on a relative link on a share, a symbolic link to a network image, the Spanish layout, Image Properties and Alert Type from the context menu, a menu at the top screen edge, Footer off with "Headers and footers" ticked; the large-PDF export path added to step 74. | `MANUAL-CHECKLIST.md` |
| **F8** checklist safety and clarity | Section A says what it changes on a daily PC; step 18 also queries `Applications\mdedit.exe` and the `OpenWithProgids` values; step 34's key wording; step 74 uses `big-2_5m.md` (and says why); step 108 discards test documents only and chooses Later for any other. | `MANUAL-CHECKLIST.md` |
| **F9** RC provenance | Rebuilt from a clean tree at `08ff841` (HEAD then; product code last changed in `55d1433`); `git status --porcelain` empty at the start of the build (two report files outside `mdedit/` were edited during it). 20,827,136 bytes, SHA-256 `6D40A629842933F840984827E4C311891F3885BE3D347D722C72DE4DE4F373CB`; the grep list (15 names) 0 each; the release bundle has no page test hooks. | `RESULTS-RC.md` |
| **F10** the 2 MB wording | The F-10 rows and verdict say plainly that the 2,000,073-byte file is "above 2 MB" in the requirement's words but opens formatted, because contract B19 uses 2 MiB. | `RESULTS-RC.md` |

### Gates after the fixes

| Gate | Result |
|---|---|
| Runner | **409 of 409; must 0/828, should 0/180**; properties ok (P-15, P-16 not implemented in the runner) |
| `cargo test --workspace` | **174 passed, 0 failed, 1 ignored** |
| `npm test` | **127 passed** |
| Fuzz seeds 1–3 | **1 / 0 / 2** (known kinds; no new kind) |
| `node e2e/build.mjs` | built (product code of `08ff841`) |
| `npm run tauri:build` | built from a clean tree (F9) |
| `e2e/all.mjs --only run,run6,run8,run10` | run all pass; run6 **184/184**; run8 **98/98**; run10 **136/136** (the banner check added) |
| `run10 --only perf` × 3 | all pass (the perf checks assert that the documents open and take the typing; the latency is data) |

### Shared state touched by the fixes

Full snapshots before the fixes (`snap-fix-start`) and after the last run (`snap-fix-end`):
- **MuiCache** 217 → 217 and **PCA store** 412 → 412, identical. On the way: 2 display-name values of a
  `coldstart.ps1` copy were written late and removed by the improved sweep (pattern
  `%TEMP%\mdedit-coldstart-*` only).
- `RegisteredApplications`, `FileExts` (every `UserChoice`), `RecentDocs`, `ApplicationAssociationToasts`,
  the Recent folder, `AutomaticDestinations`: **identical**. No `BagMRU` change (run5 was not rerun).
- `Software\Classes`: only Windows' own entries changed (Store-app usage counters, the Start/Search
  client's AppContainer storage); one other program's `customDestinations-ms` file changed. Not from the tests.
- Not touched: clipboard, input language, theme, display, default apps, Windows Settings,
  `SHAddToRecentDocs`, MDEdit's real names, the user's MDEdit folders (`%LOCALAPPDATA%\MDEdit` holds only
  its old `WebView2`, `%APPDATA%\MDEdit` does not exist), printers other than "Microsoft Print to PDF".
  Every process started was closed; an unrelated process was left alone.
