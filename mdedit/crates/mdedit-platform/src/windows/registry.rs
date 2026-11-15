//! The per-user registry (§12.1): applies [`crate::shellreg`]'s entries under `HKEY_CURRENT_USER`,
//! removes them, and reads them back. Only the keys and values a [`Names`] describes are touched.

use crate::shellreg::{self, Names, Registration};
use ::windows::core::PCWSTR;
use ::windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, WIN32_ERROR};
use ::windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteKeyValueW, RegDeleteKeyW, RegDeleteTreeW, RegGetValueW, RegOpenKeyExW, RegQueryInfoKeyW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE,
    REG_OPTION_NON_VOLATILE, REG_SZ, RRF_RT_REG_SZ,
};
use std::path::Path;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn check(e: WIN32_ERROR, what: &str) -> Result<(), String> {
    if e == ERROR_SUCCESS { Ok(()) } else { Err(format!("{what}: error {}", e.0)) }
}

/// Sets a REG_SZ value (`name` `None`: the key's default value), creating the key.
pub fn set_string(key: &str, name: Option<&str>, data: &str) -> Result<(), String> {
    let k = wide(key);
    let mut h = HKEY::default();
    unsafe {
        check(RegCreateKeyExW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), None, PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_WRITE, None, &mut h, None), &format!("create {key}"))?;
        let n = name.map(wide);
        let bytes: Vec<u8> = wide(data).iter().flat_map(|u| u.to_le_bytes()).collect();
        let r = RegSetValueExW(h, n.as_ref().map(|n| PCWSTR(n.as_ptr())).unwrap_or(PCWSTR::null()), None, REG_SZ, Some(&bytes));
        let _ = RegCloseKey(h);
        check(r, &format!("set {key}"))
    }
}

fn get_in(root: HKEY, key: &str, name: Option<&str>) -> Option<String> {
    let k = wide(key);
    let n = name.map(wide);
    let np = n.as_ref().map(|n| PCWSTR(n.as_ptr())).unwrap_or(PCWSTR::null());
    unsafe {
        let mut size = 0u32;
        if RegGetValueW(root, PCWSTR(k.as_ptr()), np, RRF_RT_REG_SZ, None, None, Some(&mut size)) != ERROR_SUCCESS {
            return None;
        }
        let mut buf = vec![0u16; (size as usize).div_ceil(2) + 1];
        let mut size = (buf.len() * 2) as u32;
        if RegGetValueW(root, PCWSTR(k.as_ptr()), np, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut size)) != ERROR_SUCCESS {
            return None;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }
}

/// A REG_SZ value under `HKEY_CURRENT_USER`, or `None`.
pub fn get_string(key: &str, name: Option<&str>) -> Option<String> {
    get_in(HKEY_CURRENT_USER, key, name)
}

/// Deletes a key and everything under it; a missing key is not an error.
pub fn delete_tree(key: &str) -> Result<(), String> {
    let k = wide(key);
    let r = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr())) };
    if r == ERROR_FILE_NOT_FOUND {
        return Ok(());
    }
    check(r, &format!("delete {key}"))?;
    // RegDeleteTreeW with a subkey removes the subkey itself as well; make sure.
    let r = unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr())) };
    if r == ERROR_FILE_NOT_FOUND { Ok(()) } else { check(r, &format!("delete {key}")) }
}

/// Deletes one value; a missing key or value is not an error.
pub fn delete_value(key: &str, name: &str) -> Result<(), String> {
    let (k, n) = (wide(key), wide(name));
    let r = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(n.as_ptr())) };
    if r == ERROR_FILE_NOT_FOUND { Ok(()) } else { check(r, &format!("delete {key}\\{name}")) }
}

/// The number of subkeys and values of a key, or `None` when it does not exist.
pub fn counts(key: &str) -> Option<(u32, u32)> {
    let k = wide(key);
    let mut h = HKEY::default();
    unsafe {
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), None, KEY_READ, &mut h) != ERROR_SUCCESS {
            return None;
        }
        let (mut subkeys, mut values) = (0u32, 0u32);
        let r = RegQueryInfoKeyW(h, None, None, None, Some(&mut subkeys), None, None, Some(&mut values), None, None, None, None);
        let _ = RegCloseKey(h);
        (r == ERROR_SUCCESS).then_some((subkeys, values))
    }
}

/// Deletes `key` only when it holds no value and no subkey.
fn delete_if_empty(key: &str) -> Result<(), String> {
    if counts(key) == Some((0, 0)) {
        let k = wide(key);
        let r = unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr())) };
        if r != ERROR_FILE_NOT_FOUND {
            check(r, &format!("delete {key}"))?;
        }
    }
    Ok(())
}

/// Writes every entry of the registration for `exe` (also the repair, W-2: the same values with
/// the new path).
pub fn register(n: &Names, exe: &Path) -> Result<(), String> {
    // The shared keys this registration creates, added to what an earlier Register recorded, so that
    // Unregister deletes no key that was there before (review F8).
    let mut created = recorded_created(n);
    for k in n.shared_keys() {
        if counts(&k).is_none() && !created.iter().any(|c| c.eq_ignore_ascii_case(&k)) {
            created.push(k);
        }
    }
    // A renamed copy gets its own `Applications` key; the one an earlier Register wrote goes
    // (review F9).
    let old_key = get_string(&n.app_key, Some(shellreg::APPLICATIONS_KEY));
    for e in shellreg::entries(n, exe) {
        set_string(&e.key, e.name.as_deref(), &e.data)?;
    }
    set_string(&n.app_key, Some(shellreg::CREATED_KEYS), &created.join("|"))?;
    if let Some(old) = old_key.filter(|o| !o.eq_ignore_ascii_case(&n.exe_key_for(exe)) && !o.contains('\\') && !o.is_empty()) {
        delete_tree(&format!(r"{}\Applications\{old}", n.classes))?;
    }
    Ok(())
}

fn recorded_created(n: &Names) -> Vec<String> {
    get_string(&n.app_key, Some(shellreg::CREATED_KEYS)).map(|s| s.split('|').filter(|k| !k.is_empty()).map(String::from).collect()).unwrap_or_default()
}

/// Removes exactly what [`register`] writes (§12.1).
pub fn unregister(n: &Names) -> Result<(), String> {
    let apps = get_string(&n.app_key, Some(shellreg::APPLICATIONS_KEY)).filter(|k| !k.is_empty() && !k.contains('\\')).or_else(|| n.exe_key.clone()).unwrap_or_else(|| "mdedit.exe".into());
    let r = shellreg::removal(n, &apps, &recorded_created(n));
    for t in &r.trees {
        delete_tree(t)?;
    }
    for (k, v) in &r.values {
        delete_value(k, v)?;
    }
    for k in &r.if_empty {
        delete_if_empty(k)?;
    }
    Ok(())
}

/// The status; a registered path on a network drive is never opened (review F3).
pub fn status(n: &Names, exe: &Path) -> Registration {
    shellreg::status(n, exe, get_string, |p| !super::is_remote_drive(p))
}

/// The Windows build number (`CurrentBuildNumber`; read only).
pub fn windows_build() -> u32 {
    get_in(HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion", Some("CurrentBuildNumber")).and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    //! These tests write only under `HKEY_CURRENT_USER\Software\MDEditTest\<run>` (the test's own
    //! keys, BRIEF §4) and remove that key at the end, also when a test fails.
    use super::*;
    use std::collections::BTreeSet;

    /// The test's own registry root; deleted on drop.
    struct Root(String);
    impl Root {
        fn new(tag: &str) -> Root {
            let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
            Root(format!(r"Software\MDEditTest\unit-{tag}-{}-{t}", std::process::id()))
        }
        fn names(&self) -> Names {
            Names {
                classes: format!(r"{}\Classes", self.0),
                app_key: format!(r"{}\MDEditTest", self.0),
                registered_apps: format!(r"{}\RegisteredApplications", self.0),
                app_name: "MDEditTest".into(),
                app_description: "MDEdit (test)".into(),
                prog_id: "MDEditTest.Document".into(),
                prog_id_name: "MDEdit test document".into(),
                exe_key: Some("mdedit-e2etest.exe".into()),
                extensions: vec![".mdetest".into(), ".mdetest2".into()],
                app_user_model_id: "MDEdit.Test".into(),
            }
        }
    }
    impl Drop for Root {
        fn drop(&mut self) {
            let _ = delete_tree(&self.0);
            delete_if_empty(r"Software\MDEditTest").ok();
        }
    }

    /// Every (key, value name, data) under `key`, through `reg query` (an independent reader).
    fn dump(key: &str) -> BTreeSet<String> {
        // `reg` writes in the console code page: UTF-8 for it, so that non-ASCII paths compare (review F10).
        let out = std::process::Command::new("cmd").args(["/c", "chcp", "65001", ">nul", "&&", "reg", "query", &format!(r"HKCU\{key}"), "/s"]).output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        let mut cur = String::new();
        let mut set = BTreeSet::new();
        for line in text.lines() {
            if line.starts_with("HKEY_") {
                cur = line.trim().to_string();
                set.insert(cur.clone());
            } else if !line.trim().is_empty() {
                set.insert(format!("{cur} | {}", line.split_whitespace().collect::<Vec<_>>().join(" ")));
            }
        }
        set
    }

    #[test]
    fn register_writes_exactly_the_entries_and_unregister_removes_exactly_them() {
        let root = Root::new("exact");
        let n = root.names();
        // Spaces and non-ASCII letters, as in a user profile's folder (review F10).
        let exe = Path::new(r"C:\Portable Tools\Grüße é\mdedit.exe");
        // Values of other programs in the shared keys, there before.
        set_string(&format!(r"{}\.mdetest", n.classes), None, "Other.Document").unwrap();
        set_string(&format!(r"{}\.mdetest\OpenWithProgids", n.classes), Some("Other.Document"), "").unwrap();
        set_string(&n.registered_apps, Some("OtherApp"), r"Software\Other\Capabilities").unwrap();
        let before = dump(&root.0);

        assert_eq!(status(&n, exe), Registration::None);
        register(&n, exe).unwrap();
        for e in shellreg::entries(&n, exe) {
            assert_eq!(get_string(&e.key, e.name.as_deref()).as_deref(), Some(e.data.as_str()), "{e:?}");
        }
        let after = dump(&root.0);
        let added: Vec<&String> = after.difference(&before).collect();
        // Each added line is a key or a value of the registration; nothing of the others changed.
        let entries = shellreg::entries(&n, exe);
        for line in &added {
            let key = line.split(" | ").next().unwrap();
            let known = entries.iter().any(|e| {
                let full = format!(r"HKEY_CURRENT_USER\{}", e.key);
                full.starts_with(key) || key.starts_with(&full)
            });
            assert!(known, "unexpected {line}");
        }
        assert!(before.is_subset(&after), "something there before is gone");
        assert!(after.iter().any(|l| l.ends_with(r#"| (Default) REG_SZ "C:\Portable Tools\Grüße é\mdedit.exe" "%1""#)), "{after:#?}");
        assert_eq!(status(&n, exe), Registration::Ok);

        unregister(&n).unwrap();
        assert_eq!(dump(&root.0), before, "unregister leaves exactly what was there before");
        assert_eq!(status(&n, exe), Registration::None);
        // Twice is harmless.
        unregister(&n).unwrap();
        assert_eq!(dump(&root.0), before);
    }

    #[test]
    fn unregister_deletes_shared_keys_only_when_it_created_them() {
        let root = Root::new("empty");
        let n = root.names();
        register(&n, Path::new(r"C:\a\mdedit.exe")).unwrap();
        unregister(&n).unwrap();
        // Nothing of the registration is left, not even empty keys it created.
        assert_eq!(counts(&n.classes), Some((0, 0)), "{:#?}", dump(&root.0));
        assert_eq!(counts(&n.app_key), None);
        // An empty shared key that was there before stays (review F8), also over a repair.
        set_string(&format!(r"{}\.mdetest2\OpenWithProgids", n.classes), Some("x"), "").unwrap();
        delete_value(&format!(r"{}\.mdetest2\OpenWithProgids", n.classes), "x").unwrap();
        assert_eq!(counts(&format!(r"{}\.mdetest2\OpenWithProgids", n.classes)), Some((0, 0)));
        register(&n, Path::new(r"C:\a\mdedit.exe")).unwrap();
        register(&n, Path::new(r"C:\b\mdedit.exe")).unwrap();
        unregister(&n).unwrap();
        assert_eq!(counts(&format!(r"{}\.mdetest2\OpenWithProgids", n.classes)), Some((0, 0)), "{:#?}", dump(&root.0));
        assert_eq!(counts(&format!(r"{}\.mdetest", n.classes)), None, "created by Register, so removed");
    }

    #[test]
    fn a_renamed_executable_moves_its_applications_key() {
        // Review F9: the product's names derive the `Applications` key from the file name.
        let root = Root::new("renamed");
        let n = Names { exe_key: None, ..root.names() };
        register(&n, Path::new(r"C:\a\mdedit.exe")).unwrap();
        assert!(counts(&format!(r"{}\Applications\mdedit.exe", n.classes)).is_some());
        register(&n, Path::new(r"C:\a\MDEdit-1.2.exe")).unwrap();
        assert_eq!(counts(&format!(r"{}\Applications\mdedit.exe", n.classes)), None, "the old key goes");
        assert!(counts(&format!(r"{}\Applications\MDEdit-1.2.exe", n.classes)).is_some());
        assert_eq!(status(&n, Path::new(r"C:\a\MDEdit-1.2.exe")), Registration::Ok);
        unregister(&n).unwrap();
        assert_eq!(counts(&format!(r"{}\Applications", n.classes)), None, "{:#?}", dump(&root.0));
    }

    #[test]
    fn a_moved_executable_is_stale_until_repaired() {
        let root = Root::new("moved");
        let n = root.names();
        let dir = std::env::temp_dir().join(format!("mdedit-reg-test-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("a")).unwrap();
        std::fs::create_dir_all(dir.join("b")).unwrap();
        let (a, b) = (dir.join("a").join("mdedit.exe"), dir.join("b").join("mdedit.exe"));
        std::fs::write(&a, b"x").unwrap();
        register(&n, &a).unwrap();
        std::fs::rename(&a, &b).unwrap();
        assert_eq!(status(&n, &b), Registration::Stale { registered_exe: Some(a.clone()), moved: true });
        // Repair = register again with the new path.
        register(&n, &b).unwrap();
        assert_eq!(status(&n, &b), Registration::Ok);
        assert_eq!(get_string(&n.command_key(), None), Some(format!("\"{}\" \"%1\"", b.display())));
        // A value removed by someone else: incomplete (not moved), and the repair brings it back.
        delete_value(&format!(r"{}\.mdetest2\OpenWithProgids", n.classes), &n.prog_id).unwrap();
        assert_eq!(status(&n, &b), Registration::Stale { registered_exe: Some(b.clone()), moved: false });
        register(&n, &b).unwrap();
        assert_eq!(status(&n, &b), Registration::Ok);
        unregister(&n).unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_build_number_is_read() {
        assert!(windows_build() >= 10240);
    }
}
