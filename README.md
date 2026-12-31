# MDEdit

[![CI](https://github.com/adenissov/MDEdit/actions/workflows/ci.yml/badge.svg)](https://github.com/adenissov/MDEdit/actions/workflows/ci.yml)

**A WYSIWYG Markdown editor for Windows, built by a team of LLM agents under a written process. No human wrote or reviewed the code.**

Author: Alexander Denissov

Current build: **0.1.0-rc.16** (release candidate). License: MIT.

**Start here:** the visual overview [`PROCESS-FLOW.html`](https://adenissov.github.io/MDEdit/PROCESS-FLOW.html), one judge's verdict [`5-contest/JUDGEMENT.md`](5-contest/JUDGEMENT.md), and what the project does not prove yet [`8-metrics/GAPS.md`](8-metrics/GAPS.md).

---

## What this repo demonstrates

The project has two goals.

**A tool I needed.** I wanted to edit `.md` files in their formatted form, the way GitHub renders them, without the editor rewriting the parts I did not touch. MDEdit does that. I use it daily, and so do a few friends.

**A process that ships without a human in the code loop.** LLM output varies from run to run: the same brief yields a different design, a different test set, a different implementation. The process takes that variance as a given and is built to absorb it. The aim is a robust product with zero human involvement in the code: nobody wrote it and nobody reviewed a diff.

MDEdit is the first product of that process. The app is written in **Rust**, with memory safety enforced at compile time. The code was written by **Claude Opus 5.5** and **Claude Fable 5.2**, coordinated by **Claude Code**. My part was the product owner's: the requirements, every product decision, the design of the process, and a manual sign-off before each release.

> I wanted to know how far a process can replace code-level supervision. On MDEdit, human effort moved from writing and reviewing code to writing the specification and accepting the product. The next project tests whether that holds outside a well-specified domain.

### Competing agents and a judge

At the three stages where variance matters most, no single agent's output is trusted on its own. Two creator agents work independently, under opposite stances and without seeing each other's work. A third agent judges them:

| Stage | The creators work from | The judge |
|---|---|---|
| Architecture | the requirements specification | picked one plan and grafted compatible parts of the other |
| Test suites | the requirements, not the architecture | merged both sets into one suite and held part of it back as hidden cases |
| Document core (code) | the architecture and the visible suite; Opus 5.5 against Fable 5.2 | scored both builds, partly on the hidden cases, and picked the Fable 5.2 build, with one rule ported from the other |

Everywhere else, one agent builds and a fresh agent reviews.

### The test suite is the bedrock

The tests came before the code. Before any code was generated, the test contest produced **408 executable contract cases and 17 property tests**. 326 cases were visible to the coders. 82, about 20 %, were held back to catch fitting to the visible set. The coders worked against the visible cases; the judge also ran the hidden ones.

After the code existed, agents that had read it added **more than 1,700 tests and checks**:

- 52 more contract cases (460 now: 370 visible, 90 hidden);
- 242 Rust unit tests and 283 UI unit tests;
- about 1,160 checks in 12 end-to-end suites that drive the real app window.

Every later change, bug fix or new feature, runs the whole set as a regression gate. A fix comes with a test that fails on the old code.

### Other safeguards

- **Written requirements** with numbered IDs, changed only by the owner's decision.
- **Independent AI reviews** after every milestone, by a fresh agent, security first. Later, a whole-codebase review by five reviewers and a verifier.
- **Release builds that leak nothing.** Each build is checked for local paths and names, and has a reproducible PE header.
- **A manual checklist** the owner works through before a release.

The visual overview is [`PROCESS-FLOW.html`](https://adenissov.github.io/MDEdit/PROCESS-FLOW.html) (opens in the browser; the source is in the repo root).

---

## Screenshots

All screenshots come from the automated test runs and show made-up test documents.

| Formatted view (milestone 7) | Raw view, dark theme (milestone 6) |
|---|---|
| ![Formatted view with headings, inline styles, math and a footnote](6-milestones/evidence/M7/feature-tour.png) | ![Raw view of a Markdown file in the dark theme](6-milestones/evidence/M6/theme-dark-raw.png) |

![Raw view colouring a Python file by its language (milestone 14)](6-milestones/evidence/M14/cr009-python-dark.png)

*The toolbar in the first two shots predates the Save button that was added later.*

---

## Features

From [`1-requirements/REQUIREMENTS.md`](1-requirements/REQUIREMENTS.md) (v0.15):

- **Formatted (WYSIWYG) view** by default, styled like GitHub. **Ctrl+/** switches to a **raw view** with syntax colours. Caret, scroll and undo history survive the switch.
- **CommonMark and GitHub Flavored Markdown:** tables, task lists, strikethrough, footnotes, autolinks, GitHub alerts, foldable `<details>` sections.
- **Math** (KaTeX), **Mermaid diagrams**, **YAML front matter**.
- **Round-trip fidelity:** saving without edits gives a byte-identical file. After edits, only the changed blocks are rewritten.
- **Encodings and line endings kept:** UTF-8, UTF-8 with BOM, UTF-16, the system code page; CRLF or LF.
- **Safe by default:** raw HTML is sanitized, a strict Content Security Policy is used, remote images are blocked until you allow them, saves are atomic.
- **Crash recovery**, external-change detection, recent files.
- **Export** to HTML, PDF and DOCX; print with page setup.
- **Raw view colours** for eight languages by file type (Markdown, JSON, YAML, SQL, JavaScript, XML, Python, Rust).
- **Light and dark themes**, zoom, full keyboard access, screen-reader names.
- **Portable:** one exe, no installer. Optional per-user registration for `.md` files.

---

## How it was built

Each phase ended with a commit and a written report. In order:

1. **Requirements.** Written with the owner in interviews; every later change is a numbered version. → [`1-requirements/`](1-requirements/)
2. **Architecture contest.** Two architects with opposite stances; a judge picked one plan and grafted parts of the other. → [`2-architecture/`](2-architecture/)
3. **Test contract and test contest.** Two test authors who did not see the design; a judge merged one suite. About 20% of the cases were held back as hidden cases. → [`3-tests/TEST-CONTRACT.md`](3-tests/TEST-CONTRACT.md)
4. **Measurement prototype.** The riskiest assumptions (speed in WebView2) measured before building. → [`4-prototype/`](4-prototype/)
5. **Core contest.** Two coders (Opus 5.5 and Fable 5.2) built the document core against the same neutral test runner; a judge scored them on visible and hidden cases. → [`5-contest/JUDGEMENT.md`](5-contest/JUDGEMENT.md)
6. **Milestones M4–M10.** One builder and one fresh reviewer per milestone. → [`6-milestones/`](6-milestones/)
7. **Whole-codebase review and fixes.** Five reviewers (one a dedicated vulnerability audit) and a verifier; three fix rounds; a security re-review and a re-check. → [`6-milestones/WHOLE-REVIEW.md`](6-milestones/WHOLE-REVIEW.md)
8. **Change batches M11–M20 and M22.** Bugs and change requests filed in a tracker; the owner decides the queue. → [`7-changes/`](7-changes/)
9. **Release candidates** rc.1 to rc.16, each with its hash in the manual checklist. → [`6-milestones/RESULTS-RC.md`](6-milestones/RESULTS-RC.md), [`6-milestones/MANUAL-CHECKLIST.md`](6-milestones/MANUAL-CHECKLIST.md)

The full record, with every decision and incident: [`PROCESS-LOG.md`](PROCESS-LOG.md). The original plan: [`PROCESS.md`](PROCESS.md).

---

## By the numbers

| | |
|---|---|
| Time span | 2026-11-11 to 2026-11-26, from the first commit to rc.11 (UTC); documentation and metrics since |
| Time from the first requirements prompt to the first working app | about 15 h of active time over 2.5 calendar days (M4: the app window with both views, the view switch and save, checked end to end). Requirements v0.4 took about 1 h; the throwaway measurement prototype was done after about 8 h |
| Time to release candidate 1 | about 37 h of active time over 3.5 calendar days |
| Owner's time | at least 15.5 h of typed prompts, against 69 h of active time to date; about 70 % of it after release candidate 1 |
| API-equivalent cost | about $1,090 at list prices (an estimate; the work ran on a subscription) |
| Commits | 300+ |
| Numbered requirements | 112 (v0.15) |
| Contests | 3 (architecture, test suite, document core), each with two competitors and a judge |
| Tests written before the code | 408 contract cases (326 visible, 82 hidden) and 17 property tests |
| Test-runner cases now | 460 / 460 pass, 0 of 970 `must` checks fail, including hidden cases not in this repo (M15 code) |
| Rust unit tests | 242 pass (M15 code) |
| UI unit tests | 283 / 283 (rc.11) |
| End-to-end suites | 12, driving the real app window, about 1,160 checks; the export suite 99 / 99 (rc.11), the newest suite 87 / 87 (M15 code) |
| Milestone reviews M4–M10 | 7 reviews; 17 major and 75 minor findings found and triaged |
| Whole-codebase review | 5 reviewers and a verifier; 30 findings confirmed or plausible (8 major), 1 refuted |
| Security re-review and re-check | 7 findings (2 major), then 4 minor; 1 kept as a documented limit |
| Change tracker | 25 bug reports and 16 change requests |
| Release candidates | 16 (rc.1 to rc.16) |
| Manual checklist | 167 steps |

Active time is wall-clock time in which at least one agent was working. Pauses over 20 minutes count as idle, and agents running in parallel count once. The method and the figures per phase: [`8-metrics/METRICS.md`](8-metrics/METRICS.md).

---

## Download and build

**Download:** [MDEdit 0.1.0-rc.16 (`mdedit.exe`)](https://github.com/adenissov/MDEdit/releases/tag/v0.1.0-rc.16), SHA-256 `59C501D82AB0CDA48179DCCEBB4A8C5E418BCE19AD80DF668A01D8AA43E47030`

- The program is one file, `mdedit.exe`. Copy it to a folder and start it.
- It needs Windows 10 or 11 with the Microsoft Edge WebView2 runtime (part of Windows 11).
- The exe contains open-source libraries under their own licences (MIT, Apache-2.0, BSD, ISC, MPL-2.0 and others): [`mdedit/THIRD-PARTY-NOTICES.txt`](mdedit/THIRD-PARTY-NOTICES.txt), made by `node scripts/notices.mjs` in `mdedit/ui`.
- **The exe is not code-signed.** Windows SmartScreen may warn "Windows protected your PC" the first time. Choose *More info > Run anyway*.

**Build from source** (from [`mdedit/README.md`](mdedit/README.md)):

- Toolchain: Rust 1.90 or later (MSVC), Node 24.
- In `mdedit/ui`: `npm install`, then `npm run tauri:build`. The exe is `mdedit/target/release/mdedit.exe`.
- The build puts the commit ID into Help > About and then checks that no folder or name of the build computer is in the exe.

**Tests:** `cargo test --workspace` in `mdedit/`; `npm test` in `mdedit/ui`; the end-to-end suites with `node e2e/build.mjs`, then `node e2e/all.mjs`.

**CI** ([`.github/workflows/`](.github/workflows/)): every push to `main` runs, on a Windows runner, the UI and Rust unit tests, the contract suite with its properties (visible cases), the app build with the path check, and Clippy as a report. The exe of each run is kept for 14 days as a download. A second workflow checks the dependencies for known vulnerabilities every week. Not in CI yet: the end-to-end suites and the fuzz.

Where MDEdit keeps its settings, and how to remove it: [`mdedit/README.md`](mdedit/README.md).

---

## Status and known limits

This is a **release candidate**, not a 1.0.

What this does not show yet (the full register, with how each gap gets closed: [`8-metrics/GAPS.md`](8-metrics/GAPS.md)):

- **That the process transfers.** MDEdit had an unusually strong test oracle: a formal Markdown spec and byte-exact round trips. Products with fuzzier requirements are the next test.
- **That the tests are sound.** Three defects in a test generator once hid a real bug in both competing builds. Mutation testing is planned.
- **An outside view.** Every reviewer was an LLM from one vendor. Non-LLM tools (dependency audit, static analysis) are planned for CI.
- **Long-term maintainability, and users beyond the owner's circle.**

Current state:

- **Maintenance:** light and ongoing. Security alerts on the dependencies, a dependency-update batch about once a quarter run through the same process, and an answer to security reports within a week ([`SECURITY.md`](SECURITY.md)).
- **Owner sign-off in progress.** The latest change batches are fixed and wait for the owner's manual check ([`7-changes/QUEUE.md`](7-changes/QUEUE.md)).
- **Unsigned exe.** Expect a SmartScreen warning.
- **Very large documents.** A single 500 KB paragraph, or a document near 2 MB, types slower than the 50 ms target in the formatted view. The raw view handles them.
- **Spell check** is WebView2's: English (US) only, no "Add to dictionary".
- **DOCX export** shows formulas and diagrams as pictures.

The full list: "Known limitations" in [`mdedit/README.md`](mdedit/README.md), and the measured results in [`6-milestones/RESULTS-RC.md`](6-milestones/RESULTS-RC.md).

---

## Repository map

| Folder or file | What is in it |
|---|---|
| [`1-requirements/`](1-requirements/) | The requirements specification, with its change history |
| [`2-architecture/`](2-architecture/) | The two competing plans, the judge's brief and verdict, the final architecture |
| [`3-tests/`](3-tests/) | The test contract, the merged test suite, the two original sets, the test judgement |
| [`4-prototype/`](4-prototype/) | The throwaway measurement prototype and its results |
| [`5-contest/`](5-contest/) | The core contest's briefs and the judge's verdict |
| [`CONTEST-REPORT.md`](CONTEST-REPORT.md) | The winning coder's own report from the core contest. It stays at the root, where the contest brief put it and later briefs point |
| [`6-milestones/`](6-milestones/) | Briefs, reports and reviews per milestone; the whole-codebase review and fixes; results; the manual checklist; test evidence |
| [`7-changes/`](7-changes/) | The tracker: bug reports, change requests, the queue |
| [`8-metrics/`](8-metrics/) | Measured effort, time and cost per phase; the gap register; the owner-hours ledger |
| [`mdedit/`](mdedit/) | The app: Rust crates, Tauri shell, TypeScript UI, end-to-end tests, test corpus |
| [`PROCESS.md`](PROCESS.md) | The process plan: steps, roles, models, contest rules |
| [`PROCESS-FLOW.html`](PROCESS-FLOW.html) | Visual overview of the whole process |
| [`PROCESS-LOG.md`](PROCESS-LOG.md) | The decision log: briefs, verdicts, the owner's decisions, incidents and lessons |
| [`COMMIT-MAP.md`](COMMIT-MAP.md) | Old to new commit IDs: early notes quote IDs from before the history was cleaned up |
| [`SECURITY.md`](SECURITY.md) | How to report a vulnerability |
| [`.github/`](.github/) | CI on a Windows runner, the weekly dependency audit, Dependabot for the Actions versions |
| Branches `contest/coder-1`, `contest/coder-2` | The two competing builds of the document core, kept as the judge scored them. `main` continues from the winner (coder-2) |

---

## License

MIT. See [`LICENSE`](LICENSE).
