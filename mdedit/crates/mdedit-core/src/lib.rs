//! MDEdit document core (ARCHITECTURE §3.2, §4, §7.2).
//!
//! Pure library: no OS calls, no Tauri types. The service surface is the list of
//! functions at the end of this file; `session` adds the pure part of a document
//! session (what `DocSession` in the application and the CLI emit server share).

pub mod arena;
pub mod emit;
pub mod export;
pub mod guard;
pub mod model;
pub mod parse;
pub mod posmap;
pub mod session;
pub mod text;
pub mod wire;

use std::sync::Arc;

pub use arena::{Generation, SliceArena};
pub use model::doc::{Attrs, DocNode, Mark};
pub use posmap::{DocProbe, TextProbe};

// ---- Types named by §7.2 -------------------------------------------------

pub struct Decoded {
    pub text: Arc<str>,
    pub encoding: EncodingSpec,
    pub lossy: bool,
    /// UTF-8 with stray bytes (B9a, contract v1.4): the number of stray bytes, each decoded on its own
    /// in `stray_cp`; 0 for every other file.
    pub stray: usize,
    /// The stray code page of such a file (B9a): the system ANSI code page if it is single-byte, else
    /// windows-1252. `None` for every other file.
    pub stray_cp: Option<&'static encoding_rs::Encoding>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum EncodingSpec {
    Utf8 { bom: bool },
    Utf16 { big_endian: bool, bom: bool },
    Legacy(&'static encoding_rs::Encoding),
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Eol {
    Lf,
    CrLf,
    Cr,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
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

/// The document as the webview sends it: pristine subtrees are `Keep`, the rest mirrors `DocNode`.
#[derive(Clone, Debug)]
pub enum Delta {
    Keep { sid: Sid },
    Node(DeltaNode),
}

/// Mirrors `DocNode`; children are `Delta`.
#[derive(Clone, Debug, Default)]
pub struct DeltaNode {
    pub ty: String,
    pub attrs: Attrs,
    pub marks: Vec<Mark>,
    pub text: Option<String>,
    pub content: Vec<Delta>,
}

pub struct EmitOptions {
    pub eol: EolPolicy,
    pub probes: Vec<DocProbe>,
    /// The file's dominant line ending (B7): every ending the emitter writes uses it.
    pub dominant: Eol,
    /// A new document that was never saved: it ends with one dominant line ending (B7, B8).
    pub new_document: bool,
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

/// Block identity: `(gen << 22) | index` (§3.2). A hint, never an identity claim (§3.4).
#[derive(Copy, Clone, Eq, PartialEq, Hash, Debug)]
pub struct Sid(pub u64);

impl Sid {
    pub const INDEX_BITS: u32 = 22;
    /// The most blocks a generation can address (2^22).
    pub const MAX_INDEX: usize = (1 << Self::INDEX_BITS) - 1;
    /// Panics beyond `MAX_INDEX` blocks, instead of spilling into the generation bits (review DC6).
    pub fn new(generation: u32, index: usize) -> Sid {
        Sid::try_new(generation, index).expect("a generation has at most 2^22 blocks")
    }
    /// `None` beyond `MAX_INDEX` blocks: such a block gets no sid (it is written from its content).
    pub fn try_new(generation: u32, index: usize) -> Option<Sid> {
        (index <= Self::MAX_INDEX).then(|| Sid(((generation as u64) << Self::INDEX_BITS) | index as u64))
    }
    pub fn generation(self) -> u32 {
        (self.0 >> Self::INDEX_BITS) as u32
    }
    pub fn index(self) -> usize {
        (self.0 & ((1 << Self::INDEX_BITS) - 1)) as usize
    }
}

/// Something the saved text cannot express exactly (B6).
#[derive(Clone, Debug, PartialEq)]
pub struct FidelityWarning {
    /// Child indexes from the document down to the block.
    pub block_path: Vec<usize>,
    pub reason: String,
}

/// Reference-link definitions of a document: normalized label -> (href, title).
pub type RefDefTable = std::collections::HashMap<String, (String, String)>;

/// Lists the characters the target encoding cannot represent, in order of first occurrence.
#[derive(Clone, Debug, PartialEq)]
pub struct Unmappable {
    pub chars: Vec<char>,
}

pub use export::html::{HtmlOptions, JobKind, RenderJob};

// ---- The whole service surface of the core (§7.2) ------------------------

pub fn decode(bytes: &[u8], ansi: &'static encoding_rs::Encoding, forced: Option<EncodingSpec>) -> Decoded {
    text::decode::decode(bytes, ansi, forced)
}

/// `Unmappable` lists the characters.
pub fn encode(text: &str, enc: &EncodingSpec) -> Result<Vec<u8>, Unmappable> {
    text::encode::encode(text, enc)
}

/// Parses `text` into a new generation and adds it to the arena.
pub fn parse(arena: &mut SliceArena, text: Arc<str>) -> Arc<Generation> {
    let generation = Arc::new(parse::parse_generation(arena.next_id(), text));
    arena.adopt(generation.clone());
    generation
}

/// emit + guard + escalation. The returned generation is not in the arena until `SliceArena::adopt`.
pub fn emit(arena: &mut SliceArena, delta: &Delta, opts: &EmitOptions) -> Emitted {
    guard::escalate::emit_guarded(arena, delta, opts)
}

/// Raw-view text with its line endings.
pub fn assemble(text: &str, exceptions: &[(u32, Eol)], dominant: Eol) -> String {
    text::eol::assemble(text, exceptions, dominant)
}

pub fn map_to_doc(generation: &Generation, probes: &[TextProbe]) -> Vec<DocProbe> {
    posmap::map_to_doc(generation, probes)
}

pub fn map_to_text(generation: &Generation, probes: &[DocProbe]) -> Vec<TextProbe> {
    posmap::map_to_text(generation, probes)
}

/// Parses pasted or committed source into nodes (no sids). A reference the text does not define
/// resolves with `defs`, the definitions of the document it goes into (review DC4).
pub fn parse_fragment(text: &str, defs: &RefDefTable) -> Vec<DocNode> {
    let mut doc = parse::parse_generation_with(0, Arc::from(text), Some(defs)).doc;
    doc.strip_sids();
    doc.content
}

/// Delta with `$keep` expanded.
pub fn expected_tree(arena: &SliceArena, delta: &Delta) -> DocNode {
    guard::expected_tree(arena, delta)
}

/// The document's export body and its render jobs (§10.1).
pub fn export_html_body<'a>(doc: &'a DocNode, opts: &'a HtmlOptions<'a>) -> export::html::Body {
    export::html::body(doc, opts)
}

/// The document as a DOCX package (§10.4).
pub fn export_docx(doc: &DocNode, assets: &dyn export::docx::Assets, opts: &export::docx::Options) -> Vec<u8> {
    export::docx::docx(doc, assets, opts)
}

/// The reference definitions written in `src` (the sources of a document's `link_defs` blocks, as
/// the webview sends them with a paste: review DC4).
pub fn defs_of(src: &str) -> RefDefTable {
    parse::events::parse(src, 0).defs
}
