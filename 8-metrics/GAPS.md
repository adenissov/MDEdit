# Gap register: what the process does not yet show, and how each gap gets closed

Source: the owner's review of the process, 2026-11-29. The goal is minimally supervised
development of more complex products. MDEdit is the first data point. Each row says how the gap is
closed, what gets measured, and where that runs. **Status** is `done`, `started` or `planned`.

| # | Gap | Mechanism | Metric | Runs where | Status |
|---|---|---|---|---|---|
| G1 | "Minimally supervised" moved human work instead of removing it | Log the owner's hours by type in `HUMAN-HOURS.csv`. `transcript-metrics.mjs` gives a lower bound from the owner's typed prompts | Owner hours per type (spec, decisions, acceptance, field use, process) per phase; ratio to active agent time | local now; per session in the cloud | started |
| G2 | MDEdit had an unusually good test oracle (a formal spec, byte-exact round trips) | **Next project:** an "oracle feasibility" step before the test contest. Per requirement: how it can be checked automatically (exact, property, metamorphic, model-based, human-only), and what that costs | Share of requirements with an automatic check before coding; list of human-only checks | process step, next project | planned |
| G3 | The tests themselves can be wrong (three generator defects hid a real bug in both builds) | Mutation testing of the code under the suites: `cargo-mutants` (Rust), StrykerJS (UI). Keep the runner's own mutated-output self-test (132 of 132 caught). Give every new oracle an adversarial review before a contest relies on it | Mutation score per crate and module; surviving mutants triaged | CI, weekly or per release (too slow for the 8 GB laptop) | planned |
| G4 | All reviewers come from one model vendor, so their blind spots are correlated | Non-LLM tools: `cargo audit` and `cargo deny` (RustSec advisories, licences), `npm audit`, `cargo clippy` with warnings as errors, a static analyser (check that GitHub code scanning supports Rust before relying on it), Dependabot. Optional: a review by a model from another vendor, which needs the owner's account and decision | Findings per tool; findings that LLM reviews missed | CI per push; review per milestone | started (2026-11-30: `cargo audit` and `npm audit` weekly, Clippy as a report in CI; next: Clippy as a gate after a clean-up batch, `cargo deny`, a static analyser) |
| G5a | Token cost, and whether the contests paid for themselves, were not measured | `transcript-metrics.mjs`: tokens and an API-equivalent cost estimate per phase and model. Per contest, record the score spread, the cost, and what the losing side contributed | Cost per phase; per contest: spread, ports and grafts taken, cost | local now; cloud sessions later | done for MDEdit (`METRICS.md`) |
| G5b | Maintainability over months was not measured | For each change request and bug: agent active time, files touched, tests added, gates failed on the first try. Watch the trend over time | Time and churn per change, by month | per change batch, including the quarterly dependency-update batch (maintenance stance B, chosen 2026-11-30) | planned |
| G5c | Nobody outside the owner's circle has used the app | Public repo with an issue template; the tracker's `found-by` field (`external-user`). No telemetry (privacy) | Escaped bugs by `found-by`; external reports | from the public release | started (`found-by` back-filled) |
| G6 | One product is not a factory | Run the same process on a second, different product with fuzzier requirements. Use the same metric set, so the projects compare | All of the above, side by side | next project | planned |

## Escaped defects so far (MDEdit, up to rc.11)

Every bug below was found in a release candidate, so each escaped all the gates before that build:

- 8 bugs: 5 found by `owner-use`, 2 by `agent-review` (re-checks after a fix), 1 by `coordinator`, 0 by `external-user`.
- Two of them were severe: BUG-002 (`data-loss`) and BUG-005 (`security`).
- The 10 change requests: 9 came from the owner, 1 from the coordinator.

Since rc.11 (2026-11-30 to 12-08): BUG-009 (`security`, two dependency advisories) was found by `ci-gate`, the
first defect found by a tool that is not an LLM (G4); BUG-010 (`minor`) by `agent-review`, in the hotfix's
security review.

Since rc.12 (2026-12-09 to 12-12): BUG-011 (`security`, new advisories for `serde_json` and DOMPurify) was
found by `ci-gate`, the second by a tool that is not an LLM; BUG-012 (`major`, pasted attributes not
type-checked) by `agent-review`, in the second hotfix's security review.

Since rc.13 (2026-12-26 to 12-29), all by `agent-review` in the reviews of M19: BUG-013 (`data-loss`), BUG-014 to BUG-017
(`minor`) and BUG-018 (`major`, the caret in the dark theme). BUG-013 and BUG-018 had passed every earlier gate and
are fixed in rc.14. The owner's use brought one change request, CR-013.

Since rc.14 (2026-12-30 to 12-31): BUG-019 (`security`) by `ci-gate`, the third dependency finding of the CI audit; BUG-020 to BUG-023
(`minor`) by `agent-review` during M20; BUG-020 is fixed in rc.15. The owner's use brought CR-014 and CR-015; the analysis of CR-014
found four faults in pasted tables that every earlier gate had passed.

Since rc.15 (2026-12-31): BUG-024 (`minor`) and BUG-025 (`major`, slow typing in a long line with many short values) by `agent-review` in the review
of M22; both are older than M22, and BUG-025 had passed the typing measurements of M14, which had no such line. The owner's use brought CR-016.

Source: the `found-by` field in `../7-changes/`.

## Contest value (MDEdit)

| Contest | Score spread | What the losing side contributed | Est. API cost of the phase |
|---|---|---|---|
| Architecture | 5.85 against 7.50 | 9 grafts into the winning plan | about $75 |
| Test suites | merged rather than scored | 246 of 386 merged cases came from the adversarial set, 134 from the conformance set, 6 from the judge | about $45 |
| Document core | 8.50 against 8.48 (a tie); hidden `must` checks 192 against 193 of 193 | 3 ports into the winner | about $140 |

The large spread was in architecture, and the near tie was in the code. For the next project this
points to two options: keep contests where the design varies most, and replace the code contest with
one build plus mutation testing (G3), or a cheaper second coder.
