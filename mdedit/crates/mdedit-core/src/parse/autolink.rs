//! GFM extended autolinks (§4.1): pulldown-cmark does not parse `www.`, bare URLs
//! or e-mail addresses, so the converter (and the escaper, B13) find them here.

/// Extended autolinks in `s` as (start, end, href). `before` is the character
/// directly before `s` (None at a line start).
pub fn find(s: &str, before: Option<char>) -> Vec<(usize, usize, String)> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if !matches!(b[i], b'w' | b'W' | b'h' | b'H' | b'f' | b'F' | b'@') {
            i += s[i..].chars().next().map_or(1, char::len_utf8);
            continue;
        }
        let prev = if i == 0 { before } else { s[..i].chars().next_back() };
        let boundary = prev.is_none_or(|c| c.is_whitespace() || "*_~(".contains(c));
        let rest = &s[i..];
        let mut k = 8.min(rest.len());
        while !rest.is_char_boundary(k) {
            k -= 1;
        }
        let lower = rest[..k].to_ascii_lowercase();
        let hit = if boundary && lower.starts_with("www.") {
            www(rest).map(|n| (n, format!("http://{}", &rest[..n])))
        } else if prev.is_none_or(|c| !c.is_alphanumeric()) && (lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("ftp://")) {
            let p = rest.find("://").unwrap() + 3;
            url_like(&rest[p..], true).map(|n| (p + n, rest[..p + n].to_string()))
        } else if b[i] == b'@' {
            email_at(s, i, before)
        } else {
            None
        };
        match hit {
            Some((n, href)) if b[i] == b'@' => {
                // email: the match starts before the '@'
                let start = local_start(s, i);
                out.retain(|(a, _, _)| *a < start);
                out.push((start, i + n, href));
                i += n.max(1);
            }
            Some((n, href)) => {
                out.push((i, i + n, href));
                i += n;
            }
            None => i += s[i..].chars().next().map_or(1, char::len_utf8),
        }
    }
    out
}

fn www(s: &str) -> Option<usize> {
    url_like(s, false)
}

/// A valid domain followed by a path, with GFM's trailing-punctuation rules.
fn url_like(s: &str, short: bool) -> Option<usize> {
    let d = domain(s, short)?;
    let mut end = d + s[d..].find(|c: char| c.is_whitespace() || c == '<').unwrap_or(s.len() - d);
    // trailing punctuation and unbalanced parentheses
    loop {
        let t = &s[..end];
        let Some(c) = t.chars().next_back() else { break };
        if "?!.,:*_~'\"".contains(c) {
            end -= 1;
        } else if c == ')' {
            let open = t.matches('(').count();
            let close = t.matches(')').count();
            if close > open { end -= 1 } else { break }
        } else if c == ';' {
            match t.rfind('&') {
                Some(a) if t[a + 1..end - 1].chars().all(|c| c.is_ascii_alphanumeric()) && a + 2 < end => end = a,
                _ => break,
            }
        } else {
            break;
        }
    }
    (end >= d).then_some(end)
}

/// Length of a valid domain at the start of `s`: segments of alphanumerics, `_`
/// and `-` separated by `.`, at least one `.`, no `_` in the last two segments.
fn domain(s: &str, short: bool) -> Option<usize> {
    let mut segs: Vec<&str> = Vec::new();
    let mut end = 0;
    let mut seg_start = 0;
    for (i, c) in s.char_indices() {
        if c.is_alphanumeric() || c == '_' || c == '-' {
            end = i + c.len_utf8();
        } else if c == '.' && i > seg_start {
            segs.push(&s[seg_start..i]);
            seg_start = i + 1;
        } else {
            break;
        }
    }
    if end > seg_start {
        segs.push(&s[seg_start..end]);
    } else {
        end = seg_start.saturating_sub(1);
    }
    if segs.len() < if short { 1 } else { 2 } || segs.iter().rev().take(2).any(|g| g.contains('_')) {
        return None;
    }
    Some(end)
}

fn local_start(s: &str, at: usize) -> usize {
    let mut st = at;
    for (i, c) in s[..at].char_indices().rev() {
        if c.is_ascii_alphanumeric() || ".-_+".contains(c) {
            st = i;
        } else {
            break;
        }
    }
    st
}

/// An e-mail address around the '@' at `at`: returns (length from `at`, href).
fn email_at(s: &str, at: usize, before: Option<char>) -> Option<(usize, String)> {
    let st = local_start(s, at);
    if st == at {
        return None;
    }
    let prev = if st == 0 { before } else { s[..st].chars().next_back() };
    if prev.is_some_and(|c| c.is_alphanumeric() || c == '/') {
        return None;
    }
    let rest = &s[at + 1..];
    let mut end = 0;
    let mut dots = 0;
    for (i, c) in rest.char_indices() {
        if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
            end = i + 1;
        } else if c == '.' && i + 1 < rest.len() && rest[i + 1..].starts_with(|c: char| c.is_ascii_alphanumeric()) {
            dots += 1;
        } else {
            break;
        }
    }
    let dom = &rest[..end];
    if dots == 0 || dom.ends_with('-') || dom.ends_with('_') || !dom.contains('.') {
        return None;
    }
    Some((1 + end, format!("mailto:{}", &s[st..at + 1 + end])))
}

#[cfg(test)]
mod tests {
    use super::find;
    #[test]
    fn literals() {
        let f = |s: &str| find(s, None).into_iter().map(|(a, b, _)| &s[a..b]).map(String::from).collect::<Vec<_>>();
        assert_eq!(f("Visit www.example.com or https://example.org/path today."), vec!["www.example.com", "https://example.org/path"]);
        assert_eq!(f("mail bob@example.com."), vec!["bob@example.com"]);
        assert_eq!(f("snake_case 1.5 a.b"), Vec::<String>::new());
        assert_eq!(f("(www.a.co/x)"), vec!["www.a.co/x"]);
    }
}
