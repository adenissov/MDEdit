# Milestone 4 review: raw view and handover

Date: 2026-11-14. Commit range: `62b7bd3..783f91c` (on `main`). This review follows `6-milestones/REVIEW-BRIEF.md`. The builder's report is `6-milestones/M4-REPORT.md`.

## 1. Verdict

**Accept with fixes.**

The "Ends with" holds up:
- The caret and scroll stay stable on a toggle.
- Undo works across toggles.
- Flows 3 and 4 pass on the real window.

They also survived the extra cases tried here: tables, code blocks, nested and mixed lists, nested quotes, footnotes, front matter, a caret on syntax, selections, a CRLF file, undo and redo after a raw edit in both views, and a dirty toggle. The positions code is careful work.

Three major findings must be fixed. All three are in the window and the save path, not in the handover.
- **F1:** one press of F5 or Ctrl+R throws away every unsaved edit and leaves a dead window.
- **F2:** the atomic write never flushes the file to disk.
- **F3:** the core commits a save before the file has been written. After a failed save, it believes the save happened.

F1 and F2 are small fixes. F3 is a small refactor, and milestone 5 builds Save As on that code, so it must come first.

Counts: **0 blockers, 3 majors, 10 minors.**

## 2. Gate results (rerun by the reviewer)

| Gate | Result |
|---|---|
| `cargo build --release -p mdedit-cli -p mdedit-test-runner` | ok |
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | 409 of 409 cases pass. **must 0/828, should 0/180** (unchanged). P-01 to P-14 and P-17 ok (64 runs each). P-15 and P-16 are not implemented in the runner. |
| `cargo test --workspace` | All pass, including core 15, the posmap tests 5, the runner suites, and the `src-tauri` save test. |
| `npm test` (ui) | 21 of 21 (3 files) |
| `node drivers/coder-2/fuzz.ts` 1 / 2 / 3 | Seed 1: 1 failure (`0393.md`). Seed 2: 0. Seed 3: 2 failures (`0316.md`, `0470.md`). All are fidelity warnings; there are no crashes. I reran the same seeds on the base commit `62b7bd3` in a temporary worktree and got **identical** results, so nothing regressed. The report names `0393` and `0470` for this gate but leaves out seed 3's `0316`, which is also there on the base. |
| `npm run tauri:build` | Builds `target/release/mdedit.exe` |
| `npm run check` (svelte-check, not a gate) | 0 errors, 0 warnings |
| Builder's end-to-end suite (`node e2e/run.mjs`, freshly built e2e executable) | **All checks pass**, with numbers like the builder's evidence. The 500 KB paragraph in raw view: p95 42.6 ms. Toggle times on 500 KB: 441, 165, 170 and 330 ms. |

## 3. Findings

### F1 (major): F5 or Ctrl+R reloads the webview, loses all unsaved edits and leaves a dead window

- **Where:** `mdedit/src-tauri/src/app.rs:69-75`, and `mdedit/src-tauri/src/commands/doc.rs:95` (`s.opened.take()`).
- **What is wrong:**
  - WebView2's browser accelerator keys are still on. ARCHITECTURE §9.4 says the platform layer turns `AreBrowserAcceleratorKeysEnabled` off at window creation. Wry exposes this as `with_browser_accelerator_keys`, which defaults to true. Nothing turns it off, and the frontend's key handler (`ui/src/app/editor.ts` `onKey`) does not cancel F5 or Ctrl+R either.
  - A reload runs `session_init` and `doc_payload` again. `doc_payload` serves the document only once, so the reloaded page fails.
- **Failure scenario (reproduced):**
  1. Open a file and type in formatted view. The title shows `*`.
  2. Press F5 as a real key press from the OS, sent only after checking that the MDEdit window was the foreground window.
  3. The page reloads. The window shows only "MDEdit could not start: the document was already sent", and the edits are gone. Ctrl+R behaves the same way.
  4. The file on disk is untouched, but the window can no longer edit or save anything.

  Notepad users press F5 out of habit, because in Notepad it inserts the date and time.
- **Suggested fix:**
  - Turn browser accelerator keys off at window creation with `with_webview`, as §9.4 says. Also cancel F5, Ctrl+R, Ctrl+Shift+R, Ctrl+P and Ctrl+F in the `keydown` handler as a fallback.
  - Make `doc_payload` able to answer a reload: at least the loaded document, and the last checkpoint once milestone 5 has one. §8.5 needs this anyway for a renderer crash (`ProcessFailed` leads to a reload), and the take-once design would break that too.
  - Add an end-to-end check. WebDriver's own F5 is not delivered as a browser accelerator; the reviewer only reproduced it with an OS key press.

### F2 (major): the atomic write never flushes, so a power loss after a save can leave the file empty or zeroed

- **Where:** `mdedit/src-tauri/src/files/save.rs:7-14`. The same pattern is in the CLI's own copy at `crates/mdedit-cli/src/server.rs:199`.
- **What is wrong:**
  - `std::fs::write(&tmp)` is followed by `std::fs::rename(&tmp, path)`, with no `sync_all` (`FlushFileBuffers`) on the temporary file before the rename.
  - §8.3 step 2 requires the flush because the rename is the commit point: once it is done, the original file is gone.
  - NTFS journals the rename but not the data. After a crash or power loss within the lazy-writer window, the file under the user's name can have the right length but contain zeros or nothing.
  - The report calls this the "simple form" and defers `ReplaceFileW` to milestone 5, but leaves out the flush, which is independent of `ReplaceFileW`.
- **Failure scenario:** a laptop battery dies, or Windows bug-checks, a second or two after Ctrl+S. NF-4 ("no data loss") is broken in the worst way: the old version is gone as well.
- **Suggested fix:** use `File::create_new` + `write_all` + `sync_all` on the temporary file before the rename, and `MOVEFILE_WRITE_THROUGH` for the rename where possible. Keep a single implementation shared by the app and the CLI (see F9).

### F3 (major): the core commits a save before the file is written, so a failed write still counts as saved

- **Where:** `mdedit/crates/mdedit-core/src/session.rs:207-225`, which updates `encoding`, `original_bytes`, `original_text`, `lossy`, `dominant` and `mixed_eol` and adopts the new generation. The host writes only afterwards, in `src-tauri/src/commands/doc.rs:171` and `crates/mdedit-cli/src/server.rs`. On `Err` from `write_atomically`, nothing is rolled back.
- **What is wrong:** after any failed write (a read-only file, a file locked by another program, a full disk, a missing folder), the session believes the file holds the bytes that were never written:
  - the encoding chosen in Save As is kept;
  - the `lossy` flag is cleared, which turns off the "needs lossy confirm" protection for the next save;
  - `original_bytes` and `original_text` describe a file that does not exist.
- **Failure scenario (reproduced through the emit server, which is the same `Session::save`):**
  1. Open a UTF-8 file.
  2. Save with `save_as: "utf-16le"` while the file is read-only. The result is "Access is denied", and the file is unchanged.
  3. Clear read-only and do a plain save of an edit. The file is written as **UTF-16LE with a BOM**, although the user never saved as UTF-16 successfully.

  In the app the same path is reachable as soon as milestone 5 wires up the Save As dialog with an encoding, and the `DiskStamp` and recovery-copy deletion of §8.3 step 5 would build on the same mistaken state.
- **Suggested fix:** split the save in two:
  - `prepare_save`: emit, guard and encode, returning the bytes plus the pending state;
  - `commit_save`: called by the host only after a successful write, which applies the encoding, original bytes and text, the line-ending statistics, `lossy` and the rebase generation.

  Add a test: a failed write, then a plain save, must produce the original encoding.

### F4 (minor; must be closed in milestone 5): closing a dirty window loses the edits without a prompt

- **Where:** `src-tauri/src/app.rs`. There is no close interception; §7.6 describes the close sequence and F-7 requires the prompt.
- **What is wrong:** the builder lists this as a known gap. I rate it minor *for this milestone*:
  - closing is a deliberate action;
  - §16 puts dialogs and recovery in milestones 5 and 6;
  - nothing in milestone 4's "Ends with" depends on it.

  However, milestone 4 is the first build that edits real files, so the gap is now real data loss. It should be the first item of milestone 5, ahead of encodings. A stop-gap is cheap: a `CloseRequested` handler that asks the webview for `controller.dirty` and shows a native Yes / No / Cancel.
- **Failure scenario:** type for ten minutes, click X, and the work is gone. There is no recovery copy yet (F-11).

### F5 (minor; milestone 5): the rename-based save drops file metadata and breaks links

- **Where:** `mdedit/src-tauri/src/files/save.rs:9-10`.
- **What is wrong (reproduced):** saving a hidden file that has a `Zone.Identifier` stream and a second hard link has these effects:
  - the Hidden attribute is removed;
  - the alternate data stream is deleted;
  - the creation time is reset;
  - the hard link keeps the old content.

  A symbolic link would be replaced by a regular file. The temporary name `.<name>.mdedit-tmp` is fixed and visible: a stale one from a crash stays forever, and a read-only stale one blocks every save of that file.

  A read-only target is handled correctly: the save is refused, the file is unchanged and no temporary file is left.
- **Suggested fix:** milestone 5's `ReplaceFileW` (§8.3) covers the attributes, streams and creation time. Also use a unique temporary name (`tempfile`-style, as §8.3 says), resolve symbolic links to their target before replacing, and decide (and document) what happens to hard links.

### F6 (minor): the capabilities and navigation filter are broader than §9.4

- **Where:**
  - `mdedit/src-tauri/capabilities/default.json:6` (`"core:default"`, unchanged since milestone 0 but live now that real documents load);
  - `mdedit/src-tauri/src/app.rs:74` (`on_navigation`).
- **What is wrong:**
  - §9.4 grants "only the event permissions and MDEdit's own commands". `core:default` also grants:
    - `core:image:allow-from-path`, which lets the webview read any image file on disk and so contradicts NF-3's "no direct file access";
    - tray creation;
    - menu creation and `set-as-window-menu`;
    - window and monitor queries.
  - `on_navigation` also allows any `http://localhost:*` URL in release builds. That rule only serves the dev server.

  The strict CSP and the formatted view writing no `href` or `src` mean there is no attack path in milestone 4. This is defence in depth for milestone 7, which brings HTML, links and images.
- **Suggested fix:**
  - Replace `core:default` with `core:event:default` (plus `core:window:allow-title` only in the `e2e` build: `e2e/app.mjs` reads the title through `plugin:window|title`).
  - Restrict the `localhost` rule to `cfg(debug_assertions)`.

### F7 (minor): undoing a raw-view visit moves the caret to where it was before the visit

- **Where:** `mdedit/ui/src/controller/index.ts:318-322`. `applyParsed` is dispatched before the mapped selection is set, so the history event's "selection before" is the formatted selection from *before* the visit.
- **Failure scenario (reproduced):**
  1. Open a file. The formatted caret is at the start (here the front matter is node-selected).
  2. Toggle, edit a paragraph near the end in raw view, and toggle back. The caret is correctly in that paragraph.
  3. Press Ctrl+Z. The edit is undone correctly, but the selection jumps to the front matter and the view scrolls to the top, so the user does not see what was undone.

  VS Code, Word and GitHub's editor put the caret at the undone change.
- **Suggested fix:** set the mapped selection first, with `addToHistory: false`, then dispatch the `applyParsed` transaction. Alternatively, set the selection to the start of the replaced middle inside that transaction.

### F8 (minor): `session_set_dirty` calls can arrive out of order and leave a wrong `*`

- **Where:**
  - `mdedit/ui/src/ipc-tauri.ts:45-46` (`void invoke(...)`, fire and forget);
  - `mdedit/src-tauri/src/commands/doc.rs:187` (async, `spawn_blocking`, which does not guarantee order).
- **What is wrong:** two fast flips (type a character, then Ctrl+Z, then type again within milliseconds) are separate invocations that may take the session lock in either order. The title can then show "clean" while the document is dirty. This is a theoretical race and was not reproduced. It matters more once milestone 5's close prompt or recovery fallback reads `s.dirty` on the Rust side.
- **Suggested fix:** send a sequence number and ignore older ones in Rust, or make the command synchronous (synchronous commands run in order on the main thread).

### F9 (minor, honesty and design): the app and the contract driver share the controller but not the host layer

- **Where:**
  - `src-tauri/src/commands/doc.rs` against `crates/mdedit-cli/src/server.rs`;
  - two `write_atomically` functions;
  - two sets of JSON shaping (`eol_exceptions`, `probes`, `warnings_json`, the save reply);
  - different request keys (`saveAs` against `save_as`).
- **What is wrong:**
  - The driver *is* honest: `drivers/coder-2` still runs the same `DocController`, schema, commands, transactions, probes, `map_unchanged` and eviction handling as the window, and the core `Session` is shared. No test was weakened, skipped or special-cased: the diff only adds tests, and `3-tests/` and the runner are untouched.
  - However, the app's file write and command glue are not exercised by the runner, and the two copies will drift as milestone 5 adds Save As, conflicts and encodings. F2 and F3 exist in both copies.
  - Errors are plain English strings ("This document has no file yet; Save As comes with milestone 5.", "the core failed on this request"), not §7.3's `{code, params}` formatted from the strings file, so milestone 6 (TC-7) will have to rework them.
- **Suggested fix:**
  - Move the request handling and the atomic write into one host module, used by both `src-tauri` and `mdedit-cli`, so the contract suite covers the app's save path.
  - Return `{code, params}` from now on.

### F10 (minor): end-to-end harness reproducibility

- **Where:**
  - `mdedit/e2e/app.mjs:7` and report §2: the build command;
  - `mdedit/e2e/flows.mjs:203`;
  - `mdedit/e2e/app.mjs` `Driver.start`.
- **What is wrong:**
  - The documented build command `CARGO_TARGET_DIR=target/e2e node ui/scripts/tauri.mjs build ...`, run from `mdedit/`, puts the executable in `mdedit/src-tauri/target/e2e/release/`. The Tauri CLI runs Cargo in `src-tauri`, so the relative path resolves there. The harness looks for `mdedit/target/e2e/release/mdedit.exe`, so a fresh checkout either fails or silently tests a stale executable. The reviewer had to pass `MDEDIT_E2E_EXE`.
  - `tauri-driver` was installed only in a scratch `CARGO_HOME`, and the reviewer had to pass `MDEDIT_TAURI_DRIVER`.
  - In flow 3, a scroll position where no word of five or more letters is found is skipped silently (`if (!top) continue;`). The fzf readme ran 2 of its 3 scroll checks, and the report's "8 of 8" does not show the skip.
  - WebView2 data folders (`%TEMP%\mdedit-e2e-wv2-*`) and work folders are left behind when the cleanup races the webview, or when the driver is missing.
- **Suggested fix:** use an absolute target directory in the command (or have `run.mjs` build it), count skipped checks as failures, and retry the cleanup.

### F11 (minor): the large-file info bar does not warn that the formatted view will be slow

- **Where:** `mdedit/ui/src/App.svelte:21`.
- **What is wrong:** the prototype's P1 decision, item 5 (`4-prototype/RESULTS.md`), says the bar's switch to formatted view "must warn that typing will be slow, and should be refused for giant paragraphs". The bar only says "Ctrl+/ switches to the formatted view."

  The structure-based rule is rightly not built (BRIEF §5), but the warning is cheap. Toggling a 2 MiB+ file, or a `--raw` file with a 500 KB paragraph, to formatted view gives typing that takes seconds per key, with no hint why.
- **Suggested fix:** add the warning now. Ask the product owner whether Ctrl+/ should be refused when the plain-text rule applies.

### F12 (minor; milestone 5): a file name that does not exist opens an untitled document that cannot be saved under that name

- **Where:** `mdedit/src-tauri/src/session.rs:40-43`.
- **What is wrong:** `mdedit.exe new.md` with a missing `new.md` shows an error bar and an "Untitled" document whose path is dropped. Ctrl+S then says "no file yet". Notepad and VS Code offer to create the file. Reproduced; nothing is lost, it is just unexpected.
- **Suggested fix:** in milestone 5 (W-3, command line), bind the path, open an empty document, and create the file on the first save. Show the error bar only for real read errors.

### F13 (minor): the main bundle carries CodeMirror's view, and the file is parsed before the window exists

- **Where:** builder deviation 5. The main chunk is 562 KB. `src-tauri/src/app.rs:62-65` reads and parses in `setup` on the main thread.
- **What is wrong:** the prototype's binding list, item 9, asks for a small main bundle (ProseMirror only), because cold start measured 1.24–1.39 s against the 1.5 s budget. §7.6 reads and parses on a worker thread while WebView2 starts. Both deviations spend cold-start budget. The builder defers the measurement to milestone 10. This is not wrong today, but milestone 5 (multiple windows, single instance) will restructure start-up anyway.
- **Suggested fix:** measure cold start once now with the release build. Move the file read and parse onto a thread as part of milestone 5's start-up work. Consider moving the CodeMirror history behind an interface so `@codemirror/view` can be lazy.

### The builder's decisions and deviations

- **Decisions 1–9:**
  - All are reasonable and match the expected behaviour.
  - Decision 3 (a caret on syntax snaps to the following content) matches §5.2 and was confirmed for `**`, link destinations, list markers, fences, table pipes, footnote references, the image source and blank lines.
  - Decision 4 (focus follows the old view) has one side effect: a toggle started by clicking the status-bar mode *button* leaves the focus on the button, so the user must click into the text before typing. Focusing the new view whenever the user has already clicked into an editor once would still respect the prototype's spell-check rule.
- **Deviations:**
  - 5.2 (posmap through the guard's parse), 5.3 (character anchor), 8.7 (keeping the clean reference after a dirty handover) and 13.5 (tauri-driver with Edge WebDriver) are justified.
  - The 8.7 change is sound: the reference is cleared by a save from the other view, so it can never be stale. It only errs on the safe side: after identical-content edits with new sids, the document shows dirty.
  - The 7.3 shape change is fine, apart from the error format (F9).
- **What will make milestones 5–10 harder:**
  - F3 (save state);
  - F1's take-once `doc_payload` (reload and recovery, milestone 5);
  - F9 (duplicate host glue, error format);
  - F6 (capabilities; the e2e harness depends on `core:window:allow-title`);
  - the hard-coded window label `doc-1`, which milestone 5's multiple windows will replace.

## 4. "Ends with": what the reviewer reproduced and tried

All of this ran on the real window (e2e build from `783f91c`), driven by WebDriver, which delivers trusted input into the webview. F5 and Ctrl+R used an OS key press, sent only after confirming the window was in front. Every process was closed afterwards. The scripts are in the scratch directory (`rev/review-e2e.mjs`).

| Case | Result |
|---|---|
| The builder's flows 3 and 4, raw-view open, 500 KB paragraph | All pass (§2). |
| Formatted caret into 18 words: table body and header cells, list levels 2 and 3, a list nested in an ordered list, code (identifier and string), nested quote, footnote reference and definition, bold, link, inline code, heading, last paragraph | The same word in all three states, every time. The height on screen is the same, except near the top of a short document, where the raw view cannot scroll above line 1 (clamped, like the end of the document). |
| Front matter (a caret or node selection in it) | Maps to the front matter's first byte, and comes back as a node selection. This is the designed fallback for source blocks until milestone 7's node views. |
| Raw caret on syntax: `**` (opening and closing), link URL and `[`, list markers and indents, nested ordered marker, fence info string and closing fence, front-matter delimiter, nested `> >`, `[^1]` and `[^1]:`, image alt and URL, `#`, blank line, end of file | Each lands before the next visible character, or at the end of the block, and comes back after the syntax, as decision 3 says. No errors. |
| Selections: Shift+End in a table cell and in a paragraph with marks; selections across marks and a link, across blocks, across nested lists, across table cells; raw selections across syntax and across code lines | The selected text matches in both views, with syntax in raw view, and comes back unchanged. A selection across cells becomes a text selection, as §5.2 says. |
| CRLF file: raw edit with Enter → toggle → Ctrl+Z in formatted → toggle → Ctrl+Z / Ctrl+Y / Ctrl+Z in raw → toggle → save → Ctrl+Z → save | Every step behaves as §5.4 says. The `*` follows correctly at each step. The saved file has 38 CRLF and **0 lone LF** (the typed line got CRLF). The final save is **byte-identical** to the original. Only the caret jump of F7 was seen. |
| Flow 4 variant, LF and CRLF: type in a table cell, split a nested ordered item with Enter (formatted); edit inside a code block with Enter and add a nested bullet (raw); toggle; undo everything from formatted; save | 3 undos, bytes equal to the original in both files. 3 redos bring every edit back, and the raw view shows them after the next toggle. |
| Two Ctrl+/ presses in quick succession; toggle in an empty untitled document; Ctrl+S without a file | The second press is ignored while busy. The state stays consistent, and "no file yet" is shown. No errors. (A missing file on the command line opens untitled: F12.) |
| Read-only file, Ctrl+S | Refused with an error bar; the file is unchanged, no temporary file is left, and the title stays dirty. |
| Hidden file with an alternate data stream and a hard link, Ctrl+S | Saved, but the metadata is lost (F5). |
| F5 and Ctrl+R after an edit | The edits are lost and the window is dead (F1). |

## 5. Requirement coverage

| Req. | Status | Notes and untested edges |
|---|---|---|
| V-3 Ctrl+/ toggle (also menu, toolbar, status bar) | Partly met (as planned) | Ctrl+/ and the status-bar mode field work. The View menu and toolbar are milestone 6. |
| V-4 caret, selection and scroll kept | Met | Character-level mapping, verified widely (§4). Coarse inside source blocks (front matter, math, HTML) until milestone 7. Scroll is clamped at both ends of the document. Untested: IME composition during a toggle; node selections on images and HTML blocks; high-DPI scaling. |
| V-5 no edits lost on a toggle; undo and redo across toggles | Met | The old view is read-only during a toggle, and a failed Rust call keeps it active. The two-history model was verified in both directions, including redo. F7 is a caret-placement blemish. (A reload (F1) and a close (F4) lose edits, but those are not toggles.) |
| F-7 `*` in the title; closing asks to save | Partly met | The `*` is correct throughout. There is no close prompt (F4), and a race is possible (F8). |
| NF-4 atomic save | Partly met | Temporary file plus rename, and the target is untouched on failure. Missing: the flush (F2), metadata (F5) and a consistent core state after a failure (F3). |
| SP-3 spell-check exclusions in raw view | Met (best effort) | The `spellcheck=false` decorations cover code, URLs, HTML and front matter. Not checked visually; in raw view WebView2 checks only newly typed words (prototype P4). |
| F-10 raw view for large files; typing under 50 ms | Met for the raw view | The plain-text rule works: a 500 KB paragraph gave p95 42.6 ms. The large-file bar lacks the warning (F11). |
| W-3 `<exe> <file>`, `--raw` | Partly met | Both work. A missing file loses its path (F12). The full form is milestone 5. |
| NF-3 (CSP, no remote code, no direct file access) | Mostly met | The CSP is strict, `index.html` has no inline code, and nothing writes `href` or `src`. The capability is broader than §9.4 (F6). |

## 6. What I could not verify

- **The flush:** a power loss or a bug-check after a save could not be simulated. F2 rests on the code and the documented behaviour of NTFS and the Win32 calls.
- **The `session_set_dirty` race (F8):** found by reading the code, not reproduced.
- **Spell-check squiggles** after a toggle and after open-and-click (prototype P4 asks for an end-to-end test; there still is none). IME composition, a screen reader, dark and high-contrast themes, and display scaling above 100 % were not tried.
- **Generation eviction** at the 32 MB arena limit: it is wired, but no test reaches it, and I did not try to.
- **Toggles of a real 2 MiB+ file** and toggle times on a mid-range PC.
- **Cold start** with the milestone 4 bundle (F13).

`PROCESS-FLOW.html` shows as modified in the working tree; I did not touch it. I removed the temporary worktree, the `src-tauri/target/` build folder I created by following the documented e2e build command, and my temporary folders under `%TEMP%`.
