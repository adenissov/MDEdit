# Milestone 7 review: editing features

Date: 2026-11-14. Commit range: `9624fbc..9c4fc08` on `main`. `7769755` only touches `BRIEF.md` and `PROCESS-FLOW.html`, and `9c4fc08` is the coordinator's evidence. This review follows `6-milestones/REVIEW-BRIEF.md`. The builder's report is `6-milestones/M7-REPORT.md`.

## 1. Verdict

**Accept with fixes.**

What holds:
- The feature tour reads correctly as GitHub's own engine (cmark-gfm 0.29.0.gfm.13) renders it, construct by construct (§2.1).
- The security boundary held against everything I threw at it on the real window (§2.2). I tried hostile HTML blocks, Mermaid directives and HTML labels, KaTeX `\href` / `\url` / `\includegraphics` / `\htmlStyle`, remote `<img>`, `srcset`, `poster`, `background`, `<iframe>`, `<object>` and `<embed>`. No script ran, no request reached my 127.0.0.1 server, and the remote-image bar appeared.
- The `mdimg` protocol's path handling is careful. UNC paths in every spelling I tried, device paths, drive-relative paths, `file://host`, percent-encoded forms, `..` above the root and the sniffing all behave as designed.
- The driver still goes through `commands.ts`. The typing rules and Enter rules live only in the window's plugins and keymap, so contract behaviour is unchanged. The runner is green.

Three major findings should be fixed before milestone 8 builds on this:
- **F1:** while a formula, diagram, HTML or front-matter source editor is open, its text is invisible to the dirty flag, the title, the close prompt and recovery. Closing the window loses the edit without asking. Reproduced.
- **F2:** ArrowDown from the last row of a table puts a gap cursor inside the table. Text typed next becomes a third cell of the last row. GitHub drops that cell, so the text disappears there, and the save raises a fidelity warning. Reproduced.
- **F3:** the sanitizer's GitHub allow-list is not in effect. `USE_PROFILES: {html: true}` makes DOMPurify replace `ALLOWED_TAGS` and `ALLOWED_ATTR` with its own HTML profile. As a result, `<dialog open>`, `popover`, `hidden`, `inert`, `bgcolor` and `background` reach the page. Today CSP is the only thing that stops the remote loads, and milestone 8's `ammonia` export, which reads `sanitize.json`, will disagree with the view.

**The coordinator's one failing check** ("the saved file reopens with every block in place") is a wrong check, not an editor bug (F4, minor).
- The two empty paragraphs come from the test script's own `Enter, Up` pattern, together with Ctrl+Enter (ProseMirror's `exitCode`). `exitCode` always creates a new paragraph after a code block, even when an empty one already follows.
- Markdown cannot hold an empty paragraph, and by design the emitter and guard skip them (ARCHITECTURE §4.7, §6.2). The check should compare outlines without empty paragraphs.

Counts: **0 blockers, 3 majors, 12 minors.**

## 2. Gate results (rerun by the reviewer)

| Gate | Result |
|---|---|
| `cargo build --release -p mdedit-cli -p mdedit-test-runner` | ok |
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | 409 of 409 cases. **must 0/828, should 0/180** (unchanged). P-01 to P-14 and P-17 ok (64 runs each). P-15 and P-16 are not implemented in the runner. |
| `cargo test --workspace` | 118 passed, 0 failed, 1 ignored (the symbolic-link test, as before) |
| `npm test` (ui) | 68 of 68 (7 files). `npm run check`: 0 errors, 0 warnings. |
| P-15 / P-16 at 600 cases (`MDEDIT_PROP_RUNS=600`) | P-15 passes. P-16 fails at seed 1935 (the builder's known case, F11). |
| `node drivers/coder-2/fuzz.ts` 1 / 2 / 3 | 488 saves each. Failures: 1 (`0393`), 0, and 2 (`0316`, `0470`), the same fidelity warnings as on the base. No crash and no new kind of failure. |
| Release exe (the coordinator's `tauri:build`, not rebuilt) | 17,794,048 bytes. `grep -a` finds none of `e2e_clipboard`, `e2e_drop`, `e2e_dialog_answer`, `e2e_context_menu`, `MDEDIT_E2E` or `MDEDIT_SETTINGS_DIR`; the e2e exe contains all of them. |
| `node e2e/run7.mjs --only document` (a reviewer copy with an outline dump after each step) | 28 of 29. The same reopen failure as the coordinator's run; analysed in F4. |
| Cold start (`e2e/coldstart.ps1`, e2e build, 34 KB README, 6 runs) | Warm median 1,662 ms (1,554 to 1,816). The page loads in 268 to 339 ms after the window is built, against 230 to 350 ms at milestone 5. KaTeX and Mermaid are lazy chunks, and the main chunk is 792 KB (milestone 6: 678 KB). NF-1 is still missed by about 0.15 s, as before, almost all of it inside WebView2's own start. **NF-2:** 17.8 MB against the 30 MB budget. |

I did not rerun `run6.mjs`, `run5.mjs`, `run.mjs` or the full `run7.mjs`; I used the coordinator's results (§5). Every run and probe used the e2e build's isolated settings, recovery and WebView2 folders, and the fake clipboard; none touched the system clipboard. One probe pressed Ctrl+S in an untitled window, which may have shown a native Save dialog; it closed with the app and nothing was saved. No process was left running; I checked `mdedit`, `tauri-driver` and `msedgedriver`. My temporary folders in `%TEMP%` are removed.

My probes are in the scratch directory, not in the repository:
- `probe-sec.mjs` (hostile content on the real window, with a request-counting 127.0.0.1 server);
- `probe-edit.mjs` (closing with a source editor open, typing rules, table navigation, Link drop on an untitled document, Word-style paste);
- `probe-table.mjs` (ArrowDown out of a table, then a save);
- `emptyrow.ts` and `finalnl.ts` (core probes through `CliCore` and the real controller);
- `features-probe.mjs` (the `document` section with an outline after each step).

### 2.1 "Ends with": the feature tour

`feature-tour.md` and `feature-tour.cmark-gfm.html` read correctly as GitHub's engine draws them:
- **Headings and inline formats:** both heading levels; bold, italic, bold+italic, strikethrough and inline code; `<ins>`, `<sub>` and `<sup>`.
- **Breaks and links:** the backslash hard break, an inline link, and the `www.` autolink.
- **No needless escapes:** `2 * 3` stays literal (P-07).
- **Footnote:** the reference and its section.
- **Lists:** nested, numbered, and a task list with one item checked.
- **Quotes:** a nested quote, and the `[!WARNING]` marker on its own line.
- **Code:** `rust` and `js` fences with `lang`.
- **Table:** a right-aligned column.
- **Rule and images:** the rule; `<img width="64">` inline with two Markdown images.
- **Math and diagram:** a `$$` block and a `mermaid` fence.

Points that need the user's eye on GitHub itself:
- **Rendered only by GitHub's own pipeline, not by cmark-gfm:**
  - alerts;
  - math;
  - Mermaid;
  - front matter.
- **Backslash-punctuation in the formula:** the formula contains `\,`, and cmark-gfm reads `\,` in the `$$` paragraph as an escape. I could not confirm whether GitHub's math reads the raw source there. A ```` ```math ```` fence is immune.
- **No final line ending:** the file ends without one. ARCHITECTURE §4.9 says a new document ends with CRLF (F13).

Constructs of REQUIREMENTS §4 not in the tour:
- **Authorable in formatted view but absent:**
  - H3 to H6 (Ctrl+3…6);
  - a case where an escape is needed (CM-12, for example `*` typed with typing rules off);
  - an image `title` (IMG-4; the `images` section covers it);
  - alert types other than WARNING.
- **Not writable from scratch in formatted view, legitimately:**
  - Setext headings;
  - indented code;
  - reference links and definitions;
  - `<…>` autolinks;
  - entities;
  - HTML blocks (MD-4 says there is no "insert HTML");
  - the MD-6 variants;
  - soft breaks.

### 2.2 Security probes (real window, `probe-sec.mjs`)

| Vector | Result |
|---|---|
| `<img src=x onerror>`, `<a href="javascript:">`, `vbscript:`, `data:` links, `<svg><script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<math>`, forms and inputs | No script ran (`window.__pwn` stayed unset). `style`, `iframe` and forms were removed (iframe and style blocks become a source chip). |
| Remote `<img>` / `srcset` in HTML; `poster`, `background` and `src` on media | **0 requests** to the probe server. The bar appeared. |
| `<dialog open>`, `<p popover>`, `<div hidden>`, `inert`, `tabindex`, `draggable`, `bgcolor`, `background` | **Kept** (F3). |
| Mermaid `%%{init: {securityLevel: "loose", themeCSS: "} * {display:none} x {", flowchart: {htmlLabels: true}}}%%`, `click A "javascript:…"`, a label `<img src=remote onerror>` | `securityLevel` and the CSS stayed safe, and the app UI stayed visible. But `htmlLabels` was switched on, and the label's `<img src="http://127.0.0.1:…">` is in the page; only CSP blocked it (F6). |
| KaTeX `\href{javascript:…}`, `\url`, `\includegraphics`, `\htmlStyle` | Shown as errors; no `<a>` and no `<img>`. |

## 3. Findings

### F1 (major): edits in an open source editor are invisible to the dirty flag, the close prompt and recovery

- **Where:**
  - `mdedit/ui/src/pm/nodeviews/source.ts:19-27, 81-89` (text is committed only on close or `flushSourceEditors`);
  - `mdedit/ui/src/controller/index.ts:161-166` (`get dirty` does not flush);
  - `mdedit/ui/src/app/files.ts:241-257` (`closeRequested` checks `dirty` without flushing);
  - `files.ts` checkpoints (scheduled only by changes to the ProseMirror document).
- **What is wrong:** by design (deviation §6.4 (1)), the source editor writes into the document only when it closes or when the document is read for a save, a toggle or a checkpoint. Nothing else knows about its text:
  - the title shows no `*`;
  - `controller.dirty` is false;
  - no recovery checkpoint is scheduled while typing in it;
  - the close sequence does not flush before asking `dirty`.
- **Failure scenario (reproduced):**
  1. Open `closeme.md` holding a `$$ x^2 $$` block.
  2. Double-click the formula and type `+y^2`. The editor shows `x^2+y^2`, `dirty` is `false`, and the title is `closeme.md - MDEdit` with no `*`.
  3. Post WM_CLOSE (what the close button and Alt+F4 send).
  4. The window closes at once with no "Save changes?" prompt. The edit is lost and the file is unchanged.
  - The same happens on Exit, and on a crash (no checkpoint). A long Mermaid or front-matter edit is the realistic case.
- **Fix:**
  1. Have `closeRequested`, and the controller's `dirty` path used for the title, run `flush` first, or make `dirty` true while any open editor's text differs from its committed text.
  2. Schedule a checkpoint from the editor's `onChange`.
  3. Update the title from it.
  4. Add an e2e check: edit in an open editor, then WM_CLOSE, then expect the prompt.

### F2 (major): ArrowDown out of a table's last row types into a new, invisible cell

- **Where:** `mdedit/ui/src/app/editor.ts:220` (`gapCursor()`, new in milestone 7) together with the keymap at `:193-204`. Nothing handles vertical arrows in tables, and `table` / `table_row` allow a gap cursor.
- **What is wrong:** from the last cell, ArrowDown gives `{"type":"gapcursor","pos":16}` inside the table, after the last row, instead of moving to the paragraph below. Text typed there is wrapped into a new `table_header` cell appended to the last body row.
- **Failure scenario (reproduced):**
  1. Open `t.md` (`| A | B |` / `|---|---|` / `| 1 | 2 |` / blank line / `After.`).
  2. Put the caret after `2`, press ArrowDown and type `Next`.
  3. The model's last row has three cells.
  4. Ctrl+S writes `| 1   | 2   | Next |` (and re-pads the whole table) and shows "Some content could not be written exactly (1 block(s))".
  - GitHub, cmark-gfm and the reopened file drop the extra cell, so "Next" is gone.
  - Leaving a table with ArrowDown is an everyday action.
- **Fix:**
  1. Disallow the gap cursor inside tables (`allowGapCursor: false` on `table` and `table_row`, or filter it in the plugin).
  2. Add ArrowUp / ArrowDown commands for table cells, as `prosemirror-tables`' `arrow("vert", …)` does: next row, else `Selection.near` after the table.
  3. Add an e2e step and a unit test.

### F3 (major): the sanitizer's allow-list is not applied

- **Where:** `mdedit/ui/src/render/sanitize.ts:44-53`.
- **What is wrong:**
  - **The profile replaces the list.** In DOMPurify 3.4.17, `USE_PROFILES` replaces `ALLOWED_TAGS` and `ALLOWED_ATTR` (`purify.es.mjs:1369-1375`; its README says not to combine them). The effective list is therefore DOMPurify's HTML profile minus `FORBID_TAGS` / `FORBID_ATTR`, not `sanitize.json`.
  - **Extra elements and attributes pass.** That profile includes `dialog`, `video`, `audio`, `canvas`, `template`, `slot`, `marquee`, `font`, `center`, `fieldset`, `label`, `option`, and the attributes `popover`, `hidden`, `inert`, `draggable`, `bgcolor`, `background`, `poster`, `autoplay`, `face`, `loading`, `crossorigin` and `nonce`.
  - **GitHub-allowed items are dropped.** `h7`, `h8`, `itemprop`, `accesskey`, `abbr`, `axis`, `charoff`, `compact`, `hspace` and `vspace` are lost.
  - **No unit test.** None exists for the sanitizer. ARCHITECTURE §9.3 requires both sanitizers to run against one shared file of attack vectors; that file does not exist.
- **Failure scenarios:**
  - (Probed) A document's `<dialog open>`, `<p popover>`, `<div hidden>` and `<table bgcolor background="http://…">` are rendered with those attributes; GitHub strips them.
  - **Remote loads:** `background` / `poster` remote loads are stopped only by CSP (0 requests in my probe), not by the image rewrite. The defence in depth of §9.3 ("every image source goes through the protocol") is missing for those attributes.
  - **Milestone 8:** the `ammonia` export reads `sanitize.json` and will drop what the view shows. The architecture promises an export that "always matches what is on screen".
- **Fix:**
  1. Remove `USE_PROFILES`; keep the explicit lists. Note that DOMPurify's default `ALLOWED_URI_REGEXP` and the `href` hook still apply.
  2. Add a Vitest file (happy-dom) driven by a shared `sanitize-vectors.json` that milestone 8 reuses for `ammonia`, including the elements above.

### F4 (minor): the reopen check of the feature tour compares empty paragraphs

- **Where:** `mdedit/e2e/features.mjs:588-592`; the cause is in the steps at `:466-506` and `:533-550`.
- **What happens:** traced with an outline after each step.
  - **The js code block:** after the `js` block, `Ctrl+Enter` (`exitCode` from `baseKeymap`) adds a paragraph although one already follows. The trailing empty paragraph is the one the alert step left.
  - **The table:** the table step's `Enter, Up` adds another. Insert > Table replaces one, and after the table the caret is in the second of the two empty paragraphs (position 363). Insert > Horizontal Rule replaces that one, so the first stays between the table and the rule.
  - **The diagram:** the step's `Enter, Up`, run while the caret already sat in an empty paragraph, leaves the one before the footnote definition.
  - **On save:** the emitter skips empty paragraphs, as designed (ARCHITECTURE §4.7, §6.2), so the reopened outline is shorter.
  - **The check's error:** it compares raw outlines, which the guard's own notion of equality does not.
- **Fix:**
  1. Drop empty paragraphs from both outlines before comparing.
  2. Optionally, make Ctrl+Enter reuse an empty paragraph that directly follows the code block, so they do not pile up.

### F5 (minor): any plain line containing `|` becomes a table on Enter

- **Where:** `mdedit/ui/src/pm/inputrules.ts:123-129, 149-150`.
- **What is wrong:** `pipeCells` accepts a line without a leading pipe as soon as it splits into two parts.
  - **Probed:** typing `Use the a | b form here` then Enter gives a table.
  - **Backspace cannot take it back:** Backspace does not undo it, because Enter rules are keymap commands, not input rules.
  - **Undo removes too much:** after fast typing, Ctrl+Z removed the conversion together with the typed line.
  - **Other editors:** GitHub has no such rule, and Typora needs a leading `|`.
- **Fix:**
  1. Require the line to start with `|` (and contain at least one more).
  2. Close the history before the conversion, so Ctrl+Z restores the paragraph.
  3. Let Backspace right after it restore the text.

### F6 (minor): Mermaid directives switch on HTML labels, which put remote `<img>` into the page

- **Where:** `mdedit/ui/src/render/mermaid.ts:15`.
- **What is wrong:** `flowchart.htmlLabels: false` is not a secure key. A `%%{init: {"flowchart": {"htmlLabels": true}}}%%` directive turns HTML labels on, and Mermaid's own DOMPurify then allows `<img src="http://…">` inside `foreignObject`. Probed: the element is in the page and only CSP blocked the request. Images in labels also bypass the image protocol entirely.
- **Fix:**
  - Pass `secure: [...defaults, "flowchart", "htmlLabels"]` (or strip `%%{init` from the source before rendering).
  - Alternatively, post-process the SVG with the same sanitizer settings, which forbid `img` and `foreignObject`.

### F7 (minor): "Link" in an untitled document writes an absolute path with the user's profile in it

- **Where:** `mdedit/src-tauri/src/commands/images.rs:87-89`; `shell/shell.ts:372-380` saves first only for Copy.
- **What is wrong:** with no document folder, `src_for` returns a `file:///` URL.
- **Failure scenario (probed):** drop `dropped.png` on an untitled window and choose "Link to the file". The source is `file:///C:/Users/<user>/AppData/Local/Temp/…/dropped.png`. It stays absolute after the later Save As, does not render on GitHub, and publishes the local user name.
- **Fix:** run `ensureSaved` for Link as well (as IMG-3 does for paste), or rewrite `file:` sources relative to the folder chosen at the first save.

### F8 (minor): Word pastes keep Word's temporary image paths

- **Where:** `mdedit/ui/src/pm/paste/index.ts:120-130` (only `data:` images are saved).
- **What is wrong:** Word puts pictures on the clipboard as `file:///C:/Users/<user>/AppData/Local/Temp/msohtmlclip1/01/clip_image001.png`.
- **Failure scenario (probed):** the pasted image node keeps that `src`. It vanishes when Word clears its temp folder, never renders on GitHub, and leaks the user name.
- **Fix:** have Rust copy pasted `file:` images found in the paste into the images folder. Restrict this to sources under `%TEMP%`, because the page must not name arbitrary files. Otherwise drop the image and keep its alt text, with a message.

### F9 (minor): P-15 / P-16 pass while parts of their must are not met

- **Where:** `mdedit/ui/src/properties.test.ts:233-236, 265, 455-484, 137-139`.
- **What is wrong:** the tests are real (generation and oracles follow PROPERTIES.md, and the steps go through the model commands), but they deviate from the property text in four ways:
  - **B3 renumbering:** cases where an escalated save renumbers untouched ordered items are counted and reported, not failed. PROPERTIES.md P-16 says that part is **must** (Q12).
  - **Style on escalation:** the outer-pipe style is not checked after an escalated save (P-15 asks for the style).
  - **Warned cases:** up to 1/8 of P-16 cases with a fidelity warning are excluded.
  - **Renderer:** the reference renderer is micromark, not comrak or cmark-gfm. This is the source of the wrong core finding (§4, item 3).
  - These deviations are disclosed in the report. At 64 runs none of the counted cases occurs, so the gate does not show them.
- **Fix:**
  1. Report counted cases as a failing expectation, or a named known-failure list that the reviewer sees.
  2. Render with cmark-gfm or comrak when available, as `features.mjs` does.

### F10 (minor): escalation rewrites untouched list numbers and table style (core findings 1 and 2)

- **Where:** `mdedit-core` escalation levels 2–3 (`guard/escalate.rs`, walker).
- **What is wrong:** confirmed from the code path and the builder's P-15 / P-16 counts.
  - A block the guard re-emits whole is written with default numbering and table style. This breaks B3's must for untouched ordered items, and B10 for tables.
  - It only happens after levels 0–1 fail.
  - The rendered result is the same, except for byte noise in the diff.
- **Fix:** let the level-2/3 emission keep item numbers and table hints from the sids it still has. This is not needed before milestone 8; schedule it before milestone 10.

### F11 (minor, fix before milestone 8): the formatted view can show a list start the file does not have (P-16 seed 1935)

- **Where:** `mdedit/ui/src/commands.ts:61-106` (`keepSplitStarts`).
- **What is wrong:** reproduced. After `enter-mid`, two outdents and a lift in a quoted list, the model's list starts at 6 and the saved file at 5. The file is right.
- **Failure scenario for milestone 8:** export builds its tree from the delta (`expected_tree`, ARCHITECTURE §10.1), so the exported list starts at 6 and disagrees with the file and with GitHub.
- **Fix:** either make the model's `start` come from Rust after each save (rebase), or have the exporter take list starts from the emitted text.

### F12 (minor): unbounded threads and memory in the image paths

- **Where:**
  - `mdedit/src-tauri/src/app.rs:240-242` (one `std::thread::spawn` per image request);
  - `commands/images.rs:85` (`std::fs::read` of a chosen or dropped file, no size cap, under the session lock).
- **Failure scenarios:**
  - A document with a few thousand images starts a few thousand threads at once. With remote images allowed, each may block for 10 s.
  - Dropping a multi-GB file named `.png` reads all of it into memory before sniffing, and blocks every other command of the window meanwhile.
- **Fix:**
  - Use a small worker pool or `tauri::async_runtime::spawn_blocking`.
  - In `image_import`, read the first bytes to sniff, then copy with `std::fs::copy` or a capped read (64 MB, as the protocol does), outside the session lock.

### F13 (minor): the tour file has no final line ending

- **Where:** evidence `feature-tour.md`, which ends `[^1]: A footnote.` without CRLF.
- **What is wrong:** ARCHITECTURE §4.9 / B8 says a new document ends with a final CRLF.
- **What I tried:** I could not reproduce it through `CliCore` with new documents ending in a paragraph or a footnote definition (both keep CRLF), so the cause is something in the app's sequence: an untitled save via IMG-3, front matter, or blocks inserted before the last one.
- **Fix:** bisect with the `document` steps, and add a check to the tour that a saved new document ends with CRLF.

### F14 (minor): Ctrl+click on links resolves any path form

- **Where:** `mdedit/src-tauri/src/commands/images.rs` (`link_open_file`) uses `images::resolve`.
- **What is wrong:**
  - **No network-drive check:** absolute paths and `file:` URLs are accepted, and a mapped network drive is not checked (`is_remote_drive`), unlike the protocol. A click is a user gesture, so this is acceptable, but it is not what the report states ("relative .md links").
  - **Shares refused:** a document that is itself on a UNC share cannot open its own relative `.md` links, because they resolve to `Network` and are refused.
- **Fix:** accept `Network` paths on the document's own share (`same_share`), and state the accepted forms in §9.3.

### F15 (minor): the feature tour leaves out some authorable constructs, and its GitHub-only parts are unchecked

- **Where:** `mdedit/e2e/features.mjs:384-600`.
- **What is missing:** see §2.1 for the full list:
  - H3–H6;
  - a needed escape (CM-12);
  - an image title;
  - a second alert type.
- **What is unchecked:** alerts, math, Mermaid and front matter rely on GitHub's own pipeline, which cmark-gfm does not run, and `\,` inside `$$` is uncertain.
- **Fix:**
  1. Add the four constructs.
  2. Have the user paste `feature-tour.md` into a GitHub preview once and record the result in the evidence.

## 4. The builder's core findings and the P-16 start issue

| Finding | Confirmed? | Rating | Before milestone 8? |
|---|---|---|---|
| 1. An escalated save renumbers untouched ordered items (B3) | Yes, from the escalation code path and the property counts. It only happens after levels 0–1 fail; at 64 cases, 0 occurrences. | minor (F10) | No; schedule before milestone 10. |
| 2. An escalated table loses its style | Yes, same path. | minor (F10) | No. |
| 3. "pulldown-cmark ends a table at a row of empty cells where GFM goes on" | **Not a defect.** cmark-gfm 0.29.0.gfm.13, GitHub's engine, also ends the table at ` \| `; only micromark goes on. The emitter writes an empty row as `\|  \|  \|` even in a pipe-less table (probed: `a \| b`, `--\|--`, `1 \| 2`, `\|  \|  \|`, `3 \| 4`), which GitHub keeps. | none | No. Correct the report's wording; the generator's avoidance is harmless. |
| P-16 seed 1935: the view's list start is off by one; the file is right | Yes (start 6 in the model, 5 in the file). | minor (F11) | **Yes**, because export reads the model. |

## 5. Builder's decisions and deviations (report §5, §6)

- **Deviations:** all are reasonable and recorded in ARCHITECTURE.
  - **Commit on close or flush:** sound for undo, but it needs F1's fix.
  - **Alignment as decorations:** ARCHITECTURE §6.4 note (5) still says "a node view of `table`", while the code and the report say decorations. Correct the note.
  - **No Tier R for cut and paste:** fine.
  - **`image_pick` answers a token:** good; the page never names a file.
- **Decisions to confirm:** 1–3, 5, 6, 8 and 9 are the expected behaviour.
  - **Decision 4 (Link):** needs F7.
  - **Decision 7 (copy):** the clipboard text is CRLF, and a whole table is written aligned. Fine. I checked that copied Markdown keeps the document's markers and delimiters (`*` bullets, `__bold__`, Setext) through the nodes' hints.
- **Milestone 8 readiness:**
  - **Reusable as is:** `render/katex.ts`, `render/mermaid.ts` (an SVG string) and `render/highlight.ts` (tokens).
  - **Needs work:** KaTeX renders into an element (`renderTex(el, …)`); export needs a string-returning variant, which `renderToString` makes trivial.
  - **Must be fixed first:** the sanitizer (F3) and the list start (F11). Otherwise exports will not match the screen.

## 6. Requirement coverage

| Requirement | Status | Notes / untested edges |
|---|---|---|
| CM-1 headings | Met | H3–H6 not in the tour (F15) |
| CM-3 hard break | Met | Soft breaks come from files only |
| CM-4, CM-5, GFM-3 inline formats | Met | Typing rules keep `$5`, `snake_case`, `2*3*4` literal (probed) |
| CM-6 code with language, highlighting | Met | |
| CM-7, CM-8 quotes, lists | Met | F11 display start |
| CM-9 rule | Met | |
| CM-10, GFM-4 links, autolinks | Met | |
| CM-11, IMG-1 images | Met | F12 |
| CM-12 escapes | Met by the core | Not in the tour |
| CM-14, MD-4 raw HTML, sanitized | **Partly** | F3: wrong allow-list. Security holds through CSP. |
| GFM-1, CMD-14 tables | **Partly** | F2: ArrowDown out of a table; F5 |
| GFM-2, CMD-22 task lists | Met | |
| GFM-5, CMD-18 footnotes | Met | |
| MD-1, CMD-19 math | Met | `trust: false` checked; GitHub's handling of `\,` unverified |
| MD-2, CMD-20 Mermaid | Met | F6 |
| MD-3, CMD-23 front matter | Met | |
| MD-7, CMD-21 alerts | Met | GitHub rendering not checked |
| CMD-2, CMD-3 underline, sub, sup | Met | |
| CMD-10 paste, copy | Met | F8 (Word images). The real clipboard is checked only with opt-in `MDEDIT_E2E_CLIPBOARD`. |
| CMD-16 code block with picker | Met | |
| §5.3 typing rules | Met | F5 |
| IMG-2, IMG-3 paste, drop | Met | F7 (untitled Link) |
| IMG-4, IMG-5 dialog, properties | Met | |
| IMG-6 remote block | Met | Probed: 0 requests |
| F-7, F-11 dirty flag, recovery, while a source editor is open | **Missed** | F1 |
| NF-1 cold start | Not met (as before) | Unchanged by this milestone (§2) |
| NF-2 size | Met | 17.8 MB |
| NF-3 security | Met | F3 and F6 are defence-in-depth gaps |

## 7. What I could not verify

- **GitHub's own rendering** of the alert, math (in particular `\,` inside `$$`), Mermaid and front matter. I had no GitHub access and made one generic web search, which was inconclusive.
- **Symbolic links and junctions** that point to network paths. Creating symbolic links needs privileges, and junctions cannot target UNC paths. By code reading, the protocol does not resolve links before the network check, so a planted local symbolic link to `\\host\share` would be opened.
- **Windows device names** (`COM1.png`, `CON.png`) as relative sources. By code reading, `metadata().is_file()` refuses them after `File::open`; I did not run it.
- **The other suites:** I did not rerun the full `run7.mjs`, `run6.mjs`, `run5.mjs` or `run.mjs`; I used the coordinator's results (94/95, 183/183, 217/217, all pass). I also did not rebuild the release exe.
- **Builder's core finding 1 at scale:** I did not reproduce it with a concrete document. P-16 stops at seed 1935 at 600 runs, so its counts beyond that are not printed.
