# M20 report: hotfix BUG-019 (ammonia, zbus, zvariant, ws) and BUG-020 (drive paths in exports)

Brief: `M20-BRIEF.md`, with §2a added after the first look. Items: `../7-changes/BUG-019.md`,
`../7-changes/BUG-020.md`. Dates are UTC (2026-12-31). Tools: cargo-audit 0.23.0, kept outside the
repository; npm 11.6.2 (`npx -y npm@11.6.2`).

| Commit | What |
|---|---|
| `026f7d9` | ammonia 4.2.7 (BUG-019), the 26 drive letters in `sanitize.rs`, and all tests (BUG-020) |
| `49ecf92` | zbus and zbus_macros 5.19.2, zvariant 5.15.2, zvariant_utils 4.2.1: `Cargo.lock` only |
| `3026258` | ws 8.23.2 in the lock files of `ui` and `e2e` |
| `5b7c39a` | `THIRD-PARTY-NOTICES.txt` regenerated |
| `5d37544` | Version 0.1.0-rc.15 |
| `144222b` | run8: the input document of the new check corrected (see §6) |
| `14e36c4` | A test for the folder rule with drive paths in raw HTML (§2) |

This report follows them and touches only `6-milestones/`. **Build and test
from `14e36c4` or later:** at `5d37544` run8 still has the wrong input. The two commits after `5d37544` change only test
code, so the program is the same.

## 1. Done

### 1.1 Failing check first (code of rc.14)

| Check | Before | After (at `144222b`) |
|---|---|---|
| `cargo audit`, 540 crates | **4 vulnerabilities**, exit 1; 12 allowed warnings | **0 vulnerabilities**, exit 0; 11 allowed warnings |
| `npm audit --omit=dev`, `ui` / `e2e` | 0 / 0 | 0 / 0 (also with `--audit-level=moderate`) |
| `npm audit`, `ui` | 4 high, exit 1 | 3 high, exit 1 |
| `npm audit`, `e2e` | 17 (7 moderate, 10 high), exit 1 | 16 (7 moderate, 9 high), exit 1 |

The four: RUSTSEC-2026-0716 (ammonia 4.2.5), -0724 and -0740 (zbus 5.19.0), -0741 (zvariant 5.15.1).
Warnings that stay: chrono, proc-macro-error, zbus_names, zvariant, zvariant_derive (unmaintained), glib
(unsound), and the yanked field-offset, pin-project-lite, serde, serde_core, serde_derive. The warning that went
is the yanked ammonia 4.2.5.

### 1.2 Lock files, package by package

| Package | Before | After | Why |
|---|---|---|---|
| `ammonia` | 4.2.5 | 4.2.7 | RUSTSEC-2026-0716; also raised in `crates/mdedit-core/Cargo.toml` |
| `zbus` | 5.19.0 | 5.19.2 | RUSTSEC-2026-0724, -0740 |
| `zbus_macros` | 5.19.0 | 5.19.2 | required by zbus 5.19.2 |
| `zvariant` | 5.15.1 | 5.15.2 | RUSTSEC-2026-0741 |
| `zvariant_utils` | 4.2.0 | 4.2.1 | required by zvariant 5.15.2; a patch release |
| `ws` (`ui`, `e2e`) | 8.23.0 | 8.23.2 | GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr; development only |

No other package changed. **Side effects undone:** the `cargo update` runs for zbus and zvariant also pointed
edges of unrelated crates (`windows-sys`, `getrandom`, `proc-macro-crate`) at other versions already in the lock
file. Only the four package entries were taken over; `cargo metadata --locked` accepts the result, and no later
build changed it. The checksums equal the SHA-256 of the crate files; the installed `ws` equals the
registry's tarball in both folders.

### 1.3 Lock-file diffs, in full (with the version commit)

```diff
--- a/mdedit/Cargo.lock
+++ b/mdedit/Cargo.lock
@@ -34,9 +34,9 @@ dependencies = [

 [[package]]
 name = "ammonia"
-version = "4.2.5"
+version = "4.2.7"
 source = "registry+https://github.com/rust-lang/crates.io-index"
-checksum = "b34ca49e407c06daac53f0c4debe8ff5df9cc2a4e9369d164a5d86ef8c219319"
+checksum = "46e8e86c5554732f3adf61fa85d9e5acd628c3399fce7211147b32a724532156"
 dependencies = [
  "cssparser 0.38.0",
  "html5ever 0.40.1",
@@ -2214,7 +2214,7 @@ dependencies = [

 [[package]]
 name = "mdedit"
-version = "0.1.0-rc.14"
+version = "0.1.0-rc.15"
 dependencies = [
  "base64 0.22.1",
  "encoding_rs",
@@ -5495,9 +5495,9 @@ dependencies = [

 [[package]]
 name = "zbus"
-version = "5.19.0"
+version = "5.19.2"
 source = "registry+https://github.com/rust-lang/crates.io-index"
-checksum = "5db4be7c075cb421e4b7ee645541604239bd243ba7c357511f4ff3a74b555907"
+checksum = "ab2f4ff70bd33dde7eeb4f4cc8d227d919fdbb45227c26ea72e4e343fb9ffd7b"
 dependencies = [
  "async-broadcast",
  "async-executor",
@@ -5530,9 +5530,9 @@ dependencies = [

 [[package]]
 name = "zbus_macros"
-version = "5.19.0"
+version = "5.19.2"
 source = "registry+https://github.com/rust-lang/crates.io-index"
-checksum = "2990635d09ade6df1868f72f8cac69a876a90981e8bd3c40b1be413f8dc88f40"
+checksum = "c7c03dd632319a517712c52b4839b3ea69b4fe702dc4d695886db808dc5307bd"
 dependencies = [
  "proc-macro-crate 3.5.0",
  "proc-macro2",
@@ -5637,9 +5637,9 @@ checksum = "29666d0abbfad1e3dc4dcf6144730dd3a3ab225bbbdac83319345b1b44ccfc1b"

 [[package]]
 name = "zvariant"
-version = "5.15.1"
+version = "5.15.2"
 source = "registry+https://github.com/rust-lang/crates.io-index"
-checksum = "80bf6d6cd6a4b601acb64cfb8284cdc643fcfa75ef26ae3c46ec8aa4e8a1fbb7"
+checksum = "e00fd8728c81d48b67a05acc60dae50faeefd3e22affd54593d1012f6d766346"
 dependencies = [
  "endi",
  "enumflags2",
@@ -5665,9 +5665,9 @@ dependencies = [

 [[package]]
 name = "zvariant_utils"
-version = "4.2.0"
+version = "4.2.1"
 source = "registry+https://github.com/rust-lang/crates.io-index"
-checksum = "bad0294361a320b694a328460dc73add56c306150f5cb6bfafc44446120008a3"
+checksum = "4ffb822eb6f6c1e6270fb5b36ed350e44ac6ae864ac333f9e055d72007b507da"
 dependencies = [
  "proc-macro2",
  "quote",
--- a/mdedit/e2e/package-lock.json
+++ b/mdedit/e2e/package-lock.json
@@ -2114,9 +2114,9 @@
       }
     },
     "node_modules/ws": {
-      "version": "8.23.0",
-      "resolved": "https://registry.npmjs.org/ws/-/ws-8.23.0.tgz",
-      "integrity": "sha512-wCkmX8QMOrKjgO8HW2WyDbTSGeqkocxgDzS9iR79rEAexty6/2qzilx3Ag8Tqf9ykop3irLKle0MtVn5qjVnoQ==",
+      "version": "8.23.2",
+      "resolved": "https://registry.npmjs.org/ws/-/ws-8.23.2.tgz",
+      "integrity": "sha512-k8Zc7HsqpROHbKpQHKLrwhmxCjtQjinQaM0+9KTmMvwl+kKvLKS3DZWvJYcBVcc1bRX0lo9T0zgVwmmclQ9V7g==",
       "dev": true,
       "license": "MIT",
       "engines": {
--- a/mdedit/ui/package-lock.json
+++ b/mdedit/ui/package-lock.json
@@ -1,12 +1,12 @@
 {
   "name": "mdedit-ui",
-  "version": "0.1.0-rc.14",
+  "version": "0.1.0-rc.15",
   "lockfileVersion": 3,
   "requires": true,
   "packages": {
     "": {
       "name": "mdedit-ui",
-      "version": "0.1.0-rc.14",
+      "version": "0.1.0-rc.15",
       "dependencies": {
         "@codemirror/commands": "^6.11.1",
         "@codemirror/lang-markdown": "^6.5.2",
@@ -4878,9 +4878,9 @@
       }
     },
     "node_modules/ws": {
-      "version": "8.23.0",
-      "resolved": "https://registry.npmjs.org/ws/-/ws-8.23.0.tgz",
-      "integrity": "sha512-wCkmX8QMOrKjgO8HW2WyDbTSGeqkocxgDzS9iR79rEAexty6/2qzilx3Ag8Tqf9ykop3irLKle0MtVn5qjVnoQ==",
+      "version": "8.23.2",
+      "resolved": "https://registry.npmjs.org/ws/-/ws-8.23.2.tgz",
+      "integrity": "sha512-k8Zc7HsqpROHbKpQHKLrwhmxCjtQjinQaM0+9KTmMvwl+kKvLKS3DZWvJYcBVcc1bRX0lo9T0zgVwmmclQ9V7g==",
       "dev": true,
       "license": "MIT",
       "engines": {
```

### 1.4 Version and notices

`0.1.0-rc.15` stands in the six files (7 lines) of the rc.14 commit `46e8601`; no `0.1.0-rc.14` is left in
them. The notices: 234 crates, 182 npm packages, 230 distinct licence texts; three lines differ, each only
in the version of ammonia. Generated again at the end: no change.

## 2. What the ammonia update changes for MDEdit

**4.2.7, not 4.2.8.** 4.2.8 cleans `ping`, `background` and CSS `image-set`. None is in the allow-list,
and 4.2.8 gave the same output as 4.2.7 on all 227 inputs below.

**The problem.** From 4.2.6 on, ammonia checks each source in `srcset`, and `cite`, against the allowed schemes before
MDEdit's own filter runs. It reads `C:/a.png` as the scheme `c`. It always did so for `src`: that is BUG-020. The
update alone would have extended it to `srcset`.

**The change.** The single letters `a` to `z` pass ammonia's check. MDEdit's filter then decides as for every
other scheme: links are refused, and the image rewrite takes only a drive path.

**How it was compared.** A program outside the repository ran 227 inputs (the 41 old shared vectors and 186 more) through
`sanitize.rs` with each version:

| | Rows that differ from 4.2.5 |
|---|---|
| 4.2.7 without the letters | 38, none of them one of the 41 vectors |
| 4.2.7 with the letters | `src` on a drive path now kept (BUG-020), and the accepted differences below; these rows were not counted |

**Accepted differences (brief §2a.4):**
- `cite` on `blockquote`, `q`, `ins`, `del` loses malformed http URLs and schemes that are not allowed (`javascript:`, `data:`, `urn:`,
  `ftp:`, `tel:`). For the script and data ones the export now agrees with the view. For `ftp:`, `tel:` and
  a malformed `http:` it now differs from the view, which keeps them. No browser follows `cite`.
  The brief names malformed URLs only for `srcset`; that `cite` loses them too is for the coordinator to accept.
- `srcset` loses malformed http URLs, such as `http://[bad`. They never showed a picture.

**The new tests fail without the change** (`cargo test -p mdedit-core --lib sanitize`, 9 tests):

| Code | Passed | Failed |
|---|---|---|
| ammonia 4.2.5, no letters | 6 | 3: `a_drive_path_is_a_local_image_not_a_scheme`, `cite_keeps_only_the_schemes_ammonia_checks`, `the_shared_vectors_pass` |
| ammonia 4.2.7, no letters | 6 | 3: `a_drive_path…`, `a_one_letter_scheme_opens_nothing_but_an_image`, `the_shared_vectors_pass` |
| ammonia 4.2.7, letters | 9 | 0 |

`srcset_sources_come_out_as_with_ammonia_4_2_5` and `a_one_letter_scheme…` pass with 4.2.5 and no letters: that is
the proof that the ordinary `srcset` forms come out as before and that no link was opened. The
output of the 41 old vectors is unchanged. No expected result of an existing test changed.

**One-letter schemes elsewhere (brief §2a.3).** `href` is refused in every spelling tried, all 26 letters included.
`cite`, `longdesc`, `usemap`, `itemtype`, and `action` on an ordinary element keep such a value in an
export, as with 4.2.5; the view drops it. No browser follows them there, and `form`, `button` and `base` are not allowed.

**Which files an export may now read (SP-1).** Before M20 an export never took a picture that raw HTML names by a drive
path. Now it follows the rule of all local pictures: only files in the document's folder or below it go in,
except in Print, which shows what the view shows. That rule (`export_images`) is unchanged. Its existing test had an absolute
path only in Markdown; the new test `a_drive_path_in_raw_html_is_exported_only_from_the_documents_folder` gives it
raw HTML with `src` and `srcset`: for HTML, PDF and DOCX the two pictures inside the folder are kept, the two outside are left out and counted.

**In the real application (brief §2a.5).** run8 has a new section with 5 checks: in an exported HTML file the pictures named by drive
paths in `src` and `srcset` are embedded and can be shown; a link to a drive path is not a link; the
form with linked pictures holds relative sources only. It was not run against the rc.14 program.

## 3. Upstream, read from the published sources

- **ammonia 4.2.7:** SVG animation names only in the SVG namespace (the advisory); 4.2.6: `srcset` parser, `srcset` and
  `cite` as URL attributes, the tree rewritten without recursion, nested CSS `url()`.
- **zbus 5.19.2:** limits on the handshake and on lengths before memory is taken; invalid messages give errors, not
  panics; EXTERNAL without credentials refused. **zbus_macros:** doc comments.
- **zvariant 5.15.2:** shared signatures (new `unsafe` code, with its reasoning in comments), saturating lengths, errors in place of
  panics. **zvariant_utils 4.2.1:** an error in place of a panic for too few fields.
- **ws 8.23.2:** parts of a message no longer keep large buffers alive; stricter header values.

Nothing unexpected was found.

## 4. Exposure

- **ammonia:** neither `math` nor `set` is in the allow-list, so the case of RUSTSEC-2026-0716 is not reachable.
- **zbus, zvariant:** not in the Windows build (`cargo tree --target x86_64-pc-windows-msvc`: none); they serve Linux.
- **ws:** only in the test tools (happy-dom, jsdom, webdriver); not shipped.

## 5. Gates

At `5d37544` unless said otherwise. The later commits change only test code.

| Gate | Result |
|---|---|
| `cargo test --workspace --locked` | 247 passed, 0 failed, 2 ignored |
| `cargo test --locked -p mdedit` at `14e36c4` | 63 passed, 0 failed (62 before the new test) |
| `npm test` | **4 of 6 full runs: 337/337. The first two: 336/337**, see below |
| `npm run check` | 1185 files, 0 errors, 0 warnings |
| Runner, suite and holdout | 460/460, must 0/970, should 0/184; 15 properties ok, P-15 and P-16 not implemented (as before) |
| Fuzz, seeds 1, 2, 3 | 1, 0, 2 failures of 488 saves each: the known fidelity warnings (counts as in M18 and M19) |
| `node e2e/build.mjs` | built from `5d37544`; path check clean |
| run8 | first 102/104, then **104/104** with the corrected input (§6) |
| run10 | 136/136 |
| Audits, notices | §1.1, §1.4 |

**The failure of `npm test`.** Both times the same test of `pastetext.test.ts`, "loose rows are a table …", took longer
than its limit of 8000 ms (8417 and 8531 ms). It is a time limit, not a wrong result. The test and the
code it tests are not touched by M20. The code before M20, run in turn with the new code, failed the same way in 1 of 3
timed runs (8139 ms). So the limit is too tight for this computer. It was left as it is; it can fail again in a
later gate.

## 6. Deviations

- **run8, first run: 2 of 104 failed, both in the new section, by a mistake in its test document.** It had
  `<picture>` outside any block. Markdown reads each tag there by itself, and the export closes `<picture>` before
  its `<source>`. The input now has it in a paragraph; the expectations did not change.
- The corrected input and the folder-rule test came after the version commit, so that is not the last code commit (brief §4).
- `ws` was first changed in the lock files only: `npm install` said "up to date" and left the old files in place. `npm ci`
  installed 8.23.2, before all gates.

## 7. What stays open

- **`ui`, 3 high (tests only):** `parse5` 7.3.0 through jsdom 26 and `@types/jsdom` 21. Fixed in 8.1.1, which
  needs a new major version of both.
- **`e2e`, 16 (tests only):** `parse5`, `domutils`, `css-what`, `css-select`, `cheerio-select`, `htmlparser2`, `glob`,
  `minimatch` and what depends on them, all under webdriverio 10.1.0. npm offers only a downgrade to 8.46.0. webdriverio 10.2.0
  exists; whether it helps was not checked. `readdir-glob` 3.0.0 is installed; 3.0.1 is in range but still affected, so it was left.
- **Existing, not filed:** the `<picture>` written outside any block (§6) loses its `<source>` choice in an export. The sanitizer
  gives the same for these tags with ammonia 4.2.5, so M20 did not cause it. Whether the view shows it right was not checked.
- **Existing, not filed:** the time limit in `pastetext.test.ts` (§5).
- `ARCHITECTURE.md` still names older ammonia versions; outside this brief.
- Not run, as the brief leaves them to others: the other e2e suites, the release build, the security review.

## Independent security review

By an agent that did not write the change. Reviewed: `git diff 5612a89..14e36c4`, and the documents up to `0ae7328`. Experiments
ran in a copy outside the repository. "Before" below is `5612a89` (ammonia 4.2.5, no letters).

**Verdict: approve.** The 26 letters open nothing but image sources, and those follow the folder rule. No finding blocks the build:
R-1 is older than M20, and R-2 concerns test tools only.

### Findings

| # | Severity | Finding |
|---|---|---|
| R-1 | Low, existing | **Deeply nested HTML makes the sanitizer very slow.** 100,000 nested `<div>` (500 KB) took 156 s with 4.2.7 and 143 s with 4.2.5, and an export cleans an HTML block more than once. Scenario: a stranger's document whose export seems to hang. No data is lost or leaked. Only the sanitizer was timed, not an export in the program. M20 did not cause it; it needs an item of its own. |
| R-2 | Low | **`ws` 8.23.2 has two newer advisories:** GHSA-8862-65x6-997w and GHSA-25qv-j4h4-x525 (both "high", denial of service), fixed in 8.23.4, which npm offers without a major release. So the full `npm audit` now gives **4 high in `ui` and 17 in `e2e`** (7 moderate, 10 high), not the 3 and 16 of §1.1. Scenario: a hostile WebSocket peer stalls a test run. `ws` is not in the program; the audit of shipped packages is still 0. |
| R-3 | Info, existing | **Print does not apply the folder rule.** Scenario: a stranger's document names `C:/…/private.png`; the user prints it to a PDF file and sends that on; the picture is in it, as it was in the view. ARCHITECTURE §10 says so ("Print keeps what the view shows"). M20 adds the spelling `src="C:/…"` in raw HTML. The same file could be reached in Print before by `file:///C:/…`, `C%3A/…`, `/…`, `../…`, a drive path in `srcset`, or Markdown. |
| R-4 | Info | **A second test with a tight time limit:** `details-review.test.ts`, "close tags with attributes, 500 KB" (107 ms, limit 100 ms) failed once, beside the test of BUG-021 (9344 ms, limit 8000 ms). M20 does not touch either. Belongs in BUG-021. |
| R-5 | Info | **Two texts are not exact.** §2 says that before M20 an export never took a picture that raw HTML names by a drive path; that is true of `src`, but `srcset` was taken, by the same folder rule. ARCHITECTURE §10 still names ammonia 4.2.5 and does not mention the letters. |

### What was checked

1. **Lock files and sources.** Only the five crates, `ws` and the version changed. The five checksums equal those of the crates.io index and
   the SHA-256 of the crate files; none is yanked. The `ws` integrity value equals the registry's and the hash of the tarball fetched again.
   `cargo metadata --locked` accepts the partly hand-made lock file. None of the crates has a build script.
2. **Upstream.** All six differences were read (test code only in passing). They match their change logs; nothing unrelated to them was seen. zbus and zvariant are
   not in the Windows build (`cargo tree`). `math` and `set` are not in the allow-list, so RUSTSEC-2026-0716 was not reachable.
3. **The relaxed check.** ammonia compares schemes only for `href`, `src`, `srcset`, `cite` on four elements, and attributes or elements
   that the allow-list lacks. So the letters can matter only for the first four; MDEdit's own filter decides `href`, `src` and
   `srcset`. Tested: 408,576 inputs (every allowed element and 11 others, every allowed attribute and 16 others, 56 values:
   one-letter schemes, disguised `javascript:`, UNC, `C:x`, device names, streams, mixed `srcset`), in both forms, before and after.
   - `href`: no difference in any row.
   - `src` on `img` and `source`: now reaches the rewrite, which keeps the drive form (`C:/`, `C:\`). `x:alert(1)` and `C:a.png` stay refused.
     A letter with a tab or line break before the colon (`j&#10;:…`) now passes the rewrite as a relative name; `images::resolve` refuses it
     because of the colon, so no file is opened (the tab form was run through the export code: nothing found).
     `C:/NUL`, `C:/con.png` and `C:/a.png:s` pass the sanitizer, but `images::resolve` refuses them before a file is opened (read in the code), as it
     does for the view.
   - `srcset` and `cite`: they only lose values, such as `javascript:` and `data:`. In a few `srcset` rows words of the document stay after the
     rewritten address (`…/local?src=C%3A%2Fa.png https://evil/x`). A browser reads them as an invalid descriptor, not as an address; the same before M20.
   - All other attributes: no difference.
   - 200,000 random pieces of broken HTML: no panic in either version, and no difference except in `src`, `srcset` and `cite`.
4. **The folder rule, on the final output.** A document named 15 pictures outside its folder, each in another way (drive path with `/`, `\`, lower
   case, entity, `srcset`, `<source>`, `..`, through a junction inside the folder, hidden in `<details>`, `file:`, `%3A`, rooted, relative, Markdown).
   HTML embedded, HTML linked (beside the document and elsewhere), the page body for PDF, and DOCX: **none of the 15 pictures, and
   none of their names, is in the output**; nothing was copied; all 15 are counted as left out. The pictures inside the folder are there.
   HTML and DOCX hold no path of the disk. The page body for PDF holds the address of an inside picture as the document wrote it. An export that
   contains a picture named by a full path shows that the path was right; `file:///` did that before too.
5. **The tests.** 4.2.7 without the letters: 6 passed, 3 failed, and the new folder-rule test fails too. 4.2.5 without the letters: 6 passed, 3 failed. The names are
   those of §2. The only line removed from `sanitize.rs` is the old scheme list; no expected result changed. `144222b` is a
   legitimate correction: only the input changed, and the export does clean each inline tag by itself (`html.rs`), so the first input could not work with any path (BUG-022).
6. **Version and privacy.** `0.1.0-rc.15` in 6 files, 7 lines; no rc.14 left. The added lines and commit messages up to `0ae7328` hold no
   account or machine name, local path, clock time or private email. Commit dates are in UTC.

### Runs

| Run | Result |
|---|---|
| `cargo audit` | 0 vulnerabilities, exit 0; 11 allowed warnings; 540 crates |
| `npm audit --omit=dev --audit-level=moderate`, `ui` / `e2e` | 0 / 0 |
| `npm audit`, `ui` / `e2e` | 4 / 17 (R-2) |
| `cargo test --workspace --locked` | 248 passed, 0 failed, 2 ignored |
| `npm test` | first run 335 of 337, both failures time limits (R-4); second run **337 of 337** |
| Runner, suite and holdout (with its release build of the two tools) | 460/460, must 0/970, should 0/184; 15 properties ok, 2 not implemented |

### Not checked

- The real application: run8, run10 and the other e2e suites, a real print, and the bytes of a finished PDF file.
- `npm run check`, the fuzz seeds, and generating the notices again (their difference was read: three lines, only the version).
- A mapped network drive and a real network share; the code that refuses them did not change.
- The release build of the program.

## After the review

(Coordinator, 2026-12-31.) The review approved the batch. What was done about its findings:

- **R-1** is BUG-023, **R-4** was added to BUG-021. Neither comes from M20.
- **R-2:** `ws` is now 8.23.4 in `ui` and `e2e` (lock files only, within the range its users allow; checksums as the
  registry gives them). The full audits are back to 3 (`ui`) and 16 (`e2e`), test tools only; shipped packages 0.
- **R-3** is the documented rule that Print shows what the view shows; unchanged, put to the user again.
- **R-5:** ARCHITECTURE §10 is corrected. For §2 of this report: before M20 an export did take a drive-path picture from
  `srcset`, by the same folder rule, only not from `src`.
- The difference in `cite` for malformed http URLs, which the brief had not named, is accepted: it is not visible.

## Final gates

(Coordinator, 2026-12-31, at `478ca1a`, one job at a time.) `npm test` 337/337; `npm run check` clean. End to end, all checks passed: run,
run5 218, run6 186, run8 104, run9 52, run10 136, run11 68, run13 47, run14 137, run15 89, run16 131. run7 147 of 148 (only the opt-in
cmark-gfm check).

**run12** (files handed over to a running MDEdit) passed in 2 of 4 full runs, 32 of 32. In the other two, one window of 27 came to the
front and lost it again about half a second later. `os-launch.ps1` now names what takes the front. In five more runs of that section two
passed; in the other three, one window each lost the front to a **Windows Terminal** window, a program of the user's that was
running on the PC and was left alone. All files opened, in front, with their content. The first two failures came before the
check named the program; the pattern is the same. Not a fault of MDEdit, and not hidden: the check still fails when it happens.
