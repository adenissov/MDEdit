# Milestone brief — M11, the first change batch

M11 is the first batch from the change tracker (`7-changes/`). It follows `6-milestones/BRIEF.md`
(milestones 4–10) with the changes below. Where the two differ, this brief wins.

## 1. What changed since BRIEF.md

- Requirements are **v0.6** (F-3, UI-2, UI-9, W-6 changed or new), the test contract is **v1.4**
  (B9 and the new B9a; step `convert_to_utf8`; `detected.stray`).
- The tracker: `7-changes/README.md` (how items, lanes and batches work), `7-changes/QUEUE.md`, and
  one file per item. Each item file says what was reported, what triage found, and what the user
  decided. Read the item files of this batch in full before you start on each.
- The version is `0.1.0-rc.2`. M11 ends with a release build, made by the coordinator, so the last
  commit of the batch sets the version to `0.1.0-rc.3` (all three places: `src-tauri/tauri.conf.json`,
  `src-tauri/Cargo.toml`, `ui/package.json`, and `Cargo.lock`).

## 2. The items, in this order

Each item: write the failing test first and commit it with the fix (or just before it); one commit
per item at least; the gates of BRIEF.md §3 green after each item.

1. **CR-001 + BUG-005** (`7-changes/CR-001.md`, `7-changes/BUG-005.md`; requirement UI-9).
   - Help > About shows the version and the short commit ID, e.g. `0.1.0-rc.3 (1a2b3c4)`; a build
     from uncommitted changes shows `1a2b3c4+`. If git is not available at build time, the ID is
     `unknown` and the build still succeeds.
   - Nothing else from the build environment goes into the exe. Today the release exe holds the
     Cargo cache path in the build account's user folder (panic locations). Map every build-machine
     path to a neutral one (for example `--remap-path-prefix` for the Cargo home and the repository
     root, set by the build scripts, so a plain build from `mdedit/README.md` gets it too).
   - Add a check script that the release build runs and that can be run alone on any exe: it
     searches the exe for the current user profile path, the account name, the computer name, the
     repository's absolute path and the Cargo home path, read from the environment at run time, in
     ASCII and UTF-16, case-insensitively, and fails with the count found (never print the found
     strings in a log that goes into the repository). Nothing personal is written into the repository.
   - Keep `0.1.0-rc.2` until the last commit of the batch (§1).
2. **CR-002** (`7-changes/CR-002.md`; W-6). Every icon file in `src-tauri/icons/` that the build uses
   is regenerated from `MDEdit-logo.png`. No metadata in the files. Look at the 16 and 32 px sizes
   yourself; if the `#` is not readable, say so in the report, do not redraw the logo. Leave
   `icon.svg` as it is and say in the report whether it shows the same design (the user decides
   whether it stays). Check that the built exe carries the new icon.
3. **BUG-001** (`7-changes/BUG-001.md`). Find Next/Previous, Enter and F3 in the find bar, and
   Replace, scroll the current match into view in the formatted view while the find bar has the
   focus. The item names the cause found at triage. The e2e test checks that the match is inside the
   visible part of the document pane, for Enter, Shift+Enter, F3, Shift+F3, the Next and Previous
   buttons and Replace, in both views, on a document long enough to need scrolling.
4. **BUG-003** (`7-changes/BUG-003.md`). Save from the File menu (and every other command that does
   not move the caret or change the text) leaves the scroll position alone. The e2e test: edit,
   scroll away from the caret, File > Save by mouse and by keyboard (Alt, F, S), and Ctrl+S: the
   scroll position is the same before and after. Find the small 8 px shift of the text on save that
   triage saw too, and fix it if it comes from the save.
5. **CR-003** (`7-changes/CR-003.md`; UI-2). A Save button with a diskette icon at the left end of
   the toolbar, before the Heading dropdown, disabled while the document has no unsaved changes;
   menu items that have a toolbar button show the same icon, File > Save shows the diskette; items
   without an icon keep their labels lined up. The icon is drawn for MDEdit in the style of the
   other toolbar icons (not taken from another product) and follows the theme. Tooltip
   "Save (Ctrl+S)". Update the shell tests that list the toolbar.
6. **BUG-002** (`7-changes/BUG-002.md`; F-3; contract B9a). Start this item only when
   `3-tests/suite/cases/enc.json` holds cases with `"provenance": ["v1.4"]`; if it does not when you
   get here, stop and report. Build B9a in the core (detection, the stray code page, the save rules,
   `convert_to_utf8`), and in the app the info bar: "This file is UTF-8, but N characters (lines …)
   are in another encoding (windows-1252)." with **Convert to UTF-8** and **Keep as is**; the status
   bar shows UTF-8. Keep as is only closes the bar. Convert marks the document changed.
   - **The runner and the driver** may be extended for exactly the v1.4 additions (the `stray` field
     of `detected` and the `convert_to_utf8` step), nothing else; the reviewer checks this. Every
     other rule of BRIEF.md §4 about read-only files stays.
   - The properties' generators (`3-tests/*/PROPERTIES.md`) now exclude B9a inputs for the legacy
     encodings; bring the implemented properties in line.
   - An e2e test: open a file like the one in the item, the bar shows, Keep as is, edit, save (stray
     line byte-exact), and Convert to UTF-8, save (the whole file valid UTF-8).
   - Close the "Save as UTF-8" trap described in the item for detected files; say in the report what
     happens when the user forces windows-1252 with Reopen with Encoding (B9a: detection only).

## 3. Rules added for M11

- **Commits:** author `MDEdit <noreply@mdedit.invalid>` (already configured), made with `TZ=UTC`.
  End each message with exactly one line: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  No session links. No clock times, paths of this computer, account or machine names in anything
  committed; dates are UTC dates. Stage files by path; never stage `3-tests/` or `7-changes/` (other
  people work there during M11). Never push.
- **E2E tests** use made-up files in a temporary folder, never the user's documents. Screenshots that
  go into the repository show only made-up content and no folder of this computer.
- **Memory:** the full e2e suite (`e2e/all.mjs`) is heavy; run the suites your items touch. The
  coordinator runs the whole suite at the end. If a run is killed for low memory, do not restart it
  in a loop; report it.
- The tracker files are the coordinator's: put what you found and decided in the report, not there.

## 4. Output

`6-milestones/M11-REPORT.md`, in the form of BRIEF.md §7, with one section per item (what was done,
the tests, the evidence), plus: the 16/32 px icon check, the `icon.svg` question, the path check's
result on the final exe built with `npm run tauri:build`.
