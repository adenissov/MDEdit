# Milestone brief — M20, hotfix: new advisories for ammonia, zbus, zvariant and ws (BUG-019)

M20 follows `6-milestones/BRIEF.md`, `M11-BRIEF.md` §3, `M13-BRIEF.md` §3 and the **Hotfix** lane of
`7-changes/README.md` §4: one fixer, alone; an independent security review; every gate; a new build.
It is run the way M18 was (`M18-BRIEF.md`, `M18-REPORT.md`). Where they differ, this brief wins.

## 1. The item

`7-changes/BUG-019.md`. Read it in full.

## 2. The fix

1. **Failing check first:** `cargo audit` in `mdedit/` (the coordinator gives the path of the tool), and
   `npm audit` in `mdedit/ui` and `mdedit/e2e`, with and without `--omit=dev`. Record the results.
2. **Rust, `mdedit/Cargo.lock`:** `ammonia` 4.2.7, `zbus` 5.19.2 (with `zbus_macros`), `zvariant` 5.15.2,
   each with `cargo update -p … --precise …`. Raise the version in `crates/mdedit-core/Cargo.toml` to
   `ammonia = "4.2.7"`, so a fresh lock cannot fall back. No other crate changes unless a new
   version requires it: list each and why; stop and ask if any is more than a patch release.
3. **Why 4.2.7 and not 4.2.8:** the lowest version that fixes the advisory. 4.2.8 cleans `ping`, `background`
   and CSS `image-set`, which the allow-list does not have. Confirm this from the sources; if one is
   reachable, take 4.2.8 and say so.
4. **npm, `ui` and `e2e`:** `ws` to 8.23.2 in both lock files; anything else only if the fixed version is
   inside the range its user allows. No `overrides`, no major releases (`jsdom`, `webdriverio`): report
   what stays, and what it would take. Use `npx -y npm@11.6.2`. No shipped package changes.
5. **Read the upstream changes** `ammonia` 4.2.5 → 4.2.7. 4.2.6 adds URL cleaning for `srcset` and `cite`;
   both are in `sanitize.json`, and `export/sanitize.rs` puts a placeholder in `src` and `srcset` and
   replaces it after the cleaning. Show that local, relative, `http(s)` and refused `srcset` sources
   come out as before, with a test for each if the vectors do not cover it. **No expected result of an existing
   test changes.** If the view (DOMPurify) and the export now differ, stop and report.
6. `cargo audit`: **0 vulnerabilities**. `npm audit --omit=dev --audit-level=moderate`: 0.

## 2a. Added after the first look (user, 2026-12-30): BUG-020

The update changes exports: `ammonia` 4.2.6 and later check `srcset` and `cite` against the schemes, and a
drive path (`C:/…`) is taken for a scheme. The user decided: update, and accept drive letters.

1. **Failing tests first**, in Rust, and as shared vectors where the view and the export can be compared: `img` and `source`
   with `src` and `srcset` on a drive path (`C:/`, `C:\`, lower case, mixed with relative sources and descriptors).
2. **The change:** the 26 single letters are added to the schemes in `sanitize.rs`, nothing else.
3. **Tests that nothing else opened:** `href` with `x:…`, `C:/…`, `javascript:` in its known disguises, `data:`,
   `vbscript:`; `cite`, `longdesc` and every other URL attribute of the allow-list with a one-letter scheme: the result
   is written down, compared with 4.2.5, and harmless. In the view and in both forms (`sanitize`, `sanitize_export`).
4. **Accepted differences from before:** `cite` loses schemes that are not allowed, and `srcset` loses malformed
   http URLs. Neither shows a picture today. They are named in the report.
5. An export in the real application (run8 or a check beside it) shows such a picture in the HTML file.
6. The security review examines §2a separately, also for single-letter protocol handlers.

## 3. Gates

- `cargo test --workspace` in `mdedit/`; `npm test` and `npm run check` in `mdedit/ui`.
- The runner, after `cargo build --release -p mdedit-cli -p mdedit-test-runner`:
  `target/release/mdedit-test-runner --driver "node drivers/coder-2/driver.ts" --cases ../3-tests/suite --cases ../3-tests/holdout --properties`
- `node drivers/coder-2/fuzz.ts <seed>` for seeds 1–3: no crash, no new kind of failure.
- `node e2e/build.mjs`, then run8 (export and the sanitizer vectors) and run10 (hardening), one at a time.
  The coordinator runs the other suites after the review.
- `node scripts/notices.mjs` in `mdedit/ui`: only the versions change.
- The coordinator makes the release build.

## 4. Version

The last code commit sets `0.1.0-rc.15` in the places where the rc.14 version commit set it.

## 5. Rules

As `M18-BRIEF.md` §5, with these differences:
- Commits end with the single line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- One heavy job at a time, started only with at least 1.2 GB of memory free. A run killed for low
  memory is reported, not started again.
- Never touch the system clipboard, and never stop a program you did not start.

## 6. Output

`6-milestones/M20-REPORT.md`: the audits before and after, the lock-file diffs, the gates with counts, the
upstream changes (§2.5), the exposure, and what stays open (§2.4).

## 7. Review (a separate agent)

As `M18-BRIEF.md` §7: lock files, checksums and sources; the upstream diff, read independently; the exposure;
the audits; at least the unit tests, `npm test` and the runner run again; the version. Appended to the report.
