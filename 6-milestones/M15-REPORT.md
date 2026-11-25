# M15 report: a `<details>` section folds like GitHub's

Brief: `M15-BRIEF.md`, on top of `M13-BRIEF.md` §3, `M11-BRIEF.md` §3 and `BRIEF.md`. Requirements
v0.13 (MD-4), test contract v1.6 (unchanged). Dates are UTC.

Commits, in order:

| Commit | What |
|---|---|
| `d9c1080` | BUG-008: a `<details>` section folds in the formatted view, and is exported as one (MD-4 v0.13) |
| `dc7a22c` | Re-review of M14, L4, N4, N5, N6: a margin at the plain-text limits, the line where a change starts, one rule for the first line |
| `780d135` | Version 0.1.0-rc.9 |
| `8ee975d` | Review fixes (§9): S1, S2, M1, M2, L1, L2, L4, L5 and the nits |
| `ffdd148` | Re-review fixes (§10): H1, L-a, L-b and the nits |
| `f9ccdb5` | Third review (§11): the export's last `</details>` must close the open `<details>` |

This report is committed after them. It touches only `6-milestones/`, so the build of the version
commit keeps its clean ID. **The release build should be made from `f9ccdb5`** (§11; the version files are unchanged since `780d135`).

## 1. Done, per item

### BUG-008: `<details>` … `</details>` folds (MD-4 v0.13)

**How it is built.** Display only; the document keeps its blocks.
- The opening block, the Markdown blocks between and the closing block stay sibling blocks of the
  document, exactly as parsed. Nothing in the schema, the core, the driver or the contract changed.
- A new plugin of the window's formatted view, `ui/src/pm/details.ts`, pairs the blocks and keeps
  the fold state:
  - `detailsTags(src)` finds the `<details>` and `</details>` tags of one HTML block that the block
    itself does not match. It reads tags as CommonMark and the HTML parser do: quoted attribute
    values may hold `>`, comments and the content of `<textarea>`, `<script>`… are skipped, and a
    close tag may carry attributes. `<details-box>` is not `<details>`.
  - `findSections(doc)` pairs them within each container (the document, a quote, an alert, a list
    item, a footnote), inner pairs first, as HTML does.
  - The state is the list of sections and the sections the user opened or folded, by the position of
    their opening block. A new pair starts as its tag says: folded, or open with `<details open>`.
  - Folding is node decorations: the blocks between, and the closing block when nothing of it
    renders after its `</details>`, get `md-fold-hidden` (`display: none`). The opening block gets
    its state; the closing block gets `md-details-end`.
- **A fold is not an edit.** Opening or folding is a transaction without steps, marked
  `addToHistory: false`. So the bytes, the dirty flag, the undo history, save, the raw view and the
  round trip do not change, and Ctrl+Z never folds or opens.
- **Typing cost.** A transaction that touches no HTML block (all typing) does not pair again: the
  sections and their decorations are moved through the change. Only an edit that touches an HTML
  block, or a step that moves nothing (an attribute step), pairs again; a rebase after a save (only
  source ids change) does not.

**What it looks like** (`ui/src/pm/nodeviews/index.ts`, `formatted.css`):
- The opening block is rendered as before: its source through the sanitizer, alone. The `<details>`
  that its tag leaves open (found by its place among the block's `<details>` elements) gets the
  section's state as its `open` property. So the summary shows GitHub's marker, ▸ folded and ▾ open.
- The content follows at the spacing of other blocks. The editor's `pre-wrap` no longer shows the
  line breaks around the tags as empty lines inside a `<details>`.
- The closing block of a section renders to nothing, so instead of the chip it is a faint dashed
  line while the section is open (title: "End of the section above (</details>). Click to select
  it, click again to edit it."). Folded, it is hidden with the content. A truly empty HTML block that
  closes nothing keeps its chip.
- One block holding both tags (`<details><summary>…</summary>` text `</details>`) is a `<details>`
  inside the block. It was already one element; it now opens and closes by click and keyboard too,
  and its state is the node view's.

**Mouse and keyboard** (UI-4, NF-5):
- A click on a summary opens or folds the section. It neither selects the block nor opens its source
  editor; the browser's own toggle is prevented, the view sets the state.
- A click elsewhere on the opening or closing block selects it; a second click, a double click or
  F2 edits its source, as for any HTML block (MD-4).
- With the opening block selected (reached with the arrow keys), Enter and Space open and fold the
  section. Before, Enter on a selected block added a paragraph after it, which here would land
  inside the folded section.
- Screen readers: the summary is a real `<summary>` in a `<details>`, whose `open` follows the
  fold, so it is announced as expanded or collapsed. The summary is not a Tab stop inside the editor
  (`tabindex=-1`; Tab indents); the block is reached with the arrow keys.

**Editing at the edges:**
- The arrow keys go over a folded section: Down or Right from the opening block go to the block
  after the section; Up or Left from the block after it go to the opening block. The browser's own
  caret movement already skips blocks with `display: none`; the plugin handles the steps ProseMirror
  makes itself (from and to a selected block), which would land in hidden content.
- Backspace at the start of the block after a folded section selects the opening block, as it
  selects any block before it; nothing hidden is selected or deleted.
- When a selection is put inside a folded section by anything else (Find, Replace, undo, the raw
  view's caret on a switch of views), the section opens. Select all (Ctrl+A) and a selection over
  the whole section from outside leave it folded.
- Folding with the caret inside the content puts it on the opening block.
- Open, the content is ordinary formatted-view content: editable, selectable, spell-checked, with the
  selection layer of M13 and the find highlights. Enter at the end of its last paragraph adds a
  paragraph inside the section.
- Deleting the opening block (select, Delete) shows the content and the lone `</details>` as a chip
  again, as before M15; Ctrl+Z brings the section back, folded. Deleting the closing block does the
  same the other way round. Editing either tag as source: when the edit breaks the pair, the blocks
  are ordinary again; when it makes a pair, it folds. An opening block edited as source keeps its
  section's state.
- Ctrl+A, copy and cut over a folded section include its hidden content and both tags (the
  clipboard's Markdown is made from the document).

**Find** (CMD-9): Find Next, Find Previous and the wrap select a match in a folded section, which opens
it before the view scrolls to it. The count counts matches in folded sections. A single Replace in a
folded section opens it (a meta, `REVEAL_META`, from `cmd.findReplace`); Replace All does not open
anything.

**Export and print.** BUG-008 said "not yet checked". They were wrong: the export sanitized each HTML
block on its own, so the HTML file and the PDF/print had a `<details>` holding only its summary, with
the content always shown after it and the `</details>` dropped (`evidence/M15/bug008-export-rust-before.txt`,
and run15 `export` on rc.8). Fixed in `crates/mdedit-core/src/export/details.rs` and `html.rs`:
- The same pairing per container (a Rust port of `detailsTags`, tested on the same cases).
- For a pair, the opening block's sanitized HTML is written without the `</details>` the parser
  added at its end; the blocks between are written inside it; the closing block writes `</details>`
  where its tag is. What the closing block has before its tag, and after it, is sanitized each on its
  own. Nothing is joined from the source.
- A section opens only when the opening block's sanitized HTML ends with that `</details>`; otherwise
  the block is written as before.
- The HTML file now has one `<details>` holding the list and the paragraph; the PDF and the print show
  the summary only, as a browser prints a closed `<details>`. DOCX is unchanged (Word has no folding;
  the content shows).

**Security** (the user's main concern):
- Every HTML block is still rendered on its own through the sanitizer (DOMPurify in the view, ammonia
  in the export, same allow-list). No source string is joined or handed to `innerHTML` unsanitized.
- The view only sets the `open` property and `tabindex=-1` on the sanitized `<details>`/`<summary>`
  elements, and listens for clicks itself. No attribute of the file becomes live.
- The export's only addition is its own `</details>` after content it wrote itself, and it removes
  only the parser's `</details>` at the end of a sanitized string.
- A new vector in `sanitize-vectors.json` (shared by the view's and the export's tests):
  `<details open ontoggle=…><summary onclick=…>` loses both handlers and keeps `open`. run15
  `security` toggles such a section and checks that no handler ran and no `on*` attribute is in the
  view.

### Re-review of M14 (CR-009 follow-ups)

- **L4, a margin at the limits** (`cm/plain.ts`, `PLAIN_MARGIN` 0.95, `plainLimits`): a code file shown
  as plain text is coloured again only below 95 % of its language's size, and below 9,500 characters
  for its longest line. Between the two, the raw view keeps what it shows. `plainCodeFor`,
  `rawPlainFor` and `languageFor` take the current state, and `refreshLanguage` passes the same one
  to the status bar's rule and to the colours, so they cannot disagree. The rule on open and at a
  first switch into the raw view is unchanged (the limits themselves).
- **N4:** the long-line check looks at the line where a change starts as well as where it ends.
- **N6:** while plain, a change that takes a line from over the margin (9,500 characters) to under
  it, in a file under its size margin, asks again. So a file plain because of one long line is
  coloured again once that line is shortened key by key under 9,500 characters, not only after a
  large edit or a switch of views. The recheck runs once at the crossing, not per key.
- **N5, one rule for the first line:** a large edit in the raw view (an insert or removal over 1,000
  characters: a paste, Reload, recovery) chooses the language again from the name and the first line
  in every file, Markdown included. Typing never does. Before, only a file already coloured as code
  read its first line again. M14 decision 4 now reads: the language is chosen on open, on a switch
  into the raw view, when the path changes, on Reload and recovery, and after a large raw-view edit;
  not while typing.

### Version: `780d135`

`0.1.0-rc.9` in the same six places as `26b4e01`: `mdedit/Cargo.lock`, `src-tauri/Cargo.toml`,
`src-tauri/tauri.conf.json`, `ui/package.json`, `ui/package-lock.json` (two places) and
`mdedit/README.md`. I did not build the release exe; that is the coordinator's job.

## 2. "Ends with"

Both items are done, each with tests that failed on the rc.8 code first:
- BUG-008: `details.test.ts` did not load (the module did not exist;
  `evidence/M15/bug008-unit-before.txt`); the export test failed
  (`bug008-export-rust-before.txt`: a `<details>` holding only its summary); e2e run15 on the e2e
  build of `f94675d` failed 26 of its 66 checks (`bug008-run15-before.txt` and `.json`, and the
  screenshots `bug008-before-folded.png`, `bug008-before-nested.png`: the `</details>` chip, nothing
  folded). After: 66/66 (`bug008-run15-after.txt`, `bug008-run15-version-build.txt` and `.json`, and
  the screenshots `bug008-after-folded.png`, `bug008-after-open.png`, `bug008-after-nested.png`).
  - The 40 checks that passed before are the ones rc.8 already met because nothing folded: the
    content shows when opened, Find reaches a match, copy includes everything, the bytes stay.
- L4, N4, N6: the four new unit tests failed on rc.8's `plain.ts` (`review-l4-n4-n6-unit-before.txt`).
  L4, N4 and N5 in e2e: run14 `margins` failed 3 of 7 on rc.8 (`review-run14-margins-before.txt`):
  plain, coloured, plain at each crossing of the limit; the long line where the paste starts
  stayed coloured; a pasted `#!` line stayed Markdown. After: 7/7.

**What GitHub shows in the edge cases, and what MDEdit shows now:**

| Case | GitHub | MDEdit now |
|---|---|---|
| `<details>` … `</details>` around Markdown blocks | One section, folded; the summary to the right of the marker; `open` shows it expanded (GitHub Docs, "Organizing information with collapsed sections") | The same |
| Nested sections | The inner `</details>` closes the inner one first (HTML parser: an end tag pops up to the nearest open `details`) | The same |
| One block holding both tags | One `<details>` | The same; it now toggles by click and keyboard without opening the source editor |
| Two sections in a row, `</details>` and the next `<details>` in one block (no blank line) | Two sections | The same |
| A `</details>` that closes nothing (stray) | Nothing: the HTML parser ignores an end tag with no `details` element in scope (HTML Standard, tree construction, "in body") | The chip with its source, as before (decision 2) |
| A `<details>` never closed | It stays open on the parser's stack until its container ends (end of the document, or the end of the list item or quote), so everything after it in that container is folded into it | Not a section: the summary shows and the blocks after it show, as before (decision 1) |
| Tags in different containers (`<details>` before a list, `</details>` inside an item) | The end tag inside the list item still closes the outer `details` (the list item is no scope boundary) | Not paired (known gap) |

GitHub's side is from GitHub's documentation and the HTML Standard's parsing rules, not checked on
github.com itself: that would need posting the text there.

**Typing latency inside an open section** (F-10, run15 `typing`): a made-up document of 500,410 bytes
(`sectionsDoc` in `changes15.mjs`): 86 sections of 8 paragraphs each, every other one open, with 8
paragraphs between them. The caret is placed by a real click inside an open section at 5, 50 and 95 % of
the document, and 20 letters are typed at each spot. Values are the Event Timing p95 over 60 keys, in
ms, in 8 ms steps.

| Build | Runs (p95) | Max |
|---|---|---|
| rc.8 (`f94675d`, nothing folds) | 32, 32, 32, 40 | 48 to 72 |
| M15, first version (decorations made anew per key) | 48 | 64 |
| M15, final (decorations moved through typing) | 32, 32, 32, 40, 40 | 48 to 80 |

So typing in a section is as fast as before: every run under F-10's 50 ms, with the same 32/40 spread
on both builds. The first version made all section decorations anew at each key, and that showed;
the final one does that only when an HTML block or a fold changes
(`bug008-typing-*.json`). Values move by one 8 ms step between runs of the same build, as in M14,
and a single key now and then takes 64 to 80 ms on both builds.

## 3. Gates

| Gate | Result |
|---|---|
| Runner, suite + holdout + properties | **460 / 460 cases**, must failures **0/970**, should failures **0/184**; P-01 … P-14 and P-17 ok (64 runs each); P-15 and P-16 not implemented (as before) (`evidence/M15/runner.txt`) |
| `cargo test --workspace` | **238 passed, 0 failed**, 2 ignored (was 235: the export's `details` tests and the html test) |
| `npm test` (ui) | **23 files, 236 tests** pass (was 22 files, 205); `npm run check` 0 errors |
| Fuzz seeds 1–3 | **1 / 0 / 2** failures (488 saves each; 98.8 / 99.4 / 99.0 % at level 0), as in M14 |
| e2e run15 (new) | **66/66** on the e2e build of the final code; and **66/66** again on the e2e build of the version commit `780d135` (clean ID; `bug008-run15-version-build.txt`) |
| e2e run14 | **137/137** (130 as in M14, and the new `margins` 7/7); `margins` and `later` **17/17** again on the build of `780d135` |
| e2e run13 (find, selection, long line) | **47/47** |
| e2e run7 (editing features, HTML blocks) | **81/82**: the one failure is "GitHub's renderer is available (cmark-gfm)", not installed here, as in M14 |
| e2e run8 (export, print) | **99/99** |
| The app builds | `node e2e/build.mjs` (the same `ui/scripts/tauri.mjs` path as `npm run tauri:build`) for every build: path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header" |

Notes:
- **Which tree.** The runner, `cargo test` (again after the version commit), the fuzz and `npm test`
  ran on the final code. run14, run13 and run8 ran on an e2e build of the final code before two CSS
  lines of the section's spacing (white space and the summary's margin inside a `<details>`); run15
  and run7 ran again after them.
- **Not run by me:** `npm run tauri:build` (the release exe; the coordinator's job), run, run5, run6,
  run9, run10, run11, run12. The coordinator runs `all.mjs`, which now lists run15.
- No run was killed for low memory; about 1.8 GB was free, and I ran one heavy job at a time.
- The logs are in `evidence/M15/` (`run7-after.txt`, `run8-after.txt`, `run13-after.txt`,
  `run14-after.txt`, `run14-margins-later-version-build.txt`, `runner.txt`), with this computer's
  folders and clock times taken out.

## 4. Tests added

- **UI:** `ui/src/details.test.ts` (26): the tags of a block (open, close, close with attributes,
  `open` in its forms, comments, `<details-box>`, quoted `>`, raw text), the pairing (pairs, nested,
  unclosed, stray, one block, two in a row, `<div>`, `open`, per container), the fold state (default,
  `open`, no step and no undo entry, Ctrl+Z, folding with the caret inside, a selection put inside,
  Ctrl+A, a selection over the whole section, edits before and inside, deleting and re-adding the
  closing block, editing the opening block as source, a single Replace and Replace All, the folded
  ranges of nested sections). `ui/src/rawlanguage.test.ts`: 4 new (L4 twice, N4, N6).
- **Rust:** `export::details` (2: tags, pairing) and `export::html::details_sections_as_github`.
- **Sanitizer vector:** `<details open ontoggle>` with `<summary onclick>` (view and export).
- **e2e:** `e2e/changes15.mjs` and `e2e/run15.mjs`, sections `fold`, `edges`, `find`, `nested`,
  `security`, `export`, `typing`; `all.mjs` lists run15. run14 has a new section `margins`
  (in `changes14.mjs`).

## 5. Deviations from the architecture

None in structure. Not yet in `ARCHITECTURE.md` (left to the coordinator):
- §6.4 (formatted view): the `<details>` section plugin (`pm/details.ts`), its decorations, and the
  HTML block node view's fold state and end line.
- §10.1 (export): `<details>` sections across blocks (`export/details.rs`).
- §6.9 (raw view): the 95 % margin of the plain-text limits; the first line read again after a large
  edit in every file.

## 6. Decisions made (for the user to confirm)

1. **A `<details>` that is never closed is not a section.** It shows as before: its summary, and the
   blocks after it unfolded. GitHub folds everything after it in its container. Following GitHub
   here would hide the rest of a document as soon as a closing tag is deleted or not yet typed; the
   brief also asks that the other tag "shows again as today".
2. **A stray `</details>` keeps its chip**, as the brief asks, so it can be seen and deleted. GitHub
   shows nothing for it.
3. **The closing block of an open section is a faint dashed line** (title "End of the section above
   (</details>)…"), so the section's end is visible and its source can be edited (click, click again,
   or F2). Folded, it is hidden with the content. GitHub shows nothing there.
4. **Keyboard:** with a section's opening block selected, Enter and Space open and fold it; F2 or a
   double click edits its source. Before, Enter on a selected block added a paragraph after it; for
   blocks that show a `<details>` (also a one-block pair or an unclosed one) Enter now toggles it
   instead. The summary is not a Tab stop (Tab indents in the editor); the arrow keys reach the block.
5. **The fold state belongs to the window**, not to the file: it is not saved. Switching views, saving
   and edits elsewhere keep it. A new pair (also after Ctrl+Z brings back a deleted tag) starts as
   its tag says.
6. **What opens a folded section by itself:** a selection put inside it (Find, Find Previous, the
   wrap, undo, the raw view's caret on a switch) and a single Replace. Ctrl+A, a selection over the
   whole section and Replace All do not.
7. **Backspace after a folded section selects its opening block, and Delete then removes only that
   tag** (the content shows, the `</details>` becomes a chip). It does not delete the hidden content.
   To delete a whole section, select from before it to after it.
8. **Export, PDF and print now show the section folded**, as a browser shows GitHub's HTML; DOCX shows
   the summary and the content (Word has no folding).
9. **Pairing is within one container** (the document, a quote, a list item…). A block that leaves more
   than one `<details>` open is not paired. A close tag with attributes counts, as in HTML.
10. **L4's margin is 95 %**, for the size and for the line limit (9,500 characters).
11. **N5:** a large raw-view edit (over 1,000 characters) chooses the language again in every file,
    from the name and the first line; typing never does.

## 7. Known gaps

- **Unclosed `<details>` and tags across containers differ from GitHub** (decisions 1, 9).
- **A one-block `<details>` keeps its open state in its node view only.** When the view draws its
  blocks anew (remote images allowed, the document moved to another folder by Save As), it is folded
  again. Its text is HTML source, which Find does not search (as before).
- **A block put into a folded section without the selection there** would show until the next fold
  change. No command in the UI does that (the hidden content cannot be clicked or pasted into); I
  found none, so I did not add a full pairing per keystroke for it.
- **Screen readers:** checked through the DOM (a real `<summary>` in a `<details>` whose `open`
  follows the fold), not with Narrator. A check by hand is worth doing.
- **Spell check inside an open section** is that of ordinary blocks (they are ordinary blocks); not
  checked separately by hand.
- **GitHub's rendering of the edge cases** is from its documentation and the HTML Standard, not
  checked on github.com.
- **The architecture text** (§5).

## 8. Blocking issues

None. Neither item needed a change of the requirements, the test contract, the runner or the driver.

## 9. Review fixes

The review of `f94675d..780d135` found no injection or sanitizer bypass. It found the items below.
The fixes are in one commit, `8ee975d`. None of the six version files changed, so `780d135` stays
the version commit and the version stays 0.1.0-rc.9. **The release build should be made from
`8ee975d`.** Each item has a test that failed on the code of `780d135` first.

| # | Finding | Fix |
|---|---|---|
| S1 (medium) | The tag scanners were quadratic on crafted input. An attribute name could hold `<`, so each failed tag ran on to the block's end, and the next `<` did it again. | Both scanners (`pm/details.ts`, `export/details.rs`) are now hand-written alike: attribute names are CommonMark's `[A-Za-z_:][A-Za-z0-9_.:-]*`; a quoted value jumps to its closing quote, and a quote with none after it ends the attempt at once; a block without `<details` or `</details>` is not scanned; the source is lower-cased once (ASCII only, so positions stay); what follows a close tag (`rest`) is one backward pass. |
| S2 (medium) | The view paired on the source, but the summary came from DOMPurify's output. An opening block whose `<details>` the sanitizer drops (inside `<svg>`, `<math>`, `<template>`, `<select>`, an attribute, a bogus comment, CDATA) hid the content with nothing to open it. The export's check sanitized the block out of context. | A block opens a section only when its sanitized HTML has exactly the `<details>` elements the source has, and the one it leaves open starts with a `<summary>`. The view checks this with the window's sanitizer on an inert template (`detailsCheckFor`). The export checks it with ammonia on the whole block, or on its rest after the closes it matched (`opens_in_sanitized`), and then writes that rest as one piece. `<!…>`, `<?…>` and `</` without a name are bogus comments up to `>`, so a `</details>` in CDATA does not count. The rule: a section that cannot be opened is never hidden. |
| M1 (medium) | The cost per key grew with the number of sections: two `nodeAt` per section, and a scan of all sections for the selection. A fold rebuilt every decoration. | Sections store their opening block's end and are mapped, not looked up. The selection is checked against the hidden blocks' decorations, a lookup. A fold or a Find redraws only the outermost section around it. The opening, closing and hidden source blocks (HTML, formulas…) take their part from the plugin's state in their node views (`detailsRole`), so only hidden text blocks are drawn as decorations. ProseMirror compares every top-level decoration with every top-level block at each key; that comparison was most of the cost. |
| M2 (medium/low) | Blocks moved by a wrap or a lift (a `ReplaceAroundStep`) were never paired again. | Such a step counts as touching the pairing, so the sections are found again. |
| L1 | Ctrl+Z after deleting an open section's opening block brought the section back folded. | A section that goes is remembered by where its opening block was, for up to 64 such sections. A pair that comes back there takes the state it had. A pair that an undo or redo makes without such a memory is shown open. |
| L2 | Enter on any HTML block with a `<details>` toggled it. | Enter and Space toggle only a section's opening block, or a block holding a whole `<details>` with content besides its summary. Elsewhere (an unclosed `<details>`, an empty one) Enter adds a paragraph after the block, as before M15. |
| L4 | Screen readers got no announcement. | Each summary has `aria-expanded`. Enter or Space on a selected block says "Section opened: …" or "Section folded: …" in the status bar's notice (`role="status"`, polite). |
| L5 | A `<details>` without a summary opened on a click but could not be closed, and a fallback gave the fold to the wrong element. | A click on its first line (the browser's "Details") opens and closes it. The fallback is gone: with S2 the element is the one the source names. |
| Nits | Stray blank lines; the "script" vector lost a space; a pair inside a table cell. | Removed; restored; checked: the export keeps it in the cell (Rust test). |
| L3 | PDF and print leave out folded content. | Left as it is, as asked: a decision for the user. |

**Tests (failing first on `780d135`):**
- **Unit, `ui/src/details-review.test.ts` (34 tests):**
  - S1: six crafted blocks, each at 100 KB and 500 KB, each scanned well under 100 ms. On `780d135`, unended attributes took 24 s at 100 KB and 609 s at 500 KB, and bogus comments 13 s at 100 KB. `rest` took 1.3 s at 100 KB and 32 s at 500 KB in the first run, whose log a later run overwrote (`review-unit-before.txt`).
  - S2: nine blocks that open nothing, checked with the window's sanitizer on a test DOM; a real opening block still opens a section; CDATA and bogus comments.
  - M1: 2,000 sections; the median key and a fold each under 50 ms. On `780d135` this test took 7.8 s.
  - M2: a closing block wrapped in a quote; the whole section wrapped.
  - L1: an open section's opening block deleted and undone; a folded section's closing block deleted and undone.
  - L2: a section, one block with both tags, an unclosed tag, a stray tag, other HTML.
  - The node views' parts: the opening, closing and hidden blocks, and what is drawn.
  - 15 of the 22 tests other than S1 failed on `780d135` (`review-unit-before-2.txt`; the new functions were stubbed with `780d135`'s behaviour).
- **Rust**, all three failed on `780d135` (`review-rust-before.txt`):
  - `export::details::linear_on_crafted_input` took 143 s at 100 KB in a debug build;
  - `bogus_comments_hide_tags`;
  - `export::html::details_only_when_the_sanitized_block_has_it` (S2 and the table).
- **e2e run15, two new sections:**
  - `review`: S2, L1, L2, L4 (with Chromium's accessibility tree and the status bar's notice) and L5;
  - `many`: M1.
  - On `780d135`, 8 of their 15 checks failed (`review-run15-before.txt`). After: 15/15.

**M1 in numbers.** Run15 `many` uses a document of 2,000 sections, one paragraph each, every other one
open. 20 keys are typed at three places inside open sections. The baseline is the same document
with `<div>` in place of `<details>`. Event Timing p95 (p50), in ms:

| Build | Typing | A fold, from mousedown to the next frame |
|---|---|---|
| `780d135` | 472 (368) | 819 |
| `8ee975d`, two runs | 112 (88); 120 (80) | 246; 214 |
| The same blocks without any section | 104 (72); 80 (48) | a click that selects a block: 278; 211 |

- **F-10's 50 ms per key cannot be reached for this document.** Its 8,000 blocks alone take 80 to
  104 ms p95 per key without any section, in ProseMirror and WebView2. So the e2e checks are
  relative to that baseline:
  - with 2,000 sections, a key costs at most 48 ms more than without them;
  - a fold costs at most 100 ms more than any other click there.
- **What the sections still cost:** ProseMirror compares its top-level decorations (the hidden
  paragraphs of 1,000 folded sections) with each top-level block. That adds 8 to 40 ms here, and a
  few ms with hundreds of sections.
- **Pairing anew is still about 0.3 s with 2,000 sections.** This happens when the file opens and
  after an edit of an HTML block. ProseMirror's `DecorationSet.create` is quadratic in a long, flat
  document. Typing and folding do not pair anew.
- The 500 KB document of §2 types as before: p95 40 ms.

**Gates after the fixes.** The e2e runs used a build of `8ee975d`'s code.

| Gate | Result |
|---|---|
| `npm test` | 24 files, 270 tests; `npm run check` 0 errors |
| `cargo test --workspace` | 241 passed, 0 failed, 2 ignored |
| Runner | 460/460 cases, must 0/970, should 0/184; P-01 … P-14 and P-17 ok |
| e2e run15 | 81/81 (`review-run15-after.txt`) |
| e2e run14 | 137/137 |
| e2e run13 | 47/47 |
| e2e run7 | 81/82: cmark-gfm is not installed here, as before |
| e2e run8 | 99/99 |
| Build | Path check "nothing of this computer found", and "no build time in the PE header" |

No run was killed for low memory. The fuzz was not run again; the core's parser and emitter did not
change.

**Decisions to confirm** (in addition to §6):
1. **A section's opening block needs a `<summary>` first.** GitHub shows "Details" for a `<details>`
   without one; MDEdit shows such a block as before, unfolded.
2. **Close tags are not checked against the sanitized HTML.** A `</details>` whose place the sanitizer
   reads differently (in an attribute value with no space before it, for example) still closes a
   section. That can only show content, never hide it.
3. **M1's e2e checks are relative** to the same document without sections, not to F-10's 50 ms (see
   above).

## 10. Re-review fixes

The re-review of `780d135..8ee975d` found no security issue and confirmed S1 to L5 fixed. It found
the items below. The fixes are in one commit, `ffdd148`. The version files are unchanged since
`780d135`. **The release build should be made from `ffdd148`.**

| # | Finding | Fix |
|---|---|---|
| H1 (high) | Each hidden block's decoration kept `{opener, from, to}` as plain numbers in its spec. Mapping the decorations moved their own ends but not these numbers. After typing or deleting above a folded section: Find selected a match in the still-hidden body, Down could drop the caret into hidden text, and Up and Backspace selected a wrong block or threw. | The spec now names the folded sections by their index in `sections`. Typing maps `sections` in place and keeps their order, so the index stays valid. The lookup, the Find check, the arrow keys and Backspace read the positions from the current `sections`. The key logic is now a pure `keyTarget`, so it is tested without a view. |
| L-a | The undo memory (`gone`) was not mapped while typing. | It is mapped as `toggled` is. It also keeps the opening block's source, so only the same block coming back takes the old state. |
| L-b | A section's `<summary>` could sit inside another, folded `<details>`. | A section's `<details>` must be at the top of the sanitized block, last there, with its summary first, so it is inside no other element. The export requires every earlier `<details>` to be closed before it. |
| Nit | `<table><details><summary>F</summary>` was a section in the view but not in the export. The parser moves that `<details>` out of the table, so it is not last in the block. | The same rule (last at the top) now applies in both, so neither pairs it. |
| Nit | `aria-expanded` went stale while a block's source editor was open. | The preview follows the fold during editing too. |
| — | The Rust S1 timing test failed in a debug build on a busy PC (500 KB took 137 ms). | It now checks that the scan is linear: 500 KB takes less than ten times as long as 100 KB (quadratic would be 25 times). The absolute bound of 100 ms applies to release builds, where it passes. |

**Tests (failing first on `8ee975d`):**
- **Unit, `ui/src/details-rereview.test.ts` (9 tests).** All eight behaviour tests failed (`rereview-unit-before.txt`). They cover:
  - typing, and deleting, above a folded section, then a selection near the end of its body (the selection Find makes);
  - Down, Up and Backspace around the section;
  - a folded section deleted and brought back by undo after typing;
  - a different opening block put where a section was;
  - L-b, and the table case.
- **Rust.** The html test now includes the L-b block and the table case. It failed on `8ee975d` (`rereview-rust-before.txt`).
- **e2e, run15 section `shifted`.** It types above a folded section, then checks that Find Next opens it, that Down goes over it, and that Up and Backspace select its summary block.
  - It was not run on `8ee975d`: that build was overwritten. The unit tests above show the failure.
  - After: 6/6.

**Gates.** The e2e runs used a build of `ffdd148`.

| Gate | Result |
|---|---|
| `npm test` | 25 files, 279 tests; `npm run check` 0 errors |
| `cargo test --workspace` | 241 passed, 0 failed, 2 ignored |
| e2e run15 | 87/87 (`rereview-run15-after.txt`) |
| e2e run13 | 47/47 |
| e2e run14 | 137/137 |
| e2e run8 | 99/99 |
| e2e run9 | 52/52. Run alone after the stopped full run; its cleanup at the end clears the e2e exe's Windows cache values. |
| Build | Path check clean; no build time in the PE header |

The runner was not run again: neither the core nor the commands the driver uses changed since §9.

**M1 in this run, with 2,000 sections** (Event Timing):
- Typing: p95 120 ms, p50 80 ms. The same blocks without sections: p95 72 ms, p50 48 ms. The difference is 48 ms, exactly the check's bound, so that check can flap. In §9's two runs the difference was 8 and 40 ms.
- A fold, from mousedown to the next frame: 219 ms. A click that selects a block in the same blocks without sections: 183 ms.
- The 500 KB document of §2 types at p95 32 ms.

## 11. Third review, and the failures of the full run

**The finding (low, export only).** `opens_in_sanitized` did not check that a block's last
`</details>` closes the `<details>` the block leaves open.
- A close tag that the scanner refuses but the HTML parser reads made the export leave off the wrong
  close. Example: `<details><summary>S</summary>x</details a"b><details>y</details>`.
- The export then filed the hidden body under the later `<details>`, which may have no summary.
- The view made no section, so the two disagreed.

**The fix**, in commit `f9ccdb5`:
- The `<details>` starts and `</details>` tags of the sanitized block are walked by depth.
- The `<details>` the block leaves open must be at depth 0, and closed by the block's last `</details>`.
- This is the export's version of the view's `lastAtTop`; the depth-0 check replaces the earlier count.

**The test**, `export::html::details_only_when_its_own_close_is_last`:
- It covers the repro, and a variant with `<summary>T</summary>` in the second `<details>`.
- It failed before the fix (`third-rust-before.txt`) and passes after.

The version files are unchanged since `780d135`. **The release build should be made from `f9ccdb5`.**

**Gates on `f9ccdb5`** (an e2e build of it):

| Gate | Result |
|---|---|
| `cargo test --workspace` | 242 passed, 0 failed, 2 ignored |
| `npm test` | 25 files, 279 tests (no UI change) |
| e2e run8 | 99/99 |
| e2e run15 | 87/87 |

**The four failures of the full run of `ffdd148`, each run again alone:**

| Suite | In the full run | Alone, on `f9ccdb5` |
|---|---|---|
| run5 | `flow1` threw: WebDriver refused the connection on its port | 218/218 |
| run12 | `handover` threw: "Chrome instance exited" | 32/32 |
| run7 | cmark-gfm is not installed (expected) | not run again |
| run14 | `paste-200.json`: typing in the pasted line measured p95 64 ms against 50 | still fails, see below |

So the run5 and run12 failures did not come back when each suite ran alone. They look like failures
to start the browser, not like faults in MDEdit.

**`paste-200.json` (run14 `later`) is not caused by M15.** The check pastes one 200 KB line into a
small `.json` file, which then shows as plain text, and types in that line. Typing p95 / p50 in ms:

| Build | Run 1 | Run 2 |
|---|---|---|
| rc.8 code (e2e build of `f94675d`, the app code of `9228422`) | 64 / 48 | 64 / 40 |
| `f9ccdb5` | 64 / 48 | 64 / 32 |

- The rc.8 code fails the same way today. So the cause is the 200 KB plain-text line itself on this PC
  now, not anything M15 added.
- In the M14 review the same check measured 48 ms. §9 of the M14 report already called it marginal:
  plain text with a 200 to 500 KB line measured 48 to 64 ms there.
- M15's only change on this path is the L4/N4/N6 recheck after each raw-view edit. It reads two or
  three line lengths per key and does not run the plain-text rule again here.
- I did not change the bound: that needs your approval. Logs: `third-run14-later*-rc8.txt` and
  `third-run14-later*-f9ccdb5.txt`.

**run10 `perf` alone, two runs per build** (typing p95 in ms; formatted / raw):

| Document | rc.8 code, run 1 | rc.8 code, run 2 | `f9ccdb5`, run 1 | `f9ccdb5`, run 2 |
|---|---|---|---|---|
| prose 500 KB | 48 / 48 | 32 / 48 | 48 / 48 | 48 / 40 |
| tables and lists 500 KB | 48 / 48 | 48 / 48 | 48 / 48 | 48 / 48 |
| one paragraph 500 KB | 176 / 64 | 144 / 48 | 152 / 48 | 144 / 40 |
| prose 2 MB | 112 / 48 | 104 / 48 | 96 / 48 | 96 / 48 |

- All four runs passed run10's own checks (9/9).
- The formatted view of documents without any `<details>` is not slower than on the rc.8 code. Both
  builds measure 48 ms on the 500 KB documents today, against 32 ms in M14's evidence, and the raw
  view rose by the same step.
- So the rise is this PC today, not M15. Logs: `third-run10-perf*-rc8.txt` and
  `third-run10-perf*-f9ccdb5.txt`.

## 12. Release build (coordinator)

Three review rounds; the last found no security issue. Full e2e of `ffdd148`: run15 87/87; run5 `flow1` and run12 `handover` threw when the browser did not start and passed alone (218/218, 32/32, on `f9ccdb5`); run14 `paste-200` measured p95 64 ms against 50, the same on the rc.8 code (§11), left failing pending the user's decision; run7's cmark-gfm check as always. Release build 0.1.0-rc.9 from `ae889e8` (app code identical to `f9ccdb5`): 21,298,688 bytes, SHA-256 `FA528C5A02BDFA6F314EFE0F8B4441A2D3F8640F3ABC579CBFDB1ED48C9D2AF5`, path check clean, reproducible PE header.
