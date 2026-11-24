// Raw view in the application window (ARCHITECTURE §6.9): Markdown language with nested code
// languages, a GitHub-like highlight style, monospace font, word wrap, spell check on the text and
// off on code, URLs, HTML and front matter (best effort, SP-3). A document with a paragraph above
// ~10 KB is shown as plain text (`plain.ts`). This module is loaded on demand.

import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { defaultKeymap } from "@codemirror/commands";
import { Compartment, Prec, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension, Text, Transaction } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, ViewPlugin } from "@codemirror/view";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { plain } from "../strings/index.ts";
import { plainTextFor } from "./plain.ts";
import { lineEndSelection } from "./selection.ts";

const style = HighlightStyle.define([
  { tag: t.heading, fontWeight: "600", color: "var(--cm-heading)" },
  { tag: t.heading1, fontSize: "1.15em" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--cm-link)" },
  { tag: t.monospace, color: "var(--cm-code)" },
  { tag: t.quote, color: "var(--cm-quote)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--cm-syntax)" },
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "var(--cm-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--cm-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--cm-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--cm-comment)", fontStyle: "italic" },
  { tag: [t.typeName, t.className, t.definition(t.variableName), t.function(t.variableName)], color: "var(--cm-entity)" },
  { tag: [t.tagName, t.angleBracket, t.attributeName], color: "var(--cm-tag)" },
]);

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
  ".cm-content": { padding: "16px 0", maxWidth: "980px", margin: "0 auto", caretColor: "var(--cm-fg)" },
  ".cm-line": { padding: "0 32px" },
  ".cm-gutters": { backgroundColor: "var(--cm-bg)", color: "var(--cm-comment)", border: "none" },
  ".find-match": { backgroundColor: "var(--find-bg)" },
  ".find-match.current": { backgroundColor: "var(--find-current-bg)", outline: "1px solid var(--find-current-border)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "var(--cm-selection) !important" },
  // V-9 (CR-008): the selection is painted by `lineEndSelection` (up to each line's end); CodeMirror's
  // own layer, which fills lines to the right edge, is not shown.
  ".cm-selectionLayer": { display: "none" },
});

/** The Markdown language, or nothing (plain text). */
export const language = new Compartment();

export function languageFor(doc: Text): Extension {
  return plainTextFor(doc) ? [] : [markdown({ base: markdownLanguage, codeLanguages: languages }), spellcheckScope];
}

/** Line numbers and word wrap (View menu, settings `raw`; §6.9). */
export const gutter = new Compartment();
export const wrapping = new Compartment();
export const gutterExt = (on: boolean): Extension => (on ? [lineNumbers(), highlightActiveLineGutter()] : []);
export const wrapExt = (on: boolean): Extension => (on ? EditorView.lineWrapping : []);

/** The view's look options, set from the settings. */
export const rawLook = { lineNumbers: false, wordWrap: true };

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
export function rawViewExtensions(keys: Extension, doc: Text): Extension {
  return [
    keys,
    language.of(languageFor(doc)),
    syntaxHighlighting(style),
    highlightSpecialChars(),
    drawSelection(),
    lineEndSelection,
    gutter.of(gutterExt(rawLook.lineNumbers)),
    wrapping.of(wrapExt(rawLook.wordWrap)),
    findField,
    EditorView.contentAttributes.of({ spellcheck: "true", "aria-label": plain("view.rawLabel") }),
    theme,
  ];
}

// ---- the view itself (this module is loaded on demand, ARCHITECTURE §7.6) ----------------------

export { EditorView as RawView } from "@codemirror/view";

/** Editable or read-only (while a toggle is under way). */
export const editable = new Compartment();
export const editableExt = (on: boolean): Extension => EditorView.editable.of(on);

/** All extensions of the window's raw view for a document. */
export function windowRawConfig(doc: Text): Extension {
  const keys = Prec.highest(keymap.of(defaultKeymap.filter((k) => k.key !== "Mod-/")));
  return [rawViewExtensions(keys, doc), editable.of(editableExt(true))];
}

export function createRawView(parent: HTMLElement, state: EditorState, dispatch: (tr: Transaction) => void): EditorView {
  return new EditorView({ state, parent, dispatchTransactions: (trs) => trs.forEach(dispatch) });
}

export const scrollTo = (pos: number, y: "nearest" | "start" = "nearest") => EditorView.scrollIntoView(pos, { y });
