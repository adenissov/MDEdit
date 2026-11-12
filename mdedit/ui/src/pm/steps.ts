// BatchAttrStep (ARCHITECTURE §5.4): gives many blocks a new sid in one step.
//
// Its position map is empty, so older history entries are not disturbed; undoing it brings the old
// sids back, and with them the blocks' pristine status against the older generation. A position
// that no longer holds a sid-bearing block is skipped, so the step cannot fail or damage content.
// Position -1 names the document node itself.

import { Fragment } from "prosemirror-model";
import type { Node as PMNode, Schema } from "prosemirror-model";
import { Step, StepMap, StepResult } from "prosemirror-transform";
import type { Mappable } from "prosemirror-transform";

export type SidEntry = { pos: number; sid: number | null };

const DOC = -1;

function hasSid(n: PMNode): boolean {
  return n.type.spec.attrs !== undefined && "sid" in n.type.spec.attrs;
}

export class BatchAttrStep extends Step {
  readonly entries: SidEntry[];

  constructor(entries: SidEntry[]) {
    super();
    this.entries = entries;
  }

  apply(doc: PMNode): StepResult {
    const wanted = new Map(this.entries.map((e) => [e.pos, e.sid]));
    // One rebuild pass: only the spine above a changed block is copied.
    const rebuild = (node: PMNode, start: number): PMNode => {
      let changed = false;
      const kids: PMNode[] = [];
      let pos = start;
      node.forEach((child) => {
        let next = child.isLeaf || child.isTextblock ? child : rebuild(child, pos + 1);
        if (wanted.has(pos) && hasSid(next) && next.attrs.sid !== wanted.get(pos)) {
          next = next.type.create({ ...next.attrs, sid: wanted.get(pos) }, next.content, next.marks);
        }
        changed ||= next !== child;
        kids.push(next);
        pos += child.nodeSize;
      });
      return changed ? node.copy(Fragment.from(kids)) : node;
    };
    let result = rebuild(doc, 0);
    if (wanted.has(DOC) && result.attrs.sid !== wanted.get(DOC)) {
      result = result.type.create({ ...result.attrs, sid: wanted.get(DOC) }, result.content, result.marks);
    }
    return StepResult.ok(result);
  }

  invert(doc: PMNode): BatchAttrStep {
    // One walk over the document (looking every position up on its own is quadratic in the block count).
    const now = new Map(sidNodes(doc).map((n) => [n.pos, n.node.attrs.sid as number | null]));
    return new BatchAttrStep(this.entries.map((e) => ({ pos: e.pos, sid: now.get(e.pos) ?? null })));
  }

  map(mapping: Mappable): BatchAttrStep {
    const entries: SidEntry[] = [];
    for (const e of this.entries) {
      if (e.pos === DOC) entries.push(e);
      else {
        const r = mapping.mapResult(e.pos, 1);
        if (!r.deletedAfter) entries.push({ pos: r.pos, sid: e.sid });
      }
    }
    return new BatchAttrStep(entries);
  }

  getMap(): StepMap {
    return StepMap.empty;
  }

  toJSON(): object {
    return { stepType: "batchAttr", entries: this.entries };
  }

  static fromJSON(_schema: Schema, json: { entries: SidEntry[] }): BatchAttrStep {
    return new BatchAttrStep(json.entries);
  }
}

Step.jsonID("batchAttr", BatchAttrStep);

/** The sid-bearing nodes of a document with their positions, in document order (the document first). */
export function sidNodes(doc: PMNode): { pos: number; node: PMNode }[] {
  const out = [{ pos: DOC, node: doc }];
  doc.descendants((node, pos) => {
    if (hasSid(node)) out.push({ pos, node });
    return !node.isTextblock;
  });
  return out;
}
