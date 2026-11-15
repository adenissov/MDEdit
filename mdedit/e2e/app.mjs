// End-to-end harness (ARCHITECTURE §13.5): WebdriverIO drives the real application through
// tauri-driver and Microsoft Edge WebDriver (the "external" provider of @wdio/tauri-service). Input is
// WebDriver actions — trusted key and pointer events delivered into the webview, not OS input, so no
// other window can receive them; state is read from the page with `execute`.
//
// Setup, once: `cargo install tauri-driver --locked` (or set MDEDIT_TAURI_DRIVER), `npm install` here.
// Then: `node e2e/build.mjs` (the e2e executable, into mdedit/target/e2e) and `node e2e/run.mjs`
// (milestone 4: views and handover) and `node e2e/run5.mjs` (milestone 5: files, windows, recovery).
// Cold start: `powershell -File e2e/coldstart.ps1 -Exe target/e2e/release/mdedit.exe -File <doc>`.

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
  /**
   * `appArgs`: the app's command line, passed as MDEDIT_E2E_ARGS (Edge WebDriver cannot pass one).
   * `env`: more of the app's environment (an `e2e` build's MDEDIT_LOCAL_DATA, MDEDIT_SETTINGS_DIR,
   * MDEDIT_INSTANCE); the WebView2 data folder is the run's own unless `env` names one.
   */
  static async start(appArgs, env = {}) {
    const port = 4600 + Math.floor(Math.random() * 300);
    const own = !env.MDEDIT_WEBVIEW_DATA;
    const data = env.MDEDIT_WEBVIEW_DATA ?? mkdtempSync(join(tmpdir(), "mdedit-e2e-wv2-"));
    // Never the user's recovery copies, settings or running MDEdit: without them in `env`, this
    // session gets its own (inside its WebView2 folder, removed at the end).
    env = { MDEDIT_LOCAL_DATA: join(data, "local"), MDEDIT_SETTINGS_DIR: join(data, "settings"), MDEDIT_INSTANCE: `run-${process.pid}-${port}`, ...env };
    // The clipboard is the user's (BRIEF §4): the app's clipboard commands use a store of their own,
    // unless the real-clipboard checks were asked for (MDEDIT_E2E_CLIPBOARD=1, which saves and
    // restores the clipboard around them).
    env = { MDEDIT_E2E_FAKE_CLIPBOARD: process.env.MDEDIT_E2E_CLIPBOARD === "1" ? "0" : "1", ...env };
    // The app gets its own WebView2 data folder (feature `e2e`), inherited through the drivers.
    const child = spawn(tauriDriver(), ["--port", String(port), "--native-port", String(port + 1), "--native-driver", await edgeDriver()], {
      env: { ...process.env, ...env, MDEDIT_WEBVIEW_DATA: data, MDEDIT_E2E_ARGS: appArgs.join("|") },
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
    return Object.assign(new Driver(), { child, port, data, own, stderr: () => stderr });
  }

  async stop() {
    try {
      execFileSync("taskkill", ["/PID", String(this.child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {}
    if (this.own) await removeDir(this.data);
  }
}

export class App {
  /** Starts the application on `file` (none: an untitled document; an array: several) in a WebDriver session; `exe`: another copy of the e2e executable. */
  static async launch(file, { args = [], env = {}, exe = EXE } = {}) {
    if (!existsSync(exe)) throw new Error(`build the e2e executable first: ${exe}`);
    const files = file === null || file === undefined ? [] : Array.isArray(file) ? file : [file];
    let driver;
    let browser;
    // A second try on another port: the random port (or its neighbour, Edge WebDriver's) can still be
    // held by the session before (milestone 9: "bind() returned an error").
    for (let attempt = 1; !browser; attempt++) {
      driver = await Driver.start([...args, ...files], env).catch((e) => {
        throw new Error(`tauri-driver did not start: ${e.message}`);
      });
      try {
        browser = await remote({ hostname: "127.0.0.1", port: driver.port, logLevel: "error", capabilities: { "tauri:options": { application: exe } } });
      } catch (e) {
        await driver.stop();
        const busy = /bind\(\) returned an error|Only one usage of each socket address/.test(driver.stderr());
        if (attempt >= 2 || !busy) throw new Error(`no WebDriver session: ${e.message}; tauri-driver: ${driver.stderr()}`);
      }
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
    if (this.closed) return;
    this.closed = true;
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

  /** The title of window `label` (the current one by default), as Rust set it. */
  title(label) {
    return this.call((l) => window.__TAURI_INTERNALS__.invoke("plugin:window|title", { label: l ?? window.__TAURI_INTERNALS__.metadata.currentWindow.label }), label ?? null);
  }

  /** The labels of the application's windows. */
  windows() {
    return this.eval(`window.__TAURI_INTERNALS__.invoke("plugin:window|get_all_windows")`);
  }

  /** The label of the window WebDriver talks to. */
  label() {
    return this.eval("window.__TAURI_INTERNALS__.metadata.currentWindow.label");
  }

  /** Makes WebDriver talk to the window `label` (waits for it to appear). */
  async switchTo(label) {
    for (let i = 0; i < 100; i++) {
      for (const h of await this.browser.getWindowHandles()) {
        try {
          await this.browser.switchToWindow(h);
          if ((await this.label()) === label) return true;
        } catch {}
      }
      await sleep(100);
    }
    throw new Error(`no window ${label}`);
  }

  /** Waits until the page of the current window has its editor (after a load or a reload). */
  async ready() {
    for (let i = 0; i < 200; i++) {
      if (await this.eval("!!window.mdedit && !window.mdedit.busy").catch(() => false)) return;
      await sleep(100);
    }
    throw new Error("the editor did not start");
  }

  /** Invokes one of MDEdit's own commands from the page. */
  invoke(cmd, args = {}) {
    return this.call((a) => window.__TAURI_INTERNALS__.invoke(a.cmd, a.args), { cmd, args });
  }

  async screenshot() {
    return Buffer.from(await this.browser.takeScreenshot(), "base64");
  }
}
