// Formatting commands of the raw view (ARCHITECTURE §6.6, §11.2): in raw view the toolbar and the
// Format menu stay enabled and wrap or unwrap the selection with the Markdown syntax, as GitHub's
// editor does: `**` for bold, a line prefix for a heading, a quote or a list. Each command is one
// transaction and one history event, and needs no DOM (the tests run it on a bare state).
//
// Review F2 and F6 (milestone 6): what a command writes must mean what the button says and must not
// change the meaning of the lines around it — a block that is inserted or turned into a quote or a
// list stands apart from the paragraph next to it (a blank line between, as GitHub's toolbar does),
// a heading prefix goes after a list or quote marker, the selection is trimmed before it is wrapped,
// a marker counts only as an exact run (`_` next to `__` is not italic), link text and addresses are
// escaped, a fence is longer than any fence inside it, and emphasis follows the document's style.

import { isolateHistory } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import type { ChangeSpec, EditorState, SelectionRange, Text, TransactionSpec } from "@codemirror/state";
import type { RawCommand } from "./raw.ts";

function apply(state: EditorState, dispatch: Parameters<RawCommand>[0]["dispatch"], spec: { changes: ChangeSpec; selection?: TransactionSpec["selection"] }): boolean {
  dispatch(state.update({ ...spec, annotations: isolateHistory.of("full"), scrollIntoView: true, userEvent: "input.format" }));
  return true;
}

// ---- inline markers ---------------------------------------------------------------------------

/** The selection without the white space (and line breaks) at its ends: GitHub's toolbar trims too. */
function trimmed(doc: Text, r: SelectionRange): { from: number; to: number } {
  let { from, to } = r;
  while (from < to && /\s/.test(doc.sliceString(from, from + 1))) from++;
  while (to > from && /\s/.test(doc.sliceString(to - 1, to))) to--;
  return { from, to };
}

/** A marker made of one repeated character (`**`, `_`, `~~`, a backtick): it counts only as an exact run. */
const runChar = (m: string) => (m.length > 0 && [...m].every((c) => c === m[0]) ? m[0] : null);

/**
 * Bold, italic, strikethrough, inline code, underline (`<ins>` … `</ins>`), subscript and
 * superscript: wraps the selection (trimmed), or unwraps it when it already sits between exactly these
 * markers (inside or just outside the selection). An empty selection gets the pair with the caret
 * between them.
 */
export function rawWrap(open: string, close = open): RawCommand {
  return ({ state, dispatch }) => {
    const doc = state.doc;
    const { from, to } = trimmed(doc, state.selection.main);
    const text = doc.sliceString(from, to);
    const ch = runChar(open);
    const at = (pos: number) => (pos >= 0 && pos < doc.length ? doc.sliceString(pos, pos + 1) : "");
    // Already wrapped, markers inside the selection (and not part of a longer run).
    const inside =
      text.length > open.length + close.length &&
      text.startsWith(open) &&
      text.endsWith(close) &&
      (!ch || (text[open.length] !== ch && text[text.length - close.length - 1] !== ch && at(from - 1) !== ch && at(to) !== ch));
    if (inside) {
      return apply(state, dispatch, {
        changes: [{ from, to: from + open.length }, { from: to - close.length, to }],
        selection: EditorSelection.single(from, to - open.length - close.length),
      });
    }
    // Already wrapped, markers just outside it.
    const outside =
      from >= open.length &&
      doc.sliceString(from - open.length, from) === open &&
      doc.sliceString(to, to + close.length) === close &&
      (!ch || (at(from - open.length - 1) !== ch && at(to + close.length) !== ch && at(from) !== ch && at(to - 1) !== ch));
    if (outside) {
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

/**
 * The emphasis characters the document already uses (F-6, B10): italic `*` and bold `**` (CMD-1)
 * unless the document writes its emphasis with `_` / `__`.
 */
export function emphasisStyle(doc: Text): { italic: string; bold: string } {
  const text = doc.sliceString(0, Math.min(doc.length, 200_000));
  const count = (re: RegExp) => text.match(re)?.length ?? 0;
  const underBold = count(/(^|[^\w_])__[^_\s](?:[^_]*[^_\s])?__(?![\w_])/g);
  const starBold = count(/(^|[^*])\*\*[^*\s](?:[^*]*[^*\s])?\*\*(?!\*)/g);
  const underItalic = count(/(^|[^\w_])_[^_\s](?:[^_]*[^_\s])?_(?![\w_])/g);
  const starItalic = count(/(^|[^*\w])\*[^*\s](?:[^*]*[^*\s])?\*(?![*\w])/g);
  return { italic: underItalic > starItalic ? "_" : "*", bold: underBold > starBold ? "__" : "**" };
}

/** Bold and italic in the document's style. */
export function rawEmphasis(kind: "bold" | "italic"): RawCommand {
  return (target) => rawWrap(emphasisStyle(target.state.doc)[kind])(target);
}

// ---- lines ------------------------------------------------------------------------------------

/** The lines the selection touches (a selection ending at the start of a line leaves that line out). */
function lines(state: EditorState, range: SelectionRange): { n: number; from: number; to: number; text: string }[] {
  const doc = state.doc;
  const first = doc.lineAt(range.from).number;
  let last = doc.lineAt(range.to).number;
  if (last > first && doc.line(last).from === range.to) last--;
  const out = [];
  for (let n = first; n <= last; n++) {
    const l = doc.line(n);
    out.push({ n, from: l.from, to: l.to, text: l.text });
  }
  return out;
}

const blank = (s: string | undefined) => s === undefined || s.trim() === "";
const lineText = (doc: Text, n: number) => (n >= 1 && n <= doc.lines ? doc.line(n).text : undefined);

/** The quote and list markers at the start of a line (container prefixes), with their indentation. */
const CONTAINER = /^(?: {0,3}>[ ]?| *(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)*/;
const HEADING = /^#{1,6}(?:[ \t]+|$)/;
const QUOTE = /^ {0,3}>[ ]?/;
const LIST = /^( *)(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;

type LineKind = "paragraph" | "heading" | "quote" | "bullet" | "ordered" | "task";

function listKind(text: string): "bullet" | "ordered" | "task" | null {
  const m = text.match(LIST);
  if (!m) return null;
  return /\[[ xX]\]/.test(m[0]) ? "task" : /^\s*\d/.test(m[0]) ? "ordered" : "bullet";
}

/** The line already has this kind's prefix (a heading after its container markers). */
function has(kind: LineKind, level: number, text: string): RegExpMatchArray | null {
  if (kind === "heading") {
    const rest = text.slice((text.match(CONTAINER)?.[0] ?? "").length);
    const m = rest.match(HEADING);
    return m && m[0].trim().length === level ? m : null;
  }
  if (kind === "quote") return text.match(QUOTE);
  return listKind(text) === kind ? text.match(LIST) : null;
}

/**
 * Paragraph styles and lists by line prefix: Normal (removes a heading prefix), Heading 1–6 (`# ` …,
 * after any list or quote marker), Quote (`> `), Bullet (`- `), Numbered (`1. ` …), Task (`- [ ] `).
 * When every selected line already has the prefix, it is removed (a toggle, as on GitHub); a list
 * prefix of another kind is replaced. A quote or list that starts or ends next to a paragraph line
 * gets a blank line between (the paragraph would otherwise run into it), and a line that leaves a
 * quote or list next to one gets one too (it would otherwise continue it).
 */
export function rawLinePrefix(kind: LineKind, level = 1): RawCommand {
  return ({ state, dispatch }) => {
    const doc = state.doc;
    const ls = lines(state, state.selection.main);
    const removing = kind !== "paragraph" && ls.every((l) => has(kind, level, l.text));
    const changes: ChangeSpec[] = [];
    ls.forEach((l, i) => {
      if (kind === "heading" || kind === "paragraph") {
        const container = l.text.match(CONTAINER)?.[0] ?? "";
        const start = l.from + container.length;
        const m = l.text.slice(container.length).match(HEADING);
        if (removing || kind === "paragraph") {
          if (m) changes.push({ from: start, to: start + m[0].length });
        } else changes.push({ from: start, to: start + (m?.[0].length ?? 0), insert: "#".repeat(level) + " " });
        return;
      }
      if (removing) {
        const m = has(kind, level, l.text)!;
        // A nested list item keeps its indentation.
        const indent = kind === "quote" ? 0 : (m[1]?.length ?? 0);
        changes.push({ from: l.from + indent, to: l.from + m[0].length });
      } else if (kind === "quote") {
        changes.push({ from: l.from, insert: "> " });
      } else {
        const m = l.text.match(LIST);
        const indent = m?.[1] ?? "";
        const prefix = kind === "bullet" ? "- " : kind === "ordered" ? `${i + 1}. ` : "- [ ] ";
        changes.push({ from: l.from, to: l.from + (m?.[0].length ?? 0), insert: indent + prefix });
      }
    });
    if (changes.length === 0) return false;
    // The neighbours (review F2).
    const first = ls[0];
    const last = ls[ls.length - 1];
    const before = lineText(doc, first.n - 1);
    const after = lineText(doc, last.n + 1);
    const containerKind = (t: string | undefined) => (t === undefined ? null : QUOTE.test(t) ? "quote" : listKind(t));
    if (kind === "quote" || kind === "bullet" || kind === "ordered" || kind === "task") {
      if (!removing) {
        if (!blank(before) && containerKind(before) !== kind) changes.unshift({ from: first.from, insert: "\n" });
        if (!blank(after) && containerKind(after) !== kind) changes.push({ from: last.to, insert: "\n" });
      } else {
        // The lines become paragraph text: they must not continue the quote or list above, and the
        // line below must not continue them.
        if (!blank(before) && containerKind(before)) changes.unshift({ from: first.from, insert: "\n" });
        if (!blank(after) && !containerKind(after) && !HEADING.test(after ?? "")) changes.push({ from: last.to, insert: "\n" });
      }
    }
    // Plain paragraph text above a `---` or `===` line would become a setext heading.
    if ((kind === "paragraph" || removing) && after !== undefined && SETEXT.test(after)) changes.push({ from: last.to, insert: "\n" });
    return apply(state, dispatch, { changes });
  };
}

/** Code block style: fences around the selected lines, longer than any fence inside them. */
export const rawCodeBlock: RawCommand = ({ state, dispatch }) => {
  const ls = lines(state, state.selection.main);
  const longest = Math.max(0, ...ls.map((l) => (l.text.match(/^ {0,3}(`{3,})/)?.[1].length ?? 0)));
  const fence = "`".repeat(Math.max(3, longest + 1));
  const first = ls[0];
  const last = ls[ls.length - 1];
  const doc = state.doc;
  const changes: ChangeSpec[] = [{ from: first.from, insert: `${fence}\n` }, { from: last.to, insert: `\n${fence}` }];
  // Separate it from a list or quote around it, which would otherwise take the fence in.
  const before = lineText(doc, first.n - 1);
  const after = lineText(doc, last.n + 1);
  if (!blank(before) && (QUOTE.test(before!) || LIST.test(before!))) changes.unshift({ from: first.from, insert: "\n" });
  if (!blank(after)) changes.push({ from: last.to, insert: "\n" });
  return apply(state, dispatch, { changes });
};

/** Link text escaped (`\`, `[`, `]`); an address with spaces, parentheses or angle brackets in `<…>`. */
export function linkMarkdown(text: string, href: string): string {
  const t = text.replace(/[\\[\]]/g, (c) => `\\${c}`);
  const h = /[\s()<>]/.test(href) || href === "" ? `<${href.replace(/[<>\n\r]/g, (c) => encodeURIComponent(c))}>` : href;
  return `[${t}](${h})`;
}

/** Insert > Link: `[text](url)` over the selection (the selection is the text). */
export function rawLink(text: string, href: string): RawCommand {
  return ({ state, dispatch }) => {
    const { from, to } = state.selection.main;
    const insert = linkMarkdown(text, href);
    return apply(state, dispatch, { changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length) });
  };
}

/**
 * Inserts a block of whole lines (Horizontal Rule `---`, an alert) at the caret's line: on the line
 * itself when it is blank, else after it; with a blank line before it unless the line above is blank
 * (or it is the first line), and one after it unless the line below is blank (or it is the last),
 * so the block stands alone and its neighbours keep their meaning (review F2: `---` right under a
 * paragraph line would make that line a heading).
 */
export function rawInsertLines(block: string): RawCommand {
  return ({ state, dispatch }) => {
    const doc = state.doc;
    const line = doc.lineAt(state.selection.main.head);
    const onBlank = blank(line.text);
    const above = onBlank ? lineText(doc, line.number - 1) : line.text;
    const below = lineText(doc, line.number + 1);
    const at = onBlank ? line.from : line.to;
    const to = onBlank ? line.to : line.to;
    const lead = onBlank ? (above === undefined || blank(above) ? "" : "\n") : "\n\n";
    const trail = below === undefined ? "" : blank(below) ? "" : "\n";
    const insert = lead + block + trail;
    return apply(state, dispatch, { changes: { from: at, to, insert }, selection: EditorSelection.cursor(at + lead.length + block.length) });
  };
}

/**
 * Insert > Front Matter in raw view (CMD-23): `---` / `title: ` / `---` on the first lines (B14:
 * front matter starts at the first line), the caret after `title: `. A document that has front matter
 * gets the caret on its first line instead.
 */
export const rawFrontMatter: RawCommand = ({ state, dispatch }) => {
  const doc = state.doc;
  if (doc.line(1).text === "---" && doc.lines > 1) {
    for (let n = 2; n <= doc.lines; n++) {
      if (doc.line(n).text === "---" || doc.line(n).text === "...") return (dispatch(state.update({ selection: EditorSelection.cursor(doc.line(2).from), scrollIntoView: true })), true);
    }
  }
  const empty = doc.length === 0;
  const head = "---\ntitle: ";
  const insert = `${head}\n---${empty ? "\n" : blank(doc.line(1).text) ? "\n" : "\n\n"}`;
  return apply(state, dispatch, { changes: { from: 0, insert }, selection: EditorSelection.cursor(head.length) });
};

/**
 * Format > Indent / Outdent in raw view: a list item moves one level in or out (by the width of the
 * marker of the item it nests under); other lines are left alone, as in the formatted view (§6.6:
 * Markdown has no paragraph indentation; four spaces would make a code block).
 */
export function rawIndent(dir: 1 | -1): RawCommand {
  return ({ state, dispatch }) => {
    const doc = state.doc;
    const ls = lines(state, state.selection.main).filter((l) => LIST.test(l.text));
    if (ls.length === 0) return false;
    const changes: ChangeSpec[] = [];
    for (const l of ls) {
      const indent = l.text.match(LIST)![1].length;
      // The marker width of the nearest item above with less indentation (the parent), or of an
      // item above at the same indentation (the would-be parent when indenting).
      let width = 2;
      for (let n = l.n - 1; n >= 1 && n >= l.n - 200; n--) {
        const t = doc.line(n).text;
        const m = t.match(LIST);
        if (!m) {
          if (blank(t)) continue;
          if (/^\s/.test(t)) continue;
          break;
        }
        const ind = m[1].length;
        if ((dir > 0 && ind === indent) || (dir < 0 && ind < indent)) {
          width = m[0].length - ind - (m[0].match(/\[[ xX]\][ \t]+$/)?.[0].length ?? 0);
          break;
        }
      }
      if (dir > 0) changes.push({ from: l.from, insert: " ".repeat(width) });
      else if (indent > 0) changes.push({ from: l.from, to: l.from + Math.min(indent, width) });
    }
    if (changes.length === 0) return false;
    return apply(state, dispatch, { changes });
  };
}
