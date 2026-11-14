# Milestone 4 report — raw view and handover

Date: 2026-11-14. Base: commit 62b7bd3. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 4:
CodeMirror raw view, `eolMarks`, `doc_to_text` / `text_to_doc`, probes, `BatchAttrStep`, per-view
histories, dirty-flag rules. **Ends with:** toggle with stable caret and scroll; undo across toggles;
end-to-end flows 3 and 4.

The review (`6-milestones/M4-REVIEW.md`, "accept with fixes") is answered in §9, "Review fixes".

## Carried to milestone 5

Agreed with the coordinator; not done in milestone 4:

1. **F4 — closing a dirty window loses the edits without a prompt** (F-7, §7.6). Milestone 5's first item, ahead of encodings: a `CloseRequested` handler, Save / Don't Save / Cancel.
2. **F5 — the save drops file metadata**: attributes, alternate data streams, creation time; hard and symbolic links. `ReplaceFileW` (§8.3 step 3) and a decision on links. (The fixed temporary name of F5 is already gone: §9.)
3. **F9 — errors as `{code, params}`** (§7.3, TC-7) instead of English strings.
4. **F13 — cold start**: measure it with the release build; read and parse the file on a worker thread while WebView2 starts (§7.6); consider a lazy `@codemirror/view`.

## 1. Done

The base had the headless editor model of the contest (controller, raw state, `eolMarks`,
`BatchAttrStep`, per-view histories) and an empty application window. This milestone made the two
views real in the Tauri window and finished what the handover needs.

| Architecture | What was built | Where |
|---|---|---|
| §5.2 posmap | Character-level mapping in both directions (the contest mapped blocks only). Inside text blocks through the inline source map (re-parse of the top-level block, as Tier A does, with every definition of the document appended); code blocks line by line through their content lines; table cells by row path + cell index; other source blocks map to their start. Snap rules: syntax → start of the next unit; end of a paragraph / ATX heading → end of its line. Runs in `catch_unwind`. | `crates/mdedit-core/src/posmap.rs` |
| §5.1, §7.2 | `Session::to_text(delta, probes)`, `to_doc(text, …, probes)` → `DocOut {generation, probes, evicted}`, `map_unchanged(probes)` with `last_emit` (the guard's parse of the last text sent to raw view). | `crates/mdedit-core/src/session.rs` |
| §3.3, §3.4 (JUDGEMENT §7 risk) | Generation eviction wired: `text_to_doc` and `doc_save` report `evicted`; the controller drops those sids from the baseline, so a block of an evicted generation is regenerated instead of written empty. | `session.rs`, `controller/index.ts` |
| §5.1 handover | `DocController.toggleWith(anchors)`: the selection (anchor, head) and any extra positions travel as probes and come back as positions in the new view; a selected atom block comes back as a node selection. Selection-only transactions stay out of both histories. A raw-view open that switches to formatted without raw edits parses once (the contest's "still open" item). | `ui/src/controller/index.ts`, `ui/src/controller/probes.ts` |
| §5.3 scroll | The anchor is the caret when it is on screen, else the character at the top-left of the viewport; after the toggle the new view is scrolled so that the mapped position stands at the same pixel offset (corrected over up to four frames). | `ui/src/app/editor.ts` |
| §5.4 | Per-view histories and `BatchAttrStep` as in the base; Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z go to the active view only. | `editor.ts` |
| §8.7 dirty flag | Clean references `savedPm` / `savedCm` (the raw one with its line-ending state); load, save, handover rules; `session_set_dirty` → Rust sets the title `*name - MDEdit`. | `controller/index.ts`, `src-tauri/src/commands/doc.rs` |
| §6.9 raw view | CodeMirror in the window: Markdown with nested code languages (`@codemirror/language-data`), GitHub-like highlight colours (light/dark by system theme), monospace, word wrap, `spellcheck="true"` on the content and `spellcheck="false"` decorations on code, URLs, HTML and front matter. **Plain text when a paragraph exceeds ~10 KB** (prototype P1). View code loaded on demand. | `ui/src/cm/view.ts`, `ui/src/cm/plain.ts` |
| §6.2 rendering | `toDOM`/`parseDOM` for every node and mark, styled by `github-markdown-css` 5.9.0; source blocks and inline atoms show their source until their node views (milestone 7); links do not navigate, images load nothing (placeholders) until §9 exists. `content-visibility` on top-level blocks (prototype rule) kept. | `ui/src/pm/schema.ts`, `ui/src/pm/formatted.css` |
| §7.3 commands | `session_init`, `doc_payload` (raw bytes), `doc_to_text`, `text_to_doc` (raw bytes), `doc_save`, `session_set_dirty`, `window_ready`; each on the blocking pool inside `catch_unwind`. Window created hidden, shown on `window_ready`. | `src-tauri/src/commands/doc.rs`, `session.rs`, `app.rs` |
| §8.3 (minimal) | Save writes a temporary file next to the target and renames it (milestone 5 adds `ReplaceFileW`, dialogs, encodings UI). | `src-tauri/src/files/save.rs` |
| W-3 (part) | `mdedit.exe [--raw] <file>`. | `app.rs` |
| §13.5 | End-to-end harness and flows 3 and 4 (§2). | `mdedit/e2e/` |

The CLI emit server (used by the contract driver) speaks the same probes, `map_unchanged` and
`evicted`, so the driver runs the same controller code as the window.

## 2. "Ends with"

All three parts are shown on the real application window (release build with the `e2e` feature),
driven by WebdriverIO through tauri-driver and Microsoft Edge WebDriver 157.0.4341.46 (the installed
WebView2 runtime). Clicks and keys are WebDriver actions (trusted input into the webview); what is
checked is read from the page independently of the app's own mapping (the word under the caret, and
where a word stands on screen). Run (corrected in the review fixes): `cargo install tauri-driver --locked` once,
`cd mdedit/e2e && npm install`, then `node e2e/build.mjs` and `node e2e/run.mjs --evidence <dir>` from `mdedit/`.
(The command first given here, `CARGO_TARGET_DIR=target/e2e node ui/scripts/tauri.mjs build
--no-bundle --features e2e`, put the executable under `src-tauri/target`, review F10.) Evidence: `6-milestones/evidence/M4/e2e-results.json`, `e2e-log.txt`
and screenshots.

Last run (`evidence/M4/e2e-log.txt`): **all end-to-end checks passed.**

| Check | Documents | Result |
|---|---|---|
| **Flow 3, caret.** Click into a word in formatted view (paragraphs, headings, list items, table cells, bold text, text after a code block), Ctrl+/, Ctrl+/ again: the word under the caret is the same in all three states, and the caret stands at the same height on screen within one line. | ripgrep guide (40 KB), fzf readme (43 KB, tables, alerts, code), Rust book strings chapter | 14 of 14: same word; height difference 0–1 px |
| **Flow 3, caret from raw view.** Click into a word in raw view (inside list items, code, links), toggle twice. | the same three | 6 of 6 |
| **Flow 3, scroll anchor.** Caret off screen, scrolled by 1,300 / 2,600 / 400 px: a word at the top of the formatted view stands in raw view within one line of its former height; then the raw view is scrolled and the way back is checked the same way. | the same three | 8 of 8 (diff 0–18 px, line height 21 px; two returns at the end of the document are clamped and noted). **Correction (review F10):** the fzf readme ran only 2 of its 3 checks; a position without a five-letter word at the top was skipped silently. Fixed in §9. |
| **Raw-view open** (`--raw`, the path a file above 2 MiB takes): caret words across the first creation of the formatted view. | strings chapter | 3 of 3 |
| **Flow 4.** Click into a word in formatted view and type; Ctrl+/; click into a word in raw view and type (with Enter); Ctrl+/: both edits are in the formatted view, the title shows `*`. Ctrl+Z from formatted view until clean (2 presses: the raw visit, then the typing; 3 more are no-ops): the title loses `*`. Ctrl+S: **the file's bytes equal the original.** | ripgrep guide, cmark-gfm readme, `c6/utf8-mixed-final.md` (mixed LF / CRLF / lone CR) | 3 of 3 |
| **500 KB paragraph in raw view** (`c7/one-paragraph-500k.md`): the mode field says "Raw (plain text)"; next-frame typing latency (keydown to end of the next frame, prototype method) over 30 keys. | | p50 33 ms, p95 49 ms, max 62 ms (an earlier run over CDP: p95 33 ms); under the 50 ms of F-10 but close, partly WebDriver overhead |
| Toggle times on `c7/prose-500k.md` (information): formatted → raw after an edit 425 ms; raw → formatted unchanged 163 ms; again to raw 187 ms; raw → formatted after a raw edit 345 ms (each includes WebDriver round trips). | | — |

"Undo works across toggles" is also covered without a window: the suite's VIEW cases (12 cases,
20 `must`), property P-17, the Vitest scenarios, and flow 4 above. Screenshots
(`evidence/M4/flow3-*.png`) show both views of each flow-3 document.

## 3. Gates

| Gate | Result |
|---|---|
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | 409 of 409 cases pass; **must 0/828 failures, should 0/180** (unchanged); properties P-01 … P-14 and P-17 ok (64 runs); P-15, P-16 not implemented in the runner |
| `cargo test --workspace` | all pass (core 15 + posmap 5 + runner suites; the P9 corpus test takes ~16 s in debug) |
| `npm test` in `mdedit/ui` | 21 of 21 (3 files) |
| `node drivers/coder-2/fuzz.ts` seeds 1, 2, 3 | 488 saves each; 1, 0 and 2 failures — the same fidelity warnings as before the milestone (seed 1 `0393.md`; seed 3 `0316.md` and `0470.md` — the first version of this report left out `0316.md`; all inexpressible emphasis, CONTEST-REPORT §4, identical on the base commit as the reviewer checked); no crash, no new kind |
| `npm run tauri:build` | builds `target/release/mdedit.exe` |
| End-to-end (`node e2e/run.mjs`, e2e build) | all checks pass (§2) |

## 4. Tests added

- `crates/mdedit-core/tests/posmap.rs`: **P9 over C1, C5 and C6** (every position of small texts, every 5th plus line starts and ends of large ones): document probes name a node and fit it, both directions are monotonic, document → text → document is stable (except in a synthetic empty paragraph that has no source), text → document → text is the identity in plain paragraphs; hand-checked cases for marks, links, escapes, entities, astral characters, headings, lists, quotes, blank lines, the end of the file, CRLF, fenced and indented code, code in a list, table cells, math; the session's probes in both handovers and `map_unchanged`.
- `src-tauri/src/files/save.rs`: the atomic write replaces the file and leaves no temporary file.
- `ui/src/controller.test.ts` (Vitest, fake core): the dirty-flag rules of §8.7 (edit and undo; clean and dirty handovers; save in raw view clears the formatted reference; Convert line endings is a change), the selection across a toggle both ways, anchors, selection transactions are not undo entries.
- `mdedit/e2e/`: flows 3 and 4 (§2), the raw-view open, the 500 KB paragraph.

## 5. Deviations

Each is also written into ARCHITECTURE.md, marked "(milestone 4, 2026-11-13)".

| § | Instead | Why |
|---|---|---|
| 5.2 | Document → text maps through the guard's parse of the emitted text (its tree equals the editor document) instead of offset pairs recorded by the serializer. | One mechanism for both directions, independent of which tier wrote a block; the guard already guarantees the trees agree. |
| 5.3 | Anchor = a character position plus its pixel offset, re-applied by measuring, instead of "block + fraction scrolled out" scaled by the block-height ratio. | Finer than a block (a long paragraph or code block keeps its line), and immune to `content-visibility` placeholder heights. |
| 7.3 | Requests are one `request` object; replies keep the CLI emit server's shapes (`{text, dominant, exceptions, warnings, probes}`, `{gen, doc, probes, evicted}`, save `rebase: [sid, type][]`, `status: "error"`). | One `Core` interface for the window and the contract driver. |
| 8.7 | After a dirty handover the new view keeps a reference it already had (it still names the file's content) instead of none. | Undoing a raw-view visit in formatted view then clears the `*`, which is the expected result; the reference can never be stale because a save clears the other view's. |
| 6.9, 7.6 | CodeMirror's view and the Markdown language are a lazy chunk, but `@codemirror/view` itself stays in the main bundle (562 KB minified) because the controller's history (`@codemirror/commands`) imports it. | The model must not become asynchronous for the driver; measured cost is left to milestone 10. |
| 13.5 | WebdriverIO over tauri-driver + Edge WebDriver (the service's `external` provider), not `@wdio/tauri-service` with its default `embedded` provider. | Tried: `tauri-plugin-wdio-webdriver` 1.5.1 builds and answers, but it synthesizes untrusted DOM events and inserts text with `execCommand`; a click does not place the caret in ProseMirror or CodeMirror and typed keys never reached the editors. The service also needs `tauri-plugin-wdio`, `withGlobalTauri` and a frontend import. Edge WebDriver gives trusted input. Edge WebDriver starts the app itself and does not pass a command line, so an `e2e` build reads it from `MDEDIT_E2E_ARGS`. |
| 4.9 (base) | `eolMarks` is a state field holding an array of marks with `invertedEffects` for undo (as the contest built it), not a `RangeSet`. | Unchanged from the base; listed because §16 names `eolMarks`. Behaviour is the §4.9 rule and is covered by the VIEW/EOL cases and P-08/P-12. |

## 6. Decisions made (please confirm)

1. **Raw view defaults:** word wrap on, line numbers off, until the View menu exists (milestone 6). (VS Code defaults wrap off; GitHub's editor wraps; wrapping keeps long Markdown paragraphs readable.)
2. **Plain-text rule:** the raw view drops the Markdown language when the longest run of non-blank lines exceeds 10,000 characters; decided when the raw state is created and at each switch to raw view, not while typing. The status-bar mode field says "Raw (plain text)".
3. **Caret on syntax:** a raw caret inside `**`, a link destination or an escape lands before the next visible character in formatted view and returns there (after the syntax); a formatted caret at the end of a paragraph or ATX heading lands at the end of the raw line (after closing `**`, `)` or `#`).
4. **Focus at a toggle:** the new view takes the focus only if the old one had it. This keeps the prototype rule "never focus the editor programmatically before the user's first click" (spell check, P4).
5. **No input during a toggle:** the old view is read-only while Rust works (typically < 0.5 s), so no keystroke can be typed into a view that is about to be replaced.
6. **Shortcuts in this milestone:** Ctrl+/ (also a click on the status-bar mode field), Ctrl+S, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z; in formatted view Enter, Shift+Enter, Backspace, Delete, Tab / Shift+Tab (indent / outdent list items) through the existing commands.
7. **Save of an untitled document** shows "This document has no file yet" (Save As is milestone 5).
8. **Title** `*name - MDEdit` with a hyphen, as the existing `appTitle` and Notepad (§8.7 wrote an em dash).
9. `--raw` from W-3 is implemented now (the end-to-end tests use it for the raw-open path).

## 7. Known gaps (for later milestones)

- **Closing a dirty window does not ask to save** (F-7, §7.6 close sequence) and there is no recovery copy yet (F-11): closing loses unsaved edits. Milestone 5 (files, recovery) or 6 (dialogs) should add the Save / Don't Save / Cancel prompt first.
- The WebView2 default context menu is not replaced yet (§11.3, milestone 6); its Undo / Redo / Paste items act on the DOM and bypass the editors.
- Menu bar, toolbar, the rest of the status bar, formatting shortcuts, themes override, zoom (milestone 6); node views for math, diagrams, HTML, images, task checkboxes (milestone 7).
- The file is read and parsed in `setup` before the window is created, not on a worker thread while WebView2 starts (§7.6); cold start not measured (milestone 10). The main bundle is 562 KB (§5, deviation 5).
- Spell check in raw view still checks only newly typed words (prototype P4 finding; unchanged).
- At the end of the document a view cannot scroll further, so the scroll anchor is clamped there.
- Eviction is wired but no test reaches the 32 MB arena limit.
- The end-to-end tests need `tauri-driver` (`cargo install tauri-driver --locked`) and download Edge WebDriver once; they are not in CI.
- A table cell selection or a selection across blocks maps anchor and head independently (no cell selection is restored).

## 8. Blocking issues

None.

## 9. Review fixes (2026-11-14)

The review's three majors and the minors the coordinator asked for, on `main` after `ca27529`.

| Finding | Fix | Test |
|---|---|---|
| **F1** (major) F5 / Ctrl+R reload the page, lose the edits, leave a dead window | WebView2's browser accelerator keys are turned off at window creation through `with_webview` (`mdedit_platform::windows::disable_browser_accelerator_keys`, `ICoreWebView2Settings3`; editing keys, clipboard and the spell checker are unaffected, §9.4). The page also cancels F5, Ctrl+R, Ctrl+P and Ctrl+F itself. `doc_payload` no longer serves the document only once: asked again (a reload by any route, later a renderer restart), it serves the document as last loaded or saved, in the same view, and the title loses its `*`. | End-to-end `reloads`: after typing, **F5, Ctrl+R and Ctrl+Shift+R are sent as real OS key presses** (`e2e/os-keys.ps1`, only while the MDEdit window is the foreground window) — the page is not reloaded and the edits are still there; then a reload by script — the window comes back working, with the file's 259 blocks and a clean title. Unit test `the_payload_can_be_asked_for_again_after_a_reload`. |
| **F2** (major) the atomic write never flushes | One implementation, `mdedit_platform::fs::write_atomically`, used by the application and the CLI emit server: a temporary file with a unique name (`.<name>.<pid>-<n>.mdedit-tmp`, created new), `write_all`, `sync_all` (`FlushFileBuffers`), then the rename; on failure the temporary file is removed and the target untouched; a read-only target is refused before anything is written. `MOVEFILE_WRITE_THROUGH` / `ReplaceFileW` stay with milestone 5 (F5). | `replaces_the_file_and_leaves_no_temporary_file`, `a_read_only_target_is_refused_and_untouched`, `a_missing_folder_fails_without_leftovers` (mdedit-platform). |
| **F3** (major) the core commits a save before the file is written | `Session::save` is split into `prepare_save` (emit, guard, encode; no change to the session) and `commit_save` (encoding, original bytes and text, line-ending statistics, lossy flag, rebase generation), which the host calls only after a successful write. `mdedit_core::wire::save` runs prepare → write → commit for both hosts, so the app and the contract driver share one save path (part of F9); request parsing and reply shapes moved there too. | The reviewer's scenario through the emit server: `a_failed_write_leaves_the_session_as_it_was` (UTF-8 file, Save As UTF-16LE onto a read-only file fails, then a plain save writes **UTF-8**); core test `f3_a_save_that_was_not_written_changes_nothing`. |
| **F6** capabilities and navigation broader than §9.4 | The capability grants `core:event:default` only (no `core:default`, so no `image:allow-from-path`, tray, menu or window queries). An `e2e` build adds `core:window:allow-title` at run time for the tests. Navigation to `localhost` (the dev server) is allowed only in debug builds. | End-to-end suite (reads the title through the e2e capability); the release build has no window permission. |
| **F7** undoing a raw-view visit put the caret back where it was before the visit | Before the visit's history event, a selection-only transaction (not an undo entry) puts the caret at the start of the changed blocks, so Ctrl+Z leaves it at the undone change, as VS Code, Word and GitHub do. | Vitest `undoing a raw-view visit leaves the caret at the undone change (review F7)` (fails on the old code). |
| **F8** `session_set_dirty` calls could overtake each other | The webview numbers the calls; Rust ignores one older than the last applied (`DocSession::set_dirty`). A reload restarts the numbering. | `an_older_dirty_flag_is_ignored`. |
| **F10** e2e reproducibility | `node e2e/build.mjs` builds into `mdedit/target/e2e` with an absolute target directory (the old command put the executable under `src-tauri/target`); setup is documented in `e2e/app.mjs`. A scroll check without a word at the top is a **failure**, not a skip; the word search also looks right of the left edge (quote and alert borders) and accepts partly visible words. A check whose first word lies more than two lines below the top (the top is a block without text, e.g. definitions or an HTML block, whose height differs between the views) is printed and counted as **REPORTED**, not passed silently. WebView2 and work folders are removed with retries, also when a step throws. The 500 KB-paragraph check judges the plain-text mode; its latency is reported against 50 ms (p95 measured through WebDriver varied from 34 to 50 ms over the runs here; prototype P1 measured 32 ms). | Last run: all checks pass, 0 reported, 9 of 9 scroll checks judged; no leftover folders or processes. |
| **F11** large-file bar | "…Ctrl+/ switches to the formatted view, but typing there will be slow." A switch to formatted view while the raw view is in plain-text mode (a paragraph over ~10 KB, also with `--raw`) shows "typing in the formatted view will be slow". Whether Ctrl+/ should be refused then is a question for the product owner (§10). | — |
| **F12** a command-line path that does not exist | The document keeps the path and name and opens empty; the first save creates the file (Notepad, VS Code). The error bar is shown only for real read errors. | `a_missing_file_keeps_its_name`. |
| Decision 4 side effect | Once the user has clicked into an editor, the new view takes the focus after every toggle, also one started from the status-bar field. Before the first click there is still no programmatic focus (spell check, prototype P4). | — |

Improvements made while fixing F10, because the stricter check exposed them:
- **Scroll anchor in formatted view:** when the left edge at the top of the viewport is a border or a title (alerts, quotes), the anchor is looked for further right; when the top is a block without text (source block, HTML, definitions), the anchor is that block plus the fraction of it scrolled out, re-applied to its height in the raw view (the block-fraction rule of §5.3).
- **Scroll anchor in raw view:** a top line of syntax only (a fence, a delimiter row, a blank line) has no position of its own in the formatted view; the anchor is the first letter or digit at or below it.

Gates after the fixes:

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties) | 409 of 409; **must 0/828, should 0/180** (unchanged); P-01 … P-14, P-17 ok; P-15, P-16 not implemented in the runner |
| `cargo test --workspace` | all pass (new: mdedit-platform `fs` 3, `src-tauri` session 3, emit server F3 test, core F3 test) |
| `npm test` (ui) | 22 of 22; `npm run check` 0 errors, 0 warnings |
| Fuzz seeds 1 / 2 / 3 | 1 / 0 / 2 failures (`0393`; —; `0316`, `0470`), the same fidelity warnings as on the base |
| `npm run tauri:build` | builds `target/release/mdedit.exe` |
| End-to-end (`node e2e/build.mjs`, `node e2e/run.mjs`) | all checks pass, including the new reload check (`evidence/M4/e2e-log.txt`) |

### 10. Question for the product owner (from F11)

Should Ctrl+/ be refused (instead of warned about) when the document has a paragraph above ~10 KB? The prototype said it "should be refused for giant paragraphs"; the fix only warns, because BRIEF §5 keeps the structure-based rule waiting for the user's decision.
