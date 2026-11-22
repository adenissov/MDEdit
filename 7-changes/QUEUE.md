# Queue

The working order of the items in this folder. The coordinator proposes it; the user decides it.
How it works: `README.md`. Last changed 2026-11-22.

## Now

The batch in work. One at a time.

*(nothing)*

## Hotfix

`security` and `data-loss` items. They go ahead of everything else, one at a time.

*(nothing)*

## Next

In order. The next batch is taken from the top.

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [CR-001](CR-001.md) | change request | wish | Small | Every build can be told apart (commit ID in Help > About, a new version per release build) |
| 2 | [CR-002](CR-002.md) | change request | wish | Small | App icons regenerated from the new logo picture |
| 3 | [BUG-001](BUG-001.md) | bug | major | Small | Find Next does not scroll to the next match (formatted view, focus in the find bar) |
| 4 | [BUG-003](BUG-003.md) | bug | minor | Small | Save scrolls the page down (File > Save after scrolling away from the caret) |

## New, not yet triaged

| Item | Kind | Severity | Lane | Title | Open point |
|---|---|---|---|---|---|
| [BUG-004](BUG-004.md) | bug | major | Small | Double-click on a .md file while another file is open: sometimes it does not open | Reopened by the user 2026-11-22; to reproduce |
| [CR-003](CR-003.md) | change request | wish | Small | A Save button with a diskette icon | Toolbar button or menu icon; changes UI-2 |

## Triaged, waiting for the user's decision

| Item | Kind | Severity | Lane | Title | Open point |
|---|---|---|---|---|---|
| [BUG-002](BUG-002.md) | bug | data-loss | Feature | A UTF-8 file with a few Windows-1252 bytes opens as Windows-1252 | A normal save keeps every byte; "Save as UTF-8" on such a file garbles every correct character for good. Which option, and Hotfix or with the next batch |

## Later

Deferred items, each with what would bring it back.

*(nothing)*

## Done

| Item | Title | Build | Verified |
|---|---|---|---|

## Rejected

*(nothing)*
