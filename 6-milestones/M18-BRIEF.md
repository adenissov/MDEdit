# Milestone brief — M18, hotfix: new advisories for serde_json and DOMPurify (BUG-011)

M18 follows `6-milestones/BRIEF.md`, the rules added in `6-milestones/M11-BRIEF.md` §3 and
`6-milestones/M13-BRIEF.md` §3, and the **Hotfix** lane of `7-changes/README.md` §4: one fixer,
alone, ahead of the queue; an independent security review; every gate; a new build. It is run the
way M17 was (`6-milestones/M17-BRIEF.md`, `M17-REPORT.md`). Where they differ, this brief wins.

## 1. The item

`7-changes/BUG-011.md`. Read it in full. In short:

| Advisory | Package | Fixed in |
|---|---|---|
| RUSTSEC-2026-0649, -0650, -0659 | `serde_json` 1.0.154 (Rust) | 1.0.157 |
| GHSA-qm7q-q8h9-jg8q, GHSA-hrxw-jjj6-2g2j (high) | `dompurify` 3.4.17 (UI; affected up to 3.4.18) | 3.5.0 |

The "unmaintained" warnings of `cargo audit` are out of scope.

`cargo-audit` is installed outside the repository; the coordinator gives you its path. Do not
install tools into the user's Cargo or npm folders.

## 2. The fix

1. **Failing check first:** `cargo audit` in `mdedit/` and `npm audit --omit=dev --audit-level=moderate`
   in `mdedit/ui`; record both results.
2. **Rust:** `cargo update -p serde_json --precise 1.0.157`. No `Cargo.toml` change, no other crate's
   version change unless the new version requires it (list each and why; stop and ask if any is more
   than a patch release).
3. **UI:** `dompurify` to the **lowest version that fixes both advisories** (expected 3.5.0, published
   2026-11-22). It is a minor release, not a patch: that is accepted for this item, because no 3.4.x
   fix exists. Do not take 3.5.1 unless 3.5.0 does not fix both; say which you took and why.
   - Use npm 11.6.2 (`npx -y npm@11.6.2 …`), as CI does; newer npm rejects the lock file.
   - Raise the range in `ui/package.json` to the new version, so a fresh install cannot fall back
     to an affected one. Mermaid depends on `dompurify` too: after the update there must be exactly
     one `dompurify` in `package-lock.json`, the new one.
   - No other package's version changes in `package-lock.json`. Show the full diff of both lock files.
4. **Read the upstream changes** (from the registry sources): `serde_json` 1.0.154 → 1.0.157 and
   `dompurify` 3.4.17 → the new version. Report each behaviour change that could reach MDEdit's
   sanitizing of HTML blocks (`ui/src/render/`, the `sanitize.json` list shared with Rust), Mermaid's
   rendering, or the JSON that Rust parses (settings, recent files, recovery data, IPC).
5. **Exposure:** confirm or correct BUG-011's first read: is `SAFE_FOR_TEMPLATES` set anywhere,
   including by Mermaid; does MDEdit use `RawValue`; where does Rust parse `Value` from data that
   is not the app's own.
6. Both audits again: **0 vulnerabilities**.

## 3. Gates

- `cargo test --workspace` (in `mdedit/`).
- `npm test` in `mdedit/ui`.
- The runner, after `cargo build --release -p mdedit-cli -p mdedit-test-runner`:
  `target/release/mdedit-test-runner --driver "node drivers/coder-2/driver.ts" --cases ../3-tests/suite --cases ../3-tests/holdout --properties`
  Every `must` passes; no `should` regresses.
- `node drivers/coder-2/fuzz.ts <seed>` for seeds 1–3: no crash, no new kind of failure.
- The e2e suites that cover HTML blocks, sanitizing, Mermaid, export and the hardening cases: at
  least `e2e/hardening.mjs` and `e2e/export.mjs`, and the suites with the sanitizer vectors and
  Mermaid diagrams (find them). Build first with `node e2e/build.mjs`. Run one suite at a time. The
  coordinator runs `all.mjs` after the review.
- The app builds: `npm run tauri:build` in `mdedit/ui`, with its path check.
- `node scripts/notices.mjs` in `mdedit/ui`: regenerate `mdedit/THIRD-PARTY-NOTICES.txt`; the
  versions in it change, nothing else should.

## 4. Version

The last code commit sets the version to `0.1.0-rc.13` in every place `789e55b` changed
(`mdedit/Cargo.lock` for the `mdedit` package, `mdedit/README.md`, `mdedit/src-tauri/Cargo.toml`,
`mdedit/src-tauri/tauri.conf.json`, `mdedit/ui/package.json`, `mdedit/ui/package-lock.json`).
The coordinator makes the release build.

## 5. Rules

As M13-BRIEF §3. In short:
- Commits by `MDEdit <noreply@mdedit.invalid>` with `TZ=UTC`, ending with the single line
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No session links.
- No clock times (also not as epoch or hex values), paths, account or machine names, or emails in
  anything committed. Dates are UTC dates.
- Stage by path; never stage `3-tests/` or `7-changes/`. Never push.
- Made-up files only. Never change this computer's theme, registry, input language, clipboard
  (other than as the e2e harness already does under its flag) or file associations.
- Report a run killed for low memory instead of retrying it. This PC has 8 GB; run one heavy job
  at a time.
- Do not kill an MDEdit that is running from `mdedit/target/release/`.
- Web queries are generic: no user name, paths or project details.

## 6. Output

`6-milestones/M18-REPORT.md`, in the form of BRIEF.md §7: both audits before and after, the lock-file
diffs, the gates with their counts, the upstream changes (§2.4), the exposure (§2.5), and the known
gaps.

## 7. Review (a separate agent)

An independent security reviewer who did not make the fix checks, and appends to the report:
- that both lock files and `ui/package.json` changed only as stated, and the packages come from
  crates.io and the npm registry with the expected checksums / integrity values;
- the upstream changes between the old and new versions (read the sources), and that nothing else
  came in;
- the exposure analysis, independently;
- both audit results; that the gates in the report were really run (re-run at least the unit tests,
  `npm test` and the runner);
- that the version is `0.1.0-rc.13` everywhere and nothing else changed.
