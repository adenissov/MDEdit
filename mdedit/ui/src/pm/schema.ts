// ProseMirror schema (ARCHITECTURE §6.2).
//
// Every block carries a `sid` hint naming its source slice (§3.4). Attributes that only record how
// something was written (delimiters, fence characters, list markers, heading style, link form) are
// style hints: they take part in `Node.eq`, so an untouched node stays pristine, and the Rust
// serializer reads them when it has to rewrite a block. Which attributes carry meaning is listed
// once, in `mdedit-core/src/guard/normalize.rs`.

import { Schema } from "prosemirror-model";
import type { NodeSpec, MarkSpec } from "prosemirror-model";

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

export const schema = new Schema({ nodes, marks });

/** Blocks whose content is edited as source text (contract B18). */
export const SOURCE_BLOCKS = ["code_block", "math_block", "diagram", "html_block", "front_matter", "link_defs", "raw_block"];
