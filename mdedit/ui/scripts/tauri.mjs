// Runs the local Tauri CLI with the project layout of ARCHITECTURE §7.1:
// the frontend is ui/, the Tauri app is ../src-tauri (not a subfolder of ui/).
//
// For a build (requirement UI-9, CR-001, BUG-005) it also:
// - works out the commit ID shown in Help > About (`MDEDIT_COMMIT`: the short ID of HEAD, "+" when
//   the files of mdedit/ differ from it, "unknown" without git);
// - maps every folder of this computer that the compiler would write into the exe (panic messages
//   name the source files: Cargo's package cache, the repository) to a neutral name, with rustc's
//   --remap-path-prefix, read from the environment here and never written into the repository;
// - runs the path check (check-exe.mjs) on the exe it made, and fails when it finds anything.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ui = resolve(here, "..");
const mdedit = resolve(ui, "..");
const repo = resolve(mdedit, "..");
const require = createRequire(import.meta.url);
const cli = require.resolve("@tauri-apps/cli/tauri.js");
const args = process.argv.slice(2);
const building = args[0] === "build";

/** The commit label (the same rule as src-tauri/src/buildid.rs). */
function commitId() {
  const git = (a) => {
    const r = spawnSync("git", a, { cwd: mdedit, encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const hash = git(["rev-parse", "--short=7", "HEAD"]);
  if (!hash || !/^[0-9a-f]{7,40}$/i.test(hash)) return "unknown";
  const status = git(["status", "--porcelain", "--", "."]);
  return hash.toLowerCase() + (status === null || status !== "" ? "+" : "");
}

/** rustc flags that map this computer's folders to neutral names: the user profile, Cargo's home, rustup's home, the repository. The last match wins in rustc, so the longest come last. */
function remapFlags() {
  const profile = process.env.USERPROFILE || homedir();
  const maps = [
    [profile, "/home"],
    [process.env.CARGO_HOME || join(profile, ".cargo"), "/cargo"],
    [process.env.RUSTUP_HOME || join(profile, ".rustup"), "/rustup"],
    [repo, "/src"],
  ];
  const flags = [];
  for (const [from, to] of maps) {
    if (!from) continue;
    // Both spellings of the drive letter: Cargo passes the path as it got it.
    const variants = new Set([from, from[0].toUpperCase() + from.slice(1), from[0].toLowerCase() + from.slice(1)]);
    for (const v of variants) flags.push(`--remap-path-prefix=${v}=${to}`);
  }
  return flags;
}

const env = { ...process.env, TAURI_FRONTEND_PATH: ui, TAURI_APP_PATH: resolve(ui, "../src-tauri") };
let cargoArgs = [];
if (building) {
  // RUSTFLAGS and CARGO_ENCODED_RUSTFLAGS replace every rustflags of Cargo's configuration, so the path
  // mapping passed below (and the static C runtime of .cargo/config.toml) would be dropped silently.
  for (const v of ["RUSTFLAGS", "CARGO_ENCODED_RUSTFLAGS"]) {
    if (process.env[v]) {
      console.error(`${v} is set: it replaces the build's own compiler flags (the path mapping of UI-9 and the static C runtime). Unset it for this build.`);
      process.exit(1);
    }
  }
  env.MDEDIT_COMMIT = commitId();
  // Added to the rustflags of .cargo/config.toml (same key: Cargo joins the two lists), so the static
  // C runtime stays. Passed on the command line, so no path of this computer is written anywhere.
  const toml = (s) => `'${s}'`;
  if (remapFlags().some((f) => f.includes("'"))) {
    console.error("a folder name holds a ' ; the path mapping cannot be passed to Cargo");
    process.exit(1);
  }
  cargoArgs = ["--", "--config", `target.'cfg(all(windows, target_env = "msvc"))'.rustflags=[${remapFlags().map(toml).join(",")}]`];
}
const r = spawnSync(process.execPath, [cli, ...args, ...cargoArgs], { stdio: "inherit", env, cwd: ui });
if (r.status !== 0 || !building) process.exit(r.status ?? 1);

// The path check on the exe this build made.
const target = process.env.CARGO_TARGET_DIR ? resolve(process.env.CARGO_TARGET_DIR) : join(mdedit, "target");
const exe = join(target, args.includes("--debug") ? "debug" : "release", "mdedit.exe");
if (!existsSync(exe)) {
  console.error("path check: the built mdedit.exe was not found");
  process.exit(1);
}
console.log(`build: commit ${env.MDEDIT_COMMIT}`);
const check = spawnSync(process.execPath, [join(here, "check-exe.mjs"), exe], { stdio: "inherit" });
process.exit(check.status ?? 1);
