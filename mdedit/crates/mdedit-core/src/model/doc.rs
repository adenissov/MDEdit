//! DocNode, Mark, attrs (§3.2): the Rust mirror of ProseMirror's JSON document.
//!
//! The tree is kept in ProseMirror's own JSON shape (`type`, `attrs`, `content`,
//! `marks`, `text`), so the webview loads it with `Node.fromJSON` and sends it
//! back unchanged in a delta. Attributes are a JSON map: the schema (ui/src/pm/schema.ts)
//! is the one place that lists them.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Node {
    #[serde(rename = "type")]
    pub ty: String,
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub attrs: Map<String, Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub content: Vec<Node>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Mark>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    #[serde(rename = "type")]
    pub ty: String,
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub attrs: Map<String, Value>,
}

/// Node types whose children are blocks.
pub const CONTAINERS: &[&str] = &["doc", "blockquote", "alert", "bullet_list", "ordered_list", "list_item", "footnote_def", "table"];
/// Blocks whose content is source text, edited line by line (B18).
pub const SOURCE_BLOCKS: &[&str] = &["code_block", "math_block", "diagram", "html_block", "front_matter", "link_defs", "raw_block"];

impl Node {
    pub fn new(ty: &str) -> Node {
        Node { ty: ty.into(), ..Default::default() }
    }
    pub fn text(s: &str, marks: Vec<Mark>) -> Node {
        Node { ty: "text".into(), text: Some(s.into()), marks, ..Default::default() }
    }
    /// Sets an attribute; null is left out (ProseMirror fills in its default).
    pub fn with(mut self, k: &str, v: impl Into<Value>) -> Node {
        let v = v.into();
        if !v.is_null() {
            self.attrs.insert(k.into(), v);
        }
        self
    }
    pub fn is_text(&self) -> bool {
        self.ty == "text"
    }
    pub fn is_container(&self) -> bool {
        CONTAINERS.contains(&self.ty.as_str())
    }
    pub fn is_list(&self) -> bool {
        self.ty == "bullet_list" || self.ty == "ordered_list"
    }
    pub fn str_attr(&self, k: &str) -> &str {
        self.attrs.get(k).and_then(Value::as_str).unwrap_or("")
    }
    pub fn opt_str(&self, k: &str) -> Option<&str> {
        self.attrs.get(k).and_then(Value::as_str)
    }
    pub fn int_attr(&self, k: &str) -> Option<i64> {
        self.attrs.get(k).and_then(Value::as_i64)
    }
    pub fn bool_attr(&self, k: &str) -> Option<bool> {
        self.attrs.get(k).and_then(Value::as_bool)
    }
    pub fn sid(&self) -> Option<u64> {
        self.attrs.get("sid").and_then(Value::as_u64)
    }
    /// The `$keep` placeholder of a delta (§4.4 step 1).
    pub fn keep_sid(&self) -> Option<u64> {
        if self.ty == "$keep" { self.sid() } else { None }
    }
    /// Text of a text node; source of a source block (code text, `src` or `tex`).
    pub fn source(&self) -> String {
        match self.ty.as_str() {
            "code_block" => self.content.iter().filter_map(|c| c.text.as_deref()).collect(),
            "math_block" => self.str_attr("tex").to_string(),
            _ => self.str_attr("src").to_string(),
        }
    }
    /// Visible text of the node (§5.1 of the contract), lines joined by '\n'.
    pub fn visible_text(&self) -> String {
        let mut s = String::new();
        self.collect_text(&mut s);
        s
    }
    fn collect_text(&self, s: &mut String) {
        match self.ty.as_str() {
            "text" => s.push_str(self.text.as_deref().unwrap_or("")),
            "softbreak" | "hard_break" => s.push('\n'),
            _ => {
                for (i, c) in self.content.iter().enumerate() {
                    if i > 0 && !c.is_inline() {
                        s.push('\n');
                    }
                    c.collect_text(s);
                }
            }
        }
    }
    pub fn is_inline(&self) -> bool {
        matches!(self.ty.as_str(), "text" | "softbreak" | "hard_break" | "image" | "math_inline" | "footnote_ref" | "html_inline")
    }
    pub fn has_mark(&self, ty: &str) -> bool {
        self.marks.iter().any(|m| m.ty == ty)
    }
}

impl Mark {
    pub fn new(ty: &str) -> Mark {
        Mark { ty: ty.into(), attrs: Map::new() }
    }
    pub fn with(mut self, k: &str, v: impl Into<Value>) -> Mark {
        let v = v.into();
        if !v.is_null() {
            self.attrs.insert(k.into(), v);
        }
        self
    }
    pub fn str_attr(&self, k: &str) -> &str {
        self.attrs.get(k).and_then(Value::as_str).unwrap_or("")
    }
    pub fn opt_str(&self, k: &str) -> Option<&str> {
        self.attrs.get(k).and_then(Value::as_str)
    }
}

/// Mark order of the schema (ui/src/pm/schema.ts); marks on a node are kept in this order.
pub const MARK_ORDER: &[&str] = &["link", "em", "strong", "strike", "underline", "sub", "sup", "code"];

pub fn mark_rank(ty: &str) -> usize {
    MARK_ORDER.iter().position(|m| *m == ty).unwrap_or(MARK_ORDER.len())
}
