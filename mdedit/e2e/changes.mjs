// End-to-end checks of the change batch M11 (7-changes/): each section is the permanent test of one
// tracker item, written to fail before its fix. Made-up documents in the run's temporary folder.
//   - BUG-001: find scrolls the current match into view while the find bar has the focus.
//   - BUG-003: Save and the other commands that do not move the caret leave the scroll position alone.
//   - CR-003: the toolbar's Save button and the menus' icons.
//   - BUG-002: a UTF-8 file with a few Windows-1252 bytes (contract B9a).
// Input is WebDriver actions (trusted key and pointer events into the page).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App, sleep } from "./app.mjs";
import { freshEnv } from "./files.mjs";

const KEY = { F6: "", Alt: "", Control: "", Shift: "", Escape: "", Enter: "", Tab: "", F3: "", Home: "", End: "", Down: "", Up: "" };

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
        // From the caret at the top, the first Enter selects the first match (CMD-9 v0.10, CR-007).
        ["Enter", "1 of 3", () => keys(app, ["Enter"], 400)],
        ["Enter again", "2 of 3", () => keys(app, ["Enter"], 400)],
        ["Shift+Enter", "1 of 3", () => keys(app, chord("Shift+Enter"), 400)],
        ["F3", "2 of 3", () => keys(app, ["F3"], 400)],
        ["Shift+F3", "1 of 3", () => keys(app, chord("Shift+F3"), 400)],
        ["Next button", "2 of 3", async () => (await button("find.next"), sleep(400))],
        ["Previous button", "1 of 3", async () => (await button("find.previous"), sleep(400))],
        ["Next again", "2 of 3", async () => (await button("find.next"), sleep(400))],
        ["Enter to the last", "3 of 3", () => keys(app, ["Enter"], 400)],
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


// ---- BUG-003: Save leaves the scroll position alone ---------------------------------------------

/** The active pane's scroll position and where its first visible line of text stands. */
function paneState() {
  const c = window.mdedit.controller;
  if (c.active === "pm") {
    const host = document.querySelector(".pm-host");
    const v = window.mdedit.pmView;
    const box = host.getBoundingClientRect();
    const hit = v.posAtCoords({ left: box.left + box.width / 2, top: box.top + 40 });
    const pos = hit ? hit.pos : 0;
    return { scroll: host.scrollTop, pos, top: Math.round(v.coordsAtPos(pos).top - box.top), dirty: c.dirty };
  }
  const v = window.mdedit.cmView;
  const box = v.scrollDOM.getBoundingClientRect();
  const pos = v.posAtCoords({ x: box.left + 60, y: box.top + 40 }) ?? 0;
  return { scroll: v.scrollDOM.scrollTop, pos, top: Math.round((v.coordsAtPos(pos)?.top ?? 0) - box.top), dirty: c.dirty };
}

/** Puts the caret in paragraph `n` and types a letter there (a real edit, the caret on screen). */
async function editAt(app, n) {
  await app.call((n) => {
    const c = window.mdedit.controller;
    const word = `Paragraph ${n} `;
    if (c.active === "pm") {
      const v = window.mdedit.pmView;
      let at = null;
      v.state.doc.descendants((node, pos) => {
        if (at !== null) return false;
        if (node.isText && node.text.startsWith(word)) at = pos + word.length;
        return !node.isText;
      });
      v.focus();
      v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.create(v.state.doc, at)).scrollIntoView());
    } else {
      const v = window.mdedit.cmView;
      const at = v.state.doc.toString().indexOf(word) + word.length;
      v.focus();
      v.dispatch({ selection: { anchor: at }, scrollIntoView: true });
    }
    return true;
  }, n);
  await sleep(200);
  await keys(app, ["z"], 300);
}

/** Scrolls the active pane to `y` (away from the caret). */
async function scrollPane(app, y) {
  await app.call((y) => {
    const c = window.mdedit.controller;
    (c.active === "pm" ? document.querySelector(".pm-host") : window.mdedit.cmView.scrollDOM).scrollTop = y;
    return true;
  }, y);
  await sleep(300);
}

async function waitSaved(app) {
  return waitFor(async () => !(await app.eval("window.mdedit.controller.dirty")) && !(await app.eval("window.mdedit.busy")), 8000);
}

export async function saveScroll(work, log, shots) {
  live = log;
  const results = [];
  const { app } = await start(work, "savescroll", longDoc(200, []));
  try {
    await clickFirstParagraph(app);
    const fileMenuByMouse = async () => {
      const b = await app.call(() => {
        const r = document.querySelector('.menubar [data-menu="file"]').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await app.click(b.x, b.y);
      await sleep(300);
      const it = await app.call(() => {
        const r = document.querySelector('.menu [data-command="file.save"]').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await app.click(it.x, it.y);
    };
    const ways = [
      ["File > Save by mouse", fileMenuByMouse],
      ["File > Save by keyboard (Alt, F, S)", () => keys(app, ["Alt", "f", "s"], 200)],
      ["Ctrl+S", () => keys(app, chord("Ctrl+S"), 200)],
    ];
    for (const view of ["formatted", "raw"]) {
      if (view === "raw") await app.toggle();
      for (const [how, save] of ways) {
        // Away from the caret: the caret in paragraph 150, the pane scrolled up to near the top.
        await editAt(app, 150);
        await scrollPane(app, 900);
        const before = await app.call(paneState);
        await save();
        const saved = await waitSaved(app);
        await sleep(400);
        const after = await app.call(paneState);
        // The scroll position as the user sees it: the same text at the top of the pane, at the same
        // height. (After a save the blocks are drawn anew; off-screen ones may take another estimated
        // height, so scrollTop itself can differ by those pixels while nothing on screen moves.)
        check(results, `${view} view, ${how}, caret off screen: saved; the same text at the same place at the top of the pane`, saved && before.dirty && after.pos === before.pos && Math.abs(after.top - before.top) <= 1 && Math.abs(after.scroll - before.scroll) < 50, JSON.stringify({ before, after, saved }));
        // The caret on screen: nothing moves either (triage saw the text move by about 8 px).
        await editAt(app, 100);
        const before2 = await app.call(paneState);
        await save();
        const saved2 = await waitSaved(app);
        await sleep(400);
        const after2 = await app.call(paneState);
        check(results, `${view} view, ${how}, caret on screen: the text does not move`, saved2 && after2.pos === before2.pos && Math.abs(after2.top - before2.top) <= 1 && Math.abs(after2.scroll - before2.scroll) < 50, JSON.stringify({ before2, after2, saved2 }));
        // The keys still go into the document after the save.
        const typed = await app.eval("window.mdedit.controller.active === 'pm' ? window.mdedit.controller.pm.doc.textContent : window.mdedit.controller.cm.doc.toString()");
        await keys(app, ["q"], 300);
        const typedAfter = await app.eval("window.mdedit.controller.active === 'pm' ? window.mdedit.controller.pm.doc.textContent : window.mdedit.controller.cm.doc.toString()");
        check(results, `${view} view, ${how}: after the save the keys still go into the document`, typedAfter.length === typed.length + 1 && typedAfter.includes("zq"), JSON.stringify(await app.eval("document.activeElement?.className ?? null")));
      }
    }
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- CR-003: the toolbar's Save button and the menus' icons ----------------------------------------

export async function saveButton(work, log, shots) {
  live = log;
  const results = [];
  const { app, path } = await start(work, "savebutton", longDoc(120, []));
  try {
    await clickFirstParagraph(app);
    const button = () => app.eval(`(() => { const b = document.querySelector('.toolbar [data-command="file.save"]'); const h = document.querySelector('.toolbar .heading-list'); const r = b.getBoundingClientRect(); const first = document.querySelector('.toolbar button'); return { disabled: b.disabled, title: b.title, name: b.getAttribute('aria-label'), svg: !!b.querySelector('svg'), first: first === b, leftOfHeading: r.right <= h.getBoundingClientRect().left, x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const clean = await button();
    check(results, "the Save button is the first on the toolbar, left of the heading list, a diskette icon, tooltip \"Save (Ctrl+S)\", disabled while clean", clean.first && clean.leftOfHeading && clean.svg && clean.title === "Save (Ctrl+S)" && clean.name === "Save" && clean.disabled, JSON.stringify(clean));
    await editAt(app, 100);
    await sleep(300);
    const dirty = await button();
    check(results, "after an edit the Save button is enabled", !dirty.disabled, JSON.stringify(dirty));
    if (shots) writeFileSync(join(shots, "cr003-toolbar-save.png"), await app.screenshot());
    await scrollPane(app, 600);
    const before = await app.call(paneState);
    await app.click(dirty.x, dirty.y);
    const saved = await waitSaved(app);
    await sleep(400);
    const after = await app.call(paneState);
    const onDisk = readFileSync(path, "utf8");
    const again = await button();
    check(results, "a click on Save saves the file; the button is disabled again; the scroll position stays", saved && onDisk.includes("Paragraph 100 z") && again.disabled && Math.abs(after.scroll - before.scroll) <= 1 && after.pos === before.pos, JSON.stringify({ saved, again: again.disabled, before, after }));
    // By keyboard (review of M11, 4): F6 to the toolbar, Home to Save, Enter. Save becomes disabled
    // while it has the focus: the focus goes back to the document, the tab stop to an enabled button.
    await editAt(app, 100);
    await sleep(300);
    const where = () => app.eval(`(() => { const a = document.activeElement; const stop = document.querySelector(".toolbar button[tabindex='0']"); return { inToolbar: !!a?.closest(".toolbar"), command: a?.dataset?.command ?? null, inEditor: !!a?.closest(".ProseMirror"), stop: stop ? { command: stop.dataset.command ?? stop.className, disabled: stop.disabled } : null }; })()`);
    for (let i = 0; i < 6 && !(await where()).inToolbar; i++) await keys(app, ["F6"], 200);
    await keys(app, ["Home"], 200);
    const onSave = await where();
    await keys(app, ["Enter"], 300);
    const savedByKey = await waitSaved(app);
    await sleep(400);
    const after2 = await where();
    await keys(app, ["q"], 300);
    const typed = (await app.eval("window.mdedit.controller.pm.doc.textContent")).includes("Paragraph 100 zq");
    check(results, "Save by keyboard: saved; Save disabled, the focus back in the document (typing goes there), the toolbar's tab stop on an enabled button", onSave.command === "file.save" && savedByKey && after2.inEditor && after2.stop && !after2.stop.disabled && typed, JSON.stringify({ onSave, after2, typed }));
    // The menus: File > Save shows the diskette; items with a toolbar button show its icon; the others
    // show none, and every label starts at the same place.
    const menu = async (id) => {
      await app.eval(`(document.querySelector('.menubar [data-menu="${id}"]').click(), true)`);
      await sleep(300);
      const rows = await app.eval(`[...document.querySelectorAll('.menu [role^="menuitem"]')].map((r) => ({ id: r.dataset.command, icon: !!r.querySelector('.icon svg'), path: r.querySelector('.icon path')?.getAttribute('d') ?? null, text: Math.round(r.querySelector('.text').getBoundingClientRect().left) }))`);
      return rows;
    };
    const file = await menu("file");
    if (shots) writeFileSync(join(shots, "cr003-file-menu.png"), await app.screenshot());
    await keys(app, ["Escape"], 200);
    const tbPath = await app.eval(`document.querySelector('.toolbar [data-command="file.save"] path').getAttribute('d')`);
    const save = file.find((r) => r.id === "file.save");
    const lined = new Set(file.map((r) => r.text)).size === 1;
    check(results, "File > Save shows the toolbar's diskette; File > Open and the others show none; the labels line up", save?.icon && save.path === tbPath && file.filter((r) => r.icon).length === 1 && lined, JSON.stringify(file));
    const format = await menu("format");
    if (shots) writeFileSync(join(shots, "cr003-format-menu.png"), await app.screenshot());
    await keys(app, ["Escape"], 200);
    const withIcon = format.filter((r) => r.icon).map((r) => r.id).sort();
    const want = ["format.bold", "format.bulletList", "format.code", "format.italic", "format.orderedList", "format.quote", "format.strike", "format.taskList", "format.underline"];
    check(results, "Format: Bold, Italic, Strikethrough, Underline, Quote, Inline Code and the three lists show their toolbar icons; the labels line up", want.every((id) => withIcon.includes(id)) && new Set(format.map((r) => r.text)).size === 1, JSON.stringify(withIcon));
    // The icon follows the theme: drawn in the button's own text colour, in light and in dark.
    const colours = async () => app.eval(`(() => { const b = document.querySelector('.toolbar [data-command="file.save"]'); return [getComputedStyle(b.querySelector('svg')).fill, getComputedStyle(b).color]; })()`);
    const light = await colours();
    await app.eval(`(window.mdedit.shell.setSettings({ theme: "dark" }), true)`);
    await sleep(400);
    const dark = await colours();
    if (shots) writeFileSync(join(shots, "cr003-toolbar-dark.png"), await app.screenshot());
    await app.eval(`(window.mdedit.shell.setSettings({ theme: "system" }), true)`);
    await sleep(300);
    check(results, "the diskette is drawn in the toolbar's text colour, in the light and the dark theme", light[0] === light[1] && dark[0] === dark[1] && light[1] !== dark[1], JSON.stringify({ light, dark }));
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- BUG-002: a UTF-8 file with a few Windows-1252 bytes (contract B9a) --------------------------

/** Made-up bytes like the item's file: correct UTF-8 dashes, and one line with 96 and B7 written by "another tool". */
export function strayFile() {
  const parts = [Buffer.from("# Stray bytes\r\n\r\nA correct dash – and a long one — here.\r\n\r\n", "utf8"), Buffer.from([0x42, 0x61, 0x64, 0x20, 0x96, 0x20, 0x6c, 0x69, 0x6e, 0x65, 0x20, 0xb7, 0x20, 0x68, 0x65, 0x72, 0x65, 0x2e, 0x0d, 0x0a]), Buffer.from("\r\nLast line.\r\n", "utf8")];
  return Buffer.concat(parts);
}

const STRAY_LINE = Buffer.from([0x42, 0x61, 0x64, 0x20, 0x96, 0x20, 0x6c, 0x69, 0x6e, 0x65, 0x20, 0xb7, 0x20, 0x68, 0x65, 0x72, 0x65, 0x2e, 0x0d, 0x0a]);

async function strayOpen(work, name) {
  const { app, path } = await start(work, name, "", { bytes: strayFile() });
  await clickFirstParagraph(app);
  const bar = await waitFor(() => app.eval(`(() => { const b = document.querySelector('[data-bar="stray"]'); return b ? { text: b.textContent, actions: [...b.querySelectorAll("button.action")].map((x) => x.textContent) } : null; })()`), 4000);
  const status = await app.eval("document.querySelector('.status .encoding')?.textContent ?? ''");
  const text = await app.eval("window.mdedit.controller.pm.doc.textContent");
  return { app, path, bar, status, text };
}

/** Clicks one of the bar's buttons by its label. */
async function barButton(app, label) {
  const at = await app.call((l) => {
    const b = [...document.querySelectorAll('[data-bar="stray"] button.action')].find((x) => x.textContent.replace(/&/g, "") === l);
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, label);
  if (!at) throw new Error(`no "${label}" on the bar`);
  await app.click(at.x, at.y);
  await sleep(300);
}

/** Types `s` at the end of the last paragraph. */
async function typeAtEnd(app, s) {
  await app.eval(`(() => { const v = window.mdedit.pmView; v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.atEnd(v.state.doc))); return true; })()`);
  await sleep(150);
  for (const ch of s) await keys(app, [ch], 40);
}

export async function strayBytes(work, log, shots) {
  live = log;
  const results = [];
  // Keep as is: the bar closes; an edit elsewhere is saved, the stray line keeps its bytes.
  let { app, path, bar, status, text } = await strayOpen(work, "stray-keep");
  try {
    check(results, "open: the info bar says the file is UTF-8 with 2 characters in another encoding (windows-1252) on line 5, with Convert to UTF-8 and Keep as is", bar && /This file is UTF-8, but 2 characters \(line 5\) are in another encoding \(windows-1252\)\./.test(bar.text) && bar.actions.join("|") === "Convert to UTF-8|Keep as is", JSON.stringify(bar));
    check(results, "open: the status bar shows UTF-8; the correct characters and the stray ones show as they are meant", /^UTF-8$/i.test(status.trim()) && text.includes("A correct dash – and a long one — here.") && text.includes("Bad – line · here."), `${status} | ${text}`);
    if (shots) writeFileSync(join(shots, "bug002-stray-bar.png"), await app.screenshot());
    await barButton(app, "Keep as is");
    const after = await app.eval(`[!!document.querySelector('[data-bar="stray"]'), window.mdedit.controller.dirty]`);
    check(results, "Keep as is closes the bar and changes nothing", !after[0] && !after[1], JSON.stringify(after));
    await typeAtEnd(app, " Edited");
    await keys(app, chord("Ctrl+S"), 300);
    const saved = await waitSaved(app);
    const bytes = readFileSync(path);
    const expected = Buffer.concat([strayFile().subarray(0, strayFile().length - "Last line.\r\n".length), Buffer.from("Last line. Edited\r\n", "utf8")]);
    check(results, "Keep as is, edit, Ctrl+S: saved without a question; the stray line is byte for byte as it was, the edited line is UTF-8", saved && bytes.includes(STRAY_LINE) && bytes.equals(expected), bytes.toString("hex").slice(0, 400));
    // Save As to another file with the encoding left as it is: the whole text as shown, valid UTF-8
    // (review of M11, finding 1).
    const other = join(work, "stray-keep-copy.md");
    await app.invoke("e2e_dialog_answer", { answer: { path: other } });
    await keys(app, chord("Ctrl+Shift+S"), 300);
    await app.idle();
    const copied = await waitFor(async () => (existsSync(other) ? readFileSync(other) : null), 5000);
    const wantCopy = Buffer.from("# Stray bytes\r\n\r\nA correct dash – and a long one — here.\r\n\r\nBad – line · here.\r\n\r\nLast line. Edited\r\n", "utf8");
    check(results, "Save As to another file, encoding unchanged: the whole text as shown, valid UTF-8 (no stray byte copied)", copied && copied.equals(wantCopy), copied?.toString("hex").slice(0, 400));
    check(results, "no page errors (keep)", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  // Convert to UTF-8: the document counts as changed; the save writes the whole file as UTF-8.
  ({ app, path, bar } = await strayOpen(work, "stray-convert"));
  try {
    await barButton(app, "Convert to UTF-8");
    const state = await app.eval(`[!!document.querySelector('[data-bar="stray"]'), window.mdedit.controller.dirty]`);
    const title = await app.title();
    const disk = readFileSync(path);
    check(results, "Convert to UTF-8: the bar closes, the document is changed (title *), nothing is written yet", !state[0] && state[1] && title.startsWith("*") && disk.equals(strayFile()), JSON.stringify({ state, title }));
    await keys(app, chord("Ctrl+S"), 300);
    const saved = await waitSaved(app);
    const bytes = readFileSync(path);
    const want = "# Stray bytes\r\n\r\nA correct dash – and a long one — here.\r\n\r\nBad – line · here.\r\n\r\nLast line.\r\n";
    let valid = true;
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      valid = false;
    }
    check(results, "Convert to UTF-8, Ctrl+S: the whole file is valid UTF-8 (96 and B7 written as E2 80 93 and C2 B7), every character as shown", saved && valid && bytes.equals(Buffer.from(want, "utf8")), bytes.toString("hex").slice(0, 400));
    const status = await app.eval("document.querySelector('.status .encoding')?.textContent ?? ''");
    check(results, "after the save: clean, UTF-8", !(await app.eval("window.mdedit.controller.dirty")) && /^UTF-8$/i.test(status.trim()), status);
    check(results, "no page errors (convert)", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  // Contract v1.5: an edit that removes the only correct multi-byte character (V = 1, I = 1 → V = 0)
  // would leave a file that reopens as windows-1252; the save writes the whole text as UTF-8 instead.
  const small = Buffer.concat([Buffer.from("A — b\r\n\r\n", "utf8"), Buffer.from([0x42, 0x61, 0x64, 0x20, 0x96, 0x20, 0x78, 0x0d, 0x0a])]);
  ({ app, path } = await start(work, "stray-v15", "", { bytes: small }));
  try {
    await clickFirstParagraph(app);
    const shown = await waitFor(() => app.eval(`!!document.querySelector('[data-bar="stray"]')`), 4000);
    await app.eval(`(() => { const v = window.mdedit.pmView; let at = null; v.state.doc.descendants((n, pos) => { if (at === null && n.isText && n.text.includes("—")) at = pos + n.text.indexOf("—"); return !n.isText; }); v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.create(v.state.doc, at, at + 2))); return true; })()`);
    await sleep(150);
    await keys(app, [""], 200); // Backspace: "A — b" becomes "A b"
    await keys(app, chord("Ctrl+S"), 300);
    const saved = await waitSaved(app);
    const bytes = readFileSync(path);
    let valid = true;
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      valid = false;
    }
    const barAfter = await app.eval(`!!document.querySelector('[data-bar="stray"]')`);
    check(results, "v1.5: the — edited away (no correct UTF-8 character left), Ctrl+S: no question, the whole file valid UTF-8, the stray byte written as E2 80 93; the bar gone", shown && saved && valid && bytes.equals(Buffer.from("A b\r\n\r\nBad – x\r\n", "utf8")) && !barAfter, `${shown} ${saved} ${valid} ${barAfter} ${bytes.toString("hex")}`);
  } finally {
    await app.close();
  }
  ({ app } = await start(work, "stray-v15-reopen", "", { bytes: readFileSync(path) }));
  try {
    await sleep(500);
    const bar = await app.eval(`!!document.querySelector('[data-bar="stray"]')`);
    const status = await app.eval("document.querySelector('.status .encoding')?.textContent ?? ''");
    const text = await app.eval("window.mdedit.controller.pm.doc.textContent");
    check(results, "v1.5: the saved file reopens as UTF-8, without the bar, every character as shown", !bar && /^UTF-8$/i.test(status.trim()) && text.includes("Bad – x"), `${bar} ${status} ${text}`);
  } finally {
    await app.close();
  }
  // BUG-006: while the bar is open, every save shows the count and lines of the bytes just written.
  // Stray bytes on lines 5 and 7; an edit of line 7 writes it as UTF-8, so one is left, on line 5.
  const two = Buffer.concat([Buffer.from("# Two\r\n\r\nGood – — · here.\r\n\r\n", "utf8"), Buffer.from([0x58, 0x20, 0x96, 0x20, 0x79, 0x0d, 0x0a, 0x0d, 0x0a, 0x5a, 0x20, 0xb7, 0x20, 0x77, 0x0d, 0x0a])]);
  ({ app, path } = await start(work, "stray-count", "", { bytes: two }));
  try {
    const barNow = () => app.eval(`document.querySelector('[data-bar="stray"] span')?.textContent ?? null`);
    const before = await waitFor(barNow, 4000);
    check(results, "BUG-006: open: the bar says 2 characters on lines 5, 7", before === "This file is UTF-8, but 2 characters (lines 5, 7) are in another encoding (windows-1252).", before);
    // The bar is marked, to see that the save changes its text in place (review of M12).
    await app.eval(`(document.querySelector('[data-bar="stray"]').dataset.probe = "before", true)`);
    await typeAtEnd(app, " Edited");
    await keys(app, chord("Ctrl+S"), 300);
    const saved = await waitSaved(app);
    const bytes = readFileSync(path);
    const want = Buffer.concat([two.subarray(0, two.length - 7), Buffer.from("Z · w Edited\r\n", "utf8")]);
    const after = await waitFor(async () => ((await barNow()) !== before ? barNow() : null), 3000);
    const inPlace = await app.eval(`document.querySelector('[data-bar="stray"]')?.dataset.probe === "before"`);
    check(results, "BUG-006: an edit of line 7, Ctrl+S: line 7 written as UTF-8, line 5 kept; the same bar now says 1 character on line 5", saved && bytes.equals(want) && after === "This file is UTF-8, but 1 character (line 5) is in another encoding (windows-1252)." && inPlace, `${saved} ${after} ${inPlace} ${bytes.toString("hex")}`);
    // A bar the user closed stays closed after the next save.
    await app.eval(`(document.querySelector('[data-bar="stray"] button.close').click(), true)`);
    await typeAtEnd(app, "!");
    await keys(app, chord("Ctrl+S"), 300);
    const savedAgain = await waitSaved(app);
    await sleep(300);
    check(results, "BUG-006: a bar closed with × stays closed after the next save", savedAgain && (await barNow()) === null, await barNow());
    check(results, "no page errors (count)", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}
