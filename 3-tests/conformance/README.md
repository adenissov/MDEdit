# MDEdit document core — conformance test set

Stance: **conformance**. The cases walk the in-scope requirements and the decided behaviours B1–B21 of `3-tests/TEST-CONTRACT.md`, cover every Markdown construct of requirements §4, and every editing and insert command of §5.1 and §5.2 whose written form is in scope. Inputs are taken from the CommonMark 0.31.2 and GFM specification examples and from realistic documents (README, meeting notes, manuals).

## Contents

| Path | Content |
|---|---|
| `cases/<area>.json` | 250 cases in 16 files, IDs `C-<AREA>-NNN`. |
| `fixtures/` | 12 exact-byte inputs: UTF-8 BOM, UTF-16 LE/BE with and without BOM, windows-1252, windows-1251, an invalid-UTF-8 file for code page 65001, a lossy UTF-8 file, and two large files (1,900,000 and 2,200,000 bytes). Case files reference them as `../fixtures/<name>` (paths are relative to the case file's folder, contract §4). |
| `PROPERTIES.md` | 14 property-based tests (P-CONF-01 … P-CONF-14). |

| Area | Cases | Area | Cases |
|---|---|---|---|
| OPEN | 19 | ALERT | 10 |
| ID | 17 | HTML | 14 |
| INL | 23 | EOL | 12 |
| BLK | 17 | ENC | 18 |
| LIST | 18 | ESC | 13 |
| TBL | 14 | STYLE | 19 |
| LINK | 17 | VIEW | 10 |
| SRC | 20 | TAIL | 9 |

### How the expectations are built

- `bytes_equal_input` (must) for every unedited save and every edit-plus-undo (B1).
- `bytes` only where one output is correct: as **should** where B4 fixes the result, or where the B10 defaults fix it; as **must** only for raw-view edits, `convert_eol` and Save As without edits, where nothing else is allowed to change.
- `unchanged_except` (must) with the B2 range: the edited top-level block plus its separating blank lines. Narrower ranges for B3 (siblings inside a container) are **should**. For source blocks (B18) the range is the changed line and is **must**, because B18 states it as decided.
- `equivalent_to` (must) for meaning; `contains` / `not_contains` / `matches` for the style rule a case is about (B10–B13, B16, B17).

## Coverage

In-scope requirement IDs are those of contract §1. The §4 constructs and the §5.1/§5.2 commands have no requirement IDs; cases that check them cite F-5 (round trip), F-6 (style of written content) or the MD-/IMG- ID, and the matrices below map them.

| Requirement | Cases | Case IDs |
|---|---|---|
| F-1 | 2 | C-OPEN-004, C-OPEN-005 |
| F-3 | 21 | C-ENC-001, C-ENC-002, C-ENC-003, C-ENC-004, C-ENC-005, C-ENC-006, C-ENC-007, C-ENC-008, C-ENC-009, C-ENC-010, C-ENC-011, C-ENC-012, C-ENC-013, C-ENC-014, C-ENC-015, C-ENC-016, C-ENC-017, C-ENC-018, C-EOL-012, C-ID-017, C-OPEN-001 |
| F-4 | 22 | C-BLK-009, C-ENC-003, C-EOL-001, C-EOL-002, C-EOL-003, C-EOL-004, C-EOL-005, C-EOL-006, C-EOL-007, C-EOL-008, C-EOL-009, C-EOL-010, C-EOL-011, C-EOL-012, C-ID-002, C-ID-011, C-OPEN-001, C-OPEN-002, C-OPEN-003, C-SRC-020, C-TAIL-003, C-VIEW-007 |
| F-5 | 143 | C-ALERT-001, C-ALERT-002, C-ALERT-006, C-ALERT-009, C-ALERT-010, C-BLK-001, C-BLK-002, C-BLK-004, C-BLK-005, C-BLK-006, C-BLK-007, C-BLK-010, C-BLK-011, C-BLK-012, C-BLK-013, C-BLK-014, C-BLK-015, C-BLK-016, C-BLK-017, C-ENC-001, C-ENC-003, C-ENC-006, C-ENC-010, C-ENC-016, C-ENC-018, C-EOL-007, C-ESC-005, C-ESC-006, C-ESC-007, C-ESC-008, C-ESC-009, C-ESC-010, C-ESC-011, C-ESC-012, C-HTML-003, C-HTML-004, C-ID-001, C-ID-002, C-ID-003, C-ID-004, C-ID-005, C-ID-006, C-ID-007, C-ID-008, C-ID-009, C-ID-010, C-ID-011, C-ID-012, C-ID-013, C-ID-014, C-ID-015, C-ID-016, C-ID-017, C-INL-001, C-INL-002, C-INL-003, C-INL-004, C-INL-005, C-INL-006, C-INL-007, C-INL-008, C-INL-009, C-INL-010, C-INL-011, C-INL-014, C-INL-018, C-INL-019, C-INL-020, C-INL-021, C-INL-022, C-INL-023, C-LINK-003, C-LINK-004, C-LINK-005, C-LINK-006, C-LINK-007, C-LINK-008, C-LINK-009, C-LINK-010, C-LINK-015, C-LINK-016, C-LINK-017, C-LIST-001, C-LIST-005, C-LIST-007, C-LIST-008, C-LIST-012, C-LIST-013, C-LIST-014, C-LIST-015, C-LIST-016, C-LIST-018, C-OPEN-006, C-OPEN-013, C-OPEN-014, C-OPEN-015, C-OPEN-016, C-OPEN-017, C-OPEN-018, C-SRC-001, C-SRC-002, C-SRC-003, C-SRC-004, C-SRC-005, C-SRC-006, C-SRC-007, C-SRC-008, C-SRC-009, C-SRC-010, C-SRC-013, C-SRC-015, C-SRC-016, C-SRC-018, C-SRC-019, C-SRC-020, C-STYLE-018, C-STYLE-019, C-TAIL-001, C-TAIL-002, C-TAIL-003, C-TAIL-004, C-TAIL-005, C-TAIL-006, C-TAIL-007, C-TAIL-008, C-TAIL-009, C-TBL-001, C-TBL-002, C-TBL-003, C-TBL-004, C-TBL-005, C-TBL-006, C-TBL-007, C-TBL-008, C-TBL-009, C-TBL-013, C-TBL-014, C-VIEW-001, C-VIEW-002, C-VIEW-005, C-VIEW-006, C-VIEW-008, C-VIEW-010 |
| F-6 | 52 | C-BLK-003, C-BLK-008, C-BLK-009, C-HTML-001, C-HTML-002, C-HTML-005, C-HTML-006, C-INL-012, C-INL-013, C-INL-015, C-INL-016, C-INL-017, C-LINK-001, C-LINK-002, C-LINK-003, C-LINK-004, C-LINK-011, C-LINK-012, C-LINK-013, C-LINK-014, C-LIST-002, C-LIST-003, C-LIST-004, C-LIST-006, C-LIST-009, C-LIST-010, C-LIST-011, C-LIST-017, C-SRC-008, C-STYLE-001, C-STYLE-002, C-STYLE-003, C-STYLE-004, C-STYLE-005, C-STYLE-006, C-STYLE-007, C-STYLE-008, C-STYLE-009, C-STYLE-010, C-STYLE-011, C-STYLE-012, C-STYLE-013, C-STYLE-014, C-STYLE-015, C-STYLE-016, C-STYLE-017, C-STYLE-018, C-STYLE-019, C-TBL-002, C-TBL-010, C-TBL-011, C-TBL-012 |
| F-10 | 3 | C-OPEN-018, C-OPEN-019, C-VIEW-008 |
| MD-1 | 6 | C-ID-006, C-INL-019, C-OPEN-011, C-SRC-009, C-SRC-011, C-SRC-012 |
| MD-2 | 4 | C-ID-006, C-OPEN-011, C-SRC-013, C-SRC-014 |
| MD-3 | 9 | C-BLK-015, C-EOL-008, C-ID-007, C-OPEN-006, C-OPEN-007, C-OPEN-008, C-OPEN-009, C-SRC-016, C-SRC-017 |
| MD-4 | 9 | C-BLK-014, C-HTML-001, C-HTML-003, C-HTML-004, C-ID-005, C-INL-020, C-OPEN-006, C-OPEN-012, C-SRC-015 |
| MD-5 | 14 | C-ALERT-008, C-ESC-001, C-ESC-002, C-ESC-003, C-ESC-004, C-ESC-005, C-ESC-006, C-ESC-007, C-ESC-008, C-ESC-009, C-ESC-013, C-ID-009, C-SRC-019, C-TBL-003 |
| MD-6 | 6 | C-ID-006, C-INL-019, C-OPEN-011, C-SRC-010, C-SRC-011, C-SRC-012 |
| MD-7 | 11 | C-ALERT-001, C-ALERT-002, C-ALERT-003, C-ALERT-004, C-ALERT-005, C-ALERT-006, C-ALERT-007, C-ALERT-008, C-ALERT-009, C-ALERT-010, C-OPEN-010 |
| IMG-4 | 4 | C-HTML-007, C-HTML-008, C-HTML-009, C-HTML-014 |
| IMG-5 | 6 | C-HTML-009, C-HTML-010, C-HTML-011, C-HTML-012, C-HTML-013, C-HTML-014 |
| V-1 | 3 | C-OPEN-001, C-OPEN-018, C-OPEN-019 |
| V-2 | 3 | C-VIEW-001, C-VIEW-007, C-VIEW-008 |
| V-3 | 1 | C-VIEW-001 |
| V-5 | 7 | C-VIEW-002, C-VIEW-003, C-VIEW-004, C-VIEW-005, C-VIEW-006, C-VIEW-009, C-VIEW-010 |

| Behaviour | Cases | Case IDs |
|---|---|---|
| B1 | 29 | C-ALERT-001, C-ENC-001, C-ENC-003, C-ENC-006, C-ENC-010, C-ENC-016, C-ENC-018, C-ID-001, C-ID-002, C-ID-003, C-ID-004, C-ID-005, C-ID-006, C-ID-007, C-ID-008, C-ID-009, C-ID-010, C-ID-011, C-ID-012, C-ID-013, C-ID-014, C-ID-015, C-ID-016, C-ID-017, C-OPEN-018, C-TAIL-006, C-VIEW-005, C-VIEW-006, C-VIEW-010 |
| B2 | 56 | C-ALERT-002, C-ALERT-005, C-ALERT-006, C-ALERT-010, C-BLK-001, C-BLK-002, C-BLK-003, C-BLK-007, C-BLK-008, C-BLK-010, C-BLK-011, C-BLK-012, C-BLK-014, C-BLK-015, C-BLK-016, C-BLK-017, C-EOL-008, C-INL-001, C-INL-002, C-INL-003, C-INL-004, C-INL-005, C-INL-006, C-INL-007, C-INL-008, C-INL-009, C-INL-010, C-INL-011, C-INL-012, C-INL-014, C-INL-019, C-INL-020, C-INL-021, C-INL-022, C-INL-023, C-LINK-006, C-LINK-007, C-LINK-008, C-LINK-011, C-LINK-013, C-LINK-015, C-LINK-016, C-LIST-013, C-LIST-018, C-SRC-012, C-TAIL-008, C-TBL-001, C-TBL-004, C-TBL-005, C-TBL-006, C-TBL-007, C-TBL-008, C-TBL-009, C-TBL-013, C-VIEW-002, C-VIEW-008 |
| B3 | 11 | C-ALERT-003, C-ALERT-009, C-BLK-012, C-BLK-013, C-LINK-017, C-LIST-001, C-LIST-008, C-LIST-014, C-LIST-015, C-LIST-016, C-TBL-004 |
| B4 | 45 | C-ALERT-002, C-ALERT-006, C-ALERT-007, C-ALERT-008, C-ALERT-009, C-BLK-001, C-BLK-002, C-BLK-013, C-BLK-015, C-ENC-002, C-ENC-004, C-ENC-005, C-ENC-007, C-ENC-008, C-ENC-009, C-EOL-007, C-ESC-010, C-ESC-011, C-HTML-003, C-INL-001, C-INL-002, C-INL-003, C-INL-004, C-INL-005, C-INL-006, C-INL-007, C-INL-008, C-INL-009, C-INL-010, C-INL-011, C-INL-019, C-INL-020, C-INL-023, C-LINK-003, C-LINK-010, C-LINK-017, C-LIST-001, C-LIST-014, C-LIST-015, C-LIST-016, C-TAIL-001, C-TAIL-004, C-TBL-001, C-TBL-002, C-TBL-014 |
| B5 | 21 | C-BLK-004, C-BLK-005, C-BLK-006, C-ESC-001, C-ESC-002, C-ESC-003, C-ESC-012, C-ESC-013, C-HTML-004, C-INL-014, C-INL-015, C-INL-016, C-INL-017, C-INL-018, C-INL-021, C-INL-022, C-LIST-007, C-LIST-012, C-STYLE-004, C-STYLE-018, C-STYLE-019 |
| B6 | 3 | C-HTML-012, C-LINK-002, C-SRC-008 |
| B7 | 21 | C-BLK-009, C-EOL-001, C-EOL-002, C-EOL-003, C-EOL-004, C-EOL-005, C-EOL-006, C-EOL-007, C-EOL-008, C-EOL-009, C-EOL-010, C-EOL-011, C-EOL-012, C-ID-011, C-OPEN-001, C-OPEN-002, C-OPEN-003, C-SRC-020, C-TAIL-002, C-TAIL-003, C-VIEW-007 |
| B8 | 12 | C-EOL-010, C-ID-010, C-ID-011, C-TAIL-001, C-TAIL-002, C-TAIL-003, C-TAIL-004, C-TAIL-005, C-TAIL-006, C-TAIL-007, C-TAIL-008, C-TAIL-009 |
| B9 | 19 | C-ENC-001, C-ENC-002, C-ENC-003, C-ENC-004, C-ENC-005, C-ENC-006, C-ENC-007, C-ENC-008, C-ENC-009, C-ENC-010, C-ENC-011, C-ENC-012, C-ENC-013, C-ENC-014, C-ENC-015, C-ENC-016, C-ENC-017, C-ENC-018, C-OPEN-001 |
| B10 | 35 | C-BLK-003, C-BLK-008, C-BLK-009, C-INL-012, C-INL-013, C-INL-017, C-LIST-002, C-LIST-003, C-LIST-004, C-LIST-005, C-LIST-006, C-LIST-009, C-LIST-010, C-LIST-011, C-LIST-017, C-SRC-008, C-SRC-014, C-STYLE-001, C-STYLE-002, C-STYLE-004, C-STYLE-005, C-STYLE-006, C-STYLE-007, C-STYLE-008, C-STYLE-009, C-STYLE-010, C-STYLE-011, C-STYLE-014, C-STYLE-015, C-STYLE-016, C-STYLE-017, C-STYLE-019, C-TBL-002, C-TBL-010, C-TBL-011 |
| B11 | 4 | C-STYLE-003, C-STYLE-012, C-STYLE-013, C-TBL-012 |
| B12 | 10 | C-LINK-001, C-LINK-002, C-LINK-003, C-LINK-004, C-LINK-005, C-LINK-006, C-LINK-008, C-LINK-009, C-LINK-011, C-SRC-018 |
| B13 | 12 | C-ESC-001, C-ESC-002, C-ESC-003, C-ESC-004, C-ESC-005, C-ESC-006, C-ESC-007, C-ESC-008, C-ESC-009, C-ESC-013, C-SRC-019, C-TBL-003 |
| B14 | 6 | C-ID-007, C-OPEN-006, C-OPEN-007, C-OPEN-008, C-OPEN-009, C-SRC-017 |
| B15 | 5 | C-ALERT-004, C-ALERT-005, C-ALERT-007, C-ALERT-008, C-OPEN-010 |
| B16 | 13 | C-HTML-001, C-HTML-002, C-HTML-003, C-HTML-004, C-HTML-005, C-HTML-006, C-HTML-007, C-HTML-008, C-HTML-009, C-HTML-010, C-HTML-011, C-HTML-013, C-HTML-014 |
| B17 | 5 | C-LINK-012, C-LINK-013, C-LINK-014, C-LINK-015, C-LINK-016 |
| B18 | 18 | C-BLK-014, C-LINK-009, C-OPEN-016, C-SRC-001, C-SRC-002, C-SRC-003, C-SRC-004, C-SRC-005, C-SRC-006, C-SRC-007, C-SRC-009, C-SRC-010, C-SRC-013, C-SRC-015, C-SRC-016, C-SRC-018, C-SRC-019, C-SRC-020 |
| B19 | 7 | C-OPEN-001, C-OPEN-018, C-OPEN-019, C-VIEW-001, C-VIEW-002, C-VIEW-006, C-VIEW-008 |
| B20 | 5 | C-VIEW-003, C-VIEW-004, C-VIEW-005, C-VIEW-009, C-VIEW-010 |
| B21 | 1 | C-OPEN-004 |

**Notes on thin or empty rows**

- **B6** (never refuse; fidelity warning): no case uses the `fidelity_warning` check. Under the contract's operations I could not find an input whose correct written form is impossible in Markdown without guessing how the editor model limits content (e.g. whether a hard break can exist inside an ATX heading at all). The cases tagged B6 (C-LINK-002, C-SRC-008, C-HTML-012) only check that a hard-to-express value is still written in a form that parses. See Q13 and Q16.
- **B21** (.txt parsed and saved like .md): C-OPEN-004 covers parsing; saving is the same code path as every other case, so no separate save case.
- **F-1**: `.md` is the default of every case; `.txt` and `.markdown` are covered by C-OPEN-004 and C-OPEN-005.
- **F-10**: only the raw-view threshold of B19 is in scope (performance is out of scope).
- **V-3**: only the toggle itself (`switch_view`) is in scope; V-4 (caret and scroll position) is out of scope.

### Constructs of requirements §4: unedited round trip, edit inside, edit next to

| Construct | Unedited round trip | Edit inside | Edit next to |
|---|---|---|---|
| ATX heading | C-ID-001 | C-INL-008, C-BLK-004 | C-BLK-007, C-INL-002 |
| Setext heading | C-ID-002, C-ID-016 | C-INL-009 | C-STYLE-007 |
| Paragraph | C-ID-001 | C-INL-001, C-INL-022 | C-BLK-010, C-BLK-011 |
| Soft line break | C-ID-001 | C-INL-001 | C-STYLE-018 |
| Hard break, backslash | C-ID-002 | C-INL-010 | C-STYLE-005 |
| Hard break, two spaces | C-ID-001, C-ID-003 | C-INL-001 | C-STYLE-006, C-STYLE-019 |
| Bold (`**`, `__`) | C-ID-001, C-ID-002 | C-INL-002, C-INL-003 | C-INL-012, C-INL-014, C-STYLE-002 |
| Italic (`*`, `_`) | C-ID-001, C-ID-002 | C-INL-003, C-INL-018 | C-INL-013, C-STYLE-001, C-STYLE-003 |
| Bold + italic | C-ID-001 | C-INL-004 | C-INL-017 |
| Inline code | C-ID-001 | C-INL-005 | C-INL-016 |
| Fenced code with language | C-ID-001 | C-SRC-001, C-SRC-007 | C-BLK-002, C-BLK-009 |
| Indented code | C-ID-016 | C-SRC-006, C-SRC-008 | C-BLK-017 |
| Blockquote | C-ID-003 | C-BLK-013, C-BLK-006 | C-BLK-005, C-ALERT-005 |
| Nested blockquote | C-ID-003 | C-INL-011 | C-ALERT-007 |
| Bullet list | C-ID-001, C-ID-002 | C-LIST-001, C-LIST-002 | C-BLK-016, C-LIST-018 |
| Ordered list | C-ID-001, C-ID-002 | C-LIST-003, C-LIST-004, C-LIST-013 | C-STYLE-013, C-STYLE-014 |
| Nested list | C-ID-001 | C-LIST-015, C-LIST-005, C-LIST-007 | C-LIST-016 |
| Thematic break | C-ID-001 | (has no content) | C-BLK-008, C-STYLE-009 |
| Inline link | C-ID-001 | C-INL-007, C-LINK-005 | C-LINK-001, C-LINK-007 |
| Reference link | C-ID-001 | C-LINK-003, C-LINK-004, C-LINK-006 | C-LINK-008, C-LINK-011 |
| Autolink `<…>` | C-ID-001 | none (see Q21) | C-LINK-010 |
| Image | C-ID-001, C-ID-005 | C-HTML-011, C-HTML-012 | C-HTML-007 |
| Backslash escapes | C-ID-008 | C-ESC-010 | C-ESC-005, C-ESC-006, C-ESC-007 |
| HTML entities | C-ID-008 | C-ESC-011 | C-ESC-012 |
| Raw HTML block | C-ID-005 | C-SRC-015 | C-BLK-014 |
| Inline HTML | C-ID-005 | C-HTML-003 | C-INL-020, C-HTML-004 |
| Table with alignment | C-ID-001, C-ID-004 | C-TBL-001 … C-TBL-012, C-TBL-014 | C-BLK-001 |
| Task list | C-ID-002 | C-LIST-008 | C-LIST-009, C-LIST-017 |
| Strikethrough | C-ID-001 | C-INL-006 | C-INL-015 |
| Extended autolink | C-ID-001 | none (see Q21) | C-INL-023, C-ESC-008 |
| Footnotes | C-ID-001 | C-LINK-017 | C-LINK-012 … C-LINK-016 |
| Inline math `$…$` | C-ID-006 | none (no operation, Q21) | C-INL-019 |
| Inline math `` $`…`$ `` | C-ID-006 | none (no operation, Q21) | C-INL-019, C-SRC-012 |
| Block math `$$` | C-ID-006 | C-SRC-009 | C-SRC-011 |
| ` ```math ` block | C-ID-006 | C-SRC-010 | C-OPEN-011 (classification only) |
| Mermaid diagram | C-ID-006 | C-SRC-013 | C-SRC-014 |
| YAML front matter | C-ID-007 | C-SRC-016 | C-BLK-015, C-EOL-008, C-SRC-017 |
| GitHub alerts | C-ALERT-001 | C-ALERT-002, C-ALERT-003, C-ALERT-009 | C-ALERT-005, C-ALERT-006 |
| Unsupported syntaxes (§4.4) | C-ID-009 | C-ESC-001, C-ESC-002, C-ESC-013 | C-ESC-003 |
| Link reference definitions | C-ID-001 | C-SRC-018 | C-LINK-008, C-LINK-009 |

Block classification on open: C-OPEN-006 … C-OPEN-017.

### Commands of §5.1, §5.2, IMG-4, IMG-5 and MD-1 … MD-7

| Command | Cases |
|---|---|
| Bold / Italic / Strikethrough | C-INL-012, C-INL-013, C-INL-014, C-INL-015, C-INL-017, C-STYLE-001 … C-STYLE-004 |
| Underline `<ins>`; existing `<u>` | C-HTML-001, C-HTML-002, C-HTML-003, C-HTML-004 |
| Subscript / Superscript | C-HTML-005, C-HTML-006 |
| Paragraph styles Normal, Heading 1–6 | C-BLK-003, C-BLK-004, C-STYLE-007, C-STYLE-008 |
| Paragraph style Quote | C-BLK-005, C-BLK-006 |
| Paragraph style Code block | none (no operation, Q21) |
| Bullet / numbered / task list | C-LIST-009, C-LIST-010, C-LIST-011, C-LIST-012, C-STYLE-011, C-STYLE-017 |
| Indent / outdent | C-LIST-005, C-LIST-006, C-LIST-007 |
| Enter / Shift+Enter / Backspace | C-INL-021, C-INL-022, C-LIST-002 … C-LIST-004, C-STYLE-005, C-STYLE-006, C-TBL-012 |
| Table column alignment | C-TBL-008, C-TBL-009 |
| Insert table (grid picker) | C-TBL-010 |
| Add / remove row and column; delete table | C-TBL-004 … C-TBL-007, C-TBL-011, C-TBL-013 |
| Insert link (Ctrl+K), edit, remove | C-LINK-001, C-LINK-002, C-LINK-005 … C-LINK-008, C-LINK-011 |
| Inline code (Ctrl+E) | C-INL-016 |
| Code block with language picker | C-BLK-009, C-SRC-007, C-SRC-008, C-STYLE-010 |
| Horizontal rule | C-BLK-008, C-STYLE-009 |
| Footnote | C-LINK-012, C-LINK-013, C-LINK-014 |
| Math, inline and block | C-SRC-011, C-SRC-012 |
| Mermaid diagram | C-SRC-013, C-SRC-014 |
| Alert; change type | C-ALERT-003, C-ALERT-004, C-ALERT-005 |
| Task item (checkbox click) | C-LIST-008, C-LIST-017 |
| Front matter | C-SRC-016, C-SRC-017 |
| Insert image (IMG-4) | C-HTML-007, C-HTML-008 |
| Image properties (IMG-5) | C-HTML-009 … C-HTML-014 |
| Undo / redo | C-ID-012 … C-ID-014, C-VIEW-003 … C-VIEW-005, C-VIEW-009, C-VIEW-010 |
| Convert line endings | C-EOL-009, C-EOL-010, C-EOL-011 |
| Save As with encoding | C-ENC-013, C-ENC-014, C-ENC-015 |
| Find / Replace, Clear Formatting | none (no operation, Q21) |

## Specification questions

Each item gives the cases affected and the interpretation I chose.

1. **Shape of references inside steps.** Contract §5.1 lists ref shapes, §5.2 lists op fields, but does not say whether a table-cell, source-block or image ref is nested under a field or merged into the step. I merged them (`cell_replace` has `table`, `row`, `col`; `source_replace`/`set_code_language` have `source` + `kind` or `source_containing`; `set_image` has `image` or `image_src`), and nested position and block refs under `at`, `block`, `after`, `before`, `within`. Affects every TBL `cell_replace`, SRC, HTML `set_image` and C-LINK-009.
2. **Type of `width`.** Number or string? I used a JSON number (`"width": 320`). C-HTML-008, C-HTML-009, C-HTML-013, C-HTML-014.
3. **Empty documents cannot be addressed.** An untitled document or an empty file has no visible text, and there is no "type at the caret" step after `enter`. I used `{ "block": { "containing": "", "kind": "paragraph" }, "edge": "start" }` for the empty first paragraph. C-EOL-012, C-TAIL-009. For the same reason, Enter cases split existing text instead of filling a new empty item, and "Enter in an empty list item leaves the list" has no case.
4. **Final line ending of a new document.** F-4 and B7 fix CRLF but not whether the last line ends with one. C-EOL-012 accepts both.
5. **Dominant style when a file has no line endings.** With zero LF, CRLF and CR, the count is a tie, so B7 gives CRLF. I followed this literally: appending a block to the one-line file `Only paragraph` writes CRLF (C-TAIL-002, must), and typing into an empty file adds no final line ending (C-TAIL-009, line endings as should). If the intent was different, these two expectations change.
6. **UTF-16 without BOM vs "valid UTF-8".** In B9 the UTF-8 test comes before the UTF-16 heuristic. UTF-16 text whose code units are all below U+0080 contains only bytes below 0x80 and NUL, which is valid UTF-8, so B9 taken literally detects it as UTF-8 with NUL characters. My fixtures contain a Latin-1 letter (é, ï) so that they are invalid UTF-8 and the heuristic applies (C-ENC-006, C-ENC-007). The ASCII-only case is left as a property example (P-CONF-09) without a fixed verdict; the contract should decide it.
7. **Simulating code page 65001.** `open.system_ansi` takes a code page name; I used the WHATWG label `utf-8` for 65001. C-ENC-011.
8. **Save As `utf-16le` / `utf-16be`.** With or without BOM is not stated. No case depends on it.
9. **Format of `status.chars`.** I used an array of one-character strings, each unrepresentable character once. C-ENC-012, C-ENC-013.
10. **"Writes nothing until answered" cannot be checked.** No check inspects the file on disk after a `needs-encoding-choice` save or after `answer: cancel`. C-ENC-012 checks only the status at that step.
11. **`bytes` with `text` after the encoding changed.** "Compared after encoding with the file's encoding" is ambiguous after `answer: utf8` or `reopen_with_encoding`. Every non-UTF-8 expectation uses `base64`. ENC area.
12. **Aligned table and a cell edit that changes the width.** B4 (only the changed characters change) and B10 (the table is "aligned") conflict: keeping the table aligned rewrites every row. Exact bytes are only asserted for a same-length edit (C-TBL-001) and for an unaligned table (C-TBL-002). Row and column inserts in aligned tables are checked for meaning only (C-TBL-004, C-TBL-006).
13. **Image with both a title and a width.** B16 gives the form `<img src="…" alt="…" width="…">` without a title. Is the title dropped (with a fidelity warning, B6), or written as a `title` attribute? C-HTML-014 asserts only src, alt and width, in that order.
14. **Changing the target of a reference link.** B12 says a reference link stays one only while its label resolves to the same URL. I expected the link to be rewritten (inline) and the shared definition to stay byte-identical (B2: it is a separate top-level block), rather than the definition being edited. C-LINK-006.
15. **Links whose definition was deleted but which are not rewritten.** B12 covers only links that are rewritten after the definition is deleted; the others become literal `[text][d]` text on reopen, which loses the link. C-LINK-009 forces a rewrite with a bold toggle; the unrewritten case has no expectation.
16. **Paragraph with a soft line break turned into heading 3–6.** ATX headings cannot hold a line break, and B5 says text is never re-wrapped. Join the lines, refuse, or warn (B6)? No case.
17. **"Next free number" for footnotes.** Unspecified when existing numeric labels have gaps (`[^1]`, `[^3]`) or are named (`[^note]`). The cases use `[^1]`, `[^2]` only. C-LINK-012 … C-LINK-014.
18. **Nested alerts and the reference renderer.** B15 says a nested `> > [!NOTE]` is an ordinary quote. comrak renders it as an alert, so a comrak-based `equivalent_to` would not see the difference. My expectations compare texts that both contain the same nested syntax, so they hold under either reading. C-ALERT-007 also needs the marker to be visible text (it fails if MDEdit hides it as an alert marker).
19. **Front matter closed by `...`.** B14 accepts it; comrak does not. The `equivalent_to` check compares front matter separately (contract §6), so only `blocks` depends on the B14 reading. C-OPEN-007, C-ID-007.
20. **Front matter after a BOM.** "Starts at byte 0": does a UTF-8 BOM count as byte 0? No case.
21. **Operations the contract does not have.** Find / Replace across occurrences, Clear Formatting, the "Code block" paragraph style, editing inline math (MD-1 opens an inline LaTeX editor), and editing the text of an autolink or extended autolink have no step. These rows are marked "none" above.
22. **Deleting a whole source block.** I assumed `source_replace` without `find` and with an empty `with` removes the block (here, the group of link definitions). C-LINK-009.
23. **Start number of a list created by indenting an ordered item.** Unspecified (`<ol start="2">` vs a new list starting at 1). The indent cases use bullet lists. C-LIST-005, C-LIST-006.
24. **Trailing space left by Enter.** Splitting "milk eggs" before "eggs" leaves "milk " in the first item; B5 allows removing that space. The regexes accept both. C-LIST-002 … C-LIST-004.
25. **The 2 MB threshold.** 2,000,000 or 2,097,152 bytes? The fixtures (1,900,000 and 2,200,000 bytes) avoid the gap. C-OPEN-018, C-OPEN-019, C-VIEW-008.
26. **Backspace at the start of a paragraph.** I assumed the usual join with no space inserted ("First part.Second part."). C-INL-021.
27. **Constructs without requirement IDs.** `requirements` must list IDs, but §4.1 and §4.2 constructs have none. Cases cite F-5 or F-6 plus the relevant MD- ID.

## What was checked with a reference parser

All checks used **comrak 0.59.0** (Rust) with strikethrough, tables, autolinks, task lists, footnotes, front matter (`---`), alerts, `$` math and `` $` `` code math enabled, and raw HTML rendered, built in a scratch directory. pulldown-cmark was not used.

- **Every `blocks` expectation** was compared with comrak's top-level node list. The only intentional difference is C-OPEN-007 (front matter closed by `...`, B14), which comrak does not support. Link-definition groups, which comrak does not keep as nodes, were found from uncovered source lines.
- **Every step reference** (`select`, `at`, `within`, block refs, table indices, source refs, image refs, `find` texts) was checked against comrak's visible text of the input (text and code-span content; no math, alt text or HTML). The only exception is C-ALERT-007, where B15 and comrak disagree (Q18).
- **Every output check of 229 cases** was evaluated against one known-good output: the `bytes` expectation where present, otherwise a hand-written sample output kept in the scratch directory. For each case, the sample satisfies every `bytes`, `unchanged_except` (line diff), `contains`, `not_contains`, `matches` and `line_endings` check, and renders to the same normalised HTML as each `equivalent_to` markdown, with front matter compared byte for byte. This guarantees that the expectations of a case do not contradict each other.
- **About 30 bug outputs** (Setext heading created by an inserted rule, a paragraph swallowed by an HTML block or a list item, merged lists, unescaped pipes, `*` and `#`, short fences, broken link destinations, and others) were rendered to confirm that the `equivalent_to` check of the case rejects them.
- **JSON and schema**: all case files parse; every op and check is one the contract defines, with only the fields it defines; IDs are unique; `after_step` indices exist.

Not verified with a parser:

- The 21 cases with only open-time or status checks (detection, encodings, `needs-*` results) have no rendered output to check; their fixtures were generated by a script and their bytes checked by hand (UTF-16 byte order, windows-1252/1251 code points).
- GitHub's own behaviour was not consulted live. Where comrak and the contract disagree (nested alerts, `...` closer), I followed the contract.
- The style expectations (B10–B12) and locality ranges follow the contract text; a parser can show that they are consistent with a correct output, not that they are the only reading.
