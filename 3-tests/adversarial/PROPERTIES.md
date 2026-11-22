# Adversarial set — property-based tests

These properties cover what single data cases cannot: they hold for every generated input, and a failing input should be shrunk and added to the data cases. Each property names its requirement IDs and B-numbers, the generator, the oracle and examples the generator must be able to produce.

"Reference parser" means a GitHub-dialect parser that is not MDEdit's own code (the same one the runner uses for `equivalent_to`).

## Shared generators

**G-BYTES** — arbitrary byte strings, 0 to 4,096 bytes, biased toward: ASCII text; the three BOMs at offset 0 and elsewhere; `0x00`; `0x0D`, `0x0A` in every combination; bytes `0x80`–`0xFF`; truncated UTF-8 sequences; UTF-16 code units with unpaired surrogates.

**G-DOC** — a Markdown document built from a block grammar, then rendered to source with *random style choices per block*:

- Blocks: paragraph (1–4 lines), ATX heading (with or without closing hashes), Setext heading, bullet / ordered / task list (nesting depth up to 3, tight or loose, random per item), quote (depth up to 3), alert, table, fenced or indented code, `$$` math, ```` ```mermaid ````, HTML block, thematic break, link definitions, footnote definition, optional front matter.
- Style choices: bullet `-` `*` `+`; ordered `.` `)`; start number; 1–4 spaces after a list marker, or a tab; quote prefix `>` or `> `; lazy continuation lines; 0–3 spaces of block indentation; emphasis `*` or `_`; trailing spaces (0, 1, 2, 5) and trailing tabs; hard break as backslash or spaces; table with or without outer pipes and padding, short rows, long rows; fence character and length; 1–3 blank lines between blocks, some holding spaces.
- Inline content: words from a fixed vocabulary (so anchors are unique), emphasis, strong, code spans, inline, full, collapsed and shortcut links, autolinks, images, inline math, entities, backslash escapes, inline HTML, footnote references.
- Line endings: each line independently LF, CRLF or lone CR with document-level weights; the final line ending present or absent; 0–3 trailing blank lines.

The generator must check its own output with the reference parser and discard documents whose block outline differs from the intended one. It records, for each top-level block, its input line range.

**G-EDIT** — one step from §5.2 of the contract that is applicable to a chosen block of a G-DOC document (text replace, type, toggle mark, set block type, wrap, lift, indent, outdent, toggle task, insert, delete or move block, table commands, cell replace, source replace), with its anchor taken from the fixed vocabulary.

---

## P-A-01 — Any bytes survive an unedited save

- **Statement:** for every byte string, opening it and saving it at once writes the same bytes. The same holds after any number of view switches, and for every simulated system code page.
- **Requirements:** F-5, F-3. **Behaviours:** B1, B9, B19.
- **Generation:** G-BYTES; `system_ansi` drawn from windows-1250, -1251, -1252, -1253, shift_jis, gbk; 0–3 `switch_view` steps before `save`; file name `.md`, `.markdown` or `.txt`.
- **Oracle:** `bytes_equal_input`. Never `needs-encoding-choice` or `needs-lossy-confirm`.
- **Examples:** `EF BB BF FF 0A`; `FF FE 41 00 00 D8 0A` (odd length, unpaired surrogate); `2D 2D 2D 0D 0D 0A 00 2D 2D 2D` (front-matter-like, `\r\r\n`, NUL, no final line ending).

## P-A-02 — Edit sequences undone in full restore the original bytes

- **Statement:** for every document and every sequence of *n* edits (formatted, raw, `convert_eol`, with view switches in between), undoing everything gives a document whose save is byte-identical to the input.
- **Requirements:** F-5, V-5. **Behaviours:** B1, B20.
- **Generation:** G-DOC; 1–6 steps from G-EDIT, `raw_replace`, `convert_eol` and `switch_view`; then `undo` repeated until the model of B20 says the history is empty (a visit to the other view counts as one step); optionally `redo` *k* times followed by `undo` *k* times.
- **Oracle:** `bytes_equal_input`.
- **Examples:** a loose list with a lazy line, `toggle_mark` on one word, `switch_view`, `raw_replace`, `switch_view`, `undo` ×2; a mixed-ending table, `table_insert_column`, `convert_eol` to LF, `undo` ×2; a paragraph ending in `\` at the end of a file without a final line ending, `enter` in the middle, `undo`.

## P-A-03 — An edit changes only its own top-level block

- **Statement:** after one edit in top-level block *k*, every input line outside block *k* and the blank lines next to it is present in the output with identical bytes, line ending included, and in the same order.
- **Requirements:** F-5. **Behaviours:** B2, B7.
- **Generation:** G-DOC with at least three top-level blocks; one G-EDIT step in a random block; `save`. Exclude steps that B17 defines as touching the end of the document (footnote insertion) and `move_block`, which have two affected regions (test those with both regions allowed).
- **Oracle:** `unchanged_except` with the line range of block *k* extended over its adjacent blank lines.
- **Examples:** three identical paragraphs, edit in the second (catches content-search mapping); a block between a tab-indented code block and a table without outer pipes; the first block after front matter with no blank line between them.

## P-A-04 — An edit never changes the meaning of an untouched block

- **Statement:** after one edit in block *k*, parse the output with the reference parser. Every top-level block other than *k* has the same kind and renders to the same HTML as before, and the number of top-level blocks changes only by what the edit itself adds or removes.
- **Requirements:** F-5, MD-3. **Behaviours:** B2, B11, B14, B15.
- **Generation:** G-DOC, biased so that block *k* has hazardous neighbours: a paragraph directly above; a `---` rule below; two lists of the same marker on both sides; an indented code block after a list; a quote on both sides; a `---` rule as the first or second block; an unclosed fence or HTML block before it. The edit is `delete_block`, `insert_block` (every kind), `set_block`, `lift`, `wrap` or `move_block`.
- **Oracle:** per-block HTML comparison of input and output for all blocks other than *k*; front matter present in the output only if it was present in the input (or was inserted by the step).
- **Examples:** `- a` / paragraph / `- b`, delete the paragraph; paragraph / `---` / text / `---`, delete the first paragraph; list / paragraph / four-space indented code, delete the paragraph (the code becomes a paragraph of the list item: see README, question 2).

## P-A-05 — Typed text comes back as the same text

- **Statement:** for every string *s*, putting *s* into the document as plain text and saving gives a file in which the reference parser sees a block of the same kind whose text content is exactly *s*, with no emphasis, code, link, image, HTML, math or footnote node inside it, and with no new block before or after it.
- **Requirements:** MD-5, F-5. **Behaviours:** B13, B5.
- **Generation:** *s* is 1–40 characters from an alphabet weighted toward `` * _ ` ~ [ ] ( ) < > & # + - = | \ ! : . $ ^ `` digits, letters and spaces, without leading or trailing spaces; also fragments such as `1.`, `1)`, `[x]`, `[!NOTE]`, `www.a.co`, `http://a.co`, `&amp;`, `<b>`, `---`, `===`, ```` ``` ````. Contexts: `insert_block` paragraph, heading, quote, alert, list item (via `items`), table cell (via `rows`); `replace` of a word at the start, middle and end of a paragraph line, of a continuation line (after a soft break), of a lazy line, of a heading, of a table cell. The document may hold link definitions whose labels are substrings of *s*.
- **Oracle:** reference parse of the output; compare the visible text of the target block with *s* (whitespace runs collapsed) and check the node kinds.
- **Examples:** `*` alone; `a\` at the end of a paragraph line that is followed by another line; `[d]` in a document that defines `[d]: /x`; `1) x` as the text of a new paragraph; `|` and `\|` in a table cell; `===` on the second line of a paragraph.

## P-A-06 — No escape without need

- **Statement:** if a string *s* placed unescaped in its context already parses as literal text *s* (reference parser), then MDEdit writes it unescaped: the output contains *s* verbatim.
- **Requirements:** MD-5. **Behaviours:** B13.
- **Generation:** as P-A-05, but keep only the (*s*, context) pairs for which the reference parser, given the hand-built unescaped source, returns a single block of the intended kind with text *s* and no inline nodes. Apply both paths: new content (`insert_block`) and rewritten content (a paragraph that contains *s* and gets a `toggle_mark` on another word).
- **Oracle:** `contains` *s*; and the output holds no more backslashes than the input (rewritten path) or none (new path).
- **Examples:** `snake_case_name`; `2 * 3 * 4`; `#hashtag`; `a|b` outside a table; `C:\dir\file`; `1.5`; `[[wiki]]`; `x < y`.

## P-A-07 — Line endings are conserved

- **Statement:** after any edit, (a) every output line whose content equals an untouched input line keeps that line's ending; (b) the number of lines with each non-dominant ending never grows; (c) the file ends with a line ending exactly if the input did; (d) the number of trailing blank lines is unchanged.
- **Requirements:** F-4, F-5. **Behaviours:** B7, B8.
- **Generation:** G-DOC with mixed endings (include documents where the dominant ending is CR, documents with a two-way and a three-way tie, and documents with no line ending at all); one or two G-EDIT steps or a `raw_replace` whose `with` contains `\n`.
- **Oracle:** computed from the input line table and the `line_endings` of the output as stated in (a)–(d). For ties the dominant ending is CRLF.
- **Examples:** `a\rb\rc\n` with a row appended to a table on the last line; a CRLF file whose only LF is inside a code block, `source_replace` adding a line next to it; a file with no final line ending and two trailing blank lines containing spaces.

## P-A-08 — Encodings round-trip, and nothing is written when a character does not fit

- **Statement:** encode a text *t* in encoding *E*; open; apply a raw edit that inserts string *u*; save. If every character of *u* is representable in *E*, the result is `saved` and the bytes are the encoding of the edited text in *E*, with the BOM exactly as in the input. Otherwise the result is `needs-encoding-choice`, `chars` is exactly the set of unrepresentable characters of *u*, and no bytes are written; `answer utf8` then writes the edited text as UTF-8, and `answer cancel` writes nothing.
- **Requirements:** F-3. **Behaviours:** B9, B6.
- **Generation:** *E* from UTF-8, UTF-8 with BOM, UTF-16 LE/BE with BOM, UTF-16 LE/BE without BOM, windows-1250/1251/1252/1253 (with matching `system_ansi`). *t* drawn from the repertoire of *E*, and constrained so that B9 detects *E* (for the BOM-less encodings: not valid UTF-8 and not UTF-8 with stray bytes by B9a, v1.4; for UTF-16 without BOM: zero bytes on one parity only). *u* drawn from: ASCII, the repertoire of *E*, characters just outside it (`€` for ISO-8859-1-like tables, `Ω`, `→`), astral characters.
- **Oracle:** `detected.encoding`, `status`, `chars`, and `bytes` computed by an independent encoder.
- **Examples:** windows-1252 text + `u` = `€` (representable, byte `0x80`); windows-1251 text + `u` = `é`; UTF-16 BE without BOM + `u` = `😀` (surrogate pair, big-endian).

## P-A-09 — A raw edit is a text replacement and nothing else

- **Statement:** for every document and every raw replacement, saving from raw view writes the input with exactly that replacement applied (typed line breaks written with the dominant ending); switching to formatted view before saving writes the same bytes.
- **Requirements:** V-5, F-5, F-4. **Behaviours:** B19, B7, B2.
- **Generation:** G-DOC or G-BYTES restricted to valid UTF-8; `find` is a substring of the source (possibly spanning a line ending); `with` is arbitrary text, including Markdown syntax that changes the block structure (`---`, ```` ``` ````, `> `, a blank line).
- **Oracle:** `bytes` computed by string replacement on the decoded input; the two save paths compared with each other.
- **Examples:** replacing `\n\n` between two list items by `\n`; inserting ```` ``` ```` above a table (the rest of the file becomes code, and still must be saved verbatim); replacing a CRLF by a space in a file that also has lone CRs.

## P-A-10 — Undo and redo follow the two-history model

- **Statement:** for every sequence of edits, view switches, undos and redos, the saved bytes equal the saved bytes of a fresh session that performs only the edits that the B20 model says are in effect at the end.
- **Requirements:** V-5. **Behaviours:** B20, B1.
- **Generation:** G-DOC; 3–12 steps from: G-EDIT (formatted view), `raw_replace` (raw view), `switch_view`, `undo`, `redo`. A reference model keeps one history per view; on entering a view, the edits made during the visit to the other view are pushed to this view's history as one step; a new edit clears the redo stack.
- **Oracle:** `bytes` equality between the two sessions.
- **Examples:** formatted edit, switch, two raw edits, switch, undo, redo, undo ×2; raw edit, switch, switch, undo; formatted edit, undo, new formatted edit, redo (the redo must do nothing).

## P-A-11 — Table commands keep the grid

- **Statement:** read a table as a rectangular grid (header width decides the column count; missing cells are empty; cells beyond the header width do not exist). After any sequence of table commands and cell edits, the reference parser reads from the output exactly the grid and alignments that result from applying the same commands to that model. Other tables in the document keep their bytes.
- **Requirements:** F-5, F-6. **Behaviours:** B3, B5, B10, B13.
- **Generation:** 1–3 tables per document, each 1–5 columns and 0–5 body rows, with random style (outer pipes, padding, alignment row spelling), random short and long rows, cells holding escaped pipes, code spans with pipes, backslashes at the end, `<br>`, emphasis and empty text; tables at top level, in a quote and in a list item; 1–5 steps from the table commands and `cell_replace`.
- **Oracle:** cell texts and alignments from the reference parse compared with the model; `unchanged_except` for the lines of the other tables; the block is still a table (a one-column table without outer pipes is not).
- **Examples:** a two-column table without outer pipes, delete one column; a row with an extra cell, insert a column at the right; a no-padding table, `cell_replace` with `a\`.

## P-A-12 — Source blocks contain what was put into them

- **Statement:** after `source_replace` or `insert_block` with content *c*, the reference parser reads a block of the same kind whose literal content is exactly *c*, the container structure around it is unchanged, and every unchanged content line keeps its bytes.
- **Requirements:** F-5, MD-1, MD-2, MD-4. **Behaviours:** B18.
- **Generation:** code, math and diagram blocks at top level and nested up to three deep in quotes, alerts, list items and footnote definitions with random indentation (including tabs and a fence indented 1–3 spaces); fenced with backticks or tildes of length 3–6, or indented; closed or unclosed at the end of the file. *c* is 0–8 lines drawn from: plain text, blank lines, lines of 3–7 backticks or tildes with and without an info string, lines that start with `>`, `-`, `1.`, `#`, four spaces or a tab, lines with trailing spaces.
- **Oracle:** literal of the block in the reference parse equals *c*; outline of the document unchanged; `unchanged_except` for the lines of *c* that were already present.
- **Examples:** a three-backtick block in a list item in a quote, new content with a line of four backticks; an indented code block, new content whose first line is blank (not expressible as indented code: the block must become fenced or B6 applies); a tilde fence, content `~~~` followed by ```` ``` ````.

## P-A-13 — List operations keep the tree

- **Statement:** model a list as a tree of items with text. After `enter` (split), `indent`, `outdent`, `lift`, `delete_block`, `toggle_task` or a text edit, the reference parser reads the tree that results from applying the operation to the model: same item texts in the same order, same nesting, same task states, same start number; a list that was tight and received no blank line by the operation is still tight; lists that were separate are still separate.
- **Requirements:** F-5, F-6. **Behaviours:** B3, B5, B10, B11.
- **Generation:** lists with markers `-` `*` `+` `1.` `1)`, start numbers 0–999, content offsets 2–5 or a tab, nested 1–4 deep with mixed kinds, items with several paragraphs, code blocks and lazy lines; two or three lists directly after one another with different markers; the list inside a quote or alert in a third of the cases.
- **Oracle:** tree comparison on the reference parse; `unchanged_except` restricted to the lines of the top-level list.
- **Examples:** `10. a` with a nested bullet list, indent the second nested item; a `-` list directly followed by a `*` list, split the last item of the first; a loose list whose only blank line is before the last item, delete that item.

## P-A-14 — "Convert line endings" changes line endings only

- **Statement:** tokenize the input into content and line endings (CRLF first, then lone CR, then LF). After `convert_eol` to *X*, the output is the same content with every line ending replaced by *X*; no line ending is added at the end of the file or removed from it. Converting twice equals converting once. Converting to LF and then to CRLF equals converting to CRLF.
- **Requirements:** F-4. **Behaviours:** B7, B8.
- **Generation:** G-DOC and G-BYTES restricted to valid UTF-8, with dense sequences of `\r` and `\n` (`\r\r\n`, `\n\r`, `\r\n\r\n\r`), in UTF-8 and UTF-16.
- **Oracle:** `bytes` computed by the tokenizer above.
- **Examples:** `a\r\r\nb`; `\n\r\n\r`; a UTF-16 LE file where `0D 00 0A 00` must become `0A 00` and the byte pair `0A 0D` inside a code unit (U+0D0A) must not be touched.
