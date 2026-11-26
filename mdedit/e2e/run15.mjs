// Runs the end-to-end checks of the change batch M15 (e2e/changes15.mjs): BUG-008, a `<details>` section
// of the formatted view folds like GitHub's (MD-4 v0.13).
//   node e2e/run15.mjs [--evidence <dir>] [--only fold,edges,find,nested,security,export,review,shifted,many,typing]
// Exit code 0 when every check passes.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { removeDir, ROOT } from "./app.mjs";
import { edges, exported, find, fold, many, nested, review, security, shifted, typing } from "./changes15.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e15-"));

const sections = [
  ["fold", "BUG-008: the example folds: no </details>, hidden until the summary is clicked or toggled by keyboard, editable when open; bytes, dirty flag, Ctrl+Z and the raw view untouched", (w) => fold(w, log, evidence)],
  ["edges", "BUG-008: the arrow keys, Backspace, Delete and Enter at a section's edges; Ctrl+A and copy include the hidden content", (w) => edges(w, log)],
  ["find", "BUG-008: Find and Replace open a folded section, forwards, backwards and across the wrap", (w) => find(w, log)],
  ["nested", "BUG-008: nested sections, <details open>, one block holding both tags, two in a row, unclosed and stray tags", (w) => nested(w, log, evidence)],
  ["security", "BUG-008: the file's event handlers on <details> and <summary> stay dead when the section is toggled", (w) => security(w, log)],
  ["export", "BUG-008: HTML export folded as on GitHub; PDF (the print overlay) as the view shows it", (w) => exported(w, log)],
  ["review", "Review of M15, S2, L1, L2, L4, L5: nothing hidden that cannot be opened, undo, Enter, screen readers, a <details> without a summary", (w) => review(w, log)],
  ["shifted", "Re-review of M15, H1: typing above a folded section, then Find, the arrow keys and Backspace", (w) => shifted(w, log)],
  ["many", "Review of M15, M1: typing and folding in a document with 2,000 sections (F-10)", (w) => many(w, log, evidence)],
  ["typing", "BUG-008: typing latency inside an open section of a 500 KB document (F-10)", (w) => typing(w, log, evidence)],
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
// Evidence carries no folder of this computer (temporary paths, the repository) and no account name.
const esc = (p) => p?.replace(/\\/g, "\\\\");
const repo = join(ROOT, "..");
const scrub = (s) => [pathToFileURL(repo).href, repo, esc(repo), work, esc(work), process.env.USERPROFILE, esc(process.env.USERPROFILE), process.env.TEMP, esc(process.env.TEMP), process.env.USERNAME].filter(Boolean).reduce((t, x) => t.split(x).join("<local>"), s);
if (evidence) writeFileSync(join(evidence, "e2e15-results.json"), scrub(JSON.stringify(all, null, 2)));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
