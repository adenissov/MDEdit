//! Inline source map (§3.2 `InlineMap`): one unit per character or inline leaf, each with the bytes
//! that produce it. Built on demand for the blocks an edit touches (see `parse::reparse_region`).

use crate::arena::Span;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum UnitKind {
    Char(char),
    /// An inline leaf (break, image, math, footnote reference, raw HTML): its semantic key.
    Leaf(String),
}

#[derive(Clone, Debug)]
pub struct Unit {
    pub kind: UnitKind,
    /// Index into the map's `marksets`.
    pub marks: u32,
    /// Bytes that produce this unit, including a leading backslash or a whole entity.
    pub src: Span,
    /// The unit shares `src` with its neighbours (an entity that decodes to several characters, a
    /// code span whose source differs from its text): it can only be replaced as a whole.
    pub grouped: bool,
}

/// Units of one text block (paragraph, heading or table cell).
#[derive(Clone, Debug, Default)]
pub struct InlineMap {
    pub units: Vec<Unit>,
    /// Canonical keys of the semantic mark sets (hints excluded).
    pub marksets: Vec<String>,
    /// False when a verbatim unit's source slice does not equal its text: Tier A is disabled (§4.1).
    pub exact: bool,
}

impl InlineMap {
    pub fn markset_id(&mut self, key: &str) -> u32 {
        match self.marksets.iter().position(|k| k == key) {
            Some(i) => i as u32,
            None => {
                self.marksets.push(key.to_string());
                (self.marksets.len() - 1) as u32
            }
        }
    }
}
