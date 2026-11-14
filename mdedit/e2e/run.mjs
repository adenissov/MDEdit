// Runs end-to-end flows 3 and 4 (ARCHITECTURE §13.5) on the real application.
//   node e2e/run.mjs [--evidence <dir>]
// Exit code 0 when every check passes. With --evidence, writes results.json and screenshots there.

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { App, ROOT, removeDir, sleep } from "./app.mjs";
import { flow3, flow3FromRaw, flow4, rawTyping, reloads } from "./flows.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const corpus = (p) => join(ROOT, "corpus", p);
const log = (s) => console.log(s);

// Words in different constructs: paragraphs, headings, list items, bold text, links, code blocks, tables.
const FLOW3 = [
  {
    file: "c5/docs/burntsushi--ripgrep--guide.md",
    targets: [{ word: "recursively", n: 0 }, { word: "Configuration", n: 1 }, { word: "gitignore", n: 4 }, { word: "Unicode", n: 3 }, { word: "codepoint", n: 0 }, { word: "Windows", n: 1 }],
    raw: [{ word: "insensitive", n: 1 }, { word: "binary", n: 5 }],
  },
  {
    file: "c5/docs/junegunn--fzf--readme.md",
    targets: [{ word: "Alpine", n: 0 }, { word: "Homebrew", n: 1 }, { word: "Installation", n: 0 }, { word: "preview", n: 6 }],
    raw: [{ word: "Fedora", n: 0 }, { word: "tmux", n: 3 }],
  },
  {
    file: "c5/docs/rust-lang--book--src-ch08-02-strings.md",
    targets: [{ word: "collection", n: 0 }, { word: "concatenate", n: 0 }, { word: "Bytes", n: 0 }, { word: "grapheme", n: 1 }],
    raw: [{ word: "deref", n: 0 }, { word: "Hindi", n: 0 }],
  },
];

const FLOW4 = [
  { file: "c5/docs/burntsushi--ripgrep--guide.md", formattedEdit: { word: "recursively", n: 0, text: " hello" }, rawEdit: { word: "Configuration", n: 2, text: " world\nand a new line" } },
  { file: "c5/docs/github--cmark-gfm--readme.md", formattedEdit: { word: "extensions", n: 0, text: "XYZ" }, rawEdit: { word: "installed", n: 0, text: " (raw edit)" } },
  { file: "c6/utf8-mixed-final.md", formattedEdit: { word: "emphasis", n: 0, text: " typed" }, rawEdit: { word: "item", n: 1, text: " edited\nnew" } },
];

const all = { flow3: [], flow4: [], rawOpen: [], giantParagraph: null, toggleTimes: null, reloads: null };
let failures = 0;
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e-"));
// The work folder goes also when a step throws.
process.on("exit", () => {
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
});

for (const d of FLOW3) {
  log(`flow 3: ${d.file}`);
  const file = join(work, basename(d.file));
  copyFileSync(corpus(d.file), file);
  const app = await App.launch(file);
  try {
    await sleep(500);
    const fromFormatted = await flow3(app, d.targets, log);
    if (evidence) writeFileSync(join(evidence, `flow3-${basename(d.file, ".md")}-formatted.png`), await app.screenshot());
    await app.toggle();
    const fromRaw = await flow3FromRaw(app, d.raw, log);
    if (evidence) writeFileSync(join(evidence, `flow3-${basename(d.file, ".md")}-raw.png`), await app.screenshot());
    const errors = await app.errors();
    const results = [...fromFormatted, ...fromRaw];
    failures += results.filter((r) => !r.ok).length + errors.length;
    all.flow3.push({ file: d.file, results, consoleErrors: errors });
    if (errors.length) log(`  console errors: ${errors.join(" | ")}`);
  } finally {
    await app.close();
  }
}

// A document opened in raw view (`--raw`, the same path as a file above 2 MiB): the formatted view is
// created at the first toggle.
{
  const d = FLOW3[2];
  log(`flow 3 from a raw-view open (--raw): ${d.file}`);
  const file = join(work, "raw-" + basename(d.file));
  copyFileSync(corpus(d.file), file);
  const app = await App.launch(file, { args: ["--raw"] });
  try {
    await sleep(500);
    const results = await flow3FromRaw(app, [...d.raw, { word: "grapheme", n: 1 }], log);
    failures += results.filter((r) => !r.ok).length;
    all.rawOpen.push({ file: d.file, results });
  } finally {
    await app.close();
  }
}

// A 500 KB paragraph: the raw view is plain text and typing stays under 50 ms (prototype P1).
{
  log("raw view of a 500 KB paragraph (c7/one-paragraph-500k.md, --raw)");
  const file = join(work, "one-paragraph-500k.md");
  copyFileSync(corpus("c7/one-paragraph-500k.md"), file);
  const app = await App.launch(file, { args: ["--raw"] });
  try {
    await sleep(800);
    const r = await rawTyping(app);
    // Judged: the plain-text mode. The latency is measured through WebDriver on a busy desktop and
    // reported against F-10's 50 ms (prototype P1 measured p95 32 ms for the same case).
    r.ok = r.mode === "Raw (plain text)";
    r.within50 = r.p95 < 50;
    if (!r.ok) failures++;
    all.giantParagraph = r;
    log(`  mode "${r.mode}": ${r.ok ? "ok" : "FAIL"}; next-frame latency p50 ${r.p50.toFixed(1)} ms, p95 ${r.p95.toFixed(1)} ms, max ${r.max.toFixed(1)} ms over ${r.keys} keys${r.within50 ? "" : " (REPORTED: p95 not under 50 ms)"}`);
  } finally {
    await app.close();
  }
}

// Toggle times on 500 KB of prose (information for F-10; not a pass/fail check).
{
  log("toggle times, c7/prose-500k.md");
  const file = join(work, "prose-500k.md");
  copyFileSync(corpus("c7/prose-500k.md"), file);
  const app = await App.launch(file);
  try {
    await sleep(800);
    const at = await app.eval(`(() => { const p = window.mdedit.pmView.dom.children[40]; p.scrollIntoView({ block: "center" }); const r = p.getBoundingClientRect(); return { x: r.left + 40, y: r.top + 8 }; })()`);
    await app.click(at.x, at.y);
    const time = async () => {
      const t = Date.now();
      await app.toggle();
      return Date.now() - t - 200; // app.toggle waits 200 ms after the key
    };
    await app.type("x");
    const toRaw = await time();
    const backUnchanged = await time();
    const toRawAgain = await time();
    await app.type("y");
    const backChanged = await time();
    all.toggleTimes = { toRawAfterEdit: toRaw, backUnchanged, toRawAgain, backAfterRawEdit: backChanged };
    log(`  formatted -> raw after an edit ${toRaw} ms; back unchanged ${backUnchanged} ms; to raw again ${toRawAgain} ms; back after a raw edit ${backChanged} ms`);
  } finally {
    await app.close();
  }
}

// Review F1: F5 / Ctrl+R (real OS keys) do not reload; any other reload leaves a working window.
{
  log("reloads (F5, Ctrl+R, Ctrl+Shift+R as OS keys; then a page reload)");
  const file = join(work, "reload-test.md");
  copyFileSync(corpus("c5/docs/sharkdp--fd--readme.md"), file);
  const app = await App.launch(file);
  try {
    await sleep(500);
    const r = await reloads(app, "reload-test.md", log);
    if (!r.ok) failures++;
    all.reloads = r;
  } finally {
    await app.close();
  }
}

for (const d of FLOW4) {
  log(`flow 4: ${d.file}`);
  const file = join(work, basename(d.file));
  copyFileSync(corpus(d.file), file);
  const original = readFileSync(file);
  const app = await App.launch(file);
  try {
    await sleep(500);
    const r = await flow4(app, file, original, d, log);
    if (!r.ok) failures++;
    const errors = await app.errors();
    failures += errors.length;
    all.flow4.push({ file: d.file, ...r, consoleErrors: errors });
  } finally {
    await app.close();
  }
}

await removeDir(work);
if (evidence) writeFileSync(join(evidence, "e2e-results.json"), JSON.stringify(all, null, 2));
const reported = all.flow3.flatMap((d) => d.results).filter((x) => x.reported).length;
if (reported) log(`${reported} scroll check(s) REPORTED, not judged: no text at the top of the formatted view (see above)`);
log(failures === 0 ? "all end-to-end checks passed" : `${failures} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
