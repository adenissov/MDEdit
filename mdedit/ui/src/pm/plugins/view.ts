// Plugins of the formatted view's window (not of the model): code colours and table column
// alignment, clicks on task boxes,
// links, footnotes and source blocks, and Enter on a selected formula or block. They never change
// the document by themselves; a click that changes it runs a model command (§6.2 rule, §6.4).

import type { Node as PMNode } from "prosemirror-model";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "prosemirror-state";
import type { Command } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { EditorView } from "prosemirror-view";
import * as cmd from "../../commands.ts";
import { highlight, languageFor } from "../../render/highlight.ts";
import type { Token } from "../../render/highlight.ts";
import { openSourceEditor } from "../nodeviews/index.ts";
import { schema } from "../schema.ts";

const { nodes, marks } = schema;

// ---- code colours (§6.4) ---------------------------------------------------------

const codeKey = new PluginKey<DecorationSet>("codeColours");
/** Tokens per code block node; `undefined` while its language loads. */
const tokens = new WeakMap<PMNode, Token[] | null>();

function tokensOf(node: PMNode, refresh: () => void): Token[] | null {
  if (tokens.has(node)) return tokens.get(node)!;
  const language = languageFor(node.attrs.info, refresh);
  if (language === undefined) return null;
  const t = language ? highlight(node.textContent, language) : null;
  tokens.set(node, t);
  return t;
}

/**
 * The decorations of one top-level block at `offset`: the colours of the code blocks in it, and the
 * column alignment of its tables (§6.4: each cell gets its column's `text-align`; decorations,
 * because ProseMirror would read attributes set on its own DOM as an edit).
 */
function decorationsOf(block: PMNode, offset: number, refresh: () => void): Decoration[] {
  const out: Decoration[] = [];
  const visit = (node: PMNode, pos: number) => {
    if (node.type === nodes.code_block) {
      for (const tk of tokensOf(node, refresh) ?? []) out.push(Decoration.inline(pos + 1 + tk.from, pos + 1 + tk.to, { class: tk.cls }));
      return;
    }
    const aligns = (node.attrs.aligns ?? []) as (string | null)[];
    if (!aligns.some((a) => a)) return;
    let rowPos = pos + 1;
    node.forEach((row) => {
      let cellPos = rowPos + 1;
      row.forEach((cell, _o, i) => {
        if (aligns[i]) out.push(Decoration.node(cellPos, cellPos + cell.nodeSize, { style: `text-align: ${aligns[i]}`, align: aligns[i]! }));
        cellPos += cell.nodeSize;
      });
      rowPos += row.nodeSize;
    });
  };
  const wanted = (n: PMNode) => n.type === nodes.code_block || n.type === nodes.table;
  if (wanted(block)) visit(block, offset);
  else if (!block.isTextblock && !block.isAtom) block.descendants((n, p) => (wanted(n) ? (visit(n, offset + 1 + p), false) : !n.isTextblock));
  return out;
}

export function codeColours(): Plugin {
  let view: EditorView | null = null;
  const refresh = () => view && !view.isDestroyed && view.dispatch(view.state.tr.setMeta(codeKey, "refresh").setMeta("addToHistory", false));
  const full = (doc: PMNode) => {
    const all: Decoration[] = [];
    doc.forEach((child, offset) => all.push(...decorationsOf(child, offset, refresh)));
    return DecorationSet.create(doc, all);
  };
  return new Plugin<DecorationSet>({
    key: codeKey,
    state: {
      init: (_c, state) => full(state.doc),
      apply(tr, set, old, state) {
        if (tr.getMeta(codeKey) === "refresh") return full(state.doc);
        if (!tr.docChanged) return set;
        // Only the top-level blocks that changed are coloured again (no scan of the whole text per keystroke, §7.5).
        let next = set.map(tr.mapping, state.doc);
        const before = new Set<PMNode>();
        old.doc.forEach((c) => before.add(c));
        state.doc.forEach((child, offset) => {
          if (before.has(child)) return;
          next = next.remove(next.find(offset, offset + child.nodeSize)).add(state.doc, decorationsOf(child, offset, refresh));
        });
        return next;
      },
    },
    view(v) {
      view = v;
      return { destroy: () => (view = null) };
    },
    props: { decorations: (state) => codeKey.getState(state) },
  });
}

// ---- clicks and keys -----------------------------------------------------------------

export type ClickHost = {
  run(c: Command): boolean;
  /** Ctrl+click on a link (§9.3). */
  openLink(href: string): void;
};

/** The list item a task box belongs to. */
function taskItemAt(view: EditorView, box: HTMLElement): number | null {
  const li = box.closest("li");
  if (!li) return null;
  const inside = view.posAtDOM(li, 0);
  const $pos = view.state.doc.resolve(inside);
  for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type === nodes.list_item) return $pos.before(d);
  const after = view.state.doc.nodeAt(inside);
  return after?.type === nodes.list_item ? inside : inside > 0 && view.state.doc.nodeAt(inside - 1)?.type === nodes.list_item ? inside - 1 : null;
}

function scrollToFootnote(view: EditorView, label: string, def: boolean): boolean {
  let target: number | null = null;
  view.state.doc.descendants((n, pos) => {
    if (target !== null) return false;
    if ((def ? n.type === nodes.footnote_def : n.type === nodes.footnote_ref) && n.attrs.label === label) target = pos;
    return true;
  });
  if (target === null) return false;
  const dom = view.nodeDOM(target) as HTMLElement | null;
  dom?.scrollIntoView?.({ block: "center" });
  const at = Math.min(target + (def ? 2 : 1), view.state.doc.content.size);
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at))));
  return true;
}

export function clicks(host: ClickHost): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown(view, e) {
          const t = e.target as HTMLElement;
          if (t.matches?.("input.task-list-item-checkbox") && e.button === 0) {
            e.preventDefault();
            const pos = taskItemAt(view, t);
            if (pos !== null) host.run(cmd.toggleTask(pos));
            return true;
          }
          return false;
        },
      },
      handleClick(view, pos, e) {
        const t = e.target as HTMLElement;
        const ref = t.closest?.(".md-footnote-ref");
        if (ref) {
          const node = view.state.doc.nodeAt(pos) ?? view.state.doc.nodeAt(pos - 1);
          if (node?.type === nodes.footnote_ref) return scrollToFootnote(view, node.attrs.label, true);
        }
        const label = t.closest?.(".md-footnote-label");
        if (label) {
          const $p = view.state.doc.resolve(pos);
          for (let d = $p.depth; d > 0; d--) if ($p.node(d).type === nodes.footnote_def) return scrollToFootnote(view, $p.node(d).attrs.label, false);
        }
        if (e.ctrlKey || e.metaKey) {
          const $p = view.state.doc.resolve(pos);
          const m = ($p.nodeAfter ?? $p.nodeBefore)?.marks.find((x) => x.type === marks.link) ?? $p.marks().find((x) => x.type === marks.link);
          if (m) {
            host.openLink(m.attrs.href);
            return true;
          }
        }
        return false;
      },
      handleKeyDown(view, e) {
        // Enter (or F2) on a selected formula, diagram or source block opens its editor.
        if ((e.key === "Enter" || e.key === "F2") && !e.ctrlKey && !e.altKey && !e.shiftKey && view.state.selection instanceof NodeSelection) {
          return openSourceEditor(view.nodeDOM(view.state.selection.from));
        }
        return false;
      },
    },
  });
}
