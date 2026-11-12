// Runs the local Tauri CLI with the project layout of ARCHITECTURE §7.1:
// the frontend is ui/, the Tauri app is ../src-tauri (not a subfolder of ui/).
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ui = resolve(here, "..");
const require = createRequire(import.meta.url);
const cli = require.resolve("@tauri-apps/cli/tauri.js");
const env = { ...process.env, TAURI_FRONTEND_PATH: ui, TAURI_APP_PATH: resolve(ui, "../src-tauri") };
const r = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: "inherit", env, cwd: ui });
process.exit(r.status ?? 1);
