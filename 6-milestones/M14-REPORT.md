# M14 report: syntax colours by file type, and Find Previous

Brief: `M14-BRIEF.md`, on top of `M13-BRIEF.md` §3, `M11-BRIEF.md` §3 and `BRIEF.md`. Requirements
v0.12 (V-2, V-10), test contract v1.6 (unchanged). A second item, BUG-007, was added by the coordinator
during the batch. Dates are UTC.

Commits, in order:

| Commit | What |
|---|---|
| `a43775f` | CR-009: the raw view colours a file by its language (V-2, V-10 v0.12) |
| `8b15b30` | BUG-007: Find Previous goes to the match before the caret, not the one that holds it (CMD-9 v0.10) |
| `26b4e01` | Version 0.1.0-rc.8 |

This report is committed after them. It touches only `6-milestones/`, so the build of the version
commit keeps its clean ID.

## 1. Done, per item

### CR-009: the raw view colours a file by its language (V-2, V-10 v0.12)

**How the UI learns the file name.** The session hands the page `info.file` (`path`, `name`) before
the editor exists (`App.svelte`). After that, `FileOps.setFile` receives the new `FileMeta` after a
save (Save As included), a reload, and a rename followed from outside. The window title is set by Rust
and is not read. So:
- `AppEditor.create` takes the file's path. The raw view's first state is built inside the
  `DocController` constructor, so the language must be known before it.
- `FileOps.setFile` calls the new `AppEditor.fileNamed(path)`. When the path changed, the language is
  chosen again and the raw view's `language` compartment is reconfigured.
- An untitled document has no path and is Markdown (V-10).
- `DocController`, `createRawState` and the driver are unchanged.

**The language** (`ui/src/cm/filelang.ts`, new, no CodeMirror in it):
- The extension list of V-10, case-insensitive. The extension is taken from the last part of the path
  only, after its last dot; a folder named `x.py` does not count.
- No extension, or another one: the first line only, at most 256 characters
  (`FIRST_LINE_LIMIT`), after a byte order mark.
  - A `#!` line whose program is `python`, `python3`, `python3.12`… or `node`/`nodejs`. The program is
    the base name of the first word, or for `env` the first word after its options (`-S`) and
    variable settings. `.exe` is dropped (`#!C:\Python312\python.exe`).
  - An `<?xml` declaration: `<?xml` followed by white space, `?>` or the line's end (so not
    `<?xml-stylesheet`, and not `<?XML`).
- Anything else is Markdown. The content selects one name from the fixed list; nothing is fetched,
  evaluated or built as HTML from it.
- When it is chosen: when the document opens, on each switch into the raw view (the first line is then
  read from the raw text), and when the file's path changes (Save As to another name, a followed
  rename). A save or reload under the same name does not choose it again, and neither does typing
  (decision 4). The CR-009 commit message says "after Save As, a reload or a followed rename"; a
  reload counts only when the path changed. I left the message as it is.

**The parser** is the code blocks' own: `render/highlight.ts` (`languageFor`, `loadLanguage`) with the
info-string names `json`, `yaml`, `sql`, `javascript`, `xml`, `python`, `rust`. So a code file and a
code block of that language use the same Lezer parser from `@codemirror/language-data`, loaded lazily
and once.
- A document that opens in the raw view waits for its parser before the view is made (one chunk,
  milliseconds), so it never shows uncoloured first.
- If the parser is not loaded yet (a Save As to `.py` in the formatted view, then Ctrl+/), the view
  is plain text until it loads, then it is reconfigured.
- Only the `Language` is used, not the packages' extra support (autocomplete, XML's auto-closing of
  tags), so typing is unchanged.

**Colours** (`ui/src/cm/view.ts`, `ui/src/app/window.css`):
- The Markdown file's style (`style`) is unchanged: same rules, same object.
- A code file gets `codeStyle`: the same rules plus two that code has and Markdown does not:
  - property names (`t.propertyName`: JSON and YAML keys, JS and Python attributes, Rust fields) in
    the new variable `--cm-property`;
  - macro names (Rust `println!`) in `--cm-entity`.
- It is one style, so the most specific rule wins. For example, an XML attribute name keeps the tag
  colour and does not take the property colour.
- A code file also gets CodeMirror's `classHighlighter`. Every token then carries a `tok-*` class
  (`tok-keyword`, `tok-string`, …). These classes have no CSS of their own; the tests use them to
  find the tokens.
- Forced colours: no rule of its own. Windows' system text colour applies to every token, as for the
  Markdown source (measured below).

The colours, with their contrast against the raw view's background. Measured in run14 `languages`
(`evidence/M14/cr009-colours.json`):

| Tokens | Variable | Light (on #ffffff) | Ratio | Dark (on #0d1117) | Ratio |
|---|---|---|---|---|---|
| keywords (`def`, `SELECT`, `const`, `fn`) | `--cm-keyword` | #cf222e | 5.36 | #ff7b72 | 7.51 |
| strings, XML attribute values | `--cm-string` | #0a3069 | 12.81 | #a5d6ff | 12.31 |
| numbers, `true`/`false` | `--cm-number` | #0550ae | 7.59 | #79c0ff | 9.73 |
| property names (new) | `--cm-property` | #0550ae | 7.59 | #79c0ff | 9.73 |
| comments, the XML declaration | `--cm-comment`, `--cm-syntax` | #6e7781 | 4.55 | #8b949e | 6.15 |
| definitions, classes, types, macros | `--cm-entity` | #8250df | 5.05 | #d2a8ff | 9.72 |
| XML tags, attribute names, `<` `>` | `--cm-tag` | #116329 | 7.39 | #7ee787 | 12.32 |
| everything else | `--cm-fg` | #1f2328 | 15.8 | #f0f6fc | 17.39 |
| any token, forced colours (emulated, dark palette) | system | CanvasText #ffffff on Canvas #000000 | 21 | | |

- Every colour but `--cm-property` existed before M14, from M10, and those keep their values.
  `--cm-property` takes GitHub's constant colour, the one the formatted view's code blocks already
  use for property names (`pl-c1`).
- The lowest ratio is the comment colour in the light theme, 4.55, the same as before.

**Status bar and screen readers** (UI-3, NF-5):
- A new item `.status .language` shows the language's name ("Python", "JSON", …), between the line
  endings and the view mode.
  - Its title is "Language of the raw view's colours, from the file name or its first line".
  - It is shown in the raw view only (decision 3).
  - The text is in `en.json` (`language.*`, `status.language.title`), as TC-7 requires.
- The raw editor's accessible name follows the language: "Python source" (`view.rawLabelCode`)
  instead of "Markdown source". A screen reader announces it when the editor takes the focus.
- `.mode` is unchanged, "Raw" or "Raw (plain text)", so the suites that read it keep working.

**Spell check in a code file.** The editor itself has `spellcheck="false"`. A view plugin marks the
comments and strings of the visible part (`t.comment`, `t.string` and their sub-tags, such as
docstrings and XML attribute values) with `spellcheck="true"`. This is the same shape as the
Markdown `spellcheckScope`, the other way round. A code file shown as plain text has no syntax tree,
so spell check is off in all of it (decision 5).

**Large files: the fallback to plain text** (`ui/src/cm/plain.ts`):
- **One very long line.** A code file with a line longer than 10,000 characters (`PLAIN_CODE_LINE`)
  is plain text, whatever its language.
- **Size.** A code file over its language's size is plain text (`PLAIN_CODE_SIZE`):
  - JSON: 1 MiB;
  - SQL, JavaScript, XML, Python, Rust: 512 KiB;
  - YAML: 256 KiB.
- How it shows:
  - the status bar says "Raw (plain text)" and still names the language;
  - the editor's label still names the language;
  - spell check is off.
- It is checked at the same times as Markdown's long-paragraph rule: when the view is made and on each
  switch into the raw view. It is also checked when the language changes.
- Markdown's own rule (a paragraph over 10 KB) applies to Markdown only. It no longer makes a
  multi-line code file plain.
- The bar "This document has a very long paragraph…", shown when you switch to the formatted view,
  still follows the paragraph rule, because the formatted view still renders the file as Markdown.

#### Typing latency per language and size

How it was measured:
- **Tool:** run14 `codeperf` (opt-in), with run10's method. The window is in front, the caret is
  placed by a real click at 5 %, 50 % and 95 % of the text (by characters, so a one-line file is
  measured inside its line), and 20 letters are typed at each spot.
- **Values:** the Event Timing p95 over 60 keys, in ms, in steps of 8 ms. 50 ms is F-10's limit. 40 to
  48 is "marginal" in run10's terms.
- **Files:** made-up and generated (`codeOf()` in `e2e/changes14.mjs`): 500 KB, 1 MB and 2 MB
  (2,000,0xx bytes, under 2 MiB), in many short lines.
  - One-line JSON and minified JavaScript of 500 KB and 2 MB.
  - The one-line files also as `.txt`. These are Markdown in plain text, a baseline for plain text
    itself.
- **Builds:**
  - *Before*: `f4f4045`, the rc.7 code. These files were coloured as Markdown, and most were plain
    text because they have no blank line (one paragraph over 10 KB).
  - *Coloured, no limit*: this change without `PLAIN_CODE_SIZE`; one to three runs each.
  - *After*: the committed change.

| File | Before (as Markdown) | Coloured, no limit (runs) | After |
|---|---|---|---|
| json 500 KB | 32 (plain) | 32 / 32 | 32 |
| json 1 MB | | 32 / 40 | 40 |
| json 2 MB | 32 (plain) | 48 / 56 | 32 (plain) |
| yaml 250 KB | | 32 / 40 | 40 |
| yaml 500 KB | 32 (plain) | 48 / 56 / 48 | 32 (plain) |
| yaml 1 MB | | 56 | 32 (plain) |
| yaml 2 MB | 32 (plain) | 48 / 56 | 24 (plain) |
| sql 500 KB | 32 (plain) | 32 / 32 | 40 |
| sql 1 MB | | 32 / 56 | 32 (plain) |
| sql 2 MB | 32 (plain) | 56 / 56 | 32 (plain) |
| javascript 500 KB | 32 (Markdown colours) | 32 / 48 | 48 |
| javascript 1 MB | | 48 | 32 (plain) |
| javascript 2 MB | 48 (Markdown colours) | 48 / 48 | 32 (plain) |
| xml 500 KB | 32 (plain) | 32 / 32 | 32 |
| xml 1 MB | | 48 | 32 (plain) |
| xml 2 MB | 32 (plain) | 48 / 56 | 32 (plain) |
| python 500 KB | 32 (Markdown colours) | 32 / 40 | 40 |
| python 1 MB | | 48 | 32 (plain) |
| python 2 MB | 48 (Markdown colours) | 56 / 56 | 32 (plain) |
| rust 500 KB | 32 (Markdown colours) | 48 / 32 / 48 | 48 |
| rust 1 MB | | 56 | 32 (plain) |
| rust 2 MB | 48 (Markdown colours) | 48 / 64 | 32 (plain) |
| JSON, one line, 500 KB | 56 (plain) | **968** (max 4,048) | 48 (plain) |
| JSON, one line, 2 MB | 48 (plain) | **1,056 / 968** | 48 (plain) |
| JavaScript, minified, 500 KB | 48 (plain) | **2,784** (max 4,112) | 56 (plain) |
| JavaScript, minified, 2 MB | 48 (plain) | **120 / 112** | 56 (plain) |
| the one-line files as `.txt` (plain-text baseline) | 40 to 48 | | 48 to 64 |

How to read the table:
- **Empty cells:** the 1 MB and 250 KB sizes were added after the first runs, to place the limits.
  The "after" values of the coloured 500 KB rows come from the same code as the "no limit" column,
  measured once more.
- **The limits.** No coloured size under its language's limit was measured at 56 ms or more in any
  run. 48 ms does occur under the limits (JavaScript and Rust at 500 KB), under F-10's 50 ms.
  - JSON kept 32 to 40 ms at 1 MB, so its limit is 1 MiB.
  - SQL gave 32 and 56 ms at 1 MB, so its limit is 512 KiB.
  - JavaScript, XML and Python measured 48 ms at 1 MB in one run each, and Rust 56 ms. So 512 KiB is
    a cautious choice for the first three, not a measured miss.
  - YAML is the slowest parser (48 to 56 ms at 500 KB), so its limit is 256 KiB.
  - The comment in `plain.ts` says "each below the size where it was measured at 48 ms or more",
    which is not exact for JavaScript and Rust at 500 KB. It should read as this paragraph; I leave
    the wording to the review round, so as not to make another code commit after the version.
- **Long lines are the real risk.** Coloured, a one-line file took up to 4 s per key. As plain text it
  is back to the plain-text baseline.
- **Plain text itself is marginal on one-line files** (48 to 64 ms; the `.txt` rows), before and after
  M14. That is CodeMirror drawing one huge line, not colours (§7).
- **Noise:** values move by one or two 8 ms steps between runs of the same build (for example
  rust 500 KB: 48, 32, 48). With the limits, every coloured case was measured at 48 ms or less.
- Evidence: `evidence/M14/cr009-codeperf-*.txt` and `.json` (before, nofallback, nofallback-r2,
  nofallback-1m, after, after-sql).

**What did not change:**
- **The formatted view.** Ctrl+/ still renders a code file as Markdown (contract B19). run14 checks
  each language.
- **The starting view** (CR-004): run12 `view`, 24/24.
- **Saving:** the bytes on disk. run14 compares the files after Save As to `.py` and back to `.md`
  with the original.
- **Encoding rules and exports:** not touched; they do not read the raw view's extensions.
- **The Markdown file's colours:** the computed colour, weight, style, size and spell check of every
  text piece of a made-up `.md` (headings, emphasis, inline code, link, HTML block, `js`, `json` and
  `python` code blocks, quote) are identical before and after, in light and dark
  (`cr009-markdown-snapshot-before.json` and `-after.json`, byte-identical). A `.md` file gets no
  `tok-*` class.
- **A new untitled document saved as `.py` from the formatted view**, then Ctrl+/: Python colours,
  the status bar and the label say Python (a one-off probe on the build of `26b4e01`, not kept as a
  test; `saveas` covers Save As from the raw view).
- **Find and the M13 selection layer.** run14 `overlay`, in a Python file:
  - Ctrl+A paints the selection layer below the coloured text, and every token keeps its colour.
  - Find marks matches inside a definition and a string, and Enter selects one.

**Tests** (failing first):
- **Unit, `ui/src/filelang.test.ts`** (14 tests): every V-10 extension in lower, upper and mixed case;
  the extension of the last path part only; other extensions and none; `.txt`; untitled; `#!` lines
  naming python and node (env, `-S`, variable settings, a Windows path, `\r`); `#!` lines naming
  something else (sh, bash, ruby, perl, `pythonista`, `nodemon`, `python` in a folder name); the
  sign only in the first line; `<?xml` after a BOM, and what is not a declaration; the extension
  winning over the first line; the name after Save As; the 256-character limit; a status-bar string
  for every language.
  - It failed first: the module did not exist.
- **Unit, `ui/src/rawlanguage.test.ts`** (6 tests, a real `EditorView` in happy-dom):
  - a Python file: classes, the label, `data-language`, and spell check on in the comment and the
    string, off on a keyword and a definition;
  - every parser loads;
  - a Markdown file as before;
  - the paragraph rule is Markdown's only;
  - the size limits per language, just under and just over;
  - the one-line limit.
- **e2e `run14`** (new suite, in `all.mjs`), sections:

  | Section | Checks | What |
  |---|---|---|
  | `languages` | 70 | one made-up file per language (`.json`, `.yaml`, `.sql`, `.js`, `.xml`, `.py`, `.rs`): the status bar, the label; per theme (light, dark, emulated forced colours) every probed token's `tok-*` class and colour, and contrast ≥ 4.5:1 for every text of the raw view; spell check on in comments and strings, off on keywords, names and YAML plain values; Ctrl+/ renders as Markdown and back; the document unchanged |
  | `markdown` | 4 | a `.md` file: 17 pieces in their old colours, light and dark; no `tok-*` class; status, label, spell check |
  | `saveas` | 9 | `.txt` → Save As `.py` (colours, status bar, bytes) → `.md` (Markdown again, bytes) → `.py`, formatted view still Markdown; untitled with a `#!` first line is Markdown |
  | `firstline` | 6 | `tool` (`#!/usr/bin/env python3`), `serve` (`#!/usr/bin/env node`), `plants` (BOM + `<?xml`), `notes.txt` (`#!/usr/bin/python3`), `run` (`#!/bin/sh`: Markdown), `script.md` (extension wins) |
  | `overlay` | 3 | Ctrl+A and Find over coloured text (M13) |
  | `large` | 21 | one-line JSON and minified JS (plain, typing works, Ctrl+/ twice keeps plain text), a line just over and just under 10,000 characters, the size limits (JSON 1 MB coloured, SQL 1.1 MB plain, Python 500 KB coloured, Rust 2 MB plain, YAML 250 KB coloured and 500 KB plain) |
  | `codeperf` | opt-in | the measurement above |

  - **It failed first:** on the build of `f4f4045`, 58 of 91 checks failed
    (`evidence/M14/cr009-run14-before.txt`). Every check that needs the new behaviour failed. The
    checks that passed hold on both builds: contrast, the document unchanged, no page errors, the
    bytes on disk, and the formatted view.
  - The `markdown` section's colour expectations were corrected after that run (note below). Run
    again on the before build, its two colour checks pass and its status-bar check fails, as it
    should (`cr009-run14-markdown-before-corrected.txt`).
  - **After:** 113/113 (`cr009-run14-final.txt`).
- **Note on the `markdown` check.** I first expected a `# heading` line in the raw view to be in the
  heading colour. The before build showed that a level-one heading has only the larger font (its
  `heading1` rule wins over `heading`) and stays in the text colour. The probes record what the
  before build shows, which is what "unchanged" means here. I did not change this existing look.
- **The contrast check** is in run14 `languages`, for all three themes and every token of the seven
  files. run10 `contrast` still passes unchanged (below).
- **Changed:** `e2e/hardening.mjs` exports `installLatency` and `latencies`, which run14 `codeperf`
  reuses. No behaviour change.

### BUG-007: Find Previous with the caret inside a match (CMD-9 v0.10)

**Cause** (as in the item file): Previous took the last match whose start is before the caret
(`from < caret`). A match that holds the caret starts before it, so it was chosen again.

**Fix** (`ui/src/shell/findbar.ts`, `step(-1)`): Previous takes the last match that ends at or before
the caret, or before the selection's start when there is a selection (`to <= sel.from`).
- A match that holds the caret is skipped.
- A match that ends exactly at the caret counts as before it.
- A selection that is exactly a match still goes to the one before it, as in M13.
- The search wraps to the last match, as before.
- Next, Replace and the count are unchanged.
- The same `step` serves Shift+Enter, Shift+F3 and the Previous button.

**Tests:**
- **Unit, `ui/src/findbar.test.ts`**, one test with several cases:
  - the caret inside the second match: Shift+Enter, `step(-1)` and the Previous button each select
    the first match;
  - a caret at a match's end: that match;
  - a selection that is not a match: the last match that ends before its start;
  - inside the first match: a wrap to the last ("5 of 5");
  - Next from inside a match: unchanged.
  - **It failed first** (`evidence/M14/bug007-unit-before.txt`: expected 0, got 6).
- **e2e `run14` section `bug007`**, in both views, with real clicks into the middle of a match:
  - Shift+F3 from inside p4's match selects p2's ("2 of 5");
  - the Previous button from inside p1's match wraps to p6's ("5 of 5");
  - F3 from inside p4's match still goes to p5's;
  - the document is unchanged.
  - **It failed first** on the e2e build without the fix: 4 of 7
    (`evidence/M14/bug007-run14-before.txt`; Shift+F3 kept p4's match, the button kept p1's).
  - After: 7/7.

### Version: `26b4e01`

`0.1.0-rc.8` is set in:
- `tauri.conf.json`;
- `src-tauri/Cargo.toml`;
- `ui/package.json` and its lock file;
- `Cargo.lock`.

The README names the version and this report. I did not build the release exe; that is the
coordinator's job.

## 2. "Ends with"

Both items are done, each with tests that failed before the change:
- CR-009: the unit tests and run14;
- BUG-007: its unit test and run14 `bug007`.

The gates below are green on the final tree, and the version for the release build is set.

## 3. Gates

| Gate | Result |
|---|---|
| Runner, suite + holdout + properties | **460 / 460 cases**, must failures **0/970**, should failures **0/184**; P-01 … P-14 and P-17 ok (64 runs each); P-15 and P-16 not implemented (as before) |
| `cargo test --workspace` | **235 passed, 0 failed**, 2 ignored (Rust is not touched); again after the version commit |
| `npm test` (ui) | **22 files, 203 tests** pass (was 20 files, 182 tests); `npm run check` 0 errors |
| Fuzz seeds 1–3 | **1 / 0 / 2** failures (488 saves each; 98.8 / 99.4 / 99.0 % at level 0), as before |
| e2e run14 (new) | **113/113** on the e2e build of the CR-009 code (`cr009-run14-final.txt`); `bug007` **7/7** on the build with the fix; and the whole of run14 (113 + 7) **120/120** on the e2e build of `26b4e01` (clean ID; `run14-version-build.txt`). In that run, one launch's first WebDriver connection failed and the harness's own second try started it |
| e2e run14 `codeperf` (opt-in) | 30/30 checks; the numbers are in §1 |
| e2e run13 | **47/47** (find, selection, longline) with CR-009; `find` **23/23** again with BUG-007 |
| e2e run10 `contrast`, `a11y`, `perf` | **86/86** with CR-009 (`run10-contrast-a11y-perf.txt`). Raw-view typing Event Timing p95 on the M10 documents: prose 500 KB 32 ms, tables and lists 32 ms, one paragraph 40 ms, prose 2 MB 48 ms, as in M13 (32 / 32 / 48 / 32) and `RESULTS-RC.md` (48 / 48 / 64 / 48), so no regression for Markdown |
| e2e run6 `theme`, `find` | **28/28** with CR-009; `find` **10/10** again with BUG-007 |
| e2e run11 `find` | **25/25** with BUG-007 |
| e2e run12 `view` (CR-004) | **24/24** with CR-009 |
| The app builds | `node e2e/build.mjs` (the same `ui/scripts/tauri.mjs` path as `npm run tauri:build`), for every build above: path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header" |

Notes on these gates:
- **Which tree.** The runner, `cargo test`, the fuzz and `npm test` ran on the tree of the two
  items together, before the version commit. The e2e builds were:
  - `f4f4045` (before);
  - the CR-009 working tree, without and with the size limits (labelled `7f85a9b+` and `62d2e31+`,
    because the coordinator's tracker commits came in between; their app code is that of
    `a43775f`);
  - `a43775f+` with the BUG-007 fix;
  - `26b4e01`.
- **Not run by me:** `npm run tauri:build` (the release exe; the coordinator's job), run, run5, run7,
  run8, run9, run10 `keys`, the rest of run6 and run11, and run12 `handover`. The coordinator runs
  `all.mjs`.
- **One run14 section threw once** at its start: tauri-driver did not answer on its port
  ("ECONNREFUSED"). That was the `large` section, on the build with the size limits. Run again on
  its own, it passed 21/21. No run was killed for low memory; about 2 GB was free, and I ran one
  heavy job at a time.

## 4. Tests added

- **UI:** `ui/src/filelang.test.ts` (14), `ui/src/rawlanguage.test.ts` (6), one test in
  `ui/src/findbar.test.ts` (BUG-007).
- **e2e:**
  - `e2e/changes14.mjs` and `e2e/run14.mjs`, with sections `languages`, `markdown`, `saveas`,
    `firstline`, `overlay`, `large`, `bug007`, and `codeperf` (opt-in);
  - `all.mjs` lists run14.
- **Changed:** `e2e/hardening.mjs` exports two helpers.

## 5. Deviations from the architecture

None in structure. These additions are not yet in `ARCHITECTURE.md`; I leave them to the coordinator:
- **§6.9** (raw view):
  - the language compartment now holds the file's language (`cm/filelang.ts`), the Markdown or code
    highlight style, the spell-check scope and the editor's content attributes;
  - code files have their own plain-text rule (`plainCodeFor`).
- **§6.1/§6.4:** the raw view of a code file uses `render/highlight.ts`'s parser cache, the same one
  as the code blocks.
- **§11.2** (status bar): a language item.

## 6. Decisions made (for the user to confirm)

1. **Code blocks inside a Markdown file keep their colours as before.** The new property-name and
   macro colours apply to code files only, so a `.md` file's raw view is unchanged, as the brief
   requires.
   - The two differ in one respect: a JSON key in a `json` block of a `.md` file stays in the text
     colour, while in a `.json` file it is blue.
   - Applying the code style inside Markdown too would make them alike. That changes the `.md`
     file's colours, so I did not.
2. **Property names take GitHub's constant colour** (`--cm-property`, the same value as numbers): blue
   #0550ae, dark #79c0ff. The formatted view's code blocks already colour property names so.
   - Operators and punctuation keep the text colour.
   - The formatted view's code blocks colour operators red (`pl-k`); the raw view, before and after
     M14, does not.
3. **The language is shown in the raw view only.** The formatted view always renders the file as
   Markdown, so a name there would mislead. It is shown also for a `.md` file ("Markdown").
4. **When the language is chosen:** on open, on a switch into the raw view, and when the path changes
   (Save As to another name, a followed rename). Not on a save or reload under the same name, and not
   while typing. So typing `#!/usr/bin/env python3` as the first line of a `.txt` file colours it
   after the next switch of views (Ctrl+/ twice) or the next opening, not at once.
5. **Spell check in code files: comments and strings only, by the parser's tags.**
   - YAML plain values (`title: Garden diary`) and XML element text (`<note>Tomato</note>`) are not
     strings to the parsers, so they are not checked. Quoted YAML values and XML attribute values
     are checked.
   - A code file shown as plain text is not spell-checked at all.
6. **`#!` lines:** `python` followed only by digits and dots (`python3.12`), `node` and `nodejs`;
   `env` options and `NAME=value` settings are skipped; `.exe` is ignored. `pythonw`, `pypy` or
   `deno` are not taken (V-10 names python and node only).
7. **An `<?xml` declaration must be at the very start**, after a BOM only. It is case-sensitive, as in
   XML.
8. **The size limits** (JSON 1 MiB, YAML 256 KiB, the others 512 KiB, one line 10,000 characters). They
   are measured on this PC, with made-up generated files. A real file of another shape (for example
   very deep JSON) may type differently.
9. **The language packages' extras are not loaded:** no autocomplete, no XML auto-closing of tags. The
   raw view stays a plain editor that colours.

## 7. Known gaps

- **Plain text with one very long line is itself marginal** (48 to 64 ms on 500 KB and 2 MB one-line
  files, also as `.txt` before M14). CodeMirror draws a line whole. This is not new, and colours are
  not the cause.
- **Typing near the limits is close to F-10.** A coloured 500 KB JavaScript or Rust file measured
  48 ms in some runs (marginal, under 50). Lower limits would make more files plain; I kept the
  measured ones.
- **The first line is not watched while typing**, nor read again on a save or reload under the same
  name (decision 4).
- **Spell check is verified by the `spellcheck` attribute only**, in the unit tests and run14. Whether
  WebView2's checker underlines words in a code file's comments and strings, and nothing else, needs a
  check by hand (made-up file, for example a misspelt word in a Python comment and in a name).
- **A file renamed outside MDEdit** keeps its old name, and so its old language, until the user
  follows the rename from the bar.
- **The architecture text** (§5).

## 8. Blocking issues

None. Neither item needed a change of the requirements, the test contract, the runner or the driver.

## 9. Review fixes

The review of `a43775f..26b4e01` found no security issues. The fixes are in one commit, `9228422`.
None of the six files of the version commit changed, so `26b4e01` stays the version commit and the
version stays 0.1.0-rc.8. **The release build should be made from `9228422`.**

| # | Finding | Fix |
|---|---|---|
| M1 (medium) | The plain-text rule was checked only on open, on a switch into the raw view and on a path change. A long line pasted or typed into a coloured code file, or brought in by Reload under the same name or by recovery, stayed coloured, and typing froze. | After every raw-view edit of a code file, a cheap guard (`plainRecheckNeeded` in `plain.ts`) asks again (`refreshLanguage(true)`) only when an insert or removal is over 1,000 characters, the document's length crosses the language's size limit, or, while coloured, a changed line is now over 10,000 characters. Reload and recovery call `refreshLanguage(true)`. |
| L1 | A parser whose load failed (cached `null`) counted as ready; the status bar said "Raw". | `fileLanguageReady` tests `!= null`: "Raw (plain text)". |
| L2 | A superseded `refreshLanguage` could drop a pending recheck. | A `recheckPending` flag, OR-ed across calls and cleared by the call that completes. |
| L3 | Reload under the same name did not read the first line again. | Covered by M1's call after Reload and recovery. |
| N1 | The status-bar language had no accessible name. | A visually hidden "Language:" (`status.language.label` in `en.json`) before the shown name: screen readers read "Language: Python". The item is hidden with the `hidden` attribute in the formatted view. |
| N3 | An unreachable `?? PLAIN_CODE_SIZE.yaml`. | Removed; `plainCodeFor` and `PLAIN_CODE_SIZE` take only the seven code languages (`CodeLanguage`). |
| — | The `plain.ts` comment overstated the limits' basis (§7). | It now says what §1 says: no coloured size under a limit was measured at 56 ms or more; 48 ms occurs. |

**Tests:**
- **Unit** (`rawlanguage.test.ts`, 2 new):
  - `plainRecheckNeeded`: a 500 KB paste, 1,200 characters of short lines, one key (no), a line typed past 10,000 characters (yes while coloured, no once plain), a large removal, the size limit, a selection change (no);
  - the status bar's language: "Language: Python" as text, "Python" shown, hidden for none.
  - They failed first in the sense that the functions did not exist.
- **e2e run14 section `later`** (10 checks):
  - a paste of a 200 KB and of a 500 KB one-line JSON into a small coloured `.json` file: plain text at once; typing in the pasted line under 50 ms (200 KB) and under 100 ms (500 KB);
  - Reload of a `.json` file that is now one 300 KB line: plain; Reload when it is small again: coloured;
  - Reload of `tool` (no extension) whose first line is now `#!/usr/bin/env python3`: Markdown, then Python.
  - **Before** (e2e build of `26b4e01`): 6 of 10 failed. Typing after the paste took p95 1,272 ms (200 KB) and 1,752 ms (500 KB). The Reload to a long line stayed coloured, and the Reload to a `#!` line stayed Markdown (`review/run14-later-before.txt`).
  - **After:** 10/10. Typing after the paste took p95 48 ms (200 KB) and 56 ms (500 KB), the plain-text level of §1 (`review/run14-after.txt`).
- The 500 KB bound is 100 ms, not 50 ms, because plain text with one 500 KB line is itself 48 to 64 ms on this PC (§1, §7). The 200 KB check at 48 ms is close to its bound and may flap on a slower run.

**Gates after the fixes** (e2e build `a5ea754+`, whose app code is that of `9228422`):

| Gate | Result |
|---|---|
| `npm test` | 22 files, 205 tests; `npm run check` 0 errors |
| e2e run14 (all default sections, `later` and `bug007`) | **130/130** |
| e2e run13 `find` | 23/23 |
| e2e run10 `contrast`, `perf` | 31/31. Raw-view typing p95 on the M10 documents: 32 / 32 / 40 / 32 ms |
| Build | path check "nothing of this computer found", "no build time in the PE header" |

Not run again: the runner, `cargo test` and the fuzz (no Rust or core change since §3), and the other e2e suites.

**Behaviour to note:**
- After a Reload or a recovery, a Markdown file's long-paragraph rule is also checked again (`refreshLanguage(true)`). Before, it was checked only on a switch into the raw view.
- The edit guard applies to code files only. A Markdown file that gets a long paragraph pasted keeps today's behaviour: plain text from the next switch into the raw view.

## 10. Re-review and release build (coordinator)

The re-review of `26b4e01..9228422` confirmed M1, L1, L2, L3, N1 and N3 fixed and found no security issue. New, not blocking, carried to M15:
- **L4 (low):** typing back and forth across a language's size limit re-colours or un-colours the whole file at each crossing (one slow keystroke each). Fix: a margin, e.g. colours again only below about 95% of the limit.
- **N4:** the long-line check looks only at the line where a change ends; a short paste with a line break can lengthen the line where it starts past 10,000 characters unnoticed.
- **N5:** a large edit re-reads the first line only in a file already coloured as code; record in decision 4 or skip it there.
- **N6:** a file plain because of one long line stays plain while that line is shortened key by key, until a large edit or a switch of views.

Full e2e on `9228422`: all suites green except run7's cmark-gfm check (not installed here); run14 130/130. Release build 0.1.0-rc.8 from `8511829` (UI and Rust identical to `9228422`): 21,273,088 bytes, SHA-256 `F9579383BB896D2B94CDB5B1683FEFF1D5C77487EDA584D3A73814653A22201B`, path check clean, reproducible PE header.
