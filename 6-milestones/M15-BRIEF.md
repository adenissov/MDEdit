# Milestone brief — M15, a `<details>` section folds like GitHub's

M15 follows `6-milestones/BRIEF.md` (milestones 4–10), the rules added in `6-milestones/M11-BRIEF.md`
§3, and `6-milestones/M13-BRIEF.md` §3, with the changes below. Where they differ, this brief wins.

## 1. What changed since M14

- Requirements are **v0.13**: MD-4 adds the `<details>` section (BUG-008). Read "Changes in v0.13".
  The test contract is unchanged (v1.6): the formatted view's rendering is not in the contract, and
  the bytes of the file never change by folding.
- The version is `0.1.0-rc.8`. M15 ends with a release build made by the coordinator, so the last
  **code** commit of the batch sets the version to `0.1.0-rc.9` in every place, as `26b4e01` did.
  Review fixes come before it, or the version commit is made again after them.
- The tracker item: `7-changes/BUG-008.md`. Read it in full: it has the reproduction, the cause
  (`ui/src/pm/nodeviews/index.ts:182-185`, each HTML block sanitized and rendered alone; an empty
  render shows the `md-html-chip`) and the user's decision (B).
- Four small items from the M14 re-review, in `6-milestones/M14-REPORT.md` §10: L4, N4, N5, N6.

## 2. The items

### 2.1 BUG-008 (MD-4 v0.13): `<details>` … `</details>` folds in the formatted view

- **Today:** the `<details>` block (with its `<summary>`) and the `</details>` block are two HTML
  blocks with Markdown blocks between them. The first renders as a `<details>` holding only its
  summary; the second renders to nothing and shows its source as a chip. Nothing folds.
- **Wanted (MD-4):** the opening block, the Markdown blocks between, and the matching closing block
  are shown as one section, as on github.com:
  - folded by default, showing only the summary (a `<details open>` starts open, as on GitHub);
  - a click on the summary opens and closes it; by keyboard too (UI-4, NF-5: the summary is
    focusable, Enter/Space toggle, the open/closed state is exposed to screen readers);
  - while open, the content is ordinary formatted-view content: editable, selectable, with spell
    check, the selection layer of M13, and the find highlights;
  - Find (and Find Next/Previous, the count, Replace) opens a folded section to show a match in it,
    in both directions and across the wrap;
  - folding changes only the display: the file's bytes, undo history, the dirty flag, save, the raw
    view and the round trip (B-clauses of the contract) do not change; a fold is not an edit and is
    not undone by Ctrl+Z.
- **Matching:** nested `<details>` pair as HTML does (inner closes first). A `<details>` without a
  closing block, or a stray `</details>`, behaves as close to GitHub as is reasonable; find out what
  GitHub shows (from its documentation or the HTML spec; web queries generic, never with the user's
  text) and record it. The same block holding both `<details>` and `</details>` (already one
  HTML block today) must keep working and fold too. `<div>` wrappers are **not** part of it.
- **The closing block** is not shown as a chip when it is part of a matched section. A truly empty
  HTML block that is not part of a section keeps today's chip.
- **Editing at the edges** (the risks in BUG-008):
  - The caret and arrow keys must not land inside a folded section's hidden content; Up/Down move
    over a folded section.
  - Typing, Enter, Backspace and Delete right before, after, and at the start and end of an open
    section's content behave like other blocks. Deleting the whole section, or one of its two HTML
    blocks, works and leaves a consistent document (the other tag shows again as today).
  - Editing the opening or closing HTML block as source (MD-4, as today) still works; when the edit
    breaks the pair, the section becomes ordinary blocks again, and when it makes a pair, it folds.
  - Ctrl+A, copy and cut over a folded section include its hidden content (it is part of the
    document); paste into an open section works.
  - Typing into a section must stay within F-10's typing target.
- **Elsewhere:** check that HTML export and print show the section as GitHub does (BUG-008 says
  "not yet checked"); fix only if they are wrong. The raw view is unchanged.
- **Security:** the summary and the tags are sanitized as before. Nothing in the file is built as
  HTML without the existing sanitizer, and no new attribute (for example `onclick`, `ontoggle`)
  becomes live. The section is built from the parsed blocks, not from re-joined source strings
  handed to `innerHTML`.

### 2.2 The M14 re-review items (CR-009 follow-ups)

- **L4:** add a margin to the size limit so that typing back and forth at the limit does not switch
  colours at each crossing (for example, colours again only below about 95% of the limit).
- **N4:** the long-line check also covers the line where a change starts.
- **N5:** decide one rule for re-reading the first line on a large edit, and make code and report
  agree (M14 decision 4).
- **N6:** record it in the report, or fix it cheaply.

## 3. Tests, failing first

- Unit tests for the matching (pairs, nested, unclosed, stray close, one-block pair, `open`).
- An e2e suite `e2e/run15.mjs`, listed in `all.mjs`. It opens a made-up file with the example of
  BUG-008 and checks:
  - no `</details>` text or chip shows;
  - the content is hidden until the summary is clicked or toggled by keyboard, then visible and
    editable;
  - the saved bytes equal the opened bytes after folding and unfolding;
  - Ctrl+Z does not fold;
  - Find opens the section, in both directions;
  - arrow keys skip a folded section;
  - Ctrl+A and copy include the hidden content;
  - nested and `open` cases;
  - typing latency inside an open section.
- For 2.2, extend run14 (and the unit tests) for L4 and N4.
- Run the suites you touch: run7 (HTML blocks), run8 (export, print), run13 (find, selection),
  run14, run15, the unit tests and the runner.

## 4. Rules

As M13-BRIEF §3. In short:
- Commits by `MDEdit <noreply@mdedit.invalid>` with `TZ=UTC`, ending with the single
  `Co-Authored-By` line. No session links.
- No clock times (also not as epoch or hex values), paths, account or machine names, or emails in
  anything committed.
- Stage by path; never stage `3-tests/` or `7-changes/`. Never push.
- Made-up files only. Never change this computer's theme, registry, input language, clipboard
  (other than as the e2e harness already does under its flag) or file associations.
- Run only the suites you touch; report a run killed for low memory instead of retrying.
- Do not kill an MDEdit that is running from `mdedit/target/release/`.
- If the item seems to need a change of the requirements, the test contract, the runner or the
  driver, stop and ask.

## 5. Output

`6-milestones/M15-REPORT.md`, in the form of BRIEF.md §7. It has:
- what was done, the tests, the evidence;
- what GitHub shows for the unclosed, stray and nested cases, and what MDEdit now shows;
- the typing latency inside a section;
- the decisions you made, and the known gaps;
- the gates.
