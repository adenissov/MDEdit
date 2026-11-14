//! Separators between blocks, and the line-ending pass (§4.4, §4.9, B7).

use crate::emit::{Ctx, Out};
use crate::text::eol::{lines, Line};
use crate::Eol;
use similar::{capture_diff_slices, Algorithm, DiffTag};
use std::collections::HashMap;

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

/// Splits the output into lines, telling source endings from generated ones: (start, end, ending).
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
/// original line of the run; every other generated ending is the dominant one.
///
/// An original line whose ending is still in the output (copied with its line) cannot give that
/// ending to another line: such lines are matched only with themselves, so no ending is counted
/// twice. Source bytes and line content are never changed, so the parse cannot change, and a
/// missing ending (the last line of a file without one) is never moved onto another line.
pub fn restore_line_endings(out: &Out, original: &str, dominant: Eol) -> String {
    if out.generated_eols.is_empty() {
        return out.s.clone();
    }
    let new = out_lines(out);
    let old: Vec<Line> = lines(original);
    // Which original line each copied ending belongs to.
    let old_by_end: HashMap<usize, usize> = old.iter().enumerate().map(|(i, l)| (l.end, i)).collect();
    let origin = |end_in_out: usize| -> Option<usize> {
        let k = out.copied.partition_point(|c| c.0 <= end_in_out).checked_sub(1)?;
        let (at, src, len) = out.copied[k];
        (end_in_out < at + len).then(|| old_by_end.get(&(src + end_in_out - at)).copied()).flatten()
    };
    // Keys for the alignment: a line that is still in place is its own key; the others their content.
    let mut ids: HashMap<&str, u32> = HashMap::new();
    let mut content_key = |text| {
        let next = ids.len() as u32;
        *ids.entry(text).or_insert(next) * 2
    };
    let mut old_keys: Vec<u32> = old.iter().map(|l| content_key(&original[l.start..l.end])).collect();
    let mut new_keys: Vec<u32> = new.iter().map(|(s, e, _)| content_key(&out.s[*s..*e])).collect();
    for (k, (_, end, ending)) in new.iter().enumerate() {
        if let (Ending::Source(_), Some(i)) = (ending, origin(*end)) {
            old_keys[i] = i as u32 * 2 + 1;
            new_keys[k] = i as u32 * 2 + 1;
        }
    }
    let mut chosen: Vec<Option<Eol>> = vec![None; new.len()];
    let prefix = old_keys.iter().zip(&new_keys).take_while(|(a, b)| a == b).count();
    let rest = old_keys.len().min(new_keys.len()) - prefix;
    let suffix = (0..rest).take_while(|k| old_keys[old_keys.len() - 1 - k] == new_keys[new_keys.len() - 1 - k]).count();
    (0..prefix).for_each(|k| chosen[k] = old[k].eol);
    (0..suffix).for_each(|k| chosen[new.len() - 1 - k] = old[old.len() - 1 - k].eol);
    for op in capture_diff_slices(Algorithm::Myers, &old_keys[prefix..old.len() - suffix], &new_keys[prefix..new.len() - suffix]) {
        let (tag, o, n) = op.as_tag_tuple();
        match tag {
            DiffTag::Equal => o.zip(n).for_each(|(i, j)| chosen[prefix + j] = old[prefix + i].eol),
            // The first line of a changed run keeps the old line's ending, unless that line is still in place.
            DiffTag::Replace if old_keys[prefix + o.start] % 2 == 0 => chosen[prefix + n.start] = old[prefix + o.start].eol,
            _ => {}
        }
    }
    // A split line (B7): its old ending is still in the output, behind the last part. The first
    // part takes it, and the last part takes the dominant ending like every new line.
    let mut handed_on: Vec<bool> = vec![false; new.len()];
    for k in 1..new.len() {
        let (start, end, ending) = new[k];
        let Ending::Source(own) = ending else { continue };
        let changed = origin(end).is_some_and(|i| original[old[i].start..old[i].end] != out.s[start..end]);
        let first = (0..k).rev().take_while(|j| new[*j].2 == Ending::Generated && chosen[*j].is_none()).last();
        if let (true, Some(first)) = (changed, first) {
            chosen[first] = Some(own);
            handed_on[k] = true;
        }
    }
    let mut text = String::with_capacity(out.s.len() + out.generated_eols.len());
    for (k, (start, end, ending)) in new.iter().enumerate() {
        let eol = match ending {
            Ending::Source(_) if handed_on[k] => dominant.as_str(),
            Ending::Source(e) => e.as_str(),
            Ending::Generated => chosen[k].unwrap_or(dominant).as_str(),
            Ending::None => "",
        };
        // An empty line ending in LF directly after a lone CR would join it into one CRLF, and the
        // blank line would disappear. It is written as one space: still a blank line, and every
        // ending stays the one chosen above (B7).
        if start == end && eol == "\n" && text.ends_with('\r') {
            text.push(' ');
        }
        text.push_str(&out.s[*start..*end]);
        text.push_str(eol);
    }
    text
}
