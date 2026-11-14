//! Emission with the guard and its escalation levels (§4.4 step 3).
//!
//! | Level | Scope                                   | Meaning                                              |
//! |-------|-----------------------------------------|------------------------------------------------------|
//! | 0     | —                                       | keep, Tier A, Tier R, Tier B                         |
//! | 1     | innermost block whose subtree mismatches | Tier B, no splice, no verbatim reuse inside it      |
//! | 2     | the top-level block that contains it    | same, for the whole top-level block                  |
//! | 3     | the same top-level block                | Tier B with defensive escaping, inline links, fences |
//!
//! No level reaches outside the mismatching top-level blocks (B2): there is no whole-document level.
//! Escalation stops when no mismatching block can be raised further, or after five passes; the text
//! is then saved as written, with a fidelity warning for each block that still mismatches (B6 (d)).

use crate::arena::SliceArena;
use crate::emit::walker;
use crate::guard::compare::{compare, Mismatch};
use crate::guard::normalize::Current;
use crate::guard::expected_tree;
use crate::text::eol;
use crate::{Delta, EmitOptions, Emitted, EolPolicy, FidelityWarning};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Which parts of the document are escalated, and how far.
#[derive(Default, Debug)]
pub struct Plan {
    /// Level (2 or 3) of top-level blocks, by index in the expected tree.
    tops: HashMap<usize, u8>,
    /// Level-1 scopes: paths of blocks to regenerate.
    paths: HashSet<Vec<usize>>,
}

impl Plan {
    /// The level that applies to the block at `path` (0 = normal).
    pub fn level(&self, path: &[usize]) -> u8 {
        match path.first().and_then(|t| self.tops.get(t)) {
            Some(l) => *l,
            None if self.paths.contains(path) => 1,
            None => 0,
        }
    }

    /// Raises every mismatching block by one level; a block at level 3 stays there. Returns whether
    /// any block was raised.
    fn escalate(&mut self, mismatches: &[Mismatch]) -> bool {
        let mut raised = false;
        for m in mismatches {
            let at_level_1 = self.paths.iter().any(|p| p.first() == Some(&m.top));
            match self.tops.get(&m.top).copied() {
                Some(l) if l >= 3 => continue,
                Some(l) => {
                    self.tops.insert(m.top, l + 1);
                }
                None if m.path.len() > 1 && !at_level_1 => {
                    self.paths.insert(m.path.clone());
                }
                None => {
                    self.paths.retain(|p| p.first() != Some(&m.top));
                    self.tops.insert(m.top, 2);
                }
            }
            raised = true;
        }
        raised
    }
}

const MAX_PASSES: u8 = 5;

pub fn emit_guarded(arena: &mut SliceArena, delta: &Delta, opts: &EmitOptions) -> Emitted {
    // An untouched document is its generation's text (§4.3): nothing to emit, nothing to guard.
    if let (Delta::Keep { sid }, EolPolicy::Preserve) = (delta, opts.eol) {
        if let Some(g) = arena.get(sid.generation()).filter(|_| sid.index() == 0).cloned() {
            return Emitted { text: g.text.clone(), sids: g.sids_in_order(), generation: g, probes: Vec::new(), warnings: Vec::new(), passes: 1 };
        }
    }
    let expected = expected_tree(arena, delta);
    let cur = Current::of(&expected);
    let mut plan = Plan::default();
    let mut passes = 0;
    loop {
        passes += 1;
        let out = walker::emit(arena, delta, &expected, &cur, opts, &plan);
        let mut text = out.text;
        if let EolPolicy::Force(to) = opts.eol {
            text = eol::convert(&text, to);
        }
        let text: Arc<str> = Arc::from(text);
        let generation = Arc::new(crate::parse::parse_generation(arena.next_id(), text.clone()));
        let mut warnings = out.warnings;
        // Blocks written as their closest text (B6 (a), (b)) are compared as written.
        let tolerated: HashSet<usize> = warnings.iter().filter_map(|w| w.block_path.first().copied()).collect();
        let mismatches: Vec<Mismatch> = compare(&expected, &generation.doc, &cur).into_iter().filter(|m| !tolerated.contains(&m.top)).collect();
        // When no mismatching block can be raised, this pass's text is saved as it is.
        if mismatches.is_empty() || passes == MAX_PASSES || !plan.escalate(&mismatches) {
            warnings.extend(mismatches.iter().map(|m| FidelityWarning {
                block_path: m.path.clone(),
                reason: "this block cannot be written so that it reads back as the same document".into(),
            }));
            let sids = generation.sids_in_order();
            return Emitted { text, generation, sids, probes: Vec::new(), warnings, passes };
        }
    }
}
