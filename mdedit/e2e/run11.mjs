// Runs the end-to-end checks of the change batch M11 (e2e/changes.mjs): one section per tracker item.
//   node e2e/run11.mjs [--evidence <dir>] [--only find,save,savebutton,stray]
// Exit code 0 when every check passes.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeDir } from "./app.mjs";
import { findScroll, saveButton, saveScroll, strayBytes } from "./changes.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e11-"));

const sections = [
  ["find", "BUG-001: find scrolls the current match into view while the find bar has the focus", (w) => findScroll(w, log, evidence)],
  ["save", "BUG-003: Save leaves the scroll position alone", (w) => saveScroll(w, log, evidence)],
  ["savebutton", "CR-003: the Save button on the toolbar, the icons in the menus", (w) => saveButton(w, log, evidence)],
  ["stray", "BUG-002: a UTF-8 file with a few Windows-1252 bytes (contract B9a)", (w) => strayBytes(w, log, evidence)],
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
if (evidence) writeFileSync(join(evidence, "e2e11-results.json"), JSON.stringify(all, null, 2));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
