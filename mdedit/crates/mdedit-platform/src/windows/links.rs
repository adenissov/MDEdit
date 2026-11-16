//! Where a local-looking path really leads (whole-codebase review VA-5). A symbolic link or junction
//! anywhere on the way (`images\a.png` → `\\host\share\a.png`, or a linked folder) makes a path that
//! looks local reach a network host, and opening it makes Windows contact that host and send the
//! user's credentials. The text checks of image sources and links cannot see that; this does,
//! without touching the network: each component is looked at with `symlink_metadata` (which does not
//! follow the last component) from the root down, and a link's target is read from its reparse data
//! (`read_link`), stopping at the first target that is a network location.

use std::path::{Component, Path, PathBuf, Prefix};

/// The most links followed before a path counts as leading somewhere unknown (refused).
const MAX_HOPS: usize = 32;

/// Whether `path` names a network location by its form: a UNC path (also `\\?\UNC\…`) or a path
/// on a drive `remote_drive` says is a network drive.
fn network_form(path: &Path, remote_drive: &dyn Fn(&Path) -> bool) -> bool {
    match path.components().next() {
        Some(Component::Prefix(p)) => match p.kind() {
            Prefix::UNC(..) | Prefix::VerbatimUNC(..) => true,
            Prefix::Disk(_) | Prefix::VerbatimDisk(_) => remote_drive(path),
            _ => false,
        },
        _ => false,
    }
}

/// `\\?\C:\x` → `C:\x` (junction targets come in this form); other paths unchanged.
fn plain(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix("\\\\?\\") {
        let b = rest.as_bytes();
        if b.len() >= 2 && b[1] == b':' {
            return PathBuf::from(rest);
        }
        if let Some(unc) = rest.strip_prefix("UNC\\") {
            return PathBuf::from(format!("\\\\{unc}"));
        }
    }
    path
}

/// `.` and `..` removed without asking the file system.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                if !matches!(out.components().next_back(), Some(Component::RootDir | Component::Prefix(_)) | None) {
                    out.pop();
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// The network location `path` leads to through links, if any (`None`: it stays on this computer).
/// `read_link` answers a link's target for a path whose last component is a link, else `None`; a
/// path that needs more than `MAX_HOPS` links leads somewhere unknown and is answered as itself.
pub fn network_target_with(path: &Path, read_link: &dyn Fn(&Path) -> Option<PathBuf>, remote_drive: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let mut path = normalize(path);
    let mut hops = 0;
    'outer: loop {
        if network_form(&path, remote_drive) {
            return Some(path);
        }
        let mut walked = PathBuf::new();
        let components: Vec<Component> = path.components().collect();
        for (i, c) in components.iter().enumerate() {
            walked.push(c.as_os_str());
            if !matches!(c, Component::Normal(_)) {
                continue;
            }
            if let Some(target) = read_link(&walked) {
                hops += 1;
                if hops > MAX_HOPS {
                    return Some(path);
                }
                let target = plain(target);
                let base = if target.has_root() || target.components().next().is_some_and(|c| matches!(c, Component::Prefix(_))) {
                    target
                } else {
                    walked.parent().map(|p| p.join(&target)).unwrap_or(target)
                };
                let mut next = base;
                for rest in &components[i + 1..] {
                    next.push(rest.as_os_str());
                }
                path = normalize(&next);
                continue 'outer;
            }
        }
        return None;
    }
}

/// `network_target_with` on the real file system: only name-surrogate reparse points (symbolic
/// links, junctions) are followed; cloud-file placeholders and other reparse points are not links.
pub fn network_target(path: &Path) -> Option<PathBuf> {
    let read_link = |p: &Path| -> Option<PathBuf> {
        let meta = std::fs::symlink_metadata(p).ok()?;
        if !meta.file_type().is_symlink() {
            return None;
        }
        std::fs::read_link(p).ok()
    };
    network_target_with(path, &read_link, &super::is_remote_drive)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn fake<'a>(links: &'a HashMap<&'a str, &'a str>) -> impl Fn(&Path) -> Option<PathBuf> + 'a {
        move |p: &Path| links.get(p.to_string_lossy().to_lowercase().as_str()).map(PathBuf::from)
    }

    #[test]
    fn links_to_network_locations_are_found_without_opening_anything() {
        let links: HashMap<&str, &str> = [
            ("c:\\docs\\images\\a.png", "\\\\host\\share\\a.png"),
            ("c:\\docs\\nas", "\\\\?\\UNC\\host\\share\\pics"),
            ("c:\\docs\\rel.png", "images\\a.png"),
            ("c:\\docs\\local", "\\\\?\\D:\\pictures"),
            ("c:\\docs\\mapped", "Z:\\pics"),
            ("c:\\docs\\loop", "c:\\docs\\loop2"),
            ("c:\\docs\\loop2", "c:\\docs\\loop"),
            ("c:\\docs\\up", "..\\other"),
        ]
        .into_iter()
        .collect();
        let read = fake(&links);
        let remote = |p: &Path| p.to_string_lossy().to_ascii_uppercase().starts_with("Z:");
        let t = |p: &str| network_target_with(Path::new(p), &read, &remote);
        assert_eq!(t("C:\\docs\\images\\a.png"), Some(PathBuf::from("\\\\host\\share\\a.png")), "a link to a UNC file");
        assert_eq!(t("C:\\docs\\nas\\x\\b.png"), Some(PathBuf::from("\\\\host\\share\\pics\\x\\b.png")), "through a linked folder");
        assert_eq!(t("C:\\docs\\rel.png"), Some(PathBuf::from("\\\\host\\share\\a.png")), "a relative link to a link");
        assert_eq!(t("C:\\docs\\mapped\\c.png"), Some(PathBuf::from("Z:\\pics\\c.png")), "a link to a network drive");
        assert_eq!(t("C:\\docs\\local\\d.png"), None, "a junction to a local folder");
        assert_eq!(t("C:\\docs\\up\\e.png"), None);
        assert_eq!(t("C:\\docs\\plain.png"), None);
        assert!(t("C:\\docs\\loop\\x.png").is_some(), "a loop leads somewhere unknown: refused");
        assert_eq!(t("\\\\host\\share\\x.png"), Some(PathBuf::from("\\\\host\\share\\x.png")));
    }

    /// The real file system, when this account may create symbolic links (Developer Mode or
    /// elevation); otherwise only the fake resolver above is tested.
    #[test]
    fn a_real_symbolic_link_to_a_unc_path_is_found() {
        let d = std::env::temp_dir().join(format!("mdedit-links-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let link = d.join("pic.png");
        // The target is never opened: 192.0.2.1 is a documentation address.
        if std::os::windows::fs::symlink_file("\\\\192.0.2.1\\share\\pic.png", &link).is_err() {
            eprintln!("no symbolic-link right here: only the fake resolver is tested");
            let _ = std::fs::remove_dir_all(&d);
            return;
        }
        assert_eq!(network_target(&link), Some(PathBuf::from("\\\\192.0.2.1\\share\\pic.png")));
        assert_eq!(network_target(&d.join("other.png")), None);
        let _ = std::fs::remove_dir_all(&d);
    }
}
