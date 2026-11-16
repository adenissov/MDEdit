//! DLL search hardening (whole-codebase review VA-2). MDEdit is a portable executable that users
//! keep in folders like Downloads, where a planted `dwmapi.dll` or `uxtheme.dll` would be loaded
//! from the executable's folder before System32. Three layers keep DLLs out of that folder:
//!
//! 1. The executable is linked with `/DEPENDENTLOADFLAG:0x800` (`LOAD_LIBRARY_SEARCH_SYSTEM32`,
//!    `src-tauri/build.rs`): the loader resolves imports from System32 only.
//! 2. Its static imports that are not KnownDLLs (`bcrypt`, `bcryptprimitives`, `dwmapi`) are
//!    delay-loaded, so none of them loads before `main`.
//! 3. `harden` is the first thing `main` does: `SetDefaultDllDirectories(SYSTEM32)`, after which
//!    every `LoadLibrary` by a bare name (the delay-load helper, and runtime loads such as
//!    `uxtheme.dll` or `dbghelp.dll` by the libraries MDEdit uses) searches System32 only. Loads by
//!    full path (WebView2's runtime, shell extensions, printer drivers) are not affected.

use ::windows::Win32::System::LibraryLoader::{SetDefaultDllDirectories, LOAD_LIBRARY_SEARCH_SYSTEM32};

/// Restricts the DLL search of this process to System32 (see the module documentation). Returns
/// whether Windows accepted it (always, on Windows 8 and later).
pub fn harden() -> bool {
    unsafe { SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32).is_ok() }
}

#[cfg(test)]
mod tests {
    use ::windows::Win32::System::LibraryLoader::LoadLibraryW;

    fn load(name: &str) -> bool {
        let w: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        unsafe { LoadLibraryW(::windows::core::PCWSTR(w.as_ptr())).is_ok() }
    }

    /// In a child process (hardening is process-wide): loads a DLL that exists only in the test
    /// executable's folder, by its bare name, with or without `harden` first.
    #[test]
    fn dll_child() {
        let Ok(name) = std::env::var("MDEDIT_DLL_PROBE") else { return };
        if std::env::var("MDEDIT_DLL_HARDEN").as_deref() == Ok("1") {
            assert!(super::harden());
        }
        std::process::exit(if load(&name) { 10 } else { 20 });
    }

    /// VA-2: a DLL planted next to the executable is found by a bare-name load without hardening
    /// (the old behaviour), and not after `harden`; System32's own DLLs still load.
    #[test]
    fn a_dll_beside_the_exe_is_not_loaded_after_hardening() {
        if std::env::var("MDEDIT_DLL_PROBE").is_ok() {
            return;
        }
        let exe = std::env::current_exe().unwrap();
        let name = format!("mdedit-va2-probe-{}.dll", std::process::id());
        let planted = exe.parent().unwrap().join(&name);
        // A harmless system DLL under a name System32 does not have.
        let system = std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32").join("dwmapi.dll");
        std::fs::copy(&system, &planted).unwrap();
        let run = |harden: bool| {
            std::process::Command::new(&exe)
                .args(["windows::dll::tests::dll_child", "--exact", "--test-threads=1"])
                .env("MDEDIT_DLL_PROBE", &name)
                .env("MDEDIT_DLL_HARDEN", if harden { "1" } else { "0" })
                .status()
                .unwrap()
                .code()
        };
        let (before, after) = (run(false), run(true));
        let _ = std::fs::remove_file(&planted);
        assert_eq!(before, Some(10), "without hardening the planted DLL loads (the test sees the folder)");
        assert_eq!(after, Some(20), "after hardening the planted DLL must not load");
        // System32 DLLs are still found by name.
        assert!(super::harden() && load("dwmapi.dll") && load("uxtheme.dll"));
    }
}
