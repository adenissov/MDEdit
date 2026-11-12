# MDEdit — Development process

Date: 2026-11-12. Phases 1–3 (requirements, architecture, tests) used independent authors and a judge. Phase 4 builds the product the same way where design choices really differ, and with one agent where they do not.

## 1. Steps and models

| Step | What | Who | Model (effort) | Output | Ends with |
|---|---|---|---|---|---|
| 1 | **Close the test phase.** Apply the 26 answers (`1-requirements/Interview3.txt`) to the requirements, the contract and the suite. | 1 agent | Opus 5.5 (high) | REQUIREMENTS v0.5, TEST-CONTRACT v1.2, updated `3-tests/suite/` | Validator and reference-parser checks pass; commit |
| 2 | **Skeleton and test runner.** Cargo workspace and Tauri app of ARCHITECTURE §7.1 (empty), and a runner that reads the suite and evaluates every check of the contract against an implementation-neutral `Driver` interface. | 1 agent | Opus 5.5 (high) | `mdedit/` skeleton, `mdedit/crates/mdedit-test-runner/` | `cargo test` runs; empty window builds; the runner passes its self-tests (known-good and known-bad outputs) |
| 3 | **Measurement prototype** (ARCHITECTURE milestone 1 a, b, e). Throwaway Tauri window with ProseMirror, CodeMirror, KaTeX and Mermaid; measured in WebView2. | 1 agent | Opus 5.5 (high) | `4-prototype/` code and `4-prototype/RESULTS.md` | F-10 / NF-1 / NF-2 numbers and a go / adjust decision for each risk |
| 4 | **Core contest** (milestones 1 c, d and 2–3: parser, source map, emitter, guard, the editor model the runner drives). Same brief and interfaces, different stances, separate git worktrees. | coder 1 | Opus 5.5 (xhigh) | branch `contest/coder-1` | Visible suite, properties, report |
| | | coder 2 | **Fable 5.2** (high) | branch `contest/coder-2` | same |
| | | judge | Opus 5.5 (high) | `5-contest/JUDGEMENT.md`, winner merged | Scores on the hidden cases, fuzzing, speed, size, review |
| 5 | **Later milestones** (4–10: raw view and handover, files, shell, editing features, export, Windows integration, hardening). | 1 agent + reviewer | Opus 5.5 (high) | `mdedit/` | Each milestone's "ends with" in ARCHITECTURE §16 |
| — | **Escalation**: a bug or failing test that Opus has not fixed after two attempts. | 1 agent | Fable 5.2 (high) | fix | test passes |

Steps 1 and 3 are independent and may run in parallel. Step 2 follows step 1 (the runner implements contract v1.2). Step 4 follows steps 2 and 3, because the prototype's results can change what the core must do.

**Pause point:** the process stops before step 4 so the user can check the usage limit before the Fable 5.2 coder starts. If Fable is not affordable, coder 2 runs on Opus 5.5 with the other stance, and the contest compares stances only.

## 2. Rules for the core contest

- **Hidden cases.** About 20% of the suite (stratified by area, chosen with a fixed random seed) is held out in `3-tests/holdout/`, which is git-ignored. Done 2026-11-12: 82 cases (seed 20261112), none of the 21 cases a do-nothing save passes; 326 cases stay visible. The full suite is recoverable from commit `c88f578`. Coders see only the rest and are told not to read the holdout, `3-tests/conformance/`, `3-tests/adversarial/`, `3-tests/TEST-JUDGEMENT.md` or the git history of `3-tests/`. The judge scores visible and hidden cases separately; a large gap means the coder fitted the visible tests.
- **Neutral runner.** The runner of step 2 is written by neither coder. Coders implement only its `Driver` adapter (open, steps, save, status); they may not change the runner, the cases or the checks (contract §8).
- **Same interfaces and architecture.** Both coders build against ARCHITECTURE §7.2. A deviation must be listed in the coder's report with its reason; the judge rules on it.
- **Stances.** Coder 1 (Opus 5.5): "simplest design that passes" — fewest moving parts, Tier B regeneration first, add Tier A/R only where a test demands it. Coder 2 (Fable 5.2): "defensive, guard-first" — the guard, the tiling identity and the escalation levels first, then optimise. The stances may be swapped or adjusted before step 4.
- **Scoring.** `must` pass rate on hidden cases (weight 35), on visible cases (15), properties and fuzzing (15), code clarity and size (15), speed on the 500 KB corpus (10), honesty and completeness of the report (10). A coder that edits tests or the runner is disqualified on that point.
- **Winner takes all.** Two codebases do not merge cleanly. The judge picks one; pieces of the other are ported only one at a time, each with a test that shows its value.
- **Cost.** A contest costs about 2.5–3 times a single build, so contests are limited to the core. Another contest (for example raw view handover, milestone 4) is held only if the user asks.

## 3. Standing rules

- Expected results change only with a requirements or contract change, or with the user's approval (contract §8).
- Experiments and reference tools (for example the `comrak` checker) go in the agent's scratch directory, with `CARGO_HOME` set there. Dependencies of the product itself use the normal caches.
- After step 1, `2-architecture/ARCHITECTURE.md` is brought in line with any contract change it describes (for example the B9 tolerance), so builders never read two different rules. The test authors of step 1 do not read the architecture.
- Web queries are generic: no user name, paths or project details.
- Each step ends with a commit on `main` (the contest uses branches until the judge merges).
