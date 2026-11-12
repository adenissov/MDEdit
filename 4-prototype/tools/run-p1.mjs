// P1: F-10 in a real window. Open time and typing latency for the 500 KB documents in ProseMirror
// (spell check on/off x content-visibility off/on) and for the 2 MiB document in CodeMirror.
// Usage: node tools/run-p1.mjs [--quick] [--only=prose,tables,single,raw] [--keys=70] [--opens=3]
import { join } from "node:path";
import { launch, kill, reload, typeText, typeChar, pct, r1, saveJson, sleep, DOCS, screenshot } from "./cdp.mjs";

const argv = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, "").split("="); return [k, v ?? true]; }));
const KEYS = Number(argv.keys ?? 70);          // keystrokes per position (x3 positions)
const OPENS = Number(argv.opens ?? 3);
const ONLY = argv.only ? String(argv.only).split(",") : ["tiny", "prose", "tables", "single", "raw"];
const TEXT = "the quick brown fox jumps over teh lazy dog and recieve some more words ";

const DOCSET = {
  tiny: { file: "p4-spell.md", view: "pm" },
  prose: { file: "prose-500k.md", view: "pm" },
  tables: { file: "tables-500k.md", view: "pm" },
  single: { file: "single-500k.txt", view: "pm" },
  raw: { file: "raw-2mib.md", view: "cm" },
  "single-cm": { file: "single-500k.txt", view: "cm" },        // lever: giant paragraph in raw view
  "prose2m-cm": { file: "prose-2m.md", view: "cm" },
  "single-cm-plain": { file: "single-500k.txt", view: "cm", plain: true },  // lever: raw view without the Markdown language
  ...(argv.extra ? Object.fromEntries(String(argv.extra).split(",").map((f) => [f, { file: f, view: "pm" }])) : {}),
};

function typingStats(res) {
  const np = res.samples.map((s) => s.nextPaint);
  // Event Timing: entries are reported only for events >= 16 ms (spec minimum threshold). Per interaction take the max.
  const byId = new Map();
  for (const e of res.et) if (e.id) byId.set(e.id, Math.max(byId.get(e.id) ?? 0, e.dur));
  const etDur = [...byId.values()];
  const n = np.length;
  const kd = res.et.filter((e) => e.name === "keydown");
  const avg = (a) => a.length ? r1(a.reduce((x, y) => x + y, 0) / a.length) : null;
  const etBreak = { keydownN: kd.length, inputDelay: avg(kd.map((e) => e.procStart - e.start)), processing: avg(kd.map((e) => e.procEnd - e.procStart)), presentation: avg(kd.map((e) => e.start + e.dur - e.procEnd)) };
  const etFull = [...etDur, ...Array(Math.max(0, n - etDur.length)).fill(8)]; // unreported interactions counted as < 16 ms
  return {
    n, p50: r1(pct(np, 50)), p95: r1(pct(np, 95)), max: r1(Math.max(...np)),
    et_n16: etDur.length, et_p95: etDur.length / Math.max(n, 1) > 0.05 ? pct(etFull, 95) : "<16", et_max: etDur.length ? Math.max(...etDur) : "<16", etBreak, etRaw: etDur,
  };
}

async function measure(app, name, spec, opts) {
  const { cdp } = app;
  const path = join(DOCS, spec.file);
  const opens = [];
  for (let i = 0; i < OPENS; i++) {
    await reload(cdp);
    if (argv.css) await cdp.eval(`(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(String(argv.css))}; document.head.appendChild(s); return getComputedStyle(document.body).display; })()`);
    await sleep(300);
    const fn = spec.view === "pm" ? "openPM" : "openCM";
    opens.push(await cdp.eval(`proto.${fn}(${JSON.stringify(path)}, ${JSON.stringify({ ...opts, ...(spec.plain ? { plain: true } : {}), settleMs: 2500 })})`, { timeout: 180000 }));
  }
  const typing = {};
  for (const where of ["start", "middle", "end"]) {
    // place the caret like a user: scroll there, then click (no programmatic focus: it disables spell checking, P4)
    const c = await cdp.eval(`proto.placeCaret(${JSON.stringify(where)})`);
    for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, x: c.x + 1, y: c.y, button: "left", clickCount: 1 });
    await sleep(1500);
    await cdp.eval("proto.startTyping()");
    // steady 10 keys/s; a position is abandoned when one keystroke blocks > CAP ms or the position takes > 90 s
    const CAP = Number(argv.cap ?? 3000);
    let next = performance.now(), capped = null; const t0 = performance.now();
    for (const ch of TEXT.repeat(3).slice(0, KEYS)) {
      const w = next - performance.now(); if (w > 0) await sleep(w); next += 100;
      const k0 = performance.now(); await typeChar(cdp, ch); const kd = performance.now() - k0;
      if (kd > CAP || performance.now() - t0 > 90000) { capped = { afterKeys: await cdp.eval("proto.lat.samples.length"), dispatchMs: Math.round(kd) }; break; }
    }
    const res = await cdp.eval("proto.stopTyping()");
    typing[where] = typingStats(res);
    if (capped) typing[where].capped = capped;
    typing[where].raw = res.samples.map((s) => r1(s.nextPaint));
    if (opts.spellcheck && where === "middle") await screenshot(cdp, `p1-${name}-${spec.view}-${opts.cv ? "cv" : "nocv"}-spell-after-typing.png`);
  }
  const all = Object.values(typing).flatMap((t) => t.raw);
  const vis = await cdp.eval("document.visibilityState");
  return { name, file: spec.file, view: spec.view, opts, visibility: vis, opens, typing, allKeys: { n: all.length, p50: pct(all, 50), p95: pct(all, 95), max: Math.max(...all) } };
}

const app = await launch({ port: 9333 });
const out = { started: new Date().toISOString(), keysPerPosition: KEYS, opens: OPENS, css: argv.css ?? null, runs: [] };
try {
  out.webview2 = await app.cdp.invoke("proto_info");
  out.foreground = await app.cdp.invoke("window_ctl", { focus: true, onTop: true }); // spell checking needs an active window (P4)
  for (const name of ONLY) {
    const spec = DOCSET[name];
    const configs = spec.view === "pm"
      ? [{ spellcheck: true, cv: false }, { spellcheck: false, cv: false }, { spellcheck: true, cv: true }, { spellcheck: false, cv: true }]
      : [{ spellcheck: true }, { spellcheck: false }];
    const pick = argv.configs ? String(argv.configs).split(",").map(Number) : null;
    for (const opts of argv.quick ? configs.slice(0, 1) : pick ? configs.filter((_, i) => pick.includes(i)) : configs) {
      process.stdout.write(`${name} ${JSON.stringify(opts)} ... `);
      const r = await measure(app, name, spec, opts);
      out.runs.push(r);
      saveJson(`p1-${argv.tag ?? "run"}.json`, out);
      const tot = r.opens.map((o) => Math.round(o.total));
      console.log(`open ${tot.join("/")} ms; typing p50/p95/max ${r.allKeys.p50}/${r.allKeys.p95}/${r.allKeys.max} ms; ` +
        Object.entries(r.typing).map(([w, t]) => `${w} p95 ${t.p95} et>16:${t.et_n16}`).join(", "));
    }
  }
} finally {
  await app.cdp.invoke("window_ctl", { focus: false, onTop: false }).catch(() => {});
  out.console = app.cdp.console.slice(0, 50);
  const f = saveJson(`p1-${argv.tag ?? "run"}.json`, out);
  console.log("saved", f);
  app.cdp.close();
  kill(app.child);
}
