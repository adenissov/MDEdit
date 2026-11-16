//! Bodies, leads and frames of the converted blocks, and the slice entries (§4.2).
//!
//! The tiling identity is established here and checked on every parse: every byte of the text
//! belongs to exactly one lead, one leaf body or the tail. Source the parser did not report as a
//! block (reference definitions) becomes `link_defs` blocks; a top-level block whose inside cannot
//! be tiled is demoted to one opaque `raw_block`, so a parser defect costs rendering, never bytes.

use crate::arena::{Frame, SliceEntry, Span};
use crate::model::doc::{is_block_container, DocNode};
use crate::parse::tree::PBlock;
use crate::text::eol::{eol_len_at, line_end, line_start, lines};
use crate::Sid;
use unicode_width::UnicodeWidthStr;

/// Apart from an opening marker, a lead may contain only whitespace and `>` (§4.2).
pub fn is_trivia(s: &str) -> bool {
    s.chars().all(|c| c.is_whitespace() || c == '>')
}

/// Strips the container prefixes and indentation in front of a continuation line.
pub fn strip_prefix(line: &str) -> &str {
    line.trim_start_matches([' ', '\t', '>'])
}

/// Sets the bodies of the top-level blocks and everything below them, and adds the `link_defs`
/// blocks. Guarantees at least one block.
pub fn set_extents(text: &str, blocks: &mut Vec<PBlock>) {
    for b in blocks.iter_mut() {
        set_body(text, b, true);
    }
    cover(text, blocks, 0, text.len(), true);
    if blocks.iter().all(|b| b.node.ty == "front_matter") {
        let at = blocks.last().map_or(0, |b| b.body.end);
        blocks.push(empty_paragraph(at));
    }
}

/// Where a container's content may start: after its marker (`- `, `- [x] `, `>`, `[^1]:`, the alert
/// line). `None` when it is not known.
fn content_start(text: &str, b: &PBlock) -> Option<usize> {
    let s = b.range.start;
    match (b.node.ty.as_str(), &b.frame) {
        ("list_item", Frame::ListItem { marker, task, .. }) => Some(task.as_ref().map_or(marker.end, |t| t.end)),
        ("alert", _) => Some(line_end(text, s)),
        ("blockquote", _) if text[s..].starts_with('>') => Some(s + 1),
        ("footnote_def", _) => text[s..].find("]:").filter(|i| !text[s..s + i].contains('\n')).map(|i| s + i + 2),
        _ => None,
    }
}

fn empty_paragraph(at: usize) -> PBlock {
    PBlock { node: DocNode::new("paragraph"), range: at..at, body: at..at, ..Default::default() }
}

/// End of the last non-blank line of `start..end` (before its line ending).
fn trimmed_end(text: &str, start: usize, end: usize) -> usize {
    let kept = text[start..end].trim_end_matches([' ', '\t', '\r', '\n']).len();
    if kept == 0 { start } else { line_end(text, start + kept).min(end.max(start + kept)) }
}

fn set_body(text: &str, b: &mut PBlock, top: bool) {
    let start = if top { line_start(text, b.range.start) } else { b.range.start };
    for c in b.children.iter_mut() {
        set_body(text, c, false);
    }
    let own_end = trimmed_end(text, start, b.range.end.max(start));
    if is_block_container(&b.node.ty) {
        // Definitions may come before the first child, or be the only content (`- [x]: /u`): the
        // region starts after the container's own marker (milestone 10, fuzz).
        let first = b.children.first().map_or(own_end, |c| c.body.start);
        let first = content_start(text, b).filter(|s| *s <= first).unwrap_or(first);
        cover(text, &mut b.children, first, b.range.end, false);
        if b.children.is_empty() {
            b.children.push(empty_paragraph(own_end));
        }
    }
    let mut end = b.children.last().map_or(own_end, |c| c.body.end);
    if b.node.ty == "table" {
        b.frame = table_frame(text, b);
        if let Frame::Table { delim_row, .. } = &b.frame {
            end = end.max(delim_row.end);
        }
    }
    b.body = start..end.max(start);
}

/// Turns source between the children of a block container that no block covers (reference
/// definitions) into `link_defs` blocks. `from..to` is the region the children may occupy.
fn cover(text: &str, children: &mut Vec<PBlock>, from: usize, to: usize, top: bool) {
    let mut found: Vec<PBlock> = Vec::new();
    let mut pos = from;
    let bounds: Vec<Span> = children.iter().map(|c| c.body.clone()).chain([to..to]).collect();
    for b in bounds {
        if b.start > pos && !is_trivia(&text[pos..b.start]) {
            let base = line_start(text, pos).max(pos);
            let mut run: Option<(usize, usize)> = None;
            for l in lines(&text[base..b.start]) {
                let (ls, le) = (base + l.start, base + l.end);
                if is_trivia(&text[ls..le]) {
                    found.extend(run.take().map(|r| link_defs(text, r.0..r.1, top)));
                } else {
                    let content = if top { ls } else { le - strip_prefix(&text[ls..le]).len() };
                    run = Some((run.map_or(content, |r| r.0), le));
                }
            }
            found.extend(run.take().map(|r| link_defs(text, r.0..r.1, top)));
        }
        pos = b.end.max(pos);
    }
    if !found.is_empty() {
        children.extend(found);
        children.sort_by_key(|c| c.body.start);
    }
}

fn link_defs(text: &str, body: Span, top: bool) -> PBlock {
    let src: Vec<&str> = lines(&text[body.clone()])
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let line = &text[body.start + l.start..body.start + l.end];
            if top || i == 0 { line } else { strip_prefix(line) }
        })
        .collect();
    PBlock { node: DocNode::new("link_defs").with("src", src.join("\n")), range: body.clone(), body, ..Default::default() }
}

fn table_frame(text: &str, table: &PBlock) -> Frame {
    let Some(header) = table.children.first() else { return Frame::None };
    let after = header.body.end + eol_len_at(text, header.body.end);
    let delim_end = line_end(text, after);
    let delim_row = delim_end - strip_prefix(&text[after..delim_end]).len()..delim_end;
    let line_text = |r: &Span| text[r.clone()].trim_end();
    let cell_text = |r: &PBlock| -> Vec<&str> { r.cells.iter().map(|c| &text[c.0.clone()]).collect() };
    let outer_pipes = line_text(&header.body).starts_with('|');
    // Without outer pipes the first cell has no left padding and the last no right padding.
    let padded = table.children.iter().all(|row| {
        let cells = cell_text(row);
        let last = cells.len().saturating_sub(1);
        cells.iter().enumerate().all(|(k, c)| c.trim().is_empty() || ((c.starts_with(' ') || (!outer_pipes && k == 0)) && (c.ends_with(' ') || (!outer_pipes && k == last))))
    });
    let columns = header.cells.len();
    let width = line_text(&header.body).width();
    let aligned = outer_pipes
        && padded
        && line_text(&delim_row).width() == width
        && table.children.iter().all(|r| line_text(&r.body).width() == width && matches!(r.frame, Frame::TableRow { source_cells } if source_cells == columns));
    let col_widths = cell_text(header).iter().map(|c| c.width()).collect();
    Frame::Table { delim_row, outer_pipes, padded, aligned, col_widths }
}

pub struct Built {
    pub entries: Vec<SliceEntry>,
    pub doc: DocNode,
    pub tail: Span,
}

/// Builds the entries and the document from the top-level blocks. Top-level blocks whose inside does
/// not tile are demoted to `raw_block` first.
pub fn build(text: &str, generation: u32, mut blocks: Vec<PBlock>) -> Built {
    for b in blocks.iter_mut() {
        if !tiles(text, b) {
            let label = b.node.ty.clone();
            let src = text[b.body.clone()].replace("\r\n", "\n").replace('\r', "\n");
            *b = PBlock { node: DocNode::new("raw_block").with("src", src).with("kind", label), range: b.range.clone(), body: b.body.clone(), ..Default::default() };
        }
    }
    let root = SliceEntry {
        ty: "doc".into(),
        parent: None,
        prev: None,
        children: Vec::new(),
        gap: 0..0,
        line_prefix: 0..0,
        body: 0..text.len(),
        is_first: true,
        is_last: true,
        frame: Frame::None,
        node: Vec::new(),
        top: 0,
    };
    let mut entries = vec![root];
    let tail = blocks.last().map_or(0, |b| b.body.end)..text.len();
    let content = add_children(text, generation, blocks, 0, &mut entries);
    let doc = DocNode::new("doc").with("sid", Sid::new(generation, 0).0).with("eol", serde_json::Value::Null).with_content(content);
    Built { entries, doc, tail }
}

/// The children of a block lie in order inside its body and their leads are trivia.
fn tiles(text: &str, b: &PBlock) -> bool {
    let mut pos = b.body.start;
    for (k, c) in b.children.iter().enumerate() {
        let lead_ok = k == 0 || b.node.ty == "table" || is_trivia(&text[pos.min(c.body.start)..c.body.start]);
        if c.body.start < pos || c.body.end < c.body.start || c.body.end > b.body.end || !lead_ok || !tiles(text, c) {
            return false;
        }
        pos = c.body.end;
    }
    b.children.is_empty() || pos == b.body.end || b.node.ty == "table"
}

fn add_children(text: &str, generation: u32, blocks: Vec<PBlock>, parent: usize, entries: &mut Vec<SliceEntry>) -> Vec<DocNode> {
    let count = blocks.len();
    let mut nodes = Vec::with_capacity(count);
    let mut prev: Option<usize> = None;
    let mut pos = entries[parent].body.start;
    for (k, b) in blocks.into_iter().enumerate() {
        let index = entries.len();
        let line = line_start(text, b.body.start).max(pos);
        let mut path = entries[parent].node.clone();
        path.push(k);
        entries.push(SliceEntry {
            ty: b.node.ty.clone(),
            parent: Some(parent),
            prev,
            children: Vec::new(),
            gap: pos..line,
            line_prefix: line..b.body.start,
            body: b.body.clone(),
            is_first: k == 0,
            is_last: k + 1 == count,
            frame: b.frame,
            node: path,
            top: if parent == 0 { index } else { entries[parent].top },
        });
        entries[parent].children.push(index);
        // Beyond 2^22 blocks a block has no sid (review DC6): never one that names another generation.
        let mut node = match Sid::try_new(generation, index) {
            Some(sid) => b.node.with("sid", sid.0),
            None => b.node,
        };
        if !b.children.is_empty() {
            node.content = add_children(text, generation, b.children, index, entries);
        }
        nodes.push(node);
        pos = b.body.end;
        prev = Some(index);
    }
    nodes
}
