//! File-type registration as data (ARCHITECTURE §12.1, W-1, W-2): which keys and values
//! "Register MDEdit for .md / .txt" writes under `HKEY_CURRENT_USER`, and what "Unregister" removes.
//! Every name is injectable ([`Names`]), so the tests write under keys of their own and never the
//! user's real registration. Platform-neutral: the Windows module applies it.

use std::path::{Path, PathBuf};

/// The names a registration uses. [`Names::product`] is MDEdit's; tests build their own.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Names {
    /// The per-user classes key, relative to `HKEY_CURRENT_USER` (`Software\Classes`).
    pub classes: String,
    /// The application's own key (`Software\MDEdit`); `Capabilities` goes under it.
    pub app_key: String,
    /// The key that lists registered applications (`Software\RegisteredApplications`).
    pub registered_apps: String,
    /// The value name there, and the name Settings' Default Apps page is opened for (`MDEdit`).
    pub app_name: String,
    pub app_description: String,
    pub prog_id: String,
    /// The ProgID's display name ("Markdown Document").
    pub prog_id_name: String,
    /// The key under `Applications`: `None` = the running executable's file name (the shell looks the
    /// application up by that name, so a renamed copy gets its own key; review F9); tests fix it.
    pub exe_key: Option<String>,
    /// Extensions with their leading dot, lower case (`.md`, `.markdown`, `.txt`).
    pub extensions: Vec<String>,
    /// The AppUserModelID of the process and of the jump list (§12.2).
    pub app_user_model_id: String,
}

impl Names {
    pub fn product() -> Names {
        Names {
            classes: r"Software\Classes".into(),
            app_key: r"Software\MDEdit".into(),
            registered_apps: r"Software\RegisteredApplications".into(),
            app_name: "MDEdit".into(),
            app_description: "MDEdit, a Markdown editor".into(),
            prog_id: "MDEdit.Document".into(),
            prog_id_name: "Markdown Document".into(),
            exe_key: None,
            extensions: vec![".md".into(), ".markdown".into(), ".txt".into()],
            app_user_model_id: "MDEdit.App".into(),
        }
    }

    fn capabilities(&self) -> String {
        format!(r"{}\Capabilities", self.app_key)
    }

    /// The key whose default value is the open command; its path is what `registration_status` reads.
    pub fn command_key(&self) -> String {
        format!(r"{}\{}\shell\open\command", self.classes, self.prog_id)
    }

    /// The `Applications` key name for `exe`.
    pub fn exe_key_for(&self, exe: &Path) -> String {
        self.exe_key.clone().unwrap_or_else(|| exe.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "mdedit.exe".into()))
    }

    fn applications(&self, key: &str) -> String {
        format!(r"{}\Applications\{}", self.classes, key)
    }

    /// Keys other programs share, which Register may have to create. Unregister deletes one only
    /// when Register created it and it is empty again (review F8). Innermost first.
    pub fn shared_keys(&self) -> Vec<String> {
        let mut v = Vec::new();
        for ext in &self.extensions {
            v.push(self.open_with_progids(ext));
            v.push(format!(r"{}\{}", self.classes, ext));
        }
        v.push(format!(r"{}\Applications", self.classes));
        v.push(self.registered_apps.clone());
        v
    }

    fn open_with_progids(&self, ext: &str) -> String {
        format!(r"{}\{}\OpenWithProgids", self.classes, ext)
    }
}

/// One registry value: key (relative to `HKEY_CURRENT_USER`), value name (`None` = the default
/// value) and string data (all REG_SZ).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub key: String,
    pub name: Option<String>,
    pub data: String,
}

fn entry(key: impl Into<String>, name: Option<&str>, data: impl Into<String>) -> Entry {
    Entry { key: key.into(), name: name.map(String::from), data: data.into() }
}

/// The open command for `exe`: `"<exe>" "%1"`.
pub fn open_command(exe: &Path) -> String {
    format!("\"{}\" \"%1\"", display(exe))
}

/// A path as written into the registry: without the `\\?\` prefix `canonicalize` adds.
pub fn display(p: &Path) -> String {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => s.strip_prefix(r"\\?\").unwrap_or(&s).to_string(),
    }
}

/// Everything "Register" writes (§12.1), in order.
pub fn entries(n: &Names, exe: &Path) -> Vec<Entry> {
    let pid = format!(r"{}\{}", n.classes, n.prog_id);
    let mut out = vec![
        entry(&pid, None, &n.prog_id_name),
        // The jump list shows files opened through this ProgID under MDEdit's AppUserModelID (§12.2).
        entry(&pid, Some("AppUserModelID"), &n.app_user_model_id),
        entry(format!(r"{pid}\DefaultIcon"), None, format!("{},0", display(exe))),
        entry(n.command_key(), None, open_command(exe)),
    ];
    for ext in &n.extensions {
        out.push(entry(n.open_with_progids(ext), Some(&n.prog_id), ""));
    }
    let apps = n.applications(&n.exe_key_for(exe));
    out.push(entry(format!(r"{apps}\shell\open\command"), None, open_command(exe)));
    // With SupportedTypes the shell's automatic handler registration is off, so every type is listed
    // here and has its own OpenWithProgids entry above (SHAddToRecentDocs remarks).
    for ext in &n.extensions {
        out.push(entry(format!(r"{apps}\SupportedTypes"), Some(ext), ""));
    }
    let caps = n.capabilities();
    out.push(entry(&caps, Some("ApplicationName"), &n.app_name));
    out.push(entry(&caps, Some("ApplicationDescription"), &n.app_description));
    for ext in &n.extensions {
        out.push(entry(format!(r"{caps}\FileAssociations"), Some(ext), &n.prog_id));
    }
    out.push(entry(&n.registered_apps, Some(&n.app_name), &caps));
    // Which `Applications` key was written, so that Unregister finds it after a rename (review F9).
    out.push(entry(&n.app_key, Some(APPLICATIONS_KEY), n.exe_key_for(exe)));
    out
}

/// Values under the application's key that record what Register wrote (review F8, F9).
pub const APPLICATIONS_KEY: &str = "ApplicationsKey";
pub const CREATED_KEYS: &str = "CreatedKeys";

/// What "Unregister" removes (§12.1): whole keys that belong to MDEdit, and single values in keys
/// that other programs share. A shared key is deleted only when Register created it (as recorded in
/// `CreatedKeys`) and it is left with no value and no subkey (review F8).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Removal {
    /// Keys deleted with everything under them.
    pub trees: Vec<String>,
    /// (key, value name) pairs deleted.
    pub values: Vec<(String, String)>,
    /// Keys deleted afterwards if they are empty, innermost first.
    pub if_empty: Vec<String>,
}

/// `applications_key`: the recorded `Applications` key name; `created`: the recorded created keys.
pub fn removal(n: &Names, applications_key: &str, created: &[String]) -> Removal {
    let mut values = Vec::new();
    for ext in &n.extensions {
        values.push((n.open_with_progids(ext), n.prog_id.clone()));
    }
    values.push((n.registered_apps.clone(), n.app_name.clone()));
    values.push((n.app_key.clone(), APPLICATIONS_KEY.into()));
    values.push((n.app_key.clone(), CREATED_KEYS.into()));
    let mut if_empty: Vec<String> = n.shared_keys().into_iter().filter(|k| created.iter().any(|c| c.eq_ignore_ascii_case(k))).collect();
    // The application's own key.
    if_empty.push(n.app_key.clone());
    Removal { trees: vec![format!(r"{}\{}", n.classes, n.prog_id), n.applications(applications_key), n.capabilities()], values, if_empty }
}

/// The registration as `registration_status` finds it (§12.1, W-2).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Registration {
    /// No open command under the ProgID.
    None,
    /// Everything "Register" writes is there, for this executable.
    Ok,
    /// Registered, but not as this executable would write it. `moved`: the open command names another
    /// executable (the exe was moved or copied); otherwise a value is missing or different
    /// (incomplete; review F2). `registered_exe` is the executable the open command names.
    Stale { registered_exe: Option<PathBuf>, moved: bool },
}

impl Registration {
    pub fn name(&self) -> &'static str {
        match self {
            Registration::None => "none",
            Registration::Ok => "ok",
            Registration::Stale { .. } => "stale",
        }
    }
}

/// The executable an open command names: the first quoted token, or everything up to `.exe`.
pub fn command_exe(command: &str) -> Option<PathBuf> {
    let c = command.trim();
    if let Some(rest) = c.strip_prefix('"') {
        return rest.find('"').map(|i| PathBuf::from(&rest[..i])).filter(|p| !p.as_os_str().is_empty());
    }
    let lower = c.to_ascii_lowercase();
    lower.find(".exe").map(|i| PathBuf::from(&c[..i + 4]))
}

/// Whether the registered executable `registered` is `this` one: the same path without regard to
/// case or a `\\?\` prefix; otherwise the same file on disk, but the registered path is opened only
/// when it is on a local drive (`local`). A path on an unreachable share would block for the
/// network's timeout (review F3); such a path counts as another executable.
pub fn same_exe(registered: &Path, this: &Path, local: impl Fn(&Path) -> bool) -> bool {
    let (r, t) = (display(registered), display(this));
    if r.to_lowercase() == t.to_lowercase() {
        return true;
    }
    if r.starts_with(r"\\") || !local(registered) {
        return false;
    }
    match (std::fs::canonicalize(registered), std::fs::canonicalize(this)) {
        (Ok(x), Ok(y)) => display(&x).to_lowercase() == display(&y).to_lowercase(),
        _ => false,
    }
}

/// The status from what is in the registry: `read(key, name)` gives a REG_SZ value or `None`;
/// `local(path)` says whether a path is on a local drive (see [`same_exe`]).
pub fn status(n: &Names, exe: &Path, read: impl Fn(&str, Option<&str>) -> Option<String>, local: impl Fn(&Path) -> bool) -> Registration {
    let Some(command) = read(&n.command_key(), None) else { return Registration::None };
    let registered_exe = command_exe(&command);
    let this_exe = registered_exe.as_deref().is_some_and(|r| same_exe(r, exe, &local));
    // Registry names and Windows paths do not depend on case.
    let complete = this_exe && entries(n, exe).iter().all(|e| read(&e.key, e.name.as_deref()).is_some_and(|v| v.to_lowercase() == e.data.to_lowercase()));
    if complete { Registration::Ok } else { Registration::Stale { registered_exe, moved: !this_exe } }
}

/// The Settings page where the user chooses the default app (W-1): Windows 11 opens MDEdit's own
/// page (`registeredAppUser`, Windows 11 21H2 with the April 2023 update and later); earlier
/// systems the Default Apps page.
pub fn default_apps_uri(app_name: &str, windows_build: u32) -> String {
    if windows_build >= 22000 {
        let enc: String = app_name.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
        format!("ms-settings:defaultapps?registeredAppUser={enc}")
    } else {
        "ms-settings:defaultapps".into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn names() -> Names {
        Names { classes: r"T\Classes".into(), app_key: r"T\App".into(), registered_apps: r"T\Reg".into(), app_name: "MDEditTest".into(), prog_id: "MDEditTest.Document".into(), extensions: vec![".mdetest".into()], ..Names::product() }
    }

    #[test]
    fn the_product_writes_the_keys_of_the_architecture() {
        let e = entries(&Names::product(), Path::new(r"C:\Tools\MDEdit\mdedit.exe"));
        let has = |k: &str, n: Option<&str>, d: &str| e.iter().any(|x| x.key == k && x.name.as_deref() == n && x.data == d);
        assert!(has(r"Software\Classes\MDEdit.Document", None, "Markdown Document"));
        assert!(has(r"Software\Classes\MDEdit.Document", Some("AppUserModelID"), "MDEdit.App"));
        assert!(has(r"Software\Classes\MDEdit.Document\DefaultIcon", None, r"C:\Tools\MDEdit\mdedit.exe,0"));
        assert!(has(r"Software\Classes\MDEdit.Document\shell\open\command", None, r#""C:\Tools\MDEdit\mdedit.exe" "%1""#));
        for ext in [".md", ".markdown", ".txt"] {
            assert!(has(&format!(r"Software\Classes\{ext}\OpenWithProgids"), Some("MDEdit.Document"), ""));
            assert!(has(r"Software\Classes\Applications\mdedit.exe\SupportedTypes", Some(ext), ""));
            assert!(has(r"Software\MDEdit\Capabilities\FileAssociations", Some(ext), "MDEdit.Document"));
        }
        assert!(has(r"Software\Classes\Applications\mdedit.exe\shell\open\command", None, r#""C:\Tools\MDEdit\mdedit.exe" "%1""#));
        assert!(has(r"Software\MDEdit\Capabilities", Some("ApplicationName"), "MDEdit"));
        assert!(has(r"Software\RegisteredApplications", Some("MDEdit"), r"Software\MDEdit\Capabilities"));
        assert!(has(r"Software\MDEdit", Some("ApplicationsKey"), "mdedit.exe"));
        assert_eq!(e.len(), 4 + 3 + 1 + 3 + 2 + 3 + 1 + 1);
        // Nothing outside these keys; never a default value of an extension (Windows lets only the user choose).
        assert!(e.iter().all(|x| x.key.starts_with(r"Software\Classes\MDEdit.Document") || x.key.starts_with(r"Software\Classes\Applications\mdedit.exe") || x.key.ends_with("OpenWithProgids") || x.key.starts_with(r"Software\MDEdit") || x.key == r"Software\RegisteredApplications"));
    }

    #[test]
    fn a_renamed_executable_gets_its_own_applications_key() {
        // Review F9: the shell looks the application up by the file name.
        let e = entries(&Names::product(), Path::new(r"C:\Tools\MDEdit-1.2.exe"));
        assert!(e.iter().any(|x| x.key == r"Software\Classes\Applications\MDEdit-1.2.exe\shell\open\command"));
        assert!(e.iter().any(|x| x.key == r"Software\MDEdit" && x.name.as_deref() == Some("ApplicationsKey") && x.data == "MDEdit-1.2.exe"));
        assert!(!e.iter().any(|x| x.key.contains(r"Applications\mdedit.exe")));
        // Unregister removes the key that was recorded, whatever the exe is called now.
        assert!(removal(&Names::product(), "MDEdit-1.2.exe", &[]).trees.contains(&r"Software\Classes\Applications\MDEdit-1.2.exe".to_string()));
    }

    #[test]
    fn unregister_removes_only_its_own_keys_and_values() {
        let n = Names::product();
        let r = removal(&n, "mdedit.exe", &[]);
        assert_eq!(r.trees, vec![r"Software\Classes\MDEdit.Document", r"Software\Classes\Applications\mdedit.exe", r"Software\MDEdit\Capabilities"]);
        assert!(r.values.contains(&(r"Software\Classes\.md\OpenWithProgids".into(), "MDEdit.Document".into())));
        assert!(r.values.contains(&(r"Software\RegisteredApplications".into(), "MDEdit".into())));
        assert_eq!(r.values.len(), 6);
        // A shared key only when Register recorded that it created it (review F8).
        assert_eq!(r.if_empty, vec![r"Software\MDEdit".to_string()]);
        let r = removal(&n, "mdedit.exe", &[r"software\classes\.txt".into(), r"Software\Classes\.txt\OpenWithProgids".into()]);
        assert_eq!(r.if_empty, vec![r"Software\Classes\.txt\OpenWithProgids".to_string(), r"Software\Classes\.txt".into(), r"Software\MDEdit".into()]);
        assert!(!r.trees.iter().any(|t| t.ends_with(".txt") || t.ends_with("RegisteredApplications")));
    }

    #[test]
    fn the_executable_of_a_command() {
        assert_eq!(command_exe(r#""C:\a b\mdedit.exe" "%1""#), Some(PathBuf::from(r"C:\a b\mdedit.exe")));
        assert_eq!(command_exe(r#"C:\x\MDEdit.EXE %1"#), Some(PathBuf::from(r"C:\x\MDEdit.EXE")));
        assert_eq!(command_exe(r#""" "%1""#), None);
        assert_eq!(command_exe("notepad"), None);
        assert!(same_exe(Path::new(r"\\?\C:\X\MDEDIT.exe"), Path::new(r"c:\x\mdedit.EXE"), |_| true));
        assert!(!same_exe(Path::new(r"C:\x\mdedit.exe"), Path::new(r"C:\y\mdedit.exe"), |_| true));
    }

    #[test]
    fn a_registered_path_on_a_share_is_never_opened() {
        // Review F3: an unreachable share must not block. 192.0.2.1 is TEST-NET-1 (never routed).
        let this = std::env::current_exe().unwrap();
        let t0 = std::time::Instant::now();
        assert!(!same_exe(Path::new(r"\\192.0.2.1\share\mdedit.exe"), &this, |_| panic!("a UNC path is not asked about")));
        // A path the platform reports as remote (a mapped drive) is not opened either.
        let asked = std::cell::Cell::new(false);
        assert!(!same_exe(Path::new(r"Z:\tools\mdedit.exe"), &this, |_| {
            asked.set(true);
            false
        }));
        assert!(asked.get());
        assert!(t0.elapsed() < std::time::Duration::from_secs(1), "{:?}", t0.elapsed());
        // A local path is compared on disk.
        assert!(same_exe(&this.with_file_name(".").join(this.file_name().unwrap()), &this, |_| true));
    }

    type Reg = HashMap<(String, Option<String>), String>;
    fn read(reg: &Reg) -> impl Fn(&str, Option<&str>) -> Option<String> + '_ {
        move |k, name| reg.get(&(k.to_string(), name.map(String::from))).cloned()
    }

    #[test]
    fn status_finds_a_moved_executable_and_a_missing_value() {
        let n = names();
        let old = Path::new(r"C:\Old\mdedit.exe");
        let new = Path::new(r"D:\New\mdedit.exe");
        let reg: Reg = entries(&n, old).into_iter().map(|e| ((e.key, e.name), e.data)).collect();
        assert_eq!(status(&n, old, read(&reg), |_| true), Registration::Ok);
        assert_eq!(status(&n, new, read(&reg), |_| true), Registration::Stale { registered_exe: Some(old.to_path_buf()), moved: true });
        // A value missing for this very executable: incomplete, not "moved" (review F2).
        let mut partial = reg.clone();
        partial.remove(&(r"T\Classes\.mdetest\OpenWithProgids".to_string(), Some("MDEditTest.Document".to_string())));
        assert_eq!(status(&n, old, read(&partial), |_| true), Registration::Stale { registered_exe: Some(old.to_path_buf()), moved: false });
        assert_eq!(status(&n, old, read(&HashMap::new()), |_| true), Registration::None);
    }

    #[test]
    fn the_settings_page() {
        assert_eq!(default_apps_uri("MDEdit", 22621), "ms-settings:defaultapps?registeredAppUser=MDEdit");
        assert_eq!(default_apps_uri("MD Edit", 22000), "ms-settings:defaultapps?registeredAppUser=MD%20Edit");
        assert_eq!(default_apps_uri("MDEdit", 19045), "ms-settings:defaultapps");
    }
}
