//! Windows integration in the application (§12.1, §12.2, §12.5, W-1, W-2, F-9, TC-5): the platform
//! object, the start-up checks (AppUserModelID, WebView2 runtime, a registration that names another
//! executable), the Settings dialog's registration commands, and the jump list.
//!
//! The shipped build uses MDEdit's own names and the real shell. An `e2e` build (never shipped) never
//! touches MDEdit's registration: it registers test names (`MDEditTest.Document`, `.mdetest`,
//! AppUserModelID `MDEdit.Test`) under `HKCU\Software\MDEditTest\sandbox-<instance>`, or, with
//! MDEDIT_E2E_SHELL=1, under the real classes key where the shell sees them; the jump list and the
//! URLs it would open go to log files (MDEDIT_E2E_RECENT_LOG, MDEDIT_E2E_OPEN_LOG) unless
//! MDEDIT_E2E_REAL_OPEN=1 lets one URL reach the shell.

use crate::error::{CmdError, CmdResult};
use mdedit_platform::{Platform, Registration};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

/// The official download page of the WebView2 runtime (§12.5).
pub const WEBVIEW2_DOWNLOAD: &str = "https://developer.microsoft.com/microsoft-edge/webview2";

/// The platform, built once.
pub fn platform() -> &'static dyn Platform {
    static P: OnceLock<Box<dyn Platform>> = OnceLock::new();
    P.get_or_init(build_platform).as_ref()
}

#[cfg(all(windows, not(feature = "e2e")))]
fn build_platform() -> Box<dyn Platform> {
    Box::new(mdedit_platform::windows::shell::WindowsPlatform::product())
}

#[cfg(not(windows))]
fn build_platform() -> Box<dyn Platform> {
    Box::new(mdedit_platform::unsupported::Unsupported)
}

/// End-to-end builds: test names only, never MDEdit's own (BRIEF §4).
#[cfg(all(windows, feature = "e2e"))]
fn build_platform() -> Box<dyn Platform> {
    use mdedit_platform::shellreg::Names;
    use mdedit_platform::windows::shell::{Sink, WindowsPlatform};
    let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    let shell = var("MDEDIT_E2E_SHELL").as_deref() == Some("1");
    let instance = var("MDEDIT_INSTANCE").unwrap_or_else(|| std::process::id().to_string());
    let sandbox = format!(r"Software\MDEditTest\sandbox-{instance}");
    let under = |real: &str, sub: &str| if shell { real.to_string() } else { format!(r"{sandbox}\{sub}") };
    let names = Names {
        classes: under(r"Software\Classes", "Classes"),
        app_key: under(r"Software\MDEditTest", "MDEditTest"),
        registered_apps: under(r"Software\RegisteredApplications", "RegisteredApplications"),
        app_name: "MDEditTest".into(),
        app_description: "MDEdit end-to-end test".into(),
        prog_id: "MDEditTest.Document".into(),
        prog_id_name: "MDEdit test document".into(),
        exe_key: Some("mdedit-e2etest.exe".into()),
        extensions: vec![".mdetest".into(), ".mdetest2".into()],
        app_user_model_id: "MDEdit.Test".into(),
    };
    let log = |k: &str| Sink::Log(var(k).map(PathBuf::from));
    let opener = if var("MDEDIT_E2E_REAL_OPEN").as_deref() == Some("1") { Sink::Shell } else { log("MDEDIT_E2E_OPEN_LOG") };
    Box::new(WindowsPlatform::new(names, shell, log("MDEDIT_E2E_RECENT_LOG"), opener))
}

/// End-to-end builds started by the shell (a double-click, "Open with", a jump-list item) get no
/// environment from the tests: a `mdedit-e2e-env.json` next to the executable supplies it, so such a
/// process still uses the test's folders and single-instance id and never the user's. Variables
/// already set win.
#[cfg(feature = "e2e")]
pub fn e2e_environment_file() {
    let Some(file) = std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.join("mdedit-e2e-env.json"))) else { return };
    let Ok(text) = std::fs::read_to_string(file) else { return };
    let Ok(Value::Object(vars)) = serde_json::from_str::<Value>(&text) else { return };
    for (k, v) in vars {
        if let (true, Some(v)) = (k.starts_with("MDEDIT_") && std::env::var_os(&k).is_none(), v.as_str()) {
            // Single-threaded here: nothing else runs yet.
            unsafe { std::env::set_var(&k, v) };
        }
    }
}

/// Whether the WebView2 runtime is installed (§12.5): `webview_version` wraps
/// `GetAvailableCoreWebView2BrowserVersionString`. An `e2e` build pretends it is missing with
/// MDEDIT_E2E_NO_WEBVIEW=1.
fn webview_available() -> bool {
    #[cfg(feature = "e2e")]
    if std::env::var("MDEDIT_E2E_NO_WEBVIEW").as_deref() == Ok("1") {
        return false;
    }
    tauri::webview_version().is_ok()
}

/// First thing in `main` (§7.6): the AppUserModelID, then the runtime check. `false`: no runtime;
/// the user has been told and the process should end.
pub fn start() -> bool {
    platform().set_app_identity();
    if webview_available() {
        return true;
    }
    let text = crate::strings::plain("webview.missing.text", &[("url", WEBVIEW2_DOWNLOAD)]);
    platform().webview_runtime_missing_dialog(&crate::strings::plain("webview.missing.title", &[]), &text, WEBVIEW2_DOWNLOAD);
    false
}

fn this_exe() -> CmdResult<PathBuf> {
    std::env::current_exe().map_err(CmdError::internal)
}

/// The registration as the page shows it: `{status: none | ok | stale, reason: moved | incomplete,
/// registeredExe, exe}`. Reading it also refreshes the cached status.
pub fn status_json(exe: &Path) -> Value {
    let status = platform().registration_status(exe);
    let v = json_of(&status, exe);
    cache().set(status);
    v
}

fn json_of(status: &Registration, exe: &Path) -> Value {
    let (registered, reason) = match status {
        Registration::Stale { registered_exe, moved } => (registered_exe.as_ref().map(|p| mdedit_platform::shellreg::display(p)), Some(if *moved { "moved" } else { "incomplete" })),
        _ => (None, None),
    };
    json!({"status": status.name(), "reason": reason, "registeredExe": registered, "exe": mdedit_platform::shellreg::display(exe)})
}

/// The status for this executable as last read (review F3). It is read once at start on a thread of
/// its own (never on the main thread, which builds the first window) and again after Register,
/// Unregister and Repair; opening and saving only look at it, so they never read the registry.
pub struct StatusCache {
    state: std::sync::Mutex<(Option<Registration>, bool)>,
    ready: std::sync::Condvar,
}

impl StatusCache {
    fn set(&self, s: Registration) {
        if let Ok(mut g) = self.state.lock() {
            g.0 = Some(s);
            self.ready.notify_all();
        }
    }

    /// The status, waiting at most `wait` for the first read.
    pub fn get(&self, wait: std::time::Duration) -> Option<Registration> {
        let g = self.state.lock().ok()?;
        let (g, _) = self.ready.wait_timeout_while(g, wait, |s| s.0.is_none()).ok()?;
        g.0.clone()
    }

    /// The start-up notice, once: the status when it is stale (W-2).
    fn take_notice(&self, wait: std::time::Duration) -> Option<Registration> {
        let g = self.state.lock().ok()?;
        let (mut g, _) = self.ready.wait_timeout_while(g, wait, |s| s.0.is_none()).ok()?;
        if g.1 {
            return None;
        }
        g.1 = true;
        g.0.clone().filter(|s| matches!(s, Registration::Stale { .. }))
    }

    /// The notice is no longer wanted (the user registered or repaired before the first page asked).
    fn drop_notice(&self) {
        if let Ok(mut g) = self.state.lock() {
            g.1 = true;
        }
    }
}

pub fn cache() -> &'static StatusCache {
    static C: OnceLock<StatusCache> = OnceLock::new();
    C.get_or_init(|| StatusCache { state: std::sync::Mutex::new((None, false)), ready: std::sync::Condvar::new() })
}

/// At start: reads the status on its own thread (review F3).
pub fn start_status_check() {
    std::thread::spawn(|| {
        if let Ok(exe) = std::env::current_exe() {
            cache().set(platform().registration_status(&exe));
        }
    });
}

/// For the first page (§12.1, W-2): a registration that does not match this executable, once. Waits
/// at most a few seconds for the start-up read; called off the main thread.
pub fn startup_notice() -> Option<Value> {
    let exe = std::env::current_exe().ok()?;
    cache().take_notice(std::time::Duration::from_secs(5)).map(|s| json_of(&s, &exe))
}

/// Adds a file that was opened or saved to the jump list (§12.2, F-9), when MDEdit is registered
/// from this executable (Windows shows a jump list only for a registered handler).
pub fn recent_document(path: &Path) {
    if cache().get(std::time::Duration::from_secs(2)) == Some(Registration::Ok) {
        platform().add_recent_document(path);
    }
}

/// Settings > File types (W-1): the status.
#[tauri::command]
pub async fn registration_status() -> CmdResult<Value> {
    let exe = this_exe()?;
    tauri::async_runtime::spawn_blocking(move || Ok(status_json(&exe))).await.map_err(CmdError::internal)?
}

/// "Register MDEdit for .md / .txt" (W-1) and Repair (W-2, `repair: true`): writes the registration
/// for this executable. Registering then opens Windows' Default Apps page, where the user chooses
/// the default app (Windows lets no program do that itself); a repair keeps the user's choice
/// (the ProgID stays the same) and opens nothing.
#[tauri::command]
pub async fn registration_register(app: AppHandle, repair: Option<bool>) -> CmdResult<Value> {
    let exe = this_exe()?;
    let repair = repair.unwrap_or(false);
    let mut out = tauri::async_runtime::spawn_blocking(move || -> CmdResult<Value> {
        platform().register_file_types(&exe).map_err(|e| CmdError::new("registry", json!({"detail": e})))?;
        let mut v = status_json(&exe);
        if !repair {
            v["settingsOpened"] = json!(platform().open_default_apps_settings().is_ok());
        }
        Ok(v)
    })
    .await
    .map_err(CmdError::internal)??;
    // The files opened from now on go to the jump list; the current one as well.
    if out["status"] == "ok" {
        let sessions = app.state::<crate::session::Sessions>();
        for label in sessions.labels() {
            if let Some(path) = sessions.find(&label).and_then(|s| s.with(|s| s.stamp.is_some().then(|| s.path.clone()).flatten()).ok().flatten()) {
                platform().add_recent_document(&path);
            }
        }
    }
    cache().drop_notice();
    out["repaired"] = json!(repair);
    Ok(out)
}

/// "Unregister" (W-1): removes exactly what registering writes, and the jump list.
#[tauri::command]
pub async fn registration_unregister() -> CmdResult<Value> {
    let exe = this_exe()?;
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<Value> {
        platform().unregister_file_types().map_err(|e| CmdError::new("registry", json!({"detail": e})))?;
        Ok(status_json(&exe))
    })
    .await
    .map_err(CmdError::internal)?
}

/// "Default Apps…" (W-1): Windows' page where the user makes MDEdit the default app.
#[tauri::command]
pub async fn default_apps_open() -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(|| platform().open_default_apps_settings().map_err(|e| CmdError::new("open-external", json!({"detail": e}))))
        .await
        .map_err(CmdError::internal)?
}
