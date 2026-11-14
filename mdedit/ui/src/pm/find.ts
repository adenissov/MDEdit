// Highlights of the find bar in the formatted view (§6.8): a plugin of the window's view only, with
// no effect on the document or the history.

import { Plugin, PluginKey } from "prosemirror-state";
import type { EditorState, Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

type Found = { ranges: { from: number; to: number }[]; current: number };

export const findKey = new PluginKey<DecorationSet>("find");

export const findHighlight = new Plugin<DecorationSet>({
  key: findKey,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, set) {
      const found = tr.getMeta(findKey) as Found | undefined;
      if (found) {
        return DecorationSet.create(
          tr.doc,
          found.ranges.map((r, i) => Decoration.inline(r.from, r.to, { class: i === found.current ? "find-match current" : "find-match" })),
        );
      }
      return tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
    },
  },
  props: { decorations: (state) => findKey.getState(state) },
});

/** A transaction that shows these matches (selection-only, never in the history). */
export function showMatches(state: EditorState, found: Found): Transaction {
  return state.tr.setMeta(findKey, found).setMeta("addToHistory", false);
}
