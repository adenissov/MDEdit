// Positions across the views (ARCHITECTURE §5.2). Each side expresses a position in a way the other
// side can compute without knowing its arithmetic; Rust (`posmap`) converts between the two.
//
// Formatted view: `{path, offset}` — child indexes from the document down to the innermost block,
// then the offset inside it in ProseMirror units. Raw view: `{line, col}` — zero-based line, UTF-16
// column, immune to the width of line endings.

import type { Text } from "@codemirror/state";
import type { Node as PMNode } from "prosemirror-model";
import { NodeSelection, Selection, TextSelection } from "prosemirror-state";
import type { DocProbe, TextProbe } from "../ipc.ts";

/** The probe of a ProseMirror position. Between blocks it names the block after (or the end of the block before). */
export function pmProbe(doc: PMNode, pos: number): DocProbe {
  const $p = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  const path: number[] = [];
  for (let d = 0; d < $p.depth; d++) path.push($p.index(d));
  if ($p.parent.inlineContent) return { path, offset: $p.parentOffset };
  let node = $p.nodeAfter;
  let end = false;
  if (!node) {
    node = $p.nodeBefore;
    end = true;
  }
  if (!node) return { path, offset: 0 };
  path.push(end ? $p.index() - 1 : $p.index());
  while (!node.inlineContent && !node.isAtom && node.childCount > 0) {
    const i = end ? node.childCount - 1 : 0;
    path.push(i);
    node = node.child(i);
  }
  return { path, offset: end && node.inlineContent ? node.content.size : 0 };
}

/** The ProseMirror position of a probe; `atom` when the probe names a block without inline content (math, HTML, front matter …). */
export function pmPos(doc: PMNode, p: DocProbe): { pos: number; atom: boolean } {
  let node = doc;
  let pos = 0; // start of `node`'s content
  for (const want of p.path) {
    if (node.inlineContent || node.childCount === 0) break;
    const i = Math.max(0, Math.min(want, node.childCount - 1));
    for (let j = 0; j < i; j++) pos += node.child(j).nodeSize;
    const child = node.child(i);
    if (child.isAtom) return { pos, atom: true };
    node = child;
    pos += 1;
  }
  if (node.inlineContent) return { pos: pos + Math.max(0, Math.min(p.offset, node.content.size)), atom: false };
  return { pos: Selection.near(doc.resolve(Math.min(pos, doc.content.size))).head, atom: false };
}

/** The selection a pair of probes describes (anchor, head). */
export function pmSelection(doc: PMNode, anchor: DocProbe, head: DocProbe): Selection {
  const a = pmPos(doc, anchor);
  const h = pmPos(doc, head);
  if (a.atom && h.atom && a.pos === h.pos) return NodeSelection.create(doc, a.pos);
  return TextSelection.between(doc.resolve(a.pos), doc.resolve(h.pos));
}

/** The probes of a ProseMirror selection: anchor and head (a selected block counts as its start). */
export function pmSelectionProbes(doc: PMNode, sel: Selection): [DocProbe, DocProbe] {
  if (sel instanceof NodeSelection) return [pmProbe(doc, sel.from), pmProbe(doc, sel.from)];
  return [pmProbe(doc, sel.anchor), pmProbe(doc, sel.head)];
}

export function cmProbe(doc: Text, pos: number): TextProbe {
  const line = doc.lineAt(Math.max(0, Math.min(pos, doc.length)));
  return { line: line.number - 1, col: pos - line.from };
}

export function cmPos(doc: Text, p: TextProbe): number {
  if (p.line + 1 > doc.lines) return doc.length;
  const line = doc.line(p.line + 1);
  return line.from + Math.max(0, Math.min(p.col, line.length));
}
