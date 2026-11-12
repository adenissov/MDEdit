// Baseline of the loaded document (ARCHITECTURE §3.3): sid -> the node as parsed.
// A block is pristine when it is the same object or structurally equal (Bet 1).
import type { Node as PMNode } from "prosemirror-model";

export class Baseline {
  private nodes = new Map<number, PMNode>();

  /** Registers every sid-bearing node of a parsed document. */
  register(doc: PMNode): void {
    if (doc.attrs.sid != null) this.nodes.set(doc.attrs.sid, doc);
    doc.descendants((n) => {
      if (n.attrs.sid != null) this.nodes.set(n.attrs.sid, n);
      return !n.isTextblock;
    });
  }

  isPristine(n: PMNode): boolean {
    const b = n.attrs.sid == null ? undefined : this.nodes.get(n.attrs.sid);
    return b !== undefined && (b === n || b.eq(n));
  }
}
