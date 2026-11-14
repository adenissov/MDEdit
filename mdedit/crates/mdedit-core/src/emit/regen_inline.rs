//! Tier B: inline regeneration (§4.5). Marks open and close around runs of
//! nodes; delimiters come from the marks' hints, else from the style profile.

use super::escape::{Esc, escape};
use crate::arena::{Defs, Style, norm_label};
use crate::model::{Mark, Node, mark_rank};
use crate::parse::autolink;

pub struct InlCx<'a> {
    pub defs: &'a Defs,
    pub style: &'a Style,
    pub esc: Esc,
    /// Level 0: text is written without escapes (kept when it reads back, regen_block.rs).
    pub raw: bool,
}

struct Open {
    mark: Mark,
    close: String,
    raw: bool,
}

/// Marks that write the same syntax: hint attributes aside, except a link's target.
fn same_mark(a: &Mark, b: &Mark) -> bool {
    a.ty == b.ty && (a.ty != "link" || (a.str_attr("href") == b.str_attr("href") && a.opt_str("title") == b.opt_str("title")))
}

fn emphasis(m: &Mark) -> bool {
    matches!(m.ty.as_str(), "em" | "strong" | "strike")
}

fn first_char(n: Option<&Node>) -> Option<char> {
    match n {
        Some(n) if n.is_text() => n.text.as_deref().and_then(|t| t.chars().next()),
        Some(n) if n.ty == "softbreak" || n.ty == "hard_break" => None,
        Some(_) => Some('x'),
        None => None,
    }
}

fn span_text(nodes: &[Node]) -> String {
    nodes.iter().filter_map(|n| n.text.as_deref()).collect()
}

/// Writes inline content. Line breaks are '\n'; the block writer adds prefixes.
pub fn inlines(nodes: &[Node], cx: &InlCx) -> String {
    let mut out = String::new();
    let mut open: Vec<Open> = Vec::new();
    let is_break = |n: &Node| n.ty == "softbreak" || n.ty == "hard_break";
    let marks_of: Vec<Vec<Mark>> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| {
            let mut m = n.marks.clone();
            if is_break(n) {
                // marks on a line break are invisible: it keeps only those that go on
                // around it, and never code (a code span cannot hold a line break)
                let before = nodes[..i].iter().rev().find(|k| !is_break(k));
                let after = nodes[i + 1..].iter().find(|k| !is_break(k));
                let on = |k: Option<&Node>, x: &Mark| k.is_some_and(|k| k.marks.iter().any(|y| y == x));
                m.retain(|x| x.ty != "code" && on(before, x) && on(after, x));
            }
            m.sort_by_key(|x| mark_rank(&x.ty));
            m
        })
        .collect();
    let has = |ms: &[Mark], m: &Mark| ms.iter().any(|x| same_mark(x, m));
    // a trailing hard break cannot be written
    let end = nodes.iter().rposition(|n| n.ty != "hard_break" || n.str_attr("style") == "html").map_or(0, |p| p + 1);
    for i in 0..end {
        let node = &nodes[i];
        let marks = &marks_of[i];
        let keep = open.iter().take_while(|o| has(marks, &o.mark)).count();
        while open.len() > keep {
            close_top(&mut out, &mut open);
        }
        let mut new: Vec<Mark> = marks.iter().filter(|m| !open.iter().any(|o| same_mark(&o.mark, m))).cloned().collect();
        let mut text = node.text.as_deref().unwrap_or("");
        if node.is_text() && new.iter().any(emphasis) {
            let ws = text.len() - text.trim_start().len();
            out.push_str(&text[..ws]);
            text = &text[ws..];
        }
        // the mark that lasts longest opens first, so that it encloses the others; code
        // is always innermost (its content is literal); on a tie a link goes inside the
        // other marks (its label is its text)
        let span_end = |m: &Mark| (i..nodes.len()).take_while(|&k| has(&marks_of[k], m)).last().unwrap_or(i);
        let tie = |t: &str| if t == "link" { 90 } else { mark_rank(t) };
        new.sort_by_key(|m| (m.ty == "code", std::cmp::Reverse(span_end(m)), tie(&m.ty)));
        for m in new {
            let j = span_end(&m);
            let o = open_mark(&m, &nodes[i..=j], nodes.get(j + 1), &out, cx);
            out.push_str(&o.0);
            open.push(Open { mark: m, close: o.1, raw: o.2 });
        }
        let in_link = open.iter().any(|o| o.mark.ty == "link");
        match node.ty.as_str() {
            "text" => {
                let code = open.iter().any(|o| o.mark.ty == "code");
                if code && cx.esc.table {
                    out.push_str(&text.replace('|', "\\|"));
                } else if open.iter().any(|o| o.raw) {
                    out.push_str(text);
                } else {
                    let s = if cx.raw {
                        text.to_string()
                    } else {
                        let before = out.chars().next_back().filter(|&c| c != '\n');
                        let line_start = !cx.esc.table && (out.is_empty() || out.ends_with('\n'));
                        let esc = Esc { link_text: in_link, continuation: !out.is_empty(), ..cx.esc };
                        escape(text, before, first_char(nodes.get(i + 1)), line_start, esc)
                    };
                    // B5: every no-break space MDEdit writes is an entity
                    out.push_str(&s.replace('\u{a0}', "&nbsp;"));
                }
            }
            "softbreak" => {
                if cx.esc.table {
                    out.push(' ');
                } else {
                    let t = out.trim_end_matches([' ', '\t']).len();
                    out.truncate(t);
                    out.push('\n');
                }
            }
            "hard_break" => {
                let style = node.str_attr("style");
                if cx.esc.table || style == "html" {
                    out.push_str(if style == "html" { node.str_attr("raw") } else { "<br>" });
                } else {
                    let raw = node.str_attr("raw");
                    out.push_str(if raw.is_empty() { cx.style.hard_break } else { raw });
                    out.push('\n');
                }
            }
            "image" => out.push_str(&image(node, cx)),
            "math_inline" => {
                let tex = node.str_attr("tex");
                if node.bool_attr("display") == Some(true) {
                    out.push_str(&format!("$${tex}$$"));
                } else if node.str_attr("form") == "code" {
                    out.push_str(&format!("$`{tex}`$"));
                } else {
                    out.push_str(&format!("${tex}$"));
                }
            }
            "footnote_ref" => out.push_str(&format!("[^{}]", node.str_attr("label"))),
            "html_inline" => out.push_str(node.str_attr("src")),
            _ => {}
        }
    }
    while !open.is_empty() {
        close_top(&mut out, &mut open);
    }
    out
}

fn close_top(out: &mut String, open: &mut Vec<Open>) {
    let o = open.pop().unwrap();
    if emphasis(&o.mark) {
        let t = out.trim_end_matches([' ', '\t']).len();
        let ws = out[t..].to_string();
        out.truncate(t);
        out.push_str(&o.close);
        out.push_str(&ws);
    } else {
        out.push_str(&o.close);
    }
}

/// (opening, closing, raw content) for a mark over `span`.
fn open_mark(m: &Mark, span: &[Node], next: Option<&Node>, out: &str, cx: &InlCx) -> (String, String, bool) {
    let before = out.chars().next_back();
    let after = first_char(next);
    let word = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
    let intraword = word(before) || word(after);
    match m.ty.as_str() {
        "em" | "strong" => {
            let hinted = m.str_attr("delim").chars().next().unwrap_or(if m.ty == "em" { cx.style.em } else { cx.style.strong });
            let c = if hinted == '_' && intraword { '*' } else { hinted };
            let d = if m.ty == "em" { c.to_string() } else { format!("{c}{c}") };
            (d.clone(), d, false)
        }
        "strike" => {
            let n = m.attrs.get("tildes").and_then(|v| v.as_u64()).unwrap_or(2).clamp(1, 2) as usize;
            let d = "~".repeat(n);
            (d.clone(), d, false)
        }
        "code" => {
            let t = span_text(span);
            let longest = t.split(|c| c != '`').map(str::len).max().unwrap_or(0);
            let hint = m.attrs.get("ticks").and_then(|v| v.as_u64()).unwrap_or(1) as usize;
            let ticks = "`".repeat(hint.max(longest + 1).max(1));
            let pad = t.starts_with('`') || t.ends_with('`') || (t.starts_with(' ') && t.ends_with(' ') && t.trim() != "");
            let p = if pad { " " } else { "" };
            (format!("{ticks}{p}"), format!("{p}{ticks}"), true)
        }
        "link" => link(m, span, before, cx),
        "underline" => {
            let tag = if m.str_attr("tag") == "u" { "u" } else { "ins" };
            (format!("<{tag}>"), format!("</{tag}>"), false)
        }
        "sub" | "sup" => (format!("<{}>", m.ty), format!("</{}>", m.ty), false),
        _ => (String::new(), String::new(), false),
    }
}

fn link(m: &Mark, span: &[Node], before: Option<char>, cx: &InlCx) -> (String, String, bool) {
    let href = m.str_attr("href");
    let text = span_text(span);
    let plain = span.len() == 1 && span[0].is_text() && span[0].marks.len() == 1;
    match m.str_attr("form") {
        "autolink" | "bare" if plain => {
            let same = text == href || format!("mailto:{text}") == href;
            if m.str_attr("form") == "bare" && autolink::find(&text, before).iter().any(|(a, b, h)| *a == 0 && *b == text.len() && h == href) {
                return (String::new(), String::new(), true);
            }
            if same && autolink_syntax(&text) {
                return ("<".into(), ">".into(), true);
            }
        }
        form @ ("full" | "collapsed" | "shortcut") => {
            let label = m.str_attr("label");
            if cx.defs.contains_key(&norm_label(label)) {
                // the short forms name the label by their source text: plain text only
                let same = norm_label(&text) == norm_label(label) && span.iter().all(|n| n.is_text() && n.marks.len() == 1);
                let close = match form {
                    "collapsed" if same => "][]".to_string(),
                    "shortcut" if same => "]".to_string(),
                    _ => format!("][{label}]"),
                };
                return ("[".into(), close, false);
            }
        }
        _ => {}
    }
    ("[".into(), format!("]({})", dest_title(href, m.opt_str("title"))), false)
}

/// CommonMark autolink syntax: `scheme:…` or an e-mail address, no spaces or `<>`.
fn autolink_syntax(t: &str) -> bool {
    if t.is_empty() || t.contains(|c: char| c.is_whitespace() || c.is_control() || c == '<' || c == '>') {
        return false;
    }
    match t.find(':') {
        Some(i) if (2..=32).contains(&i) && t.starts_with(|c: char| c.is_ascii_alphabetic()) && t[..i].chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)) => true,
        _ => t.split_once('@').is_some_and(|(l, d)| !l.is_empty() && !d.is_empty() && !d.contains('@') && d.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')),
    }
}

pub fn dest_title(href: &str, title: Option<&str>) -> String {
    let mut depth = 0i32;
    let balanced = href.chars().all(|c| {
        depth += match c {
            '(' => 1,
            ')' => -1,
            _ => 0,
        };
        depth >= 0
    }) && depth == 0;
    // a backslash before punctuation would be read as an escape
    let href_esc = href.replace('\\', "\\\\");
    let mut s = if href.is_empty() || href.contains(|c: char| c.is_whitespace() || c.is_control() || c == '<') || !balanced {
        format!("<{}>", href_esc.replace('<', "\\<").replace('>', "\\>"))
    } else {
        href_esc
    };
    if let Some(t) = title.filter(|t| !t.is_empty()) {
        s.push_str(&format!(" \"{}\"", t.replace('\\', "\\\\").replace('"', "\\\"")));
    }
    s
}

fn attr_escape(v: &str) -> String {
    v.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

/// An image: Markdown form, or `<img>` when it has a width (B16, IMG-4, IMG-5).
pub fn image(n: &Node, cx: &InlCx) -> String {
    let src = n.str_attr("src");
    let alt = n.str_attr("alt");
    let title = n.opt_str("title");
    let width = n.int_attr("width");
    let raw = n.str_attr("raw");
    if n.str_attr("form") == "html" && !raw.is_empty() && super::regen_inline::extra_attrs(raw) {
        return patch_img(raw, src, alt, width, title);
    }
    if let Some(w) = width {
        if n.str_attr("form") == "html" && !raw.is_empty() {
            return patch_img(raw, src, alt, Some(w), title);
        }
        let t = title.map(|t| format!(" title=\"{}\"", attr_escape(t))).unwrap_or_default();
        return format!("<img src=\"{}\" alt=\"{}\" width=\"{w}\"{t}>", attr_escape(src), attr_escape(alt));
    }
    if n.str_attr("form") == "ref" {
        let label = n.str_attr("label");
        if let Some((h, t)) = cx.defs.get(&norm_label(label))
            && h == src
            && t == title.unwrap_or("")
        {
            return format!("![{}][{label}]", escape_alt(alt));
        }
    }
    format!("![{}]({})", escape_alt(alt), dest_title(src, title))
}

fn escape_alt(a: &str) -> String {
    let mut s = String::new();
    for c in a.chars() {
        if matches!(c, '[' | ']' | '\\' | '`' | '*' | '_' | '<' | '!' | '&') {
            s.push('\\');
        }
        s.push(c);
    }
    s
}

/// True when an `<img>` tag carries attributes MDEdit does not manage.
pub fn extra_attrs(raw: &str) -> bool {
    crate::parse::inline::tag_attrs(raw, "img").is_some_and(|a| a.iter().any(|(k, _)| !["src", "alt", "width", "title"].contains(&k.as_str())))
}

/// Rewrites only the managed attributes of an `<img>` tag; the others keep their
/// bytes and order (B16).
fn patch_img(raw: &str, src: &str, alt: &str, width: Option<i64>, title: Option<&str>) -> String {
    let mut tag = raw.to_string();
    let w = width.map(|w| w.to_string());
    for (name, value, after) in [("src", Some(src.to_string()), "img"), ("alt", Some(alt.to_string()), "src"), ("width", w, "alt"), ("title", title.map(str::to_string), "width")] {
        tag = set_attr(&tag, name, value.as_deref(), after);
    }
    tag
}

/// Byte span (start of name .. end of value) of attribute `name` in a tag.
fn attr_span(tag: &str, name: &str) -> Option<(usize, usize, usize, usize)> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(p) = lower[from..].find(name) {
        let s = from + p;
        let before_ok = lower[..s].ends_with(char::is_whitespace);
        let rest = &lower[s + name.len()..];
        let eq = rest.len() - rest.trim_start().len();
        if before_ok && rest.trim_start().starts_with('=') {
            let vstart0 = s + name.len() + eq + 1;
            let vs = vstart0 + (tag[vstart0..].len() - tag[vstart0..].trim_start().len());
            let q = tag[vs..].chars().next()?;
            let (vstart, vend) = if q == '"' || q == '\'' {
                let e = tag[vs + 1..].find(q)? + vs + 1;
                (vs + 1, e)
            } else {
                let e = tag[vs..].find(|c: char| c.is_whitespace() || c == '>').map_or(tag.len(), |e| vs + e);
                (vs, e)
            };
            let full_end = if q == '"' || q == '\'' { vend + 1 } else { vend };
            return Some((s, vstart, vend, full_end));
        }
        from = s + name.len();
    }
    None
}

fn set_attr(tag: &str, name: &str, value: Option<&str>, after: &str) -> String {
    match (attr_span(tag, name), value) {
        (Some((_, vs, ve, _)), Some(v)) => {
            if decode(&tag[vs..ve]) == v {
                return tag.to_string();
            }
            format!("{}{}{}", &tag[..vs], attr_escape(v), &tag[ve..])
        }
        (Some((s, _, _, e)), None) => {
            let s = tag[..s].trim_end().len();
            format!("{}{}", &tag[..s], &tag[e..])
        }
        (None, Some(v)) => {
            let at = if after == "img" { 4 } else { attr_span(tag, after).map_or_else(|| tag.trim_end_matches(['>', '/', ' ']).len(), |x| x.3) };
            format!("{} {}=\"{}\"{}", &tag[..at], name, attr_escape(v), &tag[at..])
        }
        (None, None) => tag.to_string(),
    }
}

fn decode(v: &str) -> String {
    v.replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}
