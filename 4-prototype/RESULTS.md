# MDEdit measurement prototype — results

Date: 2026-11-12. Step 3 of `PROCESS.md` (ARCHITECTURE §16 milestone 1 a, b, e; JUDGEMENT §10 P1, P4, P5, P7, P8).
How to re-run: [`README.md`](README.md). Raw data: `results/*.json`, screenshots `results/*.png`.
Every number below was measured on the machine listed; nothing is estimated unless marked **estimate**.

## Machine

| | |
|---|---|
| CPU | a 2015 dual-core laptop CPU, 2 cores / 4 threads (2015, 15 W laptop part) |
| RAM | limited |
| OS | Windows 11 |
| WebView2 runtime | 157.0.4341.46 |
| Windows languages | en-US, ru (both with spell checking available in Windows) |
| Toolchain | Rust 1.99.1 (MSVC), Node 24.13.0, VS 2022 Professional; tauri 2.12.5, wry 0.57.2, webview2-com 0.39.1 |
| Libraries | prosemirror-view 1.42.9 (+ model 1.25.13, tables 1.8.5 …), @codemirror/view 6.43.15, KaTeX 0.18.11, Mermaid 12.3.0 |
| Background load | Microsoft Teams and another WebView2 app were running throughout (not stopped; not ours to stop) |

This CPU is **below** "a mid-range PC" (F-10): its single-thread speed is roughly half of a current mid-range desktop CPU (**estimate**, from published benchmark tables, not measured here). Passing numbers here are therefore conservative; failing numbers need re-checking on a mid-range machine before they become requirements changes.

## P1 — F-10 in a real window

Method: `tools/run-p1.mjs` (raw data `results/p1-*.json`; tables printed by `tools/summarize-p1.mjs`). Release build, frontend embedded, strict CSP. The window was in the foreground and on top during the runs, and the caret was placed by a real (CDP) click, never by `focus()`, because a programmatic focus stops whole-document spell checking (P4) and an inactive window may too. **Caveat on "spell on":** the screenshots after typing (`results/p1-*-spell-after-typing.png`) show squiggles under the *typed* misspellings (e.g. `teh`, `recieve` in a table cell), so per-word checking was active while typing; but **pre-existing misspellings in the 500 KB documents were not underlined, even on screen** (`Goverment`, `occured`, `wierd`). Chromium's whole-document pass, which P4 saw on the small document within seconds, did not happen (or had not reached them) in the large ones. The spell-on typing numbers therefore include per-word checking but probably not a whole-document pass; in the middle position of the prose document the typed text also landed inside an inline-code mark (spell check off there).

- **Open time** = in-page, from `invoke("open_doc")` (Rust reads, parses with pulldown-cmark, builds and serializes the ProseMirror JSON, returns raw bytes) to the first frame painted after `new EditorView` and a forced layout. Three opens per configuration, each after a page reload. The 2.5 s after each open had **no** long tasks in any ProseMirror run (column "long tasks" in the JSON), so "painted" is also "interactive".
- **Typing** = 70 keystrokes at 10 keys/s at each of start, middle and end (210 per configuration), as trusted CDP key events. **ET** = Event Timing duration per keystroke (max over its keydown/keypress/keyup entries; from the event's hardware timestamp to the next frame *presented*; reported only when ≥ 16 ms, rounded to 8 ms — unreported keys are counted as 8 ms). **Next-frame** = in-page probe from the `keydown` timestamp to the end of the next frame (rAF + message); it stops before presentation and so reads lower than ET.
- **Measurement floor** on this machine (tiny 0.5 KB document): ET p50 16 ms, p95 32 ms. Every key costs ~20 ms of presentation (compositor/vsync) before the editor does anything. The F-10 budget of 50 ms therefore leaves ~20 ms for the editor here.

### 500 KB documents in ProseMirror (criterion: open < 2 s; typing ET p95 < 50 ms)

| Document | Spell | content-visibility | Open, 3 runs (ms) | ET p50 / p95 / max (ms) | Next-frame p50 / p95 / max (ms) | Open | Typing |
|---|---|---|---|---|---|---|---|
| prose 500 KB (2,586 top-level blocks, 9,362 DOM nodes) | on | off | 691 / 797 / 635 | 56 / **72** / 88 | 47 / 59 / 77 | pass | **fail** |
| | off | off | 613 / 610 / 581 | 48 / **72** / 88 | 42 / 60 / 67 | pass | **fail** |
| | on | **on** | 309 / 415 / 379 | 32 / **40** / 64 | 25 / 32 / 56 | pass | **pass** |
| | off | **on** | 473 / 341 / 350 | 32 / **48** / 72 | 25 / 34 / 50 | pass | pass (tight) |
| tables/lists 500 KB (658 top-level blocks, 16,302 textblocks, 28,015 DOM nodes) | on | off | 1,827 / 1,101 / 1,353 | 88 / **112** / 136 | 78 / 115 / 205 | pass (tight) | **fail** |
| | off | off | 1,695 / 1,137 / 1,133 | 80 / **104** / 144 | 76 / 93 / 199 | pass | **fail** |
| | on | **on** | 968 / 965 / 1,065 | 48 / **72** / 128 | 43 / 66 / 155 | pass | **fail** |
| | off | **on** | 897 / 873 / 824 | 48 / **64** / 88 | 34 / 53 / 77 | pass | **fail** |
| | on | on + `table-layout: fixed` | 1,415 / 813 / 942 | 48 / **72** / 184 | 40 / 66 / 216 | pass | **fail** |
| | off | on + `table-layout: fixed` | 861 / 806 / 866 | 48 / **64** / 128 | 34 / 50 / 124 | pass | **fail** |
| single paragraph `.txt` 500 KB (6,781 soft breaks) | on | n/a | 442 / 348 / 296 | 2,904 / **8,304** / 8,304 | 2,876 / 8,207 / 8,207 | pass | **fail** (seconds per key) |
| | off | n/a | 911 / 362 / 391 | 2,448 / **5,672** / 8,200 | 2,671 / 5,913 / 8,009 | pass | **fail** |

Open-time breakdown, prose 500 KB, content-visibility off / on (medians): IPC incl. Rust read + parse + JSON serialization 131–151 ms (Rust alone: read 2 ms, parse 62 ms, JSON 19–76 ms; 1.2 MB JSON), `JSON.parse` + `Node.fromJSON` 27–33 ms, `new EditorView` (DOM build) 88–115 ms, style + layout 261–307 ms → **37 ms** with content-visibility, paint 81–88 ms. Tables 500 KB: IPC 192–256 ms (2.2 MB JSON), view 169–236 ms, layout 591–723 ms → 267–320 ms with content-visibility. Typing time is almost entirely "to paint" (rendering), not JavaScript: keydown processing ≈ 0–1 ms, input delay ≈ 0–2 ms.

In an earlier, aborted run of the same configurations (data lost, console log kept in `results/p1-console-aborted-run.txt`) tables with content-visibility and spell check on reached next-frame p95 205 ms and max 622 ms; the repeat gave 66 / 155 ms. Spell check on top of content-visibility therefore adds occasional long stalls in large table documents; it is the noisiest configuration.

### Where the limits are (scaling runs, content-visibility on)

| Document | Spell | Open, 3 runs (ms) | ET p50 / p95 / max (ms) | Typing |
|---|---|---|---|---|
| tables 125 KB | on / off | 426 / 341 / 305 · 224 / 174 / 217 | 32 / 32 / 56 · 32 / 32 / 104 | pass |
| tables 250 KB | on / off | 486 / 381 / 375 · 457 / 339 / 449 | 32 / 32 / 64 · 32 / 32 / 48 | pass |
| tables 500 KB | on / off | see above | p95 72 / 64 | fail |
| prose 500 KB | on / off | see above | p95 40 / 48 | pass |
| prose 1 MB | on / off | 834 / 741 / 678 · 617 / 529 / 523 | 32 / **56** / 88 · 48 / **48** / 72 | fail / borderline |

Single paragraph (soft-break lines of ~75 characters, no blank line), ProseMirror, spell on, 20 keys per position:

| Paragraph size (soft-break lines) | Open, 3 runs (ms) | ET p50 / p95 / max (ms) | Typing |
|---|---|---|---|
| 2 KB (26) | 19 / 12 / 19 | 16 / 32 / 32 | pass |
| 5 KB (68) | 15 / 15 / 18 | 32 / 32 / 48 | pass |
| 10 KB (135) | 19 / 18 / 15 | 32 / 32 / 40 | pass |
| 20 KB (270) | 56 / 19 / 19 | 64 / **80** / 120 | **fail** |
| 50 KB (677) | 89 / 49 / 53 | 200 / **296** / 400 | **fail** |
| 100 KB (1,356) | 84 / 65 / 71 | 384 / **608** / 672 | **fail** |
| 500 KB (6,781) | see above | seconds | **fail** |
| lever: soft-break spans `display: contents` (no layout box), 20 KB / 100 KB | 43 / 24 / 22 · 94 / 88 / 86 | 64 / 80 / 120 · 424 / 744 / 1,000 | no effect |

The cost grows faster than linearly with the size of the one paragraph being edited; the rest of the document is irrelevant (the prose and table documents have thousands of small paragraphs and are fine).

### Why the single paragraph fails (`tools/probe-single.mjs`, plain contenteditable, no ProseMirror)

| 500 KB paragraph as … | Spell | Next-frame p50 / max per key (ms) |
|---|---|---|
| one text node | off / on | 246 / 281 · 277 / 324 |
| one `<span>` per soft break (what ProseMirror renders) | off / on | 4,204 / 12,517 · 3,228 / 8,988 |

The cost is Chromium's inline layout of one huge paragraph, multiplied by the number of inline elements in it; ProseMirror adds little on top. Even the best possible DOM (one text node) costs ~250 ms per key at 500 KB, so **no formatted-view rendering of a 500 KB paragraph can meet F-10**.

### Raw view (CodeMirror 6) — criterion: 2 MB file opens and types within F-10

| Document | Spell | Open, 3 runs (ms) | ET p50 / p95 / max (ms) | Next-frame p95 (ms) | Result |
|---|---|---|---|---|---|
| raw 2 MiB (mixed prose/tables, Markdown highlighting) | on | 195 / 103 / 96 | 16 / **32** / 40 | 20 | pass |
| | off | 96 / 101 / 106 | 32 / **32** / 48 | 22 | pass |
| prose 2 MB | on | 353 / 115 / 121 | 32 / **32** / 32 | 28 | pass |
| single paragraph 500 KB, Markdown language on | on | 277 / 116 / 141 | 120 / **184** / 288 | 6,963 | **fail** (likely cause, not profiled: the Markdown parser re-parses the whole paragraph after each key; long tasks of 91–132 ms after open) |
| **lever:** single paragraph 500 KB, raw view **without** the Markdown language (plain text) | on | 114 / 39 / 31 | 16 / **32** / 48 | 21 | **pass** |

### Pass / fail and decision (P1)

| Criterion | prose 500 KB | tables/lists 500 KB | single paragraph 500 KB | raw view 2 MiB |
|---|---|---|---|---|
| Open < 2 s | pass (0.3–0.8 s) | pass (0.8–1.8 s; ≤ 1.4 s with content-visibility) | pass (0.3–0.9 s) | pass (0.1–0.2 s) |
| Typing ET p95 < 50 ms | **pass only with content-visibility** (40–48 ms; 72 ms without) | **fail** (64–72 ms with every lever tried; 104–112 ms without) | **fail** (seconds — ProseMirror, a plain contenteditable and CodeMirror-with-Markdown alike) | pass (32 ms) |

What decides is the size of the document *as rendered*, not bytes: typing passes at 9,362 DOM nodes (prose 500 KB) and 13,746 (tables 250 KB), is borderline at 18,908 (prose 1 MB: p95 48–56 ms) and fails at 28,015 (tables 500 KB). Independently, any single paragraph above ~10 KB fails. Spell check costs little in prose; in large table documents it adds occasional long stalls.

Levers, in the order of JUDGEMENT §10: (1) `content-visibility: auto` on top-level blocks — **needed**; it cuts layout at open from ~300 ms to ~37 ms (prose) and typing p95 from 72 to 40–48 ms. (2) Lazy node views — not applicable here (the cost is plain text and table layout, not node-view work); not tried. Extra CSS levers `table-layout: fixed` and `display: contents` on soft breaks — no effect. (3) Spell check off — within noise for prose, ~8 ms for tables, does not rescue tables. (4) Raw view — the only lever that works for 500 KB of tables and for giant paragraphs; for giant paragraphs only **without** the Markdown language.

**Decision: ADJUST.** The real build must:
1. Put `content-visibility: auto; contain-intrinsic-size: auto <h>` on every top-level block of the formatted view — mandatory.
2. Replace the single 2 MB raw-view threshold by a **structure-based rule** computed in Rust at parse time: open in raw view (with the info bar) when the estimated rendered element count exceeds ~**12,000** (this machine: pass ≤ 13,746, fail ≥ 18,908; prose ≈ 1.9 elements per 100 bytes, tables ≈ 5.5), **or** any single textblock exceeds ~**10 KB** (pass 10 KB, fail 20 KB). In bytes on this machine that is roughly 600 KB of prose and 250 KB of table-heavy text. Keep the constants in one place and re-tune them on a mid-range PC (milestone 10).
3. Report to the product owner: F-10's "500 KB opens in WYSIWYG with typing under 50 ms" is **missed for table-dominated 500 KB documents and for any document with a paragraph above ~10 KB**, on this (below mid-range) machine. Open time is met everywhere.
4. Raw view: open CodeMirror **without** the Markdown language (plain text) when any paragraph exceeds ~10 KB; with `lang-markdown` such a file is unusable.
5. The info bar's "switch to formatted view" must warn that typing will be slow, and should be refused for giant paragraphs.
6. No size-based spell-check switch is needed (it does not help where it matters).
7. Rust is not the bottleneck: read 2 ms, parse 62–74 ms, JSON 19–76 ms for 500 KB; transferring 1.2–2.2 MB of JSON costs 130–250 ms end to end, acceptable.

## P4 — spell check, context menu, Alt / F10

Method: `tools/run-p4.mjs` (+ the focus probes `tools/probe-focus.mjs`, `tools/probe-focus2.mjs`). Document `docs/p4-spell.md` with correct and misspelled English, Russian and German words, inline code and a code block. Spell check judged from CDP screenshots (they include spelling markers; checked against a real screen capture) and from the spelling items WebView2 puts in `ContextMenuRequested`. Context menu opened with a CDP right-click (it raises the real native menu); what the user sees was captured from the screen (`results/p4-ctxmenu-*.png`). Alt/F10 sent both through CDP and as real `SendInput` keys into our foreground window.

### Spell check

| Question | Result | Evidence |
|---|---|---|
| Squiggles in ProseMirror's contenteditable | **Yes**, once checking has started (see next rows) | `p4-focus-pm-V1.png`, `p4-focus-pm-V4.png` |
| When does checking start? | Not on load and not after 10 s idle (V5). A user click into the editor (V4) or the first typed word (V1) triggers a check of the **whole** element within ~3–6 s. | V1, V4, V5 screenshots |
| Large documents (500 KB, P1 screenshots) | Typed misspellings are underlined, **pre-existing ones are not** (even on screen, after typing at three positions over ~30 s). No whole-document pass was seen. | `p1-*-spell-after-typing.png` |
| Programmatic `focus()` before the first user click | **Breaks whole-document checking**: after `view.focus()`, a click and typing check only the newly typed words (V2) or nothing (V3, V8). Toggling the `spellcheck` attribute off/on does not recover (V7). **`blur()` after the programmatic focus, then the user's click, recovers fully (V6).** This is the runtime-153 issue the architecture cites, reproduced on 157. | V2, V3, V6, V7, V8 |
| Window not active | Not tested in isolation. Early runs with an inactive window showed no squiggles, but they also had a programmatic focus, so the cause is not separated. P1 kept the window active to be safe. |
| Squiggles in CodeMirror 6 (`contentAttributes` `spellcheck="true"`, attribute present on `.cm-content`) | **Partly**: words typed in CodeMirror get squiggles (V1, V2); the existing text of the file is **never** checked (no whole-element pass), with or without a programmatic focus. | `p4-focus-cm-V1.png`, `p4-focus-cm-V2.png` |
| `spellcheck="false"` on code (inline code mark, code block) | Respected: no squiggles in `recieve_teh_valeu()` or `let wrnog` | all PM screenshots |
| Which Windows languages are checked | **Only en-US** (the first Windows language / UI language). Misspelled Russian words (`малако`, `хлепп`) get no squiggle and **0** spelling items in the menu; correct German words (`Straße`, `schön`, `läuft`) are flagged as errors with English suggestions. Russian is installed with spell checking in Windows but is ignored. | `ctx.words` in `results/p4.json`, `p4-ctxmenu-ru-*.png` |
| Suggestions in the native menu | Yes: `quikc` → *quick, quack*; `Maedchn` → *MedChi, Medcan, Maidkin*. WebView2 reports these items with name `spellcheck` and an **empty label** to the host (the host cannot read the suggestion text). | `p4-ctxmenu-quikc.png`, `p4-ctxmenu-Maedchn.png` |
| "Add to dictionary" | **Absent** — also in the completely untouched default menu (`PROTO_CTX_PASSTHROUGH`). | `p4-ctxmenu-default-untouched.png` |

### Native context menu with deferral

| Measure | Result |
|---|---|
| `ContextMenuRequested` raised by a right-click | Yes (also for CDP-synthesized right-clicks) |
| Page's item list (sent from the `contextmenu` DOM listener) arrives before the native event | 4 of 6 right-clicks (1.0–4.4 ms before); 2 of 6 arrived after (0.7 ms and 9.2 ms after) |
| Deferral held (event → `Complete`) | 0.19, 0.27, 0.42, 1.07, 9.54 ms in the final run; 3.98 ms in the first run. Max **9.5 ms** — not perceptible. The 150 ms time-out never fired. |
| Removing default items | Works: kept `spellcheck` items + cut/copy/paste; removed emoji, undo/redo, select all, writing direction, "more tools", paste-and-match-style. Leftover separators must be collapsed (done in the prototype). |
| Custom items next to the suggestions | Yes, in **one** menu: suggestions · Cut/Copy/Paste · Paste as Plain Text · MDEdit custom item (`p4-ctxmenu-quikc.png`). |
| Selecting the custom item | Real keyboard selection in the open menu (Up, Enter) → `CustomItemSelected` → `command` event → page received `proto.custom` (1/1 in the final run; the earlier attempt was refused by the prototype's own foreground-window guard, since fixed). |
| Theme of the menu | Light (app theme light); dark not tested. |

### Alt and F10 for the HTML menu bar

| Path | Alt alone | F10 | Alt+F | Esc closes, next key reaches the editor |
|---|---|---|---|---|
| CDP key events → JS | opens | opens | — | yes |
| Real keys (`SendInput`), JS `keydown`/`keyup` with `preventDefault` only | **3/3** | **2/2** | **2/2** opens File | 7/7, and all 7 plain `x` keys after Esc landed in the document |
| Real keys, `AcceleratorKeyPressed` marks Alt/F10 handled and forwards a `menu-key` event | 3/3 | 2/2 | 2/2 | 7/7, 7/7 |

Details that the real build must copy:
- Decide "Alt alone" on **keyup** (no other key pressed while Alt was held). In the first P4 run the very first Alt `keydown` after the window became active never reached the page (only its `keyup` did); a keydown-based detector missed it, the keyup-based one did not.
- With the native path, forward Alt only on its key-up and only when no other key went down meanwhile; otherwise Alt+F opens File and the Alt key-up closes it again (seen in the first run, fixed in `win.rs`).
- `AcceleratorKeyPressed` sees Alt as `SYSTEM_KEY_DOWN`/`SYSTEM_KEY_UP` (kinds 2/3). Not handling it did **not** put the window into Win32 menu mode: the next key still reached the page in every trial.

### Pass / fail and decision (P4)

| Criterion (JUDGEMENT §10) | Result |
|---|---|
| Squiggles in both editors | **Partial.** ProseMirror: yes, whole document, provided the editor is never focused programmatically before the user's first click (or is blurred again). CodeMirror: only words typed in this session. |
| Suggestions and custom item in one menu | **Pass** (deferral ≤ 9.5 ms). |
| Alt opens the HTML menu | **Pass** (JS alone suffices; the native fallback also works). |
| Two Windows languages | **Fail**: only en-US is checked; Russian is ignored. |
| "Add to dictionary" (SP-2) | **Fail**: WebView2 does not offer it. |

**Decision: ADJUST.**
- Keep the native context menu with the deferral (§11.3) — it works as designed; drop the "HTML context menu" fallback from the plan.
- Keep the HTML menu bar; Alt/F10 in JS with keyup-based "Alt alone" detection. Keep the `AcceleratorKeyPressed` code path as a ready fallback, not enabled.
- **Never focus the editor with `view.focus()` at open** (or immediately `blur()` it before the first user interaction) — otherwise the open document is never spell-checked. The real build needs an end-to-end test for this, because it silently breaks SP-1.
- SP-1 for large documents: existing misspellings were not underlined in 500 KB documents (P1). Needs the manual check below; if confirmed, report it with the raw-view limitation.
- SP-1 in raw view: report to the product owner that existing text is not underlined in raw view (only new typing). Options: accept ("best-effort" like SP-3), or after open trigger CodeMirror re-rendering of visible lines (not tested).
- SP-1 "languages installed in Windows" and SP-2 "Add to dictionary" are **not** met by WebView2's built-in checker on this runtime. Options for the product owner: (a) accept en-US-only and no "Add to dictionary"; (b) the architecture's last-resort fallback, Windows `ISpellChecker` from Rust with decorations (more work, no longer "the built-in checker"); (c) intermediate: add an own "Add to dictionary" custom item that calls `ISpellChecker::Add` for the default language — untested whether WebView2 then honours the word. Not decidable by the builder.
- Untested: whether WebView2's `ICoreWebView2Profile` language settings or the `--lang`/`accept-language` browser arguments enable Russian checking; that is the cheapest next experiment (half an hour).

## P5 — image protocol and network gate

Method: `tools/run-p5.mjs`. `docs/p5-images.md` references: a relative, an absolute and a `file:///` local image; a missing file; a non-image file; five network forms (`\\127.0.0.1\D$\…`, `//127.0.0.1/D$/…`, `\\0--1.ipv6-literal.net\D$\…` (= `::1`), `file://127.0.0.1/D$/…`, `\\?\UNC\127.0.0.1\D$\…`) plus a UNC `<img>` in raw HTML; two `http://127.0.0.1:<port>` images (Markdown and raw HTML) served by a local Node test server that logs every request. `tools/smb-watch.ps1` recorded every new TCP connection to port 445 every ~10 ms. The baseline had **no** open SMB connection to 127.0.0.1 or ::1 (a reused session would have hidden a new contact). Detector validated beforehand: `Test-Path \\0--1.ipv6-literal.net\D$\<dir>` produced a new `[::1]:445` connection that the watcher caught.

| Phase | Handler decisions | Test-server requests | New SMB connections |
|---|---|---|---|
| 1. Open the document (remote not allowed) | local ×3 `served-local` (200); missing → 404; non-image → 403; **all 6 network forms and both http images → 403 `blocked-until-allowed`** (no file-system call is made for them) | **0** | **0** |
| 2. "Sanitizer miss" simulation: `<img>` / `<link>` / `fetch` pointing directly at the test server, protocol-relative `//127.0.0.1:port/…`, UNC-style `\\127.0.0.1:port\…`, `file:///…` and `file://127.0.0.1/…` inserted into the DOM | — (never reach the handler) | **0** | **0** |
| 3. After "Load remote images" (`allow_remote(true)`) — positive control | http images `served-remote` (fetched by Rust: user agent `MDEdit-prototype`, no referrer, no cookie); 4 of 5 network forms `served-network` (200) | 2 (`/a.png`, `/b.png`) | 2 (`127.0.0.1:445`, `[::1]:445`) |

CSP violations reported in phase 2: `img-src` (direct and protocol-relative http), `style-src-elem` (stylesheet), `connect-src` (fetch). `file:` images were refused by the browser itself (no CSP report, not loaded). Opening the 13-image document took 60 ms in total.

Findings:
- The gate works: **no request reached the server or an SMB host before the explicit allow**, and the same references did reach both once allowed — the detectors are proven sensitive.
- `file://host/share/…` must be translated to `\\host\share\…` before the file call (the prototype passed it through and got OS error 123 after allowing; harmless before allowing because the gate refuses it first).
- CommonMark backslash escapes eat single backslashes in Markdown destinations: `![](\\host\share\x.png)` parses to `\host\share\x.png`. A UNC path survives only in raw HTML (`<img src="\\host\…">`) or with doubled backslashes. The classifier must therefore also treat a **single** leading backslash followed by a host-like segment as suspicious, or (simpler) treat any path that is not drive-absolute or relative as network. Covered here only because the test doubled them.
- Not covered by the gate: a local symlink or junction on a local drive that points to a UNC target (creating one needs admin or developer mode). `GetDriveTypeW` on a mapped network drive was not tested (no mapped drive on this machine).

**Pass** (JUDGEMENT §10: "No outbound traffic until Load remote images is clicked"). **Decision: GO** for ARCHITECTURE §9.1–9.2 as designed, with the two classifier additions above (file-URL host translation; single-backslash and symlink edge cases in the tests).

## P7 — Mermaid and KaTeX under the strict CSP; size; cold start

Method: `tools/run-p7.mjs` (render part re-run as `--skip-cold` → `results/p7-render.json`; cold start and size → `results/p7.json`), `tools/probe-csp.mjs` (effective policy → `results/p7-csp-probe.json`). CSP exactly as ARCHITECTURE §9.4 in `tauri.conf.json`.

**A trap found on the way:** CDP's `Runtime.evaluate` exempts evaluated code from the CSP's eval rule unless `allowUnsafeEvalBlockedByCSP: false` is passed. The first P7 run therefore reported "eval allowed"; all P7 numbers below come from the corrected driver, where `new Function` is blocked. Any future CSP test driven over CDP must set that flag.

### CSP

| Check | Result |
|---|---|
| Effective policy (as delivered by Tauri 2.12.5) | the configured one, with Tauri's additions: `script-src 'self'` **plus ~90 `sha256-…` hashes** (Tauri hashes every bundled script chunk). `style-src 'self' 'unsafe-inline'` left untouched (index.html has no inline `<style>`). No `'unsafe-eval'`. |
| `new Function("…")` from page code | **blocked** (`EvalError`, "'unsafe-eval' is not an allowed source") |
| Inline `<script>` injected into the DOM | blocked (`script-src-elem`) |
| Inline `style="…"` attribute on injected HTML | applied (`'unsafe-inline'` works, as KaTeX/Mermaid/editors need) |
| CodeMirror's injected `<style>` elements | work (23 `<style>` elements, editor styled) |
| Remote image / stylesheet / fetch | blocked (`img-src`, `style-src-elem`, `connect-src`) — see P5 |

### KaTeX 0.18.11 and Mermaid 12.3.0 (`securityLevel: "strict"`, dagre, classic)

| Item | Result |
|---|---|
| KaTeX: 10 formulas incl. `\href{javascript:…}` and an unknown command | 10/10 rendered (errors shown inline, `throwOnError: false`), 43 ms total; KaTeX fonts loaded under `font-src 'self'` |
| Mermaid: 21 diagram types (flowchart, sequence, class, state, ER, gantt, pie, journey, gitGraph, mindmap, timeline, quadrant, xychart, sankey, block, packet, architecture, kanban, radar, requirement, C4) | **21/21 rendered** with eval blocked. Time per diagram 33–241 ms (first one 231 ms including the lazy chunk). No `<script>`, `on…=` or `javascript:` in any SVG output. |
| CSP violations during rendering | **1**: `script-src-attr` "inline event handler", reported from a Mermaid chunk. The flowchart test label deliberately contains `<img src=x onerror=alert(1)>`; most likely Mermaid placed that label into the live DOM (e.g. to measure it) before its own sanitizing, and the CSP stopped the handler. Nothing executed. |

### Size and linkage

| Item | Result | Criterion |
|---|---|---|
| `mdedit-proto.exe` (release, LTO, `opt-level = "s"`, stripped, static CRT, frontend embedded incl. ProseMirror, CodeMirror, KaTeX + fonts, Mermaid with all chunks incl. ELK and cytoscape) | **6,995,456 bytes = 6.7 MiB** (uncompressed frontend 7.0 MB; Tauri compresses it) | NF-2 < 30 MB: **pass** (architecture expected 12–18 MB) |
| DLL imports (`dumpbin /dependents`) | system DLLs only; **no `vcruntime140.dll` / `msvcp140.dll`** → static VC runtime works with this dependency set (`+crt-static`). The `api-ms-win-crt-*` imports are the Universal CRT, part of Windows 10/11. WebView2 loader linked statically (no `WebView2Loader.dll`). | no VC++ redistributable: **pass** |

### Cold start (process creation → first paint / editable empty editor painted; 10 runs)

| Run | Process → navigation start | → first contentful paint | → empty editor painted |
|---|---|---|---|
| 1 (fresh WebView2 user-data folder, first launch ever) | 1,077 ms | 1,417 ms | 1,389 ms |
| 2–10 (warm) | 992–1,064 ms | 1,223–1,331 ms (run 9: no paint entry) | **1,235–1,336 ms, median 1,262 ms** |

Wall time from `spawn` to process exit (the app exits right after reporting) was 1.47–1.65 s. About 1.0 s of the cold start is before the page starts loading (Tauri + WebView2 environment, browser and renderer process creation); the page itself (main bundle with ProseMirror, 250 KB JS) adds ~0.25 s. A truly cold start after reboot (OS file cache empty) was **not** measured (needs a reboot).

### Pass / fail and decision (P7)

| Criterion (JUDGEMENT §10) | Result |
|---|---|
| Diagram renders with no CSP violation | **Pass with a note**: all 21 types render with eval blocked; the only violation is the blocked inline handler from hostile label text, which is the CSP doing its job. |
| exe < 30 MB | **Pass** (6.7 MiB) |
| cold start < 1.5 s | **Pass, tight** on this slow CPU: 1.24–1.34 s warm, 1.39 s first launch |

**Decision: GO**, no second webview for Mermaid. The real build must: keep `index.html` free of inline `<style>`/`<script>` (Tauri hashes inline content into the directive, which would switch off `'unsafe-inline'` for styles — from Tauri's documented behaviour, not tested here); keep the main bundle small and everything else lazy (the 1.0 s before navigation is outside our control, so the page budget is ~0.4 s); start reading/parsing the file on a worker thread at process start as §7.6 says; treat Mermaid label text as hostile (it reaches the live DOM) — the strict CSP is the safety net and must not be loosened; set `allowUnsafeEvalBlockedByCSP: false` in any CDP-driven test.

## P8 — zoom with inverse CSS zoom on the chrome

Method: `tools/run-p8.mjs`. `Webview::set_zoom(f)` (WebView2 `SetZoomFactor`) for f = 1, 0.5, 1.5, 2, 3, 4, 1, with `zoom: 1/f` on menu bar, toolbar and status bar. Measured physical sizes (CSS px × devicePixelRatio) and clicked the "Edit" menu at the coordinates the layout reports. Screenshots `results/p8-zoom-*.png`.

| Zoom | devicePixelRatio | Menu bar height (physical px) | "Edit" button width | Status bar height | Click on "Edit" opens Edit | Horizontal scroll | H1 height |
|---|---|---|---|---|---|---|---|
| 50 % | 0.5 | 28.0 | 37.8 | 21.0 | yes | no | 24 |
| 100 % | 1 | 28.0 | 37.8 | 21.0 | yes | no | 48 |
| 150 % | 1.5 | 28.0 | 37.8 | 21.0 | yes | no | 72 |
| 200 % | 2 | 28.0 | 37.8 | 21.0 | yes | no | 96 |
| 300 % | 3 | 28.0 | 37.8 | 21.0 | yes | no | 144 |
| 400 % | 4 | 28.0 | 37.8 | 21.0 | yes | no | 384 (wraps to two lines) |

**Pass**: the chrome keeps exactly the same physical size and stays clickable at 50–400 %, the document scales. **Decision: GO** for ARCHITECTURE §11.6 as designed. Not tested: dialogs and pop-up menus under zoom, and the native context menu under zoom.

## Summary

| Risk (ARCHITECTURE §15) | Experiment | Measured | Criterion | Result | Decision |
|---|---|---|---|---|---|
| 1. ProseMirror carries 500 KB (F-10) | P1 | open 0.3–1.8 s for all 500 KB documents; typing ET p95: prose 40–48 ms (with content-visibility; 72 without), tables 64–72 ms, single 500 KB paragraph seconds per key | open < 2 s; p95 < 50 ms | open pass; typing pass for prose only with lever 1; fail for tables 500 KB and for any paragraph > ~10 KB | **ADJUST** |
| — raw view at 2 MB | P1 | open 0.1–0.35 s; ET p95 32 ms; giant paragraph needs plain-text mode | F-10 | pass (with plain-text mode for giant paragraphs) | **ADJUST** |
| 6. Spell check in WebView2 | P4, P1 | en-US only; no "Add to dictionary"; whole-document check broken by a programmatic focus and not seen at all in 500 KB documents; CodeMirror checks new words only | SP-1, SP-2 | partial | **ADJUST** (product-owner decision needed) |
| 7. Native context menu with deferral | P4 | deferral 0.2–9.5 ms; suggestions + custom items in one menu; selection reaches the page | works without visible delay | pass | **GO** |
| 8. Alt / F10 for an HTML menu bar | P4 | 7/7 real-key trials in JS alone; native fallback also 7/7 | Alt opens menu | pass | **GO** |
| 9. Mermaid under `script-src 'self'` | P7 | 21/21 diagram types, eval blocked, 1 blocked hostile handler | no violation | pass | **GO** |
| 11. Network path gate | P5 | 0 HTTP requests, 0 SMB connections before allow; both after allow | no traffic before allow | pass | **GO** (2 classifier fixes) |
| 13. Zoom with inverse CSS zoom | P8 | chrome constant 28 px, clickable, 50–400 % | chrome usable | pass | **GO** |
| 18. Static CRT, size, cold start | P7 | 6.7 MiB, no VC++ runtime DLL, 1.24–1.39 s | < 30 MB, < 1.5 s | pass (cold start tight) | **GO** |

### What the real build must do differently (consolidated)

1. **Formatted view:** `content-visibility: auto` + `contain-intrinsic-size` on top-level blocks (mandatory).
2. **Raw-view rule:** replace "> 2 MB" by a structure-based rule from the parse: estimated rendered elements > ~12,000 or any textblock > ~10 KB → open in raw view with the info bar; re-tune the constants on a mid-range PC. The 2 MB byte limit can stay as an additional upper bound.
3. **Raw view:** plain-text mode (no `lang-markdown`) when any paragraph exceeds ~10 KB.
4. **Never `view.focus()` the editor at open**, or `blur()` it again before the user's first click; add an end-to-end test that squiggles appear after open + click.
5. **Alt detection on keyup** ("no other key while Alt was held"); keep `AcceleratorKeyPressed` forwarding as a dormant fallback (forward on key-up only, and only for Alt alone).
6. **Context menu:** keep the deferral design; collapse leftover separators; keep the 150 ms time-out (never hit here).
7. **Image gate:** translate `file://host/share` to UNC before classifying; treat single-backslash UNC look-alikes and other non-drive, non-relative forms as network; test symlink/junction targets.
8. **CSP:** no inline `<style>`/`<script>` in `index.html`; keep `'unsafe-eval'` out; CDP tests must pass `allowUnsafeEvalBlockedByCSP: false`.
9. **Cold start budget:** ~1.0 s is WebView2 start-up on this machine; keep the main bundle small (ProseMirror only) and everything else lazy.

### Needs a manual check by the user

1. **Spell check, real mouse and keyboard:** open a small document and a 500 KB document, click into them, type, wait a minute — are existing misspellings underlined in the whole document? (Small document: yes in the automated runs; 500 KB documents: existing misspellings stayed un-underlined, only typed words were checked. If confirmed, SP-1 is not met for large documents and the product owner must know. Automated runs used CDP clicks; the "window not active → no checking" observation is not isolated.)
2. **Russian (second Windows language):** confirm on your machine that Russian words are not checked, and decide SP-1/SP-2 (en-US only and no "Add to dictionary" vs. `ISpellChecker` fallback). Cheap next experiment before deciding: WebView2 language/profile settings that might enable more dictionaries.
3. **Context menu look:** dark theme, high contrast, and with display scaling > 100 % (`results/p4-ctxmenu-*.png` show light theme at 100 %).
4. **Alt/F10 with a physical keyboard**, including Alt pressed and released slowly, and Alt+Tab away and back (the very first Alt keydown after activation was not delivered once).
5. **F-10 on a mid-range PC:** re-run `node tools/run-p1.mjs` there; this machine's CPU is below the target class, and the tables-500 KB failure may turn into a pass.
6. **Truly cold start** after a reboot (`node tools/run-p7.mjs --runs=3` as the first thing after login).
7. **Mapped network drive** (`GetDriveTypeW` = remote) for the image gate — no mapped drive exists on this machine.

