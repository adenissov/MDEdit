# Milestone brief — M13, the third change batch

M13 follows `6-milestones/BRIEF.md` (milestones 4–10) and the rules added in
`6-milestones/M11-BRIEF.md` §3, with the changes below. Where they differ, this brief wins.

## 1. What changed since M12

- Requirements are **v0.11**: CMD-9 is extended (v0.10, CR-007) and V-9 is new (v0.11, CR-008). Read
  "Changes in v0.10" and "Changes in v0.11". The test contract is unchanged (v1.6); neither item
  touches it.
- The version is `0.1.0-rc.6`. M13 ends with a release build made by the coordinator, so the last
  commit of the batch sets the version to `0.1.0-rc.7` in every place, as in M12 (`6518f5a`).
- The tracker: `7-changes/QUEUE.md` and the item files. Read each item file in full before you
  start on it.

## 2. The items, in this order

Each item: a failing test first, committed with the fix or just before it; one commit per item at
least; the gates of BRIEF.md §3 green after each item.

1. **CR-007** (`7-changes/CR-007.md`; CMD-9 v0.10). Find starts at the caret and wraps.
   - The item file has the coordinator's probe and the cause: the first match after the caret is
     marked current but not visited, so Enter skips it, and from the end it jumps to the top. A
     click in the document while the bar is open does not move the starting point.
   - The code is in `ui/src/shell/findbar.ts`, with its targets in `ui/src/shell/shell.ts`.
   - Behaviour, in both views, for Enter and F3 (next) and Shift+Enter and Shift+F3 (previous), and
     for the buttons:
     - next goes to the first match at or after the caret; previous goes to the last match before
       it;
     - when the selection is exactly a match (for example, the one just found, or text selected
       before Ctrl+F), next goes to the match after it and previous to the one before it;
     - a click or caret move in the document while the bar is open moves the starting point;
     - after the last match, next goes to the first; before the first, previous goes to the last;
     - the count ("n of N") names the match that next or previous selected. While you type, the
       highlighted current match is the first one at or after the caret, and the first Enter
       selects that same match.
   - Replace and Replace All keep their behaviour: Replace replaces the current match and moves to
     the next one after it. Check that this still holds.
   - Tests:
     - unit tests of the find bar's logic, with a stand-in target, covering the cases A to C of the
       item and the rules above;
     - an e2e check in each view, with made-up text, in a new suite `e2e/run13.mjs` listed in
       `all.mjs`: caret in the middle, first Enter selects the first match after the caret; click
       near the top while the bar is open, Enter, then the next match; the wrap at the end;
       Shift+F3 before the first.
2. **CR-008** (`7-changes/CR-008.md`; V-9 v0.11). The selection is painted up to each line's real
   end.
   - **Reproduce first**, in both views, with made-up text: lines of different lengths, some with
     trailing spaces and some with trailing tabs, an empty line, a heading, list items, a quote, a
     code block, a table and an image. Use Ctrl+A, and a drag or Shift+arrow selection across a few
     lines. For each kind of line, record where the painted selection ends today. Use screenshots of
     the made-up document; measuring the pixels is better than describing them.
   - **Raw view:** CodeMirror paints the selection itself (`drawSelection()` in `ui/src/cm/view.ts`)
     and fills every line but the last to the right edge. Make it paint each line up to its text's
     end, trailing whitespace included, plus a one-space-wide mark for a selected line break. Line
     wrapping, if on, applies per visual line. The rule in `cm/view.ts` line 93 sets the colours;
     keep them.
   - **Formatted view:** the selection is WebView2's own. Find what it paints for each kind of block,
     and change it where it goes past V-9. Do not change what is selected, copied or deleted (CMD-10,
     V-4); this is about painting only.
   - **Keep** the selection colours of the light, dark and high-contrast themes (M10). In Windows
     high contrast (forced colours) the selection keeps the system's highlight colour. Test forced
     colours by emulation (CDP), never by changing the Windows theme of this computer.
   - **Performance:** selecting all of a large document (the M10 performance documents) must not
     become noticeably slower. Measure before and after, and put the numbers in the report.
   - **Tests:** an e2e check in `run13.mjs` for each view. It selects all on a made-up document and
     checks, from the painted pixels or the selection layer's rectangles, that no line's selection
     reaches past its text's end by more than one space width (trailing spaces and tabs counted as
     text). It also checks that a selected empty line shows a mark. Unit tests where the logic
     allows them.

## 3. Rules

- As M11-BRIEF §3:
  - Commits as `MDEdit <noreply@mdedit.invalid>` with `TZ=UTC` and one `Co-Authored-By` line.
  - No session links.
  - No clock times, also not as hex or epoch values.
  - No paths, account or machine names.
  - Stage by path; never stage `3-tests/` or `7-changes/`.
  - Never push.
  - The exe path check must stay green.
- E2E tests use made-up files in a temporary folder. Screenshots that stay in the repository show
  only made-up content and no folder of this computer. Do not change this computer's settings:
  theme, clipboard beyond what the suites already do, input language, registry.
- Run only the suites your items touch; the coordinator runs the whole suite at the end. If a run is
  killed for low memory, report it.
- The tracker files are the coordinator's; put findings in the report.
- If an item seems to need a change of the requirements, the test contract, the runner or the
  driver, stop and ask.

## 4. Output

`6-milestones/M13-REPORT.md`, in the form of BRIEF.md §7. It has:
- one section per item: what was done, the tests, the evidence;
- for CR-008, the reproduction record in full, per view and per kind of block, before and after;
- the decisions you made, and the known gaps;
- the gates.
