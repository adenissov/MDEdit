// Blocks without text painted whole when the selection covers them (V-9 v0.11; review of M13, M4).
// WebView2 paints a selected image itself, but not a horizontal rule, and of a diagram only a sliver.
// A plugin of the window's view only: a class on each such block that lies wholly inside a non-empty
// selection; `formatted.css` paints it in the selection colour (the system's Highlight).

import { Plugin, PluginKey } from "prosemirror-state";
import type { EditorState } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

/** The blocks whose content the browser's selection does not paint: a rule, a diagram, front matter, link definitions. */
export const WHOLE_BLOCKS = new Set(["horizontal_rule", "diagram", "front_matter", "link_defs"]);

const CLASS = "md-in-selection";

/** The decorations of the blocks without text that the selection covers. */
export function selectedBlocks(state: EditorState): DecorationSet {
  const { from, to, empty } = state.selection;
  if (empty) return DecorationSet.empty;
  const out: Decoration[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (WHOLE_BLOCKS.has(node.type.name)) {
      if (pos >= from && pos + node.nodeSize <= to) out.push(Decoration.node(pos, pos + node.nodeSize, { class: CLASS }));
      return false;
    }
    // Text blocks hold no such block: not looked into (select all of a large document stays fast).
    return !node.isTextblock && !node.isAtom;
  });
  return out.length ? DecorationSet.create(state.doc, out) : DecorationSet.empty;
}

const key = new PluginKey<DecorationSet>("selectedBlocks");

export const selectedBlocksPlugin = new Plugin<DecorationSet>({
  key,
  state: {
    init: (_c, state) => selectedBlocks(state),
    apply: (tr, set, _old, state) => (tr.docChanged || tr.selectionSet ? selectedBlocks(state) : set),
  },
  props: { decorations: (state) => key.getState(state) },
});
