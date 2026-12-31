// The view's HTML sanitizer against the shared attack vectors (ARCHITECTURE §9.3; milestone 7 review
// F3). Milestone 8's ammonia export runs the same `sanitize-vectors.json`.

import { writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { imageUrl } from "../app/images";
import { makeSanitizer } from "./sanitize";
import data from "./sanitize-vectors.json";

// jsdom: DOMPurify's own test DOM (under happy-dom it neither removes nor keeps the right things).
const win = new JSDOM("").window as unknown as Window & typeof globalThis;
const sanitize = makeSanitizer(win, () => imageUrl);

describe("HTML sanitizer (§9.3)", () => {
  // P12 evidence (milestone 10): `P12_OUT=<file> npx vitest run src/render/sanitize.test.ts` writes every output.
  if (process.env.P12_OUT) {
    const out = Object.fromEntries(data.vectors.map((v) => [v.name, sanitize(v.html)]));
    writeFileSync(process.env.P12_OUT, JSON.stringify(out, null, 1) + "\n");
  }
  for (const v of data.vectors) {
    it(v.name, () => {
      const out = sanitize(v.html);
      const low = out.toLowerCase();
      for (const a of v.absent) expect(low, `"${a}" in ${out}`).not.toContain(a.toLowerCase());
      for (const p of v.present) expect(low, `"${p}" not in ${out}`).toContain(p.toLowerCase());
    });
  }

  // BUG-020: what the view does with one-letter schemes outside images; the export's list is in
  // `sanitize.rs` (`a_one_letter_scheme_opens_nothing_but_an_image`).
  it("drops one-letter schemes from every URL attribute that is not an image's", () => {
    for (const c of "abcdefghijklmnopqrstuvwxyz") expect(sanitize(`<a href="${c}:x">x</a><a href="${c}:/x">x</a>`)).toBe("<a>x</a><a>x</a>");
    for (const t of ["blockquote", "q", "ins", "del", "p"]) expect(sanitize(`<${t} cite="x:a">x</${t}>`)).toBe(`<${t}>x</${t}>`);
    expect(sanitize('<img longdesc="x:a" usemap="x:a" alt="i">')).toBe('<img alt="i">');
    expect(sanitize('<p action="x:a" itemtype="x:a">x</p>')).toBe("<p>x</p>");
  });

  it("applies exactly the GitHub allow-list of sanitize.json", async () => {
    const allow = (await import("./sanitize.json")).default;
    const box = win.document.createElement("div");
    box.innerHTML = sanitize("<dialog open><video></video><canvas></canvas><font>f</font><p popover hidden inert draggable=\"true\" bgcolor=\"red\">x</p></dialog>");
    for (const el of box.querySelectorAll("*")) {
      expect(allow.tags).toContain(el.tagName.toLowerCase());
      for (const a of el.getAttributeNames()) expect(allow.attributes).toContain(a);
    }
  });
});

describe("Mermaid's SVG (review F6)", () => {
  it("keeps the picture, drops HTML labels, images, scripts, links and handlers", async () => {
    const g = globalThis as unknown as Record<string, unknown>;
    g.DOMParser = (win as unknown as Record<string, unknown>).DOMParser;
    g.XMLSerializer = (win as unknown as Record<string, unknown>).XMLSerializer;
    const { cleanSvg } = await import("./mermaid");
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)"><defs><marker id="m"/></defs><g><rect width="10" height="10" style="fill:red"/><path marker-end="url(#m)" d="M0 0"/><text>Label</text><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src="http://x.example/a.png"/></div></foreignObject><image href="http://x.example/b.png"/><a xlink:href="javascript:alert(1)"><text>Link</text></a><rect fill="url(http://x.example/c.svg#p)"/><script>alert(1)</script></g></svg>';
    const out = cleanSvg(svg);
    for (const bad of ["onload", "foreignObject", "<img", "<image", "javascript:", "x.example", "<script"]) expect(out).not.toContain(bad);
    for (const good of ["<rect", "url(#m)", "Label", "Link", "<marker"]) expect(out).toContain(good);
  });
});
