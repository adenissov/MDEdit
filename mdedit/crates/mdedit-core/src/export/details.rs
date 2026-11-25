//! `<details>` sections in exports (BUG-008; MD-4 v0.13): a `<details>` HTML block, the Markdown
//! blocks after it and the matching `</details>` block are one section, as GitHub renders them.
//!
//! Each HTML block is still sanitized on its own (`sanitize.rs`). For a paired section the opening
//! block's sanitized HTML is written without the `</details>` the parser added at its end, the blocks
//! between are written inside it, and the closing block writes `</details>` where its tag was: what
//! comes before that tag and what comes after it are sanitized each on their own. Nothing is joined
//! from the source; only the export's own `</details>` closes what the sanitizer opened. The pairing
//! is the view's (`ui/src/pm/details.ts`): within one container, inner pairs first, a stray close and
//! an unclosed open are left as they are. A block opens a section only when its sanitized HTML has that
//! `<details>`, last, with a `<summary>` first (review of M15, S2: nothing that cannot be opened is folded).

/// The `<details>` tags of one HTML block's source that the block itself does not match.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Tags {
    /// The unmatched `</details>` tags, in order: their start and end in the source.
    pub closes: Vec<(usize, usize)>,
    /// How many `<details>` tags are still open at the block's end.
    pub opens: usize,
    /// Where the open tag starts, when exactly one is left open.
    pub open_start: Option<usize>,
    /// How many `<details>` tags the block has, and the place of the one left open among them.
    pub total: usize,
    pub open_ordinal: Option<usize>,
}

const RAW_TEXT: [&str; 10] = ["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"];

fn name_at(b: &[u8], mut i: usize) -> Option<usize> {
    if !b.get(i).is_some_and(u8::is_ascii_alphabetic) {
        return None;
    }
    while b.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'-') {
        i += 1;
    }
    Some(i)
}

fn skip_ws(b: &[u8], mut i: usize) -> usize {
    while b.get(i).is_some_and(u8::is_ascii_whitespace) {
        i += 1;
    }
    i
}

/// CommonMark's attribute name, `[A-Za-z_:][A-Za-z0-9_.:-]*`: no `<`, so a failed tag never runs on
/// past the next one (review of M15, S1).
fn attr_start(c: u8) -> bool {
    c.is_ascii_alphabetic() || c == b'_' || c == b':'
}

fn attr_char(c: u8) -> bool {
    attr_start(c) || c.is_ascii_digit() || c == b'.' || c == b'-'
}

/// A tag whose `<` (or the `/` of `</`) is at `i`: its name's end and the tag's end. Linear: a quoted
/// value jumps to its closing quote, and a quote with none after it (`last_dq`, `last_sq`) ends the
/// attempt at once.
fn open_tag(b: &[u8], i: usize, last_dq: Option<usize>, last_sq: Option<usize>) -> Option<(usize, usize)> {
    let name_end = name_at(b, i + 1)?;
    let mut j = name_end;
    loop {
        let k = skip_ws(b, j);
        match b.get(k) {
            Some(b'>') => return Some((name_end, k + 1)),
            Some(b'/') if b.get(k + 1) == Some(&b'>') => return Some((name_end, k + 2)),
            Some(&c) if k > j && attr_start(c) => {}
            _ => return None,
        }
        let mut a = k + 1;
        while b.get(a).is_some_and(|c| attr_char(*c)) {
            a += 1;
        }
        j = a;
        let e = skip_ws(b, a);
        if b.get(e) != Some(&b'=') {
            continue;
        }
        let v = skip_ws(b, e + 1);
        match b.get(v) {
            Some(&q @ (b'"' | b'\'')) => {
                let last = if q == b'"' { last_dq } else { last_sq };
                if last.map_or(true, |l| v >= l) {
                    return None;
                }
                let close = b[v + 1..].iter().position(|c| *c == q)?;
                j = v + 1 + close + 1;
            }
            Some(_) => {
                let mut u = v;
                while b.get(u).is_some_and(|c| !c.is_ascii_whitespace() && !b"\"'=<>`".contains(c)) {
                    u += 1;
                }
                if u == v {
                    return None;
                }
                j = u;
            }
            None => return None,
        }
    }
}

/// The `<details>` tags of an HTML block that it does not match itself.
pub fn details_tags(src: &str) -> Tags {
    let lower = src.to_ascii_lowercase();
    if !lower.contains("<details") && !lower.contains("</details") {
        return Tags::default();
    }
    let b = src.as_bytes();
    let (last_dq, last_sq) = (src.rfind('"'), src.rfind('\''));
    let mut stack: Vec<(usize, usize)> = Vec::new();
    let mut closes = Vec::new();
    let mut total = 0;
    let mut i = 0;
    while let Some(off) = src[i..].find('<') {
        i += off;
        if src[i..].starts_with("<!--") {
            match src[i + 4..].find("-->") {
                Some(e) => i = i + 4 + e + 3,
                None => break,
            }
            continue;
        }
        // `<!…>`, `<?…>` and `</` without a name are bogus comments up to the next `>` (CDATA too,
        // outside SVG and MathML).
        let c1 = b.get(i + 1).copied();
        if matches!(c1, Some(b'!' | b'?')) || (c1 == Some(b'/') && !b.get(i + 2).is_some_and(u8::is_ascii_alphabetic)) {
            match src[i + 2..].find('>') {
                Some(e) => i = i + 2 + e + 1,
                None => break,
            }
            continue;
        }
        if c1 == Some(b'/') {
            // A close tag; the HTML parser also reads one with attributes (`</details class=x>`).
            if let Some((name_end, end)) = open_tag(b, i + 1, last_dq, last_sq) {
                if lower[i + 2..name_end] == *"details" && stack.pop().is_none() {
                    closes.push((i, end));
                }
                i = end;
                continue;
            }
            i += 1;
            continue;
        }
        if let Some((name_end, end)) = open_tag(b, i, last_dq, last_sq) {
            let name = &lower[i + 1..name_end];
            if name == "details" {
                stack.push((i, total));
                total += 1;
            }
            i = end;
            if RAW_TEXT.contains(&name) {
                match lower[i..].find(&format!("</{name}")) {
                    Some(e) => i += e,
                    None => break,
                }
            }
            continue;
        }
        i += 1;
    }
    let one = (stack.len() == 1).then(|| stack[0]);
    Tags { closes, opens: stack.len(), open_start: one.map(|o| o.0), total, open_ordinal: one.map(|o| o.1) }
}

// How the export writes one block of a container: how many of its unmatched closes close a section
/// opened before it, and whether its open tag opens a section that a later block closes.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Plan {
    pub closes: usize,
    pub opens: bool,
}

/// The plan of each block of a container. `src` gives an HTML block's source (None for other
/// blocks); `usable(src, from)` tells whether the block's rest from `from` (after the closes it
/// matched) opens a section the export can continue (`opens_in_sanitized`).
pub fn plan<'a>(blocks: impl Iterator<Item = Option<&'a str>>, usable: impl Fn(&str, usize) -> bool) -> Vec<Plan> {
    let mut out: Vec<Plan> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    for (i, src) in blocks.enumerate() {
        out.push(Plan::default());
        let Some(src) = src else { continue };
        let tags = details_tags(src);
        for _ in &tags.closes {
            let Some(o) = stack.pop() else { break };
            out[o].opens = true;
            out[i].closes += 1;
        }
        let from = out[i].closes.checked_sub(1).map_or(0, |k| tags.closes[k].1);
        match (tags.opens, tags.open_start) {
            (1, Some(_)) if usable(src, from) => stack.push(i),
            (0, _) => {}
            // More than one left open, or one the export cannot continue: no section here.
            _ => stack.clear(),
        }
    }
    out
}

/// Does `clean`, the sanitized HTML of a block (or of its rest after the closes it matched), hold the
/// `<details>` that `tags` (the same text's) leave open, as its last element (closed by the last
/// `</details>`), inside no other `<details>`, with a `<summary>` first? The sanitizer must keep every
/// `<details>` the source has (review of M15, S2): a block whose `<details>` is dropped (inside
/// `<svg>`, `<template>`, an attribute…) or that has no summary opens no section, so nothing is folded
/// that cannot be opened.
pub fn opens_in_sanitized(clean: &str, tags: &Tags) -> bool {
    let (1, Some(nth)) = (tags.opens, tags.open_ordinal) else { return false };
    let starts: Vec<usize> = clean.match_indices("<details").map(|(at, _)| at).filter(|at| matches!(clean.as_bytes().get(at + 8), Some(b'>' | b'/') | Some(b' ' | b'\t' | b'\n'))).collect();
    if starts.len() != tags.total || !clean.trim_end().ends_with("</details>") {
        return false;
    }
    let at = starts[nth];
    // It is inside no other <details> (re-review of M15, L-b), and the block's last `</details>` is
    // its own (third review: a close tag the scanner refuses but the parser reads would otherwise
    // leave the wrong one off). The export's version of the view's `lastAtTop`.
    let mut events: Vec<(usize, i32)> = starts.iter().map(|&s| (s, 1)).chain(clean.match_indices("</details>").map(|(p, _)| (p, -1))).collect();
    events.sort_unstable();
    let last_close = clean.trim_end().len() - "</details>".len();
    let mut depth = 0;
    let mut own: Option<i32> = None;
    for (pos, step) in events {
        if pos == at {
            if depth != 0 {
                return false;
            }
            own = Some(depth);
        }
        depth += step;
        if step < 0 && own == Some(depth) {
            if pos != last_close {
                return false;
            }
            break;
        }
    }
    clean[at..].find('>').is_some_and(|gt| clean[at + gt + 1..].trim_start().starts_with("<summary"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tags_of_one_block() {
        assert_eq!(details_tags("<details>\n<summary>S</summary>"), Tags { closes: vec![], opens: 1, open_start: Some(0), total: 1, open_ordinal: Some(0) });
        assert_eq!(details_tags("</details>"), Tags { closes: vec![(0, 10)], ..Tags::default() });
        assert_eq!(details_tags("</DETAILS >\n").closes, vec![(0, 11)]);
        assert_eq!(details_tags("</details onclick=\"x()\">").closes, vec![(0, 24)]);
        let t = details_tags("</details>\n<details>\n<summary>B</summary>");
        assert_eq!((t.closes.len(), t.opens, t.open_start), (1, 1, Some(11)));
        let t = details_tags("<details><summary>A</summary>x</details>");
        assert_eq!((t.closes.len(), t.opens, t.total), (0, 0, 1));
        assert_eq!(details_tags("<!-- <details> --></details>").closes.len(), 1);
        assert_eq!(details_tags("<details-box>").opens, 0);
        assert_eq!(details_tags("<details title=\"a > b\">").opens, 1);
        assert_eq!(details_tags("<details").opens, 0);
        assert_eq!(details_tags("<textarea><details></textarea>").opens, 0);
    }

    #[test]
    fn pairs_nested_unclosed_stray() {
        let p = |b: &[Option<&str>]| plan(b.iter().copied(), |_, _| true);
        let open = Some("<details>\n<summary>S</summary>");
        let close = Some("</details>");
        assert_eq!(p(&[open, None, close]), vec![Plan { closes: 0, opens: true }, Plan::default(), Plan { closes: 1, opens: false }]);
        let nested = p(&[open, None, open, None, close, close]);
        assert_eq!(nested.iter().map(|x| (x.closes, x.opens)).collect::<Vec<_>>(), vec![(0, true), (0, false), (0, true), (0, false), (1, false), (1, false)]);
        assert_eq!(p(&[open, None]), vec![Plan::default(), Plan::default()]);
        assert_eq!(p(&[None, close]), vec![Plan::default(), Plan::default()]);
        let row = p(&[open, None, Some("</details>\n<details>\n<summary>B</summary>"), None, close]);
        assert_eq!(row[2], Plan { closes: 1, opens: true });
        assert_eq!(row[4], Plan { closes: 1, opens: false });
    }

    /// Review of M15, S1: crafted blocks of 100 KB and 500 KB are scanned in linear time: five times the
    /// text takes well under ten times as long (quadratic would be 25), and in a release build each
    /// takes well under 100 ms. (A debug build on a busy machine is too slow for an absolute bound.)
    #[test]
    fn linear_on_crafted_input() {
        let crafted: [(&str, &str); 6] = [("attributes", "<a b "), ("quote", "<a b=\""), ("quotes and tags", "<a b='<c d=\""), ("bogus", "<!x <y "), ("closes", "</details>"), ("close attributes", "</details a ")];
        // The best of three runs, in microseconds.
        let time = |src: &str| {
            (0..3)
                .map(|_| {
                    let t0 = std::time::Instant::now();
                    let _ = details_tags(src);
                    t0.elapsed().as_micros()
                })
                .min()
                .unwrap_or(0)
                .max(1)
        };
        for (name, unit) in crafted {
            let small = time(&format!("<details>\n{}", unit.repeat(100_000 / unit.len())));
            let large = time(&format!("<details>\n{}", unit.repeat(500_000 / unit.len())));
            assert!(large < small * 10 + 2_000, "{name}: 100 KB {small} µs, 500 KB {large} µs");
            if !cfg!(debug_assertions) {
                assert!(large < 100_000, "{name}: 500 KB {large} µs");
            }
        }
    }

    /// Review of M15, S2 nit: a close tag inside CDATA or a bogus comment does not count.
    #[test]
    fn bogus_comments_hide_tags() {
        assert!(details_tags("<p>x</p><![CDATA[</details>]]>").closes.is_empty());
        assert!(details_tags("<!x </details> >").closes.is_empty());
        assert_eq!(details_tags("<div><!x <details> ></div>").opens, 0);
        assert_eq!(details_tags("<?x <details> ?>").opens, 0);
    }
}
