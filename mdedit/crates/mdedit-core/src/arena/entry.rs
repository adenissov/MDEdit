//! One entry per block: where its bytes are in the generation's text (§3.2, §4.2).

use std::ops::Range;

/// Byte range in a generation's text.
pub type Span = Range<usize>;

/// Tiling identity (§4.2): for every container,
/// body = gap(c1) + line_prefix(c1) + body(c1) + gap(c2) + line_prefix(c2) + body(c2) + …
#[derive(Clone, Debug)]
pub struct SliceEntry {
    /// Node type as parsed.
    pub ty: String,
    /// Entry index of the original parent block (`None` for the document root).
    pub parent: Option<usize>,
    /// Original previous sibling.
    pub prev: Option<usize>,
    pub children: Vec<usize>,
    /// Lead, part 1: from the previous sibling's end (or the parent's body start) to the start of the
    /// line on which this block begins.
    pub gap: Span,
    /// Lead, part 2: bytes on that line before the block's first byte (container prefixes, own
    /// indentation, or the parent's opening marker).
    pub line_prefix: Span,
    /// Own bytes: first byte .. end of last line, final line ending excluded.
    pub body: Span,
    pub is_first: bool,
    pub is_last: bool,
    pub frame: Frame,
    /// Where this block sits in `Generation::doc`.
    pub node: Vec<usize>,
    /// Entry index of the top-level block that contains this one (itself for a top-level block).
    pub top: usize,
}

impl SliceEntry {
    pub fn lead(&self) -> Span {
        self.gap.start..self.line_prefix.end
    }
}

/// What the parser recorded about a block's own syntax.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Frame {
    #[default]
    None,
    /// `own_width`: columns a continuation line of this item is indented, relative to the item's container.
    /// `content_offset`: columns from the marker to the item's content (`- a` = 2, `10. a` = 4).
    ListItem { marker: Span, task: Option<Span>, own_width: usize, content_offset: usize },
    /// The bytes of the type token, e.g. `NOTE` in `[!NOTE]`.
    Alert { tag: Span },
    Table { delim_row: Span, outer_pipes: bool, padded: bool, aligned: bool, col_widths: Vec<usize> },
    /// Cells actually present in the source row.
    TableRow { source_cells: usize },
    /// Fenced code, ```math, ```mermaid and `$$`: the fence lines (without container prefixes) and
    /// the fence's own indentation.
    Fence { open: Span, close: Option<Span>, indent: usize },
}
