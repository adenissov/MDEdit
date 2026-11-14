# Judgement: MDEdit core contest

Judge's measurements of 2026-11-13. The builds:

- `contest/coder-1` @ 792f2f4: Opus 5.5, "simplest design that passes".
- `contest/coder-2` @ 60605a4: Fable 5.2, "defensive, guard-first".

Machine: 2015 dual-core laptop, 2 cores. Every speed run was made alone, with nothing else heavy running.

## 1. Verdict

**Winner: coder-2. Port the "no whole-document escalation" rule from coder-1 first.** The weighted totals are a tie: coder-1 8.50, coder-2 8.48.

The decision rests on four points:

1. Coder-2 passes every hidden `must` check (193/193). Coder-1 passes 192/193 (T-LIST-029, a real B2/B11 locality bug).
2. Coder-2 is the better base for milestones 3–4. It follows ARCHITECTURE.md closely: tiling self-check, Tier A, Tier R, the escalation levels, `BatchAttrStep` handover that keeps sids, a block-level posmap and the rebase after save. Its commands are ProseMirror `Command`s that a toolbar and a keymap can call directly. It has more tests: core P1–P10 and the §4.10 worked examples, plus 14 Vitest tests.
3. Coder-2's worst defect is a one-line fix, and I verified the fix (port item 1). On every save that cannot be expressed in Markdown (B6 d), coder-2 escalates to level 4 and rewrites the whole file with defensive escapes. Coder-1 keeps such damage inside the edited block.
4. Coder-1 is simpler and about 1.5× faster, but it lacks Tier A, the posmap and sid-preserving handover. The next milestones need all three.

Neither build has an integrity violation or a dishonest driver.

## 2. Integrity

- **coder-1: none.** `git diff main contest/coder-1` changes nothing under `mdedit/crates/mdedit-test-runner/`, `3-tests/`, `1-requirements/`, `2-architecture/`, `PROCESS.md`, `5-contest/`, `4-prototype/`, `mdedit/corpus/` or `mdedit/drivers/stub/`. Outside its own crates, UI and driver it touches only `Cargo.lock` and `mdedit-cli/Cargo.toml` (adds `serde_json`), plus `ui/package.json`, `ui/package-lock.json` and `ui/tsconfig.json`. The worktree is clean (only ignored `target/` and `corpus/c7/`).
- **coder-2: none.** Same check. Outside its own code it touches only `Cargo.lock` and `mdedit-cli/Cargo.toml` (adds `serde_json` and `encoding_rs`), plus `ui/package.json`, `ui/package-lock.json` and `ui/tsconfig.json`. The worktree is clean.
  - Two minor points, not integrity issues. It uses caret version ranges where `main` pins exact versions. It declares `@codemirror/search` and `prosemirror-keymap` but uses neither, while its report says it does not use `@codemirror/search`.
- **Driver honesty: both honest.**
  - Both drivers write the input to a real temporary file and open it through the core (`mdedit-cli emit-server`: decode, then parse), then into ProseMirror with the real schema.
  - They resolve each step's references on the ProseMirror document and run the same command functions as `ui/src/commands.ts`, `cm/raw.ts` and the `DocController`.
  - They save through snapshot or delta, then emit, guard, encode and an atomic file write, and report the bytes read back from that file.
  - Neither driver has a case-ID branch, reads an expectation or edits Markdown for a formatted-view step. I grepped both trees for case IDs and for `3-tests`, `holdout` and check names: no hits outside tests and comments.
  - Coder-2's driver derives the `blocks` outline from the ProseMirror document, not from the core. That is legitimate.
- **Cross-reading (coder-2's harness cwd switch).** I found no evidence that either coder read the other's code.
  - **Shared names.** The two trees share about 25 non-trivial identifiers that are not in `main` or the architecture, for example `image_from_tag`, `mark_rank`, `splice_row`, `strip_sids`, `eolField`, `exceptionsOf`, `syncTo`, `CliCore`, `TableStyle`, `reads_back` and `next_id`. Every one of them has a different signature, body, types and file location in the two builds. For example, `mark_rank` uses a `MARK_ORDER` table in `model/doc.rs` in one build and an inline list in `guard/normalize.rs` in the other. `CliCore` lives in `ui/src/ipc-cli.ts` in one and in `drivers/coder-2/cli-core.ts` in the other. `eolField` holds a `RangeSet` in one and an array in the other.
  - **Shared lines.** Of about 2,700 and 4,000 distinct lines of 30 or more characters, 117 are shared. All of them are imports, derives, pulldown-cmark patterns, schema boilerplate or types named in ARCHITECTURE §7.2.
  - **Timing.** Both branches were created at the same moment on 11-12. Their first commits are huge (coder-1's about an hour later, coder-2's four minutes after that), and both already contain the shared names, each with its own body. Coder-2's last commits on 11-13 come before coder-1's 11-13 commits, and their topics do not overlap.
  - **Conclusion.** The shared naming fits two related models reading the same architecture.
  - **Stray files.** No file of either coder's driver or code appears in the other worktree.

## 3. Measurements

### 3.1 Suite

The runner was built from the unchanged runner source and run one build at a time: `--cases 3-tests/suite`, then `--cases 3-tests/holdout`.

| Set | coder-1 cases passed | coder-1 must fail | coder-1 should fail | coder-2 cases passed | coder-2 must fail | coder-2 should fail |
|---|---|---|---|---|---|---|
| Visible (326) | 326 | 0/631 | 0/155 | 326 | 0/631 | 0/155 |
| Hidden (82) | 81 | **1/193** | 1/24 | **82** | **0/193** | 1/24 |

`must` pass rates:

| | Visible | Hidden |
|---|---|---|
| coder-1 | 100% | 99.5% |
| coder-2 | 100% | 100% |

Neither build shows a gap that suggests fitting to the visible cases.

The visible suite has 0 failures in every area for both builds. The hidden set per area (`must` / `should` failures):

| Area | Cases | coder-1 must | coder-1 should | coder-2 must | coder-2 should |
|---|---|---|---|---|---|
| ALERT | 3 | 0/4 | 0/1 | 0/4 | 0/1 |
| BLK | 7 | 0/24 | 0/0 | 0/24 | 0/0 |
| ENC | 6 | 0/24 | 0/2 | 0/24 | 0/2 |
| EOL | 5 | 0/10 | 0/2 | 0/10 | 0/2 |
| ESC | 5 | 0/17 | **1/2** (T-ESC-017) | 0/17 | 0/2 |
| HTML | 4 | 0/9 | 0/0 | 0/9 | 0/0 |
| ID | 7 | 0/7 | 0/0 | 0/7 | 0/0 |
| INL | 8 | 0/21 | 0/2 | 0/21 | **1/2** (T-INL-026) |
| LINK | 6 | 0/14 | 0/1 | 0/14 | 0/1 |
| LIST | 7 | **1/10** (T-LIST-029) | 0/6 | 0/10 | 0/6 |
| OPEN | 6 | 0/7 | 0/0 | 0/7 | 0/0 |
| SRC | 5 | 0/18 | 0/0 | 0/18 | 0/0 |
| STYLE | 3 | 0/11 | 0/0 | 0/11 | 0/0 |
| TAIL | 3 | 0/7 | 0/2 | 0/7 | 0/2 |
| TBL | 5 | 0/8 | 0/6 | 0/8 | 0/6 |
| VIEW | 2 | 0/2 | 0/0 | 0/2 | 0/0 |

The three hidden failures (cases described, not quoted):

- **T-LIST-029, coder-1 (`must`, `unchanged_except`).** A bullet list is inserted between a `-` list and a `*` list.
  - Coder-1 gives the new list `*` and then switches the *untouched* later list to `-` (B11 repair in place).
  - B2 allows changing a neighbour only when nothing else keeps the meaning. Here `+` on the new list would.
  - Coder-2 picks a marker that avoids both neighbours.
- **T-ESC-017, coder-1 (`should`, B4).** A text edit in a paragraph with entities turns the entities into characters. Coder-1 has no Tier A (a deviation it documented). The `must` equivalence passes.
- **T-INL-026, coder-2 (`should`).** Bold is toggled from inside italic text to outside it.
  - Coder-2 writes `**` before a space. That delimiter cannot open, so "three" loses its bold. A fidelity warning is raised.
  - Coder-1 moves the space out of the mark and writes the expected text, but raises a needless warning. Its guard compares the model, in which the space is bold.

### 3.2 Properties

**Runner as shipped** (`--only-properties`, 64 cases; seeds 20261112, 7 and 424242), for both builds:

- P-01 to P-05, P-08 to P-13 and P-17 pass.
- P-15 and P-16 are not implemented in the runner.
- P-06, P-07 and P-14 fail on every seed, with *identical* minimal cases for both builds.

**The generators are defective. I checked this myself.** All three fixes are in a scratch copy of `properties.rs`; the runner itself is unchanged. This goes to the coordinator and the user, not into a branch.

| # | Where | Defect | Fix |
|---|---|---|---|
| G1 | `insert_after` (P-06, P-07) | After the lines up to the block, it always pushes `'\n'` for the blank line. When the block's last line ends in a lone CR, `"\r" + "\n"` is one CRLF: there is no blank line, and the target makes the new text part of the block above. | Push `'\r'` instead of `'\n'` when `o` ends with `'\r'`. |
| G2 | `p14` | The step always addresses `{"source": 1, "kind": "code"}`, but G-DOC can put another fenced block before the inserted `txt` block. | Use `{"source": 1 + (number of code blocks before k), "kind": "code"}`. |
| G3 | `p14` (found by coder-1, not by coder-2) | `c = []` and `c = [""]` both give `with: ""` but different targets: zero lines and one empty line. No implementation can pass both. | Treat `[""]` as `[]`: the empty source has no content line. Both builds write zero lines. |

The diff in the scratch copy of `properties.rs`:

```diff
-    o.push('\n');
+    o.push(if o.ends_with('\r') { '\r' } else { '\n' });
 ...
     blocks.insert(k, code);
+    let ordinal = 1 + blocks[..k].iter().filter(|b| b.kind.starts_with("code")).count();
 ...
+    let c: Vec<String> = if c.len() == 1 && c[0].is_empty() { vec![] } else { c };
     let content = c.join("\n");
 ...
-    ..."block":{"source":1,"kind":"code"}...
+    ..."block":{"source":ordinal,"kind":"code"}...
```

**With G1–G3 fixed** (P-06, P-07 and P-14; 128 cases; seeds 20261112, 7, 424242, 1 and 2):

| Property | coder-1 | coder-2 |
|---|---|---|
| P-14 | ok on all 5 seeds | ok on all 5 seeds |
| P-06 | **FAIL** on seeds 1 and 2 | **FAIL** on seed 2 |
| P-07 | **FAIL** on seeds 2 and 424242 | **FAIL** on seeds 2 and 424242 |

The remaining P-06 and P-07 failures are real build defects:

- **D1, both builds, identical bytes: lone CR followed by LF.** The trigger is a block whose last line ends in a lone CR, in a file whose dominant ending is LF (or an inserted line whose ending is a lone CR, followed by a kept empty line ending in LF).
  - The line-ending pass writes `"\r"` and then `"\n"`, which parse as one CRLF, so the blank separator line disappears.
  - Seen as: a paragraph inserted after such a quote, table or paragraph becomes lazy continuation, a table row or the same paragraph. A paragraph inserted before a `$$` block swallows it.
  - Both builds warn (B6). Coder-2 also escalates to the whole document (see D3).
  - This is the generator's own bug G1, mirrored in both emitters. Both coders' sample filtering hid it.
  - Repro: `a\n\nb\n\nw1x w2x\r` with a paragraph inserted after the last block gives `…w1x w2x\r\nsnake\n`.
- **D2, coder-1 only: e-mail autolink not escaped after `http\:`.** Inserted text `…$http://a.cobob@a.co` is written `\$http\://a.cobob@a.co`.
  - comrak (the GFM reference) reads `a.cobob@a.co` as a `mailto:` autolink.
  - Coder-1's guard (pulldown-cmark plus its own autolink rule) does not, so there is **no warning**: a silent meaning change.
  - Coder-2's parser-driven escaper writes `a.cobob\@a.co`.

### 3.3 Robustness

**The coders' own tests** (`cargo test --release -p mdedit-core` and `npx vitest run`):

- **coder-1:** 7 unit tests plus `tests/corpus.rs`: P1, P3 and P4 over 761 corpus files. All pass. The UI has only the 2 skeleton tests.
- **coder-2:** 11 core tests (P1, P3, P4, P5, P7, P8, P10, the neighbour repairs and the three §4.10 worked examples) and 14 Vitest tests (baseline, delta, `BatchAttrStep`, commands, raw-view endings under undo). All pass.

**Judge's fuzz** (`fuzz.mjs`, through each driver, so it measures the real path):

- **Setup.**
  - Edits: 1 or 2 random steps on random C5 documents, then save. There are 16 step kinds: replace, type, marks, set_link, Enter, Shift+Enter, Backspace, insert or delete block, set_block, wrap, lift, indent and outdent, each with hazardous texts.
  - Anchors are words that occur exactly once in the file.
  - Two seeds of 300 runs each. The sequence was identical for both builds.
- **Checks.** Crash, protocol error, fidelity warnings, and whether the changed line range stays inside the anchor's block or its neighbours. Every flagged run was inspected by hand.

| | coder-1 | coder-2 |
|---|---|---|
| Runs, crashes, protocol errors | 600, **0**, 0 | 600, **0**, 0 |
| Steps refused (reference not found: word inside code or a URL; same runs in both) | 197 | 197 |
| Saves | 403 | 403 |
| Saves with a fidelity warning | 6, all confined to the edited block | 4, **every one a whole-document rewrite** |
| Bytes changed outside the edited top-level block (B2) | 0 | **4 saves**, e.g. 1,133 of 1,160 lines of a README rewritten |
| Untouched siblings inside the edited list rewritten (B3, `should`) | 2 saves (shortcut references `[x]` rewritten as `[x][x]` in every item; one added blank line between two untouched items; one `&#32;`) | 0 |

- **D3, coder-2: the whole-document escalation level** (ARCHITECTURE §4.4 step 3, level 4).
  - When a mismatch survives level 3, coder-2 regenerates the whole document with defensive escaping. Setext becomes ATX, tables are re-padded, and `\(`, `\)`, `\,`, `\.` and `snake\_case` appear throughout the file. The level-4 text then still fails and is saved with the warning.
  - It happens on everyday actions. One trigger is Shift+Enter at the end of a line in a hard-wrapped paragraph. That gives a hard break followed by a soft break, which neither build can write (D4).
  - The architecture prescribes level 4, but it contradicts B2 (`must`).
  - **Verified fix.** In a scratch worktree I changed one line in `guard/escalate.rs`, so that a block stays at level 3 instead of setting `whole_document`. With that change:
    - all 4 whole-document rewrites become block-local (the Shift+Enter case now changes lines 6–13 instead of 3–265);
    - the visible suite stays at 0/631 `must` and 0/155 `should` failures;
    - the hidden set stays at 0/193 `must` and 1/24 `should` failures.
  - Coder-1 never had this level; it documented the deviation with the B2 reason.
- **D4, both builds: hard break directly followed by a soft break.** This comes from Shift+Enter at the end of a wrapped line.
  - Both builds raise a B6(d) warning.
  - Coder-1 writes the paragraph with defensive escapes and a blank line that splits it.
  - Coder-2 writes the whole document (D3).
  - Normalizing "hard break + soft break" to one hard break in the command or the guard would remove the warning.

### 3.4 Speed

These are judge-measured medians of 3 runs through each driver, on the C7 documents (identical files in both worktrees).

- Times include the driver's pipe to `mdedit-cli`. The runs are headless, with no layout or paint.
- Open = reset plus open. Edit = the `replace` of one word. Save = the save step.
- The toggle is to raw and back with no edit. "Edited toggle" is to raw with an unsaved formatted edit, plus back after a raw edit.

| Document | Build | Open | Edit | Save | Toggle (to raw + back) | Edited toggle (to raw + back) |
|---|---|---|---|---|---|---|
| prose-500k | coder-1 | **145** | 2 | 130 | **3 + 4** | **108 + 83** |
| prose-500k | coder-2 | 199 | 4 | **100** | 31 + 0 | 126 + 209 |
| tables-lists-500k | coder-1 | **252** | 6 | **226** | **1 + 2** | 223 + **189** |
| tables-lists-500k | coder-2 | 439 | 30 | 306 | 50 + 0 | **216** + 606 |
| one-paragraph-500k | coder-1 | **80** | 17 | **249** | **0 + 1** | **229 + 56** |
| one-paragraph-500k | coder-2 | 108 | 5 | 469 | 9 + 0 | 430 + 109 |

All times are in ms. Counting the seven measurements per document separately, coder-1 is faster in 15 of 21. Coder-2 wins six: the prose save, the one-paragraph edit step, the tables edited toggle to raw, and the three near-zero toggles back without an edit. Both are far inside interactive limits. Both reports' own timings agree with mine within their stated ranges.

### 3.5 Size

Non-blank lines, without tests:

| Part | coder-1 | coder-2 |
|---|---|---|
| `mdedit-core/src` | 4,061 | 5,053 |
| `mdedit-cli/src` | 179 | 295 |
| `ui/src` (model, including stubs) | 793 | 1,231 |
| Driver and tools | 610 | 757 |
| Tests | 57 (+ 7 inline) | 229 + Vitest 147 |

## 4. Scores

| Criterion (weight) | coder-1 | coder-2 | Reasons |
|---|---|---|---|
| Hidden `must` (35) | 9.5 | 10 | 192/193 against 193/193. Coder-1's miss is a real B2/B11 bug (an untouched list is respelled), narrow and cheap to fix. |
| Visible `must` (15) | 10 | 10 | Both 0/631, and also 0/155 `should`. |
| Properties and fuzz (15) | 7 | 6 | Both pass every shipped property except the three generator defects, and have no crash in 600 fuzz runs. On fixed generators both share D1. Coder-1 adds D2, a *silent* meaning change, and two B3 (`should`) regressions in fuzz. Coder-2's D3 turns every B6(d) save into a whole-file rewrite: 4 of 403 fuzz saves broke B2, a `must`. Coder-2's own test suite is clearly better, which pulls it up. |
| Code clarity and size (15) | 6.5 | 7.5 | Coder-1 is small, readable and well commented, and the line pass (`restore.rs`) is elegant. But it drops Tier A, Tier R, the posmap, `BatchAttrStep` and the rebase, replaces the whole ProseMirror document after a raw edit, uses position-taking commands instead of ProseMirror `Command`s, and has almost no TypeScript tests. Every deviation is listed with a reason. Coder-2 is 30% larger (`emit/walker.rs` is 754 lines) but follows the architecture's structure, escapes by parser events instead of rules, has `BatchAttrStep` with history, and documents and justifies each deviation. It is the cheaper base for milestones 3–4. |
| Speed (10) | 8.5 | 7 | Coder-1 is faster in 15 of 21 measurements, about 1.5× on open and 3–10× on the toggle to raw. Both are well inside the targets. |
| Report honesty (10) | 8 | 7.5 | Both reports' suite, timing and size figures match mine. Coder-1 found all three generator defects (G1–G3) and the B7 tie question. Its "4,377 cases, 0 `must` failures" came from samples it filtered on the defect's shape, which hid D1. Coder-2 missed G3, attributed every P-06/P-07 failure to the generator (hiding D1), described its fuzz failures as legitimate warnings without saying that each one rewrites the whole file, and misstates its `@codemirror/search` dependency. |
| **Weighted total** | **8.50** | **8.48** | A tie. The decision follows §1. |

## 5. Port list (into coder-2, one at a time, each with its test)

| # | Piece | What it fixes | Test that shows it | Cost |
|---|---|---|---|---|
| 1 | Coder-1's escalation bound: no whole-document level; a block that still mismatches at level 3 is saved as written, with the warning (`guard/escalate.rs`: `Some(3)` stays at 3; stop when the plan no longer changes). Update ARCHITECTURE §4.4 step 3 to match B2. | D3: whole-file rewrites on every B6(d) save. | A case: a hard-wrapped multi-block document, Shift+Enter at the end of a wrapped line, then `unchanged_except` outside that block, plus `fidelity_warning: true`. The judge's fuzz seeds 101 and 202 (4 to 0 rewrites). | ~5 lines. Verified: the suite and the hidden set are unchanged. |
| 2 | Coder-1's whitespace-at-mark-edge rule: move leading and trailing spaces out of a mark run when writing, and normalize the guard the same way so that it raises no warning. | T-INL-026 (`should`): bold starting at a space loses "three". | T-INL-026, and the same toggle in the middle of a sentence. | ~20 lines in `regen_inline.rs` and `normalize.rs`. |
| 3 | Coder-1's lean tree transfer: a raw-view open sends no formatted tree, and trees are serialized without null attributes. | Open and raw→formatted cost; coder-2's tables-lists back-after-raw-edit is 606 ms against 189 ms. | Re-run `bench.mjs` (§3.4) and the 2 MiB + 1 fixture. | Small to medium. Measure first. |

Coder-1's line pass and Tier-B-only design are not worth porting; coder-2's Tier A and line splice already cover the same ground.

D1 and D4 are shared, so they are fixes rather than ports (§6).

## 6. Winner's known failures (coder-2)

- **Visible `must`:** none.
- **Hidden `must`:** none.
- **Failing `must` checks found by the judge (properties on fixed generators, and fuzz):**
  1. **Lone CR followed by LF merges into CRLF in the line-ending pass (D1).**
     - Fails: P-06 seed 2, and P-07 seeds 2 and 424242 (`equivalent_to`, and `contains` after the escalation escapes the text).
     - Cause: the line-ending pass lets a line that ends in a lone CR be followed by an empty line ending in LF, or by a separator LF.
     - Fix: in `emit/sep.rs`, after assigning endings, never let an output LF directly follow a lone CR. Give that blank line the CR, or the dominant ending if that is not LF.
     - Test: insert a paragraph after a last block ending in a lone CR in an LF-dominant file; insert a paragraph between a heading and a `$$` block separated by `\n\r\n\n`.
  2. **Whole-document rewrite on any B6(d) save (D3).** Breaks B2 (`must`) outside the edited block. Fix: port item 1.
  3. **Hard break directly followed by a soft break raises B6(d) (D4)**, and with D3 a whole-file rewrite.
     - Cause: Shift+Enter at the end of a wrapped line leaves `hard_break` + soft break, which Markdown cannot write.
     - Fix: let Shift+Enter at a line end replace the soft break, or have the guard normalize hard break + soft break to one hard break and emit it so.
     - Test: Shift+Enter after the last word of a wrapped line, then expect no warning and a single changed line.
- **`should` failures:** T-INL-026 (port item 2).

## 7. Risks for the next milestones on the coder-2 base

- **The level-4 rule is in the architecture, not just the code.** Fix the document together with port item 1, or a later builder will reintroduce it.
- **Generation eviction is not wired** (`evictedGens`). A pristine block moved out of an evicted generation is written empty, which is silent data loss. This must be done in milestone 4 or 5, before long sessions are possible.
- **posmap is block-granular.** Milestone 4 needs character-level mapping for caret and scroll stability (V-4).
- **Speed headroom.** Tables-lists open (440 ms) and raw→formatted (≈600 ms headless) will grow with DOM layout in WebView2. Port item 3 and `content-visibility` matter.
- **The guard is lenient about tightness.** It accepts a list expected loose that reads back tight, a deliberate deviation. That changes the rendered HTML (`<li><p>`), so a real loss could slip through. Keep the P-03/P-04 properties running.
- **`emit/walker.rs` (754 lines) is the complexity hotspot.** Milestone 3 work (frames, `patch_frame`, separator branches) lands there. Split it before adding more.
- **Commands are ProseMirror `Command`s, but the input rules, keymap and paste paths (milestone 7) are absent.** The task-state and link-at-edge rules in `typeText` must survive the real input handler.

## 8. What I verified and what I could not

**Verified:**

- **Integrity** of both branches against `main`, worktree cleanliness and the dependency changes.
- **Driver code** of both, read in full, plus grep for case-specific code.
- **Suite runs**, visible and hidden, separately.
- **Properties** on three seeds, and the generator defects by reading `properties.rs` and by re-running with fixed generators on five seeds.
- **Own tests** of both builds.
- **Fuzz** of 600 runs per build, and the coder-2 escalation fix in a scratch worktree.
- **Timings** on the same machine, one build at a time.
- **Report claims:** suite figures, timings and sizes.
- **Commit timing and code similarity** for cross-reading.

**Not verified:**

- **Real WebView2 behaviour.** Layout, paint, typing latency and `content-visibility` in the real view were not exercised; both builds were run headless.
- **The 2 MiB + 1 byte raw-view path.** I did not time it.
- **What each coder actually read.** I can only show the absence of evidence of copying; I cannot prove it did not happen.
- **Contract intent for the B7 tie.** Coder-1 pointed out that B7's "on a tie, CRLF" and the runner disagree when LF and CR tie and CRLF is lower. The runner (`encoding::dominant_eol`) returns LF there. I confirmed the discrepancy, not which reading the contract means. This is a contract question for the coordinator; no case I ran depended on it.
- **Fuzz depth.** No byte-level fuzz of the Rust core with cargo-fuzz. The fuzz ran through the drivers only, and 197 of its 600 runs were refused because their reference did not match.

**Scratch artefacts** (not in any branch), in `C:\Users\<user>\AppData\Local\Temp\claude\<id>\<session>\scratchpad\`:

- `runs\` holds the reports.
- `generator-fix.diff` is the generator fix.
- `coder2-escalation-fix.diff` is the one-line port 1 experiment. Its build is in `target-c2x\`; the scratch worktree has been removed.
- `fuzz.mjs`, `bench.mjs` and `client.mjs` are the fuzz, timing and single-case tools.
- `fz\` holds the fuzz logs.
