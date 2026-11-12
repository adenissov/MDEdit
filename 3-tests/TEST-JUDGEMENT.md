# Test judgement — MDEdit document core

Date: 2026-11-12. Judge of the conformance set (`3-tests/conformance/`) and the adversarial set (`3-tests/adversarial/`), both written against TEST-CONTRACT v1.0. The merged suite is in `3-tests/suite/` and follows contract **v1.1**.

## 1. Summary

- **In:** conformance 250 cases + 14 properties; adversarial 250 cases + 14 properties.
- **Out:** 386 cases (`T-<AREA>-NNN`) and 17 properties (`P-01` … `P-17`). Of the cases, 134 are based on a conformance case, 246 on an adversarial case, 6 were added by the judge; 114 cases absorb one or more duplicates (116 conformance and 4 adversarial cases were merged into another case). Every source case is accounted for in some suite case's `provenance`. Checks: 713 `must`, 204 `should`.
- **Conformance set:** careful and systematic. Clean JSON, every construct and command, consistent B2 ranges, realistic documents and spec examples. Weaknesses: most edit cases are the easy version of a hazard the adversarial set also tests, so 116 of its 250 cases were absorbed; one invalid input (C-HTML-013).
- **Adversarial set:** sharper. Hazard-driven inputs (lazy lines, text that turns into syntax, front matter created by accident, odd encodings, undo across views) found most of the bugs worth finding. Weaknesses: 34 `must` ranges narrower than B2 allows, 24 ranges that could never fail, and two expectations that reject a correct output (A-ESC-006, A-SRC-011).
- **Expectations changed:** 3 wrong `equivalent_to` targets or strengths, 1 invalid input, 1 unjustified fidelity warning, 1 fixture exposed to an ambiguity of B9 v1.1, 38 too-strict locality checks, 24 checks that could not fail (§3). 26 specification questions go to the user (§5).

## 2. Validation

The validator (judge's own, in the scratch directory) checks: JSON parses; every `op`/`check` is in contract v1.1 with exactly its fields; IDs unique and in the right file; `after_step` points at a save; regexes compile; outline words from the vocabulary; every `select`, `at`, `within`, block, source, cell and image ref against the input's visible text, computed with comrak (text and code-span content; no math, alt text, HTML or footnote refs); `raw_replace`/`source_replace` `find` texts in the source; fixture files exist; ranges inside the input.

**Conformance set**

| Finding | Cases | Kind |
|---|---|---|
| The image ref matches nothing: `<img …>` alone on a line is an HTML block (CommonMark start condition 7), not an image | C-HTML-013 | error in the case (fixed, §3) |
| `select: "[!NOTE]"` is not visible text under comrak, which renders the nested quote as an alert | C-ALERT-007 | not an error: B15 makes the marker visible text; the runner must follow B15 (suite README) |
| Fixture paths written `../fixtures/x.md` (v1.0 reading) | 18 cases (C-ENC-001…012, 016–018, C-OPEN-018, C-OPEN-019, C-VIEW-008) | converted |
| Source-block refs merged into the step (`source`, `kind`, `source_containing`) | 17 cases (C-SRC-001…010, 013, 015, 016, 018–020, C-LINK-009) | converted to `block: {…}` |
| Cell refs as `table`/`row`/`col` on the step | C-TBL-001, 002, 003, 011, 014 | converted to `cell: {…}` |
| Image refs as a string | C-HTML-009…014 | converted to `image: {alt}` |
| Empty block addressed as `containing: ""` | C-EOL-012, C-TAIL-009 | converted to `{empty: true, kind}` |

No JSON, ID, field, `after_step` or regex errors.

**Adversarial set**

| Finding | Cases | Kind |
|---|---|---|
| Anchor `brownx` is text typed by the previous step | A-ID-029 | not an error (checked by hand) |
| Fixture paths written `../fixtures/x.md` | 21 cases (A-ENC-001…017, A-ID-020, A-OPEN-006, A-OPEN-019, A-VIEW-009) | converted |
| Image refs as `{image}` / `{image_src}` | A-HTML-008, 009, 010 | converted to `{alt}` / `{src}` |
| Fixture `cp1251.md` has even length and no zero byte; read literally, B9 v1.1 can detect it as UTF-16 LE | A-ENC-010, A-ENC-011 | replaced (§3, Q2) |
| `raw_replace` with an empty `find` (undefined in the contract) | A-EOL-008 | rewritten with v1.1 refs |

No JSON, ID, field, `after_step` or regex errors. The merged suite validates with no errors. Three validator notes remain, all checked by hand: T-ALERT-008 (the B15 row above), T-ID-035 (the A-ID-029 row above) and T-EOL-018, whose third step refers to a heading created by its first two steps.

## 3. Wrong or weakened expectations

| Case (suite ← source) | Problem | Evidence | What I did |
|---|---|---|---|
| T-ESC-010 ← A-ESC-006 | The `equivalent_to` target keeps `\[x]: http://y`. `http://y` is an extended autolink, so B13 requires the writer to break it; a correct output then renders differently from the target and fails. | comrak renders `<a href="http://y">` for the target; the correct `http\://y` renders as text | Target changed to `\[x]: http\://y`. The old (wrong) output is now rejected; the correct one passes. |
| T-SRC-014 ← A-SRC-011, C-SRC-011 | `equivalent_to` (must) forces the three-line `$$` form. `$$x_1 = y_2$$` on one line is valid (MD-6) but renders differently, because the contract normalises no whitespace inside text. | comrak: `<span data-math-style="display">x_1 = y_2</span>` vs `…display">\nx_1 = y_2\n</span>` | `equivalent_to` → should; `must` keeps `contains`, `matches` `\$\$\n?x_1 = y_2\n?\$\$`, `not_contains` ```` ``` ```` (from C-SRC-011), and a prefix check. Q22. |
| T-HTML-009 ← A-HTML-007 | `equivalent_to` on raw inline HTML is a byte comparison of the tag; `&#34;` for the quote, or an unescaped `>`, `<`, `&` (valid HTML and valid CommonMark attribute values), fail. | raw HTML is passed through verbatim by the renderer | `equivalent_to` → should; added a `must` regex that requires the quote as a character reference and accepts the other spellings. |
| T-HTML-014 ← C-HTML-013 | Input `<img src="p.png" alt="P" width="100">` alone on a line is an HTML block, so the `image` ref matches nothing: the case is broken. | comrak outline `html`; CommonMark start condition 7 | Input given leading text (`Size: <img …>`). Related: Q9. |
| T-BLK-032 ← A-BLK-020 | Expects a fidelity warning for a hard break in a **level-1** ATX heading; but Setext can hold a hard break (`Alpha\` / `beta` / `===`), so B6 does not imply a warning. | B6: warning only when Markdown cannot express it | Input changed to a level-3 heading, where only `<br>` could express it (not allowed by B16). Warning stays `should` (Q10). |
| T-ENC-015, T-ENC-016 ← A-ENC-010, A-ENC-011 | The 24-byte windows-1251 fixture has no zero bytes and even length; B9 v1.1 read literally ("the zero bytes … sit almost only at odd offsets", vacuously true) plus a successful strict decode gives UTF-16 LE. | strict UTF-16 LE decode of those bytes succeeds (no surrogates), checked | New 25-byte fixture `judge-cp1251.md`; base64 recomputed with an independent encoder. Q2. |
| 34 cases (list below) ← adversarial | `unchanged_except` (must) excludes the blank lines that separate the edited block from its neighbours, which B2 explicitly allows to change. A correct implementation that normalises a separating blank line fails. | B2 text; judge's B2-range scan from comrak source positions | Ranges widened to the B2 range. Trailing blank lines at the end of the file were not added (B8 protects them, so `[1,1]` in A-TAIL-009 stays). |
| T-TBL-005, 016, 017, 026 ← A-TBL-003, 009, 010, 016 | `must` range is one row of a table: rows are siblings inside one top-level block, so this is B3 (should), not B2. | B2/B3 text | → should; A-TBL-010 also gets the `must` B2 range `[1,4]` (the quote). |
| 24 cases (list below) ← adversarial | `unchanged_except` range covers every input line: it cannot fail. | line count | Removed, or for insertions after a one-line document replaced by a `must` prefix `matches` (B2). |
| T-TBL-025 ← C-TBL-011 | `must` regex on the untouched rows of the table. | B3 is should | → should. The B10 regex on the new row stays `must`. |
| T-LIST-008 ← C-LIST-005 | `must` regex requires 2–3 spaces before the nested item; 4 also nests and B10 does not fix the nesting width. | CommonMark list rules | → should. Q23. |
| T-STYLE-009 ← A-STYLE-004 | `must` `## para ##` fixes the number of closing hashes; B10 infers closing hashes, not their count. | B10 table | → should; added `must` `\n## para #+\n$`. Q23. |
| T-STYLE-011 ← A-STYLE-005 | `must` `~~~~py` forbids a space before the info string, which B10 does not decide. | B10 table | → should; added `must` `\n~~~~ ?py\nx\n~~~~\n$`. |
| T-LINK-019 ← C-LINK-014 | Regex required exactly one blank line before the new footnote definition. | B17 does not fix spacing | Allows one or more. |
| T-EOL-007 ← C-EOL-007 | `line_endings` must; the adversarial set reads the same rule as should. | conflict | → should until Q4 is answered. |
| T-TAIL-002 ← C-TAIL-002 | CRLF must for a file with no line endings; the adversarial set reads it as should. | conflict | → should until Q1. |
| T-ENC-025 ← A-ENC-019 | Exact bytes (no BOM) after `answer: utf8` are `must`; whether a BOM is written is undecided. | contract silent | → should; added `must` `contains`, `should` `output_encoding`. Q7. |
| T-ALERT-003 ← A-ALERT-002 | Title says the block is an alert; comrak reads `>[!note]` (no space after `>`) as a plain quote, GitHub probably as an alert. | comrak output | Retitled neutrally; the checks hold either way. Q6. |
| T-EOL-018 ← A-EOL-008, C-EOL-012 | `raw_replace` with an empty `find` is undefined; v1.1 can address the empty paragraph and the caret. | contract §5 | Steps rewritten; exact bytes dropped (the final line ending of a new document is open, Q1); `output_encoding` added. |
| P-CONF-06 | Oracle "deleting any single added backslash changes the rendering" rejects the correct `\*stars\*` (removing one of the pair still renders literally). | logic | Replaced by the P-A-06 oracle (P-07). |
| P-CONF-09 | B9 in v1.0 order; example `"# a\n"` UTF-16 BE expected as UTF-8. | contract v1.1 | Updated (P-10). |
| P-CONF-13 | "Outer-pipe usage equals the original table's" fails the correct output when a column delete leaves one column (A-TBL-008). | comrak: `a\n--\n1` is a heading | Exception added (P-15). |

Too-narrow ranges widened (34): T-INL-001, 004, 014; T-BLK-005, 006, 007, 008, 009, 020, 027, 032, 033; T-LIST-007; T-TBL-027; T-LINK-003, 004, 005, 006, 008, 009, 017, 021, 023; T-SRC-011; T-ALERT-003, 004; T-EOL-008, 019; T-ESC-021; T-STYLE-001, 008, 009, 016; T-TAIL-001.

Ranges that could not fail (24): T-INL-003, 005, 006, 021, 026, 030, 031; T-TBL-003, 012, 023, 024; T-SRC-014, 015, 017; T-ALERT-006, 011, 013; T-HTML-005, 006, 012; T-ESC-004, 009, 018, 020.

**Strengthened** (a decided rule made the check `must`, or a check could not see the rule): T-LIST-030 ← A-LIST-020 and T-TBL-026 ← A-TBL-016 regexes should → must (B10); T-SRC-004 ← A-SRC-003 fence regex should → must (B18); T-SRC-008 ← A-SRC-006 regex no longer allows a final line ending (B8); T-LIST-027/028 ← A-LIST-015/016 gained `must` marker regexes (B11; `equivalent_to` cannot tell `*` from `+` or `.` from `)`); T-BLK-011 gained the B10 default `---`; T-BLK-017 ← C-BLK-011 gained its B2 range; T-ID-024 ← A-ID-020 gained `detected: utf-16le` (v1.1 B9); eight ENC cases gained `output_encoding` (v1.1).

## 4. Duplicates merged

Format: suite number: base case ← cases merged into it. When two cases caught the same bug, the stronger one is the base and the other's distinct checks or input lines were added to it (inputs of unedited-save cases were concatenated, which cannot invalidate `bytes_equal_input`).

| Area | Merges |
|---|---|
| OPEN | 006: A-OPEN-018 ← C-OPEN-004; 009: A-OPEN-001 ← C-OPEN-007; 010: A-OPEN-002 ← C-OPEN-008; 011: A-OPEN-003 ← C-OPEN-009; 016: A-OPEN-008 ← C-OPEN-010; 019: C-OPEN-011 ← A-OPEN-011 (inputs combined); 022: A-OPEN-017 ← C-OPEN-013; 023: A-OPEN-015 ← C-OPEN-014; 024: A-OPEN-014 ← C-OPEN-015; 025: A-OPEN-016 ← C-OPEN-016; 029: C-OPEN-018 ← A-OPEN-019 |
| ID | 003: A-ID-001 ← C-TAIL-006; 004: A-ID-002 ← C-ID-011; 008: A-ID-005 ← C-ID-008; 010: A-ID-007 ← C-ID-004; 011: A-ID-008 ← C-ID-015; 012: A-ID-009 ← C-ID-007; 015: A-ID-011 ← C-ID-010; 018: A-ID-014 ← C-ID-009; 021: A-ID-017 ← C-ID-006; 027: A-ID-021 ← C-VIEW-006; 028: A-ID-022 ← C-ID-012; 029: A-ID-023 ← C-ID-013; 030: A-ID-024 ← C-ID-014 |
| INL | 005: A-INL-004 ← C-INL-001; 013: C-INL-008 ← A-INL-006; 014: A-INL-007 ← C-INL-009; 023: A-INL-010 ← C-STYLE-003; 028: A-INL-014 ← C-STYLE-018; 029: A-INL-015 ← C-ESC-012; 031: A-INL-017 ← C-INL-020 |
| BLK | 011: A-BLK-006 ← C-BLK-008; 020: A-BLK-011 ← C-BLK-005; 021: A-BLK-012 ← C-BLK-006; 024: A-BLK-014 ← C-INL-021; 025: A-BLK-015 ← C-BLK-014; 026: A-BLK-016 ← C-SRC-017; 027: A-BLK-017 ← C-BLK-015 |
| LIST | 001: A-LIST-001 ← C-LIST-001; 009: A-LIST-005 ← C-LIST-006; 012: A-LIST-008 ← C-LIST-007; 013: A-LIST-009 ← C-LIST-012; 014: A-LIST-010 ← C-LIST-008; 026: A-LIST-018 ← C-LIST-013; 027: A-LIST-015 ← C-STYLE-012; 028: A-LIST-016 ← C-STYLE-013; 030: A-LIST-020 ← C-STYLE-014, C-STYLE-015 |
| TBL | 004: A-TBL-002 ← C-TBL-003; 012: A-TBL-006 ← C-TBL-008; 013: A-TBL-007 ← C-TBL-007; 018: A-TBL-011 ← C-TBL-012 |
| LINK | 002: A-LINK-010 ← C-LINK-002; 003: A-LINK-001 ← C-LINK-004; 005: A-LINK-003 ← C-LINK-003; 008: A-LINK-005 ← C-LINK-006; 012: A-LINK-007 ← C-LINK-009; 017: A-LINK-012 ← C-LINK-012; 018: A-LINK-013 ← C-LINK-013; 022: A-LINK-015 ← C-LINK-016; 023: A-LINK-016 ← C-LINK-017; 024: A-LINK-017 ← C-SRC-018 |
| SRC | 001: A-SRC-015 ← C-SRC-001; 002: A-SRC-002 ← C-SRC-002; 003: A-SRC-001 ← C-SRC-003; 004: A-SRC-003 ← C-SRC-004; 006: A-SRC-004 ← C-SRC-006; 009: A-SRC-007 ← C-SRC-020; 011: A-SRC-008 ← C-SRC-008; 012: A-SRC-009 ← C-SRC-009; 014: A-SRC-011 ← C-SRC-011; 017: A-SRC-012 ← C-SRC-014; 021: A-SRC-014 ← C-SRC-016 |
| ALERT | 004: A-ALERT-001 ← C-ALERT-003; 006: A-ALERT-003 ← C-ALERT-005; 013: A-ALERT-007 ← C-ALERT-009 |
| HTML | 001: A-HTML-001 ← C-HTML-001; 003: A-HTML-002 ← C-HTML-003, C-HTML-004; 004: A-HTML-003 ← C-HTML-005, C-HTML-006; 006: A-HTML-005 ← C-HTML-008; 010: A-HTML-009 ← C-HTML-009; 011: A-HTML-008 ← C-HTML-010; 012: A-HTML-010 ← C-HTML-011 |
| EOL | 015: A-EOL-006 ← C-EOL-010; 018: A-EOL-008 ← C-EOL-012 |
| ENC | 002: A-ENC-001 ← C-ENC-002; 005: A-ENC-003 ← C-ENC-004; 008: A-ENC-005 ← C-ENC-006; 009: C-ENC-007 ← A-ENC-006; 013: A-ENC-008 ← C-ENC-012; 015: A-ENC-010 ← C-ENC-009; 016: A-ENC-011 ← C-ENC-010, C-ENC-018; 020: A-ENC-014 ← C-ENC-016; 021: A-ENC-015 ← C-ENC-017; 024: A-ENC-018 ← C-ENC-015; 025: A-ENC-019 ← C-ENC-013; 026: A-ENC-020 ← C-ENC-014 |
| ESC | 001: A-ESC-001 ← C-ESC-001, C-ESC-002; 002: A-ESC-002 ← C-ESC-003 |
| STYLE | 001: A-STYLE-001 ← C-STYLE-001; 004: A-STYLE-008 ← C-STYLE-005; 005: A-STYLE-007 ← C-STYLE-006; 009: A-STYLE-004 ← C-STYLE-008; 010: A-STYLE-006 ← C-STYLE-009; 011: A-STYLE-005 ← C-STYLE-010; 016: A-STYLE-009 ← C-LINK-011 |
| VIEW | 003: A-VIEW-002 ← C-VIEW-002; 004: A-VIEW-003 ← C-VIEW-003; 008: A-VIEW-007 ← C-VIEW-004; 009: A-VIEW-008 ← C-VIEW-005, C-VIEW-010; 012: A-VIEW-009 ← C-VIEW-008 |
| TAIL | 001: A-TAIL-001 ← C-TAIL-001; 003: A-TAIL-002 ← C-TAIL-003; 005: A-TAIL-003 ← C-TAIL-005; 006: A-TAIL-004 ← C-TAIL-007 |

Properties: P-01 ← P-CONF-01, P-A-01; P-02 ← P-CONF-02, P-A-02; P-03 ← P-CONF-03, P-A-03; P-04 ← P-CONF-04, P-A-04; P-05 ← P-CONF-05; P-06 ← P-CONF-06 (part 1), P-A-05; P-07 ← P-A-06, P-CONF-06 (part 2); P-08 ← P-CONF-07, P-A-07; P-09 ← P-CONF-08, P-A-14; P-10 ← P-CONF-09; P-11 ← P-CONF-10, P-A-08; P-12 ← P-A-09; P-13 ← P-CONF-11; P-14 ← P-CONF-12, P-A-12; P-15 ← P-CONF-13, P-A-11; P-16 ← P-A-13; P-17 ← P-CONF-14, P-A-10.

## 5. Conflicts and specification questions for the user

Questions that v1.1 answers are closed and not repeated: reference field names, `width` type, empty-block and caret addressing, B9 order, `system_ansi` for 65001, `status.chars` format, `bytes` and the BOM, `output_encoding`, how `equivalent_to` and `unchanged_except` are computed, fixture path base, the 2 MiB threshold, typing without syntax conversion, nested alerts and the `...` closer in the reference renderer, source refs as `after`/`before` targets and in `delete_block`. Q1 and Q4 are conflicts between the two sets; the others are open in one set or were found by the judge. "Status" says how the suite treats the affected checks until the user answers.

1. **Line endings of a file that has none, and the end of a new document.** A one-line file has 0 LF, 0 CRLF, 0 CR: does the tie rule give CRLF? Does a new document, or text typed into an empty file, end with a line ending? *Cases:* T-TAIL-002, T-EOL-022, T-TAIL-008, T-EOL-018. *Conformance:* B7 literally, CRLF (must). *Adversarial:* CRLF, but "probably not meant for this" (should). *Recommendation:* CRLF for files with no line ending (consistent with "new documents use CRLF"); new documents end with a final CRLF; an existing file without a final line ending keeps none (B8). *Status:* `should`; regexes accept both final forms.
2. **B9 v1.1 wording of the UTF-16 test.** Read literally, a buffer with no zero byte satisfies "the zero bytes … sit almost only at odd offsets", so every even-length ASCII or single-byte file whose strict UTF-16 decode succeeds would be UTF-16. "Almost only" has no tolerance, and LE says "almost only" while BE says "only". *Cases:* T-ENC-015, T-ENC-016 (fixture replaced), P-10. *Found by:* judge. *Recommendation:* require zero bytes to be present (for example at least one per 64 bytes of the sample), state the tolerance (for example ≥ 95 % on one parity) and use it for both byte orders. *Status:* the suite avoids the gap (single-byte fixtures have odd length; UTF-16 fixtures have zero bytes on one parity only); checks are `must`.
3. **B2 against the meaning of neighbouring blocks.** Some edits change what an untouched neighbour means unless bytes outside the edited block change: deleting the paragraph between two `-` lists merges them; deleting a paragraph between a list and an indented code block turns the code into list content; appending after an unclosed fence; deleting or inserting a first block can create front matter. *Cases:* T-BLK-014 (should), T-BLK-012, T-BLK-013, T-TAIL-009, T-TAIL-010 (must: an output that satisfies both exists), P-04. *Adversarial:* meaning `must` where B2 can also be met, `should` where it cannot. *Recommendation:* meaning wins; allow the smallest change to the neighbour (switch the second list's marker, close the fence) as an explicit exception to B2, and warn (B6) where nothing works. *Status:* as authored.
4. **Does B7 "untouched line" cover an unchanged line inside an edited block?** *Cases:* T-EOL-007 (C-EOL-007), T-EOL-008 (A-EOL-001), P-08. *Conformance:* yes, `must`. *Adversarial:* only `should`, because a rewritten block (B5) may be written with the dominant ending. *Recommendation:* yes: any line whose content is unchanged keeps its own ending, also inside a rewritten block. *Status:* `should`.
5. **Front matter boundaries.** Does a UTF-8 BOM before `---` count as "byte 0" (both sets)? Is `--- ` with a trailing space "exactly `---`"? Is `---` directly followed by `---` (empty) front matter? *Cases:* T-OPEN-014 (should), T-OPEN-012 (should), T-OPEN-013 (must). *Recommendation:* the BOM is not text, so front matter after a BOM counts; "exactly" means no trailing spaces; empty front matter counts. *Status:* as authored.
6. **Alert details.** Is the type case-insensitive (`[!note]`)? Is text after the marker on the same line allowed? Is `>[!NOTE]` without a space an alert (comrak says no)? *Cases:* T-OPEN-018 (should), T-ALERT-003. *Recommendation:* follow GitHub: case-insensitive, marker alone on its line, the space after `>` optional. *Status:* `should`; no case for text after the marker.
7. **BOM on Save As UTF-16 and after "switch to UTF-8".** *Cases:* T-ENC-027 (judge), T-ENC-013, T-ENC-025. *Both sets:* no BOM after `answer: utf8` (adversarial: `must` in A-ENC-019). *Recommendation:* Save As `utf-16le`/`utf-16be` writes a BOM; switching to UTF-8 writes UTF-8 without BOM, like new documents. *Status:* `should`.
8. **Image with a width and a title.** B16's tag has no `title`. Is the title dropped (with a warning) or written as `title="…"`? What happens to other attributes of an existing `<img>` when its width changes? *Cases:* T-HTML-015. *Recommendation:* write `title="…"` after `width` (GitHub renders it) and keep unknown attributes. *Status:* the regex accepts both.
9. **A standalone image with a width reparses as an HTML block.** MDEdit's own output for a paragraph that holds only `<img …>` is an HTML block on reopen, so the image is no longer editable as an image (IMG-5). *Cases:* T-OPEN-027 (should), T-HTML-010, T-HTML-014. *Recommendation:* MDEdit recognises an HTML block that consists only of a B16 `<img>` tag as an image paragraph. *Status:* `should`.
10. **Which situations raise a fidelity warning (B6)?** *Cases:* T-BLK-032, T-BLK-034 (judge), T-BLK-033. *Recommendation:* list them in the contract; at least: a hard or soft break in a heading that cannot hold it, a title on an image with a width (if dropped), content that cannot be put in a source block. *Status:* expected warnings `should`; "no warning on an ordinary edit" stays `must`.
11. **"Next free number" for a footnote.** Smallest unused number or highest plus one; do named labels count? *Cases:* T-LINK-017, T-LINK-018, T-LINK-019. *Recommendation:* highest numeric label among references and definitions plus one; named labels ignored. *Status:* the cases agree under both readings (a number used only by a definition is taken).
12. **Ordered-list numbers after structural edits.** Renumber untouched siblings after a split or delete (B3 vs "incrementing")? Start number of a list created by indenting an ordered item? *Cases:* T-LIST-004, T-LIST-006, T-LIST-026. *Recommendation:* untouched items keep their bytes; new items follow B10; a new nested list starts at 1. *Status:* meaning only.
13. **Aligned tables and in-place cell edits.** B4 (only changed characters) vs B10 ("aligned"). *Cases:* T-TBL-001, T-TBL-024. *Recommendation:* B4 for cell text edits; realign only rows a table command rewrites. *Status:* `should`.
14. **Reference links.** Both sets read B12 the same way for a changed target (the link becomes inline, the shared definition stays): please confirm. Open: a link whose definition was deleted but which is never rewritten becomes literal text on reopen. *Cases:* T-LINK-008, T-LINK-012. *Recommendation:* confirm; when a definition is deleted, rewrite the links that used it as inline links. *Status:* confirmed reading is `must`; the open part has no case.
15. **Source-block content that breaks the block other than through a fence.** A `---`/`...` line in front matter, a blank line in an HTML block, `$$` inside a math block, a first blank line in indented code. *Cases:* none; P-14. *Recommendation:* turn indented code into a fenced block; otherwise write the closest text and warn (B6). *Status:* property reports these at `should`.
16. **Escapes Markdown cannot do.** An e-mail address after its link is removed (`bob\@x.com` still links on GitHub?); literal `$x$` typed as text. *Cases:* none. *Recommendation:* `\$` for literal dollars; for e-mail text, escape a character before the `@` and verify on GitHub. *Status:* no case.
17. **A literal U+00A0 in a rewritten block.** B5 keeps `&nbsp;`; does a literal no-break space become `&nbsp;`? *Cases:* T-INL-029 checks only an existing entity. *Recommendation:* yes. *Status:* no case.
18. **Which line keeps the old ending when a line is split in a mixed file?** *Cases:* built to avoid it (T-EOL-010, T-SRC-009). *Recommendation:* the first half keeps the old ending; the new one is dominant. *Status:* no case depends on it.
19. **B1 names only undo.** Is content restored by a manual inverse edit, or a key that changes nothing, "unchanged"? *Cases:* T-ID-035, T-BLK-031. *Recommendation:* yes: compare with the original content and write the original bytes. *Status:* `should`.
20. **Table cell ending in a backslash.** `|C:\\|2|` is "escaped backslash, then delimiter" in cmark-gfm but one cell in comrak. *Cases:* T-TBL-021. *Recommendation:* pad cells with a space so all parsers agree; ask the contract owner whether comrak or GitHub is the reference here. *Status:* `equivalent_to` `should`.
21. **Is each step one undo entry?** Both sets assume `undo` reverts exactly one step, including a `replace` or a `raw_replace` that types several lines. *Cases:* every undo case (ID, VIEW, ENC 022). *Found by:* judge. *Recommendation:* yes; the runner groups the keystrokes of one step into one history entry. *Status:* `must` (both authors agree).
22. **Math whitespace in `equivalent_to`.** The contract normalises no whitespace inside text, so `$$x$$` and the three-line form are not equivalent, though both are valid. *Cases:* T-SRC-014. *Found by:* judge. *Recommendation:* normalise leading and trailing whitespace inside math spans in contract §6. *Status:* `should`.
23. **Granularity of B10.** Number of closing hashes, the space before an info string, the indentation of a nested list. *Cases:* T-STYLE-009, T-STYLE-011, T-LIST-008. *Found by:* judge. *Recommendation:* closing hashes as many as the level; no space; a nested item at the parent's content column. *Status:* exact forms `should`, the decided part `must`.
24. **Missing operations and checks.** No step for Find/Replace, Clear Formatting, the "Code block" paragraph style, editing an inline formula or the text of an autolink; no check that the file on disk is unchanged after `needs-encoding-choice`, `needs-lossy-confirm` or `cancel`. *Cases:* none. *Recommendation:* add `find_replace`, `clear_formatting`, `set_block to: code`, `set_math`, and a `file_unchanged` check. *Status:* not covered.
25. **Editing semantics the contract does not define.** Backspace at the start of a paragraph joins without a space; outdenting an item makes its following siblings its children; Enter may leave a trailing space on the first half. *Cases:* T-BLK-024, T-LIST-012, T-LIST-002…005. *Recommendation:* confirm (this is what common editors do). *Status:* `must` where both readings agree; trailing spaces accepted either way.
26. **Requirement IDs for §4 and §5.** Constructs and commands have no IDs, so cases cite F-5 or F-6. *Recommendation:* give §4.1, §4.2, §5.1 and §5.2 items IDs. *Status:* format only.

## 6. Gaps filled

| Case | Why |
|---|---|
| T-OPEN-028 ← C-OPEN-019 (new fixture) | B19 v1.1 boundary: exactly 2,097,152 bytes opens in formatted view. The old 1.9 MB fixture could not catch a 2,000,000 or `>=` threshold. |
| T-OPEN-029, T-VIEW-012 (new fixture) | 2,097,153 bytes opens in raw view; replaces the 2.2 MB and 2.4 MB fixtures. |
| T-ID-024 (added check) | v1.1 B9 order: ASCII-only UTF-16 LE without BOM is UTF-16. |
| T-ENC-010 (judge) | Same for UTF-16 BE, with a raw edit saved without a BOM. |
| T-ENC-027 (judge) | No case saved as UTF-16 (F-3 Save As). BOM `should` (Q7). |
| T-HTML-016 (judge) | IMG-5: no case edited an image title. |
| T-BLK-034 (judge) | B6 was thin: a two-line paragraph turned into a level-3 heading must save without losing text. |
| T-LIST-033 (judge) | Contract §5.2: Enter in an empty list item leaves the list; addressable only with v1.1's `"at": "caret"`. |
| T-TAIL-014 (judge) | B21 had parsing and unedited-save cases only; an edited `.txt` is escaped like `.md`. |

## 7. Strengths of each set

**Conformance found what the adversarial set missed:** the full construct and command matrix (strikethrough, autolinks, alignment `none`, column insert, delete table, delete list, first footnote, removing a reference link keeps its definition); the B10 defaults one by one (`**`, `*`, `~~`, ATX, `---`, `1.`, `- [ ]`, aligned new table); info strings with a space and inline math staying inline (T-OPEN-019); code page 65001 (T-ENC-017); `.markdown`; a lone-CR file with an insertion and insertions in the middle of mixed files (T-EOL-004…006); Setext level 1 for a new heading, majority bullet over three lists, content indent from the marker width; realistic documents (README, CRLF meeting notes), CommonMark spec examples with tabs and odd definitions, Unicode normalisation traps (T-ID-026); a nested quote with a lazy line; formatted undo after raw edits (T-VIEW-011). Its B2 ranges were all correct.

**Adversarial found what the conformance set missed:** edits that turn text into syntax (`-` on a lazy line, `===`, `--|--`, `[!TIP]`, `[d]` with a matching definition, entities that decode to syntax, `#` at the end of a heading, `1. Intro` as a paragraph); front matter created by inserting or deleting a rule; the third bullet marker between two lists; nesting under wide, two-digit and tab-indented markers; short rows, extra cells and one-column tables; reference links whose label is the text (shortcut, collapsed, case-insensitive); a footnote number taken only by a definition; trailing link definitions without a final line ending; unclosed fences at the end of the file; `\r\r\n`, lone-CR dominance and conversion traps; the euro byte, the unassigned 0x81, odd-length UTF-16, cancel and undo on the encoding questions, raw edits at a BOM; redo and two-step undo across views; "no warning on an ordinary edit".

## 8. Remaining gaps

- Commands without a contract operation (Q24): Find/Replace, Clear Formatting, "Code block" style, inline-formula edits, autolink text edits; and no check that nothing is written after `needs-*` or `cancel`.
- No case for: inserting a row above the header or deleting the header row (unspecified); deleting the first item of an ordered list (Q12); text after an alert marker (Q6); links whose definition is deleted without a rewrite (Q14); content that breaks a non-fence source block (Q15); e-mail and dollar escapes (Q16); a literal U+00A0 (Q17).
- The "unmapped system code page" branch of B9: `system_ansi` takes WHATWG labels, so no unmapped page can be simulated.
- Save As UTF-16 BE; an edit after `reopen_with_encoding`; `set_alert_type` to each of the five types (one is tested).
- The properties are specifications; none is implemented yet.

## 9. Verification log

Tools (in the judge's scratch directory, built by the judge): a Rust tool on **comrak 0.59.0** with tables, strikethrough, autolinks, task lists, footnotes, alerts, `$` and code math, raw HTML; front matter cut by the judge's own B14 splitter; HTML normalised as contract §6 says (sorted attributes, LF, whitespace between block tags dropped, text and `pre` untouched); `unchanged_except` as a minimal line diff that passes when any minimal alignment fits (stricter than the adversarial author's greedy matcher); an independent encoder for windows-1251/1252 (WHATWG table, since Node maps byte 0x80 to U+0080) and UTF-16. `CARGO_HOME` was in the scratch directory. pulldown-cmark was not used. The authors' tools were read but not trusted; their sample outputs were only used as candidate outputs and checked with the judge's tools.

Checked:
- **Every `blocks` outline** in both sets and in the suite against comrak plus B14 and link-definition groups: no mismatch (the fixture-based ones, T-OPEN-014 and T-ENC-009, by hand after decoding).
- **Every case with a text input and output checks** (291 in the suite; 189 + 177 in the sources): at least one candidate output (the `bytes` text, an author's sample, or a judge sample) passes every `must` check. No `gfm_quirks` setting changed any verdict.
- **Independent outputs:** for a seeded random sample of 16 of the 164 suite cases without an exact-bytes expectation (10 %), the judge wrote 19 outputs, including alternative valid spellings; all pass.
- **Rejection probes:** 20 wrong outputs for the changed cases (old wrong targets, `+` instead of `*`, closing hashes dropped, final line ending added, LF in a new document, needless escapes, …): each is rejected by a `must` check.
- **Parsing subtleties probed with comrak:** `www\.` and `https\://` are not linked, `http://y` is; `$$x$$` vs the three-line form; `<img>` alone is an HTML block; `\\|` in a compact table cell; a footnote definition directly after a paragraph; one-column tables with and without pipes; `>[!note]` vs `> [!note]`; a table interrupting a paragraph; the B13 examples at the start of paragraph lines.
- **Encoding cases:** every fixture decoded and inspected in hex; every `base64` expectation recomputed by applying the edit to the decoded text and re-encoding; `chars` lists recomputed; the judge's own B9 v1.1 detection agrees with every `detected` expectation.
- **Large files:** sizes exactly 2,097,152 and 2,097,153 bytes, valid UTF-8, LF only; the raw edit of T-VIEW-012 changes exactly line 45,591.

Not checked:
- GitHub itself or cmark-gfm: where comrak and GitHub may differ (Q6, Q16, Q20) the suite keeps those checks at `should` or avoids them.
- Status, fidelity-warning, `output_encoding` and `detected` expectations have no rendered output; they were checked against the contract text, and the encodings by simulation.
- The step semantics (what `enter`, `lift`, `outdent` do in the editor model) cannot be verified without an implementation; they were reviewed against the contract and common editor behaviour (Q21, Q25).
- The property descriptions were reviewed, not executed.

## 10. Resolution (2026-11-12)

The product owner accepted all 26 recommendations of §5 (`1-requirements/Interview3.txt`). They are written into requirements Draft v0.5, contract v1.2 and the suite. Suite: 386 → 408 cases (22 added, provenance `["v1.2"]`), checks 713 `must` / 204 `should` → 824 / 179, properties 17 (P-02, P-03, P-04, P-05, P-06, P-07, P-08, P-10, P-11, P-13, P-14, P-15, P-16 updated). Expectations changed in 31 existing cases; 147 existing cases gained `CMD-n` requirement IDs (Q26); no input or step of an existing case changed. §1–§9 above describe the suite as merged (v1.1).

| Q | What changed | Cases |
|---|---|---|
| 1 | B7: a file with no line ending is a 0–0–0 tie, so CRLF; new documents end with a final CRLF. B8: an existing file without a final ending keeps none, an empty file included. F-4. | T-TAIL-002 (regex CRLF only; `line_endings`, `bytes` → must), T-EOL-022 (CRLF regex → must), T-TAIL-008 (`^Hello$`; `line_endings` → must), T-EOL-018 (final CRLF required) |
| 2 | B9: UTF-16 without BOM needs ≥ 1 zero byte per 64 bytes of the sample (first 65,536 bytes) and ≥ 95 % of them on one parity, same tolerance for LE and BE. Every existing `detected` expectation re-checked under the new rule: none changes. | new T-ENC-028 (even-length windows-1251, no zero byte), T-ENC-029 (128-byte UTF-8 with one NUL); P-10 |
| 3 | B2 exception "meaning wins": the smallest change to the neighbour (later list switches marker, indented code is fenced, fence closed, `---` rule respelled), warning where nothing works. F-5. | T-BLK-014 (`equivalent_to` → must; marker regex and `unchanged_except [3,7]` added); new T-BLK-035; T-BLK-012, 013, T-TAIL-009, 010 unchanged (already must); P-03, P-04 |
| 4 | B7: every line whose content is unchanged keeps its ending, also inside an edited block; a changed line keeps its own or takes the dominant one. F-4. | T-EOL-007 (`line_endings` → must), T-EOL-008 (must regex added; its `line_endings` stays should, B4); P-08 |
| 5 | B14: a BOM is not text; "exactly" excludes trailing spaces; empty front matter counts. MD-3. | T-OPEN-014, T-OPEN-012 (`blocks` → must); T-OPEN-013 unchanged |
| 6 | B15: type case-insensitive, marker alone on its line, space after `>` optional. MD-7. | T-OPEN-018 (→ must), T-ALERT-003 (`blocks` `alert:note` must added, retitled); new T-OPEN-030 (text after the marker) |
| 7 | B9: Save As UTF-16 LE/BE (and `utf-8-bom`) writes a BOM; answering `utf8` writes none. F-3. | T-ENC-027 (`output_encoding`, `bytes` → must), T-ENC-013 (`output_encoding` → must), T-ENC-025 (`bytes`, `output_encoding` → must) |
| 8 | B16: ` title="…"` after `width`; attributes MDEdit does not manage are kept. IMG-4, IMG-5. | T-HTML-015 (regex → exact tag, must); new T-HTML-017 |
| 9 | B16: a lone `<img>` of the B16 form is read as an image paragraph. IMG-4. | T-OPEN-027 (outline `[html, paragraph]` should → `[paragraph, paragraph]` must, retitled); new T-HTML-018; README runner note |
| 10 | B6 lists the warnings: a line break in a level 3–6 heading (levels 1–2 use Setext), source content the block cannot hold, no neighbour change that keeps meaning, anything else that cannot be written; no warning otherwise. | T-BLK-032, T-BLK-034 (`fidelity_warning` → must); new T-SRC-024, T-SRC-025 (warning), T-BLK-035, T-SRC-023 (no warning) |
| 11 | B17: highest numeric label among references and definitions plus one; named labels ignored. CMD-18. | new T-LINK-026 (labels 1, 3, x, y → 4); T-LINK-017, 018, 019 unchanged |
| 12 | B3: untouched ordered items are never renumbered (must). B10: a new item is numbered from its predecessor; a nested list created by `indent` starts at 1. | T-LIST-004 (regex extended to the untouched `2. three`), T-LIST-006 (regex exact → must); new T-LIST-034; T-LIST-026 unchanged (bullet list, B3 should); P-13, P-16 |
| 13 | B4/B10: a cell edit does not realign; only rows a table command writes are aligned. | no strength change: T-TBL-001, T-TBL-024 stay should (B4); P-05, P-15 |
| 14 | B12 confirmed (a changed link becomes inline, the definition and other links stay); a deleted definition rewrites every link that used it inline with URL and title. CM-10. | T-LINK-008 (two `contains` → must); new T-LINK-027 |
| 15 | B18: content that breaks a source block: indented code is fenced; otherwise closest text and a warning. | new T-SRC-023, T-SRC-024, T-SRC-025; P-14 |
| 16 | B13: `\$` for a dollar that would open or close math; `\@` breaks an e-mail address. Checked with comrak only, not on GitHub. | new T-ESC-023, T-ESC-024; P-06, P-07 |
| 17 | B5: U+00A0 is written `&nbsp;` in rewritten and new blocks. Only a new block forces the serializer (an edit may be done in place), so the case inserts one. | new T-INL-039; T-INL-029 unchanged |
| 18 | B7: when a formatted-view step or `source_replace` splits a line, the first part keeps the old ending; raw view stays a plain text replacement. | new T-EOL-023; P-08 |
| 19 | B1: content restored by any means counts as unchanged. F-5. | T-ID-035, T-BLK-031 (`bytes_equal_input` → must) |
| 20 | §2 unchanged (GitHub is the truth); §6 records the comrak/cmark-gfm divergence on a backslash before a cell's `|`, which cases avoid; B13 pads such a cell with a space. | T-TBL-021 (`equivalent_to` → must; padding regex added); P-15 |
| 21 | §5.4, B20: each step is one undo entry, also a Replace All. | no check changed (all were must); new T-ID-036; P-02; README note |
| 22 | §6: leading and trailing whitespace inside math elements is ignored by `equivalent_to`. | T-SRC-014 (`equivalent_to` → must; the three-line `contains` stays should, the form is not fixed) |
| 23 | B10: closing hashes as many as the level; no space before an info string; nested item at the parent's content column. | T-STYLE-009 (`contains` → must, regex `## para ##`), T-STYLE-011 (`contains` → must, regex without the optional space), T-LIST-008 (regex ` {2}` → must); P-13 |
| 24 | §5: new steps `find_replace`, `clear_formatting`, `set_math` (with an inline-formula ref), `set_block` to `code`; autolink text is edited with `replace` (§5.2); new check `file_unchanged`. Requirements: Clear Formatting described (CMD-12). | new T-INL-040, T-INL-041, T-INL-042, T-BLK-036, T-LINK-028, T-ID-036; `file_unchanged` added to T-ENC-013, 014, 021, 022, 025; P-11 |
| 25 | §5.2: Enter may leave a trailing space on the first part; Backspace at the start joins with no space; `outdent` makes the following siblings children. | no check changed (T-BLK-024, T-LIST-012, T-LIST-002…005 already matched); P-16 |
| 26 | Requirements v0.5: CM-1…CM-14 (§4.1), GFM-1…GFM-5 (§4.2), CMD-1…CMD-23 (§5.1, §5.2). | 147 existing cases name the `CMD-n` IDs of their steps; new cases also name CM/GFM IDs; README coverage tables |

**Verification of the resolution** (tools in the resolver's scratch directory; `CARGO_HOME` there; comrak 0.59.0 with the GitHub options; pulldown-cmark not used): the validator finds 0 errors over 408 cases (JSON, every op and check against the v1.2 tables with its fields, IDs and numbering, requirement and behaviour IDs, provenance, fixtures, `after_step`, regexes, outline words, ranges; 376 references resolved against the input's visible text, 14 raw-only cases simulated against their exact bytes, 151 exact-bytes expectations run against their own case's `must` checks; every `blocks` and `detected` expectation re-derived with comrak plus B14–B16 and B9 v1.2) and leaves the three hand-checked notes of §2 (T-ALERT-008, T-EOL-018, T-ID-035). For the 53 changed or new cases, 64 correct outputs pass every `must` check and 95 wrong outputs each fail at least one. 34 comrak probes of the parsing subtleties behind the new expectations behave as expected, except one that corrected the rationale of T-LIST-034 (an ordered list that starts at 2 cannot interrupt a paragraph, so it is not rendered as `start="2"`).
