// Blocks without text painted whole when the selection covers them (V-9 v0.11; review of M13, M4):
// which blocks get the class. The painting is checked in the app (e2e run13, section selection).
import { AllSelection, EditorState, TextSelection } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import { schema } from "./pm/schema";
import { selectedBlocks } from "./pm/selectedblocks";

const p = (t: string) => schema.node("paragraph", null, t ? [schema.text(t)] : []);
const doc = schema.node("doc", null, [
  p("First."),
  schema.node("horizontal_rule"),
  schema.node("blockquote", null, [p("Quoted."), schema.node("diagram", { src: "graph LR\n  A --> B" })]),
  p("Last."),
]);
const names = (state: EditorState) =>
  selectedBlocks(state)
    .find()
    .map((d) => state.doc.nodeAt(d.from)!.type.name);

describe("selectedBlocks: the blocks without text the selection covers", () => {
  it("select all: the rule and the diagram inside the quote", () => {
    const s = EditorState.create({ doc, selection: new AllSelection(doc) });
    expect(names(s)).toEqual(["horizontal_rule", "diagram"]);
  });

  it("a text selection over the rule only, not over the diagram it ends in the middle of", () => {
    const hr = doc.child(0).nodeSize;
    const s = EditorState.create({ doc, selection: TextSelection.create(doc, 2, hr + 4) });
    expect(names(s)).toEqual(["horizontal_rule"]);
  });

  it("an empty selection: none", () => {
    const s = EditorState.create({ doc, selection: TextSelection.create(doc, 2) });
    expect(names(s)).toEqual([]);
  });
});
