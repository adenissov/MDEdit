//! DocSession (§2.1, §7.2): one per window. The pure part (bytes, encoding, line endings, slice arena,
//! save decision, `last_emit`) is `mdedit_core::session::Session`; this adds the file binding.
//! Watcher, recovery state and image policy come with milestones 5 and 7.

use mdedit_core::session::{Opened, Session};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// Why a document opened in raw view (§7.3 `session_init`).
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum RawReason {
    /// Larger than 2 MiB (B19).
    Large,
    /// `--raw` on the command line (W-3).
    Cli,
}

pub struct DocSession {
    pub core: Session,
    /// The file the document is saved to; `None` for an untitled document.
    pub path: Option<PathBuf>,
    /// What the webview gets from `doc_payload`, taken once.
    pub opened: Option<Opened>,
    pub raw_reason: Option<RawReason>,
    pub dirty: bool,
    /// An error while opening the file, shown by the webview.
    pub open_error: Option<String>,
}

impl DocSession {
    /// Opens `path`, or a new document when there is none (or it cannot be read).
    pub fn open(path: Option<PathBuf>, raw: bool, ansi: &'static encoding_rs::Encoding) -> DocSession {
        let read = path.as_ref().map(|p| std::fs::read(p).map_err(|e| format!("{}: {e}", p.display())));
        let (core, mut opened, open_error, path) = match read {
            Some(Ok(bytes)) => {
                let (core, opened) = Session::open(&bytes, ansi, None);
                (core, opened, None, path)
            }
            Some(Err(e)) => {
                let (core, opened) = Session::new_document();
                (core, opened, Some(e), None)
            }
            None => {
                let (core, opened) = Session::new_document();
                (core, opened, None, None)
            }
        };
        let mut raw_reason = opened.raw_view.then_some(RawReason::Large);
        if raw && !opened.raw_view {
            // `--raw`: the raw view shows the text as loaded; the parse stays in the arena.
            opened.text = Some(mdedit_core::text::eol::disassemble(&core.original_text, core.dominant));
            opened.doc = None;
            opened.raw_view = true;
            raw_reason = Some(RawReason::Cli);
        }
        DocSession { core, path, opened: Some(opened), raw_reason, dirty: false, open_error }
    }

    /// The file name for the title bar.
    pub fn name(&self) -> String {
        self.path.as_ref().and_then(|p| p.file_name()).map_or_else(|| "Untitled".to_string(), |n| n.to_string_lossy().to_string())
    }

    /// `*name - MDEdit` (F-7); the same form as `appTitle` in the webview.
    pub fn title(&self) -> String {
        format!("{}{} - MDEdit", if self.dirty { "*" } else { "" }, self.name())
    }
}

/// All sessions, by window label.
#[derive(Default)]
pub struct Sessions {
    pub map: Mutex<HashMap<String, Arc<Mutex<DocSession>>>>,
}

impl Sessions {
    pub fn get(&self, label: &str) -> Result<Arc<Mutex<DocSession>>, String> {
        self.map.lock().map_err(|_| "session table poisoned".to_string())?.get(label).cloned().ok_or_else(|| format!("no document for window {label}"))
    }
}
