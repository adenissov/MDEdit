// ProseMirror schema (ARCHITECTURE §6.2).
//
// Every block carries a `sid` hint naming its source slice (§3.4). Attributes that only record how
// something was written (delimiters, fence characters, list markers, heading style, link form) are
// style hints: they take part in `Node.eq`, so an untouched node stays pristine, and the Rust
// serializer reads them when it has to rewrite a block. Which attributes carry meaning is listed
// once, in `mdedit-core/src/guard/normalize.rs`.

import { Schema } from "prosemirror-model";
import type { DOMOutputSpec, MarkSpec, Node as PMNode, NodeSpec } from "prosemirror-model";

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
  table: { group: "block", content: "table_row+", isolating: true, attrs: { ...sid, aligns: { default: [] } } },
  table_row: { content: "(table_header | table_cell)+", attrs: sid },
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
// for now; their node views (KaTeX, Mermaid, sanitized HTML, the image protocol) come with
// milestone 7. Nothing here takes part in `Node.eq` or the JSON, so the model is the same with or
// without a DOM. No `href` and no `src` is written: links do not navigate and images load nothing
// until the policies of §9 exist.

type Out = DOMOutputSpec;
const noSpell = { spellcheck: "false" };
/** The title shown on an alert ("Note", "Tip" …); the window sets it from its strings file (TC-7). */
let alertTitle = (kind: string): string => kind[0].toUpperCase() + kind.slice(1);
export function setAlertTitles(f: (kind: string) => string): void {
  alertTitle = f;
}

const source = (cls: string, text: (n: PMNode) => string) => (n: PMNode): Out => ["pre", { class: `md-source ${cls}`, ...noSpell, contenteditable: "false" }, text(n)];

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
      return ["div", { class: `markdown-alert markdown-alert-${kind}` }, ["p", { class: "markdown-alert-title", contenteditable: "false" }, alertTitle(kind)], ["div", 0]];
    },
  },
  bullet_list: { toDOM: () => ["ul", 0], parseDOM: [{ tag: "ul" }] },
  ordered_list: { toDOM: (n) => ["ol", n.attrs.start === 1 ? {} : { start: n.attrs.start }, 0], parseDOM: [{ tag: "ol" }] },
  list_item: {
    toDOM: (n) =>
      n.attrs.checked === null
        ? ["li", 0]
        : ["li", { class: "task-list-item" }, ["input", { type: "checkbox", class: "task-list-item-checkbox", contenteditable: "false", disabled: "", ...(n.attrs.checked ? { checked: "" } : {}) }], ["div", { class: "md-task-body" }, 0]],
    parseDOM: [{ tag: "li" }],
  },
  code_block: { toDOM: () => ["pre", noSpell, ["code", 0]], parseDOM: [{ tag: "pre", preserveWhitespace: "full" }] },
  math_block: { toDOM: source("md-math", (n) => `$$\n${n.attrs.tex}\n$$`) },
  diagram: { toDOM: source("md-diagram", (n) => n.attrs.src) },
  html_block: { toDOM: source("md-html", (n) => n.attrs.src) },
  front_matter: { toDOM: source("md-front-matter", (n) => `---\n${n.attrs.src}\n${n.attrs.close}`) },
  link_defs: { toDOM: source("md-link-defs", (n) => n.attrs.src) },
  raw_block: { toDOM: source("md-raw", (n) => n.attrs.src) },
  horizontal_rule: { toDOM: () => ["div", { class: "md-hr", contenteditable: "false" }, ["hr"]], parseDOM: [{ tag: "hr" }] },
  footnote_def: { toDOM: (n) => ["div", { class: "md-footnote" }, ["span", { class: "md-footnote-label", contenteditable: "false" }, `[^${n.attrs.label}]`], ["div", 0]] },
  table: { toDOM: () => ["table", ["tbody", 0]], parseDOM: [{ tag: "table" }] },
  table_row: { toDOM: () => ["tr", 0], parseDOM: [{ tag: "tr" }] },
  table_header: { toDOM: () => ["th", 0], parseDOM: [{ tag: "th" }] },
  table_cell: { toDOM: () => ["td", 0], parseDOM: [{ tag: "td" }] },
  softbreak: { toDOM: () => ["span", { class: "md-softbreak" }, " "] },
  hard_break: { toDOM: () => ["br"], parseDOM: [{ tag: "br" }] },
  image: { toDOM: (n) => ["span", { class: "md-image", title: n.attrs.src, contenteditable: "false" }, n.attrs.alt || n.attrs.src] },
  math_inline: { toDOM: (n) => ["code", { class: "md-math-inline", ...noSpell, contenteditable: "false" }, `$${n.attrs.tex}$`] },
  footnote_ref: { toDOM: (n) => ["sup", { class: "md-footnote-ref", contenteditable: "false" }, `[${n.attrs.label}]`] },
  html_inline: { toDOM: (n) => ["code", { class: "md-html-inline", ...noSpell, contenteditable: "false" }, n.attrs.src] },
};
for (const [name, spec] of Object.entries(render)) Object.assign(nodes[name], spec);

const renderMarks: Record<string, Pick<MarkSpec, "toDOM" | "parseDOM">> = {
  link: { toDOM: (m) => ["a", { "data-href": m.attrs.href, title: m.attrs.title }], parseDOM: [{ tag: "a[href]", getAttrs: (d) => ({ href: (d as HTMLElement).getAttribute("href") }) }] },
  html_span: { toDOM: (m) => ["span", { class: `md-html-span md-tag-${String(m.attrs.tag).replace(/[^a-z0-9]/gi, "")}` }] },
  underline: { toDOM: () => ["u"], parseDOM: [{ tag: "u" }, { tag: "ins" }] },
  sub: { toDOM: () => ["sub"], parseDOM: [{ tag: "sub" }] },
  sup: { toDOM: () => ["sup"], parseDOM: [{ tag: "sup" }] },
  strong: { toDOM: () => ["strong"], parseDOM: [{ tag: "strong" }, { tag: "b" }] },
  em: { toDOM: () => ["em"], parseDOM: [{ tag: "em" }, { tag: "i" }] },
  strike: { toDOM: () => ["del"], parseDOM: [{ tag: "del" }, { tag: "s" }] },
  code: { toDOM: () => ["code", noSpell], parseDOM: [{ tag: "code" }] },
};
for (const [name, spec] of Object.entries(renderMarks)) Object.assign(marks[name], spec);

export const schema = new Schema({ nodes, marks });

/** Blocks whose content is edited as source text (contract B18). */
export const SOURCE_BLOCKS = ["code_block", "math_block", "diagram", "html_block", "front_matter", "link_defs", "raw_block"];
