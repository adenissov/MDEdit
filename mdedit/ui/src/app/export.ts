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
import type { UiSettings } from "../shell/registry.ts";
import { errorText, t } from "../strings/index.ts";
import type { AppEditor } from "./editor.ts";

export type PageSetup = UiSettings["pageSetup"];
export type ExportFormat = "html" | "pdf" | "docx";

const PAPER: Record<PageSetup["size"], [number, number]> = { a4: [210, 297], letter: [215.9, 279.4] };

/** A CSS string literal. */
const cssString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ")}"`;

/** The print style: the overlay only, light, with Page Setup's paper, margins, header and footer. */
export function printCss(page: PageSetup, title: string): string {
  const [w, h] = PAPER[page.size] ?? PAPER.a4;
  const [top, right, bottom, left] = page.margins;
  const boxes = [page.header ? `@top-center { content: ${cssString(title)}; font: 9pt "Segoe UI", sans-serif; color: #59636e; }` : "", page.footer ? `@bottom-center { content: counter(page) " / " counter(pages); font: 9pt "Segoe UI", sans-serif; color: #59636e; }` : ""].join(" ");
  const light = (githubLight + "\n" + exportCss).replace(/\.markdown-body/g, "#print-root");
  return `@media screen { #print-root { display: none !important; } }
@media print {
  @page { size: ${page.landscape ? `${h}mm ${w}mm` : `${w}mm ${h}mm`}; margin: ${top}mm ${right}mm ${bottom}mm ${left}mm; ${boxes} }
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

/** Puts `body` into the print overlay; resolves when its fonts and images are ready (5 s at most). */
export async function showOverlay(body: string, page: PageSetup, title: string): Promise<HTMLElement> {
  document.getElementById("print-root")?.remove();
  document.getElementById("print-style")?.remove();
  const style = document.createElement("style");
  style.id = "print-style";
  style.textContent = printCss(page, title);
  const root = document.createElement("div");
  root.id = "print-root";
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = sanitizePrint(body);
  document.head.append(style);
  document.body.append(root);
  const images = [...root.querySelectorAll("img")].map((img) =>
    img.decode().catch(() => {
      const ph = document.createElement("span");
      ph.className = "mdedit-image-placeholder";
      ph.textContent = img.alt || "image";
      img.replaceWith(ph);
    }),
  );
  await Promise.race([Promise.all([document.fonts.ready, ...images]), new Promise((r) => setTimeout(r, 5000))]);
  return root;
}

export function removeOverlay(): void {
  document.getElementById("print-root")?.remove();
  document.getElementById("print-style")?.remove();
}

type Prepared = { id: string; jobs: Job[]; raster: boolean; title: string };
type Finished = { status: "exported"; name: string; copied?: number; folder?: string | null; placeholders: number } | { status: "ready"; body: string; title: string; placeholders: number };

export class Exporter {
  /** End-to-end builds: what the last export or print did. */
  last: { format: string; status: string; detail?: string } | null = null;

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

  private async once(f: () => Promise<boolean>): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      return await f();
    } finally {
      this.running = false;
    }
  }

  /** The document as Rust exports it, with the page's fragments rendered. */
  private async prepare(format: ExportFormat | "print", target?: string): Promise<Finished> {
    const c = this.editor.controller;
    await this.editor.idle();
    const p = await this.core.exportPrepare(c.snapshot(), format, target);
    const results: JobResult[] = await renderJobs((p as Prepared).jobs, (p as Prepared).raster);
    return this.core.exportFinish((p as Prepared).id, results) as Promise<Finished>;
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
      return false;
    }
    if (!choice) return false;
    this.bars.show("export", t("export.working", { name: choice.name ?? "" }));
    try {
      const r = await this.prepare(format, choice.target);
      if (r.status === "ready") {
        await showOverlay(r.body, this.page(), r.title);
        this.printing = true;
        try {
          await this.core.printRun("pdf", choice.target);
        } finally {
          this.printing = false;
          removeOverlay();
        }
      }
      const notes = [r.placeholders ? t("export.placeholders", { count: r.placeholders }) : "", r.status === "exported" && r.copied ? t("export.copied", { count: r.copied, folder: r.folder ?? "" }) : ""].filter(Boolean).join(" ");
      this.bars.show("export", t(`export.done.${format}`, { name: choice.name ?? "" }) + (notes ? ` ${notes}` : ""));
      this.last = { format, status: "done", detail: notes };
      return true;
    } catch (e) {
      removeOverlay();
      this.bars.show("export", t("export.failed", { detail: errorText(e) }), [], "warning");
      this.last = { format, status: "failed", detail: errorText(e) };
      return false;
    }
  }

  /** File > Print (Ctrl+P): the overlay, then the browser's print dialog with its preview (EX-4). */
  print(): Promise<boolean> {
    return this.once(() => this.printNow());
  }

  private async printNow(): Promise<boolean> {
    try {
      const r = await this.prepare("print");
      if (r.status !== "ready") return false;
      await showOverlay(r.body, this.page(), r.title);
      const shown = await this.core.printRun("dialog");
      // A print to a named printer (end-to-end builds) is finished; the dialog removes the overlay
      // on `afterprint`.
      if (shown.status === "printed") removeOverlay();
      this.last = { format: "print", status: shown.status };
      return true;
    } catch (e) {
      removeOverlay();
      this.bars.show("export", t("print.failed", { detail: errorText(e) }), [], "warning");
      this.last = { format: "print", status: "failed", detail: errorText(e) };
      return false;
    }
  }
}
