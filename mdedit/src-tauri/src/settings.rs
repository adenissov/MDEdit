//! Settings (§11.5, §12.4, W-5): one JSON file. Portable mode keeps it next to the executable
//! (`mdedit-settings.json`, when it exists or the folder accepts a probe file); otherwise it is
//! `%APPDATA%\MDEdit\settings.json`. Unknown keys are kept; writes are atomic. Milestone 5 uses it
//! for the recent files only; the Settings dialog and the other keys are milestone 6.

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

pub struct Settings {
    path: Option<PathBuf>,
    value: Map<String, Value>,
    /// The settings file could not be read: it was kept under this name and defaults are used
    /// (review F7); the first window says so.
    pub kept_unreadable: Option<PathBuf>,
}

/** Reads settings JSON: a UTF-8 BOM is accepted (editors add one); anything but an object is an error. */
fn parse(bytes: &[u8]) -> Result<Map<String, Value>, String> {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    match serde_json::from_slice::<Value>(bytes).map_err(|e| e.to_string())? {
        Value::Object(m) => Ok(m),
        _ => Err("not a JSON object".into()),
    }
}

/// A free name next to `path` for keeping an unreadable file: `<name>.bak`, `<name>.1.bak` ….
fn backup_name(path: &Path) -> PathBuf {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    (0..1000).map(|i| path.with_file_name(if i == 0 { format!("{name}.bak") } else { format!("{name}.{i}.bak") })).find(|p| !p.exists()).unwrap_or_else(|| path.with_file_name(format!("{name}.bak")))
}

/// Where the settings live (§12.4). An `e2e` build (never shipped) takes the folder from
/// MDEDIT_SETTINGS_DIR, so the tests never touch the user's.
pub fn locate() -> Option<PathBuf> {
    if cfg!(feature = "e2e") {
        if let Some(dir) = std::env::var_os("MDEDIT_SETTINGS_DIR") {
            return Some(PathBuf::from(dir).join("mdedit-settings.json"));
        }
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        let portable = dir.join("mdedit-settings.json");
        if portable.exists() || writable(&dir) {
            return Some(portable);
        }
    }
    std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join("MDEdit").join("settings.json"))
}

fn writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".mdedit-probe-{}", std::process::id()));
    let ok = std::fs::File::create_new(&probe).is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

impl Settings {
    /// Reads the settings. A file that exists but cannot be read as settings is never overwritten:
    /// it is renamed to `….bak` (kept for the user), defaults are used, and `kept_unreadable` says
    /// where it went (review F7).
    pub fn load(path: Option<PathBuf>) -> Settings {
        let mut kept_unreadable = None;
        let value = match path.as_ref().map(|p| (p, std::fs::read(p))) {
            Some((p, Ok(bytes))) => match parse(&bytes) {
                Ok(m) => m,
                Err(e) => {
                    let bak = backup_name(p);
                    match std::fs::rename(p, &bak) {
                        Ok(()) => kept_unreadable = Some(bak),
                        Err(_) => {
                            eprintln!("MDEdit: settings unreadable ({e}) and not renamed; they are not written this session");
                            return Settings { path: None, value: Map::new(), kept_unreadable: Some(p.clone()) };
                        }
                    }
                    Map::new()
                }
            },
            _ => Map::new(),
        };
        Settings { path, value, kept_unreadable }
    }

    /// The notice about an unreadable settings file, once (the first window shows it).
    pub fn take_notice(&mut self) -> Option<serde_json::Value> {
        let p = self.kept_unreadable.take()?;
        let kind = if self.path.is_some() { "kept" } else { "unwritable" };
        Some(json!({"kind": kind, "path": p.to_string_lossy()}))
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        self.value.get(key)
    }

    /// Sets `key` and writes the file (errors are reported, not fatal: settings are a convenience).
    pub fn set(&mut self, key: &str, v: Value) {
        self.set_many(vec![(key.to_string(), v)]);
    }

    /// Sets several keys with one write of the file.
    pub fn set_many(&mut self, values: Vec<(String, Value)>) {
        for (k, v) in values {
            self.value.insert(k, v);
        }
        self.flush();
    }

    /// Sets `key` without writing the file; a later `set` or `flush` writes it (window geometry while
    /// a window is dragged).
    pub fn set_unsaved(&mut self, key: &str, v: Value) {
        self.value.insert(key.to_string(), v);
    }

    /// Writes the file.
    pub fn flush(&mut self) {
        self.value.entry("version").or_insert(json!(1));
        let Some(path) = &self.path else { return };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let bytes = serde_json::to_vec_pretty(&self.value).expect("settings are valid JSON");
        if let Err(e) = mdedit_platform::fs::write_atomically(path, &bytes) {
            eprintln!("MDEdit: settings not saved: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("mdedit-settings-test-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_bom_is_accepted_and_unknown_keys_kept() {
        let d = dir();
        let f = d.join("mdedit-settings.json");
        std::fs::write(&f, b"\xEF\xBB\xBF{\"theme\":\"dark\",\"myKey\":42}").unwrap();
        let mut s = Settings::load(Some(f.clone()));
        assert_eq!(s.get("theme"), Some(&json!("dark")));
        assert!(s.kept_unreadable.is_none());
        s.set("zoom", json!(1.5));
        let again = Settings::load(Some(f));
        assert_eq!((again.get("myKey"), again.get("theme"), again.get("zoom")), (Some(&json!(42)), Some(&json!("dark")), Some(&json!(1.5))));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn an_unreadable_file_is_kept_aside_not_overwritten() {
        let d = dir();
        let f = d.join("mdedit-settings.json");
        let bad = b"{\"theme\":\"dark\",\"recent\":[\"C:\\a.md\"]";
        std::fs::write(&f, bad).unwrap();
        let mut s = Settings::load(Some(f.clone()));
        let kept = s.kept_unreadable.clone().expect("kept");
        assert_eq!(kept, d.join("mdedit-settings.json.bak"));
        assert_eq!(std::fs::read(&kept).unwrap(), bad);
        s.set("zoom", json!(2.0));
        assert_eq!(std::fs::read(&kept).unwrap(), bad, "the kept file is never written");
        // A second bad file does not replace the first copy.
        std::fs::write(&f, b"nonsense").unwrap();
        let s2 = Settings::load(Some(f.clone()));
        assert_eq!(s2.kept_unreadable, Some(d.join("mdedit-settings.json.1.bak")));
        let _ = std::fs::remove_dir_all(d);
    }
}
