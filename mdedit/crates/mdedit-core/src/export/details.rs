//! `<details>` sections in exports (BUG-008; MD-4 v0.13): a `<details>` HTML block, the Markdown
//! blocks after it and the matching `</details>` block are one section, as GitHub renders them.
//!
//! Each HTML block is still sanitized on its own (`sanitize.rs`). For a paired section the opening
//! block's sanitized HTML is written without the `</details>` the parser added at its end, the blocks
//! between are written inside it, and the closing block writes `</details>` where its tag was: what
//! comes before that tag and what comes after it are sanitized each on their own. Nothing is joined
//! from the source; only the export's own `</details>` closes what the sanitizer opened. The pairing
//! is the view's (`ui/src/pm/details.ts`): within one container, inner pairs first, a stray close and
//! an unclosed open are left as they are.

/// The `<details>` tags of one HTML block's source that the block itself does not match.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Tags {
    /// The unmatched `</details>` tags, in order: their start and end in the source.
    pub closes: Vec<(usize, usize)>,
    /// How many `<details>` tags are still open at the block's end.
    pub opens: usize,
    /// Where the open tag starts, when exactly one is left open.
    pub open_start: Option<usize>,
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

/// An open tag at `i` (`<` name attributes `/`? `>`, as CommonMark reads it): its name's end and the tag's end.
fn open_tag(b: &[u8], i: usize) -> Option<(usize, usize)> {
    let name_end = name_at(b, i + 1)?;
    let mut j = name_end;
    loop {
        let k = skip_ws(b, j);
        match b.get(k) {
            Some(b'>') => return Some((name_end, k + 1)),
            Some(b'/') if b.get(k + 1) == Some(&b'>') => return Some((name_end, k + 2)),
            _ if k == j => return None,
            None => return None,
            _ => {}
        }
        // An attribute: a name, then perhaps `=` and a value.
        let mut a = k;
        while b.get(a).is_some_and(|c| !c.is_ascii_whitespace() && !b"\"'>/=".contains(c)) {
            a += 1;
        }
        if a == k {
            return None;
        }
        j = a;
        let e = skip_ws(b, a);
        if b.get(e) == Some(&b'=') {
            let v = skip_ws(b, e + 1);
            match b.get(v) {
                Some(q @ (b'"' | b'\'')) => {
                    let close = b[v + 1..].iter().position(|c| c == q)?;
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
}

/// The `<details>` tags of an HTML block that it does not match itself.
pub fn details_tags(src: &str) -> Tags {
    let b = src.as_bytes();
    let lower = src.to_ascii_lowercase();
    let mut stack: Vec<usize> = Vec::new();
    let mut closes = Vec::new();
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
        if b.get(i + 1) == Some(&b'/') {
            // A close tag; the HTML parser also reads one with attributes (`</details class=x>`).
            if let Some((name_end, end)) = open_tag(b, i + 1) {
                if lower[i + 2..name_end] == *"details" && stack.pop().is_none() {
                    closes.push((i, end));
                }
                i = end;
                continue;
            }
            i += 1;
            continue;
        }
        if let Some((name_end, end)) = open_tag(b, i) {
            let name = &lower[i + 1..name_end];
            if name == "details" {
                stack.push(i);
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
    Tags { closes, opens: stack.len(), open_start: (stack.len() == 1).then(|| stack[0]) }
}

/// How the export writes one block of a container: how many of its unmatched closes close a section
/// opened before it, and whether its open tag opens a section that a later block closes.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Plan {
    pub closes: usize,
    pub opens: bool,
}

/// The plan of each block of a container. `src` gives an HTML block's source (None for other
/// blocks); `usable` tells whether an open tag's sanitized HTML ends with the `</details>` the
/// export can leave off.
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
        match (tags.opens, tags.open_start) {
            (1, Some(at)) if usable(src, at) => stack.push(i),
            (0, _) => {}
            // More than one left open, or one the export cannot continue: no section here.
            _ => stack.clear(),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tags_of_one_block() {
        assert_eq!(details_tags("<details>\n<summary>S</summary>"), Tags { closes: vec![], opens: 1, open_start: Some(0) });
        assert_eq!(details_tags("</details>"), Tags { closes: vec![(0, 10)], opens: 0, open_start: None });
        assert_eq!(details_tags("</DETAILS >\n").closes, vec![(0, 11)]);
        assert_eq!(details_tags("</details onclick=\"x()\">").closes, vec![(0, 24)]);
        let t = details_tags("</details>\n<details>\n<summary>B</summary>");
        assert_eq!((t.closes.len(), t.opens, t.open_start), (1, 1, Some(11)));
        assert_eq!(details_tags("<details><summary>A</summary>x</details>"), Tags::default());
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
}
