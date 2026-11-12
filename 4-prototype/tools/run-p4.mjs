// P4: spell check squiggles (ProseMirror and CodeMirror; which Windows languages), native context menu
// with deferral + custom item, Alt / F10 for the HTML menu bar (CDP input and real OS input).
// The window is brought to the foreground (always-on-top while running); OS input is sent only while it is.
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { launch, kill, reload, typeText, typeChar, pressKey, saveJson, sleep, DOCS, ROOT, RESULTS, screenshot } from "./cdp.mjs";

const PROBES = {
  "EN ok": ["quick", "brown"], "EN wrong": ["quikc", "brwon", "lazzy"],
  "RU ok": ["молоко", "хлеб"], "RU wrong": ["малако", "хлепп"],
  "DE ok": ["Straße", "Mädchen"], "DE wrong": ["Maedchn", "leuft"],
  "inline code (spellcheck=false)": ["recieve_teh_valeu"], "code block (spellcheck=false)": ["wrnog"],
  "typed": ["wrnogword"],
};
const WORDS = Object.values(PROBES).flat();
const VK = { ALT: 0x12, F10: 0x79, F: 0x46, ESC: 0x1b, X: 0x58, UP: 0x26, ENTER: 0x0d, BACK: 0x08 };
const ps = (f, ...a) => execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "tools", f), ...a], { encoding: "utf8" });

async function shotPixels(cdp, label) {
  const b64 = await screenshot(cdp, `p4-${label}.png`);
  return b64;
}
/** Red pixels in the lower half of each word's box that are reddish now and were not in the baseline shot. */
async function squiggles(cdp, label, baseB64, rects) {
  const b64 = await shotPixels(cdp, label);
  const dpr = await cdp.eval("devicePixelRatio");
  const red = await cdp.eval(`(async () => {
    const load = async (s) => { const i = new Image(); i.src = "data:image/png;base64," + s; await i.decode();
      const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(i, 0, 0); return g; };
    const a = await load(${JSON.stringify(b64)}), b = await load(${JSON.stringify(baseB64)});
    const rects = ${JSON.stringify(rects)}, dpr = ${dpr}, out = {};
    for (const [w, r] of Object.entries(rects)) {
      if (!r || r.width === 0) { out[w] = null; continue; }
      const x0 = Math.floor(r.left * dpr), w0 = Math.max(1, Math.ceil(r.width * dpr));
      const y0 = Math.floor((r.top + r.height * 0.5) * dpr), h0 = Math.max(1, Math.ceil((r.height * 0.5 + 3) * dpr));
      const d = a.getImageData(x0, y0, w0, h0).data, e = b.getImageData(x0, y0, w0, h0).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const reddish = d[i] > 150 && d[i] - d[i + 1] > 60 && d[i] - d[i + 2] > 60;
        const changed = Math.abs(d[i] - e[i]) + Math.abs(d[i + 1] - e[i + 1]) + Math.abs(d[i + 2] - e[i + 2]) > 90;
        if (reddish && changed) n++;
      }
      out[w] = n;
    }
    return out; })()`);
  const verdict = {};
  for (const [group, ws] of Object.entries(PROBES)) {
    const v = Object.fromEntries(ws.filter((w) => red[w] !== undefined && red[w] !== null).map((w) => [w, red[w] > 4 ? "SQUIGGLE" : "clean"]));
    if (Object.keys(v).length) verdict[group] = v;
  }
  return { label, redPixels: red, verdict };
}
async function click(cdp, x, y, button = "left") {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: 1 });
}
const rectsOf = (cdp, words = WORDS) => cdp.eval(`proto.wordRects(${JSON.stringify(words)})`);

async function spellRun(cdp, view) {
  const doc = join(DOCS, "p4-spell.md");
  const open = (spell) => cdp.eval(`proto.${view === "pm" ? "openPM" : "openCM"}(${JSON.stringify(doc)}, { spellcheck: ${spell}, settleMs: 300 })`);
  const typeAtEndOfFirstLine = async () => {
    const dog = (await rectsOf(cdp, ["dog."]))["dog."];
    await click(cdp, dog.right - 1, dog.top + dog.height / 2);
    await typeText(cdp, " wrnogword okay", 100);
  };
  const res = {};
  // Baselines: separate loads with spell check OFF and identical text/layout (no markers can exist there).
  await reload(cdp); await open(false); await sleep(500);
  const rects = await rectsOf(cdp);
  const base = await shotPixels(cdp, `${view}-baseline-off`);
  await typeAtEndOfFirstLine(); await sleep(500);
  const rectsTyped = { ...rects, wrnogword: (await rectsOf(cdp, ["wrnogword"])).wrnogword };
  const baseTyped = await shotPixels(cdp, `${view}-baseline-off-typed`);
  // Measured run: opened with spell check ON from the start, as the real app does.
  await reload(cdp); await open(true);
  res.attr = await cdp.eval(`document.querySelector(${JSON.stringify(view === "pm" ? ".ProseMirror" : ".cm-content")}).getAttribute("spellcheck")`);
  await sleep(6000);
  res.A_noFocus = await squiggles(cdp, `${view}-A-nofocus`, base, rects);
  await cdp.eval("proto.setCursor('start')");               // programmatic focus only
  await sleep(6000);
  res.B_programmaticFocus = await squiggles(cdp, `${view}-B-programmatic-focus`, base, rects);
  await click(cdp, rects.brown.right + 1, rects.brown.top + rects.brown.height / 2); // caret into the EN-correct line
  await sleep(6000);
  res.C_afterClick = await squiggles(cdp, `${view}-C-after-click`, base, rects);
  await typeChar(cdp, "x");
  await pressKey(cdp, "Backspace", "Backspace", 8);           // one edit, text unchanged afterwards
  await sleep(6000);
  res.D_afterOneEdit = await squiggles(cdp, `${view}-D-after-one-edit`, base, rects);
  await typeAtEndOfFirstLine();
  await sleep(6000);
  res.E_afterTyping = await squiggles(cdp, `${view}-E-after-typing`, baseTyped, rectsTyped);
  return res;
}

const app = await launch({ port: 9334 });
const { cdp } = app;
const out = { started: new Date().toISOString(), info: await cdp.invoke("proto_info"), spell: {}, ctx: {}, alt: {} };
const doc = join(DOCS, "p4-spell.md");
try {
  // ---------------- spell check (window in the foreground, as when a user types) ----------------
  out.spell.foreground = await cdp.invoke("window_ctl", { focus: true, onTop: true });
  await sleep(800);
  out.spell.pm = await spellRun(cdp, "pm");
  out.spell.cm = await spellRun(cdp, "cm");
  out.spell.foregroundAtEnd = await cdp.invoke("window_ctl", { focus: false, onTop: true });
  if (process.argv.includes("--spell-only")) { saveJson("p4-spell.json", out.spell); cdp.close(); kill(app.child); process.exit(0); }

  // ---------------- context menu (needs the window in front for screen capture / keys) ----------------
  await reload(cdp);
  await cdp.eval(`proto.openPM(${JSON.stringify(doc)}, { spellcheck: true, settleMs: 200 })`);
  out.ctx.foreground = await cdp.invoke("window_ctl", { focus: true, onTop: true });
  await sleep(800);
  let r = await rectsOf(cdp, ["dog."]);
  await click(cdp, r["dog."].right - 1, r["dog."].top + 5);
  await typeText(cdp, " x", 100);
  await pressKey(cdp, "Backspace", "Backspace", 8); await pressKey(cdp, "Backspace", "Backspace", 8);
  await sleep(3000);
  out.ctx.words = {};
  for (const w of ["quikc", "Maedchn", "малако", "хлепп", "Straße", "quick"]) {
    await cdp.invoke("native_log", { clear: true });
    const rr = (await rectsOf(cdp, [w]))[w];
    await click(cdp, rr.left + rr.width / 2, rr.top + rr.height / 2, "right");
    await sleep(900);
    const tag = { "малако": "ru-malako", "хлепп": "ru-hlepp", "Straße": "strasse" }[w] ?? w;
    try { ps("capture-window.ps1", "-ProcessId", String(app.child.pid), "-Out", join(RESULTS, `p4-ctxmenu-${tag}.png`)); } catch {}
    const log = await cdp.invoke("native_log", { clear: true });
    const req = log.find((e) => e.ev === "ctx-requested");
    const done = log.find((e) => e.ev === "ctx-completed");
    const spec = log.find((e) => e.ev === "ctx-spec-received");
    out.ctx.words[w] = {
      spellItems: req?.items.filter((i) => i.name === "spellcheck").length ?? null,
      defaultItems: req?.items.map((i) => `${i.name}:${i.label}`), finalItems: done?.items?.map((i) => `${i.name}:${i.label}`),
      deferral_ms: done?.deferral_ms, why: done?.why, specBeforeRequest_ms: spec && req ? req.t - spec.t : null,
    };
    if (w === "quikc") {
      // choose our custom item with the keyboard: Up from the top wraps to the last item, Enter selects it
      await cdp.eval("proto.commands.length = 0");
      out.ctx.selectCustom = { send: await cdp.invoke("os_keys", { keys: [[VK.UP, false], [VK.UP, true], [VK.ENTER, false], [VK.ENTER, true]] }).then(() => "sent", String) };
      await sleep(800);
      out.ctx.selectCustom.commands = await cdp.eval("proto.commands.slice()");
      out.ctx.selectCustom.native = (await cdp.invoke("native_log", { clear: true })).filter((e) => e.ev === "ctx-custom-selected");
    } else {
      await cdp.invoke("os_keys", { keys: [[VK.ESC, false], [VK.ESC, true]] }).catch(() => {});
    }
    await sleep(500);
  }

  // ---------------- Alt / F10 ----------------
  await cdp.eval("proto.setMenu(false)");
  await cdp.eval("proto.setCursor('start')");
  await cdp.eval("proto.keylog.length = 0; proto.menulog.length = 0");
  // (a) CDP-dispatched keys (reach the page directly; do not exercise the browser's accelerator path)
  await pressKey(cdp, "Alt", "AltLeft", 18, 1);
  await sleep(300);
  out.alt.cdp_alt = await cdp.eval("proto.menuState()");
  await pressKey(cdp, "Escape", "Escape", 27);
  await pressKey(cdp, "F10", "F10", 121);
  await sleep(300);
  out.alt.cdp_f10 = await cdp.eval("proto.menuState()");
  await pressKey(cdp, "Escape", "Escape", 27);

  // (b) real OS input (SendInput), only while our window is the foreground window
  const os = (seq) => cdp.invoke("os_keys", { keys: seq }).then(() => "sent", (e) => String(e));
  for (const forward of [false, true]) {
    await cdp.invoke("set_accel_forward", { on: forward });
    const res = { foreground: await cdp.invoke("window_ctl", { focus: true, onTop: true }), trials: [] };
    await sleep(600);
    await cdp.eval("proto.setMenu(false); proto.setCursor('start')");
    await cdp.eval("proto.keylog.length = 0; proto.menulog.length = 0");
    await cdp.invoke("native_log", { clear: true });
    const before = await cdp.eval("proto.docText()");
    for (const [name, seq] of [
      ["Alt", [[VK.ALT, false], [VK.ALT, true]]], ["Alt", [[VK.ALT, false], [VK.ALT, true]]], ["Alt", [[VK.ALT, false], [VK.ALT, true]]],
      ["F10", [[VK.F10, false], [VK.F10, true]]], ["F10", [[VK.F10, false], [VK.F10, true]]],
      ["Alt+F", [[VK.ALT, false], [VK.F, false], [VK.F, true], [VK.ALT, true]]], ["Alt+F", [[VK.ALT, false], [VK.F, false], [VK.F, true], [VK.ALT, true]]],
    ]) {
      const send = await os(seq);
      await sleep(400);
      const st = await cdp.eval("proto.menuState()");
      await os([[VK.ESC, false], [VK.ESC, true]]);
      await sleep(250);
      const back = await cdp.eval("proto.menuState()");
      await os([[VK.X, false], [VK.X, true]]);       // a plain key afterwards must reach the editor
      await sleep(250);
      res.trials.push({ name, send, opened: st.menuMode, openMenu: st.openMenu, focus: st.active, escClosed: !back.menuMode, focusAfterEsc: back.active });
    }
    res.xTyped = (await cdp.eval("proto.docText()")) - before;   // expected 7 (one x per trial)
    res.keylog = await cdp.eval("proto.keylog.slice()");
    res.menulog = await cdp.eval("proto.menulog.slice()");
    res.native = (await cdp.invoke("native_log", { clear: true })).filter((e) => e.ev === "accel");
    out.alt[forward ? "os_nativeForward" : "os_jsOnly"] = res;
  }
  await cdp.invoke("set_accel_forward", { on: false });
  await cdp.invoke("window_ctl", { focus: false, onTop: false });
} finally {
  out.console = cdp.console.filter((c) => !/willReadFrequently/.test(c.text)).slice(0, 50);
  cdp.close();
  kill(app.child);
}

saveJson("p4.json", out);
// ---------------- default menu, untouched (passthrough) ----------------
{
  await sleep(1500);
  await sleep(3000);
  const app2 = await launch({ port: 9344, env: { PROTO_CTX_PASSTHROUGH: "1", PROTO_DATA_DIR: join(ROOT, "src-tauri", "target", "release", "proto-webview2-data-2") } });
  const c2 = app2.cdp;
  try {
    await c2.eval(`proto.openPM(${JSON.stringify(doc)}, { spellcheck: true, settleMs: 200 })`);
    await c2.invoke("window_ctl", { focus: true, onTop: true });
    await sleep(800);
    const r = await c2.eval(`proto.wordRects(["dog.", "quikc"])`);
    await click(c2, r["dog."].right - 1, r["dog."].top + 5);
    await typeText(c2, " x", 100);
    await sleep(2500);
    await click(c2, r.quikc.left + r.quikc.width / 2, r.quikc.top + r.quikc.height / 2, "right");
    await sleep(900);
    try { ps("capture-window.ps1", "-ProcessId", String(app2.child.pid), "-Out", join(RESULTS, "p4-ctxmenu-default-untouched.png")); } catch {}
    const log = await c2.invoke("native_log", { clear: true });
    out.ctx.defaultUntouched = log.find((e) => e.ev === "ctx-requested")?.items.map((i) => `${i.name}:${i.label}`);
    await c2.invoke("os_keys", { keys: [[VK.ESC, false], [VK.ESC, true]] }).catch(() => {});
    await c2.invoke("window_ctl", { focus: false, onTop: false });
  } finally { c2.close(); kill(app2.child); }
}

console.log("saved", saveJson("p4.json", out));
const short = (s) => s && Object.fromEntries(Object.entries(s).filter(([k]) => k !== "attr").map(([k, v]) => [k, v.verdict]));
console.log(JSON.stringify({ pm: short(out.spell.pm), cm: short(out.spell.cm), cmAttr: out.spell.cm?.attr,
  ctxWords: Object.fromEntries(Object.entries(out.ctx.words ?? {}).map(([w, v]) => [w, { spell: v.spellItems, ms: v.deferral_ms, why: v.why, before: v.specBeforeRequest_ms }])),
  selectCustom: out.ctx.selectCustom, defaultUntouched: out.ctx.defaultUntouched,
  alt: Object.fromEntries(["cdp_alt", "cdp_f10"].map((k) => [k, out.alt[k]])),
  osJs: out.alt.os_jsOnly && { fg: out.alt.os_jsOnly.foreground, trials: out.alt.os_jsOnly.trials.map((t) => `${t.name}:${t.opened ? "open" + (t.openMenu ? "(" + t.openMenu + ")" : "") : "no"}/${t.escClosed ? "esc" : "stuck"}`), x: out.alt.os_jsOnly.xTyped },
  osNative: out.alt.os_nativeForward && { trials: out.alt.os_nativeForward.trials.map((t) => `${t.name}:${t.opened ? "open" + (t.openMenu ? "(" + t.openMenu + ")" : "") : "no"}/${t.escClosed ? "esc" : "stuck"}`), x: out.alt.os_nativeForward.xTyped },
}, null, 1));
