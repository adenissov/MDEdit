# M13 report: the third change batch

Brief: `M13-BRIEF.md`, on top of `M11-BRIEF.md` §3 and `BRIEF.md`. Requirements v0.11, test contract
v1.6 (unchanged). Dates are UTC.

Commits, in order:

| Commit | What |
|---|---|
| `a73984e` | CR-007: find starts at the caret and wraps (CMD-9 v0.10) |
| `bae3686` | CR-008: the selection ends at each line's real end (V-9 v0.11) |
| `0af3f63` | Version 0.1.0-rc.7 |

This report is committed after them. It touches only `6-milestones/`, so the build of `0af3f63` keeps
its clean ID.

## 1. Done, per item

### CR-007: find starts at the caret and wraps (CMD-9 v0.10), `a73984e`

**Cause** (as in the item file): when the bar opened, or the word or an option changed, the first
match at or after the caret was marked as the current one but not selected. Enter then moved on from
it, so it was skipped. When it was the last match, Enter jumped to the top. A click while the bar was
open was ignored, because the bar kept its own index of the current match.

**Fix** (`ui/src/shell/findbar.ts`, `ui/src/shell/shell.ts`):
- The bar no longer keeps its own position. The current match always comes from the editor's
  selection:
  - if the selection is exactly a match, that match;
  - otherwise the first match at or after the caret (the selection's start);
  - past the last match, the first.
- **Next** (Enter, F3, the Next button): from a selection that is a match, the match after it;
  otherwise the first match at or after the caret.
- **Previous** (Shift+Enter, Shift+F3, the Previous button): from a selection that is a match, the
  match before it; otherwise the last match that starts before the caret.
- Both ends wrap.
- `FindTarget.caret()` became `selection()`, which returns `from` and `to`, in both views.
- **The count and the highlighted current match follow the caret.** After each refresh in which the
  document did not change but the selection may have, the shell calls the new `FindBar.follow()`. It
  reuses the matches it has; nothing is searched again.
  - So a click in the document while the bar is open moves the starting point, and the count shows
    the match the next Enter will select.
  - While you type, the highlighted match is the first one at or after the caret, and the first Enter
    selects that same match.
- Replace and Replace All are unchanged. Replace replaces the current match and selects the next one
  after it. The unit test and e2e checks below confirm this.

**Tests:**
- **Unit, `ui/src/findbar.test.ts`** (8 tests, with a stand-in target, text `foo a foo b foo c foo d foo`):
  - cases A, B and C of the item;
  - a caret on a match's start, and text selected before Ctrl+F;
  - previous, and its wrap;
  - F3/Shift+F3 (through `step`) and the buttons;
  - a single match, and no match;
  - Replace and Replace All.
  - **It failed first:** 5 of 8 tests failed on the old code, with the item's numbers (A gave
    18, 24, 0, 6; C gave 0).
- **e2e `run13` section `find`** (new suite, listed in `all.mjs`), 18 checks, in each view, with made-up
  text that has five matches:
  - caret in the middle, typing: "3 of 5"; the first Enter selects that match;
  - a real click near the top while the bar is open, then Enter: the first match after the click;
    the count followed the click before the Enter;
  - Enter to the last match, then the wrap to the first;
  - a click after the last match, then F3: the first match;
  - Shift+F3 from before the first match: the last match;
  - the document is unchanged.
  - **It failed first:** on the e2e build that was in `target/e2e` before M13 (built 2026-11-23 from the
    rc.6 code, before M13's first change; its commit ID was not recorded), 8 of 18 checks failed
    (`evidence/M13/cr007-before-run13.txt`); after the fix 18/18 (`cr007-after-run13.txt`).
- **Existing e2e checks changed.** Two existing checks encoded the old skip-the-first behaviour, and I
  changed their expectations (please check):
  - `run6` section `find` (`e2e/shell.mjs`): the first Enter now gives "1 of 2", the next "2 of 2",
    then Shift+Enter gives "1 of 2". Before, the first Enter gave "2 of 2".
  - `run11` section `find`, BUG-001 (`e2e/changes.mjs`): the sequence now starts at "1 of 3", and one
    more step reaches the last match before the wrap.
  - Both pass: run6 `find,keyboard` 128/128, run11 `find` 25/25.

### CR-008: the selection ends at each line's real end (V-9 v0.11), `bae3686`

The reproduction record is in §1.1.

**Raw view** (`ui/src/cm/selection.ts`, new; `ui/src/cm/view.ts`):
- A layer of its own, `lineEndSelection`, built with CodeMirror's `layer` API, paints the selection.
  It is drawn below the text, in the place of CodeMirror's.
- For each document line in the visible part:
  - the selected text, per visual line, up to the text's own end, trailing spaces and tabs included;
  - a mark one character wide (`defaultCharacterWidth`, about 8.4 px) for a selected line break,
    joined to the end of the line's last visual line;
  - on an empty line, the mark alone.
- **Height.** Each rectangle has the full height of its line block, or its band of a wrapped line, so
  adjacent lines leave no stripes.
- **Word wrap** applies per visual line.
- **Performance.**
  - A line that is not wrapped is measured with two `coordsAtPos` calls.
  - A wrapped line is measured with one DOM range.
  - A wrapped line longer than 4,000 characters is measured only around the visible part of the
    pane, because CodeMirror draws such a line whole.
- **CodeMirror's own layer** (`.cm-selectionLayer`, which fills to the right edge) is hidden with
  `display: none`. `drawSelection()` stays: it draws the caret and hides the browser's selection.
- **The colours** are unchanged:
  - the markers keep the class `cm-selectionBackground`, so the rule in `view.ts` (`--cm-selection`)
    still colours them;
  - measured light `rgb(182, 215, 255)` (#b6d7ff) and dark `rgb(38, 79, 120)` (#264f78), the same
    before and after.
- **Forced colours** (emulated by CDP).
  - Before and after, the raw view's selection is the system Highlight, as measured. WebView2
    overrides the browser's own selection, which CodeMirror makes transparent, with Highlight.
  - The background of the selection rectangles is forced away, as CodeMirror's was before.
  - That native selection already ends at each line's end, with a mark for a line break (§1.1). I
    added nothing for forced colours.

**Formatted view: no code change.** WebView2 already paints according to V-9, in every kind of block
(§1.1):
- every text line ends at its text, plus a line-break mark about one space wide;
- a selected empty line in a code block shows that mark;
- an image is painted over itself, plus the line-break mark after it.

So the formatted half of the e2e check passes on the old build as well. It could not fail first; it
guards against a regression.

**Tests:**
- **Unit, `ui/src/selection.test.ts`** (7 tests):
  - `linePieces`, the part of each line a selection covers:
    - select all;
    - a range from the middle of one line to the middle of another;
    - a range that starts at a line's end or ends at a line's start;
    - backwards and multiple ranges;
    - the visible part, including a line cut by it, which gets no line-break mark;
  - `visualLines` (fragments grouped into visual lines, a bigger heading span included);
  - `band` (equal bands of a wrapped line).
- **e2e `run13` section `selection`** (15 checks). It measures the painted pixels:
  - **How.** One screenshot with a collapsed caret at the start, a real Ctrl+A (or a click and
    Shift+Down ×4), a second screenshot. Both are decoded on a canvas in the page.
  - For every visual line of text in its block, the rightmost changed pixel in the line's rows is
    compared with the text's right end, taken from the DOM text rectangles, trailing spaces and tabs
    included.
  - Allowed: one space of the line's font plus 2 px.
  - Empty lines must show a mark between 1 px and one space plus 2 px wide. The document's last line
    has no line break and is not counted.
  - The code block's language label, a widget, is masked out.
  - Where it runs: both views; the top and the end of the document; Ctrl+A and Shift+Down; raw view
    with word wrap on and off; the image; dark theme; forced colours.
  - **It failed first:** every raw-view check failed on the build without CR-008: 5 of 15 checks. That
    exe was built from the CR-007 working tree just before it was committed, so its About shows
    `d631201+`; its app code is that of `a73984e`. The run was made before I excluded the document's
    last line from the empty-line check (it has no line break). The raw checks fail on the lines that
    run past their text anyway (`past`, +326 to +892 px).
  - After: 15/15, and run13 as a whole 33/33 (`evidence/M13/run13-final.txt`).
- **e2e `run13` section `selperf`** (opt-in: `--only selperf`; about 10 minutes): the performance
  measurement below. It also accepts `MDEDIT_E2E_SELPERF_VIEW=cm` to measure one view only.

**Performance** (the M10 performance documents, `corpus/c7`):
- **Ctrl+A**: from the key event to the next frame, three times.
- **Scroll**: 30 steps of 80 % of the pane, two frames each (33 ms is the floor at 60 Hz), with
  everything selected and with nothing selected. Times are the median, with the maximum in brackets.

| Document | View | Ctrl+A before (ms) | Ctrl+A after (ms) | Scroll, all selected, before (ms) | After (ms) | Scroll, nothing selected, after (ms) |
|---|---|---|---|---|---|---|
| prose-500k | raw | 29 / 22 / 24 | 31 / 26 / 24 | 33.3 (44) | 33.3 (43) | 33.3 |
| tables-lists-500k | raw | 32 / 25 / 27 | 41 / 27 / 27 | 33.4 (47) | 37.4 (52) | 33.3 |
| one-paragraph-500k | raw | 24 / 22 / 21 | 27 / 24 / 23 | 33.8 (46) | 35.2 (45) | 33.5 |
| prose-2m | raw | 25 / 27 / 17 | 35 / 26 / 25 | 33.3 (34) | 33.3 (35) | 33.3 |
| prose-500k | formatted | 528 / 457 / 486 | (no change) 618 / 475 / 456 | 99 (141) | 100 (141) | 45 |
| tables-lists-500k | formatted | 1454 / 571 / 570 | (no change) 1211 / 553 / 577 | 162 (191) | 164 (208) | 33 |
| one-paragraph-500k | formatted | 138 / 131 / 118 | (no change) 144 / 101 / 131 | 58 (70) | 62 (74) | 33 |
| prose-2m | formatted | 2740 / 2461 / 2479 | (no change) 2943 / 2441 / 2613 | 439 (496) | 452 (885) | 174 |

Notes on the measurements:
- **Raw view: select all costs a few milliseconds more.** Scrolling with everything selected is at or
  near the 2-frame floor, about 1 frame in 9 slower on the tables document. I judge this not
  noticeable.
- **My first version was slower.** It measured each line twice, one div per line break, and measured
  long wrapped lines whole. Its scroll medians were 51.7 ms (tables) and 58.9 ms (one paragraph). I
  changed it to the version above before committing.
- **The formatted rows** of the "after" columns are from the run of the first version
  (`cr008-selperf-first-version.json`), because the formatted view has no code change. The
  differences are run-to-run noise.
- **Select-all in the formatted view is slow on these documents** (0.5 to 2.7 s; scrolling with
  everything selected 0.1 to 0.45 s per step). That is WebView2's own selection painting, unchanged by
  M13 (§7).
- Evidence: `cr008-selperf-before.json` / `.txt`, `cr008-selperf-first-version.json` (both views),
  `cr008-selperf-after-raw.json` (the committed version, raw view).

#### 1.1 CR-008: the reproduction record

**Setup:**
- The e2e build without the CR-008 change (About: `d631201+`, the app code of `a73984e`), window at its default size (1000 × 700 CSS px, scale
  1).
- A made-up document (`selectionDoc()` in `e2e/changes13.mjs`) holding:
  - a heading, a short line, a longer line;
  - "Three trailing spaces.␣␣␣", "Two trailing tabs.⇥⇥";
  - two list items and a quote;
  - a code block with an empty line, trailing spaces, and a tab at both ends;
  - a table, a made-up 120 × 40 PNG image, one long line that wraps three times, and a last line.
- Selection by Ctrl+A, and by a click at a line start plus Shift+Down ×4.
- Values are "how far the painted selection goes past the line's text end", in CSS px, measured from
  the pixels.
- Screenshots: `evidence/M13/cr008-before-*.png` and `cr008-after-*.png`. Measurements:
  `cr008-before-measurements.json` and `cr008-after-measurements.json`.

**Raw view (CodeMirror):**

| Kind of line | Before | After |
|---|---|---|
| heading `# …` | to the right edge (+690) | +8.1 (line-break mark) |
| short line | right edge (+826) | +8.3 |
| longer line | right edge (+326) | +7.9 |
| line with 3 trailing spaces | right edge (+711); the spaces count as text | +8.4 after the spaces |
| line with 2 trailing tabs | right edge (+720); the tabs count as text | +8.6 after the tabs |
| list items | right edge (+777, +523) | +8.0, +7.8 |
| quote | right edge (+720) | +8.6 |
| code fence, code lines (trailing spaces, tabs) | right edge (+622 … +892) | +7.8 … +8.2 |
| table rows | right edge (+744 … +810) | +7.9 … +8.3 |
| image line `![…](…)` | right edge (+711) | +8.4 |
| long line, wrapped (3 visual lines) | first two visual lines +31 (to the right edge), third to the right edge (+334) | −0.4, −0.4 (each ends at its last character, the space at the wrap), third +8.1 |
| last line (no line break) | right edge (+835) | +8.5 (the line break before the empty last line) |
| empty line | whole width (916 px) | a mark 8.5 px wide |
| word wrap off: every line | right edge, as above | +7.8 … +8.6 |
| Shift+Down ×4 from a line start | full lines to the right edge, the last line's part ends at the caret | full lines end at their text + mark; the last part ends at the caret |
| forced colours (emulated) | Highlight, ends at the text + mark (+7.8 … +9.1), empty lines a mark of 8.5 px | the same |
| colour, light / dark | `rgb(182, 215, 255)` / `rgb(38, 79, 120)` | the same |

**Formatted view (WebView2), before and after alike (no change):**

| Kind of block | Where the painted selection ends |
|---|---|
| heading (h1) | text end +9.7 (the line-break mark, one space of the 32 px heading font) |
| paragraph | text end +4.4 … +5.1 (one space of the body font) |
| "Three trailing spaces." | text end +4.4: the formatted view shows no trailing spaces (Markdown drops them at a paragraph's end), so only the mark |
| "Two trailing tabs." | text end +4.8 (the same) |
| list items | +4.9, +5.0; the bullet is not painted |
| quote | +4.7; the quote's bar is not painted |
| code block lines (trailing spaces, tab at both ends) | +7.5 … +8.4 after the trailing spaces or tab (one monospace space) |
| empty line in a code block | a mark 7.5 px wide |
| code block's language label (a widget at the top right) | painted whole, as a block without text |
| table cells (th, td) | each cell's text end +4.4 … +5.2; the rest of the cell is not painted |
| image | painted over the image (40 … 160 px) plus a 9 px line-break mark after it |
| long line, wrapped | each visual line +4.5 … +5.2 (its last space at the wrap) |
| last line | +0.6 (the end of the selection) |
| Shift+Down ×4 | the selected paragraphs, each to its text end + mark |
| forced colours (emulated) | the same ends, in Highlight `rgb(26, 235, 255)` (emulated dark palette) |
| colour, light / dark | `rgb(51, 103, 209)` / `rgb(3, 55, 163)` (WebView2's own) |

### Version: `0af3f63`

`0.1.0-rc.7` is set in:
- `tauri.conf.json`;
- `src-tauri/Cargo.toml`;
- `ui/package.json` and its lock file;
- `Cargo.lock`.

The README names the version and the M13 report. I did not build the release exe; that is the
coordinator's job.

## 2. "Ends with"

Both items are fixed, each with a test that failed before its fix:
- CR-007: its unit tests and run13 `find`;
- CR-008: run13 `selection`, in the raw view. The formatted view needed no change; its checks guard
  against a regression.

Every gate below is green on the final tree, and the version for the release build is set.

## 3. Gates

| Gate | Result |
|---|---|
| Runner, suite + holdout + properties | **460 / 460 cases**, must failures **0/970**, should failures **0/184**; P-01 … P-14 and P-17 ok (64 runs each); P-15 and P-16 not implemented (as before). Run after CR-007 and after CR-008. |
| `cargo test --workspace` | **235 passed, 0 failed**, 2 ignored (after each item) |
| `npm test` (ui) | **19 files, 176 tests** pass (was 17 files, 161 tests); `npm run check` 0 errors |
| Fuzz seeds 1–3 | **1 / 0 / 2** failures (488 saves each; 98.8 / 99.4 / 99.0 % at level 0), as before (after each item) |
| e2e run13 (new) | **33/33**: find 18, selection 15 (`evidence/M13/run13-final.txt`, build of `bae3686`), and again **33/33** on the e2e build of `0af3f63` (clean ID) |
| e2e run13 `selperf` (opt-in) | 8/8 before the change, 4/4 raw after it (numbers in §1) |
| e2e run6 `find`, `keyboard`, `theme` | 128/128 (find, keyboard, after CR-007); 28/28 (theme, find, after CR-008) |
| e2e run11 `find` | 25/25 |
| e2e run10 `contrast` | 23/23 (after CR-008) |
| e2e run10 `perf` | 9/9 on the build of `0af3f63`. Raw-view typing Event Timing p95: prose 500 KB 32 ms, tables and lists 32 ms, one paragraph 40 ms, prose 2 MB 48 ms. `RESULTS-RC.md` (rc): 48 / 48 / 64 / 48, so no regression. Formatted view: 32 / 32 / 152 / 120 ms, as known (`evidence/M13/run10-perf.txt`) |
| The app builds | `node e2e/build.mjs` (the same `ui/scripts/tauri.mjs` path as `npm run tauri:build`): builds, path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header" |

Notes on these gates:
- **Not run by me:** `npm run tauri:build` (the release exe; the coordinator's job), the rest of run6,
  run10 (`a11y`, `keys`) and run11, and run, run5, run7, run8, run9 and run12. The coordinator runs
  `all.mjs`.
- **run10 `perf`:** the layer does run on every keystroke (it measures the pane even for an empty
  selection, a few calls). Typing latency did not get worse (above).
- **No run was killed for low memory.** About 1.7 GB was free at the start; I ran one heavy job at a
  time.

## 4. Tests added

- **UI:**
  - `ui/src/findbar.test.ts` (CR-007, 8 tests);
  - `ui/src/selection.test.ts` (CR-008, 7 tests).
- **e2e:**
  - `e2e/changes13.mjs` and `e2e/run13.mjs`, with sections `find`, `selection`, and `selperf` (opt-in);
  - `all.mjs` lists run13.
- **Changed:** `e2e/shell.mjs` (run6 `find`) and `e2e/changes.mjs` (run11 `find`). Their expected
  counts follow CMD-9 v0.10.

## 5. Deviations from the architecture

None in structure. These additions are not yet in `ARCHITECTURE.md`; I leave them to the coordinator:
- **§6.8:** the find bar has no position of its own. The current match follows the editor's
  selection, and `FindTarget.selection()` replaces `caret()`.
- **§6.9:** the raw view paints its selection with a layer of its own (`cm/selection.ts`).
  CodeMirror's selection layer is hidden; `drawSelection()` remains for the caret.

## 6. Decisions made (for the user to confirm)

1. **CR-007: a selection that is exactly a match counts as passed.**
   - Next goes to the match after it, and previous to the one before it, as the brief says.
   - While the bar is open with such a selection (for example, a word selected before Ctrl+F), the
     highlighted current match and the count name the selected match itself, not the next one. The
     first Enter then moves on.
   - This is how VS Code behaves. The brief's "the first Enter selects that same match" holds
     whenever the caret is not exactly on a match.
2. **CR-007: a selection that is not a match** (for example, part of a word) searches from its start.
   Next can therefore find a match inside the selection.
3. **CR-007: the count follows the caret.** After a click or an arrow key while the bar is open, the
   count and the highlighted match change before you press Enter. They show what the next Enter will
   select.
4. **CR-008: the line-break mark in the raw view is one monospace character wide** (about 8.4 px at
   100 %), also on heading lines, whose text is 1.15 times larger.
5. **CR-008: the code block's language label** (formatted view) is painted whole when selected, as a
   block without text.
6. **CR-008: forced colours.** The raw view keeps WebView2's own Highlight selection, as before. I
   added no rule of its own for it.

## 7. Known gaps

- **Replace with a replacement that contains the search text** (existing behaviour, not changed by
  CR-007). After Replace, the next match is looked for from one character after the replaced match's
  start. It can therefore be found inside the replacement text.
  - Example: replacing `foo` with `foofoo` in `foo a foo` selects 3..6, inside `foofoo`.
  - I checked this in a throwaway unit test on the current code.
  - The brief asked to keep Replace's behaviour, so I left it. A fix would continue after the end of
    the replacement.
- **Select-all in the formatted view of large documents is slow** (0.5 to 2.7 s; §1). This is
  WebView2's own selection, not changed by M13.
- **Raw view, wrapped lines with mixed font sizes.** A wrapped line's visual lines are taken to have
  equal heights. A heading line that wraps over several lines may show the bands slightly off.
- **Raw view, a wrapped line longer than 4,000 characters** is painted only around the visible part.
  The bands assume the default line height there.
- **Zoom:** the e2e checks run at 100 %. I checked 200 % and 50 % in the raw view with a throwaway
  script. The zoom is WebView2's (the device pixel ratio changes, CodeMirror's scale stays 1), and the
  rectangles sat on their lines (same top and height as the line elements, a wrapped line in two
  bands). This is not kept as a test.
- **The architecture text** (§5).

## 8. Blocking issues

None. Neither item needed a change of the requirements, the test contract, the runner or the driver.
