# M11 report — the first change batch

Brief: `M11-BRIEF.md` on top of `BRIEF.md`. Requirements v0.6, test contract v1.4.
Commits (in order): `a77bc5c` CR-001 + BUG-005, `1149b0f` CR-002, `d7284eb` BUG-001, `5b75047` BUG-003,
`bdca3c8` CR-003, `77ea883` BUG-002, `9730ad6` version 0.1.0-rc.3, then this report. Dates are UTC.

## 1. Done, per item

### CR-001 + BUG-005 — build identity, no build-machine path in the exe (UI-9) — `a77bc5c`

- **Help > About** shows `MDEdit 0.1.0-rc.3 (1a2b3c4)`; `+` after the ID when the files of `mdedit/`
  differ from the commit; `unknown` when git is not there (the build still succeeds).
  `src-tauri/src/buildid.rs` holds the rule; `build.rs` sets `MDEDIT_COMMIT` (taken from the build
  scripts, checked to be only a label, or asked from git for a plain `cargo build`); `session_init`
  passes it to the page (`info.commit`).
- **Paths:** `ui/scripts/tauri.mjs` (used by `npm run tauri:build` and `e2e/build.mjs`) maps the user
  profile, Cargo's home, rustup's home and the repository to `/home`, `/cargo`, `/rustup`, `/src` with
  `--remap-path-prefix`. The flags are read from the environment at build time and passed to Cargo on
  the command line (`--config target.'cfg(…)'.rustflags=[…]`, which Cargo joins with the static-CRT
  flag of `.cargo/config.toml`), so no path is written into the repository.
- **Check script** `ui/scripts/check-exe.mjs <exe>…`: searches the file for the user profile folder,
  account name, computer name, repository folder and Cargo home (and rustup's when set), read from the
  environment when it runs, in ASCII/UTF-8 and UTF-16LE, ignoring case, with `\`, `/` and doubled `\\`.
  Prints counts by kind only, never the strings; exit 1 when anything is found. The build runs it on the
  exe it made and fails on a find. `mdedit/README.md` (Building) describes both.
- **Evidence:** the rc.2 release exe: `FAILED, 1896 found (user profile folder: 632, account name: 632,
  Cargo home folder: 632)`; the old e2e exe 2361. Every exe built in M11: `nothing of this computer
  found (5 kinds searched)`. Final exe: §3.
- **Tests:** `buildid` unit tests (label rules; only a label passes the environment; the app was built
  with a label); `ui/src/about.test.ts`; `ui/src/checkexe.test.ts` (made-up names: none found, a Cargo
  path in other case and with `/`, UTF-16 and `\\`, needles from the environment); e2e `run6` settings
  section checks the About dialog text against `MDEdit <version> (<id>[+])`.

### CR-002 — app icons from `MDEdit-logo.png` (W-6) — `1149b0f`

- `icon.ico` (16, 24, 32, 48, 64, 128, 256 px, PNG entries, as before 7 sizes), `icon.png` (512),
  `32x32.png`, `128x128.png`, `128x128@2x.png`: each scaled from the 1024-px logo (Tauri's `icon`
  command into a scratch folder; the .ico assembled from its sizes). The files hold only IHDR, IDAT, IEND.
- **Test** `ui/src/icons.test.ts`: decodes every icon, checks sizes, no metadata chunks, and that the
  mean colour and covered area match the logo (the old icons fail: channel R 91 against 133).
- **The exe carries the new icon:** every PNG entry of the new `icon.ico` is found byte for byte in
  the built exe, none of the old one's (checked on the e2e exe and on the final exe, §3).
- **16 / 32 px by eye** (`evidence/M11/cr002-icon-16-32-px.png`, enlarged without smoothing): at
  **32 px** the `#` is readable. At **16 px** it is a soft white blob on light blue: you can tell
  there is a `#` if you know it, but it is not crisp (the strokes are about one pixel, the page is
  light, so the contrast is low). Not redrawn (brief); a question for the user (§8).
- **`icon.svg` left as it is.** It does **not** show the same picture: the same idea (a page with a
  folded corner and a `#`), but a narrower page with wide margins, a darker and more saturated blue
  gradient, and a different fold (`evidence/M11/cr002-icon-svg-rendered.png` against
  `MDEdit-logo.png`). It also declares a C2PA namespace in its root element (provenance metadata).
  The build does not use it. A question for the user (§8).

### BUG-001 — find scrolls in the formatted view while the find bar has the focus — `d7284eb`

- **Cause (as triage said):** ProseMirror's `scrollIntoView` starts from the node that holds the
  browser's selection; with the focus in the find bar it is not in the editor, and ProseMirror then
  does not scroll at all. **Fix:** the find bar's `select` also calls `AppEditor.revealRange`, which
  scrolls the document's pane (`pmHost`): a match off screen comes to a third of the pane's height
  (as VS Code does), measured again over a few frames because of `content-visibility`; a match on
  screen does not move. Next, Previous, Enter, Shift+Enter, F3, Shift+F3 and Replace all go through it.
- **Found with it:** F3 / Shift+F3 in the find bar moved **two** matches (the window's key handler and
  the bar's both stepped), in both views. The bar no longer handles F3.
- **Test (first):** `e2e/changes.mjs` section `find`, suite `e2e/run11.mjs` (new, also in `all.mjs`):
  300 made-up paragraphs, three far-apart matches; for Enter, Enter, Shift+Enter, F3, Shift+F3, Next
  and Previous buttons, Next, the wrap to the first, and Replace, in both views: the count, the match
  selected, inside the visible part of the pane, the pane scrolled, the focus still in the bar.
  **Before the fix:** every formatted-view step failed (scroll stayed 0), and F3 skipped a match in
  both views. After: all pass. Screenshot `evidence/M11/bug001-find-formatted.png`.

### BUG-003 — Save leaves the scroll position alone — `5b75047`

- **The jump (cause confirmed):** a command chosen in the menu bar gives the focus back to the
  document, and focusing the formatted view (or CodeMirror's content) scrolled the caret into view.
  The raw view had it too (File > Save in raw view jumped as well). The menu bar, the menus and the
  find bar now give the focus back with `preventScroll`.
- **The 8 px shift:** it comes from the save. After a save the rebase gives every block a new sid;
  ProseMirror draws those blocks anew, and with `content-visibility: auto` a new block that is off
  screen has the estimated height (`contain-intrinsic-size: auto 1.5em`) instead of its remembered one,
  so the text moved. The editor now keeps the block at the top of the pane at its place across the
  rebase and the frames after it (`topOfPane` / `keepTopOfPane`, a flag `rebasing` on the controller).
  `scrollTop` itself can differ by those pixels afterwards; what is on screen does not move.
- **Found with it:** the formatted view is made non-editable while a save runs (`exclusive`), which
  takes the focus from it: after **Ctrl+S the keys went nowhere** until a click (activeElement was the
  body). The focus now comes back (without a scroll) when the save ends.
- **Test (first):** section `save` (run11): 200 made-up paragraphs; both views; File > Save by mouse,
  by keyboard (Alt, F, S) and Ctrl+S; caret off screen (pane scrolled away) and caret on screen: the
  same text at the same height at the top of the pane; typing after the save lands in the document.
  **Before:** the menu saves jumped to the caret in both views (scroll 900 → 5763 formatted,
  900 → 6019 raw), and Ctrl+S moved the text by 8 px. After: all pass.

### CR-003 — Save button with a diskette; icons in the menus (UI-2 v0.6) — `bdca3c8`

- Toolbar: **Save** at the left end, then a separator, then the heading list. The diskette is drawn
  for MDEdit on the 16-px grid in `currentColor` (body with a cut corner, shutter with a window,
  label), like the other icons, so it follows the theme and the contrast themes. Tooltip
  "Save (Ctrl+S)". Disabled while the document has no unsaved changes; it follows the dirty flag
  (the controller's `onDirty` now refreshes the shell, so a save disables it again). The arrow keys of
  the toolbar skip a disabled button (it cannot take the focus).
- Menus: an icon column between the check column and the label in every menu item; items with a
  toolbar button show that icon (File > Save the diskette; Format: Bold, Italic, Strikethrough,
  Underline, Quote, Inline Code, the three lists; Insert: Link, Table, Image); the others keep an
  empty column, so labels line up. Icons moved to `shell/icons.ts`.
- **Tests:** `ui/src/toolbar.test.ts` (order — Save before the heading list and GitHub's order after
  it —, tooltip and name, disabled while clean, every icon belongs to a menu command, the icon
  column). e2e section `savebutton` (run11): place, tooltip, disabled → enabled after an edit, a
  click saves and keeps the scroll position, File and Format menus show the icons with the labels
  lined up, the diskette drawn in the toolbar's text colour in the light and the dark theme. The
  shell suites that walk the toolbar and menus pass unchanged: run6 (185 checks: every command by
  keyboard, themes, settings), run10 (136: toolbar arrows, axe on every state, contrast themes). They
  check the toolbar by property (names, icon colours, arrows), not by a fixed list, so none needed a
  change; the fixed list is now in `toolbar.test.ts`.
  Screenshots `evidence/M11/cr003-*.png`.

### BUG-002 — UTF-8 with stray bytes (F-3, contract v1.4 B9a) — `77ea883`

Started after `3-tests/suite/cases/enc.json` held the 21 v1.4 cases (T-ENC-030…050, `c2c2254`); B9a
re-read with the clarifications of that commit.

- **Core:** `text/decode.rs`: Table 3-7 scan (`well_formed`, `stray_counts`), the B9a step after
  "valid UTF-8" (no BOM, V ≥ 1, I ≤ V), `decode_stray` (each stray byte alone in the stray code page:
  the system ANSI page when single-byte, else windows-1252; WHATWG mapping, so `81` is U+0081),
  `stray_lines`. B9a only on detection: a forced reopen decodes as named. `Decoded` and `Session` get
  `stray` / `stray_cp`; `Session::convert_to_utf8` (writes nothing; sets `convert_pending`).
  Save (`session.rs`, `text/encode.rs::encode_keeping_stray`): unedited → original bytes; otherwise
  unchanged lines keep their bytes, changed lines UTF-8, lines cut after LF, the result checked to read
  back as the text; never `needs-encoding-choice` / `needs-lossy-confirm`. Save As / Save with Encoding
  (UTF-8 included) and the save after Convert write the whole text as shown. After a commit the stray
  count follows the bytes on disk.
- **App:** `file_meta` has `stray`, `strayLines` (first ten), `strayEncoding`; command
  `doc_convert_utf8`; the info bar "This file is UTF-8, but N characters (lines …) are in another
  encoding (windows-1252)." with **Convert to UTF-8** (marks the document changed) and **Keep as is**
  (only closes the bar); also shown after a reload from disk. The status bar shows UTF-8.
- **The "Save as UTF-8" trap** of the item (a one-click switch that writes the garbled text) does not
  happen for detected files: they open as UTF-8, so typing Ω saves without a question (T-ENC-045, e2e).
  *Corrected after the review:* the claim that "nothing garbled is ever written" was too strong. Two
  gaps were found: a Save As to another file with the encoding unchanged copied the stray bytes (fixed,
  §9 item 1), and a **kept-bytes save can produce a file that no longer reads as UTF-8 / B9a** (the
  reviewer's HIGH finding, **open**, §9).
  **Forced windows-1252** (Reopen with Encoding > windows-1252 on such a file): B9a does not apply
  (detection only), the file is shown as windows-1252 — the correct UTF-8 characters garbled
  (`â€“`), as the user asked for — and everything behaves as before v1.4: a plain save keeps untouched
  lines; typing Ω asks "Save as UTF-8?", and that save writes the text **as shown**, garbled characters
  included (T-ENC-049 checks the same for Save As utf-8). That is what B9a's "no save writes a
  character other than the one shown" allows; the bar does not warn. See §8.
- **Runner and driver — exactly the v1.4 additions** (for the reviewer):
  driver `steps.ts` step `convert_to_utf8` → `DocController.convertToUtf8` → `cli-core.ts` →
  emit server command `convert_to_utf8`; the open result's `stray` (emit server). In the runner:
  the reference B9 gets the B9a step (`encoding.rs`: `Detection.stray`, `decode_b9a`), outputs are
  decoded as B9/B9a read on open (`checks.rs`, contract §6 v1.4 "Decoded output"), the replay
  driver reports `stray`; the runner's own tests (`tests/suite.rs`) get the new case counts
  (435 / 896 / 182 with the holdout) and T-ENC-043 in the list of cases whose must checks accept an
  unedited save (its edit is checked at `should` only, like the others there). Properties:
  P-10 and P-11's generators draw again when a single-byte input would be B9a (PROPERTIES.md v1.4).
  Nothing else in the runner changed.
- **Tests:** core unit tests (`encode.rs`: keeping lines, Table 3-7 counts; `tests/core.rs`:
  `b9a_utf8_with_stray_bytes` — open, edit, Ω, unedited, convert, Save As, forced reopen, stray code
  pages). The 21 suite cases: **before** (old core, new driver) 18 of the 44 ENC cases failed
  (33 must failures); after: all pass, holdout included. e2e section `stray` (run11): a made-up file
  like the item's; the bar text and buttons, UTF-8 in the status bar, the characters as meant; Keep as
  is → edit → Ctrl+S: saved without a question, the stray line byte for byte, the edited line UTF-8;
  Convert → title `*`, nothing written → Ctrl+S: the whole file valid UTF-8, `96`/`B7` as
  `E2 80 93`/`C2 B7`. (The e2e section was written with the app code, not run on a build without it;
  the failing-first evidence of this item is the contract run above.) Screenshot
  `evidence/M11/bug002-stray-bar.png`.

### Version — `9730ad6`

`0.1.0-rc.3` in `tauri.conf.json`, `src-tauri/Cargo.toml`, `ui/package.json` (and its lock file),
`Cargo.lock`; the README names it. This report is committed after it (it touches only
`6-milestones/`, which is outside `mdedit/`, so the build of `9730ad6` has the clean ID).
No SHA-256 and no checklist (the coordinator's).

## 2. "Ends with"

M11 ends with the batch's items fixed with their tests and a version for the release build. Every item
has a test that failed before the fix (BUG-002: the contract cases), every gate is green on the
final tree (§3), and `npm run tauri:build` builds `0.1.0-rc.3 (9730ad6)` with the path check passing.

## 3. Gates (final tree, `9730ad6`)

| Gate | Result |
|---|---|
| Runner, suite + holdout + properties | **435 / 435 cases**, must failures **0/896**, should failures **0/182**; P-01…P-14, P-17 ok (64 runs each); P-15, P-16 not implemented (as before) |
| `cargo test --workspace` | all pass (0 failed; 2 ignored as before) |
| `npm test` (ui) | 16 files, **149 tests** pass |
| Fuzz seeds 1–3 | **1 / 0 / 2** failures (488 saves each; 98.8 / 99.4 / 99.0 % at level 0) — identical to the base, known kinds, no crash |
| e2e run11 (new) | **58 / 58** (find 23, save 19, savebutton 7, stray 9) |
| e2e run6 (shell) | **185 / 185** |
| e2e run10 (perf, a11y, keyboard, contrast) | **136 / 136** |
| e2e run5 (files, recovery, encodings) | **218 / 218** |
| `npm run tauri:build` | builds; see below |

Not run by me: run (M4), run7, run8, run9 — the coordinator runs `all.mjs` (brief §3, memory).

**Final exe** (`npm run tauri:build` at `9730ad6`, `target/release/mdedit.exe`, built 13 min 39 s, a full rebuild because the path mapping changes the compiler flags): the build printed `build: commit 9730ad6` (clean: no `+`) and `path check: mdedit.exe: nothing of this computer found (5 kinds searched)`; `node ui/scripts/check-exe.mjs target/release/mdedit.exe` run alone gives the same. The version resource holds `0.1.0-rc.3`. All seven PNG entries of the new `icon.ico` are in the exe byte for byte, none of the old icon's; the icon Windows reads from the exe (ExtractAssociatedIcon, 32 px) shows the new picture. The commit ID itself cannot be found as a plain string in the release exe (the compiler writes a 7-byte constant as immediate stores); the About text was checked on the e2e build by run6 (`bdca3c8+` at that time). The SHA-256 and the checklist are the coordinator's.

Notes on the gates during the batch: between `c2c2254` (the new cases) and `77ea883`, the runner's
`must` gate and three of the runner's own tests (`cargo test`) were red because of the new suite
cases (expected; that is the failing-first state of BUG-002). Items 1–5 did not touch the core.

## 4. Tests added

- Rust: `src-tauri/src/buildid.rs` (3), `mdedit-core` `text/encode.rs` (1, B9a lines and counts),
  `tests/core.rs::b9a_utf8_with_stray_bytes`, runner `encoding.rs` B9a assertions.
- UI (vitest): `about.test.ts`, `checkexe.test.ts`, `icons.test.ts`, `toolbar.test.ts`.
- e2e: `e2e/changes.mjs` + `e2e/run11.mjs` (sections find, save, savebutton, stray), the About check
  in `e2e/shell.mjs`; `all.mjs` lists run11.

## 5. Deviations from the architecture

- None in structure. Additions not yet in `ARCHITECTURE.md`: the build identity and path mapping
  (§12.4 build), `revealRange` / `keepTopOfPane` (§5.3, §6.8), the B9a path in §8.1, the toolbar's
  Save button and menu icons (§11.1, §11.2). Left to the coordinator to fold in.

## 6. Decisions made (for the user to confirm)

1. **What counts as "uncommitted changes"** for the `+`: the files under `mdedit/` (tracked changes and
   untracked files that git does not ignore). Changes in `3-tests/`, `7-changes/` and the documents do
   not make a build `+`: they are not built into the exe, and other people edit them during a batch.
2. **The ID is 7 hex digits** (`git rev-parse --short=7`; git makes it longer only if 7 is ambiguous).
3. **Remapped names:** `/home`, `/cargo`, `/rustup`, `/src`.
4. **Where a found match goes:** a third of the way down the pane when it was off screen (VS Code);
   a match already on screen does not move the page.
5. **"The scroll position is the same"** is checked as the user sees it: the same text at the same height
   at the top of the pane (after a save off-screen blocks may be redrawn with another estimated height,
   so `scrollTop` can differ by a few pixels while nothing visible moves).
6. **F3 in the find bar** now steps once (it stepped twice); **the focus returns to the document after a
   save** (it was lost); both found while testing, fixed with their items.
7. **The Save button is greyed out for a clean document, File > Save and Ctrl+S stay enabled** (as
   Notepad and VS Code: they save anyway). The toolbar's arrow keys skip the disabled button.
8. **Icon sizes:** 7 sizes in the .ico, as before; `32x32.png` and `128x128*.png` regenerated too
   though the build only embeds `icon.ico` and `icon.png`.
9. **The stray bar** lists at most ten line numbers, then `…`; one line says "line 5", several "lines
   3, 7". It says "N characters" also for one.

## 7. Known gaps

- **Recovery after Convert:** a crash after Convert to UTF-8 and before the save restores the text, but
  not the pending conversion: the restored document is saved with the stray bytes kept on unchanged
  lines (nothing is lost; the bar shows again on the next open).
- A stray byte that the system's single-byte code page does not map (a few bytes of windows-874,
  -1253, -1255) is shown as U+FFFD and not reported as lossy; unchanged lines keep the byte. Not covered
  by B9a; no case has it.
- 16 px icon readability (§8).
- The architecture text (§5).

## 8. Blocking issues and open questions

No blocking issue.

Questions for the user:

1. **16 / 32 px icons:** at 32 px the `#` reads; at 16 px it is a soft, low-contrast white blob on
   light blue (`evidence/M11/cr002-icon-16-32-px.png`). Keep it, or have a 16-px variant drawn (bolder
   `#`, darker page) — that would be a redraw, which the brief leaves to you.
2. **`icon.svg`:** it is not the same picture as `MDEdit-logo.png` (narrower page, darker gradient,
   other fold; and a C2PA namespace in its root). The build does not use it. Remove it, or keep it as
   an earlier design?
3. (From BUG-002) on a file the user reopens as **windows-1252** on purpose, "Save as UTF-8" still writes
   the garbled characters as shown, without a warning (B9a: detection only). Add a warning there?

## 9. Fixes after the independent review

The review of M11 found the items below; fixed on `main` after `cd5ad04`, one commit each, failing
test first. The version stays 0.1.0-rc.3.

| # | Finding | Commit | Fix and tests |
|---|---|---|---|
| 1 (medium) | Save As to another file with the encoding unchanged kept the stray bytes (the page sends `saveAs` only when the encoding changed) | `dbb6a54` | Decided in the core: for a stray session every save to another file (`otherFile`) and every Save As (`wholeText`, set by the app whenever the file was chosen in the Save As dialog, also for the same file) writes the whole text as shown. Core test (otherFile and wholeText, unedited and edited); e2e `stray`: Save As to another file writes valid UTF-8 (failed before: 96 and B7 copied). |
| 2 (medium) | The exe held the link time (COFF TimeDateStamp and the debug directory's stamps) | `23baae6`, `1000fb5` | Linked with `/Brepro` (`build.rs`). `check-exe.mjs` reads the PE header and fails when a stamp looks like a real time (2000 to tomorrow) unless a REPRO debug entry is there; it prints the stamp values only when a REPRO entry says they are hashes, never on a failure (re-review B, `364e2ad`). The rc.3 exe of `9730ad6`: COFF and debug entries 2, 12, 13 held the link time → FAILED. After /Brepro: a hash in all of them plus a REPRO entry → passes (values in the final build line below). |
| 3 (low) | Gaps of `check-exe.mjs`; RUSTFLAGS drops the mapping | `1000fb5` | Unicode case folding (the file read as UTF-8 and UTF-16LE at both alignments); the profile's 8.3 short name searched when it differs (the first version of the lookup was broken and gave a quoted long path that could never match; fixed in re-review A, `05918be`; on this computer the profile folder has no separate short form, so **5 kinds** are searched); values under 3 characters reported as not searched; `tauri.mjs` refuses to build while `RUSTFLAGS` or `CARGO_ENCODED_RUSTFLAGS` is set, with a message. Unit tests for each. |
| 4 (low) | Save pressed by keyboard: disabled while it held the focus and the roving tab stop | `09c49fd` | The tab stop is kept on an enabled button; a focused toolbar button that becomes disabled gives the focus back to the document (as after Ctrl+S). Unit test; e2e `savebutton` (F6, Home, Enter) failed before (focus on the body, the stop on the disabled Save). |
| 5 (low) | The runner read a non-B9a UTF-8-looking output as lossy UTF-8 | `c61cb3c` | Read with the reference B9 detection (B9a, else the system code page), as §6 v1.4 says. Runner gate unchanged: 435/435, must 0/896, should 0/182, properties ok. |

**The HIGH finding (fixed after the user's decision, §9.3):** a plain save that keeps the
bytes of unchanged lines can leave a file whose counts no longer meet B9a. Example: a file of two lines, line 1 `A — b — c —` in UTF-8 (three `E2 80 94`) and line 2 the bytes
`42 61 64 20 96 96 20 78` ("Bad", a space, two stray bytes `96`, a space, "x"), both ending in `0A`
(V = 3, I = 2). Line 1 rewritten as `café x` (one `C3 A9`) and line 2 kept byte for byte gives
V = 1, I = 2: it reopens as
windows-1252, every correct character garbled. Not implemented. Where the check would go:
`mdedit-core/src/text/encode.rs`, `encode_keeping_stray`, at its end, beside the existing
read-back check (`decode_stray(&out, cp).0 == text`): also require that `out` is still detected as
UTF-8 or B9a (`std::str::from_utf8(&out).is_ok() || is_stray_utf8(&out)`, the latter made `pub(crate)`
in `text/decode.rs`) and decide what to write when it is not (whole-text UTF-8 — which changes the
bytes of unchanged lines, hence the contract change — or a question). `Session::prepare_save` in
`session.rs` (the `stray_cp.is_some()` arm) is where a question would be returned instead.

**Gates after the fixes:** runner 435/435, must 0/896, should 0/182, properties ok; `cargo test
--workspace` all pass; `npm test` 153 tests pass (156 after the re-review fixes); e2e run11 60/60; run10 (a11y, keys, contrast):
128/128; run5 not rerun (finding 1 touches only the Save As path, covered by run11); fuzz seeds 1–3: 1 / 0 / 2, as before. Final `npm run tauri:build` at `09c49fd` (built before a commit-message correction, under its earlier ID; the release build is made again) (version 0.1.0-rc.3, ID without `+`): `nothing of this computer found` (it said 6 kinds; the sixth was the broken short-name needle, re-review A); `no build time in the PE header`, the COFF and debug stamps one hash value `0xe60ccd07` with a REPRO entry; the check run alone gives the same (exit 0). All seven icon entries are in the exe. This exe supersedes the one of `9730ad6` in §3 for the release build.

### 9.1 Fixes after the re-review

| # | Finding | Commit | Fix and tests |
|---|---|---|---|
| A (medium) | The 8.3 short-name lookup gave the long path in stray quotes (Node quoted the inner quotes for cmd), a needle that never matches | `05918be` | cmd gets the command line verbatim (`/s /c "…"`, `windowsVerbatimArguments`); a result is used only if it holds `~` and no `"`. Test runs the real function on a temporary folder with a long name (the volume makes 8.3 names here; failed before). On this computer: **5 kinds searched** (the profile folder has no separate short form). |
| B (medium) | On a failure the check printed the PE stamps, i.e. the time it found | `364e2ad` | `peReport`: a failure names no value; the stamps are printed only with a REPRO entry (hashes). README updated (also: a value under 3 characters is reported as not searched and does not fail the check). Test: a failing header's line holds no stamp in hex or decimal (failed before). |

Gates touched: `npm test` 156 tests pass. The check run on the existing release exe (built from the
code of `09c49fd`, before these two commits, which change only the check script and its tests):
`nothing of this computer found (5 kinds searched)`; `no build time in the PE header (linked
reproducibly; hashes: COFF 0xe60ccd07, debug 2, 12, 13, 16 the same)`; exit 0. Not rebuilt (the
coordinator makes the release build).

### 9.2 The small icon sizes drawn on the pixel grid (the user's decision)

The user decided on question 1 of §8: "Draw a bolder 16 version". Scaled from the logo, 20 and 24 px
(the sizes Windows uses at 125 % and 150 %) were as soft as 16 px, so all three are now drawn on the
pixel grid; 32 px and larger stay scaled from the logo.

- **Drawing:** the logo's page proportions (16 px: a 12-px-wide page; 20: 14; 24: 18), the folded
  top-right corner as a 3, 4 and 5 px triangle in the logo's fold colour, the three other corners half
  covered; every row in the logo's blue, taken from the darker half of its gradient (rows 500 to 1023 of
  the 1024-px picture) so that white reads on it; an upright white `#` on whole pixels, 1-px strokes
  at 16 px, 2-px strokes at 20 and 24 px, centred under the fold like the logo's.
- **Contrast** of the white `#` against the page: about 2.1:1 at the top of the page to 2.95:1 at
  the bottom (the logo's own blue; the `#` sits in the darker part). It reads at 100 % on the light and
  the dark background of the picture below because the strokes are whole white pixels. A darker blue
  than the logo's would raise it, but that is a change of the logo's colour (for the user).
- **Files:** sources `mdedit/src-tauri/icons/src/16.png`, `20.png`, `24.png` (image data only) and
  `icons/src/README.md`; `icon.ico` holds 16, 20, 24 (these files byte for byte), 32, 48, 64, 128,
  256. The 20 px entry is new (before, Windows scaled the 24 px one at 125 %).
- **Test:** `ui/src/icons.test.ts`: the sizes; the small entries equal their sources; the sources hold
  only the logo's blues, white and transparency, with the `#` as whole-pixel columns and rows; 32 px
  and up still match the logo. It failed before (no 20 px entry, no sources).
- **Picture:** `evidence/M11/cr002-icon-small-before-after.png` — before and after, 16, 20 and 24 px,
  at 100 %, 200 % and 800 %, on a light and a dark background. The "before" 20 px is the logo scaled to
  20 px (it was not in the .ico).
- **Exe:** a fresh e2e build of `f689f3e` carries all eight entries of the new `icon.ico` byte for byte, the 16, 20 and 24 px ones equal to `icons/src/16.png`, `20.png`, `24.png`; its path check: nothing of this computer found (5 kinds searched), no build time in the PE header (reproducible link).
- `npm test`: 16 files, 157 tests pass. The release exe was not rebuilt (the coordinator's).

### 9.3 The HIGH finding fixed (requirements v0.7 F-3, contract v1.5 B9a exception)

The user decided: fix it silently. Requirements v0.7 and contract v1.5 (`302db12`, clarified in
`42a1ec3`): a plain save of a UTF-8-with-stray-bytes document, encoding unchanged, whose kept-bytes
result would not be detected again by B9 as UTF-8 without BOM or as UTF-8 with stray bytes, writes the
whole text as UTF-8 without BOM, as after Convert to UTF-8; no question; the file is plain UTF-8
afterwards. The "Open — the HIGH finding" paragraph above is therefore closed.

- **Core** (`text/encode.rs`, end of `encode_keeping_stray`): after the read-back check, the bytes
  the save would write are run through B9 detection (`detect`, with the stray code page, which is
  single-byte, so the result is UTF-8 exactly when B9 gives UTF-8 or B9a). Anything other than UTF-8
  without BOM — I > V, V = 0, a BOM at the start (an edit that puts U+FEFF first), UTF-16, the system
  code page — writes the whole text as UTF-8. V and I are counted on those bytes (a stray character
  on an edited line, now UTF-8, counts in V). After the save the written bytes are the file's
  original bytes (B1), and the session's stray count follows them (0 here).
- **App:** after a save whose file has no stray bytes left, the info bar is hidden (Convert, Save As,
  or this case).
- **Tests (failing first):** core `b9a_v15_a_kept_bytes_save_that_would_not_reopen_as_utf8_writes_the_whole_text`:
  the review's example (LF and CRLF), the I = V boundary (kept), V = 0, U+FEFF at the start, the last
  line without a line ending; it failed before (the stray bytes were kept). The independent v1.5
  cases T-ENC-056…064: 6 of them failed on the old core, all pass now. e2e `stray` (run11): a small
  file `A — b` / a stray `96` line; the `—` edited away (V = 0), Ctrl+S: no question, the whole file
  valid UTF-8 (`96` written as `E2 80 93`), the bar gone; reopened: UTF-8, no bar, every character as
  shown. Both checks failed on the build before the fix (the file reopened as windows-1252).
- **Runner:** unchanged except its own tests' case counts (444 / 939 / 183 with the holdout, 357 /
  732 / 159 without).
- **icon.svg** was removed in `302db12` by the user's decision; nothing in `mdedit/` refers to it.

Commit `469d5fc`. Gates: runner (suite + holdout + properties) **444/444**, must failures 0/939, should failures 0/183, properties P-01…P-14 and P-17 ok; `cargo test --workspace` all pass; `npm test` 157 tests pass; fuzz seeds 1–3: 1 / 0 / 2 as before; e2e run11 62/62 on a fresh e2e build (its path check: nothing of this computer found, 5 kinds; no build time in the PE header). The release exe was not rebuilt.
