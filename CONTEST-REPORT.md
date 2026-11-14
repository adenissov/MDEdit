# Contest report — coder-2 ("defensive, guard-first")

Branch `contest/coder-2`. Driver: `mdedit/drivers/coder-2/`. Date: 2026-11-12.

## 1. Results

Commands (from `mdedit/`; Node 24 runs the TypeScript driver directly):

```
cd ui && npm install && cd ..
cargo build --release -p mdedit-cli -p mdedit-test-runner
target/release/mdedit-test-runner --driver "node drivers/coder-2/driver.ts" --cases ../3-tests/suite --properties --report report.json
```

**Visible suite: 326 of 326 cases pass. `must`: 0 failures of 631. `should`: 0 failures of 155.**

| Area | Cases | Passed | must failures | should failures |
|---|---|---|---|---|
| ALERT | 11 | 11 | 0/20 | 0/13 |
| BLK | 29 | 29 | 0/72 | 0/13 |
| ENC | 23 | 23 | 0/63 | 0/4 |
| EOL | 18 | 18 | 0/33 | 0/14 |
| ESC | 19 | 19 | 0/36 | 0/4 |
| HTML | 14 | 14 | 0/37 | 0/7 |
| ID | 29 | 29 | 0/31 | 0/0 |
| INL | 34 | 34 | 0/57 | 0/21 |
| LINK | 22 | 22 | 0/61 | 0/10 |
| LIST | 27 | 27 | 0/41 | 0/24 |
| OPEN | 24 | 24 | 0/27 | 0/0 |
| SRC | 20 | 20 | 0/45 | 0/15 |
| STYLE | 13 | 13 | 0/29 | 0/2 |
| TAIL | 11 | 11 | 0/22 | 0/5 |
| TBL | 22 | 22 | 0/39 | 0/19 |
| VIEW | 10 | 10 | 0/18 | 0/4 |

**Properties** (default seed 20261112, 64 cases each; the same picture with seeds 1–3 and 150 cases):

| Result | Properties |
|---|---|
| ok | P-01, P-02, P-03, P-04, P-05, P-08, P-09, P-10, P-11, P-12, P-13, P-17 |
| FAIL, caused by the generator (see §7) | P-06, P-07 (after 263 and 282 generated cases), P-14 (after 272) |
| not implemented in the runner | P-15, P-16 |

**Own tests.** `cargo test -p mdedit-core` (11 tests): identity, no-op reassembly at every depth and
forced Tier B regeneration (P1, P3, P4 of ARCHITECTURE §13.2) over the 652 CommonMark examples,
the 28 real documents and the encoding matrix; edit locality at level 0 on the real documents (P5);
the escaping golden list (P7); style (P8); line endings and B9 (P10); the neighbour repairs; and the
three worked examples of §4.10, byte for byte. `mdedit-cli roundtrip <files>` runs P1/P3/P4 on any
files: 760 files (with the C7 documents), 0 failures, Tier B accepted at level 0 for 759 (CommonMark
example 606 needs an escalation). `npm test` in `ui/` (14 tests):
baseline and delta, `BatchAttrStep` with history, commands, raw-view line endings under undo/redo.
`npx tsc --noEmit` is clean.

**Editor-driven fuzz** (ARCHITECTURE §13.3; `node drivers/coder-2/fuzz.ts <seed>`): 1–4 random
commands (typing hazardous text, marks, links, Enter, Shift+Enter, Backspace, block types, wrap,
lift, indent, outdent, insert, delete and move blocks, table commands, task toggles, source edits)
on the 28 real documents and every 7th CommonMark example, then save, then undo everything and save
again. It fails on an exception, on an unexpected fidelity warning, and when the undo does not give
back the original bytes. Last runs (seeds 2 and 8): 488 saves each, 98.6–99.4 % accepted at level 0, 0 and 1 failures; over
seeds 1–8 the remaining failures are fidelity warnings for states Markdown cannot express (§4).
The fuzz found and I fixed: the rebase after a save breaking "undo to the original bytes", line
breaks at the edges of a block and two hard breaks in a row, the autolink rule firing on undo,
`- ---`, unclosed fences, a reference-style image whose definition was deleted.

## 2. Design summary

1. **Parse** (`mdedit-core/src/parse`): pulldown-cmark 0.13 events, front matter cut by the B14 rule, converted to a `DocNode` tree that is ProseMirror's JSON. Lone CRs are parsed on a same-length copy in which they are LFs, so every range is also a range of the original text.
2. **Tiling** (`parse/extents.rs`): every block gets `gap` + `line_prefix` + `body`; for every container body = Σ lead + body of the children (+ tail). Source no block covers (reference definitions) becomes `link_defs` blocks; a top-level block that does not tile is demoted to an opaque `raw_block`. Checked on every parse.
3. **Arena**: immutable generations addressed by `sid = (gen << 22) | index`; the document node has a sid too, so an untouched document is `$keep(root)` and is written as the original bytes without emitting.
4. **Emit** (`emit/walker.rs`): the §4.4 walk. A block is *home* when its entry is in the base generation, under its original parent, and its sid is used for the first time. Home and untouched: bytes verbatim. Leads between original neighbours are verbatim; otherwise the blank-line part is canonical and the block's own first-line prefix is kept.
5. **Tier A** (`emit/splice.rs`): the old inline source map is built on demand by re-parsing the top-level block; old and new content are diffed unit by unit (character or inline leaf, with its mark set); every hunk must be plain (same mark set, or one leaf replaced by a leaf of its kind) and may not empty a marked span. Table rows splice cell by cell; source blocks splice line by line, fences are lengthened in place.
6. **Tier R** (`emit/reprefix.rs`): a pristine paragraph, heading or table that is no longer home is written from its own lines under the new prefixes. **Tier B** (`regen_*.rs`, `table.rs`): the serializer, with hints, sibling shape, document profile, defaults.
7. **Escaping** (`emit/escape.rs`): a block is written with no optional escape, parsed in its context and compared with what it must read back as; the literal characters the parser took for syntax are found from its events and escaped; repeat. Text that parses as itself is never escaped.
8. **Neighbour repairs** (step 2b): later list switches its marker, indented code after a list is fenced, an unclosed fence is closed before a new sibling, a first `---` rule is respelled.
9. **Line-ending pass** (`emit/sep.rs`): generated endings are marked; output lines are aligned with the original lines (lines still in place are matched only with themselves); matched lines take the original ending, a split line keeps its ending on the first part, the rest is dominant.
10. **Guard** (`guard/`): the output is re-parsed and compared with the expected tree (delta with `$keep` expanded) after normalization (§4.7). Mismatching top-level blocks escalate independently: level 1 innermost block, 2 top-level block, 3 defensive escaping, 4 whole document; at most five passes; then a fidelity warning. Nothing outside the mismatching blocks is touched.
11. **Session** (`session.rs`, pure): original bytes, encoding, dominant ending; the save decision (B1 by content equality, `needs-encoding-choice`, `needs-lossy-confirm`), rebase list. `mdedit-cli emit-server` wraps it and writes the file (temporary file, rename).
12. **Editor model** (`ui/src`): schema with sids and style hints; `Baseline`; `toDelta`; `BatchAttrStep`; commands (`commands.ts`) as ProseMirror commands, one transaction and one history event each; raw view on CodeMirror state with an `eol` field (dominant ending + marks for exceptional lines, restored on undo through `invertedEffects`); `DocController` owns both states, hands over with one transaction per visit, routes undo/redo, saves and rebases.
13. **Driver**: writes the input to a real file, opens it through the core, resolves each reference to positions, runs the same commands, saves through delta → emit → guard → encode → file and reads the written bytes back.

Differences from the architecture are listed in §3. In short: source maps on demand instead of stored; escaping decided by the parser instead of by rules; the generic `DocNode`; the session's pure part in the core; and the later-created view starting from the loaded text.

## 3. Deviations from ARCHITECTURE.md

| § | What I did instead | Why |
|---|---|---|
| 3.2, 7.2 | `DocNode` is a generic node (`type`, `attrs` map, `content`, `marks`, `text`), not a typed enum; no `ts-rs` types. Semantic attributes are listed in `guard/normalize.rs`. | One definition (the schema file) instead of three that must agree; about a third of the code. The Vitest/driver runs load every parsed document into the real schema. |
| 3.2 | `SliceEntry` has no stored `map`. Inline maps, line maps and cell maps are built on demand by re-parsing the edited block's top-level block (same converter, with the document's definitions appended so that references resolve). Ranges are `usize`; `kind` is the node type name; `children` and `top` added; `Frame` has only the variants the emitter reads. | Storing a unit per character costs tens of MB and open time for a 500 KB file; an edit needs the map of one block. The self-check of §4.1 still runs (`InlineMap.exact`, the line-map check). |
| 4.1 | A quote that B15 calls an alert but the parser did not flag is not promoted (the reverse, demotion with the marker restored as text, is done). | pulldown-cmark flagged every B15 alert I found (`>[!note]` included); no case to build against. |
| 4.1 | Lone CR line endings: the parser runs on a copy with lone CR → LF (same length). | pulldown-cmark does not end a fenced block's lines at a lone CR; comrak and CommonMark do. Found by P-05/P-17. |
| 4.1 | Nested emphasis of one type (`*(*a*)*`) is one mark. | ProseMirror holds one mark of a type per text; the tree sent must equal the tree loaded. |
| 4.2 | Uncovered source always becomes `link_defs` (also duplicate definitions); `raw_block` is only the demotion fallback. | Only reference definitions produce no parser event; one opaque kind is enough and keeps every byte. |
| 4.4 step 3 | Every mismatching top-level block has its own level; the level-1 scope is the innermost block holding every difference inside that top-level block. Leaf blocks are additionally checked when written (§4.5 below), so most problems never reach the guard. | Same levels and bounds; independent escalation keeps other blocks at level 0. |
| 4.5 | Escaping is not a rule set: the block is parsed and the parser's events name the characters to escape ("blame"). Known hazards with no event are pre-escaped (`\|` in cells, a trailing `#` run in an ATX heading, `&nbsp;`). Level 3 escapes every ASCII punctuation character of literal text. | Rules about flanking, link completion or autolinks are a second parser that can disagree with the first. This cannot over- or under-escape relative to the parser, which P-07 and B13 need. |
| 4.5 Tier A | The diff runs on units (characters and inline leaves), prefix/suffix first, Myers in between. A hunk may also replace one inline leaf by a leaf of the same kind (image attributes, formula source). | The second lets `set_image`/`set_math` change only the atom's bytes. |
| 4.5 Tier R | Used for pristine paragraphs, headings and tables; other pristine leaves that move are written by Tier B from their exact content. | Their content is literal; the prefix stripping is only safe where continuation lines carry no significant leading whitespace. |
| 4.7 | A list expected loose but read back tight is accepted (never the reverse). `start` is not compared. | Untouched items keep their bytes after a deletion (B3); the alternative rewrites the neighbours. |
| 4.9 | The line-ending pass aligns the whole output with the whole original instead of region by region, and anchors lines whose ending is still in place. | Simpler and exact; anchoring stops one original ending from being counted twice (found by P-08). |
| 5.1 | The view that is created later starts from the *loaded* text and then takes the other view's edits as one transaction. | "Create it with the text" leaves the new view's history empty, so Undo there could not revert the other view's visit (B20; T-ID-031, T-VIEW-009). |
| 5.4, 8.2 | "Convert line endings" in formatted view is a document attribute (`eol`) set by a `DocAttrStep`; it travels in the delta root and Rust applies `EolPolicy::Force`. The document node also carries the root `sid`. | It must be one undo entry in that view (P-02, T-ID-033); a session flag is not undoable. |
| 6.1 | No `prosemirror-tables`, `prosemirror-search`, `@codemirror/search`: row/column commands, search and replace are written directly (about 120 lines). | GFM tables are plain grids (the fallback §6.1 names); the whole-word rule of the contract is exact this way. |
| 6.2 | `list_item` content is `block+`, not `paragraph block*`; no `synthetic` flag. An empty container holds one empty paragraph, which the emitter and guard skip. | No node the user never sees; `sinkListItem`/`liftListItem` work unchanged. |
| 6.3 | Text typed over a selection inside one link keeps the link (also at the link's end). The autolink text→href rule runs only when that link's text changed. | Contract §5.2 and T-INL-012, T-LINK-003/005/028; ProseMirror's default drops a non-inclusive mark at its end. |
| 6.6 | Clear Formatting removes exactly the seven marks of the contract (bold, italic, strikethrough, underline, subscript, superscript, inline code). It does not remove `html_span` marks (`<kbd>`, `<span>` …). | Contract §5.2 lists the marks and says everything else stays; the architecture notes that the contract does not decide other raw HTML spans. The narrower reading cannot destroy HTML the user wrote. |
| 7.1 | `parse/hints.rs` and `parse/coverage.rs` are folded into `tree.rs`/`inline.rs` and `extents.rs`. `session.rs` is added to `mdedit-core`: the pure part of `DocSession`. | The CLI emit server and the application then share one save path; the core still makes no OS call. |
| 7.2 | `EmitOptions` has two more fields: `dominant` (the file's dominant ending, kept by the session) and `new_document`. `Emitted.probes` is empty. The rebase list carries each block's type. | The dominant ending is the *file's* (B7), not a generation's; the type lets the webview refuse a rebase that does not pair up. |
| 5.2 | `posmap` maps at block granularity only. | V-4 is outside the contract; it is the first thing to finish in milestone 4. |
| 4.4 step 4 | The rebase after a save is not always outside the history: when the save follows an edit, the rebase step joins that edit's history event (it is never an entry of its own). | Undoing the edit then also restores the old sids, so "edit, save, undo, save" writes the original bytes (B1) instead of a re-serialized equivalent. Found by the fuzz. |
| 4.7 | Normalization also drops a line break at the start or end of a text block, and takes a line break at the edge of an emphasis run out of the run. | Markdown cannot write either; Shift+Enter at the end of a paragraph is an everyday state and must not raise a warning. |
| 3.3 | `Baseline.dropGenerations` exists but eviction is not reported to the webview yet (the arena evicts above 32 MB). An evicted `$keep` would be written as an empty block. | Needs the `evictedGens` reply of §7.3; not reachable in the suite. To be wired with the application commands. |

## 4. Known failures

**Visible `must` checks: none fail.** Known gaps that a hidden case could hit:

| What | Cause | To fix |
|---|---|---|
| Emphasis that ends directly before a letter after punctuation, or two emphasis runs that touch (`*(*` + `foo`), is saved as the closest text with a fidelity warning. | CommonMark's flanking rules cannot close such a run, and B16 allows no `<em>`. Reached only by formatting part of a word next to punctuation. | Not expressible; the warning is B6 (d). |
| A task item whose first block is not a paragraph can only arise by wrapping a non-paragraph block and then moving blocks; it raises a fidelity warning. | GFM: a task marker belongs to a paragraph. The commands keep the rule (task state is set only on items that start with a paragraph and cleared when that paragraph becomes a heading or code block). | — |
| A group of link definitions as the *first* block of a list item or quote (after wrapping it) is not recognised on re-parse; fidelity warning. | `extents.rs` looks for uncovered source only after a container's first child. | Scan from the container's marker instead (about 10 lines). |
| CommonMark example 606 (`<foo\+@bar.example.com>`) needs one escalation when regenerated. | My autolink pass runs on source-contiguous text, cmark-gfm on merged text. | Run the pass over text merged across escapes (about 30 lines). |
| A tight nested ordered list that would start at a number other than 1 directly after its item's text (after an outdent) is renumbered from 1. | CommonMark: only a list starting at 1 can interrupt a paragraph. The guard catches the first attempt and regenerates. | Not fixable without a blank line, which would make the list loose. |
| pulldown-cmark reads CommonMark example 317 (a definition inside a tight list item) as a loose list. | Parser difference; bytes are kept while the list is untouched. | Would need a parser patch. |
| A pristine block moved out of an evicted generation is lost (see §3, last row). | Eviction not wired. | Wire `evictedGens`. |
| Raw-view formatting commands (§6.6, last bullet) and the paste paths are not written. | Outside the contract's steps. | Milestone 7. |

## 5. Timings

`node drivers/coder-2/timings.ts` (best of 3; this PC; headless, so "open" is read + decode + parse +
JSON + `Node.fromJSON` + `EditorState`, without layout or paint; times include the pipe to the CLI):

| Document (C7) | Open | One-word edit + save | To raw view (with an unsaved edit) | Back (unchanged) | Raw edit, then to formatted |
|---|---|---|---|---|---|
| prose-500k.md | 170–240 ms | 70–105 ms | 80–100 ms | 0 ms | 220–300 ms |
| tables-lists-500k.md | 390–540 ms | 200–310 ms | 160–260 ms | 0 ms | 570–740 ms |
| one-paragraph-500k.md | 110–160 ms | 430–630 ms | 415–650 ms | 0 ms | 110–180 ms |
| prose-2m.md (2 MB, opens formatted: under 2 MiB) | 710–1,000 ms | 400–460 ms | 390–490 ms | 0 ms | 1.1–1.5 s |

The ranges are several runs on a PC that was busy with other work.

Rust alone (`mdedit-cli bench`, 500 KB prose): pulldown-cmark 12 ms, parse to a generation 80 ms,
JSON 7 ms, emit + guard 64 ms. The one-paragraph document is the worst case for Tier A (the whole
paragraph is one block: its map, the leaf check and the guard each handle 500 KB).

## 6. Size

Lines, comments included, tests and generated files excluded:

| Part | Lines |
|---|---|
| `mdedit-core/src/text` (decode, encode, line endings) | 373 |
| `mdedit-core/src/model` | 184 |
| `mdedit-core/src/parse` | 1,360 |
| `mdedit-core/src/arena` | 282 |
| `mdedit-core/src/emit` | 1,963 |
| `mdedit-core/src/guard` | 508 |
| `mdedit-core/src` top level (`lib.rs`, `session.rs`, `posmap.rs`, module roots) | 720 |
| **`mdedit-core` total** | **5,390** |
| `mdedit-cli` (emit server, roundtrip, dumps, bench) | 312 |
| `ui/src` editor model (`pm/`, `cm/`, `controller/`, `commands.ts`, `ipc.ts`) | 1,344 |
| `drivers/coder-2` driver (`driver.ts`, `refs.ts`, `steps.ts`, `cli-core.ts`) | 568 |
| `drivers/coder-2` tools (`timings.ts`, `fuzz.ts`) | 251 |
| Tests: `mdedit-core/tests/core.rs` 248, `ui/src/model.test.ts` 147 | 395 |

## 7. Suite concerns

No visible case or check looks wrong to me. Three property generators in the runner produce cases
whose expectation is wrong; each stops its property at the first such case, for any implementation:

1. **P-06 and P-07: the target merges a lone CR with the next LF.** The target is built as
   `block text + "\n" + inserted text + "\n\n"`. When the block's last line ends in a lone CR, the
   target holds `\r\n`: one CRLF, so the inserted text continues the block instead of following it.
   Example (seed 20261112): input `"w1x w2x w3x\r"`, insert paragraph `*` → target
   `"w1x w2x w3x\r\n\\*\n\n"`, which renders `<p>w1x w2x w3x\n*</p>`; a new paragraph is
   `<p>w1x w2x w3x</p><p>*</p>`, as the step asks. Every failing case of seeds 1, 2, 3 and the
   default has a lone CR directly before the inserted text.
2. **P-14: `{"source": 1, "kind": "code"}` is used whatever stands before the block.** The
   generator inserts its `txt` block at a random place of a generated document and always addresses
   it as code block 1. When the document has a code block before it, block 1 is that other block,
   and the expectation (lines of the `txt` block change) cannot hold. Example: input
   ```` "```\nlet w1x = 1;\n```\n\n```txt\nold\n```\n\nw2x w3x w4x\n" ````, expected change in lines 5–7.

Other observations, not errors: the runner's P-08 oracle counts endings per kind, so it does not
distinguish which part of a split line keeps the old ending (B7); my output follows B7 there.

## 8. Post-contest changes (2026-11-13)

Applied on `main` after the merge, one commit each, in the order of the judgement's port list
(`5-contest/JUDGEMENT.md` §5) and its known failures (§6). The runner's property generators had
already been fixed (2473734) and contract v1.3 had changed the B7 tie-break (3490a99).

| Commit | Change | Test that shows it | Effect |
|---|---|---|---|
| 4aabd14 | **Port 1 (D3).** No whole-document escalation level. A block that still mismatches at level 3 is saved as written, with the warning. ARCHITECTURE.md §4.4 is updated to match. | `b2_an_inexpressible_block_is_saved_in_place` (core.rs) | Judge's fuzz, seeds 101 and 202: whole-file rewrites drop from 4 to 0. |
| 2e82732 | **D1.** An empty line ending in LF directly after a lone CR is written as one space, so `\r` + `\n` no longer merge into one CRLF. Giving it a CR instead would add a non-dominant ending, which B7 and P-08 reject. ARCHITECTURE.md §4.9 notes the exception. | `p10_a_lone_cr_never_joins_the_next_line_ending` | At 300 runs on seeds 20261112, 1, 2, 7 and 424242: P-06, P-07 and P-08 now pass on all five seeds. Before, P-06 failed on 1 seed, P-07 on 4 and P-08 on 3. |
| 64e74fb | **D4.** The guard and the serializer drop a soft break that directly follows a line break (Shift+Enter at the end of a wrapped line). | `b6_a_hard_break_at_the_end_of_a_wrapped_line` | No warning; only that line changes. |
| b790d9c | **Port 2.** Whitespace moves out of an emphasis, strong or strikethrough run where the writer closes it and opens it again, as coder-1 does. The guard applies the same rule, and the mark-stack order is shared in `normalize::mark_stack`. | `b4_bold_across_the_edge_of_italic_text` | Hidden `should` T-INL-026 now passes. Driver fuzz seed 1: 2 failures → 1. |
| d59dd5d | **Port 3, partly.** The emit server writes the parsed tree straight into the reply, with no deep copy and no `serde_json::Value` copy. The other parts of coder-1's change were not ported: coder-2 already sent no tree on a raw-view open, and null attributes are about 1 % of the reply. | `server::tests::a_reply_line_carries_the_document_as_json` (mdedit-cli) | Judge's `bench.mjs`, before → after: tables-lists open 348–617 → 213–264 ms, raw edit → formatted 433–579 → 217–264 ms; prose-500k open 182–209 → 125–136 ms; the 2 MiB + 1 byte file switching to formatted 1.7–1.9 s → 0.73–0.87 s. Save times unchanged. |

**State after these changes:**

- **Visible suite (327 cases):** 0/635 `must` and 0/156 `should` failures.
- **Hidden set (82 cases):** 0/193 `must` and 0/24 `should` failures.
- **Properties at 64 runs:** all pass; P-15 and P-16 are not implemented in the runner. All properties also pass at 300 runs on the default seed.
- **Driver fuzz (seeds 1, 2, 3, 8):** 1, 0, 2 and 1 failures. Each one is a fidelity warning for an inexpressible state (§4).
- **Judge's fuzz (seeds 101, 202):** 2 warned saves out of 403, both confined to the edited block.

**Still open:**

- The risks of JUDGEMENT.md §7: generation eviction, a block-granular posmap, and the size of `emit/walker.rs`.
- When a raw-view open switches to formatted, `DocController.toFormatted` still parses twice: once for the loaded text and once for the raw text, even when the raw text is unchanged.
