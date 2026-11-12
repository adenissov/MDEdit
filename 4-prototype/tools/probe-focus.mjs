// P4 follow-up: does a programmatic focus() before the first user click stop Chromium's spell checker?
// Variants (window in the foreground, spell check on from load):
//   V1 click -> type        V2 focus() -> click -> type        V3 focus() -> type (no click)
import { join } from "node:path";
import { launch, kill, reload, typeText, sleep, DOCS, saveJson, screenshot } from "./cdp.mjs";
const app = await launch({ port: 9340 });
const { cdp } = app;
const doc = join(DOCS, "p4-spell.md");
const out = {};
const click = async (x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
try {
  await cdp.invoke("window_ctl", { focus: true, onTop: true });
  for (const view of ["pm", "cm"]) for (const v of ["V1", "V2", "V3"]) {
    await reload(cdp);
    await cdp.eval(`proto.${view === "pm" ? "openPM" : "openCM"}(${JSON.stringify(doc)}, { spellcheck: true, settleMs: 300 })`);
    if (v !== "V1") await cdp.eval("proto.setCursor('start')");
    const dog = (await cdp.eval(`proto.wordRects(["dog."])`))["dog."];
    if (v !== "V3") await click(dog.right - 1, dog.top + dog.height / 2);
    else await cdp.eval(view === "pm" ? "(() => { const { pmView } = window; return 1; })()" : "1");
    await typeText(cdp, " wrnogword okay", 100);
    await sleep(5000);
    await screenshot(cdp, `p4-focus-${view}-${v}.png`);
    out[`${view}-${v}`] = await cdp.invoke("window_ctl", { focus: false, onTop: true });
  }
  await cdp.invoke("window_ctl", { focus: false, onTop: false });
} finally { saveJson("p4-focus.json", out); cdp.close(); kill(app.child); }
