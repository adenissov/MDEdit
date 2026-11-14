//! Platform abstraction (ARCHITECTURE §12.6). Skeleton only (milestone 0).
//!
//! All Windows-specific code lives in [`windows`]; the rest of the application
//! sees one trait. [`unsupported`] lets tests and non-Windows builds compile.
//! The full method list is in §12.6; methods are added with the milestones
//! that need them.

use std::path::PathBuf;

#[cfg(windows)]
pub mod windows;
pub mod unsupported;
pub mod fs;
pub mod menu;

pub trait Platform: Send + Sync {
    /// AppUserModelID (§12.2).
    fn set_app_identity(&self);
    /// The system ANSI code page as an encoding (B9; windows-1252 for 65001 or unmapped).
    fn system_ansi_encoding(&self) -> &'static encoding_rs::Encoding;
    /// `%LOCALAPPDATA%\MDEdit`.
    fn local_data_dir(&self) -> PathBuf;
}
