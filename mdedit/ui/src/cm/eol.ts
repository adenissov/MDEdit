// eolMarks (ARCHITECTURE §4.9): CodeMirror stores lines, not separators. This field
// holds the dominant ending and a point marker at the end of every line whose ending
// differs from it; text is assembled line by line from the two. Undo restores the
// whole field (invertedEffects), so a raw edit undone gives back the exact endings.
import { RangeSet, RangeValue, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { invertedEffects } from "@codemirror/commands";

export type Eol = "LF" | "CRLF" | "CR";
export type Exceptions = [number, Eol][];

class EolMark extends RangeValue {
  kind: Eol;
  constructor(kind: Eol) {
    super();
    this.kind = kind;
    this.startSide = 1;
    this.endSide = 1;
    this.point = true;
  }
  eq(other: RangeValue): boolean {
    return other instanceof EolMark && other.kind === this.kind;
  }
}

export interface EolState {
  dominant: Eol;
  /** Set by "Convert line endings": every ending is `dominant`. */
  forced: boolean;
  marks: RangeSet<EolMark>;
}

export const setEol = StateEffect.define<EolState>({ map: (v, m) => ({ ...v, marks: v.marks.map(m) }) });

export const eolField = StateField.define<EolState>({
  create: () => ({ dominant: "CRLF", forced: false, marks: RangeSet.empty }),
  update(v, tr) {
    let next = tr.docChanged ? { ...v, marks: v.marks.map(tr.changes) } : v;
    for (const e of tr.effects) if (e.is(setEol)) next = e.value;
    return next;
  },
});

const eolHistory = invertedEffects.of((tr) =>
  tr.docChanged || tr.effects.some((e) => e.is(setEol)) ? [setEol.of(tr.startState.field(eolField))] : [],
);

/** The field, initialised for a new state, and its undo support. */
export function eolExtension(dominant: Eol, exceptions: Exceptions): Extension {
  return [eolField.init((s) => eolState(s, dominant, exceptions)), eolHistory];
}

/** The field value for a text whose lines are '\n'-joined in `doc`. */
export function eolState(state: EditorState, dominant: Eol, exceptions: Exceptions, forced = false): EolState {
  const doc = state.doc;
  const ranges = exceptions.filter(([l]) => l + 1 < doc.lines + 1).map(([l, k]) => new EolMark(k).range(doc.line(l + 1).to));
  return { dominant, forced, marks: RangeSet.of(ranges, true) };
}

/** Lines (0-based) whose ending is not the dominant one. */
export function exceptionsOf(state: EditorState): Exceptions {
  const { marks } = state.field(eolField);
  const doc = state.doc;
  const out: Exceptions = [];
  const seen = new Set<number>();
  marks.between(0, doc.length, (from, _to, v) => {
    const line = doc.lineAt(from);
    if (from === line.to && line.number < doc.lines && !seen.has(line.number)) {
      seen.add(line.number);
      out.push([line.number - 1, v.kind]);
    }
  });
  return out;
}
