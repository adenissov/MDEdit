// Origin: the checks of CR-011 (V-2 v0.16) that the M19 test author wrote from the requirement and withheld from
// the coder. The M19 reviewer ran them first (107 of 107), then copied them here unchanged below this header.
// WITHHELD end-to-end checks of CR-011 (V-2 v0.16), milestone M19: not shown to the coder; the reviewer runs
// them and commits them. Complete in itself: the measuring functions are a frozen copy, so a change of
// changes16.mjs does not change these checks.
//   node m19-withheld/withheld16.mjs [--evidence <dir>] [--only zoom,edits,big,empty,fresh,order,panes,sideways,select,themes]
// or copied to mdedit/e2e/ and run there (node e2e/withheld16.mjs). It needs the e2e build (node e2e/build.mjs).
// Exit code 0 when every check passes.
// Tolerances, all assumptions (V-2 gives no figures):
const MAX_LINE = 4; // CSS px: wider than this is a band, not a line
const MIN_RUN = 60; // CSS px
const MAX_GAP = 40; // CSS px: line to text, and numbers to line (about five characters)
const SAME_GAP = 1.5; // CSS px
const END = 2; // CSS px the line may miss at the pane's top and bottom edges
const SAME_COLOUR = 8; // per channel

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

// The harness: beside this file, or in mdedit/e2e next to its folder.
const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = [HERE, join(HERE, "..", "mdedit", "e2e")].find((d) => existsSync(join(d, "app.mjs")));
if (!E2E) throw new Error("run this from m19-withheld/ or from mdedit/e2e/");
const load = (f) => import(pathToFileURL(join(E2E, f)).href);
const { App, removeDir, sleep } = await load("app.mjs");
const { Cdp } = await load("cdp.mjs");
const { freshEnv } = await load("files.mjs");

const KEY = { Home: "\uE011", Alt: "\uE00A", Control: "\uE009", Shift: "\uE008", Escape: "\uE00C", Enter: "\uE007", End: "\uE010", Down: "\uE015" };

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
  if (gapOf(s) < 0 || gapOf(s) > MAX_GAP) out.push(`${gapOf(s)} px from the text`);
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

// ---- withheld checks -------------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const shot = (name) => evidence && join(evidence, `${name}.png`);
const log = (s) => console.log(s);
live = log;

/** The line, and the numbers (`on`), all in one check. */
function whole(results, what, v, on) {
  const lf = lineFaults(v);
  check(results, `${what}: the line at the text, over the full height`, !lf.length, `${lf.join("; ")}: ${where(v)}`);
  const nf = on ? numberFaults(v) : v.numbers.length ? ["numbers shown"] : [];
  check(results, `${what}: ${on ? `every line's number, left of the line (${v.numbers[0]?.text}-${v.numbers.at(-1)?.text})` : "no numbers"}`, !nf.length, nf.join("; "));
}

const JSON_DOC = `{\n  "garden": "made up",\n  "beds": [\n${Array.from({ length: 14 }, (_, i) => `    { "bed": ${i + 1}, "plant": "${["leek", "kale", "chard"][i % 3]}", "note": "${"sown by hand in a made-up week ".repeat(i % 4 === 1 ? 7 : 1)}" }`).join(",\n")}\n  ]\n}`;
const PY = ["def water(bed):", "\tfor plant in bed:", "\t\tplant.drink()", "", "class Shed:", "\tpass", "", "shed = Shed()"].join("\r\n");

/** App zoom, screen scale and other widths, on a JSON file with wrapped lines. */
async function zoom(work) {
  const results = [];
  const s = await start(work, "beds.json", JSON_DOC, { settings: raw(false) });
  try {
    for (const [width, z, scale] of [[1500, 1, 1.25], [560, 1, 1.5], [1920, 1, 2], [1100, 0.5, 1], [1100, 1.5, 1], [1920, 2.5, 1]]) {
      await size(s.app, s.cdp, width, 820, scale);
      await set(s.app, { zoom: z });
      for (const on of [true, false]) {
        await set(s.app, raw(on));
        const v = await look(s.app, { save: shot(`zoom-${width}-${z}-${scale}-${on}`) });
        const row = (v.lines[0].boxBottom - v.lines[0].boxTop) / v.lines[0].rows;
        whole(results, `${width} px, zoom ${z * 100} %, screen scale ${scale} (rows of ${r1(row)} px)`, v, on);
      }
    }
  } finally {
    await finish(results, "zoom", s);
  }
  return results;
}

/** Edits: from 8 lines to 10 and more (the numbers get wider), a paste-like insert at the top, undo. A Python file with tabs and CRLF. */
async function edits(work) {
  const results = [];
  const s = await start(work, "shed.py", PY, { settings: raw(true), width: 1366 });
  const shown = async (what, n) => {
    const v = await look(s.app, { save: shot(`edits-${n}`) });
    whole(results, what, v, true);
    check(results, `${what}: the numbers are 1 to ${n}`, v.numbers.map((x) => x.text).join() === Array.from({ length: n }, (_, i) => i + 1).join(), v.numbers.map((x) => x.text).join());
    return v;
  };
  try {
    await shown("8 lines", 8);
    await s.app.eval("(() => { const v = window.mdedit.cmView; v.focus(); v.dispatch({ selection: { anchor: v.state.doc.length } }); return true; })()");
    await s.app.type("\nrake\nhoe\nspade");
    await sleep(400);
    await shown("three lines typed at the end", 11);
    await s.app.eval(`(() => { const v = window.mdedit.cmView; v.dispatch({ changes: { from: 0, insert: "import soil\\nimport rain\\n" }, userEvent: "input.paste" }); return true; })()`);
    await sleep(400);
    await shown("two lines put in at the top", 13);
    for (let i = 0; i < 12 && (await s.app.eval("window.mdedit.cmView.state.doc.lines")) > 8; i++) await keys(s.app, ["+Control", "z", "-Control"], 200);
    await shown("all undone", 8);
  } finally {
    await finish(results, "edits", s);
  }
  return results;
}

/** Four-digit numbers; the end of the document reached by keyboard. */
async function big(work) {
  const results = [];
  const s = await start(work, "harvest.yaml", Array.from({ length: 1234 }, (_, i) => `row${i}: ${i % 50 === 7 ? "a longer made-up remark ".repeat(12) : "beans"}`).join("\n"), { settings: raw(true), width: 1180 });
  try {
    whole(results, "1,234 lines, top", await look(s.app), true);
    await s.app.eval("(window.mdedit.cmView.focus(), true)");
    await keys(s.app, ["+Control", "End", "-Control"], 900);
    const v = await look(s.app, { save: shot("big-end") });
    whole(results, "1,234 lines, Ctrl+End", v, true);
    check(results, "the last number shown is 1234", v.numbers.at(-1)?.text === "1234", v.numbers.at(-1)?.text);
    await s.app.eval("((window.mdedit.cmView.scrollDOM.scrollTop -= 7777), true)");
    await sleep(600);
    whole(results, "1,234 lines, scrolled back", await look(s.app), true);
    await set(s.app, raw(false));
    whole(results, "1,234 lines, numbers off while scrolled", await look(s.app), false);
  } finally {
    await finish(results, "big", s);
  }
  return results;
}

/** An empty file: the line shows where text will start. (Whether it has a number V-2 leaves open.) */
async function empty(work) {
  const results = [];
  const s = await start(work, "nothing.sql", "", { settings: raw(true), width: 1440 });
  try {
    for (const on of [true, false]) {
      await set(s.app, raw(on));
      const at = await s.app.eval("window.mdedit.cmView.coordsAtPos(0).left");
      const v = await look(s.app, { limit: at - 1, save: shot(`empty-${on}`) });
      v.textLeft = at;
      const lf = lineFaults(v);
      check(results, `an empty file, numbers ${on ? "on" : "off"}: the line is where text will start, over the full height`, !lf.length, `${lf.join("; ")}: ${where(v)}`);
    }
  } finally {
    await finish(results, "empty", s);
  }
  return results;
}

/** Default on in a Markdown file opened raw, and with other settings stored. The other sections set the numbers themselves. */
async function fresh(work) {
  const results = [];
  for (const [what, name, settings, args] of [
    ["--raw, nothing stored", "tools.md", null, ["--raw"]],
    ["only theme and zoom stored", "tools.json", { theme: "dark", zoom: 1.1 }, []],
  ]) {
    const s = await start(work, name, "[\n  \"rake\",\n  \"hoe\"\n]", { settings, args, width: 1240 });
    try {
      whole(results, what, await look(s.app), true);
    } finally {
      await finish(results, what, s);
    }
  }
  return results;
}

/** Another order: Settings first, then the word wrap, the theme, the formatted view and back, a new start. */
async function order(work) {
  const results = [];
  const text = ["## Tool list", "", "* rake", "* hoe", "", `A remark: ${"the shed is made up as well, ".repeat(10)}done.`].join("\n");
  let s = await start(work, "tools.markdown", text, { settings: raw(true), args: ["--raw"], width: 1600 });
  const env = s.env;
  try {
    const first = await look(s.app);
    whole(results, "--raw, numbers on", first, true);
    await keys(s.app, ["+Alt", "f", "-Alt", "g"], 500);
    await keys(s.app, ["+Alt", "n", "-Alt"]);
    await keys(s.app, ["Enter"], 700);
    whole(results, "Settings: line numbers switched off", await look(s.app), false);
    await keys(s.app, ["+Alt", "v", "-Alt", "w"], 600);
    const nowrap = await look(s.app);
    whole(results, "then word wrap off", nowrap, false);
    check(results, "View > Word Wrap leaves the line numbers' setting alone", !nowrap.wrap && stored(env)?.raw?.lineNumbers === false && stored(env)?.raw?.wordWrap === false, JSON.stringify(stored(env)?.raw));
    await set(s.app, { theme: "dark" });
    whole(results, "then the dark theme", await look(s.app), false);
    await s.app.toggle();
    const f = await s.app.eval(`({ pm: window.mdedit.controller.active === "pm", shown: [...document.querySelectorAll(".cm-gutters, .cm-editor")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().height > 0).length })`);
    check(results, "the formatted view shows nothing of the raw view", f.pm && f.shown === 0, JSON.stringify(f));
    await s.app.toggle();
    whole(results, "back from the formatted view", await look(s.app), false);
    await keys(s.app, ["+Alt", "v", "-Alt", "n"], 600);
    whole(results, "View > Line Numbers: on again", await look(s.app, { save: shot("order-dark-on") }), true);
  } finally {
    await finish(results, "order", s);
  }
  s = await start(work, "tools.markdown", text, { args: ["--raw"], env, width: 1600 });
  try {
    const v = await look(s.app);
    whole(results, "the next start: numbers on, word wrap off", v, true);
    check(results, "the next start: the word wrap is still off", !v.wrap);
  } finally {
    await finish(results, "order, next start", s);
  }
  return results;
}

/** The pane changes its height: a low and a high window, toolbar and status bar hidden, the find bar open. */
async function panes(work) {
  const results = [];
  const s = await start(work, "plants.xml", '<?xml version="1.0"?>\n<garden>\n  <plant>Leek</plant>\n</garden>', { settings: raw(true), width: 1050, height: 380 });
  try {
    whole(results, "a window 380 px high", await look(s.app), true);
    await size(s.app, s.cdp, 1050, 1300);
    whole(results, "made 1300 px high", await look(s.app), true);
    await set(s.app, { showToolbar: false, showStatusBar: false });
    whole(results, "toolbar and status bar hidden", await look(s.app), true);
    await set(s.app, raw(false));
    await keys(s.app, ["+Control", "f", "-Control"], 500);
    whole(results, "the find bar open, numbers off", await look(s.app, { save: shot("panes-find") }), false);
  } finally {
    await finish(results, "panes", s);
  }
  return results;
}

/** Scrolled sideways by keyboard (End) and with the numbers off. */
async function sidewaysMore(work) {
  const results = [];
  const s = await start(work, "long.js", `const a = 1;\nconst remark = "${"beans and leeks and kale ".repeat(40)}";\nwater(a);`, { settings: raw(true, false), width: 1700 });
  try {
    for (const width of [1700, 820])
      for (const on of [true, false]) {
        await size(s.app, s.cdp, width);
        await set(s.app, raw(on, false));
        await s.app.eval("(() => { const v = window.mdedit.cmView; v.focus(); v.dispatch({ selection: { anchor: v.state.doc.line(2).from }, scrollIntoView: true }); v.scrollDOM.scrollLeft = 0; return true; })()");
        await sleep(300);
        const a = await look(s.app);
        await keys(s.app, ["End"], 500);
        const b = await look(s.app, { limit: a.textLeft, save: shot(`sideways-${width}-${on}`) });
        const what = `${width} px, End in a long line, numbers ${on ? "on" : "off"}`;
        if (!(b.scrollLeft > 200)) throw new Error(`${what}: scrolled only ${b.scrollLeft}`);
        const seen = b.numbers.filter((n) => n.left >= b.pane.left);
        const gone = !b.line && !seen.length;
        const left = b.line && ink(b.img, b.k, { ...b.pane, right: b.line.left - 0.5 }, b.bg, b.numbers);
        check(results, `${what}: the line is there, no text left of it`, a.line && (gone || (b.line && b.line.cover >= 0.97 && left.n === 0)), `${JSON.stringify(left)}: before ${where(a)}; after ${where(b)}`);
        if (on) check(results, `${what}: the numbers look as before`, a.numbers.length === 3 && seen.every((n) => differences(a.img, a.numbers.find((m) => m.text === n.text), b.img, n, a.k) === 0));
        await keys(s.app, ["+Shift", "Home", "-Shift"], 200);
      }
  } finally {
    await finish(results, "sideways", s);
  }
  return results;
}

/** A part selected by keyboard over wrapped and empty lines, copied; cut and its numbers. No digit in the text. */
async function select(work) {
  const results = [];
  const text = ["fn main() {", `    // ${"a remark without any figure ".repeat(9)}`, "", "    dig();", "}"].join("\n");
  const s = await start(work, "dig.rs", text, { settings: { theme: "dark", ...raw(true) }, width: 760 });
  const copy = (kind) => s.app.call((k) => { const v = window.mdedit.cmView; const dt = new DataTransfer(); v.contentDOM.dispatchEvent(new ClipboardEvent(k, { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData("text/plain").replace(/\r\n/g, "\n"); }, kind);
  try {
    await s.app.eval("(() => { const v = window.mdedit.cmView; v.focus(); v.dispatch({ selection: { anchor: v.state.doc.line(2).from, head: v.state.doc.line(5).from } }); return true; })()");
    await sleep(300);
    const want = text.split("\n").slice(1, 4).join("\n") + "\n";
    const got = await copy("copy");
    check(results, "lines 2 to 4 copied: the file's text only", got === want, JSON.stringify(got));
    const page = await s.app.eval("String(getSelection())");
    check(results, "the page's selection holds no figure", page.includes("dig") && !/\d/.test(page), JSON.stringify(page));
    await copy("cut");
    await sleep(300);
    const v = await look(s.app);
    whole(results, "after cutting them", v, true);
    check(results, "after cutting them: numbers 1 and 2", v.numbers.map((n) => n.text).join() === "1,2", v.numbers.map((n) => n.text).join());
  } finally {
    await finish(results, "select", s);
  }
  return results;
}

/** Colours in another file type, the caret moved by keys, the theme changed back and forth, contrast themes in between. */
async function themes(work) {
  const results = [];
  const s = await start(work, "sieve.py", PY, { settings: { theme: "dark", ...raw(true) }, width: 900, height: 520, scale: 3 });
  try {
    await s.app.eval("(() => { const v = window.mdedit.cmView; v.focus(); v.dispatch({ selection: { anchor: 0 } }); return true; })()");
    await keys(s.app, ["Down", "Down", "Down"], 300);
    const seen = {};
    for (const step of ["dark", "forced", "light", "dark again"]) {
      if (step === "forced") await s.cdp.media([{ name: "forced-colors", value: "active" }, { name: "prefers-color-scheme", value: "light" }]);
      else {
        await s.cdp.media([]);
        await set(s.app, { theme: step.split(" ")[0] });
      }
      await sleep(400);
      const v = await look(s.app, { save: shot(`themes-${step}`) });
      const nums = numberColours(v);
      const c = v.line?.colour;
      seen[step] = rgb(c);
      const list = JSON.stringify({ line: rgb(c), bg: rgb(v.bg), numbers: nums.map((n) => [n.text, rgb(n.colour), rgb(n.bg)]) });
      if (step === "forced") {
        const sys = Object.values(await s.app.call(systemColours)).map(parseRgb);
        check(results, "contrast theme (emulated): line and numbers in system colours", c && nums.length === 8 && [c, ...nums.map((n) => n.colour)].every((x) => far(x, v.bg) > 60 && sys.some((y) => far(x, y) <= SAME_COLOUR)), list);
      } else check(results, `${step}: all numbers in the line's colour, on one background`, c && nums.length === 8 && nums.every((n) => far(n.colour, c) <= SAME_COLOUR && far(n.bg, nums[0].bg) <= 4), list);
      if (step !== "forced") {
        const odd = nums.filter((n) => far(n.colour, nums.at(-1).colour) > SAME_COLOUR || far(n.bg, nums.at(-1).bg) > 4);
        check(results, `${step}: the number of the caret's line (4) is not marked`, nums.length === 8 && !odd.length, list);
      }
    }
    check(results, "the light theme's grey and the dark one's differ, and the dark one comes back", seen.dark !== "none" && seen.dark === seen["dark again"] && seen.light !== seen.dark, JSON.stringify(seen));
  } finally {
    await finish(results, "themes", s);
  }
  return results;
}

const work = mkdtempSync(join(tmpdir(), "mdedit-e2e16w-"));
const all = {};
try {
  for (const [id, run] of Object.entries({ zoom, edits, big, empty, fresh, order, panes, sideways: sidewaysMore, select, themes })) {
    if (only && !only.includes(id)) continue;
    log(id);
    const dir = join(work, id);
    mkdirSync(dir, { recursive: true });
    try {
      all[id] = await run(dir);
    } catch (e) {
      log(`  FAIL ${id} threw: ${e?.stack ?? e}`);
      all[id] = [{ name: `${id} threw`, ok: false }];
    }
  }
} finally {
  await removeDir(work);
}
const results = Object.values(all).flat();
const failures = results.filter((r) => !r.ok).length;
log(failures === 0 ? `all ${results.length} end-to-end checks passed` : `${failures} of ${results.length} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
