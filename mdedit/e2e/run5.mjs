// Runs the end-to-end flows of milestone 5 (files) on the real application: flows 1, 6 and 7 of
// ARCHITECTURE §13.5, the close prompt, the UTF-16 CRLF round trip, encodings, windows.
//   node e2e/run5.mjs [--evidence <dir>] [--only close,flow1,meta,flow6,flow7,utf16,enc,windows,large,native,review]
// Exit code 0 when every check passes.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, removeDir } from "./app.mjs";
import { closePrompt, encodings, flow1, flow6, flow7, large, metadata, native, review, utf16, windows } from "./files.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
// A milestone 9 run killed in its real-shell section leaves test keys behind (review F5): say so and clean up.
if (existsSync(join(tmpdir(), "mdedit-e2e9-shell-running.json"))) {
  log("note: a killed run9.mjs left test keys in the registry; removing them (e2e/os-shellclean.ps1 -AllRuns)");
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "e2e", "os-shellclean.ps1"), "-AllRuns"], { stdio: "ignore" });
  rmSync(join(tmpdir(), "mdedit-e2e9-shell-running.json"), { force: true });
}
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e5-"));

// Flow 1 over the encoding and line-ending matrix (C6) and a few real documents (C5).
const c6 = readdirSync(join(ROOT, "corpus", "c6")).filter((f) => f.endsWith(".md") || f.endsWith(".txt")).map((f) => `c6/${f}`);
const c5 = ["c5/docs/sharkdp--fd--readme.md", "c5/docs/junegunn--fzf--readme.md", "c5/docs/github--cmark-gfm--readme.md", "c5/docs/rust-lang--book--src-ch08-02-strings.md"];

const sections = [
  ["close", "close prompt (F-7, review F4)", (w) => closePrompt(w, log)],
  ["flow1", `flow 1: open, save, bytes unchanged (${c6.length} C6 files, ${c5.length} C5 files)`, (w) => flow1(w, [...c6, ...c5], log)],
  ["meta", "save keeps attributes, streams, creation time (review F5)", (w) => metadata(w, log)],
  ["flow6", "flow 6: external change, reload, conflict", (w) => flow6(w, log)],
  ["flow7", "flow 7: crash recovery (process kill, render-process kill)", (w) => flow7(w, log, evidence)],
  ["utf16", "UTF-16 with CRLF round trips", (w) => utf16(w, log)],
  ["enc", "Save As with an encoding, unmappable characters, Reopen with encoding", (w) => encodings(w, log)],
  ["windows", "several windows, single instance, command line, recent files", (w) => windows(w, log)],
  ["large", "the large-file path: above 2 MiB opens in raw view (B19)", (w) => large(w, log)],
  ["native", "native dialogs: Save As with the encoding box, Open, not responding", (w) => native(w, log, evidence)],
  ["review", "milestone 5 review fixes: F1, F4, F5, F12, F13", (w) => review(w, log)],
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
if (evidence) writeFileSync(join(evidence, "e2e5-results.json"), JSON.stringify(all, null, 2));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
