//! The pure part of a document session (§2.2 `DocSession`, §4.3, §8.1): original bytes, encoding,
//! line-ending style and the slice arena, and the save decision. No file is touched here; the host
//! (the application's `files/save.rs`, or the CLI emit server) writes the bytes this module returns.

use crate::arena::SliceArena;
use crate::arena::Generation;
use crate::model::doc::DocNode;
use crate::text::eol::{self, EolStats};
use crate::{Delta, EmitOptions, EncodingSpec, Eol, EolPolicy, FidelityWarning, Sid, Snapshot};
use encoding_rs::Encoding;
use std::sync::Arc;

/// Files larger than 2 MiB open in raw view (B19).
pub const RAW_VIEW_THRESHOLD: usize = 2 * 1024 * 1024;

pub struct Session {
    pub arena: SliceArena,
    /// The file's bytes as loaded or last saved; `None` for a new document that was never saved.
    pub original_bytes: Option<Vec<u8>>,
    /// The text those bytes decoded to.
    pub original_text: Arc<str>,
    pub encoding: EncodingSpec,
    /// The file was decoded with replacement characters (B9).
    pub lossy: bool,
    /// The file's dominant line ending (B7): set at load, updated at save.
    pub dominant: Eol,
    pub mixed_eol: bool,
}

/// What the webview receives when a document opens.
pub struct Opened {
    pub raw_view: bool,
    /// Formatted view: the parsed document (its `doc`), shared with the arena.
    pub doc: Option<Arc<Generation>>,
    /// Raw view: lines joined by '\n', and the lines whose ending is not the dominant one.
    pub text: Option<(String, Vec<(u32, Eol)>)>,
}

#[derive(Default)]
pub struct SaveOptions {
    /// Save As with this encoding (B9: UTF-16 and `utf-8-bom` write a BOM).
    pub save_as: Option<EncodingSpec>,
    /// The answer "save as UTF-8" to `needs-encoding-choice`: UTF-8 without BOM.
    pub unmappable_as_utf8: bool,
    /// The answer "overwrite" to `needs-lossy-confirm`.
    pub confirm_lossy: bool,
    /// Dominant ending of the raw view (it differs from the session's after "Convert line endings").
    pub raw_dominant: Option<Eol>,
}

pub enum SaveOutcome {
    /// The complete bytes to write.
    /// `rebase`: the new sid and the type of every block, in document order, the document first.
    /// `passes`: emission passes the guard needed (1 = accepted at level 0; 0 = nothing was emitted).
    Saved { bytes: Vec<u8>, warnings: Vec<FidelityWarning>, rebase: Option<Vec<(Sid, String)>>, passes: u8 },
    NeedsEncodingChoice { chars: Vec<char> },
    NeedsLossyConfirm,
}

pub struct TextOut {
    /// Lines joined by '\n'.
    pub text: String,
    pub dominant: Eol,
    pub exceptions: Vec<(u32, Eol)>,
    pub warnings: Vec<FidelityWarning>,
}

fn sid_types(node: &DocNode, out: &mut Vec<(Sid, String)>) {
    if let Some(sid) = node.sid() {
        out.push((sid, node.ty.clone()));
    }
    node.content.iter().for_each(|c| sid_types(c, out));
}

impl Session {
    /// Opens a file's bytes: decode, parse, and decide the view (B19).
    pub fn open(bytes: &[u8], ansi: &'static Encoding, forced: Option<EncodingSpec>) -> (Session, Opened) {
        let decoded = crate::decode(bytes, ansi, forced);
        let stats = EolStats::of(&decoded.text);
        let mut session = Session {
            arena: SliceArena::new(),
            original_bytes: Some(bytes.to_vec()),
            original_text: decoded.text.clone(),
            encoding: decoded.encoding,
            lossy: decoded.lossy,
            dominant: stats.dominant(),
            mixed_eol: stats.mixed(),
        };
        let raw_view = bytes.len() > RAW_VIEW_THRESHOLD;
        let opened = if raw_view {
            Opened { raw_view, doc: None, text: Some(eol::disassemble(&decoded.text, session.dominant)) }
        } else {
            Opened { raw_view, doc: Some(crate::parse(&mut session.arena, decoded.text)), text: None }
        };
        (session, opened)
    }

    /// A new, untitled document: UTF-8 without BOM, CRLF (B7, B9).
    pub fn new_document() -> (Session, Opened) {
        let mut session = Session {
            arena: SliceArena::new(),
            original_bytes: None,
            original_text: Arc::from(""),
            encoding: EncodingSpec::Utf8 { bom: false },
            lossy: false,
            dominant: Eol::CrLf,
            mixed_eol: false,
        };
        let doc = crate::parse(&mut session.arena, Arc::from(""));
        (session, Opened { raw_view: false, doc: Some(doc), text: None })
    }

    fn emit(&mut self, delta: &Delta) -> crate::Emitted {
        // "Convert line endings" travels as an attribute of the document node.
        let forced = match delta {
            Delta::Node(n) => n.attrs.get("eol").and_then(|v| v.as_str()).and_then(Eol::from_name),
            Delta::Keep { .. } => None,
        };
        let opts = EmitOptions {
            eol: forced.map_or(EolPolicy::Preserve, EolPolicy::Force),
            probes: Vec::new(),
            dominant: forced.unwrap_or(self.dominant),
            new_document: self.original_bytes.is_none(),
        };
        crate::emit(&mut self.arena, delta, &opts)
    }

    /// Formatted → raw (§5.1): the document as text.
    pub fn to_text(&mut self, delta: &Delta) -> TextOut {
        let emitted = self.emit(delta);
        // After "Convert line endings" the chosen ending is the style of new lines.
        let dominant = match delta {
            Delta::Node(n) => n.attrs.get("eol").and_then(|v| v.as_str()).and_then(Eol::from_name).unwrap_or(self.dominant),
            Delta::Keep { .. } => self.dominant,
        };
        let (text, exceptions) = eol::disassemble(&emitted.text, dominant);
        TextOut { text, dominant, exceptions, warnings: emitted.warnings }
    }

    /// Raw → formatted (§5.1): parses the text into a new generation.
    pub fn to_doc(&mut self, text: &str, exceptions: &[(u32, Eol)], dominant: Eol) -> Arc<Generation> {
        let text = eol::assemble(text, exceptions, dominant);
        crate::parse(&mut self.arena, Arc::from(text))
    }

    /// The save decision (§4.3, §8.1). Nothing is written lossily without an answer; content that
    /// equals the original is written as the original bytes (B1).
    pub fn save(&mut self, snapshot: &Snapshot, opts: &SaveOptions) -> SaveOutcome {
        let (text, warnings, emitted): (Arc<str>, _, _) = match snapshot {
            Snapshot::Delta { delta } => {
                let e = self.emit(delta);
                (e.text.clone(), e.warnings.clone(), Some(e))
            }
            Snapshot::Text { text, eol_exceptions } => (Arc::from(eol::assemble(text, eol_exceptions, opts.raw_dominant.unwrap_or(self.dominant))), Vec::new(), None),
        };
        let mut target = opts.save_as.clone().unwrap_or_else(|| self.encoding.clone());
        let unchanged = *text == *self.original_text;
        let bytes = match &self.original_bytes {
            Some(original) if unchanged && target == self.encoding => original.clone(),
            _ => {
                if self.lossy && !unchanged && opts.save_as.is_none() && !opts.confirm_lossy {
                    return SaveOutcome::NeedsLossyConfirm;
                }
                match crate::encode(&text, &target) {
                    Ok(bytes) => bytes,
                    Err(_) if opts.unmappable_as_utf8 => {
                        target = EncodingSpec::Utf8 { bom: false };
                        text.as_bytes().to_vec()
                    }
                    Err(unmappable) => return SaveOutcome::NeedsEncodingChoice { chars: unmappable.chars },
                }
            }
        };
        // The saved state becomes the original.
        self.lossy &= unchanged && target == self.encoding;
        self.encoding = target;
        self.original_bytes = Some(bytes.clone());
        self.original_text = text.clone();
        let stats = EolStats::of(&text);
        self.dominant = if stats == EolStats::default() { self.dominant } else { stats.dominant() };
        self.mixed_eol = stats.mixed();
        let passes = emitted.as_ref().map_or(0, |e| e.passes);
        // Rebase (§4.4 step 4): the guard's parse becomes the next generation.
        let rebase = emitted.filter(|e| e.warnings.is_empty()).map(|e| {
            if self.arena.get(e.generation.id).is_none() {
                self.arena.adopt(e.generation.clone());
            }
            let mut blocks = Vec::new();
            sid_types(&e.generation.doc, &mut blocks);
            blocks
        });
        SaveOutcome::Saved { bytes, warnings, rebase, passes }
    }
}
