# Queue

The working order of the items in this folder. The coordinator proposes it; the user decides it.
How it works: `README.md`. Last changed 2026-12-31.

## Now

The batch in work. One at a time.

*(nothing; the preparation for GitHub is next, then M21)*

## Fixed, waiting for the user's check

**M22**, built 2026-12-31 as 0.1.0-rc.16 (`6-milestones/M22-REPORT.md`); manual checklist section AC:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [CR-016](CR-016.md) | change request | wish | Small | The syntax colours of VS Code's classic light and dark themes; YAML values coloured |

**M20**, a hotfix, built 2026-12-31 as 0.1.0-rc.15 (`6-milestones/M20-REPORT.md`); manual checklist section AB:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [BUG-019](BUG-019.md) | bug | security | Hotfix | New advisories for dependencies of rc.14 (ammonia 4.2.5; zbus and zvariant; ws, parse5 and other test tools) |
| 2 | [BUG-020](BUG-020.md) | bug | minor | Small | An export leaves out a picture that raw HTML names by a full Windows path (C:/…) |

**M19**, built 2026-12-30 as 0.1.0-rc.14 (`6-milestones/M19-REPORT.md`); manual checklist section AA:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [BUG-012](BUG-012.md) | bug | major | Small | Pasted HTML marked as MDEdit's own can carry attributes of any type; a crafted one makes every save and recovery checkpoint fail |
| 2 | [BUG-010](BUG-010.md) | bug | minor | Small | The navigation guard checks the host but not the scheme |
| 3 | [CR-011](CR-011.md) | change request | wish | Feature | A light-grey left-edge line and grey line numbers in the raw view |
| 4 | [BUG-013](BUG-013.md) | bug | data-loss | Hotfix | Copying text that contains data-src=" or data-href=" and pasting it inside MDEdit changes the text (from the M19 review) |
| 5 | [CR-013](CR-013.md) | change request | wish | Small | The raw view's edge line stands close to the text |
| 6 | [BUG-018](BUG-018.md) | bug | major | Small | The raw view's caret is black on near-black in the dark theme (from the review of CR-013) |

**M18**, a hotfix, built 2026-12-12 as 0.1.0-rc.13 (`6-milestones/M18-REPORT.md`); manual checklist section Z:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [BUG-011](BUG-011.md) | bug | security | Hotfix | New advisories for two dependencies of rc.12 (serde_json 1.0.154, DOMPurify 3.4.17) |

**M17**, a hotfix, built 2026-12-08 as 0.1.0-rc.12 (`6-milestones/M17-REPORT.md`); manual checklist section Y:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [BUG-009](BUG-009.md) | bug | security | Hotfix | Two Rust dependencies have published advisories (url 2.5.8, cookie 0.18.2) |

**M16**, built 2026-11-25 as 0.1.0-rc.10, then 0.1.0-rc.11 (PDF and print as the view shows the sections); manual checklist section X:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [CR-010](CR-010.md) | change request | wish | Small | The app icon from the user's third logo |
| 2 | [BUG-008](BUG-008.md) | bug | minor | Small | Decision B: PDF and print show every `<details>` section open |

**M15**, built 2026-11-25 as 0.1.0-rc.9 (`6-milestones/M15-REPORT.md`); manual checklist section W:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [BUG-008](BUG-008.md) | bug | minor | Small | A <details> block in the formatted view shows its closing </details> tag, and does not fold (M15: fold like GitHub) |

**M14**, built 2026-11-24 as 0.1.0-rc.8 (`6-milestones/M14-REPORT.md`); manual checklist section V:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [CR-009](CR-009.md) | change request | wish | Small | Syntax colours for Markdown, JSON, YAML, SQL, JavaScript, XML, Python and Rust, chosen by file type or a clear sign of the language |
| 2 | [BUG-007](BUG-007.md) | bug | minor | Small | Shift+F3 with the caret inside a match selects that match instead of the previous one |

**M13**, built 2026-11-24 as 0.1.0-rc.7 (`6-milestones/M13-REPORT.md`); manual checklist section U:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [CR-007](CR-007.md) | change request | wish | Small | Find starts at the caret (where you clicked), not at the top; at the end it goes on from the top |
| 2 | [CR-008](CR-008.md) | change request | wish | Small | The selection ends where each line's text ends (trailing spaces and tabs included), not at the right edge |

**CR-006**, built 2026-11-23 as 0.1.0-rc.6 (first in rc.5); manual checklist S2:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [CR-006](CR-006.md) | change request | wish | Small | A new app icon from the user's second logo (a page with M and a down arrow) |

**M12**, built 2026-11-23 as 0.1.0-rc.4 (`6-milestones/M12-REPORT.md`); manual checklist section T:

| # | Item | Kind | Severity | Lane | Title |
|---|---|---|---|---|---|
| 1 | [BUG-004](BUG-004.md) | bug | major | Small | Double-click on a .md file while another file is open: sometimes it does not open (reproduce first) |
| 2 | [BUG-006](BUG-006.md) | bug | minor | Small | The stray-bytes info bar keeps an old count after a save that changes it |
| 3 | [CR-005](CR-005.md) | change request | wish | Small | Help > About names the author |
| 4 | [CR-004](CR-004.md) | change request | wish | Feature | The starting view depends on the file type (.md and .markdown formatted, other files raw); contract v1.6 B19 |

**M11**, built 2026-11-23 as 0.1.0-rc.3 (`6-milestones/M11-REPORT.md`); manual checklist section S:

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

**First, after M20 and before M21: preparing development on GitHub** (user, 2026-12-30). Process work, no change
to the program and no build of its own:

| # | Step | Done when |
|---|---|---|
| 1 | The working rules in a `CLAUDE.md` in the repository, without private details | A session that has only the repository knows the rules, the lanes and the gates |
| 2 | A place for the hidden (holdout) cases outside this public repository, which the coding agent cannot read; proposed: a private repository | The cases run from there (a private repository: user, 2026-12-30) |
| 3 | A trial of the end-to-end suites on GitHub's Windows runners | Each suite has a result there, repeated enough to tell whether it is reliable, compared with the results on the PC |

Then the user decides where M21 is developed: on GitHub only if step 3 shows that the window tests work there.

**M21:**

| Item | Kind | Severity | Lane | Title | Batch |
|---|---|---|---|---|---|
| [BUG-015](BUG-015.md) | bug | minor | Small | A small Markdown file with a very wide table takes about 10 seconds to open | M21 (approved 2026-12-30) |
| [CR-014](CR-014.md) | change request | wish | Feature | Paste cells from Excel: keep the formatting Markdown can hold, and four faults of pasted tables | M21 (approved 2026-12-30) |
| [CR-015](CR-015.md) | change request | wish | Feature | Paste tab-separated text (query results from SQL Server Management Studio) as a table; Paste as Table | M21 (approved 2026-12-30) |
| [CR-012](CR-012.md) | change request | wish | Feature | Copy depends on the view: raw copies the source; formatted copies the Word export's look (Word, Outlook, Excel) and plain text without Markdown marks | M21, after the hotfix M20 (approved 2026-12-12: CMD-10 v0.18 and points 1–6) |

## New, not yet triaged

| Item | Kind | Severity | Lane | Title | Open point |
|---|---|---|---|---|---|

## Triaged, waiting for the user's decision

| Item | Kind | Severity | Lane | Title | Open point |
|---|---|---|---|---|---|
| [BUG-021](BUG-021.md) | bug | minor | Small | A paste test fails now and then on a slow PC, because its time limit is tight | Which batch; suggested: M21 |
| [BUG-022](BUG-022.md) | bug | minor | Small | An export ignores the picture choice of a `<picture>` that stands outside an HTML block | Which batch |
| [BUG-023](BUG-023.md) | bug | minor | Small | Exporting a document with very deeply nested HTML takes minutes | Which batch |
| [BUG-024](BUG-024.md) | bug | minor | Small | A YAML line with about 2,000 nested list marks loses the raw view's colours | Which batch |
| [BUG-025](BUG-025.md) | bug | major | Small | Typing takes up to about 1 s per key in a coloured line of nearly 10,000 characters with many short values | Which batch; suggested: M21 |
| [BUG-014](BUG-014.md) | bug | minor | Small | A list nested about 60 levels deep with Tab cannot be saved, and has no recovery copy | Which batch |
| [BUG-016](BUG-016.md) | bug | minor | Small | HTML with embedded or local pictures, if dropped into the document, would save placeholder links without the pictures | Which batch |
| [BUG-017](BUG-017.md) | bug | minor | Small | A paste that loses its layout or formatting because of the size limits says nothing | Which batch |

## Later

Deferred items, each with what would bring it back.

*(nothing)*

## Done

| Item | Title | Build | Verified |
|---|---|---|---|

## Rejected

*(nothing)*
