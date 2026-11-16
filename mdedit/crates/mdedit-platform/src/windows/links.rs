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

/// What the form of a path says about where it leads, from its text alone (fix round 3, 2026-11-15,
/// review R2-1). An allowlist: only a relative path and a rooted path on a drive letter can stay on
/// this computer. Every other form counts as leaving it: UNC in any letter case, `\\?\UNC\…` and
/// `\\?\unc\…`, `\\.\…` device paths, `\\?\GLOBALROOT\…`, volume GUID paths, `\??\…`,
/// `\GLOBAL??\…`, `\Device\…`, any rooted path without a drive, and `C:x` (no root).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Form {
    /// No prefix and no root: relative to a folder.
    Relative,
    /// `C:\…` or `\\?\C:\…`: a rooted path on this drive letter (upper case).
    Drive(u8),
    /// Anything else.
    Other,
}

/// The form of `path` (see `Form`). Nothing is asked of the file system.
pub fn form(path: &Path) -> Form {
    let mut components = path.components();
    match components.next() {
        None | Some(Component::CurDir | Component::ParentDir | Component::Normal(_)) => Form::Relative,
        Some(Component::Prefix(p)) => match p.kind() {
            Prefix::Disk(d) | Prefix::VerbatimDisk(d) if d.is_ascii_alphabetic() && matches!(components.next(), Some(Component::RootDir)) => Form::Drive(d.to_ascii_uppercase()),
            _ => Form::Other,
        },
        Some(Component::RootDir) => Form::Other,
    }
}

/// The drive letter of a rooted drive path (`C:\…`, `\\?\C:\…`), upper case.
pub fn drive_letter(path: &Path) -> Option<u8> {
    match form(path) {
        Form::Drive(d) => Some(d),
        _ => None,
    }
}

/// Whether `path`'s form keeps it on this computer: relative, or rooted on a drive letter that
/// `remote_drive` does not call a network drive.
pub fn stays_local_with(path: &Path, remote_drive: &dyn Fn(u8) -> bool) -> bool {
    match form(path) {
        Form::Relative => true,
        Form::Drive(d) => !remote_drive(d),
        Form::Other => false,
    }
}

/// `stays_local_with` with the real drive types (`GetDriveTypeW`).
pub fn stays_local(path: &Path) -> bool {
    stays_local_with(path, &super::is_remote_drive_letter)
}

/// Whether `path` is a plain local drive path: `C:\…` (a `Disk` prefix, not a verbatim one) on a
/// drive that is not a network drive. The start-up scan touches nothing else (review R2-2).
pub fn plain_local_drive_with(path: &Path, remote_drive: &dyn Fn(u8) -> bool) -> bool {
    let mut components = path.components();
    match components.next() {
        Some(Component::Prefix(p)) => match p.kind() {
            Prefix::Disk(d) => d.is_ascii_alphabetic() && matches!(components.next(), Some(Component::RootDir)) && !remote_drive(d.to_ascii_uppercase()),
            _ => false,
        },
        _ => false,
    }
}

/// `plain_local_drive_with` with the real drive types.
pub fn plain_local_drive(path: &Path) -> bool {
    plain_local_drive_with(path, &super::is_remote_drive_letter)
}

/// Whether a file at `path` may be looked at without contacting another computer (review R3-2):
/// a plain local-drive path whose folder does not lead elsewhere through a link. Only the path's
/// form and the links on the way are looked at (with `read_link`), never the file itself.
pub fn stays_here_with(path: &Path, read_link: &dyn Fn(&Path) -> Option<PathBuf>, remote_drive: &dyn Fn(u8) -> bool) -> bool {
    plain_local_drive_with(path, remote_drive) && path.parent().is_some_and(|dir| network_target_with(dir, read_link, remote_drive).is_none())
}

/// `stays_here_with` on the real file system.
pub fn stays_here(path: &Path) -> bool {
    plain_local_drive(path) && path.parent().is_some_and(|dir| network_target(dir).is_none())
}

/// `\\?\C:\x` → `C:\x` (junction targets come in this form), `\\?\UNC\h\s` (any case) → `\\h\s`
/// (so a link to the document's own share compares as that share); other paths unchanged.
fn plain(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix("\\\\?\\") {
        let b = rest.as_bytes();
        if b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\' {
            return PathBuf::from(rest);
        }
        if b.len() > 4 && rest.is_char_boundary(4) && rest[..4].eq_ignore_ascii_case("UNC\\") {
            return PathBuf::from(format!("\\\\{}", &rest[4..]));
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

/// Where `path` leads off this computer through links, if anywhere (`None`: it stays on this
/// computer). `read_link` answers a link's target for a path whose last component is a link, else
/// `None`; a path that needs more than `MAX_HOPS` links leads somewhere unknown and is answered as
/// itself. The path and every link target are classified by their form (`stays_local_with`) before
/// anything on them is looked at, so a non-local form is never touched (review R2-1).
pub fn network_target_with(path: &Path, read_link: &dyn Fn(&Path) -> Option<PathBuf>, remote_drive: &dyn Fn(u8) -> bool) -> Option<PathBuf> {
    let mut path = normalize(path);
    let mut hops = 0;
    'outer: loop {
        if !stays_local_with(&path, remote_drive) {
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
                // Only a relative target is read against the link's folder; any other form is
                // classified as it is at the top of the loop, before it is touched.
                let base = if form(&target) == Form::Relative { walked.parent().map(|p| p.join(&target)).unwrap_or(target) } else { target };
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
    network_target_with(path, &read_link, &super::is_remote_drive_letter)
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
        let remote = |d: u8| d == b'Z';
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

/// Review R2-1: the forms that used to read as "stays on this computer". Each is written in several
/// letter cases; forward slashes in the table stand for backslashes.
#[cfg(test)]
mod forms {
    use super::*;
    use std::cell::RefCell;

    const LEAVING: &[&str] = &[
        "//?/unc/192.0.2.1/share/a.png",
        "//?/UNC/192.0.2.1/share/a.png",
        "//?/Unc/192.0.2.1/share/a.png",
        "//./UNC/192.0.2.1/share/a.png",
        "//./unc/192.0.2.1/share/a.png",
        "//?/GLOBALROOT/Device/Mup/192.0.2.1/share/a.png",
        "//?/globalroot/device/mup/192.0.2.1/share/a.png",
        "/Device/Mup/192.0.2.1/share/a.png",
        "/device/mup/192.0.2.1/share/a.png",
        "/??/UNC/192.0.2.1/share/a.png",
        "/??/C:/a.png",
        "/GLOBAL??/UNC/192.0.2.1/share/a.png",
        "/global??/c:/a.png",
        "//?/Volume{01234567-89ab-cdef-0123-456789abcdef}/a.png",
        "//./PhysicalDrive0",
        "//./C:/a.png",
        "/a.png",
        "//192.0.2.1/share/a.png",
        "//HOST/Share/a.png",
        "C:a.png",
    ];

    fn bs(s: &str) -> String {
        s.replace('/', "\\")
    }

    fn no_network_drive(_: u8) -> bool {
        false
    }

    #[test]
    fn only_relative_and_local_drive_forms_stay_on_this_computer() {
        for f in LEAVING {
            let p = bs(f);
            assert_eq!(form(Path::new(&p)), Form::Other, "{p}");
            assert!(!stays_local_with(Path::new(&p), &no_network_drive), "{p}");
            assert!(!plain_local_drive_with(Path::new(&p), &no_network_drive), "{p}");
        }
        for (p, d) in [("C:/docs/a.png", b'C'), ("c:/a.png", b'C'), ("//?/D:/x.png", b'D'), ("//?/d:/x.png", b'D')] {
            let p = bs(p);
            assert_eq!(form(Path::new(&p)), Form::Drive(d), "{p}");
            assert!(stays_local_with(Path::new(&p), &no_network_drive), "{p}");
            assert!(!stays_local_with(Path::new(&p), &|x| x == d), "{p} on a network drive");
        }
        for p in ["a.png", "images/a.png", "../x.png", "./x.png"] {
            assert_eq!(form(Path::new(&bs(p))), Form::Relative, "{p}");
        }
        // The start-up scan: only `C:\…`, not `\\?\C:\…`, and not on a network drive.
        assert!(plain_local_drive_with(Path::new(&bs("C:/docs/a.md")), &no_network_drive));
        assert!(!plain_local_drive_with(Path::new(&bs("//?/C:/docs/a.md")), &no_network_drive));
        assert!(!plain_local_drive_with(Path::new(&bs("Z:/docs/a.md")), &|d| d == b'Z'));
        assert!(!plain_local_drive_with(Path::new(&bs("docs/a.md")), &no_network_drive));
    }

    /// Direct paths and link targets of every such form are refused, and nothing on them is looked
    /// at: the resolver is only ever asked about paths of a local form.
    #[test]
    fn non_local_forms_are_refused_before_anything_is_touched() {
        let asked = RefCell::new(Vec::<String>::new());
        for f in LEAVING {
            let p = bs(f);
            asked.borrow_mut().clear();
            let read = |q: &Path| -> Option<PathBuf> {
                asked.borrow_mut().push(q.to_string_lossy().to_string());
                None
            };
            assert!(network_target_with(Path::new(&p), &read, &no_network_drive).is_some(), "direct {p}");
            assert!(asked.borrow().is_empty(), "direct {p}: looked at {:?}", asked.borrow());
            // The same form as the target of a link to a file and of a linked folder.
            for (link, path) in [("C:/docs/a.png", "C:/docs/a.png"), ("C:/docs/pics", "C:/docs/pics/b.png")] {
                let (link, path) = (bs(link), bs(path));
                let target = PathBuf::from(&p);
                let read = |q: &Path| -> Option<PathBuf> {
                    let s = q.to_string_lossy().to_string();
                    assert!(stays_local_with(q, &no_network_drive), "{s} was looked at");
                    s.eq_ignore_ascii_case(&link).then(|| target.clone())
                };
                assert!(network_target_with(Path::new(&path), &read, &no_network_drive).is_some(), "link {link} -> {p}");
            }
        }
        let doc = PathBuf::from(bs("C:/docs/a.png"));
        let via = |target: &str| {
            let target = PathBuf::from(bs(target));
            network_target_with(&doc, &|q: &Path| (q == doc.as_path()).then(|| target.clone()), &no_network_drive)
        };
        assert_eq!(via("pics/a.png"), None, "a relative target stays relative to the link's folder");
        assert_eq!(via("//?/D:/pics/a.png"), None, "a verbatim local drive");
        assert_eq!(via("//?/unc/host/share/a.png"), Some(PathBuf::from(bs("//host/share/a.png"))), "a verbatim UNC target in lower case is that share");
        assert_eq!(via("Z:/a.png").is_some(), false, "Z: is no network drive in this test");
        assert!(network_target_with(&doc, &|q: &Path| (q == doc.as_path()).then(|| PathBuf::from(bs("Z:/a.png"))), &|d| d == b'Z').is_some());
    }

    /// R3-2: a recorded temporary under a folder that is a link to a share is not "here": its
    /// existence is never asked (that would contact the share), at record time nor when pruning.
    #[test]
    fn a_file_under_a_link_to_a_share_is_not_here() {
        let nas = PathBuf::from(bs("C:/docs/nas"));
        let read = |q: &Path| -> Option<PathBuf> {
            assert!(stays_local_with(q, &no_network_drive), "{} was looked at", q.display());
            (q.to_string_lossy().eq_ignore_ascii_case(&nas.to_string_lossy())).then(|| PathBuf::from(bs("//192.0.2.1/share")))
        };
        assert!(!stays_here_with(Path::new(&bs("C:/docs/nas/.a.md.1-0.mdedit-tmp")), &read, &no_network_drive));
        assert!(!stays_here_with(Path::new(&bs("C:/docs/nas/sub/.a.md.1-0.mdedit-tmp")), &read, &no_network_drive));
        assert!(stays_here_with(Path::new(&bs("C:/docs/.a.md.1-0.mdedit-tmp")), &read, &no_network_drive));
        assert!(!stays_here_with(Path::new(&bs("//?/C:/docs/.a.md.1-0.mdedit-tmp")), &read, &no_network_drive));
        assert!(!stays_here_with(Path::new(&bs("Z:/docs/.a.md.1-0.mdedit-tmp")), &read, &|d| d == b'Z'));
    }
}
