# Milestone 5 report — files

Date: 2026-11-14. Base: commit 8854cf5. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 5:
encodings, Save As dialog with encoding, reopen with encoding, atomic save, watcher, undoable reload,
recovery, recent list, multi-window, single instance, command line, large-file path. **Ends with:**
end-to-end flows 1, 6, 7; a UTF-16 file with CRLF round-trips.

## Carried from milestone 4 (M4-REPORT "Carried to milestone 5")

| Item | Done | Where / test |
|---|---|---|
| **F4** closing a dirty window loses the edits | Done first. Rust intercepts every close (`CloseRequested`) and asks the page; a dirty document gets Save / Don't Save / Cancel ("Do you want to save changes to *name*?", Notepad's wording); Save of an untitled document goes through Save As; Cancel keeps everything; a page that does not acknowledge within 3 s gets a native "not responding — close anyway?" box, and a forced close keeps the recovery copy. File > Exit asks every window. | `src-tauri/src/app.rs` `close_requested`, `ui/src/app/files.ts` `closeRequested`; e2e `close` (11 checks) |
| **F5** the save drops metadata; links | `ReplaceFileW` keeps creation time, attributes, alternate data streams and ACL; a symbolic link is followed (it stays a link); a file with several hard links is written in place so every name sees the new content (decisions 1–2). | `crates/mdedit-platform/src/fs.rs` and its tests; e2e `meta` (hidden attribute, `Zone.Identifier` stream, creation time, through a save from the window) |
| **F9** errors as `{code, params}` | Every command of the app returns `CmdError {code, params}`; a failed write is `{status: "error", code, params: {path, detail}}` with `read-only`, `access-denied`, `in-use`, `disk-full`, `folder-missing`, `write-failed`; the page formats every message from `ui/src/strings/en.json`; Rust's own texts (native dialogs) come from the same file. | `src-tauri/src/error.rs`, `ui/src/strings/index.ts`; Vitest `strings.test.ts` |
| **F13** cold start | Measured with the e2e build (§3). The file is read and parsed on a worker thread started before the window is built; the commands wait for it (`session::Slot`); the watcher and the recent-list write come after the session is available. | `e2e/coldstart.ps1`, `src-tauri/src/timing.rs` (e2e-only marks) |

## 1. Done

| Architecture | What was built | Where |
|---|---|---|
| §8.3 atomic save | `write_atomically`: unique temp name created new, written, flushed; `ReplaceFileW` (no backup, ignore merge / ACL errors) for an existing file, `MoveFileExW(REPLACE_EXISTING \| WRITE_THROUGH)` as fallback, `MoveFileExW(WRITE_THROUGH)` for a new one; `ERROR_UNABLE_TO_MOVE_REPLACEMENT` finishes the move and never deletes the only copy; links per decisions 1–2; errors as codes. One implementation for the app and the CLI emit server; one save path (`wire::save`, prepare → write → commit). | `crates/mdedit-platform/src/fs.rs`, `src-tauri/src/files/save.rs` |
| §8.3 step 1, §8.4 | Disk stamp (length, time, hash). A save compares the bytes on disk with the stamp first and answers `conflict` when another program changed the file; the page asks Overwrite / Save As / Cancel. Watcher: `notify` + `notify-debouncer-full` (300 ms) on the parent folder, plus a check when the window gains the focus; `file-changed` once per change (`modified`, `deleted`, `renamed` with the new path, `unchanged`). Bars: Reload; with unsaved edits Reload (discard my changes) / Keep mine / Save As; deleted: Save / Save As (the document counts as unsaved); renamed: Follow the new name / Save / Save As. MDEdit's own saves are never reported. | `src-tauri/src/files/watch.rs`, `files/save.rs`, `ui/src/app/files.ts` |
| §8.4 reload | `doc_reload` makes the file's bytes the session's original (`Session::reload`, the arena stays) and returns the text; the page applies it as one undoable change (the handover's `applyParsed` in formatted view, one CodeMirror transaction in raw view) and makes it the clean state; Ctrl+Z brings back what the reload replaced. | `crates/mdedit-core/src/session.rs`, `ui/src/controller/index.ts` `applyIncoming` |
| §8.1 encodings | Save As: native `IFileSaveDialog` with an "Encoding" combo box (`IFileDialogCustomize`): UTF-8, UTF-8 with BOM, UTF-16 LE, UTF-16 BE, ANSI (the system code page from `GetACP`), plus the document's own code page; the BOM rules of B9. Status bar: the encoding (click: Save with Encoding… / Reopen with Encoding…, with common code pages) and the line endings (click: convert to CRLF / LF). The questions for characters the encoding cannot hold (Save as UTF-8 / Cancel) and for a lossy decode (Save As / Overwrite / Cancel). The system ANSI code page replaces the fixed windows-1252 of milestone 4. | `crates/mdedit-platform/src/windows/dialogs.rs`, `src-tauri/src/commands/files.rs`, `ui/src/app/files.ts`, `ui/src/app/editor.ts` |
| §8.5 recovery | Checkpoints 3 s after the last change, 20 s at the latest, on blur; `content.md` (UTF-8, the document's own line endings) and `meta.json` in `<local data>\recovery\<session id>\`, written atomically, with an exclusive `lock` held by the session. Deleted on save, on every close the page asks for, and when the document is back to the file. At start, folders whose lock can be opened are offered: the dialog lists each document (name, folder, time) with Restore / Discard, plus Restore all / OK / Later. A restore opens the original file as it is on disk and applies the recovered text as one unsaved, undoable change; nothing is written until the user saves; if the file changed on disk since the copy, the bar says so. A render-process crash reloads the page (`ProcessFailed`), which gets the last checkpoint back the same way and the keyboard focus. | `src-tauri/src/files/recovery.rs`, `docwin.rs` `restore`, `crates/mdedit-platform/src/windows/mod.rs`, `ui/src/app/files.ts` |
| §8.6 recent files | Ten paths in the settings file (portable next to the exe when writable, else `%APPDATA%\MDEdit`), newest first, compared without case, updated on open and save; File > Open Recent; a missing entry is removed when chosen; Clear. | `src-tauri/src/recent.rs`, `settings.rs` |
| §12.3, §7.6 windows | One window per document (`doc-<n>`), sessions per window (`session::Slot`, loaded on a worker thread). Opening rule: a file already open is focused; an untouched untitled window takes it; else a new window. Ctrl+N, Ctrl+O (multi-select), dropped `.md` / `.markdown` / `.txt` files, File > Exit. | `src-tauri/src/docwin.rs`, `app.rs` |
| W-3, §12.3 command line, single instance | `mdedit.exe [--raw] [file …]`: one window per file, none → untitled; `tauri-plugin-single-instance` 2.5.5 forwards later launches (their arguments and folder; relative paths resolved there); a missing file keeps its name and is created by the first save. | `src-tauri/src/app.rs` |
| F-10, B19 large files | Unchanged rule (above 2 MiB → raw view with the bar); now covered end to end with a 2,098,152-byte file: edit in raw view, save, switch to formatted. | e2e `large` |
| §7.6 close, F-7 | See F4 above. | |
| §11.4 dialogs and bars | A modal dialog (`role="dialog"`, focus kept inside, Esc = cancel, access keys with or without Alt) and info bars with actions, one per topic. A one-item menu bar with the File menu (WAI-ARIA menu, Alt+F) until milestone 6. | `ui/src/shell/dialog.ts`, `bars.ts`, `menu.ts`, `App.svelte` |
| §11.8 strings | `ui/src/strings/en.json` holds every text of this milestone; `t`, `label` (access keys), `errorText`. | `ui/src/strings/` |

## 2. "Ends with"

All shown on the real application (release build with the `e2e` feature), driven by WebdriverIO over
tauri-driver 2.x (installed into the scratch directory, `MDEDIT_TAURI_DRIVER`) and Edge WebDriver
157.0.4341.46. Clicks and keys are WebDriver actions (trusted input into the page); a window is closed
with the `WM_CLOSE` its close button sends; what is checked is read from the disk and from the page.
Run: `node e2e/build.mjs`, then `node e2e/run5.mjs --evidence <dir>` from `mdedit/`. Evidence:
`6-milestones/evidence/M5/e2e5-log.txt`, `e2e5-results.json`, `flow7-after-renderer-crash.png`, `native-not-responding.png`.

Last run: **all 197 checks passed** (~6 min).

| Flow | What is checked | Result |
|---|---|---|
| **Flow 1** (open, title without `*`, Save, bytes unchanged) | All 77 C6 files (the encoding and line-ending matrix: UTF-8 ± BOM, UTF-16 LE / BE ± BOM, windows-1251 / 1252, LF / CRLF / CR / mixed, with and without final line ending, trailing blank lines, empty and whitespace-only) and 4 C5 documents. Eight files per launch on one command line: one window each (W-3); each window is checked through WebDriver's window switching, then File > Exit closes them all. | 103 of 103 |
| **Flow 6** (external change) | Changed outside while clean → reload bar → Reload → new content, clean. Edit, changed outside → conflict bar → "Reload (discard my changes)" → the file's content, clean → **Ctrl+Z brings the discarded edit back** (dirty). Changed outside again → Keep mine → Ctrl+S asks before overwriting; nothing written while asking; Overwrite writes mine; our own save is not reported. Deleted outside → bar, title `*` → Save re-creates the file. Renamed outside → bar names the new name → Follow → title follows, clean. No page errors. | 14 of 14 |
| **Flow 7** (crash recovery) | Edit, wait: a recovery copy exists within 3 s, the file is untouched. **Kill the process** → file untouched → start again (untitled): the dialog offers `flow7.md` → Restore all → the edit is back in that window, unsaved (`*flow7.md`), the restored bar shows, **nothing written to the file**; Ctrl+Z shows the disk version (clean), Ctrl+Y the edit; Don't Save → no copy left, file never written. **Kill only the render process** (found through the process tree) → the window reloads by itself with the edit back (title `*flow7.md`, picture in the evidence) → a real Ctrl+S in that page saves the recovered edit. | 17 of 17 |
| **UTF-16 with CRLF** | `c6/utf16le-bom-crlf-final.md` and `c6/utf16be-crlf-final.md` (no BOM): status bar shows "UTF-16 LE" / "UTF-16 BE" and "CRLF"; type in a paragraph, End, Enter, a new paragraph; **undo all; save: byte-identical**. Then the same edits and save: still UTF-16 in the same byte order, BOM kept (LE) / still none (BE), **CRLF everywhere** (no lone CR or LF), every line outside the edited block unchanged, clean after the save. | 14 of 14 |
| Close prompt (F4) | Dirty window: the prompt "Do you want to save changes to close-test.md?"; Cancel keeps window and edits; Don't Save closes (the app ends) and leaves the file as it was; Save writes exactly the edit and closes; a clean window closes without a prompt; an untitled window: Save → Save As → new file `Written in an untitled window\r\n` (UTF-8 without BOM, CRLF, final line ending). | 11 of 11 |
| Metadata (F5) | A hidden file with a `Zone.Identifier` stream and a set creation time, edited and saved from the window: still hidden, stream and creation time kept, no temporary file left. | 5 of 5 |
| Encodings | Untitled → Save As UTF-16 LE: `FF FE` + text + CRLF; the window takes the new name; status bar "UTF-16 LE"; Save with Encoding UTF-8: no BOM; Save As cancelled: nothing happens. windows-1252 file (detected as the ANSI code page): typing "Ω" → Save asks; nothing written while asking; Save as UTF-8 → UTF-8 without BOM. windows-1251 file → Reopen with windows-1251 → Cyrillic text, clean. | 11 of 11 |
| Windows, single instance, command line | A second launch hands its file over and exits (code 0); the file opens in a new window of the first process; the same file again opens nothing new; a relative path is resolved in the second launch's folder; `--raw` from a second launch opens in raw view; Ctrl+N; Ctrl+O in the untouched untitled window loads the file there; recent files newest first; Exit closes all. | 10 of 10 |
| Large file | 2,098,152 bytes: raw view with the large-file bar; an edit saves only that change; Ctrl+/ switches to formatted view (~2.4 s). | 3 of 3 |
| Native dialogs | With no test answer queued, the real Save As dialog appears (title "Save As", an "Encoding:" box, checked through its child windows) and is cancelled: nothing chosen; the real Open dialog likewise. A page that does not answer a close: after 3 s the native box "This window is not responding. Close it anyway? …"; No keeps the window; Yes closes it, the recovery copy stays for the next start, the file is never written. (`os-dialog.ps1` answers by posting the button's command; no input.) | 9 of 9 |

The milestone 4 suite (`node e2e/run.mjs`) passes on the new build as well: flows 3 and 4, raw-view
open, the 500 KB paragraph (p95 28 ms), toggle times, and the reload check, which now finds the last
checkpoint restored as an unsaved edit (`evidence/M5/m4-suite/`).

## 3. Gates

| Gate | Result |
|---|---|
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | 409 of 409 cases pass; **must 0/828, should 0/180** (unchanged); P-01 … P-14 and P-17 ok (64 runs); P-15, P-16 not implemented in the runner |
| `cargo test --workspace` | all pass: 98 tests in 15 test binaries (among them platform `fs` 6, src-tauri 10) |
| `npm test` (ui) | 28 of 28 (4 files); `npm run check` 0 errors, 0 warnings |
| `node drivers/coder-2/fuzz.ts` 1 / 2 / 3 | 488 saves each; 1 / 0 / 2 failures (`0393`; —; `0316`, `0470`): the same fidelity warnings as on the base, no crash, no new kind |
| `npm run tauri:build` | builds `target/release/mdedit.exe` (12.5 MB; milestone 4: 11.1 MB) |
| End-to-end, milestone 4 suite (`node e2e/run.mjs`) | all checks pass (`evidence/M5/m4-suite/`): flows 3 and 4, raw-view open, 500 KB paragraph p95 28 ms, reloads |
| End-to-end, milestone 5 suite (`node e2e/run5.mjs`) | 197 of 197 (§2; `evidence/M5/e2e5-log.txt`) |

### Cold start (F13, NF-1)

Measured with `e2e/coldstart.ps1` on the e2e build (the release build plus the test-only switches;
own WebView2, recovery and settings folders): process creation until the document window becomes
visible, which `window_ready` does after the page has rendered the document. The e2e build also
writes the app's own marks (ms since process creation). The machine was busy (browser, other
WebView2 hosts); the milestone 4 build was measured interleaved with this one in the same session.

| Document | Milestone 4 build, warm medians of 3 rounds | Milestone 5 build, warm medians |
|---|---|---|
| ripgrep guide (40 KB) | 1,560 / 1,724 / 1,325 ms | 1,862 / 1,652 / 1,504 ms |
| prose-500k (500 KB) | — | 1,625 ms |
| untitled | — | 1,399 ms |

Marks of the milestone 5 build (40 KB, typical run): `main` 20–45 ms, `setup` 40–90 ms, document
**loaded 56–126 ms** (500 KB: 119–148 ms), **window built 1,000–1,400 ms**, `session_init` +230–350 ms
(page load), payload sent +15–35 ms, window shown +60 ms (500 KB: +220 ms). So:

- Reading and parsing the file is now entirely off the critical path: it ends long before WebView2
  has created the window (milestone 4 did it in `setup`, before the window was built).
- About 1 s is WebView2's own start inside `WebviewWindowBuilder::build` (as prototype P7 found), and
  ~0.25–0.35 s is the page loading its main bundle. The difference between the two builds is within
  the noise of this machine (±300 ms between rounds).
- NF-1 (< 1.5 s) is met in quiet rounds and missed in busy ones on this slow CPU. What is left to win
  is in the page (a smaller main bundle: lazy `@codemirror/view`, milestone 4 deviation 5), for
  milestone 10.

## 4. Tests added

- **mdedit-platform** `fs`: `attributes_streams_and_creation_time_are_kept` (hidden attribute, `Zone.Identifier` stream, creation time through `write_atomically`; the milestone 4 rename failed all three), `a_second_hard_link_sees_the_new_content`, `a_symbolic_link_stays_a_link_to_the_new_content` (skips itself where symbolic links are not permitted), error codes in the read-only and missing-folder tests.
- **src-tauri**: `files::save` (a change is seen, a touch that keeps the bytes is not, a missing file), `files::recovery` (only copies of ended sessions are offered; a live copy cannot be discarded; adopt and delete), `recent` (newest first, no duplicates without case, ten, unknown settings keys kept), `strings`, `session` (a reloaded page gets the last checkpoint back as an edit; a loading slot waits; a changed untitled window is no longer "untouched"), `app` (command line), `commands::files` (Save As encoding list and selection).
- **ui** (Vitest): controller `applyIncoming` — a reload is one undoable change in both views, a recovered text is an unsaved edit, a deleted file keeps the document dirty until saved; `strings.test.ts` (placeholders, access keys, a message for every error code Rust reports).
- **e2e** (`mdedit/e2e/run5.mjs`, `files.mjs`): `close`, `flow1`, `meta`, `flow6`, `flow7`, `utf16`, `enc`, `windows`, `large`, `native` (§2). Helpers: `os-close.ps1` (WM_CLOSE to a window; no input), `os-shot.ps1` (PrintWindow picture of a window), `os-dialog.ps1` (finds a native dialog of the app, lists its texts, answers it by posting a button command), `coldstart.ps1` (cold start with the app's own marks). The milestone 4 suite (`run.mjs`) now gives each session its own recovery folder, settings and single-instance id, and its reload check expects the last checkpoint back.

## 5. Deviations

Each is also in ARCHITECTURE.md, marked "(milestone 5, 2026-11-14)".

| § | Instead | Why |
|---|---|---|
| 7.3 | Save As is `doc_save_dialog` then `doc_save {path, encoding}` (not a `saveAs` flag); `doc_restore`, `doc_reopen`, `doc_follow`, `recovery_discard`, `close_ack`, `app_exit`, `recent_list` added; `session_set_format` not built; `session_close` has no `discard` flag. | The dialog runs without holding the session; the snapshot is taken after the user chose; one save path for Save and Save As. |
| 7.6 | The "not responding" fallback is a Yes / No message box ("Close it anyway? … No keeps waiting"), not Wait / Close buttons. | `MessageBoxW` has no such pair; a task dialog needs common controls 6, which the platform crate's test executables do not declare (they would not start). |
| 8.1 | "Save with encoding…" saves at once (VS Code's command) instead of setting the encoding for the next save. Save As without touching the encoding box keeps the file's encoding and BOM exactly. The Open dialog is the platform module's own `IFileOpenDialog`, not `tauri-plugin-dialog`. | Fewer states (no "encoding chosen but not saved"); a BOM-less UTF-16 file saved under a new name stays as it was; one dialog implementation, no extra plugin or permissions. |
| 8.3 | Hard links are written in place (decision 2). No "recovery copy first, then overwrite in place" fallback for folders that refuse a temporary file. | VS Code / Notepad behaviour; the fallback would write the user's file non-atomically, against this milestone's data-safety rule; such a save fails visibly and the document stays dirty. |
| 8.5 | A restore applies the recovered text on top of the file as it is on disk now (one undoable, unsaved change); `session_init` reports `restore` (no `restoredFrom`). The dialog has Restore / Discard per document plus Restore all / OK / Later. | Ctrl+Z shows the disk version; nothing on disk changes until the user saves; undecided copies stay. |
| 11.4 | Until milestone 6: a one-item menu bar (File) and the encoding and line-ending fields of the status bar, as plain DOM components. | This milestone's commands (Save As, Open Recent, encodings, Exit) need a place; milestone 6 replaces them. |
| 12.3 | Window geometry is not stored; new windows take Windows' default position. | §16 puts window geometry in milestone 9. |
| 13.5 | Native file dialogs are answered by `e2e_dialog_answer` in `e2e` builds; closing a window is a `WM_CLOSE`; the render-process crash is checked from outside (window title, a window picture, a real Ctrl+S sent only while the window is in front) because WebDriver keeps answering "tab crashed" for that page. The `e2e` build also reads `MDEDIT_LOCAL_DATA`, `MDEDIT_SETTINGS_DIR`, `MDEDIT_INSTANCE` and `MDEDIT_E2E_TIMING`. | WebDriver cannot drive native dialogs or see a crashed page again; the tests must never touch the user's data or meet the user's running MDEdit. |

## 6. Decisions made (please confirm)

1. **Symbolic links:** a save follows the link and replaces its target; the link stays a link (VS Code and Notepad write through links).
2. **Hard links:** a file with more than one hard link is written in place, so every name keeps seeing the same file (VS Code and Notepad write in place). Its new size is reserved first (a full disk fails before anything is overwritten), and the flushed temporary file keeps the complete new content until the write is done. The guarantee there is "the new content is on disk, under the name or in the temporary file", not "old or new under the name".
3. **The close prompt** is Notepad's: "Do you want to save changes to *name*?" with Save (default) / Don't Save / Cancel. Don't Save deletes the recovery copy.
4. **"Save with encoding…"** saves at once (VS Code). For an untitled document it opens Save As with that encoding selected.
5. **Save As keeps the encoding exactly unless the box is changed** (a UTF-16 file without BOM stays without one); choosing an entry applies B9's BOM rule.
6. **A clean document changed on disk is not reloaded silently**: the bar offers Reload, as §8.4 says (VS Code reloads silently; Notepad asks).
7. **A file deleted or renamed outside** keeps the document open and marks it unsaved (title `*`), with Save / Save As (and Follow the new name for a rename). Following the new name makes it clean again if there were no edits.
8. **Reload detects the encoding again** unless the document was reopened with a forced one.
9. **Recovery dialog:** per document Restore / Discard; Restore all; OK sends the decisions; Later (and Esc) keeps everything for the next start. A restored document goes into the untitled window that asked, if it is untouched; further ones open new windows.
10. **Restore applies the copy as an edit on top of the file on disk**, so Ctrl+Z shows the disk version; if the file changed on disk since the copy was made, the bar warns that saving replaces that version.
11. **After a render-process crash** the reloaded page gets the last checkpoint back (edits after it, at most 20 s, are lost, as §1 and §15 state) and the keyboard focus.
12. **Ctrl+O from an untouched untitled window loads the file there** (§12.3); Ctrl+N always opens a new window. Dropped `.md`, `.markdown` and `.txt` files open by the same rule; other dropped files are ignored until milestone 7.
13. **Recent list** shows full paths, numbered 1–9 for the first nine; "Clear Recently Opened" at the end (VS Code's wording).
14. **The status-bar encoding list** offers the Unicode encodings, then common code pages (windows-1250 … 1258, ISO-8859-2 / 15, KOI8-R, IBM866, Shift_JIS, EUC-JP, GBK, Big5, EUC-KR); the system code page is marked "ANSI".
15. **File menu until milestone 6:** New, Open…, Open Recent, Save, Save As…, Save with Encoding…, Close, Exit (Alt+F opens it).

## 7. Known gaps

- **Browser-process failure** (`ProcessFailed` with `BROWSER_PROCESS_EXITED`): the window is dead; only the recovery copy (offered at the next start) protects the edits. Re-creating the webview is not built.
- **Windows shutdown or logoff** with unsaved documents does not prompt; the recovery copies (at most 20 s old) are offered at the next start.
- **Window geometry** (UI-6) and the **jump list** (`SHAddToRecentDocs`, F-9) are milestone 9; the File menu, the status-bar fields and the dialogs are plain components until milestone 6's shell (strings are already in `en.json`).
- **Network drives:** the focus check is built; not tried on a mapped drive (none on this machine).
- **Saving to a file another MDEdit window has open** is allowed; that window then shows the external-change bar.

## 8. Blocking issues

None.

## 9. Review fixes (2026-11-14)

The review (`6-milestones/M5-REVIEW.md`, "accept with fixes", 0 blockers, 3 majors, 13 minors) is
answered on `main` after `877b850`. Every finding is fixed; none is deferred.

| Finding | Fix | Test (fails on the old code) |
|---|---|---|
| **F1** (major) "Save with encoding" on a lossy file wrote U+FFFD without asking | The core's lossy rule no longer depends on whether an encoding is named: any save over the document's own file that would write anything but the original bytes returns `needs-lossy-confirm`; only Save As to another file (`otherFile`) skips it. Decision 4 stays (Save with encoding saves at once), now behind the question. | Core `f1_a_lossy_document_is_asked_about_before_any_save_over_its_file` (unedited and edited, with an encoding named; own encoding still writes the original bytes; another file and "overwrite" go through). e2e `review`: Latin-1 file reopened as UTF-8, Save with encoding UTF-16 LE through the status-bar menu → the lossy question, nothing written, Cancel leaves the file. |
| **F2** (major) a forced encoding survived a save in another encoding | After every successful save the session's forced encoding is the encoding just written when detection would read those bytes differently (`forced_after_save`), else none; Reload, the watcher and the recovery meta data use it. | `the_encoding_written_is_forced_only_where_detection_would_miss_it`; e2e `enc`: windows-1251 file → Reopen with windows-1251 → Save with encoding UTF-8 (both through the status-bar menu) → another program appends Cyrillic → Reload → the text reads correctly, status bar "UTF-8". |
| **F3** (major) "Follow the new name" bound to a changed file silently | `doc_follow` compares the renamed file's hash with the stamp: equal → follow, clean; different → the old stamp stays (the next save answers `conflict`), the page shows the change bar and the document stays unsaved. | e2e `flow6`: renamed, changed at the new name, Follow → conflict bar and `*`; Ctrl+S asks; Cancel; the other program's line is still there. |
| **F4** a restored copy of an open file opened a second window | Restore goes into the window that has the file when it was never changed (the page reloads and applies it); otherwise that window is focused and the copy stays for the next start (a bar says so). | e2e `review`: crash with an edit, the file opened again, Restore all → one window, `*twice.md`, edit present. |
| **F5** the page supplied file paths | Save As keeps the chosen path in the session and gives the page a token (`doc_save {target}`); `doc_follow` uses the watcher's reported path; `doc_open {recent}` accepts only recent-list entries; `recovery_resolve` only offered ids. Every command was checked: the others take no path (`doc_reopen` an encoding label, the rest nothing or the document). The page may listen to events but not emit them (`core:event:allow-listen` / `allow-unlisten` instead of `core:event:default`). | e2e `review`: a made-up Save As target, `doc_open` of `C:\Windows\win.ini` and `plugin:event\|emit` are all refused. |
| **F6** `e2e_dialog_answer` in the release build | The command and its queue exist only with the `e2e` feature (two command lists). | Release `mdedit.exe` contains none of `e2e_dialog_answer`, the `MDEDIT_*` test switches or `allow-title` (checked with `grep -a`; the e2e executable contains each). |
| **F7** the hard-link safety copy was deleted on failure and never offered | Once the in-place write has started, a failure keeps the flushed temporary file and names it in the error (the bar says where the complete text is); the next successful save removes it; at start, temporary files next to recent files are offered with the recovery copies ("a save that did not finish"); Restore first writes their text into a recovery copy, then removes them. The residual risk (a power loss mid-write leaves a mix under the name; the complete text is in the offered file) is in §8.3. | `a_failed_in_place_write_keeps_its_safety_copy` (another handle locks the file, so the write fails after the open: the copy is kept and named, `leftover_temporaries` finds it, the next save removes it). |
| **F8** replace/move errors all `write-failed`; files held open could not be saved | HRESULT `0x8007xxxx` → Win32 code before classifying; 1175 counts as `in-use`. A file held open with read and write sharing (not delete) is written in place, as Notepad does, with the F7 safety copy; without write sharing the save fails as `in-use`, untouched, nothing left. | `a_file_held_open_with_write_sharing_is_saved_in_place` (both cases). |
| **F9** a checkpoint in flight during a save | The page numbers its checkpoints; a save carries the last number sent; Rust drops older checkpoints after a successful save, and the page counts a copy only for a checkpoint after the save. | `a_checkpoint_sent_before_a_save_is_dropped`. |
| **F10** the symbolic-link test passed without testing | `#[ignore = "needs permission to create symbolic links …"]`: it shows as **ignored** in every gate run; run with `--ignored` it fails where it cannot create a link. It now also covers a relative link and a link in another folder. **Still not run on a machine that can create links** (this account cannot). | — |
| **F11** the change bar did not turn into the conflict warning | The bar is redrawn when the dirty flag flips. | e2e `flow6`: typing turns it into the conflict warning, Ctrl+Z turns it back. |
| **F12** a bound name without a file was never watched or checked | Watched from the start; a file that appears is reported; a save over it answers `conflict`. | e2e `review`: a file created at the bound name → bar; Ctrl+S asks; Cancel leaves the other program's file. |
| **F13** robustness | A page that crashes three times within a minute is not reloaded again (native message; the copy stays). A command waiting for a closed window's session fails instead of waiting for ever. The disk hash is FNV-1a (stable). e2e gaps: Save with encoding and Reopen now go through the status-bar menu with real clicks; File > Exit is tested with two dirty windows. The missing C4 corpus is noted in §13.5. | `a_command_waiting_for_a_closed_window_fails`; e2e `enc` and `review` (Exit: both windows ask, Cancel keeps one with its edit, Don't Save leaves the other file as it was). The crash-loop guard has no test (it needs a page that crashes on load). |

Commits: `e41ac86` F1, `e29adac` F2, `9da4e97` F3, `1ca0975` F5 and F6, `c7e070a` F4, F7, F8 and F10,
`e1472a8` F9, F11, F12 and F13, `3131f59` end-to-end checks, then this report and the architecture notes
(each marked "(milestone 5 review fixes, 2026-11-14)").

Gates after the fixes (final state):

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties) | 409 of 409; **must 0/828, should 0/180** (unchanged); P-01 … P-14 and P-17 ok (64 runs); P-15, P-16 not implemented in the runner |
| `cargo test --workspace` | 103 passed, 0 failed, **1 ignored** (the symbolic-link test, F10) |
| `npm test` (ui) | 28 of 28; `npm run check` 0 errors, 0 warnings |
| Fuzz seeds 1 / 2 / 3 | 1 / 0 / 2 failures (`0393`; —; `0316`, `0470`): the same fidelity warnings as on the base |
| `npm run tauri:build` | builds `target/release/mdedit.exe` (12,504,064 bytes); it contains no `e2e_dialog_answer`, no `MDEDIT_*` test switch and no `allow-title` (F6) |
| `node e2e/run5.mjs` | **217 of 217** (`evidence/M5/e2e5-log.txt`; the 20 new checks are in `review`, `enc` and `flow6`) |
| `node e2e/run.mjs` (milestone 4 suite) | all checks pass (`evidence/M5/m4-suite/`) |

Left open: the symbolic-link test has still not run anywhere (no machine here can create links);
the crash-loop guard of F13 has no automated test.
