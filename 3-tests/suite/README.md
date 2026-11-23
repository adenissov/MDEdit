# MDEdit document core — merged test suite

Merged by the judge on 2026-11-12 from the conformance set (`../conformance/`, 250 cases) and the adversarial set (`../adversarial/`, 250 cases), converted to **TEST-CONTRACT v1.1**, and brought to **TEST-CONTRACT v1.2** on the same day, when the product owner accepted all 26 recommendations of the judgement (`../../1-requirements/Interview3.txt`). The judgement, with every change, is in `../TEST-JUDGEMENT.md`; §10 there lists what the answers changed in this suite.

> **Core contest holdout (2026-11-12).** 82 of the 408 cases (20 %, stratified by area, seed 20261112; none of the 21 cases a do-nothing save passes) were moved to `3-tests/holdout/`, which is git-ignored and used only by the contest judge (PROCESS.md §2). This folder now holds the other 326 cases (631 must, 155 should checks). The counts and coverage tables below describe all 408.

> **Contract v1.3 (2026-11-13).** One case added, T-EOL-024 (the B7 tie-break between LF and lone CR). This folder now holds 327 cases (635 must, 156 should); with the holdout, 409 cases (828 must, 180 should). The tables below still describe the 408 cases of v1.2.

> **Contract v1.4 (2026-11-22).** 21 cases added, T-ENC-030 … T-ENC-050 (B9a, UTF-8 with stray bytes: detection and its threshold, the byte count, the stray code page, saves that keep or convert the stray bytes, Save As, reopen, and a BOM file that stays lossy), plus 5 in the holdout. This folder now holds 348 cases (689 must, 158 should); with the holdout, 435 cases (896 must, 182 should). The tables below still describe the 408 cases of v1.2.

> **Contract v1.5 (2026-11-23).** 9 cases added, T-ENC-056 … T-ENC-064 (B9a exception: a save whose kept bytes would no longer be detected as UTF-8 or as UTF-8 with stray bytes writes the whole text as UTF-8; the I = V and I = V + 1 boundary, V = 0, CRLF, a last line without a line ending, the formatted view, and guards where the stray bytes are still kept). This folder now holds 357 cases (732 must, 159 should); with the holdout, 444 cases (939 must, 183 should). The tables below still describe the 408 cases of v1.2.

> **Contract v1.6 (2026-11-23).** B19: the starting view depends on the file's extension. T-OPEN-006 now expects a `.txt` file to open in raw view, and one holdout case gets a `switch_view` step first (both approved by the user). 13 cases added, T-OPEN-031 … T-OPEN-043 (`.md`, `.markdown` and their case variants open formatted; no extension, `.mdx`, `.text` and `.md.txt` open raw; a `.md` file over 2 MiB opens raw; a raw edit then a switch to formatted in a `.txt`; a reopen with another encoding and a Save As keep the current view), plus 3 in the holdout. This folder now holds 370 cases (756 must, 160 should); with the holdout, 460 cases (970 must, 184 should). The tables below still describe the 408 cases of v1.2.

## Contents

| Path | Content |
|---|---|
| `cases/<area>.json` | 408 cases, IDs `T-<AREA>-NNN`. Each case has `provenance`: the source case IDs it was built from (the first one is the case it is based on; the others were merged into it), `["judge"]` for a case the judge added, or `["v1.2"]` for a case added when the answers were applied. |
| `fixtures/` | Exact-byte inputs. Paths in the cases are relative to this folder's parent (`fixtures/x.md`, contract §4). Names start with `conf-` or `adv-` for the set they come from, `judge-` and `large-` for fixtures the judge generated. |
| `PROPERTIES.md` | 17 property-based tests, `P-01` … `P-17`. |

| Area | Cases | Area | Cases | Area | Cases | Area | Cases |
|---|---|---|---|---|---|---|---|
| OPEN | 30 | ID | 36 | INL | 42 | BLK | 36 |
| LIST | 34 | TBL | 27 | LINK | 28 | SRC | 25 |
| ALERT | 14 | HTML | 18 | EOL | 23 | ENC | 29 |
| ESC | 24 | STYLE | 16 | VIEW | 12 | TAIL | 14 |

Cases with a conformance source: 244; with an adversarial source: 250; added by the judge: 6; added in v1.2: 22. Checks: 824 `must`, 179 `should`.

## How to read `must` and `should`

- **must** — the expectation follows from a requirement or a decided behaviour (B1–B21 of contract v1.2, or the step semantics of contract §5). A failure is a bug. Every `must` in this suite names, in its case's `requirements` and `behaviours`, the rule it follows from (where only the step semantics of §5 apply, `behaviours` may be empty).
- **should** — a quality target, not a rule: B3 (sibling blocks inside a container keep their bytes), B4 (in-place text edits change only the changed characters), or a preferred form where the contract allows several correct outputs (for example `$$` on lines of its own, the number of blank lines B2 lets change, the exact bytes of a rewritten block). A failure is reported as a quality regression, not as a bug.
- No check depends on an open question any more: all 26 questions of `TEST-JUDGEMENT.md` §5 are answered, and every check that was `should` only because of an open question has been raised to `must` or changed (contract §8; the list is in `TEST-JUDGEMENT.md` §10). One part of B3 is `must` since v1.2: untouched items of an ordered list are never renumbered.
- Exact bytes (`bytes`) are `must` only where exactly one output is correct: raw-view edits, `convert_eol`, Save As without edits, encoding cases built on raw edits, and a few edits whose other `must` checks already fix every byte. Elsewhere they are `should`, next to `unchanged_except` + `equivalent_to` + targeted `contains`/`matches` at `must`.
- `unchanged_except` at `must` uses the B2 range (the edited top-level block plus the blank lines that separate it from its neighbours), widened by the neighbour that B2's "meaning wins" exception lets change (v1.2). Narrower ranges inside a container are `should` (B3). Inside source blocks the range is the changed line, `must` by B18.
- Open-time checks (`detected`, `blocks`) apply right after opening; `file_unchanged` applies after the step its `after_step` names; other checks apply to the last save unless `after_step` says otherwise.

## Coverage of the in-scope requirements

In-scope requirement IDs are those of contract §1. Since requirements v0.5 the constructs of §4.1/§4.2 (`CM-n`, `GFM-n`) and the commands of §5.1/§5.2 (`CMD-n`) have IDs of their own: every case names the `CMD-n` IDs of the commands its steps use; cases added in v1.2 also name the constructs they target. The construct table below lists, for each construct, the cases whose **input** contains it (computed from the comrak parse with the B14–B16 rules), because every case round-trips its whole input.

| Requirement | Cases | Properties | Note |
|---|---|---|---|
| F-1 (Open/save .md, .markdown, .txt; .txt is Markdown) | OPEN 006, 007; ID 022; TAIL 014 | P-01 | `.md` is the default file name of every case. |
| F-3 (Encoding detection and preservation) | OPEN 001, 014; ID 024, 026; INL 030; EOL 018; ENC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029 | P-01, P-10, P-11 |  |
| F-4 (Line endings) | OPEN 001, 002, 003, 004, 005, 014; ID 002, 004, 033; BLK 015, 019, 026; TBL 016; SRC 008, 009, 021; EOL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023; ENC 004, 007, 026; VIEW 010; TAIL 001, 003, 006, 012, 013 | P-01, P-03, P-08, P-09, P-12 |  |
| F-5 (Round-trip fidelity) | OPEN 008, 022, 023, 024, 025, 026, 028, 029; ID 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035, 036; INL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 018, 021, 022, 024, 025, 026, 028, 029, 030, 031, 032, 033, 034, 035, 036, 037, 038, 040, 041; BLK 001, 002, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 027, 028, 029, 030, 031, 032, 033, 034, 035; LIST 001, 003, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 032, 033; TBL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 023, 024, 026, 027; LINK 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 020, 021, 022, 023, 024, 025, 027, 028; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 018, 019, 020, 021, 022, 023, 024, 025; ALERT 001, 002, 003, 004, 006, 007, 010, 011, 012, 013, 014; HTML 001, 003, 004, 005, 012, 016; EOL 007, 008, 019; ENC 001, 002, 004, 005, 008, 009, 016, 018, 019, 020, 022, 023, 025, 026; ESC 001, 002, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021; STYLE 006; VIEW 001, 002, 003, 005, 009, 012; TAIL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014 | P-01, P-02, P-03, P-04, P-05, P-06, P-08, P-12, P-14, P-15, P-16, P-17 |  |
| F-6 (Style of re-serialized content) | INL 016, 017, 019, 020, 023, 027, 028, 039; BLK 003, 008, 011, 012, 015, 034, 036; LIST 002, 003, 004, 005, 006, 007, 009, 016, 017, 018, 027, 028, 029, 030, 031, 034; TBL 002, 015, 018, 022, 023, 025, 026; LINK 001, 002, 003, 005, 006, 008, 012, 015, 017, 018, 019, 026; SRC 011, 017, 019; HTML 001, 002, 004; ESC 004; STYLE 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016 | P-04, P-13, P-15, P-16 |  |
| F-10 (Raw view above 2 MB (threshold only; performance is out of scope)) | OPEN 028, 029; VIEW 012 | — | Only the B19 view decision; the 2 MiB boundary is tested from both sides. |
| MD-1 (Math $…$, $$…$$) | OPEN 019; ID 021; INL 032, 033, 042; SRC 012, 014, 015, 016; ESC 023 | P-14 |  |
| MD-2 (Mermaid diagrams) | OPEN 019; ID 021; SRC 017, 018 | P-14 |  |
| MD-3 (YAML front matter) | OPEN 008, 009, 010, 011, 012, 013, 014, 015; ID 012; BLK 012, 013, 026, 027, 028; SRC 021, 024; EOL 009; STYLE 010 | P-04, P-14 |  |
| MD-4 (Raw HTML preserved) | OPEN 008, 020, 021, 027; ID 013, 014; INL 031; BLK 025; SRC 020, 025; HTML 001, 003 | P-14 |  |
| MD-5 (Unsupported syntax survives, minimal escaping) | ID 018; INL 003, 004, 022, 033; BLK 005, 006, 007; LIST 013, 019; TBL 004, 021; LINK 009, 013, 014, 025; SRC 022; ALERT 009, 010, 011, 012; ESC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 018, 019, 020, 021, 022, 023, 024 | P-06, P-07 |  |
| MD-6 (GitHub math variants) | OPEN 019; ID 021; INL 032, 042; SRC 013, 014, 015, 016 | P-14 |  |
| MD-7 (GitHub alerts) | OPEN 016, 017, 018, 030; ALERT 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014 | — |  |
| IMG-4 (Insert image: Markdown or <img width>) | OPEN 027; HTML 006, 007, 008, 009, 010, 015, 018 | — |  |
| IMG-5 (Image properties; clearing the width) | HTML 010, 011, 012, 013, 014, 015, 016, 017, 018 | — | Width set, changed and cleared; alt, path and title edited; other attributes kept. |
| V-1 (Formatted view on open) | OPEN 001, 028, 029 | — | Also every `detected.view: formatted` check. |
| V-2 (Raw view shows the exact source) | VIEW 001, 010, 012 | P-12, P-17 |  |
| V-3 (Ctrl+/ toggles the view) | VIEW 001 | — | Only the `switch_view` step itself; caret and scroll (V-4) are out of scope. |
| V-5 (No edit lost on a toggle; undo/redo across toggles) | ID 027, 031, 032; EOL 020, 021; ENC 003; VIEW 002, 003, 004, 005, 006, 007, 008, 009, 011, 012 | P-01, P-02, P-12, P-17 |  |

Constructs (requirements §4.1, §4.2):

| Requirement | Cases whose input contains it | Cases that name it | Properties |
|---|---|---|---|
| CM-1 (Headings) | 71 cases (input contains it) | — | P-13 |
| CM-2 (Paragraphs) | 335 cases (input contains it) | — | P-03, P-05, P-06 |
| CM-3 (Hard and soft line breaks) | 66 cases (input contains it) | — | P-05, P-08 |
| CM-4 (Bold, italic) | OPEN 020, 028, 029; ID 001, 002, 010, 014, 029, 036; INL 007, 008, 009, 018, 023, 025, 026, 027, 034, 035, 040, 041; BLK 018, 024, 033, 036; ALERT 004; HTML 012; STYLE 001, 002, 003; VIEW 001, 012 | — | P-13 |
| CM-5 (Inline code) | OPEN 028, 029; ID 001, 010, 025; INL 010, 021, 041; TBL 005, 006; VIEW 012 | — | P-06 |
| CM-6 (Fenced and indented code blocks) | OPEN 007, 008, 019; ID 001, 015, 017, 019, 023, 025; BLK 002, 030, 035; LIST 020, 022; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 022, 023; ALERT 001, 013; EOL 013; STYLE 011; TAIL 007, 009, 010 | BLK 035, 036; SRC 023 | P-14 |
| CM-7 (Blockquotes) | OPEN 008, 017; ID 005, 006, 019, 023, 027, 028, 031, 032, 033, 035; INL 001, 002, 003, 036, 040; BLK 021, 022, 033; LIST 015; TBL 017; SRC 002; ALERT 003, 006, 008, 009, 010, 011; VIEW 009 | OPEN 030 | P-04 |
| CM-8 (Lists) | 63 cases (input contains it) | BLK 035; LIST 034 | P-16 |
| CM-9 (Horizontal rules) | OPEN 006, 008, 010, 011, 012, 023; ID 001, 022, 025, 027, 028, 031, 032, 033; BLK 012, 013; STYLE 010 | — | P-04, P-13 |
| CM-10 (Links) | OPEN 025, 028, 029; ID 001, 016, 025; INL 012, 038, 041; LINK 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 016, 018, 024, 025, 027, 028; ESC 021, 024; STYLE 016; VIEW 012 | LINK 027, 028 | P-06 |
| CM-11 (Images) | OPEN 027; ID 001; HTML 010, 011, 012, 013, 014, 015, 016, 017, 018 | — | — |
| CM-12 (Backslash escapes) | ID 008, 010, 021, 029, 034; INL 022; LIST 013; TBL 005, 006; LINK 009; SRC 012; HTML 012; ESC 005, 016, 019 | — | P-06, P-07 |
| CM-13 (HTML entities) | ID 008, 029; INL 029; ESC 017, 018 | INL 039 | P-06 |
| CM-14 (Raw HTML) | OPEN 008, 020, 021, 026, 027; ID 013, 014; INL 031, 041; BLK 025; SRC 020, 025; HTML 002, 003, 011, 014, 017, 018 | SRC 025 | P-14 |
| GFM-1 (Tables) | OPEN 008, 024, 028, 029; ID 001, 010, 019, 023, 034; BLK 001; TBL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 024, 025, 026, 027; VIEW 012 | — | P-15 |
| GFM-2 (Task lists) | OPEN 022; ID 002; LIST 014, 015 | — | P-16 |
| GFM-3 (Strikethrough) | ID 001, 018; INL 011 | — | P-13 |
| GFM-4 (Extended autolinks) | OPEN 025; ID 001; INL 038; LINK 016, 025 | ESC 024 | P-06 |
| GFM-5 (Footnotes) | OPEN 008, 025; ID 001, 017; LINK 017, 018, 020, 021, 022, 023, 026 | LINK 026 | — |

Commands (requirements §5.1, §5.2):

| Requirement | Cases | Properties | Note |
|---|---|---|---|
| CMD-1 (Bold / Italic / Strikethrough) | ID 029, 031; INL 016, 017, 018, 019, 023, 024, 025, 026, 027, 028, 029, 033; BLK 033; LIST 025; LINK 006, 009, 012, 025; ALERT 012; HTML 003, 005; ESC 001, 002, 005, 018, 019, 022; STYLE 001, 002, 003, 006; VIEW 007, 009; TAIL 013 | P-13 |  |
| CMD-2 (Underline) | HTML 001, 002, 005 | — |  |
| CMD-3 (Subscript / superscript) | HTML 004 | — |  |
| CMD-4 (Font, size, colour (dropped)) | — | — | Dropped in the requirements; nothing to test. |
| CMD-5 (Paragraph styles) | BLK 003, 004, 005, 006, 007, 008, 009, 020, 021, 027, 034, 036; ALERT 010; EOL 002, 018; STYLE 007, 008, 009 | P-04, P-13 |  |
| CMD-6 (Bullets / numbering, indent, outdent) | BLK 033; LIST 008, 009, 010, 011, 012, 013, 016, 017, 018, 019, 027, 028, 029, 030, 031, 034; STYLE 012, 013, 014, 015 | P-13, P-16 |  |
| CMD-7 (Alignment (table columns only)) | — | P-15 | Column alignment is tested under CMD-14 (`table_set_align`). |
| CMD-8 (Insert picture, image properties) | HTML 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018 | — |  |
| CMD-9 (Find / Replace) | ID 036; INL 040 | P-02 |  |
| CMD-10 (Undo / Redo (cut, copy, paste are out of scope)) | ID 028, 029, 030, 031, 032, 033, 034, 036; ENC 022; VIEW 004, 005, 006, 007, 008, 009, 011 | P-02, P-17 |  |
| CMD-11 (Print (out of scope)) | — | — | Out of scope (contract §1). |
| CMD-12 (Clear Formatting) | INL 041 | — |  |
| CMD-13 (Insert link, edit and remove links) | LINK 001, 002, 007, 008, 010, 011, 013, 014, 015; ESC 024; STYLE 016 | — |  |
| CMD-14 (Insert table, table commands) | ID 034; TBL 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 020, 022, 023, 025, 026 | P-15 |  |
| CMD-15 (Inline code) | INL 020, 022 | — |  |
| CMD-16 (Code block, language) | BLK 015; SRC 010, 011, 019; STYLE 011 | P-14 |  |
| CMD-17 (Horizontal rule) | BLK 011, 012; STYLE 010 | P-04 |  |
| CMD-18 (Footnote) | LINK 017, 018, 019, 026; TAIL 010, 012 | — |  |
| CMD-19 (Math) | INL 042; SRC 014, 015, 016 | P-14 |  |
| CMD-20 (Mermaid diagram) | SRC 017 | P-14 |  |
| CMD-21 (Alert) | ALERT 004, 005, 006 | — |  |
| CMD-22 (Task item) | LIST 014, 015, 016, 031 | P-16 |  |
| CMD-23 (Front matter) | BLK 026 | P-14 |  |

Requirement IDs that contract §1 puts out of scope have no cases: F-2, F-7, F-8, F-9, F-11, V-4, V-6–V-8, IMG-1–IMG-3, IMG-6, EX-*, SP-*, UI-*, W-*, NF-*, TC-*, and the out-of-scope parts of CMD-10 (cut, copy, paste) and CMD-11 (print). NF-4 (atomic save) is about how the file is replaced, which no contract check can observe.

## Coverage of the decided behaviours

| B | Behaviour | Cases | Properties |
|---|---|---|---|
| B1 | Unedited save | OPEN 028, 029; ID 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035, 036; BLK 031; ALERT 001; ENC 001, 004, 008, 009, 016, 020, 022, 023, 029; VIEW 005, 009 | P-01, P-02, P-17 |
| B2 | Locality (must); meaning wins | INL 001, 002, 005, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 018, 031, 032, 037, 038; BLK 001, 002, 003, 010, 011, 013, 014, 016, 017, 018, 019, 023, 024, 025, 027, 028, 029, 030, 035, 036; LIST 001, 015, 020, 026, 032; TBL 001, 003, 009, 010, 011, 012, 013, 014, 019, 020, 027; LINK 008, 010, 011, 018, 020, 021, 022, 023, 026; SRC 016; ALERT 002, 003, 004, 006, 007, 013, 014; HTML 012, 016, 018; EOL 009, 023; ENC 018, 019; STYLE 016; VIEW 002, 003, 012; TAIL 006, 007, 009, 011, 014 | P-03, P-04, P-05, P-12, P-15 |
| B3 | Locality in containers (should); no renumbering (must) | BLK 018, 022; LIST 001, 003, 004, 006, 009, 010, 011, 014, 015, 020, 021, 022, 023, 024, 025, 026, 034; TBL 007, 009, 012, 017, 026; LINK 023; SRC 003; ALERT 004, 013 | P-15, P-16 |
| B4 | Text edits (should) | ID 035; INL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 021, 030, 031, 032, 038, 040; BLK 001, 002, 022, 027; LIST 001, 020, 021, 022, 023, 024; TBL 001, 002, 003, 005, 006, 024; LINK 003, 004, 005, 016, 023; ALERT 002, 003, 007, 008, 009, 013; HTML 003; EOL 007, 008, 019; ENC 002, 005, 006, 009, 011, 015; ESC 016, 017, 020, 021; TAIL 001, 004 | P-05 |
| B5 | Rewritten blocks | INL 018, 019, 020, 022, 024, 025, 026, 027, 028, 029, 033, 034, 035, 036, 037, 039, 041; BLK 004, 005, 006, 007, 008, 009, 020, 021, 024, 034; LIST 009, 010, 011, 012, 013, 019, 025; TBL 007, 008, 013, 015, 017; LINK 006, 009, 025; SRC 011; HTML 003; ESC 001, 002, 005, 018, 019, 022; STYLE 003, 006 | P-04, P-06, P-07, P-15, P-16 |
| B6 | Never refuse; fidelity warnings | BLK 032, 033, 034, 035; LINK 002; SRC 011, 023, 024, 025; HTML 013; ENC 013, 021, 025 | P-04, P-11, P-14 |
| B7 | Line endings | OPEN 001, 002, 003, 004, 005; ID 004, 033; BLK 015, 026; TBL 016; SRC 009, 021; EOL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023; ENC 007, 026; VIEW 010; TAIL 002, 003, 013 | P-03, P-08, P-09, P-12 |
| B8 | End of file | ID 003, 004, 015; BLK 019, 031; TBL 016; SRC 008; EOL 011, 015, 018, 022; TAIL 001, 002, 003, 004, 005, 006, 007, 008, 011, 012, 013 | P-03, P-08, P-09 |
| B9 | Encodings | OPEN 001, 014; ID 024; EOL 018; ENC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029 | P-01, P-09, P-10, P-11 |
| B10 | Inferred style | INL 016, 017, 023, 027; BLK 003, 008, 011, 012, 015, 035, 036; LIST 002, 003, 004, 005, 006, 007, 008, 009, 016, 017, 018, 030, 031, 033, 034; TBL 002, 015, 022, 023, 025, 026; SRC 011, 017, 019, 023; HTML 005; STYLE 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015 | P-13, P-15, P-16 |
| B11 | Intraword emphasis, <br> in cells, adjacent lists | OPEN 022; INL 023; BLK 014; LIST 007, 027, 028, 029; TBL 018 | P-04, P-13, P-15, P-16 |
| B12 | Links | LINK 001, 002, 003, 004, 005, 006, 007, 008, 011, 012, 015, 024, 027; STYLE 016 | — |
| B13 | Escaping | INL 003, 004, 021, 022, 033; BLK 005, 006, 007; LIST 013, 019; TBL 004, 021, 023; LINK 009, 013, 014, 015, 025; SRC 015, 022; ALERT 010, 011, 012; HTML 008, 012; ESC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 018, 019, 020, 021, 022, 023, 024; TAIL 014 | P-06, P-07, P-15 |
| B14 | Front matter | OPEN 008, 009, 010, 011, 012, 013, 014, 015; ID 012; BLK 012, 013, 026, 027, 028; STYLE 010 | P-04 |
| B15 | Alerts | OPEN 016, 017, 018, 030; ALERT 003, 004, 005, 006, 008, 009, 010, 011, 012 | P-04, P-06 |
| B16 | Editor-written HTML | OPEN 027; BLK 023, 032; HTML 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 014, 015, 017, 018 | — |
| B17 | Footnotes | LINK 017, 018, 019, 020, 021, 022, 026; TAIL 010, 012 | — |
| B18 | Source blocks | OPEN 019, 021, 025; BLK 025; LINK 012, 024, 027; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 012, 013, 018, 019, 020, 021, 022, 023, 024, 025; TAIL 009, 010 | P-14 |
| B19 | Views | OPEN 001, 028, 029; ID 027; VIEW 001, 002, 003, 012 | P-01, P-12, P-17 |
| B20 | Per-view undo | ID 031, 036; VIEW 004, 005, 006, 007, 008, 009, 011 | P-02, P-17 |
| B21 | .txt files | OPEN 006; ID 022; TAIL 014 | P-01 |

## Operations used

| Operation | Cases |
|---|---|
| `answer` | ENC 013, 014, 021, 022, 025 |
| `backspace` | ID 035; BLK 024 |
| `cell_replace` | TBL 001, 002, 003, 004, 005, 006, 007, 016, 017, 021, 024, 025, 026, 027 |
| `clear_formatting` | INL 041 |
| `convert_eol` | ID 033; EOL 013, 014, 015, 016, 017 |
| `delete` | BLK 031; LINK 021 |
| `delete_block` | ID 030; BLK 013, 014, 016, 017, 028, 035; LIST 026, 032; TBL 020; LINK 020, 022; ALERT 014; TAIL 006 |
| `enter` | INL 036, 037; BLK 023; LIST 002, 003, 004, 005, 006, 007, 033; EOL 022, 023 |
| `find_replace` | ID 036; INL 040 |
| `indent` | LIST 008, 009, 010, 011, 034 |
| `insert_block` | INL 039; BLK 010, 011, 012, 015, 025, 026, 029, 030; LIST 027, 028, 029, 030, 031; TBL 019, 022, 023; SRC 014, 017, 019; ALERT 005, 006; EOL 001, 002, 003, 004, 005, 006, 010, 011, 012, 016, 017, 018; ESC 004, 009, 010, 011, 012, 014; STYLE 010, 011, 013, 014; TAIL 002, 003, 005, 009 |
| `insert_inline` | LINK 015, 017, 018, 019, 026; SRC 015, 016; HTML 006, 007, 008, 009; TAIL 010, 012 |
| `lift` | BLK 021; LIST 013; ALERT 010 |
| `move_block` | BLK 018, 019 |
| `outdent` | LIST 012 |
| `raw_replace` | ID 032; EOL 020, 021; ENC 003, 007, 008, 010, 012, 014, 015, 018, 019, 028; VIEW 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012 |
| `redo` | VIEW 006 |
| `remove_link` | LINK 010, 011, 013, 014; ESC 024 |
| `reopen_with_encoding` | ENC 016 |
| `replace` | ID 028, 031; INL 001, 002, 003, 004, 005, 007, 008, 009, 010, 011, 012, 013, 014, 015, 021, 030, 031, 032, 034, 035, 038; BLK 001, 002, 022; LIST 001, 020, 021, 022, 023, 024; LINK 003, 004, 005, 016, 023, 028; ALERT 002, 003, 007, 008, 009, 011, 013; HTML 003; EOL 007, 008, 009, 019; ENC 002, 005, 009, 011, 021, 022; ESC 016, 017, 020, 021; VIEW 003, 004, 005, 006, 007, 009, 011; TAIL 001, 004, 007, 011 |
| `save` | OPEN 028, 029; ID 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035, 036; INL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035, 036, 037, 038, 039, 040, 041, 042; BLK 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035, 036; LIST 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034; TBL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027; LINK 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025; ALERT 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014; HTML 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018; EOL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023; ENC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 018, 019, 020, 021, 022, 023, 028, 029; ESC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024; STYLE 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016; VIEW 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012; TAIL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014 |
| `save_as` | ENC 024, 025, 026, 027 |
| `set_alert_type` | ALERT 004 |
| `set_block` | BLK 003, 004, 005, 006, 007, 008, 009, 027, 034, 036; EOL 018; STYLE 007, 008, 009 |
| `set_code_language` | SRC 010, 011 |
| `set_image` | HTML 010, 011, 012, 013, 014, 015, 016, 017, 018 |
| `set_link` | LINK 001, 002, 007, 008; STYLE 016 |
| `set_math` | INL 042 |
| `shift_enter` | BLK 032; TBL 018; STYLE 004, 005 |
| `source_replace` | LINK 012, 024, 027; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 012, 013, 018, 020, 021, 022, 023, 024, 025 |
| `switch_view` | ID 027, 031, 032; EOL 020, 021; ENC 003, 007, 008, 010, 012, 014, 015, 018, 019, 028; VIEW 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011 |
| `table_delete_column` | TBL 013, 015 |
| `table_delete_row` | TBL 010 |
| `table_insert_column` | ID 034; TBL 008, 011 |
| `table_insert_row` | TBL 009, 016, 017, 025, 026 |
| `table_set_align` | TBL 012, 014 |
| `toggle_mark` | ID 029, 031; INL 016, 017, 018, 019, 020, 022, 023, 024, 025, 026, 027, 028, 029, 033; BLK 033; LIST 025; LINK 006, 009, 012, 025; ALERT 012; HTML 001, 002, 003, 004, 005; ESC 001, 002, 005, 018, 019, 022; STYLE 001, 002, 003, 006; VIEW 007, 009; TAIL 013 |
| `toggle_task` | LIST 014, 015 |
| `type` | ID 035; INL 006; LIST 033; EOL 018; ENC 006, 013; ESC 003, 006, 007, 008, 013, 015, 023; TAIL 008, 014 |
| `undo` | ID 028, 029, 030, 031, 032, 033, 034, 036; ENC 022; VIEW 004, 005, 006, 007, 008, 009, 011 |
| `wrap` | BLK 020, 033; LIST 016, 017, 018, 019; STYLE 012, 015 |

Every operation of contract v1.2 is used by at least one case. `find_replace` is used in formatted view only (raw-view and regex replacement have no case yet).

## Notes for the runner

- Text inputs are UTF-8 without BOM; `file_name` defaults to `doc.md`.
- `fixtures/large-2mib.md` is exactly 2,097,152 bytes and `fixtures/large-2mib-plus1.md` exactly 2,097,153 bytes (B19 boundary). Do not let a checkout tool change their line endings (they are LF; mark `fixtures/` as binary).
- Each step is one undo entry (contract §5.4, v1.2; question Q21, confirmed).
- `file_unchanged` needs a hook that reads the file at the document's path after a given step.
- `T-ALERT-008` selects the text `[!NOTE]` inside a nested quote: by B15 that marker is visible text. `T-OPEN-030` holds a quote whose first line is `[!NOTE]` followed by text: by B15 (v1.2) an ordinary quote, while comrak reads an alert with a title. A runner that builds its visible text or outline with comrak must apply the B15 rules.
- `T-HTML-018` addresses an image that is a lone `<img>` tag between blank lines: by B16 (v1.2) MDEdit reads it as an image paragraph, while comrak reads an HTML block. A runner that resolves image refs with comrak must apply that rule.
