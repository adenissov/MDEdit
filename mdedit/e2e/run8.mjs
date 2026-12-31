// Runs the end-to-end checks of milestone 8 (export and print) on the real application: the feature
// document of milestone 7 exported to HTML, PDF and DOCX and printed (the "Ends with"), sequences
// (unsaved edits, the raw view, an open source editor, an untitled document, zoom and dark theme),
// the real key and menu paths with Page Setup and the real print dialog, the sanitizers' agreement,
// images (embedded, copied, remote blocked until allowed), and real documents of the corpus.
//   node e2e/run8.mjs [--evidence <dir>] [--only formats,word,sequences,menus,sanitize,images,drives,corpus,pages]
// Needs PyMuPDF (`py -I e2e/pdfinfo.py`) and the "Microsoft Print to PDF" printer. Nothing is sent to
// a physical printer. With MDEDIT_E2E_WORD=1 the DOCX is also opened in Word (os-word.ps1), if installed.
// Exit code 0 when every check passes.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { removeDir, ROOT } from "./app.mjs";
import { corpus, drives, formats, images, linksDocx, menus, pages, sanitize, sequences } from "./export.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? resolve(argv[argv.indexOf("--evidence") + 1]) : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const lines = [];
const log = (s) => {
  console.log(s);
  lines.push(s);
};
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e8-"));

/** Word, when asked for: opens the exported DOCX without showing it and reports what it sees. */
async function word(dir, log) {
  const results = [];
  const file = evidence && existsSync(join(evidence, "feature-tour.docx")) ? join(evidence, "feature-tour.docx") : null;
  if (process.env.MDEDIT_E2E_WORD !== "1" || !file) {
    log("  skip Word: set MDEDIT_E2E_WORD=1 and run `formats` with --evidence");
    return results;
  }
  const out = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "e2e", "os-word.ps1"), "-File", file], { encoding: "utf8", timeout: 120000 }).trim();
  const r = JSON.parse(out);
  if (r.skipped) {
    log(`  skip Word: ${r.skipped}`);
    return results;
  }
  if (evidence) writeFileSync(join(evidence, "word-open.json"), JSON.stringify(r, null, 2));
  const ok = !r.error && r.styles["Heading 1"] >= 1 && r.styles["Heading 6"] >= 1 && r.tables === 1 && r.pictures >= 6 && r.footnotes === 1 && r.hyperlinks >= 1 && r.listParagraphs >= 7;
  results.push({ name: `Word ${r.version} opens the DOCX: headings, ${r.listParagraphs} list paragraphs, ${r.tables} table, ${r.pictures} pictures, ${r.footnotes} footnote, ${r.hyperlinks} links, ${r.pages} pages`, ok, detail: ok ? "" : out });
  log(`  ${ok ? "ok  " : "FAIL"} ${results[0].name}${ok ? "" : ` — ${out}`}`);
  // Review F1: links that are not URIs as written used to make Word refuse the whole file.
  const links = await linksDocx(dir);
  const out2 = links ? execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "e2e", "os-word.ps1"), "-File", links], { encoding: "utf8", timeout: 120000 }).trim() : '{"error":"no file"}';
  const r2 = JSON.parse(out2);
  const ok2 = !r2.error && r2.hyperlinks === 5;
  results.push({ name: `Word opens a DOCX with a space, a stray %, a UNC path and non-ASCII in its links (${r2.hyperlinks} links; the UNC and //host ones are text; review F1)`, ok: ok2, detail: ok2 ? "" : out2 });
  log(`  ${ok2 ? "ok  " : "FAIL"} ${results[1].name}${ok2 ? "" : ` — ${out2}`}`);
  return results;
}

const sections = [
  ["formats", "Ends with: the feature document exported to HTML, PDF and DOCX, and printed", (w) => formats(w, log, evidence)],
  ["word", "EX-3: the DOCX opened in Word (optional)", (w) => word(w, log)],
  ["sequences", "exports reflect what a save would write now: unsaved edits, raw view, open editor, untitled, zoom and theme", (w) => sequences(w, log)],
  ["menus", "the real key and menu paths, Page Setup, the real print dialog", (w) => menus(w, log, evidence)],
  ["sanitize", "§9.3: the view's sanitizer and the export's agree on the shared vectors", (w) => sanitize(w, log)],
  ["images", "EX-1, IMG-6: embedded, copied, remote images blocked until allowed", (w) => images(w, log)],
  ["drives", "BUG-020: pictures that raw HTML names by a drive path", (w) => drives(w, log)],
  ["corpus", "real documents (C5) in every format", (w) => corpus(w, log)],
  ["pages", "review F3, F4: wide tables and code are not cut off; harmless text keeps its colours", (w) => pages(w, log)],
];

const all = {};
let failures = 0;
try {
  for (const [id, title, run] of sections) {
    if (only && !only.includes(id)) continue;
    log(title);
    const dir = join(work, id);
    mkdirSync(dir, { recursive: true });
    const t0 = Date.now();
    try {
      const results = await run(dir);
      all[id] = { results, ms: Date.now() - t0 };
      failures += results.filter((r) => !r.ok).length;
    } catch (e) {
      log(`  FAIL ${id} threw: ${e?.stack ?? e}`);
      all[id] = { error: String(e?.stack ?? e) };
      failures++;
    }
  }
} finally {
  await removeDir(work);
}
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
if (evidence) {
  writeFileSync(join(evidence, "e2e8-results.json"), JSON.stringify(all, null, 2));
  writeFileSync(join(evidence, "e2e8-log.txt"), lines.join("\n") + "\n");
}
process.exit(failures === 0 ? 0 : 1);
