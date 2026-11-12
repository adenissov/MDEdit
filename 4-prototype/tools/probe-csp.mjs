// P7 follow-up: read the effective CSP of the page (as Tauri delivers it) and probe eval / inline script / inline style.
import { launch, kill, saveJson, sleep } from "./cdp.mjs";
const app = await launch({ port: 9343 });
const { cdp } = app;
const out = {};
try {
  out.metaCsp = await cdp.eval(`[...document.querySelectorAll('meta[http-equiv]')].map(m => m.httpEquiv + ": " + m.content)`);
  out.header = await cdp.eval(`fetch(location.href).then(r => r.headers.get("content-security-policy")).catch(e => "fetch failed: " + e)`);
  out.evalProbe = await cdp.eval("proto.evalProbe()");
  out.inlineScript = await cdp.eval(`(() => { window.__inl = 0; const s = document.createElement("script"); s.textContent = "window.__inl = 1"; document.head.appendChild(s); return window.__inl; })()`);
  await sleep(300);
  out.violations = await cdp.eval("proto.csp.map(v => ({ dir: v.eff, blocked: v.blocked, policy: v.policy }))");
  const r = await cdp.send("Runtime.evaluate", { expression: "document.documentElement.outerHTML.slice(0, 1500)", returnByValue: true });
  out.htmlHead = r.result.value;
} finally { saveJson("p7-csp-probe.json", out); console.log(JSON.stringify(out, null, 1)); cdp.close(); kill(app.child); }
