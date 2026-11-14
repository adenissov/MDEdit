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
    /// Sequence number of the last `session_set_dirty` applied (review F8).
    dirty_seq: u64,
    /// An error while opening the file, shown by the webview.
    pub open_error: Option<String>,
}

impl DocSession {
    /// Opens `path`, or a new document when there is none (or it cannot be read).
    pub fn open(path: Option<PathBuf>, raw: bool, ansi: &'static encoding_rs::Encoding) -> DocSession {
        let read = path.as_ref().map(|p| std::fs::read(p));
        let (core, mut opened, open_error, path) = match read {
            Some(Ok(bytes)) => {
                let (core, opened) = Session::open(&bytes, ansi, None);
                (core, opened, None, path)
            }
            // A file that does not exist yet keeps its name and is created by the first save, as in
            // Notepad and VS Code (review F12).
            Some(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {
                let (core, opened) = Session::new_document();
                (core, opened, None, path)
            }
            Some(Err(e)) => {
                let e = format!("{}: {e}", path.as_ref().map(|p| p.display().to_string()).unwrap_or_default());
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
        DocSession { core, path, opened: Some(opened), raw_reason, dirty: false, dirty_seq: 0, open_error }
    }

    /// What `doc_payload` sends: the document as opened; when the page asks again (a reload), the
    /// document as last loaded or saved, in the same view, so a reload never leaves a dead window
    /// (review F1). Unsaved edits of the old page are gone in that case; milestone 5 serves the
    /// recovery checkpoint instead.
    pub fn payload(&mut self) -> Opened {
        self.dirty = false;
        self.dirty_seq = 0;
        if let Some(opened) = self.opened.take() {
            return opened;
        }
        let text = self.core.original_text.clone();
        if self.raw_reason.is_some() {
            let raw = mdedit_core::text::eol::disassemble(&text, self.core.dominant);
            Opened { raw_view: true, doc: None, text: Some(raw) }
        } else {
            Opened { raw_view: false, doc: Some(mdedit_core::parse(&mut self.core.arena, text)), text: None }
        }
    }

    /// Applies a dirty flag sent with sequence number `seq`; false (and no change) for an older one.
    pub fn set_dirty(&mut self, dirty: bool, seq: u64) -> bool {
        if seq <= self.dirty_seq {
            return false;
        }
        self.dirty_seq = seq;
        self.dirty = dirty;
        true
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_payload_can_be_asked_for_again_after_a_reload() {
        let dir = std::env::temp_dir().join(format!("mdedit-session-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.md");
        std::fs::write(&file, "# T

text
").unwrap();
        let mut s = DocSession::open(Some(file.clone()), false, encoding_rs::WINDOWS_1252);
        let first = s.payload();
        assert!(first.doc.is_some());
        s.set_dirty(true, 1);
        let again = s.payload();
        let doc = again.doc.expect("a document again");
        assert_eq!(doc.doc.content.len(), 2);
        assert!(!s.dirty, "a reloaded page starts clean");
        // Raw view stays raw view.
        let mut r = DocSession::open(Some(file.clone()), true, encoding_rs::WINDOWS_1252);
        r.payload();
        assert_eq!(r.payload().text.map(|t| t.0), Some("# T

text
".to_string()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_file_keeps_its_name() {
        let path = std::env::temp_dir().join("mdedit-no-such-file-4711.md");
        let s = DocSession::open(Some(path.clone()), false, encoding_rs::WINDOWS_1252);
        assert_eq!(s.path.as_deref(), Some(path.as_path()));
        assert!(s.open_error.is_none());
        assert_eq!(s.title(), "mdedit-no-such-file-4711.md - MDEdit");
    }

    #[test]
    fn an_older_dirty_flag_is_ignored() {
        let mut s = DocSession::open(None, false, encoding_rs::WINDOWS_1252);
        assert!(s.set_dirty(true, 2));
        assert!(!s.set_dirty(false, 1));
        assert!(s.dirty);
    }
}
