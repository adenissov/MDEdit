// Formatted-view commands (ARCHITECTURE §6.6): the functions the toolbar, the menus, the context
// menus and the keymap call. Each is a ProseMirror command — `(state, dispatch) => boolean` — that
// makes one transaction, so one command is one undo entry (§5.4). None of them writes Markdown:
// they change the document, and Rust serializes it.

import { chainCommands, createParagraphNear, exitCode, joinBackward, joinForward, lift, liftEmptyBlock, newlineInCode, selectNodeBackward, selectNodeForward, splitBlock, toggleMark, wrapIn } from "prosemirror-commands";
import { Fragment } from "prosemirror-model";
import type { Attrs, MarkType, Node as PMNode } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { NodeSelection, Selection, TextSelection } from "prosemirror-state";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { schema, SOURCE_BLOCKS } from "./pm/schema.ts";

const { nodes, marks } = schema;

/** Window title: file name and a dirty marker, or "Untitled". */
export function appTitle(fileName: string | null, dirty = false): string {
  return `${dirty ? "*" : ""}${fileName ?? "Untitled"} - MDEdit`;
}

// ---- typing -----------------------------------------------------------------

/**
 * Types text over the selection, as the input handler does (no input rules). Empty text deletes.
 * Text typed over a selection that lies inside one link stays in that link, also when the
 * selection reaches the link's end (where plain typing would not extend it).
 */
export function typeText(text: string): Command {
  return (state, dispatch) => {
    const { from, to, $from, $to } = state.selection;
    if (!text && from === to) return false;
    const tr = state.tr;
    const covering = from < to && $from.sameParent($to) ? ($from.nodeAfter?.marks ?? []).filter((m) => m.type.spec.inclusive === false) : [];
    const kept = covering.filter((m) => {
      let everywhere = true;
      state.doc.nodesBetween(from, to, (node) => {
        if (node.isInline) everywhere &&= m.isInSet(node.marks);
      });
      return everywhere;
    });
    if (text && kept.length > 0) {
      const marks = kept.reduce((set, m) => m.addToSet(set), $from.marksAcross($to) ?? []);
      tr.replaceRangeWith(from, to, schema.text(text, marks));
    } else {
      tr.insertText(text, from, to);
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/**
 * An ordered list that a command takes an item out of (Outdent, Lift, Enter in an empty item) is split;
 * ProseMirror gives every part the list's `start`. The parts' items keep the numbers they have in the
 * file (B3), so a part that does not begin with the list's first item starts where its first item
 * stood: the list's start plus the items before it. Exception: the siblings an outdented item takes as
 * its children form a nested list right under that item's text; when the item's list is tight it must start at 1
 * (in CommonMark an ordered list that interrupts a paragraph starts at 1, and the emitter renumbers
 * it). The formatted view then shows the numbers the file has (P-16).
 */
function keepSplitStarts(command: Command): Command {
  return (state, dispatch) =>
    command(state, dispatch && ((tr) => {
      // Ordered lists before the command, with the node they were in.
      // (An earlier split leaves several parts with one sid: each is kept.)
      const before = new Map<unknown, { list: PMNode; parent: PMNode }[]>();
      state.doc.descendants((n, _pos, parent) => {
        if (n.type === nodes.ordered_list && n.attrs.sid != null && parent) before.set(n.attrs.sid, [...(before.get(n.attrs.sid) ?? []), { list: n, parent }]);
        return !n.isTextblock;
      });
      const fixes: [number, number][] = [];
      tr.doc.descendants((n, pos, parent) => {
        if (n.type !== nodes.ordered_list || n.attrs.sid == null || !n.firstChild || !parent) return !n.isTextblock;
        let index = -1;
        // The items before it that are items of the file: an item Enter made carries the sid of the item
        // it split, and the file does not number it.
        const old = (before.get(n.attrs.sid) ?? []).find((o) => {
          const sids = new Set<unknown>();
          let count = 0;
          o.list.forEach((item) => {
            if (index >= 0) return;
            if (item === n.firstChild || item.eq(n.firstChild!)) index = count;
            else if (item.attrs.sid == null || !sids.has(item.attrs.sid)) count++;
            sids.add(item.attrs.sid);
          });
          return index >= 0;
        });
        if (!old) return true;
        // A new first item (no sid) is numbered by the emitter from the list as written; only an item of
        // the file keeps its own number.
        if (index <= 0 || n.firstChild.attrs.sid == null) return true;
        // Where it stood: the same container (the document, or the item whose text it follows).
        const sameParent = parent.type === old.parent.type && (parent.type === nodes.doc || parent.firstChild === old.parent.firstChild || !!parent.firstChild?.eq(old.parent.firstChild!));
        // Right under a paragraph of the item, without a blank line (the item's own list is tight), it
        // interrupts that paragraph and must start at 1.
        const $p = tr.doc.resolve(pos);
        const afterText = $p.index() > 0 && parent.child($p.index() - 1).type === nodes.paragraph;
        const outerTight = $p.depth >= 2 && $p.node($p.depth - 1).attrs.tight !== false;
        const start = !sameParent && parent.type === nodes.list_item && afterText && outerTight ? 1 : old.list.attrs.start + index;
        if (n.attrs.start !== start) fixes.push([pos, start]);
        return true;
      });
      for (const [pos, start] of fixes) tr.setNodeAttribute(pos, "start", start);
      dispatch(tr);
    }));
}


/** Enter: a line break in code, a new item in a list, out of the list from an empty item, else a split. */
export const enter: Command = keepSplitStarts(chainCommands(
  newlineInCode,
  (state, dispatch) =>
    splitListItem(nodes.list_item)(state, dispatch && ((tr) => {
      // The new item of a task list starts unchecked.
      const item = tr.selection.$from.node(-1);
      if (item?.type === nodes.list_item && item.attrs.checked === true) tr.setNodeAttribute(tr.selection.$from.before(-1), "checked", false);
      dispatch(tr);
    })),
  createParagraphNear,
  liftEmptyBlock,
  splitBlock,
));

/** Ctrl+Enter in a code block: to the empty paragraph right after it, or a new paragraph there. */
export const exitCodeBlock: Command = (state, dispatch) => {
  const { $head } = state.selection;
  if (!$head.parent.type.spec.code) return false;
  const after = $head.after();
  const next = state.doc.resolve(after).nodeAfter;
  if (next?.type === nodes.paragraph && next.childCount === 0) {
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, after + 1)).scrollIntoView());
    return true;
  }
  return exitCode(state, dispatch);
};

/** Shift+Enter: a hard line break (the serializer picks its form: backslash, two spaces, `<br>` in a table). */
export const hardBreak: Command = (state, dispatch) => {
  if (!state.selection.$from.parent.inlineContent || state.selection.$from.parent.type.spec.code) return false;
  dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break.create(), false).scrollIntoView());
  return true;
};

/** Size of the character (a whole code point) or inline node next to the caret. */
function unitSize(node: PMNode | null | undefined, backward: boolean): number {
  if (!node) return 0;
  if (!node.isText) return node.nodeSize;
  const text = node.text ?? "";
  const pair = backward ? /[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text) : /^[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text);
  return pair ? 2 : 1;
}

/** Backspace: the selection, else the character before the caret, else a join with the block before. */
export const backspace: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty) return typeText("")(state, dispatch);
  const size = $from.parent.inlineContent ? unitSize($from.nodeBefore, true) : 0;
  if (size === 0) return chainCommands(joinBackward, selectNodeBackward)(state, dispatch);
  dispatch?.(state.tr.delete($from.pos - size, $from.pos).scrollIntoView());
  return true;
};

/** Delete: the selection, else the character after the caret, else a join with the block after. */
export const deleteForward: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty) return typeText("")(state, dispatch);
  const size = $from.parent.inlineContent ? unitSize($from.nodeAfter, false) : 0;
  if (size === 0) return chainCommands(joinForward, selectNodeForward)(state, dispatch);
  dispatch?.(state.tr.delete($from.pos, $from.pos + size).scrollIntoView());
  return true;
};

// ---- inline formatting ------------------------------------------------------

const MARKS: Record<string, MarkType> = {
  bold: marks.strong,
  italic: marks.em,
  strike: marks.strike,
  underline: marks.underline,
  sub: marks.sub,
  sup: marks.sup,
  code: marks.code,
};

/** Bold, Italic, Strikethrough, Underline, Subscript, Superscript, Inline code. */
export function toggleFormat(name: keyof typeof MARKS | string): Command {
  const type = MARKS[name];
  return type ? toggleMark(type, null, { removeWhenPresent: false }) : () => false;
}

/**
 * Format > Clear Formatting (CMD-12): removes the marks of `toggleFormat` — bold, italic,
 * strikethrough, underline, subscript, superscript, inline code — from the selection. Text, links,
 * images, math, footnote references and other raw HTML stay (contract §5.2 names exactly these marks).
 */
export const clearFormatting: Command = (state, dispatch) => {
  const { from, to, empty } = state.selection;
  if (empty) return false;
  const tr = state.tr;
  for (const type of Object.values(MARKS)) tr.removeMark(from, to, type);
  if (!tr.docChanged) return false;
  dispatch?.(tr);
  return true;
};

/** Insert > Link on a selection, or a new target for an existing link. New links are inline (B12). */
export function setLink(href: string, title: string | null = null): Command {
  return (state, dispatch) => {
    const { from, to, empty } = state.selection;
    if (empty) return false;
    const link = marks.link.create({ href, title, form: "inline", label: null });
    dispatch?.(state.tr.removeMark(from, to, marks.link).addMark(from, to, link));
    return true;
  };
}

export const removeLink: Command = (state, dispatch) => {
  const { from, to, empty } = state.selection;
  if (empty || !state.doc.rangeHasMark(from, to, marks.link)) return false;
  dispatch?.(state.tr.removeMark(from, to, marks.link));
  return true;
};

export type InlineSpec =
  | { kind: "link"; text: string; href: string; title?: string | null }
  | { kind: "image"; src: string; alt: string; title?: string | null; width?: number | null }
  | { kind: "math"; tex: string }
  | { kind: "footnote"; text: string };

/** Highest numeric footnote label in references and definitions, plus one (B17). */
export function nextFootnoteLabel(doc: PMNode): string {
  let max = 0;
  doc.descendants((n) => {
    if ((n.type === nodes.footnote_ref || n.type === nodes.footnote_def) && /^[0-9]+$/.test(n.attrs.label)) max = Math.max(max, Number(n.attrs.label));
  });
  return String(max + 1);
}

/** Insert > Link / Image / Math / Footnote at the caret. */
export function insertInline(spec: InlineSpec): Command {
  return (state, dispatch) => {
    if (!state.selection.$from.parent.inlineContent) return false;
    const tr = state.tr;
    if (spec.kind === "link") {
      const link = marks.link.create({ href: spec.href, title: spec.title ?? null, form: "inline", label: null });
      tr.replaceSelectionWith(schema.text(spec.text, [link]), false);
    } else if (spec.kind === "image") {
      tr.replaceSelectionWith(nodes.image.create({ src: spec.src, alt: spec.alt, title: spec.title ?? null, width: spec.width ?? null }), false);
    } else if (spec.kind === "math") {
      tr.replaceSelectionWith(nodes.math_inline.create({ tex: spec.tex }), false);
    } else {
      // The reference at the caret; the definition at the end, before a trailing block of link definitions.
      const label = nextFootnoteLabel(state.doc);
      tr.replaceSelectionWith(nodes.footnote_ref.create({ label }), false);
      const caret = tr.selection.from;
      const text = spec.text ? [schema.text(spec.text)] : [];
      const def = nodes.footnote_def.create({ label }, nodes.paragraph.create(null, text));
      const last = tr.doc.lastChild;
      tr.insert(tr.doc.content.size - (last?.type === nodes.link_defs ? last.nodeSize : 0), def);
      tr.setSelection(TextSelection.create(tr.doc, caret));
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Changes attributes of the node at `pos` (image properties, formula source, alert type, task state…). */
export function setNodeAttrs(pos: number, attrs: Attrs): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos);
    if (!node) return false;
    dispatch?.(state.tr.setNodeMarkup(pos, null, { ...node.attrs, ...attrs }));
    return true;
  };
}

/** Image properties (IMG-5). A reference-style image becomes an inline one when it is changed. */
export function setImage(pos: number, attrs: { src?: string; alt?: string; title?: string | null; width?: number | null }): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos);
    if (node?.type !== nodes.image) return false;
    return setNodeAttrs(pos, { ...attrs, form: node.attrs.form === "ref" ? "md" : node.attrs.form })(state, dispatch);
  };
}

/** Clicking a task checkbox. */
export function toggleTask(pos: number): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos);
    if (node?.type !== nodes.list_item || node.firstChild?.type !== nodes.paragraph) return false;
    return setNodeAttrs(pos, { checked: node.attrs.checked !== true })(state, dispatch);
  };
}

// ---- blocks -----------------------------------------------------------------

/** Paragraph styles Normal and Heading 1–6 for the text blocks of the selection. The sid stays. */
export function setTextBlock(to: "paragraph" | "heading", level = 1): Command {
  return (state, dispatch) => {
    const { from, to: end } = state.selection;
    const tr = state.tr;
    state.doc.nodesBetween(from, end, (node, pos) => {
      if (node.type !== nodes.paragraph && node.type !== nodes.heading) return true;
      const same = to === "paragraph" ? node.type === nodes.paragraph : node.type === nodes.heading && node.attrs.level === level;
      if (!same) {
        const attrs = to === "paragraph" ? { sid: node.attrs.sid } : { sid: node.attrs.sid, level, style: node.attrs.style ?? null, closing: node.attrs.closing ?? null };
        tr.setNodeMarkup(pos, nodes[to], attrs);
        if (to === "heading") clearTask(tr, pos);
      }
      return false;
    });
    if (!tr.docChanged) return false;
    dispatch?.(tr);
    return true;
  };
}

/** A task item starts with a paragraph (GFM): when its first block becomes something else, it is a plain item. */
function clearTask(tr: Transaction, pos: number): Transaction {
  const $pos = tr.doc.resolve(pos);
  if ($pos.parent.type === nodes.list_item && $pos.index() === 0 && $pos.parent.attrs.checked !== null) tr.setNodeAttribute($pos.before(), "checked", null);
  return tr;
}

/** The lines of a text block's visible text: breaks become line ends, inline atoms contribute nothing. */
function visibleLines(block: PMNode): string {
  let text = "";
  block.forEach((n) => {
    text += n.isText ? n.text : n.type === nodes.softbreak || n.type === nodes.hard_break ? "\n" : "";
  });
  return text;
}

/** Paragraph style "Code block" (CMD-5): a fenced code block of the block's visible lines. */
export const setCodeBlock: Command = (state, dispatch) => {
  const $from = state.selection.$from;
  const block = $from.parent;
  if (block.type !== nodes.paragraph && block.type !== nodes.heading) return false;
  const text = visibleLines(block);
  const code = nodes.code_block.create({ sid: block.attrs.sid }, text ? schema.text(text) : null);
  dispatch?.(clearTask(state.tr.replaceWith($from.before(), $from.after(), code), $from.before()));
  return true;
};

/** Quote, Bullet list, Numbered list, Task list around the selected block. */
export function wrap(kind: "quote" | "bullet_list" | "ordered_list" | "task_list"): Command {
  if (kind === "quote") return wrapIn(nodes.blockquote);
  if (kind !== "task_list") return wrapInList(nodes[kind]);
  return (state, dispatch) =>
    wrapInList(nodes.bullet_list)(state, dispatch && ((tr) => {
      const $pos = tr.selection.$from;
      for (let d = $pos.depth; d > 0; d--) {
        // Only an item that starts with text can be a task (GFM).
        if ($pos.node(d).type === nodes.list_item) {
          if ($pos.node(d).firstChild?.type === nodes.paragraph) tr.setNodeAttribute($pos.before(d), "checked", false);
          break;
        }
      }
      dispatch(tr);
    }));
}

/** Unwraps one level: a list item out of its list, anything else out of its quote. */
export const liftOut: Command = keepSplitStarts((state, dispatch) => {
  const $from = state.selection.$from;
  for (let d = $from.depth; d > 0; d--) {
    const type = $from.node(d).type;
    if (type === nodes.list_item) return liftListItem(nodes.list_item)(state, dispatch);
    if (type === nodes.blockquote || type === nodes.alert || type === nodes.footnote_def) break;
  }
  return lift(state, dispatch);
});

/** Tab / Shift+Tab in a list item. A list created by Indent starts at 1 (B10). */
export const indent: Command = sinkListItem(nodes.list_item);
export const outdent: Command = keepSplitStarts(liftListItem(nodes.list_item));

export type BlockSpec =
  | { kind: "paragraph" | "quote"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "code"; language?: string; code: string }
  | { kind: "math"; tex: string }
  | { kind: "diagram"; source: string }
  | { kind: "hr" }
  | { kind: "alert"; type: string; text: string }
  | { kind: "list"; style: "bullet" | "ordered" | "task"; items: string[] }
  | { kind: "table"; rows: string[][]; align?: string[] }
  | { kind: "front_matter"; source: string };

const textOf = (text: string) => (text ? [schema.text(text)] : []);
const para = (text: string) => nodes.paragraph.create(null, textOf(text));

/** The node an Insert command creates. Text is plain: the serializer escapes what needs it. */
export function buildBlock(spec: BlockSpec): PMNode {
  switch (spec.kind) {
    case "paragraph":
      return para(spec.text);
    case "heading":
      return nodes.heading.create({ level: spec.level }, textOf(spec.text));
    case "code":
      return nodes.code_block.create({ info: spec.language ?? "" }, textOf(spec.code));
    case "math":
      return nodes.math_block.create({ tex: spec.tex });
    case "diagram":
      return nodes.diagram.create({ src: spec.source });
    case "hr":
      return nodes.horizontal_rule.create();
    case "quote":
      return nodes.blockquote.create(null, para(spec.text));
    case "alert":
      return nodes.alert.create({ kind: spec.type }, para(spec.text));
    case "list": {
      const items = spec.items.map((t) => nodes.list_item.create({ checked: spec.style === "task" ? false : null }, para(t)));
      return (spec.style === "ordered" ? nodes.ordered_list : nodes.bullet_list).create(null, items);
    }
    case "table": {
      const rows = spec.rows.map((cells, r) => nodes.table_row.create(null, cells.map((t) => (r === 0 ? nodes.table_header : nodes.table_cell).create(null, textOf(t)))));
      const aligns = (spec.rows[0] ?? []).map((_, i) => (spec.align?.[i] && spec.align[i] !== "none" ? spec.align[i] : null));
      return nodes.table.create({ aligns }, rows);
    }
    case "front_matter":
      return nodes.front_matter.create({ src: spec.source });
  }
}

/** Inserts a block at a position between blocks; the caret goes to the end of the new block. */
export function insertBlockAt(pos: number, node: PMNode): Command {
  return (state, dispatch) => {
    const at = node.type === nodes.front_matter ? 0 : pos;
    if (node.type === nodes.front_matter && state.doc.firstChild?.type === nodes.front_matter) return false;
    const tr = state.tr.insert(at, node);
    tr.setSelection(Selection.near(tr.doc.resolve(at + node.nodeSize), -1));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/**
 * Insert > Table, Code Block, Math, Diagram, Alert, Horizontal Rule (§6.6): the block goes after the
 * top-level block that holds the caret, or in place of it when that is an empty paragraph (the line
 * the user just made for it). The caret goes into the new block's first text: the first cell of a
 * table, the code of a code block, the paragraph of an alert; a formula, a diagram or a rule is
 * selected as a whole (its editor opens on Enter).
 */
export function insertBlockHere(node: PMNode): Command {
  return (state, dispatch) => {
    const $from = state.selection.$from;
    if (node.type === nodes.front_matter) return insertBlockAt(0, node)(state, dispatch);
    const top = $from.depth > 0 ? $from.node(1) : null;
    const replace = top?.type === nodes.paragraph && top.childCount === 0;
    const at = $from.depth > 0 ? (replace ? $from.before(1) : $from.after(1)) : $from.pos;
    const tr = replace ? state.tr.replaceWith(at, at + top!.nodeSize, node) : state.tr.insert(at, node);
    // After a rule the user goes on writing: into the text block that follows, or a new paragraph.
    if (node.type === nodes.horizontal_rule) {
      const after = at + node.nodeSize;
      if (!tr.doc.nodeAt(after)?.isTextblock) tr.insert(after, nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, after + 1));
    } else tr.setSelection(caretInside(tr.doc, at));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** The caret for a block just inserted at `pos` (see `insertBlockHere`). */
function caretInside(doc: PMNode, pos: number): Selection {
  const node = doc.nodeAt(pos)!;
  if (node.isAtom) return NodeSelection.create(doc, pos);
  let found = -1;
  node.descendants((n, p) => {
    if (found >= 0) return false;
    if (n.isTextblock) found = pos + 1 + p + 1;
    return found < 0;
  });
  return found >= 0 ? TextSelection.create(doc, found) : Selection.near(doc.resolve(pos + 1));
}

/** The cell that holds the selection: the table's position, the row and column (1-based), the cell's position. */
export function cellAt(state: EditorState): { table: number; row: number; col: number; cell: number } | null {
  const $from = state.selection.$from;
  for (let d = $from.depth; d > 2; d--) {
    const n = $from.node(d);
    if (n.type === nodes.table_cell || n.type === nodes.table_header) {
      return { table: $from.before(d - 2), row: $from.index(d - 2) + 1, col: $from.index(d - 1) + 1, cell: $from.before(d) };
    }
  }
  return null;
}

/** The text of the cell at (`row`, `col`) of the table at `table`, selected. */
function selectCell(tr: Transaction, table: number, row: number, col: number): Transaction {
  const t = tr.doc.nodeAt(table)!;
  let pos = table + 1;
  for (let r = 1; r < row; r++) pos += t.child(r - 1).nodeSize;
  const rowNode = t.child(row - 1);
  pos += 1;
  for (let c = 1; c < col; c++) pos += rowNode.child(c - 1).nodeSize;
  const cell = rowNode.child(col - 1);
  return tr.setSelection(TextSelection.create(tr.doc, pos + 1, pos + 1 + cell.content.size));
}

/**
 * Tab / Shift+Tab in a table (§6.6): the next or previous cell, its text selected; Tab in the last
 * cell adds a row below and goes into it. Enter (`down`): the cell below, adding a row after the last.
 */
export function tableMove(dir: 1 | -1 | "down"): Command {
  return (state, dispatch) => {
    const at = cellAt(state);
    if (!at) return false;
    const table = state.doc.nodeAt(at.table)!;
    const rows = table.childCount;
    const cols = table.child(0).childCount;
    let { row, col } = at;
    if (dir === "down") row++;
    else {
      col += dir;
      if (col > cols) [row, col] = [row + 1, 1];
      if (col < 1) [row, col] = [row - 1, cols];
    }
    if (row < 1) return dir === -1;
    if (!dispatch) return true;
    if (row > rows) {
      // A new row at the end, then into it: one transaction, one undo entry.
      let tr: Transaction | null = null;
      tableInsertRow(at.table, rows, "below")(state, (t) => (tr = t));
      if (!tr) return false;
      dispatch(selectCell(tr, at.table, row, dir === "down" ? at.col : 1).scrollIntoView());
      return true;
    }
    dispatch(selectCell(state.tr, at.table, row, col).scrollIntoView());
    return true;
  };
}

/**
 * ArrowDown and ArrowUp in a table: to the same column of the next or previous row, and from the
 * last row (or the first) out of the table (milestone 7 review F2), to the text after (or before) it,
 * or to a new paragraph when there is none.
 */
export function tableArrow(dir: 1 | -1): Command {
  return (state, dispatch, view) => {
    const at = cellAt(state);
    if (!at || !state.selection.empty) return false;
    if (view && !view.endOfTextblock(dir > 0 ? "down" : "up")) return false;
    const table = state.doc.nodeAt(at.table)!;
    // Between rows: the same column of the next row. The browser cannot be left to it: in WebView2 an
    // ArrowDown in a row of empty cells moves to the next cell of the same row (milestone 7 e2e).
    if (dir > 0 ? at.row < table.childCount : at.row > 1) {
      if (!dispatch) return true;
      const row = at.row + dir;
      const cols = table.child(row - 1).childCount;
      const tr = selectCell(state.tr, at.table, row, Math.min(at.col, cols));
      dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.selection.to)).scrollIntoView());
      return true;
    }
    const edge = dir > 0 ? at.table + table.nodeSize : at.table;
    const next = Selection.findFrom(state.doc.resolve(edge), dir, true);
    if (!dispatch) return true;
    const tr = state.tr;
    // Only text past the table's own container counts (not a cell of a table inside a list item's next table).
    if (next && (dir > 0 ? next.from >= edge : next.from <= edge)) tr.setSelection(next);
    else {
      tr.insert(edge, nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, edge + 1));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** A new table of `rows` × `cols` empty cells, the first row the header (Insert > Table's grid picker, CMD-14). */
export function emptyTable(rows: number, cols: number): PMNode {
  return buildBlock({ kind: "table", rows: Array.from({ length: Math.max(1, rows) }, () => Array.from({ length: Math.max(1, cols) }, () => "")) });
}

/** The range to delete so that removing the node at `pos` leaves no empty container behind. */
function removableRange(doc: PMNode, pos: number): { from: number; to: number; depth: number } {
  let $pos = doc.resolve(pos);
  let [from, to] = [pos, pos + (doc.nodeAt(pos)?.nodeSize ?? 0)];
  while ($pos.depth > 0 && $pos.parent.childCount === 1) {
    [from, to] = [$pos.before(), $pos.after()];
    $pos = doc.resolve(from);
  }
  return { from, to, depth: $pos.depth };
}

/** Deletes the block at `pos`. A document always keeps one block. */
export function deleteBlock(pos: number): Command {
  return keepSplitStarts((state, dispatch) => {
    if (!state.doc.nodeAt(pos)) return false;
    const { from, to, depth } = removableRange(state.doc, pos);
    const blocks = state.doc.childCount - (state.doc.firstChild?.type === nodes.front_matter ? 1 : 0);
    const last = depth === 0 && blocks === 1 && state.doc.nodeAt(from)?.type !== nodes.front_matter;
    const tr = last ? state.tr.replaceWith(from, to, nodes.paragraph.create()) : state.tr.delete(from, to);
    dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)))));
    return true;
  });
}

/** Cuts the block at `pos` and pastes it at `target` (a position between blocks). The node keeps its sid. */
export function moveBlock(pos: number, target: number): Command {
  return keepSplitStarts((state, dispatch) => {
    const node = state.doc.nodeAt(pos);
    if (!node || (target > pos && target < pos + node.nodeSize)) return false;
    const { from, to } = removableRange(state.doc, pos);
    const tr = state.tr.delete(from, to);
    const at = tr.mapping.map(target, target <= from ? -1 : 1);
    tr.insert(at, node);
    tr.setSelection(Selection.near(tr.doc.resolve(at + 1)));
    dispatch?.(tr.scrollIntoView());
    return true;
  });
}

// ---- source blocks ----------------------------------------------------------

/** The source text of a source block (B18), lines joined by "\n". */
export function sourceOf(node: PMNode): string {
  if (node.type === nodes.code_block) return node.textContent;
  return node.type === nodes.math_block ? node.attrs.tex : node.attrs.src;
}

/** Commits the source editor of a source block. A link-definition block left empty is removed. */
export function setSource(pos: number, source: string): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos);
    if (!node || !SOURCE_BLOCKS.includes(node.type.name)) return false;
    if (node.type === nodes.link_defs && source.trim() === "") return deleteBlock(pos)(state, dispatch);
    const tr = state.tr;
    if (node.type === nodes.code_block) tr.replaceWith(pos + 1, pos + node.nodeSize - 1, source ? schema.text(source) : Fragment.empty);
    else tr.setNodeMarkup(pos, null, { ...node.attrs, [node.type === nodes.math_block ? "tex" : "src"]: source });
    dispatch?.(tr);
    return true;
  };
}

/** The language picker of a code block. */
export function setCodeLanguage(pos: number, language: string): Command {
  return (state, dispatch) => (state.doc.nodeAt(pos)?.type === nodes.code_block ? setNodeAttrs(pos, { info: language })(state, dispatch) : false);
}

// ---- tables -----------------------------------------------------------------
// GFM tables are plain grids, so the row and column commands are written here directly
// (the fallback ARCHITECTURE §6.1 names for prosemirror-tables).

function editTable(pos: number, change: (rows: PMNode[][], aligns: (string | null)[]) => boolean): Command {
  return (state, dispatch) => {
    const table = state.doc.nodeAt(pos);
    if (table?.type !== nodes.table) return false;
    const rows: PMNode[][] = [];
    table.forEach((row) => {
      const cells: PMNode[] = [];
      row.forEach((c) => cells.push(c));
      rows.push(cells);
    });
    const sids = rows.map((_, i) => table.child(i).attrs.sid);
    const aligns: (string | null)[] = [...table.attrs.aligns];
    const before = rows.map((r) => r.slice());
    if (!change(rows, aligns)) return false;
    if (rows.length === 0 || rows[0].length === 0) return deleteBlock(pos)(state, dispatch);
    // Rows keep their sid (and their node, when untouched); the first row holds the header cells.
    const built = rows.map((cells, r) => {
      const old = before.findIndex((b) => b.length === cells.length && b.every((c, i) => c === cells[i]));
      const typed = cells.map((c) => (c.type === (r === 0 ? nodes.table_header : nodes.table_cell) ? c : (r === 0 ? nodes.table_header : nodes.table_cell).create(null, c.content)));
      const unchanged = old >= 0 && typed.every((c, i) => c === cells[i]);
      return unchanged ? table.child(old) : nodes.table_row.create({ sid: old >= 0 ? sids[old] : null }, typed);
    });
    const tr = state.tr.replaceWith(pos, pos + table.nodeSize, nodes.table.create({ ...table.attrs, aligns }, built));
    // The caret stays in its cell (replacing the table would map it past the table; milestone 7 e2e:
    // after Format > Table > Alignment, ArrowDown went on from the paragraph below).
    const at = cellAt(state);
    if (at && at.table === pos && state.selection.empty) {
      const t = tr.doc.nodeAt(pos)!;
      const row = Math.min(at.row, t.childCount);
      const col = Math.min(at.col, t.child(row - 1).childCount);
      const offset = state.selection.from - (at.cell + 1);
      const cellTr = selectCell(tr, pos, row, col);
      const { from, to } = cellTr.selection;
      cellTr.setSelection(TextSelection.create(cellTr.doc, Math.min(from + offset, to)));
    }
    dispatch?.(tr);
    return true;
  };
}

const emptyCell = () => nodes.table_cell.create();

/** Row and column numbers are 1-based; row 1 is the header row. */
export const tableInsertRow = (pos: number, row: number, where: "above" | "below"): Command =>
  editTable(pos, (rows) => {
    if (row < 1 || row > rows.length) return false;
    rows.splice(where === "above" ? row - 1 : row, 0, rows[0].map(emptyCell));
    return true;
  });

export const tableDeleteRow = (pos: number, row: number): Command =>
  editTable(pos, (rows) => row >= 1 && row <= rows.length && rows.splice(row - 1, 1).length === 1);

export const tableInsertColumn = (pos: number, col: number, where: "left" | "right"): Command =>
  editTable(pos, (rows, aligns) => {
    if (col < 1 || col > rows[0].length) return false;
    const at = where === "left" ? col - 1 : col;
    rows.forEach((r) => r.splice(Math.min(at, r.length), 0, emptyCell()));
    aligns.splice(at, 0, null);
    return true;
  });

export const tableDeleteColumn = (pos: number, col: number): Command =>
  editTable(pos, (rows, aligns) => {
    if (col < 1 || col > rows[0].length) return false;
    rows.forEach((r) => r.splice(col - 1, 1));
    aligns.splice(col - 1, 1);
    return true;
  });

export const tableSetAlign = (pos: number, col: number, align: "left" | "center" | "right" | "none"): Command =>
  editTable(pos, (rows, aligns) => {
    if (col < 1 || col > rows[0].length) return false;
    aligns[col - 1] = align === "none" ? null : align;
    return true;
  });

// ---- find and replace -------------------------------------------------------

export type FindOptions = {
  find: string;
  with: string;
  matchCase?: boolean;
  wholeWord?: boolean;
  all?: boolean;
  /** With `all: false`: the first match at or after this position (wrapping round); without it, the
   *  first match in document order (the contract runner's rule). */
  from?: number;
};

const WORD = /[\p{L}\p{N}_]/u;

/**
 * Matches of `find` in `text`: (start, end) pairs, as offsets in `text` itself. Whole word: no letter,
 * digit or `_` on either side. Without match case the comparison is Unicode case folding (a regular
 * expression with `iu`, as raw view's find), never offsets in a lowercased copy: lowercasing changes the
 * length of some characters ("İ" becomes two units), which shifted every later match (review DC1).
 * Linear in the text: only the characters next to a match are looked at (review DC2).
 */
export function findMatches(text: string, o: { find: string } & Partial<FindOptions>): [number, number][] {
  const out: [number, number][] = [];
  if (!o.find) return out;
  const re = new RegExp(o.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), o.matchCase ? "gu" : "giu");
  for (const m of text.matchAll(re)) {
    const [i, end] = [m.index, m.index + m[0].length];
    if (i === end) continue;
    if (o.wholeWord && (WORD.test(charBefore(text, i)) || WORD.test(charAt(text, end)))) continue;
    out.push([i, end]);
  }
  return out;
}

/** The character (code point) that ends at offset `i`, or "". */
function charBefore(text: string, i: number): string {
  if (i <= 0) return "";
  const low = text.charCodeAt(i - 1);
  const pair = i >= 2 && low >= 0xdc00 && low <= 0xdfff && (text.charCodeAt(i - 2) & 0xfc00) === 0xd800;
  return text.slice(pair ? i - 2 : i - 1, i);
}

/** The character (code point) that starts at offset `i`, or "". */
function charAt(text: string, i: number): string {
  const cp = text.codePointAt(i);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

/**
 * Edit > Find in formatted view (CMD-9): the matches over the visible text, as document ranges in
 * order. A soft line break counts as a space (§6.8: a hard-wrapped paragraph reads as one line), so a
 * phrase is found across it; a hard break or an inline atom (image, formula, footnote reference) ends
 * a run. Code blocks are searched too: their text is on screen (review F4).
 */
export function findRanges(doc: PMNode, o: { find: string } & Partial<FindOptions>): [number, number][] {
  const found: [number, number][] = [];
  if (!o.find) return found;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // A run of text and soft breaks; each soft break is one position and one character (a space),
    // so offsets in the run are offsets in the document.
    let text = "";
    let start = -1;
    const flush = () => {
      if (start >= 0) for (const [a, b] of findMatches(text, o)) found.push([start + a, start + b]);
      text = "";
      start = -1;
    };
    node.forEach((child, offset) => {
      const soft = child.type === nodes.softbreak;
      if (child.isText || soft) {
        if (start < 0) start = pos + 1 + offset;
        text += soft ? " " : child.text;
      } else flush();
    });
    flush();
    return false;
  });
  return found;
}

/** The one match Replace acts on: the first at or after `from`, wrapping round; without `from`, the first. */
export function pickMatch<T extends [number, number]>(found: T[], from?: number): T[] {
  if (found.length === 0) return [];
  if (from === undefined) return found.slice(0, 1);
  return [found.find(([a]) => a >= from) ?? found[0]];
}

/**
 * A transaction meta: a range of the new document to show. The window opens a folded `<details>`
 * section around it (BUG-008); nothing else reads it.
 */
export const REVEAL_META = "mdedit-reveal";

/** Edit > Replace in formatted view: over the visible text; each match is replaced as typing would. */
export function findReplace(o: FindOptions): Command {
  return (state, dispatch) => {
    const found = findRanges(state.doc, o);
    const targets = o.all === false ? pickMatch(found, o.from) : found;
    if (targets.length === 0) return false;
    const tr = state.tr;
    for (const [from, to] of targets.reverse()) tr.insertText(o.with, from, to);
    // A single replacement is shown, also inside a folded section (Replace All is not).
    if (o.all === false) tr.setMeta(REVEAL_META, { from: targets[0][0], to: targets[0][0] + o.with.length });
    dispatch?.(tr);
    return true;
  };
}

// ---- helpers for callers ----------------------------------------------------

/** A text selection, for callers that act on a range (toolbar state, the contract runner). */
export function select(state: EditorState, from: number, to = from): Transaction {
  return state.tr.setSelection(TextSelection.create(state.doc, from, to));
}

/** Deletes the inline node at `pos` (a pasted image that could not be saved). */
export function deleteInline(pos: number): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos);
    if (!node?.isInline) return false;
    dispatch?.(state.tr.delete(pos, pos + node.nodeSize));
    return true;
  };
}
