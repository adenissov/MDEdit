# Milestone 7 report — editing features

Date: 2026-11-14. Base: commit 9624fbc (with the coordinator's 7769755 on top). Brief:
`6-milestones/BRIEF.md`. ARCHITECTURE §16 row 7: tables, images (protocol, paste, drop, dialogs,
remote block), math, diagram, HTML, front-matter and definition editors, input rules, paste
conversion, clipboard as Markdown, footnotes, alerts. **Ends with:** a document using every feature
of §4 of the requirements can be written from scratch in formatted view and reads correctly on GitHub.

**Status: not finished.** Everything below is built and committed, and the unit, property, Rust,
runner and fuzz gates are green. The last full end-to-end run (before the final two fixes) passed
all but six checks, all caused by two bugs that are now fixed (§2). The re-run that would confirm
those fixes, the release build and the earlier milestones' end-to-end suites were **not run**: the
re-run was stopped by Claude Code because the machine ran low on memory, and its rule is not to
restart it unasked. These are the first things to run next (§3, §8).

Commits: `4101749`, `452d5b2`, `1148515`, `ce5823e`, `c2fa96d` (code); `b629e91`, `08a44c8` (a
garbled draft), `824bef8`, and this report.

## 1. Done

| Architecture | What was built | Where |
|---|---|---|
| §6.4 node views | Formulas: KaTeX 0.18.11 (`trust: false`; errors shown, never blocking a save). Diagrams: Mermaid 12.3.0 (`securityLevel: "strict"`, cached by source and theme; a parse error keeps the last picture). HTML blocks: sanitized by DOMPurify 3.4.17 with GitHub's allow-list. Front matter: a collapsed "Metadata" block. Link definitions: a chip. Raw blocks: dimmed. Each opens a nested CodeMirror source editor with a live preview; one editing session is one undo entry; an open editor writes its text into the document before a save, a view switch or a recovery checkpoint. Images go through the image protocol, with a placeholder holding the alt text. Code blocks have a language picker and GitHub's `pl-*` colours (Lezer). Table column alignment is a decoration. Task boxes are clickable. Footnote references and labels jump to each other. Ctrl+click opens a link. | `ui/src/pm/nodeviews/`, `ui/src/pm/plugins/view.ts`, `ui/src/render/` |
| §6.5 typing | Input rules: headings, `-` / `*` / `+`, `1.` / `1)`, `[ ]` / `[x]`, `>`, `**…**`, `__…__`, `*…*`, `_…_`, inline code, `~~…~~`, inline math, `[text](url)`, and typed web addresses (bare autolinks). Enter rules: a fence with its language, `---` / `***` / `___`, a double dollar line, a pipe row. Backspace takes a conversion back. All under the setting "Convert Markdown as I type". | `ui/src/pm/inputrules.ts` |
| §6.6 commands | Insert > Table (grid picker), Code Block (language picker), Math ▸ Inline Formula / Formula Block, Diagram (template), Front Matter, Image, Image Properties. An inserted block replaces an empty paragraph. Tab / Shift+Tab / Enter move through tables. Ctrl+Home / Ctrl+End also work from a selected block. Ordered lists split by Outdent, Lift, Enter or Delete keep the numbers the file has. All of these are model commands in `commands.ts`, the module the contract driver uses; the raw view writes the matching Markdown. | `ui/src/commands.ts`, `shell/registry.ts`, `shell/insertdialogs.ts`, `cm/format.ts` |
| §6.7 paste and copy | Rich HTML is read through the schema's parse rules: Word lists and Google Docs' wrapper are cleaned; underline, subscript and superscript are kept; colours, fonts and sizes are dropped; tables become grids; `data:` images are saved as files. Plain text is read as Markdown (`parse_fragment`). Ctrl+Shift+V pastes literally. A URL pasted over a selection makes a link. A pasted image file is saved (IMG-2, IMG-3). A paste or cut is its own undo entry. Copy and cut put Markdown (written by Rust in the document's style) and HTML on the clipboard; MDEdit's own HTML pastes back as the same nodes. Edit > Paste also handles a bitmap. | `ui/src/pm/paste/`, `src-tauri/src/commands/shell.rs`, `mdedit-core` `Session::fragment_text`, `mdedit-platform` `clipboard.rs` |
| §9.1–§9.2 images | The `mdimg` protocol serves local images by their source as written, and only bytes that are images. Network locations and mapped network drives count as remote, device paths are refused, SVG is sandboxed. Remote images are fetched by Rust (ureq), and only once allowed. Insert Image: Browse… gives a token, or type an address; alt, title, width; optionally copy the file into the images folder. Image Properties (IMG-5). Dropped image files: Link or Copy, inserted at the drop point. The images-folder setting, the remote-images bar, and "Always load remote images". | `src-tauri/src/protocol.rs`, `images.rs`, `commands/images.rs`, `ui/src/app/images.ts`, `shell/shell.ts` |
| §9.3 sanitizer | The allow-list is one JSON file (`ui/src/render/sanitize.json`), ready for milestone 8's `ammonia`. Every image source goes through the protocol. | `ui/src/render/sanitize.*` |
| §11.5 settings | Convert Markdown as I type; Always load remote images; Images folder (checked on both sides to stay inside the document's folder). | `commands/settings.rs`, `shell/dialogs.ts` |
| §7.3 | `parse_fragment`, `clipboard_write`, `image_pick`, `image_import`, `image_save_pasted`, `image_paste_clipboard`, `images_allow_remote`, `link_open_file`. In e2e builds only: `e2e_clipboard` (a fake clipboard, used when the app starts with `MDEDIT_E2E_FAKE_CLIPBOARD=1`) and `e2e_drop`. The CLI emit server also serves `parse_fragment` and `fragment_markdown`. | `src-tauri/src/app.rs`, `crates/mdedit-cli/src/server.rs` |

Carried from milestone 6 (task prompt):

| Item | Done |
|---|---|
| Insert commands shown disabled | All enabled. Only Export, Page Setup and Print (milestone 8) stay disabled. |
| Insert > Code Block with its language picker | A dialog with a language field (any name; common ones offered), plus the picker on every code block. |
| Copy as Markdown | `clipboard_write`: the Markdown as text and the editor's HTML as "HTML Format". |
| Markdown and rich paste (CMD-10) | As in §6.7 above; Ctrl+Shift+V pastes plain text. |
| Nested editors | The source editors are marked `data-nested-editor`. Checked end to end: Ctrl+B and Ctrl+2 typed in a formula's editor do not touch the document. |
| Images on disk; the page names no file (M5) | A chosen or dropped file is a token. The page only receives the source text to write. The page cannot import a path (checked end to end). |

## 2. "Ends with"

How it is shown. `e2e/features.mjs` `document` (run with `node e2e/run7.mjs --only document`):
1. It writes the document from scratch in an untitled window. It uses real WebDriver keys, the menus' access keys, the dialogs and typed syntax, all through the same commands the menus run.
2. It saves the document.
3. It renders the saved bytes with **cmark-gfm 0.29.0.gfm.13** (GitHub's own engine). I built it from `github/cmark-gfm` with Visual Studio's CMake, in the scratch directory; point `MDEDIT_CMARK_GFM` at it. It runs with `-e table,strikethrough,autolink,tasklist,tagfilter,footnotes --unsafe --github-pre-lang`. The front matter is cut off before rendering, as GitHub does, and its bytes are checked on their own.
4. It checks 24 structures on the rendered HTML: headings, every inline format, the three HTML tags, hard break, link and extended autolink, literal `2 * 3`, footnote, nested list, numbered list, task list with one item checked, nested quote, alert marker, two code blocks with languages, table with alignment, rule, image with a width (as `<img>`) and without, a pasted screenshot, inline and block math, Mermaid fence.
5. It reopens the saved file and compares the blocks.

The document uses front matter, H1 (Ctrl+1) and H2 (Ctrl+2), bold, italic, bold+italic, strikethrough, inline code, underline, subscript and superscript (from the Format menu), a hard break, a typed link and a web address, a footnote, an inline formula, lists (nested with Tab), a numbered list, a task list (a box clicked), a nested quote, an alert set to WARNING, a code block from the dialog and one from a typed fence, a table from the grid picker (Tab between cells, column alignment from the menu), a rule, an image chosen with Browse… and copied into the images folder (which first saves the untitled document, IMG-3), the same image by address, a pasted screenshot, a formula block and a diagram.

**Results.** In the last complete run, the document came out right on GitHub's renderer except for three things, all now fixed:
- **Typing into a new code block was lost.** WebView2 put the text next to the `code` element, outside what ProseMirror reads. Fixed in `c2fa96d`: the `pre` is now the node view's content. Checked by hand on the e2e build: typed text arrives.
- **Ctrl+End with a block selected.** It did not move the caret, so the next typed text replaced the selected diagram. Fixed in `c2fa96d` with Ctrl+Home / Ctrl+End in the keymap. Checked by hand.
- **A test-script error** sent the footnote text into the wrong block. Fixed.

These caused the six failed checks: footnote, both code blocks, Mermaid fence, reopen, and one sequence. **The run that would confirm the fixes was stopped (low memory) and has not been repeated.** The earlier run's evidence files were removed before that stopped run, so `6-milestones/evidence/M7/` is empty. The next run (`node e2e/run7.mjs --evidence 6-milestones/evidence/M7`) writes `feature-tour.md`, `feature-tour.cmark-gfm.html`, a screenshot, the images and `e2e7-results.json` there.

What the other sections showed in that run (about 94 checks in all):

| Section | What is checked | Last run |
|---|---|---|
| `render` | KaTeX, Mermaid, code colours, the sanitized HTML block (no script, no `onerror`, no `javascript:` link), a local image through the protocol, placeholders (missing file, a text file named `.png`, `file:///…/win.ini`), a remote image blocked with the bar and no request, "Load remote images" fetching it (from a 127.0.0.1 server), collapsed front matter, alignment, a task box click with undo, no page errors | 12 / 12 |
| `security` | The protocol serves an image but not `win.ini` or `hosts`. UNC and device paths are refused. Remote images are refused until allowed, and direct remote URLs are blocked by the CSP. The asset protocol and `file:` URLs give nothing. `fetch` through the protocol is refused (`connect-src`). There is no fs plugin, and `image_import` will not take a path. | 7 / 7 |
| `paste` | Rich HTML (bold, links, code, lists, styles, `<ins>` / `<sub>` / `<sup>`, colours dropped, a ragged table made a grid), Word lists, Google Docs, Markdown text, Ctrl+Shift+V, a URL over a selection, a code block, Edit > Paste (fake clipboard), a `data:` image saved | 12 / 14; the two failures were a regex in the test and the undo grouping, both fixed (`ce5823e`) |
| `copy` | Markdown on the clipboard, HTML with real links, a word from a list item, two list items, own copy pasted back (formula, footnote), cut with undo | 7 / 7 |
| `images` | IMG-3 prompt (Cancel inserts nothing; Save As then the PNG is written and shown), width and title as `<img>`, clearing the width, drop with Link and with Copy, the images-folder setting, Ctrl+click on a `.md` link opening a window | 8 / 9; the one failure was the test's expected path, fixed |
| `nested` | The editor opens; the preview follows; Ctrl+B and Ctrl+2 stay in the editor; the editor's own undo; a save while it is open; Esc then one Ctrl+Z; the language picker; the original bytes after undo; Ctrl+/ while it is open | 9 / 9 |
| `sequences` | Table insert, undo, toggle twice, save gives the original bytes. Code block, raw edit, back, undo. Paste Markdown, toggle twice, undo. Formula, edit, save, toggle, undo. `**x**` then Backspace. Typing rules off. | 5 / 7 before the fixes. One failure was the code-block typing bug, the other a regex. |

**GitHub-only behaviour the local renderer cannot check** (for a manual check by the user, by pasting the saved `feature-tour.md` into a GitHub preview):
1. **Alerts.** cmark-gfm leaves `> [!WARNING]` as a quote; GitHub draws it as a coloured alert.
2. **Math.** Inline `$…$` and block `$$…$$` are drawn by GitHub's math renderer. cmark-gfm leaves them as text, and reads the escaped comma in the formula as an escape; GitHub's math reads the source.
3. **Mermaid.** The `mermaid` fence is drawn as a diagram on GitHub.
4. **Front matter.** GitHub shows it as a small table above the document.
5. **Raw HTML tags.** GitHub's sanitizer must pass `<ins>`, `<sub>`, `<sup>` and `<img width>`. cmark-gfm runs with `--unsafe` here; GitHub's published allow-list includes all four.
6. **Images.** Relative image paths (`images/…`) resolve in a repository.
7. **Extended autolinks.** GitHub autolinks `www.…` as cmark-gfm does.

## 3. Gates

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties) | 409 of 409 cases pass; **must 0/828, should 0/180** (unchanged). P-01 … P-14 and P-17 ok; P-15 and P-16 are not implemented in the runner (see §4 for my own). Run after the last change to `commands.ts` and the controller. |
| `cargo test --workspace` | 118 passed, 0 failed, 1 ignored (the symbolic-link test, as before). |
| `npm test` (ui) | 68 of 68 (7 files; milestone 6: 51); `npm run check`: 0 errors, 0 warnings. |
| Fuzz seeds 1 / 2 / 3 | 488 saves each. Failures: 1 / 0 / 2 (`0393`; none; `0316`, `0470`), the same fidelity warnings as on the base. No crash, no new kind of failure. |
| `npm run tauri:build` | **Not run this milestone** (memory). |
| `node e2e/run7.mjs` | See §2: the last complete run is before the final fixes; not re-run since. |
| `node e2e/run6.mjs`, `run5.mjs`, `run.mjs` | **Not re-run.** `e2e/shell.mjs` was adapted: the keyboard walk closes the source editors that the Insert commands now open. The harness now starts the app with its fake clipboard (`e2e/app.mjs`). |

## 4. Tests added

- **Vitest `ui/src/properties.test.ts`.** These are the properties the runner does not implement, written to PROPERTIES.md's text. Each runs 64 cases from fixed seeds; set `MDEDIT_PROP_RUNS` for more. Saved bytes are rendered by micromark with GFM, which is not MDEdit's code.
  - **P-15 (table commands).** Generation: 1–3 tables, 1–5 columns, 0–6 body rows, random outer pipes, padding and alignment spelling, short and long rows, escaped pipes in code, cells ending in a backslash; at top level, in quotes and in list items. Steps: 1–8 of insert or delete row or column, alignment, and cell edits (with `|`, `\` and hard breaks). Oracle: every table's grid and alignment equals the model's; hard breaks are `<br>`; untouched tables keep their bytes; the outer-pipe style is kept on unescalated saves; a one-column table has a pipe in every row. No case may end with a fidelity warning.
  - **P-16 (list operations).** Generation: markers `-` `*` `+` `1.` `1)`, starts 0–999, varied spacing, nesting up to 4 with mixed kinds, items with several paragraphs and code, tasks, adjacent lists, a third of them in a quote. Steps: 1–6 of Enter (at the end and in the middle), Indent, Outdent, Lift, Delete, toggle task, and typing. Oracle: list kinds, starts, items, text, task states and nesting equal the model's; untouched ordered items keep their numbers (B3). Cases whose result Markdown cannot hold give a fidelity warning and are counted, not compared (below 1/8 of the cases).
  - Both pass at 64 cases, and also at 600 except one P-16 case (§7).
- **Vitest `ui/src/editing.test.ts` (14).** Insert commands and where the caret lands; table navigation; every typing and Enter rule, including web addresses, code and intraword text. Rich-paste parse rules on a DOM (happy-dom): marks from tags and styles, Word, Google Docs, task boxes, code languages, alerts, images, links, own copy against a look-alike. Copy as Markdown and Markdown paste through the real core.
- **Rust.** `images` (resolving, network and device paths, sniffing, written sources resolving back, the images folder, PNG from a DIB); `clipboard` (HTML Format round trip); `settings` (new keys).
- **End to end: `e2e/run7.mjs` and `e2e/features.mjs`.** Eight sections (§2). They use no system clipboard and touch no shared desktop state. The only network use is a server on 127.0.0.1 that the suite starts.

## 5. Deviations

Each is also in ARCHITECTURE.md, marked "(milestone 7, 2026-11-14)".

| § | Instead | Why |
|---|---|---|
| 6.4 | The source editor writes into the node when it closes and when the document is read for Rust, not every 150 ms. | One editing session is then exactly one transaction and one undo entry (B20), with no history juggling. |
| 6.4 | Table alignment is a decoration, not a node view. | A node view that set attributes on cells hung the window: ProseMirror read the attributes as edits. |
| 6.5 | The Enter rules (fence, rule, math, pipe row) are keymap commands. A pipe row becomes a header with one empty row. | Input rules fire on typed text, not on Enter. |
| 6.6 | Insert > Math is a sub-menu (Inline Formula, Formula Block). Inserts start from a template that is selected. | UI-1 names one "Math" item, and CMD-19 needs both kinds. |
| 6.7 | Pasted nodes never keep their sid: there is no Tier R for cut and paste. MDEdit's own HTML is marked `data-mdedit` and carries node attributes in `data-md`. | Simpler, and pastes back losslessly. |
| 9.2 | No `image` crate. A screenshot arrives as PNG and is written as is; other pasted types keep their type; a clipboard DIB (Edit > Paste) is turned into PNG with the `png` crate. | Smaller and enough for IMG-2. |
| 9.1 | A source starting with `/` is resolved from the drive root. A query or fragment is not part of the file name. Files are capped at 64 MB. | What a browser would do for a file page; `img.png?raw=true` is common in READMEs. |
| 7.3 | `image_pick` answers a token, not a path, and `image_import` takes a token. `clipboard_write` takes `{html, delta}`. | The page names no file (milestone 5, F5). |

## 6. Decisions made (please confirm)

1. **Insert templates.** Formula block `E = mc^2`, inline formula `x^2`, front matter `title: `, and a short flowchart. Each is selected so typing replaces it. Insert and edit are two undo entries.
2. **Inserted blocks** take the place of an empty paragraph, else go after the caret's top-level block. After a rule, the caret goes to a paragraph after it.
3. **Enter in a table** moves to the cell below; Tab in the last cell adds a row.
4. **Dropped images.** The dialog offers Copy (the default) or Link. Link writes a relative path when the file is on the same drive, else a `file:///` URL.
5. **Pasted images** are named `image-YYYYMMDD-HHMMSS[-n].<type>` with alt text `image` (GitHub's habit). Copying the same file twice reuses it.
6. **A typed web address** becomes a bare autolink when a space follows it.
7. **Copy** of a whole table writes it in the default (aligned) style; the Markdown on the clipboard is CRLF.
8. **A paste or cut** is its own undo entry.
9. **Ctrl+click** opens http, https and mailto links in the browser, and relative `.md`, `.markdown` or `.txt` links in a new window.

## 7. Known gaps

- **Not run:** the confirming end-to-end run, the release build, the milestone 4–6 suites (§3).
- **P-16 at 600 cases: one case still differs** (seed 1935). After an Enter in the middle of an item, a later split leaves the formatted view's list start off by one; the file is right. The emitter numbers new items from the source, and the model can only approximate that.
- **Core findings from P-15 and P-16** (contest code; not changed, and the runner is green):
  1. An escalated save (guard levels 2–3) rewrites the whole top-level block. It can renumber untouched ordered items, against B3's must; P-16 counts these cases.
  2. A table that is rewritten defensively takes the default style.
  3. pulldown-cmark ends a table at a row of empty cells (` | `), where GFM goes on.
- **Copy and paste across documents** do not carry sids (no Tier R).
- **Not checked automatically:**
  - Edit > Cut / Copy and Paste from the menu with the real clipboard: only with `MDEDIT_E2E_CLIPBOARD=1`; the fake clipboard is used by default.
  - Edit > Paste of a real bitmap.
  - The native context menu's Image Properties item and the alert type: the commands are run from the page in the tests; milestone 6's context suite covers the native menu.
  - Remote images over real HTTPS: the tests use a 127.0.0.1 server.
- The main bundle grew (DOMPurify, highlighting, the node views). Mermaid and KaTeX are lazy chunks.

## 8. Blocking issues

None in the requirements or the contract. To finish the milestone:
1. Re-run `node e2e/build.mjs`, then `node e2e/run7.mjs --evidence 6-milestones/evidence/M7` with `MDEDIT_CMARK_GFM` set.
2. Re-run `run6.mjs`, `run5.mjs` and `run.mjs`.
3. Run `npm run tauri:build`, and check with `grep -a` that `e2e_clipboard`, `e2e_drop` and `MDEDIT_E2E_FAKE_CLIPBOARD` are absent from the shipped executable.
4. Commit the evidence.

## 9. Review fixes (2026-11-14)

The review (`6-milestones/M7-REVIEW.md`, "accept with fixes", 0 blockers, 3 majors, 12 minors) is
answered on `main` in `151cce0..78555f2`. Before that, the coordinator finished the open runs in
`9c4fc08` (run7 94/95, the failing check being the reviewer's F4; run6 183/183; run5 217/217;
run.mjs all pass; release build OK, no e2e strings in it).

| Finding | Fix | Test |
|---|---|---|
| **F1** (major) edits in an open source editor invisible to the dirty flag, close prompt, recovery | `source.ts` tells the controller on every change; `DocController.dirty` counts an editor holding unwritten text, `editsChanged` updates the title and schedules the checkpoint; Save from the close prompt flushes the editor first. | e2e `nested`: type in an open editor, `*` in the title, WM_CLOSE gives the prompt, Save writes the editor's text. |
| **F2** (major) ArrowDown out of a table made an invisible cell | No gap cursor inside `table` / `table_row` (`allowGapCursor: false`). `tableArrow`: ArrowDown in the last row and ArrowUp in the first leave the table (to the text beyond, or a new paragraph). | Vitest: both directions; every gap-cursor position of a document with each container type wraps typed text in a paragraph, never a cell. e2e `sequences`: ArrowDown out, typing gives a paragraph. |
| **F3** (major) allow-list not applied | `USE_PROFILES` removed. The new test also found that `forceKeepAttr` made DOMPurify skip writing rewritten image sources back, so images in HTML kept their original source (remote ones were stopped by CSP alone, local ones did not load). Removed. `sanitize-vectors.json` (21 vectors) for this test and milestone 8's `ammonia`. | Vitest `render/sanitize.test.ts` on jsdom (happy-dom breaks DOMPurify); e2e `render`: an image in an HTML block loads through the protocol. |
| **F4** reopen check counted empty paragraphs | The check ignores empty paragraphs; Ctrl+Enter in a code block moves into an empty paragraph right after it (`exitCodeBlock`). | Vitest; e2e `document`. |
| **F5** any line with `\|` became a table | A table needs a line starting with `\|` and holding another. Each Enter rule closes the history (its own undo step), and Backspace right after it gives the typed line back (`enterRuleMemory`, `undoEnterRule`). | Vitest. |
| **F6** Mermaid directives switched HTML labels on | `secure` keys add `htmlLabels`, `flowchart`, `themeCSS`, `dompurifyConfig`; the SVG is cleaned (no foreignObject, img, image, script, external href or `url()`, handlers). | Vitest `cleanSvg`; e2e `render`: a directive asking for HTML labels gives none. |
| **F7** Link in an untitled document wrote a `file:///` path | Link, like Copy, asks to save the document first (`importImage`). | e2e `images`. |
| **F8** Word's temporary image paths | `file:` images in pasted HTML go to `image_import_pasted`, which copies only files under the user's temporary folder into the images folder; the others are left out with a message. | Rust `in_temp_folder`. Not run end to end (needs Word). |
| **F9** property tests deviate from the property text | Render with cmark-gfm when `MDEDIT_CMARK_GFM` is set (else micromark). Escalated saves that renumber untouched items or lose a table's style now fail unless their seed is on a named known-failure list (empty; none at 64 cases). Two cmark-gfm 0.29 quirks handled in the oracle (task boxes in loose lists in quotes; empty task items). | Both renderers pass at 64 cases. |
| **F10** escalation renumbers and drops table style | **Not fixed** (not contained: levels 2–3 rewrite the whole block from the model). Recorded for milestone 10; the P-15 / P-16 known-failure lists make any occurrence visible. | — |
| **F11** view's list start differs from the file | The save's rebase carries each ordered list's start from the guard's parse, and the controller sets it; the rebase also pairs blocks when the model has empty paragraphs. **Before a save** the view can still differ in rare sequences (seed 1935 of 600): milestone 8's export must build its tree from the emitted generation, not from the delta. | P-16 also compares the view after the save with the file. |
| **F12** unbounded image work | Protocol requests run on 8 workers; `image_import` refuses files above 64 MB before reading and reads outside the session lock. | By code; not load-tested. |
| **F13** the tour had no final line ending | Cause: after a first save that could not rebase (an empty paragraph), the blocks still named the new document's empty generation, so the tail rule saw an empty base and wrote no ending. `Session::emit` now treats that case as a new document when the file saved last ends with a line ending. (The first commit for F13, `4ebf9d3`, changed the tail rule on a wrong guess and is undone in `09b41e2`; its core test stays as a regression test.) | Vitest through the core; e2e `document` checks the final CRLF. Runner unchanged (409/409, must 0/828, should 0/180). |
| **F14** Ctrl+click path forms | A relative link on the document's own share opens; the accepted forms are stated in the code and §9.3. | By code. |
| **F15** tour coverage | Headings 3–6, an escape (typed with the setting off), an image title, a TIP alert, the final line ending. | e2e `document`. |
| §5 note | ARCHITECTURE §6.4 note (5) now says alignment is a decoration. | — |

Report correction (review §4, item 3): "pulldown-cmark ends a table at a row of empty cells where GFM
goes on" was wrong: cmark-gfm does the same; only micromark goes on.

Gates after the fixes:

| Gate | Result |
|---|---|
| Runner | 409 of 409; must 0/828, should 0/180; P-01 … P-14, P-17 ok (after `09b41e2` and `5e3abd0`) |
| `cargo test --workspace` | 120 passed, 0 failed, 1 ignored |
| `npm test` | 97 of 97 (8 files); `npm run check` clean |
| Fuzz | not re-run after the fixes |
| `node e2e/build.mjs` (`CARGO_BUILD_JOBS=2`) and `node e2e/run7.mjs` (cmark-gfm) | **105 of 105** after the follow-up below (`evidence/M7/e2e7-log.txt`, `e2e7-results.json`, `feature-tour.md`, `feature-tour.cmark-gfm.html`). `run6.mjs`, `run5.mjs`, `run.mjs`: the coordinator runs them. |
| `npm run tauri:build` | not re-run |

**Follow-up after the coordinator's run7 (103 of 105 at `5689454`):**
- **F2 on the real key path.** In WebView2 an ArrowDown in a row of empty cells moves to the next cell of the *same* row, so two ArrowDowns never reached the last row, and the text typed then became a cell. `tableArrow` now moves to the same column of the next or previous row itself (as `prosemirror-tables` does), and out of the table from the last or first row. The unit test that asserted the old "the browser moves between rows" now checks the row moves (fails on `5689454`).
- **The footnote in the tour.** An app bug, not the script: a table command (here Format > Table > Alignment) replaces the table, which mapped the caret past it; the next ArrowDown then went on from the paragraph below the table into the footnote definition, and the rule and everything after it were inserted after the definition. Table commands now keep the caret in its cell (new unit test, fails on `5689454`). The tour now has the definition at the end with its text and ends with CRLF.
- The e2e check for F2 expected a paragraph right after the table; in the Sequences document a list follows, and ArrowDown goes to the start of its first item (as in other editors). The check now says so.

**Left open:** `run6.mjs`, `run5.mjs`, `run.mjs`, the release build and the fuzz seeds (the coordinator runs them); F10 (milestone 10); F11 before a save (milestone 8 export must use the emitted generation); F8 against real Word.
