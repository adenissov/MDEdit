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

(pending: final run)

## 3. Gates

(pending)

## 4. Tests added

- **mdedit-platform** `fs`: `attributes_streams_and_creation_time_are_kept` (hidden attribute, `Zone.Identifier` stream, creation time through `write_atomically`; the milestone 4 rename failed all three), `a_second_hard_link_sees_the_new_content`, `a_symbolic_link_stays_a_link_to_the_new_content` (skips itself where symbolic links are not permitted), error codes in the read-only and missing-folder tests.
- **src-tauri**: `files::save` (a change is seen, a touch that keeps the bytes is not, a missing file), `files::recovery` (only copies of ended sessions are offered; a live copy cannot be discarded; adopt and delete), `recent` (newest first, no duplicates without case, ten, unknown settings keys kept), `strings`, `session` (a reloaded page gets the last checkpoint back as an edit; a loading slot waits; a changed untitled window is no longer "untouched"), `app` (command line), `commands::files` (Save As encoding list and selection).
- **ui** (Vitest): controller `applyIncoming` — a reload is one undoable change in both views, a recovered text is an unsaved edit, a deleted file keeps the document dirty until saved; `strings.test.ts` (placeholders, access keys, a message for every error code Rust reports).
- **e2e** (`mdedit/e2e/run5.mjs`, `files.mjs`): `close`, `flow1`, `meta`, `flow6`, `flow7`, `utf16`, `enc`, `windows`, `large` (§2). Helpers: `os-close.ps1` (WM_CLOSE to a window; no input), `os-shot.ps1` (PrintWindow picture of a window), `coldstart.ps1` (cold start with the app's own marks). The milestone 4 suite (`run.mjs`) now gives each session its own recovery folder, settings and single-instance id, and its reload check expects the last checkpoint back.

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
- **The 3-second "not responding" path** has no end-to-end test (it needs a frozen page).
- **Network drives:** the focus check is built; not tried on a mapped drive (none on this machine).
- **Saving to a file another MDEdit window has open** is allowed; that window then shows the external-change bar.

## 8. Blocking issues

None.
