// Raw view (ARCHITECTURE §5.1, §6.9): the CodeMirror state and its commands. The document is the
// exact source with every line break as "\n"; the real endings are in `eol.ts`.
//
// Commands follow CodeMirror's shape, `(target) => boolean` with `target = {state, dispatch}`, so
// they run in an `EditorView` and, without a DOM, on a bare state (tests, the contract runner).
// Every command is one transaction and its own history event (§5.4).

import { history, isolateHistory } from "@codemirror/commands";
import { EditorState, Text } from "@codemirror/state";
import type { Extension, TransactionSpec, Transaction } from "@codemirror/state";
import { eolExtension, eolField, exceptionsOf, marksFor, setEol } from "./eol.ts";
import type { Eol, EolExceptions, EolState } from "./eol.ts";
import { wellFormed } from "../pm/attrs.ts";

export type RawTarget = { state: EditorState; dispatch: (tr: Transaction) => void };
export type RawCommand = (target: RawTarget) => boolean;

/** The extensions of the raw view that do not need a DOM. */
export const rawExtensions: Extension = [history(), eolExtension];

/**
 * A raw-view state for a text (lines joined by "\n") and its line endings. `extra` gives the
 * extensions of an `EditorView` (keymap, language, theme); without a DOM there are none.
 */
export function createRawState(text: string, dominant: Eol, exceptions: EolExceptions, extra?: (doc: Text) => Extension): EditorState {
  const doc = Text.of(text.split("\n"));
  return EditorState.create({ doc, extensions: [extra?.(doc) ?? [], rawExtensions, eolField.init(() => ({ dominant, marks: marksFor(doc, exceptions) }))] });
}

/** What Rust needs to rebuild the text: the lines, the dominant ending and the exceptions (§3.1). Half a surrogate pair goes as U+FFFD: Rust would refuse the whole text (BUG-012). */
export function rawSnapshot(state: EditorState): { text: string; dominant: Eol; exceptions: EolExceptions } {
  return { text: wellFormed(state.doc.toString()), dominant: state.field(eolField).dominant, exceptions: exceptionsOf(state) };
}

function command(spec: (state: EditorState) => TransactionSpec | null): RawCommand {
  return ({ state, dispatch }) => {
    const s = spec(state);
    if (!s) return false;
    dispatch(state.update({ ...s, annotations: isolateHistory.of("full") }));
    return true;
  };
}

/** Replaces the n-th occurrence of `find` (a line break in it matches any ending) by `replacement`. */
export function replaceText(find: string, replacement: string, occurrence = 1): RawCommand {
  return command((state) => {
    const text = state.doc.toString();
    let from = -1;
    for (let n = 0; n < occurrence; n++) {
      from = text.indexOf(find, from + 1);
      if (from < 0) return null;
    }
    return { changes: { from, to: from + find.length, insert: replacement } };
  });
}

export type RawFindOptions = { find: string; with: string; matchCase?: boolean; wholeWord?: boolean; all?: boolean; regex?: boolean; from?: number };

const WORD = /[\p{L}\p{N}_]/u;

/** A match in the source: its range and the text that replaces it (`$1`… filled in with `regex`). */
export type RawMatch = [number, number, string];

/**
 * The replacement of a regular-expression match, expanded as `String.prototype.replace` does — `$1`
 * … `$99`, `$<name>`, `$&`, `` $` `` and `$'` (against the whole text), `$$` — from the match itself, so
 * lookarounds and anchors keep the meaning they had when the match was found (review F5).
 */
export function expandReplacement(template: string, m: RegExpMatchArray, text: string): string {
  const from = m.index ?? 0;
  return template.replace(/\$(\$|&|`|'|<([^>]*)>|(\d{1,2}))/g, (all: string, what: string, name: string | undefined, digits: string | undefined) => {
    if (what === "$") return "$";
    if (what === "&") return m[0];
    if (what === "`") return text.slice(0, from);
    if (what === "'") return text.slice(from + m[0].length);
    if (name !== undefined) return m.groups && name in m.groups ? (m.groups[name] ?? "") : all;
    if (digits !== undefined) {
      // "$12" is group 12 if there is one, else group 1 followed by "2" (as in JavaScript).
      const n = Number(digits);
      if (n >= 1 && n < m.length) return m[n] ?? "";
      const one = Number(digits[0]);
      if (digits.length === 2 && one >= 1 && one < m.length) return (m[one] ?? "") + digits[1];
    }
    return all;
  });
}

/**
 * Edit > Find in raw view (CMD-9), over the source; null when the regular expression is invalid. With
 * `regex`, `^` and `$` match at every line, as in CodeMirror's search and VS Code (the `m` flag).
 */
export function rawMatches(text: string, o: Omit<RawFindOptions, "all" | "from">): RawMatch[] | null {
  if (!o.find) return [];
  const escaped = o.regex ? o.find : o.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let re: RegExp;
  try {
    re = new RegExp(escaped, `g${o.matchCase ? "" : "i"}${o.regex ? "m" : ""}u`);
  } catch {
    return null;
  }
  const out: RawMatch[] = [];
  for (const m of text.matchAll(re)) {
    const [from, to] = [m.index, m.index + m[0].length];
    if (from === to) continue;
    const before = from > 0 ? [...text.slice(Math.max(0, from - 2), from)].pop() ?? "" : "";
    const after = [...text.slice(to, to + 2)][0] ?? "";
    if (o.wholeWord && (WORD.test(before) || WORD.test(after))) continue;
    out.push([from, to, o.regex ? expandReplacement(o.with, m, text) : o.with]);
  }
  return out;
}

/**
 * The change of one replacement, reduced to the characters that differ: a line break the replacement
 * puts back where it was (`(a\n)b` → `$1B`) is not replaced, so it keeps its own line ending (review F5).
 */
function minimalChange(text: string, from: number, to: number, insert: string): { from: number; to: number; insert: string } {
  const old = text.slice(from, to);
  let p = 0;
  while (p < old.length && p < insert.length && old[p] === insert[p]) p++;
  let q = 0;
  while (q < old.length - p && q < insert.length - p && old[old.length - 1 - q] === insert[insert.length - 1 - q]) q++;
  return { from: from + p, to: to - q, insert: insert.slice(p, insert.length - q) };
}

/** Edit > Replace in raw view, over the source. With `regex`, `$1`… in the replacement are groups.
 *  `all: false` replaces the first match (at or after `from`, wrapping round, when given). */
export function findReplace(o: RawFindOptions): RawCommand {
  return command((state) => {
    const text = state.doc.toString();
    const found = rawMatches(text, o);
    if (!found || found.length === 0) return null;
    const targets = o.all === false ? [o.from === undefined ? found[0] : found.find(([a]) => a >= o.from!) ?? found[0]] : found;
    const changes = targets.map(([from, to, insert]) => minimalChange(text, from, to, insert)).filter((c) => c.from !== c.to || c.insert !== "");
    return changes.length > 0 ? { changes } : null;
  });
}

/** "Convert line endings": every ending becomes `to`, which is also the ending of new lines. */
export function convertEol(to: Eol): RawCommand {
  return command((state) => {
    const now = state.field(eolField);
    return now.dominant === to && exceptionsOf(state).length === 0 ? null : { effects: setEol.of({ dominant: to, marks: [] }) };
  });
}

/** One transaction that makes the document `text` with these line endings (handover from formatted view, §5.1 step 4). */
export function syncTo(state: EditorState, text: string, eol: EolState): Transaction {
  const old = state.doc.toString();
  let prefix = 0;
  const max = Math.min(old.length, text.length);
  while (prefix < max && old.charCodeAt(prefix) === text.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (suffix < max - prefix && old.charCodeAt(old.length - 1 - suffix) === text.charCodeAt(text.length - 1 - suffix)) suffix++;
  return state.update({
    changes: { from: prefix, to: old.length - suffix, insert: text.slice(prefix, text.length - suffix) },
    effects: setEol.of(eol),
    annotations: isolateHistory.of("full"),
  });
}

export { marksFor, setEol, eolField };
