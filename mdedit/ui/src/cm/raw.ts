// CodeMirror raw view state (ARCHITECTURE §6.9): its own history, the eolMarks field.
// Each command is one transaction closed as its own history event (§5.4).
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { history, isolateHistory } from "@codemirror/commands";
import { eolExtension, eolState, setEol, type Eol, type Exceptions } from "./eol.ts";

export function createRaw(text: string, dominant: Eol, exceptions: Exceptions): EditorState {
  return EditorState.create({ doc: text, extensions: [history(), eolExtension(dominant, exceptions)] });
}

/** One undoable command. */
export function command(spec: TransactionSpec): TransactionSpec {
  return { ...spec, annotations: isolateHistory.of("full") };
}

/** Replacement of the changed middle of the document (formatted → raw handover, §5.1). */
export function syncTo(state: EditorState, text: string, dominant: Eol, exceptions: Exceptions, forced: boolean): TransactionSpec {
  const old = state.doc.toString();
  let a = 0;
  while (a < old.length && a < text.length && old[a] === text[a]) a++;
  let b = 0;
  while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
  const changes = old === text ? [] : [{ from: a, to: old.length - b, insert: text.slice(a, text.length - b) }];
  const after = EditorState.create({ doc: text });
  return command({ changes, effects: setEol.of(eolState(after, dominant, exceptions, forced)) });
}

/** The changes of a search and replace over the source (raw_replace, find_replace). */
export function replaceIn(text: string, re: RegExp, replacement: (m: RegExpExecArray) => string, all: boolean, occurrence = 1) {
  const changes: { from: number; to: number; insert: string }[] = [];
  let n = 0;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0] === "") {
      re.lastIndex++;
      continue;
    }
    n++;
    if (all || n === occurrence) changes.push({ from: m.index, to: m.index + m[0].length, insert: replacement(m) });
    if (!all && n >= occurrence) break;
  }
  return changes;
}
