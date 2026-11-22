# MDEdit document core — property-based tests (merged suite)

These properties complement the data cases in `cases/`. Each states an invariant over generated inputs that no finite list of cases covers. A failing input should be shrunk and added to the data cases. They follow `TEST-CONTRACT.md` **v1.2**.

Sources: the conformance set (`P-CONF-01` … `P-CONF-14`) and the adversarial set (`P-A-01` … `P-A-14`). Each property below names the source properties it replaces. The specification questions of `TEST-JUDGEMENT.md` §5 (Q1–Q26) were answered on 2026-11-12 and are part of contract v1.2; the parts that were reported at **should** only because a question was open are **must** now. Parts that rest on B3 or B4 (quality targets) stay **should**.

## Shared vocabulary and generators

- **Reference renderer:** the renderer of `equivalent_to` (contract §6): front matter cut off by the B14 rule and compared byte for byte; the rest rendered by `comrak` with its GitHub options; HTML normalised as the contract says. Not MDEdit's own code, and not `pulldown-cmark`.
- **G-BYTES:** byte strings of 0–4,096 bytes, biased toward ASCII text, the three BOMs at offset 0 and elsewhere, `0x00`, every combination of `0x0D`/`0x0A`, bytes `0x80`–`0xFF`, truncated UTF-8 sequences, and UTF-16 code units with unpaired surrogates.
- **G-DOC:** a document built from a block grammar (paragraphs of 1–4 lines; ATX headings with and without closing hashes; Setext headings; bullet, ordered and task lists nested up to 3 deep, tight or loose per item; quotes up to 3 deep; the five alerts; tables with and without outer pipes, padded or compact, short and long rows; fenced code (both characters, lengths 3–6) and indented code; `$$` and ```` ```math ```` blocks; ```` ```mermaid ````; HTML blocks; thematic breaks; link-definition groups; footnote definitions; optional front matter), then written out with *random style choices per block* (bullet `-` `*` `+`; `.`/`)`; start numbers; 1–4 spaces or a tab after a marker; quote prefix `>` or `> `; lazy lines; 0–3 spaces of block indentation; `*`/`_`; trailing spaces 0/1/2/5 and tabs; hard break as backslash or spaces; 1–3 blank lines between blocks, some holding spaces). Inline content uses a fixed vocabulary (so anchors are unique) with emphasis, strong, code spans, inline/full/collapsed/shortcut links, autolinks, images, inline math in both forms, entities, escapes, inline HTML and footnote references. The snippet pool includes the CommonMark 0.31.2 and GFM specification examples. Line endings: per line LF, CRLF or lone CR with document-level weights; final line ending present or absent; 0–3 trailing blank lines; optional BOM. The generator checks its own output with the reference renderer, discards documents whose block outline differs from the intended one, and records each top-level block's input line range.
- **G-EDIT:** one formatted-view step of contract §5.2 applicable to a chosen block of a G-DOC document, with its anchor from the fixed vocabulary.

---

### P-01 — An unedited save is the identity on any bytes
*Replaces P-CONF-01, P-A-01.*
- **Statement:** for every input, open then save writes exactly the input bytes, never returning `needs-encoding-choice` or `needs-lossy-confirm`; the same holds after any number of `switch_view` steps without edits, for every simulated `system_ansi`, and for the file names `.md`, `.markdown` and `.txt`.
- **Requirements / behaviours:** F-1, F-3, F-4, F-5, V-5; B1, B9, B19, B21.
- **Generation:** G-BYTES; G-DOC encoded in every supported encoding (UTF-8 with and without BOM, UTF-16 LE/BE with and without BOM, windows-1250/1251/1252/1253 with matching `system_ansi`); every CommonMark and GFM spec example as its own file; 0–3 `switch_view` steps before `save`.
- **Oracle:** `bytes_equal_input` and `status: saved`.
- **Examples:** `EF BB BF 41 FF 0D 42` (BOM, invalid byte, lone CR, no final ending); `FF FE 41 00 00 D8 0A` (odd length, unpaired surrogate); `2D 2D 2D 0D 0D 0A 00 2D 2D 2D` (front-matter-like, `\r\r\n`, NUL, no final ending).

### P-02 — Edits undone in full restore the original bytes
*Replaces P-CONF-02, P-A-02.*
- **Statement:** for every document and every sequence of *n* edits (formatted, raw, `convert_eol`, with view switches in between), undoing until the B20 model says the history is empty gives a save that is byte-identical to the input; so does any further `redo` ×k followed by `undo` ×k.
- **Requirements / behaviours:** F-5, V-5; B1, B20.
- **Generation:** G-DOC; 1–10 steps from G-EDIT, `find_replace` (with `all` true and false), `raw_replace`, `convert_eol` and `switch_view`, then the undos. A visit to the other view counts as one undo entry (B20); each step is one entry, also a Replace All (contract §5.4, v1.2).
- **Oracle:** `bytes_equal_input`.
- **Examples:** `"*   a\n*   b\n"` with indent b, italic a, undo ×2; a mixed-ending table, `table_insert_column`, `convert_eol` LF, undo ×2; a loose list with a lazy line, bold on one word, switch, `raw_replace`, switch, undo ×2.

### P-03 — An edit changes only its own top-level block
*Replaces P-CONF-03, P-A-03.*
- **Statement:** after one edit in top-level block *k*, every input line outside block *k* and the blank lines that separate it from its neighbours is present in the output with identical bytes (line ending included), in the same order. Trailing blank lines at the end of the file are not "separating" lines (B8).
- **Requirements / behaviours:** F-5, F-4; B2, B7, B8.
- **Generation:** G-DOC with at least three top-level blocks; one G-EDIT step inside a random block (excluding `insert_block`, `delete_block`, `move_block` and footnote insertion, which touch two regions and are covered by P-04).
- **Oracle:** `unchanged_except` with the line range of block *k* extended over its adjacent blank lines, computed from the reference renderer's source positions. When the edit is one of the B2 exceptions (v1.2: a neighbour would change its meaning, e.g. `wrap` of the paragraph above an indented code block in a list), the neighbour's lines are added to the range and the neighbour may change only in the way B2 lists.
- **Examples:** three identical paragraphs, edit in the second (catches locating a block by its text); a block between a tab-indented code block and a table without outer pipes; the first block after front matter with no blank line between them.

### P-04 — Inserting, deleting or moving a block never changes the meaning of the other blocks
*Replaces P-CONF-04, P-A-04.*
- **Statement:** after `insert_block` (every kind of §5.3), `delete_block`, `move_block`, `set_block`, `wrap` or `lift` on block *k*, every other top-level block renders to the same HTML as before, the inserted or changed block renders as the requested kind, and the number of top-level blocks changes only by what the step adds or removes. Front matter exists in the output only if it existed in the input or was inserted.
- **Requirements / behaviours:** F-5, F-6, MD-3; B2, B5, B11, B14, B15.
- **Generation:** G-DOC biased toward hazardous neighbours: a paragraph directly above (Setext risk), a `---` rule as the first or second block (front-matter risk), two lists of the same marker around *k* (B11), an indented code block after a list, quotes on both sides, an unclosed fence or HTML block before *k*. Inserted texts include ones that start with `#`, `-`, `1.`, `>`, `|`, four spaces or `<div>`.
- **Oracle:** per-block HTML comparison of input and output; outline comparison; `unchanged_except` over every block that is neither the edited one nor a neighbour changed under the B2 exception. Meaning wins over B2 (v1.2, Q3): where keeping a neighbour's bytes would change its meaning, the neighbour may change in the smallest way B2 lists (the later of two lists switches its marker, an indented code block is fenced, an unclosed fence is closed, a `---` rule changes spelling), and that change is checked by a regex; where no such change keeps the meaning, a fidelity warning is required. All of it is **must**.
- **Examples:** insert `hr` after `"Text"`; insert a paragraph after `"<div>\nx\n</div>"`; insert a bullet list after `"- a\n- b"`; delete `Intro` from `"Intro\n\n---\n\ntext\n\n---\n"`; delete `p` from `"- a\n\np\n\n- b\n"` (the second list becomes `* b`); delete `p` from `"- a\n\np\n\n    code\n"` (the code is fenced).

### P-05 — Plain-text edits change only the edited characters
*Replaces P-CONF-05.*
- **Statement:** a `replace`, `type` or `cell_replace` whose new text is only letters, digits and single inner spaces, inside one text run of a paragraph, heading or table cell, produces exactly the input bytes with the visible range replaced at its source position.
- **Requirements / behaviours:** F-5; B4 (**should**), B2 (must).
- **Generation:** G-DOC restricted to paragraphs, ATX (with and without closing sequence) and Setext headings, lists, quotes (with lazy lines) and tables; a random range inside one text run (no formatting boundary, escape or entity inside it); replacement from `[A-Za-z0-9 ]{0,12}` without leading or trailing spaces.
- **Oracle:** expected bytes from the visible-to-source mapping of the reference renderer, compared exactly (should); `equivalent_to` of the expected bytes (must). In an aligned table the expected bytes keep the old padding even when the column width changes (B4 v1.2, Q13: a cell edit does not realign).
- **Examples:** `"## Old title ##\n"` replace `Old`; `"> > line one\n> > line two\nlazy line\n"` replace `two`; `"|a|bb|\n|-|-|\n|one|two|\n"` replace `two` in cell (3,2).

### P-06 — Typed or inserted text comes back as the same text
*Replaces P-CONF-06 (part 1), P-A-05.*
- **Statement:** for every string *s* without line breaks put into the document as plain text, the reference renderer of the saved file shows a block of the intended kind whose text content is *s* (whitespace runs collapsed, leading and trailing spaces of a line ignored), with no emphasis, code, link, autolink, image, HTML, math or footnote node inside it and no new block before or after it.
- **Requirements / behaviours:** MD-5, F-5; B13, B5, B15.
- **Generation:** *s* of 1–40 characters weighted toward `` * _ ` ~ [ ] ( ) < > & # + - = | \ ! : . $ ^ ``, digits, letters and spaces; fragments `1.`, `1)`, `[x]`, `[!NOTE]`, `www.a.co`, `http://a.co`, `bob@a.co`, `&amp;`, `<b>`, `---`, `===`, ```` ``` ````, `$x$`, `$5 and $6`, and a no-break space (U+00A0, which comes back as the same character but must be written `&nbsp;`, B5 v1.2). Contexts: `type` at the start, middle and end of a paragraph line, of a continuation line and of a lazy line; `replace` of a heading word and a table cell; `insert_block` paragraph, heading, quote, alert, list items and table rows. The document may hold link definitions whose labels occur in *s*.
- **Oracle:** reference parse of the output; text and node-kind comparison of the target block.
- **Examples:** `*not emphasis*` at the start of a paragraph; `1. item` at the start of the second line of a paragraph; `[d]` in a document defining `[d]: /x`; `|` and `\|` in a cell; `===` replacing the second line of a paragraph.

### P-07 — No escape without need
*Replaces P-CONF-06 (part 2), P-A-06.*
- **Statement:** if *s* placed unescaped in its context already parses as the literal text *s*, MDEdit writes it unescaped.
- **Requirements / behaviours:** MD-5; B13, B5.
- **Generation:** as P-06, keeping only the (*s*, context) pairs whose hand-built unescaped source parses as one block of the intended kind with text *s* and no inline nodes. Both paths: new content (`insert_block`, `type`) and rewritten content (a paragraph holding *s* that gets `toggle_mark` on another word).
- **Oracle:** `contains` *s*; the new path writes no backslash in the block, the rewritten path writes no more backslashes than the input block had.
- **Examples:** `snake_case_name`; `2 * 3 * 4`; `#hashtag`; `a|b` outside a table; `C:\dir\file`; `1.5`; `[[wiki]]`; `x < y`. Where an escape is needed, its form is fixed by B13 (v1.2): `\$` for a dollar that would open or close math, `\@` in an e-mail address, a backslash for `www\.`, never an entity.
- **Note (judge):** P-CONF-06 required that deleting *any single* added backslash changes the rendering. That rejects the correct `\*stars\*` (removing only one of the two backslashes still renders literally), so it was replaced by this oracle.

### P-08 — Line endings are conserved
*Replaces P-CONF-07, P-A-07.*
- **Statement:** after any edit sequence other than `convert_eol`: (a) every input line whose content is unchanged keeps its own line ending, also inside an edited or rewritten block (B7 v1.2, Q4); (b) every line ending in the output that is not an input line's ending equals the input's dominant ending (B7: most frequent of LF, CRLF, lone CR; tie → CRLF; a file with no line ending at all is a tie, so CRLF, Q1), so the number of lines with each non-dominant ending never grows; (c) the output ends with a line ending if and only if the input does — an empty file included — while a new document ends with a final CRLF (B8, Q1); (d) the number of trailing blank lines is unchanged unless a raw edit deleted them; (e) when a formatted-view step or `source_replace` splits a line, the first part keeps the old ending and the new endings are dominant (B7, Q18); in raw view the text after the replaced range keeps its ending (P-12).
- **Requirements / behaviours:** F-4, F-5; B7, B8.
- **Generation:** G-DOC with mixed endings, including CR-dominant files, two- and three-way ties, files whose only odd ending is inside a code block, files with no line ending, empty files and new documents; 1–5 steps among G-EDIT, `enter`, `shift_enter` (also on lines with a non-dominant ending), `source_replace` and `raw_replace` with `\n` in `with`.
- **Oracle:** line table of the input against `line_endings` of the output. All parts are **must**; a changed line may keep its own ending or take the dominant one.
- **Examples:** `"A\r\n\nB\n\nC"` with a paragraph appended; `"x\ry\r\n"` with Enter in `x` (`x` keeps CR); `"a\rb\rc\n"` with a row appended to a table on the last line; `"one two"` with Enter before `two` (CRLF, no final ending).

### P-09 — "Convert line endings" changes line endings only
*Replaces P-CONF-08, P-A-14.*
- **Statement:** tokenize the decoded input into content and line endings (CRLF first, then lone CR, then LF). After `convert_eol` to *X*, the output is the same content with every ending replaced by *X*, in the original encoding and BOM; no final ending is added or removed. Converting twice equals converting once; LF then CRLF equals CRLF.
- **Requirements / behaviours:** F-4; B7, B8, B9.
- **Generation:** G-DOC and G-BYTES restricted to decodable input, with dense `\r`/`\n` runs (`\r\r\n`, `\n\r`, `\r\n\r\n\r`), in UTF-8 and UTF-16.
- **Oracle:** bytes computed by the tokenizer above.
- **Examples:** `"a\r\r\nb"`; `"\n\r\n\r"`; a UTF-16 LE file where `0D 00 0A 00` becomes `0A 00` and the code unit U+0D0A (bytes `0A 0D`) is untouched.

### P-10 — Encoding detection follows the B9 procedure (v1.2)
*Replaces P-CONF-09 (updated to v1.1, then to the v1.2 thresholds).*
- **Statement:** for any byte buffer, `detected.encoding`, `bom` and `lossy` equal the result of B9 v1.2: a BOM first; else UTF-16 without BOM when the length is even, the sample (first 65,536 bytes, or the whole file) holds at least one zero byte per 64 bytes (zero bytes × 64 ≥ sample length), at least 95 % of those zero bytes sit at odd offsets (LE) or at least 95 % at even offsets (BE), and a strict decode of the whole file succeeds; else valid UTF-8 (including pure ASCII); else the simulated system code page (windows-1252 for `utf-8`).
- **Requirements / behaviours:** F-3; B9.
- **Generation:** random texts encoded in each supported encoding with and without BOM; G-BYTES; near misses: UTF-16 with an odd byte count, a UTF-8 sequence cut at the 64 KB boundary, windows-1252 text that is valid UTF-8, ASCII text in UTF-16 without BOM (now UTF-16), UTF-8 text holding a few NUL characters; `system_ansi` from windows-1252, windows-1251, windows-1250, utf-8.
- **Oracle:** a reference implementation of B9 v1.2 in the harness, with exactly these thresholds. All parts are **must**. Generation includes the boundaries: zero bytes × 64 equal to the sample length and one less; 95 % of the zero bytes on one parity and just below; an even-length single-byte file with no zero byte whose strict UTF-16 decode succeeds (not UTF-16).
- **Examples:** `FF FE` + UTF-16 LE text with a lone surrogate (`lossy: true`); `"caf\xE9"` with `system_ansi: utf-8` (→ windows-1252); `"# a\n"` as UTF-16 BE without BOM (→ utf-16be); 128 bytes of ASCII with one `00` at an odd offset (→ utf-8, too few zero bytes).

### P-11 — Encodings round-trip, and unrepresentable characters are never lost silently
*Replaces P-CONF-10, P-A-08.*
- **Statement:** (1) for an edit that inserts only characters representable in the file's encoding *E*, the save is `saved` and the bytes are the encoding of the edited text in *E* with the input's BOM state; (2) otherwise the save returns `needs-encoding-choice` with `chars` = the unrepresentable characters in order of first occurrence, each once, and the file on disk is unchanged; `answer: utf8` then writes the whole text as UTF-8 without BOM (B9 v1.2, Q7), and `answer: cancel` writes nothing and leaves the document and its encoding as they were; (3) `save_as E` of representable text writes a BOM exactly when *E* is `utf-16le`, `utf-16be` or `utf-8-bom` (Q7), and reopened with *E* and saved unedited gives the same bytes.
- **Requirements / behaviours:** F-3; B9, B6.
- **Generation:** *E* from UTF-8 (with/without BOM), UTF-16 LE/BE (with/without BOM), windows-1250/1251/1252/1253 with matching `system_ansi`; the text drawn from the repertoire of *E* and constrained so that B9 detects *E* (single-byte encodings: invalid UTF-8, not UTF-8 with stray bytes by B9a (*V* = 0 or *I* > *V*; v1.4), and no zero byte; UTF-16 without BOM: zero bytes on one parity only); inserted strings from ASCII, the repertoire, characters just outside it (`€` vs ISO-8859-1-like tables, `Ω`, `→`, Cyrillic for 1252, Latin accents for 1251) and astral characters.
- **Oracle:** `detected`, `status`, `chars`, `output_encoding` and `bytes` computed by an independent encoder; the "file on disk is unchanged" part is the `file_unchanged` check (contract §6, v1.2), applied after every `needs-encoding-choice`, `needs-lossy-confirm` and `cancel`.
- **Examples:** windows-1252 text + `€` (byte `0x80`); `"Привет 😀"` as windows-1251 (`chars: ["😀"]`); UTF-16 BE without BOM + `😀` (big-endian surrogate pair).

### P-12 — A raw edit is a text replacement and nothing else
*Replaces P-A-09.*
- **Statement:** for every document and every raw replacement, saving from raw view writes the input with exactly that replacement applied (typed line breaks written with the dominant ending); switching back to formatted view before saving writes the same bytes.
- **Requirements / behaviours:** V-2, V-5, F-5, F-4; B19, B7, B2.
- **Generation:** G-DOC, or G-BYTES restricted to valid UTF-8; `find` a substring of the source (possibly across a line ending); `with` arbitrary, including syntax that changes the block structure (`---`, ```` ``` ````, `> `, a blank line).
- **Oracle:** `bytes` computed by string replacement on the decoded input; the two save paths compared.
- **Examples:** replacing `\n\n` between two list items by `\n`; inserting ```` ``` ```` above a table; replacing a CRLF by a space in a file that also has lone CRs.

### P-13 — New content follows the document's style (B10, B11)
*Replaces P-CONF-11.*
- **Statement:** in a document whose content uses one consistent style per B10 aspect, every block or mark MDEdit writes uses that style; with no evidence for an aspect it uses the B10 default; intraword emphasis always uses `*`; a list written next to a list of the same type switches the marker (B11).
- **Requirements / behaviours:** F-6; B10, B11.
- **Generation:** a style vector from the B10 table (emphasis `*`/`_`; strong `**`/`__`; bullet `-`/`*`/`+`; ordered `.`/`)`, incrementing/all-ones; content indent 1–4 spaces; ATX/Setext and closing hashes; fence character and length 3–5; thematic break `---`, `***`, `* * *`, `___`, `- - -`; hard break backslash/two spaces; per-table outer pipes, padding, alignment); a document from the snippet pool in that style; one insertion or formatting edit per aspect.
- **Oracle:** a regex per aspect over the changed lines only, all **must**, including the details B10 fixes since v1.2 (Q23): as many closing hashes as the level, no space before an info string, a nested item at its parent's content column; and the numbering rules (Q12): a new item numbered from the item before it, untouched items not renumbered, a nested list created by `indent` starting at 1.
- **Examples:** a `_`/`__`, `+`, `1)`, Setext, `~~~~`, `* * *` document with "insert hr", "toggle italic", "wrap in ordered list"; a document with no lists where "wrap in bullet list" gives `- `; a `-   ` document where an inserted list uses `-   `.

### P-14 — Source blocks contain exactly what was put into them
*Replaces P-CONF-12, P-A-12.*
- **Statement:** after `source_replace` or `insert_block` of a code, math, diagram, HTML or front-matter block with content *c*: (1) the reference renderer reads a block of the same kind whose literal content is *c*; (2) every unchanged content line keeps its bytes; (3) every new or changed line carries the block's container prefix and indentation; (4) a fence is lengthened when *c* holds a fence-like line (B18); (5) the document outline is otherwise unchanged.
- **Requirements / behaviours:** F-5, MD-1, MD-2, MD-3, MD-4, MD-6; B18.
- **Generation:** source blocks at top level and nested up to three deep in quotes, alerts, list items (indent 2–4 or a tab) and footnote definitions; fences of both characters and lengths 3–6, closed or unclosed at the end of the file; indented code. *c* has 0–8 lines from: plain text, blank lines, runs of 3–7 backticks or tildes with and without an info string, lines starting with `>`, `-`, `1.`, `#`, four spaces or a tab, trailing spaces, `$$`, `---`, `...`, `<!--`.
- **Oracle:** literal content from the reference parse; `unchanged_except` for the lines of *c* that were present; regex on new lines; no fidelity warning. Content that would break a block other than by a fence follows B18 v1.2 (Q15), all **must**: in indented code (a leading blank line, for example) the block is written fenced and (1)–(3) hold for the fenced block; in every other case (`---`/`...` in front matter, a blank line in an HTML block, `$$` in a `$$` math block) the save succeeds, every line of *c* is still in the output, and a fidelity warning is reported.
- **Examples:** a ```` ``` ```` block in a list item in a quote receiving a line of four backticks; front matter receiving the line `...`; a tilde fence receiving `~~~` followed by ```` ``` ````.

### P-15 — Table commands keep the grid, the alignments and the per-table style
*Replaces P-CONF-13, P-A-11.*
- **Statement:** read a table as a grid (the header row decides the column count; missing cells are empty; cells beyond the header width do not exist). After any sequence of table commands and `cell_replace` (text including `|`, `\` and hard breaks), the reference renderer reads exactly the grid and alignments that the same commands give on the model; hard breaks in cells are `<br>` (B11); the table keeps its outer-pipe and padding style, except that a one-column result needs at least one pipe per row to stay a table; other tables keep their bytes.
- **Requirements / behaviours:** F-5, F-6; B2, B3, B5, B10, B11, B13.
- **Generation:** 1–3 tables per document, 1–5 columns, 0–6 body rows, random style (outer pipes, padding, alignment-row spelling), short and long rows, escaped pipes in code spans, cells ending in a backslash; at top level, in a quote and in a list item; 1–8 steps.
- **Oracle:** grid comparison through `<th>`/`<td>` text and `align`; a regex per table line for the style; `unchanged_except` over the other tables. A cell ending in a backslash is written with a space before the next `|` (B13 v1.2, Q20, must), which also keeps the output out of the comrak/cmark-gfm divergence; rows that a table command writes are aligned in an aligned table, and a `cell_replace` does not realign the others (B4/B10 v1.2, Q13; the exact padding is **should**).
- **Examples:** `"a | b\n--|--\n1 | 2\n"` with delete column 2 (needs a pipe); a row with an extra cell, insert column at the right; a compact table, `cell_replace` with `a\`.

### P-16 — List operations keep the list tree
*Replaces P-A-13.*
- **Statement:** model a list as a tree of items with text, task state and the list's start number. After `enter`, `indent`, `outdent` (following siblings of the outdented item become its children, contract §5.2 v1.2), `lift`, `delete_block`, `toggle_task` or a text edit, the reference renderer reads the tree the same operation gives on the model; a tight list that received no blank line stays tight; separate lists stay separate; a nested list created by `indent` starts at 1, and the items of an ordered list that the operation did not touch keep their numbers (B3/B10 v1.2, Q12).
- **Requirements / behaviours:** F-5, F-6; B3, B5, B10, B11.
- **Generation:** markers `-` `*` `+` `1.` `1)`, start numbers 0–999, content offsets 2–5 or a tab, nesting 1–4 deep with mixed kinds, items with several paragraphs, code blocks and lazy lines; two or three adjacent lists with different markers; a third of the lists inside a quote or alert.
- **Oracle:** tree comparison; `unchanged_except` restricted to the top-level list; the source numbers of untouched ordered items equal their input numbers (**must**, Q12); the rest of an untouched sibling's bytes is B3 (**should**).
- **Examples:** `10. a` with a nested bullet list, indent the second nested item; a `-` list directly followed by a `*` list, split the last item of the first; a loose list whose only blank line is before the last item, delete that item.

### P-17 — Undo and redo follow the two-history model
*Replaces P-CONF-14, P-A-10.*
- **Statement:** for every interleaving of formatted edits, raw edits, `switch_view`, `undo` and `redo`, the saved bytes equal those of a fresh session that performs only the edits in effect under the B20 model (one history per view; on entering a view, the edits of the visit to the other view become one entry; a new edit clears the redo stack).
- **Requirements / behaviours:** V-5, V-2, F-5; B19, B20, B1.
- **Generation:** G-DOC; 2–15 steps from formatted `replace`/`type`/`toggle_mark`, `raw_replace`, `switch_view`, `undo` (count 1–3), `redo`.
- **Oracle:** byte equality between the two sessions.
- **Examples:** formatted edit, switch, raw edit ×2, switch, undo, redo, undo ×2; raw edit, switch, switch, undo; formatted edit, undo, new formatted edit, redo (does nothing).
