# Whole-codebase review — fix report, part 1: security and privacy (2026-11-15)

Base: commit `1d693e3` (RC 0.1.0-rc.1 plus the review documents). Brief: `6-milestones/BRIEF.md`, as for
a milestone. Findings: `WHOLE-REVIEW.md` (verified), `WHOLE-REVIEW-FINDINGS.md` (locations, repros).
Scope: SP-2, VA-1, VA-2, VA-3, SP-1, VA-4 with DI-2, VA-5, VA-6, SP-4, DI-1 and DI-3. The other DI, DC and
CF items are part 2 (`WHOLE-FIX-REPORT-2.md`, another builder). Release candidate now **0.1.0-rc.2**.

## 1. Per finding

"Fails on the old code": the test (or the verifier's test it is built on) was run against the code
before the fix and failed, unless the row says otherwise.

| ID | What changed | Test (fails on the old code?) | Commit |
|---|---|---|---|
| **SP-2** | `protocol::local_path` no longer takes the web-image permission: UNC paths, `//host`, `file://host`, WebDAV forms (`\\host@SSL\…`) and mapped network drives are opened only when the document is on that same share or drive. The placeholder of such an image says in its tooltip "Network images from other computers are blocked." The bar and setting say "web images" ("Load web images", "Always load w**e**b images": access key E, since W is Word wrap); the key stays `alwaysLoadRemote`. | `protocol::tests::network_paths_of_other_hosts_are_never_served` (the old test asserted `local_path(\\server…, allowed = true).is_ok()`, i.e. the leak; the new one cannot compile against the old signature); `ui/src/security.test.ts` SP-2 (helper `isNetworkImage` new); e2e `features.mjs` security: a UNC image stays refused after `images_allow_remote`. | `a35395c` |
| **VA-1** | The converter (`parse/tree.rs`) builds at most **32 nested container nodes** (`MAX_CONTAINER_DEPTH`; a quote, alert, footnote definition, list and list item count one each, so quotes nest 32 deep and lists 16). A container that would go deeper becomes one `raw_block` holding its source, saved byte for byte. All Rust walks are then bounded; a document's JSON stays under 90 levels (serde_json's limit is 128). No second-line big-stack threads were needed. | `crates/mdedit-core/tests/nesting.rs`: each case in a child process (a stack overflow cannot be caught): 20 000 levels of `>` and of `- `, `1. `, growing quotes and lists over lines, `> - ` mixed, code and tables inside deep quotes, 5 000-deep inline nesting (images, links, emphasis, strong, strike, `<span>`, `<div>`), and page deltas 33–64 deep. Each: opens on a 2 MB stack, JSON both ways through serde_json, raw view text, saved untouched (full delta) byte-identically, and after an edit elsewhere only the edit changes. **Old code: 16 cases failed** (stack overflow from 300–500 levels; JSON too deep from 33 quote / 17 list levels). | `756e5f5` |
| **VA-2** | `src-tauri/build.rs` links the exe with `/DEPENDENTLOADFLAG:0x800` and `/DELAYLOAD` of `bcrypt.dll`, `bcryptprimitives.dll`, `dwmapi.dll` (`delayimp.lib`); `main` first calls `SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32)` (`mdedit-platform/src/windows/dll.rs`). | `windows::dll::tests::a_dll_beside_the_exe_is_not_loaded_after_hardening`: a copy of a system DLL under a new name beside the test exe loads by bare name **without** hardening (the old behaviour, asserted) and not after it. `dumpbin` on the release exe: see §4. | `8f8f91f` |
| **VA-3** | `settings::locate`: portable only when `mdedit-settings.json` already is a file beside the exe; a writable folder no longer selects it. A portable file the user made is used as it is (recent list, `alwaysLoadRemote`). | `settings::tests::portable_only_when_the_file_exists` (fails with the old probe rule: run against it). | `db042ec` |
| **DI-3** | `Settings::load`: only `NotFound` means "no settings"; any other read error → no writes this session and the existing "settings cannot be saved" bar (`kind: unwritable`). | `settings::tests::a_locked_file_is_never_overwritten` (the verifier's repro; fails on the old code: run). | `db042ec` |
| **DI-1** | The leftover-temporary scan runs on its own thread (`app.rs` `interrupted_saves`), skips recent files on UNC paths, network drives and local paths that lead there through a link (decided without network contact), lists each folder once; `session_init` waits for it at most 1.5 s (later results: next start). | `app::tests::interrupted_saves_skip_network_paths_and_match_exactly` (UNC entries to 192.0.2.1 return at once; the old code had no filter and `read_dir`'d them on the main thread). | `5750eaa` |
| **VA-4 / DI-2** | `mdedit-platform/src/fs.rs`: a temporary is offered only if its name is exactly `.<name>.<pid>-<n>.mdedit-tmp` for that file name (digits only, compared without case) and the file's owner SID is the process token's user (or its default owner, for an elevated administrator: `windows/owner.rs`). `drop_own_leftovers` uses the same exact match and this process's pid. | `fs::tests::leftovers_are_exactly_this_files_and_the_users` (`README` takes nothing of `README.md`; odd names; a fake "not owned" predicate; a save of `README` no longer deletes `README.md`'s copy: fails on the old code, as the verifier's DI-2 test did); `owner::tests` (own temp file yes, missing no, System32's no). | `5750eaa` |
| **VA-5** | `mdedit-platform/src/windows/links.rs` `network_target`: walks a path's components from the root (`symlink_metadata`, which does not follow the last component; `read_link` for name-surrogate reparse points only, so OneDrive placeholders are not links), following up to 32 links, stopping at the first network target. `images::leaves_this_computer` refuses such a local-looking image (protocol, exports) or Ctrl+click target unless the document leads to the same share or drive. | `images::tests::links_to_other_computers_are_refused` and `links::tests::links_to_network_locations_are_found_without_opening_anything` (fake resolver: link to UNC file, linked folder, relative link chain, link to a network drive, junction to a local folder, loops). This account cannot create symbolic links without elevation: the real-file-system test skips itself here (it runs where Developer Mode is on). The old code had no such check. | `bfa3efe` |
| **SP-1** | `commands/export.rs` `export_images`: HTML, PDF and DOCX include a local image only from the document's folder or below (after `..` and links are resolved on disk); others are placeholders, counted as `outside`; the bar says "N image(s) outside the document's folder were left out: an export includes only images in the document's folder and its subfolders." `placeholders` now counts the other missing images by distinct source. An untitled document exports no local image. Print keeps what the view shows. | `export::tests::exports_take_local_images_only_from_the_documents_folder` (the verifier's `<details><img src="../secret.png" width="1">` repro plus `images/../../`, an absolute path; fails on the old code, as the verifier's did); `ui/src/security.test.ts` SP-1 (bar text). | `bdf0e6f` |
| **VA-6** | `protocol.rs`: the fetcher's resolver (ureq's, wrapped) drops loopback, private (RFC 1918, `fc00::/7`), link-local, CGNAT `100.64/10`, unspecified, multicast, broadcast addresses, also IPv4 inside IPv6 (mapped, compatible, NAT64, 6to4); literal addresses are checked before every request; redirects are followed by MDEdit (at most 5, 10 s in all), never `https` → `http`. A configured proxy may itself be local. The e2e build allows loopback (its test server). | `protocol::tests::web_images_never_come_from_local_addresses` (address table, URLs, redirect targets) and `the_fetcher_does_not_connect_to_this_computer` (a server on 127.0.0.1 by address, `localhost` and `::ffff:127.0.0.1`: the old fetcher connects and returns the image; now 0 connections). | `0d5aa6b` |
| **SP-4** | A drive-path link (`C:\x.md`, `C:/x.md`) goes to `link_open_file` like a relative one (`ui/src/shell/links.ts` `linkKind`); Rust applies the same `.md`/`.txt` and existence rules. `C:x.md` (drive-relative) still does nothing. | `ui/src/security.test.ts` SP-4 (run with the old condition: fails). | `7daf643` |

Also: version 0.1.0-rc.2, checklist steps, e2e check for SP-2: `5b1dbb2`. This report and the checklist R1 hash: the last commit.

## 2. Decisions made (for the user to confirm)

The coordinator's decisions, as built:

1. **SP-2:** network images of other computers never load, whatever the web-image permission or
   setting; same-share (and same mapped drive) images keep working; the bar and setting cover
   `http(s)` only and say "web images". *Mine:* the setting's access key moved from R to **E**
   ("Always load w&eb images"; W is taken by Word wrap). The tooltip is shown for the forms the page
   can recognise (UNC, `//host`, `file://host`, WebDAV); an image on a mapped network drive gets the
   plain placeholder (the page cannot know the drive is remote).
2. **VA-1:** a cap of **32 container nodes** (quotes 32 deep, lists 16 levels, since a list level is
   a list and an item). Deeper content is a `raw_block` (shown as its source, saved unchanged).
   *Mine:* counting nodes rather than "container levels" keeps the JSON under 90 levels for lists too
   (32 list levels would be 64 nodes, about 140 JSON levels). Deltas the page builds deeper (by
   editing) are limited by serde_json's 128 levels and handled without a crash (tested).
3. **VA-2:** dependent load flag 0x800, delay-load of `bcrypt`, `bcryptprimitives`, `dwmapi`,
   `SetDefaultDllDirectories(SYSTEM32)` first in `main`.
4. **VA-3 / DI-3:** portable only with an existing `mdedit-settings.json`; only NotFound means no
   settings. *Mine:* a folder named `mdedit-settings.json` does not count (`is_file`).
5. **DI-1:** scan off the main thread, network entries skipped, each folder once; the first window
   waits **1.5 s** at most (*mine*); a scan that takes longer offers nothing this time — the files stay
   on disk for the next start.
6. **VA-4 / DI-2:** exact name and owner SID. *Mine:* the token's default owner is accepted besides its
   user (files an elevated administrator writes belong to the Administrators group). Where owners
   cannot be read (FAT/exFAT USB sticks, some network file systems) nothing is offered — the safe
   side; such a stick loses the offer of an interrupted save (the temporary file stays on disk).
7. **SP-1:** only the document's folder and below; others left out with a notice, no dialog. *Mine:*
   the check runs after `..` and links are resolved on disk (a link inside the folder that points
   elsewhere counts as outside); an untitled document exports no local image; Print is not limited
   (it shows what the view shows and writes no file of its own — the PDF export is limited).
8. **VA-5:** refuse a local path whose components lead through a link to a network path. *Mine:* also
   for a path on a mapped network drive reached through a link; allowed when the document itself leads
   to that share or drive (a documents folder that is a link to a NAS keeps its pictures). Tested with
   a fake resolver here.
9. **VA-6:** the coordinator's address list. *Mine:* also multicast, broadcast, `0.0.0.0/8`,
   `240.0.0.0/4`, `192.0.0.0/24`, IPv4-compatible IPv6, NAT64 and 6to4 forms of blocked IPv4; a
   configured proxy may be local (corporate proxies on 10.x); through a proxy the name is also looked
   up locally and checked.
10. **SP-4:** as decided.
11. **Notes:** behaviour changes are recorded in `ARCHITECTURE.md` (§4.1, §8.5, §9.1, §9.2, §10.5,
    §12.4, marked "security fix round, 2026-11-15"); `REQUIREMENTS.md` is read-only by the brief, so
    nothing was written there. IMG-6's wording ("remote images") now means web images; NF-3's "wherever
    they are on local disk" is narrowed for exports (SP-1) and network images (SP-2) — for the user to
    carry into the requirements if wanted.

## 3. Changed expectations

`3-tests/` (cases, contract, properties): **no change.** The runner's results are unchanged (§4).

Other tests changed because a fix requires it (please confirm):

- `src-tauri/src/protocol.rs`: `network_paths_are_gated` asserted that UNC images load once remote
  images are allowed (the SP-2 leak); replaced by `network_paths_of_other_hosts_are_never_served`.
- `mdedit/e2e/export.mjs` `images` (SP-1): the document's `../outside/out.png` is now left out:
  embedded export 2 images / 3 placeholders (was 3 / 2); linked exports copy only `in.png` (no
  `out.png` in `linked_files`, no `beside_files`); after Load web images 3 images / 2 placeholders
  (was 4 / 1); the DOCX has `[outside]` alt text; new check that the bar names the 1 image left out.
- `mdedit/e2e/features.mjs` `security`: one check added (SP-2), none changed.
- Manual checklist `6-milestones/MANUAL-CHECKLIST.md`: section 0 (create `mdedit-settings.json`
  with `{}` beside the test copy — without it the test copy would now use the real
  `%APPDATA%\MDEdit\settings.json`), steps **11, 13, Q5, R2, R6, 109** (portable mode), **33**
  (drive-path link), **51, 83, 84, 86** ("web images", Alt+E), **79** (exports leave out images outside
  the document's folder), **93, Q7** (network images of other computers never load), **R1** (the new
  exe's hash). The sign-off page was not rebuilt (not this round's job): these are the steps whose text
  changed.

## 4. Gates

All after the last product commit (`5b1dbb2`), one heavy run at a time:

| Gate | Result |
|---|---|
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | total 409/409 cases, `must` 0/828 failing, `should` **0/180** failing (unchanged); every implemented property ok (15 × 64 runs; P-15, P-16 not implemented, as before). Also run after VA-1 alone: the same. |
| `cargo test --workspace` | all green: 189 passed, 1 ignored (the symlink save test that needs the symlink right, as before). |
| `npm test` (ui) | 11 files, 131 tests passed. |
| Fuzz seeds 1–3 | no crash; identical to the base run: seed 1 488 saves, 98.8 % at level 0, 1 fidelity warning (`##### **foo***\)*`); seed 2 99.4 %, 0; seed 3 99.0 %, 2 (`- [x] > \<b\>a`, `foo ***bar \****baz…`). No new kind. |
| e2e build (`node e2e/build.mjs`) and suites touched, one at a time, with the existing harness (own WebView2 data, settings and recovery folders, fake clipboard; no registry, printers or Recent items) | `run7 --only render,security`: 22/22 (the remote image through the 127.0.0.1 test server, the new SP-2 check, protocol limits); `run8 --only images`: 11/11 (SP-1 expectations); `run5 --only flow7,windows,review`: 40/40 (crash-recovery offers through the new `session_init` wait, several windows, recent files, settings); `run6 --only settings`: 10/10 (the settings dialog with the new strings). The e2e exe starting at all also shows the delay-loaded DLLs and `SetDefaultDllDirectories` work. No MDEdit, tauri-driver or Edge driver process left afterwards. |
| App build `npm run tauri:build` | ok (§5). |

## 5. Release executable

`mdedit/target/release/mdedit.exe`, built with `npm run tauri:build` from commit `5b1dbb2` (only this
report untracked): **20,737,536 bytes**, SHA-256
**`0D78FDFCE6607202C1A4D81B7BCA324A5837089FB9AAB3EAA07344B0FCE39879`**, version 0.1.0-rc.2 (version
resource; no `0.1.0-rc.1` left in it), unsigned. Checklist step R1 now names this hash.

`dumpbin /LOADCONFIG`: **Dependent Load Flag 0x800**. `dumpbin /DEPENDENTS`: static imports are only
KnownDLLs (`advapi32`, `kernel32`, `user32`, `ole32`, `gdi32`, `shlwapi`, `shell32`, `combase`, `imm32`,
`oleaut32`, `ws2_32`; `ntdll` is always loaded), API sets (`api-ms-win-core-*`, `api-ms-win-crt-*`,
resolved by the loader's API-set map to System32 hosts) and `comctl32.dll` (bound side by side by the
manifest, from WinSxS); **delay load dependencies: `bcryptprimitives.dll`, `dwmapi.dll`, `bcrypt.dll`**
(were static). Why that is enough: before `main` nothing outside KnownDLLs/API sets/SxS is loaded, and
the 0x800 flag restricts the static imports to System32 where the loader honours it; the delay-loaded
DLLs and every later load by bare name (`uxtheme.dll`, `dbghelp.dll`, …) happen after
`SetDefaultDllDirectories(SYSTEM32)`, which the unit test shows excludes the executable's folder.
Test-only names in the exe: 0 each for `MDEDIT_SETTINGS_DIR`, `MDEDIT_E2E_ARGS`, `MDEDIT_WEBVIEW_DATA`,
`MDEDIT_E2E_FAKE_CLIPBOARD`, `e2e_dialog_answer`.

## 6. Not done, and observed

- Everything in scope is done. Part 2 (DC*, CF*, DI-4 … DI-7) is not touched.
- **Observed, not fixed (outside scope, for part 2):** a footnote definition nested under another one
  by indentation (`[^a0]: x` / `    [^a1]: x` / `        [^a2]: x`) is not saved byte-identically when
  the page sends the document as a full delta without `$keep` (the third line becomes `    \[^a2]: x`).
  Found while testing VA-1; not depth-related (3 levels), and the real page sends `$keep` for untouched
  blocks, so it may not occur in use. Repro: `Session::open` that text, `save_in_memory` with
  `Delta::from_doc(&g.doc)`.
- VA-5 with real symbolic links was not run on this PC (no symlink right without elevation; the
  test skips itself); the decision code is tested with a fake resolver, and checklist step Q7 covers it
  by hand.
- VA-2 was checked with `dumpbin` and a planted-DLL unit test on a test binary, not by starting the
  exe from a folder with planted DLLs (as instructed).
