// Small Chrome DevTools Protocol client for driving the prototype's WebView2 (Node 24: global WebSocket).
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const EXE = join(ROOT, "src-tauri", "target", "release", "mdedit-proto.exe");
export const DOCS = join(ROOT, "docs");
export const RESULTS = join(ROOT, "results");
mkdirSync(RESULTS, { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      } else if (msg.method) (this.handlers.get(msg.method) || []).forEach((h) => h(msg.params));
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  on(method, h) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(h); }
  // allowUnsafeEvalBlockedByCSP: false — CDP otherwise exempts evaluated code from the page's CSP eval rule (P7)
  async eval(expr, { timeout = 120000 } = {}) {
    const r = await Promise.race([
      this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, allowUnsafeEvalBlockedByCSP: false }),
      sleep(timeout).then(() => { throw new Error("eval timeout: " + expr.slice(0, 80)); }),
    ]);
    if (r.exceptionDetails) throw new Error("page exception: " + JSON.stringify(r.exceptionDetails).slice(0, 600));
    return r.result.value;
  }
  // Tauri command from the page context (internals are present even with withGlobalTauri off)
  invoke(cmd, args = {}) { return this.eval(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`); }
  close() { try { this.ws.close(); } catch {} }
}

export async function launch({ port = 9333, env = {}, noThrottle = true } = {}) {
  if (!existsSync(EXE)) throw new Error("build first: " + EXE);
  const child = spawn(EXE, [], {
    env: { ...process.env, PROTO_CDP_PORT: String(port), ...(noThrottle ? { PROTO_NO_THROTTLE: "1" } : {}), ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  let target;
  for (let i = 0; i < 150 && !target; i++) {
    await sleep(200);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find((t) => t.type === "page" && /tauri\.localhost/.test(t.url));
    } catch {}
  }
  if (!target) { kill(child); throw new Error("no CDP target; stderr: " + stderr); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const cdp = new CDP(ws);
  cdp.console = [];
  cdp.on("Runtime.consoleAPICalled", (p) => cdp.console.push({ type: p.type, text: p.args.map((a) => a.value ?? a.description).join(" ") }));
  cdp.on("Runtime.exceptionThrown", (p) => cdp.console.push({ type: "exception", text: p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text }));
  cdp.on("Log.entryAdded", (p) => cdp.console.push({ type: "log:" + p.entry.level, source: p.entry.source, text: p.entry.text }));
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Page.enable");
  for (let i = 0; i < 100; i++) { if (await cdp.eval("!!window.proto").catch(() => false)) break; await sleep(100); }
  return { child, cdp, port, stderr: () => stderr };
}

export function kill(child) {
  try { execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}

export async function reload(cdp) {
  await cdp.send("Page.reload", { ignoreCache: true });
  await sleep(500);
  for (let i = 0; i < 100; i++) { if (await cdp.eval("!!window.proto").catch(() => false)) return; await sleep(100); }
  throw new Error("reload: proto not ready");
}

const KEYS = {
  " ": { code: "Space", vk: 32 },
};
export async function typeChar(cdp, ch) {
  const k = KEYS[ch] || { code: /[a-z]/i.test(ch) ? "Key" + ch.toUpperCase() : "", vk: ch.toUpperCase().charCodeAt(0) };
  const base = { key: ch, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...base, text: ch, unmodifiedText: ch });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
export async function pressKey(cdp, key, code, vk, modifiers = 0) {
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
/** Types `text` at a steady pace (one keystroke every `interval` ms, like a fast typist). */
export async function typeText(cdp, text, interval = 100) {
  let next = performance.now();
  for (const ch of text) {
    const wait = next - performance.now();
    if (wait > 0) await sleep(wait);
    next += interval;
    await typeChar(cdp, ch);
  }
}

export function pct(arr, p) {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)];
}
export const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

export function saveJson(name, data) {
  const f = join(RESULTS, name);
  writeFileSync(f, JSON.stringify(data, null, 2));
  return f;
}

export async function screenshot(cdp, file) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  if (file) writeFileSync(join(RESULTS, file), Buffer.from(data, "base64"));
  return data;
}
