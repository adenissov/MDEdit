// @vitest-environment happy-dom
// The find bar's logic (CMD-9 v0.10, CR-007): Next starts at the caret, a selected match counts as
// passed, a click while the bar is open moves the start, both ends wrap, and the count names the
// match that was selected. A stand-in target plays the editor.
import { describe, expect, it } from "vitest";
import type { FindTarget, Query, Range } from "./shell/findbar";
import { EditorState } from "@codemirror/state";
import { createRawState, findReplace as rawFindReplace, rawMatches } from "./cm/raw";

/** A plain-text editor: matches by `indexOf`, a selection, a replace like the real ones. */
class Stand implements FindTarget {
  readonly regex = true;
  sel: Range = { from: 0, to: 0 };
  shown = -1;
  constructor(public text: string) {}
  matches(q: Query): Range[] {
    const out: Range[] = [];
    if (!q.find) return out;
    for (let i = this.text.indexOf(q.find); i >= 0; i = this.text.indexOf(q.find, i + Math.max(1, q.find.length))) out.push({ from: i, to: i + q.find.length });
    return out;
  }
  length(): number {
    return this.text.length;
  }
  selection(): Range {
    return { ...this.sel };
  }
  show(_ranges: Range[], current: number): void {
    this.shown = current;
  }
  select(r: Range): void {
    this.sel = { ...r };
  }
  replace(q: Query, at: Range | null): boolean {
    const all = this.matches(q);
    const list = at ? all.filter((r) => r.from === at.from) : all;
    for (const r of [...list].reverse()) this.text = this.text.slice(0, r.from) + q.with + this.text.slice(r.to);
    this.sel = { from: 0, to: 0 };
    return list.length > 0;
  }
  click(at: number): void {
    this.sel = { from: at, to: at };
  }
}

async function setup(text = "foo a foo b foo c foo d foo") {
  const { FindBar } = await import("./shell/findbar");
  const host = document.createElement("div");
  document.body.append(host);
  const tg = new Stand(text);
  const bar = new FindBar(host, () => tg, () => undefined);
  const input = host.querySelector<HTMLInputElement>(".find-row.find input")!;
  const repl = host.querySelector<HTMLInputElement>(".find-row.replace input")!;
  const count = host.querySelector<HTMLElement>(".find-count")!;
  const type = (s: string) => {
    input.value = s;
    input.dispatchEvent(new Event("input"));
  };
  const key = (el: HTMLElement, k: string, shift = false) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true }));
  const enter = (shift = false) => {
    key(input, "Enter", shift);
    return tg.sel.from;
  };
  const button = (action: string) => host.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)!;
  return { bar, tg, input, repl, count, type, key, enter, button, host };
}

describe("the find bar starts at the caret and wraps (CMD-9 v0.10, CR-007)", () => {
  it("case A: from the caret, the first Enter selects the first match after it, then on and round", async () => {
    const f = await setup();
    f.tg.click(10);
    f.bar.open(false, "");
    f.type("foo");
    // While typing, the current match is the first one at or after the caret.
    expect(f.tg.shown).toBe(2);
    expect(f.count.textContent).toBe("3 of 5");
    expect([f.enter(), f.enter(), f.enter(), f.enter()]).toEqual([12, 18, 24, 0]);
    expect(f.count.textContent).toBe("1 of 5");
    expect(f.tg.sel).toEqual({ from: 0, to: 3 });
  });

  it("case B: a click while the bar is open moves the starting point", async () => {
    const f = await setup();
    f.tg.click(10);
    f.bar.open(false, "");
    f.type("foo");
    expect([f.enter(), f.enter()]).toEqual([12, 18]);
    f.tg.click(1);
    f.bar.follow();
    // The count follows the caret before the next Enter.
    expect(f.count.textContent).toBe("2 of 5");
    expect([f.enter(), f.enter()]).toEqual([6, 12]);
    // Without follow() (no frame yet), Enter still reads the caret.
    f.tg.click(19);
    expect(f.enter()).toBe(24);
  });

  it("case C: closed, click, Ctrl+F with the word kept: the first match after the click", async () => {
    const f = await setup();
    f.tg.click(10);
    f.bar.open(false, "");
    f.type("foo");
    f.enter();
    f.bar.close();
    f.tg.click(20);
    f.bar.open(false, "");
    expect(f.input.value).toBe("foo");
    expect(f.count.textContent).toBe("5 of 5");
    expect(f.enter()).toBe(24);
  });

  it("a caret on a match's start finds that match; a selected match counts as passed", async () => {
    const f = await setup();
    f.tg.click(12);
    f.bar.open(false, "");
    f.type("foo");
    expect(f.enter()).toBe(12);
    // Text selected before Ctrl+F: it is the current match, Enter goes to the one after it.
    const g = await setup();
    g.tg.sel = { from: 12, to: 15 };
    g.bar.open(false, "foo");
    expect(g.input.value).toBe("foo");
    expect(g.count.textContent).toBe("3 of 5");
    expect(g.enter()).toBe(18);
    const h = await setup();
    h.tg.sel = { from: 12, to: 15 };
    h.bar.open(false, "foo");
    expect(h.enter(true)).toBe(6);
  });

  it("previous goes to the last match before the caret, and before the first to the last", async () => {
    const f = await setup();
    f.tg.click(10);
    f.bar.open(false, "");
    f.type("foo");
    expect([f.enter(true), f.enter(true), f.enter(true), f.enter(true)]).toEqual([6, 0, 24, 18]);
    expect(f.count.textContent).toBe("4 of 5");
  });

  it("BUG-007: previous skips a match that holds the caret (Shift+Enter, Shift+F3, the button)", async () => {
    const f = await setup();
    f.bar.open(false, "");
    f.type("foo");
    // The caret inside the second match (6..9): the one before it, not that match.
    f.tg.click(7);
    expect(f.enter(true)).toBe(0);
    f.tg.click(8);
    f.bar.step(-1);
    expect(f.tg.sel).toEqual({ from: 0, to: 3 });
    f.tg.click(7);
    f.button("find.previous").click();
    expect(f.tg.sel.from).toBe(0);
    expect(f.count.textContent).toBe("1 of 5");
    // A match that ends at the caret is before it.
    f.tg.click(9);
    expect(f.enter(true)).toBe(6);
    // A selection that is not a match: the last match that ends before its start.
    f.tg.sel = { from: 7, to: 14 };
    f.bar.step(-1);
    expect(f.tg.sel.from).toBe(0);
    // Inside the first match: wrap to the last.
    f.tg.click(1);
    expect(f.enter(true)).toBe(24);
    expect(f.count.textContent).toBe("5 of 5");
    // Next is unchanged: from inside a match, the next one after its start.
    f.tg.click(7);
    expect(f.enter()).toBe(12);
  });

  it("wraps from the end to the top, and F3 / Shift+F3 and the buttons do the same", async () => {
    const f = await setup();
    f.tg.click(26);
    f.bar.open(false, "");
    f.type("foo");
    expect(f.count.textContent).toBe("1 of 5");
    f.key(f.input, "F3");
    // F3 is the window's (shell.ts), which calls step(); the bar itself ignores it.
    expect(f.tg.sel.from).toBe(26);
    f.bar.step(1);
    expect(f.tg.sel.from).toBe(0);
    f.bar.step(-1);
    expect(f.tg.sel.from).toBe(24);
    f.tg.click(0);
    f.button("find.previous").click();
    expect(f.tg.sel.from).toBe(24);
    f.button("find.next").click();
    expect(f.tg.sel.from).toBe(0);
    f.button("find.next").click();
    expect(f.tg.sel.from).toBe(6);
    expect(f.count.textContent).toBe("2 of 5");
  });

  it("one match: next and previous stay on it; none: nothing moves", async () => {
    const f = await setup("a foo b");
    f.tg.click(5);
    f.bar.open(false, "");
    f.type("foo");
    expect([f.enter(), f.enter(), f.enter(true)]).toEqual([2, 2, 2]);
    f.type("bar");
    expect(f.count.textContent).toBe("No results");
    expect(f.enter()).toBe(2);
  });

  it("Replace replaces the current match and moves to the next one after it", async () => {
    const f = await setup();
    f.tg.click(10);
    f.bar.open(true, "");
    f.type("foo");
    f.repl.value = "X";
    f.repl.dispatchEvent(new Event("input"));
    f.key(f.repl, "Enter");
    expect(f.tg.text).toBe("foo a foo b X c foo d foo");
    expect(f.tg.sel).toEqual({ from: 16, to: 19 });
    expect(f.count.textContent).toBe("3 of 4");
    f.button("find.replace").click();
    expect(f.tg.text).toBe("foo a foo b X c X d foo");
    expect(f.tg.sel).toEqual({ from: 20, to: 23 });
    f.button("find.replaceAll").click();
    expect(f.tg.text).toBe("X a X b X c X d X");
    expect(f.count.textContent).toBe("No results");
  });

  it("Replace goes on after the end of the replacement, not inside it (review of M13, M3)", async () => {
    const f = await setup("foo a foo");
    f.bar.open(true, "");
    f.type("foo");
    f.repl.value = "foofoo";
    f.repl.dispatchEvent(new Event("input"));
    f.button("find.replace").click();
    expect(f.tg.text).toBe("foofoo a foo");
    // The caret is after the replacement (6): the next match is the one at 9, not 3..6 inside it.
    expect(f.tg.sel).toEqual({ from: 9, to: 12 });
    expect(f.count.textContent).toBe("3 of 3");
    f.button("find.replace").click();
    expect(f.tg.text).toBe("foofoo a foofoo");
    // Nothing after 15: it wraps to the first match, as Next does.
    expect(f.tg.sel).toEqual({ from: 0, to: 3 });
    expect(f.count.textContent).toBe("1 of 4");
  });

  it("raw view, a regular expression with a group: Replace goes on after the replacement (M3)", async () => {
    const { FindBar } = await import("./shell/findbar");
    let state: EditorState = createRawState("a1 b22 c333", "LF", []);
    let sel: Range = { from: 0, to: 0 };
    let current = -1;
    const tg: FindTarget = {
      regex: true,
      matches: (q) => rawMatches(state.doc.toString(), q)?.map(([from, to]) => ({ from, to })) ?? null,
      selection: () => sel,
      length: () => state.doc.length,
      show: (_r, c) => (current = c),
      select: (r) => (sel = r),
      replace: (q, at) => rawFindReplace({ ...q, all: at === null, from: at?.from })({ state, dispatch: (tr) => (state = tr.state) }),
    };
    const host = document.createElement("div");
    document.body.append(host);
    const bar = new FindBar(host, () => tg, () => undefined);
    bar.open(true, "");
    bar.query.regex = true;
    bar.query.find = String.raw`(\d+)`;
    bar.query.with = "<$1$1>";
    bar.update();
    expect(current).toBe(0);
    bar.replaceOne();
    expect(state.doc.toString()).toBe("a<11> b22 c333");
    expect(sel).toEqual({ from: 7, to: 9 });
    bar.replaceOne();
    expect(state.doc.toString()).toBe("a<11> b<2222> c333");
    expect(sel).toEqual({ from: 15, to: 18 });
    bar.replaceOne();
    expect(state.doc.toString()).toBe("a<11> b<2222> c<333333>");
    // Past the last match: back to the first, which is now inside the first replacement.
    expect(sel).toEqual({ from: 2, to: 4 });
  });
});
