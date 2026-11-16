# Whole-codebase review — fix report, part 3: security review of parts 1 and 2 (2026-11-15)

Base: commit `ae0cd62` (parts 1 and 2 done, RC 0.1.0-rc.2). Brief: `6-milestones/BRIEF.md`, as for a
milestone. Findings: the second security review of parts 1 and 2 (R2-1 … R2-7), with the outcome
the coordinator decided for each; its probe test `zz_r2_review.rs` is now
`crates/mdedit-platform/tests/r2_review.rs`. The version stays **0.1.0-rc.2**.

## 1. Per finding

"Fails on the old code": the test (or the review's probe it is built on) was run against the code
before the fix and failed, unless the row says otherwise.

| ID | What changed | Test (fails on the old code?) | Commit |
|---|---|---|---|
| **R2-1** (major) | `mdedit-platform/src/windows/links.rs`: the network check is an **allowlist of forms** (`links::form`, `stays_local`): a path or link target stays on this computer only if it is relative, or rooted on a drive letter (`Disk` or `VerbatimDisk`) that `GetDriveTypeW` does not call `DRIVE_REMOTE`. Everything else leaves it: UNC in any letter case, `\\?\unc\…`, `\\.\UNC\…`, `\\?\GLOBALROOT\…`, volume GUID and other device paths, `\??\`, `\GLOBAL??\`, `\Device\…`, any rooted path without a drive, `C:x`. The walk classifies the path and each link target at the top of its loop, before `symlink_metadata`/`read_link` touch anything, so a non-local form is never looked at. `plain` reads `\\?\UNC\` in any case (a link to the document's own share still compares as that share). The same classification decides `images::resolve` (a joined path of another form is `Refused`; `drive_of` reads verbatim drive paths), and through `network_target` `protocol::local_path`, exports, Ctrl+click and the start-up scan. `is_remote_drive_letter` is new; `is_remote_drive` also reads `\\?\Z:\`. | `links::forms::only_relative_and_local_drive_forms_stay_on_this_computer` (20 forms in mixed case) and `non_local_forms_are_refused_before_anything_is_touched` (every form directly and as the target of a file link and of a folder link; the fake resolver asserts it is only asked about local forms); `tests/r2_review.rs` (the review's probe, asserting `Some`); `images::tests::device_and_verbatim_forms_never_count_as_local` (links to each form refused; such a source or document folder never gives a local file). The review's probe was run against the old code: `None` for `\\?\unc`, `\\?\GLOBALROOT`, `\\.\UNC`, `\Device\Mup`, directly and as link targets (run). | `5b947ad` |
| **R2-2** (major) | Scan: `app::scannable` — a recent entry is looked at only if it is a plain local-drive path (`links::plain_local_drive`: first component `Prefix::Disk` with a root, drive not remote; not `VerbatimDisk`) and its folder does not lead elsewhere through a link. Settings: `recent::startup_list` gives start-up only the plain local-drive entries, whatever the settings source; Open Recent still lists all. Portable file: `settings::locate` refuses an `mdedit-settings.json` beside the exe that has a `Zone.Identifier` stream or is not owned by the current user (`trusted_portable`); the settings are then `%APPDATA%\MDEdit\settings.json` and the first window shows the bar `bar.settings.portableRefused` (`session_init` → `portableNotice`, once per start). | `app::tests::interrupted_saves_skip_network_paths_and_match_exactly` (five more forms, the review's among them, plus a verbatim local path: all skipped, within 2 s, same result); `recent::tests::start_up_looks_only_at_plain_local_drive_paths` (ten forms listed; start-up gets only `C:\docs\a.md`; Open Recent all ten); `settings::tests::a_planted_portable_file_is_refused` (temp folder: a real `Zone.Identifier` stream written and detected; the owner check faked for "another account"; `appdata` a fake path nothing reads or writes; the notice once). Old code: the scan read `\\?\unc\…` folders (the review's finding; not run, it would contact the address); no portable checks (by construction). | `9fd4945` |
| **R2-3** (minor, data loss) | `Slot::changed` (dirty, ever dirty, or a text to restore), refreshed after every `Slot::with`, `fill`, `fill_if`, read without the session's lock. `close_requested` lets a window close at once while its page does not listen **only** when `changed` is false; otherwise the old path: `close-requested`, 3 s, the native "not responding" dialog. `session_init` lends the new offers and then sends everything still lent to the window (`Slot::lent_offers`); `lend_offers` de-duplicates. So a reload no longer settles the first page's offers as taken. | `session::tests::a_reloaded_page_gets_the_unacknowledged_offers_and_a_changed_document_is_asked_about` (offers re-sent once each after a reload; `changed` after typing, after a reload that clears `dirty`, after a save to clean; a new document in the window decides afresh). The close path itself is not unit-testable (a window event); no e2e check was added (the window between reload and `window_ready` is a few ms; not cheap to hit reliably). Old code: no such state (by construction). | `b8e1f36` |
| **R2-4** (minor) | New `mdedit-platform/src/journal.rs`. (1) `Journal::read_recorded`: opens the temporary with `FILE_FLAG_OPEN_REPARSE_POINT` and read-only sharing, refuses a reparse point (attribute from the handle), checks the owner of **that handle** (`owner::file_owned_by_current_user`, `GetSecurityInfo`) and reads the bytes from it. (2) `fs::write_document` (used by `doc_save`) records each temporary — full path and SHA-256 of the bytes — in `<local data>\saves` (`%LOCALAPPDATA%\MDEdit\saves`, beside `recovery`; an e2e build uses its `MDEDIT_LOCAL_DATA`), flushed before the temporary is created; only temporaries on plain local drives are recorded. (3) A temporary is offered (scan) and read (`docwin::recovered`, again through the same check) only when its recorded hash matches. (4) The record goes when the temporary is renamed into place or deleted (`write_atomically_with`, `drop_own_leftovers`, `fs::remove_temporary` on restore and discard); a safety copy kept by a failed in-place write keeps its record. (5) At start the scan prunes records whose temporary is gone, unfinished (`.part`) or unreadable records, and records older than 90 days. There is no default journal: `app::run` sets it (`journal::set_global`); every test makes its own in a temporary folder. Settings, recovery copies, exports and the CLI server write unrecorded (`write_atomically`). | `journal::tests::only_recorded_temporaries_with_their_content_are_read` (unrecorded, changed content, another name with the same bytes, another owner, forgotten: nothing; the path's letter case does not matter), `a_reparse_point_is_never_read` (needs the symlink right: skips itself here, see §6), `stale_records_are_pruned`; `fs::tests::a_document_save_records_its_temporary_until_it_is_in_place` (new file, replace, a failed in-place write keeps copy and record, the next save removes both, plain writes record nothing); `app::tests::interrupted_saves_…` (a planted `.README.md.8-0.mdedit-tmp` is not offered; without a journal nothing is); `owner::tests` (owner of an open handle). Old code: the planted file would be offered (by reading; not run). | `ab099ab` |
| **R2-5** (minor) | `protocol::may_fetch_with` (the lookup injectable): through a proxy a name whose local lookup fails or gives no address is refused (was: allowed); any blocked address still refuses. `blocked_ip` blocks `64:ff9b:1::/48` (RFC 8215 local-use NAT64). ARCHITECTURE §9.2 names the remaining risk: behind a proxy a rebinding name can still reach an address inside the proxy's network. | `protocol::tests::behind_a_proxy_only_names_that_resolve_here_to_public_addresses_are_fetched` (fake lookup: public ok; one private address, empty, failed: refused; without a proxy the lookup is not asked; four `64:ff9b:1::` addresses blocked, `64:ff9b::808:808` and `64:ff9b:2::1` not). Old code: `Err(_) => true` and no such prefix (by reading; the test needs the new function). | `6f42f88` |
| **R2-6** (minor) | `arena/generation.rs`: every 16th cold text is kept whole (`SNAPSHOT_EVERY`) and `cold_text` starts from the nearest whole text at or after the requested one, so a rebuild applies at most 16 differences (15 with this rule); each cold entry counts 64 bytes beyond its bytes (`ENTRY_OVERHEAD`); at most 4096 cold entries (`MAX_COLD_ENTRIES`, oldest first, never the opened text); one request may have at most 8 generations, 32 MB of text, parsed again (`MAX_WARM`, `MAX_WARM_BYTES`); beyond any cap the request is refused by the existing panic, never emitted as `""`. Re-parsed generations go once a request no longer names them (as before). Test hooks: `set_count_limits`, `rebuild_steps`, `warm_stats`. | `review_fixes.rs` `cold_texts_are_cheap_to_rebuild_and_every_cold_entry_counts` (60 saves: every evicted generation ≤ 16 steps; bytes ≥ 64 per entry; all states resolvable; an entry cap of 5: at most 5 kept, the opened text kept, a dropped one refused; a warm cap of 2: three evicted generations in one request refused, two answered, then dropped again). The existing DC3 tests stay green (one bound adjusted, §3); the 1 MB repro run in release: ok. Old code: unbounded chain (by reading; the test needs the new hooks). | `f5cadfc` |
| **R2-7** (minor) | `commands/files.rs` `doc_save`: under the session's lock only the image sources and both folders are collected; `images::left_behind` (its `local_path` and `is_file` calls) runs after the session is released, on the blocking pool, and its count goes into the answer as before. | No unit test (holding of the lock is not observable from a test without the app); the e2e CF3 check (`features.mjs` images, Save As to another folder) runs through the new path (§4). | `a399d7e` |

Also: architecture notes (`2fdf263`); this report, the checklist R1 hash and steps Q13–Q15: the last
commit.

## 2. Decisions made (for the user to confirm)

The coordinator decided the outcome of every finding; these are the choices made while building them.

1. **R2-1.** `C:x` (drive-relative, no root) counts as leaving this computer, like other non-allowed
   forms (it was already refused as an image source). A **source** written as `\Device\…` or `/x.png`
   is still read from the root of the document's drive (`C:\Device\…`), as a browser reads `/x.png`
   on a file page: that is a local folder, not a device path. A document opened through a verbatim
   local path (`\\?\C:\…`) still shows its relative images; one opened through a device or volume
   path shows none.
2. **R2-2.** "Drop recent entries" means: start-up never uses them (`recent::startup_list`); the
   entries stay in the settings file and Open Recent lists them, as the outcome allows, and they are
   touched only when the user chooses one. *Mine:* any `Zone.Identifier` stream counts as the Mark of
   the Web, whatever its zone. The notice shows once per start, in the first window, as long as the
   file stays (it does not remember being shown). Its text: "MDEdit did not use the settings file
   {path} beside the program: it was downloaded or belongs to another account. Your own settings are
   used instead. To use portable mode, create that file yourself." The owner check accepts the
   token's user or default owner (as VA-4).
3. **R2-3.** "Changed" = dirty now, dirty at any time in this session, or a recovery text waiting to
   be restored. A window whose document was saved clean still asks through the old path while its
   page is not listening (3 s, then the native dialog).
4. **R2-4.** Folder `<local data>\saves`, one small record file per temporary (`<hash of the lower-case
   path>.rec`: a header line, the SHA-256 of the content, the path), written and flushed before the
   temporary. *Mine:* only temporaries on plain local drives are recorded (the scan never looks
   elsewhere); records are pruned after **90 days** even if their temporary is still there; a
   temporary over 1 GiB is never read for an offer. An interrupted save made by another computer or
   another copy of MDEdit with another local data folder is no longer offered (its file stays on
   disk). A record that cannot be written does not fail the save (the temporary just cannot be
   offered later).
5. **R2-5.** An empty lookup result counts like a failed one.
6. **R2-6.** K = 16, 64 bytes per entry, 4096 cold entries, 8 re-parsed generations / 32 MB of text
   per request. "Drop them again when no longer pinned" is the existing rule: a re-parsed generation
   stays while requests name it and goes with the first request that does not.
7. **R2-7.** The blocking pool (`spawn_blocking`) after `with_session` returns, inside the same
   command; the page sees the same answer.
8. **Notes:** `ARCHITECTURE.md` §3.4 (R2-6), §7.6 (R2-3), §8.5 (R2-2, R2-4), §9.1 (R2-1), §9.2
   (R2-5, R2-7), §12.4 (R2-2), marked "fix round, part 3, 2026-11-15". `REQUIREMENTS.md` is unchanged.

## 3. Changed expectations

`3-tests/` (cases, contract, properties): **no change.** The runner's results are unchanged (§4).

Other tests:

- `crates/mdedit-core/tests/review_fixes.rs` `evicted_generations_stay_resolvable`: the memory bound
  of the cold texts was `bytes < text.len() + 1000 * cold`; it is now
  `bytes < text.len() * (1 + cold.div_ceil(16)) + 1000 * cold`. Reason: R2-6 keeps one whole text per
  16 cold entries (the outcome asked for), so 30 cold entries of a 60 KB text hold two whole texts
  besides the opened one. The test's other assertions are unchanged.
- `src-tauri/src/app.rs` `interrupted_saves_skip_network_paths_and_match_exactly`: the temporary it
  expects is now recorded in a journal in its temporary folder first (R2-4: unrecorded temporaries
  are not offered); the expected result is unchanged; more skipped forms and a planted unrecorded
  temporary were added.
- `links::tests::links_to_network_locations_are_found_without_opening_anything`: the fake network
  drive predicate takes a drive letter instead of a path (signature change); expectations unchanged.
- Manual checklist: step **R1** (the new exe's hash); new steps **Q13** (R2-1), **Q14** (R2-2: a
  planted portable file with the Mark of the Web), **Q15** (R2-4: a temporary MDEdit did not write);
  the Q range in the contents and the section intro says Q1–Q15. No other step's text changed.

## 4. Gates

All after the last product commit (`a399d7e`), one heavy run at a time, in this order:

| Gate | Result |
|---|---|
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | total 409/409 cases, `must` 0/828 failing, `should` **0/180** failing (unchanged); every implemented property ok (15 × 64 runs; P-15, P-16 not implemented, as before). |
| `cargo test --workspace` | all green: **216 passed, 2 ignored** (was 203; the 2 ignored as before: the symlink save test that needs the symlink right, the 1 MB DC3 repro). The 1 MB repro run separately in release: ok (101 s). |
| `npm test` (ui) | **12 files, 138 tests** passed (unchanged). `npm run check` (svelte-check): 0 errors, 0 warnings. |
| Fuzz seeds 1–3 | no crash; identical to the base run: seed 1 488 saves, 98.8 % at level 0, 1 fidelity warning (`##### **foo***\)*`); seed 2 99.4 %, 0; seed 3 99.0 %, 2. No new kind. |
| e2e build (`node e2e/build.mjs`) and the touched suites, one at a time (own WebView2 data, settings and local data folders, fake clipboard; `MDEDIT_TAURI_DRIVER` = the scratchpad's `cargo-home2\bin\tauri-driver.exe`) | `run7 --only render,images,security`: **34/34** (UNC and device paths refused, SP-2, the CF3 Save As check through the R2-7 path); `run5 --only close,flow1,flow6,flow7,windows,review`: **174/174** (saves through `write_document` with the journal in the test's local data folder, "no temporary file left", close prompts, crash-recovery offers, reloads, recent files); `run6 --only settings`: **10/10**; `run8 --only images`: **11/11** (exports through `local_path`). The `theme` suite was not run. No MDEdit, tauri-driver, Edge driver or node process left afterwards. |
| App build `npm run tauri:build` | ok (§5). |

## 5. Release executable

`mdedit/target/release/mdedit.exe`, built with `npm run tauri:build` from commit `2fdf263` (product as
of `a399d7e`; only this report and the checklist changed afterwards): **21,056,000 bytes**, SHA-256
**`90640BF36B96FB037D786491882ACD764051CAE7E769A9CA5DDD9F7466EB0742`**, version **0.1.0-rc.2** (no
`0.1.0-rc.1` string in it), unsigned. Checklist step R1 now names this hash. Test-only names in the
exe: 0 each for `MDEDIT_SETTINGS_DIR`, `MDEDIT_E2E_ARGS`, `MDEDIT_WEBVIEW_DATA`,
`MDEDIT_E2E_FAKE_CLIPBOARD`, `MDEDIT_LOCAL_DATA`, `e2e_dialog_answer`, `e2e_drop`.

`dumpbin /LOADCONFIG`: **Dependent Load Flag 0x800** (VA-2 holds). `dumpbin /IMPORTS`: static imports
only KnownDLLs (`advapi32`, `kernel32`, `user32`, `ole32`, `gdi32`, `shlwapi`, `shell32`, `combase`,
`imm32`, `oleaut32`, `ws2_32`, `ntdll`), API sets (`api-ms-win-core-*`, `api-ms-win-crt-*`) and
`comctl32.dll` (side by side by the manifest); **delay-load imports: `bcryptprimitives.dll`,
`dwmapi.dll`, `bcrypt.dll`**, as in part 1. The new `sha2` dependency (pure Rust) adds no DLL.

## 6. Not done, and observed

- Everything in scope is done.
- **R2-4, reparse check on a real link:** this account cannot create symbolic links (no Developer
  Mode, not elevated), so `a_reparse_point_is_never_read` skips itself here, as the part-1 link test
  does; the reparse refusal is otherwise covered by reading the attribute from the handle opened
  without following. Checklist Q15 covers the planted-file case by hand.
- **R2-3:** no automated test of the close path itself (a window event between a reload and
  `window_ready`); the state it reads is unit-tested.
- **R2-7:** no unit test (see §1); covered by the e2e CF3 check.
- **R2-5, remaining risk (documented):** behind a proxy, a name whose DNS answer changes between
  MDEdit's lookup and the proxy's own can still reach an address inside the proxy's network.
- **R2-4, behaviour change:** interrupted saves made before this build (unrecorded) are no longer
  offered at the next start; their files stay on disk next to the document.

## 7. Re-check fixes (R3)

The reviewer's re-check of this part found three minor regressions (R3-1 … R3-3) and asked for one
limit to be stated plainly (R3-4). Same rules as above; base `7a93a6b`.

| ID | What changed | Test | Commit |
|---|---|---|---|
| **R3-1** | R2-4 refused every reparse point, so the user's own recorded temporaries in OneDrive folders (cloud-file placeholders carry a reparse tag) were never offered. `journal::read_recorded_with` now reads the attributes and tag from the open handle (`GetFileInformationByHandleEx(FileAttributeTagInfo)`) and refuses only **name-surrogate** tags (`refuses_reparse`: the `IsReparseTagNameSurrogate` bit; symbolic links, junctions, mount points). `IO_REPARSE_TAG_CLOUD*` and other non-surrogate tags are read through the same handle; the recorded hash still decides. A tag that cannot be read refuses. | `journal::tests::only_name_surrogate_reparse_points_are_refused` (pure function: symlink, mount point, LX symlink refused; CLOUD, CLOUD_1, CLOUD_F, DEDUP, WOF, APPEXECLINK accepted; no reparse attribute: accepted). | `d02e440` |
| **R3-2** | The prune callback asked `tmp.exists()` for any plain local-drive path, and `exists()` follows links: a recorded path under a folder linked to `\\host\share` made start-up contact the host. New `links::stays_here` (plain local drive, and the folder leads nowhere else through a link, decided with `network_target`); the scan (`app::scannable`), the prune callback (`app::record_alive`: `exists()` only once `stays_here` holds) and `fs::recordable` at record time all use it. | `links::forms::a_file_under_a_link_to_a_share_is_not_here` (fake resolver: `C:\docs\nas` → `\\192.0.2.1\share`; files under it and under a subfolder not here; the resolver is only asked about local forms); `app::tests::pruning_never_touches_a_temporary_under_a_link_to_a_share` (no existence check there, within 1 s; a real local temporary kept while it exists). | `5260d82` |
| **R3-3** | `trusted_portable` refused portable mode on FAT/exFAT (no owners recorded), with a misleading bar. Now `settings::portable_decision(marked, volume_keeps_owners, owned)`: the Mark of the Web refuses (`downloaded`); another account's ownership refuses (`foreign`) only on a volume with `FILE_PERSISTENT_ACLS` (`owner::volume_keeps_owners`, `GetVolumeInformationByHandleW`; unknown counts as "keeps owners"). On FAT/exFAT the file is accepted (it cannot carry the mark there either). The notice carries the reason, and the page shows `bar.settings.portable.downloaded` ("… it was downloaded from the internet (or extracted from a download). … or unblock it in its Properties.") or `bar.settings.portable.foreign` ("… it is owned by another account. …"). Checklist Q14 names the new text. | `settings::tests::the_portable_decision_names_its_reason_and_skips_owners_where_there_are_none` (pure function, the full table); `a_planted_portable_file_is_refused` (now asserts the reason); `owner::tests::an_ntfs_volume_keeps_owners`. | `cd96b82` |
| **R3-4** | No code change. ARCHITECTURE §9.2 now says plainly: **known limit, not fixed** — behind a proxy, a name whose DNS answer changes between MDEdit's lookup and the proxy's own (DNS rebinding) can still make the proxy connect to an address inside its network; MDEdit cannot see the proxy's answer. | — | `a3a2f41` (notes for R3-1 … R3-4) |

**Changed expectations (R3):** `settings::tests::a_planted_portable_file_is_refused` now expects the
refused file *with its reason* (`Refusal::Downloaded` / `Refusal::Foreign`) and a notice with
`"reason"` — the shape of the answer changed with R3-3; what is refused is the same. The faked
"another account" case goes through `portable_decision(…, true, false)`. `3-tests/` unchanged.

**Decisions (R3):** a reparse tag that cannot be read is refused; a volume whose flags cannot be
read counts as keeping owners (the owner check stays); a record whose temporary is not "here" is
pruned as stale. The two notice texts are above.

**Gates (R3),** after `a3a2f41`, one at a time:

| Gate | Result |
|---|---|
| Runner | 409/409, `must` 0/828, `should` 0/180 (unchanged); 15 properties ok, P-15/P-16 not implemented. |
| `cargo test --workspace` | **221 passed, 2 ignored** (5 new tests; the same 2 ignored). |
| `npm test` / `npm run check` (the UI changed: bar texts) | 12 files, 138 tests; 0 errors, 0 warnings. |
| e2e (new e2e build), touched suites | `run6 --only settings` **10/10** (start-up notices, settings); `run5 --only close,flow1,flow7,review` **144/144** (saves with the journal, recovery, start-up scan and prune, close). No theme suite. No MDEdit, tauri-driver or Edge driver process left. |
| `npm run tauri:build` | ok. |

Fuzz was not re-run (the core did not change in R3).

**Release executable (R3):** `mdedit/target/release/mdedit.exe` from `a3a2f41`: **21,088,256 bytes**,
SHA-256 **`454EED45E498EA81CF299C7BBDF8A89B747EEA761543AB5EA5301C91A802FED3`**, 0.1.0-rc.2, unsigned;
this replaces the hash of §5, and checklist R1 names it. Test-only names: 0 each (as in §5, also
`MDEDIT_LOCAL_DATA`). `dumpbin /LOADCONFIG`: Dependent Load Flag **0x800**; `/IMPORTS`: the same static
imports as in §5, delay-loaded `bcrypt.dll`, `bcryptprimitives.dll`, `dwmapi.dll`.

**Not done (R3):**

- **R2-6, reviewer's remark (not changed):** a request that goes over the re-parse cap (more than 8
  evicted generations, or 32 MB of their text, in one request) is refused like a generation dropped
  for good: the save or the view toggle fails with `core-failed`, and the UI offers no way to recover
  from it (the document stays dirty and unsaved; there is no "save the raw text instead" path). Left
  as it is, as decided.
- **R3-1:** a OneDrive placeholder whose content is not on disk (dehydrated) may fail to read through
  a handle opened without following reparse points; it is then not offered (safe side). A temporary
  MDEdit has just written is normally on disk. Not tested with a real OneDrive folder here.
- **R3-3:** not tested on a real FAT/exFAT stick (the decision is tested as a pure function, and the
  NTFS volume check on the temp folder).
- **R3-4:** a documented limit (above).
