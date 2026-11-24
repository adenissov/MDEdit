// Runs the end-to-end checks of the change batch M14 (e2e/changes14.mjs): CR-009, the raw view colours a
// file by its language (V-2, V-10 v0.12); BUG-007, Find Previous with the caret inside a match.
//   node e2e/run14.mjs [--evidence <dir>] [--only languages,markdown,saveas,firstline,overlay,large,later,margins,bug007,codeperf]
// codeperf (typing latency on large code files, about 25 minutes) runs only when named in --only;
// MDEDIT_E2E_CODEPERF_ONLY=json-500k,python-2m limits it to some files.
// Exit code 0 when every check passes.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { removeDir, ROOT } from "./app.mjs";
import { arrivesLater, codePerf, margins, findPrevious, firstLine, languages, largeFallback, markdownUnchanged, overlay, saveAsLanguage } from "./changes14.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e14-"));

const sections = [
  ["languages", "CR-009: each language's tokens carry its colours in the light, dark and high-contrast themes; status bar; spell check in comments and strings (V-10)", (w) => languages(w, log, evidence)],
  ["markdown", "CR-009: a .md file keeps Markdown's colours (V-2)", (w) => markdownUnchanged(w, log, evidence)],
  ["saveas", "CR-009: the language follows the file name (Save As), the bytes on disk and the formatted view do not change; untitled is Markdown", (w) => saveAsLanguage(w, log)],
  ["firstline", "CR-009: no extension: a #! line naming python or node, an <?xml declaration (V-10)", (w) => firstLine(w, log)],
  ["overlay", "CR-009 with M13: select all and Find over coloured text", (w) => overlay(w, log, evidence)],
  ["large", "CR-009: a large code file over its language's limit falls back to plain text (V-10, F-10)", (w) => largeFallback(w, log)],
  ["later", "Review of M14, M1 and L3: a long line pasted, and Reload under the same name, choose the plain-text rule and the language again", (w) => arrivesLater(w, log, evidence)],
  ["margins", "Re-review of M14, L4, N4, N5: a margin at the size limit, the line where a change starts, a pasted first line", (w) => margins(w, log)],
  ["bug007", "BUG-007: Find Previous with the caret inside a match goes to the match before it (CMD-9 v0.10)", (w) => findPrevious(w, log)],
  ["codeperf", "CR-009: typing latency in the raw view of large code files, per language (F-10)", (w) => codePerf(w, log, evidence, { only: process.env.MDEDIT_E2E_CODEPERF_ONLY?.split(",") ?? null }), "opt-in"],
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
// Evidence carries no folder of this computer (temporary paths, the repository) and no account name.
const esc = (p) => p?.replace(/\\/g, "\\\\");
const repo = join(ROOT, "..");
const scrub = (s) => [pathToFileURL(repo).href, repo, esc(repo), work, esc(work), process.env.USERPROFILE, esc(process.env.USERPROFILE), process.env.TEMP, esc(process.env.TEMP), process.env.USERNAME].filter(Boolean).reduce((t, x) => t.split(x).join("<local>"), s);
if (evidence) writeFileSync(join(evidence, "e2e14-results.json"), scrub(JSON.stringify(all, null, 2)));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
