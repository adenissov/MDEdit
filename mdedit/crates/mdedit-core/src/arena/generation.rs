//! Generations: immutable snapshots of a parse, addressed by `sid` (§3.2, §3.4).

use crate::arena::{SliceEntry, Span, StyleProfile};
use crate::model::doc::DocNode;
use crate::text::eol::EolStats;
use crate::{RefDefTable, Sid};
use std::collections::VecDeque;
use std::sync::Arc;

pub struct Generation {
    pub id: u32,
    /// Decoded source, original line endings, no BOM.
    pub text: Arc<str>,
    /// `entries[0]` is the document root; index = `sid.index()`.
    pub entries: Vec<SliceEntry>,
    /// The parsed tree exactly as it is sent to the webview.
    pub doc: DocNode,
    /// Normalized label -> (href, title).
    pub defs: RefDefTable,
    /// Labels of the footnote definitions.
    pub footnotes: Vec<String>,
    pub style: StyleProfile,
    pub eol: EolStats,
    /// Bytes after the last block.
    pub tail: Span,
}

impl Generation {
    pub fn sid(&self, index: usize) -> Sid {
        Sid::new(self.id, index)
    }
    pub fn slice(&self, span: &Span) -> &str {
        &self.text[span.clone()]
    }
    /// The parsed node of an entry.
    pub fn node(&self, entry: &SliceEntry) -> &DocNode {
        self.doc.at(&entry.node).expect("entry paths point into the generation's doc")
    }
    /// New sid of every block, in document order.
    pub fn sids_in_order(&self) -> Vec<Sid> {
        fn walk(n: &DocNode, out: &mut Vec<Sid>) {
            if let Some(s) = n.sid() {
                out.push(s);
            }
            n.content.iter().for_each(|c| walk(c, out));
        }
        let mut out = Vec::new();
        self.doc.content.iter().for_each(|c| walk(c, &mut out));
        out
    }
}

const MAX_TEXT_BYTES: usize = 32 * 1024 * 1024;
const MIN_GENERATIONS: usize = 4;

#[derive(Default)]
pub struct SliceArena {
    /// Newest last.
    gens: VecDeque<Arc<Generation>>,
    next: u32,
}

impl SliceArena {
    pub fn new() -> SliceArena {
        SliceArena::default()
    }

    /// Reserves the id of the next generation.
    pub fn next_id(&mut self) -> u32 {
        self.next += 1;
        self.next
    }

    /// Adds a generation; the oldest ones are evicted when the texts exceed 32 MB (at least 4 are kept).
    /// Returns the ids of the evicted generations.
    pub fn adopt(&mut self, generation: Arc<Generation>) -> Vec<u32> {
        self.gens.push_back(generation);
        let mut evicted = Vec::new();
        while self.gens.len() > MIN_GENERATIONS && self.gens.iter().map(|g| g.text.len()).sum::<usize>() > MAX_TEXT_BYTES {
            evicted.extend(self.gens.pop_front().map(|g| g.id));
        }
        evicted
    }

    pub fn get(&self, id: u32) -> Option<&Arc<Generation>> {
        self.gens.iter().find(|g| g.id == id)
    }

    pub fn newest(&self) -> Option<&Arc<Generation>> {
        self.gens.back()
    }

    /// The generation and entry a sid names; `None` for an unknown or evicted sid.
    pub fn entry(&self, sid: Sid) -> Option<(&Arc<Generation>, &SliceEntry)> {
        let g = self.get(sid.generation())?;
        g.entries.get(sid.index()).map(|e| (g, e))
    }
}
