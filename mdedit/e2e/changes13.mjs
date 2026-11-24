// End-to-end checks of the change batch M13 (7-changes/): each section is the permanent test of one
// tracker item, written to fail before its fix. Made-up documents in the run's temporary folder.
//   - CR-007: find starts at the caret, a click while the bar is open moves the start, and it wraps
//     (CMD-9 v0.10).
//   - CR-008: the selection is painted up to each line's real end, with a one-space mark for a
//     selected line break (V-9 v0.11); measured from the painted pixels.
// Input is WebDriver actions (trusted key and pointer events into the page).

import { copyFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { join } from "node:path";
import { App, ROOT, sleep } from "./app.mjs";
import { Cdp } from "./cdp.mjs";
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

/** Selects `word` in the line or paragraph that starts with `line` (as text selected before Ctrl+F); the editor focused. */
function selectWord({ line, word }) {
  const c = window.mdedit.controller;
  if (c.active === "pm") {
    const v = window.mdedit.pmView;
    let at = null;
    v.state.doc.descendants((n, pos) => {
      if (at === null && n.isTextblock && n.textContent.startsWith(line)) at = pos + 1 + n.textContent.indexOf(word);
      return at === null;
    });
    v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.create(v.state.doc, at, at + word.length)));
    v.focus();
    return at;
  }
  const v = window.mdedit.cmView;
  const text = v.state.doc.toString();
  const start = text.indexOf("\n" + line) + 1;
  const at = text.indexOf(word, start);
  v.dispatch({ selection: { anchor: at, head: at + word.length } });
  v.focus();
  return at;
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

      // Review of M13, L4: text selected before Ctrl+F (p2's match): the count names it, the first
      // Enter goes on to the next one.
      await keys(app, ["Escape"], 200);
      await app.call(selectWord, { line: "p2:", word: "marker" });
      await keys(app, chord("Ctrl+F"), 300);
      const pre = await at();
      const kept = await app.eval("document.querySelector('.findbar input').value");
      await keys(app, ["Enter"], 300);
      const preNext = await at();
      check(results, `${view} view: text selected before Ctrl+F (p2's match): the box takes it, the count names it (2 of 5), the first Enter goes on to p4 (3 of 5)`, kept === "marker" && pre.count === "2 of 5" && is(preNext, "p4:", "3 of 5"), JSON.stringify({ kept, pre, preNext }));

      // Review of M13, M3: Replace goes on after the end of the replacement, also when the
      // replacement holds the search text; Ctrl+Z undoes it.
      await keys(app, ["Escape"], 200);
      await click("p1:", "start");
      await keys(app, chord("Ctrl+H"), 300);
      await app.eval("(() => { const i = document.querySelector('.findbar input'); i.value = 'marker'; i.dispatchEvent(new Event('input')); const r = document.querySelectorAll('.findbar input')[1]; r.value = 'markermarker'; r.dispatchEvent(new Event('input')); document.querySelector('.findbar input').focus(); return true; })()");
      await sleep(200);
      await app.eval("(() => { document.querySelector('.findbar button[data-action=\"find.replace\"]').click(); return true; })()");
      await sleep(400);
      const replaced = await at();
      await keys(app, ["Escape"], 200);
      await keys(app, chord("Ctrl+Z"), 400);
      const undone = await app.eval("window.mdedit.controller.active === 'pm' ? window.mdedit.controller.pm.doc.textContent : window.mdedit.controller.cm.doc.toString()");
      check(results, `${view} view: Replace marker with markermarker at p1: the next match selected is p2's, not one inside the replacement (3 of 6); Ctrl+Z undoes it`, is(replaced, "p2:", "3 of 6") && !undone.includes("markermarker"), JSON.stringify({ replaced, undone: undone.slice(0, 80) }));

      if (view === "raw") {
        // Review of M13, L4: a regular expression, under the same rules.
        await click("p3:", "start");
        await keys(app, chord("Ctrl+F"), 300);
        await app.eval("(() => { const b = document.querySelector('.find-toggle[aria-label^=\"Use\"]'); if (b.getAttribute('aria-pressed') !== 'true') b.click(); const i = document.querySelector('.findbar input'); i.value = 'm\\\\w+r\\\\b'; i.dispatchEvent(new Event('input')); i.focus(); return true; })()");
        await sleep(250);
        const rx = await at();
        await keys(app, ["Enter"], 300);
        const rxNext = await at();
        await keys(app, chord("Shift+F3"), 300);
        const rxBack = await at();
        await app.eval("(() => { const b = document.querySelector('.find-toggle[aria-label^=\"Use\"]'); if (b.getAttribute('aria-pressed') === 'true') b.click(); return true; })()");
        check(results, "raw view, regular expression m\\w+r\\b with the caret at p3: 3 of 5 while typing, Enter selects p4's match, Shift+F3 then p2's", rx.count === "3 of 5" && is(rxNext, "p4:", "3 of 5") && is(rxBack, "p2:", "2 of 5"), JSON.stringify({ rx, rxNext, rxBack }));
      }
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

// ---- CR-008: the selection is painted up to each line's real end (V-9 v0.11) ------------------------

/** A solid PNG (`w` x `h`, one colour): the made-up image of the selection document. */
function png(w, h, [r, g, b]) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * Lines of different lengths, trailing spaces and tabs (raw view; in a code block also in the
 * formatted view), empty lines, a heading, list items, a quote, a code block with an empty line, a
 * table, an image and one long line that wraps; front matter, a right-to-left line and a mixed one, a
 * rule, an HTML block and a diagram (review of M13).
 */
export function selectionDoc() {
  return [
    "---",
    "title: Made-up front matter",
    "---",
    "",
    "# Selection test heading",
    "",
    "Short line.",
    "",
    "A longer line of made-up text, with more words in it than the short one.",
    "",
    "Three trailing spaces.   ",
    "",
    "Two trailing tabs.\t\t",
    "",
    "שורה בעברית בלבד",
    "",
    "Mixed line: abc שלום עולם def.",
    "",
    "- First list item",
    "- Second, longer list item with a few more words",
    "",
    "> A quote line, made up.",
    "",
    "```text",
    "code line one",
    "",
    "code with trailing spaces   ",
    "\tcode with a tab at both ends\t",
    "```",
    "",
    "| Name | Value |",
    "| ---- | ----- |",
    "| alpha | 1 |",
    "| beta, longer | 22 |",
    "",
    "![made-up image](dot.png)",
    "",
    "***",
    "",
    "<div align=\"center\">",
    "<b>Made-up HTML block</b>",
    "</div>",
    "",
    "```mermaid",
    "graph LR",
    "  A[Made-up] --> B[Diagram]",
    "```",
    "",
    "A long line that wraps: " + "made-up words go on and on, ".repeat(9) + "to the end.",
    "",
    "Last line.",
    "",
  ].join("\n");
}

/**
 * In the page: compares two screenshots (no selection / with the selection), PNG as base64, and
 * measures for every visual line of text in the active view where its text ends and where the
 * painted selection ends (the rightmost changed pixel in the line's rows, inside its block), in CSS
 * pixels. Also every empty line (raw: an empty `.cm-line`; formatted: an empty line of a code block)
 * and every image: the painted width there.
 */
async function measureSelection({ a, b }) {
  const load = (src) =>
    new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = "data:image/png;base64," + src;
    });
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const W = ia.width;
  const H = ia.height;
  const pix = (im) => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(im, 0, 0);
    return g.getImageData(0, 0, W, H).data;
  };
  const pa = pix(ia);
  const pb = pix(ib);
  const k = W / window.innerWidth;
  const changed = (x, y) => {
    const i = (y * W + x) * 4;
    return Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]) > 40;
  };
  /** The changed pixels in a CSS box: the rightmost and leftmost x (CSS), how many, the most common new colour. */
  const scan = (left, right, top, bottom, masks = []) => {
    const x0 = Math.max(0, Math.floor(left * k));
    const x1 = Math.min(W - 1, Math.ceil(right * k));
    const y0 = Math.max(0, Math.ceil(top * k));
    const y1 = Math.min(H - 1, Math.floor(bottom * k));
    let max = -1;
    let min = -1;
    let n = 0;
    const colours = new Map();
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++)
        if (changed(x, y) && !masks.some((m) => x >= m.left * k && x <= m.right * k && y >= m.top * k && y <= m.bottom * k)) {
          n++;
          if (x > max) max = x;
          if (min < 0 || x < min) min = x;
          const i = (y * W + x) * 4;
          const key = `rgb(${pb[i]}, ${pb[i + 1]}, ${pb[i + 2]})`;
          colours.set(key, (colours.get(key) ?? 0) + 1);
        }
    const top1 = [...colours.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null;
    return { right: max < 0 ? null : (max + 1) / k, left: min < 0 ? null : min / k, n, colour: top1 };
  };
  const pm = window.mdedit.controller.active === "pm";
  const pane = (pm ? document.querySelector(".pm-host") : window.mdedit.cmView.scrollDOM).getBoundingClientRect();
  const visible = (r) => r.top >= pane.top && r.bottom <= pane.bottom;
  const spaceOf = (el) => {
    const c = document.createElement("canvas").getContext("2d");
    const s = getComputedStyle(el);
    c.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    return c.measureText(" ").width;
  };
  const kindOf = (el) => {
    if (!pm) return "raw line";
    const blk = el.closest("td, th, li, blockquote, pre, h1, h2, h3, h4, h5, h6, p");
    if (!blk) return el.closest(".md-block") ? [...el.closest(".md-block").classList].find((c) => c !== "md-block") : "other";
    const t = blk.tagName.toLowerCase();
    return t === "p" && blk.closest("blockquote") ? "quote" : t === "p" && blk.closest("li") ? "li" : t === "p" ? "paragraph" : t === "pre" ? "code" : t === "blockquote" ? "quote" : t;
  };
  const blockOf = (el) => (pm ? el.closest("td, th, li, pre, h1, h2, h3, h4, h5, h6, p, .md-block") : el.closest(".cm-line"));
  const root = pm ? document.querySelector(".ProseMirror") : window.mdedit.cmView.contentDOM;
  // Text fragments, grouped by block and visual line.
  const groups = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.data.replace(/\n/g, "").length) continue;
    const el = n.parentElement;
    // Text the document does not hold: the diagram's picture, formulas, the front matter's button.
    if (el.closest(".katex, svg, .md-fm-toggle, .md-code-lang")) continue;
    const blk = blockOf(el);
    if (!blk) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    for (const f of r.getClientRects()) {
      if (f.width === 0 && f.height === 0) continue;
      const mid = (f.top + f.bottom) / 2;
      let g = groups.find((x) => x.blk === blk && Math.abs(x.mid - mid) < 4);
      if (!g) groups.push((g = { blk, el, mid, top: f.top, bottom: f.bottom, right: f.right, left: f.left }));
      g.top = Math.min(g.top, f.top);
      g.bottom = Math.max(g.bottom, f.bottom);
      g.right = Math.max(g.right, f.right);
      g.left = Math.min(g.left, f.left);
    }
  }
  // Widgets inside a block (the code block's language label): painted whole when selected, not text.
  const masks = [...root.querySelectorAll(".md-code-lang")].map((e) => e.getBoundingClientRect());
  const lines = [];
  for (const g of groups) {
    const box = g.blk.getBoundingClientRect();
    if (!visible({ top: g.top, bottom: g.bottom })) continue;
    const s = scan(box.left - 2, box.right + 2, g.top + 2, g.bottom - 2, masks);
    lines.push({ kind: kindOf(g.el), text: g.blk.textContent.slice(0, 30), textRight: Math.round(g.right * 10) / 10, selRight: s.right === null ? null : Math.round(s.right * 10) / 10, over: s.right === null ? null : Math.round((s.right - g.right) * 10) / 10, space: Math.round(spaceOf(g.el) * 10) / 10, blockRight: Math.round(box.right), colour: s.colour });
  }
  // Empty lines.
  const empties = [];
  if (!pm) {
    for (const l of root.querySelectorAll(".cm-line")) {
      if (l.textContent.length) continue;
      // The document's last line has no line break: nothing of it is selected.
      if (window.mdedit.cmView.posAtDOM(l) === window.mdedit.cmView.state.doc.length) continue;
      const box = l.getBoundingClientRect();
      if (!visible(box)) continue;
      const s = scan(box.left, box.right, box.top + 2, box.bottom - 2);
      const left = box.left + parseFloat(getComputedStyle(l).paddingLeft);
      empties.push({ kind: "empty raw line", width: s.right === null ? 0 : Math.round((s.right - left) * 10) / 10, painted: s.n, space: Math.round(spaceOf(l) * 10) / 10 });
    }
  } else {
    for (const pre of root.querySelectorAll("pre")) {
      const code = pre.querySelector("code") ?? pre;
      const text = code.textContent;
      const lh = parseFloat(getComputedStyle(code).lineHeight);
      const first = groups.filter((g) => g.blk === pre).sort((p, q) => p.top - q.top)[0];
      if (!first || !lh) continue;
      const rows = text.split("\n");
      rows.forEach((row, i) => {
        if (row.length || i === rows.length - 1) return;
        const mid = first.mid + i * lh;
        const box = pre.getBoundingClientRect();
        if (!visible({ top: mid - lh / 2, bottom: mid + lh / 2 })) return;
        const s = scan(box.left, box.right, mid - lh / 2 + 3, mid + lh / 2 - 3, masks);
        const left = box.left + parseFloat(getComputedStyle(pre).paddingLeft);
        empties.push({ kind: "empty code line", width: s.right === null ? 0 : Math.round((s.right - left) * 10) / 10, painted: s.n, space: Math.round(spaceOf(code) * 10) / 10 });
      });
    }
  }
  // Images (formatted view): the painted part against the image's box.
  const images = [];
  if (pm)
    for (const im of root.querySelectorAll("img")) {
      const box = im.getBoundingClientRect();
      if (!visible(box) || box.width < 4) continue;
      const s = scan(box.left - 40, box.right + 400, box.top + 1, box.bottom - 1);
      images.push({ kind: "image", imgLeft: Math.round(box.left), imgRight: Math.round(box.right), selLeft: s.left === null ? null : Math.round(s.left), selRight: s.right === null ? null : Math.round(s.right), painted: s.n });
    }
  // Blocks without text (V-9: painted whole): the share of their box that changed.
  const blocks = [];
  if (pm)
    for (const [kind, sel] of [
      ["image", "img"],
      ["rule", ".md-hr hr"],
      ["diagram", ".md-diagram"],
      ["front matter", ".md-front-matter"],
    ])
      for (const e of root.querySelectorAll(sel)) {
        const box = e.getBoundingClientRect();
        if (!visible(box) || box.width < 4 || box.height < 2) continue;
        const s = scan(box.left + 1, box.right - 1, box.top + (box.height > 4 ? 1 : 0), box.bottom - (box.height > 4 ? 1 : 0));
        const area = Math.max(1, (Math.floor((box.right - 1) * k) - Math.floor((box.left + 1) * k) + 1) * (Math.floor((box.bottom - (box.height > 4 ? 1 : 0)) * k) - Math.ceil((box.top + (box.height > 4 ? 1 : 0)) * k) + 1));
        blocks.push({ kind, share: Math.round((s.n / area) * 100) / 100, colour: s.colour });
      }
  const scroll = pm ? document.querySelector(".pm-host").scrollTop : window.mdedit.cmView.scrollDOM.scrollTop;
  return { dpr: k, scroll, lines, empties, images, blocks };
}

/** Screenshot, select, screenshot: the measurement of `select`'s painted selection. */
async function paintedSelection(app, select, { pause = 400 } = {}) {
  const a = (await app.screenshot()).toString("base64");
  await select();
  await sleep(pause);
  const b = (await app.screenshot()).toString("base64");
  const m = await app.call(measureSelection, { a, b });
  return { m, shot: Buffer.from(b, "base64") };
}

/** The verdict on a measurement: lines past their end by more than a space (+2 px), empty lines without a mark. */
function judge(m, { all = true } = {}) {
  const tol = 2;
  const past = m.lines.filter((l) => l.over !== null && l.over > l.space + tol);
  // With everything selected, every line's paint reaches its text's end (review of M13, L1).
  const short = all ? m.lines.filter((l) => l.over === null || l.over < -tol) : [];
  const unmarked = m.empties.filter((e) => e.painted === 0 || e.width < 1);
  const wide = m.empties.filter((e) => e.width > e.space + tol);
  const painted = m.lines.filter((l) => l.over !== null).length;
  const unpainted = all ? (m.blocks ?? []).filter((b) => b.share < 0.6) : [];
  return { past, short, unmarked, wide, unpainted, painted, checked: m.lines.length, ok: past.length === 0 && short.length === 0 && unmarked.length === 0 && wide.length === 0 && unpainted.length === 0 };
}

/** A collapsed caret at the very start of the document, the editor focused. */
function caretToStart(at) {
  const c = window.mdedit.controller;
  const to = (el) => (at === true ? el.scrollHeight : typeof at === "number" ? at : 0);
  if (c.active === "pm") {
    const v = window.mdedit.pmView;
    // A text caret in the first text block (the front matter is an atom: atStart would select it).
    v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.findFrom(v.state.doc.resolve(0), 1, true)));
    v.focus({ preventScroll: true });
    const host = document.querySelector(".pm-host");
    host.scrollTop = to(host);
    return host.scrollTop;
  }
  const v = window.mdedit.cmView;
  v.dispatch({ selection: { anchor: 0 } });
  v.focus();
  v.scrollDOM.scrollTop = to(v.scrollDOM);
  return v.scrollDOM.scrollTop;
}

/** The scroll range of the active view's pane. */
function paneSize() {
  const el = window.mdedit.controller.active === "pm" ? document.querySelector(".pm-host") : window.mdedit.cmView.scrollDOM;
  return { max: el.scrollHeight - el.clientHeight, page: el.clientHeight };
}

/** The scroll position of the active view's pane. */
function paneScroll() {
  return window.mdedit.controller.active === "pm" ? document.querySelector(".pm-host").scrollTop : window.mdedit.cmView.scrollDOM.scrollTop;
}

const DOWN = "";

export async function selectionEnds(work, log, shots, { record = null } = {}) {
  live = log;
  const results = [];
  writeFileSync(join(work, "dot.png"), png(120, 40, [46, 160, 67]));
  const { app } = await start(work, "selection", selectionDoc());
  const rec = {};
  let cdp = null;
  try {
    const first = await app.call(lineSpot, { prefix: "Short", at: "start" });
    await app.click(first.x, first.y);
    const run = async (label, select, at = 0) => {
      await app.call(caretToStart, at);
      await sleep(700);
      const before = await app.call(paneScroll);
      const { m, shot } = await paintedSelection(app, select);
      m.scrolled = m.scroll !== before;
      rec[label] = m;
      if (shots) writeFileSync(join(shots, `cr008-${label}.png`), shot);
      return m;
    };
    const ctrlA = () => keys(app, chord("Ctrl+A"), 100);
    const shiftDown = async () => {
      const p = await app.call(lineSpot, { prefix: "Short", at: "start" });
      await app.click(p.x, p.y);
      await keys(app, ["+Shift", DOWN, DOWN, DOWN, DOWN, "-Shift"], 100);
    };
    for (const view of ["formatted", "raw"]) {
      if (view === "raw") await app.toggle();
      for (const [how, select] of [
        ["ctrl-a", ctrlA],
        ["shift-down", shiftDown],
      ]) {
        const m = await run(`${view}-${how}`, select);
        const j = judge(m, { all: how === "ctrl-a" });
        check(results, `${view} view, ${how === "ctrl-a" ? "Ctrl+A" : "Shift+Down from a line start"}: no line's selection reaches past its text's end by more than one space${how === "ctrl-a" ? ", and every line's reaches it" : ""} (${j.painted} of ${j.checked} visible lines painted)`, !m.scrolled && j.painted >= (how === "ctrl-a" ? 8 : 2) && j.past.length === 0 && j.short.length === 0, JSON.stringify({ scrolled: m.scrolled, past: j.past.slice(0, 6), short: j.short.slice(0, 6) }));
        if (how === "ctrl-a") check(results, `${view} view, Ctrl+A: every selected empty line shows a mark, at most one space wide (${m.empties.length})`, (view === "formatted" || m.empties.length > 0) && j.unmarked.length === 0 && j.wide.length === 0, JSON.stringify({ unmarked: j.unmarked, wide: j.wide }));
      }
      // The rest of the document, page by page (the table, the image, the rule, the HTML block, the
      // diagram, the long line that wraps), each page selected with Ctrl+A.
      const { max, page } = await app.call(paneSize);
      const pages = [];
      for (let y = Math.round(page * 0.8); y < max + page * 0.8; y += Math.round(page * 0.8)) pages.push(Math.min(y, max));
      const seen = { lines: 0, kinds: new Set(), blocks: [], images: [] };
      const bad = [];
      for (const [i, y] of pages.entries()) {
        const e = await run(`${view}-ctrl-a-page${i + 2}`, ctrlA, y);
        const je = judge(e);
        seen.lines += je.painted;
        for (const l of e.lines) seen.kinds.add(l.kind);
        seen.blocks.push(...(e.blocks ?? []));
        seen.images.push(...e.images);
        if (e.scrolled || !je.ok) bad.push({ page: i + 2, scrolled: e.scrolled, past: je.past.slice(0, 4), short: je.short.slice(0, 4), unmarked: je.unmarked, wide: je.wide, unpainted: je.unpainted });
      }
      check(results, `${view} view, Ctrl+A, the rest of the document in ${pages.length} pages (${[...seen.kinds].join(", ")}): every line painted up to its end and not past it; empty lines marked${view === "formatted" ? "; blocks without text painted whole" : ""}`, pages.length >= 2 && seen.lines >= 8 && bad.length === 0, JSON.stringify(bad).slice(0, 1500));
      if (view === "formatted") {
        const kinds = [...new Set(seen.blocks.map((b) => b.kind))];
        check(results, `formatted view, Ctrl+A: the image, the rule, the diagram and the front matter are painted whole (${JSON.stringify(seen.blocks.map((b) => [b.kind, b.share]))})`, ["image", "rule", "diagram"].every((k) => kinds.includes(k)) && seen.blocks.every((b) => b.share >= 0.6), JSON.stringify(seen.blocks));
        const tally = new Map();
        for (const l of rec["formatted-ctrl-a"].lines) if (l.colour) tally.set(l.colour, (tally.get(l.colour) ?? 0) + 1);
        const textColour = [...tally.entries()].sort((p, q) => q[1] - p[1])[0]?.[0];
        const rules = seen.blocks.filter((b) => b.kind === "rule");
        check(results, `formatted view, Ctrl+A: the rule is painted in the selection colour of the text (${textColour})`, rules.length > 0 && rules.every((b) => b.colour === textColour), JSON.stringify({ rules, textColour }));
        check(results, `formatted view, Ctrl+A: the selected image is painted over itself, not past it (${JSON.stringify(seen.images)})`, seen.images.length >= 1 && seen.images.every((x) => x.painted > 0 && x.selRight <= x.imgRight + 12), JSON.stringify(seen.images));
        // Review of M13, N1: the front matter opened (its YAML lines shown) is text: each line ends at
        // its text, it is not painted whole. Closed again afterwards.
        const toggle = async () => {
          const t = await app.eval("(() => { document.querySelector('.pm-host').scrollTop = 0; const b = document.querySelector('.md-fm-toggle').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()");
          await app.click(t.x, t.y);
          await sleep(300);
        };
        await toggle();
        const opened = await app.eval("!!document.querySelector('.md-front-matter .md-fm-source')");
        const fm = await run("formatted-ctrl-a-frontmatter-open", ctrlA);
        const jf = judge(fm);
        const yaml = fm.lines.filter((l) => l.text.startsWith("title:"));
        check(results, `formatted view, Ctrl+A with the front matter opened: its YAML lines (${yaml.length}) end at their text, not painted whole`, opened && yaml.length >= 1 && jf.past.length === 0 && jf.short.length === 0, JSON.stringify({ opened, yaml: yaml.map((l) => [l.over, l.space]), past: jf.past.slice(0, 4), short: jf.short.slice(0, 4) }));
        await toggle();
      }
    }
    // Raw view with word wrap off.
    await app.eval(`window.mdedit.shell.setSettings({ raw: { lineNumbers: false, wordWrap: false } }).then(() => true)`);
    const off = await run("raw-nowrap-ctrl-a", ctrlA);
    const jo = judge(off);
    check(results, `raw view, word wrap off, Ctrl+A: every line painted up to its end and not past it; empty lines marked`, jo.painted >= 8 && jo.ok, JSON.stringify({ past: jo.past.slice(0, 6), short: jo.short.slice(0, 6), unmarked: jo.unmarked, wide: jo.wide }));
    await app.eval(`window.mdedit.shell.setSettings({ raw: { lineNumbers: false, wordWrap: true } }).then(() => true)`);
    // The colours: light, dark and forced colours keep their selection colour.
    const colourOf = (m) => {
      const n = new Map();
      for (const l of m.lines) if (l.colour) n.set(l.colour, (n.get(l.colour) ?? 0) + 1);
      return [...n.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null;
    };
    const colours = {};
    for (const view of ["raw", "formatted"]) {
      if (view === "formatted") await app.toggle();
      colours[`${view} light`] = colourOf(rec[`${view}-ctrl-a`]);
      await app.eval(`window.mdedit.shell.setSettings({ theme: "dark" }).then(() => true)`);
      const d = await run(`${view}-dark-ctrl-a`, ctrlA);
      colours[`${view} dark`] = colourOf(d);
      await app.eval(`window.mdedit.shell.setSettings({ theme: "light" }).then(() => true)`);
    }
    cdp = await Cdp.attach(app);
    await cdp.media([
      { name: "forced-colors", value: "active" },
      { name: "prefers-color-scheme", value: "dark" },
    ]);
    await sleep(500);
    const highlight = await app.eval("(() => { const p = document.createElement('div'); p.style.color = 'Highlight'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })()");
    for (const view of ["formatted", "raw"]) {
      if (view === "raw") await app.toggle();
      const f = await run(`${view}-forced-ctrl-a`, ctrlA);
      colours[`${view} forced`] = colourOf(f);
      const j = judge(f);
      check(results, `${view} view, forced colours (emulated): the selection is painted in the system's Highlight (${highlight}), up to the lines' ends and not past them`, colours[`${view} forced`] === highlight && j.painted >= 8 && j.ok, JSON.stringify({ colour: colours[`${view} forced`], highlight, past: j.past.slice(0, 4), short: j.short.slice(0, 4), unpainted: j.unpainted }));
      if (view === "formatted") {
        // The blocks without text, in Highlight too.
        const { max, page } = await app.call(paneSize);
        const blocks = [];
        for (let y = Math.round(page * 0.8); y < max + page * 0.8; y += Math.round(page * 0.8)) blocks.push(...((await run(`formatted-forced-page-${y}`, ctrlA, Math.min(y, max))).blocks ?? []));
        const rule = blocks.find((b) => b.kind === "rule");
        check(results, `formatted view, forced colours: the rule and the diagram are painted whole, the rule in Highlight (${JSON.stringify(blocks.map((b) => [b.kind, b.share, b.colour]))})`, !!rule && rule.colour === highlight && blocks.some((b) => b.kind === "diagram") && blocks.every((b) => b.share >= 0.6), JSON.stringify(blocks));
        for (const k of Object.keys(rec)) if (k.startsWith("formatted-forced-page-")) delete rec[k];
      }
    }
    await cdp.media([]);
    await sleep(300);
    rec.colours = colours;
    rec.highlight = highlight;
    log(`  colours: ${JSON.stringify(colours)}`);
    check(results, "the emulation ends with the check: forced colors off again", !(await app.eval("matchMedia('(forced-colors: active)').matches")));
    await app.eval(`window.mdedit.shell.setSettings({ theme: "system" }).then(() => true)`);
    const text = await app.eval("window.mdedit.controller.cm ? window.mdedit.controller.cm.doc.toString() : ''");
    check(results, "the document is unchanged", text.replace(/\r\n/g, "\n") === selectionDoc(), JSON.stringify(text.slice(0, 200)));
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    cdp?.close();
    if (record) writeFileSync(record, JSON.stringify(rec, null, 1));
    await app.close();
  }
  return results;
}

// ---- CR-008: selecting all of a large document stays fast (the M10 performance documents) ---------

const C7 = ["prose-500k.md", "tables-lists-500k.md", "one-paragraph-500k.md", "prose-2m.md"];

/** In the page: Ctrl+A's time from the key to the next frame after it (ms), measured `times` times by the caller. */
function installSelectTiming() {
  window.__sel = [];
  window.addEventListener(
    "keydown",
    (e) => {
      if (!(e.ctrlKey && e.key.toLowerCase() === "a")) return;
      const k = { ts: e.timeStamp, nf: null };
      window.__sel.push(k);
      requestAnimationFrame(() => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => (k.nf = performance.now() - k.ts);
        ch.port2.postMessage(0);
      });
    },
    true,
  );
  return true;
}

/** In the page: scrolls the active pane `steps` times by most of its height; the time of each frame (ms). */
async function scrollFrames(steps) {
  const pm = window.mdedit.controller.active === "pm";
  const el = pm ? document.querySelector(".pm-host") : window.mdedit.cmView.scrollDOM;
  el.scrollTop = 0;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const times = [];
  for (let i = 0; i < steps; i++) {
    const t0 = performance.now();
    el.scrollTop += el.clientHeight * 0.8;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    times.push(performance.now() - t0);
  }
  el.scrollTop = 0;
  times.sort((a, b) => a - b);
  const mean = times.reduce((s, x) => s + x, 0) / times.length;
  return { mean: Math.round(mean * 10) / 10, median: Math.round(times[times.length >> 1] * 10) / 10, max: Math.round(times[times.length - 1] * 10) / 10 };
}

/**
 * Opt-in (`--only selperf`): for each M10 performance document in both views, Ctrl+A three times
 * (key to the next frame), and 30 scroll steps with everything selected and with nothing selected
 * (two frames each). The numbers go to the log and the evidence; the check only asks that every
 * measurement was taken. Compare a run before and after a change. MDEDIT_E2E_SELPERF_VIEW=cm (or pm)
 * measures one view only.
 */
export async function selectPerf(work, log, evidence) {
  live = log;
  const results = [];
  const rows = [];
  for (const file of C7) {
    for (const view of (process.env.MDEDIT_E2E_SELPERF_VIEW ?? "pm,cm").split(",")) {
      const path = join(work, `${view}-${file}`);
      copyFileSync(join(ROOT, "corpus", "c7", file), path);
      const env = freshEnv(work, `selperf-${view}-${file}`);
      const app = await App.launch(path, { env, args: view === "cm" ? ["--raw"] : [] });
      const row = { doc: file, view: view === "pm" ? "formatted" : "raw" };
      try {
        await app.ready();
        await sleep(4000);
        const at = await app.eval(`(() => { const el = window.mdedit.controller.active === "pm" ? document.querySelector(".pm-host") : window.mdedit.cmView.scrollDOM; const b = el.getBoundingClientRect(); return { x: b.left + 60, y: b.top + 40 }; })()`);
        await app.click(at.x, at.y);
        await sleep(500);
        await app.call(installSelectTiming);
        for (let i = 0; i < 3; i++) {
          await app.click(at.x, at.y);
          await sleep(600);
          await keys(app, chord("Ctrl+A"), 1500);
        }
        const sel = await app.eval("window.__sel.map((k) => k.nf === null ? null : Math.round(k.nf))");
        row.ctrlA = sel;
        row.selectedAll = await app.eval(`(() => { const c = window.mdedit.controller; if (c.active === "pm") { const s = window.mdedit.pmView.state.selection; return s.from <= 1 && s.to >= window.mdedit.pmView.state.doc.content.size - 1; } const s = window.mdedit.cmView.state.selection.main; return s.from === 0 && s.to === window.mdedit.cmView.state.doc.length; })()`);
        row.scrollSelected = await app.call(scrollFrames, 30);
        await app.click(at.x, at.y);
        await sleep(600);
        row.scrollNone = await app.call(scrollFrames, 30);
        rows.push(row);
        log(`  ${file} ${row.view}: Ctrl+A ${sel.join(" / ")} ms; scroll with all selected ${row.scrollSelected.median} (max ${row.scrollSelected.max}) ms per step, nothing selected ${row.scrollNone.median} (max ${row.scrollNone.max})`);
        check(results, `${file} ${row.view}: Ctrl+A selects all and every measurement was taken`, row.selectedAll && sel.length === 3 && sel.every((x) => x !== null), JSON.stringify(row));
      } catch (e) {
        check(results, `${file} ${row.view}: measured`, false, String(e?.stack ?? e));
      } finally {
        await app.close();
      }
    }
  }
  if (evidence) writeFileSync(join(evidence, "cr008-selperf.json"), JSON.stringify(rows, null, 1));
  return results;
}

// ---- Review of M13, M1: a selected wrapped line longer than 4,000 characters, scrolled inside -------

/**
 * Raw view, word wrap on: a line of about 12,000 characters, all selected at the top; then the pane
 * is scrolled inside the line (no selection change). At each place the painted selection is
 * measured against a screenshot without it: every visual line in view is painted up to its end.
 */
export async function selectionLongLine(work, log, shots) {
  live = log;
  const results = [];
  const text = "Long line start: " + "made-up words go on and on, ".repeat(430) + "end.\n\nNext line.\n";
  const { app } = await start(work, "longline", text);
  try {
    await app.toggle();
    const length = await app.eval("window.mdedit.cmView.state.doc.line(1).length");
    for (const y of [0, 600, 1500, 2400]) {
      await app.call(caretToStart, 0);
      await sleep(300);
      await keys(app, chord("Ctrl+A"), 400);
      // Scrolled after the selection: only a scroll, nothing else changes.
      const at = await app.eval(`(() => { const s = window.mdedit.cmView.scrollDOM; s.scrollTop = ${y}; return s.scrollTop; })()`);
      await sleep(500);
      const b = (await app.screenshot()).toString("base64");
      if (shots && y === 1500) writeFileSync(join(shots, "review-m1-longline-1500.png"), Buffer.from(b, "base64"));
      await app.eval(`(() => { const v = window.mdedit.cmView; v.dispatch({ selection: { anchor: 0 } }); v.scrollDOM.scrollTop = ${y}; return true; })()`);
      await sleep(500);
      const a = (await app.screenshot()).toString("base64");
      const m = await app.call(measureSelection, { a, b });
      const j = judge(m);
      check(results, `raw view, a selected wrapped line of ${length} characters scrolled to ${at} px: every visual line in view is painted up to its end (${j.painted} of ${j.checked})`, m.scroll === at && j.checked >= 10 && j.painted === j.checked && j.ok, JSON.stringify({ scroll: m.scroll, at, short: j.short.slice(0, 4), past: j.past.slice(0, 4) }));
    }
    check(results, "no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}
