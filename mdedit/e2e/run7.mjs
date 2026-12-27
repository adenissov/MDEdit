// Runs the end-to-end checks of milestone 7 (editing features) on the real application: node views
// and the image protocol, its security limits, the feature document written from scratch and read
// by GitHub's renderer (the "Ends with"), paste and copy, images on disk, nested editors, sequences.
//   node e2e/run7.mjs [--evidence <dir>] [--only render,security,document,paste,hostile,copy,images,nested,sequences,reviewed]
// The "Ends with" check renders the saved file with cmark-gfm, GitHub's own engine: set
// MDEDIT_CMARK_GFM to its executable (built from github/cmark-gfm with CMake, milestone 7 report §2).
// Exit code 0 when every check passes. No check touches the system clipboard.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeDir } from "./app.mjs";
import { copy, document, hostilePaste, images, nested, paste, render, reviewedPaste, security, sequences } from "./features.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e7-"));

const sections = [
  ["render", "§6.4, §9.1, IMG-1, IMG-6: node views, images through the protocol, remote images", (w) => render(w, log)],
  ["security", "§9.1, §9.4, NF-3: what the page cannot read through images", (w) => security(w, log)],
  ["document", "Ends with: a document with every feature, written from scratch, read by GitHub's renderer", (w) => document(w, log, evidence)],
  ["paste", "CMD-10, §6.7: rich content, Markdown text, plain text, links, images", (w) => paste(w, log)],
  ["reviewed", "M19 review and BUG-013: a paste and a copy keep the document's words, end in time, and are never in the way of Undo", (w) => reviewedPaste(w, log)],
  ["hostile", "BUG-012: no paste stops a save or a recovery copy, whatever its HTML claims", (w) => hostilePaste(w, log)],
  ["copy", "§6.7: copy and cut as Markdown", (w) => copy(w, log)],
  ["images", "IMG-2 … IMG-5: insert, properties, drop, untitled documents", (w) => images(w, log)],
  ["nested", "§6.4, review F12: the source editors own their keys; one undo entry per session", (w) => nested(w, log)],
  ["sequences", "commands in combination: insert, undo, toggle, save", (w) => sequences(w, log)],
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
if (evidence) writeFileSync(join(evidence, "e2e7-results.json"), JSON.stringify(all, null, 2));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
