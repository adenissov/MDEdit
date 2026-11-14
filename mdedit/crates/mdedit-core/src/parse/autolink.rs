//! GFM extended autolinks (`www.…`, `http(s)://…`, e-mail), which pulldown-cmark does not parse (§4.1).
//! The rules follow cmark-gfm's autolink extension.

pub struct AutoLink {
    /// Byte range in the scanned text.
    pub start: usize,
    pub end: usize,
    pub href: String,
    /// Byte offset of the character a backslash goes before to stop the link (B13):
    /// the `.` of `www.`, the `:` of the scheme, the `@` of an address.
    pub break_at: usize,
}

/// Finds the autolinks in one run of plain text.
pub fn find(text: &str) -> Vec<AutoLink> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let byte = |i: usize| chars.get(i).map_or(text.len(), |c| c.0);
    let c = |i: usize| chars[i].1;
    let n = chars.len();
    let mut out: Vec<AutoLink> = Vec::new();
    let mut i = 0;
    while i < n {
        let floor = out.last().map_or(0, |m: &AutoLink| chars.iter().position(|x| x.0 >= m.end).unwrap_or(n));
        let found = match c(i) {
            'w' if text[byte(i)..].starts_with("www.") && (i == 0 || c(i - 1).is_whitespace() || "*_~(".contains(c(i - 1))) => {
                let end = check_domain(&chars, i, n, false);
                (end > 0).then(|| (i, extend(&chars, i, end, n), format!("http://{{}}"), i + 3))
            }
            ':' if text[byte(i)..].starts_with("://") => {
                let mut s = i;
                while s > floor && c(s - 1).is_ascii_alphabetic() {
                    s -= 1;
                }
                let scheme = &text[byte(s)..byte(i)];
                let end = if matches!(scheme, "http" | "https" | "ftp") { check_domain(&chars, i + 3, n, true) } else { 0 };
                (end > i + 3).then(|| (s, extend(&chars, s, end, n), "{}".to_string(), i))
            }
            '@' => email(&chars, i, floor, n).map(|(s, e)| (s, e, "mailto:{}".to_string(), i)),
            _ => None,
        };
        match found {
            Some((s, e, template, break_at)) if e > s => {
                let lit = &text[byte(s)..byte(e)];
                out.push(AutoLink { start: byte(s), end: byte(e), href: template.replace("{}", lit), break_at: byte(break_at) });
                i = e.max(i + 1);
            }
            _ => i += 1,
        }
    }
    out
}

fn host_char(c: char) -> bool {
    !c.is_whitespace() && !c.is_ascii_punctuation()
}

/// cmark-gfm `check_domain`: returns the index after the domain, or 0.
fn check_domain(chars: &[(usize, char)], start: usize, n: usize, allow_short: bool) -> usize {
    let (mut np, mut uscore1, mut uscore2) = (0, 0, 0);
    let mut i = start + 1;
    while i + 1 < n {
        match chars[i].1 {
            '_' => uscore2 += 1,
            '.' => {
                uscore1 = uscore2;
                uscore2 = 0;
                np += 1;
            }
            c if !host_char(c) && c != '-' => break,
            _ => {}
        }
        i += 1;
    }
    if start >= n || uscore1 > 0 || uscore2 > 0 {
        return 0;
    }
    if allow_short || np > 0 { i } else { 0 }
}

/// Extends a match to the next whitespace or `<`, then trims trailing punctuation (`autolink_delim`).
fn extend(chars: &[(usize, char)], start: usize, mut end: usize, n: usize) -> usize {
    while end < n && !chars[end].1.is_whitespace() && chars[end].1 != '<' {
        end += 1;
    }
    while end > start {
        let last = chars[end - 1].1;
        if "?!.,:*_~'\"".contains(last) {
            end -= 1;
        } else if last == ';' {
            let mut k = end - 1;
            while k > start && chars[k - 1].1.is_ascii_alphanumeric() {
                k -= 1;
            }
            end = if k > start && k < end - 1 && chars[k - 1].1 == '&' { k - 1 } else { end - 1 };
        } else if last == ')' {
            let count = |x: char| chars[start..end].iter().filter(|c| c.1 == x).count();
            if count(')') <= count('(') {
                break;
            }
            end -= 1;
        } else {
            break;
        }
    }
    end
}

fn email(chars: &[(usize, char)], at: usize, floor: usize, n: usize) -> Option<(usize, usize)> {
    let mut start = at;
    while start > floor && (chars[start - 1].1.is_ascii_alphanumeric() || ".+-_".contains(chars[start - 1].1)) {
        start -= 1;
    }
    if start == at {
        return None;
    }
    let (mut end, mut dots) = (at + 1, 0);
    while end < n {
        let c = chars[end].1;
        if c.is_ascii_alphanumeric() {
        } else if c == '@' {
            return None;
        } else if c == '.' && end + 1 < n && chars[end + 1].1.is_ascii_alphanumeric() {
            dots += 1;
        } else if c != '-' && c != '_' {
            break;
        }
        end += 1;
    }
    let last = chars[end - 1].1;
    (end - at >= 2 && dots > 0 && last.is_ascii_alphanumeric()).then_some((start, end))
}
