//! Inline post-processing of one text block (§6.3): inline HTML that MDEdit edits
//! (`<ins>`/`<u>`, `<sub>`, `<sup>` pairs, `<br>`, `<img>`), GFM extended
//! autolinks, and merging of adjacent text with equal marks.

use super::autolink;
use crate::model::{Mark, Node, mark_rank};
use serde_json::Value;

pub fn finish(nodes: Vec<Node>) -> Vec<Node> {
    let nodes = pair_html(nodes.into_iter().map(convert_html).collect());
    merge(autolinks(nodes))
}

/// `<br>` → hard break, `<img …>` → image; other inline HTML stays an atom.
fn convert_html(n: Node) -> Node {
    if n.ty != "html_inline" {
        return n;
    }
    let src = n.str_attr("src").to_string();
    let lower = src.to_ascii_lowercase();
    let mut out = if matches!(lower.as_str(), "<br>" | "<br/>" | "<br />") {
        Node::new("hard_break").with("style", "html").with("raw", src)
    } else if let Some(img) = image_from_tag(&src) {
        img
    } else {
        return n;
    };
    out.marks = n.marks;
    out
}

/// The attributes of a start tag `<name a="b" …>`, in order; None if it is not one.
pub fn tag_attrs(src: &str, name: &str) -> Option<Vec<(String, String)>> {
    let s = src.trim();
    let rest = s.strip_prefix('<')?;
    if !rest.get(..name.len())?.eq_ignore_ascii_case(name) {
        return None;
    }
    let mut r = rest[name.len()..].trim_end_matches('>').trim_end_matches('/').to_string();
    if !s.ends_with('>') || !(r.is_empty() || r.starts_with(char::is_whitespace)) {
        return None;
    }
    let mut attrs = Vec::new();
    loop {
        r = r.trim_start().to_string();
        if r.is_empty() {
            break;
        }
        let k: String = r.chars().take_while(|c| !c.is_whitespace() && *c != '=').collect();
        if k.is_empty() {
            return None;
        }
        r = r[k.len()..].trim_start().to_string();
        let v = if let Some(after) = r.strip_prefix('=') {
            let after = after.trim_start();
            let (v, rest) = match after.chars().next() {
                Some(q @ ('"' | '\'')) => {
                    let end = after[1..].find(q)? + 1;
                    (after[1..end].to_string(), after[end + 1..].to_string())
                }
                _ => {
                    let end = after.find(char::is_whitespace).unwrap_or(after.len());
                    (after[..end].to_string(), after[end..].to_string())
                }
            };
            r = rest;
            v
        } else {
            String::new()
        };
        attrs.push((k.to_ascii_lowercase(), decode_entities(&v)));
    }
    Some(attrs)
}

fn decode_entities(v: &str) -> String {
    v.replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&#39;", "'").replace("&amp;", "&")
}

/// An `<img>` tag as an image node (form "html"); the tag text is kept as `raw`
/// so that attributes MDEdit does not manage keep their bytes (B16).
pub fn image_from_tag(src: &str) -> Option<Node> {
    let attrs = tag_attrs(src, "img")?;
    let get = |k: &str| attrs.iter().find(|(a, _)| a == k).map(|(_, v)| v.clone());
    let width = get("width").and_then(|w| w.trim().parse::<i64>().ok());
    Some(
        Node::new("image")
            .with("src", get("src").unwrap_or_default())
            .with("alt", get("alt").unwrap_or_default())
            .with("title", get("title").map(Value::from).unwrap_or(Value::Null))
            .with("width", width.map(Value::from).unwrap_or(Value::Null))
            .with("form", "html")
            .with("raw", src),
    )
}

/// True when the tag carries only the attributes MDEdit writes (B16 lone `<img>`).
pub fn is_plain_img(src: &str) -> bool {
    match tag_attrs(src, "img") {
        Some(a) => {
            let has = |k: &str| a.iter().any(|(n, _)| n == k);
            has("src") && has("alt") && has("width") && a.iter().all(|(n, _)| ["src", "alt", "width", "title"].contains(&n.as_str()))
        }
        None => false,
    }
}

fn html_mark(src: &str) -> Option<(bool, &'static str, Mark)> {
    let s = src.trim().to_ascii_lowercase();
    let (close, name) = match s.strip_prefix("</") {
        Some(r) => (true, r.strip_suffix('>')?),
        None => (false, s.strip_prefix('<')?.strip_suffix('>')?),
    };
    let (key, mark) = match name.trim() {
        "ins" => ("ins", Mark::new("underline").with("tag", "ins")),
        "u" => ("u", Mark::new("underline").with("tag", "u")),
        "sub" => ("sub", Mark::new("sub")),
        "sup" => ("sup", Mark::new("sup")),
        _ => return None,
    };
    Some((close, key, mark))
}

/// Pairs `<ins>…</ins>`, `<u>…</u>`, `<sub>…</sub>`, `<sup>…</sup>` that nest
/// properly; each pair becomes a mark over the content between.
fn pair_html(mut nodes: Vec<Node>) -> Vec<Node> {
    let mut stack: Vec<(usize, &'static str)> = Vec::new();
    let mut pairs = Vec::new();
    for (i, n) in nodes.iter().enumerate() {
        if n.ty != "html_inline" {
            continue;
        }
        match html_mark(n.str_attr("src")) {
            Some((false, key, _)) => stack.push((i, key)),
            Some((true, key, _)) => {
                if let Some(p) = stack.iter().rposition(|(_, k)| *k == key) {
                    let (open, _) = stack[p];
                    stack.truncate(p);
                    pairs.push((open, i));
                }
            }
            None => {}
        }
    }
    if pairs.is_empty() {
        return nodes;
    }
    let mut drop = vec![false; nodes.len()];
    for &(a, b) in &pairs {
        let (_, _, mark) = html_mark(nodes[a].str_attr("src")).unwrap();
        drop[a] = true;
        drop[b] = true;
        for n in &mut nodes[a + 1..b] {
            add_mark(&mut n.marks, mark.clone());
        }
    }
    nodes.into_iter().zip(drop).filter(|(_, d)| !d).map(|(n, _)| n).collect()
}

pub fn add_mark(marks: &mut Vec<Mark>, m: Mark) {
    if marks.iter().any(|x| x.ty == m.ty) {
        return;
    }
    let pos = marks.iter().position(|x| mark_rank(&x.ty) > mark_rank(&m.ty)).unwrap_or(marks.len());
    marks.insert(pos, m);
}

/// GFM extended autolinks in text that is neither code nor inside a link.
fn autolinks(nodes: Vec<Node>) -> Vec<Node> {
    let mut out = Vec::with_capacity(nodes.len());
    let mut prev: Option<char> = None;
    for n in nodes {
        let linkable = n.is_text() && !n.has_mark("link") && !n.has_mark("code");
        let t = n.text.clone().unwrap_or_default();
        let next_prev = match n.ty.as_str() {
            "text" => t.chars().next_back().or(prev),
            "softbreak" | "hard_break" => None,
            _ => Some('x'),
        };
        if linkable {
            let found = autolink::find(&t, prev);
            let mut at = 0;
            for (a, b, href) in found {
                if a > at {
                    out.push(Node::text(&t[at..a], n.marks.clone()));
                }
                let mut marks = n.marks.clone();
                add_mark(&mut marks, Mark::new("link").with("href", href).with("title", Value::Null).with("form", "bare"));
                out.push(Node::text(&t[a..b], marks));
                at = b;
            }
            if at == 0 {
                out.push(n);
            } else if at < t.len() {
                out.push(Node::text(&t[at..], n.marks.clone()));
            }
        } else {
            out.push(n);
        }
        prev = next_prev;
    }
    out
}

pub fn merge(nodes: Vec<Node>) -> Vec<Node> {
    let mut out: Vec<Node> = Vec::with_capacity(nodes.len());
    for n in nodes {
        if n.is_text() && n.text.as_deref() == Some("") {
            continue;
        }
        if let Some(last) = out.last_mut()
            && last.is_text()
            && n.is_text()
            && last.marks == n.marks
        {
            last.text.as_mut().unwrap().push_str(n.text.as_deref().unwrap());
            continue;
        }
        out.push(n);
    }
    out
}
