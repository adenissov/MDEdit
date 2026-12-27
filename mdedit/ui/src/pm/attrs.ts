// Attributes that come from outside (BUG-012; NF-3): pasted HTML. Any page can put MDEdit's mark
// (`data-mdedit`, `data-md`) or ProseMirror's (`data-pm-slice`) on the clipboard, so the attributes
// they carry are untrusted. One value the Rust side cannot read makes every save and every recovery
// checkpoint of the document fail: the document travels as one JSON body.
//
// For each attribute of the schema, this table holds the values the parser itself produces
// (`mdedit-core/src/parse`). A value is kept if it is one of those, otherwise the attribute gets its
// default. What Rust reads:
//   - strings (`as_str`): any text without half a surrogate pair, which JSON can write (`\ud800`) and
//     serde_json refuses; one line where a line break would end the construct (a label, a fence);
//   - numbers (`as_u64`): whole and not negative; a fence or a code span repeats its character that
//     many times, so their lengths have a limit;
//   - a set of words (`form`, `kind`, …): one of them.
// An unknown attribute is not copied, so nothing nested, no RawValue key and no `__proto__` passes.
//
// This is not the schema's `validate`: that would also apply to documents that come from Rust.

/** Keeps a value, or `undefined` for the attribute's default. */
type Check = (v: unknown) => unknown;
type Checks = Record<string, Check>;

/** Half a surrogate pair becomes U+FFFD, as in every encoder: no file can hold it. The length stays. */
export function wellFormed(s: string): string {
  return /\p{Surrogate}/u.test(s) ? s.replace(/\p{Surrogate}/gu, "\ufffd") : s;
}

/** Longest fence or code-span delimiter kept as a hint (the writer makes it as long as it must be). */
const MAX_RUN = 1000;

const text: Check = (v) => (typeof v === "string" ? wellFormed(v).replace(/\r\n?/g, "\n").replace(/\0/g, "\ufffd") : undefined);
const matching = (re: RegExp): Check => (v) => {
  const s = text(v);
  return typeof s === "string" && re.test(s) ? s : undefined;
};
/** One line of text. */
const line = matching(/^[^\n]*$/);
/** What can stand between `[^` and `]`. */
const label = matching(/^(?:[^\n[\]\\]|\\[^\n]){1,999}$/);
const flag: Check = (v) => (typeof v === "boolean" ? v : undefined);
const whole = (min: number, max: number): Check => (v) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined);
const oneOf = (...set: string[]): Check => (v) => (typeof v === "string" && set.includes(v) ? v : undefined);
const listOf = (item: Check): Check => (v) => (Array.isArray(v) ? v.map((x) => item(x) ?? null) : undefined);
/** Never taken from outside: always the default. */
const never: Check = () => undefined;

const NODES: Record<string, Checks> = {
  doc: { sid: never, eol: never },
  paragraph: { sid: never },
  heading: { sid: never, level: whole(1, 6), style: oneOf("atx", "setext"), closing: flag },
  blockquote: { sid: never },
  alert: { sid: never, kind: oneOf("note", "tip", "important", "warning", "caution") },
  bullet_list: { sid: never, tight: flag, marker: oneOf("-", "*", "+") },
  ordered_list: { sid: never, start: whole(0, 999_999_999), tight: flag, delim: oneOf(".", ")") },
  list_item: { sid: never, checked: flag },
  code_block: { sid: never, info: line, fence: oneOf("```", "~~~", "indented"), fenceLen: whole(3, MAX_RUN) },
  math_block: { sid: never, tex: text, form: oneOf("dollars", "fence") },
  // Another first word would be a code block, not a diagram.
  diagram: { sid: never, src: text, info: matching(/^mermaid(?:[ \t][^\n]*)?$/) },
  html_block: { sid: never, src: text },
  table: { sid: never, aligns: listOf(oneOf("left", "center", "right")) },
  table_row: { sid: never },
  table_header: {},
  table_cell: {},
  horizontal_rule: { sid: never, raw: matching(/^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/) },
  front_matter: { sid: never, src: text, close: oneOf("---", "...") },
  link_defs: { sid: never, src: text },
  footnote_def: { sid: never, label },
  raw_block: { sid: never, src: text, kind: matching(/^[a-z_]{1,40}$/) },
  text: {},
  softbreak: {},
  hard_break: { style: oneOf("html", "spaces", "backslash") },
  image: { src: text, alt: text, title: text, width: whole(0, Number.MAX_SAFE_INTEGER), form: oneOf("md", "ref", "html"), raw: text, label: text },
  math_inline: { tex: text, display: flag, form: oneOf("dollar", "code") },
  footnote_ref: { label },
  html_inline: { src: text },
};

const MARKS: Record<string, Checks> = {
  link: { href: text, title: text, form: oneOf("inline", "full", "collapsed", "shortcut", "autolink", "bare"), label: text },
  html_span: { tag: matching(/^[a-z][a-z0-9-]*$/i), open: text },
  underline: { tag: oneOf("ins", "u") },
  sub: {},
  sup: {},
  strong: { delim: oneOf("*", "_") },
  em: { delim: oneOf("*", "_") },
  strike: { tildes: whole(1, 2) },
  code: { ticks: whole(1, MAX_RUN) },
};

/** The attributes of the table and their checks (tests: the same names as the schema's). */
export const CHECKED = { nodes: NODES, marks: MARKS };

function checked(checks: Checks | undefined, raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!checks || typeof raw !== "object" || raw === null) return out;
  for (const [name, check] of Object.entries(checks)) {
    if (!Object.hasOwn(raw, name)) continue;
    const v = check((raw as Record<string, unknown>)[name]);
    if (v !== undefined) out[name] = v;
  }
  return out;
}

/** The attributes of `raw` a node of `type` may have; the others get their default. */
export const checkedNodeAttrs = (type: string, raw: unknown): Record<string, unknown> => checked(Object.hasOwn(NODES, type) ? NODES[type] : undefined, raw);
export const checkedMarkAttrs = (type: string, raw: unknown): Record<string, unknown> => checked(Object.hasOwn(MARKS, type) ? MARKS[type] : undefined, raw);
