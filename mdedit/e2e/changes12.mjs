// End-to-end checks of the change batch M12 (7-changes/): each section is the permanent test of one
// tracker item, written to fail before its fix. Made-up documents in the run's temporary folder.
//   - BUG-004: a file opened by a double-click while MDEdit runs opens, in a new window in front.
//   - CR-004: the starting view depends on the file's extension (contract v1.6 B19).
// Input is WebDriver actions (trusted key and pointer events into the page); the double-click is
// emulated by os-launch.ps1, which sends no input.

import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { App, EXE, sleep } from "./app.mjs";
import { freshEnv } from "./files.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
let live = null;

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 900) });
  if (live) live(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${String(detail).slice(0, 900)}`}`);
  return ok;
}

async function waitFor(f, ms = 5000, step = 100) {
  for (let t = 0; t < ms; t += step) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
}

const psArgs = (script, args) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, script), ...args];

function ps(script, args) {
  try {
    return execFileSync("powershell", psArgs(script, args), { encoding: "utf8" }).trim();
  } catch (e) {
    return String(e.stdout ?? e.message).trim();
  }
}

/** A double-click on `file` while the MDEdit of `env` runs (os-launch.ps1); resolves with its JSON report. */
function doubleClick(file, env, { waitMs = 12000, holdMs = 600 } = {}) {
  return new Promise((resolve) => {
    execFile("powershell", psArgs("os-launch.ps1", ["-Exe", EXE, "-File", file, "-WaitMs", String(waitMs), "-HoldMs", String(holdMs)]), { encoding: "utf8", env: { ...process.env, ...env } }, (e, out) => {
      try {
        resolve(JSON.parse(String(out).trim().split(/\r?\n/).pop()));
      } catch {
        resolve({ error: String(e?.message ?? out).slice(0, 200) });
      }
    });
  });
}

const docText = (app) => app.eval(`window.mdedit.controller.active === "pm" ? window.mdedit.pmView.state.doc.textContent : window.mdedit.cmView.state.doc.toString()`);

// ---- BUG-004: files handed over to a running MDEdit open, in front, with their content --------------

/**
 * Opens `count` files one after the other into the running MDEdit of `app` (window `first`), in the
 * state `prepare` puts it in before each; each new window is checked (in front, visible, its
 * content and title) and closed again, so that only two windows are open at a time.
 */
async function openInto(app, first, env, work, phase, count, prepare, options = {}) {
  const rows = [];
  for (let i = 1; i <= count; i++) {
    const name = `handover-${phase}-${i}.md`;
    const path = join(work, name);
    writeFileSync(path, `# Handed over ${i}\r\n\r\nMarker ${phase} ${i}: made-up text.\r\n`);
    const before = await app.windows();
    if (prepare) await prepare(i);
    const r = await doubleClick(path, env, options);
    const label = await waitFor(async () => (await app.windows()).find((l) => !before.includes(l)), 5000);
    let content = null;
    let title = null;
    if (label) {
      try {
        await app.switchTo(label);
        await app.ready();
        content = await docText(app);
        title = await app.title();
      } catch (e) {
        content = `error: ${e.message}`;
      }
      await app.switchTo(first);
    }
    const ok = r.exitCode === 0 && r.foreground === "new" && r.visible && !r.minimized && r.aboveLauncher && !!content?.includes(`Marker ${phase} ${i}:`) && title === `${name} - MDEdit`;
    rows.push({ i, ok, ...r, label, title: title === `${name} - MDEdit` ? "ok" : title, content: content?.includes(`Marker ${phase} ${i}:`) ? "ok" : content });
    ps("os-close.ps1", ["-Title", name]);
    await waitFor(async () => !(await app.windows()).includes(label), 5000);
    await sleep(300);
  }
  return rows;
}

const summary = (rows) => rows.filter((r) => !r.ok).map((r) => JSON.stringify(r)).join(" | ");

export async function handover(work, log) {
  live = log;
  const results = [];
  const env = { ...freshEnv(work, "handover"), MDEDIT_E2E_TIMING: join(work, "handover-timing.txt") };
  const firstPath = join(work, "handover-first.md");
  writeFileSync(firstPath, "# The first document\r\n\r\nIt stays open while the others are handed over.\r\n");
  const app = await App.launch(firstPath, { env });
  const all = [];
  try {
    await app.ready();
    const first = await app.label();
    const minimise = () => app.call((l) => window.__TAURI_INTERNALS__.invoke("plugin:window|minimize", { label: l }), first);
    const phases = [
      ["idle", 6, null],
      ["unsaved", 6, async (i) => {
        if (i === 1) {
          await app.eval(`(() => { const v = window.mdedit.pmView; v.focus(); v.dispatch(v.state.tr.insertText(" Unsaved words.", v.state.doc.content.size - 1)); return true; })()`);
          await sleep(200);
        }
      }],
      ["minimised", 6, async () => {
        await minimise();
        await sleep(400);
      }],
      // The first window's page is busy (a script runs for 2.5 s) while the file is handed over.
      ["busy", 6, async () => {
        await app.eval(`(setTimeout(() => { const t = Date.now(); while (Date.now() - t < 2500); }, 50), true)`);
        await sleep(100);
      }],
    ];
    for (const [phase, count, prepare, options] of phases) {
      const rows = await openInto(app, first, env, work, phase, count, prepare, options);
      all.push(...rows);
      const good = rows.filter((r) => r.ok).length;
      check(results, `BUG-004 ${phase}: ${good} of ${count} files handed over open in a new window in front, visible, with their content and title`, good === count, summary(rows));
    }
    await app.switchTo(first);
    const text = await docText(app);
    check(results, "BUG-004: the first window still has its unsaved text and is still dirty", text.includes("Unsaved words.") && (await app.eval("window.mdedit.controller.dirty")), text.slice(0, 200));
    check(results, "BUG-004: no page errors in the first window", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  // Right after a start: the file is handed over while the first window is still starting.
  const startRows = [];
  for (const [i, delay] of [[1, 200], [2, 600], [3, 1200]]) {
    const envS = freshEnv(work, `handover-start-${i}`);
    const p = join(work, `handover-start-first-${i}.md`);
    writeFileSync(p, "# Starting\r\n");
    const name = `handover-start-${i}.md`;
    const path = join(work, name);
    writeFileSync(path, `# Handed over at the start\r\n\r\nMarker start ${i}: made-up text.\r\n`);
    const launching = App.launch(p, { env: envS });
    await sleep(delay);
    const clicked = doubleClick(path, envS);
    const app2 = await launching;
    try {
      const r = await clicked;
      await app2.ready();
      let content = null;
      for (const l of await app2.windows()) {
        await app2.switchTo(l);
        await app2.ready();
        const t = await docText(app2);
        if (t.includes(`Marker start ${i}:`)) content = "ok";
      }
      const ok = r.exitCode === 0 && r.foreground === "new" && r.visible && r.aboveLauncher && content === "ok";
      startRows.push({ i, ok, delay, ...r, content });
    } finally {
      await app2.close();
    }
  }
  all.push(...startRows);
  check(results, `BUG-004 right after a start: ${startRows.filter((r) => r.ok).length} of 3 files handed over 0.2, 0.6 and 1.2 s after the start open in front with their content`, startRows.every((r) => r.ok), summary(startRows));
  check(results, `BUG-004: ${all.filter((r) => r.ok).length} of ${all.length} files opened into a running MDEdit in a row, each in front with its content (at least 20)`, all.length >= 20 && all.every((r) => r.ok), `${all.filter((r) => !r.ok).length} failed`);
  // How each window came to the front (the e2e build's timing file): for the report, not a check.
  try {
    const marks = readFileSync(env.MDEDIT_E2E_TIMING, "utf8").split(/\r?\n/).map((l) => l.split(" ")[1]).filter((s) => s?.startsWith("front-"));
    const counts = marks.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
    log(`  (how the windows came to the front: ${JSON.stringify(counts)}; times to the front, ms: ${all.map((r) => r.frontMs).join(", ")})`);
  } catch {}
  return results;
}
