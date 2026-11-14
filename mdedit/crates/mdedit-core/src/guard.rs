//! Guard: re-parse and compare (§4.4 step 3, §4.7). Both trees are normalized:
//! sids and style hints are dropped, adjacent text with equal marks is merged,
//! marks are sorted, links compare by target (or by label while it resolves),
//! line endings and the whitespace around math are normalized, lists compare by
//! effective tightness, and a footnote reference without a definition is its
//! literal text. A block that parses to the identical node needs no normalizing.

use crate::arena::norm_label;
use crate::model::Node;
use crate::parse;
use serde_json::Value;
use std::collections::HashSet;
use std::fmt::Write;

#[derive(Default)]
pub struct Norm {
    pub footnotes: HashSet<String>,
    /// Labels of the link reference definitions.
    pub labels: HashSet<String>,
}

/// Equal apart from sids: the common case of a block written verbatim.
fn same(a: &Node, b: &Node) -> bool {
    a.ty == b.ty
        && a.text == b.text
        && a.marks == b.marks
        && a.attrs.len() == b.attrs.len()
        && a.attrs.iter().all(|(k, v)| k == "sid" || b.attrs.get(k) == Some(v))
        && a.content.len() == b.content.len()
        && a.content.iter().zip(&b.content).all(|(x, y)| same(x, y))
}

impl Norm {
    pub fn of(doc: &Node) -> Norm {
        let footnotes = doc.content.iter().filter(|k| k.ty == "footnote_def").map(|k| k.str_attr("label").to_string()).collect();
        let md: String = doc.content.iter().filter(|k| k.ty == "link_defs").map(|k| format!("{}\n\n", k.str_attr("src"))).collect();
        let p = pulldown_cmark::Parser::new_ext(&md, parse::options());
        let labels = p.reference_definitions().iter().map(|(l, _)| norm_label(l)).collect();
        Norm { footnotes, labels }
    }

    /// The canonical form of a node.
    pub fn key(&self, n: &Node) -> String {
        let mut s = String::new();
        self.node(n, &mut s);
        s
    }

    fn node(&self, n: &Node, s: &mut String) {
        if n.ty == "footnote_ref" && !self.footnotes.contains(n.str_attr("label")) {
            return self.text(&format!("[^{}]", n.str_attr("label")), &self.marks(n), s);
        }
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
        let _ = write!(s, "\u{2}{}", n.ty);
        for k in keep {
            match n.attrs.get(*k) {
                Some(Value::String(v)) => {
                    let _ = write!(s, "\u{1}{}", parse::normalize_eol(v).trim_end_matches('\n'));
                }
                Some(Value::Null) | None if *k == "title" => s.push('\u{1}'),
                v => {
                    let _ = write!(s, "\u{1}{}", v.cloned().unwrap_or(Value::Null));
                }
            }
        }
        match n.ty.as_str() {
            "code_block" => {
                let _ = write!(s, "\u{1}{}\u{1}{}", n.str_attr("info").trim(), parse::normalize_eol(&n.source()));
            }
            "math_block" | "math_inline" => {
                let _ = write!(s, "\u{1}{}", parse::normalize_eol(n.str_attr("tex")).trim());
            }
            "bullet_list" | "ordered_list" => {
                // a list is as tight as it can be written; loose needs two items or two blocks in one
                let blank = n.content.iter().any(|it| it.content.windows(2).any(|w| needs_blank(&w[0].ty, &w[1].ty)));
                let can_loosen = n.content.len() > 1 || n.content.iter().any(|it| it.content.len() > 1);
                let _ = write!(s, "\u{1}{}", (n.bool_attr("tight").unwrap_or(true) || !can_loosen) && !blank);
            }
            _ => {}
        }
        // marks on a line break are invisible
        if n.ty != "softbreak" && n.ty != "hard_break" {
            s.push_str(&self.marks(n));
        }
        self.content(&n.content, s);
        s.push('\u{5}');
    }

    fn marks(&self, n: &Node) -> String {
        let mut v: Vec<String> = n
            .marks
            .iter()
            .map(|m| match m.ty.as_str() {
                "link" if matches!(m.str_attr("form"), "full" | "collapsed" | "shortcut") && self.labels.contains(&norm_label(m.str_attr("label"))) => {
                    format!("link#{}", norm_label(m.str_attr("label")))
                }
                "link" => format!("link({} {})", m.str_attr("href"), m.opt_str("title").unwrap_or("")),
                "underline" => (if m.str_attr("tag") == "u" { "u" } else { "ins" }).to_string(),
                t => t.to_string(),
            })
            .collect();
        v.sort();
        v.dedup();
        format!("\u{3}{}\u{4}", v.join("\u{1}"))
    }

    fn text(&self, t: &str, marks: &str, s: &mut String) {
        let _ = write!(s, "\u{6}{marks}{t}\u{7}");
    }

    /// Content with adjacent text of equal marks merged, and without the spaces a
    /// line loses at its start and end (outside code).
    fn content(&self, kids: &[Node], s: &mut String) {
        enum Item<'n> {
            Text(String, String, bool),
            Node(&'n Node),
        }
        let mut items: Vec<Item> = Vec::new();
        // a soft break at the start or end of a text block has no Markdown form
        let soft = |k: &Node| k.ty == "softbreak";
        let a = kids.iter().take_while(|k| soft(k)).count();
        let b = kids.len() - kids[a..].iter().rev().take_while(|k| soft(k)).count();
        for k in &kids[a..b] {
            let t = if k.is_text() {
                k.text.clone().unwrap_or_default()
            } else if k.ty == "footnote_ref" && !self.footnotes.contains(k.str_attr("label")) {
                format!("[^{}]", k.str_attr("label"))
            } else {
                items.push(Item::Node(k));
                continue;
            };
            let m = self.marks(k);
            match items.last_mut() {
                Some(Item::Text(rt, rm, _)) if *rm == m => rt.push_str(&t),
                _ => items.push(Item::Text(t, m, k.has_mark("code"))),
            }
        }
        let brk = |i: Option<&Item>| match i {
            None => true,
            Some(Item::Node(n)) => n.ty == "softbreak" || n.ty == "hard_break",
            Some(Item::Text(..)) => false,
        };
        for i in 0..items.len() {
            let (start, end) = (brk(i.checked_sub(1).map(|p| &items[p])), brk(items.get(i + 1)));
            match &items[i] {
                Item::Text(t, m, code) => {
                    let mut t = t.as_str();
                    if !code && start {
                        t = t.trim_start_matches([' ', '\t']);
                    }
                    if !code && end {
                        t = t.trim_end_matches([' ', '\t']);
                    }
                    if !t.is_empty() {
                        self.text(t, m, s);
                    }
                }
                Item::Node(n) => self.node(n, s),
            }
        }
    }
}

/// A paragraph after these blocks needs a blank line (else it continues them), which
/// makes the list around them loose: a list is only as tight as it can be written.
pub fn needs_blank(prev: &str, kid: &str) -> bool {
    kid == "paragraph" && matches!(prev, "paragraph" | "bullet_list" | "ordered_list" | "blockquote" | "table" | "html_block")
}

/// Indexes of the top-level blocks of `expected` that the parse of the output does
/// not reproduce: pairwise when the counts agree, else the run between the blocks
/// that match from the front and from the back.
pub fn diff_top(expected: &Node, actual: &Node) -> Vec<usize> {
    let (ne, na) = (Norm::of(expected), Norm::of(actual));
    let (e, a) = (&expected.content, &actual.content);
    let eq = |i: usize, j: usize| same(&e[i], &a[j]) || ne.key(&e[i]) == na.key(&a[j]);
    if e.len() == a.len() {
        return (0..e.len()).filter(|&i| !eq(i, i)).collect();
    }
    let n = e.len().min(a.len());
    let front = (0..n).take_while(|&i| eq(i, i)).count();
    let back = (0..n - front).take_while(|&k| eq(e.len() - 1 - k, a.len() - 1 - k)).count();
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
    let content = |n: &Node| {
        let mut s = String::new();
        norm.content(&n.content, &mut s);
        s
    };
    if cell {
        let got = first.content.get(1).and_then(|r| r.content.first());
        return first.ty == "table" && got.is_some_and(|c| content(c) == content(expected));
    }
    let defs_blocks = g.doc.content.iter().skip(1).all(|k| k.ty == "link_defs" || k.ty == "footnote_def");
    defs_blocks && norm.key(first) == norm.key(expected)
}

/// Content of two text blocks or cells is the same after normalizing.
pub fn same_content(a: &Node, b: &Node) -> bool {
    let n = Norm::default();
    let (mut x, mut y) = (String::new(), String::new());
    n.content(&a.content, &mut x);
    n.content(&b.content, &mut y);
    x == y
}
