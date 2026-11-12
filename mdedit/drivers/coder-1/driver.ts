// Contest driver (mdedit-driver/1, crates/mdedit-test-runner/PROTOCOL.md). It runs the
// real editor model headlessly: the document is opened through the Rust core
// (mdedit-cli emit-server: decode, parse), loaded into ProseMirror with the real
// schema, edited with the commands of ui/src/commands.ts (raw-view steps through the
// real CodeMirror state), and saved through delta -> emit -> guard -> encode into a
// file in a temporary folder, whose bytes are reported. Run: node drivers/coder-1/driver.ts
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";
import { DocController } from "../../ui/src/controller/index.ts";
import * as C from "../../ui/src/commands.ts";
import { schema, SOURCE_KINDS } from "../../ui/src/pm/schema.ts";
import { command, replaceIn } from "../../ui/src/cm/raw.ts";
import type { Core, OpenRequest, SaveOptions, Snapshot } from "../../ui/src/ipc.ts";
import type { PMNode } from "../../ui/src/pm/schema.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = process.platform === "win32" ? "mdedit-cli.exe" : "mdedit-cli";
const cli = process.env.MDEDIT_CLI ?? [path.join(here, "../../target/release", exe), path.join(here, "../../target/debug", exe)].find((p) => fs.existsSync(p))!;

/** The core over the CLI emit server: one JSON line per request and reply. */
class CliCore implements Core {
  private proc: ChildProcessWithoutNullStreams;
  private waiting: ((v: any) => void)[] = [];
  private buf = "";
  constructor() {
    this.proc = spawn(cli, ["emit-server"]);
    this.proc.stdout.setEncoding("utf8");
    this.proc.stderr.on("data", (d) => process.stderr.write(d));
    this.proc.stdout.on("data", (chunk: string) => {
      this.buf += chunk;
      for (let i = this.buf.indexOf("\n"); i >= 0; i = this.buf.indexOf("\n")) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        this.waiting.shift()?.(JSON.parse(line));
      }
    });
  }
  call(req: object): Promise<any> {
    return new Promise((ok, fail) => {
      this.waiting.push((v) => (v.ok ? ok(v) : fail(new Error(v.error))));
      this.proc.stdin.write(JSON.stringify(req) + "\n");
    });
  }
  open = (req: OpenRequest) => this.call(req);
  toText = (delta: unknown, force_eol: string | null) => this.call({ cmd: "to_text", delta, force_eol });
  toDoc = (text: string, exceptions: unknown, dominant: string) => this.call({ cmd: "to_doc", text, exceptions, dominant });
  save = (snapshot: Snapshot, opts: SaveOptions) => this.call({ cmd: "save", snapshot, ...opts });
}

const core = new CliCore();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mdedit-coder1-"));

// ---- one case -------------------------------------------------------------------------
let ctl = new DocController(core);
let file = "";
let ansi = "windows-1252";
let pending: Snapshot | null = null;

const N = schema.nodes;
const pm = () => ctl.pm!;

interface Line {
  text: string;
  map: number[]; // position before each character; map[text.length] = end of line
}

/** Visible text of a text block (§5.1), one entry per line. */
function lines(block: PMNode, pos: number): Line[] {
  const out: Line[] = [{ text: "", map: [] }];
  let p = pos + 1;
  block.forEach((c) => {
    const cur = out[out.length - 1];
    if (c.isText) {
      for (let i = 0; i < c.text!.length; i++) cur.map.push(p + i);
      cur.text += c.text;
    } else if (c.type === N.softbreak || c.type === N.hard_break) {
      cur.map.push(p);
      out.push({ text: "", map: [] });
    }
    p += c.nodeSize;
  });
  out[out.length - 1].map.push(p);
  for (const l of out) if (l.map.length === l.text.length) l.map.push(l.map[l.map.length - 1] ?? pos + 1);
  return out;
}

function textblocks(doc: PMNode, within?: { pos: number; node: PMNode }) {
  const out: { node: PMNode; pos: number }[] = [];
  const from = within ? within.pos : 0;
  const to = within ? within.pos + within.node.nodeSize : doc.content.size;
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock && node.type !== N.code_block) out.push({ node, pos });
    return !node.isTextblock;
  });
  return out;
}

function visible(n: PMNode): string {
  if (n.type === N.code_block) return "";
  if (n.isTextblock) return lines(n, 0).map((l) => l.text).join("\n");
  const parts: string[] = [];
  n.forEach((c) => parts.push(visible(c)));
  return parts.join("\n");
}

/** The n-th occurrence of visible text: [from, to] positions (§5.1 range). */
function findRange(select: string, occurrence = 1, within?: any): [number, number] {
  const doc = pm().doc;
  const w = within ? findBlock(within) : undefined;
  let n = 0;
  for (const tb of textblocks(doc, w)) {
    for (const l of lines(tb.node, tb.pos)) {
      for (let i = l.text.indexOf(select); i >= 0; i = l.text.indexOf(select, i + 1)) {
        if (++n === occurrence) return [l.map[i], l.map[i + select.length - 1] + 1];
      }
    }
  }
  throw new Error(`no occurrence ${occurrence} of ${JSON.stringify(select)}`);
}

const KIND: Record<string, string[]> = {
  paragraph: ["paragraph"],
  heading: ["heading"],
  list_item: ["list_item"],
  list: ["bullet_list", "ordered_list"],
  quote: ["blockquote"],
  alert: ["alert"],
  table: ["table"],
  footnote_definition: ["footnote_def"],
};

function findBlock(ref: any): { node: PMNode; pos: number } {
  const doc = pm().doc;
  if (ref === "caret") {
    const $h = pm().selection.$head;
    for (let d = $h.depth; d > 0; d--) if ($h.node(d).isTextblock) return { node: $h.node(d), pos: $h.before(d) };
    throw new Error("the caret is not in a text block");
  }
  const all: { node: PMNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    all.push({ node, pos });
    return true;
  });
  if (ref.source !== undefined || ref.source_containing !== undefined) {
    const types = ref.kind ? [SOURCE_KINDS[ref.kind]] : Object.values(SOURCE_KINDS);
    const src = (n: PMNode) => (n.type === N.code_block ? n.textContent : String(n.attrs.tex ?? n.attrs.src ?? ""));
    const hits = all.filter((b) => types.includes(b.node.type.name) && (ref.source_containing === undefined || src(b.node).includes(ref.source_containing)));
    const hit = hits[(ref.source ?? 1) - 1];
    if (!hit) throw new Error(`no source block ${JSON.stringify(ref)}`);
    return hit;
  }
  const types = ref.kind === "block" || !ref.kind ? null : KIND[ref.kind];
  const ok = (n: PMNode) => (types ? types.includes(n.type.name) : n.isTextblock);
  let hits = all.filter((b) => ok(b.node) && (ref.empty ? visible(b.node) === "" && b.node.type !== N.code_block : visible(b.node).includes(ref.containing)));
  hits = hits.filter((b) => !hits.some((c) => c !== b && c.pos > b.pos && c.pos < b.pos + b.node.nodeSize));
  const hit = hits[(ref.occurrence ?? 1) - 1];
  if (!hit) throw new Error(`no block ${JSON.stringify(ref)}`);
  return hit;
}

function blockRef(step: any) {
  return findBlock(step.block);
}

function resolvePos(at: any): number {
  const doc = pm().doc;
  if (at === "caret") return pm().selection.head;
  if (at.after !== undefined) return findRange(at.after, at.occurrence, at.within)[1];
  if (at.before !== undefined) return findRange(at.before, at.occurrence, at.within)[0];
  const tbs = at.document ? textblocks(doc) : textblocks(doc, findBlock(at.block));
  const edge = at.document ?? at.edge;
  const tb = edge === "start" ? tbs[0] : tbs[tbs.length - 1];
  return edge === "start" ? tb.pos + 1 : tb.pos + tb.node.nodeSize - 1;
}

function cellPos(table: number, row: number, col: number) {
  const tables: number[] = [];
  pm().doc.descendants((n, p) => {
    if (n.type === N.table) tables.push(p);
    return true;
  });
  const tpos = tables[table - 1];
  if (tpos === undefined) throw new Error(`no table ${table}`);
  const t = pm().doc.nodeAt(tpos)!;
  let pos = tpos + 1;
  for (let r = 0; r < row - 1; r++) pos += t.child(r).nodeSize;
  pos += 1;
  const tr = t.child(row - 1);
  for (let c = 0; c < col - 1; c++) pos += tr.child(c).nodeSize;
  return { tpos, pos, node: tr.child(col - 1) };
}

function findInline(pred: (n: PMNode) => boolean, occurrence = 1): number {
  let n = 0;
  let found = -1;
  pm().doc.descendants((node, pos) => {
    if (found < 0 && pred(node) && ++n === occurrence) found = pos;
    return found < 0;
  });
  if (found < 0) throw new Error("no such inline element");
  return found;
}

/** Matches for Find / Replace (§5.4 `find_replace`). */
function matcher(step: any): RegExp {
  const src = step.regex ? step.find : step.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(src, "g" + (step.match_case ? "" : "i") + "u");
}
const word = /[\p{L}\p{N}_]/u;
function wholeWordOk(text: string, from: number, to: number) {
  return !word.test(text[from - 1] ?? "") && !word.test(text[to] ?? "");
}
function expand(by: string, m: RegExpExecArray, regex: boolean) {
  if (!regex) return by;
  return by.replace(/\$(\$|&|\d+)/g, (_, g) => (g === "$" ? "$" : g === "&" ? m[0] : (m[Number(g)] ?? "")));
}

function rawFind(step: any) {
  const re = matcher(step);
  const text = ctl.cm.doc.toString();
  const all = step.all !== false;
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const c of replaceIn(text, re, (m) => expand(step.with, m, step.regex), true)) {
    if (step.whole_word && !wholeWordOk(text, c.from, c.to)) continue;
    changes.push(c);
    if (!all) break;
  }
  if (changes.length) ctl.applyCM(command({ changes }));
}

function formattedFind(step: any) {
  const re = matcher(step);
  const ranges: [number, number][] = [];
  for (const tb of textblocks(pm().doc)) {
    for (const l of lines(tb.node, tb.pos)) {
      re.lastIndex = 0;
      for (let m = re.exec(l.text); m; m = re.exec(l.text)) {
        if (!m[0]) {
          re.lastIndex++;
          continue;
        }
        const a = m.index;
        const b = a + m[0].length;
        if (step.whole_word && !wholeWordOk(l.text, a, b)) continue;
        ranges.push([l.map[a], l.map[b - 1] + 1]);
        if (step.all === false) break;
      }
      if (step.all === false && ranges.length) break;
    }
    if (step.all === false && ranges.length) break;
  }
  ctl.applyPM(C.replaceRanges(pm(), ranges, step.with));
}

// ---- steps ----------------------------------------------------------------------------
let warnings: string[] = [];

async function save(opts: SaveOptions, snap?: Snapshot) {
  const snapshot = snap ?? ctl.snapshot();
  const r = await core.save(snapshot, opts);
  warnings.push(...r.warnings);
  if (r.status !== "saved") {
    pending = snapshot;
    return { status: r.status, chars: r.chars, written: null };
  }
  pending = null;
  return { status: "saved", written: fs.readFileSync(file).toString("base64"), encoding: r.encoding, bom: r.bom };
}

async function step(s: any): Promise<object | null> {
  const st = () => pm();
  const apply = (tr: unknown) => ctl.applyPM(tr as never);
  switch (s.op) {
    case "save":
      return save({});
    case "save_as":
      return save({ save_as: s.encoding });
    case "answer":
      if (s.choice === "cancel" || !pending) {
        pending = null;
        return null;
      }
      return save(s.choice === "utf8" ? { utf8: true } : { confirm_lossy: true }, pending);
    case "reopen_with_encoding":
      await ctl.open({ cmd: "reopen", ansi, encoding: s.encoding });
      return null;
    case "switch_view":
      warnings.push(...(await ctl.toggle()));
      return null;
    case "undo":
    case "redo":
      ctl.undo(s.count ?? 1, s.op === "redo");
      return null;
    case "convert_eol":
      ctl.convertEol(s.to);
      return null;
    case "raw_replace": {
      const text = ctl.cm.doc.toString();
      const c = replaceIn(text, new RegExp(s.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), () => s.with, false, s.occurrence ?? 1);
      if (!c.length) throw new Error(`raw text ${JSON.stringify(s.find)} not found`);
      ctl.applyCM(command({ changes: c }));
      return null;
    }
    case "find_replace":
      if (ctl.active === "cm") rawFind(s);
      else formattedFind(s);
      return null;
  }
  if (ctl.active !== "pm" || !ctl.pm) throw new Error(`${s.op} needs the formatted view`);
  const sel = () => findRange(s.select, s.occurrence, s.within);
  switch (s.op) {
    case "type": {
      const p = resolvePos(s.at);
      apply(C.typeText(st(), p, p, s.text));
      break;
    }
    case "replace": {
      const [a, b] = sel();
      apply(C.typeText(st(), a, b, s.with));
      break;
    }
    case "enter":
      apply(C.enter(st(), resolvePos(s.at)));
      break;
    case "shift_enter":
      apply(C.shiftEnter(st(), resolvePos(s.at)));
      break;
    case "backspace":
    case "delete":
      apply(C.erase(st(), resolvePos(s.at), s.count ?? 1, s.op === "delete"));
      break;
    case "toggle_mark": {
      const [a, b] = sel();
      const mark = { bold: "strong", italic: "em" }[s.mark as string] ?? s.mark;
      apply(C.toggle(st(), a, b, schema.marks[mark]));
      break;
    }
    case "set_link": {
      const [a, b] = sel();
      apply(C.setLink(st(), a, b, s.href, s.title ?? null));
      break;
    }
    case "remove_link": {
      const [a, b] = sel();
      apply(C.removeLink(st(), a, b));
      break;
    }
    case "clear_formatting": {
      const [a, b] = sel();
      apply(C.clearFormatting(st(), a, b));
      break;
    }
    case "set_block":
      apply(C.setBlock(st(), blockRef(s).pos, s.to));
      break;
    case "wrap":
      apply(C.wrap(st(), blockRef(s).pos, s.in));
      break;
    case "lift":
      apply(C.lift(st(), blockRef(s).pos));
      break;
    case "indent":
      apply(C.indent(st(), blockRef(s).pos));
      break;
    case "outdent":
      apply(C.outdent(st(), blockRef(s).pos));
      break;
    case "toggle_task":
      apply(C.toggleTask(st(), blockRef(s).pos));
      break;
    case "insert_block": {
      const target = findBlock(s.after ?? s.before);
      const pos = s.after ? target.pos + target.node.nodeSize : target.pos;
      apply(C.insertBlock(st(), pos, C.makeBlock(s.block)));
      break;
    }
    case "delete_block":
      apply(C.deleteBlock(st(), blockRef(s).pos));
      break;
    case "move_block": {
      const b = blockRef(s);
      const t = findBlock(s.after ?? s.before);
      apply(C.moveBlock(st(), b.pos, t.pos, !!s.after));
      break;
    }
    case "table_insert_row":
      apply(C.tableInsertRow(st(), cellPos(s.table, 1, 1).tpos, s.row, s.where === "below"));
      break;
    case "table_delete_row":
      apply(C.tableDeleteRow(st(), cellPos(s.table, 1, 1).tpos, s.row));
      break;
    case "table_insert_column":
      apply(C.tableInsertColumn(st(), cellPos(s.table, 1, 1).tpos, s.col, s.where === "right"));
      break;
    case "table_delete_column":
      apply(C.tableDeleteColumn(st(), cellPos(s.table, 1, 1).tpos, s.col));
      break;
    case "table_set_align":
      apply(C.tableSetAlign(st(), cellPos(s.table, 1, 1).tpos, s.col, s.align));
      break;
    case "cell_replace": {
      const { pos, node } = cellPos(s.cell.table, s.cell.row, s.cell.col);
      let a = pos + 1;
      let b = pos + node.nodeSize - 1;
      if (s.select !== undefined) [a, b] = cellRange(pos, node, s.select, s.occurrence ?? 1);
      apply(C.typeText(st(), a, b, s.with));
      break;
    }
    case "insert_inline":
      apply(C.insertInline(st(), resolvePos(s.at), s.inline));
      break;
    case "set_image": {
      const key = s.image.alt !== undefined ? "alt" : "src";
      const pos = findInline((n) => n.type === N.image && n.attrs[key] === s.image[key]);
      const attrs: Record<string, unknown> = {};
      for (const k of ["src", "alt", "title", "width"]) if (k in s) attrs[k] = s[k];
      apply(C.setAttrs(st(), pos, attrs));
      break;
    }
    case "set_math": {
      const pos = findInline((n) => n.type === N.math_inline && n.attrs.tex === s.math.tex, s.math.occurrence ?? 1);
      apply(C.setAttrs(st(), pos, { tex: s.tex }));
      break;
    }
    case "set_alert_type":
      apply(C.setAttrs(st(), blockRef(s).pos, { kind: s.type }));
      break;
    case "source_replace":
      apply(C.sourceReplace(st(), blockRef(s).pos, s.find ?? null, s.with, s.occurrence ?? 1));
      break;
    case "set_code_language":
      apply(C.setAttrs(st(), blockRef(s).pos, { info: s.language }));
      break;
    default:
      throw new Error(`unknown op ${s.op}`);
  }
  return null;
}

function cellRange(pos: number, node: PMNode, select: string, occurrence: number): [number, number] {
  let n = 0;
  for (const l of lines(node, pos)) {
    for (let i = l.text.indexOf(select); i >= 0; i = l.text.indexOf(select, i + 1)) {
      if (++n === occurrence) return [l.map[i], l.map[i + select.length - 1] + 1];
    }
  }
  throw new Error(`no ${JSON.stringify(select)} in the cell`);
}

// ---- protocol -------------------------------------------------------------------------
async function handle(m: any): Promise<object | null> {
  switch (m.type) {
    case "hello":
      return { type: "hello", protocol: "mdedit-driver/1", name: "coder-1", version: "1" };
    case "reset":
      ctl = new DocController(core);
      pending = null;
      warnings = [];
      return { type: "reset_ok" };
    case "open": {
      ansi = m.system_ansi ?? "windows-1252";
      const isNew = m.input.kind === "new";
      file = path.join(tmp, isNew ? "untitled.md" : path.basename(m.input.file_name ?? "doc.md"));
      fs.rmSync(file, { force: true });
      if (!isNew) fs.writeFileSync(file, Buffer.from(m.input.base64, "base64"));
      try {
        const r = await ctl.open({ cmd: "open", path: file, new: isNew, ansi });
        return { type: "opened", ok: true, detected: r.detected, blocks: r.blocks };
      } catch (e) {
        return { type: "opened", ok: false, error: String(e) };
      }
    }
    case "step":
      try {
        const before = warnings.length;
        const save = await step(m.step);
        return { type: "step_result", index: m.index, ok: true, save, fidelity_warnings: warnings.slice(before) };
      } catch (e) {
        return { type: "step_result", index: m.index, ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    case "read_disk":
      return fs.existsSync(file) ? { type: "disk", exists: true, base64: fs.readFileSync(file).toString("base64") } : { type: "disk", exists: false };
    case "shutdown":
      process.exit(0);
  }
  return null;
}

let queue = Promise.resolve();
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  queue = queue.then(async () => {
    const reply = await handle(m);
    if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
  });
});
