//! Guard: re-parse and compare (§4.4 step 3, §4.7). Both trees are normalized:
//! sids and style hints are dropped, adjacent text with equal marks is merged,
//! marks are sorted, links compare by target, line endings and the whitespace
//! around math are normalized, lists compare by effective tightness, and a
//! footnote reference without a definition is its literal text.

use crate::arena::norm_label;
use crate::model::Node;
use crate::parse;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

#[derive(Default)]
pub struct Norm {
    pub footnotes: HashSet<String>,
    /// Labels of the link reference definitions: a reference link whose label
    /// resolves is compared by label (§4.7).
    pub labels: HashSet<String>,
}

impl Norm {
    pub fn of(doc: &Node) -> Norm {
        let footnotes = doc.content.iter().filter(|k| k.ty == "footnote_def").map(|k| k.str_attr("label").to_string()).collect();
        let mut md = String::new();
        for k in doc.content.iter().filter(|k| k.ty == "link_defs") {
            md.push_str(k.str_attr("src"));
            md.push_str("

");
        }
        let p = pulldown_cmark::Parser::new_ext(&md, parse::options());
        let labels = p.reference_definitions().iter().map(|(l, _)| norm_label(l)).collect();
        Norm { footnotes, labels }
    }

    pub fn node(&self, n: &Node) -> Value {
        let mut attrs = Map::new();
        let keep: &[&str] = match n.ty.as_str() {
            "heading" => &["level"],
            "list_item" => &["checked"],
            "table" => &["aligns"],
            "alert" => &["kind"],
            "footnote_def" | "footnote_ref" => &["label"],
            "image" => &["src", "alt", "title", "width"],
            "math_inline" => &["display"],
            "html_block" | "html_inline" | "front_matter" | "link_defs" | "raw_block" | "diagram" => &["src"],
            _ => &[],
        };
        for k in keep {
            let v = n.attrs.get(*k).cloned().unwrap_or(Value::Null);
            let v = match v {
                Value::String(s) => json!(parse::normalize_eol(&s).trim_end_matches('\n')),
                Value::Null if *k == "title" => json!(""),
                v => v,
            };
            attrs.insert((*k).into(), v);
        }
        match n.ty.as_str() {
            "code_block" => {
                attrs.insert("info".into(), json!(n.str_attr("info").trim()));
                attrs.insert("text".into(), json!(parse::normalize_eol(&n.source())));
            }
            "math_block" | "math_inline" => {
                attrs.insert("tex".into(), json!(parse::normalize_eol(n.str_attr("tex")).trim()));
            }
            "bullet_list" | "ordered_list" => {
                let two_paras = n.content.iter().any(|it| it.content.windows(2).any(|w| w[0].ty == "paragraph" && w[1].ty == "paragraph"));
                attrs.insert("tight".into(), json!(n.bool_attr("tight").unwrap_or(true) && !two_paras));
            }
            _ => {}
        }
        if n.ty == "footnote_ref" && !self.footnotes.contains(n.str_attr("label")) {
            return json!({"text": format!("[^{}]", n.str_attr("label")), "marks": self.marks(n)});
        }
        json!({"type": n.ty, "attrs": attrs, "marks": self.marks(n), "content": self.content(&n.content)})
    }

    fn marks(&self, n: &Node) -> Value {
        let mut v: Vec<Value> = n
            .marks
            .iter()
            .map(|m| match m.ty.as_str() {
                "link" if matches!(m.str_attr("form"), "full" | "collapsed" | "shortcut") && self.labels.contains(&norm_label(m.str_attr("label"))) => {
                    json!({"type": "link", "label": norm_label(m.str_attr("label"))})
                }
                "link" => json!({"type": "link", "href": m.str_attr("href"), "title": m.opt_str("title").unwrap_or("")}),
                "underline" => json!({"type": "underline", "tag": m.str_attr("tag")}),
                t => json!({"type": t}),
            })
            .collect();
        v.sort_by_key(|m| m.to_string());
        v.dedup();
        Value::Array(v)
    }

    pub fn content(&self, kids: &[Node]) -> Value {
        let mut out: Vec<Value> = Vec::with_capacity(kids.len());
        for k in kids {
            let v = if k.is_text() { json!({"text": k.text.clone().unwrap_or_default(), "marks": self.marks(k)}) } else { self.node(k) };
            if let (Some(last), Some(t)) = (out.last_mut(), v.get("text").and_then(Value::as_str))
                && last.get("text").is_some()
                && last.get("marks") == v.get("marks")
            {
                let joined = format!("{}{t}", last["text"].as_str().unwrap());
                last["text"] = json!(joined);
                continue;
            }
            if v.get("text").and_then(Value::as_str) == Some("") {
                continue;
            }
            out.push(v);
        }
        Value::Array(out)
    }
}

/// Indexes of the top-level blocks of `expected` that the parse of the output does
/// not reproduce: pairwise when the counts agree, else the run between the blocks
/// that match from the front and from the back.
pub fn diff_top(expected: &Node, actual: &Node) -> Vec<usize> {
    let ne = Norm::of(expected);
    let na = Norm::of(actual);
    let e: Vec<Value> = expected.content.iter().map(|k| ne.node(k)).collect();
    let a: Vec<Value> = actual.content.iter().map(|k| na.node(k)).collect();
    if e.len() == a.len() {
        return (0..e.len()).filter(|&i| e[i] != a[i]).collect();
    }
    let front = e.iter().zip(&a).take_while(|(x, y)| x == y).count();
    let back = e.iter().rev().zip(a.iter().rev()).take_while(|(x, y)| x == y).count().min(e.len().min(a.len()) - front);
    let hi = (e.len() - back).max(front + 1).min(e.len());
    let lo = front.min(hi.saturating_sub(1));
    (lo..hi).collect()
}

/// True when `md` (a block written alone, with the document's definitions appended)
/// parses to the same block as `expected`; for a table cell, the same cell content.
pub fn reads_back(md: &str, defs_md: &str, expected: &Node, cell: bool) -> bool {
    let text = if defs_md.is_empty() { md.to_string() } else { format!("{md}\n\n{defs_md}") };
    let g = parse::parse(text.into(), 0);
    let Some(first) = g.doc.content.first() else { return false };
    let norm = Norm::of(&g.doc);
    if cell {
        let got = first.content.get(1).and_then(|r| r.content.first());
        return first.ty == "table" && got.is_some_and(|c| norm.content(&c.content) == norm.content(&expected.content));
    }
    let defs_blocks = g.doc.content.iter().skip(1).all(|k| k.ty == "link_defs" || k.ty == "footnote_def");
    defs_blocks && norm.node(first) == norm.node(expected)
}
