# Adversarial test set — MDEdit document core

Written on 2026-11-11 from `1-requirements/REQUIREMENTS.md` (Draft v0.4) and `3-tests/TEST-CONTRACT.md` (v1.0) only. Stance: break the save path.

## Contents

| Path | Content |
|---|---|
| `cases/<area>.json` | 250 cases in 16 files, IDs `A-<AREA>-NNN` |
| `fixtures/` | 14 exact-byte input files (encodings, BOMs, invalid bytes, one 2.4 MB file) |
| `PROPERTIES.md` | 14 property-based tests, `P-A-01` to `P-A-14` |

| Area | Cases | Area | Cases |
|---|---|---|---|
| OPEN | 21 | ALERT | 7 |
| ID | 29 | HTML | 10 |
| INL | 20 | EOL | 12 |
| BLK | 21 | ENC | 20 |
| LIST | 20 | ESC | 13 |
| TBL | 17 | STYLE | 9 |
| LINK | 18 | VIEW | 9 |
| SRC | 15 | TAIL | 9 |

## How the cases use the contract

These are the readings I chose where the contract leaves the JSON shape open. Each is also listed as a specification question below.

- **References in steps.** A block reference goes in `"block"` (also for source blocks: `"block": { "source": 1, "kind": "code" }`), a cell in `"cell"`, an image in `"image": { "image": "alt" }` or `"image": { "image_src": "path" }`. `after` / `before` of `insert_block` and `move_block` take a block reference, which may be a source reference.
- **Fixture paths** are relative to the case file's folder, as the contract says, so they read `../fixtures/x.md`.
- **Typed text is literal.** `type`, `replace`, `cell_replace` and `insert_block` text insert characters. The Markdown-aware typing of §5.3 is out of scope and assumed to be off in the runner.
- **Strengths.** `must`: B1, B2, B7–B9, B11–B18 and meaning (`equivalent_to`). `should`: exact bytes that follow from B4, B3 locality inside a container, and anything flagged as a specification question.
- **`unchanged_except`** ranges include the blank lines next to the edited block whenever a blank line is added or removed, so the result does not depend on how the runner's diff aligns repeated blank lines.
- **Requirement IDs.** Editing commands of §5.1 and §5.2 have no IDs in the requirements; their cases cite F-5 (what is written) or F-6 (in which style).

## Coverage

Requirements in scope (contract §1):

| ID | Cases | Notes |
|---|---|---|
| F-1 | OPEN 018; ID 018 | `.txt` treated as Markdown. `.markdown` has no case of its own: nothing in the specification makes it behave differently. |
| F-3 | OPEN 006; ID 020; INL 016; EOL 008; ENC 001–020 | |
| F-4 | OPEN 006, 020–021; ID 027; BLK 010, 016; TBL 009; SRC 006–007, 014; EOL 001–012; ENC 004, 020; TAIL 001–002, 004, 008–009 | |
| F-5 | 189 cases: OPEN 014–017, 019; ID 001–029; INL 001–009, 011–020; BLK 001–015, 017–021; LIST 001–019; TBL 001–017; LINK 001–018; SRC 001–009, 013, 015; ALERT 001–007; HTML 001–004, 010; EOL 001, 009; ENC 001, 003, 006, 011–014, 016–017, 019–020; ESC 001–002, 004–013; VIEW 001–002, 004, 008–009; TAIL 001–009 | |
| F-6 | INL 010; BLK 004, 006–007; LIST 002–004, 015–017, 020; TBL 008, 011, 014, 016; LINK 004–005, 007, 010–011; SRC 008, 012–013; ESC 003; STYLE 001–009 | |
| F-10 (view on open only) | OPEN 019; VIEW 009 | Performance itself is out of scope. |
| MD-1 | OPEN 011; ID 017; INL 018; SRC 009–011 | |
| MD-2 | OPEN 011; SRC 012 | |
| MD-3 | OPEN 001–007; BLK 007–008, 016–018; SRC 014; STYLE 006 | |
| MD-4 | OPEN 012–013; ID 010; INL 017; BLK 015; HTML 002 | Sanitization is out of scope. |
| MD-5 | ID 014; INL 002–003, 009, 018; BLK 001–003; LIST 009, 012; TBL 002, 013; LINK 006, 008–009, 018; ALERT 004–006; ESC 001–013 | |
| MD-6 | OPEN 011; ID 017; SRC 010–011 | An edit of an existing ```` ```math ```` block has no case (dropped as a near-duplicate of SRC 009); P-A-12 covers it. |
| MD-7 | OPEN 008–010; ALERT 001–007 | |
| IMG-4 | OPEN 013; HTML 005–007, 009 | |
| IMG-5 | HTML 008–010 | Changing `src` or `title` alone: none. Same code path as `alt` (HTML 010); see question 17 for title with width. |
| V-5 | ID 021, 025–026; EOL 010–011; ENC 002; VIEW 001–009 | |
| §5.1 marks | bold INL 012–014, 020; italic INL 010–011; code INL 009; strike: none (trivial `~~`, dropped); underline HTML 001–002, 004; sub/sup HTML 003 | |
| §5.1 / §5.2 blocks | set_block BLK 001–005, STYLE 003–004; wrap BLK 011, LIST 012; lift BLK 012, LIST 009, ALERT 004; indent/outdent LIST 005–008; task LIST 010–011; insert_block: paragraph ESC 003–008, hr BLK 006–007, list LIST 015–017, table TBL 014, code SRC 013, math SRC 011, diagram SRC 012, alert ALERT 003, front matter BLK 016; heading and quote via `insert_block`: none (covered by set_block and wrap) | |
| §5.2 table commands | TBL 004–010, 016; ID 028 | Insert row above the header row and delete the header row: none, the result is not specified. |

Decided behaviours:

| B | Cases |
|---|---|
| B1 | OPEN 019; ID 001–029; BLK 019; ENC 006, 011, 014, 016–017; VIEW 004, 008 |
| B2 | INL 001; BLK 008, 010, 013, 015, 017–018; LIST 001, 011, 013; TBL 001, 012, 017; LINK 005, 014–016; ALERT 001–002, 007; HTML 010; ENC 012–013; VIEW 001–002, 009; TAIL 004–005, 007 |
| B3 | LIST 001–002, 005–007, 010–011, 013–014, 018–019; TBL 004, 006, 010, 016; LINK 016; SRC 001; ALERT 001, 007 |
| B4 | ID 029; INL 001–008, 016–017; LIST 001, 013–014; TBL 001, 003, 015; LINK 001–003, 016; ALERT 002, 007; EOL 001, 009; ENC 001, 003; ESC 011–012; TAIL 001 |
| B5 | INL 009, 011–015, 018–020; BLK 001–005, 011–012, 014; LIST 005–009, 012, 019; TBL 004–005, 007–008, 010; LINK 004, 006, 018; SRC 008; HTML 002; ESC 001–002, 004, 009–010 |
| B6 | BLK 020–021; ENC 008, 015, 019. Thin: the contract does not say which situations raise a fidelity warning (question 19). |
| B7 | OPEN 020–021; ID 027; BLK 016; TBL 009; SRC 007, 014; EOL 001–012; ENC 004, 020; TAIL 002, 009 |
| B8 | BLK 010, 019; TBL 009; SRC 006; EOL 003, 006, 012; TAIL 001–004, 007–009 |
| B9 | OPEN 006; ID 020; EOL 008; ENC 001–020 |
| B10 | INL 010; BLK 004, 006–007; LIST 002–004, 020; TBL 008, 014, 016; SRC 008, 012–013; HTML 004; STYLE 001–008 |
| B11 | OPEN 017; INL 010; BLK 009; LIST 003, 015–017; TBL 011 |
| B12 | LINK 001–005, 007, 010–011; STYLE 009 |
| B13 | INL 002–003, 008–009, 018; BLK 001–003; LIST 009, 012; TBL 002, 013–014; LINK 006, 008–009, 011, 018; SRC 010; ALERT 004–006; HTML 006, 010; ESC 001–013 |
| B14 | OPEN 001–007; BLK 007–008, 016–018; STYLE 006 |
| B15 | OPEN 008–010; ALERT 001–006 |
| B16 | OPEN 013; BLK 013, 020; HTML 001–009 |
| B17 | LINK 012–015; TAIL 006, 008 |
| B18 | OPEN 011–012, 016; LINK 007, 017; SRC 001–007, 009, 013–015; TAIL 005–006 |
| B19 | OPEN 019; ID 021; VIEW 001–002, 009 |
| B20 | ID 025; VIEW 003–008 |
| B21 | OPEN 018; ID 018 |

## Specification questions

Each entry gives the problem, the cases affected and the reading the cases use.

**Contradictions and gaps in the decided behaviour**

1. **B9 detection order makes BOM-less UTF-16 of ASCII text undetectable.** "Valid UTF-8, including pure ASCII" is tested before "UTF-16 without a BOM", and ASCII text in UTF-16 is valid UTF-8 (letters and NUL bytes). The UTF-16 rule can only fire when some character makes the bytes invalid UTF-8. *Cases:* ID-020, ENC-005, ENC-006. *Reading:* the order as written. ENC-005/006 contain "é" so that UTF-8 fails; ID-020 (pure ASCII) checks only the unedited save.
2. **B2 against the meaning of the neighbours.** Some edits change what an untouched neighbour means unless bytes outside the edited block change: deleting the paragraph between two lists merges them (B11 says keep them apart, B2 says do not touch them); appending after an unclosed fence puts the new block inside the code; deleting or inserting a first block can create front matter from existing `---` rules; deleting a paragraph between a list and an indented code block turns the code into list content, and no allowed syntax can separate them. *Cases:* BLK-007, BLK-008, BLK-009, TAIL-005, TAIL-006, property P-A-04. *Reading:* meaning is `must` where an output exists that also satisfies B2 or only adds a line (BLK-007, BLK-008, TAIL-005, TAIL-006); `should` where B2 must be broken (BLK-009).
3. **B14 "exactly `---`" and "byte 0".** Is `--- ` with trailing spaces front matter? Is a file with a UTF-8 BOM before `---` front matter? Is `---` directly followed by `---` (empty) front matter? *Cases:* OPEN-004 (`should`: not front matter), OPEN-006 (`should`: front matter, the BOM is not text), OPEN-005 (`must`: front matter, B14 read literally).
4. **Alert details.** B15 says "follow GitHub" but not whether the type is case-insensitive, nor whether text after the marker on the same line is allowed. *Cases:* OPEN-010 (`should`: `[!note]` is an alert), ALERT-002. *No case* for `> [!NOTE] text`: I believe GitHub shows a plain quote, comrak shows a titled alert.
5. **Zero line endings.** B7 breaks ties in favour of CRLF. A one-line file with no line ending is a three-way tie at zero. *Case:* EOL-012 (`should`: CRLF).
6. **Which line keeps the old ending when a line is split or a line is inserted between two lines** is not decided, so `line_endings` cannot be stated for such edits in mixed files. *Cases:* EOL-002 to EOL-004 and SRC-007 are built so that the position is unambiguous (append at the end, insert before a line of the dominant style).
7. **Ordered-list numbers after an edit.** B3 keeps untouched siblings' bytes; B10 says "incrementing". After a split or a delete in `1. 2. 3.` these conflict, and deleting the first item changes the start number unless siblings are renumbered. *Cases:* LIST-004 checks only meaning; no case for deleting the first item.
8. **"Next free number" for a footnote**: smallest unused number or highest plus one? *Cases:* LINK-012 and LINK-013 use documents where both readings agree.
9. **B1 names undo only.** Is content that returns to the original by a manual inverse edit, or a key that does nothing, also "unchanged"? *Cases:* ID-029, BLK-019 (`should`: identical bytes).
10. **Fidelity warnings (B6).** No list of situations that raise one. *Cases:* BLK-020 (hard break in an ATX heading: `should` warn), BLK-021 (ordinary edit: no warning), BLK-013 (empty paragraph is dropped; no warning checked).
11. **Escaping that Markdown cannot do.** B13 says an accidental extended autolink is broken with a backslash. On GitHub an e-mail autolink is found after escapes are resolved, so `bob\@example.com` may still link; and there is no decided way to keep `$x$` typed as text from becoming math. *No cases* for e-mail addresses or literal dollar pairs. LINK-008, LINK-009 and ESC-013 use `www.` and `https://` forms, which a backslash does break.
12. **Image with a width and a title.** B16's tag has no `title` attribute. Is the title dropped, or is `title="…"` written? *No case.* Related: B16 does not say what happens to other attributes of an existing `<img>` when its width is changed.
13. **A standalone image with a width reparses as an HTML block.** `<img …>` alone on a line is an HTML block in CommonMark, so the editor's own output for a paragraph that holds only such an image is no longer an editable image after reopening. *Case:* OPEN-013 (`should`: `html`, the GitHub parse).
14. **B5 and the no-break space.** "U+00A0 stays `&nbsp;`" — does a literal U+00A0 character in a rewritten block also become `&nbsp;`? *Case:* INL-015 tests only an existing entity.
15. **Source blocks other than fences that new content can break.** B18 lengthens fences. Nothing is decided for a `---` line added inside front matter, a blank line added inside an HTML block, or content with a leading blank line in an indented code block. *No cases;* P-A-12 mentions the last.
16. **Table cell ending in a backslash before a pipe.** `\\|` is "escaped backslash, then delimiter" in cmark-gfm but comrak reads `\|` as an escaped pipe even after a backslash. *Case:* TBL-013: the `must` check only forbids `C:\|`; the `equivalent_to` check is `should` and uses a padded cell.
17. **Save As details.** Does `utf-16le` write a BOM? Does `answer: utf8` write a BOM? *Cases:* ENC-008 and ENC-019 assume UTF-8 without BOM (`should` in ENC-008; `must` in ENC-019 because the text is unedited and was UTF-8 without BOM). No byte check for Save As UTF-16.
18. **2 MB** is not defined as 2,000,000 or 2,097,152 bytes. *Cases:* OPEN-019, VIEW-009 use a 2.4 MB file; there is no boundary case.

**Gaps in the case format**

19. **Field names for references** (block, source block, cell, image) are not given. *Cases:* all that use them. *Reading:* see "How the cases use the contract".
20. **Fixture path base.** The contract says "relative to the case file's folder" and shows `fixtures/x.md`; the brief puts case files in `cases/` and fixtures in a sibling folder. *Cases:* all with `input.file`. *Reading:* `../fixtures/x.md`.
21. **Typing conversions.** Whether `type` and `replace` trigger §5.3 conversions is not stated. *Cases:* INL-002, INL-003, INL-008, ALERT-005, ESC-011, ESC-012 and others. *Reading:* literal text.
22. **No way to address an empty block or an empty document,** and no caret that carries over from one step to the next. Not testable: typing into a new empty list item, Enter in an empty list item leaving the list, typing into a new document in formatted view. *Case:* EOL-008 enters the text of a new document in raw view with `raw_replace` and an empty `find`; it also assumes the runner supplies a file name for the first save.
23. **`status.chars` format.** *Cases:* ENC-008, ENC-009 use an array of one-character strings, in order of first appearance.
24. **`bytes.text` and the BOM.** "Compared after encoding with the file's encoding" does not say whether the BOM is added. There is also no check that sees the output encoding or BOM apart from `bytes`. *Cases:* every ENC case with a BOM or a non-UTF-8 encoding uses `base64`; where the edit is a formatted-view edit this forces `should` (ENC-001, ENC-003), so the `must`-level BOM checks use raw-view edits (ENC-002, ENC-004, ENC-005).
25. **`equivalent_to` normalization** is not defined: whitespace, line endings inside code blocks (comrak keeps CRLF there), whether alerts, math and footnotes are rendered, and how front matter is delimited for the byte comparison. *Cases:* SRC-007 has no `equivalent_to` for this reason; LIST-011 avoids irregular spacing after a checkbox; cases with front matter repeat it byte for byte in `markdown`. A renderer that treats a nested `> > [!NOTE]` as an alert (comrak does) still passes ALERT-004 and ALERT-006, because both sides of the comparison nest the same way.
26. **`unchanged_except` and the diff algorithm.** With repeated blank lines several alignments exist. *Reading:* the check passes if some alignment confines the changes to the ranges; ranges include adjacent blank lines.
27. **`system_ansi` for code page 65001.** No value is given for "the system code page is UTF-8". *No case* for that branch of B9.
28. **`delete_block`, `move_block` and `insert_block` with source blocks as targets.** *Cases:* BLK-015 and TAIL-005 use a source reference in `after`.

## What was verified, and how

A validator in the scratch directory built the JSON files and checked every case. The reference parser was **comrak 0.59** (Rust) with tables, strikethrough, autolinks, task lists, footnotes, alerts, dollar and code math and `---` front matter enabled. pulldown-cmark was not used.

- **Format:** every file parses as JSON; IDs are unique and match their area; every `op` and `check` is one the contract defines, with only the fields it defines (under the field-name reading above); `after_step` points at a save; outline words are from the contract's vocabulary; regular expressions compile.
- **Anchors:** every `select`, `at`, `within` and `containing` text of a formatted-view step occurs in the visible text of the input as comrak sees it (text and code-span nodes; no math, image alt text or HTML), on one line, with enough occurrences. Raw `find` texts occur in the source. For the two cases whose later steps refer to text typed by an earlier step (ID-029, ENC-009) this was checked by hand.
- **Inputs:** every `blocks` outline was compared with comrak's top-level parse. Two differ on purpose, because the contract decides otherwise: OPEN-001 (`...` closer) and OPEN-005 (empty front matter); comrak reads both as thematic breaks. Seven more cases had their input checked the same way without a `blocks` check in the case (TBL-001, -008, -013, -016, ESC-002, ESC-004, STYLE-006).
- **Expectations:** each case with output checks has at least one sample output (the `bytes` text, or a hand-written acceptable output). The validator ran every check of the case against the sample: `unchanged_except` by line alignment, `contains` / `not_contains` / `matches` / `line_endings` directly, and `equivalent_to` by rendering both texts with comrak and comparing the HTML. So every `equivalent_to` text in the set is known to be reachable by at least one output that also passes the other checks of its case.
- **Not verified:** anything against GitHub itself or against a second parser. The fixtures and `base64` expectations come from my own small encoders; I cross-checked them by decoding with Node's `TextDecoder` (all fixtures decode to the intended text, and the fixtures meant to be invalid UTF-8 are rejected by a strict UTF-8 decode). One exception: Node 24 decodes windows-1252 byte `0x80` as U+0080 instead of "€", so the euro byte of ENC-007 was checked in hex only. The `contains` checks of ENC-001, -003, -008 and -015 were not self-checked, because those cases have no text sample. The decoded text of the lossy fixtures was not checked. The behaviour of `[!NOTE] text` and of e-mail autolinks on GitHub is stated from memory; no case depends on it. No case was run against any implementation, since none exists.
- **One deviation from the brief:** the first build of the reference tool downloaded the comrak crates into the default Cargo registry (`%USERPROFILE%\.cargo`) before I redirected `CARGO_HOME` to the scratch directory. Nothing was written to the repository outside this folder.
