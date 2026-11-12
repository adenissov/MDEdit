# mdedit-test-runner

The neutral runner of the MDEdit document-core suite (`3-tests/suite`, TEST-CONTRACT **v1.2**). It drives an implementation through a **driver** process (PROTOCOL.md) and evaluates every check of contract §6 itself. It knows nothing about how the core is built, and it never uses `pulldown-cmark` (the product's parser): the reference renderer of `equivalent_to` is `comrak` 0.59.0. A self-test checks `Cargo.lock` so that neither `pulldown-cmark` nor any `mdedit-*` crate can enter its dependency tree.

## Rules for the contest coders (contract §8, PROCESS.md §2)

- The runner (this crate), the cases, the fixtures and the checks are **read-only** for you. You write a driver, nothing else here. Changing any of them, or making an expected result fit an implementation, disqualifies on that point.
- Do not read `3-tests/holdout/` or the git history of `3-tests/`.
- A deviation from ARCHITECTURE §7.2 goes in your report with its reason.

## Running

```
cargo build --release -p mdedit-test-runner -p mdedit-stub-driver
target/release/mdedit-test-runner --driver "target/release/mdedit-stub-driver" --cases ../3-tests/suite --report report.json
```

(paths from `mdedit/`). Options:

| Option | Meaning |
|---|---|
| `--driver "<command line>"` | The driver, e.g. `"node drivers/coder1/driver.mjs"` or a Rust binary. |
| `--cases <dir>` | A case set: a folder holding `cases/*.json` and `fixtures/` (or the `cases/` folder itself). Repeatable; fixture paths are resolved against each set's own root (contract §4). The judge runs the visible suite and the holdout separately, or both at once (IDs must be unique). |
| `--id <pattern>`, `--area <AREA>` | Select cases (`*` wildcard; areas `OPEN`, `ID`, `INL`, `BLK`, `LIST`, `TBL`, `LINK`, `SRC`, `ALERT`, `HTML`, `EOL`, `ENC`, `ESC`, `STYLE`, `VIEW`, `TAIL`). Repeatable. |
| `--timeout-ms <n>` | Per-case deadline (default 30,000). |
| `--startup-timeout-ms <n>` | Time for the driver's `hello` (default 60,000). |
| `--report <file>` | Machine report (JSON). |
| `--verbose` | Every failing check in the summary, with its diff. |
| `--properties`, `--only-properties`, `--property P-nn` | Property tests (below). |
| `--prop-cases <n>`, `--seed <n>` | Generated inputs per property (default 64); seed (default 20261112). |

Other commands: `mdedit-test-runner list --cases <dir>` (case IDs), `mdedit-test-runner sample P-03 5` (print generated property cases), `mdedit-test-runner replay-driver --cases <dir>` (the replay driver, for the self-tests).

**Exit code:** 0 when every `must` check passes (and every property passes, if run), 1 otherwise, 2 for usage errors.

**Output.** A table per area: cases, passed (no `must` failure), failed, `must` failures / `must` checks, `should` failures / `should` checks; then the failing cases. The JSON report has, per case, `passed`, the case-level `error` (open failure, crash, timeout, refused step), the driver's stderr, and per check: `pass`, `expected` (the check's fields), `actual` (what the runner saw: decoded text, HTML, outline, ...) and `diff` (a minimal line diff with input line numbers, the first differing bytes or HTML, or the reason).

## Writing a driver

Read PROTOCOL.md. In short: answer `hello`, `reset`, `open` (report `detected` and `blocks`), `step` (interpret the case's step object as contract §5 defines it; on a save, return the complete written bytes, the status, and the encoding and BOM), `read_disk`. `drivers/stub/` is a complete driver that answers "not implemented"; start from it.

## How the checks are evaluated

Exactly as contract §6 defines them; where the contract leaves a mechanical detail open, the runner does this:

- **Which save.** A save-result check applies to the last step that is `save`, `save_as` or an `answer` other than `cancel`, or to the step `after_step` names (which must be such a step). `detected` and `blocks` apply to the open result. `file_unchanged` applies after the step `after_step` names, or after the last step.
- **A refused step** ends the case: later checks fail with the driver's message; checks on earlier saves are still evaluated.
- **Encodings.** See PROTOCOL.md "What the runner computes itself": the bytes are decoded in the encoding the contract prescribes for that save, and `bytes` with `text` is encoded the same way, BOM included.
- **`unchanged_except`.** Input and output are split into lines in the code units of their encodings (so UTF-16 is split on `0D 00`/`0A 00`, not on bytes); a line includes its ending (CRLF, lone CR, LF); a BOM counts as part of line 1. The minimal distance is computed with Myers' algorithm; the check passes when **any** minimal alignment confines all deletions to the ranges and puts every insertion between two lines of a range or at its edges (gap `p`, between input lines `p` and `p+1`, is inside `[a, b]` when `a-1 <= p <= b`). This is decided exactly by a dynamic program over the band of minimal paths, not by a heuristic.
- **`equivalent_to`.** Front matter (B14: the first line exactly `---`, a later line exactly `---` or `...`) is cut from both texts and compared byte for byte. The rest is rendered by comrak 0.59.0 with tables, strikethrough, autolinks, task lists, footnotes, `$` math and code math, raw HTML passed through. comrak's own alert extension is off; B15 is applied on the tree instead (a top-level quote whose first source line is exactly `[!TYPE]`, case-insensitive, nothing after it, the space after `>` optional, becomes an alert; nested quotes and quotes with text after the marker stay quotes), and B16 (an HTML block that is a single `<img>` with `src`, `alt`, `width` and optionally `title` becomes a paragraph holding it). Normalization: line endings LF; tags re-serialized with sorted attributes, values entity-decoded and re-escaped, the self-closing `/` dropped; whitespace-only text between two tags removed when one of them is a block-level tag, otherwise collapsed to one space; nothing changes inside `pre`, `code`, or text, except that the content of a math element (one with `data-math-style`) loses its leading and trailing whitespace.
- **`matches`.** ECMAScript regular expressions (the `regress` crate), no flags: `^`/`$` anchor the whole text, `.` does not match a line break.
- **`contains`, `not_contains`, `matches`, `line_endings`** look at the decoded text without BOM. With nothing written, all of them fail (also `not_contains`).
- **`fidelity_warning`** counts warnings reported by the save step and every step since the previous save.

## Self-tests

`cargo test -p mdedit-test-runner` proves the evaluator without any implementation:

- **Replay** (`tests/suite.rs`): a replay driver answers from canned outputs taken from each case's own expectations. For every case with a `bytes` check (151 cases), the expected bytes pass every `must` check of the case; the 49 `bytes_equal_input` cases pass with the input bytes. Cases where this fails would be listed in `KNOWN_INCONSISTENT` (currently none). The same replay runs through a child process speaking the protocol, and every check must get the same verdict.
- **Mutations:** known-good outputs corrupted (a line ending flipped or a byte changed on a line outside the `unchanged_except` ranges, a BOM dropped, the final ending flipped) must each fail a `must` check.
- **Unedited output:** an implementation that writes the input back must fail every case whose expected output differs from the input. The cases whose `must` checks accept it (the edit itself is checked only at `should`) are listed in `KNOWN_LENIENT`: 21 cases, reported to the judge.
- **Targeted tests** (`tests/checks.rs`, unit tests): every check with known-good and known-bad inputs: alignment ambiguity, insertions at range edges and line endings in `unchanged_except`; front matter, math whitespace, attribute order, B15 and B16 in `equivalent_to`; ECMAScript regexes; BOMs, UTF-16 and windows-1252 in `bytes`, `contains` and `output_encoding`; `status` with `chars` and `after_step`; `file_unchanged` against a driver that lies; fidelity-warning windows; B9 detection thresholds.
- **Drivers:** the stub driver over the whole suite (every case fails cleanly, one process, a well-formed report); drivers that hang, crash or print garbage (each case fails with the reason, the driver is restarted).
- **Neutrality:** no `pulldown-cmark` and no `mdedit-*` crate in the runner's dependency tree.

## Properties (`3-tests/suite/PROPERTIES.md`)

`--properties` runs the properties that can be expressed through the same protocol: a generated input, generated steps, and checks (contract checks plus a few oracles computed from the bytes). Generation uses proptest with a fixed seed; inputs are built from a vector of choices, so proptest shrinks a failure to a small case, which the report prints in case format, ready to be added to the data cases.

| Property | In the runner | How |
|---|---|---|
| P-01 identity | yes | Biased byte strings (BOMs anywhere, NUL, CR/LF runs, high bytes, cut UTF-8, lone surrogates) and generated documents in UTF-8 (± BOM), UTF-16 LE/BE (± BOM), windows-1250/1251/1252/1253; `.md`/`.markdown`/`.txt`; 0–3 `switch_view`; `bytes_equal_input` and `status`. |
| P-02 undo to empty | yes | Formatted edits, raw edits, a raw visit (one entry, B20), `convert_eol`; then the undos (separate or `count`), with redo/undo pairs; `bytes_equal_input`. |
| P-03 locality | yes | Generated documents (reduced G-DOC: headings ATX/Setext with closing hashes, lists `-*+`/`.)`, quotes, fences, tables with/without outer pipes, rules, `$$` math, mixed LF/CRLF/CR endings, final ending or not, trailing blank lines), checked against comrak's outline; a word replaced in one block; `unchanged_except` over the B2 range and `equivalent_to`. |
| P-04 block operations | templates | The hazardous neighbours of PROPERTIES.md (Setext risk, HTML block, adjacent lists, `---` becoming front matter, a list merging after a delete, indented code after a list, move, insert before); `equivalent_to` with a target of the same meaning. |
| P-05 in-place text edits | yes | As P-03; exact bytes at `should`, `equivalent_to` at `must`. |
| P-06 inserted text | yes | Texts from the hazard vocabulary of PROPERTIES.md inserted as a paragraph after a top-level block; `equivalent_to` against the text with every ASCII punctuation escaped; `&nbsp;` for U+00A0 (B5). |
| P-07 no needless escapes | new-content path | Texts that read literally (checked with comrak) must appear unescaped (`contains`); the rewritten-content path is not generated. |
| P-08 line endings | yes | Mixed-ending documents; replace, insert, Enter, Shift+Enter; oracle: no non-dominant ending grows, final ending kept, trailing blank lines kept. |
| P-09 convert line endings | yes | Dense CR/LF runs, UTF-8 (± BOM) and UTF-16 LE/BE; exact bytes from the tokenizer; converting twice. |
| P-10 detection | yes | Reference B9 v1.2 with the exact thresholds and their boundaries (zero bytes × 64 = sample length and one less, 95 % parity and just below). |
| P-11 encodings | yes (raw-view edits) | Inserted characters inside and outside the repertoire; `status`/`chars`, `bytes`, `output_encoding`, `file_unchanged`, `answer utf8`/`cancel`. |
| P-12 raw edits | yes | String replacement on the decoded input (`\n` in `find` matches any ending, `\n` in `with` is the dominant one); with and without switching back before the save. |
| P-13 style | subset | `_`/`__` inferred, bullet `+`/`*` inferred, thematic break spelling, fence character/length, defaults with no evidence; a regex per aspect. Setext, closing hashes, list indentation, ordered numbering and table style are not generated. |
| P-14 source blocks | top level | `source_replace` of a top-level fenced code block with fence-like and other hazardous lines; `equivalent_to` (literal content), `unchanged_except`, no fidelity warning. Nested blocks, front matter, HTML and `$$` blocks are not generated. |
| P-15 tables | **no** | Needs a model of the table commands (grid, alignment, padding per table): a second implementation of the editing semantics, which would itself need testing. Covered by the TBL cases. |
| P-16 list tree | **no** | Same reason: needs a model of `enter`/`indent`/`outdent`/`lift` on list trees (contract §5.2). Covered by the LIST cases. |
| P-17 two histories | yes | Random interleavings of formatted and raw edits, `switch_view`, `undo`, `redo`, against a model of B20; the saved bytes must equal those of a fresh session that performs only the edits in effect. |

Properties that need internal access (P1–P12 of ARCHITECTURE §13.2: tiling, no-op reassembly, position maps, the guard's escalation levels) are the coders' own tests and are not part of this runner.

Generated property cases use edits on unique words, so they only use the formatted-view steps whose anchors the generator can guarantee.
