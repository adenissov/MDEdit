// Markdown-aware typing (ARCHITECTURE §6.5, requirements §5.3): typed syntax becomes formatting.
// One plugin, added or removed by the setting "Convert Markdown as I type" (`convertTyping`).
// Backspace directly after a conversion takes it back and leaves the typed characters
// (`undoInputRule`). Rules that end with Enter (a fence, a rule, `$$`, a table row) are commands of
// the view's keymap (`enterRules`), tried before Enter's own command.
//
// The contract's typing steps never convert (TEST-CONTRACT §5.2): the driver types with `typeText`,
// which does not go through these rules.

import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from "prosemirror-inputrules";
import type { MarkType, Node as PMNode } from "prosemirror-model";
import { closeHistory } from "prosemirror-history";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "prosemirror-state";
import type { Command, EditorState } from "prosemirror-state";
import { buildBlock } from "../commands.ts";
import { schema } from "./schema.ts";

const { nodes, marks } = schema;

export { undoInputRule };

/** Not inside code (blocks or inline code) or a heading's text for list and quote rules. */
function inCode(state: EditorState, pos: number): boolean {
  const $pos = state.doc.resolve(pos);
  return !!$pos.parent.type.spec.code || $pos.marks().some((m) => m.type === marks.code);
}

/** `**text**` and the like: the delimiters go, the text takes the mark, typing goes on unformatted. */
function markRule(pattern: RegExp, type: MarkType, attrs: Record<string, unknown> = {}): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    if (inCode(state, start)) return null;
    // match[1]: the delimiters and the text; match[2]: the text. The last typed character (the end
    // of the closing delimiter) is not in the document yet: `end` is before it.
    const [whole, text] = [match[1], match[2]];
    const openFrom = start + match[0].indexOf(whole);
    const textStart = openFrom + whole.indexOf(text);
    const textEnd = textStart + text.length;
    if (state.doc.rangeHasMark(textStart, textEnd, marks.code) && type !== marks.code) return null;
    const tr = state.tr;
    tr.delete(textEnd, end);
    tr.delete(openFrom, textStart);
    tr.addMark(openFrom, openFrom + text.length, type.create(attrs));
    tr.removeStoredMark(type);
    return tr;
  });
}

function blockRules(): InputRule[] {
  return [
    textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading, (m) => ({ level: m[1].length, style: "atx" })),
    // A list from a typed marker; the marker becomes the list's style hint (§6.5).
    wrappingInputRule(/^\s*([-+*])\s$/, nodes.bullet_list, (m) => ({ marker: m[1] })),
    wrappingInputRule(
      /^(\d{1,9})([.)])\s$/,
      nodes.ordered_list,
      (m) => ({ start: Number(m[1]), delim: m[2] }),
      (m, node) => node.childCount + node.attrs.start === Number(m[1]),
    ),
    wrappingInputRule(/^\s*>\s$/, nodes.blockquote),
    // `[ ] ` or `[x] ` at the start of a list item's first paragraph: a task item.
    new InputRule(/^\[([ xX])\]\s$/, (state, match, start, end) => {
      const $start = state.doc.resolve(start);
      const item = $start.depth >= 2 ? $start.node(-1) : null;
      if (item?.type !== nodes.list_item || $start.index(-1) !== 0 || item.attrs.checked !== null) return null;
      return state.tr.delete(start, end).setNodeAttribute($start.before(-1), "checked", match[1] !== " ");
    }),
  ];
}

function inlineRules(): InputRule[] {
  return [
    markRule(/(?:^|[^*\w])(\*\*([^*\s](?:[^*]*[^*\s])?)\*\*)$/, marks.strong, { delim: "*" }),
    markRule(/(?:^|[^_\w])(__([^_\s](?:[^_]*[^_\s])?)__)$/, marks.strong, { delim: "_" }),
    markRule(/(?:^|[^*\w])(\*([^*\s](?:[^*]*[^*\s])?)\*)$/, marks.em, { delim: "*" }),
    markRule(/(?:^|[^_\w])(_([^_\s](?:[^_]*[^_\s])?)_)$/, marks.em, { delim: "_" }),
    markRule(/(?:^|[^~])(~~([^~\s](?:[^~]*[^~\s])?)~~)$/, marks.strike),
    markRule(/(?:^|[^`])(`([^`]+)`)$/, marks.code),
    // `$tex$`: an inline formula (not `$5 and $6`: the TeX may not start or end with a space).
    new InputRule(/(?:^|[^\\$\w])(\$([^$\s](?:[^$]*[^$\s])?)\$)$/, (state, match, start, end) => {
      if (inCode(state, start)) return null;
      const from = start + match[0].indexOf(match[1]);
      return state.tr.replaceWith(from, end, nodes.math_inline.create({ tex: match[2] }));
    }),
    // A typed web address (`www.…`, `http://…`, `https://…`) followed by a space or a punctuation
    // mark: an extended autolink (GFM-4), kept bare. Without the mark the serializer would have to
    // break it with a backslash (B13), which is not what the user typed.
    new InputRule(/(?:^|\s)((?:https?:\/\/|www\.)[^\s<]*[^\s<.,:;"')\]!?*_~])[.,;:!?)"']*(\s)$/, (state, match, start, end) => {
      if (inCode(state, start)) return null;
      const url = match[1];
      const from = start + match[0].indexOf(url);
      const to = from + url.length;
      if (state.doc.rangeHasMark(from, to, marks.link) || !/\.[a-z0-9-]{2,}/i.test(url)) return null;
      const href = url.startsWith("www.") ? `http://${url}` : url;
      const tr = state.tr.addMark(from, to, marks.link.create({ href, title: null, form: "bare", label: null }));
      tr.insertText(match[2], end, end);
      return tr.removeStoredMark(marks.link);
    }),
    // `[text](url)`: an inline link.
    new InputRule(/\[([^\]\n]+)\]\(([^()\s]+)\)$/, (state, match, start, end) => {
      if (inCode(state, start)) return null;
      const link = marks.link.create({ href: match[2], title: null, form: "inline", label: null });
      return state.tr.replaceWith(start, end, schema.text(match[1], [...state.doc.resolve(start).marks(), link])).removeStoredMark(marks.link);
    }),
  ];
}

/** The typing rules (one plugin; the window adds it while the setting is on). */
export function typingRules(): Plugin {
  return inputRules({ rules: [...blockRules(), ...inlineRules()] });
}

/** The text of a paragraph with nothing but text in it, or null. */
function plainLine(node: PMNode): string | null {
  let s = "";
  let ok = true;
  node.forEach((c) => {
    if (c.isText && c.marks.length === 0) s += c.text;
    else ok = false;
  });
  return ok ? s : null;
}

/** The cells of a pipe row (`| a | b |` or `a | b`), or null. */
export function pipeCells(line: string): string[] | null {
  const t = line.trim();
  // A table header line starts with a pipe and has another (Typora; milestone 7 review F5: "use the a | b
  // form" is a sentence, not a table).
  if (!t.startsWith("|") || t.indexOf("|", 1) < 0) return null;
  const inner = t.replace(/^\|/, "").replace(/\|$/, "");
  const cells = inner.split(/(?<!\\)\|/).map((c) => c.trim());
  return cells;
}

/**
 * Enter after typed block syntax (§6.5): ```` ```lang ```` makes a code block, `---` (or `***`, `___`)
 * a rule, `$$` a formula block, a pipe row a table with that header. The line must be a paragraph of
 * plain text at the top level or in a quote, list item or alert.
 */
export const enterRules: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type !== nodes.paragraph || $from.parentOffset !== $from.parent.content.size) return false;
  const line = plainLine($from.parent);
  if (line === null) return false;
  const fence = /^(`{3,}|~{3,})([^`\s]*)$/.exec(line);
  const at = $from.before();
  const end = $from.after();
  let node: PMNode | null = null;
  if (fence) node = nodes.code_block.create({ info: fence[2] });
  else if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) node = nodes.horizontal_rule.create();
  else if (line === "$$") node = nodes.math_block.create({ tex: "" });
  else {
    const cells = pipeCells(line);
    if (cells && cells.every((c) => !/^:?-+:?$/.test(c))) node = buildBlock({ kind: "table", rows: [cells, cells.map(() => "")] });
  }
  if (!node) return false;
  if (dispatch) {
    const tr = state.tr.replaceWith(at, end, node);
    if (node.type === nodes.code_block) tr.setSelection(TextSelection.create(tr.doc, at + 1));
    else if (node.type === nodes.horizontal_rule) {
      // A paragraph after the rule to go on typing in.
      tr.insert(at + node.nodeSize, nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, at + node.nodeSize + 1));
    } else if (node.type === nodes.table) {
      // The first cell of the body row.
      const t = tr.doc.nodeAt(at)!;
      tr.setSelection(TextSelection.create(tr.doc, at + 1 + t.child(0).nodeSize + 2));
    } else tr.setSelection(NodeSelection.create(tr.doc, at));
    // Its own undo step (not grouped with the typing before it), and Backspace right after it gives
    // the line back (review F5), as Backspace does after an input rule.
    const size = tr.doc.content.size - state.doc.content.size + (end - at);
    tr.setMeta(enterUndoKey, { from: at, to: at + size, text: line });
    dispatch(closeHistory(tr).scrollIntoView());
  }
  return true;
};

type EnterUndo = { from: number; to: number; text: string } | null;
const enterUndoKey = new PluginKey<EnterUndo>("enterRuleUndo");

/** Remembers the last Enter rule until anything else changes the document. */
export const enterRuleMemory = new Plugin<EnterUndo>({
  key: enterUndoKey,
  state: {
    init: () => null,
    apply(tr, value) {
      const m = tr.getMeta(enterUndoKey) as EnterUndo | undefined;
      if (m !== undefined) return m;
      return tr.docChanged || tr.selectionSet ? null : value;
    },
  },
});

/** Backspace right after an Enter rule: the block becomes the typed line again (one undo step). */
export const undoEnterRule: Command = (state, dispatch) => {
  const u = enterUndoKey.getState(state);
  if (!u || u.to > state.doc.content.size) return false;
  if (dispatch) {
    const tr = state.tr.replaceWith(u.from, u.to, nodes.paragraph.create(null, schema.text(u.text)));
    tr.setSelection(TextSelection.create(tr.doc, u.from + 1 + u.text.length));
    tr.setMeta(enterUndoKey, null);
    dispatch(closeHistory(tr).scrollIntoView());
  }
  return true;
};
