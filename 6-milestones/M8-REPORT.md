# Milestone 8 report — export and print

Date: 2026-11-14. Base: commit 3fbad17. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 8:
render jobs, HTML, print overlay, PDF, print dialog, Page Setup, DOCX with rasterized math and
diagrams; the print spike (risk 10) first. **Ends with:** the feature document exported to all three
formats and printed.

**Status: done.** The feature document of milestone 7 is exported to HTML, PDF and DOCX and printed
(to "Microsoft Print to PDF"), all checked from the files; the DOCX also opens in Word. `run8.mjs`
86 of 86, `run7.mjs` 105 of 105, `run6.mjs --only keyboard` 118 of 118; runner, `cargo test`,
`npm test` green (§3).

Commits: `44fe7ce` (export and print), `5068f26` (diagram ids, e2e fixes), and this report.

## 0. Print spike (risk 10), first

Done on the e2e build before the rest was built on it (a throwaway script in the scratch folder; the
same checks are now in `e2e/export.mjs`). A 7-page document with a formula, a diagram, code, a task
list and 40 paragraphs:

| Assumption (ARCHITECTURE §15, risk 10) | Result |
|---|---|
| `PrintToPdf` on the main webview with a print-only overlay gives correct pages | **Yes.** 7 pages; nothing of the window chrome; no clipped text. |
| `@page` size and margins are honoured | **Yes** with the same values passed to `PrintToPdf`'s settings: A4 portrait 595 × 842 pt, Letter landscape 792 × 612 pt, 10 and 20 mm margins. |
| CSS page-margin boxes reach the PDF (header title, page numbers) | **Yes** (`@top-center`, `@bottom-center` with `counter(page) " / " counter(pages)`). The fallback (WebView2's own header and footer with the date) is not needed. |
| Long overlays print reliably | Yes (7 pages here; 14 pages for a C5 document in the suite). |
| The zoom factor does not affect print output | **Yes**: at 200 % zoom the PDF has the same pages and line positions as at 100 %. |
| Dark theme | The overlay is light (GitHub's light sheet scoped to `#print-root`, `color-scheme: light`): white pages in the dark theme. |
| Edge's print preview (`ShowPrintUI`, browser kind) shows the overlay | **Yes**: light, unzoomed, the right sheet count (picture: `evidence/M8/print-dialog.png`). *Correction (review F2):* it did **not** show only Page Setup's header and footer: in a margin without a box of the page's own, the dialog drew the browser's header (date, time, "MDEdit"); fixed, see §9. Background graphics are off by default in that dialog, so the overlay asks for exact colours (`print-color-adjust: exact`). |
| Printing to a named printer (`ICoreWebView2_16::Print`) | Works; but without `MediaSize = CUSTOM` the printer's default paper is used (Letter instead of A4 on "Microsoft Print to PDF"). Fixed. "Microsoft Print to PDF" writes pictures of the pages (no text layer), so a print is checked against the PDF export by page pictures. |
| A formula drawn to a canvas through an SVG `foreignObject` from a `data:` URL (risk 12) | **Works**: the canvas is not tainted; KaTeX's fonts inlined as `data:` URLs render correctly. The DevTools-screenshot fallback is not needed. |

Decision: the design of §10.3 stands as written; no fallback is used.

## 1. Done

| Architecture | What was built | Where |
|---|---|---|
| §10.1 pipeline | Every export starts from the text a save would write now (`Session::text_of` of the snapshot: unsaved edits, an open source editor, the raw view), parsed again — never the editor's model (milestone 7 review F11). Rust writes GitHub-structured HTML with a marker per render job; the page renders the jobs with the view's libraries (KaTeX `trust: false`, Mermaid strict with HTML labels off in the light theme, the view's code colours); Rust puts the results in, keeping only fragments with nothing that can run or load (`inert_fragment`); a job without a usable result shows its source. Commands: `export_dialog`, `export_prepare`, `export_finish`, `print_run`; the page never names a file (tokens). One export at a time. | `mdedit-core/src/export/html.rs`, `src-tauri/src/commands/export.rs`, `ui/src/app/export.ts`, `ui/src/render/jobs.ts` |
| §10.2 HTML (EX-1) | One file: GitHub's light style sheet, MDEdit's additions (`ui/src/render/export.css`), KaTeX's style sheet with its WOFF2 fonts as `data:` URLs only when there is math (`build.rs`); `<article class="markdown-body">`; headings with GitHub anchors, task lists, alerts, tables with alignment, footnotes in GitHub's section (numbered by first reference), code with `pl-*` colours, math as KaTeX HTML + MathML, diagrams as inline SVG; no scripts. Images: **Embedded** (`data:` URLs) or **Linked** (relative inside the export's folder, others copied into `<name>_files`), chosen in the Save dialog's "Images" box. Raw HTML through `ammonia` with the view's allow-list. Written with the atomic save routine. | `export/html.rs`, `export/sanitize.rs`, `commands/export.rs` |
| §9.3 sanitizer | `ammonia` 4.2.5 with `sanitize.json`; passes `sanitize-vectors.json` (Rust test) and agrees with the view's DOMPurify on every vector (end-to-end, canonical DOM per vector). | `export/sanitize.rs` |
| §10.3 PDF and print (EX-2, EX-4) | The print overlay `#print-root` in the main webview: Rust's body, DOMPurify'd once more (safe defaults minus `foreignObject`), the light sheet scoped to it, `@page` with Page Setup's paper, orientation, margins and the margin boxes (title at the top, "n / N" at the bottom); waits for fonts and images (5 s). PDF: `PrintToPdf` with the same paper and margins, backgrounds on. Print: the browser's print dialog (`ShowPrintUI`), overlay removed on `afterprint`. Light and unzoomed in the dark theme and at any zoom. | `ui/src/app/export.ts`, `mdedit-platform/src/windows/print.rs` |
| Page Setup | File > Page Setup: paper (A4 / Letter), orientation, four margins in mm, header (title), footer (page number); stored in the settings (`pageSetup`, checked and clamped in Rust); default paper from the Windows locale. Used by PDF, print and DOCX. | `ui/src/shell/dialogs.ts`, `commands/settings.rs` |
| §10.4 DOCX (EX-3) | WordprocessingML written directly: built-in heading styles 1–6 (with bookmarks for `#links`), run formatting (bold, italic, strike, underline, sub, sup, code), `Code` / `CodeChar` styles (Consolas), one numbering definition per list (start honoured, nested levels, ☐ / ☑ for tasks), tables with a repeated bold header row and column alignment, hyperlinks, Word footnotes (with their own links), Quote style for quotes and alerts (title line), a rule as a bottom border, pictures with their alt text. Formulas and diagrams are PNG pictures (2×) described by their source; images Word does not show (SVG, WebP, AVIF, ICO) are drawn to PNG by the page; blocked remote and missing images become their alt text. Page Setup's paper and margins. | `export/docx.rs`, `export/assets.rs`, `ui/src/render/raster.ts` |
| §11.1 menus | File > Export (HTML / PDF / Word Document), Page Setup, Print (Ctrl+P) enabled; Ctrl+P works in the source editors too (file commands). | `shell/registry.ts`, `shell/shell.ts` |

## 2. "Ends with"

`e2e/run8.mjs` section `formats`, on the e2e build (release plus the test switches), with
`--evidence 6-milestones/evidence/M8`. The input is `6-milestones/evidence/M7/feature-tour.md`, the
document milestone 7's `run7.mjs document` wrote from scratch, copied with its images into a folder of
its own. Page Setup: A4 portrait, 20 mm, title at the top, page numbers at the bottom. Each export
goes through `Exporter.exportAs` (what File > Export runs), the destination answered by
`e2e_dialog_answer`; the print goes through File > Print to "Microsoft Print to PDF".

| Output | How it is checked | Result |
|---|---|---|
| `feature-tour.html` (Embedded) | Parsed in the page (DOMParser): title, one article, no script, no event handler; headings 1–6 with anchors; every inline format; link, extended autolink, footnote section; nested, numbered and task lists (one checked); quotes, nested quote, WARNING and TIP alerts; code with its language and `pl-*` colours; the table with its right-aligned column; the rule; three images as `data:` URLs with alt, width and title; KaTeX HTML with MathML and its fonts embedded; the diagram as inline SVG without `foreignObject`; no remote or `file:` source anywhere; no front matter or footnote syntax in the text. | 15 checks ok |
| `feature-tour.pdf` | PyMuPDF (`e2e/pdfinfo.py`): 2 pages of 595.3 × 841.9 pt; the text of headings, lists, quotes, alert, table and footnote; all 11 fonts embedded (Segoe UI, Consolas, Trebuchet MS for the diagram, three KaTeX fonts, one Type 3); KaTeX fonts present; the images; no text outside the page; white pages; "n / 2" on each page; the title on each page; the overlay gone afterwards. | 11 checks ok |
| `feature-tour.docx` | Unzipped (`e2e/zipread.mjs`), `document.xml` and the other parts read: Word heading styles 1–6 (built-in names), numbering with bullet and decimal formats and a nested level, ☐ / ☑, a table with a repeated header row and right alignment, `Code` / `CodeChar` in Consolas, bold, italic, strike, underline, sub- and superscript, external hyperlinks, a Word footnote with its text, Quote style with the alerts' titles, 6 pictures in 5 media files, alt text `Logo`, `a^2+b^2=c^2`, `\int_0^1 x\,dx = \frac{1}{2}`, `Diagram: flowchart TD …`, the rule, the title in the properties, no front matter. | 13 checks ok |
| Word | `e2e/os-word.ps1` (MDEDIT_E2E_WORD=1): Word 12.0 (2007, the one installed) opens it hidden and read-only: headings 1–6 by style, 8 list paragraphs, 1 table, 6 pictures with their alt text, 1 footnote ("A footnote."), 2 hyperlinks, 2 pages (`word-open.json`). | ok |
| `feature-tour.printed.pdf` | File > Print to "Microsoft Print to PDF"; its own "Save Print Output As" dialog answered by `os-printsave.ps1` (message to the file name box and Save; no input). That printer stores pictures of the pages, so the print is compared with the PDF export: 2 pages, A4, light, and each page's picture differs by 1.6 and 0.9 of 255 per pixel. | 4 checks ok |

Evidence: `6-milestones/evidence/M8/` — the four outputs, `print-dialog.png` (the real print dialog
with the overlay, in the dark theme at 150 %: the preview is light), `word-open.json`,
`e2e8-log.txt`, `e2e8-results.json`.

Other sections of `run8.mjs` (all pass):

| Section | What is checked | Checks |
|---|---|---|
| `sequences` | An edit not yet saved is exported, the file is untouched and the title keeps `*`; the raw view's text is exported (HTML and DOCX); a formula's open source editor's text is exported; the exported list starts where the saved file does (F11); PDF at 200 % zoom in the dark theme has the same pages and line positions as at 100 % and is light; the print at 200 % dark matches the PDF at 100 % light; cancelling the dialog writes nothing; an untitled document exports (title "Untitled", its relative image a placeholder) to HTML and DOCX and stays untitled. | 15 |
| `menus` | Alt+F, T, H / W / P export by the menu's access keys; Alt+F, U opens Page Setup: Letter, landscape, 12 mm, header and footer are stored and the PDF follows them (792 × 612 pt, margins, title and page numbers); Esc cancels Page Setup; Ctrl+P prints (A4); the overlay goes after a print; File > Print without a test printer shows the real print dialog with the overlay, whose ids are its own; Esc (sent only while the window is in front) closes it and `afterprint` removes the overlay. | 13 |
| `sanitize` | The view's DOMPurify and the export's `ammonia` give the same DOM for all 21 shared vectors (canonical form, image sources aside: they depend on which files exist); the exported HTML file holds none of each vector's forbidden markup. | 2 |
| `images` | Embedded: local images as `data:` URLs, the blocked remote and the missing image as placeholders, no request to the local server; PDF and DOCX blocked: no request, alt text in DOCX; Linked into another folder: only relative sources, each copied into `linked_files`, and the bar says so; Linked beside the document: `images/in.png` stays, `../outside/out.png` is copied; after "Load remote images" the remote image is embedded (one request) and in the DOCX. | 8 |
| `corpus` | Four C5 documents (Rust book chapter, KaTeX, Mermaid and VS Code READMEs) to HTML (no scripts), DOCX (well-formed XML in the page's parser) and PDF (3 to 14 pages, fonts embedded). | 4 |

**Not checked automatically** (for a look by hand; the files are in the evidence folder):
- How the HTML looks in a browser other than WebView2 (it is checked structurally only).
- The DOCX in a current Word or in LibreOffice (only Word 2007 is installed; LibreOffice is not).
- Printing on a real printer (by design never done); the print dialog's own settings (printer,
  paper) can only be shown, not driven.

## 3. Gates

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties), after `cargo build --release -p mdedit-cli -p mdedit-test-runner` | 409 of 409 cases; **must 0/828, should 0/180** (unchanged); P-01 … P-14, P-17 ok; P-15, P-16 not implemented in the runner (Vitest has them) |
| `cargo test --workspace` | all pass (138 tests, 1 ignored as before), including the corpus export test |
| `npm test` (ui) | 103 of 103 (9 files); `npm run check` 0 errors, 0 warnings |
| `node e2e/run8.mjs` | **86 of 86** (`evidence/M8/e2e8-log.txt`) |
| `node e2e/run7.mjs` (cmark-gfm) | 105 of 105 |
| `node e2e/run6.mjs --only keyboard` (its walk changed) | 118 of 118 (Export, Page Setup and Print by access keys; Ctrl+P) |
| Fuzz, `run.mjs`, `run5.mjs`, the rest of `run6.mjs` | left to the coordinator, as agreed (the core's emitter, guard and parser are unchanged) |
| `npm run tauri:build` | builds `target/release/mdedit.exe` (20,293,632 bytes). Test-only code is absent (`grep -a`): `e2e_dialog_answer`, `e2e_clipboard`, `e2e_drop`, `MDEDIT_E2E`, `MDEDIT_INSTANCE`, `allow-title`, and the print-to-a-named-printer path (`printer-unavailable`, `print failed (`) are 0 in the release executable and present in the e2e one; the release frontend has no `mdeditSanitize` hook. |

## 4. Tests added

- **Rust, `mdedit-core`:** `export::sanitize` (the shared vectors on `ammonia`; inline HTML pairs; the inert-fragment check), `export::html` (GitHub structure of every construct; jobs shared and filled, a non-inert result refused; footnotes in reference order with back links; raw HTML sanitized and images rewritten; placeholders; unique anchors), `export::docx` (every Word equivalent of EX-3 in the XML; landscape; task lists), `export::assets` (image sizes and kinds, a document's image sources, the ZIP), and `tests/export_corpus.rs`: all 652 C1 examples and 28 C5 documents go through the HTML body and the DOCX writer; every DOCX part is well-formed XML and no HTML holds a script, frame or `javascript:` link.
- **Rust, app:** Page Setup validation and clamping; relative URLs and free names of copied images; protocol URLs as the view writes them.
- **Vitest `ui/src/export.test.ts` (6):** the print style from Page Setup (paper, orientation, margins, margin boxes, title escaping), light and overlay-only; the overlay's sanitizer keeps KaTeX and SVG and removes what could run; exported diagrams get ids of their own; code colours as `pl-*` spans around escaped text.
- **End to end: `e2e/run8.mjs` with `e2e/export.mjs`** (sections `formats`, `word`, `sequences`, `menus`, `sanitize`, `images`, `corpus`); helpers `pdfinfo.py` (PyMuPDF: pages, sizes, text, fonts and whether embedded, images, text outside the page, page colour, page pictures), `zipread.mjs` (DOCX parts), `os-printsave.ps1` (answers "Microsoft Print to PDF"'s Save dialog by message, no input), `os-word.ps1` (optional: Word opens the DOCX hidden and reports what it sees).
- **Milestone 6 suite (`e2e/shell.mjs`):** the keyboard walk now answers the export dialogs with Cancel and replaces Print with a stand-in (it used to check that Ctrl+P did nothing).

## 5. Deviations

Each is also in ARCHITECTURE §10.5, marked "(milestone 8, 2026-11-14)".

| § | Instead | Why |
|---|---|---|
| 10.1 | Exports parse the text a save would write now (`Session::text_of`), not `expected_tree` of the delta. | Milestone 7 review F11: the view can show a list start the file does not have until the next save; the export must match the file and GitHub. Binding input of this milestone. |
| 10.2 | A blocked remote image is exported as its placeholder (alt text), not as a link to the remote URL; Linked mode copies images outside the export's folder into `<name>_files`. | The view's blocked-until-allowed rule (IMG-6), and an exported page never points at files outside what the user exported (binding input). |
| 10.4 | DOCX written directly as WordprocessingML (own ZIP writer on `flate2` / `crc32fast`), not `docx-rs`. | Alt text on pictures, footnotes with their own relationships, bookmarks for heading links and one numbering per list with its start are each a few lines of XML; one dependency fewer; checked over the corpus and in Word. |
| 10.4 | Formula pictures through own code (measure, serialize to XHTML, `foreignObject`, canvas), not `modern-screenshot`; no DevTools-screenshot fallback. | The canvas is not tainted (measured); the fallback is not needed. Images Word cannot show are drawn the same way from `data:` URLs (not in the design). |
| 9.3 | `ammonia` 4.2.5 (current patch) instead of 4.2.4; image sources rewritten after cleaning. | ammonia's attribute filter must be `'static`, so it cannot call a per-export rewrite. |
| 10.3 | `print_run` in `e2e` builds can print to a named printer instead of showing the dialog; `MediaSize = CUSTOM` when it does. | The real dialog cannot be driven by the tests; never a physical printer. Without the media size the printer's default paper wins. |

## 6. Decisions made (please confirm)

1. **HTML images:** the Save dialog of HTML has a box "Images: Embedded in the file (default) / Linked (copied next to the file when outside its folder)". Linked keeps images under the export's folder where they are and copies the others into `<name>_files/`, like a browser's "Save page, complete".
2. **Blocked remote images** are left out of every export (placeholder or alt text) until "Load remote images" or the setting allows them; then HTML embeds them (or links them, in Linked mode), PDF and DOCX include them. The bar after an export says how many images were left out and how many were copied.
3. **Page Setup defaults:** paper from the Windows locale (Letter where Windows says so, else A4), portrait, 20 mm margins, header (the document's title) off, footer (page number "n / N") on. Margins in millimetres, 0–60. DOCX uses the same paper and margins.
4. **Title of an export:** front-matter `title`, else the first level-1 heading, else the file name without its extension; "Untitled" for an untitled document. It is the HTML `<title>`, the PDF header and the DOCX title property.
5. **Footnotes** are numbered in order of first reference, unused definitions are left out, a reference without a definition stays as text (GitHub).
6. **Heading anchors** in HTML are GitHub's slugs without GitHub's `user-content-` prefix, so `#links` inside the file work; in DOCX they are bookmarks and `#links` are internal hyperlinks.
7. **DOCX look:** Segoe UI 10.5 pt, Consolas for code (light grey shading), GitHub's colours for headings, quotes and links; task items without a bullet, with ☐ / ☑; a table style with thin grey borders and a shaded, bold, repeated header row.
8. **Raw blocks** (constructs MDEdit keeps as source) are exported as their source in a dimmed code block, as the view shows them; HTML blocks in DOCX become their text and images.
9. **Print** uses the browser's print dialog (preview, printer, copies, pages); Page Setup reaches it through `@page` only (the engine's limit, accepted by EX-4). The overlay goes when the dialog closes.
10. **One export or print at a time**; a second command while one runs does nothing.

## 7. Known gaps

- **Prints to "Microsoft Print to PDF" are pictures of pages** (no text layer); they are checked against the PDF export page by page, not by their text.
- **The real print dialog** is shown, pictured and cancelled; its own choices (printer, paper, "Background graphics") cannot be driven. Physical printers are never used.
- **Word**: only Word 2007 is installed and was used; a current Word and LibreOffice were not checked. The DOCX declares Word 2013 compatibility.
- **Formulas in DOCX are pictures** (D-18); a formula KaTeX cannot draw becomes its source in the code style.
- **Exported HTML is checked structurally** in WebView2's parser, not in other browsers.
- **Relative links to other files** (`other.md`) are exported as written; they work when the export sits next to the document.
- **Images up to 64 MB each** are read into memory for an export (the protocol's limit); there is no overall cap.
- Not re-run by me: `run.mjs`, `run5.mjs`, the rest of `run6.mjs`, fuzz seeds 1–3 (the coordinator runs them; the parser, emitter and guard did not change).

## 8. Blocking issues

None.

## 9. Review fixes (2026-11-14)

The review (`6-milestones/M8-REVIEW.md`, "accept with fixes": 0 blockers, 3 majors, 11 minors) is
answered on `main` from `23cee99` to this report's commit. Each major has a test that fails on the
old code.

| Finding | Fix | Test |
|---|---|---|
| **F1** (major) a link target that is not a URI made Word refuse the DOCX | `export_href`: link targets in every export are URI references, written as GitHub writes them (`\` as `/`; spaces, non-ASCII, other non-URI characters, a `%` without two hex digits and a second `#` percent-encoded). Used for DOCX relationships and for HTML `href`s (Markdown links and HTML blocks). | Rust: the reviewer's examples (`my notes.md`, `100%`, a space in a URL, UNC, `//host`, `docs\spec.md`, `café.md`) give valid targets or no link; every external target of the C1 and C5 exports is a URI reference. e2e `word`: Word 2007 opens a DOCX with these links (5 hyperlinks). |
| **F2** (major) the print dialog added the browser's header (date, time, "MDEdit") | The overlay writes all six page-margin boxes, empty where Page Setup shows nothing: Chromium then leaves the margins to the page. The window's title is the export's title while the overlay is up. | e2e `formats`: the PDF printed **with the browser's header and footer switched on** (as the dialog has them by default; `browserHeaderFooter`, e2e builds only) holds no date, time, window title or address, only Page Setup's title and page numbers, for header off / footer on and header on / footer off. Checked against the old style sheet (empty boxes removed): that PDF had the date and time and the title in its top margin. `print-dialog.png` now shows an empty top margin. |
| **F3** (major) wide tables cut off in PDF and print, with a scrollbar | Print style: a table is a table again (`display: table`, as wide as the text, cells wrap inside long words); code in `pre` wraps (`pre code` too: GitHub's sheet keeps it `pre`); formulas are not clipped; tables and code blocks may run over pages (kept whole, one taller than a page was cut); rows, pictures, diagrams and formulas stay whole. Choice: **wrap**, as GitHub's printed pages and Typora do, rather than scale the page. | e2e `pages`: a 14-column table of unbreakable tokens, a 400-character code line and a 121-line code block: every token, the line's end and the block's last line are in the PDF and in the dialog-like PDF, nothing beyond the page. |
| **F4** the fragment check judged text | `export/inert.rs`: fragments are read by structure (elements, attributes with entities decoded, CSS of `<style>` and `style=`); text is ignored; CSS escapes, `image-set()`, `@import`, `expression()` and `url()` other than `url(#…)` are refused. | Rust: harmless code and labels pass, escapes and `image-set` fail. e2e `pages`: CSS and JS code about `url(`, `@import`, `javascript:` keep their colours; a diagram labelled `javascript:` keeps its picture. e2e `corpus`: no diagram or formula of the Mermaid and KaTeX READMEs falls back to source. |
| **F5** the PDF title was "MDEdit" | With F2: `document.title` is the export's title while the overlay is up. | e2e: the PDF's title is "Feature tour". |
| **F6** re-exports piled up `-1` copies | A file in `<name>_files` with the same bytes is reused (and not rewritten); a file with other bytes is never overwritten. | Rust `free_in`; e2e `images`: a second export reuses `in.png` and `out.png`; a foreign `in.png` stays and the copy becomes `in-1.png`. |
| **F7** `pPr` children out of schema order | `ppr` writes pStyle, keepNext, numPr, pBdr, spacing, ind, jc in that order. | Rust `check::schema_order` over the unit documents and every C1 / C5 DOCX (`pPr` and `rPr`). |
| **F8** network links live in exports | `\\host\…` and `//host/…` targets are not links in HTML or DOCX (the text stays). Choice: drop the link (GitHub would keep `//host` as a protocol-relative link; from a local file that is SMB). | Rust (with F1); e2e `word`. |
| **F9** an export could replace the open document | `export_dialog` refuses a file that is open in any MDEdit window ("… is open in MDEdit. Choose another file name …"). | e2e `menus`: an export over the open file is refused, the file unchanged. |
| **F10** 23 files turned CRLF | They are LF again (`23cee99`, no other change); `mdedit/.gitattributes` has `* text=auto eol=lf` before the exact-byte rules. Cause: the edit scripts wrote in text mode; they now keep line endings. | `git ls-files --eol`: no `i/crlf` in `mdedit/` outside the corpus. |
| **F11** DOCX nits | Page Setup's header (title) and footer ("n / N" with PAGE and NUMPAGES fields) are written; nested ordered lists use decimal, lower-roman, lower-alpha by ordered depth (GitHub); two code blocks in a row are separated by a thin empty line; an HTML block keeps its text and pictures in order; line breaks in alt text are `&#10;`. HTML: `lang` only from the front matter's `lang`. | Rust `header_footer_numbering_code_blocks_html_blocks_alt_text`. |
| **F12** the e2e print path took any printer name | Only "Microsoft Print to PDF" and "Microsoft XPS Document Writer"; an empty or other name is refused before WebView2 sees it. | Rust `the_test_print_path_takes_only_printers_that_write_files` (deliberately not exercised end to end with a bad name, so a defect could never reach the physical printer). |
| **F13** the user's name in evidence | `e2e/pdfclean.py` removes Author, Creator, Keywords, Subject and XMP and rewrites the file; every print in the suite is cleaned at once; the committed `feature-tour.printed.pdf` is clean and no committed file holds the name. **Not done:** the name stays in the git history of that file's earlier versions (`5068f26`, `74f5976`); removing it needs a history rewrite, which is the user's call. | The evidence files read back with an empty Author. |
| **F14** a 2.5 MiB PDF left the window unresponsive | Measured (2,550,236 bytes, 18,000 sections, raw view): HTML 9.4 s; PDF 204 s for 6,001 pages, of which render jobs 5.5 s, overlay layout 13 s and **`PrintToPdf` 182 s**. The cause is the engine printing thousands of pages, not MDEdit's code; nothing hung (the reviewer's run was stopped after 8 minutes). Now: the render jobs run in batches of 20 that yield to the event loop, with a progress bar and **Cancel**; before an overlay of more than about 500 pages the user is asked ("This document will print to about N pages … Continue?"; the estimate was 6,100 for 6,001); e2e builds record each step's time. The print step itself cannot be stopped once WebView2 runs it. | Measured with a scratch script on the e2e build (the numbers above; 548 KB takes 18 s). Not an automatic test: too heavy for the suite on this PC. |

Report correction: §0 said the print dialog showed Page Setup's header and footer; it showed the
browser's header where Page Setup's was off (corrected in §0, fixed by F2).

Gates after the fixes:

| Gate | Result |
|---|---|
| Runner | 409 of 409; must 0/828, should 0/180 (after `658285b`) |
| `cargo test --workspace` | all pass (export unit tests 19; the corpus test now also checks schema order and link targets) |
| `npm test` | 104 of 104; `npm run check` clean |
| `node e2e/build.mjs`, `node e2e/run8.mjs --evidence 6-milestones/evidence/M8` (MDEDIT_E2E_WORD=1) | **98 of 98** (was 86) |
| `node e2e/run7.mjs` (cmark-gfm) | 105 of 105 |
| Older suites, release build, fuzz | left to the coordinator |

Left open: F13's git history; F14's print step cannot be cancelled (engine); a formula wider than
the text runs into the margin (not scaled); the DOCX is checked only in Word 2007.
