// Delta (ARCHITECTURE §4.4 step 1): the document with every pristine subtree cut off as `$keep`.

import type { Node as PMNode } from "prosemirror-model";
import type { Baseline } from "./baseline.ts";

export type Delta =
  | { type: "$keep"; sid: number }
  | { type: string; attrs?: object; marks?: object[]; text?: string; content?: Delta[] };

export function toDelta(n: PMNode, baseline: Baseline): Delta {
  if (n.isText) return n.toJSON();
  if (baseline.isPristine(n)) return { type: "$keep", sid: n.attrs.sid };
  const content: Delta[] = [];
  n.forEach((child) => content.push(toDelta(child, baseline)));
  return { type: n.type.name, attrs: n.attrs, marks: n.marks.map((m) => m.toJSON()), content };
}
