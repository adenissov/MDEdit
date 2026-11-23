# MDEdit — Test contract for the document core (v1.6)

Date: 2026-11-22

**Changes in v1.6** (2026-11-23; requirements v0.8 F-1, CR-004): B19, the starting view depends on the file's extension. Two cases change their expected view with the user's approval (T-OPEN-006; one holdout case).

**Changes in v1.5** (2026-11-23; the user's decision on a review finding of M11, requirements v0.7 F-3): B9a, a save that keeps unchanged lines writes the whole text as UTF-8 when the kept bytes would no longer be detected as UTF-8 or as UTF-8 with stray bytes.

**Changes in v1.4** (the user's decision of 2026-11-22 on BUG-002, requirements v0.6 F-3): B9 gets a step for files that are UTF-8 except for a few stray bytes, with its rules in the new B9a; a new step `convert_to_utf8`; `detected` gets the field `stray`; §6 says how outputs are decoded for `contains`, `not_contains` and `matches`.

**Changes in v1.3** (product decision of 2026-11-13: tie rule "as the industry standard or the most expected behaviour"): the B7 tie-break names its order. On a tie MDEdit never introduces an ending the tied styles do not include: CRLF if it is among the tied endings, otherwise LF; lone CR only when it is strictly the most frequent. A file with no line ending stays a CRLF tie. New case T-EOL-024.

**Changes in v1.2** (product decisions: the product owner's answers of 2026-11-12, `1-requirements/Interview3.txt`, which accept all 26 recommendations of `TEST-JUDGEMENT.md` §5; question numbers in brackets): meaning of a neighbour wins over B2 (B2, Q3); unchanged lines keep their endings inside edited blocks, files without line endings, the end of a new document, split lines (B7, B8, Q1, Q4, Q18); the UTF-16 test of B9 gets exact thresholds, and BOM rules for Save As and "switch to UTF-8" (B9, Q2, Q7); content restored by hand counts as unchanged (B1, Q19); the list of fidelity warnings (B6, Q10); finer style rules for closing hashes, info strings, nested items, list numbers and aligned tables (B3, B4, B10, Q12, Q13, Q23); `&nbsp;` for every no-break space MDEdit writes (B5, Q17); reference links after a definition is deleted (B12, Q14); escapes for `$`, e-mail addresses and table cells ending in a backslash (B13, Q16, Q20); front-matter boundaries (B14, Q5); alert markers (B15, Q6); `title` and other attributes of `<img>`, and a lone `<img>` read as an image (B16, Q8, Q9); footnote numbering (B17, Q11); source-block content that cannot be held (B18, Q15); each step is one undo entry (§5.4, Q21); editing semantics of Enter, Backspace, outdent and autolink text (§5.2, Q25); new steps `find_replace`, `clear_formatting`, `set_math` and `set_block` to `code`, a math reference, and a new check `file_unchanged` (§5, §6, Q24); whitespace inside math in `equivalent_to`, and the comrak/GitHub divergence the cases avoid (§6, Q20, Q22); requirement IDs CM-, GFM- and CMD- of requirements v0.5 (§4, Q26); provenance `["v1.2"]` (§4).

**Changes in v1.1** (technical fixes from the questions of both test authors; no product decisions): B9 detection order corrected (UTF-16 before UTF-8); B19 threshold defined; exact field names for references (§5.1); caret and empty-block addressing (§5.1); fixture path base (§4); `width` type, `status.chars` format, `bytes` and BOM, a new `output_encoding` check, and how `equivalent_to` and `unchanged_except` are computed (§6); `system_ansi` values (§4); typing steps never trigger syntax conversion (§5.2). Cases written against v1.0 are converted to these forms when merged.

This contract lets tests be written **before** the code exists, without knowing how the code works. A test is a data file: an input document, a script of user actions, and the expected result. The developers build a runner that drives the real core and the real editor model; test writers never see or depend on internals.

## 1. Scope

**In scope for this test round:** what MDEdit writes to disk, and what it detects on open.

- Opening: encoding, BOM and line-ending detection; `.txt` treated as Markdown (F-1, F-3, F-4).
- Block classification on open: which kind of block MDEdit sees (§4 of the requirements, MD-1 to MD-7, front matter).
- Saving: byte-identical unedited save (F-5); changes confined to what was edited (F-5); style of new or rewritten content (F-6); unsupported syntax left alone (MD-5); line endings (F-4); encodings and their failure cases (F-3).
- The written form of every editing and insert command (§5.1, §5.2, IMG-4, IMG-5, MD-1 to MD-7).
- Edits in raw view, switching views, and undo/redo across views (V-5).

**Out of scope for this round:** anything on screen (layout, rendering, caret and scroll position, V-4), typing shortcuts that convert syntax (§5.3), paste, spell check, images on disk (IMG-2, IMG-3), export and print, the shell, Windows integration, security sanitization, and performance (F-10 is measured by a separate prototype). Do not write cases for these.

## 2. Markdown dialect

MDEdit reads and writes the dialect GitHub uses: **CommonMark 0.31.2 + GitHub Flavored Markdown** (tables, task lists, strikethrough, extended autolinks, footnotes), plus GitHub's math (`$…$`, `$$…$$`, ` ```math ` blocks, and the inline form `` $`…`$ ``), GitHub alerts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), ` ```mermaid ` diagrams, YAML front matter, and raw HTML. Where an expectation depends on how something parses, GitHub's behaviour is the truth.

## 3. Decided behaviour

The requirements leave some details open. These have been decided, and test writers may rely on them. Anything not listed here or in the requirements is **unspecified**: test it with properties (`equivalent_to`, `unchanged_except`, `contains`), never with exact bytes.

**Fidelity**
- **B1. Unedited save:** saving a document that was opened and not changed writes exactly the original bytes, whatever they contain, including invalid bytes and unusual line endings. An edit followed by its undo counts as unchanged content (the bytes must be identical) even though the document may be marked dirty. The same holds for content that is back to the original by any other means — an inverse edit made by hand, a key that changed nothing: MDEdit compares the content with the original and, when they are equal, writes the original bytes.
- **B2. Locality (must):** every byte outside the edited top-level block and the blank lines that separate it from its neighbours is unchanged. **Exception — meaning wins:** where keeping every such byte would change the meaning of a neighbouring block, MDEdit makes the smallest change to that neighbour that keeps its meaning, and the neighbour's lines then count as part of the edited range. The known cases: two lists of the same type that would merge — the marker of the later list is switched (B11); an indented code block that would become list content — it is written as a fenced code block (B10 fence style); a block appended after an unclosed fence — the fence is closed; a `---` rule that would become the start of front matter (B14) — the rule is written in another spelling, such as `***`, or otherwise kept from being the file's first line. Where no change to the neighbour keeps its meaning, MDEdit saves the closest text and reports a fidelity warning (B6).
- **B3. Locality (should):** inside a top-level container (list, quote, alert, table, footnote definition), sibling blocks that were not edited keep their exact bytes, including irregular indentation and blank lines between them. One part of this is **must**: after a split, insertion, deletion, indent or outdent in an ordered list, MDEdit never renumbers the items it did not touch.
- **B4. Text edits (should):** when only plain text changes inside a paragraph, heading or table cell — no formatting added or removed — only the changed characters change. Emphasis delimiters, link syntax, escapes, entities, line wrapping, trailing spaces, container prefixes on continuation lines, a Setext underline and an ATX closing sequence all stay as they were. In an aligned table, a cell text edit does not redo the padding of the column, even when the column is then no longer aligned; only the rows that a table command writes are aligned (B10).
- **B5. Rewritten blocks:** a block that cannot be edited in place is rewritten in full. Its meaning must be preserved, and it follows the style rules B10–B12. Inside the rewritten block only, MDEdit may drop unneeded escapes, write entities as characters, remove lazy continuation lines and unusual indentation, and remove trailing spaces (except the two spaces of a two-space hard break). A no-break space (U+00A0) is the exception to the entity rule: in a rewritten block and in every new block MDEdit writes it as `&nbsp;`, whether the input held the entity or the character. MDEdit never re-wraps text: soft line breaks stay where they were.
- **B6. Never refuse:** saving is never refused. If something cannot be expressed in Markdown, MDEdit saves the closest text it can and reports a fidelity warning. The situations that raise a warning are: (a) a hard or soft line break in a heading that no heading form can hold — levels 3–6 (at levels 1–2 MDEdit writes the Setext form, which holds the breaks, and raises no warning); (b) content put into a source block that the block cannot hold (B18); (c) an edit after which no change to a neighbouring block keeps that neighbour's meaning (B2); (d) any other content that MDEdit cannot write so that it reads back as the same document. An image title is never dropped (B16), so it raises no warning. An edit whose result Markdown can express raises **no** warning.

**Line endings and the end of the file**
- **B7.** Every line whose content is unchanged keeps its own line ending — untouched lines, and also unchanged lines inside an edited or rewritten block — so a mixed file stays mixed where it was not touched. Every line ending MDEdit writes uses the file's **dominant** ending (the most frequent of LF, CRLF and lone CR; on a tie, CRLF if CRLF is among the tied endings, otherwise LF; lone CR is dominant only when it is strictly the most frequent). A file with no line ending at all is a tie (0–0–0), so the endings MDEdit adds to it are CRLF. A line whose content changed keeps its own ending or takes the dominant one. When a formatted-view step or a `source_replace` splits a line, the first part keeps the line's old ending and every new line ending is the dominant one. (In raw view a replacement is a plain text replacement, §5.4: the text after the replaced range keeps its bytes, and each line break typed in `with` is the dominant ending.) New documents use CRLF and end with a final CRLF. "Convert line endings" rewrites all of them to the chosen style.
- **B8.** An existing file without a final line ending stays without one; this includes an empty file, so text typed into an empty file ends without a line ending. (A new document is not an existing file: it ends with a final CRLF, B7.) Trailing blank lines at the end survive edits and appended blocks.

**Encodings**
- **B9.** Detection order: a BOM (`EF BB BF` UTF-8; `FF FE` UTF-16 LE; `FE FF` UTF-16 BE); else UTF-16 without a BOM when all of these hold: the length is even; in the **sample** (the first 65,536 bytes, or the whole file if it is shorter) there is at least one zero byte per 64 bytes (number of zero bytes × 64 ≥ sample length), so a file with no zero byte is never UTF-16; at least 95 % of the sample's zero bytes sit at odd offsets (LE) or at least 95 % at even offsets (BE), the same tolerance for both byte orders; and a strict decode of the whole file in that byte order succeeds; else valid UTF-8, including pure ASCII; else **UTF-8 with stray bytes** (B9a); else the system ANSI code page (windows-1252 if the code page is 65001 or unmapped). Save uses the original encoding and BOM. New documents are UTF-8 without BOM. Save As `utf-16le` and `utf-16be` write a BOM, `utf-8-bom` writes one, `utf-8` and the single-byte encodings write none; answering `utf8` to `needs-encoding-choice` writes UTF-8 without BOM, like a new document. If the text holds characters the encoding cannot represent, save returns `needs-encoding-choice` with those characters and writes nothing until answered. If the file was decoded with replacement characters (`lossy`), a plain save of an **edited** document returns `needs-lossy-confirm`; an unedited save still writes the original bytes (B1).
- **B9a. UTF-8 with stray bytes** *(v1.4)*. Applies to a file with no BOM that is not UTF-16 by B9 and not valid UTF-8. Count, scanning from the start: *V*, the well-formed multi-byte UTF-8 sequences (Unicode Table 3-7), and *I*, the bytes that are not part of a well-formed sequence (each such byte counts once; the scan goes on at the next byte). When *V* ≥ 1 and *I* ≤ *V*, the file is **UTF-8 with stray bytes**:
  - It is decoded as UTF-8, and each stray byte on its own as one character of the **stray code page**: the system ANSI code page when that is a single-byte code page, else windows-1252 (65001, unmapped, and the multi-byte code pages 932, 936, 949 and 950). WHATWG mapping: in windows-1252, `96` is `–`, `B7` is `·`, `81` is U+0081.
  - Open result: `encoding` `utf-8`, `bom` false, `lossy` false, and `stray` = *I*. Every other file has `stray` = 0.
  - Save, encoding unchanged: an unedited document (or one whose content is back to the original) writes the original bytes (B1). Otherwise every line whose text is unchanged keeps its exact original bytes, stray bytes included; changed and new lines are written as UTF-8. Lines are cut after each LF. **Exception (v1.5):** when the bytes made this way would not be detected again by B9 as UTF-8 or as UTF-8 with stray bytes (for example, edits removed correct multi-byte characters so that *I* > *V*), the save instead writes the whole text as UTF-8 without BOM, as after `convert_to_utf8`; after it the file is plain UTF-8. "Detected again" means: B9 run on those bytes gives UTF-8 without BOM, or UTF-8 with stray bytes; any other result (a BOM, UTF-16, the system code page) counts as not detected. *V* and *I* are counted on the bytes the save would write, so a stray character on an edited line, written as UTF-8, counts in *V*. After any save of such a document, the bytes written are the file's original bytes for B1, and `stray` and the info bar follow those bytes (a whole-text save leaves none). The save never returns `needs-encoding-choice` or `needs-lossy-confirm`.
  - `convert_to_utf8` (the info bar's "Convert to UTF-8"): it writes nothing to disk by itself; the document counts as changed even when its text is not; the next save writes the whole text as UTF-8 without BOM, so every line, stray characters included, is valid UTF-8. It changes the encoding only: no block is re-serialized, so B5 and the other emit rules do not apply (a stray `A0` is written as U+00A0, `C2 A0`). After that save the file is plain UTF-8.
  - Save As, and "Save with encoding", in any encoding: the whole text as shown, in that encoding (B9's rules for that encoding apply). No save writes a character other than the one shown.
  - `reopen_with_encoding` decodes with the encoding named, as for any file; B9a applies to detection only.
  - A save that keeps stray bytes is reported by `output_encoding` as `utf-8`, `bom` false: the encoding of the session, though the bytes are not all valid UTF-8.

**Style of new and rewritten content (F-6)**
- **B10.** Inferred from the document; the default applies when the document gives no evidence:

  | Aspect | Inferred from | Default |
  |---|---|---|
  | Emphasis / strong delimiter | majority of `_` vs `*`, `__` vs `**` | `*`, `**` |
  | Bullet character | sibling items; else the majority over top-level lists | `-` |
  | Ordered delimiter and numbering | `.` vs `)`; all-ones vs incrementing | `.`, incrementing |
  | List content indentation | sibling items; else the most common marker width | marker + one space |
  | Heading style | ATX vs Setext for levels 1–2; closing hashes | ATX, no closing hashes |
  | Code fence | backtick vs tilde; most common length | three backticks |
  | Thematic break | most common exact text | `---` |
  | Hard break | backslash vs two spaces | backslash |
  | Table | per table: outer pipes, cell padding, aligned or not | outer pipes, one space, aligned |

  Fixed details of these aspects: a closing sequence, when the style has one, has as many `#` as the heading's level (`## para ##`); no space is written between a fence and its info string (```` ```py ````); a nested item's marker is indented to its parent's content column (two spaces under `- a`, four under `10. a`). Numbers in ordered lists: a new item's number follows the inferred numbering from the item before it (incrementing: that number plus one; all-ones: `1`), untouched items keep their numbers (B3), and a nested list created by `indent` starts at 1. "Aligned" applies to the rows a table command writes (a new table, a new row or column, a changed alignment); cell text edits follow B4.

- **B11.** Intraword emphasis always uses `*`. A hard line break inside a table cell is written `<br>`. Two adjacent lists of the same type are kept apart by switching the marker (`-` then `*`; `1.` then `1)`).
- **B12.** New links are written inline. An existing reference link stays a reference link while its label still resolves to the same URL and title. A reference link whose target is changed becomes an inline link; its definition, and the other links that use it, stay as they are. When a definition is deleted, every link that used it is rewritten as an inline link with its URL and title, also in blocks that were not otherwise edited (as text it would no longer be a link on reopen). Link definitions are never removed automatically.

**Escaping (MD-5)**
- **B13.** A character is escaped only where it would otherwise be read as syntax. Text such as `[[link]]`, `==text==`, `:smile:`, `snake_case`, `2 * 3`, `C:\dir`, `#tag`, `1.5`, `<3`, `+1`, and `a|b` outside a table is written unescaped. Text that would turn into an extended autolink but was not one is broken with a backslash (`www\.example.com`); for an e-mail address the backslash goes before the `@` (`bob\@example.com`). A `$` that would otherwise open or close math is written `\$` (not as an entity). A table cell whose text ends in a backslash is written with a space between that backslash and the next `|` (`|C:\ |`, `| C:\\ |`), so that every GFM parser reads the same cells.

**Particular constructs**
- **B14. Front matter** exists only if the file starts at byte 0 with a line that is exactly `---` and a later line is exactly `---` or `...`. A `---` pair further down is ordinary Markdown (a thematic break, a Setext heading, …). "Byte 0" means the start of the decoded text: a BOM is not text, so front matter after a BOM counts. "Exactly" means nothing else on the line, not even trailing spaces or tabs (the line ending is not part of the line), so `--- ` does not start front matter. The closing line may directly follow the opening one: `---` followed by `---` is empty front matter.
- **B15. Alerts** follow GitHub: the five types; top level only. A nested `> [!NOTE]` is an ordinary quote whose first line is the literal text. The type is matched without regard to case (`[!note]` is a note). The marker must be alone on its line: a quote whose first line holds text after the marker (`> [!NOTE] Read this`) is an ordinary quote with that literal first line. The space after `>` is optional: `>[!NOTE]` is an alert.
- **B16. Editor-written HTML** is limited to: underline `<ins>…</ins>`, `<sub>…</sub>`, `<sup>…</sup>`, and `<img src="…" alt="…" width="…">` for an image with a width; when that image has a title, ` title="…"` follows `width` (`<img src="d.png" alt="Flow" width="300" title="The flow">`). When MDEdit changes an existing `<img>`, it keeps the attributes it does not manage (such as `class` or `loading`) unchanged. An existing `<u>…</u>` is preserved. Clearing an image's width turns it back into `![alt](src)` or `![alt](src "title")`. On open, an HTML block that consists only of one `<img>` tag of the form MDEdit writes (`src`, `alt`, `width`, optionally `title`) is read as a paragraph holding that image (outline `paragraph`), so it stays editable as an image (IMG-5); this is how MDEdit's own output for an image with a width alone in a paragraph reads back.
- **B17. Footnotes:** inserting a footnote adds a reference with the next free number and appends its definition at the end of the document, before a trailing block of link definitions. The next free number is the highest numeric label (ASCII digits only) among all footnote references and definitions, plus one (1 when there is none); named labels such as `[^note]` are ignored. Deleting a reference does not delete its definition, and the reverse.
- **B18. Source blocks** — code blocks, math blocks, diagrams, HTML blocks, front matter and groups of link definitions — are edited as source text. Unchanged lines keep their exact bytes; changed or new lines get the block's indentation and prefix. If new content would close a fence early, the fence is lengthened. If new content would break the block in another way, an indented code block is written as a fenced code block (B10 fence style), which can hold it (for example a leading blank line); in every other case — a `---` or `...` line in front matter, a blank line in an HTML block, a `$$` line in a `$$` math block — MDEdit writes the closest text it can and reports a fidelity warning (B6).

**Views and undo**
- **B19.** *(v1.6)* A file whose name ends in `.md` or `.markdown` (ignoring case) opens in formatted view; a file with any other extension or none, including `.txt`, opens in raw view. Files larger than 2 MiB (more than 2,097,152 bytes on disk) open in raw view whatever their extension. A new, untitled document starts in formatted view. The extension is the text after the last dot of the file name (`notes.md.txt` is `.txt`; a name that is only `.md` counts as `.md`). The extension decides only the starting view: every file MDEdit opens is parsed and saved as Markdown, whatever its extension (as F-1 says for `.txt`). A step that works in one view only (`type`, `raw_replace` and the like) given while the document is in the other view is an error in the case, not a behaviour to test. Only the start depends on the extension: `switch_view` works as before, and reopening with another encoding, reloading or saving under another name keeps the current view. Switching views never loses an edit.
- **B20.** Each view has its own undo history. In one view, all the edits made during the last visit to the other view are undone as **one** step. Within a view, each step of a case is one undo entry (§5.4).

**Large or plain-text files**
- **B21.** A `.txt` file is parsed and saved exactly like a `.md` file.

## 4. Case file format

Each case file is a UTF-8 JSON file holding an **array** of cases. JSON strings are exact: write `\r\n` for CRLF, `\t` for a tab, `\u00a0` for a no-break space, and keep trailing spaces.

```json
{
  "id": "C-INL-001",
  "title": "One word changed in a paragraph with _ emphasis and a reference link",
  "requirements": ["F-5", "F-6"],
  "behaviours": ["B4"],
  "rationale": "Why this case matters and what bug it would catch.",
  "input": { "text": "...", "file_name": "doc.md" },
  "open": { "system_ansi": "windows-1252" },
  "steps": [ { "op": "replace", "select": "quick", "with": "slow" }, { "op": "save" } ],
  "expect": [ { "check": "bytes", "text": "...", "strength": "must" } ]
}
```

| Field | Meaning |
|---|---|
| `id` | Unique. Conformance cases `C-<AREA>-NNN`, adversarial cases `A-<AREA>-NNN`, cases of the merged suite `T-<AREA>-NNN` (these also carry `provenance`: the list of source case IDs, `["judge"]` for a case the judge added, or `["v1.2"]` for a case added when the v1.2 answers were applied). Areas: `OPEN`, `ID` (identity), `INL` (inline edits), `BLK` (block edits), `LIST`, `TBL`, `LINK` (reference links and footnotes), `SRC` (source blocks), `ALERT`, `HTML` (editor-written tags and images), `EOL`, `ENC`, `ESC` (escaping), `STYLE`, `VIEW` (raw view, switching, undo), `TAIL` (end of file). |
| `requirements` | Requirement IDs the case checks. At least one. Constructs and commands have their own IDs since requirements v0.5: `CM-n` (§4.1), `GFM-n` (§4.2), `CMD-n` (§5.1, §5.2). |
| `behaviours` | B-numbers from §3 the case relies on; empty if none. |
| `rationale` | One or two sentences. |
| `input` | One of: `{ "text": "...", "file_name": "x.md" }` (encoded as UTF-8 without BOM); `{ "file": "fixtures/x.md" }` (exact bytes; the path is relative to the set's root folder, the one that holds `cases/` and `fixtures/`); `{ "base64": "...", "file_name": "x.md" }`; `{ "new": true }` (untitled document). `file_name` defaults to `doc.md`. |
| `open` | Optional. `system_ansi`: the system code page the runner simulates, as a WHATWG label (default `windows-1252`); the value `utf-8` simulates code page 65001. |
| `steps` | The user's actions, in order (§5). May be empty when only the open result is checked. |
| `expect` | Checks (§6). Each has `strength`: `must` (a failure is a bug) or `should` (a failure is reported as a quality regression). |

## 5. Steps

### 5.1 Addressing

Formatted-view steps address the document through its **visible text**: what the user sees, with Markdown syntax removed, escapes resolved and entities decoded. Inline code-span text and the text of an autolink are visible text; math, image alt text and HTML tags are not. A soft or hard line break separates visible text: an anchor may not span a line break or a block boundary. The content of source blocks (B18) is not visible text; it is addressed with `source` refs.

| Ref | Field and shape | Meaning |
|---|---|---|
| Range | Fields directly on the step: `"select": "quick brown"`, optional `"occurrence": 2`, optional `"within": <block ref>` | The n-th occurrence (default 1, counted in document order) of that visible text. |
| Position | `"at": { "after": "quick" }` or `"at": { "before": "quick" }`, each with optional `occurrence` and `within`; or `"at": { "block": <block ref>, "edge": "start" \| "end" }`; or `"at": { "document": "start" \| "end" }`; or `"at": "caret"` | A caret position. `"caret"` is where the caret was left by the previous step (after typed or pasted text, at the start of a new block after `enter`, after an inserted inline element, at the end of an inserted block). |
| Block | `"block": { "containing": "text", "kind": "<kind>", "occurrence": 1 }`; or `"block": { "empty": true, "kind": "<kind>", "occurrence": 1 }` for a block with no visible text; or `"block": "caret"` | The innermost node of that kind whose visible text contains the text (or the n-th empty one; or the one holding the caret). Kinds: `paragraph`, `heading`, `list_item`, `list`, `quote`, `alert`, `table`, `footnote_definition`, `block` (innermost text block of any kind). In `insert_block` and `move_block`, `after` and `before` take a block ref or a source-block ref as their value. |
| Source block | `"block": { "source": 1, "kind": "code" \| "math" \| "diagram" \| "html" \| "front_matter" \| "link_definitions" }` or `"block": { "source_containing": "fn main" }` | The n-th source block of that kind, or the one whose source contains the text. Valid wherever a block ref is. |
| Table cell | `"cell": { "table": 1, "row": 1, "col": 1 }` | 1-based; tables counted in document order; row 1 is the header row. The table commands take `table`, `row` and `col` directly on the step. |
| Image | `"image": { "alt": "alt text" }` or `"image": { "src": "path" }` | The first image with that alt text or source. |
| Inline formula | `"math": { "tex": "x_1 = a" }`, optional `"occurrence": 2` | The n-th inline formula (default 1, counted in document order, `$…$` and `` $`…`$ `` alike) whose TeX is exactly this text. Block math is a source block. |

A step whose reference matches nothing is an error in the case, not in MDEdit.

### 5.2 Formatted-view steps

Typing steps (`type`, `replace`, `cell_replace`) insert their text literally: they never trigger the syntax conversions of §5.3 of the requirements. `width` is an integer number of pixels.

Editing semantics, as common editors behave: Enter splits the block at the position, and a space just before the position may stay at the end of the first part or be dropped (cases accept both); Backspace at the start of a text block joins its content to the end of the previous text block, with no space added; `outdent` moves an item one level up, directly after its former parent item, and the siblings that followed it become its children, in their order. The text of an autolink is also its destination: `type` or `replace` inside it changes both, and the autolink keeps its form (`<…>` or bare); cases edit it only so that the text stays a valid URL or e-mail address.

| `op` | Fields | Effect |
|---|---|---|
| `type` | `at`, `text` (no line breaks) | Type text at the position. |
| `replace` | range, `with` (no line breaks) | Select the range and type the replacement; empty `with` deletes. |
| `enter` | `at` | Press Enter: splits the block; in a list item, creates a new item; in an empty list item, leaves the list. |
| `shift_enter` | `at` | Insert a hard line break (also in a heading: B6 (a)). |
| `backspace` / `delete` | `at`, optional `count` (default 1) | Press the key at the position. |
| `toggle_mark` | range, `mark`: `bold` `italic` `strike` `underline` `sub` `sup` `code` | Toggle the format on the range. |
| `set_link` | range, `href`, optional `title` | Make the range a link, or change its target. |
| `remove_link` | range | Remove the link from the range, keep the text. |
| `clear_formatting` | range | Format > Clear Formatting: remove every mark of `toggle_mark` (bold, italic, strike, underline, sub, sup, code) from the range. The text, links, images, inline math and footnote references stay, and so does the block type. |
| `set_block` | block, `to`: `paragraph`, `heading1`…`heading6`, `code` | Change the text block's type. `code` is the "Code block" paragraph style: the block becomes a fenced code block without an info string (B10 fence style) whose lines are the visible text of the block's lines; inline formatting is dropped. |
| `wrap` | block, `in`: `quote`, `bullet_list`, `ordered_list`, `task_list` | Wrap the block. |
| `lift` | block | Unwrap one level (out of a quote or list). |
| `indent` / `outdent` | block (`kind: list_item`) | Indent or outdent a list item. |
| `toggle_task` | block (`kind: list_item`) | Toggle a task checkbox. |
| `insert_block` | `after` or `before`: block, `block`: content (§5.3) | Insert a new block. |
| `delete_block` | block | Delete the block. |
| `move_block` | block, `after` or `before`: block | Cut the block and paste it at the new place. |
| `table_insert_row` / `table_delete_row` | `table`, `row`; insert also takes `where`: `above` \| `below` | Table commands. |
| `table_insert_column` / `table_delete_column` | `table`, `col`; insert also takes `where`: `left` \| `right` | Table commands. |
| `table_set_align` | `table`, `col`, `align`: `left` `center` `right` `none` | Set column alignment. |
| `cell_replace` | cell, `select` (optional; whole cell when absent), `with` | Edit a table cell. |
| `insert_inline` | `at`, `inline`: `{ "kind": "link", "text", "href", "title"? }`, `{ "kind": "image", "src", "alt", "title"?, "width"? }`, `{ "kind": "math", "tex" }`, `{ "kind": "footnote", "text" }` | Insert an inline element (`footnote` follows B17). |
| `set_image` | image, any of `src`, `alt`, `title`, `width` (`null` clears) | Image properties (IMG-5). |
| `set_math` | `math` (inline-formula ref, §5.1), `tex` | Edit an inline formula (MD-1): its TeX becomes `tex`; the formula keeps its form (`$…$` or `` $`…`$ ``). |
| `set_alert_type` | block (`kind: alert`), `type`: `note` `tip` `important` `warning` `caution` | Change an alert's type. |
| `source_replace` | source block, `find` (optional; whole source when absent), `with`, optional `occurrence` | Edit a source block's text; line breaks are written `\n`. |
| `set_code_language` | source block, `language` | Change a code block's info string. |

### 5.3 Block content for `insert_block`

Text in these is plain: no inline formatting.

`{ "kind": "paragraph", "text": "..." }` · `{ "kind": "heading", "level": 2, "text": "..." }` · `{ "kind": "code", "language": "rust", "code": "..." }` · `{ "kind": "math", "tex": "..." }` · `{ "kind": "diagram", "source": "..." }` · `{ "kind": "hr" }` · `{ "kind": "quote", "text": "..." }` · `{ "kind": "alert", "type": "note", "text": "..." }` · `{ "kind": "list", "style": "bullet" | "ordered" | "task", "items": ["...", "..."] }` · `{ "kind": "table", "rows": [["h1", "h2"], ["a", "b"]], "align": ["none", "right"] }` · `{ "kind": "front_matter", "source": "title: x" }` (only `before` the first block).

### 5.4 Raw-view and session steps

| `op` | Fields | Effect |
|---|---|---|
| `switch_view` | — | Ctrl+/: formatted ↔ raw. |
| `raw_replace` | `find`, `with`, optional `occurrence` | In raw view: replace text in the source. `\n` in `find` matches any line ending; `\n` in `with` is pressing Enter. An empty `with` deletes. |
| `find_replace` | `find`, `with` (no line breaks; empty deletes), optional `match_case` (default `false`), `whole_word` (default `false`), `all` (default `true`), `regex` (default `false`; raw view only) | Edit > Replace (Ctrl+H) in the current view. `all: true` is Replace All; `all: false` replaces the first match in document order. In formatted view the search runs over the visible text (§5.1) and each match is replaced as `replace` would; cases use matches that lie inside one text run and do not depend on whether matches inside source blocks are found. In raw view it runs over the source as `raw_replace` would; with `regex: true`, `find` is an ECMAScript regular expression and `$1` … in `with` are its groups. `whole_word`: a match must not have a letter, digit or `_` directly before or after it. |
| `undo` / `redo` | optional `count` | In the current view (B20). Each step is one undo entry: `undo` reverts exactly one step, also a step that changes several places (`find_replace` with `all`) or types several lines (`replace`, `raw_replace`); `count` undoes that many steps. |
| `convert_eol` | `to`: `LF` \| `CRLF` | The "Convert line endings" command. |
| `save` | — | Ctrl+S. Produces a result for checks (§6). |
| `save_as` | `encoding`: `utf-8`, `utf-8-bom`, `utf-16le`, `utf-16be`, or a WHATWG label such as `windows-1251` | Save As with that encoding. |
| `answer` | `choice`: `utf8` \| `overwrite` \| `cancel` | Answers a pending `needs-encoding-choice` or `needs-lossy-confirm`. |
| `reopen_with_encoding` | `encoding` | Reopen the file with a forced encoding. |
| `convert_to_utf8` | — | *(v1.4)* The "Convert to UTF-8" button of the info bar for a file that is UTF-8 with stray bytes (B9a). Not offered for other files. |

## 6. Checks

A check applies to the **last** `save` (or `save_as`, or `answer` that saves) unless it has `"after_step": n` (0-based index into `steps`). Open-time checks (`detected`, `blocks`) apply to the state right after opening. `file_unchanged` applies to the state after the step `after_step` names (any step), or after the last step when it has none.

How the runner computes the comparisons:
- **`bytes` with `text`:** the text excludes any BOM. The runner encodes it with the encoding and BOM of the written file, which `output_encoding` checks separately. Use `base64` when the exact bytes matter beyond that.
- **`unchanged_except`:** a minimal line diff (Myers) of input against output, where a line includes its line ending. If several minimal alignments exist, the check passes when any one of them satisfies it.
- **`equivalent_to`:** front matter is cut off both texts by the B14 rule and compared byte for byte. The rest of each text is rendered by `comrak` with its GitHub options (tables, strikethrough, autolinks, task lists, footnotes, alerts, `$` math). The HTML is normalized by sorting attributes, writing line endings as LF, and collapsing whitespace between tags, but not inside `pre`, `code` or text. One exception inside text: the content of a math element (an element with a `data-math-style` attribute, and the `code` element inside such a `pre`) has its leading and trailing whitespace removed, so `$$x$$` and `$$`, `x`, `$$` on three lines are equivalent. Where `comrak` departs from B14, B15 or B16 (a lone `<img>` read as an image), both sides are rendered the same way, so the comparison stays fair. GitHub stays the truth (§2): where `comrak` and GitHub's parser (cmark-gfm) are known to read the same text differently, cases are written so that neither the target nor a correct output contains that text. The known divergence is a backslash directly before a cell's closing `|` (`|C:\\|2|` is one cell in `comrak`, an escaped backslash and a delimiter in cmark-gfm); B13 keeps correct output away from it.
- **Decoded output** (`contains`, `not_contains`, `matches`) *(v1.4)*: the written bytes decoded as B9 and B9a would read them on open, with the case's `system_ansi`.
- **`status` with `chars`:** an array of one-character strings, in order of first occurrence.

| `check` | Fields | Passes when |
|---|---|---|
| `bytes_equal_input` | — | The written bytes equal the input bytes. |
| `bytes` | `text` (compared after encoding with the file's encoding) or `base64` | The written bytes are exactly these. |
| `unchanged_except` | `lines`: `[from, to]` (1-based, inclusive, input lines); several ranges allowed as `[[a, b], [c, d]]` | A line diff of input against output changes, inserts or deletes only within those input lines (an insertion counts as inside if it falls between two lines of a range or at its edges). Every other line keeps its exact bytes, line ending included. |
| `equivalent_to` | `markdown` | The output renders to the same normalized HTML as this Markdown, under a GitHub-dialect reference renderer that is not MDEdit's own code. Front matter is compared byte-for-byte separately. |
| `contains` / `not_contains` | `text` | The decoded output contains, or does not contain, this exact text. |
| `matches` | `regex` (ECMAScript syntax) | The decoded output matches. |
| `line_endings` | `sequence`: `["CRLF", "LF", …, "none"]` | The output's line endings, in order (`none` for a final line without one). |
| `status` | `value`: `saved` \| `needs-encoding-choice` \| `needs-lossy-confirm`; optional `chars` | The save result. |
| `fidelity_warning` | `value`: true \| false | Whether a fidelity warning was reported (B6). |
| `file_unchanged` | — (optional `after_step`, any step) | The file on disk at the document's path holds exactly the input bytes after that step — for example after a save that returned `needs-encoding-choice` or `needs-lossy-confirm`, or after `answer: cancel`. For `{ "new": true }`: no file has been written. |
| `output_encoding` | `encoding` (WHATWG label), `bom` (true \| false) | The written file has this encoding and BOM. |
| `detected` | any of `encoding` (WHATWG label), `bom`, `eol` (dominant: `LF` `CRLF` `CR`), `mixed_eol`, `lossy`, `view` (`formatted` \| `raw`), `stray` (number, B9a; v1.4) | The open result. |
| `blocks` | `outline`: array | The top-level blocks MDEdit sees, in order, using this vocabulary: `front_matter`, `heading:N`, `paragraph`, `quote`, `alert:<type>`, `list:bullet`, `list:ordered`, `list:task`, `code[:language]`, `math`, `diagram`, `html`, `table`, `hr`, `link_definitions`, `footnote_definition`. A list with at least one task item is `list:task`. |

## 7. Example

```json
[
  {
    "id": "C-INL-001",
    "title": "One word changed in a paragraph with _ emphasis and a reference link",
    "requirements": ["F-5"],
    "behaviours": ["B1", "B2", "B4"],
    "rationale": "The most common edit must not disturb emphasis style, link form, wrapping or the definition.",
    "input": { "text": "# Notes\r\n\r\nThe _quick_ brown fox\r\njumps over [the dog][d].\r\n\r\n[d]: https://example.com\r\n" },
    "steps": [ { "op": "replace", "select": "brown", "with": "red" }, { "op": "save" } ],
    "expect": [
      { "check": "bytes", "text": "# Notes\r\n\r\nThe _quick_ red fox\r\njumps over [the dog][d].\r\n\r\n[d]: https://example.com\r\n", "strength": "should" },
      { "check": "unchanged_except", "lines": [3, 3], "strength": "must" },
      { "check": "equivalent_to", "markdown": "# Notes\n\nThe *quick* red fox\njumps over [the dog](https://example.com).\n", "strength": "must" }
    ]
  }
]
```

The exact-bytes check is `should` here because B4 is a quality target; locality and meaning are `must`.

## 8. Rules for anyone changing tests later

A test's expected result is changed only when the requirements or this contract change, or when the user approves the change. Making an implementation pass is never a reason on its own.
