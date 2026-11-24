// A `<details>` section of the formatted view (BUG-008; MD-4 v0.13): a `<details>` HTML block, the
// Markdown blocks after it and the matching `</details>` block are shown as one section that folds
// like GitHub's. Folded by default (a `<details open>` starts open); the summary opens and closes it.
//
// Display only. The document keeps its blocks: the opening block, the blocks between and the closing
// block stay siblings, and folding hides the blocks between (and the closing block) with node
// decorations of the window's view. A fold is a transaction without steps that is never in the
// history, so the file, the dirty flag, undo and the raw view do not change.
//
// Security: the tags are only looked for here, to pair the blocks; nothing is built from the source.
// The node view still renders each HTML block on its own through the sanitizer (`nodeviews`).
//
// The pairing follows the HTML parser where it is cheap to: tags are matched within one container
// (the document, a quote, a list item…), inner pairs close first, a `</details>` with nothing open is
// ignored by the pairing (it keeps today's chip), and a `<details>` never closed in its container is
// not a section (it shows as today; on GitHub it would fold the rest of its container).

import type { Node as PMNode } from "prosemirror-model";
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from "prosemirror-state";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { EditorView } from "prosemirror-view";
import { REVEAL_META } from "../commands.ts";
import { schema } from "./schema.ts";
import { BatchAttrStep } from "./steps.ts";

const { nodes } = schema;

// ---- the tags of one HTML block ----------------------------------------------------------------

export type BlockTags = {
  /** The `</details>` tags that close nothing in the block, in order: for each, whether nothing that renders follows it in the block (it can be hidden with the section). */
  closes: boolean[];
  /** The `<details>` tags still open at the block's end (at most one is used): their place among the block's `<details>` elements, and the `open` attribute. */
  opens: { ordinal: number; open: boolean }[];
  /** How many `<details>` elements the block has. */
  total: number;
  /** Where each unmatched close ends and the unmatched open starts, in the source (for the export, which splits there). */
  closeEnds: number[];
  openStart: number | null;
};

/** An open tag as CommonMark and HTML read it: name, attributes (quoted values may hold `>`), end. */
const OPEN_TAG = /<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/y;
/** A close tag; the HTML parser also reads one with attributes (`</details class=x>`), and so does this. */
const CLOSE_TAG = /<\/([a-zA-Z][a-zA-Z0-9-]*)(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/y;
/** Elements whose content is text to the HTML parser: tags inside them are not tags. */
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"]);
const OPEN_ATTR = /(?:^|\s)open(?=\s*=|\s|$)/i;

const tagCache = new Map<string, BlockTags>();

/** The `<details>` tags of an HTML block's source. */
export function detailsTags(src: string): BlockTags {
  const hit = tagCache.get(src);
  if (hit) return hit;
  const stack: { ordinal: number; open: boolean; start: number }[] = [];
  const closes: number[] = [];
  let total = 0;
  let i = 0;
  while ((i = src.indexOf("<", i)) >= 0) {
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    CLOSE_TAG.lastIndex = i;
    const c = CLOSE_TAG.exec(src);
    if (c) {
      if (c[1].toLowerCase() === "details") {
        if (stack.length) stack.pop();
        else closes.push(CLOSE_TAG.lastIndex);
      }
      i = CLOSE_TAG.lastIndex;
      continue;
    }
    OPEN_TAG.lastIndex = i;
    const o = OPEN_TAG.exec(src);
    if (o) {
      const name = o[1].toLowerCase();
      if (name === "details") stack.push({ ordinal: total++, open: OPEN_ATTR.test(o[2]), start: i });
      i = OPEN_TAG.lastIndex;
      if (RAW_TEXT.has(name)) {
        const end = src.toLowerCase().indexOf(`</${name}`, i);
        if (end < 0) break;
        i = end;
      }
      continue;
    }
    i++;
  }
  const rest = (at: number) => src.slice(at).replace(/<\/details\b[^>]*>/gi, "").trim() === "";
  const tags: BlockTags = {
    closes: closes.map(rest),
    opens: stack.map(({ ordinal, open }) => ({ ordinal, open })),
    total,
    closeEnds: closes,
    openStart: stack.length === 1 ? stack[0].start : null,
  };
  if (tagCache.size > 2000) tagCache.clear();
  tagCache.set(src, tags);
  return tags;
}

// ---- the sections of a document -------------------------------------------------------------------

export type Section = {
  /** The opening block's position. */
  open: number;
  /** The closing block's position and end. */
  close: number;
  closeEnd: number;
  /** Nothing of the closing block renders after its `</details>`: it is hidden with the content. */
  hideClose: boolean;
  /** `<details open>`. */
  defaultOpen: boolean;
};

/** Containers whose blocks can pair (blocks of their own; not tables, not text). */
const CONTAINERS = new Set(["doc", "blockquote", "alert", "bullet_list", "ordered_list", "list_item", "footnote_def"]);

/** The sections of `doc`, in the order their closing blocks come (inner ones first). */
export function findSections(doc: PMNode): Section[] {
  const out: Section[] = [];
  const visit = (parent: PMNode, start: number) => {
    const stack: { pos: number; open: boolean }[] = [];
    parent.forEach((child, offset) => {
      const pos = start + offset;
      if (child.type === nodes.html_block) {
        const tags = detailsTags(child.attrs.src);
        for (const hide of tags.closes) {
          const s = stack.pop();
          if (s) out.push({ open: s.pos, close: pos, closeEnd: pos + child.nodeSize, hideClose: hide, defaultOpen: s.open });
        }
        // A block that leaves more than one <details> open is not paired (a known gap).
        if (tags.opens.length === 1) stack.push({ pos, open: tags.opens[0].open });
        else if (tags.opens.length > 1) stack.length = 0;
      } else if (CONTAINERS.has(child.type.name)) visit(child, pos + 1);
    });
  };
  visit(doc, 0);
  return out;
}

// ---- the fold state ---------------------------------------------------------------------------------

export type DetailsState = {
  sections: Section[];
  /** Sections the user (or Find) opened or folded, by their opening block's position. */
  toggled: Map<number, boolean>;
  deco: DecorationSet;
};

export const detailsKey = new PluginKey<DetailsState>("details");



type Meta = { pos: number; open: boolean };

export const isOpen = (st: DetailsState, s: Section): boolean => st.toggled.get(s.open) ?? s.defaultOpen;

/** What a folded section hides: from its opening block's end to its closing block's end (or start, when the closing block shows more). */
function hiddenRange(doc: PMNode, s: Section): { from: number; to: number } {
  const opener = doc.nodeAt(s.open);
  return { from: s.open + (opener?.nodeSize ?? 1), to: s.hideClose ? s.closeEnd : s.close };
}

/** The folded ranges, outermost first, each with its opening block. */
export function foldedRanges(st: DetailsState, doc: PMNode): { opener: number; from: number; to: number }[] {
  return st.sections
    .filter((s) => !isOpen(st, s))
    .map((s) => ({ opener: s.open, ...hiddenRange(doc, s) }))
    .sort((a, b) => a.from - b.from || b.to - a.to);
}

function decorations(doc: PMNode, sections: Section[], toggled: Map<number, boolean>): DecorationSet {
  if (sections.length === 0) return DecorationSet.empty;
  const st = { sections, toggled, deco: DecorationSet.empty };
  const out: Decoration[] = [];
  for (const s of sections) {
    const opener = doc.nodeAt(s.open);
    const closer = doc.nodeAt(s.close);
    if (!opener || !closer) continue;
    const open = isOpen(st, s);
    out.push(Decoration.node(s.open, s.open + opener.nodeSize, { class: "md-details-head" }, { mdFold: open }));
    out.push(Decoration.node(s.close, s.closeEnd, { class: "md-details-end" }, { mdEnd: true }));
    if (open) continue;
    const { from, to } = hiddenRange(doc, s);
    doc.nodesBetween(from, to, (node, pos) => {
      if (pos >= from && pos + node.nodeSize <= to) {
        out.push(Decoration.node(pos, pos + node.nodeSize, { class: "md-fold-hidden" }, { mdHidden: true }));
        return false;
      }
      return true;
    });
  }
  return DecorationSet.create(doc, out);
}

/** Does a document range hold an HTML block? */
function holdsHtml(doc: PMNode, from: number, to: number): boolean {
  let found = false;
  doc.nodesBetween(from, Math.min(to, doc.content.size), (n) => {
    if (found) return false;
    if (n.type === nodes.html_block) found = true;
    return !n.isTextblock;
  });
  return found;
}

/** May the transaction have changed the pairing? Only when it touches an HTML block (typing elsewhere does not). */
function touchesHtml(tr: Transaction): boolean {
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i];
    const before = tr.docs[i];
    const after = i + 1 < tr.docs.length ? tr.docs[i + 1] : tr.doc;
    let hit = false;
    let ranges = 0;
    step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
      ranges++;
      if (!hit && (holdsHtml(before, oldStart, oldEnd) || holdsHtml(after, newStart, newEnd))) hit = true;
    });
    if (hit) return true;
    // A step that moves nothing but may change a node (an attribute step): look again. A rebase only
    // changes source ids.
    if (ranges === 0 && !(step instanceof BatchAttrStep)) return true;
  }
  return false;
}

/** The sections after a transaction that does not touch an HTML block: their positions mapped. */
function mapSections(tr: Transaction, sections: Section[]): Section[] | null {
  const out: Section[] = [];
  for (const s of sections) {
    const open = tr.mapping.map(s.open, 1);
    const close = tr.mapping.map(s.close, 1);
    const closeEnd = tr.mapping.map(s.closeEnd, -1);
    if (tr.doc.nodeAt(open)?.type !== nodes.html_block || tr.doc.nodeAt(close)?.type !== nodes.html_block) return null;
    out.push({ ...s, open, close, closeEnd });
  }
  return out;
}

/** Is the selection inside what a folded section hides (a Find match, an undo)? Its sections, outermost first. */
function selectionInside(st: DetailsState, state: { doc: PMNode; selection: Selection }): Section[] {
  const { from, to } = state.selection;
  const node = state.selection instanceof NodeSelection;
  const hit: Section[] = [];
  for (const s of st.sections) {
    if (isOpen(st, s)) continue;
    const r = hiddenRange(state.doc, s);
    const inside = (p: number) => p > r.from && p < r.to;
    if (inside(from) || inside(to) || (node && from >= r.from && to <= r.to)) hit.push(s);
  }
  return hit;
}

export const detailsPlugin: Plugin<DetailsState> = new Plugin<DetailsState>({
  key: detailsKey,
  state: {
    init(_c, state) {
      const sections = findSections(state.doc);
      const toggled = new Map<number, boolean>();
      return { sections, toggled, deco: decorations(state.doc, sections, toggled) };
    },
    apply(tr, st, _old, state) {
      const meta = tr.getMeta(detailsKey) as Meta | undefined;
      if (!tr.docChanged && !meta && !tr.selectionSet) return st;
      let { sections, toggled } = st;
      let changed = false;
      /** No HTML block was touched: the same sections, moved; their decorations are moved too. */
      let remapped = false;
      if (tr.docChanged) {
        const mapped = touchesHtml(tr) ? null : mapSections(tr, sections);
        remapped = mapped !== null;
        sections = mapped ?? findSections(tr.doc);
        const kept = new Map<number, boolean>();
        // An opening block replaced in place (edited as source) keeps its position, so its state.
        for (const [pos, open] of toggled) kept.set(tr.mapping.map(pos, 1), open);
        // Only sections that still exist keep their state; a new pair starts as its tag says.
        const opens = new Set(sections.map((s) => s.open));
        toggled = new Map([...kept].filter(([pos]) => opens.has(pos)));
        changed = true;
      }
      if (meta) {
        toggled = new Map(toggled);
        toggled.set(meta.pos, meta.open);
        changed = true;
      }
      // A selection put inside a folded section (Find, undo, the raw view's caret) opens it, and so does
      // a single Replace there (its range in the meta `REVEAL_META`).
      const inside = selectionInside({ sections, toggled, deco: st.deco }, state);
      const reveal = tr.getMeta(REVEAL_META) as { from: number; to: number } | undefined;
      if (reveal) {
        for (const s of sections) {
          if (isOpen({ sections, toggled, deco: st.deco }, s)) continue;
          const r = hiddenRange(state.doc, s);
          if (reveal.from > r.from && reveal.from < r.to && !inside.includes(s)) inside.push(s);
        }
      }
      if (inside.length) {
        toggled = new Map(toggled);
        for (const s of inside) toggled.set(s.open, true);
        changed = true;
      }
      if (!changed) return st;
      // Typing (no HTML block touched, no fold changed) moves the decorations instead of making them
      // anew, so ProseMirror compares no block's decorations again (F-10).
      const rebuild = !!meta || inside.length > 0 || (tr.docChanged && !remapped);
      const deco = rebuild ? decorations(state.doc, sections, toggled) : tr.docChanged ? st.deco.map(tr.mapping, tr.doc) : st.deco;
      return { sections, toggled, deco };
    },
  },
  props: {
    decorations: (state) => detailsKey.getState(state)?.deco,
    handleKeyDown: (view, e) => onKey(view, e),
  },
});

/** The section whose opening block is at `pos`, with its state. */
export function sectionAt(state: EditorState, pos: number): (Section & { isOpen: boolean }) | null {
  const st = detailsKey.getState(state);
  const s = st?.sections.find((x) => x.open === pos);
  return st && s ? { ...s, isOpen: isOpen(st, s) } : null;
}

/**
 * Opens or folds the section whose opening block is at `pos` (a click on its summary, Enter or Space
 * on its block). Not an edit: no step, not in the history. Folding with the selection inside puts it
 * on the opening block.
 */
export function toggleSection(pos: number, open?: boolean): Command {
  return (state, dispatch) => {
    const s = sectionAt(state, pos);
    if (!s) return false;
    const next = open ?? !s.isOpen;
    const tr = state.tr.setMeta(detailsKey, { pos, open: next } satisfies Meta).setMeta("addToHistory", false);
    if (!next) {
      const r = hiddenRange(state.doc, s);
      const { from, to } = state.selection;
      if ((from >= r.from && from <= r.to) || (to > r.from && to <= r.to)) tr.setSelection(NodeSelection.create(state.doc, pos));
    }
    dispatch?.(tr);
    return true;
  };
}

// ---- keys at a folded section's edges --------------------------------------------------------------------

/** The event a selected HTML block's node view answers (cancels) when it opened or folded its `<details>`. */
export const TOGGLE_DETAILS = "mdedit-toggle-details";

/**
 * Enter or Space on a selected HTML block that shows a `<details>` (a section's opening block, or one
 * holding both tags): opens or folds it, as Enter and Space do on a summary. F2 still edits the
 * source; Enter no longer adds a paragraph after such a block (it would land in a folded section).
 */
function toggleSelected(view: EditorView, e: KeyboardEvent): boolean {
  if ((e.key !== "Enter" && e.key !== " ") || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  const sel = view.state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type !== nodes.html_block || detailsTags(sel.node.attrs.src).total === 0) return false;
  const dom = view.nodeDOM(sel.from);
  return !!dom && !dom.dispatchEvent(new Event(TOGGLE_DETAILS, { cancelable: true }));
}

/** The outermost folded range that holds `sel` (from–to inside it), or null. */
function foldedAround(st: DetailsState, doc: PMNode, sel: Selection): { opener: number; from: number; to: number } | null {
  for (const r of foldedRanges(st, doc)) if (sel.from >= r.from && sel.to <= r.to) return r;
  return null;
}

/**
 * The arrow keys go over a folded section (Up/Down, Left/Right): where ProseMirror would step into
 * its hidden content, the selection goes to the block after it, or (backwards) to its opening block.
 * Backspace at the start of the block after a folded section selects the opening block (as it
 * selects any block before it), not a hidden one.
 */
function onKey(view: EditorView, e: KeyboardEvent): boolean {
  if (toggleSelected(view, e)) return true;
  const st = detailsKey.getState(view.state);
  if (!st || st.sections.length === 0 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  const dir = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "Backspace" ? -1 : 0;
  if (!dir || !st.sections.some((s) => !isOpen(st, s))) return false;
  const { state } = view;
  const sel = state.selection;
  const doc = state.doc;
  let $start;
  if (e.key === "Backspace") {
    if (!(sel instanceof TextSelection) || !sel.empty || sel.$from.parentOffset > 0) return false;
    $start = doc.resolve(sel.$from.before());
  } else if (sel instanceof NodeSelection) {
    $start = dir > 0 ? sel.$to : sel.$from;
  } else {
    if (!sel.empty) return false;
    const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
    if (!view.endOfTextblock(vertical ? (dir > 0 ? "down" : "up") : dir > 0 ? "right" : "left")) return false;
    if (!sel.$from.parent.inlineContent) return false;
    $start = doc.resolve(dir > 0 ? sel.$from.after() : sel.$from.before());
  }
  const target = Selection.findFrom($start, dir);
  if (!target) return false;
  const r = foldedAround(st, doc, target);
  if (!r) return false;
  let next: Selection | null = dir > 0 ? Selection.findFrom(doc.resolve(r.to), 1) : NodeSelection.create(doc, r.opener);
  next ??= NodeSelection.create(doc, r.opener);
  view.dispatch(state.tr.setSelection(next).scrollIntoView());
  return true;
}
