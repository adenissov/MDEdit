//! Tier A — splice (§4.5): only the changed characters are replaced in a block's source.
//!
//! Text blocks: the old and new inline content are compared unit by unit (a character or an inline
//! leaf, each with its mark set). Every difference must be *plain* — text with one and the same mark
//! set, or one inline leaf replaced by a leaf of the same kind — and must not empty a marked span.
//! Source blocks are compared line by line.

use crate::arena::maps::{InlineMap, Unit, UnitKind};
use crate::arena::{Frame, Span};
use crate::emit::escape::Pieces;
use crate::emit::regen_inline;
use crate::guard::normalize::{leaf_key, marks_key, resolve_links, Current};
use crate::model::doc::DocNode;
use crate::parse::extents::is_trivia;
use crate::text::eol::{lines, Line};
use similar::{capture_diff_slices, Algorithm, DiffTag};
use std::collections::HashMap;
use std::ops::Range;

/// One replacement in the source.
pub struct Hunk {
    pub src: Span,
    pub text: String,
    /// The text is literal document text (it may need escapes); false for code and inline leaves.
    pub literal: bool,
}

/// Changed ranges between two sequences: (old range, new range) pairs, in order.
fn changed_ranges(old: &[u32], new: &[u32]) -> Vec<(Range<usize>, Range<usize>)> {
    let prefix = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let suffix = old[prefix..].iter().rev().zip(new[prefix..].iter().rev()).take_while(|(a, b)| a == b).count();
    let (o, n) = (&old[prefix..old.len() - suffix], &new[prefix..new.len() - suffix]);
    if o.is_empty() && n.is_empty() {
        return Vec::new();
    }
    // Very large differences are taken as one replacement instead of being aligned.
    if o.is_empty() || n.is_empty() || o.len().saturating_mul(n.len()) > 16_000_000 {
        return vec![(prefix..prefix + o.len(), prefix..prefix + n.len())];
    }
    capture_diff_slices(Algorithm::Myers, o, n)
        .iter()
        .map(|op| op.as_tag_tuple())
        .filter(|(tag, _, _)| *tag != DiffTag::Equal)
        .map(|(_, a, b)| (a.start + prefix..a.end + prefix, b.start + prefix..b.end + prefix))
        .collect()
}

/// The hunks that turn the source of a text block (units `old`) into `new_nodes`, or `None` when a
/// difference is not plain (§4.5 steps 3–5). `in_code`-marked text is inserted as it is.
pub fn inline_hunks(map: &InlineMap, new_nodes: &[DocNode], cur: &Current) -> Option<Vec<Hunk>> {
    if !map.exact {
        return None;
    }
    let mut marksets = map.marksets.clone();
    let mut markset = |key: String| -> u32 {
        marksets.iter().position(|k| *k == key).unwrap_or_else(|| {
            marksets.push(key);
            marksets.len() - 1
        }) as u32
    };
    // The new side, with links resolved by label as the parser resolves them (§4.5 step 1).
    let resolved = prep_links(new_nodes, cur);
    let mut new: Vec<(UnitKind, u32, Option<&DocNode>)> = Vec::new();
    for n in &resolved {
        let marks = markset(marks_key(&n.marks));
        if n.is_text() {
            new.extend(n.txt().chars().map(|c| (UnitKind::Char(c), marks, None)));
        } else {
            new.push((UnitKind::Leaf(leaf_key(n)), marks, Some(n)));
        }
    }
    let old: &[Unit] = &map.units;
    let mut ids: HashMap<(UnitKind, u32), u32> = HashMap::new();
    let mut id = |kind: &UnitKind, marks: u32| {
        let next = ids.len() as u32;
        *ids.entry((kind.clone(), marks)).or_insert(next)
    };
    let old_ids: Vec<u32> = old.iter().map(|u| id(&u.kind, u.marks)).collect();
    let new_ids: Vec<u32> = new.iter().map(|u| id(&u.0, u.1)).collect();
    let is_char = |k: &UnitKind| matches!(k, UnitKind::Char(_));
    let mut hunks = Vec::new();
    for (o, n) in changed_ranges(&old_ids, &new_ids) {
        let (removed, inserted) = (&old[o.clone()], &new[n.clone()]);
        // A grouped unit (an entity, an escaped pipe in code) can only go as a whole.
        let splits_group = |at: usize| at > 0 && at < old.len() && old[at].grouped && old[at - 1].src == old[at].src;
        if splits_group(o.start) || splits_group(o.end) {
            return None;
        }
        // One leaf replaced by a leaf of the same kind (an image or formula whose attributes changed).
        if let ([r], [(UnitKind::Leaf(_), marks, Some(node))]) = (removed, inserted) {
            let same_kind = matches!(&r.kind, UnitKind::Leaf(k) if k.split('{').next() == Some(node.ty.as_str()));
            let text = regen_inline::atom_text(node)?;
            if !same_kind || r.marks != *marks {
                return None;
            }
            hunks.push(Hunk { src: r.src.clone(), text, literal: false });
            continue;
        }
        let marks = removed.first().map(|u| u.marks).or(inserted.first().map(|u| u.1))?;
        if !removed.iter().all(|u| is_char(&u.kind) && u.marks == marks) || !inserted.iter().all(|u| is_char(&u.0) && u.1 == marks) {
            return None;
        }
        let key = &marksets[marks as usize];
        let before = o.start.checked_sub(1).map(|i| &old[i]).filter(|u| u.marks == marks && is_char(&u.kind));
        let after = old.get(o.end).filter(|u| u.marks == marks && is_char(&u.kind));
        let src = match (removed.first(), removed.last()) {
            (Some(first), Some(last)) => {
                // No marked span may become empty: its delimiters would stay behind.
                if inserted.is_empty() && !key.is_empty() && before.is_none() && after.is_none() {
                    return None;
                }
                first.src.start..last.src.end
            }
            _ => match (before, after) {
                (Some(b), _) => b.src.end..b.src.end,
                (None, Some(a)) => a.src.start..a.src.start,
                (None, None) => return None,
            },
        };
        let text: String = inserted.iter().filter_map(|u| if let UnitKind::Char(c) = u.0 { Some(c) } else { None }).collect();
        hunks.push(Hunk { src, text, literal: !key.contains("code(") });
    }
    hunks.sort_by_key(|h| h.src.start);
    hunks.windows(2).all(|w| w[0].src.end <= w[1].src.start).then_some(hunks)
}

/// Links whose label resolves in the current definitions are compared by the definition's target.
fn prep_links(nodes: &[DocNode], cur: &Current) -> Vec<DocNode> {
    let mut nodes = nodes.to_vec();
    nodes.iter_mut().for_each(|n| resolve_links(n, cur));
    nodes
}

/// The block's source `region[body]` with the hunks applied, as pieces. In a table, `|` in inserted
/// text is escaped and a backslash never comes to stand directly before a cell's closing pipe (B13).
pub fn apply_hunks(region: &str, body: Span, hunks: &[Hunk], in_table: bool) -> Pieces {
    let mut p = Pieces::default();
    let mut pos = body.start;
    for h in hunks {
        p.raw(&region[pos..h.src.start]);
        if h.literal {
            for c in h.text.chars() {
                if c == '|' && in_table {
                    p.pre.insert(p.s.len());
                }
                p.lit(c.encode_utf8(&mut [0; 4]));
            }
        } else {
            p.raw(&if in_table { h.text.replace('|', "\\|") } else { h.text.clone() });
        }
        if in_table && p.s.ends_with('\\') && region[h.src.end..].starts_with('|') {
            p.raw(" ");
        }
        pos = h.src.end;
    }
    p.raw(&region[pos..body.end]);
    p
}

/// How the lines of a source block lie in its body.
pub struct SourceLines {
    /// All lines of the body.
    pub lines: Vec<Line>,
    /// Indexes (into `lines`) of the content lines.
    pub content: Range<usize>,
}

/// Maps the content lines of a source block: every content line of the body must end with the
/// corresponding line of `source` after nothing but container prefixes and indentation (the
/// run-time self-check of §4.1). `None` when the block's lines cannot be told apart this way.
pub fn source_lines(body: &str, ty: &str, frame: &Frame, source: &str) -> Option<SourceLines> {
    let all = lines(body);
    let content = match (ty, frame) {
        ("front_matter", _) => 1..all.len().checked_sub(1)?,
        (_, Frame::Fence { close, .. }) => 1..all.len() - close.is_some() as usize,
        ("math_block", _) => return None,
        _ => 0..all.len(),
    };
    if content.start > content.end {
        return None;
    }
    // An empty source is a block without content lines.
    let expected: Vec<&str> = if source.is_empty() { Vec::new() } else { source.split('\n').collect() };
    let fits = expected.len() == content.len()
        && content.clone().zip(&expected).all(|(i, want)| {
            let line = &body[all[i].start..all[i].end];
            line.ends_with(want) && is_trivia(&line[..line.len() - want.len()])
        });
    fits.then_some(SourceLines { lines: all, content })
}

/// One line of a spliced source block.
pub enum OutLine {
    /// An original line, with its prefix, by index.
    Kept(usize),
    /// A new or changed line: prefix and content.
    New(String),
}

/// Line-wise splice of a source block's content (§4.5): unchanged lines keep their bytes; a changed
/// or new line gets the prefix of the line it replaces (or of its neighbour).
pub fn splice_lines(body: &str, map: &SourceLines, old: &str, new: &str, fallback_prefix: &str) -> Vec<OutLine> {
    let split = |s: &'_ str| -> Vec<String> { if s.is_empty() { Vec::new() } else { s.split('\n').map(str::to_string).collect() } };
    let (a, b) = (split(old), split(new));
    let prefix_of = |k: usize| -> Option<&str> {
        let i = map.content.start + k;
        (k < a.len()).then(|| &body[map.lines[i].start..map.lines[i].end - a[k].len()])
    };
    let mut out = Vec::new();
    for op in capture_diff_slices(Algorithm::Myers, &a, &b) {
        let (tag, o, n) = op.as_tag_tuple();
        match tag {
            DiffTag::Equal => out.extend(o.map(|k| OutLine::Kept(map.content.start + k))),
            DiffTag::Delete => {}
            DiffTag::Insert | DiffTag::Replace => {
                for (j, line) in b[n].iter().enumerate() {
                    let near = prefix_of(o.start + j).or_else(|| prefix_of(o.start)).or_else(|| o.start.checked_sub(1).and_then(prefix_of));
                    let prefix = near.unwrap_or(fallback_prefix);
                    out.push(OutLine::New(if line.is_empty() { prefix.trim_end().to_string() } else { format!("{prefix}{line}") }));
                }
            }
        }
    }
    out
}
