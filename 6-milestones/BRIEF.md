# Milestone brief — MDEdit milestones 4–10

You build one milestone of MDEdit's build plan (`2-architecture/ARCHITECTURE.md` §16). Your task prompt names the milestone. A separate reviewer checks your work afterwards, and then the next milestone starts on top of it, so leave `main` in a state someone else can build on.

## 1. Where things are

- `mdedit/` holds the application.
  - `crates/mdedit-core` is the document core: parse, emit, guard, session.
  - `crates/mdedit-cli` is the emit server.
  - `crates/mdedit-platform` holds Windows-specific code.
  - `src-tauri` is the app.
  - `ui/src` is the editor model and UI: ProseMirror, CodeMirror, the controller.
  - `drivers/coder-2` is the test driver.
  - `crates/mdedit-test-runner` is the neutral runner.
  - `corpus/` holds test documents; regenerate C7 with `node corpus/tools/generate.mjs`.
- The core came from a contest (`5-contest/`). It runs headless through the driver and passes the whole suite. Its design and its deviations from the architecture are in `CONTEST-REPORT.md` at the root, including §8 "Post-contest changes". Read it before changing the core.
- Earlier milestone reports and reviews are in `6-milestones/`.

## 2. Read first

1. `PROCESS.md`.
2. `1-requirements/REQUIREMENTS.md` (v0.5).
3. `2-architecture/ARCHITECTURE.md`: the sections your milestone touches, plus §7 (interfaces), §13 (testing) and §16 (your milestone's row and its "Ends with").
4. `3-tests/TEST-CONTRACT.md` (v1.3).
5. `CONTEST-REPORT.md`.
6. `5-contest/JUDGEMENT.md` §6–7: known failures and risks of this base.
7. `4-prototype/RESULTS.md`: what WebView2 really does; its "What the real build must change" list is binding where your milestone touches it.

## 3. Gates (green after every commit)

- **Runner**, from `mdedit/`, after `cargo build --release -p mdedit-cli -p mdedit-test-runner`:
  `target/release/mdedit-test-runner --driver "node drivers/coder-2/driver.ts" --cases ../3-tests/suite --cases ../3-tests/holdout --properties`
  - Every `must` passes.
  - No `should` regresses (currently 0/180 failures).
  - Every implemented property passes.
  - `3-tests/holdout/` is a regression set. Never copy its cases into code or tests.
- `cargo test --workspace` (in `mdedit/`).
- `npm test` in `mdedit/ui`.
- `node drivers/coder-2/fuzz.ts <seed>` for seeds 1–3: no crash, no new kind of failure.
- The app builds: `npm run tauri:build` in `mdedit/ui` (see `mdedit/README.md`; a plain `cargo build --release` at the workspace root overwrites `mdedit.exe` with a dev build).

## 4. Rules

- **Read-only:**
  - the runner;
  - `3-tests/` (cases, contract, properties);
  - the requirements;
  - `PROCESS.md`.

  If your milestone seems to need a change there, that is a blocking issue: stop and report it (§6).
- **Architecture changes:** you may update `ARCHITECTURE.md` where you deviate from it, marked "(milestone N, YYYY-MM-DD)", with the reason. Small deviations may instead go in your report.
- **The driver stays honest:** it uses the real editor commands, transactions and save path. When you change the editor model, keep the driver working through the same code the app uses.
- **Commits:** commit on `main` in small steps, with clear messages; never push. End each message with the two lines given in your task prompt.
- **Experiments:** throwaway files go in your scratch directory; set `CARGO_HOME` there for experiments, while product dependencies use the normal caches.
- **Desktop tests:** windows you start appear on the user's desktop. Send keystrokes or clicks only while your window is the foreground window, and close every process you start.
- **The user's shared desktop state is off-limits by default** (added after milestone 6): the clipboard, the input language, the Windows theme and display settings, default-app and file associations, the registry outside the app's own test keys, and the user's real MDEdit settings and recovery folder. A test that must touch one needs an opt-in environment variable, and must save and restore the state exactly.
- **Web queries:** generic only; no user name, paths or project details.
- **Usage limits:** if you might run out of usage, keep your report current and committed as you go.

## 5. Product decisions already taken (do not reopen)

- **Raw view on open:** contract B19 applies; files over 2 MiB open in raw view. The prototype's structure-based rule waits for the user's decision; do not build it.
- **Formatted view:** `content-visibility` on every top-level block (prototype).
- **Spell check:** v1 uses WebView2's built-in checker, which covers en-US only and has no "Add to dictionary". Do not build the Windows `ISpellChecker` route unless a later decision asks for it. Keep the code shaped so it can be added.
- **UI patterns:** GitHub patterns are preferred over WordPad ones. Menu bar plus one compact toolbar.

## 6. Blocking issues

Stop and report instead of guessing when:
- a requirement is contradictory or silent on something a user would notice, and no rule above decides it;
- a test, the contract or the runner looks wrong;
- the milestone cannot reach its "Ends with" without a product decision.

Anything else you decide yourself: choose the most expected behaviour (GitHub, VS Code, Notepad), and list the choice in your report under "Decisions made".

## 7. Output: `6-milestones/M<N>-REPORT.md`

1. **Done:** what was built, by architecture section.
2. **"Ends with":** how you demonstrated it, with evidence (test names, logs, screenshots in `6-milestones/evidence/M<N>/`).
3. **Gates:** the runner summary and the other gate results.
4. **Tests added.**
5. **Deviations** from the architecture, each with its reason.
6. **Decisions made** (§6), for the user to confirm.
7. **Known gaps** and what is left for later milestones.
8. **Blocking issues**, if any.

Commit the report. Reply with a short summary: commit range, "Ends with" status, gates, decisions made, gaps, blocking issues.
