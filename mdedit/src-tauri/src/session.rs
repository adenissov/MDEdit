//! DocSession (§2.1, §7.2): one per window. The pure part (bytes, encoding, line endings, slice arena,
//! save decision, `last_emit`) is `mdedit_core::session::Session`; this adds the file binding, the
//! disk stamp and watcher (§8.4), the recovery copy (§8.5) and the page's state.
//!
//! A window's session sits in a [`Slot`]. A file given on the command line or opened later is read
//! and parsed on a worker thread while WebView2 starts (§7.6, review F13); the commands wait for it.

use crate::error::CmdError;
use crate::files::recovery::RecoveryCopy;
use crate::files::save::DiskStamp;
use crate::files::watch::{FileWatcher, Reported};
use mdedit_core::session::{Opened, Session};
use mdedit_core::EncodingSpec;
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};

/// Why a document opened in raw view (§7.3 `session_init`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RawReason {
    /// Larger than 2 MiB (B19).
    Large,
    /// `--raw` on the command line (W-3).
    Cli,
    /// An extension other than `.md` and `.markdown` (B19 v1.6, F-1 v0.8), or the raw view kept by a
    /// reopen with another encoding.
    Extension,
}

/// The view a file opens in (B19 v1.6).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StartView {
    /// By the rule: raw over 2 MiB or for an extension other than `.md` / `.markdown`; `cli`: `--raw`.
    Rule { cli: bool },
    /// The view the document is in now (Reopen with Encoding keeps it); `cli`: it was opened with `--raw`.
    Keep { raw: bool, cli: bool },
}

pub struct DocSession {
    /// Names the recovery folder (§8.5).
    pub id: String,
    pub core: Session,
    /// The file the document is saved to; `None` for an untitled document.
    pub path: Option<PathBuf>,
    /// The file as last read or written (§8.3 step 5); `None` while nothing is on disk.
    pub stamp: Option<DiskStamp>,
    /// What the window was last told about the file (§8.4).
    pub reported: Reported,
    pub watcher: Option<FileWatcher>,
    /// "Reopen with encoding" forced this one; a reload keeps it.
    pub forced: Option<EncodingSpec>,
    pub ansi: &'static encoding_rs::Encoding,
    /// What the webview gets from `doc_payload` the first time.
    pub opened: Option<Opened>,
    pub raw_reason: Option<RawReason>,
    /// The view the page is in, as it last said (`session_set_view`); `None` until it switches. A
    /// reloaded page (a renderer crash) comes back in it (review of M12).
    pub view_raw: Option<bool>,
    view_seq: u64,
    pub dirty: bool,
    /// Sequence number of the last `session_set_dirty` applied (review F8).
    dirty_seq: u64,
    /// The document was changed at least once (an untitled window that never was is "untouched"
    /// and takes the next file opened from it, §12.3).
    pub ever_dirty: bool,
    /// An error while opening the file, shown by the webview.
    pub open_error: Option<CmdError>,
    /// Pages loaded in this window (a second one is a reload: §8.5, review F1).
    pub page_loads: u32,
    /// Text the next page applies as an unsaved edit on top of the file (a recovery copy, §8.5).
    pub restore: Option<String>,
    /// The recovered copy was made on a version of the file other than the one on disk now.
    pub restored_conflict: bool,
    /// The text of the last checkpoint since the last save; served to a reloaded page.
    pub last_checkpoint: Option<String>,
    pub recovery: Option<RecoveryCopy>,
    /// The file chosen in the last Save As dialog, and the token the page names it by (review F5).
    pub save_target: Option<(String, PathBuf)>,
    pub save_targets: u64,
    /// Checkpoints with a lower number than this were sent before the last save and are dropped
    /// (review F9: one still in flight must not bring back a copy the save deleted).
    checkpoint_floor: u64,
    /// Images for this document (§9): files chosen or dropped, named by token (the page never
    /// names a file, review F5 of milestone 5), the "Load remote images" permission (IMG-6) and the
    /// remote images fetched so far.
    pub images: crate::images::SessionImages,
    /// The file the last export dialog chose, named by a token (§10).
    pub export_target: Option<crate::commands::export::ExportTarget>,
    /// An export between `export_prepare` and `export_finish`.
    pub export: Option<crate::commands::export::Prepared>,
}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

fn new_id() -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{:x}-{:x}-{:x}", t, std::process::id(), NEXT_ID.fetch_add(1, Ordering::Relaxed))
}

impl DocSession {
    fn with(core: Session, opened: Opened, path: Option<PathBuf>, ansi: &'static encoding_rs::Encoding) -> DocSession {
        let raw_reason = opened.raw_view.then_some(RawReason::Large);
        DocSession {
            id: new_id(),
            core,
            path,
            stamp: None,
            reported: Reported::Same,
            watcher: None,
            forced: None,
            ansi,
            opened: Some(opened),
            raw_reason,
            view_raw: None,
            view_seq: 0,
            dirty: false,
            dirty_seq: 0,
            ever_dirty: false,
            open_error: None,
            page_loads: 0,
            restore: None,
            restored_conflict: false,
            last_checkpoint: None,
            recovery: None,
            save_target: None,
            save_targets: 0,
            checkpoint_floor: 0,
            images: Default::default(),
            export_target: None,
            export: None,
        }
    }

    /// A new, untitled document.
    pub fn untitled(ansi: &'static encoding_rs::Encoding) -> DocSession {
        let (core, opened) = Session::new_document();
        DocSession::with(core, opened, None, ansi)
    }

    /// Opens `path` (with `forced` encoding, or detected) in the view of B19 (`raw`: `--raw`). A
    /// file that does not exist yet keeps its name and is created by the first save, as in Notepad
    /// and VS Code (review F12).
    pub fn open(path: &Path, raw: bool, ansi: &'static encoding_rs::Encoding, forced: Option<EncodingSpec>) -> DocSession {
        DocSession::open_in(path, StartView::Rule { cli: raw }, ansi, forced)
    }

    /// `open`, in the view `start` says (B19 v1.6: by the rule, or the view the document is in now).
    pub fn open_in(path: &Path, start: StartView, ansi: &'static encoding_rs::Encoding, forced: Option<EncodingSpec>) -> DocSession {
        let path = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        // The view, and why it is raw.
        let decide = |len: usize| -> Option<RawReason> {
            let large = len > mdedit_core::session::RAW_VIEW_THRESHOLD;
            match start {
                StartView::Keep { raw: false, .. } => None,
                StartView::Keep { raw: true, cli } | StartView::Rule { cli } if large || cli => Some(if large { RawReason::Large } else { RawReason::Cli }),
                StartView::Keep { raw: true, .. } => Some(RawReason::Extension),
                StartView::Rule { .. } => mdedit_core::session::starts_in_raw_view(&name, len).then_some(RawReason::Extension),
            }
        };
        let mut s = match DiskStamp::read(&path) {
            Ok((bytes, stamp)) => {
                let reason = decide(bytes.len());
                let (core, opened) = Session::open_in(&bytes, ansi, forced.clone(), reason.is_some());
                let mut s = DocSession::with(core, opened, Some(path.clone()), ansi);
                s.raw_reason = reason;
                s.stamp = Some(stamp);
                s.forced = forced;
                s
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let (core, opened) = Session::new_document();
                DocSession::with(core, opened, Some(path.clone()), ansi)
            }
            Err(e) => {
                let mut s = DocSession::untitled(ansi);
                s.open_error = Some(CmdError::new("open-failed", json!({"path": path.to_string_lossy(), "detail": e.to_string()})));
                return s;
            }
        };
        // A name that has no file yet (review F12) opens by its name too: empty, in the raw view for
        // `--raw` or an extension other than .md and .markdown.
        if s.stamp.is_none() && s.open_error.is_none() && s.raw_reason.is_none() {
            if let Some(reason) = decide(0) {
                if let Some(o) = s.opened.as_mut() {
                    o.text = Some(mdedit_core::text::eol::disassemble(&s.core.original_text, s.core.dominant));
                    o.doc = None;
                    o.raw_view = true;
                }
                s.raw_reason = Some(reason);
            }
        }
        s
    }

    /// An untitled window that was never changed takes the next file opened from it (§12.3).
    pub fn untouched(&self) -> bool {
        self.path.is_none() && !self.ever_dirty && self.core.original_bytes.is_none() && self.restore.is_none() && self.open_error.is_none()
    }

    /// What `doc_payload` sends: the document as opened; when the page asks again (a reload or a
    /// renderer crash), the document as last loaded or saved, in the same view, so a reload never
    /// leaves a dead window (review F1); the page then applies the last checkpoint (`restore`).
    pub fn payload(&mut self) -> Opened {
        self.dirty = false;
        self.dirty_seq = 0;
        self.view_seq = 0;
        if let Some(opened) = self.opened.take() {
            return opened;
        }
        let text = self.core.original_text.clone();
        if self.raw_now() {
            let raw = mdedit_core::text::eol::disassemble(&text, self.core.dominant);
            Opened { raw_view: true, doc: None, text: Some(raw) }
        } else {
            Opened { raw_view: false, doc: Some(mdedit_core::parse(&mut self.core.arena, text)), text: None }
        }
    }

    /// Whether the document is in the raw view now: the view the page last said it switched to, else
    /// the one it opened in.
    pub fn raw_now(&self) -> bool {
        self.view_raw.unwrap_or(self.raw_reason.is_some())
    }

    /// The page switched views (`session_set_view`); `seq` numbers the switches of one page, and an
    /// older call that arrives late is ignored (as for the dirty flag, review F8).
    pub fn set_view(&mut self, raw: bool, seq: u64) {
        if seq > self.view_seq {
            self.view_seq = seq;
            self.view_raw = Some(raw);
        }
    }

    /// A page starts (`session_init`). From the second one on it is a reload: the last checkpoint
    /// comes back as an unsaved edit.
    pub fn page_started(&mut self) {
        self.page_loads += 1;
        // A new page numbers its checkpoints from 1 again.
        self.checkpoint_floor = 0;
        if self.page_loads > 1 && self.restore.is_none() {
            self.restore = self.last_checkpoint.clone();
        }
    }

    /// A checkpoint the page numbered `seq` may be written: it was not sent before the last save.
    pub fn accept_checkpoint(&self, seq: u64) -> bool {
        seq >= self.checkpoint_floor
    }

    /// A save succeeded after the page had sent checkpoints up to `seq`: those are outdated.
    pub fn checkpoints_saved(&mut self, seq: u64) {
        self.checkpoint_floor = self.checkpoint_floor.max(seq + 1);
    }

    /// Applies a dirty flag sent with sequence number `seq`; false (and no change) for an older one.
    pub fn set_dirty(&mut self, dirty: bool, seq: u64) -> bool {
        if seq <= self.dirty_seq {
            return false;
        }
        self.dirty_seq = seq;
        self.dirty = dirty;
        self.ever_dirty |= dirty;
        true
    }

    /// The file name for the title bar.
    pub fn name(&self) -> String {
        self.path.as_ref().and_then(|p| p.file_name()).map_or_else(|| crate::strings::plain("app.untitled", &[]), |n| n.to_string_lossy().to_string())
    }

    /// `*name - MDEdit` (F-7); the same form as `appTitle` in the webview.
    pub fn title(&self) -> String {
        format!("{}{} - MDEdit", if self.dirty { "*" } else { "" }, self.name())
    }

    /// After a successful save: the file is the saved bytes, the recovery copy goes (§8.3 step 5).
    pub fn saved(&mut self, path: PathBuf, stamp: Option<DiskStamp>) {
        self.stamp = stamp;
        self.reported = Reported::Same;
        self.path = Some(path);
        self.last_checkpoint = None;
        self.restore = None;
        self.restored_conflict = false;
        if let Some(copy) = self.recovery.take() {
            copy.delete();
        }
    }
}

/// A window's session; empty while the file is still being read on a worker thread.
pub struct Slot {
    state: Mutex<Option<DocSession>>,
    ready: Condvar,
    /// The webview answered the last close request (§7.6). Outside the session's lock, so the
    /// window's event handler never waits for a save or a parse.
    pub close_answered: AtomicBool,
    /// The page has started and listens for `close-requested` (review CF7): until it says so, a
    /// close closes the window at once (a page that failed to start cannot answer).
    pub page_listens: AtomicBool,
    /// The session is dirty, or was ever dirty, or holds a text to restore (review R2-3): kept
    /// outside the session's lock after every command, so the close handler can read it without
    /// waiting. Only a window whose session never changed closes at once while its page does not
    /// listen.
    changed: AtomicBool,
    /// Recovery offers handed to this window's page and not yet acknowledged (review CF7): they go
    /// back to the application if the page fails to start or the window closes first.
    lent_offers: Mutex<Option<Vec<serde_json::Value>>>,
    closed: AtomicBool,
}

impl Slot {
    pub fn loading() -> Arc<Slot> {
        Arc::new(Slot {
            state: Mutex::new(None),
            ready: Condvar::new(),
            close_answered: AtomicBool::new(false),
            page_listens: AtomicBool::new(false),
            changed: AtomicBool::new(false),
            lent_offers: Mutex::new(None),
            closed: AtomicBool::new(false),
        })
    }

    /// Recovery offers go to this window's page (review CF7); `settle_offers` ends the loan.
    pub fn lend_offers(&self, offers: Vec<serde_json::Value>) {
        if !offers.is_empty() {
            let mut lent = self.lent_offers.lock().unwrap_or_else(|p| p.into_inner());
            let list = lent.get_or_insert_with(Vec::new);
            for o in offers {
                if !list.contains(&o) {
                    list.push(o);
                }
            }
        }
    }

    /// The offers lent to this window's page and not yet acknowledged: a reloaded page is sent them
    /// again (review R2-3).
    pub fn lent_offers(&self) -> Vec<serde_json::Value> {
        self.lent_offers.lock().unwrap_or_else(|p| p.into_inner()).clone().unwrap_or_default()
    }

    /// Whether the session is or was ever dirty, or holds a text to restore (see `changed`).
    pub fn changed(&self) -> bool {
        self.changed.load(Ordering::SeqCst)
    }

    fn note(&self, s: &DocSession) {
        self.changed.store(s.dirty || s.ever_dirty || s.restore.is_some(), Ordering::SeqCst);
    }

    /// The page acknowledged the offers (`taken`) or will never show them: the ones to give back.
    pub fn settle_offers(&self, taken: bool) -> Vec<serde_json::Value> {
        let lent = self.lent_offers.lock().unwrap_or_else(|p| p.into_inner()).take().unwrap_or_default();
        if taken { Vec::new() } else { lent }
    }

    /// Puts a session in (the worker's result, or another document for this window); the old one
    /// is returned.
    pub fn fill(&self, s: DocSession) -> Option<DocSession> {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        self.note(&s);
        let old = state.replace(s);
        self.ready.notify_all();
        old
    }

    /// Puts `s` in only while `replaceable` holds for the session there now, checked under the lock
    /// (review DI-4: text typed into an untitled window while a file was read for it). Otherwise `s`
    /// comes back.
    pub fn fill_if(&self, s: DocSession, replaceable: impl FnOnce(&DocSession) -> bool) -> Result<Option<DocSession>, DocSession> {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        if self.closed.load(Ordering::SeqCst) || !state.as_ref().is_some_and(replaceable) {
            return Err(s);
        }
        self.note(&s);
        let old = state.replace(s);
        self.ready.notify_all();
        Ok(old)
    }

    /// Runs `f` on the session, waiting while it loads.
    pub fn with<T>(&self, f: impl FnOnce(&mut DocSession) -> T) -> Result<T, CmdError> {
        let mut state = self.state.lock().map_err(|_| CmdError::internal("the session is poisoned"))?;
        while state.is_none() {
            if self.closed.load(Ordering::SeqCst) {
                return Err(CmdError::internal("the window was closed"));
            }
            state = self.ready.wait(state).map_err(|_| CmdError::internal("the session is poisoned"))?;
        }
        let s = state.as_mut().expect("filled");
        let out = f(s);
        self.note(s);
        Ok(out)
    }

    /// Takes the session out (the window closes); commands waiting for it fail instead of waiting
    /// for ever (review F13).
    pub fn take(&self) -> Option<DocSession> {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        self.closed.store(true, Ordering::SeqCst);
        self.ready.notify_all();
        state.take()
    }
}

/// All sessions, by window label.
#[derive(Default)]
pub struct Sessions {
    pub map: Mutex<HashMap<String, Arc<Slot>>>,
}

impl Sessions {
    pub fn get(&self, label: &str) -> Result<Arc<Slot>, CmdError> {
        self.find(label).ok_or_else(|| CmdError::internal(format!("no document for window {label}")))
    }

    pub fn find(&self, label: &str) -> Option<Arc<Slot>> {
        self.map.lock().ok()?.get(label).cloned()
    }

    pub fn insert(&self, label: &str, slot: Arc<Slot>) {
        self.map.lock().unwrap_or_else(|p| p.into_inner()).insert(label.to_string(), slot);
    }

    pub fn remove(&self, label: &str) -> Option<Arc<Slot>> {
        self.map.lock().unwrap_or_else(|p| p.into_inner()).remove(label)
    }

    pub fn labels(&self) -> Vec<String> {
        let mut l: Vec<String> = self.map.lock().map(|m| m.keys().cloned().collect()).unwrap_or_default();
        l.sort();
        l
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mdedit-session-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_payload_can_be_asked_for_again_after_a_reload() {
        let dir = temp("reload");
        let file = dir.join("a.md");
        std::fs::write(&file, "# T\n\ntext\n").unwrap();
        let mut s = DocSession::open(&file, false, encoding_rs::WINDOWS_1252, None);
        s.page_started();
        let first = s.payload();
        assert!(first.doc.is_some());
        s.set_dirty(true, 1);
        s.last_checkpoint = Some("# T\n\nedited\n".into());
        s.page_started();
        let again = s.payload();
        let doc = again.doc.expect("a document again");
        assert_eq!(doc.doc.content.len(), 2);
        assert!(!s.dirty, "a reloaded page starts from the file");
        assert_eq!(s.restore.as_deref(), Some("# T\n\nedited\n"), "and gets the last checkpoint back as an edit");
        // Raw view stays raw view.
        let mut r = DocSession::open(&file, true, encoding_rs::WINDOWS_1252, None);
        r.payload();
        assert_eq!(r.payload().text.map(|t| t.0), Some("# T\n\ntext\n".to_string()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// B19 (contract v1.6): the starting view by extension; a reopen keeps the view it is given.
    #[test]
    fn the_starting_view_by_extension_and_a_reopen_keeps_the_view() {
        let dir = temp("b19");
        let ansi = encoding_rs::WINDOWS_1252;
        let view = |s: &DocSession| (s.opened.as_ref().unwrap().raw_view, s.raw_reason);
        for name in ["a.md", "b.markdown", "C.MD"] {
            std::fs::write(dir.join(name), "# T\n").unwrap();
            assert_eq!(view(&DocSession::open(&dir.join(name), false, ansi, None)), (false, None), "{name}");
        }
        for name in ["notes.txt", "README", "x.md.txt"] {
            std::fs::write(dir.join(name), "# T\n").unwrap();
            let s = DocSession::open(&dir.join(name), false, ansi, None);
            assert_eq!(view(&s), (true, Some(RawReason::Extension)), "{name}");
            assert_eq!(s.opened.as_ref().unwrap().text.as_ref().map(|t| t.0.as_str()), Some("# T\n"));
        }
        assert_eq!(view(&DocSession::open(&dir.join("a.md"), true, ansi, None)), (true, Some(RawReason::Cli)), "--raw");
        let utf8 = || EncodingSpec::for_save_as("utf-8");
        let txt = dir.join("notes.txt");
        assert_eq!(view(&DocSession::open_in(&txt, StartView::Keep { raw: false, cli: false }, ansi, utf8())), (false, None), "a .txt switched to formatted stays formatted");
        assert_eq!(view(&DocSession::open_in(&dir.join("a.md"), StartView::Keep { raw: true, cli: false }, ansi, utf8())), (true, Some(RawReason::Extension)), "a .md switched to raw stays raw");
        assert_eq!(view(&DocSession::open_in(&dir.join("a.md"), StartView::Keep { raw: true, cli: true }, ansi, utf8())), (true, Some(RawReason::Cli)), "--raw is remembered");
        // A name that has no file yet opens by its name as well.
        let new_txt = DocSession::open(&dir.join("new.txt"), false, ansi, None);
        assert_eq!(view(&new_txt), (true, Some(RawReason::Extension)));
        assert!(new_txt.stamp.is_none() && new_txt.opened.as_ref().unwrap().text.is_some());
        assert_eq!(view(&DocSession::open(&dir.join("new.md"), false, ansi, None)), (false, None));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Review of M12: a reloaded page (a renderer crash) comes back in the view the document is in,
    /// not the one it opened in; a late, older switch report is ignored.
    #[test]
    fn a_reloaded_page_comes_back_in_the_current_view() {
        let dir = temp("view-now");
        let ansi = encoding_rs::WINDOWS_1252;
        std::fs::write(dir.join("a.md"), "# T
").unwrap();
        std::fs::write(dir.join("b.txt"), "# T
").unwrap();
        let mut s = DocSession::open(&dir.join("a.md"), false, ansi, None);
        s.page_started();
        assert!(s.payload().doc.is_some());
        s.set_view(true, 1);
        s.set_view(false, 1);
        assert!(s.raw_now(), "the older report is ignored");
        s.page_started();
        let again = s.payload();
        assert!(again.raw_view && again.doc.is_none() && again.text.is_some(), "back in the raw view");
        let mut t = DocSession::open(&dir.join("b.txt"), false, ansi, None);
        t.page_started();
        assert!(t.payload().text.is_some());
        t.set_view(false, 1);
        t.page_started();
        let again = t.payload();
        assert!(!again.raw_view && again.doc.is_some(), "back in the formatted view");
        // A new page numbers its switches from 1 again.
        t.set_view(true, 1);
        assert!(t.raw_now());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_file_keeps_its_name() {
        let path = std::env::temp_dir().join("mdedit-no-such-file-4711.md");
        let s = DocSession::open(&path, false, encoding_rs::WINDOWS_1252, None);
        assert_eq!(s.path.as_deref(), Some(path.as_path()));
        assert!(s.open_error.is_none());
        assert!(s.stamp.is_none());
        assert_eq!(s.title(), "mdedit-no-such-file-4711.md - MDEdit");
    }

    #[test]
    fn an_older_dirty_flag_is_ignored() {
        let mut s = DocSession::untitled(encoding_rs::WINDOWS_1252);
        assert!(s.untouched());
        assert!(s.set_dirty(true, 2));
        assert!(!s.set_dirty(false, 1));
        assert!(s.dirty);
        assert!(!s.untouched(), "a changed untitled window keeps its document");
    }

    #[test]
    fn a_checkpoint_sent_before_a_save_is_dropped() {
        let mut s = DocSession::untitled(encoding_rs::WINDOWS_1252);
        s.page_started();
        assert!(s.accept_checkpoint(1));
        // The page sent checkpoint 3, then saved; checkpoint 3 reaches Rust only after the save.
        s.checkpoints_saved(3);
        assert!(!s.accept_checkpoint(3));
        assert!(s.accept_checkpoint(4));
        // A reloaded page numbers from 1 again.
        s.page_started();
        assert!(s.accept_checkpoint(1));
    }

    #[test]
    fn a_command_waiting_for_a_closed_window_fails() {
        let slot = Slot::loading();
        let s2 = slot.clone();
        let t = std::thread::spawn(move || s2.with(|s| s.name()).is_err());
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert!(slot.take().is_none());
        assert!(t.join().unwrap(), "the waiting command fails instead of waiting for ever");
    }

    #[test]
    fn a_loading_slot_waits_for_its_session() {
        let slot = Slot::loading();
        let s2 = slot.clone();
        let t = std::thread::spawn(move || s2.with(|s| s.name()).unwrap());
        std::thread::sleep(std::time::Duration::from_millis(50));
        slot.fill(DocSession::untitled(encoding_rs::WINDOWS_1252));
        assert_eq!(t.join().unwrap(), "Untitled");
    }


    /// CF7: recovery offers are only lent to a page; a page that fails to start (or a window that
    /// closes first) gives them back for the next window, and a page that shows them takes them.
    #[test]
    fn recovery_offers_wait_for_a_page_that_shows_them() {
        let app_offers = Mutex::new(None);
        let slot = Slot::loading();
        assert!(!slot.page_listens.load(Ordering::SeqCst), "a new page does not answer close requests yet");
        let offers = vec![json!({"id": "a"}), json!({"id": "tmp-1", "kind": "interrupted"})];
        slot.lend_offers(offers.clone());
        crate::state::give_back_offers(&app_offers, slot.settle_offers(false));
        assert_eq!(app_offers.lock().unwrap().clone(), Some(offers.clone()), "a failed page gives them back");
        // the next window takes them and shows them
        let next = Slot::loading();
        next.lend_offers(app_offers.lock().unwrap().take().unwrap());
        crate::state::give_back_offers(&app_offers, next.settle_offers(true));
        assert_eq!(app_offers.lock().unwrap().clone(), None);
        assert!(next.settle_offers(false).is_empty(), "settled once");
        // given back twice, an offer is listed once
        crate::state::give_back_offers(&app_offers, offers.clone());
        crate::state::give_back_offers(&app_offers, offers.clone());
        assert_eq!(app_offers.lock().unwrap().as_ref().map(Vec::len), Some(2));
    }
    /// R2-3: a page reloaded (a renderer crash) is sent the offers lent to the page before it and
    /// never acknowledged; and a window may close without asking only while its document never
    /// changed (the close handler reads `changed` without the session's lock).
    #[test]
    fn a_reloaded_page_gets_the_unacknowledged_offers_and_a_changed_document_is_asked_about() {
        let slot = Slot::loading();
        slot.fill(DocSession::untitled(encoding_rs::WINDOWS_1252));
        assert!(!slot.changed(), "a new untitled document never changed");
        let offers = vec![json!({"id": "a"}), json!({"id": "tmp-1", "kind": "interrupted"})];
        // the first page's session_init
        slot.lend_offers(offers.clone());
        assert_eq!(slot.lent_offers(), offers);
        // the page is reloaded before it acknowledged them: the second session_init has no new
        // offers (the application's were taken), yet sends the lent ones again, once each
        slot.lend_offers(Vec::new());
        slot.lend_offers(vec![offers[0].clone()]);
        assert_eq!(slot.lent_offers(), offers);
        assert!(slot.settle_offers(true).is_empty());
        assert!(slot.lent_offers().is_empty());
        // typing marks the session changed; a reload clears `dirty`, never `changed`
        slot.with(|s| s.set_dirty(true, 1)).unwrap();
        assert!(slot.changed());
        slot.with(|s| {
            s.page_started();
            let _ = s.payload();
            assert!(!s.dirty);
        })
        .unwrap();
        assert!(slot.changed(), "a dirty session reloaded still asks before it closes");
        // a document saved clean still was dirty once
        slot.with(|s| s.set_dirty(false, 2)).unwrap();
        assert!(slot.changed());
        // another document put into the window decides afresh
        slot.fill(DocSession::untitled(encoding_rs::WINDOWS_1252));
        assert!(!slot.changed());
    }

    /// DI-4: a file read for an untouched untitled window goes in only if the window is still
    /// untouched once the file is read; text typed meanwhile stays.
    #[test]
    fn a_window_typed_into_while_a_file_loads_keeps_its_text() {
        let dir = temp("di4");
        let file = dir.join("a.md");
        std::fs::write(&file, "# file
").unwrap();
        let slot = Slot::loading();
        slot.fill(DocSession::untitled(encoding_rs::WINDOWS_1252));
        assert!(slot.with(|s| s.untouched()).unwrap());
        // the file is read with the lock free; meanwhile the page reports an edit
        let loaded = DocSession::open(&file, false, encoding_rs::WINDOWS_1252, None);
        slot.with(|s| s.set_dirty(true, 1)).unwrap();
        let Err(back) = slot.fill_if(loaded, DocSession::untouched) else { panic!("the window was touched") };
        assert_eq!(back.path.as_deref(), Some(file.as_path()), "the file comes back for a new window");
        assert!(slot.with(|s| s.path.is_none() && s.dirty).unwrap(), "the window keeps its document");
        // untouched, it takes the file
        let other = Slot::loading();
        other.fill(DocSession::untitled(encoding_rs::WINDOWS_1252));
        assert!(other.fill_if(back, DocSession::untouched).is_ok());
        assert!(other.with(|s| s.path.is_some()).unwrap());
        // a closed window takes nothing
        other.take();
        assert!(other.fill_if(DocSession::untitled(encoding_rs::WINDOWS_1252), |_| true).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
