# M19 report: pasted attributes (BUG-012), navigation (BUG-010), left edge and line numbers (CR-011)

Brief: `M19-BRIEF.md`. Items: `../7-changes/BUG-012.md`, `BUG-010.md`, `CR-011.md`. Dates are UTC.

| Commit | What |
|---|---|
| `75f3597` | BUG-012 |
| `1764f57` | BUG-010 |
| `6f20574` | CR-011, and the ARCHITECTURE notes of all three items |
| `46e8601` | Version 0.1.0-rc.14 |

This report and its evidence (`evidence/M19/`) are committed after them and touch only
`6-milestones/`. **The release build should be made from `46e8601`.**

**Decided since:** run10's axe check of the raw view failed on the colour contrast of the line numbers (§3.5). The
user keeps the light grey, see "After the final check", which also has the commits after this table.

## 1. BUG-012: no paste stops a save or a recovery copy

### 1.1 What was wrong

The document goes to Rust as one JSON body, at a save and at every recovery copy. If Rust cannot read
one value in it, it refuses all of it. The failing check came first, in the real application
(`bug012-hostile-before.txt`): **23 of 33 checks failed**. (The fence case of that run did not reach the document; corrected, it ended the application, in a separate run on the old build.) The ways in were wider than the item's two:

| Way in | Effect before |
|---|---|
| `data-md` with a wrong type, nesting over 128, the RawValue key in two layers | refused, or an error in the page |
| `data-pm-slice`, ProseMirror's own mark, which any page can write: it names nodes *and their attributes* | the same; past every parse rule |
| `data-pm-slice` that does not match its content (`null`) | ProseMirror threw, and the browser inserted the HTML itself |
| 100 nested quotes or lists in ordinary HTML | refused (serde_json's limit of 128) |
| Half a surrogate pair in text or an attribute, in **both** views | refused |
| A code block with a fence of 9,007,199,254,740,991 characters | **the application ended**: Rust tried to allocate the fence |

### 1.2 What changed

- `ui/src/pm/attrs.ts` lists every attribute of every node and mark, with its kind, set or range,
  as the Rust side reads it. A value that does not fit gets the default; an unknown attribute, also
  `__proto__`, is dropped. The parse rules use it, including `data-label`, `data-href`, `start`,
  `data-lang` and the image width.
- `transformPasted` checks the whole slice again, which covers `data-pm-slice`. A mark that does not
  match its content is ignored, and the content is pasted without it. A drop from another program is
  always read without the mark, because it cannot be tried twice.
- A paste reaches at most 40 levels (a file is parsed to 32 containers). Deeper containers give way
  to their paragraphs; the text is kept.
- Inserted content that would still nest beyond 58 levels, and a paste or drop the schema does not
  allow, are refused with a new message, "This content could not be inserted."
- Half a surrogate pair goes to Rust as U+FFFD, from both views, however it came into the document.

### 1.3 Tests

- `ui/src/pasteattrs.test.ts`, 23 tests. The table must name exactly the schema's attributes. Each of
  the nine node types with an own rule is pasted with wrong types, an unknown attribute, deep nesting,
  the RawValue key, `__proto__` and values out of the set. Also: genuine copies come back as the same
  nodes; 150 random hostile pastes go through the real core, each with a raw-view text and a save.
- `e2e/run7.mjs`, section `hostile`: 33 checks, all pass now (`bug012-hostile-after.txt`).

## 2. BUG-010: navigation only to the application's own origin

The guard compared the host alone. In the locked sources (`tauri` 2.12.5, `protocol::origin`,
`get_app_url`) the served origin on Windows is `http://tauri.localhost`; https only with
`use_https_scheme`, which no window sets. `may_navigate` now asks for that scheme and host, no port,
no user information. `http://localhost:1420` passes in a debug build only. The `tauri:` scheme, not
served on Windows, no longer passes.

The unit test (33 foreign URLs; the commit message says 32; each as release and as debug, and the application's own forms) was run
against the old rule first and failed. That windows still open with content is shown by every e2e
suite, which starts the application with the new guard.

**Known limit (point 2 of the item):** Tauri lets a URL through that its own parser refuses, for
example `ms-settings://h:1\x` (`tauri-runtime-wry` 2.12.3, `unwrap_or(true)`). The guard is not asked.

## 3. CR-011: left-edge line and line numbers

### 3.1 What changed

- The line is the right border of CodeMirror's gutter area. A gutter without content, outside the
  numbers' setting, keeps it there when the numbers are off.
- (Changed later by CR-013, see "After the final check".) Numbers, line and text are placed together, 12 px each side of the line. The width of the text in a
  wide window is as before (916 px).
- Line and numbers share a new variable, `--cm-edge`. The caret's line has no mark in the gutter.
- `raw.lineNumbers` defaults to true in the three places the brief names. A stored value wins.
- A fault found on the way: CodeMirror does not measure wrapped lines again when only the gutter makes
  the text narrower, so numbers stood beside the wrong rows. A small plugin makes it measure.

### 3.2 Contrast

| | Colour | Contrast with the background | Text, for comparison |
|---|---|---|---|
| Light | `#afb8c1` | 2.01 | 15.8 |
| Dark | `#484f58` | 2.28 | 17.39 |
| Forced colours (emulated) | `CanvasText` | system | system |

### 3.3 Tests

`run16`: 127 of 127, unchanged by me. Rust test `defaults_and_stored_values`: nothing stored,
`false`, `true`, only `wordWrap`, and damaged values; it failed before the change.
Pictures: `evidence/M19/cr011-*.png`.

### 3.4 Large documents

Medians of 3 runs, old and new build in turn (`cr011-raw-open-scroll.txt`). Old build: numbers off;
new build: numbers on.

| Document | Shown, ms | Scroll step p95, ms | Far jump, slowest, ms |
|---|---|---|---|
| prose-500k | 2453 → 2131 | 33.5 → 33.8 | 117 → 97 |
| tables-lists-500k | 2127 → 2189 | 33.5 → 35.9 | 126 → 116 |
| one-paragraph-500k | 2042 → 2085 | 41.8 → 48.2 | 36 → 41 |
| prose-2m | 2181 → 2211 | 33.8 → 33.6 | 121 → 121 |

A step is two frames. With three runs, only one-paragraph-500k hints at a small cost.

### 3.5 Contrast of the numbers (decided 2026-12-28: the light grey stays)

axe (run10) asks for 4.5:1 for text and finds the numbers at about 2:1. V-2 asks for *light* grey. I
kept the brief's colours, and did not add an exception to the check. Either accept it (an exception
for `.cm-gutterElement` in `hardening.mjs`), or choose a darker grey, such as the previous colour of
the numbers (`#6e7781` light, `#8b949e` dark), which is no longer a light grey.

## 4. Changed expected results in existing tests

All because the numbers are now on by default; none switches them off to keep an old result.

| Test | Change |
|---|---|
| `src-tauri/src/commands/settings.rs`, `defaults_and_stored_values` | default `lineNumbers: true` |
| `ui/src/shell.test.ts`, Settings writes back only changes | starts from on, switches off |
| `e2e/shell.mjs`, Settings by keyboard, then the View menu | the same keys now switch off, then on again; the picture is renamed |
| `e2e/shell.mjs`, restore after the command walk | restores on |
| `e2e/changes13.mjs`, word wrap off | sets only the word wrap; the numbers keep their default |

## 5. Decisions made

- An empty file and the row after a final line break have a number, as CodeMirror does. A click on a
  number does nothing new.
- A wide window centres the group for the usual width; the margin is whole pixels, so the digits look
  the same when a long line is scrolled sideways.
- `data-lang` from MDEdit's own copy now keeps the whole info string (`rust title=x`), which was lost.
  `<ol start="0">` stays 0.
- A forged mark that puts a table around bare text gives an empty table. ProseMirror never writes it.

## 6. Known gaps

- **Nesting made without a paste:** Increase Quote or Tab in a list, repeated past about 58 levels,
  still makes a document Rust refuses. The brief is about pastes; I left the commands alone.
- During an input-method composition ProseMirror leaves the paste to the browser. The parse rules
  still check the attributes; this path has no test.
- Drops go through the same checks, but no test drops hostile HTML from another program.
- **Stored `lineNumbers: false` nobody chose:** builds up to 0.1.0-rc.2 wrote every field when Settings
  was closed with OK (fixed in `c3749bd`). Such a file keeps the numbers off. Later builds write only
  what was changed.
- Forced colours were tested by emulation only, as the brief asks.

## 7. Gates

| Gate | Result | M18 |
|---|---|---|
| Runner, suite and holdout | 460/460, must 0/970, should 0/184; P-01 to P-14 and P-17 ok; P-15, P-16 not implemented | same |
| `cargo test --workspace` | 243 passed, 0 failed, 2 ignored | 242, 2 ignored |
| `npm test` | 26 files, 306 tests passed | 25, 283 |
| `npm run check` | no errors | |
| Fuzz, seeds 1, 2, 3 | 1, 0, 2 failures of 488 saves each | same counts |
| `npm run tauri:build` | built from `46e8601`; path check passed | |
| run6 | 186/186 | |
| run7 | **114/115**: cmark-gfm is not installed here | 81/82, same cause |
| run8 (print and export) | 99/99, unchanged | 99/99 |
| run10 | **135/136**: axe, contrast of the line numbers (§3.5) | 136/136 |
| run13 | 47/47 | |
| run14 | 137/137 | |
| run16 | 127/127 | |

run7 and run16 ran on a build of `46e8601`. run6, run8, run10, run13 and run14 ran on a build of the
same code before the version commit. The release executable was built but not started: it would read
the user's own settings.

## 8. Blocking issues

None in the code. The decision in §3.5 is made: the numbers keep the light grey (user, 2026-12-28).

## Review

Independent review with a security pass, 2026-12-27 (UTC), of `0eb7123..8ec9806`. The end-to-end build
reports `0.1.0-rc.14 (46e8601)`, WebView2 159. Findings were reproduced in that build; the probes are not
in the repository. Severities as in `7-changes/README.md` §3.

**Verdict: approve with fixes.** BUG-010 and CR-011 are good. BUG-012 closes every way in it names, and no
paste of mine produced content that Rust refuses. But one of its new checks changes ordinary pasted text (R1),
another can block Undo (R2), and a small crafted paste still freezes the window, during which nothing is saved
or checkpointed (R3). R1 and R3 should be fixed before the release build; R2 is a small fix in the same place.

### Findings

Paths are under `mdedit/ui/src/`.

| # | Severity | New in M19 | Finding |
|---|---|---|---|
| R1 | data-loss | yes | The words `data-pm-slice` in pasted text become `data-x` |
| R2 | data-loss (needs 59 levels) | yes | Ctrl+Z cannot bring back deleted content that is nested deeper than 58 levels |
| R3 | major | no | A 13 KB table, or about 1 MB of unclosed `<!--[if`, freezes the window for minutes |
| R4 | data-loss | no | Copying text that contains ` data-src="` or ` data-href="` changes it |
| R5 | minor | no | §7(a): nesting made with Tab makes a document that cannot be saved |
| R6 | minor | yes | An image pasted together with ProseMirror's mark is inserted twice |
| R7 | minor | known, §5 | A forged table around bare text drops the pasted text |
| R8 | minor | yes | A paste may be 40 levels deep, the parser reads 32 |

**R1.** `pm/paste/index.ts` 213–221 (`CONTEXT`, `checkedContext`). The mark is counted and replaced in the
HTML as a string, not as an attribute.
- Input: paste `<p>about data-pm-slice here</p>`. Expected: the same words. Actual, on screen and in the saved
  file: `about data-x here`. No message.
- MDEdit's own cut and paste does it too: a paragraph `use data-pm-slice …` and a code block with
  `<p data-pm-slice="0 0 []">`, cut and pasted, come back with `data-x` in both. The mark ProseMirror itself
  writes makes the count differ, so this happens with every such copy. rc.13 has no such replacement.
- Suggested fix: remove the attribute from the parsed elements (also inside `template`), never from the string.

**R2.** `pm/paste/index.ts` 225–228 and 468 (`refused`, `filterTransaction`). The depth check looks at every
`ReplaceStep`, also those of the undo history.
- Input: two nested lists of 16 levels; Tab on the first item of the second until the document is 59 levels deep
  (it still saves). Select the list, Delete, Ctrl+Z twice. Expected: all back. Actual: "This content could not be
  inserted."; 7 of 115 characters are left, and further Ctrl+Z meets the same refusal. At 57 levels all comes back.
- For the same reason typing in a block at that depth is refused.
- Suggested fix: exempt undo and redo; check typing and commands where they add depth.

**R3.** `pm/paste/index.ts` 95–107 (`gridTable`) and 58, 60 (`cleanPastedHTML`). Every row is padded to the
widest one, and two patterns take quadratic time when their end is missing. `gridTable` and the patterns are older
than M19, but BUG-012's acceptance is that no paste stops a save or a recovery copy.

| Pasted HTML | Size | Result |
|---|---|---|
| a row of 500 cells and 500 rows of one cell | 6.5 KB | 7 s, then about 5 s more |
| a row of 1000 cells and 1000 rows of one cell | 13 KB | no answer after 120 s; text typed just before is in no recovery copy |
| `<!--[if ` 80,000 times | 640 KB | 21 s |
| `<!--[if ` 160,000 times | 1.3 MB | about 88 s |
| `<style ` 90,000 times | 630 KB | 29 s |

Expected: a bounded time. Suggested fix: limit the cells that padding may add (cmark-gfm has such a limit), and
find the end of a comment or style block with a linear search.

**R4.** `pm/paste/index.ts` 454 (`onCopy`). The replacement of ` data-src="` and ` data-href="` runs over the whole
HTML, text included. Input: cut and paste `` `<img data-src="a.png">` `` inside MDEdit. Expected: the same.
Actual: `` `<img src="a.png">` ``. Older than M19; it needs an item of its own.

**R6.** `pm/paste/index.ts` 244–251 (`pasteHTML`). An image paste is taken without an immediate change of the
document, so the second try runs too. Input: a clipboard with an image file and `<img src="…" data-pm-slice="0 0 []">`.
Expected: one image. Actual: two. Without the mark: one.

**R7.** `<span data-pm-slice="0 0 [&quot;table&quot;,{}]">LOSTWORDS</span>` gives an empty table and no message.
Only the pasted text is lost, and Undo works.

**R8.** 60 pasted quotes are kept as 38 and saved with the "could not be written exactly" message; when the file is
opened again, the levels below 32 are one source block. The bytes are kept.

### The two points raised by the coder

**(a) Nesting without a paste (R5).** Reproduced, but only with Tab (Indent) on list items. There is no "Increase
Quote" command: Quote takes the paragraph out when it is already in a quote, and typing `> ` again and again stops at 58.
- Input: two nested lists of 16 levels, the last item of each edited, then Tab on the first item of the second list,
  14 times (61 levels).
- The user sees "The file was not saved: recursion limit exceeded at line 1 column …". The recovery copy fails too,
  silently, also for later edits elsewhere in the document; after an earlier save there is then no copy at all.
- Ways out, each tried: Ctrl+Z, Shift+Tab, or the raw view; after each the document saves.
- Content that was not edited is sent as a reference, so an unedited list still saved at 65 levels.
- Proposed severity: `minor` (a way round exists, about 30 list levels are needed). The message should say what to do.
- **Files that already have such nesting are not affected.** Files with 60 and 300 nested quotes and 60 nested lists
  opened (at most 33 levels), were edited elsewhere, got a recovery copy, and were saved with only that edit changed.

**(b) `lineNumbers: false` stored unasked.** Confirmed from the history. In rc.1 and the first rc.2 (`208f346`),
Settings returned every field and OK stored them all. `c3749bd` returns only changed fields. It is later than the first
rc.2 build and earlier than the rebuilt rc.2, so only rc.1 and the first rc.2 are affected. View > Word Wrap never
wrote `lineNumbers`, in any version.

### What was checked without a finding

- **Attributes against Rust.** The core reads attributes with `as_u64`, `as_str`, `as_bool` and `as_array`, and
  falls back when the type differs, so the values that mattered are those that size an allocation (`fenceLen`,
  `ticks`), and both are limited. A save never fails for content that cannot be written exactly; it warns.
- **33 hostile pastes, each with a recovery copy and a save:** all written, none lost apart from R1 and R7. Forged labels,
  links, formulas, HTML, images, definitions and source blocks; NUL, CR, U+2028 and non-characters; wrong slice
  numbers; duplicate marks; 5 MB in one paragraph; 20,000 nested spans; marks on the deepest text.
- **Accumulation:** eight pastes of 25 quotes, 12 lists or 28 Markdown quotes, each into the deepest place, stay at
  36 levels; all text kept. Pastes into a code block, a table cell, a list item and the raw view are saved.
- **Ordinary pastes:** headings, marks, links, lists, tasks, tables, code, images and emoji come through. 933
  documents (the repository's Markdown and small edge cases) are valid for the schema, so the new check does not refuse
  pastes in them.
- **BUG-010.** The locked sources (`tauri` 2.12.5 `protocol/mod.rs` 32–39, `manager/mod.rs` 345–359) give
  `http://tauri.localhost`. 49 URL forms of mine (backslashes, full-width letters, encoded dots, tabs, user information,
  ports, nested schemes) went through a copy of the guard with `url` 2.5.9: each one allowed is, once parsed, that origin.
  In the build, nine navigations from the page, one of them a URL Tauri's parser refuses, left the editor in place;
  `window.open` returned null; Ctrl+N opened a second window.
- **CR-011.** In 96 measurements every visible number stood on its line's first row and the line touched the text:
  widths from 560 to 2560 px, wrapping and numbers switched, one more and one fewer digit, zoom 50 to 300 %, a scale of
  150 %, find bar open and closed, light, dark, forced colours, line height changed alone. The pictures agree.
- **Changed expected results.** The list in §4 is complete, and each change follows from V-2 v0.16. `run16.mjs` and
  `changes16.mjs` are unchanged since `7853114`.
- **Version and hygiene.** `0.1.0-rc.14` in all six files; no dependency changed; no clock time, local path, account or
  machine name, email or session link in the changed files. The pictures hold no metadata.

### Gates run

| Gate | Result |
|---|---|
| Withheld checks of CR-011, from their own folder | 107/107 |
| `cargo test --workspace` | 243 passed, 2 ignored |
| `npm test` | 301/306; the 5 were time limits in `details-review.test.ts`, 34/34 when run alone |
| Runner, suite and holdout | 460/460, must 0/970, should 0/184; properties ok, P-15 and P-16 not implemented |
| run5 | 218/218 |
| run6 | 186/186 |
| run7 | 114/115: cmark-gfm is not installed |
| run10 | 135/136: axe, contrast of the line numbers |
| run13 | 47/47 |
| run14 | 137/137 |
| run16 | 127/127 |

- The first `cargo test` stopped at another time limit, `linear_on_crafted_input`; the second run passed. I was
  searching files during both first runs, and M19 changes neither the tests nor their code.
- In run7 (`security`) and run14 (`large`) one section did not start, because the WebDriver program did not answer.
  Each passed when run again alone; the counts above are the sums.
- **Contrast:** my own axe run of the raw view finds only the number elements, 2.0:1 in light and 2.28:1 in dark, and
  nothing with the numbers off. No other text is affected. Not fixed and not exempted: the owner decides.

### Not proven

- A Markdown text or file with a very wide header and many short rows may freeze the window as in R3.
- The gutter's margin uses CSS `round()`; an old WebView2 without it would drop the margin. No minimum version is stated.

### Not checked

Drops of hostile HTML from another program; paste during input-method composition; a real Windows contrast theme; the
system clipboard; the release executable (not started); the fuzz seeds; run8, run9, run11, run12 and run15; the
large-document timings of §3.4.

The withheld checks are now `mdedit/e2e/withheld16.mjs`, unchanged below a header that names their origin.
From there they ran 107 of 107 (one earlier run lost a section to the same WebDriver start failure).

## Fixes after the review

Date: 2026-12-27. Commit `c99611e` holds all of them: they share `ui/src/pm/paste/index.ts`. `7cba80d` corrects the
guard of R3 (see there). The version stays 0.1.0-rc.14.

- **R1.** Pasted HTML is cleaned as a tree in an inert template; the attribute is removed from elements only.
- **R4 = BUG-013.** `onCopy` sets `src` and `href` on the elements of a document without a window. For an ordinary
  document the HTML is equivalent to the old one, and the page loads nothing.
- **Same class of fault.** No pattern rewrites the pasted or copied HTML string any more, except in the text-only fallback of
  R3. The Rust side cuts the clipboard's HTML by the byte offsets of its header and has no such pattern (read, not run).
  `<o:p>`, `<meta>`, `<link>` and conditional comments need no cleaning; `<style>` is removed as an element. One more loss
  is fixed: the old pattern deleted everything between `<!--[if !supportLists]-->` and a later `<![endif]-->`.
- **R2.** Only a transaction with the meta `paste`, or with `uiEvent` `drop`, can be refused: when it nests beyond 58 levels
  or the schema does not allow the result. Undo, redo, typing, cut and commands never are.
- **R3.** Times below. The bounds:
  - An HTML table gets at most 10,000 empty cells, or as many as it has real ones. Above that the grid is made narrower and
    a wider row goes on in the next row: every text stays, in order, but not in its column.
  - Markdown whose table would need more than the bound is inserted as its literal text, not as a table.
  - HTML over 2 KB is first read piece by piece. Beyond 256 levels of elements, or when the parser adds more than 5,000
    elements to those named, only its text is inserted, one paragraph a line, without formatting, links or images. Text of a
    comment, or of an attribute that contains `>`, may then appear. In `c99611e` a leading `<frameset>` got past this check:
    40,000 unclosed `<span>` after it took 5.3 s. The check now reads as the paste does (`7cba80d`): 64 ms.
  - 200 or more loose siblings are wrapped at once; images without a file go together; the rules for alerts and task items no
    longer copy or search the whole subtree.
- **R6.** A paste that was taken is not tried again.

Tests: `ui/src/pastetext.test.ts` (23) and the run7 section `reviewed` (22), with the reviewer's inputs. A first version of
the unit tests (21) failed on the old code: 9 failed, 2 passed, the others did not finish because the R3 cases hang. The two
tests added later (HTML read as text, loose siblings) and the `reviewed` section were not run on the old code.
**Changed expected result:** in `pasteattrs.test.ts`, "a drop far down that nests too deep is refused" now marks its transaction
as a drop, because an unmarked one is no longer refused (R2).

### Times

Until the page has drawn, in ms, one run each, on the e2e build. All cases, also the linear ones:
`evidence/M19/review-paste-times-before.txt` and `review-paste-times-after.txt`.

| Paste | Sizes | Before | After |
|---|---|---|---|
| One row of n cells, n rows of one | 250, 500, 1000 | 2349, 9101, over 25,000 | 492, 526, 611 |
| `<!--[if ` | 40,000, 80,000, 160,000 | 5963, 22,669, over 25,000 | 52, 56, 74 |
| Lines beside one block | 5,000, 10,000, 20,000 | 1780, 5851, 23,365 | 380, 676, 1230 |
| Loose `<li>` | 5,000, 10,000, 20,000 | 1138, 3054, 9085 | 749, 1577, 2715 |
| Unreadable `data:` images | 500, 1000, 2000 | 2227, 5027, 19,531 | 1189, 1259, 1568 |
| Unclosed `<font>` with `<p>` | 100, 200, 400 | 152, 551, 4242 | 160, 148 (text), 152 (text) |
| Markdown, wide header, n short rows | 250, 500, 1000 | 2848, 9873, 8927 | 102, 150, 210 (text) |

40,000 unclosed `<span>` ended the page before; now 88 ms. Unclosed `<style `, `<o:p ` and `<meta ` tags are linear too.

### Opening a file: the reviewer's suspicion is right, not fixed

A Markdown file with a header of n cells and n rows of one, from start to the first drawing, start of the program included
(about 2.7 s): 125: 3.3 s; 250: 5.3 s; 500: 13.7 s; 1000: 13.1 s; 2000: 12.4 s. It stops growing because the Rust parser
limits the cells it adds (about 530,000 positions). So a file of 4 KB holds the window for about 11 s. Changing from the raw to the
formatted view uses the same parser and was not measured. (`evidence/M19/review-open-wide-table.txt`)

### Gates

On `7cba80d`, except where stated.

| Gate | Result |
|---|---|
| `npm test`; `npm run check` | 329/329; passed |
| `cargo test --workspace` | not run: no Rust file changed |
| Runner, suite and holdout | 460/460, must 0/970, should 0/184 |
| Fuzz, seeds 1, 2, 3 | **1, 0, 2 failures** (seeds 1 and 3 fail): fidelity warnings on `0393.md` (seed 1), `0316.md` and `0470.md` (seed 3); the same counts as before this round |
| `tauri:build` | built; the release program was not started |
| run6, run8, run14, on `c99611e` only | 186/186, 99/99, 137/137 |
| run7, with `hostile` and `reviewed` | **136/137**: cmark-gfm is not installed |
| run11, run16 | 68/68, 127/127 |
| run15 | **88/89, then 89/89** when run again: typing in a 500 KB document, p95 56 ms, then 32 ms; the limit is 50 ms. 32 ms on `c99611e` |
| `e2e/withheld16.mjs` | 107/107 |

run5, run10 and run13 were not rerun; they paste nothing. The unit tests of R3 have time limits by the clock: "many loose
siblings" took 18.7 s against 10 s in one full run, so it now uses 2,000 siblings and 20 s. A busy computer may still fail them.

### Still open

- R5 (BUG-014), R7 and R8, as agreed; the contrast of the line numbers, with the owner (run10 was not rerun).
- Opening a wide table, above.
- Older, found by reading the code and not tested: dropped HTML with `data:` or `file:` images gets placeholder sources, but only
  a paste starts saving the pictures.

## Review of the fixes

Date: 2026-12-27. By the reviewer of the section "Review", on `dd48935` in a fresh e2e build. The app was not changed.

**Verdict: rc.14 may be built.** R1, R2, R4 (BUG-013) and R6 are fixed. R3 is fixed for every input reported, but not as a
class (F1, F2). No security or data-loss finding. F1 and F3 are new in this round and small: better fixed before the build,
else filed as bugs.

### The original reproductions

| Finding | Result now |
|---|---|
| R1, R4 | Cut and paste, and a paste, of text naming `data-pm-slice`, `data-src` and `data-href`, also in code and raw HTML: saved unchanged |
| R2 | Delete, then Ctrl+Z at 55, 57 and 59 levels: all text back |
| R3 | `<!--[if ` 1.3 MB: 54 ms (was 88 s); `<style ` 630 KB: 200 ms (was 29 s); table 500x500: 0.3 to 0.4 s (was 7.4 s); 1000x1000: 0.4 to 0.5 s (was over 120 s) |
| R6 | One picture for one paste, with and without ProseMirror's mark |

The hostile pastes of the first review pass, except that "5 MB paragraph" crashed the page at the end of the long run. It
crashed there once in the first review too. Run alone it passes (twice), but slowly: F1; the two after it in the list pass alone. `e2e/withheld16.mjs`: 107/107.

### Findings, all minor

All in `mdedit/ui/src/pm/paste/index.ts`. "Old" is rc.13's code (`0eb7123`) on the same input, both in the same page.

- **F1. New: a long piece of text makes the check of pasted HTML quadratic.** `readable` (line 88) writes 1 KB at a time, and
  each write adds to the same text node. Input: `'<p>' + 'word '.repeat(n) + '</p>'`, or log lines in one `<pre>`, as a raw log
  copied from a browser may be. 1.25 MB: 0.3 s (old 0.02); 2.5 MB: 2.1 to 2.3 s (old 0.06); 5 MB: 9 to 10 s (old 0.05 to 0.5); 10 MB: no
  answer within the 30 s script limit (old 0.5 s). Expected: linear. The same 5 MB in 10,000 paragraphs takes 0.5 s, and a
  `data:` image of 8 MB 0.2 s.
- **F2. R3 remains with many tables or an odd blank line.** The 10,000 empty cells are allowed for each table
  (`gridWidth`, line 237), not for a paste:
  `('<table><tr>' + '<td>'.repeat(100) + '</tr>' + '<tr><td>x'.repeat(100) + '</table>').repeat(60)`, 79 KB, becomes 606,000
  cells and holds the page for about 16 s; 120 times (159 KB) about 27 s. The old code has the same fault. For Markdown,
  `padsTooMuch` (line 568) takes a line with only a no-break space for a blank line, the parser does not: a header of 500 cells,
  its delimiter row, U+00A0, then 500 lines `x` (3 KB) becomes 251,000 cells, 7 s. Expected: one allowance for each paste, and
  the parser's idea of a blank line.
- **F3. New: ordinary Markdown can be taken for a wide table.** `padsTooMuch` (line 577) takes any line of digits, points and
  hyphens for a delimiter row, also in a code block. Input: a heading, bold text, a code block of 1,500 lines
  `-0.5 -1.2 -3.4 -4.5 -5.6 -6.7 -7.8 -8.9`, a list. Expected: formatted, as in the old code. Actual: all of it literal: the marks are
  escaped on save (`\*\*bold\*\*`), and each line of code is a paragraph. 1,300 lines are formatted. A list with an item `2024-01-15-10` and
  6,000 items after it does the same. Way round: undo, and paste in the raw view.
- **F4. New: the user is not told.** Wrapped rows, literal Markdown and text-only HTML give no message (checked for each). The
  result is visible and can be undone, but in a long paste it is easily missed.
- **F5. New: the text-only form can lose text.** The words `<style` or `<script` in a comment or an attribute make `textOnly`
  (line 111) skip all that follows: `'<b>'.repeat(300) + 'BEFORE<!-- <style --><p>AFTER</p>' + ' '.repeat(2100)` gives only `BEFORE`; the old
  code gives both. It needs HTML that is both unreadable and odd, so it is unlikely; but "only its text is inserted" is not
  always true.
- **F6. New: loose rows after a comment, `<link>` or `<o:p>` are no table.** `<link rel=x><tr><td>a</td><td>b</td></tr>`
  gives the text `ab`; the old code gave a table. A `<meta>` or `<style>` before the rows works. No program is known to write this.

### Old and new cleaning compared

- 64 written inputs, each in an empty document, in text and in a list item (192 comparisons): Word paragraphs, lists, tables,
  pictures, footnotes and tracked changes, with both forms of conditional comments and `<o:p>`; Outlook lists; Google Docs;
  Excel; web and GitHub pages; code blocks with escaped HTML; runs of 150 to 350 siblings. 12 differ, from 4 inputs: F6 (3), and
  `<!--[if !IE]><!-->x<!--<![endif]-->`, whose content was lost and is now kept, as browsers do.
- 2,000 random pieces of HTML with the same constructs, in the same three places: **no text lost or added** in any, white space apart. The other
  differences seen are styles on `<o:p>` now honoured, as on other elements; white space beside removed elements; a second line
  break at the start of a `<pre>`, now kept; and the place of a table inside a list paragraph.
- An earlier random set, with stray `<tr>` and `<td>` outside tables, did lose a word in some (`<tr>` holding a list paragraph
  outside any cell). That is not HTML a program writes.

The Word, Excel and Google Docs inputs were written by hand after the forms those programs use, not copied from them.

### The bounds and real documents

- Word: 20,000 formatted paragraphs (1.9 MB) and 3,000 list paragraphs keep their formatting. Nothing realistic reached 256
  levels or 5,000 added elements: each tag in the HTML allows for one element.
- Excel: 5,000 x 20 full cells, and 1,000 rows x 20 with every empty cell written, keep their grid. **A sparse range can hit the
  bound if Excel writes a run of empty cells as one cell with `colspan`** (`mso-ignore:colspan`; from memory, not checked
  against Excel): 1,000 rows of 2 values under 20 headings become 1002 x 10, so the headings 11 to 20 become a row of data. 550
  rows stay 20 wide. All text stays, in order. Cells after a `colspan` were already in the wrong column in rc.13.
- Text that appears in the text-only form (from a comment or an attribute with `>`) stays text: escaped tags in it do not
  become elements. Such text can hold something the user did not see on the page, such as a part of a link. Small risk; F4's
  message would cover it.

### Security

- Paste: six forms (short, long, text-only, with a forged mark, and others) of scripts, event handlers, frames, objects, media, SVG,
  `@import`, `<base>`, refresh and `javascript:` links, against a local server, with the page's network log on. Nothing ran, nothing was
  requested, no `javascript:` link stayed. `<base>` in the inert document is reported by the CSP and blocked; harmless.
- Copy: the handler, with its clipboard call replaced, and the serializer, on a document of hostile raw HTML: nothing ran or loaded.
- The attacks of BUG-012 still fail (above). Hangs were tried with about 30 more inputs around the bounds: attributes, templates, `<select>`,
  SVG, `<plaintext>`, `<frameset>`, `<noscript>`, 240 nested quotes 300 times, nested tables, lists. Only F1 and F2 were found.
  200,000 empty rows (800 KB) take 9 s, without padding.

### Refused transactions (R2)

`refused` acts only on the meta `paste` or on `uiEvent` `drop`. Undo and redo make a transaction with the history's own meta only.
Tested: undo and redo of a paste nested 8 lists deep under 40 quotes, then three of each after a second paste: the same document
each time, no message.

### The two open points

- **(a) Opening a wide table: confirmed. Proposed: minor, a bug of its own.** The 500 x 500 file (4 KB) becomes 250,500 cells. Ready
  after 9.8 to 11.8 s here, against 2.8 s with `--raw`, start included. The window's frame answers Windows all the time and is never
  marked as hung, but the page does not answer until the end. Then typing is normal (45 ms). `--raw` avoids it. The file is not
  changed.
- **(b) Dropped pictures: the code is wrong, but a user can probably not reach it. Proposed: minor.** With a synthetic drop of
  `<p>DROPPED <img src="data:image/png;base64,…" alt="pic"> tail</p>`, the file is saved with `![pic](mdedit-pending:1)`,
  no picture and no message. A later paste settles it: the `data:` picture is then saved; the `file:` one is removed, with the usual
  message. If the app is closed first, the picture is lost. But Tauri's own drop handler is on (the app uses it for files), and wry 0.57.2
  refuses a drag without files (`webview2/drag_drop.rs`; read, not tried with a real drag). If that handler is ever turned
  off, this is data-loss.

### Gates

On `dd48935`, one at a time. None was stopped for low memory.

| Gate | Result |
|---|---|
| `npm test` | 329/329 |
| Runner, suite and holdout | 460/460, must 0/970, should 0/184 |
| run7 | 136/137: cmark-gfm is not installed |
| run11, run16 | 68/68, 127/127 |
| run15, once | 89/89; typing in a 500 KB document p95 48 ms against 50: it passes with almost no margin |

### Not checked

Real Word, Excel, Google Docs and Outlook clipboards; a real drag; the system clipboard; `cargo test` (no Rust file changed), fuzz,
run5, run6, run8, run10, run13 and run14; the release program. R5, R7, R8 and the line numbers' contrast, as agreed.

## Second fix round

Date: 2026-12-27. F1, F2, F3, F5 and F6 of "Review of the fixes", all in commit `c8073d5`. The version stays 0.1.0-rc.14.

- **F1.** The check writes on to the next `<`, so a long text goes in at once, and it empties each text it has read. Cleaning
  2.5, 5 and 10 MB now takes 39, 70 and 130 ms in one `<p>`, and 35, 67 and 134 ms in one `<pre>`. The rest of the time below is
  ProseMirror inserting the text, about 0.5 to 0.7 s for 1 MB. rc.13 was not run here; the first rc.14 build (`46e8601`), which had no
  such check, took 0.25 s for 0.5 MB, the same rate.
- **F2 (a).** The tables of a paste share one allowance: 10,000 empty cells, or as many as they all have. The first tables use it;
  when it is spent, a later uneven table is made narrower, down to one column. No text is lost.
- **F2 (b), F3.** The scan of the text for delimiter rows is gone. The text is parsed, and the empty cells the parser added are
  counted in its result: cells, less one for each `|` and each row. Above the bound the text is inserted literally, as before.
  So blank lines, code blocks and header rows are what the parser says they are. Empty cells that are written do not count. The price: such
  a table is parsed first (500 x 500: 1.5 s in all, 0.04 s of it in the paste event; 0.15 s with the scan).
- **F5.** The text-only form reads comments, quoted attributes, `<style>` and `<script>` as the browser does. Text of comments and
  attributes, which could appear before, no longer does.
- **F6.** White space, comments, `<style>`, `<link>`, `<meta>` and `<o:p>` tags are left out when rows or cells follow them at
  the start of the HTML.

**Not solved.**

- **Many wide tables in one Markdown paste are slow again.** The parser's limit on added cells holds for one table, and all
  tables are parsed before the count. 1, 2 and 4 tables of 500 columns and 500 lines `x` (3 KB each) take 1.2, 2.4 and 4.4 s;
  8 take 11.5 s; 16 (47 KB) had not finished after 25 s. The window answers meanwhile (longest block 1.0 s), and the result is
  literal text. The memory used was not measured and grows with the number of tables. The old scan refused this at once. A cure in the
  page needs a guess from the text again; a limit for the whole parse in Rust would cure it, and BUG-015 with it.
- The count of written cells is an estimate: `|` outside a table counts too. 130,000 of them in a code block before one such table
  (130 KB) let it in as a table of 250,500 cells, in 2.8 s. The text must be as long as what it lets in.
- Loose rows after real content are no table, as in rc.13.

**Tests.** `pastetext.test.ts` has 26 tests (3 more than before); the five for these findings failed on the old code. The F6
test also failed there for rows with nothing before them, in jsdom only: in the browser that case passed. The run7 section
`reviewed` has 33 checks, 11 new. On the old build 8 failed, all of F2, F3, F5 and F6; the two of F1 passed there at 11.0 and 8.6 s, so their
limit is now 5 s.

Times until the page has drawn, in ms, one run each, e2e build; more in `evidence/M19/review2-paste-times-before.txt` and `-after.txt`.

| Paste | Sizes | Before | After |
|---|---|---|---|
| One `<p>` | 2.4, 4.8, 9.5 MB | 3394, 11,368, over 40,000 | 1275, 2267, 4546 |
| One `<pre>` | 2.4, 4.8, 9.5 MB | 4190, 13,226, over 40,000 | 1981, 3869, 6869 |
| Tables of 100 columns, short rows | 30, 60, 120 | 11,725, 14,573, 20,080 | 1211, 1817, 2707 |
| Markdown, U+00A0 after the delimiter row | 250, 500, 1000 | 3171, 9984, 9729 | 504, 1516, 1868 |

| Gate, on `c8073d5` | Result |
|---|---|
| `npm test`; `npm run check` | 332/332; passed |
| Runner, suite and holdout | 460/460, must 0/970, should 0/184 |
| `tauri:build` | built; the release program was not started |
| run7 | **147/148**: cmark-gfm is not installed |
| run11 | 68/68 |

Not rerun: `cargo test` (no Rust file changed), fuzz and the other suites. Left alone: BUG-015, BUG-016, BUG-017, the line numbers' colour.

## Final check

Date: 2026-12-27. By the reviewer, on `4f89dc1` in a fresh e2e build. The app was not changed.

**Verdict: the release build may be made from HEAD.** No finding of severity major or above. F1, F2, F3, F5 and F6 are fixed for
the inputs reported. Three minor points are left (below); none needs to hold the release.

### The reproductions, in the app

| Finding | Result now |
|---|---|
| F1 | 5 MB in one `<p>`: drawn after 2.4 s; in one `<pre>`: 2.0 s. The cleaning is no longer quadratic: 2.5, 5 and 10 MB take 0.19, 0.32 and 0.83 s in a bare editor (10 MB: no answer in 30 s before) |
| F2 (a) | 60 tables, 79 KB: 1.3 s (was about 16 s) |
| F2 (b) | Header of 500, U+00A0, 500 lines: literal text, longest block 0.1 s (was 7 s) |
| F3 | Heading, bold text, 1,500 lines of numbers in a code block: formatted; so is the list with `2024-01-15-10` and 6,000 items |
| F5 | `BEFORE` and `AFTER` are both kept, for the comment and for the attribute |
| F6 | Rows after `<link>`, a conditional comment or `<o:p>` are a table |

Fourteen new inputs around the changed code (unclosed quotes, comments and styles, long white space, many leading comments, 200,000
`<br>`) found no new hang.

### Old and new cleaning compared

Same inputs as before, against rc.13. **Nothing is lost or altered that the round before did not have.**

- Written inputs: 189 of 192 comparisons are the same. The 3 left are the one input whose text is now kept (`<!--[if !IE]><!-->`). The 9 of F6 are gone.
- Random inputs, 6,000 comparisons: no text lost or added, white space apart. The differences in structure (shown up to 700
  characters each) are the same as in the round before, none new.
- Also new: 1,000 random inputs forced into the text-only form have the same text as in rc.13.

### Minor points left

- **G1. New: a paste of many uneven tables can get narrow tables.** The allowance is shared, and the first tables use it up. Smallest
  case found: two tables of 20 headings and 300 rows of 2 cells; the second becomes 302 x 10. A more likely one is a long financial
  report whose tables have a first row of 18 empty cells for the widths and then rows of six cells with `colspan=3`, 24 rows each: 34 tables keep their
  form, the 36th is 9 wide, and with 80 the last is 3 wide, each row in two. That form is from memory, not copied from a real report. rc.13 and
  the round before keep all of them 18 wide. All text stays, in order, but values leave their row, and no message is shown
  (BUG-017). 40 tables of 30 rows with five `colspan` rows each are not touched, nor is a small table after a sheet that just fits.
  Way round: undo, and paste in parts. Possible cure: leave a table alone when it alone needs few empty cells.
- **G2. A Markdown table whose rows leave out many cells still becomes literal text.** Header of 12 columns and 1,500 rows `| x | y |`:
  more than 10,000 cells missing. rc.13 made a table. The same bound as before, and rare: programs write the empty
  cells, and 3,000 rows with them written stay a table, as do 3,000 rows of 2 cells under 6 headings. Also 2,600 lines of text directly
  after a table of 5 columns, without a blank line. No other realistic Markdown tried became literal.
- **G3. New: the text-only form loses text after an unquoted attribute with `="` in its value** (`<a href=u?q="x>`), or after `<!--`
  in a `<textarea>`: the scan takes a quote or a comment where the browser sees none. Only for HTML that is also unreadable; unlikely.

Older, seen on the way: loose rows pasted from HTML are saved correctly, but with the message that some content could not be written
exactly. rc.13 makes the same nodes from them.

### Many wide Markdown tables (BUG-015)

Tables of 500 columns with 500 lines `x`, 3 KB each, pasted right after typing. Another probe ran during the first three, so times are high.

| Tables | Literal text after | Slowest answer of the page | Recovery copy with the typed text | Peak memory of `mdedit.exe` |
|---|---|---|---|---|
| 2 | 1.9 s | 0.3 s | 5.0 s after the paste, the paste having ended | 0.4 GB |
| 4 | 4.3 s; alone 5.6 s | 0.6 s; 0.8 s | 3.0 s, during the wait | 0.9 GB |
| 8 | 10.2 s | 1.2 s | 3.0 s, during the wait | **1.8 GB** |

So the window keeps answering and the typed text is safe after 3 s, as claimed. The memory is given back (11 MB six seconds after 4
tables). **It grows by about 220 MB for each 3 KB table**: 16 would need about 3.5 GB, and a paste of 100 KB more than an 8 GB
computer has. That was not tried; the program may then end, with the recovery copy as the way back. rc.13 also parses first (read). It
needs crafted text, so minor stays right, but BUG-015 should name the memory: it is a better reason for a limit in Rust
than the time.

### Gates, one at a time

| Gate | Result |
|---|---|
| `npm test` | 332/332 |
| run16 | 127/127 |
| `e2e/withheld16.mjs` | **101/102**: the section `fresh` did not start (no connection to the WebDriver, a known fault of the test computer); that section alone, run again: 6/6. Together all 107 checks passed |

### Not checked

Real clipboards of Word, Excel or a browser; the system clipboard; a real drag; more than 8 wide tables; the runner, run7, run11, run15,
the other suites, `cargo test` and fuzz (the coordinator runs them); the release program. BUG-014 to BUG-017 stay open as agreed.

## After the final check

Dates: 2026-12-28 and 29. By the coordinator, each change approved by the independent reviewer.

| Commit | What |
|---|---|
| `17d90fa` | The user's decision on §3.5: the numbers keep the light grey. run10's contrast rule leaves out the raw view's line numbers and nothing else |
| `ca8a87f` | CR-013 (V-2 v0.17): the edge line stands 3 px from the text instead of 12 |
| `af24892` | BUG-018: the raw view's caret was black in the dark theme (contrast 1.1); it now has the text's colour |

- **CR-013.** The text's left edge stays; the line and the numbers moved 9 px to the right. The reviewer measured
  2.2 to 3.7 px between line and text (themes, zoom 50 to 300 %, display scales, 123,456 lines, an
  empty document). run16 now allows at most 5 px; with the old gap put back in the running page, 18 of 35
  checks fail.
- **BUG-018** was found in the review of CR-013. run16 checks the painted caret in the light, dark and (emulated)
  contrast themes. The first version of this check could lose the window's focus and then failed for the wrong
  reason ("no caret"); the focus is now emulated. With the old black put back in the running page, only
  the dark theme's check fails (`rgb(0, 0, 0)` on `rgb(13, 17, 23)`, 1.11). Picture:
  `evidence/M19/bug018-caret-dark.png`.

### Gates

"After CR-013" is `17d90fa`; "after BUG-018" is `af24892`. BUG-018 changes one colour, so only the suites it can touch ran again.

| Gate | After CR-013 | After BUG-018 |
|---|---|---|
| `npm test`, `npm run check` | 332/332, clean | 332/332, clean |
| Runner; fuzz seeds 1–3 | passed; 1, 0, 2 known fidelity warnings | not run again |
| `cargo test --workspace` | 243 passed, 2 ignored | not run again |
| run16 | 127/127 | 131/131 |
| run10 | 136/136 | 135/136, then 136/136 |
| run13, run14 | 47/47, 137/137 | 47/47, 137/137 |
| run, run5, run6, run9, run11, run12, run15 | all passed (run5 218, run6 186, run9 52, run11 68, run12 32, run15 89) | not run again |
| run7 | 147/148: cmark-gfm is not installed (opt-in) | not run again |
| run8 | in two parts, no failure: stopped for low memory in its seventh section, the last two sections then 11/11 | not run again |
| `e2e/withheld16.mjs` | 107/107 | not run again |

Checks that failed once and passed when repeated: run16 126/127 (a line number "not painted"), run6 185/186
(Ctrl+Shift+S), run10 135/136 (one control of the Settings dialog without a focus outline). None came back; the
causes were not found. The runs share the PC's screen and focus with other programs.

### Not checked

A real Windows contrast theme and real display scaling (both emulated), right-to-left text, a real drag of text over the raw view.
