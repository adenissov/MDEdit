// @vitest-environment jsdom
// The M19 review (R1, R2, R3, R6) and BUG-013: cleaning pasted HTML and writing copied HTML never change
// the document's own words, take time in proportion to the input, and a paste is inserted once; only a
// paste or a drop can be refused. The view, its paste and its copy here are the real ones.
import { history, redo, undo } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import { DOMSerializer } from "prosemirror-model";
import { AllSelection, EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it } from "vitest";
import { cleanPastedHTML, clipboardPlugin, MAX_DEPTH, MAX_PADDING, pasteMarkdown } from "./pm/paste/index";
import type { ClipHost } from "./pm/paste/index";
import { schema } from "./pm/schema";

// (jsdom has none; ProseMirror makes one for a paste without an event.)
globalThis.ClipboardEvent ??= class extends Event {} as unknown as typeof ClipboardEvent;

const { nodes, marks } = schema;
const p = (...c: (string | PMNode)[]) => nodes.paragraph.create(null, c.map((x) => (typeof x === "string" ? schema.text(x) : x)));
const code = (t: string) => nodes.code_block.create(null, schema.text(t));

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

let said: string[] = [];
let images = 0;
let changes = 0;
function open(doc: PMNode = nodes.doc.create(null, [p()])): { view: EditorView; host: ClipHost } {
  said = [];
  images = changes = 0;
  let view: EditorView;
  const host: ClipHost = {
    parseFragment: async () => { throw new Error("no core"); },
    clipboardWrite: async () => undefined,
    importPastedFile: async () => null,
    savePastedImage: async () => `x${++images}.png`,
    ensureSaved: async () => true,
    run: (c) => c(view.state, view.dispatch),
    message: (t) => void said.push(t),
  };
  const state = EditorState.create({ doc, plugins: [clipboardPlugin(host), history()] });
  view = new EditorView(document.body.appendChild(document.createElement("div")), {
    state: state.apply(state.tr.setSelection(TextSelection.atEnd(doc))),
    dispatchTransaction(tr) {
      if (tr.docChanged) changes++;
      view.updateState(view.state.apply(tr));
    },
  });
  views.push(view);
  return { view, host };
}
function clip(view: EditorView, type: "paste" | "copy", data: Record<string, string> = {}, files: File[] = []): Record<string, string> {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { files, types: Object.keys(data), getData: (k: string) => data[k] ?? "", setData: (k: string, v: string) => void (data[k] = v), clearData: () => undefined } });
  view.dom.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(true);
  return data;
}
const pasted = (html: string) => {
  const { view } = open();
  clip(view, "paste", { "text/html": html });
  view.state.doc.check();
  return view.state.doc;
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const later = (ms = 30) => new Promise((r) => setTimeout(r, ms));

/** Words that look like what the clipboard code changes. */
const WORDS = [
  "data-pm-slice",
  '<p data-pm-slice="0 0 []">x</p>',
  '<p data-pm-slice="0 0 null">x</p>',
  '<img data-src="a.png">',
  '<a data-href="b" title="c">d</a>',
  "<o:p>x</o:p>",
  "<style>b{}</style>",
  "<style ",
  '<meta name="x"> <link rel="y">',
  "<!--[if mso]>x<![endif]--> y",
  "<!--[if x",
  "<![endif]-->",
  "mso-list: l0 level1 lfo1 mso-list: Ignore",
  "docs-internal-guid-1",
  "a mdedit-pending:1 data-mdedit",
  "\u00a0two  spaces\ttab &amp; &lt;",
];
/** Things that make the cleaning do something. */
const TRIGGERS: [string, string][] = [
  ["alone", ""],
  ["beside a style block", "<style>p{color:red}</style>"],
  ["beside a mark that does not fit", '<div data-pm-slice="0 0 null"></div>'],
  ["beside Word's list", "<p style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>1.</span>item</p>"],
  ["beside a wrapper of Google Docs", '<b id="docs-internal-guid-9" style="font-weight:normal"></b>'],
];

describe("pasted HTML: the document's words stay (review R1)", () => {
  for (const [what, extra] of TRIGGERS)
    it(`as text, inside <pre>, and in attributes, ${what}`, () => {
      for (const w of WORDS) {
        const line = w.replace(/[\u00a0\t ]+/g, " ").trim();
        expect(pasted(`${extra}<p>${esc(line)}</p>`).lastChild!.textContent).toBe(line);
        for (const t of [w, `\n${w}\n\nx\n`]) {
          // (The parser drops one line break after <pre>, and MDEdit's reader one at the end.)
          const pre = pasted(`${extra}<pre>\n${esc(t)}</pre>`).lastChild!;
          expect([w, pre.type.name, pre.textContent.replace(/\n$/, "")]).toEqual([w, "code_block", t.replace(/\n$/, "")]);
        }
        // In an attribute \`<\` needs no escape, and some programs write none.
        for (const a of [esc(line), line.replace(/&/g, "&amp;").replace(/"/g, "&quot;")]) {
          const img = pasted(`${extra}<p><img src="i.png" alt="${a}" title="${a}"></p>`).lastChild!.firstChild!;
          expect([img.attrs.alt, img.attrs.title]).toEqual([line, line]);
        }
      }
    });

  it("the reviewer's inputs", () => {
    expect(pasted("<p>about data-pm-slice here</p>").textContent).toBe("about data-pm-slice here");
    const doc = nodes.doc.create(null, [p("use data-pm-slice now"), code('<p data-pm-slice="0 0 []">'), p("end")]);
    expect(again(doc).toString()).toBe(doc.toString());
  });

  it("what lies between two conditional comments stays; what is inside one goes", () => {
    const doc = pasted("<!--[if !supportLists]--><p>one</p><!--[endif]--><p>two</p><!--[if gte mso 9]><xml>no</xml><![endif]--><p>three</p>");
    expect(doc.textContent).toBe("onetwothree");
  });

  it("styles are not applied, marks that do not fit are gone, also inside a template", () => {
    const html = cleanPastedHTML('<style>p{font-weight:700}</style><template><style>x</style><i data-pm-slice="0 0 null">t</i></template><p data-pm-slice="0 0 7">a</p>');
    expect(html).toBe("<template><i>t</i></template><p>a</p>");
    expect(cleanPastedHTML("<style>x</style><tr><td>b</td></tr>")).toBe("<tr><td>b</td></tr>");
    const fits = '<p data-pm-slice="1 1 []">a</p>';
    expect(cleanPastedHTML(fits)).toBe(fits);
    expect(pasted("<style>p{font-weight:700}</style><p>a</p>").firstChild!.firstChild!.marks).toEqual([]);
  });

  it("HTML made to read differently each time ends clean, or as text", () => {
    for (const html of ["<style>a</style><plaintext><p>x", '<form><math><mtext></form><form><mglyph><style></math><img src title="</style><style>*{}</style><p data-pm-slice=&quot;0 0 null&quot;>">']) {
      const out = cleanPastedHTML(html);
      expect(cleanPastedHTML(out)).toBe(out);
    }
  });
});

/** The document after copying all of it and pasting it over everything in a new one. */
function again(doc: PMNode): PMNode {
  const { view } = open(doc);
  view.dispatch(view.state.tr.setSelection(new AllSelection(doc)));
  const html = clip(view, "copy")["text/html"];
  const other = open();
  other.view.dispatch(other.view.state.tr.setSelection(new AllSelection(other.view.state.doc)));
  clip(other.view, "paste", { "text/html": html });
  return other.view.state.doc;
}

describe("copied HTML: the document's words stay (BUG-013, review R4)", () => {
  it("every look-alike comes back as it was: text, code, formulas, HTML, attributes", () => {
    for (const w of WORDS) {
      const t = `${w} "q" data-src="1" data-href="2" z`;
      const doc = nodes.doc.create(null, [
        p(`a ${t.replace(/[\u00a0\t ]+/g, " ")}`),
        p(schema.text(t.replace(/[\u00a0\t ]+/g, " "), [marks.code.create()]), " b"),
        code(`\n${t}\n\n x ${t}`),
        nodes.html_block.create({ src: t }),
        nodes.math_block.create({ tex: t }),
        p("c ", nodes.image.create({ src: "i.png", alt: t, title: t }), nodes.html_inline.create({ src: t }), schema.text("l", [marks.link.create({ href: 'u" data-src="v', title: t })])),
        p("end"),
      ]);
      const back = again(doc);
      expect(back.textContent).toBe(doc.textContent);
      expect(JSON.stringify(back)).toBe(JSON.stringify(doc));
    }
  });

  it("an ordinary document gives the same HTML as before: links with href, images with src", () => {
    const doc = nodes.doc.create(null, [
      p("a ", schema.text("l", [marks.link.create({ href: "https://x/?a=1&b=2", title: "t" })]), nodes.image.create({ src: "i.png", alt: "b", width: 40 })),
      nodes.bullet_list.create(null, [nodes.list_item.create({ checked: true }, p("task"))]),
      code("x"),
    ]);
    const { view } = open(doc);
    view.dispatch(view.state.tr.setSelection(new AllSelection(doc)));
    const html = clip(view, "copy")["text/html"];
    const box = document.implementation.createHTMLDocument("").createElement("div");
    box.append(DOMSerializer.fromSchema(schema).serializeFragment(doc.content, { document: box.ownerDocument }));
    for (const c of box.children) c.setAttribute("data-mdedit", "1");
    box.firstElementChild!.setAttribute("data-pm-slice", "0 0 []");
    const was = box.innerHTML.replace(/ data-src="/g, ' src="').replace(/ data-href="([^"]*)"/g, ' href="$1" data-href="$1"');
    const [a, b] = [html, was].map((h) => Object.assign(document.implementation.createHTMLDocument("").body, { innerHTML: h }));
    expect(a.querySelector("img")!.getAttribute("src")).toBe("i.png");
    expect(a.querySelector("a")!.getAttribute("href")).toBe("https://x/?a=1&b=2");
    expect(a.isEqualNode(b)).toBe(true);
  });
});

describe("what may be refused (review R2)", () => {
  const nested = (n: number, inner: PMNode = p("deep")) => Array.from({ length: n }).reduce<PMNode>((x) => nodes.blockquote.create(null, x), inner);
  it("undo and redo never, nor typing, nor a command", () => {
    const { view } = open(nodes.doc.create(null, [nested(MAX_DEPTH + 5), p("after")]));
    const before = view.state.doc;
    view.dispatch(view.state.tr.delete(0, before.firstChild!.nodeSize));
    const deleted = view.state.doc;
    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(before)).toBe(true);
    redo(view.state, view.dispatch);
    expect(view.state.doc.eq(deleted)).toBe(true);
    undo(view.state, view.dispatch);
    view.dispatch(view.state.tr.insertText("typed ", MAX_DEPTH + 6));
    view.dispatch(view.state.tr.insert(MAX_DEPTH + 5, nested(1, p("by a command"))));
    expect(view.state.doc.textContent).toBe("by a commandtyped deepafter");
    expect(said).toEqual([]);
  });

  it("the undo of a paste, a cut or a drop neither", () => {
    for (const meta of [["paste", true], ["uiEvent", "cut"], ["uiEvent", "drop"]] as const) {
      const { view } = open(nodes.doc.create(null, [nested(MAX_DEPTH + 5), p("after")]));
      const before = view.state.doc;
      view.dispatch(view.state.tr.replaceWith(0, before.firstChild!.nodeSize, p("new")).setMeta(meta[0], meta[1]));
      expect(view.state.doc.textContent).toBe("newafter");
      undo(view.state, view.dispatch);
      expect(view.state.doc.eq(before)).toBe(true);
    }
  });

  it("a paste and a drop that nest too deep are", () => {
    for (const meta of [["paste", true], ["uiEvent", "drop"]] as const) {
      const { view } = open(nodes.doc.create(null, [nested(45)]));
      const before = view.state.doc;
      view.dispatch(view.state.tr.insert(45, nested(20)).setMeta(meta[0], meta[1]));
      expect(view.state.doc).toBe(before);
      expect(said).toEqual(["This content could not be inserted."]);
    }
  });
});

describe("the time a paste takes (review R3)", () => {
  /** Runs it; the limits are far above what a linear way takes and far below what the old one took. */
  const within = <T>(ms: number, f: () => T): T => {
    const t0 = performance.now();
    const r = f();
    expect(performance.now() - t0).toBeLessThan(ms);
    return r;
  };
  const shape = (t: PMNode) => {
    const widths = new Set<number>();
    t.forEach((r) => widths.add(r.childCount));
    return { rows: t.childCount, widths: [...widths] };
  };

  it("one row of 1000 cells and 1000 rows of one: a grid of bounded size with every text, in order", () => {
    const wide = Array.from({ length: 1000 }, (_, i) => `h${i};`);
    const long = Array.from({ length: 1000 }, (_, i) => `r${i};`);
    const doc = within(15_000, () => pasted(`<table><tr>${wide.map((c) => `<td>${c}</td>`).join("")}</tr>${long.map((c) => `<tr><td>${c}</td></tr>`).join("")}</table>`));
    const t = doc.firstChild!;
    expect(t.type).toBe(nodes.table);
    expect(t.textContent).toBe([...wide, ...long].join(""));
    const s = shape(t);
    expect(s.widths).toHaveLength(1);
    expect(s.rows * s.widths[0]).toBeLessThanOrEqual(2000 + MAX_PADDING);
    expect(t.attrs.aligns).toHaveLength(s.widths[0]);
  }, 30_000);

  it("an ordinary uneven table is padded to its widest row, as before", () => {
    const t = pasted(`<table><tr><td>a</td></tr><tr>${"<td>b</td>".repeat(20)}</tr>${"<tr><td>c</td></tr>".repeat(200)}</table>`).firstChild!;
    expect(shape(t)).toEqual({ rows: 202, widths: [20] });
    // Many cells of its own allow as many empty ones.
    const big = pasted(`<table>${`<tr>${"<td>a</td>".repeat(12)}</tr><tr><td>b</td></tr>`.repeat(1000)}</table>`).firstChild!;
    expect(shape(big)).toEqual({ rows: 2000, widths: [12] });
  }, 30_000);

  it("unclosed comments, style blocks and tags", () => {
    for (const [bit, n] of [["<!--[if ", 160_000], ["<style ", 90_000], ["<o:p ", 200_000], ["<meta ", 200_000], ["<link ", 200_000], ["data-pm-slice ", 90_000], ["<!--[if x]>", 90_000], ["</style", 90_000]] as const) {
      within(8000, () => cleanPastedHTML(`<p>x</p>${bit.repeat(n)}`));
      within(8000, () => cleanPastedHTML(`<style>a</style><p>x</p>${bit.repeat(n)}`));
    }
  }, 120_000);

  it("loose rows are a table, whatever stands before them that is not content (F6)", () => {
    for (const before of ["", "<!-- c -->", "<!--[if gte mso 9]><xml><b>1</b></xml><![endif]-->", "<link rel=x>", "<o:p></o:p>", '<meta charset="utf-8">\n<link rel=x>\n<style>td{}</style><!--x--><o:p></o:p>']) {
      const doc = pasted(`${before}<tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>`);
      expect([before, doc.firstChild!.type.name, doc.textContent]).toEqual([before, "table", "abcd"]);
    }
    expect(pasted("<link rel=x>words<tr><td>a</td></tr>").textContent).toBe("wordsa");
    for (const bit of ["<!--", "<!---->", "<style>", "<link>", "<link ", " "]) within(8000, () => cleanPastedHTML(bit.repeat(100_000)));
  }, 60_000);

  it("HTML the browser itself cannot read in time is inserted as its text", () => {
    const words = "first < & last";
    for (const html of [
      `<p>first &lt; &amp; last</p>${Array.from({ length: 5000 }, (_, i) => `<font id=a${i}><p>`).join("")}w`,
      `<p>first &lt; &amp; last</p>${"<span>".repeat(20_000)}w`,
      `<p>first &lt; &amp; last</p><table>${"<b>".repeat(20_000)}w`,
      `<p>first &lt; &amp; last</p><style>no</style><template>${"<span>".repeat(20_000)}w`,
    ]) {
      const doc = within(8000, () => pasted(html));
      expect(doc.textContent).toBe(`${words}w`);
      expect(doc.firstChild!.textContent).toBe(words);
    }
    // What a whole document reads differently from a part of one, or leaves out, does not hide the rest.
    for (const before of ["<frameset>", "<html><head><frameset>", "<!-- --><frameset></frameset>", "<select><template>", "<tr><td>", "<svg><template>"]) {
      const html = cleanPastedHTML(`${before}${"<span>".repeat(3000)}w`);
      expect([before, html]).toEqual([before, "<p>w</p>"]);
    }
    // The text alone: comments, attributes and style blocks are not text, and hide none (F5).
    const deep = "<b>".repeat(700);
    for (const [html, text] of [
      ["BEFORE<!-- <style --><p>AFTER</p>", "BEFORE|AFTER"],
      ["BEFORE<!-- <script> --!><p>AFTER</p>", "BEFORE|AFTER"],
      ['BEFORE<p title="<style">AFTER</p>', "BEFORE|AFTER"],
      ["BEFORE<p title = '> <script>' class=x>AFTER</p>", "BEFORE|AFTER"],
      ["BEFORE<style>p > b { }</style><script>if (a<b) c</script>AFTER 1 < 2 &lt; 3", "BEFOREAFTER 1 < 2 < 3"],
      ["BEFORE<!--[if !supportLists]-->1.<!--[endif]-->AFTER", "BEFORE1.AFTER"],
      ["BEFORE<!--><p>AFTER</p>", "BEFORE|AFTER"],
    ]) {
      const box = document.createElement("div");
      box.innerHTML = cleanPastedHTML(`${deep}${html}${" ".repeat(2100)}`);
      expect([html, box.querySelector("b"), [...box.children].map((c) => c.textContent!.trim()).join("|")]).toEqual([html, null, text]);
    }
    for (const bit of ["<a b=\"", "<a b='>\" ", "<!--", "<style>", "<a b=\">\" ", "<", "</", "= "]) within(8000, () => cleanPastedHTML(`${"<span>".repeat(3000)}${bit.repeat(200_000)}`));
    // Deep, but not that deep: read as always.
    const doc = pasted(`${"<div>".repeat(150)}<p><b>x</b></p>${"<p>filler</p>".repeat(300)}`);
    expect(doc.firstChild!.firstChild!.marks).toHaveLength(1);
  }, 60_000);

  it("many loose siblings: the same nodes as a few of them", () => {
    const kinds = (doc: PMNode) => { const out: string[] = []; doc.forEach((n) => out.push(`${n.type.name} ${n.childCount}`)); return out; };
    const [some, many] = [20, 2000];
    for (const [html, unit] of [["x<br>", 2], ["<li>a</li>", 1]] as const) {
      const few = kinds(pasted(`${html.repeat(some)}<p>y</p>${html.repeat(some)}`));
      const lot = kinds(within(20_000, () => pasted(`${html.repeat(many)}<p>y</p>${html.repeat(many)}`)));
      const by = (n: number) => (k: string) => k.replace(/\d+$/, (c) => (Number(c) > 1 ? String(Number(c) - n * unit) : c));
      expect([html, lot.map(by(many))]).toEqual([html, few.map(by(some))]);
    }
  }, 60_000);

  it("many tables in one paste share the empty cells they may get (F2)", () => {
    const doc = within(15_000, () => pasted(`<table><tr>${"<td>".repeat(100)}</tr>${"<tr><td>x".repeat(100)}</table>`.repeat(20)));
    let cells = 0;
    doc.descendants((n) => void ((n.type === nodes.table_cell || n.type === nodes.table_header) && cells++));
    expect(cells).toBeLessThanOrEqual(20 * 200 + MAX_PADDING);
    expect(doc.textContent).toBe("x".repeat(2000));
  }, 30_000);

  /** What the parser gives for a table: every row as wide as the delimiter row. */
  const grid = (width: number, rows: number) => [
    nodes.table.create({ aligns: Array(width).fill(null) }, Array.from({ length: rows }, (_, y) => nodes.table_row.create(null, Array.from({ length: width }, () => (y ? nodes.table_cell : nodes.table_header).create())))).toJSON() as object,
  ];
  const markdown = async (text: string, json: object[]) => {
    const { view, host } = open();
    host.parseFragment = async () => json;
    await pasteMarkdown(view, text, host);
    return view.state.doc;
  };

  it("Markdown whose table the parser fills with too many empty cells is inserted as text, every line of it (F2)", async () => {
    for (const blank of ["", "\u00a0\n"]) {
      const wide = `|${"a|".repeat(200)}\n|${"-|".repeat(200)}\n${blank}${"|b|\n".repeat(200)}`;
      const doc = await markdown(wide, grid(200, 201));
      expect(doc.textBetween(0, doc.content.size, "\n").trimEnd()).toBe(wide.trimEnd());
    }
  }, 30_000);

  it("other Markdown is always parsed: an uneven table, empty cells that are written, numbers in code and lists (F3)", async () => {
    const uneven = await markdown(`|${"a|".repeat(20)}\n|${"-|".repeat(20)}\n${"|b|\n".repeat(200)}`, grid(20, 201));
    expect(uneven.firstChild!.type).toBe(nodes.table);
    const sparse = await markdown(`|${"a|".repeat(20)}\n|${"-|".repeat(20)}\n${`|${" |".repeat(20)}\n`.repeat(1000)}`, grid(20, 1001));
    expect(sparse.firstChild!.type).toBe(nodes.table);
    const json = [nodes.heading.create({ level: 1 }, schema.text("parsed")).toJSON() as object];
    for (const text of [
      `# H\n\n**bold**\n\n\`\`\`\n${"-0.5 -1.2 -3.4 -4.5 -5.6 -6.7 -7.8 -8.9\n".repeat(1500)}\`\`\`\n\n- a\n`,
      `- 2024-01-15-10\n${"- item\n".repeat(6000)}`,
      `    a|b|c|d\n    -|-|-|-\n${"    x\n".repeat(6000)}`,
    ]) expect((await markdown(text, json)).textContent).toBe("parsed");
  }, 30_000);

  it("many images without a file go together, with one message", async () => {
    await later(); // (The timers of the pastes above.)
    const { view } = open();
    clip(view, "paste", { "text/html": `<p>a${'<img src="data:image/x">'.repeat(500)}b</p>` });
    for (let i = 0; i < 200 && !said.length; i++) await later();
    expect([said, changes, view.state.doc.textContent]).toEqual([[expect.any(String)], changes, "ab"]);
    expect(view.state.doc.firstChild!.childCount).toBe(1);
    expect(said).toHaveLength(1);
    expect(changes).toBeLessThan(10);
  }, 30_000);
});

describe("an image file beside HTML (review R6)", () => {
  const png = () => Object.assign(new File([new Uint8Array([1, 2])], "a.png", { type: "image/png" }), { arrayBuffer: async () => new ArrayBuffer(2) });
  it("is inserted once, with ProseMirror's mark or without", async () => {
    for (const mark of ["", ' data-pm-slice="0 0 []"', ' data-pm-slice="0 0 null"']) {
      const { view } = open();
      clip(view, "paste", { "text/html": `<img src="u.png"${mark}>` }, [png()]);
      await later();
      let n = 0;
      view.state.doc.descendants((x) => void (x.type === nodes.image && n++));
      expect([mark, n, images]).toEqual([mark, 1, 1]);
    }
  });

  it("a data: image in HTML whose mark does not fit is saved once", async () => {
    const { view } = open();
    clip(view, "paste", { "text/html": '<p data-pm-slice="0 0 null">x<img src="data:image/png;base64,AAAA"></p>' });
    await later();
    expect(images).toBe(1);
    expect(view.state.doc.firstChild!.lastChild!.attrs.src).toBe("x1.png");
  });
});
