//! MDEdit document core (ARCHITECTURE §3.2, §4, §7.2).
//!
//! Skeleton only (milestone 0). The module layout follows §7.1; the service
//! surface below has the signatures of §7.2 and is not implemented. The types
//! that §7.2 uses but does not define are empty placeholders: their content is
//! the implementer's choice (§3.2 describes the intended shape).

pub mod arena;
pub mod emit;
pub mod export;
pub mod guard;
pub mod model;
pub mod parse;
pub mod posmap;
pub mod text;

use std::sync::Arc;

// ---- Types named by §7.2 -------------------------------------------------

pub struct Decoded {
    pub text: Arc<str>,
    pub encoding: EncodingSpec,
    pub lossy: bool,
}

pub enum EncodingSpec {
    Utf8 { bom: bool },
    Utf16 { big_endian: bool, bom: bool },
    Legacy(&'static encoding_rs::Encoding),
}

pub enum Eol {
    Lf,
    CrLf,
    Cr,
}

pub enum EolPolicy {
    Preserve,
    Force(Eol),
}

/// What the webview sends whenever the document is needed.
pub enum Snapshot {
    /// Formatted view is canonical.
    Delta { delta: Delta },
    /// Raw view is canonical; lines joined by '\n'.
    Text { text: String, eol_exceptions: Vec<(u32, Eol)> },
}

/// DeltaNode mirrors DocNode, children are Delta.
pub enum Delta {
    Keep { sid: Sid },
    Node(DeltaNode),
}

pub struct EmitOptions {
    pub eol: EolPolicy,
    pub probes: Vec<DocProbe>,
}

pub struct Emitted {
    pub text: Arc<str>,
    /// The guard's parse of `text`.
    pub generation: Arc<Generation>,
    /// New sid for every block, in document order (for the rebase).
    pub sids: Vec<Sid>,
    pub probes: Vec<TextProbe>,
    pub warnings: Vec<FidelityWarning>,
    /// 1 = accepted at level 0.
    pub passes: u8,
}

// ---- Placeholders for types §7.2 uses but does not define ----------------
// Their fields are the implementer's choice (see §3.2).

/// Block identity: `(gen << 22) | index` (§3.2).
#[derive(Copy, Clone, Eq, PartialEq, Hash, Debug)]
pub struct Sid(pub u64);

pub struct SliceArena {}
pub struct Generation {}
pub struct DeltaNode {}
pub struct DocNode {}
pub struct DocProbe {}
pub struct TextProbe {}
pub struct FidelityWarning {}
pub struct RefDefTable {}
/// Lists the characters the target encoding cannot represent.
pub struct Unmappable {}
pub struct HtmlOptions {}
pub struct RenderJob {}
pub struct Rendered {}
pub struct PageSetup {}
pub trait ImageSource {}

// ---- The whole service surface of the core (§7.2) ------------------------

pub fn decode(
    _bytes: &[u8],
    _ansi: &'static encoding_rs::Encoding,
    _forced: Option<EncodingSpec>,
) -> Decoded {
    todo!("milestone 1c: text::decode")
}

/// `Unmappable` lists the characters.
pub fn encode(_text: &str, _enc: &EncodingSpec) -> Result<Vec<u8>, Unmappable> {
    todo!("milestone 1c: text::encode")
}

pub fn parse(_arena: &mut SliceArena, _text: Arc<str>) -> Arc<Generation> {
    todo!("milestone 1c: parse")
}

/// emit + guard + escalation.
pub fn emit(_arena: &mut SliceArena, _delta: &Delta, _opts: &EmitOptions) -> Emitted {
    todo!("milestone 1c/3: emit")
}

/// Raw-view text with its line endings.
pub fn assemble(_text: &str, _exceptions: &[(u32, Eol)], _dominant: Eol) -> String {
    todo!("milestone 4: assemble")
}

pub fn map_to_doc(_generation: &Generation, _probes: &[TextProbe]) -> Vec<DocProbe> {
    todo!("milestone 4: posmap")
}

pub fn parse_fragment(_text: &str, _defs: &RefDefTable) -> Vec<DocNode> {
    todo!("milestone 7: paste")
}

/// Delta with `$keep` expanded.
pub fn expected_tree(_arena: &SliceArena, _delta: &Delta) -> DocNode {
    todo!("milestone 3: guard")
}

pub fn export_html_body(_doc: &DocNode, _opts: &HtmlOptions) -> (String, Vec<RenderJob>) {
    todo!("milestone 8: export")
}

pub fn export_docx(
    _doc: &DocNode,
    _rendered: &Rendered,
    _images: &dyn ImageSource,
    _page: &PageSetup,
) -> Vec<u8> {
    todo!("milestone 8: export")
}

#[cfg(test)]
mod tests {
    #[test]
    fn skeleton_compiles() {
        let sid = super::Sid(1 << 22);
        assert_eq!(sid.0 >> 22, 1);
    }
}
