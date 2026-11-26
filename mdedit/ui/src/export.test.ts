// Export and print on the page side (ARCHITECTURE §10): the print style from Page Setup, the
// overlay's sanitizer, code colours for exports.

import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { makePrintSanitizer, printCss } from "./app/export";
import { codeHtml, ownIds } from "./render/jobs";

const page = { size: "a4" as const, landscape: false, margins: [20, 15, 25, 10] as [number, number, number, number], header: true, footer: true };

describe("print style (§10.3)", () => {
  it("takes paper, orientation, margins, header and footer from Page Setup", () => {
    const css = printCss(page, 'My "doc" \\ end');
    expect(css).toContain("size: 210mm 297mm");
    expect(css).toContain("margin: 20mm 15mm 25mm 10mm");
    expect(css).toContain('@top-center { content: "My \\"doc\\" \\\\ end"');
    expect(css).toContain('@bottom-center { content: counter(page) " / " counter(pages)');
    const land = printCss({ ...page, size: "letter", landscape: true, header: false, footer: false }, "t");
    expect(land).toContain("size: 279.4mm 215.9mm");
    // Review F2: with the header or footer off, the margins still hold boxes of the page's own (empty),
    // so the print dialog's browser header and footer (date, title, address) stay out.
    for (const b of ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"]) expect(land).toContain('@' + b + ' { content: ""; }');
    expect(land).not.toContain("counter(page)");
  });

  it("does not cut off wide tables, code or formulas (review F3)", () => {
    const css = printCss(page, "t");
    expect(css).toMatch(/#print-root table \{ display: table !important;[^}]*overflow: visible !important;/);
    expect(css).toMatch(/#print-root pre, #print-root \.highlight pre \{ overflow: visible !important; white-space: pre-wrap !important;/);
    expect(css).toContain("#print-root .math-display { overflow: visible !important; }");
  });

  it("is light and shows only the overlay when printing", () => {
    const css = printCss(page, "t");
    expect(css).toContain("body > :not(#print-root) { display: none !important; }");
    expect(css).toContain("@media screen { #print-root { display: none !important; } }");
    expect(css).toContain("color-scheme: light");
    // GitHub's light sheet, scoped to the overlay instead of `.markdown-body` (so the dark one never applies).
    expect(css).not.toContain(".markdown-body");
    expect(css).toMatch(/#print-root\s*\{\s*color-scheme:\s*light;/);
    expect(css).toContain("#print-root .pl-k");
  });
});

describe("the overlay's sanitizer (§10.3 step 2)", () => {
  const win = new JSDOM("").window as unknown as Window & typeof globalThis;
  const clean = makePrintSanitizer(win);
  it("keeps KaTeX's classes and styles, the diagrams' SVG and the task boxes", () => {
    const out = clean('<span class="katex"><span style="height:1em">x</span></span><svg id="d"><style>#d .n{fill:red}</style><path d="M0 0"/></svg><input type="checkbox" disabled checked>');
    expect(out).toContain('class="katex"');
    expect(out).toContain('style="height:1em"');
    expect(out).toContain("<svg");
    expect(out).toContain("<path");
    expect(out).toContain('type="checkbox"');
  });
  it("removes what could run", () => {
    const out = clean('<svg onload="x()"><foreignObject><img src=x onerror=y()></foreignObject></svg><script>z()</script><iframe src="https://x"></iframe><a href="javascript:q()">a</a>');
    for (const bad of ["onload", "foreignObject", "onerror", "<script", "<iframe", "javascript:"]) expect(out).not.toContain(bad);
  });
});

describe("diagrams in exports", () => {
  it("get ids of their own, so their markers do not point at the view's copy", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" id="mdedit-diagram-3" class="flowchart"><style>#mdedit-diagram-3 .node{fill:red}</style><marker id="mdedit-diagram-3_pointEnd"/><path marker-end="url(#mdedit-diagram-3_pointEnd)"/></svg>';
    const out = ownIds(svg);
    expect(out).not.toContain("mdedit-diagram-3");
    const id = /id="([^"]+)"/.exec(out)![1];
    expect(out).toContain(`#${id} .node`);
    expect(out).toContain(`url(#${id}_pointEnd)`);
    expect(ownIds(svg)).not.toContain(`id="${id}"`);
  });
});

describe("code colours for exports", () => {
  it("are GitHub's pl- classes around escaped text", async () => {
    const html = await codeHtml('fn main() { let s = "<b>"; }', "rust");
    expect(html).toContain('<span class="pl-k">fn</span>');
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain("<b>");
    expect(await codeHtml("x", "no-such-language")).toBeNull();
  });
});

describe("PDF and print open every <details> section (BUG-008, the user's decision B)", () => {
  it("sets open on each <details>, nested ones too, and nothing else", async () => {
    const { openSections } = await import("./app/export");
    const dom = new JSDOM("<div id=r><details><summary>A</summary><p>x</p><details><summary>B</summary>y</details></details><details open><summary>C</summary>z</details><p>after</p></div>");
    const root = dom.window.document.getElementById("r") as HTMLElement;
    openSections(root);
    const all = [...root.querySelectorAll("details")];
    expect(all.length).toBe(3);
    expect(all.every((d) => d.open)).toBe(true);
    expect(root.querySelector("p:last-child")?.outerHTML).toBe("<p>after</p>");
  });
});

describe("PDF and print show each <details> as the formatted view shows it (the user's decision, 2026-11-25)", () => {
  const view = '<div class=ProseMirror><details open><summary>A</summary></details><p>x</p><details><summary>B</summary><details open><summary>C</summary></details></details></div>';
  const print = "<div id=r><details><summary>A</summary><p>x</p></details><details open><summary>B</summary><details><summary>C</summary></details></details></div>";

  it("reads the open state of each <details> in the view, in order", async () => {
    const { screenFolds } = await import("./app/export");
    const dom = new JSDOM(view);
    expect(screenFolds(dom.window.document.querySelector(".ProseMirror") as HTMLElement)).toEqual([true, false, true]);
    expect(screenFolds(null)).toBeNull();
  });

  it("gives each printed <details> the view's state: folded stays folded, open stays open", async () => {
    const { applyFolds } = await import("./app/export");
    const dom = new JSDOM(print);
    const root = dom.window.document.getElementById("r") as HTMLElement;
    expect(applyFolds(root, [true, false, true])).toBe(true);
    expect([...root.querySelectorAll("details")].map((d) => d.open)).toEqual([true, false, true]);
  });

  it("opens them all when the view and the print do not count the same <details> (no text lost silently), or no view is known", async () => {
    const { applyFolds } = await import("./app/export");
    for (const folds of [[false, false], null]) {
      const dom = new JSDOM(print);
      const root = dom.window.document.getElementById("r") as HTMLElement;
      expect(applyFolds(root, folds)).toBe(false);
      expect([...root.querySelectorAll("details")].every((d) => d.open)).toBe(true);
    }
  });
});
