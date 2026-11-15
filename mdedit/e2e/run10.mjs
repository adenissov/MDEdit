// Runs the end-to-end checks of milestone 10 (hardening) on the e2e build:
//   node e2e/run10.mjs [--evidence <dir>] [--only perf,a11y,keys,contrast]
// perf: F-10 on the C7 documents (open, typing latency by Event Timing, memory); a11y: axe-core and the
// accessibility tree; keys: where the keyboard focus goes; contrast: emulated Windows contrast themes.
// Every run compares Windows' caches of executables (MuiCache, Program Compatibility Assistant) and the
// tests' registry key before and after (BRIEF §4). Exit code 0 when every check passes.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { removeDir } from "./app.mjs";
import { a11y, contrast, keyboardPass, perf } from "./hardening.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e10-"));
const snaps = mkdtempSync(join(tmpdir(), "mdedit-e2e10-snap-"));
const snapshot = (dir) => execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "os-hkcu-snapshot.ps1"), "-Out", dir, "-Light"], { encoding: "utf8" });
snapshot(join(snaps, "before"));

const sections = [
  ["perf", "F-10, NF-2: the C7 documents in both views: open, typing latency (Event Timing), memory", async (w) => (await perf(w, log, evidence)).results],
  ["a11y", "NF-5: axe-core on every state of the shell; roles and names in the accessibility tree", (w) => a11y(w, log, evidence)],
  ["keys", "NF-5, UI-7: keyboard only: menus, dialogs, F6 panes, toolbar arrows; the focus always visible", (w) => keyboardPass(w, log, evidence)],
  ["contrast", "NF-5: Windows contrast themes (emulated forced colors, dark and light palettes)", (w) => contrast(w, log, evidence)],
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
// Windows writes its caches late: compare after a pause.
await new Promise((r) => setTimeout(r, 5000));
snapshot(join(snaps, "after"));
const same = ["muicache", "pca", "mdedittest"].map((k) => {
  const read = (s) => {
    try {
      return readFileSync(join(snaps, s, `${k}.reg`));
    } catch {
      return Buffer.alloc(0);
    }
  };
  return [k, read("before").equals(read("after"))];
});
const stateOk = same.every(([, ok]) => ok);
log(`  ${stateOk ? "ok  " : "FAIL"} the user's state: ${same.map(([k, ok]) => `${k} ${ok ? "unchanged" : "CHANGED"}`).join(", ")}`);
all.state = { results: [{ name: "MuiCache, Program Compatibility Assistant store and the tests' key unchanged", ok: stateOk, detail: JSON.stringify(same) }] };
if (!stateOk) failures++;
await removeDir(snaps);
const scrub = (s) => [process.env.USERPROFILE, process.env.USERPROFILE?.replace(/\\/g, "\\\\"), process.env.USERNAME].filter(Boolean).reduce((t, x) => t.split(x).join(x === process.env.USERNAME ? "<user>" : "%USERPROFILE%"), s);
if (evidence) writeFileSync(join(evidence, "e2e10-results.json"), scrub(JSON.stringify(all, null, 2)));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
