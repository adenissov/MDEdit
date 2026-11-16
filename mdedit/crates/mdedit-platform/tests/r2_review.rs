//! The review's R2-1 probe (fix round 3, 2026-11-15), as a regression test of the public API: these
//! forms of network paths, given directly or as a link's target, used to read as "stays on this
//! computer" (`None`). Built on the fake resolver; nothing is opened.
#![cfg(windows)]

use mdedit_platform::windows::links::network_target_with;
use std::path::{Path, PathBuf};

fn no_network_drive(_: u8) -> bool {
    false
}

/// Forward slashes stand for backslashes.
const FORMS: &[&str] = &[
    "//?/unc/192.0.2.1/share/a.png",
    "//?/GLOBALROOT/Device/Mup/192.0.2.1/share/a.png",
    "//./UNC/192.0.2.1/share/a.png",
    "//?/UNC/192.0.2.1/share/a.png",
    "/Device/Mup/192.0.2.1/share/a.png",
];

#[test]
fn r2_verbatim_and_device_forms_leave_this_computer() {
    let none = |_: &Path| -> Option<PathBuf> { None };
    for f in FORMS {
        let p = f.replace('/', "\\");
        assert!(network_target_with(Path::new(&p), &none, &no_network_drive).is_some(), "direct {p}");
    }
    let doc_img = "C:\\docs\\a.png";
    for f in FORMS {
        let target = PathBuf::from(f.replace('/', "\\"));
        let rl = |p: &Path| -> Option<PathBuf> { p.to_string_lossy().eq_ignore_ascii_case(doc_img).then(|| target.clone()) };
        assert!(network_target_with(Path::new(doc_img), &rl, &no_network_drive).is_some(), "link {doc_img} -> {}", target.display());
    }
}
