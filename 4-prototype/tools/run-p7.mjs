// P7: Mermaid and KaTeX under the strict CSP; executable size and CRT linkage; cold start.
// Usage: node tools/run-p7.mjs [--runs=10] [--skip-render]
import { statSync, readFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { launch, kill, saveJson, sleep, EXE, ROOT, RESULTS, screenshot, pct, r1 } from "./cdp.mjs";

const argv = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, "").split("="); return [k, v ?? true]; }));
const RUNS = Number(argv.runs ?? 10);
const out = { started: new Date().toISOString() };

// ---- size and linkage --------------------------------------------------------------------
out.exeBytes = statSync(EXE).size;
const dist = join(ROOT, "dist");
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : [statSync(join(d, e.name)).size]);
out.distBytes = walk(dist).reduce((a, b) => a + b, 0);
try {
  const vswhere = join(process.env["ProgramFiles(x86)"], "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const vs = execFileSync(vswhere, ["-latest", "-products", "*", "-property", "installationPath"], { encoding: "utf8" }).trim();
  const ver = readFileSync(join(vs, "VC", "Auxiliary", "Build", "Microsoft.VCToolsVersion.default.txt"), "utf8").trim();
  const dumpbin = join(vs, "VC", "Tools", "MSVC", ver, "bin", "Hostx64", "x64", "dumpbin.exe");
  const deps = execFileSync(dumpbin, ["/nologo", "/dependents", EXE], { encoding: "utf8" });
  out.dependents = deps.split("\n").map((l) => l.trim()).filter((l) => /\.dll$/i.test(l));
  out.needsVcRedist = out.dependents.some((d) => /vcruntime|msvcp/i.test(d)); // api-ms-win-crt-* = Universal CRT, part of Windows 10/11
  out.usesOsUcrt = out.dependents.some((d) => /api-ms-win-crt|ucrtbase/i.test(d));
} catch (e) { out.dependents = "dumpbin failed: " + e.message; }

// ---- Mermaid + KaTeX under the CSP -------------------------------------------------------
if (!argv["skip-render"]) {
  const app = await launch({ port: 9336 });
  const { cdp } = app;
  try {
    out.cspBefore = await cdp.eval("proto.csp.slice()");
    const t0 = Date.now();
    out.katex = await cdp.eval("proto.katex()");
    out.mermaid = await cdp.eval("proto.mermaid()", { timeout: 300000 });
    out.renderWallMs = Date.now() - t0;
    out.cspAfter = await cdp.eval("proto.csp.slice()");
    // deliberately provoke a violation to read the effective (Tauri-modified) policy text
    out.evalProbe = await cdp.eval("proto.evalProbe()");
    await sleep(300);
    const all = await cdp.eval("proto.csp.slice()");
    out.effectivePolicy = all.length ? all[all.length - 1].policy : null;
    out.injectedStyleCheck = await cdp.eval(`(() => { const d = document.createElement("div"); d.innerHTML = '<span style="color: rgb(255, 0, 0)">x</span>'; document.body.appendChild(d); const c = getComputedStyle(d.firstChild).color; d.remove(); return c; })()`);
    out.cmStyleCheck = await cdp.eval(`(async () => { await proto.openCM(${JSON.stringify(join(ROOT, "docs", "p4-spell.md"))}, { settleMs: 100 }); const e = document.querySelector('.cm-editor'); return { display: getComputedStyle(e).display, flexDir: getComputedStyle(e).flexDirection, styleTags: document.querySelectorAll('style').length, adopted: document.adoptedStyleSheets.length }; })()`);
    out.console = cdp.console.slice(0, 80);
    await cdp.eval("proto.openPM && document.getElementById('render').scrollIntoView()");
    await screenshot(cdp, "p7-render.png");
  } finally { cdp.close(); kill(app.child); }
  await sleep(1500);
}

if (argv["skip-cold"]) { console.log("saved", saveJson("p7-render.json", out)); console.log(JSON.stringify({ mermaid: out.mermaid?.map((m) => `${m.type}:${m.ok ? Math.round(m.ms) + "ms" : "ERR " + m.err}`), katex: out.katex, csp: out.cspAfter?.map((v) => v.eff + " " + v.blocked + " " + (v.sample || "")), evalProbe: out.evalProbe, inlineStyle: out.injectedStyleCheck, cm: out.cmStyleCheck, console: out.console }, null, 1)); process.exit(0); }
// ---- cold start --------------------------------------------------------------------------
// process creation (GetProcessTimes) -> first paint / first contentful paint / empty editor painted.
const file = join(RESULTS, "p7-startup.jsonl");
const dataDir = join(dirname(EXE), "proto-webview2-data-coldstart");
if (existsSync(file)) rmSync(file);
if (existsSync(dataDir)) rmSync(dataDir, { recursive: true, force: true });
const runs = [];
for (let i = 0; i < RUNS; i++) {
  const t0 = Date.now();
  const child = spawn(EXE, [], { env: { ...process.env, PROTO_STARTUP_FILE: file, PROTO_EXIT_AFTER_STARTUP: "1", PROTO_DATA_DIR: dataDir }, stdio: "ignore" });
  const code = await new Promise((r) => { const to = setTimeout(() => { kill(child); r("timeout"); }, 30000); child.on("exit", (c) => { clearTimeout(to); r(c); }); });
  runs.push({ i, code, wallMs: Date.now() - t0 });
  await sleep(2500); // let WebView2 processes exit fully between runs
}
const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
out.coldStart = lines.map((l, i) => {
  const p = l.page; const fp = p.paints.find((x) => x.name === "first-paint")?.t; const fcp = p.paints.find((x) => x.name === "first-contentful-paint")?.t;
  return {
    run: i + 1, firstEver: i === 0,
    toNavigationStart: r1(p.timeOrigin - l.processStartEpochMs),
    toFirstPaint: fp != null ? r1(p.timeOrigin + fp - l.processStartEpochMs) : null,
    toFCP: fcp != null ? r1(p.timeOrigin + fcp - l.processStartEpochMs) : null,
    toEditableEditorPainted: r1(p.timeOrigin + p.editorReady - l.processStartEpochMs),
  };
});
const warm = out.coldStart.slice(1).map((r) => r.toEditableEditorPainted);
out.coldStartSummary = { firstEver: out.coldStart[0], warmRuns: warm.length, warm_p50: pct(warm, 50), warm_max: Math.max(...warm), warm_min: Math.min(...warm) };
out.runs = runs;
console.log("saved", saveJson("p7.json", out));
console.log(JSON.stringify({ exeMB: (out.exeBytes / 1048576).toFixed(2), distMB: (out.distBytes / 1048576).toFixed(2), deps: out.dependents, vcredist: out.needsVcRedist,
  mermaid: out.mermaid?.map((m) => `${m.type}:${m.ok ? Math.round(m.ms) + "ms" : "ERR " + m.err}`), katex: out.katex && { ms: out.katex.ms, font: out.katex.fontOk, ok: out.katex.results.filter((r) => r.ok).length + "/" + out.katex.results.length },
  csp: out.cspAfter?.map((v) => v.eff + " " + v.blocked + " " + (v.sample || "")), evalProbe: out.evalProbe, policy: out.effectivePolicy, inlineStyle: out.injectedStyleCheck, cm: out.cmStyleCheck,
  cold: out.coldStart, coldSummary: out.coldStartSummary }, null, 1));
