// Pictures for DOCX (ARCHITECTURE §10.4; EX-3, D-18): formulas, diagrams and images Word does not
// show, drawn to a canvas at twice their display size and returned as PNG with that display size in
// CSS pixels.
//
// - A diagram is Mermaid's SVG (HTML labels off, so only SVG text) loaded as an image from a `data:`
//   URL. A canvas is not tainted by such an image (Chromium), so `toDataURL` works.
// - A formula is KaTeX's HTML, measured in the page, then wrapped in an SVG `foreignObject` with
//   KaTeX's style sheet and its fonts inlined as `data:` URLs (an SVG image cannot load anything).
// - An image is drawn from its bytes, which Rust sends as a `data:` URL.
// A picture that cannot be made is left out: Rust writes the formula's source instead.

import type { Job } from "./jobs.ts";
import { texToString } from "./katex.ts";
import { renderDiagram } from "./mermaid.ts";

export type Picture = { png: string; width: number; height: number };

const SCALE = 2;
const MAX_SIDE = 8000;

let katexCss: Promise<string> | null = null;

/** KaTeX's style sheet with its WOFF2 fonts as `data:` URLs. */
function inlineKatexCss(): Promise<string> {
  return (katexCss ??= (async () => {
    const css = (await import("katex/dist/katex.min.css?raw")).default as string;
    const fonts = import.meta.glob("/node_modules/katex/dist/fonts/*.woff2", { query: "?inline", import: "default" });
    const urls = new Map<string, string>();
    for (const [path, load] of Object.entries(fonts)) urls.set(path.split("/").pop()!, (await load()) as string);
    return css.replace(/src:url\(fonts\/([^)]+?\.woff2)\)[^;}]*/g, (_m, name: string) => (urls.has(name) ? `src:url(${urls.get(name)}) format("woff2")` : _m));
  })());
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("the picture did not load"));
    img.src = url;
  });
}

/** Draws `img` at `width` × `height` CSS pixels, twice as many device pixels; PNG as a data URL. */
function draw(img: HTMLImageElement, width: number, height: number, background: string | null): Picture | null {
  const scale = Math.min(SCALE, MAX_SIDE / Math.max(width, height, 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  // Throws a SecurityError if the canvas was tainted.
  return { png: canvas.toDataURL("image/png"), width, height };
}

async function formula(tex: string, display: boolean): Promise<Picture | null> {
  const html = await texToString(tex, display);
  // Measured in the page, with the page's KaTeX fonts, off screen.
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position:fixed;left:-100000px;top:0;display:inline-block;white-space:nowrap;font-size:16px;line-height:1.5;color:#1f2328;padding:1px 2px;";
  box.innerHTML = html;
  for (const d of box.querySelectorAll<HTMLElement>(".katex-display")) d.style.margin = "0";
  document.body.append(box);
  try {
    await document.fonts.ready;
    const r = box.getBoundingClientRect();
    const width = Math.ceil(r.width);
    const height = Math.ceil(r.height);
    if (!width || !height) return null;
    const css = await inlineKatexCss();
    const copy = box.cloneNode(true) as HTMLElement;
    copy.style.position = "static";
    copy.style.left = "0";
    const xhtml = new XMLSerializer().serializeToString(copy);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${css.replace(/</g, "\\3c ")}</style>${xhtml}</div></foreignObject></svg>`;
    const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    return draw(img, width, height, null);
  } finally {
    box.remove();
  }
}

async function diagram(src: string): Promise<Picture | null> {
  const r = await renderDiagram(src, false);
  if (!("svg" in r)) return null;
  const doc = new DOMParser().parseFromString(r.svg, "image/svg+xml");
  const svg = doc.documentElement;
  const vb = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  let width = vb.length === 4 && vb[2] > 0 ? vb[2] : Number.parseFloat(svg.getAttribute("width") ?? "") || 600;
  let height = vb.length === 4 && vb[3] > 0 ? vb[3] : Number.parseFloat(svg.getAttribute("height") ?? "") || 400;
  // Mermaid caps the width with `max-width` in its style; that is the display size.
  const max = /max-width:\s*([\d.]+)px/.exec(svg.getAttribute("style") ?? "");
  if (max && Number(max[1]) < width) {
    height = (height * Number(max[1])) / width;
    width = Number(max[1]);
  }
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.removeAttribute("style");
  const text = new XMLSerializer().serializeToString(svg);
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`);
  return draw(img, Math.ceil(width), Math.ceil(height), "#ffffff");
}

async function image(url: string): Promise<Picture | null> {
  if (!url.startsWith("data:image/")) return null;
  const img = await loadImage(url);
  const width = img.naturalWidth || 300;
  const height = img.naturalHeight || 150;
  return draw(img, width, height, null);
}

export async function rasterize(job: Job): Promise<Picture | null> {
  switch (job.kind) {
    case "math":
      return formula(job.src, !!job.display);
    case "diagram":
      return diagram(job.src);
    case "image":
      return image(job.src);
    default:
      return null;
  }
}
