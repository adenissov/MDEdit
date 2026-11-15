# Milestone 10 review — Hardening (release candidate 0.1.0-rc.1)

Reviewer: independent agent, 2026-11-15. Range `0814f24..3f03d85` (15 commits, including the helper's core
commits e8d3d33, f2e88c2, d2c57c3, 63f041b, 7c99165). Brief: `6-milestones/REVIEW-BRIEF.md`.

## 1. Verdict

**Accept with fixes.** The candidate is releasable as an RC: every gate is green on rerun, the core changes
held on 57 crafted documents beyond the suite (no silent byte change found), the shared-state claims check
out, and the shipped exe's open and cold-start times reproduce. One **major** finding concerns how honest
the results sheet is: the F-10 typing "pass" verdicts sit 2–10 ms under the limit and did not reproduce
in my run. One row became a miss. None of the findings is a blocker. The fixes are documentation and test
fixes, not code changes to the product.

Counts: **0 blocker, 1 major, 9 minor.**

## 2. Gate results (rerun by the reviewer)

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties) | **409/409; must 0/828, should 0/180**; P-01…P-14, P-17 ok; P-15/16 not implemented in the runner (as reported) |
| `cargo test --workspace` | **174 passed, 0 failed, 1 ignored** |
| `npm test` (ui) | **127 passed** (10 files) |
| Fuzz seed 3 | 2 failures (kinds A+B), as reported |
| Fuzz new seeds 101 / 2026 | 1 failure each. Seed 101: kind A. **Seed 2026: a kind that is not in the triage** (minor F4) |
| `e2e/run10.mjs` (full) | **135/135**; its own MuiCache/PCA/test-key check unchanged |
| Release exe | SHA-256 `06F0E88D…33432141`, unchanged before and after the review |
| Not rerun | run, run5–run9, `all.mjs`, `tauri:build` (a rebuild would overwrite the RC exe). Memory budget: one heavy job at a time |

Reproduced on the **shipped exe** (`coldstart.ps1 -Release` logic; a scratch copy that also counts WebView2
processes still alive from the previous run). Quiet machine.

| Measurement | Sheet (warm median) | Reviewer (warm median; min–max) |
|---|---|---|
| NF-1 untitled | 1,205 ms | **1,172** (1,158–1,223); first start 1,922 |
| NF-1 README 20 KB | 1,321 ms | **1,197** (1,154–1,252); first start 1,961 |
| F-10 open prose-500k formatted | 1,414 ms | **1,417** (1,285–1,582); first start 2,081 |

The previous run's WebView2 processes were still alive before only 1 of 15 warm starts, and that start was
not faster. The warm runs are real process starts, not reattachments to a running WebView2.

## 3. Findings

### F1 — major — F-10 typing verdicts are single-run, marginal, and did not reproduce

`6-milestones/RESULTS-RC.md` §F-10 typing table; `M10-REPORT.md` §2; `e2e/hardening.mjs` `perf`.

**What is wrong.** The sheet gives one run per row and marks "pass" at p95 32–40 ms. Event Timing rounds
to 8 ms, so these values are 1–2 steps under the 50 ms limit. My full `run10` on the same e2e build gave:

| Row | Sheet p95 | Reviewer p95 |
|---|---|---|
| prose 500 KB formatted | 40 | 48 |
| prose 500 KB raw | 32 | 48 |
| tables 500 KB formatted | 32 | 48 |
| tables 500 KB raw | 32 | 48 |
| **one paragraph 500 KB raw** | **40 (pass)** | **64 (miss)** |
| one paragraph 500 KB formatted | 192 | 136 |
| 2 MB formatted / raw | 120 / 32 | 112 / 48 |

The `perf` checks assert only "opens, text typed, no page errors". So "135/135" says nothing about F-10.

**Failure scenario.** The user reads "typing p95 < 50 ms pass for everything in the raw view" and accepts
the RC. On the same PC, typing in a long single paragraph in the raw view is above 50 ms p95. The raw
view is the recommended fallback for exactly that document.

**Fix.**
- Run `perf` three times and report the median and range per row.
- Mark the raw one-paragraph row and the other rows within 8 ms of the limit as "marginal / not
  robust".
- Say in the verdict line that `run10` reports these numbers and does not gate them.

### F2 — minor — NF-1 "pass" is a warm-start result; small arithmetic errors

`RESULTS-RC.md` §NF-1.

- "Cold start" is measured on runs 2–6 with the OS file cache and the WebView2 profile warm. The sheet
  says so, but the verdict line and the report's summary table still read "NF-1 … pass". Label it
  "pass (warm process start); OS-cold (after reboot) not measured; first start of a copy: miss".
- Counts:
  - untitled: **14** of 15 runs were under 1.5 s, not 13. Only 1,835 ms was over.
  - first start: the median is **1,980 ms**, not 2,056 ms (sorted values 1,947 / 1,964 / 1,977 /
    1,984 / 2,127 / 2,636).
- Round 3 of the README series has a warm median of 1,516 ms, which is a miss. Worth a sentence.

### F3 — minor — `coldstart.ps1`: a TAB in the running-instance filter; WebView2 cleanup is a no-op in Windows PowerShell

`mdedit/e2e/coldstart.ps1` line 22, and the `finally` block.

- Line 22 reads `-notlike "*<TAB>argete2e*"`. A `\t` was turned into a TAB character; the intended
  pattern was `*\target\e2e*`. The filter never matches, so any running e2e MDEdit makes `-Release`
  refuse to run. This is safe but wrong.
- The `finally` block uses `Get-Process … $_.CommandLine`. That property does not exist in Windows
  PowerShell 5.1, which the header's `powershell -File` uses. Leftover WebView2 processes are never
  ended, and the folder deletion relies on its 20 retries.

**Fix.** Use `Get-CimInstance Win32_Process` for command lines and restore the intended pattern.

**Confirmed safe.** The MuiCache cleanup removes only value names that start with this run's own
`%TEMP%\mdedit-coldstart-<guid>\` folder (`StartsWith`, case-insensitive). It cannot remove a value that
is not a test value. After my 18 release starts MuiCache was 217 values and identical to before.

### F4 — minor — Fuzz triage is incomplete: a new kind ("the content does not fit in this math block")

Evidence: seed 2026, `0134.md [insert, wrap, link, move]`. It reproduces deterministically with the
runner. Input `- a\n\npara\n\n$$\nx\n$$\n`, then `move_block` of the math block to after `a`. The output
is `- a\n  $$\n  x\n  $$\n\npara\n` with a fidelity warning.

In a tight item, a display-math block directly after a paragraph reads back as inline math of that
paragraph. That kind is not A, B, C or D in `evidence/M10/fuzz-summary.txt`. It is not silent: the save
warns, and the text is kept.

**Fix.** Add it as kind E. Either list it as inexpressible in a tight item, or apply B2 "meaning wins"
(write a blank line, which makes the item loose) and decide which is preferable.

### F5 — minor — Moving a paragraph before a definitions block in a tight item rewrites its links (warned)

Case: input `- [a]: /a\n\nSee [a].\n`, then `move_block` of the paragraph before the `link_definitions`
block. The output is `- See [a](/a)\.\n  [a]: /a\n` with a fidelity warning. The second line now renders
as paragraph text, and the reference link became an inline link. This is a rare action and it is warned,
but a blank-line form exists.

**Fix.** List it with F4, or keep the definitions first.

### F6 — minor — The axe allow-list can hide violations; `region` is allowed wholesale

`mdedit/e2e/hardening.mjs` lines 307–326.

- `audit` keeps `nodes.slice(0, 5)`. `allowedHere` then checks only those 5 nodes against
  `ALLOWED_ON`. A sixth node of `scrollable-region-focusable` or `page-has-heading-one` on another
  element would pass as "allowed". Check every node, for example by running axe with the allowed
  selectors excluded.
- `region` is skipped for every node. The stated reason (application chrome) is reasonable, but
  wrapping the menu bar, toolbar and info bars in a `banner` landmark would satisfy the rule and help
  Narrator's landmark navigation.
- The other two exclusions are justified: the window has no h1 of its own, and the CodeMirror scroller's
  child textbox takes the focus.

Forced-colors emulation covers dark and light palettes in both views, menus, Settings, find and alerts.
That is good coverage of the page. It does not cover the title bar, native menus or dialogs, as the
report says; checklist step 44 covers those.

### F7 — minor — `MANUAL-CHECKLIST.md` is not quite complete

These manual items from M4–M9 have no step:

| Item | Source |
|---|---|
| Power loss during a save (both save paths) | M4 review §6, M5 review §6 / F7 |
| A full disk during a save | M5 review §6 |
| A USB drive removed while a file on it is open or saving | M5 review §6 |
| A CJK system code page (932/936) for detection and ANSI saves | M5 review §6 |
| Two exes sharing `%APPDATA%\MDEdit\settings.json` (non-portable) | M6 review §6, M6 report §9 |
| Ctrl+click on a relative `.md` link in a document on a UNC share | M7 review F14 |
| A symbolic link to a network path used as an image | M7 review §7 |

These are partly covered:
- the Spanish layout (M6 F1);
- actually choosing Image Properties… and Alert Type from the native context menu (M7 §7);
- a menu opening above the top screen edge;
- *Export > PDF* of a very large document, with progress, Cancel and the N-pages question (M8 F14);
- Footer off with "Headers and footers" ticked (M8 review §6).

**Fix.** Add them, or list them as "n/a by design" with the reason.

### F8 — minor — `MANUAL-CHECKLIST.md`: safety and clarity of a few steps

- **Step 108** says to choose Discard for each recovered document. The recovery folder is shared with
  any real MDEdit on the PC. Say "Discard only test documents; for any other, choose Later."
- **Section A on the daily PC.** The checklist says only "should" for the spare PC. Say plainly what it
  changes there: the `.md` default app, "Show recently opened items", and that after step 17 a `.md`
  double-click asks for an app until the user picks one.
- **Step 18** omits `HKCU\Software\Classes\Applications\mdedit.exe` and the `.md/.markdown/.txt`
  `OpenWithProgids` value. The README lists both as registration.
- **Step 74.** `prose-500k.md` may print to fewer than about 500 pages, so the "Long print" question may
  never appear. Use `big-2_5m.md`, or say "if shown".
- **Step 34.** "The key right of the full stop, which types '.'" is self-contradictory. It means the key
  in the US "/" position.

Otherwise the steps are clear, the expected texts match `strings/en.json`, and every step that changes a
Windows setting says how to undo it (section P repeats them). The real clipboard and the real printer
are flagged as such.

### F9 — minor — RC provenance is asserted, not recorded

`M10-REPORT.md` §2 says the exe was built "from the product code of `1a6aeb4`". The exe's time is
7 minutes earlier than that commit. The claim is plausible, because the commit records what was built,
and no later commit touches `ui/src`, `src-tauri` or `crates`; I checked. But no `git status` or
`git describe` was captured at build time. Record it, or rebuild from the tag and compare the bundle.

### F10 — minor — Results sheet: F-10's "above 2 MB opens raw"

`prose-2m.md` (2,000,073 bytes) is "above 2 MB" in decimal and opens formatted, because contract B19
uses 2 MiB. The sheet handles this honestly as decision 1. Its F-10 row should still say plainly that,
read literally, the requirement's 2 MB wording is not what the product does.

## 4. Core changes: checks beyond the suite

I wrote 57 runner cases in scratch (through the real driver, editor commands and save path) and 9 walker
escalation scenarios (unit tests in a throwaway worktree, levels 1–3).

**HTML anchors (15 cases), all byte-exact.** The anchor sat in:
- a heading;
- a table cell, with a cell edit and a row insert;
- back-to-back anchors;
- `<A ID>` in upper case;
- `<b></b>` inside emphasis;
- `<a> </a>`;
- a list item and a quote;
- `<sup><a></a></sup>`;
- a link's text;
- a hard-break line;
- an HTML block.

The edits were bold toggles next to it, Enter, find/replace all, a raw edit with undo across views, and
a change to heading. Backspace or Delete next to an anchor removes one visible inline-HTML chip, which is a
normal edit.

**Reference definitions in containers (22 cases), all byte-exact, no warnings.** The definition sat in:
- a list item inside a quote;
- an indented quote;
- an ordered item;
- a quote inside an item;
- an alert;
- a footnote;
- a definition-only item;
- a task item;
- a nested item;
- a lazy continuation;
- a multi-line definition with a title;
- `>` without a space;
- a nested quote;
- two definitions in one item;
- a tab-indented item;
- CRLF.

The edits were toggle task, a new item, delete item (numbers kept), indent, and a view round trip.

**P11 listed differences under edits (10 cases).** These were `[a][^1]`, `H~2~O`, an unreferenced
footnote and anchors in tables. Rewrites kept them byte-exact (bold, heading, wrap in quote or list). The
"rendering-only" triage is correct: no save changed GitHub's reading.

**Escalation (levels 1–3).** Numbers were kept:
- with wide markers and a continuation line (`9.`/`10.`);
- with `)` delimiters;
- in a quote;
- in loose lists;
- with start 0 and a 9-digit start;
- when an item is inserted first.

Table style was kept at levels 1–2:
- with alignments;
- with escaped pipes;
- inside a list item.

Level 3 writes the default style, as documented. Every output read back equal to the expected tree. A
moved item keeps its old number (`1. 3. 2.`), which is cosmetic.

## 5. Shared state (BRIEF §4)

- **The builder's claims.** I compared the builder's `snap-start` snapshot with mine taken at the start
  of this review. These are identical:
  - MuiCache (217 values);
  - the PCA store (412);
  - `RegisteredApplications`, `FileExts`, `RecentDocs`, `ApplicationAssociationToasts`;
  - the Recent folder and `AutomaticDestinations`;
  - the whole `Shell\BagMRU` and `Shell\Bags` subtree (no `BagMRU\5\1\1\0\15`, no `Bags\1855`).

  The restore is confirmed relative to the builder's start snapshot. Whether that snapshot equalled the
  state before milestone 10's earliest `coldstart.ps1` run cannot be checked.
- **Review before → after** (`os-hkcu-snapshot.ps1`, full):
  - MuiCache 217 → 217 and PCA 412 → 412, both identical;
  - `RegisteredApplications`, `FileExts`, `RecentDocs`, toasts, Recent and `AutomaticDestinations`
    identical;
  - `Software\Classes` differs only in Windows' own `PCT`/`PTT` usage timestamps;
  - one other program's `customDestinations-ms` file changed. Neither is from MDEdit.
- **What I touched.**
  - One mistaken `python3` call hit the Windows App Installer alias stub once ("PythonRedirector" usage
    counter, as the builder also noted). It was not reverted: it is Windows' own counter.
  - I deleted my runner's leftover `%TEMP%\mdedit-driver-RgPvnL` (test cases only).
  - I created and removed a git worktree and its target folder in the scratchpad.
  - No real clipboard, input language, theme, display, default apps, real MDEdit names,
    `SHAddToRecentDocs`, printers or real MDEdit folders were used. The release exe ran only from
    `%TEMP%\mdedit-coldstart-*` copies with `LOCALAPPDATA` redirected. A copy never matches a
    registration, so `recent_document` stays off. `%LOCALAPPDATA%\MDEdit` still holds only `WebView2`.
    `%APPDATA%\MDEdit` does not exist.
  - No process left running. An unrelated process was not touched.

## 6. Requirement coverage

| Requirement | Status | Note |
|---|---|---|
| F-10 open 500 KB < 2 s | met (warm), tight for tables | reproduced 1,417 ms for prose; first start of a copy ~2.0–2.8 s |
| F-10 typing p95 < 50 ms | **partly met** | prose and tables pass marginally; one-paragraph formatted misses; one-paragraph raw missed in the rerun (F1) |
| F-10 > 2 MB raw | met as B19 (2 MiB) | F10 |
| NF-1 cold start < 1.5 s | met for warm process starts | OS-cold not measured; first start misses (F2) |
| NF-2 < 30 MB | met | 19.9 MiB |
| NF-3 security | met | 40 vectors; image protocol: ADS and device names refused (tests checked) |
| NF-4 atomic save | met (automated) | power loss and full disk not on the checklist (F7) |
| NF-5 accessibility | met for the automatable part | axe 0 non-allowed (F6 caveats); keyboard 50; emulated contrast 22; Narrator and a real contrast theme are manual |
| NF-6 testing | met | gates green; fuzz triage missing kind E (F4) |
| NF-7 | met | unsigned, documented |

## 7. Open decisions and RC blockers

The report's open list is complete for product decisions:
- the formatted-view threshold;
- the first start;
- the M9 repair bar;
- fuzz kind B;
- P-16 seed 1823;
- git history holding the user name.

Add **fuzz kind E** (F4), and the robustness of the typing figures (F1) as input to the threshold
decision: the raw view is not clearly under 50 ms for a 500 KB single paragraph on this PC.

The git-history item is not a code blocker, but it should be decided before the repository is shared.

Nothing found is a data-loss blocker. Every non-byte-exact save I could produce came with a fidelity
warning.

## 8. Not verified

- run, run5–run9 and `all.mjs` were not rerun (memory budget).
- `tauri:build` was not rerun, and the RC was not rebuilt to compare bundles (it would overwrite the
  exe).
- An OS-cold start after a reboot.
- A real contrast theme, Narrator, physical keys and anything else on the manual checklist.
- Whether `prose-500k.md` reaches the long-print threshold (step 74).
- The PCA and MuiCache state before milestone 10's earliest `coldstart.ps1` run.
