# Milestone 10 report — Hardening

Date: 2026-11-14/15. Base: commit 0814f24. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 10:
accessibility pass, contrast themes, full end-to-end suite, performance gates, fuzzing time, P11 and P12
triage, manual checklist. **Ends with:** a release candidate with a results sheet for F-10, NF-1, NF-2.

*Status: in progress. This report is kept current as the work goes.*

## Progress log

- Accessibility fixes in the page: `main` landmark for the views; the status bar is a `contentinfo`
  landmark and no longer a live region (only its notice is); the heading list's accessible name contains
  its visible text; the formatted view is `role=textbox aria-multiline=true` (§11.9).
- New end-to-end suite `e2e/run10.mjs` (`e2e/hardening.mjs`: perf, a11y, keys, contrast), CDP helper
  `e2e/cdp.mjs`, full-suite entry `e2e/all.mjs`; `coldstart.ps1` no longer starts the exe through the
  shell and can measure the shipped exe (`-Release`).
- Print: a display formula wider than the page's text is scaled to fit (M8 known gap).
- `6-milestones/MANUAL-CHECKLIST.md` (16 sections, 114 steps).
- Core work (P11, P12, fuzz, M7 F10) in progress.
