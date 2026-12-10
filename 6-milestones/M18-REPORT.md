# M18 report: hotfix BUG-011, new advisories for serde_json and DOMPurify

Brief: `M18-BRIEF.md` (Hotfix lane), on top of `M13-BRIEF.md` §3, `M11-BRIEF.md` §3 and `BRIEF.md`.
Item: `../7-changes/BUG-011.md`. Model: `M17-REPORT.md`. Dates are UTC (2026-12-09). Tools:
cargo-audit 0.23.0, installed outside the repository; npm 11.6.2 (`npx -y npm@11.6.2`), as CI.

Commits, in order:

| Commit | What |
|---|---|
| `df3f99c` | serde_json 1.0.157 (`Cargo.lock`), dompurify 3.5.0 (`ui/package.json`, `ui/package-lock.json`), `THIRD-PARTY-NOTICES.txt` regenerated (BUG-011) |
| `58b712b` | Version 0.1.0-rc.13 |

This report is committed after them and touches only `6-milestones/`, so a build of `58b712b` keeps
its clean ID. **The release build should be made from `58b712b`.**

## 1. Done

No source file and no `Cargo.toml` changed. The fix touches `mdedit/Cargo.lock`,
`mdedit/ui/package.json`, `mdedit/ui/package-lock.json` and the generated
`mdedit/THIRD-PARTY-NOTICES.txt`.

### 1.1 Failing check first (at `4947859`, the code of rc.12)

`cargo audit` in `mdedit/`, condensed:

```
Scanning Cargo.lock for vulnerabilities (540 crate dependencies)
Crate: serde_json  Version: 1.0.154  ID: RUSTSEC-2026-0649  Deserializing RawValue from Map skips JSON validation       Solution: >=1.0.157
Crate: serde_json  Version: 1.0.154  ID: RUSTSEC-2026-0650  Parsing Value from untrusted input can overflow stack       Solution: >=1.0.157
Crate: serde_json  Version: 1.0.154  ID: RUSTSEC-2026-0659  Deserialization of bool in a map key can produce non-UTF-8 error message  Solution: >=1.0.156
warnings: chrono 0.4.45 (RUSTSEC-2026-0543), proc-macro-error 1.0.4 (RUSTSEC-2024-0370), zbus_names 4.3.5
  (RUSTSEC-2026-0371), zvariant 5.15.1 (RUSTSEC-2026-0370), zvariant_derive 5.15.1 (RUSTSEC-2026-0372)
  (unmaintained), glib 0.18.5 (unsound, RUSTSEC-2024-0429), pin-project-lite 0.2.17 (yanked),
  serde 1.0.229, serde_core 1.0.229, serde_derive 1.0.229 (yanked)
error: 3 vulnerabilities found!
warning: 10 allowed warnings found
```
Exit code 1.

The three `serde*` 1.0.229 **yanked** warnings are new since M17 (which saw 7 warnings). They are not
advisories and do not fail `cargo audit` (see §7).

`npm audit --omit=dev --audit-level=moderate` in `mdedit/ui`:

```
dompurify  <=3.4.18
Severity: high
DOMPurify: SAFE_FOR_TEMPLATES bypass: template expressions reassemble when sanitized output is reparsed (nested <form> and orphaned end tags) - GHSA-qm7q-q8h9-jg8q
DOMPurify SAFE_FOR_TEMPLATES bypass: nested <form> makes a template expression reassemble when sanitized output is reparsed - GHSA-hrxw-jjj6-2g2j
1 high severity vulnerability
```
Exit code 1. The ranges in `npm audit --json`: GHSA-qm7q-q8h9-jg8q `<3.4.18` (moderate),
GHSA-hrxw-jjj6-2g2j `<3.5.0` (high).

### 1.2 Rust: `cargo update -p serde_json --precise 1.0.157`

| Crate | Before | After | Why |
|---|---|---|---|
| `serde_json` | 1.0.154 | 1.0.157 | RUSTSEC-2026-0649, -0650, -0659 |

No other crate version changed. The 1.0.157 manifest asks for the same dependencies (only the dev
dependency `trybuild` moves), so nothing else was needed.

**One side effect undone, as in M17:** `cargo update` again re-resolved the existing
`cssparser-macros` 0.7.1 → `syn` edge from `syn 3.0.10` to `syn 2.0.119`. Nothing required it (its
manifest asks for `syn >=2,<4`). I restored the line. `cargo metadata --locked` accepts the lock,
and no later cargo run (tests, release builds, e2e build, `tauri:build`) changed `Cargo.lock`.

### 1.3 UI: `npx -y npm@11.6.2 install dompurify@3.5.0`

**Taken: 3.5.0.** It is the lowest version that fixes both advisories. 3.4.18 fixes only
GHSA-qm7q-q8h9-jg8q, and no 3.4.19 exists (registry versions: 3.4.17, 3.4.18, 3.5.0, 3.5.1).
3.5.0 is a minor release, accepted by the brief. 3.5.1 was not needed.

- `ui/package.json`: `"dompurify": "^3.4.17"` → `"^3.5.0"`, so a fresh install cannot resolve to
  an affected version.
- `package-lock.json` has exactly one `node_modules/dompurify` entry, 3.5.0. Mermaid 12.3.0's own
  requirement, `^3.4.17`, resolves to it (`npm ls dompurify`: `mermaid → dompurify@3.5.0 deduped`).
- No other package changed in `package-lock.json`.

### 1.4 Lock-file diffs (`df3f99c`, in full)

`mdedit/Cargo.lock`:

```diff
@@ -3502,9 +3502,9 @@ dependencies = [
 [[package]]
 name = "serde_json"
-version = "1.0.154"
+version = "1.0.157"
 source = "registry+https://github.com/rust-lang/crates.io-index"
-checksum = "e7e9cc8b1b85264074fbcc02a88680c4096b1e47df8f739dceb03bf482f04bd6"
+checksum = "debc07d7854b58dfc9e9b75c1ed833dbc8fa7e5a1458fc0c7e33d217567eb9cc"
 dependencies = [
  "foldhash",
  "indexmap 2.14.2",
```

`mdedit/ui/package-lock.json`:

```diff
@@ -18,7 +18,7 @@
         "@tauri-apps/api": "2.12.4",
-        "dompurify": "^3.4.17",
+        "dompurify": "^3.5.0",
         "github-markdown-css": "^5.9.0",
@@ -2726,9 +2726,9 @@
     "node_modules/dompurify": {
-      "version": "3.4.17",
-      "resolved": "https://registry.npmjs.org/dompurify/-/dompurify-3.4.17.tgz",
-      "integrity": "sha512-B/pSlYVHQ58kqISD/yDjuJ1yfzI34m1gF4lAod2bwSRhiN4K5Cl3H8Af7hqB2PmTL911tdEudnnXn5FnhRoz0w==",
+      "version": "3.5.0",
+      "resolved": "https://registry.npmjs.org/dompurify/-/dompurify-3.5.0.tgz",
+      "integrity": "sha512-LYC0ZkE8P1V42JsRYTwMdme/2ET8SpOc5AA2eOFjP/IadvRd2fwiT4TVz5vkfy0XUx12aS2UaRkTnfVPNOv9vw==",
       "license": "(MPL-2.0 OR Apache-2.0)",
```

`mdedit/ui/package.json`: the one `dompurify` line, as above.

The integrity values equal those `npm pack` reports for the registry tarballs of both versions.

`58b712b` adds the version lines (§1.6).

### 1.5 After

At `df3f99c`, and again at `58b712b` (same dependencies):

- `cargo audit`: no vulnerability; the same 10 allowed warnings; exit code 0.
- `npm audit --omit=dev --audit-level=moderate`: `found 0 vulnerabilities`; exit code 0.

**Both audits are at 0 vulnerabilities.**

### 1.6 Version

`0.1.0-rc.13` in the six files `789e55b` changed: `mdedit/Cargo.lock` (the `mdedit` package),
`mdedit/README.md`, `mdedit/src-tauri/Cargo.toml`, `mdedit/src-tauri/tauri.conf.json`,
`mdedit/ui/package.json` and `mdedit/ui/package-lock.json` (two places). That is 7 lines, nothing
else. No `0.1.0-rc.12` is left under `mdedit/`; the one remaining match is `cheerio ^1.0.0-rc.12` in
`e2e/package-lock.json`, a different package. Re-running `node scripts/notices.mjs` after the version
change left `THIRD-PARTY-NOTICES.txt` unchanged.

### 1.7 THIRD-PARTY-NOTICES.txt

Regenerated with `node scripts/notices.mjs`: 234 crates, 182 npm packages, 230 distinct licence
texts, as before. The diff changes 6 lines, each a version only: `serde_json 1.0.154` → `1.0.157`
(the crate list and two "Used by" lines) and `dompurify 3.4.17` → `3.5.0` (the package list and two
"Used by" lines). The licence texts and their grouping are unchanged.

## 2. What changed upstream

### 2.1 `serde_json` 1.0.154 → 1.0.157 (read from the crate sources in Cargo's registry)

Files that differ: `build.rs`, `src/de.rs`, `src/error.rs`, `src/lib.rs`, `src/number.rs`,
`src/raw.rs`, `src/read.rs`, `src/value/mod.rs`, the manifests, `.cargo_vcs_info.json` (upstream
commit `20572a6d` → `fb0e0849`), tests (`tests/test.rs`, new `tests/regression/issue1364.rs`) and
the crate's own `Cargo.lock`, which Cargo does not use for a dependency. The manifest changes only
its version and the dev dependency `trybuild`. No dependency is added.

- **RUSTSEC-2026-0649 and -0650 (`raw_value` feature only; `src/raw.rs`, `src/de.rs`,
  `src/read.rs`, `src/error.rs`).**
  - `RawValue::from_borrowed` / `from_owned`, used when a `RawValue` is built from a string handed
    in by a visitor, now validate the text. Leading or trailing whitespace is a new error
    (`RawValueWhitespace`). The text is walked by a new iterative `ignore_raw_value`, which must
    hold exactly one JSON value.
  - Inside it, an object key equal to the private token `$serde_json::private::RawValue`
    (including when spelled with `\u` escapes) is a new error, `NestedRawValue`.
  - Before, the text was trusted. That had two effects:
    - a `Map`/`Value` could produce a `RawValue` holding several values (0649);
    - when `Value` is parsed with the feature on, a `{"$serde_json::private::RawValue": "…"}`
      object has its string parsed again as JSON by a fresh parser with a fresh depth counter.
      Nested layers of this bypassed the 128-level limit and overflowed the stack (0650).
  - Now the nesting stops at one level.
  - `RawValue::from_string`, `to_raw_value` and the `NULL`/`TRUE`/`FALSE` constants keep their
    behaviour. `from_string` already validated; the constants are known valid.
- **RUSTSEC-2026-0659 (`src/de.rs`, map-key `deserialize_bool`).** The first byte of a key is now
  peeked rather than consumed before matching `t`/`f`. Before, the byte was consumed, so the error
  message for a key starting with a non-ASCII character could split a UTF-8 sequence.
- **Other changes:**
  - `ignore_value`: a dead fallback (`self.scratch.pop()` when no frame is open) is removed. It can
    only be reached at the top level, where the scratch stack is empty, so behaviour is unchanged.
  - `impl Display for Value` (`src/value/mod.rs`): writes are now collected in a 128-byte buffer
    before going to the `Formatter`. This is a speed change; the output text is the same. The
    `unsafe { str::from_utf8_unchecked }` moves into a helper that receives only whole writes of the
    serializer, as before.
  - `build.rs` now also writes two small generated files (`private.rs`, `private_test.rs`) into
    `OUT_DIR`. They are included by `src/lib.rs` and `tests/test.rs` and re-export a private test
    helper. Nothing is written outside `OUT_DIR`, and there is no network or process access.
  - `src/number.rs` (`arbitrary_precision` only, not enabled in MDEdit): a test helper moves into a
    trait, and the extra `f.to_string() == self.n` check is removed from `Number`'s `f64` path.
  - `src/lib.rs`: `html_root_url`.
- **Behaviour change visible to callers:** a JSON object with the private RawValue token as its key,
  holding a string that is not exactly one JSON value or that nests the token, is now an error where
  1.0.154 accepted it. Ordinary JSON is unaffected.

### 2.2 `dompurify` 3.4.17 → 3.5.0 (read from the registry tarballs)

Files that differ: `README.md`, `package.json` (version, dev dependencies and their overrides only;
no runtime dependency), `src/config.ts`, `src/purify.ts`, `src/regexp.ts`, `src/tags.ts`,
`src/types.ts`, `src/utils.ts`, and the built `dist/` files. Vite bundles `dist/purify.es.mjs`.

I checked that this file matches `src/`:
- every `const _x = function` of `src/purify.ts` is in it (two recursive ones under the bundler's
  `…2` names);
- `DOMPurify.version = "3.5.0"`;
- the new code (`TMPL_MARKER`, `COMMENT_UNSAFE`, `_isMalformedElement`, `_fosterTableContent`,
  `ACTIVE_CONFIG`) is present;
- no `fetch`, `XMLHttpRequest`, `eval`, `new Function` or dynamic `import` was added.

**The advisory fix (`SAFE_FOR_TEMPLATES` only).**
- Before, the last step was a regex over the serialized string. Now template expressions are
  stripped from the DOM tree before serializing (`_scrubOwnCharacterData(body)`).
- Text that a reparse would put somewhere else is moved first. Content inside table structure is
  moved where the parser would foster-parent it (`_fosterTableContent`), so a reparse cannot join
  fragments.
- NUL characters are removed from text.
- A marker that forms across the boundary of two adjacent text nodes (e.g. split by a nested
  `<form>`) is scrubbed.

All of this runs only when `SAFE_FOR_TEMPLATES` is set.

**Changes that are not behind `SAFE_FOR_TEMPLATES`, and what they mean for MDEdit.** MDEdit's
sanitizers take string input, return strings, and use the default `SAFE_FOR_XML: true`.

| Change | Effect on MDEdit |
|---|---|
| Comments: the removal probe `COMMENT_MARKUP_PROBE` (`<` + tag char) is replaced by `COMMENT_UNSAFE`, which also matches data starting `>` or `->`, containing `-->` or `--!>`, or ending `<!-` | Stricter: a few more comments are dropped from HTML blocks. Comments are invisible, so nothing visible changes. |
| `_isMalformedElement`: void elements with children, `textarea`/`title` with an element child (beside the existing raw-text rule) | Shapes only a DOM-built or XML tree can have. MDEdit passes strings that the HTML parser builds, so this never applies. |
| `tags.ts`: `enterkeyhint`, `exportparts`, `inputmode`, `part` removed from the SVG **element** list (they are attribute names, listed there by mistake) | The view's sanitizer forbids `svg`. The print sanitizer (`ui/src/app/export.ts`, default lists) and Mermaid (default lists plus its own additions) allow SVG, but no SVG element has these names, so nothing real is dropped. |
| Attribute walk: attributes read through the cached getter, a missing entry skipped (a hook that removes several at once used to make `sanitize()` throw), `attributename`/`href` check by `indexOf` | MDEdit's one hook (`ui/src/render/sanitize.ts`) only changes or drops the attribute it is called for, so nothing changes. |
| Hook allow-lists are forked lazily before a hook sees them, instead of cloned per call | MDEdit's hook does not touch the allow-lists. |
| A nested `sanitize()` (from a hook) now restores the outer call's config afterwards; `_parseConfig` no longer short-circuits on an identical config object | MDEdit's hooks do not call `sanitize()`. MDEdit passes a fresh config object on each call. |
| `USE_PROFILES` with `ALLOWED_TAGS`/`ALLOWED_ATTR` now warns on the console | MDEdit does not use `USE_PROFILES` (milestone 7 review F3). |
| `IN_PLACE` hardening (a node that keeps returning makes the call throw), custom elements in SVG/MathML removed | Not used by MDEdit (no `IN_PLACE`, no `CUSTOM_ELEMENT_HANDLING`). |
| `RETURN_DOM` typings, the `matrix:` protocol in the doc comment (already in the 3.4.17 regex), refactors (`cloneSet`, `_sanitizeNode`, `_failClosed`, comments shortened) | None. |

Results that back this:
- `npm test`: the sanitizer unit test runs `sanitize-vectors.json` under jsdom.
- run8: view (DOMPurify) and export (ammonia) agree on **41 of 41 vectors**.
- run7: the Mermaid and paste checks pass (§3).

## 3. Exposure (BUG-011's first read, checked)

### 3.1 DOMPurify: confirmed, not reachable

- `SAFE_FOR_TEMPLATES` is set nowhere in `ui/src` (the only DOMPurify uses are
  `ui/src/render/sanitize.ts` and `ui/src/app/export.ts`).
- **Mermaid** 12.3.0: MDEdit's bundle uses `mermaid.core.mjs`, which imports the shared `dompurify`.
  Its calls are:
  - `DOMPurify.sanitize(svg, { ADD_TAGS, ADD_ATTR, HTML_INTEGRATION_POINTS })` after rendering;
  - `sanitizeText` with `{ FORBID_TAGS: ["style"] }`, or `config.dompurifyConfig` when set;
  - tooltips with the defaults;
  - two attribute hooks.

  None sets `SAFE_FOR_TEMPLATES`. MDEdit does not set `dompurifyConfig`, and lists it in Mermaid's
  `secure` keys (`ui/src/render/mermaid.ts` line 28), so a diagram's `%%{init}%%` cannot set it
  either.
- **The built bundle** (`ui/dist`, rebuilt by both builds at `58b712b`):
  - one DOMPurify, ``version=`3.5.0` ``;
  - no `3.4.1x` string left;
  - the 3.5.0-only message "tree kept changing during in-place" is present;
  - the only `SAFE_FOR_TEMPLATES` is the library's own `cfg.SAFE_FOR_TEMPLATES||!1` (default off).

The bypass was therefore not reachable in rc.12. The update is for the audit gate and keeps the
library that cleans untrusted HTML current.

### 3.2 serde_json: corrected in one point

- **`RawValue`:** MDEdit's code does not use it (no match in any `.rs` under `mdedit/`).
- **The `raw_value` feature is compiled in all the same.** `tauri` 2.12.5 and
  `serialize-to-javascript` 0.1.2 enable it (`cargo tree -e features -i serde_json`). They use only
  `RawValue::from_string`, which validated already and whose path is unchanged, so 0649 does not
  apply to them. But with the feature on, **every `Value` parse honours the RawValue token key**,
  which is the 0650 path. (`unbounded_depth` is enabled only on the build-time copy, through
  `cargo_metadata`; MDEdit never calls `disable_recursion_limit`.)
- **0659:** no `HashMap<bool, …>`/`BTreeMap<bool, …>` in MDEdit.
- **Where Rust parses `Value` from data that is not the app's own:**
  - **IPC (corrects BUG-011's first read).** Tauri parses each JSON invoke body with
    `serde_json::from_slice::<Value>` (`tauri` `src/ipc/protocol.rs` line 526). The body is written
    by MDEdit's own page, but part of it can come from outside: the document's JSON, sent with
    `doc_save`, `doc_to_text`, `recovery_checkpoint` and others, carries node attributes. Pasted
    HTML marked `data-mdedit` gets its node attributes from its `data-md` JSON
    (`ui/src/pm/schema.ts` lines 118-127, `attrsOf`; used by math, diagram, HTML, link-definition and
    raw blocks, images and inline atoms). ProseMirror keeps only the attribute names of the schema,
    but not their value types, and no `validate` is set. So a web page that a user copies from can
    put a nested object, including the token key, into an attribute value, and from there into the
    next IPC body.
    - Effect with 1.0.154: a crafted multi-layer value would overflow the stack in Tauri's parse,
      a crash of the app process (no code execution; unsaved work as of the last recovery
      checkpoint).
    - With 1.0.157 the nesting is an error, so the parse fails cleanly.
    - **I did not test this path end to end**, so it is "reachable as far as the code shows, crash
      only", not demonstrated.
  - **Files:**
    - the settings file (`src-tauri/src/settings.rs` line 24; in portable mode it lies beside the
      exe);
    - recovery `meta.json` (`src-tauri/src/files/recovery.rs` line 116);
    - the recent-files list (`src-tauri/src/recent.rs`);
    - in e2e builds only, `mdedit-e2e-env.json` (`src-tauri/src/shellint.rs` line 73).

    All of these are the app's own files; changing them needs write access to the user's folders.
  - **The test CLI and runner** (`crates/mdedit-cli`, `crates/mdedit-test-runner`): parse lines
    and files from the test harness. They are not in the exe.
  - **A Markdown document is not parsed as JSON in Rust.** Confirmed: the document text goes to
    `mdedit-core`'s parser. JSON comes only from the UI's ProseMirror JSON over IPC, as above.
- Worst case, as BUG-011 says, is a crash, not code execution. The correction is that one route to
  it starts outside the app (pasted HTML), not only from the app's own files.

## 4. Gates

All on `58b712b` (the version commit; same code as `df3f99c`). `git status` was clean after every
gate.

| Gate | Result |
|---|---|
| `cargo audit` | before (`4947859`): **3 vulnerabilities**, 10 allowed warnings, exit 1; after: **0 vulnerabilities**, the same 10 warnings, exit 0 |
| `npm audit --omit=dev --audit-level=moderate` | before: **1 high** (dompurify, 2 advisories), exit 1; after: **0 vulnerabilities**, exit 0 |
| `cargo test --workspace` | **242 passed, 0 failed, 2 ignored** (20 test binaries) |
| `npm test` (`mdedit/ui`) | **25 files, 283 tests passed** |
| Runner, suite + holdout + properties (after `cargo build --release -p mdedit-cli -p mdedit-test-runner`) | **460 / 460 cases**, must failures **0/970**, should failures **0/184** (as in M17); P-01 … P-14 and P-17 ok (64 runs each); P-15, P-16 not implemented (as before) |
| Fuzz seeds 1–3 | **1 / 0 / 2** failures (488 saves each; 98.8 / 99.4 / 99.0 % at level 0), all of the known kind "fidelity warning … cannot be written so that it reads back as the same document". Same counts and rates as M17 |
| e2e build (`node e2e/build.mjs`) | built at `58b712b` (clean ID); path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header" |
| e2e run7 (`features.mjs`: rendering incl. Mermaid and the review F6 diagram check, security, paste, images) | **81/82**: the one failure is "GitHub's renderer is available (cmark-gfm)", not installed here, as in M14, M15 and M17 |
| e2e run8 (`export.mjs`: export and print, the sanitizer vectors, diagrams in export) | **99/99** (Word skipped without its opt-in, as before); "view (DOMPurify) and export (ammonia) agree on 41 of 41 vectors" |
| e2e run10 (`hardening.mjs`: perf, a11y, keys, contrast) | **136/136** |
| The app builds: `npm run tauri:build` (`mdedit/ui`) | built at `58b712b` (clean ID): `target/release/mdedit.exe`; path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header". No MDEdit was running before the build |
| `node scripts/notices.mjs` | regenerated; only the two versions changed (§1.7) |

**Which suites, and why.** The brief names `hardening.mjs` and `export.mjs`; `run10.mjs` and
`run8.mjs` run them. `export.mjs` also holds the sanitizer vectors (`sanitize-vectors.json`) and the
diagrams in export. `run7.mjs` runs `features.mjs`, which holds the Mermaid rendering checks
(including a directive asking for HTML labels), the security section and paste. No other suite
loads the sanitizer vectors or draws Mermaid diagrams as its subject. No suite was run with an
opt-in (clipboard, Word, shell, cmark-gfm). **No run was killed for low memory.**

## 5. Tests added

None. The failing check is the audit (local, and CI's `.github/workflows/audit.yml`), which now
passes.

## 6. Deviations

None from the architecture.

## 7. Decisions made (for the user to confirm)

1. **DOMPurify 3.5.0, not 3.5.1.** 3.5.0 is the lowest version outside both advisory ranges
   (`<3.4.18`, `<3.5.0`). 3.5.1 was not needed.
2. **The `cssparser-macros` → `syn` edge kept at `syn 3.0.10`**, as in M17. `cargo update`
   re-resolved it again although nothing required it.
3. **The three yanked `serde` / `serde_core` / `serde_derive` 1.0.229 left as they are**, like
   `pin-project-lite` in M17. The brief allows no other change, and a yanked version is neither an
   advisory nor a CI failure.

## 8. Known gaps

- **The audit warnings stay** (out of scope): the 6 known advisory warnings (`glib`, `zbus_names`,
  `zvariant`, `zvariant_derive` in the Linux-only part of Tauri's tree; `chrono` and
  `proc-macro-error` build-time only). The yanked versions are now 4 (`pin-project-lite` 0.2.17,
  new since M17: `serde`, `serde_core`, `serde_derive` 1.0.229). A later item could move the serde
  family to its current patch release after reading why 1.0.229 was yanked.
- **Pasted attributes are not type-checked.** Attribute values of a node pasted from
  `data-mdedit` HTML are kept as given (§3.2). With 1.0.157 the serde_json crash is gone, but a
  later item could check pasted attributes against the schema (ProseMirror's `validate` per
  attribute, or a check in `attrsOf`), so that such values never reach Rust.
- **Not run by me:**
  - the release build to ship (the coordinator's; my `tauri:build` was the gate only);
  - `e2e/all.mjs` (the coordinator runs it after the review);
  - the e2e suites not listed above;
  - an end-to-end test of the paste → IPC route of §3.2.

## 9. Blocking issues

None.

## Security review

Independent reviewer (did not make the fix). Reviewed `4947859..3910269`; the code under review is
`58b712b`. Tools: cargo-audit 0.23.0, npm 11.6.2. Every item below was checked by re-running or
reading, not taken from the report. Registry queries were anonymous and generic.

**Verdict: approve.** The fix changes exactly what BUG-011 asks for. Both lock files point at the
crates.io and npm registry artefacts. The upstream changes hold nothing unexpected. Both audits are
at 0 vulnerabilities, and the gates reproduce. One minor finding qualifies the report's exposure
analysis for serde_json: the paste → IPC route is real, but on rc.12 the stack overflow needed a
deliberately built clipboard of tens of MB or more (unlikely, not excluded), while a much smaller
pasted value still blocks saving on both versions. The save blocking predates M18, is not a crash
or a path to code execution, and does **not** block rc.13. It should become a
tracker item, together with the report's §8 gap "pasted attributes are not type-checked".

### Findings

**Major:** none.

**Minor 1. Pasted `data-mdedit` HTML puts arbitrary JSON into node attributes, and from there into
the IPC body. On rc.12 the stack overflow on that route needed a payload of tens of MB or more. On
both versions a small value makes every save and recovery checkpoint of the document fail.**
- **Route (confirmed by reading):**
  - `ui/src/pm/schema.ts` lines 117-127: `ours` only checks that an ancestor has a `data-mdedit`
    attribute, which any web page can set. `attrsOf` then returns `JSON.parse(data-md)` as is.
  - `prosemirror-model` 1.25.13 `computeAttrs` keeps each schema attribute's value whatever its
    type, and the schema sets no `validate`.
  - `transformPastedHTML` (`cleanPastedHTML`) and `normalize` (`ui/src/pm/paste/index.ts`) do not
    touch attribute values.
  - The delta sends `n.attrs` unchanged (`ui/src/pm/delta.ts` line 15). It goes out with
    `recovery_checkpoint` 3 s after the change (`ui/src/app/files.ts`), and with `doc_save`.
  - Tauri 2.12.5 parses the body with `serde_json::from_slice::<Value>` (`src/ipc/protocol.rs`
    line 526), called directly in the custom-protocol handler.
  - Rust keeps the attributes as `serde_json::Map<String, Value>` (`mdedit-core`
    `model/doc.rs` line 11).
  - With `raw_value` on in the app's build (`cargo tree -e features,normal -i serde_json`, Windows
    target: `alloc`, `default`, `raw_value`, `std`; `unbounded_depth` is on only in the build-time
    copy, through `cargo_metadata`), Value's `visit_map` re-parses a `$serde_json::private::RawValue`
    string with `crate::from_str`, which starts a fresh depth counter (1.0.154
    `src/value/de.rs` lines 131-135).
- **Worst case on rc.12, measured.** I wrote a scratch program outside the repository against each
  serde_json version, release profile. MDEdit has no custom `[profile.release]`, and `mdedit.exe`
  reserves 1 MiB of stack (`SizeOfStackReserve` read from the PE header). Each layer was 120 or 126
  nested arrays around one token object. JSON string escaping doubles the size per layer.
  - 1.0.154 on a bare 1 MiB thread: 22 layers (16.8 MB), 23 × 126 (33.6 MB) and 24 × 126
    (67 MB, about 3,170 nesting levels) parse without overflow.
  - On smaller stacks: 16 × 120 overflowed on 512 KiB, 20 × 120 on 768 KiB, and 22 × 120 passed on
    900 KiB. That brackets the cost at roughly 310-330 bytes per nesting level.
  - The UI thread already has frames in use when the handler runs, and I did not measure them. So
    the real threshold is unmeasured: probably from a few tens of MB (23 layers) to about 134 MB
    (25 layers) of IPC body.
  - That body has to arrive as an HTML attribute on the clipboard (escaped again) and be
    re-serialized by the page.
  - **Assessment:** crash only (no code execution), and it needs a deliberately built clipboard of
    that size. Unlikely, but not excluded. The report's "a crafted multi-layer value would overflow
    the stack" is right in kind; its size is not stated there.
- **1.0.157, measured:** 2 layers (798 bytes) and every larger case fail with "unsupported
  nesting of RawValue". A single layer is still accepted and replaced by its inner value. That is
  harmless: the attribute is a free-form `Value` anyway.
- **What "fails cleanly" means for the user (both versions).** A Value parse error rejects the
  whole invoke:
  - The checkpoint fails silently: `console.error` only, so there is no recovery copy.
  - The save shows the "error.save" warning bar (`ui/src/app/files.ts`, `saveWith`).
  - The document cannot be saved from the formatted view while the pasted node is in it. Undo
    removes it.
  - The trigger is small on both versions: a value nested deeper than 128 (a 129-deep array, 258 bytes)
    already does this on rc.12, through the ordinary recursion limit (measured). On rc.13 two
    token layers also do it.
  - Pre-existing, not introduced by M18. It is a nuisance and denial of service for one document,
    not a crash or data corruption.
- **Not shown end to end:** that an object-valued attribute survives the node views and reaches
  the delta in the running app. That half is read from the code, not executed (see "Not verified").
- **Recommendation (new tracker item, not for this hotfix):**
  - In `attrsOf`, keep only the schema's attributes, with the expected primitive types (string,
    number, boolean, null; arrays only where the schema has them, such as table `aligns`). Drop the
    node's `data-md` otherwise.
  - Add a unit test with a nested object, a 200-deep array and the token key.
  - This is the report's §8 gap, which this finding makes concrete.

**Note 1. Upstream serde_json 1.0.154 → 1.0.157: nothing unexpected.** I unpacked the two `.crate`
files from Cargo's cache (their SHA-256 equals the lock checksum) into a scratch directory and ran
`diff -r`.
- The changed files are those the report lists.
- The manifest changes only the version and the dev dependency `trybuild`. The index entries list
  the same non-dev dependencies for 1.0.154 … 1.0.157.
- No `unsafe` was added. The one in `Display for Value` moved into a helper, still fed only whole
  serializer writes.
- No `std::process`, network or file access outside `build.rs`. `build.rs` writes only
  `OUT_DIR/private.rs` and `private_test.rs`.
- The report's description is accurate, with one small correction: `to_raw_value` now validates
  through `from_owned`, where it trusted before. For serde_json's own output that changes nothing.

**Note 2. Upstream dompurify 3.4.17 → 3.5.0: nothing unexpected.**
- I fetched the registry tarballs into a scratch directory. The installed
  `ui/node_modules/dompurify` is byte-identical to the 3.5.0 tarball (`diff -r`).
- The changed files are those the report lists. `package.json` changes the version, dev
  dependencies and overrides; `dependencies`/`optionalDependencies` stay `@types/trusted-types`
  only.
- No install-time scripts:
  - There is no `preinstall`, `install` or `postinstall`.
  - The `prepare` script is unchanged from 3.4.17, and npm does not run it for registry tarballs.
- The diff of `dist/purify.es.mjs` (the file Vite bundles) adds no `fetch`, `XMLHttpRequest`,
  `eval`, `new Function`, dynamic `import`, `postMessage` or storage access. It has no non-ASCII
  bytes. It has 13 lines over 200 characters against 12 in 3.4.17, all ordinary code.
- **What I read:** `utils.ts`, `regexp.ts`, `tags.ts` and `config.ts` in full. In `purify.ts` I
  read:
  - the list of added and removed functions;
  - the Trusted Types and IN_PLACE helpers (`_signOutput`, `_failClosed`, `_markVisited`,
    `_unmarkVisited`);
  - the attribute-value check (`_isUnsafeAttributeValue`);
  - the `SAFE_FOR_XML` uses. The one 3.4.17 match with no counterpart in 3.5.0 (old line 2457) is
    a shortened comment. The patch-linkage check it describes is still called (3.5.0 lines 1668
    and 2384).
- **What I did not read line by line:** `_isMalformedElement`, `_fosterTableContent`,
  `_sanitizeNode`, `_sanitize`, the `COMMENT_UNSAFE` call site and `types.ts`. For those I rely on
  the behavioural checks below. The rest of the report's table is the fixer's reading.
- Two refactors the table does not name: the inline attribute-breakout regex moved to
  `ATTR_VALUE_BREAKOUT`, unchanged; and the `lastIndex` reset moved from `unapply` into
  `regExpTest`. The other `/g` users (`stringReplace`, `stringMatch`) reset `lastIndex` by the
  language rules, so neither refactor changes behaviour.
- **Behavioural check (differential, scratch, outside the repository).**
  - Setup: 3.4.17 and 3.5.0 (`dist/purify.cjs.js` from the tarballs) under jsdom, with MDEdit's
    two configurations. The view's config uses its allow-lists and the same attribute hook, with a
    stand-in image rewrite. The print config is defaults plus `FORBID_TAGS`.
  - Inputs: 88 inputs, the 41 inputs of `sanitize-vectors.json` plus 47 classic and
    mutation-XSS vectors (namespace confusion, comment and `--!>` breakouts, `noscript`, template,
    table foster-parenting, NUL, template markers, `javascript:` variants, SVG/MathML links).
  - Result: one difference in 176 runs. With the print config, `<enterkeyhint>`/`<part>` inside
    SVG are now dropped (the `tags.ts` fix). That is stricter, as the report says.
  - No output became looser, and no call threw.
  - Together with `npm test` (the sanitizer vectors) and the report's run8 (41/41 view and export
    agree), this is the backstop for the parts not read line by line.

**Note 3. The yanked `serde`, `serde_core`, `serde_derive` 1.0.229.**
- crates.io shows them as yanked, with no yank message. There is no RustSec advisory for them;
  cargo-audit lists them only as "yanked" warnings.
- The likely reason is an inference, not a published statement:
  - 1.0.229 ("Update to syn 3") declares `rust-version` 1.56 for `serde`/`serde_core`, while its
    `serde_derive` needs 1.71.
  - 1.0.230, published the day before this review, notes "Synchronize serde's rust-version
    with serde_derive's", and declares 1.71 for all three.
- That is a toolchain-metadata problem. It has no security effect, and none for MDEdit, which
  builds with a current rustc.
- A yanked version in a lock file still builds (`--locked` included). It only stops new
  resolutions from choosing it.
- **It belongs in a later item, not this hotfix.** The brief allows only the two advisory updates,
  1.0.230 is one day old, and moving it would rebuild every serde derive in the tree. I agree with
  the report's §7.3.

**Note 4. Lock files, checksums, versions.**
- `git diff 4947859 58b712b` touches exactly seven files (20 lines each way):
  - `Cargo.lock`: the `mdedit` version, and the `serde_json` version and checksum;
  - `ui/package.json`: version and the `dompurify` range;
  - `ui/package-lock.json`: version ×2, the root `dompurify` range, and the `dompurify`
    version/resolved/integrity;
  - `THIRD-PARTY-NOTICES.txt`: 6 lines, versions only;
  - `README.md`, `src-tauri/Cargo.toml`, `tauri.conf.json`: the version.
- `3910269` touches only this report. The `cssparser-macros` → `syn 3.0.10` edge is untouched
  (no other hunk in `Cargo.lock`).
- Checksums:
  - `serde_json` 1.0.154 `e7e9cc8b…04bd6` and 1.0.157 `debc07d7…eb9cc`: the lock, the crates.io
    index entry and the SHA-256 of the cached `.crate` agree, for both.
  - `dompurify` 3.4.17 `sha512-B/pSlYVH…Roz0w==` and 3.5.0 `sha512-LYC0ZkE8…Ov9vw==`: the lock,
    the registry metadata (`dist.integrity`) and the SHA-512 of the downloaded tarball agree, for
    both.
- Registry advisory ranges (npm bulk advisory endpoint): GHSA-qm7q-q8h9-jg8q `<3.4.18`
  (moderate), GHSA-hrxw-jjj6-2g2j `<3.5.0` (high). 3.5.0 is outside both; 3.4.18 would not be.
- `0.1.0-rc.13` is in all seven places. No `0.1.0-rc.12` is left under `mdedit/` except
  `cheerio ^1.0.0-rc.12` in `e2e/package-lock.json`, another package.

**Note 5. DOMPurify exposure: confirmed not reachable.**
- `SAFE_FOR_TEMPLATES` appears nowhere in `ui/src`.
- Mermaid's package entry is `dist/mermaid.core.mjs`, which imports the shared `dompurify`. The
  `mermaid.core` chunks contain no `SAFE_FOR_TEMPLATES`. The matches are only in the
  self-contained `mermaid.js`, `mermaid.min.js` and `mermaid.esm*` bundles, which MDEdit does not
  use.
- MDEdit lists `dompurifyConfig` in Mermaid's `secure` keys (`ui/src/render/mermaid.ts` line 28).
- `npm ls dompurify`: one copy, 3.5.0, deduped under mermaid.
- In the on-disk `ui/dist` (the fixer's build, not rebuilt by me): one DOMPurify, version
  `3.5.0`, and its only `SAFE_FOR_TEMPLATES` is the default `e.SAFE_FOR_TEMPLATES||!1`.

### What the reviewer ran (on `58b712b`'s code)

| Check | Result | Report |
|---|---|---|
| cargo-audit 0.23.0, current lock | 0 vulnerabilities, 10 allowed warnings (6 advisory warnings, 4 yanked), exit 0 | same |
| cargo-audit 0.23.0, base lock (`4947859`) | 3 vulnerabilities (RUSTSEC-2026-0649, -0650, -0659, serde_json 1.0.154), 10 warnings, exit 1 | same |
| `npm audit --omit=dev --audit-level=moderate` (npm 11.6.2) | found 0 vulnerabilities, exit 0 | same |
| `cargo test --workspace` | 242 passed, 0 failed, 2 ignored (20 test binaries) | same |
| `npm test` (`mdedit/ui`) | 25 files, 283 tests passed | same |
| `cargo build --release -p mdedit-cli -p mdedit-test-runner` | ok (up to date from the fixer's build of the same tree) | — |
| Runner, suite + holdout + properties | 460 / 460, must 0/970, should 0/184; P-01 … P-14, P-17 ok (64 runs each); P-15, P-16 not implemented | same |
| serde_json 1.0.154 vs 1.0.157, token-layer payloads (scratch program) | as in Minor 1 | — |
| DOMPurify 3.4.17 vs 3.5.0, 88 inputs × 2 MDEdit configs (scratch, jsdom) | 1 difference, stricter (Note 2) | — |
| `git status` after all runs | clean | — |

### Not verified

- The e2e suites (run7, run8, run10, `all.mjs`), the fuzz seeds, `node e2e/build.mjs` and
  `npm run tauri:build`. They open windows or are the coordinator's; I rely on the report for them.
- The paste → IPC route in the running app. The JavaScript half (an object-valued attribute
  surviving the node views into the delta) is read from the code, not executed. The stack
  measurements are on a plain 1 MiB thread, not on the WebView2 UI thread, whose existing frames
  are unknown. So the overflow threshold on rc.12 is a range, not a number.
- Every line of the DOMPurify 3.5.0 `purify.ts` changes. See Note 2 for what was read, and for the
  differential check that stands in for the rest.
- The RustSec and GHSA advisory texts themselves. I relied on cargo-audit's database and npm's
  advisory endpoint, and checked that the code changes match them.
- `ui/dist` was the build on disk; I did not rebuild it.
