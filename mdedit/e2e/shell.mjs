// End-to-end checks of milestone 6 (ARCHITECTURE §11, §16 row 6): the shell. "Every command of UI-1
// reachable by keyboard" (a walk over the whole command list, by menu access keys and by shortcut),
// the theme switch (light / dark / follow Windows; both views and all the chrome; no restart), the
// zoom range (both views, the ends clamp, persisted), the native context menu (spelling suggestions,
// the app's own items, keyboard), find and replace, settings.
//
// Input is WebDriver actions (trusted key and pointer events into the page). WebView2's native
// context menu is drawn outside the page: it is opened with a WebDriver right-click, read back with
// the e2e build's `e2e_context_menu`, pictured from the screen, and answered with real keys
// (`os-keys.ps1`) only while the MDEdit window is the foreground window. The clipboard's text is
// saved before and restored after the checks that use it.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App, ROOT, sleep } from "./app.mjs";
import { freshEnv } from "./files.mjs";

const HERE = join(ROOT, "e2e");
const KEY = { Alt: "\uE00A", Control: "\uE009", Shift: "\uE008", Escape: "\uE00C", Enter: "\uE007", Tab: "\uE004", F10: "\uE03A", Down: "\uE015", End: "\uE010", NumpadAdd: "\uE025", NumpadSubtract: "\uE027" };

const DOC = `# Walk

A plain paragraph with **bold** text, a [link](https://example.com/) and a mispelled word.

CUTME COPYME PASTEHERE

Another wrod here.

| Name | Value |
| ---- | ----- |
| one  | 1     |
| two  | 2     |

> [!NOTE]
> An alert.

- item one
- item two
`;

/** Set by a section: each result is also printed as it comes (a long section that stops still shows how far it got). */
let live = null;

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 400) });
  if (live) live(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${String(detail).slice(0, 400)}`}`);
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

function ps(script, args) {
  try {
    return execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, script), ...args], { encoding: "utf8" }).trim();
  } catch (e) {
    return String(e.stdout ?? e.message).trim();
  }
}

/**
 * The system clipboard is the user's (review F3). By default no check touches it: the walk reaches
 * Edit > Cut / Copy / Paste with the page's clipboard calls replaced by recorders, and the checks
 * that need the real clipboard are skipped. With MDEDIT_E2E_CLIPBOARD=1 they run, and the whole
 * clipboard (every memory format, byte for byte) is saved before and restored after them
 * (os-clipboard.ps1).
 */
const CLIPBOARD = process.env.MDEDIT_E2E_CLIPBOARD === "1";

function saveClipboard(work) {
  if (!CLIPBOARD) return null;
  const dir = join(work, "clipboard-of-the-user");
  const r = ps("os-clipboard.ps1", ["-Dir", dir, "-Save"]);
  if (!r.startsWith("saved")) throw new Error(`the clipboard could not be saved (${r}); no clipboard check runs`);
  return dir;
}

function restoreClipboard(dir, log) {
  if (!dir) return;
  const r = ps("os-clipboard.ps1", ["-Dir", dir, "-Restore"]);
  if (!r.startsWith("restored")) log?.(`  WARNING the clipboard was not restored (${r}); its saved copy is in ${dir}`);
}

function skip(log, name) {
  log(`  skip ${name} (uses the system clipboard; set MDEDIT_E2E_CLIPBOARD=1 to run it)`);
}

/** Key actions: "+X" holds X down, "-X" releases it, anything else is a press. */
async function keys(app, seq, pause = 120) {
  const actions = seq.flatMap((k) => (k.startsWith("+") && k.length > 1 ? [{ type: "keyDown", value: KEY[k.slice(1)] ?? k.slice(1) }] : k.startsWith("-") && k.length > 1 ? [{ type: "keyUp", value: KEY[k.slice(1)] ?? k.slice(1) }] : [{ type: "keyDown", value: KEY[k] ?? k }, { type: "keyUp", value: KEY[k] ?? k }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

/** "Ctrl+Shift+7" as key actions. */
function chord(spec) {
  const parts = spec.split("+");
  // A capital letter would be sent with Shift: the letter keys are lower case (Shift is its own part).
  const last = parts.pop() || "+";
  const key = /^[A-Z]$/.test(last) ? last.toLowerCase() : last;
  const mods = parts.map((m) => ({ Ctrl: "Control", Shift: "Shift", Alt: "Alt" })[m]);
  return [...mods.map((m) => `+${m}`), key, ...mods.reverse().map((m) => `-${m}`)];
}

const ran = (app) => app.eval("window.mdedit.shell.ran.length");
const lastRan = (app) => app.eval("window.mdedit.shell.ran.slice(-1)[0] ?? null");
const menusOpen = (app) => app.eval("document.querySelectorAll('.menu').length");
const dialogOpen = (app) => app.eval("!!document.querySelector('.dialog')");
const findOpen = (app) => app.eval("!document.querySelector('.findbar').hidden");
const docText = (app) => app.eval(`window.mdedit.controller.active === "pm" ? window.mdedit.controller.pm.doc.textContent : window.mdedit.controller.cm.doc.toString()`);
const docKey = (app) => app.eval(`(() => { const c = window.mdedit.controller; return c.active === "pm" ? JSON.stringify(c.pm.doc.toJSON()) : c.cm.doc.toString(); })()`);

/** Puts the formatted view's selection on occurrence `n` of `word` (`caret`: a caret inside it). */
function pageSelect({ word, n, caret }) {
  const v = window.mdedit.pmView;
  const st = v.state;
  let k = 0;
  let at = null;
  st.doc.descendants((node, pos) => {
    if (at !== null) return false;
    if (!node.isText) return true;
    for (let i = node.text.indexOf(word); i >= 0; i = node.text.indexOf(word, i + 1)) {
      if (k++ === (n ?? 0)) {
        at = pos + i;
        return false;
      }
    }
    return false;
  });
  if (at === null) return null;
  const TS = window.__TextSelection;
  v.dispatch(st.tr.setSelection(caret ? TS.create(st.doc, at + 1) : TS.create(st.doc, at, at + word.length)));
  return at;
}

async function select(app, word, opts = {}) {
  const r = await app.call(pageSelect, { word, n: opts.n ?? 0, caret: !!opts.caret });
  if (r === null) throw new Error(`no "${word}" in the document: ${await docText(app)}; ran ${JSON.stringify(await app.eval("window.mdedit.shell.ran.slice(-8)"))}`);
}

async function start(work, name, { file = true } = {}) {
  const path = join(work, `${name}.md`);
  writeFileSync(path, DOC.replace(/\n/g, "\r\n"));
  const env = freshEnv(work, name);
  const app = await App.launch(file ? path : null, { env });
  await app.ready();
  await sleep(300);
  // A first click in the document (the user's, so spell checking runs: prototype P4), and the
  // TextSelection class for placing the caret.
  const at = await app.call(() => {
    const p = document.querySelector(".ProseMirror p");
    const r = p.getBoundingClientRect();
    return { x: r.left + 20, y: r.top + r.height / 2 };
  });
  await app.click(at.x, at.y);
  await app.eval("(window.__TextSelection = window.mdedit.pmView.state.selection.constructor, true)");
  return { app, env, path };
}

/** Escape until no menu, dialog or find bar is open. */
async function settle(app) {
  for (let i = 0; i < 4 && ((await menusOpen(app)) > 0 || (await dialogOpen(app)) || (await app.eval("document.querySelector('.menubar').classList.contains('keys')"))); i++) await keys(app, ["Escape"]);
  if (await findOpen(app)) await keys(app, ["Escape"]);
}

// ---- UI-7: every command by keyboard ---------------------------------------------------------------

/** Before a command runs: what it needs (a selection, a list item, a table cell, a dialog answer). */
async function prepare(app, id) {
  const inPm = (await app.eval("window.mdedit.controller.active")) === "pm";
  if (id === "file.open") return app.invoke("e2e_dialog_answer", { answer: { paths: [] } });
  if (id === "file.saveAs") return app.invoke("e2e_dialog_answer", { answer: { cancel: true } });
  // Milestone 8: the export dialogs are answered "cancel"; Print is replaced by a stand-in, so the
  // walk never shows the print dialog (the export suite, run8.mjs, prints for real).
  if (/^file\.export/.test(id)) return app.invoke("e2e_dialog_answer", { answer: { cancel: true } });
  if (id === "file.print") return app.eval("(() => { window.mdedit.shell.exporter.print = async () => { window.__printed = (window.__printed ?? 0) + 1; return true; }; return true; })()");
  if (id === "view.zoomReset") return keys(app, chord("Ctrl+="), 400);
  if (!inPm) return;
  if (id === "edit.cut") return select(app, "CUTME");
  if (id === "edit.copy") return select(app, "COPYME");
  if (id === "edit.paste" || id === "edit.pastePlain") return select(app, "PASTEHERE", { caret: true });
  if (id === "format.clear") return select(app, "bold");
  if (id === "format.indent" || id === "format.outdent") return select(app, "item two", { caret: true });
  if (id.startsWith("table.")) return select(app, "one", { caret: true });
  if (/^format\.(bold|italic|strike|underline|sub|sup|code)$/.test(id)) return select(app, "plain");
  if (id.startsWith("format.") || id.startsWith("insert.")) return select(app, "plain", { caret: true });
}

/** After a command: close what it opened, and undo what it changed (so the next one starts alike). */
async function cleanUp(app, id, before) {
  await sleep(150);
  if (id === "file.new") {
    const two = await waitFor(async () => ((await app.windows()).length >= 2 ? true : null), 8000);
    await sleep(500);
    ps("os-close.ps1", ["-Title", "Untitled"]);
    await waitFor(async () => ((await app.windows()).length === 1 ? true : null), 8000);
    return two ? "window" : "no window";
  }
  let seen = "";
  // Milestone 7: Insert > Math, Diagram and Front Matter open a source editor in the document; Esc
  // closes it (and gives the keys back to the formatted view, so Ctrl+Z below undoes the insert).
  if (await app.eval("!!document.querySelector('.md-source-editor')")) {
    await keys(app, ["Escape"], 300);
    seen = "editor";
  }
  if (await dialogOpen(app)) seen = "dialog";
  if (await findOpen(app)) seen = "findbar";
  await settle(app);
  if (["edit.undo", "edit.redo", "format.indent", "format.outdent"].includes(id)) return seen;
  if (id.startsWith("view.") || id.startsWith("theme.") || id.startsWith("file.") || id.startsWith("help.")) return seen;
  if ((await docKey(app)) !== before) {
    await keys(app, chord("Ctrl+Z"), 150);
    seen ||= "changed";
  }
  return seen;
}

export async function keyboard(work, log, shots) {
  live = log;
  const results = [];
  const clip = saveClipboard(work);
  const { app } = await start(work, "walk");
  try {
    // Without the opt-in, the clipboard commands are reached but write nothing to the clipboard.
    if (!CLIPBOARD) await app.eval("(() => { const s = window.mdedit.shell; s.clipboard = (a) => { window.__clip = a; }; s.paste = async (p) => { window.__paste = p; }; return true; })()");
    const map = await app.eval("window.mdedit.shell.keyboardMap()");
    check(results, `the menus name ${map.length} commands, each with an access-key path`, map.length >= 80 && map.every((m) => m.path.every((k) => k)), JSON.stringify(map.filter((m) => !m.path.every((k) => k))));
    // Close and Exit come last (they ask about the unsaved document).
    const order = [...map.filter((m) => m.id !== "file.close" && m.id !== "file.exit"), ...map.filter((m) => m.id === "file.close" || m.id === "file.exit")];
    let method = 0;
    const reached = [];
    for (const m of order) {
      await settle(app);
      if (m.id === "view.raw") {
        /* switches to raw view; the rest of the View and Help menus run there */
      }
      if (m.id === "file.close") {
        if ((await app.eval("window.mdedit.controller.active")) === "cm") await keys(app, chord("Ctrl+/"), 900);
        // Make the document unsaved, so Close and Exit ask instead of closing.
        await select(app, "mispelled", { caret: true });
        await app.type("Z");
      }
      await prepare(app, m.id);
      const before = await docKey(app);
      const n0 = await ran(app);
      // Three ways into the menu bar: Alt+letter, Alt then the letter, F10 then the letter.
      const [first, ...rest] = m.path;
      const how = ["Alt+letter", "Alt, letter", "F10, letter"][method++ % 3];
      if (how === "Alt+letter") await keys(app, ["+Alt", first, "-Alt"]);
      else await keys(app, [how === "F10, letter" ? "F10" : "Alt", first]);
      for (const k of rest) await keys(app, [k], 200);
      if (m.later) {
        const shown = await app.call((id) => document.querySelector(`.menu [data-command="${id}"]`)?.getAttribute("aria-disabled"), m.id);
        const still = await menusOpen(app);
        check(results, `${m.id} (${m.path.join(" ")}): shown disabled, milestone ${m.later} builds it`, shown === "true" && still > 0 && (await ran(app)) === n0, `${shown} ${still}`);
        await settle(app);
        continue;
      }
      const ok = await waitFor(async () => ((await ran(app)) > n0 ? lastRan(app) : null), 4000);
      let effect = "";
      if (m.id === "file.close" || m.id === "file.exit") {
        const asked = await waitFor(async () => app.eval(`document.querySelector(".dialog p")?.textContent ?? null`), 4000);
        effect = asked ? "asks to save" : "";
        if (asked) await keys(app, ["Escape"]);
        check(results, `${m.id} (${how}: ${m.path.join(" ")}): asks about the unsaved document; Cancel keeps the window`, ok === m.id && asked && (await app.windows()).length === 1, `${ok} ${asked}`);
        if (m.id === "file.exit") await keys(app, chord("Ctrl+Z"), 200);
        continue;
      }
      effect = await cleanUp(app, m.id, before);
      reached.push(m.id);
      check(results, `${m.id} (${how}: ${m.path.join(" ")})${effect ? `: ${effect}` : ""}`, ok === m.id, `ran ${ok}; last ${JSON.stringify(await app.eval("window.mdedit.shell.ran.slice(-4)"))}`);
    }
    await settle(app);
    if ((await app.eval("window.mdedit.controller.active")) === "cm") await keys(app, chord("Ctrl+/"), 800);
    // Restore what the walk switched (theme, toolbar, status bar, line numbers, word wrap, zoom).
    await app.eval(`window.mdedit.shell.setSettings({ theme: "system", zoom: 1, showToolbar: true, showStatusBar: true, raw: { lineNumbers: true, wordWrap: true } }).then(() => true)`);
    await sleep(300);

    // Shortcuts (§5.5): each shortcut of the registry runs its command.
    const withKeys = map.filter((m) => m.keys.length && !m.native && !m.later);
    withKeys.push({ id: "view.toggle", keys: ["Ctrl+/"] });
    for (const m of withKeys) {
      for (const k of m.keys) {
        if (m.id === "view.formatted" || m.id === "view.raw") continue;
        await settle(app);
        await prepare(app, m.id);
        const before = await docKey(app);
        const n0 = await ran(app);
        await keys(app, chord(k.replace("NumpadAdd", "NumpadAdd")), 150);
        const ok = await waitFor(async () => ((await ran(app)) > n0 ? lastRan(app) : null), 3000);
        const effect = await cleanUp(app, m.id, before);
        if (m.id === "view.toggle" && (await app.eval("window.mdedit.controller.active")) === "cm") await keys(app, chord("Ctrl+/"), 800);
        if (m.id === "view.zoomIn" || m.id === "view.zoomOut") await app.eval(`window.mdedit.shell.setSettings({ zoom: 1 }).then(() => true)`);
        check(results, `shortcut ${k}: ${m.id}${effect ? ` (${effect})` : ""}`, ok === m.id, `ran ${ok}`);
      }
    }
    // Milestone 8: Ctrl+P is File > Print (checked above with the stand-in); no second window.
    check(results, "shortcut Ctrl+P: File > Print ran (the stand-in), no other window", (await app.eval("window.__printed ?? 0")) >= 2 && (await app.windows()).length === 1, await app.eval("window.__printed ?? 0"));

    // The editors' own keys, shown in the menus: Ctrl+A, Ctrl+C / Ctrl+V, Ctrl+X, Ctrl+Shift+V, Tab / Shift+Tab.
    await settle(app);
    await keys(app, chord("Ctrl+A"));
    const all = await app.eval("(() => { const s = window.mdedit.controller.pm.selection; return s.from <= 1 && s.to >= window.mdedit.controller.pm.doc.content.size - 1; })()");
    check(results, "Ctrl+A (the editor's): selects the whole document", all);
    if (CLIPBOARD) {
    await select(app, "COPYME");
    await keys(app, chord("Ctrl+C"));
    await select(app, "PASTEHERE", { caret: true });
    await keys(app, chord("Ctrl+V"), 400);
    check(results, "Ctrl+C, Ctrl+V (the editor's): the word is pasted", (await docText(app)).includes("PCOPYMEASTEHERE"), await docText(app));
    await keys(app, chord("Ctrl+Z"));
    await select(app, "CUTME");
    await keys(app, chord("Ctrl+X"));
    check(results, "Ctrl+X (the editor's): the word is cut", !(await docText(app)).includes("CUTME"));
    await keys(app, chord("Ctrl+Z"));
    } else skip(log, "Ctrl+C, Ctrl+V, Ctrl+X (the editor's)");
    await select(app, "item two", { caret: true });
    await keys(app, ["Tab"]);
    const nested = await app.eval("!!document.querySelector('.ProseMirror li li')");
    await keys(app, chord("Shift+Tab"));
    const flat = await app.eval("!document.querySelector('.ProseMirror li li')");
    check(results, "Tab / Shift+Tab (the editor's): indent and outdent a list item", nested && flat);

    // Menu commands through the clipboard: Edit > Copy, Edit > Paste, Edit > Paste as Plain Text.
    if (CLIPBOARD) {
    await select(app, "COPYME");
    await keys(app, ["+Alt", "e", "-Alt", "c"], 300);
    await select(app, "PASTEHERE", { caret: true });
    await keys(app, ["+Alt", "e", "-Alt", "p"], 600);
    check(results, "Edit > Copy and Edit > Paste (menu, access keys): the word is pasted through the editor", (await docText(app)).includes("PCOPYMEASTEHERE"), await docText(app));
    await keys(app, chord("Ctrl+Z"));
    await select(app, "bold");
    await keys(app, ["+Alt", "e", "-Alt", "c"], 300);
    await select(app, "PASTEHERE", { caret: true });
    await keys(app, ["+Alt", "e", "-Alt", "x"], 600);
    const plainPaste = await app.eval("(() => { let found = null; window.mdedit.controller.pm.doc.descendants((n) => { if (n.isText && n.text.includes('PboldASTEHERE')) found = n.marks.map((m) => m.type.name); }); return found; })()");
    check(results, "Edit > Paste as Plain Text: the text without its bold", Array.isArray(plainPaste) && plainPaste.length === 0, JSON.stringify(plainPaste));
    await keys(app, chord("Ctrl+Z"));
    } else skip(log, "Edit > Copy, Edit > Paste, Paste as Plain Text through the clipboard");

    // The context-menu-only commands are reachable by keyboard too: Shift+F10 opens the menu at the caret.
    // (Checked in the context-menu section, with real keys.)
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    if (shots) writeFileSync(join(shots, "walk-end.png"), await app.screenshot());
  } finally {
    await app.close();
    restoreClipboard(clip, log);
  }
  return results;
}

// ---- V-7: themes -----------------------------------------------------------------------------------

/** Computed colours of the views and the chrome. */
function pageColours() {
  const bg = (sel) => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).backgroundColor : null;
  };
  const fg = (sel) => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).color : null;
  };
  return {
    theme: document.documentElement.dataset.theme,
    setting: document.documentElement.dataset.themeSetting,
    media: matchMedia("(prefers-color-scheme: dark)").matches,
    body: bg("body"),
    text: fg(".ProseMirror"),
    menubar: bg(".menubar"),
    toolbar: bg(".toolbar"),
    status: bg(".status"),
    cm: bg(".cm-editor"),
    cmText: fg(".cm-content"),
    dialog: bg(".dialog"),
    findbar: bg(".findbar"),
    menu: bg(".menu"),
  };
}

const DARK = { body: "rgb(13, 17, 23)", chrome: "rgb(21, 27, 35)" };
const LIGHT = { body: "rgb(255, 255, 255)", chrome: "rgb(246, 248, 250)" };

async function themeChecks(app, results, name, want, shots) {
  const c = want === "dark" ? DARK : LIGHT;
  const colours = await waitFor(async () => {
    const x = await app.call(pageColours);
    return x.theme === want && x.media === (want === "dark") && x.body === c.body ? x : null;
  }, 4000);
  const x = colours ?? (await app.call(pageColours));
  check(results, `${name}: formatted view, menu bar, toolbar, status bar are ${want}`, colours && x.menubar === c.chrome && x.toolbar === c.chrome && x.status === c.chrome && x.text !== c.body, JSON.stringify(x));
  // A menu, a dialog, the find bar.
  await keys(app, ["+Alt", "h", "-Alt"], 250);
  const menu = (await app.call(pageColours)).menu;
  if (shots) writeFileSync(join(shots, `theme-${name}-menu.png`), await app.screenshot());
  await keys(app, ["Escape", "Escape"]);
  await keys(app, ["+Alt", "h", "-Alt", "a"], 300);
  const dialog = (await app.call(pageColours)).dialog;
  await keys(app, ["Escape"]);
  await keys(app, chord("Ctrl+F"), 250);
  const findbar = (await app.call(pageColours)).findbar;
  await keys(app, ["Escape"]);
  check(results, `${name}: menus, dialogs and the find bar are ${want}`, menu === c.body && dialog === c.body && findbar === c.chrome, `${menu} ${dialog} ${findbar}`);
  if (shots) writeFileSync(join(shots, `theme-${name}-formatted.png`), await app.screenshot());
  await keys(app, chord("Ctrl+/"), 900);
  await app.idle();
  const raw = await app.call(pageColours);
  check(results, `${name}: raw view is ${want}`, raw.cm === c.body && raw.cmText !== c.body, JSON.stringify(raw));
  if (shots) writeFileSync(join(shots, `theme-${name}-raw.png`), await app.screenshot());
  await keys(app, chord("Ctrl+/"), 900);
  await app.idle();
}

export async function themes(work, log, shots) {
  live = log;
  const results = [];
  const { app, env } = await start(work, "theme");
  try {
    const os0 = JSON.parse(ps("os-theme.ps1", ["-Title", "theme.md"]));
    const systemDark = os0.windowsDark;
    check(results, `the setting starts at "follow system" (Windows: ${systemDark ? "dark" : "light"})`, (await app.call(pageColours)).setting === "system" && (await app.call(pageColours)).theme === (systemDark ? "dark" : "light"));
    // View > Theme > Dark, by keyboard; no restart.
    await keys(app, ["+Alt", "v", "-Alt", "t", "d"], 600);
    await themeChecks(app, results, "dark", "dark", shots);
    const tb = JSON.parse(ps("os-theme.ps1", ["-Title", "theme.md"]));
    check(results, "dark: the title bar is dark too", tb.titleBarDark === true, JSON.stringify(tb));
    // A new window follows the application's theme.
    await keys(app, chord("Ctrl+N"), 300);
    const labels = await waitFor(async () => {
      const w = await app.windows();
      return w.length >= 2 ? w : null;
    }, 8000);
    const mine = await app.label();
    const other = (labels ?? []).find((l) => l !== mine);
    if (other) {
      await app.switchTo(other);
      await app.ready();
      const x = await waitFor(async () => {
        const v = await app.call(pageColours);
        return v.theme === "dark" && v.body === DARK.body ? v : null;
      }, 4000);
      check(results, "dark: a new window opens dark", !!x, JSON.stringify(await app.call(pageColours)));
      // Switching in the new window switches the first one as well.
      await keys(app, ["+Alt", "v", "-Alt", "t", "l"], 600);
      await app.switchTo(mine);
      const y = await waitFor(async () => {
        const v = await app.call(pageColours);
        return v.theme === "light" && v.body === LIGHT.body ? v : null;
      }, 4000);
      check(results, "light chosen in the other window: this window is light too (application-wide)", !!y, JSON.stringify(await app.call(pageColours)));
      ps("os-close.ps1", ["-Title", "Untitled"]);
      await waitFor(async () => ((await app.windows()).length === 1 ? true : null), 8000);
    } else check(results, "dark: a new window opens", false, JSON.stringify(labels));
    await themeChecks(app, results, "light", "light", shots);
    const tl = JSON.parse(ps("os-theme.ps1", ["-Title", "theme.md"]));
    check(results, "light: the title bar is light", tl.titleBarDark === false, JSON.stringify(tl));
    // Follow system.
    await keys(app, ["+Alt", "v", "-Alt", "t", "s"], 600);
    const sys = systemDark ? "dark" : "light";
    await themeChecks(app, results, "system", sys, shots);
    const ts = JSON.parse(ps("os-theme.ps1", ["-Title", "theme.md"]));
    check(results, `follow system: the title bar follows Windows (${sys})`, ts.titleBarDark === systemDark, JSON.stringify(ts));
    // Persisted: dark, then a new start of the application.
    await keys(app, ["+Alt", "v", "-Alt", "t", "d"], 600);
    const stored = JSON.parse(readFileSync(join(env.MDEDIT_SETTINGS_DIR, "mdedit-settings.json"), "utf8"));
    check(results, "the theme is saved in the settings file", stored.theme === "dark", JSON.stringify(stored));
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    await app.close();
    const again = await App.launch(join(work, "theme.md"), { env });
    await again.ready();
    const z = await waitFor(async () => {
      const v = await again.call(pageColours);
      return v.theme === "dark" && v.body === DARK.body ? v : null;
    }, 4000);
    check(results, "a new start opens dark", !!z, JSON.stringify(await again.call(pageColours)));
    await again.eval(`window.mdedit.shell.setSettings({ theme: "system" }).then(() => true)`);
    await again.close();
  } finally {
    await app.close();
  }
  return results;
}

// ---- V-8: zoom -------------------------------------------------------------------------------------

/** Sizes on screen (physical pixels: CSS pixels × devicePixelRatio). */
function pageSizes() {
  const dpr = window.devicePixelRatio;
  const h = (sel) => {
    const el = document.querySelector(sel);
    return el ? Math.round(el.getBoundingClientRect().height * dpr * 10) / 10 : null;
  };
  const font = (sel) => {
    const el = document.querySelector(sel);
    return el ? Math.round(parseFloat(getComputedStyle(el).fontSize) * dpr * 10) / 10 : null;
  };
  return {
    dpr,
    zoom: window.mdedit.shell.settings.zoom,
    status: document.querySelector(".status .zoom")?.textContent,
    menubar: h(".menubar"),
    toolbar: h(".toolbar"),
    statusbar: h(".status"),
    h1: font(".ProseMirror h1"),
    para: font(".ProseMirror p"),
    cmLine: window.mdedit.cmView && !document.querySelector(".cm-host").hidden ? Math.round(window.mdedit.cmView.defaultLineHeight * dpr * 10) / 10 : null,
  };
}

export async function zoom(work, log, shots) {
  live = log;
  const results = [];
  const { app, env } = await start(work, "zoom");
  try {
    const base = await app.call(pageSizes);
    const scale = base.dpr;
    // Ctrl+Plus fourteen times: the zoom climbs to 400 % and stays there.
    for (let i = 0; i < 14; i++) await keys(app, chord("Ctrl+="), 120);
    await sleep(500);
    const top = await app.call(pageSizes);
    const near = (a, b, tol = 1) => a !== null && b !== null && Math.abs(a - b) <= tol;
    check(results, "Ctrl+Plus: up to 400 %, then no further (clamped)", top.zoom === 4 && near(top.dpr / scale, 4, 0.01) && top.status === "400%", JSON.stringify(top));
    check(results, "400 %: the document scales ×4 (heading, paragraph)", near(top.h1, base.h1 * 4, 2) && near(top.para, base.para * 4, 1), JSON.stringify({ base, top }));
    check(results, "400 %: menu bar, toolbar and status bar keep their size", near(top.menubar, base.menubar) && near(top.toolbar, base.toolbar) && near(top.statusbar, base.statusbar), JSON.stringify({ base, top }));
    if (shots) writeFileSync(join(shots, "zoom-400.png"), await app.screenshot());
    // A menu under zoom opens under its menu name and is usable.
    await keys(app, ["+Alt", "v", "-Alt"], 250);
    const placed = await app.call(() => {
      const b = document.querySelector(".menubar [data-menu=view]").getBoundingClientRect();
      const m = document.querySelector(".menu").getBoundingClientRect();
      return { dx: Math.abs(m.left - b.left), dy: Math.abs(m.top - b.bottom) };
    });
    await keys(app, ["Escape", "Escape"]);
    check(results, "400 %: a menu opens right under its name", placed.dx < 2 && placed.dy < 2, JSON.stringify(placed));
    for (let i = 0; i < 20; i++) await keys(app, chord("Ctrl+-"), 120);
    await sleep(500);
    const low = await app.call(pageSizes);
    check(results, "Ctrl+Minus: down to 50 %, then no further (clamped)", low.zoom === 0.5 && near(low.dpr / scale, 0.5, 0.01) && low.status === "50%", JSON.stringify(low));
    check(results, "50 %: the document scales ×0.5; the chrome keeps its size", near(low.h1, base.h1 / 2, 1) && near(low.menubar, base.menubar) && near(low.statusbar, base.statusbar), JSON.stringify({ base, low }));
    if (shots) writeFileSync(join(shots, "zoom-50.png"), await app.screenshot());
    // The raw view zooms too.
    await app.eval(`window.mdedit.shell.setSettings({ zoom: 1 }).then(() => true)`);
    await keys(app, chord("Ctrl+/"), 900);
    await app.idle();
    const raw1 = await app.call(pageSizes);
    await app.eval(`window.mdedit.shell.setSettings({ zoom: 2 }).then(() => true)`);
    await sleep(500);
    const raw2 = await app.call(pageSizes);
    check(results, "raw view: 200 % doubles the line height; the chrome keeps its size", near(raw2.cmLine, raw1.cmLine * 2, 2) && near(raw2.menubar, raw1.menubar), JSON.stringify({ raw1, raw2 }));
    if (shots) writeFileSync(join(shots, "zoom-raw-200.png"), await app.screenshot());
    await keys(app, chord("Ctrl+/"), 900);
    await app.idle();
    // Ctrl+wheel: one step per notch.
    const at = await app.call(() => {
      const r = document.querySelector(".pm-host").getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    await app.browser.performActions([
      { type: "key", id: "kb", actions: [{ type: "keyDown", value: KEY.Control }, { type: "pause", duration: 0 }, { type: "pause", duration: 0 }, { type: "keyUp", value: KEY.Control }] },
      { type: "wheel", id: "wheel", actions: [{ type: "pause", duration: 0 }, { type: "scroll", x: at.x, y: at.y, deltaX: 0, deltaY: -120, duration: 0, origin: "viewport" }, { type: "pause", duration: 0 }, { type: "pause", duration: 0 }] },
    ]);
    await app.browser.releaseActions();
    await sleep(400);
    const wheelUp = (await app.call(pageSizes)).zoom;
    check(results, "Ctrl+wheel up: one step (200 % → 250 %)", wheelUp === 2.5, String(wheelUp));
    // Reset: a click on the status-bar figure.
    await (await app.browser.$(".status .zoom")).click();
    await sleep(400);
    check(results, "a click on the zoom figure in the status bar resets to 100 %", (await app.call(pageSizes)).zoom === 1 && (await app.call(pageSizes)).status === "100%");
    // Persisted: 150 %, then a new start.
    await keys(app, chord("Ctrl+="), 200);
    await keys(app, chord("Ctrl+="), 200);
    await keys(app, chord("Ctrl+="), 400);
    const stored = JSON.parse(readFileSync(join(env.MDEDIT_SETTINGS_DIR, "mdedit-settings.json"), "utf8"));
    check(results, "the zoom is saved in the settings file (150 %)", stored.zoom === 1.5, JSON.stringify(stored));
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    await app.close();
    const again = await App.launch(join(work, "zoom.md"), { env });
    await again.ready();
    await sleep(500);
    const restored = await again.call(pageSizes);
    check(results, "a new start opens at 150 %, document scaled, chrome not", restored.zoom === 1.5 && near(restored.dpr / scale, 1.5, 0.01) && restored.status === "150%" && near(restored.menubar, base.menubar), JSON.stringify(restored));
    // Ctrl+0 is not zoom reset (V-8): it is Normal paragraph.
    await again.eval("(window.__TextSelection = window.mdedit.pmView.state.selection.constructor, true)");
    await select(again, "Walk", { caret: true });
    await keys(again, chord("Ctrl+0"), 300);
    const after0 = await again.call(pageSizes);
    check(results, "Ctrl+0 leaves the zoom alone (it is Normal paragraph, §5.5)", after0.zoom === 1.5 && (await again.eval("!document.querySelector('.ProseMirror h1')")), JSON.stringify(after0));
    await again.close();
  } finally {
    await app.close();
  }
  return results;
}

// ---- UI-4, SP-2: the context menu -------------------------------------------------------------------

/** The screen point of the middle of occurrence `n` of `word` in the formatted view. */
function pageWordPoint({ word, n }) {
  const walker = document.createTreeWalker(window.mdedit.pmView.dom, NodeFilter.SHOW_TEXT);
  let k = 0;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    for (let at = t.data.indexOf(word); at >= 0; at = t.data.indexOf(word, at + 1)) {
      if (k++ < n) continue;
      const r = document.createRange();
      const mid = at + Math.floor(word.length / 2);
      r.setStart(t, mid);
      r.setEnd(t, mid + 1);
      const b = r.getBoundingClientRect();
      return { x: Math.round(b.left + 1), y: Math.round(b.top + b.height / 2) };
    }
  }
  return null;
}

async function rightClick(app, x, y) {
  await app.browser.performActions([{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [{ type: "pointerMove", origin: "viewport", x, y, duration: 0 }, { type: "pointerDown", button: 2 }, { type: "pointerUp", button: 2 }] }]);
  await app.browser.releaseActions();
  await sleep(700);
}

/** Real keys into the open native menu (only while the MDEdit window is in front), then what it showed. */
async function answerMenu(app, title, sendKeys) {
  const sent = ps("os-keys.ps1", ["-Title", title, "-Keys", sendKeys]);
  await sleep(500);
  return { sent, items: await app.invoke("e2e_context_menu") };
}

const names = (items) => items.map((i) => i.split("|")[0]);
const labels = (items) => items.map((i) => i.split("|")[1].replace(/&/g, ""));

export async function contextMenu(work, log, shots) {
  live = log;
  const results = [];
  const { app } = await start(work, "ctx");
  try {
    const front = ps("os-front.ps1", ["-Title", "ctx.md"]);
    if (!check(results, "the window is in front (the native menu needs it; keys go only to it)", front === "front", front)) return results;
    // Spelling: a click into the misspelled word, a moment for the checker, a right-click.
    let p = await app.call(pageWordPoint, { word: "mispelled", n: 0 });
    await app.click(p.x, p.y);
    await sleep(4000);
    await rightClick(app, p.x, p.y);
    if (shots) ps("os-screen.ps1", ["-Title", "ctx.md", "-Out", join(shots, "context-spelling-light.png")]);
    // The menu opens with its first item (the suggestion) highlighted: Enter chooses it.
    let r = await answerMenu(app, "ctx.md", "{ENTER}");
    const n = names(r.items);
    check(results, "spelling: WebView2's suggestion first, then Cut / Copy / Paste, then the app's Paste as Plain Text", n[0].toLowerCase().includes("spellcheck") && n.includes("cut") && n.includes("copy") && n.includes("paste") && labels(r.items).includes("Paste as Plain Text"), JSON.stringify(r.items));
    check(results, "spelling: WebView2's Undo, Redo, Select All, Emoji and browser items are gone", !n.some((x) => /undo|redo|selectall|emoji|reload|back|saveas|print|inspect/i.test(x)), JSON.stringify(n));
    const fixed = await waitFor(async () => ((await docText(app)).includes("misspelled") ? true : null), 3000);
    check(results, "spelling: choosing the suggestion (Enter) corrects the word in the editor", fixed, await docText(app));
    await keys(app, chord("Ctrl+Z"), 300);
    check(results, "spelling: Ctrl+Z undoes the correction (it went through the editor)", (await docText(app)).includes("mispelled"), await docText(app));

    // A table cell: the table commands; "Insert Row Below" by its access key.
    p = await app.call(pageWordPoint, { word: "one", n: 0 });
    await app.click(p.x, p.y);
    await rightClick(app, p.x, p.y);
    if (shots) ps("os-screen.ps1", ["-Title", "ctx.md", "-Out", join(shots, "context-table-light.png")]);
    r = await answerMenu(app, "ctx.md", "b");
    const l = labels(r.items);
    check(results, "table: Insert Row Above / Below, Insert Column Left / Right, Delete Row / Column, Column Alignment, Delete Table", ["Insert Row Above", "Insert Row Below", "Insert Column Left", "Insert Column Right", "Delete Row", "Delete Column", "Column Alignment", "Delete Table"].every((x) => l.includes(x)), JSON.stringify(l));
    const rows = await waitFor(async () => ((await app.eval("document.querySelectorAll('.ProseMirror tr').length")) === 4 ? true : null), 3000);
    check(results, "table: B (Insert Row Below) adds a row under the clicked one", rows, String(await app.eval("document.querySelectorAll('.ProseMirror tr').length")));
    await keys(app, chord("Ctrl+Z"), 300);

    // Keyboard: Shift+F10 opens the context menu at the caret (still in the table).
    await select(app, "two", { caret: true });
    const sentF10 = ps("os-keys.ps1", ["-Title", "ctx.md", "-Keys", "+{F10}"]);
    await sleep(700);
    r = await answerMenu(app, "ctx.md", "b");
    const rows2 = await waitFor(async () => ((await app.eval("document.querySelectorAll('.ProseMirror tr').length")) === 4 ? true : null), 3000);
    check(results, "keyboard: Shift+F10 opens the context menu at the caret; B inserts a row (context commands are reachable by keyboard)", sentF10 === "sent" && rows2, `${sentF10} ${JSON.stringify(labels(r.items))}`);
    await keys(app, chord("Ctrl+Z"), 300);

    // A link: Edit / Open / Remove; Remove by its access key.
    p = await app.call(pageWordPoint, { word: "link", n: 0 });
    await app.click(p.x, p.y);
    await rightClick(app, p.x, p.y);
    r = await answerMenu(app, "ctx.md", "v");
    check(results, "link: Edit Link, Open Link, Remove Link", ["Edit Link…", "Open Link", "Remove Link"].every((x) => labels(r.items).includes(x)), JSON.stringify(labels(r.items)));
    const unlinked = await waitFor(async () => ((await app.eval("!document.querySelector('.ProseMirror a')")) ? true : null), 3000);
    check(results, "link: V (Remove Link) removes the link, the text stays", unlinked && (await docText(app)).includes("link"));
    await keys(app, chord("Ctrl+Z"), 300);

    // An alert: Alert Type > Warning.
    p = await app.call(pageWordPoint, { word: "alert", n: 0 });
    await app.click(p.x, p.y);
    await rightClick(app, p.x, p.y);
    r = await answerMenu(app, "ctx.md", "y,w");
    const kind = await waitFor(async () => app.eval("document.querySelector('.ProseMirror .markdown-alert-warning') ? 'warning' : null"), 3000);
    check(results, "alert: Alert Type > Warning (Y, W) changes the alert's type", kind === "warning" && r.items.some((i) => i.includes("Alert T&ype")), JSON.stringify(r.items));
    await keys(app, chord("Ctrl+Z"), 300);

    // The chrome has no menu of its own.
    const mb = await app.call(() => {
      const b = document.querySelector(".status").getBoundingClientRect();
      return { x: Math.round(b.left + 10), y: Math.round(b.top + b.height / 2) };
    });
    await rightClick(app, mb.x, mb.y);
    const none = await app.invoke("e2e_context_menu");
    check(results, "status bar: no context menu (nothing to offer there)", none.length === 0, JSON.stringify(none));

    // Dark: the native menu follows the theme and still has the spelling suggestion (review F9: on a
    // word not yet corrected, before any view switch).
    await app.eval(`window.mdedit.shell.setSettings({ theme: "dark" }).then(() => true)`);
    p = await app.call(pageWordPoint, { word: "wrod", n: 0 });
    await app.click(p.x, p.y);
    await sleep(4000);
    await rightClick(app, p.x, p.y);
    if (shots) ps("os-screen.ps1", ["-Title", "ctx.md", "-Out", join(shots, "context-spelling-dark.png")]);
    r = await answerMenu(app, "ctx.md", "{ESC}");
    check(results, "dark: the native menu has the spelling suggestion first and the app's items (drawn dark: picture in the evidence)", names(r.items)[0]?.toLowerCase().includes("spellcheck") && labels(r.items).includes("Paste as Plain Text"), JSON.stringify(r.items));
    await app.eval(`window.mdedit.shell.setSettings({ theme: "system" }).then(() => true)`);

    // Raw view: spelling and the clipboard items, Paste as Plain Text; still no Undo / Redo.
    await keys(app, chord("Ctrl+/"), 900);
    await app.idle();
    const rp = await app.call(() => {
      const r = window.mdedit.cmView.contentDOM.querySelector(".cm-line").getBoundingClientRect();
      return { x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2) };
    });
    await app.click(rp.x, rp.y);
    await rightClick(app, rp.x, rp.y);
    r = await answerMenu(app, "ctx.md", "{ESC}");
    check(results, "raw view: Cut / Copy / Paste and Paste as Plain Text, no Undo / Redo", labels(r.items).includes("Paste as Plain Text") && names(r.items).includes("paste") && !names(r.items).some((x) => /undo|redo/i.test(x)), JSON.stringify(r.items));
    await keys(app, chord("Ctrl+/"), 900);
    await app.idle();

    await app.eval(`window.mdedit.shell.setSettings({ theme: "system" }).then(() => true)`);
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- CMD-9: find and replace -----------------------------------------------------------------------

export async function find(work, log, shots) {
  live = log;
  const results = [];
  const { app } = await start(work, "find");
  try {
    const count = () => app.eval("document.querySelector('.find-count').textContent");
    const selected = () => app.eval("(() => { const s = window.mdedit.controller.pm.selection; return window.mdedit.controller.pm.doc.textBetween(s.from, s.to); })()");
    await select(app, "Walk", { caret: true });
    await keys(app, chord("Ctrl+F"), 250);
    const focus = await app.eval("document.activeElement === document.querySelector('.findbar input')");
    await app.type("item");
    await sleep(200);
    check(results, "Ctrl+F: the find bar takes the focus; typing counts the matches (1 of 2)", focus && (await count()) === "1 of 2", await count());
    // CMD-9 v0.10 (CR-007): the first Enter selects the match the count names, the first after the caret.
    await keys(app, ["Enter"], 200);
    const first = await count();
    await keys(app, ["Enter"], 200);
    const second = await count();
    await keys(app, chord("Shift+Enter"), 200);
    check(results, "Enter / Shift+Enter: next and previous match, selected in the document", first === "1 of 2" && second === "2 of 2" && (await count()) === "1 of 2" && (await selected()) === "item", `${first} ${second} ${await count()} ${await selected()}`);
    if (shots) writeFileSync(join(shots, "find.png"), await app.screenshot());
    await keys(app, ["+Alt", "c", "-Alt"], 150);
    await app.eval("(() => { const i = document.querySelector('.findbar input'); i.value = 'ITEM'; i.dispatchEvent(new Event('input')); })()");
    await sleep(150);
    check(results, "Alt+C (match case): ITEM has no match", (await count()) === "No results", await count());
    await keys(app, ["+Alt", "c", "-Alt"], 150);
    check(results, "regular expressions are offered in raw view only", await app.eval("document.querySelector('.find-toggle[aria-label^=\"Use\"]').disabled"));
    // Replace: Ctrl+H; Replace (Alt+E) the current match, Replace All (Alt+A); one undo entry.
    await keys(app, chord("Ctrl+H"), 250);
    await app.eval("(() => { const i = document.querySelector('.findbar input'); i.value = 'item'; i.dispatchEvent(new Event('input')); const r = document.querySelectorAll('.findbar input')[1]; r.value = 'entry'; r.dispatchEvent(new Event('input')); })()");
    await sleep(150);
    await keys(app, ["+Alt", "e", "-Alt"], 300);
    const one = await docText(app);
    check(results, "Replace (Alt+E): the current match only", one.includes("entry one") && one.includes("item two"), one);
    // Ctrl+Z in the bar's field is the field's; in the document it undoes the replacement.
    await keys(app, ["Escape"], 200);
    await keys(app, chord("Ctrl+Z"), 200);
    const undoneOne = await docText(app);
    check(results, "Esc, Ctrl+Z: the replacement is undone in the document", undoneOne.includes("item one") && undoneOne.includes("item two"), undoneOne);
    await keys(app, chord("Ctrl+H"), 250);
    await keys(app, ["+Alt", "a", "-Alt"], 300);
    const all = await docText(app);
    check(results, "Replace All (Alt+A): every match", all.includes("entry one") && all.includes("entry two") && !all.includes("item"), all);
    await keys(app, ["Escape"], 200);
    const back = await app.eval("window.mdedit.hasFocus()");
    await keys(app, chord("Ctrl+Z"), 300);
    const undone = await docText(app);
    check(results, "Esc closes the bar and returns to the editor; one Ctrl+Z undoes Replace All", back && undone.includes("item one") && undone.includes("item two"), `${back} ${undone}`);
    // Raw view: regular expressions with groups; the query survives the toggle.
    await keys(app, chord("Ctrl+F"), 200);
    await keys(app, ["Escape"], 200);
    await keys(app, chord("Ctrl+/"), 900);
    await app.idle();
    await keys(app, chord("Ctrl+H"), 250);
    const kept = await app.eval("document.querySelector('.findbar input').value");
    await keys(app, ["+Alt", "r", "-Alt"], 150);
    await app.eval("(() => { const i = document.querySelector('.findbar input'); i.value = 'item (\\\\w+)'; i.dispatchEvent(new Event('input')); const r = document.querySelectorAll('.findbar input')[1]; r.value = '$1 item'; r.dispatchEvent(new Event('input')); })()");
    await sleep(150);
    const rc = await count();
    await keys(app, ["+Alt", "a", "-Alt"], 300);
    const raw = await docText(app);
    check(results, "raw view: the query survives the toggle; regex with $1 replaces both items", kept === "item" && rc === "1 of 2" && raw.includes("- one item") && raw.includes("- two item"), `${kept} ${rc} ${raw.slice(-60)}`);
    await keys(app, ["Escape"], 200);
    await keys(app, chord("Ctrl+Z"), 300);
    await keys(app, chord("Ctrl+/"), 900);
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- §11.5: settings, the toolbar's state, the page's limits -----------------------------------------

export async function settings(work, log, shots) {
  live = log;
  const results = [];
  const { app, env } = await start(work, "settings");
  try {
    // UI-5: the toolbar follows the caret.
    await select(app, "bold", { caret: true });
    await sleep(200);
    const pressed = await app.eval("document.querySelector('[data-command=\"format.bold\"]').getAttribute('aria-pressed')");
    await select(app, "Walk", { caret: true });
    await sleep(200);
    const heading = await app.eval("document.querySelector('.heading-list').textContent");
    const notPressed = await app.eval("document.querySelector('[data-command=\"format.bold\"]').getAttribute('aria-pressed')");
    check(results, "UI-5: Bold is pressed in bold text; the heading list says Heading 1 in the title", pressed === "true" && notPressed === "false" && heading === "Heading 1", `${pressed} ${notPressed} ${heading}`);
    // File > Settings by keyboard: hide toolbar and status bar, line numbers off (on by default since V-2 v0.16), word wrap off.
    await keys(app, ["+Alt", "f", "-Alt", "g"], 400);
    await keys(app, ["+Alt", "b", "-Alt", "+Alt", "s", "-Alt", "+Alt", "n", "-Alt", "+Alt", "w", "-Alt"], 200);
    if (shots) writeFileSync(join(shots, "settings-dialog.png"), await app.screenshot());
    await keys(app, ["Enter"], 500);
    const hidden = await app.eval("[document.querySelector('.toolbar').hidden, document.querySelector('.status').hidden]");
    await keys(app, chord("Ctrl+/"), 900);
    await app.idle();
    const look = await app.eval("[!!document.querySelector('.cm-gutters .cm-lineNumbers'), !!document.querySelector('.cm-lineWrapping')]");
    const stored = JSON.parse(readFileSync(join(env.MDEDIT_SETTINGS_DIR, "mdedit-settings.json"), "utf8"));
    check(results, "Settings (keyboard): toolbar and status bar hidden, raw view without line numbers and without wrap; saved", hidden[0] && hidden[1] && !look[0] && !look[1] && stored.showToolbar === false && stored.showStatusBar === false && stored.raw?.lineNumbers === false && stored.raw?.wordWrap === false, JSON.stringify({ hidden, look, stored }));
    if (shots) writeFileSync(join(shots, "settings-raw-no-line-numbers.png"), await app.screenshot());
    // Back through the View menu.
    await keys(app, ["+Alt", "v", "-Alt", "b"], 300);
    await keys(app, ["+Alt", "v", "-Alt", "s"], 300);
    await keys(app, ["+Alt", "v", "-Alt", "n"], 300);
    await keys(app, ["+Alt", "v", "-Alt", "w"], 300);
    const back = await app.eval("[document.querySelector('.toolbar').hidden, document.querySelector('.status').hidden, !!document.querySelector('.cm-gutters .cm-lineNumbers'), !!document.querySelector('.cm-lineWrapping')]");
    check(results, "View > Toolbar, Status Bar, Line Numbers, Word Wrap switch them back", !back[0] && !back[1] && back[2] && back[3], JSON.stringify(back));
    // Raw view: the same keys and buttons write the Markdown syntax (§6.6, §11.2).
    const rawSel = (word) => app.call((w) => { const v = window.mdedit.cmView; const at = v.state.doc.toString().indexOf(w); v.dispatch({ selection: { anchor: at, head: at + w.length } }); return at; }, word);
    const line3 = () => app.eval("window.mdedit.controller.cm.doc.line(3).text");
    await rawSel("plain");
    await keys(app, chord("Ctrl+B"), 200);
    const bolded = await line3();
    await keys(app, chord("Ctrl+Z"), 200);
    await rawSel("plain");
    await keys(app, chord("Ctrl+2"), 200);
    const h2 = await line3();
    await keys(app, chord("Ctrl+Z"), 200);
    await rawSel("plain");
    await (await app.browser.$(".toolbar [data-command=\"format.bulletList\"]")).click();
    await sleep(200);
    const bullet = await line3();
    await keys(app, chord("Ctrl+Z"), 200);
    check(results, "raw view: Ctrl+B, Ctrl+2 and the Bullet List button write **, ## and - ; Ctrl+Z takes each back", bolded.includes("**plain**") && h2.startsWith("## A plain") && bullet.startsWith("- A plain") && (await line3()).startsWith("A plain"), JSON.stringify([bolded, h2, bullet, await line3()]));
    await keys(app, chord("Ctrl+/"), 900);
    // Review F8: back in formatted view without edits, the status bar shows the word count again.
    await keys(app, chord("Ctrl+/"), 900);
    await app.idle();
    const rawPos = await app.eval("document.querySelector('.status .position').textContent");
    await keys(app, chord("Ctrl+/"), 900);
    await app.idle();
    await sleep(300);
    const fmtPos = await app.eval("document.querySelector('.status .position').textContent");
    check(results, "status bar: Ln, Col in raw view, the word count again after switching back without edits", /^Ln /.test(rawPos) && /words$/.test(fmtPos), `${rawPos} | ${fmtPos}`);
    // Review F12: an editor nested in the page (milestone 7's code and math editors) owns the editing
    // keys; the window's commands stay out of it.
    const before12 = await docKey(app);
    const ran12 = await ran(app);
    await app.eval("(() => { const d = document.createElement('div'); d.id = 'nested-test'; d.contentEditable = 'true'; d.dataset.nestedEditor = ''; d.textContent = 'nested'; document.querySelector('.views').append(d); d.focus(); return true; })()");
    await keys(app, chord("Ctrl+B"), 200);
    await keys(app, chord("Ctrl+2"), 200);
    const stayed = (await ran(app)) === ran12;
    await app.eval("(() => { document.getElementById('nested-test')?.remove(); return true; })()");
    await sleep(200);
    check(results, "a nested editor keeps Ctrl+B and Ctrl+2 to itself: no window command runs", stayed && (await docKey(app)) === before12, String(stayed));
    // The page's limits: unknown settings, links that are not web or mail, malformed menus.
    const bad = await app.call(async () => {
      const tryIt = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args).then(() => "accepted", (e) => e.code);
      return {
        recent: await tryIt("settings_set", { patch: { recent: ["C:\\\\x.md"] } }),
        theme: await tryIt("settings_set", { patch: { theme: "blue" } }),
        file: await tryIt("open_external", { url: "file:///C:/Windows/notepad.exe" }),
        exe: await tryIt("open_external", { url: "C:\\\\Windows\\\\notepad.exe" }),
        menu: await tryIt("context_menu_spec", { items: "nonsense" }),
      };
    });
    check(results, "the page cannot store other settings, open files through Open Link, or send a malformed menu", bad.recent === "bad-request" && bad.theme === "bad-request" && bad.file === "not-external" && bad.exe === "not-external" && bad.menu === "bad-request", JSON.stringify(bad));
    // Help > About and Keyboard Shortcuts.
    await keys(app, ["+Alt", "h", "-Alt", "k"], 400);
    const list = await app.eval("document.querySelector('.shortcuts')?.textContent ?? ''");
    if (shots) writeFileSync(join(shots, "shortcuts-dialog.png"), await app.screenshot());
    await keys(app, ["Escape"]);
    check(results, "Help > Keyboard Shortcuts lists the shortcuts (Ctrl+B, Ctrl+Shift+7, Ctrl+/, Ctrl+Plus)", ["Ctrl+B", "Ctrl+Shift+7", "Ctrl+/", "Ctrl+Plus"].every((k) => list.includes(k)), list.slice(0, 200));
    // UI-9 (CR-001): Help > About names the version and the commit the build was made from.
    await keys(app, ["+Alt", "h", "-Alt", "a"], 400);
    const about = await app.eval("document.querySelector('.dialog')?.textContent ?? ''");
    const aboutLines = await app.eval("(document.querySelector('.dialog p')?.textContent ?? '').split('\\n')");
    await keys(app, ["Escape"]);
    check(results, "Help > About shows the version and the commit ID (\"0.1.0-rc.3 (1a2b3c4)\", + for uncommitted changes)", /MDEdit \d+\.\d+\.\d+(-[\w.]+)? \(([0-9a-f]{7,40}\+?|unknown)\)/.test(about), about.slice(0, 200));
    // CR-005: the author on its own line directly under the description, before the WebView2 line.
    const at = aboutLines.indexOf("Author: Alexander Denissov");
    check(results, "Help > About names the author on its own line directly under \"A Markdown editor for Windows.\", before the WebView2 line", at > 0 && aboutLines[at - 1] === "A Markdown editor for Windows." && aboutLines.findIndex((l) => l.startsWith("WebView2")) > at, JSON.stringify(aboutLines));
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    // Alt+F4 (File > Close's shortcut) is Windows' own: the page's Alt handling must not swallow it.
    const front = ps("os-front.ps1", ["-Title", "settings.md"]);
    const sent = front === "front" ? ps("os-keys.ps1", ["-Title", "settings.md", "-Keys", "%{F4}"]) : front;
    const gone = await waitFor(async () => {
      try {
        execFileSync("powershell", ["-NoProfile", "-Command", "if (Get-Process mdedit -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*settings.md*' }) { exit 1 }"]);
        return true;
      } catch {
        return null;
      }
    }, 8000, 250);
    check(results, "Alt+F4 (a real key press, window in front) closes the clean window", sent === "sent" && gone, `${front} ${sent}`);
  } finally {
    await app.close();
  }
  return results;
}
