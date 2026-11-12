// P8: WebView2 zoom factor 50-400 % with inverse CSS zoom on the chrome (menu bar, toolbar, status bar).
// Pass: chrome keeps the same physical size and stays clickable; the document scales.
import { join } from "node:path";
import { launch, kill, saveJson, sleep, DOCS, screenshot } from "./cdp.mjs";

const app = await launch({ port: 9337 });
const { cdp } = app;
const out = { rows: [] };
try {
  await cdp.eval(`proto.openPM(${JSON.stringify(join(DOCS, "p4-spell.md"))}, { settleMs: 100 })`);
  for (const f of [1, 0.5, 1.5, 2, 3, 4, 1]) {
    await cdp.invoke("set_zoom", { factor: f });
    await cdp.eval(`proto.setZoomChrome(${1 / f})`);
    await sleep(700);
    const m = await cdp.eval(`(() => {
      const dpr = devicePixelRatio, mb = document.getElementById("menubar").getBoundingClientRect();
      const edit = document.querySelector('#menubar [data-name="Edit"]').getBoundingClientRect();
      const h1 = document.querySelector(".ProseMirror h1").getBoundingClientRect();
      const st = document.getElementById("status").getBoundingClientRect();
      return { dpr, menubarPhysH: mb.height * dpr, menubarCssH: mb.height, editBtn: { x: edit.left + edit.width / 2, y: edit.top + edit.height / 2, physW: edit.width * dpr },
               h1PhysH: h1.height * dpr, statusPhysH: st.height * dpr, statusVisible: st.bottom <= innerHeight + 1, innerW: innerWidth, scrollW: document.documentElement.scrollWidth };
    })()`);
    // click "Edit" at the coordinates the layout reports (hit-testing under zoom)
    await cdp.eval("proto.setMenu(false)");
    for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x: m.editBtn.x, y: m.editBtn.y, button: "left", clickCount: 1 });
    await sleep(200);
    m.clickOpened = (await cdp.eval("proto.menuState()")).openMenu;
    await cdp.eval("proto.setMenu(false)");
    m.factor = f;
    await screenshot(cdp, `p8-zoom-${f}.png`);
    out.rows.push(m);
    console.log(JSON.stringify({ f, dpr: m.dpr, menubarPhysH: m.menubarPhysH.toFixed(1), editPhysW: m.editBtn.physW.toFixed(1), h1PhysH: m.h1PhysH.toFixed(1), statusPhysH: m.statusPhysH.toFixed(1), click: m.clickOpened, statusVisible: m.statusVisible, hscroll: m.scrollW > m.innerW }));
  }
} finally {
  saveJson("p8.json", out);
  cdp.close(); kill(app.child);
}
