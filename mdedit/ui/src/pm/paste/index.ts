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

import { Fragment, Node as PMNode, Slice } from "prosemirror-model";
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

/** Word's and Google Docs' HTML, made readable by the schema's parse rules (§6.7). */
export function cleanPastedHTML(html: string): string {
  // Conditional comments, Office namespaces and style blocks carry no content.
  html = html
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, "")
    .replace(/<\/?o:p[^>]*>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<(meta|link)\b[^>]*>/gi, "");
  if (!/mso-list|docs-internal-guid/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  // Google Docs wraps everything in a <b style="font-weight:normal">.
  for (const b of doc.querySelectorAll('b[id^="docs-internal-guid"]')) b.replaceWith(...b.childNodes);
  // Word: list paragraphs (`mso-list: l0 level2 lfo1`) with their number in a `mso-list: Ignore` span.
  const paras = [...doc.querySelectorAll("p")].filter((p) => /mso-list:\s*l\d+\s+level\d+/i.test(p.getAttribute("style") ?? ""));
  let stack: { level: number; list: HTMLElement }[] = [];
  let last: Element | null = null;
  for (const p of paras) {
    const level = Number(/level(\d+)/i.exec(p.getAttribute("style") ?? "")?.[1] ?? 1);
    const marker = [...p.querySelectorAll("span")].find((s) => /mso-list:\s*Ignore/i.test(s.getAttribute("style") ?? ""));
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
    li.append(...p.childNodes);
    top.list.append(li);
    last = p;
    p.remove();
    last = stack[0].list;
  }
  return doc.body.innerHTML;
}

/** A pasted table is a GFM grid: the first row is the header, every row has its cells (§6.7). */
function gridTable(table: PMNode): PMNode {
  const rows: PMNode[] = [];
  table.forEach((r) => rows.push(r));
  const width = Math.max(1, ...rows.map((r) => r.childCount));
  const fixed = rows.map((row, i) => {
    const type = i === 0 ? nodes.table_header : nodes.table_cell;
    const cells: PMNode[] = [];
    row.forEach((c) => cells.push(type.create(null, c.content)));
    while (cells.length < width) cells.push(type.create());
    return nodes.table_row.create(null, cells.slice(0, width));
  });
  const aligns = Array.from({ length: width }, (_, i) => (table.attrs.aligns as (string | null)[])[i] ?? null);
  return nodes.table.create({ aligns }, fixed);
}

/** Pasted nodes carry no sid (Rust writes them as new Markdown); tables are made grids. */
function normalize(fragment: Fragment): Fragment {
  const out: PMNode[] = [];
  fragment.forEach((n) => {
    let node = n.isText || n.isLeaf ? n : n.copy(normalize(n.content));
    if (node.type === nodes.table) node = gridTable(node);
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
    else if (room < 4 || n.type === nodes.table) out.push(...(n.type === nodes.list_item ? [n.copy(Fragment.from(plainBlocks(n)))] : plainBlocks(n)));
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

const CONTEXT = /data-pm-slice/gi;
/** The next HTML is read without ProseMirror's mark (`pasteHTML`, a drop from another program). */
let ignoreContext = false;
/** The HTML without ProseMirror's mark, unless every one of them is what ProseMirror writes. */
function checkedContext(html: string): string {
  const count = html.match(CONTEXT)?.length ?? 0;
  if (!count) return html;
  const marked = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("[data-pm-slice]")];
  return !ignoreContext && marked.length === count && marked.every((e) => contextFits(e.getAttribute("data-pm-slice") ?? "")) ? html : html.replace(CONTEXT, "data-x");
}

/** The change would put nodes deeper than Rust can read, or (a paste or a drop) in a place the schema does not allow. */
function refused(tr: Transaction): boolean {
  if (!tr.docChanged) return false;
  const deep = tr.steps.some((step, i) => step instanceof ReplaceStep && step.slice.size > 0 && tr.docs[i].resolve(step.from).depth - step.slice.openStart + heightOf(step.slice.content) > MAX_DEPTH);
  if (deep) return true;
  if (!tr.getMeta("paste") && tr.getMeta("uiEvent") !== "drop") return false;
  try {
    tr.doc.check();
    return false;
  } catch {
    return true;
  }
}

/** A paste that is tried once more says nothing when it is refused. */
let lastTry = true;
/**
 * Pastes HTML. ProseMirror's mark may not match its content, which makes ProseMirror throw: then,
 * and when the result is refused, the content is pasted without the mark.
 */
export function pasteHTML(view: EditorView, html: string, e?: ClipboardEvent): void {
  const tries = html.match(CONTEXT) ? [false, true] : [true];
  for (const last of tries) {
    ignoreContext = lastTry = last;
    try {
      const before = view.state;
      if (view.pasteHTML(html, e) && view.state !== before) return;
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

function holdDataImages(fragment: Fragment): Fragment {
  const out: PMNode[] = [];
  fragment.forEach((n) => {
    // `data:` images, and local files: Word pastes its pictures as files of its temporary folder,
    // which it deletes later (review F8); Rust copies them into the images folder or refuses.
    if (n.type === nodes.image && (/^data:image\//i.test(n.attrs.src) || /^file:/i.test(n.attrs.src))) {
      const key = `mdedit-pending:${++pendingSeq}`;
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

/** Saves the `data:` images of a paste and points their nodes at the files. */
async function savePending(view: EditorView, host: ClipHost): Promise<void> {
  if (pending.size === 0) return;
  const keys = [...pending.keys()];
  const saved = await host.ensureSaved();
  let dropped = 0;
  for (const key of keys) {
    const url = pending.get(key)!;
    pending.delete(key);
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
    let at = -1;
    view.state.doc.descendants((n, pos) => {
      if (at < 0 && n.type === nodes.image && n.attrs.src === key) at = pos;
      return at < 0;
    });
    if (at >= 0) host.run(src ? cmd.setImage(at, { src }) : cmd.deleteInline(at));
    if (!src) dropped++;
  }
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
  let parsed: PMNode[];
  try {
    const json = await host.parseFragment(atStart ? text : `\n${text}`, linkDefs(start.doc));
    parsed = json.map((j) => PMNode.fromJSON(schema, j)).filter((n) => n.type !== nodes.front_matter);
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
  if (html && new DOMParser().parseFromString(html, "text/html").body.textContent?.trim()) return null;
  return file;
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
  // MDEdit's own HTML: pasted back, its formulas, footnotes and source blocks are read whole.
  for (const child of dom.children) child.setAttribute("data-mdedit", "1");
  // Other programs get real links and image sources; as text only, so the page loads nothing.
  const html = dom.innerHTML.replace(/ data-src="/g, " src=\"").replace(/ data-href="([^"]*)"/g, " href=\"$1\" data-href=\"$1\"");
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
      if (lastTry) host.message(t("paste.refused"));
      return false;
    },
    props: {
      transformPastedHTML: (html) => checkedContext(cleanPastedHTML(html)),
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
          setTimeout(() => void savePending(view, host), 0);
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
          if (plainNext || view.composing || !html.match(CONTEXT) || view.state.selection.$from.parent.type.spec.code) return false;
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
