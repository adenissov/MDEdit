//! What "equal" means in the guard (§4.7): both trees are normalized before comparison.
//!
//! `prep_inline` holds the rewrites that also the serializer applies (so that what it writes is what
//! the guard expects); `Norm` then drops sids and style hints.

use crate::model::doc::{is_list, is_textblock, DocNode, Mark};
use crate::parse::events::normalize_label;
use crate::RefDefTable;
use serde_json::Value;

/// Attributes that carry meaning; every other attribute is a style hint (or the sid).
fn semantic_attrs(ty: &str) -> &'static [&'static str] {
    match ty {
        "heading" => &["level", "empty_span"],
        "paragraph" | "table_row" => &["empty_span"],
        "alert" => &["kind"],
        "list_item" => &["checked"],
        "code_block" => &["info"],
        "math_block" => &["tex"],
        "diagram" | "html_block" | "front_matter" | "link_defs" | "raw_block" | "html_inline" => &["src"],
        "table" => &["aligns"],
        "footnote_def" | "footnote_ref" => &["label"],
        "image" => &["src", "alt", "title", "width"],
        "math_inline" => &["tex", "display"],
        _ => &[],
    }
}

fn semantic_mark_attrs(ty: &str) -> &'static [&'static str] {
    match ty {
        "link" => &["href", "title"],
        "underline" => &["tag"],
        "html_span" => &["tag", "open"],
        _ => &[],
    }
}

/// Order in which marks nest when they start together (outermost first).
pub fn mark_rank(ty: &str) -> usize {
    ["link", "html_span", "underline", "sub", "sup", "strong", "em", "strike", "code"].iter().position(|t| *t == ty).unwrap_or(99)
}

fn attr_text(v: Option<&Value>, key: &str) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::Bool(false)) if key != "checked" => String::new(),
        Some(Value::String(s)) if key == "tex" => s.trim().to_string(),
        Some(Value::String(s)) if key == "src" => s.trim_end().to_string(),
        Some(Value::String(s)) if key == "tag" && s == "ins" => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    }
}

/// Canonical key of a set of marks: semantic attributes only, in rank order.
pub fn marks_key(marks: &[Mark]) -> String {
    let mut keys: Vec<(usize, String)> = marks
        .iter()
        .map(|m| {
            let attrs: Vec<String> = semantic_mark_attrs(&m.ty).iter().map(|k| attr_text(m.attrs.get(*k), k)).collect();
            (mark_rank(&m.ty), format!("{}({})", m.ty, attrs.join("\u{1}")))
        })
        .collect();
    keys.sort();
    keys.into_iter().map(|k| k.1).collect::<Vec<_>>().join("|")
}

/// Canonical key of a node's own meaning (type and semantic attributes).
pub fn node_key(n: &DocNode) -> String {
    let attrs: Vec<String> = semantic_attrs(&n.ty).iter().map(|k| attr_text(n.attrs.get(*k), k)).collect();
    format!("{}{{{}}}", n.ty, attrs.join("\u{1}"))
}

/// Key of an inline leaf for the Tier A diff.
pub fn leaf_key(n: &DocNode) -> String {
    node_key(n)
}

/// What the document defines at the time of the comparison.
#[derive(Default)]
pub struct Current {
    /// Reference definitions of the document as it will be written.
    pub defs: RefDefTable,
    /// Labels of its footnote definitions.
    pub footnotes: Vec<String>,
    /// Source that makes a region parse as it does inside the document: the definitions again.
    pub appendix: String,
}

impl Current {
    /// Collects the definitions from the expected tree (link definition blocks are parsed).
    pub fn of(expected: &DocNode) -> Current {
        let mut cur = Current::default();
        let mut sources = Vec::new();
        fn walk(n: &DocNode, cur: &mut Current, sources: &mut Vec<String>) {
            match n.ty.as_str() {
                "link_defs" => sources.push(n.str("src").to_string()),
                "footnote_def" => cur.footnotes.push(n.str("label").to_string()),
                _ => {}
            }
            if !is_textblock(&n.ty) {
                n.content.iter().for_each(|c| walk(c, cur, sources));
            }
        }
        walk(expected, &mut cur, &mut sources);
        let all = sources.join("\n\n");
        cur.defs = crate::parse::events::parse(&all, 0).defs;
        cur.appendix = format!("\n\n{all}\n\n");
        for label in &cur.footnotes {
            cur.appendix.push_str(&format!("[^{label}]: x\n\n"));
        }
        cur
    }
}

fn is_break(n: &DocNode) -> bool {
    n.ty == "softbreak" || n.ty == "hard_break"
}

fn is_delimited(ty: &str) -> bool {
    matches!(ty, "em" | "strong" | "strike")
}

/// The rewrites both the serializer and the guard apply to inline content:
/// - a link whose label resolves in the current definitions takes the definition's target;
/// - a footnote reference without a definition is its literal text;
/// - in a heading of level 3–6 a line break is a space (B6 (a));
/// - whitespace at the edges of an emphasis, strong or strikethrough run is outside the run;
/// - spaces around line breaks and at the block's edges are dropped, and so is a line break at the
///   start or the end of the block (Markdown cannot write one there);
/// - a soft break directly after another line break is dropped (it would be a blank line);
/// - adjacent text with equal marks is merged.
pub fn prep_inline(nodes: &[DocNode], cur: &Current, breaks_as_space: bool) -> Vec<DocNode> {
    let mut out: Vec<DocNode> = Vec::with_capacity(nodes.len());
    for n in nodes {
        let mut n = n.clone();
        resolve_links(&mut n, cur);
        if n.ty == "footnote_ref" && !cur.footnotes.iter().any(|l| l == n.str("label")) {
            n = DocNode::text(format!("[^{}]", n.str("label")), n.marks.clone());
        }
        if n.is_text() {
            let clean = n.txt().replace(['\n', '\r'], " ");
            n.text = Some(clean);
        }
        out.push(n);
    }
    if out.iter().any(|n| n.marks.iter().any(|m| is_delimited(&m.ty))) {
        for ty in ["em", "strong", "strike"] {
            out = unmark_edges(out, ty);
        }
    }
    // Spaces around breaks and at the edges.
    let len = out.len();
    for i in 0..len {
        if !out[i].is_text() || out[i].has_mark("code") {
            continue;
        }
        let at_start = i == 0 || is_break(&out[i - 1]);
        let at_end = i + 1 == len || is_break(&out[i + 1]);
        let t = out[i].txt();
        let t = if at_start { t.trim_start_matches([' ', '\t']) } else { t };
        let t = if at_end { t.trim_end_matches([' ', '\t']) } else { t };
        out[i].text = Some(t.to_string());
    }
    // A line break at an edge of the block has nothing to break.
    let mut out = merge(out);
    // A soft break directly after another break would be a blank line; the serializer does not
    // write it. Shift+Enter at the end of a wrapped line leaves exactly this (hard + soft break).
    out.dedup_by(|later, earlier| later.ty == "softbreak" && is_break(earlier));
    while out.last().is_some_and(is_break) {
        out.pop();
        if let Some(t) = out.last_mut().filter(|n| n.is_text() && !n.has_mark("code")) {
            t.text = Some(t.txt().trim_end_matches([' ', '\t']).to_string());
        }
    }
    let leading = out.iter().take_while(|n| is_break(n) || (n.is_text() && n.txt().is_empty())).count();
    out.drain(..leading);
    if breaks_as_space {
        for n in out.iter_mut().filter(|n| is_break(n)) {
            *n = DocNode::text(" ", n.marks.clone());
        }
    }
    merge(out)
}

/// A link whose label resolves in the current definitions takes the definition's target, as the
/// parser will read it.
pub fn resolve_links(n: &mut DocNode, cur: &Current) {
    for m in n.marks.iter_mut().filter(|m| m.ty == "link") {
        let label = m.str("label").to_string();
        if let Some((href, title)) = (!label.is_empty()).then(|| cur.defs.get(&normalize_label(&label))).flatten() {
            m.attrs.insert("href".into(), href.clone().into());
            m.attrs.insert("title".into(), if title.is_empty() { Value::Null } else { title.clone().into() });
        }
    }
}

fn merge(nodes: Vec<DocNode>) -> Vec<DocNode> {
    let mut out: Vec<DocNode> = Vec::with_capacity(nodes.len());
    for n in nodes {
        if n.is_text() && n.txt().is_empty() {
            continue;
        }
        match out.last_mut() {
            Some(last) if last.is_text() && n.is_text() && marks_key(&last.marks) == marks_key(&n.marks) && last.marks == n.marks => {
                last.text.as_mut().expect("text").push_str(n.txt());
            }
            _ => out.push(n),
        }
    }
    out
}

/// Takes the mark `ty` off the whitespace at both edges of every run that carries it.
fn unmark_edges(nodes: Vec<DocNode>, ty: &str) -> Vec<DocNode> {
    let key = |n: &DocNode| n.marks.iter().find(|m| m.ty == ty).map(|m| marks_key(std::slice::from_ref(m)));
    let without = |n: &DocNode, text: &str| DocNode::text(text, n.marks.iter().filter(|m| m.ty != ty).cloned().collect());
    let mut out: Vec<DocNode> = Vec::with_capacity(nodes.len() + 2);
    let mut i = 0;
    while i < nodes.len() {
        let Some(k) = key(&nodes[i]) else {
            out.push(nodes[i].clone());
            i += 1;
            continue;
        };
        let mut j = i;
        while j < nodes.len() && key(&nodes[j]).as_deref() == Some(&k) {
            j += 1;
        }
        let mut run: Vec<DocNode> = nodes[i..j].to_vec();
        let mut tail: Vec<DocNode> = Vec::new();
        // A line break at an edge of the run is outside it, like whitespace.
        while run.first().is_some_and(is_break) {
            let b = run.remove(0);
            out.push(DocNode { marks: b.marks.iter().filter(|m| m.ty != ty).cloned().collect(), ..b });
        }
        while run.last().is_some_and(is_break) {
            let b = run.pop().expect("run");
            tail.insert(0, DocNode { marks: b.marks.iter().filter(|m| m.ty != ty).cloned().collect(), ..b });
        }
        // Leading whitespace.
        while let Some(first) = run.first().filter(|n| n.is_text() && !n.has_mark("code")).cloned() {
            let rest = first.txt().trim_start();
            let ws = &first.txt()[..first.txt().len() - rest.len()];
            if ws.is_empty() {
                break;
            }
            out.push(without(&first, ws));
            if rest.is_empty() {
                run.remove(0);
            } else {
                run[0].text = Some(rest.to_string());
                break;
            }
        }
        // Trailing whitespace.
        while let Some(last) = run.last().filter(|n| n.is_text() && !n.has_mark("code")).cloned() {
            let rest = last.txt().trim_end();
            let ws = &last.txt()[rest.len()..];
            if ws.is_empty() {
                break;
            }
            tail.insert(0, without(&last, ws));
            if rest.is_empty() {
                run.pop();
            } else {
                run.last_mut().expect("run").text = Some(rest.to_string());
                break;
            }
        }
        out.extend(run);
        out.extend(tail);
        i = j;
    }
    out
}

/// A paragraph that writes nothing: no content, or only spaces (§6.2).
pub fn is_blank_paragraph(n: &DocNode) -> bool {
    n.ty == "paragraph" && n.content.iter().all(|c| is_break(c) || (c.is_text() && !c.has_mark("code") && c.txt().trim_matches([' ', '\t']).is_empty()))
}

/// A list can only be written tight when no item needs a blank line inside it (§4.7).
pub fn effective_tight(list: &DocNode) -> bool {
    list.flag("tight") && list.content.iter().all(|item| item.content.iter().filter(|c| c.ty == "paragraph" && !c.content.is_empty()).count() <= 1)
}

/// A normalized block: sids and hints dropped.
#[derive(Debug)]
pub struct Norm {
    pub key: String,
    pub tight: Option<bool>,
    /// Normalized inline content of a text block, as (marks key, node key or text).
    pub inline: Vec<(String, String)>,
    pub children: Vec<Norm>,
    /// Index of the block among its parent's children in the tree it was made from.
    pub index: usize,
}

pub fn normalize(n: &DocNode, cur: &Current, index: usize) -> Norm {
    let mut key = node_key(n);
    if n.ty == "code_block" {
        key.push_str(&n.text_content());
    }
    let mut norm = Norm { key, tight: is_list(&n.ty).then(|| effective_tight(n)), inline: Vec::new(), children: Vec::new(), index };
    if is_textblock(&n.ty) {
        let breaks_as_space = n.ty == "heading" && n.num("level").unwrap_or(1) >= 3;
        norm.inline = prep_inline(&n.content, cur, breaks_as_space)
            .iter()
            .map(|c| (marks_key(&c.marks), if c.is_text() { format!("t:{}", c.txt()) } else { node_key(c) }))
            .collect();
    } else if n.ty != "code_block" {
        norm.children = n
            .content
            .iter()
            .enumerate()
            .filter(|(_, c)| !is_blank_paragraph(c))
            .map(|(i, c)| normalize(c, cur, i))
            .collect();
    }
    norm
}

/// Structural equality that ignores only the sid: the cheap test that lets untouched blocks skip
/// normalization.
pub fn same_but_sid(a: &DocNode, b: &DocNode) -> bool {
    a.ty == b.ty
        && a.text == b.text
        && a.marks == b.marks
        && a.content.len() == b.content.len()
        && a.attrs.len() == b.attrs.len()
        && a.attrs.iter().all(|(k, v)| k == "sid" || b.attrs.get(k) == Some(v))
        && a.content.iter().zip(&b.content).all(|(x, y)| same_but_sid(x, y))
}
