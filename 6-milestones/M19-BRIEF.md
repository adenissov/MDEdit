# Milestone brief — M19: pasted attributes, the navigation guard, the raw view's left edge

M19 follows `6-milestones/BRIEF.md` and the rules added in `6-milestones/M11-BRIEF.md` §3 and
`6-milestones/M13-BRIEF.md` §3. Where they differ, this brief wins.

## 1. What changed since M18

- Requirements are **v0.16**: V-2 (CR-011). The test contract is unchanged (v1.6).
- The version is `0.1.0-rc.13`. The last code commit sets `0.1.0-rc.14` in the six files that
  `58b712b` changed. The coordinator makes the release build.

## 2. Roles, one after the other

| Role | Works on | Does not see |
|---|---|---|
| Test author | the e2e checks of CR-011, from V-2 and CR-011's points only | the app's code (`mdedit/ui/src`, `mdedit/src-tauri`, `mdedit/crates`) |
| Coder | the three items, in the order of §3 | the withheld checks |
| Reviewer | everything; a security pass on BUG-012 and BUG-010 | – |

The test author writes `mdedit/e2e/run16.mjs` (listed in `all.mjs`; helpers in `changes16.mjs` if
useful), and a second, withheld set of checks that stays outside the repository until the review.
They may read `mdedit/e2e/` and CodeMirror's public documentation. The coordinator hands the
withheld set to the reviewer, who runs it and then commits it.

## 3. The items, in this order

Each item: a failing test first; at least one commit per item.

1. **BUG-012** (`7-changes/BUG-012.md`; NF-3, F-2, F-11). The mark `data-mdedit` can be forged by any
   page, so pasted attributes are untrusted.
   - **Acceptance:** no paste can make a save or a recovery checkpoint fail, whatever is in
     `data-md`. The two payloads in the item are examples, not the whole test.
   - `attrsOf` learns the node type and keeps only the attributes that type defines, each only if it
     has the expected type; otherwise the attribute's default. Read how Rust deserializes each
     attribute: a value of the right type but outside the expected set or range must not fail the
     save either (for example `form`, `kind`, `width`, `level`).
   - Check the other parse rules that read pasted attributes (`data-label`, `data-href`, `start`,
     `data-lang`) for the same gap.
   - A genuine copy from MDEdit still pastes back as the same nodes.
   - Tests: unit tests for each node type with an own rule: wrong type, unknown attribute, deep
     nesting, the RawValue key, a prototype key (`__proto__`), out-of-set values. An e2e check that
     pastes such HTML, saves, and sees both the file and the recovery copy written. Paste through the
     harness's own paste event (`e2e/features.mjs`), never the system clipboard.
2. **BUG-010** (`7-changes/BUG-010.md`; NF-3). `may_navigate` allows only the app's own origin.
   - Read first, in the Tauri sources of the locked version, which scheme and host the app is
     served from on Windows with this `tauri.conf.json`, and which other navigations pass through the
     guard at start (for example `about:blank`). A wrong guess gives an empty window.
   - Unit tests for each form in the item, for user info and ports in the URL, and for the app's own
     URLs. The dev server stays allowed in debug builds only, by scheme, host and port.
   - Point 2 (Tauri lets an unparseable URL through) is recorded as a known limit in the report. No
     webview-side block in M19, and nobody reports anything upstream.
3. **CR-011** (`7-changes/CR-011.md`; V-2 v0.16).
   - **The line is at the text, at every window width.** Today the text column is centred and at most
     980 px wide, while CodeMirror's gutter sits at the scroller's left edge; in a wide window they
     would be far apart. Line and numbers move with the text column. Check 700, 1280 and 2560 px, with
     and without word wrap, and with a long line scrolled sideways (text must not show through the
     numbers).
   - The line runs the full height of the pane, also below the end of a short document, and stays
     when the numbers are off, so it does not depend on the `gutter` compartment alone.
   - One new colour variable for both line and numbers, per theme. Light grey as asked, but the
     numbers must be readable; start from `#afb8c1` (light) and `#484f58` (dark), look at
     screenshots, and report the contrast ratios. In forced colours use system colours; test by
     CDP emulation only.
   - No highlight on the current line's number.
   - **Default on**, in every place that holds it (`commands/settings.rs`, `cm/view.ts`,
     `app/editor.ts`). The stored value wins; a missing one means on. Rust unit tests: nothing
     stored, `false` stored, `true` stored, only `wordWrap` stored. The settings file holds only what
     the user changed; confirm it, and that no older build wrote `lineNumbers: false` unasked.
   - Numbers are not part of the text: not selected, copied or found, and not read by a screen
     reader for each line.
   - Existing raw-view checks now run with a gutter. The changes of expected results that V-2 v0.16
     causes are approved (the default, and the settings walks that toggle it). List each one in the
     report. Do not switch the numbers off in a test just to keep an old expectation.
   - Performance: opening and scrolling the large M10 documents in raw view, before and after.
   - Update `ARCHITECTURE.md` where it says the numbers are optional or off (marked with the
     milestone), and `mdedit/README.md` if it mentions them.

## 4. Gates

BRIEF.md §3, plus the e2e suites the items touch: at least `run6`, `run7`, `run10`, `run13`,
`run14` and `run16` (`node e2e/build.mjs`, then `node e2e/all.mjs --only <suite>`), one at a time.
The coordinator runs the rest after the review.

## 5. Rules

As M13-BRIEF §3. In short, and changed since M18:
- Commits by `MDEdit <noreply@mdedit.invalid>` with `TZ=UTC`, ending with the single line
  `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. No session links.
- No clock times, paths, account or machine names, or emails in anything committed. UTC dates.
- Stage by path; the coder never stages `3-tests/`, `7-changes/` or `1-requirements/`. Never push.
- Never change this computer's theme, registry, input language, clipboard or file associations.
- One heavy job at a time (8 GB). Report a run killed for low memory instead of retrying it.
- Do not stop an MDEdit you did not start. If a build cannot overwrite the exe, report it.
- No new dependency and no version change of one.

## 6. Output

`6-milestones/M19-REPORT.md`, in the form of BRIEF.md §7: one section per item, the list of changed
expected results, decisions made, known gaps, gates.

## 7. Review (a separate agent)

- Runs the withheld checks and the changed suites, and looks at the raw view in the real app
  (light, dark, emulated forced colours; narrow and wide).
- **Security pass:** tries to break a save or a checkpoint with pasted HTML of their own making;
  tries to get past the navigation guard; reads the attribute checks against the Rust side.
- Checks the list of changed expected results against V-2, and that `rc.14` is set everywhere.
- Appends findings by severity and a verdict to the report. Findings of `major` and above are fixed
  before the release build.
