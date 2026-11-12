// Timings of the editor model on the C7 documents (no DOM): open, a one-word edit and
// save, and a toggle to raw view and back. Run from mdedit/ after
// `node corpus/tools/generate.mjs` and `cargo build --release -p mdedit-cli`:
//   node drivers/coder-1/bench.ts [runs]
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DocController } from "../../ui/src/controller/index.ts";
import * as C from "../../ui/src/commands.ts";
import { command } from "../../ui/src/cm/raw.ts";
import { CliCore } from "../../ui/src/ipc-cli.ts";

const runs = Number(process.argv[2] ?? 3);
const corpus = path.resolve("corpus/c7");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mdedit-bench-"));
const core = new CliCore();
const ms = async (f: () => unknown) => {
  const t = performance.now();
  await f();
  return performance.now() - t;
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

for (const name of fs.readdirSync(corpus).filter((f) => f.endsWith("500k.md"))) {
  const rows: Record<string, number[]> = { open: [], "edit+save": [], "to raw": [], "back (no raw edit)": [], "back (raw edit)": [] };
  for (let r = 0; r < runs; r++) {
    const file = path.join(tmp, name);
    fs.copyFileSync(path.join(corpus, name), file);
    const ctl = new DocController(core);
    rows.open.push(await ms(() => ctl.open({ cmd: "open", path: file, ansi: "windows-1252" })));
    rows["edit+save"].push(
      await ms(async () => {
        // the first word of the middle text block
        const doc = ctl.pm!.doc;
        let pos = -1;
        doc.descendants((n, p) => {
          if (pos < 0 && n.isText && n.text!.length > 3 && p > doc.content.size / 2) pos = p;
          return pos < 0;
        });
        ctl.applyPM(C.typeText(ctl.pm!, pos, pos + 1, "X"));
        await core.save(ctl.snapshot(), {});
      }),
    );
    rows["to raw"].push(await ms(() => ctl.toggle()));
    rows["back (no raw edit)"].push(await ms(() => ctl.toggle()));
    await ctl.toggle();
    ctl.applyCM(command({ changes: { from: Math.floor(ctl.cm.doc.length / 2), insert: "Y" } }));
    rows["back (raw edit)"].push(await ms(() => ctl.toggle()));
  }
  console.log(`${name}: ` + Object.entries(rows).map(([k, v]) => `${k} ${median(v).toFixed(0)} ms`).join(", "));
}
core.close();
