//! JSON forms of the model: the document sent to the webview and the delta it sends back (§4.4 step 1).

use crate::model::doc::{Attrs, DocNode, Mark};
use crate::{Delta, DeltaNode, Sid};
use serde_json::Value;

impl Delta {
    /// Reads `{type:"$keep", sid}` or a ProseMirror JSON node whose children are deltas.
    pub fn from_json(v: &Value) -> Result<Delta, String> {
        let ty = v.get("type").and_then(Value::as_str).ok_or("delta node without a type")?;
        if ty == "$keep" {
            let sid = v.get("sid").and_then(Value::as_u64).ok_or("$keep without a sid")?;
            return Ok(Delta::Keep { sid: Sid(sid) });
        }
        let attrs: Attrs = v.get("attrs").and_then(Value::as_object).cloned().unwrap_or_default();
        let marks = match v.get("marks") {
            Some(m) => serde_json::from_value::<Vec<Mark>>(m.clone()).map_err(|e| e.to_string())?,
            None => Vec::new(),
        };
        let text = v.get("text").and_then(Value::as_str).map(str::to_string);
        let content = match v.get("content").and_then(Value::as_array) {
            Some(items) => items.iter().map(Delta::from_json).collect::<Result<Vec<_>, _>>()?,
            None => Vec::new(),
        };
        Ok(Delta::Node(DeltaNode { ty: ty.to_string(), attrs, marks, text, content }))
    }

    /// A delta that keeps nothing: the node tree itself.
    pub fn from_doc(n: &DocNode) -> Delta {
        Delta::Node(DeltaNode {
            ty: n.ty.clone(),
            attrs: n.attrs.clone(),
            marks: n.marks.clone(),
            text: n.text.clone(),
            content: n.content.iter().map(Delta::from_doc).collect(),
        })
    }
}

impl DeltaNode {
    pub fn sid(&self) -> Option<Sid> {
        self.attrs.get("sid").and_then(Value::as_u64).map(Sid)
    }
    /// The node without its children.
    pub fn shell(&self) -> DocNode {
        DocNode { ty: self.ty.clone(), attrs: self.attrs.clone(), marks: self.marks.clone(), text: self.text.clone(), content: Vec::new() }
    }
}

impl Delta {
    /// The generations the delta's sids name (`$keep` and nodes), for `SliceArena::ensure`.
    pub fn generations(&self, out: &mut std::collections::HashSet<u32>) {
        match self {
            Delta::Keep { sid } => {
                out.insert(sid.generation());
            }
            Delta::Node(n) => {
                if let Some(sid) = n.sid() {
                    out.insert(sid.generation());
                }
                n.content.iter().for_each(|c| c.generations(out));
            }
        }
    }
}
