//! Crash recovery (§8.5, F-11). While a document has unsaved changes the webview sends checkpoints;
//! each is written to `<local data>\recovery\<session id>\` as `content.md` (UTF-8, the document's
//! own line endings) and `meta.json`, by temporary file and rename. The document's own file is never
//! touched. `lock` is held open without sharing while the session lives, so at start every folder
//! whose lock can be opened belongs to a process that ended without closing it: those are offered.
//! The copy is deleted after a successful save, on a normal close, and when the document becomes
//! clean again; a copy is only ever removed by that or by the user's "Discard".

use crate::files::save::write_atomically;
use serde_json::{json, Value};
use std::fs::File;
use std::path::{Path, PathBuf};

/// `%LOCALAPPDATA%\MDEdit` (W-5 accepts the traces there). An `e2e` build (never shipped) takes it
/// from MDEDIT_LOCAL_DATA, so the tests never see the user's recovery copies.
pub fn local_data_dir() -> Option<PathBuf> {
    if cfg!(feature = "e2e") {
        if let Some(dir) = std::env::var_os("MDEDIT_LOCAL_DATA") {
            return Some(PathBuf::from(dir));
        }
    }
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("MDEdit"))
}

pub fn root() -> Option<PathBuf> {
    local_data_dir().map(|d| d.join("recovery"))
}

/// Opens `lock` in `dir` exclusively: no other handle, in this or another process, can open it.
fn take_lock(dir: &Path) -> std::io::Result<File> {
    let mut o = std::fs::OpenOptions::new();
    o.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut o, 0);
    o.open(dir.join("lock"))
}

/// The recovery copy of one live session.
pub struct RecoveryCopy {
    dir: PathBuf,
    _lock: File,
}

impl RecoveryCopy {
    /// A new folder for session `id`, locked.
    pub fn create(root: &Path, id: &str) -> std::io::Result<RecoveryCopy> {
        let dir = root.join(id);
        std::fs::create_dir_all(&dir)?;
        let lock = take_lock(&dir)?;
        Ok(RecoveryCopy { dir, _lock: lock })
    }

    /// Takes over the folder of a recovered document (it was offered, so nobody holds it).
    pub fn adopt(root: &Path, id: &str) -> std::io::Result<RecoveryCopy> {
        let dir = root.join(id);
        if !dir.is_dir() {
            return Err(std::io::Error::from(std::io::ErrorKind::NotFound));
        }
        let lock = take_lock(&dir)?;
        Ok(RecoveryCopy { dir, _lock: lock })
    }

    pub fn write(&self, text: &str, meta: &Value) -> Result<(), String> {
        write_atomically(&self.dir.join("content.md"), text.as_bytes()).map_err(|e| e.to_string())?;
        let meta = serde_json::to_vec_pretty(meta).expect("meta is valid JSON");
        write_atomically(&self.dir.join("meta.json"), &meta).map_err(|e| e.to_string())
    }

    /// Deletes the copy (save, normal close, clean again).
    pub fn delete(self) {
        let dir = self.dir.clone();
        drop(self);
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// One document a previous process left behind (`session_init` → `recoveryOffers`).
pub fn scan(root: &Path) -> Vec<Value> {
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    let mut offers = Vec::new();
    for e in entries.flatten() {
        let dir = e.path();
        if !dir.is_dir() {
            continue;
        }
        // Held by a live process (this one or another MDEdit): not an orphan.
        let Ok(lock) = take_lock(&dir) else { continue };
        drop(lock);
        let id = e.file_name().to_string_lossy().to_string();
        match read(root, &id) {
            Some((content, meta)) => offers.push(json!({
                "id": id,
                "path": meta.get("originalPath").cloned().unwrap_or(Value::Null),
                "updatedAt": meta.get("updatedAt").cloned().unwrap_or(Value::Null),
                "chars": content.chars().count(),
            })),
            // A folder without a text (the process ended before its first checkpoint was written).
            None => {
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
    }
    offers.sort_by_key(|o| std::cmp::Reverse(o["updatedAt"].as_u64().unwrap_or(0)));
    offers
}

/// The text and meta data of a recovery copy.
pub fn read(root: &Path, id: &str) -> Option<(String, Value)> {
    if id.is_empty() || id.contains(['/', '\\', '.', ':']) {
        return None;
    }
    let dir = root.join(id);
    let content = std::fs::read(dir.join("content.md")).ok()?;
    // The text is what matters: a copy whose meta data is missing or damaged (the process ended
    // between the two writes) is still offered, as an untitled document.
    let meta: Value = std::fs::read(dir.join("meta.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({}));
    Some((String::from_utf8_lossy(&content).into_owned(), meta))
}

/// "Discard": removes an orphaned copy (never one a live session holds).
pub fn discard(root: &Path, id: &str) {
    if read(root, id).is_none() {
        return;
    }
    let dir = root.join(id);
    if let Ok(lock) = take_lock(&dir) {
        drop(lock);
        let _ = std::fs::remove_dir_all(dir);
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_copies_of_ended_sessions_are_offered() {
        let root = std::env::temp_dir().join(format!("mdedit-recovery-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let live = RecoveryCopy::create(&root, "live1").unwrap();
        live.write("live text", &json!({"originalPath": null, "updatedAt": 5})).unwrap();
        let ended = RecoveryCopy::create(&root, "ended1").unwrap();
        ended.write("# Héllo\r\nworld\r\n", &json!({"originalPath": "C:\\x.md", "updatedAt": 7})).unwrap();
        drop(ended); // the process "crashed": the lock is released, the folder stays
        let offers = scan(&root);
        assert_eq!(offers.len(), 1, "{offers:?}");
        assert_eq!(offers[0]["id"], "ended1");
        let (text, _) = read(&root, "ended1").unwrap();
        assert_eq!(text, "# Héllo\r\nworld\r\n");
        // A live session's copy cannot be discarded by another; an ended one can be adopted.
        discard(&root, "live1");
        assert!(read(&root, "live1").is_some());
        let adopted = RecoveryCopy::adopt(&root, "ended1").unwrap();
        assert!(scan(&root).is_empty(), "both are held now");
        adopted.delete();
        live.delete();
        // A copy without its meta data is still offered; an empty folder is cleaned up.
        let half = RecoveryCopy::create(&root, "half1").unwrap();
        half.write("text only", &json!({})).unwrap();
        drop(half);
        std::fs::remove_file(root.join("half1").join("meta.json")).unwrap();
        std::fs::create_dir_all(root.join("empty1")).unwrap();
        let offers = scan(&root);
        assert_eq!(offers.len(), 1);
        assert_eq!(offers[0]["id"], "half1");
        assert_eq!(read(&root, "half1").unwrap().0, "text only");
        assert!(!root.join("empty1").exists());
        discard(&root, "half1");
        assert!(read(&root, "ended1").is_none());
        assert!(std::fs::read_dir(&root).unwrap().next().is_none());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
