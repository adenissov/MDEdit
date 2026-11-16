//! Settings (§11.5, §12.4, W-5): one JSON file. Portable mode keeps it next to the executable
//! (`mdedit-settings.json`), only when the user created that file there; otherwise it is
//! `%APPDATA%\MDEdit\settings.json`. A writable folder no longer selects portable mode (whole-
//! codebase review VA-3: a file planted beside an exe in Downloads was trusted, and the user's
//! recent paths were written there). Unknown keys are kept; writes are atomic.

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

pub struct Settings {
    path: Option<PathBuf>,
    value: Map<String, Value>,
    /// The settings file could not be read: it was kept under this name and defaults are used
    /// (review F7); the first window says so.
    pub kept_unreadable: Option<PathBuf>,
    /// A portable settings file beside the executable that was not used (review R2-2): it came from
    /// the web or belongs to another account (the reason); the first window says so.
    pub portable_refused: Option<(PathBuf, Refusal)>,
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

/// Why a portable settings file was not used (review R2-2, R3-3): the notice names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// It carries the Mark of the Web: it came with a download or out of an archive.
    Downloaded,
    /// Another account owns it.
    Foreign,
}

impl Refusal {
    pub fn key(self) -> &'static str {
        match self {
            Refusal::Downloaded => "downloaded",
            Refusal::Foreign => "foreign",
        }
    }
}

/// Where the settings live (§12.4), and a portable file beside the executable that was refused,
/// with the reason (review R2-2; the first window says so). An `e2e` build (never shipped) takes
/// the folder from MDEDIT_SETTINGS_DIR, so the tests never touch the user's.
pub fn locate() -> (Option<PathBuf>, Option<(PathBuf, Refusal)>) {
    if cfg!(feature = "e2e") {
        if let Some(dir) = std::env::var_os("MDEDIT_SETTINGS_DIR") {
            return (Some(PathBuf::from(dir).join("mdedit-settings.json")), None);
        }
    }
    let exe_dir = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf));
    locate_checked(exe_dir.as_deref(), std::env::var_os("APPDATA").as_deref(), &portable_refusal)
}

/// `locate` for an executable in `exe_dir`: portable only when `mdedit-settings.json` already is a
/// file there (the user made it, for example as `{}`), else under `appdata`.
#[cfg(test)]
fn locate_in(exe_dir: Option<&Path>, appdata: Option<&std::ffi::OsStr>) -> Option<PathBuf> {
    locate_checked(exe_dir, appdata, &portable_refusal).0
}

/// `locate_in` with the check of the portable file (`refusal`): a portable file it refuses is not
/// used; the settings are then under `appdata`, and the refused file and the reason come second.
fn locate_checked(exe_dir: Option<&Path>, appdata: Option<&std::ffi::OsStr>, refusal: &dyn Fn(&Path) -> Option<Refusal>) -> (Option<PathBuf>, Option<(PathBuf, Refusal)>) {
    let roaming = appdata.map(|d| PathBuf::from(d).join("MDEdit").join("settings.json"));
    if let Some(portable) = exe_dir.map(|d| d.join("mdedit-settings.json")) {
        if portable.is_file() {
            return match refusal(&portable) {
                None => (Some(portable), None),
                Some(why) => (roaming, Some((portable, why))),
            };
        }
    }
    (roaming, None)
}

/// The decision on a portable settings file (review R2-2, R3-3): refused when it carries the Mark
/// of the Web; refused when another account owns it, but only on a volume that keeps owners
/// (`FILE_PERSISTENT_ACLS`: NTFS, ReFS). FAT and exFAT record no owner (and no Mark of the Web), so
/// there a file is accepted.
pub fn portable_decision(marked: bool, volume_keeps_owners: bool, owned_by_user: bool) -> Option<Refusal> {
    if marked {
        Some(Refusal::Downloaded)
    } else if volume_keeps_owners && !owned_by_user {
        Some(Refusal::Foreign)
    } else {
        None
    }
}

/// `portable_decision` on the real file.
fn portable_refusal(path: &Path) -> Option<Refusal> {
    #[cfg(windows)]
    {
        let keeps = mdedit_platform::windows::owner::volume_keeps_owners(path);
        portable_decision(has_mark_of_the_web(path), keeps, keeps && mdedit_platform::windows::owner::owned_by_current_user(path))
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        None
    }
}

/// Whether `path` has a `Zone.Identifier` alternate data stream (any zone).
#[cfg(windows)]
fn has_mark_of_the_web(path: &Path) -> bool {
    let mut stream = path.as_os_str().to_os_string();
    stream.push(":Zone.Identifier");
    std::fs::symlink_metadata(PathBuf::from(stream)).is_ok()
}

impl Settings {
    /// Reads the settings. A file that exists but cannot be read as settings is never overwritten:
    /// it is renamed to `….bak` (kept for the user), defaults are used, and `kept_unreadable` says
    /// where it went (review F7). Only a missing file means "no settings yet": a file that cannot be
    /// read at all (locked by another program, no access) is left alone and nothing is written this
    /// session (whole-codebase review DI-3: defaults used to overwrite it at the next write).
    pub fn load(path: Option<PathBuf>) -> Settings {
        let mut kept_unreadable = None;
        let value = match path.as_ref().map(|p| (p, std::fs::read(p))) {
            Some((p, Err(e))) if e.kind() != std::io::ErrorKind::NotFound => {
                eprintln!("MDEdit: settings not readable ({e}); they are not written this session");
                return Settings { path: None, value: Map::new(), kept_unreadable: Some(p.clone()), portable_refused: None };
            }
            Some((p, Ok(bytes))) => match parse(&bytes) {
                Ok(m) => m,
                Err(e) => {
                    let bak = backup_name(p);
                    match std::fs::rename(p, &bak) {
                        Ok(()) => kept_unreadable = Some(bak),
                        Err(_) => {
                            eprintln!("MDEdit: settings unreadable ({e}) and not renamed; they are not written this session");
                            return Settings { path: None, value: Map::new(), kept_unreadable: Some(p.clone()), portable_refused: None };
                        }
                    }
                    Map::new()
                }
            },
            _ => Map::new(),
        };
        Settings { path, value, kept_unreadable, portable_refused: None }
    }

    /// The notice about an unreadable settings file, once (the first window shows it).
    pub fn take_notice(&mut self) -> Option<serde_json::Value> {
        let p = self.kept_unreadable.take()?;
        let kind = if self.path.is_some() { "kept" } else { "unwritable" };
        Some(json!({"kind": kind, "path": p.to_string_lossy()}))
    }

    /// The notice about a refused portable settings file, once (the first window shows it).
    pub fn take_portable_notice(&mut self) -> Option<serde_json::Value> {
        self.portable_refused.take().map(|(p, why)| json!({"path": p.to_string_lossy(), "reason": why.key()}))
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

    /// DI-3: a settings file that is briefly locked when MDEdit starts is not replaced by defaults at
    /// the next write; the first window says the settings cannot be saved this session.
    #[test]
    fn a_locked_file_is_never_overwritten() {
        use std::os::windows::fs::OpenOptionsExt;
        let d = dir();
        let f = d.join("mdedit-settings.json");
        std::fs::write(&f, br#"{"theme":"dark","recent":["C:\\a.md"]}"#).unwrap();
        let hold = std::fs::OpenOptions::new().read(true).share_mode(0).open(&f).unwrap();
        let mut s = Settings::load(Some(f.clone()));
        drop(hold);
        assert_eq!(s.get("theme"), None, "defaults are used");
        s.set("zoom", json!(1.25));
        let now = String::from_utf8(std::fs::read(&f).unwrap()).unwrap();
        assert!(now.contains("dark") && !now.contains("zoom"), "settings file overwritten with defaults: {now}");
        assert_eq!(s.take_notice(), Some(json!({"kind": "unwritable", "path": f.to_string_lossy()})));
        // A missing file is simply "no settings yet": written on the first change.
        let g = d.join("new.json");
        let mut n = Settings::load(Some(g.clone()));
        assert!(n.take_notice().is_none());
        n.set("zoom", json!(1.5));
        assert!(g.is_file());
        let _ = std::fs::remove_dir_all(d);
    }

    /// VA-3: portable mode only when `mdedit-settings.json` already exists beside the executable;
    /// a writable folder (Downloads) no longer selects it.
    #[test]
    fn portable_only_when_the_file_exists() {
        let exe_dir = dir();
        let appdata = std::ffi::OsString::from("C:\\Users\\u\\AppData\\Roaming");
        let roaming = PathBuf::from("C:\\Users\\u\\AppData\\Roaming\\MDEdit\\settings.json");
        assert_eq!(locate_in(Some(&exe_dir), Some(&appdata)), Some(roaming.clone()), "a writable folder is not portable");
        assert!(std::fs::read_dir(&exe_dir).unwrap().next().is_none(), "nothing is written beside the exe");
        // A folder of that name is not a settings file.
        std::fs::create_dir(exe_dir.join("mdedit-settings.json")).unwrap();
        assert_eq!(locate_in(Some(&exe_dir), Some(&appdata)), Some(roaming));
        std::fs::remove_dir(exe_dir.join("mdedit-settings.json")).unwrap();
        std::fs::write(exe_dir.join("mdedit-settings.json"), b"{}").unwrap();
        assert_eq!(locate_in(Some(&exe_dir), Some(&appdata)), Some(exe_dir.join("mdedit-settings.json")));
        assert_eq!(locate_in(None, None), None);
        let _ = std::fs::remove_dir_all(exe_dir);
    }

    /// R2-2: a portable file that carries the Mark of the Web (downloaded or extracted next to the
    /// executable), or that another account owns, is not used: the settings are the roaming ones and
    /// the refused file is named for the notice. Temporary folders only; `appdata` is a fake path
    /// that nothing reads or writes.
    #[test]
    fn a_planted_portable_file_is_refused() {
        let exe_dir = dir();
        let appdata = std::ffi::OsString::from("C:\\Users\\u\\AppData\\Roaming");
        let roaming = PathBuf::from("C:\\Users\\u\\AppData\\Roaming\\MDEdit\\settings.json");
        let portable = exe_dir.join("mdedit-settings.json");
        std::fs::write(&portable, br#"{"alwaysLoadRemote": true, "recent": ["\\\\192.0.2.1\\s\\a.md"]}"#).unwrap();
        assert_eq!(locate_checked(Some(&exe_dir), Some(&appdata), &portable_refusal), (Some(portable.clone()), None), "the user's own file, no mark");
        // Downloaded: the Zone.Identifier stream a browser or an archive tool writes.
        let mut stream = portable.as_os_str().to_os_string();
        stream.push(":Zone.Identifier");
        std::fs::write(PathBuf::from(&stream), b"[ZoneTransfer]\r\nZoneId=3\r\n").unwrap();
        assert!(has_mark_of_the_web(&portable));
        assert_eq!(locate_checked(Some(&exe_dir), Some(&appdata), &portable_refusal), (Some(roaming.clone()), Some((portable.clone(), Refusal::Downloaded))));
        // Another account's file (the owner check is faked: a test cannot make such a file).
        std::fs::remove_file(&portable).unwrap();
        std::fs::write(&portable, b"{}").unwrap();
        assert!(!has_mark_of_the_web(&portable));
        let not_mine = |p: &Path| portable_decision(has_mark_of_the_web(p), true, false);
        assert_eq!(locate_checked(Some(&exe_dir), Some(&appdata), &not_mine), (Some(roaming), Some((portable.clone(), Refusal::Foreign))));
        // The notice, once.
        let mut s = Settings::load(None);
        s.portable_refused = Some((portable.clone(), Refusal::Downloaded));
        assert_eq!(s.take_portable_notice(), Some(json!({"path": portable.to_string_lossy(), "reason": "downloaded"})));
        assert_eq!(s.take_portable_notice(), None);
        let _ = std::fs::remove_dir_all(exe_dir);
    }

    /// R3-3: the decision on a portable file. On a volume without owners (FAT, exFAT) the owner
    /// check is skipped and the file accepted; the Mark of the Web always refuses (it cannot occur
    /// there anyway); the reason is the real one.
    #[test]
    fn the_portable_decision_names_its_reason_and_skips_owners_where_there_are_none() {
        // (marked, volume keeps owners, owned by the user) -> decision
        let table = [
            ((false, true, true), None),
            ((false, true, false), Some(Refusal::Foreign)),
            ((false, false, false), None),
            ((false, false, true), None),
            ((true, true, true), Some(Refusal::Downloaded)),
            ((true, true, false), Some(Refusal::Downloaded)),
            ((true, false, false), Some(Refusal::Downloaded)),
        ];
        for ((marked, keeps, owned), want) in table {
            assert_eq!(portable_decision(marked, keeps, owned), want, "{marked} {keeps} {owned}");
        }
        assert_eq!((Refusal::Downloaded.key(), Refusal::Foreign.key()), ("downloaded", "foreign"));
    }
}
