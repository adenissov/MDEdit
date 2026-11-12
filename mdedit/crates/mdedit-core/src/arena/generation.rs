//! Generation and slice entries (§3.2): one immutable parse of a source text.

use super::style::Style;
use crate::model::Node;
use std::collections::HashMap;
use std::sync::Arc;

/// `sid = (gen << 22) | index` (§3.2).
pub const SID_BITS: u64 = 22;

pub fn sid_of(gen_id: u32, index: usize) -> u64 {
    ((gen_id as u64) << SID_BITS) | index as u64
}
pub fn split_sid(sid: u64) -> (u32, usize) {
    ((sid >> SID_BITS) as u32, (sid & ((1 << SID_BITS) - 1)) as usize)
}

/// Source style of one block, read by the parser; Tier B uses it to write a
/// changed block the way it was written (§4.5 "hints").
#[derive(Clone, Debug, Default)]
pub struct Hint {
    /// List item: the marker as written (`-`, `2.`, `10)`).
    pub marker: Option<String>,
    /// List item: columns from the marker to the content.
    pub content_col: usize,
    /// List item: byte range of the task box `[ ]`.
    pub task: Option<(usize, usize)>,
    /// List: all items numbered alike (all-ones).
    pub ones: bool,
    /// Heading: Setext underline as written; ATX closing run (`##`).
    pub underline: Option<String>,
    pub closing: Option<String>,
    /// Code, math and diagram fences: opening and closing line as written
    /// (without container prefix); `fence` is the fence run, None for indented code.
    pub fence: Option<String>,
    pub open_line: Option<String>,
    pub close_line: Option<String>,
    /// Alert: byte range of the `[!TYPE]` token.
    pub alert_tag: Option<(usize, usize)>,
    /// Table: outer pipes, padding, aligned, column widths, delimiter row.
    pub table: Option<TableStyle>,
    /// Thematic break text; front matter closing delimiter.
    pub raw: Option<String>,
    /// Table row: byte ranges of the cell contents written in the source.
    pub cells: Vec<(usize, usize)>,
}

#[derive(Clone, Debug, Default)]
pub struct TableStyle {
    pub pipes: bool,
    pub padded: bool,
    pub aligned: bool,
    pub widths: Vec<usize>,
    pub delim_row: String,
    pub delim_at: usize,
    /// Byte ranges of the delimiter cells (`:--`), for a changed alignment.
    pub delim_cells: Vec<(usize, usize)>,
}

#[derive(Clone, Debug)]
pub struct Entry {
    pub kind: String,
    pub parent: Option<usize>,
    pub prev: Option<usize>,
    /// Lead: `lead_start..start` (separator and first-line prefix, §4.2).
    pub lead_start: usize,
    /// Body: first byte to the end of the last line, without its ending.
    pub start: usize,
    pub end: usize,
    pub first: bool,
    /// Child indexes from the root to this node in `Generation::doc`.
    pub path: Vec<usize>,
    pub hint: Hint,
}

/// Normalized label -> (href, title) of the link reference definitions.
pub type Defs = HashMap<String, (String, String)>;

pub struct Generation {
    pub id: u32,
    pub text: Arc<str>,
    pub doc: Node,
    pub entries: Vec<Entry>,
    pub defs: Defs,
    pub style: Style,
}

impl Generation {
    pub fn node(&self, idx: usize) -> &Node {
        let mut n = &self.doc;
        for &i in &self.entries[idx].path {
            n = &n.content[i];
        }
        n
    }
    pub fn lead(&self, idx: usize) -> &str {
        let e = &self.entries[idx];
        &self.text[e.lead_start..e.start]
    }
    pub fn body(&self, idx: usize) -> &str {
        let e = &self.entries[idx];
        &self.text[e.start..e.end]
    }
    /// The bytes after the last top-level block (final line ending and trailing blank lines).
    pub fn tail(&self) -> &str {
        &self.text[self.entries[0].end..]
    }
}

/// All generations of a session, addressed by `sid` (§3.2). Old generations stay
/// so that undo can bring back nodes whose source is still known.
#[derive(Default)]
pub struct Arena {
    gens: HashMap<u32, Arc<Generation>>,
    next: u32,
}

impl Arena {
    pub fn next_id(&mut self) -> u32 {
        self.next += 1;
        self.next
    }
    pub fn add(&mut self, g: Generation) -> Arc<Generation> {
        let g = Arc::new(g);
        self.gens.insert(g.id, g.clone());
        g
    }
    pub fn get(&self, id: u32) -> Option<&Arc<Generation>> {
        self.gens.get(&id)
    }
    /// The generation and entry index of a sid, if known.
    pub fn entry(&self, sid: u64) -> Option<(&Arc<Generation>, usize)> {
        let (g, i) = split_sid(sid);
        let gen_ = self.gens.get(&g)?;
        (i < gen_.entries.len()).then_some((gen_, i))
    }
}

/// CommonMark label normalization: case fold and collapse whitespace.
pub fn norm_label(l: &str) -> String {
    l.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}
