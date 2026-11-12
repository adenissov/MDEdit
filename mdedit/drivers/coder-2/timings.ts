// Timings for CONTEST-REPORT.md §5: open, one-word edit + save, and toggle to raw view and back,
// on the performance documents of the corpus (C7). Headless: no DOM, so "open" is read + decode +
// parse + JSON + Node.fromJSON + EditorState, not layout or paint.
//
// Run: node drivers/coder-2/timings.ts [files…]      (default: corpus/c7/*.md)

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as raw from "../../ui/src/cm/raw.ts";
import * as cmd from "../../ui/src/commands.ts";
import { DocController } from "../../ui/src/controller/index.ts";
import { CliCore } from "./cli-core.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const c7 = path.join(here, "..", "..", "corpus", "c7");
const files = process.argv.length > 2 ? process.argv.slice(2) : fs.readdirSync(c7).filter((f) => f.endsWith(".md")).map((f) => path.join(c7, f));
const core = new CliCore();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mdedit-timings-"));

for (const source of files) {
  const file = path.join(tmp, path.basename(source));
  const best = { open: Infinity, save: Infinity, toRaw: Infinity, back: Infinity, rawEdit: Infinity };
  let view = "";
  for (let run = 0; run < 3; run++) {
    fs.copyFileSync(source, file);
    let t = performance.now();
    const opened = await core.open(file, "windows-1252");
    const c = new DocController(core, opened);
    best.open = Math.min(best.open, performance.now() - t);
    view = opened.detected.view;
    if (c.active === "pm") {
      // One word typed in the middle of the document, then Ctrl+S.
      const doc = c.pm!.doc;
      let at = 0;
      doc.nodesBetween(Math.floor(doc.content.size / 2), doc.content.size, (node, pos) => {
        if (at === 0 && node.isText) at = pos + 1;
        return at === 0;
      });
      t = performance.now();
      c.pm = c.pm!.apply(cmd.select(c.pm!, at));
      c.run(cmd.typeText("word "));
      await c.save();
      best.save = Math.min(best.save, performance.now() - t);
    }
    if (c.active === "pm") {
      // Another word, unsaved; then Ctrl+/ to raw view and Ctrl+/ back.
      c.run(cmd.typeText("more "));
      t = performance.now();
      await c.toggle();
      best.toRaw = Math.min(best.toRaw, performance.now() - t);
      t = performance.now();
      await c.toggle();
      best.back = Math.min(best.back, performance.now() - t);
      await c.toggle();
    }
    // A raw-view edit, then Ctrl+/ to formatted view (parse and one diff transaction).
    c.runRaw(raw.replaceText("a", "A"));
    t = performance.now();
    await c.toggle();
    best.rawEdit = Math.min(best.rawEdit, performance.now() - t);
  }
  const shown = (v: number) => (v === Infinity ? "—" : `${v.toFixed(0)} ms`).padStart(8);
  console.log(`${path.basename(source).padEnd(24)} ${String(fs.statSync(source).size).padStart(8)} B  opens ${view.padEnd(9)} open ${shown(best.open)}  edit+save ${shown(best.save)}  to raw ${shown(best.toRaw)}  back ${shown(best.back)}  raw edit, to formatted ${shown(best.rawEdit)}`);
}
core.close();
fs.rmSync(tmp, { recursive: true, force: true });
