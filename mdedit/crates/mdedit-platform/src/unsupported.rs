//! Stub platform for tests and non-Windows builds.

use crate::Registration;
use std::path::{Path, PathBuf};

pub struct Unsupported;

impl crate::Platform for Unsupported {
    fn set_app_identity(&self) {}
    fn system_ansi_encoding(&self) -> &'static encoding_rs::Encoding {
        encoding_rs::WINDOWS_1252
    }
    fn local_data_dir(&self) -> PathBuf {
        std::env::temp_dir().join("MDEdit")
    }
    fn webview_runtime_missing_dialog(&self, title: &str, text: &str, download_url: &str) -> bool {
        eprintln!("{title}: {text} {download_url}");
        false
    }
    fn registration_status(&self, _exe: &Path) -> Registration {
        Registration::None
    }
    fn register_file_types(&self, _exe: &Path) -> Result<(), String> {
        Err("file types are registered by the package on this platform".into())
    }
    fn unregister_file_types(&self) -> Result<(), String> {
        Err("file types are registered by the package on this platform".into())
    }
    fn open_default_apps_settings(&self) -> Result<(), String> {
        Err("no default-apps page on this platform".into())
    }
    fn add_recent_document(&self, _path: &Path) {}
    fn clear_recent_documents(&self) {}
}

#[cfg(test)]
mod tests {
    use crate::Platform;

    #[test]
    fn stub_defaults_to_windows_1252() {
        assert_eq!(super::Unsupported.system_ansi_encoding(), encoding_rs::WINDOWS_1252);
        assert_eq!(super::Unsupported.registration_status(std::path::Path::new("x")), crate::Registration::None);
    }
}
