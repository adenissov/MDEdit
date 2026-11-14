// Formatting commands of the raw view (ARCHITECTURE §6.6, §11.2): in raw view the toolbar and the
// Format menu stay enabled and wrap or unwrap the selection with the Markdown syntax, as GitHub's
// editor does: `**` for bold, a line prefix for a heading, a quote or a list. Each command is one
// transaction and one history event, and needs no DOM (the contract runner and the tests run it on a
// bare state).

import { isolateHistory } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import type { ChangeSpec, EditorState, SelectionRange, TransactionSpec } from "@codemirror/state";
import type { RawCommand } from "./raw.ts";

function apply(state: EditorState, dispatch: Parameters<RawCommand>[0]["dispatch"], spec: { changes: ChangeSpec; selection?: TransactionSpec["selection"] }): boolean {
  dispatch(state.update({ ...spec, annotations: isolateHistory.of("full"), scrollIntoView: true, userEvent: "input.format" }));
  return true;
}

/**
 * Bold (`**`), italic (`_`), strikethrough (`~~`), inline code (`` ` ``), underline (`<ins>` …
 * `</ins>`), subscript and superscript: wraps the selection, or unwraps it when it already sits
 * between the markers (inside or just outside the selection). An empty selection gets the pair with
 * the caret between them.
 */
export function rawWrap(open: string, close = open): RawCommand {
  return ({ state, dispatch }) => {
    const range = state.selection.main;
    const doc = state.doc;
    const { from, to } = range;
    const text = doc.sliceString(from, to);
    // Already wrapped, markers inside the selection.
    if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
      return apply(state, dispatch, {
        changes: [{ from, to: from + open.length }, { from: to - close.length, to }],
        selection: EditorSelection.single(from, to - open.length - close.length),
      });
    }
    // Already wrapped, markers just outside it.
    if (from >= open.length && doc.sliceString(from - open.length, from) === open && doc.sliceString(to, to + close.length) === close) {
      return apply(state, dispatch, {
        changes: [{ from: from - open.length, to: from }, { from: to, to: to + close.length }],
        selection: EditorSelection.single(from - open.length, to - open.length),
      });
    }
    return apply(state, dispatch, {
      changes: [{ from, insert: open }, { from: to, insert: close }],
      selection: EditorSelection.single(from + open.length, to + open.length),
    });
  };
}

/** The lines the selection touches (a selection ending at the start of a line leaves that line out). */
function lines(state: EditorState, range: SelectionRange): { from: number; text: string }[] {
  const doc = state.doc;
  const first = doc.lineAt(range.from).number;
  let last = doc.lineAt(range.to).number;
  if (last > first && doc.line(last).from === range.to) last--;
  const out = [];
  for (let n = first; n <= last; n++) {
    const l = doc.line(n);
    out.push({ from: l.from, text: l.text });
  }
  return out;
}

const HEADING = /^#{1,6}[ \t]+|^#{1,6}$/;
const QUOTE = /^>[ ]?/;
const LIST = /^(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;

type LineKind = "paragraph" | "heading" | "quote" | "bullet" | "ordered" | "task";

function prefixOf(kind: LineKind, level: number, i: number): string {
  switch (kind) {
    case "heading":
      return "#".repeat(level) + " ";
    case "quote":
      return "> ";
    case "bullet":
      return "- ";
    case "ordered":
      return `${i + 1}. `;
    case "task":
      return "- [ ] ";
    default:
      return "";
  }
}

/** The line already has this kind's prefix. */
function has(kind: LineKind, level: number, text: string): RegExpMatchArray | null {
  if (kind === "heading") {
    const m = text.match(HEADING);
    return m && m[0].trim().length === level ? m : null;
  }
  if (kind === "quote") return text.match(QUOTE);
  const m = text.match(LIST);
  if (!m) return null;
  const task = /\[[ xX]\]/.test(m[0]);
  const ordered = /^\d/.test(m[0]);
  return (kind === "task" && task) || (kind === "ordered" && ordered && !task) || (kind === "bullet" && !ordered && !task) ? m : null;
}

/**
 * Paragraph styles and lists by line prefix: Normal (removes a heading prefix), Heading 1–6 (`# ` …),
 * Quote (`> `), Bullet (`- `), Numbered (`1. ` …), Task (`- [ ] `). When every selected line already
 * has the prefix, it is removed (a toggle, as on GitHub); a heading or list prefix of another kind is
 * replaced.
 */
export function rawLinePrefix(kind: LineKind, level = 1): RawCommand {
  return ({ state, dispatch }) => {
    const ls = lines(state, state.selection.main);
    const all = kind !== "paragraph" && ls.every((l) => has(kind, level, l.text));
    const changes: ChangeSpec[] = [];
    ls.forEach((l, i) => {
      const own = kind === "quote" ? l.text.match(QUOTE) : null;
      const other = kind === "quote" ? null : (l.text.match(HEADING) ?? l.text.match(LIST));
      if (all) {
        const m = has(kind, level, l.text)!;
        changes.push({ from: l.from, to: l.from + m[0].length });
      } else if (kind === "paragraph") {
        const m = l.text.match(HEADING);
        if (m) changes.push({ from: l.from, to: l.from + m[0].length });
      } else if (kind === "quote") {
        if (!own) changes.push({ from: l.from, insert: "> " });
      } else {
        changes.push({ from: l.from, to: l.from + (other?.[0].length ?? 0), insert: prefixOf(kind, level, i) });
      }
    });
    if (changes.length === 0) return false;
    return apply(state, dispatch, { changes });
  };
}

/** Code block style: fences around the selected lines. */
export const rawCodeBlock: RawCommand = ({ state, dispatch }) => {
  const ls = lines(state, state.selection.main);
  const first = ls[0];
  const last = ls[ls.length - 1];
  const end = last.from + last.text.length;
  return apply(state, dispatch, { changes: [{ from: first.from, insert: "```\n" }, { from: end, insert: "\n```" }] });
};

/** Insert > Link: `[text](url)` over the selection (the selection is the text). */
export function rawLink(text: string, href: string): RawCommand {
  return ({ state, dispatch }) => {
    const { from, to } = state.selection.main;
    const insert = `[${text}](${href})`;
    return apply(state, dispatch, { changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length) });
  };
}

/** Inserts whole lines after the caret's line (Horizontal Rule `---`, an alert): a blank line around. */
export function rawInsertLines(block: string): RawCommand {
  return ({ state, dispatch }) => {
    const line = state.doc.lineAt(state.selection.main.head);
    const before = line.text.trim() === "" ? "" : "\n\n";
    const insert = `${before}${block}\n`;
    const caret = line.to + insert.length - 1;
    return apply(state, dispatch, { changes: { from: line.to, insert }, selection: EditorSelection.cursor(caret) });
  };
}
