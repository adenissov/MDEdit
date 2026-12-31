// The unquoted values of YAML in the raw view (V-10, CR-016). The YAML parser gives them no kind, so
// the highlighter leaves them in the text colour: this plugin marks the ones on screen as text,
// number or constant, in a .yaml file and in the YAML code blocks of a Markdown file. Keys, quoted
// strings and comments are the highlighter's.

import { NodeProp } from "@lezer/common";
import type { Tree } from "@lezer/common";
import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, ViewPlugin } from "@codemirror/view";
import type { DecorationSet, EditorView, ViewUpdate } from "@codemirror/view";

export type ScalarKind = "text" | "number" | "atom";

/** A longer value is text: no number needs more, and the check stays cheap. */
const NUMBER_LIMIT = 64;
const NUMBER = /^(?:[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const ATOM = /^(?:true|True|TRUE|false|False|FALSE|null|Null|NULL|~)$/;

/** What an unquoted value is in YAML 1.2 (core schema). */
export function scalarKind(value: string): ScalarKind {
  if (value.length > NUMBER_LIMIT) return "text";
  return ATOM.test(value) ? "atom" : NUMBER.test(value) ? "number" : "text";
}

/** The top node of a YAML tree (`@lezer/yaml`). */
export const YAML_TOP = "Stream";

const MARK: Record<ScalarKind, Decoration> = {
  text: Decoration.mark({ class: "cm-scalar-text" }),
  number: Decoration.mark({ class: "cm-scalar-number" }),
  atom: Decoration.mark({ class: "cm-scalar-atom" }),
};

/** Calls `found` for each unquoted value of a YAML tree that starts at `at` in the document, between `from` and `to`. */
function values(tree: Tree, at: number, from: number, to: number, found: (from: number, to: number, block: boolean) => void): void {
  tree.iterate({
    from: Math.max(0, from - at),
    to: to - at,
    enter: (n) => {
      const block = n.name === "BlockLiteralContent";
      if ((block || n.name === "Literal") && n.to > n.from && !n.matchContext(["Key"])) found(at + n.from, at + n.to, block);
    },
  });
}

function scalars(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  let last = 0;
  const add = (from: number, to: number, block: boolean) => {
    if (from < last) return;
    b.add(from, to, MARK[!block && to - from <= NUMBER_LIMIT ? scalarKind(doc.sliceString(from, to)) : "text"]);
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
