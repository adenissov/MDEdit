// End-to-end flows of milestone 5 (ARCHITECTURE §13.5): files. Flow 1 (open, save, bytes unchanged),
// flow 6 (external change, reload, conflict, undo of the reload), flow 7 (crash recovery after a kill
// of the process and of the render process), the close prompt (F-7), a UTF-16 CRLF round trip,
// Save As with an encoding, Reopen with encoding, several windows and the single instance.
//
// Input is WebDriver actions (trusted key and pointer events into the page). Closing a window is a
// WM_CLOSE posted to it (`os-close.ps1`), the message its close button sends; no OS input is sent.
// Native file dialogs cannot be driven through WebDriver: an `e2e` build takes their answers from
// `e2e_dialog_answer` (never in the shipped executable). What is checked is read from the disk and
// from the page independently of the app's own logic where possible.

import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { App, EXE, ROOT, removeDir, sleep } from "./app.mjs";
import { pageFindInFormatted, pageFindInRaw } from "./flows.mjs";

const corpus = (p) => join(ROOT, "corpus", p);
const HERE = join(ROOT, "e2e");

/** An environment of its own for one or more launches: WebView2, local data (recovery), settings, single-instance id. */
export function freshEnv(work, name) {
  const base = join(work, `env-${name}`);
  mkdirSync(base, { recursive: true });
  return {
    MDEDIT_WEBVIEW_DATA: join(base, "wv2"),
    MDEDIT_LOCAL_DATA: join(base, "local"),
    MDEDIT_SETTINGS_DIR: join(base, "settings"),
    MDEDIT_INSTANCE: `${name}-${randomUUID()}`,
  };
}

/** Process ids of the e2e executable. */
function appPids() {
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command", `Get-Process mdedit -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${EXE.replace(/'/g, "''")}' } | ForEach-Object { $_.Id }`], { encoding: "utf8" });
    return out.split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

async function waitNoApp(ms = 10000) {
  for (let t = 0; t < ms; t += 200) {
    if (appPids().length === 0) return true;
    await sleep(200);
  }
  return false;
}

function killApp() {
  for (const pid of appPids()) {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } catch {}
  }
}

/** WM_CLOSE to the window whose title contains `title` (the close button's message). */
function closeWindow(title) {
  try {
    return execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "os-close.ps1"), "-Title", title], { encoding: "utf8" }).trim();
  } catch (e) {
    return String(e.stdout ?? e.message).trim();
  }
}

/** Runs the executable directly (a second launch: the single instance forwards it). Resolves with its exit code. */
function launchDirect(args, env) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(EXE, args, { env: { ...process.env, ...env }, stdio: "ignore" });
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {}
      resolve({ code: "timeout", ms: Date.now() - t0 });
    }, 15000);
    p.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, ms: Date.now() - t0 });
    });
  });
}

async function waitFor(f, ms = 8000, step = 100) {
  for (let t = 0; t < ms; t += step) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
}

const dialogText = (app) => app.eval(`document.querySelector(".dialog p")?.textContent ?? null`);
const barText = (app, id) => app.call((i) => document.querySelector(`[data-bar="${i}"] span`)?.textContent ?? null, id);
const docText = (app) => app.eval(`window.mdedit.controller.active === "pm" ? window.mdedit.pmView.state.doc.textContent : window.mdedit.cmView.state.doc.toString()`);

/** A real click on the dialog button `id`. */
async function clickDialog(app, id) {
  const el = await app.browser.$(`.dialog button[data-id="${id}"]`);
  await el.waitForExist({ timeout: 5000 });
  await el.click();
  await sleep(150);
}

/** A real click on the action `key` of bar `id`. */
async function clickBar(app, id, key) {
  const el = await app.browser.$(`[data-bar="${id}"] button[data-action="${key}"]`);
  await el.waitForExist({ timeout: 5000 });
  await el.click();
  await sleep(200);
}

/** Clicks into occurrence `n` of `word` in the formatted view and types `text`. */
async function typeAtWord(app, word, n, text) {
  const at = await app.call(pageFindInFormatted, { word, n });
  if (!at) throw new Error(`word ${word} not found`);
  await app.click(at.x, at.y);
  await app.type(text);
}

/** Real clicks: the element `anchor`, then each menu item by its text, in order. */
async function menuPick(app, anchor, texts) {
  await (await app.browser.$(anchor)).click();
  const bare = (s) => s.trim().replace(/…$/, "");
  for (const text of texts) {
    await sleep(150);
    // Milestone 6: an item holds a check mark, its text and its shortcut or sub-menu arrow.
    const items = await app.browser.$$(".menu [role^=menuitem] .text");
    let hit = null;
    for (const it of items) if (bare(await it.getText()) === bare(text)) hit = it;
    if (!hit) throw new Error(`no menu item "${text}"`);
    await hit.click();
  }
  await sleep(200);
}

async function save(app) {
  await app.key("s", { ctrl: true });
  await sleep(150);
  await app.idle();
  await sleep(150);
}

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  return ok;
}

// ---- F4: the close prompt (F-7) ---------------------------------------------------------------------

export async function closePrompt(work, log) {
  const results = [];
  const file = join(work, "close-test.md");
  copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), file);
  const original = readFileSync(file);
  const env = freshEnv(work, "close");

  // Cancel keeps the window and its edits; Don't Save closes and leaves the file as it was.
  let app = await App.launch(file, { env });
  try {
    await app.ready();
    await typeAtWord(app, "simple", 0, " EDITED");
    check(results, "dirty after typing", (await app.title()).startsWith("*"));
    closeWindow("close-test.md");
    const prompt = await waitFor(() => dialogText(app));
    check(results, "close of a dirty window asks", prompt === "Do you want to save changes to close-test.md?", prompt);
    await clickDialog(app, "cancel");
    check(results, "Cancel keeps the window and the edits", (await docText(app)).includes("EDITED") && appPids().length === 1);
    closeWindow("close-test.md");
    await waitFor(() => dialogText(app));
    await clickDialog(app, "dontSave");
    check(results, "Don't Save closes the window (and the app)", await waitNoApp());
    check(results, "Don't Save leaves the file as it was", Buffer.compare(readFileSync(file), original) === 0);
  } finally {
    await app.close();
  }

  // Save saves, then closes.
  app = await App.launch(file, { env });
  try {
    await app.ready();
    await typeAtWord(app, "simple", 0, " SAVED");
    closeWindow("close-test.md");
    await waitFor(() => dialogText(app));
    await clickDialog(app, "save");
    check(results, "Save closes the window", await waitNoApp());
    const text = readFileSync(file, "utf8");
    check(results, "Save wrote the edit", text.includes("SAVED") && text.replace(" SAVED", "") === original.toString("utf8"), `${text.length} vs ${original.toString("utf8").length}`);
  } finally {
    await app.close();
  }

  // A clean window closes without a question.
  app = await App.launch(file, { env });
  try {
    await app.ready();
    closeWindow("close-test.md");
    check(results, "a clean window closes without a prompt", await waitNoApp());
  } finally {
    await app.close();
  }

  // An untitled document: Save goes through Save As.
  const untitled = join(work, "from-untitled.md");
  app = await App.launch(null, { env });
  try {
    await app.ready();
    const box = await app.eval(`(() => { const r = window.mdedit.pmView.dom.getBoundingClientRect(); return { x: r.left + 60, y: r.top + 40 }; })()`);
    await app.click(box.x, box.y);
    await app.type("Written in an untitled window");
    closeWindow("Untitled");
    await waitFor(() => dialogText(app));
    check(results, "untitled: the prompt names it", (await dialogText(app)) === "Do you want to save changes to Untitled?");
    await app.invoke("e2e_dialog_answer", { answer: { path: untitled } });
    await clickDialog(app, "save");
    check(results, "untitled: Save As, then closed", await waitNoApp());
    check(results, "untitled: new file is UTF-8 without BOM, CRLF, ends with a line ending", existsSync(untitled) && readFileSync(untitled, "latin1") === "Written in an untitled window\r\n", existsSync(untitled) ? JSON.stringify(readFileSync(untitled, "latin1")) : "missing");
  } finally {
    await app.close();
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- flow 1: open, save, the bytes are unchanged -------------------------------------------------------

export async function flow1(work, files, log) {
  const results = [];
  const env = freshEnv(work, "flow1");
  const dir = join(work, "flow1");
  mkdirSync(dir, { recursive: true });
  const BATCH = 8;
  for (let i = 0; i < files.length; i += BATCH) {
    const batch = files.slice(i, i + BATCH).map((f) => {
      const to = join(dir, basename(f));
      copyFileSync(corpus(f), to);
      return { src: f, path: to, bytes: readFileSync(to) };
    });
    // All of them on one command line: one window each (W-3).
    const app = await App.launch(batch.map((b) => b.path), { env });
    try {
      const labels = await waitFor(async () => {
        const l = await app.windows();
        return l.length === batch.length ? l : null;
      }, 20000);
      check(results, `batch ${i / BATCH + 1}: one window per file`, labels, JSON.stringify(await app.windows()));
      for (const label of labels ?? []) {
        await app.switchTo(label);
        await app.ready();
        const title = await app.title();
        const b = batch.find((x) => title.startsWith(basename(x.path) + " - "));
        if (!b) {
          check(results, `window ${label} shows one of the files`, false, title);
          continue;
        }
        await save(app);
        const same = Buffer.compare(readFileSync(b.path), b.bytes) === 0;
        const t2 = await app.title();
        check(results, `${b.src}: clean title, save, bytes unchanged`, !title.startsWith("*") && same && !t2.startsWith("*"), `${title} / ${same ? "same" : "DIFFER"}`);
      }
      await app.invoke("app_exit");
      check(results, `batch ${i / BATCH + 1}: Exit closes every clean window`, await waitNoApp());
    } finally {
      await app.close();
      killApp();
    }
  }
  const failed = results.filter((r) => !r.ok);
  log(`  ${results.length - failed.length} of ${results.length} checks ok`);
  for (const r of failed) log(`  FAIL ${r.name}: ${r.detail}`);
  return results;
}

/** F5: attributes, alternate data streams and creation time survive a save from the window. */
export async function metadata(work, log) {
  const results = [];
  const file = join(work, "meta.md");
  copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), file);
  writeFileSync(file + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\n");
  const ps = (cmd) => execFileSync("powershell", ["-NoProfile", "-Command", cmd], { encoding: "utf8" }).trim();
  const lit = file.replace(/'/g, "''");
  ps(`(Get-Item -LiteralPath '${lit}').Attributes = 'Hidden, Archive'; (Get-Item -LiteralPath '${lit}' -Force).CreationTime = '2020-01-02 03:04:05'`);
  const app = await App.launch(file, { env: freshEnv(work, "meta") });
  try {
    await app.ready();
    await typeAtWord(app, "simple", 0, " META");
    await save(app);
    const attrs = ps(`(Get-Item -LiteralPath '${lit}' -Force).Attributes.ToString()`);
    const created = ps(`(Get-Item -LiteralPath '${lit}' -Force).CreationTime.ToString('yyyy-MM-dd HH:mm:ss')`);
    const stream = existsSync(file + ":Zone.Identifier") ? readFileSync(file + ":Zone.Identifier", "latin1") : null;
    check(results, "saved", readFileSync(file, "utf8").includes("META"));
    check(results, "hidden attribute kept", attrs.includes("Hidden"), attrs);
    check(results, "creation time kept", created === "2020-01-02 03:04:05", created);
    check(results, "alternate data stream kept", stream === "[ZoneTransfer]\r\nZoneId=3\r\n", JSON.stringify(stream));
    check(results, "no temporary file left", readdirSync(work).filter((n) => n.includes("mdedit-tmp")).length === 0);
  } finally {
    await app.close();
    killApp();
    try {
      ps(`(Get-Item -LiteralPath '${lit}' -Force).Attributes = 'Archive'`);
    } catch {}
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- flow 6: external change, reload, conflict --------------------------------------------------------

export async function flow6(work, log) {
  const results = [];
  const file = join(work, "flow6.md");
  copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), file);
  const original = readFileSync(file, "utf8");
  const app = await App.launch(file, { env: freshEnv(work, "flow6") });
  try {
    await app.ready();
    await sleep(500);
    // Changed outside while the document is clean: the reload bar.
    writeFileSync(file, original + "\nAppended by another program.\n");
    const bar1 = await waitFor(() => barText(app, "disk"));
    check(results, "external change: the reload bar appears", bar1 === "flow6.md has been changed by another program.", bar1);
    // Review F11: typing turns it into the conflict warning, undoing turns it back.
    await typeAtWord(app, "simple", 0, "X");
    check(results, "review F11: typing turns the bar into the conflict warning", (await barText(app, "disk"))?.includes("unsaved changes"), await barText(app, "disk"));
    await app.key("z", { ctrl: true });
    await sleep(150);
    check(results, "review F11: undoing turns it back", (await barText(app, "disk")) === "flow6.md has been changed by another program.", await barText(app, "disk"));
    await clickBar(app, "disk", "button.reload");
    await app.idle();
    check(results, "Reload shows the new content, clean", (await docText(app)).includes("Appended by another program.") && !(await app.title()).startsWith("*"));
    // With unsaved edits: the conflict bar.
    await typeAtWord(app, "simple", 0, " MINE");
    writeFileSync(file, original + "\nSecond change outside.\n");
    const bar2 = await waitFor(async () => ((await barText(app, "disk"))?.includes("unsaved changes") ? barText(app, "disk") : null));
    check(results, "external change with unsaved edits: the conflict bar", !!bar2, bar2);
    await clickBar(app, "disk", "button.reloadDiscard");
    await app.idle();
    const afterReload = await docText(app);
    check(results, "Reload (discard my changes) shows the file", afterReload.includes("Second change outside.") && !afterReload.includes("MINE") && !(await app.title()).startsWith("*"));
    // The reload is undoable: Ctrl+Z brings the discarded edits back.
    await app.key("z", { ctrl: true });
    await sleep(150);
    const undone = await docText(app);
    check(results, "Ctrl+Z after the reload brings the edits back (dirty)", undone.includes("MINE") && !undone.includes("Second change outside.") && (await app.title()).startsWith("*"));
    // Keep mine, then Save: the conflict is asked about before anything is written.
    writeFileSync(file, original + "\nThird change outside.\n");
    await waitFor(async () => ((await barText(app, "disk"))?.includes("unsaved changes") ? true : null));
    await clickBar(app, "disk", "button.keepMine");
    await app.key("s", { ctrl: true });
    const conflict = await waitFor(() => dialogText(app));
    check(results, "Save after Keep mine asks before overwriting", conflict?.includes("has been changed by another program"), conflict);
    check(results, "nothing written while asking", readFileSync(file, "utf8").includes("Third change outside."));
    await clickDialog(app, "overwrite");
    await app.idle();
    const written = readFileSync(file, "utf8");
    check(results, "Overwrite writes mine", written.includes("MINE") && !written.includes("Third change outside.") && !(await app.title()).startsWith("*"));
    // Our own save is not reported as an external change.
    await sleep(1200);
    check(results, "own save not reported", !(await barText(app, "disk")));
    // Deleted outside: the document stays, counts as unsaved; Save creates the file again.
    unlinkSync(file);
    const bar3 = await waitFor(() => barText(app, "disk"));
    check(results, "deleted outside: the bar, and the title shows *", bar3?.includes("deleted") && (await app.title()).startsWith("*"), bar3);
    // Review DI-5: after a reload of the page (a renderer crash) the document is still unsaved and
    // the bar is back; Rust keeps the state.
    await app.eval("(window.__beforeReload = true, setTimeout(() => location.reload(), 50), true)");
    let reloaded = false;
    for (let i = 0; i < 100 && !reloaded; i++) {
      await sleep(100);
      reloaded = await app.eval("!!window.mdedit && !window.__beforeReload && !!window.mdedit.files").catch(() => false);
    }
    const goneBar = reloaded ? await waitFor(() => barText(app, "disk")) : null;
    const goneDirty = reloaded && (await app.eval("window.mdedit.controller.dirty"));
    check(results, "review DI-5: after a page reload the deleted file's document is still unsaved, with the bar", reloaded && goneBar?.includes("deleted") && goneDirty && (await app.title()).startsWith("*"), `${reloaded} ${goneBar} ${goneDirty} ${await app.title()}`);
    await clickBar(app, "disk", "button.save");
    await app.idle();
    check(results, "Save re-creates the file", existsSync(file) && readFileSync(file, "utf8").includes("MINE") && !(await app.title()).startsWith("*"));
    // Renamed outside: Follow the new name.
    const renamed = join(work, "flow6-renamed.md");
    await sleep(500);
    execFileSync("cmd", ["/c", "move", "/y", file, renamed], { stdio: "ignore" });
    const bar4 = await waitFor(async () => ((await barText(app, "disk"))?.includes("renamed") ? barText(app, "disk") : null));
    check(results, "renamed outside: the bar names the new name", bar4?.includes("flow6-renamed.md"), bar4);
    if (bar4) {
      await clickBar(app, "disk", "button.followName");
      await sleep(300);
      check(results, "Follow the new name: title, clean", (await app.title()) === "flow6-renamed.md - MDEdit", await app.title());
    }
    // Review F3: renamed again, and changed at the new name by another program before Follow.
    const again = join(work, "flow6-again.md");
    await sleep(500);
    execFileSync("cmd", ["/c", "move", "/y", renamed, again], { stdio: "ignore" });
    await waitFor(async () => ((await barText(app, "disk"))?.includes("flow6-again.md") ? true : null));
    writeFileSync(again, readFileSync(again, "utf8") + "\nAdded at the new name.\n");
    await sleep(400);
    await clickBar(app, "disk", "button.followName");
    await sleep(400);
    const bar5 = await barText(app, "disk");
    check(results, "review F3: Follow onto a file changed there shows the conflict bar, still unsaved", bar5?.includes("unsaved changes") && (await app.title()) === "*flow6-again.md - MDEdit", `${bar5} / ${await app.title()}`);
    await app.key("s", { ctrl: true });
    const q3 = await waitFor(() => dialogText(app));
    check(results, "review F3: Ctrl+S asks before overwriting", q3?.includes("has been changed by another program"), q3);
    if (q3) await clickDialog(app, "cancel");
    check(results, "review F3: the other program's change is still there", readFileSync(again, "utf8").includes("Added at the new name."));
    const errors = await app.errors();
    check(results, "no page errors", errors.length === 0, errors.join(" | "));
  } finally {
    await app.close();
    killApp();
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- flow 7: crash recovery --------------------------------------------------------------------------

function recoveryCopies(env) {
  const root = join(env.MDEDIT_LOCAL_DATA, "recovery");
  if (!existsSync(root)) return [];
  return readdirSync(root).map((id) => ({ id, content: existsSync(join(root, id, "content.md")) ? readFileSync(join(root, id, "content.md"), "utf8") : null }));
}

/**
 * The render processes of the e2e application's WebView2: children with `--type=renderer` of the
 * WebView2 browser process whose parent is the application. (Edge WebDriver gives the browser its own
 * user-data folder, so the process tree, not the folder, tells them from other programs' WebView2.)
 */
function rendererPids() {
  const apps = appPids();
  if (apps.length === 0) return [];
  const out = execFileSync(
    "powershell",
    ["-NoProfile", "-Command", `$all = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'"; $b = $all | Where-Object { @(${apps.join(",")}) -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }; $all | Where-Object { $b -contains $_.ParentProcessId -and $_.CommandLine -like '*--type=renderer*' -and $_.CommandLine -notlike '*--extension-process*' } | ForEach-Object { $_.ProcessId }`],
    { encoding: "utf8" },
  );
  return out.split(/\s+/).filter(Boolean).map(Number);
}

export async function flow7(work, log, shots = null) {
  const results = [];
  const file = join(work, "flow7.md");
  copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), file);
  const original = readFileSync(file);
  const env = freshEnv(work, "flow7");
  // An edit, a wait past the 3 s checkpoint, then the process is killed.
  let app = await App.launch(file, { env });
  try {
    await app.ready();
    await typeAtWord(app, "simple", 0, " RECOVERED");
    await sleep(4500);
    const copies = recoveryCopies(env);
    check(results, "a recovery copy within 3 s of the last change", copies.length === 1 && copies[0].content?.includes("RECOVERED"), JSON.stringify(copies.map((c) => c.id)));
    check(results, "the file itself is untouched", Buffer.compare(readFileSync(file), original) === 0);
    killApp();
    check(results, "process killed", await waitNoApp());
  } finally {
    await app.close();
  }
  check(results, "after the crash the file is still untouched", Buffer.compare(readFileSync(file), original) === 0);
  // The next start offers it; Restore brings the edit back, unsaved.
  app = await App.launch(null, { env });
  try {
    await app.ready();
    const offer = await waitFor(() => app.eval(`document.querySelector(".recovery-row strong")?.textContent ?? null`));
    check(results, "the next start offers the document", offer === "flow7.md", offer);
    await clickDialog(app, "all");
    await sleep(500);
    await app.ready();
    const text = await docText(app);
    check(results, "Restore: the edit is back, in the untitled window, unsaved", text.includes("RECOVERED") && (await app.title()) === "*flow7.md - MDEdit", await app.title());
    check(results, "Restore wrote nothing to the file", Buffer.compare(readFileSync(file), original) === 0);
    check(results, "the restored bar", !!(await barText(app, "restored")));
    await app.key("z", { ctrl: true });
    await sleep(200);
    check(results, "Ctrl+Z shows the file as it is on disk (clean)", !(await docText(app)).includes("RECOVERED") && !(await app.title()).startsWith("*"));
    await app.key("y", { ctrl: true });
    await sleep(200);
    check(results, "Ctrl+Y brings the recovered edit back", (await docText(app)).includes("RECOVERED"));
    closeWindow("flow7.md");
    await waitFor(() => dialogText(app));
    await clickDialog(app, "dontSave");
    check(results, "Don't Save closes", await waitNoApp());
    check(results, "a normal close leaves no recovery copy", recoveryCopies(env).length === 0, JSON.stringify(recoveryCopies(env)));
    check(results, "the file was never written", Buffer.compare(readFileSync(file), original) === 0);
  } finally {
    await app.close();
    killApp();
  }
  // Only the render process dies: the window reloads with the last checkpoint.
  app = await App.launch(file, { env });
  try {
    await app.ready();
    await typeAtWord(app, "simple", 0, " RENDERER");
    await sleep(4500);
    await app.eval("window.__beforeCrash = true");
    const pids = rendererPids();
    check(results, "the window's render process found", pids.length >= 1, JSON.stringify(pids));
    for (const pid of pids) {
      try {
        execFileSync("taskkill", ["/PID", String(pid), "/F"], { stdio: "ignore" });
      } catch {}
    }
    await sleep(4000);
    // WebDriver keeps answering "tab crashed" for this page once its renderer died, so the reloaded
    // page is checked from outside: the window title (Rust sets it from the page's dirty flag), a
    // picture of the window, and a save by a real Ctrl+S (sent only while the window is in front).
    const title = execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${appPids()[0]}).MainWindowTitle`], { encoding: "utf8" }).trim();
    check(results, "after a render-process crash the reloaded page has the unsaved edit back", title === "*flow7.md - MDEdit", title);
    if (shots) execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "os-shot.ps1"), "-Title", "flow7.md", "-Out", join(shots, "flow7-after-renderer-crash.png")], { stdio: "ignore" });
    check(results, "the file was never written", Buffer.compare(readFileSync(file), original) === 0);
    const sent = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "os-keys.ps1"), "-Title", "flow7.md", "-Keys", "^s"], { encoding: "utf8" }).trim();
    const saved = await waitFor(async () => (readFileSync(file, "utf8").includes("RENDERER") ? true : null), 5000);
    check(results, "Ctrl+S in the reloaded page saves the recovered edit", sent === "sent" && saved, sent);
  } finally {
    await app.close();
    killApp();
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- UTF-16 with CRLF: byte-for-byte round trips --------------------------------------------------------

function decodeUtf16(b) {
  const le = b[0] === 0xff && b[1] === 0xfe;
  const be = b[0] === 0xfe && b[1] === 0xff;
  const body = le || be ? b.subarray(2) : b;
  const order = be || (!le && body[0] === 0 && body[1] !== 0) ? "be" : "le";
  const sw = Buffer.from(body);
  if (order === "be") sw.swap16();
  return { bom: le || be, order, text: sw.toString("utf16le") };
}

export async function utf16(work, log) {
  const results = [];
  for (const src of ["c6/utf16le-bom-crlf-final.md", "c6/utf16be-crlf-final.md"]) {
    const file = join(work, basename(src));
    copyFileSync(corpus(src), file);
    const original = readFileSync(file);
    const before = decodeUtf16(original);
    const app = await App.launch(file, { env: freshEnv(work, "utf16") });
    try {
      await app.ready();
      const status = await app.eval(`[document.querySelector(".status .encoding").textContent, document.querySelector(".status .eol").textContent]`);
      check(results, `${src}: status bar shows the encoding and CRLF`, status[0] === (src.includes("le") ? "UTF-16 LE" : "UTF-16 BE") && status[1] === "CRLF", JSON.stringify(status));
      // Open, edit, undo all, save: the same bytes.
      await typeAtWord(app, "emphasis", 0, " typed");
      await app.key("End");
      await app.key("Enter");
      await app.type("A new paragraph");
      check(results, `${src}: dirty after edits`, (await app.title()).startsWith("*"));
      for (let i = 0; i < 20 && (await app.eval("window.mdedit.controller.dirty")); i++) {
        await app.key("z", { ctrl: true });
        await sleep(40);
      }
      await save(app);
      check(results, `${src}: edit, undo all, save: byte-identical`, Buffer.compare(readFileSync(file), original) === 0);
      // Edit and save: still UTF-16 in the same byte order, the same BOM rule, CRLF everywhere, only the edit changed.
      await typeAtWord(app, "emphasis", 0, " typed");
      await app.key("End");
      await app.key("Enter");
      await app.type("A new paragraph");
      await save(app);
      const after = decodeUtf16(readFileSync(file));
      const lone = after.text.replace(/\r\n/g, "").match(/[\r\n]/g);
      check(results, `${src}: saved as UTF-16 ${before.order.toUpperCase()}, BOM ${before.bom ? "kept" : "still none"}`, after.order === before.order && after.bom === before.bom);
      check(results, `${src}: CRLF everywhere`, !lone, JSON.stringify(after.text));
      const expected = before.text.replace("emph typedasis", "").replace("*emphasis*.", "*emph typedasis*.\r\n\r\nA new paragraph");
      const plainBefore = before.text.split("\r\n");
      const plainAfter = after.text.split("\r\n");
      const unchangedLines = plainBefore.filter((l) => !l.includes("emphasis")).every((l) => plainAfter.includes(l));
      check(results, `${src}: only the edited block changed`, unchangedLines && after.text.includes("typed") && after.text.includes("A new paragraph"), JSON.stringify(after.text));
      void expected;
      check(results, `${src}: clean after the save`, !(await app.title()).startsWith("*"));
    } finally {
      await app.close();
      killApp();
    }
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- Save As with an encoding, unmappable characters, Reopen with encoding -----------------------------

export async function encodings(work, log) {
  const results = [];
  const env = freshEnv(work, "enc");
  // Save As UTF-16 LE from an untitled document: a BOM, CRLF (B9, F-4).
  const out = join(work, "saved-as-utf16.md");
  let app = await App.launch(null, { env });
  try {
    await app.ready();
    const box = await app.eval(`(() => { const r = window.mdedit.pmView.dom.getBoundingClientRect(); return { x: r.left + 60, y: r.top + 40 }; })()`);
    await app.click(box.x, box.y);
    await app.type("Hello world");
    await app.invoke("e2e_dialog_answer", { answer: { path: out, encoding: "utf-16le" } });
    await app.key("s", { ctrl: true, shift: true });
    await sleep(300);
    await app.idle();
    const b = existsSync(out) ? readFileSync(out) : Buffer.alloc(0);
    check(results, "Save As UTF-16 LE writes a BOM and CRLF", b.length > 2 && b[0] === 0xff && b[1] === 0xfe && b.subarray(2).toString("utf16le") === "Hello world\r\n", JSON.stringify(b.subarray(0, 8)));
    check(results, "the window is bound to the new file", (await app.title()) === "saved-as-utf16.md - MDEdit", await app.title());
    check(results, "the status bar shows UTF-16 LE", (await app.eval(`document.querySelector(".status .encoding").textContent`)) === "UTF-16 LE");
    // Save with encoding UTF-8 (to the same file): no BOM (B9).
    await app.eval(`window.mdedit.files.saveWithEncoding("utf-8")`);
    await app.idle();
    check(results, "Save with encoding UTF-8 writes no BOM", readFileSync(out, "latin1") === "Hello world\r\n");
    // Save As cancelled: nothing written.
    await app.invoke("e2e_dialog_answer", { answer: { cancel: true } });
    await app.key("s", { ctrl: true, shift: true });
    await sleep(300);
    check(results, "Save As cancelled: nothing happens", readFileSync(out, "latin1") === "Hello world\r\n" && !(await dialogText(app)));
  } finally {
    await app.close();
    killApp();
  }
  // A character windows-1252 cannot hold: the question, then UTF-8 without BOM.
  const cp = join(work, "cp1252.md");
  copyFileSync(corpus("c6/cp1252-crlf-final.md"), cp);
  const cpOriginal = readFileSync(cp);
  app = await App.launch(cp, { env });
  try {
    await app.ready();
    const enc = await app.eval(`document.querySelector(".status .encoding").textContent`);
    check(results, "cp1252 file detected as the ANSI code page", enc === "windows-1252", enc);
    await typeAtWord(app, "emphasis", 0, " Ω");
    await app.key("s", { ctrl: true });
    const q = await waitFor(() => dialogText(app));
    check(results, "unmappable character: asks", q?.includes("Ω"), q);
    check(results, "nothing written while asking", Buffer.compare(readFileSync(cp), cpOriginal) === 0);
    await clickDialog(app, "utf8");
    await app.idle();
    const saved = readFileSync(cp);
    check(results, "Save as UTF-8: UTF-8 without BOM, the character kept", saved[0] !== 0xef && saved.toString("utf8").includes("Ω") && saved.toString("utf8").includes("é"));
  } finally {
    await app.close();
    killApp();
  }
  // Reopen with encoding: a windows-1251 file shown as windows-1252 becomes Cyrillic.
  const ru = join(work, "cp1251.md");
  copyFileSync(corpus("c6/cp1251-lf-final.md"), ru);
  app = await App.launch(ru, { env });
  try {
    await app.ready();
    await menuPick(app, ".status .encoding", ["Reopen with Encoding…", "windows-1251"]);
    await sleep(500);
    await app.ready();
    const text = await docText(app);
    const enc = await app.eval(`document.querySelector(".status .encoding").textContent`);
    check(results, "Reopen with windows-1251 (status-bar menu): Cyrillic text, status bar", text.includes("Привет") && enc === "windows-1251", `${enc}: ${text.slice(0, 80)}`);
    check(results, "reopened document is clean", !(await app.title()).startsWith("*"));
    // Review F2: Save with encoding UTF-8 (status-bar menu), another program changes the file,
    // Reload: the file is read as the UTF-8 it now is.
    await menuPick(app, ".status .encoding", ["Save with Encoding…", "UTF-8"]);
    await app.idle();
    check(results, "Save with encoding UTF-8 writes UTF-8", readFileSync(ru, "utf8").includes("Привет"));
    await sleep(500);
    writeFileSync(ru, readFileSync(ru, "utf8") + "\nПривет мир\n");
    await waitFor(() => barText(app, "disk"));
    await clickBar(app, "disk", "button.reload");
    await app.idle();
    const reloaded = await docText(app);
    const enc2 = await app.eval(`document.querySelector(".status .encoding").textContent`);
    check(results, "review F2: Reload after the save reads UTF-8, not windows-1251", reloaded.includes("Привет мир") && enc2 === "UTF-8", `${enc2}: ${reloaded.slice(-40)}`);
  } finally {
    await app.close();
    killApp();
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- several windows, the single instance, the command line, recent files ----------------------------------

export async function windows(work, log) {
  const results = [];
  const env = freshEnv(work, "win");
  const names = ["win-a.md", "win-b.md", "win-c.md", "win-d.md"];
  const paths = names.map((n) => {
    const p = join(work, n);
    copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), p);
    return p;
  });
  const app = await App.launch(paths[0], { env });
  try {
    await app.ready();
    const first = await app.label();
    // A second launch hands its file over and exits.
    const second = await launchDirect([paths[1]], env);
    check(results, "a second launch exits at once", second.code === 0 && second.ms < 8000, JSON.stringify(second));
    const two = await waitFor(async () => ((await app.windows()).length === 2 ? app.windows() : null));
    check(results, "its file opens in a new window of the first process", two && appPids().length === 1, JSON.stringify(two));
    // The same file again: no new window.
    const again = await launchDirect([paths[0]], env);
    await sleep(1500);
    check(results, "a file that is already open is not opened twice", again.code === 0 && (await app.windows()).length === 2);
    // A relative path from the second launch's folder; --raw.
    const rel = await new Promise((resolve) => {
      const p = spawn(EXE, ["--raw", names[2]], { env: { ...process.env, ...env }, cwd: work, stdio: "ignore" });
      p.on("exit", (code) => resolve(code));
    });
    const three = await waitFor(async () => ((await app.windows()).length === 3 ? app.windows() : null));
    check(results, "a relative path is taken from the second launch's folder", rel === 0 && !!three);
    if (three) {
      const label = three.find((l) => l !== first && !two.includes(l));
      await app.switchTo(label);
      await app.ready();
      check(results, "--raw from a second launch opens in raw view", (await app.eval("window.mdedit.controller.active")) === "cm" && (await app.title()) === "win-c.md - MDEdit", await app.title());
    }
    // Ctrl+N: an untitled window; Ctrl+O there loads the file into it (untouched untitled).
    await app.switchTo(first);
    await app.key("n", { ctrl: true });
    const four = await waitFor(async () => ((await app.windows()).length === 4 ? app.windows() : null));
    check(results, "Ctrl+N opens a new window", !!four);
    if (four) {
      const untitled = four.find((l) => !three?.includes(l));
      await app.switchTo(untitled);
      await app.ready();
      check(results, "the new window is untitled", (await app.title()) === "Untitled - MDEdit", await app.title());
      await app.invoke("e2e_dialog_answer", { answer: { paths: [paths[3]] } });
      await app.key("o", { ctrl: true });
      await sleep(800);
      await app.ready();
      check(results, "Ctrl+O in an untouched untitled window loads the file there", (await app.title()) === "win-d.md - MDEdit" && (await app.windows()).length === 4, await app.title());
    }
    const recent = await app.invoke("recent_list");
    const listed = recent.items.map((i) => i.name);
    check(results, "recent files: newest first", listed[0] === "win-d.md" && names.every((n) => listed.includes(n)), JSON.stringify(listed));
    // Exit closes every window; the process ends.
    await app.invoke("app_exit");
    check(results, "Exit closes all clean windows", await waitNoApp());
  } finally {
    await app.close();
    killApp();
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- the large-file path (F-10, B19) ----------------------------------------------------------------

export async function large(work, log) {
  const results = [];
  const file = join(work, "large.md");
  const prose = readFileSync(corpus("c7/prose-2m.md"));
  // Just over 2 MiB (2,097,152 bytes): opens in raw view.
  writeFileSync(file, Buffer.concat([prose, prose.subarray(0, 2097152 + 1000 - prose.length)]));
  const original = readFileSync(file);
  const app = await App.launch(file, { env: freshEnv(work, "large") });
  try {
    await app.ready();
    check(results, `${original.length} bytes: opens in raw view with the large-file bar`, (await app.eval("window.mdedit.controller.active")) === "cm" && !!(await barText(app, "large")) && (await app.eval("document.querySelector('.status .mode').textContent")).startsWith("Raw"));
    const at = await app.call(pageFindInRaw, { word: "the", n: 3 });
    await app.click(at.x, at.y);
    await app.type("LARGEEDIT");
    await save(app);
    const saved = readFileSync(file);
    check(results, "an edit in raw view saves only that change", saved.length === original.length + 9 && saved.toString("latin1").replace("LARGEEDIT", "") === original.toString("latin1") && !(await app.title()).startsWith("*"));
    const t0 = Date.now();
    await app.key("/", { ctrl: true });
    await sleep(100);
    for (let i = 0; i < 600 && (await app.eval("window.mdedit.busy")); i++) await sleep(50);
    const ms = Date.now() - t0;
    const pm = await app.eval("window.mdedit.controller.active === 'pm' && window.mdedit.pmView.state.doc.textContent.includes('LARGEEDIT')");
    check(results, `Ctrl+/ switches to the formatted view (${ms} ms)`, pm);
  } finally {
    await app.close();
    killApp();
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- the native dialogs: Save As with its encoding box, Open, "not responding" ---------------------

/** The native dialog the application shows (os-dialog.ps1), answered with `action`. */
function osDialog(pid, action, out = "") {
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "os-dialog.ps1"), "-ProcessId", String(pid), "-Action", action];
  if (out) args.push("-Out", out);
  try {
    return JSON.parse(execFileSync("powershell", args, { encoding: "utf8" }).trim().split(/\r?\n/).pop());
  } catch (e) {
    return { error: String(e.message).slice(0, 200) };
  }
}

export async function native(work, log, shots = null) {
  const results = [];
  const file = join(work, "native.md");
  copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), file);
  const original = readFileSync(file);
  const env = freshEnv(work, "native");
  const app = await App.launch(file, { env });
  try {
    await app.ready();
    const pid = appPids()[0];
    // Save As: the real dialog (no e2e answer queued), with its encoding box; cancelled.
    await app.eval(`(window.__dlg = "pending", window.__TAURI_INTERNALS__.invoke("doc_save_dialog", { request: {} }).then((r) => (window.__dlg = r === null ? "cancelled" : JSON.stringify(r)), (e) => (window.__dlg = "error " + JSON.stringify(e))), true)`);
    // (No picture of the file dialogs in the evidence: their navigation pane shows the user's own folders.)
    const saveAs = osDialog(pid, "cancel");
    const texts = (saveAs.texts ?? []).map((t) => t.replace(/&/g, ""));
    check(results, "Save As: the native dialog with an Encoding box", saveAs.title === "Save As" && texts.includes("Encoding:"), JSON.stringify(saveAs));
    const r1 = await waitFor(async () => ((await app.eval("window.__dlg")) !== "pending" ? app.eval("window.__dlg") : null));
    check(results, "Save As cancelled: nothing chosen", r1 === "cancelled", r1);
    // Open: the real dialog; cancelled.
    await app.eval(`(window.__dlg = "pending", window.__TAURI_INTERNALS__.invoke("doc_open", { request: {} }).then((r) => (window.__dlg = r.target), (e) => (window.__dlg = "error " + JSON.stringify(e))), true)`);
    const open = osDialog(pid, "cancel");
    check(results, "Open: the native dialog", open.title === "Open", JSON.stringify(open));
    const r2 = await waitFor(async () => ((await app.eval("window.__dlg")) !== "pending" ? app.eval("window.__dlg") : null));
    check(results, "Open cancelled", r2 === "cancelled", r2);
    // A page that does not answer the close: after 3 s the native box; No keeps the window, Yes
    // closes it and keeps the recovery copy.
    await typeAtWord(app, "simple", 0, " UNANSWERED");
    await sleep(4500);
    await app.eval("(window.mdedit.files.closeRequested = async () => {}, true)");
    closeWindow("native.md");
    const box = osDialog(pid, "no", shots ? join(shots, "native-not-responding.png") : "");
    check(results, "no answer within 3 s: the not-responding box", box.title === "MDEdit" && (box.texts ?? []).some((t) => t.includes("not responding")), JSON.stringify(box));
    await sleep(500);
    check(results, "No keeps the window", appPids().length === 1 && (await app.title()) === "*native.md - MDEdit");
    closeWindow("native.md");
    const box2 = osDialog(pid, "yes");
    check(results, "Yes closes it", !box2.none && (await waitNoApp()));
    const copies = recoveryCopies(env);
    check(results, "the recovery copy stays for the next start", copies.length === 1 && copies[0].content?.includes("UNANSWERED"), JSON.stringify(copies.map((c) => c.id)));
    check(results, "the file was never written", Buffer.compare(readFileSync(file), original) === 0);
  } finally {
    await app.close();
    killApp();
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

// ---- review fixes of milestone 5 -------------------------------------------------------------------

export async function review(work, log) {
  const results = [];
  const env = freshEnv(work, "review");
  // F1: a lossy document, Save with encoding (status-bar menu): the lossy question first.
  const lossy = join(work, "lossy.md");
  const lossyBytes = Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x61, 0x6e, 0x64, 0x20, 0x6e, 0x61, 0xef, 0x76, 0x65, 0x0a]);
  writeFileSync(lossy, lossyBytes);
  let app = await App.launch(lossy, { env });
  try {
    await app.ready();
    await menuPick(app, ".status .encoding", ["Reopen with Encoding…", "UTF-8"]);
    await sleep(500);
    await app.ready();
    check(results, "F1: reopened as UTF-8 the file is lossy (bar)", !!(await barText(app, "lossy")));
    await menuPick(app, ".status .encoding", ["Save with Encoding…", "UTF-16 LE"]);
    const q = await waitFor(() => dialogText(app));
    check(results, "F1: Save with encoding asks the lossy question", q?.includes("not valid"), q);
    check(results, "F1: nothing written while asking", Buffer.compare(readFileSync(lossy), lossyBytes) === 0);
    if (q) await clickDialog(app, "cancel");
    await sleep(300);
    check(results, "F1: Cancel leaves the file as it was", Buffer.compare(readFileSync(lossy), lossyBytes) === 0);
  } finally {
    await app.close();
    killApp();
  }
  // F12: a name without a file; another program creates it; the bar, and a save asks.
  const later = join(work, "created-later.md");
  app = await App.launch(later, { env });
  try {
    await app.ready();
    const box = await app.eval(`(() => { const r = window.mdedit.pmView.dom.getBoundingClientRect(); return { x: r.left + 60, y: r.top + 40 }; })()`);
    await app.click(box.x, box.y);
    await app.type("Mine");
    writeFileSync(later, "Written by another program\n");
    const bar = await waitFor(() => barText(app, "disk"));
    check(results, "F12: a file created at the bound name is reported", !!bar, bar);
    await app.key("s", { ctrl: true });
    const q = await waitFor(() => dialogText(app));
    check(results, "F12: Ctrl+S asks before overwriting it", q?.includes("has been changed by another program"), q);
    if (q) await clickDialog(app, "cancel");
    check(results, "F12: the other program's file is untouched", readFileSync(later, "utf8") === "Written by another program\n");
    // F5: the page cannot name files.
    const denied = async (cmd, args) => app.call((a) => window.__TAURI_INTERNALS__.invoke(a.cmd, a.args).then(() => "allowed", (e) => "denied " + JSON.stringify(e)), { cmd, args });
    const s1 = await denied("doc_save", { request: { snapshot: { kind: "text", text: "x", dominant: "LF", exceptions: [] }, target: "made-up" } });
    const s2 = await denied("doc_open", { request: { recent: "C:\\Windows\\win.ini" } });
    const s3 = await denied("plugin:event|emit", { event: "reload-page", payload: null });
    check(results, "F5: doc_save to a target the dialog did not give is refused", s1.startsWith("denied"), s1);
    check(results, "F5: doc_open of a path not on the recent list is refused", s2.startsWith("denied"), s2);
    check(results, "F5: the page cannot emit events", s3.startsWith("denied"), s3);
  } finally {
    await app.close();
    killApp();
  }
  // F4: a crash with an edit; the file is opened again; Restore goes into its window.
  const twice = join(work, "twice.md");
  copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), twice);
  app = await App.launch(twice, { env });
  try {
    await app.ready();
    await typeAtWord(app, "simple", 0, " TWICE");
    await sleep(4500);
    killApp();
    await waitNoApp();
  } finally {
    await app.close();
  }
  app = await App.launch(twice, { env });
  try {
    await app.ready();
    await waitFor(() => app.eval(`document.querySelector(".recovery-row") ? true : null`));
    await clickDialog(app, "all");
    await sleep(800);
    await app.ready();
    const wins = await app.windows();
    check(results, "F4: Restore of an open file goes into its window, no second window", wins.length === 1 && (await docText(app)).includes("TWICE") && (await app.title()) === "*twice.md - MDEdit", `${JSON.stringify(wins)} ${await app.title()}`);
    // F13: File > Exit with two dirty windows: both ask; Cancel keeps one, Don't Save closes the other.
    const other = join(work, "other.md");
    copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), other);
    await app.invoke("e2e_dialog_answer", { answer: { paths: [other] } });
    await app.key("o", { ctrl: true });
    const two = await waitFor(async () => ((await app.windows()).length === 2 ? app.windows() : null));
    const first = await app.label();
    const second = two?.find((l) => l !== first);
    await app.switchTo(second);
    await app.ready();
    await typeAtWord(app, "simple", 0, " OTHER");
    await app.invoke("app_exit");
    await app.switchTo(second);
    const q2 = await waitFor(() => dialogText(app));
    if (q2) await clickDialog(app, "dontSave");
    await app.switchTo(first);
    const q1 = await waitFor(() => dialogText(app));
    if (q1) await clickDialog(app, "cancel");
    await sleep(800);
    const left = await app.windows();
    check(results, "F13: Exit with two dirty windows asks in each; Cancel keeps one with its edit", !!q1 && !!q2 && left.length === 1 && left[0] === first && (await docText(app)).includes("TWICE"), `${q1} | ${q2} | ${JSON.stringify(left)}`);
    check(results, "F13: Don't Save left the other file as it was", !readFileSync(other, "utf8").includes("OTHER"));
  } finally {
    await app.close();
    killApp();
  }
  for (const r of results) log(`  ${r.ok ? "ok  " : "FAIL"} ${r.name}${r.ok || !r.detail ? "" : `: ${r.detail}`}`);
  return results;
}

export { removeDir, mkdtempSync, tmpdir, rmSync };
