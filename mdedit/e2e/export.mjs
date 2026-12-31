// End-to-end checks of milestone 8 (export and print) on the real application.
//
// - Nothing is ever sent to a physical printer: prints go to "Microsoft Print to PDF" (the e2e build
//   prints to a printer the test names instead of showing the dialog; the printer's own "Save Print
//   Output As" dialog is answered by os-printsave.ps1, without input). The real print dialog is shown
//   once, pictured, and closed without printing.
// - Export destinations are answered through `e2e_dialog_answer`, as milestone 5 did for Save As;
//   the page never names a file.
// - Outputs are checked from the files: HTML parsed in the page (DOMParser), PDF with PyMuPDF
//   (pdfinfo.py), DOCX unzipped (zipread.mjs) and its XML read.
// No check touches the system clipboard, the user's settings or the network beyond 127.0.0.1.

import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App, ROOT, sleep } from "./app.mjs";
import { freshEnv } from "./files.mjs";
import { unzip } from "./zipread.mjs";

const KEY = { Alt: "", Control: "", Shift: "", Escape: "", Enter: "", Tab: "", Backspace: "", Left: "", Up: "", Right: "", Down: "", End: "", Home: "" };
const TOUR = join(ROOT, "..", "6-milestones", "evidence", "M7");

let live = null;
function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail) });
  live?.(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — ${String(detail).slice(0, 700)}`}`);
  return !!ok;
}

async function waitFor(f, ms = 5000, step = 100) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(step);
  }
}

async function keys(app, seq, pause = 150) {
  const actions = seq.flatMap((k) => (k.startsWith("+") && k.length > 1 ? [{ type: "keyDown", value: KEY[k.slice(1)] ?? k.slice(1) }] : k.startsWith("-") && k.length > 1 ? [{ type: "keyUp", value: KEY[k.slice(1)] ?? k.slice(1) }] : [{ type: "keyDown", value: KEY[k] ?? k }, { type: "keyUp", value: KEY[k] ?? k }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

function chord(spec) {
  const parts = spec.split("+");
  const last = parts.pop() || "+";
  const key = /^[A-Z]$/.test(last) ? last.toLowerCase() : last;
  const mods = parts.map((m) => ({ Ctrl: "Control", Shift: "Shift", Alt: "Alt" })[m]);
  return [...mods.map((m) => `+${m}`), key, ...mods.reverse().map((m) => `-${m}`)];
}

const errors = (app) => app.eval("(window.__errors ?? []).filter((e) => !/ResizeObserver/.test(e))");
const ps = (script, args) => execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "e2e", script), ...args], { encoding: "utf8" }).trim();

/** PyMuPDF's view of a PDF (pdfinfo.py). */
export function pdfInfo(file) {
  return JSON.parse(execFileSync("py", ["-I", join(ROOT, "e2e", "pdfinfo.py"), file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
}

/** Opens `file` in a session of its own and clicks into the document. */
async function start(work, name, file) {
  const env = freshEnv(work, name);
  const app = await App.launch(file, { env });
  await app.ready();
  await sleep(500);
  const at = await app.call(() => {
    const p = document.querySelector(".ProseMirror p, .ProseMirror h1, .ProseMirror li") ?? document.querySelector(".ProseMirror");
    const r = p.getBoundingClientRect();
    return { x: r.left + 8, y: r.top + Math.min(10, r.height / 2) };
  });
  await app.click(at.x, at.y);
  return { app, env };
}

/** The feature document of milestone 7 with its images, in a folder of its own. */
function tourCopy(dir) {
  mkdirSync(join(dir, "images"), { recursive: true });
  copyFileSync(join(TOUR, "feature-tour.md"), join(dir, "feature-tour.md"));
  for (const f of readdirSync(TOUR).filter((f) => f.endsWith(".png") && f !== "feature-tour.png")) copyFileSync(join(TOUR, f), join(dir, "images", f));
  return join(dir, "feature-tour.md");
}

/** Runs an export the way the menu does (File > Export > …) with the dialog answered. */
async function exportVia(app, format, path, images) {
  await app.invoke("e2e_dialog_answer", { answer: { path, ...(images ? { images } : {}) } });
  return app.eval(`window.mdedit.shell.exporter.exportAs(${JSON.stringify(format)}).then((ok) => ({ ok, last: window.mdedit.shell.exporter.last }))`);
}

/** File > Print to "Microsoft Print to PDF", its Save dialog answered with `path`. */
async function printToPdf(app, path, shot) {
  await app.invoke("e2e_dialog_answer", { answer: { printer: "Microsoft Print to PDF" } });
  await app.eval("(window.__print = window.mdedit.shell.exporter.print().then((ok) => ({ ok, last: window.mdedit.shell.exporter.last })), true)");
  let answered;
  try {
    answered = JSON.parse(ps("os-printsave.ps1", ["-RootId", String(app.driver.child.pid), "-Out", path, "-WaitMs", "60000", ...(shot ? ["-Shot", shot] : [])]));
  } catch (e) {
    answered = { error: String(e.message ?? e) };
  }
  const r = await app.eval("window.__print");
  // The printer writes the file after the job has been spooled.
  await waitFor(() => existsSync(path) && statSync(path).size > 1000, 30000, 300);
  await sleep(1000);
  if (existsSync(path)) cleanPdf(path);
  return { answered, r, exists: existsSync(path) };
}

/** Removes the Author (the Windows account's full name, written by "Microsoft Print to PDF") and the
 *  other personal fields of a PDF, in place (review F13: evidence never holds the user's name). */
export function cleanPdf(path) {
  const tmp = `${path}.clean.pdf`;
  execFileSync("py", ["-I", join(ROOT, "e2e", "pdfclean.py"), path, tmp]);
  copyFileSync(tmp, path);
  rmSync(tmp, { force: true });
}

/** A PDF export that prints with the browser's own header and footer on, as the print dialog does by
 *  default (review F2): what a user's print shows in the margins. */
async function exportDialogLike(app, path) {
  await app.eval("(window.mdedit.shell.exporter.e2eBrowserHeaderFooter = true, true)");
  try {
    return await exportVia(app, "pdf", path);
  } finally {
    await app.eval("(window.mdedit.shell.exporter.e2eBrowserHeaderFooter = false, true)");
  }
}

/** Text the browser's own header and footer would add: a date, a time, the window's title, an address. */
function browserMargins(info) {
  return info.pages.flatMap((p) => [...p.text.matchAll(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{1,2}:\d{2}\s?(AM|PM)?\b|MDEdit|tauri\.localhost|https?:\/\/[a-z.]*localhost|about:blank/g)].map((m) => m[0]));
}

/** The exported HTML file, parsed in the page: what the checks look at. */
function pageHtmlFacts(html) {
  const d = new DOMParser().parseFromString(html, "text/html");
  const q = (s) => d.querySelectorAll(s).length;
  const all = [...d.querySelectorAll("*")];
  const attrs = all.flatMap((e) => [...e.attributes].map((a) => [e.tagName.toLowerCase(), a.name, a.value]));
  return {
    title: d.title,
    article: q("article.markdown-body"),
    scripts: q("script"),
    handlers: attrs.filter(([, n]) => /^on/i.test(n)).length,
    styles: q("style"),
    katexFonts: [...d.querySelectorAll("style")].some((s) => s.textContent.includes("@font-face") && s.textContent.includes("data:font/woff2;base64")),
    headings: [1, 2, 3, 4, 5, 6].map((l) => [...d.querySelectorAll(`h${l}`)].map((h) => [h.id, h.textContent.trim()])),
    inline: ["strong", "em", "del", "ins", "sub", "sup", "code"].map((t) => [t, q(`article ${t}`)]),
    links: [...d.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")),
    footnoteRefs: q("sup a[data-footnote-ref]"),
    footnotes: [...d.querySelectorAll("section.footnotes li")].map((l) => l.textContent.trim()),
    lists: { ul: q("ul"), ol: q("ol"), nested: q("li > ul, li > ol"), tasks: q("li.task-list-item input[type=checkbox][disabled]"), checked: q("li.task-list-item input[checked]") },
    quotes: q("blockquote"),
    nestedQuotes: q("blockquote blockquote"),
    alerts: [...d.querySelectorAll(".markdown-alert")].map((a) => [a.className, a.querySelector(".markdown-alert-title")?.textContent]),
    code: [...d.querySelectorAll("pre")].map((p) => [p.getAttribute("lang"), p.querySelectorAll("span[class^=pl-]").length, p.textContent.slice(0, 40)]),
    table: { tables: q("table"), th: q("th"), rightAligned: q("td[align=right], th[align=right]") },
    hr: q("hr"),
    images: [...d.querySelectorAll("img")].map((i) => ({ src: (i.getAttribute("src") ?? "").slice(0, 60), alt: i.getAttribute("alt"), width: i.getAttribute("width"), title: i.getAttribute("title") })),
    placeholders: q(".mdedit-image-placeholder"),
    math: { katex: q(".katex"), mathml: q(".katex math"), display: q(".math-display .katex-display, .math-display .katex"), source: q(".mdedit-source") },
    diagrams: [...d.querySelectorAll(".mermaid-diagram")].map((m) => ({ svg: m.querySelectorAll("svg").length, foreign: m.querySelectorAll("foreignObject").length, text: [...m.querySelectorAll("text")].map((t) => t.textContent).join(" ").replace(/\s+/g, " ").trim() })),
    externalLoads: attrs.filter(([t, n, v]) => ["src", "srcset", "href", "xlink:href"].includes(n) && t !== "a" && /^(https?:|file:|\/\/)/i.test(v)).map((a) => a.join(" ")),
    text: d.body.textContent.replace(/\s+/g, " "),
  };
}

const htmlFacts = (app, html) => app.call(pageHtmlFacts, html);

/** The DOCX package's parts, as text. */
function docxParts(file) {
  const z = unzip(readFileSync(file));
  const text = (n) => z.get(n)?.toString("utf8") ?? "";
  return { names: [...z.keys()], doc: text("word/document.xml"), numbering: text("word/numbering.xml"), footnotes: text("word/footnotes.xml"), styles: text("word/styles.xml"), rels: text("word/_rels/document.xml.rels"), core: text("docProps/core.xml"), media: [...z.keys()].filter((n) => n.startsWith("word/media/")) };
}

/** The DOCX checks of EX-3 on `p` (docxParts). */
function docxChecks(results, p, label) {
  const d = p.doc;
  check(results, `${label}: headings are Word heading styles (Heading1 … Heading6)`, [1, 2, 3, 4, 5, 6].every((n) => d.includes(`<w:pStyle w:val="Heading${n}"/>`)) && p.styles.includes('w:styleId="Heading1"><w:name w:val="heading 1"/>'), d.slice(0, 400));
  check(results, `${label}: lists are real numbering (numPr; bullet and decimal formats; nested level 1)`, d.includes("<w:numPr>") && d.includes('<w:ilvl w:val="1"/>') && p.numbering.includes('<w:numFmt w:val="bullet"/>') && p.numbering.includes('<w:numFmt w:val="decimal"/>'));
  check(results, `${label}: task items carry their boxes`, d.includes("☐") && d.includes("☑"));
  check(results, `${label}: the table is a Word table with a header row`, d.includes("<w:tbl>") && d.includes("<w:tblHeader/>") && d.includes('<w:jc w:val="right"/>'));
  check(results, `${label}: code is monospace (Code and CodeChar styles)`, d.includes('<w:pStyle w:val="Code"/>') && d.includes('<w:rStyle w:val="CodeChar"/>') && p.styles.includes("Consolas"));
  check(results, `${label}: bold, italic, strike, underline, sub- and superscript`, ["<w:b/>", "<w:i/>", "<w:strike/>", '<w:u w:val="single"/>', '<w:vertAlign w:val="subscript"/>', '<w:vertAlign w:val="superscript"/>'].every((x) => d.includes(x)));
  check(results, `${label}: hyperlinks are external relationships`, d.includes("<w:hyperlink r:id=") && /Target="https:\/\/example\.com\/?" TargetMode="External"/.test(p.rels), p.rels);
  check(results, `${label}: the footnote is a Word footnote`, d.includes('<w:footnoteReference w:id="1"/>') && p.footnotes.includes('<w:footnote w:id="1">') && p.footnotes.includes("A footnote."));
  check(results, `${label}: quotes and alerts use the Quote style; alerts have their title`, d.includes('<w:pStyle w:val="Quote"/>') && d.includes(">Warning</w:t>") && d.includes(">Tip</w:t>"));
  const drawings = (d.match(/<w:drawing>/g) ?? []).length;
  check(results, `${label}: images, formulas and the diagram are pictures (${drawings}) in the package (${p.media.length} files)`, drawings >= 6 && p.media.length >= 4, `${drawings} ${p.media.join(",")}`);
  check(results, `${label}: pictures carry alt text: the image's, the formula's source, the diagram's source`, d.includes('descr="Logo"') && d.includes('descr="a^2+b^2=c^2"') && d.includes('descr="\\int_0^1 x\\,dx = \\frac{1}{2}"') && /descr="Diagram: flowchart TD/.test(d), d.match(/descr="[^"]*"/g)?.join(" "));
  check(results, `${label}: the horizontal rule, the title and no front matter`, d.includes("<w:pBdr><w:bottom") && p.core.includes("<dc:title>Feature tour</dc:title>") && !d.includes("title: Feature tour"));
}

/** The PDF checks of EX-2 on a printed or exported tour. */
function pdfChecks(results, info, label, { width, height, header, footer }) {
  const text = info.pages.map((p) => p.text).join("\n");
  const sizes = info.pages.every((p) => Math.abs(p.width - width) < 2 && Math.abs(p.height - height) < 2);
  check(results, `${label}: ${info.pages.length} page(s) of ${width} × ${height} pt`, info.pages.length >= 1 && sizes, info.pages.map((p) => `${p.width}x${p.height}`).join(" "));
  check(results, `${label}: the document's text is there (headings, list, table, footnote, alert)`, ["Feature tour", "Level six", "Lists and quotes", "Nested quote", "Careful here.", "alpha", "beta", "A footnote."].every((w) => text.includes(w)), text.slice(0, 600));
  const fonts = Object.entries(info.fonts);
  check(results, `${label}: every font is embedded (${fonts.length})`, fonts.length > 0 && fonts.every(([, f]) => f.embedded), JSON.stringify(info.fonts));
  check(results, `${label}: KaTeX fonts are used for the formulas`, fonts.some(([n]) => /KaTeX/i.test(n)), fonts.map(([n]) => n).join(", "));
  // (The logo is shown twice but stored once.)
  const images = info.pages.reduce((n, p) => n + p.images, 0);
  check(results, `${label}: the images are in the PDF (${images})`, images >= 2, images);
  check(results, `${label}: no text outside the page (nothing clipped)`, info.pages.every((p) => p.outside.length === 0), JSON.stringify(info.pages.map((p) => p.outside)));
  check(results, `${label}: the pages are light (white background, V-7)`, info.pages.every((p) => p.background && p.background.every((c) => c > 240) && p.darkShare < 0.2), JSON.stringify(info.pages.map((p) => [p.background, p.darkShare])));
  if (footer !== undefined) {
    const n = info.pages.length;
    const has = info.pages.every((p, i) => p.text.includes(`${i + 1} / ${n}`));
    check(results, `${label}: footer page numbers ${footer ? "present" : "absent"}`, footer ? has : !info.pages.some((p, i) => p.text.includes(`${i + 1} / ${n}`)), info.pages.map((p) => p.last.join("|")).join(" ;; "));
  }
  if (header !== undefined) {
    const has = info.pages.every((p) => p.first.join(" ").includes("Feature tour"));
    check(results, `${label}: header with the title ${header ? "present" : "absent"} on every page`, header ? has : true, info.pages.map((p) => p.first.join("|")).join(" ;; "));
  }
}

/** How far apart two page pictures are (0 = the same, 255 = opposite), per pixel on average. */
function thumbDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 255;
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / a.length;
}

/** A print (pictures of pages; "Microsoft Print to PDF" keeps no text) against the exported PDF of the
 *  same document and Page Setup: the same number of pages, paper, light, and the same pictures. */
function printedChecks(results, printed, exported, label, { width, height }) {
  const sizes = printed.pages.every((p) => Math.abs(p.width - width) < 2 && Math.abs(p.height - height) < 2);
  check(results, `${label}: ${printed.pages.length} page(s) of ${width} × ${height} pt, as many as the PDF export`, sizes && printed.pages.length === exported.pages.length, `${printed.pages.map((p) => `${p.width}x${p.height}`).join(" ")} vs ${exported.pages.length}`);
  check(results, `${label}: the pages are light and not blank`, printed.pages.every((p) => p.background.every((c) => c > 240) && p.darkShare < 0.2 && Math.min(...p.thumb) < 230), JSON.stringify(printed.pages.map((p) => [p.background, p.darkShare])));
  const diffs = printed.pages.map((p, i) => thumbDiff(p.thumb, exported.pages[i]?.thumb));
  check(results, `${label}: every page looks like the PDF export's (difference ${diffs.map((d) => d.toFixed(1)).join(", ")} of 255)`, diffs.every((d) => d < 12), diffs.join(", "));
}

// ---- 1. "Ends with": the feature document in all three formats, and printed --------------------

export async function formats(work, log, evidence) {
  live = log;
  const results = [];
  const dir = join(work, "tour");
  const file = tourCopy(dir);
  const out = join(work, "out");
  mkdirSync(out, { recursive: true });
  const { app } = await start(work, "formats", file);
  try {
    await app.invoke("settings_set", { patch: { pageSetup: { size: "a4", landscape: false, margins: [20, 20, 20, 20], header: true, footer: true } } });
    await sleep(300);
    // HTML, images embedded (EX-1).
    const htmlFile = join(out, "feature-tour.html");
    const r1 = await exportVia(app, "html", htmlFile);
    const html = existsSync(htmlFile) ? readFileSync(htmlFile, "utf8") : "";
    check(results, "File > Export > HTML writes one file", r1.ok && html.startsWith("<!doctype html>"), JSON.stringify(r1));
    const f = await htmlFacts(app, html);
    check(results, "HTML: title, one article, no scripts, no event handlers", f.title === "Feature tour" && f.article === 1 && f.scripts === 0 && f.handlers === 0, JSON.stringify([f.title, f.article, f.scripts, f.handlers]));
    check(results, "HTML: headings 1–6 with GitHub anchors", f.headings.every((h) => h.length >= 1) && f.headings[0][0][0] === "feature-tour", JSON.stringify(f.headings));
    check(results, "HTML: bold, italic, strike, underline, sub, sup and code", f.inline.every(([, n]) => n >= 1), JSON.stringify(f.inline));
    check(results, "HTML: links, the extended autolink and the footnote", f.links.includes("https://example.com") && f.links.some((l) => /www\.example\.org/.test(l)) && f.footnoteRefs === 1 && f.footnotes[0]?.startsWith("A footnote."), JSON.stringify([f.links, f.footnotes]));
    check(results, "HTML: lists (nested), numbered list, task list with one item checked", f.lists.ul >= 2 && f.lists.ol >= 2 && f.lists.nested >= 1 && f.lists.tasks === 2 && f.lists.checked === 1, JSON.stringify(f.lists));
    check(results, "HTML: quotes, nested quote, WARNING and TIP alerts", f.quotes >= 2 && f.nestedQuotes === 1 && f.alerts.length === 2 && f.alerts[0][1] === "Warning", JSON.stringify(f.alerts));
    check(results, "HTML: code blocks with their language and GitHub's colours (pl-*)", f.code.some(([l, n]) => l === "rust" && n > 0) && f.code.some(([l]) => l === "js"), JSON.stringify(f.code));
    check(results, "HTML: the table with its right-aligned column, and the rule", f.table.tables === 1 && f.table.th === 2 && f.table.rightAligned >= 1 && f.hr === 1, JSON.stringify(f.table));
    check(results, "HTML: three images embedded as data URLs, with alt, width and title", f.images.length === 3 && f.images.every((i) => i.src.startsWith("data:image/png;base64,")) && f.images[0].width === "64" && f.images[0].title === "The logo", JSON.stringify(f.images));
    check(results, "HTML: math pre-rendered by KaTeX with MathML, its fonts embedded (EX-1)", f.math.katex >= 2 && f.math.mathml >= 2 && f.math.source === 0 && f.katexFonts, JSON.stringify(f.math));
    check(results, "HTML: the diagram is inline SVG without HTML labels (strict Mermaid)", f.diagrams.length === 1 && f.diagrams[0].svg >= 1 && f.diagrams[0].foreign === 0 && f.diagrams[0].text.includes("Is it working?"), JSON.stringify(f.diagrams));
    check(results, "HTML: nothing outside the file is loaded (no remote or file: sources)", f.externalLoads.length === 0, JSON.stringify(f.externalLoads));
    check(results, "HTML: front matter and the raw syntax are not in the text", !f.text.includes("title: Feature tour") && !f.text.includes("[^1]:"), f.text.slice(0, 300));
    // PDF (EX-2).
    const pdfFile = join(out, "feature-tour.pdf");
    const r2 = await exportVia(app, "pdf", pdfFile);
    check(results, "File > Export > PDF writes the file", r2.ok && existsSync(pdfFile), JSON.stringify(r2));
    if (existsSync(pdfFile)) pdfChecks(results, pdfInfo(pdfFile), "PDF (A4, header and footer)", { width: 595.3, height: 841.9, header: true, footer: true });
    check(results, "the print overlay is gone after the PDF", !(await app.eval("!!document.getElementById('print-root')")));
    if (existsSync(pdfFile)) check(results, "the PDF's title is the document's title (review F5)", pdfInfo(pdfFile).metadata.title === "Feature tour", pdfInfo(pdfFile).metadata.title);
    // Review F2: printed as the print dialog prints (the browser's header and footer on by default),
    // only Page Setup's header and footer appear: default Page Setup (header off, footer on), then
    // header on and footer off.
    for (const [header, footer] of [[false, true], [true, false]]) {
      await app.invoke("settings_set", { patch: { pageSetup: { header, footer } } });
      const f = join(out, `dialog-like-${header ? "h" : ""}${footer ? "f" : ""}.pdf`);
      await exportDialogLike(app, f);
      const info = existsSync(f) ? pdfInfo(f) : null;
      const extra = info ? browserMargins(info) : ["no file"];
      const ours = info && info.pages.every((p, i) => (header ? p.text.includes("Feature tour") : true) && (footer ? p.text.includes(`${i + 1} / ${info.pages.length}`) : !p.text.includes(`${i + 1} / ${info.pages.length}`)));
      check(results, `as the print dialog prints it (header ${header ? "on" : "off"}, footer ${footer ? "on" : "off"}): no date, time, window title or address, only Page Setup's margins (review F2)`, extra.length === 0 && ours, `${JSON.stringify(extra)} ${info?.pages.map((p) => p.first.concat(p.last).join("|")).join(" ;; ")}`);
    }
    await app.invoke("settings_set", { patch: { pageSetup: { header: true, footer: true } } });
    // DOCX (EX-3).
    const docxFile = join(out, "feature-tour.docx");
    const r3 = await exportVia(app, "docx", docxFile);
    check(results, "File > Export > DOCX writes the file", r3.ok && existsSync(docxFile), JSON.stringify(r3));
    if (existsSync(docxFile)) docxChecks(results, docxParts(docxFile), "DOCX");
    // Print (EX-4), to Microsoft Print to PDF.
    const printed = join(out, "feature-tour.printed.pdf");
    const p = await printToPdf(app, printed);
    check(results, "File > Print to Microsoft Print to PDF: its Save dialog answered, the file written", p.answered.saved && p.r.ok && p.exists, JSON.stringify(p));
    if (p.exists && existsSync(pdfFile)) printedChecks(results, pdfInfo(printed), pdfInfo(pdfFile), "printed (A4, header and footer)", { width: 595.3, height: 841.9 });
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
    if (evidence) {
      for (const [from, to] of [[htmlFile, "feature-tour.html"], [pdfFile, "feature-tour.pdf"], [docxFile, "feature-tour.docx"], [printed, "feature-tour.printed.pdf"]]) if (existsSync(from)) copyFileSync(from, join(evidence, to));
    }
  } finally {
    await app.close();
  }
  return results;
}

// ---- 2. sequences: what is exported is what a save would write now -----------------------------

/** Puts the caret at the end of the text block holding `word`. */
function pageCaretEnd(word) {
  const v = window.mdedit.pmView;
  const doc = v.state.doc;
  let at = null;
  doc.descendants((n, pos) => {
    if (at !== null) return false;
    if (n.isTextblock && n.textContent.includes(word)) at = pos + 1 + n.content.size;
    return at === null;
  });
  if (at === null) return false;
  v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(doc.resolve(at))));
  v.focus();
  return true;
}

export async function sequences(work, log) {
  live = log;
  const results = [];
  const dir = join(work, "seq");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "seq.md");
  const original = "# Sequences\r\n\r\nFirst paragraph.\r\n\r\n$$\r\nE=mc^2\r\n$$\r\n\r\n1. one\r\n2. two\r\n\r\n![pic](pic.png)\r\n";
  writeFileSync(file, original);
  // A 4 × 4 red PNG.
  writeFileSync(join(dir, "pic.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC", "base64"));
  const out = join(work, "seq-out");
  mkdirSync(out, { recursive: true });
  const { app } = await start(work, "sequences", file);
  try {
    // An edit not yet saved is exported; the file stays as it was and the document stays unsaved.
    await app.call(pageCaretEnd, "First paragraph.");
    await app.type(" UNSAVED-EDIT");
    await sleep(300);
    const h1 = join(out, "unsaved.html");
    await exportVia(app, "html", h1);
    const t1 = existsSync(h1) ? readFileSync(h1, "utf8") : "";
    check(results, "an edit not yet saved is in the export; the file is untouched; the title keeps its *", t1.includes("First paragraph. UNSAVED-EDIT") && readFileSync(file, "utf8") === original && (await app.title()).startsWith("*"), `${t1.length} ${await app.title()}`);
    // Raw view active: the raw text is exported.
    await app.toggle();
    await keys(app, chord("Ctrl+End"));
    await app.type("\nRAW-VIEW-LINE\n");
    await sleep(300);
    const h2 = join(out, "raw.html");
    await exportVia(app, "html", h2);
    const t2 = existsSync(h2) ? readFileSync(h2, "utf8") : "";
    check(results, "with the raw view active, its text is exported", t2.includes("RAW-VIEW-LINE") && t2.includes("UNSAVED-EDIT"), t2.slice(-400));
    const d2 = join(out, "raw.docx");
    await exportVia(app, "docx", d2);
    check(results, "with the raw view active, DOCX has its text", existsSync(d2) && docxParts(d2).doc.includes("RAW-VIEW-LINE"));
    await app.toggle();
    // A source editor still open: its text is exported (it is written into the document first).
    await app.eval("(() => { const v = window.mdedit.pmView; let at = null; v.state.doc.descendants((n, p) => { if (n.type.name === 'math_block') at = p; }); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(at)))); return true; })()");
    const box = await app.call(() => {
      const r = document.querySelector(".md-math-block").getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await app.click(box.x, box.y);
    await app.click(box.x, box.y);
    const opened = await waitFor(() => app.eval("!!document.querySelector('.md-source-editor .cm-content')"), 4000);
    await keys(app, chord("Ctrl+End"));
    await app.type(" + NESTED");
    const h3 = join(out, "nested.html");
    await exportVia(app, "html", h3);
    const t3 = existsSync(h3) ? readFileSync(h3, "utf8") : "";
    check(results, "with a formula's source editor open, its text is exported", opened && t3.includes("NESTED"), `${opened} ${t3.length}`);
    await keys(app, ["Escape"]);
    // Ordered lists start where the saved text says (milestone 7 review F11).
    const h4 = join(out, "list.html");
    await exportVia(app, "html", h4);
    const saved = await app.eval("window.mdedit.files.save().then(() => true)");
    const onDisk = readFileSync(file, "utf8");
    const listStart = /<ol( start="(\d+)")?>/.exec(existsSync(h4) ? readFileSync(h4, "utf8") : "");
    const fileStart = /^(\d+)\. one/m.exec(onDisk);
    check(results, "the exported list starts where the saved file does", saved && listStart && fileStart && (listStart[2] ?? "1") === fileStart[1], `${listStart?.[0]} ${fileStart?.[0]}`);
    // Zoom 200 % and the dark theme: the print and the PDF are light and unzoomed.
    await app.invoke("settings_set", { patch: { pageSetup: { size: "a4", landscape: false, margins: [20, 20, 20, 20], header: false, footer: true } } });
    const pdfPlain = join(out, "plain.pdf");
    await exportVia(app, "pdf", pdfPlain);
    await app.invoke("settings_set", { patch: { zoom: 2, theme: "dark" } });
    await sleep(800);
    const pdfZoom = join(out, "zoom-dark.pdf");
    await exportVia(app, "pdf", pdfZoom);
    const printedZoom = join(out, "zoom-dark.printed.pdf");
    const pz = await printToPdf(app, printedZoom);
    if (existsSync(pdfPlain) && existsSync(pdfZoom)) {
      const a = pdfInfo(pdfPlain);
      const b = pdfInfo(pdfZoom);
      const same = a.pages.length === b.pages.length && a.pages.every((p, i) => Math.abs(p.maxX - b.pages[i].maxX) < 2 && Math.abs(p.minX - b.pages[i].minX) < 2);
      check(results, "PDF at 200 % zoom in the dark theme: the same pages as at 100 % (unzoomed)", same, JSON.stringify([a.pages.map((p) => [p.minX, p.maxX]), b.pages.map((p) => [p.minX, p.maxX])]));
      check(results, "PDF in the dark theme is light", b.pages.every((p) => p.background.every((c) => c > 240) && p.darkShare < 0.2), JSON.stringify(b.pages.map((p) => [p.background, p.darkShare])));
    } else check(results, "PDFs written at 100 % and at 200 %", false, `${existsSync(pdfPlain)} ${existsSync(pdfZoom)}`);
    if (pz.exists && existsSync(pdfPlain)) printedChecks(results, pdfInfo(printedZoom), pdfInfo(pdfPlain), "printed at 200 % zoom in the dark theme, against the PDF at 100 % in light", { width: 595.3, height: 841.9 });
    else check(results, "printed at 200 % zoom", false, JSON.stringify(pz));
    await app.invoke("settings_set", { patch: { zoom: 1, theme: "light" } });
    // Cancel: nothing is written.
    await app.invoke("e2e_dialog_answer", { answer: { cancel: true } });
    const before = readdirSync(out).length;
    const rc = await app.eval("window.mdedit.shell.exporter.exportAs('docx')");
    check(results, "cancelling the export dialog writes nothing", rc === false && readdirSync(out).length === before);
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  // An untitled document: its title, and a relative image that has no folder yet is a placeholder.
  const { app: u } = await start(work, "untitled", null);
  try {
    await u.type("Hello untitled\n");
    await u.eval("(() => { const v = window.mdedit.pmView; v.dispatch(v.state.tr.replaceSelectionWith(v.state.schema.nodes.image.create({ src: 'images/x.png', alt: 'rel' }))); return true; })()");
    const h = join(out, "untitled.html");
    const r = await exportVia(u, "html", h);
    const t = existsSync(h) ? readFileSync(h, "utf8") : "";
    check(results, "an untitled document exports, titled by its name, its relative image a placeholder", r.ok && /<title>Untitled<\/title>/.test(t) && t.includes("Hello untitled") && t.includes('aria-label="rel">rel</span>') && !t.includes("<img"), `${JSON.stringify(r)} ${t.slice(t.indexOf("<article"), t.indexOf("<article") + 400)}`);
    const d = join(out, "untitled.docx");
    const rd = await exportVia(u, "docx", d);
    check(results, "an untitled document exports to DOCX", rd.ok && existsSync(d) && docxParts(d).doc.includes("Hello untitled"));
    check(results, "the untitled document is still untitled and unsaved", /^\*?Untitled/.test(await u.title()), await u.title());
  } finally {
    await u.close();
  }
  return results;
}

// ---- 3. the real key and menu paths, Page Setup, the real print dialog ------------------------

const menu = (app, ...path) => keys(app, ["+Alt", path[0], "-Alt", ...path.slice(1)], 300);
const dialogOpen = (app) => app.eval("!!document.querySelector('.dialog')");

export async function menus(work, log, evidence) {
  live = log;
  const results = [];
  const dir = join(work, "menus");
  const file = tourCopy(dir);
  const out = join(work, "menus-out");
  mkdirSync(out, { recursive: true });
  const { app } = await start(work, "menus", file);
  try {
    // File > Export > HTML by its access keys (Alt+F, T, H).
    await app.invoke("e2e_dialog_answer", { answer: { path: join(out, "by-menu.html") } });
    await menu(app, "f", "t", "h");
    await waitFor(() => existsSync(join(out, "by-menu.html")), 20000);
    await waitFor(() => app.eval("window.mdedit.shell.exporter.last?.format === 'html'"), 5000);
    check(results, "Alt+F, T, H (File > Export > HTML) exports", existsSync(join(out, "by-menu.html")) && readFileSync(join(out, "by-menu.html"), "utf8").includes("<h1 id=\"feature-tour\">"));
    // File > Export > Word Document (Alt+F, T, W) with images linked.
    await app.invoke("e2e_dialog_answer", { answer: { path: join(out, "by-menu.docx") } });
    await menu(app, "f", "t", "w");
    await waitFor(() => existsSync(join(out, "by-menu.docx")), 20000);
    check(results, "Alt+F, T, W (File > Export > Word Document) exports", existsSync(join(out, "by-menu.docx")));
    // File > Page Setup (Alt+F, U): Letter, landscape, 12 mm margins, the title at the top.
    await menu(app, "f", "u");
    const shown = await waitFor(() => dialogOpen(app), 3000);
    await app.call(() => {
      const d = document.querySelector(".dialog");
      const [size, orientation] = d.querySelectorAll("select");
      size.value = "letter";
      orientation.value = "landscape";
      for (const m of d.querySelectorAll("input[type=number]")) m.value = "12";
      const [header, footer] = d.querySelectorAll("input[type=checkbox]");
      header.checked = true;
      footer.checked = true;
      return true;
    });
    await app.browser.$('.dialog button[data-id="ok"]').then((b) => b.click());
    await sleep(600);
    const page = await app.eval("window.mdedit.shell.settings.pageSetup");
    check(results, "Alt+F, U (File > Page Setup): the choices are stored", shown && page.size === "letter" && page.landscape && page.margins.every((m) => m === 12) && page.header && page.footer, JSON.stringify(page));
    await app.invoke("e2e_dialog_answer", { answer: { path: join(out, "letter.pdf") } });
    await menu(app, "f", "t", "p");
    await waitFor(() => existsSync(join(out, "letter.pdf")), 30000);
    await waitFor(() => app.eval("window.mdedit.shell.exporter.last?.format === 'pdf'"), 10000);
    if (existsSync(join(out, "letter.pdf"))) {
      const info = pdfInfo(join(out, "letter.pdf"));
      check(results, "the PDF follows Page Setup: Letter landscape (792 × 612 pt), title and page numbers", info.pages.every((p) => Math.abs(p.width - 792) < 2 && Math.abs(p.height - 612) < 2) && info.pages.every((p, i) => p.text.includes(`${i + 1} / ${info.pages.length}`) && p.first.join(" ").includes("Feature tour")), JSON.stringify(info.pages.map((p) => [p.width, p.height, p.first])));
      // 12 mm = 34 pt: the text starts there (within a few points).
      check(results, "the PDF follows Page Setup: 12 mm margins", info.pages.every((p) => p.minX > 30 && p.minX < 50), info.pages.map((p) => p.minX).join(" "));
    } else check(results, "Alt+F, T, P (File > Export > PDF) exports", false);
    // Esc cancels Page Setup.
    await menu(app, "f", "u");
    await waitFor(() => dialogOpen(app), 3000);
    await keys(app, ["Escape"], 300);
    check(results, "Esc closes Page Setup without a change", !(await dialogOpen(app)) && (await app.eval("window.mdedit.shell.settings.pageSetup.size")) === "letter");
    // Review F9: an export over the document's own file is refused; the file and the window stay as they were.
    const own = readFileSync(file);
    const over = await exportVia(app, "html", file);
    const bar = await app.eval("document.querySelector('.bars')?.textContent ?? ''");
    check(results, "an export over the open document's own file is refused, the file unchanged (review F9)", !over.ok && readFileSync(file).equals(own) && bar.includes("is open in MDEdit"), `${JSON.stringify(over)} ${bar}`);
    await app.invoke("settings_set", { patch: { pageSetup: { size: "a4", landscape: false, margins: [20, 20, 20, 20], header: false, footer: true } } });
    // Ctrl+P (File > Print) to Microsoft Print to PDF.
    const printed = join(out, "ctrl-p.pdf");
    await app.invoke("e2e_dialog_answer", { answer: { printer: "Microsoft Print to PDF" } });
    await keys(app, chord("Ctrl+P"), 300);
    let answered;
    try {
      answered = JSON.parse(ps("os-printsave.ps1", ["-RootId", String(app.driver.child.pid), "-Out", printed, "-WaitMs", "60000"]));
    } catch (e) {
      answered = { error: String(e.message ?? e) };
    }
    await waitFor(() => existsSync(printed) && statSync(printed).size > 1000, 30000, 300);
    await sleep(800);
    check(results, "Ctrl+P prints (to Microsoft Print to PDF, its Save dialog answered)", answered.saved && existsSync(printed), JSON.stringify(answered));
    if (existsSync(printed)) {
      const info = pdfInfo(printed);
      check(results, "the print is A4 portrait (Page Setup)", info.pages.every((p) => Math.abs(p.width - 595.3) < 2 && Math.abs(p.height - 841.9) < 2), info.pages.map((p) => `${p.width}x${p.height}`).join(" "));
    }
    check(results, "the overlay is gone after the print", await waitFor(async () => !(await app.eval("!!document.getElementById('print-root')")), 5000));
    // The real print dialog (EX-4): shown with the overlay, closed with Esc without printing.
    await app.eval("(window.__ui = window.mdedit.shell.exporter.print().then(() => window.mdedit.shell.exporter.last), true)");
    const ui = await waitFor(() => app.eval("window.mdedit.shell.exporter.last?.status === 'shown' ? window.mdedit.shell.exporter.last : null"), 15000);
    await sleep(2500);
    const overlay = await app.eval("!!document.getElementById('print-root') && !!document.querySelector('#print-root h1')");
    // The overlay's ids are its own (a diagram's markers would otherwise point at the view's hidden copy).
    const ids = await app.eval("(() => { const els = [...document.querySelectorAll('#print-root [id]')]; return { n: els.length, unique: els.every((e) => document.querySelectorAll('#' + CSS.escape(e.id)).length === 1), svg: !!document.querySelector('#print-root .mermaid-diagram svg marker') }; })()");
    check(results, "the overlay's diagram has ids of its own (its arrowheads are drawn)", ids.unique && ids.svg && ids.n > 0, JSON.stringify(ids));
    if (evidence) ps("os-shot.ps1", ["-Title", "feature-tour.md", "-Out", join(evidence, "print-dialog.png")]);
    check(results, "File > Print without a test printer opens the browser's print dialog with the overlay", ui && overlay, `${JSON.stringify(ui)} ${overlay}`);
    // Closing it needs a key the dialog receives: sent only while the window is in front (BRIEF §4).
    const front = ps("os-front.ps1", ["-Title", "feature-tour.md"]);
    const sent = front === "front" ? ps("os-keys.ps1", ["-Title", "feature-tour.md", "-Keys", "{ESC}"]) : front;
    const gone = sent === "sent" && (await waitFor(async () => !(await app.eval("!!document.getElementById('print-root')")), 8000));
    check(results, "Esc closes the print dialog; the overlay goes with it (afterprint)", gone, `${front} ${sent}`);
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  return results;
}

// ---- 4. the view's sanitizer and the export's agree (§9.3) ----------------------------------------

/** A canonical form of HTML: elements with sorted attributes, and text. */
function pageCanonical(html) {
  const d = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const walk = (n) => {
    if (n.nodeType === 3) return n.data;
    if (n.nodeType !== 1) return "";
    // Image sources depend on what exists (the export leaves out a source it cannot show, the view
    // lets it fail and shows its placeholder), not on the sanitizer: compared without them. The
    // rewriting itself is the same function on both sides (Rust and Vitest tests).
    const attrs = [...n.attributes].filter((a) => !(["img", "source"].includes(n.tagName.toLowerCase()) && ["src", "srcset"].includes(a.name))).map((a) => `${a.name}=${JSON.stringify(a.value)}`).sort().join(" ");
    return `<${n.tagName.toLowerCase()}${attrs ? " " + attrs : ""}>${[...n.childNodes].map(walk).join("")}</${n.tagName.toLowerCase()}>`;
  };
  return [...d.body.childNodes].map(walk);
}

export async function sanitize(work, log) {
  live = log;
  const results = [];
  const vectors = JSON.parse(readFileSync(join(ROOT, "ui", "src", "render", "sanitize-vectors.json"), "utf8")).vectors;
  const dir = join(work, "sanitize");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "sanitize.md");
  // Each vector in a block of its own (a `div` makes it an HTML block whatever it starts with).
  writeFileSync(file, `# Sanitizer\n\n${vectors.map((v) => `<div>${v.html.replace(/\n/g, " ")}</div>`).join("\n\n")}\n`);
  const { app } = await start(work, "sanitize", file);
  try {
    const p = await app.invoke("export_prepare", { request: { snapshot: await app.eval("window.mdedit.controller.snapshot()"), format: "print" } });
    const f = await app.invoke("export_finish", { request: { id: p.id, results: [] } });
    const exported = await app.call(pageCanonical, f.body);
    // The export's body: the heading, then one block per vector.
    const blocks = exported.filter((b) => b.startsWith("<div>"));
    let agree = 0;
    const disagree = [];
    for (const [i, v] of vectors.entries()) {
      const viewHtml = await app.call((html) => window.mdeditSanitize(html), `<div>${v.html.replace(/\n/g, " ")}</div>`);
      const view = await app.call(pageCanonical, viewHtml);
      if (JSON.stringify(view) === JSON.stringify([blocks[i]])) agree++;
      // Milestone 10 (P12 triage): the mutation-XSS vector is parsed differently by html5ever
      // (ammonia) and the browser (DOMPurify); ammonia keeps an inert <img> without a source. Allowed
      // only while the export's block holds none of the vector's forbidden markup and no source.
      else if (/^mutation XSS/.test(v.name) && !v.absent.some((a) => (blocks[i] ?? "").includes(a)) && !/\b(src|href)=/.test(blocks[i] ?? "")) {
        agree++;
        log(`  (known difference, both inert) ${v.name}: view ${view.join("")} | export ${blocks[i]}`);
      } else disagree.push(`${v.name}: view ${view.join("")} | export ${blocks[i]}`);
    }
    check(results, `view (DOMPurify) and export (ammonia) agree on ${agree} of ${vectors.length} vectors (the mutation-XSS vector: both inert, parsed differently)`, agree === vectors.length, disagree.join("\n"));
    // Every vector's rules hold in the exported HTML file too (data: images instead of the protocol).
    const htmlFile = join(dir, "sanitize.html");
    await exportVia(app, "html", htmlFile);
    // Each vector's block of the exported file (the article's `div` children, in order).
    const fileBlocks = await app.call((html) => [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("article > div")].map((d) => d.outerHTML.toLowerCase()), readFileSync(htmlFile, "utf8"));
    const bad = vectors.flatMap((v, i) => v.absent.filter((a) => (fileBlocks[i] ?? "").includes(a.toLowerCase())).map((a) => `${v.name}: ${a} in ${fileBlocks[i]}`));
    check(results, "the exported HTML file has none of the vectors' forbidden markup", bad.length === 0, bad.join("; "));
  } finally {
    await app.close();
  }
  return results;
}

// ---- 5. images: embedded or copied, remote ones blocked until allowed (IMG-6) -------------------

export async function images(work, log) {
  live = log;
  const results = [];
  const red = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC", "base64");
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    res.writeHead(200, { "Content-Type": "image/png" });
    res.end(red);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const dir = join(work, "img", "doc");
  mkdirSync(join(dir, "images"), { recursive: true });
  mkdirSync(join(work, "img", "outside"), { recursive: true });
  writeFileSync(join(dir, "images", "in.png"), red);
  writeFileSync(join(work, "img", "outside", "out.png"), red);
  const file = join(dir, "img.md");
  writeFileSync(file, `# Images\n\n![inside](images/in.png) ![outside](../outside/out.png) ![remote](http://127.0.0.1:${port}/r.png) ![missing](gone.png)\n\n<p><img src="images/in.png" alt="html inside"></p>\n`);
  const out = join(work, "img", "export");
  mkdirSync(out, { recursive: true });
  const { app } = await start(work, "images", file);
  try {
    requests = 0;
    const e1 = join(out, "embed.html");
    await exportVia(app, "html", e1);
    const h1 = readFileSync(e1, "utf8");
    const f1 = await htmlFacts(app, h1);
    // SP-1 (security fix round, 2026-11-15): the image outside the document's folder is left out too.
    check(results, "embedded: local images of the document's folder as data URLs; the outside, remote and missing ones are placeholders; no request made", f1.images.length === 2 && f1.images.every((i) => i.src.startsWith("data:image/png")) && f1.placeholders === 3 && requests === 0 && !h1.includes(`127.0.0.1:${port}`), `${JSON.stringify(f1.images)} ${f1.placeholders} ${requests}`);
    const bar1 = await app.eval("document.querySelector('.bars')?.textContent ?? ''");
    check(results, "SP-1: the export says that 1 image outside the document's folder was left out", bar1.includes("1 image(s) outside the document's folder were left out") && bar1.includes("2 image(s) could not be included"), bar1);
    const pdf = join(out, "blocked.pdf");
    await exportVia(app, "pdf", pdf);
    const d1 = join(out, "blocked.docx");
    await exportVia(app, "docx", d1);
    const docx1 = docxParts(d1);
    check(results, "PDF and DOCX with remote images blocked: no request; DOCX has the alt text instead (also for the image outside the folder)", requests === 0 && existsSync(pdf) && docx1.doc.includes("[remote]") && docx1.doc.includes("[missing]") && docx1.doc.includes("[outside]"), `${requests} ${docx1.doc.includes("[remote]")}`);
    // Linked, into another folder: the images it does not hold are copied next to it.
    const c1 = join(out, "linked.html");
    await exportVia(app, "html", c1, "copy");
    const h2 = readFileSync(c1, "utf8");
    const f2 = await htmlFacts(app, h2);
    const srcs = f2.images.map((i) => i.src);
    const allThere = srcs.every((s) => !/^[a-z]+:/i.test(s) && !s.startsWith("/") && !s.includes("..") && existsSync(join(out, decodeURIComponent(s))));
    check(results, "linked into another folder: relative sources only, each file copied into linked_files; the one outside the document's folder is not (SP-1)", srcs.length === 2 && srcs.every((s) => s.startsWith("linked_files/")) && allThere && existsSync(join(out, "linked_files", "in.png")) && !existsSync(join(out, "linked_files", "out.png")), JSON.stringify(srcs));
    check(results, "the export says what it copied", (await app.eval("document.querySelector('.bars')?.textContent ?? ''")).includes("copied into the folder linked_files"), await app.eval("document.querySelector('.bars')?.textContent ?? ''"));
    // Linked, next to the document: images under its folder stay where they are; the one outside is copied.
    // Review F6: the same export again reuses its copies (no `-1` files, the same sources).
    await exportVia(app, "html", c1, "copy");
    const again = (await htmlFacts(app, readFileSync(c1, "utf8"))).images.map((i) => i.src);
    check(results, "exporting again reuses the copied files (no -1 copies)", JSON.stringify(again) === JSON.stringify(srcs) && readdirSync(join(out, "linked_files")).sort().join(",") === "in.png", `${JSON.stringify(again)} ${readdirSync(join(out, "linked_files"))}`);
    // A different file of the same name in linked_files is never overwritten.
    writeFileSync(join(out, "linked_files", "in.png"), Buffer.from("not the image"));
    await exportVia(app, "html", c1, "copy");
    check(results, "a different file under the copy's name is left alone; the copy takes another name", readFileSync(join(out, "linked_files", "in.png"), "utf8") === "not the image" && existsSync(join(out, "linked_files", "in-1.png")), readdirSync(join(out, "linked_files")).join(","));
    const c2 = join(dir, "beside.html");
    await exportVia(app, "html", c2, "copy");
    const f3 = await htmlFacts(app, readFileSync(c2, "utf8"));
    check(results, "linked beside the document: images/in.png stays, ../outside/out.png is left out (SP-1), nothing is copied", f3.images.some((i) => i.src === "images/in.png") && !f3.images.some((i) => i.src.includes("out.png")) && !existsSync(join(dir, "beside_files")), JSON.stringify(f3.images));
    // "Load remote images": now they are fetched (once) and embedded.
    await app.invoke("images_allow_remote");
    requests = 0;
    const e2 = join(out, "allowed.html");
    await exportVia(app, "html", e2);
    const f4 = await htmlFacts(app, readFileSync(e2, "utf8"));
    check(results, "after Load remote images: the remote image is embedded", f4.images.length === 3 && f4.images.every((i) => i.src.startsWith("data:image/png")) && f4.placeholders === 2 && requests <= 1, `${JSON.stringify(f4.images)} ${requests}`);
    const d2 = join(out, "allowed.docx");
    await exportVia(app, "docx", d2);
    check(results, "after Load remote images: DOCX has the remote picture", !docxParts(d2).doc.includes("[remote]") && docxParts(d2).doc.includes('descr="remote"'));
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
    server.close();
  }
  return results;
}

// ---- 5a. pictures that raw HTML names by a drive path (BUG-020) ---------------------------------

export async function drives(work, log) {
  live = log;
  const results = [];
  const red = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC", "base64");
  const dir = join(work, "drives");
  mkdirSync(dir, { recursive: true });
  for (const f of ["a.png", "b.png"]) writeFileSync(join(dir, f), red);
  const slash = (f) => join(dir, f).replace(/\\/g, "/");
  const lower = (f) => join(dir, f).replace(/^[A-Z]:/, (d) => d.toLowerCase());
  const file = join(dir, "drives.md");
  writeFileSync(file, `# Drive paths\n\n<p><img src="${slash("a.png")}" alt="one"></p>\n\n<p><img src="${lower("a.png")}" srcset="a.png 1x, ${slash("b.png")} 2x" alt="two"></p>\n\n<p><picture><source srcset="${lower("b.png")}" media="(min-width: 1px)"><img src="a.png" alt="three"></picture></p>\n\n<p><a href="${slash("a.png")}">link</a></p>\n`);
  const { app } = await start(work, "drives", file);
  // The pictures of an exported file: their sources, and whether the page can decode them.
  const facts = (html) => app.call(async (h) => {
    const d = new DOMParser().parseFromString(h, "text/html");
    const of = (n) => (d.querySelector(`img[alt="${n}"]`)?.closest("picture")?.querySelector("source") ?? d.querySelector(`img[alt="${n}"]`))?.getAttribute("srcset") ?? null;
    const srcs = [...d.querySelectorAll("article img")].map((i) => i.getAttribute("src"));
    const widths = await Promise.all(srcs.map((s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = s ?? ""; if (!s) r(0); })));
    return { srcs, widths, two: of("two"), three: of("three"), link: [...d.querySelectorAll("article a")].find((a) => a.textContent === "link")?.getAttribute("href") ?? null };
  }, html);
  try {
    const embedded = join(dir, "embedded.html");
    await exportVia(app, "html", embedded);
    const e = await facts(readFileSync(embedded, "utf8"));
    const data = /^data:image\/png;base64,/;
    check(results, "embedded: all three pictures are in the HTML file and can be shown", e.srcs.length === 3 && e.srcs.every((s) => data.test(s ?? "")) && e.widths.every((w) => w === 4), JSON.stringify(e.widths));
    check(results, "embedded: the srcset of the img (1x relative, 2x drive path) and of the source are there", (e.two?.match(/data:image\/png;base64,/g) ?? []).length === 2 && / 1x, data:.* 2x$/.test(e.two ?? "") && data.test(e.three ?? ""), `${e.two?.length} ${e.three?.length}`);
    check(results, "a link to a drive path is still not a link", e.link === null, String(e.link));
    const beside = join(dir, "beside.html");
    await exportVia(app, "html", beside, "copy");
    const b = await facts(readFileSync(beside, "utf8"));
    check(results, "linked beside the document: relative sources only, no drive path", JSON.stringify(b.srcs) === '["a.png","a.png","a.png"]' && b.two === "a.png 1x, b.png 2x" && b.three === "b.png", JSON.stringify(b));
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  return results;
}

// ---- 6. the corpus: real documents export to every format ---------------------------------------

export async function corpus(work, log) {
  live = log;
  const results = [];
  const docs = ["rust-lang--book--src-ch08-02-strings.md", "katex--katex--readme.md", "mermaid-js--mermaid--readme.md", "microsoft--vscode--readme.md"];
  const dir = join(work, "corpus");
  mkdirSync(dir, { recursive: true });
  for (const name of docs) {
    const file = join(dir, name);
    copyFileSync(join(ROOT, "corpus", "c5", "docs", name), file);
    const { app } = await start(work, `corpus-${name.slice(0, 12)}`, file);
    try {
      const h = join(dir, name.replace(/\.md$/, ".html"));
      const d = join(dir, name.replace(/\.md$/, ".docx"));
      const p = join(dir, name.replace(/\.md$/, ".pdf"));
      const r1 = await exportVia(app, "html", h);
      const r2 = await exportVia(app, "docx", d);
      const r3 = await exportVia(app, "pdf", p);
      const f = existsSync(h) ? await htmlFacts(app, readFileSync(h, "utf8")) : null;
      const xmlOk = existsSync(d) ? await app.call((xml) => !new DOMParser().parseFromString(xml, "application/xml").querySelector("parsererror"), docxParts(d).doc) : false;
      const info = existsSync(p) ? pdfInfo(p) : null;
      check(results, `${name}: HTML (no scripts), DOCX (well-formed XML), PDF (${info?.pages.length ?? 0} pages, fonts embedded)`, r1.ok && r2.ok && r3.ok && f && f.scripts === 0 && f.handlers === 0 && xmlOk && info && info.pages.length > 0 && Object.values(info.fonts).every((x) => x.embedded), JSON.stringify([r1, r2, r3, f?.scripts, xmlOk]));
      if (f && f.diagrams.length + f.math.katex > 0) check(results, `${name}: every diagram (${f.diagrams.length}) and formula is rendered, none falls back to its source (review F4)`, f.math.source === 0 && f.diagrams.every((d) => d.svg === 1), JSON.stringify([f.math, f.diagrams.filter((d) => d.svg !== 1)]));
    } finally {
      await app.close();
    }
  }
  return results;
}

// ---- 7. pages: wide tables and code are not cut off; harmless text keeps its colours ------------

export async function pages(work, log) {
  live = log;
  const results = [];
  const dir = join(work, "pages");
  mkdirSync(dir, { recursive: true });
  const cols = Array.from({ length: 14 }, (_, c) => c);
  const cell = (r, c) => `R${r}C${String(c).padStart(2, "0")}unbreakabletoken`;
  const table = [`| ${cols.map((c) => `Head${String(c).padStart(2, "0")}longheading`).join(" | ")} |`, `|${cols.map(() => "---").join("|")}|`, ...[1, 2, 3].map((r) => `| ${cols.map((c) => cell(r, c)).join(" | ")} |`)].join("\n");
  const longCode = "const x = [" + Array.from({ length: 40 }, (_, i) => `"item${i}"`).join(", ") + "]; // ENDOFLINE";
  const tallCode = Array.from({ length: 120 }, (_, i) => `line ${i}`).join("\n") + "\nLASTLINEOFTALLCODE";
  // Milestone 10: a display formula far wider than the text is scaled to fit (it ran into the margin).
  const wideFormula = "$$\n\\text{FORMULASTART} + " + Array.from({ length: 40 }, (_, i) => `a_{${i}}`).join(" + ") + " + \\text{FORMULAEND}\n$$";
  const md = `# Wide content\n\n${wideFormula}\n\n${table}\n\n\`\`\`js\n${longCode}\nlet link = "javascript:void(0)";\n\`\`\`\n\n\`\`\`\n${tallCode}\n\`\`\`\n\n\`\`\`css\n@import "base.css";\n.a { background: url(img.png); }\n\`\`\`\n\n\`\`\`mermaid\nflowchart LR\n  A[javascript: is just text] --> B[url of a page]\n\`\`\`\n`;
  const file = join(dir, "wide.md");
  writeFileSync(file, md);
  const { app } = await start(work, "pages", file);
  try {
    await app.invoke("settings_set", { patch: { pageSetup: { size: "a4", landscape: false, margins: [20, 20, 20, 20], header: false, footer: true } } });
    const pdf = join(dir, "wide.pdf");
    await exportVia(app, "pdf", pdf);
    const dialogLike = join(dir, "wide-dialog.pdf");
    await exportDialogLike(app, dialogLike);
    for (const [label, f] of [["PDF", pdf], ["as the print dialog prints it", dialogLike]]) {
      const info = existsSync(f) ? pdfInfo(f) : null;
      const text = info ? info.pages.map((p) => p.text).join("").replace(/\s+/g, "") : "";
      const missing = [...cols.map((c) => `Head${String(c).padStart(2, "0")}longheading`), ...[1, 2, 3].flatMap((r) => cols.map((c) => cell(r, c))), "ENDOFLINE", "item39", "LASTLINEOFTALLCODE"].filter((w) => !text.includes(w));
      check(results, `${label}: a display formula wider than the text is scaled into the text width: both ends on the page, nothing in the right margin (milestone 10)`, info && text.includes("FORMULASTART") && text.includes("FORMULAEND") && info.pages.every((p) => p.maxX <= p.width - 50), `${text.includes("FORMULASTART")} ${text.includes("FORMULAEND")} ${info?.pages.map((p) => `${p.maxX}/${p.width}`).join(" ")}`);
      check(results, `${label}: all 14 columns of a wide table, the end of a long code line and of a code block taller than a page are on the pages (review F3)`, info && missing.length === 0 && info.pages.every((p) => p.outside.length === 0 && p.maxX <= p.width - 20), `missing ${missing.slice(0, 6).join(", ")} (${missing.length}); ${info?.pages.map((p) => p.maxX).join(" ")}`);
    }
    // Review F4: a code block about url( and @import, and a diagram whose label says javascript:, keep
    // their colours and their picture.
    const html = join(dir, "wide.html");
    await exportVia(app, "html", html);
    const f = await htmlFacts(app, readFileSync(html, "utf8"));
    check(results, "code about url(), @import and javascript: keeps its colours; such a diagram label keeps the diagram (review F4)", f.code.filter(([l, n]) => (l === "css" || l === "js") && n > 0).length === 2 && f.diagrams.length === 1 && f.diagrams[0].svg === 1 && f.diagrams[0].text.includes("javascript:"), JSON.stringify([f.code, f.diagrams]));
    check(results, "no errors in the page", (await errors(app)).length === 0, JSON.stringify(await errors(app)));
  } finally {
    await app.close();
  }
  return results;
}

/** Review F1: a document whose links are not URIs as written (a space, a stray `%`, a UNC path),
 *  exported to DOCX for Word to open. Returns the file. */
export async function linksDocx(work) {
  const dir = join(work, "links");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "links.md");
  writeFileSync(file, "# Links\n\n[my notes](<my notes.md>), [full](https://example.com/100%), [space url](<https://example.com/a b>), [unc](<\\\\\\\\server\\\\share\\\\x.md>), [host](//host/x), [section](#links), [caf\u00e9](caf\u00e9.md).\n");
  const { app } = await start(work, "links", file);
  try {
    const out = join(dir, "links.docx");
    await exportVia(app, "docx", out);
    return existsSync(out) ? out : null;
  } finally {
    await app.close();
  }
}
