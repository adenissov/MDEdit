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

/// Temporary files of earlier saves of `target` still next to it: a save that was interrupted (a crash
/// or power loss) or failed while writing in place. Each holds a complete version the user saved.
pub fn leftover_temporaries(target: &Path) -> Vec<PathBuf> {
    let (Some(dir), Some(name)) = (target.parent(), target.file_name()) else { return Vec::new() };
    let prefix = format!(".{}.", name.to_string_lossy());
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.file_name().map(|n| n.to_string_lossy()).is_some_and(|n| n.starts_with(&prefix) && n.ends_with(".mdedit-tmp")))
        .collect()
}

/// Removes this process's temporary files of `target` kept by an earlier failed in-place write: the
/// save that just succeeded holds newer content.
fn drop_own_leftovers(target: &Path) {
    let own = format!(".{}-", std::process::id());
    for p in leftover_temporaries(target) {
        if p.file_name().is_some_and(|n| n.to_string_lossy().contains(&own)) {
            let _ = std::fs::remove_file(p);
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
    let target = resolve_target(path).map_err(|e| WriteError::of(path, &e))?;
    let meta = std::fs::metadata(&target).ok();
    if meta.as_ref().is_some_and(|m| m.permissions().readonly()) {
        return Err(WriteError { code: "read-only", path: path.to_path_buf(), detail: std::io::Error::from(std::io::ErrorKind::PermissionDenied).to_string(), kept: None });
    }
    let tmp = temporary_name(&target);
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
            drop_own_leftovers(&target);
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
}
