//! Minimal escaping (MD-5, B13). A character is escaped only where, unescaped,
//! it could be read as syntax. Tier B first tries a block without escapes and
//! keeps it when it reads back as the same block (regen_block.rs), so these
//! rules only run where some escape is needed, and the guard checks the result.

use crate::parse::autolink;

#[derive(Clone, Copy, Default)]
pub struct Esc {
    /// 1 = minimal rules, 2 = defensive (every ASCII punctuation that can matter).
    pub level: u8,
    pub table: bool,
    pub link_text: bool,
    /// The run starts a line that is not the first line of its paragraph.
    pub continuation: bool,
}

fn punct(c: char) -> bool {
    c.is_ascii_punctuation()
}
fn ws(c: Option<char>) -> bool {
    c.is_none_or(char::is_whitespace)
}
fn pu(c: Option<char>) -> bool {
    c.is_some_and(|c| punct(c) || (!c.is_alphanumeric() && !c.is_whitespace()))
}

/// CommonMark flanking: can a delimiter run here open or close emphasis?
fn flanking(prev: Option<char>, next: Option<char>) -> (bool, bool) {
    let left = !ws(next) && (!pu(next) || ws(prev) || pu(prev));
    let right = !ws(prev) && (!pu(prev) || ws(next) || pu(next));
    (left, right)
}

fn is_entity(rest: &str) -> bool {
    let r = &rest[1..];
    let body: String = r.chars().take_while(|c| *c != ';').take(33).collect();
    if !r[body.len()..].starts_with(';') || body.is_empty() {
        return false;
    }
    if let Some(n) = body.strip_prefix('#') {
        return match n.strip_prefix(['x', 'X']) {
            Some(h) => !h.is_empty() && h.len() <= 6 && h.chars().all(|c| c.is_ascii_hexdigit()),
            None => !n.is_empty() && n.len() <= 7 && n.chars().all(|c| c.is_ascii_digit()),
        };
    }
    body.chars().all(|c| c.is_ascii_alphanumeric()) && body.starts_with(|c: char| c.is_ascii_alphabetic())
}

/// Escapes a text run. `before`/`after` are the characters around it in the output
/// (None at a line edge); `line_start` is true when the run begins a line.
pub fn escape(s: &str, before: Option<char>, after: Option<char>, line_start: bool, e: Esc) -> String {
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    let mut out = String::with_capacity(s.len() + 8);
    // positions where an autolink literal must be broken
    let mut breaks: Vec<usize> = Vec::new();
    for (a, b, href) in autolink::find(s, before) {
        let t = &s[a..b];
        let at = if href.starts_with("mailto:") && !t.starts_with("mailto:") {
            a + t.find('@').unwrap_or(0)
        } else if let Some(p) = t.find("://") {
            a + p
        } else {
            a + 3
        };
        breaks.push(at);
    }
    let lead = if line_start { chars.iter().position(|(_, c)| *c != ' ' && *c != '\t').unwrap_or(chars.len()) } else { usize::MAX };
    let hazard = if lead < chars.len() { line_start_hazard(&s[chars[lead].0..], after, e.continuation).map(|d| lead + d) } else { None };
    for (k, &(i, c)) in chars.iter().enumerate() {
        let prev = if k == 0 { before } else { Some(chars[k - 1].1) };
        let next = chars.get(k + 1).map(|x| x.1).or(after);
        let rest = &s[i..];
        let mut esc = breaks.contains(&i);
        if e.level >= 2 && "\\`*_{}[]()#+-.!|<>&$~\"'".contains(c) {
            esc = true;
        }
        match c {
            '\\' => esc |= next.is_none_or(punct),
            '*' | '_' | '~' => {
                let (l, r) = flanking(prev, next);
                let intraword = c == '_' && prev.is_some_and(char::is_alphanumeric) && next.is_some_and(char::is_alphanumeric);
                esc |= (l || r) && !intraword;
            }
            '`' | '[' => esc = true,
            ']' => esc |= e.link_text,
            '<' => esc |= next.is_some_and(|n| n.is_ascii_alphabetic() || "/!?".contains(n)),
            '&' => esc |= is_entity(rest),
            '$' => esc = true,
            '|' => esc |= e.table,
            _ => {}
        }
        esc |= hazard == Some(k);
        // characters that cannot stand as themselves: line breaks in text, and
        // whitespace that a line would lose at its start
        if c == '\n' || c == '\r' || (k == 0 && line_start && (c == ' ' || c == '\t')) {
            out.push_str(&format!("&#{};", c as u32));
            continue;
        }
        if esc && c.is_ascii_punctuation() {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Text at the start of a line that would start a block: the offset (in chars)
/// of the character to escape.
fn line_start_hazard(rest: &str, after: Option<char>, continuation: bool) -> Option<usize> {
    let first = rest.chars().next().unwrap_or(' ');
    let n2 = rest.chars().nth(1).or(after);
    let spaced = |c: Option<char>| c.is_none_or(|c| c == ' ' || c == '\t');
    let line = rest.trim_end();
    let only = |set: &str| !line.is_empty() && line.chars().all(|c| set.contains(c));
    let hit = match first {
        '#' => {
            let run = rest.chars().take_while(|&c| c == '#').count();
            run <= 6 && spaced(rest.chars().nth(run).or(if run == rest.chars().count() { after } else { None }))
        }
        '>' => true,
        '-' | '+' | '*' => spaced(n2) || (first != '+' && only(&format!("{first} \t"))) || (continuation && first == '-' && only("- \t")),
        '=' => continuation && only("= \t"),
        '0'..='9' => {
            let d = rest.chars().take_while(char::is_ascii_digit).count();
            let hit = d <= 9 && matches!(rest.chars().nth(d), Some('.' | ')')) && spaced(rest.chars().nth(d + 1).or(after));
            return hit.then_some(d);
        }
        _ => continuation && rest.contains('|') && only("|-: \t") && rest.contains('-'),
    };
    hit.then_some(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn esc(s: &str) -> String {
        escape(s, None, None, true, Esc { level: 1, ..Default::default() })
    }
    #[test]
    fn minimal() {
        assert_eq!(esc("snake_case and 2 * 3"), "snake_case and 2 * 3");
        assert_eq!(esc("*stars*"), "\\*stars\\*");
        assert_eq!(esc("# not heading"), "\\# not heading");
        assert_eq!(esc("#tag"), "#tag");
        assert_eq!(esc("see www.example.com"), "see www\\.example.com");
        assert_eq!(esc("bob@example.com"), "bob\\@example.com");
        assert_eq!(esc("AT&T &amp;"), "AT&T \\&amp;");
        assert_eq!(esc("x < y > z"), "x < y > z");
        assert_eq!(esc("C:\\dir"), "C:\\dir");
    }
}
