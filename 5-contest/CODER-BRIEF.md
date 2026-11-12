# Coder brief — MDEdit core contest

You are one of two coders who each build the same part of MDEdit, independently, under different stances (§6). A judge will score both builds, mostly by running the test suite, including cases you will never see, and will pick one to keep. You will not see the other build and must not look for it.

## 1. The product and your part

MDEdit is a Windows Markdown editor: Rust core, Tauri 2 + WebView2, TypeScript + Svelte UI, ProseMirror for the formatted view, CodeMirror 6 for the raw view. The skeleton exists in `mdedit/` (stubs only).

**You build the document core and the editor model** — everything the test suite exercises:
- `mdedit-core`: decode/encode and line endings, front matter, parse to tree + source slices, the arena and generations, the emitter (Tier A splice, Tier R re-prefix, Tier B regenerate), neighbour repairs, the line-ending pass, the guard and its escalation, position maps (ARCHITECTURE §3–§4, §7, §8.1–§8.2).
- The editor model in `ui/src/`: the ProseMirror schema, baseline and delta, the commands of every contract step (the same functions the toolbar and menus will call), the CodeMirror raw view with its line-ending handling, view switching and the per-view undo histories (ARCHITECTURE §5–§6).
- `mdedit-cli`: the emit server the TypeScript side uses (ARCHITECTURE §7.1, §13.3).
- **A driver** for the test runner: `mdedit/drivers/<your name>/`, speaking `mdedit/crates/mdedit-test-runner/PROTOCOL.md`.

**Not your part:** the shell (menus, toolbar, dialogs), export and print, Windows integration, the file watcher, crash recovery, images on disk, spell check. Leave their stubs alone.

## 2. Read first

1. `PROCESS.md` (§2 is the contest's rules).
2. `1-requirements/REQUIREMENTS.md` (Draft v0.5).
3. `2-architecture/ARCHITECTURE.md` — the design you build. Follow it. Where you deviate, list the deviation and its reason in your report (§5); the judge rules on each one.
4. `3-tests/TEST-CONTRACT.md` (v1.2) — binding behaviour (B1–B21) and the case format.
5. `3-tests/suite/` — the visible cases and `PROPERTIES.md`.
6. `mdedit/crates/mdedit-test-runner/README.md` and `PROTOCOL.md`.
7. `4-prototype/RESULTS.md` — what the measurement prototype found in WebView2; apply what it says the real build must do (for the formatted view: `content-visibility` on every top-level block). Where it conflicts with the contract, the contract wins: in particular, keep the B19 rule (raw view only above 2 MiB). The structure-based raw-view rule that RESULTS.md proposes awaits the product owner's decision; do not implement it.

**Do not read:** `3-tests/holdout/` (it does not exist in your worktree; do not look for it elsewhere), `3-tests/conformance/`, `3-tests/adversarial/`, `3-tests/TEST-JUDGEMENT.md`, the git history of `3-tests/`, the folder `D:\<dir>\2026-11-11 MD Editor` outside your own worktree, other worktrees, or any branch but your own. Reading them breaks the contest and the judge treats it as disqualifying.

## 3. The driver must be honest

The driver exists to run **the real code** headlessly. It must:
- open a document through the same path the app uses (decode → parse → load into the ProseMirror state through the real schema and plugins);
- perform each step through the real editor commands and transactions (typing = text-insertion transactions, as the input handler would; never input rules, per contract §5.2), and raw-view steps through the real CodeMirror state;
- save through the real path (delta → emit → guard → encode) and report the bytes it wrote to a real file on disk (in a temporary folder).

It must not: edit Markdown text directly to implement a formatted-view step, special-case a case ID or an input, read expected results, or answer differently because it is under test. The judge reads the driver and will run it on cases you have not seen.

## 4. Rules

- Work only in your git worktree. First run `git checkout -b contest/<your name>` there. Commit often (at least after every working milestone), with clear messages; do not push, do not merge, do not touch `main`.
- **Read-only for you:** the runner (`mdedit/crates/mdedit-test-runner/`), the suite, the contract, the requirements, the architecture, `PROCESS.md`, this brief. Changing them is disqualifying on that point (contract §8). If you think a case or a check is wrong, say so in your report with your evidence; do not work around it.
- Product dependencies may use the normal cargo/npm caches. Experiments go in your scratch directory.
- Web queries must be generic: no user name, paths or project details.
- If you might run out of context or usage, keep `CONTEST-REPORT.md` up to date as you go, and commit it, so the judge always has a current report.

## 5. Deliverable

Your branch `contest/<your name>`, with `CONTEST-REPORT.md` at the worktree root:
1. **Results:** the runner's summary over `3-tests/suite` (cases passed, `must` and `should` failures per area) and over the properties; the exact command.
2. **Design summary:** in 30 lines, how your core and editor model work, and where they differ from the architecture.
3. **Deviations from ARCHITECTURE.md:** each with section, what you did instead, and why.
4. **Known failures:** each failing `must` check, with the cause and what it would take to fix.
5. **Timings:** open, one-word edit + save, and toggle to raw view and back, on the 500 KB documents in `mdedit/corpus/` (generate them if absent, as the corpus README says).
6. **Size:** lines of code per crate / folder (excluding tests and generated files).
7. **Suite concerns:** cases or checks you believe are wrong, with evidence.

## 6. Stance

Your stance is given in your task prompt. It sets your priorities when they conflict; it never permits skipping a `must` behaviour.
