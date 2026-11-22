// End-to-end checks of the change batch M11 (7-changes/): each section is the permanent test of one
// tracker item, written to fail before its fix. Made-up documents in the run's temporary folder.
//   - BUG-001: find scrolls the current match into view while the find bar has the focus.
//   - BUG-003: Save and the other commands that do not move the caret leave the scroll position alone.
//   - CR-003: the toolbar's Save button and the menus' icons.
//   - BUG-002: a UTF-8 file with a few Windows-1252 bytes (contract B9a).
// Input is WebDriver actions (trusted key and pointer events into the page).

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App, sleep } from "./app.mjs";
import { freshEnv } from "./files.mjs";

const KEY = { Alt: "", Control: "", Shift: "", Escape: "", Enter: "", Tab: "", F3: "", Home: "", End: "", Down: "", Up: "" };

let live = null;

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 600) });
  if (live) live(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${String(detail).slice(0, 600)}`}`);
  return ok;
}

async function waitFor(f, ms = 5000, step = 50) {
  for (let t = 0; t < ms; t += step) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
}

/** Key actions: "+X" holds X down, "-X" releases it, anything else is a press. */
async function keys(app, seq, pause = 150) {
  const actions = seq.flatMap((k) => (k.startsWith("+") && k.length > 1 ? [{ type: "keyDown", value: KEY[k.slice(1)] ?? k.slice(1) }] : k.startsWith("-") && k.length > 1 ? [{ type: "keyUp", value: KEY[k.slice(1)] ?? k.slice(1) }] : [{ type: "keyDown", value: KEY[k] ?? k }, { type: "keyUp", value: KEY[k] ?? k }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

/** "Ctrl+Shift+F3" as key actions. */
function chord(spec) {
  const parts = spec.split("+");
  const last = parts.pop() || "+";
  const key = /^[A-Z]$/.test(last) ? last.toLowerCase() : last;
  const mods = parts.map((m) => ({ Ctrl: "Control", Shift: "Shift", Alt: "Alt" })[m]);
  return [...mods.map((m) => `+${m}`), key, ...mods.reverse().map((m) => `-${m}`)];
}

/** Starts the app on a made-up document `text` (LF; written with CRLF unless `bytes` is given). */
async function start(work, name, text, { bytes = null } = {}) {
  const path = join(work, `${name}.md`);
  writeFileSync(path, bytes ?? text.replace(/\n/g, "\r\n"));
  const env = freshEnv(work, name);
  const app = await App.launch(path, { env });
  await app.ready();
  await sleep(400);
  return { app, env, path };
}

/** A first click into the formatted view (the user's: the editor has been "touched"). */
async function clickFirstParagraph(app) {
  const at = await app.call(() => {
    const p = document.querySelector(".ProseMirror p");
    const r = p.getBoundingClientRect();
    return { x: r.left + 20, y: r.top + r.height / 2 };
  });
  await app.click(at.x, at.y);
}

/** Where the current selection is, against the visible part of the active view's own pane. */
function selectionOnScreen() {
  const c = window.mdedit.controller;
  if (c.active === "pm") {
    const v = window.mdedit.pmView;
    const s = v.state.selection;
    const host = document.querySelector(".pm-host");
    const b = host.getBoundingClientRect();
    const a = v.coordsAtPos(s.from);
    const z = v.coordsAtPos(s.to);
    return { visible: a.top >= b.top && z.bottom <= b.bottom, text: v.state.doc.textBetween(s.from, s.to), from: s.from, scroll: host.scrollTop, focusInBar: !!document.activeElement?.closest(".findbar") };
  }
  const v = window.mdedit.cmView;
  const s = v.state.selection.main;
  const b = v.scrollDOM.getBoundingClientRect();
  const a = v.coordsAtPos(s.from);
  const z = v.coordsAtPos(s.to);
  return { visible: !!a && !!z && a.top >= b.top && z.bottom <= b.bottom, text: v.state.sliceDoc(s.from, s.to), from: s.from, scroll: v.scrollDOM.scrollTop, focusInBar: !!document.activeElement?.closest(".findbar") };
}

// ---- BUG-001: find scrolls the match into view -------------------------------------------------

/** 300 paragraphs, "needle" in three of them far apart. */
export function longDoc(n = 300, needles = [30, 150, 270]) {
  const lines = ["# Long made-up document", ""];
  for (let i = 1; i <= n; i++) lines.push(`Paragraph ${i} of a made-up text, long enough to fill a line of the window${needles.includes(i) ? " with a needle in it" : ""}.`, "");
  return lines.join("\n");
}

export async function findScroll(work, log, shots) {
  live = log;
  const results = [];
  const { app } = await start(work, "findscroll", longDoc());
  try {
    await clickFirstParagraph(app);
    for (const view of ["formatted", "raw"]) {
      if (view === "raw") {
        await keys(app, ["Escape"], 200);
        await app.toggle();
      }
      // The caret to the start, the pane to the top.
      await app.eval(`(() => { const c = window.mdedit.controller; if (c.active === "pm") { const v = window.mdedit.pmView; v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.atStart(v.state.doc))); document.querySelector(".pm-host").scrollTop = 0; } else { const v = window.mdedit.cmView; v.dispatch({ selection: { anchor: 0 } }); v.scrollDOM.scrollTop = 0; } return true; })()`);
      await sleep(200);
      await keys(app, chord("Ctrl+F"), 300);
      await app.eval("(() => { const i = document.querySelector('.findbar input'); i.value = 'needle'; i.dispatchEvent(new Event('input')); return true; })()");
      await sleep(200);
      const count = () => app.eval("document.querySelector('.find-count').textContent");
      const button = (action) => app.eval(`(() => { document.querySelector('.findbar button[data-action="${action}"]').click(); return true; })()`);
      const steps = [
        ["Enter", "2 of 3", () => keys(app, ["Enter"], 400)],
        ["Enter again", "3 of 3", () => keys(app, ["Enter"], 400)],
        ["Shift+Enter", "2 of 3", () => keys(app, chord("Shift+Enter"), 400)],
        ["F3", "3 of 3", () => keys(app, ["F3"], 400)],
        ["Shift+F3", "2 of 3", () => keys(app, chord("Shift+F3"), 400)],
        ["Next button", "3 of 3", async () => (await button("find.next"), sleep(400))],
        ["Previous button", "2 of 3", async () => (await button("find.previous"), sleep(400))],
        ["Next again", "3 of 3", async () => (await button("find.next"), sleep(400))],
        ["Next wraps to the first", "1 of 3", () => keys(app, ["Enter"], 400)],
      ];
      for (const [how, want, run] of steps) {
        const before = await app.call(selectionOnScreen);
        await run();
        const at = await app.call(selectionOnScreen);
        const n = await count();
        check(results, `${view} view, ${how}: the match (${want}) is selected and inside the visible part of the document; the focus stays in the find bar`, n === want && at.text === "needle" && at.visible && at.focusInBar && at.scroll !== before.scroll, JSON.stringify({ n, at, before: before.scroll }));
      }
      if (shots && view === "formatted") writeFileSync(join(shots, "bug001-find-formatted.png"), await app.screenshot());
      // Replace (Alt+E): the current match is replaced and the next one is selected and shown.
      await keys(app, ["Enter"], 300); // 2 of 3
      await keys(app, chord("Ctrl+H"), 300);
      await app.eval("(() => { const r = document.querySelectorAll('.findbar input')[1]; r.value = 'pin'; r.dispatchEvent(new Event('input')); document.querySelector('.findbar input').focus(); return true; })()");
      await sleep(150);
      const before = await app.call(selectionOnScreen);
      await keys(app, ["+Alt", "e", "-Alt"], 500);
      const at = await app.call(selectionOnScreen);
      const n = await count();
      check(results, `${view} view, Replace: the next match is selected and inside the visible part of the document`, n === "2 of 2" && at.text === "needle" && at.visible && at.focusInBar && at.scroll !== before.scroll, JSON.stringify({ n, at, before: before.scroll }));
      await keys(app, ["Escape"], 300);
      await keys(app, chord("Ctrl+Z"), 300);
      const text = await app.eval(`window.mdedit.controller.active === "pm" ? window.mdedit.controller.pm.doc.textContent : window.mdedit.controller.cm.doc.toString()`);
      check(results, `${view} view: Ctrl+Z undoes the replacement`, (text.match(/needle/g) ?? []).length === 3 && !text.includes("pin"), "");
    }
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}
