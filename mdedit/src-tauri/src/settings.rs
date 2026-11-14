//! Settings (§11.5, §12.4, W-5): one JSON file. Portable mode keeps it next to the executable
//! (`mdedit-settings.json`, when it exists or the folder accepts a probe file); otherwise it is
//! `%APPDATA%\MDEdit\settings.json`. Unknown keys are kept; writes are atomic. Milestone 5 uses it
//! for the recent files only; the Settings dialog and the other keys are milestone 6.

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

pub struct Settings {
    path: Option<PathBuf>,
    value: Map<String, Value>,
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
    pub fn load(path: Option<PathBuf>) -> Settings {
        let value = path
            .as_ref()
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        Settings { path, value }
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        self.value.get(key)
    }

    /// Sets `key` and writes the file (errors are reported, not fatal: settings are a convenience).
    pub fn set(&mut self, key: &str, v: Value) {
        self.value.insert(key.to_string(), v);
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
