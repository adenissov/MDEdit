//! One open document without I/O (§7.2, §8.1): what was opened, how it is saved.
//! The application's `DocSession` and the CLI emit server wrap it with file access.

use crate::arena::{Arena, Generation};
use crate::emit::{EmitOptions, Emitted, emit};
use crate::model::Node;
use crate::text::{EncodingSpec, Eol, EolStats, ansi_encoding, decode, encode, eol};
use serde_json::{Value, json};
use std::sync::Arc;

/// Files above 2 MiB open in raw view (B19).
pub const RAW_VIEW_BYTES: usize = 2 * 1024 * 1024;

pub struct Session {
    pub arena: Arena,
    pub gen_: Arc<Generation>,
    /// The bytes on disk and the text they decode to (None: untitled, never saved).
    pub disk: Option<(Vec<u8>, String)>,
    pub encoding: EncodingSpec,
    pub lossy: bool,
    pub dominant: Eol,
}

/// What the webview sends whenever the document is needed (§3.1).
pub enum Snapshot {
    Delta { delta: Node, force_eol: Option<Eol> },
    Text { text: String, exceptions: Vec<(u32, Eol)>, dominant: Eol },
}

#[derive(Default)]
pub struct SaveRequest {
    pub save_as: Option<EncodingSpec>,
    /// The answer "save as UTF-8" to `needs-encoding-choice` (B9: no BOM).
    pub utf8: bool,
    pub confirm_lossy: bool,
}

pub enum SaveResult {
    Saved { bytes: Vec<u8>, warnings: Vec<String> },
    NeedsEncodingChoice { chars: Vec<char>, warnings: Vec<String> },
    NeedsLossyConfirm { warnings: Vec<String> },
}

impl Session {
    /// Opens file bytes, or an untitled document when `bytes` is None.
    pub fn open(bytes: Option<&[u8]>, ansi: &str, forced: Option<EncodingSpec>) -> Session {
        let mut arena = Arena::default();
        let (text, encoding, lossy, dominant) = match bytes {
            Some(b) => {
                let d = decode(b, ansi_encoding(ansi), forced);
                let dominant = EolStats::of(&d.text).dominant();
                (d.text, d.encoding, d.lossy, dominant)
            }
            None => (String::new(), EncodingSpec::Utf8 { bom: false }, false, Eol::CrLf),
        };
        let id = arena.next_id();
        let gen_ = arena.add(crate::parse::parse(text.clone().into(), id));
        let disk = bytes.map(|b| (b.to_vec(), text));
        Session { arena, gen_, disk, encoding, lossy, dominant }
    }

    /// The open result: `detected`, the top-level outline, the view (B19).
    pub fn info(&self) -> Value {
        let stats = EolStats::of(&self.gen_.text);
        let size = self.disk.as_ref().map_or(0, |d| d.0.len());
        json!({
            "encoding": self.encoding.label(), "bom": self.encoding.bom(),
            "eol": self.dominant.name(), "mixed_eol": stats.mixed(), "lossy": self.lossy,
            "view": if size > RAW_VIEW_BYTES { "raw" } else { "formatted" },
        })
    }

    pub fn outline(&self) -> Vec<String> {
        self.gen_.doc.content.iter().map(outline_word).collect()
    }

    /// The text of a parse for the raw view: '\n'-joined lines and the exceptions
    /// to the dominant ending (§4.9 `eolMarks`).
    pub fn raw_text(text: &str, dominant: Eol) -> (String, Vec<(u32, Eol)>) {
        eol::split_exceptions(text, dominant)
    }

    /// Raw → formatted handover: the raw text becomes a new generation (§5.1).
    pub fn parse_text(&mut self, text: &str) -> Arc<Generation> {
        let id = self.arena.next_id();
        self.arena.add(crate::parse::parse(text.into(), id))
    }

    pub fn emit(&self, delta: &Node, force_eol: Option<Eol>) -> Emitted {
        emit(&self.arena, delta, &EmitOptions { dominant: self.dominant, force_eol, new_doc: self.disk.is_none() })
    }

    /// The text a snapshot stands for.
    pub fn text_of(&self, snap: &Snapshot) -> (String, Vec<String>) {
        match snap {
            Snapshot::Delta { delta, force_eol } => {
                let e = self.emit(delta, *force_eol);
                (e.text, e.warnings)
            }
            Snapshot::Text { text, exceptions, dominant } => (eol::assemble(text, exceptions, *dominant), Vec::new()),
        }
    }

    /// Save (§4.3, §8.1, B1, B9): content equal to what is on disk writes the disk
    /// bytes; otherwise the text is encoded, or the save stops for a question.
    pub fn save(&mut self, snap: &Snapshot, req: &SaveRequest) -> SaveResult {
        let (text, warnings) = self.text_of(snap);
        let target = req.save_as.unwrap_or(if req.utf8 { EncodingSpec::Utf8 { bom: false } } else { self.encoding });
        let plain = req.save_as.is_none() && !req.utf8;
        let bytes = match &self.disk {
            Some((b, t)) if plain && *t == text => b.clone(),
            _ => {
                if self.lossy && plain && !req.confirm_lossy {
                    return SaveResult::NeedsLossyConfirm { warnings };
                }
                match encode(&text, &target) {
                    Ok(b) => b,
                    Err(u) => return SaveResult::NeedsEncodingChoice { chars: u.0, warnings },
                }
            }
        };
        if !plain || self.disk.as_ref().is_none_or(|d| d.0 != bytes) {
            self.lossy = false;
        }
        self.encoding = target;
        self.disk = Some((bytes.clone(), text));
        SaveResult::Saved { bytes, warnings }
    }
}

/// The contract's outline vocabulary (§6 `blocks`).
pub fn outline_word(n: &Node) -> String {
    match n.ty.as_str() {
        "heading" => format!("heading:{}", n.int_attr("level").unwrap_or(1)),
        "blockquote" => "quote".into(),
        "alert" => format!("alert:{}", n.str_attr("kind")),
        "bullet_list" | "ordered_list" => {
            if n.content.iter().any(|i| i.bool_attr("checked").is_some()) {
                "list:task".into()
            } else if n.ty == "bullet_list" {
                "list:bullet".into()
            } else {
                "list:ordered".into()
            }
        }
        "code_block" => match n.str_attr("info").split_whitespace().next() {
            Some(l) => format!("code:{l}"),
            None => "code".into(),
        },
        "math_block" => "math".into(),
        "html_block" => "html".into(),
        "horizontal_rule" => "hr".into(),
        "link_defs" | "raw_block" => "link_definitions".into(),
        "footnote_def" => "footnote_definition".into(),
        t => t.into(),
    }
}
