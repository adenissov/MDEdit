# Whole-codebase review — fix report, part 2: document core, data integrity, cross-feature (2026-11-15)

Base: commit `a356a39` (part 1 done, RC 0.1.0-rc.2). Brief: `6-milestones/BRIEF.md`, as for a milestone.
Findings: `WHOLE-REVIEW.md` (verified), `WHOLE-REVIEW-FINDINGS.md` (locations, repros). Scope: DC1, DC2,
DC3, DC4, DC6, F-1 (part-1 report §6), DI-4, DI-5, DI-6, DI-7, CF1 … CF9. The version stays **0.1.0-rc.2**.

## 1. Per finding

"Fails on the old code": the test (or the verifier's test it is built on) was run against the code
before the fix and failed, unless the row says otherwise.

| ID | What changed | Test (fails on the old code?) | Commit |
|---|---|---|---|
| **DC1** | `findMatches` (`ui/src/commands.ts`) is a regular expression over the text itself, `iu` without match case (Unicode simple case folding, as raw view's find): offsets are offsets in the text. Before, it took the offsets of `text.toLowerCase()`, and "İ" (two units lowercased) shifted every later match. | `model.test.ts` "case-insensitive find gives offsets in the text itself …" (the verifier's `"İstanbul cat dog"` → `[[9, 12]]`, several "İ", whole word after an astral character, a Replace after an "İ"). Old code: fails (run). | `aa5fbd8` |
| **DC2** | The whole-word test looks only at the code points next to a match (no spreading of the text before each match): linear. | `model.test.ts` "find is linear: a 500 KB paragraph …" (`"ab ".repeat(170000)`, 170 000 matches, bound 1 s, also for a whole-word search). Old code: did not finish within the 2-minute tool limit (killed); the verifier measured 72 s at 120 KB. | `aa5fbd8` |
| **DC3** | `arena/generation.rs`: an evicted generation leaves the *hot* list (the webview still forgets its sids) but keeps its text as its difference from the next newer one (the opened generation whole); `SliceArena::ensure`, called at the start of every emission, parses a named evicted generation again with the same id (same entries and sids). Cold texts at most **64 MB** in all; beyond that the oldest difference is dropped and a request naming it is refused (panic → the command fails, nothing written). Bound: §2. | `crates/mdedit-core/tests/review_fixes.rs`: `evicted_generations_stay_resolvable` (40 saves, limits lowered so >20 generations are evicted; first raw view = the loaded text; undo to every 3rd state with whole nodes and with keeps = that state's bytes; edit/undo/save = the original bytes), `evicted_generations_stay_resolvable_1mb` (the verifier's repro as it was, 1 MB × 40 saves, real 32 MB limit; `#[ignore]` in debug, run with `--release -- --ignored`: ok), `a_generation_dropped_for_good_is_refused`. The verifier's `zz_verify.rs` DC3 test: fails on the old code (run, release), passes now. | `494dbce` |
| **DC4** | `parse_fragment(text, defs)` uses the definitions: pulldown-cmark's broken-link callback resolves a reference the text does not define (`parse::events::parse_with`). The page sends the sources of its `link_defs` blocks (`linkDefs(doc)` in `pm/paste/index.ts`) with `parse_fragment {text, defs}`; Rust turns them into a table (`mdedit_core::defs_of`). CLI emit server and driver pass `defs` too. | `review_fixes.rs` `a_pasted_reference_link_uses_the_documents_definitions` (the verifier's `See [GitHub][gh].` saved as `See [GitHub][gh].`; label case; an undefined label stays text); `editing.test.ts` "a pasted reference link uses the document's definitions" (through the CLI core). Verifier's DC4 test: fails on the old code (run), passes now. | `494dbce`, `48889fd` |
| **DC6** | `Sid::new` panics beyond 2^22 blocks; `Sid::try_new` returns `None`; the parser gives such a block no sid. | `review_fixes.rs` `a_sid_index_never_spills_into_the_generation`. Verifier's DC6 test (`Sid::new(g, 1<<22).generation() == g`): fails on the old code (run). Its assertion was adapted to the new contract (`try_new` is `None`), since `Sid::new` now refuses. | `494dbce` |
| **F-1** | Real core bug, reachable from the UI once DC3 makes the page send whole nodes for forgotten generations. `emit/walker.rs`: a node in place that equals its parsed node is written exactly like its `$keep` (verbatim). Before, it went through Tier A, which re-parses the top-level block alone and rewrote the continuation line `        [^a2]: x` as `    \[^a2]: x`. | `review_fixes.rs` `nested_footnote_definitions_are_kept_when_sent_as_whole_nodes` (top level, in a quote, in a list item; also with a new block inserted before). Old walker: fails (run: `    \\[^a2]: x`). | `4d08088` |
| **DI-4** | `docwin::open`: after the file is read, `Slot::fill_if` puts it in only if the session is still untouched, checked under the lock; otherwise the already-read session opens in a new window (`open_window_with`). | `session::tests::a_window_typed_into_while_a_file_loads_keeps_its_text` (an edit reported while the file loads: the file comes back for a new window, the window keeps its document). The old code had no re-check (`fill` unconditionally); the test needs the new function, so it was not run against the old code. | `ca28dd6` |
| **DI-5** | The state is Rust's `Reported::Gone`: `session_init` sends `fileGone` (`Reported::gone_payload`); the page calls `fileChanged` with it after start, so a reloaded page shows the bar again, stays dirty, and close asks. | `watch::tests::a_gone_file_is_reported_again_to_a_new_page`; e2e `files.mjs` flow 6 "review DI-5: after a page reload the deleted file's document is still unsaved, with the bar". Old code: no such state reported (by construction; not run). | `8133493` |
| **DI-6** | `text::encode::encode_keeping`: a save in the file's own legacy encoding reuses the original bytes of every unchanged line (lines cut after LF; Myers line diff, 0.5 s deadline) and encodes only changed lines; a line is reused only if it decodes alone without errors to exactly that line; the result must decode to the text, else the whole text is encoded as before. Used by `Session::prepare_save` when the target is the file's encoding and the file was not lossy. | `encode::tests::untouched_lines_keep_their_bytes_in_legacy_encodings` (Shift_JIS `ED 40` kept, a new line with that character written `FA 5C`, Big5 with a deleted line, unmappable still reported); `review_fixes.rs` `legacy_encodings_keep_the_bytes_of_untouched_lines` (the verifier's repro: `# B\r\n\r\n\xED\x40\r\n`). Verifier's DI-6 test: fails on the old code (run). | `494dbce` |
| **DI-7** | `docwin::load` runs the load in `catch_unwind` (`guarded_load`): a panic gives an untitled session whose `open_error` the page shows ("… could not be opened: MDEdit failed while reading it. Try opening it again."), so the slot is filled. | `docwin::tests::a_panic_while_loading_gives_a_session_with_the_error` (a panicking loader: the slot is filled, a waiting command gets the error, the loader thread survives). Old code: the slot would stay empty (by construction; the test needs the new function). | `ca28dd6` |
| **CF1** | Insert > Front Matter on existing front matter opens its editor with the caret at the start (`openSourceEditor(…, false)`); only a new block's template is selected. | e2e `features.mjs` nested: "review CF1: … typing keeps its text" (types `x` → `---\r\nxtitle: Keep me\r\n---`). Old code: the template-select path replaced all (by reading; not run against the old build). | `ce7067f` |
| **CF2** | `render/mermaid.ts`: renders are serialized; each calls `initialize` with its own theme just before rendering; the cache key is theme + source (as before). Diagram node views register themselves; `applyTheme` calls `redrawDiagrams()` when the theme in effect changes; a render superseded by a newer one is dropped. | `render/mermaid.test.ts` (Mermaid mocked: four concurrent renders in two themes each come out in their own theme and are cached by theme). Old code: fails (run). e2e `features.mjs` render: "review CF2: a theme switch draws the diagrams again in the new theme, and back". | `22b386c` |
| **CF3** | `doc_save`: when Save As changes the folder, Rust counts the relative images of the saved text that showed from the old folder and do not resolve from the new one (`images::left_behind`) and answers `folderChanged`, `imagesLeftBehind`; the page shows the bar `images` ("N image(s) do not show from the new folder: …"), nothing is copied, and local image URLs get a folder counter (`&f=`) so every image is asked for again and shows as it resolves now. | `images::tests::images_left_behind_by_a_move_are_counted`; e2e `features.mjs` images: "review CF3: Save As to another folder names the images that no longer show; none copied; the view shows them as they resolve". Old code: nothing of this (by construction). | `1f04523` |
| **CF4** | The Settings dialog returns only the fields that differ from the values it opened with (`changedSettings` in `shell/registry.ts`; the dialog snapshots them with `structuredClone`); an empty patch writes nothing. | `shell.test.ts` "the Settings dialog writes back only what it changed" (nothing changed → `{}`; one field and one raw field → only those). The helper is new; the old dialog returned all fields (by reading). | `954c654` |
| **CF5** | `app::dropped` does all of its work on a thread of its own: the `is_file` checks, `images_dropped` (`slot.with`), and opening dropped documents (was an async task on the runtime calling blocking code). | No unit test (main-thread blocking is not observable without the app); the e2e drop checks (`features.mjs` images: Link/Copy, untitled) still pass through `e2e_drop`, which calls the same function. | `e647ef1` |
| **CF6** | `protocol.rs`: two pools, 8 workers for local files and 6 for web images; `app.rs` sends `/remote` requests to the web pool. | `protocol::tests::slow_web_images_do_not_starve_local_ones` (14 hung web jobs; a local job still runs within 5 s). Old code: one pool of 8 (a test with 8 hung jobs would block; not run). | `60ff16e` |
| **CF7** | The page calls `window_ready {listening, offersTaken}`: `listening` once `FileOps` (the `close-requested` listener) exists; a page that failed says so. `close_requested` lets the window close at once while the page does not listen (recovery copy kept). `session_init` lends the offers to the window (`Slot::lend_offers`); `window_ready` takes them, or gives them back (`state::give_back_offers`) when the page failed; a window destroyed before that gives them back too. | `session::tests::recovery_offers_wait_for_a_page_that_shows_them`. The close path itself is not unit-testable (no test page can be made to fail in the e2e harness without a test hook; not added). | `8133493` |
| **CF8** | `DocController`: a `switching` flag while `toggleWith` waits for Rust; `run`, `runRaw`, `dispatchPm`, `dispatchCm`, `undo`, `redo` refuse meanwhile. The find bar and a pending paste go through these, so their edit is refused, never applied to the view being left. | `controller.test.ts` "a find-bar Replace or a pending paste during a toggle is refused …" (the verifier's CF8 repro, plus undo and a typed transaction). Old code: fails (run). | `57f9405` |
| **CF9** | `images::RemoteCache`: one web-image cache for all windows, keyed by (session id, URL), at most **64 MB** in all, least recently used dropped first; an image larger than the limit is not kept; a window's entries go when it closes. Replaces the per-session uncapped map. | `images::tests::the_web_image_cache_is_capped`. Old code: no cap (by reading). | `60ff16e` |

Also: architecture notes (`8ec8402`); e2e test fixes (`fddea39`); this report and the checklist R1 hash: the last commit.

The verifier's `zz_verify.test.ts` SP-4 test is already covered by part 1 (`security.test.ts`); its
`platform_zz_verify.rs` (DI-2) too (`fs::tests::leftovers_are_exactly_this_files_and_the_users`).

## 2. Decisions made (for the user to confirm)

1. **DC3 memory bound.** Hot generations as before (texts ≤ 32 MB, at least 4, plus their trees); the
   generations re-parsed for the last request (usually one, kept until a request no longer names them);
   cold texts ≤ **64 MB** in all, kept as prefix/suffix differences from the next generation (the opened
   generation whole). For ordinary edits a difference is a few bytes, so a 1 MB document can be saved
   many thousands of times before anything is dropped. Beyond 64 MB the oldest difference is dropped and
   a request that names it is **refused** (the toggle or save fails with "core-failed", nothing is
   written, the document stays dirty) — never emitted as `""` or restyled. *Mine:* re-parse rather than
   pinning whole generations (a pinned 1 MB generation with its tree is tens of MB); the webview still
   drops evicted sids from its baseline (its memory stays bounded as before) and sends whole nodes,
   which the walker now writes verbatim (F-1).
2. **DC4.** The definitions come from the page (its `link_defs` sources at the time of the paste), not
   from the last saved generation, so a definition typed but not yet saved counts.
3. **DC6.** `Sid::new` panics (a refusal inside a command, which `catch_unwind` turns into an error); the
   parser never calls it beyond 2^22 (such blocks get no sid).
4. **F-1.** Fixed in the walker for whole nodes (the case DC3 creates). A block **edited** next to such a
   continuation line still goes through Tier A/B and its continuation line may be rewritten as
   `    \[^a2]: x` (same document, other bytes, inside the edited block): accepted, see §6.
5. **DI-4.** The file opens in a new window when the untitled window was touched meanwhile (the
   already-read session is reused, no second read).
6. **DI-6.** Byte preservation is per line (after LF), only in the file's own legacy encoding, only for a
   file that was not decoded lossily; Save As to another encoding encodes everything. A diff that takes
   longer than 0.5 s reuses fewer lines (correct, just fewer kept bytes).
7. **DI-7.** The error text is the existing `error.open-failed` with the new detail string
   `error.loadFailed` ("MDEdit failed while reading it. Try opening it again."); the window holds an
   untitled document, which is not "untouched" (a later open goes to a new window).
8. **CF1.** Caret at the start of the existing YAML.
9. **CF3.** The count covers relative (and other) sources that showed from the old folder and do not
   from the new one; absolute paths and web images are not counted. Bar text: "N image(s) do not show
   from the new folder: they are in the old folder, and relative paths now start from the new one. Copy
   them next to the document to show them again." Warning style, no buttons.
10. **CF4.** Compared with the values the dialog opened with; an unchanged OK writes nothing.
11. **CF6.** 8 local workers (as before) and 6 web workers (new).
12. **CF7.** `window_ready` is the acknowledgement: called with `listening`/`offersTaken` true right before
    the recovery dialog. While a page has not yet said it listens (also during a normal start), a close
    closes the window at once; the recovery copy stays for the next start.
13. **CF8.** Refused, not queued: an edit that arrives during the handover is dropped (the paste or the
    Replace can be repeated); queuing it into the new view would apply a formatted-view command to raw
    text.
14. **CF9.** 64 MB for all windows together, keyed per window (a window never sees an image another was
    allowed to load).
15. **Notes:** `ARCHITECTURE.md` §3.2, §3.4, §5.1, §6.4, §6.6, §6.7, §6.8, §7.6, §8.1, §8.4, §9.2, §11.5,
    §12.3 and risk 17, marked "fix round, 2026-11-15". `REQUIREMENTS.md` is unchanged (read-only).

## 3. Changed expectations

`3-tests/` (cases, contract, properties): **no change.** The runner's results are unchanged (§4).

Other tests: **no existing expectation changed.** Added checks only:

- `mdedit/e2e/features.mjs`: render (CF2), nested (CF1), images (CF3) — one check each.
- `mdedit/e2e/files.mjs`: flow 6 (DI-5) — one check.
- The verifier's DC6 assertion (`Sid::new(g, 1<<22).generation() == g`) cannot hold any more (`Sid::new`
  refuses); the regression test asserts `Sid::try_new(g, 1<<22) == None` and that `Sid::new` panics.
- Manual checklist: step **R1** (the new exe's hash). No other step's text changed.

## 4. Gates

All after the last product commit (`fddea39`), one heavy run at a time, in this order:

| Gate | Result |
|---|---|
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | total 409/409 cases, `must` 0/828 failing, `should` **0/180** failing (unchanged); every implemented property ok (15 × 64 runs; P-15, P-16 not implemented, as before). Also run after the core fixes and F-1 alone: the same. |
| `cargo test --workspace` | all green: **203 passed, 2 ignored** (the symlink save test that needs the symlink right, as before; the 1 MB DC3 repro, run separately in release: ok). |
| `npm test` (ui) | **12 files, 138 tests** passed (was 11 / 131). `npm run check` (svelte-check): 0 errors, 0 warnings. |
| Fuzz seeds 1–3 | no crash; identical to the base run: seed 1 488 saves, 98.8 % at level 0, 1 fidelity warning (`##### **foo***\)*`); seed 2 99.4 %, 0; seed 3 99.0 %, 2. No new kind. |
| e2e build (`node e2e/build.mjs`) and the suites touched, one at a time (own WebView2 data, settings and recovery folders, fake clipboard; `MDEDIT_TAURI_DRIVER` = the scratchpad's `cargo-home2\bin\tauri-driver.exe`) | `run7 --only render,nested,images,security,sequences`: **55/55** (CF1, CF2, CF3 checks; drops through the new drop thread; images) — the CF3 check first failed because it read the image before it had loaded (test fix `fddea39`), then `run7 --only images` 11/11; `run5 --only close,flow6,flow7,windows,review`: **71/71** (DI-5 reload check; crash-recovery offers through the lending; opening into an untouched untitled window; close prompts); `run6 --only settings,find`: **20/20** (Settings dialog, find bar). The `theme` suite of run6 was not run (it changes the Windows theme). No MDEdit, tauri-driver, Edge driver or node process left afterwards. |
| App build `npm run tauri:build` | ok (§5). |

## 5. Release executable

`mdedit/target/release/mdedit.exe`, built with `npm run tauri:build` from commit `fddea39` (only this
report untracked): **20,990,464 bytes**, SHA-256
**`E37ED54E85F63F253E99E5EC4EDAB939FDB6C5FAFCB8A2E288AC521270A4EE36`**, version **0.1.0-rc.2**
(version resource: ProductVersion and FileVersion `0.1.0-rc.2`; no `0.1.0-rc.1` in it), unsigned.
Checklist step R1 now names this hash. Test-only names in the exe: 0 each for `MDEDIT_SETTINGS_DIR`,
`MDEDIT_E2E_ARGS`, `MDEDIT_WEBVIEW_DATA`, `MDEDIT_E2E_FAKE_CLIPBOARD`, `e2e_dialog_answer`, `e2e_drop`.
The DLL hardening of part 1 (`build.rs`, `SetDefaultDllDirectories`) is untouched; `dumpbin` was not
run again.

## 6. Not done, and observed

- Everything in scope is done.
- **DI-4, remaining window:** the re-check sees edits the page has reported (`session_set_dirty`). A
  keystroke typed in the last milliseconds before the file is put in, whose dirty report is still on
  its way, can still be replaced. Closing that fully needs the page to confirm the switch; not done.
- **F-1, edited block:** see decision 4. The cause is that Tier A re-parses a top-level block without its
  line prefix; the same continuation line then reads differently. Saved text is the same document.
- **CF5, CF7:** no automated test for the main-thread and failed-page paths (see §1).
- **DC3:** the 1 MB repro takes about 2 minutes in a debug build, so it is `#[ignore]`d in
  `cargo test --workspace`; it was run in release (ok). The small-scale test runs in the gate.
