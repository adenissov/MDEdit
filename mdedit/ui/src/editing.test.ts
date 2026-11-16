// Milestone 7's editing commands on the model (ARCHITECTURE §6.5–§6.7): Insert commands and where
// the caret goes, table navigation, the typing rules, paste conversion of rich content (with a DOM
// from happy-dom), and copy as Markdown and paste of Markdown through the real core (the CLI emit
// server). Everything here is the code the window runs.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Window } from "happy-dom";
import { DOMParser as PMDOMParser, Fragment, Node as PMNode, Slice } from "prosemirror-model";
import { DocController } from "./controller/index";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import type { Command, Plugin } from "prosemirror-state";
import { afterAll, describe, expect, it } from "vitest";
import { CliCore } from "../../drivers/coder-2/cli-core";
import * as cmd from "./commands";
import { enterRuleMemory, enterRules, pipeCells, typingRules, undoEnterRule } from "./pm/inputrules";
import { history, undo, undoDepth } from "prosemirror-history";
import { schema } from "./pm/schema";
import { linkDefs } from "./pm/paste/index";

const { nodes, marks } = schema;
const win = new Window();
(globalThis as unknown as { DOMParser: unknown }).DOMParser = win.DOMParser;
const { cleanPastedHTML, copiedDoc } = await import("./pm/paste/index");

const p = (text = "") => nodes.paragraph.create(null, text ? schema.text(text) : null);
const docOf = (...blocks: PMNode[]) => nodes.doc.create(null, blocks);
const stateAt = (doc: PMNode, pos: number) => EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
function run(state: EditorState, c: Command): EditorState {
  let next = state;
  expect(c(state, (tr) => (next = state.apply(tr)))).toBe(true);
  return next;
}

describe("Insert commands (§6.6)", () => {
  it("a block takes the place of an empty paragraph, else goes after the caret's block", () => {
    let s = stateAt(docOf(p("a"), p()), 4);
    s = run(s, cmd.insertBlockHere(cmd.emptyTable(2, 2)));
    expect(s.doc.child(1).type).toBe(nodes.table);
    expect(s.doc.childCount).toBe(2);
    // The caret is in the first header cell.
    expect(s.selection.$from.parent.type).toBe(nodes.table_header);
    s = stateAt(docOf(p("a"), p("b")), 2);
    s = run(s, cmd.insertBlockHere(cmd.buildBlock({ kind: "code", language: "rust", code: "" })));
    expect(s.doc.child(1).type).toBe(nodes.code_block);
    expect(s.doc.child(1).attrs.info).toBe("rust");
    expect(s.selection.$from.parent.type).toBe(nodes.code_block);
  });

  it("a formula or diagram is selected whole; after a rule the caret is in a paragraph", () => {
    let s = run(stateAt(docOf(p()), 1), cmd.insertBlockHere(cmd.buildBlock({ kind: "math", tex: "x" })));
    expect(s.selection).toBeInstanceOf(NodeSelection);
    expect((s.selection as NodeSelection).node.type).toBe(nodes.math_block);
    s = run(stateAt(docOf(p("end")), 4), cmd.insertBlockHere(cmd.buildBlock({ kind: "hr" })));
    expect(s.doc.child(1).type).toBe(nodes.horizontal_rule);
    expect(s.doc.child(2).type).toBe(nodes.paragraph);
    expect(s.selection.$from.parent).toBe(s.doc.child(2));
  });

  it("front matter goes to the top, once", () => {
    const fm = cmd.buildBlock({ kind: "front_matter", source: "title: x" });
    const s = run(stateAt(docOf(p("a")), 2), cmd.insertBlockHere(fm));
    expect(s.doc.firstChild!.type).toBe(nodes.front_matter);
    expect(cmd.insertBlockHere(fm)(s)).toBe(false);
  });
});

describe("table navigation (§6.6)", () => {
  const table = () => docOf(cmd.buildBlock({ kind: "table", rows: [["h1", "h2"], ["a", "b"]] }), p("after"));
  it("Tab goes to the next cell with its text selected, Shift+Tab back", () => {
    let s = stateAt(table(), 3);
    s = run(s, cmd.tableMove(1));
    expect(s.doc.textBetween(s.selection.from, s.selection.to)).toBe("h2");
    s = run(s, cmd.tableMove(1));
    expect(s.doc.textBetween(s.selection.from, s.selection.to)).toBe("a");
    s = run(s, cmd.tableMove(-1));
    expect(s.doc.textBetween(s.selection.from, s.selection.to)).toBe("h2");
  });

  it("Tab in the last cell and Enter in the last row add a row (one transaction)", () => {
    let s = stateAt(table(), 3);
    for (let i = 0; i < 3; i++) s = run(s, cmd.tableMove(1));
    s = run(s, cmd.tableMove(1));
    expect(s.doc.firstChild!.childCount).toBe(3);
    expect(cmd.cellAt(s)).toMatchObject({ row: 3, col: 1 });
    s = run(s, cmd.tableMove("down"));
    expect(s.doc.firstChild!.childCount).toBe(4);
    expect(cmd.cellAt(s)).toMatchObject({ row: 4, col: 1 });
    expect(cmd.tableMove(1)(stateAt(table(), table().content.size - 2))).toBe(false);
  });
});

describe("leaving a table; gap cursors (review F2)", () => {
  const doc = () =>
    docOf(
      cmd.buildBlock({ kind: "quote", text: "q" }),
      cmd.buildBlock({ kind: "table", rows: [["h1", "h2"], ["a", "b"]] }),
      cmd.buildBlock({ kind: "list", style: "bullet", items: ["x", "y"] }),
      cmd.buildBlock({ kind: "alert", type: "note", text: "n" }),
      nodes.footnote_def.create({ label: "1" }, p("f")),
      cmd.buildBlock({ kind: "table", rows: [["t"], ["u"]] }),
    );
  it("ArrowDown in the last row and ArrowUp in the first leave the table", () => {
    const d = doc();
    let t = -1;
    d.forEach((n, pos) => {
      if (n.type === nodes.table && t < 0) t = pos;
    });
    const end = t + d.nodeAt(t)!.nodeSize;
    // In "b" (last row): down goes to the list's first item.
    let s = run(stateAt(d, end - 3), cmd.tableArrow(1));
    expect(s.selection.$from.parent.textContent).toBe("x");
    s = run(stateAt(d, t + 3), cmd.tableArrow(-1));
    expect(s.selection.$from.parent.textContent).toBe("q");
    // Between rows: the same column of the next row (in WebView2 the browser moved along the row of
    // empty cells instead; milestone 7 e2e).
    s = run(stateAt(d, t + 3), cmd.tableArrow(1));
    expect(cmd.cellAt(s)).toMatchObject({ row: 2, col: 1 });
    s = run(stateAt(d, t + 7), cmd.tableArrow(1));
    expect(cmd.cellAt(s)).toMatchObject({ row: 2, col: 2 });
    s = run(s, cmd.tableArrow(-1));
    expect(cmd.cellAt(s)).toMatchObject({ row: 1, col: 2 });
    // A table at the end of the document: a new paragraph after it.
    const last = d.content.size - 3;
    s = run(stateAt(d, last), cmd.tableArrow(1));
    expect(s.doc.lastChild!.type).toBe(nodes.paragraph);
    expect(s.selection.$from.parent).toBe(s.doc.lastChild);
  });

  it("a table command keeps the caret in its cell (Format > Table > Alignment, then ArrowDown)", () => {
    const d = docOf(cmd.buildBlock({ kind: "table", rows: [["h1", "h2"], ["a", "b"]] }), p("after"), p("more"));
    // The caret after "b".
    const s0 = stateAt(d, d.firstChild!.nodeSize - 3);
    expect(cmd.cellAt(s0)).toMatchObject({ row: 2, col: 2 });
    const s = run(s0, cmd.tableSetAlign(0, 2, "right"));
    expect(cmd.cellAt(s)).toMatchObject({ row: 2, col: 2 });
    expect(s.selection.from).toBe(s0.selection.from);
    // So ArrowDown leaves to the paragraph right below, not the one after it.
    expect(run(s, cmd.tableArrow(1)).selection.$from.parent.textContent).toBe("after");
  });

  it("no gap cursor inside a table; text typed at any other gap goes into a paragraph", async () => {
    const { GapCursor } = await import("prosemirror-gapcursor");
    const d = doc();
    for (let pos = 0; pos <= d.content.size; pos++) {
      const $pos = d.resolve(pos);
      if (!(GapCursor as unknown as { valid($p: typeof $pos): boolean }).valid($pos)) continue;
      expect([nodes.table, nodes.table_row]).not.toContain($pos.parent.type);
      // What the gap cursor wraps typed text in (prosemirror-gapcursor's beforeinput).
      const wrap = $pos.parent.contentMatchAt($pos.index()).findWrapping(schema.nodes.text);
      expect(wrap, `at ${pos} in ${$pos.parent.type.name}`).not.toBeNull();
      expect(wrap!.map((t) => t.name)).not.toContain("table_cell");
      expect(wrap!.map((t) => t.name)).not.toContain("table_header");
    }
  });
});

describe("typing rules (§6.5)", () => {
  const plugin = typingRules() as Plugin & { props: { handleTextInput: (v: unknown, from: number, to: number, text: string) => boolean } };
  /** Types `text` character by character through the input rules, as the view would. */
  function type(state: EditorState, text: string): EditorState {
    const st = { state: state.reconfigure({ plugins: [plugin] }) };
    const view = { get state() { return st.state; }, dispatch: (tr: import("prosemirror-state").Transaction) => (st.state = st.state.apply(tr)), composing: false };
    for (const ch of text) {
      const { from, to } = st.state.selection;
      if (!plugin.props.handleTextInput(view, from, to, ch)) view.dispatch(st.state.tr.insertText(ch, from, to));
    }
    return st.state;
  }
  it("block syntax at the start of a paragraph", () => {
    expect(type(stateAt(docOf(p()), 1), "## Title").doc.firstChild!.attrs).toMatchObject({ level: 2 });
    const bullet = type(stateAt(docOf(p()), 1), "* item").doc.firstChild!;
    expect([bullet.type, bullet.attrs.marker]).toEqual([nodes.bullet_list, "*"]);
    const ordered = type(stateAt(docOf(p()), 1), "3) three").doc.firstChild!;
    expect([ordered.type, ordered.attrs.start, ordered.attrs.delim]).toEqual([nodes.ordered_list, 3, ")"]);
    const task = type(stateAt(docOf(p()), 1), "- [x] done").doc.firstChild!.firstChild!;
    expect([task.attrs.checked, task.textContent]).toEqual([true, "done"]);
    expect(type(stateAt(docOf(p()), 1), "> quote").doc.firstChild!.type).toBe(nodes.blockquote);
  });

  it("inline syntax on its closing delimiter, not inside a word or code", () => {
    const strong = type(stateAt(docOf(p()), 1), "a **bold** b").doc.firstChild!;
    expect(strong.textContent).toBe("a bold b");
    expect(strong.child(1).marks.map((m) => m.type)).toEqual([marks.strong]);
    expect(type(stateAt(docOf(p()), 1), "x *it* y").doc.firstChild!.child(1).marks[0].type).toBe(marks.em);
    expect(type(stateAt(docOf(p()), 1), "snake_case_name").doc.firstChild!.textContent).toBe("snake_case_name");
    expect(type(stateAt(docOf(p()), 1), "a `code` b").doc.firstChild!.child(1).marks[0].type).toBe(marks.code);
    expect(type(stateAt(docOf(p()), 1), "~~gone~~").doc.firstChild!.child(0).marks[0].type).toBe(marks.strike);
    const math = type(stateAt(docOf(p()), 1), "so $x^2$ now").doc.firstChild!;
    expect(math.child(1).type).toBe(nodes.math_inline);
    expect(math.child(1).attrs.tex).toBe("x^2");
    expect(type(stateAt(docOf(p()), 1), "costs $5 and $6").doc.firstChild!.textContent).toBe("costs $5 and $6");
    const link = type(stateAt(docOf(p()), 1), "[site](https://x.example)").doc.firstChild!.child(0);
    expect([link.text, link.marks[0].attrs.href]).toEqual(["site", "https://x.example"]);
    const auto = type(stateAt(docOf(p()), 1), "see www.example.org, and https://x.example/a ok").doc.firstChild!;
    const links = [] as string[];
    auto.forEach((n) => n.marks.forEach((m) => m.type === marks.link && links.push(`${n.text}|${m.attrs.href}|${m.attrs.form}`)));
    expect(links).toEqual(["www.example.org|http://www.example.org|bare", "https://x.example/a|https://x.example/a|bare"]);
    expect(auto.textContent).toBe("see www.example.org, and https://x.example/a ok");
    const code = docOf(nodes.code_block.create(null, schema.text("x")));
    expect(type(stateAt(code, 2), " **no**").doc.firstChild!.textContent).toBe("x **no**");
  });

  it("Enter after a fence, a rule, $$ or a pipe row", () => {
    const at = (text: string) => stateAt(docOf(p(text)), 1 + text.length);
    const code = run(at("```py"), enterRules).doc.firstChild!;
    expect([code.type, code.attrs.info]).toEqual([nodes.code_block, "py"]);
    const rule = run(at("***"), enterRules).doc;
    expect([rule.child(0).type, rule.child(1).type]).toEqual([nodes.horizontal_rule, nodes.paragraph]);
    expect(run(at("$$"), enterRules).doc.firstChild!.type).toBe(nodes.math_block);
    const table = run(at("| a | b |"), enterRules).doc.firstChild!;
    expect([table.type, table.childCount, table.firstChild!.textContent]).toEqual([nodes.table, 2, "ab"]);
    expect(enterRules(at("plain text"))).toBe(false);
    // Review F5: a sentence with a pipe is no table.
    expect(pipeCells("a | b")).toBeNull();
    expect(enterRules(at("Use the a | b form here"))).toBe(false);
    expect(pipeCells("| a | b |")).toEqual(["a", "b"]);
    expect(pipeCells("| a")).toBeNull();
  });

  it("Backspace right after an Enter rule gives the line back; the conversion is its own undo step (review F5)", () => {
    const base = EditorState.create({ doc: docOf(p("| a | b |")), plugins: [enterRuleMemory, history()] });
    let s = base.apply(base.tr.setSelection(TextSelection.create(base.doc, 10)));
    s = run(s, enterRules);
    expect(s.doc.firstChild!.type).toBe(nodes.table);
    const back = run(s, undoEnterRule);
    expect(back.doc.firstChild!.textContent).toBe("| a | b |");
    expect(back.selection.from).toBe(10);
    // Once something else happens, Backspace is Backspace again.
    s = run(s, cmd.typeText("x"));
    expect(undoEnterRule(s)).toBe(false);
    // Undo takes back the conversion only, not the line typed before it.
    let h = EditorState.create({ doc: docOf(p()), plugins: [history(), enterRuleMemory] });
    h = h.apply(h.tr.insertText("| a | b |", 1));
    h = run(h, enterRules);
    expect(undoDepth(h)).toBe(2);
    h = run(h, undo);
    expect(h.doc.firstChild!.type).toBe(nodes.paragraph);
    expect(h.doc.firstChild!.textContent).toBe("| a | b |");
  });

  it("Ctrl+Enter leaves a code block into the empty paragraph after it (review F4)", () => {
    const d = docOf(nodes.code_block.create(null, schema.text("x")), p(), p("after"));
    let s = run(stateAt(d, 2), cmd.exitCodeBlock);
    expect(s.doc.childCount).toBe(3);
    expect(s.selection.from).toBe(4);
    s = run(stateAt(docOf(nodes.code_block.create(null, schema.text("x")), p("after")), 2), cmd.exitCodeBlock);
    expect(s.doc.childCount).toBe(3);
    expect(pipeCells("|---|---|")).toEqual(["---", "---"]);
  });
});

describe("paste of rich content (§6.7, CMD-10)", () => {
  const parse = (html: string) => {
    const box = win.document.createElement("div");
    box.innerHTML = cleanPastedHTML(html);
    return PMDOMParser.fromSchema(schema).parseSlice(box as unknown as HTMLElement).content;
  };
  const marksOf = (f: Fragment) => {
    const out: string[] = [];
    f.descendants((n) => {
      if (n.isText && n.text!.trim()) out.push(`${n.text!.trim()}:${n.marks.map((m) => m.type.name).join("+")}`);
    });
    return out;
  };

  it("keeps what Markdown holds and the three HTML tags; drops colours and fonts", () => {
    const f = parse('<p><b>b</b> <i>i</i> <u>u</u> <s>s</s> <sub>2</sub> <sup>3</sup> <code>c</code> <span style="color:red;font-size:30px">plain</span> <span style="font-weight:700">heavy</span> <span style="font-style:italic">it</span> <span style="text-decoration:underline">ul</span></p>');
    expect(marksOf(f).map((x) => x.trim()).filter((x) => x && !x.startsWith(":"))).toEqual(["b:strong", "i:em", "u:underline", "s:strike", "2:sub", "3:sup", "c:code", "plain:", "heavy:strong", "it:em", "ul:underline"]);
  });

  it("Word's list paragraphs are a list; Google Docs' wrapper is not bold", () => {
    const word = parse("<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>1.<span>&nbsp;</span></span>One</p><p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>2.<span>&nbsp;</span></span>Two</p><p class=MsoListParagraph style='mso-list:l0 level2 lfo1'><span style='mso-list:Ignore'>o<span>&nbsp;</span></span>Deep</p>");
    expect(word.firstChild!.type).toBe(nodes.ordered_list);
    expect(word.firstChild!.childCount).toBe(2);
    expect(word.firstChild!.child(1).lastChild!.type).toBe(nodes.bullet_list);
    const gd = parse('<b style="font-weight:normal;" id="docs-internal-guid-x"><span style="font-weight:700">B</span><span> n</span></b>');
    expect(marksOf(gd)).toEqual(["B:strong", "n:"]);
  });

  it("task boxes, code languages, alerts, images and links", () => {
    const f = parse('<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> open</li></ul><pre><code class="language-rust">fn x(){}</code></pre><div class="markdown-alert markdown-alert-tip"><p class="markdown-alert-title">Tip</p><p>Hint</p></div><p><img src="https://x/y.png" alt="Y" width="40"> <a href="https://a/">a</a></p>');
    expect([f.child(0).child(0).attrs.checked, f.child(0).child(1).attrs.checked]).toEqual([true, false]);
    expect(f.child(1).attrs.info).toBe("rust");
    expect([f.child(2).type, f.child(2).attrs.kind, f.child(2).textContent]).toEqual([nodes.alert, "tip", "Hint"]);
    const img = f.child(3).firstChild!;
    expect([img.type, img.attrs.src, img.attrs.width]).toEqual([nodes.image, "https://x/y.png", 40]);
    expect(f.child(3).lastChild!.marks[0].attrs).toMatchObject({ href: "https://a/", form: "inline" });
  });

  it("MDEdit's own copy (data-mdedit) comes back as the same nodes; another page's look-alike does not", () => {
    const math = nodes.math_inline.create({ tex: "a+b" });
    const ref = nodes.footnote_ref.create({ label: "7" });
    const own = `<p data-mdedit="1">x <code class="md-math-inline" data-md-node="math_inline" data-md='${JSON.stringify(math.attrs)}'>$a+b$</code> <sup class="md-footnote-ref" data-md-node="footnote_ref" data-md='${JSON.stringify(ref.attrs)}'>[7]</sup></p>`;
    const f = parse(own);
    const kinds: string[] = [];
    f.descendants((n) => void kinds.push(n.type.name));
    expect(kinds).toContain("math_inline");
    expect(kinds).toContain("footnote_ref");
    const foreign = parse(own.replace(' data-mdedit="1"', ""));
    const k2: string[] = [];
    foreign.descendants((n) => void k2.push(n.type.name));
    expect(k2).not.toContain("math_inline");
    expect(k2).not.toContain("footnote_ref");
  });
});

const CLI = path.join(__dirname, "..", "..", "target", "release", process.platform === "win32" ? "mdedit-cli.exe" : "mdedit-cli");
const core = fs.existsSync(CLI) ? new CliCore() : null;
afterAll(() => core?.close());

describe.skipIf(!core)("copy as Markdown and paste of Markdown through the core (§6.7)", () => {
  async function session(text: string) {
    const file = path.join(os.tmpdir(), `mdedit-edit-${process.pid}-${Math.random().toString(36).slice(2)}.md`);
    fs.writeFileSync(file, text);
    const opened = await core!.open(file, "windows-1252");
    fs.rmSync(file);
    return PMNode.fromJSON(schema, opened.doc!);
  }
  const between = (doc: PMNode, a: string, b: string): [Slice, PMNode] => {
    let from = -1;
    let to = -1;
    doc.descendants((n, pos) => {
      if (n.isText && from < 0 && n.text!.includes(a)) from = pos + n.text!.indexOf(a);
      if (n.isText && n.text!.includes(b)) to = pos + n.text!.indexOf(b) + b.length;
    });
    const $from = doc.resolve(from);
    return [doc.slice(from, to), $from.node($from.sharedDepth(to))];
  };
  const md = (s: [Slice, PMNode]) => core!.fragmentMarkdown(copiedDoc(...s) as never);

  it("a part of a paragraph, a word in a list, list items and a table", async () => {
    const doc = await session("Some _em_ and **bold** with [l](https://u/) end.\n\n* one\n* two\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n");
    expect(await md(between(doc, "Some", "end"))).toBe("Some _em_ and **bold** with [l](https://u/) end");
    expect(await md(between(doc, "one", "one"))).toBe("one");
    expect(await md(between(doc, "one", "two"))).toBe("* one\n* two");
    let t = -1;
    doc.forEach((n, pos) => {
      if (n.type === nodes.table) t = pos;
    });
    const table = await core!.fragmentMarkdown(copiedDoc(doc.slice(t, t + doc.nodeAt(t)!.nodeSize)) as never);
    // (A copied table is new to the clipboard's document: it is written in the default table style, B10.)
    expect(table.split("\n")).toEqual(["| a   |   b |", "| --- | --: |", "| 1   |   2 |"]);
    // Two cells of a row: their row as a table of its own (with the header the grid needs), or their text.
    expect(await md(between(doc, "1", "2"))).toMatch(/1[\s\S]*2/);
  });

  it("pasted Markdown becomes nodes (no sids); front matter only at the start", async () => {
    const nodesJson = await core!.parseFragment("\n---\ntitle: x\n---\n\n# H\n\n- [ ] t\n");
    const kinds = nodesJson.map((j) => PMNode.fromJSON(schema, j).type.name);
    expect(kinds).not.toContain("front_matter");
    expect(kinds).toContain("heading");
    expect(JSON.stringify(nodesJson)).not.toContain('"sid":4');
    const slice = Slice.maxOpen(Fragment.from(nodesJson.map((j) => PMNode.fromJSON(schema, j))));
    expect(slice.size).toBeGreaterThan(0);
  });

  it("a pasted reference link uses the document's definitions (review DC4)", async () => {
    const doc = schema.nodes.doc.create(null, [schema.nodes.paragraph.create(null, schema.text("Old")), schema.nodes.link_defs.create({ src: "[gh]: https://github.com" })]);
    expect(linkDefs(doc)).toBe("[gh]: https://github.com");
    const nodesJson = await core!.parseFragment("See [GitHub][gh].", linkDefs(doc));
    const json = JSON.stringify(nodesJson);
    expect(json).toContain('"href":"https://github.com"');
    expect(json).toContain('"label":"gh"');
  });
});

describe.skipIf(!core)("a new document keeps its final line ending (review F13)", () => {
  it("after a first save that could not rebase (an empty paragraph), edits keep the final CRLF (F-4, B7)", async () => {
    const file = path.join(os.tmpdir(), `mdedit-f13-${process.pid}.md`);
    const c = new DocController(core!, await core!.create(file));
    c.run(cmd.typeText("Hello"));
    c.run(cmd.insertInline({ kind: "footnote", text: "" }));
    c.run(cmd.enter);
    await c.save();
    c.run(cmd.insertBlockHere(cmd.buildBlock({ kind: "hr" })));
    c.pm = c.pm!.apply(c.pm!.tr.setSelection(TextSelection.atEnd(c.pm!.doc)));
    c.run(cmd.typeText("A footnote."));
    await c.save();
    const saved = fs.readFileSync(file, "utf8");
    fs.rmSync(file);
    expect(saved.endsWith("[^1]: A footnote.\r\n")).toBe(true);
  });
});
