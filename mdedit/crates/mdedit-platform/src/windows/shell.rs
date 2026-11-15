//! Windows integration (§12.1, §12.2, §12.5): the [`Platform`] implementation for Windows. Process
//! identity (AppUserModelID), the file types' registration and its repair, the Default Apps page,
//! the jump list, and the message for a missing WebView2 runtime.
//!
//! Two seams keep tests away from the user's shell (BRIEF §4): the registry names are a [`Names`]
//! (tests use their own keys), and [`Sink`] decides whether the jump list and the URLs that would
//! open Settings or a browser reach the shell or are only written to a log file.

use crate::shellreg::{self, Names, Registration};
use crate::Platform;
use ::windows::core::PCWSTR;
use ::windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
use ::windows::Win32::UI::Shell::{
    ApplicationDestinations, IApplicationDestinations, IShellItem, SHAddToRecentDocs, SHChangeNotify, SHCreateItemFromParsingName, SetCurrentProcessExplicitAppUserModelID, ShellExecuteW, SHARDAPPIDINFO, SHARD_APPIDINFO, SHCNE_ASSOCCHANGED,
    SHCNF_IDLIST,
};
use ::windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONERROR, MB_SETFOREGROUND, MB_YESNO, SW_SHOWNORMAL};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};

/// Where the jump list and opened URLs go.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Sink {
    /// The real shell (the shipped application).
    Shell,
    /// One tab-separated line per call appended to the file, or nothing at all (tests).
    Log(Option<PathBuf>),
}

pub struct WindowsPlatform {
    pub names: Names,
    /// Tell the shell that associations changed (`SHChangeNotify`) after registering; off for
    /// registrations under a test root the shell never reads.
    pub notify_shell: bool,
    pub recent: Sink,
    pub opener: Sink,
    worker: OnceLock<Mutex<mpsc::Sender<Box<dyn FnOnce() + Send>>>>,
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn log(file: &Option<PathBuf>, fields: &[&str]) {
    if let Some(f) = file {
        if let Ok(mut out) = std::fs::OpenOptions::new().create(true).append(true).open(f) {
            let _ = writeln!(out, "{}", fields.join("\t"));
        }
    }
}

/// Opens a URL or `ms-settings:` URI with the shell (the default browser, Settings).
pub fn shell_open(uri: &str) -> Result<(), String> {
    let w = wide(uri);
    let r = unsafe { ShellExecuteW(None, ::windows::core::w!("open"), PCWSTR(w.as_ptr()), None, None, SW_SHOWNORMAL) };
    if r.0 as isize > 32 { Ok(()) } else { Err(format!("ShellExecute failed ({})", r.0 as isize)) }
}

impl WindowsPlatform {
    pub fn new(names: Names, notify_shell: bool, recent: Sink, opener: Sink) -> WindowsPlatform {
        WindowsPlatform { names, notify_shell, recent, opener, worker: OnceLock::new() }
    }

    /// MDEdit as shipped: its own names, the real shell.
    pub fn product() -> WindowsPlatform {
        WindowsPlatform::new(Names::product(), true, Sink::Shell, Sink::Shell)
    }

    /// Runs `f` on the platform's shell thread (a single-threaded COM apartment that lives as long
    /// as the process: `SHAddToRecentDocs` finishes its work on a thread of the calling process).
    fn on_shell_thread(&self, f: impl FnOnce() + Send + 'static) {
        let tx = self.worker.get_or_init(|| {
            let (tx, rx) = mpsc::channel::<Box<dyn FnOnce() + Send>>();
            std::thread::Builder::new()
                .name("mdedit-shell".into())
                .spawn(move || {
                    unsafe {
                        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
                    }
                    for job in rx {
                        job();
                    }
                })
                .expect("a thread");
            Mutex::new(tx)
        });
        if let Ok(tx) = tx.lock() {
            let _ = tx.send(Box::new(f));
        }
    }

    fn open(&self, uri: &str) -> Result<(), String> {
        match &self.opener {
            Sink::Shell => shell_open(uri),
            Sink::Log(f) => {
                log(f, &["open", uri]);
                Ok(())
            }
        }
    }

    fn associations_changed(&self) {
        if self.notify_shell {
            unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
        }
    }
}

impl Platform for WindowsPlatform {
    fn set_app_identity(&self) {
        let id = wide(&self.names.app_user_model_id);
        if let Err(e) = unsafe { SetCurrentProcessExplicitAppUserModelID(PCWSTR(id.as_ptr())) } {
            eprintln!("MDEdit: no AppUserModelID: {e}");
        }
    }

    fn system_ansi_encoding(&self) -> &'static encoding_rs::Encoding {
        super::system_ansi_encoding()
    }

    fn local_data_dir(&self) -> PathBuf {
        std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("MDEdit")).unwrap_or_else(|| std::env::temp_dir().join("MDEdit"))
    }

    /// A native error box (no WebView2 needed): what is missing and why, and "Yes" to open the
    /// download page. Used before any window exists.
    fn webview_runtime_missing_dialog(&self, title: &str, text: &str, download_url: &str) -> bool {
        let (t, x) = (wide(title), wide(text));
        let yes = unsafe { MessageBoxW(None, PCWSTR(x.as_ptr()), PCWSTR(t.as_ptr()), MB_YESNO | MB_ICONERROR | MB_SETFOREGROUND) } == IDYES;
        if yes {
            if let Err(e) = self.open(download_url) {
                eprintln!("MDEdit: {e}");
            }
        }
        yes
    }

    fn registration_status(&self, exe: &Path) -> Registration {
        super::registry::status(&self.names, exe)
    }

    fn register_file_types(&self, exe: &Path) -> Result<(), String> {
        let r = super::registry::register(&self.names, exe);
        self.associations_changed();
        r
    }

    fn unregister_file_types(&self) -> Result<(), String> {
        let r = super::registry::unregister(&self.names);
        self.associations_changed();
        // Without the registration Windows shows no jump list; what it held goes too.
        self.clear_recent_documents();
        r
    }

    fn open_default_apps_settings(&self) -> Result<(), String> {
        self.open(&shellreg::default_apps_uri(&self.names.app_name, super::registry::windows_build()))
    }

    fn add_recent_document(&self, path: &Path) {
        let id = self.names.app_user_model_id.clone();
        match &self.recent {
            Sink::Log(f) => log(f, &["recent", &id, &path.to_string_lossy()]),
            Sink::Shell => {
                let p = wide(&shellreg::display(path));
                self.on_shell_thread(move || unsafe {
                    let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(PCWSTR(p.as_ptr()), None) else { return };
                    let app = wide(&id);
                    let info = SHARDAPPIDINFO { psi: std::mem::ManuallyDrop::new(Some(item)), pszAppID: PCWSTR(app.as_ptr()) };
                    SHAddToRecentDocs(SHARD_APPIDINFO.0 as u32, Some(&info as *const SHARDAPPIDINFO as *const core::ffi::c_void));
                    drop(std::mem::ManuallyDrop::into_inner(info.psi));
                });
            }
        }
    }

    fn clear_recent_documents(&self) {
        let id = self.names.app_user_model_id.clone();
        match &self.recent {
            Sink::Log(f) => log(f, &["clear", &id]),
            Sink::Shell => self.on_shell_thread(move || unsafe {
                let Ok(d) = CoCreateInstance::<_, IApplicationDestinations>(&ApplicationDestinations, None, CLSCTX_INPROC_SERVER) else { return };
                let app = wide(&id);
                if d.SetAppID(PCWSTR(app.as_ptr())).is_ok() {
                    let _ = d.RemoveAllDestinations();
                }
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logged_calls_never_reach_the_shell() {
        let f = std::env::temp_dir().join(format!("mdedit-shell-log-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&f);
        let mut names = Names::product();
        names.app_user_model_id = "MDEdit.Test".into();
        names.app_name = "MDEditTest".into();
        let p = WindowsPlatform::new(names, false, Sink::Log(Some(f.clone())), Sink::Log(Some(f.clone())));
        p.add_recent_document(Path::new(r"C:\x\a.md"));
        p.clear_recent_documents();
        p.open_default_apps_settings().unwrap();
        let text = std::fs::read_to_string(&f).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[0], "recent\tMDEdit.Test\tC:\\x\\a.md");
        assert_eq!(lines[1], "clear\tMDEdit.Test");
        assert_eq!(lines[2], "open\tms-settings:defaultapps?registeredAppUser=MDEditTest");
        let _ = std::fs::remove_file(&f);
    }
}
