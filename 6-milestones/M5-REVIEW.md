# Milestone 5 review: files

Date: 2026-11-14. Commit range: `8854cf5..8a93b55` on `main` (the later commit `a4f4f2d` only touches `PROCESS-FLOW.html`). This review follows `6-milestones/REVIEW-BRIEF.md`. The builder's report is `6-milestones/M5-REPORT.md`.

## 1. Verdict

**Accept with fixes.**

The "Ends with" holds up, and so does most of the data-safety work:
- Flows 1, 6 and 7 pass on the real window.
- The UTF-16 CRLF round trip passes.
- The close prompt works, including File > Exit with two dirty windows (Cancel in one keeps it and its edits).
- The atomic save keeps attributes, streams and creation time.
- A failed write leaves the file and the session as they were.
- The watcher never reloads by itself, and every reload is undoable.
- The e2e build is properly isolated from the user's data.

I reran every gate and both end-to-end suites; all are green.

Three major findings must be fixed before milestone 6 builds on this. Each one writes the wrong bytes or the wrong encoding to the user's file without the question the design promises, and each was reproduced on the real application:
- **F1:** "Save with encoding" on a lossy-decoded file replaces the undecodable bytes with U+FFFD without the lossy question.
- **F2:** an encoding forced by "Reopen with encoding" survives a save in another encoding, so the next Reload and the next restore decode the file wrongly.
- **F3:** "Follow the new name" binds the document to the renamed file without checking it, so a change another program made there is overwritten silently by the next save.

All three are small fixes.

Counts: **0 blockers, 3 majors, 13 minors.**

## 2. Gate results (rerun by the reviewer)

| Gate | Result |
|---|---|
| `cargo build --release -p mdedit-cli -p mdedit-test-runner` | ok |
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | 409 of 409 cases pass. **must 0/828, should 0/180** (unchanged). P-01 to P-14 and P-17 ok (64 runs each). P-15 and P-16 are not implemented in the runner. |
| `cargo test --workspace` | All pass: 98 tests, the same count as the report. The symbolic-link test skips itself on this machine (see F10). |
| `npm test` (ui) | 28 of 28 (4 files) |
| `node drivers/coder-2/fuzz.ts` 1 / 2 / 3 | 488 saves each. Failures: 1 (`0393`), 0, and 2 (`0316`, `0470`). These are the same fidelity warnings as on the base and the report; there are no crashes. |
| `npm run tauri:build` | Builds `target/release/mdedit.exe` (12,462,080 bytes) |
| `node e2e/build.mjs` then `node e2e/run5.mjs` | **197 of 197** checks pass (flow 1 103/103, close 11, meta 5, flow 6 14, flow 7 17, utf16 14, enc 11, windows 10, large 3, native 9) |
| `node e2e/run.mjs` (milestone 4 suite on the new build) | All checks pass. Raw 500 KB paragraph: p95 28.4 ms. Toggles on 500 KB: 492, 132, 169 and 445 ms. F5, Ctrl+R and Ctrl+Shift+R as OS keys keep the edits; a page reload brings the last checkpoint back. |
| Release binary | Contains none of the e2e environment switches (`MDEDIT_LOCAL_DATA`, `MDEDIT_SETTINGS_DIR`, `MDEDIT_INSTANCE`, `MDEDIT_E2E_ARGS`, `MDEDIT_E2E_TIMING`; `MDEDIT_WEBVIEW_DATA` is read but ignored) and no `allow-title` capability. It **does** contain the `e2e_dialog_answer` command, which is registered and answers an error (F6). |

## 3. Findings

### F1 (major): "Save with encoding" on a lossy-decoded file writes U+FFFD over the original bytes without asking

- **Where:**
  - `mdedit/ui/src/app/files.ts:150-153` (`saveWithEncoding` saves to the same file with `saveAs`);
  - `mdedit/src-tauri/src/commands/files.rs:52-54` (`encoding` becomes the core's `saveAs`);
  - `mdedit/crates/mdedit-core/src/session.rs:240`, where the lossy question is skipped whenever `save_as` is set.
- **What is wrong:** the core's rule "a lossy document asks before it is overwritten" exempts every save that names an encoding. That made sense while an encoding only came with Save As to another file. Decision 4 now sends it for the **same** file as well: "Save with encoding…" saves at once, and so does Save As onto the document's own path. The undecodable bytes are replaced with U+FFFD on disk, and nobody is asked.
  - The info bar even says "Saving without changes keeps the file as it is", which holds for Ctrl+S but not for this command.
  - The same happens through the emit server: `save` with `save_as` set on a lossy session writes `EF BF BD` with no `needs-lossy-confirm`.
- **Failure scenario (reproduced in the app):**
  1. A Latin-1 file `Caf\xE9 and na\xEFve` is opened.
  2. The user tries "Reopen with encoding → UTF-8". The document is lossy and the bar says so.
  3. Then "Save with encoding → UTF-16 LE", the usual next step when trying to fix an encoding.
  4. The file becomes `FF FE …` with two U+FFFD characters. The `é` and `ï` bytes are gone, and no dialog was shown.

  On a CJK system code page (932/936), lossy detection is common without any reopen.
- **Suggested fix:**
  - In `doc_save`, when the target is the document's own file and the session is `lossy`, ask the lossy question whatever `encoding` says. The cleanest place is the core: pass "same file" into `prepare_save`, and skip the question only for Save As to another path.
  - Add an e2e check and a core test for it.

### F2 (major): an encoding forced by "Reopen with encoding" survives a save in another encoding; Reload and restore then decode the file wrongly

- **Where:**
  - `mdedit/src-tauri/src/session.rs:192-202` (`saved` keeps `forced`);
  - `mdedit/src-tauri/src/commands/files.rs:242` (`doc_reload` decodes with `s.forced`);
  - `files.rs:314` and `docwin.rs:60` (the recovery copy's `forcedEncoding` is used at restore).
- **What is wrong:**
  - `forced` is set by "Reopen with encoding" and never cleared or updated. A later Save As or "Save with encoding" in another encoding writes the file in the new encoding, but the session still decodes it with the old one.
  - After a save in a legacy code page that is not the system's, the opposite happens: decision 8 re-detects on reload, B9 can only find the ANSI code page, and the file comes back as mojibake.
- **Failure scenario (reproduced in the app):** this is the standard way to fix a mis-detected file.
  1. Open a windows-1251 file, which shows as windows-1252.
  2. Reopen with windows-1251, which shows Cyrillic correctly.
  3. Save with encoding UTF-8. The file on disk is now correct UTF-8.
  4. Another program changes the file (a `git pull`), and the user clicks **Reload**. The document shows `РџСЂРёРІРµС‚` instead of `Привет`, the status bar says windows-1251, and the document counts as clean.
  5. Every Cyrillic character typed from then on is written as a windows-1251 byte into a UTF-8 file, which is now in two encodings. ASCII edits happen to round-trip, so the damage can go unnoticed.

  A restore after a crash does the same thing, because the recovery copy's meta data carries the stale `forcedEncoding`.
- **Suggested fix:**
  - After every successful save, set `forced` to the encoding just written whenever it was forced, or the user chose it (Save As with a changed box, "Save with encoding"). Leave it `None` otherwise.
  - Write that into the recovery meta data.
  - Test: reopen with an encoding, save as UTF-8, change the file outside, Reload. The text must be correct.

### F3 (major): "Follow the new name" binds to the renamed file without comparing it, so the next save silently overwrites another program's change there

- **Where:** `mdedit/src-tauri/src/commands/files.rs:281-295` (`doc_follow` reads only the new file's stamp) and `ui/src/app/files.ts:361-369` (`unmarkDirty`).
- **What is wrong:**
  - `doc_follow` takes the stamp of whatever is now at the new path as "the file as MDEdit knows it", without checking that its bytes are the ones MDEdit last read or wrote (the old `stamp.hash`).
  - The page then makes the document clean.
  - The session's `original_bytes` and `original_text` still describe the old content. A save after that passes the §8.3 step 1 conflict check, because the stamp is the new file's own, and writes MDEdit's version over it.
  - The watcher does not help either: before the follow it watches the old name only, so a change to the new name is never reported.
- **Failure scenario (reproduced in the app):**
  1. A file is renamed outside (a sync tool, `git mv` plus an edit, or a script that renames and rewrites). The bar offers "Follow the new name".
  2. Another program appends a line to the new name.
  3. The user clicks Follow. The title shows the new name, clean, and no bar.
  4. The user types a word and presses Ctrl+S. **The other program's line is gone.** No conflict dialog appeared.
- **Suggested fix:**
  - In `doc_follow`, compare the new file's hash with the old stamp.
  - If they differ, keep the old stamp (so the next save answers `conflict`) and report `modified`, so the page shows the reload or conflict bar.
  - Only make the document clean when the bytes are the same.

### F4 (minor): a recovered copy of a file that is already open opens a second window on the same file

- **Where:** `mdedit/src-tauri/src/docwin.rs:185-191`. Only `Opening::File` looks for a window that already has the path; `Opening::Restore` does not.
- **Failure scenario (reproduced):**
  1. MDEdit crashes with an edit in `twice.md`.
  2. The user double-clicks `twice.md` again. Its window opens (clean) and shows the recovery dialog offering `twice.md`.
  3. Restore all. A second window `*twice.md` appears next to the clean `twice.md`.

  The two windows hold different versions of one file. A save in either makes the other show the change bar, so nothing is lost silently, but it is confusing. Notepad and VS Code have one tab per file.
- **Suggested fix:** when the restored copy's `originalPath` is open in a window, restore into that window if it is clean and unedited (apply the text there, as a reloaded page does). Otherwise focus it and say so.

### F5 (minor, security; fix before milestone 7): the webview supplies the paths MDEdit writes to

- **Where:**
  - `mdedit/src-tauri/src/commands/files.rs:37-38` (`doc_save {path}`);
  - `files.rs:282` (`doc_follow {path}`);
  - `files.rs:188` (`doc_open {path}`).
- **What is wrong:** §7.3 designed Save As as `doc_save {saveAs: true}`, so the path chosen in the native dialog never left Rust. Deviation 7.3 moved it into the webview: `doc_save_dialog` returns the path, and the page sends it back. As a result, any script in the page can:
  - write the document's bytes to any path the user can write (`doc_save {path}`, or `doc_follow {path}` followed by a save);
  - read any text file (`doc_open {path}`).

  NF-3 says the webview has no direct file access. The strict CSP leaves no script-injection path today, so this is defence in depth, but milestone 7 brings rendered HTML, links and images.

  A related point: `core:event:default` also lets one page `emit_to` another window's `reload-page` or `file-changed` listeners.
- **Suggested fix:**
  - Keep the chosen Save As path in the session (or behind a one-time token returned by `doc_save_dialog`).
  - Let `doc_follow` use the path the watcher reported (store it in `Reported`).
  - Limit `doc_open {path}` to entries of the recent list (other opens go through the dialog, the command line or a drop).
  - Consider dropping `core:event:default` for the page and listening only to Rust's own events.

### F6 (minor): the test-only `e2e_dialog_answer` command is compiled into the release build

- **Where:** `mdedit/src-tauri/src/app.rs:192` and `mdedit/src-tauri/src/commands/shell.rs:69-76`. The release `mdedit.exe` contains the command name and its "not an end-to-end build" error.
- **What is wrong:** the command is inert in a release build: it returns an error, and the queue is filtered with `cfg!(feature = "e2e")` when read. However:
  - ARCHITECTURE §7.3 and §13.5, as amended by the builder, say "in `e2e` builds only" and "the shipped build has none of this";
  - a test hook that a future edit could switch on by mistake does not belong in the shipped command table.
- **Suggested fix:** register the handler only under `#[cfg(feature = "e2e")]` (two `generate_handler!` lists), and put `#[cfg]` on the function and on the `dialog_answers` field.

### F7 (minor): the in-place hard-link write deletes its safety copy on failure, and nothing ever offers that copy after a crash

- **Where:** `mdedit/crates/mdedit-platform/src/fs.rs:95-96` and `fs.rs:112-121`.
- **What is wrong:** decision 2 says that, for a file with several hard links, the flushed temporary file holds the complete new content until the in-place write is done. The code does not keep that promise:
  - If `write_all`, `set_len` or `sync_all` fails after the overwrite has started (a network share dropping, an I/O error), `fail(e, false)` **removes** the temporary file. By then the old content may already be partly overwritten.
  - After a crash or power loss in the middle of the write, the only complete copy is `.<name>.<pid>-<n>.mdedit-tmp`. Nothing at the next start finds or offers it, and the recovery copy may be up to 3 s older than the save, or missing entirely if the user saved within 3 s of the first edit.

  Compared with Notepad and other editors that truncate and write in place, the design is still no worse, and I accept decision 2. The guarantee as documented is not what happens, though.
- **Suggested fix:**
  - Once `write_in_place` has opened the target, keep the temporary file on any error and name it in the error parameters.
  - Before an in-place write, also write the recovery copy synchronously (the page's snapshot is at hand), or record the temp path in the recovery meta data, so the next start can offer it.
  - Document the residual risk in §8.3.

### F8 (minor): errors from `ReplaceFileW` and `MoveFileExW` all report `write-failed`, and a file another program holds open with read/write sharing cannot be saved at all

- **Where:** `mdedit/crates/mdedit-platform/src/fs.rs:42-55` and `fs.rs:139-141`. A `windows::core::Error` converted to `io::Error` carries the HRESULT (for example `0x80070020`, shown as `os error -2147024864`), so `raw_os_error()` never equals 5, 32 or 112. The mapping also lacks `ERROR_UNABLE_TO_REMOVE_REPLACED` (1175).
- **Failure scenario (reproduced):**
  - A file is held open by another program with `FileShare.ReadWrite` but not `Delete`, as log viewers and some sync tools do. Ctrl+S fails with "could not be saved: … used by another process", code `write-failed` rather than `in-use`.
  - Notepad saves such a file, because it writes in place.
  - The document stays dirty and nothing is lost, but the user cannot save there at all.
- **Suggested fix:**
  - Map HRESULT `0x8007xxxx` to its Win32 code before classifying, and treat 1175 and 32 as `in-use`.
  - Consider falling back to the in-place write of decision 2 when the replace fails only because the target cannot be deleted. That path already has the flushed temporary file as a safety net, once F7 is fixed.

### F9 (minor; found by reading, not reproduced): a checkpoint in flight during a save can leave a stale recovery copy behind a clean document

- **Where:** `mdedit/ui/src/app/files.ts:80-97` (`fire` does not hold `busy`, and sets `hasCopy` after its await) and `mdedit/src-tauri/src/commands/files.rs:308-310` (a checkpoint creates a new copy when `s.recovery` is `None`).
- **What is wrong:** suppose the checkpoint command is queued on the session lock just before Ctrl+S's `doc_save`, and the save wins the lock.
  - `saved()` deletes the copy, then the checkpoint creates a new one with the pre-save text and sets `last_checkpoint`.
  - The page is clean and never sends `recovery_discard`, because `saved()` reset `hasCopy` before the in-flight `fire` set it again.
  - If the process then crashes, the next start offers that text. A renderer crash re-applies `last_checkpoint` as an unsaved edit on top of the saved file.

  The window is small, and twelve timed attempts here did not hit it. The impact is a stale or misleading offer, not lost text.
- **Suggested fix:** give `recovery_checkpoint` a sequence or generation number that `doc_save` advances, and drop older checkpoints in Rust. Alternatively, run checkpoints inside `editor.exclusive`.

### F10 (minor, test honesty): the symbolic-link test passes without testing anything where links cannot be created

- **Where:** `mdedit/crates/mdedit-platform/src/fs.rs:288-293`.
- **What is wrong:** on this machine (no developer mode, not elevated), `symlink_file` fails, so the test prints to captured stderr and returns as passed. Decision 1 (save through a symbolic link) has therefore never been exercised in the gates here, and the report counts the test as passing. Neither `mklink` nor the test could create a link in this session.
- **Suggested fix:**
  - Mark the test `#[ignore]` with a reason, or make the skip visible in the report.
  - Verify decision 1 once on a machine with developer mode, including a link to another folder and a relative link.

### F11 (minor): a "Reload" bar shown while the document was clean does not turn into the conflict warning when the user starts typing

- **Where:** `mdedit/ui/src/app/files.ts:315-318`.
- **What is wrong:** F-8 asks the warning to flag the conflict when there are unsaved edits. Here the bar keeps the plain "Reload" from when it appeared. After typing, Reload replaces the edits without the "discard my changes" wording. Ctrl+Z brings them back, so nothing is lost.
- **Suggested fix:** re-render the "disk" bar when the dirty flag flips.

### F12 (minor): a path bound to a file that did not exist is never watched or conflict-checked

- **Where:**
  - `mdedit/src-tauri/src/commands/files.rs:44-50` (the check is skipped without a stamp);
  - `mdedit/src-tauri/src/docwin.rs:83` (no watcher without a stamp).
- **Failure scenario:**
  1. `mdedit.exe notes.md` is run while `notes.md` does not exist (review F12 of milestone 4, now fixed).
  2. While the user types, another program creates `notes.md`.
  3. Ctrl+S replaces it with no question and no bar.
- **Suggested fix:**
  - Treat "no stamp" as "expected absent". In the pre-save check, a file that now exists answers `conflict`.
  - Watch the parent folder from the start.

### F13 (minor, robustness): smaller issues found in the code

Each was found by reading the code.
- **No guard against a render-process crash loop.** `mdedit/crates/mdedit-platform/src/windows/mod.rs:31-45` reloads on every `RENDER_PROCESS_EXITED`. A page that crashes on load reloads forever. Stop after two or three crashes within a minute and show a native message (the recovery copy stays).
- **A blocking-pool thread can wait forever.** `mdedit/src-tauri/src/session.rs:229-235`: `Slot::with` waits on the condition variable while the state is `None`, so a command that obtained the `Arc<Slot>` before `session_close` or `Destroyed` took the session waits forever. Return an error once the slot has been closed (a `closed` flag).
- **The stored hash is not stable across Rust versions.** `mdedit/src-tauri/src/files/save.rs:21-25` uses `DefaultHasher`, whose algorithm the standard library does not promise to keep. The value is persisted (`savedHash` in `meta.json`), so after an update a restore may claim that the file changed on disk. This errs on the safe side; a fixed hash (for example `xxh3` or SHA-256) avoids it.
- **The end-to-end suite has two gaps:**
  - "Save with encoding" and "Reopen with encoding" are called through `window.mdedit.files…` instead of the status-bar menu;
  - File > Exit is checked only with clean windows. (The reviewer checked Exit with two dirty windows: each asks, and Cancel keeps its window.)

  `ARCHITECTURE.md` §13.5 flow 1 names C4, which does not exist in `corpus/`; the builder used C6 and four C5 documents instead, which is reasonable but not stated.

### Carried from milestone 4 (F4, F5, F9, F13)

| Item | Status | Notes |
|---|---|---|
| **F4** close prompt | **Done** | `CloseRequested` is intercepted for every window. Save, Don't Save and Cancel all behave as Notepad's. An untitled document goes through Save As. A failed or cancelled save keeps the window. The 3 s not-responding fallback works on the real window. Exit asks every window; the reviewer checked two dirty windows, and Cancel in one kept it with its edits. |
| **F5** metadata and links | **Done, with two caveats** | The hidden attribute, `Zone.Identifier` stream and creation time are kept (unit test and e2e). The unique temporary name is used, and a read-only target is refused. Hard links are written in place (verified here, also with the other name held open by a reader). The caveats: F7 (safety copy) and F10 (the symbolic-link case is unverified on this machine). |
| **F9** one host path, errors as codes | **Done** | One `write_atomically` (platform crate) and one `wire::save` serve the app and the emit server. All commands return `{code, params}`, and the page formats every message from `en.json`. The code mapping misses HRESULTs (F8). The app's own layer (conflict check, path, stamp, recovery deletion) is still app-only and covered only by e2e, which is acceptable. |
| **F13** cold start | **Done (measured)** | The file is read and parsed on a worker thread before the window is built. `coldstart.ps1` and the timing marks show about 1 s inside WebView2's own start. NF-1 is met only in quiet rounds; the bundle split is left for milestone 10, as the report says. |

### The builder's decisions and deviations

- **Decisions:**
  - **1 (symbolic links followed):** right, but unverified here (F10).
  - **2 (hard links in place):** acceptable. It is no worse than editors that write in place, and better thanks to the flushed temporary file, but see F7. A crash or power loss mid-write leaves the name holding a mix of old and new bytes, with the complete new text only in an unlisted temporary file.
  - **3, 6, 7, 9, 11, 12, 13, 14, 15:** reasonable and match Notepad, VS Code or GitHub conventions.
  - **4 ("Save with encoding" saves at once):** VS Code's behaviour, but it opened F1.
  - **5 (Save As keeps the encoding exactly unless the box is changed):** sensible, and consistent with B9's "Save uses the original encoding and BOM".
  - **8 (reload re-detects unless forced):** right in principle; F2 is the gap in it.
  - **10 (restore on top of the disk version):** good. Ctrl+Z shows the disk version and nothing is written; the warning works.
- **Deviations:**
  - **7.6 (Yes / No box), 8.5 (restore as an edit), 11.4 (interim DOM menu and status fields), 12.3 (no geometry until milestone 9) and 13.5 (e2e switches, `WM_CLOSE`):** justified.
  - **8.1 (own `IFileOpenDialog`, no `tauri-plugin-dialog`):** good. It means one dialog implementation and no plugin permission.
  - **8.3 (no "recovery copy, then in place" fallback for folders that refuse a temporary file):** I agree; a visible failure is safer.
  - **7.3 (Save As as two calls with the path through the webview):** the reason (the dialog runs without holding the session) is valid, but it can be met without letting the page choose the path (F5).
- **What will make milestones 6–10 harder:**
  - F5, before milestone 7's HTML and images enlarge the page's attack surface;
  - F6;
  - F2's encoding state, which milestone 6's Settings and status bar will build on.

  The rest (the windows and slots, the recovery layout, strings in `en.json`, one dialog module in the platform crate) is a good base for milestones 6 and 9.

### Honesty

- `drivers/coder-2` is unchanged in this range. It still runs the real `DocController`, commands and transactions. Its saves go through the shared `mdedit_core::wire::save` (prepare, write, commit) and the shared `mdedit_platform::fs::write_atomically`, which are the same functions `doc_save` calls. The only app-specific glue around them is the request key (`encoding` becomes `saveAs`), the conflict check, the path and the stamp, which the e2e suite covers.
- No test was weakened, skipped or special-cased. `3-tests/` and the runner are untouched. The only self-skipping test is F10.
- The e2e harness drives the real page with WebDriver's trusted input. It answers native dialogs only in the e2e build, and posts `WM_CLOSE` or button commands without sending input. The one OS key press (flow 7) is sent only while the app's window is in front. Each session gets its own WebView2 folder, recovery folder, settings and single-instance id; the reviewer confirmed this and found nothing left in `%TEMP%` after the runs.

## 4. "Ends with" and what the reviewer tried

All of this ran on the real application: the e2e build from `8a93b55`, with WebDriver for input, separate data folders, and every process closed afterwards. The reviewer's probes are in the scratch directory (`m5rev/rev5.mjs`, and `m5rev/fs/emit*.mjs` for the shared write through the emit server).

| Case | Result |
|---|---|
| Builder's `run5.mjs` (flows 1, 6, 7, UTF-16 CRLF, close, meta, encodings, windows, large, native) | 197 of 197 |
| Builder's `run.mjs` (milestone 4 flows 3 and 4, reloads) | All pass |
| Lossy file, Ctrl+S without edits | Original bytes kept |
| Lossy file, Save with encoding UTF-16 LE | **U+FFFD written, no question (F1)** |
| Reopen with windows-1251, Save with encoding UTF-8, external change, Reload | **Mojibake, encoding windows-1251 (F2)** |
| Renamed outside, then changed there, then Follow, edit, Ctrl+S | **Other program's change overwritten, no question (F3)** |
| Crash with an edit, start again with the same file, Restore all | **Two windows on one file (F4)** |
| File held open with `FileShare.ReadWrite` (no Delete), then Ctrl+S | Refused, code `write-failed`, document stays dirty, no temporary file left (F8) |
| Same with `FileShare.ReadWrite, Delete` | Saved |
| Hard link: save through one name; save while the other name is held open by a reader; held without write sharing | The other name sees the new content; saved; refused with `in-use` and content unchanged |
| File > Exit with two dirty windows; Cancel in one, Don't Save in the other | Both ask; the cancelled window stays with its edit; the process lives on |
| Checkpoint racing Ctrl+S, 12 timed rounds | No stale copy seen (F9 is from reading the code) |
| Symbolic link | Not possible on this machine (F10) |

## 5. Requirement coverage

| Req. | Status | Notes and untested edges |
|---|---|---|
| F-1 open and save `.md`, `.markdown`, `.txt` | Met | Open dialog filters, drop and command line. |
| F-2 one document per window; a second file opens a new window | Met | An untouched untitled window takes the file. A restored copy can duplicate an open file (F4). |
| F-3 encodings | **Partly met** | Detection, BOM rules, Save As box, status bar, unmappable question and reopen all work. F1 (lossy) and F2 (stale forced encoding) are open. Not tested: a CJK system code page; UTF-16 files above 64 KiB in the app. |
| F-4 line endings | Met (for this milestone) | CRLF round trip in UTF-16 LE and BE; the status-bar field and convert command exist. Line and column wait for milestone 6. |
| F-5 round-trip fidelity | Met | Flow 1 on 77 C6 files and 4 C5 files, byte-identical. |
| F-7 `*` and the close prompt | Met | Includes untitled documents, Exit and the not-responding fallback. Windows shutdown or logoff does not prompt (known gap; recovery copies cover it). |
| F-8 external change, conflict, delete, rename | **Partly met** | Reload, conflict, delete and rename work, and the reload is undoable. Open: F3 (follow), F11 (stale bar), F12 (missing file). Not tested: network drives; editors that save by rename to a backup and then a new file split across the 300 ms debounce. |
| F-9 recent files | Met (menu) | Jump list is milestone 9. |
| F-10 large-file path | Met | 2,098,152 bytes: raw view, an edit saves only that change, the switch to formatted works. |
| F-11 crash recovery | Met | Checkpoint 3 s after the last change (20 s at most), on blur; kill of the process and of the renderer; untitled copies offered; nothing on disk changes. See F2 (restore encoding), F4, F7 and F9. Not tested: power loss; a browser-process failure (known gap). |
| W-3 command line, `--raw` | Met | Several files, a relative path resolved in the second launch's folder, a missing file kept by name. |
| W-4 double-click, drop, "Open with" | Met for drop and forwarding | Registration is milestone 9. Dropped `.md`, `.markdown` and `.txt` only. |
| W-5 settings | Met (recent list only) | Portable next to the exe when writable, else `%APPDATA%`; atomic; unknown keys kept. |
| NF-1 cold start | Partly met | About 1.4–1.9 s on this machine (builder's measurement); about 1 s is WebView2's own start. Milestone 10. |
| NF-3 security | Mostly met | CSP and capability unchanged. The webview supplies write and read paths (F5). A test command is in the release build (F6). |
| NF-4 atomic save | Met, with stated exceptions | Flushed temporary file plus `ReplaceFileW`, write-through moves, `ERROR_UNABLE_TO_MOVE_REPLACEMENT` handled. Hard links are in place by decision (F7). |
| TC-7 strings in one file | Met | Every text of this milestone is in `en.json`, including Rust's native dialogs. |

## 6. What I could not verify

- **Power loss or a bug-check during a save,** in either the `ReplaceFileW` path or the in-place hard-link path (F7). Both rest on the code and on the documented behaviour of NTFS and the Win32 calls.
- **Symbolic links** (F10): this account cannot create them.
- **A full disk, a removed USB drive and a network share:** not available. The full-disk path rests on the code (the temporary write fails first; the in-place path reserves the length first).
- **The checkpoint and save race** (F9): not hit in 12 timed rounds.
- **A CJK system code page,** Windows shutdown or logoff with dirty windows, and two simultaneous launches from Explorer (multi-select and Enter). The single-instance plugin retries `FindWindow` for 1 s, which covers the usual case.
- **Cold start:** not re-measured; I used the builder's numbers.

I did not modify code, tests or documentation. `PROCESS-FLOW.html` is modified in the working tree by someone else; I did not touch it. The gates rebuilt `target/release` and `target/e2e` as the brief prescribes. I removed the two `%TEMP%\mdedit-driver-*` folders the runner left from my gate run; every other process and folder my runs started is gone.
