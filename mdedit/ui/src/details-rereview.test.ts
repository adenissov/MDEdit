// Re-review of M15 (BUG-008): the fold lookup after typing above a folded section (H1), the undo memory
// while typing (L-a), a section's <details> inside another one or moved out of a table (L-b, nit).
import { JSDOM } from "jsdom";
import { history, undo } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, NodeSelection, Selection, TextSelection } from "prosemirror-state";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detailsCheckFor, detailsKey, detailsPlugin, findSections, keyTarget, setDetailsCheck, toggleSection } from "./pm/details";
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
/** Text where `text` starts in the document. */
const at = (s: EditorState, text: string) => {
  let pos = -1;
  s.doc.descendants((n, p0) => {
    if (pos < 0 && n.isText && n.text!.includes(text)) pos = p0 + n.text!.indexOf(text);
    return pos < 0;
  });
  return pos;
};

describe("H1: the fold lookup follows typing above a folded section", () => {
  // Before, a long first line; a folded section with a long body; after.
  const sample = () => doc(p("Before."), html(OPEN), p("Hidden body that is quite long, more words here."), p("More hidden text."), html(CLOSE), p("After."));

  for (const [what, edit] of [
    ["30 characters typed above", (s: EditorState) => s.apply(s.tr.insertText("x".repeat(30), 1))],
    ["text deleted above", (s: EditorState) => s.apply(s.tr.delete(1, 6))],
  ] as const) {
    it(`${what}: a selection put near the end of the hidden body (Find) opens the section`, () => {
      let s = edit(state(sample()));
      expect(hidden(s)).toBe(3);
      const from = at(s, "text.");
      s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, from, from + 4)));
      expect(hidden(s)).toBe(0);
    });

    it(`${what}: Down from the opening block skips the section; Up and Backspace from below select its opening block`, () => {
      let s = edit(state(sample()));
      const blocks = starts(s.doc);
      s = s.apply(s.tr.setSelection(NodeSelection.create(s.doc, blocks[1])));
      const down = keyTarget(s, "ArrowDown", () => true)!;
      expect(down.$from.parent.textContent).toBe("After.");
      s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, blocks[5] + 1)));
      for (const key of ["ArrowUp", "Backspace"]) {
        const t = keyTarget(s, key, () => true)!;
        expect(t).toBeInstanceOf(NodeSelection);
        expect(t.from).toBe(blocks[1]);
      }
    });
  }
});

describe("L-a: the undo memory follows typing", () => {
  it("folded, opening block deleted, text typed above, undone: folded again (without the memory an undo shows it open)", () => {
    let s = state(doc(p("Before."), html(OPEN), p("Body."), html(CLOSE), p("After.")));
    const opener = starts(s.doc)[1];
    s = s.apply(s.tr.setSelection(NodeSelection.create(s.doc, opener)));
    s = s.apply(s.tr.deleteSelection());
    s = s.apply(s.tr.insertText("typed ", 1).setMeta("addToHistory", false));
    undo(s, (tr) => (s = s.apply(tr)));
    expect(detailsKey.getState(s)!.sections).toHaveLength(1);
    expect(hidden(s)).toBe(2);
  });

  it("another opening block put where a section went does not take its state", () => {
    let s = state(doc(p("Before."), html(OPEN), p("Body."), html(CLOSE), p("After.")));
    const opener = starts(s.doc)[1];
    toggleSection(opener)(s, (tr) => (s = s.apply(tr)));
    s = s.apply(s.tr.delete(opener, opener + 1));
    s = s.apply(s.tr.insert(opener, html("<details>\n<summary>Another one</summary>")));
    expect(hidden(s)).toBe(2);
  });
});

describe("L-b and nit: the section's <details> is the last element of the sanitized block, at its top", () => {
  const win = new JSDOM("").window as unknown as Window & typeof globalThis;
  beforeAll(() => setDetailsCheck(detailsCheckFor(win.document, makeSanitizer(win, () => () => null))));
  afterAll(() => setDetailsCheck(null));

  it("a summary inside another folded <details> opens nothing", () => {
    expect(findSections(doc(html("<details><summary>A</summary><table><tr><td></details><details><summary>B</summary>"), p("Body."), html(CLOSE)))).toEqual([]);
  });

  it("a <details> in a table, moved out by the parser, opens nothing (as in the export)", () => {
    expect(findSections(doc(html("<table><details><summary>F</summary>"), p("Body."), html(CLOSE)))).toEqual([]);
  });

  it("an ordinary opening block still opens one", () => {
    expect(findSections(doc(html(OPEN), p("Body."), html(CLOSE)))).toHaveLength(1);
  });
});

void Selection;
