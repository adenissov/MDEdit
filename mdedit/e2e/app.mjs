// End-to-end harness (ARCHITECTURE §13.5): starts the real application, built with the `e2e`
// feature, and drives its window over WebView2's DevTools protocol (CDP). Input is sent as trusted
// key and mouse events into the webview (not OS input, so no other window can receive it); state is
// read from the page.
//
// Build the e2e executable (it goes to target/e2e, the shipped target/release/mdedit.exe is untouched):
//   cd mdedit && CARGO_TARGET_DIR=target/e2e node ui/scripts/tauri.mjs build --no-bundle --features e2e

import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const EXE = process.env.MDEDIT_E2E_EXE ?? join(ROOT, "target", "e2e", "release", "mdedit.exe");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      } else if (msg.method) (this.handlers.get(msg.method) ?? []).forEach((h) => h(msg.params));
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, h) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(h);
  }
}

const KEYS = {
  Enter: { code: "Enter", vk: 13, text: "\r" },
  Backspace: { code: "Backspace", vk: 8 },
  Delete: { code: "Delete", vk: 46 },
  Home: { code: "Home", vk: 36 },
  End: { code: "End", vk: 35 },
  ArrowLeft: { code: "ArrowLeft", vk: 37 },
  ArrowRight: { code: "ArrowRight", vk: 39 },
  ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowDown: { code: "ArrowDown", vk: 40 },
  "/": { code: "Slash", vk: 191 },
};

export class App {
  /** Starts the application on `file` (and `args`), and connects to its page. */
  static async launch(file, { args = [], port = 9350 + Math.floor(Math.random() * 400) } = {}) {
    if (!existsSync(EXE)) throw new Error(`build the e2e executable first: ${EXE}`);
    const data = mkdtempSync(join(tmpdir(), "mdedit-e2e-wv2-"));
    const child = spawn(EXE, [...args, ...(file ? [file] : [])], {
      env: { ...process.env, MDEDIT_CDP_PORT: String(port), MDEDIT_WEBVIEW_DATA: data },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    let target;
    for (let i = 0; i < 200 && !target; i++) {
      await sleep(150);
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        target = list.find((t) => t.type === "page" && /tauri\.localhost/.test(t.url));
      } catch {}
    }
    if (!target) {
      App.kill(child);
      throw new Error("no DevTools target; stderr: " + stderr);
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    const app = new App(child, new CDP(ws), data);
    app.console = [];
    app.cdp.on("Runtime.consoleAPICalled", (p) => app.console.push(`${p.type}: ${p.args.map((a) => a.value ?? a.description).join(" ")}`));
    app.cdp.on("Runtime.exceptionThrown", (p) => app.console.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
    await app.cdp.send("Runtime.enable");
    await app.cdp.send("Page.enable");
    for (let i = 0; i < 200; i++) {
      if (await app.eval("!!window.mdedit").catch(() => false)) break;
      await sleep(100);
    }
    if (!(await app.eval("!!window.mdedit"))) throw new Error("the editor did not start: " + app.console.join("\n"));
    return app;
  }

  constructor(child, cdp, data) {
    this.child = child;
    this.cdp = cdp;
    this.data = data;
  }

  static kill(child) {
    try {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {}
  }

  async close() {
    try {
      this.cdp.ws.close();
    } catch {}
    App.kill(this.child);
    await sleep(500);
    try {
      rmSync(this.data, { recursive: true, force: true });
    } catch {}
  }

  /** Evaluates an expression in the page (CSP eval rule kept, 4-prototype P7). */
  async eval(expr) {
    const r = await this.cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, allowUnsafeEvalBlockedByCSP: false });
    if (r.exceptionDetails) throw new Error("page exception: " + JSON.stringify(r.exceptionDetails).slice(0, 800));
    return r.result.value;
  }

  /** Evaluates `fn(arg)` in the page; `fn` is serialized. */
  call(fn, arg) {
    return this.eval(`(${fn.toString()})(${JSON.stringify(arg ?? null)})`);
  }

  /** Waits until no toggle or save is under way. */
  async idle() {
    for (let i = 0; i < 300; i++) {
      if (await this.eval("!window.mdedit.busy")) return;
      await sleep(20);
    }
    throw new Error("the editor stayed busy");
  }

  /** A key press; `mods`: 2 = Ctrl, 8 = Shift. */
  async key(key, mods = 0) {
    // Letters and digits have their own virtual key; other characters are typed as text only.
    const k = KEYS[key] ?? (/^[a-z0-9]$/i.test(key) ? { code: /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : `Digit${key}`, vk: key.toUpperCase().charCodeAt(0) } : key === " " ? { code: "Space", vk: 32 } : { code: "", vk: 0 });
    const base = { key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: mods };
    const text = mods & 2 ? undefined : k.text ?? (key.length === 1 ? key : undefined);
    await this.cdp.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) });
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  /** Types text as key presses. */
  async type(text) {
    for (const ch of text) {
      await this.key(ch === "\n" ? "Enter" : ch);
      await sleep(15);
    }
  }

  /** Ctrl+/, then waits for the toggle to finish. */
  async toggle() {
    await this.key("/", 2);
    await sleep(50);
    await this.idle();
    await sleep(150);
  }

  async click(x, y) {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await this.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
    }
    await sleep(80);
  }

  async wheel(x, y, deltaY) {
    await this.cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
    await sleep(120);
  }

  /** The window title, as Rust set it. */
  title() {
    return this.eval(`window.__TAURI_INTERNALS__.invoke("plugin:window|title", { label: "doc-1" })`);
  }

  async screenshot() {
    const { data } = await this.cdp.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  }
}
