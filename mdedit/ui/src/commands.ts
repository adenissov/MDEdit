// Editor commands (ARCHITECTURE §6.6): the functions the toolbar, the menus and the
// contract runner call. Each takes the state and the target of the command and
// returns one transaction (one undo entry, §5.4), or null when it does nothing.
import { EditorState, NodeSelection, Selection, TextSelection, type Transaction } from "prosemirror-state";
import { Fragment, type Mark, type MarkType, type Node as PMNode, type NodeType } from "prosemirror-model";
import { chainCommands, createParagraphNear, joinBackward, joinForward, lift as liftBlock, liftEmptyBlock, newlineInCode, setBlockType, splitBlock, toggleMark, wrapIn } from "prosemirror-commands";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { closeHistory } from "prosemirror-history";
import { insertPoint } from "prosemirror-transform";
import { schema } from "./pm/schema.ts";

/** Window title: file name and a dirty marker, or "Untitled". */
export function appTitle(fileName: string | null, dirty = false): string {
  return `${dirty ? "*" : ""}${fileName ?? "Untitled"} - MDEdit`;
}

type Cmd = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
const N = schema.nodes;
const M = schema.marks;

/** Runs library commands one after another and returns them as one transaction. */
function chain(state: EditorState, select: Selection | null, ...cmds: Cmd[]): Transaction | null {
  const tr = state.tr;
  if (select) tr.setSelection(select);
  let changed = false;
  for (const cmd of cmds) {
    const cur = state.apply(tr);
    let sub: Transaction | null = null;
    if (!cmd(cur, (t) => (sub = t))) continue;
    const s = sub as Transaction | null;
    if (!s) continue;
    for (const step of s.steps) tr.step(step);
    tr.setSelection(Selection.fromJSON(tr.doc, s.selection.toJSON()));
    if (s.storedMarks) tr.setStoredMarks(s.storedMarks);
    changed ||= s.docChanged;
  }
  return changed ? closeHistory(tr) : null;
}

const once = (state: EditorState, select: Selection | null, cmd: Cmd) => chain(state, select, cmd);
const at = (state: EditorState, pos: number) => TextSelection.create(state.doc, pos);
const range = (state: EditorState, from: number, to: number) => TextSelection.create(state.doc, from, to);

/** Typing over a range (`type`, `replace`): typed text takes the marks of the
 * first character it replaces (so retyping a link's whole text keeps the link),
 * or the marks at the caret. */
export function typeText(state: EditorState, from: number, to: number, text: string): Transaction {
  const tr = state.tr.setSelection(range(state, from, to));
  if (!text) return closeHistory(tr.deleteSelection());
  const marks = from < to ? state.doc.nodeAt(from)?.marks ?? [] : state.storedMarks ?? state.doc.resolve(from).marks();
  tr.replaceSelectionWith(schema.text(text, marks), false);
  syncAutolink(tr, from);
  return closeHistory(tr);
}

/** The text of an autolink is also its destination (§5.2): after an edit inside
 * one, its href follows the text and the form (`<…>` or bare) stays. */
function syncAutolink(tr: Transaction, pos: number) {
  const $p = tr.doc.resolve(pos);
  const parent = $p.parent;
  const start = $p.start();
  const hit = parent.childAfter($p.parentOffset).node?.marks.find((m) => m.type === M.link && (m.attrs.form === "autolink" || m.attrs.form === "bare"));
  if (!hit) return;
  // the run of text carrying this link mark around `pos`
  const runs: { a: number; b: number; text: string }[] = [];
  let open = false;
  parent.forEach((c, off) => {
    if (c.isText && hit.isInSet(c.marks)) {
      if (!open) runs.push({ a: start + off, b: 0, text: "" });
      const r = runs[runs.length - 1];
      r.b = start + off + c.nodeSize;
      r.text += c.text;
      open = true;
    } else open = false;
  });
  const run = runs.find((r) => r.a <= pos && pos <= r.b);
  if (!run) return;
  const { a, b, text } = run;
  const href = /^[^\s@/:]+@[^\s@]+$/.test(text) ? `mailto:${text}` : text;
  if (href !== hit.attrs.href) tr.removeMark(a, b, M.link).addMark(a, b, M.link.create({ ...hit.attrs, href }));
}

/** Enter splits the block; a table cell holds one line, so there it does nothing. */
export const enter = (state: EditorState, pos: number) =>
  state.doc.resolve(pos).parent.type === N.table_cell
    ? null
    : once(state, at(state, pos), chainCommands(splitListItem(N.list_item), newlineInCode, createParagraphNear, liftEmptyBlock, splitBlock));

/** A hard line break; spaces before it would be left at the end of the line. */
export function shiftEnter(state: EditorState, pos: number): Transaction {
  const $p = state.doc.resolve(pos);
  const ws = /[ \t]*$/.exec($p.parent.textBetween(0, $p.parentOffset, undefined, "\ufffc"))![0].length;
  const tr = state.tr.delete(pos - ws, pos);
  tr.setSelection(TextSelection.create(tr.doc, pos - ws));
  return closeHistory(tr.replaceSelectionWith(N.hard_break.create()));
}

/** Backspace or Delete pressed `count` times at `pos`. */
export function erase(state: EditorState, pos: number, count: number, forward: boolean): Transaction | null {
  const key: Cmd = (st, dispatch) => {
    const $p = st.selection.$head;
    const inside = forward ? $p.parentOffset < $p.parent.content.size : $p.parentOffset > 0;
    if (!inside) {
      // a table cell does not join with its neighbour, nor a block with a table (as in table editors)
      const $edge = st.doc.resolve(forward ? $p.after() : $p.before());
      const next = forward ? $edge.nodeAfter : $edge.nodeBefore;
      if ($p.parent.type === N.table_cell || next?.type === N.table) return false;
      return (forward ? joinForward : joinBackward)(st, dispatch);
    }
    const node = forward ? $p.nodeAfter : $p.nodeBefore;
    let size = 1;
    if (node?.isText) {
      const t = node.text ?? "";
      const c = forward ? t.codePointAt(0) ?? 0 : t.codePointAt(Math.max(0, t.length - 2)) ?? 0;
      size = c > 0xffff && t.length >= 2 ? 2 : 1;
    }
    const a = forward ? $p.pos : $p.pos - size;
    dispatch?.(st.tr.delete(a, a + size));
    return true;
  };
  return chain(state, at(state, pos), ...Array<Cmd>(count).fill(key));
}

export function toggle(state: EditorState, from: number, to: number, mark: MarkType): Transaction | null {
  return once(state, range(state, from, to), toggleMark(mark));
}

export function setLink(state: EditorState, from: number, to: number, href: string, title: string | null): Transaction {
  const tr = state.tr.removeMark(from, to, M.link).addMark(from, to, M.link.create({ href, title }));
  return closeHistory(tr);
}

export const removeLink = (state: EditorState, from: number, to: number) => closeHistory(state.tr.removeMark(from, to, M.link));

/** Format > Clear Formatting (CMD-12): links, images, math and footnotes stay. */
export function clearFormatting(state: EditorState, from: number, to: number): Transaction {
  const tr = state.tr;
  for (const m of [M.strong, M.em, M.strike, M.underline, M.sub, M.sup, M.code]) tr.removeMark(from, to, m);
  return closeHistory(tr);
}

/** The visible text of a text block, line breaks as '\n', atoms dropped (§6.6 "Code block"). */
export function blockText(n: PMNode): string {
  let s = "";
  n.forEach((c) => {
    if (c.isText) s += c.text;
    else if (c.type === N.softbreak || c.type === N.hard_break) s += "\n";
  });
  return s;
}

/** Paragraph style (CMD-5): paragraph, heading 1–6, or code block. */
export function setBlock(state: EditorState, pos: number, to: string): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node) return null;
  if (to === "code") {
    const text = blockText(node);
    const code = N.code_block.create({ info: "" }, text ? schema.text(text) : null);
    return closeHistory(state.tr.replaceWith(pos, pos + node.nodeSize, code));
  }
  // the block keeps its identity, so it stays in its place among the source bytes
  const sid = node.attrs.sid ?? null;
  const [type, attrs] = to === "paragraph" ? [N.paragraph, { sid }] : [N.heading, { level: Number(to.replace("heading", "")), sid }];
  return once(state, at(state, pos + 1), setBlockType(type, attrs));
}

/** Wrap a block in a quote or a list (`task_list`: a bullet list of open tasks). */
export function wrap(state: EditorState, pos: number, kind: string): Transaction | null {
  const node = state.doc.nodeAt(pos)!;
  const sel = range(state, pos + 1, pos + node.nodeSize - 1);
  if (kind === "quote") return once(state, sel, wrapIn(N.blockquote));
  const tr = once(state, sel, wrapInList(kind === "ordered_list" ? N.ordered_list : N.bullet_list));
  if (tr && kind === "task_list") {
    const start = tr.mapping.map(pos, -1);
    tr.doc.nodesBetween(start, tr.mapping.map(pos + node.nodeSize, 1), (n, p) => {
      if (n.type === N.list_item && n.attrs.checked == null) tr.setNodeMarkup(p, null, { ...n.attrs, checked: false });
    });
  }
  return tr;
}

/** Unwrap one level: a list item out of its list, any other block out of its quote. */
export function lift(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos)!;
  if (node.type === N.list_item) return once(state, at(state, firstText(state.doc, pos)), liftListItem(N.list_item));
  return once(state, range(state, pos + 1, pos + node.nodeSize - 1), liftBlock);
}

/** The first text position inside the node at `pos`. */
export function firstText(doc: PMNode, pos: number): number {
  let found = -1;
  doc.nodeAt(pos)!.descendants((n, p) => {
    if (found < 0 && n.isTextblock) found = pos + 1 + p + 1;
    return found < 0;
  });
  return found < 0 ? pos + 1 : found;
}

export const indent = (state: EditorState, itemPos: number) => once(state, at(state, firstText(state.doc, itemPos)), sinkListItem(N.list_item));
export const outdent = (state: EditorState, itemPos: number) => once(state, at(state, firstText(state.doc, itemPos)), liftListItem(N.list_item));

export function toggleTask(state: EditorState, itemPos: number): Transaction {
  const item = state.doc.nodeAt(itemPos)!;
  return closeHistory(state.tr.setNodeMarkup(itemPos, null, { ...item.attrs, checked: item.attrs.checked !== true }));
}

export function setAttrs(state: EditorState, pos: number, attrs: Record<string, unknown>): Transaction {
  const node = state.doc.nodeAt(pos)!;
  return closeHistory(state.tr.setNodeMarkup(pos, null, { ...node.attrs, ...attrs }));
}

/** Contract §5.3 block content as nodes (plain text, no formatting). */
export function makeBlock(b: Record<string, any>): PMNode {
  const p = (t: string) => N.paragraph.create(null, t ? schema.text(t) : null);
  switch (b.kind) {
    case "paragraph":
      return p(b.text);
    case "heading":
      return N.heading.create({ level: b.level }, b.text ? schema.text(b.text) : null);
    case "code":
      return N.code_block.create({ info: b.language ?? "" }, b.code ? schema.text(b.code) : null);
    case "math":
      return N.math_block.create({ tex: b.tex });
    case "diagram":
      return N.diagram.create({ src: b.source });
    case "hr":
      return N.horizontal_rule.create();
    case "quote":
      return N.blockquote.create(null, p(b.text));
    case "alert":
      return N.alert.create({ kind: b.type }, p(b.text));
    case "list": {
      const type = b.style === "ordered" ? N.ordered_list : N.bullet_list;
      const checked = b.style === "task" ? false : null;
      return type.create(null, b.items.map((t: string) => N.list_item.create({ checked }, p(t))));
    }
    case "table": {
      const rows = (b.rows as string[][]).map((r) => N.table_row.create(null, r.map((c) => N.table_cell.create(null, c ? schema.text(c) : null))));
      return N.table.create({ aligns: (b.align as string[]).map((a) => (a === "none" ? null : a)) }, rows);
    }
    case "front_matter":
      return N.front_matter.create({ src: b.source });
  }
  throw new Error(`unknown block kind ${b.kind}`);
}

export function insertBlock(state: EditorState, pos: number, node: PMNode): Transaction {
  // a block that cannot stand here (an alert inside a container) goes to the nearest place that allows it
  pos = insertPoint(state.doc, pos, node.type) ?? pos;
  const tr = state.tr.insert(pos, node);
  return closeHistory(tr.setSelection(Selection.near(tr.doc.resolve(pos + node.nodeSize), -1)));
}

/** Deletes a block; a container left empty goes with it. */
export function deleteBlock(state: EditorState, pos: number): Transaction {
  let $p = state.doc.resolve(pos);
  let from = pos;
  let to = pos + state.doc.nodeAt(pos)!.nodeSize;
  while ($p.depth > 0 && $p.parent.childCount === 1) {
    from = $p.before();
    to = $p.after();
    $p = state.doc.resolve(from);
  }
  if ($p.depth === 0 && state.doc.childCount === 1) return closeHistory(state.tr.replaceWith(0, state.doc.content.size, N.paragraph.create()));
  return closeHistory(state.tr.delete(from, to));
}

/** Cut the block and paste it before or after another block. */
export function moveBlock(state: EditorState, pos: number, target: number, after: boolean): Transaction {
  const node = state.doc.nodeAt(pos)!;
  const dest = after ? target + state.doc.nodeAt(target)!.nodeSize : target;
  const tr = state.tr.delete(pos, pos + node.nodeSize);
  tr.insert(tr.mapping.map(dest), node);
  return closeHistory(tr);
}

/** Rebuilds a table whose rows changed cell by cell (the column commands, CMD-14). */
function rebuild(state: EditorState, pos: number, fn: (rows: PMNode[][], aligns: (string | null)[]) => void): Transaction {
  const table = state.doc.nodeAt(pos)!;
  const aligns = [...(table.attrs.aligns as (string | null)[])];
  const rows: PMNode[][] = [];
  table.forEach((r) => rows.push(r.content.content.slice()));
  fn(rows, aligns);
  const rowNodes = rows.map((cells, i) => N.table_row.create(table.child(i).attrs, cells));
  return closeHistory(state.tr.replaceWith(pos, pos + table.nodeSize, N.table.create({ ...table.attrs, aligns }, rowNodes)));
}

const emptyCells = (n: number) => Array.from({ length: n }, () => N.table_cell.create());

export function tableInsertRow(state: EditorState, pos: number, row: number, below: boolean): Transaction {
  const table = state.doc.nodeAt(pos)!;
  const cols = table.child(0).childCount;
  const at_ = row - 1 + (below ? 1 : 0);
  const rows: PMNode[] = [];
  table.forEach((r) => rows.push(r));
  rows.splice(at_, 0, N.table_row.create(null, emptyCells(cols)));
  return closeHistory(state.tr.replaceWith(pos, pos + table.nodeSize, N.table.create(table.attrs, rows)));
}

export function tableDeleteRow(state: EditorState, pos: number, row: number): Transaction {
  const table = state.doc.nodeAt(pos)!;
  const rows: PMNode[] = [];
  table.forEach((r, _o, i) => i !== row - 1 && rows.push(r));
  if (!rows.length) return deleteBlock(state, pos);
  return closeHistory(state.tr.replaceWith(pos, pos + table.nodeSize, N.table.create(table.attrs, rows)));
}

export function tableInsertColumn(state: EditorState, pos: number, col: number, right: boolean): Transaction {
  const at_ = col - 1 + (right ? 1 : 0);
  return rebuild(state, pos, (rows, aligns) => {
    aligns.splice(at_, 0, null);
    for (const r of rows) r.splice(at_, 0, N.table_cell.create());
  });
}

export function tableDeleteColumn(state: EditorState, pos: number, col: number): Transaction {
  const table = state.doc.nodeAt(pos)!;
  if (table.child(0).childCount === 1) return deleteBlock(state, pos);
  return rebuild(state, pos, (rows, aligns) => {
    aligns.splice(col - 1, 1);
    for (const r of rows) r.splice(col - 1, 1);
  });
}

export function tableSetAlign(state: EditorState, pos: number, col: number, align: string): Transaction {
  const table = state.doc.nodeAt(pos)!;
  const aligns = [...(table.attrs.aligns as (string | null)[])];
  aligns[col - 1] = align === "none" ? null : align;
  return closeHistory(state.tr.setNodeMarkup(pos, null, { ...table.attrs, aligns }));
}

/** Insert > Link, Image, Math, Footnote (§5.2 `insert_inline`). */
export function insertInline(state: EditorState, pos: number, inl: Record<string, any>): Transaction {
  const tr = state.tr;
  if (inl.kind === "link") {
    tr.insert(pos, schema.text(inl.text, [M.link.create({ href: inl.href, title: inl.title ?? null })]));
    tr.setSelection(TextSelection.create(tr.doc, pos + inl.text.length));
    return closeHistory(tr);
  }
  let node: PMNode;
  if (inl.kind === "image") {
    node = N.image.create({ src: inl.src, alt: inl.alt ?? "", title: inl.title ?? null, width: inl.width ?? null, form: inl.width != null ? "html" : "md" });
  } else if (inl.kind === "math") {
    node = N.math_inline.create({ tex: inl.tex, form: "dollar" });
  } else {
    // B17: the next number is the highest numeric label in use plus one
    let max = 0;
    state.doc.descendants((n) => {
      const label = n.type === N.footnote_ref || n.type === N.footnote_def ? String(n.attrs.label) : "";
      if (/^[0-9]+$/.test(label)) max = Math.max(max, Number(label));
    });
    const label = String(max + 1);
    node = N.footnote_ref.create({ label });
    const def = N.footnote_def.create({ label }, N.paragraph.create(null, inl.text ? schema.text(inl.text) : null));
    const doc = state.doc;
    const last = doc.lastChild!;
    const end = last.type === N.link_defs && doc.childCount > 1 ? doc.content.size - last.nodeSize : doc.content.size;
    tr.insert(end, def);
  }
  tr.insert(pos, node);
  tr.setSelection(TextSelection.create(tr.doc, pos + 1));
  return closeHistory(tr);
}

/** Replace the source text of a source block (B18); `find` absent: the whole source. */
export function sourceReplace(state: EditorState, pos: number, find: string | null, by: string, occurrence = 1): Transaction | null {
  const node = state.doc.nodeAt(pos)!;
  const old = node.type === N.code_block ? node.textContent : String(node.attrs[node.type === N.math_block ? "tex" : "src"]);
  let text = by;
  if (find != null) {
    let i = -1;
    for (let k = 0; k < occurrence; k++) {
      i = old.indexOf(find, i + 1);
      if (i < 0) return null;
    }
    text = old.slice(0, i) + by + old.slice(i + find.length);
  }
  if (node.type === N.code_block) return closeHistory(state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, text ? schema.text(text) : Fragment.empty));
  // definitions or HTML whose source is all gone leave no block behind
  if (!text.trim() && (node.type === N.link_defs || node.type === N.html_block || node.type === N.raw_block)) return deleteBlock(state, pos);
  return setAttrs(state, pos, { [node.type === N.math_block ? "tex" : "src"]: text });
}

/** Replace each range with text, as typing would (`find_replace` in formatted view). */
export function replaceRanges(state: EditorState, ranges: [number, number][], by: string): Transaction | null {
  if (!ranges.length) return null;
  const tr = state.tr;
  for (const [from, to] of [...ranges].sort((a, b) => b[0] - a[0])) {
    const marks: readonly Mark[] = state.doc.nodeAt(from)?.marks ?? [];
    if (by) tr.replaceWith(from, to, schema.text(by, marks));
    else tr.delete(from, to);
    syncAutolink(tr, from);
  }
  return closeHistory(tr);
}

export type { NodeType };
export { NodeSelection };
