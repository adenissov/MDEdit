# Milestone 9 review — Windows integration

Reviewer, 2026-11-14. Range `f886164..f198257` on `main` (`b328fb3` code, `f198257` suite, evidence and report).
Brief: `6-milestones/REVIEW-BRIEF.md`. Builder's report: `6-milestones/M9-REPORT.md`.

## 1. Verdict: accept with fixes

The registration code matches §12.1 and Microsoft's rules. Its names are data, and the e2e build cannot
reach MDEdit's real names. Nothing in the shipped executable registers, unregisters or writes to the jump
list unless the user gives an explicit command or the registration is already `Ok`. I reran `run9.mjs`
with the real-shell section and it passed: **61 of 61**. The cleanup script deletes only keys and values
named after the tests. The jump-list file it deletes is MDEdit.Test's own: I recomputed its CRC-64 name.
Start-up did not get measurably slower.

Fix one major finding before milestone 10's "full end-to-end suite":

- **F1 (major):** every run of `run9.mjs` leaves values in the user's registry that the cleanup never
  removes. These are six `MuiCache` values for the `repair` section's copies of the executable. The opt-in
  shell section also leaves one Program Compatibility Assistant value. They pile up from run to run. The
  builder's three runs left 18 + 3, and my two runs added 12 + 1. The report says the state after the shell
  section "equals the snapshot". That holds only at the moment the snapshot is taken, because Explorer
  writes these values later. They are harmless Windows caches, but they break BRIEF §4's "restore exactly"
  rule, and the report does not mention them.

There are 11 minor findings (F2–F12). Three of them are:
- the repair bar says "from another location" when the location is this one (F2);
- a hang at start and on every open and save when the registered executable is on an unreachable network
  share (F3);
- gaps in the manual checklist (F4).

## 2. Gate results

| Gate | Result |
|---|---|
| Runner, `run.mjs`, `run6.mjs`, `run7.mjs`, `run8.mjs`, fuzz 1/2/3, `npm run tauri:build` | From the coordinator's runs on `f198257`: 409/409, must 0/828, should 0/180, all pass, 184/184, 105/105, 96/96, fuzz 1/0/2 failures (the same as the base), and the build OK (20.7 MB). I did not rerun them, because of memory. |
| `cargo test -p mdedit-platform` (mine) | 29 passed, 1 ignored. The registry tests wrote only `HKCU\Software\MDEditTest\unit-…` and removed it; `HKCU\Software\MDEditTest` was gone afterwards. The workspace-wide `cargo test` is the coordinator's (160 + 1 ignored). |
| `npm test` (mine) | 107 of 107 (10 files). |
| `node e2e/run9.mjs` with `MDEDIT_E2E_SHELL_TESTS=1` (mine; e2e exe built after the last code commit) | **61 of 61**: runtime 3, registration 17, repair 9, geometry 14, sequences 3, shell 15. |
| `run9.mjs --only registration,repair` with `TEMP` set to a folder with spaces and a non-ASCII letter (my break attempt) | 24 of 26. The product passed every check that goes through the app: the status, the stale path, the repair, and "after the repair a new start offers nothing". The 2 failures come from the harness. `regValues` decodes `reg query`'s console-codepage output as UTF-8, so the `ü` became U+FFFD (F10). |
| `node e2e/run5.mjs` (mine; single instance, which this milestone puts behind the new start-up checks) | **217 of 217** (`run5.mjs`, run on its own afterwards). |
| Cold start (`e2e/coldstart.ps1`, e2e build, `README.md`, 6 runs) | Warm median 1,620 ms (1,438 to 1,717). Milestone 7's review measured 1,662 ms. The marks show `main` → `setup` taking 21–51 ms, against 20–45 ms at milestone 5. The WebView2 version check and the registration status do not show at this resolution. NF-1 is still missed, as before. |
| Release exe strings | None of the test-only names is present (`MDEDIT_E2E_*`, `mdedit-e2e-env.json`, `MDEditTest`, `mdetest`, `MDEdit.Test`, `mdedit-e2etest`, `sandbox-`, `e2e_dialog_answer`). `allow-set-position` and `allow-scale-factor` appear once each, but they sit in Tauri's embedded table of every `core:window` permission. Permissions MDEdit never uses are in it too (`allow-set-always-on-top`, `allow-set-overlay-icon`, …), next to each other. The release capability (`src-tauri/capabilities/default.json`) grants only `core:event:allow-listen` and `allow-unlisten`. The e2e capability is added only under `#[cfg(feature = "e2e")]`. So the release build grants neither permission, and their presence does not matter. One note for the grep list: `MDEdit.Document` and `MDEdit.App` are **not** found in the release exe either. The compiler stores such short literals as immediate values. Search for `Markdown Document`, `MDEdit, a Markdown editor` or `MDEdit.D` instead. |

## 3. Shared state: what I touched, and the before/after comparison

Before my first run I took a snapshot of the shared state. It was the builder's `os-hkcu-snapshot.ps1`
plus `MuiCache`, the Program Compatibility Assistant store and the list of `HKCU\Software` subkeys. That
covers `Software\Classes` (including `MuiCache`), `RegisteredApplications`, `Explorer\FileExts` (which
holds `UserChoice`), `RecentDocs`, `ApplicationAssociationToasts`, the Recent folder and the
`AutomaticDestinations` and `CustomDestinations` jump-list files. Before the run,
`HKCU\Software\MDEditTest`, `Software\MDEdit` and `Software\Classes\MDEdit.Document` did not exist. MDEdit
is not registered on this PC. I took the snapshot again after `run9.mjs`, and again after my non-ASCII run and `run5.mjs`.

| Area | After vs before |
|---|---|
| `RegisteredApplications`, `FileExts` (incl. every `UserChoice`), `RecentDocs`, `ApplicationAssociationToasts`, Recent folder, `AutomaticDestinations`, list of `HKCU\Software` keys | **unchanged** |
| `Software\Classes` outside `Local Settings` (test ProgID, `.mdetest`, `Applications\mdedit-e2etest.exe`) | **unchanged**: the tests removed everything they wrote |
| `MuiCache` | **+6 values**, the display names of my run's `repair\A`, `repair\B` and `repair\C\mdedit.exe` under `%TEMP%\mdedit-e2e9-…` (F1). Not removed. |
| PCA store (`AppCompatFlags\Compatibility Assistant\Store`) | **+1 value**, my shell run's `shell\A\mdedit-e2etest.exe` (F1). Not removed. |
| `CustomDestinations` | one file of another program (`590aee7b…`) was rewritten by that program, as in the builder's evidence. Not ours. |
| `Local Settings\…\SystemAppData\…\HAM\AUI\…\LU` | usage counters of Store apps, Windows' own and changing all the time. Not ours. |
| `MuiCache` (after my non-ASCII `repair` run) | **+6 more values**, for that run's `repair\{A,B,C}\mdedit.exe` under my scratch folder (F1). Not removed. |
| `Local Settings\…\Shell\BagMRU` and `Bags\1853\ComDlg` (after `run5.mjs`) | **+1 folder view state** (a `ComDlg` bag and its `BagMRU` node), written by the real Save As and Open dialogs in `run5.mjs`'s `native` section. That is milestone 5's suite, not this milestone. Not removed. It is Explorer's view memory for a test folder and does no harm, but it is shared state that the milestone 5 suite never restores. The F1 fix should cover it too. |

I did not open Settings. I did not call Register, Unregister or Repair against MDEdit's real names, and I did not call `SHAddToRecentDocs`. The only registration commands I ran were the suite's own, with test names. I left the `MuiCache` and PCA values in place: the coordinator decides whether they go, and §6 has the exact deletion. A `SystemSettings.exe` was already running in the background before my runs, and I left it alone. Every process I started was closed.

**The builder's restoration of the Recent items (report §9.1).** I checked this without changing anything,
and I name no files here.
- `RecentDocs` holds 150 values, and its `MRUListEx` lists exactly those 150, so the list is consistent.
- The two restored values are present, one in the root and one in `Folder\1`. The root value sits at
  `MRUListEx` position 149 of 150.
- There is no `.mdetest` subkey, and nothing in `RecentDocs` mentions `mdetest` or the experiment's file.
- Index 135, which the restore deleted, is now present at position 1. Its shortcut was created
  today, after the restore, so it is the user's own later activity and not the test's.
- Both re-created shortcuts exist, and their targets exist: one a file, one a folder.
  - Their modification times are months old, as the report says.
  - Their **creation** times are today's, which the report does not say.
  - Sizes are 778 bytes (the report's "778 instead of 840") and 567 bytes.
- The Recent folder holds no `*mdetest*` or `exp-*` shortcut.
- There is no `c78fc428f29e618e` jump-list file in either folder.

The report also says that Quick access's file still holds the removed entry's bytes. I did not check this,
because I would have had to read Explorer's binary list.

## 4. Findings

### F1 (major): every run leaves cache values in the user's registry that the cleanup never removes

- **Where:**
  - `mdedit/e2e/integration.mjs:612-616`: `shell()`'s `finally` calls `os-shellclean.ps1 -Work work`, then
    takes the "after" snapshot at once.
  - `mdedit/e2e/run9.mjs:50-52`: no cleanup after all the sections.
  - `mdedit/e2e/os-shellclean.ps1:33-38`: it covers `MuiCache` only, and not the PCA store.
- **What is wrong:**
  - The `repair` section starts three copies of the executable under `%TEMP%\mdedit-e2e9-…\repair\{A,B,C}`.
  - Windows (Explorer) records each copy's `FriendlyAppName` and `ApplicationCompany` in
    `HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache`.
  - Explorer writes these values late, after the shell section's cleanup and snapshot. My run's cleanup log
    shows that it removed the `shell\A` and `shell\B` values, which already existed by then. The `repair`
    ones were not there yet; they appeared in my later snapshot.
  - The shell section's `ShellExecuteEx` and `Invoke` add a value for `shell\A\mdedit-e2etest.exe` to the
    Program Compatibility Assistant store. Nothing removes it, and the snapshot does not cover that key.
  - Without the opt-in, the cleanup never runs at all, so the default run of `run9.mjs` also leaves the six
    `MuiCache` values.
  - Each run uses a new random folder, so the values add up. Before my run there were already 18 such
    `MuiCache` values and 3 PCA values from the builder's runs (counted by category, not printed). After
    my runs there were 30 and 4, including 6 from my non-ASCII run.
  - Report §9 lists "`MuiCache` names of the two test exe copies — removed by os-shellclean.ps1" and
    "the snapshot after equals the one before". Neither is true a few seconds later, and the PCA store is
    not mentioned.
- **Failure scenario:** the milestone 10 "full end-to-end suite" runs `run9.mjs` dozens of times on the
  user's daily PC. Each run adds 6–7 values that name test folders and never go away. That is harmless to
  Windows, but it breaks BRIEF §4's rule to "save and restore the state exactly". Also, the evidence
  (`shell-state-diff.txt`) gives a clean result that a later snapshot contradicts.
- **Fix:**
  1. Run the cleanup once more at the very end of `run9.mjs`, a few seconds after the last process has
     exited, whether or not the shell section ran. Match the whole run folder (`mdedit-e2e9-<random>`) in
     `MuiCache` and in the PCA store.
  2. Take the "after" snapshot from that point, and add both keys to `os-hkcu-snapshot.ps1`.
  3. Remove the 30 `MuiCache` and 4 PCA values left so far. Their names all contain
     `\mdedit-e2e9-`, so they can be deleted by that pattern and nothing else.
  4. Correct report §9.

### F2 (minor): the repair bar says "from another location" when only a value is missing, and asks at every start

- **Where:**
  - `crates/mdedit-platform/src/shellreg.rs:193-199`: `status` returns `Stale` for the same executable
    when any value differs.
  - `ui/src/strings/en.json`, `bar.registration.stale` and `settings.fileTypes.stale`.
  - `bar.registration.repaired`.
- **What is wrong:** `status` is `Stale { registered_exe: <this exe> }` whenever one of the 17 values is
  missing or different. Two examples:
  - another program's installer cleans `HKCU\Software\Classes\.txt\OpenWithProgids`;
  - a later MDEdit changes `prog_id_name` or `app_description`.

  The bar then says "registered … **from another location** (C:\Tools\MDEdit\mdedit.exe)", and names the
  very executable that is running. It does so at every start (decision 4).

  "Repaired: .md, .markdown and .txt files now open with this copy" is also wrong when the user never made
  MDEdit the default: Repair only restores "Open with".
- **Failure scenario:** a user registers MDEdit, then installs another editor that resets `.txt`'s
  `OpenWithProgids`. MDEdit now claims at every start that it was registered from another location, and
  shows its own path. The user cannot tell what is wrong.
- **Fix:**
  - Give the status a reason: `moved` (another executable) or `incomplete` (this executable, a value
    missing).
  - Word the bar for each reason: "Part of MDEdit's registration is missing. Repair it?"
  - Say "Repaired." without promising that files open with MDEdit.

### F3 (minor): the status check can hang start-up, and every open and save, on an unreachable network path

- **Where:**
  - `crates/mdedit-platform/src/shellreg.rs:185-189`: `same_exe` calls `std::fs::canonicalize` on the
    registered executable.
  - `src-tauri/src/app.rs:243`: `startup_notice()` runs on the main thread before the window exists.
  - `src-tauri/src/shellint.rs:130-135`: `recent_document` runs on every open and save.
- **What is wrong:** `canonicalize` opens the registered path. That path is whatever another copy wrote,
  for example `\\nas\tools\mdedit.exe` or a mapped drive. If the share is unreachable, `CreateFileW` can
  block for the SMB timeout, which takes tens of seconds. This happens before the first window is shown, and
  again on every open and save while the registration is stale.
- **Failure scenario:** a user keeps a portable copy on a NAS and registers it. Later they start a local
  copy while away from home: the window takes 20–60 s to appear. Each save then stalls for the same time.
  This works against NF-1 in milestone 10.
- **Fix:**
  - Compare the strings first: normalise case and the `\\?\` prefix, and canonicalize only this executable,
    which exists.
  - Call `canonicalize` on the registered path only when it is local (`GetDriveTypeW`). Otherwise treat it
    as "another executable".
  - Run `startup_notice` off the main thread; its result is needed only by `session_init`.
  - Cache the status, and update it after Register, Unregister and Repair, so that opening and saving do
    not read the registry at all.

### F4 (minor): the manual checklist (report §2.3) misses things the user will meet

The checklist is usable and in the right order. A user can run it on a spare PC or VM. Nothing in it is
claimed as shown when it was only simulated: §2.2 states plainly what was simulated, namely
- the double-click: `ShellExecuteEx` with `lpClass`, which skips the extension's `UserChoice`;
- the jump list: logged, not shown;
- the WebView2 page: logged, not opened;
- the second monitor: injected.

The checklist should add the following:
1. **Before step 1:** jump lists show only when *Settings > Personalization > Start > "Show recently
   opened items in Start, Jump Lists and File Explorer"* is on. The files must also be outside `%TEMP%`:
   step 1 puts `notes.md` in Documents, so say why. Otherwise step 8 fails for reasons that have nothing to
   do with MDEdit.
2. **Steps 3–4 on Windows 10:** `ms-settings:defaultapps` opens the general page, not MDEdit's. The
   expected result should say "choose *Choose default apps by file type*, then `.md`".
3. **After step 3:** on the next double-click of a `.txt` or `.md`, Windows may ask "How do you want to open
   this file?", because a new handler appeared. The tests saw Windows record these notices
   (`ApplicationAssociationToasts`). Tell the user to keep Notepad for `.txt`, so that step 7 holds.
4. **Step 2:** `mdedit-settings.json` is written only when something is stored, such as the window's
   place on close. It does not appear just because Settings is opened. Move the check to step 9.
5. **Step 12:** say what happens to `.md` after Unregister. The `UserChoice` still names
   `MDEdit.Document`, which no longer exists, so Windows asks for an app on the next double-click. That is
   expected; the user should not read it as a bug. Add a check that Unregister leaves nothing behind:
   `reg query HKCU\Software\Classes\MDEdit.Document` and `reg query HKCU\Software\MDEdit` both say "unable
   to find", and `RegisteredApplications` has no `MDEdit` value.
6. **Add a second-copy step** (decision 4): copy the exe to a second folder and start it. The bar names the
   first copy. Close it with ×, and do **not** repair.

### F5 (minor): a killed or interrupted run leaves test keys in the real classes key, and the harness does not say so

- **Where:**
  - `mdedit/e2e/run9.mjs`: it has no `SIGINT` or `exit` handler.
  - `integration.mjs:599-616`: the cleanup sits in a `finally`.
- **What is wrong:** Ctrl+C, a crash of Node or a killed terminal skips every `finally`. During the shell
  section the following keys then stay behind:
  - `MDEditTest.Document`, `.mdetest`, `.mdetest2` and `Applications\mdedit-e2etest.exe` in
    `HKCU\Software\Classes`;
  - `HKCU\Software\MDEditTest`;
  - `RegisteredApplications\MDEditTest`.

  They point to an executable under `%TEMP%`, which also stays. During the other sections,
  `HKCU\Software\MDEditTest\sandbox-*` stays.

  `os-shellclean.ps1` removes all of it, and so does the next shell run, which starts with the cleanup.
  The suite's header comment says so, but nothing reminds the user after an interruption.
- **Fix:**
  - Install a `SIGINT`, `SIGTERM` and `exit` handler that runs `os-shellclean.ps1` synchronously.
  - Write a marker file at the start of the shell section and delete it at the end. The next `run9.mjs`
    (and `run5.mjs`) can then warn and clean up when the marker is still there.

**Safety of `os-shellclean.ps1` (no finding beyond F1):**
- Every key and value it deletes is named after the tests: `MDEditTest*`, `*_.mdetest*`,
  `mdedit-e2etest.exe`, and `RegisteredApplications\MDEditTest` by exact name.
- The two jump-list files are `c78fc428f29e618e.*`. I recomputed the name: CRC-64 with polynomial
  `0x92C64265D32139A4` and initial value `0xFFFF…`, over the upper-case UTF-16 AppUserModelID. The same
  routine gives Explorer's known `f01b4d95cf55d32a`. So the file is MDEdit.Test's and nobody else's.
- It deletes `*.mdetest*.lnk` from Recent, which only the tests' file type produces.
- One weak spot: the `-Work` match is `StartsWith($w)` without a trailing separator and without a check of
  the folder name. A hand-typed `-Work C:\` would delete every `MuiCache` value under `C:\`. These are
  Windows caches, but they are the user's.
- **Fix:** refuse a `-Work` whose leaf is not `mdedit-e2e9-*`, and match `$w + "\"`.

### F6 (minor): maximize state is likely lost when the window was never moved or resized first

- **Where:** `src-tauri/src/placement.rs:104-121`, together with `stored()` at lines 18-23.
- **What is wrong:**
  - When a window is maximized, `record` writes only `maximized: true`, and the rectangle "stays the one
    it returns to".
  - When nothing was stored before (a first start, or a deleted settings file), the stored value is
    `{"maximized": true, "version": …}`, with no `x`, `y`, `width` or `height`.
  - `stored()` requires all four values, so it returns `None`, and the next start opens centred and not
    maximized.
  - Whether a `Moved` or `Resized` event after the first show fills the rectangle first depends on tao and
    on timing. The window is placed while hidden, when `record` ignores it. I did not run this case: my
    scripted launch was refused by the session's permission check. The e2e test always moves the window
    before it maximizes.
- **Failure scenario:** on a fresh copy the user maximizes the first window and closes it. The next start
  opens a normal, centred window.
- **Fix:**
  - When a rectangle is missing, record the window's normal rectangle: `GetWindowPlacement`'s
    `rcNormalPosition`, or the outer rectangle of the first visible frame.
  - Let `stored()` keep `maximized` with a default rectangle.
  - Add the e2e case "nothing stored → maximize → close → opens maximized".

### F7 (minor): every move and resize event starts a thread

- **Where:** `src-tauri/src/placement.rs:125-133`.
- **What is wrong:** a drag delivers many `Moved` and `Resized` events, and each one spawns a thread that
  sleeps for 500 ms. A few seconds of dragging means hundreds of short-lived threads, each with its own
  reserved stack. Each event also takes the settings lock on the main thread.
- **Fix:** keep one debounce worker, either a channel with `recv_timeout` or a single timer thread started
  once.

### F8 (minor): Unregister can delete an empty shared key that it did not create

- **Where:** `crates/mdedit-platform/src/shellreg.rs:135-148`, `if_empty`.
- **What is wrong:** `Software\Classes\.md`, `.markdown`, `.txt`, `Applications` and
  `RegisteredApplications` are deleted when they are left empty. That includes a key that was already there
  and empty before Register. The report says Unregister "removes exactly what Register wrote and nothing
  foreign".
- **Fix:** Register could note which shared keys it created, for example in a value under
  `Software\MDEdit`. Otherwise, document the trade-off in §12.1. An empty key means nothing to the shell,
  so this is cosmetic.

### F9 (minor): the fixed `Applications\mdedit.exe` (decision 8) can overwrite another program's key, and does not match a renamed exe

- **Where:** `Names::product().exe_key`.
- **What is wrong:**
  - `Applications\<name>` is keyed by the executable's **file name**. A renamed copy, such as
    `MDEdit-1.2.exe`, is not matched by `Applications\mdedit.exe`. "Open with > Choose another app" then
    creates a separate `Applications\MDEdit-1.2.exe`, which Unregister does not remove.
  - The other way round: if an unrelated program called `mdedit.exe` once got that key through "Open
    with", Register overwrites it and Unregister deletes it.
- **Fix:** write the `Applications` key under the running exe's file name, and record that name (for
  example under `Software\MDEdit\Capabilities`) so that Unregister knows what to delete. Otherwise, warn
  in Settings when the exe has been renamed. Decision 8 should state the trade-off.

### F10 (minor): the harness cannot compare registry values for paths with non-ASCII letters

- **Where:** `mdedit/e2e/integration.mjs:84-102` (`regValues`) and `registry.rs` tests' `dump` (`reg query`
  output decoded as UTF-8).
- **What is wrong:** `reg.exe` writes in the console code page. Under a `%TEMP%` with `ü`, two `repair`
  checks fail even though the product is right. Every user profile with a non-ASCII name has such a
  `%TEMP%`.
- **Fix:** read values with PowerShell's `Get-ItemProperty`, which returns UTF-16 strings, and output them as
  JSON with `[Console]::OutputEncoding = UTF8`. Alternatively, run `reg query` under `chcp 65001`.

### F11 (minor): the report omits two details of the restoration

- **Where:** M9-REPORT §9.1.
- **What is wrong:** the two re-created shortcuts have today's creation time, which the report does not
  mention. §3 above has the details. The restore also rests on the assumption that nothing else changed in
  between, and `mkrestore.mjs` checks that only for `RecentDocs`.
- **Fix:** add one sentence to §9.1.

### F12 (minor): untested paths

The following paths have no automated test, and I could not run my own probe for them: my scripted launch
of a copy of the e2e build was refused by the session's permission check.
- **Five launches at once while nothing runs:** Explorer starts one process per selected file with `"%1"`.
  `tauri-plugin-single-instance` 2.5.5 polls up to 1 s for the first instance's message window, so this
  should work, but nothing tests it.
- **A double-click while a *native* modal dialog is open**, such as the Open dialog or a message box. The
  e2e build answers native dialogs without showing them, and `sequences` covers only the HTML Settings
  dialog.
- **Two monitors with different scale:** these are injected, and the report says so.

Relative paths with a forwarded working directory and `--raw` from a second launch are covered by
`run5.mjs` (`files.mjs:691-702`). My run passed them.

## 5. Registration against §12.1 and Microsoft's rules

| Item | Finding |
|---|---|
| ProgID `MDEdit.Document` with `AppUserModelID = MDEdit.App`, `DefaultIcon`, `shell\open\command` | As §12.1. The ProgID carries the AppUserModelID that the process sets explicitly (`SetCurrentProcessExplicitAppUserModelID`, first in `run()`), as Windows requires for jump lists. `SHAddToRecentDocs(SHARD_APPIDINFO)` runs on a long-lived STA thread. |
| `.md`, `.markdown`, `.txt` `\OpenWithProgids` | A value with empty data. The extension's default value and `UserChoice` are never written (unit test, and the e2e "keeps another program's values"). |
| `Applications\mdedit.exe` `shell\open\command` and `SupportedTypes` | Present. Each listed type also has its `OpenWithProgids` entry, as the `SHAddToRecentDocs` remarks require. Caveat: F9. |
| `Software\MDEdit\Capabilities` (`ApplicationName`, `ApplicationDescription`, `FileAssociations`) and `RegisteredApplications\MDEdit` | Present. The `RegisteredApplications` value is the HKCU-relative path, as documented. Settings shows the type list (`default-apps-settings.png`). |
| `SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, NULL, NULL)` | After Register, Repair and Unregister, and only for the real roots (`notify_shell`). |
| Quoting | `"<exe>" "%1"`. Both are quoted, so paths with spaces work. Paths with non-ASCII letters work too: the registry is written as UTF-16 (`REG_SZ`), and I ran the status, stale and repair cycle under a path with `ü` and spaces. `DefaultIcon` is `<exe>,0` without quotes, which Windows accepts. The `\\?\` and `\\?\UNC\` prefixes are stripped. |
| Unregister | It removes the trees `MDEdit.Document`, `Applications\mdedit.exe` and `Software\MDEdit\Capabilities`, the single values in the shared keys, and shared keys left empty (F8). It does not touch `UserChoice` (Windows does not allow it). The unit test checks "after = before" with another program's values present, under a test root. |
| Repair | It rewrites every value for the running exe and opens nothing. Register is idempotent. The ProgID is unchanged, so the user's default-app choice survives (it names the ProgID). |
| Status | `Ok` requires every value, case-insensitively. `Stale` names the executable of the command. Caveats: F2 and F3. |
| A second copy | It is offered the repair at every start (decision 4). The e2e tests this. |
| The e2e build and the real names | `shellint::build_platform` under `feature = "e2e"` hard-codes the test names. `MDEDIT_E2E_SHELL` only moves the **roots** to the real keys; the names stay `MDEditTest.*`, `.mdetest*`, `mdedit-e2etest.exe` and `MDEdit.Test`. The jump list is `Sink::Log`, which writes nothing without a file name. `Sink::Shell` exists only for URLs, and only with `MDEDIT_E2E_REAL_OPEN=1`. The release exe contains no test name (§2). |
| Release code paths | Writes happen only in `registration_register` (a click in Settings or the bar's Repair) and `registration_unregister`. Start-up only reads. `recent_document` adds to the jump list only when the status is `Ok` for this exe, that is, after the user has registered. `recent_clear` empties only `MDEdit.App`'s list. |

## 6. The builder's decisions and deviations

- **Decisions 1, 2, 3, 5, 6, 7:** justified and conventional. These are File > Settings > File types,
  Register opening Default Apps, Repair not opening it, `.txt` for "Open with" only, centring when nothing
  is stored, the last window closed winning, and clearing the jump list together with the recent list.
  Decision 3 should come with the checklist note F4.3.
- **Decision 4** (the bar at every start, with no "don't ask again"): acceptable for v1. Together with F2,
  it nags users who keep two copies on purpose, for example on USB and on disk. Milestone 10 could add
  "Don't ask for this copy", stored in that copy's settings.
- **Decision 8:** see F9.
- **Deviation 12.1, status `Ok` only when complete:** good, but the message needs F2.
- **Deviation 12.1, delete shared keys left empty:** fine; see F8.
- **Deviation 12.2, jump list only when `Ok`; Unregister and Clear empty it:** justified.
- **Deviation 12.5, `MessageBoxW` with Yes/No:** justified. The dialog's text is clear and names the URL.
  Exit code 1 for both answers. There are no other side effects: the check runs before the settings, the
  recovery folder, the single-instance plugin and any WebView2 folder exist, and the e2e test confirms that
  no WebView2 folder is created.
- **Deviation 12.6, only this milestone's methods behind the trait:** acceptable. It is listed for the first
  port.
- **Deviation 13.5, logged jump list and URLs:** necessary. The incident in §9.1 shows why.

**Effect on milestone 10:**
- Cold start did not measurably change.
- F3 is the only start-up risk this milestone adds.
- F1 and F5 must be fixed before the full suite runs repeatedly.
- The geometry code (F6, F7) is small and well separated.
- The repair bar and the File types group need the accessibility pass: the status is `role=status` and
  `aria-live`, and the bar's button has an access key.

To remove the cache values (F1) when the coordinator decides to:
- Under `HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache`: every value
  whose name contains `\mdedit-e2e9-`. There are 30 now: 18 from the builder's runs and 12 from mine.
- Under `HKCU\Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Compatibility Assistant\Store`:
  every value whose name contains `\mdedit-e2e9-`. There are 4 now: 3 from the builder's runs and 1 from mine.

Nothing else matches that pattern.

## 7. Requirement coverage

| Req | Status | Notes and untested edges |
|---|---|---|
| W-1 Register / Unregister / Settings page | **Met** (automated with test names; real `.md` is manual) | e2e: exact values, other programs' values kept, Default Apps URI, Settings opened once by the builder. Edges: F8, F9; Windows 10 page (F4.2). |
| W-2 repair after a move | **Met** | e2e: rename, copy, repair, and through the real shell. Edges: F2 message, F3 network path. |
| W-3 command line, `--raw` | Met (milestone 5, unchanged) | run5 passed. |
| W-4 double-click, "Open with" | **Met through the shell's own APIs** | `IAssocHandler::Invoke` is real "Open with". The ProgID's command through `ShellExecuteEx(lpClass)` stands in for the double-click. A real double-click (`UserChoice`) is manual. Edges: simultaneous launches, a double-click during a native modal (F12). |
| F-9 jump list | **Partly verified** | The call path and its conditions are tested, the call itself is logged, and a visible jump list is manual. That is correct given the eviction incident. |
| UI-6 size, position, DPI | **Met, with F6** | Per-monitor v2 checked on the real window. Removed monitor is injected. Mixed DPI not tried (one monitor). Edges: F6, F7. |
| TC-5 missing WebView2 | **Met** | The real native box is read and answered. The browser opening is logged. |
| TC-6 platform module | Met for this milestone's surface | Deviation 12.6. |
| NF-1 cold start | Unchanged (still missed by about 0.1 s, as before) | F3 is a new risk. |

## 8. What I could not verify

- The real `.md`, `.markdown` and `.txt` registration, a real Explorer double-click, the visible jump list
  and the WebView2 download page in a browser. All of these are manual (§2.3 with F4).
- Five simultaneous launches, a double-click during a native modal, and maximize-before-move (F6). My
  scripted launches of an e2e copy were refused by the session's permission check.
- Two monitors with different DPI. There is one monitor here.
- That Quick access's list file still holds the removed entry's bytes (report §9.1); I did not parse
  Explorer's binary list.
- `cargo test --workspace`, the runner, fuzz, `run.mjs`, `run6.mjs` to `run8.mjs` and the release build.
  I took these from the coordinator and did not rerun them, because of memory.
