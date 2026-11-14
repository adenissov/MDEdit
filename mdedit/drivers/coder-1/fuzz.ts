// Editor-driven fuzz (ARCHITECTURE §13.3): random commands on C1 and C5 documents through
// the real commands and core; reports saves the guard could not accept and crashes.
// Run from mdedit/: node drivers/coder-1/fuzz.ts [seed] [runs]
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DocController } from "../../ui/src/controller/index.ts";
import * as C from "../../ui/src/commands.ts";
import { schema } from "../../ui/src/pm/schema.ts";
import { CliCore } from "../../ui/src/ipc-cli.ts";
import { command } from "../../ui/src/cm/raw.ts";

const M = path.resolve(".");

let seed = Number(process.argv[2] ?? 1);
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
};
const core = new CliCore();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mdedit-fuzz-"));
const files = [...fs.readdirSync(`${M}/corpus/c5/docs`).map((f) => `${M}/corpus/c5/docs/${f}`), ...fs.readdirSync(`${M}/corpus/c1/examples`).filter((_, i) => i % 7 == 0).map((f) => `${M}/corpus/c1/examples/${f}`)];
const runs = Number(process.argv[3] ?? 200);
let bad = 0;
for (let r = 0; r < runs; r++) {
  const src = files[rnd(files.length)];
  const file = path.join(tmp, "doc.md");
  fs.copyFileSync(src, file);
  const ctl = new DocController(core);
  await ctl.open({ cmd: "open", path: file, ansi: "windows-1252" });
  if (!ctl.pm) continue;
  const log: string[] = [];
  try {
    for (let k = 0; k < 1 + rnd(3); k++) {
      const st = ctl.pm;
      const blocks: { node: any; pos: number }[] = [];
      st.doc.descendants((node: any, pos: number) => {
        blocks.push({ node, pos });
        return true;
      });
      const tbs = blocks.filter((b) => b.node.isTextblock && b.node.type.name !== "code_block" && b.node.textContent.length > 2);
      const texts = blocks.filter((b) => b.node.isText && b.node.text.length > 2);
      const items = blocks.filter((b) => b.node.type.name === "list_item");
      const tops: number[] = [];
      st.doc.forEach((_n: any, off: number) => tops.push(off));
      const tables = blocks.filter((b) => b.node.type.name === "table");
      const sources = blocks.filter((b) => ["code_block", "html_block", "math_block", "link_defs"].includes(b.node.type.name));
      const op = rnd(17);
      let tr = null;
      if (op === 0 && texts.length) {
        const t = texts[rnd(texts.length)];
        tr = C.typeText(st, t.pos + 1, t.pos + 2, ["x", "*", "_", "#", "1.", "[a]", "`"][rnd(7)]);
      } else if (op === 1 && texts.length) {
        const t = texts[rnd(texts.length)];
        tr = C.toggle(st, t.pos, t.pos + Math.min(3, t.node.text.length), schema.marks[["strong", "em", "code", "strike", "link"][rnd(4)]]);
      } else if (op === 2 && texts.length) {
        const t = texts[rnd(texts.length)];
        tr = C.enter(st, t.pos + 1);
      } else if (op === 3 && texts.length) {
        const t = texts[rnd(texts.length)];
        tr = C.shiftEnter(st, t.pos + 1);
      } else if (op === 4 && tbs.length) {
        tr = C.erase(st, tbs[rnd(tbs.length)].pos + 1, 1, false);
      } else if (op === 5 && tbs.length) {
        tr = C.wrap(st, tbs[rnd(tbs.length)].pos, ["quote", "bullet_list", "ordered_list", "task_list"][rnd(4)]);
      } else if (op === 6 && tbs.length) {
        tr = C.lift(st, tbs[rnd(tbs.length)].pos);
      } else if (op === 7 && items.length) {
        tr = (rnd(2) ? C.indent : C.outdent)(st, items[rnd(items.length)].pos);
      } else if (op === 8) {
        const kinds = [{ kind: "paragraph", text: "New *x* [y]" }, { kind: "hr" }, { kind: "list", style: "bullet", items: ["p", "q"] }, { kind: "code", language: "", code: "z" }, { kind: "quote", text: "q" }, { kind: "heading", level: 2, text: "h" }];
        tr = C.insertBlock(st, tops[rnd(tops.length)], C.makeBlock(kinds[rnd(kinds.length)]));
      } else if (op === 9 && tops.length > 1) {
        tr = C.deleteBlock(st, tops[rnd(tops.length)]);
      } else if (op === 10 && tops.length > 2) {
        tr = C.moveBlock(st, tops[rnd(tops.length)], tops[rnd(tops.length)], rnd(2) === 0);
      } else if (op === 11 && tbs.length) {
        const b = tbs[rnd(tbs.length)];
        if (b.node.type.name !== "table_cell") tr = C.setBlock(st, b.pos, ["paragraph", "heading2", "heading4", "code"][rnd(4)]);
      }
      if (op === 12 && tables.length) {
        const t = tables[rnd(tables.length)];
        const f = [C.tableInsertRow, C.tableDeleteRow, C.tableInsertColumn, C.tableDeleteColumn, C.tableSetAlign][rnd(5)];
        tr = f(st, t.pos, 1 + rnd(2), ["left", "center", "none"][rnd(3)] as never);
      } else if (op === 13 && sources.length) {
        const b = sources[rnd(sources.length)];
        tr = C.sourceReplace(st, b.pos, null, ["x\n```\ny", "", "a\n\nb", "    z", "[q]: /q"][rnd(5)]);
      } else if (op === 14 && texts.length) {
        const t = texts[rnd(texts.length)];
        tr = C.setLink(st, t.pos, t.pos + 2, ["/u", "https://x.y/(a)", "a b"][rnd(3)], rnd(2) ? "T" : null);
      } else if (op === 15 && texts.length) {
        const t = texts[rnd(texts.length)];
        tr = C.insertInline(st, t.pos + 1, [{ kind: "footnote", text: "n" }, { kind: "math", tex: "x_1" }, { kind: "image", src: "a b.png", alt: "A]", width: rnd(2) ? 10 : null }, { kind: "link", text: "L", href: "/l" }][rnd(4)]);
      } else if (op === 16) {
        // a visit to the raw view with an edit
        await ctl.toggle();
        const at = rnd(ctl.cm.doc.length + 1);
        ctl.applyCM(command({ changes: { from: at, insert: ["\n", "*", "x", "\n\n- y\n"][rnd(4)] } }));
        await ctl.toggle();
        log.push("raw");
      }
      if (tr) {
        log.push(`op${op}`);
        ctl.applyPM(tr);
      }
    }
    const r = await core.save(ctl.snapshot(), {});
    const fail = r.warnings.filter((w: string) => w.includes("does not read back"));
    if (fail.length) {
      bad++;
      console.log(`READBACK ${path.basename(src)} ${log.join(",")}`);
    }
  } catch (e) {
    bad++;
    console.log(`ERROR ${path.basename(src)} ${log.join(",")}: ${(e as Error).stack}`);
  }
}
console.log(`${bad} of ${runs} failed`);
core.close();
