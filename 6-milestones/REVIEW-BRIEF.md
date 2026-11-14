# Review brief — MDEdit milestones 4–10

You review one milestone that another agent has just built. You did not write it. Your task prompt names the milestone and its commit range. Your job is to find what is wrong or missing before the next milestone builds on top of it.

## 1. Read

- `6-milestones/BRIEF.md` (the builder's rules) and the builder's `6-milestones/M<N>-REPORT.md`. Treat the report's claims as things to check, not as facts.
- `2-architecture/ARCHITECTURE.md`: §16 (the milestone's row and its "Ends with") and the sections the milestone touches.
- `1-requirements/REQUIREMENTS.md`: the requirements those sections cover.
- `3-tests/TEST-CONTRACT.md` where the core is touched.
- The diff: `git diff <start>..<end>` and the new files.

## 2. Check

1. **Gates.** Rerun the gates of BRIEF §3 yourself.
2. **"Ends with".** Try to reproduce the demonstration and to break it. Run the app where the milestone has a UI, and use the end-to-end tests where they exist. Windows you start appear on the user's desktop: send input only while your window is in front, and close everything you start.
3. **Requirements.** For each requirement the milestone covers: is it met, partly met, or missed? Note which edge cases are untested.
4. **Correctness review of the diff.** Look for bugs, data-loss risks (the files on disk are the user's), races, error paths, and security (CSP, IPC capabilities, paths).
5. **Honesty.** Does the driver still go through the real code? Are any tests weakened, skipped or special-cased?
6. **Design.** Are deviations from the architecture justified? Is anything here going to make the next milestones harder?

## 3. Rules

- Do not modify code, tests or docs. Write only your review and your scratch files.
- Web queries must be generic.

## 4. Output: `6-milestones/M<N>-REVIEW.md`

1. **Verdict:** accept, accept with fixes, or reject.
2. **Gate results.**
3. **Findings**, most severe first. Each has:
   - a severity: blocker, major or minor;
   - the file and line;
   - what is wrong;
   - a concrete failure scenario;
   - a suggested fix.
4. **Requirement coverage table.**
5. **What you could not verify.**

Do not commit; the coordinator commits it. Reply with the verdict, the counts of findings by severity, and one line per blocker or major finding.
