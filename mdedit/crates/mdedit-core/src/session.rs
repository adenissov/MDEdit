//! The pure part of a document session (§2.2 `DocSession`, §4.3, §8.1): original bytes, encoding,
//! line-ending style and the slice arena, and the save decision. No file is touched here; the host
//! (the application's `files/save.rs`, or the CLI emit server) writes the bytes this module returns.

use crate::arena::SliceArena;
use crate::arena::Generation;
use crate::model::doc::DocNode;
use crate::text::eol::{self, EolStats};
use crate::posmap::{self, DocProbe, TextProbe};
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
    /// UTF-8 with stray bytes (B9a): how many, and the code page they were read in. A plain save keeps
    /// the bytes of every unchanged line; 0 / `None` for every other file.
    pub stray: usize,
    pub stray_cp: Option<&'static Encoding>,
    /// "Convert to UTF-8" (B9a) was chosen: the next save writes the whole text as UTF-8 without BOM,
    /// even when the text is unchanged. Nothing is written by the choice itself.
    pub convert_pending: bool,
    /// The file's dominant line ending (B7): set at load, updated at save.
    pub dominant: Eol,
    pub mixed_eol: bool,
    /// The guard's parse of the last text sent to the raw view: positions are mapped with it when the
    /// user returns to the formatted view without a change (§5.1, §7.2 `last_emit`).
    pub last_emit: Option<Arc<Generation>>,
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
    /// Save As to a file other than the one the document was read from: the original bytes stay
    /// where they are, so a lossy document is not asked about (milestone 5 review F1).
    pub other_file: bool,
    /// A Save As (the file was chosen in the Save As dialog), also with the encoding left as it was:
    /// a file that is UTF-8 with stray bytes is written as the whole text as shown (B9a).
    pub whole_text: bool,
}

/// The first half of a save (§8.3): what to write. Nothing in the session has changed yet; the
/// host writes `bytes` and, only if the write succeeded, calls `Session::commit_save`.
pub enum SaveOutcome {
    Ready(PreparedSave),
    NeedsEncodingChoice { chars: Vec<char> },
    NeedsLossyConfirm,
}

pub struct PreparedSave {
    /// The complete bytes to write.
    pub bytes: Vec<u8>,
    pub warnings: Vec<FidelityWarning>,
    /// Emission passes the guard needed (1 = accepted at level 0; 0 = nothing was emitted).
    pub passes: u8,
    /// The state the session takes once the bytes are on disk.
    text: Arc<str>,
    encoding: EncodingSpec,
    lossy: bool,
    /// The guard's parse of `text`, which becomes the next generation (the rebase); none after a
    /// raw-view save or a fidelity warning.
    generation: Option<Arc<Generation>>,
}

/// The second half of a save.
pub struct Committed {
    /// The new sid and the type of every block, in document order, the document first.
    pub rebase: Option<Vec<(Sid, String, Option<u64>)>>,
    /// Generations the arena dropped to make room (the webview forgets their sids, §3.4).
    pub evicted: Vec<u32>,
}

pub struct TextOut {
    /// Lines joined by '\n'.
    pub text: String,
    pub dominant: Eol,
    pub exceptions: Vec<(u32, Eol)>,
    pub warnings: Vec<FidelityWarning>,
    /// The document probes of the request, as text positions (§5.2).
    pub probes: Vec<TextProbe>,
}

/// Raw → formatted: the new generation, the probes as document positions, and the generations
/// the arena dropped.
pub struct DocOut {
    pub generation: Arc<Generation>,
    pub probes: Vec<DocProbe>,
    pub evicted: Vec<u32>,
}

/// Positions are a convenience: a defect in their mapping costs the caret, never the toggle (§5.1).
fn guarded<T: Default>(f: impl FnOnce() -> T) -> T {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_or_default()
}

/// Every block's sid and type, and an ordered list's start as written (the webview shows the file's
/// numbers after a save; milestone 7 review F11).
fn sid_types(node: &DocNode, out: &mut Vec<(Sid, String, Option<u64>)>) {
    if let Some(sid) = node.sid() {
        let start = (node.ty == "ordered_list").then(|| node.attrs.get("start").and_then(serde_json::Value::as_u64)).flatten();
        out.push((sid, node.ty.clone(), start));
    }
    node.content.iter().for_each(|c| sid_types(c, out));
}

/// B19 (contract v1.6): whether an existing file named `file_name` (the last part of its path),
/// `len` bytes long, starts in the raw view. Larger than 2 MiB: raw. Otherwise formatted exactly
/// when the extension — the text after the last dot of the name — is `md` or `markdown`, ignoring
/// case: `notes.md.txt` is `.txt`, a name that is only `.md` counts as `.md`, a name without a dot
/// has no extension. The extension decides only the starting view; every file is parsed as Markdown.
pub fn starts_in_raw_view(file_name: &str, len: usize) -> bool {
    if len > RAW_VIEW_THRESHOLD {
        return true;
    }
    match file_name.rsplit_once('.') {
        Some((_, ext)) => !(ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown")),
        None => true,
    }
}

impl Session {
    /// Opens a file's bytes: decode, parse, and decide the view by the size alone (B19's 2 MiB rule;
    /// with the file's name, `open_in` with `starts_in_raw_view`).
    pub fn open(bytes: &[u8], ansi: &'static Encoding, forced: Option<EncodingSpec>) -> (Session, Opened) {
        Session::open_in(bytes, ansi, forced, bytes.len() > RAW_VIEW_THRESHOLD)
    }

    /// Opens a file's bytes in the view given: decode, and parse for the formatted view; the raw view
    /// gets the text (B19).
    pub fn open_in(bytes: &[u8], ansi: &'static Encoding, forced: Option<EncodingSpec>, raw_view: bool) -> (Session, Opened) {
        let decoded = crate::decode(bytes, ansi, forced);
        let stats = EolStats::of(&decoded.text);
        let mut session = Session {
            arena: SliceArena::new(),
            original_bytes: Some(bytes.to_vec()),
            original_text: decoded.text.clone(),
            encoding: decoded.encoding,
            lossy: decoded.lossy,
            stray: decoded.stray,
            stray_cp: decoded.stray_cp,
            convert_pending: false,
            dominant: stats.dominant(),
            mixed_eol: stats.mixed(),
            last_emit: None,
        };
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
            stray: 0,
            stray_cp: None,
            convert_pending: false,
            dominant: Eol::CrLf,
            mixed_eol: false,
            last_emit: None,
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
            // A new document ends with one line ending; so does one whose blocks still name the empty
            // generation it started from (no rebase after its first save, milestone 7 review F13)
            // while the file it was saved to ends with one.
            new_document: self.original_bytes.is_none() || self.original_text.ends_with(['\n', '\r']),
        };
        crate::emit(&mut self.arena, delta, &opts)
    }

    /// Formatted → raw (§5.1): the document as text, and the probes as text positions.
    pub fn to_text(&mut self, delta: &Delta, probes: &[DocProbe]) -> TextOut {
        let emitted = self.emit(delta);
        let mapped = if probes.is_empty() { Vec::new() } else { guarded(|| posmap::map_to_text(&emitted.generation, probes)) };
        self.last_emit = Some(emitted.generation.clone());
        // After "Convert line endings" the chosen ending is the style of new lines.
        let dominant = match delta {
            Delta::Node(n) => n.attrs.get("eol").and_then(|v| v.as_str()).and_then(Eol::from_name).unwrap_or(self.dominant),
            Delta::Keep { .. } => self.dominant,
        };
        let (text, exceptions) = eol::disassemble(&emitted.text, dominant);
        TextOut { text, dominant, exceptions, warnings: emitted.warnings, probes: mapped }
    }

    /// Raw → formatted (§5.1): parses the text into a new generation and maps the probes with it.
    pub fn to_doc(&mut self, text: &str, exceptions: &[(u32, Eol)], dominant: Eol, probes: &[TextProbe]) -> DocOut {
        let text = eol::assemble(text, exceptions, dominant);
        let generation = Arc::new(crate::parse::parse_generation(self.arena.next_id(), Arc::from(text)));
        let evicted = self.arena.adopt(generation.clone());
        let probes = guarded(|| posmap::map_to_doc(&generation, probes));
        DocOut { generation, probes, evicted }
    }

    /// Raw → formatted when the raw text did not change (§5.1 step 1): only the probes are mapped,
    /// with the parse of the text last sent to the raw view. `None` when there is none.
    pub fn map_unchanged(&self, probes: &[TextProbe]) -> Option<Vec<DocProbe>> {
        self.last_emit.as_ref().map(|g| guarded(|| posmap::map_to_doc(g, probes)))
    }

    /// Reload after an external change (§8.4) or reopen with another encoding: the file's new bytes
    /// become the original. The arena stays, so blocks of older generations that the editor still
    /// holds (and its undo history brings back) keep their source.
    pub fn reload(&mut self, bytes: &[u8], ansi: &'static Encoding, forced: Option<EncodingSpec>) {
        let decoded = crate::decode(bytes, ansi, forced);
        let stats = EolStats::of(&decoded.text);
        self.original_bytes = Some(bytes.to_vec());
        self.original_text = decoded.text;
        self.encoding = decoded.encoding;
        self.lossy = decoded.lossy;
        self.stray = decoded.stray;
        self.stray_cp = decoded.stray_cp;
        self.convert_pending = false;
        self.dominant = stats.dominant();
        self.mixed_eol = stats.mixed();
        self.last_emit = None;
    }

    /// "Convert to UTF-8" of the info bar (B9a): the next save writes the whole text as UTF-8 without
    /// BOM, so the stray characters become valid UTF-8; the document counts as changed (the host
    /// marks it). Nothing is written here. `false` for a file that has no stray bytes.
    pub fn convert_to_utf8(&mut self) -> bool {
        if self.stray_cp.is_none() || self.stray == 0 {
            return false;
        }
        self.convert_pending = true;
        true
    }

    /// The document's text, as a save would write it before encoding: what a recovery copy holds
    /// (§8.5). Nothing in the session changes.
    pub fn text_of(&mut self, snapshot: &Snapshot, raw_dominant: Option<Eol>) -> String {
        match snapshot {
            Snapshot::Delta { delta } => self.emit(delta).text.to_string(),
            Snapshot::Text { text, eol_exceptions } => eol::assemble(text, eol_exceptions, raw_dominant.unwrap_or(self.dominant)),
        }
    }

    /// Copy as Markdown (§6.7): a document of copied blocks (a delta without `$keep`) written in this
    /// document's style, with `\n` line endings and no final line ending. Nothing in the session
    /// changes.
    pub fn fragment_text(&mut self, delta: &Delta) -> String {
        let emitted = self.emit(delta);
        let text = emitted.text.replace("\r\n", "\n").replace('\r', "\n");
        text.trim_end_matches('\n').to_string()
    }

    /// The save decision (§4.3, §8.1), first half: emit, guard and encode. Nothing is written lossily
    /// without an answer; content that equals the original is written as the original bytes (B1). The
    /// session is not changed: a write that fails leaves it as it was.
    pub fn prepare_save(&mut self, snapshot: &Snapshot, opts: &SaveOptions) -> SaveOutcome {
        let (text, warnings, emitted): (Arc<str>, _, _) = match snapshot {
            Snapshot::Delta { delta } => {
                let e = self.emit(delta);
                (e.text.clone(), e.warnings.clone(), Some(e))
            }
            Snapshot::Text { text, eol_exceptions } => (Arc::from(eol::assemble(text, eol_exceptions, opts.raw_dominant.unwrap_or(self.dominant))), Vec::new(), None),
        };
        let mut target = opts.save_as.clone().unwrap_or_else(|| self.encoding.clone());
        let unchanged = *text == *self.original_text;
        // UTF-8 with stray bytes (B9a): a plain save keeps the stray bytes of unchanged lines; Save As
        // and Save with encoding (in any encoding, UTF-8 too) and a save after "Convert to UTF-8"
        // write the whole text as shown; so does every save to another file and every Save As, also
        // with the encoding left as it was (review of M11, finding 1).
        let stray_cp = self.stray_cp.filter(|_| self.stray > 0);
        let whole = stray_cp.is_some() && (opts.save_as.is_some() || opts.whole_text || opts.other_file || self.convert_pending);
        let bytes = match &self.original_bytes {
            Some(original) if unchanged && target == self.encoding && !whole => original.clone(),
            Some(original) if target == self.encoding && !whole && stray_cp.is_some() => crate::text::encode::encode_keeping_stray(&text, original, &self.original_text, stray_cp.unwrap()),
            _ => {
                // Anything but the original bytes, written over the file that was decoded with
                // replacement characters, loses its undecodable bytes: ask first, whether or not an
                // encoding is named ("Save with encoding" writes the same file; review F1).
                if self.lossy && !opts.other_file && !opts.confirm_lossy {
                    return SaveOutcome::NeedsLossyConfirm;
                }
                // In the file's own legacy encoding, untouched lines keep their bytes (review DI-6).
                let encoded = match &self.original_bytes {
                    Some(original) if target == self.encoding && !self.lossy => crate::text::encode::encode_keeping(&text, &target, original, &self.original_text),
                    _ => crate::encode(&text, &target),
                };
                match encoded {
                    Ok(bytes) => bytes,
                    Err(_) if opts.unmappable_as_utf8 => {
                        target = EncodingSpec::Utf8 { bom: false };
                        text.as_bytes().to_vec()
                    }
                    Err(unmappable) => return SaveOutcome::NeedsEncodingChoice { chars: unmappable.chars },
                }
            }
        };
        let lossy = self.lossy && unchanged && target == self.encoding;
        let passes = emitted.as_ref().map_or(0, |e| e.passes);
        let generation = emitted.filter(|e| e.warnings.is_empty()).map(|e| e.generation);
        SaveOutcome::Ready(PreparedSave { bytes, warnings, passes, text, encoding: target, lossy, generation })
    }

    /// Second half: the bytes of `prepared` are on disk, so the saved state becomes the original.
    pub fn commit_save(&mut self, prepared: PreparedSave) -> Committed {
        let PreparedSave { bytes, text, encoding, lossy, generation, .. } = prepared;
        self.lossy = lossy;
        // B9a: the file on disk still has stray bytes only where a plain save kept unchanged lines.
        let still_stray = self.stray_cp.filter(|_| matches!(encoding, EncodingSpec::Utf8 { bom: false }) && std::str::from_utf8(&bytes).is_err());
        self.stray = still_stray.map_or(0, |_| crate::text::decode::stray_counts(&bytes).1);
        self.stray_cp = still_stray;
        self.convert_pending = false;
        self.encoding = encoding;
        self.original_bytes = Some(bytes);
        self.original_text = text.clone();
        let stats = EolStats::of(&text);
        self.dominant = if stats == EolStats::default() { self.dominant } else { stats.dominant() };
        self.mixed_eol = stats.mixed();
        // Rebase (§4.4 step 4): the guard's parse becomes the next generation.
        let mut evicted = Vec::new();
        let rebase = generation.map(|g| {
            if self.arena.get(g.id).is_none() {
                evicted = self.arena.adopt(g.clone());
            }
            let mut blocks = Vec::new();
            sid_types(&g.doc, &mut blocks);
            blocks
        });
        Committed { rebase, evicted }
    }

    /// `prepare_save` and `commit_save` for hosts whose write cannot fail (tests).
    pub fn save_in_memory(&mut self, snapshot: &Snapshot, opts: &SaveOptions) -> Result<(Vec<u8>, Committed), SaveOutcome> {
        match self.prepare_save(snapshot, opts) {
            SaveOutcome::Ready(p) => {
                let bytes = p.bytes.clone();
                Ok((bytes, self.commit_save(p)))
            }
            other => Err(other),
        }
    }
}

#[cfg(test)]
mod starting_view {
    use super::*;

    /// B19 (contract v1.6): the starting view by extension and size.
    #[test]
    fn the_starting_view_by_extension_and_size() {
        for name in ["readme.md", "guide.markdown", "NOTES.MD", "Guide.Markdown", ".md", "a.b.md"] {
            assert!(!starts_in_raw_view(name, 10), "{name} opens formatted");
        }
        for name in ["notes.txt", "README", "page.mdx", "notes.text", "notes.md.txt", "notes.", "md", "x.mdown"] {
            assert!(starts_in_raw_view(name, 10), "{name} opens raw");
        }
        assert!(!starts_in_raw_view("big.md", RAW_VIEW_THRESHOLD));
        assert!(starts_in_raw_view("big.md", RAW_VIEW_THRESHOLD + 1), "over 2 MiB: raw whatever the extension");
        let (_, opened) = Session::open_in(b"# T\n", encoding_rs::WINDOWS_1252, None, true);
        assert!(opened.raw_view && opened.doc.is_none() && opened.text.as_ref().is_some_and(|(t, _)| t == "# T\n"));
        let (_, opened) = Session::open_in(b"# T\n", encoding_rs::WINDOWS_1252, None, false);
        assert!(!opened.raw_view && opened.doc.is_some() && opened.text.is_none());
    }
}
