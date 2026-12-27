// ProseMirror schema (ARCHITECTURE §6.2).
//
// Every block carries a `sid` hint naming its source slice (§3.4). Attributes that only record how
// something was written (delimiters, fence characters, list markers, heading style, link form) are
// style hints: they take part in `Node.eq`, so an untouched node stays pristine, and the Rust
// serializer reads them when it has to rewrite a block. Which attributes carry meaning is listed
// once, in `mdedit-core/src/guard/normalize.rs`.

import { Schema } from "prosemirror-model";
import type { DOMOutputSpec, MarkSpec, Node as PMNode, NodeSpec } from "prosemirror-model";
import { checkedMarkAttrs, checkedNodeAttrs } from "./attrs.ts";

const sid = { sid: { default: null } };
const atomBlock = (attrs: NodeSpec["attrs"]): NodeSpec => ({ group: "block", atom: true, selectable: true, attrs: { ...sid, ...attrs } });
const inlineAtom = (attrs: NodeSpec["attrs"]): NodeSpec => ({ group: "inline", inline: true, atom: true, attrs });

const nodes: Record<string, NodeSpec> = {
  doc: { content: "front_matter? block+", attrs: { ...sid, eol: { default: null } } },
  paragraph: { group: "block", content: "inline*", attrs: sid },
  heading: {
    group: "block",
    content: "inline*",
    defining: true,
    attrs: { ...sid, level: { default: 1 }, style: { default: null }, closing: { default: null } },
  },
  blockquote: { group: "block", content: "block+", defining: true, attrs: sid },
  alert: { group: "block", content: "block+", defining: true, attrs: { ...sid, kind: { default: "note" } } },
  bullet_list: { group: "block", content: "list_item+", attrs: { ...sid, tight: { default: true }, marker: { default: null } } },
  ordered_list: {
    group: "block",
    content: "list_item+",
    attrs: { ...sid, start: { default: 1 }, tight: { default: true }, delim: { default: null } },
  },
  list_item: { content: "block+", defining: true, attrs: { ...sid, checked: { default: null } } },
  code_block: {
    group: "block",
    content: "text*",
    marks: "",
    code: true,
    defining: true,
    attrs: { ...sid, info: { default: "" }, fence: { default: null }, fenceLen: { default: null } },
  },
  math_block: atomBlock({ tex: { default: "" }, form: { default: "dollars" } }),
  diagram: atomBlock({ src: { default: "" }, info: { default: "mermaid" } }),
  html_block: atomBlock({ src: { default: "" } }),
  // No gap cursor between rows or after the last cell: text typed there would become a cell no row
  // can hold (milestone 7 review F2).
  table: { group: "block", content: "table_row+", isolating: true, allowGapCursor: false, attrs: { ...sid, aligns: { default: [] } } },
  table_row: { content: "(table_header | table_cell)+", allowGapCursor: false, attrs: sid },
  table_header: { content: "inline*", isolating: true },
  table_cell: { content: "inline*", isolating: true },
  horizontal_rule: atomBlock({ raw: { default: null } }),
  front_matter: { atom: true, selectable: true, attrs: { ...sid, src: { default: "" }, close: { default: "---" } } },
  link_defs: atomBlock({ src: { default: "" } }),
  footnote_def: { group: "block", content: "block+", defining: true, attrs: { ...sid, label: { default: "1" } } },
  raw_block: atomBlock({ src: { default: "" }, kind: { default: null } }),

  text: { group: "inline" },
  softbreak: { group: "inline", inline: true, selectable: false, leafText: () => " " },
  hard_break: { group: "inline", inline: true, selectable: false, leafText: () => "\n", attrs: { style: { default: null } } },
  image: inlineAtom({
    src: { default: "" },
    alt: { default: "" },
    title: { default: null },
    width: { default: null },
    form: { default: "md" },
    raw: { default: null },
    label: { default: null },
  }),
  math_inline: inlineAtom({ tex: { default: "" }, display: { default: false }, form: { default: "dollar" } }),
  footnote_ref: inlineAtom({ label: { default: "1" } }),
  html_inline: inlineAtom({ src: { default: "" } }),
};

// Order = nesting order when marks start together (outermost first).
const marks: Record<string, MarkSpec> = {
  link: { inclusive: false, attrs: { href: { default: "" }, title: { default: null }, form: { default: "inline" }, label: { default: null } } },
  html_span: { excludes: "", attrs: { tag: { default: "span" }, open: { default: "" } } },
  underline: { attrs: { tag: { default: "ins" } } },
  sub: {},
  sup: {},
  strong: { attrs: { delim: { default: null } } },
  em: { attrs: { delim: { default: null } } },
  strike: { attrs: { tildes: { default: null } } },
  code: { attrs: { ticks: { default: null } } },
};

// ---- rendering in the formatted view ------------------------------------------------------------
//
// GitHub's HTML (`github-markdown-css` styles it). Source blocks and inline atoms show their source
// here; in the window their node views (KaTeX, Mermaid, sanitized HTML, the image protocol) draw them
// (`nodeviews/`). This form is also the clipboard's HTML, and its parse rules read pasted rich
// content (§6.7). Nothing here takes part in `Node.eq` or the JSON, so the model is the same with or
// without a DOM. No `href` and no `src` is written: links do not navigate and images load only
// through the image protocol (§9).

type Out = DOMOutputSpec;
const noSpell = { spellcheck: "false" };
/** The title shown on an alert ("Note", "Tip" …); the window sets it from its strings file (TC-7). */
let alertTitle = (kind: string): string => kind[0].toUpperCase() + kind.slice(1);
/** The task checkbox's accessible name (milestone 10: axe `label`; the window sets it from the strings). */
let taskLabel = "Done";
export function setTaskLabel(text: string): void {
  taskLabel = text;
}
export function setAlertTitles(f: (kind: string) => string): void {
  alertTitle = f;
}

/**
 * A source block or inline atom as HTML: its source shown as text, its attributes kept in `data-md`
 * so that a copy pasted back into MDEdit gives the same node (§6.7). Node views draw the real thing
 * in the window (§6.4).
 */
const source = (cls: string, text: (n: PMNode) => string) => (n: PMNode): Out => ["pre", { class: `md-source ${cls}`, ...noSpell, contenteditable: "false", "data-md-node": n.type.name, "data-md": JSON.stringify({ ...n.attrs, sid: null }) }, text(n)];

/**
 * MDEdit's own copied HTML (the copy marks it `data-mdedit`): pasted from anywhere else, these rules
 * do not apply. Any page can write the mark too, so what it carries is checked (BUG-012, `attrs.ts`).
 */
const ours = (d: HTMLElement) => !!d.closest?.("[data-mdedit]");
/** The attributes a node of type `name` had when it was copied: only those it defines, each of its kind. */
const attrsOf = (d: HTMLElement, name: string): Record<string, unknown> | false => {
  if (!ours(d)) return false;
  try {
    const a = JSON.parse(d.getAttribute("data-md") ?? "{}");
    return typeof a === "object" && a ? checkedNodeAttrs(name, a) : false;
  } catch {
    return false;
  }
};
const ownRule = (tag: string, name: string) => ({ tag: `${tag}[data-md-node="${name}"]`, priority: 60, getAttrs: (d: HTMLElement) => attrsOf(d, name) });

/** The language of pasted code: `class="language-x"` (or `lang-x`, GitHub's `highlight-source-x`) on the `pre`, its `code` or their wrapper. */
function pastedLanguage(pre: HTMLElement): string {
  // MDEdit's own copy has the whole info string in `data-lang` (`rust title=x`).
  const own = checkedNodeAttrs("code_block", { info: pre.getAttribute("data-lang") }).info as string | undefined;
  if (own && ours(pre)) return own;
  const names = [pre, pre.querySelector("code"), pre.parentElement].map((e) => e?.getAttribute("class") ?? "").join(" ");
  const m = /(?:^|\s)(?:language-|lang-|highlight-source-)([\w#+.-]+)/.exec(names);
  return m ? m[1].toLowerCase() : (own ?? "");
}

/** The `start` of a pasted list as HTML reads it: a whole number, else 1; within what Markdown can write. */
const startOf = (v: string | null): number => (/^\s*[+-]?\d+/.test(v ?? "") ? Math.max(0, Math.min(999_999_999, parseInt(v!, 10))) : 1);

/** The type of a pasted alert (`div.markdown-alert`), from its class. */
const alertKind = (d: HTMLElement | null): string | undefined => (d?.nodeName === "DIV" && d.classList.contains("markdown-alert") ? /markdown-alert-(note|tip|important|warning|caution)/.exec(d.className)?.[1] : undefined);
/** The first child element that has the class. (Not `querySelector(":scope > …")`, which visits every descendant: review R3.) */
function childWith(d: HTMLElement, cls: string): HTMLElement | null {
  for (let c = d.firstElementChild; c; c = c.nextElementSibling) if (c.classList.contains(cls)) return c as HTMLElement;
  return null;
}
/** The box of a pasted task item: its own child, or the first element of its first paragraph. */
function taskBox(li: HTMLElement): HTMLInputElement | null {
  const isBox = (e: Element | null) => e?.nodeName === "INPUT" && e.getAttribute("type")?.toLowerCase() === "checkbox";
  for (let c = li.firstElementChild; c; c = c.nextElementSibling) {
    const box = isBox(c) ? c : c === li.firstElementChild && c.nodeName === "P" && isBox(c.firstElementChild) ? c.firstElementChild : null;
    if (box) return box as HTMLInputElement;
  }
  return null;
}

const render: Record<string, Pick<NodeSpec, "toDOM" | "parseDOM">> = {
  paragraph: { toDOM: () => ["p", 0], parseDOM: [{ tag: "p" }] },
  heading: {
    toDOM: (n) => [`h${n.attrs.level}`, 0],
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
  },
  blockquote: { toDOM: () => ["blockquote", 0], parseDOM: [{ tag: "blockquote" }] },
  alert: {
    toDOM: (n) => {
      const kind = String(n.attrs.kind);
      return ["div", { class: `markdown-alert markdown-alert-${kind}` }, ["p", { class: "markdown-alert-title", contenteditable: "false" }, alertTitle(kind)], ["div", { class: "md-alert-body" }, 0]];
    },
    // GitHub's alert HTML and MDEdit's own: the type from the class, the title left out.
    parseDOM: [
      {
        tag: ".markdown-alert-title",
        priority: 70,
        ignore: true,
        getAttrs: (d) => (alertKind(d.parentElement) && childWith(d.parentElement!, "markdown-alert-title") === d ? null : false),
      },
      {
        tag: "div.markdown-alert",
        priority: 60,
        getAttrs: (d) => {
          const kind = alertKind(d as HTMLElement);
          return kind ? { kind } : false;
        },
        contentElement: (d) => childWith(d as HTMLElement, "md-alert-body") ?? (d as HTMLElement),
      },
    ],
  },
  bullet_list: { toDOM: () => ["ul", 0], parseDOM: [{ tag: "ul" }] },
  ordered_list: {
    toDOM: (n) => ["ol", n.attrs.start === 1 ? {} : { start: n.attrs.start }, 0],
    parseDOM: [{ tag: "ol", getAttrs: (d) => checkedNodeAttrs("ordered_list", { start: startOf((d as HTMLElement).getAttribute("start")) }) }],
  },
  list_item: {
    toDOM: (n) =>
      n.attrs.checked === null
        ? ["li", 0]
        : ["li", { class: "task-list-item" }, ["input", { type: "checkbox", class: "task-list-item-checkbox", contenteditable: "false", tabindex: "-1", "aria-label": taskLabel, ...(n.attrs.checked ? { checked: "" } : {}) }], ["div", { class: "md-task-body" }, 0]],
    // A task item's box (GitHub's HTML and MDEdit's own) becomes the item's state.
    parseDOM: [
      {
        tag: "li",
        getAttrs: (d) => {
          const box = taskBox(d as HTMLElement);
          return { checked: box ? box.hasAttribute("checked") || box.checked : null };
        },
      },
      { tag: "input", ignore: true },
    ],
  },
  code_block: {
    toDOM: (n) => ["pre", { ...noSpell, ...(n.attrs.info ? { "data-lang": n.attrs.info } : {}) }, ["code", n.attrs.info ? { class: `language-${String(n.attrs.info).split(/\s/)[0]}` } : {}, 0]],
    parseDOM: [{ tag: "pre", preserveWhitespace: "full", getAttrs: (d) => ({ info: pastedLanguage(d as HTMLElement) }) }],
  },
  math_block: { toDOM: source("md-math", (n) => `$$\n${n.attrs.tex}\n$$`), parseDOM: [ownRule("pre", "math_block")] },
  diagram: { toDOM: source("md-diagram", (n) => n.attrs.src), parseDOM: [ownRule("pre", "diagram")] },
  html_block: { toDOM: source("md-html", (n) => n.attrs.src), parseDOM: [ownRule("pre", "html_block")] },
  front_matter: { toDOM: source("md-front-matter", (n) => `---\n${n.attrs.src}\n${n.attrs.close}`) },
  link_defs: { toDOM: source("md-link-defs", (n) => n.attrs.src), parseDOM: [ownRule("pre", "link_defs")] },
  raw_block: { toDOM: source("md-raw", (n) => n.attrs.src), parseDOM: [ownRule("pre", "raw_block")] },
  horizontal_rule: { toDOM: () => ["div", { class: "md-hr", contenteditable: "false" }, ["hr"]], parseDOM: [{ tag: "hr" }] },
  footnote_def: {
    toDOM: (n) => ["div", { class: "md-footnote", "data-label": n.attrs.label }, ["span", { class: "md-footnote-label", contenteditable: "false" }, `[^${n.attrs.label}]`], ["div", { class: "md-footnote-body" }, 0]],
    parseDOM: [{ tag: "div.md-footnote[data-label]", priority: 60, getAttrs: (d) => (ours(d as HTMLElement) ? checkedNodeAttrs("footnote_def", { label: (d as HTMLElement).getAttribute("data-label") }) : false), contentElement: ".md-footnote-body" }],
  },
  table: { toDOM: () => ["table", ["tbody", 0]], parseDOM: [{ tag: "table" }] },
  table_row: { toDOM: () => ["tr", 0], parseDOM: [{ tag: "tr" }] },
  table_header: { toDOM: () => ["th", 0], parseDOM: [{ tag: "th" }] },
  table_cell: { toDOM: () => ["td", 0], parseDOM: [{ tag: "td" }] },
  softbreak: { toDOM: () => ["span", { class: "md-softbreak" }, " "], parseDOM: [{ tag: "span.md-softbreak", priority: 60, getAttrs: (d) => (ours(d as HTMLElement) ? {} : false) }] },
  hard_break: { toDOM: () => ["br"], parseDOM: [{ tag: "br" }] },
  // In the window the node view draws images through the image protocol (§9.1); this form (no `src`)
  // is for the clipboard, which writes `src` from `data-src` (`pm/paste`).
  image: {
    toDOM: (n) => ["img", { "data-src": n.attrs.src, alt: n.attrs.alt, ...(n.attrs.title ? { title: n.attrs.title } : {}), ...(n.attrs.width ? { width: String(n.attrs.width) } : {}), "data-md-node": "image", "data-md": JSON.stringify(n.attrs) }],
    parseDOM: [
      { tag: 'img[data-md-node="image"]', priority: 60, getAttrs: (d) => attrsOf(d as HTMLElement, "image") },
      {
        tag: "img[src]",
        getAttrs: (d) => {
          const e = d as HTMLElement;
          const w = Number(e.getAttribute("width"));
          return checkedNodeAttrs("image", { src: e.getAttribute("src") ?? "", alt: e.getAttribute("alt") ?? "", title: e.getAttribute("title") || null, width: w > 0 ? w : null });
        },
      },
    ],
  },
  math_inline: {
    toDOM: (n) => ["code", { class: "md-math-inline", ...noSpell, contenteditable: "false", "data-md-node": "math_inline", "data-md": JSON.stringify(n.attrs) }, `$${n.attrs.tex}$`],
    parseDOM: [ownRule("code", "math_inline")],
  },
  footnote_ref: {
    toDOM: (n) => ["sup", { class: "md-footnote-ref", contenteditable: "false", "data-md-node": "footnote_ref", "data-md": JSON.stringify(n.attrs) }, `[${n.attrs.label}]`],
    parseDOM: [ownRule("sup", "footnote_ref")],
  },
  html_inline: {
    toDOM: (n) => ["code", { class: "md-html-inline", ...noSpell, contenteditable: "false", "data-md-node": "html_inline", "data-md": JSON.stringify(n.attrs) }, n.attrs.src],
    parseDOM: [ownRule("code", "html_inline")],
  },
};
for (const [name, spec] of Object.entries(render)) Object.assign(nodes[name], spec);

/** `font-weight: bold` or 600 and more (pasted rich text). */
const bold = (v: string) => (/^(bold(er)?|[6-9]\d\d)$/.test(v.trim()) ? null : false);
const style = (prop: string, test: RegExp) => ({ style: prop, getAttrs: (v: string) => (test.test(v) ? null : false) });

const linkAttrs = (a: HTMLElement, from: string) => checkedMarkAttrs("link", { href: a.getAttribute(from), title: a.getAttribute("title") || null });

const renderMarks: Record<string, Pick<MarkSpec, "toDOM" | "parseDOM">> = {
  // `data-href`: links do not navigate inside the editor; the clipboard writes `href` from it.
  link: {
    toDOM: (m) => ["a", { "data-href": m.attrs.href, title: m.attrs.title }],
    parseDOM: [
      { tag: "a[data-href]", priority: 60, getAttrs: (d) => linkAttrs(d as HTMLElement, "data-href") },
      { tag: "a[href]", getAttrs: (d) => linkAttrs(d as HTMLElement, "href") },
    ],
  },
  html_span: { toDOM: (m) => ["span", { class: `md-html-span md-tag-${String(m.attrs.tag).replace(/[^a-z0-9]/gi, "")}` }] },
  underline: { toDOM: () => ["u"], parseDOM: [{ tag: "u" }, { tag: "ins" }, style("text-decoration", /underline/), style("text-decoration-line", /underline/)] },
  sub: { toDOM: () => ["sub"], parseDOM: [{ tag: "sub" }, style("vertical-align", /^sub$/)] },
  sup: { toDOM: () => ["sup"], parseDOM: [{ tag: "sup" }, style("vertical-align", /^super$/)] },
  strong: { toDOM: () => ["strong"], parseDOM: [{ tag: "strong" }, { tag: "b", getAttrs: (d) => ((d as HTMLElement).style.fontWeight === "normal" ? false : null) }, { style: "font-weight", getAttrs: (v) => bold(v as string) }] },
  em: { toDOM: () => ["em"], parseDOM: [{ tag: "em" }, { tag: "i" }, style("font-style", /italic|oblique/)] },
  strike: { toDOM: () => ["del"], parseDOM: [{ tag: "del" }, { tag: "s" }, { tag: "strike" }, style("text-decoration", /line-through/), style("text-decoration-line", /line-through/)] },
  code: { toDOM: () => ["code", noSpell], parseDOM: [{ tag: "code" }, { tag: "tt" }, { tag: "samp" }] },
};
for (const [name, spec] of Object.entries(renderMarks)) Object.assign(marks[name], spec);

export const schema = new Schema({ nodes, marks });

/** Blocks whose content is edited as source text (contract B18). */
export const SOURCE_BLOCKS = ["code_block", "math_block", "diagram", "html_block", "front_matter", "link_defs", "raw_block"];
