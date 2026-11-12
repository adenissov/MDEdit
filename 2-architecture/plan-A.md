# MDEdit — Architecture Plan A: "Rust owns the document"

Date: 2026-11-11. Input: `1-requirements/REQUIREMENTS.md` (Draft v0.4). Stance: the Rust core holds the canonical document; the webview holds a projection.

Evidence marks used throughout: **(V: Sn)** = verified online, source number in §18; **(E: En)** = verified by a local experiment listed in §18; **(Assumed)** = not verified, carried as a risk in §15.

## 1. Summary

1. The canonical document is the **source text** (UTF-8, original line endings kept), held in a Rust per-document actor together with a parsed block tree, stable block IDs and a byte-accurate source map. The tree is always `parse(text)`; nothing else is ever saved.
2. The formatted view is ProseMirror and the raw view is CodeMirror 6. Both are projections. ProseMirror applies keystrokes locally (no IPC before paint) and reports the *resulting state* of changed blocks; Rust turns that into minimal text splices, re-parses, verifies the result against the intent, and either acknowledges or sends a correcting patch. Rust wins every disagreement.
3. An edit never re-serializes more than it must: unchanged blocks are never touched, a changed paragraph is spliced at the changed characters, a checkbox toggle changes one byte, a new table row adds one line. Everything is checked by a "serialize, re-parse, compare" loop before commit.
4. Undo/redo is one text-splice history in Rust, so it works across both views and across toggles by construction. Caret and scroll mapping between views goes through source byte offsets.
5. Parser: `pulldown-cmark` 0.13 with its offset iterator, chosen on experiment: exact byte ranges on every construct tested (LF and CRLF), 4–5× faster than comrak, and it keeps reference-link form. comrak and markdown-rs both failed the experiment (§17).
6. Everything outside the editing surface is Rust: files, encodings, atomic save, watcher, crash recovery, image serving, sanitizing, export. Windows-only code sits behind one `Platform` trait.

**Three main bets**
- **Bet 1:** an optimistic projection (ProseMirror) can be kept equivalent to a Rust-owned text model through state-based block diffs plus a tolerant equivalence relation, with corrections rare enough to be invisible. *Tested first, in milestone M1.*
- **Bet 2:** pulldown-cmark's byte offsets are accurate enough to splice source text at inline granularity. *Verified by experiment on awkward input; guarded at run time by a self-check and by the verify loop.*
- **Bet 3:** ProseMirror renders and edits a 500 KB document within F-10's limits inside WebView2. *Unverified; measured in M1; levers and fallback in §7.6.*

## 2. Architecture overview

### 2.1 Processes and components

```
┌──────────────────────────── mdedit.exe (one process, single instance) ─────────────────────────────┐
│                                                                                                    │
│  Tauri 2 runtime (main thread: windows, event loop, WebView2 COM calls)                            │
│                                                                                                    │
│  app shell (Rust)                         md-core (pure Rust, no OS, no Tauri)                     │
│  ┌───────────────────────────┐            ┌──────────────────────────────────────────────┐         │
│  │ WindowRegistry            │            │ SourceText  Tree  SourceMap  BlockIds        │         │
│  │ DocRegistry ──────────────┼── owns ──► │ parse (pulldown-cmark adapter)               │         │
│  │   DocumentActor (1/doc) ──┼── uses ──► │ project / apply ops / emit splices / verify  │         │
│  │ Settings, Recent, Recovery│            │ History (undo/redo)  StyleProfile            │         │
│  │ FileWatcher (notify)      │            │ sanitize (ammonia)   render_html             │         │
│  │ mdimg:// protocol handler │            └──────────────────────────────────────────────┘         │
│  │ Export orchestrator       │            md-export (HTML assembly, DOCX via docx-rs)              │
│  │ Tauri commands / events   │            md-platform (trait Platform; windows impl)               │
│  └───────────▲───────────────┘                                                                     │
│              │ invoke (JSON / raw bytes), Channel, events                                          │
└──────────────┼─────────────────────────────────────────────────────────────────────────────────────┘
               │
┌──────────────┴──────────── WebView2 (browser + renderer processes, shared user-data folder) ───────┐
│  One webview per document window (TypeScript)             One hidden "export" webview (on demand)  │
│  ┌────────────────────────────────────────────────┐       ┌────────────────────────────────────┐   │
│  │ shell: menu bar, toolbar, status bar, dialogs  │       │ static renderer, light theme:      │   │
│  │ command registry + keymap + strings            │       │ KaTeX, Mermaid, code highlighting  │   │
│  │ formatted view: ProseMirror  (projection)      │       │ → HTML string / PNGs / PrintToPdf  │   │
│  │ raw view: CodeMirror 6       (projection)      │       │   / print dialog                   │   │
│  │ sync layer: diff → ops, ack/patch applier      │       └────────────────────────────────────┘   │
│  └────────────────────────────────────────────────┘                                                │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **One OS process, many windows.** Each document window has its own webview; all share one WebView2 environment. A second launch (`mdedit.exe other.md`, double-click, "Open with") is forwarded to the running process by `tauri-plugin-single-instance` 2.5.5 **(V: S19, S24)** and opens a new window (F-2). This gives fast second windows, one owner for settings and the recent list, and a registry that can focus the window that already has a file open.
- **One actor per document.** `DocumentActor` is a task that owns a `Document` and processes messages from an mpsc queue in order. Tauri commands are thin async functions that post a message and await a oneshot reply. There are no locks around document state, and ordering is total. Each actor runs inside `catch_unwind`; a panic in one document closes that window with a recovery copy and leaves the others alive.
- **Heavy work runs on snapshots.** Export and the idle full-parse audit take a cheap snapshot (`Arc`-shared blocks plus a clone of the text) and run on the blocking pool.

### 2.2 Who owns what

| Thing | Owner | Notes |
|---|---|---|
| Source text, tree, block IDs, source map, style profile | Rust `Document` | The only source of truth. |
| Undo/redo history, dirty flag, revision counter | Rust `Document` | One history for both views. |
| What is written to disk and to the recovery copy | Rust | Always `encode(text)`; the webview is never asked for content at save time. |
| Projection of the document (ProseMirror doc, CodeMirror doc) | Webview | Replaceable at any time from Rust (`resync`). |
| Selection, scroll position, IME composition, focus | Webview | Reported to Rust with each edit batch and on view switch. |
| Formatting state for toolbar/menus (UI-5), line/column, find state | Webview | Derived locally from the projection; no IPC. |
| Interactive editing commands (bold, list, table operations, typing rules) | Webview executes, Rust decides | Run optimistically in ProseMirror; the resulting state goes through `doc_apply`. |
| Files, encodings, images on disk, network, registry, printing | Rust | The webview has no file or network access (§9). |
| UI strings | Rust (`resources/strings.en.json`, served at bootstrap) | One file for both sides (TC-7). |

### 2.3 Life of an edit (formatted view)

```
key press ─► ProseMirror transaction (local, painted within the frame)
             └─► sync plugin: diff(lastSentDoc, currentDoc) ─► EditBatch{base_rev, ops, sel}
                   (one batch in flight; later transactions coalesce into the next batch)
                                 │ invoke("doc_apply")
                                 ▼
DocumentActor: ops ─► intended tree ─► text splices ─► apply to text ─► re-parse ─► verify ≈ intent
               ├─ equal:      commit, history entry, rev+1 ─► Ack{rev, patches: []}
               └─ not equal:  fall back (coarser re-serialization) … last resort: commit what the
                              text parses to ─► Ack{rev, patches: [corrections]} ─► webview applies
```

## 3. Document model and source of truth

### 3.1 The canonical document

The canonical document is `SourceText`: the file's content decoded to UTF-8, **including its original line endings and every byte of whitespace**. The parsed tree is a cache over it, the block IDs are annotations on the tree, and the two editors show projections. Saving writes `encode(text)` and nothing else. The stance's "Rust decides what the document becomes" is literal: the only way the document changes is `Document::commit(splices)` in the actor.

Invariants (asserted in debug builds, property-tested in CI):

- **I1 — tree is derived:** `doc.tree == build_tree(parse(doc.text))` at every revision (in raw view the tree may be marked stale and is rebuilt on demand).
- **I2 — no silent change:** the text changes only through recorded splices; every splice is in the history.
- **I3 — locality:** a committed batch changes only bytes inside the spans of the blocks named by the batch, plus separators it had to add or remove.
- **I4 — projection equivalence:** after an acknowledged batch with no patches, `project(doc.tree) ≈ webview state` (≈ is defined in §3.5).
- **I5 — lossless load/save:** for a file that decoded without errors, `encode(decode(bytes)) == bytes`.

### 3.2 Data structures (crate `md-core`)

```rust
pub struct DocId(pub u32);
pub struct Rev(pub u64);
pub struct BlockId(pub u32);           // session-stable; minted by Rust; webview may mint from a granted range

pub struct Document {
    pub text: SourceText,
    pub tree: Tree,
    pub refs: RefIndex,                // link reference definitions and footnote labels, document-wide
    pub style: StyleProfile,           // inferred Markdown style (§4.4)
    pub history: History,              // undo / redo (§5.4)
    pub rev: Rev,
    pub shadow: Shadow,                // what the formatted webview currently holds (§3.6)
    pub phantoms: Vec<Phantom>,        // webview-only empty paragraphs (§3.5)
    pub tree_stale: bool,              // true while raw view is typing
    ids: IdAlloc,
}

pub struct SourceText {
    buf: String,                       // one contiguous UTF-8 buffer
    lines: LineIndex,                  // byte offset of each line start; a line ends at \r\n, \n or \r
}
pub struct Splice { pub at: u32, pub del: String, pub ins: String }   // byte offsets, applied in order

pub struct Tree { pub tops: Vec<TopBlock> }
pub struct TopBlock { pub start: u32, pub block: Arc<Block> }   // absolute start; everything inside is relative

pub struct Block {
    pub id: BlockId,
    pub kind: BlockKind,
    pub span: Span,                    // whole lines, relative to the top block; includes the last line's EOL
    pub lines: Vec<LineInfo>,          // leaf blocks only: per source line {start, content_start, end, eol}
    pub children: Vec<Block>,          // containers, table rows, table cells
    pub inl: Option<InlineMap>,        // paragraph, heading, table cell
    pub content_hash: u64,             // hash of the normalized projection of this subtree
    pub src_hash: u64,                 // hash of the source bytes of this subtree
}
pub struct LineInfo { pub start: u32, pub content_start: u32, pub end: u32, pub eol: Eol }
//  source[start..content_start] is the *container prefix* of that line: "> ", list indentation,
//  and on an item's first line the list marker ("- ", "12. ", "- [ ] ").

pub enum BlockKind {
    Paragraph,
    Heading   { level: u8, form: HeadingForm },            // Atx{closing_hashes} | Setext
    CodeBlock { fence: Option<Fence>, info: String },      // Fence{ch, len, indent}; None = indented code
    MathBlock { form: MathBlockForm },                     // Dollars | FencedMath
    HtmlBlock,
    ThematicBreak,
    FrontMatter,
    Table     { aligns: Vec<Align>, style: TableStyle },   // children: TableRow → TableCell
    TableRow  { header: bool },
    TableCell,
    BlockQuote,
    Alert     { kind: AlertKind, marker: Span },           // marker = span of "[!NOTE]"
    List      { ordered: Option<u64>, delim: u8, bullet: u8, tight: bool },
    ListItem  { marker: Span, task: Option<TaskMark> },    // TaskMark{checked, span of "[ ]"}
    FootnoteDef { label: String },
    RefDefs,                                               // one run of link reference definitions; invisible
}

pub struct InlineMap {
    pub nodes: Vec<InlineNode>,        // inline tree with source spans
    pub flat:  Vec<Run>,               // the flattened wire form (§3.4), exactly what ProseMirror holds
    pub segs:  Vec<Seg>,               // flat position range ↔ source byte range
    pub exact: bool,                   // self-check passed (§4.2); false disables inline splicing here
}
pub struct Seg { pub flat: Range<u32>, pub src: Range<u32>, pub kind: SegKind }  // Verbatim | Decoded | Atom | Syntax
```

Choices and reasons:

- **`String`, not a rope.** Splicing a 2 MB `String` is a memmove of tens of microseconds, and the parser needs one contiguous `&str` anyway. `LineIndex` is patched after each splice.
- **Top blocks are `Arc`-shared and position-independent.** A top block stores only relative spans; its absolute position is one integer in `TopBlock`. After an edit, blocks outside the edited window are reused as-is (same `Arc`) and only the `start` values shift. Snapshots for export are therefore cheap.
- **Every block has an ID, inlines do not.** Blocks, list items, table rows and table cells are addressable. Inline content is addressed by position inside its block; inline identity is recovered by diffing (§4.3).
- **Reference definitions are blocks of kind `RefDefs`** built from `Parser::reference_definitions()` spans **(E: E1)**. They are not projected to the formatted view (GitHub does not render them) and therefore cannot be deleted by accident there; they stay in the text verbatim.

### 3.3 How text, tree and editor state relate

```
            decode                    parse + build                 project
 file bytes ───────► SourceText ───────────────────────► Tree ───────────────────► PBlock[] ──► ProseMirror doc
     ▲                   ▲   │                             │                        (wire form)   (formatted view)
     │ encode            │   └──── text, "\n"-normalized ──┼────────────────────────────────────► CodeMirror doc
     │                   │                                 │                                      (raw view)
     └─── save ──────────┘◄── splices ◄── emit ◄── ops ◄───┴── diff of ProseMirror states / CodeMirror changes
```

- Rust → formatted view: `project(tree)` produces `PBlock[]`, a small editor-neutral JSON form. TypeScript converts it to ProseMirror nodes (`toPM`) and back (`fromPM`); the two functions are exact inverses.
- Rust → raw view: the text with every line break shown as `\n` (CodeMirror stores lines without separators). Rust keeps the real EOL bytes and maps `(line, UTF-16 column)` ↔ byte offset through `LineIndex`.
- Formatted view → Rust: state-based ops (§7.3). Raw view → Rust: text changes.

### 3.4 Projection wire form

```ts
type PBlock =
  | { id: number, t: "p",       c: Run[] }
  | { id: number, t: "h",       level: 1|2|3|4|5|6, c: Run[] }
  | { id: number, t: "code",    lang: string, text: string }
  | { id: number, t: "math",    tex: string }
  | { id: number, t: "mermaid", text: string }
  | { id: number, t: "html",    raw: string, safe: string }      // safe = sanitized by Rust
  | { id: number, t: "hr" }
  | { id: number, t: "fm",      text: string }                   // YAML front matter
  | { id: number, t: "quote",   b: PBlock[] }
  | { id: number, t: "alert",   kind: "note"|"tip"|"important"|"warning"|"caution", b: PBlock[] }
  | { id: number, t: "ul" | "ol", start?: number, tight: boolean, b: PItem[] }
  | { id: number, t: "table",   aligns: ("l"|"c"|"r"|"")[], rows: PRow[] }
  | { id: number, t: "fndef",   label: string, b: PBlock[] }
type PItem = { id: number, t: "li", task: null | boolean, b: PBlock[] }
type PRow  = { id: number, header: boolean, cells: PCell[] }
type PCell = { id: number, c: Run[] }

type Run =
  | { x: string, m?: Mark[] }                                       // text
  | { a: "soft" } | { a: "hard", h?: "bs"|"sp"|"br" }
  | { a: "img",  src: string, alt: string, title?: string, width?: string, m?: Mark[], h?: ImgHint }
  | { a: "math", tex: string, display?: true, m?: Mark[], h?: "d"|"dbt" }   // $…$ | $`…`$
  | { a: "fn",   label: string }
  | { a: "html", raw: string, safe: string, m?: Mark[] }            // unpaired / unknown inline HTML
type Mark =
  | { t: "em", h?: "*"|"_" } | { t: "strong", h?: "*"|"_" } | { t: "strike" } | { t: "code" }
  | { t: "link", href: string, title?: string, h?: { form: "inline"|"ref"|"collapsed"|"shortcut"|"angle"|"bare", label?: string } }
  | { t: "u", tag: "ins"|"u" } | { t: "sub" } | { t: "sup" }
  | { t: "hspan", tag: string, open: string, close: string }        // other paired inline HTML, e.g. <kbd>
```

`h` fields are **style hints**: they record how the source spelled something (which emphasis character, reference versus inline link). They ride along in ProseMirror mark/node attributes, come back with edits, and are advisory: Rust uses them when it has to print a node afresh and ignores them when comparing content.

### 3.5 Equivalence (≈) and unrepresentable states

ProseMirror can hold states that Markdown cannot express. If Rust "corrected" these while the user types, typing `hello ` and then `world` would yield `helloworld`, because Markdown drops a paragraph's trailing space. The model therefore defines a tolerant equivalence, used for change detection, for verification and for deciding whether a correction is needed.

`normalize(PBlock[])`:

1. Drop paragraphs that are empty or whitespace-only (they have no Markdown form).
2. In every inline-bearing leaf: trim leading and trailing whitespace; trim whitespace next to soft and hard breaks; drop a hard break at the end of the leaf.
3. Move leading/trailing whitespace out of `em`, `strong` and `strike` ranges (their delimiters cannot hug whitespace; link text and the HTML-tag marks can, so those are compared exactly); drop empty marked ranges.
4. Merge adjacent text runs with equal mark sets; sort marks in a fixed order.
5. Drop all hints (`h`) and all display-only fields (`safe`).
6. Normalize a code block's text to end without a trailing newline.

`A ≈ B` iff `normalize(A) == normalize(B)`. `content_hash` is the hash of the normalized form.

- **Phantoms.** An empty paragraph the user has just created exists only in the webview. Rust records it as `Phantom { id, parent, after: Option<BlockId> }` so later ops can refer to it; it produces no text. When it receives content it becomes a real block inserted at its anchor.
- **States that are representable only with care** are handled by the serializer, not by tolerance: two adjacent lists of the same type are written with alternating markers (`-` then `*`; `1.` then `1)`), which CommonMark treats as separate lists **(E: E6)**; intraword emphasis always uses `*` **(E: E3)**.
- **States that are truly unrepresentable** (for example a hard break inside an ATX heading) are prevented in the editor schema or keymap where possible; if one still arrives, the verify loop detects it and Rust sends a correction.

### 3.6 Shadow: what Rust believes the webview holds

`Shadow` maps `BlockId → content_hash` plus the child order of each container, for the formatted view. After every commit Rust computes `diff(shadow, project(tree))` under ≈. In the normal case the webview already holds what it reported, so the diff is empty and the ack carries no patches. The same mechanism covers every Rust-originated change with one code path: verification corrections, undo/redo, reload from disk, raw-view edits seen on toggle, and ripple effects such as a paragraph elsewhere changing from text to link because a reference definition was added.

## 4. Round-trip design (F-5, F-6, MD-5)

### 4.1 Unedited save is byte-identical

- Load: bytes → detect encoding (§8.1) → decode to `String`. Nothing is normalized: BOM presence is remembered in `FileBinding`, EOLs and whitespace stay in the text.
- Opening, viewing, scrolling, toggling views and moving the caret produce no splices. A block is "changed" only when an op's content is not ≈ to the block's current projection (§4.3), so typing a character and deleting it again, or ProseMirror normalizing its own state, never reaches the text.
- Save: `encode(text)` with the remembered encoding and BOM. With no splices since load, the text is the decoded original, and I5 gives identical bytes. If the document is not dirty, Save does not write at all.
- I5 is a tested property for UTF-8, UTF-8 with BOM, UTF-16 LE/BE and single-byte code pages. If decoding reported errors (invalid sequences), the document is flagged `lossy_decode`, the user is warned on open, and Save is refused until the user chooses Save As (so the original bytes cannot be damaged silently).

### 4.2 Blocks, identity, and the source map

**What a block is.** A block is a node of the block tree: a *leaf* (paragraph, heading, code block, math block, HTML block, thematic break, front matter, table cell, reference-definition run) or a *container* (block quote, alert, list, list item, footnote definition, table, table row). The unit of re-serialization is the **smallest changed thing**: for a text change, the changed characters of one leaf; for a marker change, the marker; for a structural change, the affected child range of one container. A change inside a nested list never re-serializes the list.

**Source map.** Built from pulldown-cmark's `into_offset_iter()` ranges:

- Block spans are widened to whole lines. Experiment E1–E3 showed the raw ranges are exact but not uniform (a fenced code block's range stops before the final newline, a paragraph's includes it, an indented code block's starts after the indent, a nested list's includes leading spaces), so the builder normalizes them with `LineIndex`.
- For each leaf, `lines[k].content_start` is derived from the first inline event on that line (or, for code/HTML/math, from the container chain: each ancestor consumes its prefix from the line). Lazy continuation lines simply have a shorter prefix.
- Inline segments come from event ranges: text events map 1:1 to source bytes; an entity is one decoded segment (`&amp;` ↔ `&`); a backslash escape shows up as a one-byte gap before the escaped character; a soft break is an atom covering the EOL and the next line's prefix. All of this was observed exactly in E1 (LF) and E2 (CRLF), including inside nested block quotes and lists, tabs, table cells and footnote definitions.
- **Self-check.** After building a leaf's `InlineMap`, Rust checks that every `Verbatim` segment's source slice equals its text and every `Decoded` segment decodes to its text. If any check fails, `exact = false` for that leaf: inline splicing (L0 below) is disabled there and the leaf is re-serialized as a whole when edited. A parser position bug therefore degrades precision, never correctness.

**Known adapter work on top of pulldown-cmark** (each observed in E1/E3):

| Need | pulldown-cmark behaviour | Adapter |
|---|---|---|
| GFM extended autolinks (`www.x.com`, bare `https://…`) | not parsed; plain text | post-pass over text events outside links/code, implementing the GFM autolink-literal rules; tested against the GFM spec examples |
| GitHub inline math ``$`…`$`` (MD-6) | `InlineMath` whose content is wrapped in backticks | strip the backticks, set hint `dbt` |
| ` ```math ` block (MD-6) | fenced code with info `math` | map to `MathBlock{FencedMath}` |
| `$$` block | paragraph whose only child is `DisplayMath` | map to `MathBlock{Dollars}` |
| Tight list items | text directly inside `Item`, no `Paragraph` event | synthesize a `Paragraph` block with its own ID and span |
| ATX vs Setext, fence character and length, list marker, `---` vs `***` | not reported | read from the source at the node's span |
| Underline, sub, sup, `<img width>`, `<br>` | `InlineHtml` events for each tag | pair open/close tags into marks; parse `<img>` attributes; map `<br>` to hard break |
| Collapsed reference `[x][]` | link range excludes the trailing `[]` | extend the node's span when `link_type` is `Collapsed*` |
| Alert header line | `BlockQuote(Some(kind))`; the `[!NOTE]` line is not an event | locate the marker in the first line of the span |

**Identity.** IDs are assigned when a block first appears and survive as follows:

- *Formatted-view edits:* Rust knows the intended tree (which nodes are kept, which are new). After the verify step succeeds, IDs are copied from the intended tree to the re-parsed tree by a parallel walk.
- *Raw-view edits, undo/redo, reload:* `reconcile(old, new, splices)` — blocks whose span lies outside every splice and whose `(kind, src_hash)` is unchanged keep their ID (matched by shifted position); inside changed regions siblings are matched by longest common subsequence on `(kind, content_hash)`, then leftovers of equal kind by order; the rest get fresh IDs. Undo additionally restores the IDs recorded as tombstones in the history entry.
- *In ProseMirror:* every block node has an `id` attribute. An `appendTransaction` plugin clears duplicate IDs created by splitting a node and strips IDs from pasted content; nodes without an ID are "new" and get an ID from a range granted by Rust at load.

**"Changed" is decided by Rust, by content.** The webview's diff uses object identity and may over-report. For every op, Rust compares the reported content with the block's current projection under ≈ and drops the op if they are equivalent.

### 4.3 Re-serializing a change

`apply_batch(ops)` builds the intended tree, then produces splices with three generators. All output goes through the verify loop of §4.5.

**(1) Leaf content change.**

- **L0 — inline splice.** For a leaf with `exact == true`: compare the old flat run sequence with the new one; take the longest common prefix and suffix, cut back to *safe cut points* (not inside an entity, an escape or an atom, and with the same mark stack on both sides of the cut); map the two cut points to source offsets through `segs`; print only the middle (with the marks that are open at the cut already open in the source, so only the delta of marks is opened and closed); replace that source range. Soft breaks inside the middle are printed as the dominant EOL plus the leaf's continuation prefix. Typing a character changes that character's bytes and nothing else: the paragraph's wrapping, its `_`/`*` choices, its entities, escapes and reference links are untouched because their bytes are not in the splice.
- **Source pool for split and join.** When Enter splits a paragraph, the tail becomes a new leaf; when Backspace joins two, one leaf disappears. L0 therefore aligns new content against a pool: the old content of the leaf itself and of leaves removed or shortened in the same batch. A new leaf whose content is a contiguous slice of pooled content reuses that source slice; a joined leaf reuses both sources with the separator removed.
- **L1 — whole-leaf print.** Used when L0 does not apply (`exact == false`, block type changed, no usable common part) or fails verification. The leaf's lines are printed from the model with hints and the style profile (§4.4): each line gets the leaf's container prefix (the original first-line prefix, which contains the list marker if any, and a continuation prefix derived from it), and soft breaks stay where the model has them — text is never re-wrapped. If the content is unchanged and only the block type changed (paragraph ↔ heading, heading level), the inline source is reused and only the block shell is rewritten.
- **Opaque leaves** (code, math, Mermaid, HTML block, front matter): the body lines are replaced; the fence or delimiter lines stay. If the new body contains a run of the fence character at least as long as the fence, the fence lines are rewritten longer. A language change splices only the info string.

**(2) Marker change (`attrs` op).** Only the marker bytes are replaced: task box `[ ]` ↔ `[x]` at `TaskMark.span`; adding or removing a task box; alert kind at `Alert.marker`; heading level (`#` run, or the Setext underline character for levels 1–2, or conversion to ATX above level 2); table column alignment (the delimiter-row cell, keeping its width); an ordered list's start number (each item's marker; if the marker width changes, the item's continuation lines are re-indented by the prefix rule below). Switching a list between bullet and numbered replaces the list node, so it arrives as a `children` op whose new list contains the old items as `keep`; generator (3) then gives each item its new marker and leaves the item contents byte-identical.

**(3) Structural change (`children` op): region reprint with verbatim reuse.** The op replaces a child range of one container with a new sequence of nodes, each either `keep(id)` or new. Rust prints that range and replaces the range's source lines:

```
emit(node, ctx):
  kept, unmodified, same container context → copy its source lines byte for byte
  kept, unmodified, context changed        → for each line: new prefix from ctx + line with its old prefix stripped
                                             (indent/outdent, wrap in quote, move between lists)
  kept, modified inside                    → keep its shell; recurse into children with these same rules
  new                                      → print from the model with the style profile; recurse
separator between two emitted siblings:
  both kept and adjacent before            → the original bytes between them
  otherwise                                → none inside a tight list; else one blank line (ctx prefix, dominant EOL)
```

`ctx` is the stack of container prefixes: block quote and alert `> `; list item — marker on the first line, spaces of the content width after; footnote definition — `[^label]: ` then four spaces. This is the reprinter pattern known from source-preserving code refactoring tools: reuse original text for untouched nodes, pretty-print only new ones.

Deleting a block removes its lines and one adjacent separator. Inserting at the end of a file respects the file's final-newline state.

### 4.4 Style inference (F-6)

When something must be printed afresh, the style comes from the nearest evidence, in this order: **the node's own hint → the same construct among its siblings/in its container → the document's `StyleProfile` → the built-in default.**

`StyleProfile` is computed at load by one pass over the tree and source and updated when a commit changes the counts:

| Aspect | Inferred from | Default |
|---|---|---|
| Emphasis / strong delimiter | majority of `*` vs `_` in the document | `*`, `**` |
| Bullet character | sibling items; else document majority | `-` |
| Ordered delimiter and numbering | sibling items (`.` vs `)`; all-same number vs incrementing) | `1.` incrementing |
| List content indent | sibling items' content offset | marker width + 1 |
| Code fence | document majority of backtick fences vs `~~~` fences; length 3 or more as needed | three backticks |
| Heading form | ATX unless the document's level-1/2 headings are mostly Setext | ATX, no closing hashes |
| Thematic break | document majority | `---` |
| Hard break | document majority of backslash vs two spaces | backslash |
| Table | per table: outer pipes, cell padding, whether columns are width-aligned | outer pipes, one space padding, aligned |
| Link form for new links | always inline | inline |
| Line ending for new lines | dominant EOL of the file (F-4) | CRLF for new files |
| Wrapping | never re-wrap; new text is one line per paragraph unless the user's content has soft breaks | — |

A reference link keeps its reference form when its hint names a label that still exists in `RefIndex` and still resolves to the same URL and title; otherwise it is written inline. Editing a reference link's URL in the link dialog changes that occurrence to an inline link and leaves the definition alone.

**Minimal escaping (MD-5).** Reused source is never re-escaped. Freshly printed text is escaped in three tiers:

- *Tier A — rules.* A character is escaped only where it would start or end a construct in that position: `*`/`_` only where the flanking rules let them open or close emphasis (so `2 * 3` and `snake_case` stay as typed **(E: E3)**); `[` only when the bracket text is followed by `(`, `[` or `:`, matches a defined reference or footnote label, or forms a task box or alert marker (so `[[link]]` stays as typed); `` ` `` only when a matching run follows; `~` only when a strikethrough pair is possible; `$` only when a math pair is possible; `<` only before a tag-, comment- or autolink-like continuation; `&` only when it starts a valid entity; `\` only before ASCII punctuation or at line end; `|` always inside table cells; at line start, the block markers (`#`, `>`, `-`, `+`, `*`, `1.`/`1)`, fences, `===`/`---` underlines, `[x]:` definitions). A bare URL without a link mark gets one backslash (`www\.example.com`, `https\://…`) so GFM does not auto-link it **(E: E6)**.
- *Tier B — verify.* The result goes through §4.5.
- *Tier C — safe mode.* If verification fails, the fresh text is printed again with every ASCII punctuation character escaped, which is always correct, and verified again.

### 4.5 Verify loop and re-parsing

```
commit_batch(ops):
  T' = intended tree (old tree + ops)
  for strategy in [finest (L0 / marker / region), L1 for the affected leaves, L1 + Tier C,
                   reprint of the enclosing top-level block]:
      S     = splices(strategy);  text2 = text + S
      tree2 = reparse(text2, window around S)
      if project(tree2) ≈ project(T') on the affected region  and  nothing outside the region changed:
            commit(text2, tree2 with IDs from T');  return Ack{patches: diff(shadow, tree2)}   // normally empty
  // nothing verified: the last attempt's text is still valid Markdown; what it parses to is the truth
  commit(text2, tree2);  log the case;  return Ack{patches: diff(shadow, tree2)}               // correction
```

- **Re-parse cost** (measured, release build, this development PC, **E: E4**): pulldown-cmark with offsets parses 500 KB in about 19–22 ms and 2 MB in about 105 ms. This runs in the actor, off the UI path; typing never waits for it.
- **Windowed re-parse** keeps the cost proportional to the edit. Window = the top-level blocks touched by the splices plus one untouched neighbour on each side, starting at a top-level block start. The window text is parsed alone with two additions: a broken-link callback that resolves reference labels from `RefIndex`, and a trailer `\n\n<sentinel paragraph>\n\n[^label]: .` for each footnote label defined elsewhere (an undefined footnote reference parses as plain text, so the definitions must be visible). Both mechanisms were confirmed in E5. The window result is accepted only if (a) the sentinel paragraph appears as a top-level paragraph (an unclosed fence or HTML block swallows it — also confirmed in E5), (b) the trailing untouched neighbour re-parses to an identical block, and (c) the window contains no reference or footnote definition before or after the edit. Otherwise the window is doubled, and after two failures the whole document is re-parsed. Blocks outside the window are reused by `Arc`.
- **Audit.** One second after the last edit, a background full parse of a snapshot is compared with the incremental tree (`src_hash`/`content_hash` per top block). A difference replaces the tree and sends patches. This makes the windowed path an optimization that cannot leave the view wrong for long, and it is a CI property (`window ≡ full`) on the whole corpus.
- Milestone M1 ships with full re-parse only; windowing is added in M9 behind the same `reparse()` function.

### 4.6 Constructs that span or interact across blocks

| Construct | Handling |
|---|---|
| **Reference-link definitions** | `RefDefs` blocks: never projected, never re-serialized, preserved verbatim wherever they are. `RefIndex` (label → URL, title, span; first definition wins) feeds link hints and the windowed parser. A change to a definition (possible only in raw view) forces a full re-parse; affected paragraphs elsewhere reach the formatted view through the shadow diff. New blocks typed after the last visible block are inserted *before* trailing `RefDefs`, so definitions stay at the end of the file. |
| **Footnote definitions** | Container blocks shown in place in the formatted view (editable). The label set lives in `RefIndex`. Insert > Footnote adds a `fn` atom at the caret and a new `fndef` block after the last block, with the next free numeric label. Deleting the last reference does not delete the definition, and the reverse; a dangling reference is shown as literal text, exactly as it parses. |
| **Nested lists** | Items are blocks; their leaves carry their own prefixes. A text change in a deep item is an L0 splice in that leaf. Indent/outdent is a `children` op in which the moved item is `keep`: its lines are re-prefixed, its content bytes are untouched. |
| **Tight vs loose lists** | `tight` is derived by the parser and shown with CSS. Inserting an item follows the list's state (no blank line in a tight list, one in a loose list). Adding a second paragraph to an item makes that list loose in Markdown; Rust then inserts the blank lines the parser requires and the changed `tight` flag reaches the webview through the shadow diff. |
| **Nested block quotes, lazy lines** | Prefixes are stored per line, so `> > ` nesting and lazy continuation lines survive untouched. A reprinted leaf gets full (non-lazy) prefixes. |
| **Tables** | Rows and cells are blocks. A cell edit splices inside the cell's span; a new row is one printed line; deleting a row removes one line; adding/removing/moving a column or changing a cell such that the table's width-alignment would break re-serializes only what is necessary (see example c). The delimiter row is rewritten only for alignment or column-count changes. A pipe character is always backslash-escaped inside cells; a hard break in a cell is written `<br>`. |
| **Front matter** | Opaque leaf, only valid as the first block; body edited as source in a node view; delimiters preserved; never interpreted. |
| **HTML blocks** | Opaque leaves; `raw` is the exact source, edited as source. An HTML construct that CommonMark splits into several blocks (for example `<details>`, blank line, Markdown, blank line, `</details>`) is shown as HTML-block chips around normally editable Markdown; all of it is preserved. |
| **Alerts** | A block quote whose first line is `[!KIND]`. Kind change is a marker splice; Insert > Alert prints `> [!NOTE]` plus an empty quoted paragraph; removing the alert-ness removes the marker line. |
| **Setext headings** | The underline belongs to the heading block. Text edits splice the text lines; level changes follow §4.3 (2). |

### 4.7 Line endings, encodings, trailing whitespace, final newline

- **Mixed line endings (F-4).** EOL bytes are part of the text. Untouched lines keep theirs because their bytes are never rewritten. Every line break Rust writes (new block, separator, soft break inside a splice, text arriving from CodeMirror with `\n`) uses the **dominant** EOL, counted at load and kept in `FileBinding`; new files use CRLF. "Convert line endings" is one undoable transaction replacing every EOL. The status bar shows `CRLF`, `LF` or `Mixed (CRLF)`.
- **Encoding (F-3).** The model is always UTF-8; encoding applies only at the file boundary (§8.1).
- **Trailing whitespace.** Untouched lines keep it. Printed lines have none, except the two-space hard break when the hint or profile asks for it.
- **Final newline.** Preserved as found. Appending a block to a file with no final newline first adds an EOL after the old last line and leaves the new last line without one; new files end with one EOL.
- **Tabs, BOM, U+00A0 and other invisible characters** are bytes in the text like any others; a freshly printed U+00A0 is written as `&nbsp;` so it stays visible in source.

### 4.8 Worked examples

Byte offsets below are from running the examples through the parser (E6).

**(a) One word changed in a paragraph; the document uses reference links and `_` emphasis.**

Before (LF endings):

```markdown
# Notes

The _quick_ brown fox jumps over the [lazy dog][dog] and
keeps running toward the [river].

[dog]: https://example.com/dog "A dog"
[river]: https://example.com/river
```

The user double-clicks "brown" in the formatted view and types "red".

1. ProseMirror applies it. The sync plugin sends `{op:"leaf", id:2, block:{t:"p", c:[ {x:"The "}, {x:"quick", m:[{t:"em",h:"_"}]}, {x:" red fox jumps over the "}, {x:"lazy dog", m:[{t:"link", href:"https://example.com/dog", title:"A dog", h:{form:"ref",label:"dog"}}]}, {x:" and"}, {a:"soft"}, {x:"keeps running toward the "}, {x:"river", m:[{t:"link", href:"https://example.com/river", h:{form:"shortcut",label:"river"}}]}, {x:"."} ]}}`.
2. Rust: content is not ≈ the current block, so the op stands. L0: the common prefix ends after `The _quick_ ` and the common suffix starts at ` fox`; both cuts are inside the plain text segment that maps to bytes 20..46. The middle is old `brown` = bytes 21..26, new `red`. Tier A finds nothing to escape. Splice: `{at: 21, del: "brown", ins: "red"}`.
3. Re-parse and verify: the paragraph's projection equals the intent; the heading and the `RefDefs` block are unchanged. Commit; ack with no patches.

After:

```markdown
# Notes

The _quick_ red fox jumps over the [lazy dog][dog] and
keeps running toward the [river].

[dog]: https://example.com/dog "A dog"
[river]: https://example.com/river
```

Exactly five bytes were replaced by three. `_quick_` keeps its underscores, both reference links keep their form, the line wrap stays, the definitions are untouched. If L0 had been unavailable, L1 would have printed the same two lines from hints (`_` from the `em` hint, `[lazy dog][dog]` and `[river]` from the link hints, the soft break as a newline). If the user later makes "fox" italic, the new mark has no hint and the profile supplies `_`, giving `_fox_`.

**(b) A task checkbox toggled inside a nested list.**

Before:

```markdown
- [ ] Release checklist
  * [x] Update changelog
  * [ ] Tag the build
    with a signed tag
  * [ ] Publish
- [ ] Announce
```

The user clicks the checkbox of "Tag the build".

1. ProseMirror sets `task: true` on that list item. The diff finds one node whose only difference is an attribute and sends `{op:"attrs", id:7, attrs:{task:true}}`.
2. Rust: the item's `TaskMark.span` is bytes 53..56 (`[ ]`). Marker generator: `{at: 53, del: "[ ]", ins: "[x]"}`.
3. Verify, commit, empty ack.

After:

```markdown
- [ ] Release checklist
  * [x] Update changelog
  * [x] Tag the build
    with a signed tag
  * [ ] Publish
- [ ] Announce
```

One byte differs. The outer `-` and inner `*` bullets, the two-space nesting, and the continuation line are untouched, because no list, item or paragraph was re-serialized.

**(c) A row inserted into a table.**

Before:

```markdown
| Name  | Qty | Price |
|:------|----:|------:|
| Apple |   3 |  1.20 |
| Pear  |  12 |  0.80 |
```

The caret is in the Apple row; the user chooses Table > Insert Row Below and types `Fig`, `7`, `2.50`.

1. Insert row: `{op:"children", parent:<table id>, from:2, remove:0, insert:[{id:41, header:false, cells:[{id:42,c:[]},{id:43,c:[]},{id:44,c:[]}]}]}` (the new row and cells carry webview-minted IDs). Rust prints one new line with the table's inferred style — outer pipes, one space of padding, cells padded to the existing column widths: `|       |     |       |` plus the dominant EOL, inserted at byte 72 (start of the Pear row). Rows above and below are `keep` and are copied verbatim.
2. Each typed cell arrives as `{op:"leaf", id:<cell id>, block:{c:[{x:"Fig"}]}}`. Because the table is width-aligned, the cell generator replaces the cell's span (the bytes between its pipes) with the content padded to the column width; the padding side follows the column's alignment as the existing rows use it (left column padded on the right, right-aligned columns padded on the left).
3. Verify after each batch (the table still has four rows of three cells, alignments unchanged), commit.

After:

```markdown
| Name  | Qty | Price |
|:------|----:|------:|
| Apple |   3 |  1.20 |
| Fig   |   7 |  2.50 |
| Pear  |  12 |  0.80 |
```

One line was added; the other four are byte-identical. If a typed value is wider than its column (say `Dragonfruit`), only that row becomes wider — the other rows are not re-padded, because a minimal diff is worth more than alignment. A table that was not width-aligned to begin with gets the new row with single-space padding.

## 5. View switching (V-3 to V-5)

### 5.1 Arrangement

Both editors live in the same page. ProseMirror is created when a document opens in formatted view; CodeMirror is created on the first switch to raw view (or at open for `--raw` and for files above the size threshold). The inactive editor is hidden with `display: none` and kept. There is always exactly one *active* view; only the active view sends edits. Ctrl+/, the View menu item, the toolbar toggle and the status-bar mode field all run the one command `view.toggle`.

### 5.2 Hand-over protocol

Formatted → raw:

1. The sync layer flushes: any pending batch is sent and its ack awaited. Rust is now at the state the user sees.
2. The webview calls `view_switch { to: "raw", sel: PSel, anchor: ScrollAnchor }`.
3. Rust maps the selection and the scroll anchor to source positions (§5.3) and replies `{ rev, sel: {anchor: LC, head: LC}, top: {line, offset_px}, text_stale: bool }` where `LC = {line, col16}`.
4. If `text_stale` (the raw view has not seen this revision), the webview fetches the text with `doc_text` (raw bytes response, no JSON encoding **(V: S15)**) and replaces the CodeMirror document in one transaction. Then it sets the selection, scrolls, shows CodeMirror, hides ProseMirror and focuses.

Raw → formatted:

1. Flush pending raw changes.
2. `view_switch { to: "formatted", sel: {anchor: LC, head: LC}, anchor: {line, offset_px} }`.
3. Rust re-parses if `tree_stale`, reconciles IDs (§4.2), computes `patches = diff(shadow, project(tree))`, maps selection and anchor, and replies `{ rev, patches | full, sel: PSel, anchor: ScrollAnchor }`. `full` (the whole projection, streamed like at open) replaces patches when more than half of the top-level blocks changed or ProseMirror does not exist yet.
4. The webview applies the patches in one ProseMirror transaction marked `origin: "rust"`, sets the selection, shows ProseMirror, restores scroll, focuses.

Nothing is lost on a toggle (V-5) because both directions start with a flush and Rust holds the only document; the toggle itself creates no splice.

### 5.3 Caret, selection and scroll mapping (V-4)

All mapping goes through **source byte offsets**, the one coordinate system both views share.

- `PSel = { anchor: PPos, head: PPos }`, `PPos = { id: BlockId, off: number }`: the innermost text block (or atom block) and the offset inside it in ProseMirror's own units (UTF-16 code units; an inline atom counts 1). The flat run sequence in `InlineMap` uses the same units, so `off` indexes `segs` directly.
- `pm_to_src(PPos)`: find the segment containing `off`. `Verbatim`: source offset = segment start + UTF-8 length of the first `off − seg.start` code units. `Decoded`/`Atom`: start or end of the segment's source range, whichever side `off` is on. Code, math, HTML and front-matter blocks map `off` through their body lines. A node selection maps to the node's source span.
- `src_to_pm(byte)`: binary-search the top block, descend to the leaf whose span contains the byte, then the segment. A byte inside syntax (a `**` delimiter, a link URL, a list marker, a container prefix) snaps to the nearest content position at or after it within the same leaf; a byte in a blank line or in a `RefDefs` block snaps to the start of the next visible block, or the end of the previous one at end of file.
- Raw positions are `{line, col16}`; `LineIndex` converts to and from bytes. CodeMirror counts every line break as one unit regardless of CRLF, so offsets are never sent, only line/column pairs.
- **Scroll.** If the selection head is inside the viewport, the caret is the anchor: the webview records its y-offset from the viewport top before the switch and, after the switch, scrolls so the mapped caret is at the same y-offset. Otherwise the anchor is the first block intersecting the viewport top: `ScrollAnchor = { id, frac }` (fraction of the block's height above the viewport top) ↔ `{line, offset_px}` computed as the block's first source line plus `frac ×` its line count. The result is "same logical spot" to within a line.
- A selection is mapped end by end. A table cell selection degrades to a text selection from the first to the last selected cell.

### 5.4 Undo history across views (V-5)

```rust
pub struct History { undo: Vec<Txn>, redo: Vec<Txn>, saved_at: Option<usize> }
pub struct Txn {
    splices: Vec<Splice>,              // forward splices; the inverse is derived (del ↔ ins)
    sel_before: (u32, u32), sel_after: (u32, u32),   // source byte offsets (anchor, head)
    tombstones: Vec<(u64, BlockId)>,   // content hash → ID of blocks this txn removed, to restore IDs on undo
    origin: View, kind: TxnKind, time_ms: u64,
}
```

- Every commit, from either view, pushes one `Txn`. The editors' own history modules are **not installed** (no `prosemirror-history`, no CodeMirror `history()`).
- Grouping: a batch merges into the previous `Txn` when both are typing-like, from the same view, their splices are adjacent, and less than 500 ms passed. Commands, pastes, structural edits and view switches end a group.
- Ctrl+Z / Ctrl+Y, the Edit menu, and the browser's own `beforeinput` events `historyUndo` / `historyRedo` (cancelled in both editors) all call `doc_undo` / `doc_redo`. Rust applies the inverse splices, re-parses, reconciles IDs (restoring tombstoned IDs), and replies with a `ViewDelta` for the active view: block patches plus a `PSel` for formatted, or text changes plus a line/column selection for raw. The stored selection is in source offsets, so an edit made in raw view can be undone in formatted view and the caret lands on the right spot.
- Corrections are part of the commit that caused them, never separate history entries. Reload-from-disk and "convert line endings" are ordinary undoable transactions.
- The dirty flag is `text hash ≠ hash at last save`, so undoing back to the saved state clears the `*` (F-7).

## 6. Editing surface

### 6.1 Library choices

| Purpose | Choice | Version, license | Why |
|---|---|---|---|
| Formatted view | **ProseMirror**, used directly: `prosemirror-model`, `-state`, `-view`, `-transform`, `-commands`, `-keymap`, `-inputrules`, `-schema-list`, `-gapcursor`, `prosemirror-tables`, `prosemirror-search` | view 1.42.9, tables 1.8.5, search 1.1.1; MIT **(V: S18)** | Persistent immutable documents make the state diff cheap (unchanged subtrees are identical objects). Schema, node views and commands are all needed in custom form under this stance; a wrapper would add a second abstraction without removing work. |
| Raw view | **CodeMirror 6**: `@codemirror/state`, `view`, `commands`, `search`, `language`, `lang-markdown`, `language-data` | view 6.43.15; MIT **(V: S18)** | Handles multi-megabyte text, regex search, line numbers, wrapping, Markdown highlighting with nested code languages. |
| Code highlighting (formatted view and exports) | Lezer parsers from `@codemirror/language-data`, driven by `highlightCode` from `@lezer/highlight` | 1.2.5; MIT **(V: S18, S28)** | One highlighting engine for both views and for export; no second grammar set in the bundle. |
| Math | **KaTeX** `renderToString`, output `htmlAndMathml`, `trust: false`, `throwOnError: false` | 0.19.1; MIT **(V: S18, S25)** | Required by MD-1; synchronous; static HTML usable in exports. |
| Diagrams | **Mermaid** `mermaid.render(id, text)` → `{svg}`, `securityLevel: "strict"`, `startOnLoad: false` | 12.3.0; MIT **(V: S18, S26)** | Required by MD-2. Loaded as a separate chunk on first use (TC-4). |
| Document CSS | **github-markdown-css**, light and dark builds, scoped at build time under `[data-theme]` | 5.9.0; MIT **(V: S18)**; that the package ships separate light and dark files is **Assumed** | V-6, V-7. |

Not used: Milkdown and Tiptap (§17) and any editor history module. No JavaScript Markdown parser decides document content: the raw view's Lezer Markdown grammar only colours the text.

### 6.2 ProseMirror schema

Every block node has attribute `id: number | null`.

| Node | Content | Attributes | Notes |
|---|---|---|---|
| `doc` | `front_matter? block+` | | |
| `paragraph` | `inline*` | | |
| `heading` | `inline*` | `level` | hard breaks excluded by keymap |
| `blockquote` | `block+` | | |
| `alert` | `block+` | `kind` | header rendered by node view, not editable text |
| `bullet_list`, `ordered_list` | `list_item+` | `tight`, `start` | |
| `list_item` | `paragraph block*` | `task: null \| boolean` | checkbox rendered by node view; an item that starts with a non-paragraph gets an empty leading paragraph, which ≈ ignores |
| `code_block` | `text*`, no marks | `lang` | highlighted by decorations |
| `math_block`, `diagram`, `html_block`, `front_matter` | atom | `tex` / `text` / `raw`,`safe` / `text` | source-editable node views (§6.4) |
| `horizontal_rule` | atom | | |
| `table` → `table_row` → `table_header` \| `table_cell` | cells: `inline*` | cell `align` | `prosemirror-tables` with `cellContent: "inline*"` **(Assumed; fallback: one wrapper paragraph per cell)**; column resizing off |
| `footnote_def` | `block+` | `label` | |
| `image` (inline atom) | | `src`, `alt`, `title`, `width`, hint | |
| `math_inline` (inline atom) | | `tex`, `display`, hint | |
| `footnote_ref` (inline atom) | | `label` | |
| `hard_break`, `soft_break` (inline atoms) | | hint | `soft_break` renders as a space |
| `html_inline` (inline atom) | | `raw`, `safe` | |

Marks: `strong`, `em`, `strike`, `code`, `link` (`href`, `title`, hint; not inclusive), `underline` (`tag`), `sub`, `sup`, `html_span` (`tag`, `open`, `close`). `code` may coexist with the others, as in Markdown.

### 6.3 Feature mapping (every feature of requirements §4)

"Printed form" is what a *new or reprinted* node gets; an untouched node keeps its source bytes whatever they are.

| Feature | pulldown-cmark output | Rust tree | ProseMirror | Printed form |
|---|---|---|---|---|
| Paragraph | `Paragraph` (implicit in tight items) | `Paragraph` | `paragraph` | text lines; never re-wrapped |
| ATX heading | `Heading{level}`, source starts with `#` | `Heading{Atx}` | `heading` | `## Text`; closing hashes only if the original had them |
| Setext heading | `Heading{level}`, source ends with `===`/`---` line | `Heading{Setext}` | `heading` | stays Setext while level ≤ 2; else ATX |
| Soft line break | `SoftBreak` | `SoftBreak` | `soft_break` | dominant EOL + continuation prefix |
| Hard line break | `HardBreak` (backslash or two spaces); `InlineHtml("<br>")` | `HardBreak{form}` | `hard_break` | `\` + EOL (or hinted form); `<br>` in table cells |
| Bold | `Strong` | `Strong{delim}` | mark `strong` | `**…**` (hint/profile may give `__`) |
| Italic | `Emphasis` | `Emph{delim}` | mark `em` | `*…*` or `_…_` by hint/profile; always `*` intraword |
| Bold + italic | nested `Strong`/`Emphasis` | nested | both marks | `***…***`, or `**_…_**` when italic is `_` |
| Inline code | `Code` | `Code{ticks}` | mark `code` | backtick run one longer than the longest inside; padded if needed |
| Fenced code + language | `CodeBlock(Fenced(info))` | `CodeBlock{fence}` | `code_block{lang}` | profile fence + `lang`; fence lengthened if the body needs it |
| Indented code | `CodeBlock(Indented)` | `CodeBlock{fence: None}` | `code_block{lang:""}` | stays indented while it has no language; fenced once a language is set |
| Block quote, nested | `BlockQuote(None)` | `BlockQuote` | `blockquote` | `> ` per level |
| Bullet list | `List(None)`, `Item` | `List{bullet}`, `ListItem` | `bullet_list`, `list_item` | sibling marker → profile → `-` |
| Ordered list | `List(Some(start))` | `List{ordered, delim}` | `ordered_list{start}` | `1.` style and numbering as siblings |
| Nested lists | nested `List` in `Item` | nested | nested | indented by the parent's content offset |
| Horizontal rule | `Rule` | `ThematicBreak` | `horizontal_rule` | profile, default `---` |
| Inline link | `Link{Inline, dest, title}` | `Link{form: Inline}` | mark `link` | `[text](url "title")`; `<url>` destination when it has spaces or unbalanced parentheses |
| Reference link | `Link{Reference \| Collapsed \| Shortcut, id}` | `Link{form: Ref{label, kind}}` | mark `link` + hint | same reference form while the label still resolves to the same target; else inline |
| Autolink `<url>`, `<email>` | `Link{Autolink \| Email}` | `Link{form: Angle}` | mark `link` + hint | `<url>` while text equals URL; else inline link |
| Extended autolink | plain `Text` → adapter post-pass | `Link{form: Bare}` | mark `link` + hint | bare text while it is still a valid autolink literal; else `<url>` |
| Image | `Image{dest, title}` + alt text | `Image{form}` | `image` | `![alt](src "title")` |
| Image with width (IMG-4) | `InlineHtml("<img …>")` → adapter | `HtmlImg{src, alt, title, width}` | `image{width}` | `<img src="…" alt="…" width="…">`; other attributes present → kept as `html_inline` |
| Backslash escape | text events split at the escape | `Text` + `Decoded` segment | text | re-escaped only where needed (§4.4) |
| HTML entity | `Text` whose range covers the entity | `Text` + `Decoded` segment | text | the literal character; `&nbsp;`, and `&`/`<` forms where needed |
| Raw HTML block (MD-4) | `HtmlBlock` + `Html` lines | `HtmlBlock` | `html_block` | raw source verbatim |
| Raw inline HTML (MD-4) | `InlineHtml` | `Html`, or `HtmlSpan` when a known phrasing tag pairs up | `html_inline`, or mark `html_span` | raw tags verbatim |
| Underline (rule 1) | `InlineHtml("<ins>")…("</ins>")`, also `<u>` | `HtmlSpan{ins \| u}` | mark `underline{tag}` | `<ins>…</ins>` for new; existing `<u>` kept |
| Subscript, superscript | `InlineHtml` pairs | `HtmlSpan{sub \| sup}` | marks `sub`, `sup` | `<sub>…</sub>`, `<sup>…</sup>` |
| Table + alignment | `Table(aligns)`, `TableHead`, `TableRow`, `TableCell` | `Table` → `TableRow` → `TableCell` | `table…` | pipe table in the table's own style |
| Task list | `TaskListMarker(bool)` in `Item` | `ListItem{task}` | `list_item{task}` | `[ ]` / `[x]` after the marker |
| Strikethrough | `Strikethrough` | `Strike{tildes}` | mark `strike` | `~~…~~` |
| Footnote reference | `FootnoteReference(label)` | `FootnoteRef` | `footnote_ref` | `[^label]` |
| Footnote definition | `FootnoteDefinition(label)` | `FootnoteDef` | `footnote_def` | `[^label]: ` + four-space continuation |
| Inline math `$…$` (MD-1) | `InlineMath` | `Math{form: Dollar}` | `math_inline` | `$tex$` |
| GitHub inline math (MD-6) | `InlineMath` with backtick-wrapped content **(E: E1)** | `Math{form: DollarBacktick}` | `math_inline` + hint | existing form kept; new formulas `$…$` |
| Block math `$$` (MD-1) | `Paragraph` with a single `DisplayMath` **(E: E3)** | `MathBlock{Dollars}` | `math_block` | `$$` / body / `$$` |
| ` ```math ` (MD-6) | `CodeBlock(Fenced("math"))` | `MathBlock{FencedMath}` | `math_block` | existing fenced form kept; new blocks `$$` |
| Display math inside a paragraph | `DisplayMath` among other inlines | `Math{form: Dollar, display}` | `math_inline{display}` | `$$tex$$` |
| Mermaid (MD-2) | `CodeBlock(Fenced("mermaid"))` | `CodeBlock` | `diagram` | fenced block with `mermaid` |
| Front matter (MD-3) | `MetadataBlock(YamlStyle)` | `FrontMatter` | `front_matter` | `---` / body / `---`, body verbatim |
| Alert (MD-7) | `BlockQuote(Some(kind))` | `Alert{kind}` | `alert{kind}` | `> [!KIND]` then `> ` lines |
| Reference definitions | `reference_definitions()` spans | `RefDefs` | not projected | never printed; kept verbatim |
| Unsupported syntaxes (§4.4, MD-5) | `Text` | `Text` | text | as typed, minimal escapes |

All options used are current pulldown-cmark flags: `ENABLE_TABLES`, `ENABLE_FOOTNOTES` (GitHub-compatible), `ENABLE_STRIKETHROUGH`, `ENABLE_TASKLISTS`, `ENABLE_YAML_STYLE_METADATA_BLOCKS`, `ENABLE_MATH`, `ENABLE_GFM` (alerts) **(V: S5; E: E1)**.

### 6.4 Node views

- **Math (MD-1).** Rendered KaTeX; clicking (or Enter on a node selection) opens a small source editor under the formula with a live preview rendered on each change; Esc or clicking away closes it. Each change sets the node's `tex` attribute, which syncs like any edit. Parse errors show KaTeX's error text in the preview and do not block saving.
- **Mermaid (MD-2).** Rendered SVG (inserted after `mermaid.parse` succeeds); click opens the source editor with a debounced live preview; an invalid diagram shows the error and keeps the last good picture. Insert > Diagram inserts a template.
- **HTML block (MD-4).** Shows `safe`, the HTML sanitized in Rust; an "edit source" affordance opens `raw` in the source editor. The webview never sanitizes and never shows unsanitized input: when the user edits the source, the view shows a neutral placeholder until the ack brings the new `safe`.
- **Front matter (MD-3).** A collapsible block titled "Front matter" at the top of the document, collapsed by default, body edited as plain monospace text.
- **Inline HTML.** Paired known phrasing tags (`kbd`, `mark`, `small`, `abbr`, `cite`, `q`, `samp`, `var`, `span`, …) render as that tag with sanitized attributes around normally editable text. Anything else (comments, unknown or unpaired tags) is a small grey chip showing the tag name; double-click edits its source.
- **Image.** Shows the image through the `mdimg` protocol (§9), a placeholder with the alt text when missing or blocked, and selection handles; properties are edited in the image dialog (IMG-5).
- **Code block.** A language picker in the block's corner; highlighting by decorations computed only for code blocks near the viewport.
- **Task item.** A real checkbox; clicking sets `task`.
- **Alert.** Coloured callout with its title; the kind is changed from the context menu.
- **Footnote.** References render as superscript numbers in order of first reference; clicking jumps to the definition, which is shown in place with a "Footnote *label*" gutter.

Every source editor inside a node view is a plain `<textarea>`-like CodeMirror instance without history, with `spellcheck="false"`.

### 6.5 Commands, keys and state

One **command registry** in TypeScript: `{ id, labelKey, shortcut?, isEnabled(state), isActive(state), run(ctx) }`. The menu bar, toolbar, context menus and the keymap are all generated from it, which satisfies "every toolbar command is in a menu" (UI-2), state reflection (UI-5) and shortcut display (UI-7) with one definition, and leaves room for D-17.

- Formatting commands are ProseMirror commands (`toggleMark`, block type changes that carry the `id` attribute over, list wrap/lift/sink from `prosemirror-schema-list`, table commands from `prosemirror-tables`, plus custom ones for alerts, footnotes, math, images, front matter and Clear Formatting).
- Shortcuts are those of requirements §5.5, bound in one keymap that sits above both editors. Tab/Shift+Tab: indent/outdent in a list item, next/previous cell in a table, a tab character in a code block, nothing elsewhere. F6/Shift+F6 cycles menu bar, toolbar, editor and status bar.
- Document-level commands (save, undo, toggle view, export, print) flush the sync layer first and then call Rust.

### 6.6 Markdown-aware typing (§5.3)

`prosemirror-inputrules`, one plugin, removed when the setting is off:

- Block rules: `# `…`###### ` heading; `- `, `* `, `+ ` bullet item; `1. ` / `1) ` numbered item; `[ ] ` / `[x] ` at the start of an item makes it a task; `> ` quote; ` ``` ` (optionally with a language) then Enter, code block; `$$` then Enter, math block; `---` then Enter, horizontal rule.
- Inline rules, applied when the closing delimiter is typed: `**x**`, `__x__` strong; `*x*`, `_x_` em; `` `x` `` code; `~~x~~` strike; `$x$` inline math; `[text](url)` link; a typed URL followed by a space becomes a link with the `bare` hint.
- With the setting off, typed punctuation stays literal text and is escaped on write, which is what "what you see" means in that mode.

### 6.7 Paste and drop

- **Rich paste (HTML on the clipboard).** ProseMirror's clipboard parser maps the pasted DOM onto the schema: headings, lists, tables, links, code, block quotes, bold/italic/strike, `<u>`/`<ins>` → `underline`, `<sub>`, `<sup>`; everything the schema cannot hold (colours, fonts, sizes, alignment, spans, classes) falls away by construction. A `transformPastedHTML` step first removes Word/Office wrapper markup and comments. Pasted nodes carry no IDs, so Rust prints them as new Markdown with the document's style. This is the "convert to Markdown" of §5.1: schema parse in the webview, Markdown text from the Rust printer.
- **Images inside pasted HTML.** `data:` images are sent to Rust and saved like pasted bitmaps; `file:` sources are imported (copied) through Rust; `http(s)` sources stay as remote references (blocked until allowed).
- **Plain text paste (Ctrl+V with text only).** The text is sent to `md_parse_fragment`, parsed by the same Rust parser, and inserted as formatted content; inside a code block or source editor it is inserted literally.
- **Ctrl+Shift+V** always inserts literal text.
- **Bitmap paste (IMG-2, IMG-3).** If the clipboard has an image file item: for an untitled document, a dialog asks to save first and continues after a successful Save As; then the bytes go to `image_save_pasted` as a raw request body **(V: S15)**, Rust writes `<doc dir>/<images dir>/image-YYYYMMDD-HHMMSS[-n].png` and returns the relative path, and the webview inserts an `image` node.
- **File drop.** Tauri's native drag-drop handler stays enabled, because it is the only source of real file paths; on Windows it cannot be combined with HTML5 drag-and-drop inside the page **(V: S13, S27)**. Consequence, accepted: dragging selected text or blocks inside the editor is disabled in v1 (`dragstart` is cancelled). A dropped `.md`/`.markdown`/`.txt` opens (W-4); a dropped image shows a two-button prompt, "Link to the file where it is" or "Copy into the images folder", and inserts at the drop position.
- **Copy/cut** put ProseMirror's HTML and plain text on the clipboard (raw view: the selected source text).

### 6.8 Find and replace

- Formatted view: `prosemirror-search` (match case, whole word, next/previous, replace, replace all) with its decorations; replacements are ordinary transactions and sync as edits.
- Raw view: `@codemirror/search` with the same options plus regular expressions.
- One find bar component (Ctrl+F / Ctrl+H) drives whichever view is active; the regex toggle is enabled only in raw view. The query survives a view toggle.

### 6.9 Raw view configuration

Markdown language with nested code languages, GitHub-like highlight theme (light/dark), optional line numbers and word wrap (View menu, persisted), monospace font, `spellcheck="true"` on the content element, `Decoration.mark` with `spellcheck="false"` on code, URL and front-matter syntax nodes (best effort, SP-3), no history extension, zoom by font size.

## 7. Rust core

### 7.1 Workspace layout

```
mdedit/
├─ Cargo.toml                       workspace; toolchain pinned in rust-toolchain.toml
├─ resources/strings.en.json        every UI string (TC-7)
├─ crates/
│  ├─ md-core/                      pure Rust; no Tauri, no OS calls; also builds as a CLI for tests
│  │  ├─ text.rs        SourceText, LineIndex, Splice, Eol, UTF-16 ↔ byte conversion
│  │  ├─ parse/         pulldown.rs (event → tree adapter), autolink.rs, inline_html.rs, window.rs
│  │  ├─ tree.rs        Tree, TopBlock, Block, BlockKind, InlineMap, Seg, RefIndex
│  │  ├─ project.rs     Tree → PBlock; normalize(); content hashes
│  │  ├─ ops.rs         EditBatch, Op, PNode; intended-tree construction; phantoms
│  │  ├─ emit/          inline.rs (L0, L1), block.rs (region reprint), marker.rs, table.rs, escape.rs
│  │  ├─ style.rs       StyleProfile, hints
│  │  ├─ verify.rs      commit_batch, fallback ladder, reconcile(), audit
│  │  ├─ history.rs     Txn, History
│  │  ├─ map.rs         pm_to_src, src_to_pm, line/column mapping
│  │  ├─ shadow.rs      Shadow, Patch computation
│  │  ├─ sanitize.rs    ammonia configuration, image-source rewriting
│  │  ├─ render_html.rs Tree → HTML for export (GitHub-like DOM)
│  │  └─ stats.rs       word and character counts, outline
│  ├─ md-export/        html.rs (self-contained file assembly), docx.rs (docx-rs), pagesetup.rs
│  ├─ md-platform/      lib.rs (trait Platform), windows/{fs,registry,shell,webview,dialogs}.rs, stub.rs
│  └─ md-files/         encoding.rs, save.rs (atomic), watcher.rs, recovery.rs, settings.rs, recent.rs, images.rs
├─ src-tauri/           main.rs, actor.rs (DocumentActor), registry.rs, commands/*.rs, protocol.rs (mdimg),
│                       export.rs (hidden webview orchestration), windows.rs, cli.rs, tauri.conf.json
└─ ui/                  TypeScript (Vite): shell/, commands/, formatted/ (schema, toPM, fromPM, nodeviews,
                        inputrules, sync/{diff,applyPatch,flush}), raw/, exportpage/, strings.ts
```

`md-core` has no dependency on Tauri or the OS, which keeps the round-trip logic testable from `cargo test`, fuzzable, and reusable on other platforms (D-1).

### 7.2 Key types outside the model

```rust
pub struct FileBinding {
    pub path: Option<PathBuf>, pub encoding: &'static Encoding, pub bom: bool,
    pub dominant_eol: Eol, pub mixed_eol: bool, pub lossy_decode: bool,
    pub disk: Option<DiskFingerprint>,          // size, mtime, xxh3 of bytes at last load/save
    pub saved_text_hash: u64, pub recovery_id: Uuid,
}
pub enum DocMsg {                                // DocumentActor inbox; each carries a oneshot reply
    Apply(EditBatch), RawApply(RawBatch), Undo(View), Redo(View), SwitchView(SwitchReq),
    Projection(Channel<ProjChunk>), Text, Save(SaveOpts), Reload{discard: bool}, ConvertEol(Eol),
    ParseFragment(String), Snapshot, AllowRemoteImages, DiskEvent(DiskEvent), RecoveryTick, Close,
}
pub struct Settings { theme, typing_conversions, images_dir, always_load_remote_images, raw_line_numbers,
                      raw_word_wrap, show_toolbar, show_status_bar, zoom, page_setup, window, recent }
```

### 7.3 Edit protocol (formatted view)

The wire types below are defined once, as Rust types with `serde`; the TypeScript declarations are generated from them at build time (`ts-rs`, **Assumed**), so the two sides cannot drift silently.

```ts
type EditBatch = { doc: number, base_rev: number, seq: number, kind: "typing"|"command"|"paste"|"other",
                   ops: Op[], sel_before: PSel|null, sel_after: PSel|null, t: number }
type Op =
  | { op: "leaf",     id: number, block: PBlock | PCell }      // leaf or cell replaced; same ID, type may change
  | { op: "attrs",    id: number, attrs: Record<string, unknown> }   // container attributes only
  | { op: "children", parent: number /* 0 = document */, from: number, remove: number, insert: PNode[] }
type PNode = { keep: number } | PBlock | PItem | PRow          // new nodes may contain {keep} children

type Ack   = { rev: number, dirty: boolean, patches: Patch[], images?: ImageInfo[], stats?: Stats,
               ids?: [number, number][] /* webview-minted → reassigned, only on collision */ }
type Patch = { at: { replace: number } | { parent: number, from: number, remove: number }, with: PNode[] }
```

**Diff in the webview** (`sync/diff.ts`), run when the channel is free, between `lastSentDoc` and the current document:

```
diffChildren(oldParent, newParent):
  skip the common prefix and suffix of children that are the identical object (structural sharing)
  if exactly one old and one new child remain, with the same id and node type:
       text block / atom:   emit {op:"leaf"}
       container:           emit {op:"attrs"} if attributes differ; recurse into its children
  else emit {op:"children", from, remove, insert: newMid.map(encode)}
encode(node): its id exists in lastSentDoc and the node is the identical object → {keep:id}
              its id exists and the type matches → {keep:id}, and emit leaf/attrs/children ops for its inside
              otherwise → full PNode (children encoded recursively)
```

**Rules of the channel**

1. **Optimistic and single-flight.** ProseMirror never waits for Rust. At most one `doc_apply` is in flight; transactions made meanwhile are covered by the next diff, so batches coalesce naturally under load.
2. **State-based.** Ops carry the new state of what changed, not operations. Re-applying or coalescing is harmless, and Rust never has to replay editor steps.
3. **Flush before anything that needs the truth:** save, undo/redo, view switch, export, print, close.
4. **Rust-originated changes arrive only as replies** (ack patches, undo, reload, view switch). Events never carry document content. There is therefore no concurrent editing to resolve; `base_rev` is a consistency check, and a mismatch makes Rust answer `Stale`, after which the webview calls `doc_projection` and replaces its document (**resync**, the universal repair).
5. **Applying a patch.** A patch is applied in a transaction tagged `origin: "rust"` (not re-reported), mapping the selection. If the target block was changed locally after the batch was captured, the patch is skipped: that block is in the next batch anyway and Rust will judge it again. Patches wait for `compositionend` during IME input.
6. **ID minting.** At load Rust grants the webview a range of unused IDs; the dedupe plugin assigns from it. Rust validates uniqueness and can reassign in the ack.

### 7.4 Commands (webview → Rust)

All commands are async, validate that the calling window owns `doc`, and return `Result<T, AppError>` where `AppError = { code: string, params: object }` (the webview formats the message from the strings file).

| Command | Request | Reply |
|---|---|---|
| `app_bootstrap` | — | `{ strings, settings, assoc: AssocStatus, recovery: RecoveryEntry[], doc: DocOpen \| null }` |
| `doc_new` | — | `DocOpen` |
| `doc_open` | `{ path?: string, raw?: boolean }` (no path → native Open dialog) | `DocOpen \| { focused_existing: true } \| { opened_in_new_window: true }` |
| `doc_projection` | `{ doc, channel }` | stream of `ProjChunk { seq, blocks: PBlock[], images: ImageInfo[], id_range?: [number, number], last: boolean }` |
| `doc_text` | `{ doc }` | raw bytes (UTF-8, line breaks as `\n`) |
| `doc_apply` | `EditBatch` | `Ack` |
| `raw_apply` | `{ doc, base_rev, changes: { from: LC, to: LC, text: string }[], sel_before, sel_after, kind, t }` | `{ rev, dirty }` |
| `doc_undo`, `doc_redo` | `{ doc, view }` | `ViewDelta = { rev, dirty, formatted?: { patches, sel: PSel }, raw?: { changes, sel } } \| { nothing: true }` |
| `view_switch` | §5.2 | §5.2 |
| `doc_save` | `{ doc }` | `{ saved: FileMeta } \| { need: "path" \| "encoding", unmappable?: string[] } \| { conflict: "disk_changed" }` |
| `doc_save_as` | `{ doc, encoding?, eol?, overwrite_conflict? }` (native Save dialog inside) | as `doc_save` |
| `doc_convert_eol` | `{ doc, to: "crlf" \| "lf" }` | `ViewDelta` |
| `doc_reload` | `{ doc, discard: boolean }` | `ViewDelta` |
| `doc_close` | `{ doc, decision: "save" \| "discard" }` | `{ closed: boolean }` |
| `md_parse_fragment` | `{ doc, text }` | `PBlock[]` |
| `image_save_pasted` | raw body = image bytes; headers: `doc`, `mime` | `{ src, info: ImageInfo }` |
| `image_import` | `{ doc, path, mode: "link" \| "copy" }` | `{ src, info }` |
| `image_pick` | `{ doc }` (native file dialog, image filters) | `{ path } \| null` |
| `remote_images_allow` | `{ doc }` | `{ images: ImageInfo[] }` |
| `doc_export` | `{ doc, kind: "html" \| "pdf" \| "docx", embed_images?: boolean }` (native Save dialog inside) | `{ path } \| { cancelled: true }` |
| `doc_print` | `{ doc }` | `{ ok: true }` |
| `settings_set` | `Partial<Settings>` | `Settings` |
| `recent_clear`, `recent_remove` | `{ path? }` | `string[]` |
| `assoc_register`, `assoc_unregister`, `assoc_open_settings` | — | `AssocStatus` |
| `recovery_restore`, `recovery_discard` | `{ id }` | `DocOpen` / `{}` |
| `window_new` | `{ path? }` | `{}` |
| `open_external` | `{ url }` (http, https, mailto only) | `{}` |
| `ctx_menu_reply` | `{ req, items: CtxItem[] }` | `{}` |

`DocOpen = { doc, rev, meta: FileMeta, view: "formatted" | "raw", too_large: boolean, stats }`, `FileMeta = { path, name, encoding, bom, eol, mixed_eol, read_only, lossy_decode }`, `ImageInfo = { src, key, state: "local" | "missing" | "remote_blocked" | "remote" | "data" }`.

### 7.5 Events (Rust → webview)

| Event | Payload | When |
|---|---|---|
| `doc:meta` | `{ dirty, meta }` | after save, reload, encoding/EOL change |
| `file:changed` | `{ kind: "modified" \| "deleted" \| "renamed", new_path?, dirty }` | watcher (§8.4) |
| `settings:changed` | `Settings` | another window changed settings |
| `theme:system` | `"light" \| "dark"` | Windows theme change |
| `ctx:query` | `{ req, x, y }` | native context menu is about to open (§11.3) |
| `ctx:command` | `{ id }` | a custom context-menu item was chosen |
| `close:requested` | `{}` | the window's close button, Exit, or shutdown |
| `export:progress` | `{ stage }` | long exports |
| Tauri `tauri://drag-drop` | `{ paths, position }` | files dropped on the window |

### 7.6 What crosses per keystroke, and F-10

**Per keystroke in formatted view:** nothing synchronous. After the frame is painted, one `doc_apply` carrying one `leaf` op — the changed paragraph's runs as JSON, typically 0.2–2 KB — and one `Ack` of about 60 bytes with an empty patch list. While a call is in flight further keystrokes produce no calls. In raw view: one `raw_apply` with the changed text and two line/column pairs; Rust applies the splice and does not parse.

**Typing latency (< 50 ms).** Latency is ProseMirror's local transaction and DOM update; Rust is not on that path. The sync plugin's own work per transaction is one identity scan of the top-level children and a `fromPM` of the changed block.

**Rust work per batch** (in the actor, after the keystroke is already on screen): build splices (microseconds), splice the string, re-parse — about 20 ms for a full parse of 500 KB **(E: E4)**, proportional to the window with windowed re-parse **(Assumed: well under 1 ms for a typical paragraph)** — then project and hash the affected blocks and compare. During fast typing in a large document the single-flight rule simply makes batches larger.

**Open time for 500 KB (< 2 s).** Budget, to be measured in M1:

| Step | Estimate | Basis |
|---|---|---|
| Read, detect, decode | < 5 ms | Assumed |
| Parse with offsets | ≈ 20 ms | **E: E4** |
| Build tree, source map, style profile, projection, JSON | 30–60 ms | Assumed |
| IPC transfer and `JSON.parse` (≈ 1.5 MB) | 30–60 ms | Assumed |
| `toPM` and first ProseMirror render | 300–1200 ms | Assumed — this is Bet 3 |

Levers, in the order they will be applied if the measurement requires them: (1) **chunked projection** — the first chunk (about 150 blocks) is rendered and shown immediately, the rest is appended in idle slices, and the editor is read-only until the last chunk (a second or less); (2) `content-visibility: auto` with an intrinsic-size estimate on top-level block elements so off-screen blocks skip layout and paint; (3) KaTeX, Mermaid and code highlighting only for node views near the viewport (`IntersectionObserver`), Mermaid's chunk loaded on first need; (4) windowed re-parse (§4.5) to keep per-batch CPU low.

**Files above 2 MB** open in raw view (`too_large: true`), where Rust does no parsing while typing; the status bar offers "Switch to formatted view", which runs the normal `view_switch` after a warning. The threshold is one constant; if M1 shows ProseMirror cannot hold 500 KB within budget, the fallback is to lower it and report that F-10's formatted-view target is missed — the requirement itself marks the target "to be validated by the prototype".

**Cold start (NF-1).** The window is created hidden, the page shows the shell immediately, `app_bootstrap` returns settings/strings, and the document stream starts in parallel with page load. KaTeX, Mermaid and CodeMirror are separate chunks not loaded at start.

## 8. Files

### 8.1 Encoding detection and preservation (F-3)

Detection order on raw bytes: (1) BOM: `EF BB BF` → UTF-8 with BOM; `FF FE` → UTF-16 LE; `FE FF` → UTF-16 BE. (2) Strict UTF-8 validation succeeds → UTF-8 without BOM (pure ASCII lands here). (3) BOM-less UTF-16 heuristic: even length and NUL bytes in more than 30 % of the odd (LE) or even (BE) positions of the first 64 KB. (4) Otherwise the **system ANSI code page** (`Platform::system_ansi_encoding()`, `GetACP` on Windows) — as the requirement says; no statistical guessing.

Decoding and encoding use `encoding_rs` 0.8.44 **(V: S19)**. The status bar shows the encoding; clicking it opens "Reopen with encoding…" and "Save with encoding…". Save uses the original encoding and BOM; Save As offers UTF-8, UTF-8 with BOM, UTF-16 LE, UTF-16 BE and the ANSI code page. Before encoding to a non-Unicode target Rust scans for unmappable characters; if any exist `doc_save` returns `need: "encoding"` with samples, and the webview asks: "Save as UTF-8 instead / Cancel" (never lossy). New files are UTF-8 without BOM.

### 8.2 Line endings (F-4)

Covered in §4.7. `FileBinding.dominant_eol` is the majority at load (CRLF on a tie and for new files). The status-bar EOL field opens "Convert to LF / CRLF".

### 8.3 Atomic save (NF-4)

1. Flush the webview; take `text`; encode to bytes.
2. If `disk` fingerprint no longer matches the file on disk, return `conflict: "disk_changed"`; the webview asks to overwrite, reload, or Save As.
3. Write the bytes to `.<name>.mdedit-<random>.tmp` **in the same directory**, flush, `FlushFileBuffers`.
4. `Platform::atomic_replace(tmp, target)`: on Windows `ReplaceFileW` when the target exists (keeps attributes, ACLs and creation time), `MoveFileExW(MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)` otherwise **(Assumed: standard Win32 behaviour)**. On failure the temp file is deleted and the original is intact; the error names the cause (read-only, sharing violation, no permission) and offers Save As.
5. Update `disk`, `saved_text_hash`, history `saved_at`; delete the recovery copy; tell the watcher the new fingerprint so it ignores its own event; add to recent files.

### 8.4 External change detection (F-8)

`notify` 8.2.2 **(V: S19)** watches the file's **parent directory** non-recursively (so replace-by-rename saves from other editors, deletions and renames are all seen), filtered to the file's name, debounced 250 ms. On an event, and again whenever the window gains focus (network drives), Rust compares size, mtime and content hash with `disk`:

- different content → `file:changed {kind: "modified", dirty}`. The webview shows a bar: clean document — "The file changed on disk. Reload / Ignore"; dirty document — "The file changed on disk **and you have unsaved changes**. Reload and lose my changes / Keep my version / Save As…".
- missing → `kind: "deleted"`: "The file was deleted or moved. Save to recreate it / Save As… / Close". A rename event with the old name gives `kind: "renamed"` with the new path and offers to follow it.

Reload is a normal transaction (minimal splice between old and new text), so it can be undone.

### 8.5 Crash recovery (F-11)

- Folder: `%LOCALAPPDATA%\MDEdit\recovery\` (from `Platform::local_data_dir()`).
- For each dirty document: `<uuid>.md` (the canonical text, UTF-8) and `<uuid>.json` (`{ original_path | null, encoding, bom, eol, disk_fingerprint, saved_text_hash, time, pid, process_start }`), each written atomically.
- Schedule: 2 s after the last commit, and at the latest 20 s after the first commit since the previous write — always inside the required 30 s. The actor writes from its own text; the webview is not involved, and the edited file is never touched.
- Deleted on successful save, on close with "Don't save", and on normal close of a clean document.
- At start, the primary instance lists entries whose owning process is not running (`pid` plus start time) and passes them in `app_bootstrap`; the first window shows "Recovered documents" with Restore / Discard per entry. Restore opens a window with the recovered text, marked dirty, bound to the original path; if the file on disk no longer matches the stored fingerprint the conflict bar of §8.4 is shown.
- Because Rust holds the document, a crash or reload of the *webview* alone loses nothing: the page boots again and re-requests the projection.

### 8.6 Recent files (F-9)

`Settings.recent`: up to 10 absolute paths, most recent first, compared case-insensitively; updated on open and save; shown in File > Open Recent with missing files greyed out. Each update also calls `Platform::add_recent_document(path)` (§12.2) for the taskbar jump list.

### 8.7 File types and size (F-1, F-10)

`.md`, `.markdown` and `.txt` are all parsed as Markdown. Open/Save dialogs (`tauri-plugin-dialog` 2.8.4 **(V: S19)**) filter on these. Files above 2 MB open raw (§7.6).

## 9. Images and security

### 9.1 Trust model

The document is untrusted input (it may come from anywhere). The webview is treated as a display surface that could be confused by hostile content, so it gets no capability that hostile content could abuse: no file API, no network, no shell. Every capability is a Rust command that validates its arguments against the document Rust itself holds.

### 9.2 Serving local images (IMG-1, NF-3)

- A custom URI scheme `mdimg`, registered with `register_asynchronous_uri_scheme_protocol`; on Windows the webview addresses it as `http://mdimg.localhost/…` **(V: S13)**. This is request interception inside the webview, not a listening socket: no other program can reach it. The handler receives a context that identifies the calling webview **(V: S17)**.
- URL shape: `http://mdimg.localhost/<doc>/<key>`. **The webview never sends a path.** `key` indexes the document's `ImageTable`, which Rust builds from the image nodes of its own tree: `key = hash(resolved target)`, `ImageSource::Local(absolute path) | Remote(url) | Data`. Relative paths resolve against the document's folder; absolute paths and `file:` URLs are accepted as written (IMG-1). The webview learns `src → key` pairs from `ProjChunk.images` and `Ack.images`.
- The handler serves a local file only if all hold: the calling window owns `<doc>`; `key` is in that document's table (so the file is referenced by the document as Rust sees it); the extension is an image type (`png jpg jpeg gif webp bmp ico svg avif`); the first bytes match that type's signature. It answers with the right `Content-Type`, `X-Content-Type-Options: nosniff`, and for SVG an extra `Content-Security-Policy: sandbox` header. Anything else is 403/404, and the image node view shows the placeholder with the alt text.
- A path the user types in the image dialog becomes servable only after the edit reached Rust and Rust's tree contains it.

### 9.3 Remote images (IMG-6, TC-4)

- The webview has **no network access at all**; `img-src` does not include `http:` or `https:`. A remote image is fetched **by Rust** through the same `mdimg` URL: the handler sees `ImageSource::Remote`, and only if `doc.remote_allowed || settings.always_load_remote_images` does it download with `ureq` 3.5.1 **(V: S19)** (TLS, 15 s timeout, 25 MB limit, at most 5 redirects, no cookies, no referrer, generic user agent), check that the body is an image by signature, and return it (cached in memory per document).
- When a projection contains remote images and loading is not allowed, their `state` is `remote_blocked`: node views show placeholders and the window shows the bar "This document references remote images. Load remote images". The button calls `remote_images_allow`, which sets the per-document flag (lost when the document closes) and returns the updated states. The setting "Always load remote images" (default off) sets the global flag.
- Because blocking is enforced in Rust and by the content security policy, an `<img>` hidden in raw HTML cannot reach the network either: the sanitizer rewrites every `src` to an `mdimg` URL.

### 9.4 HTML sanitization (MD-4, NF-3)

Sanitizing happens in Rust (`md-core::sanitize`, `ammonia` 4.2.4 **(V: S19)**) when the projection or an export is built; the webview receives only `safe` strings and assigns them with `innerHTML`.

- Allowed elements follow GitHub's list (headings, `p`, `br`, `hr`, `b i strong em s strike del ins u sub sup kbd mark small abbr cite q samp var code pre tt`, `a`, `img`, `picture`, `source`, lists, `dl dt dd`, tables, `blockquote`, `details summary`, `div span`, `figure figcaption`, `ruby rt rp`, `time`, `wbr`).
- Allowed attributes: `href` (schemes `http`, `https`, `mailto`, and relative), `src` (rewritten as in §9.3), `alt title width height align colspan rowspan open`. Removed always: `script`, `style`, `iframe`, `object`, `embed`, `form` controls, every `on*` attribute, `style`, `class`, `id`, `srcset` with remote URLs.
- KaTeX runs with `trust: false`; Mermaid with `securityLevel: "strict"`; both outputs come from bundled code operating on text.

### 9.5 Content security policy and webview hardening

```
default-src 'none';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' http://mdimg.localhost data: blob:;
font-src 'self' data:;
connect-src ipc: http://ipc.localhost;
object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'
```

- Set in `tauri.conf.json`; Tauri adds hashes/nonces for the bundled scripts at build time, and `ipc:` / `http://ipc.localhost` is the IPC endpoint **(V: S14)**. `'unsafe-inline'` for styles is needed by KaTeX and Mermaid output; scripts stay strict, so even a sanitizer miss cannot execute.
- No remote code: all assets are in the executable (TC-4). No `eval`: **(Assumed for Mermaid 12; tested in M2 — fallback in §15)**.
- Navigation is locked: `on_navigation` allows only the app's own origin, `on_new_window` denies everything **(V: S13)**. A clicked link calls `open_external` (scheme allow-list) or, for a relative link to a Markdown file, `window_new`.
- Tauri capabilities expose only MDEdit's own commands to the document windows and the export window; no filesystem, shell or HTTP plugin is exposed to JavaScript. `withGlobalTauri` is off.
- WebView2 settings applied through the platform layer at window creation: browser accelerator keys off, built-in zoom control off (`zoom_hotkeys_enabled(false)` **(V: S13)**), dev tools off in release, autofill and password saving off, built-in error page off. Reports exist that disabling accelerator keys is unreliable **(V: S22)**, so every shortcut is also handled and cancelled in the page's own keymap.

## 10. Export and print

### 10.1 Shared pipeline

```
Document snapshot (text + Arc tree)
   └─ md-core::render_html  → body HTML, GitHub DOM structure, raw HTML sanitized, with placeholders:
                               <span class="mdx-math" data-tex>, <pre class="mdx-mermaid">, <pre><code class="language-x">
        └─ hidden "export" webview (light theme, github-markdown-light.css, same KaTeX/Mermaid/highlighter as the editor)
              render_static(body) → body with KaTeX HTML+MathML, Mermaid inline SVG, highlighted code spans
              ├─ HTML  : string back to Rust → md-export::html assembles the file
              ├─ PDF   : Platform::print_to_pdf(export webview, path, PageSetup)
              ├─ Print : export window shown as "Print preview" → Platform::show_print_ui
              └─ DOCX  : rasterize(math, diagrams, non-PNG/JPEG images) → PNG bytes back to Rust → md-export::docx
```

The export webview is created on first use, hidden, with the same content security policy, and reused. It always uses the light style (V-7). Math and diagrams therefore look the same in the editor, HTML, PDF and print, because the same libraries render them.

### 10.2 HTML (EX-1)

One file: `<!doctype html>`, `<meta charset="utf-8">`, title (front-matter `title:` line if present, else first H1, else file name), one `<style>` with github-markdown-light, the highlight theme and — only if the document has math — KaTeX's CSS with its WOFF2 fonts as `data:` URIs; body `<article class="markdown-body">…</article>`. Math is pre-rendered KaTeX markup, Mermaid is inline SVG, no scripts. Images, by the user's choice in the export dialog: **linked** (paths rewritten relative to the output file when on the same drive, else `file:` URLs; remote URLs kept) or **embedded** (Rust reads each local file and, if remote loading is allowed, fetches each remote one; `data:` URIs).

### 10.3 PDF (EX-2)

The export webview holds the static document plus an injected `@page { size: A4 | Letter portrait | landscape; margin: … }` rule. `Platform::print_to_pdf` reaches WebView2 through `WebviewWindow::with_webview` → `PlatformWebview::controller()` **(V: S12)** → `ICoreWebView2_7::PrintToPdf` with `ICoreWebView2PrintSettings`: page width/height and margins in inches, orientation, `ShouldPrintBackgrounds = true`, and, when "header and footer" is on, `ShouldPrintHeaderAndFooter = true`, `HeaderTitle = <document title>`, `FooterUri = ""` **(V: S9)**. What that engine prints is fixed: date and title in the header, page number in the footer **(V: S9)** — this is the limit the requirements already accept (§13 of the requirements). The interfaces are in `webview2-com` 0.39.1 **(V: S19)**.

### 10.4 Print (EX-4)

Ctrl+P / File > Print renders the document in the export webview, shows that window titled "Print preview — *name*" (owned by the document window), and calls `ICoreWebView2_16::ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER)`, which opens the browser's print-preview dialog **(V: S10)** with printer, paper size, orientation, margins and headers/footers. The `@page` rule from Page Setup supplies the initial values **(Assumed)**. The window closes on the page's `afterprint` event **(Assumed; fallback: the window has a Close button)**. File > Page Setup edits `Settings.page_setup` (size, orientation, margins, header/footer on/off), used by both PDF and print.

### 10.5 DOCX (EX-3)

`md-export::docx` walks the tree and writes with `docx-rs` 0.4.22, which lists paragraphs, runs and text formatting, tables, numbering, images, hyperlinks, footnotes and styles as supported **(V: S19, S20)**.

| Markdown | Word |
|---|---|
| Headings 1–6 | paragraph styles `Heading1`…`Heading6` |
| Paragraph, bold, italic, strike, underline, sub, sup | `Normal` + run properties (`vertAlign` for sub/sup) |
| Inline code / code block | character style `InlineCode` / paragraph style `CodeBlock` (Consolas, light shading); no colours |
| Bullet, numbered, nested lists | two numbering definitions with nine levels; start number honoured |
| Task item | list paragraph starting with ☐ or ☑ |
| Table | Word table, bold header row, column alignment as paragraph alignment |
| Link | hyperlink run |
| Image | inline picture (PNG/JPEG/GIF bytes read by Rust; other formats rasterized by the export webview); width honoured |
| Footnote | Word footnote at the reference |
| Block quote, alert | style `Quote`; alert adds a bold title line |
| Horizontal rule | empty paragraph with a bottom border |
| Math, Mermaid | PNG pictures at 2× scale (D-18 keeps native equations for later) |
| Raw HTML block | omitted; inline HTML tags dropped, their text kept |
| Front matter | omitted |

Rasterizing in the export webview: Mermaid SVG and KaTeX markup (wrapped in an SVG `foreignObject` with KaTeX's CSS and fonts inlined) are drawn to a canvas and read back as PNG **(Assumed; fallback: `CallDevToolsProtocolMethod("Page.captureScreenshot")` with a clip rectangle, via the platform layer)**.

## 11. UI shell

### 11.1 Menu bar: in the webview

**Decision: the menu bar is HTML inside the webview**, directly under the native title bar.

- *Dark theme.* A native Win32 menu bar has no supported dark mode. Tauri's menu library can paint the bar itself dark using undocumented window messages, but "the theme only affects the menu bar itself and not submenus or context menu" **(V: S11)**. A half-dark menu fails V-7.
- *Keyboard.* Focus is always inside the webview while editing; with an HTML menu, shortcuts, Alt access keys and the editor's keymap are one keymap in one place, with no dependence on how WebView2 forwards accelerators to the host.
- *State and strings.* Checked/enabled state (UI-5) comes straight from editor state with no IPC, and labels come from the same strings file as everything else.
- *Cost, accepted:* the look is not pixel-native, and the component must be built: ARIA `menubar`/`menu`/`menuitem`/`menuitemcheckbox`, roving focus, Alt or F10 to enter, underlined access keys (`Alt+F`), arrow-key navigation, type-ahead, Esc to return focus to the editor, shortcut text right-aligned (UI-7). For macOS later, the same menu model feeds Tauri's native menu instead (D-1).

The window keeps its native frame and title bar (`*` marker, F-7; dark title bar through the window theme **(Assumed)**).

### 11.2 Toolbar, status bar, dialogs

- **Toolbar (UI-2):** one row, ARIA `toolbar` with roving tabindex, in the specified order: Heading dropdown (Normal, H1–H6) · Bold, Italic, Strikethrough, Underline · Quote, Inline Code, Link · Bullet, Numbered, Task list · Table (grid picker), Image · right-aligned Formatted/Raw toggle. Buttons are views of registry commands; pressed state from `isActive`. In raw view the formatting buttons are disabled. Hidden via View > Toolbar.
- **Status bar (UI-3):** view mode (click toggles) · `Ln, Col` in raw view or word count in formatted view (count from Rust `Ack.stats`) · encoding (click: reopen/save with encoding) · line endings (click: convert) · zoom (click: reset to 100 %). ARIA `status` for the passive fields.
- **Dialogs** are HTML `<dialog>` elements, themed: Insert/Edit Link, Insert/Edit Image (file picker button → `image_pick`, URL, alt, title, width), Insert Table, Save As options (encoding and line endings, then the native file dialog), Page Setup, Export options, Settings, Keyboard Shortcuts, About, the save-changes prompt (Save / Don't Save / Cancel), and the bars for external changes, remote images and recovered documents. File pickers themselves are native.
- **Settings:** theme (System / Light / Dark), Markdown-aware typing on/off, images folder (default `images`), Always load remote images, raw view line numbers and word wrap, show toolbar / status bar, file-type registration (Register / Unregister / Open Windows default-apps settings, with the current status).

### 11.3 Context menus (UI-4, SP-2)

**Decision: the native WebView2 context menu, edited by Rust.** Spelling suggestions exist only in the menu WebView2 draws itself; a host-drawn menu cannot obtain them today (a proposed API is still in review) **(V: S7)**. WebView2 lets the host remove default items and add its own to the default menu, and reports selection of custom items **(V: S6)**.

Flow, implemented in `md-platform::windows::webview` on `ICoreWebView2_11::ContextMenuRequested`:

1. Take a deferral. Remove default items that make no sense in an editor (back, forward, reload, save as, print, share, inspect, and the browser's own undo/redo), keeping the spell-check items, Cut, Copy, Paste, Paste as plain text and Select all.
2. Emit `ctx:query {req, x, y}`. The page looks at what is under the pointer (table cell, image, link, alert, plain text) and answers `ctx_menu_reply {req, items}` — a list of `{ id, label, enabled, checked?, children? }` from the command registry: table (insert/delete row and column, column alignment, delete table), image (Properties…), link (Edit…, Open, Remove), alert (type submenu).
3. Rust creates the items with `CreateContextMenuItem`, inserts them after the spelling section, completes the deferral, and WebView2 shows the menu. If the page does not answer within 150 ms the filtered default menu is shown.
4. Choosing a custom item raises `CustomItemSelected`; Rust emits `ctx:command {id}` and the page runs the command.

The native menu follows the profile's colour scheme, set to match the app theme **(Assumed)**. That "Add to dictionary" is among the default spell-check items is **Assumed** (it is in the browser's own menu).

### 11.4 Themes and zoom (V-7, V-8)

- `data-theme="light|dark"` on the root; system preference followed through `prefers-color-scheme` and the `theme:system` event, overridable in settings. The shell uses CSS variables; the document area uses the scoped github-markdown-css build; `@media (forced-colors: active)` rules keep borders, focus rings and selection visible in Windows high-contrast themes (NF-5).
- **Zoom applies to the document, not the chrome.** Formatted view: CSS `zoom` on the document container **(Assumed to work with ProseMirror's coordinate math; fallback: WebView2's own zoom factor, which also scales the shell)**. Raw view: font size. Range 50–400 % in steps; Ctrl+wheel (the page receives it because built-in zoom control is off), Ctrl+Plus/Minus; reset from the View menu and the status bar. Ctrl+0 is "normal paragraph".

### 11.5 Spell check (SP-1 to SP-3)

- `spellcheck="true"` on both editors' content elements; WebView2's built-in checker underlines misspellings using the Windows spell-checking service and the user's Windows languages **(V: S31 for the engine; multi-language behaviour inside WebView2 is disputed — S32 — and is a listed risk)**.
- Exclusions (SP-3): `spellcheck="false"` on code blocks, inline code, math, front matter, HTML source editors, and auto-link text in the formatted view; decoration-based and best-effort in raw view.
- Suggestions and Add to dictionary come from the native context menu (§11.3).

### 11.6 Accessibility (NF-5)

Roles as above; the formatted editor is `role="textbox" aria-multiline="true"` with real semantic elements inside (headings, lists, tables), so a screen reader reads structure; node views expose labels ("Formula", "Diagram", "Image: *alt*"); all dialogs trap focus and restore it; every command is reachable by keyboard through the menu.

## 12. Windows integration and platform layer

### 12.1 Start-up, command line, windows

- `main`: `Platform::set_app_identity()` (explicit AppUserModelID `MDEdit.App`, before any UI **(V: S21)**) → check the WebView2 runtime (`Platform::webview_runtime_version()`); if missing, a native message box explains it and offers to open the download page, then exits (TC-5) → load settings → register the single-instance plugin first **(V: S24)** → build Tauri.
- Command line (W-3): `mdedit.exe [--raw] [file …]`. Each file gets a window; no file gives an untitled document. The single-instance callback receives the second launch's arguments and working directory **(V: S24)** and does the same.
- **One document per window (F-2).** `WindowRegistry` maps window label ↔ `DocId`. Open (Ctrl+O, recent, drop, second launch): if the file is already open, focus that window; else if the current window holds an untouched untitled document, load into it; else create a new window. Ctrl+N always creates a window.
- Window size, position and maximized state are saved per close into settings and restored with a check that the rectangle is on a connected monitor (UI-6). Per-monitor DPI is handled by Tauri and WebView2.
- Closing: `CloseRequested` is intercepted; a dirty document makes the page show the save prompt; Exit walks all windows.

### 12.2 File associations and jump list (W-1, W-2, F-9)

`Platform::register_file_assoc(exe)` writes, under `HKCU\Software\Classes`:

```
MDEdit.Document\(Default)                    = "Markdown Document"
MDEdit.Document\AppUserModelID               = "MDEdit.App"
MDEdit.Document\DefaultIcon\(Default)        = "<exe>,0"
MDEdit.Document\shell\open\command\(Default) = "\"<exe>\" \"%1\""
.md\OpenWithProgids\MDEdit.Document          = ""        (same for .markdown and .txt)
Applications\<exe name>\shell\open\command   = "\"<exe>\" \"%1\""
Applications\<exe name>\SupportedTypes       : .md, .markdown, .txt
```

plus `HKCU\Software\MDEdit\Capabilities` and `HKCU\Software\RegisteredApplications` so the app is listed in Windows' default-apps page, then `SHChangeNotify(SHCNE_ASSOCCHANGED)`. "Unregister" deletes exactly these keys. Windows requires the user to confirm a default app, so the command ends by opening `ms-settings:defaultapps` **(Assumed URI)**.

- **W-2:** at start, `Platform::file_assoc_status()` reads the registered command; if it names a different path than the running executable, the first window shows "MDEdit has moved. Repair file associations?".
- **Jump list:** `Platform::add_recent_document(path)` calls `SHAddToRecentDocs` with the app's AppUserModelID. Windows shows such items in the taskbar jump list only when the app is a registered handler for the file type and the IDs match **(V: S21)** — which is why the ProgID carries `AppUserModelID`, and why the jump list exists only after registration, as F-9 states.

### 12.3 Portable settings (W-5, TC-5)

- Settings path: `<exe dir>\mdedit.settings.json` if `Platform::is_dir_writable(exe dir)`, else `%APPDATA%\MDEdit\settings.json`. Written atomically, owned by the one process; other windows learn of changes through `settings:changed`.
- WebView2's user-data folder is set explicitly (`data_directory`) to `%LOCALAPPDATA%\MDEdit\WebView2`; left alone, WebView2 would create it next to the executable **(V: S30)**. Recovery files are under `%LOCALAPPDATA%\MDEdit\recovery`.
- Build: `tauri build --no-bundle` **(V: S29)** produces the single executable with all web assets embedded; no installer. The executable has the placeholder icon (W-6) and is unsigned (NF-7).

### 12.4 The platform abstraction (TC-6)

All OS-specific code is in the crate `md-platform`. The rest of the program sees only this trait; the Windows implementation uses the `windows` crate and `webview2-com`.

```rust
pub trait Platform: Send + Sync + 'static {
    // identity and environment
    fn set_app_identity(&self);
    fn webview_runtime_version(&self) -> Option<String>;
    fn fatal_message(&self, title: &str, text: &str, open_url: Option<&str>);
    fn local_data_dir(&self) -> PathBuf;                      // %LOCALAPPDATA%\MDEdit
    fn roaming_config_dir(&self) -> PathBuf;                  // %APPDATA%\MDEdit
    fn is_dir_writable(&self, dir: &Path) -> bool;
    fn process_is_alive(&self, pid: u32, started: u64) -> bool;
    // files
    fn atomic_replace(&self, tmp: &Path, target: &Path) -> io::Result<()>;
    fn system_ansi_encoding(&self) -> &'static encoding_rs::Encoding;
    // shell integration
    fn file_assoc_status(&self) -> AssocStatus;               // NotRegistered | Registered { exe, is_current }
    fn register_file_assoc(&self, exe: &Path) -> Result<()>;
    fn unregister_file_assoc(&self) -> Result<()>;
    fn open_default_apps_settings(&self) -> Result<()>;
    fn add_recent_document(&self, path: &Path);
    // webview-bound features
    fn harden_webview(&self, w: &WebviewWindow, opts: &WebviewOpts) -> Result<()>;   // accelerators, zoom control, colour scheme
    fn install_context_menu(&self, w: &WebviewWindow, hook: Arc<dyn ContextMenuHook>) -> Result<()>;
    fn print_to_pdf(&self, w: &WebviewWindow, out: &Path, page: &PageSetup) -> BoxFuture<'static, Result<()>>;
    fn show_print_ui(&self, w: &WebviewWindow) -> Result<()>;
}
```

A `stub` implementation (no registry, plain rename, no context-menu hook) lets `cargo test` and non-Windows builds compile today.

### 12.5 Designed for later, not built (requirements §11)

- **D-1 Linux and macOS.** `md-core`, `md-files` and `md-export` contain no OS calls. A port adds `md-platform/src/{linux,macos}.rs` implementing the trait (rename-based atomic replace, XDG or Application Support folders, desktop-file or UTI registration, the system's recent-documents call, and PDF/print through that webview's API). The page code is engine-neutral. Known differences to handle at that time: spell-check and context-menu hooks differ per engine (the HTML context menu already exists as a fallback), CSS `zoom` and canvas rasterizing must be re-tested on WebKit, and macOS expects a native global menu — the menu model of §6.5 can feed Tauri's native menu API there.
- **D-2 Other UI languages.** Add `resources/strings.<lang>.json` and a `language` setting. Nothing else changes: labels are looked up by key from the command registry, Rust reports errors as codes, access keys are entries in the strings file, and dates and numbers go through `Intl`.
- **D-9 Split view.** This is where the stance pays off. A document gets a list of attached views instead of one active view, each with its own shadow. A commit already can produce both kinds of delta (block patches for a formatted view, text changes for a raw view — §3.6, §5.4); with split view the actor sends each attached view its delta after every commit. No editor ever talks to the other editor.
- **D-10 Tabs.** Every command already carries `doc`, and actors are per document. `WindowRegistry` changes from one document per window to a list; the page keeps one editor state per tab and a tab strip.
- **D-11 Outline pane.** `md-core::stats` produces `outline: [{ id, level, text }]` from the tree and includes it in acks when headings change; a side pane lists it and scrolls to the block by ID.
- Also unblocked: D-3 (the parser has flags for definition lists and wiki-links; each is one row in §6.3), D-15 (whole-file normalization is the `print_all` used by test P3), D-16 (a per-document "raw only" flag), D-17 (shortcuts and toolbar are data in the command registry).

## 13. Testing strategy (NF-6)

### 13.1 Corpus (`tests/corpus/`)

- CommonMark spec examples (current spec JSON) and the GFM spec's extension examples (tables, task lists, strikethrough, autolinks), each as a small document.
- Feature files for everything in requirements §4: alerts, footnotes, both math forms, Mermaid, front matter, raw HTML, the four editor-written tags, images with width.
- Awkward files: the experiment inputs of §18 (nested quotes with lazy lines, tabs, definitions before a paragraph, pipes in code inside tables, no final newline, entities, escapes, unsupported syntaxes).
- About fifty real-world READMEs and docs with mixed styles.
- Each file in variants generated by the test harness: LF, CRLF, mixed; with/without final newline; UTF-8, UTF-8 with BOM, UTF-16 LE/BE, Windows-1252.

### 13.2 Properties (Rust, `cargo test` + `proptest`, fuzzing with `cargo-fuzz`)

| # | Property | Covers |
|---|---|---|
| P1 | `encode(decode(bytes)) == bytes`, and open → save with no edits writes identical bytes, for every corpus variant | F-5, F-3, I5 |
| P2 | Source map: every `Verbatim` segment's slice equals its text; `src_to_pm(pm_to_src(p)) == p` for every content position; block spans tile the file without overlap | §4.2, V-4 |
| P3 | Fresh print fixpoint: `project(parse(print_all(project(parse(x))))) ≈ project(parse(x))` for every corpus file | serializer soundness, F-6 |
| P4 | **Locality:** for random single edits through the op API (retype a word, toggle a mark, toggle a task, insert/delete a row, split/join paragraphs, indent/outdent, wrap in quote, insert a block), every byte outside the edited block's old span is unchanged | F-5, I3 |
| P5 | **Verify soundness:** after any random op batch, the tree equals a full parse of the text, and either the projection ≈ the intent or a patch was returned | I1, I4 |
| P6 | Undo all = original bytes; redo all = bytes after edits; across interleaved raw and formatted batches | V-5 |
| P7 | Windowed re-parse yields the same tree as a full parse, for random splices | §4.5 |
| P8 | Minimal escaping: typing each string of a list of unsupported or innocent syntaxes (`[[link]]`, `==x==`, `:smile:`, `snake_case`, `2 * 3`, `#tag`, `a_b_c`, `+1`, `<3`, `C:\dir`) into a paragraph writes exactly that string, and it parses back to the same text | MD-5 |
| P9 | Style inference: a document using only `_`, `*` bullets, `~~~` fences etc. receives new nodes in the same style | F-6 |
| P10 | Raw edits: random text changes through `raw_apply` equal the same edits applied to a reference string, in every EOL variant; new lines use the dominant EOL | F-4 |
| P11 | Differential check: block structure from our adapter versus `comrak` (a dev-dependency used only as an oracle for GitHub's parser) on the whole corpus; differences are listed and triaged | "looks like GitHub" |
| P12 | Sanitizer: a list of XSS vectors yields no script, handler or remote reference; `mdimg` handler refuses paths not in the table and non-image content | NF-3 |

Golden files: for about 200 scripted edits (including the three worked examples) the exact output file is stored and compared byte for byte.

### 13.3 TypeScript tests (Vitest, no browser)

`toPM`/`fromPM` are inverses on generated `PBlock` trees; the diff produces ops that, applied to the old `PBlock` tree, give the new one; patches apply; input rules; the menu model's keyboard navigation. A **sync soak test** drives random ProseMirror transactions (model and transform layers run without a DOM) through the real diff into the `md-core` CLI over stdin/stdout and checks that no correction storm occurs and that both sides stay ≈.

### 13.4 End-to-end (WebdriverIO with `tauri-driver`, which supports Windows through the Edge WebDriver **(V: S16)**)

Open → edit → save → compare bytes; toggle view keeps caret and scroll; undo in the other view; paste a bitmap into titled and untitled documents; table commands from the context menu; remote-image bar; external modification, deletion and conflict prompts; kill the process and restore on restart; second launch opens a second window; large file opens raw; exports produce valid files (HTML parsed, PDF page count, DOCX unzipped and inspected); theme switch; zoom limits; keyboard-only run through every menu. A performance script opens the 500 KB corpus file and records open time and typing latency (input event to next frame) for F-10 and NF-1.

## 14. Requirement coverage

Status is "Met by design" unless marked **At risk** (reason given; details in §15).

| ID | Where and how |
|---|---|
| TC-1 | Tauri 2 + evergreen WebView2 on Windows 10 1809+/11 x64. No architecture-specific code; ARM64 is a second build target, not built in v1. |
| TC-2 | `md-core`, `md-files`, `md-export`, `md-platform` are Rust: file I/O, encoding, parsing, source map, round-trip, export, OS integration (§7.1). |
| TC-3 | Tauri 2.12.x (current stable **(V: S4)**; Tauri 3 is alpha and not used) with WebView2. Toolbar and both editors are TypeScript on ProseMirror and CodeMirror. The menu bar, status bar and dialogs are also HTML in the webview (decision §11.1, as the brief permits); they contain presentation only, all logic is Rust. |
| TC-4 | All assets embedded in the executable; Mermaid/KaTeX/CodeMirror are lazy chunks. The webview has no network access; the only network client is Rust's remote-image fetch, gated by IMG-6 (§9.3). |
| TC-5 | One executable from `tauri build --no-bundle`; start-up check for the WebView2 runtime with a message and download link (§12.1). |
| TC-6 | `trait Platform` in `md-platform`; registry, jump list, PDF/print, context-menu/spell-check hook, atomic replace and ANSI code page are all behind it (§12.4). |
| TC-7 | `resources/strings.en.json` holds every string; served to the webview at bootstrap; Rust errors are codes formatted from the same file (§2.2, §7.4). |
| V-1 | Documents open in ProseMirror with every construct rendered and editable in place (§6.2–6.4). |
| V-2 | CodeMirror 6 shows the exact source with highlighting, optional line numbers, monospace (§6.9). The only transformation is displaying each line break as one newline; the bytes stay in Rust. |
| V-3 | One command `view.toggle` bound to Ctrl+/, View menu, toolbar and status bar (§5.1). |
| V-4 | Caret, selection and scroll are mapped through source byte offsets (§5.3). |
| V-5 | Flush before switching; one Rust history for both views (§5.2, §5.4). |
| V-6 | github-markdown-css; no user CSS hook. |
| V-7 | Light/dark from system with override (§11.4); export webview is always light (§10.1). **At risk in one detail:** dark colouring of the native context menu and title bar is assumed. |
| V-8 | Document zoom 50–400 % by Ctrl+wheel and Ctrl+Plus/Minus; reset in View menu and status bar; Ctrl+0 unbound from zoom (§11.4). **At risk:** CSS `zoom` with ProseMirror is assumed; fallback is WebView2's zoom factor. |
| §4.1, §4.2 | Every listed feature has a row in §6.3. |
| MD-1 | `$…$` and `$$…$$` parsed with `ENABLE_MATH`; KaTeX node views with source editor and live preview (§6.4). |
| MD-2 | `mermaid` fenced blocks → `diagram` node view with source editor and live preview (§6.4). **At risk:** Mermaid under the strict CSP is assumed. |
| MD-3 | Front matter is an opaque leaf, collapsible node view, bytes preserved (§4.6, §6.4). |
| MD-4 | Raw HTML kept verbatim in the text; displayed after sanitizing in Rust; HTML blocks editable as source; the editor writes only `<ins>`, `<sub>`, `<sup>`, `<img width>` (§6.3, §9.4). |
| MD-5 | Unsupported syntax is plain text; reused source is never re-escaped; fresh text uses tiered minimal escaping; property P8 (§4.4). |
| MD-6 | ` ```math ` and ``$`…`$`` recognized by the adapter and rendered as math; new formulas written as `$`/`$$` (§4.2, §6.3). |
| MD-7 | `ENABLE_GFM` alerts → `alert` node; Insert > Alert; kind change from the context menu as a marker splice (§4.3, §6.4). |
| §5.1 | Marks and block types in §6.3/§6.5; Underline Ctrl+U → `<ins>`; sub/sup in Format menu; find/replace §6.8; paste §6.7; print §10.4. |
| §5.2 | Insert commands in the registry (§6.5): link, table grid picker and table operations, inline code, code block with language picker, rule, footnote, math, diagram template, alert, task item, front matter. |
| §5.3 | Input rules, switchable in settings (§6.6). |
| §5.5 | One keymap from the command registry with exactly the listed shortcuts (§6.5). |
| SP-1 | `spellcheck="true"` on both editors, WebView2's checker (§11.5). **At risk:** a 2026 report of native spell check not applying to CodeMirror 6 on Chromium 152 in some hosts **(V: S8)**; multi-language behaviour in WebView2 is disputed **(S31, S32)**. |
| SP-2 | Native WebView2 context menu kept for misspelled words, extended with app items (§11.3). **At risk:** that suggestions and "Add to dictionary" survive alongside custom items is assumed. |
| SP-3 | `spellcheck="false"` on code, math, front matter, auto-link text; best effort by decorations in raw view (§11.5). |
| IMG-1 | Relative, absolute and http(s) sources resolved by Rust and served through `mdimg`; placeholder with alt text on failure (§9.2, §6.4). |
| IMG-2 | Bitmap paste → `image_save_pasted` → PNG in the images folder with a unique name; file drop → link or copy prompt (§6.7). **Accepted limitation:** dragging content inside the editor is disabled because Tauri's native file-drop handler and HTML5 drag-and-drop cannot coexist on Windows. |
| IMG-3 | Paste into an untitled document first runs Save As (§6.7). |
| IMG-4 | Image dialog; `![alt](path "title")` without width, `<img src alt width>` with width (§6.3, §11.2). |
| IMG-5 | Image context menu → Properties dialog; clearing width turns the node back into Markdown syntax on the next print (§6.3). |
| IMG-6 | Remote images fetched only by Rust and only when allowed per document or by the global setting; info bar; permission dropped on close (§9.3). |
| F-1 | `.md`, `.markdown`, `.txt` all parsed as Markdown (§8.7). |
| F-2 | One document per window; opening another file creates a window; single process (§12.1). |
| F-3 | Detection order BOM → UTF-8 → UTF-16 heuristic → system ANSI; saved in the original encoding; Save As choice; status bar; unmappable characters prompt for UTF-8 (§8.1). |
| F-4 | EOL bytes are part of the canonical text; new lines use the dominant EOL; CRLF for new files; convert command; mixed files preserved (§4.7). |
| F-5 | No splice without a semantic change; smallest-unit splices; untouched bytes never rewritten; properties P1, P4 (§4). |
| F-6 | Hints → siblings → `StyleProfile` → defaults (§4.4); property P9. |
| F-7 | Dirty = text hash differs from saved hash; `*` in the title; save prompt on close (§5.4, §12.1). |
| F-8 | Directory watcher plus focus re-check; modified/deleted/renamed; conflict wording when dirty (§8.4). |
| F-9 | Recent list of 10 in settings and File menu; `SHAddToRecentDocs` with matching AppUserModelID once registered (§8.6, §12.2). |
| F-10 | Typing is local to ProseMirror; open pipeline budget and levers; > 2 MB opens raw (§7.6). **At risk:** ProseMirror's first render of 500 KB is unmeasured (Bet 3, M1). |
| F-11 | Recovery copy written by the actor at most 20 s after a change, under `%LOCALAPPDATA%`, deleted on save/close, offered at next start, including untitled documents (§8.5). |
| EX-1 | Self-contained HTML with embedded CSS, linked or embedded images, pre-rendered KaTeX, inline Mermaid SVG (§10.2). |
| EX-2 | WebView2 `PrintToPdf` of the light static document with page size, orientation, margins and the engine's header/footer (§10.3). |
| EX-3 | `docx-rs` mapping table; math and diagrams as PNG (§10.5). **At risk:** the PNG rasterizing path is assumed. |
| EX-4 | `ShowPrintUI` browser dialog on the print-preview window; Page Setup feeds `@page` (§10.4). |
| UI-1 | HTML menu bar with exactly the listed menus, generated from the command registry (§11.1). |
| UI-2 | One toolbar row in the specified order; every button is a registry command that also appears in a menu; hideable (§11.2). |
| UI-3 | Status bar fields (§11.2). |
| UI-4 | Native context menu with table, image, link, alert items, spelling items and Cut/Copy/Paste (§11.3). |
| UI-5 | `isActive`/`isEnabled` evaluated on every editor state change, locally (§6.5). |
| UI-6 | Window geometry in settings, validated against monitors; per-monitor DPI by Tauri/WebView2 (§12.1). |
| UI-7 | Alt access keys, arrow navigation and shortcut labels in the HTML menu; F6 pane cycling (§11.1, §6.5). |
| UI-8 | English strings file (TC-7). |
| W-1 | HKCU ProgID, Open command, OpenWith entries, Capabilities; Unregister removes them; opens Windows default-apps settings (§12.2). |
| W-2 | Start-up comparison of the registered path with the running executable; repair prompt (§12.2). |
| W-3 | `mdedit.exe [--raw] [file …]` (§12.1). |
| W-4 | Double-click and "Open with" through the registered command and single-instance forwarding; drop through Tauri's drag-drop event (§12.1, §6.7). |
| W-5 | Settings JSON next to the executable when writable, else `%APPDATA%`; WebView2 data under `%LOCALAPPDATA%` (§12.3). |
| W-6 | Placeholder icon. |
| NF-1 | Hidden-until-ready window, lazy chunks, parallel bootstrap (§7.6). **At risk:** dominated by WebView2 process start, unmeasured. |
| NF-2 | Rust binary plus compressed web assets; Mermaid is the largest part. **At risk until measured in M9;** fallback is Mermaid's smaller build **(V: S26)**. |
| NF-3 | Sanitizing in Rust, strict CSP, no remote code, no file or network access from the webview, `mdimg` serves only referenced image files (§9). |
| NF-4 | Temp file in the same folder, flush, atomic replace (§8.3). |
| NF-5 | ARIA roles for menu, toolbar, status bar, dialogs; semantic editor DOM; full keyboard operation; forced-colors support (§11.6). |
| NF-6 | Golden corpus with CommonMark and GFM examples, properties P1–P12, TypeScript tests, WebdriverIO end-to-end tests (§13). |
| NF-7 | No signing, licensing or publishing work in v1. |

## 15. Assumptions and risks

Ranked, most dangerous first.

| # | Assumption or risk | Verified? | What breaks if wrong | Cheapest test; fallback |
|---|---|---|---|---|
| 1 | **Bet 1.** An optimistic ProseMirror projection can be kept ≈ to the Rust model, with corrections so rare the user never sees the caret jump or text revert. The equivalence relation (§3.5) covers all everyday transient states. | No. Design only. | Typing feels broken (text changes under the caret); the central idea of the plan fails in use even though files stay correct. | M1 soak test: 100 000 random ProseMirror transactions through the real diff into `md-core`; count corrections. Fallback: "quiet corrections" — Rust still wins in the model, but a correction to the block that has the caret is delivered only when the caret leaves it. |
| 2 | **Stance cost.** Two representations of the document structure exist (Rust tree, ProseMirror schema) and `project`/`toPM`/`fromPM`/`normalize` must agree exactly; every feature touches both languages; undo and every Rust-originated change is a round trip. This is a weakness the stance forces. | It is a fact of the design, not an assumption. | Slower feature work and a class of "the two sides disagree" bugs that a webview-owned design would not have. | Mitigations: `PBlock` is the single contract, with TypeScript types generated from the Rust definitions (Assumed: `ts-rs`); the soak test and P5 run in CI; `resync` repairs any divergence at run time. |
| 3 | **Bet 3.** ProseMirror in WebView2 opens a 500 KB document in under 2 s and types under 50 ms. | No. | F-10 missed for large files in formatted view. | M1 measurement with the 500 KB corpus file. Levers in §7.6; last resort is lowering the raw-view threshold. |
| 4 | **Spell check through WebView2** works in both editors, in the user's Windows languages, and the native context menu keeps suggestions and "Add to dictionary" when app items are added. | Partly. Custom items on the default menu and the "no suggestions in host-drawn menus" limit are documented **(S6, S7)**. A 2026 report says native spell check failed to apply to CodeMirror 6 on Chromium 152 in Electron and for one plain-Chrome user **(S8)**. Language behaviour is disputed **(S31, S32)**. | SP-1/SP-2 partly unmet (most likely in raw view or for second languages). | One-day spike in M1: a Tauri window with a contenteditable and a CodeMirror editor, misspelled words in two languages, a `ContextMenuRequested` handler that logs item names and adds one item. Fallback: the Windows `ISpellChecker` API from Rust with editor decorations and our own suggestion items — more work, and no longer "the checker built into WebView2". |
| 5 | **Bet 2.** pulldown-cmark offsets are exact enough for inline splicing everywhere. | Yes for every construct in E1–E3 and E6, LF and CRLF. Not exhaustive. | L0 would write a splice at a wrong offset. The self-check and the verify loop catch it and fall back to L1, so the cost is precision (a whole paragraph reprinted), not corruption. | P2 over the whole corpus in M1. |
| 6 | **pulldown-cmark is not GitHub's parser.** Edge cases may differ from github.com; extended autolinks and inline-HTML pairing are our own code. | Partly: CommonMark and GFM flags verified **(S5)**; autolink gap verified **(E1)**. | Some documents look slightly different from GitHub (never data loss: text is canonical). | P11 differential test against comrak on the corpus; fix adapter or accept listed differences. |
| 7 | **WebView2 COM features through Tauri**: `PrintToPdf` on a hidden webview, `ShowPrintUI`, `ContextMenuRequested` with deferral, settings. | Access path verified **(S12)**; interfaces documented **(S6, S9, S10)**. Calling them from Rust is unverified, and one public account calls `PrintToPdf` via COM from Rust "brittle" **(S33)**. | EX-2, EX-4, UI-4 implementation trouble. | Half-day spike in M1 producing a PDF from a hidden webview. Fallbacks: show the export window while printing to PDF; `window.print()` for the dialog; an HTML context menu without spelling items. |
| 8 | **Mermaid 12 runs under `script-src 'self'`** (no `unsafe-eval`) and fits the size target. | No (search was inconclusive). Size: full build pulls ELK, Cytoscape and KaTeX **(S18)**. | MD-2 would need a looser policy, or NF-2 is missed. | Load Mermaid under the CSP in M2 and build once to measure. Fallbacks: render diagrams in a separate capability-less webview with a looser policy that returns SVG text, which is then sanitized; use the smaller Mermaid build **(S26)**. |
| 9 | **Windowed re-parse is equivalent to a full parse** under the acceptance rules of §4.5. | Mechanisms verified (E5); equivalence not proven. | The view could briefly show a wrong structure until the audit corrects it. | P7; fallback is full re-parse always (≈ 20 ms per batch at 500 KB, off the typing path). |
| 10 | **CSS `zoom`** on the ProseMirror container keeps caret placement and table selection correct. | No. | Mis-placed carets at zoom ≠ 100 %. | Ten-minute manual test in M1. Fallback: WebView2 zoom factor (scales the shell too). |
| 11 | **`prosemirror-tables` with `inline*` cells** behaves (cursor in empty cells, cell selection, commands). | No. | Table editing bugs. | Try in M2. Fallback: one wrapper paragraph per cell, hidden from the wire form. |
| 12 | **DOCX pictures for math/diagrams** via canvas rasterizing of SVG/`foreignObject`. | No. | EX-3 math/diagram images missing or wrong. | Spike in M7. Fallback: DevTools-protocol screenshot of each element through WebView2. |
| 13 | **No drag-and-drop of content inside the editor** is acceptable. | Limitation verified **(S13, S27)**; acceptability is a product judgement. | Users miss drag-to-move. | Later: receive dropped files through WebView2's own web-message objects and re-enable HTML5 drag-and-drop (Assumed feasible). |
| 14 | Print-preview window closes on `afterprint`; `@page` sets the dialog's defaults; native context menu and title bar follow the dark theme; `ms-settings:defaultapps` opens the right page; "Add to dictionary" is a default menu item. | No (all Assumed). | Cosmetic or one extra click. | Checked during M5/M7/M8; each has a trivial fallback named in its section. |
| 15 | **Cold start under 1.5 s and package under 30 MB.** | No. | NF-1/NF-2 targets missed. | Measure in M1 (empty shell) and M9 (full app). |
| 16 | **Encoding heuristics** (UTF-16 without BOM; non-UTF-8 means ANSI) pick the right encoding. | No. | Mojibake on open; the status bar shows the guess and "Reopen with encoding" fixes it; no bytes change unless the user saves. | Corpus variants in P1. |
| 17 | **`ReplaceFileW`** behaves atomically on local NTFS and acceptably on network and cloud-synced folders. | Assumed from Win32 documentation. | Save errors in some folders. | Manual test on OneDrive and SMB in M4; fallback rename path already present. |
| 18 | **Toolchain.** The installed Rust is 1.84.1; the single-instance plugin needs 1.90+ **(S24)** and the comrak oracle 1.89+ **(S1)**. Experiments used comrak 0.49.0, the newest that builds on 1.84. | Verified. | Nothing in the design; the build needs `rustup update` first. | M0. |

## 16. Build plan

| # | Milestone | Size | Ends with (demonstrable) |
|---|---|---|---|
| M0 | **Foundations.** Workspace and crates, toolchain update, CI, corpus import with encoding/EOL variants, `md-core` CLI skeleton, `encoding.rs`. | S | `cargo test` passes P1 (decode/encode identity) on the whole corpus. |
| M1 | **Risk prototype: "the loop".** pulldown adapter, tree, source map and self-check, `project`, `normalize`, `apply` for `leaf`/`attrs`/simple `children` ops with L1 printing, verify loop with full re-parse, Rust history — for paragraphs, headings, lists, quotes, code blocks, emphasis, links. A minimal Tauri window: ProseMirror with those nodes, the sync plugin (single-flight diff, ack/patch), open, save, undo through Rust. Three short platform spikes: spell check + context-menu items (risk 4), `PrintToPdf` on a hidden webview (risk 7), CSS zoom (risk 10). | L | A window where one can open a corpus file, type, undo and save, with `git diff` showing only the touched characters. A report with: soak-test correction count (target: zero unexpected), P2/P4/P5 results, 500 KB open time and typing latency against F-10, cold-start time of the shell, and the three spike outcomes. **Go/no-go on Bets 1 and 3.** |
| M2 | **Whole Markdown surface.** Full schema and mapping table; adapter post-passes (autolinks, inline HTML, math forms); node views for math, Mermaid, HTML, front matter, footnotes, alerts, tasks, images (placeholder protocol); tables; region reprint with verbatim reuse; style inference; L0 with source pool; tiered escaping; input rules; paste. | L | Every feature file of the corpus opens, edits and saves; the three worked examples and ~200 golden edits pass byte for byte; P3, P8, P9 pass. |
| M3 | **Raw view and switching.** CodeMirror setup, `raw_apply`, `view_switch` with caret and scroll mapping, cross-view undo, find and replace in both views. | M | Scripted demo of V-3 to V-5: edit in one view, toggle, caret at the same spot, undo in the other view. P6, P10 pass. |
| M4 | **Files.** Encoding UI, EOL conversion, atomic save, watcher and conflict bars, crash recovery, recent files, settings store, multi-window, single instance, command line. | M | Kill the process mid-edit and restore; edit the file in another program and see the prompts; a UTF-16 CRLF file round-trips. |
| M5 | **UI shell.** Command registry, HTML menu bar, toolbar, status bar, dialogs, native context menu, themes, zoom, strings file, accessibility pass. | M | Every command of UI-1 run by keyboard only, in light and dark themes, with a screen reader announcing menus. |
| M6 | **Images and security.** `mdimg` protocol and image table, remote gate and info bar, paste and drop flows, sanitizer, CSP, navigation lock, WebView2 hardening. | M | A hostile test document (scripts, handlers, remote trackers, path tricks) loads with nothing executed, nothing fetched and nothing served outside the table; P12 passes. |
| M7 | **Export and print.** Export webview, `render_html`, HTML assembly, PDF, print preview, Page Setup, DOCX. | M | The feature-tour document exported to HTML, PDF and DOCX and printed, visually matching the formatted view in light theme. |
| M8 | **Windows integration.** Register/unregister/repair, default-apps hand-off, jump list, missing-runtime message, portable versus `%APPDATA%` settings. | S | On a clean Windows VM: copy the exe, register, double-click a `.md`, see the jump list; move the exe and get the repair prompt. |
| M9 | **Performance and hardening.** Windowed re-parse with audit (P7), chunked load, off-screen skipping, fuzzing of adapter and op application, full end-to-end suite, P11 triage, size and start-up measurements. | M | A results sheet for F-10, NF-1, NF-2 and a green end-to-end run of the core flows. |

## 17. Rejected decisions

| Alternative | Why it was considered | Why rejected |
|---|---|---|
| **The other ownership model: the webview editor owns the document**; Rust parses at open and serializes at save. | Much less protocol: no per-keystroke sync, no equivalence relation, ProseMirror's own history, one representation while editing. It is the common design (Milkdown, Tiptap-based editors). | Excluded by the stance. On the merits: byte-exact round-trip then depends on carrying source fragments and dirty flags through a JavaScript editor model, i.e. the source map lives where it is hardest to test; save and crash recovery depend on asking the webview for the document; undo across raw and formatted views needs two histories stitched at each toggle; a webview crash loses the document. Its real advantage — no correction risk (risk 1) and less duplicated structure (risk 2) — is acknowledged. |
| **Text-canonical "live preview"**: the raw text is the only model and the formatted view is CodeMirror with rendering decorations (the Obsidian approach). | Round-trip fidelity is free, there is one editor, one undo history, and toggling views is trivial. | It does not deliver V-1 as specified: content is "rendered" by hiding syntax and placing widgets, so tables are not editable as grids, lists and quotes behave like text lines, and syntax reappears around the caret — not the WordPad-like surface the requirements describe (toolbar formatting state, table row/column commands, image handles). It also makes a JavaScript Markdown parser the judge of what is a heading, a table or a link (the decorations are the rendering), against TC-2, which puts parsing in Rust. What this plan keeps from it is its best idea: the text is the canonical store and edits are text splices. |
| **Pure-Rust UI without a webview** (egui, iced, Slint and similar). | One language, small binary, no WebView2 dependency, no IPC. | TC-3 fixes Tauri and WebView2. Beyond that: no Rust toolkit offers a rich-text editing widget with tables, IME, accessibility and spell check comparable to a browser's; KaTeX and Mermaid are JavaScript and would need an embedded engine anyway; GitHub-style rendering is CSS. |
| **comrak** as the parser (the building block proposed in the requirements). | Port of GitHub's own parser; every needed extension is a built-in option (alerts, both math forms, front matter, autolinks). Actively maintained, 0.59.0 **(V: S1)**. | Experiment E1 with 0.49.0 (the newest that builds on the installed toolchain): wrong inline position for a paragraph that follows a reference definition, a wrong end position for a list, an invalid range for an empty table cell, text nodes that merge escapes and entities so their source cannot be mapped 1:1; reference links are resolved with their form lost; reference definitions are absent from the tree. The project itself tracks inline source-position accuracy as an open problem **(S23)**. It is also 4–5× slower (≈ 91 ms versus ≈ 19 ms for 500 KB, E4). Kept as a test oracle (P11). |
| **markdown-rs** | mdast with byte offsets on every node and reference links kept as references. | E4: about 1.6–2.5 s to parse 500 KB, which alone breaks F-10. Text nodes merge across soft breaks and container prefixes (E1), so the inline map is coarse. No release since 1.0.0 in April 2025 **(V: S3)**; no alert support. |
| tree-sitter-markdown | Incremental parsing. | Not evaluated in depth (Assumed: split block/inline grammars and incomplete GFM extension coverage); a second, less-proven dependency for a problem the windowed re-parse already solves. |
| **Milkdown or Tiptap** on top of ProseMirror | Ready-made schema, commands and UI pieces; both maintained (Milkdown 7.23.0, Tiptap 3.33.1 **(V: S18)**). | Milkdown is built around a JavaScript Markdown pipeline, which duplicates the job the stance gives to Rust. Both add an abstraction over exactly the parts this design must control tightly (schema attributes for IDs and hints, the transaction pipeline, history). Raw ProseMirror modules are stable and sufficient. |
| **Sending editor operations** (ProseMirror steps) to Rust, or a CRDT/OT layer | Smaller messages; a well-known sync model. | Rust would have to re-implement ProseMirror's step semantics exactly, or host a CRDT with a Markdown mapping. State-based block diffs need neither, are idempotent, and with a single writer there is nothing concurrent to merge. |
| **Rust renders HTML; the webview is a bare `contenteditable`** that forwards input events | Purest form of the stance. | Every keystroke would wait for IPC before display, and IME, selection and clipboard handling would be rebuilt from nothing. An editor library as a projection gives responsiveness without giving up ownership. |
| **Editor-native undo** (prosemirror-history, CodeMirror history) | Free, well tuned. | Two histories that cannot see each other's edits; V-5 across toggles would need replaying or discarding one of them. One splice history in Rust is simpler and exact. |
| **Re-serializing the whole top-level block** on any change inside it | Simplest correct serializer; common practice. | A one-word edit in a long nested list would rewrite the list's bullets, indentation, numbering and wrapping — against F-5's intent. Kept only as the last rung of the fallback ladder. |
| **Always full re-parse** | Simplest; ≈ 20 ms at 500 KB. | Adequate, and it is how M1 ships; windowing is added because sustained typing in a 1–2 MB document would otherwise keep a core busy. It stays as the fallback. |
| **Native menu bar** (Tauri menu) | Native look, mnemonics and accessibility for free. | Dark theme covers only the bar, not its submenus **(V: S11)**; accelerator routing between WebView2 and the host is an extra uncertainty; state must be pushed over IPC. |
| **HTML context menu** | Fully themed, simplest to build. | Cannot show WebView2's spelling suggestions **(V: S7)**, which SP-2 requires. Kept as the fallback. |
| **A rope (`ropey`)** for the text | O(log n) edits and built-in line/UTF-16 indexing. | The parser needs a contiguous string on every re-parse; a `String` splice at 2 MB costs microseconds; one less dependency. |
| **One process per window** | Simplest isolation; mirrors WordPad. | Slower second window, settings and recent-file races between processes, no shared registry of open files; D-10 (tabs) would need the single-process model anyway. |
| **Tauri's asset protocol** for images | Built in. | Its scope is path patterns; NF-3 asks for "the image files the document references, image types only", which a per-document key table expresses exactly. |
| **Letting the webview load remote images** with a looser `img-src` once allowed | No HTTP client in Rust. | The policy would have to change at run time, and any sanitizer miss could reach the network. Fetching in Rust keeps the webview offline in every state. |
| **highlight.js, Shiki or `syntect`** for code | Wide language coverage. | Lezer grammars are already in the bundle for the raw view; using them for the formatted view and exports gives one engine and one theme. |
| **Typst or a Rust PDF writer** | No dependence on WebView2 COM for PDF. | EX-2 wants the PDF to look like the formatted view; the browser engine that draws the view is the only renderer that guarantees it. Reconsider only if risk 7 materializes. |
| **Reference definitions as hidden nodes in ProseMirror** | Uniform model. | A range deletion would silently remove them and break links elsewhere; keeping them out of the projection makes that impossible. |

## 18. Sources

### Web sources consulted (November 2026)

| # | URL | Used for |
|---|---|---|
| S1 | https://crates.io/api/v1/crates/comrak | comrak 0.59.0 (2026-10-26), BSD-2-Clause, MSRV 1.89 |
| S2 | https://crates.io/api/v1/crates/pulldown-cmark | pulldown-cmark 0.13.6 (2026-10-30), MIT, MSRV 1.71.1 |
| S3 | https://crates.io/api/v1/crates/markdown | markdown-rs 1.0.0 (2025-04-23), MIT |
| S4 | https://crates.io/api/v1/crates/tauri | Tauri 2.12.5 stable (2026-10-21); 3.0.0-alpha.6 exists |
| S5 | https://docs.rs/pulldown-cmark/latest/pulldown_cmark/struct.Options.html | option flags: GFM alerts, footnotes, math, YAML metadata blocks |
| S6 | https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/context-menus | adding/removing default context-menu items, custom items, deferral, `SelectedCommandId` |
| S7 | https://github.com/MicrosoftEdge/WebView2Feedback/blob/main/specs/CustomContextMenuSpellcheck.md | spelling suggestions unavailable to host-drawn menus; proposed API not final |
| S8 | https://discuss.codemirror.net/t/native-spellcheck-is-never-applied-to-a-codemirror-6-editing-host-on-chromium-152-electron-44/9886 | report of native spell check not applying to CodeMirror 6 (September 2026) |
| S9 | https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2printsettings | `PrintToPdf` settings; header/footer content |
| S10 | https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_16 | `ShowPrintUI`, `Print`, `PrintToPdfStream`; dialog kinds |
| S11 | https://rust-digger.code-maven.com/src/muda-0.15.3/CHANGELOG.md and https://deepwiki.com/tauri-apps/muda/5.1-windows-integration | native menu dark theme covers the bar only; undocumented messages |
| S12 | https://docs.rs/tauri/latest/x86_64-pc-windows-msvc/tauri/webview/struct.PlatformWebview.html | `controller()` → `ICoreWebView2Controller`, `environment()` |
| S13 | https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindowBuilder.html | `data_directory`, `zoom_hotkeys_enabled`, `on_navigation`, `on_new_window`, `disable_drag_drop_handler`, `http://<scheme>.localhost` on Windows |
| S14 | https://v2.tauri.app/security/csp/ | CSP configuration, `ipc:` / `http://ipc.localhost`, automatic hashes and nonces |
| S15 | https://v2.tauri.app/develop/calling-rust/ | `tauri::ipc::Response` for raw bytes, `Channel`, raw request bodies, async commands |
| S16 | https://v2.tauri.app/develop/tests/webdriver/ | `tauri-driver` on Windows, WebdriverIO |
| S17 | https://v2.tauri.app/release/tauri/v2.0.0-rc.17 | `UriSchemeContext` gives the calling webview to protocol handlers |
| S18 | https://registry.npmjs.org/prosemirror-view/latest , …/prosemirror-tables/latest , …/prosemirror-search/latest , …/@codemirror/view/latest , …/katex/latest , …/mermaid/latest , …/github-markdown-css/latest , …/@lezer/highlight/latest , …/@tiptap/core/latest , …/@milkdown/kit/latest | versions and licenses of the JavaScript libraries; Mermaid's dependencies |
| S19 | https://crates.io/api/v1/crates/docx-rs , …/ammonia , …/notify , …/encoding_rs , …/webview2-com , …/tauri-plugin-single-instance , …/ureq , …/tauri-plugin-dialog | versions, licenses and release dates of the Rust crates |
| S20 | https://raw.githubusercontent.com/bokuweb/docx-rs/main/README.md | docx-rs capability list |
| S21 | https://learn.microsoft.com/en-us/windows/win32/shell/appids | AppUserModelID, `SHAddToRecentDocs`, jump-list filtering by registered handler |
| S22 | https://learn.microsoft.com/microsoft-edge/webview2/concepts/browser-features and https://github.com/MicrosoftEdge/WebView2Feedback/issues/4278 | browser accelerator keys setting and a report of it not taking effect |
| S23 | https://github.com/kivikakk/comrak/issues/452 (seen through a search index) | comrak inline source-position accuracy is a tracked problem |
| S24 | https://v2.tauri.app/plugin/single-instance/ | single-instance callback arguments, registration order, Rust 1.90 requirement |
| S25 | https://katex.org/docs/options.html | KaTeX options (`output`, `trust`, `throwOnError`) |
| S26 | https://mermaid.js.org/config/usage.html | `mermaid.render`, `mermaid.parse`, `securityLevel`, smaller build |
| S27 | https://wyhinton.github.io/2026/01/14/Tauri-DragAndDrop-Issues (third party) | native file drop versus HTML5 drag-and-drop on Windows |
| S28 | https://lezer.codemirror.net/docs/ref/ | `highlightCode`, `tagHighlighter` |
| S29 | https://v2.tauri.app/reference/cli/ | `tauri build --no-bundle` |
| S30 | https://learn.microsoft.com/microsoft-edge/webview2/concepts/user-data-folder | default user-data folder is next to the executable; use a custom writable folder |
| S31 | https://blogs.windows.com/blog/2020/05/28/improved-spellcheck-microsoft-edge-83/ | Chromium on Windows uses Windows Spellcheck and the user's Windows languages |
| S32 | https://www.briskbard.com/forum/viewtopic.php?p=8622 (forum) | claim that WebView2 spell check follows only the default OS language |
| S33 | https://hackernews-dynamic.seasondane.workers.dev/news/48334266 (mirror of a discussion) | an account of `PrintToPdf` through COM from Rust being brittle |

### Local experiments

Run in the scratch directory `C:\Users\<user>\AppData\Local\Temp\claude\<id>\<session>\scratchpad\planner-A` (a throwaway Cargo project `spike` and inputs under `data`), with the toolchain already installed (rustc 1.84.1, Node 24), release build. Crate versions resolved: pulldown-cmark 0.13.6, comrak 0.49.0 (0.59.0 requires Rust 1.89), markdown 1.0.0.

| # | Experiment | Result |
|---|---|---|
| E1 | Dump every node/event with its source range for an 87-line "awkward" document (front matter, Setext heading, escapes, entities, three reference-link forms, definitions directly before a paragraph, lazy and nested quotes, alert, nested task lists, tight and loose items, tables with pipes in code, fenced/indented/`~~~` code, both math forms, HTML block, footnote with two paragraphs, no final newline) with all three parsers. | pulldown-cmark: every range exact; reference form and label reported; `TaskListMarker` has its own range; alerts and YAML block recognized; extended autolinks **not** recognized; ``$`…`$`` arrives as inline math with backticks; collapsed-reference range omits `[]`. comrak 0.49: three wrong or invalid positions, merged text nodes, reference form lost. markdown-rs: node ranges correct but text merged across lines and prefixes. |
| E2 | The same document with CRLF line endings, pulldown-cmark. | All ranges exact; soft breaks cover `\r\n`. |
| E3 | Twelve small probes: tabs after markers, pipe tables without outer pipes, closing-hash headings, HTML comments and `<details>` split by blank lines, inline HTML, code and quotes inside list items, empty items, `[X]`, link destinations in angle brackets, image references, `$` as currency, display math inside a quote, lazy lines in items, intraword `*` and `_`. | Ranges exact in all; `2 * 3` and `snake_case` are plain text; `$5 and $10` is not math; block `$$` is a paragraph with one `DisplayMath`. |
| E4 | Parse time, median of 15 runs: a generated 500 KB prose document (1 850 blocks), a 500 KB syntax-dense document, and a 2 MB prose document. | 500 KB prose: pulldown-cmark 19 ms, comrak 91 ms, markdown-rs 1 597 ms. 500 KB dense: 22 ms, 85 ms, 2 507 ms. 2 MB prose: pulldown-cmark 105 ms, comrak 501 ms. |
| E5 | Window-parsing mechanisms: broken-link callback; undefined footnote reference; sentinel paragraph plus footnote trailer, with and without an unclosed fence before it. | Callback is invoked with the label and link type and its result is used; an undefined footnote reference is plain text; with the trailer it resolves; an unclosed fence swallows the sentinel (detectable). |
| E6 | The three worked examples before and after, and adjacency cases. | Offsets as quoted in §4.8; `-` followed by `*` (and `1.` by `1)`) are separate lists; `www\.example.com` and `https\://…` are plain text. |
