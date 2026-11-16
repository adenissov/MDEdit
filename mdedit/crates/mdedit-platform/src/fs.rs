//! Atomic save (§8.3, NF-4), shared by the application and the CLI emit server so the two cannot
//! drift (review F2, F9).
//!
//! 1. A symbolic link is followed: its target is written and the link stays a link (VS Code, Notepad).
//! 2. A read-only target is refused before anything is written.
//! 3. The bytes go to a temporary file with a unique name next to the target, created new, and are
//!    flushed to disk (`FlushFileBuffers` through `sync_all`) before anything else happens.
//! 4. An existing target is replaced with `ReplaceFileW`, which keeps its creation time, attributes
//!    (hidden, system, ...), alternate data streams and ACL (milestone 5, review F5). If it fails, the
//!    temporary file is moved over the target (`MoveFileExW` with write-through). A new target is
//!    created by moving the temporary file (write-through, never over a file created meanwhile).
//! 5. A target with more than one hard link is written **in place** instead, so every name keeps
//!    seeing the same file (what VS Code and Notepad do, since they write in place): its size is
//!    reserved first, so a full disk fails before a byte is overwritten, and the flushed temporary
//!    file holds the complete new content until the in-place write is done.
//!
//! At every moment either the old or the new complete content exists on disk; on failure the target
//! is untouched (except in the rare cases the error names) and the temporary file is removed.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

pub use crate::journal::Journal;

static COUNTER: AtomicU32 = AtomicU32::new(0);

/// Why a write failed: a `code` the webview turns into a message (TC-7), the path, and the
/// operating system's own text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteError {
    /// `read-only`, `access-denied`, `in-use`, `disk-full`, `folder-missing` or `write-failed`.
    pub code: &'static str,
    pub path: PathBuf,
    pub detail: String,
    /// The temporary file that holds the complete new content when the write failed after the
    /// target was already being overwritten in place (review F7); it is kept, and offered at the
    /// next start (`leftover_temporaries`).
    pub kept: Option<PathBuf>,
}

impl std::fmt::Display for WriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {} ({})", self.path.display(), self.detail, self.code)
    }
}

impl WriteError {
    fn of(path: &Path, e: &std::io::Error) -> WriteError {
        let code = match e.raw_os_error() {
            Some(5) => "access-denied",
            // Sharing and lock violations; ERROR_UNABLE_TO_REMOVE_REPLACED (review F8).
            Some(32) | Some(33) | Some(1175) => "in-use",
            Some(39) | Some(112) => "disk-full",
            Some(2) | Some(3) => "folder-missing",
            _ if e.kind() == std::io::ErrorKind::PermissionDenied => "access-denied",
            _ if e.kind() == std::io::ErrorKind::NotFound => "folder-missing",
            _ => "write-failed",
        };
        WriteError { code, path: path.to_path_buf(), detail: e.to_string(), kept: None }
    }
}

/// The replace could not remove or rename the target because another program holds it open
/// (with read and write sharing, but not delete): Notepad writes such a file in place.
fn held_open(e: &std::io::Error) -> bool {
    matches!(e.raw_os_error(), Some(5) | Some(32) | Some(33) | Some(1175))
}

/// The process id of the save that wrote `file_name` when it is exactly a temporary name of a save
/// of the file `name` (`.<name>.<pid>-<n>.mdedit-tmp`, digits only; whole-codebase review DI-2:
/// `README` must not take `README.md`'s temporaries). Names compare without case, as Windows does.
pub fn temporary_of(file_name: &str, name: &str) -> Option<u32> {
    let lower = file_name.to_lowercase();
    let rest = lower.strip_prefix('.')?.strip_prefix(name.to_lowercase().as_str())?.strip_prefix('.')?.strip_suffix(".mdedit-tmp")?;
    let (pid, n) = rest.split_once('-')?;
    let digits = |s: &str| !s.is_empty() && s.len() <= 10 && s.bytes().all(|b| b.is_ascii_digit());
    (digits(pid) && digits(n)).then(|| pid.parse().ok()).flatten()
}

/// Exactly the temporary files of saves of `target` next to it, from one listing of its folder.
fn temporaries_in(entries: &[PathBuf], target: &Path) -> Vec<(PathBuf, u32)> {
    let Some(name) = target.file_name().map(|n| n.to_string_lossy().to_string()) else { return Vec::new() };
    entries.iter().filter_map(|p| Some((p.clone(), temporary_of(&p.file_name()?.to_string_lossy(), &name)?))).collect()
}

fn listing(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir).map(|entries| entries.flatten().map(|e| e.path()).collect()).unwrap_or_default()
}

/// Whether the user's own account owns `path` (VA-4); always true where files have no owner.
fn owned_by_user(path: &Path) -> bool {
    #[cfg(windows)]
    return crate::windows::owner::owned_by_current_user(path);
    #[cfg(not(windows))]
    {
        let _ = path;
        true
    }
}

/// Temporary files of earlier saves of `target` still next to it: a save that was interrupted (a crash
/// or power loss) or failed while writing in place. Each holds a complete version the user saved.
/// Only names that are exactly this file's temporaries (DI-2), and only files the user's own account
/// owns (VA-4: in a shared or synced folder, another person's file is never offered as the user's).
pub fn leftover_temporaries(target: &Path) -> Vec<PathBuf> {
    leftover_temporaries_of(&[target.to_path_buf()], owned_by_user).into_iter().map(|(_, t)| t).collect()
}

/// `leftover_temporaries` for several files at once, each folder listed once: (file, temporary).
/// `owned` decides whether a temporary is the user's own.
pub fn leftover_temporaries_of(targets: &[PathBuf], owned: impl Fn(&Path) -> bool) -> Vec<(PathBuf, PathBuf)> {
    let mut listings: Vec<(String, Vec<PathBuf>)> = Vec::new();
    let mut out = Vec::new();
    for target in targets {
        let Some(dir) = target.parent() else { continue };
        let key = dir.to_string_lossy().to_lowercase();
        let i = match listings.iter().position(|(k, _)| *k == key) {
            Some(i) => i,
            None => {
                listings.push((key, listing(dir)));
                listings.len() - 1
            }
        };
        for (tmp, _) in temporaries_in(&listings[i].1, target) {
            if owned(&tmp) {
                out.push((target.clone(), tmp));
            }
        }
    }
    out
}

/// Removes this process's temporary files of `target` kept by an earlier failed in-place write: the
/// save that just succeeded holds newer content. Exactly this file's temporaries (DI-2).
fn drop_own_leftovers(target: &Path, journal: Option<&Journal>) {
    let Some(dir) = target.parent() else { return };
    for (p, pid) in temporaries_in(&listing(dir), target) {
        if pid == std::process::id() && std::fs::remove_file(&p).is_ok() {
            if let Some(j) = journal {
                j.forget(&p);
            }
        }
    }
}

/// Deletes a leftover temporary (restored or discarded) and its record (review R2-4).
pub fn remove_temporary(tmp: &Path) {
    if std::fs::remove_file(tmp).is_ok() || !tmp.exists() {
        if let Some(j) = crate::journal::global() {
            j.forget(tmp);
        }
    }
}

/// A temporary name next to `path` that no other save uses: `.<name>.<pid>-<n>.mdedit-tmp`.
fn temporary_name(path: &Path) -> PathBuf {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    path.with_file_name(format!(".{name}.{}-{n}.mdedit-tmp", std::process::id()))
}

/// The file a save writes: the target of a symbolic link (followed to the end), else `path`.
pub fn resolve_target(path: &Path) -> std::io::Result<PathBuf> {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.file_type().is_symlink() => std::fs::canonicalize(path),
        _ => Ok(path.to_path_buf()),
    }
}

/// Writes `bytes` to `path` atomically (see the module documentation).
pub fn write_atomically(path: &Path, bytes: &[u8]) -> Result<(), WriteError> {
    write_atomically_with(path, bytes, None)
}

/// `write_atomically` for a document the user saves: its temporary is recorded in the
/// application's journal (`journal::set_global`) while it exists, so an interrupted save can be
/// offered at the next start, and only then (review R2-4). Without a journal, as `write_atomically`.
pub fn write_document(path: &Path, bytes: &[u8]) -> Result<(), WriteError> {
    write_atomically_with(path, bytes, crate::journal::global())
}

/// Whether the temporary of a save may be recorded: only where the start-up scan looks (a plain
/// local drive path whose folder leads nowhere else through a link, R3-2), so a record never names
/// a network location.
fn recordable(tmp: &Path) -> bool {
    #[cfg(windows)]
    return crate::windows::links::stays_here(tmp);
    #[cfg(not(windows))]
    return tmp.is_absolute();
}

/// `write_atomically`, recording the temporary in `journal` from before it is created until it is
/// renamed into place or deleted; a temporary kept after a failed in-place write keeps its record.
pub fn write_atomically_with(path: &Path, bytes: &[u8], journal: Option<&Journal>) -> Result<(), WriteError> {
    let target = resolve_target(path).map_err(|e| WriteError::of(path, &e))?;
    let tmp = temporary_name(&target);
    let journal = journal.filter(|_| recordable(&tmp));
    if let Some(j) = journal {
        // Not fatal: an unrecorded temporary is only never offered after a crash.
        if let Err(e) = j.record(&tmp, bytes) {
            eprintln!("MDEdit: the save of {} is not recorded: {e}", path.display());
        }
    }
    let result = write_with_temporary(path, &target, &tmp, bytes, journal);
    if let Some(j) = journal {
        if !tmp.exists() {
            j.forget(&tmp);
        }
    }
    result
}

fn write_with_temporary(path: &Path, target: &Path, tmp: &Path, bytes: &[u8], journal: Option<&Journal>) -> Result<(), WriteError> {
    let target = target.to_path_buf();
    let tmp = tmp.to_path_buf();
    let meta = std::fs::metadata(&target).ok();
    if meta.as_ref().is_some_and(|m| m.permissions().readonly()) {
        return Err(WriteError { code: "read-only", path: path.to_path_buf(), detail: std::io::Error::from(std::io::ErrorKind::PermissionDenied).to_string(), kept: None });
    }
    let fail = |e: std::io::Error, keep_tmp: bool| {
        if !keep_tmp {
            let _ = std::fs::remove_file(&tmp);
        }
        WriteError::of(path, &e)
    };
    (|| {
        let mut f = std::fs::File::create_new(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()
    })()
    .map_err(|e| fail(e, false))?;
    let done = |r: Result<(), WriteError>| {
        if r.is_ok() {
            drop_own_leftovers(&target, journal);
        }
        r
    };
    if meta.is_none() {
        return done(sys::move_new(&tmp, &target).map_err(|e| fail(e, false)));
    }
    if sys::hard_links(&target).unwrap_or(1) > 1 {
        return done(in_place(path, &target, bytes, &tmp));
    }
    match sys::replace(&target, &tmp) {
        Ok(()) => done(Ok(())),
        Err(first) => {
            if !target.exists() {
                // ReplaceFileW removed the old file but could not rename the new one
                // (ERROR_UNABLE_TO_MOVE_REPLACEMENT): finish the move; never delete the only copy.
                return done(sys::move_new(&tmp, &target).map_err(|e| fail(e, true)));
            }
            match sys::move_over(&tmp, &target) {
                Ok(()) => done(Ok(())),
                // Held open by another program: write in place, as Notepad does (review F8).
                Err(_) if held_open(&first) => done(in_place(path, &target, bytes, &tmp)),
                Err(_) => Err(fail(first, false)),
            }
        }
    }
}

/// The in-place write with its safety copy: `tmp` already holds the complete new content, flushed.
/// If the target cannot be opened for writing, nothing was touched and `tmp` goes; once the
/// overwrite has started, any failure keeps `tmp` and names it (review F7).
fn in_place(path: &Path, target: &Path, bytes: &[u8], tmp: &Path) -> Result<(), WriteError> {
    let mut f = match std::fs::OpenOptions::new().write(true).open(target) {
        Ok(f) => f,
        Err(e) => {
            let _ = std::fs::remove_file(tmp);
            return Err(WriteError::of(path, &e));
        }
    };
    match write_in_place(&mut f, bytes) {
        Ok(()) => {
            drop(f);
            let _ = std::fs::remove_file(tmp);
            Ok(())
        }
        Err(e) => Err(WriteError { kept: Some(tmp.to_path_buf()), ..WriteError::of(path, &e) }),
    }
}

/// Writes `bytes` into the open file without replacing it (hard links, step 5; a file held open).
fn write_in_place(f: &mut std::fs::File, bytes: &[u8]) -> std::io::Result<()> {
    let len = bytes.len() as u64;
    if len > f.metadata()?.len() {
        f.set_len(len)?;
    }
    f.write_all(bytes)?;
    f.set_len(len)?;
    f.sync_all()
}

#[cfg(windows)]
mod sys {
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::Path;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, MoveFileExW, ReplaceFileW, BY_HANDLE_FILE_INFORMATION, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        REPLACEFILE_IGNORE_ACL_ERRORS, REPLACEFILE_IGNORE_MERGE_ERRORS,
    };
    use windows::core::PCWSTR;

    fn wide(p: &Path) -> Vec<u16> {
        p.as_os_str().encode_wide().chain(Some(0)).collect()
    }

    /// An HRESULT of the Win32 facility (0x8007xxxx) becomes its Win32 code, so the error is
    /// classified by `WriteError::of` (review F8).
    fn io(e: windows::core::Error) -> std::io::Error {
        let hr = e.code().0 as u32;
        if hr & 0xFFFF_0000 == 0x8007_0000 {
            return std::io::Error::from_raw_os_error((hr & 0xFFFF) as i32);
        }
        std::io::Error::from(e)
    }

    /// `ReplaceFileW(dest, tmp, no backup, IGNORE_MERGE_ERRORS | IGNORE_ACL_ERRORS)` (§8.3 step 3).
    pub fn replace(dest: &Path, tmp: &Path) -> std::io::Result<()> {
        let (d, t) = (wide(dest), wide(tmp));
        unsafe { ReplaceFileW(PCWSTR(d.as_ptr()), PCWSTR(t.as_ptr()), PCWSTR::null(), REPLACEFILE_IGNORE_MERGE_ERRORS | REPLACEFILE_IGNORE_ACL_ERRORS, None, None) }.map_err(io)
    }

    pub fn move_over(tmp: &Path, dest: &Path) -> std::io::Result<()> {
        let (t, d) = (wide(tmp), wide(dest));
        unsafe { MoveFileExW(PCWSTR(t.as_ptr()), PCWSTR(d.as_ptr()), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) }.map_err(io)
    }

    pub fn move_new(tmp: &Path, dest: &Path) -> std::io::Result<()> {
        let (t, d) = (wide(tmp), wide(dest));
        unsafe { MoveFileExW(PCWSTR(t.as_ptr()), PCWSTR(d.as_ptr()), MOVEFILE_WRITE_THROUGH) }.map_err(io)
    }

    pub fn hard_links(path: &Path) -> std::io::Result<u32> {
        let f = std::fs::File::open(path)?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(HANDLE(f.as_raw_handle()), &mut info) }.map_err(io)?;
        Ok(info.nNumberOfLinks)
    }
}

#[cfg(not(windows))]
mod sys {
    use std::path::Path;

    pub fn replace(dest: &Path, tmp: &Path) -> std::io::Result<()> {
        std::fs::rename(tmp, dest)
    }

    pub fn move_over(tmp: &Path, dest: &Path) -> std::io::Result<()> {
        std::fs::rename(tmp, dest)
    }

    pub fn move_new(tmp: &Path, dest: &Path) -> std::io::Result<()> {
        if dest.exists() {
            return Err(std::io::Error::from(std::io::ErrorKind::AlreadyExists));
        }
        std::fs::rename(tmp, dest)
    }

    pub fn hard_links(path: &Path) -> std::io::Result<u32> {
        use std::os::unix::fs::MetadataExt;
        Ok(std::fs::metadata(path)?.nlink() as u32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mdedit-fs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn replaces_the_file_and_leaves_no_temporary_file() {
        let d = dir("replace");
        let file = d.join("a.md");
        std::fs::write(&file, b"old").unwrap();
        write_atomically(&file, b"new\r\n").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"new\r\n");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
        // A new file is created.
        write_atomically(&d.join("b.md"), b"x").unwrap();
        assert_eq!(std::fs::read(d.join("b.md")).unwrap(), b"x");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_read_only_target_is_refused_and_untouched() {
        let d = dir("readonly");
        let file = d.join("a.md");
        std::fs::write(&file, b"old").unwrap();
        let mut p = std::fs::metadata(&file).unwrap().permissions();
        p.set_readonly(true);
        std::fs::set_permissions(&file, p.clone()).unwrap();
        assert_eq!(write_atomically(&file, b"new").unwrap_err().code, "read-only");
        assert_eq!(std::fs::read(&file).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
        #[allow(clippy::permissions_set_readonly_false)]
        p.set_readonly(false);
        std::fs::set_permissions(&file, p).unwrap();
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_missing_folder_fails_without_leftovers() {
        let d = dir("missing");
        assert_eq!(write_atomically(&d.join("no").join("a.md"), b"x").unwrap_err().code, "folder-missing");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_second_hard_link_sees_the_new_content() {
        let d = dir("hardlink");
        let (a, b) = (d.join("a.md"), d.join("b.md"));
        std::fs::write(&a, b"old content").unwrap();
        std::fs::hard_link(&a, &b).unwrap();
        write_atomically(&a, b"new").unwrap();
        assert_eq!(std::fs::read(&a).unwrap(), b"new");
        assert_eq!(std::fs::read(&b).unwrap(), b"new", "the other name is the same file");
        write_atomically(&b, b"longer than before").unwrap();
        assert_eq!(std::fs::read(&a).unwrap(), b"longer than before");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 2, "no temporary file is left");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn attributes_streams_and_creation_time_are_kept() {
        use std::os::windows::fs::MetadataExt;
        let d = dir("meta");
        let file = d.join("a.md");
        std::fs::write(&file, b"old").unwrap();
        // An alternate data stream (as browsers write for downloads) and the hidden attribute.
        std::fs::write(d.join("a.md:Zone.Identifier"), b"[ZoneTransfer]\r\nZoneId=3\r\n").unwrap();
        let created = std::fs::metadata(&file).unwrap().creation_time();
        std::thread::sleep(std::time::Duration::from_millis(50));
        const HIDDEN: u32 = 0x2;
        let attrs = std::fs::metadata(&file).unwrap().file_attributes();
        std::process::Command::new("attrib").arg("+h").arg(&file).status().unwrap();
        assert_ne!(std::fs::metadata(&file).unwrap().file_attributes() & HIDDEN, 0, "{attrs:x}");
        write_atomically(&file, b"new").unwrap();
        let m = std::fs::metadata(&file).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"new");
        assert_ne!(m.file_attributes() & HIDDEN, 0, "still hidden");
        assert_eq!(m.creation_time(), created, "creation time kept");
        assert_eq!(std::fs::read(d.join("a.md:Zone.Identifier")).unwrap(), b"[ZoneTransfer]\r\nZoneId=3\r\n", "stream kept");
        std::process::Command::new("attrib").arg("-h").arg(&file).status().unwrap();
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// Review F10: creating a symbolic link needs developer mode or elevation, so this test is
    /// ignored in the gates (it shows as "ignored", never as passed). Run it where links can be
    /// created: `cargo test -p mdedit-platform -- --ignored`; there it fails if it cannot make one.
    #[cfg(windows)]
    #[test]
    #[ignore = "needs permission to create symbolic links (developer mode or elevation)"]
    fn a_symbolic_link_stays_a_link_to_the_new_content() {
        let d = dir("symlink");
        let other = d.join("other");
        std::fs::create_dir_all(&other).unwrap();
        let (real, link, rel, far) = (d.join("real.md"), d.join("link.md"), d.join("rel.md"), other.join("far.md"));
        std::fs::write(&real, b"old").unwrap();
        std::os::windows::fs::symlink_file(&real, &link).expect("cannot create a symbolic link here");
        // A relative link, and a link in another folder.
        std::os::windows::fs::symlink_file("real.md", &rel).unwrap();
        std::os::windows::fs::symlink_file(&real, &far).unwrap();
        for (l, content) in [(&link, &b"one"[..]), (&rel, &b"two"[..]), (&far, &b"three"[..])] {
            write_atomically(l, content).unwrap();
            assert!(std::fs::symlink_metadata(l).unwrap().file_type().is_symlink(), "{l:?} is still a link");
            assert_eq!(std::fs::read(&real).unwrap(), content);
        }
        assert!(leftover_temporaries(&real).is_empty());
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// Review F8: a file another program holds open with read and write sharing (log viewers, sync
    /// tools) cannot be replaced; it is written in place, as Notepad does.
    #[cfg(windows)]
    #[test]
    fn a_file_held_open_with_write_sharing_is_saved_in_place() {
        use std::os::windows::fs::OpenOptionsExt;
        const READ: u32 = 1;
        const WRITE: u32 = 2;
        let d = dir("held");
        let file = d.join("a.md");
        std::fs::write(&file, b"old content").unwrap();
        let held = std::fs::OpenOptions::new().read(true).share_mode(READ | WRITE).open(&file).unwrap();
        write_atomically(&file, b"new").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"new");
        assert!(leftover_temporaries(&file).is_empty());
        drop(held);
        // Held without write sharing: refused as "in use", nothing changed, nothing left.
        let held = std::fs::OpenOptions::new().read(true).share_mode(READ).open(&file).unwrap();
        let e = write_atomically(&file, b"newer").unwrap_err();
        assert_eq!(e.code, "in-use", "{e}");
        assert_eq!(std::fs::read(&file).unwrap(), b"new");
        assert!(leftover_temporaries(&file).is_empty());
        drop(held);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// Review F7: once an in-place write has started, a failure keeps the complete new content in
    /// the temporary file, names it, and the next successful save removes it.
    #[cfg(windows)]
    #[test]
    fn a_failed_in_place_write_keeps_its_safety_copy() {
        let d = dir("keep");
        let (a, b) = (d.join("a.md"), d.join("b.md"));
        std::fs::write(&a, b"old content").unwrap();
        std::fs::hard_link(&a, &b).unwrap();
        // Another handle locks the whole file: opening it for writing works, writing does not.
        let locker = std::fs::OpenOptions::new().read(true).write(true).open(&b).unwrap();
        locker.lock().unwrap();
        let e = write_atomically(&a, b"the new content").unwrap_err();
        let kept = e.kept.clone().expect("the safety copy is kept and named");
        assert_eq!(std::fs::read(&kept).unwrap(), b"the new content");
        assert_eq!(leftover_temporaries(&a), vec![kept.clone()]);
        locker.unlock().unwrap();
        drop(locker);
        write_atomically(&a, b"the new content").unwrap();
        assert_eq!(std::fs::read(&b).unwrap(), b"the new content");
        assert!(leftover_temporaries(&a).is_empty(), "the next save removes it");
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// R2-4: a document save records its temporary (in a journal in a temporary folder here) from
    /// before it is written until it is renamed into place; a safety copy kept by a failed in-place
    /// write keeps its record and reads back with its content; the next save removes both.
    #[cfg(windows)]
    #[test]
    fn a_document_save_records_its_temporary_until_it_is_in_place() {
        let d = dir("journal");
        let j = Journal::new(d.join("saves"));
        let records = || std::fs::read_dir(j.dir()).map(|r| r.count()).unwrap_or(0);
        let (a, b) = (d.join("a.md"), d.join("b.md"));
        write_atomically_with(&a, b"new file", Some(&j)).unwrap();
        std::fs::write(&a, b"old content").unwrap();
        write_atomically_with(&a, b"replaced", Some(&j)).unwrap();
        assert_eq!(std::fs::read(&a).unwrap(), b"replaced");
        assert_eq!(records(), 0, "renamed into place: no record left");
        std::fs::hard_link(&a, &b).unwrap();
        let locker = std::fs::OpenOptions::new().read(true).write(true).open(&b).unwrap();
        locker.lock().unwrap();
        let kept = write_atomically_with(&a, b"the new content", Some(&j)).unwrap_err().kept.expect("kept");
        assert_eq!(j.read_recorded(&kept).as_deref(), Some(&b"the new content"[..]), "the safety copy is this computer's");
        locker.unlock().unwrap();
        drop(locker);
        write_atomically_with(&a, b"the new content", Some(&j)).unwrap();
        assert!(!kept.exists() && j.recorded_hash(&kept).is_none(), "the next save removes the copy and its record");
        assert_eq!(records(), 0);
        // A plain write (settings, recovery copies) records nothing.
        write_atomically(&a, b"x").unwrap();
        assert_eq!(records(), 0);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// DI-2 and VA-4: only names that are exactly this file's temporaries are offered (`README` does
    /// not take `README.md`'s), only files the user owns, and a save removes only its own process's.
    #[test]
    fn leftovers_are_exactly_this_files_and_the_users() {
        let d = dir("exact");
        std::fs::write(d.join("README.md"), b"x").unwrap();
        std::fs::write(d.join("README"), b"y").unwrap();
        let theirs = d.join(".README.md.1-0.mdedit-tmp");
        std::fs::write(&theirs, b"safety copy of README.md").unwrap();
        for odd in [".README.x.1-0.mdedit-tmp", ".README.md.evil.mdedit-tmp", ".README.md.1-.mdedit-tmp", ".README.md.a-0.mdedit-tmp", ".README..1-0.mdedit-tmp"] {
            std::fs::write(d.join(odd), b"not a temporary of README").unwrap();
        }
        assert!(leftover_temporaries(&d.join("README")).is_empty(), "README takes nothing");
        assert_eq!(leftover_temporaries(&d.join("README.md")), vec![theirs.clone()]);
        assert_eq!(temporary_of(".readme.MD.42-7.mdedit-tmp", "README.md"), Some(42));
        assert_eq!(temporary_of(".README.md.42-7.mdedit-tmp.bak", "README.md"), None);
        // Owned by someone else: not offered.
        assert!(leftover_temporaries_of(&[d.join("README.md")], |_| false).is_empty());
        // Several files of one folder, one listing.
        let both = leftover_temporaries_of(&[d.join("README"), d.join("README.md"), d.join("missing.md")], |_| true);
        assert_eq!(both, vec![(d.join("README.md"), theirs.clone())]);
        // A save of README removes only README's own temporaries, never README.md's.
        let own = d.join(format!(".README.md.{}-99.mdedit-tmp", std::process::id()));
        std::fs::write(&own, b"own").unwrap();
        write_atomically(&d.join("README"), b"new").unwrap();
        assert!(theirs.exists() && own.exists(), "another file's safety copies are kept");
        write_atomically(&d.join("README.md"), b"new").unwrap();
        assert!(theirs.exists() && !own.exists(), "only this process's copy of this file goes");
        std::fs::remove_dir_all(&d).unwrap();
    }
}
