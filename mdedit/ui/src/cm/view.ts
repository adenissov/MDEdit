// Raw view in the application window (ARCHITECTURE §6.9): Markdown language with nested code
// languages, VS Code's Light+ and Dark+ colours (CR-016), monospace font, word wrap, spell check on the text and
// off on code, URLs, HTML and front matter (best effort, SP-3). A document with a paragraph above
// ~10 KB is shown as plain text (`plain.ts`). This module is loaded on demand.
//
// V-10 (v0.12, CR-009): a file whose name or first line names another language (`filelang.ts`) is
// coloured in that language, with the same parser as a code block of that language
// (`render/highlight.ts`, loaded on demand), and spell-checked only in its comments and strings. A
// large one may fall back to plain text (`plain.ts`, `plainCodeFor`).

import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { HighlightStyle, languageDataProp, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { defaultKeymap } from "@codemirror/commands";
import { Compartment, Prec, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension, Text, Transaction } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, gutter as cmGutter, highlightSpecialChars, keymap, lineNumbers, ViewPlugin } from "@codemirror/view";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { classHighlighter, highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { languageFor as codeParser, loadLanguage } from "../render/highlight.ts";
import { plain } from "../strings/index.ts";
import { CODE_NAME } from "./filelang.ts";
import type { FileLanguage } from "./filelang.ts";
import { plainCodeFor, plainTextFor } from "./plain.ts";
import { lineEndSelection } from "./selection.ts";
import { YAML_TOP, yamlScalars } from "./yaml.ts";

/**
 * The raw view's colours, for Markdown and for code: those of VS Code's Light+ and Dark+ themes
 * (V-2 v0.18, CR-016), as far as the parsers tell the kinds apart. The values are in `window.css`.
 * A piece can have several classes (a mark inside a heading): the later rule wins.
 */
const style = HighlightStyle.define([
  { tag: t.quote, color: "var(--cm-quote)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--cm-syntax)" },
  { tag: t.link, color: "var(--cm-link)" },
  { tag: t.url, color: "var(--cm-url)", textDecoration: "underline" },
  { tag: t.emphasis, fontStyle: "italic", color: "var(--cm-emphasis)" },
  { tag: t.strong, fontWeight: "600", color: "var(--cm-strong)" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.heading, fontWeight: "600", color: "var(--cm-heading)" },
  { tag: t.heading1, fontWeight: "600", color: "var(--cm-heading)", fontSize: "1.15em" },
  { tag: t.monospace, color: "var(--cm-code)" },
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.function(t.punctuation)], color: "var(--cm-keyword)" },
  { tag: [t.controlKeyword, t.moduleKeyword], color: "var(--cm-control)" },
  { tag: [t.string, t.special(t.string)], color: "var(--cm-string)" },
  { tag: t.regexp, color: "var(--cm-regexp)" },
  { tag: t.escape, color: "var(--cm-escape)" },
  { tag: t.number, color: "var(--cm-number)" },
  { tag: [t.bool, t.null, t.atom, t.self], color: "var(--cm-atom)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--cm-comment)", fontStyle: "italic" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "var(--cm-variable)" },
  { tag: t.propertyName, color: "var(--cm-property)" },
  { tag: [t.function(t.variableName), t.function(t.definition(t.variableName)), t.function(t.propertyName), t.macroName], color: "var(--cm-entity)" },
  { tag: [t.typeName, t.className, t.namespace, t.special(t.variableName)], color: "var(--cm-type)" },
  { tag: t.tagName, color: "var(--cm-tag)" },
  { tag: t.angleBracket, color: "var(--cm-bracket)" },
  { tag: t.attributeName, color: "var(--cm-attribute)" },
  { tag: t.attributeValue, color: "var(--cm-attribute-value)" },
]);
/**
 * Kinds that VS Code colours differently in one language, by the top node of the language's tree. The
 * classes are coloured in `theme`, whose rules win over the ones above.
 */
const ownColours = [
  tagHighlighter([{ tag: t.propertyName, class: "cm-json-key" }], { scope: (top) => top.name === "JsonText" }),
  tagHighlighter(
    [
      { tag: t.definition(t.propertyName), class: "cm-yaml-key" },
      { tag: t.labelName, class: "cm-yaml-anchor" },
      { tag: t.typeName, class: "cm-yaml-type" },
      { tag: t.special(t.string), class: "cm-yaml-block" },
    ],
    { scope: (top) => top.name === YAML_TOP },
  ),
  // XML and HTML: the declaration and the doctype, and CDATA. (Markdown's top node has the same name; its marks are processing instructions too.)
  tagHighlighter(
    [
      { tag: [t.processingInstruction, t.documentMeta], class: "cm-xml-declaration" },
      { tag: t.special(t.string), class: "cm-xml-cdata" },
    ],
    { scope: (top) => top.name === "Document" && top.prop(languageDataProp) !== markdownLanguage.data },
  ),
];
const colours: Extension = [syntaxHighlighting(style), ownColours.map((h) => syntaxHighlighting(h)), yamlScalars];

/** Syntax-tree nodes whose text is not prose (SP-3). */
const NOT_PROSE = new Set(["FencedCode", "CodeBlock", "InlineCode", "URL", "Autolink", "HTMLBlock", "HTMLTag", "CommentBlock", "Comment", "LinkReference", "ProcessingInstructionBlock"]);
const noSpell = Decoration.mark({ attributes: { spellcheck: "false" } });

function spellRanges(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    let last = from;
    tree.iterate({
      from,
      to,
      enter: (n) => {
        if (!NOT_PROSE.has(n.name)) return;
        const start = Math.max(n.from, last);
        if (n.to > start) b.add(start, n.to, noSpell);
        last = Math.max(last, n.to);
        return false;
      },
    });
  }
  // Front matter: the lines from a first-line `---` to the next `---` or `...`.
  return frontMatter(view.state, b.finish());
}

function frontMatter(state: EditorState, set: DecorationSet): DecorationSet {
  const doc = state.doc;
  if (doc.lines < 2 || doc.line(1).text !== "---") return set;
  for (let n = 2; n <= Math.min(doc.lines, 500); n++) {
    const text = doc.line(n).text;
    if (text === "---" || text === "...") return set.update({ add: [noSpell.range(0, doc.line(n).to)], sort: true });
  }
  return set;
}

const spellcheckScope = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = spellRanges(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = spellRanges(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--cm-bg)", color: "var(--cm-fg)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "ui-monospace, 'Cascadia Mono', Consolas, 'Liberation Mono', monospace", fontSize: "14px", lineHeight: "1.5" },
  // V-2 (v0.16, CR-011): the numbers, the line and the text are centred together in a wide window, so
  // the line is at the text at every width. The gutters are as high as the pane or the text, whichever
  // is higher, and stay in place when a long line is scrolled sideways (their background covers it).
  // Their margin is whole pixels (1000px: the text and gutters of a usual file), so the digits look the
  // same wherever they stand.
  // The line stands 3px from the text, less than half a space (V-2 v0.17, CR-013).
  ".cm-content": { padding: "16px 0", maxWidth: "960px", margin: "0 auto 0 0", caretColor: "var(--cm-fg)" },
  ".cm-line": { padding: "0 32px 0 3px" },
  ".cm-gutters": { backgroundColor: "var(--cm-bg)", color: "var(--cm-edge)", border: "none", borderRight: "1px solid var(--cm-edge)", marginLeft: "max(0px, round(down, (100% - 1000px) / 2, 1px))", paddingLeft: "21px", userSelect: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 12px 0 0" },
  // The caret is drawn by `drawSelection()`, black by default, not by the browser (BUG-018).
  ".cm-cursor": { borderLeftColor: "var(--cm-fg)" },
  // One language's own colours (`ownColours`, `yaml.ts`).
  ".cm-json-key": { color: "var(--cm-json-key)" },
  ".cm-yaml-key, .cm-xml-declaration": { color: "var(--cm-tag)" },
  ".cm-yaml-anchor": { color: "var(--cm-type)" },
  ".cm-yaml-type": { color: "var(--cm-keyword)" },
  ".cm-yaml-block": { color: "var(--cm-control)" },
  ".cm-xml-cdata": { color: "var(--cm-attribute-value)" },
  ".cm-scalar-text": { color: "var(--cm-scalar)" },
  ".cm-scalar-number": { color: "var(--cm-number)" },
  ".cm-scalar-atom": { color: "var(--cm-atom)" },
  ".find-match": { backgroundColor: "var(--find-bg)" },
  ".find-match.current": { backgroundColor: "var(--find-current-bg)", outline: "1px solid var(--find-current-border)" },
  // The current match's background is strong: its text is in the text colour, not in the syntax colours.
  ".find-match.current, .find-match.current *": { color: "var(--cm-fg)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "var(--cm-selection) !important" },
  // V-9 (CR-008): the selection is painted by `lineEndSelection` (up to each line's end); CodeMirror's
  // own layer, which fills lines to the right edge, is not shown.
  ".cm-selectionLayer": { display: "none" },
});

// ---- a code file (V-10) ---------------------------------------------------------------------------

/** Spell check in a code file: only its comments and strings (the content itself has it off). */
const proseTags = tagHighlighter([{ tag: [t.comment, t.string], class: "prose" }]);
const spellOn = Decoration.mark({ attributes: { spellcheck: "true" } });

function codeSpellRanges(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) highlightTree(tree, proseTags, (f, e) => b.add(f, e, spellOn), from, to);
  return b.finish();
}

const codeSpellcheckScope = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = codeSpellRanges(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = codeSpellRanges(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

/** Loads the parser of a code file's language (the code blocks' own, `render/highlight.ts`). */
export async function loadFileLanguage(lang: FileLanguage): Promise<void> {
  if (lang !== "markdown") await loadLanguage(CODE_NAME[lang]);
}

/** The parser is loaded (or the language needs none); not while it loads, nor after it failed to load. */
export const fileLanguageReady = (lang: FileLanguage): boolean => lang === "markdown" || codeParser(CODE_NAME[lang]) != null;

/** The raw view shows the document as plain text: Markdown with a very long paragraph, or a code file over its language's limit. */
export const rawPlainFor = (doc: Text, lang: FileLanguage, plainNow = false): boolean => (lang === "markdown" ? plainTextFor(doc) : plainCodeFor(doc, lang, plainNow));

/** The document's language, or nothing (plain text). */
export const language = new Compartment();

export function languageFor(doc: Text, lang: FileLanguage = "markdown", plainNow = false): Extension {
  if (lang === "markdown") {
    const attrs = EditorView.contentAttributes.of({ spellcheck: "true", "aria-label": plain("view.rawLabel") });
    return plainTextFor(doc) ? [attrs, syntaxHighlighting(style)] : [markdown({ base: markdownLanguage, codeLanguages: languages }), spellcheckScope, colours, attrs];
  }
  // A code file: spell check off but in comments and strings; plain text while the parser loads,
  // when it cannot be loaded, or over the language's size limit.
  const attrs = EditorView.contentAttributes.of({ spellcheck: "false", "aria-label": plain("view.rawLabelCode", { language: plain(`language.${lang}`) }) });
  const parser = codeParser(CODE_NAME[lang]);
  if (!parser || plainCodeFor(doc, lang, plainNow)) return [attrs];
  return [parser.extension, colours, syntaxHighlighting(classHighlighter), codeSpellcheckScope, attrs];
}

/** The left edge of the text (V-2): a gutter without content, there with the numbers or without; the gutters' border is the line. */
const leftEdge = cmGutter({ class: "cm-edge" });

/**
 * CodeMirror measures wrapped lines again when the document or the window changes, not when the
 * gutters alone make the text narrower (numbers switched on, or one more digit): the numbers would
 * stand beside the wrong rows. A changed theme makes it measure, so two equal, empty ones take turns.
 */
const measured = new Compartment();
const TURNS = [EditorView.theme({}), EditorView.theme({})];
const measureOnWidth = ViewPlugin.fromClass(
  class {
    private width = 0;
    private readonly observer: ResizeObserver | null;
    constructor(view: EditorView) {
      this.observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => this.resized(view)) : null;
      this.observer?.observe(view.contentDOM);
    }
    private resized(view: EditorView): void {
      const width = view.contentDOM.clientWidth;
      const before = this.width;
      if (!width || width === before) return;
      this.width = width;
      if (before && view.lineWrapping) view.dispatch({ effects: measured.reconfigure(TURNS[measured.get(view.state) === TURNS[0] ? 1 : 0]) });
    }
    destroy(): void {
      this.observer?.disconnect();
    }
  },
);

/** Line numbers and word wrap (View menu, settings `raw`; §6.9). The caret's line has no mark of its own in the gutter (V-2). */
export const gutter = new Compartment();
export const wrapping = new Compartment();
export const gutterExt = (on: boolean): Extension => (on ? lineNumbers() : []);
export const wrapExt = (on: boolean): Extension => (on ? EditorView.lineWrapping : []);

/** The view's look options, set from the settings. */
export const rawLook = { lineNumbers: true, wordWrap: true };

// ---- find highlights (§6.8) ----------------------------------------------------------------------

export const setFound = StateEffect.define<{ ranges: { from: number; to: number }[]; current: number }>();
const match = Decoration.mark({ class: "find-match" });
const currentMatch = Decoration.mark({ class: "find-match current" });
const findField = StateField.define({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects) {
      if (e.is(setFound)) {
        const b = new RangeSetBuilder<Decoration>();
        e.value.ranges.forEach((r, i) => r.to <= tr.state.doc.length && b.add(r.from, r.to, i === e.value.current ? currentMatch : match));
        return b.finish();
      }
    }
    return tr.docChanged ? set.map(tr.changes) : set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The extensions of the raw view in the window (the model's own are in `raw.ts`). `keys` comes first. */
export function rawViewExtensions(keys: Extension, doc: Text, lang: FileLanguage = "markdown"): Extension {
  return [
    keys,
    language.of(languageFor(doc, lang)),
    highlightSpecialChars(),
    drawSelection(),
    lineEndSelection,
    gutter.of(gutterExt(rawLook.lineNumbers)),
    leftEdge,
    measured.of(TURNS[0]),
    measureOnWidth,
    wrapping.of(wrapExt(rawLook.wordWrap)),
    findField,
    theme,
  ];
}

// ---- the view itself (this module is loaded on demand, ARCHITECTURE §7.6) ----------------------

export { EditorView as RawView } from "@codemirror/view";

/** Editable or read-only (while a toggle is under way). */
export const editable = new Compartment();
export const editableExt = (on: boolean): Extension => EditorView.editable.of(on);

/** All extensions of the window's raw view for a document. */
export function windowRawConfig(doc: Text, lang: FileLanguage = "markdown"): Extension {
  const keys = Prec.highest(keymap.of(defaultKeymap.filter((k) => k.key !== "Mod-/")));
  return [rawViewExtensions(keys, doc, lang), editable.of(editableExt(true))];
}

export function createRawView(parent: HTMLElement, state: EditorState, dispatch: (tr: Transaction) => void): EditorView {
  return new EditorView({ state, parent, dispatchTransactions: (trs) => trs.forEach(dispatch) });
}

export const scrollTo = (pos: number, y: "nearest" | "start" = "nearest") => EditorView.scrollIntoView(pos, { y });
