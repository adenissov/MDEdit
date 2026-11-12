// P1 follow-up: is the giant-paragraph cost ProseMirror's or Chromium's?
// Types into a plain contenteditable <div> holding the same 500 KB text as one paragraph
// (variant A: lines joined by spaces, one text node; variant B: one <span> per line like ProseMirror's soft breaks).
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { launch, kill, typeChar, sleep, DOCS, saveJson, pct } from "./cdp.mjs";

const text = readFileSync(join(DOCS, "single-500k.txt"), "utf8").trimEnd();
const app = await launch({ port: 9342 });
const { cdp } = app;
const out = {};
try {
  await cdp.invoke("window_ctl", { focus: true, onTop: true });
  for (const variant of ["A-one-text-node", "B-span-per-line"]) {
    for (const spell of [false, true]) {
      await cdp.send("Page.reload", {}); await sleep(1500);
      const t = await cdp.eval(`(() => {
        const t0 = performance.now();
        const host = document.getElementById("editor"); host.innerHTML = "";
        const d = document.createElement("div"); d.contentEditable = "true"; d.spellcheck = ${spell}; d.style.whiteSpace = "pre-wrap";
        const p = document.createElement("p"); d.appendChild(p);
        const lines = ${JSON.stringify(text)}.split("\\n");
        if (${JSON.stringify(variant)}.startsWith("A")) p.textContent = lines.join(" ");
        else lines.forEach((l, i) => { if (i) { const s = document.createElement("span"); s.textContent = " "; p.appendChild(s); } p.appendChild(document.createTextNode(l)); });
        host.appendChild(d); void d.offsetHeight;
        const r = p.getBoundingClientRect(); return { build: performance.now() - t0, x: r.left + 40, y: r.top + 10 }; })()`);
      for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x: t.x, y: t.y, button: "left", clickCount: 1 });
      await sleep(1000);
      await cdp.eval("proto.startTyping()");
      const dispatch = [];
      for (const ch of "the quick brown fox ") { const k0 = performance.now(); await typeChar(cdp, ch); dispatch.push(performance.now() - k0); await sleep(100); }
      const res = await cdp.eval("proto.stopTyping()");
      const np = res.samples.map((s) => s.nextPaint);
      out[`${variant}/spell-${spell}`] = { build: Math.round(t.build), keys: np.length, nextFrame_p50: Math.round(pct(np, 50)), nextFrame_max: Math.round(Math.max(...np)), etMax: Math.max(0, ...res.et.map((e) => e.dur)), dispatchMax: Math.round(Math.max(...dispatch)) };
      console.log(variant, spell, JSON.stringify(out[`${variant}/spell-${spell}`]));
    }
  }
  await cdp.invoke("window_ctl", { focus: false, onTop: false });
} finally { saveJson("p1-probe-single.json", out); cdp.close(); kill(app.child); }
