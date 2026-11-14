//! Position maps: probes in both directions (§5.2, §7.2).
//!
//! A document position is a path of child indexes down to a block plus an offset inside it; a text
//! position is a zero-based line and a UTF-16 column. This implementation maps at block
//! granularity: a text position maps to the innermost block whose body holds it (a position in a
//! lead snaps to the block that follows), and a document position maps to the first byte of its
//! block. Offsets inside a block are carried through unchanged when the block's source equals its
//! text, and are 0 otherwise.

use crate::arena::{Generation, SliceEntry};
use crate::text::eol::{line_start, lines};
use serde::{Deserialize, Serialize};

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

fn byte_offset(text: &str, probe: &TextProbe) -> usize {
    let Some(line) = lines(text).get(probe.line).copied() else { return text.len() };
    let mut units = 0;
    for (i, c) in text[line.start..line.end].char_indices() {
        if units >= probe.col {
            return line.start + i;
        }
        units += c.len_utf16();
    }
    line.end
}

fn text_probe(text: &str, offset: usize) -> TextProbe {
    let start = line_start(text, offset);
    let line = lines(&text[..start]).len();
    TextProbe { line, col: text[start..offset].encode_utf16().count() }
}

fn innermost(g: &Generation, offset: usize) -> &SliceEntry {
    let mut e = &g.entries[0];
    loop {
        // The first child that ends at or after the offset: its body, or the lead in front of it.
        match e.children.iter().map(|c| &g.entries[*c]).find(|c| offset <= c.body.end) {
            Some(c) => e = c,
            None => return e,
        }
    }
}

/// Text positions -> document positions.
pub fn map_to_doc(generation: &Generation, probes: &[TextProbe]) -> Vec<DocProbe> {
    probes
        .iter()
        .map(|p| {
            let offset = byte_offset(&generation.text, p);
            let e = innermost(generation, offset);
            let inside = offset.clamp(e.body.start, e.body.end) - e.body.start;
            let plain = generation.node(e).content.iter().all(|n| n.is_text() && n.marks.is_empty());
            let body = &generation.text[e.body.clone()];
            let verbatim = plain && generation.node(e).content.first().is_some_and(|n| n.txt() == body);
            DocProbe { path: e.node.clone(), offset: if verbatim { body[..inside].encode_utf16().count() } else { 0 } }
        })
        .collect()
}

/// Document positions -> text positions.
pub fn map_to_text(generation: &Generation, probes: &[DocProbe]) -> Vec<TextProbe> {
    probes
        .iter()
        .map(|p| {
            let entry = generation.entries.iter().find(|e| e.node == p.path);
            text_probe(&generation.text, entry.map_or(0, |e| e.body.start))
        })
        .collect()
}
