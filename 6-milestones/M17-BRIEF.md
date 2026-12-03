# Milestone brief — M17, hotfix: two dependency advisories (BUG-009)

M17 follows `6-milestones/BRIEF.md`, the rules added in `6-milestones/M11-BRIEF.md` §3 and
`6-milestones/M13-BRIEF.md` §3, and the **Hotfix** lane of `7-changes/README.md` §4: one fixer,
alone, ahead of the queue; an independent security review; every gate; a new build. Where they
differ, this brief wins.

## 1. The item

`7-changes/BUG-009.md`. Read it in full. In short: `cargo audit` in `mdedit/` reports

| Advisory | Crate | Fixed in |
|---|---|---|
| RUSTSEC-2026-0592 (stack overflow in `Url::origin()` on nested `blob:` URLs) | `url` 2.5.8 | 2.5.9 |
| RUSTSEC-2026-0594 (private cookie nonces repeat after fork) | `cookie` 0.18.2 | 0.18.3 |

The 6 "unmaintained"/"unsound" warnings are out of scope (Linux-only or build-time crates).

`cargo-audit` is installed outside the repository; the coordinator gives you its path. Do not
install tools into the user's Cargo or npm folders.

## 2. The fix

1. **Failing check first:** run `cargo audit` in `mdedit/` and record the result (2 vulnerabilities).
2. **Update only these two crates** in `mdedit/Cargo.lock`, to the patched versions:
   `cargo update -p url --precise 2.5.9` and `cargo update -p cookie --precise 0.18.3`.
   - No `Cargo.toml` change, no other crate's version change, unless a patched version requires
     it. If it does, list each extra change and why; stop and ask if any is more than a patch
     release.
   - Show the full `Cargo.lock` diff in the report.
3. `cargo audit` again: **0 vulnerabilities** (the 6 warnings may stay).

## 3. Gates

- `cargo test --workspace` (in `mdedit/`).
- `npm test` in `mdedit/ui`.
- The runner, after `cargo build --release -p mdedit-cli -p mdedit-test-runner`:
  `target/release/mdedit-test-runner --driver "node drivers/coder-2/driver.ts" --cases ../3-tests/suite --cases ../3-tests/holdout --properties`
  Every `must` passes; no `should` regresses.
- `node drivers/coder-2/fuzz.ts <seed>` for seeds 1–3: no crash, no new kind of failure.
- The e2e suites that use URLs and the network: `e2e/hardening.mjs`, `e2e/run7.mjs` (if remote
  images and links are there; find the suites that cover links, remote images and the IPC), and
  `e2e/export.mjs`. Build first with `node e2e/build.mjs`. The coordinator runs `all.mjs` after the
  review.
- The app builds: `npm run tauri:build` in `mdedit/ui`, with its path check.

## 4. Version

The last code commit sets the version to `0.1.0-rc.12` in every place `d187381` changed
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
- Report a run killed for low memory instead of retrying it.
- Do not kill an MDEdit that is running from `mdedit/target/release/`.

## 6. Output

`6-milestones/M17-REPORT.md`, in the form of BRIEF.md §7: the audit before and after, the
`Cargo.lock` diff, the gates with their counts, what changed between 2.5.8 and 2.5.9 of `url` and
0.18.2 and 0.18.3 of `cookie` (from the crate sources in Cargo's registry), and the known gaps.

## 7. Review (a separate agent)

An independent security reviewer who did not make the fix checks, and appends to the report:
- that `Cargo.lock` changed only as stated, and the crates come from crates.io with the expected
  checksums;
- the upstream changes between the old and new versions of both crates (read the sources), and
  that nothing else came in;
- `cargo audit` result; that the gates in the report were really run (re-run at least the unit
  tests and the runner);
- that the version is `0.1.0-rc.12` everywhere and nothing else changed.
