// DocController without Rust (ARCHITECTURE §13.4): the dirty-flag rules of §8.7 and the handover
// of the selection (§5.2), against a fake core that knows documents made of plain paragraphs.

import { EditorSelection } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { replaceText } from "./cm/raw";
import * as cmd from "./commands";
import { DocController } from "./controller/index";
import type { Core, DocProbe, Opened, SaveResult, Snapshot, TextProbe } from "./ipc";
import type { Delta } from "./pm/delta";

/** Paragraphs separated by blank lines; paragraph i is line 2i; offsets are columns. */
class FakeCore implements Core {
  private gen = 0;
  private texts = new Map<number, string>();
  private last = "";
  dirtyCalls: boolean[] = [];
  saved: Snapshot[] = [];

  parse(text: string): object {
    const g = ++this.gen * 2 ** 22;
    const paras = text.replace(/\n+$/, "").split("\n\n");
    this.texts.set(g, text);
    const content = paras.map((t, i) => {
      this.texts.set(g + i + 1, t);
      return { type: "paragraph", attrs: { sid: g + i + 1 }, content: t ? [{ type: "text", text: t }] : [] };
    });
    return { type: "doc", attrs: { sid: g, eol: null }, content };
  }

  open(text: string): Opened {
    return { detected: { encoding: "utf-8", bom: false, eol: "LF", mixed_eol: false, lossy: false, view: "formatted" }, doc: this.parse(text) };
  }

  private textOf(d: Delta): string {
    if (d.type === "$keep") return this.texts.get((d as { sid: number }).sid) ?? "";
    const n = d as { type: string; text?: string; content?: Delta[] };
    if (n.type === "doc") return (n.content ?? []).map((c) => this.textOf(c)).join("\n\n") + "\n";
    if (n.type === "text") return n.text ?? "";
    return (n.content ?? []).map((c) => this.textOf(c)).join("");
  }

  /** While set, Rust "works": handovers wait for it (review CF8). */
  gate?: Promise<void>;

  async toText(delta: Delta, probes: DocProbe[] = []) {
    this.last = this.textOf(delta);
    await this.gate;
    return { text: this.last, dominant: "LF" as const, exceptions: [], warnings: [], probes: probes.map((p) => ({ line: 2 * (p.path[0] ?? 0), col: p.offset })) };
  }

  private toDocProbes(probes: TextProbe[]): DocProbe[] {
    return probes.map((p) => ({ path: [Math.floor(p.line / 2)], offset: p.line % 2 ? 0 : p.col }));
  }

  async toDoc(text: string, _e: [number, "LF" | "CRLF" | "CR"][], _d: "LF" | "CRLF" | "CR", probes: TextProbe[] = []) {
    return { doc: this.parse(text), probes: this.toDocProbes(probes) };
  }

  async mapUnchanged(probes: TextProbe[]) {
    return this.toDocProbes(probes);
  }

  async save(snapshot: Snapshot): Promise<SaveResult> {
    this.saved.push(snapshot);
    return { status: "saved", encoding: "utf-8", bom: false, eol: "LF", warnings: [], rebase: null };
  }

  setDirty(dirty: boolean) {
    this.dirtyCalls.push(dirty);
  }

  viewCalls: string[] = [];
  setView(view: "raw" | "formatted") {
    this.viewCalls.push(view);
  }
}

function setup(text = "one\n\ntwo\n") {
  const core = new FakeCore();
  const c = new DocController(core, core.open(text));
  return { core, c };
}

const selectPm = (c: DocController, from: number, to = from) => (c.pm = c.pm!.apply(cmd.select(c.pm!, from, to)));

describe("the host knows the current view (review of M12)", () => {
  it("every switch tells the host the view it went to", async () => {
    const { core, c } = setup();
    expect(core.viewCalls).toEqual([]);
    await c.toggle();
    await c.toggle();
    await c.toggle();
    expect(core.viewCalls).toEqual(["raw", "formatted", "raw"]);
  });
});

describe("dirty flag (§8.7)", () => {
  it("an edit makes the document dirty, and undoing it makes it clean again", () => {
    const { core, c } = setup();
    expect(c.dirty).toBe(false);
    selectPm(c, 4);
    c.run(cmd.typeText("!"));
    expect(c.dirty).toBe(true);
    c.undo();
    expect(c.dirty).toBe(false);
    expect(core.dirtyCalls).toEqual([true, false]);
  });

  it("a clean handover makes the new view's document its reference", async () => {
    const { c } = setup();
    await c.toggle();
    expect(c.active).toBe("cm");
    expect(c.dirty).toBe(false);
    c.runRaw(replaceText("two", "TWO"));
    expect(c.dirty).toBe(true);
    c.undo();
    expect(c.dirty).toBe(false);
  });

  it("after a dirty handover the document stays dirty until it is back to the file's content", async () => {
    const { c } = setup();
    selectPm(c, 4);
    c.run(cmd.typeText("!"));
    await c.toggle();
    // The raw view never saw the file's content: it has no reference.
    expect(c.dirty).toBe(true);
    await c.toggle();
    expect(c.dirty).toBe(true);
    // The formatted view's reference is still the loaded document.
    c.undo();
    expect(c.dirty).toBe(false);
  });

  it("a save sets the active view's reference and clears the other one's", async () => {
    const { c } = setup();
    await c.toggle();
    c.runRaw(replaceText("two", "TWO"));
    await c.save();
    expect(c.dirty).toBe(false);
    // Back in formatted view: the raw edits arrive as one step, on a clean document.
    await c.toggle();
    expect(c.dirty).toBe(false);
    expect(c.pm!.doc.textContent).toBe("oneTWO");
    c.undo();
    expect(c.pm!.doc.textContent).toBe("onetwo");
    expect(c.dirty).toBe(true);
  });

  it("Convert line endings in raw view is a change", async () => {
    const { c } = setup();
    await c.toggle();
    c.convertEol("CRLF");
    expect(c.dirty).toBe(true);
    c.undo();
    expect(c.dirty).toBe(false);
  });
});

describe("text from outside: reload and recovery (§8.4, §8.5)", () => {
  it("a reload is one undoable change and the new clean state; Ctrl+Z brings the edits back", async () => {
    const { c } = setup();
    selectPm(c, 4);
    c.run(cmd.typeText("!"));
    expect(c.dirty).toBe(true);
    await c.applyIncoming("one\n\nchanged outside\n", "LF", [], { clean: true });
    expect(c.pm!.doc.textContent).toBe("onechanged outside");
    expect(c.dirty).toBe(false);
    c.undo();
    expect(c.pm!.doc.textContent).toBe("one!two");
    expect(c.dirty).toBe(true);
    c.redo();
    expect(c.dirty).toBe(false);
  });

  it("a reload in raw view is one undoable change too", async () => {
    const { c } = setup();
    await c.toggle();
    c.runRaw(replaceText("two", "TWO"));
    await c.applyIncoming("one\n\nthree", "LF", [], { clean: true });
    expect(c.cm!.doc.toString()).toBe("one\n\nthree");
    expect(c.dirty).toBe(false);
    c.undo();
    expect(c.cm!.doc.toString()).toBe("one\n\nTWO\n");
    expect(c.dirty).toBe(true);
  });

  it("a recovered text is an unsaved edit on top of the file; Ctrl+Z shows the file", async () => {
    const { c } = setup();
    await c.applyIncoming("one\n\ntwo recovered\n", "LF", [], { clean: false });
    expect(c.dirty).toBe(true);
    expect(c.pm!.doc.textContent).toBe("onetwo recovered");
    c.undo();
    expect(c.dirty).toBe(false);
  });

  it("a file deleted outside keeps the document dirty until it is saved", async () => {
    const { c } = setup();
    let changes = 0;
    c.onChange = () => changes++;
    c.markDirty();
    expect(c.dirty).toBe(true);
    expect(changes).toBe(1);
    await c.save();
    expect(c.dirty).toBe(false);
  });
});

describe("the selection across a toggle (§5.2)", () => {
  it("goes to the raw view and back", async () => {
    const { c } = setup();
    // "two" starts at 6: paragraph 1, offsets 1..3.
    selectPm(c, 7, 9);
    await c.toggle();
    const sel = c.cm!.selection.main;
    expect([sel.anchor, sel.head]).toEqual([c.cm!.doc.line(3).from + 1, c.cm!.doc.line(3).from + 3]);
    c.cm = c.cm!.update({ selection: EditorSelection.cursor(1) }).state;
    await c.toggle();
    expect([c.pm!.selection.anchor, c.pm!.selection.head]).toEqual([2, 2]);
  });

  it("carries other positions as anchors, also after a raw edit", async () => {
    const { c } = setup();
    const r = await c.toggleWith([7]);
    expect(r.anchors).toEqual([c.cm!.doc.line(3).from + 1]);
    c.runRaw(replaceText("one", "ONE"));
    const back = await c.toggleWith([c.cm!.doc.line(3).from + 2]);
    expect(back.anchors).toEqual([8]);
    // The selection-only transactions are not undo entries.
    c.undo();
    expect(c.pm!.doc.textContent).toBe("onetwo");
  });

  it("undoing a raw-view visit leaves the caret at the undone change (review F7)", async () => {
    const { c } = setup();
    selectPm(c, 1);
    await c.toggle();
    c.runRaw(replaceText("two", "TWO"));
    await c.toggle();
    selectPm(c, 2);
    c.undo();
    expect(c.pm!.doc.textContent).toBe("onetwo");
    // "two" is the second paragraph (positions 6..9), not the caret before the visit (1).
    expect(c.pm!.selection.head).toBe(6);
  });
});

describe("a view handover takes no edits (review CF8)", () => {
  it("a find-bar Replace or a pending paste during a toggle is refused, not applied to the view being left", async () => {
    const { core, c } = setup("one cat\n\ntwo\n");
    let release!: () => void;
    core.gate = new Promise<void>((r) => (release = r));
    const toggling = c.toggleWith([]);
    await Promise.resolve();
    expect(c.run(cmd.findReplace({ find: "cat", with: "dog" }))).toBe(false);
    expect(c.undo()).toBe(false);
    c.dispatchPm(c.pm!.tr.insertText("x", 1));
    release();
    await toggling;
    expect(c.active).toBe("cm");
    expect(c.cm!.doc.toString()).toBe("one cat\n\ntwo\n");
    expect(c.pm!.doc.textContent).toBe("one cattwo");
    // after the handover, commands work again (in the view that is active now)
    expect(c.run(cmd.findReplace({ find: "cat", with: "dog" }))).toBe(false);
    await c.toggle();
    expect(c.run(cmd.findReplace({ find: "cat", with: "dog" }))).toBe(true);
    expect(c.pm!.doc.textContent).toBe("one dogtwo");
  });
});
