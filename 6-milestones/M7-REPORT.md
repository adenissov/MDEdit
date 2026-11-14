# Milestone 7 report — editing features

Date: 2026-11-14. Base: commit 9624fbc (with the coordinator's 7769755 on top). Brief:
`6-milestones/BRIEF.md`. ARCHITECTURE §16 row 7: tables, images (protocol, paste, drop, dialogs,
remote block), math, diagram, HTML, front-matter and definition editors, input rules, paste
conversion, clipboard as Markdown, footnotes, alerts. **Ends with:** a document using every feature
of §4 of the requirements can be written from scratch in formatted view and reads correctly on GitHub.

*Status: in progress (this file is kept current as the work goes on).*

## Progress

- `4101749` Rust: image protocol, image commands, copy as Markdown, `parse_fragment`, settings.
- `452d5b2` UI: node views, Insert commands and dialogs, typing rules, paste and copy, images,
  table navigation, list numbers after splits; property tests P-15 and P-16.
- Next: end-to-end suite `run7.mjs` (the feature document, rendered with a GitHub-compatible
  renderer), images and security checks, paste and copy, nested editors, sequences.

## Findings so far (for the report's final sections)

- P-16 found that ProseMirror's list split gave the second part of an ordered list the first part's
  `start`, so the formatted view showed numbers the file does not have; fixed in `commands.ts`
  (`keepSplitStarts`). One case in 600 (seed 1935, `MDEDIT_PROP_RUNS=600`) still differs by one.
- P-16 found that an escalated save (guard levels 2–3) rewrites the whole top-level block and
  renumbers untouched ordered items (B3 must) — a core limitation; counted by the test.
- P-15: a table the guard writes again in its defensive form takes the default style (outer pipes,
  padding); pulldown-cmark ends a table at a row of empty cells (` | `) where GFM goes on.
