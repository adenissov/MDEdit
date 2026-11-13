// ProseMirror schema (ARCHITECTURE §6.2). Blocks carry `sid`, a hint that names the
// source slice the block was parsed from (§3.2); marks and inline atoms carry the
// style hints the Rust parser read from the source (delimiters, link form, ...).
// The Rust core (crates/mdedit-core/src/parse/tree.rs) produces exactly these types.
import { Schema, type NodeSpec, type MarkSpec } from "prosemirror-model";

export type { Node as PMNode } from "prosemirror-model";

const sid = { sid: { default: null } };
const src = { ...sid, src: { default: "" } };

const nodes: Record<string, NodeSpec> = {
  // alerts exist at the top level only (contract B15)
  doc: { content: "(block | top)+", attrs: { ...sid, eol: { default: null } } },
  paragraph: { group: "block", content: "inline*", attrs: sid },
  heading: { group: "block", content: "inline*", attrs: { ...sid, level: { default: 1 } }, defining: true },
  blockquote: { group: "block", content: "block+", attrs: sid, defining: true },
  alert: { group: "top", content: "block+", attrs: { ...sid, kind: { default: "note" } }, defining: true },
  bullet_list: { group: "block", content: "list_item+", attrs: { ...sid, tight: { default: true } } },
  ordered_list: { group: "block", content: "list_item+", attrs: { ...sid, start: { default: 1 }, tight: { default: true } } },
  list_item: { content: "block+", attrs: { ...sid, checked: { default: null } }, defining: true },
  code_block: { group: "block", content: "text*", marks: "", code: true, defining: true, attrs: { ...sid, info: { default: "" } } },
  math_block: { group: "block", atom: true, attrs: { ...sid, tex: { default: "" }, form: { default: "dollars" } } },
  diagram: { group: "block", atom: true, attrs: src },
  html_block: { group: "block", atom: true, attrs: src },
  horizontal_rule: { group: "block", atom: true, attrs: sid },
  table: { group: "block", content: "table_row+", attrs: { ...sid, aligns: { default: [] } } },
  table_row: { content: "table_cell+", attrs: sid },
  table_cell: { content: "inline*" },
  front_matter: { group: "block", atom: true, attrs: src },
  link_defs: { group: "block", atom: true, attrs: src },
  footnote_def: { group: "block", content: "block+", attrs: { ...sid, label: { default: "" } } },
  raw_block: { group: "block", atom: true, attrs: src },
  text: { group: "inline" },
  softbreak: { group: "inline", inline: true, leafText: () => " " },
  hard_break: { group: "inline", inline: true, attrs: { style: { default: null }, raw: { default: null } }, leafText: () => "\n" },
  image: {
    group: "inline",
    inline: true,
    attrs: { src: { default: "" }, alt: { default: "" }, title: { default: null }, width: { default: null }, form: { default: null }, label: { default: null }, raw: { default: null } },
  },
  math_inline: { group: "inline", inline: true, attrs: { tex: { default: "" }, display: { default: false }, form: { default: "dollar" } } },
  footnote_ref: { group: "inline", inline: true, attrs: { label: { default: "" } } },
  html_inline: { group: "inline", inline: true, attrs: { src: { default: "" } } },
};

// Order matters: it is the mark order of the Rust model (model/doc.rs MARK_ORDER).
const marks: Record<string, MarkSpec> = {
  link: { attrs: { href: { default: "" }, title: { default: null }, form: { default: null }, label: { default: null } }, inclusive: false },
  em: { attrs: { delim: { default: null } } },
  strong: { attrs: { delim: { default: null } } },
  strike: { attrs: { tildes: { default: null } } },
  underline: { attrs: { tag: { default: null } } },
  sub: {},
  sup: {},
  code: { attrs: { ticks: { default: null } } },
};

export const schema = new Schema({ nodes, marks });

/** Blocks whose content is source text, edited as source (contract B18). */
export const SOURCE_KINDS: Record<string, string> = {
  code: "code_block",
  math: "math_block",
  diagram: "diagram",
  html: "html_block",
  front_matter: "front_matter",
  link_definitions: "link_defs",
};
