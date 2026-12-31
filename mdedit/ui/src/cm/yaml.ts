// The unquoted values of YAML in the raw view (V-10, CR-016). The YAML parser gives them no kind, so
// the highlighter leaves them in the text colour: this plugin marks the ones on screen as text,
// number or constant, in a .yaml file and in the YAML code blocks of a Markdown file. Quoted strings,
// comments and plain keys are the highlighter's; a key with an anchor or a tag is marked here, because
// the parser's own rule for keys does not reach it.

import { NodeProp } from "@lezer/common";
import type { SyntaxNodeRef, Tree } from "@lezer/common";
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, ViewPlugin } from "@codemirror/view";
import type { DecorationSet, EditorView, ViewUpdate } from "@codemirror/view";

export type ScalarKind = "text" | "number" | "atom";
type Found = "value" | "block" | "key";

/** A longer value is text: no number needs more, and the check stays cheap. */
const NUMBER_LIMIT = 64;
/**
 * At most this many marks in one line; the rest of such a line stays in the text colour. The editor draws a
 * line whole, and each mark costs time at every key (F-10): thousands of short values in one line took it to 1 s.
 */
export const LINE_MARKS = 250;
const NUMBER = /^(?:[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const ATOM = /^(?:true|True|TRUE|false|False|FALSE|null|Null|NULL|~)$/;

/** What an unquoted value is in YAML 1.2 (core schema). */
export function scalarKind(value: string): ScalarKind {
  if (value.length > NUMBER_LIMIT) return "text";
  return ATOM.test(value) ? "atom" : NUMBER.test(value) ? "number" : "text";
}

/** The top node of a YAML tree (`@lezer/yaml`). */
export const YAML_TOP = "Stream";

const KEY = Decoration.mark({ class: "cm-yaml-key" });
const MARK: Record<ScalarKind, Decoration> = {
  text: Decoration.mark({ class: "cm-scalar-text" }),
  number: Decoration.mark({ class: "cm-scalar-number" }),
  atom: Decoration.mark({ class: "cm-scalar-atom" }),
};

/** The scalar is a key, directly or behind an anchor or a tag (`&a name: x`): "own" or "behind"; null for a value. */
function keyOf(n: SyntaxNodeRef): "own" | "behind" | null {
  if (n.matchContext(["Key"])) return "own";
  if (!n.matchContext(["Anchored"]) && !n.matchContext(["Tagged"])) return null;
  let p = n.node.parent;
  while (p && (p.name === "Anchored" || p.name === "Tagged")) p = p.parent;
  return p?.name === "Key" ? "behind" : null;
}

/** Calls `found` for each unquoted value (and key behind an anchor or a tag) of a YAML tree that starts at `at` in the document, between `from` and `to`. */
function values(tree: Tree, at: number, from: number, to: number, found: (from: number, to: number, what: Found) => void): void {
  tree.iterate({
    from: Math.max(0, from - at),
    to: to - at,
    enter: (n) => {
      if (n.to <= n.from) return;
      if (n.name === "BlockLiteralContent") found(at + n.from, at + n.to, "block");
      else if (n.name === "Literal" || n.name === "QuotedLiteral") {
        const key = keyOf(n);
        if (key === "behind") found(at + n.from, at + n.to, "key");
        else if (!key && n.name === "Literal") found(at + n.from, at + n.to, "value");
      }
    },
  });
}

function scalars(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  let last = 0;
  let lineEnd = -1;
  let inLine = 0;
  const add = (from: number, to: number, what: Found) => {
    if (from < last) return;
    if (from > lineEnd) {
      lineEnd = doc.lineAt(from).to;
      inLine = 0;
    }
    if (++inLine > LINE_MARKS) return;
    b.add(from, to, what === "key" ? KEY : MARK[what === "value" && to - from <= NUMBER_LIMIT ? scalarKind(doc.sliceString(from, to)) : "text"]);
    last = to;
  };
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    if (tree.type.name === YAML_TOP) values(tree, 0, from, to, add);
    else {
      // Markdown: a code block's own tree is mounted over the block's text, and `iterate` does not enter it.
      tree.iterate({
        from,
        to,
        enter: (n) => {
          const inner = n.name === "FencedCode" ? n.tree?.prop(NodeProp.mounted) : null;
          if (inner?.overlay?.length && inner.tree.type.name === YAML_TOP) values(inner.tree, n.from + inner.overlay[0].from, from, to, add);
        },
      });
    }
  }
  return b.finish();
}

export const yamlScalars = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = scalars(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = scalars(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);
