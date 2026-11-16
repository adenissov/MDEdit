//! Platform abstraction (ARCHITECTURE §12.6, TC-6).
//!
//! All Windows-specific code lives in [`windows`]; the rest of the application sees one trait. [`unsupported`]
//! lets tests and non-Windows builds compile. The trait carries the start-up identity, the shell
//! registration (§12.1), the jump list (§12.2) and the missing-runtime message (§12.5); the file,
//! dialog, clipboard and WebView2 helpers of earlier milestones are still called as functions of
//! [`windows`] (they need window handles and WebView2 objects the trait would have to name).

use std::path::{Path, PathBuf};

#[cfg(windows)]
pub mod windows;
pub mod unsupported;
pub mod fs;
pub mod journal;
pub mod geometry;
pub mod menu;
pub mod shellreg;

pub use shellreg::Registration;

pub trait Platform: Send + Sync {
    /// AppUserModelID (§12.2): called first thing in `main`, before any window exists.
    fn set_app_identity(&self);
    /// The system ANSI code page as an encoding (B9; windows-1252 for 65001 or unmapped).
    fn system_ansi_encoding(&self) -> &'static encoding_rs::Encoding;
    /// `%LOCALAPPDATA%\MDEdit`.
    fn local_data_dir(&self) -> PathBuf;
    /// The native message for a missing WebView2 runtime (§12.5, TC-5); `true` when the user chose to
    /// open the download page (which it then opens).
    fn webview_runtime_missing_dialog(&self, title: &str, text: &str, download_url: &str) -> bool;
    /// The file types' registration as this executable finds it (§12.1, W-2).
    fn registration_status(&self, exe: &Path) -> Registration;
    /// "Register MDEdit for .md / .txt" (W-1), also the repair (W-2): writes every entry for `exe`.
    fn register_file_types(&self, exe: &Path) -> Result<(), String>;
    /// "Unregister": removes exactly what registering writes, and empties the jump list.
    fn unregister_file_types(&self) -> Result<(), String>;
    /// Opens Windows' Default Apps page for MDEdit (W-1).
    fn open_default_apps_settings(&self) -> Result<(), String>;
    /// Adds a file to the jump list's Recent category (§12.2, F-9).
    fn add_recent_document(&self, path: &Path);
    /// Empties MDEdit's jump list (never anything of other programs).
    fn clear_recent_documents(&self);
}
