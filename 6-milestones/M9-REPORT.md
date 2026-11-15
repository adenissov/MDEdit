# Milestone 9 report — Windows integration

Date: 2026-11-14. Base: commit f886164. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 9:
registration, repair, Default Apps link, jump list, missing-runtime dialog, window geometry (§12.1–12.5;
W-1 … W-6, F-9, UI-6, TC-5). **Ends with:** "On a clean Windows machine: copy the exe, register,
double-click a `.md` file, see the jump list; move the exe and get the repair prompt."

There is no clean machine, VM or Sandbox here (this is the user's daily PC). The "Ends with" was shown
on the real shell with test names wherever that can be undone exactly, and is left as a manual
checklist (§2.3) for the real `.md` registration, a real double-click and the visible jump list.

## 1. Done

| Architecture | What was built | Where |
|---|---|---|
| §12.1 registration (W-1) | The registration as data: `entries` (every key and value of §12.1: ProgID with `AppUserModelID`, `DefaultIcon`, open command; `OpenWithProgids` for `.md`, `.markdown`, `.txt`; `Applications\mdedit.exe` with its command and `SupportedTypes`; `Software\MDEdit\Capabilities` with `FileAssociations`; `RegisteredApplications\MDEdit`), `removal` (MDEdit's keys as trees, single values in shared keys, a shared key only when left empty), `status` (`None` / `Ok` / `Stale {registered_exe}`), the Default Apps URI. Every name is injectable (`Names`). Applied under `HKEY_CURRENT_USER` (`RegCreateKeyExW`, `RegSetValueExW`, `RegDeleteTreeW`, `RegDeleteKeyValueW`), then `SHChangeNotify(SHCNE_ASSOCCHANGED)`. | `crates/mdedit-platform/src/shellreg.rs`, `windows/registry.rs`, `windows/shell.rs` |
| §12.1 the command (W-1) | File > Settings has a **File types** group: the status in words; **Register MDEdit for .md / .txt** (writes, then opens Windows' Default Apps page for MDEdit: `ms-settings:defaultapps?registeredAppUser=MDEdit` from build 22000, plain `ms-settings:defaultapps` before); **Unregister** (removes exactly what Register wrote and empties the jump list); **Default Apps…**. The buttons act at once; Alt+G / Alt+U / Alt+D. | `ui/src/shell/dialogs.ts` `fileTypesGroup`, `src-tauri/src/shellint.rs` |
| §12.1 repair (W-2) | At start the first window gets the status; when the registration does not match this executable (moved or copied exe, or a value someone removed), an info bar names the registered path and offers **Repair**, which rewrites every value for this exe and opens nothing (the user's default choice names the ProgID, which stays). | `shellint::startup_notice`, `ui/src/app/files.ts` `offerRepair` |
| §12.2 jump list (F-9) | `SetCurrentProcessExplicitAppUserModelID("MDEdit.App")` first in `main`. On every open and save, when the status is `Ok` for this exe, `SHAddToRecentDocs(SHARD_APPIDINFO)` on a long-lived STA thread of the platform; registering adds the open files at once; Unregister and File > Open Recent > Clear empty the jump list (`IApplicationDestinations::RemoveAllDestinations` for MDEdit's AppUserModelID only). | `windows/shell.rs`, `shellint::recent_document`, `commands/files.rs`, `docwin.rs`, `commands/shell.rs` |
| §12.3 window geometry (UI-6) | Stored in the settings (`window`: outer rectangle in physical pixels, `maximized`) on move and resize (written after 0.5 s without changes) and at once when a window is asked to close (the last window closed wins); nothing while minimized. Placed before the window is shown: kept where its title bar can be grabbed on a monitor present (120 × 24 px at 96 DPI), limited to that work area; otherwise centred on the monitor it overlaps most, or the primary one; nothing stored: centred on the primary monitor. New windows cascade by 32 px (scaled) from open ones and wrap at the work area. Maximized is set before showing (no flash). Per-monitor DPI awareness v2 is checked on the real window. | `crates/mdedit-platform/src/geometry.rs`, `src-tauri/src/placement.rs` |
| §12.5 missing runtime (TC-5) | Before the single-instance plugin and any window: `tauri::webview_version()`; on error a native error box ("MDEdit cannot start: the Microsoft Edge WebView2 Runtime is not installed on this computer. …", why, the download URL, "Open the download page now?" Yes / No); Yes opens `https://developer.microsoft.com/microsoft-edge/webview2`; exit code 1. | `shellint::start`, `WindowsPlatform::webview_runtime_missing_dialog` |
| §12.6 platform trait (TC-6) | The `Platform` trait carries this milestone's methods, implemented by `WindowsPlatform` (two test seams: `Names`, and `Sink` = the real shell or a log file for the jump list and opened URLs) and by the `Unsupported` stub; the app reaches it through `shellint::platform()`. | `crates/mdedit-platform/src/lib.rs` |
| §12.4, W-5, W-6 | Unchanged: portable settings (milestone 5); Tauri's placeholder icon, also the `DefaultIcon` (`"<exe>,0"`). | |

## 2. "Ends with"

### 2.1 What was shown automatically

On the e2e build (`node e2e/build.mjs`), driven by WebdriverIO over tauri-driver; clicks and keys are
WebDriver actions in the page. The shell is driven by `e2e/os-shell.ps1`: `AssocQueryString` (the open
command the shell resolves), `SHAssocEnumHandlers` (Explorer's "Open with" list),
`IAssocHandler::Invoke` (Explorer's "Open with" > app) and `ShellExecuteEx` through the ProgID (what a
double-click runs once the user has made MDEdit the default). Run: `node e2e/run9.mjs`; the `shell`
section only with `MDEDIT_E2E_SHELL_TESTS=1`. Evidence: `6-milestones/evidence/M9/`.

Last run: **61 of 61 checks pass** (`evidence/M9/e2e9-log.txt`, `e2e9-results.json`). In the final full
run the `repair` section did not start (tauri-driver could not bind its random port, still held by the
session before: a harness flake); `App.launch` now retries once on another port in that case, and the
section was run again on its own (9 of 9, `e2e9-results-repair-rerun.json`; it had also passed in the
run before).

| Section | What is checked | Result |
|---|---|---|
| `runtime` (TC-5) | `MDEDIT_E2E_NO_WEBVIEW=1`: the real native box, read through its child windows: title "MDEdit", what is missing and why, the URL, "Open the download page now?", Yes / No (`webview-missing.png`). **No**: exit code 1, nothing opened, no WebView2 folder created (no window was ever built). **Yes**: exactly the download URL handed to the shell (logged), exit code 1. | 3 of 3 |
| `registration` (W-1, F-9; sandbox keys) | Settings > File types: "not registered"; **Register** by a real click writes **exactly** the expected values (read back with `reg query`) and keeps another program's values in the shared keys; the page says Settings is open; the Default Apps URI `ms-settings:defaultapps?registeredAppUser=MDEditTest` was handed to the shell; the open file goes to the jump list (logged call: file and `MDEdit.Test`); **Default Apps…** opens the page again; opening a file (Ctrl+O) and saving one add them to the jump list; **Unregister while running** removes exactly what Register wrote (the other program's values stay), empties the jump list, disables itself; a file opened after that is not added; Clear Recently Opened empties the jump list; nothing outside the sandbox key (`settings-file-types*.png`). | 17 of 17 |
| `repair` (W-2; sandbox keys) | Register from copy A; **rename A's folder to B** (the exe moves); start B: the first window's bar names A's path (`repair-bar.png`, path masked); status `stale` with A; **Repair** (real click): "Repaired", every value now B's, Settings not opened; a second launch forwarded to B: its window has no bar; a new start of B: no bar; a **copy** C of B: C offers the repair naming B; Unregister from C removes everything. | 9 of 9 |
| `geometry` (UI-6) | The window is **per-monitor DPI aware v2** (`GetWindowDpiAwarenessContext`); nothing stored → centred on the primary work area; a move and a resize are stored (outer rectangle, physical pixels); Ctrl+N cascades by 32 px; Exit stores the last window closed; the next start opens there in that size; maximize stores the flag and keeps the normal rectangle; minimize stores nothing; closed maximized → opens maximized, restoring gives the stored rectangle; **a monitor that disappears** (`MDEDIT_E2E_MONITORS`): with the second monitor the window goes back onto it, without it the window opens centred on the primary one in its size; a title bar above the screen comes back; a size larger than the work area is limited. | 14 of 14 |
| `sequences` | A second launch **while the Settings dialog is open** hands its file over and exits (code 0); the dialog stays open and working; the new window shows the file without a dialog. | 3 of 3 |
| `shell` (W-1, W-2, W-4; real per-user classes key, test names; `MDEDIT_E2E_SHELL_TESTS=1`) | Nothing of the tests registered before; per-user shell state snapshot. Copy the exe as `A\mdedit-e2etest.exe`; Register via the Settings page writes exactly the expected values in `HKCU\Software\Classes` etc.; the shell resolves `MDEditTest.Document`'s open command to A; **Explorer's "Open with" list for `.mdetest` contains A**; **Open with > A** (`IAssocHandler::Invoke`) opens `doc1.mdetest` in the running MDEdit (single instance); **the ProgID's open command through ShellExecuteEx** (a double-click once the default is chosen) opens `doc2.mdetest`; the jump-list calls name those files under `MDEdit.Test` (logged). **Move**: A's folder renamed to B; the shell's command now fails; B started: the repair prompt names A; **Repair** → the shell resolves the command to B; `doc3.mdetest` opens through the shell again; **Unregister**: the shell no longer knows the ProgID and Open with no longer lists the app. Cleanup, then the state after equals the snapshot in every key and list the tests touch (`shell-state-diff.txt`: classes, registered applications, `FileExts`, `RecentDocs`, new-handler notices, `Software\MDEditTest`, Recent folder, jump lists all unchanged; one `customDestinations` file of another program changed meanwhile). | 15 of 15 |

With `MDEDIT_E2E_DEFAULT_APPS=1` (run once, `default-apps-settings.png`): Register opened Windows
Settings at **Apps > Default apps > MDEditTest** listing `.mdetest` and `.mdetest2`; the window was
pictured (the page only, not the account pane) and closed with its close message.

The milestone 5 suite (`node e2e/run5.mjs`, windows and single instance, which this milestone touches):
**217 of 217**.

### 2.2 What was not shown, and why

- **The real `.md` / `.markdown` / `.txt` registration** was never written (isolation rule). The code path
  is the same as for the test names; only the `Names` value differs (unit test
  `the_product_writes_the_keys_of_the_architecture` checks the product's names against §12.1).
- **A real double-click in Explorer** needs the user's choice in Settings (UserChoice), which no test may
  set. The test runs the registered open command through the shell (ShellExecuteEx with the ProgID),
  which is what Explorer runs after that choice, and Explorer's own "Open with" handler.
- **Seeing the jump list:** `SHAddToRecentDocs` cannot be undone exactly (§9.1), so the e2e build logs
  the call (file and AppUserModelID) instead of making it; the real call is one function
  (`WindowsPlatform::add_recent_document`).
- **The WebView2 download page in a browser:** the user's browser could not be closed without touching
  their other tabs, so the e2e build logs the URL; the box's title, text and buttons are read from the
  real native dialog and answered with its own button commands.

### 2.3 Manual checklist for a clean machine

On Windows 10 or 11 (a spare PC, a VM or Windows Sandbox) where MDEdit was never registered, with the
release build (`mdedit/target/release/mdedit.exe` after `npm run tauri:build` in `mdedit/ui`).

Before you start (review F4): *Settings > Personalization > Start > "Show recently opened items in Start,
Jump Lists and File Explorer"* must be on, or Windows shows no jump list at all. Keep the test files
outside `%TEMP%` (e.g. in Documents): Windows never puts files from the temporary folder into Recent
items or jump lists.

| # | Step | Expected |
|---|---|---|
| 1 | Copy `mdedit.exe` into a new folder, e.g. `C:\Tools\MDEdit\`. Put a `notes.md` and a `notes.txt` in Documents (not under `%TEMP%`, see above). | — |
| 2 | Start `mdedit.exe`; File > Settings. | "File types" says "MDEdit is not registered for .md, .markdown and .txt files."; Unregister is disabled. |
| 3 | Click **Register MDEdit for .md / .txt**. | "Registered. Windows Settings is open…". **Windows 11:** Settings opens on MDEdit's own Default Apps page listing .md, .markdown, .txt (see `evidence/M9/default-apps-settings.png` for the test names). **Windows 10:** the general Default Apps page opens; choose *Choose default apps by file type*, then `.md`. |
| 4 | In Settings, make MDEdit the default for `.md` (not for `.txt`). Close Settings and MDEdit. | — |
| 5 | Double-click `notes.md` in File Explorer. | MDEdit opens it ("notes.md - MDEdit"). Windows may first ask "How do you want to open this file?", because a new app can open the type: choose MDEdit for `.md`; for `.txt` keep Notepad (step 7 checks that the default is unchanged). |
| 6 | Double-click another `.md` file while MDEdit runs; then select five `.md` files in Explorer and press Enter. | Each opens in a new window of the same MDEdit (one taskbar group, one `mdedit.exe` in Task Manager). |
| 7 | Right-click `notes.txt` > Open with. | MDEdit is listed; the default for `.txt` is still Notepad; choosing MDEdit opens the file. |
| 8 | Right-click MDEdit's taskbar button. | The jump list has a "Recent" category with the files of steps 5–7; clicking one opens it in MDEdit. |
| 9 | Move and resize a window, close MDEdit, start it. Then maximize, close, start. | It opens where it was, in its size; then maximized. A `mdedit-settings.json` now exists next to the exe (portable mode: it is written when something is stored, such as the window's place). |
| 10 | With File > Open's dialog open in MDEdit, double-click `notes.md` in Explorer (review F12). | It opens in a new MDEdit window; the Open dialog stays open and still works (Cancel closes it). |
| 11 | Close MDEdit. Copy `mdedit.exe` to a second folder (e.g. `C:\Temp2\`) and start that copy (decision 4). | A bar names the first copy's path and offers **Repair**. Close the bar with × and do **not** repair. Close this copy. |
| 12 | Move the first folder (e.g. to `C:\Apps\MDEdit\`). Start `mdedit.exe` from there. | A bar: "MDEdit is registered to open .md, .markdown and .txt files from another location (C:\Tools\MDEdit\mdedit.exe). Repair …" with **Repair**. |
| 13 | Click **Repair**; double-click `notes.md`. | "Repaired: …"; Settings does not open; the file opens in MDEdit from the new place; `.md` is still MDEdit's. |
| 14 | File > Settings > **Unregister**. Then, in a command prompt: `reg query HKCU\Software\Classes\MDEdit.Document`, `reg query HKCU\Software\MDEdit`, `reg query HKCU\Software\RegisteredApplications /v MDEdit`. | "Unregistered. …"; Open with no longer lists MDEdit; the jump list is empty. All three `reg query` commands say "unable to find". The next double-click of a `.md` file makes Windows ask for an app: its default still names MDEdit's ProgID, which no longer exists. That is expected, not a bug. |
| 15 | Optional: without the WebView2 Runtime (a Windows 10 VM without it), start `mdedit.exe`. | The message of `evidence/M9/webview-missing.png`; Yes opens the download page in the browser; MDEdit ends. |
| 16 | Optional, two monitors of different scale: put the window on the second, close, disconnect it, start. Drag a window between the monitors. | It opens on the remaining monitor, fully visible; text stays sharp and the size follows the scale. |


## 3. Gates

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties) | 409 of 409; **must 0/828, should 0/180** (unchanged); P-01 … P-14, P-17 ok; P-15, P-16 not implemented in the runner |
| `cargo test --workspace` | 160 passed, 0 failed, 1 ignored (the symbolic-link test, as before) |
| `npm test` (ui) | 107 of 107 (10 files); `npm run check` 0 errors, 0 warnings |
| `node e2e/run9.mjs` (with `MDEDIT_E2E_SHELL_TESTS=1`) | 61 of 61 (§2.1) |
| `node e2e/run5.mjs` | 217 of 217 |
| Fuzz, `run.mjs`, `run6.mjs`, `run7.mjs`, `run8.mjs`, `npm run tauri:build` | left to the coordinator (core unchanged) |

**Test-only names for the release-exe grep** (all behind the `e2e` feature or `#[cfg(test)]`; please add
them to the list): `MDEDIT_E2E_SHELL`, `MDEDIT_E2E_NO_WEBVIEW`, `MDEDIT_E2E_OPEN_LOG`,
`MDEDIT_E2E_RECENT_LOG`, `MDEDIT_E2E_REAL_OPEN`, `MDEDIT_E2E_MONITORS`, `mdedit-e2e-env.json`,
`MDEditTest`, `mdetest`, `MDEdit.Test`, `mdedit-e2etest.exe`, and the e2e capability's
`allow-set-position` / `allow-scale-factor`. Expected in the release exe: `MDEdit.Document`, `MDEdit.App`,
`registeredAppUser`.

## 4. Tests added

- **Rust, `mdedit-platform`:** `shellreg` (5: the product's keys exactly as §12.1; Unregister removes only
  its own keys and values; the executable of a command; status finds a moved exe and a missing value; the
  Settings URI by build); `geometry` (6: default centred; visible stays; a monitor that has gone; a title
  bar above the screen or off the edge; larger than the monitor; cascade and wrap);
  `windows::registry` (4, against the real registry under `HKCU\Software\MDEditTest\unit-…`, removed on
  drop even when a test fails: Register writes exactly the entries and nothing else, Unregister leaves
  exactly what was there before including another program's values in the shared keys, twice is
  harmless; shared keys deleted only when emptied; a moved exe is stale until repaired, so is a value
  someone removed; the build number); `windows::shell` (1: logged calls never reach the shell).
- **Rust, app:** `placement` (1: the stored rectangle is checked).
- **Vitest:** `filetypes.test.ts` (3: status, Register → the Settings note, Default Apps, Unregister; a stale
  registration names its path; Alt+access key; every string exists); `strings.test.ts` also requires
  `error.registry` and `error.open-external`.
- **End to end:** `e2e/run9.mjs` with `e2e/integration.mjs` (§2.1). Helpers: `os-shell.ps1` (refuses any
  name but the tests'; never calls `MakeDefault`), `os-shellclean.ps1` (standalone cleanup of everything
  the tests can leave, also after a killed run), `os-hkcu-snapshot.ps1`, `os-jumplist.ps1` (reads or
  empties the test AppUserModelID's jump list; refuses other IDs), `os-window.ps1` (rectangle, DPI
  awareness), `os-settingsapp.ps1` (the one Settings check; pictures only the page, not the account
  pane). `App.launch` takes another copy of the executable (`exe`).

## 5. Deviations

Each is also in ARCHITECTURE.md, marked "(milestone 9, 2026-11-14)".

| § | Instead | Why |
|---|---|---|
| 12.1 | `registration_status` is `Ok` only when every value is what this exe would write, not only the command's path. | A value removed by another program, or a half-written registration, needs the repair too; the bar names the registered path either way. |
| 12.1 | Unregister also deletes a shared key (`.ext`, `.ext\OpenWithProgids`, `Applications`, `RegisteredApplications`) when it is left with no value and no subkey. | Leaves nothing behind that Register created; a key holding anything of another program stays. |
| 12.2 | Recent items are added only when the status is `Ok`; Unregister and Clear Recently Opened empty the jump list. | A stale registration's jump-list items would start the old path; VS Code clears both lists together. |
| 12.5 | A `MessageBoxW` with Yes / No ("Open the download page now?") and the URL in the text, not a button named after the action. | No task dialog: the platform crate's test executables have no common-controls-6 manifest (milestone 5 deviation 7.6). |
| 12.6 | Only this milestone's functions moved behind the trait; the helpers of milestones 5–8 stay free functions of `mdedit-platform::windows`. | They take window handles and WebView2 objects; moving them is work for the first non-Windows port. |
| 13.5 | The jump list and opened URLs are logged in e2e builds; the real-shell checks use test names and run only on opt-in. | BRIEF §4 and this milestone's isolation rules. |

## 6. Decisions made (please confirm)

1. **Where the command lives:** File > Settings > File types (W-1: "a Settings command"), with Register, Unregister and Default Apps…, acting at once (OK / Cancel do not undo them).
2. **Register opens Settings' Default Apps page at once** (W-1: "the app opens that Settings page"); Repair does not (the default choice is kept).
3. **`.txt` is registered for "Open with" only**, like `.md` and `.markdown` (an `OpenWithProgids` entry): no default is taken from anyone; the user chooses in Settings. W-1 names .txt, so it is included; there is no separate switch for it.
4. **The repair bar shows at every start** while the registration names another executable (also for a second copy kept on purpose); × hides it for the session; there is no "don't ask again".
5. **A new window with nothing stored is centred** on the primary monitor (VS Code); before, Windows chose.
6. **The last window closed** gives the next start its place (Notepad); a window closed maximized opens maximized.
7. **Clear Recently Opened also empties the jump list**, and so does Unregister (VS Code).
8. ~~`Applications\mdedit.exe` keeps the architecture's fixed name~~ *Changed by review F9:* the `Applications` key is named after the running exe's file name (the shell looks the app up by that name) and recorded (`Software\MDEdit\ApplicationsKey`), so Unregister removes it after a rename; a repair from a renamed copy moves it. Trade-off left: an unrelated program also called `mdedit.exe` that once got `Applications\mdedit.exe` through "Open with" is overwritten by Register and removed by Unregister.

## 7. Known gaps

- The real `.md` registration, a real double-click, the visible jump list and the browser opening the WebView2 page are manual checks (§2.2, §2.3).
- Two monitors of different scale were not tried (one monitor here); placement across monitors is covered by unit tests and injected work areas.
- No "don't ask again" on the repair bar for intentional second copies (decision 4).
- `SHAddToRecentDocs` evicts the oldest Recent items when the list is full: Windows does that for every program; it is why the jump list is a manual check.
- Not re-run by me: `run.mjs`, `run6.mjs`, `run7.mjs`, `run8.mjs`, the release build, fuzz (the coordinator runs them).

## 8. Blocking issues

None.

## 9. Shared desktop state touched (BRIEF §4)

Everything of the user's that this milestone touched, and how it was restored:

| What | Touched by | Restored / state now |
|---|---|---|
| `HKCU\Software\MDEditTest\unit-…`, `…\sandbox-…` (the tests' own keys) | Rust unit tests, e2e `registration` / `repair` | deleted at the end of each test (also on failure); `HKCU\Software\MDEditTest` does not exist now |
| `HKCU\Software\Classes\MDEditTest.Document`, `.mdetest`, `.mdetest2`, `Applications\mdedit-e2etest.exe`, `HKCU\Software\MDEditTest`, `RegisteredApplications\MDEditTest` (test names, real per-user classes key) | e2e `shell` (three runs) | removed by Unregister and `os-shellclean.ps1`; the snapshot after equals the one before (`shell-state-diff.txt`) |
| Windows' own records of the test type: `Explorer\FileExts\.mdetest` (Open-with list), `ApplicationAssociationToasts` values `MDEditTest.Document_.mdetest` and `Applications\mdedit-e2etest.exe_.mdetest`, `MuiCache` names of the two test exe copies | Windows, while the shell section ran | removed by `os-shellclean.ps1` (listed in the log). **Corrected by the review (F1):** Explorer also wrote `MuiCache` names of the `repair` copies and Program Compatibility Assistant entries *after* that cleanup and its snapshot, so they stayed (30 + 4 over all runs); see §10 for their removal and the new end-of-run cleanup |
| `Explorer\FileExts\.mdetest` left by the jump-list experiment (§9.1) and an empty `HKCU\Software\MDEditTest` left by the first e2e runs | experiment; e2e harness before a fix | found and removed by the shell section's first step (its "nothing registered before" check failed twice because of them, then passed); the harness now deletes the empty parent key |
| Windows Settings (Default apps page for MDEditTest) | e2e `shell` with `MDEDIT_E2E_DEFAULT_APPS=1`, once | opened by Register, pictured, closed with its close message (it was not open before); nothing changed in it. Settings itself then wrote caches: about 70 `MrtCache` / `MuiCache` resource-name entries of other apps and its own usage counters (`immersivecontrolpanel …\LU`). These are Windows' caches, recreated whenever Settings or Open with is shown; **left as they are** |
| Windows' Recent items, Explorer's Quick access and jump lists | the experiment of §9.1 | restored as described there; the e2e suite never calls `SHAddToRecentDocs` |
| The clipboard, theme, display settings, input language, default apps / UserChoice, the user's MDEdit settings and recovery folder | — | not touched (the e2e runs use their own settings, recovery and WebView2 folders and a fake clipboard; no UserChoice key changed: `fileexts.reg` equal before and after) |
| Files | e2e runs | only under `%TEMP%\mdedit-e2e9-*` (removed at the end) and the scratch folder; the experiment's folder under `mdedit\target\` was removed |
| Windows (desktop) | e2e runs | test windows, including one placed off-screen for a moment (the "second monitor" check); every process closed |

### 9.1 Incident: one jump-list experiment changed the user's Recent items (restored)

Before writing the jump-list code I ran one experiment: `SHAddToRecentDocs(SHARD_APPIDINFO)` for a
test file `exp-88115.mdetest` under the test AppUserModelID `MDEdit.Test`, with snapshots of the
Recent folder, the jump-list files and the relevant HKCU keys before and after.

- With the test file in the scratch folder (under `%TEMP%`), Windows recorded nothing (no Recent item,
  no jump-list entry): Windows ignores files in the temporary folder. The only change was
  `HKCU\…\Explorer\FileExts\.mdetest\OpenWithList` (a test extension; removed).
- With the file in a folder under `mdedit\target\` (outside `%TEMP%`), Windows did what a real open
  does, and more than I expected: it added the file and its folder to the Recent items, the MDEdit.Test
  jump list and Explorer's Quick access, and, because the Recent list was full, **it evicted the two
  oldest entries of the user's Recent items** (their registry entries in `Explorer\RecentDocs` and their
  two shortcut files in `%APPDATA%\Microsoft\Windows\Recent`).

Restored, checked against the snapshot taken just before:

| What | Restored how | Exact? |
|---|---|---|
| `HKCU\…\Explorer\RecentDocs` (`MRUListEx`, the two evicted values, our new value, `Folder\MRUListEx`, `Folder\1`, the `.mdetest` subkey) | re-imported the values exactly as the earlier export had them; our value and subkey deleted; checked nothing else changed in between | yes: the export after equals the export before |
| The two evicted shortcuts in the Recent folder (a folder shortcut and a file shortcut, both months old) | re-created with the same names, targets (found on disk) and modification times | same names, targets and times; one file's bytes differ (778 instead of 840 bytes: a shortcut written by `WScript.Shell` instead of the shell) |
| The experiment's own two shortcuts | deleted | yes |
| Explorer's jump lists (`f01b4d95cf55d32a`, `5f7b5f1e01b83767` in `AutomaticDestinations`) | the test folder removed with `IApplicationDestinations::RemoveDestination`; the test file removed from Quick access with its "Remove from Recent" verb; both lists then contain nothing of the test | entries yes; the files' bytes are Explorer's own rewrite |
| The MDEdit.Test jump list | `RemoveAllDestinations`, its file deleted | yes |
| Test registry keys (`MDEditTest.Document`, `.mdetest`, `FileExts\.mdetest`) | deleted | yes |

Consequence for the design: **`SHAddToRecentDocs` cannot be run end to end without touching the
user's Recent items irreversibly** (eviction), so the suite never calls it for real: the jump-list call
path is tested in isolation (the e2e build logs the call with its path and AppUserModelID), and seeing
the jump list is on the manual checklist. Shell tests use files under `%TEMP%`, which Windows never
adds to Recent items.


Two details the review added (F11): the two re-created shortcuts have the restore day's **creation**
time (their modification times are the old ones); and the "nothing changed in between" check of the
restore covered `RecentDocs` only, not the Recent folder or the jump-list files (the review found the
lists consistent afterwards).

One part is not byte-exact: Explorer's Quick access list file (`5f7b5f1e01b83767`) was not rewritten by Explorer after the removal and still holds the bytes of the removed entry; Quick access no longer shows it (checked through its shell folder).

## 10. Review fixes (2026-11-14)

The review (`6-milestones/M9-REVIEW.md`, "accept with fixes": 1 major, 11 minor) is answered on `main`
after `03afcb8`. Every finding is fixed or, where the isolation rules leave no automated way, put on the
manual checklist (§2.3).

| Finding | Fix | Test (fails on the old code) |
|---|---|---|
| **F1** (major) cache values left by every run | `os-shellclean.ps1` also cleans the Program Compatibility Assistant store; `-Work` must be a run folder (`mdedit-e2e9-*`) and matches `<folder>\` only; `-AllRuns` removes every run's values. `run9.mjs` ends with a final step (also when sections fail): six cleanups 5 s apart (Explorer writes late), then a snapshot compared with one taken at the start; `os-hkcu-snapshot.ps1` now exports `MuiCache` and the PCA store (always) and the whole per-user shell state with the shell section. A run that starts after a killed one removes the leftovers first. The values earlier runs left were removed (below). | `final`: "at the end nothing of the run is left: test keys, MuiCache, Program Compatibility Assistant store" (the old suite left 6–7 values per run). The last run: 7 cache values naming the run removed at the end; `MuiCache` and the PCA store equal before and after (`evidence/M9/state-diff.txt`); still 0 matching values after `run5.mjs`. |
| **F2** "another location" for a missing value | `Stale { moved }`: the status JSON has `reason: moved \| incomplete`; the bar and the Settings text say "Part of MDEdit's registration … is missing" for incomplete; "Repaired" no longer promises that files open with MDEdit. | Rust `status_finds_a_moved_executable_and_a_missing_value`, `a_moved_executable_is_stale_until_repaired` (reason); Vitest "an incomplete registration of this very copy does not claim another location"; e2e `repair`: a value removed → the bar says part is missing, Repair restores it. |
| **F3** hang on an unreachable share | `same_exe` compares strings first and opens the registered path only when it is local (not UNC, `GetDriveTypeW` not remote). The status is read at start on its own thread and cached; `session_init` waits for it (≤ 5 s) off the main thread; Register / Unregister / Repair refresh the cache; open and save read only the cache. | Rust `a_registered_path_on_a_share_is_never_opened` (`\\192.0.2.1\…` and a remote drive are never opened; under 1 s). Start-up path covered by `run9` / `run5` (unchanged results). |
| **F4** checklist gaps | §2.3 rewritten: the "recently opened items" setting and the `%TEMP%` rule up front; Windows 10's Default Apps page; the "How do you want to open" prompt (keep Notepad for .txt); `mdedit-settings.json` checked at step 9; after Unregister the `reg query` checks and what `.md` does; a second-copy step (× , no repair); five files at once and a double-click while the Open dialog is up (F12). | — |
| **F5** a killed run | `SIGINT` / `SIGTERM` / `SIGHUP` handlers run the cleanup synchronously; the shell section writes a marker (`%TEMP%\mdedit-e2e9-shell-running.json`) and removes it at its end; `run9.mjs` and `run5.mjs` find a leftover marker and clean up (`-AllRuns`); `-Work` refuses anything but a run folder. | Run start always sweeps; the marker path is exercised by the shell section of every opt-in run. |
| **F6** maximized before ever moved | `stored()` keeps `maximized` without a rectangle; such a window opens maximized over the default rectangle. | Rust `the_stored_rectangle_is_checked` (`{"maximized": true}`); e2e `geometry`: "a first window maximized before it was ever moved opens maximized next time". |
| **F7** a thread per move event | One `Debouncer` thread (`recv_timeout`) writes the settings 0.5 s after the last event. | Rust `a_drag_writes_once_after_it_ends` (200 pokes → one write). |
| **F8** empty pre-existing shared keys deleted | Register records the shared keys it created (`Software\MDEdit\CreatedKeys`, merged on repair); Unregister deletes a shared key only if recorded and empty. | Rust `unregister_deletes_shared_keys_only_when_it_created_them` (an empty pre-existing key survives register, repair, unregister). |
| **F9** fixed `Applications\mdedit.exe` | The key is the running exe's file name, recorded in `Software\MDEdit\ApplicationsKey`; a repair from a renamed copy moves it; Unregister removes the recorded one. Decision 8 updated. | Rust `a_renamed_executable_gets_its_own_applications_key`, `a_renamed_executable_moves_its_applications_key`. |
| **F10** non-ASCII paths in the harness | `regValues` (e2e) and the Rust tests' `dump` run `reg query` under `chcp 65001`. | Rust `register_writes_exactly_the_entries…` now uses `C:\Portable Tools\Grüße é\mdedit.exe`. |
| **F11** report details | §9.1: the shortcuts' creation time, and what the restore's "nothing changed" check covered. | — |
| **F12** untested paths | e2e `sequences`: five launches at once while nothing runs → one process, five windows. A double-click during a *native* dialog would show the real Open dialog, which writes Explorer's dialog view state (the `BagMRU` the review saw from `run5`), so it is on the checklist (step 10), with mixed-DPI monitors (step 16). | e2e "five launches at once (nothing running): one process, five windows, one per file". |

Not done, as instructed: the `Shell\BagMRU` / `Bags` view state that `run5.mjs`'s native-dialog checks
write (milestone 5's suite) is left as it is; it is Windows' folder-view memory for a test folder.

### Shared state touched by the fixes

| What | Before → after |
|---|---|
| `HKCU\…\Shell\MuiCache` values naming `\mdedit-e2e9-` (left by the builder's and the reviewer's runs) | exported to the scratch folder, then the matching values deleted: **30 removed**; re-exported and compared: 30 lines removed, 0 added, nothing else changed (247 → 217 values). 8 other values that mention "mdedit" (earlier milestones' e2e executables, not under a run folder) were left. |
| `HKCU\…\AppCompatFlags\Compatibility Assistant\Store` values naming `\mdedit-e2e9-` | same procedure: **4 removed**, nothing else changed (416 → 412 values). |
| `HKCU\Software\MDEditTest\unit-…` (Rust tests), `…\sandbox-…` and the test registration in the real classes key (e2e) | written and removed by the tests; `HKCU\Software\MDEditTest` does not exist afterwards. |
| The final `run9.mjs` (with the shell section) | `state-diff.txt`: `MuiCache`, the PCA store, `RegisteredApplications`, `FileExts`, `RecentDocs`, `ApplicationAssociationToasts`, `Software\MDEditTest`, the Recent folder and `AutomaticDestinations` equal before and after. Changed meanwhile by other programs, not by the tests: usage counters of a Windows broker app and one notification entry under `Software\Classes`, and two other programs' `customDestinations` files. A check after `run5.mjs`: still 0 `MuiCache` / PCA values naming a run folder. |
| Windows Settings, `SHAddToRecentDocs`, MDEdit's real names, default apps | not touched by the fixes. |

### Gates after the fixes

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties) | 409 of 409; must 0/828, should 0/180 (unchanged) |
| `cargo test --workspace` | 164 passed, 0 failed, 1 ignored (as before) |
| `npm test` | 108 of 108; `npm run check` clean |
| `node e2e/build.mjs` | built |
| `node e2e/run9.mjs` with `MDEDIT_E2E_SHELL_TESTS=1` | **65 of 65** (`evidence/M9/e2e9-log-review.txt`, `e2e9-results-review.json`, `state-diff-review.txt`) |
| `node e2e/run5.mjs` | 217 of 217; afterwards 0 `MuiCache` / PCA values naming a run folder, no `HKCU\Software\MDEditTest`, no marker file, no test process |
| Fuzz, `run.mjs`, `run6`–`run8`, release build | left to the coordinator |

Release-exe grep: the review notes that short literals such as `MDEdit.Document` and `MDEdit.App` are
stored as immediate values; search for `Markdown Document` or `MDEdit, a Markdown editor` instead.
`ApplicationsKey` and `CreatedKeys` are product strings now (expected in the release exe).
