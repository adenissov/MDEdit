// End-to-end checks of the change batch M14 (7-changes/CR-009; V-2, V-10 v0.12): the raw view colours
// a file by its language, taken from the file's extension or a clear first line. Made-up files in the
// run's temporary folder only. Input is WebDriver actions (trusted key and pointer events); themes are
// the app's own setting, and Windows contrast themes are emulated through the DevTools protocol.
//   - languages: one made-up file per language: the tokens of each kind carry the language's colour
//     classes and colours, in the light, dark and (emulated) high-contrast themes, with contrast
//     >= 4.5:1; the status bar and the editor's label name the language; spell check only in
//     comments and strings.
//   - markdown: a .md file has Markdown's own colours, code blocks inside it their language's.
//   The colours themselves (VS Code's Light+ and Dark+, CR-016) are checked in ui/src/palette.test.ts.
//   - saveas: Save As to .py changes the colours, back to .md restores them; the bytes on disk are
//     the file's; the formatted view still renders the file as Markdown; an untitled document is Markdown.
//   - firstline: no extension, with a #! line or an <?xml declaration (after a byte order mark).
//   - overlay: select all and Find over coloured text.
//   - large: a code file over its language's limit falls back to plain text (V-10).
//   - codeperf (opt-in): typing latency per language on 500 KB and 2 MB files (F-10).

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App, ROOT, sleep } from "./app.mjs";
import { Cdp } from "./cdp.mjs";
import { freshEnv } from "./files.mjs";
import { installLatency, latencies, typingVerdict } from "./hardening.mjs";

const KEY = { Control: "", Shift: "", Alt: "", Escape: "", Enter: "", F3: "" };

let live = null;

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 900) });
  if (live) live(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${String(detail).slice(0, 900)}`}`);
  return ok;
}

async function keys(app, seq, pause = 200) {
  const actions = seq.flatMap((k) => (k.startsWith("+") && k.length > 1 ? [{ type: "keyDown", value: KEY[k.slice(1)] ?? k.slice(1) }] : k.startsWith("-") && k.length > 1 ? [{ type: "keyUp", value: KEY[k.slice(1)] ?? k.slice(1) }] : [{ type: "keyDown", value: KEY[k] ?? k }, { type: "keyUp", value: KEY[k] ?? k }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

async function waitFor(f, ms = 5000, step = 50) {
  for (let t = 0; t < ms; t += step) {
    const v = await f();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

/** Starts the app on a made-up file `name` with `content` (a string or bytes), written as given. */
async function start(work, name, content, { args = [] } = {}) {
  const path = join(work, name);
  writeFileSync(path, content);
  const app = await App.launch(path, { env: freshEnv(work, name.replace(/\W/g, "-")), args });
  await app.ready();
  await sleep(400);
  return { app, path };
}

const activeView = (app) => app.eval(`window.mdedit.controller.active === "cm" ? "raw" : "formatted"`);
const status = (app) => app.eval(`({ language: (() => { const e = document.querySelector(".status .language"); return e && !e.hidden ? (e.querySelector(".name")?.textContent ?? e.textContent) : null; })(), languageName: document.querySelector(".status .language")?.textContent ?? null, languageShown: (() => { const e = document.querySelector(".status .language"); return !!e && getComputedStyle(e).display !== "none"; })(), mode: document.querySelector(".status .mode")?.textContent ?? "", label: document.querySelector(".cm-content")?.getAttribute("aria-label") ?? null, dataLanguage: document.querySelector(".cm-content")?.dataset.language ?? null, spell: document.querySelector(".cm-content")?.getAttribute("spellcheck") ?? null })`);

// ---- the made-up files -------------------------------------------------------------------------------

/**
 * One file per language. Each probe names a piece of text, the class the token must carry (`tok`), the
 * colour variable of the raw view it must have (`colour`; "fg" for the text colour), and whether spell
 * check covers it (`spell`).
 */
export const SAMPLES = [
  {
    lang: "json",
    name: "JSON",
    file: "garden.json",
    text: '{\n  "title": "Made-up notes about a garden",\n  "count": 42,\n  "done": true\n}\n',
    probes: [
      { text: '"title"', tok: "propertyName", colour: "--cm-json-key", spell: false },
      { text: '"Made-up notes about a garden"', tok: "string", colour: "--cm-string", spell: true },
      { text: "42", tok: "number", colour: "--cm-number", spell: false },
      { text: "true", tok: "bool", colour: "--cm-atom", spell: false },
    ],
  },
  {
    lang: "yaml",
    name: "YAML",
    file: "diary.yaml",
    text: '# Made-up settings for a garden diary\ntitle: Garden diary\nquoted: "Water the roses"\nbeds: 12\nopen: true\nitems:\n  - tomatoes\n',
    probes: [
      { text: "# Made-up settings for a garden diary", tok: "comment", colour: "--cm-comment", spell: true },
      { text: "title", tok: "propertyName", colour: "--cm-tag", spell: false },
      { text: '"Water the roses"', tok: "string", colour: "--cm-string", spell: true },
      { text: "Garden diary", tok: null, colour: "--cm-scalar", spell: false },
      { text: "12", tok: null, colour: "--cm-number", spell: false },
      { text: "true", tok: null, colour: "--cm-atom", spell: false },
      { text: "tomatoes", tok: null, colour: "--cm-scalar", spell: false },
    ],
  },
  {
    lang: "sql",
    name: "SQL",
    file: "plants.sql",
    text: "-- Made-up query for the garden diary\nSELECT name, height FROM plants WHERE height > 10 AND label = 'tall plant';\n",
    probes: [
      { text: "-- Made-up query for the garden diary", tok: "comment", colour: "--cm-comment", spell: true },
      { text: "SELECT", tok: "keyword", colour: "--cm-keyword", spell: false },
      { text: "10", tok: "number", colour: "--cm-number", spell: false },
      { text: "'tall plant'", tok: "string", colour: "--cm-string", spell: true },
      { text: "plants", tok: null, colour: "fg", spell: false },
    ],
  },
  {
    lang: "javascript",
    name: "JavaScript",
    file: "water.js",
    text: '// Made-up script for the garden diary\nconst total = 42;\nfunction water(plant) {\n  return plant.name + " needs water";\n}\n',
    probes: [
      { text: "// Made-up script for the garden diary", tok: "comment", colour: "--cm-comment", spell: true },
      { text: "const", tok: "keyword", colour: "--cm-keyword", spell: false },
      { text: "42", tok: "number", colour: "--cm-number", spell: false },
      { text: '" needs water"', tok: "string", colour: "--cm-string", spell: true },
      { text: "name", tok: "propertyName", colour: "--cm-property", spell: false },
      { text: "water", tok: "definition", colour: "--cm-entity", spell: false },
    ],
  },
  {
    lang: "xml",
    name: "XML",
    file: "plants.xml",
    text: '<?xml version="1.0" encoding="UTF-8"?>\n<!-- Made-up list of garden plants -->\n<garden season="spring">\n  <plant>Tomato</plant>\n</garden>\n',
    probes: [
      { text: '<?xml version="1.0" encoding="UTF-8"?>', tok: "meta", colour: "--cm-tag", spell: false },
      { text: "<!-- Made-up list of garden plants -->", tok: "comment", colour: "--cm-comment", spell: true },
      { text: "garden", tok: "typeName", colour: "--cm-tag", spell: false },
      { text: "season", tok: "propertyName", colour: "--cm-attribute", spell: false },
      { text: '"spring"', tok: "string", colour: "--cm-attribute-value", spell: true },
    ],
  },
  {
    lang: "python",
    name: "Python",
    file: "water.py",
    text: '# Made-up script for the garden diary\ndef water(plant, litres=2):\n    """Water the plant with fresh rain."""\n    return plant\n\nclass Garden:\n    pass\n',
    probes: [
      { text: "# Made-up script for the garden diary", tok: "comment", colour: "--cm-comment", spell: true },
      { text: "def", tok: "keyword", colour: "--cm-keyword", spell: false },
      { text: "2", tok: "number", colour: "--cm-number", spell: false },
      { text: '"""Water the plant with fresh rain."""', tok: "string", colour: "--cm-string", spell: true },
      { text: "water", tok: "definition", colour: "--cm-entity", spell: false },
      { text: "return", tok: "keyword", colour: "--cm-control", spell: false },
      { text: "Garden", tok: "className", colour: "--cm-type", spell: false },
    ],
  },
  {
    lang: "rust",
    name: "Rust",
    file: "main.rs",
    text: '// Made-up program for the garden diary\nfn main() {\n    let count: u32 = 42;\n    println!("Water the {} roses", count);\n}\n',
    probes: [
      { text: "// Made-up program for the garden diary", tok: "comment", colour: "--cm-comment", spell: true },
      { text: "fn", tok: "keyword", colour: "--cm-keyword", spell: false },
      { text: "42", tok: "number", colour: "--cm-number", spell: false },
      { text: '"Water the {} roses"', tok: "string", colour: "--cm-string", spell: true },
      { text: "println", tok: "macroName", colour: "--cm-entity", spell: false },
      { text: "u32", tok: "typeName", colour: "--cm-type", spell: false },
    ],
  },
];

/** In the page: each probe's token in the raw view, its classes, colour (and the expected one) and spell check. */
function inspect(probes) {
  const content = document.querySelector(".cm-content");
  const resolve = (v) => {
    const p = document.createElement("span");
    p.style.color = v === "fg" ? "var(--cm-fg)" : `var(${v})`;
    content.parentElement.append(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  };
  const spans = [...content.querySelectorAll(".cm-line span")];
  const out = [];
  for (const pr of probes) {
    let el = null;
    if (pr.tok) el = spans.find((s) => s.textContent === pr.text && s.classList.contains(`tok-${pr.tok}`)) ?? null;
    let textEl = el;
    let found = !!el;
    if (!el) {
      // No token of that kind: the text node that holds the text.
      const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.data.includes(pr.text)) {
          textEl = n.parentElement;
          break;
        }
      }
      found = !pr.tok && !!textEl;
    }
    const near = textEl ? [...textEl.classList].filter((c) => c.startsWith("tok-")) : [];
    out.push({
      text: pr.text,
      tok: pr.tok,
      found,
      classes: textEl ? textEl.className : null,
      tokClasses: near,
      colour: textEl ? getComputedStyle(textEl).color : null,
      want: resolve(pr.colour),
      spell: textEl ? textEl.closest("[spellcheck]")?.getAttribute("spellcheck") ?? null : null,
      wantSpell: pr.spell ? "true" : "false",
    });
  }
  return out;
}

/** In the page: contrast of every coloured token (and every text) of the raw view against its background. */
function tokenContrast() {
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
  const byColour = {};
  const low = [];
  let n = 0;
  const walk = document.createTreeWalker(document.querySelector(".cm-content"), NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    if (!t.data.trim()) continue;
    const el = t.parentElement;
    const fg = parse(getComputedStyle(el).color);
    const bg = bgOf(el);
    if (!fg || !bg) continue;
    n++;
    const q = Math.round(ratio(fg, bg) * 100) / 100;
    const key = `${getComputedStyle(el).color} on rgb(${bg.r}, ${bg.g}, ${bg.b})`;
    const kinds = [...el.classList].filter((c) => c.startsWith("tok-")).join(" ") || "text";
    byColour[key] ??= { ratio: q, kinds: [] };
    if (!byColour[key].kinds.includes(kinds)) byColour[key].kinds.push(kinds);
    if (q < 4.5) low.push({ text: t.data.trim().slice(0, 30), kinds, colour: key, ratio: q });
  }
  return { checked: n, byColour, low: low.slice(0, 10), lowCount: low.length };
}

function systemColours() {
  const probe = document.createElement("div");
  document.body.append(probe);
  const get = (c) => {
    probe.style.color = c;
    return getComputedStyle(probe).color;
  };
  const out = { Canvas: get("Canvas"), CanvasText: get("CanvasText") };
  probe.remove();
  return out;
}

const setTheme = (app, theme) => app.eval(`window.mdedit.shell.setSettings({ theme: ${JSON.stringify(theme)} }).then(() => true)`);

// ---- languages -----------------------------------------------------------------------------------------

export async function languages(work, log, evidence) {
  live = log;
  const results = [];
  const record = {};
  for (const s of SAMPLES) {
    const { app } = await start(work, s.file, s.text);
    let cdp;
    try {
      await waitFor(() => app.eval(`!!document.querySelector(".cm-content [class*='tok-']")`), 4000);
      const st = await status(app);
      check(results, `${s.file}: opens in the raw view; the status bar names the language (${st.language}), the editor's label too (${st.label})`, (await activeView(app)) === "raw" && st.language === s.name && st.languageShown && st.label === `${s.name} source` && st.dataLanguage === s.lang && st.mode === "Raw", JSON.stringify(st));
      record[s.lang] = {};
      for (const theme of ["light", "dark", "forced"]) {
        if (theme === "dark") await setTheme(app, "dark");
        if (theme === "forced") {
          await setTheme(app, "light");
          cdp = await Cdp.attach(app);
          await cdp.media([
            { name: "forced-colors", value: "active" },
            { name: "prefers-color-scheme", value: "dark" },
          ]);
        }
        await sleep(400);
        const got = await app.call(inspect, s.probes);
        const contrast = await app.call(tokenContrast);
        record[s.lang][theme] = { probes: got.map((g) => ({ text: g.text, tok: g.tok, colour: g.colour, tokClasses: g.tokClasses })), contrast: contrast.byColour };
        if (theme !== "forced") {
          const bad = got.filter((g) => !g.found || g.colour !== g.want);
          check(results, `${s.file}, ${theme} theme: every kind of token carries its class and colour (${got.map((g) => g.tok ?? "plain").join(", ")})`, bad.length === 0, JSON.stringify(bad));
        } else {
          const sys = await app.call(systemColours);
          const bad = got.filter((g) => !g.found || g.colour !== sys.CanvasText);
          check(results, `${s.file}, forced colours (emulated): the tokens keep their classes and are drawn in the system's text colour (${sys.CanvasText})`, bad.length === 0, JSON.stringify({ bad, sys }));
        }
        check(results, `${s.file}, ${theme === "forced" ? "forced colours" : `${theme} theme`}: every text of the raw view (${contrast.checked}) has contrast >= 4.5:1 (${Object.values(contrast.byColour).map((c) => c.ratio).sort((a, b) => a - b)[0]} at least)`, contrast.lowCount === 0 && contrast.checked > 0, JSON.stringify(contrast.low));
        if (evidence && s.lang === "python") writeFileSync(join(evidence, `cr009-python-${theme}.png`), await app.screenshot());
      }
      await cdp.media([]);
      await setTheme(app, "system");
      const spell = (await app.call(inspect, s.probes)).filter((g) => g.spell !== g.wantSpell);
      check(results, `${s.file}: spell check only in comments and strings (${s.probes.map((p) => `${p.tok ?? "plain"} ${p.spell ? "on" : "off"}`).join(", ")}); off on the editor itself`, spell.length === 0 && (await status(app)).spell === "false", JSON.stringify(spell));
      // Formatted view: unchanged, the file is rendered as Markdown; back to raw, the colours again.
      await app.toggle();
      const pmBlocks = await app.eval("window.mdedit.controller.active === 'pm' ? window.mdedit.pmView.state.doc.childCount : 0");
      const fstatus = await status(app);
      await app.toggle();
      const again = await app.call(inspect, s.probes);
      check(results, `${s.file}: Ctrl+/ shows it rendered as Markdown (no language in the status bar there); back in raw view the colours again`, pmBlocks > 0 && !fstatus.languageShown && again.every((g) => g.found) && (await activeView(app)) === "raw", JSON.stringify({ fstatus, again: again.filter((g) => !g.found) }));
      check(results, `${s.file}: the document is unchanged and clean; no page errors`, (await app.eval("window.mdedit.cmView.state.doc.toString()")) === s.text && !(await app.eval("window.mdedit.controller.dirty")) && (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    } finally {
      cdp?.close();
      await app.close();
    }
  }
  if (evidence) writeFileSync(join(evidence, "cr009-colours.json"), JSON.stringify(record, null, 2));
  return results;
}

// ---- markdown: unchanged ---------------------------------------------------------------------------------

export const MD_SAMPLE = [
  "# Made-up garden notes",
  "",
  "Some *emphasis*, **strong**, `inline code` and a [link](https://example.com/).",
  "",
  '<div align="center">An HTML block</div>',
  "",
  "```js",
  "const total = 42; // a comment",
  "```",
  "",
  "```json",
  '{ "name": "rose", "count": 3 }',
  "```",
  "",
  "```python",
  "def water(plant): return plant.name",
  "```",
  "",
  "> A quote.",
  "",
].join("\n");

/** What a .md file looks like in the raw view: VS Code's Markdown colours, and its code colours in code blocks (V-2 v0.18, CR-016). */
const MD_PROBES = [
  { text: "Made-up garden notes", colour: "--cm-heading" },
  { text: "#", colour: "--cm-heading" },
  { text: "emphasis", colour: "--cm-emphasis" },
  { text: "strong", colour: "--cm-strong" },
  { text: ">", colour: "--cm-bracket" },
  { text: "inline code", colour: "--cm-code" },
  { text: "link", colour: "--cm-link" },
  { text: "https://example.com/", colour: "--cm-url" },
  { text: "div", colour: "--cm-tag" },
  { text: "align", colour: "--cm-attribute" },
  { text: '"center"', colour: "--cm-attribute-value" },
  { text: "const", colour: "--cm-keyword" },
  { text: "total", colour: "--cm-variable" },
  { text: "42", colour: "--cm-number" },
  { text: "// a comment", colour: "--cm-comment" },
  { text: '"name"', colour: "--cm-json-key" },
  { text: '"rose"', colour: "--cm-string" },
  { text: "def", colour: "--cm-keyword" },
  { text: "return", colour: "--cm-control" },
  { text: "A quote.", colour: "--cm-quote" },
];

/** In the page: every text piece of the raw view with its colour and font (a snapshot to compare). */
function snapshot() {
  const out = [];
  const walk = document.createTreeWalker(document.querySelector(".cm-content"), NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const s = getComputedStyle(t.parentElement);
    out.push([t.data, s.color, s.fontWeight, s.fontStyle, s.fontSize, t.parentElement.closest("[spellcheck]")?.getAttribute("spellcheck") ?? null]);
  }
  return out;
}

function mdInspect(probes) {
  const content = document.querySelector(".cm-content");
  const resolve = (v) => {
    const p = document.createElement("span");
    p.style.color = v === "fg" ? "var(--cm-fg)" : `var(${v})`;
    content.parentElement.append(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  };
  const pieces = [];
  const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) pieces.push(t);
  return probes.map((p) => {
    const t = pieces.find((n) => n.data === p.text) ?? pieces.find((n) => n.data.trim() === p.text);
    return { text: p.text, found: !!t, colour: t ? getComputedStyle(t.parentElement).color : null, want: resolve(p.colour) };
  });
}

export async function markdownUnchanged(work, log, evidence) {
  live = log;
  const results = [];
  const { app } = await start(work, "garden.md", MD_SAMPLE, { args: ["--raw"] });
  try {
    await sleep(600);
    const st = await status(app);
    const got = await app.call(mdInspect, MD_PROBES);
    const bad = got.filter((g) => !g.found || g.colour !== g.want);
    check(results, `garden.md: raw view, Markdown's own colours and its code blocks' colours (${MD_PROBES.length} pieces)`, bad.length === 0, JSON.stringify(bad));
    const tok = await app.eval(`document.querySelectorAll(".cm-content [class*='tok-']").length`);
    check(results, `garden.md: no code-file classes; the status bar says Markdown; label "Markdown source"; spell check on`, tok === 0 && st.language === "Markdown" && st.label === "Markdown source" && st.spell === "true" && st.mode === "Raw", JSON.stringify({ tok, st }));
    const snap = { light: await app.call(snapshot) };
    await setTheme(app, "dark");
    await sleep(300);
    snap.dark = await app.call(snapshot);
    const dark = await app.call(mdInspect, MD_PROBES);
    check(results, "garden.md, dark theme: the same pieces in the dark colours", dark.every((g) => g.found && g.colour === g.want), JSON.stringify(dark.filter((g) => g.colour !== g.want)));
    await setTheme(app, "system");
    if (evidence) writeFileSync(join(evidence, "cr009-markdown-snapshot.json"), JSON.stringify(snap, null, 1));
    check(results, "garden.md: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- Save As, untitled, first line -------------------------------------------------------------------

async function saveAs(app, path) {
  await app.invoke("e2e_dialog_answer", { answer: { path } });
  await app.key("s", { ctrl: true, shift: true });
  await sleep(600);
  await app.idle();
  await waitFor(async () => (await app.title()).startsWith(path.split(/[\\/]/).pop()), 5000);
  await sleep(500);
}

export async function saveAsLanguage(work, log) {
  live = log;
  const results = [];
  const text = "## Made-up comment or heading\nx = 42\nname = \"made-up\"\n";
  const { app, path } = await start(work, "garden.txt", text);
  try {
    const before = await status(app);
    const headingMd = await app.call(mdInspect, [{ text: "Made-up comment or heading", colour: "--cm-heading" }]);
    check(results, "garden.txt (a Python-like text): opens raw, coloured as Markdown (the ## line is a heading)", (await activeView(app)) === "raw" && before.language === "Markdown" && headingMd[0].found && headingMd[0].colour === headingMd[0].want, JSON.stringify({ before, headingMd }));
    const py = join(work, "garden.py");
    await saveAs(app, py);
    const after = await status(app);
    const probes = [
      { text: "## Made-up comment or heading", tok: "comment", colour: "--cm-comment", spell: true },
      { text: "42", tok: "number", colour: "--cm-number", spell: false },
      { text: '"made-up"', tok: "string", colour: "--cm-string", spell: true },
    ];
    const got = await waitFor(async () => {
      const g = await app.call(inspect, probes);
      return g.every((x) => x.found && x.colour === x.want) ? g : null;
    }, 4000);
    check(results, `Save As garden.py: the colours change to Python (comment, number, string) and the status bar says Python (${after.language})`, !!got && after.language === "Python" && after.dataLanguage === "python", JSON.stringify({ after, got: got ?? (await app.call(inspect, probes)) }));
    check(results, "Save As garden.py: the bytes on disk are the file's (nothing added by the colours)", readFileSync(py).equals(readFileSync(path)), JSON.stringify(readFileSync(py, "utf8")));
    const md = join(work, "garden-copy.md");
    await saveAs(app, md);
    const back = await status(app);
    const headingAgain = await waitFor(async () => {
      const g = await app.call(mdInspect, [{ text: "Made-up comment or heading", colour: "--cm-heading" }]);
      return g[0].found && g[0].colour === g[0].want ? g : null;
    }, 4000);
    const tok = await app.eval(`document.querySelectorAll(".cm-content [class*='tok-']").length`);
    check(results, "Save As garden-copy.md: Markdown again (heading colour, no code classes, status bar Markdown, spell check on)", !!headingAgain && tok === 0 && back.language === "Markdown" && back.spell === "true", JSON.stringify({ back, tok }));
    check(results, "Save As garden-copy.md: the bytes on disk are the file's", readFileSync(md).equals(readFileSync(path)));
    // Formatted view: rendered as Markdown (the ## line is a heading), as before.
    await saveAs(app, py);
    await app.toggle();
    const h1 = await app.eval(`document.querySelector(".ProseMirror h2")?.textContent ?? null`);
    check(results, "garden.py in the formatted view: still rendered as Markdown (the ## line is a heading)", h1 === "Made-up comment or heading", h1);
    await app.toggle();
    check(results, "garden.py back in the raw view: Python", (await status(app)).language === "Python");
    check(results, "Save As: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  // An untitled document is Markdown, also with a #! first line.
  const u = await App.launch(null, { env: freshEnv(work, "untitled") });
  try {
    await u.ready();
    await sleep(300);
    await u.toggle();
    await u.eval(`(window.mdedit.cmView.dispatch({ changes: { from: 0, insert: "#!/usr/bin/env python3\\n# A heading\\n" } }), true)`);
    await u.toggle();
    await u.toggle();
    const st = await status(u);
    check(results, "an untitled document is Markdown in the raw view, even with a #! python first line", (await activeView(u)) === "raw" && st.language === "Markdown" && st.spell === "true", JSON.stringify(st));
  } finally {
    await u.close();
  }
  return results;
}

export async function firstLine(work, log) {
  live = log;
  const results = [];
  const cases = [
    ["tool", "#!/usr/bin/env python3\n# Made-up tool\nprint('made-up')\n", "Python", { text: "# Made-up tool", tok: "comment", colour: "--cm-comment", spell: true }],
    ["serve", "#!/usr/bin/env node\n// Made-up server\nconst port = 8080;\n", "JavaScript", { text: "const", tok: "keyword", colour: "--cm-keyword", spell: false }],
    ["plants", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<?xml version="1.0"?>\n<garden season="spring"/>\n')]), "XML", { text: "garden", tok: "typeName", colour: "--cm-tag", spell: false }],
    ["notes.txt", "#!/usr/bin/python3\n# Made-up notes\n", "Python", { text: "# Made-up notes", tok: "comment", colour: "--cm-comment", spell: true }],
    ["run", "#!/bin/sh\n# Made-up heading\necho made-up\n", "Markdown", null],
    ["script.md", "#!/usr/bin/env python3\n# Made-up heading\n", "Markdown", null],
  ];
  for (const [name, content, want, probe] of cases) {
    const { app } = await start(work, name, content, { args: ["--raw"] });
    try {
      await sleep(300);
      const st = await status(app);
      const got = probe ? (await waitFor(async () => {
        const g = await app.call(inspect, [probe]);
        return g[0].found && g[0].colour === g[0].want ? g : null;
      }, 3000)) : [];
      const tok = await app.eval(`document.querySelectorAll(".cm-content [class*='tok-']").length`);
      const first = String(content).split("\n")[0].replace(/^﻿/, "");
      check(results, `${name} (first line ${JSON.stringify(first.slice(0, 40))}${Buffer.isBuffer(content) ? ", after a byte order mark" : ""}): ${want}`, st.language === want && (probe ? !!got : tok === 0), JSON.stringify({ st, got: got ?? (probe ? await app.call(inspect, [probe]) : null), tok }));
    } finally {
      await app.close();
    }
  }
  return results;
}

// ---- selection and find over coloured text (M13) ---------------------------------------------------------

export async function overlay(work, log, evidence) {
  live = log;
  const results = [];
  const s = SAMPLES.find((x) => x.lang === "python");
  const { app } = await start(work, "overlay.py", s.text);
  try {
    await waitFor(() => app.eval(`!!document.querySelector(".cm-content .tok-keyword")`), 4000);
    const p = await app.eval(`(() => { const r = document.querySelector(".cm-content .tok-keyword").getBoundingClientRect(); return { x: r.left + 2, y: r.top + r.height / 2 }; })()`);
    await app.click(p.x, p.y);
    await keys(app, ["+Control", "a", "-Control"], 400);
    const sel = await app.eval(`(() => { const layer = [...document.querySelectorAll(".cm-selectionBackground")].filter((e) => e.getBoundingClientRect().width > 0); const layerEl = layer[0]?.closest(".cm-layer"); const content = document.querySelector(".cm-content"); const z = (e) => getComputedStyle(e).zIndex; return { rects: layer.length, below: !!layerEl && (layerEl.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 || (layerEl && Number(z(layerEl)) < 0), selected: window.mdedit.cmView.state.selection.main.to - window.mdedit.cmView.state.selection.main.from, len: window.mdedit.cmView.state.doc.length }; })()`);
    const kept = await app.call(inspect, s.probes);
    if (evidence) writeFileSync(join(evidence, "cr009-python-select-all.png"), await app.screenshot());
    check(results, `overlay.py, Ctrl+A: all selected, painted by the selection layer (${sel.rects} rectangles) below the text; the tokens keep their colours`, sel.selected === sel.len && sel.rects >= 6 && sel.below && kept.every((g) => g.found && g.colour === g.want), JSON.stringify({ sel, bad: kept.filter((g) => !g.found || g.colour !== g.want) }));
    await keys(app, ["Escape"], 100);
    // Find: the matches are marked inside the coloured text, the count is right.
    await app.eval(`(window.mdedit.shell.run("edit.find"), true)`);
    await sleep(300);
    await app.type("water");
    await sleep(500);
    const find = await app.eval(`(() => ({ count: document.querySelector(".find-count")?.textContent ?? "", marks: [...document.querySelectorAll(".cm-content .find-match")].map((m) => m.textContent), inside: [...document.querySelectorAll(".cm-content .find-match")].map((m) => [...m.querySelectorAll("[class*='tok-']"), ...[m.closest("[class*='tok-']")].filter(Boolean)].map((e) => [...e.classList].filter((c) => c.startsWith("tok-")).join(" ")).join("|")) }))()`);
    await keys(app, ["Enter"], 300);
    const selText = await app.eval(`(() => { const s = window.mdedit.cmView.state.selection.main; return window.mdedit.cmView.state.sliceDoc(s.from, s.to); })()`);
    if (evidence) writeFileSync(join(evidence, "cr009-python-find.png"), await app.screenshot());
    check(results, `overlay.py, Find "water": ${find.marks.length} matches marked inside the coloured definition and string (${find.inside.join(", ")}; ${find.count}); Enter selects one`, find.marks.length === 2 && find.marks.every((m) => m.toLowerCase() === "water") && find.inside.length === 2 && find.inside.every((x) => x.includes("tok-")) && /of 2/.test(find.count) && selText.toLowerCase() === "water", JSON.stringify({ find, selText }));
    check(results, "overlay.py: the document is unchanged; no page errors", (await app.eval("window.mdedit.cmView.state.doc.toString()")) === s.text && (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- large files (F-10, V-10) -------------------------------------------------------------------------

/** Made-up code of `lang` of about `bytes` bytes (deterministic). `oneLine`: a single line (JSON, minified JavaScript). */
export function codeOf(lang, bytes, { oneLine = false } = {}) {
  const parts = [];
  let size = 0;
  let i = 0;
  const words = ["rose", "tulip", "basil", "fern", "maple", "ivy", "lily", "sage", "mint", "oak"];
  const w = (k) => words[k % words.length];
  const push = (s) => {
    parts.push(s);
    size += Buffer.byteLength(s);
  };
  const head = { json: oneLine ? "[" : "[\n", javascript: "// Made-up generated script\n", yaml: "# Made-up generated diary\n", xml: '<?xml version="1.0" encoding="UTF-8"?>\n<garden>\n', python: "# Made-up generated module\n", rust: "// Made-up generated module\n", sql: "-- Made-up generated data\n" }[lang];
  const tail = { json: oneLine ? "{}]" : "  {}\n]\n", javascript: "", yaml: "", xml: "</garden>\n", python: "", rust: "", sql: "" }[lang];
  push(head);
  const limit = bytes - Buffer.byteLength(tail);
  while (size < limit) {
    const n = i++;
    const rec = {
      json: oneLine ? `{"id":${n},"name":"${w(n)} ${w(n + 3)}","height":${(n * 7) % 300},"tags":["${w(n + 1)}","${w(n + 2)}"],"ok":${n % 2 === 0}},` : `  {\n    "id": ${n},\n    "name": "${w(n)} ${w(n + 3)}",\n    "height": ${(n * 7) % 300},\n    "tags": ["${w(n + 1)}", "${w(n + 2)}"],\n    "ok": ${n % 2 === 0}\n  },\n`,
      javascript: oneLine ? `function f${n}(a,b){var c=a+${n};if(c>b){return"${w(n)}"+c}return b*${n % 9}}` : `// Water the ${w(n)} bed\nfunction water${n}(plant, litres) {\n  const total = plant.height + ${n};\n  if (total > litres) return "${w(n)} " + total;\n  return litres * ${n % 9};\n}\n\n`,
      yaml: `plant${n}:\n  # the ${w(n)} bed\n  name: ${w(n)} ${w(n + 3)}\n  height: ${(n * 7) % 300}\n  note: "water the ${w(n + 1)}"\n  tags:\n    - ${w(n + 1)}\n    - ${w(n + 2)}\n`,
      xml: `  <!-- the ${w(n)} bed -->\n  <plant id="${n}" name="${w(n)}" height="${(n * 7) % 300}">\n    <note lang="en">Water the ${w(n + 1)} on day ${n}.</note>\n  </plant>\n`,
      python: `# Water the ${w(n)} bed\ndef water_${n}(plant, litres=${n % 9}):\n    """Water the ${w(n)} plant."""\n    total = plant.height + ${n}\n    if total > litres:\n        return "${w(n)} " + str(total)\n    return litres * ${n % 9}\n\n`,
      rust: `// Water the ${w(n)} bed\nfn water_${n}(height: u32, litres: u32) -> u32 {\n    let total = height + ${n};\n    if total > litres {\n        println!("${w(n)} {}", total);\n    }\n    litres * ${n % 9}\n}\n\n`,
      sql: `-- the ${w(n)} bed\nINSERT INTO plants (id, name, height, note) VALUES (${n}, '${w(n)} ${w(n + 3)}', ${(n * 7) % 300}, 'water the ${w(n + 1)}');\n`,
    }[lang];
    push(rec);
  }
  if (lang === "javascript" && oneLine) push("\n");
  push(tail);
  return parts.join("");
}

const EXT = { json: "json", yaml: "yaml", sql: "sql", javascript: "js", xml: "xml", python: "py", rust: "rs" };
const NAME = { json: "JSON", yaml: "YAML", sql: "SQL", javascript: "JavaScript", xml: "XML", python: "Python", rust: "Rust" };

/** The files of the typing measurement: every language at 500 KB, 1 MB and 2 MB (under 2 MiB), YAML also at 250 KB, one-line JSON and minified JavaScript. */
export const PERF_FILES = [
  ...Object.keys(EXT).flatMap((lang) => [
    { lang, size: "500k", bytes: 500_000 },
    { lang, size: "1m", bytes: 1_000_000 },
    { lang, size: "2m", bytes: 2_000_000 },
  ]),
  { lang: "yaml", size: "250k", bytes: 250_000 },
  { lang: "json", size: "500k-one-line", bytes: 500_000, oneLine: true },
  { lang: "javascript", size: "500k-minified", bytes: 500_000, oneLine: true },
  { lang: "json", size: "2m-one-line", bytes: 2_000_000, oneLine: true },
  { lang: "javascript", size: "2m-minified", bytes: 2_000_000, oneLine: true },
];

/** In the page: the caret at `frac` of the text (by characters, so a one-line file is measured inside its line), by a real click. */
function caretAt({ frac }) {
  const v = window.mdedit.cmView;
  const len = v.state.doc.length;
  let pos = Math.max(1, Math.min(len - 1, Math.floor(frac * len)));
  const line = v.state.doc.lineAt(pos);
  if (line.to - line.from > 8) pos = Math.min(Math.max(pos, line.from + 3), line.to - 3);
  v.dispatch({ effects: v.constructor.scrollIntoView(pos, { y: "center" }) });
  return new Promise((resolve) =>
    setTimeout(() => {
      const c = v.coordsAtPos(pos);
      resolve(c ? { x: c.left + 1, y: (c.top + c.bottom) / 2, pos } : null);
    }, 400),
  );
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null);

/** Typing latency in the raw view of one file: `keysPerSpot` letters at 5 %, 50 % and 95 %. */
async function typeIn(app, keysPerSpot) {
  await app.call(installLatency);
  const spots = [];
  for (const frac of [0.05, 0.5, 0.95]) {
    const at = await app.call(caretAt, { frac });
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
    spots.push({ frac, typed, lat: latencies(await app.eval("window.__lat"), from) });
  }
  const et = spots.flatMap((s) => s.lat.map((x) => x.et)).sort((a, b) => a - b);
  return { keys: et.length, etP50: pct(et, 0.5), etP95: pct(et, 0.95), etMax: et[et.length - 1], perSpot: spots.map((s) => ({ frac: s.frac, typed: s.typed, etP95: pct(s.lat.map((x) => x.et).sort((a, b) => a - b), 0.95) })), verdict: typingVerdict(pct(et, 0.95)) };
}

export async function codePerf(work, log, evidence, { only = null, keysPerSpot = 20, plainBaseline = true } = {}) {
  live = log;
  const results = [];
  const rows = [];
  const list = [...PERF_FILES];
  // Plain-text baselines: the one-line files as .txt (Markdown with a very long paragraph: plain text).
  if (plainBaseline) for (const f of PERF_FILES.filter((x) => x.oneLine)) list.push({ ...f, baseline: true });
  for (const f of list) {
    const id = `${f.lang}-${f.size}${f.baseline ? "-as-txt" : ""}`;
    if (only && !only.some((o) => id.startsWith(o))) continue;
    const text = codeOf(f.lang, f.bytes, { oneLine: f.oneLine });
    const name = `perf-${f.lang}-${f.size}.${f.baseline ? "txt" : EXT[f.lang]}`;
    const path = join(work, name);
    writeFileSync(path, text);
    const app = await App.launch(path, { env: freshEnv(work, id) });
    const row = { id, lang: f.lang, size: f.size, bytes: Buffer.byteLength(text), lines: text.split("\n").length - 1 };
    try {
      await app.ready();
      await sleep(3000);
      row.status = await status(app);
      row.coloured = await app.eval(`document.querySelectorAll(".cm-content [class*='tok-']").length > 0`);
      row.front = ps("os-front.ps1", ["-Title", name]);
      row.typing = await typeIn(app, keysPerSpot);
      row.typedKept = await app.eval(`window.mdedit.controller.cm.doc.toString().includes("abcdefghij")`);
      row.errors = await app.errors();
      log(`  ${id}: ${row.bytes} bytes, ${row.lines} lines; ${row.status.mode}, ${row.status.language}${row.coloured ? ", coloured" : ", not coloured"}; typing ET p50 ${row.typing.etP50} / p95 ${row.typing.etP95} / max ${row.typing.etMax} ms over ${row.typing.keys} keys [${row.typing.verdict}] (spots ${row.typing.perSpot.map((s) => s.etP95).join(" / ")})`);
      check(results, `${id}: opens raw, the typed text is in the document, no page errors`, row.status.dataLanguage !== undefined && row.typedKept && row.errors.length === 0, JSON.stringify({ kept: row.typedKept, errors: row.errors }));
      if (evidence) writeFileSync(join(evidence, `codeperf-${id}.png`), await app.screenshot());
    } catch (e) {
      check(results, `${id}: measured`, false, e?.stack ?? e);
    } finally {
      await app.close();
    }
    rows.push(row);
  }
  if (evidence) writeFileSync(join(evidence, "codeperf.json"), JSON.stringify(rows, null, 2));
  return results;
}

/** Brings the window to the front (WebView2 slows the frames of hidden windows), as run10 does. */
function ps(script, args) {
  try {
    return execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "e2e", script), ...args], { encoding: "utf8" }).trim();
  } catch (e) {
    return `(${script} failed)`;
  }
}

export { NAME as LANGUAGE_NAMES, EXT as LANGUAGE_EXTENSIONS };

/** The code files' plain-text limit on one line, as in ui/src/cm/plain.ts (PLAIN_CODE_LINE), in characters. */
export const PLAIN_CODE_LINE = 10_000;

export async function largeFallback(work, log) {
  live = log;
  const results = [];
  const cases = [
    { name: "big-one-line.json", text: codeOf("json", 500_000, { oneLine: true }), plain: true },
    { name: "big-minified.js", text: codeOf("javascript", 500_000, { oneLine: true }), plain: true },
    { name: "just-over.py", text: `# Made-up module
names = "${"x".repeat(PLAIN_CODE_LINE)}"
`, plain: true },
    { name: "just-under.py", text: `# Made-up module
names = "${"x".repeat(PLAIN_CODE_LINE - 20)}"
`, plain: false },
    // The size limits (PLAIN_CODE_SIZE in plain.ts: JSON 1 MiB, YAML 256 KiB, the others 512 KiB).
    { name: "big-lines.json", text: codeOf("json", 1_000_000), plain: false },
    { name: "big-lines.sql", text: codeOf("sql", 1_100_000), plain: true },
    { name: "big-lines.py", text: codeOf("python", 500_000), plain: false },
    { name: "big-2m.rs", text: codeOf("rust", 2_000_000), plain: true },
    { name: "mid.yaml", text: codeOf("yaml", 250_000), plain: false },
    { name: "big-lines.yaml", text: codeOf("yaml", 500_000), plain: true },
  ];
  for (const c of cases) {
    const { app } = await start(work, c.name, c.text);
    try {
      await sleep(800);
      const st = await status(app);
      const tok = await app.eval(`document.querySelectorAll(".cm-content [class*='tok-']").length`);
      const lang = NAME[Object.keys(EXT).find((k) => c.name.endsWith(`.${EXT[k]}`))];
      check(results, `${c.name} (${Buffer.byteLength(c.text)} bytes, longest line ${Math.max(...c.text.split(/\n/).map((l) => l.length))}): ${c.plain ? "plain text (Raw (plain text), no colours)" : "coloured"}; the status bar names ${lang}`, (c.plain ? st.mode === "Raw (plain text)" && tok === 0 : st.mode === "Raw" && tok > 0) && st.language === lang && st.label === `${lang} source` && st.spell === "false", JSON.stringify({ st, tok }));
      if (c.plain && c.name.endsWith(".json")) {
        // Typing works, and a switch to the formatted view and back keeps the plain text.
        const at = await app.call(caretAt, { frac: 0.5 });
        await app.click(at.x, at.y);
        await app.type("abc");
        await sleep(300);
        const typed = await app.eval(`window.mdedit.controller.cm.doc.toString().includes("abc")`);
        await app.toggle();
        await app.toggle();
        const again = await status(app);
        check(results, `${c.name}: typing works; after Ctrl+/ twice still plain text`, typed && again.mode === "Raw (plain text)" && (await activeView(app)) === "raw", JSON.stringify({ typed, again }));
      }
      check(results, `${c.name}: no page errors`, (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    } finally {
      await app.close();
    }
  }
  return results;
}

// ---- BUG-007: Find Previous with the caret inside a match (CMD-9 v0.10) ---------------------------------

/** In the page: viewport coordinates of the middle of the `nth` "marker" (0-based) in the active view, by the DOM text. */
function insideMatch({ nth }) {
  const pm = window.mdedit.controller.active === "pm";
  const root = document.querySelector(pm ? ".ProseMirror" : ".cm-content");
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    for (let i = t.data.indexOf("marker"); i >= 0; i = t.data.indexOf("marker", i + 1)) {
      if (seen++ !== nth) continue;
      const r = document.createRange();
      r.setStart(t, i + 3);
      r.setEnd(t, i + 3);
      const b = r.getBoundingClientRect();
      return { x: b.left, y: b.top + b.height / 2 };
    }
  }
  return null;
}

function findState() {
  const c = window.mdedit.controller;
  if (c.active === "pm") {
    const s = window.mdedit.pmView.state.selection;
    return { text: s.$from.parent.textBetween(s.$from.parentOffset, s.$to.parentOffset), line: s.$from.parent.textContent, count: document.querySelector(".find-count").textContent };
  }
  const v = window.mdedit.cmView;
  const s = v.state.selection.main;
  return { text: v.state.sliceDoc(s.from, s.to), line: v.state.doc.lineAt(s.from).text, count: document.querySelector(".find-count").textContent };
}

export async function findPrevious(work, log) {
  live = log;
  const results = [];
  // Five matches of "marker", on p1, p2, p4, p5, p6.
  const doc = ["# Made-up find test", "", "p1: one marker here.", "", "p2: two marker here.", "", "p3: three plain line.", "", "p4: four marker here.", "", "p5: five marker here.", "", "p6: six marker here.", ""].join("\n");
  const { app } = await start(work, "previous.md", doc);
  try {
    for (const view of ["formatted", "raw"]) {
      if (view === "raw") {
        await keys(app, ["Escape"], 200);
        await app.toggle();
      }
      await app.eval(`(window.mdedit.shell.run("edit.find"), true)`);
      await sleep(300);
      await keys(app, ["+Control", "a", "-Control"], 100);
      await app.type("marker");
      await sleep(400);
      // A click inside p4's match (the third), then Shift+F3: p2's match, not p4's.
      let p = await app.call(insideMatch, { nth: 2 });
      await app.click(p.x, p.y);
      await sleep(200);
      await keys(app, ["+Shift", KEY.F3, "-Shift"], 300);
      const a = await app.call(findState);
      check(results, `${view} view: caret inside p4's match, Shift+F3 selects the match before it, p2's (${a.count})`, a.text === "marker" && a.line.startsWith("p2:") && a.count === "2 of 5", JSON.stringify(a));
      // The Previous button from inside p1's match (the first): wraps to the last, p6's.
      p = await app.call(insideMatch, { nth: 0 });
      await app.click(p.x, p.y);
      await sleep(200);
      await app.eval(`(document.querySelector('.findbar button[data-action="find.previous"]').click(), true)`);
      await sleep(300);
      const b = await app.call(findState);
      check(results, `${view} view: caret inside p1's match, the Previous button wraps to the last match, p6's (${b.count})`, b.text === "marker" && b.line.startsWith("p6:") && b.count === "5 of 5", JSON.stringify(b));
      // F3 (next) from inside p4's match is unchanged: the next match, p5's.
      p = await app.call(insideMatch, { nth: 2 });
      await app.click(p.x, p.y);
      await sleep(200);
      await keys(app, [KEY.F3], 300);
      const c = await app.call(findState);
      check(results, `${view} view: F3 from inside p4's match goes on to p5's, as before (${c.count})`, c.text === "marker" && c.line.startsWith("p5:") && c.count === "4 of 5", JSON.stringify(c));
    }
    const text = await app.eval("window.mdedit.controller.cm.doc.toString()");
    check(results, "BUG-007: the document is unchanged; no page errors", text.replace(/\r\n/g, "\n") === doc && (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- review of M14, M1 and L3: text that arrives later (a paste, Reload) ---------------------------------

export async function arrivesLater(work, log, evidence) {
  live = log;
  const results = [];
  const small = '{\n  "title": "Made-up notes",\n  "count": 1\n}\n';
  for (const kb of [200, 500]) {
    const { app } = await start(work, `paste-${kb}.json`, small);
    try {
      await waitFor(() => app.eval(`!!document.querySelector(".cm-content .tok-propertyName")`), 4000);
      const before = await status(app);
      // A paste of one long line of made-up JSON after the first line (through the view, as a paste).
      const line = codeOf("json", kb * 1000, { oneLine: true });
      await app.call((text) => {
        const v = window.mdedit.cmView;
        const at = v.state.doc.line(1).to;
        v.focus();
        v.dispatch({ changes: { from: at, insert: "\n" + text }, userEvent: "input.paste" });
        return true;
      }, line);
      const plain = await waitFor(async () => ((await status(app)).mode === "Raw (plain text)" ? true : null), 5000);
      const tok = await app.eval(`document.querySelectorAll(".cm-content [class*='tok-']").length`);
      const st = await status(app);
      check(results, `paste of a ${kb} KB one-line JSON into a small .json file: plain text at once (Raw (plain text), no colours, still JSON) (was ${before.mode})`, before.mode === "Raw" && plain && tok === 0 && st.language === "JSON", JSON.stringify({ before, st, tok }));
      const lat = await typeIn(app, 20);
      log(`    typing after the paste: ET p50 ${lat.etP50} / p95 ${lat.etP95} / max ${lat.etMax} ms over ${lat.keys} keys [${lat.verdict}]`);
      // 50 ms is F-10's limit. Plain text with one 500 KB line is itself about 48 to 64 ms on this PC
      // (M14 report, the .txt baselines); coloured it was 1 s. Both sizes are held to 100 ms: the 200 KB
      // line measured 64 ms on the rc.8 code too (M15 report §11; the user's decision, 2026-11-25).
      const bound = 100;
      check(results, `paste-${kb}.json: typing in the pasted line stays under ${bound} ms (Event Timing p95 ${lat.etP95} ms)`, lat.etP95 !== null && lat.etP95 < bound, JSON.stringify(lat));
      check(results, `paste-${kb}.json: no page errors`, (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    } finally {
      await app.close();
    }
  }
  // Reload under the same name: a long line, and a new first line, are taken into account.
  {
    const { app, path } = await start(work, "reload.json", small);
    try {
      await waitFor(() => app.eval(`!!document.querySelector(".cm-content .tok-propertyName")`), 4000);
      writeFileSync(path, codeOf("json", 300_000, { oneLine: true }));
      await app.eval(`(window.mdedit.files.reload(), true)`);
      await sleep(800);
      await app.idle();
      const st = await waitFor(async () => {
        const x = await status(app);
        return x.mode === "Raw (plain text)" ? x : null;
      }, 5000);
      check(results, "Reload of reload.json, now one 300 KB line: plain text", !!st, JSON.stringify(await status(app)));
      writeFileSync(path, small);
      await app.eval(`(window.mdedit.files.reload(), true)`);
      await sleep(800);
      await app.idle();
      const back = await waitFor(async () => ((await status(app)).mode === "Raw" && (await app.eval(`!!document.querySelector(".cm-content .tok-propertyName")`)) ? true : null), 5000);
      check(results, "Reload of reload.json, small again: coloured again", !!back, JSON.stringify(await status(app)));
      check(results, "reload.json: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    } finally {
      await app.close();
    }
  }
  {
    const { app, path } = await start(work, "tool", "Made-up notes, no sign.\n");
    try {
      const first = await status(app);
      writeFileSync(path, "#!/usr/bin/env python3\n# Made-up tool\nprint('made-up')\n");
      await app.eval(`(window.mdedit.files.reload(), true)`);
      await sleep(800);
      await app.idle();
      const st = await waitFor(async () => {
        const x = await status(app);
        return x.language === "Python" ? x : null;
      }, 5000);
      check(results, `Reload of "tool" (no extension) whose first line is now #!/usr/bin/env python3: Markdown, then Python (L3)`, first.language === "Markdown" && !!st, JSON.stringify({ first, now: await status(app) }));
    } finally {
      await app.close();
    }
  }
  return results;
}

// ---- re-review of M14 (in M15): L4 the margin at a limit, N4 the line where a change starts, N5 -----------

export async function margins(work, log) {
  live = log;
  const results = [];
  const mode = async (app) => (await status(app)).mode;
  const keyIn = async (app, at, key) => {
    await app.call((p) => {
      const v = window.mdedit.cmView;
      v.focus();
      v.dispatch({ selection: { anchor: p } });
      return true;
    }, at);
    await sleep(150);
    await app.key(key);
    await sleep(500);
  };
  // L4: a YAML file of exactly its size limit (256 KiB), in short lines.
  {
    const limit = 262_144;
    const line = "key: made-up value\n";
    let text = line.repeat(Math.floor(limit / line.length));
    text += "x".repeat(limit - text.length);
    const { app } = await start(work, "limit.yaml", text);
    try {
      await waitFor(() => app.eval(`!!document.querySelector(".cm-content .tok-propertyName")`), 5000);
      const m0 = await mode(app);
      await keyIn(app, 0, "a");
      const m1 = await waitFor(async () => ((await mode(app)) === "Raw (plain text)" ? "Raw (plain text)" : null), 4000);
      check(results, `L4: limit.yaml at its size limit, one key over it: plain text (was ${m0})`, m0 === "Raw" && m1 === "Raw (plain text)", JSON.stringify({ m0, m1 }));
      // Back and forth across the limit: it stays plain (no re-colouring at each crossing).
      const seen = [];
      for (let i = 0; i < 3; i++) {
        await keyIn(app, 1, "Backspace");
        seen.push(await mode(app));
        await keyIn(app, 0, "b");
        seen.push(await mode(app));
      }
      check(results, "L4: typing back and forth across the limit keeps plain text at every step (the margin)", seen.every((m) => m === "Raw (plain text)"), JSON.stringify(seen));
      // Under 95 % of the limit: coloured again.
      await app.call((n) => {
        const v = window.mdedit.cmView;
        v.dispatch({ changes: { from: 0, to: n } });
        return true;
      }, Math.ceil(limit * 0.06));
      const back = await waitFor(async () => ((await mode(app)) === "Raw" && (await app.eval(`!!document.querySelector(".cm-content .tok-propertyName")`)) ? true : null), 5000);
      check(results, "L4: under 95 % of the limit, coloured again", !!back, JSON.stringify(await status(app)));
      check(results, "L4: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    } finally {
      await app.close();
    }
  }
  // N4: a short paste with a line break at the end of a long first line of a small JSON file.
  {
    const first = `"${"x".repeat(9_988)}",`;
    const { app } = await start(work, "start.json", `[\n${first}\n  "short"\n]\n`);
    try {
      await waitFor(() => app.eval(`!!document.querySelector(".cm-content .tok-string")`), 5000);
      const m0 = await mode(app);
      await app.call((at) => {
        const v = window.mdedit.cmView;
        v.focus();
        v.dispatch({ changes: { from: at, insert: ' "made-up", "more"\n  "next",' }, userEvent: "input.paste" });
        return true;
      }, 2 + first.length);
      const m1 = await waitFor(async () => ((await mode(app)) === "Raw (plain text)" ? "Raw (plain text)" : null), 4000);
      check(results, `N4: a short paste with a line break that makes the line where it starts longer than 10,000 characters: plain text at once (was ${m0})`, m0 === "Raw" && m1 === "Raw (plain text)", JSON.stringify(await status(app)));
    } finally {
      await app.close();
    }
  }
  // N5: a large paste whose first line is #!/usr/bin/env python3 into a file without extension.
  {
    const { app } = await start(work, "notes", "Made-up notes, no sign.\n");
    try {
      const before = await status(app);
      await app.call((text) => {
        const v = window.mdedit.cmView;
        v.focus();
        v.dispatch({ changes: { from: 0, insert: text }, userEvent: "input.paste" });
        return true;
      }, "#!/usr/bin/env python3\n" + "# made-up comment line\n".repeat(60));
      const st = await waitFor(async () => {
        const x = await status(app);
        return x.language === "Python" ? x : null;
      }, 5000);
      check(results, `N5: a large paste (over 1,000 characters) that brings a #! python line into "notes" (no extension): Markdown, then Python at once`, before.language === "Markdown" && !!st, JSON.stringify({ before, now: await status(app) }));
      check(results, "N5: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    } finally {
      await app.close();
    }
  }
  return results;
}
