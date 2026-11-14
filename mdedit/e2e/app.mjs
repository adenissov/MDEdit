// End-to-end harness (ARCHITECTURE §13.5): WebdriverIO drives the real application through
// tauri-driver and Microsoft Edge WebDriver (the "external" provider of @wdio/tauri-service). Input is
// WebDriver actions — trusted key and pointer events delivered into the webview, not OS input, so no
// other window can receive them; state is read from the page with `execute`.
//
// Setup, once: `cargo install tauri-driver --locked` (or set MDEDIT_TAURI_DRIVER), `npm install` here.
// Then: `node e2e/build.mjs` (the e2e executable, into mdedit/target/e2e) and `node e2e/run.mjs`.

import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { remote } from "webdriverio";
import { edgeDriver, tauriDriver } from "./drivers.mjs";
import { EXE, ROOT } from "./paths.mjs";

export { EXE, ROOT };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEY = { Enter: "", Backspace: "", Delete: "", Control: "", Shift: "", Home: "", End: "" };

/** Removes a folder, retrying while WebView2 still holds files in it. */
export async function removeDir(dir) {
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    try {
      rmSync(dir, { recursive: true, force: true });
      if (!existsSync(dir)) return true;
    } catch {}
  }
  console.error(`could not remove ${dir}`);
  return false;
}

/** A tauri-driver for one application session. */
export class Driver {
  /** `appArgs`: the app's command line, passed as MDEDIT_E2E_ARGS (Edge WebDriver cannot pass one). */
  static async start(appArgs) {
    const port = 4600 + Math.floor(Math.random() * 300);
    const data = mkdtempSync(join(tmpdir(), "mdedit-e2e-wv2-"));
    // The app gets its own WebView2 data folder (feature `e2e`), inherited through the drivers.
    const child = spawn(tauriDriver(), ["--port", String(port), "--native-port", String(port + 1), "--native-driver", await edgeDriver()], {
      env: { ...process.env, MDEDIT_WEBVIEW_DATA: data, MDEDIT_E2E_ARGS: appArgs.join("|") },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/status`)).ok) break;
      } catch {}
      await sleep(100);
    }
    return Object.assign(new Driver(), { child, port, data, stderr: () => stderr });
  }

  async stop() {
    try {
      execFileSync("taskkill", ["/PID", String(this.child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {}
    await removeDir(this.data);
  }
}

export class App {
  /** Starts the application on `file` (with `args`) in a WebDriver session. */
  static async launch(file, { args = [] } = {}) {
    if (!existsSync(EXE)) throw new Error(`build the e2e executable first: ${EXE}`);
    const driver = await Driver.start([...args, file]).catch((e) => {
      throw new Error(`tauri-driver did not start: ${e.message}`);
    });
    let browser;
    try {
      browser = await remote({ hostname: "127.0.0.1", port: driver.port, logLevel: "error", capabilities: { "tauri:options": { application: EXE } } });
    } catch (e) {
      await driver.stop();
      throw new Error(`no WebDriver session: ${e.message}; tauri-driver: ${driver.stderr()}`);
    }
    const app = new App(browser, driver);
    for (let i = 0; i < 200 && !(await app.eval("!!window.mdedit").catch(() => false)); i++) await sleep(100);
    if (!(await app.eval("!!window.mdedit"))) throw new Error("the editor did not start");
    await app.eval(`(() => { window.__errors = []; addEventListener("error", (e) => __errors.push(String(e.message))); addEventListener("unhandledrejection", (e) => __errors.push(String(e.reason?.message ?? e.reason))); })()`);
    return app;
  }

  constructor(browser, driver) {
    this.browser = browser;
    this.driver = driver;
  }

  async close() {
    try {
      await this.browser.deleteSession();
    } catch {}
    await this.driver.stop();
  }

  /** Evaluates an expression in the page. */
  eval(expr) {
    return this.browser.execute(`return (async () => (${expr}))()`);
  }

  /** Evaluates `fn(arg)` in the page. */
  call(fn, arg) {
    return this.browser.execute(`return (async () => (${fn.toString()})(arguments[0]))()`, arg ?? null);
  }

  /** Errors the page logged (exceptions in the editor). */
  async errors() {
    return this.eval("window.__errors ?? []");
  }

  /** Waits until no toggle or save is under way. */
  async idle() {
    for (let i = 0; i < 300; i++) {
      if (await this.eval("!window.mdedit.busy")) return;
      await sleep(20);
    }
    throw new Error("the editor stayed busy");
  }

  /** A key press; `ctrl`/`shift` hold the modifier. */
  async key(key, { ctrl = false, shift = false } = {}) {
    const k = KEY[key] ?? key;
    const actions = [];
    if (ctrl) actions.push({ type: "keyDown", value: KEY.Control });
    if (shift) actions.push({ type: "keyDown", value: KEY.Shift });
    actions.push({ type: "keyDown", value: k }, { type: "keyUp", value: k });
    if (shift) actions.push({ type: "keyUp", value: KEY.Shift });
    if (ctrl) actions.push({ type: "keyUp", value: KEY.Control });
    await this.browser.performActions([{ type: "key", id: "keyboard", actions }]);
    await this.browser.releaseActions();
  }

  /** Types text as key presses (a line break is Enter). */
  async type(text) {
    for (const ch of text) {
      await this.key(ch === "\n" ? "Enter" : ch);
      await sleep(15);
    }
  }

  /** Ctrl+/, then waits for the toggle to finish. */
  async toggle() {
    await this.key("/", { ctrl: true });
    await sleep(50);
    await this.idle();
    await sleep(150);
  }

  /** A left click at viewport coordinates (CSS pixels). */
  async click(x, y) {
    await this.browser.performActions([
      {
        type: "pointer",
        id: "mouse",
        parameters: { pointerType: "mouse" },
        actions: [
          { type: "pointerMove", origin: "viewport", x: Math.round(x), y: Math.round(y), duration: 0 },
          { type: "pointerDown", button: 0 },
          { type: "pointerUp", button: 0 },
        ],
      },
    ]);
    await this.browser.releaseActions();
    await sleep(80);
  }

  /** The window title, as Rust set it. */
  title() {
    return this.eval(`window.__TAURI_INTERNALS__.invoke("plugin:window|title", { label: "doc-1" })`);
  }

  async screenshot() {
    return Buffer.from(await this.browser.takeScreenshot(), "base64");
  }
}
