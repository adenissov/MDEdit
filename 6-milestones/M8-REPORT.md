# Milestone 8 report — export and print

Date: 2026-11-14. Base: commit 3fbad17. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 8:
render jobs, HTML, print overlay, PDF, print dialog, Page Setup, DOCX with rasterized math and
diagrams; the print spike (risk 10) first. **Ends with:** the feature document exported to all three
formats and printed.

**Status: in progress** (this file is kept current as the work goes on).

## 0. Print spike (risk 10), first

Done on the e2e build before the rest was built on it (a throwaway script in the scratch folder; the
same checks are now in `e2e/export.mjs`). A 7-page document with a formula, a diagram, code, a task
list and 40 paragraphs:

| Assumption (ARCHITECTURE §15, risk 10) | Result |
|---|---|
| `PrintToPdf` on the main webview with a print-only overlay gives correct pages | **Yes.** 7 pages; nothing of the window chrome; no clipped text. |
| `@page` size and margins are honoured | **Yes** with the same values passed to `PrintToPdf`'s settings: A4 portrait 595 × 842 pt, Letter landscape 792 × 612 pt, 10 and 20 mm margins. |
| CSS page-margin boxes reach the PDF (header title, page numbers) | **Yes** (`@top-center`, `@bottom-center` with `counter(page) " / " counter(pages)`). The fallback (WebView2's own header and footer with the date) is not needed. |
| Long overlays print reliably | Yes (7 pages here; 13 pages for a C5 document in the suite). |
| The zoom factor does not affect print output | **Yes**: at 200 % zoom the PDF has the same pages and line positions as at 100 %. |
| Dark theme | The overlay is light (GitHub's light sheet scoped to `#print-root`, `color-scheme: light`): white pages in the dark theme. |
| Edge's print preview (`ShowPrintUI`, browser kind) shows the overlay | **Yes**: light, unzoomed, with the header and footer of Page Setup, the right sheet count (picture: `evidence/M8/print-dialog.png`). Background graphics are off by default in that dialog, so the overlay asks for exact colours (`print-color-adjust: exact`). |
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

## 4. Tests added

- **Rust, `mdedit-core`:** `export::sanitize` (the shared vectors on `ammonia`; inline HTML pairs; the inert-fragment check), `export::html` (GitHub structure of every construct; jobs shared and filled, a non-inert result refused; footnotes in reference order with back links; raw HTML sanitized and images rewritten; placeholders; unique anchors), `export::docx` (every Word equivalent of EX-3 in the XML; landscape; task lists), `export::assets` (image sizes and kinds, a document's image sources, the ZIP), and `tests/export_corpus.rs`: all 652 C1 examples and 28 C5 documents go through the HTML body and the DOCX writer; every DOCX part is well-formed XML and no HTML holds a script, frame or `javascript:` link.
- **Rust, app:** Page Setup validation and clamping; relative URLs and free names of copied images; protocol URLs as the view writes them.
- **Vitest `ui/src/export.test.ts` (5):** the print style from Page Setup (paper, orientation, margins, margin boxes, title escaping), light and overlay-only; the overlay's sanitizer keeps KaTeX and SVG and removes what could run; code colours as `pl-*` spans around escaped text.
- **End to end: `e2e/run8.mjs` with `e2e/export.mjs`** (sections `formats`, `word`, `sequences`, `menus`, `sanitize`, `images`, `corpus`); helpers `pdfinfo.py` (PyMuPDF: pages, sizes, text, fonts and whether embedded, images, text outside the page, page colour, page pictures), `zipread.mjs` (DOCX parts), `os-printsave.ps1` (answers "Microsoft Print to PDF"'s Save dialog by message, no input), `os-word.ps1` (optional: Word opens the DOCX hidden and reports what it sees).
- **Milestone 6 suite (`e2e/shell.mjs`):** the keyboard walk now answers the export dialogs with Cancel and replaces Print with a stand-in (it used to check that Ctrl+P did nothing).
