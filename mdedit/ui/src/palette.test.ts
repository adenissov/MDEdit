// @vitest-environment happy-dom
// V-2, V-10 (v0.18, CR-016): the raw view's syntax colours are those of VS Code's Light+ and Dark+
// themes, readable on MDEdit's backgrounds; the unquoted values of a YAML file are coloured.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { forceParsing } from "@codemirror/language";
import { loadFileLanguage, windowRawConfig } from "./cm/view";
import { LINE_MARKS, scalarKind } from "./cm/yaml";

/** VS Code's `light_vs.json` with `light_plus.json`, and `dark_vs.json` with `dark_plus.json` (read 2026-12-31): [scope, light, dark]. */
const VSCODE: Record<string, [string, string, string]> = {
  "--cm-heading": ["markup.heading", "#800000", "#569cd6"],
  "--cm-strong": ["markup.bold", "#000080", "#569cd6"],
  "--cm-emphasis": ["markup.italic", "#800080", "#c586c0"],
  "--cm-code": ["markup.inline.raw", "#800000", "#ce9178"],
  "--cm-link": ["string (string.other.link)", "#a31515", "#ce9178"],
  "--cm-syntax": ["punctuation.definition.list.begin.markdown", "#0451a5", "#6796e6"],
  "--cm-keyword": ["keyword, storage", "#0000ff", "#569cd6"],
  "--cm-control": ["keyword.control", "#af00db", "#c586c0"],
  "--cm-string": ["string", "#a31515", "#ce9178"],
  "--cm-scalar": ["string.unquoted.plain.out.yaml", "#0000ff", "#ce9178"],
  "--cm-regexp": ["string.regexp", "#811f3f", "#d16969"],
  "--cm-escape": ["constant.character.escape", "#ee0000", "#d7ba7d"],
  "--cm-number": ["constant.numeric", "#098658", "#b5cea8"],
  "--cm-atom": ["constant.language", "#0000ff", "#569cd6"],
  "--cm-comment": ["comment", "#008000", "#6a9955"],
  "--cm-entity": ["entity.name.function", "#795e26", "#dcdcaa"],
  "--cm-type": ["entity.name.type", "#267f99", "#4ec9b0"],
  "--cm-variable": ["variable", "#001080", "#9cdcfe"],
  "--cm-property": ["meta.object-literal.key", "#001080", "#9cdcfe"],
  "--cm-json-key": ["support.type.property-name.json", "#0451a5", "#9cdcfe"],
  "--cm-tag": ["entity.name.tag", "#800000", "#569cd6"],
  "--cm-bracket": ["punctuation.definition.tag", "#800000", "#808080"],
  "--cm-attribute": ["entity.other.attribute-name", "#e50000", "#9cdcfe"],
  "--cm-attribute-value": ["string.quoted.double.xml", "#0000ff", "#ce9178"],
};

const css = readFileSync("src/app/window.css", "utf8");
const darkAt = css.indexOf("@media (prefers-color-scheme: dark)");
const varsOf = (part: string) => Object.fromEntries([...part.slice(0, part.indexOf("}")).matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2].toLowerCase()]));
const light = varsOf(css);
const dark = varsOf(css.slice(darkAt));

function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const n = parseInt(h.slice(1), 16);
    return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

describe("the raw view's colours (V-2, V-10, CR-016)", () => {
  it.each(Object.entries(VSCODE))("%s is VS Code's colour in both themes", (name, [, l, d]) => {
    expect([light[name], dark[name]]).toEqual([l, d]);
  });

  it("every colour has a contrast of at least 4.5:1 on the raw view's background; the backgrounds are MDEdit's own", () => {
    expect([light["--cm-bg"], dark["--cm-bg"]]).toEqual(["#ffffff", "#0d1117"]);
    for (const name of [...Object.keys(VSCODE), "--cm-fg", "--cm-url", "--cm-quote"]) {
      expect(contrast(light[name], light["--cm-bg"]), `${name}, light`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark[name], dark["--cm-bg"]), `${name}, dark`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("the kind of an unquoted YAML value (YAML 1.2 core schema)", () => {
  it.each(["12", "-3", "+4", "0o17", "0x1F", "1.5", "-.5", "2.", "1e3", "6.02E+23", ".inf", "-.INF", ".NaN"])("%s is a number", (s) => expect(scalarKind(s)).toBe("number"));
  it.each(["true", "True", "FALSE", "null", "Null", "~"])("%s is a constant", (s) => expect(scalarKind(s)).toBe("atom"));
  it.each(["fresh beans", "12 beans", "yes", "tRue", "1.2.3", "2026-12-31", "0x", "-", ".", "e3", "12:30"])("%s is text", (s) => expect(scalarKind(s)).toBe("text"));
});

describe("the unquoted values of YAML in the raw view (V-10, CR-016)", () => {
  async function pieces(text: string, lang: Parameters<typeof windowRawConfig>[1], wait = false) {
    const doc = Text.of(text.split("\n"));
    const parent = document.createElement("div");
    document.body.append(parent);
    const v = new EditorView({ parent, state: EditorState.create({ doc, extensions: windowRawConfig(doc, lang) }) });
    const read = () => (forceParsing(v, doc.length, 5000), [...v.contentDOM.querySelectorAll("[class*='cm-scalar-']")].map((e) => [e.textContent, e.className.match(/cm-scalar-(\w+)/)![1]]));
    // A code block's parser loads after the first parse of the Markdown around it.
    if (wait) await vi.waitFor(() => expect(read().length).toBeGreaterThan(0), { timeout: 5000 });
    const got = read();
    v.destroy();
    return got;
  }

  it("text, numbers and constants are told apart; keys, quoted strings and comments are not values", async () => {
    await loadFileLanguage("yaml");
    const yaml = '# 12 beds\nname: fresh beans\nbeds: 12\nopen: true\nnote: "42"\n7: ~\ntags: [mint, 1.5]\ntext: |\n  block 12\n  text\n';
    expect(await pieces(yaml, "yaml")).toEqual([
      ["fresh beans", "text"],
      ["12", "number"],
      ["true", "atom"],
      ["~", "atom"],
      ["mint", "text"],
      ["1.5", "number"],
      ["  block 12", "text"],
      ["  text", "text"],
    ]);
  });

  it("a line with very many values is marked only at its start; the next line is marked again", async () => {
    await loadFileLanguage("yaml");
    const got = await pieces(`a: [${"1,".repeat(LINE_MARKS + 50)}1]\nb: 2\n`, "yaml");
    expect(got.length).toBe(LINE_MARKS + 1);
    expect(got.at(-1)).toEqual(["2", "number"]);
  });

  it("a key behind an anchor or a tag is a key", async () => {
    await loadFileLanguage("yaml");
    expect(await pieces("&a name: x\n!!str key: 12\n&b !!str k: v\nmap: { &c f: 1 }\nval: &d 12\n", "yaml")).toEqual([
      ["x", "text"],
      ["12", "number"],
      ["v", "text"],
      ["1", "number"],
      ["12", "number"],
    ]);
  });

  it("a YAML code block of a Markdown file has them too, and nothing else in it has", async () => {
    expect(await pieces("Beans: 12\n\n```yaml\nbeds: 12\ntags:\n- mint\n```\n\n- 12\n", "markdown", true)).toEqual([
      ["12", "number"],
      ["mint", "text"],
    ]);
  });

  it("a YAML code block inside a quote: each value at its place", async () => {
    expect(await pieces("Text\n\n> ```yaml\n> beds: 12\n> open: true\n> ```\n", "markdown", true)).toEqual([
      ["12", "number"],
      ["true", "atom"],
    ]);
  });

  it("the text of an XML file is not a YAML value", async () => {
    await loadFileLanguage("xml");
    expect(await pieces("<a>12</a>", "xml")).toEqual([]);
  });
});

describe("each kind of token has the colour of its kind (V-2, CR-016)", () => {
  /** The colour variable of the piece `text`, by the editor's own style rules: two classes win over one, a later rule over an earlier one. */
  async function colourOf(source: string, lang: Parameters<typeof windowRawConfig>[1], text: string): Promise<string | null> {
    await loadFileLanguage(lang ?? "markdown");
    const doc = Text.of(source.split("\n"));
    const parent = document.createElement("div");
    document.body.append(parent);
    const v = new EditorView({ parent, state: EditorState.create({ doc, extensions: windowRawConfig(doc, lang) }) });
    forceParsing(v, doc.length, 5000);
    const rules = [...v.state.facet(EditorView.styleModule)]
      .reverse()
      .flatMap((m) => m.getRules().split("\n"))
      .flatMap((r) => {
        const m = r.match(/^(.*?)\s*\{(?:.*?[;\s])?color: var\((--cm-[\w-]+)\)/);
        return m ? m[1].split(/,\s*/).map((sel) => ({ sel, colour: m[2] })) : [];
      });
    // The innermost element that holds exactly the text and has a colour (querySelectorAll: outer first).
    let found: string | null = null;
    for (const el of [...v.contentDOM.querySelectorAll("span")].filter((e) => e.textContent === text)) {
      let best = -1;
      let own: string | null = null;
      for (const { sel, colour } of rules) {
        if (sel.includes(":") || !el.matches(sel)) continue;
        const weight = sel.split(".").length;
        if (weight >= best) [best, own] = [weight, colour];
      }
      if (own) found = own;
    }
    v.destroy();
    return found;
  }

  const js = "import x from 'y';\nconst n = 42;\nfunction f(a) { return a.b(/r+/, true, \"s\\n\"); }\nclass C {}\n";
  const yaml = "# c\nname: x\nq: \"s\"\nb: |\n  t\na: &an 1\nt: !!str y\n&k key: null\n&q 'quoted': 1\n---\nz: 2\n";
  it.each([
    ["javascript", js, "import", "--cm-control"],
    ["javascript", js, "const", "--cm-keyword"],
    ["javascript", js, "n", "--cm-variable"],
    ["javascript", js, "f", "--cm-entity"],
    ["javascript", js, "return", "--cm-control"],
    ["javascript", js, "b", "--cm-entity"],
    ["javascript", js, "/r+/", "--cm-regexp"],
    ["javascript", js, "true", "--cm-atom"],
    ["javascript", js, "\\n", "--cm-escape"],
    ["javascript", js, "C", "--cm-type"],
    ["json", '{ "k": "v" }', '"k"', "--cm-json-key"],
    ["json", '{ "k": "v" }', '"v"', "--cm-string"],
    ["yaml", yaml, "# c", "--cm-comment"],
    ["yaml", yaml, "name", "--cm-tag"],
    ["yaml", yaml, '"s"', "--cm-string"],
    ["yaml", yaml, "|", "--cm-control"],
    ["yaml", yaml, "&an", "--cm-type"],
    ["yaml", yaml, "!!str", "--cm-keyword"],
    ["yaml", yaml, "key", "--cm-tag"],
    ["yaml", yaml, "'quoted'", "--cm-tag"],
    ["yaml", yaml, "null", "--cm-atom"],
    ["yaml", yaml, "z", "--cm-tag"],
    ["yaml", yaml, "2", "--cm-number"],
    ["xml", '<a b="c"><![CDATA[d]]></a>', "<", "--cm-bracket"],
    ["xml", '<a b="c"><![CDATA[d]]></a>', "a", "--cm-tag"],
    ["xml", '<a b="c"><![CDATA[d]]></a>', "b", "--cm-attribute"],
    ["xml", '<a b="c"><![CDATA[d]]></a>', "<![CDATA[d]]>", "--cm-string"],
    ["markdown", "# H\n\n- a **b** *i*\n", "-", "--cm-syntax"],
    ["markdown", "# H\n\n- a **b** *i*\n", "b", "--cm-strong"],
    ["markdown", "# H\n\n- a **b** *i*\n", "i", "--cm-emphasis"],
    ["markdown", "# H\n\n- a **b** *i*\n", "#", "--cm-heading"],
  ] as const)("%s %#: %s", async (lang, source, text, colour) => {
    expect(await colourOf(source, lang, text)).toBe(colour);
  });
});
