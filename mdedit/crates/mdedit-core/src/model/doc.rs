//! `DocNode`: the Rust mirror of ProseMirror's JSON document (§3.2, §6.2).
//!
//! The node and mark types are those of `ui/src/pm/schema.ts`; attributes are kept as a JSON map so
//! that the schema file is the single definition. Which attributes carry meaning (and which are only
//! style hints) is listed in `guard/normalize.rs`.

use crate::Sid;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub type Attrs = serde_json::Map<String, Value>;

#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
pub struct Mark {
    #[serde(rename = "type")]
    pub ty: String,
    #[serde(default, skip_serializing_if = "Attrs::is_empty")]
    pub attrs: Attrs,
}

impl Mark {
    pub fn new(ty: &str) -> Mark {
        Mark { ty: ty.to_string(), attrs: Attrs::new() }
    }
    pub fn with(mut self, key: &str, value: impl Into<Value>) -> Mark {
        self.attrs.insert(key.to_string(), value.into());
        self
    }
    /// A string attribute; empty when missing or null.
    pub fn str(&self, key: &str) -> &str {
        self.attrs.get(key).and_then(Value::as_str).unwrap_or("")
    }
}

#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
pub struct DocNode {
    #[serde(rename = "type")]
    pub ty: String,
    #[serde(default, skip_serializing_if = "Attrs::is_empty")]
    pub attrs: Attrs,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub content: Vec<DocNode>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Mark>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

impl DocNode {
    pub fn new(ty: &str) -> DocNode {
        DocNode { ty: ty.to_string(), ..Default::default() }
    }
    pub fn text(text: impl Into<String>, marks: Vec<Mark>) -> DocNode {
        DocNode { ty: "text".into(), text: Some(text.into()), marks, ..Default::default() }
    }
    pub fn with(mut self, key: &str, value: impl Into<Value>) -> DocNode {
        self.attrs.insert(key.to_string(), value.into());
        self
    }
    pub fn with_content(mut self, content: Vec<DocNode>) -> DocNode {
        self.content = content;
        self
    }
    /// A string attribute; empty when missing or null.
    pub fn str(&self, key: &str) -> &str {
        self.attrs.get(key).and_then(Value::as_str).unwrap_or("")
    }
    pub fn opt_str(&self, key: &str) -> Option<&str> {
        self.attrs.get(key).and_then(Value::as_str)
    }
    pub fn num(&self, key: &str) -> Option<u64> {
        self.attrs.get(key).and_then(Value::as_u64)
    }
    pub fn flag(&self, key: &str) -> bool {
        self.attrs.get(key).and_then(Value::as_bool).unwrap_or(false)
    }
    pub fn sid(&self) -> Option<Sid> {
        self.num("sid").map(Sid)
    }
    pub fn is_text(&self) -> bool {
        self.ty == "text"
    }
    pub fn txt(&self) -> &str {
        self.text.as_deref().unwrap_or("")
    }
    pub fn has_mark(&self, ty: &str) -> bool {
        self.marks.iter().any(|m| m.ty == ty)
    }
    /// The concatenated text of a text-only node (a code block).
    pub fn text_content(&self) -> String {
        self.content.iter().map(DocNode::txt).collect()
    }
    /// A paragraph without content: skipped by the emitter and the guard (§6.2).
    pub fn is_empty_paragraph(&self) -> bool {
        self.ty == "paragraph" && self.content.is_empty()
    }
    /// The source text of a source block (B18), lines joined by '\n'.
    pub fn source(&self) -> String {
        match self.ty.as_str() {
            "code_block" => self.text_content(),
            "math_block" => self.str("tex").to_string(),
            _ => self.str("src").to_string(),
        }
    }
    pub fn strip_sids(&mut self) {
        self.attrs.remove("sid");
        self.content.iter_mut().for_each(DocNode::strip_sids);
    }
    /// The node at `path` (child indexes from this node down).
    pub fn at(&self, path: &[usize]) -> Option<&DocNode> {
        path.iter().try_fold(self, |n, i| n.content.get(*i))
    }
}

/// Node types that hold inline content.
pub fn is_textblock(ty: &str) -> bool {
    matches!(ty, "paragraph" | "heading" | "table_header" | "table_cell")
}

/// Node types whose content is source text (B18).
pub fn is_source_block(ty: &str) -> bool {
    matches!(ty, "code_block" | "math_block" | "diagram" | "html_block" | "front_matter" | "link_defs" | "raw_block")
}

pub fn is_list(ty: &str) -> bool {
    matches!(ty, "bullet_list" | "ordered_list")
}

/// Node types whose children are blocks separated by blank lines.
pub fn is_block_container(ty: &str) -> bool {
    matches!(ty, "doc" | "blockquote" | "alert" | "list_item" | "footnote_def")
}
