//! Comparison of the expected tree with the parse of the output, and where they differ (§4.4 step 3).

use crate::guard::normalize::{normalize, same_but_sid, Current, Norm};
use crate::model::doc::DocNode;

/// One top-level block of the expected tree whose output does not read back as it should.
#[derive(Clone, Debug, PartialEq)]
pub struct Mismatch {
    /// Index of the top-level block in the expected tree.
    pub top: usize,
    /// Path (child indexes in the expected tree) of the innermost block that holds every difference.
    pub path: Vec<usize>,
}

/// Compares two documents block by block. Returns the mismatching top-level blocks of `expected`
/// (empty when the trees are equal in the sense of §4.7).
pub fn compare(expected: &DocNode, actual: &DocNode, cur: &Current) -> Vec<Mismatch> {
    let is_blank = |n: &DocNode| n.ty == "paragraph" && normalize(n, cur, 0).inline.is_empty();
    let exp: Vec<(usize, &DocNode)> = expected.content.iter().enumerate().filter(|(_, n)| !is_blank(n)).collect();
    let act: Vec<&DocNode> = actual.content.iter().filter(|n| !is_blank(n)).collect();
    let differs = |e: &DocNode, a: &DocNode| -> Option<Vec<usize>> {
        if same_but_sid(e, a) {
            return None;
        }
        deepest(&normalize(e, cur, 0), &normalize(a, cur, 0))
    };
    if exp.len() == act.len() {
        return exp
            .iter()
            .zip(&act)
            .filter_map(|((i, e), a)| differs(e, a).map(|rest| Mismatch { top: *i, path: std::iter::once(*i).chain(rest).collect() }))
            .collect();
    }
    // Different block counts: everything between the equal prefix and the equal suffix mismatches.
    let prefix = exp.iter().zip(&act).take_while(|((_, e), a)| differs(e, a).is_none()).count();
    let max_suffix = exp.len().min(act.len()) - prefix;
    let suffix = exp.iter().rev().zip(act.iter().rev()).take(max_suffix).take_while(|((_, e), a)| differs(e, a).is_none()).count();
    let mut run: Vec<usize> = exp[prefix..exp.len() - suffix].iter().map(|(i, _)| *i).collect();
    if run.is_empty() {
        // The output has blocks the document does not: blame the neighbours of the gap.
        run.extend(prefix.checked_sub(1).map(|p| exp[p].0));
        run.extend(exp.get(prefix).map(|e| e.0));
    }
    run.into_iter().map(|i| Mismatch { top: i, path: vec![i] }).collect()
}

/// `None` when equal; otherwise the path (below `e`) of the innermost block that holds every difference.
fn deepest(e: &Norm, a: &Norm) -> Option<Vec<usize>> {
    let tight_ok = match (e.tight, a.tight) {
        // A list that was loose may be written tight when its untouched bytes say so; never the reverse.
        (Some(true), Some(false)) => false,
        _ => true,
    };
    if e.key != a.key || !tight_ok || e.inline != a.inline || e.children.len() != a.children.len() {
        return Some(Vec::new());
    }
    let mut found: Option<Vec<usize>> = None;
    for (ce, ca) in e.children.iter().zip(&a.children) {
        if let Some(rest) = deepest(ce, ca) {
            if found.is_some() {
                return Some(Vec::new());
            }
            // A table cell is not a block: its row is the innermost block.
            let is_cell = ce.key.starts_with("table_header") || ce.key.starts_with("table_cell");
            found = Some(if is_cell { Vec::new() } else { std::iter::once(ce.index).chain(rest).collect() });
        }
    }
    found
}

/// The leaf check of the emitter: does `actual` read as `expected`?
pub fn same_block(expected: &DocNode, actual: &DocNode, cur: &Current) -> bool {
    same_but_sid(expected, actual) || deepest(&normalize(expected, cur, 0), &normalize(actual, cur, 0)).is_none()
}
