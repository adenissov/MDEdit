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
