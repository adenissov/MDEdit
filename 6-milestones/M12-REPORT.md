# M12 report: the second change batch

Brief: `M12-BRIEF.md`, on top of `M11-BRIEF.md` §3 and `BRIEF.md`. Requirements v0.8, test contract
v1.6 (with the clarifications of `459e186`). Dates are UTC.

Commits, in order:

| Commit | What |
|---|---|
| `272169b` | BUG-004 |
| `249f64f` | BUG-006 |
| `bc5fb55` | CR-005 |
| `65bd674` | CR-004 (core, app, e2e) |
| `1d5809a` | CR-004 **driver and emit server** (approved by the coordinator; for the reviewer) |
| `bc33ef9` | **Runner self-tests** for v1.6 (approved by the coordinator; for the reviewer) |
| `6518f5a` | Version 0.1.0-rc.4 |

This report is committed after them. It touches only `6-milestones/`, so the build of `6518f5a` keeps
its clean ID.

## 1. Done, per item

### BUG-004: a file handed over by a double-click opens in a new window in front (F-2, W-1), `272169b`

**The reproduction record** is in §1.1 below.

**Cause.** A document window is created hidden. `window_ready` shows it when its page is ready,
0.8 to 4.4 s after the hand-over. It is shown with a plain `show()` (`ShowWindow(SW_SHOW)`), and
MDEdit never asked for the foreground. The single-instance plugin's second process does call
`AllowSetForegroundWindow` for the first process. But the window came to the front only in the runs
where Windows had already activated it while it was still hidden (the reports show the window as the
foreground window before it was visible). In every other run it was shown behind the window in front
(in real use, Explorer's). It was visible, on the taskbar and complete, which matches the user's
"sometimes it does not open". No run lost a file, showed an error, or showed a window without its
content.

**Fix.**
- `mdedit_platform::windows::bring_to_front` puts the window in front. It first calls
  `SetForegroundWindow`, which works while the right handed over by the second process is still
  valid. If that fails, it tries once more with the window's thread attached to the input of the
  foreground window's thread (`AttachThreadInput`). *Removed after the review (§9, fix 1): when
  Windows refuses, the window now flashes its taskbar button.*
- No input is synthesized. tao's `set_focus`, which `focus()` used before, presses Alt for this,
  and Alt opens the menu bar of the program in front, for example Explorer's.
- A new window calls it on its first show (`window_ready`, not after a page reload).
  `docwin::focus` uses it too (a file that is already open, focused again).
- **The window asked for last stays in front** (`docwin::front`). When a file is handed over while
  another window is still starting, the one that becomes ready later does not cover the newer one.
  In the "right after a start" runs, the first window came up over the handed-over one before this
  rule.
- The e2e build's timing file records how each window got to the front
  (`front-already`, `front-direct`, `front-attached`, `front-failed`, `front-later`).

**Tests.**
- **e2e `run12` section `handover`** (new suite, also in `all.mjs`). `e2e/os-launch.ps1` stands in
  for Explorer: a small window of the script holds the foreground, starts `<exe> <file>` as its child
  (the second process), and then watches **without sending any input**.
- 27 made-up files are opened in a row into a running MDEdit: 6 idle, 6 with unsaved changes in the
  first window, 6 with the first window minimised, 6 with the first page busy for 2.5 s, and 3
  handed over 0.2, 0.6 and 1.2 s after a start.
- Each file must be **the visible foreground window and stay so for 0.6 s** (what the user sees),
  above the launcher's window, with its content and title. The second process must exit with 0.
- The first window keeps its unsaved text.
- Unit test `docwin::front::tests` (which window wins when several are asked for).
- The registry and the file associations are not touched; the command line is used.

**Evidence.**
- Before: `evidence/M12/bug004-before.txt`, the build of `459e186`, one row per file.
- After: **27/27 in front with their content** in each of three runs (`evidence/M12/bug004-after-run12.txt`,
  and the final run in §3). Times to the front were 0.8 to 2.9 s.
- How they got there: 13 to 17 `already` (activated while hidden, as before) and 12 `direct`.
- **The `attached` fallback was never needed in these runs, so the e2e suite does not exercise it.**
  I tried to take the right away from the test (a later `AllowSetForegroundWindow` by the launcher),
  but the windows still came forward directly, so I removed that phase rather than claim it tests
  the fallback (§7).
- Also passing: `run5 --only windows` 10/10 and `run9 --only sequences` 6/6.

#### 1.1 BUG-004: the reproduction record

Setup:
- The e2e build of `459e186`, with made-up files in a temporary folder.
- An e2e instance of its own (`MDEDIT_INSTANCE`), so the user's running MDEdit was never involved.
- The hand-over went through the real path: a second process, the single-instance hand-over, and
  `open_args`.
- The first instance was started through WebDriver, which was also used to read each new window's
  content and title. Each new window was closed again after its check (WM_CLOSE).
- os-launch.ps1, first version: "front" meant the foreground window; visibility was not required.

| State of the first window | Files | New window in front | Window behind the launcher (visible, with content) |
|---|---|---|---|
| idle | 20 | 1 | **19** |
| page busy (2.5 s script) | 8 | 1 | **7** |
| minimised | 8 | 0 | **8** |
| unsaved changes | 8 | 8 | 0 |
| right after a start (0.2 / 0.6 / 1.2 s) | 6 | 6 | 0 |

- **No window at all, no error, no window without content:** none in 50 hand-overs.
- **The second process** exited with 0 after 0.1 to 0.8 s every time.
- **The window appeared** (hidden) 0.12 to 2.1 s after the double-click and **was shown** 0.8 to
  4.4 s after it.
- **Whether it ends up in front depends on whether Windows activates it while it is still hidden.**
  In these runs that happened with unsaved changes and right after a start, and almost never
  otherwise. I did not find what triggers that activation; the fix no longer depends on it.
- **Input:** the user may have used the desktop during the runs; I cannot control that. The test
  sends none.

### BUG-006: the stray-bytes info bar follows the bytes just written, `249f64f`

- After every save, a stray-bytes bar that is still open is shown again with the count and lines
  of the bytes the save wrote. It is hidden when none are left, as before.
- A bar the user closed (Keep as is, or ×) stays closed (decision §6.3).
- **Test:** e2e `run11` section `stray`. The file has stray bytes on lines 5 and 7. Line 7 is
  edited, then Ctrl+S. The bytes on disk must show line 7 as UTF-8 and line 5 kept, and the bar
  must say "1 characters (line 5)" (since §9, fix 4: "1 character (line 5) is"). A bar closed with × must stay closed after the next save.
- **Failing first:** on a build without the fix the bar still said "2 characters (lines 5, 7)".
  After the fix: 16/16.

### CR-005: Help > About names the author (UI-9 v0.8), `bc5fb55`

- `about.text` gets the line `Author: Alexander Denissov`, directly under "A Markdown editor for
  Windows." and before the WebView2 line. Nothing else personal is added; the commit identity
  stays neutral.
- **Tests:**
  - `ui/src/about.test.ts`: the exact lines. It failed on the old text.
  - e2e `run6` (shell) checks the lines of the dialog in the app: **186/186**.

### CR-004: the starting view by extension (F-1 v0.8, contract v1.6 B19), `65bd674`, `1d5809a`, `bc33ef9`

I started after the v1.6 cases were committed (`459e186`) and re-read B19 with its clarifications.

**Core** (`mdedit-core/src/session.rs`):
- `starts_in_raw_view(file_name, len)`: over 2 MiB → raw. Otherwise formatted exactly when the text
  after the last dot is `md` or `markdown`, ignoring case. So `notes.md.txt` is `.txt`, `.md` counts
  as `.md`, and a name without a dot is raw.
- `Session::open_in(bytes, …, raw_view)`. `Session::open` keeps the size-only rule for callers
  without a name (tests).

**App:**
- `DocSession::open_in` with `StartView::Rule { cli }` or `StartView::Keep { raw, cli }`.
- New raw reason `extension` (the large-file bar still shows only for the size).
- `--raw` and over 2 MiB stay raw.
- A name that has no file yet opens by its name too (decision §6.4).
- **Reopen with Encoding keeps the current view:** the page sends `view` with `doc_reopen`.
- **Reload** applies the text in the active view, and **Save As** does not touch the view; both
  already kept it.

**Driver and emit server** (`1d5809a`, approved; please check):
- **Emit server `open`:**
  - The view follows B19 from the name and size.
  - A new optional field `view` opens in that view instead.
  - A raw-view reply also carries `parsed`: the core's parse of the text in a fresh arena. It is
    the `doc` a formatted open of the same text returns, and the session is not changed. It is not
    sent as `doc`, so the view stays raw.
- **Driver:**
  - `reopen_with_encoding` passes the controller's current view. Only that step does; the case's
    initial open and every other open use B19.
  - The `blocks` of a raw-view open come from `parsed` (before: an empty outline).
- **Unit test in the emit server:**
  - names, case, `.md.txt` and no extension;
  - `view` given → kept, not given → B19;
  - an unknown view is refused;
  - a raw open's `parsed` equals the formatted open's `doc` (the same JSON tree, byte-equal when
    serialized alike).

**Runner self-tests** (`bc33ef9`, approved; please check):
- `tests/suite.rs`: the expected counts become 460/970/184, or 370/756/160 without the holdout.
- The replay driver's protocol server now also matches a case by its file name (`doc.md` when
  none). T-OPEN-031…038 differ only in the name, and the server answered with the first case's
  `view`.
- Nothing else in the runner, the evaluator or the cases changed.

**Tests and evidence:**
- **Contract, failing first.** Core of `bc5fb55` with the new driver: 448/460 cases, must failures
  **24/970**. The failing cases were T-OPEN-006, T-OPEN-035…043, holdout T-OPEN-045 and 046, and
  holdout T-TAIL-014 ("type" refused in raw view: the .txt opened formatted and the switch made it
  raw).
- **Contract, after:** 460/460, 0/970, 0/184 (§3).
- Unit tests in the core (`starting_view`) and the app (`the_starting_view_by_extension_and_a_reopen_keeps_the_view`).
- **e2e `run12` section `view`, 24/24:**
  - `.md`, `.markdown`, `.MD` open formatted; `.txt`, `README` and a 2,098,160-byte `.md` open raw
    (the large one with its bar);
  - Ctrl+/ switches both ways with nothing changed;
  - an untitled document starts formatted;
  - a `.txt` switched to formatted stays formatted after Reopen with Encoding, and raw stays raw;
  - Reload from disk and Save As to a `.md` name keep raw.
- I did not run the e2e section on a build without the change; the failing-first evidence is the
  contract run, as for BUG-002 in M11.
- Also passing: `run5 --only enc,large,windows,flow7` 43/43.

### Version: `6518f5a`

`0.1.0-rc.4` in `tauri.conf.json`, `src-tauri/Cargo.toml`, `ui/package.json` and its lock file,
and `Cargo.lock`; the README names it. I did not build the release exe (that is the coordinator's
job).

## 2. "Ends with"

The four items are fixed, each with a test that failed before its fix:
- BUG-004: the reproduction (§1.1);
- BUG-006: the e2e check on a build without the fix;
- CR-005: the unit test;
- CR-004: the contract run.

Every gate below is green on the final tree, and the version for the release build is set.

## 3. Gates (final tree)

| Gate | Result |
|---|---|
| Runner, suite + holdout + properties | **460 / 460 cases**, must failures **0/970**, should failures **0/184**; P-01…P-14 and P-17 ok (64 runs each); P-15 and P-16 not implemented (as before) |
| `cargo test --workspace` | **231 passed, 0 failed**, 2 ignored (as before) |
| `npm test` (ui) | 16 files, **158 tests** pass |
| Fuzz seeds 1–3 | **1 / 0 / 2** failures (488 saves each; 98.8 / 99.4 / 99.0 % at level 0), identical to the base |
| e2e run12 (new) | **32/32** on the e2e build of `6518f5a` (clean ID): handover 8 checks (27 of 27 files in front with their content), view 24 (`evidence/M12/m12-run12-final.txt`) |
| e2e run11 `stray` | 16/16 (also on the build of `6518f5a`) |
| e2e run6 (shell) | 186/186 |
| e2e run5 `windows`, `enc`, `large`, `flow7` | 10/10, 43/43 |
| e2e run9 `sequences` | 6/6 |
| The app builds | `node e2e/build.mjs` (the same `ui/scripts/tauri.mjs` path as `npm run tauri:build`): builds, path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header" |

Notes on these gates:
- **`npm run tauri:build` was not run**, and the release exe was not built (the coordinator's job).
  `target/release/mdedit.exe` was in use by a running MDEdit on this desktop, which I did not
  touch.
- **Not run by me:** run (M4), run7, run8 and run10, and the rest of run5 and run9. The coordinator
  runs `all.mjs`.
- **No run was killed for low memory** (about 1.7 GB free at the start; one heavy job at a time).
- **Gates were red between some commits:** between `459e186` and `bc33ef9`, the must gate and three
  of the runner's own tests were red because of the new v1.6 cases. This is the expected
  failing-first state; `65bd674` alone does not pass them, `1d5809a` and `bc33ef9` do.

## 4. Tests added

- **Rust:**
  - `src-tauri/src/docwin.rs` `front::tests`;
  - `src-tauri/src/session.rs` `the_starting_view_by_extension_and_a_reopen_keeps_the_view`;
  - `mdedit-core` `session.rs` `starting_view`;
  - `mdedit-cli` `server.rs` `open_decides_the_view_by_name_or_keeps_the_view_given`.
- **UI:** `about.test.ts` (author line).
- **e2e:**
  - `e2e/changes12.mjs` and `e2e/run12.mjs` (sections handover and view), `e2e/os-launch.ps1`;
  - `run11` `stray` (BUG-006);
  - `run6` About (CR-005);
  - `all.mjs` lists run12.

## 5. Deviations from the architecture

None in structure. These additions are not yet in `ARCHITECTURE.md`; I leave it to the coordinator
to fold them in:
- §7.6 / §12.3: windows come to the front on their first show, and the last one asked for wins;
- §7.3: `doc_reopen` takes `view`, and `rawReason` can be `extension`;
- §13: the emit server's `view` and `parsed`.

## 6. Decisions made (for the user to confirm)

1. *(Superseded by §9, fix 1: no fallback; the taskbar button flashes.)* **BUG-004 fallback.** When Windows no longer allows the window to come to the front, MDEdit uses
   `AttachThreadInput` once. It does not press Alt (tao's way, which opens the menu bar of the
   program in front). If that also fails, the window stays where Windows puts it, and its taskbar
   button flashes.
2. **BUG-004: the window asked for last stays in front** when several open close together (for
   example, two files double-clicked one after the other, or one handed over while MDEdit starts).
3. **BUG-006: a bar the user closed stays closed** after later saves. Only a bar that is still open
   follows the new count. (The brief says "after every save, the bar shows …"; the item's report is
   about the bar that is still open, and re-opening a bar the user dismissed on every Ctrl+S
   seemed wrong.)
4. **CR-004: a name that has no file yet** (`mdedit new.txt`) opens by its extension too: empty and
   raw for `.txt`, formatted for `.md`. F-1 says "an existing file". This is the same rule applied
   to a named document that the first save creates.
5. **CR-004: the case of the extension** is compared for ASCII only (`md`, `markdown`).

## 7. Known gaps

- *(Closed by §9, fix 1: the fallback is removed.)* **BUG-004:** the `attached` fallback is not exercised by an automatic test. The test cannot take
  the foreground right away without sending input. It is about 20 lines (`bring_to_front`).
- **BUG-004:** a file handed over while MDEdit is exiting (its last window just closed) can still be
  lost. The hand-over reaches the dying process. That is not the reported case, and I did not test
  or change it.
- **BUG-004 part 2** (a faster visible window) is not in M12. The window still needs 0.8 to 2.9 s
  to show.
- *(Closed by §9, fix 2.)* **CR-004:** a page reloaded after a renderer crash comes back in the view the document was opened
  in (as before for large files and `--raw`), not in the view it was in. Reload, Reopen and Save As
  keep the view.
- The architecture text (§5).

## 8. Blocking issues and questions

No blocking issue is open. Three points came up in CR-004, and the coordinator approved each:
- the driver's `view` for `reopen_with_encoding`;
- the emit server's `parsed` and the driver's `blocks` in the raw view (T-OPEN-006);
- the runner's self-tests (counts, and the replay server matching the file name).

Questions for the user:

1. **BUG-006:** should a bar closed with Keep as is come back after a save that changes the count?
   As built, it does not (§6.3).
2. **CR-004:** should a new named file that does not exist yet (`mdedit notes.txt`) open raw, as
   built (§6.4), or formatted like an untitled document?

## 9. Review fixes

The independent review of M12 found the items below. Each is fixed on `main` in its own commit,
with its test first where practical. The version stays 0.1.0-rc.4.

| # | Finding | Commit | Fix and tests |
|---|---|---|---|
| 1 (medium, security) | `bring_to_front` fell back to `AttachThreadInput`, which works around Windows' foreground lock. A user who typed into another program (a browser, a password prompt) during the 1–4 s start could have had keys go to MDEdit. The fallback was also untested. | `0f11a80` | Removed. MDEdit asks once with `SetForegroundWindow`. When Windows refuses, the window stays where it is and its taskbar button flashes (`FlashWindowEx`, `FLASHW_TRAY \| FLASHW_TIMERNOFG`); the timing mark is `front-flashed`. Tests: the decision (`front_step`: already / allowed / refused → flash), and a source check that nothing in `mdedit-platform` or `src-tauri` uses `AttachThreadInput` (it failed on the previous code). In the BUG-004 runs every window came to the front as `already` or `direct`, never through the fallback. An e2e check that a window does not take the foreground after the user typed elsewhere is not practical: the test may not send input, and without input Windows keeps the right that was handed over. |
| 2 (low–medium) | A page reloaded after a renderer crash came back in the view the document opened in, not the one it was in. | `ea5410f` | After every switch the controller tells the host the view (`Core.setView`, command `session_set_view`, numbered like the dirty flag so a late older call is ignored). `payload` and `session_init` of a reloaded page use that view; the large-file bar comes back only in the raw view. The test driver's core has no `setView`, so nothing changes there. Tests: app unit test (a `.md` switched to raw and a `.txt` switched to formatted come back in that view; an older report is ignored; a new page numbers from 1) and a controller test (each switch reports its view; it failed before). No e2e check: after a renderer crash WebDriver no longer reaches the page (see `flow7`). |
| 3 (low) | A window that was ready before a newer one waited for the newer one to come forward. If the newer one closed, failed or never got ready, the older window never came forward. | `e82455e` | Each window comes to the front when its page is ready, unless a window asked for after it is already shown (that one is put back in front). Closing the shown window clears it. Tests: the order as before, plus a newer window closed before it is shown, one that never gets ready, and one shown and then closed. The first of these got "wait" from the old rule. |
| 4 (low) | The BUG-006 bar was removed and appended again (a new place, announced again, focus lost), and said "1 characters". | `8b76643` | `Bars.setText` changes the text of the open bar in place: it keeps its place, its buttons and the focus. The count decides "character"/"characters" ("1 character (line 5) is …"), the number of lines decides "line"/"lines" (new string `bar.stray.oneChar`). This reverses M11 decision 9 ("N characters" also for one). Tests: `ui/src/stray.test.ts` (texts for 1, 2 and 12 characters on one, two and ten lines; the bar changed in place keeps its element, order and focus). The e2e `stray` check now expects "1 character (line 5) is" and the same bar element after the save. |
| 5 | §1.1 named a setting of this computer. | (this report) | Removed. |

Gates after the fixes:

| Gate | Result |
|---|---|
| Runner, suite + holdout + properties | 460/460, must 0/970, should 0/184; properties ok |
| `cargo test --workspace` | 235 passed, 0 failed, 2 ignored |
| `npm test` | 17 files, 161 tests |
| Fuzz seeds 1–3 | 1 / 0 / 2, as before |
| e2e build of `8b76643` | clean ID; path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header" |
| e2e run12 | **32/32**: handover 27 of 27 in front (13 `already`, 12 `direct`, none flashed), view 24 |
| e2e run11 `stray` | **16/16**, including "1 character (line 5) is" on the same bar (the check that failed in the coordinator's full run on the older exe) |
| e2e run6 | 186/186 |
| e2e run5 `enc`, `large`, `windows`, `flow7` | 43/43 |
| e2e run9 `sequences` | 6/6 |
