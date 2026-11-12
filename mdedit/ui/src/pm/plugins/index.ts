// Editor plugins that need no DOM (ARCHITECTURE §6.2: no plugin changes the document without a
// user action).

import { history } from "prosemirror-history";
import { Plugin } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { schema } from "../schema.ts";

const link = schema.marks.link;

/** The destination an autolink has when its text is `text`. */
function autolinkHref(text: string, form: string, old: string): string {
  if (old.startsWith("mailto:") || (form === "bare" && text.includes("@") && !text.includes("://"))) return `mailto:${text}`;
  return form === "bare" && text.startsWith("www.") ? `http://${text}` : text;
}

/**
 * The text of an autolink (`<…>` or bare) is also its destination (§6.3): when a transaction changes
 * that text, the link's `href` follows, so the autolink keeps its form.
 */
const autolinkSync = new Plugin({
  appendTransaction(transactions, _old, state) {
    if (!transactions.some((tr) => tr.docChanged)) return null;
    const blocks = new Set<number>();
    for (const tr of transactions) {
      tr.mapping.maps.forEach((map, i) => {
        map.forEach((_a, _b, from, to) => {
          const rest = tr.mapping.slice(i + 1);
          blocks.add(state.doc.resolve(Math.min(rest.map(from, -1), state.doc.content.size)).start());
          blocks.add(state.doc.resolve(Math.min(rest.map(to, 1), state.doc.content.size)).start());
        });
      });
    }
    const tr = state.tr;
    for (const start of blocks) {
      const block: PMNode = state.doc.resolve(start).parent;
      if (!block.inlineContent) continue;
      // Runs of text under one autolink mark.
      let run: { from: number; text: string; mark: ReturnType<typeof link.create> } | null = null;
      const flush = (end: number) => {
        if (run) {
          const href = autolinkHref(run.text, run.mark.attrs.form, run.mark.attrs.href);
          if (href !== run.mark.attrs.href) tr.addMark(run.from, end, link.create({ ...run.mark.attrs, href }));
        }
        run = null;
      };
      block.forEach((child, offset) => {
        const mark = child.marks.find((m) => m.type === link && (m.attrs.form === "autolink" || m.attrs.form === "bare"));
        if (run && (!mark || !mark.eq(run.mark))) flush(start + offset);
        if (mark && child.isText) run = run ? { ...run, text: run.text + child.text } : { from: start + offset, text: child.text ?? "", mark };
      });
      flush(start + block.content.size);
    }
    return tr.docChanged ? tr : null;
  },
});

/** The plugins of the formatted view's state. */
export function editorPlugins(): Plugin[] {
  return [history(), autolinkSync];
}
