// Builds the e2e executable (feature `e2e`, never shipped) into mdedit/target/e2e, where app.mjs
// looks for it; the shipped target/release/mdedit.exe is untouched. The target directory is passed
// as an absolute path: the Tauri CLI runs Cargo inside src-tauri, where a relative one would land.
//   node e2e/build.mjs        (or: npm run build, in mdedit/e2e)
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT } from "./paths.mjs";

// VITE_MDEDIT_E2E keeps the page's test hooks (window.mdedit, the command log); the shipped build has none.
const env = { ...process.env, CARGO_TARGET_DIR: join(ROOT, "target", "e2e"), VITE_MDEDIT_E2E: "1" };
const r = spawnSync(process.execPath, [join(ROOT, "ui", "scripts", "tauri.mjs"), "build", "--no-bundle", "--features", "e2e"], { stdio: "inherit", env, cwd: ROOT });
process.exit(r.status ?? 1);
