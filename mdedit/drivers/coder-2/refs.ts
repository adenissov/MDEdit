// Addressing of the contract (TEST-CONTRACT §5.1): a step names a place by what the user sees.
// This file turns such a reference into positions in the ProseMirror document. It only reads the
// document; it never changes it.

import type { Node as PMNode } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import { sourceOf } from "../../ui/src/commands.ts";
import { Selection, SOURCE_BLOCKS } from "../../ui/src/pm/index.ts";

export type Found = { pos: number; node: PMNode };
type Range = { from: number; to: number };
type Json = Record<string, any>;

export class RefError extends Error {}

const KINDS: Record<string, string[]> = {
  paragraph: ["paragraph"],
  heading: ["heading"],
  list_item: ["list_item"],
  list: ["bullet_list", "ordered_list"],
  quote: ["blockquote"],
  alert: ["alert"],
  table: ["table"],
  footnote_definition: ["footnote_def"],
  block: ["paragraph", "heading", "table_header", "table_cell"],
};

const SOURCE_KINDS: Record<string, string> = {
  code: "code_block",
  math: "math_block",
  diagram: "diagram",
  html: "html_block",
  front_matter: "front_matter",
  link_definitions: "link_defs",
};

/** Runs of visible text: consecutive text nodes of one text block (code blocks are source, not text). */
function segments(doc: PMNode, within?: Found): { from: number; text: string }[] {
  const out: { from: number; text: string }[] = [];
  const base = within ? within.pos + 1 : 0;
  const visit = (node: PMNode, pos: number) => {
    if (!node.isTextblock || node.type.spec.code) return;
    let current: { from: number; text: string } | null = null;
    node.forEach((child, offset) => {
      if (!child.isText) current = null;
      else if (current) current.text += child.text;
      else out.push((current = { from: pos + 1 + offset, text: child.text ?? "" }));
    });
  };
  if (within?.node.isTextblock) visit(within.node, within.pos);
  else (within?.node ?? doc).descendants((node, pos) => (visit(node, base + pos), !node.isTextblock));
  return out;
}

/** The n-th occurrence of a visible text, in document order. */
export function findRange(doc: PMNode, text: string, occurrence = 1, within?: Found): Range {
  let n = 0;
  for (const s of segments(doc, within)) {
    for (let i = s.text.indexOf(text); i >= 0; i = s.text.indexOf(text, i + Math.max(text.length, 1))) {
      if (++n === occurrence) return { from: s.from + i, to: s.from + i + text.length };
    }
  }
  throw new RefError(`visible text ${JSON.stringify(text)} (occurrence ${occurrence}) not found`);
}

function visibleText(node: PMNode): string[] {
  return segments(node, { pos: -1, node }).map((s) => s.text);
}

function allNodes(doc: PMNode, types: string[]): Found[] {
  const out: Found[] = [];
  doc.descendants((node, pos) => {
    if (types.includes(node.type.name)) out.push({ pos, node });
    return !node.isTextblock;
  });
  return out;
}

/** A block reference: `{containing, kind, occurrence}`, `{empty, kind}`, `"caret"`, or a source-block reference. */
export function findBlock(state: EditorState, ref: Json | string): Found {
  const doc = state.doc;
  if (ref === "caret") {
    const $pos = state.selection.$from;
    for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).isTextblock) return { pos: $pos.before(d), node: $pos.node(d) };
    throw new RefError("the caret is not in a text block");
  }
  if (typeof ref === "string") throw new RefError(`unknown block reference ${ref}`);
  if (ref.source !== undefined || ref.source_containing !== undefined) return findSource(doc, ref);
  const types = KINDS[ref.kind ?? "block"];
  if (!types) throw new RefError(`unknown block kind ${ref.kind}`);
  const candidates = allNodes(doc, types);
  const holds = (f: Found) => (ref.empty ? visibleText(f.node).every((t) => t === "") : visibleText(f.node).some((t) => t.includes(ref.containing)));
  // The innermost node of that kind: none of its descendants of the kind matches too.
  const matching = candidates.filter(holds);
  const innermost = matching.filter((f) => !matching.some((g) => g.pos > f.pos && g.pos < f.pos + f.node.nodeSize));
  const found = innermost[(ref.occurrence ?? 1) - 1];
  if (!found) throw new RefError(`block ${JSON.stringify(ref)} not found`);
  return found;
}

export function findSource(doc: PMNode, ref: Json): Found {
  const all = allNodes(doc, SOURCE_BLOCKS);
  const found =
    ref.source_containing !== undefined
      ? all.find((f) => sourceOf(f.node).includes(ref.source_containing))
      : all.filter((f) => f.node.type.name === SOURCE_KINDS[ref.kind])[ref.source - 1];
  if (!found) throw new RefError(`source block ${JSON.stringify(ref)} not found`);
  return found;
}

/** A caret position: `{after}`, `{before}`, `{block, edge}`, `{document}`, or `"caret"`. */
export function findPosition(state: EditorState, at: Json | string): number {
  const doc = state.doc;
  if (at === "caret") return state.selection.head;
  if (typeof at === "string") throw new RefError(`unknown position ${at}`);
  const within = at.within ? findBlock(state, at.within) : undefined;
  if (at.after !== undefined) return findRange(doc, at.after, at.occurrence, within).to;
  if (at.before !== undefined) return findRange(doc, at.before, at.occurrence, within).from;
  if (at.document) return (at.document === "start" ? Selection.atStart(doc) : Selection.atEnd(doc)).head;
  if (at.block !== undefined) {
    const b = findBlock(state, at.block);
    const inside = at.edge === "end" ? Selection.near(doc.resolve(b.pos + b.node.nodeSize - 1), -1) : Selection.near(doc.resolve(b.pos + 1), 1);
    return inside.head;
  }
  throw new RefError(`unknown position ${JSON.stringify(at)}`);
}

/** The range fields of a step: `select`, optional `occurrence` and `within`. */
export function stepRange(state: EditorState, step: Json): Range {
  const within = step.within ? findBlock(state, step.within) : undefined;
  return findRange(state.doc, step.select, step.occurrence, within);
}

export function findTable(doc: PMNode, index: number): Found {
  const found = allNodes(doc, ["table"])[index - 1];
  if (!found) throw new RefError(`table ${index} not found`);
  return found;
}

/** The inside of a table cell (1-based; row 1 is the header row). */
export function findCell(doc: PMNode, ref: Json): Found {
  const table = findTable(doc, ref.table);
  if (ref.row < 1 || ref.row > table.node.childCount) throw new RefError(`row ${ref.row} not found`);
  let pos = table.pos + 1;
  for (let r = 0; r < ref.row - 1; r++) pos += table.node.child(r).nodeSize;
  const row = table.node.child(ref.row - 1);
  if (ref.col < 1 || ref.col > row.childCount) throw new RefError(`column ${ref.col} not found`);
  pos += 1;
  for (let c = 0; c < ref.col - 1; c++) pos += row.child(c).nodeSize;
  return { pos, node: row.child(ref.col - 1) };
}

function findInline(doc: PMNode, type: string, test: (n: PMNode) => boolean, occurrence = 1): Found {
  const out: Found[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === type && test(node)) out.push({ pos, node });
  });
  const found = out[occurrence - 1];
  if (!found) throw new RefError(`${type} not found`);
  return found;
}

export const findImage = (doc: PMNode, ref: Json): Found =>
  findInline(doc, "image", (n) => (ref.alt !== undefined ? n.attrs.alt === ref.alt : n.attrs.src === ref.src));

export const findMath = (doc: PMNode, ref: Json, occurrence?: number): Found =>
  findInline(doc, "math_inline", (n) => n.attrs.tex === ref.tex, occurrence ?? ref.occurrence ?? 1);
