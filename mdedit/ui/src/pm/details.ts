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
// The node view still renders each HTML block on its own through the sanitizer (`nodeviews`). A block
// opens a section only when its sanitized HTML has that `<details>`, with a `<summary>` first (review
// of M15, S2): a section that cannot be opened is never hidden.
//
// The pairing follows the HTML parser where it is cheap to: tags are matched within one container
// (the document, a quote, a list item…), inner pairs close first, a `</details>` with nothing open is
// ignored by the pairing (it keeps today's chip), and a `<details>` never closed in its container is
// not a section (it shows as today; on GitHub it would fold the rest of its container).

import type { Node as PMNode } from "prosemirror-model";
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from "prosemirror-state";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { isHistoryTransaction } from "prosemirror-history";
import { ReplaceAroundStep } from "prosemirror-transform";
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
  /** How many `<details>` tags the source leaves open (before the sanitizer check). */
  unclosed: number;
};

const NONE: BlockTags = Object.freeze({ closes: [], opens: [], total: 0, closeEnds: [], openStart: null, unclosed: 0 }) as BlockTags;

/** Elements whose content is text to the HTML parser: tags inside them are not tags. */
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"]);

const isWs = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12;
const isAlpha = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isDigit = (c: number) => c >= 48 && c <= 57;
/** CommonMark's attribute name: `[A-Za-z_:][A-Za-z0-9_.:-]*` (so no `<`: a failed tag never runs on past the next one). */
const attrStart = (c: number) => isAlpha(c) || c === 95 || c === 58;
const attrChar = (c: number) => attrStart(c) || isDigit(c) || c === 46 || c === 45;
/** Characters an unquoted attribute value cannot hold: white space, `"'=<>` and the backquote. */
const unquotedStop = (c: number) => isWs(c) || c === 34 || c === 39 || c === 61 || c === 60 || c === 62 || c === 96;

/**
 * A tag whose name starts at `at` (after `<` or `</`): the end of its name and of the tag, and where
 * its attributes are, or null. Linear: a quoted value jumps to its closing quote, and a quote with
 * none after it ends the attempt at once (review of M15, S1).
 */
function tagAt(src: string, at: number, lastQuote: { dq: number; sq: number }): { nameEnd: number; end: number } | null {
  const n = src.length;
  if (at >= n || !isAlpha(src.charCodeAt(at))) return null;
  let j = at + 1;
  while (j < n && (isAlpha(src.charCodeAt(j)) || isDigit(src.charCodeAt(j)) || src.charCodeAt(j) === 45)) j++;
  const nameEnd = j;
  for (;;) {
    let k = j;
    while (k < n && isWs(src.charCodeAt(k))) k++;
    const c = src.charCodeAt(k);
    if (c === 62) return { nameEnd, end: k + 1 };
    if (c === 47 && src.charCodeAt(k + 1) === 62) return { nameEnd, end: k + 2 };
    if (k === j || k >= n || !attrStart(c)) return null;
    let a = k + 1;
    while (a < n && attrChar(src.charCodeAt(a))) a++;
    j = a;
    let e = a;
    while (e < n && isWs(src.charCodeAt(e))) e++;
    if (src.charCodeAt(e) !== 61) continue;
    let v = e + 1;
    while (v < n && isWs(src.charCodeAt(v))) v++;
    const q = src.charCodeAt(v);
    if (q === 34 || q === 39) {
      if (v >= (q === 34 ? lastQuote.dq : lastQuote.sq)) return null;
      j = src.indexOf(q === 34 ? '"' : "'", v + 1) + 1;
    } else {
      let u = v;
      while (u < n && !unquotedStop(src.charCodeAt(u))) u++;
      if (u === v) return null;
      j = u;
    }
  }
}

/** The `open` attribute among a tag's attributes (the text between its name and its end). */
const OPEN_ATTR = /(?:^|\s)open(?=\s*=|\s|\/|$)/i;

/**
 * What the sanitizer makes of a block: its `<details>` elements, and for each whether it can open a
 * section: a `<summary>` first, at the top of the block (inside no other element, so in no other
 * `<details>`: re-review of M15, L-b) and last there, as the export needs it.
 */
export type DetailsCheck = (src: string) => { total: number; canOpen: boolean[] };

let check: DetailsCheck | null = null;
const tagCache = new Map<string, BlockTags>();

/**
 * The window's check of a block against its sanitized HTML (S2). Without one (the unit tests of the
 * scanner alone) the source decides.
 */
export function setDetailsCheck(c: DetailsCheck | null): void {
  check = c;
  tagCache.clear();
}

/** A check through `sanitize` on `doc` (an inert template: nothing loads). */
export function detailsCheckFor(doc: Document, sanitize: (html: string) => string): DetailsCheck {
  return (src) => {
    const t = doc.createElement("template");
    t.innerHTML = sanitize(src);
    const all = [...t.content.querySelectorAll("details")];
    return { total: all.length, canOpen: all.map((d) => d.parentNode === t.content && lastAtTop(d) && summaryFirst(d)) };
  };
}

/** Nothing but white space follows the element among its siblings. */
function lastAtTop(d: Element): boolean {
  for (let n = d.nextSibling; n; n = n.nextSibling) if (n.nodeType !== 3 || n.textContent?.trim()) return false;
  return true;
}

/** The element's first child that is not white space is a `<summary>`. */
export function summaryFirst(d: Element): boolean {
  for (const c of d.childNodes) {
    if (c.nodeType === 3 && !c.textContent?.trim()) continue;
    return c.nodeType === 1 && (c as Element).localName === "summary";
  }
  return false;
}

/** The `<details>` tags of an HTML block's source. */
export function detailsTags(src: string): BlockTags {
  if (!/<\/?details/i.test(src)) return NONE;
  const hit = tagCache.get(src);
  if (hit) return hit;
  const n = src.length;
  const lastQuote = { dq: src.lastIndexOf('"'), sq: src.lastIndexOf("'") };
  let lower: string | null = null;
  const stack: { ordinal: number; open: boolean; start: number }[] = [];
  const closes: number[] = [];
  /** Every `</details>` tag, matched or not (what is not content after a close). */
  const closeSpans: [number, number][] = [];
  let total = 0;
  let i = 0;
  while ((i = src.indexOf("<", i)) >= 0) {
    const c1 = src.charCodeAt(i + 1);
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    // `<!…>`, `<?…>` and `</` without a name are bogus comments up to the next `>` (CDATA too, outside
    // SVG and MathML).
    if (c1 === 33 || c1 === 63 || (c1 === 47 && !isAlpha(src.charCodeAt(i + 2)))) {
      const end = src.indexOf(">", i + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    if (c1 === 47) {
      const t = tagAt(src, i + 2, lastQuote);
      if (!t) {
        i++;
        continue;
      }
      if (t.nameEnd - i - 2 === 7 && src.slice(i + 2, t.nameEnd).toLowerCase() === "details") {
        closeSpans.push([i, t.end]);
        if (stack.length) stack.pop();
        else closes.push(t.end);
      }
      i = t.end;
      continue;
    }
    const t = tagAt(src, i + 1, lastQuote);
    if (!t) {
      i++;
      continue;
    }
    const name = src.slice(i + 1, t.nameEnd).toLowerCase();
    if (name === "details") stack.push({ ordinal: total++, open: OPEN_ATTR.test(src.slice(t.nameEnd, t.end - 1)), start: i });
    i = t.end;
    if (RAW_TEXT.has(name)) {
      // ASCII lower case only, once: the same length as the source.
      lower ??= src.replace(/[A-Z]+/g, (s) => s.toLowerCase());
      const end = lower.indexOf(`</${name}`, i);
      if (end < 0) break;
      i = end;
    }
  }
  // Where the block's last content ends (white space and `</details>` tags are not content): one
  // backward pass.
  let last = n;
  for (let s = closeSpans.length - 1; ; ) {
    if (s >= 0 && closeSpans[s][1] === last) last = closeSpans[s--][0];
    else if (last > 0 && isWs(src.charCodeAt(last - 1))) last--;
    else break;
    while (s >= 0 && closeSpans[s][1] > last) s--;
  }
  let opens = stack.map(({ ordinal, open }) => ({ ordinal, open }));
  // The sanitized block must have that <details>, with its summary first (S2).
  if (opens.length === 1 && check) {
    const seen = check(src);
    if (seen.total !== total || !seen.canOpen[opens[0].ordinal]) opens = [];
  }
  const tags: BlockTags = {
    closes: closes.map((at) => at >= last),
    opens,
    total,
    closeEnds: closes,
    openStart: opens.length === 1 ? stack[0].start : null,
    unclosed: stack.length,
  };
  if (tagCache.size > 2000) tagCache.clear();
  tagCache.set(src, tags);
  return tags;
}

// ---- the sections of a document -------------------------------------------------------------------

export type Section = {
  /** The opening block's position and end. */
  open: number;
  openEnd: number;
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
    const stack: { pos: number; end: number; open: boolean }[] = [];
    parent.forEach((child, offset) => {
      const pos = start + offset;
      if (child.type === nodes.html_block) {
        const tags = detailsTags(child.attrs.src);
        for (const hide of tags.closes) {
          const s = stack.pop();
          if (s) out.push({ open: s.pos, openEnd: s.end, close: pos, closeEnd: pos + child.nodeSize, hideClose: hide, defaultOpen: s.open });
        }
        // A block that leaves more than one <details> open is not paired (a known gap).
        if (tags.opens.length === 1) stack.push({ pos, end: pos + child.nodeSize, open: tags.opens[0].open });
        else if (tags.opens.length > 1) stack.length = 0;
      } else if (CONTAINERS.has(child.type.name)) visit(child, pos + 1);
    });
  };
  visit(doc, 0);
  return out;
}

/// ---- the fold state ---------------------------------------------------------------------------------
//
// Two decoration sets (review of M15, M1). `deco` names every block a folded section hides, with the
// folded sections around it: a lookup (Find, the arrow keys), never drawn. `view` is what the view
// draws: the hidden blocks that are not source blocks. Source blocks (HTML, formulas, diagrams…) and
// the opening and closing blocks take their part from this state in their node views
// (`detailsRole`). ProseMirror compares every top-level decoration with every top-level block at each
// key, so fewer decorations there keep typing fast with thousands of sections.

export type DetailsState = {
  sections: Section[];
  /** Sections the user (or Find) opened or folded, by their opening block's position. */
  toggled: Map<number, boolean>;
  /**
   * The state of sections that went (a tag deleted), by where their opening block was, with its source:
   * the same opening block coming back there (Ctrl+Z) takes it again (review of M15, L1). Mapped
   * through typing too (re-review, L-a).
   */
  gone: Map<number, { open: boolean; src: string }>;
  deco: DecorationSet;
  view: DecorationSet;
  /** Counts the changes of the sections or their state (not typing): node views look again. */
  version: number;
  /** Where the last such change was (null: anywhere, the pairing was made anew). */
  changed: [number, number][] | null;
};

export const detailsKey = new PluginKey<DetailsState>("details");

type Meta = { pos: number; open: boolean };

export const isOpen = (st: { toggled: Map<number, boolean> }, s: Section): boolean => st.toggled.get(s.open) ?? s.defaultOpen;

/** What a folded section hides: from its opening block's end to its closing block's end (or start, when the closing block shows more). */
function hiddenRange(s: Section): { from: number; to: number } {
  return { from: s.openEnd, to: s.hideClose ? s.closeEnd : s.close };
}

/** The folded ranges, outermost first, each with its opening block. */
export function foldedRanges(st: DetailsState, _doc?: PMNode): { opener: number; from: number; to: number }[] {
  return st.sections
    .filter((s) => !isOpen(st, s))
    .map((s) => ({ opener: s.open, ...hiddenRange(s) }))
    .sort((a, b) => a.from - b.from || b.to - a.to);
}

type Fold = { opener: number; from: number; to: number };
/**
 * A hidden block's decoration names the folded sections around it by their place in `sections`, never
 * by position: mapping moves a decoration's own ends but not the numbers in its spec, and typing maps
 * `sections` in place, keeping their order (re-review of M15, H1).
 */
type HiddenSpec = { mdHidden: true; folds: number[]; self: boolean };

/** Blocks whose node view hides itself (`nodeviews`, SourceBlockView). */
const SELF_HIDING = new Set(["html_block", "math_block", "diagram", "front_matter", "link_defs", "raw_block"]);

/**
 * The blocks folded sections hide between `lo` and `hi`. One walk over the containers' blocks with the
 * folded ranges in order (no lookup per section); a hidden block names every folded section around it.
 */
function decoList(doc: PMNode, sections: Section[], toggled: Map<number, boolean>, lo: number, hi: number): Decoration[] {
  const out: Decoration[] = [];
  const ranges: { i: number; from: number; to: number }[] = [];
  sections.forEach((s, i) => {
    if (s.open >= lo && s.closeEnd <= hi && !isOpen({ toggled }, s)) ranges.push({ i, ...hiddenRange(s) });
  });
  if (!ranges.length) return out;
  ranges.sort((x, y) => x.from - y.from || y.to - x.to);
  let next = 0;
  let active: { i: number; from: number; to: number }[] = [];
  const visit = (parent: PMNode, start: number) => {
    parent.forEach((child, offset) => {
      if (next >= ranges.length && active.length === 0) return;
      const pos = start + offset;
      const end = pos + child.nodeSize;
      if (end <= lo || pos >= hi) return;
      while (next < ranges.length && ranges[next].from <= pos) active.push(ranges[next++]);
      if (active.some((r) => r.to <= pos)) active = active.filter((r) => r.to > pos);
      const folds = active.filter((r) => r.to >= end).map((r) => r.i);
      if (folds.length) out.push(Decoration.node(pos, end, { class: "md-fold-hidden" }, { mdHidden: true, folds, self: SELF_HIDING.has(child.type.name) } satisfies HiddenSpec));
      else if (CONTAINERS.has(child.type.name)) visit(child, pos + 1);
    });
  };
  visit(doc, 0);
  return out;
}

const drawn = (d: Decoration) => !(d.spec as HiddenSpec).self;

/** Both sets anew (after the pairing changed). */
function decorations(doc: PMNode, sections: Section[], toggled: Map<number, boolean>): { deco: DecorationSet; view: DecorationSet } {
  const list = sections.length ? decoList(doc, sections, toggled, 0, doc.content.size) : [];
  // (ProseMirror empties the array it builds a set from: the drawn ones are taken first.)
  const shown = list.filter(drawn);
  return { deco: list.length ? DecorationSet.create(doc, list) : DecorationSet.empty, view: shown.length ? DecorationSet.create(doc, shown) : DecorationSet.empty };
}

/**
 * Both sets after the sections at `openers` were opened or folded: only the outermost section around
 * each is done anew (making a whole set anew is quadratic in ProseMirror for a long flat document).
 */
function redecorate(sets: { deco: DecorationSet; view: DecorationSet }, doc: PMNode, sections: Section[], toggled: Map<number, boolean>, openers: number[], regions: [number, number][] = []): { deco: DecorationSet; view: DecorationSet } {
  let { deco, view } = sets;
  for (const pos of openers) {
    const s = sections.find((x) => x.open === pos);
    if (!s) continue;
    let [lo, hi] = [s.open, s.closeEnd];
    for (const x of sections) if (x.open <= s.open && x.closeEnd >= s.closeEnd) [lo, hi] = [Math.min(lo, x.open), Math.max(hi, x.closeEnd)];
    if (!regions.some(([a, b]) => a <= lo && b >= hi)) regions.push([lo, hi]);
  }
  for (const [lo, hi] of regions) {
    const within = (set: DecorationSet) => set.find(lo, hi).filter((d) => d.from >= lo && d.to <= hi);
    const list = decoList(doc, sections, toggled, lo, hi);
    const shown = list.filter(drawn);
    deco = deco.remove(within(deco)).add(doc, list);
    view = view.remove(within(view)).add(doc, shown);
  }
  return { deco, view };
}

/**
 * The folded ranges around a range: found through the hidden blocks' lookup set (not a scan of every
 * section; M1), their positions read from the current `sections` (H1).
 */
function foldedAt(deco: DecorationSet, sections: Section[], from: number, to: number): Fold[] {
  const seen = new Set<number>();
  const out: Fold[] = [];
  for (const d of deco.find(from, to, (spec) => !!(spec as Partial<HiddenSpec>).mdHidden)) {
    for (const i of (d.spec as HiddenSpec).folds) {
      const s = sections[i];
      if (seen.has(i) || !s) continue;
      seen.add(i);
      out.push({ opener: s.open, ...hiddenRange(s) });
    }
  }
  return out;
}

const roleMaps = new WeakMap<Section[], { open: Map<number, Section>; close: Set<number> }>();

/**
 * The part of the block at `pos` (of `size`) in the sections, for its node view: the opening block's
 * state (`fold`, undefined for other blocks), whether it closes a section (`end`), and whether a
 * folded section hides it (`hidden`).
 */
export function detailsRole(state: EditorState, pos: number, size: number): { fold: boolean | undefined; end: boolean; hidden: boolean } {
  const st = detailsKey.getState(state);
  if (!st || st.sections.length === 0) return { fold: undefined, end: false, hidden: false };
  let maps = roleMaps.get(st.sections);
  if (!maps) {
    maps = { open: new Map(st.sections.map((s) => [s.open, s])), close: new Set(st.sections.map((s) => s.close)) };
    roleMaps.set(st.sections, maps);
  }
  const s = maps.open.get(pos);
  const hidden = st.deco.find(pos, pos + size).some((d) => d.from === pos && d.to === pos + size);
  return { fold: s ? isOpen(st, s) : undefined, end: maps.close.has(pos), hidden };
}

/**
 * Called after the sections or their state changed (not after typing), with where (null: anywhere):
 * the node views there look again.
 */
export const detailsListeners = new Set<(view: EditorView, where: [number, number][] | null) => void>();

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

/**
 * May the transaction have changed the pairing? When it touches an HTML block, or moves blocks into
 * or out of a container (a wrap, a lift: review of M15, M2). Typing elsewhere does not.
 */
function touchesHtml(tr: Transaction): boolean {
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i];
    if (step instanceof ReplaceAroundStep) return true;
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

/** The sections after a transaction that touches no HTML block: the same blocks, their positions mapped. */
function mapSections(tr: Transaction, sections: Section[]): Section[] {
  const m = tr.mapping;
  return sections.map((s) => ({ ...s, open: m.map(s.open, 1), openEnd: m.map(s.openEnd, -1), close: m.map(s.close, 1), closeEnd: m.map(s.closeEnd, -1) }));
}

/** The folded sections the selection is inside (a Find match, an undo), by their opening blocks. */
function selectionInside(deco: DecorationSet, sections: Section[], selection: Selection): number[] {
  const { from, to } = selection;
  const node = selection instanceof NodeSelection;
  const hit = new Set<number>();
  for (const p of [from, to]) for (const s of foldedAt(deco, sections, p, p)) if (p > s.from && p < s.to) hit.add(s.opener);
  if (node) for (const s of foldedAt(deco, sections, from, to)) if (from >= s.from && to <= s.to) hit.add(s.opener);
  return [...hit];
}

const GONE_LIMIT = 64;

export const detailsPlugin: Plugin<DetailsState> = new Plugin<DetailsState>({
  key: detailsKey,
  state: {
    init(_c, state) {
      const sections = findSections(state.doc);
      const toggled = new Map<number, boolean>();
      return { sections, toggled, gone: new Map(), ...decorations(state.doc, sections, toggled), version: 0, changed: null };
    },
    apply(tr, st, old, state) {
      const meta = tr.getMeta(detailsKey) as Meta | undefined;
      const reveal = tr.getMeta(REVEAL_META) as { from: number; to: number } | undefined;
      if (!tr.docChanged && !meta && !tr.selectionSet) return st;
      let { sections, toggled, gone } = st;
      let sets = { deco: st.deco, view: st.view };
      let changed = !!meta;
      let where: [number, number][] | null = [];
      if (tr.docChanged) {
        const m = tr.mapping;
        if (!touchesHtml(tr)) {
          // Typing: the same sections, moved, and their decorations with them (F-10, M1).
          sections = mapSections(tr, sections);
          toggled = new Map([...toggled].map(([pos, open]) => [m.map(pos, 1), open]));
          if (gone.size) gone = new Map([...gone].map(([pos, g]) => [m.map(pos, -1), g]));
          sets = { deco: sets.deco.map(m, tr.doc), view: sets.view.map(m, tr.doc) };
        } else {
          const before = sections;
          sections = findSections(tr.doc);
          const now = new Set(sections.map((s) => s.open));
          // An opening block replaced in place (edited as source) keeps its position, so its state.
          const kept = new Map<number, boolean>();
          for (const [pos, open] of toggled) {
            const at = m.map(pos, 1);
            if (now.has(at)) kept.set(at, open);
          }
          // Where a section went, its state is kept for a while (assoc -1: an undo puts the block back
          // at that position).
          const left = new Map<number, { open: boolean; src: string }>();
          for (const [pos, g] of gone) left.set(m.map(pos, -1), g);
          for (const s of before) {
            const at = m.map(s.open, -1);
            if (!now.has(m.map(s.open, 1)) && !now.has(at)) left.set(at, { open: isOpen(st, s), src: old.doc.nodeAt(s.open)?.attrs.src ?? "" });
          }
          const known = new Set(before.map((s) => m.map(s.open, 1)));
          for (const s of sections) {
            if (kept.has(s.open) || known.has(s.open)) continue;
            // The same opening block coming back takes the state it had; a pair an undo or redo makes
            // otherwise is shown open.
            const g = left.get(s.open);
            if (g && g.src === tr.doc.nodeAt(s.open)?.attrs.src) kept.set(s.open, g.open);
            else if (isHistoryTransaction(tr)) kept.set(s.open, true);
            left.delete(s.open);
          }
          while (left.size > GONE_LIMIT) left.delete(left.keys().next().value!);
          toggled = kept;
          gone = left;
          sets = decorations(state.doc, sections, toggled);
          changed = true;
          where = null;
        }
      }
      if (meta) {
        toggled = new Map(toggled);
        toggled.set(meta.pos, meta.open);
        sets = redecorate(sets, state.doc, sections, toggled, [meta.pos], where ?? []);
      }
      // A selection put inside a folded section (Find, undo, the raw view's caret) opens it, and so does
      // a single Replace there (its range in the meta `REVEAL_META`).
      const inside = selectionInside(sets.deco, sections, state.selection);
      if (reveal) for (const s of foldedAt(sets.deco, sections, reveal.from, reveal.from)) if (reveal.from > s.from && reveal.from < s.to && !inside.includes(s.opener)) inside.push(s.opener);
      if (inside.length) {
        toggled = new Map(toggled);
        for (const pos of inside) toggled.set(pos, true);
        sets = redecorate(sets, state.doc, sections, toggled, inside, where ?? []);
        changed = true;
      }
      if (sections === st.sections && toggled === st.toggled && sets.deco === st.deco && sets.view === st.view) return st;
      return { sections, toggled, gone, ...sets, version: st.version + (changed ? 1 : 0), changed: changed ? where : st.changed };
    },
  },
  view: (view) => {
    // The node views made before this plugin was added (the view is made first) take their part now.
    for (const f of detailsListeners) f(view, null);
    return {
      update(view, prev) {
        const st = detailsKey.getState(view.state);
        if (st && st.version !== detailsKey.getState(prev)?.version) for (const f of detailsListeners) f(view, st.changed);
      },
    };
  },
  props: {
    decorations: (state) => detailsKey.getState(state)?.view,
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
      const r = hiddenRange(s);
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
 * Does Enter (or Space) on the selection open or fold a `<details>` (review of M15, L2)? Only on a
 * section's opening block, or on a block holding a whole `<details>` (the node view then also wants
 * one with content). Everywhere else Enter keeps its old meaning (a paragraph after the block).
 */
export function enterToggles(state: EditorState): boolean {
  const sel = state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type !== nodes.html_block) return false;
  if (sectionAt(state, sel.from)) return true;
  const tags = detailsTags(sel.node.attrs.src);
  return tags.total > 0 && tags.unclosed === 0;
}

/**
 * Enter or Space on a selected section's opening block, or on a block holding a whole `<details>` with
 * content: opens or folds it, as Enter and Space do on a summary. F2 still edits the source.
 */
function toggleSelected(view: EditorView, e: KeyboardEvent): boolean {
  if ((e.key !== "Enter" && e.key !== " ") || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  if (!enterToggles(view.state)) return false;
  const dom = view.nodeDOM(view.state.selection.from);
  return !!dom && !dom.dispatchEvent(new Event(TOGGLE_DETAILS, { cancelable: true }));
}

/** The outermost folded range that holds `sel` (from–to inside it), or null. */
function foldedAround(st: DetailsState, sel: Selection): { opener: number; from: number; to: number } | null {
  let best: Fold | null = null;
  for (const s of foldedAt(st.deco, st.sections, sel.from, sel.to)) if (sel.from >= s.from && sel.to <= s.to && (!best || s.from < best.from)) best = s;
  return best && { opener: best.opener, from: best.from, to: best.to };
}

/**
 * The arrow keys go over a folded section (Up/Down, Left/Right): where ProseMirror would step into
 * its hidden content, the selection goes to the block after it, or (backwards) to its opening block.
 * Backspace at the start of the block after a folded section selects the opening block (as it
 * selects any block before it), not a hidden one. The selection `key` makes instead of ProseMirror's,
 * or null (ProseMirror's own then); `endOfTextblock` is the view's.
 */
export function keyTarget(state: EditorState, key: string, endOfTextblock: (dir: "up" | "down" | "left" | "right") => boolean): Selection | null {
  const st = detailsKey.getState(state);
  if (!st || st.sections.length === 0) return null;
  const dir = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" || key === "Backspace" ? -1 : 0;
  if (!dir || !st.sections.some((s) => !isOpen(st, s))) return null;
  const sel = state.selection;
  const doc = state.doc;
  let $start;
  if (key === "Backspace") {
    if (!(sel instanceof TextSelection) || !sel.empty || sel.$from.parentOffset > 0) return null;
    $start = doc.resolve(sel.$from.before());
  } else if (sel instanceof NodeSelection) {
    $start = dir > 0 ? sel.$to : sel.$from;
  } else {
    if (!sel.empty) return null;
    const vertical = key === "ArrowUp" || key === "ArrowDown";
    if (!endOfTextblock(vertical ? (dir > 0 ? "down" : "up") : dir > 0 ? "right" : "left")) return null;
    if (!sel.$from.parent.inlineContent) return null;
    $start = doc.resolve(dir > 0 ? sel.$from.after() : sel.$from.before());
  }
  const target = Selection.findFrom($start, dir);
  if (!target) return null;
  const r = foldedAround(st, target);
  if (!r) return null;
  const next: Selection | null = dir > 0 ? Selection.findFrom(doc.resolve(r.to), 1) : NodeSelection.create(doc, r.opener);
  return next ?? NodeSelection.create(doc, r.opener);
}

function onKey(view: EditorView, e: KeyboardEvent): boolean {
  if (toggleSelected(view, e)) return true;
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  const next = keyTarget(view.state, e.key, (d) => view.endOfTextblock(d));
  if (!next) return false;
  view.dispatch(view.state.tr.setSelection(next).scrollIntoView());
  return true;
}
