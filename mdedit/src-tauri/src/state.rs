//! Application state (§2.1 `AppState`): settings, the system code page, recovery.

use crate::settings::Settings;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;

pub struct AppState {
    pub settings: Mutex<Settings>,
    /// The system ANSI code page (B9).
    pub ansi: &'static encoding_rs::Encoding,
    /// `<local data>\recovery` (§8.5).
    pub recovery_root: Option<PathBuf>,
    /// Recovery copies left by an earlier process, found at start; the first window asks about
    /// them (§8.5).
    pub offers: Mutex<Option<Vec<Value>>>,
    /// The ids of those copies: `recovery_resolve` acts on these only (review F5).
    pub offered: Mutex<std::collections::HashSet<String>>,
    /// Temporary files of interrupted saves next to recent files, offered like recovery copies:
    /// id → (the file, the temporary file) (review F7).
    pub temporaries: Mutex<std::collections::HashMap<String, (PathBuf, PathBuf)>>,
    /// The offers of interrupted saves, from the start-up scan on its own thread (DI-1); the first
    /// window's `session_init` waits a short while for them.
    pub interrupted: Mutex<Option<std::sync::mpsc::Receiver<Vec<Value>>>>,
    /// End-to-end builds only: answers for the next native file dialogs, instead of showing them
    /// (§13.5: native dialogs cannot be driven through WebDriver). Not in the shipped build (review F6).
    #[cfg(feature = "e2e")]
    pub dialog_answers: Mutex<std::collections::VecDeque<Value>>,
    /// End-to-end builds only: with `MDEDIT_E2E_FAKE_CLIPBOARD=1` the clipboard commands use this
    /// store instead of the user's clipboard (BRIEF §4).
    #[cfg(feature = "e2e")]
    pub fake_clipboard: Mutex<Option<Value>>,
}

impl AppState {
    /// The answer an end-to-end test queued for the next file dialog; always none in the shipped build.
    pub fn e2e_dialog_answer(&self) -> Option<Value> {
        #[cfg(feature = "e2e")]
        return self.dialog_answers.lock().ok().and_then(|mut q| q.pop_front());
        #[cfg(not(feature = "e2e"))]
        None
    }
}

/// Recovery offers a window's page never showed (it failed to start, or the window closed first)
/// are offered again by the next window that starts (review CF7).
pub fn give_back_offers(offers: &Mutex<Option<Vec<Value>>>, back: Vec<Value>) {
    if back.is_empty() {
        return;
    }
    let mut o = offers.lock().unwrap_or_else(|p| p.into_inner());
    let list = o.get_or_insert_with(Vec::new);
    for v in back {
        if !list.contains(&v) {
            list.push(v);
        }
    }
}
