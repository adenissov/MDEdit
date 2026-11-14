// Property tests for table commands and list operations (3-tests/suite/PROPERTIES.md P-15, P-16),
// which the contract runner does not implement. They follow the properties' text:
//
// - random documents of the kinds the properties name are opened through the real core (the CLI
//   emit server, `drivers/coder-2/cli-core.ts`) into the real `DocController`;
// - random sequences of the model's own commands (`commands.ts`, the ones the menus, the context menu
//   and the contract driver run) are applied;
// - the saved bytes are rendered by a GitHub-dialect renderer that is not MDEdit's code (cmark-gfm,
//   GitHub's engine, when MDEDIT_CMARK_GFM names it; else micromark with its GFM extension), and the rendered tables or list trees are compared with what the same
//   commands give on the model.
//
// Each property runs 64 cases from fixed seeds; a failure prints the seed, the input and the steps.
// Needs `target/release/mdedit-cli` (the gates build it first).

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Window } from "happy-dom";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import type { Node as PMNode } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import { afterAll, describe, expect, it } from "vitest";
import { CliCore } from "../../drivers/coder-2/cli-core";
import * as cmd from "./commands";
import { DocController } from "./controller/index";

const CLI = path.join(__dirname, "..", "..", "target", "release", process.platform === "win32" ? "mdedit-cli.exe" : "mdedit-cli");
const RUNS = Number(process.env.MDEDIT_PROP_RUNS ?? 64);

const core = fs.existsSync(CLI) ? new CliCore() : null;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mdedit-props-"));
let fileNo = 0;
afterAll(() => {
  core?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

async function open(text: string): Promise<{ c: DocController; file: string }> {
  const file = path.join(dir, `doc-${++fileNo}.md`);
  fs.writeFileSync(file, text);
  const opened = await core!.open(file, "windows-1252");
  return { c: new DocController(core!, opened), file };
}

/** Cases whose result Markdown cannot hold (the save reports a fidelity warning, B6): counted, not compared. */
export const unwritable = { tables: 0, lists: 0 };

async function saved(c: DocController, file: string): Promise<{ out: string; warned: boolean; escalated: boolean }> {
  const r = await c.save();
  expect(r.status).toBe("saved");
  const ok = r.status === "saved" ? r : null;
  return { out: fs.readFileSync(file, "utf8"), warned: (ok?.warnings.length ?? 0) > 0, escalated: (ok?.passes ?? 1) > 1 };
}

const window = new Window();
/** GitHub's engine (cmark-gfm, `MDEDIT_CMARK_GFM`) when it is there, else micromark with GFM (review F9). */
const CMARK = process.env.MDEDIT_CMARK_GFM && fs.existsSync(process.env.MDEDIT_CMARK_GFM) ? process.env.MDEDIT_CMARK_GFM : null;
function render(md: string): Document {
  const html = CMARK
    ? execFileSync(CMARK, ["-e", "table", "-e", "strikethrough", "-e", "autolink", "-e", "tasklist", "-e", "footnotes", "--unsafe"], { input: md, encoding: "utf8" })
    : micromark(md, { extensions: [gfm()], htmlExtensions: [gfmHtml()], allowDangerousHtml: true });
  const doc = new window.DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  return doc as unknown as Document;
}

/** White space as HTML shows it: none at the ends, none around a line break. */
const tidy = (s: string) => s.replace(/[ \t]*\n[ \t]*/g, "\n").trim();

/** The visible text of a rendered element, a `<br>` as a line break. */
function textOf(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  for (const br of [...copy.querySelectorAll("br")]) br.replaceWith(copy.ownerDocument!.createTextNode("\n"));
  return tidy(copy.textContent ?? "");
}

/** The visible text of a model node: hard breaks as line breaks. */
function modelText(n: PMNode): string {
  let s = "";
  n.forEach((c) => {
    s += c.isText ? c.text : c.type.name === "hard_break" ? "\n" : c.type.name === "softbreak" ? " " : "";
  });
  return tidy(s);
}

function tablesOf(doc: PMNode): { pos: number; node: PMNode }[] {
  const out: { pos: number; node: PMNode }[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name === "table") out.push({ pos, node: n });
    return !n.isTextblock;
  });
  return out;
}

// ---- P-15: table commands keep the grid, the alignments and the per-table style ----------------

type Grid = { cells: string[][]; aligns: (string | null)[] };

function modelGrid(t: PMNode): Grid {
  const cells: string[][] = [];
  t.forEach((row) => {
    const r: string[] = [];
    row.forEach((c) => r.push(modelText(c)));
    cells.push(r);
  });
  const width = cells[0]?.length ?? 0;
  return { cells, aligns: Array.from({ length: width }, (_, i) => (t.attrs.aligns as (string | null)[])[i] ?? null) };
}

function renderedGrid(t: Element): Grid {
  const rows = [...t.querySelectorAll("tr")];
  const cells = rows.map((tr) => [...tr.children].map((c) => textOf(c)));
  const aligns = [...(rows[0]?.children ?? [])].map((c) => c.getAttribute("align"));
  return { cells, aligns };
}

const WORDS = ["alpha", "beta", "gamma", "delta", "omega", "zeta", "kappa", "sigma"];

type GenTable = { block: string; outer: boolean; cols: number };

/** A table of the properties' generation: 1–5 columns, 0–6 body rows, a random style, short and long rows, escaped pipes in code, cells ending in a backslash. */
function genTable(r: () => number, n: number, prefix: string, first: string): GenTable {
  const cols = int(r, 1, 5);
  const body = int(r, 0, 6);
  const outer = cols === 1 || r() < 0.65;
  const pad = r() < 0.6;
  let w = 0;
  // A row needs one cell with text: pulldown-cmark (the core's parser) ends a table at a row of empty
  // cells such as ` | `, where GFM goes on; the case avoids that known parser difference.
  let filled = false;
  const cell = (head: boolean) => {
    const x = r();
    const word = `${pick(r, WORDS)}${n}${++w}`;
    if (head || x < 0.6 || !filled) return (filled = true), word;
    if (x < 0.72) return `\`a\\|b${w}\``;
    if (x < 0.82) return `C:\\\\${w}`;
    if (x < 0.9) return `**${word}**`;
    return "";
  };
  const line = (cells: string[]) => {
    const inner = cells.join(pad ? " | " : "|");
    return outer ? (pad ? `| ${inner} |` : `|${inner}|`) : inner;
  };
  const delim = Array.from({ length: cols }, () => {
    const dash = "-".repeat(int(r, 1, 4));
    return pick(r, [`-${dash}`, `:${dash}`, `${dash}:`, `:${dash}:`]);
  });
  const rows = [line(Array.from({ length: cols }, () => cell(true))), line(delim)];
  for (let i = 0; i < body; i++) {
    const len = Math.max(1, cols + (r() < 0.15 ? -1 : r() < 0.15 ? 1 : 0));
    filled = false;
    let row = line(Array.from({ length: len }, () => cell(false)));
    // A one-column body row without pipes would end the table: give it one.
    if (!outer && len === 1) row = `${row} |`;
    rows.push(row);
  }
  const lines = rows.map((l, i) => (i === 0 ? first : prefix) + l);
  return { block: lines.join("\n"), outer, cols };
}

async function tableCase(seed: number): Promise<void> {
  const r = rng(seed);
  const count = int(r, 1, 3);
  const parts: string[] = [];
  const tables: GenTable[] = [];
  for (let i = 1; i <= count; i++) {
    parts.push(`Text ${pick(r, WORDS)} ${i}.`);
    const where = r();
    const [prefix, first] = where < 0.6 ? ["", ""] : where < 0.8 ? ["> ", "> "] : ["  ", "- "];
    const t = genTable(r, i, prefix, first);
    tables.push(t);
    parts.push(t.block);
  }
  parts.push("End.");
  const input = parts.join("\n\n") + "\n";
  const { c, file } = await open(input);
  const steps: string[] = [];
  const touched = new Set<number>();
  // Tables are tracked by their index in the input (a deleted table drops out).
  let alive = tables.map((_, i) => i);
  const nSteps = int(r, 1, 8);
  for (let s = 0; s < nSteps && alive.length > 0; s++) {
    const k = int(r, 0, alive.length - 1);
    const found = tablesOf(c.pm!.doc)[k];
    const t = found.node;
    const rows = t.childCount;
    const cols = t.child(0).childCount;
    const op = pick(r, ["row+", "row-", "col+", "col-", "align", "cell", "cell"] as const);
    const row = int(r, 1, rows);
    const col = int(r, 1, cols);
    let command;
    if (op === "row+") command = cmd.tableInsertRow(found.pos, row, r() < 0.5 ? "above" : "below");
    else if (op === "row-") command = cmd.tableDeleteRow(found.pos, row);
    else if (op === "col+") command = cmd.tableInsertColumn(found.pos, col, r() < 0.5 ? "left" : "right");
    else if (op === "col-") command = cmd.tableDeleteColumn(found.pos, col);
    else if (op === "align") command = cmd.tableSetAlign(found.pos, col, pick(r, ["left", "center", "right", "none"] as const));
    if (command) {
      steps.push(`${op} table ${k + 1} row ${row} col ${col}`);
      c.run(command);
      touched.add(alive[k]);
      if ((op === "row-" && rows === 1) || (op === "col-" && cols === 1)) alive = alive.filter((_, i) => i !== k);
      continue;
    }
    // cell_replace: the whole cell, with text holding `|`, `\` or a hard break.
    let pos = found.pos + 1;
    for (let i = 0; i < row - 1; i++) pos += t.child(i).nodeSize;
    const rowNode = t.child(row - 1);
    pos += 1;
    for (let i = 0; i < Math.min(col, rowNode.childCount) - 1; i++) pos += rowNode.child(i).nodeSize;
    const cellNode = rowNode.child(Math.min(col, rowNode.childCount) - 1);
    const text = pick(r, ["x|y", "end\\", "p\\q", "new", "a | b", "|lead"]);
    const br = r() < 0.25;
    steps.push(`cell table ${k + 1} (${row},${col}) = ${JSON.stringify(text)}${br ? " + hard break" : ""}`);
    c.pm = c.pm!.apply(c.pm!.tr.setSelection(TextSelection.create(c.pm!.doc, pos + 1, pos + 1 + cellNode.content.size)));
    c.run(cmd.typeText(text));
    if (br) {
      c.pm = c.pm!.apply(c.pm!.tr.setSelection(TextSelection.create(c.pm!.doc, pos + 2)));
      c.run(cmd.hardBreak);
    }
    touched.add(alive[k]);
  }
  const { out, warned, escalated } = await saved(c, file);
  const context = `seed ${seed}\n--- input\n${input}--- steps\n${steps.join("\n")}\n--- output\n${out}`;
  if (warned) {
    unwritable.tables++;
    return;
  }
  // The grid and the alignments of every table are those of the model.
  const want = tablesOf(c.pm!.doc).map((t) => modelGrid(t.node));
  const got = [...render(out).querySelectorAll("table")].map(renderedGrid);
  expect(got, context).toEqual(want);
  // Hard breaks in cells are written `<br>` (B11).
  for (const g of want) if (g.cells.some((row) => row.some((x) => x.includes("\n")))) expect(out, context).toContain("<br>");
  // Tables the steps did not touch keep their bytes.
  tables.forEach((t, i) => {
    if (!touched.has(i) && alive.includes(i)) expect(out.includes(t.block), `${context}\n--- table ${i + 1} kept`).toBe(true);
  });
  // Outer pipes: a table keeps its style (seen on its delimiter row, whose cells are never empty; a
  // row with an empty first or last cell needs them); every row of a one-column table has a pipe.
  const lines = out.split(/\r?\n/).map((l) => l.replace(/^(> |- |  )/, ""));
  const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const blocks: { header: number; end: number }[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].includes("|") || !DELIM.test(lines[i + 1]) || !lines[i + 1].includes("-")) continue;
    let end = i + 2;
    while (end < lines.length && lines[end].includes("|")) end++;
    blocks.push({ header: i, end });
    i = end - 1;
  }
  expect(blocks.length, `${context}\n--- table blocks in the output`).toBe(want.length);
  want.forEach((g, j) => {
    const { header, end } = blocks[j];
    expect(end - header, `${context}\n--- rows of table ${j + 1}`).toBe(g.cells.length + 1);
    const input_ = tables[alive[j]];
    // (A table the guard had to write again in its defensive form, §4.4, takes the default style.)
    // An escalated save writes the table in the default style (review F10, milestone 10): counted as a
    // known failure (`styleLost`), which the test reports and fails on unless the seed is listed.
    if (input_ && g.cells[0].length > 1 && escalated && lines[header + 1].trimStart().startsWith("|") !== input_.outer) styleLost.add(seed);
    else if (input_ && g.cells[0].length > 1) expect(lines[header + 1].trimStart().startsWith("|"), `${context}\n--- table ${j + 1}: outer pipes ${input_.outer}`).toBe(input_.outer);
  });
}

// ---- P-16: list operations keep the list tree --------------------------------------------------

type Tree = { kind: "ul" | "ol"; start: number; items: { text: string; checked: boolean | null; lists: Tree[] }[]; splitFirst?: boolean };

/** Sids of list items that Enter split (the new item carries the same sid). */
const splitSids = new Set<unknown>();

function modelLists(n: PMNode): Tree[] {
  const out: Tree[] = [];
  n.forEach((c) => {
    if (c.type.name === "bullet_list" || c.type.name === "ordered_list") {
      out.push({
        kind: c.type.name === "bullet_list" ? "ul" : "ol",
        start: c.type.name === "ordered_list" ? c.attrs.start : 1,
        splitFirst: splitSids.has(c.firstChild?.attrs.sid),
        items: (() => {
          const items: Tree["items"] = [];
          c.forEach((item) => {
            // Its first paragraph with text: an empty one has no Markdown form (the next block starts the item).
            // (A code block is a text block too: only a paragraph or heading is the item's text.)
            let first = "";
            let done = false;
            item.forEach((b) => {
              if (done) return;
              const para = b.type.name === "paragraph" || b.type.name === "heading";
              if (para && b.content.size === 0) return;
              first = para ? oneLine(modelText(b)) : "";
              done = true;
            });
            // An empty task item: renderers differ on its box (micromark reads it as text, cmark-gfm draws
            // it in some lists and not in others): its state is not compared.
            items.push({ text: first, checked: first ? item.attrs.checked : null, lists: modelLists(item) });
          });
          return items;
        })(),
      });
    } else if (!c.isTextblock && !c.isLeaf && c.type.name !== "table") out.push(...modelLists(c));
  });
  return out;
}

/** A paragraph as one line (a soft break is a space). */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

function renderedLists(el: Element): Tree[] {
  const out: Tree[] = [];
  for (const c of el.children) {
    const tag = c.tagName.toLowerCase();
    if (tag === "ul" || tag === "ol") {
      const items: Tree["items"] = [];
      for (const li of c.children) {
        if (li.tagName.toLowerCase() !== "li") continue;
        const box = li.querySelector(":scope > input[type=checkbox], :scope > p > input[type=checkbox]");
        // The item's first line: its text before any nested block.
        const copy = li.cloneNode(true) as Element;
        for (const nested of [...copy.querySelectorAll(":scope > ul, :scope > ol, :scope > pre, :scope > blockquote, :scope > table")]) nested.remove();
        const firstP = copy.querySelector(":scope > p");
        const text = firstP ? textOf(firstP) : textOf(copy).split("\n")[0];
        const line = oneLine(text);
        const emptyTask = !box && /^\[[ xX]\]$/.test(line);
        // cmark-gfm 0.29.0.gfm.13 does not draw the box of a task item in a loose list inside a quote
        // (it does outside quotes; pulldown-cmark and micromark do in both): read its text as the box.
        const quirk = CMARK && !box ? /^\[([ xX])\] (.*)$/.exec(line) : null;
        if (quirk) items.push({ text: quirk[2], checked: quirk[1] !== " ", lists: renderedLists(li) });
        else items.push({ text: emptyTask ? "" : line, checked: box && line ? box.hasAttribute("checked") : null, lists: renderedLists(li) });
      }
      out.push({ kind: tag as "ul" | "ol", start: tag === "ol" ? Number(c.getAttribute("start") ?? 1) : 1, items });
    } else if (!["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "table", "hr"].includes(tag)) out.push(...renderedLists(c));
  }
  return out;
}

/** Lists of the properties' generation: markers `-` `*` `+` `1.` `1)`, start 0–999, content offsets 2–5, nesting 1–4 with mixed kinds, items with several paragraphs and code, tasks; two or three adjacent lists; a third in a quote. */
function genLists(r: () => number): string {
  let w = 0;
  const word = () => `${pick(r, WORDS)}${++w}`;
  const list = (depth: number, indent: string, kindHint?: string): string[] => {
    const marker = kindHint ?? pick(r, ["-", "*", "+", "1.", "1)"]);
    const ordered = /\d/.test(marker);
    // A nested ordered list right under a line of text must start at 1 (else it is that text's continuation).
    let n = ordered ? (depth > 1 ? 1 : int(r, 0, 999)) : 0;
    const items = int(r, 1, 4);
    const tight = r() < 0.7;
    const lines: string[] = [];
    for (let i = 0; i < items; i++) {
      const m = ordered ? `${n++}${marker.slice(-1)}` : marker;
      const task = !ordered && r() < 0.2 ? (r() < 0.5 ? "[ ] " : "[x] ") : "";
      // cmark-gfm (GitHub) reads a task box only one space after the marker; pulldown-cmark reads it
      // after more too. The cases keep to what both read alike.
      const gap = task ? " " : " ".repeat(int(r, 1, 3));
      lines.push(`${indent}${m}${gap}${task}${word()} ${word()}`);
      const inner = indent + " ".repeat(m.length + gap.length);
      if (!tight && i > 0) lines.splice(lines.length - 1, 0, "");
      if (r() < 0.15) lines.push("", `${inner}${word()} more.`);
      if (r() < 0.08) lines.push("", `${inner}\`\`\``, `${inner}code ${word()}`, `${inner}\`\`\``);
      if (depth < 4 && r() < 0.3) lines.push(...list(depth + 1, inner));
    }
    return lines;
  };
  const blocks: string[] = [];
  const count = int(r, 1, 3);
  let last = "";
  for (let i = 0; i < count; i++) {
    // Adjacent lists differ in their marker (else they would be one list).
    const kinds = ["-", "*", "+", "1.", "1)"].filter((k) => k !== last);
    const k = pick(r, kinds);
    last = k;
    const inQuote = r() < 0.33;
    const lines = list(1, "", k);
    blocks.push(inQuote ? lines.map((l) => (l ? `> ${l}` : ">")).join("\n") : lines.join("\n"));
    if (inQuote || r() < 0.5) {
      blocks.push(`Para ${word()}.`);
      last = "";
    }
  }
  return blocks.join("\n\n") + "\n";
}

function listItems(doc: PMNode): { pos: number; node: PMNode }[] {
  const out: { pos: number; node: PMNode }[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name === "list_item") out.push({ pos, node: n });
    return !n.isTextblock;
  });
  return out;
}

/** Item numbers of ordered lists in the source, by the item's first words. */
function numbers(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const x = /^(?:>\s?)?\s*(\d+)[.)]\s+(?:\[[ x]\]\s+)?(\S+)/.exec(line);
    if (x) m.set(x[2], x[1]);
  }
  return m;
}

async function listCase(seed: number): Promise<void> {
  const r = rng(seed);
  splitSids.clear();
  const input = genLists(r);
  const { c, file } = await open(input);
  const steps: string[] = [];
  const touched = new Set<string>();
  const firstWord = (n: PMNode) => (n.firstChild?.isTextblock ? modelText(n.firstChild).split(" ")[0] : "");
  const nSteps = int(r, 1, 6);
  for (let s = 0; s < nSteps; s++) {
    const items = listItems(c.pm!.doc);
    if (items.length === 0) break;
    const it = pick(r, items);
    const para = it.node.firstChild!;
    if (!para.isTextblock) continue;
    const start = it.pos + 2;
    const end = start + para.content.size;
    const op = pick(r, ["enter", "enter-mid", "indent", "outdent", "lift", "delete", "task", "type"] as const);
    const at = (p: number) => (c.pm = c.pm!.apply(c.pm!.tr.setSelection(TextSelection.create(c.pm!.doc, p))));
    steps.push(`${op} on "${firstWord(it.node)}"`);
    touched.add(firstWord(it.node));
    // The siblings that follow an item can move with it (outdent, lift, delete).
    const $pos = c.pm!.doc.resolve(it.pos);
    for (let i = $pos.index() + 1; i < $pos.parent.childCount; i++) touched.add(firstWord($pos.parent.child(i)));
    splitSids.add(it.node.attrs.sid);

    if (op === "enter") {
      at(end);
      c.run(cmd.enter);
    } else if (op === "enter-mid") {
      const text = para.textContent;
      const sp = text.indexOf(" ");
      at(sp > 0 ? start + sp + 1 : end);
      c.run(cmd.enter);
    } else if (op === "indent") {
      at(start);
      c.run(cmd.indent);
    } else if (op === "outdent") {
      at(start);
      c.run(cmd.outdent);
    } else if (op === "lift") {
      at(start);
      c.run(cmd.liftOut);
    } else if (op === "delete") {
      c.run(cmd.deleteBlock(it.pos));
    } else if (op === "task") {
      c.run(cmd.toggleTask(it.pos));
    } else {
      at(end);
      c.run(cmd.typeText(" added"));
    }
  }
  // The model before the save (the save gives every block a new sid).
  const model = c.pm!.doc;
  const { out, warned, escalated } = await saved(c, file);
  const context = `seed ${seed}\n--- input\n${input}--- steps\n${steps.join("\n")}\n--- escalated ${escalated}\n--- output\n${out}`;
  if (warned) {
    unwritable.lists++;
    return;
  }
  // The list tree is the model's (items, their text and task state, nesting, kinds, start numbers).
  // One exception: a list that now begins with an item Enter made (a copy of the item it split, with
  // its sid) is numbered by the emitter from that item as written; its start is not compared.
  const want = modelLists(model).filter((t) => t.items.length > 0);
  const got = renderedLists(render(out).body);
  const unnumbered = (w: Tree[], g: Tree[]) =>
    w.forEach((t, i) => {
      if (t.splitFirst && g[i]) g[i].start = t.start;
      t.items.forEach((item, j) => g[i]?.items[j] && unnumbered(item.lists, g[i].items[j].lists));
    });
  unnumbered(want, got);
  const strip = (ts: Tree[]): unknown => ts.map((t) => ({ kind: t.kind, start: t.start, items: t.items.map((x) => ({ text: x.text, checked: x.checked, lists: strip(x.lists) })) }));
  expect(strip(got), context).toEqual(strip(want));
  // After the save the view shows what the file has, start numbers included (review F11: the rebase
  // carries each ordered list's start).
  if (c.pm!.doc !== model) expect(strip(modelLists(c.pm!.doc).filter((t) => t.items.length > 0)), `${context}\n--- after the save`).toEqual(strip(renderedLists(render(out).body)));
  // Untouched ordered items keep their numbers (B3, must) — when the save needed no escalation. A
  // block the guard had to write again (levels 2–3, §4.4) is rewritten whole and its items numbered
  // anew; such cases are counted and reported (milestone 7 report, known gaps).
  const before = numbers(input);
  const after = numbers(out);
  for (const [w, n] of before) {
    if (touched.has(w) || !after.has(w) || after.get(w) === n) continue;
    if (escalated) {
      renumbered.cases.add(seed);
      continue;
    }
    expect(after.get(w), `${context}\n--- number of "${w}"`).toBe(n);
  }
}

/**
 * Known failures of the core's escalation (review F9, F10; to fix before milestone 10): seeds where
 * an escalated save renumbers untouched ordered items (B3 must) or loses a table's style. Listed
 * here so that they are seen; a seed not on the list fails the test.
 */
const KNOWN_RENUMBERED = new Set<number>([]);
const KNOWN_STYLE_LOST = new Set<number>([]);
const styleLost = new Set<number>();

/** Cases where an escalated save renumbered untouched items (B3), by seed. */
export const renumbered = { cases: new Set<number>() };


describe.skipIf(!core)("properties of milestone 7 (P-15, P-16)", () => {
  it(`P-15: table commands keep the grid, the alignments and the style (${RUNS} cases)`, async () => {
    for (let seed = 1; seed <= RUNS; seed++) await tableCase(1500 + seed);
    // Table commands always give a table Markdown can hold: no case may end with a fidelity warning.
    expect(unwritable.tables).toBe(0);
    expect([...styleLost].filter((x) => !KNOWN_STYLE_LOST.has(x)), "escalated saves that lost a table's outer-pipe style").toEqual([]);
  }, 1_200_000);

  it(`P-16: list operations keep the list tree (${RUNS} cases)`, async () => {
    for (let seed = 1; seed <= RUNS; seed++) if (!process.env.MDEDIT_PROP_SEED || Number(process.env.MDEDIT_PROP_SEED) === 1600 + seed) await listCase(1600 + seed);
    // Some sequences leave a state Markdown cannot hold (an item that starts with an empty paragraph
    // and a code block, a box on an empty item): the save says so (B6) and the case is not compared.
    console.log(`P-16: ${unwritable.lists} of ${RUNS} cases end in a state Markdown cannot hold (fidelity warning)`);
    console.log(`P-16: ${renumbered.cases.size} of ${RUNS} cases renumber untouched items in an escalated save (B3; seeds ${[...renumbered.cases].join(", ")})`);
    expect([...renumbered.cases].filter((x) => !KNOWN_RENUMBERED.has(x)), "escalated saves that renumbered untouched items (B3 must)").toEqual([]);
    expect(unwritable.lists).toBeLessThan(RUNS / 8);
  }, 1_200_000);
});

it("the property tests have the CLI emit server", () => {
  expect(core, `build ${CLI} first (cargo build --release -p mdedit-cli)`).not.toBeNull();
});
