// The full end-to-end suite (milestone 10): every suite, one at a time, with a cleanup between them,
// and one summary.
//   node e2e/all.mjs [--evidence <dir>] [--only run,run5,run6,run7,run8,run9,run10,run11,run12,run13,run14,run15,run16] [--skip …]
// One suite at a time, because this PC has limited RAM: before each suite every process a suite may have left
// (the e2e executable, its WebView2 processes, tauri-driver, Edge WebDriver) is ended, and the next
// one starts only when at least MDEDIT_E2E_MIN_FREE_MB (default 1200) MB are free; after two minutes
// without enough memory it is skipped and the summary says so (no retry loop).
// Opt-ins are passed through from the environment: MDEDIT_E2E_SHELL_TESTS (run9's real-shell section),
// MDEDIT_E2E_CLIPBOARD, MDEDIT_E2E_WORD, MDEDIT_CMARK_GFM (run7, run8). Exit code 0 when every suite passed.

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { freemem } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXE } from "./paths.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
const evidence = opt("--evidence");
const only = opt("--only")?.split(",");
const skip = opt("--skip")?.split(",") ?? [];
const minFree = Number(process.env.MDEDIT_E2E_MIN_FREE_MB ?? 1200);

const SUITES = [
  ["run", "milestone 4: views and handover (flows 3, 4)"],
  ["run5", "milestone 5: files, windows, recovery (flows 1, 6, 7)"],
  ["run6", "milestone 6: the shell (every command by keyboard, themes, zoom, context menu, find, settings)"],
  ["run7", "milestone 7: editing features"],
  ["run8", "milestone 8: export and print"],
  ["run9", "milestone 9: Windows integration"],
  ["run10", "milestone 10: performance, accessibility, keyboard, contrast themes"],
  ["run11", "M11 change batch: find scrolls (BUG-001), save keeps the scroll (BUG-003), Save button and menu icons (CR-003), UTF-8 with stray bytes (BUG-002)"],
  ["run12", "M12 change batch: files handed over to a running MDEdit open in front (BUG-004), the starting view by extension (CR-004)"],
  ["run13", "M13 change batch: find starts at the caret and wraps (CR-007), the selection ends at each line's real end (CR-008)"],
  ["run14", "M14 change batch: the raw view colours a file by its language (CR-009), Find Previous from inside a match (BUG-007)"],
  ["run15", "M15 change batch: a <details> section folds in the formatted view as on GitHub (BUG-008)"],
  ["run16", "M19 change batch: the raw view's left edge as a light-grey line, with line numbers in the same grey (CR-011)"],
];

/** Ends what a suite may have left running: the e2e executable's processes and the WebDriver programs. */
function cleanup() {
  const exe = EXE.replace(/'/g, "''");
  const script = `
    $ids = @()
    $ids += Get-Process mdedit -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' -or $_.Path -like '*\\mdedit-e2e*' } | ForEach-Object { $_.Id }
    $ids += Get-Process tauri-driver, msedgedriver -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }
    $ids += Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*mdedit-e2e*' -or $_.CommandLine -like '*mdedit-coldstart*' } | ForEach-Object { $_.ProcessId }
    foreach ($i in $ids) { Stop-Process -Id $i -Force -ErrorAction SilentlyContinue }
    Write-Output $ids.Count`;
  try {
    return Number(execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim()) || 0;
  } catch {
    return 0;
  }
}

async function waitForMemory() {
  for (let t = 0; t < 120; t += 5) {
    if (freemem() / 1048576 >= minFree) return true;
    await new Promise((r) => setTimeout(r, 5000));
  }
  return false;
}

if (evidence) mkdirSync(evidence, { recursive: true });
const summary = [];
for (const [id, title] of SUITES) {
  if ((only && !only.includes(id)) || skip.includes(id)) continue;
  const left = cleanup();
  if (left) console.log(`(cleanup: ended ${left} process(es) left before ${id})`);
  if (!(await waitForMemory())) {
    console.log(`== ${id}: SKIPPED, less than ${minFree} MB free for two minutes`);
    summary.push({ id, title, status: "skipped (memory)", ms: 0 });
    continue;
  }
  console.log(`== ${id}: ${title} (${Math.round(freemem() / 1048576)} MB free)`);
  const args = [join(HERE, `${id}.mjs`)];
  if (evidence) args.push("--evidence", join(evidence, id));
  const t0 = Date.now();
  // The suite's output is shown as it comes, and kept for the summary line.
  let out = "";
  const r = await new Promise((resolve) => {
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"], cwd: dirname(HERE) });
    child.stdout.on("data", (d) => {
      out += d;
      process.stdout.write(d);
    });
    child.on("close", (status, signal) => resolve({ status, signal }));
  });
  const last = out.trim().split(/\r?\n/).filter((l) => /checks? (passed|failed)|check\(s\) failed/.test(l)).pop() ?? "";
  summary.push({ id, title, status: r.status === 0 ? "passed" : r.signal ? `killed (${r.signal})` : `failed (exit ${r.status})`, line: last, ms: Date.now() - t0 });
}
cleanup();
console.log("\n== summary");
for (const s of summary) console.log(`${s.status.padEnd(18)} ${s.id.padEnd(6)} ${Math.round(s.ms / 1000)} s  ${s.line ?? ""}`);
const ok = summary.length > 0 && summary.every((s) => s.status === "passed");
console.log(ok ? `all ${summary.length} suites passed` : `${summary.filter((s) => s.status !== "passed").length} of ${summary.length} suites did not pass`);
if (evidence) writeFileSync(join(evidence, "all-summary.json"), JSON.stringify(summary, null, 2));
process.exit(ok ? 0 : 1);
