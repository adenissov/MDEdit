// BUG-008 (MD-4 v0.13): a `<details>` HTML block, the Markdown blocks after it and the matching
// `</details>` block are one section of the formatted view that folds like GitHub's. These tests
// cover the matching (pairs, nested, unclosed, a stray close, a one-block pair, `open`) and the fold
// state (display only: no step, no undo entry). Clicks, keys, Find and typing are checked in the app
// (e2e run15).
import { history, undo, undoDepth } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import { AllSelection, EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import { detailsKey, detailsPlugin, detailsTags, findSections, foldedRanges, sectionAt, toggleSection } from "./pm/details";
import { findReplace } from "./commands";
import { schema } from "./pm/schema";

const p = (t: string) => schema.node("paragraph", null, t ? [schema.text(t)] : []);
const html = (src: string) => schema.node("html_block", { src });
const doc = (...blocks: PMNode[]) => schema.node("doc", null, blocks);
const OPEN = "<details>\n<summary>▸ Why this</summary>";
const CLOSE = "</details>";
const state = (d: PMNode) => EditorState.create({ doc: d, plugins: [history(), detailsPlugin] });
/** The positions of the top-level blocks. */
const starts = (d: PMNode) => {
  const out: number[] = [];
  d.forEach((_c, off) => out.push(off));
  return out;
};
const hiddenNames = (s: EditorState) =>
  (detailsKey.getState(s)!.deco.find() as { from: number; spec: { mdHidden?: boolean } }[]).filter((x) => x.spec.mdHidden).map((x) => s.doc.nodeAt(x.from)!.textContent || s.doc.nodeAt(x.from)!.attrs.src);

describe("detailsTags: the <details> tags of one HTML block", () => {
  it("an opening block: one open tag, unclosed", () => {
    const t = detailsTags(OPEN);
    expect(t.closes).toEqual([]);
    expect(t.opens).toEqual([{ ordinal: 0, open: false }]);
    expect(t.total).toBe(1);
  });

  it("a closing block: one close, nothing renders after it", () => {
    expect(detailsTags("</details>")).toMatchObject({ closes: [true], opens: [], total: 0 });
    expect(detailsTags("</DETAILS >\n")).toMatchObject({ closes: [true], opens: [] });
    expect(detailsTags('</details class="x">').closes).toEqual([true]);
    // Content before the close is inside the section; content after it is not.
    expect(detailsTags("<p>last</p>\n</details>").closes).toEqual([true]);
    expect(detailsTags("</details>\n<p>after</p>").closes).toEqual([false]);
  });

  it("a block that closes one section and opens the next", () => {
    const t = detailsTags("</details>\n<details>\n<summary>Next</summary>");
    expect(t.closes).toEqual([false]);
    expect(t.opens).toEqual([{ ordinal: 0, open: false }]);
  });

  it("one block holding both tags: matched inside the block", () => {
    expect(detailsTags("<details><summary>All</summary>\nText\n</details>")).toMatchObject({ closes: [], opens: [], total: 1 });
  });

  it("the open attribute, in its forms", () => {
    expect(detailsTags("<details open>").opens[0].open).toBe(true);
    expect(detailsTags('<details open="">').opens[0].open).toBe(true);
    expect(detailsTags("<details class=x open/>").opens[0].open).toBe(true);
    expect(detailsTags('<details title="open">').opens[0].open).toBe(false);
    expect(detailsTags("<details data-opened>").opens[0].open).toBe(false);
  });

  it("not tags: comments, other elements, quoted text, a tag never ended", () => {
    expect(detailsTags("<!-- <details> -->")).toMatchObject({ closes: [], opens: [], total: 0 });
    expect(detailsTags("<details-box>")).toMatchObject({ opens: [], total: 0 });
    expect(detailsTags('<details title="a > b">').opens).toEqual([{ ordinal: 0, open: false }]);
    expect(detailsTags("<details")).toMatchObject({ opens: [], total: 0 });
    expect(detailsTags("<textarea><details></textarea>")).toMatchObject({ opens: [], total: 0 });
  });

  it("the ordinal is the open tag's place among all of the block's <details> elements", () => {
    const t = detailsTags("<details><summary>a</summary>x</details>\n<details>\n<summary>b</summary>");
    expect(t.opens).toEqual([{ ordinal: 1, open: false }]);
    expect(t.total).toBe(2);
  });
});

describe("findSections: pairs of sibling blocks", () => {
  it("the example of BUG-008: the opening block, two blocks, the closing block", () => {
    const d = doc(p("Before."), html(OPEN), schema.node("bullet_list", null, [schema.node("list_item", null, [p("A list item.")])]), p("A paragraph."), html(CLOSE), p("After."));
    const at = starts(d);
    expect(findSections(d)).toEqual([{ open: at[1], openEnd: at[2], close: at[4], closeEnd: at[5], hideClose: true, defaultOpen: false }]);
  });

  it("nested: the inner pair closes first", () => {
    const d = doc(html(OPEN), p("outer"), html("<details><summary>Inner</summary>"), p("inner"), html(CLOSE), p("outer again"), html(CLOSE));
    const at = starts(d);
    const s = findSections(d);
    expect(s.map((x) => [x.open, x.close])).toEqual([
      [at[2], at[4]],
      [at[0], at[6]],
    ]);
  });

  it("an opening block without a closing one is no section (it shows as today)", () => {
    expect(findSections(doc(html(OPEN), p("x"), p("y")))).toEqual([]);
  });

  it("a stray closing block is no section (it keeps its chip)", () => {
    expect(findSections(doc(p("x"), html(CLOSE), p("y")))).toEqual([]);
  });

  it("a block that closes one section and opens the next pairs both", () => {
    const d = doc(html(OPEN), p("a"), html("</details>\n<details>\n<summary>B</summary>"), p("b"), html(CLOSE));
    const at = starts(d);
    expect(findSections(d).map((x) => [x.open, x.close, x.hideClose])).toEqual([
      [at[0], at[2], false],
      [at[2], at[4], true],
    ]);
  });

  it("one block with both tags needs no pairing; <div> wrappers are not sections", () => {
    expect(findSections(doc(html("<details><summary>All</summary>\nText\n</details>"), p("x")))).toEqual([]);
    expect(findSections(doc(html("<div>"), p("x"), html("</div>")))).toEqual([]);
  });

  it("open: starts open", () => {
    expect(findSections(doc(html("<details open>\n<summary>S</summary>"), p("x"), html(CLOSE)))[0].defaultOpen).toBe(true);
  });

  it("inside a list item or a quote, within that container only", () => {
    const item = schema.node("list_item", null, [p("item"), html(OPEN), p("inside"), html(CLOSE)]);
    const d = doc(schema.node("bullet_list", null, [item]));
    expect(findSections(d)).toHaveLength(1);
    // The tags in different containers do not pair.
    const split = doc(html(OPEN), schema.node("blockquote", null, [p("q"), html(CLOSE)]));
    expect(findSections(split)).toEqual([]);
  });
});

describe("the fold state (display only)", () => {
  const sample = () => doc(p("Before."), html(OPEN), p("Hidden text."), p("More hidden."), html(CLOSE), p("After."));

  it("folded by default: the content and the closing block are hidden; the opening block is not", () => {
    const s = state(sample());
    expect(hiddenNames(s)).toEqual(["Hidden text.", "More hidden.", CLOSE]);
    expect(sectionAt(s, starts(s.doc)[1])?.isOpen).toBe(false);
  });

  it("<details open> starts open", () => {
    const s = state(doc(html("<details open>\n<summary>S</summary>"), p("x"), html(CLOSE)));
    expect(hiddenNames(s)).toEqual([]);
  });

  it("a toggle changes no byte, is no undo entry, and Ctrl+Z does not fold", () => {
    let s = state(sample());
    // An edit first, so that there is something to undo.
    s = s.apply(s.tr.insertText("x", 2));
    const depth = undoDepth(s);
    const before = s.doc;
    let open = false;
    toggleSection(starts(s.doc)[1])(s, (tr) => {
      expect(tr.docChanged).toBe(false);
      s = s.apply(tr);
      open = true;
    });
    expect(open).toBe(true);
    expect(s.doc).toBe(before);
    expect(undoDepth(s)).toBe(depth);
    expect(hiddenNames(s)).toEqual([]);
    undo(s, (tr) => (s = s.apply(tr)));
    expect(s.doc.child(0).textContent).toBe("Before.");
    // Still open after the undo.
    expect(hiddenNames(s)).toEqual([]);
  });

  it("folding with the caret inside moves it to the opening block", () => {
    let s = state(sample());
    const at = starts(s.doc);
    toggleSection(at[1])(s, (tr) => (s = s.apply(tr)));
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, at[2] + 3)));
    toggleSection(at[1])(s, (tr) => (s = s.apply(tr)));
    expect(s.selection).toBeInstanceOf(NodeSelection);
    expect(s.selection.from).toBe(at[1]);
    expect(hiddenNames(s)).toHaveLength(3);
  });

  it("a selection put inside a folded section opens it (Find, undo); select all does not", () => {
    let s = state(sample());
    const at = starts(s.doc);
    s = s.apply(s.tr.setSelection(new AllSelection(s.doc)));
    expect(hiddenNames(s)).toHaveLength(3);
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, at[3] + 2, at[3] + 6)));
    expect(hiddenNames(s)).toEqual([]);
  });

  it("a single Replace in a folded section opens it; Replace All does not", () => {
    let s = state(sample());
    findReplace({ find: "More", with: "Less", matchCase: true, wholeWord: false, all: false, from: 0 })(s, (tr) => (s = s.apply(tr)));
    expect(s.doc.textContent).toContain("Less hidden.");
    expect(hiddenNames(s)).toEqual([]);
    let t = state(sample());
    findReplace({ find: "More", with: "Less", matchCase: true, wholeWord: false, all: true })(t, (tr) => (t = t.apply(tr)));
    expect(t.doc.textContent).toContain("Less hidden.");
    expect(hiddenNames(t)).toHaveLength(3);
  });

  it("a selection over the whole folded section from outside keeps it folded", () => {
    let s = state(sample());
    const at = starts(s.doc);
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 2, at[5] + 2)));
    expect(hiddenNames(s)).toHaveLength(3);
  });

  it("an edit before the section keeps its state; typing inside an open one keeps the pair", () => {
    let s = state(sample());
    const at = starts(s.doc);
    toggleSection(at[1])(s, (tr) => (s = s.apply(tr)));
    s = s.apply(s.tr.insertText("Longer ", 1));
    expect(hiddenNames(s)).toEqual([]);
    const inside = starts(s.doc)[2] + 1;
    s = s.apply(s.tr.insertText("typed ", inside));
    expect(findSections(s.doc)).toHaveLength(1);
    expect(detailsKey.getState(s)!.sections).toEqual(findSections(s.doc));
    expect(hiddenNames(s)).toEqual([]);
  });

  it("deleting the closing block ends the section (the opening block shows as today); a new pair folds", () => {
    let s = state(sample());
    let at = starts(s.doc);
    const close = s.doc.child(4);
    s = s.apply(s.tr.delete(at[4], at[4] + close.nodeSize));
    expect(detailsKey.getState(s)!.sections).toEqual([]);
    expect(hiddenNames(s)).toEqual([]);
    at = starts(s.doc);
    s = s.apply(s.tr.insert(at[4], html(CLOSE)));
    expect(detailsKey.getState(s)!.sections).toHaveLength(1);
    expect(hiddenNames(s)).toEqual(["Hidden text.", "More hidden.", CLOSE]);
  });

  it("editing the opening block as source: a broken tag ends the section, a mended one folds again", () => {
    let s = state(sample());
    const at = starts(s.doc);
    s = s.apply(s.tr.setNodeMarkup(at[1], null, { src: "<p>no longer details</p>" }));
    expect(detailsKey.getState(s)!.sections).toEqual([]);
    s = s.apply(s.tr.setNodeMarkup(at[1], null, { src: OPEN }));
    expect(hiddenNames(s)).toHaveLength(3);
  });

  it("the folded ranges, for the arrow keys: the outer section of nested ones", () => {
    const s = state(doc(html(OPEN), p("outer"), html("<details><summary>Inner</summary>"), p("inner"), html(CLOSE), html(CLOSE), p("after")));
    const at = starts(s.doc);
    const r = foldedRanges(detailsKey.getState(s)!, s.doc);
    expect(r[0]).toEqual({ opener: at[0], from: at[1], to: at[6] });
  });
});
