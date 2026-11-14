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
    /// End-to-end builds only: answers for the next native file dialogs, instead of showing them
    /// (§13.5: native dialogs cannot be driven through WebDriver).
    pub dialog_answers: Mutex<std::collections::VecDeque<Value>>,
}
