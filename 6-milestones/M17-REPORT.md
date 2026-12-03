# M17 report: hotfix BUG-009, two dependency advisories (url, cookie)

Brief: `M17-BRIEF.md` (Hotfix lane), on top of `M13-BRIEF.md` §3, `M11-BRIEF.md` §3 and `BRIEF.md`.
Item: `../7-changes/BUG-009.md`. Dates are UTC. Tool: cargo-audit 0.23.0, installed outside the
repository; cargo 1.99.1.

Commits, in order:

| Commit | What |
|---|---|
| `1806a90` | Cargo.lock: url 2.5.9 and cookie 0.18.3 for RUSTSEC-2026-0592 and RUSTSEC-2026-0594 (BUG-009) |
| `789e55b` | Version 0.1.0-rc.12 |

This report is committed after them and touches only `6-milestones/`, so a build of `789e55b` keeps
its clean ID. **The release build should be made from `789e55b`.**

## 1. Done

Only `mdedit/Cargo.lock` changed for the fix: no `Cargo.toml`, no source file.

1. **Failing check first.** `cargo audit` in `mdedit/` at `74f6473` (the code of rc.11), condensed (one line per finding):

   ```
   Scanning Cargo.lock for vulnerabilities (540 crate dependencies)
   Crate:     cookie   Version: 0.18.2   ID: RUSTSEC-2026-0594  Severity: 6.5 (medium)  Solution: Upgrade to >=0.18.3
   Crate:     url      Version: 2.5.8    ID: RUSTSEC-2026-0592                          Solution: Upgrade to >=2.5.9
   warnings: chrono 0.4.45 (unmaintained, RUSTSEC-2026-0543), proc-macro-error 1.0.4 (unmaintained,
     RUSTSEC-2024-0370), zbus_names 4.3.5 (RUSTSEC-2026-0371), zvariant 5.15.1 (RUSTSEC-2026-0370),
     zvariant_derive 5.15.1 (RUSTSEC-2026-0372) (unmaintained), glib 0.18.5 (unsound,
     RUSTSEC-2024-0429), pin-project-lite 0.2.17 (yanked)
   error: 2 vulnerabilities found!
   warning: 7 allowed warnings found
   ```

   The 7th warning, `pin-project-lite` 0.2.17 **yanked**, is new since the CI run of BUG-009 (which
   saw 6). It is not an advisory and does not fail `cargo audit` (see §7).

2. **The update.** `cargo update -p url --precise 2.5.9`, then `cargo update -p cookie --precise 0.18.3`.

   | Crate | Before | After | Why |
   |---|---|---|---|
   | `url` | 2.5.8 | 2.5.9 | RUSTSEC-2026-0592 |
   | `cookie` | 0.18.2 | 0.18.3 | RUSTSEC-2026-0594 |
   | `form_urlencoded` | 1.2.2 | 1.2.3 | required: `url` 2.5.9 depends on `form_urlencoded = "1.2.3"` (2.5.8: `"1.2.2"`). A patch release. |

   No other crate version changed. `percent-encoding` stays 2.3.2, which both new versions accept;
   `idna` stays 1.1.0, unchanged.

   **One side effect undone** (decision, §6): the update (the two `cargo update` commands, run one after the other before I read the diff) also re-resolved one existing
   edge, `cssparser-macros` 0.7.1 → `syn`, from `syn 3.0.10` to `syn 2.0.119`. No crate version
   changed (both `syn` versions were and stay in the lock), and nothing required it:
   `cssparser-macros` asks for `syn = ">=2,<4"`, which 3.0.10 meets. I put the edge back to
   `syn 3.0.10` (one line), and `cargo metadata --locked` accepts the lock as it is, so cargo does not
   want to change it. Every later cargo run (tests, builds, the e2e build) left `Cargo.lock`
   unchanged.

   The full `Cargo.lock` diff of `1806a90`:

   ```diff
   @@ -592,9 +592,9 @@ dependencies = [
    [[package]]
    name = "cookie"
   -version = "0.18.2"
   +version = "0.18.3"
    source = "registry+https://github.com/rust-lang/crates.io-index"
   -checksum = "1a373e3602691c3cdea496d2f0ee5935151e6168fe87739483c463db1b2f2f87"
   +checksum = "d55f2d6c30eeec7d5c6f98bd4395d4abb1895629eab97ee6522d340623615f8a"
    dependencies = [
     "time",
     "version_check",
   @@ -1187,9 +1187,9 @@ checksum = "aa9a19cbb55df58761df49b23516a86d432839add4af60fc256da840f66ed35b"
    [[package]]
    name = "form_urlencoded"
   -version = "1.2.2"
   +version = "1.2.3"
    source = "registry+https://github.com/rust-lang/crates.io-index"
   -checksum = "cb4cb245038516f5f85277875cdaa4f7d2c9a0fa0468de06ed190163b1581fcf"
   +checksum = "afa489199eaffb1211795df1c6236ce1ad0d41a6fa45250add73e3b02420f06e"
    dependencies = [
     "percent-encoding",
    ]
   @@ -4657,9 +4657,9 @@ dependencies = [
    [[package]]
    name = "url"
   -version = "2.5.8"
   +version = "2.5.9"
    source = "registry+https://github.com/rust-lang/crates.io-index"
   -checksum = "ff67a8a4397373c3ef660812acab3268222035010ab8680ec4215f38ba3d0eed"
   +checksum = "f00cd2407bb42c0ef17be88d4cf020f5cceffd121665bac9b8b9493a369b3b1a"
    dependencies = [
     "form_urlencoded",
     "idna",
   ```

   `789e55b` adds one more line to it: the `mdedit` package's version, `0.1.0-rc.11` → `0.1.0-rc.12`.

3. **After.** `cargo audit` at `1806a90` (and again at `789e55b`, same lock), condensed:

   ```
   Scanning Cargo.lock for vulnerabilities (540 crate dependencies)
   (the same 7 warnings as above; no vulnerability)
   warning: 7 allowed warnings found
   ```

   Exit code 0: **0 vulnerabilities**.

4. **Version.** `0.1.0-rc.12` in the six files `d187381` changed: `mdedit/Cargo.lock` (the `mdedit`
   package), `mdedit/README.md`, `mdedit/src-tauri/Cargo.toml`, `mdedit/src-tauri/tauri.conf.json`,
   `mdedit/ui/package.json`, `mdedit/ui/package-lock.json` (two places). 7 lines, nothing else.

## 2. What changed upstream (read from the crate sources in Cargo's registry)

### `url` 2.5.8 → 2.5.9

Files that differ: `src/lib.rs`, `src/origin.rs`, `src/parser.rs`, `src/path_segments.rs`, the
manifests, `.cargo_vcs_info.json` (upstream commit `d6ea13c5` → `ad1c66cb`) and tests
(`tests/unit.rs`, `tests/wpt.rs`, `tests/urltestdata.json`, `tests/setters_tests.json`,
`tests/expected_failures.txt`). The manifest changes only its version and `form_urlencoded`
1.2.2 → 1.2.3; no dependency is added. Each of the three crates also ships its own `Cargo.lock`,
which differs between the versions; I did not read those, as Cargo does not use the lock file of a
dependency.

- **The fix (`src/origin.rs`).** For a `blob:` URL, `url_origin` used to parse the path as a URL and
  take that URL's origin, recursively, so `blob:blob:blob:…` recursed once per level until the
  stack overflowed. Now the inner URL's origin is taken only when its scheme is `http`, `https` or
  `file` (as the URL Standard says); everything else, including a nested `blob:`, is an opaque
  origin. The recursion is at most one level.
  ```rust
  -                Ok(ref url) => url_origin(url),
  -                Err(_) => Origin::new_opaque(),
  +                Ok(ref url) if matches!(url.scheme(), "http" | "https" | "file") => url_origin(url),
  +                _ => Origin::new_opaque(),
  ```
- **Other changes in the release (`src/parser.rs`), all toward the URL Standard:**
  - the path percent-encode set is now built on the query set; the one character it adds is `^`
    (`` ` `` was already in it, through the fragment set), so a `^` in a path is now written `%5E`
    (the userinfo set no longer adds `^` itself; it inherits it);
  - a `\` after a port ends the port only for special schemes (with a default port); for other
    schemes it is an invalid port;
  - `file:` URLs: the step that dropped the host when the path starts with a Windows drive letter
    is removed;
  - `..` removal searches for the previous slash only inside the path (a fix for quadratic parsing
    of many `..` segments at the root, and for the slash after `file://` when a setter parses into
    an empty path);
  - small refactors (`?` in `next_utf8`, `Option::filter`), no behaviour change.
- `src/lib.rs`: doc text (the `set_scheme` rules name `file` as special) and `html_root_url`.
  `src/path_segments.rs`: two doc comments ("a URL").

MDEdit's own code does not call `Url::origin()`. The other parser changes could change how a URL is
serialized; the runner (LINK cases), the unit tests and the e2e suites for links, remote images and
export all pass (§3).

### `form_urlencoded` 1.2.2 → 1.2.3

`src/lib.rs`: `Serializer::for_suffix` used to panic when `start_position` was past the end of the
target; now it clamps it to the target's length (doc line added). The manifest raises its
`percent-encoding` requirement from 2.3.0 to 2.3.2 (the lock already has 2.3.2). Nothing else.

### `cookie` 0.18.2 → 0.18.3

`src/secure/private.rs`: the nonce of a private (encrypted) cookie now comes from the operating
system (`rand::rngs::OsRng`) instead of the thread-local generator (`rand::thread_rng()`), whose
state a forked child shares with its parent. The other differences are the version in the
manifests, `.cargo_vcs_info.json`, and a CHANGELOG entry ("Private cookies are now encrypted with
nonces generated by the operating system."). The dependencies are unchanged.

## 3. Gates

All on the final code, `789e55b` (version commit; the code is the same as `1806a90`'s).

| Gate | Result |
|---|---|
| `cargo audit` | before (`74f6473`): **2 vulnerabilities**, 7 allowed warnings; after: **0 vulnerabilities**, the same 7 warnings |
| `cargo test --workspace` | **242 passed, 0 failed, 2 ignored** |
| `npm test` (`mdedit/ui`) | **25 files, 283 tests passed** |
| Runner, suite + holdout + properties (after `cargo build --release -p mdedit-cli -p mdedit-test-runner`) | **460 / 460 cases**, must failures **0/970**, should failures **0/184** (as in M15); P-01 … P-14 and P-17 ok (64 runs each); P-15 and P-16 not implemented (as before) |
| Fuzz seeds 1–3 | **1 / 0 / 2** failures (488 saves each; 98.8 / 99.4 / 99.0 % at level 0), all of the known kind "fidelity warning … cannot be written so that it reads back as the same document"; the same counts and rates as M14 and M15 |
| e2e build (`node e2e/build.mjs`) | built at `789e55b` (clean ID); path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header" |
| e2e run7 (`features.mjs`: the image protocol and its security limits, remote images, links, paste) | **81/82**: the one failure is "GitHub's renderer is available (cmark-gfm)", not installed here, as in M14 and M15 |
| e2e run8 (`export.mjs`: export and print; remote images blocked until allowed, the sanitizers) | **99/99** (Word skipped without its opt-in, as before) |
| e2e run10 (`hardening.mjs`: perf, a11y, keys, contrast; the remote-image info bar, links) | **136/136** |
| e2e run6 `--only context,settings` (`shell.mjs`: Open Link on a link, the page cannot open files through Open Link) | **27/27** |
| The app builds: `npm run tauri:build` (`mdedit/ui`) | built at `789e55b` (clean ID): `target/release/mdedit.exe`; path check "nothing of this computer found (5 kinds searched)", "no build time in the PE header". No MDEdit was running from `target/release/` |

**Which suites, and why.** The brief names `hardening.mjs` and `export.mjs`; they are modules, run by
`run10.mjs` and `run8.mjs`. `run7.mjs` runs `features.mjs`, which holds the image protocol, its
security limits and the remote-image checks against a server on 127.0.0.1. The IPC check for links
(Open Link accepts only web and mail links, never files) is in `shell.mjs`, run by `run6.mjs`
sections `context` and `settings`. No suite was run with an opt-in (clipboard, Word, shell,
cmark-gfm). No run was killed for low memory.

## 4. Tests added

None. The failing check is `cargo audit` (local, and CI's `.github/workflows/audit.yml`), which now
passes.

## 5. Deviations

None from the architecture.

## 6. Decisions made (for the user to confirm)

1. **`form_urlencoded` 1.2.2 → 1.2.3 taken with `url`.** `url` 2.5.9 requires it; it is a patch
   release (one panic replaced by a clamp), so the brief allows it without asking.
2. **The `cssparser-macros` → `syn` edge kept at `syn 3.0.10`.** `cargo update` re-resolved it to
   `syn 2.0.119` although nothing required it. I restored the original line so that the lock changes
   only as the brief says; `cargo metadata --locked` and every later build accept it unchanged.
3. **`pin-project-lite` 0.2.17 (yanked) left as it is.** The brief allows no other crate change, and
   a yanked version is not a vulnerability and does not fail CI's `cargo audit`.

## 7. Known gaps

- **The 6 known warnings stay** (out of scope, BUG-009): `glib`, `zbus_names`, `zvariant`,
  `zvariant_derive` are in the Linux-only part of Tauri's tree; `chrono` and `proc-macro-error` are
  build-time only.
- **New: `pin-project-lite` 0.2.17 is yanked** (a 7th warning, not in the CI run that opened
  BUG-009). It is not an advisory; a yanked release usually means a mistake in that release, so a
  later item could move it to the current patch release after reading why it was yanked.
- **Not run by me:** the release build to ship (the coordinator's; my `tauri:build` was the gate only), `e2e/all.mjs` (the coordinator runs it
  after the review), the e2e suites not listed above.

## 8. Blocking issues

None.

## Security review

Independent reviewer (did not make the fix). Reviewed `74f6473..12bfd19`; the code under review is
`789e55b`. Tool: cargo-audit 0.23.0. Every item below was checked by re-running or reading, not
taken from the report.

**Verdict: approve.** The fix does what BUG-009 asks and nothing else; both advisories are gone,
the crates are the crates.io ones, and the gates reproduce. No major finding. Two minor findings
are pre-existing weaknesses of the navigation guard that the new `url` parsing touches; neither is
reachable from a document, and neither blocks rc.12. They should become a tracker item.

### Findings

**Major:** none.

**Minor 1. The navigation guard checks the host but not the scheme; with `url` 2.5.9 a `file:`
URL with the host `tauri.localhost` and a drive-letter path now passes it.**
- Evidence: `mdedit/src-tauri/src/docwin.rs` lines 42-44, `may_navigate` returns true when
  `url.host_str() == Some("tauri.localhost")`, whatever the scheme. A small program against each
  `url` version (offline, from the registry cache) gives for `file://tauri.localhost/C:/Windows/x.html`:
  2.5.8 `file:///C:/Windows/x.html`, host `None` (guard says no); 2.5.9
  `file://tauri.localhost/C:/Windows/x.html`, host `Some("tauri.localhost")` (guard says yes). This
  is the removed "drop the host before a drive letter" step. Without a drive letter
  (`file://tauri.localhost/share/x`) the host was already kept in 2.5.8, so the gap itself predates
  M17; 2.5.9 widens it to drive-letter paths.
- Reachability: none found. Markdown links are rendered with `data-href` and no `href`
  (`mdedit/ui/src/pm/schema.ts` lines 246-248); HTML blocks keep only http, https, mailto, `#` and
  relative `href`s (`mdedit/crates/mdedit-core/src/export/sanitize.rs` lines 39-43) and their
  clicks are cancelled (`mdedit/ui/src/pm/nodeviews/index.ts` line 257); the CSP has
  `form-action 'none'`, no inline script. The guard is defence in depth.
- Recommendation (new tracker item, not for this hotfix): `may_navigate` should require the
  scheme too (`http`/`https` with host `tauri.localhost`, or `tauri`), with a unit test that
  includes `file://tauri.localhost/C:/x` and `ftp://tauri.localhost/`.

**Minor 2. Tauri lets a navigation through when its URL does not parse; `url` 2.5.9 rejects one
more form, so the guard is skipped for it.**
- Evidence: `tauri-runtime-wry` 2.12.3 `src/lib.rs` lines 4821-4826 call MDEdit's handler only
  when `Url::parse` succeeds, else `.unwrap_or(true)` (allow). In 2.5.9 a `\` after a port is an
  invalid port for non-special schemes: `ms-settings://h:1\x` and `foo://h:1\x` parse in 2.5.8
  (host `h`, so the guard would say no) and are `Err(InvalidPort)` in 2.5.9. Unparseable forms
  already existed in 2.5.8 (`foo://h:99999/x` InvalidPort, `ms-settings://[zz]/`
  InvalidIpv6Address), so the fail-open is pre-existing; 2.5.9 adds one form.
- Reachability: none found, for the same reasons as Minor 1 (no document `href` other than
  http, https, mailto, `#`, relative). Recent Chromium also parses non-special URLs by the URL
  Standard, under which this form is invalid there too.
- Recommendation: record it as a known gap of the guard (upstream behaviour; MDEdit cannot change
  it through `on_navigation`), and keep the rule that no document-controlled `href` reaches a
  navigable element. Consider reporting the fail-open upstream.

**Note 1. MDEdit's own security checks do not use the `url` crate.** The only use of `url` types
in MDEdit's code is `may_navigate` above (`tauri::Url`). The image protocol
(`mdedit/src-tauri/src/protocol.rs`) reads the request through `http::Uri` and its own query
decoder; local and `file:` sources go through MDEdit's own resolver (`images::resolve`, with the
UNC/NTLM rules); web images are fetched by `ureq`, whose URL type is `http::Uri`, and are checked
by `may_fetch_with` / `blocked_ip` (string and IP based); Open Link is `is_external_url`
(`mdedit/crates/mdedit-platform/src/windows/clipboard.rs` lines 156-160, string prefix check). So
`^` now written `%5E` in a path, the `..` change and the `file:` host change do not alter any of
these decisions. Checked: `..` still cannot climb above the root in either version
(`http://tauri.localhost/a/../../b` and `file:///C:/a/../../b` give the same result in both).

**Note 2. The sanitizer (`ammonia` 4.2.5) uses `url` only to read a scheme, and fails closed.**
`ammonia` `src/lib.rs` lines 2082-2089: a value that parses is kept if its scheme is allowed;
`RelativeUrlWithoutBase` is kept (MDEdit uses `UrlRelative::PassThrough`, so nothing is
rewritten); any other parse error drops the attribute. 2.5.9 only adds a parse error (and never
turns an error into a success), so it can only drop more attributes, never keep one it dropped
before. MDEdit's own `href` filter runs on every `href` anyway (`sanitize.rs` lines 159-166).

**Note 3. The changed `cookie` code is not compiled into MDEdit.** `cookie` 0.18.3 is built with no
features (`cargo tree -i cookie -f '{p} [{f}]'`: `cookie v0.18.3 []`); `src/secure/` (the only code
change) is behind the `private`/`signed` features (`src/lib.rs` line 90). The advisory was not
exploitable here (as BUG-009 says); the update is for the audit gate. `cookie` has a `build.rs`; it
is unchanged between the versions (feature probe through `version_check` only).

**Note 4. Upstream sources: nothing unexpected.** `diff -r` of the registry sources:
- `url`: `src/lib.rs` (doc text, `html_root_url`), `src/origin.rs` (the advisory fix, `blob:` inner
  origin only for http/https/file: `blob:blob:http://x/` now has origin `null`, was `http://x`),
  `src/parser.rs` (the four behaviour changes the report lists, plus two refactors), and
  `src/path_segments.rs` (two doc comments), manifests, VCS info, tests. No `build.rs`
  (`build = false`), no new dependency (only `form_urlencoded` 1.2.2 → 1.2.3), the `unsafe` count in
  `src/` is unchanged (1 in `parser.rs`, in both versions), no file or network access added.
- `form_urlencoded`: `src/lib.rs` (`for_suffix` clamps instead of panicking) and the
  `percent-encoding` requirement 2.3.0 → 2.3.2 (the lock already has 2.3.2). Nothing else.
- `cookie`: `src/secure/private.rs` (`thread_rng()` → `OsRng`), version, CHANGELOG, VCS info.
- The report's description of the three crates is accurate.

**Note 5. The lock and its checksums.** `git diff 74f6473 789e55b` touches only the six files the
report names (13 lines changed each way): `cookie`, `form_urlencoded`, `url` (version and
checksum each) and the `mdedit` version in `Cargo.lock`, and the version in `README.md`,
`src-tauri/Cargo.toml`, `tauri.conf.json`, `package.json`, `package-lock.json` (two places).
`12bfd19` touches only this report. The `cssparser-macros` 0.7.1 entry is byte-identical to the
base (`syn 3.0.10`); its manifest asks for `syn >=2,<4`; `cargo metadata --locked` accepts the
lock and `cargo tree --locked -i syn@3.0.10` lists `cssparser-macros` under it. SHA-256 of the
cached `.crate` files equals the `Cargo.lock` checksum and the crates.io index entry for all six
versions (old and new): url 2.5.9 `f00cd240…3b1a`, cookie 0.18.3 `d55f2d6c…f8a`, form_urlencoded
1.2.3 `afa48919…f06e`, and the old three equal the base lock's checksums.

**Note 6. Version.** `0.1.0-rc.12` in all seven places; no `0.1.0-rc.11` is left under `mdedit/`
(`git grep`). The working tree was clean before and after the reviewer's runs (no file changed by
the tests or builds).

### What the reviewer ran (on `789e55b`'s code)

| Check | Result | Report |
|---|---|---|
| cargo-audit 0.23.0, current lock | 0 vulnerabilities, 7 allowed warnings (the same 7, incl. `pin-project-lite` yanked), exit 0 | same |
| cargo-audit 0.23.0, base lock (`74f6473`) | 2 vulnerabilities (RUSTSEC-2026-0594 cookie, RUSTSEC-2026-0592 url), 7 warnings | same |
| `cargo test --workspace` | 242 passed, 0 failed, 2 ignored | same |
| `npm test` (`mdedit/ui`) | 25 files, 283 tests passed | same |
| `cargo build --release -p mdedit-cli -p mdedit-test-runner` | ok (already up to date from the fixer's build of the same tree) | — |
| Runner, suite + holdout + properties | 460 / 460, must 0/970, should 0/184; P-01 … P-14, P-17 ok (64 runs each); P-15, P-16 not implemented | same |
| `url` 2.5.8 vs 2.5.9 on 11 URLs (scratch program, outside the repository) | differences as in Minor 1, Minor 2, Note 1, Note 4 | — |

Not re-run: the e2e suites, the fuzz seeds and `tauri:build` (they open windows or are the
coordinator's); the reviewer relies on the report's results for those.
