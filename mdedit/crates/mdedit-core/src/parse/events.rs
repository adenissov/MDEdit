//! pulldown-cmark options and the offset iterator (ARCHITECTURE §4.1).

use crate::arena::Span;
use crate::RefDefTable;
use pulldown_cmark::{Event, Options, Parser};

/// The parser options of §4.1. YAML metadata blocks stay off: front matter is cut by `frontmatter.rs`.
pub fn options() -> Options {
    Options::ENABLE_TABLES
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_MATH
        | Options::ENABLE_GFM
}

/// The events of one parse, with byte ranges shifted by `base`, and the reference definitions.
pub struct Events<'a> {
    pub events: Vec<(Event<'a>, Span)>,
    pub defs: RefDefTable,
    /// Source spans of the reference definitions (first definition of each label only).
    pub def_spans: Vec<Span>,
}

/// Parses `text` (the document after its front matter, which is `base` bytes long).
pub fn parse(text: &str, base: usize) -> Events<'_> {
    let parser = Parser::new_ext(text, options());
    let mut defs = RefDefTable::new();
    let mut def_spans = Vec::new();
    for (label, def) in parser.reference_definitions().iter() {
        let title = def.title.as_ref().map(|t| t.to_string()).unwrap_or_default();
        defs.insert(normalize_label(label), (def.dest.to_string(), title));
        def_spans.push(def.span.start + base..def.span.end + base);
    }
    def_spans.sort_by_key(|s| s.start);
    let events = parser.into_offset_iter().map(|(e, r)| (e, r.start + base..r.end + base)).collect();
    Events { events, defs, def_spans }
}

/// Reference labels match case-insensitively with whitespace collapsed (CommonMark).
pub fn normalize_label(label: &str) -> String {
    label.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Developer dump: one line per event with its range and source slice.
pub fn dump(text: &str) -> String {
    let mut out = String::new();
    let parsed = parse(text, 0);
    for (ev, r) in &parsed.events {
        out.push_str(&format!("{:?} {}..{} {:?}\n", ev, r.start, r.end, &text[r.clone()]));
    }
    for s in &parsed.def_spans {
        out.push_str(&format!("def {}..{} {:?}\n", s.start, s.end, &text[s.clone()]));
    }
    out
}
