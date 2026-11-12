//! StyleProfile (§4.6, B10): the style new and rewritten content follows,
//! inferred from the document; defaults where it gives no evidence.

use super::generation::Entry;
use crate::model::Node;
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct Style {
    pub em: char,
    pub strong: char,
    pub bullet: char,
    pub delim: char,
    pub ones: bool,
    /// Spaces between a list marker and the content.
    pub marker_gap: usize,
    pub setext: bool,
    pub closing: bool,
    pub fence: String,
    pub hr: String,
    pub hard_break: &'static str,
}

impl Default for Style {
    fn default() -> Style {
        Style { em: '*', strong: '*', bullet: '-', delim: '.', ones: false, marker_gap: 1, setext: false, closing: false, fence: "```".into(), hr: "---".into(), hard_break: "\\" }
    }
}

/// The most frequent value; the first of `pref` (the default) on a tie or without evidence.
fn majority<T: Clone + Eq + std::hash::Hash>(counts: &HashMap<T, usize>, default: T) -> T {
    let max = counts.values().copied().max().unwrap_or(0);
    let top: Vec<&T> = counts.iter().filter(|(_, c)| **c == max).map(|(k, _)| k).collect();
    if max == 0 || top.len() != 1 { default } else { top[0].clone() }
}

impl Style {
    pub fn infer(doc: &Node, entries: &[Entry], text: &str) -> Style {
        let mut c: HashMap<&str, HashMap<String, usize>> = HashMap::new();
        let mut add = |k: &'static str, v: String| *c.entry(k).or_default().entry(v).or_default() += 1;
        fn walk(n: &Node, add: &mut dyn FnMut(&'static str, String)) {
            for m in &n.marks {
                match m.ty.as_str() {
                    "em" => add("em", m.str_attr("delim").to_string()),
                    "strong" => add("strong", m.str_attr("delim").to_string()),
                    _ => {}
                }
            }
            if n.ty == "hard_break" {
                add("br", n.str_attr("style").to_string());
            }
            n.content.iter().for_each(|k| walk(k, add));
        }
        walk(doc, &mut add);
        let mut kids = vec![0usize; entries.len()];
        for e in entries {
            if let Some(p) = e.parent {
                kids[p] += 1;
            }
        }
        for (i, e) in entries.iter().enumerate() {
            let h = &e.hint;
            match e.kind.as_str() {
                "list_item" => {
                    if let Some(m) = &h.marker {
                        add("gap", (h.content_col.saturating_sub(m.len())).to_string());
                        if m.len() > 1 {
                            add("delim", m[m.len() - 1..].to_string());
                        } else if e.parent.is_some_and(|p| entries[p].parent == Some(0)) && e.first {
                            add("bullet", m.clone());
                        }
                    }
                }
                "ordered_list" => {
                    if kids[i] > 1 {
                        add("ones", h.ones.to_string());
                    }
                }
                "heading" => {
                    if h.underline.is_some() {
                        add("setext", "true".into());
                    } else {
                        let lvl = text[e.start..].bytes().take_while(|&b| b == b'#').count();
                        if lvl <= 2 {
                            add("setext", "false".into());
                        }
                        add("closing", h.closing.is_some().to_string());
                    }
                }
                "code_block" | "math_block" | "diagram" => {
                    if let Some(f) = &h.fence {
                        add("fence", f.clone());
                    }
                }
                "horizontal_rule" => add("hr", h.raw.clone().unwrap_or_default()),
                _ => {}
            }
        }
        let get = |k: &str, d: &str| c.get(k).map_or(d.to_string(), |m| majority(m, d.to_string()));
        let ch = |s: String, d: char| s.chars().next().unwrap_or(d);
        Style {
            em: ch(get("em", "*"), '*'),
            strong: ch(get("strong", "**"), '*'),
            bullet: ch(get("bullet", "-"), '-'),
            delim: ch(get("delim", "."), '.'),
            ones: get("ones", "false") == "true",
            marker_gap: get("gap", "1").parse::<usize>().ok().filter(|g| (1..=4).contains(g)).unwrap_or(1),
            setext: get("setext", "false") == "true",
            closing: get("closing", "false") == "true",
            fence: get("fence", "```"),
            hr: get("hr", "---"),
            hard_break: if get("br", "backslash") == "spaces" { "  " } else { "\\" },
        }
    }
}
