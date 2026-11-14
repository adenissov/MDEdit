//! Atomic save (§8.3, NF-4), shared by the application and the CLI emit server so the two cannot
//! drift: write a temporary file with a unique name next to the target, flush it to disk
//! (`FlushFileBuffers` through `sync_all`), then rename it over the target. The rename is the commit
//! point; flushing first means a crash or power loss right after it cannot leave a file of the right
//! length full of zeros. On failure the target is untouched and the temporary file is removed.
//!
//! Milestone 5 replaces the rename by `ReplaceFileW` on Windows (attributes, alternate data streams,
//! creation time) and decides what happens to symbolic and hard links.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

static COUNTER: AtomicU32 = AtomicU32::new(0);

/// A temporary name next to `path` that no other save uses: `.<name>.<pid>-<n>.mdedit-tmp`.
fn temporary_name(path: &Path) -> PathBuf {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    path.with_file_name(format!(".{name}.{}-{n}.mdedit-tmp", std::process::id()))
}

/// Writes `bytes` to `path` atomically. The error names the path.
pub fn write_atomically(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("{}: {e}", path.display());
    // A read-only target is refused before anything is written (a rename would replace it).
    if std::fs::metadata(path).is_ok_and(|m| m.permissions().readonly()) {
        return Err(fail(std::io::Error::from(std::io::ErrorKind::PermissionDenied)));
    }
    let tmp = temporary_name(path);
    let written = (|| {
        let mut f = std::fs::File::create_new(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    written.map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        fail(e)
    })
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
        assert!(write_atomically(&file, b"new").is_err());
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
        assert!(write_atomically(&d.join("no").join("a.md"), b"x").is_err());
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);
        std::fs::remove_dir_all(&d).unwrap();
    }
}
