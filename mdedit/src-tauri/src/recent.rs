//! Recent files (§8.6, F-9): the ten most recent paths in the settings, newest first, compared
//! without case; updated on open and save. Entries that no longer exist are removed when chosen.

use crate::settings::Settings;
use serde_json::{json, Value};
use std::path::Path;

pub const MAX: usize = 10;

pub fn list(settings: &Settings) -> Vec<String> {
    settings.get("recent").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}

fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

pub fn add(settings: &mut Settings, path: &Path) {
    let p = path.to_string_lossy().to_string();
    let mut items = list(settings);
    items.retain(|x| !same(x, &p));
    items.insert(0, p);
    items.truncate(MAX);
    settings.set("recent", json!(items));
}

pub fn remove(settings: &mut Settings, path: &Path) {
    let p = path.to_string_lossy().to_string();
    let mut items = list(settings);
    items.retain(|x| !same(x, &p));
    settings.set("recent", json!(items));
}

pub fn clear(settings: &mut Settings) {
    settings.set("recent", json!([]));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn newest_first_without_duplicates_and_at_most_ten() {
        let dir = std::env::temp_dir().join(format!("mdedit-recent-{}", std::process::id()));
        let file = dir.join("s.json");
        let mut s = Settings::load(Some(file.clone()));
        for i in 0..12 {
            add(&mut s, &PathBuf::from(format!(r"C:\docs\f{i}.md")));
        }
        add(&mut s, &PathBuf::from(r"c:\DOCS\F5.md"));
        let l = list(&s);
        assert_eq!(l.len(), MAX);
        assert_eq!(l[0], r"c:\DOCS\F5.md");
        assert_eq!(l.iter().filter(|x| x.to_lowercase() == r"c:\docs\f5.md").count(), 1);
        // Kept on disk, with unknown keys preserved.
        let mut v: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        v["theme"] = json!("dark");
        std::fs::write(&file, v.to_string()).unwrap();
        let mut again = Settings::load(Some(file.clone()));
        assert_eq!(list(&again)[0], r"c:\DOCS\F5.md");
        clear(&mut again);
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(v["theme"], "dark");
        assert_eq!(v["recent"], json!([]));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
