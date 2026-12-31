# MDEdit — Architecture

**Revision 2026-11-12 (v1.2 alignment).** Brought in line with requirements Draft v0.5 and the test contract v1.2 (`3-tests/TEST-CONTRACT.md`), which is binding for behaviour; where the two ever disagree, the contract wins and this document is to be corrected. Every changed place is marked "(v1.2 alignment, 2026-11-12)". Changed: front-matter, alert and lone-`<img>` rules on open, and a nested `[!NOTE]` read as an ordinary quote with literal, editable text (§4.1, §4.8, §6.4; B14–B16); tail rule for new and empty documents (§4.4; B7, B8); new step 2b "neighbour repairs" for B2's "meaning wins", and the escalation scope limited to the differing top-level blocks (§4.4; B2); the fidelity-warning list (§4.4; B6); no re-padding of aligned tables on cell edits (§4.5; B4); fences lengthened in place and other unholdable source content (§4.5, §4.8, §6.4; B18); escaping of `$`, e-mail addresses and cells ending in a backslash (§4.5; B13); `&nbsp;` for every no-break space written (§4.5; B5); fixed style details and ordered-list numbering (§4.6, §4.8; B3, B10); deleted reference definitions and footnote numbering (§4.8; B12, B17); line endings of unchanged and split lines inside rewritten blocks, files with no line ending, new documents (§4.9, §8.2; B7, B8); one undo entry per step (§5.4; B20); line breaks in headings (§6.2, §6.3; B6); `<img>` title and kept attributes (§6.3, §9.2; B16); autolink text edits (§6.3); math editing (§6.4); Clear Formatting, the Code block style and editing semantics (§6.6); Find/Replace (§6.8); UTF-16 detection thresholds, BOM on Save As and after "switch to UTF-8", lossy confirmation only for changed content (§8.1; B9); "content back to the original" (§4.3; B1); the 2 MiB threshold (§8.8; B19); the contract suite in the testing strategy (§13); requirement coverage for CM-, GFM- and CMD- IDs (§14); risks (§15).

Date: 2026-11-11, revised 2026-11-12. Specification: `1-requirements/REQUIREMENTS.md` (Draft v0.5) and the test contract `3-tests/TEST-CONTRACT.md` (v1.2; "B1"–"B21" below are its decided behaviours). This document is complete in itself as a design; the contract fixes the observable behaviour.

Evidence marks: **Verified** = checked against the cited source on 2026-11-11 by the design's authors; **Verified (J)** = also checked by the reviewing judge, online or by experiment; **Measured** = result of a throwaway experiment (listed in §18); **Assumed** = not checked, carried as a risk in §15 with its test. Byte offsets are offsets into the decoded UTF-8 text.

## 1. Summary

- The live document is the state of the active editor in the webview: ProseMirror (formatted view) or CodeMirror 6 (raw view).
- Rust holds no live model. It keeps immutable *generations*: the source text of a parse, byte slices per block, an inline source map.
- Each ProseMirror block carries a `sid` hint naming its slice. A block is *pristine* if it equals the node parsed for that `sid`.
- Save: pristine blocks are copied byte for byte; an unedited document is written as the original file bytes.
- A changed block is spliced (only the changed characters are replaced in its source) or, failing that, regenerated with style hints.
- Every output is re-parsed and compared with the document before use (the *guard*); a mismatch escalates only the affected blocks.
- A view toggle goes through Rust (serialize or parse). Each view keeps its own undo history and sees the other view's edits as one undo step.
- Nothing crosses to Rust per keystroke. A recovery checkpoint goes out 3 s after typing stops, 20 s at the latest, and on window blur.
- Parser: pulldown-cmark. Menu bar: HTML in the webview. Context menu: native WebView2 (the only place spelling suggestions appear).

**Three main bets**
- **Bet 1:** untouched ProseMirror nodes stay the same objects through edits and come back `eq` after undo, so change detection is a cheap scan. *Measured, and reproduced independently (§18, E3 and JE-2).*
- **Bet 2:** pulldown-cmark's byte ranges are exact and the parser is fast enough to re-parse on every save. *Measured: 652 of 652 CommonMark examples tile; 25–55 ms per 500 KB; known quirks listed in §4.1.*
- **Bet 3:** ProseMirror in WebView2 carries a 500 KB document within F-10. *Assumed; the first prototype measures it.*

Stated weakness: the only live copy is in the renderer process. If it dies, edits since the last checkpoint (normally 3 s, at most 20 s) are lost.

## 2. Architecture overview

### 2.1 Processes

One `mdedit.exe` process hosts the Rust core and all windows. Each document has its own top-level window with one WebView2 webview (F-2). A second launch is forwarded to the running process by the single-instance plugin, which opens a new window. WebView2 adds its own browser, GPU and renderer processes; they share one user-data folder under `%LOCALAPPDATA%\MDEdit\WebView2`.

```
+----------------------------------- mdedit.exe (Rust, Tauri 2) ------------------------------------+
|  AppState                                                                                          |
|   ├─ settings: Settings (settings.json)        ├─ recent: RecentFiles                              |
|   ├─ platform: Box<dyn Platform>  (Windows: registry, jump list, print, context-menu bridge)       |
|   └─ sessions: HashMap<SessionId, DocSession>                                                      |
|                                                                                                    |
|  DocSession (one per window)                 mdedit-core (pure library, no OS or Tauri types)      |
|   ├─ FileBinding  (path, disk stamp, bytes)   ├─ text     decode / encode / line endings           |
|   ├─ EncodingSpec, EolInfo                    ├─ parse    pulldown-cmark events -> Doc + slices    |
|   ├─ SliceArena   (immutable generations)     ├─ arena    generations, slice entries, inline maps  |
|   ├─ Watcher      (external changes)          ├─ emit     keep / splice / re-prefix / regenerate   |
|   ├─ Recovery     (checkpoint file)           ├─ guard    re-parse and compare, escalation         |
|   └─ ImagePolicy  (remote allowed?)           ├─ posmap   caret mapping between views              |
|                                               └─ export   HTML, DOCX                               |
|        ▲  commands (invoke)     │ events (emit)        ▲ custom protocol  http://mdimg.localhost/  |
+--------│------------------------│----------------------│-------------------------------------------+
         │                        ▼                      │
+--------│--------------- WebView2 webview (TypeScript, one per window) ----------------------------+
|  Shell (Svelte 5): MenuBar · Toolbar · StatusBar · FindBar · Dialogs · InfoBars                    |
|  DocController  ── owns ──►  ActiveModel = "pm" | "cm"                                             |
|   ├─ FormattedView: ProseMirror EditorView      <- canonical in formatted view                     |
|   │     schema, sid attrs, Baseline (sid -> original Node), node views (math, diagram, image ...)  |
|   ├─ RawView: CodeMirror 6 EditorView           <- canonical in raw view                           |
|   │     eolMarks (per-line original line ending)                                                   |
|   ├─ Sync: handover between views, probes for caret and scroll                                     |
|   ├─ Checkpointer: dirty flag, recovery timer                                                      |
|   └─ RenderService: KaTeX, Mermaid, code highlighting, PNG rasterizer (also used by export)        |
+----------------------------------------------------------------------------------------------------+
```

### 2.2 Who owns what

| Thing | Owner | Notes |
|---|---|---|
| Live document content | Webview: ProseMirror state or CodeMirror state | Never duplicated in Rust while the user types. |
| Undo history | Webview: one history per view | §5.4. |
| Selection, scroll, zoom, formatting state for the UI | Webview | UI-5 needs no IPC. |
| Original bytes, encoding, line-ending statistics | Rust `DocSession` | Set at load, updated at save. |
| Source text of each parse and the slice table | Rust `SliceArena` | Immutable; addressed by `sid`. |
| "Is this block unchanged?" | Webview (`Node.eq` against the baseline node) | Rust re-checks placement, §4.4. |
| "What text does this document serialize to?" | Rust `emit` + `guard` | The webview never writes Markdown. |
| File system, registry, clipboard formats, network (remote images) | Rust | The webview has no file or network capability (NF-3). |
| Rendering of math, diagrams and code colours | Webview `RenderService` | KaTeX and Mermaid are JavaScript; Rust asks for fragments during export. |
| Settings, recent files, window geometry | Rust | The webview holds a read-only copy and receives change events. |

### 2.3 Data flow

```
open:    bytes --decode--> text --pulldown--> Generation{text, slices, Doc} --JSON--> ProseMirror doc (+ Baseline)
type:    ProseMirror transactions only (no IPC)
save:    ProseMirror doc --delta (pristine subtrees as {$keep: sid})--> emit --> text' --guard--> encode --> atomic write
toggle:  delta --> emit --> text' --> CodeMirror          and back:  text'' --> parse --> new Generation --> diff transaction
```

Each Rust command for a session runs inside `catch_unwind`: a panic in the serializer fails that one command with an error bar in that window and leaves other windows alive.

## 3. Document model and source of truth

### 3.1 Where the canonical document lives

| Situation | Canonical document | Other representation |
|---|---|---|
| Formatted view active | `pmView.state.doc` | CodeMirror state is a stale cache, tagged with the ProseMirror doc it was synced from. |
| Raw view active | `cmView.state.doc` plus the `eolMarks` field | ProseMirror state is a stale cache, tagged with the CodeMirror doc it was synced from. |
| File above 2 MB (F-10) | CodeMirror only | ProseMirror is not created until the user asks for formatted view. |

`DocController.active` names the canonical side. Every operation that needs the document (save, recovery checkpoint, export, print, view toggle, copy) calls `DocController.snapshot()`, which returns `{kind:"delta", delta}` (formatted) or `{kind:"text", text, eolExceptions}` (raw). Rust accepts both in every such command, so no operation needs the hidden view to be up to date.

Rust holds no mutable document. It holds snapshots it produced itself: generations. A generation never changes after creation, so it cannot drift from the editor; it can only become unreferenced.

### 3.2 Rust data structures (`mdedit-core`)

```rust
pub type GenId = u32;
/// sid = (gen << 22) | index.  Fits a JS double; unique for the whole session.
#[derive(Copy, Clone, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub struct Sid(pub u64);

pub struct SliceArena {
    gens: VecDeque<Arc<Generation>>,      // newest last; evicted oldest-first when total text > 32 MB (min. 4 kept)
}

pub struct Generation {
    pub id: GenId,
    pub text: Arc<str>,                   // decoded source, original line endings, no BOM
    pub entries: Vec<SliceEntry>,         // index = sid & 0x3F_FFFF; entries[0] is the document root
    pub doc: DocNode,                     // the parsed tree exactly as it was sent to the webview
    pub defs: RefDefTable,                // normalized label -> (href, title, defining sid)
    pub style: StyleProfile,              // §4.6
    pub eol: EolStats,                    // counts of LF, CRLF, CR; dominant
    pub tail: Range<u32>,                 // bytes after the last block
}

pub struct SliceEntry {
    pub kind: BlockKind,
    pub parent: Option<u32>,              // entry index of the original parent block
    pub prev: Option<u32>,                // original previous sibling
    pub gap: Range<u32>,                  // lead, part 1: from prev sibling's end (or parent's body start)
                                          //   to the start of the line on which this block begins
    pub line_prefix: Range<u32>,          // lead, part 2: bytes on that line before the block's first byte
                                          //   (container prefixes, own indentation, or the parent's opening marker)
    pub body: Range<u32>,                 // own bytes: first byte .. end of last line, final line ending excluded
    pub is_first: bool, pub is_last: bool,// original first / last child of its parent
    pub frame: Frame,
    pub map: SourceMap,                   // Inline(InlineMap) | Lines(LineMap) | Cells(Vec<CellMap>) | None
    pub node: NodePath,                   // where this block sits in `Generation::doc`
}

pub enum Frame {
    None,
    ListItem { marker: Range<u32>, task: Option<Range<u32>>, content_col: u8 },  // "- ", "[ ]"
    Quote,                                                                       // prefixes live in leads/bodies
    Alert { tag: Range<u32> },                                                   // the bytes "[!NOTE]"
    FootnoteDef { label: Range<u32> },
    Table { delim_row: Range<u32>, col_widths: Vec<u16>, outer_pipes: bool, aligned: bool },
    TableRow { source_cells: u16 },                                              // cells actually present in the source
    Fence { open: Range<u32>, close: Option<Range<u32>>, indent: u8 },           // code, ```math, ```mermaid, $$
    Heading { setext_underline: Option<Range<u32>>, atx_closing: Option<Range<u32>> },
}

/// One entry per inline leaf, in document order. Built from pulldown-cmark events.
pub struct InlineMap { pub atoms: Vec<Atom>, pub exact: bool }   // exact == false disables Tier A (§4.2)
pub struct Atom {
    pub kind: AtomKind,                   // Text | SoftBreak | HardBreak | Code | Image | Math | FootnoteRef | Html
    pub text: SmolStr,                    // decoded text (one event's worth)
    pub marks: MarkSetId,                 // interned set of semantic marks (hints excluded; links by label if resolvable)
    pub src: Range<u32>,                  // bytes that produce this atom, incl. a leading backslash or a whole entity
    pub verbatim: bool,                   // true when the source slice == decoded text (no escape, no entity)
}
pub struct LineMap { pub lines: Vec<LineSpan> }       // per content line: prefix range, content range, eol range
```

`DocNode` is the Rust mirror of ProseMirror's JSON document: `{ type, attrs, content, marks, text }` as a typed enum (`Block`, `Inline`, `Mark`). It is defined once in Rust; the TypeScript types are generated from it with `ts-rs`, and a contract test loads every corpus document's JSON into the real ProseMirror schema (§13.3).

"Lead" below means `gap` followed by `line_prefix`.

*(fix round, 2026-11-15; whole-codebase review DC6)* **Sid index checked.** `Sid::new` panics beyond 2^22 blocks instead of spilling the index into the generation bits; the parser gives a block beyond that index no sid (`Sid::try_new`), so it is written from its content and never names a block of another generation. Unreachable within the 2 MB formatted limit; the check makes it impossible.

### 3.3 Webview data structures

```ts
class Baseline {                                      // one per window
  private nodes = new Map<number, PMNode>();          // sid -> the node as parsed (or as rebound after a save)
  register(doc: PMNode): void                         // walks sid-bearing nodes
  isPristine(n: PMNode): boolean {                    // identity first, structural equality second
    const b = n.attrs.sid == null ? undefined : this.nodes.get(n.attrs.sid);
    return b !== undefined && (b === n || b.eq(n));
  }
  dropGenerations(gens: number[]): void               // called when Rust reports evictions
}

interface DocController {
  active: "pm" | "cm";
  pm?: EditorView;  cm?: CMEditorView;
  baseline: Baseline;
  savedPm?: PMNode;  savedCm?: Text;                  // clean references for the dirty flag (§8.7)
  cmDocAtSync?: Text;  pmDocAtSync?: PMNode;          // stale-cache test for the hidden view
}
```

### 3.4 How raw text, parsed tree and editor state relate

```
file bytes ──decode──► Generation.text ──────────────────────────────┐ (immutable, byte spans)
                            │ front-matter cut + pulldown-cmark       │
                            ▼                                         │
                     Generation.doc (DocNode tree) ◄── entries[i].node; entries[i].gap/line_prefix/body point into text
                            │ serde_json
                            ▼
                     ProseMirror doc (nodes carry attrs.sid = (gen<<22)|i)  ── Baseline maps sid -> this node
                            │ user edits (persistent data structure: untouched nodes stay the same objects)
                            ▼
                     current ProseMirror doc ──delta──► emit ──► text'  (pristine nodes -> text[body], others generated)
```

Four properties make this safe:

1. **`sid` is a hint, not an identity claim.** A block is treated as unchanged only if the node is structurally equal to the baseline node for that `sid`. Duplicated `sid`s (after a paragraph split or a copy–paste), stale `sid`s (after undo across generations) and foreign `sid`s (paste from another window) cannot cause wrong output: either the content really is the same, in which case the original source is correct, or the comparison fails and the block is serialized from the model. *Measured and Verified (J): a split leaves two nodes with one `sid`, both seen as changed.*
2. **Generations are immutable and retained.** Undo can bring back a node from an older generation; its slice is still there. If the generation was evicted, the `sid` is unknown and the block is regenerated.
3. **Position is checked separately from content.** Rust uses a pristine block's bytes verbatim only if the block still sits under its original parent (§4.4); otherwise the container prefixes inside those bytes would be wrong.
4. **The output is a function of (generation, current document) only.** It does not depend on the sequence of edits that led there, so it can be tested exhaustively from a command-line tool.

*(fix round, 2026-11-15; whole-codebase review DC3)* **Evicted generations stay resolvable.** Property 2 as first built did not hold after eviction: the first raw view sent `$keep` of the loaded root and got `""`, and an undo past the eviction (the webview forgets evicted sids and sends whole nodes) was emitted without a base generation, in the default style. Now an evicted generation leaves the arena's *hot* list (and the webview's baseline, as before) but keeps its text: as its difference from the next newer generation (common prefix and suffix, the middle bytes), the generation the document was opened with whole. When a request names it (a `$keep` or a node's sid), `SliceArena::ensure` parses it again with the same id, which gives the same entries and sids; `ensure` runs at the start of every emission. **Memory bound:** hot generations as before (texts up to 32 MB, at least 4 kept, plus their trees); the generations parsed again for the last request (usually one); the cold texts, at most 64 MB in all (the opened text included; for ordinary edits a difference is a few bytes, so this is many thousands of saves). Only beyond 64 MB is the oldest difference dropped for good; a request that still names it is refused (the command fails, nothing is written, the document stays dirty) rather than emitted as `""` or restyled. Tests: `crates/mdedit-core/tests/review_fixes.rs` (the verifier's 40 saves of 1 MB, ignored in debug runs, and the same at a small scale).

*(fix round, part 3, 2026-11-15; review R2-6)* **Cheap rebuilds, every entry counted.** Rebuilding a cold text applied every newer difference in turn (each a copy of the whole text), an empty difference counted 0 bytes, and the generations parsed again counted against no limit. Now every 16th cold text is kept whole and a rebuild starts from the nearest whole text, so it applies at most 16 differences; every cold entry counts 64 bytes beyond its own; at most 4096 cold entries are kept (the oldest go first, never the opened text); and one request may have at most 8 generations, 32 MB of text, parsed again. Beyond these caps the request is refused as before (the command fails, nothing is written), never emitted as `""`. Generations parsed again go once a request no longer names them. **Memory bound, adjusted:** the cold texts include one whole text per 16 entries, within the same 64 MB.

*(fix round, 2026-11-15; whole-codebase review F-1, part-1 report §6)* **A node equal to its parsed node is a keep.** The walker writes a node in place that equals its parsed node exactly like a `$keep` of it (verbatim bytes). Before, such a block went through Tier A, which re-parses the top-level block on its own; a footnote definition indented under another one, whose continuation line looks like a third definition (`[^a0]: x` / `    [^a1]: x` / `        [^a2]: x`), was then rewritten (`    \[^a2]: x`). Whole nodes are what the webview sends for forgotten generations (above), so this mattered after DC3.

## 4. Round-trip design (F-5, F-6, MD-5)

### 4.1 Parser and its known behaviour

**Decision: `pulldown-cmark` 0.13.x** (Verified: 0.13.6, 2026-10-30, MIT, MSRV 1.71.1), used through `Parser::new_ext(..).into_offset_iter()` with the options `ENABLE_TABLES`, `ENABLE_FOOTNOTES`, `ENABLE_STRIKETHROUGH`, `ENABLE_TASKLISTS`, `ENABLE_MATH`, `ENABLE_GFM` (alerts). **`ENABLE_YAML_STYLE_METADATA_BLOCKS` is not used** (see below).

Why this parser: text events are borrowed slices of the source, so byte ranges are exact by construction; it is 4–5 times faster than comrak (Measured: 19–24 ms against 91–126 ms for 500 KB of prose; markdown-rs needs 1.6–2.6 s); it reports reference definitions with spans and the link type (inline, reference, collapsed, shortcut, autolink, e-mail). All 652 CommonMark examples give ordered, nested block ranges (Measured).

Behaviour the converter must handle (each Measured; those marked (J) were reproduced by the judge's experiment JE-1):

| Behaviour | Handling in `parse` |
|---|---|
| Text ranges exclude container prefixes; a soft break's range is the line ending only; a hard break's range covers the trailing spaces (or backslash) and the line ending (J) | Atoms take these ranges as they are. |
| An entity is one text event whose range is the whole entity; a backslash escape appears as a one-byte gap before the next text event (J) | The atom's `src` includes the backslash; `verbatim = false` for both. |
| Container ranges include trailing blank lines; a fenced block's range stops before its last line ending; a nested block's range may start with its own indentation (J) | Container extents are computed from their children and markers; leaf bodies are trimmed of trailing line endings. |
| A tight list item has no `Paragraph` event | The converter creates the paragraph from the item's inline events. |
| GFM extended autolinks (`www.…`, bare URLs, e-mail) are not parsed (J) | Own pass over text atoms implementing the GFM autolink rules (`autolink.rs`). |
| A collapsed link `[x][]` ends before the `[]` | Range extended when the source has `[]`. |
| Dollar-backtick math arrives as `InlineMath` whose content keeps the backticks (J) | Backticks stripped; `form: "code"`. |
| Block `$$` math is a paragraph holding one `DisplayMath` (J) | Converted to `math_block`. |
| Duplicate reference definitions appear neither as blocks nor in `reference_definitions()` (J) | Caught by the lead check of §4.2 and kept as `raw_block`. |
| An undefined footnote reference is plain text (J) | Nothing to do; the guard treats a dangling reference as its literal text. |
| A table row with fewer cells than columns yields the missing cells with zero-width ranges at the table's end, outside the row (J) | `Frame::TableRow.source_cells` records the real count; such rows are never spliced cell by cell (§4.5). |
| In a table, `\|` splits the text exactly; inside a code span it yields a non-borrowed string (J) | Text atoms as usual; the code atom is non-verbatim. |
| Alerts are reported at any nesting depth, and the `[!NOTE]` line produces no event (J) | Marker located in the first line of the quote; nested alerts handled per §4.8. |
| An empty link or emphasis (`[](url)`, `[][r]`) produces a start and an end event with nothing between (J) | Recorded as an `empty_span` inline marker so that the guard can see it (§4.7). |
| With the YAML metadata option on, a `---` … `---` pair is taken as a metadata block **anywhere** after a blank line, where CommonMark and GitHub read a thematic break and a Setext heading (J) | The option stays off. Front matter is cut by MDEdit itself: |

**Front matter rule.** If the text begins (byte 0) with a line that is exactly `---` and some later line is exactly `---` or `...`, the bytes from 0 to the end of that closing line are the `front_matter` block. pulldown-cmark parses the rest of the text; all its ranges are shifted by the cut length. Otherwise the document has no front matter. *(v1.2 alignment, 2026-11-12; B14)* Byte 0 is the start of the decoded text, so front matter after a BOM counts; "exactly" means nothing else on the line, not even trailing spaces or tabs (the line ending is not part of the line), so `--- ` opens nothing; the closing line may directly follow the opening one (empty front matter).

**Alert rule.** *(v1.2 alignment, 2026-11-12; B15)* The converter decides alerts itself from the quote's first line instead of trusting the parser's flag: a top-level quote is an alert when its first line, after `>` and an optional space, is exactly `[!TYPE]` for one of the five types, compared without regard to case (`[!note]`, `>[!NOTE]` are alerts); a first line with text after the marker (`> [!NOTE] Read this`) makes an ordinary quote whose first line is that literal text. A quote the parser flagged against this rule is demoted, one it did not flag is promoted; the guard uses the same converter, so both sides agree. Alerts exist at the top level only: a nested `> [!NOTE]` (inside a quote, list item or footnote) is an ordinary `blockquote` whose first line is the literal text `[!NOTE]`. When a flagged quote is demoted, the converter turns the marker line's source bytes, for which the parser reported no event, into an ordinary verbatim text atom followed by a soft break, so the marker is visible, editable text (contract §5.1). *Design change:* a nested alert used to stay an `alert` node drawn as a quote, with the marker in its lead and not editable as text; the contract makes it an ordinary quote with that literal text.

**Lone `<img>` rule.** *(v1.2 alignment, 2026-11-12; B16)* An HTML block that consists only of one `<img>` tag carrying `src`, `alt`, `width` and optionally `title`, and no other attribute, is converted to a `paragraph` holding one `image{form:"html"}`, not to an `html_block`. This is how MDEdit's own output for an image with a width alone in a paragraph reads back, so it stays editable as an image (IMG-5). Its bytes are the block's body as usual and are written verbatim while it is pristine; the guard applies the same rule, so emitting such a paragraph matches.

**Self-check at run time.** After building an `InlineMap`, the converter checks that every verbatim atom's source slice equals its text. If not, `exact = false` for that block: Tier A is disabled there and the block is regenerated when edited. A parser offset defect therefore costs precision, never correctness.

**Nesting limit.** *(security fix round, 2026-11-15; whole-codebase review VA-1)* The converter builds at most 32 nested container nodes (`parse::tree::MAX_CONTAINER_DEPTH`): a quote, an alert, a footnote definition, a list and a list item count one each, so lists nest 16 levels and quotes 32. A container that would go deeper becomes one opaque `raw_block` holding its source; it is shown as source and its bytes are saved unchanged. Before, a few hundred nested `>` or `- ` (a 500-byte file) overflowed the stack in the converter, the extents, serde, `Drop` and the emitter, which aborts the whole process, and about 60 levels already exceeded serde_json's 128-level limit on the IPC. With the limit every recursive walk on the Rust side is bounded and a document's JSON stays under 90 levels. Deltas the page sends back are limited by serde_json's 128 levels (about 60 nodes), which the walkers handle on a 2 MB stack (`crates/mdedit-core/tests/nesting.rs`).

### 4.2 Terms

- **Block**: every node that carries a `sid`: `paragraph`, `heading`, `code_block`, `math_block`, `diagram`, `html_block`, `horizontal_rule`, `table`, `table_row`, `blockquote`, `alert`, `bullet_list`, `ordered_list`, `list_item`, `footnote_def`, `front_matter`, `link_defs`, `raw_block`. Blocks nest. *Leaf blocks* hold inline content or source text; *container blocks* hold blocks.
- **Body** of a block: its bytes from its first byte to the end of its last line, without that line's ending. For a nested block the body contains the container prefixes of its continuation lines (`> `, list indentation) exactly as written, including lazy lines that have none.
- **Lead** of a block: the bytes between the end of its previous sibling (or the start of its parent's body) and its own first byte. It is stored in two parts. The **gap** runs to the start of the line on which the block begins: line endings, blank lines, prefix-only lines. The **line prefix** is what precedes the block on its first line: container prefixes, the block's own indentation, and — for the first child of a container — the container's opening marker (`> `, `- [ ] `, `[^1]: `). A table's delimiter row is kept in the frame.
- **Tail** of the document: the bytes after the last block (normally the final line ending and any trailing blank lines).
- **Tiling identity.** For every container: body = lead(c1) + body(c1) + lead(c2) + body(c2) + … (+ tail for the document). The parser builds entries so that this holds, and checks it on every parse in release builds too.
- **Leads must be trivia.** Apart from an opening marker, a lead may contain only whitespace and `>` characters. Any other bytes are source the parser did not report as a block. Runs of reference definitions become `link_defs` blocks; anything else (for example a duplicate definition) becomes a `raw_block`. Both are opaque and preserved byte for byte. Nothing in the file can fall outside a block. If the identity cannot be established for some region, the smallest enclosing top-level region is demoted to one `raw_block`: a parser defect then costs the rendering of that region, never bytes.

### 4.3 Unedited save is byte-identical

The webview builds a delta (§4.4 step 1). If its root is `$keep`, the output text is `generation.text`. The save path writes `FileBinding.original_bytes` unchanged whenever the output text equals the text those bytes decoded to and the target encoding is the original one. An unedited save therefore never passes through the encoder or the serializer. In raw view the same holds: the text assembled from CodeMirror's lines and `eolMarks` equals the loaded text. A document that is not dirty is not written at all by Save. *(v1.2 alignment, 2026-11-12; B1)* The test is content equality, not the edit history: content that is back to the original by any means — an undo, an inverse edit made by hand, a key that changed nothing — emits `$keep` (the nodes are `eq` to their baseline, §3.3) or the same text, so the original bytes are written even if the document is marked dirty. A Save of a clean document returns `saved` and leaves the file, which holds the original bytes, untouched.

### 4.4 Saving: the algorithm

**Step 1 — the webview builds a delta.**

```ts
type Delta =
  | { type: "$keep"; sid: number }                                   // pristine subtree
  | { type: string; attrs?: object; marks?: object[]; text?: string; content?: Delta[] };   // ProseMirror JSON

function toDelta(n: PMNode): Delta {
  if (n.isText) return n.toJSON();
  if (baseline.isPristine(n)) return { type: "$keep", sid: n.attrs.sid };
  return { type: n.type.name, attrs: n.attrs, marks: n.marks.map(m => m.toJSON()), content: n.content.content.map(toDelta) };
}
```

Cost: one pass over the changed spine of the tree; untouched subtrees are cut off by an identity test (Measured: 3.5 ms for 8,000 blocks with one edited block).

**Step 2 — Rust emits text from the delta.**

```
emit_children(parent, kids, ctx):                 # ctx: { prefix: continuation prefix, parent_home: bool }
  prev = none
  for kid in kids:
    e    = entry(kid.sid)                         # may be none (new node, unknown or evicted sid)
    home = e exists and ctx.parent_home and e.parent == parent.sid
    # --- separator ---
    if home and e.prev == sid(prev) and lead_is_safe(e, prev, kid):
        write(patch_frame(parent, text[e.gap] + text[e.line_prefix]))      # verbatim lead
    else if home and not e.is_first and prev exists:
        write(canonical_gap(parent, prev, kid, ctx.prefix))                # line endings and blank line only
        write(text[e.line_prefix])                                         # the block's own first-line prefix, verbatim
    else:
        write(canonical_separator(parent, prev, kid, ctx.prefix))          # gap + canonical prefix or marker
    # --- body ---
    case kid of
      $keep,  home              -> write(text[e.body])                        # untouched, in place
      $keep,  not home          -> reprefix(e, ctx)  or  regenerate(e.node, ctx)   # moved: Tier R, else Tier B
      leaf node, home           -> splice(e, kid)    or  regenerate(kid, ctx)       # Tier A, else Tier B
      container node, home      -> emit_children(kid, kid.content, {prefix: ctx.prefix + own_prefix(e), parent_home: true})
      any node, not home / new  -> regenerate(kid, ctx)                             # Tier B, children handled recursively
    prev = kid
  document tail (root only):
      new document (never saved)                            -> one dominant line ending (CRLF)        # v1.2 alignment, 2026-11-12 (B7)
      last kid is the original last block and is home      -> original tail
      original tail is only line endings and spaces         -> original tail   (an empty file: no ending, B8)
      otherwise                                             -> one line ending if the source ended with one
```

- `home` is the in-place test. The root is home by definition. A block is home only if all its ancestors are home, so a paragraph inside a list item that was indented one level deeper is *not* home and its bytes (which contain the old indentation) are not reused verbatim.
- `lead_is_safe` permits the verbatim lead when the gap contains a blank line, or when both neighbours kept their block kind. This stops, for example, a heading turned into a paragraph from fusing with a paragraph that followed it without a blank line. Anything this rule misses is caught by the guard.
- The middle branch exists because a block's later lines (inside `body`) keep whatever indentation the author used. If a sibling is inserted or removed before a kept block, only the blank-line part of its lead is rewritten; its first line keeps the same prefix as its other lines. Without this, a nested list or fenced block indented deeper than the canonical column would change structure (Measured, JE-1 case c02).
- `patch_frame` applies the container's own changes to the first child's lead: a task checkbox (`[ ]` ↔ `[x]`, inserted or removed), an alert type token. If the first child is not home, the marker is written from `Frame` (original marker bytes) or, for new containers, from the style profile.
- `canonical_gap`: line ending + blank line (prefix with trailing spaces removed, e.g. `>`) between blocks; a single line ending between items of a tight list and between a tight item's paragraph and its nested list. `canonical_separator` is `canonical_gap` followed by the canonical continuation prefix (or the container's marker for a first child).
- *(v1.2 alignment, 2026-11-12; B7)* After a split (Enter), two or more consecutive siblings carry one `sid`. Only the first copy is at the original place: the test `e.prev == sid(prev)` fails when `prev` shares its `sid` with an earlier sibling, so the lead after the last copy goes through the middle branch. The ending of the split line thereby stays with the first part, and the line-ending pass of §4.9 gives the other lines their endings.

**Step 2b — neighbour repairs (B2, "meaning wins").** *(v1.2 alignment, 2026-11-12)* Keeping every byte of an untouched neighbour can change what it means. The walker detects the four known cases while it writes siblings and makes the smallest change to the neighbour; the neighbour's lines then count as part of the edited range:

| Situation in the output | Repair |
|---|---|
| Two lists of the same type become adjacent (only blank lines between) and would merge | The later list's markers are switched: each of its items' marker bytes is patched in its lead (`-` → `*`, `*` or `+` → `-`; `.` ↔ `)`), B11. Every other byte of that list is kept; the marker width does not change, so content columns stay. |
| An indented code block follows a list and would become list content | That code block is written as a fenced block (B10 fence style); its content lines keep their content and, through §4.9, their endings. |
| A block is written after a fenced block that was never closed (`Frame::Fence.close == None`) | A closing fence (the opening fence's character, length and indentation) is written after the code. |
| The first line of the output would be exactly `---` from a thematic break while a later line is exactly `---` or `...` (B14) | That rule is written in another spelling: `***` (or `___` if the document's own rule text is `***`). This covers an inserted first rule and a rule that becomes first after a deletion. |

*Design change:* these repairs used to be left to the guard, whose escalation regenerated the whole later list (level 1) or, when the mismatch reached the root, every top-level block; the contract allows only the smallest change to the neighbour (B2), so they are now explicit. Any other loss of meaning is still caught by the guard (step 3); if no change to the neighbour keeps its meaning, the closest text is saved with a fidelity warning (B6 (c)).

**Step 3 — the guard.** Rust parses the output with the same front-matter rule, parser and options, and compares the result with the expected tree: the delta with every `$keep` replaced by that generation's parsed subtree. Comparison is semantic (§4.7). If the trees match, the text is accepted. If not, emission is repeated with the mismatching part escalated:

| Level | Scope | Meaning |
|---|---|---|
| 0 | — | Normal: keep, Tier A, Tier R, Tier B. |
| 1 | The innermost block whose subtree mismatches | Regenerated by Tier B with normal escaping; no splice and no verbatim reuse inside it; canonical separators around it; headings written in ATX form, except a level 1–2 heading that holds a line break, which stays Setext (B6 (a)); the neighbour repairs of step 2b still apply. *(v1.2 alignment, 2026-11-12)* |
| 2 | The top-level block that contains the mismatch | Same as level 1 for the whole top-level block. |
| 3 | The same top-level block | Tier B with defensive escaping (every escapable ASCII punctuation character outside code is escaped), inline links instead of reference links, fenced code only. A block that still mismatches at level 3 stays at level 3. |

*(milestone 10, 2026-11-14; B3, B10; milestone 7 review F10)* "Nothing reused" means no bytes are reused; the hints of the expected tree's sids still apply. At levels 1–3 an ordered-list item that was in the same list keeps its number (the first item shows the list's `start`, the only number that carries meaning; a new item is numbered from the one before it). At levels 1–2 a table is written in its own style (outer pipes, padding, aligned columns, with a new table's column widths). Level 3, the last resort, writes a table in the default style, because after level 2 failed the style itself may be the cause, and the default style with outer pipes is the safest form.

*(post-contest, 2026-11-13; B2)* There is no level 4. The former level 4 ("whole document: level 3 everywhere") regenerated every untouched block with defensive escaping whenever one block could not be written — Setext headings became ATX, tables were re-padded, `\(` and `snake\_case` appeared throughout the file — and the result still raised the warning. That breaks B2 (`must`), so the escalation now ends at level 3 of the mismatching blocks.

To find the level-1 scope the guard walks both trees from the root: where a node's type, attributes and child count agree it descends; the deepest node that still contains every difference is the scope. *(v1.2 alignment, 2026-11-12; B2)* When that node is the root, the scope is not the whole document but the smallest run of top-level blocks that contains every difference, found by matching top-level blocks from the front and from the back; levels 1–3 never reach outside that run, so bytes outside the edited top-level blocks and their neighbours stay as they were. *(post-contest, 2026-11-13; B2)* Escalation stops when no mismatching block can be raised further (every one is at level 3), or after five passes (each costs one parse, about 25 ms per 500 KB). A block that then still does not match holds something Markdown cannot express; the text of the last pass is saved anyway — every other block as it was — the result carries `fidelity_warnings: [{block_path, reason}]`, and the status bar reports it. Saving is never refused.

**Fidelity warnings (B6).** *(v1.2 alignment, 2026-11-12)* A warning is reported exactly in these situations: (a) a hard or soft line break in a heading of level 3–6, which no heading form can hold (levels 1–2 are written Setext, which holds the breaks, with no warning; §6.3); (b) content in a source block that the block cannot hold (B18, §4.5); (c) an edit after which no change to a neighbour keeps that neighbour's meaning (step 2b); (d) any other output that does not read back as the same document (a block that still mismatches at level 3, above; post-contest, 2026-11-13). Cases (a) and (b) are known when the emitter writes the block: it records the warning itself and writes the closest text (a break in such a heading is written as one space, so no text is lost; source text exactly as it stands), and the guard compares that block with what was written instead of escalating. An image title never raises one (it is written, §6.3). An edit whose result Markdown can express raises none: the guard accepts it at some level without a warning.

**Step 4 — rebase.** The guard's parse of the accepted text becomes the next generation. The save response carries the new `sid` for every block, in document order. The webview applies them with one map-neutral, non-undoable transaction (`BatchAttrStep`, §5.4) and registers the resulting nodes as baseline. After a save every block is pristine again, so later saves and checkpoints send small deltas even for a document typed from scratch. The webview pairs the list with its own blocks in document order and skips the rebase if the counts differ or if the document changed while the save was running; nothing depends on the rebase for correctness.

### 4.5 Re-serializing a changed block

**Tier A — splice (the normal case for typing).** Used for leaf blocks with inline content (`paragraph`, `heading`, table cells) whose map is `exact`, and line-wise for source blocks.

1. Flatten the new inline content into atoms the same way the parser did (text per run, breaks, code spans, images, math, footnote references, raw HTML), with the same mark-set interning. Links whose `label` hint resolves in the current definition table are compared by label, not by URL.
2. Diff old atoms against new atoms (`similar` crate, Myers; text atoms are compared per character).
3. Every hunk must be *plain*: the removed atoms and the inserted atoms are all text with one and the same mark set, and the hunk does not touch a non-verbatim atom partially. If any hunk is not plain, Tier A is abandoned for this block.
4. **No marked span may become empty.** If a hunk removes all text of a run that carries `link`, `em`, `strong`, `strike` or an HTML mark (the run exists in the old atoms and has no counterpart in the new ones), Tier A is abandoned: the delimiters would stay behind as `[](url)` or `**`.
5. For each hunk, the source range is the union of the removed atoms' `src` ranges (for a pure insertion: the end of the preceding text atom with that mark set, else the start of the following one; if neither exists, abandon). The replacement is the inserted text, escaped by the minimal escaper with the neighbouring source characters as context.
6. Apply the hunks to the body bytes. Everything outside the hunks — emphasis characters, link syntax, escapes, entities, wrapping, trailing spaces, container prefixes on continuation lines, the lines' own endings, a Setext underline, an ATX closing sequence — is untouched.
7. Zero hunks means the block's source is still right (for example, only a reference link's resolved URL changed): the body is written verbatim.

Table rows use the same procedure per cell, with `|` always escaped. If the row's `source_cells` is smaller than the table's column count, the row is regenerated instead. *(v1.2 alignment, 2026-11-12; B4)* A cell text edit changes only the changed characters, also in an `aligned` table: the padding of the column is not redone, even when the column is then no longer aligned. (*Design change:* the earlier design adjusted the cell's trailing padding by the change in display width; B4 forbids it. Alignment applies only to rows a table command writes, §4.8.) If the new cell text ends in a backslash, a space is kept between that backslash and the next `|` (B13).

Source blocks (`code_block`, `math_block`, `diagram`, `html_block`, `front_matter`, `link_defs`, `raw_block`) diff by line: unchanged lines keep their full original bytes (prefix, indentation, content, line ending); changed or new lines are written as continuation prefix + block indentation + content + the dominant line ending. *(v1.2 alignment, 2026-11-12; B7)* In a changed run of lines, the first new line keeps the ending of the first old line of the run, so when a `source_replace` splits a line the first part keeps the old ending and every new ending is the dominant one. A changed info string rewrites only the opening fence line; no space is written between the fence and the info string (B10). *(v1.2 alignment, 2026-11-12; B18)* If a new content line would close the fence early, only the opening and closing fence lines are rewritten, with a fence longer than any fence-like run in the content; the content lines stay line-spliced. (*Design change:* the block used to go to Tier B, which rewrote every line; B18 requires unchanged lines to keep their exact bytes.) If new content would break the block in another way, an indented code block is written as a fenced block (B10 fence style), which can hold it (for example a leading blank line), and no warning is raised. In every other case — a `---` or `...` line in front matter, a blank line in an HTML block, a `$$` line in a `$$` math block, text in a `link_defs` block that is not a definition — the source is written as it stands (the closest text) and a fidelity warning is recorded (B6 (b)).

**Tier R — re-prefix (moved, unchanged blocks).** A pristine leaf that is no longer home (wrapped in a quote, indented in a list, moved by cut and paste) is written from its per-line content spans, joined with the new continuation prefix. The inline source of each line is reused exactly. If a line break falls inside an atom other than a soft or hard break (a multi-line code span, for instance), Tier R is abandoned for that block.

**Tier B — regenerate from the model.** The block is written by the serializer. Style comes from, in this order:

1. **Hints on the node or mark**, set by the parser from the source: emphasis and strong delimiter; strikethrough tilde count; code-span backtick count; link form (`inline`, `full`, `collapsed`, `shortcut`, `autolink`, `bare`) and label; hard-break style (backslash, two spaces, `<br>`); heading style (ATX or Setext); fence character and length; bullet character; ordered-list delimiter; thematic-break text; image form (Markdown, reference, `<img>`) with its extra attributes. Soft line breaks are real `softbreak` nodes, so wrapping survives; text is never re-wrapped.
2. **Local context**: a new item takes the bullet and indentation of its list; a new row takes its table's pipe and padding style and column widths.
3. **Document style profile** (§4.6).
4. **Application defaults**.

Reference links stay reference links when their label still resolves to the same URL and title in the current document; otherwise they are written inline. New links are written inline (creating definitions automatically is not attempted; this is the one place where F-6's "where possible" is not followed). Continuation lines get the canonical prefix of the container chain (`> `, spaces to the item's content column). Intraword emphasis always uses `*`.

What Tier B does not keep, inside the regenerated block only: entities (written as the character; U+00A0 as `&nbsp;`), escapes that were not needed, lazy continuation lines, unusual indentation, trailing spaces other than a hinted hard break. F-5 allows a changed block to be re-serialized; these are the limits of that re-serialization. *(v1.2 alignment, 2026-11-12; B5)* Every no-break space that Tier B writes — in a regenerated block and in every new block, whether the source held the entity or the character — is written `&nbsp;` (outside code spans, where an entity would be literal text). Tier A writes inserted text in place and is not bound by this rule. Line endings of unchanged lines inside a regenerated block are restored by the pass of §4.9.

**Escaping (MD-5).** One escaper serves Tier A and Tier B. It escapes a character only where, unescaped, the parser would read syntax: a backslash before ASCII punctuation; `*` and `_` only where the flanking rules allow them to open or close emphasis (so `snake_case` and ` * ` are left alone); `[` only when the following text completes a link, image, footnote reference, task marker, alert marker, or a bracket text that matches a defined reference label; `<` only before something that starts an autolink, tag or comment; `&` only when it starts a valid entity; backticks only when a matching run exists; `|` in table cells; `~~`; `$` only where it would open or close math, and then as `\$`, never as an entity (B13; v1.2 alignment, 2026-11-12); block-start characters (`#`, `>`, `-`, `+`, `*`, `=`, digits followed by `.` or `)`) only at the start of a line and only when they would start a block; a `#` run at the end of ATX heading text; a first line that is exactly `---` at the very start of the document (it would open front matter); text that the autolink pass would turn into a link is broken with one backslash (`www\.example.com`, `https\://…`); for an e-mail address the backslash goes before the `@` (`bob\@example.com`, B13; v1.2 alignment, 2026-11-12). A table cell whose text ends in a backslash is written with a space between that backslash and the next `|` (`|C:\ |`, `| C:\\ |`), so that cmark-gfm and comrak read the same cells (B13; v1.2 alignment, 2026-11-12). `[[link]]`, `==text==`, `:smile:`, `snake_case`, `2 * 3`, `C:\dir`, `#tag`, `1.5`, `<3`, `+1` and `a|b` outside a table therefore pass unchanged. The guard verifies the result, so the minimal rules can be tuned for minimality without risking correctness.

### 4.6 Style inference (F-6)

`StyleProfile` is computed once per generation from the slice table and hints:

| Aspect | Inferred from | Default when the document gives no evidence |
|---|---|---|
| Emphasis / strong delimiter | majority of `_` vs `*`, `__` vs `**` | `*`, `**` |
| Bullet character | sibling items; else majority over top-level lists | `-` |
| Ordered delimiter and numbering | `.` vs `)`; all-ones vs incrementing | `.`, incrementing |
| List content indentation | sibling items; else most common marker width | marker + one space |
| Heading style | ATX vs Setext for levels 1–2; closing hashes | ATX, no closing hashes |
| Code fence | backtick vs tilde, most common length | three backticks |
| Thematic break | most common exact text | `---` |
| Hard break | backslash vs two spaces | backslash |
| Table style | per table: outer pipes, cell padding, aligned or not | outer pipes, one space, aligned |
| New links | — | inline form |
| Line ending for new lines | dominant ending; tie: CRLF if among the tied, else LF (contract v1.3); new file: CRLF (a file with no line ending at all is a 0–0–0 tie, B7) | CRLF |

*(v1.2 alignment, 2026-11-12; B10)* Fixed details of these aspects, whatever the profile says: a closing sequence, when the heading style has one, has as many `#` as the heading's level (`## para ##`); no space is written between a fence and its info string (```` ```py ````); a nested item's marker is indented to its parent's content column (two spaces under `- a`, four under `10. a`). Numbers in ordered lists: a new item's number follows the inferred numbering from the item before it (incrementing: that number plus one; all-ones: `1`); untouched items keep their numbers (B3, §4.8); a nested list created by Indent starts at 1. "Aligned" applies to the rows a table command writes (a new table, a new row or column, a changed alignment); cell text edits follow B4 (§4.5).

### 4.7 What "equal" means in the guard

Both trees are normalized before comparison: `sid`s and hints are dropped; adjacent text with equal marks is merged; mark order is canonical; a link with a resolvable label is compared by label; code and source text is compared with line endings normalized; a list's `tight` flag is compared as *effective tightness* (a list with an item that holds two paragraphs cannot be tight); a footnote reference without a definition equals its literal text; synthetic empty paragraphs (§6.2) are ignored; *(v1.2 alignment, 2026-11-12; B3)* an ordered list's `start` is compared with the number its first item is written with, so a list whose untouched first item now starts it (after the old first item was deleted) is accepted instead of being renumbered by an escalation. An `empty_span` marker in the parsed output never has a counterpart in the expected tree and therefore always counts as a mismatch.

The webview applies the same two display rules so that the screen matches the file: an `appendTransaction` clears `tight` when a user edit makes a tight list inexpressible, and dangling footnote references are styled as plain text.

### 4.8 Constructs that span or interact across blocks

| Construct | How it is held | What happens on change |
|---|---|---|
| **Reference-link definitions** | `link_defs` block: opaque source, shown collapsed ("Link definitions (n)"), editable as source. Links keep `form` and `label` hints. | A paragraph that uses a definition stays pristine and is saved verbatim. If a definition's URL is edited, the webview re-resolves the affected link marks in the same undo step; Rust compares those links by label, finds zero hunks, and writes the paragraphs verbatim. If a definition is deleted, a kept paragraph would now parse as plain text; the guard sees the mismatch and regenerates that paragraph with an inline link. Unused definitions are never removed. *(v1.2 alignment, 2026-11-12; B12, CM-10)* On deletion the webview leaves the link marks as they are (`href` and `title` from the deleted definition), so every link that used it — also in paragraphs that were not otherwise edited and are sent as `$keep` — is rewritten inline with that URL and title; links whose label still resolves (for example to another definition) stay reference links. A link whose own target is changed (`set_link`) becomes inline; its definition and the other links that use it stay as they are. |
| **Footnote definitions** | `footnote_def` container (label + blocks), kept at its source position. `footnote_ref` inline atom. | Editing inside a definition is an ordinary nested-block change. Insert > Footnote adds a reference with the next free number and appends a definition at the end of the document (before a trailing `link_defs` block). Deleting the last reference does not delete the definition, and the reverse. *(v1.2 alignment, 2026-11-12; B17, CMD-18)* The next free number is the highest numeric label (ASCII digits only) among all footnote references and definitions, plus one, or 1 when there is none; named labels such as `[^note]` are ignored, and gaps are not reused. The webview computes it from the document. |
| **Ordered-list numbers** *(v1.2 alignment, 2026-11-12; B3, B10)* | Each item's marker bytes are in its frame; `ordered_list.start` is the first item's number. | After a split, insertion, deletion, indent or outdent, items that were not touched keep their marker bytes and are never renumbered (B3, must). A new item is numbered from its predecessor as in §4.6; a nested list created by Indent starts at 1. The `start` attribute follows the first item's written number (the list command updates it in the same transaction, and the guard compares it so, §4.7). |
| **Nested lists** | `list` → `list_item` → blocks; each level has entries, so a change deep inside re-emits only the spine. | Leads between unchanged siblings are verbatim, so irregular blank lines and indentation survive. A changed item keeps its original marker bytes. Indent and outdent move blocks off their home; they go through Tier R / Tier B with the new prefix. |
| **Tight versus loose lists** | `tight` attribute from the parser. | Between untouched items the original lead decides. New items are separated according to `tight`. Effective tightness is enforced as in §4.7. Two adjacent lists of the same type are kept apart by alternating the marker (`-` then `*`; `1.` then `1)`). |
| **Nested blockquotes** | `blockquote` containers; `>` prefixes live in leads and bodies. | Pristine content keeps its exact prefixes, including lazy continuation lines. Spliced leaves keep them too. Regenerated lines get the canonical `> ` chain. |
| **Tables** | `table` (frame: delimiter row, column widths, pipe style) → `table_row` blocks → cells with inline maps. | A changed cell is spliced in its row. An inserted row is generated in the table's style; other rows are verbatim. Adding or removing a column, or changing alignment, changes the delimiter row; rows whose cells did not change are still spliced (new cell inserted at the pipe position) when the table is not `aligned`, otherwise the table is regenerated with aligned columns. A hard break in a cell is written `<br>`. *(v1.2 alignment, 2026-11-12; B4, B10)* A cell text edit never re-pads its column (§4.5); only rows that a table command writes are aligned. |
| **Front matter** | `front_matter` atom at position 0 (`doc` content is `front_matter? block+`), found by the rule of §4.1. | Verbatim when pristine; line-spliced when edited. Not spell-checked, not exported. *(v1.2 alignment, 2026-11-12; B14, B18)* A `---` or `...` line put into it is written as typed with a fidelity warning (§4.5); a thematic break that would become the start of front matter is respelled (§4.4 step 2b). |
| **HTML blocks** | `html_block` atom holding the source. A construct that CommonMark splits (for example `<details>`, blank line, Markdown, blank line, `</details>`) appears as HTML blocks around normally editable Markdown. | Verbatim or line-spliced. When the user commits an edit in the source panel, the webview asks Rust to parse the new source (`parse_fragment`). *(v1.2 alignment, 2026-11-12; B18, B6 (b))* If it still forms one block of the node's kind, nothing more happens. If it does not, the node keeps the new source and shows a notice that the text will not read back as one block; at save the source is written as it stands and a fidelity warning is reported (§4.5). The one exception is an indented code block, which Rust writes as a fenced block, so no warning arises. The same rule applies to `link_defs`, `raw_block`, `front_matter`, math and diagram sources. *Design change:* the node used to be replaced silently by what the text parses to; B18 and B6 (b) require such content to be saved as the closest text with a warning, so the node is no longer replaced. |
| **Alerts** | `alert` container with `kind`; the `[!NOTE]` line is part of the first child's lead; `Frame::Alert` records the token's bytes. Recognised by the rule of §4.1 (case-insensitive type, marker alone on its line, space after `>` optional; v1.2 alignment, 2026-11-12, B15). | Changing the type patches the token. GitHub renders alerts only at the top level ("Alerts cannot be nested within other elements" — Verified (J)). *(v1.2 alignment, 2026-11-12; B15)* A nested `> [!NOTE]` is an ordinary `blockquote` whose first paragraph starts with the literal text `[!NOTE]` (§4.1), editable like any text; the minimal escaper writes `\[` when such text would become an alert marker at the top level (for example after Lift). The type menu exists only for `alert` nodes, which are all top-level. |

### 4.9 Line endings, encodings, trailing whitespace, final newline

- **Line endings.** The text keeps its original endings. Verbatim bytes (leads, bodies, spliced blocks outside their hunks, unchanged lines of source blocks) keep whatever they had, so a mixed file stays mixed where it was not touched. Every line ending the emitter generates is the generation's dominant ending (CRLF on a tie and for new files) — F-4. *(v1.2 alignment, 2026-11-12; B7)* A file with no line ending at all counts as a tie (0–0–0), so the endings added to it are CRLF; a new document ends with a final CRLF (tail rule, §4.4).
- **Unchanged and split lines inside rewritten blocks (B7).** *(v1.2 alignment, 2026-11-12)* Every line whose content is unchanged keeps its own ending, also inside an edited or regenerated block. Spliced blocks and line-spliced source blocks get this from the bytes they keep. Everywhere else (Tier B, Tier R, neighbour repairs, escalation, canonical separators) the emitter marks the endings it writes as generated; before the guard, one pass aligns the output lines of each region it rewrote with the original lines that region replaces (Myers diff over line content without endings, `similar`) and gives every generated ending on a matched line that line's original ending. In a changed run, the first output line takes the ending of the first original line of the run — so when a step splits a line, the first part keeps the old ending — and every other generated ending stays dominant. A missing ending (the last line of a file without a final line ending) is never moved onto an inner line; the end of the file follows the tail rule. Verbatim bytes are never changed by the pass, and the pass changes no line content, so it cannot change the parse. *(post-contest, 2026-11-13)* One exception: an empty line ending in LF that would directly follow a lone CR (a kept line ending in CR, then a new blank line; or a new line taking a dominant CR, then a kept blank line) would join it into one CRLF and the blank line would disappear. Such a line is written as one space: it is still a blank line, and every ending stays the one B7 asks for. *Design change:* Tier B used to write every ending in the dominant style; B7 requires unchanged lines inside rewritten blocks to keep theirs, which this pass provides.
- The command "Convert line endings" sets `EolPolicy::Force(Lf | CrLf)` on the session; a final pass rewrites all endings in the output, and the document becomes dirty. ProseMirror never sees `\r`: code and source text use `\n` internally and are compared with endings normalized.
- **Raw view.** CodeMirror stores lines, not separators (Verified: "lines are joined with "\n""). The `eolMarks` state field is a `RangeSet` with one point marker at the end of every line whose ending differs from the dominant one (value: LF, CRLF or CR). It maps through changes automatically; a marker that no longer sits at a line end is ignored. Text is assembled line by line: a line with a marker at its end gets that ending, every other line the dominant one. Untouched lines therefore keep their endings and new lines get the dominant style. *(v1.2 alignment, 2026-11-12; B7)* This is the contract's raw-view rule: a replacement is a plain text replacement, the text after the replaced range keeps its bytes (a line split by Enter keeps its ending on the second part, where the marker maps to), and each typed line break is the dominant ending. The first-part rule of the previous paragraph applies to formatted-view steps and `source_replace` only.
- **Encodings** are outside the round trip: the core works on decoded text; `text::decode` and `text::encode` sit at the file boundary (§8.1).
- **Trailing whitespace** inside verbatim bytes is preserved. Regenerated lines have none, except the two spaces of a hard break whose hint says so.
- **Final newline and trailing blank lines.** Covered by the tail rule in §4.4: a file without a final newline stays without one; trailing blank lines survive edits and appended blocks. *(v1.2 alignment, 2026-11-12; B8)* This includes an empty file: text typed into it ends without a line ending. A new document is not an existing file and ends with a final CRLF.
- **BOM.** Recorded in `EncodingSpec`, stripped before parsing, written back on save. Save As and the "switch to UTF-8" answer follow §8.1.

### 4.10 Worked examples

**(a) One word changed in a paragraph; the document uses reference links and `_` emphasis.**

Before:

```markdown
# Notes

This is _very_ important: see the [style guide][sg] and
the [FAQ] before you \*commit\* anything &mdash; really.

- one
- two

[sg]: https://example.com/style "Style Guide"
[FAQ]: https://example.com/faq
```

The user replaces "important" with "relevant". Delta: `doc[ $keep(heading), paragraph{…}, $keep(list), $keep(link_defs) ]`. The paragraph is home. Tier A: the atoms differ only inside the text atom ` important: see the ` (no marks, verbatim); the hunk is plain and empties no marked span; the source range of the removed characters is replaced by `relevant`. The guard re-parses and finds the same tree. After:

```markdown
# Notes

This is _very_ relevant: see the [style guide][sg] and
the [FAQ] before you \*commit\* anything &mdash; really.

- one
- two

[sg]: https://example.com/style "Style Guide"
[FAQ]: https://example.com/faq
```

The file differs in exactly those characters. `_very_`, both reference links, the line wrap, the escapes and the entity are untouched because they were never re-serialized.

For comparison, the same paragraph through Tier B (which runs if the user makes "really" bold): `_` comes from the `em` hint, both links keep their reference form because the labels still resolve, the wrap is a `softbreak` node, the stars are escaped again because they would otherwise open emphasis. The one loss is the entity:

```markdown
This is _very_ important: see the [style guide][sg] and
the [FAQ] before you \*commit\* anything — **really**.
```

**(b) A task checkbox toggled inside a nested list.**

Before:

```markdown
* Release checklist
    * [x] bump version
    * [ ] update changelog
          (see CONTRIBUTING)
    * [ ] tag

  Notes for the release.
+ Other
```

The user ticks "update changelog". Only that `list_item`'s `checked` attribute changes, so the delta is the spine `doc[ bullet_list[ list_item[ $keep(paragraph), bullet_list[ $keep(item), list_item{checked:true}[ $keep(paragraph) ], $keep(item) ], $keep(paragraph) ] ], $keep(bullet_list "+") ]`. Every node on the spine is home, so every lead is written verbatim (the four-space indentation, the blank line, the two-space indent of "Notes"). The changed item's first child is home with no predecessor, so its lead — the bytes `* [ ] ` — is written through `patch_frame`, which replaces the three task bytes. The paragraph body, including the oddly indented continuation line, is verbatim. After:

```markdown
* Release checklist
    * [x] bump version
    * [x] update changelog
          (see CONTRIBUTING)
    * [ ] tag

  Notes for the release.
+ Other
```

One byte differs. The `*` and `+` bullets, the four-space nesting and the loose spacing are kept because no marker or separator was regenerated.

**(c) A row inserted into a table.**

Before:

```markdown
| Item   | Qty | Price |
|:-------|----:|------:|
| Apple  |   3 |  1.20 |
| Pear   |  10 |  0.80 |
```

The user adds a row after "Apple" and types Banana, 12, 0.50. Delta: `table[ $keep(row 0), $keep(row 1), table_row{new}, $keep(row 2) ]`. The header row, the delimiter row (from the frame; alignments and column count are unchanged) and both old rows are verbatim. The new row has no entry, so it is generated in the table's style: outer pipes, one space of padding, cells padded to the frame's column widths, and — because the existing cells of the right-aligned columns are flush right — padded on the left there. Its separator is canonical (one line ending). The "Pear" row is home but its predecessor changed, so its gap is canonical (the same single line ending) and its empty line prefix is reused. After:

```markdown
| Item   | Qty | Price |
|:-------|----:|------:|
| Apple  |   3 |  1.20 |
| Banana |  12 |  0.50 |
| Pear   |  10 |  0.80 |
```

If a new cell is wider than its column, only the new row is longer; the other rows are not re-padded.

## 5. View switching (V-3 to V-5)

### 5.1 Handover protocol

Both editor views stay alive once created; the inactive one is hidden with `display: none`. Ctrl+/, View > Formatted / Raw, the toolbar toggle and the status-bar mode field all run the one command `view.toggle` (V-3). A toggle is a transaction between the views and is all-or-nothing: if the Rust call fails, the active view stays active and an error bar is shown, so no edit can be lost (V-5).

**Formatted → raw**

1. Finish any IME composition and commit open source panels (math, diagram, HTML).
2. Build the delta (§4.4) and three probes: selection anchor, selection head, and the block at the top of the viewport with the fraction of it that is scrolled out.
3. `doc_to_text({snapshot, probes})` → `{text, eol: {dominant, exceptions: [[line, kind]…]}, probes: [{line, col}…], warnings}`. Rust runs emit and guard and keeps the text as the session's `last_emit` cache.
4. If CodeMirror does not exist, create it with the text. Otherwise compute the common prefix and suffix of its document and the new text and dispatch **one** transaction that replaces the middle, with `isolateHistory.of("full")` and the new `eolMarks`. If the texts are equal, dispatch nothing.
5. Set the selection from the probes, scroll (§5.3), show CodeMirror, set `active = "cm"`, remember `cmDocAtSync = cm.state.doc`.

**Raw → formatted**

1. If `cm.state.doc.eq(cmDocAtSync)` and `eolMarks` are unchanged, call `text_to_doc({unchanged: true, probes})`; Rust maps the probes using a parse of `last_emit` and returns positions only. The ProseMirror state, its history and its baseline are untouched.
2. Otherwise assemble the text (§4.9) and call `text_to_doc({text, eolExceptions, probes})` → `{gen, doc, probes, evictedGens}`. Rust parses the text into a new generation.
3. Build `D2 = Node.fromJSON(schema, doc)`. Compare the top-level children of the current document `D1` with those of `D2` from the front and from the back using `eqIgnoringSid` (everything but `sid` must match, including hints). This yields an unchanged prefix, an unchanged suffix and a changed middle.
4. Dispatch **one** ProseMirror transaction, closed as its own history event:
   - a `BatchAttrStep` that gives every block in the prefix and suffix (found by walking `D1` and `D2` in lockstep) its new `sid`;
   - a `ReplaceStep` that replaces the middle of `D1` with the middle of `D2`.
5. Register the resulting nodes as baseline, set the selection from the probes, scroll, show ProseMirror, set `active = "pm"`, remember `pmDocAtSync`.

After step 4 every block is pristine against the new generation, so the file will contain exactly what the user typed in raw view wherever ProseMirror is not edited afterwards.

For a file above 2 MB that was opened in raw view, "switch to formatted" is the same raw → formatted path with an empty `D1`. Reload from disk uses the same two mechanisms (§8.4).

Expected cost for 500 KB (from the measurements in §18): formatted → raw about 100–150 ms (delta 4 ms, emit and guard 30–60 ms, transfer and one CodeMirror transaction); raw → formatted is immediate when the text is unchanged and about 350–450 ms when it changed (parse 25–55 ms, `JSON.parse` 80 ms, `Node.fromJSON` 190 ms, then a DOM update limited to the changed middle).

*(fix round, 2026-11-15; whole-codebase review CF8)* **No edits during a handover.** While `toggleWith` waits for Rust, the controller applies no command, edit, undo or redo (`run`, `runRaw`, `dispatchPm`, `dispatchCm`, `undo`, `redo` return false): a find-bar Replace or a paste whose text came back from Rust during the toggle used to land in the view being left and was lost.

### 5.2 Caret and selection mapping (V-4)

A position is expressed in a way each side can compute without knowing the other's arithmetic:

- ProseMirror side: `{path: number[], offset: number}` — child indexes from the document down to the innermost block, then the offset inside it in ProseMirror units (UTF-16 code units of text; 1 per inline leaf). For source blocks the offset is into the node's text.
- CodeMirror side: `{line, col}` — zero-based line, UTF-16 column. Line-based addressing is immune to line-ending width.

Rust converts between them in `posmap`:

- *Document → text.* For a block written verbatim, the inline map gives each atom's source range; the offset is located in its atom and, for verbatim atoms, inside it. For a spliced block the hunks shift the offsets. For a regenerated block the serializer records `(inline offset, output offset)` pairs as it writes.
- *Text → document.* A binary search over the new generation's entries finds the innermost block whose body contains the offset; the inline map finds the atom. An offset that falls on syntax (a delimiter, a link destination, a list marker, a fence) snaps to the nearest content position: the start of the atom that follows, or the end of the block. An offset in a blank line snaps to the start of the next block.

Round trips are stable for positions in content. A caret inside syntax in raw view lands next to the corresponding content in formatted view and returns to that content, not to the syntax; this is inherent, since the formatted view has no position for hidden syntax. A table cell selection degrades to a text selection from the first to the last selected cell.

*(milestone 4, 2026-11-13)* As built, both directions work on one generation and its inline source map, built on demand by re-parsing the top-level block (as Tier A does), with every definition of the document appended so references resolve: text → document uses the generation of `text_to_doc` (or `last_emit` when the raw text is unchanged); document → text uses the guard's parse of the emitted text, whose tree equals the editor document, instead of offset pairs recorded by the serializer. Rules: a text offset on syntax snaps to the start of the unit that follows (or the end of the block); a document offset maps to the first byte of the unit that follows it; the end of a paragraph or ATX heading maps to the end of its line (after closing `**`, `)` …); a code block maps line by line through its content lines; a table cell is named by the row's path plus the cell index; other source blocks (math, diagram, HTML, front matter, definitions) map to their first byte and come back as a node selection. A map that does not fit the node (a region that reads differently on its own) falls back to the block's start. Mapping runs inside `catch_unwind`: a defect costs the caret, never the toggle. Property P9 (identity on content positions, monotonic, document probes stable) is tested over C1, C5 and C6.

### 5.3 Scroll mapping

The anchor is the block at the top of the viewport. Formatted → raw: `posAtCoords` at the top-left of the editor gives the block; its probe returns a line; CodeMirror scrolls with `EditorView.scrollIntoView(pos, {y: "start", yMargin})` (Verified), where `yMargin` re-applies the fraction of the block that was scrolled out, scaled by the ratio of the block's heights in the two views. Raw → formatted: `lineBlockAtHeight(scrollTop)` gives the top line; its probe returns a path; the block's DOM node is scrolled so that its top is at the same viewport offset. If the selection is visible before the toggle, the caret line is used as the anchor instead, so the caret stays at the same height on screen. The result is "the same logical spot" to within a line.

*(milestone 4, 2026-11-13)* As built the anchor is finer than a block: the character at the top-left of the viewport (`posAtCoords` in both views), or the caret when it is on screen, travels as a third probe; after the toggle the new view is scrolled so that the mapped position stands at the same pixel offset from the viewport's top (measured with `coordsAtPos` and corrected over up to four frames, because `content-visibility` and CodeMirror's viewport change heights as blocks render). This replaces the `yMargin` scaled by the ratio of block heights. At the end of the document a view cannot scroll further and the anchor is clamped.

### 5.4 Undo and redo across views (V-5)

Each view keeps its own history (`prosemirror-history`; the history extension of `@codemirror/commands`). A toggle never clears either one. Edits made in the other view arrive as **one undoable step per visit**:

```
formatted: e1 e2           -> toggle ->   raw sees one step  S(e1,e2)
raw:       r1 r2 r3        -> toggle ->   formatted sees one step  T(r1..r3)
formatted: Ctrl+Z undoes T (all raw edits of that visit), then e2, then e1
raw:       after toggling back, the undos made in formatted view arrive as one more step; Ctrl+Z there re-applies them
```

Each history is a complete linear log of the document as that view saw it, so undo and redo always work in the view the user is in, across any number of toggles. **Accepted limit:** the fine-grained steps of a visit can be undone one by one only in the view where they were made; from the other view the visit is a single step. A toggle without edits in between changes nothing in either history.

**`BatchAttrStep`** is a custom ProseMirror step (custom steps are an official extension point — Verified: "New steps are defined by creating classes that extend Step, overriding the apply, invert, map, getMap and fromJSON methods").

```ts
class BatchAttrStep extends Step {
  constructor(readonly entries: {pos: number; sid: number | null}[]) { super(); }
  apply(doc)   // one rebuild pass; sets attrs.sid on the block that starts at each pos;
               // skips positions that no longer hold a sid-bearing block, so it cannot fail or damage content
  invert(doc)  // the same positions with the sids they have now
  map(mapping) // maps each pos; drops entries whose block was deleted
  getMap()     // StepMap.empty: no position moves
}
```

Because its map is empty, older history entries are not disturbed. `prosemirror-history` handles non-undoable transactions by appending their maps to both branches (Verified from source), so the rebase after a save (`addToHistory: false`) is safe too.

Measured, and Verified (J) with an independent implementation of the step (prosemirror-model 1.25, -state 1.4, -transform 1.12, -history 1.5):

- A history transaction made of a `BatchAttrStep` plus a `ReplaceStep` is undone to a document that is `eq` to the earlier one, old `sid`s included. Undoing a raw-view visit therefore restores not only the content but its *pristine status against the older generation*, and the next save reproduces the earlier source exactly.
- A non-undoable `BatchAttrStep` over all blocks followed by undos of earlier edits gives the correct content.

Undo and redo commands (keyboard, menu, toolbar state) are routed to the active view only. `undoDepth` / `redoDepth` of the active view drive the enabled state of the menu items.

**One undo entry per command.** *(v1.2 alignment, 2026-11-12; B20, contract §5.4)* Every command — a toolbar or menu command, a dialog's OK, Replace All, a paste, a source-panel or formula-editor commit, and each step the contract runner (§13.6) executes — is dispatched as one transaction and closed as its own history event (`closeHistory` in ProseMirror, `isolateHistory.of("full")` in CodeMirror), so `prosemirror-history`'s and CodeMirror's time-based grouping (`newGroupDelay`) never merges two commands and one undo reverts exactly one command, also one that changes several places or types several lines. Replace All is one transaction in both libraries (`replaceAll` in `prosemirror-search` and `@codemirror/search`). Ordinary keyboard typing keeps the libraries' normal grouping.

## 6. Editing surface

### 6.1 Library choices

Versions and licenses were read from `https://registry.npmjs.org/<package>` (Verified) unless noted.

| Purpose | Choice | State |
|---|---|---|
| Formatted view | ProseMirror, used directly: `prosemirror-model` 1.25.13, `-state` 1.4.4, `-view` 1.42.9, `-transform` 1.12.5, `-commands` 1.7.2, `-keymap` 1.2.3, `-history` 1.5.1, `-inputrules` 1.5.1, `-schema-list` 1.6.0, `-gapcursor` 1.4.1 | MIT. No drop cursor: in-page drag and drop is off in v1 (§9.2). |
| Tables | `prosemirror-tables` 1.8.5 with `cellContent: "inline*"`; only cell selection, Tab navigation and the row/column commands are used (no spans, no resizing) | MIT; last release 2025-12-24, maintenance is low. Accepted because GFM tables are plain grids; the fallback is about 300 lines of own row/column commands. `inline*` cells: Assumed. |
| Find/replace, formatted | `prosemirror-search` 1.1.1 (`caseSensitive`, `wholeWord`, `regexp`, `replace`; no UI of its own) | MIT. |
| Raw view | CodeMirror 6: `@codemirror/state` 6.7.6, `-view` 6.43.15, `-commands` 6.11.1, `-search` 6.7.2, `-language` 6.13.1, `-lang-markdown` 6.5.2, `@lezer/markdown` 1.8.1, `-language-data` 6.5.2 | MIT. |
| Code colours (formatted view, raw view, exports) | Lezer parsers from the CodeMirror language packages plus `highlightTree` from `@lezer/highlight`, mapped to GitHub's `pl-*` token classes | One engine for all three places. `github-markdown-css` ships the `pl-*` rules for light and dark (Verified in the package files). |
| Math | KaTeX, pinned to the 0.18 line | MIT. Mermaid 12.3.0 depends on `katex ^0.18.0` (Verified (J)); pinning avoids two copies in the bundle. Options: `throwOnError: false`, `trust: false`, output HTML + MathML. |
| Diagrams | Mermaid 12.3.0, imported by package name so that diagram types stay lazy chunks | MIT. Configured `startOnLoad: false`, `securityLevel: "strict"`, `layout: "dagre"`, `look: "classic"`, `theme: "default"` or `"dark"`. These settings keep the familiar rendering and keep the ELK chunk unloaded. That Mermaid runs under `script-src 'self'` is Assumed (§15). |
| HTML sanitizer in the webview | DOMPurify 3.4.17 with an explicit allow-list (§9.3) | MPL-2.0 OR Apache-2.0. |
| Document style | `github-markdown-css` 5.9.0 (light, dark, `.markdown-alert`, task lists, footnotes) | MIT. |
| Shell UI | Svelte 5, Vite 8, TypeScript, Vitest 5 | MIT. |

ProseMirror is used without Tiptap or Milkdown because the schema is unusual (source ids, style hints, soft-break nodes, opaque source blocks) and every stock extension would have to be replaced (§17).

### 6.2 Schema

Nodes (★ = carries `sid`):

```
doc             content: "front_matter? block+"
paragraph★      inline*
heading★        inline*          attrs: level 1-6; hint style ("atx" | "setext")
blockquote★     block+
alert★          block+           attrs: kind ("note" | "tip" | "important" | "warning" | "caution")
bullet_list★    list_item+       attrs: tight; hint marker ("-" | "*" | "+")
ordered_list★   list_item+       attrs: start, tight; hint delim ("." | ")")
list_item★      paragraph block* attrs: checked (null | false | true)
code_block★     text*            attrs: info; hints fence ("```" | "~~~" | "indented"), fenceLen     code: true, marks: ""
math_block★     atom             attrs: tex; form ("dollars" | "fence")
diagram★        atom             attrs: src, info ("mermaid")
html_block★     atom             attrs: src
table★          table_row+       attrs: aligns (array of null | "left" | "center" | "right")
table_row★      (table_header | table_cell)+
table_header, table_cell         inline*
horizontal_rule★ atom            hint raw ("---", "***", "- - -", ...)
front_matter★   atom             attrs: src
link_defs★      atom             attrs: src
footnote_def★   block+           attrs: label
raw_block★      atom             attrs: src
-- inline --
text
softbreak       leaf, leafText " ", rendered as a space
hard_break      leaf             hint style ("backslash" | "spaces" | "html")
image           atom             attrs: src, alt, title, width; hints form ("md" | "ref" | "html"), label, extra (other <img> attributes, verbatim)
math_inline     atom             attrs: tex, display (bool); form ("dollar" | "code")
footnote_ref    atom             attrs: label
html_inline     atom             attrs: src   (unpaired tags, comments, tags outside the allow-list)
```

Marks: `strong` (hint delim), `em` (hint delim), `strike` (hint tildes), `code` (hint ticks), `link` (href, title; hints form, label; not inclusive), `underline` (tag: "ins" | "u"), `sub`, `sup`, `html_span` (tag, open: source of the opening tag; `excludes: ""` so several can nest — Verified and Measured).

Rules that keep the model honest:

- `Node.fromJSON` does not repair invalid content, so the Rust converter emits only schema-valid documents: an empty list item gets an empty paragraph; an item that starts with a non-paragraph block gets an empty paragraph flagged `synthetic` (not rendered while empty, skipped by the serializer and the guard); table rows are padded to the column count; an empty file is one empty paragraph.
- **No plugin may change the document without a user action.** A plugin that normalizes on load would make blocks non-pristine and silently re-serialize them. The contract test in §13.3 loads every corpus document with all plugins and asserts `state.doc.eq(loadedDoc)`.
- *(v1.2 alignment, 2026-11-12; B6 (a))* A hard break inside a heading is allowed, as is a soft break (from turning a multi-line paragraph into a heading). At levels 1–2 the heading is written in Setext form, which holds both, with no warning; at levels 3–6 no form can hold them, so the closest text is written (§4.4, fidelity warnings) and a warning is reported. *Design change:* the keymap used to prevent the break; the contract defines Shift+Enter in a heading and its written form, so it is no longer blocked.
- The editor root has `white-space: pre-wrap` as ProseMirror expects; soft breaks are therefore nodes, not newline characters.

### 6.3 Feature mapping (every feature in §4 of the requirements)

"Serialized form" is what Tier B writes for a new or regenerated node; untouched and spliced nodes keep their source.

| Feature | Parser output (pulldown-cmark 0.13) | Editor node / mark | Serialized form (default; hints override) |
|---|---|---|---|
| Heading, ATX | `Tag::Heading{level}`; style read from the source | `heading{level, style:"atx"}` | `## Text`; closing hashes only by hint or profile, as many as the level (`## Text ##`, B10) |
| Heading, Setext | same; underline found in the source | `heading{level 1–2, style:"setext"}` | text + `===` / `---` line; ATX if the level becomes 3–6 or at escalation. *(v1.2 alignment, 2026-11-12; B6 (a))* A level 1–2 heading that holds a line break is always written Setext; at levels 3–6 a break is written as a space, with a fidelity warning |
| Paragraph | `Tag::Paragraph`, or implied inside a tight item | `paragraph` | lines joined by soft breaks; never re-wrapped |
| Soft line break | `Event::SoftBreak` | `softbreak` | line ending + continuation prefix |
| Hard line break | `Event::HardBreak`; `<br>` inline HTML | `hard_break{style}` | `\` + line ending (or two spaces, or `<br>`; always `<br>` in table cells) |
| Bold | `Tag::Strong` | mark `strong{delim}` | `**text**` |
| Italic | `Tag::Emphasis` | mark `em{delim}` | `*text*` (or `_text_` per profile; always `*` inside a word) |
| Bold + italic | nested tags | both marks | `***text***`; `**_text_**` when the delimiters differ |
| Inline code | `Event::Code` | mark `code{ticks}` | backtick run longer than any inside; padded with spaces when needed |
| Fenced code block | `Tag::CodeBlock(Fenced(info))` + text | `code_block{info, fence}`; language picker; Lezer colours | fence + info with no space between (B10), lines, fence (lengthened if the code contains one) |
| Indented code block | `Tag::CodeBlock(Indented)` | `code_block{info:"", fence:"indented"}` | indented when the hint says so, no language is set and no list precedes; otherwise fenced |
| Blockquote, nested | `Tag::BlockQuote(None)` | `blockquote` | `> ` on every line, chained |
| Bullet / ordered list, nested | `Tag::List(None / Some(start))`, `Tag::Item`; marker and delimiter read from the source | `bullet_list`, `ordered_list{start}`, `list_item` | `- item`; `1. item`, numbers incrementing or all equal per profile; children indented to the content column. *(v1.2 alignment, 2026-11-12; B3, B10)* A new item is numbered from its predecessor; untouched items are never renumbered; a list created by Indent starts at 1 (§4.8) |
| Horizontal rule | `Event::Rule` | `horizontal_rule{raw}` | `---` |
| Link, inline | `Tag::Link{link_type: Inline}` | mark `link{href, title, form:"inline"}` | `[text](url "title")`; `<url>` destination when it contains spaces or unbalanced parentheses |
| Link, reference | `link_type: Reference / Collapsed / Shortcut` + `reference_definitions()` | mark `link{…, form, label}`; definitions in `link_defs` | `[text][label]`, `[text][]`, `[text]` while the label resolves to the same target; otherwise inline |
| Autolink | `link_type: Autolink / Email` | mark `link{form:"autolink"}` | `<https://…>` while the text equals the URL; else inline link. *(v1.2 alignment, 2026-11-12; contract §5.2)* The text of an autolink (`autolink` or `bare` form) is also its destination: an `appendTransaction` rule, run only on transactions that changed the text under such a mark, sets `href` from the text (`mailto:` for an e-mail address), so typing inside it changes both and the form (`<…>` or bare) stays |
| Extended autolink | none — MDEdit's `autolink` pass over text atoms (GFM rules for `www.`, `http://`, `https://`, e-mail) | mark `link{form:"bare"}` | the bare text while it is still a valid autolink literal; else `<url>` |
| Image | `Tag::Image{…}`; alt = text of the children | `image{src, alt, title, form}` | `![alt](src "title")` |
| Image with width | `<img …>` inline HTML; an HTML block holding only such a tag (§4.1, lone `<img>` rule) | `image{form:"html", width, extra}` | `<img src="…" alt="…" width="…">`. *(v1.2 alignment, 2026-11-12; B16, IMG-4, IMG-5)* A title follows `width`: `<img src="d.png" alt="Flow" width="300" title="The flow">`; it is never dropped and raises no warning. When an existing `<img>` changes, only the managed attribute is rewritten in place (value replaced, or `width` added after `alt` and `title` after `width`); the attributes MDEdit does not manage (`class`, `loading`, …) keep their bytes and order. Clearing the width writes `![alt](src)` or `![alt](src "title")`; for a tag that also carries unmanaged attributes the contract does not decide the case, and the design keeps the `<img>` form without `width` there, so that those attributes are kept (open point, §15) |
| Backslash escape | a separate text event that starts after the backslash | text (atom marked non-verbatim) | escaped only where needed (§4.5) |
| HTML entity | a text event whose range is the entity | text (atom marked non-verbatim) | the character itself; `&nbsp;` for every U+00A0, whether the source held the entity or the character (B5; v1.2 alignment, 2026-11-12) |
| Raw HTML block (MD-4) | `Tag::HtmlBlock` + `Event::Html` | `html_block{src}`: sanitized rendering, source panel | the source |
| Raw inline HTML (MD-4) | `Event::InlineHtml` | paired allow-listed tags → `html_span` mark; `<ins>`/`<u>`, `<sub>`, `<sup>` without attributes → their marks; `<img>` → `image{form:"html"}`; `<br>` → `hard_break`; anything else → `html_inline` | the original tag text |
| Underline | `<ins>` / `<u>` pair | mark `underline{tag}` | `<ins>text</ins>`; `<u>` kept where it was |
| Subscript / superscript | `<sub>` / `<sup>` pair | marks `sub`, `sup` | `<sub>text</sub>`, `<sup>text</sup>` |
| Table with alignment | `Tag::Table(aligns)`, `TableHead`, `TableRow`, `TableCell` | `table{aligns}`, rows, cells; alignment shown by node decorations | pipe table in the table's style (§4.5, §4.10c) |
| Task list | `Event::TaskListMarker(bool)` | `list_item{checked}` with a clickable checkbox | `- [ ] text` / `- [x] text` |
| Strikethrough | `Tag::Strikethrough` | mark `strike{tildes}` | `~~text~~` |
| Footnote | `Event::FootnoteReference`, `Tag::FootnoteDefinition` | `footnote_ref{label}`; `footnote_def{label}` | `[^label]`; `[^label]: ` + blocks indented four spaces; a new reference takes the highest numeric label plus one (B17, §4.8) |
| MD-1 inline math | `Event::InlineMath` | `math_inline{tex, form:"dollar"}`; popover editor with live KaTeX preview | `$tex$` |
| MD-1 block math | a paragraph that holds only `Event::DisplayMath` | `math_block{tex, form:"dollars"}`; panel editor with preview | `$$` / tex / `$$` on separate lines |
| Display math inside a paragraph | `DisplayMath` among other inlines | `math_inline{display: true}` | `$$tex$$` |
| MD-6 fenced math | `CodeBlock(Fenced("math"))` | `math_block{form:"fence"}` | kept as a `math` fence; new formulas use `$$` |
| MD-6 inline code-style math | `Event::InlineMath` whose content is wrapped in backticks | `math_inline{form:"code"}` | kept as dollar-backtick form; new formulas use `$…$` |
| MD-2 Mermaid | `CodeBlock(Fenced("mermaid"))` | `diagram{src}`; rendered SVG; panel editor with live preview | `mermaid` fence |
| MD-3 front matter | none — MDEdit's own rule (§4.1) | `front_matter{src}`; collapsible block, source panel | `---` / yaml / `---` |
| MD-7 alert | `Tag::BlockQuote(Some(kind))` | `alert{kind}`; coloured callout at top level; type in the context menu | `> [!NOTE]` + quoted blocks |
| Reference definitions | `reference_definitions()` spans; lead check | `link_defs{src}` | the source |
| MD-5 unsupported syntaxes | plain text events | text | unchanged; no escapes added (§4.5) |

Inline-HTML pairing runs in the Rust converter: within one inline container, an opening tag and its matching closing tag from the phrasing allow-list (`kbd`, `mark`, `small`, `abbr`, `cite`, `q`, `samp`, `var`, `span`, `b`, `i`, `s`, `del`, `ins`, `u`, `sub`, `sup`, `a`, `code`, `em`, `strong`) that nest properly become a mark over the enclosed content. Everything else stays an `html_inline` atom that shows its source as a small chip.

### 6.4 Node views

| Node | View |
|---|---|
| `code_block` | Header with the language picker (edits `info`); content edited natively by ProseMirror; colours as decorations from `highlightTree`, cached per node object in a `WeakMap`, computed only near the viewport. |
| `math_inline`, `math_block` | KaTeX rendering. Click or Enter opens the source editor (a small CodeMirror instance without its own history) with a live preview. Changes are written to the `tex` attribute, debounced 150 ms; *(v1.2 alignment, 2026-11-12; MD-1, B20)* the history event is closed when the editor opens and when it closes, so one editing session of a formula is one undo entry (the runner's `set_math` writes `tex` in one transaction). The formula keeps its form (`$…$`, `` $`…`$ `` or display) from the `form` hint; Tier A cannot splice an atom, so the paragraph is regenerated by Tier B with that form. A KaTeX error shows its message in the preview and does not block saving. |
| `diagram` | Mermaid SVG, rendered when the node scrolls near the viewport and cached by source text. Same source editor with live preview; a parse error keeps the last good picture and shows the message. |
| `html_block` | DOMPurify-sanitized HTML; "Edit source" opens the source editor. |
| `front_matter` | Collapsible "Metadata" block, collapsed by default, YAML-highlighted source editor. |
| `link_defs` | Collapsed chip "Link definitions (n)"; expands to the source editor. |
| `raw_block` | Dimmed monospace source, editable in the source editor. |
| `image` | `<img>` through the image protocol (§9.1); placeholder with alt text when missing or blocked. |
| `list_item` with `checked` | Checkbox before the content; a click toggles the attribute. |
| `footnote_ref` / `footnote_def` | Superscript label linking to the definition; definition shown with its label and a back link. |
| `alert` | `.markdown-alert` markup with the type's icon and title. Alerts are top-level only; a nested marker is an ordinary quote with literal text (§4.1, §4.8; v1.2 alignment, 2026-11-12). |
| `table` | `prosemirror-tables` editing; a small decoration plugin applies each column's alignment from `table.attrs.aligns`. |

Every source editor commits through `parse_fragment` (§4.8). *(v1.2 alignment, 2026-11-12; B18)* If the committed text no longer forms one block of the node's kind, the node keeps the text and shows a notice, and the next save reports a fidelity warning; the node is not replaced by what the text parses to (§4.8, HTML blocks). All source editors have `spellcheck="false"`.

*(milestone 7, 2026-11-14)* As built: `ui/src/pm/nodeviews/` (`index.ts`: the views; `source.ts` and `source-cm.ts`: the nested source editor). Deviations: (1) the source editor writes its text into the node when it closes (Esc, Ctrl+Enter, Enter for an inline formula, the focus leaving it) and whenever the document is read for Rust (save, view switch, recovery checkpoint: `DocController.flush`), not every 150 ms; the preview follows the typing at 150 ms. One editing session is therefore exactly one transaction, one undo entry (B20), without closing the history around a series of writes. The editor has a history of its own (Ctrl+Z inside it is the editor's) and is marked `data-nested-editor`, so the window's key handler leaves its keys alone (milestone 6 review F12). (2) A formula block, diagram, HTML block, front matter, link definitions and raw blocks open their editor on a click on the selected block, a double click, or Enter / F2 on the selected block; an inline formula on a click. (3) `html_block` shows the sanitized HTML, or a chip with its first characters when it shows nothing; links in it do not navigate. (4) Code colours: a decoration plugin recolours only the top-level blocks a transaction changed (tokens cached per code-block node), so typing never re-parses the whole document; a language is loaded the first time a block names it (`@codemirror/language-data`). (5) The table's column alignment is a node decoration on each cell, computed in the code-colour pass (a node view that set attributes on the cells made ProseMirror read them as edits). (6) Task boxes, footnote references and labels, and Ctrl+click on links are handled by one click plugin (`pm/plugins/view.ts`); a click on a box runs `toggleTask`.

*(fix round, 2026-11-15; whole-codebase review CF2)* **Diagrams and the theme.** Mermaid's configuration is global, so renders run one at a time, each with its own theme set just before it (`render/mermaid.ts`); a view render (dark) and an export render (light) can no longer mix or cache a picture under the other theme's key (the key is theme + source). A theme switch redraws every diagram block on screen (from the cache when it was drawn in that theme before); a render that a newer one replaced is dropped.

### 6.5 Markdown-aware typing (§5.3 of the requirements)

`prosemirror-inputrules`, in one plugin that the setting "Convert Markdown as I type" adds or removes:

- Block rules at the start of a textblock: `# ` … `###### ` → heading; `- `, `* `, `+ ` → bullet list (the typed character becomes the `marker` hint); `1. ` or `1) ` → ordered list; `[ ] ` / `[x] ` at the start of a list item → task item; `> ` → quote; three backticks + optional language + Enter → code block; `---` + Enter → rule; `$$` + Enter → math block; a pipe row + Enter → table.
- Inline rules on the closing delimiter: `**text**`, `__text__`, `*text*`, `_text_` (not inside a word), `` `code` ``, `~~text~~`, `$tex$`; `[text](url)` → link.
- Backspace directly after a conversion undoes it and leaves the typed characters (`undoInputRule`).
- With the setting off, typed punctuation stays literal text and is escaped on write.

*(milestone 7, 2026-11-14)* As built: `ui/src/pm/inputrules.ts`. The rules that end with Enter (a fence with its language, `---` / `***` / `___`, `$$`, a pipe row) are a command of the view's keymap tried before Enter's own, not input rules; a pipe row becomes a table with that header and one empty body row. Backspace right after a conversion takes it back (`undoInputRule`). The setting is `convertTyping` (default on); the plugin is added to or removed from the state when it changes. The contract driver types with `typeText`, which never converts (TEST-CONTRACT §5.2).

### 6.6 Commands and keyboard

One command registry (`commands.ts`) maps command ids to `{labelKey, shortcut?, run, isEnabled, isActive}` for each view. The keymap of §5.5 of the requirements, the menu, the toolbar and the context menus all dispatch command ids, so they cannot disagree, every toolbar command is in a menu (UI-2), and shortcuts shown in menus come from the same data (UI-7). The registry is data, which leaves room for configurable shortcuts later.

- Tab / Shift+Tab: sink / lift in a list item; next / previous cell in a table; indent in a code block.
- *(v1.2 alignment, 2026-11-12; contract §5.2)* Editing semantics, as the contract fixes them: Enter splits the block (`splitBlock` / `splitListItem`; in an empty item it leaves the list), and a space just before the position may stay at the end of the first part; Backspace at the start of a text block joins its content to the end of the previous text block with no space added (`joinBackward`); Outdent (`liftListItem`) moves an item one level up, directly after its former parent item, and the siblings that followed it become its children, in their order; Indent (`sinkListItem`) of an ordered item creates a nested list that starts at 1.
- Ctrl+0 is "Normal paragraph"; zoom reset has no key (V-8).
- F6 / Shift+F6 cycles focus between menu bar, toolbar, editor and status bar.
- In raw view the formatting commands wrap or unwrap the selection with the Markdown syntax (`**`, `_`, `` ` ``, `[](…)`, line prefixes), as GitHub's editor does.

Commands that need a note: **Clear Formatting** *(v1.2 alignment, 2026-11-12; CMD-12, contract `clear_formatting`)* removes `strong`, `em`, `strike`, `underline`, `sub`, `sup` and `code` from the selection; the text, links, images, inline math and footnote references stay, and so does the block type. It also removes `html_span` marks, as before, except an `<a>` span, which is a link; the contract does not decide the other `html_span` tags. (It used to remove "every mark", which would have removed links.) **Code block paragraph style** *(v1.2 alignment, 2026-11-12; CMD-5, contract `set_block` to `code`)* is a command of its own, not `setBlockType`, which would drop the `softbreak` nodes: the text block becomes a `code_block` with no info string (fence from the profile, B10) whose lines are the visible text of the block's lines — each `softbreak` and `hard_break` becomes `\n`, marks are dropped, and inline atoms without visible text (math, images, HTML) contribute nothing. **Insert > Diagram** inserts a `diagram` node with a short flowchart template and opens its editor. **Insert > Front Matter** creates the `front_matter` node at position 0, or focuses the existing one. **Insert > Footnote** adds a reference with the next free number (highest numeric label plus one, B17, §4.8) and its definition at the end of the document. **Insert > Alert** inserts a top-level `alert{kind:"note"}` with an empty paragraph. **Insert > Table** uses the grid picker; **Format > Table** holds the row, column and alignment commands that the context menu also shows. **Indent / Outdent** outside a list do nothing (Markdown has no paragraph indentation).

*(milestone 6, 2026-11-14)* As built: the registry is `ui/src/shell/registry.ts` (ids → label key, shortcuts, `run`, `enabled`, `active`, `kind`, `later`); the menus are `shell/menus.ts`. A command runs the editor model's own command through the `DocController` (`commands.ts` in formatted view; `cm/raw.ts` and the new `cm/format.ts` in raw view), the same functions the contract runner drives. Keys are matched in one capture-phase handler of the window (`shell/shell.ts`), letters by `key` and digits and punctuation by `code`; the editors' own keys (Ctrl+C / X / V / A, Ctrl+Shift+V, Tab) are shown in the menus but never intercepted. Commands whose editor, dialog or node view belongs to a later milestone are listed with `later` and shown disabled (Insert Image, Table, Code Block, Math, Diagram, Front Matter, Image Properties: milestone 7; Export, Page Setup, Print: milestone 8). Format > Table, Insert Alert, Insert Footnote, Insert Horizontal Rule and the alert type are enabled: their model commands exist. Commands from the menu bar, the toolbar or a key act on the table, link or alert at the caret; a context-menu item acts on what was under the pointer. Edit > Cut / Copy from a menu run the editor's own clipboard handlers (`execCommand` on the focused editor); Edit > Paste and Paste as Plain Text read the clipboard through `clipboard_read` and feed `pasteHTML` / `pasteText` (raw view: one CodeMirror transaction).

*(milestone 6 review fixes, 2026-11-14)* Keys on every layout (`shell/keys.ts`, `registry.ts` `keyMatches`): a letter is the layout's Latin letter, else the physical key (`code`), so Ctrl+S, Ctrl+Z and Alt+F work with a Russian layout and Ctrl+Z is the Z key on a German one (as ProseMirror's and CodeMirror's keymaps do); digits and Shift+punctuation (Ctrl+1, Ctrl+Shift+7, Ctrl+Shift+.) are physical keys; Ctrl+/, Ctrl+Plus and Ctrl+Minus go by the character the layout types ("+" counts as "="; Chrome's rule), by the keypad's / + -, and by the US position only when the key there types none of those characters. Where a layout has "/" only on Shift+7 (German), Ctrl+/ is the keypad's / (or the menu, the toolbar, the status bar); Ctrl+Shift+7 stays Numbered List. Access keys match the character typed or, when it is not a Latin letter or digit, the physical key. Keys typed in a shell field or in any editable element other than the active view (milestone 7's nested editors; mark them `data-nested-editor`) run only the window's commands (file, view switch, zoom, find, help). Raw-view Indent / Outdent act on list items only.

*(milestone 7, 2026-11-14)* As built: Insert > Table, Code Block, Math (a sub-menu: Inline Formula, Formula Block), Diagram, Front Matter, Image and Image Properties are enabled; Ctrl+P stays milestone 8's. An inserted block takes the place of the caret's top-level block when that is an empty paragraph, else goes after it (`insertBlockHere`): the caret goes into the first cell, the code, the alert's paragraph; a formula, diagram or front matter is selected and its editor opens with a template selected (`E = mc^2`, `x^2`, a short flowchart, `title: `), so typing replaces it (insert and edit are two undo entries). Tab / Shift+Tab move between table cells (Tab in the last cell adds a row), Enter goes to the cell below (adding a row after the last), `tableMove` in `commands.ts`. Ordered lists split by Outdent, Lift, Enter in an empty item, or Delete keep the numbers their items have in the file (`keepSplitStarts`; found by the P-16 property test). The context menu adds Image Properties on an image and "Mark as Done" on a task item.

*(fix round, 2026-11-15; whole-codebase review CF1)* Insert > Front Matter on a document that has front matter opens its editor with the caret at its start; only a new block's template is selected (before, the whole YAML was selected and the first keystroke replaced it).

### 6.7 Paste and copy

- **Rich paste (HTML on the clipboard).** ProseMirror's clipboard parser builds a slice from the schema's `parseDOM` rules: `b/strong`, `i/em`, `s/del/strike`, `u/ins` → underline, `sub`, `sup`, `a[href]`, `code`, `pre`, `h1`–`h6`, `ul/ol/li` (with checkbox detection), `blockquote`, `table`, `img`, `br`, `hr`; style rules catch `font-weight`, `font-style` and `text-decoration` on spans. Anything the schema cannot hold — colours, fonts, sizes, alignment, classes — has no rule and is dropped, which is the required behaviour. `transformPastedHTML` first runs two cleaners: one for Word (`mso-list` paragraphs rebuilt into real lists, conditional comments removed) and one for Google Docs (the `b` wrapper with `font-weight: normal`). Pasted nodes carry no `sid`, so Rust writes them as new Markdown in the document's style. Images inside pasted HTML: `data:` images are saved like pasted bitmaps; `http(s)` sources stay remote references.
- **Plain-text paste (Ctrl+V with only text).** The text is parsed as Markdown by `parse_fragment` and inserted as nodes; inside a code block or source editor it is inserted literally. If the selection is not empty and the text is a single URL, the selection becomes a link (GitHub's behaviour; guiding rule 2).
- **Ctrl+Shift+V** inserts the clipboard text literally: line breaks become paragraphs, nothing is interpreted, and the serializer escapes what needs escaping.
- **Edit > Paste from the menu** has no paste event to rely on, and web content may not trigger one. It calls `clipboard_read` and feeds the result to `view.pasteHTML` / `view.pasteText` (public methods of the ProseMirror view — Verified in the 1.42.9 typings) or to a CodeMirror transaction in raw view. Cut and Copy from the menu call the same handler as the keyboard path.
- **Image paste and drop**: §9.2.
- **Copy / cut.** The handler takes `view.serializeForClipboard(slice)` (Verified public API) for the HTML and sends it with the slice's delta to `clipboard_write`. Rust serializes the slice to Markdown and puts both formats on the clipboard, so pasting into a plain-text program gives Markdown. Inside MDEdit the HTML flavour is used; it carries `data-sid` and a per-document token, so a block moved by cut and paste within the same document keeps its `sid` (and, with Tier R, its exact source). The token is checked on paste and `sid`s from other documents are removed. If `clipboard_write` fails, the fallback is ProseMirror's default clipboard behaviour.
- **Raw view** uses CodeMirror's native clipboard handling.

*(milestone 7, 2026-11-14)* As built (`ui/src/pm/paste/index.ts`): (1) the schema's parse rules read pasted HTML as described, plus `font-weight` ≥ 600, `font-style`, `text-decoration` and `vertical-align` on spans, task boxes in `li`, the language from `class="language-…"`, GitHub's alert markup; pasted tables are made grids (the first row the header, short rows padded). (2) A plain-text paste is parsed by Rust (`parse_fragment`) with a blank line put in front of it unless the document is empty (front matter exists only at the start of a file, B14). (3) Copy and cut set the event's `text/html` and `text/plain` at once (the copy event must be answered synchronously) and then call `clipboard_write {html, delta}`, which writes the selection as Markdown in the document's style (`Session::fragment_text`) and puts text and HTML on the clipboard: a plain-text program receives Markdown. Deviation: pasted nodes never keep their sid (no Tier R for cut and paste within a document); MDEdit's own copied HTML is marked `data-mdedit` and carries the attributes of formulas, footnote references, source blocks and images in `data-md`, so a paste back into MDEdit gives the same nodes. (4) Ctrl+Shift+V and Paste as Plain Text are ProseMirror's literal paste. (5) Images held as `data:` URLs in pasted HTML are saved like pasted bitmaps after the paste.

*(milestone 19, 2026-12-26; BUG-012)* **Pasted attributes are untrusted.** Any page can write MDEdit's clipboard mark (`data-mdedit`, `data-md`) and ProseMirror's (`data-pm-slice`), and one attribute, character or nesting Rust cannot read makes every save and recovery copy fail. `pm/attrs.ts` lists every attribute of the schema with its kind, set or range; the parse rules and `transformPasted` keep only what fits, otherwise the default. A `data-pm-slice` that does not match its content is ignored. A paste reaches at most 40 levels; deeper containers give way to their paragraphs. A paste or a drop that would nest beyond 58 levels (serde_json reads 128, a level takes two), or that the schema does not allow, is refused with a message; undo, redo, typing and commands never are. Half a surrogate pair goes to Rust as U+FFFD, from both views (`toDelta`, `rawSnapshot`).

*(milestone 19 review, 2026-12-27; R1, R3, BUG-013)* **Clipboard HTML is changed as a tree, never as a string:** a pattern over the string also meets the document's own words and may take quadratic time. Pasted HTML is cleaned in a `<template>`, copied HTML gets its `src` and `href` on the elements of a document without a window. **A paste takes time in proportion to its size:** HTML over 2 KB is first read piece by piece in a document without a window; beyond 256 levels, or when the parser adds more than 5,000 elements to those named, only its text is inserted. The tables of a paste get together at most 10,000 empty cells, or as many as they have; a wider row goes on in the next one. Markdown is inserted as its text when the parser returns more empty cells than that which were not written.

*(fix round, 2026-11-15; whole-codebase review DC4)* **Pasted references.** A pasted `[text][label]` whose label the pasted text does not define resolves with the document's definitions: the page sends the sources of its `link_defs` blocks with `parse_fragment {text, defs}`, and the parser resolves undefined references against them (pulldown-cmark's broken-link callback). Before, the definitions were ignored and the link was saved escaped as literal text.

### 6.8 Find and replace

One `FindBar` component serves both views: query, replacement, match case, whole word, regex, previous / next, replace / replace all, match count. It drives `prosemirror-search` in formatted view and `@codemirror/search` in raw view; both expose a `SearchQuery` with `caseSensitive`, `wholeWord` and `regexp` (Verified). The regex toggle is enabled only in raw view. CodeMirror's own panel is replaced through `search({createPanel})`; because its commands open the built-in panel when the query is invalid (Verified from source), the bar sets a valid query before calling them. In formatted view soft breaks match as spaces (`leafText`). The query survives a view toggle.

*(v1.2 alignment, 2026-11-12; CMD-9, contract `find_replace`)* In formatted view the search runs over the visible text (escapes resolved, entities decoded, syntax hidden) and each match is replaced as typing would replace it, so Tier A splices it in place; whether matches inside source blocks are found is not fixed by the contract. In raw view it runs over the source; with regex on, `find` is an ECMAScript regular expression and `$1` … in the replacement are its groups (CodeMirror's replacement syntax). Whole word means that no letter, digit or `_` is directly before or after the match; both libraries' word tests are configured or wrapped to exactly this rule (`prosemirror-search` and `@codemirror/search` each use their own word-character test, which is checked against it in the contract suite). Replace replaces the next match from the caret (the contract runner searches from the document start, so `all: false` replaces the first match in document order); Replace All replaces every match in one transaction, which is one undo entry (§5.4).

*(milestone 6, 2026-11-14)* As built: the find bar (`shell/findbar.ts`) uses MDEdit's own matching — `findRanges` in `commands.ts` and `rawMatches` in `cm/raw.ts`, the functions behind the contract's `find_replace` — instead of `prosemirror-search` and `@codemirror/search`, so the bar and the contract runner cannot disagree about a match; highlights are a decoration plugin (`pm/find.ts`) and a CodeMirror state field (`cm/view.ts`). Replace replaces the current match (the first at or after the caret, wrapping round: `findReplace({all: false, from})`); Replace All is one transaction. Ctrl+Z in the bar's fields is the field's own.

*(milestone 6 review fixes, 2026-11-14)* Formatted view: a soft line break is a space to find (as written above), and code blocks are searched. Raw view: with regular expressions `^` and `$` match at every line; a replacement is expanded from the match itself (groups, named groups, `$&` and the text before and after the match), and only the characters that differ are replaced, so a line break that a replacement puts back keeps its ending. Raw-view insertions and line prefixes keep their neighbours' meaning (blank lines as needed; `cm/format.ts`).

*(fix round, 2026-11-15; whole-codebase review DC1, DC2)* Formatted-view matching (`findMatches`) is a regular expression over the text itself, with `iu` when match case is off (Unicode simple case folding, as raw view), so its offsets are offsets in the text: before, the offsets of a lowercased copy were used, and "İ" (two units when lowercased) shifted every later match, so Replace changed the wrong characters. The whole-word test looks only at the characters next to a match: before, it spread the text before each match into an array (quadratic; a 500 KB paragraph froze the window).

### 6.9 Raw view configuration and spell-check scope (SP-3)

Raw view: Markdown language with nested code languages, highlight theme in light and dark (GitHub-like up to rc.15, VS Code's since; see milestone 22 below), optional line numbers and word wrap (View menu, persisted), monospace font, own history.

In formatted view the editor root has `spellcheck="true"`; `spellcheck="false"` is set on the DOM of code blocks, inline code, math, diagram and HTML sources, front matter, link definitions, raw blocks and `html_inline` chips, and on links whose text is their own URL. In raw view CodeMirror's content element gets `spellcheck="true"` through `EditorView.contentAttributes` (it is off by default — Verified from source), and mark decorations with `spellcheck="false"` cover the syntax-tree nodes for code, URLs, HTML and front matter; this is the best-effort exclusion the requirement allows.

*(milestone 4, 2026-11-13)* As built: word wrap is on and line numbers are off until the View menu exists (milestone 6). A document whose longest run of non-blank lines exceeds 10,000 characters gets no Markdown language (plain text, prototype P1); the rule is applied when the raw state is created and at every handover to raw view, not while typing. CodeMirror's view, the Markdown language and the highlight style are one chunk loaded on demand; the model's own CodeMirror parts (`@codemirror/state`, the history of `@codemirror/commands`, which pulls `@codemirror/view` in) stay in the main bundle because the `DocController` uses them.

*(milestone 19, 2026-12-26; V-2 v0.16, CR-011)* **Line numbers are on by default** (a stored `raw.lineNumbers` wins, a missing one means on), and the left edge of the text is a line that is always there. The line is the right border of CodeMirror's gutter area; a gutter without content (`cm-edge`), outside the numbers' compartment, keeps that area when the numbers are off. Gutter area and text are centred together in a wide window, so the line is at the text at every width. Line and numbers have one colour, `--cm-edge` (`#afb8c1` light, `#484f58` dark, `CanvasText` in forced colours); the caret's line has no mark in the gutter. The numbers are CodeMirror's own: outside the text, `aria-hidden`, neither selected nor found. CodeMirror measures wrapped lines again when the window's width changes, but not when the gutter alone takes width from the text; `measureOnWidth` (`cm/view.ts`) makes it measure. The line stands 3 px from the text (V-2 v0.17, CR-013).

*(milestone 22, 2026-12-31; V-2 and V-10 v0.18, CR-016)* **The raw view has the token colours of VS Code's Light+ and Dark+ themes**, as `--cm-*` variables in `window.css`; one highlight style (`cm/view.ts`) serves Markdown and code files. Kinds that VS Code colours differently in one language (JSON keys, YAML keys, the XML declaration) come from highlighters limited to that language's tree. The YAML parser gives unquoted values no kind; `cm/yaml.ts` marks the visible ones as text, number or constant (YAML 1.2 core schema), also in YAML code blocks of a Markdown file. The formatted view and exports are unchanged (`pl-*`).

## 7. Rust core

### 7.1 Crate and module layout

```
mdedit/                              Cargo workspace, rust-version = "1.90" (tauri 2.12.5 needs 1.90 — Verified (J))
├─ crates/
│  ├─ mdedit-core/                   pure Rust: no OS calls, no Tauri types; unit-, property- and fuzz-tested
│  │   └─ src/
│  │      ├─ text/     decode.rs  encode.rs  eol.rs
│  │      ├─ model/    doc.rs (DocNode, Mark, attrs)  json.rs (serde; ts-rs export of the TypeScript types)
│  │      ├─ parse/    frontmatter.rs (§4.1 rule)  events.rs (pulldown options, offset iterator)  tree.rs (events -> DocNode)
│  │      │            extents.rs (bodies, gaps, line prefixes, frames)  inline.rs (InlineMap, self-check)
│  │      │            autolink.rs (GFM extended autolinks)  html_pair.rs (inline HTML -> marks)
│  │      │            hints.rs (style read from source)  coverage.rs (link_defs, raw_block, tiling check)
│  │      ├─ arena/    generation.rs  entry.rs  maps.rs  style.rs (StyleProfile)
│  │      ├─ emit/     walker.rs (§4.4)  splice.rs (Tier A)  reprefix.rs (Tier R)  regen_block.rs  regen_inline.rs (Tier B)
│  │      │            escape.rs  table.rs  frame.rs  sep.rs
│  │      ├─ guard/    normalize.rs  compare.rs  escalate.rs
│  │      ├─ posmap/   probes in both directions
│  │      └─ export/   html.rs  docx.rs  sanitize.rs (ammonia)  assets.rs (CSS, fonts)
│  ├─ mdedit-platform/               trait Platform; windows/ implementation; unsupported/ stub
│  └─ mdedit-cli/                    developer tool, not shipped: roundtrip, dump-slices, corpus runner,
│                                    and a stdin/stdout emit server used by the TypeScript tests
├─ src-tauri/                        the application
│   └─ src/  main.rs  app.rs  session.rs  protocol.rs (image protocol)  settings.rs  recent.rs  strings.rs
│            commands/ doc.rs  files.rs  export.rs  images.rs  shell.rs  settings.rs
│            files/    save.rs  watch.rs  recovery.rs
└─ ui/                               TypeScript + Svelte
    └─ src/  main.ts  ipc.ts  commands.ts  controller/  strings/en.json
             pm/ schema.ts baseline.ts delta.ts steps.ts plugins/ nodeviews/ inputrules.ts paste/
             cm/ raw.ts eol.ts        render/ katex.ts mermaid.ts highlight.ts raster.ts
             shell/ MenuBar.svelte Toolbar.svelte StatusBar.svelte FindBar.svelte InfoBar.svelte dialogs/
```

Dependencies of the core (Verified at crates.io): `pulldown-cmark` 0.13.6 (MIT), `serde` / `serde_json`, `encoding_rs` 0.8.44, `codepage` 0.1.3, `similar` 3.2.1, `unicode-width` 0.2.3, `smol_str`, `ammonia` 4.2.4, `docx-rs` 0.4.22 (MIT), `image` 0.25.10, `ts-rs` 12.0.1. Application: `tauri` 2.12.5 pinned with `~2.12` (the docs advise pinning the minor version when using `with_webview`; Tauri 3 is alpha and not used), `tauri-plugin-single-instance` 2.5.5, `tauri-plugin-dialog` 2.8.4, `webview2-com` 0.39 (the version tauri and wry use), `windows` 0.62 with `windows-registry` 0.6, `notify` 8.2.2 with `notify-debouncer-full` 0.7.0, `tempfile` 3.27.0, `arboard` 3.7.0, `ureq` 3.5.1 (native TLS). Dev-only: `comrak` (test oracle, §13.2), `insta`, `proptest`, `cargo-fuzz`.

### 7.2 Key types and the service interface of the core

The types of §3.2, plus:

```rust
pub struct Decoded { pub text: Arc<str>, pub encoding: EncodingSpec, pub lossy: bool }
pub enum EncodingSpec { Utf8 { bom: bool }, Utf16 { big_endian: bool, bom: bool }, Legacy(&'static encoding_rs::Encoding) }
pub enum Eol { Lf, CrLf, Cr }
pub enum EolPolicy { Preserve, Force(Eol) }

pub enum Snapshot {                    // what the webview sends whenever the document is needed
    Delta { delta: Delta },            // formatted view is canonical
    Text  { text: String, eol_exceptions: Vec<(u32, Eol)> },   // raw view is canonical; lines joined by '\n'
}
pub enum Delta { Keep { sid: Sid }, Node(DeltaNode) }          // DeltaNode mirrors DocNode, children are Delta

pub struct EmitOptions { pub eol: EolPolicy, pub probes: Vec<DocProbe> }
pub struct Emitted {
    pub text: Arc<str>,
    pub generation: Arc<Generation>,   // the guard's parse of `text`
    pub sids: Vec<Sid>,                // new sid for every block, in document order (for the rebase)
    pub probes: Vec<TextProbe>,
    pub warnings: Vec<FidelityWarning>,
    pub passes: u8,                    // 1 = accepted at level 0
}

// The whole service surface of the core:
pub fn decode(bytes: &[u8], ansi: &'static encoding_rs::Encoding, forced: Option<EncodingSpec>) -> Decoded;
pub fn encode(text: &str, enc: &EncodingSpec) -> Result<Vec<u8>, Unmappable>;       // Unmappable lists the characters
pub fn parse(arena: &mut SliceArena, text: Arc<str>) -> Arc<Generation>;
pub fn emit(arena: &mut SliceArena, delta: &Delta, opts: &EmitOptions) -> Emitted;  // emit + guard + escalation
pub fn assemble(text: &str, exceptions: &[(u32, Eol)], dominant: Eol) -> String;    // raw-view text with its line endings
pub fn map_to_doc(generation: &Generation, probes: &[TextProbe]) -> Vec<DocProbe>;
pub fn parse_fragment(text: &str, defs: &RefDefTable) -> Vec<DocNode>;
pub fn expected_tree(arena: &SliceArena, delta: &Delta) -> DocNode;                 // delta with $keep expanded
pub fn export_html_body(doc: &DocNode, opts: &HtmlOptions) -> (String, Vec<RenderJob>);
pub fn export_docx(doc: &DocNode, rendered: &Rendered, images: &dyn ImageSource, page: &PageSetup) -> Vec<u8>;
```

Only `doc_save` (for the rebase), `text_to_doc` and `doc_reload` add a generation to the arena. `doc_to_text`, recovery checkpoints, clipboard writes and exports use the guard's parse and drop it; the session keeps just the last emitted text and its parse as `last_emit`, for probe mapping when the user toggles back without changes.

`DocSession` (in `src-tauri`) owns one `SliceArena`, the file binding, the watcher handle, the recovery state and the image policy. Each session sits behind its own async mutex, so commands for one window are serialized; parsing, emitting and exporting run on the blocking thread pool, inside `catch_unwind`.

### 7.3 Commands (webview → Rust)

The session is resolved from the calling window's label; the webview never passes a session id. All commands are `async`. Responses marked *raw* are returned as `tauri::ipc::Response` bytes (UTF-8 JSON or text) to skip Tauri's JSON re-serialization (Verified). Binary requests use a raw body (`InvokeBody::Raw`, Verified). Errors are `{code, params}`; the webview formats the message from the strings file.

| Command | Request | Response |
|---|---|---|
| `session_init` | — | `{settings, strings, file: FileMeta \| null, mode: "formatted" \| "raw", rawReason?: "large" \| "cli", registration: "none" \| "ok" \| "stale", recoveryOffers: RecoveryOffer[], restoredFrom?: string}` |
| `doc_payload` | — | *raw*: formatted: `{gen, doc}`; raw: `{text, eol}` |
| `doc_open` | `{path?}` (no path: show the open dialog) | `{target: "this" \| "new" \| "focused-existing" \| "cancelled"}` |
| `doc_new` | — | — (opens a new window) |
| `doc_reload` | `{encoding?: EncodingName}` | *raw*: `{file: FileMeta, text, eol, gen, doc}` (applied as in §8.4) |
| `doc_to_text` | `{snapshot: Delta, probes: DocProbe[]}` | *raw*: `{text, eol: {dominant, exceptions}, probes: TextProbe[], warnings}` |
| `text_to_doc` | `{unchanged: true, probes}` or `{text, eolExceptions, probes: TextProbe[]}` | *raw*: `{unchanged: true, probes}` or `{gen, doc, probes: DocProbe[], evictedGens}` |
| `doc_save` | `{snapshot: Snapshot, saveAs?: boolean, force?: boolean, onUnmappable?: "utf8", confirmLossy?: boolean}` | `{status: "saved", file: FileMeta, rebase?: {gen, sids: number[]}, warnings, evictedGens}` or `{status: "cancelled"}` or `{status: "needs-encoding-choice", chars: string[]}` or `{status: "needs-lossy-confirm"}` or `{status: "conflict", disk: DiskInfo}` or `{status: "error", code, params}` |
| `recovery_checkpoint` | `{snapshot: Snapshot}` | — |
| `session_set_dirty` | `{dirty: boolean}` | — (Rust updates the title) |
| `session_close` | `{discard: boolean}` | — (closes the window, deletes the recovery copy) |
| `session_set_format` | `{encoding?: EncodingName, eol?: "lf" \| "crlf"}` | `{file: FileMeta}` (takes effect at the next save; the webview marks the document dirty) |
| `parse_fragment` | `{text}` | `{nodes: DocJSON[]}` |
| `clipboard_write` | `{html, slice: Delta}` | — |
| `clipboard_read` | — | `{html?, text?, hasImage}` |
| `image_save_pasted` | raw body: image bytes; header `x-ext` | `{src}` (relative path, forward slashes) |
| `image_import` | `{path, mode: "link" \| "copy"}` | `{src}` |
| `image_pick` | — | `{path} \| null` (native file dialog) |
| `images_allow_remote` | — | — (session flag, until the window closes) |
| `export_prepare` | `{snapshot, format: "html" \| "pdf" \| "docx" \| "print", options}` | `{job, target?: path, bodyHtml?: string, renderJobs: RenderJob[]}` |
| `export_finish` | `{job, rendered: RenderResult[]}` | `{path}` (HTML, DOCX) |
| `print_run` | `{job, mode: "pdf" \| "dialog"}` | `{ok, path?}` |
| `settings_set` | `{patch}` | `{settings}` |
| `recent_clear` | — | — |
| `assoc_register` / `assoc_unregister` / `assoc_open_settings` | — | `{registration}` |
| `recovery_resolve` | `{id, action: "restore" \| "discard"}` | — |
| `context_menu_spec` | `{seq, items: MenuItemSpec[]}` | — (§11.3) |
| `view_set_zoom` | `{factor}` | — |
| `view_set_theme` | `{theme: "system" \| "light" \| "dark"}` | — |
| `window_ready` | — | — (Rust shows the window) |
| `window_new` | `{path?}` | — (used for relative links to Markdown files) |
| `open_external` | `{url}` | — (only `http`, `https`, `mailto`) |

`FileMeta = {path, name, encoding, bom, eol, mixedEol, readOnly, lossy}`.

*(milestone 4, 2026-11-13)* As built, the document commands take one `request` object and keep the shapes of the CLI emit server, so `DocController` talks to both through one `Core` interface (`ui/src/ipc.ts`): `doc_to_text {delta, probes}` → `{text, dominant, exceptions, warnings, probes}`; `text_to_doc {text, exceptions, dominant, probes}` → `{gen, doc, probes, evicted}` and `{unchanged: true, probes}` → `{unchanged, probes}`; `doc_payload` → `{detected, doc}` or `{detected, text, dominant, exceptions}`; `doc_save {snapshot, saveAs?, utf8?, overwrite?}` → `{status, …, rebase: [sid, type][], evicted, file}`, with `status: "error"` for a document without a file (Save As is milestone 5) or a failed write. `evicted` generations are dropped from the baseline.

*(milestone 5, 2026-11-14)* As built for files: errors of every command are `{code, params}` (`src-tauri/src/error.rs`; the webview formats them from `ui/src/strings/en.json`), and a failed write in `doc_save` answers `{status: "error", code, params: {path, detail}}` with `code` one of `read-only`, `access-denied`, `in-use`, `disk-full`, `folder-missing`, `write-failed`. Save As is two calls instead of a `saveAs` flag: `doc_save_dialog {encoding?}` shows the dialog and answers `{path, encoding, changed}` or `null`, then `doc_save {snapshot, path?, encoding?, utf8?, overwrite?, force?}` writes (an untitled document without `path` answers `needs-path`; a file changed on disk answers `conflict` until `force`). `session_init` also answers `restore` and `restoredConflict`; a page that must apply a recovered text fetches it with `doc_restore` (→ `{text, dominant, exceptions}`) and applies it through `text_to_doc` like a raw-view handover. `doc_reload` (no request) → `{text, dominant, exceptions, file}`; "Reopen with encoding" is `doc_reopen {encoding}` (a fresh session; the page reloads). Added: `doc_follow {path}`, `recovery_discard`, `recovery_resolve {restore: id[], discard: id[]}`, `close_ack` (the webview got `close-requested`), `app_exit`, `recent_list`, and, in `e2e` builds only, `e2e_dialog_answer`. `session_close` takes no `discard` flag: the copy goes on every close the webview asks for. `session_set_format` is not built: "Save with encoding" saves at once (§8.1).

*(milestone 5 review fixes, 2026-11-14)* The page names no file (NF-3): `doc_save_dialog` keeps the chosen path in the session and answers `{target, name, encoding, changed}`, and `doc_save {target}` writes only to the file behind that token; `doc_follow` takes no path and binds to the name the watcher reported; `doc_open {recent}` accepts only an entry of the recent list; `recovery_resolve` acts only on the copies offered at this start. `doc_save` also takes `checkpointSeq` and `recovery_checkpoint` a `seq`, so a checkpoint sent before a successful save is dropped. The page holds `core:event:allow-listen` and `allow-unlisten` only (no emit). `e2e_dialog_answer` is compiled only into `e2e` builds.

### 7.4 Events (Rust → webview)

| Event | Payload | Meaning |
|---|---|---|
| `file-changed` | `{kind: "modified" \| "deleted" \| "renamed", newPath?}` | External change (F-8). |
| `close-requested` | — | The user closed the window; the webview answers with a save prompt or `session_close`. |
| `settings-changed` | `{settings}` | Another window changed the settings. |
| `command` | `{id, args?}` | A native context-menu item was chosen, or a system key was forwarded. |
| `files-dropped` | `{paths, x, y}` | From Tauri's drag-and-drop handler. |
| `theme-changed` | `{theme}` | The Windows theme changed while the setting is "system". |

Events carry small JSON only (Tauri: events are "not designed for low latency or high throughput" — Verified); every large transfer is a command response.

*(milestone 6, 2026-11-14)* As built: `command {id}` is emitted for a chosen context-menu item; `settings-changed {settings}` goes to every window after `settings_set` (also the caller's). There is no `theme-changed` event: Rust sets the window theme (Tauri `set_theme`), which also sets WebView2's preferred colour scheme for the profile, so the page sees `prefers-color-scheme` change, also when Windows' theme changes under "follow system".

### 7.5 What crosses the boundary, and how F-10 is met

| Moment | Traffic |
|---|---|
| **Per keystroke** | **Nothing.** |
| Dirty flag flips | `session_set_dirty` (one small call). |
| 3 s after the last change, at most 20 s after the first unsaved one, and on window blur | `recovery_checkpoint` with a delta; typically a few hundred bytes to a few kilobytes. |
| Save, toggle, export, print, copy | One request with a delta or the raw text; one response. |
| Image display | One protocol request per image. |

Budget for opening a 500 KB file in formatted view (target 2 s):

| Step | Time | Basis |
|---|---|---|
| Read, detect encoding, decode | < 10 ms | Assumed (memory-speed work) |
| Parse + build slices and tree | 25–55 ms + tree building, < 120 ms in total | Measured parse; tree building Assumed |
| Serialize about 2.2 MB of JSON and transfer as raw bytes | < 60 ms | Assumed |
| `JSON.parse` + `Node.fromJSON` | 80 ms + 190 ms | Measured in Node 24, cold |
| ProseMirror builds the DOM for about 8,000 blocks; layout and paint | 400–1,000 ms | **Assumed — the main unknown; measured in milestone 1** |
| Total | about 0.8–1.5 s | |

The file is read and parsed on a worker thread as soon as the process starts, while WebView2 is still initializing, so the parse does not add to the cold-start time (NF-1).

Typing latency involves only ProseMirror and Chromium. The rules that protect it: no plugin scans the whole document in a transaction; decorations for code are cached per node; the word count runs in an idle callback at most twice a second; toolbar state is derived from the selection inside `requestAnimationFrame`. Three known costs are measured in milestone 1 with their mitigations ready: layout of a very long page (`content-visibility: auto` with `contain-intrinsic-size` on top-level blocks); Chromium's spell checker on large editable documents (reported on the ProseMirror forum as a major typing cost); and a `.txt` file with no blank lines, which is one paragraph (F-1) and the worst case for a single textblock.

Files above 2 MB open in raw view; an info bar offers the switch to formatted view (F-10). The threshold is one constant: *(v1.2 alignment, 2026-11-12; B19)* a file opens in raw view when it is larger than 2 MiB, i.e. more than 2,097,152 bytes on disk; a file of exactly 2,097,152 bytes opens in formatted view. "2 MB" elsewhere in this document means this threshold.

### 7.6 Start-up and shutdown sequences

- **Start.** `main` sets the AppUserModelID, checks the WebView2 runtime (§12.5), registers the single-instance plugin first (as its documentation requires), parses the command line, creates the session and starts loading the file on a worker thread, then creates the window hidden. The frontend loads its shell (the Mermaid, KaTeX and CodeMirror chunks are loaded on demand), calls `session_init` and `doc_payload`, renders, and calls `window_ready`.
- **Close.** Rust intercepts the close request and emits `close-requested`. A clean document answers `session_close`. A dirty one shows Save / Don't Save / Cancel. If the webview does not answer within 3 s, Rust shows a native dialog saying that the editor is not responding and that a recovery copy from the last checkpoint exists, with the choices Wait and Close. File > Exit walks all windows.

*(milestone 5, 2026-11-14)* As built: the file is read and parsed on a worker thread started before the window is built; the commands wait for it (`session::Slot`). Close: the webview acknowledges `close-requested` at once (`close_ack`), then asks; the 3-second fallback is a native Yes / No box ("not responding. Close it anyway? … No keeps waiting") because `MessageBoxW` has no Wait / Close pair and a task dialog would need common controls 6 in every executable that links the platform crate; a forced close keeps the recovery copy. File > Exit asks every window to close; each prompts on its own.

*(fix round, 2026-11-15; whole-codebase review CF7, DI-7)* **A page that failed to start.** The page tells `window_ready` whether it listens for `close-requested` (`listening`) and whether it shows its recovery offers (`offersTaken`). Until a page listens, a close closes the window at once (its recovery copy stays), instead of the 3-second "not responding" box. `session_init` only lends the recovery offers to the window; they are taken when the page says so, and given back for the next window if the page fails or the window closes first. A panic while a file is loaded (a core defect) is caught on the loader thread: the window gets an untitled session that reports "could not be opened", so it and later opens never wait for a slot that is never filled.

*(fix round, part 3, 2026-11-15; review R2-3)* **Only an unchanged window closes unasked.** A close closes the window at once while its page does not listen only if its document is not dirty and never was (`Slot::changed`: dirty, ever dirty, or a text waiting to be restored; kept outside the session's lock after every command, so the close handler never waits). A window whose page is reloaded after a renderer crash, or failed to start, with an unsaved document takes the usual path: 3 s for an answer, then the native "not responding" dialog. A second `session_init` of a window (a reload) sends again the recovery offers still lent to it, so a reload no longer settles offers its page never showed.

## 8. Files

### 8.1 Encoding detection and preservation (F-3)

`text::decode`, in this order:

1. Byte-order mark: `EF BB BF` → UTF-8 with BOM; `FF FE` → UTF-16 LE; `FE FF` → UTF-16 BE.
2. No BOM, even length, and in the first 64 KB the zero bytes sit almost only at odd offsets (or only at even offsets) → UTF-16 LE (or BE) without BOM, confirmed by a strict decode. *(v1.2 alignment, 2026-11-12; B9)* Exactly: the length is even; in the **sample** (the first 65,536 bytes, or the whole file if shorter) there is at least one zero byte per 64 bytes (number of zero bytes × 64 ≥ sample length), so a file with no zero byte is never UTF-16; at least 95 % of the sample's zero bytes sit at odd offsets (LE) or at least 95 % at even offsets (BE), the same tolerance for both byte orders; and a strict decode of the whole file in that byte order succeeds. If none of this holds, detection goes on to step 3.
3. No BOM and the bytes are valid UTF-8 → UTF-8 without BOM (pure ASCII included).
3a. *(M11, 2026-11-22; BUG-002, contract B9a)* No BOM, not valid UTF-8, at least one well-formed multi-byte UTF-8 sequence and no more stray bytes than such sequences → **UTF-8 with stray bytes**: UTF-8, each stray byte read alone in the stray code page (the system ANSI code page if single-byte, else windows-1252); not lossy; the session keeps the stray count and the lines that hold stray bytes, for the info bar.

*Correction (2026-11-11, from the test round):* the UTF-16 test must come before the UTF-8 test. ASCII-only UTF-16 is also valid UTF-8 (zero bytes are legal UTF-8), so with the order reversed the UTF-16 rule would almost never fire.
4. Otherwise the system ANSI code page: `GetACP()` mapped through `codepage::to_encoding`. If the code page is 65001 (the UTF-8 system-locale option makes `GetACP` return it — Verified) or has no mapping, windows-1252 is used.

Rules:

- `encoding_rs` decodes and encodes the legacy code pages but has no UTF-16 encoder (Verified in its documentation); UTF-16 output is written by MDEdit with `str::encode_utf16`.
- The decode is strict. If it meets invalid sequences, the file is decoded with replacement, `lossy = true`, and an info bar says so. An unedited save still writes the original bytes (§4.3). **Once the document is dirty, a plain Save to the same path returns `needs-lossy-confirm`**: the webview explains that undecodable bytes would be replaced and offers Save As, Overwrite, or Cancel. *(v1.2 alignment, 2026-11-12; B1, B9)* "Dirty" here means that the emitted text differs from the decoded original: content back to the original writes the original bytes without asking (§4.3), even while the `*` is shown.
- Save uses the original encoding and BOM. `Encoding::encode` reports unmappable characters (Verified); the result is then discarded and `doc_save` returns `needs-encoding-choice` with the offending characters; the webview asks whether to save as UTF-8 instead. Nothing is ever written lossily without that answer. *(v1.2 alignment, 2026-11-12; B9, F-3)* While `needs-encoding-choice` or `needs-lossy-confirm` is pending, and after Cancel, the file on disk is not touched. Answering "save as UTF-8" writes UTF-8 **without** BOM, like a new document, whatever the original BOM was.
- New documents are UTF-8 without BOM.
- *(v1.2 alignment, 2026-11-12; B9, F-3)* BOM on Save As: UTF-16 LE and UTF-16 BE always write a BOM; "UTF-8 with BOM" writes one; UTF-8 and every single-byte code page write none. The encoding chosen in Save As (or with "Save with encoding…") replaces the session's `EncodingSpec` including its BOM flag.
- Save As offers the encoding in the native dialog: the Windows platform module shows `IFileSaveDialog` and adds an "Encoding" combo box through `IFileDialogCustomize::AddComboBox` (Verified), as Notepad does. Open and plain file picking use `tauri-plugin-dialog`.
- The status bar shows the encoding; clicking it offers "Save with encoding…" and "Reopen with encoding…" (`doc_reload {encoding}`), which is the way to correct a wrong detection. Reopening asks first while the document is dirty.
- *(milestone 5, 2026-11-14)* As built: "Save with encoding…" saves to the same file at once in the chosen encoding (VS Code's command), instead of setting the encoding for the next save and marking the document dirty; for an untitled document it opens Save As with that encoding selected. Save As without touching the encoding box keeps the document's encoding and BOM exactly (a UTF-16 file without BOM stays without); choosing an entry applies the BOM rule above. The Save As box lists UTF-8, UTF-8 with BOM, UTF-16 LE, UTF-16 BE, ANSI (the system code page) and the document's own code page when it is another; the status-bar lists add common code pages. The Open dialog is the platform module's own `IFileOpenDialog` (the same code as Save As), not `tauri-plugin-dialog`, so the application has one dialog implementation and no extra plugin permissions. A reload after an external change detects the encoding again unless the document was reopened with a forced one.

- *(milestone 5 review fixes, 2026-11-14)* Every save over the document's own file that would write anything but the original bytes asks `needs-lossy-confirm` for a lossy document, whether or not an encoding is named ("Save with encoding" writes the same file); only Save As to another file skips it. After every successful save the session's forced encoding becomes the encoding just written when detection would read those bytes differently, and none otherwise, so Reload, the watcher and the recovery meta data use the encoding the file now has.

- *(fix round, 2026-11-15; whole-codebase review DI-6)* **Legacy code pages keep untouched lines.** WHATWG encoders do not give back every sequence their decoders read (Shift_JIS `ED 40` decodes to a character the encoder writes as `FA 5C`; Big5 and GBK have such pairs), so re-encoding the whole text changed lines nobody touched. A save in the file's own legacy encoding now reuses the original bytes of every unchanged line (lines cut after LF, which no multi-byte character of these encodings contains; a line diff with a 0.5 s deadline) and encodes only the changed lines; a line is reused only if its bytes decode on their own, without errors, to exactly that line, and the result must decode to the text, else the whole text is encoded as before (`text::encode::encode_keeping`).

- *(M11, 2026-11-22; BUG-002, contract B9a)* **UTF-8 with stray bytes keeps untouched lines.** A save in that encoding reuses the original bytes of every unchanged line, as `encode_keeping` does for legacy code pages, and writes changed lines as UTF-8; it never asks about lossy decoding or unmappable characters. "Convert to UTF-8" (info bar) marks the session to write the whole text as UTF-8 on the next save, also when the text is unchanged. Save As and "Save with encoding" encode the text as shown.

### 8.2 Line endings (F-4)

`EolStats` counts LF, CRLF and lone CR at load; the dominant one is the file's style (tie: CRLF if among the tied endings, else LF; contract v1.3, 2026-11-13). New documents use CRLF. *(v1.2 alignment, 2026-11-12; B7, B8, F-4)* A file with no line ending at all is a 0–0–0 tie, so the endings added to it are CRLF; it still ends without a final ending (B8). A new document ends with a final CRLF. Unchanged lines keep their own endings also inside edited blocks (§4.9). Behaviour during serialization is in §4.9. The status bar shows the style ("CRLF", "LF", or "Mixed (CRLF)"); clicking it offers the conversion command.

### 8.3 Atomic save (NF-4)

```
save(dest, bytes):
  1. if a file is bound: compare the disk stamp with the last known one; if different and not `force` -> "conflict"
  2. tmp = create a new file in dest's folder (tempfile, name ".~mdedit-XXXX.tmp"); write bytes; FlushFileBuffers
  3. dest exists     -> ReplaceFileW(dest, tmp, no backup, IGNORE_MERGE_ERRORS | IGNORE_ACL_ERRORS)
                        on failure -> MoveFileExW(tmp, dest, REPLACE_EXISTING | WRITE_THROUGH)
     dest is new     -> MoveFileExW(tmp, dest, WRITE_THROUGH)
  4. on any failure: delete tmp, leave dest untouched, report the error (read-only file -> offer Save As)
  5. record DiskStamp { modified time, length, hash of bytes }; delete the recovery copy; add to recent files
```

`ReplaceFileW` is the documented way to replace a document and keeps the original's creation time, ACLs, attributes and named streams (Verified). Its write-through flag is unsupported, which is why the temp file is flushed first. Microsoft's pages do not use the word "atomic"; the guarantee this design relies on is weaker and sufficient: at every moment either the old or the new complete file exists under the name. If the folder does not allow creating a temp file, the save falls back to writing the recovery copy first and then overwriting in place.

*(milestone 4 review fixes, 2026-11-14)* As built so far: steps 2 and 4 (a unique temp name created new, written, `sync_all` = `FlushFileBuffers`, then a rename; on failure the temp is deleted and the target untouched; a read-only target is refused first), in one function `mdedit_platform::fs::write_atomically` used by the application and the CLI emit server. Step 3's `ReplaceFileW` and step 5 come with milestone 5. The core splits the save into `Session::prepare_save` (emit, guard, encode; no state change) and `Session::commit_save`, which the host calls only after the write succeeded, so a failed write leaves encoding, original bytes, text, line-ending statistics and the lossy flag as they were; `mdedit_core::wire::save` runs prepare, write and commit for both hosts.

*(milestone 5, 2026-11-14)* As built: steps 1–5 as above, in `write_atomically` (temp name `.<name>.<pid>-<n>.mdedit-tmp`). Step 3 handles `ERROR_UNABLE_TO_MOVE_REPLACEMENT` (the old file is gone, the new one still has the temp name) by finishing the move and never deleting that temp file. Links (review F5), chosen as VS Code and Notepad behave, since both write through to the file: a **symbolic link** is followed to its target, which is replaced, so the link stays a link; a file with **more than one hard link** is written in place, so every name keeps seeing the same file — its new length is reserved first (a full disk fails before anything is overwritten), and the flushed temp file holds the complete new content until the in-place write is done (for that case the old-or-new guarantee becomes "the new content exists on disk in the temp file or under the name"). The disk stamp's hash is compared byte for byte whenever a change notification arrived and before every save; on a focus check equal length and time count as unchanged. The fallback "write the recovery copy first, then overwrite in place" for folders that refuse a temp file is not built: such a save fails with its error and the document stays dirty.

*(milestone 5 review fixes, 2026-11-14)* HRESULTs of the Win32 facility are mapped to their Win32 codes before classifying; `ERROR_UNABLE_TO_REMOVE_REPLACED` counts as in use. A file that cannot be replaced because another program holds it open with read and write sharing (but not delete) is written in place, as Notepad does, with the same safety copy as hard links; without write sharing the save fails as `in-use`. Once an in-place write has started, a failure keeps the flushed temporary file (the complete new content) and names it in the error; the next successful save removes it; temporary files left next to recent files are offered at the next start with the recovery copies, and Restore writes their text into a recovery copy before removing them. Residual risk of the in-place path: after a power loss in the middle of it the name holds a mix of old and new bytes; the new content is in the offered temporary file. The disk hash is FNV-1a (stable across Rust versions; it is stored in `meta.json`). A document bound to a name that had no file is watched from the start, and a save over a file that appeared there answers `conflict`. "Follow the new name" compares the renamed file's hash with the stamp: different bytes keep the old stamp (the next save answers `conflict`) and show the change bar.

### 8.4 External change detection (F-8)

`notify` 8.2.2 watches the file's parent folder non-recursively (its documentation recommends watching the parent; on Windows it uses `ReadDirectoryChangesW` and reports rename and delete of a child — Verified from source and tests). `notify-debouncer-full` 0.7.0 groups events for 300 ms and pairs rename events. On an event that names the document, and also whenever the window gains focus (for network drives, where notifications are unreliable), Rust compares the file with the recorded stamp:

- same length, time and hash → ignored (this also filters MDEdit's own saves);
- different content → `file-changed {modified}`; the info bar offers **Reload**. If the document is dirty the bar is a warning: "The file changed on disk and you have unsaved changes" with **Reload (discard my changes)**, **Keep mine** and **Save As…**; after "Keep mine" a later save reports `conflict` until confirmed;
- missing → `renamed` with the new path when the debouncer paired a rename, else `deleted`. The document stays open and becomes dirty; the bar offers **Save** (re-creates the file), **Save As** or, for a rename, **Follow the new name**.

**Reload is undoable.** `doc_reload` returns the new text and its parsed generation. In formatted view the webview applies it exactly like a raw → formatted handover (§5.1 steps 3–5: one history event made of a `BatchAttrStep` and a `ReplaceStep`); in raw view it is one CodeMirror transaction that replaces the changed middle. The reloaded state becomes the clean reference. Ctrl+Z brings back the discarded edits (the document is then dirty again). Only "Reopen with encoding" and opening a different file start a fresh state with an empty history.

*(milestone 5, 2026-11-14)* As built: `doc_reload` returns the new text (Rust has already made the file's bytes the session's original); the webview turns it into a document with `text_to_doc` and applies it as above. The watcher reports each change once (`file-changed {kind: "modified" | "deleted" | "renamed" | "unchanged", newPath?}`, "unchanged" when the file is back as MDEdit knows it, which removes the bar). A clean document is not reloaded silently: the bar offers Reload, as this section says.

*(fix round, 2026-11-15; whole-codebase review DI-5)* The deleted or renamed state lives in Rust (`Reported::Gone`): `session_init` reports it again (`fileGone`), so a reloaded page (a renderer crash) shows the bar again and the document stays unsaved, and closing still asks. Before, it lived only in the page and a reload came back clean.

### 8.5 Crash recovery (F-11)

- Location: `%LOCALAPPDATA%\MDEdit\recovery\<session-uuid>\` with `content.md` (always UTF-8), `meta.json` (`{originalPath, untitledName, encoding, eolPolicy, viewMode, savedStamp, updatedAt}`) and `lock`.
- The webview's `Checkpointer` starts two timers at the first unsaved change: 3 s idle (restarted by every change) and 20 s maximum. When either fires, and also when the window loses focus and before an export or print starts, it sends `recovery_checkpoint`. The copy is therefore never older than 20 s plus the call's duration, inside the 30 s the requirement allows.
- Rust serializes the snapshot (emit + guard, the same code as a save) and writes `content.md` by temp file and rename. The document's own file is never touched.
- The copy is deleted after a successful save and on a normal close.
- `lock` is held open with no sharing by the running process. At start, every recovery folder whose lock can be opened belongs to a crashed process; `session_init` reports them and the first window shows a dialog listing each document (name, folder, time) with **Restore** and **Discard**. A restored document opens in its own window, bound to its original path (or untitled), marked dirty, with the original encoding and line-ending settings; if the file on disk no longer matches `savedStamp`, the conflict bar of §8.4 is shown.
- If only the WebView2 render process dies (the `ProcessFailed` event; the host "must handle recovery", for example by `Reload` — Verified), the platform layer reloads the webview and `session_init` returns the last checkpoint with `restoredFrom`. What can be lost is stated in §15.
- *(milestone 5, 2026-11-14)* As built: a restored document is opened from its original file as it is on disk now, and the recovered text is applied on top of it as one unsaved, undoable change (Ctrl+Z shows the disk version); nothing is written until the user saves. `meta.json` holds `{originalPath, encoding, bom, forcedEncoding, eol, view, savedHash, updatedAt}`; when the file's hash differs from `savedHash` the bar says the file changed on disk since. The recovery folder is created at the first checkpoint, adopted by the restored session, and deleted on save, on every close the webview asks for, and when the document is back to the file's content. The dialog lists each document with Restore and Discard, plus Restore all, OK and Later; documents not decided stay on disk for the next start. Restored documents open by the rule of §12.3 (the first one into the untouched untitled window that asked). After a renderer crash `session_init` reports `restore` and the reloaded page fetches the last checkpoint with `doc_restore`.

- *(security fix round, 2026-11-15; whole-codebase review DI-1, DI-2, VA-3, VA-4)* **Interrupted saves at start.** The temporary files of interrupted saves next to recent files (`.<name>.<pid>-<n>.mdedit-tmp`, review F7) are looked for on a thread of its own, not on the main thread before the first window (a recent file on an unreachable share stalled the start, and a planted settings file could make every start contact a host). Recent files on network paths, network drives, or local paths that lead there through a link are skipped and never touched at start; each folder is listed once. A temporary is offered only if its name is exactly a temporary of that file name (`README` no longer takes `README.md`'s) and the user's own account owns it (file owner SID = the process token's user or default owner), so another person's file in a shared or synced folder is never restored as the user's; after a save, only this process's temporaries of exactly that file are removed. The first window's `session_init` waits at most 1.5 s for the scan; what it finds later is offered at the next start.
- *(fix round, part 3, 2026-11-15; review R2-2, R2-4)* **Only plain local drives, only recorded temporaries.** The scan visits only recent entries whose path is a plain local-drive path (`C:\…`: a `Disk` prefix and a root, on a drive `GetDriveTypeW` does not call remote, `links::plain_local_drive`) and whose folder does not lead to another computer through a link; verbatim, device, UNC and rooted-without-drive entries are skipped without being touched. The same filter applies to the recent list from any settings file (`recent::startup_list`); Open Recent still lists every entry. The owner check alone did not protect synced or extracted folders (their clients write files as the user's own account), followed reparse points, and was made at scan time while the file was read later. Now every document save records its temporary (full path and SHA-256 of the bytes) in `<local data>\saves` (beside `recovery`; an e2e build's own folder) before writing it, and removes the record when the temporary is renamed into place or deleted; a safety copy kept by a failed in-place write keeps its record (`mdedit-platform/src/journal.rs`). Only temporaries on plain local drives whose folder does not lead elsewhere through a link are recorded, and pruning asks whether a temporary still exists only under the same rule (review R3-2). A temporary is offered only when its record exists and its content still has the recorded hash, read through one handle opened with `FILE_FLAG_OPEN_REPARSE_POINT` and no write sharing: a name-surrogate reparse point (symbolic link, junction, mount point) is refused, a cloud-file placeholder (OneDrive) is not (review R3-1: the tag is read from the handle), and the owner is checked on that handle. Restoring reads it again the same way. Restoring or discarding removes the record; at start, records whose temporary is gone, unfinished records, and records older than 90 days are pruned. A save interrupted on another computer, or by another program, is no longer offered (its file stays on disk).
- *(milestone 5 review fixes, 2026-11-14)* A recovered copy of a file that is already open goes into that window when it was never changed; otherwise that window is focused and the copy stays for the next start. A page whose render process exits three times within a minute is not reloaded again; a native message says so and the recovery copy stays.

### 8.6 Recent files (F-9)

`settings.json` holds the ten most recent paths (compared case-insensitively), updated on open and save; File > Open Recent lists them and removes entries that no longer exist when chosen. When the file types are registered, each open and save also calls `SHAddToRecentDocs` with the application's AppUserModelID so that Windows fills the jump list (§12.2).

### 8.7 Dirty flag (F-7)

Each view has a clean reference: `savedPm` (a ProseMirror node) and `savedCm` (a CodeMirror `Text`). The document is dirty when the active view's document is not `eq` to its reference; both comparisons stop at shared structure and are cheap. Undoing back to the saved state clears the `*`.

- Load, save and reload set the active view's reference to its current document and clear the other view's.
- At a handover: if the document is clean, the newly active view's reference becomes its document right after the sync; if it is dirty, that view's reference stays unset and the document counts as dirty until the next save.

The webview reports changes of the flag with `session_set_dirty`; Rust sets the title (`*name — MDEdit`).

*(milestone 4, 2026-11-13)* As built: after a dirty handover the newly active view keeps the reference it had (it still names the file's content, because a save clears the other view's reference), instead of always being unset; so undoing a raw-view visit in formatted view clears the `*` again. The raw view's reference includes its line-ending state, so "Convert line endings" makes the document dirty and its undo clean. The title is written `*name - MDEdit` (hyphen, as `appTitle` and Notepad).

### 8.8 File types and size (F-1, F-10)

`.md`, `.markdown` and `.txt` are all parsed as Markdown. Open and Save dialogs filter on these. Files above 2 MB open in raw view (§7.5; exactly: more than 2,097,152 bytes on disk, B19). *(v1.2 alignment, 2026-11-12; B21)* A `.txt` file is parsed and saved exactly like a `.md` file; nothing in the core depends on the extension.

## 9. Images and security

### 9.1 Serving local images (IMG-1, NF-3)

The document is untrusted input. The webview gets no capability that hostile content could abuse: no file API, no network, no shell.

Images load through one custom protocol, registered with `register_asynchronous_uri_scheme_protocol("mdimg", …)`; on Windows the URL form is `http://mdimg.localhost/…` (Verified). This is request interception inside the webview, not a listening socket. The handler learns the calling window from `UriSchemeContext::webview_label()` (Verified), so no token is needed.

- `http://mdimg.localhost/local?src=<the src exactly as written, URL-encoded>`. Rust resolves it against the document's folder (absolute paths and `file:` URLs are accepted), opens the file read-only and sniffs the first bytes. Only PNG, JPEG, GIF, WebP, BMP, ICO, AVIF and SVG are served; anything else gets 403. The response carries the sniffed `Content-Type`, `X-Content-Type-Options: nosniff`, and for SVG a `Content-Security-Policy: sandbox` header. Only GET is answered.
- "The image files it references" is enforced by what the protocol is: only an image element can issue the request, scripts cannot run (CSP, sanitizer), and the content check means the protocol cannot be used to read any file that is not an image.
- **Network locations count as remote.** If the resolved path is a UNC path (`\\host\share\…`, `//host/…`, `file://host/…`) or lies on a remote drive (`GetDriveTypeW` = `DRIVE_REMOTE`), and the document itself is not on that same share or drive, the request is treated like a remote image (§9.2): refused until remote images are allowed. Opening such a path makes Windows contact the host, which a document must not be able to trigger (Assumed standard Windows behaviour; tested in milestone 1).
- *(security fix round, 2026-11-15; whole-codebase review SP-2)* **Network images of other computers are never loaded**, whatever "Load remote images" or the setting says: before, allowing remote images also opened `\\host\share\…` images on any host, and Windows sent that host the user's NTLM credentials; a document with only UNC images never even showed the bar. A UNC path, `//host/…`, `file://host/…`, a WebDAV form (`\\host@SSL\…`) or a path on a mapped network drive is opened only when the document is on that same share or drive. Such an image shows the placeholder, whose tooltip says that network images from other computers are blocked. The bar and the setting cover `http(s)` images only and now say "web images" ("Load web images", "Always load web images"); the setting key stays `alwaysLoadRemote`.
- *(security fix round, 2026-11-15; whole-codebase review VA-5)* **Links on the way count.** A local-looking image source or Ctrl+click link target (`images\a.png`) can lead to another computer through a symbolic link or junction on the way (`images\a.png` → `\\host\share\a.png`, or a linked folder). Before a local path is opened, each of its components is looked at from the root down with `symlink_metadata` (which does not follow the last component) and a link's target is read from its reparse data (`read_link`), stopping at the first target that is a network location (`mdedit-platform/src/windows/links.rs`); nothing on the network is contacted. Such a path is refused like any other network location of another computer, unless the document itself leads to that share or drive. Only name-surrogate reparse points (symbolic links, junctions) are followed; cloud-file placeholders (OneDrive) are not links.
- *(fix round, part 3, 2026-11-15; review R2-1)* **An allowlist of forms.** The network check recognised only UNC and `\\?\UNC\` forms; `\\?\unc\…` (lower case), `\\.\UNC\…`, `\\?\GLOBALROOT\Device\Mup\…`, `\Device\Mup\…` and other rooted forms passed as local, and the walk looked at them with `symlink_metadata`, which reaches the host. Now a path or link target counts as local only if it is relative, or rooted on a drive letter (`Disk` or `VerbatimDisk`) that is not a network drive (`links::form`, `stays_local`); everything else counts as leaving this computer: UNC in any case, verbatim and device paths, `\??\`, `\GLOBAL??\`, `\Device\…`, volume GUID paths, a rooted path without a drive, `C:x`. Each link target is classified before anything on it is looked at. The same classification decides `images::resolve` (a joined path of another form is refused), `protocol::local_path`, exports, Ctrl+click and the start-up scan.
- A missing or refused image shows the placeholder with the alt text (the node view listens for `error`).
- An untitled document has no folder; relative sources show the placeholder until the document is saved.

### 9.2 Remote images, paste and drop (IMG-2 to IMG-6)

- **Remote images never load directly**: the CSP has no remote image source. An `http(s)` source is requested as `http://mdimg.localhost/remote?u=<url>`. Rust answers 403 unless the session flag (set by "Load remote images", cleared when the window closes) or the setting "Always load remote images" is on. When allowed, Rust fetches with `ureq`: GET only, `http`/`https` only, at most 5 redirects, 10 s timeout, 20 MB limit, no cookies, no referrer, generic user agent, and the body must sniff as an image. Results are cached in memory per session. The webview knows from the sources alone that a document has remote images and shows the bar "This document contains remote images. **Load remote images**". This keeps the one permitted kind of network access in Rust (TC-4) and makes the block impossible to bypass from document content, including `<img>` in raw HTML, whose `src` the sanitizer rewrites to the protocol.
- *(security fix round, 2026-11-15; whole-codebase review VA-6)* **Only public web servers.** The fetcher never connects to this computer or the local network: loopback, private (RFC 1918, `fc00::/7`), link-local (`169.254/16`, `fe80::/10`), shared address space (CGNAT `100.64/10`), unspecified, multicast and broadcast addresses are refused, also as IPv4 inside IPv6 (mapped `::ffff:…`, compatible, NAT64, 6to4). The check runs on the first request and on every redirect, both on a literal address in the URL and in the resolver (ureq's, wrapped to drop such addresses, so a name that resolves there, also on a second lookup, is never connected to; a configured proxy may itself be local). Redirects are followed by MDEdit itself (at most 5, 10 s in all), never from `https` down to `http`. End-to-end builds allow loopback for their test server.
- *(fix round, part 3, 2026-11-15; review R2-5)* **Behind a proxy.** Through a configured proxy the proxy looks the name up, so the resolver's check does not apply; MDEdit looks the name up itself and refuses the fetch when any address is blocked, and now also when the lookup fails or gives no address. The local-use NAT64 prefix `64:ff9b:1::/48` (RFC 8215) is blocked whatever it carries. **Known limit, not fixed (review R3-4):** behind a proxy, a name whose DNS answer changes between MDEdit's lookup and the proxy's (DNS rebinding) can still make the proxy connect to an address inside its own network; MDEdit cannot see the proxy's answer. MDEdit does not try to close this; it stays a documented limit of web images behind a proxy.
- **Paste a bitmap** (IMG-2, IMG-3). The paste event exposes the image as a file. If the document is untitled, the webview first runs Save As and continues only if it succeeds. The bytes go to `image_save_pasted`; Rust converts to PNG if needed (`image` crate), writes `<document folder>/<images folder>/image-YYYYMMDD-HHMMSS[-n].png` (folder from settings, default `images`), and returns the relative path; the webview inserts the image node.
- **Drop.** Tauri's native drag-and-drop handler is left enabled, because it delivers real paths and the drop position (Verified: `DragDropEvent::Drop { paths, position }`). A dropped `.md`, `.markdown` or `.txt` file is opened (W-4). A dropped image file opens a small dialog: **Link to the file where it is** or **Copy it into the images folder**; `image_import` returns the source to insert at the drop position (`posAtCoords`). The price is that HTML5 drag and drop inside the page does not work on Windows while this handler is on (Verified (J): disabling the handler "is required to use HTML5 drag and drop APIs on the frontend on Windows"); moving text by dragging is therefore not available in v1 (cut and paste is).
- **Insert Image dialog** (IMG-4) and **image properties** (IMG-5) are HTML dialogs over the same node attributes: file (through `image_pick`) or URL, alt text, title, width. With a width the node's form is `html`; clearing it returns to Markdown form when no other `<img>` attributes are preserved. *(v1.2 alignment, 2026-11-12; B16)* The written forms — `title="…"` after `width`, unmanaged attributes kept in place, `![alt](src "title")` after the width is cleared — are those of §6.3.

*(milestone 7, 2026-11-14)* As built: `src-tauri/src/protocol.rs` (the protocol), `src-tauri/src/images.rs` (resolving a source, sniffing, the sources MDEdit writes, PNG from a clipboard DIB), `src-tauri/src/commands/images.rs`. The page never names a file (milestone 5 review F5): `image_pick` answers `{token, name}` and a dropped image arrives as `files-dropped {items: [{token, name}], x, y}`; `image_import {token, mode: "link" | "copy"}` answers the source to write, relative with `/` when the image is on the document's drive or share (`../` allowed, unsafe characters percent-encoded), else a `file:///` URL. Copy and pasted images go to the images folder of the settings (`imagesFolder`, default `images`, checked to stay inside the document's folder) under a free name; copying the same file twice reuses it. Deviations: (1) no `image` crate: a pasted screenshot arrives from WebView2 as PNG and is written as it is, other pasted image types keep their type, and Edit > Paste of a clipboard bitmap (no paste event) converts the DIB to PNG with the `png` crate (`image_paste_clipboard`); (2) a source that starts with `/` is resolved from the root of the document's drive; a query or fragment (`img.png?raw=true`) is not part of the file name; device paths (`\\?\`, `\\.\`) and drive-relative paths (`C:x`) are refused; files above 64 MB are not served; SVG gets `Content-Security-Policy: sandbox`. Remote images are fetched with `ureq` 3.5 (rustls) as described and cached per document; the bar is shown while a document has remote images (Markdown or `<img>` in HTML) and neither "Load remote images" nor the setting `alwaysLoadRemote` allows them. Ctrl+click on a link to a `.md`, `.markdown` or `.txt` file opens it (`link_open_file`, resolved by Rust): a path relative to the document's folder, an absolute local path or a `file:///` URL, or a path on the share the document is on; other network locations, device paths and other schemes are refused (review F14).

- *(fix round, 2026-11-15; whole-codebase review CF6, CF9)* **Workers and cache.** Web images have protocol workers of their own (6; local files 8), so slow fetches (up to 10 s each) never hold the workers that serve local images. Fetched web images are kept in one cache for all windows, keyed by the window's session and the URL, at most 64 MB in all, the least recently used dropped first; a window's entries go when it closes (`images::RemoteCache`).
- *(fix round, 2026-11-15; whole-codebase review CF3)* **Save As to another folder.** Relative images that showed from the old folder and do not resolve from the new one are counted (`images::left_behind`, from the saved text) and a bar says how many and why; nothing is copied. Local image URLs carry a folder counter, so the view asks again and shows each image as it resolves from the new folder.
- *(fix round, part 3, 2026-11-15; review R2-7)* The count is made after the session is released: `doc_save` collects the image sources and both folders under the lock, and `images::left_behind` (which looks at the files) runs on the blocking pool afterwards, so a slow or unreachable folder no longer holds the window's session.

### 9.3 HTML sanitization (MD-4, NF-3)

Two places turn document HTML into live or exported HTML; both use the same allow-list, kept in one JSON file that the build embeds on both sides, and both are run against one shared file of attack vectors in the tests. The list is GitHub's published one (html-pipeline's `SanitizationFilter` — Verified) plus `picture` and `source`. It excludes `script`, `style`, `iframe`, `object`, `embed`, `form` and inputs, all `on*` attributes, `style`, `class` and `id`; `href` allows `http`, `https`, `mailto` and relative URLs.

- **In the webview**: DOMPurify 3.4.17 with explicit `ALLOWED_TAGS` and `ALLOWED_ATTR` (its defaults allow `style`, `class`, `id`, forms and SVG — Verified — so defaults are not used), `ALLOW_DATA_ATTR: false`, and an `uponSanitizeAttribute` hook that rewrites every `img src` to the image protocol. Sanitized HTML is the only HTML ever assigned to `innerHTML`.
- **Inline HTML marks** are not inserted as HTML at all: `toDOM` creates the element from a fixed tag list and copies only allow-listed attributes.
- **In exports**: `ammonia` 4.2.4 with the same lists (`tags`, `tag_attributes`, `url_schemes`; an `attribute_filter` rewrites image sources).
- Links never navigate the webview: `on_navigation` rejects every URL except the application's own, new windows are denied. Ctrl+click on a link calls `open_external` (only `http`, `https`, `mailto`) or, for a relative link to a `.md`, `.markdown` or `.txt` file, `window_new`.

  *(milestone 19, 2026-12-26; BUG-010)* The application's own URLs are `http://tauri.localhost` without port or user information (scheme and host are compared, not the host alone), and `http://localhost:1420` in a debug build. Known limit: Tauri lets a URL through that its parser refuses, without asking.
- KaTeX runs with `trust: false`; Mermaid with `securityLevel: "strict"` (Verified: "HTML tags in the text are encoded and click functionality is disabled").

*(milestone 7, 2026-11-14)* As built: DOMPurify 3.4.17 with the allow-list in `ui/src/render/sanitize.json` (GitHub's tags and attributes, plus `picture`, `source`, `u`); every `img` / `source` `src` and `srcset` goes through the protocol (a source the protocol cannot show is removed), `href` only http, https, mailto, `#` and relative. The export side (`ammonia`) reads the same file in milestone 8.

### 9.4 Content security policy and capabilities

`app.security.csp` in `tauri.conf.json` (Tauri adds hashes and nonces for the bundled scripts and styles at build time — Verified):

```
default-src 'none';
script-src  'self';
style-src   'self' 'unsafe-inline';
img-src     'self' http://mdimg.localhost data: blob:;
font-src    'self' data:;
connect-src ipc: http://ipc.localhost;
object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'
```

- No remote origin appears anywhere, so the webview can load neither remote code nor remote images. Scripts stay strict, so even a sanitizer miss cannot execute.
- `style-src 'unsafe-inline'` is required because KaTeX output and Mermaid SVG use inline styles and the editors set inline styles; document HTML cannot use it, because the sanitizer removes `style` attributes and elements.
- `connect-src` is exactly Tauri's IPC endpoints.
- One capability file covers windows `doc-*` (capabilities accept glob patterns — Verified) and grants only the event permissions and MDEdit's own commands. No file-system, shell, HTTP or dialog permission is granted to the webview; `withGlobalTauri` is off.
- WebView2 settings applied by the platform layer through `with_webview` at window creation: `AreBrowserAcceleratorKeysEnabled` off (Tauri has no builder method for it — Verified (J); the setting keeps cut, copy, paste, select all and undo and removes F5, Ctrl+R, Ctrl+P, Ctrl+F and the zoom and DevTools keys), DevTools off in release builds, autofill and password saving off, the built-in error page off. The frontend also cancels those keys itself, in case a setting applies only after the next navigation (Assumed).
- The WebView2 user-data folder is set explicitly with `data_directory` to `%LOCALAPPDATA%\MDEdit\WebView2`.
- *(milestone 4 review fixes, 2026-11-14)* Built: `AreBrowserAcceleratorKeysEnabled` off (`mdedit_platform::windows`) and the frontend fallback for F5, Ctrl+R, Ctrl+P, Ctrl+F; the capability grants `core:event:default` only (an `e2e` build adds `core:window:allow-title` at run time for the tests); navigation outside the app's pages is refused, and `localhost` (the dev server) is allowed only in debug builds. `doc_payload` answers a reload with the document as last loaded or saved, so a reload by any route leaves a working window. DevTools, autofill and error-page settings are still to do (milestone 6).

*(milestone 6, 2026-11-14)* Built at window creation (`mdedit_platform::windows::apply_webview_settings`): the status bubble for links, the built-in error page, password saving, general autofill and WebView2's own zoom control are off; DevTools are off in release builds (on in debug and `e2e` builds, whose WebDriver needs them). New commands and what they accept: `settings_set {patch}` (only the keys of §11.5 the page has, checked and clamped; never the recent list or a path), `clipboard_read` (text and the fragment of "HTML Format"), `open_external {url}` (http, https, mailto; no control characters or quotes), `context_menu_spec {items}` (labels, ids, kinds; at most 64 items, three levels). In `e2e` builds only: `e2e_context_menu` (the last native menu as shown).

*(milestone 7, 2026-11-14)* `img-src` now names `http://mdimg.localhost` (the protocol); nothing else changed. The asset protocol is not enabled (no `protocol-asset` feature, no `assetProtocol` scope), so the page has no other way to a file; the end-to-end suite checks it (`run7.mjs security`). New commands, all checked: `parse_fragment {text}` (at most 8 MiB), `clipboard_write {html, delta}`, `image_pick`, `image_import {token, mode}`, `image_save_pasted` (raw body, only image bytes), `image_paste_clipboard`, `images_allow_remote`, `link_open_file {href}`; `settings_set` accepts `convertTyping`, `alwaysLoadRemote` and `imagesFolder`. In `e2e` builds only: `e2e_clipboard` (a store the clipboard commands use instead of the system clipboard when the app starts with `MDEDIT_E2E_FAKE_CLIPBOARD=1`) and `e2e_drop`.

## 10. Export and print

### 10.1 One pipeline, three back ends

```
snapshot ──► Rust: expected_tree() (formatted) or parse() (raw) ──► DocNode
DocNode  ──► export_html_body(): GitHub-structured HTML + a list of render jobs
                 render jobs ──► webview RenderService ──► results
                                   math:    KaTeX renderToString (HTML + MathML)      | PNG for DOCX
                                   diagram: mermaid.render, light theme -> SVG string | PNG for DOCX
                                   code:    highlightTree -> spans with pl-* classes
results  ──► Rust: assemble  ──► .html file   |   body for #print-root (PDF, print)   |   .docx
```

Rust owns the document-to-output mapping (TC-2); the webview contributes only the fragments that need a JavaScript library. `export_prepare` and `export_finish` are an ordinary request/response pair in each direction, so Rust never has to call into the webview and wait.

Because the tree comes from the delta directly (`expected_tree`), an export does not serialize Markdown first and always matches what is on screen. All exports use the light style (V-7): the export style sheet is the light GitHub sheet only, and diagrams are rendered again with the light Mermaid theme. Front matter and link definitions are not exported; a front-matter `title`, if present, becomes the document title, otherwise the first level-1 heading, otherwise the file name.

### 10.2 HTML (EX-1)

One file: `<!doctype html>`, charset, title, one `<style>` with `github-markdown-light.css`, the `pl-*` token colours and — only when the document has math — KaTeX's CSS with its WOFF2 fonts embedded as data URLs (about 260 KB before encoding — Verified from the package files). Body: `<article class="markdown-body">`. Math is KaTeX's pre-rendered HTML with MathML; diagrams are inline SVG; no scripts. Raw HTML passes through `ammonia`. Images, per the export dialog: **linked** (local sources rewritten relative to the exported file, or as `file:` URLs across drives; remote URLs unchanged) or **embedded** as base64 (remote ones only when remote loading is allowed; otherwise they stay linked). The file is written with the atomic save routine.

### 10.3 PDF (EX-2) and print (EX-4)

Both print the **main webview** with a print-only overlay, so no second webview is needed (whether `PrintToPdf` works on an invisible controller could not be verified by anyone; this design does not depend on it):

1. `export_prepare` with `format: "pdf"` or `"print"` returns the body HTML (images through the image protocol).
2. The webview passes it through DOMPurify once more, puts it into `<div id="print-root" data-theme="light">`, and waits for `document.fonts.ready` and for every image to decode (5 s limit).
3. Style: `@media screen { #print-root { display: none } }` and `@media print { #app { display: none } #print-root { display: block } }`, plus `@page { size: A4 | letter, portrait | landscape; margin: … }` from Page Setup.
4. PDF: `print_run {mode: "pdf"}` → `ICoreWebView2_7::PrintToPdf(path, settings)` with `PageWidth`/`PageHeight`, `Orientation`, the four margins and `ShouldPrintBackgrounds = TRUE` (fields Verified (J)). Print: `print_run {mode: "dialog"}` → `ICoreWebView2_16::ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER)`, the browser's print-preview dialog (Verified), where the user sets printer, paper size, orientation, margins and scale.
5. The overlay is removed when the PDF handler completes or on `afterprint`.

Header and footer (document title, page number): written as CSS page-margin boxes, which Chromium supports since version 131 (Verified (J)):

```css
@page { @top-center { content: "<title>"; }  @bottom-center { content: counter(page) " / " counter(pages); } }
```

With these, `ShouldPrintHeaderAndFooter` stays off. The fallback, if margin boxes do not reach PDF output in WebView2 (Assumed that they do), is the built-in header and footer with `HeaderTitle` set and `FooterUri` empty; that variant also prints the date and time, which cannot be removed (Verified (J): "The header consists of the date and time of printing, and the title of the page. The footer consists of the URI and page number.").

Page Setup (File > Page Setup) is an HTML dialog that stores size, orientation, margins and the two header/footer switches in the settings; the default size is Letter where the Windows locale's paper size says so, otherwise A4. Two limits come from the engine and are accepted by the requirements: the print dialog takes no settings from the host (Verified), so Page Setup reaches it only through `@page`; and Chromium applies CSS margins only while the dialog's margin setting is "Default" (Verified in Chromium source). Whether Edge's preview honours the CSS page size is Assumed and tested early (§16).

Second fallback, if the overlay itself prints unreliably: a separate, visible "Print preview" window holding only the export HTML, printed with the same two calls.

### 10.4 DOCX (EX-3)

`export::docx` walks the tree and builds the document with `docx-rs` 0.4.22 (capabilities Verified in its documentation and examples):

| Markdown | Word |
|---|---|
| Headings 1–6 | paragraphs with styles `Heading1`…`Heading6` (`Style::new`, `outline_lvl`) |
| Paragraph, soft break, hard break | paragraph; space; line break in the run |
| Bold, italic, strikethrough, underline | `Run::bold`, `italic`, `strike`, `underline("single")` |
| Subscript, superscript | `run_property.vert_align(SubScript / SuperScript)` |
| Inline code; code block | character style `CodeChar` (Consolas); paragraph style `Code` (Consolas, shading), one paragraph per line; no colours |
| Lists, nested; task items | `AbstractNumbering` + `Numbering` per list, `Paragraph::numbering(id, level)`, start number honoured; a ballot-box character (☐ / ☑) before task items |
| Tables | `Table` with a bold header row and per-column paragraph alignment |
| Links | `Hyperlink::new(url, External)` |
| Images | `Pic::new_with_dimensions`, read through the same resolver as the image protocol, scaled to the page width, honouring `width`; a blocked remote image becomes its alt text |
| Footnotes | `Run::add_footnote_reference(Footnote)` |
| Blockquote; alert | style `Quote`; `Quote` with a bold title line |
| Horizontal rule | empty paragraph with a bottom border |
| Math, Mermaid | PNG pictures (below) |
| Raw HTML | allow-listed inline tags mapped as above; other HTML blocks as their text content |
| Front matter, link definitions | omitted |

**Math and diagrams as images.** The webview rasterizes at twice the display size. Mermaid is rendered with `htmlLabels: false`, so its SVG contains only SVG text and is drawn to a canvas through an `Image`. KaTeX output is HTML, so it is drawn through an SVG `foreignObject` wrapper using `modern-screenshot` 4.7.0 (MIT), with the KaTeX fonts inlined as data URLs. Chromium does not taint the canvas for such an image when it is loaded from a `data:` URL (Verified in Chromium source), but that exemption carries a TODO, so the fallback is fixed now: `CallDevToolsProtocolMethod("Page.captureScreenshot", {clip, …})` on the element through the platform layer. If both fail, math in DOCX becomes its LaTeX source in the code style.

### 10.5 As built *(milestone 8, 2026-11-14)*

- **Source of every export.** Not `expected_tree` of the delta: the text a save would write right now (`Session::text_of` of the snapshot, so an open source editor's text, unsaved edits and the raw view are included), parsed again. Reason: milestone 7 review F11 (the view can show an ordered-list start the file does not have until the next save); the export therefore always equals what Save writes and what GitHub shows.
- **Commands** (all take tokens, never paths; milestone 5 review F5): `export_dialog {format}` (the native Save dialog; for HTML its combo box "Images: Embedded in the file / Linked (copied next to the file when outside its folder)"; the path stays in the session) → `export_prepare {snapshot, format, target?}` → the page renders the jobs (`ui/src/render/jobs.ts`, `raster.ts`) → `export_finish {id, results}` (HTML and DOCX written with the atomic save routine; PDF and print get the overlay's body) → `print_run {mode: "pdf" | "dialog", target?}`. In `e2e` builds only, a queued answer `{printer}` makes `print_run` print to that printer without the dialog (used with "Microsoft Print to PDF"; never a physical printer).
- **Images** (EX-1, IMG-6). Rust reads every image the document names (local files by the protocol's rules, remote ones from the session cache or fetched, only when remote images are allowed). Embedded: `data:` URLs. Linked: an image in or under the exported file's folder by its relative path; any other local image is copied into `<name>_files/` beside the file, so the HTML never points outside what the user exported; an allowed remote image keeps its URL. **Deviation from §10.2:** a remote image that is blocked is exported as the view's placeholder (its alt text), not as a link, in every format — the view's blocked-until-allowed rule, so an export never loads a tracker the user did not allow. Missing images and relative images of an untitled document are placeholders too.
- **Sanitizer.** `ammonia` (4.2.5 when built; 4.2.7 since M20, BUG-019, where the single letters `a`–`z` are also let through its scheme check, so that a drive path `C:/…` reaches MDEdit's own filter, BUG-020) with `sanitize.json`'s lists as generic attributes, DOMPurify's `FORBID_CONTENTS` as `clean_content_tags`, no `rel` added, comments stripped; `href` and image sources are decided as the view decides them. Image sources are rewritten after cleaning (ammonia's attribute filter must be `'static`, so it leaves a placeholder per source). Both sanitizers pass the shared vectors, and the end-to-end suite compares their output vector by vector.
- **Print and PDF** as §10.3, with: the overlay's light sheet is `github-markdown-light.css` and `ui/src/render/export.css` with `.markdown-body` rewritten to `#print-root` (the dark rules never match it); `print-color-adjust: exact` (the print dialog's "Background graphics" is off by default); `MediaSize = CUSTOM` when printing to a named printer (otherwise the printer's default paper wins). The page-side DOMPurify pass of step 2 uses DOMPurify's safe defaults minus `foreignObject` (it must keep KaTeX's classes and styles and the diagrams' SVG; the document's own HTML was already cleaned by Rust with the GitHub list).
- **Page Setup** is `pageSetup` in the settings: `{size: "a4" | "letter", landscape, margins: [top, right, bottom, left] in mm (0–60), header, footer}`; default paper from `LOCALE_IPAPERSIZE`, margins 20 mm, header (title) off, footer (page number) on. DOCX uses the same paper and margins.
- **DOCX: deviation.** Written directly as WordprocessingML (`mdedit-core/src/export/docx.rs`, a ZIP writer on `flate2` and `crc32fast`), not with `docx-rs`: pictures need their alt text (`wp:docPr descr`), footnotes need relationships of their own for links and pictures, heading links need bookmarks, and every list needs its own numbering with its start; each is a few lines of XML, and the result is checked over the whole C1 and C5 corpus (`tests/export_corpus.rs`) and in Word.
- **Rasterizing: deviation.** No `modern-screenshot`: the page measures KaTeX's HTML, serializes it as XHTML into a `foreignObject` with KaTeX's style sheet whose WOFF2 fonts are inlined (Vite `?inline`), and draws that `data:` SVG at twice its size; Mermaid's SVG (HTML labels off) is drawn the same way. Images Word does not show (SVG, WebP, AVIF, ICO) are sent by Rust as `data:` URLs and drawn the same way. Measured in milestone 8: the canvas is not tainted; the DevTools-screenshot fallback was not needed and is not built.
- **Title** of an export: front-matter `title`, else the first level-1 heading, else the file name without its extension (an untitled document: "Untitled").
- *(security fix round, 2026-11-15; whole-codebase review SP-1)* **Local images only from the document's folder.** HTML (embedded or linked), PDF and DOCX include a local image only when the file lies in the document's folder or below it, compared after `..` and links are resolved on disk (`export_images`, `inside_document_folder` in `commands/export.rs`). Images elsewhere (`../`, other folders, absolute paths, also hidden in `<details>` or drawn 1 px wide) are left out as placeholders, so a received document cannot make the user's export carry their other pictures; an untitled document exports no local image. The bar after the export says how many were left out and why (`outside` in `export_finish`'s answer; `placeholders` counts the other images not included, by distinct source). No new dialog. Print keeps what the view shows.
- *(milestone 8 review fixes, 2026-11-14)* Link targets in exports are URI references (GitHub's percent-encoding) and network locations (`\\host`, `//host`) are not links. The overlay writes all six page-margin boxes, empty where Page Setup shows nothing, so the print dialog's own header and footer stay out, and the window title is the export title while it is up. In print, tables are tables again and wrap, code wraps, and only rows, pictures, diagrams and formulas are kept whole. Rendered fragments are checked by structure (`export/inert.rs`). An export over an open document is refused. Render jobs yield in batches with progress and Cancel; a print of more than about 500 pages is asked about first (`PrintToPdf` takes about 30 ms a page at 6,000 pages).

## 11. UI shell

### 11.1 Menu bar: in the webview

**Decision: the menu bar is an HTML component in the webview, under the native title bar.** Reasons:

1. **Dark theme (V-7).** Win32 menus have no documented dark mode. Tauri's menu library draws a dark *bar* through undocumented window messages, and "the theme only affects the menu bar itself and not submenus or context menu" (Verified); pop-ups follow the Windows theme, not the application's manual override. A native menu therefore cannot satisfy a manual light/dark switch. The title bar itself is no problem: Tauri's `set_theme` sets the immersive dark-mode attribute on Windows 10 1809 and later (Verified from tao source).
2. **State reflection (UI-5).** Checked and enabled states depend on the selection, which lives in the webview. A native menu would need IPC on selection changes; an HTML menu reads the command registry directly.
3. **Keyboard.** Focus is inside the webview while editing; shortcuts, access keys and the editors' keymaps are one keymap in one place.
4. **Later platforms and languages (D-1, D-2).** One implementation, labels from the string file. On macOS the same menu model can feed Tauri's native menu.

What this costs and how it is done:

- Accessibility and keyboard (UI-7, NF-5): the component implements the WAI-ARIA menubar pattern (`role="menubar"`, `menu`, `menuitem`, `menuitemcheckbox`, roving focus, arrow keys, Home/End, Esc, type-ahead). Access keys are marked with `&` in the strings; pressing Alt underlines them and focuses the bar, Alt+letter opens a menu, F10 does the same as Alt. Each item shows its shortcut, taken from the command registry.
- Alt-key behaviour inside WebView2 is not documented (could not be verified). The first choice is to handle Alt in JavaScript with `preventDefault`; the fallback is `ICoreWebView2Controller::add_AcceleratorKeyPressed`, which fires for system keys and can mark them handled (Verified), forwarding Alt and F10 to the webview as a `command` event. Tested in milestone 1.
- Edit > Paste: §6.7.

The menus and items are exactly those of UI-1: **File** (New, Open, Open Recent, Save, Save As, Export ▸ HTML / PDF / DOCX, Page Setup, Print, Settings, Exit), **Edit** (Undo, Redo, Cut, Copy, Paste, Paste as Plain Text, Select All, Find, Replace), **Format** (Normal, Heading 1–6, Bold, Italic, Strikethrough, Underline, Subscript, Superscript, Inline Code, Quote, Bullet / Numbered / Task List, Indent, Outdent, Table ▸ rows, columns, alignment, Clear Formatting), **Insert** (Link, Image, Table, Code Block, Math, Diagram, Alert, Footnote, Horizontal Rule, Front Matter), **View** (Formatted / Raw, Zoom In / Out / Reset, Theme, Line Numbers, Word Wrap, Toolbar, Status Bar), **Help** (Keyboard Shortcuts, About).

*(milestone 6, 2026-11-14)* As built (`shell/menubar.ts`, `shell/menu.ts`): plain DOM components, not Svelte ones (the window's Svelte component only provides the hosts). Alt alone and F10 are decided on key-up (prototype P4) and focus the bar with the access keys underlined; Alt+letter opens a menu; Left / Right move between menus and into sub-menus; Esc steps back; type-ahead in menus. A menu that opens under a resting pointer does not select the item under it. Additions to UI-1: File keeps milestone 5's Save with Encoding, Reopen with Encoding and Close; Edit has Line Endings ▸ Windows (CRLF) / Unix (LF) (F-4's convert command); Format has Code Block (the paragraph style of CMD-5); View shows Formatted and Raw as two radio items (Ctrl+/ switches). The `AcceleratorKeyPressed` fallback was not needed.

### 11.2 Toolbar and status bar

- **Toolbar** (UI-2): one row, `role="toolbar"` with roving tabindex, in GitHub's order: Heading dropdown (Normal, H1–H6) · Bold, Italic, Strikethrough, Underline · Quote, Inline Code, Link · Bullet List, Numbered List, Task List · Table (grid picker), Image · Formatted/Raw toggle at the right end. Buttons bind to command ids; pressed and disabled states come from `isActive` / `isEnabled`, recomputed on selection change in an animation frame. In raw view the buttons stay enabled and insert Markdown syntax. View > Toolbar hides it.
- **Status bar** (UI-3): view mode (click toggles); line and column in raw view, word count in formatted view; encoding (click: Save with encoding… / Reopen with encoding…); line endings (click: Convert…); zoom (click: reset to 100%). It also shows transient notices, including the fidelity warning from the guard. View > Status Bar hides it.

*(milestone 6, 2026-11-14)* As built: toolbar `shell/toolbar.ts`, status bar `shell/statusbar.ts`. The status bar's fields: a transient notice, Ln / Col (raw view) or the word count (formatted view, at most twice a second), encoding, line endings, view mode, zoom. In raw view the toolbar's buttons write Markdown (`cm/format.ts`: `**`, `_`, `~~`, a backtick, `<ins>`, `<sub>`, `<sup>`, line prefixes, fences); the heading list says "Paragraph style" there.

### 11.3 Context menus (UI-4) and spelling suggestions (SP-2)

**Decision: the native WebView2 context menu, edited through `ICoreWebView2_11::add_ContextMenuRequested`.** The reason is a hard platform fact: on every stable SDK, spelling suggestions appear only in the browser-drawn menu. A host-drawn menu receives the suggestion items without their text ("If you are painting your own context menu, spellcheck is not yet supported" — Verified, WebView2Feedback #2340; the API that would allow it exists only in a prerelease SDK). The native menu also follows the application theme, because `set_theme` sets the profile's `PreferredColorScheme`, which "sets the color scheme for WebView2 UI like dialogs, prompts, and context menus" (Verified).

Flow:

1. The webview's `contextmenu` listener does not cancel the event. It finds what is under the pointer (table cell, image, link, alert, plain text) and sends `context_menu_spec {seq, items}`: the command items for that target, with labels from the string file, enabled and checked states, separators and sub-menus.
2. The platform layer's `ContextMenuRequested` handler takes a deferral and waits for that spec (up to 150 ms; without it the menu shows the default editing items only).
3. It edits `MenuItems`: keeps the spelling items (name `spellcheck`, compared without case) and `cut`, `copy`, `paste`; removes everything else (back, forward, reload, save as, print, share, inspect); appends the spec's items as custom items (`ICoreWebView2Environment9::CreateContextMenuItem` — Verified in webview2-com 0.39.1 — with a `CustomItemSelected` handler each); completes the deferral.
4. A chosen custom item is emitted as a `command` event; the webview runs it through the command registry.

Contents by target, as UI-4 lists them: table (insert / delete row and column, column alignment, delete table), image (Properties…), link (Edit…, Open, Remove), alert (type sub-menu, top-level alerts only), always Cut / Copy / Paste / Paste as Plain Text. Suggestions and the dictionary entry are whatever WebView2 puts there; that suggestions appear is Verified, that "Add to dictionary" appears could not be verified (§15).

Fallback if the deferral cannot be made to work: an HTML context menu for MDEdit's commands with a "Spelling…" entry that re-opens the native menu.

*(milestone 6, 2026-11-14)* As built: `mdedit_platform::windows::contextmenu`, as designed. WebView2's spelling items and Cut / Copy / Paste stay (they raise the page's clipboard events, so the editors handle them); Undo, Redo, Select All, Paste and Match Style, emoji, writing direction and every browser item go. The page's items follow a separator, with access keys chosen not to clash with Cut, Copy and Paste: Paste as Plain Text always; link Edit / Open / Remove; image Properties (milestone 7); table rows, columns, Column Alignment ▸, Delete Table; Alert Type ▸ for a top-level alert. Where neither WebView2 nor the page has an item (the menu bar, the status bar) no menu opens. Shift+F10 opens the menu at the caret, which makes these commands keyboard-reachable. The native menu follows the theme (end-to-end evidence: the dark menu is drawn dark). The 150 ms wait was never reached in the tests.

### 11.4 Dialogs and bars

HTML modal dialogs (focus-trapped, `role="dialog"`): Settings, Insert Link, Insert Image / Image Properties, Insert Table (grid picker), Page Setup, Export options, Keyboard Shortcuts, About, the save prompt (Save / Don't Save / Cancel), the recovery list. Non-modal `InfoBar`s under the toolbar: remote images, external change, large file opened in raw view, lossy decoding, stale registration, restored after a failure. Native dialogs are used only for file open and save and for failures before or outside the webview.

### 11.5 Settings

`Settings` (JSON, §12.4): `theme` (system / light / dark), `typingConversion` (bool), `imagesFolder` (default `images`), `alwaysLoadRemoteImages` (bool, default false), `raw: {lineNumbers, wordWrap}`, `showToolbar`, `showStatusBar`, `zoom`, `pageSetup`, `export: {htmlImages: "linked" | "embedded"}`, `window: {x, y, width, height, maximized}`, `recent: []`. The Settings dialog also holds the Register / Unregister / Repair commands (§12.1).

*(milestone 6, 2026-11-14)* As built: the Settings dialog has the theme, the zoom, the toolbar, the status bar, and the raw view's line numbers and word wrap; the settings of milestones 7–9 (typing conversion, images folder, remote images, export, page setup, registration) come with their features. `settings_set` applies a change to every window at once and saves it; other keys of the file are kept.

*(milestone 19, 2026-12-26)* The default of `raw.lineNumbers` is true (§6.9). The file holds only what the user changed; up to 0.1.0-rc.2 the Settings dialog wrote every field on OK, so a file from then can hold `lineNumbers: false` that nobody chose.

*(milestone 6 review fixes, 2026-11-14)* A settings file with a UTF-8 BOM is read. One that cannot be read is renamed to `….bak` (a free name; never overwritten) and defaults are used; the first window says so in a bar. If it cannot be renamed it is left alone and nothing is written to it that session. `settings_set` writes the file once per patch.

*(fix round, 2026-11-15; whole-codebase review CF4)* OK writes back only the fields changed in the dialog (compared with the values it opened with), so a theme or zoom changed meanwhile by a key or in another window stays.

### 11.6 Themes (V-6, V-7), zoom (V-8), high contrast

- **Theme.** `<html data-theme="light|dark">` selects the GitHub sheet (`github-markdown.css` supports the attribute — Verified in the package) and the shell's CSS variables. `view_set_theme` calls Tauri's `set_theme`, which also switches the title bar, `prefers-color-scheme` and WebView2's own UI. With "system", `None` is passed and the `theme-changed` event keeps the attribute in step. The profile is shared by all windows, so the theme is application-wide. Diagrams are rendered again on a theme change; KaTeX output follows the text colour. No user CSS is loaded (V-6).
- **Zoom.** `view_set_zoom` sets the WebView2 zoom factor (`Webview::set_zoom` → `SetZoomFactor` — Verified), clamped to 0.5–4.0. The built-in zoom keys are off (Tauri's default `zoomHotkeysEnabled: false` — Verified; the option "controls WebView2's `IsZoomControlEnabled` setting" — Verified (J)), so Ctrl+wheel, Ctrl+Plus and Ctrl+Minus are handled by the shell and nothing else changes the factor. Menu bar, toolbar, status bar and dialogs apply the inverse CSS `zoom` (standardized in Chromium 128 — Verified) so that only the document scales. This puts the engine's own, well-tested mechanism under the editors and the less-tested one under simple chrome. If the inverse zoom misbehaves, the fallback is to let the chrome scale with the page.
- **High contrast** (NF-5): `@media (forced-colors: active)` rules use system colour keywords for the shell; icons use `currentColor`; focus rings are never removed.

*(milestone 6, 2026-11-14)* As built: theme and zoom are application settings (`settings_set`; no `view_set_theme` / `view_set_zoom` commands). Theme: every window gets Tauri's `set_theme` (title bar, and WebView2's preferred colour scheme for the shared profile); the page follows `prefers-color-scheme`, as `github-markdown.css` does, and sets `data-theme` to the theme in effect; new windows are built with the theme. Zoom: `set_zoom` on every window, clamped to 0.5–4.0 in Rust, in the steps 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400 %; saved, so a new window and the next start use it. The chrome (menu bar, toolbar, find bar, info bars, status bar, pop-up menus, dialogs) carries `zoom: 1/factor`, and pop-up positions are divided by it. Ctrl+wheel is one step per notch.

### 11.7 Spell check (SP-1)

Spell checking is Chromium's, which on Windows uses the platform spell checker and the user's Windows languages (Verified for Chromium and Edge). It is on by default; MDEdit only scopes it with the `spellcheck` attribute (§6.9). There is no API to choose languages or list errors (Verified), which matches the requirement's decision to have no language selector. Three points are not settled by documentation and are tested in milestone 1: which languages WebView2 actually checks (reports conflict); that squiggles appear in CodeMirror's editable element under WebView2 (one 2026 report describes native spell check not applying to CodeMirror 6 on Chromium 152); and an open issue (runtime 153: no checking in a `contenteditable` after programmatic focus until the user clicks).

*(milestone 6 review fixes, 2026-11-14)* Spell checking in the end-to-end runs: suggestions appear for a word that was clicked into and then given a few seconds (prototype P4: whole-document checking starts after the user's first click and stops after a programmatic focus); a word corrected and restored by Undo was not offered again in the same run, and the reviewer saw no checking at all in three short runs of their own. The conditions are not pinned down beyond P4's; the dark-menu check now requires the suggestion on a fresh word. A manual check with a physical mouse remains on the milestone 10 checklist.

### 11.8 Strings (TC-7, UI-8)

All UI text is in `ui/src/strings/en.json` (flat keys; `&` marks access keys; `{name}` placeholders). The Rust side embeds the same file for the few texts it shows itself (native dialogs, the missing-runtime message) and reports errors as codes that the webview formats. Adding a language is adding a file and a setting.

*(milestone 6, 2026-11-14)* As built: every text of the window is in `en.json` (menus, commands, toolbar, status bar, find bar, dialogs, alert titles, aria labels, errors); the schema takes the alert titles from the window (`setAlertTitles`), so the contract driver needs no strings file. Context-menu labels go to Rust with their `&` access keys. A unit test checks that every command has its label and that access keys are unique in every menu and in the context menu.

*(milestone 6 review fixes, 2026-11-14)* Shortcut texts are built from key names in `en.json` (`key.ctrl`, `key.plus`, `key.numpadAdd` …), as are the zoom percentage and the find toggles' titles. Info bars are in the F6 cycle and their actions have access keys.

### 11.9 Accessibility (NF-5)

The formatted view is real semantic HTML (headings, lists, tables, links) inside `role="textbox" aria-multiline="true"`, so screen readers get structure; node views label their controls ("Formula", "Diagram", "Image: *alt*"); CodeMirror 6 provides its own screen-reader support. Menus, toolbar, dialogs and bars follow the ARIA patterns named above; dialogs trap focus and restore it. Every command has a menu item, and F6 moves between the panes, so everything is reachable by keyboard. One exception to the contrast rules, by the user's decision (V-2, CR-011): the raw view's line numbers are light grey, below 4.5:1; the end-to-end contrast check leaves out these numbers and nothing else.

## 12. Windows integration and platform layer

### 12.1 File associations (W-1, W-2)

"Register MDEdit for .md / .txt" writes, under `HKCU\Software\Classes` (per-user registration is the documented way to register for the current user only — Verified):

```
MDEdit.Document\                         (Default) = "Markdown Document";  AppUserModelID = "MDEdit.App"
MDEdit.Document\DefaultIcon              (Default) = "<exe path>,0"
MDEdit.Document\shell\open\command       (Default) = "<exe path>" "%1"
.md\OpenWithProgids                      MDEdit.Document = ""          (also .markdown and .txt)
Applications\mdedit.exe\shell\open\command   (Default) = "<exe path>" "%1"
Applications\mdedit.exe\SupportedTypes   .md, .markdown, .txt
```

and, so that Windows 11 can open the right settings page:

```
HKCU\Software\MDEdit\Capabilities                    ApplicationName, ApplicationDescription
HKCU\Software\MDEdit\Capabilities\FileAssociations   .md = MDEdit.Document   (also .markdown, .txt)
HKCU\Software\RegisteredApplications                 MDEdit = Software\MDEdit\Capabilities
```

followed by `SHChangeNotify(SHCNE_ASSOCCHANGED, …)`. Windows 10 and 11 do not let an application make itself the default (Verified); the command then opens Settings with `ms-settings:defaultapps?registeredAppUser=MDEdit` (supported from Windows 11 21H2 with the April 2023 update — Verified) and plain `ms-settings:defaultapps` elsewhere. "Unregister" removes exactly these keys and values. Because `SupportedTypes` is written, every extension gets its own `OpenWithProgids` entry; otherwise the shell's automatic handler registration is disabled and jump-list items would not appear (Verified, `SHAddToRecentDocs` remarks).

At start, `registration_status` reads the `open\command` value and compares its path with the running executable; if they differ, an info bar offers **Repair**, which rewrites the paths (W-2).

*(milestone 9, 2026-11-14)* As built: the keys and values are data (`mdedit-platform::shellreg`: `entries`, `removal`, `status`), applied by `windows::registry`; every name (classes key, application key, ProgID, `Applications` key, extensions, AppUserModelID) is a `Names` value, so tests use names and roots of their own. `status` is `Ok` only when every value is what this executable would write (a value someone removed also offers Repair); `Stale` names the executable the command points to. Unregister deletes MDEdit's own keys as trees, single values in the shared keys (`.ext\OpenWithProgids`, `RegisteredApplications`), and a shared key only when it is left with no value and no subkey. The Settings dialog has a **File types** group (status, "Register MDEdit for .md / .txt", "Unregister", "Default Apps…"); Register then opens the Default Apps page; Repair (the bar) does not, because the user's default-app choice names the ProgID, which does not change. The Windows build decides the Settings URI (`registeredAppUser` from build 22000). Unregister also empties the jump list.

*(milestone 9 review fixes, 2026-11-14)* `Stale` carries a reason: `moved` (the command names another executable) or incomplete (this executable, a value missing); the bar words each ("…from another location (path)" / "Part of MDEdit's registration … is missing"), and "Repaired" promises nothing about the default app (F2). The registered path is compared as a string first and opened (`canonicalize`) only when it is on a local drive (`GetDriveTypeW`, never UNC), so an unreachable share cannot block; the status is read once at start on its own thread (the first page waits for it, at most 5 s, off the main thread), cached, and refreshed after Register, Unregister and Repair; opening and saving read only the cache (F3). The `Applications` key is named after the running executable's file name (the shell's lookup key) and recorded in `Software\MDEdit\ApplicationsKey`; a repair from a renamed copy moves it (F9). Register records the shared keys it had to create (`Software\MDEdit\CreatedKeys`); Unregister deletes a shared key only when it is in that list and empty again (F8).

### 12.1a Testing the registration without the user's registration *(milestone 9, 2026-11-14)*

An `e2e` build never uses MDEdit's names: it registers `MDEditTest.Document` for `.mdetest` and `.mdetest2` (`Applications\mdedit-e2etest.exe`, `Software\MDEditTest`, AppUserModelID `MDEdit.Test`), by default under `HKCU\Software\MDEditTest\sandbox-<instance>` (never read by the shell), and with `MDEDIT_E2E_SHELL=1` in the real per-user classes key, where the shell sees them; the jump list and the URLs it would open (Settings, the WebView2 download page) are written to log files unless `MDEDIT_E2E_REAL_OPEN=1`. A `mdedit-e2e-env.json` next to an e2e executable supplies the test environment to processes the shell starts. The real-shell checks run only with `MDEDIT_E2E_SHELL_TESTS=1`, snapshot the per-user shell state before, and remove everything afterwards (`e2e/os-shellclean.ps1`). `SHAddToRecentDocs` is never called for real by the tests: on a full Recent list it evicts the user's oldest Recent items (found by experiment, see M9-REPORT), which cannot be undone exactly; seeing the jump list is a manual check. *(milestone 9 review fixes)* Every `run9.mjs` ends by removing what Windows recorded about the run's executables (`MuiCache` display names and Program Compatibility Assistant entries naming the run folder `mdedit-e2e9-*`, which Explorer writes late, so it looks again for half a minute), and compares a snapshot taken at its start (both caches always; the whole per-user shell state with the shell section) with one taken at its end; a leftover naming the run fails the suite. A marker file finds a killed run, and the next `run9.mjs` or `run5.mjs` cleans up.

### 12.2 Jump list (F-9)

`SetCurrentProcessExplicitAppUserModelID("MDEdit.App")` is called first thing in `main` ("before the application presents any UI" — Verified). On each open and save, when registered, `SHAddToRecentDocs(SHARD_APPIDINFO, …)` adds the file. Windows then shows the automatic Recent category, which requires only that the application is a registered handler for the type, not the default one (Verified). No custom tasks in v1.

*(milestone 9, 2026-11-14)* As built: "when registered" means `registration_status` is `Ok` for the running executable (a stale registration adds nothing: its jump-list items would start the old path). The calls run on one long-lived single-threaded COM thread of the platform (the shell finishes `SHAddToRecentDocs` on a thread of the calling process). Registering adds the open files at once. File > Open Recent > Clear and Unregister empty the jump list (`IApplicationDestinations::RemoveAllDestinations` for MDEdit's AppUserModelID only). Windows ignores files under `%TEMP%` for Recent items and jump lists.

### 12.3 One document per window (F-2), command line and shell opening (W-3, W-4)

- Windows are labelled `doc-<n>` and built with `WebviewWindowBuilder` from async code (building a window inside a synchronous command deadlocks on Windows — Verified (J)).
- `mdedit.exe [--raw] [file …]`. Each file gets a window; no file gives an untitled document. The first process handles its own arguments; later launches are forwarded by `tauri-plugin-single-instance`, whose callback receives the arguments and working directory of the second instance (Verified), and exit at once. Double-click and "Open with" arrive the same way through the registered command.
- Opening a file: if a window already has that path, it is focused; if the calling window holds an untouched untitled document, the file loads there; otherwise a new window is created. Ctrl+N always creates a new window.
- Window size and position (UI-6) are stored in the settings on move, resize and close; new windows are offset from the last one; restored geometry is checked against the work areas of the monitors present (`available_monitors`, `Monitor::work_area` — Verified). The process is per-monitor DPI aware version 2 by default (Verified from tao source).
- *(milestone 5, 2026-11-14)* As built: windows are labelled `doc-<n>` from 1; window geometry (UI-6) waits for milestone 9 (new windows take Windows' default position, which cascades). Markdown and text files dropped on a window open by the same rule (W-4; other dropped files are milestone 7's). Until the menu bar of milestone 6 exists, a one-item menu bar holds the File menu (New, Open, Open Recent, Save, Save As, Save with Encoding, Close, Exit).
- *(milestone 9, 2026-11-14)* As built (UI-6): the settings key `window` holds the outer rectangle in physical pixels and `maximized`; it is updated on move and resize (written after 0.5 s without further changes) and at once when a window is asked to close, so the last window closed gives the next start its place; a minimized window stores nothing, a maximized one only the flag. A new window is placed before it is shown (`mdedit-platform::geometry::place`): the stored rectangle stays where at least 120 × 24 pixels (at 96 DPI) of its title bar lie on a monitor's work area, limited to that work area; otherwise it is centred on the monitor it overlaps most, or on the primary one; with nothing stored, the default size is centred on the primary monitor. While other windows are open it is moved down and right by 32 pixels (at 96 DPI) per window already there, back to the work area's corner when it would leave it. A stored maximized window opens maximized (the flag is set before it is shown, so it does not flash). Per-monitor DPI awareness v2 is checked on the real window. *(milestone 9 review fixes)* A window maximized before it was ever moved stores only the flag and opens maximized over the default rectangle (F6); the delayed settings write runs on one debounce thread, not a thread per event (F7).

- *(fix round, 2026-11-15; whole-codebase review DI-4, CF5)* An untouched untitled window takes a file only if it is still untouched once the file is read (`Slot::fill_if`, checked under the session's lock); text typed meanwhile stays, and the file opens in a new window with the session already read. File drops (the `is_file` checks, holding dropped images, opening documents) run on a thread of their own, never on the main thread, so a session that is locked or loading, or a slow share, no longer stops every window.

### 12.4 Portable settings (W-5, TC-5)

`settings::locate()`: if `mdedit-settings.json` exists next to the executable, or that folder accepts a probe file, the settings live there (portable mode); otherwise in `%APPDATA%\MDEdit\settings.json`. *(security fix round, 2026-11-15; whole-codebase review VA-3, DI-3)* **Changed:** portable mode only when `mdedit-settings.json` already is a file next to the executable (the user creates it, an empty `{}` is enough); a writable folder no longer selects it. Before, a file planted beside an exe in Downloads was trusted (its `recent` entries were scanned at every start, which reached UNC hosts, and `alwaysLoadRemote` could be switched on), and the user's recent paths were written into such folders. A portable file the user made is used as it is. Only a missing file means "no settings yet": any other read error (locked by another program, no access) leaves the file alone, nothing is written that session, and the first window shows the existing "settings cannot be saved" bar (before, the defaults overwrote it at the next write). Writes are atomic; unknown keys are preserved; the file carries a schema version; other windows learn of changes through `settings-changed`. The recovery folder and WebView2's user-data folder are under `%LOCALAPPDATA%\MDEdit`, as W-5 accepts.

*(fix round, part 3, 2026-11-15; review R2-2)* **A planted portable file is refused.** An `mdedit-settings.json` next to the executable is not used when it carries the Mark of the Web (a `Zone.Identifier` alternate data stream: it came with a download or out of an archive extracted from one) or, on a volume that keeps owners (NTFS, ReFS: `FILE_PERSISTENT_ACLS`), when the user's own account does not own it; on FAT and exFAT, which record no owner, the owner check is skipped (review R3-3). The settings are then `%APPDATA%\MDEdit\settings.json`, and the first window shows a notice bar naming the refused file and the reason, "downloaded from the internet" or "owned by another account" (`portableNotice`, once per start). Whatever the source of the settings, start-up touches only recent entries that are plain local-drive paths (§8.5).

**DLL search** *(security fix round, 2026-11-15; whole-codebase review VA-2)*. A portable executable often sits in Downloads, where a planted DLL would be loaded from the executable's folder before System32 (`bcrypt.dll`, `bcryptprimitives.dll`, `dwmapi.dll` were static imports; `uxtheme.dll`, `dbghelp.dll` are loaded by name at run time). The executable is linked with `/DEPENDENTLOADFLAG:0x800` (System32 only), those three imports are delay-loaded (`/DELAYLOAD`, `delayimp.lib`; `src-tauri/build.rs`), and `main` first calls `SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32)` (`mdedit-platform/src/windows/dll.rs`), so every later load by a bare name searches System32 only. The remaining static imports are KnownDLLs, API sets, or `comctl32.dll` (side by side, from its manifest).

The product is the plain executable from `tauri build --no-bundle`: the frontend is embedded in the binary and, with the MSVC toolchain, the WebView2 loader is linked statically (both Verified). The C runtime is linked statically too (`-C target-feature=+crt-static`, Assumed to work with this dependency set; checked in milestone 1) so that no Visual C++ redistributable is needed. Expected size: 12–18 MB (Assumed; measured in milestone 1), mostly the compressed frontend (Mermaid's chunks are 5.4 MB before compression — Verified), inside NF-2. The executable has Tauri's placeholder icon (W-6) and is unsigned (NF-7).

### 12.5 Missing WebView2 runtime (TC-5)

Before building the Tauri application, `main` calls `tauri::webview_version()` (Verified: it wraps `GetAvailableCoreWebView2BrowserVersionString`; an error means no runtime). On error the platform layer shows a native dialog: what is missing, why, and a button that opens `https://developer.microsoft.com/microsoft-edge/webview2` (the official download page — Verified); then the process exits.

*(milestone 9, 2026-11-14)* As built: a `MessageBoxW` (error icon) with the explanation, the URL in the text, and "Open the download page now?" with Yes / No (Yes opens the page with the shell); the process then ends with exit code 1. The check runs after the AppUserModelID is set and before the single-instance plugin and any window. An `e2e` build simulates the missing runtime with `MDEDIT_E2E_NO_WEBVIEW=1`.

### 12.6 Platform abstraction (TC-6)

All Windows-specific code is in `mdedit-platform::windows`. The rest of the application sees one trait; an `unsupported` stub lets tests and non-Windows builds compile.

*(milestone 9, 2026-11-14)* As built: the trait carries the methods of this milestone (`set_app_identity`, `webview_runtime_missing_dialog` with the texts passed in, `registration_status`, `register_file_types`, `unregister_file_types`, `open_default_apps_settings`, `add_recent_document`, `clear_recent_documents`), implemented by `windows::shell::WindowsPlatform` and reached through `shellint::platform()`. The file, dialog, clipboard, print and WebView2 helpers of milestones 5–8 are still free functions of `mdedit-platform::windows` (they take window handles and WebView2 objects); moving them behind the trait is left for the first non-Windows port. Placement (`geometry`) and the registration data (`shellreg`) are platform-neutral modules of the crate.

```rust
pub trait Platform: Send + Sync {
    // start-up
    fn set_app_identity(&self);                                   // AppUserModelID
    fn webview_runtime_missing_dialog(&self, download_url: &str);
    fn system_ansi_encoding(&self) -> &'static encoding_rs::Encoding;
    fn default_paper_size(&self) -> PaperSize;
    fn local_data_dir(&self) -> PathBuf;                          // %LOCALAPPDATA%\MDEdit
    // files
    fn replace_file(&self, tmp: &Path, dest: &Path) -> io::Result<()>;
    fn is_network_path(&self, path: &Path) -> Option<NetworkRoot>;   // UNC host+share or remote drive (§9.1)
    fn save_dialog(&self, parent: &WindowHandle, opts: SaveDialogOptions) -> Option<SaveChoice>;   // path + encoding
    fn add_recent_document(&self, path: &Path);
    // shell registration
    fn registration_status(&self, exe: &Path) -> Registration;    // None | Ok | Stale { registered_exe }
    fn register_file_types(&self, exe: &Path) -> Result<()>;
    fn unregister_file_types(&self) -> Result<()>;
    fn open_default_apps_settings(&self) -> Result<()>;
    // webview extras (called inside Tauri's with_webview)
    fn harden_webview(&self, wv: &PlatformWebview);               // settings of §9.4, ProcessFailed handler, system keys
    fn install_context_menu(&self, wv: &PlatformWebview, bridge: Arc<ContextMenuBridge>);
    fn print_to_pdf(&self, wv: &PlatformWebview, path: &Path, page: &PageSetup, done: Box<dyn FnOnce(Result<()>) + Send>);
    fn show_print_dialog(&self, wv: &PlatformWebview) -> Result<()>;
    fn capture_region_png(&self, wv: &PlatformWebview, rect: Rect, scale: f64, done: Box<dyn FnOnce(Result<Vec<u8>>) + Send>);
    // clipboard
    fn clipboard_write_html(&self, html: &str, plain: &str) -> Result<()>;
    fn clipboard_read(&self) -> ClipboardContent;
}
```

Reaching WebView2 uses `WebviewWindow::with_webview`, whose `PlatformWebview::controller()` returns `ICoreWebView2Controller` on Windows, cast to `ICoreWebView2_7`, `_11`, `_16` and `ICoreWebView2Settings3` with `webview2-com` 0.39 (Verified on docs.rs for the Windows target).

### 12.7 Later features the design leaves room for

- **D-1 Linux and macOS.** `mdedit-core` and the whole frontend are platform-neutral. A new `Platform` implementation supplies: file-type registration (desktop file / Info.plist, mostly at packaging time), recent documents, printing and PDF through the platform webview's own API, the atomic replace (`rename`), and the context menu. The context menu is the one real difference: without WebView2's menu, those platforms get an HTML context menu and their webview's native spelling UI. The custom-protocol URL differs by platform (`mdimg://localhost/`), which is confined to one helper. Inverse CSS zoom and canvas rasterizing must be re-tested on WebKit.
- **D-2 Other languages.** A second strings file and a language setting; access keys are part of the strings. Nothing else holds text.
- **D-9 Split view.** Both views already exist side by side in memory. Split view shows both; the focused one is canonical and the other is refreshed by the same handover calls on a pause in typing (300 ms). Cost per refresh is one `doc_to_text` or `text_to_doc`; the non-undoable variant of the sync transaction is used for the passive pane.
- **D-10 Tabs.** A session is keyed by an id, not by a window; a window would hold several `DocController`s and pass the session id explicitly instead of relying on the window label. The image protocol would take the session id in the URL.
- **D-11 Outline pane.** Computed in the webview from the active editor: heading nodes of the ProseMirror document, or heading nodes of the Lezer tree in raw view, refreshed in an idle callback. Clicking scrolls to the position. No Rust involvement.
- Also not blocked: D-3 (each extension syntax is one row in §6.3 plus a parser option or pass), D-15 (whole-file normalization is "Tier B for every block", already used by test P4), D-16 (a per-document raw-only flag), D-17 (shortcuts and toolbar are data in the command registry).

## 13. Testing strategy (NF-6)

### 13.1 Corpus

| Set | Content | Source |
|---|---|---|
| C1 | The 652 CommonMark 0.31.2 examples, each as a document | `https://spec.commonmark.org/0.31.2/spec.json` |
| C2 | GFM extension examples: tables, strikethrough, autolinks, task lists | `test/spec.txt` and `test/extensions.txt` in github/cmark-gfm |
| C3 | pulldown-cmark's own example files for math, alerts and footnotes | its repository `specs/` folder |
| C4 | MDEdit golden files: one per row of §6.3, plus awkward combinations — nested containers, lazy continuation lines, tabs, mixed list markers, over-indented children of list items, tables with escaped pipes and short rows, reference definitions in every position, duplicate definitions, all seven kinds of HTML block, entities, unsupported syntaxes (MD-5), front-matter variants including `---` pairs in the middle of a document, nested alerts, empty links | written for the project; the 17 case files of experiment JE-1 (§18) are the seed |
| C5 | 20–50 real documents (READMEs and manuals with permissive licences), both hard-wrapped and not | collected once, frozen |
| C6 | Encoding and line-ending matrix: UTF-8, UTF-8 with BOM, UTF-16 LE/BE with and without BOM, windows-1252, windows-1251; LF, CRLF, CR, mixed; with and without final newline; several trailing blank lines; empty and whitespace-only files | generated |
| C7 | Performance documents: 500 KB of prose, 500 KB dominated by tables and lists, 500 KB as one paragraph without blank lines, 2 MB | generated |

### 13.2 Properties tested in the core (Rust; `insta` for golden output, `proptest`, `cargo-fuzz`)

| # | Property | Checked on |
|---|---|---|
| P1 | **Identity.** `emit(parse(t), $keep(root)) == t`, and at file level `encode(decode(bytes)) == bytes` through the save path. | C1–C6 |
| P2 | **Tiling.** For every container, body = Σ(lead + body of children) (+ tail); entries are ordered and nested; every lead is trivia; every verbatim atom's source slice equals its text. | C1–C6, fuzz |
| P3 | **No-op reassembly.** Emitting with the root opened (every top-level block a separate `$keep`), and with every container opened down to the leaves, gives `t`. This exercises leads, frames and separators without any edit. | C1–C6 |
| P4 | **Regeneration is sound.** With Tier B forced for every block, `parse(output) ≅ parse(t)`. Every failure is a serializer bug or goes on a short, reviewed list of inexpressible inputs. | C1–C5 |
| P5 | **Edit locality.** Random edits on the tree (insert, delete, replace text in a run; delete a whole marked run; toggle a mark over a range; toggle a checkbox; insert, delete, move a block; insert a block between kept siblings; insert a table row or column; change a heading level; indent or outdent an item; append a block at the end). Assert: the guard accepts; `parse(output) ≅ edited tree`; no `empty_span` in the output; all bytes outside the edited top-level block and its separators are unchanged; for pure text edits the guard passes at level 0 and the changed byte range lies inside the block. The share of edits served by Tier A, R, B and by each escalation level is reported as a quality metric; target: at least 99% of single-block edits accepted at level 0. | C1–C5 × generated edits |
| P6 | **Idempotence.** Save, rebase, save again: same bytes; after a rebase every block is pristine. | C4, C5 |
| P7 | **Minimal escaping (MD-5).** Golden list of texts that must be written unescaped (`[[link]]`, `==x==`, `:smile:`, `snake_case`, `2 * 3`, `C:\dir`, `#tag`, `1.5`, `<3`, `+1`, `a\|b` outside tables) and of texts that must be escaped, including `\$` for a dollar that would open or close math, `bob\@example.com` for an e-mail address that was not a link, and a space before the `\|` of a cell ending in a backslash (B13; v1.2 alignment, 2026-11-12). | golden |
| P8 | **Style inference (F-6).** Documents in each style; new emphasis, list, heading, fence, rule and table row follow the document. | golden |
| P9 | **Position maps.** Text offset → document probe → text offset is the identity on content positions and monotonic everywhere. | C4, C5 |
| P10 | **Line endings and encodings.** One edit in a mixed-ending file leaves every other line ending as it was; new lines use the dominant one; unmappable characters are detected. | C6 |
| P11 | **Dialect check.** Block structure from MDEdit's converter against `comrak` (a dev-dependency used only as an oracle for GitHub's parser) on the whole corpus; differences are listed and triaged. *(v1.2 alignment, 2026-11-12)* comrak with GitHub options is also the reference renderer of the contract's `equivalent_to` check (§13.6), so every difference that affects rendering is a potential `must` failure; where comrak departs from B14–B16 MDEdit follows the contract. | C1–C5 |
| P12 | **Sanitizers.** One file of XSS vectors through DOMPurify (with MDEdit's configuration) and through `ammonia`: no script, handler or remote reference survives in either. The image protocol refuses non-image content and gated network paths. | vectors |
| Fuzz | `parse` never panics on arbitrary bytes and satisfies P1 and P2; `emit` on arbitrary delta trees (structured with `arbitrary`) terminates within five passes and never panics. | continuous |

Golden files: the three worked examples of §4.10 and about 200 scripted edits are stored with their exact expected output.

### 13.3 Contract tests between Rust and the webview (Vitest, in Node, real ProseMirror schema)

For every corpus document the CLI dumps the JSON the application would send. The tests assert: `Node.fromJSON(schema, json).check()` passes; an `EditorState` with **all** plugins leaves the document `eq` to the loaded one (no silent mutation); `toDelta` of the untouched document is `$keep(root)`; the TypeScript types generated by `ts-rs` compile against the schema file.

**Editor-driven fuzz.** A Node harness applies random ProseMirror transactions (typing, mark toggles, splits, joins, list wrap/lift/sink, table commands, paste of slices, undo/redo) to corpus documents using the real schema and command functions, without a DOM. After each batch it sends `toDelta` to the CLI's emit server and asserts that the guard accepted and that the returned parse equals the editor document. This tests the shapes the real editor produces, which hand-built trees in P5 may miss.

### 13.4 Frontend unit tests (Vitest)

`BatchAttrStep` (apply, invert, map; with history — the scenarios of §5.4), the handover diff, the `eolMarks` field under edits, the dirty-flag rules of §8.7, input rules, the paste cleaners against captured HTML from Word, Chrome and Google Docs, command enabled/active states, the menu bar's keyboard model.

### 13.5 End-to-end tests

Tool: WebdriverIO with `@wdio/tauri-service`, which Tauri's documentation recommends and which runs an embedded WebDriver server in the application (Verified (J): "The recommended way to use it with Tauri is WebdriverIO and the @wdio/tauri-service"). The embedded driver is compiled only with a Cargo feature `e2e`, never into the shipped executable. Native dialogs are bypassed in that build by commands that take explicit paths.

Core flows:

1. Open each C4 and C6 file: title has no `*`; Save; the file's bytes are unchanged.
2. Type a word; save; a binary diff shows only that change.
3. Toggle views: the word at the caret is the same before and after; scroll anchor within one line.
4. Edit in formatted view, toggle, edit in raw view, toggle; undo everything from formatted view; save; bytes equal the original.
5. Click a task checkbox; insert a table row; save; compare with expected files (§4.10).
6. Modify the file from outside: the reload bar appears; with unsaved edits the conflict bar appears; Reload, then Ctrl+Z restores the discarded edits.
7. Kill the process after an edit and a wait; restart; the recovery dialog offers the document; Restore brings the edit back. Kill only the WebView2 renderer process: the window reloads with the last checkpoint.
8. Paste an image: the PNG exists in the images folder and the node points to it; untitled document: Save As is requested first.
9. Remote image and UNC image: a local test server receives no request until "Load remote images" is clicked.
10. Security: a document with `<script>`, `onerror=`, `<iframe>` and `javascript:` links sets no flag and requests nothing.
11. Export: HTML has no external references; DOCX unzips and its `document.xml` has the heading styles, a footnote and pictures; PDF exists with at least one page.
12. Performance (C7): open in under 2 s; typing latency (Event Timing, 95th percentile) under 50 ms; cold start under 1.5 s.
13. Accessibility: axe-core on the shell; a keyboard-only pass through every menu.

A manual checklist covers what automation cannot see: the print dialog, the Default Apps page, the jump list, a Narrator pass, a contrast theme.

*(milestone 4, 2026-11-13)* As built (`mdedit/e2e/`): WebdriverIO's `remote()` over **tauri-driver** and Microsoft Edge WebDriver of the installed WebView2 version — the `external` provider of `@wdio/tauri-service` — without the service itself. The service's default `embedded` provider (`tauri-plugin-wdio-webdriver` 1.5.1 in the app) was tried and rejected: it synthesizes untrusted DOM events and inserts text with `execCommand`, so a click does not place the caret in ProseMirror or CodeMirror and typed keys do not reach the editors; the service also requires `tauri-plugin-wdio`, `withGlobalTauri` and a frontend import, which the strict build should not carry. Edge WebDriver delivers trusted input. Because it starts the application itself and passes `args` to the WebView2 browser, not to the process, an `e2e` build (Cargo feature, never shipped) reads its command line from `MDEDIT_E2E_ARGS` and its WebView2 data folder from `MDEDIT_WEBVIEW_DATA`. `e2e/drivers.mjs` finds `tauri-driver` and downloads the matching Edge WebDriver once.

*(milestone 5, 2026-11-14)* The `e2e` build also takes its recovery folder from `MDEDIT_LOCAL_DATA`, its settings folder from `MDEDIT_SETTINGS_DIR` and a single-instance identifier from `MDEDIT_INSTANCE` (so a run never meets the user's MDEdit or another run), and has a command `e2e_dialog_answer` that answers the next native file dialog (Save As `{path, encoding?}` or `{cancel}`, Open `{paths}`) instead of showing it; the shipped build shows the real dialogs and has none of this. Closing a window in the tests is a `WM_CLOSE` posted to it (`e2e/os-close.ps1`), the message its close button sends.

*(milestone 5 review fixes, 2026-11-14)* Flow 1 runs on the C6 matrix and four C5 documents: the C4 golden set does not exist in `corpus/`.

### 13.6 Contract suite (`3-tests/`)

*(v1.2 alignment, 2026-11-12)* The binding behaviour tests are the case files of `3-tests/suite/` written against `3-tests/TEST-CONTRACT.md` v1.2; their expectations change only under the contract's own rule (contract §8). A runner, built in milestone 3 and extended in milestones 4–5, executes them without a DOM: it reads the input bytes, opens them through the real `decode` (with the case's `system_ansi`) and `parse`, loads the JSON into an `EditorState` with the real schema, plugins and command registry, and a CodeMirror `EditorState` for raw-view steps; it maps each step to the registry command a user would trigger (each step one closed history event, §5.4), saves through the real emit, guard, encode and save path into a temporary folder, and evaluates the checks of contract §6 (`equivalent_to` with comrak and GitHub options, as the contract defines it). It reuses the CLI emit server of §13.3. The suite runs in CI from milestone 3 on; `should` failures are reported as a quality metric next to the level-0 acceptance rate.

## 14. Requirement coverage

Status is "met by design" unless a row says **At risk**; details of every risk are in §15.

| ID | Where and how it is satisfied |
|---|---|
| TC-1 | Tauri 2.12 on WebView2; the runtime supports Windows 10 1809+ and 11; x64 MSVC target. ARM64 is a second build target with no code change, not built in v1. |
| TC-2 | `mdedit-core` (parse, slices, source map, serialization, guard, export) and `src-tauri` (files, encodings, OS) are Rust (§7.1). The webview never produces Markdown. |
| TC-3 | Tauri 2 + WebView2; toolbar, menus and both editors are TypeScript on ProseMirror and CodeMirror (§6, §11). |
| TC-4 | All assets bundled; the CSP has no remote origin (§9.4). The only network client is the remote-image fetcher in Rust, off until allowed; network file paths are gated the same way (§9.1, §9.2). |
| TC-5 | Single executable from `tauri build --no-bundle`, static loader and CRT (§12.4); runtime check with message and download link (§12.5). |
| TC-6 | Trait `Platform` in `mdedit-platform`; registry, jump list, PDF/print, context menu and spell-check hook, file replace, dialogs and clipboard are behind it (§12.6). |
| TC-7 | One strings file used by the webview and embedded by Rust (§11.8). |
| V-1 | The ProseMirror formatted view is created first for every document below 2 MB; every construct of §4 of the requirements renders and is edited in place (§6.2–6.4). |
| V-2 | CodeMirror 6 with Markdown highlighting, optional line numbers (on by default) and wrap, a line at the text's left edge, monospace font; it shows the exact text, with the original line endings carried by `eolMarks` (§4.9, §6.9). |
| V-3 | One command `view.toggle` bound to Ctrl+/, the View menu, the toolbar and the status bar (§5.1). |
| V-4 | Probes for selection and viewport mapped by `posmap` (§5.2, §5.3). Positions inside hidden syntax snap to the nearest content. |
| V-5 | All-or-nothing handover; per-view histories with one step per visit of the other view (§5.1, §5.4). Accepted limit: from the other view a visit is undone as one step. |
| V-6 | `github-markdown-css`; no user CSS (§11.6). |
| V-7 | `data-theme` + Tauri `set_theme`; system default with override; title bar and native menus follow (§11.6). Exports and print use the light sheet only (§10.1). |
| V-8 | WebView2 zoom factor 0.5–4.0 driven by Ctrl+wheel and Ctrl+Plus/Minus; reset from the View menu and the status bar; Ctrl+0 is not zoom (§11.6). **At risk** in one detail: the inverse zoom that keeps the chrome at constant size is assumed. |
| CM-1 | *(v1.2 alignment, 2026-11-12: the rows CM-1 to CMD-23 replace the former grouped rows "§4.1, §4.2", "§5.1", "§5.2".)* `heading{level, style}` from ATX and Setext; ATX closing sequence spliced verbatim or written with as many `#` as the level; a line break keeps a level 1–2 heading Setext, at levels 3–6 it is written as a space with a fidelity warning (§4.4, §4.6, §6.2, §6.3). |
| CM-2 | `paragraph`; lines joined by `softbreak` nodes, never re-wrapped (§6.3). |
| CM-3 | `softbreak` node and `hard_break{style}` with the source style as hint; backslash by default, `<br>` in table cells (§4.6, §6.3). |
| CM-4 | Marks `strong` and `em` with delimiter hints and the document's majority as default; `***`/`**_…_**` for both; intraword emphasis `*` (§4.5, §6.3). |
| CM-5 | Mark `code` with backtick-count hint; the run is longer than any run inside (§6.3). |
| CM-6 | `code_block{info, fence}` with language picker and Lezer colours; fenced and indented forms kept; fences lengthened in place when content would close them; an indented block that would break or become list content is written fenced (§4.4 step 2b, §4.5, §6.3, §6.4). |
| CM-7 | `blockquote` containers, nested; prefixes kept in leads and bodies, lazy lines included (§4.8). |
| CM-8 | `bullet_list`, `ordered_list`, `list_item` with marker and delimiter hints; untouched items never renumbered; new items numbered from their predecessor; nested lists at the parent's content column; adjacent same-type lists kept apart by switching the later marker (§4.4 step 2b, §4.6, §4.8, §6.6). |
| CM-9 | `horizontal_rule{raw}` written verbatim or as the document's rule text; respelled `***` where it would open front matter (§4.4 step 2b, §6.3). |
| CM-10 | Mark `link` with `form` and `label` hints: inline, reference, collapsed, shortcut, autolink; a reference link stays one while its label resolves to the same URL and title, a changed target becomes inline, a deleted definition rewrites its links inline with URL and title, definitions are never removed (§4.5, §4.8, §6.3). |
| CM-11 | `image{src, alt, title, width}` in Markdown, reference and `<img>` form; a lone `<img>` of MDEdit's form reads back as an image paragraph (§4.1, §6.3). |
| CM-12 | Escapes are non-verbatim atoms kept by Tier A; the minimal escaper writes one only where text would otherwise be syntax, `\$` and `\@` included (§4.1, §4.5). |
| CM-13 | Entities are non-verbatim atoms kept by Tier A; Tier B writes the character, and `&nbsp;` for every no-break space (§4.5, §6.3). |
| CM-14 | As MD-4. |
| GFM-1 | `table{aligns}` with `prosemirror-tables` commands and per-table style; cells spliced without re-padding; rows written by table commands aligned; `<br>` for breaks in cells; a space before the `\|` of a cell ending in a backslash (§4.5, §4.8, §4.10c). |
| GFM-2 | `list_item{checked}` with a clickable checkbox; toggling patches the three task bytes (§4.10b, §6.4). |
| GFM-3 | Mark `strike` with tilde-count hint (§6.3). |
| GFM-4 | MDEdit's own autolink pass (pulldown-cmark has none); bare form kept while valid; editing the text changes the destination; text that would become a link is broken with `\` (`www\.`, `\@`) (§4.1, §4.5, §6.3). |
| GFM-5 | `footnote_ref` and `footnote_def`; Insert > Footnote numbers per CMD-18 and appends the definition before trailing link definitions (§4.8). |
| MD-1 | `math_inline`, `math_block` with KaTeX and a source editor with live preview (§6.3, §6.4). |
| MD-2 | `diagram` node with Mermaid rendering and a source editor with live preview (§6.4). **At risk:** Mermaid under the strict CSP is assumed. |
| MD-3 | `front_matter` atom found by MDEdit's own rule (§4.1): collapsible, byte-exact when untouched, line-spliced when edited (§4.8). *(v1.2 alignment, 2026-11-12)* Starts at the first byte of the decoded text (after a BOM); delimiter lines exactly `---` (closing also `...`), no trailing spaces; empty front matter counts (§4.1). A rule that would open front matter is respelled (§4.4 step 2b). |
| MD-4 | `html_block` / inline HTML preserved as source; rendered through DOMPurify with GitHub's allow-list; source editor; only `<ins>`, `<sub>`, `<sup>`, `<img width>` are ever generated (§6.3, §9.3). |
| MD-5 | Unsupported syntaxes are plain text; Tier A never touches them; the minimal escaper leaves them alone in Tier B; golden test P7 (§4.5). Limit: at escalation level 3 one top-level block is escaped defensively. |
| MD-6 | Fenced `math` → `math_block{form:"fence"}`; dollar-backtick inline form → `math_inline{form:"code"}`; new formulas use `$` and `$$` (§6.3). |
| MD-7 | `alert` container from `BlockQuote(Some(kind))`; coloured callout at top level, as on GitHub; Insert > Alert; type changed from the context menu by patching the tag (§4.8, §6.4, §11.3). *(v1.2 alignment, 2026-11-12)* Type matched without case, marker alone on its line, space after `>` optional; decided by MDEdit's own rule (§4.1). |
| CMD-1 | *(v1.2 alignment, 2026-11-12)* Registry commands toggling `strong`, `em`, `strike`; written `**`, `*`, `~~` by default, or in the document's style (§4.6, §6.3, §6.6). |
| CMD-2 | `underline` mark, Ctrl+U, written `<ins>…</ins>`; an existing `<u>` keeps its tag (§6.3). |
| CMD-3 | `sub` / `sup` marks in the Format menu, no shortcut; `<sub>`, `<sup>` (§6.3, §11.1). |
| CMD-4 | Dropped by the requirements: no command, no mark; pasted colours, fonts and sizes have no parse rule and are discarded (§6.7). |
| CMD-5 | Heading dropdown and Format menu: Normal, Heading 1–6, Quote; the Code block style is its own command that keeps the block's lines as code lines (§6.6). Open point: UI-1's Format menu does not list Code block (§15). |
| CMD-6 | Bullet, numbered and task lists; Tab / Shift+Tab sink and lift with the contract's semantics; numbering per B3/B10 (§4.8, §6.6). |
| CMD-7 | No paragraph alignment; table column alignment through `table.attrs.aligns` and the delimiter row (§4.8, §6.4). |
| CMD-8 | Insert Image dialog over the `image` node (§9.2); written forms in §6.3. |
| CMD-9 | One find bar for both views, match case and whole word in both, regex in raw view only; Replace All is one undo entry (§5.4, §6.8). |
| CMD-10 | Clipboard handling of §6.7 (rich paste converted, `<ins>`/`<sub>`/`<sup>` kept, plain-text paste); undo and redo per view with one entry per command (§5.4). |
| CMD-11 | Print, print preview and Page Setup (§10.3). |
| CMD-12 | Clear Formatting removes `strong`, `em`, `strike`, `underline`, `sub`, `sup`, `code`; keeps text, links, images, math, footnote references and the block type (§6.6). |
| CMD-13 | Insert link (Ctrl+K) writes an inline link (§4.5, §6.3). |
| CMD-14 | Grid picker, row, column and alignment commands; rows they write are aligned in the table's style (§4.8, §4.10c, §11.3). |
| CMD-15 | Inline code (Ctrl+E), mark `code` (§6.3). |
| CMD-16 | Code block with language picker editing `info` (§6.4). |
| CMD-17 | Horizontal rule in the document's rule text, `---` by default (§4.6). |
| CMD-18 | Next free number = highest numeric label among references and definitions plus one; named labels ignored; definition appended at the end, before trailing link definitions (§4.8). |
| CMD-19 | Inline and block math with KaTeX source editors; new formulas `$…$` / `$$…$$`; existing forms kept; one undo entry per edit (§6.3, §6.4). |
| CMD-20 | Insert > Diagram from a template (§6.6). |
| CMD-21 | Insert > Alert, top-level `alert{kind:"note"}`; type from the context menu (§6.6, §11.3). |
| CMD-22 | Task list command and `[ ] ` input rule; checkbox toggled by click (§6.4, §6.5). |
| CMD-23 | Insert > Front Matter creates or focuses the `front_matter` node at position 0 (§6.6). |
| §5.3 | Input rules, switchable in settings (§6.5). |
| §5.5 | One keymap from the command registry with exactly the listed shortcuts, working in both views (§6.6). |
| SP-1 | Chromium's spell checker in both views (§11.7). **At risk** in three details: which languages WebView2 checks; squiggles in CodeMirror under WebView2; the programmatic-focus issue. All tested in milestone 1. |
| SP-2 | Native WebView2 context menu, which carries the suggestions (§11.3). **At risk:** "Add to dictionary" in that menu could not be verified; the deferral-based item injection is untested. |
| SP-3 | `spellcheck="false"` on code, math, URLs, front matter and other source nodes; decorations in raw view (§6.9). |
| IMG-1 | The image protocol resolves relative, absolute and (when allowed) remote sources; placeholder with alt text on failure (§9.1). |
| IMG-2 | Paste → `image_save_pasted` → PNG in the images folder with a unique name; drop → link-or-copy dialog (§9.2). Accepted limit: no drag-and-drop of content inside the editor. |
| IMG-3 | Untitled document: Save As runs before the paste continues (§9.2). |
| IMG-4 | Insert Image dialog; Markdown form without width, `<img>` form with width (§6.3, §9.2). *(v1.2 alignment, 2026-11-12)* A title is written as `title="…"` after `width`; a paragraph holding only such a tag reads back as an image paragraph (§4.1). |
| IMG-5 | Image Properties from the context menu; clearing the width returns to Markdown form (§9.2, §11.3). *(v1.2 alignment, 2026-11-12)* Editing an existing `<img>` rewrites only the managed attribute and keeps the others in place (§6.3). Open point: clearing the width of a tag with unmanaged attributes (§15). |
| IMG-6 | Remote requests are refused by Rust until the per-window flag or the global setting allows them; info bar; the flag ends with the window (§9.2). |
| F-1 | `.md`, `.markdown`, `.txt` in dialogs and registration; `.txt` goes through the same parser (§8.8). |
| F-2 | One window per session; a second file opens a new window through the single-instance callback (§12.3). |
| F-3 | Detection order BOM → UTF-16 heuristic → UTF-8 → ANSI code page *(v1.2 alignment, 2026-11-12: order corrected, UTF-16 thresholds of B9)*; original bytes and encoding kept; Save As encoding combo; Save As UTF-16 LE/BE writes a BOM, the UTF-8 answer to `needs-encoding-choice` writes none; status bar; unmappable check with UTF-8 offer; reopen with another encoding (§8.1). |
| F-4 | Original endings kept in verbatim bytes and through `eolMarks`; generated endings use the dominant style, CRLF for new files; conversion command; mixed files stay mixed where untouched (§4.9, §8.2). *(v1.2 alignment, 2026-11-12)* Unchanged lines keep their endings also inside rewritten blocks, the first part of a split line keeps the old ending (line-ending pass, §4.9); a file with no line ending gets CRLF; a new file ends with CRLF; an existing file without a final ending, an empty one included, keeps none (§4.4 tail rule). |
| F-5 | An unedited save writes the original bytes; pristine blocks are copied; changed blocks are spliced or regenerated; the guard verifies (§4.3–4.5). Limit: inside a block that must be regenerated, entities and unneeded escapes are normalized. *(v1.2 alignment, 2026-11-12)* Content back to the original by any means writes the original bytes (§4.3); where an untouched neighbour's bytes would change its meaning, the neighbour repairs of §4.4 step 2b make the smallest change, with a fidelity warning where none works. |
| F-6 | Hints on nodes, local context, `StyleProfile`, defaults (§4.5, §4.6). Limit: new links are always inline. |
| F-7 | Dirty = active document not `eq` to its clean reference; `session_set_dirty` sets the `*` in the title; close prompt (§8.7, §7.6). |
| F-8 | `notify` on the parent folder + stamp comparison + focus check; reload (undoable), conflict, delete and rename bars (§8.4). |
| F-9 | Ten recent files in settings; `SHAddToRecentDocs` when registered (§8.6, §12.2). |
| F-10 | No IPC per keystroke; budget in §7.5; files above 2 MB open in raw view with an offer to switch. **At risk** until milestone 1 measures DOM build time and typing latency at 500 KB in WebView2. |
| F-11 | Checkpoint at 3 s idle / 20 s maximum / window blur to `%LOCALAPPDATA%\MDEdit\recovery`; never touches the document's file; deleted on save and close; restore dialog at next start, untitled documents included (§8.5). Depends on the webview being responsive (§15). |
| EX-1 | Single HTML file, embedded light CSS, linked or base64 images, pre-rendered KaTeX, inline Mermaid SVG (§10.2). |
| EX-2 | `PrintToPdf` of the light print overlay with page size, orientation, margins; header/footer by CSS margin boxes with a built-in fallback (§10.3). **At risk:** margin boxes in WebView2 PDF output are assumed. |
| EX-3 | `docx-rs` mapping table; math and diagrams as PNG (§10.4). **At risk:** the rasterizing path is assumed, with a fixed fallback. |
| EX-4 | `ShowPrintUI` (browser print preview) on the print overlay; Page Setup through `@page` (§10.3). |
| UI-1 | HTML menu bar with exactly the listed menus (§11.1). |
| UI-2 | One toolbar row in GitHub's order with the view toggle at the right; every button is a registry command that also has a menu item; hideable (§11.2). |
| UI-3 | Status bar: mode, line/column or word count, encoding, line endings, zoom (§11.2). |
| UI-4 | Native WebView2 context menu with MDEdit's items per target plus the built-in spelling and clipboard items (§11.3). |
| UI-5 | `isActive` / `isEnabled` from the command registry, computed in the webview from the selection (§6.6, §11.2). |
| UI-6 | Geometry saved in settings and validated against monitors; per-monitor DPI v2 (§12.3). |
| UI-7 | Every command has a menu item; Alt access keys, shown shortcuts, F6 pane cycling (§11.1, §6.6). **At risk** in one detail: Alt handling inside WebView2 is undocumented; fallback through `AcceleratorKeyPressed`. |
| UI-8 | English strings file (§11.8). |
| W-1 | HKCU registration (ProgID, open command, OpenWithProgids, Applications, Capabilities), unregister, opens Default Apps (§12.1). |
| W-2 | `registration_status` at start; Repair bar (§12.1). |
| W-3 | `mdedit.exe [--raw] [file …]`, also when forwarded from a second launch (§12.3). |
| W-4 | Double-click and "Open with" through the registered command; file drop through Tauri's drag-and-drop event (§9.2, §12.3). |
| W-5 | Settings next to the executable when writable, else `%APPDATA%`; WebView2 data and recovery copies under `%LOCALAPPDATA%\MDEdit` (§12.4). |
| W-6 | Tauri's default placeholder icon. |
| NF-1 | Hidden window shown on first paint; file parsed during webview start-up; heavy libraries loaded on demand (§7.6). **At risk** until measured (dominated by WebView2 start). |
| NF-2 | Expected 12–18 MB (§12.4). **At risk** until measured in milestone 1 with the full bundle. |
| NF-3 | Sanitizer allow-list, strict CSP with no remote origins, image protocol with content sniffing and network-path gate, remote fetch in Rust behind the permission, no file or network capability in the webview (§9). |
| NF-4 | Temp file + flush + `ReplaceFileW` / `MoveFileExW` (§8.3). |
| NF-5 | Semantic editor DOM, ARIA patterns for menu, toolbar and dialogs, full keyboard access, forced-colors rules (§11.9, §11.6). |
| NF-6 | §13: properties P1–P12 on a corpus that includes the CommonMark and GFM examples; contract tests; editor-driven fuzz; end-to-end flows. |
| NF-7 | No signing or publishing steps in the build. SmartScreen may warn on other PCs. |

## 15. Assumptions and risks

Ranked, most dangerous first.

**1. A 500 KB document in ProseMirror meets F-10 inside WebView2.**
Assumed: DOM construction, layout and paint for about 8,000 blocks fit in the remaining 1–1.5 s, and typing stays under 50 ms with spell check on. Verified: only the parts outside the browser (parse, `JSON.parse`, `Node.fromJSON`). ProseMirror renders the whole document; forum users report spell check as a major typing cost on large documents; a single 500 KB paragraph is untested.
If wrong: F-10 fails in formatted view. Mitigations in order: `content-visibility: auto` on top-level blocks; lazy node views; spell check suspended above a size threshold with a status-bar notice; a lower threshold for opening in raw view.
Cheapest test: milestone 1 — load the C7 documents into the prototype window, record open time and Event Timing percentiles with spell check on and off.

**2. The structural weakness: the only live copy of the document is in the renderer process.**
A fact of the design, not an assumption. Consequences: (a) if the renderer crashes or hangs, edits since the last checkpoint — normally 3 s, at most 20 s — are lost; Rust cannot reconstruct them. (b) Rust cannot save, export or checkpoint by itself; every such action needs the webview to produce a snapshot, so a frozen webview delays them, and closing a window depends on the webview answering. (c) Word count, outline, formatting state and find live in TypeScript. (d) There are two definitions of the document shape, the Rust `DocNode` and the ProseMirror schema.
Mitigations: short checkpoint interval plus checkpoints on blur; automatic reload and restore on `ProcessFailed`; native fallback dialog on close; generated TypeScript types and the contract tests of §13.3.
Cheapest test: end-to-end flow 7, including killing only the renderer process.

**3. The serializer (Tier A, R, B, escaper) is correct often enough that the guard rarely escalates.**
Assumed. The guard turns serializer errors into visible, local loss of style instead of corruption, but frequent escalation would erode F-5. The guard cannot catch a difference that parser and tree both hide; the one known case (empty inline spans) is closed by the `empty_span` marker, and others may exist.
If wrong: more blocks than necessary are regenerated or defensively escaped.
Cheapest test: properties P4 and P5 and the editor-driven fuzz, with the level-0 acceptance rate as a tracked number, from milestone 1 on.

**4. pulldown-cmark stays exact beyond the inputs tried, and its dialect is close enough to GitHub's.**
Partly verified: 652 CommonMark examples tile; three independent sets of awkward inputs gave exact ranges, with the quirks listed in §4.1. Known deviations from GitHub: no extended autolinks (own pass), metadata blocks (option not used), nested alerts (rendered as quotes), and edge cases such as `a | b` over `- | -` being read as a table.
If wrong: a bad range breaks P1–P3 for that input (caught in tests, and at run time by the tiling and atom checks, which demote the region to an opaque block or disable Tier A); a dialect difference shows a construct differently from GitHub but does not damage the file.
Cheapest test: P1–P3 on all corpora; P11 against comrak.
*(v1.2 alignment, 2026-11-12)* The contract's `equivalent_to` check renders with comrak (GitHub options), not with pulldown-cmark, so a text the two parsers read differently can fail a `must` case although the guard accepted it; P11's list of differences is therefore also a list of contract risks, and the cases avoid the one known comrak/GitHub divergence (B13). Alerts (B15), front matter (B14) and the lone `<img>` (B16) are decided by MDEdit's own rules (§4.1), so how pulldown-cmark treats `[!note]`, `>[!NOTE]` or text after the marker (not checked) matters only for the source ranges, not for the result.

**5. Nothing changes the ProseMirror document on load, and the schema can hold everything the parser produces.**
Assumed. If a plugin or schema repair altered nodes, they would be re-serialized although the user did nothing.
Cheapest test: the contract test of §13.3 over the whole corpus, in milestone 1.

**6. Spell check behaves in WebView2 as the requirements expect.**
Verified: on by default in Chromium, uses the Windows spell checker; suggestions appear in the default context menu. Not verified: which languages are checked; whether "Add to dictionary" is offered; whether squiggles appear in CodeMirror's editable element; the programmatic-focus issue.
If wrong: SP-1 or SP-2 are only partly met, with no API to fix it from the host. Last-resort fallback: the Windows `ISpellChecker` API from Rust with editor decorations and own suggestion items — more work, and no longer "the checker built into WebView2", so it needs the product owner's agreement.
Cheapest test: a bare Tauri window with a `contenteditable`, a CodeMirror instance and two Windows languages installed; one hour.

**7. The native context menu can be edited in time.**
Assumed: the deferral in `ContextMenuRequested` can wait for the webview's item list without visible delay, and default items can be removed selectively.
If wrong: fallback in §11.3.
Cheapest test: the same bare window; half a day.

**8. Alt and F10 can drive an HTML menu bar inside WebView2.**
Not verifiable from documentation. Fallback: `AcceleratorKeyPressed` in the platform layer (Verified to fire for system keys). If that fails too, UI-7's Alt access keys are missing and a native menu would have to be reconsidered despite its theme limits.
Cheapest test: the bare window; two hours.

**9. Mermaid 12 runs under `script-src 'self'` (no `unsafe-eval`).**
Not verified by anyone. If wrong: MD-2 needs a looser policy. Fallback: render diagrams in a second, capability-less webview with a looser policy that returns SVG text, which is sanitized before use.
Cheapest test: load Mermaid under the CSP in milestone 1.

**10. Printing through an overlay in the main webview gives correct pages.**
Assumed: Edge's print preview honours `@page` size and margins; CSS margin boxes reach PDF output; very long overlays print reliably; the zoom factor does not affect print output.
If wrong: Page Setup affects PDF only (through the explicit settings) and the print dialog's own controls are used for printing; header and footer fall back to the built-in ones, which include the date; the overlay falls back to a visible print window.
Cheapest test: one day, any time after milestone 1.

**11. A network path in an image source makes Windows contact the host, and the gate of §9.1 closes that.**
Assumed from standard Windows behaviour. If the gate misses a path form, a document can cause an outbound SMB connection.
Cheapest test: end-to-end flow 9 with a UNC source and a packet capture.

**12. Math can be rasterized for DOCX through an SVG `foreignObject`.**
Verified in Chromium source, but the exemption is marked as temporary. Fallback fixed: DevTools-protocol screenshot; then LaTeX source as text.

**13. Zoom by WebView2 factor with inverse CSS zoom on the chrome.**
Assumed to lay out cleanly. Fallback: the chrome scales with the page.

**14. Theme propagation.** `set_theme` darkening the title bar and WebView2's own context menu is taken from documentation and source reading, not from a running window. If wrong: a light context menu in dark theme (cosmetic).

**15. `prosemirror-tables` is barely maintained, and `inline*` cells are untested.**
Only a small part is used; fallback is own commands and, for cell content, one hidden wrapper paragraph per cell.

**16. No drag-and-drop of text inside the page.**
Verified limitation of Tauri's native drop handler on Windows; accepted for v1. If wanted later: disable the handler and get file paths through WebView2's `postMessageWithAdditionalObjects`.

**17. Old generations are evicted.**
After many saves and a long undo, a restored block may belong to an evicted generation and is then regenerated instead of copied. Bounded by the 32 MB budget; affects only style, not content. *(fix round, 2026-11-15; whole-codebase review DC3)* No longer so: an evicted generation is parsed again from its kept text when named (§3.4); only beyond 64 MB of kept differences is a request refused instead.

**18. Toolchain and packaging.**
The installed Rust is 1.84.1; tauri 2.12.5 needs 1.90, so the toolchain must be updated first. Static CRT with this dependency set, executable size and cold start are Assumed. All settled at the start of milestone 1.

**19. `ReplaceFileW` semantics on unusual volumes.**
Not documented as atomic; network and FAT volumes may refuse it. Fallback to `MoveFileExW` is built in; the old-or-new guarantee is tested on NTFS only.

**20. Encoding heuristics** (UTF-16 without BOM; non-UTF-8 means ANSI) pick the right encoding. If wrong: mojibake on open; the status bar shows the guess and "Reopen with encoding" corrects it; no bytes change unless the user saves. *(v1.2 alignment, 2026-11-12)* The UTF-16 test now uses the contract's exact thresholds (B9, §8.1), so detection is defined; the risk is only that real files fall on the wrong side of a defined rule.

**21. The line-ending pass and the neighbour repairs** *(v1.2 alignment, 2026-11-12)* are new parts of the emitter (§4.4 step 2b, §4.9). Assumed: a line diff per rewritten region costs little next to the guard's parse, and the four repairs cover the cases the contract names; other losses of neighbour meaning fall to the guard, whose escalation is now limited to the differing top-level blocks. If wrong: a `must` locality check (B2) or a `must` line-ending check (B7) fails for some edit shape. Cheapest test: the EOL, BLK, LIST and TAIL areas of the contract suite (§13.6) and P5 with split, join and delete-between-lists edits on mixed-ending inputs, from milestone 3.

**22. Points the contract leaves open** *(v1.2 alignment, 2026-11-12)*, kept as designed and not to be tested with exact bytes: (a) clearing the width of an `<img>` that carries attributes MDEdit does not manage (the design keeps the `<img>` form without `width`, §6.3); (b) whether Clear Formatting removes `html_span` marks other than `<a>` (the design removes them, §6.6); (c) the exact closest text for a line break in a level 3–6 heading (the design writes a space, §4.4); (d) whether formatted-view Find/Replace finds matches inside source blocks (§6.8); (e) where the Code block paragraph style appears in the menus: CMD-5 places paragraph styles in the heading dropdown and the Format menu, UI-1's Format menu does not list it, and the toolbar dropdown of UI-2 lists only Normal and H1–H6; (f) whether a no-break space inserted by an in-place edit (Tier A) is written as `&nbsp;` (B5 binds only rewritten and new blocks; the design writes what was typed); (g) the number of a new item inserted before the first item of an ordered list.

## 16. Build plan

| # | Milestone | Ends with (demonstrable) | Size |
|---|---|---|---|
| 0 | **Toolchain.** Rust ≥ 1.90, workspace skeleton, CI, corpus C1 and C5 imported. | `cargo test` runs; an empty Tauri window builds with `tauri build --no-bundle`. | S |
| 1 | **Prototype of the most dangerous assumptions** (risks 1, 3–9, 11). (a) A bare Tauri window with Mermaid, KaTeX, ProseMirror and CodeMirror in the bundle, static CRT, strict CSP. (b) **Measurements in WebView2 first:** open time and typing latency at 500 KB (prose, tables, single paragraph), spell check on and off, with and without `content-visibility`; executable size; cold start; Mermaid under the CSP. (c) Core spine: front-matter cut, pulldown → tree + slices (`gap`, `line_prefix`, `body`), tiling and atom checks, `$keep` emission, Tier B for paragraphs, headings and lists, guard with `empty_span`; a CLI running P1–P4 on C1 and C5. (d) Prototype window: minimal schema with `sid`, baseline, delta; open → edit → save; the contract test. (e) Spikes in the same window: spell-check behaviour, context-menu deferral, Alt key, image protocol with the network-path gate. | Open any corpus file, change a paragraph, save, and a binary diff shows only that change. A table of F-10, NF-1 and NF-2 numbers. A go / adjust decision on each of the risks named. | L |
| 2 | Full parser converter and schema: every row of §6.3 renders; autolink pass; inline-HTML pairing; coverage blocks; nested alerts; contract tests over the corpus. | Every C4 file opens, looks right, and saves byte-identically. | L |
| 3 | Full emitter: Tier A for inline blocks, table rows and source blocks (with the empty-span and short-row rules); frames and `patch_frame`; the three separator branches; Tier R; style profile; four-level escalation (levels 0–3; post-contest, 2026-11-13); neighbour repairs and the line-ending pass (§4.4, §4.9; v1.2 alignment, 2026-11-12); P5–P11; editor-driven fuzz; fuzz targets; the contract-suite runner (§13.6). | The three worked examples of §4.10 pass as tests; the level-0 acceptance rate is reported. | L |
| 4 | Raw view and handover: CodeMirror, `eolMarks`, `doc_to_text` / `text_to_doc`, probes, `BatchAttrStep`, per-view histories, dirty-flag rules. | Toggle with stable caret and scroll; undo across toggles; end-to-end flows 3 and 4. | M |
| 5 | Files: encodings, Save As dialog with encoding, reopen with encoding, atomic save, watcher, undoable reload, recovery, recent list, multi-window, single instance, command line, large-file path. | End-to-end flows 1, 6, 7; a UTF-16 file with CRLF round-trips. | M |
| 6 | Shell: menu bar, toolbar, status bar, command registry, native context menu bridge, find bar, settings, themes, zoom, strings file. | Every command of UI-1 reachable by keyboard; theme switch; zoom range. | L |
| 7 | Editing features: tables, images (protocol, paste, drop, dialogs, remote block), math, diagram, HTML, front-matter and definition editors, input rules, paste conversion, clipboard as Markdown, footnotes, alerts. | A document using every feature of §4 of the requirements can be written from scratch in formatted view and reads correctly on GitHub. | L |
| 8 | Export and print: render jobs, HTML, print overlay, PDF, print dialog, Page Setup, DOCX with rasterized math and diagrams. The print spike (risk 10) is its first day and may be pulled forward. | The feature document exported to all three formats and printed. | M |
| 9 | Windows integration: registration, repair, Default Apps link, jump list, missing-runtime dialog, window geometry. | On a clean Windows machine: copy the exe, register, double-click a `.md` file, see the jump list; move the exe and get the repair prompt. | S |
| 10 | Hardening: accessibility pass, contrast themes, full end-to-end suite, performance gates, fuzzing time, P11 and P12 triage, manual checklist. | Release candidate with a results sheet for F-10, NF-1, NF-2. | M |

Milestones 2–3 and 4–6 can overlap once milestone 1 has fixed the interfaces of §7. If milestone 1 shows that ProseMirror cannot carry 500 KB even with all mitigations, the raw-view threshold is lowered and F-10's formatted-view target is reported as missed for that size; the architecture does not change.

## 17. Rejected decisions

**Rust owns the live document (the other ownership model).** Rust would hold the canonical source text and a parsed tree; ProseMirror would be an optimistic projection that reports the new state of changed blocks after every batch of keystrokes; Rust would turn that into minimal text splices, re-parse, verify, and send correcting patches; undo would be one splice history in Rust. Its advantages are real: Rust could save, checkpoint and export alone; a renderer crash would lose nothing; undo across views would be exact and fine-grained; untouched bytes are safe by construction. It was rejected for four reasons. (1) A WYSIWYG surface must own an editable model anyway, so that design has two live models that must agree after every batch, and its key assumption — that corrections from Rust are rare enough never to disturb typing, IME composition or the caret — has no evidence and sits on the typing path. (2) It needs an equivalence relation between editor states and Markdown, phantom blocks for states Markdown cannot express, a shadow of the editor's state, ID minting on both sides and a windowed re-parse; all of that is in addition to the same serializer this design needs. (3) Its file content depends on the path of intermediate editor states, because every batch is committed to the text (typing a trailing space, pausing and continuing leaves a stray space behind), whereas here the output is a function of the final document only. (4) Every batch carries the whole changed block and triggers a re-parse, which makes F-10 harder for large paragraphs. The present design gets most of the safety benefit from the 3-second checkpoint for a fraction of the complexity. Pieces of that design that do not depend on its ownership model were adopted: the run-time self-check of inline maps, undoable reload, the lossy-decode save rule, the comrak dialect test and the editor-driven fuzz test.

**Text-canonical "live preview" (raw text is the only model; the formatted view is the text editor with rendering decorations).** One model, one undo history, and byte-exact round trip for free: sections 4 and 5 would shrink to nothing. Rejected because it does not deliver V-1 as specified. The requirement is a view that is "fully rendered" and edited in place, with word-processor behaviour, tables with row and column commands, images, formulas and diagrams. In a decorated text editor the caret moves through hidden syntax, tables are either source or a widget with its own editing model, and every formatting command is a text transformation that must be right for all nesting cases; editors built this way show the source of the construct under the caret, which is a different product. It also makes a JavaScript Markdown parser the judge of what is a heading or a table, against TC-2, and the accessibility of a decorated text buffer is weaker than real headings, lists and tables. If F-10 or the serializer risk had no answer, this would be the fallback architecture.

**A pure-Rust UI without a webview (egui, iced, Slint and similar).** Contradicts TC-3. Independent of that: none offers a rich-text editing surface with tables, IME, platform spell check and screen-reader support at the level of a browser's `contenteditable`, and KaTeX and Mermaid are JavaScript libraries that would need a JavaScript engine or replacements.

**comrak as the parser.** Closest to GitHub (a port of cmark-gfm), exposes list and fence style, actively maintained. Rejected on measurements: four to five times slower than pulldown-cmark; three position defects in a small sample on 0.49 (the newest version that builds on the installed toolchain; the current 0.59 was not tested); reference definitions and reference style are not kept in the tree; its tracker lists inline source positions as an open problem. Positions are the foundation here. Kept as a test oracle.

**markdown-rs.** Best tree (definitions, reference kinds, exact offsets), but 1.6–2.6 s for 500 KB and no release since April 2025; no alerts.

**pulldown-cmark's YAML metadata option.** Rejected because it recognises a metadata block in the middle of a document (Measured), where GitHub reads a thematic break and a Setext heading. Replaced by a ten-line rule at byte 0.

**Parsing in the webview (markdown-it, remark) and serializing in TypeScript.** Would remove the Rust–TypeScript schema contract and one IPC round trip per save. Rejected because TC-2 puts parsing, source mapping and serialization in Rust, and because the guard wants a fast parser off the UI thread.

**A lossless concrete-syntax-tree parser, or tree-sitter-markdown.** None is mature for CommonMark and GFM (the only rowan-style candidate describes its API as early; tree-sitter-markdown warns against use where correctness matters).

**Tiptap or Milkdown instead of bare ProseMirror.** Tiptap's stock nodes would all need replacing to carry `sid` and hints, and its Markdown support is a different pipeline. Milkdown is built on remark in the webview, the opposite of Rust-side parsing. Both add a layer over the one library the design depends on.

**Change tracking instead of comparison.** Marking blocks dirty in an `appendTransaction` was rejected in favour of comparing with baseline nodes at save time: comparison needs no bookkeeping, cannot go stale, and recognises "changed and changed back" as unchanged (Measured).

**Identity without `sid` (a WeakMap from node objects to slices plus a tree diff).** Works for untouched nodes but loses the link on undo and on cut-and-paste. A hint attribute checked by equality is simpler and survives both.

**No rebase after save.** Simpler, but a document typed in one session would be sent whole in every checkpoint and re-serialized whole on every save.

**Inline splicing with mark deltas, and source reuse across paragraph splits and joins.** Would keep entities and escapes even when formatting changes inside a block. Rejected for v1: F-5 allows a changed block to be re-serialized, and this is the most intricate part of any serializer. Tier A stays text-only; the guard covers the rest.

**Re-serializing the whole top-level block on any change inside it.** Simplest correct serializer. Rejected because a one-word edit in a long nested list would rewrite the list's bullets, indentation and numbering. It remains escalation level 2.

**Hiding reference definitions from the formatted view.** Closer to GitHub's rendering, and they could not be deleted by accident. Rejected because the emitter writes exactly what is in the editor document; a block that is not in the document is a deleted block. They are shown collapsed instead, and deleting one is safe (dependent links become inline).

**A native menu bar.** Rejected for the theme limits described in §11.1 and because menu state would need IPC on selection changes.

**An HTML context menu.** Rejected because spelling suggestions cannot be shown in a host-drawn menu on any stable WebView2 SDK (§11.3). Kept as the fallback.

**Sanitizing display HTML in Rust and sending safe strings to the webview.** One sanitizer instead of two, but a round trip for every HTML render while editing, with no security gain under `script-src 'self'`.

**A per-document table of image keys so that the webview never sends a path.** Needs Rust to know the live document's images; the content-sniffing protocol with the network-path gate gives the same protection here.

**Loading remote images directly with a looser CSP.** Rejected: the block would rest on every image path in the application being careful; routing them through Rust makes the permission a single check and keeps the webview off the network entirely.

**A hidden second webview for PDF and print.** Rejected because printing from an invisible controller is unverified and the print dialog needs a visible owner. A visible print window is the second fallback.

**Printing the live editor DOM.** Would guarantee "looks the same", but needs the formatted view to be current even when raw view is active, dark-theme diagrams re-rendered in place, and editor decorations hidden; the export HTML already exists for EX-1.

**CSS `zoom` on the editor container.** Keeps the chrome unscaled without an inverse rule, but puts the less-tested mechanism under ProseMirror's and CodeMirror's coordinate arithmetic.

**The built-in PDF header and footer as the first choice.** Always prints date and time, which EX-2 does not ask for. Kept as the fallback.

**One process per document.** Natural isolation, but a full cold start per window, contention on the settings file, and a WebView2 user-data folder shared across processes with matching-options rules.

**highlight.js, Shiki or `syntect` for code colours.** Lezer parsers are already in the bundle for the raw view and GitHub's own token classes are already in the style sheet; one engine serves both views and the exports.

**MathJax for DOCX math images.** Produces clean SVG, but adds a second math engine whose output differs from what the user sees on screen.

**KaTeX 0.19.** Newest, but Mermaid 12.3.0 depends on `katex ^0.18.0`; two copies would ship.

**`tauri-specta` for typed commands.** Release candidates only for Tauri 2; `ts-rs` is stable and enough for the payload types.

**Whole-document normalization on save** (D-15) is the opposite of F-5 and stays postponed. *(post-contest, 2026-11-13)* Nothing regenerates the whole document on save: the former escalation level 4 did, and was removed because it broke B2.

## 18. Sources

### Experiments

| # | What | Result |
|---|---|---|
| E1 | Rust programs printing every node's byte range and source slice for comrak 0.49, pulldown-cmark 0.13.6 and markdown-rs 1.0.0 on two independent sets of awkward inputs (front matter, Setext headings, escapes, entities, three reference-link forms, lazy and nested quotes, alerts, nested task lists with CRLF, tables with escaped pipes, all code and math forms, HTML blocks, footnotes, lone-CR endings, no final newline). | pulldown-cmark: every range exact; collapsed link range excludes `[]`; no extended autolinks; container ranges include trailing blank lines. comrak 0.49: three position defects. markdown-rs: exact, coarse text nodes. |
| E2 | All 652 CommonMark examples through pulldown-cmark: are top-level ranges ordered, nested, and do the gaps hold only whitespace or reference definitions? | 652/652 ordered and nested. Two examples have non-blank gaps: duplicate reference definitions (handled by `raw_block`). Eight contain zero-width synthetic text events from partial tab expansion in code and HTML (those nodes take their source by line). |
| E3 | Node 24 with the real ProseMirror packages: 8,000-paragraph document (2.2 MB JSON, 639 KB of text). | `JSON.parse` 78 ms, `Node.fromJSON` 186 ms. After one keystroke 7,999 of 8,000 blocks are the same objects; pristine scan 3.5 ms. After undo the edited block is `eq` to the baseline. A split leaves two blocks with the same `sid`, both seen as changed. `BatchAttrStep` works as an undoable and as a non-undoable step under history. Two `html_span` marks coexist with `excludes: ""`. |
| E4 | Parse time for 500 KB (two independent runs). | Prose: pulldown-cmark 19–24 ms, comrak 91–126 ms, markdown-rs 1.6–2.6 s. Dense or pathological mix: 22–55 ms, 85–444 ms, 2.5–4.4 s. 2 MB prose: pulldown-cmark 105 ms. |
| JE-1 | Judge's check: pulldown-cmark 0.13.6 event dump for 17 adversarial files (quote in list item; over-indented children of a loose item; Setext and closed ATX headings; mixed CRLF/LF with hard breaks; table with `\|`, code and a short row; reference links with a duplicate definition; multi-paragraph footnote; unsupported syntaxes; HTML blocks next to paragraphs; trailing blank lines; nested and malformed alerts; empty links; math forms; `---` pairs mid-document). | Confirms E1, and adds the facts listed in §4.1 as (J): soft break = line ending only; missing table cells are zero-width outside the row; alerts are reported nested and without marker text; empty links yield contentless events; the YAML metadata option fires mid-document. |
| JE-2 | Judge's check: independent ProseMirror test (own schema and `BatchAttrStep`, 3,000 blocks, history plugin). | Confirms E3's identity, undo, split and rebase results, including nested blocks. |

Not run by anyone: anything inside a real WebView2 window.

### Web sources (checked 2026-11-11; (J) = also opened by the judge)

Parsers and Rust crates
- https://crates.io/api/v1/crates/pulldown-cmark · https://docs.rs/pulldown-cmark/0.13.6/pulldown_cmark/
- https://crates.io/api/v1/crates/comrak · https://github.com/kivikakk/comrak/issues?q=sourcepos
- https://crates.io/api/v1/crates/markdown · https://github.com/wooorm/markdown-rs
- https://crates.io/api/v1/crates/encoding_rs · https://docs.rs/encoding_rs · https://crates.io/api/v1/crates/codepage
- https://crates.io/api/v1/crates/notify · https://crates.io/api/v1/crates/notify-debouncer-full
- https://crates.io/api/v1/crates/tempfile · https://crates.io/api/v1/crates/arboard · https://crates.io/api/v1/crates/ureq
- https://crates.io/api/v1/crates/docx-rs · https://docs.rs/docx-rs/0.4.22/docx_rs/ · https://github.com/bokuweb/docx-rs
- https://docs.rs/ammonia/4.2.4/ammonia/struct.Builder.html
- https://crates.io/api/v1/crates/windows · https://crates.io/api/v1/crates/windows-registry
- https://crates.io/api/v1/crates/ts-rs · https://crates.io/api/v1/crates/similar · https://crates.io/api/v1/crates/insta · https://crates.io/api/v1/crates/proptest

Tauri
- https://crates.io/api/v1/crates/tauri (J: 2.12.5, MSRV 1.90, 3.0 alphas exist)
- https://docs.rs/tauri/latest/x86_64-pc-windows-msvc/tauri/webview/struct.WebviewWindowBuilder.html (J) · …/struct.PlatformWebview.html · …/struct.WebviewWindow.html · …/struct.Builder.html · …/struct.UriSchemeContext.html · …/enum.DragDropEvent.html · …/ipc/struct.Response.html · …/fn.webview_version.html
- https://v2.tauri.app/reference/config/ · https://v2.tauri.app/security/csp/ · https://v2.tauri.app/security/capabilities/
- https://v2.tauri.app/develop/calling-rust/ · https://v2.tauri.app/develop/calling-frontend/
- https://v2.tauri.app/plugin/single-instance/ · https://v2.tauri.app/reference/cli/ · https://v2.tauri.app/develop/tests/webdriver/ (J)
- https://docs.rs/webview2-com/0.39.1/webview2_com/Microsoft/Web/WebView2/Win32/struct.ICoreWebView2_16.html · …/struct.ICoreWebView2Environment9.html · …/struct.ICoreWebView2Settings3.html
- https://raw.githubusercontent.com/tauri-apps/muda/dev/CHANGELOG.md

WebView2 and Chromium
- https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2printsettings (J) · …/icorewebview2_7 · …/icorewebview2_16 · …/icorewebview2contextmenurequestedeventargs · …/icorewebview2contextmenuitem · …/icorewebview2controller · …/icorewebview2settings · …/icorewebview2profile
- https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/context-menus
- https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-related-events · …/concepts/distribution · …/concepts/user-data-folder
- https://github.com/MicrosoftEdge/WebView2Feedback/issues/2340 · /3543 · /5728 · https://github.com/MicrosoftEdge/WebView2Feedback/blob/main/specs/CustomContextMenuSpellcheck.md
- https://developer.chrome.com/blog/print-margins (J) · https://developer.chrome.com/release-notes/128 · https://developer.mozilla.org/en-US/docs/Web/CSS/content-visibility
- https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/modules/canvas/canvas2d/canvas_image_source_util.cc · …/components/printing/renderer/print_render_frame_helper.cc
- https://blogs.windows.com/blog/2020/05/28/improved-spellcheck-microsoft-edge-83/

Editor and rendering libraries
- https://registry.npmjs.org/ (prosemirror-model, -state, -view, -transform, -commands, -keymap, -history, -inputrules, -schema-list, -gapcursor, -tables, -search; @codemirror/state, view, commands, search, language, lang-markdown, language-data; @lezer/markdown; @lezer/highlight; katex; mermaid (J: 12.3.0 depends on `katex ^0.18.0`); dompurify; github-markdown-css; svelte; vite; vitest; modern-screenshot)
- https://prosemirror.net/docs/ref/ · https://code.haverbeke.berlin/prosemirror/prosemirror-history · https://github.com/ProseMirror/prosemirror-tables
- https://discuss.prosemirror.net/t/3679 · https://codemirror.net/docs/ref/ · https://discuss.codemirror.net/t/9886
- https://katex.org/docs/options.html · https://mermaid.js.org/config/usage.html · https://github.com/cure53/DOMPurify

Windows
- https://learn.microsoft.com/en-us/windows/win32/shell/fa-file-types · …/shell/app-registration · …/shell/default-programs · …/shell/appids
- https://learn.microsoft.com/en-us/windows/apps/develop/launch/launch-default-apps-settings
- https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shaddtorecentdocs · …/shobjidl_core/nf-shobjidl_core-setcurrentprocessexplicitappusermodelid · …/shobjidl_core/nn-shobjidl_core-ifiledialogcustomize · …/shobjidl_core/nn-shobjidl_core-icustomdestinationlist
- https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew · …/winbase/nf-winbase-movefileexw
- https://learn.microsoft.com/en-us/windows/win32/api/winnls/nf-winnls-getacp · https://learn.microsoft.com/en-us/windows/apps/design/globalizing/use-utf8-code-page

GitHub and Markdown
- https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax (J: "Alerts cannot be nested within other elements"; `<ins>`, `<sub>`, `<sup>`)
- https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/writing-mathematical-expressions
- https://docs.github.com/en/get-started/accessibility/keyboard-shortcuts
- https://github.com/gjtorikian/html-pipeline/blob/v2.14.3/lib/html/pipeline/sanitization_filter.rb
- https://spec.commonmark.org/0.31.2/spec.json · https://github.github.com/gfm/ · https://github.com/github/cmark-gfm/tree/master/test
- https://support.typora.io/Shortcut-Keys/

