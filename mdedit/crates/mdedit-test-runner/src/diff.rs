//! `unchanged_except` (TEST-CONTRACT §6): a minimal line diff (Myers) of input
//! against output, where a line includes its line ending. If several minimal
//! alignments exist, the check passes when any one of them satisfies it.
//!
//! Method: Myers' O(ND) algorithm gives the minimal number `D` of inserted
//! plus deleted lines. Every minimal alignment is a path through the edit
//! graph with exactly `D` edit moves. A dynamic program over the same graph,
//! restricted to the moves the ranges allow (deleting input line `i` only when
//! `i` is inside a range; inserting at gap `p`, between input lines `p` and
//! `p + 1`, only when the gap lies inside a range or at its edges), finds the
//! cheapest allowed path. The check passes exactly when that cost is `D`.
//! Minimal paths never leave the diagonal band `-(m - L) <= i - j <= n - L`
//! (`L` = length of the common subsequence), so the program runs in
//! O((n + m) * D) time and O(D) memory.

use std::collections::HashMap;

/// 1-based inclusive input line ranges.
pub type Ranges = Vec<(usize, usize)>;

#[derive(Debug)]
pub struct DiffOutcome {
    pub pass: bool,
    /// Minimal number of inserted + deleted lines.
    pub distance: usize,
    /// Human-readable excerpt of one minimal diff (for reports).
    pub excerpt: String,
}

fn intern<'a>(a: &[&'a [u8]], b: &[&'a [u8]]) -> (Vec<u32>, Vec<u32>) {
    let mut ids: HashMap<&'a [u8], u32> = HashMap::new();
    let mut f = |l: &'a [u8]| {
        let n = ids.len() as u32;
        *ids.entry(l).or_insert(n)
    };
    let x: Vec<u32> = a.iter().map(|l| f(l)).collect();
    let y: Vec<u32> = b.iter().map(|l| f(l)).collect();
    (x, y)
}

/// Myers' greedy algorithm: the minimal number of insertions plus deletions.
/// With `trace`, also returns the V arrays (for reconstructing one diff).
fn myers(a: &[u32], b: &[u32], keep_trace: bool) -> (usize, Vec<Vec<isize>>) {
    let n = a.len() as isize;
    let m = b.len() as isize;
    let max = (n + m) as usize;
    let off = max as isize + 1;
    let mut v = vec![0isize; 2 * max + 3];
    let mut trace = Vec::new();
    for d in 0..=max as isize {
        if keep_trace {
            // V for k in [-d, d] as it stood after round d - 1
            trace.push(v[(off - d) as usize..=(off + d) as usize].to_vec());
        }
        let mut k = -d;
        while k <= d {
            let idx = (k + off) as usize;
            let mut x = if k == -d || (k != d && v[idx - 1] < v[idx + 1]) { v[idx + 1] } else { v[idx - 1] + 1 };
            let mut y = x - k;
            while x < n && y < m && a[x as usize] == b[y as usize] {
                x += 1;
                y += 1;
            }
            v[idx] = x;
            if x >= n && y >= m {
                return (d as usize, trace);
            }
            k += 2;
        }
    }
    unreachable!()
}

/// Outputs that differ from the input in more lines than this fail without
/// further analysis (no case comes near it; it bounds the runner's time).
pub const MAX_D: usize = 20_000;

fn naive_lower_bound(a: &[u32], b: &[u32]) -> usize {
    a.len().abs_diff(b.len())
}

/// Myers' distance, or `None` when it exceeds `cap`.
fn myers_capped(a: &[u32], b: &[u32], cap: usize) -> Option<usize> {
    let n = a.len() as isize;
    let m = b.len() as isize;
    let max = (n + m) as usize;
    let off = max as isize + 1;
    let mut v = vec![0isize; 2 * max + 3];
    for d in 0..=max.min(cap) as isize {
        let mut k = -d;
        while k <= d {
            let idx = (k + off) as usize;
            let mut x = if k == -d || (k != d && v[idx - 1] < v[idx + 1]) { v[idx + 1] } else { v[idx - 1] + 1 };
            let mut y = x - k;
            while x < n && y < m && a[x as usize] == b[y as usize] {
                x += 1;
                y += 1;
            }
            v[idx] = x;
            if x >= n && y >= m {
                return Some(d as usize);
            }
            k += 2;
        }
    }
    None
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Op {
    Keep(usize, usize),
    Del(usize),
    Ins(usize, usize), // (output index, gap = number of input lines before it)
}

/// One minimal edit script, reconstructed from the Myers trace.
fn script(a: &[u32], b: &[u32], trace: &[Vec<isize>]) -> Vec<Op> {
    let mut ops = Vec::new();
    let mut x = a.len() as isize;
    let mut y = b.len() as isize;
    for d in (0..trace.len() as isize).rev() {
        let v = &trace[d as usize];
        let k = x - y;
        let at = |k: isize| v[(k + d) as usize];
        let prev_k = if k == -d || (k != d && at(k - 1) < at(k + 1)) { k + 1 } else { k - 1 };
        let prev_x = if d == 0 { 0 } else { at(prev_k) };
        let prev_y = if d == 0 { 0 } else { prev_x - prev_k };
        while x > prev_x && y > prev_y {
            ops.push(Op::Keep((x - 1) as usize, (y - 1) as usize));
            x -= 1;
            y -= 1;
        }
        if d > 0 {
            if x == prev_x {
                ops.push(Op::Ins((y - 1) as usize, x as usize));
            } else {
                ops.push(Op::Del((x - 1) as usize));
            }
        }
        x = prev_x;
        y = prev_y;
    }
    ops.reverse();
    ops
}

pub fn in_ranges(line: usize, ranges: &[(usize, usize)]) -> bool {
    ranges.iter().any(|&(a, b)| a <= line && line <= b)
}

/// Gap `p` lies between input lines `p` and `p + 1` (1-based); it is inside
/// range `[a, b]` when `a - 1 <= p <= b`.
pub fn gap_allowed(p: usize, ranges: &[(usize, usize)]) -> bool {
    ranges.iter().any(|&(a, b)| a.saturating_sub(1) <= p && p <= b)
}

/// Is there a minimal alignment whose edits all lie inside the ranges?
pub fn unchanged_except(a: &[&[u8]], b: &[&[u8]], ranges: &[(usize, usize)]) -> DiffOutcome {
    let (x, y) = intern(a, b);
    let small = (x.len() + y.len()) <= 200_000;
    // The minimal distance is unchanged by removing a common prefix and suffix
    // (only the distance is computed on the trimmed sequences; the alignment
    // search below uses the full ones).
    let pre = x.iter().zip(&y).take_while(|(p, q)| p == q).count();
    let suf = x[pre..].iter().rev().zip(y[pre..].iter().rev()).take_while(|(p, q)| p == q).count();
    let (xm, ym) = (&x[pre..x.len() - suf], &y[pre..y.len() - suf]);
    if xm.len().min(ym.len()) > 0 && xm.len() + ym.len() > 2 * MAX_D && naive_lower_bound(xm, ym) > MAX_D {
        return DiffOutcome { pass: false, distance: naive_lower_bound(xm, ym), excerpt: format!("more than {MAX_D} lines differ (not evaluated further)") };
    }
    let Some(d) = myers_capped(xm, ym, MAX_D) else {
        return DiffOutcome { pass: false, distance: MAX_D + 1, excerpt: format!("more than {MAX_D} lines differ (not evaluated further)") };
    };
    let pass = constrained_minimal(&x, &y, d, ranges);
    let excerpt = if pass {
        String::new()
    } else if d <= 3000 && small {
        let (_, trace) = myers(&x, &y, true);
        render_excerpt(a, b, &script(&x, &y, &trace), ranges)
    } else {
        format!("{d} lines differ (too many to show)")
    };
    DiffOutcome { pass, distance: d, excerpt }
}

/// The band dynamic program described in the module comment.
fn constrained_minimal(a: &[u32], b: &[u32], d: usize, ranges: &[(usize, usize)]) -> bool {
    let n = a.len();
    let m = b.len();
    let l = (n + m - d) / 2; // common subsequence length
    let lo = -((m - l) as isize); // minimal k = i - j
    let hi = (n - l) as isize; // maximal k
    let width = (hi - lo + 1) as usize;
    const INF: u32 = u32::MAX / 2;
    // row i: cost[j] for j = i - k, k in [lo, hi]; stored by k index (k - lo)
    let mut prev = vec![INF; width];
    let mut cur = vec![INF; width];
    let del_ok: Vec<bool> = (0..=n).map(|i| i >= 1 && in_ranges(i, ranges)).collect();
    let gap_ok: Vec<bool> = (0..=n).map(|p| gap_allowed(p, ranges)).collect();
    for i in 0..=n {
        for c in cur.iter_mut() {
            *c = INF;
        }
        // iterate j ascending so that (i, j-1) is ready before (i, j)
        let j_min = (i as isize - hi).max(0) as usize;
        let j_max = ((i as isize - lo) as usize).min(m);
        if j_min > j_max {
            std::mem::swap(&mut prev, &mut cur);
            continue;
        }
        for j in j_min..=j_max {
            let k = (i as isize - j as isize - lo) as usize;
            let mut best = if i == 0 && j == 0 { 0 } else { INF };
            if i > 0 && j > 0 && a[i - 1] == b[j - 1] {
                // (i-1, j-1) has the same k
                best = best.min(prev[k]);
            }
            if i > 0 && del_ok[i] && k >= 1 {
                // (i-1, j): k - 1
                let c = prev[k - 1];
                if c < INF {
                    best = best.min(c + 1);
                }
            }
            if j > 0 && gap_ok[i] && k + 1 < width {
                // (i, j-1): k + 1
                let c = cur[k + 1];
                if c < INF {
                    best = best.min(c + 1);
                }
            }
            cur[k] = best;
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    let k_end = (n as isize - m as isize - lo) as usize;
    prev[k_end] as usize == d
}

pub fn show_line(l: &[u8]) -> String {
    let s = String::from_utf8_lossy(l);
    let mut out: String = s.chars().take(160).collect::<String>().escape_debug().to_string();
    if s.chars().count() > 160 {
        out.push_str("...");
    }
    out
}

fn render_excerpt(a: &[&[u8]], b: &[&[u8]], ops: &[Op], ranges: &[(usize, usize)]) -> String {
    let mut out = String::from("one minimal diff (input line numbers; '!' = outside the allowed ranges):\n");
    let mut shown = 0;
    let mut last_keep: Option<usize> = None;
    let changed: Vec<bool> = ops.iter().map(|o| !matches!(o, Op::Keep(..))).collect();
    for (idx, op) in ops.iter().enumerate() {
        let near = (idx.saturating_sub(1)..=(idx + 1).min(ops.len() - 1)).any(|q| changed[q]);
        if !near {
            if let Op::Keep(i, _) = op {
                last_keep = Some(*i);
            }
            continue;
        }
        if shown >= 40 {
            out.push_str("  ...\n");
            break;
        }
        shown += 1;
        match *op {
            Op::Keep(i, _) => out.push_str(&format!("  {:>5}   {}\n", i + 1, show_line(a[i]))),
            Op::Del(i) => {
                let flag = if in_ranges(i + 1, ranges) { ' ' } else { '!' };
                out.push_str(&format!("{flag} {:>5} - {}\n", i + 1, show_line(a[i])))
            }
            Op::Ins(j, gap) => {
                let flag = if gap_allowed(gap, ranges) { ' ' } else { '!' };
                out.push_str(&format!("{flag} {:>5} + {}\n", format!("^{gap}"), show_line(b[j])))
            }
        }
    }
    let _ = last_keep;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(s: &str) -> Vec<&[u8]> {
        crate::encoding::split_lines(s.as_bytes(), crate::encoding::Unit::Byte).into_iter().map(|(l, _)| l).collect()
    }
    fn check(a: &str, b: &str, r: &[(usize, usize)]) -> bool {
        unchanged_except(&lines(a), &lines(b), r).pass
    }

    #[test]
    fn identical_passes_any_range() {
        assert!(check("a\nb\nc\n", "a\nb\nc\n", &[(2, 2)]));
        assert!(check("", "", &[(1, 1)]));
    }

    #[test]
    fn change_inside_and_outside() {
        assert!(check("a\nb\nc\n", "a\nB\nc\n", &[(2, 2)]));
        assert!(!check("a\nb\nc\n", "a\nB\nc\n", &[(1, 1)]));
        assert!(!check("a\nb\nc\n", "A\nB\nc\n", &[(2, 2)]));
        assert!(check("a\nb\nc\n", "A\nB\nc\n", &[(1, 1), (2, 2)]));
        assert!(check("a\nb\nc\n", "A\nB\nc\n", &[(1, 2)]));
    }

    #[test]
    fn line_endings_are_part_of_the_line() {
        assert!(!check("a\r\nb\r\nc\r\n", "a\nb\r\nc\r\n", &[(2, 3)]));
        assert!(check("a\r\nb\r\nc\r\n", "a\nb\r\nc\r\n", &[(1, 1)]));
        // final line without ending vs with ending
        assert!(!check("a\nb", "a\nb\n", &[(1, 1)]));
        assert!(check("a\nb", "a\nb\n", &[(2, 2)]));
    }

    #[test]
    fn insertions_at_range_edges() {
        // insertion directly before line 2 (gap 1) is at the top edge of [2, 2]
        assert!(check("a\nb\nc\n", "a\nX\nb\nc\n", &[(2, 2)]));
        // insertion directly after line 2 (gap 2) is at the bottom edge
        assert!(check("a\nb\nc\n", "a\nb\nX\nc\n", &[(2, 2)]));
        // insertion after line 3 (gap 3) is outside [2, 2]
        assert!(!check("a\nb\nc\n", "a\nb\nc\nX\n", &[(2, 2)]));
        // insertion at the start of the file (gap 0) is the top edge of [1, 1]
        assert!(check("a\nb\n", "X\na\nb\n", &[(1, 1)]));
        assert!(!check("a\nb\n", "X\na\nb\n", &[(2, 2)]));
        // appending at the end of the file: gap n is the bottom edge of [n, n]
        assert!(check("a\nb\n", "a\nb\nX\n", &[(2, 2)]));
        // an empty input has one gap, 0, which [1, 1] covers
        assert!(check("", "X\n", &[(1, 1)]));
    }

    #[test]
    fn any_minimal_alignment_counts() {
        // input x, x; output x. Either input line may be the deleted one.
        assert!(check("x\nx\n", "x\n", &[(1, 1)]));
        assert!(check("x\nx\n", "x\n", &[(2, 2)]));
        assert!(!check("x\nx\ny\n", "x\ny\n", &[(3, 3)]));
        // duplicate blank lines: inserting a blank line can be aligned anywhere in a run
        assert!(check("p\n\n\nq\n", "p\n\n\n\nq\n", &[(3, 3)]));
        assert!(check("p\n\nq\n\nr\n", "p\n\nq\n\nQ\n\nr\n", &[(4, 4)]));
        // ... but only where the run touches a range
        assert!(!check("p\n\nq\n\nr\n", "p\n\nq\n\nQ\n\nr\n", &[(1, 1)]));
    }

    #[test]
    fn only_minimal_alignments_count() {
        // A non-minimal alignment (delete b and c, re-insert them) would satisfy
        // a range around them, but the minimal one keeps b, c and changes a.
        assert!(!check("a\nb\nc\n", "A\nb\nc\n", &[(2, 3)]));
        // moving a line: minimal diff deletes and inserts it; both must be in ranges
        assert!(!check("a\nb\nc\nd\n", "b\nc\nd\na\n", &[(1, 1)]));
        assert!(check("a\nb\nc\nd\n", "b\nc\nd\na\n", &[(1, 1), (4, 4)]));
    }

    #[test]
    fn excerpt_marks_outside_edits() {
        let r = unchanged_except(&lines("a\nb\nc\n"), &lines("a\nb\nC\n"), &[(1, 1)]);
        assert!(!r.pass);
        assert_eq!(r.distance, 2);
        assert!(r.excerpt.contains("!     3 - c\\n"), "{}", r.excerpt);
    }

    #[test]
    fn large_inputs_are_fast() {
        let mut a = String::new();
        for i in 0..60_000 {
            a.push_str(&format!("line {i}\n"));
        }
        let b = a.replacen("line 30000\n", "changed\nadded\n", 1);
        let t = std::time::Instant::now();
        assert!(check(&a, &b, &[(30_001, 30_001)]));
        assert!(!check(&a, &b, &[(30_002, 30_002)]));
        assert!(t.elapsed().as_secs() < 10);
    }
}
