// @vitest-environment happy-dom
// V-10 (v0.12, CR-009): the raw view in a code file's language: the code blocks' parser, colour
// classes, spell check only in comments and strings, the editor's label; Markdown as before.
import { describe, expect, it } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { forceParsing } from "@codemirror/language";
import { PLAIN_CODE_SIZE } from "./cm/plain";
import { fileLanguageReady, languageFor, loadFileLanguage, rawPlainFor, windowRawConfig } from "./cm/view";

function view(text: string, lang: Parameters<typeof windowRawConfig>[1]) {
  const doc = Text.of(text.split("\n"));
  const parent = document.createElement("div");
  document.body.append(parent);
  const v = new EditorView({ parent, state: EditorState.create({ doc, extensions: windowRawConfig(doc, lang) }) });
  // The first parse may stop at its time budget in a slow test run: finish it.
  forceParsing(v, doc.length, 5000);
  return v;
}

const spellOf = (el: Element | null | undefined) => el?.closest("[spellcheck]")?.getAttribute("spellcheck") ?? null;
const token = (v: EditorView, cls: string, text: string) => [...v.contentDOM.querySelectorAll(`.${cls}`)].find((e) => e.textContent === text);

describe("the raw view's language (V-10)", () => {
  it("a Python file: the parser loads on demand, tokens carry their classes, spell check only in comments and strings", async () => {
    expect(fileLanguageReady("markdown")).toBe(true);
    await loadFileLanguage("python");
    expect(fileLanguageReady("python")).toBe(true);
    const v = view('# Water the roses\ndef water(plant):\n    return "fresh rain"\n', "python");
    expect(v.contentDOM.getAttribute("spellcheck")).toBe("false");
    expect(v.contentDOM.getAttribute("aria-label")).toBe("Python source");
    expect(v.contentDOM.dataset.language).toBe("python");
    const comment = token(v, "tok-comment", "# Water the roses");
    const keyword = token(v, "tok-keyword", "def");
    const string = token(v, "tok-string", '"fresh rain"');
    expect(comment && keyword && string).toBeTruthy();
    expect(spellOf(comment)).toBe("true");
    expect(spellOf(string)).toBe("true");
    expect(spellOf(keyword)).toBe("false");
    expect(spellOf(token(v, "tok-definition", "water"))).toBe("false");
    v.destroy();
  });

  it("each code language's parser is the code blocks' own and loads", async () => {
    for (const lang of ["json", "yaml", "sql", "javascript", "xml", "rust"] as const) {
      await loadFileLanguage(lang);
      expect(fileLanguageReady(lang), lang).toBe(true);
    }
    const v = view('{ "name": "made-up", "count": 3 }', "json");
    expect(token(v, "tok-propertyName", '"name"')).toBeTruthy();
    expect(token(v, "tok-number", "3")).toBeTruthy();
    v.destroy();
  });

  it("a Markdown file is as before: no code classes, spell check on, its label", () => {
    const v = view("# Heading\n\nSome text with `code`.\n", "markdown");
    expect(v.contentDOM.getAttribute("spellcheck")).toBe("true");
    expect(v.contentDOM.getAttribute("aria-label")).toBe("Markdown source");
    expect(v.contentDOM.querySelectorAll("[class*='tok-']").length).toBe(0);
    v.destroy();
  });

  it("the plain-text rule of Markdown applies to Markdown only", () => {
    const long = Text.of(["x".repeat(20_000)]);
    expect(rawPlainFor(long, "markdown")).toBe(true);
    // A code language is not plain because of a long paragraph (its own limits are in plain.ts).
    expect(rawPlainFor(Text.of(Array.from({ length: 2000 }, (_, i) => `  "k${i}": ${i},`)), "json")).toBe(false);
    expect(languageFor(long, "markdown")).toBeTruthy();
  });

  it("a code file over its language's measured size is plain text; under it, coloured", () => {
    for (const [lang, size] of Object.entries(PLAIN_CODE_SIZE)) {
      const lines = (n: number) => Text.of(Array.from({ length: Math.ceil(n / 50) }, () => "x".repeat(49)));
      const under = lines(size - 100);
      const over = lines(size + 100);
      expect(under.length).toBeLessThanOrEqual(size);
      expect(over.length).toBeGreaterThan(size);
      expect(rawPlainFor(under, lang as never), lang).toBe(false);
      expect(rawPlainFor(over, lang as never), lang).toBe(true);
    }
    // The F-10 document size (500 KB) is coloured in every language but YAML.
    expect(Object.entries(PLAIN_CODE_SIZE).filter(([, n]) => n < 500_000).map(([l]) => l)).toEqual(["yaml"]);
  });

  it("a code file with a line over 10,000 characters is plain text, in every language; many short lines are not", async () => {
    const oneLine = Text.of([`[${'{"a":1},'.repeat(1300)}{}]`]);
    const manyLines = Text.of(Array.from({ length: 10_000 }, (_, i) => `  "k${i}": ${i},`));
    for (const lang of ["json", "yaml", "sql", "javascript", "xml", "python", "rust"] as const) {
      expect(rawPlainFor(oneLine, lang), lang).toBe(true);
      expect(rawPlainFor(manyLines, lang), lang).toBe(false);
      expect(rawPlainFor(Text.of(["x".repeat(10_000)]), lang), lang).toBe(false);
      expect(rawPlainFor(Text.of(["short", "x".repeat(10_001)]), lang), lang).toBe(true);
    }
    // Plain text: no colours, spell check still off, the label still names the language.
    await loadFileLanguage("json");
    const v = view(oneLine.toString(), "json");
    expect(v.contentDOM.querySelectorAll("[class*='tok-']").length).toBe(0);
    expect(v.contentDOM.getAttribute("spellcheck")).toBe("false");
    expect(v.contentDOM.getAttribute("aria-label")).toBe("JSON source");
    v.destroy();
  });
});

describe("review of M14", () => {
  it("M1: an edit that may flip a code file's plain-text rule is recognised cheaply", async () => {
    const { plainRecheckNeeded, PLAIN_CODE_LINE, PLAIN_CODE_SIZE } = await import("./cm/plain");
    const small = EditorState.create({ doc: '{ "a": 1 }\n' });
    const edit = (s: EditorState, spec: TransactionSpec) => {
      const tr = s.update(spec);
      return (plainNow: boolean, lang: "json" | "yaml" = "json") => plainRecheckNeeded(tr.startState.doc, tr.changes, tr.state.doc, lang, plainNow);
    };
    // A paste of a long line, or of much text.
    expect(edit(small, { changes: { from: 1, insert: "x".repeat(500_000) } })(false)).toBe(true);
    expect(edit(small, { changes: { from: 1, insert: "a,\n".repeat(400) } })(false)).toBe(true);
    // Typing a key: no.
    expect(edit(small, { changes: { from: 1, insert: "x" } })(false)).toBe(false);
    // A line typed past the limit, one key at a time: yes while coloured, not once plain.
    const longish = EditorState.create({ doc: `"${"x".repeat(PLAIN_CODE_LINE)}"` });
    expect(edit(longish, { changes: { from: 2, insert: "y" } })(false)).toBe(true);
    expect(edit(longish, { changes: { from: 2, insert: "y" } })(true)).toBe(false);
    // Removing much text (plain may end): yes.
    const big = EditorState.create({ doc: "x".repeat(5_000) });
    expect(edit(big, { changes: { from: 0, to: 4_000 } })(true)).toBe(true);
    // The size limit crossed by a small edit.
    const edge = EditorState.create({ doc: Array.from({ length: PLAIN_CODE_SIZE.yaml / 10 }, () => "k: 12345").join("\n") });
    expect(edge.doc.length).toBeLessThanOrEqual(PLAIN_CODE_SIZE.yaml);
    expect(edit(edge, { changes: { from: 0, insert: "z".repeat(800) + "\n" } })(false, "yaml")).toBe(edge.doc.length + 801 > PLAIN_CODE_SIZE.yaml);
    // No change: no.
    expect(edit(small, { selection: { anchor: 2 } })(false)).toBe(false);
  });

  it("N1: the status bar's language has an accessible name, 'Language: Python', and shows the name only", async () => {
    const { StatusBar } = await import("./shell/statusbar");
    const host = document.createElement("footer");
    document.body.append(host);
    const bar = new StatusBar(host);
    const el = bar.parts.language;
    expect(el.hidden).toBe(true);
    bar.language("Python");
    expect(el.hidden).toBe(false);
    expect(el.textContent).toBe("Language: Python");
    expect(el.querySelector(".name")?.textContent).toBe("Python");
    expect(el.querySelector(".visually-hidden")?.textContent).toBe("Language: ");
    bar.language(null);
    expect(el.hidden).toBe(true);
  });
});

describe("re-review of M14 (M15): L4, N4, N6", () => {
  const recheck = async (doc: string, spec: TransactionSpec, plainNow: boolean, lang: "json" | "yaml" = "json") => {
    const { plainRecheckNeeded } = await import("./cm/plain");
    const tr = EditorState.create({ doc }).update(spec);
    return plainRecheckNeeded(tr.startState.doc, tr.changes, tr.state.doc, lang, plainNow);
  };
  const sized = (n: number) => Text.of(Array.from({ length: Math.ceil(n / 50) }, () => "x".repeat(49)));

  it("L4: a file plain because of its size is coloured again only below 95 % of the limit; within the margin it keeps what it shows", () => {
    const limit = PLAIN_CODE_SIZE.yaml;
    const between = sized(Math.floor(limit * 0.97));
    expect(between.length).toBeLessThanOrEqual(limit);
    expect(between.length).toBeGreaterThan(limit * 0.95);
    // Coloured: stays coloured up to the limit. Plain: stays plain down to the margin.
    expect(rawPlainFor(between, "yaml", false)).toBe(false);
    expect(rawPlainFor(between, "yaml", true)).toBe(true);
    expect(rawPlainFor(sized(Math.floor(limit * 0.94)), "yaml", true)).toBe(false);
    // The same margin for one long line: coloured again below 9,500 characters.
    expect(rawPlainFor(Text.of(["x".repeat(9_800)]), "json", true)).toBe(true);
    expect(rawPlainFor(Text.of(["x".repeat(9_400)]), "json", true)).toBe(false);
    expect(rawPlainFor(Text.of(["x".repeat(9_800)]), "json", false)).toBe(false);
  });

  it("L4: typing back and forth across the limit asks again only at the margin's crossing, not at each one", async () => {
    const limit = PLAIN_CODE_SIZE.yaml;
    const at = sized(limit).sliceString(0, limit);
    // Coloured, one key over the limit: ask (it becomes plain).
    expect(await recheck(at, { changes: { from: 0, insert: "y" } }, false, "yaml")).toBe(true);
    // Plain, one key back under the limit: no (still within the margin), so no re-colouring.
    expect(await recheck(at + "y", { changes: { from: 0, to: 1 } }, true, "yaml")).toBe(false);
    // Plain, a key that takes it under 95 %: ask.
    const margin = Math.floor(limit * 0.95);
    expect(await recheck(at.slice(0, margin + 1), { changes: { from: 0, to: 1 } }, true, "yaml")).toBe(true);
  });

  it("N4: a short paste with a line break that makes the line where it starts too long is noticed", async () => {
    const doc = `"${"x".repeat(9_990)}"\nshort`;
    // Twenty characters and a line break pasted at the end of the long first line.
    expect(await recheck(doc, { changes: { from: 9_992, insert: "y".repeat(20) + "\nnext" } }, false)).toBe(true);
    // The same paste on a short line: no.
    expect(await recheck(`"ab"\nshort`, { changes: { from: 4, insert: "y".repeat(20) + "\nnext" } }, false)).toBe(false);
  });

  it("N6: a file plain because of one long line asks again when that line is shortened under the margin, key by key", async () => {
    const line = (n: number) => `"${"x".repeat(n - 2)}"\nshort`;
    // From 9,501 to 9,500 characters (the margin): ask.
    expect(await recheck(line(9_501), { changes: { from: 5, to: 6 } }, true)).toBe(true);
    // From 10,001 to 10,000 (still within the margin): no.
    expect(await recheck(line(10_001), { changes: { from: 5, to: 6 } }, true)).toBe(false);
    // A key typed on another, short line: no.
    expect(await recheck(line(10_001), { changes: { from: 10_003, insert: "z" } }, true)).toBe(false);
  });
});
