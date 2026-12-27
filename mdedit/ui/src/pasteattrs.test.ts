// @vitest-environment jsdom
// BUG-012 (NF-3, F-2, F-11): pasted attributes are untrusted. Any page can write MDEdit's clipboard
// mark (`data-mdedit`, `data-md`) and ProseMirror's (`data-pm-slice`); whatever they hold, the
// document still goes to Rust and is saved. The view, its paste and the core here are the real ones.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Node as PMNode } from "prosemirror-model";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { EditorState as RawState } from "@codemirror/state";
import { afterAll, describe, expect, it } from "vitest";
import { CliCore } from "../../drivers/coder-2/cli-core";
import { createRawState, rawSnapshot } from "./cm/raw";
import { CHECKED, checkedMarkAttrs, checkedNodeAttrs, wellFormed } from "./pm/attrs";
import { Baseline } from "./pm/baseline";
import { toDelta } from "./pm/delta";
import { clipboardPlugin, MAX_DEPTH, pasteMarkdown } from "./pm/paste/index";
import type { ClipHost } from "./pm/paste/index";
import { schema } from "./pm/schema";

const { nodes } = schema;
const HALF = "\ud800";
const TOKEN = "$serde_json::private::RawValue";
const deep = (n: number): unknown => JSON.parse("[".repeat(n) + "]".repeat(n));
const p = (t = "") => nodes.paragraph.create(null, t ? schema.text(t) : null);

let said: string[] = [];
let fragment: (text: string) => Promise<object[]> = async () => [];
function open(doc: PMNode = nodes.doc.create(null, [p("start"), p()])): { view: EditorView; host: ClipHost } {
  said = [];
  const place = document.body.appendChild(document.createElement("div"));
  let view: EditorView;
  const host: ClipHost = {
    parseFragment: (t) => fragment(t),
    clipboardWrite: async () => undefined,
    importPastedFile: async () => null,
    savePastedImage: async () => "x.png",
    ensureSaved: async () => true,
    run: (c) => c(view.state, view.dispatch),
    message: (t) => void said.push(t),
  };
  const state = EditorState.create({ doc, plugins: [clipboardPlugin(host)] });
  view = new EditorView(place, { state: state.apply(state.tr.setSelection(TextSelection.atEnd(doc))) });
  return { view, host };
}
/** A clipboard event with this content; true when the page took it (else the browser would insert it). */
function clip(view: EditorView, type: "paste" | "copy", data: Record<string, string> = {}): { taken: boolean; data: Record<string, string> } {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { files: [], types: Object.keys(data), getData: (k: string) => data[k] ?? "", setData: (k: string, v: string) => void (data[k] = v), clearData: () => undefined } });
  view.dom.dispatchEvent(e);
  return { taken: e.defaultPrevented, data };
}
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const TAG: Record<string, string> = { math_inline: "code", html_inline: "code", footnote_ref: "sup", image: "img" };
const own = (type: string, md: string) => `<div data-mdedit="1"><p>a <${TAG[type] ?? "pre"} data-md-node="${type}" data-md="${attr(md)}">shown</${TAG[type] ?? "pre"}></p></div>`;
const marked = (context: string, content = "<p>text</p>", tag = "div", open_ = "0 0") => `<${tag} data-pm-slice="${open_} ${attr(context)}">${content}</${tag}>`;
function find(doc: PMNode, type: string): PMNode | null {
  let found: PMNode | null = null;
  doc.descendants((n) => (n.type.name === type && !found && (found = n), !found));
  return found;
}
const OWN = ["math_block", "diagram", "html_block", "link_defs", "raw_block", "image", "math_inline", "footnote_ref", "html_inline"];

/** The body the save sends: what serde_json must read. Levels of nesting, counted as it does. */
function body(doc: PMNode): { json: string; levels: number } {
  const json = JSON.stringify({ request: { snapshot: { kind: "delta", delta: toDelta(doc, new Baseline()) }, encoding: undefined } });
  const levels = (v: unknown): number => (typeof v === "object" && v !== null ? 1 + Math.max(0, ...Object.values(v).map(levels)) : 0);
  return { json, levels: levels(JSON.parse(json)) };
}
/** serde_json reads the body: under its limit of 128 levels, no half surrogate pair, no RawValue key; the document is one the schema allows. */
function readable(doc: PMNode) {
  const b = body(doc);
  expect(b.levels).toBeLessThan(127);
  expect(b.json).not.toMatch(/\\ud[89a-f]/i);
  expect(b.json).not.toContain(TOKEN);
  doc.check();
}

describe("the table of attributes", () => {
  it("names exactly the schema's nodes, marks and attributes", () => {
    const names = (types: Record<string, { spec: { attrs?: object | null } }>) => Object.fromEntries(Object.entries(types).map(([k, t]) => [k, Object.keys(t.spec.attrs ?? {}).sort()]));
    const table = (t: Record<string, object>) => Object.fromEntries(Object.entries(t).map(([k, a]) => [k, Object.keys(a).sort()]));
    expect(table(CHECKED.nodes)).toEqual(names(schema.nodes));
    expect(table(CHECKED.marks)).toEqual(names(schema.marks));
  });

  it("keeps every default of the schema, and nothing of another type", () => {
    const wrong = [deep(129), { [TOKEN]: `{"${TOKEN}":"1"}` }, { toString: 1 }, NaN, Infinity, -1, 1.5, 1e300];
    for (const [table, types, check] of [
      [CHECKED.nodes, schema.nodes, checkedNodeAttrs],
      [CHECKED.marks, schema.marks, checkedMarkAttrs],
    ] as const)
      for (const [name, attrs] of Object.entries(table))
        for (const a of Object.keys(attrs)) {
          const dflt = (types[name].spec.attrs as Record<string, { default: unknown }>)[a].default;
          const kept = check(name, { [a]: dflt })[a];
          expect([`${name}.${a}`, kept ?? dflt]).toEqual([`${name}.${a}`, dflt]);
          for (const v of wrong) {
            const got = check(name, { [a]: v });
            // (The one list, a table's alignments, keeps its length: other entries become null.)
            expect([`${name}.${a}`, name === "table" ? {} : got]).toEqual([`${name}.${a}`, {}]);
          }
        }
    expect(checkedNodeAttrs("table", { aligns: ["left", deep(200), "up", null] })).toEqual({ aligns: ["left", null, null, null] });
  });

  it("values of the right type outside the set or the range get the default", () => {
    const n = checkedNodeAttrs;
    expect(n("heading", { level: 7, style: "x", closing: "yes" })).toEqual({});
    expect(n("ordered_list", { start: 1_000_000_000, delim: "]" })).toEqual({});
    expect(n("code_block", { info: "a\nb", fence: "x", fenceLen: 9007199254740991 })).toEqual({});
    expect(n("math_block", { form: "dollar" })).toEqual({});
    expect(n("math_inline", { form: "dollars", display: 1 })).toEqual({});
    expect(n("diagram", { info: "rust" })).toEqual({});
    expect(n("raw_block", { kind: "a b" })).toEqual({});
    expect(n("alert", { kind: "danger" })).toEqual({});
    expect(n("image", { form: "x", width: -3 })).toEqual({});
    expect(n("footnote_ref", { label: "a]: b" })).toEqual({});
    expect(n("footnote_def", { label: "a\nb" })).toEqual({});
    expect(n("footnote_def", { label: "" })).toEqual({});
    expect(n("horizontal_rule", { raw: "# text" })).toEqual({});
    expect(n("doc", { eol: "CR", sid: 3 })).toEqual({});
    expect(n("constructor", { x: 1 })).toEqual({});
    expect(checkedMarkAttrs("code", { ticks: 1e9 })).toEqual({});
  });

  it("prototype keys do nothing", () => {
    const raw = JSON.parse('{"__proto__":{"tex":[[]],"evil":1},"constructor":{"x":1},"tex":"ok"}');
    const got = checkedNodeAttrs("math_block", raw);
    expect(Object.keys(got)).toEqual(["tex"]);
    expect(Object.getPrototypeOf(got)).toBe(Object.prototype);
    expect(checkedNodeAttrs("math_block", Object.create({ tex: "inherited" }))).toEqual({});
  });

  it("half a surrogate pair becomes U+FFFD; whole pairs, line ends and lengths stay", () => {
    expect(wellFormed(`a${HALF}b\udc00c\u{1f600}`)).toBe("a\ufffdb\ufffdc\u{1f600}");
    expect(checkedNodeAttrs("html_block", { src: `x${HALF}\r\ny\0` })).toEqual({ src: "x\ufffd\ny\ufffd" });
  });
});

describe("pasted HTML with MDEdit's mark", () => {
  const values = [deep(129), deep(2000), { [TOKEN]: `{"${TOKEN}":"1"}` }, { a: 1 }, [1], 7, 1e300, -1, true, null, "", `x${HALF}y`, "a\nb", "z".repeat(5000)];
  for (const type of OWN)
    it(`${type}: whatever its attributes hold, the document can be saved`, () => {
      const names = Object.keys(CHECKED.nodes[type]);
      for (const v of values) {
        const md = JSON.stringify(Object.fromEntries([...names, "evil"].map((a) => [a, v]))).replace(/^\{/, `{"__proto__":${JSON.stringify(v)},`);
        const { view } = open();
        expect(clip(view, "paste", { "text/html": own(type, md) }).taken).toBe(true);
        const n = find(view.state.doc, type);
        expect(n, type).not.toBeNull();
        expect(Object.keys(n!.attrs).sort()).toEqual(names.sort());
        readable(view.state.doc);
        view.destroy();
      }
    });

  it("data-md that is no JSON object, and HTML without the mark, is no node of MDEdit", () => {
    for (const html of [own("math_block", "[1"), own("math_block", "7"), own("math_block", "null"), own("math_block", '{"tex":"x"}').replace(' data-mdedit="1"', "")]) {
      const { view } = open();
      clip(view, "paste", { "text/html": html });
      expect(find(view.state.doc, "math_block")).toBeNull();
      readable(view.state.doc);
      view.destroy();
    }
  });

  it("the other rules that read attributes: labels, links, list numbers, languages, image sizes", () => {
    const pasted = (html: string) => {
      const { view } = open();
      clip(view, "paste", { "text/html": `<div data-mdedit="1">${html}</div>` });
      readable(view.state.doc);
      return view.state.doc;
    };
    const start = (v: string) => find(pasted(`<ol start="${v}"><li>a</li><li>b</li></ol>`), "ordered_list")!.attrs.start;
    expect(["0", "7", "2.5", "-4", "1e3", "99999999999999999999", "x", ""].map(start)).toEqual([0, 7, 2, 0, 1, 999_999_999, 1, 1]);
    const info = (v: string) => find(pasted(`<pre data-lang="${attr(v)}"><code>x</code></pre>`), "code_block")!.attrs.info;
    expect(["rust title=x", "a\nb", `r${HALF}`].map(info)).toEqual(["rust title=x", "", "r\ufffd"]);
    const label = (v: string) => find(pasted(`<div class="md-footnote" data-label="${attr(v)}"><div class="md-footnote-body"><p>x</p></div></div>`), "footnote_def")!.attrs.label;
    expect(["note", "a]b", "a\nb", ""].map(label)).toEqual(["note", "1", "1", "1"]);
    const width = (v: string) => find(pasted(`<p><img src="x.png" width="${v}"></p>`), "image")!.attrs.width;
    expect(["40", "1e300", "0.5", "-1", "9".repeat(30)].map(width)).toEqual([40, null, null, null, null]);
    const link = pasted(`<p><a data-href="u${HALF}" title="t${HALF}">x</a></p>`).lastChild!.firstChild!.marks[0].attrs;
    expect(link).toEqual({ href: "u\ufffd", title: "t\ufffd", form: "inline", label: null });
  });
});

describe("pasted HTML with ProseMirror's mark", () => {
  it("nodes named by the context have checked attributes, and only where the schema allows them", () => {
    // A table around bare text (ProseMirror never writes it): an empty table, still a valid document.
    const NO_TEXT = '["table",{"aligns":null}]';
    const chains: [string, string?, string?, string?][] = [
      [`["blockquote",{"sid":${JSON.stringify(deep(150))}}]`],
      ['["blockquote",{"sid":5}]'],
      [`["bullet_list",{"tight":${JSON.stringify(deep(150))},"marker":"xx"},"list_item",{"checked":{"${TOKEN}":"[]"}}]`],
      ['["ordered_list",{"start":1e300,"delim":[]},"list_item",null]'],
      ['["code_block",{"fenceLen":9007199254740991,"fence":"`"}]', "code", "span"],
      ['["heading",{"level":[[]]}]', "x", "span"],
      ['["math_block",{"tex":{}}]', "x", "span"],
      ['["doc",{"eol":[]}]'],
      ['["front_matter",{"src":[]}]', "x", "span"],
      ['["table",{"aligns":7},"table_row",{}]', "<p>x</p>"],
      [NO_TEXT, "x", "span"],
      ['["list_item",{}]'],
      ['["bullet_list",{}]', "x", "span"],
      ['["blockquote",{}]', "x", "span"],
      ['["constructor",{}]'],
      ['["__proto__",{}]'],
      ["null"],
      ["7"],
      ["{}"],
      ['["blockquote"]'],
      ["[[]]"],
      [JSON.stringify(Array.from({ length: 50_000 }, () => ["blockquote", {}]).flat())],
      ["[]", "x", "div", "9 9"],
      ["[]", "x", "div", "0 0"],
      ["[]", "<ul><li><p>x</p></li></ul>", "div", "0 3"],
      ["[]", "<ul><li><p>x</p></li></ul>", "div", "3 0 -7"],
      ["[]", "<table><tr><td>x</td></tr></table>", "div", "2 2"],
    ];
    for (const [context, content, tag, open_] of chains) {
      const { view } = open();
      const { taken } = clip(view, "paste", { "text/html": marked(context, content, tag, open_) });
      expect([context.slice(0, 60), taken]).toEqual([context.slice(0, 60), true]);
      expect([context.slice(0, 60), view.state.doc.textContent.replace("start", "")]).toEqual([context.slice(0, 60), /code/.test(content ?? "") ? "code" : context === NO_TEXT ? "" : content ? "x" : "text"]);
      readable(view.state.doc);
      view.state.doc.descendants((n) => void expect(n.attrs.sid ?? null).toBeNull());
      view.destroy();
    }
  });
});

describe("nesting", () => {
  const quotes = (n: number) => `${"<blockquote>".repeat(n)}<p>deep</p>${"</blockquote>".repeat(n)}`;
  const lists = (n: number) => `${"<ul><li><p>x</p>".repeat(n)}${"</li></ul>".repeat(n)}`;
  const mixed = (n: number) => `${"<blockquote><ul><li><p>x</p>".repeat(n)}<table><tr><td>cell</td></tr></table>${"</li></ul></blockquote>".repeat(n)}`;
  it("up to what a file can hold it is kept; deeper, the containers give way and the text stays", () => {
    const levels = (doc: PMNode) => {
      let most = 0;
      doc.descendants((_n, pos) => void (most = Math.max(most, doc.resolve(pos).depth + 1)));
      return most;
    };
    for (const [html, words] of [[quotes(30), 1], [quotes(300), 1], [lists(10), 10], [lists(150), 150], [mixed(5), 6], [mixed(80), 81]] as [string, number][]) {
      const { view } = open();
      clip(view, "paste", { "text/html": html });
      readable(view.state.doc);
      expect(levels(view.state.doc)).toBeLessThanOrEqual(40);
      expect(view.state.doc.textContent.match(/deep|x|cell/g)!.length).toBe(words);
      view.destroy();
    }
    const { view } = open();
    clip(view, "paste", { "text/html": quotes(30) });
    expect(levels(view.state.doc)).toBe(32);
  });

  it("pasted again and again into the deepest place, as HTML or as Markdown", async () => {
    const { view, host } = open();
    fragment = async () => [Array.from({ length: 32 }).reduce<object>((n) => ({ type: "blockquote", content: [n] }), { type: "paragraph", content: [{ type: "text", text: "deep" }] })];
    const deepest = () => {
      let at = 0;
      let most = 0;
      view.state.doc.descendants((n, pos) => {
        const d = view.state.doc.resolve(pos).depth;
        if (n.isTextblock && d >= most) [at, most] = [pos + 1, d];
      });
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    };
    for (let i = 0; i < 6; i++) {
      deepest();
      if (i % 2) clip(view, "paste", { "text/html": quotes(30) });
      else await pasteMarkdown(view, "> x", host);
      readable(view.state.doc);
    }
    fragment = async () => [];
  });

  it("a drop far down that nests too deep is refused, with a message", () => {
    let inner: PMNode = p("x");
    for (let i = 0; i < 45; i++) inner = nodes.blockquote.create(null, inner);
    const { view } = open(nodes.doc.create(null, [inner]));
    const before = view.state.doc;
    let more: PMNode = p("y");
    for (let i = 0; i < 20; i++) more = nodes.blockquote.create(null, more);
    view.dispatch(view.state.tr.insert(45, more).setMeta("uiEvent", "drop"));
    expect(view.state.doc).toBe(before);
    expect(said).toEqual(["This content could not be inserted."]);
    view.dispatch(view.state.tr.insertText("typed", 47));
    expect(view.state.doc.textContent).toContain("typed");
    // The limit itself still goes through: marks with attributes on the deepest text.
    let most: PMNode = nodes.paragraph.create(null, schema.text("x", [schema.marks.link.create({ href: "u" })]));
    for (let i = 0; i < MAX_DEPTH - 2; i++) most = nodes.blockquote.create(null, most);
    readable(nodes.doc.create(null, most));
  });
});

describe("half a surrogate pair", () => {
  it("in pasted text, typed text, an attribute set by a command, and the raw view", () => {
    const { view } = open();
    clip(view, "paste", { "text/html": `<p>a${HALF}b <b>c${HALF}</b></p>` });
    clip(view, "paste", { "text/plain": `d${HALF}` });
    readable(view.state.doc);
    // Not by a paste: the delta is clean all the same.
    view.dispatch(view.state.tr.insert(0, nodes.paragraph.create(null, [schema.text(`t${HALF}`, [schema.marks.link.create({ href: HALF })]), nodes.image.create({ src: HALF })])));
    readable(view.state.doc);
    const raw = createRawState("a", "LF", []);
    const next: RawState = raw.update({ changes: { from: 1, insert: `${HALF}\u{1f600}` } }).state;
    expect(rawSnapshot(next).text).toBe("a\ufffd\u{1f600}");
  });
});

const CLI = path.join(import.meta.dirname, "..", "..", "target", "release", process.platform === "win32" ? "mdedit-cli.exe" : "mdedit-cli");
const core = fs.existsSync(CLI) ? new CliCore() : null;
afterAll(() => core?.close());

describe.skipIf(!core)("through the core", () => {
  const FULL = [
    "# T", "", "Math $a+b$, $`c`$, $$d$$, note[^n], raw <kbd>k</kbd> <br> <x-y>, ![a \"q\"](i.png \"t\"), <img src=\"j.png\" alt=\"\" width=\"40\" id=\"z\">, ![r][ref].", "",
    "$$", "x", "y", "$$", "", "```math", "z", "```", "", "```mermaid theme=x", "graph TD", "```", "", "<div>", "html & \"q\"", "</div>", "", "[ref]: r.png \"R\"", "", "```rust title=x", "fn", "```", "",
    "0. zero", "1. one", "", "- [x] done", "", "> [!TIP]", "> hint", "", "| a | b |", "|:-:|--:|", "| 1 | 2 |", "", "---", "", "[^n]: the note", "",
  ].join("\n");
  async function load(text: string): Promise<PMNode> {
    const file = path.join(os.tmpdir(), `mdedit-attrs-${process.pid}-${Math.random().toString(36).slice(2)}.md`);
    fs.writeFileSync(file, text);
    const opened = await core!.open(file, "windows-1252");
    return PMNode.fromJSON(schema, opened.doc!);
  }

  it("a genuine copy pastes back as the same nodes, attributes included", async () => {
    const doc = await load(FULL);
    const seen = new Set<string>();
    const { view } = open(doc);
    const attrsOf = (n: PMNode) => ({ ...n.attrs, sid: null });
    const spots: [string, number, PMNode][] = [];
    doc.descendants((n, pos) => void (OWN.includes(n.type.name) && spots.push([n.type.name, pos, n])));
    for (const [type, pos, n] of spots) {
      view.updateState(EditorState.create({ doc, plugins: view.state.plugins, selection: NodeSelection.create(doc, pos) }));
      const html = clip(view, "copy").data["text/html"];
      const other = open();
      clip(other.view, "paste", { "text/html": html });
      const back = find(other.view.state.doc, type);
      expect([type, back && attrsOf(back)]).toEqual([type, attrsOf(n)]);
      seen.add(type);
      other.view.destroy();
    }
    expect([...seen].sort()).toEqual(OWN.filter((t) => t !== "raw_block").sort());
    // The whole document: the blocks with attributes of their own rules.
    view.updateState(EditorState.create({ doc, plugins: view.state.plugins, selection: TextSelection.create(doc, 1, doc.content.size) }));
    const html = clip(view, "copy").data["text/html"];
    const other = open();
    clip(other.view, "paste", { "text/html": html });
    for (const [type, keys] of [["code_block", ["info"]], ["ordered_list", ["start"]], ["list_item", ["checked"]], ["alert", ["kind"]], ["footnote_def", ["label"]]] as const) {
      const [a, b] = [find(doc, type)!, find(other.view.state.doc, type)!];
      expect([type, keys.map((k) => b?.attrs[k])]).toEqual([type, keys.map((k) => a.attrs[k])]);
    }
  });

  it("hostile pastes at random: every save and every recovery text succeeds", async () => {
    let seed = 12;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const pick = <T>(xs: readonly T[]): T => xs[rnd(xs.length)];
    const bits = ["`", "```", "~~~", "$$", "$", "\n", "\r", "\0", "<!--", "-->", "<div>", "</div>", "]", "[", "[^1]:", "(", ")", "\\", "|", "> ", "- ", "1. ", "---", "...", "a", " ", "\t", "\u00a0", HALF, "\u{1f600}", "&#0;", "=", "mermaid", "math", "<img src=x>", "[x]: y"];
    const str = () => Array.from({ length: rnd(9) }, () => pick(bits)).join("");
    const value = (known: unknown[]): unknown => pick([str, str, str, () => pick(known), () => rnd(2000) - 5, () => 2 ** rnd(60), () => deep(rnd(300)), () => ({ [TOKEN]: str() }), () => pick([true, false, null])])();
    const words = ["dollars", "fence", "dollar", "code", "md", "ref", "html", "setext", "indented", "spaces", "note", "left"];
    const md = (type: string) => JSON.stringify(Object.fromEntries(Object.keys(CHECKED.nodes[type]).map((a) => [a, value(words)])));
    const wraps = ["blockquote", "bullet_list", "ordered_list", "list_item", "alert", "footnote_def", "table", "table_row", "table_cell", "code_block", "heading", "math_block", "doc", "paragraph", "image"];
    await load("# T\n\nstart\n");
    for (let round = 0; round < 150; round++) {
      let html = "";
      for (let k = 0; k <= rnd(4); k++) {
        const type = pick(OWN);
        html += rnd(3) ? own(type, md(type)) : `<blockquote><ol start="${attr(str())}"><li>${own(type, md(type))}</li></ol></blockquote><div data-mdedit="1"><pre data-lang="${attr(str())}">${attr(str())}</pre><div class="md-footnote" data-label="${attr(str())}"><div class="md-footnote-body">x</div></div><a data-href="${attr(str())}" title="${attr(str())}">l</a></div>`;
      }
      if (rnd(2)) html = marked(JSON.stringify(Array.from({ length: rnd(4) }, () => [pick(wraps), { ...JSON.parse(md(pick(wraps))) }]).flat()), html, pick(["div", "span"]), `${rnd(4)} ${rnd(4)}`);
      const { view } = open();
      const where = JSON.stringify(html).slice(0, 1500);
      expect(clip(view, "paste", { "text/html": html }).taken, where).toBe(true);
      const doc = view.state.doc;
      try {
        readable(doc);
        const delta = toDelta(doc, new Baseline());
        await core!.toText(delta);
        const saved = await core!.save({ kind: "delta", delta }, { saveAs: "utf-8" });
        expect(saved.status).toBe("saved");
      } catch (e) {
        throw new Error(`round ${round}: ${(e as Error).message}\n${where}`);
      }
      view.destroy();
    }
  }, 120_000);
});
