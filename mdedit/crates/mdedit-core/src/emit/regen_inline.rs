//! Tier B for inline content (§4.5): the serializer. Style comes from the hints on nodes and marks,
//! then from the document profile. Literal text is written unescaped and flagged, so that
//! `escape::settle` can add exactly the escapes the parser needs.

use crate::arena::StyleProfile;
use crate::emit::escape::Pieces;
use crate::guard::normalize::{mark_rank, Current};
use crate::model::doc::{DocNode, Mark};
use crate::parse::events::normalize_label;
use crate::parse::{autolink, html_pair};
use serde_json::Value;

pub struct InlineStyle<'a> {
    pub profile: &'a StyleProfile,
    pub cur: &'a Current,
    /// Continuation prefix written after every line break.
    pub prefix: &'a str,
    /// Table cell: `|` is always escaped, a hard break is `<br>`, a soft break a space.
    pub in_table: bool,
    /// The block cannot hold a line break (ATX heading): breaks are written as a space.
    pub one_line: bool,
    /// Level 3: inline links instead of reference links.
    pub defensive: bool,
}

/// Writes prepared inline content (see `normalize::prep_inline`).
pub fn write_inline(nodes: &[DocNode], st: &InlineStyle<'_>, p: &mut Pieces) {
    let mut active: Vec<(Mark, String)> = Vec::new(); // open marks with their closing text
    let mut i = 0;
    while i < nodes.len() {
        let n = &nodes[i];
        let wanted: Vec<&Mark> = n.marks.iter().filter(|m| m.ty != "code").collect();
        let keep = active.iter().take_while(|(m, _)| wanted.contains(&m)).count();
        close(&mut active, keep, p);
        let run_len = |m: &Mark| nodes[i..].iter().take_while(|x| x.marks.contains(m)).count();
        let mut to_open: Vec<&Mark> = wanted.iter().filter(|m| !active.iter().any(|(a, _)| a == **m)).copied().collect();
        to_open.sort_by_key(|m| (std::cmp::Reverse(run_len(m)), mark_rank(&m.ty)));
        let mut consumed = false;
        for m in to_open {
            let len = run_len(m);
            if m.ty == "link" && !st.defensive {
                if let Some(literal) = autolink_literal(m, &nodes[i..i + len]) {
                    p.raw(&literal);
                    i += len;
                    consumed = true;
                    break;
                }
            }
            let after = nodes.get(i + len).and_then(|x| if x.is_text() { x.txt().chars().next() } else { None });
            let (open, shut) = delimiters(m, st, p.last_char(), after, &nodes[i..i + len]);
            p.raw(&open);
            active.push((m.clone(), shut));
        }
        if consumed {
            continue;
        }
        write_leaf(n, st, p);
        i += 1;
    }
    close(&mut active, 0, p);
}

fn close(active: &mut Vec<(Mark, String)>, keep: usize, p: &mut Pieces) {
    while active.len() > keep {
        let (_, shut) = active.pop().expect("open mark");
        p.raw(&shut);
    }
}

fn is_word(c: Option<char>) -> bool {
    c.is_some_and(char::is_alphanumeric)
}

/// Opening and closing text of a mark around `run`.
fn delimiters(m: &Mark, st: &InlineStyle<'_>, before: Option<char>, after: Option<char>, run: &[DocNode]) -> (String, String) {
    let tag = |t: &str| (format!("<{t}>"), format!("</{t}>"));
    match m.ty.as_str() {
        "em" | "strong" => {
            let hinted = m.str("delim").chars().next();
            let profile = if m.ty == "em" { st.profile.em } else { st.profile.strong };
            // Intraword emphasis always uses `*` (B11).
            let c = if is_word(before) || is_word(after) { '*' } else { hinted.unwrap_or(profile) };
            let d = c.to_string().repeat(if m.ty == "em" { 1 } else { 2 });
            (d.clone(), d)
        }
        "strike" => {
            let d = "~".repeat(m.attrs.get("tildes").and_then(Value::as_u64).filter(|n| *n == 1).map_or(2, |_| 1));
            (d.clone(), d)
        }
        "underline" => tag(if m.str("tag") == "u" { "u" } else { "ins" }),
        "sub" => tag("sub"),
        "sup" => tag("sup"),
        "html_span" => (m.str("open").to_string(), format!("</{}>", m.str("tag"))),
        "link" => ("[".to_string(), link_close(m, st, run)),
        _ => (String::new(), String::new()),
    }
}

/// `<url>` or the bare literal for a link whose text is its own destination; `None` otherwise.
fn autolink_literal(m: &Mark, run: &[DocNode]) -> Option<String> {
    let form = m.str("form");
    let [only] = run else { return None };
    if !(form == "autolink" || form == "bare") || !only.is_text() || only.marks.len() != 1 {
        return None;
    }
    let (text, href) = (only.txt(), m.str("href"));
    if form == "bare" {
        let found = autolink::find(text);
        if matches!(&found[..], [l] if l.start == 0 && l.end == text.len() && l.href == href) {
            return Some(text.to_string());
        }
    }
    // `<…>` is an autolink only for an absolute URI (a scheme of 2–32 characters) or an e-mail address.
    let scheme = text.split_once(':').is_some_and(|(s, _)| {
        (2..=32).contains(&s.len()) && s.starts_with(|c: char| c.is_ascii_alphabetic()) && s.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
    });
    let plain = !text.contains(|c: char| c.is_whitespace() || c.is_control() || c == '<' || c == '>') && !text.is_empty();
    let uri = scheme && href == text;
    let mail = !scheme && href.strip_prefix("mailto:") == Some(text) && matches!(&autolink::find(text)[..], [l] if l.start == 0 && l.end == text.len());
    (plain && (uri || mail)).then(|| format!("<{text}>"))
}

fn link_close(m: &Mark, st: &InlineStyle<'_>, run: &[DocNode]) -> String {
    let (href, title, label) = (m.str("href"), m.str("title"), m.str("label"));
    let resolves = !label.is_empty() && st.cur.defs.get(&normalize_label(label)).is_some_and(|d| d.0 == href && d.1 == title);
    if resolves && !st.defensive && matches!(m.str("form"), "full" | "collapsed" | "shortcut") {
        let text: String = run.iter().map(DocNode::txt).collect();
        let same = run.iter().all(|n| n.is_text() && n.marks.len() == 1) && normalize_label(&text) == normalize_label(label);
        return match (m.str("form"), same) {
            ("collapsed", true) => "][]".into(),
            ("shortcut", true) => "]".into(),
            _ => format!("][{label}]"),
        };
    }
    format!("]({})", destination(href, title))
}

/// `url "title"` as it stands inside the parentheses of an inline link or image.
pub fn destination(href: &str, title: &str) -> String {
    let balanced = {
        let mut depth = 0i32;
        href.chars().all(|c| {
            depth += (c == '(') as i32 - (c == ')') as i32;
            depth >= 0
        }) && depth == 0
    };
    let plain = !href.is_empty() && balanced && !href.contains(|c: char| c.is_whitespace() || c.is_control() || c == '<' || c == '>');
    let mut out = if plain { href.replace('\\', "\\\\") } else { format!("<{}>", href.replace('\\', "\\\\").replace('<', "\\<").replace('>', "\\>")) };
    if !title.is_empty() {
        out.push_str(&format!(" \"{}\"", title.replace('\\', "\\\\").replace('"', "\\\"")));
    }
    out
}

/// Nothing has been written on the current line yet (the last thing written was a line break).
fn at_line_start(p: &Pieces, st: &InlineStyle<'_>) -> bool {
    p.s.strip_suffix(st.prefix).is_some_and(|s| s.ends_with('\n'))
}

fn write_leaf(n: &DocNode, st: &InlineStyle<'_>, p: &mut Pieces) {
    match n.ty.as_str() {
        "text" if n.has_mark("code") => p.raw(&code_span(n, st)),
        "text" => {
            for c in n.txt().chars() {
                match c {
                    // Every no-break space Tier B writes is `&nbsp;` (B5).
                    '\u{a0}' => p.raw("&nbsp;"),
                    '|' if st.in_table => {
                        p.pre.insert(p.s.len());
                        p.lit("|");
                    }
                    _ => p.lit(c.encode_utf8(&mut [0; 4])),
                }
            }
        }
        "softbreak" if st.in_table || st.one_line => p.raw(" "),
        // A soft break directly after another break would be a blank line: it is not written.
        "softbreak" if at_line_start(p, st) => {}
        "softbreak" => p.raw(&format!("\n{}", st.prefix)),
        "hard_break" if st.in_table => p.raw("<br>"),
        "hard_break" if st.one_line => p.raw(" "),
        "hard_break" => {
            let spaces = match n.str("style") {
                "html" => return p.raw("<br>"),
                // Two spaces on a line of their own are a blank line; a backslash is a break.
                _ if at_line_start(p, st) => false,
                "spaces" => true,
                "backslash" => false,
                _ => st.profile.break_spaces,
            };
            p.raw(&format!("{}\n{}", if spaces { "  " } else { "\\" }, st.prefix));
        }
        "image" => p.raw(&image(n, st.cur)),
        "math_inline" => {
            let tex = n.str("tex");
            p.raw(&match (n.flag("display"), n.str("form")) {
                (true, _) => format!("$${tex}$$"),
                (false, "code") => format!("$`{tex}`$"),
                _ => format!("${tex}$"),
            });
        }
        "footnote_ref" => p.raw(&format!("[^{}]", n.str("label"))),
        "html_inline" => p.raw(n.str("src")),
        _ => {}
    }
}

/// The source of an inline atom that can be replaced in place (Tier A): an image, a formula, a
/// footnote reference or raw inline HTML.
pub fn atom_text(n: &DocNode) -> Option<String> {
    matches!(n.ty.as_str(), "image" | "math_inline" | "footnote_ref" | "html_inline").then(|| {
        let mut p = Pieces::default();
        let (profile, cur) = (StyleProfile::default(), Current::default());
        write_leaf(n, &InlineStyle { profile: &profile, cur: &cur, prefix: "", in_table: false, one_line: false, defensive: false }, &mut p);
        p.s
    })
}

fn code_span(n: &DocNode, st: &InlineStyle<'_>) -> String {
    let text = n.txt();
    let mut longest = 0;
    let mut run = 0;
    for c in text.chars() {
        run = if c == '`' { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    let hinted = n.marks.iter().find(|m| m.ty == "code").and_then(|m| m.attrs.get("ticks")).and_then(Value::as_u64).unwrap_or(1) as usize;
    let ticks = "`".repeat(if hinted > longest { hinted.max(1) } else { longest + 1 });
    let pad = text.starts_with('`') || text.ends_with('`') || (text.starts_with(' ') && text.ends_with(' ') && !text.trim().is_empty());
    let body = if st.in_table { text.replace('|', "\\|") } else { text.to_string() };
    let pad = if pad { " " } else { "" };
    format!("{ticks}{pad}{body}{pad}{ticks}")
}

/// An image: `![alt](src "title")`, or `<img>` when it has a width or attributes MDEdit does not manage (B16).
pub fn image(n: &DocNode, cur: &Current) -> String {
    let (src, alt, title) = (n.str("src"), n.str("alt"), n.str("title"));
    let width = n.attrs.get("width").and_then(Value::as_u64);
    let raw = n.str("raw");
    let old = if n.str("form") == "html" { html_pair::parse_tag(raw) } else { None };
    let unmanaged = old.as_ref().is_some_and(|t| t.attrs.iter().any(|a| !matches!(a.0.as_str(), "src" | "alt" | "width" | "title")));
    // A reference-style image keeps its source while its label resolves to the same target (as links do, B12).
    let resolves = cur.defs.get(&normalize_label(n.str("label"))).is_some_and(|d| d.0 == src && d.1 == title);
    if n.str("form") == "ref" && !raw.is_empty() && resolves {
        return raw.to_string();
    }
    if width.is_none() && !unmanaged {
        let alt: String = alt.chars().flat_map(|c| "\\[]*_`<".contains(c).then_some('\\').into_iter().chain([c])).collect();
        return format!("![{alt}]({})", destination(src, title));
    }
    // Managed attributes first, in the order src, alt, width, title; the others keep their text.
    let mut out = format!("<img src=\"{}\" alt=\"{}\"", html_pair::encode_attr(src), html_pair::encode_attr(alt));
    if let Some(w) = width {
        out.push_str(&format!(" width=\"{w}\""));
    }
    if !title.is_empty() {
        out.push_str(&format!(" title=\"{}\"", html_pair::encode_attr(title)));
    }
    for (k, v) in old.iter().flat_map(|t| &t.attrs).filter(|a| !matches!(a.0.as_str(), "src" | "alt" | "width" | "title")) {
        out.push_str(&if v.is_empty() { format!(" {k}") } else { format!(" {k}=\"{}\"", html_pair::encode_attr(v)) });
    }
    out.push('>');
    out
}
