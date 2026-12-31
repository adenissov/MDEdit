# MDEdit — process decision log

A factual log of how MDEdit, a Windows desktop Markdown editor (Rust, Tauri 2, WebView2), was built
between 2026-11-11 and 2026-11-15. It records the briefs, the competitors, the judges' decisions and
reasons, the user's decisions, and the test numbers at each stage. It is input for a later process
retrospective.

Conventions:

- `<repo>` is the project root.
- Only dates (month-day, 2026) are given. From 11-21 on they are UTC dates, like the commit dates. They come from `git log` and the session transcripts.
- "Coordinator" is the main Claude Code session. It wrote the briefs, launched the agents and made
  the commits.
- "(not recorded)" means no file or transcript says it.
- All agents ran on one Windows test PC with limited RAM, shared with the user's own work.

---

## 1. Overview

The user asked for a WYSIWYG Markdown editor for Windows: formatted view by default, a raw view on a
hotkey, open and save `.md` and `.txt`, private use first. The coordinator wrote the requirements
with the user. After that, the process held three contests. In each, two agents worked independently
under opposite stances, and a third agent judged them. The contests were the architecture, the test
suite and the document core. Seven milestones (M4–M10) followed, each with one builder and one fresh
reviewer, and they produced release candidate 0.1.0-rc.1. A whole-codebase review by five reviewers
and a verifier came next. Three fix rounds, a second security review and a re-check produced the
final 0.1.0-rc.2. There are 185 commits on `main`, up to `bb7830d`.

| Stage | Dates | Who (agents / models) | Outcome | Key numbers |
|---|---|---|---|---|
| 1. Requirements | 11-11 | Coordinator (Fable 5.2); the user | REQUIREMENTS v0.4 (v0.5 on 11-12) | 2 written interviews; v0.1 → v0.4 in about 1 h; v0.5 has 109 numbered requirements and 23 postponed features (D-1 … D-23) |
| 2. Architecture contest | 11-11 | Architect A, architect B, judge: all Fable 5.2 | Plan B ("the editor owns the document") is the base | Scores A 5.85, B 7.50; 18 contradictions resolved; 15 round-trip attack cases; 9 grafts; 12 judge's changes |
| 3. Test contest | 11-11 – 11-12 | Conformance author (Opus 5.5), adversarial author (Fable 5.2), test judge (Opus 5.5) | One merged suite | 250 + 250 cases → 386 merged (713 must / 204 should) → 408 after the user's answers (824 / 179); 26 questions, all recommendations accepted |
| 4. Build preparation (steps 1–3) | 11-12 | Four Opus 5.5 agents | Contract v1.2, architecture aligned, skeleton and neutral runner, measurement prototype | Runner caught 132 of 132 mutated outputs; 21 cases pass with a do-nothing driver; prototype: 6 GO, 3 ADJUST |
| 5. Core contest | 11-12 – 11-13 | Coder 1 (Opus 5.5, xhigh), coder 2 (Fable 5.2, high), contest judge (Opus 5.5, high) | Coder 2 wins; 3 ports from coder 1 | Totals 8.50 vs 8.48 (a tie); hidden must 192/193 vs 193/193; visible must 631/631 for both; after the ports 409/409 cases, 0/828 must, 0/180 should |
| 6. Milestones M4–M10 | 11-13 – 11-15 | One builder and one fresh reviewer per milestone, all Opus 5.5 | 0.1.0-rc.1 (20,827,136 bytes) | 7 reviews, all "accept with fixes"; 0 blockers, 17 major, 75 minor |
| 7. Whole-codebase review | 11-15 | 4 focused reviewers, 1 vulnerability auditor, 1 verifier (Opus 5.5, inherited from the session) | 29 findings confirmed or plausible, 1 refuted | 8 major; the user asked to fix all confirmed findings, security first |
| 8. Fix rounds and re-reviews | 11-15 | Fix builders, a fresh security reviewer and its re-check (Opus 5.5) | Final 0.1.0-rc.2 (21,088,256 bytes, SHA-256 `454EED45…02FED3`) | Part 1: 11 commits; part 2: 17 commits; security re-review: 7 findings (2 major, 5 minor), all fixed in part 3 (9 commits); re-check: 4 minor (R3-1 … R3-4), 3 fixed and 1 kept as a documented limit; final gates 409/409, cargo 221 passed, npm 138, e2e 154/154 |

---

## 2. Timeline

### 2.1 Requirements — 2026-11-11

**Who.** The coordinator, running on Fable 5.2, and the user. There was no contest. The coordinator
drafted the specification, asked multiple-choice questions, and reviewed the draft for technical facts
and common practice.

**Steps.**

- The user's request: a Windows app to open, edit and save `.md` files. It should look
  formatted "like in Word, PDF or HTML" by default, toggle to a raw view with a hotkey, and edit like
  WordPad, "extended or cut off to meet MD capabilities".
- Commit `890fb3b`: requirements draft v0.1 and `.gitignore`.
- **Interview 1** (`Interview1.txt`). The user answered 9 open questions:
  - suggest a name; no icon yet;
  - no formatting beyond what Markdown allows;
  - Ctrl+0 means "normal paragraph";
  - no add-on syntaxes for now;
  - English only for now, Spanish and others later;
  - GitHub-style look, no user CSS;
  - keep a file's existing line endings, new ones are Windows;
  - private use at first;
  - web images stay blocked until allowed.
  The user also asked that rejected features be recorded for later, including Linux and macOS
  versions. This led to v0.2 (answers applied, technical review, §11 postponed features) and v0.3.
- **Interview 2** (`Interview2.txt`). The working name became **MDEdit**. The user clarified
  the line-ending rule: Enter makes a Windows ending, and all other endings stay. The user asked
  whether the Markdown standard allows HTML tags.
- The user confirmed "follow the file" for line endings and the four HTML-based buttons
  (underline, subscript, superscript, image width). The user's rule: "If select between GitHub and
  WordPad patterns, I'll go with GitHub."
- The user replaced the ribbon: "go with menu bar plus compact toolbar, accept your
  recommendations." The coordinator's common-practice review had seven points, and all were accepted:
  - a menu bar and one toolbar instead of a ribbon;
  - GitHub alerts and math blocks added;
  - GitHub shortcuts adopted;
  - crash recovery promoted to v1;
  - remote images blocked, with an "always load" setting;
  - `.txt` rendered as Markdown;
  - insert date/time dropped.
- Commit `ed7eae4`: requirements **v0.4**, "No open questions remain".

**What changed afterwards.** v0.5 (11-12, commit `c88f578`) added stable IDs (CM-1…14, GFM-1…5,
CMD-1…23) and the product rules from the 26 test-judge answers (§2.3). v0.5 has these numbered
requirements: TC 7, V 8, MD 7, CM 14, GFM 5, CMD 23, SP 3, IMG 6, F 11, EX 4, UI 8, W 6, NF 7.
That is 109 in all, plus 23 postponed features (D-1 … D-23).

### 2.2 Architecture contest — 2026-11-11

**The user's decision.** The user proposed "2 architecture plans, by possibly using 2
independent headless Claude sessions … to allow the model to express its creativity", then "a
separate judge … which will identify the winning variant and merge into it strong points from
another variant." The go-ahead was: "run it here with the two stances. Try your best, make sure bets,
as if it was for survival."

**The brief** (`2-architecture/BRIEF.md`).

- Each architect wrote a complete plan under a binding stance. They were told: "You will not see the
  other plans, and you must not look for them."
- Binding: every requirement ID, the two guiding rules, and the stance. The proposed building blocks
  were not binding.
- "If your stance forces a weakness, do not abandon the stance … state the weakness honestly."
- Rules: verify library facts online and mark each claim Verified (with a URL) or Assumed; never
  invent a feature; decide instead of writing "X or Y"; throwaway experiments only in scratch.
- An 18-section template was fixed. It includes three worked examples, a coverage row for every
  requirement ID, ranked risks, and a build plan whose first milestone is a prototype of the most
  dangerous assumption.
- The rejected-decisions section had to cover the other ownership model, a text-only "live preview"
  design and a pure-Rust UI.

**The entries** (both Fable 5.2).

- **Plan A, "Rust owns the document."** The canonical text lives in a Rust actor. ProseMirror is an
  optimistic projection, synced per keystroke batch, and Rust may send corrections. There is one
  splice history in Rust. Parser: pulldown-cmark, chosen by experiment.
- **Plan B, "The editor owns the document."** The live document is the editor state. Rust keeps
  immutable parse generations and serializes at save time. Nothing crosses IPC per keystroke. A
  recovery checkpoint goes out 3 s after typing stops, and 20 s at the latest. The stated weakness:
  up to 20 s of edits are lost if the renderer dies.

**The judge** (Fable 5.2; `JUDGE-BRIEF.md`, `JUDGEMENT.md`).

- The brief:
  - resolve every factual contradiction first, by web check or experiment;
  - walk each round-trip algorithm through 12 adversarial cases, and add more;
  - audit both coverage tables;
  - score seven weighted criteria: round-trip fidelity 30, editing risk 20, coverage 15, effort 15,
    evidence 10, portability 5, testability 5;
  - pick one base, graft only compatible pieces, and label the judge's own fixes.
- The work: 18 contradictions (C1–C18) and 15 attack cases, plus the judge's own experiments JE-1
  (parser behaviour) and JE-2 (editor identity and undo).
- **Verdict: plan B is the base.** Weighted totals: **A 5.85, B 7.50.** The four reasons, in short:
  1. B's central bet is measured, and the judge reproduced it. A's bet "is untested, sits on the
     typing path, and has only a vague fallback."
  2. B's output is "a pure function of (last parse, current document)". A's file content "depends on
     the whole path of intermediate editor states".
  3. A needs everything B needs plus a live sync protocol: "for one developer this is the larger and
     riskier build."
  4. A's advantages (exact cross-view undo, no loss on a renderer crash) "are valuable but not worth
     that price".
- **9 grafts from A:** editor-driven fuzz, undoable reload, lossy decode blocking plain Save,
  "Reopen with encoding", a comrak differential test, WebView2 hardening, per-document panic
  isolation, a run-time inline-map self-check, and F6 pane cycling.
- **12 judge's changes (J1–J12).** Among them: front matter detected by MDEdit, not by the parser (a
  parser trap both plans missed); three emitter defects fixed; network paths treated as remote images
  (J4); finer escalation; a checkpoint on window blur.
- **9 prototype experiments listed (P1–P9).**
- "Neither plan has a flaw that cannot be repaired within its stance; the escape hatch is not used."

**Incidents.** The session hit the 5-hour usage limit. The judge was cut off once by HTTP
429 and relaunched after the reset (`PROCESS-FLOW.html`).

**Commit.** `33c6c4f`: plans, judgement and `ARCHITECTURE.md`.

**Afterwards.** The user then said "commit, then update the rust toolchain". The judge had found
that Tauri 2.12.5 needs a newer Rust than the one installed. From then on the coordinator ran on
Opus 5.5.

### 2.3 Test contest — 2026-11-11 to 2026-11-12

**The user's decision (11-11).** "Do you think tests should be developed to be free from the
dev bias? For tests, I also want 2 competitive agents to work on their sets and then the judge to make
the aggregate … For tests, I switched to Opus 5.5." Later the user said: "write the test contract
and the briefs and launch it on this plan".

**The contract and the brief** (written by the coordinator).

- `TEST-CONTRACT.md` v1.0 sets:
  - the scope;
  - the decided behaviours B1–B21;
  - a data case format: input, steps, checks;
  - each check's strength, `must` or `should`.
- `3-tests/BRIEF.md` told the two authors:
  - read only the requirements and the contract, and "do not read anything in `2-architecture/`.
    Avoiding the design is the purpose";
  - aim for 150–250 cases and 8–15 properties;
  - every expectation must follow from a requirement ID or a B-number, and every case must be able
    to fail for a real bug;
  - check inputs with comrak, a GitHub-dialect parser, in scratch, and validate the files;
  - do not invent operations; record gaps as specification questions.
- Before the judge ran, the contract became v1.1: technical fixes from both authors' questions, and
  no product decisions.

**The entries.**

- **Conformance set, Opus 5.5.** Systematic: every construct and command, spec examples, the
  defaults. 250 cases and 14 properties.
- **Adversarial set, Fable 5.2.** Hazard-driven: text that turns into syntax, lazy lines, accidental
  front matter, odd encodings, undo across views. 250 cases and 14 properties.

**The judge** (Opus 5.5; `JUDGE-BRIEF.md`, `TEST-JUDGEMENT.md`).

- The brief: "the goal is one merged suite". The main job: "make sure that no wrong expectation
  enters the suite, because a wrong test will later push the developers to build the wrong
  behaviour." The judge was told to use its own validator, check every expectation with comrak, and
  not to use pulldown-cmark.
- Its assessment: the conformance set is "careful and systematic", but 116 of its 250 cases were
  absorbed as duplicates. The adversarial set is "sharper" and "found most of the bugs worth
  finding", but had 34 ranges narrower than B2 allows and 24 that could never fail.
- **Expectations changed:**
  - 3 wrong `equivalent_to` targets or strengths;
  - 1 invalid input;
  - 1 unjustified fidelity warning;
  - 1 fixture exposed to an ambiguity of B9;
  - 38 too-strict locality checks;
  - 24 checks that could not fail.
- **Merged suite:** 386 cases and 17 properties. 134 cases are based on a conformance case, 246 on
  an adversarial case and 6 were added by the judge. There are 713 `must` and 204 `should` checks.
- **26 specification questions**, each with a recommendation.

**The user's decision (11-12).** "Accept all recommendations. Tell me what the next phase is.
Do not start without my permission." `Interview3.txt` records it as accepting Q1–Q26 as written.

**Commits.** `439c997`: contract, both sets, merged suite, judgement. `c88f578`
(step 1, below): requirements v0.5, contract v1.2, suite 386 → **408 cases**, checks **824 must /
179 should**. Expectations changed in 31 existing cases, and 147 cases gained CMD IDs. The validator
found 0 errors over 408 cases.

### 2.4 Process plan and build preparation — 2026-11-12

**The user's decisions.**

- The user asked for the code also to be built by "2 competing coding agents with a
  independent judge".
- The user asked whether Opus 5.5 is good enough for prototyping and coding, or whether
  Fable 5.2 is needed. Fable 5.2 had "maxed-out daily tokens" during requirements and architecture.
- "Please do everything possible starting from closing the test creation step … Pause when
  you reach the step where Fable 5.2 is required: I'll check my tokens limit … Write in a file your
  proposed process with recommended models." This produced `PROCESS.md`, committed in `c88f578`.

**`PROCESS.md` (the plan).**

- Step 1: close the test phase.
- Step 2: the skeleton and the neutral runner.
- Step 3: the measurement prototype.
- Step 4: the core contest. Coder 1 is Opus 5.5 at xhigh effort, with the stance "simplest design
  that passes". Coder 2 is Fable 5.2 at high effort, with the stance "defensive, guard-first". The
  judge is Opus 5.5.
- Step 5: milestones 4–10, one agent plus a reviewer each.
- Escalation to Fable 5.2 for a bug Opus has not fixed after two attempts.
- A pause point before step 4.
- Contest scoring weights:
  - hidden `must` 35;
  - visible `must` 15;
  - properties and fuzzing 15;
  - code clarity and size 15;
  - speed on 500 KB documents 10;
  - report honesty 10.
- "Winner takes all": pieces of the loser are ported one at a time, each with a test.
- A contest costs "about 2.5–3 times a single build", so contests are limited to the core.

**Steps (all Opus 5.5).**

| Step | Commit | Result |
|---|---|---|
| 1. Close the test phase | `c88f578` | 26 answers applied (see §2.3) |
| Architecture alignment | `57991db` | 66 marked fixes and 9 design changes, to match v0.5 and contract v1.2 |
| 2. Skeleton and neutral runner | `f397775` | Cargo workspace, empty Tauri window, corpus (652 CommonMark examples, 28 licensed documents); runner with every contract v1.2 check, comrak 0.59 as oracle, 15 of 17 properties; self-tests caught **132 of 132** mutated outputs and found **21 cases that a do-nothing editor passes** |
| 3. Measurement prototype | `73b149b` | See below |

**Prototype results** (`4-prototype/RESULTS.md`; 9 risks).

- **GO (6):**
  - native context menu with deferral;
  - Alt/F10 for an HTML menu bar (7/7 trials);
  - Mermaid under the strict CSP (21/21 diagram types);
  - network-path image gate (0 requests before allow);
  - zoom with inverse CSS zoom;
  - static CRT, size 6.7 MiB, cold start 1.24–1.39 s.
- **ADJUST (3):**
  - 500 KB in ProseMirror: open passed (0.3–1.8 s). Typing p95 passed for prose only with
    `content-visibility` (40–48 ms; 72 ms without). It failed for 500 KB tables (64–72 ms) and for
    any paragraph over about 10 KB.
  - Raw view at 2 MB: passed, but needs a plain-text mode for giant paragraphs.
  - Spell check: en-US only, no "Add to dictionary", and whole-document checking breaks after a
    programmatic focus. A product-owner decision is needed.
- The prototype recommended a structure-based raw-view rule. This conflicts with contract rule B19
  ("above 2 MiB"). The coder brief kept B19 and left the new rule for the user's decision. It is
  still open (§6).

**Holdout (`13ae5e7`).** 82 cases (20 %) were moved to the git-ignored `3-tests/holdout/`.
They were stratified by area, with seed 20261112. None of them is among the 21 cases a do-nothing
save passes. 326 cases stayed visible.

Hidden cases per area: ALERT 3, BLK 7, ENC 6, EOL 5, ESC 5, HTML 4, ID 7, INL 8, LINK 6, LIST 7,
OPEN 6, SRC 5, STYLE 3, TAIL 3, TBL 5, VIEW 2. The hidden cases hold 193 `must` and 24 `should`
checks.

**Contest briefs (`105c14f`).** `5-contest/CODER-BRIEF.md` and `JUDGE-BRIEF.md`.

### 2.5 Core contest — 2026-11-12 to 2026-11-13

**The user's go-ahead (11-12).** "Please document the whole app creation process … I want to
have a vertical HTML flowchart diagram … Run both coder agents and the Judge with the models you
intended." Both coders were launched together, each in its own git worktree.

**The coder brief.**

- Build the document core (decode, parse, emitter tiers, guard, line-ending pass), the editor model
  (ProseMirror schema, commands, CodeMirror raw view, handover, undo), the emit server and a driver
  for the neutral runner.
- Follow ARCHITECTURE.md, and list every deviation with its reason.
- Apply the prototype's findings, but keep B19.
- **The driver must be honest:** it uses the real code paths and must not edit Markdown directly
  for a formatted-view step, special-case a case ID or read expected results.
- Read-only: the runner, the suite, the contract, the requirements, the architecture, `PROCESS.md`.
  Changing them is disqualifying on that point.
- Forbidden reading: the holdout, the two source test sets, the test judgement, the git history of
  `3-tests/`, and other worktrees and branches.
- Keep `CONTEST-REPORT.md` committed as you go, in case usage runs out.
- The stance is given in the task prompt.

**The entries.**

- **Coder 1, Opus 5.5 xhigh, "simplest design that passes".** It ended with block regeneration
  (Tier B) plus a line pass: no Tier A splice, no Tier R, no position map, no rebase. Its last
  commit was `792f2f4`.
- **Coder 2, Fable 5.2 high, "defensive, guard-first".** It built all tiers, the guard and
  escalation, the rebase after save, and a view handover that keeps block ids. It listed 20
  deviations. Its first full suite pass was `d48c3d8` (326/326 cases, 0 of 631 must
  failures). The last coder-2 commits were on 11-13.
- **Usage limit.** Both coders hit the 5-hour limit at the same moment (11-12). The user
  resumed them on 11-13 ("start coder 1 now on Opus", "resume coder 2 too").

**The contest judge** (Opus 5.5 high, launched 11-13; commit `1b30eef`).

- **Integrity:** no violations in either build, and both drivers honest. About 117 of roughly 2,700
  and 4,000 distinct long lines were shared. They were imports, derives and architecture names. The
  judge found "no evidence that either coder read the other's code".
- **Suite:**

| Set | Coder 1 cases | Coder 1 must fail | Coder 1 should fail | Coder 2 cases | Coder 2 must fail | Coder 2 should fail |
|---|---|---|---|---|---|---|
| Visible (326) | 326 | 0/631 | 0/155 | 326 | 0/631 | 0/155 |
| Hidden (82) | 81 | 1/193 (T-LIST-029) | 1/24 (T-ESC-017) | 82 | 0/193 | 1/24 (T-INL-026) |

  "Neither build shows a gap that suggests fitting to the visible cases."
- **Properties:** P-06, P-07 and P-14 failed on every seed for both builds, with identical minimal
  cases. The judge confirmed **three defects in the neutral runner's generators** (G1–G3). Coder 1
  had found all three; coder 2 missed G3. With the generators fixed, P-06 and P-07 exposed a real
  line-ending defect in both builds (D1: a lone CR followed by LF merges into one CRLF).
- **Judge's fuzz:** 600 runs per build, 0 crashes, 403 saves each.
  - Coder 1: 6 warned saves, all inside the edited block, and 2 B3 regressions. It also had D2, a
    silent meaning change (an e-mail autolink not escaped).
  - Coder 2: 4 warned saves, each a whole-document rewrite (D3). In one, 1,133 of 1,160 lines of a
    README were rewritten.
- **Speed:** coder 1 was faster in 15 of 21 measurements (about 1.5× on open). Both were inside the
  targets.
- **Size** (non-blank lines, without tests): core 4,061 vs 5,053.
- **Scores:**

| Criterion (weight) | Coder 1 | Coder 2 |
|---|---|---|
| Hidden must (35) | 9.5 | 10 |
| Visible must (15) | 10 | 10 |
| Properties and fuzz (15) | 7 | 6 |
| Code clarity and size (15) | 6.5 | 7.5 |
| Speed (10) | 8.5 | 7 |
| Report honesty (10) | 8 | 7.5 |
| **Weighted total** | **8.50** | **8.48** |

- **Verdict: coder 2.** "The weighted totals are a tie." The reasons:
  1. Coder 2 passes every hidden `must` (193/193).
  2. Coder 2 "is the better base for milestones 3–4. It follows ARCHITECTURE.md closely". The next
     milestones need its Tier A, position map and id-keeping handover.
  3. Its worst defect (D3) "is a one-line fix, and I verified the fix".
  4. Coder 1 "is simpler and about 1.5× faster, but it lacks Tier A, the posmap and sid-preserving
     handover."
- On honesty, coder 2's report "attributed every P-06/P-07 failure to the generator (hiding D1)" and
  did not say that each fuzz warning rewrites the whole file.
- **Port list:**
  1. Coder 1's escalation bound (no whole-document level).
  2. Coder 1's rule of moving spaces out of mark edges.
  3. Coder 1's lean tree transfer.

**The user's decision (11-13).** "decisions: 1:yes, 2:yes, 3:make it as per industry standard
or as per most expected behavior. Modify tests accordingly." That is:

1. Merge coder 2.
2. Approve the runner's generator fix.
3. Set the B7 tie rule to the most expected behaviour. Contract v1.3: CRLF if CRLF is among the tied
   endings, else LF. New case T-EOL-024.

**Afterwards** (Opus 5.5 high).

- `5ce7a6f`: merge.
- `2473734`: runner generator fixes.
- `3490a99`: contract v1.3.
- `4aabd14`: port 1, no whole-document escalation. In the judge's fuzz, whole-file rewrites went
  from 4 to 0.
- `2e82732`: fix D1.
- `64e74fb`: fix D4.
- `b790d9c`: port 2. Hidden `should` T-INL-026 now passes.
- `d59dd5d`: port 3, in part. Opening the tables document went from 348–617 to 213–264 ms.
- **State at `558d833`:**
  - visible 327 cases: 0/635 `must`, 0/156 `should`;
  - hidden 82 cases: 0/193 `must`, 0/24 `should`;
  - all implemented properties pass; P-15 and P-16 are not implemented in the runner;
  - judge's fuzz: 2 warned saves out of 403, both inside the edited block.
- The judge's risks were carried forward: generation eviction not wired, a block-level position map,
  and the size of `emit/walker.rs`.

### 2.6 Milestones M4–M10 — 2026-11-13 to 2026-11-15

**The user's decision (11-13).** "start milestone 4. Next, proceed according to your plan
non-stop unless there is blocking issue." The coordinator committed the milestone and review briefs
in `62b7bd3`.

**The builder brief** (`6-milestones/BRIEF.md`).

- Gates after every commit:
  - the runner on suite + holdout + properties (every `must` passes, no `should` regresses from
    0/180);
  - `cargo test --workspace`;
  - `npm test`;
  - fuzz seeds 1–3 with no new kind of failure;
  - the app builds.
- Read-only: the runner, `3-tests/`, the requirements, `PROCESS.md`. A needed change there is a
  blocking issue, and the builder must stop.
- The driver stays honest. Close every process you start.
- Decisions already taken and not to be reopened:
  - B19's 2 MiB raw-view rule;
  - `content-visibility` on top-level blocks;
  - WebView2's built-in spell checker for v1;
  - GitHub patterns, a menu bar and one toolbar.
- Otherwise choose "the most expected behaviour (GitHub, VS Code, Notepad)" and list it under
  "Decisions made".
- The report has a fixed eight-part layout.
- Added on 11-14, after M6: "The user's shared desktop state is off-limits by default"
  (clipboard, input language, theme, associations, registry, the user's settings and recovery
  folder).

**The review brief** (`REVIEW-BRIEF.md`). One fresh reviewer per milestone, who did not write it:

- rerun the gates;
- try to break the "Ends with";
- check requirement coverage;
- review the diff for bugs, data loss, races and security;
- check the honesty of tests and the driver;
- write findings by severity (blocker / major / minor), each with a failure scenario and a fix;
- give a verdict: accept, accept with fixes, or reject.

**The loop.** The builder builds; the coordinator runs the gates; the reviewer reviews; the builder
fixes, each major fix with a test that failed before; the gates run again; commit. Details per
milestone are in §3.

**Release candidate (11-15).** 0.1.0-rc.1: 20,827,136 bytes, SHA-256 `6D40A629…F373CB`,
unsigned. The results sheet is `RESULTS-RC.md`. `MANUAL-CHECKLIST.md` had 16 sections and 114 steps
at first, then 126, and then 132 with section R.

### 2.7 Release-candidate follow-up — 2026-11-15

- "turn the decisions and checklist into a page". The coordinator made a sign-off page
  (outside the repository) with 15 open decisions (d01–d15) and the checklist.
- The user asked why the release exe is larger than the debug exe, whether
  20.8 MB is normal, and whether copying the exe alone to another PC is enough. The answer was yes,
  on Windows 10 or 11.
- "add the other-PC test to the checklist. I have copied the release .exe to another pc
  and want to test it for real tasks … At that time I'll answer outstanding questions. … is code
  review with a team of agents included in the pipeline?" Commit `4678f53`: checklist section R
  and phase 5 of `PROCESS-FLOW.html`. Phase 5 shows step 5.5, the whole-codebase review, as "your
  call".

### 2.8 Whole-codebase review — 2026-11-15

See §4.

### 2.9 Fix rounds, security re-reviews, publishing — 2026-11-15

See §4. The publishing decisions:

- The user wants to store the project in a remote git repository.
- "I may need to make it public. Can my personal details be removed?"
- "yes, rewrite after part 2; use noreply, remove session links. Leave no traces to disk
  locations or other ties to the author or computer. Let it be 'nobody's'."
- The user created an empty private remote repository and asked for the project to be
  placed there "when you are done with other tasks".
- This log was requested.
- **11-16.** The history rewrite was done on a full backup: author and committer `MDEdit <noreply@mdedit.invalid>`
  in UTC, session lines removed, names, account folder, disk paths and machine details replaced in every
  version of every file, PDF metadata neutralised, seven screenshots cropped. A scan of every blob and
  commit message found no traces. Old commit IDs map to new ones in `COMMIT-MAP.md`.
- **11-16.** On the user's OK, `main`, `contest/coder-1` and `contest/coder-2` were pushed to the
  private GitHub repository. The first try failed on an outdated credential-helper name and a stale
  saved login; it went through after the user signed in again.
- **11-17.** MIT licence added; a second history rewrite removed local clock times (force-pushed).
- **11-18.** New app icon from the user (a blue page with a white `#`). The build script now reruns
  when the icons or the Tauri config change; before, a new icon was silently not compiled in. Rebuilt
  0.1.0-rc.2: 21,107,712 bytes, SHA-256 `B1066F75…D91A51A`; runner 409/409, DLL load flags unchanged.
- **11-21.** Sign-off page rebuilt for rc.2 (same private link, outside the repository): the
  rc.2 hash, the current checklist (135 steps), 38 decisions. d02 (history rewrite) removed as done;
  added s01 (R3-4), s02 (no fallback when a save needs more old versions than the R2-6 cap), f2-01 …
  f2-14 and f3-01 … f3-08 (the fixers' choices of items 11 and 12 below, in plain words). No answers
  had been saved on the page before.
- **11-21.** Change tracker set up in `7-changes/` after a discussion with the user: files in the
  repository, not a hosted issue tracker (hosted issues carry the account name, clock times and
  uploaded screenshots, and become public with the repository). One file per bug or change
  request, `QUEUE.md` for the order (the user decides it), four lanes (Hotfix, Small, Feature,
  Large). The two-authors-and-judge contest stays for the Large lane and for fixes that fail;
  tests keep an independent author and holdout cases; every change keeps an independent reviewer.
  First item: CR-001 (builds that can be told apart: three executables were all 0.1.0-rc.2).
- **11-21.** The user decided CR-001: the short commit ID in Help > About, and a higher version
  number with every release build. The user also decided that dates in the documents are UTC.
- **11-21.** The user added the logo as a 1024-pixel picture: `mdedit/src-tauri/icons/MDEdit-logo.png`
  (the same design as the app icon; not built into the exe).
- **11-21.** First reports from the user: CR-002 (icons from the new logo picture), BUG-001 (Find
  Next does not scroll), BUG-002 (a UTF-8 file with a few Windows-1252 bytes), BUG-003 (Save
  scrolls the page), BUG-004 (double-click on a `.md` file: window late or missing). Filed as
  `new`, not reproduced yet. `7-changes/inbox/` added for raw reports and ignored by git. The user
  then withdrew BUG-004 (the app does open; to be watched) and named the formatted view for
  BUG-001 and BUG-003.
- **11-21.** Triage: BUG-001, BUG-002 and BUG-003 reproduced on an e2e build of the current code
  with made-up files (tauri-driver had to be installed again). BUG-001: formatted view, focus in
  the find bar. BUG-003: File > Save after scrolling away from the caret (Ctrl+S does not scroll).
  BUG-002: a normal save keeps every byte; "Save as UTF-8" garbles every correct character for
  good, so it is proposed as `data-loss`, waiting for the user's choice. BUG-001 and BUG-003 are
  queued after CR-001 and CR-002.
- **11-22.** The user reopened BUG-004 (the withdrawal was a mistake): with another file open, a
  double-clicked file sometimes does not open. New: CR-003, a Save button with a diskette icon.
- **11-22.** The user decided CR-003 (a Save button on the toolbar, greyed out when there is
  nothing to save; icons in the menus) and put BUG-002 into M11 rather than a Hotfix. M11 is
  planned as CR-001, CR-002, BUG-001, BUG-003, BUG-002, CR-003.
- **11-22.** The user chose for BUG-002: open such files as UTF-8 with the stray bytes read as
  Windows-1252, an info bar with Convert to UTF-8 and Keep as is, and no save that writes a
  character other than the one shown. Written as requirements v0.6 (with UI-9 for CR-001, UI-2 for
  CR-003, W-6 for CR-002) and test contract v1.4 (B9a); no existing case changes. An independent
  test author, who does not see the code, writes the v1.4 cases and holdout cases. BUG-005 filed:
  the rc.2 exe holds the Cargo cache path in the build account's user folder. M11 started with one
  coder (`6-milestones/M11-BRIEF.md`); CR-003 moved before BUG-002, so the B9a cases can be ready.
- **11-22.** CR-004 filed (the starting view by file type). The M11 coder finished all six items
  (8 commits, gates green). The full e2e suite passed except run7's cmark-gfm check (the optional
  renderer is no longer on this PC). An independent reviewer found 1 high (a save that keeps the
  stray bytes can leave a file that reopens as Windows-1252, so the old trap comes back; a gap in
  contract v1.4 itself), 2 medium (Save As kept stray bytes; the link time in the exe) and 3 low
  findings. The coder fixed the medium and low ones; a re-review found the path check's 8.3 search
  broken and a link time committed as a hex value in a report and a commit message. The coordinator
  removed it from both (the local, unpushed messages were rewritten); the check no longer prints a
  time it finds. The user's decisions: a bolder 16 px icon (16, 20 and 24 px drawn on the pixel
  grid), `.markdown` as `.md` (CR-004), push.
- **11-23.** The user's decisions: fix the high finding silently (requirements v0.7, contract v1.5:
  such a save writes the whole file as UTF-8); no warning after a forced Windows-1252 reopen;
  `icon.svg` deleted from the current files only; CR-004's two test changes approved, batch M12.
  The independent test author wrote T-ENC-056…064; the coder's fix passed them (6 failed before)
  and the reviewer closed the high finding (3 low points; one filed as BUG-006). Release build
  **0.1.0-rc.3** from `99aa335`: 21,128,704 bytes, SHA-256 `D1377758…324D1E`, Help > About
  `0.1.0-rc.3 (99aa335)`; the path check found nothing and a reproducible PE header. Gates: runner
  444/444 (0 must failures), cargo and npm (157) green, e2e run11 62/62. Checklist R1 has the new
  hash; new section S checks each M11 item on that build. The seven items are `fixed`, waiting for
  the user's check.
- **11-23.** M12 started with BUG-004, BUG-006, CR-004 and a new CR-005 (the user's: Help > About
  names the author, the one exception to the anonymity rule). Requirements v0.8, contract v1.6
  (B19: the starting view by extension); an independent author wrote T-OPEN-031…046. One coder; the
  reviewer's four points were fixed (no foreground work-around, a closing newer window does not hold
  an older one back, a reloaded page keeps its view, the bar's text in place) and passed the re-check.
  Release build **0.1.0-rc.4** from `beb2a6a`: 21,172,736 bytes, SHA-256 `B70A3406…C5430B`; the path check found
  nothing and a reproducible PE header. Gates: runner 460/460 (0 must failures), cargo 235, npm 161,
  e2e all green except the cmark-gfm check (not installed on this PC); run12 32/32. Checklist R1 has
  the new hash; new section T checks each M12 item. The four items are `fixed`, waiting for the
  user's check.
- **11-23.** CR-006 (the user's): the app icon made from a second logo, a page with an `M` and a down
  arrow (requirements v0.9, W-6). Its checkerboard was painted in; a script in `icons/src/` removes
  it and makes every size, with 16, 20 and 24 px drawn on the pixel grid as before. Release build
  **0.1.0-rc.5** from `70b40cc`: 21,268,992 bytes, SHA-256 `13C17D50…1074D7`; the path check found nothing and a
  reproducible PE header; all 8 new icon entries in the exe, none of the old. npm 161/161. Checklist
  R1 has the new hash; S2 checks the new icon.
- **11-23.** The user's decisions: BUG-006, a closed stray-bytes bar stays closed (kept); CR-004, a
  named file that does not exist yet starts by its extension (kept); the release conditions as
  proposed with two weeks of use (`7-changes/README.md` §5a); the 16 px icon redrawn with a wider `M`
  (8 px, like 20 px). Release build **0.1.0-rc.6** from `64a97e7`: 21,269,504 bytes, SHA-256 `F1B7FED5…ADA8F0`;
  path check clean, reproducible PE header, all 8 icon entries in the exe. Checklist R1 has the new
  hash.
- **11-24.** CR-007 (find starts at the caret, wraps; reproduced in a probe of the find bar: the
  first match after the caret is skipped) and CR-008 (the selection painted up to each line's real
  end) filed; the user approved both with their requirement texts (v0.10 CMD-9, v0.11 V-9) and put
  them in batch M13. M13 started with one coder (`6-milestones/M13-BRIEF.md`).
- **11-24.** CR-009 filed with an impact estimate (syntax colours by file type for eight languages;
  code blocks already coloured, the whole-file case missing; UI only, no contract change, about zero
  exe size). The user approved it as proposed, for batch M14 after M13.
- **11-24.** M13 done: one coder; the reviewer (no security finding) found 2 medium regressions of the
  new raw-view selection layer (a long wrapped line lost its selection when scrolled; right-to-left
  lines unpainted) and 2 older gaps that the new requirements expose (Replace selected inside its own
  replacement; a rule and a diagram unpainted), plus test gaps; all fixed, and one low re-review
  finding (an opened front matter painted whole) too. Release build **0.1.0-rc.7** from `6e6f777`:
  21,268,992 bytes, SHA-256 `D3EF075E…37E2A7`; path check clean, reproducible PE header. Gates: runner 460/460
  (0 must failures), cargo 235, npm 182, e2e all green except the cmark-gfm check (not installed);
  run13 47/47. Checklist R1 has the new hash; new section U checks CR-007 and CR-008.
- **11-24.** M14 started with CR-009: requirements v0.12 (V-2, V-10); one coder
  (`6-milestones/M14-BRIEF.md`).
- **11-24.** The user's decisions on M13: push to rc.7; four builder choices kept (CR-007: selected
  text before Ctrl+F, a selection that is not a match, the count following the caret; CR-008: the code
  block's language label painted whole). Shift+F3 inside a match must go to the previous match: BUG-007,
  added to M14.
- **11-24.** BUG-008 filed (a `<details>` block shows its closing tag in the formatted view and does
  not fold; cause: each HTML block is rendered alone, and an empty one shows its source as a chip).
  The user chose to fold it like GitHub, batch M15.
- **11-24.** M14 done: one coder; the reviewer (no security finding) found 1 medium gap (a long line
  or large text arriving after open by paste, Reload or recovery stayed coloured, 1–2 s per key),
  2 low and 2 nits; all fixed, and the re-review found 1 low and 3 nits, carried to M15. Release build
  **0.1.0-rc.8** from `8511829`: 21,273,088 bytes, SHA-256 `F9579383…22201B`; path check clean, reproducible PE
  header. Gates: runner 460/460 (0 must failures), cargo 235, npm 205, e2e all green except the
  cmark-gfm check; run14 130/130. Checklist R1 has the new hash; new section V checks CR-009 and BUG-007.
- **11-24.** rc.7 and rc.8 pushed at the user's word. M15 started: requirements v0.13 (MD-4, the
  `<details>` section folds like GitHub's, BUG-008), brief `M15-BRIEF.md`, with the M14 re-review
  items L4, N4–N6.
- **11-25.** M15 done: one coder, three review rounds. Round 1 found 2 security-relevant medium
  findings (a crafted HTML block froze the view and the export: quadratic tag scanners; a crafted
  block hid content with no way to open it), 2 medium and 5 low; round 2 one high (the fold lookup
  kept stale positions after typing above a section); round 3 one low in the export. All fixed with
  failing tests first. Release build **0.1.0-rc.9** from `ae889e8`: 21,298,688 bytes, SHA-256 `FA528C5A…9D2AF5`;
  path check clean. e2e: run15 87/87; two browser-start failures passed alone; run14 `paste-200`
  over its bound on rc.8 code too (user's decision). Checklist R1 has the new hash; new section W.
- **11-25.** The user's decisions on M15: B, PDF and print open every `<details>` section; run14
  `paste-200` held to 100 ms. CR-010, the icon from the user's third logo. Requirements v0.14. Done
  by the coordinator as M16: npm 280/280, run15 `export` 3/3, run14 `later` 10/10, run8 99/99.
  Release build **0.1.0-rc.10** from `1fa0be5`: 21,298,176 bytes, SHA-256 `DE583F63…C518CE`; path check
  clean; all 8 new icon entries in the exe. Checklist R1 has the new hash; new section X. Pushed at
  the user's word.
- **11-25.** The user's next decision: PDF and print show each `<details>` section as the formatted
  view shows it (requirements v0.15). The interview files removed at the user's request. Release
  build **0.1.0-rc.11** from `d187381`: SHA-256 `403A7149…1EC8A9`; path check clean. run15 `export`, `fold`
  25/25, run8 99/99, npm 283/283. Checklist X2 rewritten.
- **11-26 – 11-29.** The repository was prepared as the owner's public demo: a root `README.md`, the
  owner named in `LICENSE`, and the full history pushed to a new `MDEdit` repository (the old one
  kept as an archive). Next came the owner's review of the process: "minimally supervised" moved
  human work rather than removing it; MDEdit's test oracle was unusually strong; the tests can be
  wrong; the reviewers came from one vendor; cost and maintainability were not measured. In
  response, `8-metrics/` was added:
  - `transcript-metrics.mjs` measures active time, the owner's prompt time, tokens and an
    API-equivalent cost per phase from the transcripts;
  - `METRICS.md` has the first data point: about 15 h active to the first working app, 69 h in
    total, at least 15.5 h of owner prompts, about $1,090 estimated;
  - `GAPS.md` holds the gap register;
  - `HUMAN-HOURS.csv` is the owner-hours ledger.

  The tracker gained a `found-by` field, back-filled for the 8 bugs and 10 change requests.
- **11-30.** The repository made public, with GitHub Pages, `SECURITY.md` and CI on a Windows runner
  (`.github/workflows/`). The first run of the new dependency audit found two published advisories
  (`url` 2.5.8, `cookie` 0.18.2): BUG-009, `found-by: ci-gate`. It is the first defect found by a
  tool that is not an LLM (GAPS.md G4).
- **12-02 – 12-08.** M17, the first Hotfix-lane batch: one fixer updated only the two crates (and
  `form_urlencoded` with them); an independent security reviewer approved and filed two minor
  defence-in-depth gaps as BUG-010. CR-011 (raw-view left-edge line and line numbers) and CR-012
  (copy depends on the view) filed and triaged; both wait for the user's approval of the requirement
  text. The e2e run was stopped twice for low memory; the remaining suite ran alone at the user's
  word. Release build **0.1.0-rc.12** from `a9794ab`: SHA-256 `11B6506F…3B82A5E`; path check clean,
  reproducible PE header. Gates: runner 460/460, cargo 242, npm 283, every e2e suite (run7 except
  the opt-in cmark-gfm check; run15 89/89). Checklist R1 has the new hash; new section Y.
- **12-09 – 12-12.** The CI audit of the rc.12 release commit failed on new advisories
  (`serde_json` 1.0.154; DOMPurify 3.4.17, high): BUG-011, `found-by: ci-gate`. M18, the second
  Hotfix-lane batch, at the user's word ("go ahead with M18, publish rc.12 now"): one fixer updated
  only the two packages (`serde_json` 1.0.157; DOMPurify 3.5.0, a minor release accepted in the brief
  because no 3.4.x fix exists) and regenerated `THIRD-PARTY-NOTICES.txt`; an independent security
  reviewer approved and filed BUG-012 (major: pasted `data-mdedit` attributes are not type-checked;
  a crafted paste can make every save and recovery checkpoint fail). The full e2e run was stopped
  once for low memory; the rest ran at the user's word. CR-012 gained point 6 (the copy takes the
  Word export's look) and was approved by the user for M20. Release build **0.1.0-rc.13** from
  `7353f6c`: SHA-256 `946D6381…DA283990`; path check clean, reproducible PE header. Gates: runner
  460/460, cargo 242, npm 283, every e2e suite (run7 except the opt-in cmark-gfm check). Checklist
  R1 has the new hash; new section Z.
- **12-26 – 12-30.** M19 at the user's word: BUG-012, BUG-010 and CR-011 (requirements v0.16), with an independent
  test author, a coder and an independent reviewer. The review led to two fix rounds and to BUG-013 (data loss,
  fixed in the batch) and BUG-014 to BUG-017 (minor, open). The user kept the light-grey line numbers, below the usual contrast,
  and asked for the edge line closer to the text (CR-013, v0.17). Its review found BUG-018, a black caret in the dark
  theme, in rc.13's code too; fixed at the user's word. The check for it first failed for a wrong reason (lost window focus);
  this was noticed from its message, and the check was repaired and proven again. Low memory stopped several test
  runs; the rest ran one at a time at the user's word. Three commits had gone to another local branch; `main` was
  moved forward to them at the user's word. Release build **0.1.0-rc.14** from `81266d1`: SHA-256
  `4D26D84E…708794B9`; path check clean, reproducible PE header. Gates: runner 460/460, cargo 243, npm 332, every
  e2e suite (run7 except the opt-in cmark-gfm check). Checklist R1 has the new hash; new section AA.
- **12-30 – 12-31.** rc.14 pushed and published by the user, the first release that can be downloaded. The CI audit failed on new
  advisories: BUG-019, M20, the third hotfix. The fixer stopped, as the brief asked, because the new `ammonia` changed what exports
  contain; the user chose to update and to accept drive letters (BUG-020). An independent security review approved. run12 failed in part of its runs; the
  check was made to name the program that takes the front, and it was a terminal window of the user's, not MDEdit. Release build **0.1.0-rc.15** from
  `585751d`: SHA-256 `8505F27A…66FD36B4`; path check clean, reproducible PE header. Gates: runner 460/460, cargo 248, npm 337, every e2e suite (run7 except the
  opt-in cmark-gfm check). M21 approved (BUG-015, CR-012, CR-014, CR-015); before it, the preparation for development on GitHub.
- **12-31.** rc.15 pushed; the CI and the dependency audit are green. The user asked for VS Code's colours and for coloured YAML (CR-016). VS Code's newest themes
  have the colours MDEdit had, so Light+ and Dark+ were proposed and approved, and the user had it built at once (M22), ahead of the preparation for
  GitHub. The independent reviewer found a wrong test expectation, hard-to-read text on the current match and missed YAML keys (all fixed), and an
  older fault, slow typing in long lines with many short values (BUG-025). Release build **0.1.0-rc.16** from `2227cbb`: SHA-256 `59C501D8…43E47030`; path check clean,
  reproducible PE header. Gates: runner 460/460, cargo 248, npm 429, every e2e suite (run7 except the opt-in cmark-gfm check).

---

## 3. Milestones M4–M10

All builders and reviewers ran on Opus 5.5. Builders used high effort; the reviewers' effort was
not recorded. Every review's verdict was **accept with fixes**, and no review found a blocker. On
the core gate, every milestone ended with 409/409 cases, `must` 0/828 and `should` 0/180, and fuzz
seeds 1–3 gave 1 / 0 / 2 known warnings with no new kind.

| Milestone | Scope | Gates and e2e result | Review findings (major / minor) | Fixes | Notable decisions |
|---|---|---|---|---|---|
| **M4** raw view and handover (11-13 – 11-14) | CodeMirror raw view, posmap, `BatchAttrStep`, per-view histories, dirty flag, save, title; e2e on WebdriverIO | Runner green; `npm test` 21/21; e2e flows 3 and 4 all pass (count not recorded); exe 11.1 MB | **3 / 10.** Majors: F5 or Ctrl+R reload loses all edits; the atomic write never flushes; the core commits a save before the file is written | 3 commits (about 40 min); F4, F5, F12 carried to M5 | 9 decisions, among them: raw-view wrap on; plain-text raw view when a run of non-blank lines exceeds 10,000 characters; no input during a toggle; title `*name - MDEdit` |
| **M5** files (11-14) | Encodings, Save As, reopen with encoding, atomic save, watcher, recovery, recent list, several windows | `cargo test` 98; `npm test` 28/28; e2e 197/197, then 217/217 after the fixes; exe 12.5 MB; cold start in line with NF-1 only in quiet rounds | **3 / 13.** Majors, all reproduced in the real app although the builder's e2e passed: lossy bytes overwritten with U+FFFD without asking; a forced encoding survives a save; "Follow the new name" overwrites another program's change | 8 commits (about 45 min) | 15 decisions: save writes through symlinks and in place for hard links; Notepad's close prompt; a clean changed file is not reloaded silently; recovery dialog design |
| **M6** shell (11-14) | Command registry, menu bar, toolbar, status bar, find bar, settings, themes, zoom, context menu | `cargo test` 109; `npm test` 41/41; e2e 184/184 (182/182 after the fixes, clipboard checks skipped by default); M5 suite 217/217; exe 12.7 MB | **3 / 9.** Majors: shortcuts dead under non-US keyboard layouts; raw-view Insert > Horizontal Rule turns the paragraph above into a heading; e2e tests damage the user's clipboard | 7 commits (about 40 min); brief changed for desktop state | 10 decisions: theme and zoom application-wide; browser zoom steps 50–400 %; later commands shown disabled; Find replaces the current match |
| **M7** editing features (11-14) | Tables, images, math, diagrams, HTML, front matter, input rules, paste, copy as Markdown, footnotes, alerts | The builder's last e2e run was stopped by low memory. The coordinator ran it: 94/95, with all 24 checks against GitHub's cmark-gfm passing. After fixes: 103/105, then 105/105 | **3 / 12.** Majors: an edit in a nested source editor is invisible to the dirty flag and lost on close; ArrowDown out of a table types into an invisible cell; the sanitizer's GitHub allow-list is not applied | 16 commits in two rounds. Round 1 passed every unit test but failed 2 of 105 checks in the real window (a real ArrowDown moves between cells) | 9 decisions: insert templates; Enter in a table moves down; dropped images copied by default; a paste is its own undo entry; Ctrl+click rules |
| **M8** export and print (11-14) | HTML, PDF, DOCX, print, Page Setup; print spike first | e2e 86/86, then 98/98; the final gate run was stopped once for low memory and passed on the rerun | **3 / 11.** Majors: invalid link URIs make Word reject the DOCX; the print dialog adds the browser's date and title header; wide tables are clipped in PDF and print. Minor F13: the account name in an evidence PDF (§5) | 6 commits | 10 decisions: images embedded in HTML by default; blocked remote images left out of exports; Page Setup defaults; export title rule; one export at a time |
| **M9** Windows integration (11-14) | Registration, repair, Default Apps, jump list, missing-runtime check, window geometry | e2e 61/61, then 65/65. Tests registered only test names, never the user's real associations. The gate runs were stopped by the low-memory guard three times | **1 / 11.** Major: every run left Windows cache values (MuiCache, compatibility store) naming the test copies; 34 were removed, and each run now cleans and checks them | 1 commit | 8 decisions: File > Settings > File types; `.txt` "Open with" only; the repair bar at every start; Clear Recently Opened empties the jump list. Decision 8 was changed by review F9 |
| **M10** hardening (11-14 – 11-15) | Accessibility, contrast themes, full e2e, performance gates, fuzz, P11 (comrak dialect) and P12 (sanitizer) triage, manual checklist, RC | `cargo test` 174; `npm test` 127; run10 135/135; run8 96/96, then 98/98; first full pass had 2 failures, both in the tests; axe 0 violations; 40 fuzz seeds with no crash; two silent-loss bugs fixed (HTML anchors, reference definitions in list items) | **1 / 9.** Major: the F-10 typing verdicts were single runs just under the limit and did not reproduce. After three runs each, typing is marginal: 48 ms against 50 ms for prose and tables, and the 500 KB single paragraph misses (144 ms formatted) | 5 commits | 8 decisions (accessible names, contrast colours, formula scaling in print, axe allow-list, device names refused, version 0.1.0-rc.1) and 8 decisions left open for the user (§6) |

Totals: 17 major and 75 minor findings, and 69 "decisions made" items listed for the user to confirm.
A confirmation of each item is (not recorded); they are on the sign-off page.

**Results sheet for rc.1** (`RESULTS-RC.md`, measured on the slow test PC):

| Target | Result |
|---|---|
| F-10 open 500 KB < 2 s | Pass. Tables are tight (1.91 s). The first start after copying the exe takes 2.0–2.8 s |
| F-10 typing p95 < 50 ms | Marginal for prose and tables (48 ms). Missed for the 500 KB single paragraph (144 ms formatted, 64 ms raw) |
| F-10 "> 2 MB opens raw" | Not as worded: B19 uses 2 MiB, so a 2,000,073-byte file opens formatted (typing 112 ms) |
| NF-1 cold start < 1.5 s | Met for warm starts only, and only marginally; the first start of a copy misses by about 0.5 s |
| NF-2 package < 30 MB | Pass, 20.8 MB |
| NF-3 … NF-7 | Pass. Narrator and real contrast themes are left to the manual checklist |

**Escalation.** The plan allowed escalation to Fable 5.2 after two failed Opus attempts. Its use is
(not recorded).

---

## 4. Whole-codebase review and security rounds

### 4.1 The review — 2026-11-15

**The user's decisions.** First: "run the whole-codebase review with local reviewer agents". Then:
"when verified, fix all confirmed findings. My major concern is security. Review the code from
the vulnerability perspective."

**The brief** (`WHOLE-REVIEW-BRIEF.md`).

- Four independent reviewers worked on rc.1 at commit `4678f53`. Each had one focus: data integrity
  (DI), document core (DC), security and privacy (SP), cross-feature behaviour (CF).
- Their job was what the milestone reviewers could not see: the whole codebase and the interactions
  between milestones.
- **Read only. Do not build or run anything**, because four reviewers ran at once on a PC with
  limited RAM. Write an exact reproduction instead, and a verifier would run it.
- Do not re-report known items or open product decisions (14 were listed).
- At most 15 findings each, with this priority: silent data loss > security and privacy > crash or
  hang > wrong behaviour > maintainability.
- After the user's second message, a fifth reviewer ran a dedicated vulnerability audit (VA). One
  verifier checked every finding, with temporary tests where possible.
- Models: the agents were launched without a model override, so they ran on the session's Opus 5.5.
  Their effort was (not recorded).

**Result** (`WHOLE-REVIEW.md`, commit `1d693e3`).

- The summary says "30 findings, 29 confirmed or plausible, 1 refuted. 8 major, 21 minor." The
  tables in the same file list 31 IDs: 30 confirmed or plausible (8 major, 22 minor) and 1 refuted.
  DC5 was merged into DI-6 as a duplicate. The numbers in this log follow the tables.
- Verdict codes: T = confirmed by a failing test, R = confirmed by tracing, P = mechanism real,
  trigger unproven, X = refuted.

| Group | Findings | Major | Notes |
|---|---|---|---|
| Security and privacy | SP-1, SP-2, SP-4, VA-1 … VA-6 (9) | SP-2, VA-1, VA-2, VA-3 | SP-2: allowing remote images also opened network-share images on any host, so Windows would send credentials. VA-1: a file of about 500 bytes with deep nesting overflows the stack on open. VA-2: DLL planting beside the exe. VA-3: a planted portable settings file is trusted |
| Data loss, hangs, fidelity | DC1 – DC4, DC6, DI-1 … DI-7 (12) | DC1, DC2, DC3, DI-1 | DC3: after about 30 saves of a 1 MB file, evicted generations break undo. DC2: Find is quadratic (72 s at 120 KB). DC1: case-insensitive Replace edits the wrong characters after "İ". DI-1: a start-up stall on unreachable shares |
| Cross-feature | CF1 … CF9 (9) | — | Toggle-time edits, a UI-thread block on drop, diagram themes, Save As breaking relative images, the image pool and cache |
| Refuted | SP-3 | — | wry denies new-window requests when no handler is set |

Supply chain: `npm audit --omit=dev` found 0 vulnerabilities. RustSec pages were checked by hand for
8 crates. `cargo audit` was not installed and was not run.

### 4.2 Fix part 1, security

The builder (Opus 5.5) fixed SP-1, SP-2, SP-4, VA-1 … VA-6, DI-1, DI-2 and DI-3 in 11 commits,
`756e5f5` to `a356a39`. Each fix has a test that fails on the old code, unless the report says
otherwise. The main changes:

- network images of other computers never load;
- container nesting is capped at 32, and deeper content becomes a raw block saved unchanged;
- DLLs load from System32 only (load flag 0x800, delay-load, `SetDefaultDllDirectories`);
- portable settings are used only when the user created the file;
- interrupted-save offers need an exact name and the user as owner;
- symlink and junction bypasses are refused;
- exports include only images from the document's folder and below;
- the web-image fetcher refuses local and private addresses, also on redirects, and never follows
  https → http.

Version **0.1.0-rc.2**: 20,737,536 bytes, SHA-256 `0D78FDFC…E39879`.

Gates: runner 409/409, 0/828, 0/180; `cargo test` 189 passed, 1 ignored; `npm test` 131; fuzz the
same as before; e2e suites touched: run7 22/22, run8 11/11.

**The user's decision.** "The six decisions are fine, continue." The six were the
coordinator's summaries of the part-1 behaviour changes: network-share images, portable settings,
export images, the nesting cap, web-image address limits, and DLL loading.

### 4.3 Fix part 2, the rest

Another builder (Opus 5.5) fixed DC1–DC4, DC6, DI-4 … DI-7, CF1 … CF9, and F-1 in 17 commits,
`aa5fbd8` to `ae0cd62`. F-1 was a footnote bug that builder 1 observed while testing VA-1.

- Find became linear and correct after "İ".
- Evicted generations keep their text as a difference from the next one, up to 64 MB.
- Legacy encodings keep the bytes of untouched lines.

The builder listed 14 decisions for the user. A confirmation of them is (not recorded).

Gates: runner unchanged; `cargo test` 203 passed, 2 ignored; `npm test` 138; e2e run7 55/55, run5
71/71, run6 20/20. The new CF3 check first failed in the test itself and was fixed (`fddea39`). The
theme suite was not run, because it changes the Windows theme. The rc.2 rebuild is 20,990,464 bytes,
SHA-256 `E37ED54E…A4EE36`.

### 4.4 Security re-review

One fresh reviewer (Opus 5.5) reviewed `git diff 1d693e3..ae0cd62`, security first. It found **7
findings: 2 major, 5 minor.**

- **R2-1, major, confirmed by a test.** The new network-path check (VA-5, reused by DI-1) recognised
  only some path spellings. Lower-case `\\?\unc\…`, `\\.\UNC\…` and `\\?\GLOBALROOT\Device\Mup\…`
  passed as local.
- **R2-2, major.** The start-up scan could still contact the network. A planted settings file
  downloaded beside the exe was still trusted.
- **R2-3, minor.** After a page crash, a dirty window could close without the save prompt. Part 2's
  CF7 fix introduced this.
- **R2-4 … R2-7, minor:** leftover offers in synced folders; proxy gaps in the address filter; memory
  and time of rebuilding many old generations; Save As doing file-system work under the session
  lock.

The reviewer found the rest sound: SP-1, SP-2, SP-4, VA-1, VA-2, VA-4, DI-3, DI-4, DI-6, DC4, DC6,
F-1, CF2, CF5, CF6, CF9, lock order and panics.

### 4.5 Fix part 3

The builder (Opus 5.5) was. Its base was `ae0cd62`, and the report is
`WHOLE-FIX-REPORT-3.md`. The coordinator decided the outcome of each R2 finding. The reviewer's probe
test was kept as `crates/mdedit-platform/tests/r2_review.rs`. The fixes:

| ID | Fix | Commit |
|---|---|---|
| R2-1 (major) | The network check is now an **allowlist of forms**. A path stays on this computer only if it is relative, or rooted on a drive letter that Windows does not call remote. Every other form counts as leaving the computer: UNC in any letter case, `\\?\unc\…`, `\\.\UNC\…`, `\\?\GLOBALROOT\…` | `5b947ad` |
| R2-2 (major) | The start-up scan looks only at plain local-drive recent entries, and start-up uses no other entries. A portable settings file that was downloaded or belongs to another account is refused | `9fd4945` |
| R2-3 | A window that is dirty, was ever dirty, or has a recovery text waiting is asked about before it closes, also while its page reloads | `b8e1f36` |
| R2-4 | A new journal: interrupted saves are offered only if this computer recorded the temporary and its content is unchanged. The file is read through one handle, with reparse points refused and the owner checked | `ab099ab` |
| R2-5 | Behind a proxy, a name that does not resolve locally is refused; `64:ff9b:1::/48` is blocked | `6f42f88` |
| R2-6 | Cold texts rebuild from a whole text at most 16 differences away; each cold entry counts a fixed overhead; cold entries (4,096) and re-parsed generations (8, or 32 MB of text) are capped | `f5cadfc` |
| R2-7 | Save As checks the image files after the session lock is released | `a399d7e` |

Architecture notes were committed in `2fdf263`, and the report in `7a93a6b`. The builder
listed 7 decisions for the user, for example: `C:x` counts as leaving the computer, and the R2-6 cap
values.

**Gates (part 3)**, after `a399d7e`:

- runner 409/409, `must` 0/828, `should` 0/180;
- `cargo test` 216 passed, 2 ignored;
- `npm test` 138;
- fuzz identical to the base run;
- e2e: run7 34/34, run5 174/174, run6 settings 10/10, run8 images 11/11. The theme suite was not
  run.

The exe built at this point (21,056,000 bytes) was superseded after the re-check.

**Behaviour change.** Interrupted saves made before this build are no longer offered, because they
were not recorded. Their files stay on disk.

### 4.6 Re-check of part 3, and the R3 fixes

The same security reviewer re-checked part 3. **All R2 items were fixed, and it found no bypass of
R2-1 or R2-2.** It found **4 minor issues**, three of them regressions caused by the part-3 fixes:

- **R3-1.** R2-4 refused every reparse point, so the user's own recorded temporaries in OneDrive
  folders were never offered, because cloud placeholders carry a reparse tag.
- **R3-2.** The prune step called an existence check that follows links. A recorded path under a
  folder linked to a share made start-up contact that host.
- **R3-3.** Portable settings on FAT/exFAT were refused, because those volumes keep no owners. The
  bar also gave a misleading reason.
- **R3-4.** Behind a proxy, DNS rebinding can still make the proxy reach an address inside its
  network, and MDEdit cannot see the proxy's answer. **The coordinator decided to keep this as a
  documented limit**, stated in ARCHITECTURE §9.2.

**Fixes:**

| ID | Fix | Commit |
|---|---|---|
| R3-1 | Only name-surrogate reparse points (symlinks, junctions, mount points) are refused | `d02e440` |
| R3-2 | Pruning and recording look at a temporary only where the scan may (a new `stays_here` check) | `5260d82` |
| R3-3 | The owner check applies only on volumes that keep owners; the notice names the real reason | `cd96b82` |
| R3-4 | No code change; documented limit | `a3a2f41` |

Reports `ea0b0ad` and `bb7830d` followed. The R3 decisions: an unreadable reparse tag is
refused; a volume whose flags cannot be read counts as keeping owners; a stale record is pruned.

**Gates (R3)**, after `a3a2f41`:

- runner 409/409, `must` 0/828, `should` 0/180;
- `cargo test` **221 passed**, 2 ignored (5 new tests);
- `npm test` **138 passed**, `npm run check` 0 errors;
- e2e **154/154**: run6 settings 10/10 and run5 144/144;
- the app build is OK. Fuzz was not re-run, because the core did not change.

**Final 0.1.0-rc.2 exe:** **21,088,256 bytes**, SHA-256 `454EED45…02FED3`, unsigned. The DLL load
flag 0x800 and the delay-loaded DLLs were checked again. Checklist step R1 names this hash.

**Not done, as recorded:**

- A request beyond the R2-6 re-parse cap fails with no recovery path in the UI. The reviewer
  remarked on it; it was left as decided.
- R3-1 was not tested with a real OneDrive folder.
- R3-3 was not tested on a real FAT/exFAT stick.

---

## 5. Incidents and lessons

| When | Incident | What happened | Lesson / change recorded |
|---|---|---|---|
| 11-11 | Usage limit, architecture | The session hit the 5-hour limit. The architecture judge was cut off once by HTTP 429 and relaunched | A pause point before every Fable step; agents keep committed reports as they go |
| 11-12 | Usage limit, core contest | Both coders, running in parallel, hit the 5-hour limit at the same moment. They were resumed about 24.5 h later | Consider running parallel coders one after the other |
| 11-12 | Rule choices not put to the user | "Seven rule choices made later by the step 1 agent were not put to you before use" (`PROCESS-FLOW.html`) | Any agent that invents a rule lists it in a "decisions to confirm" file before the next step |
| 11-12 | Tests that cannot fail | A do-nothing driver passed 21 cases that the test judge had not caught | Build the runner before the test judge finishes |
| 11-12 | Order of steps | The prototype ran after the contract was frozen and conflicted with B19 (raw view by size) | Measure platform risks before freezing the contract |
| 11-13 | Defects in the neutral runner | 3 generator defects (G1–G3) hid a real line-ending defect (D1) in both builds | Give the runner its own adversarial review before a contest relies on it |
| 11-13 | Contest report honesty | Coder 2's report blamed all property failures on the generator, which hid D1, and did not say its fuzz warnings rewrite the whole file. Coder 1's "0 must failures" came from filtered samples that hid D1 | The judge's own runs on fixed generators found it. Judges must run their own experiments |
| 11-13 | Tie in the rubric | 8.50 vs 8.48. The judge decided on fit with the next milestones | Add a weighted criterion "base for the next milestones" |
| 11-14 (M4, M5) | Green suites, real bugs | The builder's e2e passed in full (197/197 in M5), yet the fresh reviewer reproduced 3 major data-loss bugs each time | Keep a fresh reviewer per milestone; ask builders for sequence tests |
| 11-14 (M6) | Clipboard | The e2e tests saved and restored only the clipboard's text, which would destroy images and mangle non-ASCII text on the user's clipboard | Brief rule: shared desktop state is off-limits by default, with an opt-in per item |
| 11-14 (M7) | Low-memory kill | The builder's last e2e run was killed for low memory. The coordinator finished the gates | Run heavy suites one at a time; the coordinator owns the final gate run |
| 11-14 (M7) | Garbled report | A report update was garbled and was reverted (`824bef8`) | (none recorded) |
| 11-14 (M7) | Unit tests green, window red | The first fix round passed every unit test but failed 2 of 105 checks in the real window | Real-window e2e remains a gate |
| 11-14 (M8) | A name in the evidence PDF | The system PDF print driver wrote the Windows account's full name into the Author field of a committed evidence PDF. MDEdit did not write it. The review caught it (F13). The suite now strips it; the two old versions were neutralised by the history rewrite before the first push (11-16) | Scan committed evidence for names and paths before each commit. The user later decided to rewrite history anonymously (11-15) |
| 11-14 (M8) | Line endings | 23 existing source files were changed from LF to CRLF (review F10) | Fixed in `23cee99` |
| 11-14 (M9) | Recent items | One builder experiment called Windows' add-to-Recent function for real. Windows evicted the two oldest of the user's Recent items. They were restored from a snapshot; one shortcut's bytes differ (778 instead of 840) | For OS-integration work, prefer a VM or sandbox; forbid one-off calls to shell APIs that write user history |
| 11-14 (M9) | OS caches | Every test run left MuiCache and compatibility-store values naming the test copies; 34 were removed (review F1) | Snapshot the OS's own caches too, and clean at the very end |
| 11-14 | Low-memory guard | The coordinator's gate runs were stopped three times. The user closed apps, restarted the PC, and set an environment variable that turns off background-shell pressure reaping | Consider a larger machine or a cloud runner for e2e |
| 11-15 (M10) | Single-run verdicts | The typing "pass" verdicts were single runs 2–10 ms under the limit and did not reproduce | Three runs per figure, and an explicit verdict rule |
| 11-15 (M10) | Tool regex | The `hardening.mjs` allow-list regexes had control characters in place of `\b` (`08ff841`) | (none recorded) |
| 11-15 | Refuted finding | SP-3 (middle-click pop-up) was refuted by the verifier | Keep a verifier between reviewers and fixers |
| 11-15 | Count mismatch | `WHOLE-REVIEW.md` says 30 findings and 21 minor; its tables list 31 IDs and 22 minor | The later fix reports do not restate the total, so the mismatch stays in `WHOLE-REVIEW.md`; this log follows its tables |
| 11-15 | Fix introduced a bug | Part 2's CF7 fix caused R2-3 (close without asking after a page reload) | A fresh re-review after each fix round |
| 11-15 | Rule slip by a reviewer | The read-only security re-reviewer created and ran a temporary test inside the repository, then deleted it. `git status` was clean afterwards | (none recorded) |
| 11-15 | Incomplete fix | VA-5's network-path check could be bypassed with other path spellings (R2-1) | Allowlist the safe forms instead of denylisting the unsafe ones |
| 11-15 | Fixes that were too strict | Three part-3 fixes caused minor regressions (R3-1 OneDrive, R3-2 prune via link, R3-3 FAT/exFAT), found by the re-check | Re-check each security fix round once more |

---

## 6. Open decisions

These were still waiting for the user when this log was written.

**Product and release decisions**, from `RESULTS-RC.md`, `M10-REPORT.md` §6 and
`WHOLE-REVIEW-BRIEF.md`:

1. Large files and long paragraphs: keep B19's 2 MiB raw-view rule, lower it, or adopt the
   prototype's structure-based rule (raw view for a paragraph over about 10 KB).
2. Typing close to the 50 ms limit (48 ms) on a below-mid-range PC: accept, or act.
3. Fuzz kinds E and F (compact list items): write a blank line, so the list becomes loose, or keep
   the fidelity warning.
4. First start after copying the exe (2.0–2.8 s): accept, or work on a smaller main script.
5. The repair bar at every start for an intentional second copy: add "Don't ask for this copy"?
6. Fuzz kind B: refuse a task box on an item whose first block is not a paragraph?
7. P-16 seed 1823 (fails at 400 property runs): investigate?
8. Other items listed as open in the whole-review brief:
   - spell-check languages (en-US only today);
   - Ctrl+0;
   - Ctrl+/ on German keyboards;
   - hard-linked files saved in place;
   - HTML export embedding images;
   - Page Setup defaults.
9. The open decisions on the sign-off page (rebuilt 11-21): d01 and d03–d15 (d02, the history
   rewrite, is done), s01 and s02. The page is outside the repository.
10. Confirmation of the 69 "decisions made" items of M4–M10. The user confirmed only the six part-1
    behaviour changes (11-15).

**Waiting for the user after the fix rounds** (named by the coordinator):

11. The fixers' decisions in `WHOLE-FIX-REPORT-2.md` §2 (14 items) and `WHOLE-FIX-REPORT-3.md` §2
    (7 items), plus the R3 decisions in its §7: sign-off page f2-01 … f2-14, f3-01 … f3-08.
12. R3-4 (sign-off page s01): DNS rebinding through a proxy is kept as a documented limit, not fixed. The coordinator
    decided this; the user has not confirmed it.
13. ~~Publishing~~ done on 11-16: anonymising rewrite, scan, and push of all three branches to the
    private GitHub repository. Making it public is the user's later choice.

**Later steps:**

14. Field use on the second PC (checklist section R), reports into `7-changes/`, then batches
    from `7-changes/QUEUE.md` (milestones M11+).
15. Release 1.0: the version number, optional size tuning (about 21 MB now) and optional code
    signing.
16. The process retrospective (step 5.7 of `PROCESS-FLOW.html`).
17. `cargo audit` has not been run.

---

## 7. Sources

| Section | Sources |
|---|---|
| 1 Overview | `PROCESS.md`, `PROCESS-FLOW.html`, `git log` |
| 2.1 Requirements | `1-requirements/Interview1.txt`, `Interview2.txt`, `REQUIREMENTS.md` (change notes; `git log -p`), session transcripts (the user's messages of 11-11) |
| 2.2 Architecture | `2-architecture/BRIEF.md`, `plan-A.md` §1, `plan-B.md` §1, `JUDGE-BRIEF.md`, `JUDGEMENT.md` §1, §5–§10, `ARCHITECTURE.md` header, `PROCESS-FLOW.html`, transcripts (agent launch times, the usage-limit message) |
| 2.3 Tests | `3-tests/BRIEF.md`, `JUDGE-BRIEF.md`, `TEST-CONTRACT.md` header, `TEST-JUDGEMENT.md` §1, §2, §5, §10, `1-requirements/Interview3.txt`, transcripts |
| 2.4 Preparation | `PROCESS.md`, `4-prototype/RESULTS.md` summary, `3-tests/holdout/IDS.txt`, commits `c88f578`, `57991db`, `f397775`, `13ae5e7`, `73b149b` |
| 2.5 Core contest | `5-contest/CODER-BRIEF.md`, `JUDGEMENT.md`, `CONTEST-REPORT.md` §1 and §8, transcripts |
| 2.6, 3 Milestones | `6-milestones/BRIEF.md`, `REVIEW-BRIEF.md`, `M4-REPORT.md` … `M10-REPORT.md` (§3 Gates, §6 Decisions, review-fix sections), `M4-REVIEW.md` … `M10-REVIEW.md` (verdicts and finding headings), `RESULTS-RC.md`, `MANUAL-CHECKLIST.md` contents, `PROCESS-FLOW.html`, `git log` |
| 2.7 – 2.9, 4 Whole review and fixes | `WHOLE-REVIEW-BRIEF.md`, `WHOLE-REVIEW-FINDINGS.md`, `WHOLE-REVIEW.md`, `WHOLE-FIX-REPORT.md`, `WHOLE-FIX-REPORT-2.md`, `WHOLE-FIX-REPORT-3.md` §1–§7, the exported transcript of 11-15 (re-review findings R2-1 … R2-7, the six decisions), the coordinator's update message (re-check outcome, R3-4 decision), `git log` `5b947ad..bb7830d` |
| 5 Incidents | `PROCESS-FLOW.html` ("For the retrospective"), `M8-REVIEW.md` F10 and F13, `M9-REPORT.md` §9, `M9-REVIEW.md` F1, `M10-REVIEW.md` F1, `5-contest/JUDGEMENT.md` §3–§4, `WHOLE-REVIEW.md`, exported transcript, `git log` |
| 6 Open decisions | `RESULTS-RC.md` "Decisions for the user", `M10-REPORT.md` §6, `WHOLE-REVIEW-BRIEF.md`, `WHOLE-FIX-REPORT-2.md` §2, `WHOLE-FIX-REPORT-3.md` §2 and §7, `PROCESS-FLOW.html` phase 5, transcripts |
