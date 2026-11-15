// Runs the end-to-end checks of milestone 9 (Windows integration) on the e2e build:
//   node e2e/run9.mjs [--evidence <dir>] [--only runtime,registration,repair,geometry,sequences,shell]
// The `shell` section touches the real per-user shell state (test names only, removed afterwards)
// and runs only with MDEDIT_E2E_SHELL_TESTS=1; MDEDIT_E2E_DEFAULT_APPS=1 also lets it open Windows
// Settings once. Every run ends by removing what Windows recorded about its executables (MuiCache,
// Program Compatibility Assistant) and comparing the per-user state with its start (review F1); a
// run that was killed is cleaned up by the next one, or by `powershell -File e2e/os-shellclean.ps1 -AllRuns`.
// Exit code 0 when every check passes.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { removeDir } from "./app.mjs";
import { finalState, geometry, registration, repair, runtime, sequences, shell, SHELL_MARKER, snapshot } from "./integration.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const clean = (args) => {
  try {
    return JSON.parse(execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "os-shellclean.ps1"), ...args], { encoding: "utf8" }).trim().split(/\r?\n/).pop());
  } catch {
    return { removed: [] };
  }
};

// A run killed before (review F5): its test keys, and every run's cache values, go first.
const earlier = clean(["-AllRuns"]).removed ?? [];
if (existsSync(SHELL_MARKER) || earlier.length) {
  log(`note: an earlier run left ${earlier.length} key(s) or value(s) of the tests; removed (os-shellclean.ps1 -AllRuns)`);
  rmSync(SHELL_MARKER, { force: true });
}

// Under %TEMP%: Windows never adds files there to the user's Recent items.
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e9-"));
const full = process.env.MDEDIT_E2E_SHELL_TESTS === "1" && (!only || only.includes("shell"));
const snaps = mkdtempSync(join(tmpdir(), "mdedit-e2e9-snap-"));
snapshot(join(snaps, "before"), full);

// Ctrl+C or a kill of the terminal: the cleanup still runs (synchronously) before the process ends.
let finished = false;
const emergency = (code) => {
  if (finished) return;
  finished = true;
  clean(["-Work", work]);
  clean([]);
  rmSync(SHELL_MARKER, { force: true });
  process.exit(code);
};
process.on("SIGINT", () => emergency(130));
process.on("SIGTERM", () => emergency(143));
process.on("SIGHUP", () => emergency(129));

const sections = [
  ["runtime", "TC-5: the missing WebView2 runtime", (w) => runtime(w, log, evidence)],
  ["registration", "W-1, F-9: Register, Unregister, Default Apps, the jump-list calls (sandbox keys)", (w) => registration(w, log, evidence)],
  ["repair", "W-2: the executable moves; the repair prompt (sandbox keys)", (w) => repair(w, log, evidence)],
  ["geometry", "UI-6: size and position, monitors, DPI", (w) => geometry(w, log)],
  ["sequences", "a second launch while a dialog is open; five launches at once", (w) => sequences(w, log)],
  ["shell", "the real shell: Open with, the open command, move and repair (MDEDIT_E2E_SHELL_TESTS=1)", (w) => shell(w, log, evidence)],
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
  log("the end of the run: Windows' caches of its executables, and the state compared with the start");
  try {
    const results = await finalState(work, join(snaps, "before"), join(snaps, "after"), full, log, evidence);
    all.final = { results };
    failures += results.filter((r) => !r.ok).length;
  } catch (e) {
    log(`  FAIL final threw: ${e?.stack ?? e}`);
    failures++;
  }
  finished = true;
  await removeDir(snaps);
}
// Evidence is committed: the user's profile folder and name are replaced.
const scrub = (s) => [process.env.USERPROFILE, process.env.USERPROFILE?.replace(/\\/g, "\\\\"), process.env.USERNAME].filter(Boolean).reduce((t, x) => t.split(x).join(x === process.env.USERNAME ? "<user>" : "%USERPROFILE%"), s);
if (evidence) writeFileSync(join(evidence, "e2e9-results.json"), scrub(JSON.stringify(all, null, 2)));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
