# MDEdit document core — merged test suite

Merged by the judge on 2026-11-12 from the conformance set (`../conformance/`, 250 cases) and the adversarial set (`../adversarial/`, 250 cases), and converted to **TEST-CONTRACT v1.1**. The judgement, with every change and every open question, is in `../TEST-JUDGEMENT.md`.

## Contents

| Path | Content |
|---|---|
| `cases/<area>.json` | 386 cases, IDs `T-<AREA>-NNN`. Each case has `provenance`: the source case IDs it was built from (the first one is the case it is based on; the others were merged into it), or `["judge"]` for a case the judge added. |
| `fixtures/` | Exact-byte inputs. Paths in the cases are relative to this folder's parent (`fixtures/x.md`, contract §4). Names start with `conf-` or `adv-` for the set they come from, `judge-` and `large-` for fixtures the judge generated. |
| `PROPERTIES.md` | 17 property-based tests, `P-01` … `P-17`. |

| Area | Cases | Area | Cases | Area | Cases | Area | Cases |
|---|---|---|---|---|---|---|---|
| OPEN | 29 | ID | 35 | INL | 38 | BLK | 34 |
| LIST | 33 | TBL | 27 | LINK | 25 | SRC | 22 |
| ALERT | 14 | HTML | 16 | EOL | 22 | ENC | 27 |
| ESC | 22 | STYLE | 16 | VIEW | 12 | TAIL | 14 |

Cases with a conformance source: 244; with an adversarial source: 250; added by the judge: 6.

## How to read `must` and `should`

- **must** — the expectation follows from a requirement or a decided behaviour (B1–B21). A failure is a bug. Every `must` in this suite names, in its case's `requirements` and `behaviours`, the rule it follows from.
- **should** — a quality target (B3 locality inside containers, B4 in-place text edits), or an expectation that depends on an open specification question in `TEST-JUDGEMENT.md` §5. A failure is reported as a quality regression, not as a bug. When the user answers a question, the affected `should` checks are raised to `must` or changed (contract §8).
- Exact bytes (`bytes`) are `must` only where exactly one output is correct: raw-view edits, `convert_eol`, Save As without edits, and encoding cases built on raw edits. Elsewhere they are `should`, next to `unchanged_except` + `equivalent_to` + targeted `contains`/`matches` at `must`.
- `unchanged_except` at `must` uses the B2 range (the edited top-level block plus the blank lines that separate it from its neighbours). Narrower ranges inside a container are `should` (B3). Inside source blocks the range is the changed line, `must` by B18.
- Open-time checks (`detected`, `blocks`) apply right after opening; other checks apply to the last save unless `after_step` says otherwise.

## Coverage of the in-scope requirements

In-scope requirement IDs are those of contract §1. Constructs of requirements §4.1/§4.2 and commands of §5.1/§5.2 have no IDs of their own; their cases cite F-5 or F-6 and are listed by operation below.

| Requirement | Cases | Properties | Note |
|---|---|---|---|
| F-1 (Open/save .md, .markdown, .txt; .txt is Markdown) | OPEN 006, 007; ID 022; TAIL 014 | P-01 | `.md` is the default file name of every case. |
| F-3 (Encoding detection and preservation) | OPEN 001, 014; ID 024, 026; INL 030; EOL 018; ENC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027 | P-01, P-10, P-11 |  |
| F-4 (Line endings) | OPEN 001, 002, 003, 004, 005, 014; ID 002, 004, 033; BLK 015, 019, 026; TBL 016; SRC 008, 009, 021; EOL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022; ENC 004, 007, 026; VIEW 010; TAIL 001, 003, 006, 012, 013 | P-01, P-03, P-08, P-09, P-12 |  |
| F-5 (Round-trip fidelity) | OPEN 008, 022, 023, 024, 025, 026, 028, 029; ID 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035; INL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 018, 021, 022, 024, 025, 026, 028, 029, 030, 031, 032, 033, 034, 035, 036, 037, 038; BLK 001, 002, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 027, 028, 029, 030, 031, 032, 033, 034; LIST 001, 003, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 032, 033; TBL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 023, 024, 026, 027; LINK 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 020, 021, 022, 023, 024, 025; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 018, 019, 020, 021, 022; ALERT 001, 002, 003, 004, 006, 007, 010, 011, 012, 013, 014; HTML 001, 003, 004, 005, 012, 016; EOL 007, 008, 019; ENC 001, 002, 004, 005, 008, 009, 016, 018, 019, 020, 022, 023, 025, 026; ESC 001, 002, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021; STYLE 006; VIEW 001, 002, 003, 005, 009, 012; TAIL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014 | P-01, P-02, P-03, P-04, P-05, P-06, P-08, P-12, P-14, P-15, P-16, P-17 |  |
| F-6 (Style of re-serialized content) | INL 016, 017, 019, 020, 023, 027, 028; BLK 003, 008, 011, 012, 015, 034; LIST 002, 003, 004, 005, 006, 007, 009, 016, 017, 018, 027, 028, 029, 030, 031; TBL 002, 015, 018, 022, 023, 025, 026; LINK 001, 002, 003, 005, 006, 008, 012, 015, 017, 018, 019; SRC 011, 017, 019; HTML 001, 002, 004; ESC 004; STYLE 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016 | P-04, P-13, P-15, P-16 |  |
| F-10 (Raw view above 2 MB (threshold only; performance is out of scope)) | OPEN 028, 029; VIEW 012 | — | Only the B19 view decision; the 2 MiB boundary is tested from both sides. |
| MD-1 (Math $…$, $$…$$) | OPEN 019; ID 021; INL 032, 033; SRC 012, 014, 015, 016 | P-14 |  |
| MD-2 (Mermaid diagrams) | OPEN 019; ID 021; SRC 017, 018 | P-14 |  |
| MD-3 (YAML front matter) | OPEN 008, 009, 010, 011, 012, 013, 014, 015; ID 012; BLK 012, 013, 026, 027, 028; SRC 021; EOL 009; STYLE 010 | P-04, P-14 |  |
| MD-4 (Raw HTML preserved) | OPEN 008, 020, 021, 027; ID 013, 014; INL 031; BLK 025; SRC 020; HTML 001, 003 | P-14 |  |
| MD-5 (Unsupported syntax survives, minimal escaping) | ID 018; INL 003, 004, 022, 033; BLK 005, 006, 007; LIST 013, 019; TBL 004, 021; LINK 009, 013, 014, 025; SRC 022; ALERT 009, 010, 011, 012; ESC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 018, 019, 020, 021, 022 | P-06, P-07 |  |
| MD-6 (GitHub math variants) | OPEN 019; ID 021; INL 032; SRC 013, 014, 015, 016 | P-14 |  |
| MD-7 (GitHub alerts) | OPEN 016, 017, 018; ALERT 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014 | — |  |
| IMG-4 (Insert image: Markdown or <img width>) | OPEN 027; HTML 006, 007, 008, 009, 010, 015 | — |  |
| IMG-5 (Image properties; clearing the width) | HTML 010, 011, 012, 013, 014, 015, 016 | — | Width set, changed and cleared; alt, path and title edited. |
| V-1 (Formatted view on open) | OPEN 001, 028, 029 | — | Also every `detected.view: formatted` check. |
| V-2 (Raw view shows the exact source) | VIEW 001, 010, 012 | P-12, P-17 |  |
| V-3 (Ctrl+/ toggles the view) | VIEW 001 | — | Only the `switch_view` step itself; caret and scroll (V-4) are out of scope. |
| V-5 (No edit lost on a toggle; undo/redo across toggles) | ID 027, 031, 032; EOL 020, 021; ENC 003; VIEW 002, 003, 004, 005, 006, 007, 008, 009, 011, 012 | P-01, P-02, P-12, P-17 |  |

Requirement IDs that contract §1 puts out of scope have no cases: F-2, F-7, F-8, F-9, F-11, V-4, V-6–V-8, IMG-1–IMG-3, IMG-6, EX-*, SP-*, UI-*, W-*, NF-*, TC-*. NF-4 (atomic save) is about how the file is replaced, which no contract check can observe.

## Coverage of the decided behaviours

| B | Behaviour | Cases | Properties |
|---|---|---|---|
| B1 | Unedited save | OPEN 028, 029; ID 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035; BLK 031; ALERT 001; ENC 001, 004, 008, 009, 016, 020, 022, 023; VIEW 005, 009 | P-01, P-02, P-17 |
| B2 | Locality (must) | INL 001, 002, 005, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 018, 031, 032, 037, 038; BLK 001, 002, 003, 010, 011, 013, 016, 017, 018, 019, 023, 024, 025, 027, 028, 029, 030; LIST 001, 015, 020, 026, 032; TBL 001, 003, 009, 010, 011, 012, 013, 014, 019, 020, 027; LINK 008, 010, 011, 018, 020, 021, 022, 023; SRC 016; ALERT 002, 003, 004, 006, 007, 013, 014; HTML 012, 016; EOL 009; ENC 018, 019; STYLE 016; VIEW 002, 003, 012; TAIL 006, 007, 009, 011, 014 | P-03, P-04, P-05, P-12, P-15 |
| B3 | Locality in containers (should) | BLK 018, 022; LIST 001, 003, 009, 010, 011, 014, 015, 020, 021, 022, 023, 024, 025, 026; TBL 007, 009, 012, 017, 026; LINK 023; SRC 003; ALERT 004, 013 | P-15, P-16 |
| B4 | Text edits (should) | ID 035; INL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 021, 030, 031, 032, 038; BLK 001, 002, 022, 027; LIST 001, 020, 021, 022, 023, 024; TBL 001, 002, 003, 005, 006, 024; LINK 003, 004, 005, 016, 023; ALERT 002, 003, 007, 008, 009, 013; HTML 003; EOL 007, 008, 019; ENC 002, 005, 006, 009, 011, 015; ESC 016, 017, 020, 021; TAIL 001, 004 | P-05 |
| B5 | Rewritten blocks | INL 018, 019, 020, 022, 024, 025, 026, 027, 028, 029, 033, 034, 035, 036, 037; BLK 004, 005, 006, 007, 008, 009, 020, 021, 024, 034; LIST 009, 010, 011, 012, 013, 019, 025; TBL 007, 008, 013, 015, 017; LINK 006, 009, 025; SRC 011; HTML 003; ESC 001, 002, 005, 018, 019, 022; STYLE 003, 006 | P-04, P-06, P-07, P-15, P-16 |
| B6 | Never refuse | BLK 032, 033, 034; LINK 002; SRC 011; HTML 013; ENC 013, 021, 025 | P-11 |
| B7 | Line endings | OPEN 001, 002, 003, 004, 005; ID 004, 033; BLK 015, 026; TBL 016; SRC 009, 021; EOL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022; ENC 007, 026; VIEW 010; TAIL 002, 003, 013 | P-03, P-08, P-09, P-12 |
| B8 | End of file | ID 003, 004, 015; BLK 019, 031; TBL 016; SRC 008; EOL 011, 015, 022; TAIL 001, 002, 003, 004, 005, 006, 007, 008, 011, 012, 013 | P-03, P-08, P-09 |
| B9 | Encodings | OPEN 001, 014; ID 024; EOL 018; ENC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027 | P-01, P-09, P-10, P-11 |
| B10 | Inferred style | INL 016, 017, 023, 027; BLK 003, 008, 011, 012, 015; LIST 002, 003, 004, 005, 006, 007, 008, 009, 016, 017, 018, 030, 031, 033; TBL 002, 015, 022, 023, 025, 026; SRC 011, 017, 019; HTML 005; STYLE 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015 | P-13, P-15, P-16 |
| B11 | Intraword emphasis, <br> in cells, adjacent lists | OPEN 022; INL 023; BLK 014; LIST 007, 027, 028, 029; TBL 018 | P-04, P-13, P-15, P-16 |
| B12 | Links | LINK 001, 002, 003, 004, 005, 006, 007, 008, 011, 012, 015, 024; STYLE 016 | — |
| B13 | Escaping | INL 003, 004, 021, 022, 033; BLK 005, 006, 007; LIST 013, 019; TBL 004, 021, 023; LINK 009, 013, 014, 015, 025; SRC 015, 022; ALERT 010, 011, 012; HTML 008, 012; ESC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 018, 019, 020, 021, 022; TAIL 014 | P-06, P-07, P-15 |
| B14 | Front matter | OPEN 008, 009, 010, 011, 012, 013, 014, 015; ID 012; BLK 012, 013, 026, 027, 028; STYLE 010 | P-04 |
| B15 | Alerts | OPEN 016, 017, 018; ALERT 003, 004, 005, 006, 008, 009, 010, 011, 012 | P-04, P-06 |
| B16 | Editor-written HTML | OPEN 027; BLK 023, 032; HTML 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 014, 015 | — |
| B17 | Footnotes | LINK 017, 018, 019, 020, 021, 022; TAIL 010, 012 | — |
| B18 | Source blocks | OPEN 019, 021, 025; BLK 025; LINK 012, 024; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 012, 013, 018, 019, 020, 021, 022; TAIL 009, 010 | P-14 |
| B19 | Views | OPEN 001, 028, 029; ID 027; VIEW 001, 002, 003, 012 | P-01, P-12, P-17 |
| B20 | Per-view undo | ID 031; VIEW 004, 005, 006, 007, 008, 009, 011 | P-02, P-17 |
| B21 | .txt files | OPEN 006; ID 022; TAIL 014 | P-01 |

## Operations used

| Operation | Cases |
|---|---|
| `answer` | ENC 013, 014, 021, 022, 025 |
| `backspace` | ID 035; BLK 024 |
| `cell_replace` | TBL 001, 002, 003, 004, 005, 006, 007, 016, 017, 021, 024, 025, 026, 027 |
| `convert_eol` | ID 033; EOL 013, 014, 015, 016, 017 |
| `delete` | BLK 031; LINK 021 |
| `delete_block` | ID 030; BLK 013, 014, 016, 017, 028; LIST 026, 032; TBL 020; LINK 020, 022; ALERT 014; TAIL 006 |
| `enter` | INL 036, 037; BLK 023; LIST 002, 003, 004, 005, 006, 007, 033; EOL 022 |
| `indent` | LIST 008, 009, 010, 011 |
| `insert_block` | BLK 010, 011, 012, 015, 025, 026, 029, 030; LIST 027, 028, 029, 030, 031; TBL 019, 022, 023; SRC 014, 017, 019; ALERT 005, 006; EOL 001, 002, 003, 004, 005, 006, 010, 011, 012, 016, 017, 018; ESC 004, 009, 010, 011, 012, 014; STYLE 010, 011, 013, 014; TAIL 002, 003, 005, 009 |
| `insert_inline` | LINK 015, 017, 018, 019; SRC 015, 016; HTML 006, 007, 008, 009; TAIL 010, 012 |
| `lift` | BLK 021; LIST 013; ALERT 010 |
| `move_block` | BLK 018, 019 |
| `outdent` | LIST 012 |
| `raw_replace` | ID 032; EOL 020, 021; ENC 003, 007, 008, 010, 012, 014, 015, 018, 019; VIEW 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012 |
| `redo` | VIEW 006 |
| `remove_link` | LINK 010, 011, 013, 014 |
| `reopen_with_encoding` | ENC 016 |
| `replace` | ID 028, 031; INL 001, 002, 003, 004, 005, 007, 008, 009, 010, 011, 012, 013, 014, 015, 021, 030, 031, 032, 034, 035, 038; BLK 001, 002, 022; LIST 001, 020, 021, 022, 023, 024; LINK 003, 004, 005, 016, 023; ALERT 002, 003, 007, 008, 009, 011, 013; HTML 003; EOL 007, 008, 009, 019; ENC 002, 005, 009, 011, 021, 022; ESC 016, 017, 020, 021; VIEW 003, 004, 005, 006, 007, 009, 011; TAIL 001, 004, 007, 011 |
| `save` | OPEN 028, 029; ID 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035; INL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035, 036, 037, 038; BLK 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033, 034; LIST 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033; TBL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027; LINK 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022; ALERT 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014; HTML 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016; EOL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022; ENC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 018, 019, 020, 021, 022, 023; ESC 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022; STYLE 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014, 015, 016; VIEW 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012; TAIL 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011, 012, 013, 014 |
| `save_as` | ENC 024, 025, 026, 027 |
| `set_alert_type` | ALERT 004 |
| `set_block` | BLK 003, 004, 005, 006, 007, 008, 009, 027, 034; EOL 018; STYLE 007, 008, 009 |
| `set_code_language` | SRC 010, 011 |
| `set_image` | HTML 010, 011, 012, 013, 014, 015, 016 |
| `set_link` | LINK 001, 002, 007, 008; STYLE 016 |
| `shift_enter` | BLK 032; TBL 018; STYLE 004, 005 |
| `source_replace` | LINK 012, 024; SRC 001, 002, 003, 004, 005, 006, 007, 008, 009, 012, 013, 018, 020, 021, 022 |
| `switch_view` | ID 027, 031, 032; EOL 020, 021; ENC 003, 007, 008, 010, 012, 014, 015, 018, 019; VIEW 001, 002, 003, 004, 005, 006, 007, 008, 009, 010, 011 |
| `table_delete_column` | TBL 013, 015 |
| `table_delete_row` | TBL 010 |
| `table_insert_column` | ID 034; TBL 008, 011 |
| `table_insert_row` | TBL 009, 016, 017, 025, 026 |
| `table_set_align` | TBL 012, 014 |
| `toggle_mark` | ID 029, 031; INL 016, 017, 018, 019, 020, 022, 023, 024, 025, 026, 027, 028, 029, 033; BLK 033; LIST 025; LINK 006, 009, 012, 025; ALERT 012; HTML 001, 002, 003, 004, 005; ESC 001, 002, 005, 018, 019, 022; STYLE 001, 002, 003, 006; VIEW 007, 009; TAIL 013 |
| `toggle_task` | LIST 014, 015 |
| `type` | ID 035; INL 006; LIST 033; EOL 018; ENC 006, 013; ESC 003, 006, 007, 008, 013, 015; TAIL 008, 014 |
| `undo` | ID 028, 029, 030, 031, 032, 033, 034; ENC 022; VIEW 004, 005, 006, 007, 008, 009, 011 |
| `wrap` | BLK 020, 033; LIST 016, 017, 018, 019; STYLE 012, 015 |

Commands without an operation in the contract (Find/Replace, Clear Formatting, the "Code block" paragraph style, editing an inline formula or the text of an autolink) have no cases; see question Q24 in the judgement.

## Notes for the runner

- Text inputs are UTF-8 without BOM; `file_name` defaults to `doc.md`.
- `fixtures/large-2mib.md` is exactly 2,097,152 bytes and `fixtures/large-2mib-plus1.md` exactly 2,097,153 bytes (B19 boundary). Do not let a checkout tool change their line endings (they are LF; mark `fixtures/` as binary).
- Each step is one undo entry (question Q21 asks the user to confirm this reading, which both authors used).
- `T-ALERT-008` selects the text `[!NOTE]` inside a nested quote: by B15 that marker is visible text. A runner that builds its visible text with comrak (which renders nested alerts) must apply the B15 rule.
