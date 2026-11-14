// Runs the end-to-end checks of milestone 6 (the shell) on the real application: every command by
// keyboard (UI-7), the theme switch (V-7), the zoom range (V-8), the context menu (UI-4, SP-2), find
// and replace (CMD-9), settings (§11.5).
//   node e2e/run6.mjs [--evidence <dir>] [--only keyboard,theme,zoom,context,find,settings]
// Exit code 0 when every check passes. The context-menu checks bring the window to the front and send
// real keys to WebView2's menu while it is in front (os-keys.ps1).

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeDir } from "./app.mjs";
import { contextMenu, find, keyboard, settings, themes, zoom } from "./shell.mjs";

const argv = process.argv.slice(2);
const evidence = argv.includes("--evidence") ? argv[argv.indexOf("--evidence") + 1] : null;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const log = (s) => console.log(s);
const work = mkdtempSync(join(tmpdir(), "mdedit-e2e6-"));

const sections = [
  ["keyboard", "UI-7: every command of the menus by access keys, and every shortcut", (w) => keyboard(w, log, evidence)],
  ["theme", "V-7: light, dark, follow system; both views, all the chrome, no restart; persisted", (w) => themes(w, log, evidence)],
  ["zoom", "V-8: 50–400 %, both views, the ends clamp, chrome unscaled, persisted", (w) => zoom(w, log, evidence)],
  ["context", "UI-4, SP-2: the native context menu with spelling, the app's items, keyboard", (w) => contextMenu(w, log, evidence)],
  ["find", "CMD-9: find and replace in both views", (w) => find(w, log, evidence)],
  ["settings", "§11.5: settings, toolbar state, the page's limits, Help", (w) => settings(w, log, evidence)],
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
if (evidence) writeFileSync(join(evidence, "e2e6-results.json"), JSON.stringify(all, null, 2));
const total = Object.values(all).reduce((n, s) => n + (s.results?.length ?? 1), 0);
log(failures === 0 ? `all ${total} end-to-end checks passed` : `${failures} of ${total} end-to-end check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
