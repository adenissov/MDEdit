//! The line pass (§4.9, B7, B18). Every line the emitter rewrote is aligned with the
//! source lines it replaces (Myers over line content); a rewritten line whose
//! content and container shape are unchanged gets its original bytes back, line
//! ending included, and every other generated ending is the dominant one, except
//! that the first line of a changed run keeps the ending of the first old line.
//! This gives line splicing of source blocks and keeps untouched lines inside a
//! rewritten block, without a separate splice tier.

use super::walker::Out;
use crate::arena::Arena;
use crate::text::Eol;
use similar::{Algorithm, DiffOp, capture_diff_slices};
use std::collections::HashMap;

#[derive(Clone, PartialEq)]
enum End {
    Verb(String),
    Gen,
    None,
}

struct Line {
    text: String,
    end: End,
    /// (generation, source line) of a line copied whole from one source line.
    src: Option<(u32, usize)>,
    touched: bool,
    restore: bool,
    cont: bool,
}

struct Src<'t> {
    starts: Vec<usize>,
    lines: Vec<(&'t str, Option<Eol>)>,
}

fn src_lines(text: &str) -> Src<'_> {
    let lines = crate::text::eol::lines(text);
    let mut starts = Vec::with_capacity(lines.len());
    let mut p = 0;
    for (c, e) in &lines {
        starts.push(p);
        p += c.len() + e.map_or(0, |e| e.as_str().len());
    }
    Src { starts, lines }
}

fn shape(s: &str) -> (usize, usize, &str) {
    let mut quotes = 0;
    let mut cols = 0;
    for (i, c) in s.char_indices() {
        match c {
            '>' => quotes += 1,
            ' ' => cols += 1,
            '\t' => cols += 4 - cols % 4,
            _ => return (quotes, cols, &s[i..]),
        }
    }
    (quotes, cols, "")
}

pub fn finish(out: &Out, arena: &Arena, base: Option<u32>, dominant: Eol) -> String {
    let mut ids: Vec<u32> = out.segs.iter().filter_map(|s| s.src.map(|x| x.0)).chain(base).collect();
    ids.sort_unstable();
    ids.dedup();
    let srcs: HashMap<u32, Src> = ids.into_iter().filter_map(|g| arena.get(g).map(|gen_| (g, src_lines(&gen_.text)))).collect();
    // 1. output lines
    let mut lines: Vec<Line> = Vec::new();
    let mut cur = Line { text: String::new(), end: End::None, src: None, touched: false, restore: true, cont: false };
    let mut cur_src: Option<(u32, usize, usize)> = None; // gen, first source offset, next expected offset
    let mut fresh = true;
    let push_line = |cur: &mut Line, cur_src: &mut Option<(u32, usize, usize)>, fresh: &mut bool, end: End, lines: &mut Vec<Line>, srcs: &HashMap<u32, Src>| {
        let mut l = std::mem::replace(cur, Line { text: String::new(), end: End::None, src: None, touched: false, restore: true, cont: false });
        l.end = end;
        if let (false, Some((g, first, _))) = (l.touched, *cur_src)
            && let Some(s) = srcs.get(&g)
            && let Ok(n) = s.starts.binary_search(&first)
        {
            l.src = Some((g, n));
        } else {
            l.touched = true;
        }
        if l.end == End::Gen {
            l.touched = true;
        }
        lines.push(l);
        *cur_src = None;
        *fresh = true;
    };
    for seg in &out.segs {
        let text = &out.s[seg.start..seg.end];
        match seg.src {
            Some((g, off)) => {
                let b = text.as_bytes();
                let mut a = 0;
                let mut i = 0;
                while i <= b.len() {
                    let at_end = i == b.len();
                    let e = if at_end {
                        None
                    } else if b[i] == b'\r' {
                        Some(if b.get(i + 1) == Some(&b'\n') { "\r\n" } else { "\r" })
                    } else if b[i] == b'\n' {
                        Some("\n")
                    } else {
                        i += 1;
                        continue;
                    };
                    if i > a || e.is_some() {
                        let so = off + a;
                        match cur_src {
                            None if fresh && cur.text.is_empty() => cur_src = Some((g, so, so)),
                            Some((cg, f, next)) if cg == g && next == so => cur_src = Some((cg, f, so)),
                            _ => cur.touched = true,
                        }
                        cur.text.push_str(&text[a..i]);
                        if let Some((cg, f, _)) = cur_src {
                            cur_src = Some((cg, f, off + i));
                        }
                        fresh = false;
                    }
                    match e {
                        Some(e) => {
                            push_line(&mut cur, &mut cur_src, &mut fresh, End::Verb(e.to_string()), &mut lines, &srcs);
                            i += e.len();
                            a = i;
                        }
                        None => break,
                    }
                }
            }
            None => {
                for (k, piece) in text.split('\n').enumerate() {
                    if k > 0 {
                        push_line(&mut cur, &mut cur_src, &mut fresh, End::Gen, &mut lines, &srcs);
                        cur.cont = out.cont.contains(&(seg.start + text[..text.len()].split('\n').take(k).map(|p| p.len() + 1).sum::<usize>()));
                    }
                    if !piece.is_empty() {
                        cur.text.push_str(piece);
                        cur.touched = true;
                        fresh = false;
                    }
                    cur.restore &= seg.restore;
                }
            }
        }
    }
    push_line(&mut cur, &mut cur_src, &mut fresh, End::None, &mut lines, &srcs);
    // 2. regions of rewritten lines and the source lines they replace
    let mut i = 0;
    while i < lines.len() {
        if !lines[i].touched {
            i += 1;
            continue;
        }
        let a = i;
        while i < lines.len() && lines[i].touched {
            i += 1;
        }
        let prev = a.checked_sub(1).and_then(|p| lines[p].src);
        let next = lines.get(i).and_then(|l| l.src);
        let counterpart = match (prev, next) {
            (Some((g, p)), Some((h, n))) if g == h && p < n => Some((g, p + 1, n)),
            (Some(_), Some(_)) => None,
            (Some((g, p)), None) => Some((g, p + 1, srcs[&g].lines.len())),
            (None, Some((g, n))) => Some((g, 0, n)),
            (None, None) => base.map(|g| (g, 0, srcs[&g].lines.len())),
        };
        let region = &mut lines[a..i];
        match counterpart {
            Some((g, from, to)) => align(region, &srcs[&g].lines[from..to], dominant),
            None => region.iter_mut().for_each(|l| {
                if l.end == End::Gen {
                    l.end = End::Verb(dominant.as_str().into())
                }
            }),
        }
    }
    let mut s = String::with_capacity(out.s.len() + 16);
    for l in &lines {
        s.push_str(&l.text);
        match &l.end {
            End::Verb(e) => s.push_str(e),
            End::Gen => s.push_str(dominant.as_str()),
            End::None => {}
        }
    }
    s
}

/// A line's content without its container prefix and trailing whitespace.
fn key(s: &str) -> &str {
    shape(s).2.trim_end_matches([' ', '\t'])
}

/// May the source line `old` stand for the written line `l`? Same quote depth and
/// indentation, or `l` is a paragraph continuation (whose prefix may be lazy or
/// irregular in the source), or the line is blank.
fn same_shape(old: &str, l: &Line) -> bool {
    let (oq, ocol, rest) = shape(old);
    let (nq, ncol, _) = shape(&l.text);
    (oq == nq && (ocol == ncol || l.cont || rest.trim().is_empty())) || (oq == 0 && l.cont)
}

fn align(region: &mut [Line], old: &[(&str, Option<Eol>)], dominant: Eol) {
    let old_keys: Vec<&str> = old.iter().map(|(c, _)| key(c)).collect();
    let new_keys: Vec<String> = region.iter().map(|l| key(&l.text).to_string()).collect();
    let ops = capture_diff_slices(Algorithm::Myers, &old_keys, &new_keys.iter().map(String::as_str).collect::<Vec<_>>());
    let last = region.len() - 1;
    let dom = || End::Verb(dominant.as_str().into());
    for op in ops {
        match op {
            DiffOp::Equal { old_index, new_index, len } => {
                for k in 0..len {
                    let (oc, oe) = old[old_index + k];
                    let idx = new_index + k;
                    let l = &mut region[idx];
                    if l.restore && same_shape(oc, l) {
                        // an unchanged line: its source bytes, ending included
                        l.text = oc.to_string();
                        if l.end != End::None || idx != last {
                            l.end = oe.map_or_else(dom, |e| End::Verb(e.as_str().into()));
                        }
                    } else if l.end == End::Gen {
                        l.end = End::Verb(oe.unwrap_or(dominant).as_str().into());
                    }
                }
            }
            DiffOp::Replace { old_index, old_len, new_index, new_len } => {
                // a changed line keeps the prefix it was written with in the source
                if old_len == new_len {
                    for k in 0..new_len {
                        let (oc, _) = old[old_index + k];
                        let l = &mut region[new_index + k];
                        if l.restore && same_shape(oc, l) {
                            let p = oc.len() - shape(oc).2.len();
                            let rest = shape(&l.text).2.to_string();
                            l.text = format!("{}{rest}", &oc[..p]);
                        }
                    }
                }
                // B7: when a line is split, the first part keeps its ending and every
                // other ending of the run is the dominant one
                let first = old[old_index].1.unwrap_or(dominant);
                let took = region[new_index].end == End::Gen;
                for k in 0..new_len {
                    let l = &mut region[new_index + k];
                    let moved = k > 0 && took && first != dominant && l.end == End::Verb(first.as_str().into());
                    if l.end == End::Gen || moved {
                        l.end = if k == 0 { End::Verb(first.as_str().into()) } else { dom() };
                    }
                }
            }
            DiffOp::Insert { new_index, new_len, .. } => {
                for l in &mut region[new_index..new_index + new_len] {
                    if l.end == End::Gen {
                        l.end = dom();
                    }
                }
            }
            DiffOp::Delete { .. } => {}
        }
    }
}
