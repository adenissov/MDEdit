//! Minimal escaping (MD-5, B13, §4.5), decided by the parser itself.
//!
//! A block is first written with no optional escape. It is parsed in its context and compared with
//! the block it must read back as. Where they differ, the characters of literal text that the parser
//! took for syntax are found from its events ("blame") and get a backslash; this repeats until the
//! block reads back right. Text that parses as itself is therefore never escaped, and the escapes
//! that are written are the ones the parser needs.

use crate::guard::compare::same_block;
use crate::guard::normalize::Current;
use crate::model::doc::DocNode;
use crate::parse::tree::PBlock;
use crate::parse::{self, autolink, events};
use crate::text::eol::{line_end, line_start};
use pulldown_cmark::{Event, LinkType, Tag};
use std::collections::BTreeSet;

/// Text of one block as it will be written, with a flag per byte: literal text of the document
/// (may need an escape) or syntax the emitter wrote on purpose.
#[derive(Default, Clone)]
pub struct Pieces {
    pub s: String,
    pub lit: Vec<bool>,
    /// Byte indexes that are escaped from the start (known hazards, such as `|` in a table cell).
    pub pre: BTreeSet<usize>,
}

impl Pieces {
    pub fn raw(&mut self, t: &str) {
        self.s.push_str(t);
        self.lit.resize(self.s.len(), false);
    }
    pub fn lit(&mut self, t: &str) {
        self.s.push_str(t);
        self.lit.resize(self.s.len(), true);
    }
    pub fn last_char(&self) -> Option<char> {
        self.s.chars().next_back()
    }

    /// The text with a backslash before every byte of `esc`, and for each output byte the piece byte it
    /// comes from.
    pub fn render(&self, esc: &BTreeSet<usize>) -> (String, Vec<usize>) {
        let mut out = String::with_capacity(self.s.len() + esc.len());
        let mut map = Vec::with_capacity(self.s.len() + esc.len());
        for (i, c) in self.s.char_indices() {
            if esc.contains(&i) {
                out.push('\\');
                map.push(usize::MAX);
            }
            out.push(c);
            map.extend(std::iter::repeat_n(i, c.len_utf8()));
        }
        (out, map)
    }

    /// Every escapable character of the literal text (defensive escaping, level 3).
    pub fn all_punctuation(&self) -> BTreeSet<usize> {
        self.s.bytes().enumerate().filter(|(i, b)| self.lit[*i] && b.is_ascii_punctuation()).map(|(i, _)| i).collect()
    }
}

/// Where the block stands while it is checked.
pub struct Check<'a> {
    /// Source in front of the block, from the start of its top-level block.
    pub before: &'a str,
    /// Source after the block, to the end of its top-level block.
    pub after: &'a str,
    /// Path of the block in the parse of `before + block + after` (first index 0).
    pub path: &'a [usize],
    /// The block is a table cell: the first cell of the row at `path`.
    pub cell: bool,
}

fn locate<'b>(blocks: &'b [PBlock], path: &[usize]) -> Option<&'b PBlock> {
    let mut b = blocks.get(*path.first()?)?;
    for i in &path[1..] {
        b = b.children.get(*i)?;
    }
    Some(b)
}

/// Does `text` (the block with its escapes) read back as `expected` in this context?
pub fn reads_back(text: &str, expected: &DocNode, check: &Check<'_>, cur: &Current) -> bool {
    let test = format!("{}{}{}", check.before, text, check.after);
    let converted = parse::convert(&format!("{test}{}", cur.appendix), false, false);
    let tops = converted.blocks.iter().filter(|b| b.body.start < test.len()).count();
    let Some(found) = locate(&converted.blocks, check.path) else { return false };
    let node = if check.cell { found.node.content.first() } else { Some(&found.node) };
    tops == 1 && !found.empty_span && node.is_some_and(|n| same_block(expected, n, cur))
}

/// Finds the escapes with which the block reads back as `expected`. `None` when no set of escapes
/// found by blaming does it.
pub fn settle(pieces: &Pieces, expected: &DocNode, check: &Check<'_>, cur: &Current) -> Option<String> {
    let mut esc = pieces.pre.clone();
    for _ in 0..12 {
        let (text, map) = pieces.render(&esc);
        if reads_back(&text, expected, check, cur) {
            return Some(text);
        }
        let test = format!("{}{}{}{}", check.before, text, check.after, cur.appendix);
        let blamed = blame(&test, check.before.len(), &map, pieces, expected);
        let before = esc.len();
        esc.extend(blamed);
        if esc.len() == before {
            return None;
        }
    }
    None
}

/// Like [`settle`], but never fails: when blaming does not converge, every escapable character of
/// the literal text is escaped.
pub fn settle_or_defend(pieces: &Pieces, expected: &DocNode, check: &Check<'_>, cur: &Current, defensive: bool) -> String {
    if !defensive {
        if let Some(text) = settle(pieces, expected, check, cur) {
            return text;
        }
    }
    let mut esc = pieces.all_punctuation();
    esc.extend(pieces.pre.iter().copied());
    pieces.render(&esc).0
}

/// The literal-text bytes that the parser took for syntax in `test`. `offset` is where the block
/// starts in `test`; `map` maps its bytes to piece bytes.
fn blame(test: &str, offset: usize, map: &[usize], pieces: &Pieces, expected: &DocNode) -> BTreeSet<usize> {
    let mut out = BTreeSet::new();
    let piece_at = |pos: usize| -> Option<usize> {
        let p = *map.get(pos.checked_sub(offset)?)?;
        (p != usize::MAX && pieces.lit[p]).then_some(p)
    };
    let mut hit = |pos: usize| {
        if let Some(p) = piece_at(pos) {
            if pieces.s.as_bytes()[p].is_ascii_punctuation() {
                out.insert(p);
            }
        }
    };
    // First character of the line content at `pos`: after indentation and container prefixes.
    let first_on_line = |mut pos: usize| {
        let b = test.as_bytes();
        while pos < b.len() && (b[pos] == b' ' || b[pos] == b'\t' || (b[pos] == b'>' && piece_at(pos).is_none())) {
            pos += 1;
        }
        pos
    };
    let parsed = events::parse(test, 0);
    let mut leaf_end = 0;
    for (ev, r) in &parsed.events {
        let src = &test[r.clone()];
        match ev {
            Event::Start(Tag::Emphasis | Tag::Strong | Tag::Strikethrough) => {
                let c = src.as_bytes()[0];
                let n = src.bytes().take_while(|b| *b == c).count().min(2);
                (0..n).for_each(|k| hit(r.start + k));
                (0..n).for_each(|k| hit(r.end - 1 - k));
            }
            Event::Code(_) => {
                let n = src.bytes().take_while(|b| *b == b'`').count();
                (0..n).for_each(|k| hit(r.start + k));
                (0..n).for_each(|k| hit(r.end - 1 - k));
            }
            Event::Start(Tag::Link { link_type, .. }) => {
                hit(r.start);
                if matches!(link_type, LinkType::Autolink | LinkType::Email) {
                    hit(r.end - 1);
                }
            }
            Event::Start(Tag::Image { .. }) => hit(r.start + 1),
            Event::InlineHtml(_) | Event::Html(_) | Event::FootnoteReference(_) | Event::TaskListMarker(_) => hit(r.start),
            Event::Start(Tag::HtmlBlock | Tag::FootnoteDefinition(_) | Tag::BlockQuote(_) | Tag::CodeBlock(_)) | Event::Rule => hit(first_on_line(r.start)),
            Event::InlineMath(_) | Event::DisplayMath(_) => {
                hit(r.start);
                hit(r.end - 1);
            }
            Event::HardBreak if src.starts_with('\\') => hit(r.start),
            Event::Text(t) => {
                if src != &**t && src.starts_with('&') {
                    hit(r.start);
                }
                // A backslash consumed as an escape sits between the previous leaf and this text.
                if r.start > leaf_end && test.as_bytes()[r.start - 1] == b'\\' {
                    hit(r.start - 1);
                }
                if src == &**t {
                    autolink::find(t).iter().for_each(|l| hit(r.start + l.break_at));
                }
            }
            Event::Start(Tag::Heading { .. }) if expected.ty != "heading" || !src.trim_start().starts_with('#') => {
                // ATX: the first `#`. Setext: the underline.
                let line = if src.trim_start().starts_with('#') { r.start } else { line_start(test, r.start + src.trim_end().len()) };
                hit(first_on_line(line));
            }
            Event::Start(Tag::Item) => {
                let digits = src.bytes().take_while(u8::is_ascii_digit).count();
                hit(r.start + digits);
            }
            Event::Start(Tag::Table(_)) => {
                let second = line_end(test, r.start);
                let second = second + crate::text::eol::eol_len_at(test, second);
                hit(first_on_line(second.min(test.len().saturating_sub(1))));
                hit(first_on_line(r.start));
            }
            _ => {}
        }
        if !matches!(ev, Event::Start(_) | Event::End(_)) {
            leaf_end = r.end;
        }
    }
    // A reference definition swallows its lines without any event.
    parsed.def_spans.iter().for_each(|s| hit(s.start));
    // An alert marker line produces no event either.
    if test[..offset].trim_end_matches(' ').ends_with('>') && test[offset..].starts_with("[!") {
        hit(offset);
    }
    out
}
