// Editor-driven fuzz (ARCHITECTURE §13.3): random editor commands on corpus documents, through the
// real schema, commands and controller, without a DOM. After each batch the document is saved; the
// guard has then compared the parse of the written text with the editor's document. The fuzz fails
// on an exception, on a fidelity warning (the guard gave up), and on an edit followed by Undo that
// does not give back the original bytes. It reports how many saves were accepted at level 0.
//
// Run: node drivers/coder-2/fuzz.ts [seed] [files…]     (default: corpus/c5/docs and every 7th of corpus/c1)

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { Node as PMNode } from "prosemirror-model";
import * as cmd from "../../ui/src/commands.ts";
import { DocController } from "../../ui/src/controller/index.ts";
import { CliCore } from "./cli-core.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = path.join(here, "..", "..", "corpus");
const list = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((f) => path.join(dir, f));
let seed = Number(process.argv[2] ?? 1);
const files = process.argv.length > 3 ? process.argv.slice(3) : [...list(path.join(corpus, "c5", "docs")), ...list(path.join(corpus, "c1", "examples")).filter((_, i) => i % 7 === 0)];

/** Deterministic pseudo-random numbers (mulberry32). */
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];

/** A random word of the visible text: [from, to]. */
function randomWord(doc: PMNode): [number, number] | null {
  const words: [number, number][] = [];
  doc.descendants((node, pos) => {
    if (node.isText && !node.marks.some((m) => m.type.name === "code")) {
      for (const m of (node.text ?? "").matchAll(/[\p{L}\p{N}]+/gu)) words.push([pos + m.index, pos + m.index + m[0].length]);
    }
    return !node.type.spec.code;
  });
  return words.length > 0 ? pick(words) : null;
}

function randomBlock(doc: PMNode): number {
  const index = Math.floor(random() * doc.childCount);
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
}

const TEXTS = ["word", "*star*", "a_b", "1. x", "# h", "[x]", "www.a.co", "$5", "<b>", "a|b", "> q", "- i", "&amp;", "`t`", "~~s~~", "\\", "!", "[!NOTE]"];

/** One random command on the formatted view. */
function randomEdit(c: DocController): string {
  const doc = c.pm!.doc;
  const word = randomWord(doc);
  const at = (from: number, to = from) => (c.pm = c.pm!.apply(cmd.select(c.pm!, from, to)));
  const kind = pick(["type", "type", "replace", "mark", "mark", "enter", "break", "backspace", "link", "unlink", "heading", "paragraph", "wrap", "lift", "indent", "outdent", "insert", "delete", "move", "clear", "table", "table", "task", "source"]);
  /** Positions of the nodes of some types. */
  const nodesOf = (...types: string[]) => {
    const found: number[] = [];
    doc.descendants((node, pos) => {
      if (types.includes(node.type.name)) found.push(pos);
    });
    return found;
  };
  if (word) at(word[0], kind === "type" || kind === "enter" || kind === "break" || kind === "backspace" ? word[0] : word[1]);
  switch (kind) {
    case "type":
    case "replace":
      c.run(cmd.typeText(pick(TEXTS)));
      break;
    case "mark":
      c.run(cmd.toggleFormat(pick(["bold", "italic", "strike", "underline", "sub", "sup", "code"])));
      break;
    case "enter":
      c.run(cmd.enter);
      break;
    case "break":
      c.run(cmd.hardBreak);
      break;
    case "backspace":
      c.run(cmd.backspace);
      break;
    case "link":
      c.run(cmd.setLink(pick(["/u", "http://x.y/a b", "a(b"]), pick([null, 'T "q"'])));
      break;
    case "unlink":
      c.run(cmd.removeLink);
      break;
    case "clear":
      c.run(cmd.clearFormatting);
      break;
    case "heading":
      c.run(cmd.setTextBlock("heading", 1 + Math.floor(random() * 6)));
      break;
    case "paragraph":
      c.run(pick([cmd.setTextBlock("paragraph"), cmd.setCodeBlock]));
      break;
    case "wrap":
      c.run(cmd.wrap(pick(["quote", "bullet_list", "ordered_list", "task_list"] as const)));
      break;
    case "lift":
      c.run(cmd.liftOut);
      break;
    case "indent":
      c.run(cmd.indent);
      break;
    case "outdent":
      c.run(cmd.outdent);
      break;
    case "insert": {
      const text = pick(TEXTS);
      const block = pick<cmd.BlockSpec>([{ kind: "paragraph", text }, { kind: "heading", level: 2, text }, { kind: "hr" }, { kind: "code", language: "x", code: "```\ny" }, { kind: "list", style: "ordered", items: [text, "b"] }, { kind: "quote", text }, { kind: "alert", type: "tip", text }, { kind: "table", rows: [["h", text], ["1", ""]] }, { kind: "math", tex: "x" }]);
      c.run(cmd.insertBlockAt(randomBlock(doc), cmd.buildBlock(block)));
      break;
    }
    case "delete":
      if (doc.childCount > 1) c.run(cmd.deleteBlock(randomBlock(doc)));
      break;
    case "table": {
      const tables = nodesOf("table");
      if (tables.length === 0) break;
      const [pos, n] = [pick(tables), 1 + Math.floor(random() * 2)];
      c.run(pick([cmd.tableInsertRow(pos, n, pick(["above", "below"] as const)), cmd.tableDeleteRow(pos, n + 1), cmd.tableInsertColumn(pos, n, pick(["left", "right"] as const)), cmd.tableDeleteColumn(pos, n), cmd.tableSetAlign(pos, n, pick(["left", "center", "right", "none"] as const))]));
      break;
    }
    case "task": {
      const items = nodesOf("list_item");
      if (items.length > 0) c.run(cmd.toggleTask(pick(items)));
      break;
    }
    case "source": {
      // Code blocks and diagrams hold any text; the other source blocks may rightly warn (B18).
      const blocks = nodesOf("code_block", "diagram");
      if (blocks.length === 0) break;
      const pos = pick(blocks);
      const line = pick(["new line", "```", "~~~~", "  indented", "> q", ""]);
      c.run(cmd.setSource(pos, `${cmd.sourceOf(doc.nodeAt(pos)!)}\n${line}`));
      break;
    }
    case "move":
      c.run(cmd.moveBlock(randomBlock(doc), randomBlock(doc)));
      break;
  }
  return kind;
}

const core = new CliCore();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mdedit-fuzz-"));
let [saves, level0, failures] = [0, 0, 0];
for (const source of files) {
  const file = path.join(tmp, "doc.md");
  const original = fs.readFileSync(source);
  for (let round = 0; round < 4; round++) {
    fs.writeFileSync(file, original);
    const c = new DocController(core, await core.open(file, "windows-1252"));
    if (c.active !== "pm") continue;
    const edits: string[] = [];
    try {
      for (let i = 0, n = 1 + Math.floor(random() * 4); i < n; i++) edits.push(randomEdit(c));
      const saved = await c.save();
      if (saved.status !== "saved") continue;
      saves++;
      level0 += saved.passes === 1 || saved.passes === 0 ? 1 : 0;
      // A line break in a heading of level 3–6 is the one warning these edits can rightly raise (B6 (a)).
      const unexpected = saved.warnings.filter((w) => !w.reason.includes("cannot hold a line break"));
      if (unexpected.length > 0) throw new Error(`fidelity warning at ${JSON.stringify(unexpected[0].block_path)}: ${unexpected[0].reason}\n${fs.readFileSync(file, "utf8")}`);
      // Undo everything: the original bytes (B1), although the save has rebased the document.
      while (c.undo());
      await c.save();
      if (!fs.readFileSync(file).equals(original)) throw new Error("undo did not restore the original bytes");
    } catch (e) {
      failures++;
      console.log(`FAIL ${path.basename(source)} [${edits.join(", ")}]: ${e instanceof Error ? e.message.slice(0, process.env.FUZZ_VERBOSE ? 100000 : 160) : e}`);
    }
  }
}
console.log(`${saves} saves, ${level0} accepted at level 0 (${((100 * level0) / Math.max(saves, 1)).toFixed(1)} %), ${failures} failures`);
core.close();
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failures > 0 ? 1 : 0);
