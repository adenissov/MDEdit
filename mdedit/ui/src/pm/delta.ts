// Delta builder (ARCHITECTURE §4.4 step 1): pristine subtrees are sent as
// `{type: "$keep", attrs: {sid}}`, everything else as ProseMirror JSON.
import type { Node as PMNode } from "prosemirror-model";
import type { Baseline } from "./baseline.ts";

export type Delta = { type: string; attrs?: Record<string, unknown>; marks?: unknown[]; text?: string; content?: Delta[] };

export function toDelta(n: PMNode, baseline: Baseline): Delta {
  if (n.isText) return n.toJSON() as Delta;
  if (baseline.isPristine(n)) return { type: "$keep", attrs: { sid: n.attrs.sid } };
  const d: Delta = { type: n.type.name, attrs: { ...n.attrs } };
  if (n.marks.length) d.marks = n.marks.map((m) => m.toJSON());
  if (n.childCount) {
    const content: Delta[] = [];
    n.forEach((c) => content.push(toDelta(c, baseline)));
    d.content = content;
  }
  return d;
}
