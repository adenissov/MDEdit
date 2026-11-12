//! Parser: source text to generation (§4.1). pulldown-cmark does the Markdown; this module adds
//! the front-matter cut, the conversion to the editor's tree, exact extents and the tiling check.

pub mod autolink;
pub mod events;
pub mod extents;
pub mod frontmatter;
pub mod html_pair;
pub mod inline;
pub mod tree;

use crate::arena::{Generation, StyleProfile};
use crate::model::doc::DocNode;
use crate::text::eol::EolStats;
use crate::RefDefTable;
use std::sync::Arc;
use tree::{Conv, PBlock};

pub struct Converted {
    /// Top-level blocks with their extents.
    pub blocks: Vec<PBlock>,
    pub defs: RefDefTable,
    pub style: StyleProfile,
}

/// Converts a text into blocks. `whole_document` applies the front-matter rule (B14); a region of
/// a document is converted without it. `want_maps` also builds the inline source maps.
pub fn convert(text: &str, whole_document: bool, want_maps: bool) -> Converted {
    let fm = if whole_document { frontmatter::detect(text) } else { None };
    let base = fm.as_ref().map_or(0, |f| f.next);
    let parsed = events::parse(&text[base..], base);
    let mut conv = Conv::new(text, &parsed.events, want_maps);
    let mut blocks = conv.blocks();
    if let Some(f) = fm {
        let node = DocNode::new("front_matter").with("src", f.src).with("close", f.close);
        blocks.insert(0, PBlock { node, range: 0..f.end, ..Default::default() });
    }
    extents::set_extents(text, &mut blocks);
    Converted { blocks, defs: parsed.defs, style: conv.stats.profile() }
}

/// Parses a whole document into a generation with the given id.
pub fn parse_generation(id: u32, text: Arc<str>) -> Generation {
    let converted = convert(&text, true, false);
    let built = extents::build(&text, id, converted.blocks);
    let mut footnotes = Vec::new();
    collect_footnotes(&built.doc, &mut footnotes);
    Generation {
        id,
        eol: EolStats::of(&text),
        entries: built.entries,
        doc: built.doc,
        defs: converted.defs,
        footnotes,
        style: converted.style,
        tail: built.tail,
        text,
    }
}

pub fn collect_footnotes(node: &DocNode, out: &mut Vec<String>) {
    if node.ty == "footnote_def" {
        out.push(node.str("label").to_string());
    }
    node.content.iter().for_each(|c| collect_footnotes(c, out));
}
