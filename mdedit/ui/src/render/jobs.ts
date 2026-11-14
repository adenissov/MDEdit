// Render jobs of an export (ARCHITECTURE §10.1): the fragments Rust cannot make, made by the same
// libraries as the view so exports look like it (KaTeX with `trust: false`; Mermaid in strict mode
// with HTML labels off, light theme; the view's code colours).
//
// - HTML, PDF and print get HTML: KaTeX's HTML with MathML, the diagram's SVG, code as `pl-*` spans.
// - DOCX gets PNG pictures at twice the display size (`raster.ts`), with that display size in CSS
//   pixels: formulas, diagrams, and images Word does not show (SVG, WebP …) from their bytes.

import { highlight, loadLanguage } from "./highlight.ts";
import { texToString } from "./katex.ts";
import { renderDiagram } from "./mermaid.ts";

export type Job = { id: number; kind: "math" | "diagram" | "code" | "image"; src: string; display?: boolean; lang?: string };
export type JobResult = { id: number; html?: string; png?: string; width?: number; height?: number };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Code in its language's colours (GitHub's `pl-*` classes), escaped. */
export async function codeHtml(text: string, lang: string): Promise<string | null> {
  const language = await loadLanguage(lang);
  if (!language) return null;
  let out = "";
  let at = 0;
  for (const t of highlight(text, language)) {
    if (t.from < at) continue;
    out += esc(text.slice(at, t.from)) + `<span class="${t.cls}">${esc(text.slice(t.from, t.to))}</span>`;
    at = t.to;
  }
  return out + esc(text.slice(at));
}

let exportSeq = 0;

/**
 * The diagram's SVG with ids of its own. Mermaid's SVG names its markers and style by its id, and
 * the view's copy of the same diagram (cached) has the same id: in the print overlay `url(#…)` would
 * find the hidden copy in the window first and the arrowheads would vanish (milestone 8).
 */
export function ownIds(svg: string): string {
  const id = /^<svg[^>]*\sid="([^"]+)"/.exec(svg)?.[1];
  return id ? svg.split(id).join(`mdedit-export-${++exportSeq}`) : svg;
}

async function html(job: Job): Promise<string | null> {
  switch (job.kind) {
    case "math":
      return texToString(job.src, !!job.display);
    case "diagram": {
      const r = await renderDiagram(job.src, false);
      return "svg" in r ? ownIds(r.svg) : null;
    }
    case "code":
      return codeHtml(job.src, job.lang ?? "");
    default:
      return null;
  }
}

/** Progress and cancelling of a long export (milestone 8 review F14). */
export type JobControl = { progress?: (done: number, total: number) => void; cancelled?: () => boolean };

/** Every so many jobs the page yields to its event loop: the window stays responsive, the progress
 *  bar is drawn and its Cancel button can be pressed. */
const BATCH = 20;

const yieldNow = () => new Promise((r) => setTimeout(r, 0));

/** Renders every job; a job that fails is left out (Rust then writes its source). Stops early when
 *  cancelled. */
export async function renderJobs(jobs: Job[], raster: boolean, control: JobControl = {}): Promise<JobResult[]> {
  const out: JobResult[] = [];
  const step = async (i: number) => {
    if (i % BATCH === 0 && i > 0) {
      control.progress?.(i, jobs.length);
      await yieldNow();
    }
    return control.cancelled?.() ?? false;
  };
  if (raster) {
    const { rasterize } = await import("./raster.ts");
    for (const [i, job] of jobs.entries()) {
      if (await step(i)) return out;
      try {
        const pic = await rasterize(job);
        if (pic) out.push({ id: job.id, ...pic });
      } catch (e) {
        console.error("export: a picture was not rendered", e);
      }
    }
    return out;
  }
  for (const [i, job] of jobs.entries()) {
    if (await step(i)) return out;
    try {
      const h = await html(job);
      if (h !== null) out.push({ id: job.id, html: h });
    } catch (e) {
      console.error("export: a fragment was not rendered", e);
    }
  }
  return out;
}
