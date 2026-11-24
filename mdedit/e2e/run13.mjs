// Runs the end-to-end checks of the change batch M13 (e2e/changes13.mjs): one section per tracker item.
//   node e2e/run13.mjs [--evidence <dir>] [--only find,selection,longline,selperf]
// selperf (selecting all of the M10 performance documents, about 10 minutes) runs only when named in --only.
// Exit code 0 when every check passes.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeDir } from "./app.mjs";
import { findFromCaret, selectionEnds, selectionLongLine, selectPerf } from "./changes13.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e13-"));

const sections = [
  ["find", "CR-007: find starts at the caret, a click while the bar is open moves the start, and it wraps (CMD-9 v0.10)", (w) => findFromCaret(w, log, evidence)],
  ["selection", "CR-008: the selection is painted up to each line's real end, a selected line break one space wide (V-9 v0.11)", (w) => selectionEnds(w, log, evidence, { record: evidence ? join(evidence, "cr008-measurements.json") : null })],
  ["longline", "Review of M13, M1: a selected wrapped line longer than 4,000 characters stays painted when scrolled inside", (w) => selectionLongLine(w, log, evidence)],
  ["selperf", "CR-008: selecting all of a large document (the M10 performance documents) in both views", (w) => selectPerf(w, log, evidence), "opt-in"],
];

const all = {};
let failures = 0;
try {
  for (const [id, title, run, optIn] of sections) {
    if ((only && !only.includes(id)) || (optIn && !only)) continue;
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
if (evidence) writeFileSync(join(evidence, "e2e13-results.json"), JSON.stringify(all, null, 2));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
