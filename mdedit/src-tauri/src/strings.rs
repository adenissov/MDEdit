//! The few texts Rust shows itself (native dialogs, §11.8): the webview's strings file, embedded.
//! Access-key markers (`&`) are kept for the dialogs that use them and dropped elsewhere.

use serde_json::Value;
use std::sync::OnceLock;

fn table() -> &'static serde_json::Map<String, Value> {
    static TABLE: OnceLock<serde_json::Map<String, Value>> = OnceLock::new();
    TABLE.get_or_init(|| serde_json::from_str(include_str!("../../ui/src/strings/en.json")).expect("ui/src/strings/en.json is valid JSON"))
}

/// The string for `key` with `{name}` placeholders filled in; the key itself when it is missing.
pub fn t(key: &str, params: &[(&str, &str)]) -> String {
    let mut s = table().get(key).and_then(Value::as_str).unwrap_or(key).to_string();
    for (k, v) in params {
        s = s.replace(&format!("{{{k}}}"), v);
    }
    s
}

/// `t` without access-key markers (for message boxes and titles).
pub fn plain(key: &str, params: &[(&str, &str)]) -> String {
    t(key, params).replace('&', "")
}

#[cfg(test)]
mod tests {
    #[test]
    fn strings_are_found_and_filled() {
        assert_eq!(super::t("encoding.ansi", &[("name", "windows-1252")]), "ANSI (windows-1252)");
        assert_eq!(super::plain("dialog.encoding", &[]), "Encoding:");
        assert_eq!(super::t("no.such.key", &[]), "no.such.key");
    }
}
