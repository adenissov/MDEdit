//! Errors of the command layer (§7.3, TC-7; review F9): a `code` and its `params`, never an English
//! sentence. The webview formats the message from its strings file (`ui/src/strings/en.json`).

use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize)]
pub struct CmdError {
    pub code: &'static str,
    pub params: Value,
}

impl CmdError {
    pub fn new(code: &'static str, params: Value) -> CmdError {
        CmdError { code, params }
    }

    /// A defect, not something the user caused: a panic in the core, a poisoned lock, a bad request.
    pub fn internal(detail: impl std::fmt::Display) -> CmdError {
        CmdError::new("internal", json!({"detail": detail.to_string()}))
    }
}

/// The core's request parsing reports plain strings; they are defects of the webview's request.
impl From<String> for CmdError {
    fn from(detail: String) -> CmdError {
        CmdError::new("bad-request", json!({"detail": detail}))
    }
}

impl From<&str> for CmdError {
    fn from(detail: &str) -> CmdError {
        CmdError::from(detail.to_string())
    }
}

impl From<tauri::Error> for CmdError {
    fn from(e: tauri::Error) -> CmdError {
        CmdError::internal(e)
    }
}

pub type CmdResult<T> = Result<T, CmdError>;
