// End-to-end checks of CR-011 (V-2 v0.16): the raw view shows the left edge of its text as a light-grey
// vertical line, with the line numbers in the same grey to its left. Written from the requirement, before
// the change and without its code. Made-up files in the run's temporary folder only. Input is WebDriver
// actions; window widths and Windows contrast themes are emulated through the DevTools protocol.
//
// The requirement says what is seen, not how it is made (a border, a pseudo-element, an element of its
// own), so the line is looked for in the pixels of a screenshot:
//   - A line is a run of one colour, not the background's, at most MAX_LINE px wide and at least MIN_RUN px
//     high without a gap (about three text rows, which no digit's stroke reaches), between the pane's left
//     edge and the first letter of the text.
//   - The line numbers are CodeMirror's own (`.cm-lineNumbers .cm-gutterElement`, its documented classes);
//     where they are and what they look like is taken from their glyphs, not from their boxes.
//   - The text's left edge is the left edge of the first letters of the visible lines.
// V-2's only figure is "clearly less than one space". The other tolerances are loose on purpose:
const MAX_LINE = 4; // CSS px: wider than this is a band, not a line
const MIN_RUN = 60; // CSS px
const MAX_TEXT_GAP = 5; // CSS px: line to text, clearly less than a space of about 8 (V-2 v0.17, CR-013)
const MAX_GAP = 40; // CSS px: numbers to line (about five characters)
const SAME_GAP = 1.5; // CSS px: "at the text" at every width means the same distance
const END = 2; // CSS px the line may miss at the pane's top and bottom edges
const SAME_COLOUR = 8; // per channel, for two painted colours that are meant to be the same

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { App, sleep } from "./app.mjs";
import { Cdp } from "./cdp.mjs";
import { freshEnv } from "./files.mjs";

const KEY = { Alt: "\uE00A", Control: "\uE009", Shift: "\uE008", Escape: "\uE00C", Enter: "\uE007", End: "\uE010", Down: "\uE015" };

let live = null;

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 900) });
  if (live) live(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${String(detail).slice(0, 900)}`}`);
  return ok;
}

/** Key actions: "+X" holds X down, "-X" releases it, anything else is a press. */
async function keys(app, seq, pause = 250) {
  const code = (k) => KEY[k] ?? k;
  const actions = seq.flatMap((k) => (k.length > 1 && k[0] === "+" ? [{ type: "keyDown", value: code(k.slice(1)) }] : k.length > 1 && k[0] === "-" ? [{ type: "keyUp", value: code(k.slice(1)) }] : [{ type: "keyDown", value: code(k) }, { type: "keyUp", value: code(k) }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

async function waitFor(f, ms = 5000, step = 100) {
  for (let t = 0; t < ms; t += step) {
    const v = await f();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

// ---- pictures --------------------------------------------------------------------------------------------

/** An 8-bit RGB or RGBA PNG, decoded. */
function decodePng(buf) {
  let at = 8;
  let w = 0;
  let h = 0;
  let n = 0;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      n = { 2: 3, 6: 4 }[data[9]];
      if (data[8] !== 8 || !n || data[12]) throw new Error("not an 8-bit RGB(A) PNG");
    } else if (type === "IDAT") idat.push(data);
    at += len + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * n;
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= n ? px[dst + i - n] : 0;
      const b = y ? px[dst - stride + i] : 0;
      const c = i >= n && y ? px[dst - stride + i - n] : 0;
      let p = 0;
      if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[dst + i] = raw[src + i] + p;
    }
  }
  return { w, h, at: (x, y) => [px[y * stride + x * n], px[y * stride + x * n + 1], px[y * stride + x * n + 2]] };
}

const far = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const rgb = (c) => (c ? `rgb(${c.join(", ")})` : "none");
const parseRgb = (s) => s.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
const r1 = (x) => Math.round(x * 10) / 10;

function contrastOf(a, b) {
  const lum = (c) => {
    const [r, g, bl] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
}

/** The device pixels that lie wholly inside a CSS box. */
function box(img, k, r) {
  return { x0: Math.max(0, Math.ceil(r.left * k - 0.01)), x1: Math.min(img.w, Math.floor(r.right * k + 0.01)), y0: Math.max(0, Math.ceil(r.top * k - 0.01)), y1: Math.min(img.h, Math.floor(r.bottom * k + 0.01)) };
}

/** The most common colour in a CSS box. */
function commonColour(img, k, r) {
  const b = box(img, k, r);
  const n = new Map();
  for (let y = b.y0; y < b.y1; y++)
    for (let x = b.x0; x < b.x1; x++) {
      const key = img.at(x, y).join(",");
      n.set(key, (n.get(key) ?? 0) + 1);
    }
  const top = [...n.entries()].sort((p, q) => q[1] - p[1])[0];
  return top ? top[0].split(",").map(Number) : null;
}

/** What is drawn in a CSS box over its background: how many pixels, their bounds (CSS px), the strongest colour (a digit's edges are tinted by the font smoothing; the strongest pixel is wholly covered). Boxes in `except` are left out. */
function ink(img, k, r, bg, except = []) {
  const b = box(img, k, r);
  const skip = except.map((e) => ({ x0: Math.floor(e.left * k) - 1, x1: Math.ceil(e.right * k) + 1, y0: Math.floor(e.top * k) - 1, y1: Math.ceil(e.bottom * k) + 1 }));
  const out = { n: 0, left: null, right: null, top: null, bottom: null, colour: null };
  let most = 0;
  for (let y = b.y0; y < b.y1; y++)
    for (let x = b.x0; x < b.x1; x++) {
      const c = img.at(x, y);
      const d = far(c, bg);
      if (d <= 12 || skip.some((s) => x >= s.x0 && x < s.x1 && y >= s.y0 && y < s.y1)) continue;
      out.n++;
      out.left = out.left === null ? x : Math.min(out.left, x);
      out.right = out.right === null ? x + 1 : Math.max(out.right, x + 1);
      out.top ??= y;
      out.bottom = y + 1;
      const all = Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]);
      if (all > most) {
        most = all;
        out.colour = c;
      }
    }
  for (const e of ["left", "right", "top", "bottom"]) if (out[e] !== null) out[e] = r1(out[e] / k);
  return out;
}

/** Whether two CSS boxes (of the same size) of two pictures look the same: the number of different pixels. */
function differences(a, ra, b, rb, k) {
  const p = box(a, k, ra);
  const dx = Math.round((rb.left - ra.left) * k);
  const dy = Math.round((rb.top - ra.top) * k);
  let n = 0;
  for (let y = p.y0; y < p.y1; y++)
    for (let x = p.x0; x < p.x1; x++) {
      const [u, v] = [x + dx, y + dy];
      if (u < 0 || v < 0 || u >= b.w || v >= b.h || far(a.at(x, y), b.at(u, v)) > 12) n++;
    }
  return n;
}

/**
 * The vertical line nearest to `limit` (the text's left edge) in the pane: its place, width and colour, how
 * much of the pane's height it covers, and where it starts and ends (CSS px). Null when there is none.
 */
function findLine(img, k, pane, limit, bg) {
  const b = box(img, k, { left: pane.left, right: limit, top: pane.top, bottom: pane.bottom });
  const cols = [];
  for (let x = b.x0; x < b.x1; x++) {
    let best = { len: 0, colour: null };
    let start = b.y0;
    for (let y = b.y0; y <= b.y1; y++) {
      if (y < b.y1 && far(img.at(x, y), img.at(x, start)) <= 4) continue;
      const c = img.at(x, start);
      if (y - start > best.len && far(c, bg) > 8) best = { len: y - start, colour: c };
      start = y;
    }
    if (best.len >= MIN_RUN * k) cols.push({ x, colour: best.colour });
  }
  const bands = [];
  for (const c of cols) {
    const last = bands.at(-1);
    if (last && last.x1 === c.x && far(last.colour, c.colour) <= 8) last.x1++;
    else bands.push({ x0: c.x, x1: c.x + 1, colour: c.colour });
  }
  const line = bands.filter((s) => (s.x1 - s.x0) / k <= MAX_LINE).at(-1);
  if (!line) return null;
  // A line between two device pixels is drawn as two columns: the stronger one has its colour.
  const beside = bands.at(bands.indexOf(line) - 1);
  const main = beside && beside !== line && beside.x1 === line.x0 && (beside.x1 - beside.x0) / k <= MAX_LINE && far(beside.colour, bg) > far(line.colour, bg) ? beside : line;
  let n = 0;
  let top = null;
  let bottom = null;
  for (let y = b.y0; y < b.y1; y++)
    if (far(img.at(main.x0, y), main.colour) <= 8) {
      n++;
      top ??= y;
      bottom = y + 1;
    }
  return { left: r1(Math.min(main.x0, line.x0) / k), right: r1(line.x1 / k), colour: main.colour, cover: Math.round((n / (b.y1 - b.y0)) * 1000) / 1000, top: r1(top / k), bottom: r1(bottom / k) };
}

/** In the page: the raw view's pane, its visible lines (their number, the first letter's box) and the shown line numbers (their glyphs' boxes). */
function rawGeometry() {
  const v = window.mdedit.cmView;
  const s = v.scrollDOM;
  const p = s.getBoundingClientRect();
  // Without the scroll bars: the line belongs to the text's area.
  const pane = { left: p.left, top: p.top, right: p.left + s.clientWidth, bottom: p.top + s.clientHeight };
  const plain = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  const glyphs = (el, first) => {
    const n = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
    if (!n || !n.data.length) return null;
    const g = document.createRange();
    g.setStart(n, 0);
    g.setEnd(n, first ? 1 : n.data.length);
    return g.getClientRects()[0] ?? null;
  };
  const lines = [];
  for (const l of v.contentDOM.querySelectorAll(".cm-line")) {
    const r = l.getBoundingClientRect();
    if (r.bottom <= pane.top || r.top >= pane.bottom) continue;
    const g = glyphs(l, true);
    const row = v.defaultLineHeight;
    lines.push({ number: v.state.doc.lineAt(v.posAtDOM(l)).number, blank: !/^\S/.test(l.textContent), left: g ? g.left : null, top: g ? g.top : r.top, bottom: g ? g.bottom : r.top + row, boxTop: r.top, boxBottom: r.bottom, rows: Math.round(r.height / row) });
  }
  const numbers = [];
  for (const e of document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")) {
    const text = e.textContent.trim();
    const c = getComputedStyle(e);
    if (!/^\d+$/.test(text) || c.visibility === "hidden" || c.display === "none") continue;
    const g = glyphs(e);
    if (!g || !g.width || !g.height || g.bottom <= pane.top || g.top >= pane.bottom) continue;
    numbers.push({ text, ...plain(g) });
  }
  const starts = lines.filter((l) => l.left !== null && !l.blank).map((l) => l.left);
  return { width: innerWidth, pane, lines, numbers, textLeft: starts.length ? Math.min(...starts) : null, scrollLeft: s.scrollLeft, wrap: v.contentDOM.classList.contains("cm-lineWrapping") };
}

/** A screenshot of the raw view, its geometry and the line in it. `limit`: where to stop looking (default: the text). */
async function look(app, { limit = null, save = null } = {}) {
  const g = await app.call(rawGeometry);
  const png = await app.screenshot();
  if (save) writeFileSync(save, png);
  const img = decodePng(png);
  const k = img.w / g.width;
  const to = limit ?? g.textLeft;
  // The background: the most common colour of the pane's right half (text covers far less than half of it).
  const bg = commonColour(img, k, { ...g.pane, left: (g.pane.left + g.pane.right) / 2 });
  return { ...g, img, k, bg, line: findLine(img, k, g.pane, to, bg) };
}

const where = (s) => (s.line ? `line x ${s.line.left}-${s.line.right}, y ${s.line.top}-${s.line.bottom}, ${rgb(s.line.colour)}` : "no line painted between the pane's left edge and the text") + `; text at ${r1(s.textLeft ?? NaN)}, pane x ${r1(s.pane.left)}, y ${r1(s.pane.top)}-${r1(s.pane.bottom)}`;
const gapOf = (s) => (s.line ? r1(s.textLeft - s.line.right) : null);

/** What is wrong with the line's place: missing, not at the text, not the pane's full height. */
function lineFaults(s) {
  if (!s.line) return ["no line"];
  const out = [];
  if (gapOf(s) < 0 || gapOf(s) > MAX_TEXT_GAP) out.push(`${gapOf(s)} px from the text`);
  if (s.line.top > s.pane.top + END || s.line.bottom < s.pane.bottom - END || s.line.cover < 0.97) out.push(`not the full height (${Math.round(s.line.cover * 100)} %)`);
  return out;
}

/** What is wrong with the numbers: one per visible line, on its first row, drawn, left of the line and near it. */
function numberFaults(s, { line = true } = {}) {
  const out = [];
  if (!s.numbers.length) return ["no numbers"];
  // A line cut by the pane's edge may have its number outside.
  const whole = s.lines.filter((l) => l.top >= s.pane.top && l.bottom <= s.pane.bottom);
  for (const l of whole) {
    const mine = s.numbers.filter((n) => n.text === String(l.number));
    if (mine.length !== 1) out.push(`line ${l.number} has ${mine.length} numbers`);
    else if (Math.abs((mine[0].top + mine[0].bottom) / 2 - (l.top + l.bottom) / 2) > (l.bottom - l.top) / 3) out.push(`number ${l.number} is not on its line's first row`);
  }
  for (const n of s.numbers) {
    if (!s.lines.some((l) => String(l.number) === n.text)) out.push(`number ${n.text} belongs to no visible line`);
    if (n.left < s.pane.left - 0.5) out.push(`number ${n.text} is cut at the left`);
    const mine = { ...n, top: Math.max(n.top, s.pane.top), bottom: Math.min(n.bottom, s.pane.bottom) };
    if (mine.bottom - mine.top > 10 && !ink(s.img, s.k, mine, commonColour(s.img, s.k, { ...mine, left: mine.left - 2 }) ?? s.bg).n) out.push(`number ${n.text} is not painted`);
    if (line && s.line && (n.right > s.line.left + 0.5 || s.line.left - n.right > MAX_GAP)) out.push(`number ${n.text} ends ${r1(s.line.left - n.right)} px before the line`);
  }
  return out;
}

/** Anything painted left of the text apart from the line and the line numbers. */
function strayInk(s) {
  const except = [...s.numbers];
  if (s.line) except.push({ left: s.line.left, right: s.line.right, top: s.pane.top, bottom: s.pane.bottom });
  return ink(s.img, s.k, { ...s.pane, right: s.textLeft - 3 }, s.bg, except);
}

// ---- the application -----------------------------------------------------------------------------------------

/** The settings file of an environment (null: none yet). */
const settingsFile = (env) => join(env.MDEDIT_SETTINGS_DIR, "mdedit-settings.json");
const stored = (env) => (existsSync(settingsFile(env)) ? JSON.parse(readFileSync(settingsFile(env), "utf8")) : null);

/** An environment whose settings file holds `settings` before the start (null: no file). */
function envWith(work, name, settings) {
  const env = freshEnv(work, name);
  if (settings) {
    mkdirSync(env.MDEDIT_SETTINGS_DIR, { recursive: true });
    writeFileSync(settingsFile(env), JSON.stringify({ version: 1, ...settings }));
  }
  return env;
}

/** Starts the app on a made-up file; `width`: an emulated window width (nothing of the real window changes). */
async function start(work, name, text, { settings = null, env = null, args = [], width = 1000, height = 760, scale = 1 } = {}) {
  const path = join(work, name);
  writeFileSync(path, text);
  env ??= envWith(work, name.replace(/\W/g, "-"), settings);
  const app = await App.launch(path, { env, args });
  await app.ready();
  const cdp = await Cdp.attach(app);
  await size(app, cdp, width, height, scale);
  return { app, cdp, env, path };
}

async function size(app, cdp, width, height = 760, scale = 1) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
  await waitFor(() => app.eval(`innerWidth === ${width}`));
  await sleep(500);
}

const set = async (app, values) => {
  await app.eval(`window.mdedit.shell.setSettings(${JSON.stringify(values)}).then(() => true)`);
  await sleep(400);
};
const raw = (lineNumbers, wordWrap = true) => ({ raw: { lineNumbers, wordWrap } });

async function finish(results, what, { app, cdp }) {
  try {
    const errors = await app.errors();
    check(results, `${what}: no page errors`, errors.length === 0, JSON.stringify(errors));
  } finally {
    cdp.close();
    await app.close();
  }
}

/** The View menu's Line Numbers item: opens the menu, reads its check mark, closes it. */
async function menuState(app) {
  await keys(app, ["+Alt", "v", "-Alt"]);
  const v = await app.eval(`document.querySelector('.menu [data-command="view.lineNumbers"]')?.getAttribute("aria-checked") ?? null`);
  await keys(app, ["Escape"], 150);
  await keys(app, ["Escape"], 150);
  return v;
}

const WORDS = "made-up words about a garden go on and on, ";
// Without a line break at the end: whether the empty rest after it is "a line of the file" V-2 leaves open.
const SHORT = ["Garden notes", "Water the roses", `Long: ${WORDS.repeat(9)}end.`, "", "Plant the beans", "Rake the leaves"].join("\n");
const LONG = Array.from({ length: 300 }, (_, i) => `Entry ${"abcdefghij"[i % 10]} about the garden`).join("\n");

// ---- sections ------------------------------------------------------------------------------------------------

/** Default on; what the settings file holds wins; a missing value means on. */
export async function defaults(work, log, evidence) {
  live = log;
  const results = [];
  for (const [id, what, settings, on] of [
    ["fresh", "nothing stored", null, true],
    ["wraponly", "only the word wrap stored (off)", { raw: { wordWrap: false } }, true],
    ["false", "a stored false", { raw: { lineNumbers: false, wordWrap: true } }, false],
    ["true", "a stored true", { raw: { lineNumbers: true, wordWrap: true } }, true],
  ]) {
    const s = await start(work, `default-${id}.txt`, SHORT, { settings });
    try {
      const v = await look(s.app, { save: evidence && join(evidence, `default-${id}.png`) });
      const faults = on ? numberFaults(v, { line: false }) : [];
      check(results, `${what}: the line numbers are ${on ? "on" : "off"}`, on ? !faults.length : !v.numbers.length, `${faults.join("; ")} (${v.numbers.length} numbers shown)`);
      check(results, `${what}: the line is painted`, v.line, where(v));
      const mark = await menuState(s.app);
      check(results, `${what}: View > Line Numbers is ${on ? "checked" : "not checked"}`, mark === String(on), mark);
      if (id === "wraponly") check(results, `${what}: the word wrap stays off`, !v.wrap);
      const file = stored(s.env);
      const kept = settings?.raw?.lineNumbers;
      check(results, `${what}: the settings file is left as it was about line numbers (${kept ?? "nothing"})`, file?.raw?.lineNumbers === kept, JSON.stringify(file?.raw ?? null));
    } finally {
      await finish(results, what, s);
    }
  }
  return results;
}

/** View > Line Numbers and Settings switch the numbers; the line stays; the choice is kept for the next start. */
export async function switching(work, log, evidence) {
  live = log;
  const results = [];
  let s = await start(work, "switch.txt", SHORT, { settings: raw(true) });
  const env = s.env;
  const seen = [];
  const state = async (what, on, picture = null) => {
    const v = await look(s.app, { save: evidence && picture && join(evidence, picture) });
    const faults = on ? numberFaults(v, { line: false }) : v.numbers.length ? ["numbers still shown"] : [];
    if (!on && strayInk(v).n) faults.push(`something is painted left of the text: ${JSON.stringify(strayInk(v))}`);
    check(results, `${what}: the numbers are ${on ? "shown" : "gone"}`, !faults.length, faults.join("; "));
    const lf = lineFaults(v);
    check(results, `${what}: the line is there, at the text, over the full height`, !lf.length, `${lf.join("; ")}: ${where(v)}`);
    seen.push({ what, gap: gapOf(v) });
    const file = stored(env);
    check(results, `${what}: the choice is in the settings file`, file?.raw?.lineNumbers === on, JSON.stringify(file?.raw ?? null));
  };
  const viaView = () => keys(s.app, ["+Alt", "v", "-Alt", "n"], 600);
  const viaSettings = async () => {
    await keys(s.app, ["+Alt", "f", "-Alt", "g"], 500);
    await keys(s.app, ["+Alt", "n", "-Alt"]);
    await keys(s.app, ["Enter"], 700);
  };
  try {
    await state("numbers on", true, "switch-on.png");
    await viaView();
    await state("View > Line Numbers, first time", false, "switch-off.png");
    await viaView();
    await state("View > Line Numbers, second time", true);
    await viaSettings();
    await state("Settings, switched off", false);
  } finally {
    await finish(results, "switching", s);
  }
  s = await start(work, "switch.txt", SHORT, { env });
  try {
    await state("the next start after switching off", false);
    await viaSettings();
    await state("Settings, switched on", true);
    const gaps = seen.map((x) => x.gap);
    check(results, "the line stays: the same distance from the text in every state", gaps.every((g) => g !== null && Math.abs(g - gaps[0]) <= SAME_GAP), JSON.stringify(seen));
  } finally {
    await finish(results, "the next start", s);
  }
  return results;
}

/** The line is at the text at every window width, with and without word wrap and numbers. */
export async function widths(work, log, evidence) {
  live = log;
  const results = [];
  const s = await start(work, "widths.txt", SHORT, { settings: raw(true) });
  const gaps = [];
  try {
    for (const width of [700, 1280, 2560]) {
      await size(s.app, s.cdp, width);
      for (const wrap of [true, false])
        for (const on of [true, false]) {
          await set(s.app, raw(on, wrap));
          const what = `${width} px, word wrap ${wrap ? "on" : "off"}, numbers ${on ? "on" : "off"}`;
          const v = await look(s.app, { save: evidence && join(evidence, `width-${width}-${wrap ? "wrap" : "nowrap"}-${on ? "on" : "off"}.png`) });
          if (v.img.w !== width) throw new Error(`the screenshot is ${v.img.w} px wide, not ${width}`);
          const faults = [...lineFaults(v), ...(on ? numberFaults(v) : v.numbers.length ? ["numbers shown"] : [])];
          check(results, `${what}: the line is at the text over the pane's full height${on ? ", the numbers next to it on its left" : ""}`, !faults.length, `${faults.join("; ")}: ${where(v)}`);
          gaps.push({ what, gap: gapOf(v) });
        }
    }
    check(results, "the line is equally far from the text at every width", gaps.every((g) => g.gap !== null && Math.abs(g.gap - gaps[0].gap) <= SAME_GAP), JSON.stringify(gaps));
  } finally {
    await finish(results, "widths", s);
  }
  return results;
}

/** The line runs over the pane's full height: below a short document, and in a long one wherever it is scrolled. */
export async function fullHeight(work, log, evidence) {
  live = log;
  const results = [];
  for (const [name, text] of [["one-line.txt", "Only one line"], ["long.txt", LONG]]) {
    const s = await start(work, name, text, { settings: raw(true) });
    try {
      for (const on of [true, false]) {
        await set(s.app, raw(on));
        for (const at of name === "long.txt" ? [0, 0.5, 1] : [0]) {
          await s.app.call((f) => ((window.mdedit.cmView.scrollDOM.scrollTop = f * window.mdedit.cmView.scrollDOM.scrollHeight), true), at);
          await sleep(500);
          const v = await look(s.app, { save: evidence && join(evidence, `height-${name}-${on ? "on" : "off"}-${at}.png`) });
          const place = name === "long.txt" ? `a long document at ${at * 100} %` : "a document of one line";
          const lf = lineFaults(v);
          check(results, `${place}, numbers ${on ? "on" : "off"}: the line runs from the pane's top to its bottom`, !lf.length, `${lf.join("; ")}: ${where(v)}`);
          if (on) {
            const nf = numberFaults(v, { line: false });
            check(results, `${place}: every visible line has its own number (${v.numbers[0]?.text} to ${v.numbers.at(-1)?.text})`, !nf.length, nf.join("; "));
          }
        }
      }
    } finally {
      await finish(results, name, s);
    }
  }
  return results;
}

/** In the page: the system colours, as computed colours. */
function systemColours() {
  const probe = document.createElement("div");
  document.body.append(probe);
  const out = {};
  for (const c of ["Canvas", "CanvasText", "GrayText", "ButtonText", "ButtonBorder", "ButtonFace", "LinkText", "VisitedText", "ActiveText", "Highlight", "HighlightText", "Field", "FieldText", "Mark", "MarkText"]) {
    probe.style.color = c;
    out[c] = getComputedStyle(probe).color;
  }
  probe.remove();
  return out;
}

/** The painted colour and background of each shown number. Three device pixels per CSS px, so that a digit's strokes reach their full colour. */
const numberColours = (v) =>
  v.numbers.map((n) => {
    const row = { left: Math.max(v.pane.left, n.left - 3), right: n.right, top: n.top, bottom: n.bottom };
    const bg = commonColour(v.img, v.k, row);
    return { text: n.text, bg, colour: ink(v.img, v.k, { ...n }, bg).colour };
  });

/**
 * BUG-018: the painted colour of the raw view's caret, and its contrast with the background. The caret
 * stands on the empty line 4, with nothing but the edge line near it. It blinks, so its animation is held for the picture.
 * It is shown only while the page has the focus, so the focus is emulated: another window in front changes nothing.
 */
async function caretColour({ app, cdp }, save) {
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.eval(`(() => { const e = window.mdedit.cmView; e.focus(); e.dispatch({ selection: { anchor: e.state.doc.line(4).from } }); e.dom.querySelector(".cm-cursorLayer").style.animation = "none"; return true; })()`);
  await sleep(300);
  const r = await waitFor(() => app.eval(`(() => { const b = window.mdedit.cmView.dom.querySelector(".cm-cursor-primary")?.getBoundingClientRect(); return b?.height ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom } : null; })()`));
  const v = await look(app, { save });
  await app.eval(`(window.mdedit.cmView.dom.querySelector(".cm-cursorLayer").style.animation = "", true)`);
  if (!r) return { colour: null, contrast: 0, bg: v.bg, missing: true };
  const colour = ink(v.img, v.k, { left: r.left - 1, right: r.right + 1, top: r.top + 2, bottom: r.bottom - 2 }, v.bg).colour;
  return { colour, contrast: colour ? contrastOf(colour, v.bg) : 0, bg: v.bg };
}
const caretText = (c) => `${c.missing ? "the caret is not shown at all; " : ""}${rgb(c.colour)} on ${rgb(c.bg)}, contrast ${c.contrast}`;

/** Line and numbers in one grey, light and dark; system colours in (emulated) contrast themes; the caret's line not highlighted. */
export async function colours(work, log, evidence) {
  live = log;
  const results = [];
  const s = await start(work, "colours.txt", SHORT, { settings: { theme: "light", ...raw(true) }, width: 800, height: 560, scale: 3 });
  const seen = {};
  try {
    for (const theme of ["light", "dark"]) {
      await set(s.app, { theme });
      const v = await look(s.app, { save: evidence && join(evidence, `colours-${theme}.png`) });
      const text = parseRgb(await s.app.eval("getComputedStyle(window.mdedit.cmView.contentDOM).color"));
      const nums = numberColours(v);
      const c = v.line?.colour;
      seen[theme] = { colour: c, weight: c && contrastOf(c, v.bg) };
      check(results, `${theme}: the line is painted`, c, where(v));
      check(results, `${theme}: every number has the line's colour (${rgb(c)})`, c && nums.length >= 5 && nums.every((n) => n.colour && far(n.colour, c) <= SAME_COLOUR), JSON.stringify({ line: rgb(c), numbers: nums.map((n) => [n.text, rgb(n.colour)]) }));
      // "Grey": the channels are close together (GitHub's greys have a blue tint). "Light" (dark in the
      // dark theme): it stands out from the background less than half as much as the text, but can be seen.
      check(results, `${theme}: that colour is a grey, much weaker than the text (contrast ${seen[theme].weight} against ${contrastOf(text, v.bg)})`, c && Math.max(...c) - Math.min(...c) <= 40 && seen[theme].weight >= 1.2 && seen[theme].weight < contrastOf(text, v.bg) / 2, `${rgb(c)} on ${rgb(v.bg)}, text ${rgb(text)}`);
    }
    // BUG-018: 3 is the usual least contrast of a mark that is not text (WCAG 1.4.11).
    for (const theme of ["light", "dark"]) {
      await set(s.app, { theme });
      const c = await caretColour(s, evidence && join(evidence, `caret-colour-${theme}.png`));
      check(results, `${theme}: the caret can be seen (contrast at least 3)`, c.contrast >= 3, caretText(c));
    }
    const [l, d] = [seen.light, seen.dark];
    // "Of the same weight": about the same contrast with the background, within a factor of two.
    check(results, "the dark theme's grey is another, darker one, of about the same weight", l.colour && d.colour && contrastOf(d.colour, [0, 0, 0]) < contrastOf(l.colour, [0, 0, 0]) && Math.max(l.weight, d.weight) / Math.min(l.weight, d.weight) <= 2, JSON.stringify(seen));

    // The caret's line: its number looks like the others, wherever the caret is.
    for (const theme of ["light", "dark"]) {
      await set(s.app, { theme });
      for (const n of [1, 5]) {
        await s.app.call((line) => { const e = window.mdedit.cmView; e.focus(); e.dispatch({ selection: { anchor: e.state.doc.line(line).from } }); return true; }, n);
        await sleep(300);
        const v = await look(s.app, { save: evidence && join(evidence, `caret-${theme}-${n}.png`) });
        const nums = numberColours(v);
        const odd = nums.filter((x) => !x.colour || far(x.colour, nums.at(-1).colour) > SAME_COLOUR || far(x.bg, nums.at(-1).bg) > 4);
        check(results, `${theme}, caret on line ${n}: its number has the same colour and background as the others`, nums.length >= 5 && !odd.length, JSON.stringify(nums.map((x) => [x.text, rgb(x.colour), rgb(x.bg)])));
      }
    }

    await set(s.app, { theme: "light" });
    for (const scheme of ["dark", "light"]) {
      await s.cdp.media([{ name: "forced-colors", value: "active" }, { name: "prefers-color-scheme", value: scheme }]);
      await sleep(500);
      const sys = await s.app.call(systemColours);
      const v = await look(s.app, { save: evidence && join(evidence, `forced-${scheme}.png`) });
      const is = (c) => c && far(c, v.bg) > 60 && Object.values(sys).some((x) => far(parseRgb(x), c) <= SAME_COLOUR);
      check(results, `forced colours (emulated, ${scheme}): the line is painted in a system colour other than the background`, is(v.line?.colour), `${where(v)}; background ${rgb(v.bg)}; ${JSON.stringify(sys)}`);
      const nums = numberColours(v);
      check(results, `forced colours (emulated, ${scheme}): the numbers are painted in a system colour other than the background`, nums.length >= 5 && nums.every((n) => is(n.colour)), JSON.stringify(nums.map((n) => [n.text, rgb(n.colour)])));
      const caret = await caretColour(s);
      check(results, `forced colours (emulated, ${scheme}): the caret can be seen (contrast at least 3)`, caret.contrast >= 3, caretText(caret));
      const nf = numberFaults(v);
      check(results, `forced colours (emulated, ${scheme}): every line has its number`, !nf.length, nf.join("; "));
    }
    await s.cdp.media([]);
  } finally {
    await finish(results, "colours", s);
  }
  return results;
}

/** A wrapped line has one number, on its first row; nothing else is drawn beside its other rows. */
export async function wrapped(work, log, evidence) {
  live = log;
  const results = [];
  let s = await start(work, "wrapped.txt", SHORT, { settings: raw(true), width: 700 });
  try {
    const v = await look(s.app, { save: evidence && join(evidence, "wrapped.png") });
    const long = v.lines.find((l) => l.number === 3);
    check(results, `the made-up long line wraps (${long?.rows} rows)`, long?.rows >= 4);
    const nf = numberFaults(v, { line: false });
    check(results, "one number per line of the file (an empty one too), on the line's first row", !nf.length && v.numbers.map((n) => n.text).join() === "1,2,3,4,5,6", `${nf.join("; ")} ${v.numbers.map((n) => n.text)}`);
    const rest = ink(v.img, v.k, { left: v.pane.left, right: v.line ? v.line.left - 1 : v.textLeft - 3, top: long.bottom + 2, bottom: long.boxBottom - 1 }, v.bg);
    check(results, "beside the wrapped line's other rows nothing is painted left of the line", rest.n === 0, JSON.stringify(rest));
  } finally {
    await finish(results, "wrapped", s);
  }
  // Switching the numbers on can make the text narrower, and lines wrap that did not before. (Lines of 60 to
  // 89 letters, so that some do at any likely width of the numbers.) Their numbers must follow.
  s = await start(work, "newly-wrapped.txt", Array.from({ length: 30 }, (_, i) => "beans ".repeat(20).slice(0, 60 + i)).join("\n"), { settings: raw(false), width: 700, height: 1500 });
  try {
    const rows = (v) => v.lines.reduce((n, l) => n + l.rows, 0);
    const before = rows(await look(s.app));
    await set(s.app, raw(true));
    await sleep(1000);
    const v = await look(s.app, { save: evidence && join(evidence, "newly-wrapped.png") });
    const nf = numberFaults(v, { line: false });
    check(results, `numbers switched on, the text now takes ${rows(v)} rows instead of ${before}: every number is on its line's first row`, !nf.length, nf.join("; "));
  } finally {
    await finish(results, "newly wrapped", s);
  }
  return results;
}

/**
 * A long line scrolled sideways. V-2 does not say whether line and numbers stay in place or move with the
 * text; both are accepted. In either case the numbers look as before, and no text is left of the line.
 */
export async function sideways(work, log, evidence) {
  live = log;
  const results = [];
  const text = ["Garden notes", `Long: ${WORDS.repeat(18)}end.`, "Plant the beans", `Longer: ${"MWMW ".repeat(150)}end.`, "Rake the leaves"].join("\n");
  const s = await start(work, "sideways.txt", text, { settings: raw(true, false) });
  try {
    for (const width of [700, 1280, 2560]) {
      await size(s.app, s.cdp, width);
      await s.app.eval("((window.mdedit.cmView.scrollDOM.scrollLeft = 0), true)");
      await sleep(300);
      const a = await look(s.app);
      for (const by of [37, 300, 1100]) {
        await s.app.call((x) => ((window.mdedit.cmView.scrollDOM.scrollLeft = x), true), by);
        await sleep(400);
        const b = await look(s.app, { limit: a.textLeft, save: evidence && join(evidence, `sideways-${width}-${by}.png`) });
        const what = `${width} px, scrolled ${by} px sideways`;
        if (b.scrollLeft !== by) throw new Error(`${what}: scrolled ${b.scrollLeft}`);
        const seen = b.numbers.filter((n) => n.left >= b.pane.left);
        const through = seen.filter((n) => { const m = a.numbers.find((x) => x.text === n.text); return !m || differences(a.img, m, b.img, n, a.k) > 0; });
        check(results, `${what}: no text shows through the numbers (${seen.length} in view)`, a.numbers.length === 5 && !through.length, JSON.stringify(through));
        const gone = !b.line && !seen.length;
        const left = b.line && ink(b.img, b.k, { ...b.pane, right: b.line.left - 0.5 }, b.bg, b.numbers);
        const lf = b.line && (b.line.cover < 0.97 ? ["not the full height"] : []);
        check(results, `${what}: the line is there and no text is painted left of it`, a.line && (gone || (b.line && !lf.length && left.n === 0)), a.line ? `${JSON.stringify(left)} ${lf}: ${where(b)}` : `before scrolling: ${where(a)}`);
      }
    }
  } finally {
    await finish(results, "sideways", s);
  }
  return results;
}

/** The numbers are not part of the text: not selected, copied or found, not read out line by line. */
export async function notText(work, log, evidence) {
  live = log;
  const results = [];
  // No digit in the text: every digit that turns up comes from the line numbers.
  const s = await start(work, "nottext.txt", SHORT, { settings: raw(true) });
  const { app } = s;
  try {
    // The caret starts where Ctrl+A leaves the selection's head, so only the selection changes the picture.
    await app.eval("(() => { const v = window.mdedit.cmView; v.focus(); v.dispatch({ selection: { anchor: v.state.doc.length } }); return true; })()");
    await sleep(300);
    const a = await look(app);
    await keys(app, ["+Control", "a", "-Control"], 400);
    const b = await look(app, { save: evidence && join(evidence, "selected-all.png") });
    // A copy event with a clipboard of its own: the system clipboard is not used.
    const copy = await app.eval(`(() => { const v = window.mdedit.cmView; const dt = new DataTransfer(); v.contentDOM.dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true })); return { text: dt.getData("text/plain"), html: dt.getData("text/html"), page: String(getSelection()) }; })()`);
    check(results, "Ctrl+A, copy: the copied text is the file's text, without line numbers", copy.text.replace(/\r\n/g, "\n") === SHORT && !/\d/.test(copy.html.replace(/<[^>]*>/g, "")), JSON.stringify(copy).slice(0, 300));
    check(results, "Ctrl+A: the page's own selection holds no line number", copy.page.includes("Garden notes") && !/\d/.test(copy.page), JSON.stringify(copy.page.slice(0, 200)));
    const strip = { ...a.pane, right: (a.line?.left ?? a.textLeft - 3) };
    const right = { ...a.pane, left: a.textLeft };
    check(results, "Ctrl+A: the selection is painted over the text and not over the numbers", a.numbers.length === 6 && differences(a.img, right, b.img, right, a.k) > 500 && differences(a.img, strip, b.img, strip, a.k) === 0, `${differences(a.img, right, b.img, right, a.k)} px changed in the text, ${differences(a.img, strip, b.img, strip, a.k)} left of it`);
    // A drag from the text to over the numbers.
    const [from, to] = [a.lines.find((l) => l.number === 5), a.numbers.find((n) => n.text === "2")];
    await app.browser.performActions([{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [
      { type: "pointerMove", origin: "viewport", x: Math.round(from.left + 60), y: Math.round((from.top + from.bottom) / 2), duration: 0 },
      { type: "pointerDown", button: 0 },
      { type: "pointerMove", origin: "viewport", x: Math.round((to.left + to.right) / 2), y: Math.round((to.top + to.bottom) / 2), duration: 200 },
      { type: "pointerUp", button: 0 },
    ] }]);
    await app.browser.releaseActions();
    await sleep(200);
    const drag = await app.eval("({ page: String(getSelection()), own: (() => { const v = window.mdedit.cmView; const m = v.state.selection.main; return v.state.sliceDoc(m.from, m.to); })() })");
    check(results, "a drag from the text to over the numbers selects text only", drag.own.includes("Water the roses") && !/\d/.test(drag.page), JSON.stringify(drag).slice(0, 300));
    await keys(app, ["+Control", "f", "-Control"], 400);
    const count = async (q) => {
      await app.call((x) => { const i = document.querySelector(".findbar input"); i.value = x; i.dispatchEvent(new Event("input")); return true; }, q);
      await sleep(400);
      return app.eval(`document.querySelector(".find-count")?.textContent ?? ""`);
    };
    const [word, digit] = [await count("the"), await count("3")];
    check(results, `Find: a line number is not found ("the": ${word}; "3": ${digit})`, /of [1-9]/.test(word) && !/of [1-9]/.test(digit), `${word} / ${digit}`);
    await keys(app, ["Escape"]);
    const { nodes } = await s.cdp.send("Accessibility.getFullAXTree", {});
    const names = nodes.filter((n) => !n.ignored).map((n) => String(n.name?.value ?? "").trim());
    check(results, "a screen reader is given the text and none of the line numbers", names.some((n) => n.includes("Water the roses")) && !["1", "2", "3", "4", "5", "6"].some((d) => names.includes(d)), JSON.stringify(names.filter((n) => /^\d+$/.test(n))));
    check(results, "the document is unchanged and not dirty", (await app.eval("window.mdedit.cmView.state.doc.toString()")) === SHORT && !(await app.eval("window.mdedit.controller.dirty")));
  } finally {
    await finish(results, "not text", s);
  }
  return results;
}

/** The formatted view has neither numbers nor line, before and after a visit to the raw view. */
export async function formatted(work, log, evidence) {
  live = log;
  const results = [];
  const s = await start(work, "formatted.md", ["# Garden notes", "", "Water the roses.", "", "Plant the beans.", ""].join("\n"), { settings: raw(true) });
  const neither = async (what) => {
    const g = await s.app.eval(`(() => { const h = document.querySelector(".pm-host"); const p = h.getBoundingClientRect(); const n = document.createTreeWalker(document.querySelector(".ProseMirror"), NodeFilter.SHOW_TEXT).nextNode(); const r = document.createRange(); r.selectNodeContents(n); return { pm: window.mdedit.controller.active === "pm", width: innerWidth, pane: { left: p.left, right: p.left + h.clientWidth, top: p.top, bottom: p.top + h.clientHeight }, text: r.getClientRects()[0].left, numbers: [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().height > 0).length }; })()`);
    const png = await s.app.screenshot();
    if (evidence) writeFileSync(join(evidence, `formatted-${what.replace(/\W+/g, "-")}.png`), png);
    const img = decodePng(png);
    const k = img.w / g.width;
    const bg = commonColour(img, k, { ...g.pane, left: (g.pane.left + g.pane.right) / 2 });
    const left = ink(img, k, { ...g.pane, right: g.text - 3 }, bg);
    check(results, `formatted view, ${what}: no numbers, no line, nothing painted left of the text`, g.pm && g.numbers === 0 && left.n === 0, JSON.stringify({ ...g, left }));
  };
  try {
    for (const width of [700, 1280]) {
      await size(s.app, s.cdp, width);
      await neither(`${width} px`);
    }
    await s.app.toggle();
    await sleep(300);
    const v = await look(s.app);
    const [nf, lf] = [numberFaults(v, { line: false }), lineFaults(v)];
    check(results, "Ctrl+/: the raw view of the same file has its numbers", !nf.length, nf.join("; "));
    check(results, "Ctrl+/: the raw view of the same file has its line", !lf.length, `${lf.join("; ")}: ${where(v)}`);
    await s.app.toggle();
    await neither("back from the raw view");
  } finally {
    await finish(results, "formatted", s);
  }
  return results;
}
