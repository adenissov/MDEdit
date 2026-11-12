// Line endings in raw view (ARCHITECTURE §4.9). CodeMirror stores lines, not separators, so the
// endings live beside the text: the dominant ending, plus one mark at the end of every line whose
// ending is another one. A line with a mark keeps that ending; every other line break, including
// every typed one, is the dominant ending (contract B7).
//
// A change removes the marks of the line breaks it deletes and moves the others with the text. So
// that Undo restores the bytes exactly, the removed marks are stored with the inverted change
// (`invertedEffects`), as is the state before "Convert line endings" and before a view handover.

import { invertedEffects } from "@codemirror/commands";
import { StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension, Text } from "@codemirror/state";

export type Eol = "LF" | "CRLF" | "CR";
export type EolMark = { pos: number; eol: Eol };
export type EolState = { dominant: Eol; marks: readonly EolMark[] };
/** (zero-based line, ending) for every line whose ending is not the dominant one. */
export type EolExceptions = [number, Eol][];

/** Replaces the whole line-ending state (handover from formatted view, "Convert line endings"). */
export const setEol = StateEffect.define<EolState>();
/** Puts back marks that a change removed (positions in the document after the change). */
const restoreMarks = StateEffect.define<readonly EolMark[]>({
  map: (marks, change) => marks.map((m) => ({ pos: change.mapPos(m.pos, 1), eol: m.eol })),
});

export const eolField = StateField.define<EolState>({
  create: () => ({ dominant: "CRLF", marks: [] }),
  update(value, tr) {
    let next = value;
    if (tr.docChanged && value.marks.length > 0) {
      // A mark stands for the line break that follows it: deleted with that break, moved otherwise.
      const kept: EolMark[] = [];
      for (const m of value.marks) {
        let deleted = false;
        tr.changes.iterChangedRanges((fromA, toA) => {
          deleted ||= fromA <= m.pos && m.pos < toA;
        });
        if (!deleted) kept.push({ pos: tr.changes.mapPos(m.pos, 1), eol: m.eol });
      }
      next = { dominant: value.dominant, marks: kept };
    }
    for (const e of tr.effects) {
      if (e.is(setEol)) next = e.value;
      if (e.is(restoreMarks)) next = { dominant: next.dominant, marks: [...next.marks, ...e.value].sort((a, b) => a.pos - b.pos) };
    }
    return next;
  },
});

const undoable = invertedEffects.of((tr) => {
  const before = tr.startState.field(eolField);
  if (tr.effects.some((e) => e.is(setEol))) return [setEol.of(before)];
  if (!tr.docChanged) return [];
  const removed = before.marks.filter((m) => {
    let deleted = false;
    tr.changes.iterChangedRanges((fromA, toA) => {
      deleted ||= fromA <= m.pos && m.pos < toA;
    });
    return deleted;
  });
  return removed.length > 0 ? [restoreMarks.of(removed)] : [];
});

export const eolExtension: Extension = [eolField, undoable];

/** The marks for a text whose exceptional endings are given by line. */
export function marksFor(doc: Text, exceptions: EolExceptions): EolMark[] {
  return exceptions.filter(([line]) => line + 1 < doc.lines).map(([line, eol]) => ({ pos: doc.line(line + 1).to, eol }));
}

/** The exceptional endings by line: marks that still sit at the end of a line that has a line break. */
export function exceptionsOf(state: EditorState): EolExceptions {
  const { dominant, marks } = state.field(eolField);
  const out: EolExceptions = [];
  for (const m of marks) {
    const line = state.doc.lineAt(m.pos);
    if (m.pos === line.to && line.number < state.doc.lines && m.eol !== dominant) out.push([line.number - 1, m.eol]);
  }
  return out;
}

export function sameEol(a: EolState, b: EolState): boolean {
  return a.dominant === b.dominant && a.marks.length === b.marks.length && a.marks.every((m, i) => m.pos === b.marks[i].pos && m.eol === b.marks[i].eol);
}
