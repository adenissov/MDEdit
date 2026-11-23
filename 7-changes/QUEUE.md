# Queue

The working order of the items in this folder. The coordinator proposes it; the user decides it.
How it works: `README.md`. Last changed 2026-11-22.

## Now

The batch in work. One at a time.

**M11** (started 2026-11-22; brief `6-milestones/M11-BRIEF.md`). **Built 2026-11-23 as 0.1.0-rc.3**; every item is `fixed` and waits for the user's check (manual checklist section S):

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [CR-001](CR-001.md) | change request | wish | Small | Every build can be told apart (commit ID in Help > About, a new version per release build) |
| 1a | [BUG-005](BUG-005.md) | bug | security | Small | The release exe holds the build account's folder path (with CR-001) |
| 2 | [CR-002](CR-002.md) | change request | wish | Small | App icons regenerated from the new logo picture |
| 3 | [BUG-001](BUG-001.md) | bug | major | Small | Find Next does not scroll to the next match (formatted view, focus in the find bar) |
| 4 | [BUG-003](BUG-003.md) | bug | minor | Small | Save scrolls the page down (File > Save after scrolling away from the caret) |
| 5 | [CR-003](CR-003.md) | change request | wish | Small | Save button with a diskette icon (greyed out when nothing to save); icons in the menus |
| 6 | [BUG-002](BUG-002.md) | bug | data-loss | Feature | A UTF-8 file with a few Windows-1252 bytes; "Save as UTF-8" garbles it (decided: open as UTF-8, info bar, Convert to UTF-8; contract B9a) |

## Hotfix

`security` and `data-loss` items. They go ahead of everything else, one at a time.

*(nothing)*

## Next

In order. The next batch is taken from the top.

**M12:**

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [CR-004](CR-004.md) | change request | wish | Feature | The starting view depends on the file type (.md and .markdown formatted, other files raw); the two test changes approved |

## New, not yet triaged

| Item | Kind | Severity | Lane | Title | Open point |
|---|---|---|---|---|---|
| [BUG-006](BUG-006.md) | bug | minor | Small | The stray-bytes info bar keeps an old count after a save that changes it | Found by the M11 re-review; to reproduce |
| [BUG-004](BUG-004.md) | bug | major | Small | Double-click on a .md file while another file is open: sometimes it does not open | Reopened by the user 2026-11-22; to reproduce |

## Triaged, waiting for the user's decision

*(nothing)*

## Later

Deferred items, each with what would bring it back.

*(nothing)*

## Done

| Item | Title | Build | Verified |
|---|---|---|---|

## Rejected

*(nothing)*
