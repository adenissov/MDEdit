// The view's HTML sanitizer against the shared attack vectors (ARCHITECTURE §9.3; milestone 7 review
// F3). Milestone 8's ammonia export runs the same `sanitize-vectors.json`.

import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { imageUrl } from "../app/images";
import { makeSanitizer } from "./sanitize";
import data from "./sanitize-vectors.json";

// jsdom: DOMPurify's own test DOM (under happy-dom it neither removes nor keeps the right things).
const win = new JSDOM("").window as unknown as Window & typeof globalThis;
const sanitize = makeSanitizer(win, () => imageUrl);

describe("HTML sanitizer (§9.3)", () => {
  for (const v of data.vectors) {
    it(v.name, () => {
      const out = sanitize(v.html);
      const low = out.toLowerCase();
      for (const a of v.absent) expect(low, `"${a}" in ${out}`).not.toContain(a.toLowerCase());
      for (const p of v.present) expect(low, `"${p}" not in ${out}`).toContain(p.toLowerCase());
    });
  }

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
