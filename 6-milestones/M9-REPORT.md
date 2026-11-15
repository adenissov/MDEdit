# Milestone 9 report — Windows integration

Date: 2026-11-14. Base: commit f886164. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 9:
registration, repair, Default Apps link, jump list, missing-runtime dialog, window geometry (§12.1–12.5;
W-1 … W-6, F-9, UI-6, TC-5). **Ends with:** "On a clean Windows machine: copy the exe, register,
double-click a `.md` file, see the jump list; move the exe and get the repair prompt."

*Work in progress; this report is kept current as the milestone goes.*

## Shared desktop state touched (BRIEF §4)

### Incident: one jump-list experiment changed the user's Recent items (restored)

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

(Further shared state touched is listed below as the work goes.)
