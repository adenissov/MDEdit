# Milestone 8 review — export and print

Reviewer, 2026-11-14. Range `3fbad17..74f5976` on `main` (`2e3ea45` touches only `PROCESS-FLOW.html`).
Brief: `6-milestones/REVIEW-BRIEF.md`. Builder's report: `6-milestones/M8-REPORT.md`.

## 1. Verdict: accept with fixes

The pipeline is sound and its main promises hold:
- Every export is built from the text a save would write (M7 F11).
- The exported HTML has no script, no event handler, no remote load and no local path.
- The two sanitizers agree on the 21 shared vectors and on 31 vectors I added.
- PDF and print are light and unzoomed.
- I reran `run8.mjs` and it passed (85 of 85; the Word check is opt-in).

Probing outside the feature tour turned up three major defects that a user will hit with ordinary documents. Fix them before milestone 10's release candidate. None of them blocks milestone 9, which does not touch export.

- **F1 (major):** a link whose target is not a valid URI breaks the DOCX. Examples are a relative link with a space (`[notes](<my notes.md>)`), a stray `%` (`https://example.com/100%`) and a UNC path. Word then refuses to open the whole file: "The file appears to be corrupted". Reproduced in Word 2007, and bisected to the relationship target.
- **F2 (major):** File > Print, the only print path in the shipped app, prints the browser's own header with Page Setup's default settings (header off). That header carries the date and time and the title "MDEdit". The builder's own `print-dialog.png` shows it. The report says the dialog shows "the header and footer of Page Setup"; it does not. The automated print path turns the browser's header and footer off, so no test sees it.
- **F3 (major):** in PDF and print, a table wider than the page is cut off at the right margin. The columns beyond it are lost, and a scrollbar is drawn into the PDF. Reproduced with a 14-column table: columns 7–13 are gone.

There are also 11 minor findings (F4–F14), among them an unresponsive window when a 2.5 MiB document is exported to PDF (F14).

## 2. Gate results

| Gate | Result |
|---|---|
| Runner, `cargo test --workspace`, `npm test`, `e2e/build.mjs`, `run.mjs`, `run5.mjs`, `run6.mjs`, fuzz 1/2/3 | Taken from the coordinator's runs on `74f5976` (409/409, must 0/828, should 0/180; all green; 103/103; 217/217; 184/184; 1/0/2, the same as the base). I did not rerun them, to stay within memory. |
| `node e2e/run8.mjs --evidence <scratch>` (my run, e2e exe built after `74f5976`) | **85 of 85** pass. The 86th check, Word, is skipped without `MDEDIT_E2E_WORD=1`. Every window was closed afterwards. |
| My probes (scratch `probe.mjs`, same e2e exe) | See §3 and §6. All the windows they opened were closed, and Word was quit each time. |
| Word 2007 (`os-word.ps1`, hidden, read-only) on my DOCX files and bisection variants | Corrupt with an invalid link target (F1). Opens otherwise, including with F7's element order. |

## 3. Findings

### F1 (major): a link target that is not a valid URI makes Word refuse the whole DOCX

- **Where:** `mdedit/crates/mdedit-core/src/export/docx.rs:558-560`. `part.rel(REL_LINK, href.trim(), true)` writes the href as written into `word/_rels/document.xml.rels`, escaped only for XML.
- **What is wrong:** a relationship `Target` must be a URI reference. Markdown allows destinations that are not:
  - `<my notes.md>` (a space);
  - `https://example.com/100%` (a `%` not followed by two hex digits);
  - `\\server\share\x` (a UNC path);
  - for comparison, GitHub percent-encodes such hrefs.
- **Reproduced:** `[my notes](<my notes.md>), [full](https://example.com/100%), [space url](<https://example.com/a b>)` exported to DOCX. Word 2007: `{"error":"The file appears to be corrupted."}`.
- **Bisected:** I edited only the rels of an otherwise good package. Each of these alone corrupts it: a space, a bad percent sign, a leading `\\`. These open fine: `docs\spec.md`, `ü`, `|`, `#Section Two`, `//host/x`, `mailto:`.
- **Scenario:** a Windows user's notes link a sibling file with a space in its name. File > Export > Word Document reports success, and the file cannot be opened.
- **Untested elsewhere:** the e2e check and the corpus test check that the XML is well-formed, not that the targets parse. Current Word and LibreOffice were not available. Current Word may offer to repair the file, but the export is still broken.
- **Fix:**
  - Normalise external targets the way GitHub's renderer does: percent-encode spaces, other characters URLs do not allow, and `%` not followed by two hex digits.
  - Drop the hyperlink (keep the text) when the result still does not parse as a URI reference.
  - Add a unit test over the corpus that every `TargetMode="External"` target parses.
  - Add an e2e Word check on a document with such links.

### F2 (major): with Page Setup's default (header off), the print dialog adds the browser's header with the date and the title "MDEdit"

- **Where:**
  - `mdedit/ui/src/app/export.ts:179-196` (`printNow`), which never sets `document.title`;
  - `printCss` (`:30-44`), which writes no top margin box when the header is off;
  - `mdedit/crates/mdedit-platform/src/windows/print.rs:79-84` (`ShowPrintUI`, browser kind).
- **What is wrong:** the browser's print preview has "Headers and footers" on by default. It fills a page margin that has no CSS margin box with its own content.
  - With the header off, which is Page Setup's default, the preview shows the browser's header: date and time on the left, the page title "MDEdit" in the middle. The builder's evidence `print-dialog.png` (header off, footer on) shows "<date>, <time> … MDEdit", and my rerun shows the same.
  - With the header and footer both on (my probe, landscape A4, whole page visible), the preview shows only MDEdit's own boxes: the title "Dialog probe" and "1 / 1". So Chromium keeps out of a margin only when the page puts something there.
  - With the footer off, the browser's footer (URL and page number) most likely appears. Not seen.
  - The report's claim (§0: "with the header and footer of Page Setup") is contradicted by its own picture.
  - The automated print, `print_to_printer` in the e2e build, sets `ShouldPrintHeaderAndFooter(false)`, so `printed.pdf` is not what a user's print looks like. The real dialog path was only pictured, never checked.
- **Scenario:** a user prints with the default settings everywhere. Every page carries a timestamp and "MDEdit" instead of the document title, and Page Setup's "Header: off" is not honoured.
- **Fix:**
  1. Set `document.title` to the export's title while the overlay is up, and restore it on `afterprint`. This also fixes F5.
  2. When the header or footer is off, try an empty margin box (`@top-center { content: "" }`) and check whether it keeps the browser's own content out. If it does not, document the dialog's "Headers and footers" box.
  3. Test the dialog path's preview, not only the named-printer path. A landscape page fits whole in the preview, so a picture can show both margins.

### F3 (major): wide tables are clipped in PDF and print, with a scrollbar printed into the page

- **Where:** `mdedit/ui/src/render/export.css` (the `@media print` block) together with `github-markdown-css`'s `table { display: block; width: max-content; max-width: 100%; overflow: auto }`. The same rules are in the HTML file's print style.
- **What is wrong:**
  - A table wider than the text width is cut off at the margin.
  - The overflow is not printed, and a horizontal scrollbar is drawn into the PDF.
  - The same `overflow-x: auto` applies to `.math-display`, so a long display formula is clipped the same way. My formula just fitted, so that case is unproven.
- **Reproduced:** in a 14-column table with unbreakable cell text, the PDF shows columns 0–6 and a scrollbar. Columns 7–13 are not in the PDF at all (picture: `C:\Users\<user>\AppData\Local\Temp\claude\<id>\<session>\scratchpad\m8r\work\probe\out\page1.png`).
- **Scenario:** a user prints a README's options table. The right-hand columns are silently missing. The check "no text outside the page" cannot see it, because clipped text is never emitted.
- **Fix:**
  - In `@media print`, set `table { display: table; width: auto; max-width: 100%; overflow: visible }` and let cells wrap (`overflow-wrap: anywhere` for long tokens).
  - Consider `table-layout: fixed` above some number of columns.
  - Make `.math-display` and `pre` `overflow: visible`.
  - Add an e2e check that every cell's text of a wide table is in the PDF and that the PDF has no scrollbar drawing.

### F4 (minor): `inert_fragment` rejects harmless text and misses CSS loads it should catch

- **Where:** `mdedit/crates/mdedit-core/src/export/sanitize.rs:121-185`, used by `html.rs:513`.
- **What is wrong:** the check searches the whole fragment, text included, for `javascript:`, `@import` and `url(`.
  - A CSS code block with `url(` or `@import`, or a JS block mentioning `javascript:`, loses its colours. Reproduced: `css-code-colored false`, `js-code-colored false`.
  - A Mermaid diagram whose label says `javascript:` falls back to its source in HTML and PDF. Reproduced, and picture 1 of my probe shows it. The DOCX still shows the picture.
  - The check also misses what it is meant to catch: CSS escapes (`\75 rl(`) and `image-set("https://…")` in a `<style>` load a remote resource without the literal `url(`.
  - I found no route to inject either through Mermaid strict mode (`themeCSS` is secured, `themeVariables` are pattern-filtered, `classDef` and `style` take no parentheses), so this is defence in depth only.
- **Fix:** check structure, not text.
  - Parse the fragment (html5ever is already in the tree through ammonia).
  - Walk the elements and attributes against an allow-list.
  - Run a CSS tokenizer over `<style>` and `style=` values, rejecting any `url` or `image-set` token, `@import` and escapes.
  - Ignore text nodes.

### F5 (minor): the PDF's title is "MDEdit"

- **Where:** `export.ts` (the overlay never sets `document.title`). WebView2 writes the page title into the PDF's `/Title`.
- **Seen in:** `feature-tour.pdf` and my `probe.pdf`, both `title: 'MDEdit'`. The report's decision 4 promises the export title.
- **Fix:** as F2 (1).
- **Metadata otherwise:**
  - PDF: no user name or path (Creator is the WebView2 user agent).
  - DOCX: `core.xml` has only `dc:title`.
  - HTML: no local path or user name in Embedded or Linked mode, for absolute Windows paths and `file:///` images alike.

### F6 (minor): re-exporting HTML with linked images piles up copies in `<name>_files`

- **Where:** `mdedit/src-tauri/src/commands/export.rs:295-308` (`free_in`) and `:336-374`.
- **Reproduced:** the second export to the same `linked.html` writes `abs-1.png` and `pic-1.png` beside `abs.png` and `pic.png`, and the HTML now points at the `-1` copies. Every re-export adds a set and orphans the last one.
- **Good:** user files are never overwritten.
- **Fix:** reuse a file in `<name>_files` whose bytes are identical. Or keep a small manifest of the files MDEdit wrote there and replace those, as a browser's "Save page, complete" does.

### F7 (minor): DOCX paragraph properties out of schema order

- **Where:** `docx.rs:397` with `ppr` (`:301-321`).
- **What is wrong:** a formula or diagram inside a quote or list item gets `<w:pStyle/><w:jc/><w:ind/>`. CT_PPrBase requires `ind` before `jc`.
- **Reproduced:** in `probe.docx`, inside a quote and inside a list item.
- **Impact:** Word 2007 tolerates it (bisection variant C kept the order and opened). Strict consumers, such as the Open XML SDK validator and some converters, flag it.
- **Fix:**
  - Write `pPr` children in schema order: pStyle, keepNext, numPr, pBdr, shd, spacing, ind, contextualSpacing, jc.
  - Add a test that checks the order, or validate a sample against the transitional XSD once.

### F8 (minor): links to network locations stay live in exports

- **Where:** `sanitize.rs:39-43` (`href_allowed`: anything without `:` counts as relative), used by `html.rs:353` and `docx.rs:558`.
- **What is wrong:** `\\server\share\x` and `//host/x` are kept as hrefs in the HTML and as external hyperlinks in the DOCX. Opened from a file, a click reaches `file://host/…`, which is an SMB connection to a host the author chose.
- **Contrast with the app:** the app itself never follows such links (`open_external` allows only http, https and mailto). The view keeps the same hrefs, but they are inert there.
- **Fix:** in exports, drop hrefs that start with `\\` or `//`, or rewrite `//` as `https://`. Do this together with F1.

### F9 (minor): an export can replace the open document's own file

- **Where:** `export.rs:87-114` (`export_dialog`).
- **What is wrong:** with "All files" selected, choosing the document itself (for example `notes.md`) only triggers the native "Replace?" prompt. MDEdit then writes HTML or DOCX over its own source. The session still believes the file holds the saved Markdown, so closing does not ask, and the Markdown is gone from disk.
- **Fix:** refuse a target that is the document's path (or any open document's path), with a message, as Word does.

### F10 (minor): 23 existing source files changed from LF to CRLF

- **What is wrong:** `git ls-files --eol` shows `i/crlf` for files that were LF at `3fbad17`, among them:
  - `e2e/shell.mjs`, `ui/src/shell/shell.ts`, `registry.ts`, `dialogs.ts`, `strings/en.json`, `ipc-tauri.ts`, `App.svelte`;
  - `src-tauri/src/session.rs`, `app.rs`, `protocol.rs`, `Cargo.toml`;
  - `mdedit-core/src/lib.rs`, `export/*.rs`, `mdedit-platform/src/windows/mod.rs`, `dialogs.rs`.
- **Size:** `git diff --stat` reports 11,080 insertions; with `--ignore-cr-at-eol` it is about 4,700.
- **Impact:** blame is lost, and milestones 9 and 10 face spurious conflicts.
- **Fix:**
  - Renormalise to LF.
  - Add `* text=auto eol=lf` to `mdedit/.gitattributes`. The corpus `-text` rules stay first-class.

### F11 (minor): DOCX fidelity nits

- Page Setup's header (title) and footer (page number) are not written to the DOCX, though the report's §1 says Page Setup is "Used by PDF, print and DOCX". Paper and margins are applied.
- Nested ordered lists use lowerLetter, then lowerRoman. GitHub's style sheet uses lower-roman, then lower-alpha, and the PDF shows "i., ii.".
- Two consecutive code blocks become one continuous shaded block: `Code` has after = 0 and `contextualSpacing`. Visible in `feature-tour.docx`, where the Rust and JS blocks merge.
- An HTML block's images are written before its text, whatever their order in the source (`docx.rs:460-481`).
- Alt text with line breaks (diagram sources) is written as raw newlines in an attribute, so it reads back with spaces. Use `&#10;`.

### F12 (minor, printer safety): the e2e print path would accept an empty printer name

- **Where:** `export.rs:188-199` and `print.rs:87-111`.
- **What is wrong:** the e2e build prints to whatever name the queued answer holds. WebView2 documents that an empty `PrinterName` prints to the default printer, which on this machine is a physical printer.
- **Current exposure:** none. The suites always pass "Microsoft Print to PDF", the code is absent from the release exe, and the keyboard walk stubs `print()`. I did not exercise the empty name.
- **Fix:** in the e2e path, accept only "Microsoft Print to PDF" and "Microsoft XPS Document Writer", and refuse an empty or other name.

### F13 (minor): evidence privacy

- **What is wrong:** `6-milestones/evidence/M8/feature-tour.printed.pdf` carries the Windows account's full name in its `Author` field. The "Microsoft Print to PDF" driver writes it; MDEdit cannot prevent it on the print path.
- **Fix:** if the repository is ever shared, strip the metadata or regenerate the file.
- **Nit:** the exported HTML always says `<html lang="en">`. Use the front matter's `lang`, or omit the attribute.

### F14 (minor): a PDF of a very large document makes the window unresponsive for minutes

- **Where:** `export.ts` `prepare`/`showOverlay` and `render/jobs.ts` `renderJobs`, which run every render job one after another on the page's main thread.
- **What happened:** I exported a 2.5 MiB document, which opens in raw view (B19): about 16,000 sections, each with a table, a list and a JS code block.
  - HTML finished in 3.0 s (7.5 MB) and DOCX in 5.6 s (0.9 MB).
  - PDF had not finished after more than 8 minutes. WebDriver's script calls timed out, which means the page's main thread was busy. No PDF was written.
  - There is no progress indicator and no way to cancel. The app closed normally afterwards.
- **Fix:**
  - Run code highlighting in batches that yield to the event loop, or skip colours above a size.
  - Show progress with a Cancel button.
  - Warn before printing or exporting a PDF when the overlay will run to thousands of pages.

## 4. Other checks that passed

- **Fidelity:**
  - CRLF document: no CR anywhere in the HTML or DOCX; a tab in code becomes `<w:tab/>`.
  - UTF-16 LE document: correct text and anchor.
  - The builder's sequences, which I reran in `run8.mjs`: an unsaved edit, the raw view, an open formula editor, the list start, an untitled document.
  - `Session::text_of` is the save path's `emit`. It grows the arena by one generation per export (memory only).
- **Security:**
  - All 31 extra vectors give the same DOM in the view's DOMPurify and the export's `ammonia`: SVG `<image>`, MathML, `<style>`, `srcset`, `<base>`, `<meta http-equiv>`, `<form>`/`<input>`/`<button>`, case- and entity-obfuscated `javascript:`, `onerror`, `<picture>`, `style=`, `background=`, `data:` links, iframe `srcdoc`, `noscript`, SVG `xlink:href`, custom elements, `id`/`class`/`name`, `usemap`/`area`, `video`/`poster`, `link`, `object`/`embed`, an absolute Windows path.
  - The exported file holds no script, handler, `javascript:`, `<base>`, `<meta>`, `<form>`, `<style>` or `<svg>` from the document.
  - The local server saw 0 requests during the exports. The only remote URLs left are inert attributes (`longdesc`, `cite`).
  - A Mermaid `%%{init}%%` `fontFamily` injection did not reach the output.
- **Data safety:**
  - Native overwrite prompt (`FOS_OVERWRITEPROMPT`).
  - Atomic writes.
  - Cancel writes nothing.
  - `<name>_files` never overwrites a file (F6 aside).
  - One export per window at a time (a second call returns `false`).
- **Print:**
  - Zoom and the dark theme do not leak into the output (the builder's checks, rerun).
  - Page Setup persists, applies to PDF (Letter landscape, 12 mm) and is clamped in Rust.
  - The print CSS has `break-inside: avoid` for blocks and `break-after: avoid` for headings.
- **Ends-with outputs** (evidence files, read as a user would):
  - The HTML has every construct, with correct anchors and footnotes, alignment, task boxes, KaTeX with MathML, and inline SVG.
  - The PDF has 2 A4 pages with title and "n / 2", and is light.
  - The DOCX has the built-in heading styles, one numbering per list (a start of 3 is honoured in my probe), bookmarks and `w:anchor` links, footnotes with their own part and rels, and alt text on all pictures.
  - Its content types, rels and settings are consistent.
- **Honesty:**
  - `run6`'s walk still drives each export command through the menu and access keys into Rust's `export_dialog`, answered Cancel. That is the same pattern as Save As.
  - Print is stubbed only at `exporter.print`, after the registry has routed to it. Ctrl+P and the real dialog are covered in `run8 menus`.
  - The walk is not weakened, except that the real print dialog path never prints (F2).
- **Deviations:**
  - Parsing the save text (M7 F11): right.
  - Direct WordprocessingML instead of `docx-rs`: justified and compact, but it puts schema correctness on MDEdit (F1, F7). A Word or LibreOffice smoke test with odd inputs belongs in milestone 10.
  - The formula rasterizer: works; canvas not tainted.
  - ammonia 4.2.5: fine.
  - Nothing here makes milestone 9 harder. Milestone 10 should add a current Word and LibreOffice to its manual checklist.

## 5. Requirement coverage

| Requirement | Status | Notes / untested edges |
|---|---|---|
| EX-1 HTML | Met | F4 (lost colours, diagram fallback), F6, F8. Not checked in non-Chromium browsers. |
| EX-2 PDF, Page Setup | **Partly** | F3 (wide tables clipped), F5 (title), F14 (very large documents). Size, orientation, margins, header and footer: met. |
| EX-3 DOCX | **Partly** | F1 (corrupt file), F7, F11. Checked only in Word 2007. |
| EX-4 print, preview, Page Setup | **Partly** | F2 (browser header and footer, wrong title). Printer, paper and "Background graphics" in the dialog cannot be driven. |
| MD-4, §9.3 sanitizer parity | Met | 21 shared plus 31 extra vectors agree. |
| IMG-6 remote images in exports | Met | 0 requests while blocked. |
| NF-3 security of exports | Met | F4 and F8 are defence in depth. |
| M7 F11 (export from the emitted text) | Met | |
| UI-1 / UI-7 menu and keys | Met | |

## 6. What I could not verify

- **Current Word and LibreOffice** (not installed). F1 and F7 are confirmed only against Word 2007.
- **The browser's footer with Page Setup's footer off.** The URL and page-number footer are inferred from F2's header case, not seen. I did not drive the dialog beyond Esc, so as not to risk the physical printer.
- **A 2 MiB+ document's PDF.** It never finished (F14), so its output could not be judged. Its HTML and DOCX were written.
- **Mermaid diagram types.** Partly checked: the C5 Mermaid README (10 diagrams of several types) exports with all 10 as SVG and no fallback. Types it does not contain were not checked.
- **Printing on a real printer** (by design).
- **A lossy (mis-decoded) document.** Not exported; the code path is the same `text_of`.
