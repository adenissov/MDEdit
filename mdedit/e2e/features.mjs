// End-to-end checks of milestone 7 (editing features) on the real application: node views and the
// image protocol, its security limits, the feature document written from scratch (the "Ends with"),
// paste and copy, images on disk, the nested source editors, and sequences of commands.
//
// The system clipboard is never touched: the app runs with MDEDIT_E2E_FAKE_CLIPBOARD=1 (app.mjs), and
// pastes are paste events with a DataTransfer of their own, the way the webview delivers them.
// Nothing is sent to the network except to a server on 127.0.0.1 that this suite starts.

import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { App, ROOT, sleep } from "./app.mjs";
import { freshEnv } from "./files.mjs";

const KEY = { Alt: "\uE00A", Control: "\uE009", Shift: "\uE008", Escape: "\uE00C", Enter: "\uE007", Tab: "\uE004", Backspace: "\uE003", Left: "\uE012", Up: "\uE013", Right: "\uE014", Down: "\uE015", End: "\uE010", Home: "\uE011", F10: "\uE03A" };

let live = null;
function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail) });
  live?.(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — ${String(detail).slice(0, 600)}`}`);
  return !!ok;
}

async function waitFor(f, ms = 5000, step = 50) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(step);
  }
}

/** Key actions: "+X" holds X down, "-X" releases it, anything else is a press. */
async function keys(app, seq, pause = 120) {
  const actions = seq.flatMap((k) => (k.startsWith("+") && k.length > 1 ? [{ type: "keyDown", value: KEY[k.slice(1)] ?? k.slice(1) }] : k.startsWith("-") && k.length > 1 ? [{ type: "keyUp", value: KEY[k.slice(1)] ?? k.slice(1) }] : [{ type: "keyDown", value: KEY[k] ?? k }, { type: "keyUp", value: KEY[k] ?? k }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

/** "Ctrl+Shift+X" as key actions. */
function chord(spec) {
  const parts = spec.split("+");
  const last = parts.pop() || "+";
  const key = /^[A-Z]$/.test(last) ? last.toLowerCase() : last;
  const mods = parts.map((m) => ({ Ctrl: "Control", Shift: "Shift", Alt: "Alt" })[m]);
  return [...mods.map((m) => `+${m}`), key, ...mods.reverse().map((m) => `-${m}`)];
}

/** A menu command by its access keys: Alt+menu, then the items. */
const menu = (app, ...path) => keys(app, ["+Alt", path[0], "-Alt", ...path.slice(1)], 200);

const dialogOpen = (app) => app.eval("!!document.querySelector('.dialog')");
const sourceEditorOpen = (app) => app.eval("!!document.querySelector('.md-source-editor .cm-content')");
const docJSON = (app) => app.eval("JSON.stringify(window.mdedit.controller.pm.doc.toJSON())");
const docText = (app) => app.eval("window.mdedit.controller.active === 'pm' ? window.mdedit.controller.pm.doc.textContent : window.mdedit.controller.cm.doc.toString()");
const errors = (app) => app.eval("(window.__errors ?? []).filter((e) => !/ResizeObserver/.test(e))");

/** A PNG of w × h pixels of one colour. */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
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

/** Launches the app on `file` (null: untitled) and clicks into the document. */
async function start(work, name, file) {
  const env = freshEnv(work, name);
  const app = await App.launch(file, { env });
  await app.ready();
  await sleep(400);
  const at = await app.call(() => {
    const p = document.querySelector(".ProseMirror p, .ProseMirror h1, .ProseMirror li") ?? document.querySelector(".ProseMirror");
    const r = p.getBoundingClientRect();
    return { x: r.left + 8, y: r.top + Math.min(10, r.height / 2) };
  });
  await app.click(at.x, at.y);
  await app.eval("(window.__TS = window.mdedit.pmView.state.selection.constructor, true)");
  return { app, env };
}

/** Puts the caret at the end of the text block holding `word` (or the end of the document). */
function pageCaretAfter({ word, end }) {
  const v = window.mdedit.pmView;
  const doc = v.state.doc;
  let at = null;
  doc.descendants((n, pos) => {
    if (at !== null) return false;
    if (n.isTextblock && (word ? n.textContent.includes(word) : false)) at = end ? pos + 1 + n.content.size : pos + 1 + n.textContent.indexOf(word) + word.length;
    return at === null;
  });
  if (at === null) return false;
  v.dispatch(v.state.tr.setSelection(window.__TS.create(doc, at)));
  v.focus();
  return true;
}

/** Selects the first occurrence of `word`. */
function pageSelectWord({ word }) {
  const v = window.mdedit.pmView;
  const doc = v.state.doc;
  let at = null;
  doc.descendants((n, pos) => {
    if (at !== null) return false;
    if (n.isText && n.text.includes(word)) at = pos + n.text.indexOf(word);
    return at === null;
  });
  if (at === null) return false;
  v.dispatch(v.state.tr.setSelection(window.__TS.create(doc, at, at + word.length)));
  v.focus();
  return true;
}

/** A paste event with this DataTransfer content, as WebView2 delivers one (no system clipboard). */
function pagePaste({ text, html, png64, plain, lone }) {
  const v = window.mdedit.pmView;
  // Half a surrogate pair does not travel through WebDriver: made here.
  if (lone) [text, html] = [text, html].map((x) => x?.replace(/LONE/g, String.fromCharCode(0xd800)));
  const dt = new DataTransfer();
  if (html) dt.setData("text/html", html);
  if (text) dt.setData("text/plain", text);
  if (png64) {
    const bin = atob(png64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    dt.items.add(new File([bytes], "image.png", { type: "image/png" }));
  }
  if (plain) v.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "V", code: "KeyV", ctrlKey: true, shiftKey: true, bubbles: true }));
  v.focus();
  v.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  return true;
}

/** A copy event of the selection; what the page put into it. */
function pageCopy() {
  const v = window.mdedit.pmView;
  const dt = new DataTransfer();
  v.dom.dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }));
  return { html: dt.getData("text/html"), text: dt.getData("text/plain") };
}

/** The renderer GitHub uses (cmark-gfm), if built; else micromark with GFM (milestone 7 report §2). */
function renderer() {
  const exe = process.env.MDEDIT_CMARK_GFM;
  if (exe && existsSync(exe)) {
    const version = execFileSync(exe, ["--version"], { encoding: "utf8" }).split(/\r?\n/)[0].trim();
    return { name: version, render: (md) => execFileSync(exe, ["-e", "table", "-e", "strikethrough", "-e", "autolink", "-e", "tasklist", "-e", "tagfilter", "-e", "footnotes", "--unsafe", "--github-pre-lang"], { input: md, encoding: "utf8" }) };
  }
  return null;
}

// ---- 1. node views, images and the protocol ----------------------------------------------------

const RENDER_DOC = [
  "---",
  "title: Render check",
  "---",
  "",
  "# Render",
  "",
  "Inline $x^2 + y^2$ formula and a footnote[^1].",
  "",
  "$$",
  "\\frac{a}{b}",
  "$$",
  "",
  "```mermaid",
  "flowchart TD",
  "  A --> B",
  "```",
  "",
  "```rust",
  "fn main() { let x = 1; }",
  "```",
  "",
  "```mermaid",
  "%%{init: {\"flowchart\": {\"htmlLabels\": true}}}%%",
  "flowchart TD",
  "  X[\"<img src='REMOTE/m.png'> label\"] --> Y",
  "```",
  "",
  "<div><p>Safe <b>html</b></p><img src=\"images/ok.png\" alt=\"htmlimg\"><img src=x onerror=\"window.__pwned=1\"><script>window.__pwned=2</script><a href=\"javascript:alert(1)\">bad</a></div>",
  "",
  "![local](images/ok.png) ![missing](images/missing.png) ![text](images/fake.png) ![remote](REMOTE/r.png)",
  "",
  "<img src=\"file:///C:/Windows/win.ini\" alt=\"winini\">",
  "",
  "| a | b |",
  "|:--|--:|",
  "| 1 | 2 |",
  "",
  "- [ ] task",
  "",
  "[^1]: The note.",
  "",
].join("\r\n");

export async function render(work, log) {
  live = log;
  const results = [];
  // A server on 127.0.0.1 stands in for a remote image host.
  let served = 0;
  const server = createServer((req, res) => {
    served++;
    res.writeHead(200, { "Content-Type": "image/png" });
    res.end(png(4, 4, [0, 0, 255]));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const remote = `http://127.0.0.1:${server.address().port}`;
  const dir = join(work, "render");
  mkdirSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "images", "ok.png"), png(8, 8, [0, 160, 0]));
  writeFileSync(join(dir, "images", "fake.png"), "not an image, a text file named .png");
  const file = join(dir, "render.md");
  writeFileSync(file, RENDER_DOC.replace(/REMOTE/g, remote));
  const { app } = await start(work, "render", file);
  try {
    await sleep(2500);
    const r = await app.call(() => {
      const q = (s) => document.querySelector(s);
      const img = (alt) => document.querySelector(`.ProseMirror img[alt="${alt}"]`);
      return {
        katexInline: !!q(".md-math-inline .katex"),
        katexBlock: !!q(".md-math-block .katex-display, .md-math-block .katex"),
        mermaid: !!q(".md-diagram svg"),
        colours: document.querySelectorAll(".ProseMirror pre .pl-k").length,
        htmlRendered: q(".md-html-block b")?.textContent ?? null,
        scripts: document.querySelectorAll(".ProseMirror script").length,
        onerror: !!q(".ProseMirror [onerror]"),
        jsLink: !!q('.ProseMirror a[href^="javascript"]'),
        pwned: window.__pwned ?? null,
        localLoaded: (img("local")?.naturalWidth ?? 0) > 0,
        localSrc: img("local")?.getAttribute("src") ?? null,
        missing: [...document.querySelectorAll(".md-image-missing")].map((e) => e.textContent),
        frontMatter: q(".md-front-matter .md-fm-toggle")?.getAttribute("aria-expanded") ?? null,
        remoteBar: !!q('[data-bar="remote"]'),
        alignRight: q(".ProseMirror td:nth-child(2)")?.style.textAlign ?? null,
        checkbox: !!q(".ProseMirror li.task-list-item input[type=checkbox]"),
        diagramLeaks: document.querySelectorAll(".md-diagram svg foreignObject, .md-diagram svg img, .md-diagram svg image").length,
        diagrams: document.querySelectorAll(".md-diagram svg").length,
        htmlImg: { w: img("htmlimg")?.naturalWidth ?? 0, src: img("htmlimg")?.getAttribute("src") ?? null },
      };
    });
    check(results, "KaTeX draws the inline formula and the formula block (MD-1)", r.katexInline && r.katexBlock, JSON.stringify(r));
    check(results, "Mermaid draws the diagram (MD-2)", r.mermaid, JSON.stringify(r));
    check(results, "the code block is coloured with GitHub's pl-* classes (CM-6)", r.colours > 0, r.colours);
    check(results, "an HTML block is shown sanitized: its markup, no script, no event handler, no javascript: link (MD-4, NF-3)", r.htmlRendered === "html" && r.scripts === 0 && !r.onerror && !r.jsLink && r.pwned === null, JSON.stringify(r));
    check(results, "review F3: an image in an HTML block loads through the image protocol", r.htmlImg.w > 0 && (r.htmlImg.src ?? "").startsWith("http://mdimg.localhost/local?src="), JSON.stringify(r.htmlImg));
    check(results, "review F6: a diagram whose directive asks for HTML labels is drawn without them (no foreignObject, no img)", r.diagrams === 2 && r.diagramLeaks === 0, JSON.stringify(r));
    check(results, "a local image loads through the image protocol (IMG-1)", r.localLoaded && /^http:\/\/mdimg\.localhost\/local\?src=/.test(r.localSrc), JSON.stringify(r));
    check(results, "a missing image, a non-image file named .png and a file:/// path to a non-image show a placeholder with the alt text (IMG-1, §9.1)", ["missing", "text", "winini"].every((a) => r.missing.includes(a)), JSON.stringify(r.missing));
    check(results, "the remote image is blocked: placeholder, the bar, no request (IMG-6)", r.remoteBar && r.missing.includes("remote") && served === 0, `${JSON.stringify(r)} served=${served}`);
    check(results, "front matter is a collapsed Metadata block (MD-3)", r.frontMatter === "false", r.frontMatter);
    check(results, "table column alignment is shown (GFM-1)", r.alignRight === "right", r.alignRight);
    // Load remote images: the bar's button.
    const btn = await app.browser.$(`[data-bar="remote"] button[data-action="button.loadRemote"]`);
    await btn.click();
    const loaded = await waitFor(() => app.eval(`(document.querySelector('.ProseMirror img[alt="remote"]')?.naturalWidth ?? 0) > 0`), 8000);
    check(results, "\"Load remote images\" fetches it through Rust and shows it (IMG-6)", loaded && served >= 1, `served=${served}`);
    // A task box is clicked: the item is done, one undo entry.
    const box = await app.call(() => {
      const input = document.querySelector(".ProseMirror li.task-list-item input");
      input.scrollIntoView({ block: "center" });
      const r = input.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await app.click(box.x, box.y);
    const done = await app.eval("window.mdedit.controller.pm.doc.lastChild.type.name === 'footnote_def' && JSON.stringify(window.mdedit.controller.pm.doc.toJSON()).includes('\"checked\":true')");
    await keys(app, chord("Ctrl+Z"));
    const undone = await app.eval("!JSON.stringify(window.mdedit.controller.pm.doc.toJSON()).includes('\"checked\":true')");
    check(results, "a click on a task box checks it; Ctrl+Z takes it back (GFM-2)", done && undone, `${done} ${undone}`);
    // Review CF2: a theme switch draws the diagrams again in the new theme (the app's own setting,
    // in the test settings folder), and back.
    const diagramSvg = () => app.eval("[...document.querySelectorAll('.md-diagram svg')].map((s) => s.outerHTML).join('|')");
    const light = await diagramSvg();
    await app.eval(`window.mdedit.shell.setSettings({ theme: "dark" }).then(() => true)`);
    const darkDrawn = await waitFor(async () => (await diagramSvg()) !== light && (await diagramSvg()).length > 0, 8000);
    await app.eval(`window.mdedit.shell.setSettings({ theme: "light" }).then(() => true)`);
    const lightAgain = await waitFor(async () => (await diagramSvg()) === light, 8000);
    check(results, "review CF2: a theme switch draws the diagrams again in the new theme, and back", darkDrawn && lightAgain, `${darkDrawn} ${lightAgain}`);
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
    server.close();
  }
  return results;
}

// ---- 2. security limits ------------------------------------------------------------------------

export async function security(work, log) {
  live = log;
  const results = [];
  const dir = join(work, "security");
  mkdirSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "images", "ok.png"), png(4, 4, [200, 0, 0]));
  const file = join(dir, "sec.md");
  writeFileSync(file, "# Security\r\n\r\nText.\r\n");
  const { app } = await start(work, "security", file);
  try {
    const r = await app.call(async () => {
      const load = (src) =>
        new Promise((done) => {
          const img = new Image();
          img.onload = () => done(`loaded ${img.naturalWidth}`);
          img.onerror = () => done("error");
          img.src = src;
          setTimeout(() => done("timeout"), 4000);
        });
      const P = "http://mdimg.localhost/local?src=";
      let fetched;
      try {
        const res = await fetch(`${P}images/ok.png`);
        fetched = `status ${res.status}`;
      } catch (e) {
        fetched = `refused: ${e.name}`;
      }
      return {
        ok: await load(`${P}images/ok.png`),
        winini: await load(`${P}${encodeURIComponent("C:\\Windows\\win.ini")}`),
        hosts: await load(`${P}${encodeURIComponent("C:/Windows/System32/drivers/etc/hosts")}`),
        unc: await load(`${P}${encodeURIComponent("\\\\192.0.2.1\\share\\a.png")}`),
        device: await load(`${P}${encodeURIComponent("\\\\.\\PhysicalDrive0")}`),
        remoteNotAllowed: await load(`http://mdimg.localhost/remote?u=${encodeURIComponent("http://192.0.2.1/a.png")}`),
        direct: await load("http://192.0.2.1/a.png"),
        asset: await load("http://asset.localhost/C%3A%2FWindows%2Fwin.ini"),
        fileUrl: await load("file:///C:/Windows/win.ini"),
        fetched,
        fsPlugin: await window.__TAURI_INTERNALS__.invoke("plugin:fs|read_text_file", { path: "C:\\Windows\\win.ini" }).then(() => "read", (e) => `refused: ${String(e).slice(0, 80)}`),
        imageImport: await window.__TAURI_INTERNALS__.invoke("image_import", { request: { token: "C:\\Windows\\win.ini", mode: "link" } }).then((x) => JSON.stringify(x), (e) => `refused: ${JSON.stringify(e)}`),
        csp: document.querySelector("meta[http-equiv='Content-Security-Policy']")?.getAttribute("content") ?? null,
      };
    });
    check(results, "an image of the document's folder loads through the protocol", r.ok.startsWith("loaded"), r.ok);
    check(results, "the protocol serves no file that is not an image (win.ini, hosts)", r.winini === "error" && r.hosts === "error", JSON.stringify(r));
    check(results, "UNC and device paths are refused (no network access from a document)", r.unc === "error" && r.device === "error", JSON.stringify(r));
    check(results, "a remote image is refused until allowed; the page cannot load one directly (CSP)", r.remoteNotAllowed === "error" && r.direct === "error", JSON.stringify(r));
    check(results, "the asset protocol and file: URLs give the page nothing", r.asset === "error" && r.fileUrl === "error", JSON.stringify(r));
    check(results, "scripts cannot read through the image protocol (connect-src)", r.fetched.startsWith("refused"), r.fetched);
    check(results, "the page has no file-system plugin and cannot name a file to import", r.fsPlugin.startsWith("refused") && r.imageImport.startsWith("refused") && r.imageImport.includes("no-image"), `${r.fsPlugin} ${r.imageImport}`);
    // SP-2 (security fix round, 2026-11-15): allowing web images never opens another computer's share.
    await app.invoke("images_allow_remote");
    const unc2 = await app.call(
      (src) =>
        new Promise((done) => {
          const img = new Image();
          img.onload = () => done("loaded");
          img.onerror = () => done("error");
          img.src = src;
          setTimeout(() => done("timeout"), 4000);
        }),
      `http://mdimg.localhost/local?src=${encodeURIComponent("\\\\192.0.2.1\\share\\b.png")}&e=1`,
    );
    check(results, "SP-2: after Load web images, a UNC image of another computer is still refused", unc2 === "error", unc2);
  } finally {
    await app.close();
  }
  return results;
}

// ---- 3. the feature document, written from scratch ("Ends with") --------------------------------

/** The structure the feature document must have on GitHub, checked on the rendered HTML. */
function githubChecks(html, saved) {
  const has = (re) => re.test(html);
  return [
    ["front matter: exactly ---, title, --- at the top (MD-3)", /^---\r\ntitle: Feature tour\r\n---\r\n/.test(saved)],
    ["headings 1 to 6 (CM-1)", has(/<h1>Feature tour<\/h1>/) && has(/<h2>Lists and quotes<\/h2>/) && has(/<h3>Level three<\/h3>/) && has(/<h4>Level four<\/h4>/) && has(/<h5>Level five<\/h5>/) && has(/<h6>Level six<\/h6>/)],
    ["an escape where syntax would be read (CM-12)", has(/<p>Literal \*stars\* here<\/p>/) && /Literal \\\*stars\\\* here/.test(saved)],
    ["a second alert type: [!TIP] (MD-7)", has(/<blockquote>\s*<p>\[!TIP\]\nA tip\.<\/p>\s*<\/blockquote>/)],
    ["a new document ends with a line ending (F-4, B7; review F13)", saved.endsWith("\r\n")],
    ["bold, italic, bold+italic (CM-4)", has(/<strong>bold<\/strong>/) && has(/<em>italic<\/em>/) && (has(/<strong><em>both<\/em><\/strong>/) || has(/<em><strong>both<\/strong><\/em>/))],
    ["strikethrough (GFM-3)", has(/<del>struck<\/del>/)],
    ["inline code (CM-5)", has(/<code>code<\/code>/)],
    ["underline, subscript, superscript kept as HTML tags (CMD-2, CMD-3)", has(/<ins>under<\/ins>/) && has(/H<sub>2<\/sub>O/) && has(/x<sup>3<\/sup>/)],
    ["hard line break (CM-3)", has(/<br \/>/)],
    ["link (CM-10) and extended autolink (GFM-4)", has(/<a href="https:\/\/example\.com">link<\/a>/) && has(/<a href="http:\/\/www\.example\.org">www\.example\.org<\/a>/)],
    ["text that looks like syntax stays text (CM-12)", has(/2 \* 3 = 6/)],
    ["inline math written $…$ (MD-1)", has(/\$a\^2\+b\^2=c\^2\$/)],
    ["footnote reference and its definition (GFM-5)", has(/<sup class="footnote-ref"><a href="#fn-1"/) && has(/<li id="fn-1">\s*<p>A footnote\./)],
    ["bullet list with a nested item (CM-8)", has(/<ul>\s*<li>First<\/li>\s*<li>Second\s*<ul>\s*<li>Nested<\/li>\s*<\/ul>\s*<\/li>\s*<li>Third<\/li>\s*<\/ul>/)],
    ["numbered list (CM-8)", has(/<ol>\s*<li>One<\/li>\s*<li>Two<\/li>\s*<\/ol>/)],
    ["task list, one item done (GFM-2)", has(/<input type="checkbox" disabled="" \/> Open task/) && has(/<input type="checkbox" checked="" disabled="" \/> Done task/)],
    ["quote with a nested quote (CM-7)", has(/<blockquote>\s*<p>Quoted<\/p>\s*<blockquote>\s*<p>Nested quote<\/p>\s*<\/blockquote>\s*<\/blockquote>/)],
    ["alert: a quote whose first line is [!WARNING] alone (MD-7; GitHub draws it as an alert)", has(/<blockquote>\s*<p>\[!WARNING\]\nCareful here\.<\/p>\s*<\/blockquote>/)],
    ["code block with its language (CM-6, CMD-16)", has(/<pre lang="rust"><code>fn main\(\) \{\n {4}println!\(&quot;hi&quot;\);\n\}\n<\/code><\/pre>/)],
    ["code block from typed ``` (§5.3)", has(/<pre lang="js"><code>let x = 1;\n<\/code><\/pre>/)],
    ["table with column alignment (GFM-1, CMD-14)", has(/<th>Name<\/th>\s*<th align="right">Value<\/th>/) && has(/<td>alpha<\/td>\s*<td align="right">1<\/td>/) && has(/<td>beta<\/td>\s*<td align="right">2<\/td>/)],
    ["horizontal rule (CM-9)", has(/<hr \/>/)],
    ["image with a width as <img> (IMG-4), image without as Markdown (CM-11)", has(/<img src="images\/[^"]+\.png" alt="Logo" width="64" title="The logo"( \/)?>/) && has(/<img src="images\/[^"]+\.png" alt="Again" \/>/)],
    ["pasted screenshot saved as images/image-….png (IMG-2)", has(/<img src="images\/image-\d{8}-\d{6}(-\d+)?\.png" alt="image" \/>/)],
    // (cmark-gfm reads `\,` as an escaped comma; GitHub's math reads the source.)
    ["math block written $$ … $$ (MD-1)", has(/<p>\$\$\n\\int_0\^1 x\\?,dx = \\frac\{1\}\{2\}\n\$\$<\/p>/) && /\$\$\r\n\\int_0\^1 x\\,dx = \\frac\{1\}\{2\}\r\n\$\$/.test(saved)],
    ["Mermaid diagram as a mermaid fence (MD-2, CMD-20)", has(/<pre lang="mermaid"><code>flowchart TD/)],
  ];
}

export async function document(work, log, evidence) {
  live = log;
  const results = [];
  const dir = join(work, "feature");
  mkdirSync(dir, { recursive: true });
  const logo = join(dir, "logo.png");
  writeFileSync(logo, png(32, 16, [9, 105, 218]));
  const file = join(dir, "feature-tour.md");
  const { app } = await start(work, "feature", null);
  const step = async (name, f) => {
    try {
      await f();
    } catch (e) {
      check(results, `step: ${name}`, false, e?.stack ?? e);
      throw e;
    }
  };
  try {
    // Front matter (CMD-23): Insert > Front Matter, its editor opens with the template selected.
    await step("front matter", async () => {
      await menu(app, "i", "r");
      await waitFor(() => sourceEditorOpen(app));
      await app.type("title: Feature tour");
      await keys(app, ["Escape"]);
      await keys(app, ["Down"]);
    });
    // Heading (Ctrl+1) and a paragraph with every inline format.
    await step("heading and inline formats", async () => {
      await keys(app, chord("Ctrl+1"));
      await app.type("Feature tour\n");
      await app.type("Text with ");
      await keys(app, chord("Ctrl+B"));
      await app.type("bold");
      await keys(app, chord("Ctrl+B"));
      await app.type(", *italic*, ");
      await keys(app, chord("Ctrl+B"));
      await keys(app, chord("Ctrl+I"));
      await app.type("both");
      await keys(app, chord("Ctrl+I"));
      await keys(app, chord("Ctrl+B"));
      await app.type(", ");
      await keys(app, chord("Ctrl+Shift+X"));
      await app.type("struck");
      await keys(app, chord("Ctrl+Shift+X"));
      await app.type(", `code`, ");
      await keys(app, chord("Ctrl+U"));
      await app.type("under");
      await keys(app, chord("Ctrl+U"));
      await app.type(", H");
      await menu(app, "o", "p");
      await app.type("2");
      await menu(app, "o", "p");
      await app.type("O, x");
      await menu(app, "o", "r");
      await app.type("3");
      await menu(app, "o", "r");
      await app.type(".");
      await keys(app, chord("Shift+Enter"));
      await app.type("A [link](https://example.com) and www.example.org, and 2 * 3 = 6");
      // Footnote (CMD-18): the reference here, the definition at the end.
      await menu(app, "i", "f");
      await app.type(" and ");
      // Inline formula (CMD-19): its editor opens with the template selected; Enter commits.
      await menu(app, "i", "m", "i");
      await waitFor(() => sourceEditorOpen(app));
      await app.type("a^2+b^2=c^2");
      await keys(app, ["Enter"]);
      await keys(app, ["End"]);
      await app.type(".\n");
    });
    // Lists, task list, quotes (typing rules, §5.3).
    await step("lists and quotes", async () => {
      // Headings 3 to 6 (Ctrl+3 … Ctrl+6; review F15).
      for (const [n, text] of [[3, "Level three"], [4, "Level four"], [5, "Level five"], [6, "Level six"]]) {
        await keys(app, chord(`Ctrl+${n}`));
        await app.type(`${text}\n`);
      }
      // An escape (CM-12): typed syntax with "Convert Markdown as I type" off is text, written escaped.
      await app.invoke("settings_set", { patch: { convertTyping: false } });
      await sleep(300);
      await app.type("Literal *stars* here\n");
      await app.invoke("settings_set", { patch: { convertTyping: true } });
      await sleep(300);
      await keys(app, chord("Ctrl+2"));
      await app.type("Lists and quotes\n");
      await app.type("- First\nSecond\n");
      await keys(app, ["Tab"]);
      await app.type("Nested\n");
      await keys(app, chord("Shift+Tab"));
      await app.type("Third\n\n");
      await app.type("1. One\nTwo\n\n");
      await app.type("- [ ] Open task\nDone task\n\n");
      await app.type("> Quoted\n> Nested quote\n\n\n");
      // The second task is done: a click on its box (GFM-2).
      const box = await app.call(() => {
        const li = [...document.querySelectorAll(".ProseMirror li.task-list-item")].find((l) => l.textContent.includes("Done task"));
        li.scrollIntoView({ block: "center" });
        const r = li.querySelector("input").getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await app.click(box.x, box.y);
    });
    // Alert (CMD-21) and its type (the alert's context-menu command).
    await step("alert", async () => {
      await keys(app, ["Enter", "Up"]);
      await menu(app, "i", "a");
      await app.type("Careful here.");
      await app.eval(`(() => { const s = window.mdedit.shell; const st = window.mdedit.controller.pm; const $f = st.selection.$from; s.target = { alert: $f.before(1) }; return s.run("alert.warning", true); })()`);
      await keys(app, ["Down"]);
      // A second alert type (review F15).
      await keys(app, ["Enter", "Up"]);
      await menu(app, "i", "a");
      await app.type("A tip.");
      await app.eval(`(() => { const s = window.mdedit.shell; const st = window.mdedit.controller.pm; const $f = st.selection.$from; s.target = { alert: $f.before(1) }; return s.run("alert.tip", true); })()`);
      await keys(app, ["Down"]);
    });
    // Code blocks: Insert > Code Block with the language picker (CMD-16), and typed ```js (§5.3).
    await step("code blocks", async () => {
      await keys(app, ["Enter", "Up"]);
      await menu(app, "i", "c");
      await waitFor(() => dialogOpen(app));
      await app.type("rust");
      await keys(app, ["Enter"]);
      await app.type('fn main() {\n    println!("hi");\n}');
      await keys(app, chord("Ctrl+Enter"));
      await app.type("```js\nlet x = 1;");
      await keys(app, chord("Ctrl+Enter"));
    });
    // Table (CMD-14): the grid picker by keys, cells by Tab, column alignment from the Format menu.
    await step("table", async () => {
      await keys(app, ["Enter", "Up"]);
      await menu(app, "i", "t");
      await waitFor(() => dialogOpen(app));
      await keys(app, ["Left"]);
      await keys(app, ["Enter"]);
      for (const [i, cell] of ["Name", "Value", "alpha", "1", "beta", "2"].entries()) {
        if (i > 0) await keys(app, ["Tab"]);
        await app.type(cell);
      }
      await menu(app, "o", "e", "g");
      await keys(app, ["Down"]);
    });
    // Horizontal rule (CMD-17).
    await step("rule", async () => {
      await menu(app, "i", "h");
    });
    // Images (IMG-4): a chosen file copied into the images folder (the untitled document is saved
    // first, IMG-3), with a width; the same file again by its address, without one.
    await step("images", async () => {
      await app.invoke("e2e_dialog_answer", { answer: { paths: [logo] } });
      await app.invoke("e2e_dialog_answer", { answer: { path: file } });
      await menu(app, "i", "i");
      await waitFor(() => dialogOpen(app));
      await keys(app, chord("Alt+B"), 600);
      await keys(app, chord("Alt+A"));
      await app.type("Logo");
      await keys(app, chord("Alt+W"));
      await app.type("64");
      await keys(app, chord("Alt+T"));
      await app.type("The logo");
      await keys(app, ["Enter"], 400);
      // IMG-3: Save the document first.
      await waitFor(() => app.eval("document.querySelector('.dialog h2')?.textContent === 'Save the document first'"));
      await keys(app, chord("Alt+A"), 1500);
      await waitFor(() => app.eval("!document.querySelector('.dialog')"), 5000);
      await app.idle();
      const src = await app.eval("(() => { let s = null; window.mdedit.controller.pm.doc.descendants((n) => { if (n.type.name === 'image') s = n.attrs.src; }); return s; })()");
      await app.type(" ");
      await menu(app, "i", "i");
      await waitFor(() => dialogOpen(app));
      await app.type(src);
      await keys(app, chord("Alt+A"));
      await app.type("Again");
      await keys(app, ["Enter"], 400);
      // A pasted screenshot (IMG-2): a paste event with a PNG file.
      await app.type(" ");
      await app.call(pagePaste, { png64: png(20, 10, [255, 128, 0]).toString("base64") });
      await waitFor(() => app.eval("JSON.stringify(window.mdedit.controller.pm.doc.toJSON()).includes('images/image-')"), 5000);
      await keys(app, ["End"]);
      await app.type("\n");
    });
    // Formula block and diagram (CMD-19, CMD-20).
    await step("formula block and diagram", async () => {
      await keys(app, ["Enter", "Up"]);
      await menu(app, "i", "m", "b");
      await waitFor(() => sourceEditorOpen(app));
      await app.type("\\int_0^1 x\\,dx = \\frac{1}{2}");
      await keys(app, ["Escape"]);
      await keys(app, ["Down"]);
      await keys(app, ["Enter", "Up"]);
      await menu(app, "i", "d");
      await waitFor(() => sourceEditorOpen(app));
      await keys(app, ["Escape"]);
    });
    // The footnote's text, at the end of the document.
    await step("footnote text", async () => {
      await keys(app, chord("Ctrl+End"));
      await app.type("A footnote.");
    });
    await keys(app, chord("Ctrl+S"), 300);
    await app.idle();
    await sleep(500);
    const title = await app.title();
    check(results, "the document is saved (title without *)", /^feature-tour\.md - MDEdit$/.test(title), title);
    const saved = readFileSync(file, "utf8");
    const images = existsSync(join(dir, "images")) ? readdirSync(join(dir, "images")) : [];
    check(results, "the chosen image was copied and the pasted one saved into ./images/ (IMG-2)", images.includes("logo.png") && images.some((n) => /^image-\d{8}-\d{6}(-\d+)?\.png$/.test(n)), images.join(", "));
    const r = renderer();
    check(results, "GitHub's renderer is available (cmark-gfm; set MDEDIT_CMARK_GFM)", !!r, "MDEDIT_CMARK_GFM is not set or does not exist");
    if (r) {
      // GitHub cuts the front matter off before rendering (and shows it as a table); its bytes are
      // checked on their own (as the contract's `equivalent_to` does, B14).
      const html = r.render(saved.replace(/^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)\r?\n/, ""));
      if (evidence) {
        writeFileSync(join(evidence, "feature-tour.md"), saved);
        writeFileSync(join(evidence, "feature-tour.cmark-gfm.html"), `<!-- ${r.name} -->\n${html}`);
        for (const n of images) writeFileSync(join(evidence, n), readFileSync(join(dir, "images", n)));
      }
      log(`  renderer: ${r.name}`);
      for (const [name, ok] of githubChecks(html, saved)) check(results, `on GitHub (${r.name}): ${name}`, ok, `saved:\n${saved}\n---\nhtml:\n${html}`);
    }
    // The file reopens as the same document, with no fidelity warning.
    const before = await docJSON(app);
    await app.close();
    const again = await start(work, "feature-reopen", file);
    try {
      // Empty paragraphs have no Markdown form (the emitter skips them, ARCHITECTURE §4.7): not compared (review F4).
      const outline = await again.app.eval("(() => { const out = []; window.mdedit.controller.pm.doc.forEach((n) => { if (!(n.type.name === 'paragraph' && n.childCount === 0)) out.push(n.type.name); }); return out.join(' '); })()");
      const wanted = JSON.parse(before).content.filter((n) => !(n.type === "paragraph" && !n.content?.length)).map((n) => n.type).join(" ");
      check(results, "the saved file reopens with every block in place", outline === wanted, `${outline}\nvs\n${wanted}`);
      check(results, "no errors in the page", (await errors(again.app)).length === 0, JSON.stringify(await errors(again.app)));
      if (evidence) writeFileSync(join(evidence, "feature-tour.png"), await again.app.screenshot());
    } finally {
      await again.app.close();
    }
  } catch (e) {
    check(results, "the feature document was written", false, e?.stack ?? e);
    await app.close();
  }
  return results;
}

// ---- helpers for the sections below -------------------------------------------------------------

/** Opens `text` (LF lines, written as CRLF) as a file of its own. */
async function startWith(work, name, text, extra = {}) {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.md`);
  writeFileSync(file, text.replace(/\n/g, "\r\n"));
  for (const [rel, bytes] of Object.entries(extra)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), bytes);
  }
  const { app, env } = await start(work, name, file);
  return { app, env, dir, file };
}

async function saveNow(app, file) {
  await keys(app, chord("Ctrl+S"), 300);
  await app.idle();
  await sleep(300);
  return readFileSync(file, "utf8");
}

const caretAfter = (app, word, end = false) => app.call(pageCaretAfter, { word, end });
const selectWord = (app, word) => app.call(pageSelectWord, { word });
const pasteEvent = async (app, data) => {
  await app.call(pagePaste, data);
  await sleep(600);
  await app.idle();
};

// ---- 4. paste (CMD-10, §6.7) -------------------------------------------------------------------

const PASTE_DOC = "# Paste\n\nRICH:\n\nWORD:\n\nGDOCS:\n\nMD:\n\nPLAIN:\n\nLINKME here.\n\n```\nCODE:\n```\n\nMENU:\n\nDATA:\n";

export async function paste(work, log) {
  live = log;
  const results = [];
  const { app, dir, file } = await startWith(work, "paste", PASTE_DOC);
  try {
    // Rich content from a browser: what Markdown can hold is kept, colours and sizes are dropped,
    // underline, subscript and superscript become their tags; a ragged table becomes a grid.
    await caretAfter(app, "RICH:", true);
    await keys(app, ["Enter"]);
    const before = await docJSON(app);
    await pasteEvent(app, {
      html: '<meta charset="utf-8"><p>From <b>web</b> with <span style="color:red;font-size:20px;font-family:Comic Sans MS">colour</span>, <u>under</u>, H<sub>2</sub>O, x<sup>2</sup>, <a href="https://a.example/">a link</a>, <code>code</code>, <span style="font-weight:700">heavy</span>, <span style="font-style:italic">slanted</span>.</p><ul><li>one</li><li>two</li></ul><table><tr><th>h1</th><th>h2</th></tr><tr><td>c1</td></tr></table>',
      text: "From web with colour",
    });
    const oneStep = await (async () => {
      const after = await docJSON(app);
      await keys(app, chord("Ctrl+Z"));
      const undone = (await docJSON(app)) === before;
      await keys(app, chord("Ctrl+Y"));
      return after !== before && undone && (await docJSON(app)) === after;
    })();
    check(results, "a paste is one undo entry", oneStep);
    // Word: list paragraphs become a list.
    await caretAfter(app, "WORD:", true);
    await keys(app, ["Enter"]);
    await pasteEvent(app, {
      html: "<!--[if gte mso 9]><xml><o:OfficeDocumentSettings></o:OfficeDocumentSettings></xml><![endif]--><p class=MsoListParagraphCxSpFirst style='margin-left:.5in;mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>1.<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp; </span></span>Alpha<o:p></o:p></p><p class=MsoListParagraphCxSpLast style='margin-left:.5in;mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>2.<span>&nbsp; </span></span>Beta<o:p></o:p></p>",
      text: "1. Alpha\n2. Beta",
    });
    // Google Docs: the wrapper's <b style="font-weight:normal"> is not bold.
    await caretAfter(app, "GDOCS:", true);
    await keys(app, ["Enter"]);
    await pasteEvent(app, { html: '<b style="font-weight:normal;" id="docs-internal-guid-1a2b"><span style="font-weight:700">Bold GD</span><span style="font-weight:400"> plain GD</span></b>', text: "Bold GD plain GD" });
    // Plain text is Markdown.
    await caretAfter(app, "MD:", true);
    await keys(app, ["Enter"]);
    await pasteEvent(app, { text: "## Pasted heading\n\n- [x] done item\n- [ ] open item\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n" });
    // Ctrl+Shift+V: literal.
    await caretAfter(app, "PLAIN:", true);
    await keys(app, ["Enter"]);
    await pasteEvent(app, { text: "**not bold** and # no heading", plain: true });
    // A URL pasted over a selection makes a link (GitHub).
    await selectWord(app, "LINKME");
    await pasteEvent(app, { text: "https://link.example/x" });
    // In a code block: literal.
    await caretAfter(app, "CODE:", true);
    await pasteEvent(app, { text: " **x** [y](z)" });
    // Edit > Paste from the menu (the fake clipboard of the e2e build: the user's is not read).
    await app.invoke("e2e_clipboard", { set: { text: "*menu* paste" } });
    await caretAfter(app, "MENU:", true);
    await keys(app, ["Enter"]);
    await menu(app, "e", "p");
    await sleep(600);
    // An image held as a data: URL in pasted HTML is saved as a file.
    await caretAfter(app, "DATA:", true);
    await keys(app, ["Enter"]);
    await pasteEvent(app, { html: `<p>pic <img src="data:image/png;base64,${png(6, 6, [10, 20, 30]).toString("base64")}" alt="inline pic"></p>` });
    await waitFor(() => app.eval("!JSON.stringify(window.mdedit.controller.pm.doc.toJSON()).includes('mdedit-pending')"), 5000);
    const saved = await saveNow(app, file);
    const has = (s) => saved.includes(s);
    check(results, "rich paste keeps bold, links, code, lists (CMD-10)", has("**web**") && has("[a link](https://a.example/)") && has("`code`") && /- one\r\n- two/.test(saved), saved);
    check(results, "rich paste: bold and italic from styles", has("**heavy**") && has("*slanted*"), saved);
    check(results, "rich paste keeps underline, subscript, superscript as tags (CMD-10)", has("<ins>under</ins>") && has("H<sub>2</sub>O") && has("x<sup>2</sup>"), saved);
    check(results, "rich paste drops colours, fonts and sizes", !/color|font|Comic/i.test(saved), saved);
    check(results, "a pasted table is a GFM grid (missing cells added)", /\| h1 +\| h2 +\|\r\n\| -+ +\| -+ +\|\r\n\| c1 +\| +\|/.test(saved), saved);
    check(results, "Word list paragraphs become a list", /1\. Alpha\r\n2\. Beta/.test(saved) && !has("mso"), saved);
    check(results, "Google Docs: only the bold part is bold", has("**Bold GD** plain GD"), saved);
    check(results, "plain text is read as Markdown: heading, task list, table", has("## Pasted heading") && has("- [x] done item") && has("- [ ] open item") && /\| a +\| +b \|/.test(saved), saved);
    check(results, "Ctrl+Shift+V pastes literally (escaped where needed)", has("\\*\\*not bold\\*\\* and # no heading"), saved);
    check(results, "a URL over a selection makes it a link", has("[LINKME](https://link.example/x) here."), saved);
    check(results, "in a code block text is literal", has("CODE: **x** [y](z)"), saved);
    check(results, "Edit > Paste from the menu reads Markdown", has("*menu* paste"), saved);
    const imgs = existsSync(join(dir, "images")) ? readdirSync(join(dir, "images")) : [];
    check(results, "a data: image in pasted HTML is saved into ./images/ and linked", imgs.length === 1 && has(`![inline pic](images/${imgs[0]})`), `${imgs} ${saved}`);
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  return results;
}

// ---- 4b. pasted HTML that claims to be MDEdit's own (BUG-012; NF-3, F-2, F-11) -------------------

const inAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
/** HTML any page can put on the clipboard: MDEdit's mark, and the attributes it wants. */
const forged = (tag, node, md) => `<div data-mdedit="1"><p>before ${node}</p><${tag} data-md-node="${node}" data-md="${inAttr(md)}">shown</${tag}></div>`;
const deepArray = (n) => "[".repeat(n) + "]".repeat(n);
const TOKEN = "$serde_json::private::RawValue";
/** ProseMirror's own clipboard mark: it names nodes, with any attributes, to put around the content. */
const context = (json, content, tag = "div") => `<${tag} data-pm-slice="0 0 ${inAttr(json)}">${content}</${tag}>`;

const HOSTILE = [
  ["an attribute nested 129 deep (258 bytes)", { html: forged("pre", "math_block", `{"tex":${deepArray(129)}}`) }],
  ["two nested RawValue layers", { html: forged("pre", "html_block", JSON.stringify({ src: { [TOKEN]: JSON.stringify({ [TOKEN]: "1" }) } })) }],
  ["half a surrogate pair in an attribute", { html: forged("pre", "math_block", '{"tex":"a \\ud800 b"}') + forged("sup", "footnote_ref", '{"label":"\\udc00"}') }],
  ["an unknown attribute, nested deep", { html: forged("code", "math_inline", `{"tex":"x","evil":${deepArray(300)}}`) }],
  ["__proto__ as a key", { html: forged("pre", "diagram", `{"__proto__":{"src":${deepArray(200)}},"src":{"a":1}}`) }],
  ["an image with every attribute of a wrong type", { html: forged("img", "image", `{"src":${deepArray(140)},"alt":7,"title":{},"width":1e300,"form":[],"raw":true,"label":-1}`) }],
  ["ProseMirror's context with a deep attribute", { html: context(`["blockquote",{"sid":${deepArray(150)}}]`, "<p>quoted</p>") }],
  ["ProseMirror's context that is not a list", { html: context("null", "<p>quoted</p>") }],
  ["200 quotes inside each other", { html: `${"<blockquote>".repeat(200)}<p>deep</p>${"</blockquote>".repeat(200)}` }],
  ["100 quotes inside each other, by ProseMirror's context", { html: context(JSON.stringify(Array.from({ length: 100 }, () => ["blockquote", {}]).flat()), "<p>deep</p>") }],
  ["100 lists inside each other", { html: `${"<ul><li><p>x</p>".repeat(100)}${"</li></ul>".repeat(100)}` }],
  ["100 quotes inside each other, as Markdown text", { text: `${"> ".repeat(100)}deep` }],
  ["half a surrogate pair in pasted HTML", { html: "<p>LONE x LONE</p>", lone: true }],
  ["half a surrogate pair in plain text", { text: "LONE x LONE", lone: true }],
  // The Rust side would ask for a fence of 9 PB. Last, because before the fix it could end the process.
  ["ProseMirror's context: a code block with a fence of 9,007,199,254,740,991", { html: context('["code_block",{"fenceLen":9007199254740991}]', "code", "span") }],
];

/** Whatever is pasted, the document is saved and its recovery copy is written. */
export async function hostilePaste(work, log) {
  live = log;
  const results = [];
  let n = 0;
  const open = () => startWith(work, `hostile${++n}`, "# Hostile\n\nSTART\n");
  let { app, env, file } = await open();
  const copies = () => {
    const root = join(env.MDEDIT_LOCAL_DATA, "recovery");
    return existsSync(root) ? readdirSync(root).map((id) => join(root, id, "content.md")).filter((f) => existsSync(f)).map((f) => readFileSync(f, "utf8")) : [];
  };
  const bars = () => app.eval("[...document.querySelectorAll('.bar')].map((b) => b.textContent).join(' | ')");
  const checkpointNow = () => app.eval("(window.dispatchEvent(new Event('blur')), true)"); // not after 3 s
  try {
    for (const [i, [what, data]] of HOSTILE.entries()) {
      // A mark of its own typed after the paste: it reaches the file and the copy only if the
      // whole document does.
      const mark = `MARK${String.fromCharCode(65 + i)}`;
      await caretAfter(app, "START", true);
      await keys(app, ["Enter"]);
      const before = await docJSON(app);
      await pasteEvent(app, data);
      const pasted = (await docJSON(app)) !== before;
      await caretAfter(app, "START", true);
      await app.type(` ${mark}`);
      await checkpointNow();
      const copied = await waitFor(() => copies().some((c) => c.includes(mark)), 3000);
      check(results, `${what}: pasted, and the recovery copy is written`, pasted && copied, JSON.stringify({ pasted, copies: copies().length }));
      // (Before the fix a save that failed left the editor busy for good.)
      const saved = await saveNow(app, file).then((t) => t.includes(mark), () => false);
      check(results, `${what}: the document is saved`, saved, await bars().catch(String));
      // A document that cannot be saved would fail every case after it: a new window for them.
      if (!saved) {
        await app.close();
        ({ app, env, file } = await open());
      }
    }
    // The raw view: the text is all there is.
    await app.toggle();
    await app.eval(`(() => { const v = window.mdedit.cmView; const dt = new DataTransfer(); dt.setData("text/plain", "RAWMARK " + String.fromCharCode(0xd800)); v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); v.contentDOM.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
    await checkpointNow();
    check(results, "raw view, half a surrogate pair pasted: the recovery copy is written", await waitFor(() => copies().some((c) => c.includes("RAWMARK")), 3000));
    check(results, "raw view, half a surrogate pair pasted: the document is saved", (await saveNow(app, file)).includes("RAWMARK"), await bars());
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  return results;
}

// ---- 5. copy as Markdown (§6.7) ----------------------------------------------------------------

const COPY_DOC = "# Copy\n\nSome **bold** and [a link](https://c.example/) here with $x^2$ and a note[^1].\n\n- item ONE\n- item TWO\n\n| h | k |\n|---|---|\n| v | w |\n\n[^1]: Note.\n";

export async function copy(work, log) {
  live = log;
  const results = [];
  const { app, file } = await startWith(work, "copy", COPY_DOC);
  try {
    const clip = () => app.invoke("e2e_clipboard", {});
    // A paragraph part with formatting: Markdown on the clipboard (CRLF, as Windows text is).
    await app.call(({ from, to }) => {
      const v = window.mdedit.pmView;
      const doc = v.state.doc;
      let a = null;
      let b = null;
      doc.descendants((n, pos) => {
        if (n.isText && a === null && n.text.includes(from)) a = pos + n.text.indexOf(from);
        if (n.isText && n.text.includes(to)) b = pos + n.text.indexOf(to) + to.length;
      });
      v.dispatch(v.state.tr.setSelection(window.__TS.create(doc, a, b)));
      return true;
    }, { from: "Some", to: " here" });
    const ev = await app.call(pageCopy);
    await sleep(500);
    let c = await clip();
    check(results, "copy puts Markdown on the clipboard: bold and link as written", c.text === "Some **bold** and [a link](https://c.example/) here", JSON.stringify(c));
    check(results, "copy also puts the editor's HTML (with real links) on the clipboard", /<strong>bold<\/strong>/.test(c.html ?? "") && /href="https:\/\/c\.example\/"/.test(c.html ?? "") && ev.html.includes("data-mdedit"), JSON.stringify(c));
    // A word in a list item is the word.
    await selectWord(app, "ONE");
    await app.call(pageCopy);
    await sleep(400);
    c = await clip();
    check(results, "a word copied from a list item is just the word", c.text === "ONE", JSON.stringify(c));
    // Whole blocks: the list, as Markdown in the document's style.
    await app.call(() => {
      const v = window.mdedit.pmView;
      const doc = v.state.doc;
      let a = null;
      let b = null;
      doc.descendants((n, pos) => {
        if (n.type.name === "bullet_list") [a, b] = [pos, pos + n.nodeSize];
        return a === null;
      });
      v.dispatch(v.state.tr.setSelection(window.__TS.create(doc, a + 3, b - 3)));
      return true;
    });
    await app.call(pageCopy);
    await sleep(400);
    c = await clip();
    check(results, "two list items copy as a Markdown list", c.text === "- item ONE\r\n- item TWO", JSON.stringify(c));
    // Copy and paste back inside MDEdit: a formula and a footnote reference stay what they are.
    await app.call(({ from, to }) => {
      const v = window.mdedit.pmView;
      const doc = v.state.doc;
      let a = null;
      let b = null;
      doc.descendants((n, pos) => {
        if (n.isText && a === null && n.text.includes(from)) a = pos + n.text.indexOf(from);
        if (n.type.name === "footnote_ref") b = pos + 1;
      });
      v.dispatch(v.state.tr.setSelection(window.__TS.create(doc, a, b)));
      return true;
    }, { from: "with", to: "" });
    const own = await app.call(pageCopy);
    await caretAfter(app, "item TWO", true);
    await keys(app, ["Enter", "Enter"]);
    await pasteEvent(app, { html: own.html, text: own.text });
    const counts = await app.eval("(() => { let m = 0, f = 0; window.mdedit.controller.pm.doc.descendants((n) => { if (n.type.name === 'math_inline') m++; if (n.type.name === 'footnote_ref') f++; }); return [m, f]; })()");
    check(results, "MDEdit's own copy pasted back keeps the formula and the footnote reference", counts[0] === 2 && counts[1] === 2, JSON.stringify(counts));
    // Cut: the selection goes, the clipboard has it; Ctrl+Z brings it back.
    const before = await docJSON(app);
    await selectWord(app, "TWO");
    await app.call(() => {
      const v = window.mdedit.pmView;
      v.dom.dispatchEvent(new ClipboardEvent("cut", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }));
      return true;
    });
    await sleep(400);
    c = await clip();
    const gone = !(await docText(app)).includes("item TWO");
    await keys(app, chord("Ctrl+Z"));
    check(results, "cut removes the selection and puts it on the clipboard; Ctrl+Z restores it", gone && c.text === "TWO" && (await docJSON(app)) !== null, `${gone} ${JSON.stringify(c)}`);
    void before;
    void file;
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  return results;
}

// ---- 6. images on disk (IMG-2 … IMG-5) ---------------------------------------------------------

export async function images(work, log) {
  live = log;
  const results = [];
  // Untitled: a pasted image asks to save first (IMG-3); Cancel inserts nothing.
  const dir = join(work, "img-untitled");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "pics.md");
  const pic = png(12, 12, [120, 0, 120]);
  {
    const { app } = await start(work, "img-untitled", null);
    try {
      await app.type("Pictures: ");
      // Review F7: Link in an untitled document asks to save first too (no absolute file:/// source).
      const loose = join(work, "loose.png");
      writeFileSync(loose, pic);
      const at = await app.call(() => {
        const r = document.querySelector(".ProseMirror p").getBoundingClientRect();
        return { x: (r.left + 5) * devicePixelRatio, y: (r.top + 5) * devicePixelRatio };
      });
      await app.invoke("e2e_drop", { paths: [loose], x: at.x, y: at.y });
      await waitFor(() => dialogOpen(app), 4000);
      await keys(app, ["l"], 600);
      const askedLink = await waitFor(() => app.eval("document.querySelector('.dialog h2')?.textContent === 'Save the document first'"), 4000);
      await keys(app, ["Escape"]);
      await sleep(300);
      check(results, "review F7: linking a dropped image in an untitled document asks to save it first; Cancel inserts nothing", askedLink && !(await docJSON(app)).includes('"image"'), `${askedLink}`);
      await app.call(pagePaste, { png64: pic.toString("base64") });
      const asked = await waitFor(() => app.eval("document.querySelector('.dialog h2')?.textContent === 'Save the document first'"), 4000);
      await keys(app, ["Escape"]);
      await sleep(300);
      const none = !(await docJSON(app)).includes('"image"');
      check(results, "IMG-3: pasting an image into an untitled document asks to save it first; Cancel inserts nothing", asked && none, `${asked} ${none}`);
      await app.invoke("e2e_dialog_answer", { answer: { path: file } });
      await app.call(pagePaste, { png64: pic.toString("base64") });
      await waitFor(() => app.eval("!!document.querySelector('.dialog')"), 4000);
      await keys(app, chord("Alt+A"), 1500);
      await waitFor(() => app.eval("JSON.stringify(window.mdedit.controller.pm.doc.toJSON()).includes('images/image-')"), 6000);
      const imgs = existsSync(join(dir, "images")) ? readdirSync(join(dir, "images")) : [];
      const saved = await saveNow(app, file);
      check(results, "IMG-2, IMG-3: after Save As the image is written to ./images/ as PNG and inserted", imgs.length === 1 && readFileSync(join(dir, "images", imgs[0])).equals(pic) && saved.includes(`![image](images/${imgs[0]})`), `${imgs} ${saved}`);
      const shown = await waitFor(() => app.eval("(document.querySelector('.ProseMirror img')?.naturalWidth ?? 0) === 12"), 4000);
      check(results, "the inserted image is shown", shown);
    } finally {
      await app.close();
    }
  }
  // Properties (IMG-5): a width writes <img>; clearing it writes Markdown again; the title.
  {
    const { app, file: f2 } = await startWith(work, "img-props", "# Props\n\n![Cat](images/cat.png)\n", { "images/cat.png": png(10, 10, [0, 0, 0]) });
    try {
      const props = async (edit) => {
        await app.eval("(() => { let at = null; window.mdedit.controller.pm.doc.descendants((n, p) => { if (n.type.name === 'image') at = p; }); window.mdedit.shell.target = { image: at }; void window.mdedit.shell.run('image.properties', true); return true; })()");
        await waitFor(() => dialogOpen(app));
        await edit();
        await keys(app, ["Enter"], 400);
      };
      await props(async () => {
        await keys(app, chord("Alt+W"));
        await app.type("120");
        await keys(app, chord("Alt+T"));
        await app.type("A cat");
      });
      const a = await saveNow(app, f2);
      await props(async () => {
        await keys(app, chord("Alt+W"));
        await keys(app, chord("Ctrl+A"));
        await keys(app, ["Backspace"]);
      });
      const b = await saveNow(app, f2);
      check(results, 'IMG-4, IMG-5: a width writes <img src alt width title>', a.includes('<img src="images/cat.png" alt="Cat" width="120" title="A cat">'), a);
      check(results, "IMG-5: clearing the width writes ![alt](src \"title\") again", b.includes('![Cat](images/cat.png "A cat")'), b);
      // Review CF3: Save As to another folder, where images/cat.png is not: a notice with the count,
      // nothing copied, and the view shows the image as it resolves now (a placeholder).
      const imgInfo = () => app.eval("JSON.stringify([...document.querySelectorAll('.ProseMirror img')].map((i) => [i.getAttribute('src'), i.naturalWidth, i.complete]))");
      const shownBefore = await waitFor(() => app.eval("[...document.querySelectorAll('.ProseMirror img')].some((i) => i.naturalWidth === 10)"), 4000);
      const before = await imgInfo();
      const moved = join(work, "img-props-moved");
      mkdirSync(moved, { recursive: true });
      await app.invoke("e2e_dialog_answer", { answer: { path: join(moved, "props.md") } });
      await app.eval("(window.mdedit.files.saveAs(), true)");
      const notice = await waitFor(() => app.eval("document.querySelector('[data-bar=\"images\"]')?.textContent ?? null"), 6000);
      const gone = await waitFor(() => app.eval("!document.querySelector('.ProseMirror img') || (document.querySelector('.ProseMirror img').naturalWidth ?? 0) === 0"), 4000);
      check(results, "review CF3: Save As to another folder names the images that no longer show; none copied; the view shows them as they resolve", shownBefore && notice?.startsWith("1 image(s) do not show from the new folder") && gone && existsSync(join(moved, "props.md")) && !existsSync(join(moved, "images")), `${shownBefore} ${before} ${notice} ${gone} ${await imgInfo()}`);
    } finally {
      await app.close();
    }
  }
  // Drop (§9.2): an image file dropped on the window asks Link or Copy; it goes where it was dropped.
  {
    const outside = join(work, "outside");
    mkdirSync(outside, { recursive: true });
    const dropped = join(outside, "dropped pic.png");
    writeFileSync(dropped, png(5, 5, [0, 200, 200]));
    const { app, dir: d3, file: f3 } = await startWith(work, "img-drop", "# Drop\n\nFIRST paragraph.\n\nSECOND paragraph.\n");
    try {
      const at = await app.call(() => {
        const p = [...document.querySelectorAll(".ProseMirror p")].find((x) => x.textContent.startsWith("SECOND"));
        const r = p.getBoundingClientRect();
        return { x: (r.left + 3) * devicePixelRatio, y: (r.top + r.height / 2) * devicePixelRatio };
      });
      await app.invoke("e2e_drop", { paths: [dropped], x: at.x, y: at.y });
      const asked = await waitFor(() => dialogOpen(app), 4000);
      await keys(app, ["l"], 600);
      let saved = await saveNow(app, f3);
      check(results, "a dropped image file asks Link or Copy; Link writes a path to the file where it is, at the drop point", asked && /\r\n\r\n!\[dropped pic\]\(\.\.\/outside\/dropped%20pic\.png\)SECOND paragraph\./.test(saved), saved);
      await app.invoke("e2e_drop", { paths: [dropped], x: at.x, y: at.y });
      await waitFor(() => dialogOpen(app), 4000);
      await keys(app, ["c"], 800);
      saved = await saveNow(app, f3);
      check(results, "Copy writes it into ./images/ and links it there", existsSync(join(d3, "images", "dropped pic.png")) && saved.includes("![dropped pic](images/dropped%20pic.png)"), saved);
      // The images folder of the settings (IMG-2).
      await app.invoke("settings_set", { patch: { imagesFolder: "assets/img" } });
      await caretAfter(app, "FIRST", false);
      await app.call(pagePaste, { png64: png(3, 3, [1, 2, 3]).toString("base64") });
      await waitFor(() => app.eval("JSON.stringify(window.mdedit.controller.pm.doc.toJSON()).includes('assets/img/image-')"), 5000);
      saved = await saveNow(app, f3);
      check(results, "pasted images go to the images folder of the settings", existsSync(join(d3, "assets", "img")) && /!\[image\]\(assets\/img\/image-\d{8}-\d{6}(-\d+)?\.png\)/.test(saved), saved);
      // Ctrl+click on a relative link to a Markdown file opens it in a window of its own (§9.3).
      writeFileSync(join(d3, "other.md"), "# Other\r\n");
      await caretAfter(app, "SECOND paragraph.", true);
      await app.type(" [other](other.md)");
      const p = await app.call(() => {
        const a = [...document.querySelectorAll(".ProseMirror a")].find((x) => x.textContent === "other");
        const r = a.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await app.browser.performActions([{ type: "key", id: "kb", actions: [{ type: "keyDown", value: KEY.Control }] }, { type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [{ type: "pause", duration: 0 }, { type: "pointerMove", origin: "viewport", x: Math.round(p.x), y: Math.round(p.y), duration: 0 }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }] }]);
      await app.browser.releaseActions();
      const two = await waitFor(async () => (await app.windows()).length === 2, 8000);
      check(results, "Ctrl+click on a link to a Markdown file opens it in a new window", two, JSON.stringify(await app.windows()));
    } finally {
      await app.close();
    }
  }
  return results;
}

// ---- 7. nested source editors ------------------------------------------------------------------

export async function nested(work, log) {
  live = log;
  const results = [];
  const { app, file } = await startWith(work, "nested", "# Nested\n\nText here.\n\n$$\nE=mc^2\n$$\n\n```js\nlet a = 1;\n```\n");
  try {
    const original = readFileSync(file, "utf8");
    const openMath = async () => {
      await app.eval("(() => { const v = window.mdedit.pmView; let at = null; v.state.doc.descendants((n, p) => { if (n.type.name === 'math_block') at = p; }); v.dispatch(v.state.tr.setSelection(window.mdedit.pmView.state.selection.constructor.near(v.state.doc.resolve(at)))); return true; })()");
      const p = await app.call(() => {
        const r = document.querySelector(".md-math-block").getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await app.click(p.x, p.y);
      await app.click(p.x, p.y);
      return waitFor(() => sourceEditorOpen(app), 4000);
    };
    check(results, "a click on a selected formula opens its source editor (MD-1)", await openMath());
    await keys(app, chord("Ctrl+End"));
    await app.type(" + 1");
    const live1 = await waitFor(() => app.eval("document.querySelector('.md-math-block .katex')?.textContent.includes('1')"), 2000);
    await keys(app, chord("Ctrl+B"));
    await keys(app, chord("Ctrl+2"));
    const docUntouched = (await app.eval("(() => { let t = null; window.mdedit.controller.pm.doc.descendants((n) => { if (n.type.name === 'math_block') t = n.attrs.tex; }); return t; })()")) === "E=mc^2";
    const noBold = !(await docJSON(app)).includes('"strong"') && !(await docJSON(app)).includes('"level":2');
    check(results, "the preview follows the typing; Ctrl+B and Ctrl+2 in the editor do not touch the document (review F12)", live1 && docUntouched && noBold, `${live1} ${docUntouched} ${noBold}`);
    await keys(app, chord("Ctrl+Z"));
    const cmUndo = await app.eval("document.querySelector('.md-source-editor .cm-content').textContent");
    check(results, "Ctrl+Z in the editor undoes the editor's own typing", cmUndo === "E=mc^2", cmUndo);
    await app.type(" + 2");
    // A save while the editor is open writes what it holds.
    const saved = await saveNow(app, file);
    check(results, "a save while the editor is open writes its text", saved.includes("$$\r\nE=mc^2 + 2\r\n$$"), saved);
    await keys(app, ["Escape"]);
    const closed = !(await sourceEditorOpen(app));
    await keys(app, chord("Ctrl+Z"));
    const tex = await app.eval("(() => { let t = null; window.mdedit.controller.pm.doc.descendants((n) => { if (n.type.name === 'math_block') t = n.attrs.tex; }); return t; })()");
    check(results, "Esc closes the editor; one Ctrl+Z in the document takes the whole editing session back (B20)", closed && tex === "E=mc^2", `${closed} ${tex}`);
    // The code block's language picker (CMD-16).
    const box = await app.call(() => {
      const r = document.querySelector(".md-code-lang").getBoundingClientRect();
      return { x: r.left + 10, y: r.top + r.height / 2 };
    });
    await app.click(box.x, box.y);
    await keys(app, chord("Ctrl+A"));
    await app.type("python\n");
    const s2 = await saveNow(app, file);
    check(results, "the code block's language picker changes its info string", s2.includes("```python\r\nlet a = 1;\r\n```"), s2);
    await keys(app, chord("Ctrl+Z"));
    const s3 = await saveNow(app, file);
    check(results, "undoing both edits writes the original bytes (B1)", s3 === original, s3);
    // An editor open during a view switch hands its text over.
    await openMath();
    await keys(app, chord("Ctrl+End"));
    await app.type(" - 3");
    await app.toggle();
    const raw = await docText(app);
    check(results, "Ctrl+/ with the editor open: the raw view has its text", raw.includes("E=mc^2 - 3"), raw);
    await app.toggle();
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
    // Review F1: typing in an open editor makes the document dirty at once (title *), and closing the
    // window then asks; Save writes the editor's text.
    await saveNow(app, file);
    await openMath();
    await keys(app, chord("Ctrl+End"));
    await app.type(" + 4");
    const starred = await waitFor(async () => (await app.title()).startsWith("*"), 3000);
    check(results, "review F1: typing in an open source editor shows * in the title", starred, await app.title());
    const posted = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "e2e", "os-close.ps1"), "-Title", "nested.md"], { encoding: "utf8" }).trim();
    const asked = await waitFor(() => app.eval("document.querySelector('.dialog p')?.textContent?.startsWith('Do you want to save changes') ?? false"), 5000);
    check(results, "review F1: closing the window with an edit in an open editor asks to save", posted === "posted" && asked, `${posted} ${asked}`);
    if (asked) {
      await app.browser.$('.dialog button[data-id="save"]').then((b) => b.click()).catch(() => undefined);
      await sleep(1500);
      check(results, "review F1: Save writes the editor's text before the window closes", readFileSync(file, "utf8").includes("E=mc^2 - 3 + 4"), readFileSync(file, "utf8"));
    }
  } finally {
    await app.close();
  }
  // Review CF1: Insert > Front Matter on existing front matter opens it with the caret in it; it is
  // not all selected, so typing does not replace it.
  {
    const { app: fm, file: fmFile } = await startWith(work, "frontmatter", "---\ntitle: Keep me\n---\n\n# Doc\n");
    try {
      await caretAfter(fm, "Doc", true);
      await menu(fm, "i", "r");
      const opened = await waitFor(() => sourceEditorOpen(fm), 4000);
      await sleep(300);
      await fm.type("x");
      await keys(fm, ["Escape"]);
      const saved = await saveNow(fm, fmFile);
      check(results, "review CF1: Insert > Front Matter on existing front matter puts the caret in it; typing keeps its text", opened && saved.startsWith("---\r\nxtitle: Keep me\r\n---\r\n"), `${opened} ${JSON.stringify(saved)}`);
    } finally {
      await fm.close();
    }
  }
  return results;
}

// ---- 8. sequences of commands -------------------------------------------------------------------

export async function sequences(work, log) {
  live = log;
  const results = [];
  const { app, file } = await startWith(work, "seq", "# Sequences\n\nFirst paragraph.\n\n- a\n- b\n\nLast paragraph.\n");
  const original = readFileSync(file, "utf8");
  try {
    // Insert a table, undo, toggle twice, save: the original bytes (B1, B20).
    await caretAfter(app, "First paragraph.", true);
    await menu(app, "i", "t");
    await waitFor(() => dialogOpen(app));
    await keys(app, ["Enter"]);
    await app.type("x");
    await keys(app, chord("Ctrl+Z"));
    await keys(app, chord("Ctrl+Z"));
    await app.toggle();
    await app.toggle();
    let s = await saveNow(app, file);
    check(results, "insert table, type, undo twice, toggle twice, save: the original bytes", s === original, s);
    // Insert a code block, type, raw edit, back, undo the raw visit: the code stays; undo again: gone.
    await caretAfter(app, "First paragraph.", true);
    await menu(app, "i", "c");
    await waitFor(() => dialogOpen(app));
    await app.type("sh\n");
    await app.type("echo hi");
    await app.toggle();
    await keys(app, chord("Ctrl+End"));
    await app.type(" raw");
    await app.toggle();
    await keys(app, chord("Ctrl+Z"));
    s = await saveNow(app, file);
    const afterRawUndo = s.includes("```sh\r\necho hi\r\n```") && !s.includes(" raw");
    await keys(app, chord("Ctrl+Z"));
    await keys(app, chord("Ctrl+Z"));
    s = await saveNow(app, file);
    check(results, "code block, raw edit, toggle back, undo: the raw visit goes as one step; more undo: the original", afterRawUndo && s === original, s);
    // Paste Markdown, toggle, edit in raw, toggle back, undo twice, save.
    await caretAfter(app, "Last paragraph.", true);
    await keys(app, ["Enter"]);
    await pasteEvent(app, { text: "| p | q |\n|---|---|\n| 1 | 2 |" });
    await app.toggle();
    await app.toggle();
    s = await saveNow(app, file);
    const pasted = /\| p +\| q +\|\r\n\| -+ +\| -+ +\|\r\n\| 1 +\| 2 +\|/.test(s);
    await keys(app, chord("Ctrl+Z"));
    await keys(app, chord("Ctrl+Z"));
    s = await saveNow(app, file);
    check(results, "paste a table as Markdown, toggle twice, save; undo the paste and the Enter: the original", pasted && s === original, s);
    // A formula: insert, edit, save, toggle, back, undo both.
    await caretAfter(app, "First paragraph.", true);
    await menu(app, "i", "m", "b");
    await waitFor(() => sourceEditorOpen(app));
    await app.type("a+b");
    await keys(app, ["Escape"]);
    s = await saveNow(app, file);
    const formula = s.includes("First paragraph.\r\n\r\n$$\r\na+b\r\n$$\r\n");
    await app.toggle();
    const raw = await docText(app);
    await app.toggle();
    await keys(app, chord("Ctrl+Z"));
    await keys(app, chord("Ctrl+Z"));
    s = await saveNow(app, file);
    check(results, "insert a formula, edit it, save, toggle, back, undo twice: the original", formula && raw.includes("$$\na+b\n$$") && s === original, `${formula} ${raw}\n${s}`);
    // Review F2: ArrowDown out of a table's last row, then typing: a paragraph after the table, no new cell.
    await caretAfter(app, "First paragraph.", true);
    await menu(app, "i", "t");
    await waitFor(() => dialogOpen(app));
    await keys(app, ["Up", "Left"]);
    await keys(app, ["Enter"]);
    await app.type("x");
    await keys(app, ["Down"]);
    await keys(app, ["Down"]);
    await app.type("After table");
    s = await saveNow(app, file);
    // The table stays two rows of two cells; the caret goes down a row, then out to the start of the
    // text below (the list's first item, as in other editors), never into a new cell.
    check(results, "review F2: ArrowDown moves down a row and out of the table from its last row; the text typed then is outside the table", /\| x +\| +\|\r\n\| -+ +\| -+ +\|\r\n\| +\| +\|\r\n\r\n- After tablea\r\n/.test(s) && !/After table *\|/.test(s), s);
    for (let i = 0; i < 4; i++) await keys(app, chord("Ctrl+Z"));
    // Typing rules: **x** converts; Backspace takes the conversion back (undoInputRule).
    await caretAfter(app, "Last paragraph.", true);
    await app.type(" **bold**");
    const bold = (await docJSON(app)).includes('"strong"');
    await keys(app, ["Backspace"]);
    const literal = !(await docJSON(app)).includes('"strong"') && (await docText(app)).includes("**bold**");
    check(results, "§5.3: **text** becomes bold as typed; Backspace right after leaves the typed characters", bold && literal, `${bold} ${literal}`);
    await keys(app, chord("Ctrl+Z"));
    await keys(app, chord("Ctrl+Z"));
    // With the setting off, typed syntax stays text.
    await app.invoke("settings_set", { patch: { convertTyping: false } });
    await sleep(300);
    await caretAfter(app, "Last paragraph.", true);
    await keys(app, ["Enter"]);
    await app.type("# not a heading *nor italic*");
    s = await saveNow(app, file);
    check(results, "§5.3: with \"Convert Markdown as I type\" off, typed syntax is text (escaped)", s.includes("\\# not a heading \\*nor italic\\*"), s);
    await app.invoke("settings_set", { patch: { convertTyping: true } });
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  return results;
}

// ---- the M19 review (R1, R2, R3, R6) and BUG-013 -------------------------------------------------------

/** Pastes that froze or ended the page. The page makes them (`n`: how many); each keeps the word KEPT. */
const COSTLY = [
  ["a row of 1000 cells and 1000 rows of one", "({ html: '<table><tr>' + '<td>a'.repeat(1000) + '</tr>' + '<tr><td>b</tr>'.repeat(999) + '<tr><td>KEPT</table>' })"],
  ["160,000 unclosed conditional comments (1.3 MB)", "({ html: '<p>KEPT</p>' + '<!--[if '.repeat(160000) })"],
  ["90,000 unclosed style blocks", "({ html: '<p>KEPT</p>' + '<style '.repeat(90000) })"],
  ["100,000 unclosed Office tags", "({ html: '<p>KEPT</p>' + '<o:p '.repeat(100000) })"],
  ["20,000 lines beside one block", "({ html: 'x<br>'.repeat(20000) + '<p>KEPT</p>' })"],
  ["20,000 loose list items", "({ html: '<li>a'.repeat(20000) + '<li>KEPT' })"],
  ["2,000 images that cannot be read", "({ html: '<p>' + '<img src=\"data:image/x\">'.repeat(2000) + 'KEPT</p>' })"],
  ["1,000 unclosed <font> tags, each with a paragraph", "({ html: Array.from({ length: 1000 }, (_, i) => `<font id=a${i}><p>`).join('') + 'KEPT' })"],
  ["40,000 unclosed <span> tags", "({ html: '<span>'.repeat(40000) + 'KEPT' })"],
  ["40,000 unclosed <span> tags in a template", "({ html: '<p>KEPT</p><template>' + '<span>'.repeat(40000) })"],
  ["40,000 unclosed <span> tags after a <frameset>", "({ html: '<frameset>' + '<span>'.repeat(40000) + 'KEPT' })"],
  ["40,000 unclosed <span> tags in a template in a <select>", "({ html: '<p>KEPT</p><select><template>' + '<span>'.repeat(40000) })"],
  ["40,000 unclosed <span> tags in a template in a <colgroup>", "({ html: '<p>KEPT</p><table><colgroup><template>' + '<span>'.repeat(40000) })"],
  ["200 nested alerts around 5,000 paragraphs", "({ html: '<div class=\"markdown-alert markdown-alert-note\">'.repeat(200) + '<p>a</p>'.repeat(5000) + '<p>KEPT</p>' })"],
  ["one paragraph of 5 MB (F1)", "({ html: '<p>' + 'word '.repeat(1000000) + 'KEPT</p>' })", 5000],
  ["one code block of 5 MB (F1)", "({ html: '<pre>' + '2026-01-01 [info] a=\"b\"\\n'.repeat(180000) + 'KEPT</pre>' })", 5000],
  ["120 tables of 100 columns with short rows (F2)", "({ html: ('<table><tr>' + '<td>'.repeat(100) + '</tr>' + '<tr><td>x'.repeat(100) + '</table>').repeat(120) + '<p>KEPT</p>' })"],
  ["Markdown: a no-break space under a header of 500 cells, then 500 lines (F2)", "({ text: '|' + 'a|'.repeat(500) + '\\n|' + '-|'.repeat(500) + '\\n\\u00a0\\n' + 'x\\n'.repeat(500) + 'KEPT' })"],
  ["Markdown: a header of 1000 cells and 1000 short rows", "({ text: '|' + 'a|'.repeat(1000) + '\\n|' + '-|'.repeat(1000) + '\\n' + '|b|\\n'.repeat(1000) + '|KEPT|' })"],
];
/** Far above what each takes now on a slow computer, far below what most took before. */
const COSTLY_MS = 12000;

export async function reviewedPaste(work, log) {
  live = log;
  const results = [];
  let { app, file } = await startWith(work, "reviewed", "# Review\n\nSTART\n");
  const at = async (word) => {
    await caretAfter(app, word, true);
    await keys(app, ["Enter"]);
  };
  try {
    await at("START");
    await pasteEvent(app, { html: "<p>about data-pm-slice here</p>" });
    check(results, "R1: the words data-pm-slice in pasted text stay, on screen and in the file", (await saveNow(app, file)).includes("about data-pm-slice here"));

    // Cut and paste, all of the document, of the reviewer's words; a copy loads nothing.
    const words = ['use data-pm-slice and `<img data-src="a.png">` and `<a data-href="b">`', "", "```html", '<p data-pm-slice="0 0 []"><img data-src="a.png"><a data-href="b">', "```", "", '![pic](https://mdedit.invalid/pic.png) and [a link](https://mdedit.invalid/x?a=1&b=2 "t")', ""].join("\n");
    await app.close();
    ({ app, file } = await startWith(work, "reviewed-cut", words));
    const cut = await app.eval(`(async () => {
      const v = window.mdedit.pmView;
      const tried = []; const note = (e) => tried.push(e.blockedURI); document.addEventListener("securitypolicyviolation", note);
      const loaded = () => performance.getEntriesByType("resource").filter((e) => /pic\\.png/.test(e.name)).length;
      const n = loaded();
      const event = (type, dt) => v.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: dt, bubbles: true, cancelable: true }));
      const all = () => v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.create(v.state.doc, 1, v.state.doc.content.size - 1)));
      all(); const dt = new DataTransfer(); event("copy", dt); const html = dt.getData("text/html");
      await new Promise((r) => setTimeout(r, 500));
      const copyLoads = loaded() - n;
      all(); event("cut", dt); const empty = v.state.doc.textContent === "";
      event("paste", dt);
      document.removeEventListener("securitypolicyviolation", note);
      return { html, tried, copyLoads, empty };
    })()`);
    const saved = (await saveNow(app, file)).replace(/\r\n/g, "\n");
    check(results, "R1, BUG-013: cut and pasted, text and code that name the clipboard's attributes are as before, in the file too", cut.empty && saved.trimEnd() === words.trimEnd(), JSON.stringify({ empty: cut.empty, saved }));
    check(results, "BUG-013: other programs still get real links and image sources", cut.html.includes(' src="https://mdedit.invalid/pic.png"') && cut.html.includes(' href="https://mdedit.invalid/x?a=1&amp;b=2"'), cut.html);
    check(results, "BUG-013: the page loads nothing for a copy", cut.copyLoads === 0 && cut.tried.length === 0, JSON.stringify([cut.copyLoads, cut.tried]));

    // F3: numbers in code and in a list are no table.
    for (const [what, text] of [
      ["1,500 lines of numbers in a code block", "**bold**\n\n```\n" + "-0.5 -1.2 -3.4 -4.5 -5.6 -6.7 -7.8 -8.9\n".repeat(1500) + "```\n"],
      ["a list with a date and 6,000 items", "**bold**\n\n- 2024-01-15-10\n" + "- item\n".repeat(6000)],
    ]) {
      await app.close();
      ({ app, file } = await startWith(work, `reviewed-numbers${results.length}`, "START\n"));
      await at("START");
      await pasteEvent(app, { text });
      await waitFor(async () => (await app.eval("window.mdedit.pmView.state.doc.textContent.length")) > 1000, 15000);
      const got = (await saveNow(app, file)).replace(/\r\n/g, "\n");
      check(results, `F3: Markdown with ${what} is formatted`, got.includes(text.trimEnd()), JSON.stringify(got.slice(0, 200)));
    }

    // F5, F6: words in a comment hide nothing; loose rows after a <link> or <o:p> are a table.
    await app.close();
    ({ app, file } = await startWith(work, "reviewed-odd", "START\n"));
    await at("START");
    await pasteEvent(app, { html: `${"<b>".repeat(300)}BEFORE<!-- <style --><p>AFTER</p>${" ".repeat(2100)}` });
    const odd = await saveNow(app, file);
    check(results, "F5: the word <style in a comment hides no text after it", /BEFORE\s+AFTER/.test(odd), JSON.stringify(odd));
    for (const before of ["", "<link rel=x>", "<o:p></o:p>", "<!--[if gte mso 9]><xml>x</xml><![endif]-->"]) {
      await app.close();
      ({ app, file } = await startWith(work, `reviewed-rows${results.length}`, ""));
      await pasteEvent(app, { html: `${before}<tr><td>a</td><td>b</td></tr>` });
      const rows = await saveNow(app, file);
      check(results, `F6: a loose row after "${before}" is a table`, /\|\s*a\s*\|\s*b\s*\|/.test(rows), JSON.stringify(rows));
    }

    // R6: a picture beside its HTML.
    await app.close();
    ({ app, file } = await startWith(work, "reviewed-image", "START\n"));
    await at("START");
    await pasteEvent(app, { html: '<img src="https://mdedit.invalid/pic.png" data-pm-slice="0 0 []">', png64: png(20, 10, [255, 128, 0]).toString("base64") });
    await waitFor(async () => (await docJSON(app)).includes('"image"'), 5000);
    await sleep(800);
    const images = (await docJSON(app)).split('"type":"image"').length - 1;
    check(results, "R6: an image file beside HTML with ProseMirror's mark is inserted once", images === 1, images);

    // R2: the reviewer's way to more than 58 levels, then Delete and Ctrl+Z.
    await app.close();
    const list = (word) => Array.from({ length: 16 }, (_, i) => `${"  ".repeat(i)}- ${word}${i}x`).join("\n");
    ({ app, file } = await startWith(work, "reviewed-undo", `${list("one")}\n\n<!-- -->\n\n${list("two")}\n`));
    const levels = () => app.eval("(() => { let most = 0; const d = window.mdedit.pmView.state.doc; d.descendants((n, p) => { most = Math.max(most, d.resolve(p).depth + 1); }); return most; })()");
    await app.eval("(() => { const v = window.mdedit.pmView; let a = -1, b = 0; v.state.doc.descendants((n, p, parent) => { if (parent === v.state.doc && n.type.name === 'html_block') { a = p; b = p + n.nodeSize; } }); if (a >= 0) v.dispatch(v.state.tr.delete(a, b).join(a)); return true; })()");
    await caretAfter(app, "two0x", true);
    for (let i = 0; i < 16 && (await levels()) < 60; i++) await keys(app, ["Tab"], 60);
    const deep = await levels();
    await sleep(800); // (An undo entry of its own.)
    const before = await app.eval("JSON.stringify(window.mdedit.pmView.state.doc)");
    await app.eval("(() => { const v = window.mdedit.pmView; v.dispatch(v.state.tr.delete(0, v.state.doc.firstChild.nodeSize).setMeta('addToHistory', true)); return true; })()");
    const gone = await app.eval("window.mdedit.pmView.state.doc.textContent.length");
    for (let i = 0; i < 3 && (await app.eval("JSON.stringify(window.mdedit.pmView.state.doc)")) !== before; i++) await keys(app, chord("Ctrl+Z"), 200);
    check(results, `R2: a list ${deep} levels deep, deleted, comes back with Ctrl+Z`, deep > 58 && gone < 50 && (await app.eval("JSON.stringify(window.mdedit.pmView.state.doc)")) === before, JSON.stringify({ deep, gone }));

    // R3: each in a document of its own, so that one does not slow the next.
    for (const [what, make, limit = COSTLY_MS] of COSTLY) {
      await app.close();
      ({ app, file } = await startWith(work, `costly${results.length}`, "START\n"));
      await at("START");
      const ms = await Promise.race([
        app.eval(`(async () => { const d = ${make}; const v = window.mdedit.pmView; const dt = new DataTransfer(); if (d.html) dt.setData("text/html", d.html); else dt.setData("text/plain", d.text); const t0 = performance.now(); v.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); for (let i = 0; i < 1000 && !v.state.doc.textContent.includes("KEPT"); i++) await new Promise((r) => setTimeout(r, 20)); const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); await frame(); await frame(); return Math.round(performance.now() - t0); })()`).catch((e) => String(e.message).slice(0, 80)),
        sleep(60000).then(() => "no answer after 60 s"),
      ]);
      const kept = typeof ms === "number" && (await saveNow(app, file).then((t) => t.includes("KEPT"), () => false));
      check(results, `R3: ${what}: pasted in ${ms} ms, and saved`, kept && ms < limit, JSON.stringify({ ms, kept }));
    }
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  return results;
}
