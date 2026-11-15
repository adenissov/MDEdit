// End-to-end checks of milestone 9, Windows integration (ARCHITECTURE §12.1–12.5; W-1, W-2, W-4, F-9,
// UI-6, TC-5), on the real application (the e2e build). Isolation (BRIEF §4):
// - The e2e build never uses MDEdit's own registration names. Without MDEDIT_E2E_SHELL it registers
//   the test names under HKCU\Software\MDEditTest\sandbox-<instance>, which the shell never reads.
// - The real-shell section (`shell`) runs only with MDEDIT_E2E_SHELL_TESTS=1: it registers the test
//   ProgID MDEditTest.Document for the test extensions .mdetest / .mdetest2 in the real per-user
//   classes key, takes a snapshot of the per-user shell state before, removes everything afterwards
//   (also on failure: os-shellclean.ps1) and compares the state after with the snapshot.
// - The jump list and the URLs the app would open (Default Apps, the WebView2 download page) go to log
//   files; only MDEDIT_E2E_DEFAULT_APPS=1 lets the shell section open Settings once (and close it).
// - Window geometry lives in each run's own settings folder; monitors that are not there are
//   described through MDEDIT_E2E_MONITORS, never by changing the display settings.

import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { App, EXE, sleep } from "./app.mjs";
import { freshEnv } from "./files.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const KEY = { Enter: "", Escape: "", Control: "", Shift: "", Alt: "" };
const EXTS = [".mdetest", ".mdetest2"];
const PROG_ID = "MDEditTest.Document";
const APP_ID = "MDEdit.Test";

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  return ok;
}

function report(results, log) {
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

async function waitFor(f, ms = 8000, step = 100) {
  for (let t = 0; t < ms; t += step) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
}

/** Runs one of the PowerShell helpers; its last line is JSON. */
function ps(script, args = []) {
  let out;
  try {
    out = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, script), ...args.map(String)], { encoding: "utf8", timeout: 60000 });
  } catch (e) {
    out = String(e.stdout ?? "");
    if (!out.trim()) return { error: String(e.stderr ?? e.message).trim() };
  }
  const line = out.trim().split(/\r?\n/).pop();
  try {
    return JSON.parse(line);
  } catch {
    return { raw: out.trim() };
  }
}

async function keys(app, seq, pause = 150) {
  const actions = seq.flatMap((k) => (k.startsWith("+") && k.length > 1 ? [{ type: "keyDown", value: KEY[k.slice(1)] ?? k.slice(1) }] : k.startsWith("-") && k.length > 1 ? [{ type: "keyUp", value: KEY[k.slice(1)] ?? k.slice(1) }] : [{ type: "keyDown", value: KEY[k] ?? k }, { type: "keyUp", value: KEY[k] ?? k }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

/** Every REG_SZ value under HKCU\<key> as "key|name|data" (`reg query`, independent of the app). */
function regValues(key) {
  let text;
  try {
    text = execFileSync("reg", ["query", `HKCU\\${key}`, "/s"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
  const out = [];
  let cur = "";
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("HKEY_CURRENT_USER\\")) cur = line.slice("HKEY_CURRENT_USER\\".length).trim();
    else if (line.startsWith("    ")) {
      const parts = line.slice(4).split("    ");
      const name = parts[0] === "(Default)" ? "" : parts[0];
      out.push(`${cur}|${name}|${parts.slice(2).join("    ")}`);
    }
  }
  return out.sort();
}

/** What "Register" writes for the test names (the e2e build's `Names`), as `regValues` lists it. */
function expectedValues({ classes, appKey, registered }, exe) {
  const pid = `${classes}\\${PROG_ID}`;
  const cmd = `"${exe}" "%1"`;
  const apps = `${classes}\\Applications\\mdedit-e2etest.exe`;
  const caps = `${appKey}\\Capabilities`;
  const v = [`${pid}||MDEdit test document`, `${pid}|AppUserModelID|${APP_ID}`, `${pid}\\DefaultIcon||${exe},0`, `${pid}\\shell\\open\\command||${cmd}`, `${apps}\\shell\\open\\command||${cmd}`];
  for (const e of EXTS) v.push(`${classes}\\${e}\\OpenWithProgids|${PROG_ID}|`, `${apps}\\SupportedTypes|${e}|`, `${caps}\\FileAssociations|${e}|${PROG_ID}`);
  v.push(`${caps}|ApplicationName|MDEditTest`, `${caps}|ApplicationDescription|MDEdit end-to-end test`, `${registered}|MDEditTest|${caps}`);
  return v.sort();
}

const sandboxNames = (instance) => {
  const root = `Software\\MDEditTest\\sandbox-${instance}`;
  return { root, classes: `${root}\\Classes`, appKey: `${root}\\MDEditTest`, registered: `${root}\\RegisteredApplications` };
};
const SHELL_NAMES = { classes: "Software\\Classes", appKey: "Software\\MDEditTest", registered: "Software\\RegisteredApplications" };

function regDelete(key) {
  try {
    execFileSync("reg", ["delete", `HKCU\\${key}`, "/f"], { stdio: "ignore" });
  } catch {}
  // The tests' parent key goes too once it holds nothing.
  try {
    const left = execFileSync("reg", ["query", "HKCU\\Software\\MDEditTest"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    // (`reg query` prints nothing for a key without values and subkeys.)
    if (left === "" || left === "HKEY_CURRENT_USER\\Software\\MDEditTest") execFileSync("reg", ["delete", "HKCU\\Software\\MDEditTest", "/f"], { stdio: "ignore" });
  } catch {}
}

function readLog(file) {
  return existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.split("\t")) : [];
}

/** Starts an executable directly (as a second launch or the shell would); resolves with its exit code. */
function runExe(exe, args, env, { cwd } = {}) {
  return new Promise((resolve) => {
    const p = spawn(exe, args, { env: { ...process.env, ...env }, stdio: "ignore", cwd });
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {}
      resolve("timeout");
    }, 20000);
    p.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function killImage(name) {
  try {
    execFileSync("taskkill", ["/IM", name, "/T", "/F"], { stdio: "ignore" });
  } catch {}
}

async function waitWindows(app, n, ms = 10000) {
  return waitFor(async () => ((await app.windows()).length === n ? app.windows() : null), ms);
}

// ---- Settings > File types through the page ---------------------------------------------------------

async function openSettings(app) {
  await keys(app, ["+Alt", "f", "-Alt", "g"], 500);
  const el = await app.browser.$(".dialog fieldset.file-types");
  await el.waitForExist({ timeout: 5000 });
  return waitFor(async () => {
    const s = await app.eval("document.querySelector('.reg-status')?.dataset.status ?? null");
    return s && s !== "error" ? s : s === "error" ? "error" : null;
  });
}

const regText = (app) => app.eval("document.querySelector('.reg-status')?.textContent ?? null");

/** A real click on a button of the File types group, then waits until the buttons are enabled again. */
async function clickReg(app, id) {
  const before = await regText(app);
  const el = await app.browser.$(`.dialog button[data-reg="${id}"]`);
  await el.waitForExist({ timeout: 5000 });
  await el.click();
  await waitFor(async () => (await app.eval("!document.querySelector('.dialog button[data-reg=register]').disabled")) && (id === "defaultApps" || (await regText(app)) !== before), 8000);
  await sleep(200);
}

async function closeDialog(app) {
  await keys(app, ["Escape"], 300);
}

const barText = (app, id) => app.call((i) => document.querySelector(`[data-bar="${i}"] span`)?.textContent ?? null, id);

async function clickBar(app, id, key) {
  const el = await app.browser.$(`[data-bar="${id}"] button[data-action="${key}"]`);
  await el.waitForExist({ timeout: 5000 });
  await el.click();
  await sleep(500);
}

// ---- TC-5: the missing WebView2 runtime ----------------------------------------------------------------

export async function runtime(work, log, evidence) {
  const results = [];
  for (const answer of ["no", "yes"]) {
    const env = { ...freshEnv(work, `rt-${answer}`), MDEDIT_E2E_NO_WEBVIEW: "1", MDEDIT_E2E_OPEN_LOG: join(work, `open-${answer}.log`) };
    const p = spawn(EXE, [], { env: { ...process.env, ...env }, stdio: "ignore" });
    const exited = new Promise((resolve) => p.on("exit", (code) => resolve(code)));
    const info = ps("os-dialog.ps1", ["-ProcessId", p.pid, "-Action", answer, ...(evidence && answer === "no" ? ["-Out", join(evidence, "webview-missing.png")] : [])]);
    const code = await Promise.race([exited, sleep(10000).then(() => "timeout")]);
    if (code === "timeout") p.kill();
    const texts = (info.texts ?? []).join(" | ");
    if (answer === "no") {
      check(results, "without WebView2 a native message says what is missing, why, and offers the download page", info.title === "MDEdit" && /WebView2 Runtime is not installed/.test(texts) && texts.includes("https://developer.microsoft.com/microsoft-edge/webview2") && /Open the download page now\?/.test(texts) && /&Yes/.test(texts) && /&No/.test(texts), info);
      check(results, "No: the process ends (exit code 1), opens nothing, and never starts WebView2", code === 1 && readLog(env.MDEDIT_E2E_OPEN_LOG).length === 0 && !existsSync(env.MDEDIT_WEBVIEW_DATA), { code, log: readLog(env.MDEDIT_E2E_OPEN_LOG) });
    } else {
      const opened = readLog(env.MDEDIT_E2E_OPEN_LOG);
      check(results, "Yes: the download page is opened (logged, not shown) and the process ends", code === 1 && opened.length === 1 && opened[0][0] === "open" && opened[0][1] === "https://developer.microsoft.com/microsoft-edge/webview2" && !existsSync(env.MDEDIT_WEBVIEW_DATA), { code, opened });
    }
  }
  return report(results, log);
}

// ---- W-1: Register / Unregister / Default Apps (sandbox keys), F-9: the jump-list calls ---------------

export async function registration(work, log, evidence) {
  const results = [];
  const env = { ...freshEnv(work, "reg"), MDEDIT_E2E_OPEN_LOG: join(work, "open.log"), MDEDIT_E2E_RECENT_LOG: join(work, "recent.log") };
  const n = sandboxNames(env.MDEDIT_INSTANCE);
  const files = ["a.md", "b.md", "c.md"].map((f) => join(work, f));
  for (const f of files) writeFileSync(f, `# ${f.slice(-4)}\r\n\r\nText.\r\n`);
  // Another program's values in the shared keys (in the sandbox), there before.
  execFileSync("reg", ["add", `HKCU\\${n.classes}\\.mdetest`, "/ve", "/d", "Other.Document", "/f"], { stdio: "ignore" });
  execFileSync("reg", ["add", `HKCU\\${n.classes}\\.mdetest\\OpenWithProgids`, "/v", "Other.Document", "/d", "", "/f"], { stdio: "ignore" });
  execFileSync("reg", ["add", `HKCU\\${n.registered}`, "/v", "OtherApp", "/d", "Software\\Other\\Capabilities", "/f"], { stdio: "ignore" });
  const foreign = regValues(n.root);
  const realBefore = [regValues(`Software\\Classes\\${PROG_ID}`), regValues("Software\\Classes\\.mdetest"), regValues("Software\\MDEditTest\\Capabilities")];
  const app = await App.launch(files[0], { env });
  try {
    await app.ready();
    const label = await app.label();
    let s = await openSettings(app);
    check(results, "Settings > File types: not registered", s === "none" && (await regText(app)) === "MDEdit is not registered for .md, .markdown and .txt files.", await regText(app));
    if (evidence) writeFileSync(join(evidence, "settings-file-types.png"), await app.screenshot());
    await clickReg(app, "register");
    const exe = EXE;
    const after = regValues(n.root);
    const expected = [...expectedValues(n, exe), ...foreign].sort();
    check(results, "Register writes exactly the registration's keys and values (and keeps another program's)", JSON.stringify(after) === JSON.stringify(expected), { after, expected });
    check(results, "the page says it is registered and that Settings is open", /^Registered\. Windows Settings is open/.test(await regText(app)), await regText(app));
    let opened = readLog(env.MDEDIT_E2E_OPEN_LOG);
    check(results, "Register opens Windows' Default Apps page for the app (W-1)", opened.length === 1 && opened[0][1] === "ms-settings:defaultapps?registeredAppUser=MDEditTest", opened);
    check(results, "the open file goes to the jump list once registered (F-9)", readLog(env.MDEDIT_E2E_RECENT_LOG).some((l) => l[0] === "recent" && l[1] === APP_ID && l[2] === files[0]), readLog(env.MDEDIT_E2E_RECENT_LOG));
    check(results, "the status is ok", (await app.invoke("registration_status")).status === "ok");
    await clickReg(app, "defaultApps");
    opened = readLog(env.MDEDIT_E2E_OPEN_LOG);
    check(results, "Default Apps… opens the same page again", opened.length === 2 && opened[1][1] === "ms-settings:defaultapps?registeredAppUser=MDEditTest", opened);
    if (evidence) writeFileSync(join(evidence, "settings-file-types-registered.png"), await app.screenshot());
    await closeDialog(app);
    // Opening and saving add to the jump list.
    await app.invoke("e2e_dialog_answer", { answer: { paths: [files[1]] } });
    await keys(app, ["+Control", "o", "-Control"], 300);
    await waitWindows(app, 2);
    await app.switchTo(label);
    const at = await app.call(() => {
      const r = document.querySelector(".ProseMirror p").getBoundingClientRect();
      return { x: r.left + 10, y: r.top + r.height / 2 };
    });
    await app.click(at.x, at.y);
    await keys(app, ["x"], 100);
    await keys(app, ["+Control", "s", "-Control"], 800);
    const recent = readLog(env.MDEDIT_E2E_RECENT_LOG).filter((l) => l[0] === "recent").map((l) => l[2]);
    check(results, "opening a file and saving one add them to the jump list", recent.includes(files[1]) && recent.filter((p) => p === files[0]).length >= 2, recent);
    // Unregister while running.
    s = await openSettings(app);
    check(results, "Settings shows registered", s === "ok");
    await clickReg(app, "unregister");
    check(results, "Unregister: the page says so", /^Unregistered\./.test(await regText(app)), await regText(app));
    check(results, "Unregister removes exactly what Register wrote; another program's values stay", JSON.stringify(regValues(n.root)) === JSON.stringify(foreign), { now: regValues(n.root), foreign });
    check(results, "Unregister empties the jump list", readLog(env.MDEDIT_E2E_RECENT_LOG).some((l) => l[0] === "clear" && l[1] === APP_ID));
    check(results, "Unregister is disabled once unregistered", await app.eval("document.querySelector('.dialog button[data-reg=unregister]').disabled"));
    await closeDialog(app);
    const count = readLog(env.MDEDIT_E2E_RECENT_LOG).length;
    await app.invoke("e2e_dialog_answer", { answer: { paths: [files[2]] } });
    await keys(app, ["+Control", "o", "-Control"], 300);
    await waitWindows(app, 3);
    await sleep(800);
    check(results, "after Unregister (while running) an opened file is not added to the jump list", readLog(env.MDEDIT_E2E_RECENT_LOG).length === count, readLog(env.MDEDIT_E2E_RECENT_LOG).slice(count));
    await app.invoke("recent_clear");
    check(results, "Clear Recently Opened also empties the jump list", readLog(env.MDEDIT_E2E_RECENT_LOG).slice(count).some((l) => l[0] === "clear"));
    const realAfter = [regValues(`Software\\Classes\\${PROG_ID}`), regValues("Software\\Classes\\.mdetest"), regValues("Software\\MDEditTest\\Capabilities")];
    check(results, "nothing was written outside the sandbox key", JSON.stringify(realBefore) === JSON.stringify(realAfter) && realAfter.every((v) => v === null), realAfter);
    check(results, "no page errors", (await app.errors()).length === 0, await app.errors());
  } finally {
    await app.close();
    regDelete(n.root);
  }
  return report(results, log);
}

// ---- W-2: the executable moves; the repair prompt (sandbox keys) --------------------------------------

export async function repair(work, log, evidence) {
  const results = [];
  const env = { ...freshEnv(work, "repair"), MDEDIT_E2E_OPEN_LOG: join(work, "open.log") };
  const n = sandboxNames(env.MDEDIT_INSTANCE);
  const [dirA, dirB, dirC] = ["A", "B", "C"].map((d) => join(work, d));
  mkdirSync(dirA, { recursive: true });
  const exeA = join(dirA, "mdedit.exe");
  const exeB = join(dirB, "mdedit.exe");
  copyFileSync(EXE, exeA);
  const doc = join(work, "doc.md");
  writeFileSync(doc, "# Repair\r\n\r\nText.\r\n");
  try {
    let app = await App.launch(doc, { env, exe: exeA });
    try {
      await app.ready();
      const r = await app.invoke("registration_register", { repair: false });
      check(results, "registered from copy A", r.status === "ok" && regValues(`${n.classes}\\${PROG_ID}\\shell\\open\\command`)?.[0]?.endsWith(`"${exeA}" "%1"`), r);
    } finally {
      await app.close();
    }
    // Move the executable: its folder is renamed.
    await sleep(500);
    renameSync(dirA, dirB);
    app = await App.launch(doc, { env, exe: exeB });
    try {
      await app.ready();
      const bar = await waitFor(() => barText(app, "registration"), 5000);
      check(results, "started from the new place, the first window offers Repair and names the old place (W-2)", bar && bar.includes(exeA) && /Repair the registration/.test(bar), bar);
      const st = await app.invoke("registration_status");
      check(results, "the status is stale, naming the old executable", st.status === "stale" && st.registeredExe === exeA && st.exe === exeB, st);
      if (evidence) writeFileSync(join(evidence, "repair-bar.png"), await app.screenshot());
      await clickBar(app, "registration", "button.repair");
      const done = await waitFor(async () => ((await barText(app, "registration"))?.startsWith("Repaired") ? barText(app, "registration") : null), 5000);
      check(results, "Repair rewrites the paths: the bar says so, the registration is this copy's", !!done && (await app.invoke("registration_status")).status === "ok" && JSON.stringify(regValues(n.root)) === JSON.stringify(expectedValues(n, exeB)), { done, now: regValues(n.root) });
      check(results, "Repair does not open Settings (the user's default-app choice stays); the first Register did", readLog(env.MDEDIT_E2E_OPEN_LOG).length === 1, readLog(env.MDEDIT_E2E_OPEN_LOG));
      // A second launch while running: its window has no repair bar.
      const second = join(work, "second.md");
      writeFileSync(second, "# Second\r\n");
      const label = await app.label();
      const code = await runExe(exeB, [second], env);
      const two = await waitWindows(app, 2);
      if (two) {
        await app.switchTo(two.find((l) => l !== label));
        await app.ready();
        check(results, "a later window has no repair bar", code === 0 && !(await barText(app, "registration")));
      } else check(results, "a later window has no repair bar", false, "no second window");
    } finally {
      await app.close();
    }
    app = await App.launch(doc, { env, exe: exeB });
    try {
      await app.ready();
      await sleep(800);
      check(results, "after the repair, a new start offers nothing", !(await barText(app, "registration")));
    } finally {
      await app.close();
    }
    // A second copy (B stays): copy C offers Repair too.
    mkdirSync(dirC, { recursive: true });
    copyFileSync(exeB, join(dirC, "mdedit.exe"));
    app = await App.launch(doc, { env, exe: join(dirC, "mdedit.exe") });
    try {
      await app.ready();
      const bar = await waitFor(() => barText(app, "registration"), 5000);
      check(results, "another copy of the executable is offered the repair as well", bar && bar.includes(exeB), bar);
      // Unregister from that copy; the bar's repair after that would register C (not clicked).
      const r = await app.invoke("registration_unregister");
      check(results, "Unregister from another copy removes the registration", r.status === "none" && JSON.stringify(regValues(n.root) ?? []) === "[]", regValues(n.root));
    } finally {
      await app.close();
    }
  } finally {
    regDelete(n.root);
  }
  return report(results, log);
}

// ---- UI-6: size and position, monitors, DPI ------------------------------------------------------------

const win = (title) => ps("os-window.ps1", ["-Title", title]);
const winRect = (app, label) => app.call(async (l) => {
  const i = window.__TAURI_INTERNALS__;
  const p = await i.invoke("plugin:window|outer_position", { label: l });
  const s = await i.invoke("plugin:window|outer_size", { label: l });
  return { x: p.x, y: p.y, width: s.width, height: s.height };
}, label);
const winCall = (app, cmd, label, value) => app.call((a) => window.__TAURI_INTERNALS__.invoke(`plugin:window|${a.cmd}`, a.value === undefined ? { label: a.label } : { label: a.label, value: a.value }), { cmd, label, value });
const storedWindow = (env) => {
  try {
    return JSON.parse(readFileSync(join(env.MDEDIT_SETTINGS_DIR, "mdedit-settings.json"), "utf8")).window ?? null;
  } catch {
    return null;
  }
};
const writeStored = (env, window) => {
  mkdirSync(env.MDEDIT_SETTINGS_DIR, { recursive: true });
  writeFileSync(join(env.MDEDIT_SETTINGS_DIR, "mdedit-settings.json"), JSON.stringify({ version: 1, window }));
};
const near = (a, b, d = 2) => Math.abs(a - b) <= d;
const sameRect = (a, b) => a && b && near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height);

export async function geometry(work, log) {
  const results = [];
  const env = freshEnv(work, "geo");
  const title = "geo-a.md";
  const fileA = join(work, title);
  const fileB = join(work, "geo-b.md");
  writeFileSync(fileA, "# Geometry\r\n");
  writeFileSync(fileB, "# Geometry B\r\n");
  let app = await App.launch(fileA, { env });
  let wa;
  let rect;
  let scale = 1;
  try {
    await app.ready();
    const w = win(title);
    wa = w.primary;
    check(results, "the process is per-monitor DPI aware (v2) (UI-6)", w.awareness === 2 && w.perMonitorV2 === true, w);
    check(results, "with nothing stored, the first window is centred on the primary monitor's work area", near(w.x, wa.x + Math.floor((wa.width - w.width) / 2), 3) && near(w.y, wa.y + Math.floor((wa.height - w.height) / 2), 3), { w, wa });
    const label = await app.label();
    // Move and resize the way the user's drag ends: the window's own position and size.
    await winCall(app, "set_position", label, { Physical: { x: wa.x + 150, y: wa.y + 120 } });
    await winCall(app, "set_size", label, { Physical: { width: 900, height: 600 } });
    await sleep(1300);
    rect = await winRect(app, label);
    const stored = storedWindow(env);
    check(results, "a move and a resize are stored (outer rectangle, physical pixels)", stored && sameRect(stored, rect) && rect.x === wa.x + 150 && stored.maximized === false, { stored, rect });
    // A new window is offset from the open one.
    scale = (w.dpi ?? 96) / 96;
    await keys(app, ["+Control", "n", "-Control"], 300);
    const two = await waitWindows(app, 2);
    await sleep(600);
    const other = two?.find((l) => l !== label);
    const r2 = other ? await winRect(app, other) : null;
    const step = Math.round(32 * scale);
    check(results, `a new window opens offset by ${step} pixels from the open one`, r2 && near(r2.x, rect.x + step) && near(r2.y, rect.y + step) && near(r2.width, rect.width), { r2, rect });
    // Exit closes the windows in order: the last one closed gives the next start its place.
    await app.invoke("app_exit").catch(() => null);
    await sleep(2500);
    const last = storedWindow(env);
    check(results, "on Exit the last window closed is stored", r2 && sameRect(last, r2), { last, r2 });
    if (r2) rect = r2;
  } finally {
    await app.close();
  }
  // The next start: the stored rectangle.
  app = await App.launch(fileA, { env });
  try {
    await app.ready();
    const w = win(title);
    check(results, "the next start opens the window where it was, in its size", sameRect(w, rect), { w, rect });
    const label = await app.label();
    await winCall(app, "maximize", label);
    await sleep(1300);
    const stored = storedWindow(env);
    check(results, "maximizing is stored; the normal rectangle stays the one it returns to", stored?.maximized === true && sameRect(stored, rect), stored);
    await winCall(app, "minimize", label);
    await sleep(1300);
    check(results, "minimizing stores nothing", JSON.stringify(storedWindow(env)) === JSON.stringify(stored), storedWindow(env));
    await winCall(app, "maximize", label);
    await sleep(300);
  } finally {
    await app.close();
  }
  app = await App.launch(fileA, { env });
  try {
    await app.ready();
    const w = win(title);
    check(results, "a window closed maximized opens maximized", w.maximized === true, w);
    await winCall(app, "unmaximize", await app.label());
    await sleep(800);
    check(results, "restoring it gives the stored normal rectangle", sameRect(win(title), rect), { now: win(title), rect });
  } finally {
    await app.close();
  }
  // A monitor that has gone: the window was on a second monitor to the right.
  const second = `${wa.x + wa.width},${wa.y},1920,1040,1`;
  const primary = `${wa.x},${wa.y},${wa.width},${wa.height},${scale}`;
  const off = { x: wa.x + wa.width + 300, y: wa.y + 100, width: 1000, height: 700, maximized: false };
  writeStored(env, off);
  app = await App.launch(fileA, { env: { ...env, MDEDIT_E2E_MONITORS: `${primary};${second}` } });
  try {
    await app.ready();
    check(results, "with the second monitor present, the window goes back onto it", sameRect(win(title), off), win(title));
  } finally {
    await app.close();
  }
  writeStored(env, off);
  app = await App.launch(fileA, { env: { ...env, MDEDIT_E2E_MONITORS: primary } });
  try {
    await app.ready();
    const w = win(title);
    check(results, "after that monitor is gone, the window opens on the primary monitor, centred, in its size", near(w.x, wa.x + Math.floor((wa.width - 1000) / 2), 3) && near(w.y, wa.y + Math.floor((wa.height - 700) / 2), 3) && near(w.width, 1000) && near(w.height, 700), { w, wa });
  } finally {
    await app.close();
  }
  // A title bar above the screen; a window larger than the work area.
  writeStored(env, { x: wa.x + 100, y: wa.y - 400, width: 900, height: 600, maximized: false });
  app = await App.launch(fileA, { env });
  try {
    await app.ready();
    const w = win(title);
    check(results, "a window whose title bar was above the screen comes back where it can be grabbed", w.y >= wa.y && w.x >= wa.x && near(w.width, 900), w);
  } finally {
    await app.close();
  }
  writeStored(env, { x: wa.x, y: wa.y, width: wa.width + 600, height: wa.height + 400, maximized: false });
  app = await App.launch(fileA, { env });
  try {
    await app.ready();
    const w = win(title);
    check(results, "a stored size larger than the work area is limited to it", w.width <= wa.width + 1 && w.height <= wa.height + 1 && w.x >= wa.x - 1 && w.y >= wa.y - 1, { w, wa });
  } finally {
    await app.close();
  }
  return report(results, log);
}

// ---- sequences: a second launch while a dialog is open -------------------------------------------------

export async function sequences(work, log) {
  const results = [];
  const env = freshEnv(work, "seq");
  const a = join(work, "seq-a.md");
  const b = join(work, "seq-b.md");
  writeFileSync(a, "# A\r\n");
  writeFileSync(b, "# B\r\n");
  const app = await App.launch(a, { env });
  try {
    await app.ready();
    const label = await app.label();
    await openSettings(app);
    const code = await runExe(EXE, [b], env);
    const two = await waitWindows(app, 2);
    check(results, "a second launch while the Settings dialog is open hands its file over and exits", code === 0 && !!two, { code, two });
    await app.switchTo(label);
    check(results, "the dialog in the first window stays open and working", await app.eval("!!document.querySelector('.dialog fieldset.file-types')"));
    await closeDialog(app);
    if (two) {
      await app.switchTo(two.find((l) => l !== label));
      await app.ready();
      check(results, "the new window shows the file, without a dialog", (await app.title()) === "seq-b.md - MDEdit" && !(await app.eval("!!document.querySelector('.dialog')")), await app.title());
    }
  } finally {
    await app.close();
  }
  return report(results, log);
}

// ---- the real shell: Open with, the ProgID's open command, move and repair (opt-in) ---------------------

/** Line-set differences between two snapshots (os-hkcu-snapshot.ps1). */
function snapshotDiff(a, b) {
  const read = (p) => {
    if (!existsSync(p)) return [];
    const buf = readFileSync(p);
    const s = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8");
    const out = [];
    let key = "";
    let cur = "";
    for (const raw of s.replace(/^﻿/, "").split(/\r?\n/)) {
      cur = cur.endsWith("\\") ? cur.slice(0, -1) + raw.trim() : raw;
      if (cur.endsWith("\\")) continue;
      if (cur.startsWith("[")) {
        key = cur;
        out.push(cur);
      } else if (cur) out.push(`${key} ${cur}`);
      cur = "";
    }
    return out;
  };
  const files = ["classes.reg", "regapps.reg", "fileexts.reg", "recentdocs.reg", "toasts.reg", "mdedittest.reg", "recent.txt", "AutomaticDestinations.txt", "CustomDestinations.txt"];
  const out = {};
  for (const f of files) {
    const A = new Set(read(join(a, f)));
    const B = new Set(read(join(b, f)));
    out[f] = { removed: [...A].filter((x) => !B.has(x)), added: [...B].filter((x) => !A.has(x)) };
  }
  return out;
}

/** Hides the user's name and SID in evidence lines; keeps only key and value names, never data. */
function sanitize(line) {
  const user = process.env.USERNAME ?? "\u0000";
  let s = line.replace(/^(\[[^\]]*\])( "?[^"=]*"?=).*$/, "$1$2…");
  s = s.split(user).join("<user>").replace(/S-1-5-21-[\d-]+/g, "<sid>");
  return s.slice(0, 240);
}

/** The test registration's values in the real per-user keys. */
function shellValues() {
  const keys = [`Software\\Classes\\${PROG_ID}`, ...EXTS.map((e) => `Software\\Classes\\${e}`), "Software\\Classes\\Applications\\mdedit-e2etest.exe", "Software\\MDEditTest"];
  const regApps = (regValues("Software\\RegisteredApplications") ?? []).filter((v) => v.split("|")[1] === "MDEditTest");
  return [...keys.flatMap((k) => regValues(k) ?? []), ...regApps].sort();
}

export async function shell(work, log, evidence) {
  const results = [];
  if (process.env.MDEDIT_E2E_SHELL_TESTS !== "1") {
    log("  (skipped: set MDEDIT_E2E_SHELL_TESTS=1 to run the real-shell checks)");
    return results;
  }
  const leftovers = ps("os-shellclean.ps1", []);
  check(results, "nothing of the tests was registered before", (leftovers.removed ?? []).length === 0, leftovers);
  const snapBefore = join(work, "snap-before");
  const snapAfter = join(work, "snap-after");
  ps("os-hkcu-snapshot.ps1", ["-Out", snapBefore]);
  const dirA = join(work, "A");
  const dirB = join(work, "B");
  mkdirSync(dirA, { recursive: true });
  const exeA = join(dirA, "mdedit-e2etest.exe");
  const exeB = join(dirB, "mdedit-e2etest.exe");
  copyFileSync(EXE, exeA);
  const base = freshEnv(work, "shell");
  const env = { ...base, MDEDIT_E2E_SHELL: "1", MDEDIT_E2E_OPEN_LOG: join(work, "open.log"), MDEDIT_E2E_RECENT_LOG: join(work, "recent.log"), MDEDIT_E2E_FAKE_CLIPBOARD: "1" };
  const defaultApps = process.env.MDEDIT_E2E_DEFAULT_APPS === "1";
  // Processes the shell starts get the test's environment from this file (an e2e build only).
  writeFileSync(join(dirA, "mdedit-e2e-env.json"), JSON.stringify(env, null, 1));
  const docs = ["doc1", "doc2", "doc3"].map((d) => join(work, `${d}.mdetest`));
  for (const d of docs) writeFileSync(d, `# ${d.slice(-12)}\r\n\r\nOpened through the shell.\r\n`);
  let app;
  try {
    const settingsBefore = ps("os-settingsapp.ps1", ["-Action", "state"]);
    const realOpen = defaultApps && !settingsBefore.running;
    app = await App.launch(join(work, "doc0.md"), { env: { ...env, ...(realOpen ? { MDEDIT_E2E_REAL_OPEN: "1" } : {}) }, exe: exeA });
    await app.ready();
    const label = await app.label();
    await openSettings(app);
    await clickReg(app, "register");
    const written = shellValues();
    check(results, "Register (real per-user classes key, test names) writes exactly the registration", JSON.stringify(written) === JSON.stringify(expectedValues(SHELL_NAMES, exeA)), written);
    if (realOpen) {
      const shown = await waitFor(async () => ps("os-settingsapp.ps1", ["-Action", "state"]).window || null, 15000);
      await sleep(2500);
      if (evidence && shown) ps("os-settingsapp.ps1", ["-Action", "shot", "-Out", join(evidence, "default-apps-settings.png")]);
      check(results, "Register opens Windows Settings at the app's Default Apps page (seen once, then closed)", !!shown);
      ps("os-settingsapp.ps1", ["-Action", "close"]);
      await sleep(1500);
      if (ps("os-settingsapp.ps1", ["-Action", "state"]).running) killImage("SystemSettings.exe");
    } else if (defaultApps) log("  (Default Apps page not opened: Settings was already open)");
    await closeDialog(app);
    const cmd = ps("os-shell.ps1", ["-Action", "command", "-ProgId", PROG_ID]);
    check(results, "the shell resolves the ProgID's open command to this executable", cmd.command === `"${exeA}" "%1"`, cmd);
    const handlers = ps("os-shell.ps1", ["-Action", "handlers", "-Ext", ".mdetest"]);
    const mine = (handlers.handlers ?? []).find((h) => h.name?.toLowerCase() === exeA.toLowerCase());
    check(results, "File Explorer's \"Open with\" lists the app for the type (W-1)", !!mine, handlers);
    // "Open with" > the app, as Explorer invokes it: the file opens in the running MDEdit.
    const ow = ps("os-shell.ps1", ["-Action", "openWith", "-Ext", ".mdetest", "-Handler", exeA, "-File", docs[0]]);
    let wins = await waitWindows(app, 2, 15000);
    let t = null;
    if (wins) {
      await app.switchTo(wins.find((l) => l !== label));
      await app.ready();
      t = await app.title();
    }
    check(results, "Open with > the app opens the file in the running MDEdit (single instance, W-4)", ow.ok && t === "doc1.mdetest - MDEdit", { ow, t });
    // The registered open command, as a double-click runs it once the user made it the default.
    const ex = ps("os-shell.ps1", ["-Action", "exec", "-ProgId", PROG_ID, "-File", docs[1]]);
    const known = new Set(wins ?? [label]);
    wins = await waitWindows(app, 3, 15000);
    t = null;
    if (wins) {
      await app.switchTo(wins.find((l) => !known.has(l)));
      await app.ready();
      t = await app.title();
    }
    check(results, "the ProgID's open command (a double-click) opens the file in MDEdit", ex.ok && t === "doc2.mdetest - MDEdit", { ex, t });
    check(results, "the jump-list calls name the files under the test AppUserModelID (logged only)", readLog(env.MDEDIT_E2E_RECENT_LOG).filter((l) => l[0] === "recent" && l[1] === APP_ID).map((l) => l[2]).some((p) => p === docs[0]), readLog(env.MDEDIT_E2E_RECENT_LOG));
    await app.close();
    app = null;
    killImage("mdedit-e2etest.exe");
    // Move the executable.
    await sleep(800);
    renameSync(dirA, dirB);
    const stale = ps("os-shell.ps1", ["-Action", "exec", "-ProgId", PROG_ID, "-File", docs[2]]);
    check(results, "after the move the registered command fails (the shell names the old place)", stale.ok === false && ps("os-shell.ps1", ["-Action", "command", "-ProgId", PROG_ID]).command === `"${exeA}" "%1"`, stale);
    app = await App.launch(join(work, "doc0.md"), { env, exe: exeB });
    await app.ready();
    const labelB = await app.label();
    const bar = await waitFor(() => barText(app, "registration"), 5000);
    check(results, "started from the new place: the repair prompt names the old place", bar?.includes(exeA), bar);
    await clickBar(app, "registration", "button.repair");
    check(results, "Repair: the shell now resolves the command to the new place", ps("os-shell.ps1", ["-Action", "command", "-ProgId", PROG_ID]).command === `"${exeB}" "%1"`);
    const ex3 = ps("os-shell.ps1", ["-Action", "exec", "-ProgId", PROG_ID, "-File", docs[2]]);
    wins = await waitWindows(app, 2, 15000);
    t = null;
    if (wins) {
      await app.switchTo(wins.find((l) => l !== labelB));
      await app.ready();
      t = await app.title();
    }
    check(results, "after the repair, opening the file through the shell works again", ex3.ok && t === "doc3.mdetest - MDEdit", { ex3, t });
    await app.switchTo(labelB);
    await openSettings(app);
    await clickReg(app, "unregister");
    await closeDialog(app);
    const gone = ps("os-shell.ps1", ["-Action", "command", "-ProgId", PROG_ID]);
    const handlersAfter = ps("os-shell.ps1", ["-Action", "handlers", "-Ext", ".mdetest"]);
    check(results, "Unregister: the shell knows the ProgID no more, Open with no longer lists the app", !gone.command && !(handlersAfter.handlers ?? []).some((h) => h.name?.toLowerCase().includes("mdedit-e2etest")), { gone, handlersAfter });
    check(results, "no page errors", (await app.errors()).length === 0, await app.errors());
  } finally {
    if (app) await app.close();
    killImage("mdedit-e2etest.exe");
    await sleep(500);
    const cleaned = ps("os-shellclean.ps1", ["-Work", work]);
    log(`  cleanup: ${JSON.stringify(cleaned)}`);
    ps("os-hkcu-snapshot.ps1", ["-Out", snapAfter]);
    const diff = snapshotDiff(snapBefore, snapAfter);
    const ours = /MDEditTest|mdetest|mdedit-e2etest|MDEdit\.Test|c78fc428f29e618e/i;
    const oursLeft = Object.values(diff).flatMap((d) => [...d.removed, ...d.added]).filter((l) => ours.test(l));
    const lines = [];
    for (const [f, d] of Object.entries(diff)) {
      lines.push(`== ${f}: ${d.removed.length} removed, ${d.added.length} added`);
      for (const l of d.removed) lines.push(`  - ${sanitize(l)}`);
      for (const l of d.added) lines.push(`  + ${sanitize(l)}`);
    }
    if (evidence) writeFileSync(join(evidence, "shell-state-diff.txt"), `Per-user shell state before the shell section and after its cleanup (os-hkcu-snapshot.ps1; key and value names only)\n${lines.join("\n")}\n`);
    check(results, "after the cleanup nothing of the tests is left in the per-user shell state", oursLeft.length === 0, oursLeft.map(sanitize));
    const changedKeys = Object.entries(diff).filter(([, d]) => d.removed.length + d.added.length > 0).map(([f]) => f);
    check(results, "the per-user keys and lists the tests touch are as before (other changes listed in the evidence)", ["regapps.reg", "fileexts.reg", "recentdocs.reg", "toasts.reg", "mdedittest.reg", "recent.txt"].every((f) => !changedKeys.includes(f)), changedKeys);
    try {
      rmSync(dirB, { recursive: true, force: true });
    } catch {}
  }
  return report(results, log);
}
