# MDEdit document core — property-based tests (conformance set)

These properties complement the data cases in `cases/`. Each one states an invariant over generated inputs and edits that no finite list of cases can cover. They do not repeat the single-example checks of the data cases; they generalise them.

Common vocabulary:

- **Reference renderer**: a GitHub-dialect renderer that is not MDEdit's own code (the same one the `equivalent_to` check uses), with front matter split off by the B14 rule and compared byte for byte.
- **Snippet library**: a fixed list of block snippets, at least one per construct of requirements §4 (ATX and Setext headings, paragraphs with soft and hard breaks, emphasis in both delimiter styles, code spans, fenced and indented code, quotes and nested quotes, bullet, ordered and task lists with tight and loose spacing, thematic breaks, inline and reference links, autolinks, images, escapes, entities, HTML blocks and inline HTML, tables with and without outer pipes, strikethrough, footnotes, all math forms, Mermaid, front matter, the five alerts, and the unsupported syntaxes of §4.4). Snippets include the CommonMark 0.31.2 and GFM specification examples.
- **Document generator**: picks 1–30 snippets, joins them with one or more blank lines (so that each snippet stays its own top-level block; checked with the reference renderer, and rejected otherwise), optionally prepends front matter, and then applies a line-ending plan (all LF, all CRLF, all CR, or a random mix), a final-line-ending choice (present, absent, or followed by 1–3 trailing blank lines), and optionally a BOM.

---

### P-CONF-01 — Unedited save is the identity on any bytes

- **Statement:** for every input byte string, open then save writes exactly the input bytes; the same holds after any number of view switches with no edits.
- **Requirements / behaviours:** F-5, F-3, F-4, V-5; B1, B19.
- **Generation:** (a) documents from the document generator, encoded in every supported encoding (UTF-8 with and without BOM, UTF-16 LE/BE with and without BOM, windows-1252, windows-1251 with `system_ansi` set accordingly); (b) arbitrary byte strings of length 0–4096, including invalid UTF-8, lone surrogates in UTF-16, NUL bytes and lone CR; (c) every CommonMark and GFM spec example as its own file. Optionally insert 0–3 `switch_view` steps before the save.
- **Oracle:** byte comparison with the input. Any difference is a failure.
- **Examples:** `"\tfoo\tbaz\t\tbim\n"`; the bytes `EF BB BF 41 FF 0D 42` (BOM, invalid byte, lone CR, no final ending); `"---\r\ntitle: x\r\n...\r\n\r\n> [!NOTE]\n> mixed endings"`.

### P-CONF-02 — An edit sequence followed by as many undos restores the original bytes

- **Statement:** for a random sequence of n formatted-view edits on a document, followed by n `undo` steps, the save writes the original bytes.
- **Requirements / behaviours:** F-5, V-5; B1, B20.
- **Generation:** documents from the document generator; edits drawn uniformly from the formatted-view ops of contract §5.2 with references chosen from the document's visible text (replace, type, toggle_mark, set_block, wrap, lift, indent, outdent, toggle_task, insert_block, delete_block, move_block, table ops, set_link, remove_link, set_image, set_alert_type, source_replace). n from 1 to 10.
- **Oracle:** byte comparison with the input.
- **Examples:** `"*   a\n*   b\n"` with `indent b`, `toggle_mark a italic`, undo ×2; `"| a |b|\n|:-|-|\n|1|2|\n"` with `table_insert_column`, `table_set_align`, undo ×2; `"Text [x][r].\n\n[r]: /u\n"` with `remove_link x`, `delete_block`, undo ×2.

### P-CONF-03 — Locality: only the edited top-level block and its separating blank lines change

- **Statement:** after a single formatted-view edit inside top-level block k, every input line outside block k and the blank lines around it is present in the output with its exact bytes, in the same order.
- **Requirements / behaviours:** F-5; B2.
- **Generation:** documents from the document generator with at least 3 blocks; choose k at random and one edit whose reference lies inside block k (any op except move_block, delete_block and the insertion ops, which are covered by P-CONF-04).
- **Oracle:** `unchanged_except` with the line range of block k extended by the adjacent blank lines, computed from the reference parser's source positions of the input.
- **Examples:** a table followed by a paragraph, edit in the paragraph; `"Setext\n===\n\n* * *\n\n- [ ] a\n"`, toggle_task in the list; `"---\nk: v\n---\n\n<div>\nx\n</div>\n\nPara.\n"`, replace in Para.

### P-CONF-04 — Block insertion, deletion and moves never change the meaning of other blocks

- **Statement:** after inserting, deleting or moving one block, the reference renderer's output for every other top-level block is unchanged, and the inserted or moved block renders as the requested block kind. No neighbour merges with, absorbs, or is absorbed by the new block.
- **Requirements / behaviours:** F-5, F-6; B2, B5, B11.
- **Generation:** documents from the document generator; pick a position between two blocks and a block content from contract §5.3 (all kinds, with random plain text, including texts that start with `#`, `-`, `1.`, `>`, `|`, four spaces, or `<div>`); or pick a block to delete or move.
- **Oracle:** render input and output with the reference renderer; compare the list of top-level HTML fragments with the expected list (input list with one fragment inserted, removed or moved). The inserted fragment's element must match the block kind.
- **Examples:** insert `hr` after the paragraph `"Text"` (must not make a Setext heading); insert a paragraph after `"<div>\nx\n</div>"` (must not be swallowed); insert a bullet list after `"- a\n- b"` (must not merge, B11).

### P-CONF-05 — Plain text edits change only the edited characters

- **Statement:** a `replace` or `type` whose new text consists only of letters, digits and single spaces, inside a paragraph, heading or table cell, produces exactly the input bytes with the visible-text range replaced at its source position.
- **Requirements / behaviours:** F-5; B4.
- **Generation:** documents from the snippet library restricted to paragraphs, headings (ATX with and without closing sequence, Setext), lists, quotes and tables; select a random range of visible text that lies inside one text run (no formatting boundary, no escape or entity inside it); replacement from `[A-Za-z0-9 ]{0,12}` without leading or trailing spaces.
- **Oracle:** compute the expected bytes by mapping the visible range to its source offsets with the reference parser's source positions and splicing; compare exactly. Strength: should (B4 is a quality target); the `equivalent_to` part is must.
- **Examples:** `"## Old title ##\n"` replace `Old`; `"> > line one\n> > line two\nlazy line\n"` replace `two`; `"|a|bb|\n|-|-|\n|one|two|\n"` replace `two` in cell (3,2).

### P-CONF-06 — Typed text survives as literal text, with only the necessary escapes

- **Statement:** typing any string s (without line breaks) into an empty position of a paragraph yields, after save and re-render with the reference renderer, a paragraph whose text content is exactly the original text with s inserted, with no added formatting, link, autolink, HTML or block structure. In addition, no backslash is written before a character whose removal would not change the rendering (minimality).
- **Requirements / behaviours:** MD-5, F-5; B13, B5.
- **Generation:** s drawn from an alphabet weighted towards syntax characters: `* _ ~ \` [ ] ( ) ! # + - . | < > & : = \\ $` and digits, letters, spaces, plus the fixed words `www.`, `http://`, `https://`, `[[`, `==`, `:smile:`, `C:\\`, `1.`, `<b>`, `&amp;`. Insertion at the start, middle or end of a paragraph, and at the start of a paragraph line that follows a soft break.
- **Oracle:** (1) the rendered text content equals the expected string and the paragraph contains no element other than text; (2) for each backslash in the written block that was not in the input, deleting it changes the reference rendering.
- **Examples:** `*not emphasis*` at the start; `1. item` at the start of the second line of a paragraph; `www.example.com and a|b and 2 * 3`.

### P-CONF-07 — Line endings: untouched lines keep theirs, new lines use the dominant style, the end of file is stable

- **Statement:** for any document and any edit sequence, (1) every input line that the line diff keeps unchanged keeps its own line ending; (2) every line ending in the output that is not an input line's ending equals the dominant style of the input (B7: most frequent of LF, CRLF, CR; tie → CRLF); (3) the output has a final line ending if and only if the input has one; (4) the number of trailing blank lines is unchanged unless the edit deleted them.
- **Requirements / behaviours:** F-4; B7, B8.
- **Generation:** documents from the document generator with random line-ending plans; 1–5 random edits including insert_block, enter, shift_enter, source_replace with `\n` in `with`, and raw_replace with `\n`.
- **Oracle:** line diff of input against output; compute the dominant style from the input; check (1)–(4).
- **Examples:** `"A\r\n\nB\n\nC"` (LF dominant, no final ending) with an inserted paragraph at the end; `"x\ry\r\n"` (tie → CRLF) with enter in `x`; `"Text.\n\n\n"` with a block appended.

### P-CONF-08 — Convert line endings changes nothing but line endings and round-trips

- **Statement:** `convert_eol` to style S writes the input with every line ending replaced by S and no other byte changed; converting to LF and then to CRLF equals converting directly to CRLF; a missing final line ending stays missing.
- **Requirements / behaviours:** F-4; B7, B8.
- **Generation:** documents from the document generator with random mixes including lone CR, in every encoding.
- **Oracle:** compare with the input after a regex replacement of `\r\n|\r|\n` by S (on decoded text, re-encoded in the original encoding and BOM).
- **Examples:** `"a\rb\nc\r\nd"`; a UTF-16 BE file with BOM and mixed endings inside a code block; a front matter block with CRLF in an LF file.

### P-CONF-09 — Encoding detection follows the B9 decision procedure

- **Statement:** for any byte buffer, `detected.encoding`, `bom` and `lossy` equal the result of the B9 procedure: BOM first; else valid UTF-8; else UTF-16 without BOM when the zero bytes in the first 64 KB sit (almost) only at odd offsets (LE) or only at even offsets (BE) and a strict decode succeeds; else the simulated system code page (windows-1252 when it is 65001 or unmapped).
- **Requirements / behaviours:** F-3; B9.
- **Generation:** random Unicode texts encoded in each supported encoding with and without BOM; random byte strings; deliberate near-misses (UTF-16 with an odd byte count, a UTF-8 sequence truncated at the 64 KB boundary, windows-1252 text that happens to be valid UTF-8, UTF-16 text whose characters are all below U+0080 and which is therefore valid UTF-8); `system_ansi` from {windows-1252, windows-1251, windows-1250, utf-8}.
- **Oracle:** a straightforward reference implementation of the B9 procedure in the test harness ("almost only" is checked with a fixed tolerance stated in the harness, e.g. ≥ 95 % of zero bytes on one parity).
- **Examples:** `FF FE` + UTF-16 LE text with a lone surrogate (`lossy: true`); `"caf\xE9"` with system 65001 (→ windows-1252); `"# a\n"` encoded as UTF-16 BE without BOM (valid UTF-8 → utf-8; see README specification question Q6).

### P-CONF-10 — Encodings round-trip, and unrepresentable characters are never lost silently

- **Statement:** (1) for text representable in encoding E, `save_as E` followed by reopening with E yields the same text and an unedited save of the reopened file yields the same bytes; (2) if the text contains a character not representable in E, the save returns `needs-encoding-choice` listing exactly the unrepresentable characters (each once), and after answering `utf8` the written file decodes as UTF-8 to the full text.
- **Requirements / behaviours:** F-3; B9, B6.
- **Generation:** random texts from per-encoding repertoires (all of Unicode for UTF-8/16; the 1252 and 1251 tables) mixed, for part (2), with 1–5 characters outside the repertoire (CJK, emoji, Cyrillic for 1252, Latin accents for 1251).
- **Oracle:** byte and text comparisons; set comparison of `chars`.
- **Examples:** `"Grüße €"` in windows-1252; `"Привет 😀"` saved as windows-1251 (→ `chars: ["😀"]`); `"a\u0000b"` in UTF-16 LE.

### P-CONF-11 — Style inference: new content follows the document's uniform style

- **Statement:** in a document whose existing content uses one consistent style per B10 aspect, every block or mark that MDEdit writes uses that style; in a document with no evidence for an aspect it uses the B10 default.
- **Requirements / behaviours:** F-6; B10, B11.
- **Generation:** a style vector drawn from the B10 table (emphasis `*`/`_`, strong `**`/`__`, bullet `-`/`*`/`+`, ordered `.`/`)`, numbering incrementing/all-ones, content indent 1–4 spaces after the marker, heading ATX/Setext and closing hashes, fence ``` or ~~~ of length 3–5, thematic break among `---`, `***`, `* * *`, `___`, `- - -`, hard break backslash/two spaces); a document rendered from the snippet library in that style; then one insertion or formatting edit per aspect, placed so that it is not adjacent to a list of the same type (B11 is tested separately in the data cases).
- **Oracle:** a regex per aspect applied to the changed lines only; intraword emphasis must always use `*` (B11).
- **Examples:** a `_`/`__`, `+`, `1)`, Setext, `~~~~`, `* * *` document with "insert hr", "toggle italic", "wrap in ordered list"; a document with no lists, where "wrap in bullet list" must give `- `; a document using `-   ` items where an inserted list uses `-   `.

### P-CONF-12 — Source blocks: new content is exactly the code text, untouched lines keep their bytes

- **Statement:** after `source_replace` on a code, math, diagram, HTML or front-matter block with random new content, (1) the reference parser reads the block's content as exactly the new content; (2) every unchanged line of the block keeps its bytes; (3) every new or changed line carries the block's container prefix and indentation; (4) if the content contains a fence-like line, the fence is long enough that the block does not end early.
- **Requirements / behaviours:** F-5, MD-1, MD-2, MD-3, MD-4, MD-6; B18.
- **Generation:** source blocks placed at top level, in quotes, in alerts, in list items (indent 2–4) and in nested combinations; fences of both characters and lengths 3–6; content lines drawn from a pool containing ``` `` ``` ```, ```` ```` ````, `~~~`, `$$`, `---`, `...`, tabs, trailing spaces, `\`, `<!--`, and Markdown syntax.
- **Oracle:** reference parser's literal content of the block equals the expected content; line diff for (2); regex on the new lines for (3).
- **Examples:** a ```` ``` ```` block in a list item receiving the content `` "```js\nx\n```" ``; front matter receiving a line `...`; a `$$` block in an alert receiving `$$` inside `\text{}`.

### P-CONF-13 — Table operations keep the grid, the alignment vector and the per-table style

- **Statement:** for any GFM table and any sequence of table operations (insert/delete row and column, set alignment, cell_replace with arbitrary text including `|` and `\`), the reference parser reads a table whose cell texts and alignments equal a simple grid model updated by the same operations, and whose outer-pipe usage equals the original table's.
- **Requirements / behaviours:** F-5, F-6; B2, B10, B11, B13.
- **Generation:** tables with 1–5 columns and 0–6 body rows, random alignments, with or without outer pipes, aligned or compact, with escaped pipes inside code spans; 1–8 operations.
- **Oracle:** grid comparison through the reference renderer's HTML (`<th>`/`<td>` text and `align`/`style` attributes); a regex on each table line for outer pipes; cell texts containing a hard break must use `<br>` (B11).
- **Examples:** `"a | b\n--|--\n1 | 2\n"` with insert column + `cell_replace "x|y"`; a header-only table with insert row; an aligned table with set_align right on every column.

### P-CONF-14 — Raw/formatted view switching and per-view undo follow the B20 model

- **Statement:** for any interleaving of formatted edits, raw edits, `switch_view`, `undo` and `redo`, the saved text equals the text computed by a model in which each view keeps its own undo stack and the edits of the last visit to the other view form one undo entry.
- **Requirements / behaviours:** V-5, V-2, F-5; B19, B20, B1.
- **Generation:** documents from the snippet library; 2–15 steps drawn from: formatted replace/type, raw_replace, switch_view, undo (count 1–3), redo.
- **Oracle:** the model's text compared with the save (exact bytes whenever every applied edit is a raw edit or the result returns to an earlier state; `equivalent_to` plus `unchanged_except` otherwise).
- **Examples:** formatted edit, switch, raw edit ×2, switch, undo; switch, raw edit, undo, redo, switch, formatted edit, undo ×2; formatted edits ×3, switch, undo, switch, redo.
