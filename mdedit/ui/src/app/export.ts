// Export and print (ARCHITECTURE §10; EX-1 … EX-4, CMD-11).
//
// Every export starts from the document as a save would write it right now (Rust parses that text;
// milestone 7 review F11), including an open source editor's text, unsaved edits and the raw view.
// The flow: the native Save dialog (the path stays in Rust) → `export_prepare` → the render jobs
// (`render/jobs.ts`) → `export_finish`, which writes HTML and DOCX itself. PDF and print show the
// result in the print overlay of this page — light, unzoomed, only the document — and print it:
// to the chosen PDF file, or through the browser's print dialog.

import DOMPurify from "dompurify";
import githubLight from "github-markdown-css/github-markdown-light.css?raw";
import exportCss from "../render/export.css?raw";
import { renderJobs } from "../render/jobs.ts";
import type { Job, JobResult } from "../render/jobs.ts";
import type { TauriCore } from "../ipc-tauri.ts";
import type { Bars } from "../shell/bars.ts";
import { ask } from "../shell/dialog.ts";
import type { UiSettings } from "../shell/registry.ts";
import { errorText, plain, t } from "../strings/index.ts";
import type { AppEditor } from "./editor.ts";

export type PageSetup = UiSettings["pageSetup"];
export type ExportFormat = "html" | "pdf" | "docx";

const PAPER: Record<PageSetup["size"], [number, number]> = { a4: [210, 297], letter: [215.9, 279.4] };

/** A CSS string literal. */
const cssString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ")}"`;

const BOX = 'font: 9pt "Segoe UI", sans-serif; color: #59636e;';

/**
 * The page-margin boxes. Every box is written, empty where Page Setup shows nothing: the print
 * dialog has the browser's own header and footer (date, title, address) on by default and fills a
 * page margin that has no box of the page's own (milestone 8 review F2).
 */
export function marginBoxes(page: PageSetup, title: string): string {
  const empty = (b: string) => `@${b} { content: ""; }`;
  const top = page.header ? `@top-center { content: ${cssString(title)}; ${BOX} }` : empty("top-center");
  const bottom = page.footer ? `@bottom-center { content: counter(page) " / " counter(pages); ${BOX} }` : empty("bottom-center");
  return [empty("top-left"), top, empty("top-right"), empty("bottom-left"), bottom, empty("bottom-right")].join(" ");
}

/** The print style: the overlay only, light, with Page Setup's paper, margins, header and footer. */
export function printCss(page: PageSetup, title: string): string {
  const [w, h] = PAPER[page.size] ?? PAPER.a4;
  const [top, right, bottom, left] = page.margins;
  const light = (githubLight + "\n" + exportCss).replace(/\.markdown-body/g, "#print-root");
  return `@media screen { #print-root { display: none !important; } }
@media print {
  @page { size: ${page.landscape ? `${h}mm ${w}mm` : `${w}mm ${h}mm`}; margin: ${top}mm ${right}mm ${bottom}mm ${left}mm; ${marginBoxes(page, title)} }
  html, body { height: auto !important; overflow: visible !important; background: #ffffff !important; zoom: 1 !important; }
  body > :not(#print-root) { display: none !important; }
  #print-root { display: block !important; }
}
#print-root { color-scheme: light; background: #ffffff; zoom: 1; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
${light}`;
}

/** The overlay's sanitizer on a window (the page's, or a test DOM's). */
export function makePrintSanitizer(win: Window & typeof globalThis): (html: string) => string {
  const purify = DOMPurify(win);
  // (Task boxes are Rust's own disabled check boxes; the document's inputs were removed by Rust.)
  return (html) => purify.sanitize(html, { FORBID_TAGS: ["foreignObject", "script", "iframe", "object", "embed", "form", "button", "textarea", "select"] }) as string;
}

let printPurify: ((html: string) => string) | null = null;

/** The overlay's HTML, sanitized once more in the page (§10.3 step 2). The document's own HTML was
 *  cleaned by Rust with the view's allow-list; this pass keeps KaTeX's classes and styles and the
 *  diagrams' SVG, and removes anything that could run. */
export function sanitizePrint(html: string): string {
  printPurify ??= makePrintSanitizer(window);
  return printPurify(html);
}

/** The window's title while the overlay is up (the PDF's title, review F5). */
let savedTitle: string | null = null;

/** Opens every `<details>` of the print overlay (only the `open` property is set). */
export function openSections(root: HTMLElement): void {
  for (const d of root.querySelectorAll("details")) d.open = true;
}

/** The open state of each `<details>` the formatted view shows, in document order; null without a view. */
export function screenFolds(viewDom: HTMLElement | null): boolean[] | null {
  return viewDom ? [...viewDom.querySelectorAll("details")].map((d) => d.open) : null;
}

/**
 * PDF and print show each `<details>` as the formatted view shows it: folded stays folded, open
 * stays open (the user's decision, 2026-11-25). The view and the export pair the tags the same way,
 * so the n-th `<details>` of each is the same one. When they count differently, or no view state is
 * known, every one is printed open, so no text is left out silently. Answers whether the view's
 * state was used. Only the `open` property is set; the HTML export keeps the file's own state.
 */
export function applyFolds(root: HTMLElement, folds: boolean[] | null): boolean {
  const all = [...root.querySelectorAll("details")];
  if (!folds || folds.length !== all.length) {
    openSections(root);
    return false;
  }
  all.forEach((d, i) => (d.open = folds[i]));
  return true;
}

/** Puts `body` into the print overlay; resolves when its fonts and images are ready (5 s at most). */
export async function showOverlay(body: string, page: PageSetup, title: string, folds: boolean[] | null = null): Promise<HTMLElement> {
  removeOverlay();
  const style = document.createElement("style");
  style.id = "print-style";
  style.textContent = printCss(page, title);
  const root = document.createElement("div");
  root.id = "print-root";
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = sanitizePrint(body);
  applyFolds(root, folds);
  document.head.append(style);
  document.body.append(root);
  // WebView2 writes the page's title into the PDF, and the print dialog would show it.
  savedTitle = document.title;
  document.title = title;
  const images = [...root.querySelectorAll("img")].map((img) =>
    img.decode().catch(() => {
      const ph = document.createElement("span");
      ph.className = "mdedit-image-placeholder";
      ph.textContent = img.alt || "image";
      img.replaceWith(ph);
    }),
  );
  await Promise.race([Promise.all([document.fonts.ready, ...images]), new Promise((r) => setTimeout(r, 5000))]);
  fitWideFormulas(root, page);
  return root;
}

/**
 * A display formula wider than the page's text is scaled down to fit (milestone 10; milestone 8 left it
 * running into the margin). Measured on the overlay laid out off screen at the width of the printed
 * text; the scale stays for printing. Below 40 % a formula would be unreadable: it is left at 40 % and
 * runs into the margin. Returns how many formulas were scaled.
 */
export function fitWideFormulas(root: HTMLElement, page: PageSetup): number {
  const [w, h] = PAPER[page.size] ?? PAPER.a4;
  const text = (page.landscape ? h : w) - page.margins[1] - page.margins[3];
  const saved = root.getAttribute("style") ?? "";
  root.style.cssText = `display: block !important; position: absolute; left: -100000px; top: 0; visibility: hidden; width: ${text}mm; padding: 0; box-sizing: border-box;`;
  let n = 0;
  for (const m of root.querySelectorAll<HTMLElement>(".math-display")) {
    const inner = m.firstElementChild as HTMLElement | null;
    if (!inner || m.clientWidth === 0) continue;
    const need = m.scrollWidth;
    if (need > m.clientWidth + 1) {
      inner.style.zoom = String(Math.max(0.4, Math.floor((m.clientWidth / need) * 1000) / 1000));
      n++;
    }
  }
  root.style.cssText = saved;
  return n;
}

export function removeOverlay(): void {
  document.getElementById("print-root")?.remove();
  document.getElementById("print-style")?.remove();
  if (savedTitle !== null) {
    document.title = savedTitle;
    savedTitle = null;
  }
}

/** About this many characters of the overlay's HTML make one printed A4 page (measured: 2.1 MB of
 *  HTML gave 1,334 pages; review F14). */
const CHARS_PER_PAGE = 1_600;
/** A print of more pages than this is asked about first: it takes about 10 ms a page, during which
 *  the window does not respond (measured: 1,334 pages in 13 s, plus 3 s to lay the overlay out). */
export const LARGE_PRINT = 500 * CHARS_PER_PAGE;

type Prepared = { id: string; jobs: Job[]; raster: boolean; title: string };
type Finished =
  | { status: "exported"; name: string; copied?: number; folder?: string | null; placeholders: number; outside?: number }
  | { status: "ready"; body: string; title: string; placeholders: number; outside?: number };

/** What the bar adds after an export: images not included, images outside the document's folder
 *  left out (SP-1), files copied. */
export function exportNotes(r: Finished): string {
  return [
    r.placeholders ? t("export.placeholders", { count: r.placeholders }) : "",
    r.outside ? t("export.outside", { count: r.outside }) : "",
    r.status === "exported" && r.copied ? t("export.copied", { count: r.copied, folder: r.folder ?? "" }) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The user cancelled an export while it ran. */
class Cancelled extends Error {}

export class Exporter {
  /** End-to-end builds: what the last export or print did, and how long its steps took (ms). */
  last: { format: string; status: string; detail?: string; ms?: Record<string, number> } | null = null;
  /** End-to-end builds: a PDF with the browser's own header and footer on, as the print dialog has
   *  them by default (review F2); ignored by the shipped application. */
  e2eBrowserHeaderFooter = false;

  constructor(
    private readonly editor: AppEditor,
    private readonly core: TauriCore,
    private readonly bars: Bars,
    private readonly page: () => PageSetup,
  ) {
    // The overlay goes when printing ends (§10.3 step 5).
    window.addEventListener("afterprint", () => {
      if (!this.printing) removeOverlay();
    });
  }

  private printing = false;
  /** One export or print at a time (a second one while the first runs does nothing). */
  private running = false;
  private cancelled = false;
  private ms: Record<string, number> = {};

  private async once(f: () => Promise<boolean>): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    this.cancelled = false;
    this.ms = {};
    try {
      return await f();
    } finally {
      this.running = false;
    }
  }

  private async timed<T>(step: string, f: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    try {
      return await f();
    } finally {
      this.ms[step] = Math.round(performance.now() - t0);
    }
  }

  /** The progress bar, with Cancel while the page renders (review F14). */
  private progress(name: string, done?: number, total?: number): void {
    const text = done !== undefined && total ? t("export.progress", { name, done, total }) : t("export.working", { name });
    this.bars.show("export", text, [{ key: "button.cancel", run: () => { this.cancelled = true; } }]);
  }

  /** The document as Rust exports it, with the page's fragments rendered. */
  private async prepare(format: ExportFormat | "print", name: string, target?: string): Promise<Finished> {
    const c = this.editor.controller;
    await this.editor.idle();
    const p = (await this.timed("prepare", () => this.core.exportPrepare(c.snapshot(), format, target))) as Prepared;
    const results: JobResult[] = await this.timed("render", () =>
      renderJobs(p.jobs, p.raster, {
        progress: (done, total) => this.progress(name, done, total),
        cancelled: () => this.cancelled,
      }),
    );
    if (this.cancelled) throw new Cancelled();
    return this.timed("finish", () => this.core.exportFinish(p.id, results) as Promise<Finished>);
  }

  /** A print of thousands of pages takes minutes and cannot be stopped once it runs: asked first. */
  private async confirmLarge(body: string): Promise<boolean> {
    if (body.length < LARGE_PRINT) return true;
    const a = await ask({
      title: plain("export.large.title"),
      text: t("export.large.text", { pages: Math.max(100, Math.round(body.length / CHARS_PER_PAGE / 100) * 100) }),
      buttons: [{ id: "go", key: "button.continue" }, { id: "cancel", key: "button.cancel", primary: true }],
      cancel: "cancel",
    });
    return a === "go";
  }

  /** File > Export > HTML / PDF / DOCX. */
  exportAs(format: ExportFormat): Promise<boolean> {
    return this.once(() => this.exportNow(format));
  }

  private async exportNow(format: ExportFormat): Promise<boolean> {
    let choice;
    try {
      choice = await this.core.exportDialog(format);
    } catch (e) {
      this.bars.show("export", errorText(e), [], "warning");
      this.last = { format, status: "refused", detail: errorText(e) };
      return false;
    }
    if (!choice) return false;
    const name = choice.name ?? "";
    this.progress(name);
    try {
      const r = await this.prepare(format, name, choice.target);
      if (r.status === "ready") {
        if (!(await this.confirmLarge(r.body))) throw new Cancelled();
        this.bars.show("export", t("export.printing", { name }));
        await this.timed("overlay", () => showOverlay(r.body, this.page(), r.title, screenFolds(this.editor.pmView?.dom ?? null)));
        this.printing = true;
        try {
          await this.timed("print", () => this.core.printRun("pdf", choice.target, this.e2eBrowserHeaderFooter));
        } finally {
          this.printing = false;
          removeOverlay();
        }
      }
      const notes = exportNotes(r);
      this.bars.show("export", t(`export.done.${format}`, { name }) + (notes ? ` ${notes}` : ""));
      this.last = { format, status: "done", detail: notes, ms: this.ms };
      return true;
    } catch (e) {
      removeOverlay();
      if (e instanceof Cancelled) {
        this.bars.show("export", t("export.cancelled", { name }));
        this.last = { format, status: "cancelled", ms: this.ms };
        return false;
      }
      this.bars.show("export", t("export.failed", { detail: errorText(e) }), [], "warning");
      this.last = { format, status: "failed", detail: errorText(e), ms: this.ms };
      return false;
    }
  }

  /** File > Print (Ctrl+P): the overlay, then the browser's print dialog with its preview (EX-4). */
  print(): Promise<boolean> {
    return this.once(() => this.printNow());
  }

  private async printNow(): Promise<boolean> {
    const name = plain("export.print.name");
    try {
      const r = await this.prepare("print", name);
      if (r.status !== "ready") return false;
      if (!(await this.confirmLarge(r.body))) throw new Cancelled();
      this.bars.hide("export");
      await this.timed("overlay", () => showOverlay(r.body, this.page(), r.title, screenFolds(this.editor.pmView?.dom ?? null)));
      const shown = await this.core.printRun("dialog");
      // A print to a named printer (end-to-end builds) is finished; the dialog removes the overlay
      // on `afterprint`.
      if (shown.status === "printed") removeOverlay();
      this.last = { format: "print", status: shown.status, ms: this.ms };
      return true;
    } catch (e) {
      removeOverlay();
      if (e instanceof Cancelled) {
        this.bars.hide("export");
        this.last = { format: "print", status: "cancelled", ms: this.ms };
        return false;
      }
      this.bars.show("export", t("print.failed", { detail: errorText(e) }), [], "warning");
      this.last = { format: "print", status: "failed", detail: errorText(e), ms: this.ms };
      return false;
    }
  }
}
