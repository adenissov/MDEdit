// Baseline (ARCHITECTURE §3.3): for every sid, the node as it was parsed (or as it stood after a
// save). A block is pristine when it is that node, or structurally equal to it. The sid is a hint,
// never an identity claim (§3.4): a duplicated, stale or foreign sid can only make a block look
// changed, never unchanged.

import type { Node as PMNode } from "prosemirror-model";

export class Baseline {
  private nodes = new Map<number, PMNode>();

  /** Registers the document and every sid-bearing node below it. */
  register(doc: PMNode): void {
    const add = (n: PMNode) => {
      if (n.attrs.sid != null) this.nodes.set(n.attrs.sid, n);
    };
    add(doc);
    doc.descendants((n) => {
      add(n);
      return !n.isTextblock;
    });
  }

  isPristine(n: PMNode): boolean {
    const b = n.attrs.sid == null ? undefined : this.nodes.get(n.attrs.sid);
    return b !== undefined && (b === n || b.eq(n));
  }

  /** Forgets the generations Rust has evicted: their blocks will be regenerated (§3.4). */
  dropGenerations(gens: number[]): void {
    for (const sid of [...this.nodes.keys()]) {
      if (gens.includes(Math.floor(sid / 2 ** 22))) this.nodes.delete(sid);
    }
  }
}
