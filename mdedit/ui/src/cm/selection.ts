// The raw view's selection, painted up to each line's real end (V-9 v0.11, CR-008). CodeMirror's
// own selection layer fills every selected line but the last to the right edge of the text area;
// this one paints, per visual line, the selected text only (trailing spaces and tabs included) and
// a mark one character wide for a selected line break, so that a selected empty line shows too.
// It is drawn in place of CodeMirror's (`drawSelection()` still draws the caret and hides the
// browser's own selection); the colours stay those of `.cm-selectionBackground`.

import { StateEffect } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";
import { layer, RectangleMarker } from "@codemirror/view";
import type { EditorView, LayerMarker } from "@codemirror/view";

/** The part of one document line a selection covers: `from`..`to`, and whether its line break is selected. */
export type LinePiece = { line: number; lineFrom: number; lineTo: number; from: number; to: number; brk: boolean };

/**
 * The pieces of the selection's non-empty ranges on the document lines that meet `from`..`to` (the
 * visible part). A line break counts as selected when the range goes on past it.
 */
export function linePieces(state: EditorState, from: number, to: number): LinePiece[] {
  const out: LinePiece[] = [];
  for (const r of state.selection.ranges) {
    if (r.empty || r.to < from || r.from > to) continue;
    const start = Math.max(r.from, from);
    const end = Math.min(r.to, to);
    for (let pos = start; ; ) {
      const line = state.doc.lineAt(pos);
      const a = Math.max(r.from, line.from, from);
      const b = Math.min(r.to, line.to, to);
      const brk = r.to > line.to && line.to <= to;
      if (b > a || brk) out.push({ line: line.number, lineFrom: line.from, lineTo: line.to, from: a, to: b, brk });
      if (line.to >= end) break;
      pos = line.to + 1;
    }
  }
  return out;
}

export type Box = { left: number; right: number; top: number; bottom: number };

/** Right-to-left letters (Hebrew, Arabic, Syriac, Thaana, NKo and their presentation forms). */
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/**
 * Whether a line holds right-to-left text: its selected text is then not drawn from the position of
 * its first character to that of its last (they need not be its ends), but over the span of its
 * fragments, and its line break's mark goes at the line's visual end, its right edge (review of M13, M2).
 */
export function hasRtl(text: string): boolean {
  return RTL.test(text);
}

/**
 * Text fragments (client rectangles) grouped into visual lines: fragments that overlap vertically by
 * more than half the smaller height are on the same line. Each group spans its fragments; sorted top
 * to bottom. Empty rectangles are left out.
 */
export function visualLines(rects: Iterable<Box>): Box[] {
  const groups: Box[] = [];
  for (const r of rects) {
    if (r.right - r.left <= 0 || r.bottom - r.top <= 0) continue;
    const g = groups.find((x) => Math.min(x.bottom, r.bottom) - Math.max(x.top, r.top) > Math.min(x.bottom - x.top, r.bottom - r.top) / 2);
    if (g) {
      g.left = Math.min(g.left, r.left);
      g.right = Math.max(g.right, r.right);
      g.top = Math.min(g.top, r.top);
      g.bottom = Math.max(g.bottom, r.bottom);
    } else groups.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  }
  return groups.sort((p, q) => p.top - q.top);
}

/**
 * The band of the block (a document line, `top`..`top + height`) that a visual line at height `mid`
 * is in, when the block holds `count` visual lines of equal height.
 */
export function band(top: number, height: number, count: number, mid: number): { top: number; height: number } {
  const h = height / Math.max(1, count);
  const i = Math.max(0, Math.min(count - 1, Math.floor((mid - top) / h)));
  return { top: top + i * h, height: h };
}

/** The client rectangles of the text from `from` to `to` (one document line), or none when it is not drawn. */
function textRects(view: EditorView, from: number, to: number): Box[] {
  if (to <= from) return [];
  try {
    const a = view.domAtPos(from);
    const b = view.domAtPos(to);
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    return visualLines(range.getClientRects());
  } catch {
    return [];
  }
}

const CLASS = "cm-selectionBackground";
/** A line longer than this (characters) is measured only where it is visible. */
const LONG = 4000;

/**
 * Views whose last drawing cut a long line to the visible part of the pane: scrolling inside such a
 * line changes no viewport, so a scroll draws it again (review of M13, M1).
 */
const clipped = new WeakSet<EditorView>();
/** Draws the selection again (a scroll inside a long line that was cut). */
const redraw = StateEffect.define<null>();

/** The markers of the selection in the visible part of `view` (in the layer's coordinates). */
export function selectionMarkers(view: EditorView): LayerMarker[] {
  const out: LayerMarker[] = [];
  clipped.delete(view);
  const scroller = view.scrollDOM.getBoundingClientRect();
  const baseLeft = scroller.left - view.scrollDOM.scrollLeft * view.scaleX;
  const baseTop = scroller.top - view.scrollDOM.scrollTop * view.scaleY;
  const mark = view.defaultCharacterWidth * view.scaleX;
  const docTop = view.documentTop;
  const push = (left: number, right: number, b: { top: number; height: number }) => out.push(new RectangleMarker(CLASS, left - baseLeft, b.top - baseTop, Math.max(0, right - left), b.height));
  // The document positions at the visible top and bottom of the pane: a very long wrapped line is
  // measured only there (CodeMirror draws such a line whole).
  const content = view.contentDOM.getBoundingClientRect();
  const visTop = view.posAtCoords({ x: content.left + 1, y: Math.max(scroller.top, content.top) }, false);
  const visBottom = view.posAtCoords({ x: content.right - 1, y: Math.min(scroller.bottom, content.bottom) - 1 }, false);
  for (const vr of view.visibleRanges) {
    for (const p of linePieces(view.state, vr.from, vr.to)) {
      const block = view.lineBlockAt(p.lineFrom);
      const top = docTop + block.top * view.scaleY;
      const height = block.height * view.scaleY;
      const wrapped = view.lineWrapping && block.height > view.defaultLineHeight * 1.5;
      if (!wrapped) {
        // One visual line: the ends of the selected text, and the line break's mark joined to it.
        const end = p.brk && p.to === p.lineTo ? mark : 0;
        if (hasRtl(view.state.doc.sliceString(p.lineFrom, Math.min(p.lineTo, p.lineFrom + LONG)))) {
          // Bidirectional text: the span of the selected fragments; the mark at the line's right end.
          const [g] = visualLines(textRects(view, p.from, p.to));
          if (g) push(g.left, g.right, { top, height });
          if (end) {
            const [line] = visualLines(textRects(view, p.lineFrom, p.lineTo));
            const c = line ? null : (view.coordsAtPos(p.lineTo, -1) ?? view.coordsAtPos(p.lineTo, 1));
            const x = line ? line.right : c?.left;
            if (x !== undefined) push(x, x + end, { top, height });
          }
          continue;
        }
        if (p.to > p.from) {
          const a = view.coordsAtPos(p.from, 1);
          const b = view.coordsAtPos(p.to, -1);
          if (a && b) push(a.left, b.right + end, { top, height });
        } else if (end) {
          const c = view.coordsAtPos(p.lineTo, -1) ?? view.coordsAtPos(p.lineTo, 1);
          if (c) push(c.left, c.left + end, { top, height });
        }
        continue;
      }
      // Wrapped: how many visual lines it has, each a band of equal height. A long line is not
      // measured whole: its visual lines have the default height (plain monospace text), and only
      // its visible part is drawn.
      const long = p.lineTo - p.lineFrom > LONG;
      const count = long ? Math.max(1, Math.round(block.height / view.defaultLineHeight)) : Math.max(1, textRects(view, p.lineFrom, p.lineTo).length);
      const from = long ? Math.max(p.from, Math.min(p.to, visTop - 200)) : p.from;
      const to = long ? Math.min(p.to, Math.max(from, visBottom + 200)) : p.to;
      if (from > p.from || to < p.to) clipped.add(view);
      const lines = textRects(view, from, to);
      // The line break: one character wide, after the line's last character, joined to its visual line.
      const brk = p.brk && to === p.lineTo;
      lines.forEach((g, i) => push(g.left, g.right + (brk && i === lines.length - 1 ? mark : 0), band(top, height, count, (g.top + g.bottom) / 2)));
      if (brk && !lines.length) {
        const c = view.coordsAtPos(p.lineTo, -1) ?? view.coordsAtPos(p.lineTo, 1);
        if (c) push(c.left, c.left + mark, band(top, height, count, (c.top + c.bottom) / 2));
      }
    }
  }
  return out;
}

/** The layer (below the text, like CodeMirror's own selection layer). */
const scrolls = new WeakMap<EditorView, () => void>();

export const lineEndSelection = layer({
  above: false,
  class: "md-selectionLayer",
  markers: selectionMarkers,
  update: (u) => u.docChanged || u.selectionSet || u.viewportChanged || u.geometryChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(redraw))),
  // A scroll while a long line is cut: drawn again once per frame (an effect only: no change, no history).
  mount: (_layer, view) => {
    let queued = false;
    const onScroll = () => {
      if (queued || !clipped.has(view)) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (clipped.has(view) && view.dom.isConnected) view.dispatch({ effects: redraw.of(null) });
      });
    };
    scrolls.set(view, onScroll);
    view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
  },
  destroy: (_layer, view) => {
    const onScroll = scrolls.get(view);
    if (onScroll) view.scrollDOM.removeEventListener("scroll", onScroll);
    scrolls.delete(view);
  },
});
