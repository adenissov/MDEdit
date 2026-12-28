// End-to-end checks of milestone 10 (ARCHITECTURE §13.5 items 12–13, §11.6, §11.9; NF-5, F-10, NF-2):
//
// - `perf`: the C7 performance documents opened in the formatted and the raw view: open time (process
//   creation to the window shown, and to the end of the last long animation frame), typing latency by
//   Event Timing at the start, middle and end of each document, memory of the process tree.
// - `a11y`: axe-core on the shell in every state a user meets (window in both views and both themes,
//   every menu, every dialog of the page, the find bar, the info bars, the toolbar's and status bar's
//   pop-ups), and the accessible roles and names in Chromium's accessibility tree (what Narrator reads).
// - `keys`: a keyboard-only pass over what `run6.mjs` does not check: where the focus goes. Every menu
//   opened and walked with the arrows and closed with Esc; every dialog keeps Tab inside and gives the
//   focus back; F6 visits every pane; the focus is always visible.
// - `contrast`: Windows contrast themes, emulated in the page (`forced-colors: active`, light and dark
//   palettes, through the DevTools protocol): nothing of Windows' own settings is read or changed.
//
// Input is WebDriver actions (trusted events into the page). The app runs with its own WebView2, settings
// and recovery folders (`freshEnv`).

import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App, ROOT, sleep } from "./app.mjs";
import { Cdp } from "./cdp.mjs";
import { freshEnv } from "./files.mjs";

const HERE = join(ROOT, "e2e");
const KEY = { Alt: "", Control: "", Shift: "", Escape: "", Enter: "", Tab: "", F6: "", F10: "", Down: "", Up: "", Left: "", Right: "", Home: "", End: "" };

let live = null;
function check(results, name, ok, detail = "", extra = {}) {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 600), ...extra });
  if (live) live(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${String(detail).slice(0, 600)}`}`);
  return ok;
}

async function keys(app, seq, pause = 120) {
  const actions = seq.flatMap((k) => (k.startsWith("+") && k.length > 1 ? [{ type: "keyDown", value: KEY[k.slice(1)] ?? k.slice(1) }] : k.startsWith("-") && k.length > 1 ? [{ type: "keyUp", value: KEY[k.slice(1)] ?? k.slice(1) }] : [{ type: "keyDown", value: KEY[k] ?? k }, { type: "keyUp", value: KEY[k] ?? k }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

async function waitFor(f, ms = 5000, step = 50) {
  for (let t = 0; t < ms; t += step) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
}

function ps(script, args) {
  try {
    return execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, script), ...args], { encoding: "utf8" }).trim();
  } catch (e) {
    return String(e.stdout ?? e.message).trim();
  }
}

/**
 * F-10 typing verdict of one run (review F1), reported as data, never a gate: p95 under 40 ms (more
 * than 20 % below the 50 ms limit) is "pass"; 40–49 ms "marginal" (one or two Event Timing steps of
 * 8 ms from the limit: not robust); 50 ms or more "miss". Several runs are combined by
 * `perf-summary.mjs` (median and range).
 */
export const typingVerdict = (p95) => (p95 === null || p95 === undefined ? "n/a" : p95 < 40 ? "pass" : p95 < 50 ? "marginal" : "miss");

const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] : null);
const MB = (b) => Math.round(b / 1048576);

// ---- process tree and memory (NF-2) --------------------------------------------------------------------

/** mdedit.exe and its WebView2 processes started under `rootPid` (the session's tauri-driver). */
export function processTree(rootPid) {
  const out = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PrivatePageCount,CreationDate | ConvertTo-Json -Compress"], { encoding: "utf8", maxBuffer: 64 << 20 });
  const all = JSON.parse(out);
  const kids = new Map();
  for (const p of all) {
    if (!kids.has(p.ParentProcessId)) kids.set(p.ParentProcessId, []);
    kids.get(p.ParentProcessId).push(p);
  }
  const found = [];
  const walk = (pid, depth) => {
    for (const c of kids.get(pid) ?? []) {
      if (depth > 8) continue;
      if (/^(mdedit|msedgewebview2)\.exe$/i.test(c.Name)) found.push(c);
      walk(c.ProcessId, depth + 1);
    }
  };
  walk(rootPid, 0);
  return found;
}

export function memory(app) {
  const procs = processTree(app.driver.child.pid);
  const sum = (k) => procs.reduce((n, p) => n + Number(p[k] ?? 0), 0);
  const host = procs.find((p) => /^mdedit\.exe$/i.test(p.Name));
  return { processes: procs.length, workingSetMB: MB(sum("WorkingSetSize")), privateMB: MB(sum("PrivatePageCount")), hostPrivateMB: host ? MB(Number(host.PrivatePageCount)) : null };
}

// ---- F-10: open and typing on the C7 documents ---------------------------------------------------------

/** In the page: Event Timing and a next-frame probe for every key from now on. */
export function installLatency() {
  window.__lat = { keys: [], et: [] };
  window.addEventListener(
    "keydown",
    (e) => {
      const k = { ts: e.timeStamp, nf: null };
      window.__lat.keys.push(k);
      requestAnimationFrame(() => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => (k.nf = performance.now() - k.ts);
        ch.port2.postMessage(0);
      });
    },
    true,
  );
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__lat.et.push({ name: e.name, start: e.startTime, dur: e.duration, id: e.interactionId ?? 0 });
  }).observe({ type: "event", durationThreshold: 16, buffered: false });
  return true;
}

/** In the page: the long animation frames since the page loaded (buffered), as [start, end]. */
async function longFrames() {
  return new Promise((resolve) => {
    const seen = [];
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) seen.push([e.startTime, e.startTime + e.duration]);
      }).observe({ type: "long-animation-frame", buffered: true });
    } catch {}
    setTimeout(() => resolve({ frames: seen, now: performance.now(), origin: performance.timeOrigin }), 300);
  });
}

/** In the page: puts the caret near `frac` of the document by a real click; returns the click point. */
function caretTarget({ frac, view }) {
  if (view === "pm") {
    const v = window.mdedit.pmView;
    const doc = v.state.doc;
    const Sel = v.state.selection.constructor;
    const sel = Sel.near(doc.resolve(Math.max(1, Math.min(doc.content.size - 1, Math.floor(frac * doc.content.size)))));
    let el = v.domAtPos(sel.from).node;
    if (el.nodeType !== 1) el = el.parentElement;
    el.scrollIntoView({ block: "center" });
    return new Promise((resolve) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          // In a block taller than the window (one long paragraph) the position itself is brought to the middle.
          const host = v.dom.parentElement;
          let c = v.coordsAtPos(sel.from);
          if (c.top < 80 || c.bottom > innerHeight - 40) {
            host.scrollTop += c.top - innerHeight / 2;
            c = v.coordsAtPos(sel.from);
          }
          resolve({ x: c.left + 1, y: (c.top + c.bottom) / 2, pos: sel.from });
        }),
      ),
    );
  }
  const v = window.mdedit.cmView;
  const line = v.state.doc.line(Math.max(1, Math.min(v.state.doc.lines, Math.floor(frac * v.state.doc.lines) || 1)));
  const pos = Math.min(line.to, line.from + 3);
  v.dispatch({ effects: v.constructor.scrollIntoView(pos, { y: "center" }) });
  return new Promise((resolve) =>
    setTimeout(() => {
      const c = v.coordsAtPos(pos);
      resolve(c ? { x: c.left + 1, y: (c.top + c.bottom) / 2, pos } : null);
    }, 300),
  );
}

/** Per key: the Event Timing duration (the longest entry of its interaction; under 16 ms is not reported and counts 8 ms, as in prototype P1) and the next-frame time. */
export function latencies(lat, from) {
  const keys = lat.keys.slice(from);
  const out = [];
  for (const k of keys) {
    const own = lat.et.find((e) => e.name === "keydown" && Math.abs(e.start - k.ts) < 1);
    const dur = own ? Math.max(...lat.et.filter((e) => (own.id && e.id === own.id) || e === own).map((e) => e.dur)) : 8;
    out.push({ et: dur, nf: k.nf });
  }
  return out;
}

const C7 = [
  { file: "prose-500k.md", what: "500 KB of prose" },
  { file: "tables-lists-500k.md", what: "500 KB of tables and lists" },
  { file: "one-paragraph-500k.md", what: "500 KB as one paragraph" },
  { file: "prose-2m.md", what: "2 MB of prose (2,000,073 bytes: under the 2 MiB raw-view limit)" },
];

export async function perf(work, log, evidence, { only = null, keysPerSpot = 20 } = {}) {
  live = log;
  const results = [];
  const rows = [];
  for (const d of C7) {
    if (only && !only.includes(d.file)) continue;
    for (const view of ["pm", "cm"]) {
      const name = `${d.file} ${view === "pm" ? "formatted" : "raw"}`;
      const file = join(work, `${view}-${d.file}`);
      copyFileSync(join(ROOT, "corpus", "c7", d.file), file);
      const timing = join(work, `timing-${view}-${d.file}.txt`);
      const env = { ...freshEnv(work, `perf-${view}-${d.file}`), MDEDIT_E2E_TIMING: timing };
      const app = await App.launch(file, { env, args: view === "cm" ? ["--raw"] : [] });
      const row = { doc: d.file, view: view === "pm" ? "formatted" : "raw" };
      try {
        await app.ready();
        const marks = Object.fromEntries(
          readFileSync(timing, "utf8")
            .trim()
            .split(/\r?\n/)
            .map((l) => l.split(" "))
            .map(([ms, step]) => [step, Number(ms)]),
        );
        row.shownMs = marks.shown;
        row.marks = marks;
        // The end of the last long animation frame within 5 s after the window was shown: the window
        // takes input from then on.
        await sleep(5000);
        const lf = await app.call(longFrames);
        const shownPage = await app.eval("performance.getEntriesByType('resource').find((e) => e.name.endsWith('/window_ready'))?.responseEnd ?? null");
        if (shownPage !== null) {
          const after = lf.frames.filter(([s]) => s >= shownPage - 50);
          const lastEnd = after.length ? Math.max(...after.map(([, e]) => e)) : shownPage;
          row.settledMs = Math.round(marks.shown + Math.max(0, lastEnd - shownPage));
          row.longFramesAfterShown = after.length;
        }
        row.mode = await app.eval("document.querySelector('.status .mode')?.textContent ?? ''");
        row.active = await app.eval("window.mdedit.controller.active");
        row.memoryAfterOpen = memory(app);
        row.jsHeapMB = await app.eval("Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576)");
        // Typing: the window in front (WebView2 slows frames of hidden windows), the caret placed by a
        // real click at 5 %, 50 % and 95 % of the document, `keysPerSpot` letters at about 8 per second.
        row.front = ps("os-front.ps1", ["-Title", `${view}-${d.file}`]);
        await app.call(installLatency);
        const spots = [];
        for (const frac of [0.05, 0.5, 0.95]) {
          const at = await app.call(caretTarget, { frac, view });
          if (!at) continue;
          await app.click(at.x, at.y);
          await sleep(300);
          const from = await app.eval("window.__lat.keys.length");
          const t0 = Date.now();
          let typed = 0;
          for (let i = 0; i < keysPerSpot && Date.now() - t0 < 40000; i++) {
            await app.key("abcdefghij"[i % 10]);
            typed++;
            await sleep(100);
          }
          await sleep(1500);
          const l = latencies(await app.eval("window.__lat"), from);
          spots.push({ frac, typed, lat: l });
        }
        const all = spots.flatMap((s) => s.lat);
        const et = all.map((x) => x.et).sort((a, b) => a - b);
        const nf = all.map((x) => x.nf).filter((x) => x !== null).sort((a, b) => a - b);
        row.typing = { keys: all.length, etP50: pct(et, 0.5), etP95: pct(et, 0.95), etMax: et[et.length - 1], nfP50: nf.length ? Math.round(pct(nf, 0.5)) : null, nfP95: nf.length ? Math.round(pct(nf, 0.95)) : null, perSpot: spots.map((s) => ({ frac: s.frac, typed: s.typed, etP95: pct(s.lat.map((x) => x.et).sort((a, b) => a - b), 0.95) })) };
        row.memoryAfterTyping = memory(app);
        row.typing.verdict = typingVerdict(row.typing.etP95);
        row.typedKept = await app.eval(`(window.mdedit.controller.active === "pm" ? window.mdedit.controller.pm.doc.textContent : window.mdedit.controller.cm.doc.toString()).includes("abcdefghij")`);
        row.errors = await app.errors();
        if (evidence) writeFileSync(join(evidence, `perf-${view === "pm" ? "formatted" : "raw"}-${d.file.replace(/\.md$/, "")}.png`), await app.screenshot());
        log(`  ${name}: shown ${row.shownMs} ms, settled ${row.settledMs} ms; typing ET p50 ${row.typing.etP50} / p95 ${row.typing.etP95} / max ${row.typing.etMax} ms over ${row.typing.keys} keys [${row.typing.verdict}] (next frame p95 ${row.typing.nfP95} ms); memory ${row.memoryAfterTyping.privateMB} MB private, ${row.memoryAfterTyping.workingSetMB} MB working set (${row.memoryAfterTyping.processes} processes); window ${row.front}`);
        check(results, `${name}: opens, the typed text is in the document, no page errors`, row.shownMs > 0 && row.typedKept && row.errors.length === 0, JSON.stringify({ kept: row.typedKept, errors: row.errors }));
      } catch (e) {
        check(results, `${name}: measured`, false, e?.stack ?? e);
      } finally {
        await app.close();
      }
      rows.push(row);
    }
  }
  if (evidence) writeFileSync(join(evidence, "perf-c7.json"), JSON.stringify(rows, null, 2));
  return { results, rows };
}

// ---- NF-5: axe-core and the accessibility tree ---------------------------------------------------------

const A11Y_DOC = `# Accessibility check

A paragraph with **bold**, *italic*, \`code\`, a [link](https://example.com/) and a footnote.[^1]

- [ ] a task
- [x] a done task

1. first
2. second

> [!WARNING]
> An alert.

| Name | Value |
| ---- | ----: |
| one  | 1     |

\`\`\`js
const x = 1;
\`\`\`

$$
x^2 + y^2 = z^2
$$

![a remote picture](https://example.com/picture.png)

[^1]: The footnote.
`;

/**
 * Rules left only where a reason applies; every node of a violation is checked, not only the ones
 * printed (milestone 10 review F6). Everything else fails.
 * - `region` (all content in landmarks): the menu bar, toolbar, find bar and info bars are in the
 *   banner landmark, the views in `main`, the status bar in `contentinfo` (review F6). Left only for
 *   open pop-up menus (`role=menu`), a transient layer over the window like a native menu.
 * - `page-has-heading-one` on `html`: whether the user's document has a level-one heading is the
 *   document's business; the window has none of its own (it is an editor, not a page).
 * - `scrollable-region-focusable` on CodeMirror's `.cm-scroller`: its child is the raw view's textbox,
 *   which takes the keyboard focus (F6, a click) and scrolls the region with the caret.
 * - `color-contrast` on the raw view's line numbers: they are light grey by the user's decision (V-2,
 *   CR-011); they can be switched off, and the status bar names the caret's line.
 */
const ALLOWED_ON = { "page-has-heading-one": (n) => /^html\b/.test(n.target), "scrollable-region-focusable": (n) => /^\.cm-scroller\b/.test(n.target), region: (n) => n.role === "menu", "color-contrast": (n) => n.lineNumber };
const allowedHere = (x) => !!ALLOWED_ON[x.id] && x.all.every((n) => ALLOWED_ON[x.id](n));

async function injectAxe(app) {
  if (await app.eval("typeof window.axe === 'object'")) return;
  const src = readFileSync(join(HERE, "node_modules", "axe-core", "axe.min.js"), "utf8");
  await app.browser.execute(`${src}; return true;`);
}

async function audit(app, state, results, { context = "document" } = {}) {
  await injectAxe(app);
  const v = await app.eval(`axe.run(${context}, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }, resultTypes: ["violations"] }).then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, all: v.nodes.map((n) => ({ target: n.target.join(" "), role: document.querySelector(n.target.join(" "))?.getAttribute("role") ?? null, lineNumber: !!document.querySelector(n.target.join(" "))?.closest(".cm-lineNumbers") })), nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ") + " :: " + (n.failureSummary || "").replace(/\\s+/g, " ").slice(0, 200)) })))`);
  const bad = v.filter((x) => !allowedHere(x));
  const allowed = v.filter((x) => allowedHere(x)).map((x) => x.id);
  check(results, `axe: ${state}${allowed.length ? ` (left: ${allowed.join(", ")})` : ""}`, bad.length === 0, JSON.stringify(bad), { axe: v });
  return v;
}

/** Chromium's accessibility tree (what UI Automation, and so Narrator, reads): role and name of the nodes. */
async function axNodes(cdp) {
  const { nodes } = await cdp.send("Accessibility.getFullAXTree", {});
  return nodes.filter((n) => !n.ignored).map((n) => ({ role: n.role?.value, name: n.name?.value ?? "", props: Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value?.value])) }));
}

async function clickFirstParagraph(app) {
  const at = await app.call(() => {
    const p = document.querySelector(".ProseMirror p");
    p.scrollIntoView({ block: "center" });
    const r = p.getBoundingClientRect();
    return { x: r.left + 30, y: r.top + r.height / 2 };
  });
  await app.click(at.x, at.y);
}

async function startWith(work, name, text, { args = [], extraEnv = {} } = {}) {
  const path = join(work, `${name}.md`);
  writeFileSync(path, text.replace(/\n/g, "\r\n"));
  const env = { ...freshEnv(work, name), ...extraEnv };
  const app = await App.launch(path, { env, args });
  await app.ready();
  await sleep(400);
  const at = await app.call(() => {
    const p = document.querySelector(".ProseMirror p");
    const r = p.getBoundingClientRect();
    return { x: r.left + 30, y: r.top + r.height / 2 };
  });
  await app.click(at.x, at.y);
  return { app, path, env };
}

async function closeAll(app) {
  for (let i = 0; i < 5; i++) {
    const open = await app.eval("document.querySelectorAll('.menu, .dialog').length + (document.querySelector('.findbar') && !document.querySelector('.findbar').hidden ? 1 : 0)");
    if (!open) return;
    await keys(app, ["Escape"], 200);
  }
}

/** The menus of the menu bar, each with its access key (from the shell's keyboard map). */
async function menuKeys(app) {
  return app.eval(`(() => { const m = window.mdedit.shell.keyboardMap(); const seen = new Map(); for (const e of m) if (!seen.has(e.path[0])) seen.set(e.path[0], e.id.split(".")[0]); return [...seen].map(([key, id]) => ({ key, id })); })()`);
}

const DIALOGS = [
  ["file.settings", "Settings"],
  ["file.pageSetup", "Page Setup"],
  ["insert.link", "Insert Link"],
  ["insert.table", "Insert Table"],
  ["insert.codeBlock", "Insert Code Block"],
  ["insert.image", "Insert Image"],
  ["help.shortcuts", "Keyboard Shortcuts"],
  ["help.about", "About"],
];

export async function a11y(work, log, evidence) {
  live = log;
  const results = [];
  const { app, path } = await startWith(work, "a11y", A11Y_DOC);
  let cdp;
  try {
    cdp = await Cdp.attach(app);
    await cdp.send("Accessibility.enable");
    // Roles and names.
    const ax = await axNodes(cdp);
    const find = (role, name) => ax.find((n) => n.role === role && (name === undefined || n.name === name));
    check(results, "accessibility tree: the menu bar is a menubar named \"Menu bar\" with menuitems", find("menubar") && ax.filter((n) => n.role === "menuitem" && n.props.hasPopup).length >= 6, JSON.stringify(ax.filter((n) => /menu/.test(n.role)).slice(0, 10)));
    const tb = find("toolbar");
    const tbButtons = await app.eval(`[...document.querySelectorAll(".toolbar button")].map((b) => ({ label: b.getAttribute("aria-label") ?? b.textContent, title: b.title }))`);
    check(results, `accessibility tree: the toolbar is a toolbar named "${tb?.name}"; all ${tbButtons.length} buttons have a name`, tb && tb.name && tbButtons.every((b) => b.label && b.label.trim()), JSON.stringify(tbButtons));
    const tbAx = ax.filter((n) => (n.role === "button" || n.role === "toggleButton" || n.role === "PopUpButton" || n.role === "popUpButton") && tbButtons.some((b) => b.label === n.name || (n.name && n.name.startsWith(b.label))));
    check(results, "accessibility tree: toolbar buttons are buttons with their names; toggles report pressed", tbAx.length >= tbButtons.length - 1, JSON.stringify(ax.filter((n) => /button/i.test(n.role)).map((n) => `${n.role}:${n.name}`).slice(0, 40)));
    const formatted = ax.find((n) => n.role === "textbox" && n.name === "Document");
    check(results, "accessibility tree: the formatted view is a multi-line textbox named \"Document\"", formatted && formatted.props.multiline === true, JSON.stringify(ax.filter((n) => n.role === "textbox")));
    const status = ax.find((n) => n.role === "contentinfo" && n.name === "Status bar");
    check(results, "accessibility tree: the status bar is a contentinfo landmark named \"Status bar\" (not a live region: typing is not announced)", !!status && !(await app.eval("document.querySelector('.status').getAttribute('aria-live') || document.querySelector('.status').getAttribute('role') === 'status'")), JSON.stringify(ax.filter((n) => /status|contentinfo/.test(n.role))));
    check(results, "accessibility tree: the status bar's notice is a polite live region (save messages are announced)", await app.eval("document.querySelector('.status .notice')?.getAttribute('role') === 'status'"));
    check(results, "accessibility tree: the views are in the main landmark", !!find("main"), JSON.stringify(ax.filter((n) => n.role === "main")));
    check(results, "accessibility tree: menu bar, toolbar, find bar and info bars are in the banner landmark (review F6)", !!find("banner") && (await app.eval("['.menubar', '.toolbar', '.bars'].every((s) => document.querySelector(s).closest('header'))")), JSON.stringify(ax.filter((n) => n.role === "banner")));
    await audit(app, "window, formatted view (light)", results);
    if (evidence) writeFileSync(join(evidence, "a11y-window.png"), await app.screenshot());

    // Every menu of the menu bar, open; a submenu.
    for (const m of await menuKeys(app)) {
      await keys(app, ["+Alt", m.key, "-Alt"], 300);
      const open = await app.eval("document.querySelectorAll('.menu').length");
      if (!check(results, `menu ${m.id} opens (Alt+${m.key})`, open > 0)) continue;
      await audit(app, `menu ${m.id} open`, results);
      await closeAll(app);
    }
    await keys(app, ["+Alt", "f", "-Alt"], 300);
    const sub = await app.eval(`(() => { const el = [...document.querySelectorAll(".menu [aria-haspopup='menu']")].find((e) => !e.getAttribute("aria-disabled")); el?.focus(); return !!el; })()`);
    if (sub) {
      await keys(app, ["Right"], 400);
      check(results, "a submenu opens with Right", (await app.eval("document.querySelectorAll('.menu').length")) >= 2);
      await audit(app, "File menu with a submenu open", results);
    }
    await closeAll(app);

    // The toolbar's heading list and the status bar's pop-ups.
    await app.eval("(document.querySelector('.toolbar .heading-list').click(), true)");
    await sleep(300);
    await audit(app, "toolbar heading list open", results);
    await closeAll(app);
    for (const part of ["encoding", "eol"]) {
      await app.eval(`(document.querySelector('.status .${part}').click(), true)`);
      await sleep(300);
      if ((await app.eval("document.querySelectorAll('.menu').length")) > 0) await audit(app, `status bar ${part} menu open`, results);
      await closeAll(app);
    }

    // Every dialog of the page.
    for (const [id, title] of DIALOGS) {
      await app.eval(`(window.mdedit.shell.run(${JSON.stringify(id)}), true)`);
      const shown = await waitFor(() => app.eval("!!document.querySelector('.dialog')"), 4000);
      if (!check(results, `dialog ${title} (${id}) opens`, shown)) continue;
      await sleep(200);
      await audit(app, `dialog ${title}`, results);
      if (evidence && id === "file.settings") writeFileSync(join(evidence, "a11y-settings.png"), await app.screenshot());
      await closeAll(app);
    }
    // The save prompt (Close with unsaved edits).
    await clickFirstParagraph(app);
    await app.type("x");
    if (!check(results, "the document has unsaved edits", await waitFor(() => app.eval("window.mdedit.controller.dirty"), 3000))) throw new Error("not dirty: Close would close the window");
    await app.eval(`(window.mdedit.shell.run("file.close"), true)`);
    if (check(results, "dialog: save prompt (Close with unsaved edits) opens", await waitFor(() => app.eval("!!document.querySelector('.dialog')"), 4000))) await audit(app, "dialog: save prompt", results);
    await closeAll(app);
    // Find and replace.
    await app.eval(`(window.mdedit.shell.run("edit.replace"), true)`);
    await sleep(300);
    await app.type("a");
    await sleep(300);
    await audit(app, "find and replace bar open, with matches", results);
    await closeAll(app);
    // Info bars: the remote-image bar (this document), a file changed on disk, a warning.
    check(results, "info bar: remote images is shown", await app.eval("!!document.querySelector('.bars [data-bar=\"remote\"]')"));
    writeFileSync(path, (A11Y_DOC + "\nChanged outside.\n").replace(/\n/g, "\r\n"));
    await waitFor(() => app.eval("!!document.querySelector('.bars [data-bar=\"disk\"]')"), 6000);
    check(results, "info bar: changed on disk is shown", await app.eval("!!document.querySelector('.bars [data-bar=\"disk\"]')"));
    await app.eval(`(window.mdedit.bars.show("message", "A warning for the check.", [], "warning"), true)`);
    await audit(app, "info bars: remote images, changed on disk (with unsaved edits), a warning", results);
    if (evidence) writeFileSync(join(evidence, "a11y-bars.png"), await app.screenshot());
    await app.eval(`(window.mdedit.bars.hide("message"), true)`);

    // The raw view.
    await keys(app, ["+Control", "/", "-Control"], 900);
    const rawAx = await axNodes(cdp);
    const raw = rawAx.find((n) => n.role === "textbox" && n.name === "Markdown source");
    check(results, "accessibility tree: the raw view is a multi-line textbox named \"Markdown source\"", raw && raw.props.multiline === true, JSON.stringify(rawAx.filter((n) => n.role === "textbox")));
    await audit(app, "window, raw view", results);
    await keys(app, ["+Control", "/", "-Control"], 900);

    // Dark theme: the window, a menu and a dialog.
    await app.eval(`window.mdedit.shell.setSettings({ theme: "dark" }).then(() => true)`);
    await sleep(600);
    await audit(app, "window, dark theme", results);
    await keys(app, ["+Alt", "e", "-Alt"], 300);
    await audit(app, "menu Edit open, dark theme", results);
    await closeAll(app);
    await app.eval(`(window.mdedit.shell.run("file.settings"), true)`);
    await waitFor(() => app.eval("!!document.querySelector('.dialog')"), 4000);
    await audit(app, "dialog Settings, dark theme", results);
    if (evidence) writeFileSync(join(evidence, "a11y-settings-dark.png"), await app.screenshot());
    await closeAll(app);
    await app.eval(`window.mdedit.shell.setSettings({ theme: "system" }).then(() => true)`);
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    cdp?.close();
    await app.close();
  }
  return results;
}

// ---- NF-5, UI-7: where the keyboard focus goes ---------------------------------------------------------

const focusInfo = () =>
  ({
    tag: document.activeElement?.tagName,
    role: document.activeElement?.getAttribute("role"),
    inMenu: !!document.activeElement?.closest(".menu"),
    inMenubar: !!document.activeElement?.closest(".menubar"),
    inDialog: !!document.activeElement?.closest(".dialog"),
    inEditor: !!document.activeElement?.closest(".ProseMirror, .cm-content"),
    inToolbar: !!document.activeElement?.closest(".toolbar"),
    inStatus: !!document.activeElement?.closest(".status"),
    inBars: !!document.activeElement?.closest(".bars"),
    inFind: !!document.activeElement?.closest(".findbar"),
    text: (document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "").trim().slice(0, 40),
    body: document.activeElement === document.body,
  });

/** In the page: is the focused element's focus indicator visible (an outline, a box shadow, or a background other than its parent's)? */
function focusVisible() {
  const el = document.activeElement;
  if (!el || el === document.body) return { ok: false, why: "nothing focused" };
  if (el.closest(".ProseMirror, .cm-content")) return { ok: true, why: "the caret" };
  const s = getComputedStyle(el);
  const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
  const shadow = s.boxShadow && s.boxShadow !== "none";
  let p = el.parentElement;
  let pbg = "rgba(0, 0, 0, 0)";
  while (p && (pbg === "rgba(0, 0, 0, 0)" || pbg === "transparent")) {
    pbg = getComputedStyle(p).backgroundColor;
    p = p.parentElement;
  }
  const bg = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== pbg;
  return { ok: outline || shadow || bg, why: `outline ${s.outlineStyle} ${s.outlineWidth}, shadow ${s.boxShadow}, bg ${s.backgroundColor} on ${pbg}` };
}

export async function keyboardPass(work, log, evidence) {
  live = log;
  const results = [];
  const { app } = await startWith(work, "keys", A11Y_DOC);
  const focus = () => app.call(focusInfo);
  try {
    const menus = await menuKeys(app);
    // F10 puts the focus on the menu bar; Right walks the menus; Down opens one with the focus on its
    // first item; Down / Up move inside it; Right opens the next menu; Esc closes; Esc leaves the menu bar
    // and gives the focus back to the editor.
    await keys(app, ["F10"], 300);
    let f = await focus();
    check(results, "F10: the focus is on the menu bar", f.inMenubar && f.role === "menuitem", JSON.stringify(f));
    check(results, "F10: the focus is visible", (await app.call(focusVisible)).ok, (await app.call(focusVisible)).why);
    await keys(app, ["Down"], 300);
    f = await focus();
    check(results, "Down: the File menu opens with the focus on its first item", f.inMenu && /^menuitem/.test(f.role ?? ""), JSON.stringify(f));
    for (let i = 0; i < menus.length; i++) {
      const items = await app.eval("[...document.querySelectorAll('.menu [role^=menuitem]')].length");
      const seen = new Set();
      for (let k = 0; k < items + 1; k++) {
        f = await focus();
        if (!f.inMenu) break;
        seen.add(f.text);
        await keys(app, ["Down"], 60);
      }
      const vis = await app.call(focusVisible);
      check(results, `menu ${menus[i].id}: Down visits the items (${seen.size} of ${items}), the focus stays in the menu and is visible`, seen.size >= Math.min(items, 2) && f.inMenu && vis.ok, JSON.stringify({ f, vis }));
      await keys(app, ["Up"], 60);
      check(results, `menu ${menus[i].id}: Up keeps the focus in the menu`, (await focus()).inMenu);
      if (i < menus.length - 1) {
        // Right from an item without a submenu goes to the next menu.
        await app.eval(`(() => { const it = [...document.querySelectorAll('.menu [role^=menuitem]')].find((e) => !e.hasAttribute('aria-haspopup')); it?.focus(); return true; })()`);
        await keys(app, ["Right"], 300);
        const now = await app.eval("document.querySelector('.menubar [aria-expanded=true]')?.textContent ?? ''");
        check(results, `menu ${menus[i].id}: Right opens the next menu (${now})`, (await focus()).inMenu && now.length > 0, JSON.stringify(await focus()));
      }
    }
    await keys(app, ["Escape"], 300);
    f = await focus();
    check(results, "Esc closes the menu; the focus is on the menu bar", (await app.eval("document.querySelectorAll('.menu').length")) === 0 && f.inMenubar, JSON.stringify(f));
    await keys(app, ["Escape"], 300);
    f = await focus();
    check(results, "Esc again: the focus is back in the editor", f.inEditor, JSON.stringify(f));

    // Dialogs: the first focus is inside, Tab and Shift+Tab stay inside, the focus is always visible, Esc
    // closes and the editor has the focus again.
    for (const [id, title] of DIALOGS) {
      await app.eval(`(window.mdedit.shell.run(${JSON.stringify(id)}), true)`);
      if (!(await waitFor(() => app.eval("!!document.querySelector('.dialog')"), 4000))) {
        check(results, `dialog ${title}: opens`, false);
        continue;
      }
      await sleep(250);
      f = await focus();
      const first = f.inDialog;
      const n = await app.eval("[...document.querySelectorAll('.dialog button, .dialog input, .dialog select, .dialog [tabindex=\"0\"]')].filter((e) => !e.disabled && !e.closest('[hidden]')).length");
      let inside = first;
      let visible = true;
      let why = "";
      for (let k = 0; k < n + 2; k++) {
        await keys(app, ["Tab"], 60);
        const g = await focus();
        inside &&= g.inDialog;
        const v = await app.call(focusVisible);
        if (!v.ok) {
          visible = false;
          why = `${g.text}: ${v.why}`;
        }
      }
      await keys(app, ["+Shift", "Tab", "-Shift"], 80);
      inside &&= (await focus()).inDialog;
      check(results, `dialog ${title}: the focus starts inside, Tab and Shift+Tab stay inside (${n} controls)`, inside, JSON.stringify(await focus()));
      check(results, `dialog ${title}: every focused control shows its focus`, visible, why);
      await keys(app, ["Escape"], 300);
      f = await focus();
      check(results, `dialog ${title}: Esc closes it and the editor has the focus again`, !(await app.eval("!!document.querySelector('.dialog')")) && f.inEditor, JSON.stringify(f));
    }

    // F6 visits every pane (menu bar, toolbar, info bar, editor, status bar) and comes back; the
    // toolbar is one Tab stop whose arrows move between the buttons.
    const panes = [];
    for (let k = 0; k < 7; k++) {
      await keys(app, ["F6"], 200);
      const g = await focus();
      const v = await app.call(focusVisible);
      panes.push(`${g.inMenubar ? "menubar" : g.inToolbar ? "toolbar" : g.inBars ? "bars" : g.inEditor ? "editor" : g.inStatus ? "status" : g.inFind ? "find" : g.tag}${v.ok ? "" : "(focus not visible)"}`);
    }
    check(results, `F6 cycles menu bar, toolbar, info bar, editor, status bar, each with a visible focus: ${panes.join(" > ")}`, ["menubar", "toolbar", "bars", "editor", "status"].every((p) => panes.includes(p)) && !panes.some((p) => p.includes("not visible")), panes.join(" > "));
    // To the toolbar, then the arrows.
    for (let k = 0; k < 7 && !(await focus()).inToolbar; k++) await keys(app, ["F6"], 150);
    const t1 = (await focus()).text;
    await keys(app, ["Right"], 150);
    const t2 = (await focus()).text;
    await keys(app, ["End"], 150);
    const t3 = (await focus()).text;
    await keys(app, ["Home"], 150);
    const t4 = (await focus()).text;
    check(results, `toolbar: Right, End and Home move the focus (${t1} > ${t2} > ${t3} > ${t4})`, t1 !== t2 && t3 !== t4 && t4 === t1 && (await focus()).inToolbar, `${t1} ${t2} ${t3} ${t4}`);
    await keys(app, ["Escape"], 200);
    for (let k = 0; k < 7 && !(await focus()).inEditor; k++) await keys(app, ["F6"], 150);
    check(results, "F6 back to the editor", (await focus()).inEditor);
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- NF-5: Windows contrast themes (emulated forced colors) ------------------------------------------

/** In the page: contrast of every visible text of the chrome and the document against its background. */
function contrastReport() {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(",").map((x) => parseFloat(x));
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return parse(getComputedStyle(document.body).backgroundColor);
  };
  const low = [];
  let n = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.textContent.trim()) continue;
    const el = t.parentElement;
    if (!el || el.closest("[hidden], .katex-mathml, svg, [aria-hidden=true]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.bottom < 0 || r.top > innerHeight) continue;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none") continue;
    const fg = parse(s.color);
    const bg = bgOf(el);
    if (!fg || !bg) continue;
    n++;
    const q = ratio(fg, bg);
    if (q < 4.5) low.push({ text: t.textContent.trim().slice(0, 30), sel: el.className || el.tagName, fg: s.color, bg: `rgb(${bg.r}, ${bg.g}, ${bg.b})`, ratio: Math.round(q * 100) / 100 });
  }
  return { checked: n, low: low.slice(0, 15), lowCount: low.length };
}

/** In the page: the system colours of the forced palette, as computed colours. */
function systemColours() {
  const probe = document.createElement("div");
  document.body.append(probe);
  const get = (c) => {
    probe.style.color = c;
    return getComputedStyle(probe).color;
  };
  const out = { Canvas: get("Canvas"), CanvasText: get("CanvasText"), Highlight: get("Highlight"), HighlightText: get("HighlightText"), Mark: get("Mark"), LinkText: get("LinkText"), ButtonText: get("ButtonText"), GrayText: get("GrayText") };
  probe.remove();
  return out;
}

export async function contrast(work, log, evidence) {
  live = log;
  const results = [];
  const { app } = await startWith(work, "contrast", A11Y_DOC);
  let cdp;
  try {
    cdp = await Cdp.attach(app);
    for (const scheme of ["dark", "light"]) {
      const palette = scheme === "dark" ? "a dark contrast theme (like Night sky / Aquatic)" : "a light contrast theme (like Desert)";
      await cdp.media([
        { name: "forced-colors", value: "active" },
        { name: "prefers-color-scheme", value: scheme },
      ]);
      await sleep(500);
      const sys = await app.call(systemColours);
      check(results, `${palette}: forced colors are in effect (Canvas ${sys.Canvas}, CanvasText ${sys.CanvasText}, Highlight ${sys.Highlight})`, await app.eval("matchMedia('(forced-colors: active)').matches"));
      const c = await app.call(contrastReport);
      check(results, `${palette}: every visible text (${c.checked}) has contrast >= 4.5:1 with its background`, c.lowCount === 0, JSON.stringify(c.low));
      // Pressed toolbar button (the Formatted switch, and Bold after Ctrl+B).
      const pressed = await app.eval(`(() => { const b = document.querySelector(".toolbar [aria-pressed=true]"); if (!b) return null; const s = getComputedStyle(b); return { bg: s.backgroundColor, fg: s.color, label: b.getAttribute("aria-label") ?? b.textContent }; })()`);
      check(results, `${palette}: a pressed toolbar button is drawn in Highlight (${pressed?.label})`, pressed && pressed.bg === sys.Highlight && pressed.fg === sys.HighlightText, JSON.stringify({ pressed, sys }));
      // Icons follow the text colour.
      const icons = await app.eval(`[...document.querySelectorAll(".toolbar button:not([aria-pressed=true]) svg")].map((s) => getComputedStyle(s).fill + "|" + getComputedStyle(s.closest("button")).color)`);
      check(results, `${palette}: toolbar icons are drawn in the button's text colour (${icons.length})`, icons.length > 5 && icons.every((x) => x.split("|")[0] === x.split("|")[1]), JSON.stringify(icons.slice(0, 5)));
      // Focus: a toolbar button reached by F6, a menu item, a dialog button.
      for (let k = 0; k < 7 && !(await app.call(focusInfo)).inToolbar; k++) await keys(app, ["F6"], 150);
      await keys(app, ["Right"], 150);
      let v = await app.call(focusVisible);
      check(results, `${palette}: the focused toolbar button shows a focus ring`, v.ok, v.why);
      await keys(app, ["Escape"], 150);
      await keys(app, ["+Alt", "e", "-Alt", "Down"], 300);
      const item = await app.eval(`(() => { const s = getComputedStyle(document.activeElement); return { bg: s.backgroundColor, fg: s.color, role: document.activeElement.getAttribute("role") }; })()`);
      check(results, `${palette}: the focused menu item is drawn in Highlight`, item.bg === sys.Highlight && item.fg === sys.HighlightText, JSON.stringify(item));
      if (evidence) writeFileSync(join(evidence, `contrast-${scheme}-menu.png`), await app.screenshot());
      await closeAll(app);
      await app.eval(`(window.mdedit.shell.run("file.settings"), true)`);
      await waitFor(() => app.eval("!!document.querySelector('.dialog')"), 4000);
      await keys(app, ["Tab"], 150);
      v = await app.call(focusVisible);
      const dlg = await app.call(contrastReport);
      const border = await app.eval(`(() => { const s = getComputedStyle(document.querySelector(".dialog")); return s.borderTopStyle + " " + s.borderTopWidth; })()`);
      check(results, `${palette}: Settings dialog: framed (${border}), its texts readable, its focused control shows its focus`, !/none|0px/.test(border) && dlg.lowCount === 0 && v.ok, JSON.stringify({ border, low: dlg.low, v }));
      if (evidence) writeFileSync(join(evidence, `contrast-${scheme}-settings.png`), await app.screenshot());
      await closeAll(app);
      // Find matches are marked with Mark.
      await app.eval(`(window.mdedit.shell.run("edit.find"), true)`);
      await sleep(300);
      await app.type("e");
      await sleep(500);
      const match = await app.eval(`(() => { const st = (m) => m ? { bg: getComputedStyle(m).backgroundColor, fg: getComputedStyle(m).color } : null; return { other: st(document.querySelector(".ProseMirror .find-match:not(.current)")), current: st(document.querySelector(".ProseMirror .find-match.current")) }; })()`);
      check(results, `${palette}: find matches are drawn in Mark, the current one in Highlight`, match.other?.bg === sys.Mark && match.current?.bg === sys.Highlight, JSON.stringify({ match, sys }));
      if (evidence) writeFileSync(join(evidence, `contrast-${scheme}-find.png`), await app.screenshot());
      await closeAll(app);
      // The document: table borders, alert, code and links stay visible.
      const doc = await app.eval(`(() => { const td = document.querySelector(".ProseMirror td"); const alert = document.querySelector(".ProseMirror .markdown-alert"); const a = document.querySelector(".ProseMirror a"); const code = document.querySelector(".ProseMirror pre"); const st = (e, p) => e ? getComputedStyle(e)[p] : null; return { td: st(td, "borderTopStyle") + " " + st(td, "borderTopColor"), alert: st(alert, "borderLeftStyle") + " " + st(alert, "borderLeftColor"), link: st(a, "color"), code: st(code, "borderTopStyle") + "|" + st(code, "backgroundColor") }; })()`);
      check(results, `${palette}: table cell borders, the alert's bar, the code block's frame and links are drawn (links in LinkText)`, !doc.td.startsWith("none") && !doc.alert.startsWith("none") && !doc.code.startsWith("none") && doc.link === sys.LinkText, JSON.stringify({ doc, sys }));
      // The selection is visible.
      await app.eval(`(() => { const v = window.mdedit.pmView; const S = v.state.selection.constructor; v.dispatch(v.state.tr.setSelection(S.create(v.state.doc, 3, 12))); v.focus(); return true; })()`);
      if (evidence) writeFileSync(join(evidence, `contrast-${scheme}-window.png`), await app.screenshot());
      // The raw view.
      await keys(app, ["+Control", "/", "-Control"], 900);
      const raw = await app.call(contrastReport);
      check(results, `${palette}: raw view: every visible text (${raw.checked}) has contrast >= 4.5:1`, raw.lowCount === 0, JSON.stringify(raw.low));
      if (evidence) writeFileSync(join(evidence, `contrast-${scheme}-raw.png`), await app.screenshot());
      await keys(app, ["+Control", "/", "-Control"], 900);
    }
    await cdp.media([]);
    await sleep(300);
    check(results, "the emulation ends with the check: forced colors off again", !(await app.eval("matchMedia('(forced-colors: active)').matches")));
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    cdp?.close();
    await app.close();
  }
  return results;
}
