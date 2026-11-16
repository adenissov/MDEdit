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
    // Generations the webview still names but the arena evicted are parsed again (review DC3).
    let mut named = HashSet::new();
    delta.generations(&mut named);
    arena.ensure(&named);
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{DocNode, Eol};

    /// The text the walker writes when top-level block 0 is escalated to `level` after `edit`.
    fn at_level(text: &str, level: u8, edit: impl FnOnce(&mut DocNode)) -> String {
        let mut arena = SliceArena::new();
        let g = crate::parse(&mut arena, Arc::from(text));
        let mut doc = g.doc.clone();
        edit(&mut doc);
        let delta = Delta::from_doc(&doc);
        let expected = expected_tree(&arena, &delta);
        let cur = Current::of(&expected);
        let plan = Plan { tops: HashMap::from([(0, level)]), paths: HashSet::new() };
        let opts = EmitOptions { eol: EolPolicy::Preserve, probes: Vec::new(), dominant: Eol::Lf, new_document: false };
        let out = walker::emit(&arena, &delta, &expected, &cur, &opts, &plan).text;
        // whatever the level, the text reads back as the expected document
        let back = crate::parse::parse_generation(99, Arc::from(out.as_str())).doc;
        assert!(compare(&expected, &back, &cur).is_empty(), "level {level}: {out:?}");
        out
    }

    fn retype(n: &mut DocNode, old: &str, new: &str) -> bool {
        if let Some(t) = n.text.as_mut().filter(|t| t.contains(old)) {
            *t = t.replacen(old, new, 1);
            return true;
        }
        n.content.iter_mut().any(|c| retype(c, old, new))
    }

    /// Milestone 7 review F10: an escalated list keeps the numbers of its items (B3); the first item
    /// shows the list's start; a new item is numbered from the one before it.
    #[test]
    fn an_escalated_list_keeps_its_item_numbers() {
        let text = "1. one\n3. three\n7. seven\n";
        for level in [1, 2, 3] {
            let out = at_level(text, level, |d| assert!(retype(d, "three", "THREE")));
            assert_eq!(out, "1. one\n3. THREE\n7. seven\n", "level {level}");
        }
        // an item added after the second: numbered from it; the others keep theirs
        let out = at_level(text, 2, |d| {
            let mut item = d.content[0].content[1].clone();
            item.strip_sids();
            assert!(retype(&mut item, "three", "new"));
            d.content[0].content.insert(2, item);
        });
        assert_eq!(out, "1. one\n3. three\n4. new\n7. seven\n");
        // the first item removed: the list now starts with the old second item at the list's start
        let out = at_level("2. two\n5. five\n9. nine\n", 2, |d| {
            d.content[0].content.remove(0);
            d.content[0].attrs.insert("start".into(), 5.into());
        });
        assert_eq!(out, "5. five\n9. nine\n");
        // nested: the inner list keeps its numbers too
        let out = at_level("- a\n  1. x\n  4. y\n- b\n", 2, |d| assert!(retype(d, "b", "B")));
        assert_eq!(out, "- a\n  1. x\n  4. y\n- B\n");
    }

    /// Milestone 7 review F10: an escalated table keeps its style at levels 1 and 2; level 3, the last
    /// resort, writes the default style.
    #[test]
    fn an_escalated_table_keeps_its_style() {
        let text = "a|b\n-|-\n1|2\n";
        for level in [1, 2] {
            let out = at_level(text, level, |d| assert!(retype(d, "2", "two")));
            assert_eq!(out, "a|b\n---|---\n1|two\n", "level {level}");
        }
        let out = at_level(text, 3, |d| assert!(retype(d, "2", "two")));
        assert!(out.starts_with("| a"), "{out}");
        let aligned = "| name  | n |\n|-------|---|\n| alpha | 1 |\n";
        let out = at_level(aligned, 2, |d| assert!(retype(d, "1", "2")));
        // outer pipes, padding and aligned columns stay (column widths as a new table's: at least 3)
        assert_eq!(out, "| name  | n   |\n| ----- | --- |\n| alpha | 2   |\n");
    }
}
