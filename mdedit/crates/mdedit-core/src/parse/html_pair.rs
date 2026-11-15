//! Inline HTML: tag parsing, pairing of allow-listed tags into marks, `<img>` as an image (§6.3, B16).

use crate::arena::Span;
use crate::model::doc::DocNode;
use pulldown_cmark::Event;
use serde_json::Value;
use std::collections::HashMap;

/// Phrasing tags whose properly nested pairs become a mark over the enclosed content (§6.3).
const PHRASING: &[&str] = &[
    "kbd", "mark", "small", "abbr", "cite", "q", "samp", "var", "span", "b", "i", "s", "del", "ins", "u", "sub", "sup", "a",
    "code", "em", "strong",
];

pub struct Tag {
    pub name: String,
    pub closing: bool,
    pub attrs: Vec<(String, String)>,
}

/// Parses one HTML tag (`<name a="b" c>` or `</name>`); `None` for comments and anything else.
pub fn parse_tag(src: &str) -> Option<Tag> {
    let inner = src.trim().strip_prefix('<')?.strip_suffix('>')?;
    let (closing, inner) = match inner.strip_prefix('/') {
        Some(rest) => (true, rest),
        None => (false, inner),
    };
    let inner = inner.trim_end().trim_end_matches('/');
    let name_len = inner.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).unwrap_or(inner.len());
    if name_len == 0 || !inner.as_bytes()[0].is_ascii_alphabetic() {
        return None;
    }
    let name = inner[..name_len].to_ascii_lowercase();
    let mut attrs = Vec::new();
    let mut rest = inner[name_len..].trim_start();
    while !rest.is_empty() {
        let key_len = rest.find(|c: char| c == '=' || c.is_whitespace()).unwrap_or(rest.len());
        if key_len == 0 {
            return None;
        }
        let key = rest[..key_len].to_ascii_lowercase();
        rest = rest[key_len..].trim_start();
        let mut value = String::new();
        if let Some(after) = rest.strip_prefix('=') {
            let after = after.trim_start();
            let quote = after.chars().next().filter(|c| *c == '"' || *c == '\'');
            let (raw, tail) = match quote {
                Some(q) => {
                    let end = after[1..].find(q)?;
                    (&after[1..1 + end], &after[end + 2..])
                }
                None => {
                    let end = after.find(char::is_whitespace).unwrap_or(after.len());
                    (&after[..end], &after[end..])
                }
            };
            value = decode_attr(raw);
            rest = tail.trim_start();
        }
        attrs.push((key, value));
    }
    Some(Tag { name, closing, attrs })
}

fn decode_attr(raw: &str) -> String {
    if !raw.contains('&') {
        return raw.to_string();
    }
    let mut out = String::new();
    let mut rest = raw;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let end = rest.find(';').filter(|e| *e <= 10);
        let decoded = end.and_then(|e| match &rest[1..e] {
            "quot" => Some('"'),
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "apos" => Some('\''),
            "nbsp" => Some('\u{a0}'),
            n if n.starts_with("#x") || n.starts_with("#X") => u32::from_str_radix(&n[2..], 16).ok().and_then(char::from_u32),
            n if n.starts_with('#') => n[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        });
        match (decoded, end) {
            (Some(c), Some(e)) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            _ => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Escapes a value for a double-quoted HTML attribute.
pub fn encode_attr(value: &str) -> String {
    value.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

/// For every opening tag of the allow-list that has a properly nested closing tag in the same inline
/// container: index of the opening event -> index of the closing event.
pub fn pair_tags(events: &[(Event<'_>, Span)]) -> HashMap<usize, usize> {
    let mut pairs = HashMap::new();
    let mut open: Vec<(usize, String, usize)> = Vec::new(); // (event index, tag name, nesting depth)
    let mut depth = 0usize;
    for (i, (ev, _)) in events.iter().enumerate() {
        match ev {
            Event::Start(_) => depth += 1,
            Event::End(_) => {
                depth = depth.saturating_sub(1);
                open.retain(|o| o.2 <= depth);
            }
            Event::InlineHtml(src) => {
                let Some(tag) = parse_tag(src) else { continue };
                if !PHRASING.contains(&tag.name.as_str()) {
                    continue;
                }
                if !tag.closing {
                    open.push((i, tag.name, depth));
                } else if let Some(k) = open.iter().rposition(|o| o.1 == tag.name && o.2 == depth) {
                    // An empty pair (`<a id="x"></a>`, an anchor) would be a mark over nothing,
                    // which the tree cannot hold: it stays two inline HTML atoms (milestone 10, P11).
                    if i > open[k].0 + 1 {
                        pairs.insert(open[k].0, i);
                    }
                    open.truncate(k);
                }
            }
            _ => {}
        }
    }
    pairs
}

/// An `<img>` tag as an image node (`form: "html"`); the tag's source is kept for unmanaged attributes.
pub fn image_from_tag(src: &str) -> Option<DocNode> {
    let tag = parse_tag(src).filter(|t| t.name == "img" && !t.closing)?;
    let get = |k: &str| tag.attrs.iter().find(|a| a.0 == k).map(|a| a.1.clone());
    let width = match get("width") {
        Some(w) => Value::from(w.trim().parse::<u64>().ok()?),
        None => Value::Null,
    };
    Some(
        DocNode::new("image")
            .with("src", get("src")?)
            .with("alt", get("alt").unwrap_or_default())
            .with("title", get("title").map(Value::from).unwrap_or(Value::Null))
            .with("width", width)
            .with("form", "html")
            .with("raw", src.trim()),
    )
}

/// B16: an HTML block that is one `<img>` tag with `src`, `alt`, `width` and optionally `title`, and
/// nothing else, is read as an image.
pub fn lone_img(block_src: &str) -> Option<DocNode> {
    let src = block_src.trim();
    if src.contains('\n') || src.matches('<').count() != 1 {
        return None;
    }
    let tag = parse_tag(src).filter(|t| t.name == "img" && !t.closing)?;
    let managed = |k: &str| matches!(k, "src" | "alt" | "width" | "title");
    let has = |k: &str| tag.attrs.iter().any(|a| a.0 == k);
    (tag.attrs.iter().all(|a| managed(&a.0)) && has("src") && has("alt") && has("width")).then(|| image_from_tag(src)).flatten()
}
