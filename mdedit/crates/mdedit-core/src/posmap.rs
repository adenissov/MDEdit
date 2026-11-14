//! Position maps: probes in both directions (§5.2, §7.2).
//!
//! A document position is a path of child indexes down to a block plus an offset inside it, in
//! ProseMirror units (UTF-16 code units of text, 1 per inline leaf; for a code block, the offset
//! into its text). A text position is a zero-based line and a UTF-16 column.
//!
//! Both directions work on one generation: the parse of the text the probes refer to. Text →
//! document uses the generation of `text_to_doc` (its tree is the document the webview builds);
//! document → text uses the guard's parse of the emitted text, whose tree is equal to the editor
//! document (§4.7), so the paths agree.
//!
//! Inside a text block the inline source map gives every character and inline leaf its bytes (built
//! on demand by re-parsing the top-level block, as Tier A does). A text offset on syntax snaps to the
//! start of the unit that follows, or to the end of the block; a document offset maps to the first
//! byte of the unit that follows it, and the end of a paragraph or ATX heading maps to the end of its
//! line. Code blocks map line by line through their content lines; other source blocks (math,
//! diagrams, HTML, front matter, definitions) map to their first byte. Round trips text → document →
//! text are the identity on the first byte of every unit (P9).

use crate::arena::{Generation, SliceEntry, Span};
use crate::emit::splice::source_lines;
use crate::model::doc::is_textblock;
use crate::parse::{self, tree::PBlock};
use crate::text::eol::{line_start, lines, Line};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct DocProbe {
    pub path: Vec<usize>,
    pub offset: usize,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TextProbe {
    pub line: usize,
    pub col: usize,
}

fn byte_offset(text: &str, all: &[Line], probe: &TextProbe) -> usize {
    let Some(line) = all.get(probe.line).copied() else { return text.len() };
    let mut units = 0;
    for (i, c) in text[line.start..line.end].char_indices() {
        if units >= probe.col {
            return line.start + i;
        }
        units += c.len_utf16();
    }
    line.end
}

fn text_probe(text: &str, all: &[Line], offset: usize) -> TextProbe {
    let start = line_start(text, offset);
    // The line that starts at `start`; past the last line ending, the line after the last one.
    let line = all.partition_point(|l| l.start <= start).saturating_sub(1);
    let line = if all.get(line).is_some_and(|l| l.start == start) { line } else { all.len() };
    TextProbe { line, col: text[start..offset].encode_utf16().count() }
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Byte length of the first `units` UTF-16 code units of `s` (a split surrogate pair rounds down).
fn bytes_of_utf16(s: &str, units: usize) -> usize {
    let mut n = 0;
    for (i, c) in s.char_indices() {
        if n + c.len_utf16() > units {
            return i;
        }
        n += c.len_utf16();
    }
    s.len()
}

/// Where the content of one leaf block lies in the text (absolute byte ranges).
enum Leaf {
    /// A text block: every unit's bytes and its width in ProseMirror units. `end` is where the
    /// end of the block maps to.
    Inline { units: Vec<(Span, usize)>, end: usize },
    /// A code block: for every content line, the byte where its content starts and its text.
    Lines { starts: Vec<usize>, texts: Vec<String>, end: usize },
    /// Anything else: its first byte.
    Atom { start: usize },
}

/// Inline maps of the top-level blocks, built once per call.
struct Maps<'g> {
    g: &'g Generation,
    appendix: Option<String>,
    tops: HashMap<usize, Option<Vec<PBlock>>>,
}

impl<'g> Maps<'g> {
    fn new(g: &'g Generation) -> Maps<'g> {
        Maps { g, appendix: None, tops: HashMap::new() }
    }

    /// The converted block of `e`, from a parse of its top-level block on its own (with the
    /// document's definitions appended, so that references resolve as they do in the document).
    fn block(&mut self, e: &SliceEntry) -> Option<&PBlock> {
        let g = self.g;
        let top = &g.entries[e.top];
        if !self.tops.contains_key(&e.top) {
            // Every definition of the document, wherever it stands (a definition inside a quote is no block).
            let appendix = self.appendix.get_or_insert_with(|| {
                let mut s = String::from("

");
                g.defs.keys().for_each(|label| s.push_str(&format!("[{label}]: x

")));
                g.footnotes.iter().for_each(|label| s.push_str(&format!("[^{label}]: x

")));
                s
            });
            let region = &g.text[top.body.clone()];
            let converted = parse::convert(&format!("{region}{appendix}"), false, true);
            let ok = converted.blocks.first().is_some_and(|b| b.body == (0..region.len()));
            self.tops.insert(e.top, ok.then_some(converted.blocks));
        }
        let mut b = self.tops.get(&e.top)?.as_ref()?.first()?;
        for i in &e.node[1..] {
            b = b.children.get(*i)?;
        }
        let start = top.body.start;
        (b.body == (e.body.start - start..e.body.end - start) && b.node.ty == e.ty).then_some(b)
    }

    /// The leaf map of entry `e`; `cell` names a table cell of a row.
    fn leaf(&mut self, e: &SliceEntry, cell: Option<usize>) -> Leaf {
        let g = self.g;
        let shift = g.entries[e.top].body.start;
        let atom = Leaf::Atom { start: e.body.start };
        let node = g.node(e);
        if is_textblock(&e.ty) || e.ty == "table_row" {
            let Some(b) = self.block(e) else { return atom };
            let (map, cell_start) = match cell {
                Some(c) => match b.cells.get(c).or(b.cells.last()) {
                    Some((span, m)) => (m.as_ref(), Some(span.start + shift)),
                    None => (None, None),
                },
                None => (b.map.as_ref(), None),
            };
            let Some(map) = map else { return atom };
            let units: Vec<(Span, usize)> = map
                .units
                .iter()
                .map(|u| {
                    let width = match &u.kind {
                        crate::arena::maps::UnitKind::Char(c) => c.len_utf16(),
                        crate::arena::maps::UnitKind::Leaf(_) => 1,
                    };
                    (u.src.start + shift..u.src.end + shift, width)
                })
                .collect();
            // A map that does not fit the node (the region read differently on its own) is not used.
            let content = match cell {
                Some(c) => node.content.get(c).or(node.content.last()).map_or(&[][..], |n| &n.content[..]),
                None => &node.content[..],
            };
            let width: usize = content.iter().map(|n| if n.is_text() { n.txt().encode_utf16().count() } else { 1 }).sum();
            if units.iter().map(|u| u.1).sum::<usize>() != width {
                return atom;
            }
            // The end of a paragraph or an ATX heading is the end of its line, after any closing syntax.
            let last = units.last().map_or(cell_start.unwrap_or(e.body.end), |u| u.0.end);
            let rest = &g.text[last.min(e.body.end)..e.body.end];
            let end = if cell.is_none() && !rest.contains(['\n', '\r']) { e.body.end } else { last };
            return Leaf::Inline { units, end };
        }
        if e.ty == "code_block" {
            let body = &g.text[e.body.clone()];
            let source = node.source();
            let Some(map) = source_lines(body, &e.ty, &e.frame, &source) else { return atom };
            let texts: Vec<String> = if source.is_empty() { Vec::new() } else { source.split('\n').map(str::to_string).collect() };
            let starts = map.content.clone().zip(&texts).map(|(i, t)| e.body.start + map.lines[i].end - t.len()).collect();
            let end = match map.lines.get(map.content.end.saturating_sub(1)) {
                Some(l) if !map.content.is_empty() => e.body.start + l.end,
                _ => map.lines.get(map.content.start).map_or(e.body.end, |l| e.body.start + l.start),
            };
            return Leaf::Lines { starts, texts, end };
        }
        atom
    }
}

/// The innermost leaf entry at byte `b`, and `b` moved into it: a position in a lead belongs to the
/// block that follows; one after the last child of a container, to the end of that child.
fn innermost(g: &Generation, mut b: usize) -> (&SliceEntry, usize) {
    let mut e = &g.entries[0];
    loop {
        let kids = &e.children;
        let Some(&last) = kids.last() else { return (e, b) };
        match kids.iter().map(|c| &g.entries[*c]).find(|c| b <= c.body.end) {
            Some(c) => e = c,
            None => {
                e = &g.entries[last];
                b = e.body.end;
            }
        }
    }
}

/// Text positions -> document positions.
pub fn map_to_doc(generation: &Generation, probes: &[TextProbe]) -> Vec<DocProbe> {
    let mut maps = Maps::new(generation);
    let all = lines(&generation.text);
    probes
        .iter()
        .map(|p| {
            let (e, b) = innermost(generation, byte_offset(&generation.text, &all, p));
            let b = b.clamp(e.body.start, e.body.end);
            let mut path = e.node.clone();
            // Table rows: the cell holding the position, or the next one.
            let cell = (e.ty == "table_row").then(|| {
                let cells = maps.block(e).map(|row| row.cells.iter().map(|(s, _)| s.end + generation.entries[e.top].body.start).collect::<Vec<_>>()).unwrap_or_default();
                cells.iter().position(|end| b <= *end).unwrap_or(cells.len().saturating_sub(1))
            });
            if let Some(c) = cell {
                path.push(c);
            }
            let offset = match maps.leaf(e, cell) {
                Leaf::Inline { units, .. } => {
                    let mut w = 0;
                    for (src, width) in &units {
                        if b < src.end {
                            break;
                        }
                        w += width;
                    }
                    w
                }
                Leaf::Lines { starts, texts, .. } => {
                    let mut at = 0;
                    let mut found = None;
                    for (j, (s, t)) in starts.iter().zip(&texts).enumerate() {
                        let line_begin = line_start(&generation.text, *s);
                        if b < line_begin {
                            found = Some(at);
                            break;
                        }
                        if b <= s + t.len() || j + 1 == starts.len() {
                            let col = b.saturating_sub(*s).min(t.len());
                            found = Some(at + utf16_len(&t[..col]));
                            break;
                        }
                        at += utf16_len(t) + 1;
                    }
                    found.unwrap_or(at.saturating_sub(1))
                }
                Leaf::Atom { .. } => 0,
            };
            DocProbe { path, offset }
        })
        .collect()
}

/// Document positions -> text positions.
pub fn map_to_text(generation: &Generation, probes: &[DocProbe]) -> Vec<TextProbe> {
    let mut maps = Maps::new(generation);
    let all = lines(&generation.text);
    probes
        .iter()
        .map(|p| {
            // The block the path names; a table cell is named by its row and its index.
            let find = |path: &[usize]| generation.entries.iter().find(|e| e.node == path);
            let (entry, cell, exact) = match find(&p.path) {
                Some(e) => (Some(e), None, true),
                None => match p.path.split_last() {
                    Some((c, row)) => match find(row) {
                        Some(e) if e.ty == "table_row" => (Some(e), Some(*c), true),
                        _ => ((1..p.path.len()).rev().find_map(|n| find(&p.path[..n])), None, false),
                    },
                    None => (None, None, false),
                },
            };
            let Some(e) = entry else { return text_probe(&generation.text, &all, 0) };
            let byte = if !exact || !e.children.is_empty() {
                e.body.start
            } else {
                match maps.leaf(e, cell) {
                    Leaf::Inline { units, end } => {
                        let mut w = 0;
                        units.iter().find_map(|(src, width)| {
                            let hit = p.offset < w + width;
                            w += width;
                            hit.then_some(src.start)
                        })
                        .unwrap_or(end)
                    }
                    Leaf::Lines { starts, texts, end } => {
                        let mut left = p.offset;
                        let mut byte = None;
                        for (s, t) in starts.iter().zip(&texts) {
                            let n = utf16_len(t);
                            if left <= n {
                                byte = Some(s + bytes_of_utf16(t, left));
                                break;
                            }
                            left -= n + 1;
                        }
                        byte.unwrap_or(end)
                    }
                    Leaf::Atom { start } => start,
                }
            };
            text_probe(&generation.text, &all, byte)
        })
        .collect()
}
