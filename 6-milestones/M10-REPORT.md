# Milestone 10 report — Hardening

Date: 2026-11-14/15. Base: commit 0814f24. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 10:
accessibility pass, contrast themes, full end-to-end suite, performance gates, fuzzing time, P11 and P12
triage, manual checklist. **Ends with:** a release candidate with a results sheet for F-10, NF-1, NF-2.

*Status: in progress (kept current as the work goes). Core items (P11, P12, fuzz, M7 F10) were done by
a helper agent of this milestone on the same branch; their commits are listed in §1.*

## 1. Done

| Item | What | Where |
|---|---|---|
| NF-5 accessibility pass (§11.9) | axe-core 4.14.0 on 29 states of the shell (window in both views and both themes, every menu and a submenu, the toolbar's heading list, the status bar's two menus, eight dialogs, the save prompt, the find and replace bar, three info bars); roles and names read from Chromium's accessibility tree (what UI Automation and Narrator get). Fixes: the views are in `<main>`; the status bar is a `contentinfo` landmark named "Status bar" and **no longer a live region** (it announced the word count and caret position after every key; only its notice is `role=status`); the heading list's accessible name contains its visible text ("Heading 1, Paragraph style"); the formatted view is `role=textbox aria-multiline=true` as §11.9 says; task checkboxes are named ("Done"); the focused menu item's shortcut text has 4.5:1 contrast; muted form text and the raw view's syntax colour have 4.5:1; the find bar's option faces (Aa, ab, .*) are CSS pictures, the names are their labels. | `ui/src/App.svelte`, `shell/statusbar.ts`, `shell/toolbar.ts`, `shell/findbar.ts`, `app/editor.ts`, `pm/schema.ts`, `app/window.css` |
| Keyboard-only pass (UI-7, NF-5) | Extends `run6.mjs` (which runs every command by its access keys and shortcut) with where the focus goes: F10 → menu bar; Down opens File on its first item; Down / Up walk every menu; Right opens the next; Esc, Esc returns to the editor; every dialog: focus starts inside, Tab / Shift+Tab stay inside, every focused control shows a visible focus, Esc closes and the editor has the focus again; F6 visits menu bar, toolbar, info bar, editor, status bar; the toolbar's arrows, Home and End. No product change was needed. | `e2e/hardening.mjs` `keyboardPass` |
| Contrast themes (NF-5, §11.6) | Emulated in the page with the DevTools protocol (`Emulation.setEmulatedMedia`, `forced-colors: active` with a dark and a light palette) — Windows' own theme is never read or changed. Checks: every visible text ≥ 4.5:1 against its background (chrome and document, both views), pressed toolbar buttons and focused menu items in Highlight, icons in the text colour, focus rings, the Settings dialog framed, find matches in Mark (the current one in Highlight), table borders, the alert bar, code blocks framed, links in LinkText. Fixes: find matches of the raw view and the current match, links inside the editor, code-block frames. | `e2e/cdp.mjs`, `hardening.mjs` `contrast`, `app/window.css` |
| Full end-to-end suite | `e2e/all.mjs`: every suite (`run`, `run5` … `run10`) one at a time; before each, every process a suite can leave (the e2e exe, its WebView2 processes, tauri-driver, Edge WebDriver) is ended and the next waits for 1,200 MB free memory (skipped after two minutes, no retry loop); one summary. | `e2e/all.mjs` |
| Performance gates (F-10, NF-2) | `run10.mjs` `perf`: each C7 document in the formatted and the raw view: typing latency by Event Timing at 5 %, 50 % and 95 % of the document (20 keys each, caret placed by a real click, window in front), next-frame times, memory of the process tree, JS heap. Open and cold start by `coldstart.ps1` (no WebDriver: it slows WebView2's start by seconds), which now creates the process directly (no shell, so Windows records nothing about the exe), takes `-AppArgs` and measures the shipped exe with `-Release`. | `hardening.mjs` `perf`, `e2e/coldstart.ps1` |
| Print: wide formulas (M8 known gap) | A display formula wider than the printed text is scaled to fit (measured on the overlay laid out off screen at the text width; not below 40 %). | `ui/src/app/export.ts` `fitWideFormulas` |
| P11 (helper) | Block structure of MDEdit's parse against comrak 0.59.0 with GitHub options (and B14–B16 as the runner applies them) on 1,134 documents (C1 652, C5 28, the visible suite's 454 inputs; C2–C4 do not exist in `corpus/`); differences adjudicated with cmark-gfm 0.29.0.gfm.13. A test fails on any untriaged difference. Fix: empty HTML pairs (anchors) are kept. | `crates/mdedit-core/tests/p11_dialect.rs`, `p11_known.txt`; `evidence/M10/p11-*.txt` |
| P12 (helper) | 19 more sanitizer vectors through DOMPurify and ammonia; the image protocol refuses streams and devices. | `ui/src/render/sanitize-vectors.json`, `src-tauri/src/protocol.rs`; `evidence/M10/p12-*.txt` |
| Fuzzing (helper) | Longer runs over more seeds; finding fixed: reference definitions at the start of a container are blocks. | `evidence/M10/fuzz-*.txt` |
| M7 review F10 (helper) | Escalated blocks keep item numbers and table style. | core; `ui/src/properties.test.ts` |
| Manual checklist | One consolidated list for the user: 16 sections, 114 steps, each with what to do, the expected result and a box. | `6-milestones/MANUAL-CHECKLIST.md` |
| Release candidate | Version 0.1.0-rc.1 (`tauri.conf.json`); README with running, where settings and recovery live, registration, known limitations. | `mdedit/README.md`, `6-milestones/RESULTS-RC.md` |

## 2. "Ends with"

To be completed: release exe, SHA-256, size, results sheet.

## 3. Gates

To be completed.

## 7. Known gaps (so far)

- Typing in the formatted view misses F-10 for a 500 KB single paragraph (p95 192 ms) and for the
  2 MB prose document (p95 120 ms; it is under the 2 MiB raw-view limit, so it opens formatted).
