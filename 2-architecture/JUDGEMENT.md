# MDEdit — Judgement of architecture plans A and B

Date: 2026-11-11. Judge's inputs: `REQUIREMENTS.md` v0.4, `BRIEF.md`, `plan-A.md` ("Rust owns the document"), `plan-B.md` ("The editor owns the document"), all read in full.

Evidence marks: **Verified (web)** = checked online today; **Verified (JE-n)** = judge's own experiment, listed at the end; **Assumed** = not checked.

## 1. Verdict

**Plan B is the base.** Its ownership model (the active editor owns the live document; Rust serializes from immutable parse generations) wins for four reasons:

1. Its central bet is measured, and I reproduced it (JE-2). Plan A's central bet — an optimistic ProseMirror projection kept equivalent to a Rust text model by per-batch corrections — is untested, sits on the typing path, and has only a vague fallback.
2. B's output is a pure function of (last parse, current document), checked by a re-parse before every use. A commits a text splice for every keystroke batch, so its file content depends on the whole path of intermediate editor states (example: case 14 below).
3. A needs everything B needs for serialization **plus** a live sync protocol (diff, patches, phantoms, shadow, equivalence relation, ID minting, Rust history). For one developer this is the larger and riskier build.
4. A's real advantages (exact cross-view undo, no loss on renderer crash, Rust can save alone) are valuable but not worth that price; B limits the damage with a 3 s checkpoint.

B is not taken unchanged: I found three real defects in its emitter and one parser trap that both plans missed (§8). All are repairable inside B's model. Neither plan has a flaw that cannot be repaired within its stance; the escape hatch is not used.

## 2. Contradictions

| # | Point | Plan A | Plan B | Resolution and evidence |
|---|---|---|---|---|
| C1 | Who holds the live document | Rust text; ProseMirror is a projection synced per batch (§2.3, §7.3) | Editor state; Rust holds immutable generations (§3.1) | **B.** See verdict. B's identity/undo claims reproduced: Verified (JE-2). A's Bet 1 has no evidence (A §15 risk 1: "No. Design only."). |
| C2 | Undo across views (V-5) | One splice history in Rust; editor histories not installed (§5.4) | One history per editor; the other view's visit arrives as one step (§5.4) | Both satisfy V-5. A's is finer; it needs A's ownership model. **B kept**; limit stated in the final document. Undo of a raw visit restoring old `sid`s: Verified (JE-2). |
| C3 | KaTeX version | 0.19.1 (§6.1) | pinned to 0.18 because Mermaid 12.3.0 depends on `katex ^0.18.0` (§6.1) | **B.** Verified (web): `registry.npmjs.org/mermaid/latest` → version 12.3.0, `katex: "^0.18.0"`. A's choice would bundle two KaTeX copies. |
| C4 | Alerts inside other blocks | Any `BlockQuote(Some(kind))` is an alert (§6.3) | Top level only, "GitHub: alerts cannot be nested" (§4.7) | **B on the rule**: Verified (web), GitHub docs: "Alerts cannot be nested within other elements." But pulldown-cmark reports nested alerts and does **not** emit the marker text (Verified, JE-1 c13), so B's "literal first line" needs converter work B did not describe. Judge's change J5. |
| C5 | PDF/print surface | Hidden second "export" webview; shown as a preview window for print (§10.1) | Print-only overlay in the main webview; hidden-controller printing "could not be verified" (§10.3, §17) | **B.** I could not confirm that `PrintToPdf` works on an invisible controller (web search found only a report that WebView2 delays initialization until visible). Unresolved fact; B's design does not depend on it. A's visible export window stays as the fallback. |
| C6 | PDF header/footer | Built-in `ShouldPrintHeaderAndFooter` (§10.3) | CSS page-margin boxes; built-in as fallback (§10.3) | **B.** Built-in header always prints date and time: Verified (web), ICoreWebView2PrintSettings: "The header consists of the date and time of printing, and the title of the page. The footer consists of the URI and page number." Margin boxes: Verified (web), Chrome 131. Whether they reach WebView2 PDF output: Assumed → prototype P6. |
| C7 | Zoom (V-8) | CSS `zoom` on the document container; fallback WebView2 zoom factor (§11.4) | WebView2 zoom factor; inverse CSS `zoom` on the chrome (§11.6) | **B.** It puts the engine's own zoom under the two editors (whose coordinate math is the fragile part) and the CSS property under simple chrome. Both are Assumed; B's failure mode (chrome scales too) is harmless. |
| C8 | HTML sanitizing for display | Rust (`ammonia`) only; webview gets `safe` strings (§9.4) | DOMPurify in the webview, `ammonia` for exports, one allow-list file (§9.3) | **B.** Under B's model the HTML source lives in editor state; a Rust round trip per render adds IPC for no security gain, since `script-src 'self'` blocks execution even on a sanitizer miss. Cost: two sanitizers, one list — covered by a shared test vector file. |
| C9 | Local image serving | Key table built from Rust's tree; webview never sends a path (§9.2) | `local?src=` resolved by Rust with content sniffing (§9.1) | **B**, because A's table needs Rust to know the live document. Both miss network (UNC) paths: Judge's change J4. |
| C10 | Reference definitions in formatted view | Not projected; cannot be deleted there (§3.2) | `link_defs` block, dimmed source, editable (§4.7) | **B's node** (B's emitter writes only what is in the document, so the node must exist). Rendered collapsed by default: J7. Deleting a definition is safe in B: the guard rewrites dependent links inline. |
| C11 | Formatting commands in raw view | Toolbar formatting buttons disabled (§11.2) | They insert Markdown syntax, as GitHub's editor does (§6.6, §11.2) | **B** (guiding rule 2; §5.5 shortcuts are not limited to one view). |
| C12 | WebView2 user-data folder default | "Left alone, WebView2 would create it next to the executable" (§12.3) | "Tauri's default data folder is `%LOCALAPPDATA%\<identifier>`" (§12.4) | Not resolved online (docs.rs says only "Data directory for the webview"). A's statement is true for raw WebView2, B's is the Tauri behaviour as I know it (Assumed). Made moot: the final design sets `data_directory` explicitly (graft G6). |
| C13 | End-to-end test tool | `tauri-driver` + Edge WebDriver (§13.4) | `@wdio/tauri-service` with embedded WebDriver (§13.5) | **B.** Verified (web), Tauri docs: "The recommended way to use it with Tauri is WebdriverIO and the @wdio/tauri-service"; `tauri-driver` is the alternative route. |
| C14 | Reload from disk | An undoable transaction (§8.4) | New state, history cleared (§8.4) | **A's behaviour**, realized with B's own raw→formatted diff transaction (graft G2). |
| C15 | Dark title bar and native context menu | Assumed (§11.1, §11.3) | Verified through Tauri `set_theme` and the profile's `PreferredColorScheme` (§11.1, §11.3) | **B.** Not re-checked by me; consistent with WebView2 documentation as I know it. Listed under unverified assumptions. |
| C16 | Parser exactness | "every range exact" (A §18 E1) | "exact in every case tried" (B §4.1) | Mostly confirmed (JE-1), with three caveats neither plan lists: missing table cells get zero-width ranges after the row's line end (c06); duplicate reference definitions are reported nowhere (c07; B found this, A did not); a YAML metadata block is recognised **mid-document** (c17). A also states that a soft-break event covers the next line's prefix; it covers only the line ending (c01). |
| C17 | Toolchain | Single-instance plugin needs Rust 1.90 | tauri 2.12.5 itself needs 1.90 | Verified (web): crates.io, tauri 2.12.5, `rust_version` 1.90. Installed: 1.84.1. Toolchain update is step 0 either way. |
| C18 | Typing traffic | One `doc_apply` per batch carrying the whole changed block (§7.6) | Nothing per keystroke (§7.5) | Follows from C1. Note for A: a `.txt` file with no blank lines is one paragraph (F-1), so A would send that whole paragraph on every batch. |

## 3. Round-trip attack results

Each algorithm was walked by hand; parser facts come from JE-1 (case file in brackets).

| # | Case | Plan A | Plan B (as written) |
|---|---|---|---|
| 1 | Word changed in a paragraph in a blockquote in a list item [c01] | L0 splice inside one text segment; text ranges exclude `> ` prefixes, entity and escape are separate segments. Only the word's bytes change. **Pass.** | All ancestors home, leads verbatim; Tier A hunk inside one verbatim text atom. Only the word's bytes change. **Pass.** |
| 2 | Loose list item holding a fenced code block and a nested list [c02] | Text or code-line edit: splice. Inserting a paragraph between the children: kept siblings are copied as whole source lines, so irregular indentation survives. **Pass.** | Text or code-line edit: **pass.** Inserting a block between kept siblings: the next sibling's lead is replaced by a canonical separator, which also replaces its first-line indentation, while its body keeps the original indentation on later lines. With over-indented children (valid Markdown, c02) the nested list changes structure and the code content gains spaces. The guard catches it and regenerates the **whole top-level list**. Content right, style lost. **Defect, fixed by J3.** |
| 3 | Setext heading; ATX with closing `#` [c03] | Text spliced; underline and closing sequence untouched. Emptied Setext heading: ladder ends in "commit what the text parses to", the heading becomes a paragraph `===` and the editor is corrected. **Pass, edge case wrong.** | Text spliced; underline and closing sequence untouched. Text ending in ` #`: escalates to defensive escaping. Emptied Setext heading: no level forces ATX, ends at level 3 with a warning. **Pass, edge case weak; fixed by J8.** |
| 4 | Paragraph edited in a mixed CRLF/LF file [c04] | EOL bytes live in Rust's text and are never rewritten. Raw view sends line/column, Rust keeps real bytes. **Pass.** | Formatted view: verbatim bytes keep their endings. **Pass.** Raw view: per-line `eolMarks`; an edited line's ending may become the dominant one (allowed by F-4). **Pass.** |
| 5 | Hard break as two trailing spaces, edit elsewhere [c04] | Untouched bytes. **Pass.** | Hard break is its own atom (range covers the spaces and the EOL). **Pass.** Regeneration keeps the style by hint. |
| 6 | Table cell with `\|` and uneven padding [c06] | Splice in the cell. Aligned tables: the cell is reprinted. Row with missing cells: "splice inside the cell's span" targets a zero-width span **after the row's newline**; only the verify loop saves it. **Pass by fallback.** | Tier A per cell; no padding change when the table is not aligned. Missing cell: no atom, Tier A abandoned by rule, row regenerated. **Pass.** Stated explicitly in J6. |
| 7 | Last use of a reference link deleted; new link in a reference-style document [c07, c14] | Mark-aware cut points remove the whole `[text][label]`; definition stays. **Pass.** New link is always inline (F-6 only partly met). | Tier A removes only the link-text atom and leaves `[][label]` or `[](url)`. That parses as an **empty link**, which the editor-shaped tree cannot represent, so the guard compares equal and the residue is saved. **Defect, fixed by J2.** New link is inline (same limit as A). |
| 8 | Footnote reference edited; definition with several paragraphs [c07] | Atom reprinted inside the splice; definition children keep their four-space prefixes. **Pass.** | Atom change is not a plain hunk → paragraph regenerated with hints (entities in it normalized; allowed by F-5). Definition children home. **Pass.** |
| 9 | Edit next to `[[wiki]]`, `==mark==`, `:emoji:` [c09] | Bytes untouched; fresh text through the minimal escaper. **Pass.** Fallback Tier C escapes all punctuation in the fresh text only. | Same. **Pass.** Fallback level 2 escapes all punctuation in the whole top-level block and its neighbours: larger blast radius than A. Narrowed by J8. |
| 10 | HTML block immediately followed by an edited paragraph [c10] | `<!-- c -->` + paragraph: splice. `<div>…</div>` + text: the text is part of the HTML block, edited as source. **Pass.** | Same; the lead is a single line ending and is reused. **Pass.** |
| 11 | No final newline; several trailing blank lines [c11a, c11b] | Untouched. **Pass.** | Preserved while the last block stays last. Appending a block replaces the tail by one line ending: trailing blank lines are lost. **Minor defect, fixed by J9.** |
| 12 | Raw edit, formatted edit, undo twice | Two inverse splices; bytes and caret exact. **Pass (best possible).** | Undo of the edit, then of the visit step; document is `eq` to the original including old `sid`s, so the save reproduces the original bytes. Verified (JE-2). **Pass.** Undo from the other view is one coarse step. |
| 13 | `para`, blank, `---`, `title`, `---` mid-document [c17] | pulldown-cmark returns a metadata block; the schema allows front matter only first. **Wrong rendering or load failure.** | Same. **Both fixed by J1.** |
| 14 | Type `hello `, pause, type `world` | The first batch commits the trailing space; re-parse trims it; the next batch inserts ` world` after `hello`. File: `hello world ` with a stray trailing space. **Path-dependent residue.** | Not applicable: only the final state is serialized. **Pass.** |
| 15 | Duplicate reference definition line [c07] | The line belongs to no block; A's tiling property P2 fails and "delete a block and one adjacent separator" can delete it. **Defect.** | Demoted to `raw_block`, preserved. **Pass.** |

Summary: A's splice-in-place core is the more precise one, B's reassembly is coarser but closed under a guard and independent of editing history. B's defects (cases 2, 7, 11) are local rules; A's weakness (case 14 and its untested correction loop) is structural.

## 4. Coverage audit

Both tables contain every requirement ID (TC-1…7, V-1…8, MD-1…7, SP-1…3, IMG-1…6, F-1…11, EX-1…4, UI-1…8, W-1…6, NF-1…7). A adds rows for the unnumbered sections (§4.1, §4.2, §5.1–5.5); B covers those only in its mapping table.

| Requirement | Plan A | Plan B |
|---|---|---|
| UI-1 Edit > Paste from the menu | **Missing mechanism.** Web content cannot trigger a paste; A never says how the menu item works. | Covered: `clipboard_read` in Rust, then `pasteHTML`/`pasteText`. |
| §5.5 shortcuts and UI-2 in raw view | Formatting buttons disabled in raw view; shortcuts there unspecified. | Covered: commands wrap the selection in Markdown syntax. |
| EX-2 header/footer "title, page number" | Row says "the engine's header/footer"; that always adds date and time. Hand-waved. | Covered with CSS margin boxes; fallback stated honestly. |
| F-6 style inference for links | New links always inline, even in a reference-style document. Stated in §4.4, not in the coverage row. | Same. |
| IMG-1 / IMG-6 / TC-4 | An absolute path may be `\\server\share\x.png`; opening it is network access outside the IMG-6 gate. **Missed.** | **Missed** too. |
| MD-3 front matter | Relies on a parser option that also fires mid-document (JE-1 c17). **Missed.** | **Missed** too. |
| MD-7 alerts | Nested alerts shown as alerts; GitHub does not. | Rule right, mechanism not described. |
| V-5 | Fully met. | Met; the row states the granularity limit. |
| F-7 | Met (text hash; undo back to saved clears `*`). | Row says "document not `eq` to the saved one" but there are two editors; the dirty state across a toggle is not specified. Hand-waved; fixed by J10. |
| F-11 | Met; independent of the webview. | Met in normal operation; depends on the webview being responsive. Stated in B §15. |
| F-3 | Includes "Reopen with encoding…" for a wrong guess. | Only "Save with encoding…"; no way to correct a wrong detection. Fixed by graft G4. |
| F-10 | **Made harder by the design**: Rust re-parses per batch, and each batch carries the whole changed block. | Not affected by the model. Both: first render of 500 KB unmeasured. |
| SP-1, SP-2 | At risk, stated. | At risk, stated, with the three open points named. |
| NF-5, UI-6, W-6, F-1 | Short rows, adequate. | Short rows, adequate. |
| UI-7 Alt access keys | Not flagged as a risk. | Flagged: Alt inside WebView2 is undocumented; fallback named. |

## 5. Scores

| Criterion | Weight | A | B | Reasons |
|---|---|---|---|---|
| Round-trip fidelity | 30 | 6.5 | 7.5 | A: finest granularity (§4.3 L0, source pool), untouched bytes safe by construction, but path-dependent (case 14), uncovered bytes (case 15), last rung changes the user's content. B: pure function plus guard (§4.3), tiling measured on 652 examples, explicit `raw_block` fallback; three local defects found (cases 2, 7, 11), all repairable. |
| Editing experience risk | 20 | 4 | 7 | A: every batch is judged by Rust and may be corrected under the caret; IME, phantoms and the ≈ relation are untested (§3.5, §15 risk 1); undo is an IPC round trip. Exact cross-view undo and byte-offset caret mapping are its strengths. B: native ProseMirror/CodeMirror editing and undo; toggle costs 100–450 ms at 500 KB (§5.1); coarse cross-view undo. |
| Requirement coverage | 15 | 7 | 8 | See §4. |
| Effort to v1 | 15 | 4 | 7 | A's M1 alone contains adapter, tree, projection, ≈, ops, verify loop, Rust history and the sync plugin. B has no live protocol; its extra parts (baseline, delta, `BatchAttrStep`, rebase, `eolMarks`) are small and were prototyped. |
| Evidence quality | 10 | 7 | 8.5 | A: thorough parser experiments (E1–E6), honest that Bet 1 is unverified; several platform facts only Assumed. B: its own Bet 1 measured (E3), more platform facts verified with quotes, unverifiable points named. Both missed the mid-document metadata block. |
| Portability, postponed features | 5 | 8 | 7 | A: split view, tabs and outline fall out of the Rust model (§12.5). B: all feasible; split view needs periodic handover (§12.7). |
| Testability | 5 | 7 | 8 | B's emitter is testable from a CLI with no editor state (P1–P6) plus contract tests. A's core is also pure Rust, but correctness of the whole depends on a two-language soak test. |
| **Weighted total** | 100 | **5.85** | **7.50** | |

## 6. Grafts (taken from plan A)

| # | Graft | Why better | Replaces in B | Why compatible |
|---|---|---|---|---|
| G1 | **Editor-driven fuzz test**: random ProseMirror transactions (model layer, no DOM) → delta → core CLI (A §13.3 soak test, adapted) | Tests the real editor's output shapes, not hand-built trees | Adds to B §13 | Test only; uses B's delta. |
| G2 | **Reload from disk is undoable** (A §8.4) | A wrong click on "Reload" loses nothing | B §8.4 "history is cleared" | Uses B's own raw→formatted diff transaction and a new generation. |
| G3 | **Lossy decode blocks plain Save once the document is edited** (A §4.1) | B would write replacement characters into the user's file | B §8.1 info bar only | File-boundary rule; no model involved. |
| G4 | **"Reopen with encoding…"** from the status bar (A §8.1) | Only way to correct a wrong detection | Adds to B §8.1 | Reload path with a forced encoding. |
| G5 | **Differential test against comrak** as a GitHub-dialect oracle (A P11) | Finds pulldown-cmark/GitHub differences before users do | Adds to B §13 | Dev-dependency only. |
| G6 | **Explicit WebView2 data folder and hardening list** (A §9.5, §12.3): autofill, password saving, built-in error page and DevTools off | Removes a disputed default (C12); closes browser features an editor does not need | Extends B `harden_webview` | Platform layer only. |
| G7 | **Panic isolation per document** (`catch_unwind` around each session command; A §2.1) | A serializer panic must not take down other windows | Adds to B §7.2 | Rust service layer. |
| G8 | **Run-time self-check of inline maps** (A §4.2): every verbatim atom's source slice must equal its text, else Tier A is disabled for that block | Turns a parser offset bug into lost precision instead of a wrong splice; B had this only as a debug assertion | Strengthens B §4.2 | Same data B already builds. |
| G9 | **F6 / Shift+F6 pane cycling** and **relative `.md` links open in a new window** (A §6.5, §9.5) | Keyboard reach (NF-5); expected behaviour | Adds to B §6.6, §9.3 | UI only. |

## 7. Rejected (from plan A)

| Piece | Reason |
|---|---|
| Rust-owned canonical text with per-batch `doc_apply`, shadow, phantoms, ≈ relation, ID minting | The ownership model itself; untested on the typing path; see verdict. |
| Single splice history in Rust | Needs Rust to see every edit. B's per-view histories are kept. |
| L0 inline splice with mark deltas and the "source pool" for split/join | More precise than F-5 requires and the most intricate part of A. B's Tier A plus guard is kept; only the empty-span rule (J2) is added. |
| Windowed re-parse with sentinel paragraph and footnote trailer, plus background audit | Exists only to make per-keystroke re-parsing affordable. B parses only at save, toggle and checkpoint. |
| Image key table (`mdimg/<doc>/<key>`) | Needs Rust's tree to list the document's images. |
| Sanitizing for display in Rust only | Adds an IPC round trip per HTML render under B's model (C8). |
| Hidden export webview | Unverified on an invisible controller (C5). Kept as the named fallback, shown visibly. |
| CSS `zoom` on the editor container | Riskier for editor coordinate math (C7). |
| Reference definitions absent from the formatted view | B's emitter writes what is in the document; an absent node would be a deleted block. |
| KaTeX 0.19.1 | Duplicate copy next to Mermaid's (C3). |
| Built-in PDF header/footer as first choice | Always prints date and time (C6). Kept as fallback. |
| Rust-side word count and outline in acks | No per-edit traffic exists to carry them. |

## 8. Judge's changes

| # | Change | Evidence |
|---|---|---|
| J1 | **Front matter is detected by MDEdit, not by the parser.** `ENABLE_YAML_STYLE_METADATA_BLOCKS` is not used. If the text starts with a `---` line and a later line is `---` or `...`, that range is the front-matter block and the parser runs on the remainder with an offset. | JE-1 c17: with the option on, `para`⏎⏎`---`⏎`title`⏎`---` yields `MetadataBlock` at bytes 6..19; CommonMark and GitHub read a thematic break and a Setext heading. Both plans' schemas allow front matter only as the first node. |
| J2 | **Tier A must not empty a marked span, and the guard must see empty inline containers.** Tier A is abandoned when a hunk removes all text of a link, emphasis, strong or strikethrough run. The converter records every `Start(Link/Emphasis/Strong/Strikethrough)` immediately followed by its `End` as an `empty_span` marker, which the guard treats as a mismatch. | JE-1 c14: `[](http://e)` and `[][r]` produce link events with no content; a mark-based tree drops them silently. |
| J3 | **A kept block keeps its own first-line indentation.** A lead is stored as `gap` (everything up to the block's first line) and `indent` (bytes on the first line before the block, after the container prefix). When the lead cannot be reused, only `gap` is replaced by the canonical separator; `indent` is written verbatim if the block is home. | JE-1 c02: children of a list item indented two columns deeper than the content column; the body's later lines keep that indentation. |
| J4 | **Network paths are remote images.** A source that resolves to `\\host\…`, `//host/…` or `file://host/…` is gated like `http(s)` (IMG-6), unless the document itself is on the same host and share. | Opening a UNC path makes Windows contact the host (SMB, with the user's credentials); that is network access a document could trigger. Assumed from standard Windows behaviour; test in P5. |
| J5 | **Nested alerts stay `alert` nodes, shown as plain quotes.** The node view uses callout styling only when the parent is the document; otherwise it renders a normal quote whose first line shows the literal marker (read from `Frame::Alert`). The Alert context menu is offered only at top level. | C4; JE-1 c13: pulldown-cmark returns `BlockQuote(Some(Note))` inside a list item and no event for the marker text. Keeping the node keeps parser and guard symmetric. |
| J6 | **Rows with missing cells are never spliced cell-wise.** If a row has fewer source cells than the table has columns, an edit in that row regenerates the row. | JE-1 c06: missing cells have range 71..71, after the row's newline. |
| J7 | **`link_defs` blocks render collapsed** ("Link definitions (n)"), expandable to the source editor, like front matter. | V-1: GitHub does not show definitions. |
| J8 | **Finer escalation.** New level 1 regenerates only the innermost mismatching block; headings are written ATX from level 1 on; the escaper also escapes a closing `#` run at the end of ATX heading text. Defensive escaping (now level 3) applies to the mismatching top-level block only. | Cases 3 and 9. |
| J9 | **Tail rule.** The original tail is reused whenever it contains only line endings and spaces, even if the last block is new. | Case 11. |
| J10 | **Dirty flag across views** is defined: each view has a saved reference when known, otherwise the pair (dirty at handover, document at handover). | Coverage audit, F-7. |
| J11 | **Checkpoint also on window blur** and before export/print, in addition to 3 s idle / 20 s maximum. | Shrinks the loss window of B's stated weakness at no cost. |
| J12 | **Prototype measures a 500 KB `.txt` with no blank lines** (one huge paragraph) as well as prose. | F-1 makes this a legal input; a single giant textblock is ProseMirror's worst case. |

## 9. Unverified assumptions the final design still rests on

1. ProseMirror renders a 500 KB document in WebView2 within F-10 (open < 2 s, typing < 50 ms), with spell check on. Nobody has run it in a real window.
2. The serializer (Tier A/R/B and the minimal escaper) passes the guard at the lowest level for ≥ 99 % of single-block edits. Design only.
3. No plugin or schema rule changes the ProseMirror document on load (else untouched blocks look edited).
4. WebView2 spell check: squiggles in CodeMirror's editable element; which Windows languages are used; "Add to dictionary" present in the native menu; the programmatic-focus bug B cites.
5. The native context menu can wait on a deferral for the page's item list and accept custom items next to the spelling items.
6. Alt and F10 can be handled for an HTML menu bar inside WebView2 (or through `AcceleratorKeyPressed`).
7. Printing: `@page` size and margins honoured by the print preview; CSS margin boxes reach `PrintToPdf` output; a long print overlay prints correctly.
8. Mermaid 12 runs under `script-src 'self'` without `unsafe-eval`. A lists this as unverified; B does not mention it. Not checked by me.
9. Inverse CSS `zoom` on the chrome lays out correctly under a WebView2 zoom factor.
10. DOCX math images through SVG `foreignObject`; fallback through the DevTools protocol.
11. Tauri `set_theme` darkens the title bar and WebView2's own menus (B: Verified; not re-checked by me).
12. Executable size 12–18 MB and cold start < 1.5 s; static CRT with this dependency set.
13. `ReplaceFileW` behaviour on network and cloud-synced folders.
14. UNC image access triggers network traffic (basis of J4) and the gate closes it.
15. pulldown-cmark is exact beyond the inputs tried by A, B and me; its dialect is close enough to GitHub's.
16. `prosemirror-tables` works with `inline*` cells.

## 10. Prototype list (in order)

| # | Experiment | Pass | On failure |
|---|---|---|---|
| P1 | **F-10 in a real window.** Bare Tauri window, ProseMirror with the minimal schema; load 500 KB prose, 500 KB tables/lists, and a 500 KB single-paragraph `.txt`; measure open time and typing latency (Event Timing p95), spell check on and off, with and without `content-visibility: auto`. | Open < 2 s; typing p95 < 50 ms on prose and tables. | Apply levers in order: `content-visibility`, lazy node views, spell check off above a size threshold. If still failing, lower the raw-view threshold and record F-10 as missed for that size. If the giant-paragraph case alone fails, open such files in raw view. |
| P2 | **Core spine from a CLI.** pulldown → tree + slices with J1/J3; `$keep` emission; Tier B for paragraphs, headings, lists; guard. Run identity, tiling and no-op reassembly on the CommonMark examples and 20 real documents; force Tier B and count guard failures. | Identity and tiling 100 %; forced-regeneration failures all explained. | A tiling failure demotes the region to `raw_block` (already designed). Many regeneration failures → fix serializer before building further; if unfixable for a construct, make that construct an opaque source block. |
| P3 | **Open → edit → save in the window**, with baseline and delta; contract test that the loaded document is `eq` after all plugins start. | Binary diff shows only the edit; unedited save is byte-identical; contract test green on the corpus. | Find and remove the mutating plugin or schema default; if a construct cannot round-trip through the schema, represent it as `raw_block`. |
| P4 | **Spell check, context menu, Alt key** in the same window: contenteditable and CodeMirror, two Windows languages, `ContextMenuRequested` with deferral and one custom item, Alt/F10 handling. | Squiggles in both editors; suggestions and custom item in one menu; Alt opens the HTML menu. | Squiggles missing in CodeMirror → find the cause in the prototype (plan A cites a report of a Chromium 152 regression); if it cannot be fixed from the page, SP-1 is met in formatted view only and that is reported to the product owner. Deferral fails → HTML context menu plus a "Spelling…" item that re-opens the native menu. Alt fails in JS → `AcceleratorKeyPressed`. |
| P5 | **Image protocol and network gate.** `mdimg` handler; a document referencing a UNC path and an `http` image; a packet capture or a local test server. | No outbound traffic until "Load remote images" is clicked. | Refuse UNC sources outright (placeholder) until allowed. |
| P6 | **Print and PDF** through the overlay: `@page` size/margins, margin boxes in PDF, 200-page document, WebView2 zoom at 200 %. | PDF has the right page size, margins, title and page numbers; output is unaffected by zoom. | Margin boxes missing → built-in header/footer (prints date). Overlay unreliable → visible export window (plan A's design). |
| P7 | **Mermaid under the strict CSP**; bundle size with all chunks; cold start. | Diagram renders with no CSP violation; exe < 30 MB; cold start < 1.5 s. | CSP violation → render diagrams in a second, capability-less webview with a looser policy that returns SVG text, which is sanitized before use. Size → drop ELK and rarely used diagram chunks. |
| P8 | **Zoom**: WebView2 factor 50–400 % with inverse CSS zoom on menu bar, toolbar, dialogs. | Chrome stays the same size and usable. | Let the chrome scale with the page. |
| P9 | **Handover and undo** (after the emitter exists): toggle with caret and scroll probes at 500 KB; cross-view undo scenarios of JE-2 in the real editors. | Caret on the same word; scroll within one line; undo sequences end on the original bytes. | Caret mapping falls back to block-level (start of the same block). |

P1–P5 and P7 form milestone 1 of the build plan. P6 and P8 are short and can run in parallel with milestone 2. P9 belongs to milestone 4.

## Judge's experiments

Scratch directory: `C:\Users\<user>\AppData\Local\Temp\claude\<id>\<session>\scratchpad\judge`.

- **JE-1** (`pd/`, Rust 1.84.1, pulldown-cmark 0.13.6, release build, options: tables, footnotes, strikethrough, task lists, YAML metadata, math, GFM). Dumped every event with its byte range for 17 case files (`cases/c01…c19.md`). Results used above: text ranges exclude container prefixes; soft break = line ending only; hard break = spaces + line ending; entity and escape are separate non-verbatim events; `\|` in cells splits text exactly, in code spans gives a non-borrowed string; missing cells are zero-width at the table end; duplicate definitions are unreported; container ranges include trailing blank lines; undefined footnote references are plain text; extended autolinks are not parsed; alerts are reported when nested, without marker text; empty links produce events with no content; metadata blocks are recognised mid-document.
- **JE-2** (`pm/t.cjs`, Node 24, the ProseMirror packages already present in plan B's scratch folder, my own schema and `BatchAttrStep`). 3,000 blocks. After one keystroke 2,999 top-level nodes are the same objects; after undo the document is `eq` to the original and every block is pristine; a split yields two nodes with one `sid`, both non-pristine; a history step made of `BatchAttrStep` + replace is undone to a document `eq` to the earlier one including old `sid`s; a non-undoable `BatchAttrStep` followed by two undos gives the right text.
- **Web checks**: npm registry (mermaid 12.3.0 dependencies), Tauri WebDriver page, Chrome print-margins article, GitHub basic-syntax page (alerts), crates.io (tauri 2.12.5, MSRV 1.90), docs.rs `WebviewWindowBuilder`, Microsoft Learn `ICoreWebView2PrintSettings`.
