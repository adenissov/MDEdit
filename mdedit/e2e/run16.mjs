// Runs the end-to-end checks of CR-011, milestone M19 (e2e/changes16.mjs): the raw view shows the left edge
// of its text as a light-grey line, with line numbers in the same grey, on by default (V-2 v0.16).
//   node e2e/run16.mjs [--evidence <dir>] [--only defaults,switching,widths,height,colours,wrapped,sideways,nottext,formatted]
// Exit code 0 when every check passes.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { removeDir, ROOT } from "./app.mjs";
import { colours, defaults, formatted, fullHeight, notText, sideways, switching, widths, wrapped } from "./changes16.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e16-"));

const sections = [
  ["defaults", "CR-011: the line numbers are on by default; a stored value wins, a missing one means on; the line is always there", (w) => defaults(w, log, evidence)],
  ["switching", "CR-011: View > Line Numbers and Settings switch the numbers and the choice is kept; the line stays", (w) => switching(w, log, evidence)],
  ["widths", "CR-011: the line is at the text at 700, 1280 and 2560 px, with and without word wrap and numbers", (w) => widths(w, log, evidence)],
  ["height", "CR-011: the line runs over the pane's full height, also below a short document", (w) => fullHeight(w, log, evidence)],
  ["colours", "CR-011: line and numbers in one grey, light and dark; system colours in contrast themes; no highlighted number", (w) => colours(w, log, evidence)],
  ["wrapped", "CR-011: a wrapped line has one number, on its first row", (w) => wrapped(w, log, evidence)],
  ["sideways", "CR-011: a long line scrolled sideways does not show through the numbers or left of the line", (w) => sideways(w, log, evidence)],
  ["nottext", "CR-011: the numbers are not selected, copied, found or read out", (w) => notText(w, log, evidence)],
  ["formatted", "CR-011: the formatted view has neither", (w) => formatted(w, log, evidence)],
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
if (evidence) writeFileSync(join(evidence, "e2e16-results.json"), scrub(JSON.stringify(all, null, 2)));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
