// End-to-end checks of the change batch M13 (7-changes/): each section is the permanent test of one
// tracker item, written to fail before its fix. Made-up documents in the run's temporary folder.
//   - CR-007: find starts at the caret, a click while the bar is open moves the start, and it wraps
//     (CMD-9 v0.10).
// Input is WebDriver actions (trusted key and pointer events into the page).

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { App, sleep } from "./app.mjs";
import { freshEnv } from "./files.mjs";

const KEY = { Control: "", Shift: "", Alt: "", Escape: "", Enter: "", F3: "" };

let live = null;

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 900) });
  if (live) live(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${String(detail).slice(0, 900)}`}`);
  return ok;
}

/** Key actions: "+X" holds X down, "-X" releases it, anything else is a press. */
async function keys(app, seq, pause = 200) {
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

/** Starts the app on a made-up document `text` (LF in, CRLF on disk). */
async function start(work, name, text) {
  const path = join(work, `${name}.md`);
  writeFileSync(path, text.replace(/\n/g, "\r\n"));
  const env = freshEnv(work, name);
  const app = await App.launch(path, { env });
  await app.ready();
  await sleep(400);
  return { app, env, path };
}

/**
 * Viewport coordinates in the active view of the start (`at` "start") or the end ("end") of the
 * line whose text starts with `prefix`: a click there puts the caret before its first character or
 * after its last.
 */
function lineSpot({ prefix, at }) {
  const pm = window.mdedit.controller.active === "pm";
  const lines = [...document.querySelectorAll(pm ? ".ProseMirror > *" : ".cm-content .cm-line")];
  const el = lines.find((l) => l.textContent.startsWith(prefix));
  if (!el) return null;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const texts = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.length) texts.push(n);
  const r = document.createRange();
  if (at === "start") {
    r.setStart(texts[0], 0);
    r.setEnd(texts[0], 1);
    const b = r.getBoundingClientRect();
    return { x: b.left + 1, y: b.top + b.height / 2 };
  }
  const t = texts[texts.length - 1];
  r.setStart(t, t.data.length - 1);
  r.setEnd(t, t.data.length);
  const b = r.getBoundingClientRect();
  return { x: b.right + 30, y: b.top + b.height / 2 };
}

/** The selection in the active view: its text, and the text of the line or paragraph it is in. */
function selectionNow() {
  const c = window.mdedit.controller;
  if (c.active === "pm") {
    const s = window.mdedit.pmView.state.selection;
    return { text: s.$from.parent.textBetween(s.$from.parentOffset, s.$to.parentOffset), line: s.$from.parent.textContent, focusInBar: !!document.activeElement?.closest(".findbar"), count: document.querySelector(".find-count").textContent };
  }
  const v = window.mdedit.cmView;
  const s = v.state.selection.main;
  return { text: v.state.sliceDoc(s.from, s.to), line: v.state.doc.lineAt(s.from).text, focusInBar: !!document.activeElement?.closest(".findbar"), count: document.querySelector(".find-count").textContent };
}

// ---- CR-007: find starts at the caret and wraps ------------------------------------------------------

/** Five matches of "marker", on lines p1, p2, p4, p5, p6; p3 and the heading have none. */
export function findDoc() {
  return ["# Made-up find test", "", "p1: one marker here.", "", "p2: two marker here.", "", "p3: three plain line.", "", "p4: four marker here.", "", "p5: five marker here.", "", "p6: six marker here.", ""].join("\n");
}

export async function findFromCaret(work, log, shots) {
  live = log;
  const results = [];
  const { app } = await start(work, "findcaret", findDoc());
  try {
    for (const view of ["formatted", "raw"]) {
      if (view === "raw") {
        await keys(app, ["Escape"], 200);
        await app.toggle();
      }
      const click = async (prefix, at) => {
        const p = await app.call(lineSpot, { prefix, at });
        await app.click(p.x, p.y);
        await sleep(150);
      };
      const clickFindBox = async () => {
        const p = await app.eval("(() => { const b = document.querySelector('.findbar input').getBoundingClientRect(); return { x: b.left + b.width - 8, y: b.top + b.height / 2 }; })()");
        await app.click(p.x, p.y);
        await sleep(100);
      };
      const at = () => app.call(selectionNow);
      const is = (s, line, count) => s.text === "marker" && s.line.startsWith(line) && s.count === count;

      // The caret in the middle (start of p3), Ctrl+F, type: the current match is p4's.
      await click("p3:", "start");
      await keys(app, chord("Ctrl+F"), 300);
      // In raw view the box still holds the query, selected: typing replaces it.
      await app.type("marker");
      await sleep(250);
      const typed = await at();
      check(results, `${view} view: typing with the caret in the middle highlights the first match after the caret (3 of 5)`, typed.count === "3 of 5" && typed.focusInBar, JSON.stringify(typed));
      await keys(app, ["Enter"], 300);
      const first = await at();
      check(results, `${view} view: the first Enter selects that match, the first after the caret (p4, 3 of 5)`, is(first, "p4:", "3 of 5") && first.focusInBar, JSON.stringify(first));
      await keys(app, ["Enter"], 300);
      const second = await at();
      check(results, `${view} view: the next Enter selects the next match (p5, 4 of 5)`, is(second, "p5:", "4 of 5"), JSON.stringify(second));

      // A click near the top while the bar is open moves the starting point.
      await click("p1:", "start");
      const moved = await at();
      await clickFindBox();
      await keys(app, ["Enter"], 300);
      const afterClick = await at();
      check(results, `${view} view: a click near the top while the bar is open, then Enter: the first match after the click (p1, 1 of 5); the count follows the click`, moved.count === "1 of 5" && is(afterClick, "p1:", "1 of 5"), JSON.stringify({ moved, afterClick }));
      await keys(app, ["Enter"], 300);
      const then = await at();
      check(results, `${view} view: then Enter goes on to the next match (p2, 2 of 5)`, is(then, "p2:", "2 of 5"), JSON.stringify(then));

      // The wrap at the end: Enter to the last match, then once more.
      await keys(app, ["Enter"], 250);
      await keys(app, ["Enter"], 250);
      await keys(app, ["Enter"], 300);
      const last = await at();
      await keys(app, ["Enter"], 300);
      const wrapped = await at();
      check(results, `${view} view: after the last match (p6, 5 of 5) Enter goes on from the top (p1, 1 of 5)`, is(last, "p6:", "5 of 5") && is(wrapped, "p1:", "1 of 5"), JSON.stringify({ last, wrapped }));

      // A click after the last match, F3 in the document: the first match (wrap).
      await click("p6:", "end");
      await keys(app, ["F3"], 300);
      const fromEnd = await at();
      check(results, `${view} view: a click after the last match, F3: the search goes on from the top (p1, 1 of 5)`, is(fromEnd, "p1:", "1 of 5"), JSON.stringify(fromEnd));

      // Shift+F3 before the first match: the last one.
      await click("p2:", "start");
      await keys(app, chord("Shift+F3"), 300);
      const back = await at();
      await click(view === "formatted" ? "Made-up" : "# Made-up", "start");
      await keys(app, chord("Shift+F3"), 300);
      const before = await at();
      check(results, `${view} view: Shift+F3 goes to the last match before the caret (p1), and before the first match to the last one (p6, 5 of 5)`, is(back, "p1:", "1 of 5") && is(before, "p6:", "5 of 5"), JSON.stringify({ back, before }));
      if (shots) writeFileSync(join(shots, `cr007-find-${view}.png`), await app.screenshot());
    }
    await keys(app, ["Escape"], 200);
    const text = await app.eval("window.mdedit.controller.cm ? window.mdedit.controller.cm.doc.toString() : window.mdedit.controller.pm.doc.textContent");
    check(results, "the document is unchanged (no Enter reached it)", text.replace(/\r\n/g, "\n") === findDoc(), JSON.stringify(text));
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}
