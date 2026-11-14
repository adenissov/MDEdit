# Milestone 4 report — raw view and handover

Date: 2026-11-14. Base: commit 62b7bd3. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 4:
CodeMirror raw view, `eolMarks`, `doc_to_text` / `text_to_doc`, probes, `BatchAttrStep`, per-view
histories, dirty-flag rules. **Ends with:** toggle with stable caret and scroll; undo across toggles;
end-to-end flows 3 and 4.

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
where a word stands on screen). Run: `cd mdedit/e2e && npm install && node run.mjs --evidence <dir>`
after building the e2e executable (`CARGO_TARGET_DIR=target/e2e node ui/scripts/tauri.mjs build
--no-bundle --features e2e`). Evidence: `6-milestones/evidence/M4/e2e-results.json`, `e2e-log.txt`
and screenshots.

Last run (`evidence/M4/e2e-log.txt`): **all end-to-end checks passed.**

| Check | Documents | Result |
|---|---|---|
| **Flow 3, caret.** Click into a word in formatted view (paragraphs, headings, list items, table cells, bold text, text after a code block), Ctrl+/, Ctrl+/ again: the word under the caret is the same in all three states, and the caret stands at the same height on screen within one line. | ripgrep guide (40 KB), fzf readme (43 KB, tables, alerts, code), Rust book strings chapter | 14 of 14: same word; height difference 0–1 px |
| **Flow 3, caret from raw view.** Click into a word in raw view (inside list items, code, links), toggle twice. | the same three | 6 of 6 |
| **Flow 3, scroll anchor.** Caret off screen, scrolled by 1,300 / 2,600 / 400 px: a word at the top of the formatted view stands in raw view within one line of its former height; then the raw view is scrolled and the way back is checked the same way. | the same three | 8 of 8 (diff 0–18 px, line height 21 px; two returns at the end of the document are clamped and noted) |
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
| `node drivers/coder-2/fuzz.ts` seeds 1, 2, 3 | 488 saves each; 1, 0 and 2 failures — the same fidelity warnings as before the milestone (`0393.md`, `0470.md`: inexpressible emphasis, CONTEST-REPORT §4); no crash, no new kind |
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
