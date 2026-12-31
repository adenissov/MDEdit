# MDEdit — Requirements Specification (Draft v0.18)

Date: 2026-12-31
Status: Draft, for review
Sources: initial request, three question rounds and three interviews (the interview files were removed from the repository on 2026-11-25)

**Changes in v0.18** (2026-12-31; the user's decision): V-2, the raw view's syntax colours are those of VS Code's Light+ and Dark+ themes; V-10, the unquoted values of YAML are coloured (CR-016).

**Changes in v0.17** (2026-12-28; the user's request): V-2, the raw view's edge line stands close to the text, without a gap of a space (CR-013).

**Changes in v0.16** (2026-12-27; the user's decision): V-2, the raw view shows its left edge as a light-grey line, with line numbers in the same grey, on by default (CR-011).

**Changes in v0.15** (2026-11-25; the user's decision): EX-2 and EX-4, PDF and print show each `<details>` section as the formatted view shows it, folded or open (replaces v0.14's "printed open").

**Changes in v0.14** (2026-11-25; the user's decisions): EX-2 and EX-4, PDF and print show every `<details>` section open (BUG-008, decision B); W-6, the app icon is made from the third logo picture (CR-010).

**Changes in v0.13** (2026-11-24; the user's decision): MD-4, a `<details>` section folds in the formatted view as on GitHub (BUG-008).

**Changes in v0.12** (2026-11-24; the user's decision): V-2, the raw view colours a file by its language; V-10 is new, the language is taken from the file's extension or a clear first line (CR-009).

**Changes in v0.11** (2026-11-24; the user's decision): V-9 is new, the selection is painted over the selected text only, up to each line's real end (CR-008).

**Changes in v0.10** (2026-11-24; the user's decision): CMD-9, where Find Next and Find Previous start (the caret) and that they wrap at the end of the document (CR-007).

**Changes in v0.9** (2026-11-23; the user's request): W-6, the app icon is the new logo, a page with an `M` and a down arrow (CR-006).

**Changes in v0.8** (2026-11-23; the user's decisions for batch M12): F-1, the view an existing file opens in depends on its extension (CR-004); UI-9, Help > About names the author (CR-005). Contract v1.6 (B19).

**Changes in v0.7** (2026-11-23; the user's decision on a review finding of M11): F-3, a file that is UTF-8 with a few stray bytes: when a save that keeps unchanged lines would leave a file that no longer opens as UTF-8, the save writes the whole file as UTF-8, without asking. Contract v1.5.

**Changes in v0.6** (2026-11-22; the user's decisions on the change items in `7-changes/`, batch M11): F-3 adds files that are UTF-8 except for a few bytes in another encoding (BUG-002); UI-2 adds a Save button and icons in the menus (CR-003); UI-9 is new: the version and commit ID in Help > About, and a higher version for every release build (CR-001); W-6 names the app icon (CR-002). The detailed encoding rule is B9a of the test contract v1.4.

**Changes in v0.5** (2026-11-12; `Interview3.txt` accepts all 26 recommendations of the test judgement, `3-tests/TEST-JUDGEMENT.md` §5): stable IDs for the constructs of §4.1 (CM-1 … CM-14) and §4.2 (GFM-1 … GFM-5) and for the commands of §5.1 and §5.2 (CMD-1 … CMD-23); Clear Formatting described (CMD-12). Product rules added: F-3 (Save As UTF-16 writes a BOM; switching to UTF-8 writes none), F-4 (files with no line ending; a new file ends with a line ending; unchanged lines inside an edited block), F-5 (a neighbour's meaning wins over its bytes; content restored by hand counts as unedited), MD-3 (front-matter boundaries), MD-7 (alert marker), CM-10 (links whose definition is deleted), IMG-4 and IMG-5 (`title` and other attributes of an `<img>`; a lone `<img>` stays an image), CMD-18 (footnote numbering). The detailed rules are in the test contract (`3-tests/TEST-CONTRACT.md` v1.2).
**Changes in v0.4:** the ribbon is replaced by a menu bar and one compact toolbar (§8); GitHub alerts and ` ```math ` blocks added (§4.3); GitHub shortcuts adopted (§5.5); crash recovery added (F-11); "always load remote images" setting added (IMG-6); insert date/time dropped. No open questions remain (§12).
**Changes in v0.3:** working name MDEdit; line-ending rule confirmed (F-4); four HTML-based formatting commands added (underline, subscript, superscript, image width); §12 holds the open points from the common-practice review.
**Changes in v0.2:** the answers from `Interview1.txt` are applied, a technical review corrected several requirements (listed in §13), and §11 records every rejected or postponed feature for later versions.

## 1. Purpose and scope

MDEdit (working name; may change) is a desktop application for Windows, for private use. You use it to open, edit and save Markdown (`.md`) and plain-text (`.txt`) files. Its default view is **formatted WYSIWYG**: the document looks like a rendered GitHub page and you edit it directly. A hotkey switches to a **raw view** that shows the text together with the Markdown syntax. The controls are a menu bar and one compact toolbar, in the style of current Markdown editors and GitHub. It offers the editing comfort of a simple word processor such as WordPad, limited to what Markdown can express.

**Guiding rules**
1. The editor writes only what the Markdown standard allows. The standard allows raw HTML, so the editor may write a small fixed set of HTML tags that GitHub also renders: `<ins>` (underline), `<sub>`, `<sup>`, and `<img width="…">`. It writes no other HTML: no colour, font or size styling, which GitHub strips.
2. Where WordPad conventions and GitHub conventions differ, GitHub wins.

## 2. Platform and technology constraints

| ID | Requirement |
|----|-------------|
| TC-1 | Target OS: Windows 10 (1809+) and Windows 11, x64. ARM64 is optional. |
| TC-2 | Implementation language: **Rust** for the application core: file I/O, encoding, Markdown parsing, source mapping, round-trip serialization, export, OS integration. |
| TC-3 | UI framework: **Tauri 2** with Microsoft **WebView2**. The toolbar and the editing surface run in the webview and are written in TypeScript on top of existing editor libraries. Everything else is Rust. |
| TC-4 | The app works fully offline. All renderer assets (math, diagram and editor libraries, fonts, CSS) are bundled. The only network access is loading remote images, and that is blocked until the user allows it (IMG-6). |
| TC-5 | Distribution: a **portable** single `.exe` with no installer. The WebView2 runtime is a prerequisite: it ships with Windows 11 and current Windows 10. If it is missing, the app shows a clear message with a download link. |
| TC-6 | **Portability:** Windows-specific code (registry, jump list, PDF/print through WebView2, spell check) sits behind one platform module, so that Linux and macOS versions can be added later without restructuring. |
| TC-7 | **Localization readiness:** the UI is English only, but all UI strings live in one resource file so that other languages (Spanish first) can be added later. |

### Proposed building blocks (to be confirmed in design)
- Markdown parsing: `comrak` (CommonMark + GFM, footnotes, front matter, math, source positions) or `markdown-rs`. The choice needs a spike.
- WYSIWYG surface: a ProseMirror-based editor (e.g. Milkdown or Tiptap). Rust owns parsing, source mapping and serialization.
- Raw view: CodeMirror 6 with Markdown syntax highlighting.
- Math: KaTeX. Diagrams: Mermaid. Both bundled, and loaded only when a document needs them.
- Document style: GitHub Markdown CSS (light and dark).
- PDF and print: WebView2 `PrintToPdf` and `ShowPrintUI`.
- DOCX: the `docx-rs` crate.

## 3. Views and modes

| ID | Requirement |
|----|-------------|
| V-1 | **Formatted (WYSIWYG) view** is the default for a new document and for an existing `.md` or `.markdown` file; other files open in raw view (F-1, v0.8). Text is shown fully rendered (headings, emphasis, lists, tables, images, math, diagrams…) and you edit it in place. |
| V-2 | **Raw view** shows the exact source of the file with syntax colours and a monospace font. The colours follow the file's language (V-10). They are the token colours of VS Code's **Light+** and **Dark+** themes, on MDEdit's own backgrounds, in Markdown files too; different kinds (keywords, functions, types, variables, tags, attributes, numbers, constants) have their own colours where the parser tells them apart. Code blocks in the formatted view and in exports keep GitHub's colours. A **light-grey vertical line** marks the left edge of the text, close to it: the gap is clearly less than one space. **Line numbers** are shown to the left of that line, in the same light grey, one per line of the file (a wrapped line has one number, on its first row). Line numbers are on by default and can be turned off (View > Line Numbers, Settings); the line stays. In the dark theme the grey is a dark grey of the same weight; in a Windows contrast theme the system colours are used. The formatted view has neither. *(v0.16, CR-011; v0.17, CR-013; v0.18, CR-016)* |
| V-3 | **Ctrl+/** toggles between the two views. The toggle is also in the View menu, on the toolbar and on the status bar. This is Typora's shortcut for the same function. |
| V-4 | Toggling keeps the caret/selection and the scroll position at the same logical spot in the document. |
| V-5 | No edits are lost on a toggle, and undo/redo works in both views across toggles. |
| V-6 | **Document style:** GitHub-style rendering. No user-supplied CSS. |
| V-7 | **Light and dark themes** (GitHub light/dark), defaulting to the Windows system setting, with a manual override. Exports and printing always use the light style. |
| V-8 | Zoom from 50% to 400% with Ctrl+wheel and Ctrl+Plus/Minus. Zoom is reset to 100% from the View menu or by clicking the zoom figure in the status bar. Ctrl+0 is **not** zoom reset (§5.5). |
| V-9 | The selection is painted over the selected text only. On each line it ends where that line's text ends, trailing spaces and tabs included; it does not fill the rest of the line to the right edge. A selected line break shows as a narrow mark, one space wide, so a selected empty line is still visible. In table cells and code blocks the same holds per line; an image, a rule or another block without text is painted whole when selected. This holds in both views. It changes only how the selection looks, not what it selects. *(v0.11, CR-008)* |
| V-10 | The raw view's language is taken from the file's extension, case-insensitive: Markdown `.md`, `.markdown`; JSON `.json`; YAML `.yaml`, `.yml`; SQL `.sql`; JavaScript `.js`, `.mjs`, `.cjs`; XML `.xml`, `.xsd`, `.xsl`, `.xslt`, `.svg`; Python `.py`, `.pyw`; Rust `.rs`. A file with no extension or another extension is coloured only when its first line names the language clearly: a `#!` line naming `python` or `node`, or an `<?xml` declaration; any other file is coloured as Markdown. MDEdit does not guess from the rest of the content. In YAML, unquoted values are coloured too, as in VS Code: text, numbers and constants (`true`, `null`); in the light theme VS Code gives text and constants the same blue *(v0.18, CR-016)*. Inside Markdown, a code block is coloured by its info string (CM-6). The status bar names the language. In a file that is not Markdown, spell check covers only comments and strings. A large file whose language makes typing slower than F-10 allows falls back to plain text, as Markdown does. The formatted view is unchanged: a file is always parsed as Markdown (contract B19). There is no menu to choose the language. *(v0.12, CR-009)* |

## 4. Markdown feature coverage

The editor renders, edits and round-trips all of the following.

### 4.1 CommonMark core
| ID | Construct |
|----|-----------|
| CM-1 | Headings H1–H6 (ATX and Setext) |
| CM-2 | Paragraphs |
| CM-3 | Hard and soft line breaks |
| CM-4 | **Bold**, *italic*, bold+italic |
| CM-5 | `Inline code` |
| CM-6 | Fenced and indented code blocks with a language tag and syntax highlighting |
| CM-7 | Blockquotes, including nested ones |
| CM-8 | Ordered, unordered and nested lists |
| CM-9 | Horizontal rules |
| CM-10 | Links (inline, reference-style, autolinks). A link whose target is changed becomes an inline link; the definition it shared stays. When a link definition is deleted, the links that used it are rewritten as inline links with its URL and title. |
| CM-11 | Images |
| CM-12 | Backslash escapes |
| CM-13 | HTML entities |
| CM-14 | Raw HTML (MD-4) |

### 4.2 GitHub Flavored Markdown extensions
| ID | Construct |
|----|-----------|
| GFM-1 | Tables, with column alignment |
| GFM-2 | Task lists with checkboxes you can click |
| GFM-3 | ~~Strikethrough~~ |
| GFM-4 | Extended autolinks |
| GFM-5 | Footnotes (`[^1]`) |

### 4.3 Additional extensions
These are not part of the CommonMark or GFM specifications. They are included because they were explicitly selected in the first question round.

| ID | Feature |
|----|---------|
| MD-1 | **Math:** inline `$…$` and block `$$…$$`, rendered with KaTeX. In WYSIWYG view, clicking a formula opens an inline LaTeX editor with a live preview. |
| MD-2 | **Mermaid diagrams:** ` ```mermaid ` blocks are rendered as diagrams. Clicking one opens its source for editing, with a live preview. |
| MD-3 | **YAML front matter:** shown as a collapsible, distinct metadata block at the top of the document. It is preserved exactly. It starts on the first line of the text (a BOM before it is not text); its delimiter lines are exactly `---` (no trailing spaces) and the closing one may also be `...`; empty front matter counts. |
| MD-6 | **GitHub math variants:** a ` ```math ` fenced block is rendered as block math, and GitHub's alternative inline form (a dollar sign around a backtick code span) as inline math. New formulas are written as `$…$` and `$$…$$`. |
| MD-7 | **GitHub alerts:** a blockquote starting with `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` is rendered as a coloured callout, as on GitHub. Insert > Alert creates one, and its type can be changed from its context menu. As on GitHub, the type is case-insensitive, the marker stands alone on its line (text after it makes an ordinary quote), and the space after `>` is optional. |
| MD-4 | **Raw HTML already in a file** is preserved exactly and rendered after sanitization (no scripts, event handlers or iframes). In WYSIWYG view an HTML block can be edited as source. The editor itself generates only the four tags named in guiding rule 1 (§1). There is no general "insert HTML" command; other HTML can be typed in raw view. In the formatted view, a `<details>` HTML block and the matching `</details>` block, with the Markdown blocks between them, are shown as one section that folds like GitHub's: folded by default, opened and closed by clicking its summary; its content is editable while it is open, and Find opens it to show a match. The file is not changed by folding. |

### 4.4 Not rendered in v1
Other extension syntaxes — definition lists, emoji shortcodes (`:smile:`), wiki-links (`[[…]]`), highlight (`==text==`) — are not rendered. They stay in the file as plain text.

| ID | Requirement |
|----|-------------|
| MD-5 | Text in an unsupported syntax survives editing unchanged. When a block containing such text is re-serialized, the serializer adds only the escapes that are strictly needed, so `[[link]]` is not rewritten as `\[\[link\]\]`. |

## 5. Editing features

### 5.1 Word-processor features and their Markdown mapping
| ID | Feature | MDEdit behaviour |
|---|---|---|
| CMD-1 | Bold / Italic / Strikethrough | `**`, `*`, `~~` |
| CMD-2 | Underline | `<ins>…</ins>` (Ctrl+U). This is the tag GitHub documents for underline. Existing `<u>` in a file is shown as underline and preserved. |
| CMD-3 | Subscript / superscript | `<sub>…</sub>` / `<sup>…</sup>`. Format menu only, no shortcut. |
| CMD-4 | Font family / size / colour, highlight | **Dropped.** Markdown can't express them, and GitHub strips the HTML that could. Heading levels and the theme control appearance. |
| CMD-5 | Paragraph styles | Normal, Heading 1–6, Quote, Code block. Chosen from the toolbar's heading dropdown or the Format menu. |
| CMD-6 | Bullets / numbering | Bullet list, numbered list, task list; indent and outdent (Tab / Shift+Tab). |
| CMD-7 | Alignment, line spacing | Dropped for paragraphs. Table **column** alignment is supported. |
| CMD-8 | Insert picture | Insert image dialog (§6). |
| CMD-9 | Find / Replace | Ctrl+F / Ctrl+H in both views, with match case and whole word. Regex search in raw view only. Find Next (Enter, F3) goes to the first match at or after the caret, and Find Previous (Shift+Enter, Shift+F3) to the last match before it. A click or a caret move in the document while the find bar is open moves that starting point. After the last match the search goes on from the top, and before the first it goes on from the end. The count shows which match is current. *(v0.10, CR-007)* |
| CMD-10 | Cut / Copy / Paste / Select All, Undo / Redo | Standard. Pasting rich content (from a browser or Word) converts it to Markdown; underline, subscript and superscript are kept as their HTML tags, and all other formatting that Markdown can't express is discarded. Ctrl+Shift+V pastes plain text. |
| CMD-11 | Print / Print preview / Page setup | Supported (§7.2). |
| CMD-12 | Clear Formatting | Format menu (UI-1). Removes bold, italic, strikethrough, underline, subscript, superscript and inline code from the selection. The text, links, images, math and footnote references stay, and so does the paragraph style. |

### 5.2 Added for Markdown
| ID | Command |
|---|---|
| CMD-13 | Insert link (Ctrl+K) |
| CMD-14 | Insert table (grid picker, add/remove row and column, column alignment) |
| CMD-15 | Inline code (Ctrl+E) |
| CMD-16 | Code block with a language picker |
| CMD-17 | Horizontal rule |
| CMD-18 | Footnote. The new reference gets the highest numeric footnote label in use (in references and definitions) plus one; named labels such as `[^note]` are ignored. |
| CMD-19 | Math (inline and block) |
| CMD-20 | Mermaid diagram (from a template) |
| CMD-21 | Alert |
| CMD-22 | Task item |
| CMD-23 | Front matter |

### 5.3 Markdown-aware typing (in WYSIWYG view)
Typed syntax is converted as you type: `# ` makes a heading, `- ` a bullet, `1. ` a numbered item, `> ` a quote, `` ``` `` a code block, `**text**` bold, and so on. This can be turned off in settings.

### 5.4 Spell check
| ID | Requirement |
|----|-------------|
| SP-1 | Misspellings are underlined in both views, using the spell checker built into WebView2. It checks the languages installed in Windows; the app has no language selector of its own. |
| SP-2 | Right-click on a misspelled word shows suggestions and "Add to dictionary". |
| SP-3 | In WYSIWYG view, code, math, URLs and front matter are not checked. In raw view this exclusion is best-effort. |

### 5.5 Keyboard shortcuts (initial set)
Where GitHub's comment editor has a shortcut, MDEdit uses it; view and heading shortcuts follow Typora. Shortcuts are fixed in v1.

| Group | Shortcuts |
|---|---|
| File | Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+Shift+S (Save As), Ctrl+P |
| Edit | Ctrl+Z, Ctrl+Y, Ctrl+X/C/V, Ctrl+Shift+V (paste plain text), Ctrl+A, Ctrl+F, Ctrl+H |
| Inline format (GitHub) | Ctrl+B (bold), Ctrl+I (italic), Ctrl+E (inline code), Ctrl+K (link) |
| Inline format (other) | Ctrl+U (underline), Ctrl+Shift+X (strikethrough) |
| Blocks (GitHub) | Ctrl+Shift+7 (numbered list), Ctrl+Shift+8 (bullet list), Ctrl+Shift+. (quote) |
| Blocks (Typora) | Ctrl+1…6 (heading level), Ctrl+0 (normal paragraph), Tab / Shift+Tab (indent / outdent a list item) |
| View | Ctrl+/ (formatted / raw), Ctrl+Plus, Ctrl+Minus, Ctrl+wheel (zoom) |

## 6. Images

| ID | Requirement |
|----|-------------|
| IMG-1 | Render images referenced by relative path, absolute path, or http(s) URL. A missing image shows a placeholder with its alt text. |
| IMG-2 | **Paste and drag-drop:** pasting a bitmap (e.g. a screenshot) saves it as PNG to a folder relative to the document (default `./images/`, changeable in settings) under a unique name, and inserts `![alt](images/xxx.png)`. Dropping an image file offers two choices: link it in place, or copy it into the images folder. |
| IMG-3 | In an untitled document, pasting an image first asks you to save the document, so that the image folder has a location. |
| IMG-4 | **Insert image dialog:** file picker or URL, alt text, title, and an optional width. Without a width the image is written as `![alt](path "title")`. With a width it is written as `<img src="…" alt="…" width="…">`, because Markdown has no image-size syntax; a title is written as `title="…"` after the width. A paragraph that holds only such an `<img>` tag is still recognised as an image when the file is reopened (CommonMark would read it as an HTML block). |
| IMG-5 | Alt text, title, path and width can be edited from the image's context menu. Clearing the width turns the image back into Markdown syntax. Editing an existing `<img>` keeps the attributes MDEdit does not manage (e.g. `class`). |
| IMG-6 | **Remote images are blocked by default.** A document that references them shows placeholders and a bar offering "Load remote images". The permission lasts until that document is closed. A setting "Always load remote images" (off by default) removes the block for all documents. |

## 7. Files, encoding and export

### 7.1 Open / Save
| ID | Requirement |
|----|-------------|
| F-1 | Open and save `.md`, `.markdown` and `.txt`. A `.txt` file is **treated as Markdown** (parsed and rendered). An existing file opens in the formatted view if its extension is `.md` or `.markdown`, and in the raw view otherwise; files over 2 MiB and `--raw` always open raw; a new, untitled document starts formatted. Ctrl+/ switches views as before. *(v0.8, CR-004)* |
| F-2 | Single-document window, like WordPad. Opening a second file starts a new window. |
| F-3 | **Encoding detection and preservation:** UTF-8, UTF-8 with BOM, UTF-16 LE/BE, and the system ANSI code page. A file is saved in its original encoding by default; Save As offers an encoding choice; the status bar shows the encoding. New files are UTF-8 without BOM. If the text contains characters the original encoding can't represent, saving asks to switch to UTF-8 instead of losing them; the switch writes UTF-8 without BOM. Save As UTF-16 LE or BE writes a BOM. **A file that is UTF-8 except for a few bytes in another encoding** (it holds at least one correctly encoded UTF-8 character, and no more stray bytes than such characters) opens as UTF-8: each stray byte is read as a character of the system ANSI code page (windows-1252 if that is not a single-byte code page), so the text shows as it was most likely meant. An info bar says how many characters, on which lines, are in another encoding, and offers **Convert to UTF-8** and **Keep as is**. Keep as is: a save keeps the exact bytes of every unchanged line, stray bytes included, and writes changed lines as UTF-8, unless the file would then no longer open as UTF-8 (too few correct UTF-8 characters left beside the stray bytes); such a save writes the whole file as UTF-8, without asking. *(v0.7)* Convert to UTF-8: the document counts as changed, and the next save writes the whole file as UTF-8 without BOM. No save writes a character other than the one shown. *(v0.6, BUG-002)* |
| F-4 | **Line endings:** an existing file keeps its line endings (CRLF or LF), and lines added to it follow the file's style. **New files use Windows line endings (CRLF)** and end with a line ending; a file that has no line ending at all also gets CRLF for the lines added to it. An existing file without a final line ending keeps none. The status bar shows the style, and a command converts the whole file to the other style. In a file that already has mixed endings, untouched lines keep theirs and new lines use the dominant style; a line whose text is unchanged counts as untouched, also inside an edited block. *(Confirmed in Interview 2; this is how VS Code, Notepad and Notepad++ behave.)* |
| F-5 | **Round-trip fidelity:** saving without edits produces a byte-identical file; so does saving a document whose content is back to the original (edits undone, or reverted by hand). After edits, only the Markdown blocks that changed are re-serialized; every untouched block keeps its exact original source text (emphasis characters, bullet characters, wrapping, spacing, line endings). Exception: where keeping an untouched neighbour's bytes would change its meaning (e.g. deleting the paragraph between two lists would merge them), meaning wins: MDEdit makes the smallest change to that neighbour (e.g. switches the second list's marker, closes an unclosed fence), and warns if no change can keep the meaning. |
| F-6 | Changed blocks are re-serialized in a consistent default style. Where possible the style is inferred from the rest of the document (e.g. if the document uses `_` for italics, new italics also use `_`). |
| F-7 | Unsaved changes show `*` in the title bar, and closing asks to save. |
| F-8 | **External change detection:** if another program changes the open file, the app offers to reload it. If the document also has unsaved local edits, the warning flags the conflict. Deletion or rename of the file is also detected. |
| F-9 | **Recent files:** File > Recent (last 10). A Windows taskbar jump list is added when the app is registered for its file types (W-1); Windows doesn't build one otherwise. |
| F-10 | **Performance targets** (to be validated by the prototype): a 500 KB document opens in WYSIWYG view in under 2 s on a mid-range PC, with typing latency under 50 ms. A file above 2 MB opens in raw view, with an offer to switch to WYSIWYG. |
| F-11 | **Crash recovery:** while a document has unsaved changes, the app writes a recovery copy to a private folder under `%LOCALAPPDATA%` within 30 s of the last change. The file being edited is never touched by this. The recovery copy is deleted on save and on a normal close. After a crash or power loss, the next start offers to restore each recovered document, including untitled ones. |

### 7.2 Export and print
| ID | Requirement |
|----|-------------|
| EX-1 | **HTML:** one self-contained `.html` file with embedded GitHub-style CSS. Images are either linked or embedded (base64), at the user's choice. Math is pre-rendered. Mermaid is rendered to inline SVG. |
| EX-2 | **PDF:** looks the same as the formatted view in light theme. Page size (A4/Letter), orientation, margins, and an optional header/footer (document title, page number). A `<details>` section is printed as the formatted view shows it: folded (its summary only) or open; when that cannot be matched, open. The HTML export keeps the file's own state (EX-1). *(v0.14, v0.15)* |
| EX-3 | **DOCX:** headings map to Word heading styles; lists, tables, images, links, code (in a monospace style) footnotes, underline, subscript and superscript map to their Word equivalents. Math and Mermaid diagrams are exported as images. |
| EX-4 | **Print** with print preview and page setup (size, orientation, margins), through the print dialog built into WebView2. A `<details>` section is printed as in the PDF (EX-2). *(v0.14, v0.15)* |

## 8. User interface layout

| ID | Requirement |
|----|-------------|
| UI-1 | **Menu bar** with these menus. **File**: New, Open, Open Recent, Save, Save As, Export (HTML / PDF / DOCX), Page Setup, Print, Settings, Exit. **Edit**: Undo, Redo, Cut, Copy, Paste, Paste as Plain Text, Select All, Find, Replace. **Format**: Normal and Heading 1–6, Bold, Italic, Strikethrough, Underline, Subscript, Superscript, Inline Code, Quote, Bullet / Numbered / Task List, Indent, Outdent, Table (rows, columns, alignment), Clear Formatting. **Insert**: Link, Image, Table, Code Block, Math, Diagram, Alert, Footnote, Horizontal Rule, Front Matter. **View**: Formatted / Raw, Zoom In / Out / Reset, Theme, Line Numbers (raw), Word Wrap (raw), Toolbar, Status Bar. **Help**: Keyboard Shortcuts, About. |
| UI-2 | **One compact toolbar row**, with GitHub's button set and order, extended: Save (a diskette icon; disabled while the document has no unsaved changes) · Heading (dropdown: Normal, H1–H6), Bold, Italic, Strikethrough, Underline · Quote, Inline Code, Link · Bullet List, Numbered List, Task List · Table, Image · and, at the right end, the Formatted / Raw toggle. Every toolbar command is also in a menu. The toolbar is fixed in v1 and can be hidden. Menu items that have a toolbar button show the same icon; File > Save shows the diskette. *(v0.6, CR-003)* |
| UI-3 | Status bar: view mode, line and column (raw view) or word count (WYSIWYG view), encoding, line endings, zoom. |
| UI-4 | **Context menus** (right-click) carry the commands specific to what is under the pointer: table (insert / delete row and column, column alignment, delete table), image (properties, IMG-5), link (edit, open, remove), alert (type), misspelled word (SP-2), plus Cut / Copy / Paste. |
| UI-5 | Toolbar buttons and menu items reflect the current formatting state (e.g. Bold is highlighted when the caret is in bold text). |
| UI-6 | The window remembers its size and position, and supports high-DPI and per-monitor scaling. |
| UI-7 | Every command is reachable by keyboard: menus have standard Alt access keys, and menu items show their shortcuts. |
| UI-8 | UI language: English (TC-7). |
| UI-9 | Help > About shows the version and the short ID of the commit the build was made from; a build from uncommitted changes adds `+` to the ID and is never a release build. Every release build has a version higher than the previous release build; test builds keep the version. Nothing else from the build environment (paths, account or machine names, build time) is built into the exe. Help > About names the author, Alexander Denissov, under the product description. *(v0.8, CR-005)* *(v0.6, CR-001)* |

## 9. Windows integration

| ID | Requirement |
|----|-------------|
| W-1 | **File associations without an installer:** a Settings command, "Register MDEdit for .md / .txt", writes per-user (HKCU) registry entries: ProgID, Open command, and an "Open with" entry. A matching "Unregister" command removes them. Windows 10/11 requires the user to confirm the default app in Settings; the app opens that Settings page. |
| W-2 | The registration stores the path of the `.exe`. If the portable `.exe` has been moved, the app notices on start and offers to repair the registration. |
| W-3 | Command line: `<exe> <file>` opens the file. `--raw` opens it in raw view. |
| W-4 | Opening a file by double-click, drag-drop onto the window, or "Open with" works. |
| W-5 | Settings are stored in a JSON file next to the exe when that folder is writable (portable mode), otherwise in `%APPDATA%`. WebView2 keeps its own cache folder under `%LOCALAPPDATA%`; this can't be avoided, so "portable" means no installer, not zero traces. |
| W-6 | The app icon is the MDEdit logo, a page with an `M` and a down arrow (`mdedit/src-tauri/icons/MDEdit-logo.png`, made from `icons/src/MDEdit-logo3.png`); every icon size is made from that picture. *(v0.6, CR-002; v0.9, CR-006; v0.14, CR-010)* |

## 10. Non-functional requirements

| ID | Requirement |
|----|-------------|
| NF-1 | Cold start to an editable window: target under 1.5 s. |
| NF-2 | Portable package size: target under 30 MB. |
| NF-3 | Security: raw HTML is sanitized. The webview runs with a strict Content Security Policy and loads no remote code. The webview has no direct file access: the Rust core serves the document and the image files it references (image types only), wherever they are on local disk. Remote images load only when allowed (IMG-6). |
| NF-4 | No data loss: saves are atomic (write to a temp file, then replace). |
| NF-5 | Accessibility: screen-reader friendly menus, toolbar and editor (ARIA), full keyboard operation, high-contrast support. |
| NF-6 | Testing: unit tests for parsing, serialization and round-tripping (a golden-file corpus that includes the CommonMark and GFM spec examples), plus end-to-end UI tests for the core flows. |
| NF-7 | Private use: no license, code signing or publishing in v1. An unsigned `.exe` can trigger a Windows SmartScreen warning on other PCs. |

## 11. Rejected and postponed features (candidates for later versions)

Nothing in this list is in v1. Each item was either offered and not chosen, or explicitly postponed. The architecture must not rule them out.

| # | Feature | Origin |
|---|---------|--------|
| D-1 | Linux and macOS versions | Interview 1 note. Enabled by TC-6 and by Tauri. |
| D-2 | Other UI languages (Spanish first) | Interview 1, answer 5. Enabled by TC-7. |
| D-3 | Extension syntaxes: definition lists, emoji shortcodes, wiki-links, highlight | Interview 1, answer 4: later, and only syntaxes backed by a Markdown standard. (GitHub alerts were promoted to v1, MD-7.) |
| D-4 | Text colour, font and size through HTML | Interview 1, answer 2. GitHub strips this styling. (Underline, subscript and superscript were promoted to v1 in Interview 2.) |
| D-5 | *(Promoted to v1 in Interview 2: image width, IMG-4.)* | — |
| D-6 | User-supplied CSS, alternative document styles | Interview 1, answer 6. |
| D-7 | Open-source release, license, code signing | Interview 1, answer 8. |
| D-8 | Loading remote images automatically, or remembering the permission per file | Interview 1, answer 9. |
| D-9 | Split view (raw and formatted side by side) | Round 1, not chosen. |
| D-10 | Tabs / several documents in one window | Round 2, not chosen. |
| D-11 | Outline (heading navigation) pane | Round 2, not chosen. |
| D-12 | Installer (MSI/NSIS) | Round 3, not chosen. |
| D-13 | Auto-update | Round 3, not chosen. |
| D-14 | Autosave into the edited file itself | Round 3, not chosen. (Crash recovery was promoted to v1, F-11.) |
| D-15 | Whole-file normalization on save, with configurable Markdown style | Round 2, not chosen. |
| D-16 | Plain-text mode for `.txt` (no rendering), per-file choice | Round 3, not chosen. |
| D-17 | Configurable keyboard shortcuts; customizable toolbar | Review. Ctrl+/ is awkward on some non-US keyboard layouts, which matters once D-2 happens. |
| D-18 | Math in DOCX as native Word equations | Review: no reliable LaTeX-to-Word-equation conversion in Rust today. |
| D-19 | Custom app icon | Interview 1, answer 1. |
| D-20 | Collaboration, cloud sync, plugin system | Never requested; listed for completeness. |
| D-21 | WordPad-style ribbon (tabs, contextual tabs, Quick Access Toolbar, Alt key tips) | Chosen in round 3, replaced by menu bar plus toolbar after the common-practice review. |
| D-22 | Insert date/time | Dropped in the common-practice review: a WordPad feature no Markdown editor has. |
| D-23 | Floating toolbar on selected text; `/` commands to insert blocks; command palette | Review: patterns from Notion, Obsidian and VS Code. Suggested, not requested. |

## 12. Open questions

None. All earlier questions are closed:

- **v0.2 questions** (name, line endings, HTML): closed by Interview 2.
- **Common-practice review** (seven points, kept below as a record): all recommendations accepted and applied in v0.4. The outline pane had no recommendation either way and stays postponed (D-11).

Record of the review points:

1. **UI pattern (§8).** No current Markdown editor uses a ribbon, and WordPad itself was removed from Windows 11. Recommended: a menu bar plus one compact GitHub-style toolbar row, with context menus for tables and images. This replaces UI-1, UI-2, UI-4 and UI-7.
2. **GitHub alerts** (`> [!NOTE]`, `[!TIP]`, `[!WARNING]`…) and **` ```math ` blocks.** GitHub renders both. Recommended: add both to v1; they are small additions.
3. **Shortcuts.** Recommended: adopt GitHub's for inline code (Ctrl+E), numbered list (Ctrl+Shift+7), bullet list (Ctrl+Shift+8) and quote (Ctrl+Shift+.). The rest of §5.5 already matches Typora and GitHub.
4. **Outline pane (D-11) and crash recovery (D-14).** Nearly every Markdown editor has both. Recommended: promote at least crash recovery to v1, because it protects against data loss.
5. **Remote images blocked by default (IMG-6).** GitHub, Typora, Obsidian and VS Code load them without asking. Blocking is safer for privacy but unusual. Recommended: keep blocking, and add a setting "Always load remote images".
6. **`.txt` as Markdown (F-1).** Most tools, GitHub included, show `.txt` as plain text. A plain-text file rendered as Markdown has its single line breaks merged into paragraphs on screen (the file itself isn't changed). Recommended: keep, as chosen, and revisit if it annoys in use (D-16).
7. **Insert date/time (§5.1).** A WordPad feature that no Markdown editor has. Recommended: drop.

## 13. Review corrections in v0.2

Changes made by the technical review, beyond the interview answers:

- **TC-3:** v0.1 called the TypeScript layer "minimal". It is not: the toolbar and the WYSIWYG surface are TypeScript. The Rust core holds everything else.
- **Spell check (§5.4):** removed the language selector and the F7 "next error" shortcut. The WebView2 spell checker follows the Windows language settings and can't list its errors.
- **F-10:** the 5 MB / 2 s target was unrealistic for a WYSIWYG editor. Replaced with a 500 KB target and a raw-view fallback for large files.
- **NF-3 vs IMG-1:** v0.1 limited file access to the document's folder, which contradicted rendering images by absolute path. Access is now defined per referenced image file.
- **F-9:** the jump list depends on file-type registration.
- **W-2, W-5:** added repair of a stale registration after the exe moves, and the note about the WebView2 cache folder.
- **F-3:** added the rule for characters the original encoding can't represent.
- **EX-3:** math in DOCX is exported as images (D-18).
- **EX-2, EX-4:** header/footer and print preview are limited to what the WebView2 print engine offers.
- **MD-5:** new requirement, so that unsupported syntaxes aren't damaged by escaping.
- **IMG-3:** simplified (save before pasting an image).
