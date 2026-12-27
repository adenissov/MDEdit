// Delta (ARCHITECTURE §4.4 step 1): the document with every pristine subtree cut off as `$keep`.

import type { Mark, Node as PMNode } from "prosemirror-model";
import { wellFormed } from "./attrs.ts";
import type { Baseline } from "./baseline.ts";

export type Delta =
  | { type: "$keep"; sid: number }
  | { type: string; attrs?: object; marks?: object[]; text?: string; content?: Delta[] };

/**
 * The attributes as JSON. A string with half a surrogate pair would make Rust refuse the whole
 * document (BUG-012); no file can hold one, so it goes as U+FFFD, as encoders write it.
 */
function attrsOut(attrs: Record<string, unknown>): Record<string, unknown> {
  let out = attrs;
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v !== "string") continue;
    const clean = wellFormed(v);
    if (clean !== v) out = { ...out, [k]: clean };
  }
  return out;
}

const markOut = (m: Mark): object => ({ ...m.toJSON(), ...(Object.keys(m.attrs).length ? { attrs: attrsOut(m.attrs) } : {}) });

export function toDelta(n: PMNode, baseline: Baseline): Delta {
  if (n.isText) return { ...n.toJSON(), text: wellFormed(n.text!), ...(n.marks.length ? { marks: n.marks.map(markOut) } : {}) };
  if (baseline.isPristine(n)) return { type: "$keep", sid: n.attrs.sid };
  const content: Delta[] = [];
  n.forEach((child) => content.push(toDelta(child, baseline)));
  return { type: n.type.name, attrs: attrsOut(n.attrs), marks: n.marks.map(markOut), content };
}
