//! `equivalent_to` (TEST-CONTRACT §6): the GitHub-dialect reference renderer.
//!
//! 1. Front matter is cut off by the B14 rule and compared byte for byte.
//! 2. The rest is rendered by `comrak` 0.59.0 with its GitHub options (tables,
//!    strikethrough, autolinks, task lists, footnotes, `$` and `` $`…`$ ``/```` ```math ````
//!    math, raw HTML passed through). `pulldown-cmark` is never used.
//! 3. Where comrak departs from B15 (alerts) and B16 (a lone `<img>` read as an
//!    image), both sides are rendered by the same B15/B16 rule, applied on the
//!    comrak tree: comrak's own alert extension is off, and a top-level quote
//!    whose first line is exactly `[!TYPE]` (case-insensitive, nothing after it,
//!    the space after `>` optional) becomes an alert; an HTML block that is a
//!    single `<img>` of the form MDEdit writes becomes a paragraph holding it.
//! 4. The HTML is normalized: attributes sorted, line endings LF, whitespace
//!    between tags collapsed (removed next to a block-level tag, one space
//!    between inline tags), not inside `pre`, `code` or text; inside a math
//!    element (one with a `data-math-style` attribute) the leading and trailing
//!    whitespace of the content is removed.

use comrak::nodes::{AlertType, Ast, AstNode, NodeAlert, NodeValue};
use comrak::{Arena, Options};
use std::cell::RefCell;

/// Splits off front matter by B14: the text starts with a line that is exactly
/// `---`, and a later line is exactly `---` or `...`. Returns (front matter
/// including its closing line's ending, rest).
pub fn split_front_matter(text: &str) -> (Option<&str>, &str) {
    let lines = crate::encoding::split_lines(text.as_bytes(), crate::encoding::Unit::Byte);
    let content = |l: &[u8], e: crate::encoding::Eol| -> Vec<u8> {
        let cut = match e {
            crate::encoding::Eol::CrLf => 2,
            crate::encoding::Eol::Lf | crate::encoding::Eol::Cr => 1,
            crate::encoding::Eol::None => 0,
        };
        l[..l.len() - cut].to_vec()
    };
    let Some(&(first, e0)) = lines.first() else { return (None, text) };
    if content(first, e0) != b"---" || e0 == crate::encoding::Eol::None {
        return (None, text);
    }
    let mut end = first.len();
    for &(l, e) in &lines[1..] {
        end += l.len();
        let c = content(l, e);
        if c == b"---" || c == b"..." {
            return (Some(&text[..end]), &text[end..]);
        }
    }
    (None, text)
}

pub fn comrak_options() -> Options<'static> {
    let mut o = Options::default();
    o.extension.table = true;
    o.extension.strikethrough = true;
    o.extension.autolink = true;
    o.extension.tasklist = true;
    o.extension.footnotes = true;
    o.extension.math_dollars = true;
    o.extension.math_code = true;
    // B15 is applied by `apply_b15` on the tree instead of comrak's alerts.
    o.extension.alerts = false;
    o.render.r#unsafe = true;
    o
}

/// The normalized reference rendering of a Markdown text (front matter excluded).
pub fn render_body(body: &str) -> String {
    let arena = Arena::new();
    let opts = comrak_options();
    let root = comrak::parse_document(&arena, body, &opts);
    apply_b15(&arena, root, body);
    apply_b16(&arena, root);
    let mut html = String::new();
    comrak::format_html(root, &opts, &mut html).expect("formatting to a String cannot fail");
    normalize_html(&html)
}

/// Front matter (verbatim) and the normalized HTML of the rest.
pub fn reference(text: &str) -> (Option<String>, String) {
    let (fm, rest) = split_front_matter(text);
    (fm.map(str::to_string), render_body(rest))
}

fn alert_type(s: &str) -> Option<AlertType> {
    match s.to_ascii_lowercase().as_str() {
        "note" => Some(AlertType::Note),
        "tip" => Some(AlertType::Tip),
        "important" => Some(AlertType::Important),
        "warning" => Some(AlertType::Warning),
        "caution" => Some(AlertType::Caution),
        _ => None,
    }
}

/// The source lines of `text` as comrak numbers them (CRLF, CR, LF end a line).
fn source_lines(text: &str) -> Vec<&str> {
    crate::encoding::split_lines(text.as_bytes(), crate::encoding::Unit::Byte)
        .into_iter()
        .map(|(l, e)| {
            let cut = match e {
                crate::encoding::Eol::CrLf => 2,
                crate::encoding::Eol::None => 0,
                _ => 1,
            };
            std::str::from_utf8(&l[..l.len() - cut]).unwrap_or("")
        })
        .collect()
}

/// B15 on the comrak tree (alerts extension off): see the module comment.
pub fn apply_b15<'a>(arena: &'a Arena<'a>, root: &'a AstNode<'a>, text: &str) {
    let lines = source_lines(text);
    let quotes: Vec<&'a AstNode<'a>> =
        root.children().filter(|n| matches!(n.data.borrow().value, NodeValue::BlockQuote)).collect();
    for q in quotes {
        let Some(para) = q.first_child() else { continue };
        if !matches!(para.data.borrow().value, NodeValue::Paragraph) {
            continue;
        }
        let pos = para.data.borrow().sourcepos.start;
        let Some(line) = lines.get(pos.line.wrapping_sub(1)) else { continue };
        let col = pos.column.saturating_sub(1).min(line.len());
        let Some(raw) = line.get(col..) else { continue };
        let raw = raw.trim_matches(|c| c == ' ' || c == '\t');
        let Some(inner) = raw.strip_prefix("[!").and_then(|r| r.strip_suffix(']')) else { continue };
        let Some(t) = alert_type(inner) else { continue };
        // drop the inlines of the marker line and the line break after it
        loop {
            let Some(c) = para.first_child() else { break };
            let is_break = matches!(c.data.borrow().value, NodeValue::SoftBreak | NodeValue::LineBreak);
            c.detach();
            if is_break {
                break;
            }
        }
        if para.first_child().is_none() {
            para.detach();
        }
        let start = q.data.borrow().sourcepos;
        let alert = arena.alloc(AstNode::new(RefCell::new(Ast::new_with_sourcepos(
            NodeValue::Alert(Box::new(NodeAlert { alert_type: t, title: None, multiline: false, fence_length: 0, fence_offset: 0 })),
            start,
        ))));
        let children: Vec<_> = q.children().collect();
        for c in children {
            c.detach();
            alert.append(c);
        }
        q.insert_before(alert);
        q.detach();
    }
}

/// B16 on the comrak tree: an HTML block that is a single `<img>` with the
/// attributes MDEdit writes (`src`, `alt`, `width`, optionally `title`) is
/// read as a paragraph holding that image.
pub fn apply_b16<'a>(arena: &'a Arena<'a>, root: &'a AstNode<'a>) {
    let blocks: Vec<&'a AstNode<'a>> = root.descendants().filter(|n| matches!(n.data.borrow().value, NodeValue::HtmlBlock(_))).collect();
    for b in blocks {
        let literal = match &b.data.borrow().value {
            NodeValue::HtmlBlock(h) => h.literal.clone(),
            _ => continue,
        };
        if !is_mdedit_img(literal.trim_end_matches(['\r', '\n'])) {
            continue;
        }
        let pos = b.data.borrow().sourcepos;
        let p = arena.alloc(AstNode::new(RefCell::new(Ast::new_with_sourcepos(NodeValue::Paragraph, pos))));
        let img = arena.alloc(AstNode::new(RefCell::new(Ast::new_with_sourcepos(
            NodeValue::HtmlInline(literal.trim_end_matches(['\r', '\n']).to_string()),
            pos,
        ))));
        p.append(img);
        b.insert_before(p);
        b.detach();
    }
}

fn is_mdedit_img(s: &str) -> bool {
    let toks = tokenize(s);
    if toks.len() != 1 {
        return false;
    }
    match &toks[0] {
        Tok::Start { name, attrs, .. } if name == "img" => {
            let mut names: Vec<&str> = attrs.iter().map(|(k, _)| k.as_str()).collect();
            names.sort_unstable();
            names == ["alt", "src", "width"] || names == ["alt", "src", "title", "width"]
        }
        _ => false,
    }
}

// ---- HTML normalization -----------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
enum Tok {
    Start { name: String, attrs: Vec<(String, Option<String>)> },
    End { name: String },
    /// Comments, doctypes, processing instructions, CDATA: kept verbatim.
    Other(String),
    Text(String),
}

const BLOCK_TAGS: &[&str] = &[
    "address", "article", "aside", "blockquote", "body", "br", "caption", "center", "col", "colgroup", "dd", "details", "dialog",
    "dir", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "frame", "frameset", "h1", "h2", "h3", "h4",
    "h5", "h6", "head", "header", "hr", "html", "iframe", "legend", "li", "link", "main", "menu", "menuitem", "nav", "noframes",
    "ol", "optgroup", "option", "p", "param", "pre", "script", "search", "section", "style", "summary", "table", "tbody", "td",
    "textarea", "tfoot", "th", "thead", "title", "tr", "track", "ul",
];

fn is_block(name: &str) -> bool {
    BLOCK_TAGS.contains(&name)
}

fn is_name_start(c: u8) -> bool {
    c.is_ascii_alphabetic()
}

/// A forgiving tokenizer: anything that is not a well-formed tag is text.
fn tokenize(s: &str) -> Vec<Tok> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut text_start = 0;
    let mut i = 0;
    let flush = |out: &mut Vec<Tok>, from: usize, to: usize| {
        if to > from {
            out.push(Tok::Text(s[from..to].to_string()));
        }
    };
    while i < b.len() {
        if b[i] != b'<' {
            i += 1;
            continue;
        }
        if let Some((tok, end)) = parse_markup(s, i) {
            flush(&mut out, text_start, i);
            out.push(tok);
            i = end;
            text_start = end;
        } else {
            i += 1;
        }
    }
    flush(&mut out, text_start, b.len());
    out
}

fn parse_markup(s: &str, at: usize) -> Option<(Tok, usize)> {
    let b = s.as_bytes();
    let rest = &s[at..];
    for (open, close) in [("<!--", "-->"), ("<![CDATA[", "]]>"), ("<?", "?>")] {
        if rest.starts_with(open) {
            let end = rest[open.len()..].find(close)? + open.len() + close.len();
            return Some((Tok::Other(rest[..end].to_string()), at + end));
        }
    }
    if rest.starts_with("<!") && rest.len() > 2 && b[at + 2].is_ascii_alphabetic() {
        let end = rest.find('>')? + 1;
        return Some((Tok::Other(rest[..end].to_string()), at + end));
    }
    let mut i = at + 1;
    let closing = b.get(i) == Some(&b'/');
    if closing {
        i += 1;
    }
    if !b.get(i).map(|c| is_name_start(*c)).unwrap_or(false) {
        return None;
    }
    let name_start = i;
    while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'-') {
        i += 1;
    }
    let name = s[name_start..i].to_ascii_lowercase();
    let ws = |i: &mut usize| {
        while *i < b.len() && b[*i].is_ascii_whitespace() {
            *i += 1;
        }
    };
    if closing {
        ws(&mut i);
        return if b.get(i) == Some(&b'>') { Some((Tok::End { name }, i + 1)) } else { None };
    }
    let mut attrs = Vec::new();
    loop {
        let before = i;
        ws(&mut i);
        match b.get(i) {
            None => return None,
            Some(b'>') => return Some((Tok::Start { name, attrs }, i + 1)),
            Some(b'/') if b.get(i + 1) == Some(&b'>') => return Some((Tok::Start { name, attrs }, i + 2)),
            _ => {}
        }
        if i == before {
            return None; // attributes must be separated by whitespace
        }
        let a0 = i;
        while i < b.len() && !b[i].is_ascii_whitespace() && !matches!(b[i], b'=' | b'>' | b'"' | b'\'' | b'<' | b'`') {
            if b[i] == b'/' && b.get(i + 1) == Some(&b'>') {
                break;
            }
            i += 1;
        }
        if i == a0 {
            return None;
        }
        let key = s[a0..i].to_ascii_lowercase();
        let mut j = i;
        ws(&mut j);
        if b.get(j) == Some(&b'=') {
            j += 1;
            ws(&mut j);
            let val = match b.get(j) {
                Some(q @ (b'"' | b'\'')) => {
                    let q = *q;
                    let end = s[j + 1..].find(q as char)? + j + 1;
                    let v = s[j + 1..end].to_string();
                    j = end + 1;
                    v
                }
                Some(_) => {
                    let v0 = j;
                    while j < b.len() && !b[j].is_ascii_whitespace() && !matches!(b[j], b'"' | b'\'' | b'=' | b'<' | b'>' | b'`') {
                        j += 1;
                    }
                    if j == v0 {
                        return None;
                    }
                    s[v0..j].to_string()
                }
                None => return None,
            };
            attrs.push((key, Some(val)));
            i = j;
        } else {
            attrs.push((key, None));
        }
    }
}

/// Decodes the character references that matter for attribute values
/// (named ones HTML renderers emit, and numeric ones), so that `&quot;` and
/// `"` inside single quotes compare equal.
fn decode_entities(v: &str) -> String {
    let mut out = String::new();
    let mut rest = v;
    while let Some(p) = rest.find('&') {
        out.push_str(&rest[..p]);
        let r = &rest[p..];
        let end = r.find(';').filter(|e| *e <= 32);
        let decoded = end.and_then(|e| {
            let ent = &r[1..e];
            let c = match ent {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" | "#39" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                _ if ent.starts_with("#x") || ent.starts_with("#X") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
                _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            c.map(|c| (c, e))
        });
        match decoded {
            Some((c, e)) => {
                out.push(c);
                rest = &r[e + 1..];
            }
            None => {
                out.push('&');
                rest = &r[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn escape_attr(v: &str) -> String {
    v.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

fn serialize_start(name: &str, attrs: &[(String, Option<String>)]) -> String {
    let mut a: Vec<(String, Option<String>)> = attrs.iter().map(|(k, v)| (k.clone(), v.as_ref().map(|v| decode_entities(v)))).collect();
    a.sort();
    let mut s = format!("<{name}");
    for (k, v) in a {
        match v {
            Some(v) => s.push_str(&format!(" {k}=\"{}\"", escape_attr(&v))),
            None => s.push_str(&format!(" {k}")),
        }
    }
    s.push('>');
    s
}

fn is_ws(s: &str) -> bool {
    s.chars().all(|c| matches!(c, ' ' | '\t' | '\n' | '\x0C'))
}

/// Normalizes HTML as described in the module comment.
pub fn normalize_html(html: &str) -> String {
    let html = html.replace("\r\n", "\n").replace('\r', "\n");
    let toks = tokenize(&html);
    let mut out: Vec<String> = Vec::new();
    // depth inside pre/code (whitespace kept) and the math element stack
    let mut keep_depth = 0usize;
    let mut i = 0;
    while i < toks.len() {
        match &toks[i] {
            Tok::Start { name, attrs } => {
                let math = attrs.iter().any(|(k, _)| k == "data-math-style");
                out.push(serialize_start(name, attrs));
                if math {
                    // collect the element's content up to its matching end tag
                    let mut depth = 1usize;
                    let mut j = i + 1;
                    let mut inner = String::new();
                    let mut inner_toks = Vec::new();
                    while j < toks.len() {
                        match &toks[j] {
                            Tok::Start { name: n, .. } if n == name => depth += 1,
                            Tok::End { name: n } if n == name => {
                                depth -= 1;
                                if depth == 0 {
                                    break;
                                }
                            }
                            _ => {}
                        }
                        inner_toks.push(toks[j].clone());
                        j += 1;
                    }
                    if inner_toks.iter().all(|t| matches!(t, Tok::Text(_))) {
                        for t in &inner_toks {
                            if let Tok::Text(x) = t {
                                inner.push_str(x);
                            }
                        }
                        out.push(inner.trim_matches(|c: char| c.is_whitespace()).to_string());
                        if j < toks.len() {
                            out.push(format!("</{name}>"));
                        }
                        i = j + 1;
                        continue;
                    }
                }
                if name == "pre" || name == "code" || name == "textarea" || name == "script" || name == "style" {
                    keep_depth += 1;
                }
            }
            Tok::End { name } => {
                if (name == "pre" || name == "code" || name == "textarea" || name == "script" || name == "style") && keep_depth > 0 {
                    keep_depth -= 1;
                }
                out.push(format!("</{name}>"));
            }
            Tok::Other(s) => out.push(s.clone()),
            Tok::Text(t) => {
                let prev_tag = i.checked_sub(1).and_then(|p| toks.get(p)).map(tag_name);
                let next_tag = toks.get(i + 1).map(tag_name);
                let between = matches!(prev_tag, Some(Some(_)) | None) && matches!(next_tag, Some(Some(_)) | None);
                if keep_depth == 0 && is_ws(t) && between {
                    let block = [prev_tag, next_tag].iter().any(|t| matches!(t, Some(Some(n)) if is_block(n)) || t.is_none());
                    if !block {
                        out.push(" ".to_string());
                    }
                } else {
                    out.push(t.clone());
                }
            }
        }
        i += 1;
    }
    out.concat()
}

/// The tag name of a tag token (`Some(None)`-like: `None` for text, comments count as tags).
fn tag_name(t: &Tok) -> Option<String> {
    match t {
        Tok::Start { name, .. } | Tok::End { name } => Some(name.clone()),
        Tok::Other(_) => Some("#markup".to_string()),
        Tok::Text(_) => None,
    }
}

/// The result of comparing an output with a target.
#[derive(Debug)]
pub struct Equivalence {
    pub pass: bool,
    pub front_matter_equal: bool,
    pub output_html: String,
    pub target_html: String,
    pub output_fm: Option<String>,
    pub target_fm: Option<String>,
}

pub fn equivalent(output: &str, target: &str) -> Equivalence {
    let (ofm, ohtml) = reference(output);
    let (tfm, thtml) = reference(target);
    let fm_eq = ofm == tfm;
    Equivalence { pass: fm_eq && ohtml == thtml, front_matter_equal: fm_eq, output_html: ohtml, target_html: thtml, output_fm: ofm, target_fm: tfm }
}

/// The first place two strings differ, with some context on both sides.
pub fn first_difference(a: &str, b: &str) -> String {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    let p = ac.iter().zip(&bc).take_while(|(x, y)| x == y).count();
    let from = p.saturating_sub(60);
    let win = |v: &[char]| -> String { v[from..(p + 80).min(v.len())].iter().collect::<String>() };
    format!("first difference at char {p}:\n  output: {:?}\n  target: {:?}", win(&ac), win(&bc))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn eq(a: &str, b: &str) -> bool {
        equivalent(a, b).pass
    }

    #[test]
    fn front_matter_rule() {
        assert_eq!(split_front_matter("---\na: 1\n---\nx\n"), (Some("---\na: 1\n---\n"), "x\n"));
        assert_eq!(split_front_matter("---\n---\n"), (Some("---\n---\n"), ""));
        assert_eq!(split_front_matter("---\na\n...\r\nb"), (Some("---\na\n...\r\n"), "b"));
        assert_eq!(split_front_matter("--- \na\n---\n").0, None);
        assert_eq!(split_front_matter("---\na\n--- \n").0, None);
        assert_eq!(split_front_matter("x\n---\na\n---\n").0, None);
        assert_eq!(split_front_matter("---").0, None);
        assert_eq!(split_front_matter("---\nno close\n").0, None);
    }

    #[test]
    fn front_matter_compared_byte_for_byte() {
        assert!(eq("---\na: 1\n---\n\n# H\n", "---\na: 1\n---\n\n# H\n"));
        assert!(!eq("---\na:  1\n---\n\n# H\n", "---\na: 1\n---\n\n# H\n"));
        assert!(!eq("---\r\na: 1\r\n---\r\n\r\n# H\r\n", "---\na: 1\n---\n\n# H\n"));
        // without front matter a --- pair is ordinary Markdown
        assert!(!eq("---\na: 1\n---\n", "***\n\na: 1\n---\n"));
        assert!(!eq("text\n", "---\na\n---\ntext\n"));
    }

    #[test]
    fn markdown_variants() {
        assert!(eq("The _quick_ fox\n", "The *quick* fox\n"));
        assert!(eq("# H\r\n\r\ntext\r\n", "# H\n\ntext\n"));
        assert!(eq("- a\n- b\n", "* a\n* b\n"));
        assert!(!eq("- a\n- b\n", "- a\n\n- b\n"));
        assert!(!eq("*a* *b*\n", "*a**b*\n"));
        assert!(eq("[t][d]\n\n[d]: https://example.com\n", "[t](https://example.com)\n"));
        assert!(!eq("a|b\n", "| a | b |\n|---|---|\n"));
        assert!(eq("| a | b |\n|---|--:|\n| 1 | 2 |\n", "|a|b|\n|-|-:|\n|1|2|\n"));
        assert!(!eq("www\\.example.com\n", "www.example.com\n"));
        assert!(eq("~~x~~\n", "~~x~~\n"));
        assert!(eq("- [x] done\n", "* [x] done\n"));
        assert!(eq("x[^1]\n\n[^1]: n\n", "x[^1]\n\n[^1]:   n\n"));
    }

    #[test]
    fn math_whitespace() {
        assert!(eq("$$x$$\n", "$$\nx\n$$\n"));
        assert!(eq("$$ x_1 $$\n", "$$x_1$$\n"));
        assert!(eq("```math\nx\n```\n", "```math\n x\n\n```\n"));
        assert!(!eq("$$x y$$\n", "$$xy$$\n"));
        assert!(!eq("$x$\n", "$$x$$\n"));
        assert!(eq("$`a`$ and $a$\n", "$` a `$ and $a$\n"));
        // ordinary code spans keep their whitespace
        assert!(!eq("```\nx\n```\n", "```\n x\n```\n"));
    }

    #[test]
    fn attribute_order_and_quoting() {
        assert!(eq("<img src=\"a.png\" alt=\"A\" width=\"3\">\n", "<img width=\"3\" alt='A' src=a.png>\n"));
        assert!(!eq("<img src=\"a.png\" alt=\"A\" width=\"3\">\n", "<img src=\"a.png\" alt=\"A\" width=\"4\">\n"));
        assert!(eq("x <img src=\"a\" alt=\"b\"> y\n", "x ![b](a) y\n"));
        assert!(eq("<div class=\"a b\" id=\"x\">\n\nt\n\n</div>\n", "<div id=\"x\" class=\"a b\">\n\nt\n\n</div>\n"));
    }

    #[test]
    fn b16_lone_img_is_a_paragraph() {
        let lone = "<img src=\"d.png\" alt=\"Flow\" width=\"300\" title=\"The flow\">\n";
        assert!(eq(&format!("a\n\n{lone}\nb\n"), "a\n\n<img src=\"d.png\" alt=\"Flow\" width=\"300\" title=\"The flow\">\n\nb\n"));
        let r = reference(lone).1;
        assert!(r.starts_with("<p><img"), "{r}");
        // an img without width is not of MDEdit's form: stays an HTML block
        let r = reference("<img src=\"d.png\" alt=\"Flow\">\n").1;
        assert!(r.starts_with("<img"), "{r}");
        assert!(!eq("![Flow](d.png)\n", "<img src=\"d.png\" alt=\"Flow\">\n"));
    }

    #[test]
    fn b15_alerts() {
        let alert = reference("> [!NOTE]\n> text\n").1;
        assert!(alert.contains("markdown-alert-note"), "{alert}");
        assert!(eq("> [!note]\n> text\n", "> [!NOTE]\n> text\n"));
        assert!(eq(">[!NOTE]\n>text\n", "> [!NOTE]\n> text\n"));
        // text after the marker: an ordinary quote with that literal first line
        let q = reference("> [!NOTE] Read this\n> more\n").1;
        assert!(!q.contains("markdown-alert"), "{q}");
        assert!(q.contains("[!NOTE] Read this"), "{q}");
        // nested: an ordinary quote
        let n = reference("> > [!NOTE]\n> > text\n").1;
        assert!(!n.contains("markdown-alert"), "{n}");
        // escaped marker: not an alert
        let e = reference("> \\[!NOTE]\n> text\n").1;
        assert!(!e.contains("markdown-alert"), "{e}");
        // unknown type
        assert!(!reference("> [!HINT]\n> text\n").1.contains("markdown-alert"));
        assert!(!eq("> [!NOTE]\n> text\n", "> [!TIP]\n> text\n"));
        // the marker survives in a plain quote
        assert!(!eq("> [!NOTE]\n> text\n", "> \\[!NOTE]\n> text\n"));
    }

    #[test]
    fn whitespace_between_tags() {
        assert_eq!(normalize_html("<p>a</p>\n<p>b</p>\n"), "<p>a</p><p>b</p>");
        assert_eq!(normalize_html("<em>a</em> <strong>b</strong>"), "<em>a</em> <strong>b</strong>");
        assert_eq!(normalize_html("<pre><code>  x\n</code></pre>"), "<pre><code>  x\n</code></pre>");
        assert_eq!(normalize_html("<p>a \n</p>"), "<p>a \n</p>");
        assert_eq!(normalize_html("<p>a\r\nb</p>"), "<p>a\nb</p>");
        assert_eq!(normalize_html("<br />"), "<br>");
        assert_eq!(normalize_html("a < b"), "a < b");
    }
}
