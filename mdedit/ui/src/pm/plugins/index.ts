// Editor plugins that need no DOM (ARCHITECTURE §6.2: no plugin changes the document without a
// user action).

import { history, isHistoryTransaction } from "prosemirror-history";
import { Plugin } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { schema } from "../schema.ts";

const link = schema.marks.link;

/** The destination an autolink has when its text is `text`. */
function autolinkHref(text: string, form: string): string {
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) return text;
  if (form === "bare" && text.startsWith("www.")) return `http://${text}`;
  return text.includes("@") ? `mailto:${text}` : text;
}

/**
 * The text of an autolink (`<…>` or bare) is also its destination (§6.3): when a transaction changes
 * that text, the link's `href` follows, so the autolink keeps its form.
 */
const autolinkSync = new Plugin({
  appendTransaction(transactions, _old, state) {
    // Undo and redo restore a document; they never trigger the rule again.
    if (!transactions.some((tr) => tr.docChanged) || transactions.some(isHistoryTransaction)) return null;
    // The changed ranges, in the new document.
    const changed: [number, number][] = [];
    transactions.forEach((tr, t) => {
      tr.mapping.maps.forEach((map, i) => {
        const later = (pos: number, side: number) => transactions.slice(t + 1).reduce((p, next) => next.mapping.map(p, side), tr.mapping.slice(i + 1).map(pos, side));
        const add = (from: number, to: number) => changed.push([Math.min(later(from, -1), state.doc.content.size), Math.min(later(to, 1), state.doc.content.size)]);
        map.forEach((_a, _b, from, to) => add(from, to));
        // A mark step moves nothing, but it can cut an autolink's text short.
        const step = tr.steps[i] as { from?: unknown; to?: unknown; mark?: unknown };
        if (step.mark !== undefined && typeof step.from === "number" && typeof step.to === "number") add(step.from, step.to);
      });
    });
    const blocks = new Set(changed.flatMap(([from, to]) => [state.doc.resolve(from).start(), state.doc.resolve(to).start()]));
    const touched = (from: number, to: number) => changed.some(([a, b]) => a <= to && b >= from);
    const tr = state.tr;
    for (const start of blocks) {
      const block: PMNode = state.doc.resolve(start).parent;
      if (!block.inlineContent) continue;
      // Runs of text under one autolink mark.
      let run: { from: number; text: string; mark: ReturnType<typeof link.create> } | null = null;
      const flush = (end: number) => {
        if (run && touched(run.from, end)) {
          const href = autolinkHref(run.text, run.mark.attrs.form);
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
