# MDEdit — whole-codebase review brief (2026-11-15)

You are one of four independent reviewers of the release candidate 0.1.0-rc.1 (`main`, commit 4678f53).
Each milestone (M4–M10) already had one reviewer who saw only that milestone. Your job is what they
could not see: the finished codebase as a whole, and the interactions between milestones, within
**your focus** (given in your prompt). The other reviewers cover other focuses; stay in yours, but
report a serious problem outside it if you happen to see one.

## Read first
- `1-requirements/REQUIREMENTS.md` (v0.5): what the product must do.
- `2-architecture/ARCHITECTURE.md`: the design; §16 lists the milestones.
- `6-milestones/RESULTS-RC.md` and the "Known gaps" / "Decisions made" parts of `M4-REPORT.md` …
  `M10-REPORT.md`, and the findings of `M4-REVIEW.md` … `M10-REVIEW.md`. **Do not re-report** a
  known, listed or already fixed item unless you have new evidence that it is still wrong or worse
  than described.
- Open product decisions already put to the user (do not report them as bugs): large files and raw
  view thresholds, git history rewrite, compact-list blank lines, first-start time, Repair bar
  option, task box on non-paragraph items, P-16 seed 1823, spell-check languages, >10 KB paragraph
  view switch, Ctrl+0, Ctrl+/ on German keyboards, hard-linked files saved in place, HTML export
  embedding images, Page Setup defaults.
- Code: `mdedit/` (Rust: `crates/mdedit-core`, `crates/mdedit-platform`, `src-tauri/src`;
  UI: `ui/src`). The test runner (`crates/mdedit-test-runner`), `e2e/`, `corpus/` and `drivers/`
  are test infrastructure: review them only where they hide a product bug.

## Rules (binding)
- **Read only.** Do not edit, create or delete files in the repository; no git command that changes
  anything (status, log, show, diff, grep, blame are fine).
- **Do not build or run anything**: no `cargo`, `npm`, `node` test runs, no launching `mdedit.exe`.
  The PC has limited RAM shared with the user's work and four reviewers run at once. If a finding
  needs proof, write the exact reproduction (input file content, keystrokes or calls, expected vs
  actual); a separate verifier will run it.
- Do not touch the user's desktop state (clipboard, settings, registry, Recent items, printer) and
  do not read files outside `D:\<dir>\2026-11-11 MD Editor\`.
- Web queries, if any, must be generic: no user name, paths or project details.

## What to report
Only real defects or risks with a concrete failure scenario, in this order of priority: silent data
loss or corruption > security/privacy > crash or hang > wrong behaviour against REQUIREMENTS >
maintainability problems that will cause bugs in the coming change milestones. No style nits.

For each finding:
- **ID** (your prefix + number), **severity** blocker / major / minor, **confidence** high / medium / low
- **Where**: `path:line` (one or more)
- **What**: one sentence
- **Scenario**: concrete inputs or steps → what goes wrong (for cross-milestone findings, name the
  features that interact)
- **Evidence**: the code reasoning (quote the few lines that matter)
- **Suggested fix**: one or two sentences
- **Reproduction for the verifier**: the cheapest check that would confirm it (a unit test sketch,
  a runner case, or manual steps)

At most 15 findings; fewer, well-founded ones are better than many weak ones. End with a short list
of areas you read and found sound, and anything you could not check.

Return the report as your final message (not a file).
