// Minimal prototype schema: the block and mark set of ARCHITECTURE §6.2 that matters for F-10
// (paragraphs, headings, quotes, lists, task items, code blocks, tables with inline* cells, rules,
// soft/hard breaks, images, five marks). Every block carries a `sid` like the real schema.
import { Schema, type NodeSpec } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";

const sid = { sid: { default: 0 } };

const tables = tableNodes({ tableGroup: "block", cellContent: "inline*", cellAttributes: {} });
(tables.table as NodeSpec).attrs = { ...sid };

export const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "inline*", group: "block", attrs: sid, parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] },
    heading: {
      content: "inline*", group: "block", defining: true,
      attrs: { level: { default: 1 }, ...sid },
      parseDOM: [1, 2, 3, 4, 5, 6].map((l) => ({ tag: "h" + l, attrs: { level: l } })),
      toDOM: (n) => ["h" + n.attrs.level, 0],
    },
    blockquote: { content: "block+", group: "block", defining: true, attrs: sid, parseDOM: [{ tag: "blockquote" }], toDOM: () => ["blockquote", 0] },
    code_block: {
      content: "text*", marks: "", group: "block", code: true, defining: true,
      attrs: { info: { default: "" }, ...sid },
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: () => ["pre", { spellcheck: "false" }, ["code", 0]],
    },
    horizontal_rule: { group: "block", attrs: sid, parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] },
    bullet_list: { content: "list_item+", group: "block", attrs: sid, parseDOM: [{ tag: "ul" }], toDOM: () => ["ul", 0] },
    ordered_list: {
      content: "list_item+", group: "block", attrs: { order: { default: 1 }, ...sid },
      parseDOM: [{ tag: "ol" }],
      toDOM: (n) => ["ol", n.attrs.order === 1 ? {} : { start: n.attrs.order }, 0],
    },
    list_item: {
      content: "paragraph block*", defining: true, attrs: { checked: { default: null }, ...sid },
      parseDOM: [{ tag: "li" }],
      toDOM: (n) => n.attrs.checked === null ? ["li", 0] : ["li", { class: "task", "data-checked": String(n.attrs.checked) }, 0],
    },
    ...tables,
    text: { group: "inline" },
    softbreak: { inline: true, group: "inline", selectable: false, leafText: () => " ", toDOM: () => ["span", { class: "sb" }, " "] },
    hard_break: { inline: true, group: "inline", selectable: false, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
    image: {
      inline: true, group: "inline", draggable: false,
      attrs: { src: { default: "" }, alt: { default: "" }, title: { default: "" } },
      parseDOM: [{ tag: "img[src]", getAttrs: (d) => ({ src: (d as HTMLElement).getAttribute("src"), alt: (d as HTMLElement).getAttribute("alt") }) }],
      toDOM: (n) => ["img", { src: n.attrs.src, alt: n.attrs.alt }],
    },
  },
  marks: {
    strong: { parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
    em: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
    strike: { parseDOM: [{ tag: "del" }, { tag: "s" }], toDOM: () => ["del", 0] },
    code: { excludes: "_", parseDOM: [{ tag: "code" }], toDOM: () => ["code", { spellcheck: "false" }, 0] },
    link: {
      inclusive: false,
      attrs: { href: {}, title: { default: "" } },
      parseDOM: [{ tag: "a[href]", getAttrs: (d) => ({ href: (d as HTMLElement).getAttribute("href") }) }],
      toDOM: (m) => ["a", { href: m.attrs.href, title: m.attrs.title || null }, 0],
    },
  },
});
