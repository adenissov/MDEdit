//! Recent files (§8.6, F-9): the ten most recent paths in the settings, newest first, compared
//! without case; updated on open and save. Entries that no longer exist are removed when chosen.

use crate::settings::Settings;
use serde_json::{json, Value};
use std::path::Path;

pub const MAX: usize = 10;

pub fn list(settings: &Settings) -> Vec<String> {
    settings.get("recent").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// The recent files MDEdit may look at while it starts (review R2-2): plain local-drive paths only
/// (`C:\…` on a drive that is not a network drive), whatever wrote the settings file. Open Recent
/// still lists the others; they are touched only when the user chooses one.
pub fn startup_list(settings: &Settings) -> Vec<String> {
    list(settings).into_iter().filter(|p| crate::app::plain_local_file(Path::new(p))).collect()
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

    /// R2-2: whatever a settings file lists (a planted portable file, or a hand-edited one), start-up
    /// looks only at plain local-drive paths; Open Recent still lists everything.
    #[cfg(windows)]
    #[test]
    fn start_up_looks_only_at_plain_local_drive_paths() {
        let dir = std::env::temp_dir().join(format!("mdedit-recent-r22-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("s.json");
        let listed = [r"C:\docs\a.md", r"\\192.0.2.1\s\b.md", r"\\?\unc\192.0.2.1\s\c.md", r"\\.\UNC\192.0.2.1\s\d.md", r"\\?\GLOBALROOT\Device\Mup\192.0.2.1\s\e.md", r"\Device\Mup\192.0.2.1\s\f.md", r"\\?\C:\docs\g.md", r"docs\h.md", r"C:i.md", "//192.0.2.1/s/j.md"];
        std::fs::write(&file, json!({"recent": listed}).to_string()).unwrap();
        let s = Settings::load(Some(file));
        assert_eq!(list(&s).len(), listed.len(), "Open Recent lists them all");
        assert_eq!(startup_list(&s), vec![r"C:\docs\a.md".to_string()]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
