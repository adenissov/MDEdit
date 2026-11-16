// Frontend unit tests of the editor model (ARCHITECTURE §13.4): no DOM, no Rust.

import { isolateHistory, redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import type { EditorState as RawState } from "@codemirror/state";
import { closeHistory, history, undo } from "prosemirror-history";
import { Node as PMNode } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import { exceptionsOf } from "./cm/eol";
import { convertEol, createRawState, rawSnapshot, replaceText } from "./cm/raw";
import type { RawCommand } from "./cm/raw";
import * as cmd from "./commands";
import { Baseline } from "./pm/baseline";
import { toDelta } from "./pm/delta";
import { editorPlugins } from "./pm/plugins/index";
import { schema } from "./pm/schema";
import { BatchAttrStep, sidNodes } from "./pm/steps";

const p = (sid: number, text: string) => ({ type: "paragraph", attrs: { sid }, content: [{ type: "text", text }] });
const doc = (...blocks: object[]) => PMNode.fromJSON(schema, { type: "doc", attrs: { sid: 100 }, content: blocks });

function stateOf(d: PMNode): EditorState {
  return EditorState.create({ doc: d, plugins: editorPlugins() });
}

function run(state: EditorState, command: ReturnType<typeof cmd.typeText>): EditorState {
  let next = state;
  command(state, (tr) => (next = state.apply(closeHistory(tr))));
  return next;
}

describe("baseline and delta", () => {
  it("an untouched document is $keep(root), also with all plugins loaded", () => {
    const d = doc(p(1, "one"), p(2, "two"));
    const baseline = new Baseline();
    baseline.register(d);
    expect(stateOf(d).doc.eq(d)).toBe(true);
    expect(toDelta(stateOf(d).doc, baseline)).toEqual({ type: "$keep", sid: 100 });
  });

  it("an edit opens only the spine; undo makes the block pristine again", () => {
    const d = doc(p(1, "one"), p(2, "two"));
    const baseline = new Baseline();
    baseline.register(d);
    let state = stateOf(d);
    state = run(state.apply(cmd.select(state, 1, 4)), cmd.typeText("ONE"));
    const delta = toDelta(state.doc, baseline) as { content: { type: string }[] };
    expect(delta.content.map((c) => c.type)).toEqual(["paragraph", "$keep"]);
    undo(state, (tr) => (state = state.apply(tr)));
    expect(toDelta(state.doc, baseline)).toEqual({ type: "$keep", sid: 100 });
  });

  it("a split leaves two blocks with one sid, both seen as changed (§3.4)", () => {
    const d = doc(p(1, "one two"));
    const baseline = new Baseline();
    baseline.register(d);
    let state = stateOf(d);
    state = run(state.apply(cmd.select(state, 5)), cmd.enter);
    expect(sidNodes(state.doc).map((n) => n.node.attrs.sid)).toEqual([100, 1, 1]);
    const delta = toDelta(state.doc, baseline) as { content: { type: string }[] };
    expect(delta.content.map((c) => c.type)).toEqual(["paragraph", "paragraph"]);
  });
});

describe("BatchAttrStep", () => {
  it("sets sids without moving positions, and undo brings the old sids back", () => {
    let state = EditorState.create({ doc: doc(p(1, "one"), p(2, "two")), plugins: [history()] });
    const before = state.doc;
    const entries = sidNodes(state.doc).map((n, i) => ({ pos: n.pos, sid: 500 + i }));
    state = state.apply(closeHistory(state.tr.step(new BatchAttrStep(entries))));
    expect(sidNodes(state.doc).map((n) => n.node.attrs.sid)).toEqual([500, 501, 502]);
    expect(state.doc.textContent).toBe(before.textContent);
    undo(state, (tr) => (state = state.apply(tr)));
    expect(state.doc.eq(before)).toBe(true);
  });

  it("as a non-undoable rebase it leaves earlier undo entries working (§4.4 step 4)", () => {
    let state = stateOf(doc(p(1, "one"), p(2, "two")));
    state = run(state.apply(cmd.select(state, 1, 4)), cmd.typeText("ONE"));
    const entries = sidNodes(state.doc).map((n, i) => ({ pos: n.pos, sid: 900 + i }));
    state = state.apply(state.tr.step(new BatchAttrStep(entries)).setMeta("addToHistory", false));
    undo(state, (tr) => (state = state.apply(tr)));
    expect(state.doc.textContent).toBe("onetwo");
    expect(sidNodes(state.doc).map((n) => n.node.attrs.sid)).toEqual([900, 901, 902]);
  });
});

describe("commands", () => {
  it("text typed over the whole text of a link stays in the link", () => {
    const link = { type: "link", attrs: { href: "/u", title: null, form: "inline", label: null } };
    let state = stateOf(doc({ type: "paragraph", attrs: { sid: 1 }, content: [{ type: "text", text: "a " }, { type: "text", text: "docs", marks: [link] }] }));
    state = run(state.apply(cmd.select(state, 3, 7)), cmd.typeText("manual"));
    expect(state.doc.firstChild?.lastChild?.marks.map((m) => m.attrs.href)).toEqual(["/u"]);
  });

  it("the text of an autolink is also its destination", () => {
    const link = { type: "link", attrs: { href: "https://a.example/old", title: null, form: "autolink", label: null } };
    let state = stateOf(doc({ type: "paragraph", attrs: { sid: 1 }, content: [{ type: "text", text: "https://a.example/old", marks: [link] }] }));
    state = run(state.apply(cmd.select(state, 19, 22)), cmd.typeText("new"));
    expect(state.doc.firstChild?.firstChild?.marks[0].attrs.href).toBe("https://a.example/new");
  });

  it("whole-word search has no letter, digit or underscore on either side", () => {
    expect(cmd.findMatches("cat Cat category _cat cat.", { find: "cat", with: "", matchCase: true, wholeWord: true })).toEqual([[0, 3], [22, 25]]);
  });

  it("case-insensitive find gives offsets in the text itself, also after characters lowercasing lengthens (review DC1)", () => {
    expect(cmd.findMatches("İstanbul cat dog", { find: "cat" })).toEqual([[9, 12]]);
    expect(cmd.findMatches("İİ CAT İ cat", { find: "cat" })).toEqual([[3, 6], [9, 12]]);
    expect(cmd.findMatches("İstanbul CAT", { find: "cat", matchCase: true })).toEqual([]);
    expect(cmd.findMatches("😀cat x", { find: "CAT", wholeWord: true })).toEqual([[2, 5]]);
    expect(cmd.findMatches("écat cat", { find: "cat", wholeWord: true })).toEqual([[5, 8]]);
    expect(cmd.findMatches("a.b a+b", { find: "a+b" })).toEqual([[4, 7]]);
    const state = stateOf(doc(p(1, "İstanbul İ cat dog")));
    const next = run(state, cmd.findReplace({ find: "cat", with: "cow" }));
    expect(next.doc.firstChild!.textContent).toBe("İstanbul İ cow dog");
  });

  it("find is linear: a 500 KB paragraph is searched well under a second (review DC2)", () => {
    const text = "ab ".repeat(170_000);
    const t0 = performance.now();
    const found = cmd.findMatches(text, { find: "a" });
    const ms = performance.now() - t0;
    expect(found).toHaveLength(170_000);
    expect(found[169_999]).toEqual([509_997, 509_998]);
    expect(ms).toBeLessThan(1000);
    const t1 = performance.now();
    expect(cmd.findMatches(text, { find: "B", wholeWord: true })).toHaveLength(0);
    expect(performance.now() - t1).toBeLessThan(1000);
  });

  it("Replace from the find bar takes the match at or after the caret; without one the first (milestone 6)", () => {
    const state = stateOf(doc(p(1, "cat one"), p(2, "cat two"), p(3, "cat three")));
    const text = (s: EditorState) => s.doc.textBetween(0, s.doc.content.size, "|");
    expect(cmd.findRanges(state.doc, { find: "cat" })).toEqual([[1, 4], [10, 13], [19, 22]]);
    expect(text(run(state, cmd.findReplace({ find: "cat", with: "dog", all: false, from: 5 })))).toBe("cat one|dog two|cat three");
    expect(text(run(state, cmd.findReplace({ find: "cat", with: "dog", all: false, from: 25 })))).toBe("dog one|cat two|cat three");
    expect(text(run(state, cmd.findReplace({ find: "cat", with: "dog", all: false })))).toBe("dog one|cat two|cat three");
    expect(text(run(state, cmd.findReplace({ find: "cat", with: "dog" })))).toBe("dog one|dog two|dog three");
  });

  it("find reads a soft break as a space and searches code blocks (review F4)", () => {
    const wrapped = { type: "paragraph", attrs: { sid: 1 }, content: [{ type: "text", text: "hello" }, { type: "softbreak" }, { type: "text", text: "world again" }] };
    const code = { type: "code_block", attrs: { sid: 2 }, content: [{ type: "text", text: "foo cat" }] };
    const state = stateOf(doc(wrapped, code));
    expect(cmd.findRanges(state.doc, { find: "hello world" })).toEqual([[1, 12]]);
    expect(cmd.findRanges(state.doc, { find: "cat" })).toHaveLength(1);
    const next = run(state, cmd.findReplace({ find: "hello world", with: "Hi" }));
    expect(next.doc.firstChild!.textContent).toBe("Hi again");
  });

  it("the next footnote label is the highest numeric label plus one", () => {
    const ref = (label: string) => ({ type: "footnote_ref", attrs: { label } });
    const d = doc({ type: "paragraph", attrs: { sid: 1 }, content: [ref("1"), ref("7"), ref("x9")] });
    expect(cmd.nextFootnoteLabel(d)).toBe("8");
  });
});

describe("raw view line endings", () => {
  const apply = (state: RawState, command: RawCommand): RawState => {
    let next = state;
    command({ state, dispatch: (tr) => (next = tr.state) });
    return next;
  };

  it("untouched lines keep their endings; typed line breaks are the dominant ending", () => {
    // "a\r\nb\rc\r\n": CRLF dominant, line 2 ends in a lone CR.
    let state = createRawState("a\nb\nc\n", "CRLF", [[1, "CR"]]);
    state = apply(state, replaceText("b", "b1\nb2"));
    expect(rawSnapshot(state)).toEqual({ text: "a\nb1\nb2\nc\n", dominant: "CRLF", exceptions: [[2, "CR"]] });
  });

  it("undo restores a line ending that an edit deleted, and redo removes it again", () => {
    let state = createRawState("a\nb\nc\n", "CRLF", [[0, "LF"]]);
    const original = rawSnapshot(state);
    state = apply(state, replaceText("a\nb", "a b"));
    expect(exceptionsOf(state)).toEqual([]);
    cmUndo({ state, dispatch: (tr) => (state = tr.state) });
    expect(rawSnapshot(state)).toEqual(original);
    cmRedo({ state, dispatch: (tr) => (state = tr.state) });
    expect(rawSnapshot(state).text).toBe("a b\nc\n");
  });

  it("Convert line endings is one undoable step", () => {
    let state = createRawState("a\nb\n", "CRLF", [[0, "LF"]]);
    state = apply(state, convertEol("LF"));
    expect(rawSnapshot(state)).toEqual({ text: "a\nb\n", dominant: "LF", exceptions: [] });
    cmUndo({ state, dispatch: (tr) => (state = tr.state) });
    expect(rawSnapshot(state)).toEqual({ text: "a\nb\n", dominant: "CRLF", exceptions: [[0, "LF"]] });
    expect(isolateHistory).toBeDefined();
  });
});
