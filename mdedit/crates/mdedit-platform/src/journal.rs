//! The temporaries of document saves this computer wrote (fix round 3, 2026-11-15, review R2-4).
//!
//! A leftover temporary of an interrupted save (`.<name>.<pid>-<n>.mdedit-tmp`) is offered at the
//! next start as a version the user saved. The name and the owner alone do not prove that: a sync
//! client or an archive tool writes files under the user's own account, so a file planted in a
//! synced or extracted folder passes both. Every save therefore records its temporary first — its
//! full path and the SHA-256 of the bytes written — in MDEdit's own local state folder
//! (`%LOCALAPPDATA%\MDEdit\saves`, beside the recovery copies), and only a temporary whose content
//! still has the recorded hash is offered. The record goes when its temporary is renamed into place
//! or deleted; records whose temporary is gone, or that are older than `MAX_AGE`, are pruned at
//! start.
//!
//! A temporary is read through one handle opened without following reparse points: a name-surrogate
//! reparse point (a link planted under that name) is refused, a cloud-file placeholder (OneDrive)
//! is not (review R3-1), and the owner check and the content read use that same handle, so nothing
//! can be swapped in between.
//!
//! There is no default folder: the application sets one at start (`set_global`); tests make their
//! own `Journal` in a temporary folder.

use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};

/// Records older than this are pruned whatever their temporary (an interrupted save is offered at
/// the next starts for three months).
pub const MAX_AGE: Duration = Duration::from_secs(90 * 24 * 3600);

/// A temporary larger than this is never read for an offer.
const MAX_TEMPORARY_BYTES: u64 = 1 << 30;

const HEADER: &str = "mdedit-save-temporary 1";

/// The records of one folder.
#[derive(Debug, Clone)]
pub struct Journal {
    dir: PathBuf,
}

static GLOBAL: OnceLock<Journal> = OnceLock::new();

/// The journal document saves use (`fs::write_document`); set once by the application at start.
pub fn set_global(journal: Journal) {
    let _ = GLOBAL.set(journal);
}

pub fn global() -> Option<&'static Journal> {
    GLOBAL.get()
}

/// SHA-256 of `bytes`, lower-case hex.
pub fn content_hash(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Paths compare without case, as Windows does.
fn key_of(path: &Path) -> String {
    path.to_string_lossy().to_lowercase()
}

impl Journal {
    pub fn new(dir: impl Into<PathBuf>) -> Journal {
        Journal { dir: dir.into() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn record_path(&self, tmp: &Path) -> PathBuf {
        self.dir.join(format!("{}.rec", &content_hash(key_of(tmp).as_bytes())[..32]))
    }

    /// Records that `tmp` is about to be written with `bytes`; flushed before it returns, so a crash
    /// after the temporary was written still finds the record.
    pub fn record(&self, tmp: &Path, bytes: &[u8]) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        let rec = self.record_path(tmp);
        let part = rec.with_extension("part");
        let mut f = std::fs::File::create(&part)?;
        f.write_all(format!("{HEADER}\n{}\n{}\n", content_hash(bytes), tmp.to_string_lossy()).as_bytes())?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&part, &rec)
    }

    /// The temporary was renamed into place or deleted: its record goes.
    pub fn forget(&self, tmp: &Path) {
        let _ = std::fs::remove_file(self.record_path(tmp));
    }

    /// (content hash, temporary) of a record file.
    fn read_record(file: &Path) -> Option<(String, PathBuf)> {
        let text = std::fs::read_to_string(file).ok()?;
        let mut lines = text.lines();
        (lines.next()? == HEADER).then_some(())?;
        let hash = lines.next()?.to_string();
        let path = PathBuf::from(lines.next()?);
        (hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())).then_some((hash, path))
    }

    /// The content hash recorded for `tmp`, if this computer wrote it.
    pub fn recorded_hash(&self, tmp: &Path) -> Option<String> {
        let (hash, path) = Self::read_record(&self.record_path(tmp))?;
        (key_of(&path) == key_of(tmp)).then_some(hash)
    }

    /// The bytes of the temporary `tmp` when it is one this computer wrote and nothing changed it:
    /// recorded, not a reparse point, owned by the user (`owned`, asked of the open handle), and with
    /// the recorded hash. Without a record nothing is opened.
    pub fn read_recorded_with(&self, tmp: &Path, owned: &dyn Fn(&std::fs::File) -> bool) -> Option<Vec<u8>> {
        let want = self.recorded_hash(tmp)?;
        let file = open_no_follow(tmp).ok()?;
        let meta = file.metadata().ok()?;
        if !meta.is_file() || is_link(&file, &meta) || meta.len() > MAX_TEMPORARY_BYTES || !owned(&file) {
            return None;
        }
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        (&file).take(MAX_TEMPORARY_BYTES + 1).read_to_end(&mut bytes).ok()?;
        (content_hash(&bytes) == want).then_some(bytes)
    }

    /// `read_recorded_with` with the real owner check.
    pub fn read_recorded(&self, tmp: &Path) -> Option<Vec<u8>> {
        self.read_recorded_with(tmp, &owned_by_user)
    }

    /// Removes records whose temporary `exists` no longer finds, records older than `MAX_AGE` (by
    /// `now`), unreadable records and unfinished ones. Returns how many went.
    pub fn prune(&self, now: SystemTime, exists: &dyn Fn(&Path) -> bool) -> usize {
        let Ok(entries) = std::fs::read_dir(&self.dir) else { return 0 };
        let mut removed = 0;
        for entry in entries.flatten() {
            let file = entry.path();
            let ext = file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            let stale = match ext.as_str() {
                "part" => true,
                "rec" => {
                    let old = entry.metadata().ok().and_then(|m| m.modified().ok()).is_none_or(|t| now.duration_since(t).is_ok_and(|age| age > MAX_AGE));
                    old || Self::read_record(&file).is_none_or(|(_, tmp)| !exists(&tmp))
                }
                _ => false,
            };
            if stale && std::fs::remove_file(&file).is_ok() {
                removed += 1;
            }
        }
        removed
    }
}

/// Opens `path` for reading without following a reparse point at its last component, and without
/// letting anyone write it while it is open.
fn open_no_follow(path: &Path) -> std::io::Result<std::fs::File> {
    let mut o = std::fs::OpenOptions::new();
    o.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        o.share_mode(FILE_SHARE_READ).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    o.open(path)
}

/// Whether a file with these attributes and reparse tag is refused as a temporary (review R3-1):
/// only a name-surrogate reparse point (a symbolic link, junction or mount point: the name stands
/// for another file) is. Cloud-file placeholders (`IO_REPARSE_TAG_CLOUD*`, OneDrive) and other
/// non-surrogate tags are the file itself; the recorded hash still guards the content.
pub fn refuses_reparse(attributes: u32, tag: u32) -> bool {
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    // IsReparseTagNameSurrogate: bit 29 of the tag.
    const NAME_SURROGATE: u32 = 0x2000_0000;
    attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 && tag & NAME_SURROGATE != 0
}

/// `refuses_reparse` for the open file: its attributes and reparse tag read from the handle
/// (`GetFileInformationByHandleEx(FileAttributeTagInfo)`); refused when they cannot be read.
fn is_link(file: &std::fs::File, meta: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        let _ = meta;
        use ::windows::Win32::Storage::FileSystem::{FileAttributeTagInfo, GetFileInformationByHandleEx, FILE_ATTRIBUTE_TAG_INFO};
        use std::os::windows::io::AsRawHandle;
        let mut info = FILE_ATTRIBUTE_TAG_INFO::default();
        let read = unsafe { GetFileInformationByHandleEx(::windows::Win32::Foundation::HANDLE(file.as_raw_handle()), FileAttributeTagInfo, (&mut info as *mut FILE_ATTRIBUTE_TAG_INFO).cast(), std::mem::size_of::<FILE_ATTRIBUTE_TAG_INFO>() as u32) };
        read.is_err() || refuses_reparse(info.FileAttributes, info.ReparseTag)
    }
    #[cfg(not(windows))]
    {
        let _ = file;
        meta.file_type().is_symlink()
    }
}

fn owned_by_user(file: &std::fs::File) -> bool {
    #[cfg(windows)]
    return crate::windows::owner::file_owned_by_current_user(file);
    #[cfg(not(windows))]
    {
        let _ = file;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mdedit-journal-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Only a recorded temporary with its recorded content is read; another content, another name,
    /// another owner and a missing record give nothing.
    #[test]
    fn only_recorded_temporaries_with_their_content_are_read() {
        let d = dir("read");
        let j = Journal::new(d.join("saves"));
        let tmp = d.join(".a.md.7-0.mdedit-tmp");
        std::fs::write(&tmp, b"saved text").unwrap();
        assert_eq!(j.read_recorded(&tmp), None, "not recorded: a planted file");
        j.record(&tmp, b"saved text").unwrap();
        assert_eq!(j.read_recorded(&tmp).as_deref(), Some(&b"saved text"[..]));
        // the record does not depend on the letter case of the path
        let upper = PathBuf::from(tmp.to_string_lossy().to_uppercase());
        assert_eq!(j.read_recorded(&upper).as_deref(), Some(&b"saved text"[..]));
        assert_eq!(j.read_recorded_with(&tmp, &|_| false), None, "another account's file");
        std::fs::write(&tmp, b"planted text").unwrap();
        assert_eq!(j.read_recorded(&tmp), None, "the content changed after the save");
        let other = d.join(".a.md.7-1.mdedit-tmp");
        std::fs::write(&other, b"saved text").unwrap();
        assert_eq!(j.read_recorded(&other), None, "the same bytes under a name never recorded");
        j.forget(&tmp);
        std::fs::write(&tmp, b"saved text").unwrap();
        assert_eq!(j.read_recorded(&tmp), None, "forgotten");
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// A reparse point under a recorded name is refused, even when it leads to the recorded bytes.
    #[cfg(windows)]
    #[test]
    fn a_reparse_point_is_never_read() {
        let d = dir("reparse");
        let j = Journal::new(d.join("saves"));
        let real = d.join("real.txt");
        std::fs::write(&real, b"saved text").unwrap();
        let tmp = d.join(".a.md.7-0.mdedit-tmp");
        if std::os::windows::fs::symlink_file(&real, &tmp).is_err() {
            eprintln!("no symbolic-link right here: the reparse check is tested by reading only");
            let _ = std::fs::remove_dir_all(&d);
            return;
        }
        j.record(&tmp, b"saved text").unwrap();
        assert_eq!(j.read_recorded(&tmp), None);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// R3-1: only name-surrogate reparse points are refused; OneDrive placeholders and other
    /// non-surrogate tags are read (the hash still decides).
    #[test]
    fn only_name_surrogate_reparse_points_are_refused() {
        const REPARSE: u32 = 0x400;
        const ARCHIVE: u32 = 0x20;
        // IO_REPARSE_TAG_SYMLINK, _MOUNT_POINT (junctions, mounted volumes): surrogates.
        for tag in [0xA000_000Cu32, 0xA000_0003] {
            assert!(refuses_reparse(REPARSE | ARCHIVE, tag), "{tag:#x}");
        }
        // IO_REPARSE_TAG_CLOUD, _CLOUD_1, _CLOUD_F (OneDrive), _DEDUP, _WOF, _APPEXECLINK: not
        // surrogates. IO_REPARSE_TAG_LX_SYMLINK (0xA000001D) is one.
        for tag in [0x9000_001Au32, 0x9000_101A, 0x9000_F01A, 0x8000_0013, 0x8000_0017, 0x8000_001B] {
            assert!(!refuses_reparse(REPARSE | ARCHIVE, tag), "{tag:#x}");
        }
        assert!(refuses_reparse(REPARSE, 0xA000_001D));
        // No reparse attribute: the tag is meaningless.
        assert!(!refuses_reparse(ARCHIVE, 0xA000_000C));
    }

    /// Records of temporaries that are gone, old records and unfinished ones are pruned.
    #[test]
    fn stale_records_are_pruned() {
        let d = dir("prune");
        let j = Journal::new(d.join("saves"));
        let (kept, gone) = (d.join(".a.md.1-0.mdedit-tmp"), d.join(".b.md.1-0.mdedit-tmp"));
        std::fs::write(&kept, b"x").unwrap();
        j.record(&kept, b"x").unwrap();
        j.record(&gone, b"y").unwrap();
        std::fs::write(j.dir().join("0123.part"), b"half").unwrap();
        std::fs::write(j.dir().join("bad.rec"), b"not a record").unwrap();
        assert_eq!(j.prune(SystemTime::now(), &|p| p.exists()), 3);
        assert!(j.recorded_hash(&kept).is_some() && j.recorded_hash(&gone).is_none());
        // three months later even a record whose temporary is still there goes
        assert_eq!(j.prune(SystemTime::now() + MAX_AGE + Duration::from_secs(60), &|p| p.exists()), 1);
        assert!(j.recorded_hash(&kept).is_none());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
