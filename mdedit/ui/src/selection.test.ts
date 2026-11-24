// The raw view's selection up to each line's real end (V-9 v0.11, CR-008): which part of each line
// a selection covers, and how text fragments group into visual lines. The painting itself is
// checked in the app (e2e run13, section selection).
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { band, hasRtl, linePieces, visualLines } from "./cm/selection";

describe("hasRtl: lines drawn over the span of their fragments (review of M13, M2)", () => {
  it("finds Hebrew and Arabic, alone or mixed with Latin; not Latin, Cyrillic, CJK or emoji", () => {
    expect(hasRtl("שלום")).toBe(true);
    expect(hasRtl("Mixed: abc שלום def")).toBe(true);
    expect(hasRtl("مرحبا")).toBe(true);
    expect(hasRtl("ﻼ")).toBe(true);
    expect(hasRtl("Plain line, привет, 你好, \u{1F600}.")).toBe(false);
  });
});

const doc = ["# Heading", "", "Short line.", "Trailing spaces.   ", "Tabs.\t\t", "", "Last."].join("\n");
const at = (line: number, col = 0) => EditorState.create({ doc }).doc.line(line).from + col;
const state = (anchor: number, head: number, more: [number, number][] = []) =>
  EditorState.create({ doc, selection: EditorSelection.create([EditorSelection.range(anchor, head), ...more.map(([a, b]) => EditorSelection.range(a, b))]), extensions: EditorState.allowMultipleSelections.of(true) });

describe("linePieces: the part of each line a selection covers", () => {
  it("select all: every line whole, trailing spaces and tabs included; every line break but the last", () => {
    const s = state(0, doc.length);
    const p = linePieces(s, 0, doc.length);
    expect(p.map((x) => [x.line, x.to - x.from, x.brk])).toEqual([
      [1, 9, true],
      [2, 0, true],
      [3, 11, true],
      [4, 19, true],
      [5, 7, true],
      [6, 0, true],
      [7, 5, false],
    ]);
  });

  it("from the middle of a line to the middle of another: the break is selected only where the range goes on", () => {
    const s = state(at(3, 6), at(4, 8));
    expect(linePieces(s, 0, doc.length).map((x) => [x.line, x.from - x.lineFrom, x.to - x.lineFrom, x.brk])).toEqual([
      [3, 6, 11, true],
      [4, 0, 8, false],
    ]);
  });

  it("a range that starts at a line's end shows only the break there; one that ends at a line's start nothing on that line", () => {
    const s = state(at(3, 11), at(5, 0));
    expect(linePieces(s, 0, doc.length).map((x) => [x.line, x.to - x.from, x.brk])).toEqual([
      [3, 0, true],
      [4, 19, true],
    ]);
  });

  it("backwards selections and several ranges; an empty range paints nothing", () => {
    const s = state(at(4, 5), at(3, 0), [
      [at(7, 1), at(7, 1)],
      [at(7, 0), at(7, 2)],
    ]);
    expect(linePieces(s, 0, doc.length).map((x) => [x.line, x.to - x.from, x.brk])).toEqual([
      [3, 11, true],
      [4, 5, false],
      [7, 2, false],
    ]);
  });

  it("only the lines in the visible part; a line cut by its end (a long line without wrap) has no break there", () => {
    const s = state(0, doc.length);
    expect(linePieces(s, at(3), at(4, 19)).map((x) => [x.line, x.to - x.from, x.brk])).toEqual([
      [3, 11, true],
      [4, 19, true],
    ]);
    expect(linePieces(s, at(3), at(4, 5)).map((x) => [x.line, x.to - x.from, x.brk])).toEqual([
      [3, 11, true],
      [4, 5, false],
    ]);
  });
});

describe("visualLines and band: fragments into visual lines, each its band of the line's height", () => {
  it("groups fragments that overlap vertically; a bigger heading span stays on its line", () => {
    const g = visualLines([
      { left: 10, right: 30, top: 100, bottom: 116 },
      { left: 30, right: 90, top: 98, bottom: 118 },
      { left: 10, right: 50, top: 121, bottom: 137 },
      { left: 0, right: 0, top: 0, bottom: 0 },
    ]);
    expect(g).toEqual([
      { left: 10, right: 90, top: 98, bottom: 118 },
      { left: 10, right: 50, top: 121, bottom: 137 },
    ]);
  });

  it("a wrapped line of three visual lines: equal bands, a fragment in its own", () => {
    expect(band(100, 63, 3, 110)).toEqual({ top: 100, height: 21 });
    expect(band(100, 63, 3, 131)).toEqual({ top: 121, height: 21 });
    expect(band(100, 63, 3, 170)).toEqual({ top: 142, height: 21 });
    expect(band(100, 21, 1, 99)).toEqual({ top: 100, height: 21 });
  });
});
