// P4 follow-up 2 (ProseMirror, window in the foreground, spell check on from load):
//   V4 click only, no typing     V5 no interaction at all (10 s)
//   V6 focus() -> blur() -> click -> type     V7 focus() -> spellcheck attr false->true -> click -> type
//   V8 focus() -> click elsewhere first (another paragraph) -> type
import { join } from "node:path";
import { launch, kill, reload, typeText, sleep, DOCS, saveJson, screenshot } from "./cdp.mjs";
const app = await launch({ port: 9341 });
const { cdp } = app;
const doc = join(DOCS, "p4-spell.md");
const click = async (x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
try {
  await cdp.invoke("window_ctl", { focus: true, onTop: true });
  for (const v of ["V4", "V5", "V6", "V7", "V8"]) {
    await reload(cdp);
    await cdp.eval(`proto.openPM(${JSON.stringify(doc)}, { spellcheck: true, settleMs: 300 })`);
    const dog = (await cdp.eval(`proto.wordRects(["dog."])`))["dog."];
    const ru = (await cdp.eval(`proto.wordRects(["хлеб"])`))["хлеб"];
    if (["V6", "V7", "V8"].includes(v)) await cdp.eval("proto.setCursor('start')");
    if (v === "V6") await cdp.eval("document.activeElement.blur()");
    if (v === "V7") { await cdp.eval("proto.setSpellcheck(false)"); await sleep(200); await cdp.eval("proto.setSpellcheck(true)"); }
    if (v === "V8") { await click(ru.right, ru.top + 5); await sleep(300); }
    if (v === "V4") await click(dog.right - 1, dog.top + dog.height / 2);
    if (["V6", "V7", "V8"].includes(v)) { await click(dog.right - 1, dog.top + dog.height / 2); await typeText(cdp, " wrnogword okay", 100); }
    await sleep(v === "V5" ? 10000 : 6000);
    await screenshot(cdp, `p4-focus-pm-${v}.png`);
  }
  await cdp.invoke("window_ctl", { focus: false, onTop: false });
} finally { cdp.close(); kill(app.child); }
