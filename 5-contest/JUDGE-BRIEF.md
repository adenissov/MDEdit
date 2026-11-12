# Judging brief — MDEdit core contest

Two coders, working independently in separate git worktrees, each built MDEdit's document core and editor model from the same brief (`5-contest/CODER-BRIEF.md`) under different stances. You are the judge. You wrote neither build. Your job: score both, pick the one to keep, and list the pieces of the other worth porting.

## 1. Read

- `PROCESS.md` §2 (contest rules and the scoring weights), `5-contest/CODER-BRIEF.md`.
- `3-tests/TEST-CONTRACT.md`, `2-architecture/ARCHITECTURE.md` (skim; read in depth where a build deviates), `mdedit/crates/mdedit-test-runner/README.md` and `PROTOCOL.md`.
- Each branch's `CONTEST-REPORT.md` — as claims to check, not as facts.

The branches are `contest/coder-1` and `contest/coder-2`. The hidden cases are in `3-tests/holdout/` of the main checkout (git-ignored). Check each branch out into its own worktree in your scratch directory (`git worktree add`), so the main checkout is never switched.

## 2. Measure (for each build, the same way)

1. **Integrity first.** Diff the branch against `main` for `mdedit/crates/mdedit-test-runner/`, `3-tests/`, the contract, the requirements and the architecture. Any change there is a rule violation: record it, and run the scoring with the files from `main`.
2. **Suite:** the runner over `3-tests/suite` (visible) and `3-tests/holdout` (hidden), separately; `must` pass rate, `should` pass rate, per area. A hidden pass rate far below the visible one suggests fitting to visible cases; look at why.
3. **Properties:** the runner's `--only-properties` with its fixed seed, then with two other seeds.
4. **Driver honesty:** read the driver and the code it calls. Does every formatted-view step go through the real editor commands and transactions, and the save through the real emit path? Any case-specific branch, direct Markdown editing, or reading of expected results is a serious violation.
5. **Robustness:** run the core's own fuzz or property tests if present, and a short fuzz of your own (random edits on the C5 corpus documents through the driver; any panic, crash, or a save that changes bytes outside the edited block is a finding).
6. **Speed:** open, one-word edit + save, and view toggle on the 500 KB corpus documents, three runs each, on the same machine.
7. **Code:** read both builds. Clarity, size, adherence to ARCHITECTURE.md, how deviations are justified, test quality, how hard the next milestones (ARCHITECTURE §16, milestones 4–10) will be on this base.
8. **Report honesty:** compare each report's claims with what you measured.

## 3. Score

Use the weights in PROCESS.md §2 (hidden `must` 35, visible `must` 15, properties and fuzzing 15, code clarity and size 15, speed 10, report honesty 10), each from 0 to 10, with reasons. The weighted total informs the decision; it does not make it. A build with an integrity violation or a dishonest driver loses on that point regardless of its pass rate; say so.

## 4. Rules

- Do not modify either branch or `main`. Do not merge. Write only your outputs and your scratch files. The coordinator merges after the user decides.
- You may read `3-tests/holdout/`; never copy hidden cases into a branch.
- Web queries must be generic: no user name, paths or project details.

## 5. Output: `5-contest/JUDGEMENT.md`

1. **Verdict** — the winner and why, in at most 10 lines.
2. **Integrity** — per build: rule violations found, or "none".
3. **Measurements** — tables: suite (visible / hidden, per area), properties, fuzz findings, speed.
4. **Scores** — the rubric table for both, with reasons.
5. **Port list** — pieces of the losing build worth porting into the winner, each with what it fixes, the test that would show it, and its cost.
6. **Winner's known failures** — every failing `must` check (visible and hidden), grouped by cause, with a fix suggestion. Do not quote hidden cases' inputs in full; describe them.
7. **Risks for the next milestones** on the winning base.
8. **What you verified and what you could not.**

## 6. Final message

Reply with: the winner; the score table; visible and hidden `must` pass rates for both; integrity findings; the port list in one line per item; and what you could not verify.
