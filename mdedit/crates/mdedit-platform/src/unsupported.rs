//! Stub platform for tests and non-Windows builds.

use std::path::PathBuf;

pub struct Unsupported;

impl crate::Platform for Unsupported {
    fn set_app_identity(&self) {}
    fn system_ansi_encoding(&self) -> &'static encoding_rs::Encoding {
        encoding_rs::WINDOWS_1252
    }
    fn local_data_dir(&self) -> PathBuf {
        std::env::temp_dir().join("MDEdit")
    }
}

#[cfg(test)]
mod tests {
    use crate::Platform;

    #[test]
    fn stub_defaults_to_windows_1252() {
        assert_eq!(super::Unsupported.system_ansi_encoding(), encoding_rs::WINDOWS_1252);
    }
}
