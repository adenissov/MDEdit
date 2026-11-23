# Milestone brief — M12, the second change batch

M12 follows `6-milestones/BRIEF.md` (milestones 4–10) and the rules added in
`6-milestones/M11-BRIEF.md` §3, with the changes below. Where they differ, this brief wins.

## 1. What changed since M11

- Requirements are **v0.8** (F-1 and UI-9 changed), the test contract is **v1.6** (B19). Read
  "Changes in v0.8" and "Changes in v1.6".
- The version is `0.1.0-rc.3`. M12 ends with a release build made by the coordinator, so the last
  commit of the batch sets the version to `0.1.0-rc.4` (all places, as in M11).
- The tracker: `7-changes/QUEUE.md` and the item files. Read each item file in full before you
  start on it.

## 2. The items, in this order

Each item: a failing test first, committed with the fix or just before it; one commit per item at
least; the gates of BRIEF.md §3 green after each item.

1. **BUG-004** (`7-changes/BUG-004.md`; F-2, W-1). Part 1 only: a file opened by a double-click
   (or `<exe> <file>`) while MDEdit is already running must always open, in a new window in front.
   - **Reproduce first**, with made-up files in a temporary folder: open files into a running
     instance many times in a row (through the same path a double-click takes: a second process
     that hands the file to the first), with the first window idle, busy, with unsaved changes,
     minimised, and right after a start. Record how often it fails and what happens (no window, a
     window behind, a window without content, an error). Find the cause before you change code.
   - If you cannot reproduce it after a serious attempt, say so in the report with what you tried,
     and harden the hand-over where the code shows a race; do not invent a cause.
   - The e2e test opens at least 20 files into a running instance in a row and checks that each
     opens, in front, with its content.
   - The registry and the user's real file associations must not be touched; use the command line
     or a test registration that the suite already cleans up.
   - Part 2 (a faster visible window) is not in M12.
2. **BUG-006** (`7-changes/BUG-006.md`). After every save, the stray-bytes info bar shows the
   count and lines of the bytes just written (hidden at 0). e2e check in run11's `stray` section.
3. **CR-005** (`7-changes/CR-005.md`; UI-9). Help > About shows `Author: Alexander Denissov` on its
   own line directly under the line "A Markdown editor for Windows.", before the WebView2 line.
   Update the About tests. This is the only place the name goes; nothing else personal is added.
4. **CR-004** (`7-changes/CR-004.md`; F-1, B19 v1.6). Start when `3-tests/suite/cases/open.json`
   holds cases with `"provenance"` including `"v1.6"`; if it does not when you get here, stop and
   report. The starting view of an existing file depends on its extension: `.md` and `.markdown`
   (any case) formatted; everything else raw; over 2 MiB and `--raw` raw; untitled formatted.
   Reload, Reopen with Encoding and Save As keep the current view. e2e checks for `.md`,
   `.markdown`, `.MD`, `.txt`, no extension, a large `.md`, and that Ctrl+/ still switches.
   - **Runner/driver:** no change is expected (the `view` field of `detected` exists). If you think
     one is needed, stop and ask.

## 3. Rules

- As M11-BRIEF §3: commits as `MDEdit <noreply@mdedit.invalid>` with `TZ=UTC`, one
  `Co-Authored-By` line, no session links, no clock times (also not as hex or epoch values), no
  paths, account or machine names; stage by path; never stage `3-tests/` or `7-changes/`; never
  push. The exe path check must stay green.
- E2E tests use made-up files in a temporary folder. Run only the suites your items touch; the
  coordinator runs the whole suite at the end. If a run is killed for low memory, report it.
- The tracker files are the coordinator's; put findings in the report.

## 4. Output

`6-milestones/M12-REPORT.md`, in the form of BRIEF.md §7: one section per item (what was done, the
tests, the evidence), BUG-004's reproduction record in full, decisions you made, known gaps, and
the gates.
