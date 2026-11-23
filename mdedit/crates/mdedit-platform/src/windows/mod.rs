//! Windows implementation (§12): the `Platform` trait (`shell::WindowsPlatform`) with the registry
//! (`registry`), the WebView2 settings the window needs at creation (§9.4, §8.5), the native file and
//! message dialogs (§8.1, §7.6), the clipboard, the context menu and printing.

pub mod clipboard;
pub mod contextmenu;
pub mod dll;
pub mod links;
pub mod owner;
pub mod dialogs;
pub mod print;
pub mod registry;
pub mod shell;

use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, ICoreWebView2Settings3, ICoreWebView2Settings4, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC, COREWEBVIEW2_PROCESS_FAILED_KIND,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
};
use webview2_com::ProcessFailedEventHandler;
use windows_core::Interface;

/// Turns off WebView2's browser accelerator keys (§9.4): F5 / Ctrl+R (reload, which would drop every
/// unsaved edit), Ctrl+P, Ctrl+F, F12, zoom keys, Back / Forward. Editing keys (Ctrl+C/X/V/Z/Y/A,
/// movement) and the spell checker are not affected.
pub fn disable_browser_accelerator_keys(controller: &ICoreWebView2Controller) -> Result<(), String> {
    unsafe {
        let settings = controller.CoreWebView2().and_then(|w| w.Settings()).map_err(|e| e.to_string())?;
        let settings3: ICoreWebView2Settings3 = settings.cast().map_err(|e| e.to_string())?;
        settings3.SetAreBrowserAcceleratorKeysEnabled(false).map_err(|e| e.to_string())
    }
}

/// The other WebView2 settings of §9.4: no status bubble for links, no built-in error page, no
/// password saving or autofill, WebView2's own zoom keys and Ctrl+wheel off (the shell zooms, V-8),
/// and DevTools off unless `devtools` (debug and end-to-end builds; WebDriver needs them).
pub fn apply_webview_settings(controller: &ICoreWebView2Controller, devtools: bool) -> Result<(), String> {
    unsafe {
        let settings = controller.CoreWebView2().and_then(|w| w.Settings()).map_err(|e| e.to_string())?;
        settings.SetIsStatusBarEnabled(false).map_err(|e| e.to_string())?;
        settings.SetIsBuiltInErrorPageEnabled(false).map_err(|e| e.to_string())?;
        settings.SetIsZoomControlEnabled(false).map_err(|e| e.to_string())?;
        settings.SetAreDevToolsEnabled(devtools).map_err(|e| e.to_string())?;
        if let Ok(s4) = settings.cast::<ICoreWebView2Settings4>() {
            s4.SetIsPasswordAutosaveEnabled(false).map_err(|e| e.to_string())?;
            s4.SetIsGeneralAutofillEnabled(false).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

/// When the page's render process dies (`ProcessFailed` with `RENDER_PROCESS_EXITED`), the page is
/// reloaded (§8.5: the host "must handle recovery", for example by `Reload`); the application then
/// serves the last recovery checkpoint to the new page. `on_exit` is told first. A page that keeps
/// failing (a third exit within a minute) is not reloaded again: `on_give_up` is called instead, so
/// a page that crashes on load does not reload for ever (review F13).
pub fn reload_when_render_process_exits(controller: &ICoreWebView2Controller, on_exit: Box<dyn Fn() + Send>, on_give_up: Box<dyn Fn() + Send>) -> Result<(), String> {
    unsafe {
        let webview = controller.CoreWebView2().map_err(|e| e.to_string())?;
        let mut exits: Vec<std::time::Instant> = Vec::new();
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(args) = args {
                args.ProcessFailedKind(&mut kind)?;
            }
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                let now = std::time::Instant::now();
                exits.retain(|t| now.duration_since(*t) < std::time::Duration::from_secs(60));
                exits.push(now);
                if exits.len() >= 3 {
                    on_give_up();
                    return Ok(());
                }
                on_exit();
                if let Some(webview) = sender {
                    webview.Reload()?;
                }
            }
            Ok(())
        }));
        let mut token = 0i64;
        webview.add_ProcessFailed(&handler, &mut token).map_err(|e| e.to_string())
    }
}

/// Gives the webview the keyboard focus inside its window. After a render-process crash the focused
/// child window was the dead renderer's, so the reloaded page would get no keys until a click; the
/// page's own rule (no programmatic focus of the editor before the user's first click) still holds
/// inside it.
pub fn focus_webview(controller: &ICoreWebView2Controller) -> Result<(), String> {
    unsafe { controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) }.map_err(|e| e.to_string())
}

/// What `bring_to_front` does (F-2, BUG-004), from what Windows answers. Windows' foreground lock
/// decides; MDEdit never works around it (review of M12): it asks once with `SetForegroundWindow`,
/// which Windows allows while the right handed over by the second launch of a double-click (or being
/// the foreground process) still holds. When Windows refuses — the user has meanwhile typed or
/// clicked in another program — the window stays where it is and its taskbar button flashes, so
/// keys typed elsewhere never go to MDEdit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FrontStep {
    /// The window is the foreground window already.
    Already,
    /// `SetForegroundWindow` was allowed.
    Direct,
    /// Refused: the taskbar button flashes until the window is activated.
    Flash,
}

/// The decision of `bring_to_front`: `already` the window is in front; `allowed` Windows granted
/// `SetForegroundWindow`.
pub fn front_step(already: bool, allowed: bool) -> FrontStep {
    if already {
        FrontStep::Already
    } else if allowed {
        FrontStep::Direct
    } else {
        FrontStep::Flash
    }
}

/// Brings the top-level window `hwnd` to the front and gives it the keyboard if Windows allows it,
/// else flashes its taskbar button (`front_step`). Call it on the window's own thread, once the
/// window is visible. Returns `"already"`, `"direct"` or `"flashed"`. No input is synthesized
/// (tao's `set_focus` presses Alt) and no other thread's input state is borrowed.
pub fn bring_to_front(hwnd: isize) -> &'static str {
    use ::windows::Win32::Foundation::HWND;
    use ::windows::Win32::UI::WindowsAndMessaging::{FlashWindowEx, GetForegroundWindow, SetForegroundWindow, FLASHWINFO, FLASHW_TIMERNOFG, FLASHW_TRAY};
    let h = HWND(hwnd as *mut core::ffi::c_void);
    unsafe {
        let already = GetForegroundWindow() == h;
        let allowed = !already && SetForegroundWindow(h).as_bool() && GetForegroundWindow() == h;
        match front_step(already, allowed) {
            FrontStep::Already => "already",
            FrontStep::Direct => "direct",
            FrontStep::Flash => {
                let info = FLASHWINFO { cbSize: std::mem::size_of::<FLASHWINFO>() as u32, hwnd: h, dwFlags: FLASHW_TRAY | FLASHW_TIMERNOFG, uCount: 0, dwTimeout: 0 };
                let _ = FlashWindowEx(&info);
                "flashed"
            }
        }
    }
}

/// The system ANSI code page as an encoding (B9, §8.1 step 4): `GetACP()` through `codepage`;
/// windows-1252 when it is 65001 (UTF-8) or has no single-byte mapping.
pub fn system_ansi_encoding() -> &'static encoding_rs::Encoding {
    let cp = unsafe { ::windows::Win32::Globalization::GetACP() };
    match codepage::to_encoding(cp as u16) {
        Some(e) if e != encoding_rs::UTF_8 && e != encoding_rs::UTF_16LE && e != encoding_rs::UTF_16BE => e,
        _ => encoding_rs::WINDOWS_1252,
    }
}

/// Milliseconds since this process was created (start-up measurements, NF-1).
pub fn process_uptime_ms() -> f64 {
    use ::windows::Win32::Foundation::FILETIME;
    let ticks = |f: FILETIME| ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64;
    unsafe {
        let (mut created, mut exit, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        if ::windows::Win32::System::Threading::GetProcessTimes(::windows::Win32::System::Threading::GetCurrentProcess(), &mut created, &mut exit, &mut kernel, &mut user).is_err() {
            return 0.0;
        }
        let now = ::windows::Win32::System::SystemInformation::GetSystemTimePreciseAsFileTime();
        ticks(now).saturating_sub(ticks(created)) as f64 / 10_000.0
    }
}

/// Whether `path` lies on a network drive (`GetDriveTypeW` = `DRIVE_REMOTE`, §9.1): a mapped drive
/// letter. UNC paths are recognised by their form before this is asked; nothing here opens the file.
pub fn is_remote_drive(path: &std::path::Path) -> bool {
    let s = path.to_string_lossy();
    let b = s.as_bytes();
    if b.len() < 2 || b[1] != b':' || !b[0].is_ascii_alphabetic() {
        // `\\?\Z:\…` names drive Z: too (review R2-1).
        return links::drive_letter(path).is_some_and(is_remote_drive_letter);
    }
    is_remote_drive_letter(b[0])
}

/// Whether drive `letter` is a network drive (`GetDriveTypeW` = `DRIVE_REMOTE`). Asks only the
/// drive's root; nothing is opened.
pub fn is_remote_drive_letter(letter: u8) -> bool {
    use ::windows::Win32::Storage::FileSystem::GetDriveTypeW;
    if !letter.is_ascii_alphabetic() {
        return false;
    }
    let root: Vec<u16> = format!("{}:\\", letter.to_ascii_uppercase() as char).encode_utf16().chain(Some(0)).collect();
    // DRIVE_REMOTE = 4.
    unsafe { GetDriveTypeW(::windows::core::PCWSTR(root.as_ptr())) == 4 }
}

/// The local date and time as `YYYYMMDD-HHMMSS` (names of pasted images, §9.2).
pub fn local_timestamp() -> String {
    let t = unsafe { ::windows::Win32::System::SystemInformation::GetLocalTime() };
    format!("{:04}{:02}{:02}-{:02}{:02}{:02}", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond)
}

#[cfg(test)]
mod front_tests {
    use super::*;

    /// BUG-004, review of M12: the window comes to the front only when Windows allows it; otherwise
    /// it flashes. There is no third way.
    #[test]
    fn the_window_comes_to_the_front_only_when_windows_allows_it() {
        assert_eq!(front_step(true, false), FrontStep::Already);
        assert_eq!(front_step(false, true), FrontStep::Direct);
        assert_eq!(front_step(false, false), FrontStep::Flash);
    }

    /// Review of M12: nothing in the platform layer or the app borrows another thread's input
    /// state to get around the foreground lock (keys typed elsewhere would go to MDEdit).
    #[test]
    fn nothing_works_around_the_foreground_lock() {
        let banned = ["Attach", "ThreadInput"].concat();
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut files = Vec::new();
        for dir in [root.join("src"), root.join("../../src-tauri/src")] {
            let mut todo = vec![dir];
            while let Some(d) = todo.pop() {
                for e in std::fs::read_dir(&d).expect("a source folder") {
                    let p = e.unwrap().path();
                    if p.is_dir() {
                        todo.push(p);
                    } else if p.extension().is_some_and(|x| x == "rs") {
                        files.push(p);
                    }
                }
            }
        }
        assert!(files.len() > 10, "the sources were found");
        for f in files {
            let text = std::fs::read_to_string(&f).unwrap();
            let hits = text.lines().filter(|l| l.contains(&banned) && !l.contains("[\"Attach\", \"ThreadInput\"]")).count();
            assert_eq!(hits, 0, "{} uses {banned}", f.display());
        }
    }
}
