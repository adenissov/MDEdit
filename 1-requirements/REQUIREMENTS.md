# MD Editor — Requirements Specification (Draft v0.1)

Date: 2026-11-11
Status: Draft, for review

## 1. Purpose and scope

MD Editor is a desktop application for Windows. You use it to open, edit and save Markdown (`.md`) and plain-text (`.txt`) files. Its default view is **formatted WYSIWYG**: the document looks like a Word, PDF or HTML page and you edit it directly. A hotkey switches to a **raw view** that shows the text together with the Markdown syntax. Editing controls follow WordPad: some WordPad features are dropped or adapted to fit what Markdown can express, and some are added to cover Markdown-only constructs.

## 2. Platform and technology constraints

| ID | Requirement |
|----|-------------|
| TC-1 | Target OS: Windows 10 (1809+) and Windows 11, x64. ARM64 is optional. |
| TC-2 | Implementation language: **Rust** for the application core (file I/O, encoding, parsing, source mapping, round-trip serialization, export, OS integration). |
| TC-3 | UI framework: **Tauri 2** with Microsoft **WebView2** as the rendering surface. The editor surface and ribbon are HTML/CSS with a minimal TypeScript layer. All Markdown semantics live in Rust wherever practical. |
| TC-4 | The app works fully offline. All renderer assets (math, diagram and editor libraries, fonts, CSS) are bundled. Network access happens only for remote images referenced by the document, and can be disabled in settings. |
| TC-5 | Distribution: a **portable** executable (one `.exe`, or one folder) with no installer. The WebView2 runtime is a prerequisite: it ships with Windows 11 and recent Windows 10. If it is missing, the app shows a clear message with a download link. |

### Proposed building blocks (to be confirmed in design)
- Markdown parsing: `comrak` (CommonMark + GFM, footnotes, front matter, source positions) or `markdown-rs` (mdast with positions, math). This choice needs a spike.
- WYSIWYG surface: a ProseMirror-based editor (e.g. Milkdown or Tiptap) driven by a Rust-defined schema.
- Raw view: CodeMirror 6 with Markdown syntax highlighting.
- Math: KaTeX. Diagrams: Mermaid. Both bundled.
- PDF and print: WebView2 `PrintToPdf` and the print API.
- DOCX: the `docx-rs` crate.

## 3. Views and modes

| ID | Requirement |
|----|-------------|
| V-1 | **Formatted (WYSIWYG) view** is the default whenever a document opens. Text is shown fully rendered (headings, emphasis, lists, tables, images, math, diagrams…) and you edit it in place. |
| V-2 | **Raw view** shows the exact Markdown source with syntax highlighting, line numbers (optional), and a monospace font. |
| V-3 | **Ctrl+/** toggles between the two views. The toggle is also on the View ribbon tab and the status bar. |
| V-4 | Toggling keeps the caret/selection position and the scroll position mapped to the same logical spot in the document. |
| V-5 | Undo/redo history carries across toggles. At minimum, no edits are lost and undo works in both views. |
| V-6 | **Light and dark themes**, defaulting to the Windows system setting, with a manual override. Exports always use the light (print) style unless the user chooses otherwise. |
| V-7 | Zoom from 50% to 400% (Ctrl+wheel, Ctrl+Plus/Minus, Ctrl+0), as in WordPad. |

## 4. Markdown feature coverage

The editor renders, edits and round-trips all of the following.

### 4.1 CommonMark core
Headings H1–H6 (ATX and Setext); paragraphs; hard and soft line breaks; **bold**, *italic*, bold+italic; `inline code`; fenced and indented code blocks with a language tag and syntax highlighting; blockquotes, including nested ones; ordered, unordered and nested lists; horizontal rules; links (inline, reference-style, autolinks); images; backslash escapes; HTML entities.

### 4.2 GitHub Flavored Markdown extensions
Tables, with column alignment; task lists with checkboxes you can click; ~~strikethrough~~; extended autolinks; footnotes (`[^1]`).

### 4.3 Additional extensions
| ID | Feature |
|----|---------|
| MD-1 | **Math:** inline `$…$` and block `$$…$$`, rendered with KaTeX. In WYSIWYG view, clicking a formula opens an inline LaTeX editor with a live preview. |
| MD-2 | **Mermaid diagrams:** ` ```mermaid ` blocks are rendered as diagrams. Clicking one opens its source for editing, side by side with a live preview. |
| MD-3 | **YAML front matter:** shown as a collapsible, distinct metadata block at the top of the document. It is preserved exactly. |
| MD-4 | **Raw HTML:** inline and block HTML is rendered after sanitization (no scripts, event handlers, or iframes by default). In WYSIWYG view an HTML block can be edited as source. |

### 4.4 Unsupported or out of scope (v1)
Other extension syntaxes (e.g. definition lists, admonitions, wiki-links, emoji shortcodes) are kept in the file as plain text and shown unrendered. *This is open for confirmation; see §12.*

## 5. Editing features (WordPad parity, adapted to Markdown)

### 5.1 Kept from WordPad, with their Markdown mapping
| WordPad feature | MD Editor behaviour |
|---|---|
| Bold / Italic / Strikethrough | `**`, `*`, `~~` |
| Font family / size / color | **Dropped.** Markdown can't express them. Instead, heading levels and the theme control appearance. |
| Underline | Dropped. It could be offered as raw `<u>` HTML only if you request it (see §12). |
| Subscript / superscript | Via HTML `<sub>`/`<sup>`. *To be confirmed.* |
| Paragraph styles | Normal, Heading 1–6, Quote, Code block. Chosen from a style gallery. |
| Bullets / numbering | Bullet list, numbered list, task list; indent and outdent (Tab / Shift+Tab). |
| Alignment | Dropped for paragraphs. Table **column** alignment is supported. |
| Insert picture | Insert image dialog (§6). |
| Insert date/time | Inserts the date/time as text, in a configurable format. |
| Find / Replace | Ctrl+F / Ctrl+H, with match case, whole word, and regex (raw view). Works in both views. |
| Cut / Copy / Paste / Select All, Undo / Redo | Standard. Pasting rich content (HTML from a browser or Word) converts it to Markdown. Ctrl+Shift+V pastes plain text. |
| Print / Print preview / Page setup | Supported (§7). |

### 5.2 Added for Markdown
Insert link (Ctrl+K), insert table (grid picker, plus add/remove row and column, and alignment), inline code (Ctrl+`), code block with a language picker, horizontal rule, footnote, math (inline and block), Mermaid diagram (from a template), task item, front matter.

### 5.3 Markdown-aware typing (in WYSIWYG view)
Input rules that convert typed syntax as you type: `# ` makes a heading, `- ` a bullet, `1. ` a numbered item, `> ` a quote, `` ``` `` a code block, `**text**` bold, and so on. This can be turned off in settings.

### 5.4 Spell check
Misspellings are underlined in both views, using the Chromium/Windows spell checker in WebView2. Right-click shows suggestions and "Add to dictionary". Code, math, URLs and front matter are excluded. The language is selectable.

### 5.5 Keyboard shortcuts (initial set)
Ctrl+N/O/S, Ctrl+Shift+S (Save As), Ctrl+P, Ctrl+Z/Y, Ctrl+B/I, Ctrl+Shift+X (strikethrough), Ctrl+1…6 (heading level), Ctrl+0 (normal paragraph; conflicts with zoom reset, see §12), Ctrl+K, Ctrl+F/H, Ctrl+/ (toggle view), F7 (next spelling error).

## 6. Images

| ID | Requirement |
|----|-------------|
| IMG-1 | Render images referenced by relative path, absolute path, or http(s) URL. A missing image shows a placeholder with its alt text. |
| IMG-2 | **Paste and drag-drop:** pasting a bitmap (e.g. a screenshot) saves it as PNG to a folder relative to the document (default `./images/`, configurable) under a unique name, and inserts `![alt](images/xxx.png)`. Dropping an image file offers two choices: link it in place, or copy it into the images folder. |
| IMG-3 | An unsaved (untitled) document asks to be saved before an image is pasted, or stores the image temporarily and moves it on first save. |
| IMG-4 | **Insert image dialog:** file picker or URL, alt text, title, and optional width (written as an HTML `<img>` tag when a size is set). |
| IMG-5 | Image properties (alt text, path, size) can be edited from the image's context menu. |

## 7. Files, encoding and export

### 7.1 Open / Save
| ID | Requirement |
|----|-------------|
| F-1 | Open and save `.md`, `.markdown` and `.txt`. A `.txt` file is **treated as Markdown** (parsed and rendered). |
| F-2 | Single-document window, like WordPad. Opening a second file starts a new window. Tabs are not in v1. |
| F-3 | **Encoding detection and preservation:** UTF-8, UTF-8 with BOM, UTF-16 LE/BE, and the system ANSI code page. A file is saved in its original encoding by default. Save As offers an encoding choice. The status bar shows the current encoding. |
| F-4 | **Line endings:** detect and preserve CRLF or LF (default for new files: CRLF, configurable). The status bar shows the current style and lets you switch it. |
| F-5 | **Round-trip fidelity:** saving without edits produces a byte-identical file. After edits, only the Markdown blocks that changed are re-serialized; every untouched block keeps its exact original source text (emphasis characters, bullet characters, wrapping, spacing). |
| F-6 | Changed blocks are re-serialized in a consistent default style. Where possible the style is inferred from the rest of the document (e.g. if the document uses `_` for italics, new italics also use `_`). |
| F-7 | Unsaved changes show `*` in the title bar, and closing asks to save. |
| F-8 | **External change detection:** if another program changes the open file, the app offers to reload it. If the document also has unsaved local edits, the warning flags the conflict. Deletion or rename of the file is also detected. |
| F-9 | **Recent files:** File > Recent (last 10, configurable), plus a Windows taskbar jump list. |
| F-10 | Large files: a 5 MB Markdown file opens in under 2 s on a mid-range PC. Typing latency stays under 50 ms on documents up to 1 MB. |

### 7.2 Export and print
| ID | Requirement |
|----|-------------|
| EX-1 | **HTML:** one self-contained `.html` file with embedded CSS. Images are either linked or embedded (base64), at the user's choice. Math is pre-rendered. Mermaid is rendered to inline SVG. |
| EX-2 | **PDF:** looks the same as the formatted view in light theme. Page size (A4/Letter), margins, and optional header/footer with page numbers. |
| EX-3 | **DOCX:** headings map to Word heading styles; lists, tables, images, links, code (in a monospace style) and footnotes map to their Word equivalents. Math becomes Word equations (OMML) where feasible, otherwise images. Mermaid diagrams become images. |
| EX-4 | **Print** and print preview via the system print dialog, with page setup (size, orientation, margins). |

## 8. User interface layout

| ID | Requirement |
|----|-------------|
| UI-1 | **WordPad-style ribbon** with these tabs. **File** (backstage menu): New, Open, Recent, Save, Save As, Export (HTML/PDF/DOCX), Print, Settings, About, Exit. **Home**: Clipboard, Style gallery, Text formatting, Lists, Find/Replace. **Insert**: Link, Image, Table, Code block, Math, Diagram, Footnote, Horizontal rule, Date/time, Front matter. **View**: Formatted/Raw toggle, Zoom, Theme, Line numbers (raw), Word wrap (raw), Status bar. |
| UI-2 | Quick Access Toolbar in the title bar: Save, Undo, Redo, plus customizable entries. |
| UI-3 | Status bar: view mode, line and column (raw view) or word count, encoding, line endings, zoom. |
| UI-4 | Contextual ribbon tabs appear when the selection calls for them, e.g. **Table Tools** when the caret is in a table, **Image** when an image is selected. |
| UI-5 | Ribbon buttons reflect the current formatting state (e.g. Bold is highlighted when the caret is in bold text). |
| UI-6 | The window remembers its size and position, and supports high-DPI and per-monitor scaling. |
| UI-7 | Ribbon and formatting commands are keyboard-accessible, with Alt key tips as in WordPad. |

## 9. Windows integration

| ID | Requirement |
|----|-------------|
| W-1 | **File associations without an installer:** a Settings command, "Register MD Editor for .md / .txt", writes per-user (HKCU) registry entries: ProgID, icon, Open command, and an "Open with" entry. A matching "Unregister" command removes them. Windows 10/11 requires the user to confirm the default app in Settings; the app opens that Settings page for them. |
| W-2 | Command line: `mdeditor.exe <file>` opens the file. `--raw` opens it in raw view. |
| W-3 | Opening a file by double-click, drag-drop onto the window, or "Open with" works. |
| W-4 | Settings are stored in a JSON file next to the exe when that folder is writable (portable mode), otherwise in `%APPDATA%\MDEditor`. |

## 10. Non-functional requirements

| ID | Requirement |
|----|-------------|
| NF-1 | Cold start to an editable window in under 1.5 s. |
| NF-2 | Portable package size: target under 30 MB. |
| NF-3 | Security: raw HTML is sanitized, and the webview runs with a strict Content Security Policy, no Node or remote code, and local file access limited to the document's folder and its images. Remote content loads only when allowed. |
| NF-4 | Stability: no data loss. Saves are atomic (write to a temp file, then replace). |
| NF-5 | Accessibility: screen-reader friendly ribbon and editor (ARIA), full keyboard operation, high-contrast theme support. |
| NF-6 | Testing: unit tests for parsing, serialization and round-tripping (a golden-file corpus that includes the CommonMark spec tests), plus end-to-end UI tests for the core flows. |

## 11. Out of scope for v1
Tabs and multiple documents per window, outline/heading navigation pane, installer, auto-update, autosave and crash recovery, collaboration, cloud sync, plugin system, and Mac/Linux builds (Tauri makes these possible later).

## 12. Open questions
1. **App name and icon:** "MD Editor" is a placeholder.
2. **Underline, subscript, superscript, text color:** support these through raw HTML tags, or drop them entirely?
3. **Shortcut conflict:** WordPad-style Ctrl+0 means both "normal paragraph" and "zoom reset". Which wins?
4. **Other extension syntaxes** (admonitions `> [!NOTE]`, definition lists, emoji `:smile:`, wiki-links `[[…]]`, highlight `==text==`): render any of these?
5. **UI language:** English only, or localizable (which languages)?
6. **Default document style:** a specific look (e.g. GitHub-like, Word-like Calibri/Cambria, academic), and should users be able to supply custom CSS for the view and exports?
7. **Default line endings** for new files: CRLF or LF?
8. **License and distribution:** private use, or open source (which license)?
9. **Remote images:** load by default, or block until allowed per document?
