// Review of M15 (BUG-008): the tag scanner's cost on crafted input (S1), blocks the sanitizer does not
// render as a <details> (S2), the cost per key with many sections (M1), pairs moved by a wrap or lift
// (M2), undo of a deleted tag (L1), and Enter on a selected HTML block (L2).
import { JSDOM } from "jsdom";
import { history, undo } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { findWrapping } from "prosemirror-transform";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detailsCheckFor, detailsKey, detailsPlugin, detailsRole, detailsTags, enterToggles, findSections, setDetailsCheck, toggleSection } from "./pm/details";
import { schema } from "./pm/schema";
import { makeSanitizer } from "./render/sanitize";

const p = (t: string) => schema.node("paragraph", null, t ? [schema.text(t)] : []);
const html = (src: string) => schema.node("html_block", { src });
const doc = (...blocks: PMNode[]) => schema.node("doc", null, blocks);
const OPEN = "<details>\n<summary>S</summary>";
const CLOSE = "</details>";
const state = (d: PMNode) => EditorState.create({ doc: d, plugins: [history(), detailsPlugin] });
const starts = (d: PMNode) => {
  const out: number[] = [];
  d.forEach((_c, off) => out.push(off));
  return out;
};
const hidden = (s: EditorState) => (detailsKey.getState(s)!.deco.find() as { spec: { mdHidden?: boolean } }[]).filter((d) => d.spec.mdHidden).length;
const ms = (f: () => void) => {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};

describe("S1: the tag scanner is linear on crafted input", () => {
  const crafted: [string, (n: number) => string][] = [
    ["attributes that never end", (n) => "<details>\n" + "<a b ".repeat(n / 5)],
    ["a quote that never ends", (n) => "<details>\n" + '<a b="'.repeat(n / 6)],
    ["quotes and tags", (n) => "<details>\n" + "<a b='<c d=\"".repeat(n / 12)],
    ["bogus comments", (n) => "<details>\n" + "<!x <y ".repeat(n / 7)],
    ["many close tags (rest)", (n) => "</details>".repeat(n / 10)],
    ["close tags with attributes", (n) => "</details a ".repeat(n / 12)],
  ];
  for (const [name, make] of crafted) {
    for (const size of [100_000, 500_000]) {
      it(`${name}, ${size / 1000} KB: well under 100 ms`, () => {
        const src = make(size);
        expect(ms(() => detailsTags(src))).toBeLessThan(100);
      });
    }
  }
});

describe("S2: a block is a section's opening block only when the sanitized block has that <details> with its summary", () => {
  const win = new JSDOM("").window as unknown as Window & typeof globalThis;
  beforeAll(() => setDetailsCheck(detailsCheckFor(win.document, makeSanitizer(win, () => () => null))));
  afterAll(() => setDetailsCheck(null));

  const fake = [
    "<div>Looks normal<svg><details></svg></div>",
    "<div>Looks normal<math><details></math></div>",
    "<div>Looks normal<template><details></template></div>",
    "<div>Looks normal<select><details></select></div>",
    "<div><!x <details> ></div>",
    "<?x <details> ?>",
    '<a title="x"y="<details>">t</a>',
    "<p>x</p><![CDATA[<details>]]>",
    // No summary: nothing to open it with is shown as a summary.
    "<details>\n<p>no summary</p>",
  ];
  for (const src of fake) {
    it(`not an opening block: ${JSON.stringify(src)}`, () => {
      expect(findSections(doc(html(src), p("Body."), html(CLOSE)))).toEqual([]);
    });
  }

  it("a real opening block still is one, also after content in the block", () => {
    expect(findSections(doc(html(OPEN), p("Body."), html(CLOSE)))).toHaveLength(1);
    expect(findSections(doc(html("<p>intro</p>\n<details open>\n<summary>S</summary>"), p("Body."), html(CLOSE)))).toHaveLength(1);
  });

  it("a </details> inside CDATA or a bogus comment does not count", () => {
    expect(detailsTags("<p>x</p><![CDATA[</details>]]>").closes).toEqual([]);
    expect(detailsTags("<!x </details> >").closes).toEqual([]);
  });
});

describe("M1: the cost per key does not grow with the number of sections", () => {
  const many = (n: number) => {
    const blocks: PMNode[] = [];
    for (let i = 0; i < n; i++) blocks.push(html(i % 2 ? "<details open>\n<summary>S</summary>" : OPEN), p(`Inside ${i}.`), html(CLOSE), p(`After ${i}.`));
    return doc(...blocks);
  };

  it("2000 sections: a key typed inside an open one, and a fold, each well under 50 ms", () => {
    let s = state(many(2000));
    expect(detailsKey.getState(s)!.sections).toHaveLength(2000);
    const at = starts(s.doc)[4 * 1001 + 1] + 3;
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, at)));
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const pos = s.selection.from;
      times.push(ms(() => (s = s.apply(s.tr.insertText("x", pos)))));
    }
    times.sort((a, b) => a - b);
    // The median key (a loaded machine slows single keys): the cost per key no longer grows with the sections.
    expect(times[10]).toBeLessThan(50);
    const opener = starts(s.doc)[4 * 1000];
    expect(ms(() => toggleSection(opener)(s, (tr) => (s = s.apply(tr))))).toBeLessThan(50);
    expect(detailsKey.getState(s)!.sections).toEqual(findSections(s.doc));
  });
});

describe("M2: a pair moved by a wrap or a lift is paired again", () => {
  it("the closing block wrapped in a quote: no section any more", () => {
    let s = state(doc(html(OPEN), p("Body."), html(CLOSE), p("After.")));
    expect(detailsKey.getState(s)!.sections).toHaveLength(1);
    const at = starts(s.doc)[2];
    const range = s.doc.resolve(at).blockRange(s.doc.resolve(at + 1))!;
    s = s.apply(s.tr.wrap(range, findWrapping(range, schema.nodes.blockquote)!));
    expect(detailsKey.getState(s)!.sections).toEqual(findSections(s.doc));
    expect(detailsKey.getState(s)!.sections).toEqual([]);
    expect(hidden(s)).toBe(0);
  });

  it("the whole section wrapped in a quote: still one, at its new place", () => {
    let s = state(doc(p("Before."), html(OPEN), p("Body."), html(CLOSE), p("After.")));
    const at = starts(s.doc);
    const range = s.doc.resolve(at[1]).blockRange(s.doc.resolve(at[4]))!;
    s = s.apply(s.tr.wrap(range, findWrapping(range, schema.nodes.blockquote)!));
    expect(detailsKey.getState(s)!.sections).toEqual(findSections(s.doc));
    expect(findSections(s.doc)).toHaveLength(1);
  });
});

describe("L1: Ctrl+Z brings a deleted tag's section back in the state it had", () => {
  it("open, its opening block deleted, undone: open again", () => {
    let s = state(doc(p("Before."), html(OPEN), p("Body."), html(CLOSE), p("After.")));
    const at = starts(s.doc)[1];
    toggleSection(at)(s, (tr) => (s = s.apply(tr)));
    expect(hidden(s)).toBe(0);
    s = s.apply(s.tr.setSelection(NodeSelection.create(s.doc, at)));
    s = s.apply(s.tr.deleteSelection());
    expect(detailsKey.getState(s)!.sections).toEqual([]);
    undo(s, (tr) => (s = s.apply(tr)));
    expect(detailsKey.getState(s)!.sections).toHaveLength(1);
    expect(hidden(s)).toBe(0);
  });

  it("folded, its closing block deleted, undone: folded again", () => {
    let s = state(doc(p("Before."), html(OPEN), p("Body."), html(CLOSE), p("After.")));
    const at = starts(s.doc)[3];
    s = s.apply(s.tr.delete(at, at + s.doc.child(3).nodeSize));
    undo(s, (tr) => (s = s.apply(tr)));
    expect(hidden(s)).toBe(2);
  });
});

describe("L2: Enter toggles only a section's opening block or a block holding a whole <details>", () => {
  const sel = (d: PMNode, i: number) => {
    const s = state(d);
    return s.apply(s.tr.setSelection(NodeSelection.create(s.doc, starts(s.doc)[i])));
  };
  it("a section's opening block: yes", () => expect(enterToggles(sel(doc(html(OPEN), p("x"), html(CLOSE)), 0))).toBe(true));
  it("one block with both tags: yes", () => expect(enterToggles(sel(doc(html("<details><summary>S</summary>\nText\n</details>"), p("x")), 0))).toBe(true));
  it("an opening block that is never closed: no (Enter adds a paragraph, as before)", () => expect(enterToggles(sel(doc(html(OPEN), p("x")), 0))).toBe(false));
  it("a stray closing block: no", () => expect(enterToggles(sel(doc(p("x"), html(CLOSE)), 1))).toBe(false));
  it("other HTML: no", () => expect(enterToggles(sel(doc(html("<p>hi</p>"), p("x")), 0))).toBe(false));
});

describe("M1: node views take their part from the plugin's state, not from decorations", () => {
  it("the opening block's state, the closing block, a hidden HTML block; only blocks without a node view are drawn hidden", () => {
    const s = state(doc(html(OPEN), p("Body."), html("<p>inner html</p>"), html(CLOSE), p("After.")));
    const at = starts(s.doc);
    expect(detailsRole(s, at[0], 1)).toEqual({ fold: false, end: false, hidden: false });
    expect(detailsRole(s, at[2], 1)).toEqual({ fold: undefined, end: false, hidden: true });
    expect(detailsRole(s, at[3], 1)).toEqual({ fold: undefined, end: true, hidden: true });
    expect(detailsRole(s, at[4], s.doc.child(4).nodeSize).hidden).toBe(false);
    // Drawn: the paragraph only (the HTML blocks hide themselves).
    expect(detailsKey.getState(s)!.view.find().map((d) => s.doc.nodeAt(d.from)!.type.name)).toEqual(["paragraph"]);
  });
});
