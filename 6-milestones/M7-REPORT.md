# Milestone 7 report — editing features

Date: 2026-11-14. Base: commit 9624fbc (with the coordinator's 7769755 on top). Brief:
`6-milestones/BRIEF.md`. ARCHITECTURE §16 row 7: tables, images (protocol, paste, drop, dialogs,
remote block), math, diagram, HTML, front-matter and definition editors, input rules, paste
conversion, clipboard as Markdown, footnotes, alerts. **Ends with:** a document using every feature
of §4 of the requirements can be written from scratch in formatted view and reads correctly on GitHub.

*Status: in progress (this file is kept current as the work goes on).*

## Progress

- `4101749` Rust: image protocol, image commands, copy as Markdown, `parse_fragment`, settings.
- `452d5b2` UI: node views, Insert commands and dialogs, typing rules, paste and copy, images,
  table navigation, list numbers after splits; property tests P-15 and P-16.
- `1148515` table alignment as decorations (the node view hung the window), copy of list items and
  rows, `editing.test.ts`, the end-to-end suite `run7.mjs` / `features.mjs`, architecture notes.
- Running now: the end-to-end suite on the real window; the earlier suites; the release build.

## 1. Done

| Architecture | What was built | Where |
|---|---|---|
| §6.4 node views | Inline and block formulas drawn by KaTeX 0.18.11 (`trust: false`, errors shown, never blocking a save); Mermaid 12.3.0 diagrams (`securityLevel: "strict"`, cached by source and theme; a parse error keeps the last picture); HTML blocks sanitized by DOMPurify 3.4.17 with GitHub's allow-list; front matter as a collapsed "Metadata" block; link definitions as a chip; raw blocks dimmed. Each opens a nested CodeMirror source editor (YAML, HTML, LaTeX colours) with a live preview; one editing session is one undo entry; the editor's text is written into the document before a save, a view switch or a recovery checkpoint. Images through the image protocol, a placeholder with the alt text when missing, refused or blocked. Code blocks with a language picker above them and GitHub's `pl-*` colours (Lezer, languages loaded on demand). Table column alignment. Task boxes are clickable. Footnote references and labels jump to each other. Ctrl+click on a link. | `ui/src/pm/nodeviews/`, `ui/src/pm/plugins/view.ts`, `ui/src/render/` |
| §6.5 typing | Input rules (`# `, `- ` / `* ` / `+ `, `1. ` / `1) `, `[ ] ` / `[x] `, `> `, `**…**`, `__…__`, `*…*`, `_…_`, `` `…` ``, `~~…~~`, `$…# Milestone 7 report — editing features

Date: 2026-11-14. Base: commit 9624fbc (with the coordinator's 7769755 on top). Brief:
`6-milestones/BRIEF.md`. ARCHITECTURE §16 row 7: tables, images (protocol, paste, drop, dialogs,
remote block), math, diagram, HTML, front-matter and definition editors, input rules, paste
conversion, clipboard as Markdown, footnotes, alerts. **Ends with:** a document using every feature
of §4 of the requirements can be written from scratch in formatted view and reads correctly on GitHub.

*Status: in progress (this file is kept current as the work goes on).*

## Progress

- `4101749` Rust: image protocol, image commands, copy as Markdown, `parse_fragment`, settings.
- `452d5b2` UI: node views, Insert commands and dialogs, typing rules, paste and copy, images,
  table navigation, list numbers after splits; property tests P-15 and P-16.
- Next: end-to-end suite `run7.mjs` (the feature document, rendered with a GitHub-compatible
  renderer), images and security checks, paste and copy, nested editors, sequences.

, `[text](url)`), Enter rules (```` ```lang ````, `---` / `***` / `___`, `$`, a pipe row), Backspace takes a conversion back; setting "Convert Markdown as I type". | `ui/src/pm/inputrules.ts` |
| §6.6 commands | Insert > Table (grid picker), Code Block (language picker), Math ▸ Inline Formula / Formula Block, Diagram (template), Front Matter, Image, Image Properties; inserted blocks replace an empty paragraph; Tab / Shift+Tab / Enter in tables; ordered lists split by Outdent, Lift, Enter or Delete keep the numbers the file has. The same model commands (`commands.ts`) the contract driver uses; the raw view writes the Markdown for each. | `ui/src/commands.ts`, `shell/registry.ts`, `shell/insertdialogs.ts`, `cm/format.ts` |
| §6.7 paste and copy | Rich HTML through the schema's parse rules (Word lists and Google Docs' wrapper cleaned; underline, subscript, superscript kept; colours, fonts, sizes dropped; tables made grids; `data:` images saved as files); plain text as Markdown (`parse_fragment`); Ctrl+Shift+V literal; a URL over a selection makes a link; pasted image files saved (IMG-2, IMG-3); copy and cut put Markdown (written by Rust in the document's style) and HTML on the clipboard; MDEdit's own HTML pastes back as the same nodes; Edit > Paste of a bitmap. | `ui/src/pm/paste/`, `src-tauri/src/commands/shell.rs`, `mdedit-core` `Session::fragment_text`, `mdedit-platform` `clipboard.rs` |
| §9.1–§9.2 images | The `mdimg` protocol: local images by their source as written (only image bytes; network locations and mapped network drives count as remote; device paths refused; SVG sandboxed), remote images through Rust (ureq, refused until allowed). Insert Image dialog (Browse… gives a token, or an address; alt, title, width; copy into the images folder), Image Properties (IMG-5), dropped image files (Link or Copy, inserted at the drop point), pasted images, the images folder setting, the "remote images" bar and "Always load remote images". | `src-tauri/src/protocol.rs`, `images.rs`, `commands/images.rs`, `ui/src/app/images.ts`, `shell/shell.ts` |
| §9.3 sanitizer | DOMPurify with an explicit allow-list kept in one JSON file (`ui/src/render/sanitize.json`) for milestone 8's `ammonia`; every image source through the protocol. | `ui/src/render/sanitize.*` |
| §11.5 settings | Convert Markdown as I type, Always load remote images, Images folder (checked on both sides to stay inside the document's folder). | `commands/settings.rs`, `shell/dialogs.ts` |
| §7.3 | `parse_fragment`, `clipboard_write`, `image_pick`, `image_import`, `image_save_pasted`, `image_paste_clipboard`, `images_allow_remote`, `link_open_file`; e2e builds: `e2e_clipboard`, `e2e_drop`. The CLI emit server serves `parse_fragment` and `fragment_markdown` for tests. | `src-tauri/src/app.rs`, `crates/mdedit-cli/src/server.rs` |

Carried from milestone 6 (task prompt):

| Item | Done |
|---|---|
| Insert commands shown disabled | All enabled (Image, Table, Code Block, Math, Diagram, Front Matter, Image Properties); only Export, Page Setup and Print (milestone 8) stay disabled. |
| Insert > Code Block with its language picker | A dialog with the language (any name, common ones offered), and the picker on every code block. |
| Copy as Markdown | `clipboard_write`: Markdown as text, the editor's HTML as "HTML Format". |
| Markdown / rich paste (CMD-10) | As in §6.7 above; Ctrl+Shift+V plain. |
| Nested editors | The source editors are marked `data-nested-editor`; the window's key handler leaves their keys alone (checked end to end: Ctrl+B and Ctrl+2 in a formula's editor do not touch the document). |
| Images on disk, M5's rule that the page names no file | Chosen and dropped files are tokens; the page receives only the source text to write. |

## 4. Tests added

- **Vitest `ui/src/properties.test.ts`** — the runner's unimplemented properties, written to PROPERTIES.md's text (64 cases each from fixed seeds; `MDEDIT_PROP_RUNS` for more):
  - **P-15 table commands:** 1–3 tables per document, 1–5 columns, 0–6 body rows, random outer pipes, padding and alignment-row spelling, short and long rows, escaped pipes in code spans, cells ending in a backslash; at top level, in a quote and in a list item; 1–8 steps of insert / delete row and column, alignment and `cell_replace` (with `|`, `\` and hard breaks), all through `commands.ts`. The saved bytes are rendered by micromark with its GFM extension (not MDEdit's code) and every table's grid and alignments must equal the model's; hard breaks are `<br>`; untouched tables keep their bytes; the outer-pipe style is kept (on saves the guard did not escalate); every row of a one-column table has a pipe.
  - **P-16 list operations:** markers `-` `*` `+` `1.` `1)`, start numbers 0–999, content offsets 1–3 spaces after the marker, nesting 1–4 deep with mixed kinds, items with several paragraphs and code blocks, tasks, two or three adjacent lists, a third of them in a quote; 1–6 steps of Enter (end and middle), Indent, Outdent, Lift, Delete, Toggle task and typing. The rendered list trees (kinds, start numbers, items, their text and task state, nesting) must equal the model's, and untouched ordered items must keep their numbers (B3).
- **Vitest `ui/src/editing.test.ts`** (14): Insert commands and where the caret goes; table navigation; every typing rule and Enter rule (and that they leave code and words alone); rich-paste parse rules with a DOM (happy-dom): marks from tags and styles, Word lists, Google Docs, task boxes, code languages, GitHub alerts, images, links, MDEdit's own copy versus a look-alike; copy as Markdown and paste of Markdown through the real core.
- **Rust:** `images` (sources resolved against the document, network and device paths, sniffing, the sources MDEdit writes and that they resolve back, the images folder check, PNG from a DIB), `clipboard` ("HTML Format" written and read back), `settings` (the new keys).
- **End-to-end `e2e/run7.mjs`, `e2e/features.mjs`:** `render`, `security`, `document`, `paste`, `copy`, `images`, `nested`, `sequences` (§2). The milestone 6 keyboard walk closes the source editors that Insert > Math, Diagram and Front Matter now open (`e2e/shell.mjs`). The harness starts the app with `MDEDIT_E2E_FAKE_CLIPBOARD=1` unless `MDEDIT_E2E_CLIPBOARD=1` (`e2e/app.mjs`).

## Findings so far (for the report's final sections)

- P-16 found that ProseMirror's list split gave the second part of an ordered list the first part's
  `start`, so the formatted view showed numbers the file does not have; fixed in `commands.ts`
  (`keepSplitStarts`). One case in 600 (seed 1935, `MDEDIT_PROP_RUNS=600`) still differs by one.
- P-16 found that an escalated save (guard levels 2–3) rewrites the whole top-level block and
  renumbers untouched ordered items (B3 must) — a core limitation; counted by the test.
- P-15: a table the guard writes again in its defensive form takes the default style (outer pipes,
  padding); pulldown-cmark ends a table at a row of empty cells (` | `) where GFM goes on.
