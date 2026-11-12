# MDEdit — Test contract for the document core (v1.1)

Date: 2026-11-11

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
- **B1. Unedited save:** saving a document that was opened and not changed writes exactly the original bytes, whatever they contain, including invalid bytes and unusual line endings. An edit followed by its undo counts as unchanged content (the bytes must be identical) even though the document may be marked dirty.
- **B2. Locality (must):** every byte outside the edited top-level block and the blank lines that separate it from its neighbours is unchanged.
- **B3. Locality (should):** inside a top-level container (list, quote, alert, table, footnote definition), sibling blocks that were not edited keep their exact bytes, including irregular indentation and blank lines between them.
- **B4. Text edits (should):** when only plain text changes inside a paragraph, heading or table cell — no formatting added or removed — only the changed characters change. Emphasis delimiters, link syntax, escapes, entities, line wrapping, trailing spaces, container prefixes on continuation lines, a Setext underline and an ATX closing sequence all stay as they were.
- **B5. Rewritten blocks:** a block that cannot be edited in place is rewritten in full. Its meaning must be preserved, and it follows the style rules B10–B12. Inside the rewritten block only, MDEdit may drop unneeded escapes, write entities as characters (U+00A0 stays `&nbsp;`), remove lazy continuation lines and unusual indentation, and remove trailing spaces (except the two spaces of a two-space hard break). It never re-wraps text: soft line breaks stay where they were.
- **B6. Never refuse:** saving is never refused. If something cannot be expressed in Markdown, MDEdit saves the closest text it can and reports a fidelity warning.

**Line endings and the end of the file**
- **B7.** Untouched lines keep their own line endings, so a mixed file stays mixed where it was not touched. Every line ending MDEdit writes uses the file's **dominant** ending (the most frequent of LF, CRLF and lone CR; on a tie, CRLF). New documents use CRLF. "Convert line endings" rewrites all of them to the chosen style.
- **B8.** A file without a final line ending stays without one. Trailing blank lines at the end survive edits and appended blocks.

**Encodings**
- **B9.** Detection order: a BOM (`EF BB BF` UTF-8; `FF FE` UTF-16 LE; `FE FF` UTF-16 BE); else UTF-16 without a BOM when the length is even, the zero bytes in the first 64 KB sit almost only at odd offsets (LE) or only at even offsets (BE), and a strict decode succeeds; else valid UTF-8, including pure ASCII; else the system ANSI code page (windows-1252 if the code page is 65001 or unmapped). Save uses the original encoding and BOM. New documents are UTF-8 without BOM. If the text holds characters the encoding cannot represent, save returns `needs-encoding-choice` with those characters and writes nothing until answered. If the file was decoded with replacement characters (`lossy`), a plain save of an **edited** document returns `needs-lossy-confirm`; an unedited save still writes the original bytes (B1).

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

- **B11.** Intraword emphasis always uses `*`. A hard line break inside a table cell is written `<br>`. Two adjacent lists of the same type are kept apart by switching the marker (`-` then `*`; `1.` then `1)`).
- **B12.** New links are written inline. An existing reference link stays a reference link while its label still resolves to the same URL and title. If its definition is deleted, a link that is rewritten becomes an inline link with its URL. Link definitions are never removed automatically.

**Escaping (MD-5)**
- **B13.** A character is escaped only where it would otherwise be read as syntax. Text such as `[[link]]`, `==text==`, `:smile:`, `snake_case`, `2 * 3`, `C:\dir`, `#tag`, `1.5`, `<3`, `+1`, and `a|b` outside a table is written unescaped. Text that would turn into an extended autolink but was not one is broken with a backslash (`www\.example.com`).

**Particular constructs**
- **B14. Front matter** exists only if the file starts at byte 0 with a line that is exactly `---` and a later line is exactly `---` or `...`. A `---` pair further down is ordinary Markdown (a thematic break, a Setext heading, …).
- **B15. Alerts** follow GitHub: the five types; top level only. A nested `> [!NOTE]` is an ordinary quote whose first line is the literal text.
- **B16. Editor-written HTML** is limited to: underline `<ins>…</ins>`, `<sub>…</sub>`, `<sup>…</sup>`, and `<img src="…" alt="…" width="…">` for an image with a width. An existing `<u>…</u>` is preserved. Clearing an image's width turns it back into `![alt](src)` or `![alt](src "title")`.
- **B17. Footnotes:** inserting a footnote adds a reference with the next free number and appends its definition at the end of the document, before a trailing block of link definitions. Deleting a reference does not delete its definition, and the reverse.
- **B18. Source blocks** — code blocks, math blocks, diagrams, HTML blocks, front matter and groups of link definitions — are edited as source text. Unchanged lines keep their exact bytes; changed or new lines get the block's indentation and prefix. If new content would close a fence early, the fence is lengthened.

**Views and undo**
- **B19.** Documents open in formatted view, except files larger than 2 MiB (more than 2,097,152 bytes on disk), which open in raw view. Switching views never loses an edit.
- **B20.** Each view has its own undo history. In one view, all the edits made during the last visit to the other view are undone as **one** step.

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
| `id` | Unique. Conformance cases `C-<AREA>-NNN`, adversarial cases `A-<AREA>-NNN`, cases of the merged suite `T-<AREA>-NNN` (these also carry `provenance`: the list of source case IDs, or `["judge"]`). Areas: `OPEN`, `ID` (identity), `INL` (inline edits), `BLK` (block edits), `LIST`, `TBL`, `LINK` (reference links and footnotes), `SRC` (source blocks), `ALERT`, `HTML` (editor-written tags and images), `EOL`, `ENC`, `ESC` (escaping), `STYLE`, `VIEW` (raw view, switching, undo), `TAIL` (end of file). |
| `requirements` | Requirement IDs the case checks. At least one. |
| `behaviours` | B-numbers from §3 the case relies on; empty if none. |
| `rationale` | One or two sentences. |
| `input` | One of: `{ "text": "...", "file_name": "x.md" }` (encoded as UTF-8 without BOM); `{ "file": "fixtures/x.md" }` (exact bytes; the path is relative to the set's root folder, the one that holds `cases/` and `fixtures/`); `{ "base64": "...", "file_name": "x.md" }`; `{ "new": true }` (untitled document). `file_name` defaults to `doc.md`. |
| `open` | Optional. `system_ansi`: the system code page the runner simulates, as a WHATWG label (default `windows-1252`); the value `utf-8` simulates code page 65001. |
| `steps` | The user's actions, in order (§5). May be empty when only the open result is checked. |
| `expect` | Checks (§6). Each has `strength`: `must` (a failure is a bug) or `should` (a failure is reported as a quality regression). |

## 5. Steps

### 5.1 Addressing

Formatted-view steps address the document through its **visible text**: what the user sees, with Markdown syntax removed, escapes resolved and entities decoded. Inline code-span text is visible text; math, image alt text and HTML tags are not. A soft or hard line break separates visible text: an anchor may not span a line break or a block boundary. The content of source blocks (B18) is not visible text; it is addressed with `source` refs.

| Ref | Field and shape | Meaning |
|---|---|---|
| Range | Fields directly on the step: `"select": "quick brown"`, optional `"occurrence": 2`, optional `"within": <block ref>` | The n-th occurrence (default 1, counted in document order) of that visible text. |
| Position | `"at": { "after": "quick" }` or `"at": { "before": "quick" }`, each with optional `occurrence` and `within`; or `"at": { "block": <block ref>, "edge": "start" \| "end" }`; or `"at": { "document": "start" \| "end" }`; or `"at": "caret"` | A caret position. `"caret"` is where the caret was left by the previous step (after typed or pasted text, at the start of a new block after `enter`, after an inserted inline element, at the end of an inserted block). |
| Block | `"block": { "containing": "text", "kind": "<kind>", "occurrence": 1 }`; or `"block": { "empty": true, "kind": "<kind>", "occurrence": 1 }` for a block with no visible text; or `"block": "caret"` | The innermost node of that kind whose visible text contains the text (or the n-th empty one; or the one holding the caret). Kinds: `paragraph`, `heading`, `list_item`, `list`, `quote`, `alert`, `table`, `footnote_definition`, `block` (innermost text block of any kind). In `insert_block` and `move_block`, `after` and `before` take a block ref or a source-block ref as their value. |
| Source block | `"block": { "source": 1, "kind": "code" \| "math" \| "diagram" \| "html" \| "front_matter" \| "link_definitions" }` or `"block": { "source_containing": "fn main" }` | The n-th source block of that kind, or the one whose source contains the text. Valid wherever a block ref is. |
| Table cell | `"cell": { "table": 1, "row": 1, "col": 1 }` | 1-based; tables counted in document order; row 1 is the header row. The table commands take `table`, `row` and `col` directly on the step. |
| Image | `"image": { "alt": "alt text" }` or `"image": { "src": "path" }` | The first image with that alt text or source. |

A step whose reference matches nothing is an error in the case, not in MDEdit.

### 5.2 Formatted-view steps

Typing steps (`type`, `replace`, `cell_replace`) insert their text literally: they never trigger the syntax conversions of §5.3 of the requirements. `width` is an integer number of pixels.

| `op` | Fields | Effect |
|---|---|---|
| `type` | `at`, `text` (no line breaks) | Type text at the position. |
| `replace` | range, `with` (no line breaks) | Select the range and type the replacement; empty `with` deletes. |
| `enter` | `at` | Press Enter: splits the block; in a list item, creates a new item; in an empty list item, leaves the list. |
| `shift_enter` | `at` | Insert a hard line break. |
| `backspace` / `delete` | `at`, optional `count` (default 1) | Press the key at the position. |
| `toggle_mark` | range, `mark`: `bold` `italic` `strike` `underline` `sub` `sup` `code` | Toggle the format on the range. |
| `set_link` | range, `href`, optional `title` | Make the range a link, or change its target. |
| `remove_link` | range | Remove the link from the range, keep the text. |
| `set_block` | block, `to`: `paragraph`, `heading1`…`heading6` | Change the text block's type. |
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
| `raw_replace` | `find`, `with`, optional `occurrence` | In raw view: replace text in the source. `\n` in `find` matches any line ending; `\n` in `with` is pressing Enter. |
| `undo` / `redo` | optional `count` | In the current view (B20). |
| `convert_eol` | `to`: `LF` \| `CRLF` | The "Convert line endings" command. |
| `save` | — | Ctrl+S. Produces a result for checks (§6). |
| `save_as` | `encoding`: `utf-8`, `utf-8-bom`, `utf-16le`, `utf-16be`, or a WHATWG label such as `windows-1251` | Save As with that encoding. |
| `answer` | `choice`: `utf8` \| `overwrite` \| `cancel` | Answers a pending `needs-encoding-choice` or `needs-lossy-confirm`. |
| `reopen_with_encoding` | `encoding` | Reopen the file with a forced encoding. |

## 6. Checks

A check applies to the **last** `save` (or `save_as`, or `answer` that saves) unless it has `"after_step": n` (0-based index into `steps`). Open-time checks (`detected`, `blocks`) apply to the state right after opening.

How the runner computes the comparisons:
- **`bytes` with `text`:** the text excludes any BOM. The runner encodes it with the encoding and BOM of the written file, which `output_encoding` checks separately. Use `base64` when the exact bytes matter beyond that.
- **`unchanged_except`:** a minimal line diff (Myers) of input against output, where a line includes its line ending. If several minimal alignments exist, the check passes when any one of them satisfies it.
- **`equivalent_to`:** front matter is cut off both texts by the B14 rule and compared byte for byte. The rest of each text is rendered by `comrak` with its GitHub options (tables, strikethrough, autolinks, task lists, footnotes, alerts, `$` math). The HTML is normalized by sorting attributes, writing line endings as LF, and collapsing whitespace between tags, but not inside `pre`, `code` or text. Where `comrak` departs from B14 or B15, both sides are rendered the same way, so the comparison stays fair.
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
| `output_encoding` | `encoding` (WHATWG label), `bom` (true \| false) | The written file has this encoding and BOM. |
| `detected` | any of `encoding` (WHATWG label), `bom`, `eol` (dominant: `LF` `CRLF` `CR`), `mixed_eol`, `lossy`, `view` (`formatted` \| `raw`) | The open result. |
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
