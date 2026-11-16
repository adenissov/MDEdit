//! Atomic save (§8.3) and what the session knows about the file on disk. The write itself is one
//! implementation for the application and the CLI emit server, in the platform crate (review F2, F9):
//! `ReplaceFileW` keeps attributes, streams and creation time; links are followed or kept (F5).

use std::io::Read;
use std::path::Path;
use std::time::SystemTime;

pub use mdedit_platform::fs::{write_atomically, write_document};

/// The file as MDEdit last read or wrote it (§8.3 step 5): length, modification time, a hash of the
/// bytes. An external change shows as a different hash; a touch that keeps the bytes does not count.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiskStamp {
    pub len: u64,
    pub modified: Option<SystemTime>,
    pub hash: u64,
}

/// 64-bit FNV-1a: a fixed algorithm, so a hash stored in a recovery copy still compares after an
/// update of Rust (the standard library's hasher promises no stable output; review F13). Change
/// detection only.
pub fn hash(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x0100_0000_01b3))
}

impl DiskStamp {
    /// The stamp of bytes just written to `path`.
    pub fn written(path: &Path, bytes: &[u8]) -> DiskStamp {
        let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok();
        DiskStamp { len: bytes.len() as u64, modified, hash: hash(bytes) }
    }

    /// Reads `path`: its bytes and their stamp (one handle, so the two belong together).
    pub fn read(path: &Path) -> std::io::Result<(Vec<u8>, DiskStamp)> {
        let mut f = std::fs::File::open(path)?;
        let meta = f.metadata()?;
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        f.read_to_end(&mut bytes)?;
        let stamp = DiskStamp { len: bytes.len() as u64, modified: meta.modified().ok(), hash: hash(&bytes) };
        Ok((bytes, stamp))
    }

    /// Length and time are unchanged (the cheap test; the hash decides otherwise).
    pub fn same_metadata(&self, meta: &std::fs::Metadata) -> bool {
        self.len == meta.len() && self.modified.is_some() && self.modified == meta.modified().ok()
    }
}

/// What a disk check found (§8.4).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OnDisk {
    /// The bytes MDEdit knows.
    Same,
    /// Other bytes, with this hash.
    Changed(u64),
    Missing,
}

/// Compares the file at `path` with `stamp`. A touch that keeps the bytes updates the stamp's time.
/// `thorough` always compares the bytes (after a change notification, and before a save: two writes
/// of the same length within one tick of the clock leave length and time equal); otherwise equal
/// length and time count as unchanged (the check when the window gains the focus).
pub fn compare(path: &Path, stamp: &mut DiskStamp, thorough: bool) -> OnDisk {
    match std::fs::metadata(path) {
        Err(_) => OnDisk::Missing,
        Ok(meta) if !thorough && stamp.same_metadata(&meta) => OnDisk::Same,
        Ok(_) => match DiskStamp::read(path) {
            Err(_) => OnDisk::Missing,
            Ok((_, now)) if now.hash == stamp.hash => {
                stamp.modified = now.modified;
                OnDisk::Same
            }
            Ok((_, now)) => OnDisk::Changed(now.hash),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_is_seen_and_a_touch_is_not() {
        let dir = std::env::temp_dir().join(format!("mdedit-stamp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.md");
        write_atomically(&file, b"one").unwrap();
        let mut stamp = DiskStamp::written(&file, b"one");
        assert_eq!(compare(&file, &mut stamp, true), OnDisk::Same);
        // Same bytes written again by another program: not a change.
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(&file, b"one").unwrap();
        assert_eq!(compare(&file, &mut stamp, true), OnDisk::Same);
        std::fs::write(&file, b"two").unwrap();
        assert!(matches!(compare(&file, &mut stamp, true), OnDisk::Changed(_)));
        std::fs::remove_file(&file).unwrap();
        assert_eq!(compare(&file, &mut stamp, true), OnDisk::Missing);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
