// Paste and copy in the formatted view (ARCHITECTURE §6.7; CMD-10, IMG-2, IMG-3).
//
// - Rich content (HTML on the clipboard: a browser, Word, Google Docs) is read by the schema's parse
//   rules: what Markdown can hold is kept (headings, emphasis, links, lists, quotes, tables, code,
//   images), underline, subscript and superscript become `<ins>`, `<sub>`, `<sup>`, and everything
//   else (colours, fonts, sizes, classes) has no rule and is dropped. Word's list paragraphs and
//   Google Docs' wrapper are cleaned first. Images held in the HTML as `data:` URLs are saved like
//   pasted bitmaps.
// - Plain text is Markdown: it is parsed by Rust (`parse_fragment`) and inserted as nodes. Inside a
//   code block it is literal. A single URL pasted over selected text makes that text a link.
// - Ctrl+Shift+V (and Edit > Paste as Plain Text) is literal: lines become paragraphs, nothing is
//   interpreted, the serializer escapes what needs it.
// - A pasted image file (a screenshot) is saved into the document's images folder and inserted; an
//   untitled document is saved first (IMG-3).
// - Copy and cut put the editor's HTML and, through Rust, the selection as Markdown on the clipboard
//   (`clipboard_write`), so a plain-text program receives Markdown.

import { DOMParser as SchemaParser, Fragment, Node as PMNode, Slice } from "prosemirror-model";
import type { ContentMatch, NodeType, ParseOptions, ResolvedPos } from "prosemirror-model";
import { Plugin, TextSelection } from "prosemirror-state";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { ReplaceStep } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import * as cmd from "../../commands.ts";
import { checkedMarkAttrs, checkedNodeAttrs, wellFormed } from "../attrs.ts";
import { schema } from "../schema.ts";
import { t } from "../../strings/index.ts";

const { nodes } = schema;

export interface ClipHost {
  /** `defs`: the sources of the document's reference definitions, which pasted references use (review DC4). */
  parseFragment(text: string, defs?: string): Promise<object[]>;
  /** Rust writes the copied blocks as Markdown and puts it on the clipboard with the HTML. */
  clipboardWrite(html: string, delta: object): Promise<unknown>;
  /** Copies a picture another program pasted as a temporary file into the images folder (Word); null when refused. */
  importPastedFile(url: string): Promise<string | null>;
  /** Saves a pasted image's bytes into the images folder; the source to write. */
  savePastedImage(bytes: Uint8Array): Promise<string>;
  /** IMG-3: an untitled document is saved first; true when it has a folder now. */
  ensureSaved(): Promise<boolean>;
  /** Runs a model command as one undo entry. */
  run(c: Command): boolean;
  message(text: string): void;
}

/** The next paste is literal (Ctrl+Shift+V, or Paste as Plain Text from a menu). */
let plainNext = false;
export function pastePlainNext(): void {
  plainNext = true;
}

// ---- rich content ---------------------------------------------------------------

//
// The HTML is changed as a tree, never as a string: a pattern over the string also meets the document's
// own words (review R1, BUG-013) and may take quadratic time (review R3). The tree is a `<template>`'s:
// it loads nothing, applies no styles, and keeps a row or a cell that stands outside a table.

/** A document without a window: nothing in it loads or runs. */
const inert = (): Document => new DOMParser().parseFromString("<!DOCTYPE html>", "text/html");

/** Levels of elements pasted HTML may have, and elements its parser may add to those it names, before only its text is read. */
const MAX_ELEMENT_DEPTH = 256;
const MAX_ADDED_ELEMENTS = 5000;

/**
 * Whether the browser can read the HTML in a time that suits its length. Its parser takes quadratic
 * time, or more, when many elements stay open, and may end the page (40,000 `<span>`): so the HTML is
 * read piece by piece in a document without a window, which loads and runs nothing, up to the piece
 * that goes too deep.
 */
function readable(html: string): boolean {
  if (html.length < 2048) return true;
  const doc = document.implementation.createHTMLDocument("");
  const seen = new MutationObserver(() => undefined);
  // (A template's content is a tree the observer does not see, and a <select> may leave out what is
  // not in a template: here both are elements like others.)
  html = html.replace(/<(\/?)(template|select)/gi, "<$1x-$2");
  doc.open();
  // In the body, as the HTML is read later: before it, a <frameset> would end what is read.
  doc.write("<!DOCTYPE html><body>");
  seen.observe(doc, { childList: true, characterData: true, subtree: true });
  let count = 0;
  let last: Node | null = null;
  try {
    for (let at = 0; at < html.length; ) {
      // (A long text is written at once.)
      const next = html.indexOf("<", at + 1024);
      const end = next < 0 ? html.length : next;
      doc.write(html.slice(at, end));
      at = end;
      for (const r of seen.takeRecords()) {
        // Each piece added to a text would copy all of it: only the elements are of interest (review F1).
        if (r.target.nodeType === 3 && r.target.nodeValue) r.target.nodeValue = "";
        for (const n of r.addedNodes)
          if (n.nodeType === 1) {
            count++;
            last = n;
          } else if (n.nodeType === 3 && n.nodeValue) n.nodeValue = "";
      }
      let depth = 0;
      for (let n = last; n; n = n.parentNode) depth++;
      if (depth > MAX_ELEMENT_DEPTH || count > at / 3 + MAX_ADDED_ELEMENTS) return false;
    }
    return true;
  } finally {
    seen.disconnect();
  }
}

/** Where the search finds the end of what stands from `from` on; without one that is the end of the HTML, as for the browser. */
function after(html: string, end: RegExp, from: number): number {
  end.lastIndex = from;
  return end.test(html) ? end.lastIndex : html.length;
}

/** Where a tag ends: at the first `>` outside the quotes of its attributes. */
function tagEnd(html: string, from: number): number {
  const next = /=\s*(["'])|>/g;
  next.lastIndex = from;
  for (let m = next.exec(html); m; m = next.exec(html)) {
    if (!m[1]) return next.lastIndex;
    const close = html.indexOf(m[1], next.lastIndex);
    if (close < 0) break;
    next.lastIndex = close + 1;
  }
  return html.length;
}

/** The text of HTML that is not read as a tree, a paragraph for each line, without comments, tags, styles and scripts. */
function textOnly(html: string): string {
  const tag = /<\/?([a-z][^\s/>]*)/iy;
  let text = "";
  let at = 0;
  for (let lt = html.indexOf("<"); lt >= 0; lt = html.indexOf("<", at)) {
    text += html.slice(at, lt);
    tag.lastIndex = lt;
    const name = tag.exec(html)?.[1].toLowerCase();
    if (name) {
      at = tagEnd(html, tag.lastIndex);
      if (/^(p|div|br|li|tr|h[1-6]|table|ul|ol|dl|dt|dd|blockquote|pre|section|article|hr)$/.test(name)) text += "\n";
      if (html[lt + 1] !== "/" && name === "style") at = after(html, /(?=<\/style)/gi, at);
      if (html[lt + 1] !== "/" && name === "script") at = after(html, /(?=<\/script)/gi, at);
    } else if (html.startsWith("<!--", lt)) at = after(html, /--!?>/g, lt + 2);
    else if (/[!?/]/.test(html[lt + 1] ?? "")) at = after(html, />/g, lt);
    else {
      // (`<` before anything else is text.)
      text += "&lt;";
      at = lt + 1;
    }
  }
  return (text + html.slice(at))
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l)
    .map((l) => `<p>${l}</p>`)
    .join("");
}

/** What means nothing to the parse rules. */
const LEADING = /\s+|<!--(?:-?>|[^]*?--!?>)|<style(?=[\s>])[^]*?<\/style\s*>|<\/?(?:link|meta|o:p)(?=[\s/>])[^>]*>/iy;

/** Rows and cells outside a table are read as one only at the start of the HTML: what means nothing before them is left out (review F6). */
function looseRows(html: string): string {
  LEADING.lastIndex = 0;
  let at = 0;
  while (LEADING.test(html)) at = LEADING.lastIndex;
  return /^<(?:thead|tbody|tfoot|caption|colgroup|col|tr|td|th)(?=[\s>])/i.test(html.slice(at, at + 12)) ? html.slice(at) : html;
}

/** Something in the HTML may have to be changed; without it the HTML is used as it is. */
const TO_CLEAN = /<style|data-pm-slice|mso-list|docs-internal-guid/i;

/** The next HTML is read without ProseMirror's mark (`pasteHTML`, a drop from another program). */
let ignoreContext = false;

/** Pasted HTML, made readable by the schema's parse rules (§6.7), without a mark of ProseMirror's that does not fit. */
export function cleanPastedHTML(html: string): string {
  html = looseRows(html);
  if (!readable(html)) return textOnly(html);
  if (!TO_CLEAN.test(html)) return html;
  const box = inert().createElement("template");
  // HTML written from a tree is read once more, as ProseMirror will: it can be made to come out
  // differently. Ordinary HTML is clean the second time.
  for (let pass = 0; pass < 4; pass++) {
    box.innerHTML = html;
    if (!cleanTree(box)) return html;
    html = serialized(box);
  }
  const text = inert().createElement("p");
  text.textContent = box.content.textContent;
  return text.outerHTML;
}

/** The elements that match, also inside `<template>` elements, whose content is a tree of its own. */
function everywhere(box: HTMLTemplateElement, selector: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  const boxes = [box];
  for (let b = boxes.pop(); b; b = boxes.pop()) {
    for (const e of b.content.querySelectorAll<HTMLElement>(selector)) out.push(e);
    for (const e of b.content.querySelectorAll("template")) boxes.push(e);
  }
  return out;
}

/** The template's content as HTML. The parser drops a line break at the start of a `<pre>`, so one that is content is written twice. */
function serialized(box: HTMLTemplateElement): string {
  for (const e of everywhere(box, "pre, textarea, listing")) {
    const first = e.firstChild;
    if (first?.nodeType === 3 && first.nodeValue!.startsWith("\n")) first.nodeValue = `\n${first.nodeValue}`;
  }
  return box.innerHTML;
}

/** Puts the children of `from` where `put` says, one by one (a call with 100,000 arguments fails). */
function moveChildren(from: Element, put: (n: Node) => void): void {
  while (from.firstChild) put(from.firstChild);
}

/** True when something was changed. (Conditional comments are comments to the parser; `<o:p>`, `<meta>` and `<link>` mean nothing to the rules.) */
function cleanTree(box: HTMLTemplateElement): boolean {
  let changed = false;
  // ProseMirror would apply the styles to the content (§6.7: classes and styles are dropped).
  for (const e of everywhere(box, "style")) {
    e.remove();
    changed = true;
  }
  const marked = everywhere(box, "[data-pm-slice]");
  if (ignoreContext || !marked.every((e) => contextFits(e.getAttribute("data-pm-slice")!))) {
    for (const e of marked) {
      e.removeAttribute("data-pm-slice");
      changed = true;
    }
  }
  const root = box.content;
  const doc = root.ownerDocument;
  // Google Docs wraps everything in a <b style="font-weight:normal">.
  for (const b of root.querySelectorAll('b[id^="docs-internal-guid"]')) {
    moveChildren(b, (n) => b.before(n));
    b.remove();
    changed = true;
  }
  // Word: list paragraphs (`mso-list: l0 level2 lfo1`) with their number in a `mso-list: Ignore` span.
  const paras = [...root.querySelectorAll("p[style]")].filter((p) => /mso-list:\s*l\d+\s+level\d+/i.test(p.getAttribute("style")!));
  let stack: { level: number; list: HTMLElement }[] = [];
  let last: Element | null = null;
  for (const p of paras) {
    // (Word has nine levels.)
    const level = Math.min(9, Number(/level(\d+)/i.exec(p.getAttribute("style")!)?.[1] ?? 1));
    const marker = [...p.querySelectorAll("span[style]")].find((s) => /mso-list:\s*Ignore/i.test(s.getAttribute("style")!));
    const ordered = /^\s*[\dA-Za-z]{1,4}[.)]/.test(marker?.textContent ?? "");
    marker?.remove();
    if (last !== p.previousElementSibling) stack = [];
    while (stack.length && stack[stack.length - 1].level > level) stack.pop();
    let top = stack[stack.length - 1];
    if (!top || top.level < level) {
      const list = doc.createElement(ordered ? "ol" : "ul");
      if (top) (top.list.lastElementChild ?? top.list).append(list);
      else p.before(list);
      stack.push((top = { level, list }));
    }
    const li = doc.createElement("li");
    moveChildren(p, (n) => li.append(n));
    top.list.append(li);
    p.remove();
    last = stack[0].list;
    changed = true;
  }
  return changed;
}

/**
 * Empty cells the tables of a paste may get to become grids, or as many as they have (review R3: one
 * row of 1000 cells and 1000 rows of one would become a million).
 */
export const MAX_PADDING = 10_000;

/** The empty cells the tables of `fragment` may get. */
function paddingFor(fragment: Fragment): { left: number } {
  let cells = 0;
  fragment.descendants((n) => {
    if (n.type === nodes.table_row) cells += n.childCount;
    return !n.isTextblock && n.type !== nodes.table_row;
  });
  return { left: Math.max(MAX_PADDING, cells) };
}

/** The width of the grid: the widest row's, or, when that takes more empty cells than are left, the largest half, quarter … that does not. */
function gridWidth(rows: PMNode[], room: { left: number }): number {
  let width = 1;
  for (const r of rows) width = Math.max(width, r.childCount);
  const padding = (w: number) => rows.reduce((n, r) => n + Math.max(1, Math.ceil(r.childCount / w)) * w - r.childCount, 0);
  while (width > 1 && padding(width) > room.left) width = Math.ceil(width / 2);
  room.left -= padding(width);
  return width;
}

/**
 * A pasted table is a GFM grid: the first row is the header, every row has its cells (§6.7). A row
 * wider than the grid goes on in the next one, so no text is lost.
 */
function gridTable(table: PMNode, room: { left: number }): PMNode {
  const rows: PMNode[] = [];
  table.forEach((r) => rows.push(r));
  const width = gridWidth(rows, room);
  const fixed: PMNode[] = [];
  for (const row of rows) {
    for (let at = 0; at === 0 || at < row.childCount; at += width) {
      const type = fixed.length === 0 ? nodes.table_header : nodes.table_cell;
      const cells: PMNode[] = [];
      for (let i = at; i < at + width; i++) cells.push(type.create(null, i < row.childCount ? row.child(i).content : null));
      fixed.push(nodes.table_row.create(null, cells));
    }
  }
  const aligns = Array.from({ length: width }, (_, i) => (table.attrs.aligns as (string | null)[])[i] ?? null);
  return nodes.table.create({ aligns }, fixed);
}

/** Siblings from which pasted ones are put together here (`PasteParser`); fewer are left to ProseMirror. */
const MANY = 200;

/**
 * Reads pasted HTML. ProseMirror wraps siblings that cannot stand side by side (text beside blocks,
 * loose list items) one at a time, copying those before (`normalizeSiblings`), so 100 KB of lines
 * beside one block took 23 s. Long runs are wrapped here at once, in the same nodes.
 */
class PasteParser extends SchemaParser {
  parseSlice(dom: Node, options: ParseOptions = {}): Slice {
    const slice = super.parseSlice(dom, options);
    // (White space is kept for ProseMirror's own HTML and for plain text, whose siblings fit.)
    if (options.preserveWhitespace || !options.context || slice.content.childCount < MANY) return slice;
    const content = together(slice.content, options.context);
    return content === slice.content ? slice : new Slice(content, 0, 0);
  }
}
const pasteParser = new PasteParser(schema, SchemaParser.fromSchema(schema).rules);

function together(fragment: Fragment, $context: ResolvedPos): Fragment {
  for (let d = $context.depth; d >= 0; d--) {
    let match: ContentMatch | null = $context.node(d).contentMatchAt($context.index(d));
    const runs: { wrap: readonly NodeType[]; content: PMNode[] }[] = [];
    for (let i = 0; match && i < fragment.childCount; i++) {
      const node = fragment.child(i);
      const last = runs[runs.length - 1];
      const wrap = match.findWrapping(node.type);
      if (wrap?.length && last && last.wrap.length === wrap.length && wrap.every((t, k) => t === last.wrap[k])) last.content.push(node);
      else if (wrap) {
        runs.push({ wrap, content: [node] });
        match = match.matchType(wrap[0] ?? node.type);
      } else match = null;
    }
    if (!match) continue;
    if (runs.length === fragment.childCount) return fragment;
    return Fragment.from(runs.map((r) => r.wrap.reduceRight<PMNode[]>((content, type) => [type.create(null, content)], r.content)).flat());
  }
  return fragment;
}

/** Pasted nodes carry no sid (Rust writes them as new Markdown); tables are made grids. */
function normalize(fragment: Fragment, room = paddingFor(fragment)): Fragment {
  const out: PMNode[] = [];
  fragment.forEach((n) => {
    let node = n.isText || n.isLeaf ? n : n.copy(normalize(n.content, room));
    if (node.type === nodes.table) node = gridTable(node, room);
    if (node.attrs.sid != null) node = node.type.create({ ...node.attrs, sid: null }, node.content, node.marks);
    out.push(node);
  });
  return Fragment.from(out);
}

// ---- untrusted content (BUG-012; NF-3) -------------------------------------------------------------
//
// The document goes to Rust as one JSON body, at a save and at every recovery checkpoint. Three things
// in it can make Rust refuse all of it: an attribute it cannot read (`attrs.ts`), half a surrogate
// pair (`attrs.ts`, `delta.ts`), and nesting beyond serde_json's limit of 128 (`limitDepth`).
// Besides MDEdit's own mark, any page can write ProseMirror's (`data-pm-slice`), which names nodes and
// their attributes to put around the content, so the whole pasted slice is checked, not only what
// the parse rules read.

/** The nodes of a paste with only the attributes the schema defines, each of its kind, and whole characters. */
export function checkedNodes(fragment: Fragment): Fragment {
  const out: PMNode[] = [];
  fragment.forEach((n) => {
    const marks = n.marks.map((m) => m.type.create(checkedMarkAttrs(m.type.name, m.attrs)));
    out.push(n.isText ? schema.text(wellFormed(n.text!), marks) : n.type.create(checkedNodeAttrs(n.type.name, n.attrs), checkedNodes(n.content), marks));
  });
  return Fragment.from(out);
}

/** Levels of nodes in `n`, itself included. */
function height(n: PMNode): number {
  let most = 0;
  n.forEach((c) => (most = Math.max(most, height(c))));
  return most + 1;
}
const heightOf = (f: Fragment): number => {
  let most = 0;
  f.forEach((n) => (most = Math.max(most, height(n))));
  return most;
};

/**
 * Levels below the document a paste may reach. The parser builds at most 32 containers and what stands
 * in them (`MAX_CONTAINER_DEPTH`), so everything a file can hold fits.
 */
export const MAX_PASTE_DEPTH = 40;
/**
 * Levels a document can have and still reach Rust: a level takes two of serde_json's 128 (the node and
 * its `content`); the request around the document, and a text's marks with their attributes, the rest.
 */
export const MAX_DEPTH = 58;

/** The blocks of `n` without the containers around them; a table's cells become paragraphs. */
function plainBlocks(n: PMNode): PMNode[] {
  if (n.isTextblock || n.isLeaf) return [n];
  const out: PMNode[] = [];
  n.descendants((c) => {
    if (c.type === nodes.table_header || c.type === nodes.table_cell) out.push(nodes.paragraph.create(null, c.content));
    else if (c.isTextblock || (c.isLeaf && c.isBlock)) out.push(c);
    else return true;
    return false;
  });
  return out;
}

/** `fragment` at most `room` levels high: containers nested deeper give way to their paragraphs. */
export function limitDepth(fragment: Fragment, room: number): Fragment {
  if (heightOf(fragment) <= room) return fragment;
  const out: PMNode[] = [];
  fragment.forEach((n) => {
    if (n.isTextblock || height(n) <= room) out.push(n);
    // A list and its item take two levels, a paragraph and its text two more. (A table is cut whole.)
    else if (room < 4 || n.type === nodes.table) for (const b of n.type === nodes.list_item ? [n.copy(Fragment.from(plainBlocks(n)))] : plainBlocks(n)) out.push(b);
    else out.push(n.copy(limitDepth(n.content, room - 1)));
  });
  return Fragment.from(out);
}

/** A pasted slice made safe for a place `depth` levels deep. */
export function safeSlice(slice: Slice, depth: number): Slice {
  const content = normalize(checkedNodes(slice.content));
  const limited = limitDepth(content, Math.max(2, MAX_PASTE_DEPTH - depth));
  return limited === content ? new Slice(content, slice.openStart, slice.openEnd) : Slice.maxOpen(limited);
}

/** `data-pm-slice` names a chain of nodes the schema can nest, not deeper than a paste may be. */
function contextFits(value: string): boolean {
  const m = /^\d+ \d+(?: -\d+)? (.*)$/.exec(value);
  if (!m) return false;
  let chain: unknown;
  try {
    chain = JSON.parse(m[1]);
  } catch {
    return false;
  }
  if (!Array.isArray(chain) || chain.length % 2 || chain.length > 2 * MAX_PASTE_DEPTH) return false;
  const types = chain.filter((_, i) => i % 2 === 0).map((name) => (typeof name === "string" && Object.hasOwn(nodes, name) ? nodes[name] : null));
  // A node that holds text or nothing (a paragraph, a formula) is never around other nodes.
  return types.every((t, i) => t && !t.isLeaf && !t.isTextblock && t !== nodes.doc && (i === 0 || !!types[i - 1]?.contentMatch.matchType(t)));
}

/**
 * A paste or a drop would put nodes deeper than Rust can read, or in a place the schema does not
 * allow. Nothing else is ever refused: undo, redo, typing and commands change what the document has.
 */
function refused(tr: Transaction): boolean {
  if (!tr.docChanged || (!tr.getMeta("paste") && tr.getMeta("uiEvent") !== "drop")) return false;
  if (tr.steps.some((step, i) => step instanceof ReplaceStep && step.slice.size > 0 && tr.docs[i].resolve(step.from).depth - step.slice.openStart + heightOf(step.slice.content) > MAX_DEPTH)) return true;
  try {
    tr.doc.check();
    return false;
  } catch {
    return true;
  }
}

/** The HTML may carry ProseMirror's mark (or only name it in its text). */
const MARK = /data-pm-slice/i;
/** A paste that is tried once more says nothing when it is refused. */
let lastTry = true;
/** The last paste or drop was refused. */
let wasRefused = false;
/**
 * Pastes HTML. ProseMirror's mark may not match its content, which makes ProseMirror throw: then,
 * and when the result is refused, the content is pasted without the mark.
 */
export function pasteHTML(view: EditorView, html: string, e?: ClipboardEvent): void {
  const tries = MARK.test(html) ? [false, true] : [true];
  for (const last of tries) {
    ignoreContext = lastTry = last;
    try {
      wasRefused = false;
      // Taken, also when the document changes later (an image file, review R6).
      const held = pendingSeq;
      if (view.pasteHTML(html, e) && !wasRefused) return;
      // Its images are not in the document: the next try holds its own.
      for (let k = held + 1; k <= pendingSeq; k++) pending.delete(pendingKey(k));
    } catch (err) {
      console.warn("paste failed", err);
    } finally {
      ignoreContext = false;
      lastTry = true;
    }
  }
}

/** Images held as `data:` URLs in pasted HTML, waiting to be saved as files. */
const pending = new Map<string, string>();
let pendingSeq = 0;
const pendingKey = (n: number) => `mdedit-pending:${n}`;

function holdDataImages(fragment: Fragment): Fragment {
  const out: PMNode[] = [];
  fragment.forEach((n) => {
    // `data:` images, and local files: Word pastes its pictures as files of its temporary folder,
    // which it deletes later (review F8); Rust copies them into the images folder or refuses.
    if (n.type === nodes.image && (/^data:image\//i.test(n.attrs.src) || /^file:/i.test(n.attrs.src))) {
      const key = pendingKey(++pendingSeq);
      pending.set(key, n.attrs.src);
      out.push(nodes.image.create({ ...n.attrs, src: key }, null, n.marks));
    } else out.push(n.isLeaf ? n : n.copy(holdDataImages(n.content)));
  });
  return Fragment.from(out);
}

function dataBytes(url: string): Uint8Array | null {
  const m = /^data:image\/[\w.+-]+;base64,(.*)$/is.exec(url);
  if (!m) return null;
  try {
    const bin = atob(m[1].replace(/\s+/g, ""));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Points the images that wait at their files, and takes out those without one: one undo entry. */
function settleImages(sources: Map<string, string>): Command {
  return (state, dispatch) => {
    const found: { pos: number; node: PMNode; src: string }[] = [];
    state.doc.descendants((node, pos) => {
      const src = node.type === nodes.image ? sources.get(node.attrs.src) : undefined;
      if (src !== undefined) found.push({ pos, node, src });
      return true;
    });
    if (!found.length) return false;
    const tr = state.tr;
    for (const { pos, node, src } of found.reverse()) {
      if (src) tr.setNodeMarkup(pos, null, { ...node.attrs, src, form: node.attrs.form === "ref" ? "md" : node.attrs.form });
      else tr.delete(pos, pos + node.nodeSize);
    }
    dispatch?.(tr);
    return true;
  };
}

/** Saves the `data:` images of a paste and points their nodes at the files, those ready together a few times a second. */
async function savePending(host: ClipHost): Promise<void> {
  if (pending.size === 0) return;
  const waiting = [...pending];
  pending.clear();
  const saved = await host.ensureSaved();
  const sources = new Map<string, string>();
  let shown = performance.now();
  let dropped = 0;
  for (const [key, url] of waiting) {
    const bytes = dataBytes(url);
    let src = "";
    if (saved && /^file:/i.test(url)) src = (await host.importPastedFile(url).catch(() => null)) ?? "";
    else if (saved && bytes) {
      try {
        src = await host.savePastedImage(bytes);
      } catch (e) {
        host.message(String((e as { code?: string })?.code ?? e));
      }
    }
    sources.set(key, src);
    if (!src) dropped++;
    if (performance.now() - shown > 250) {
      host.run(settleImages(sources));
      sources.clear();
      shown = performance.now();
    }
  }
  host.run(settleImages(sources));
  if (dropped) host.message(t("paste.imagesDropped", { count: dropped }));
}

// ---- text and images ----------------------------------------------------------------

const URL_ONLY = /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i;

/** The sources of the document's reference definitions: a pasted `[text][label]` uses them (review DC4). */
export function linkDefs(doc: PMNode): string {
  const srcs: string[] = [];
  doc.descendants((n) => {
    if (n.type === nodes.link_defs) srcs.push(n.attrs.src as string);
    return !n.isTextblock;
  });
  return srcs.join("\n\n");
}

/** The selection as it was when the paste began, if the document did not change since. */
function sameState(view: EditorView, start: EditorState): boolean {
  return view.state.doc === start.doc;
}

/**
 * The parser filled the tables of the Markdown with far more empty cells than were written
 * (`MAX_PADDING`; review R3): it gives every row as many as the delimiter row (`|-|-|`) has. A row
 * that is written has at most one cell more than `|`.
 */
function padded(json: object[], text: string): boolean {
  let cells = 0;
  let rows = 0;
  const count = (list: object[]): void => {
    for (const n of list as { type: string; content?: object[] }[]) {
      if (n.type === "table_row") {
        rows++;
        cells += n.content?.length ?? 0;
      } else if (n.content) count(n.content);
    }
  };
  count(json);
  const written = text.split("|").length - 1 + rows;
  return cells - written > Math.max(MAX_PADDING, written);
}

/**
 * Paste of plain text as Markdown (§6.7): parsed by Rust and inserted as one undo entry. A single
 * URL over a selection makes it a link (GitHub's behaviour).
 */
export async function pasteMarkdown(view: EditorView, text: string, host: ClipHost): Promise<boolean> {
  const start = view.state;
  const { selection } = start;
  text = wellFormed(text);
  const url = text.trim();
  if (!selection.empty && URL_ONLY.test(url) && selection.$from.sameParent(selection.$to) && selection.$from.parent.inlineContent) {
    return host.run(cmd.setLink(url));
  }
  // Front matter exists only at the start of a file (B14): pasted elsewhere, a `---` pair is not one.
  const atStart = start.doc.childCount === 1 && start.doc.firstChild!.type === nodes.paragraph && start.doc.firstChild!.childCount === 0;
  let parsed: PMNode[] = [];
  try {
    const json = await host.parseFragment(atStart ? text : `\n${text}`, linkDefs(start.doc));
    // (A table that grew too large is inserted as its text.)
    if (!padded(json, text)) parsed = json.map((j) => PMNode.fromJSON(schema, j)).filter((n) => n.type !== nodes.front_matter);
  } catch {
    parsed = [];
  }
  if (!sameState(view, start)) return false;
  if (parsed.length === 0) {
    view.pasteText(text);
    return true;
  }
  const slice = Slice.maxOpen(limitDepth(normalize(Fragment.from(parsed)), Math.max(2, MAX_PASTE_DEPTH - selection.$from.depth)));
  return host.run((state, dispatch) => {
    dispatch?.(state.tr.replaceSelection(slice).scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"));
    return true;
  });
}

/** A pasted image file (IMG-2): saved into the images folder, then inserted at the caret. */
export async function pasteImage(view: EditorView, bytes: Uint8Array, host: ClipHost): Promise<boolean> {
  if (!(await host.ensureSaved())) return false;
  let src: string;
  try {
    src = await host.savePastedImage(bytes);
  } catch (e) {
    host.message(String((e as { code?: string })?.code ?? e));
    return false;
  }
  return host.run(cmd.insertInline({ kind: "image", src, alt: "image" }));
}

/** The image file of a paste event, if it holds one and no richer HTML than an `<img>` of it. */
function imageFile(data: DataTransfer): File | null {
  const file = [...data.files].find((f) => /^image\//.test(f.type)) ?? null;
  if (!file) return null;
  const html = data.getData("text/html");
  if (!html) return file;
  const box = inert().createElement("template");
  box.innerHTML = cleanPastedHTML(html);
  return box.content.textContent?.trim() ? null : file;
}

// ---- copy as Markdown ------------------------------------------------------------------

/**
 * The copied selection as a document for Rust: open containers with a single child are unwrapped
 * (a word copied in a list item is the word, not a list), inline content goes in a paragraph, and no
 * node keeps its sid.
 */
export function copiedDoc(slice: Slice, parent?: PMNode): object {
  let content = slice.content;
  let open = slice.openStart;
  // A slice starts below the node the selection's ends share: items of a list, rows of a table get
  // their list or table back.
  const first = content.firstChild;
  if (parent && first && (first.type === nodes.list_item || first.type === nodes.table_row)) {
    content = Fragment.from(parent.type.create({ ...parent.attrs, sid: null }, content));
    open++;
  }
  // Unwrap a single open container whose content can stand in a document: an item, a quote, an
  // alert, a footnote, a list of one item (two items stay a list: an item is no block of its own).
  const unwraps = (n: PMNode) => [nodes.list_item, nodes.blockquote, nodes.alert, nodes.footnote_def].includes(n.type) || ((n.type === nodes.bullet_list || n.type === nodes.ordered_list) && n.childCount === 1);
  while (open > 0 && content.childCount === 1 && unwraps(content.firstChild!)) {
    content = content.firstChild!.content;
    open--;
  }
  // Text inside one table cell is that text, not a table of one cell.
  const only = content.childCount === 1 ? content.firstChild! : null;
  if (only?.type === nodes.table && only.childCount === 1 && only.firstChild!.childCount === 1) content = Fragment.from(nodes.paragraph.create(null, only.firstChild!.firstChild!.content));
  const blocks: PMNode[] = [];
  let inline: PMNode[] = [];
  const flush = () => {
    if (inline.length) blocks.push(nodes.paragraph.create(null, inline));
    inline = [];
  };
  content.forEach((n) => {
    if (n.isInline) inline.push(n);
    else {
      flush();
      blocks.push(n);
    }
  });
  flush();
  let doc = nodes.doc.create(null, normalize(Fragment.from(blocks.length ? blocks : [nodes.paragraph.create()])));
  try {
    doc.check();
  } catch {
    // Anything else (a row or cells of a table, items of different lists): its text, by lines.
    const lines = slice.content.textBetween(0, slice.content.size, "\n", " ").split("\n");
    doc = nodes.doc.create(null, lines.map((l) => nodes.paragraph.create(null, l ? schema.text(l) : null)));
  }
  return doc.toJSON();
}


function onCopy(view: EditorView, e: ClipboardEvent, cut: boolean, host: ClipHost): boolean {
  const sel = view.state.selection;
  if (sel.empty || !e.clipboardData) return false;
  const slice = sel.content();
  const { dom, text } = view.serializeForClipboard(slice);
  // The attributes are set on the elements, never in the text (BUG-013), and in a document without a
  // window, so the page loads nothing.
  document.implementation.createHTMLDocument("").adoptNode(dom);
  // MDEdit's own HTML: pasted back, its formulas, footnotes and source blocks are read whole.
  for (const child of dom.children) child.setAttribute("data-mdedit", "1");
  // Other programs get real links and image sources.
  for (const el of dom.querySelectorAll("[data-src]")) {
    el.setAttribute("src", el.getAttribute("data-src")!);
    el.removeAttribute("data-src");
  }
  for (const el of dom.querySelectorAll("[data-href]")) el.setAttribute("href", el.getAttribute("data-href")!);
  const html = dom.innerHTML;
  e.preventDefault();
  e.clipboardData.clearData();
  e.clipboardData.setData("text/html", html);
  e.clipboardData.setData("text/plain", text);
  const $from = sel.$from;
  void host.clipboardWrite(html, copiedDoc(slice, $from.node($from.sharedDepth(sel.to)))).catch(() => undefined);
  if (cut && view.editable) host.run((state, dispatch) => (dispatch?.(state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut")), true));
  return true;
}

/** The clipboard plugin of the formatted view's window. */
export function clipboardPlugin(host: ClipHost): Plugin {
  return new Plugin({
    filterTransaction: (tr) => {
      if (!refused(tr)) return true;
      wasRefused = true;
      if (lastTry) host.message(t("paste.refused"));
      return false;
    },
    props: {
      transformPastedHTML: cleanPastedHTML,
      clipboardParser: pasteParser,
      transformPasted: (slice, view) => {
        const safe = safeSlice(slice, view.state.selection.$from.depth);
        return new Slice(holdDataImages(safe.content), safe.openStart, safe.openEnd);
      },
      handlePaste(view, e, _slice) {
        const plain = plainNext;
        plainNext = false;
        const data = e.clipboardData;
        if (!data) return false;
        const file = imageFile(data);
        if (file) {
          e.preventDefault();
          void file.arrayBuffer().then((b) => pasteImage(view, new Uint8Array(b), host));
          return true;
        }
        const html = data.getData("text/html");
        if (plain || view.state.selection.$from.parent.type.spec.code) return false;
        if (html) {
          // ProseMirror parses it with the schema's rules; then the `data:` images are saved.
          setTimeout(() => void savePending(host), 0);
          return false;
        }
        const text = data.getData("text/plain");
        if (!text) return false;
        e.preventDefault();
        void pasteMarkdown(view, text, host);
        return true;
      },
      handleDOMEvents: {
        // HTML with ProseMirror's mark: where ProseMirror throws, the browser would insert the HTML
        // itself, unchecked. So it is pasted here, and the event is taken.
        paste(view, event) {
          const e = event as ClipboardEvent;
          const html = e.clipboardData?.getData("text/html") ?? "";
          if (plainNext || view.composing || !MARK.test(html) || view.state.selection.$from.parent.type.spec.code) return false;
          e.preventDefault();
          pasteHTML(view, html, e);
          return true;
        },
        // A drop cannot be tried twice: from another program it is read without the mark.
        drop: (view) => {
          ignoreContext = !view.dragging;
          setTimeout(() => (ignoreContext = false), 0);
          return false;
        },
        copy: (view, e) => onCopy(view, e as ClipboardEvent, false, host),
        cut: (view, e) => onCopy(view, e as ClipboardEvent, true, host),
        keydown(_view, e) {
          // Ctrl+Shift+V: WebView2's own plain paste follows; it is literal (§6.7).
          if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "V" || e.key === "v" || e.code === "KeyV")) plainNext = true;
          return false;
        },
      },
    },
  });
}

/** Selects `from`…`to` (tests). */
export function selectRange(state: EditorState, from: number, to: number) {
  return state.tr.setSelection(TextSelection.create(state.doc, from, to));
}
