//! Generations: immutable snapshots of a parse, addressed by `sid` (§3.2, §3.4).

use crate::arena::{SliceEntry, Span, StyleProfile};
use crate::model::doc::DocNode;
use crate::text::eol::EolStats;
use crate::{RefDefTable, Sid};
use std::collections::{HashSet, VecDeque};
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
/// Bytes the texts of evicted generations may take, as differences (review DC3).
const MAX_COLD_BYTES: usize = 64 * 1024 * 1024;
/// Every this many cold differences in a row, one is kept whole instead, so rebuilding a cold text
/// applies at most this many differences (review R2-6).
const SNAPSHOT_EVERY: usize = 16;
/// What a cold entry is counted beyond its bytes (its bookkeeping), so empty differences count too.
const ENTRY_OVERHEAD: usize = 64;
/// The most cold entries kept, whatever their bytes.
const MAX_COLD_ENTRIES: usize = 4096;
/// Generations parsed again for one request: at most this many, with texts of at most these bytes
/// (a parsed tree takes many times its text).
const MAX_WARM: usize = 8;
const MAX_WARM_BYTES: usize = 32 * 1024 * 1024;

/// The text of an evicted generation: what it takes to parse it again (review DC3).
enum ColdText {
    /// The whole text (the generation a document was opened with).
    Full(Arc<str>),
    /// The text as the next newer generation's text with its middle replaced: `prefix` bytes from
    /// its start, then `middle`, then `suffix` bytes from its end.
    Diff { prefix: usize, suffix: usize, middle: Box<[u8]> },
}

impl ColdText {
    fn bytes(&self) -> usize {
        ENTRY_OVERHEAD
            + match self {
                ColdText::Full(t) => t.len(),
                ColdText::Diff { middle, .. } => middle.len(),
            }
    }

    fn is_full(&self) -> bool {
        matches!(self, ColdText::Full(_))
    }

    fn of(text: &str, newer: &str) -> ColdText {
        let (a, b) = (text.as_bytes(), newer.as_bytes());
        let prefix = a.iter().zip(b).take_while(|(x, y)| x == y).count();
        let max = a.len().min(b.len()) - prefix;
        let suffix = a.iter().rev().zip(b.iter().rev()).take(max).take_while(|(x, y)| x == y).count();
        ColdText::Diff { prefix, suffix, middle: a[prefix..a.len() - suffix].into() }
    }

    /// The text, given the next newer generation's text.
    fn text(&self, newer: &str) -> Arc<str> {
        match self {
            ColdText::Full(t) => t.clone(),
            ColdText::Diff { prefix, suffix, middle } => {
                let b = newer.as_bytes();
                let bytes = [&b[..*prefix], &middle[..], &b[b.len() - suffix..]].concat();
                Arc::from(String::from_utf8(bytes).expect("a generation's text is rebuilt from its own bytes"))
            }
        }
    }
}

/// The generations of a session, addressed by id (§3.2, §3.4).
///
/// Memory (fix round, 2026-11-15, review DC3): the newest generations are kept whole ("hot") while
/// their texts take at most 32 MB (at least 4 are kept). An older generation leaves the hot list
/// ("evicted": the webview forgets its sids) but stays resolvable: its text is kept as its
/// difference from the next newer generation ("cold", at most 64 MB in all; the generation the
/// document was opened with is kept whole and never dropped), and a request that names it parses it
/// again with the same id (`ensure`), which gives the same sids. Only when the cold texts exceed
/// 64 MB is the oldest one dropped for good; a request that still names it is refused (`ensure`
/// panics, so the host's command fails and nothing is written) instead of being emitted as "" or
/// in the default style.
///
/// Fix round 3 (2026-11-15, review R2-6): every 16th cold text is kept whole, so a rebuild applies
/// at most 16 differences; each cold entry counts 64 bytes beyond its own; at most 4096 cold entries
/// are kept; and one request may have at most 8 generations (32 MB of text) parsed again, beyond
/// which it is refused the same way. Generations parsed again go once a request no longer names them.
#[derive(Default)]
pub struct SliceArena {
    /// Newest last.
    gens: VecDeque<Arc<Generation>>,
    /// Evicted generations, oldest first; each diff is against the next one (the last against the
    /// oldest hot generation).
    cold: VecDeque<(u32, ColdText)>,
    /// Generations parsed again for the last request (`ensure`).
    warm: Vec<Arc<Generation>>,
    /// The first generation adopted: the document as it was opened.
    pinned: Option<u32>,
    /// Generations dropped for good (beyond the cold limit).
    dropped: HashSet<u32>,
    next: u32,
    /// (hot, cold) byte limits instead of 32 MB and 64 MB (tests).
    limits: Option<(usize, usize)>,
    /// (cold entries, warm generations, warm bytes) instead of 4096, 8 and 32 MB (tests).
    counts: Option<(usize, usize, usize)>,
}

impl SliceArena {
    pub fn new() -> SliceArena {
        SliceArena::default()
    }

    /// Other limits for the hot texts and the cold differences (tests: eviction without 32 MB).
    pub fn set_limits(&mut self, hot: usize, cold: usize) {
        self.limits = Some((hot, cold));
    }

    fn limits(&self) -> (usize, usize) {
        self.limits.unwrap_or((MAX_TEXT_BYTES, MAX_COLD_BYTES))
    }

    /// Other limits for the number of cold entries and for the generations parsed again for one
    /// request (tests).
    pub fn set_count_limits(&mut self, cold_entries: usize, warm: usize, warm_bytes: usize) {
        self.counts = Some((cold_entries, warm, warm_bytes));
    }

    fn counts(&self) -> (usize, usize, usize) {
        self.counts.unwrap_or((MAX_COLD_ENTRIES, MAX_WARM, MAX_WARM_BYTES))
    }

    /// How many differences rebuilding cold generation `id` applies (`None`: not cold).
    pub fn rebuild_steps(&self, id: u32) -> Option<usize> {
        let at = self.cold.iter().position(|(c, _)| *c == id)?;
        let from = (at..self.cold.len()).find(|&i| self.cold[i].1.is_full()).unwrap_or(self.cold.len());
        Some(from - at)
    }

    /// The generations parsed again for the current request, and their text bytes.
    pub fn warm_stats(&self) -> (usize, usize) {
        (self.warm.len(), self.warm.iter().map(|g| g.text.len()).sum())
    }

    /// Generations whose texts are kept as differences, and the bytes those take.
    pub fn cold_stats(&self) -> (usize, usize) {
        (self.cold.len(), self.cold.iter().map(|(_, c)| c.bytes()).sum())
    }

    /// Reserves the id of the next generation.
    pub fn next_id(&mut self) -> u32 {
        self.next += 1;
        self.next
    }

    /// Adds a generation; the oldest ones leave the hot list when the texts exceed 32 MB (at least 4
    /// are kept). Returns the ids that left it (the webview forgets their sids).
    pub fn adopt(&mut self, generation: Arc<Generation>) -> Vec<u32> {
        self.pinned.get_or_insert(generation.id);
        self.gens.push_back(generation);
        let mut evicted = Vec::new();
        while self.gens.len() > MIN_GENERATIONS && self.gens.iter().map(|g| g.text.len()).sum::<usize>() > self.limits().0 {
            let old = self.gens.pop_front().expect("more than the minimum");
            // Whole: the opened generation, and every `SNAPSHOT_EVERY`th one (a rebuild then starts
            // from the nearest whole text, R2-6).
            let run = self.cold.iter().rev().take_while(|(_, c)| !c.is_full()).count();
            let cold = if Some(old.id) == self.pinned || run + 1 >= SNAPSHOT_EVERY { ColdText::Full(old.text.clone()) } else { ColdText::of(&old.text, &self.gens[0].text) };
            self.cold.push_back((old.id, cold));
            evicted.push(old.id);
        }
        self.trim_cold();
        evicted
    }

    /// Drops the oldest cold texts beyond 64 MB or 4096 entries (never the pinned one).
    fn trim_cold(&mut self) {
        let mut total: usize = self.cold.iter().map(|(_, c)| c.bytes()).sum();
        while total > self.limits().1 || self.cold.len() > self.counts().0 {
            // The oldest but the pinned one (which is whole): nothing older leans on it.
            let Some(i) = self.cold.iter().position(|(id, _)| Some(*id) != self.pinned) else { break };
            let (id, c) = self.cold.remove(i).expect("found");
            total -= c.bytes();
            self.dropped.insert(id);
        }
    }

    pub fn get(&self, id: u32) -> Option<&Arc<Generation>> {
        self.gens.iter().find(|g| g.id == id).or_else(|| self.warm.iter().find(|g| g.id == id))
    }

    pub fn newest(&self) -> Option<&Arc<Generation>> {
        self.gens.back()
    }

    /// The generation and entry a sid names; `None` for an unknown sid (or one of a generation
    /// `ensure` was not asked for).
    pub fn entry(&self, sid: Sid) -> Option<(&Arc<Generation>, &SliceEntry)> {
        let g = self.get(sid.generation())?;
        g.entries.get(sid.index()).map(|e| (g, e))
    }

    /// The text of a cold generation.
    fn cold_text(&self, id: u32) -> Option<Arc<str>> {
        let at = self.cold.iter().position(|(c, _)| *c == id)?;
        // From the nearest whole text at or after it (at most `SNAPSHOT_EVERY` differences), else
        // from the oldest hot generation.
        let (mut text, from) = match (at..self.cold.len()).find(|&i| self.cold[i].1.is_full()) {
            Some(q) => (self.cold[q].1.text(""), q),
            None => (self.gens.front()?.text.clone(), self.cold.len()),
        };
        for (_, c) in self.cold.range(at..from).rev() {
            text = c.text(&text);
        }
        Some(text)
    }

    /// Makes the evicted generations among `ids` resolvable for the next request: they are parsed
    /// again from their kept texts. Panics when one of them was dropped for good (see the type).
    pub fn ensure(&mut self, ids: &HashSet<u32>) {
        // Generations no request names any more go again (R2-6).
        self.warm.retain(|g| ids.contains(&g.id));
        let (_, max_warm, max_warm_bytes) = self.counts();
        let mut ids: Vec<u32> = ids.iter().copied().collect();
        ids.sort_unstable();
        for id in ids {
            if self.get(id).is_some() || id == 0 || id > self.next {
                continue;
            }
            match self.cold_text(id) {
                Some(text) => {
                    // Beyond the cap the request is refused, as for a generation dropped for good.
                    let bytes: usize = self.warm.iter().map(|g| g.text.len()).sum();
                    if self.warm.len() >= max_warm || bytes + text.len() > max_warm_bytes {
                        panic!("this request names too many generations of this document that are no longer in memory");
                    }
                    self.warm.push(Arc::new(crate::parse::parse_generation(id, text)));
                }
                None if self.dropped.contains(&id) => panic!("generation {id} of this document is no longer in memory"),
                // Never adopted (a guard parse that was not saved): nothing names its blocks.
                None => {}
            }
        }
    }
}
