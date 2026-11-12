//! Separators between blocks, and the line-ending pass (§4.4, §4.9, B7).

use crate::emit::{Ctx, Out};
use crate::text::eol::{lines, Line};
use crate::Eol;
use similar::{capture_diff_slices, Algorithm, DiffTag};

/// Line ending(s) between two sibling blocks: a blank line, or a single ending inside a tight list.
/// The continuation prefix of the next line is not included.
pub fn canonical_gap(ctx: &Ctx, tight: bool) -> String {
    if tight { "\n".to_string() } else { format!("\n{}\n", ctx.blank_prefix()) }
}

/// True when the gap between two blocks holds a blank line (two line endings or more).
pub fn has_blank_line(gap: &str) -> bool {
    lines(gap).iter().filter(|l| l.eol.is_some()).count() >= 2
}

#[derive(Clone, Copy, PartialEq)]
enum Ending {
    Source(Eol),
    Generated,
    None,
}

/// Splits the output into lines, telling source endings from generated ones.
fn out_lines(out: &Out) -> Vec<(usize, usize, Ending)> {
    let b = out.s.as_bytes();
    let generated = |i: usize| out.generated_eols.binary_search(&i).is_ok();
    let mut result = Vec::new();
    let (mut start, mut i) = (0, 0);
    while i < b.len() {
        let (ending, len) = match b[i] {
            b'\n' if generated(i) => (Ending::Generated, 1),
            b'\n' => (Ending::Source(Eol::Lf), 1),
            b'\r' if b.get(i + 1) == Some(&b'\n') && !generated(i + 1) => (Ending::Source(Eol::CrLf), 2),
            b'\r' => (Ending::Source(Eol::Cr), 1),
            _ => {
                i += 1;
                continue;
            }
        };
        result.push((start, i, ending));
        i += len;
        start = i;
    }
    if start < b.len() {
        result.push((start, b.len(), Ending::None));
    }
    result
}

/// The line-ending pass: every generated ending on a line whose content is unchanged takes that
/// line's original ending; in a changed run the first output line takes the ending of the first
/// original line of the run; every other generated ending is the dominant one. Source bytes and
/// line content are never changed, so the parse cannot change. A missing ending (last line of a
/// file without a final ending) is never moved onto another line.
pub fn restore_line_endings(out: &Out, original: &str, dominant: Eol) -> String {
    if out.generated_eols.is_empty() {
        return out.s.clone();
    }
    let new = out_lines(out);
    let old: Vec<Line> = lines(original);
    let new_text = |k: usize| &out.s[new[k].0..new[k].1];
    let old_text = |k: usize| &original[old[k].start..old[k].end];
    let mut chosen: Vec<Option<Eol>> = vec![None; new.len()];
    let prefix = (0..new.len().min(old.len())).take_while(|k| new_text(*k) == old_text(*k)).count();
    let rest = new.len().min(old.len()) - prefix;
    let suffix = (0..rest).take_while(|k| new_text(new.len() - 1 - k) == old_text(old.len() - 1 - k)).count();
    for k in 0..prefix {
        chosen[k] = old[k].eol;
    }
    for k in 0..suffix {
        chosen[new.len() - 1 - k] = old[old.len() - 1 - k].eol;
    }
    let (new_mid, old_mid) = (prefix..new.len() - suffix, prefix..old.len() - suffix);
    let a: Vec<&str> = old_mid.clone().map(old_text).collect();
    let b: Vec<&str> = new_mid.clone().map(new_text).collect();
    for op in capture_diff_slices(Algorithm::Myers, &a, &b) {
        let (tag, o, n) = op.as_tag_tuple();
        match tag {
            DiffTag::Equal => o.zip(n).for_each(|(i, j)| chosen[prefix + j] = old[prefix + i].eol),
            DiffTag::Replace => chosen[prefix + n.start] = old[prefix + o.start].eol,
            DiffTag::Insert | DiffTag::Delete => {}
        }
    }
    let mut text = String::with_capacity(out.s.len() + out.generated_eols.len());
    for (k, (start, end, ending)) in new.iter().enumerate() {
        text.push_str(&out.s[*start..*end]);
        match ending {
            Ending::Source(e) => text.push_str(e.as_str()),
            Ending::Generated => text.push_str(chosen[k].unwrap_or(dominant).as_str()),
            Ending::None => {}
        }
    }
    text
}
