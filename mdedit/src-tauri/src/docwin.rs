//! Document windows (§12.3, F-2): one document per window, labelled `doc-<n>`, created hidden and shown
//! by `window_ready`. Opening a file focuses the window that already has it; otherwise the calling
//! window takes it if it holds an untouched untitled document; otherwise a new window opens. A file is
//! read and parsed on a worker thread while WebView2 starts (§7.6, review F13).

use crate::files::{recovery, watch};
use crate::session::{DocSession, Sessions, Slot};
use crate::state::AppState;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

static NEXT_LABEL: AtomicU32 = AtomicU32::new(1);

/// What a new session holds.
#[derive(Clone, Debug)]
pub enum Opening {
    Untitled,
    File { path: PathBuf, raw: bool },
    /// A recovery copy left by an earlier process (§8.5), by its id.
    Restore(String),
}

/// The WebView2 user-data folder (§2.1): `%LOCALAPPDATA%\MDEdit\WebView2`. An `e2e` build (never
/// shipped) takes another one from MDEDIT_WEBVIEW_DATA, so the tests never share the user's.
fn data_dir() -> Option<PathBuf> {
    // Milestone 10: the variable is not even read in the shipped build (its name was in the exe).
    if cfg!(feature = "e2e") {
        if let Some(dir) = std::env::var_os("MDEDIT_WEBVIEW_DATA") {
            return Some(PathBuf::from(dir));
        }
    }
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("MDEdit").join("WebView2"))
}

/// Tauri's default browser arguments. (The end-to-end tests' WebDriver adds its debugging port through
/// WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, which WebView2 applies as well.)
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Navigation stays on the app's own pages (§9.4). Tauri serves them on Windows from
/// `http://tauri.localhost` (`tauri::protocol::origin`; https only with `use_https_scheme`, which no
/// window sets). Scheme and host are both compared: `file://tauri.localhost/C:/x` names a file
/// (BUG-010). The Vite dev server, exactly as `devUrl` names it, only in a debug build.
/// Tauri does not ask about a URL its parser refuses, and lets it through.
fn may_navigate(url: &tauri::Url) -> bool {
    may_navigate_in(url, cfg!(debug_assertions))
}

fn may_navigate_in(url: &tauri::Url, debug: bool) -> bool {
    let plain = url.scheme() == "http" && url.username().is_empty() && url.password().is_none();
    // A port that is the scheme's own (80) is `None`.
    plain
        && match (url.host_str(), url.port()) {
            (Some("tauri.localhost"), None) => true,
            (Some("localhost"), Some(1420)) => debug,
            _ => false,
        }
}

/// The session for `what` (on a worker thread for files). A panic while loading (a defect in the
/// core) gives an untitled session that reports the error (review DI-7): the slot is filled, so the
/// window works and later commands and opens never wait for it.
pub fn load(app: &AppHandle, what: &Opening) -> DocSession {
    let state = app.state::<AppState>();
    guarded_load(state.ansi, what, || match what {
        Opening::Untitled => DocSession::untitled(state.ansi),
        Opening::File { path, raw } => DocSession::open(path, *raw, state.ansi, None),
        Opening::Restore(id) => restore(&state, id),
    })
}

/// `f`, or the session a panic in it leaves: an untitled document with the error the page shows.
fn guarded_load(ansi: &'static encoding_rs::Encoding, what: &Opening, f: impl FnOnce() -> DocSession) -> DocSession {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_or_else(|_| {
        let mut s = DocSession::untitled(ansi);
        let path = match what {
            Opening::File { path, .. } => path.to_string_lossy().to_string(),
            _ => String::new(),
        };
        s.open_error = Some(crate::error::CmdError::new("open-failed", serde_json::json!({"path": path, "detail": crate::strings::plain("error.loadFailed", &[])})));
        s
    })
}

/// A recovery copy, or the temporary file of an interrupted save (review F7), as it is applied.
pub struct Recovered {
    pub text: String,
    pub original: Option<PathBuf>,
    pub forced: Option<mdedit_core::EncodingSpec>,
    /// The hash of the file the copy was made on; `None` when unknown.
    pub saved_hash: Option<String>,
    /// The recovery folder to adopt, or the temporary file to remove once the text is safe.
    source: RecoveredFrom,
}

enum RecoveredFrom {
    Copy(String),
    Temporary(PathBuf),
}

/// Reads offer `id`: a recovery folder, or `tmp-…` for a temporary file found at start.
pub fn recovered(state: &AppState, id: &str) -> Option<Recovered> {
    if let Some((original, tmp)) = state.temporaries.lock().ok()?.get(id).cloned() {
        // Read again through one handle, as at the scan: recorded, unchanged, no reparse point, the
        // user's (review R2-4: the scan's answer is not trusted for what is read now).
        let bytes = mdedit_platform::journal::global()?.read_recorded(&tmp)?;
        let text = mdedit_core::decode(&bytes, state.ansi, None).text.to_string();
        // The file under the name may be half-written: always say so.
        return Some(Recovered { text, original: Some(original), forced: None, saved_hash: Some(String::new()), source: RecoveredFrom::Temporary(tmp) });
    }
    let (text, meta) = state.recovery_root.as_deref().and_then(|r| recovery::read(r, id))?;
    Some(Recovered {
        text,
        original: meta.get("originalPath").and_then(Value::as_str).map(PathBuf::from),
        forced: meta.get("forcedEncoding").and_then(Value::as_str).and_then(mdedit_core::EncodingSpec::for_save_as),
        saved_hash: meta.get("savedHash").and_then(Value::as_str).map(String::from),
        source: RecoveredFrom::Copy(id.to_string()),
    })
}

/// A recovered document (§8.5): bound to its original path (or untitled), with the original's
/// forced encoding; the recovered text comes back as an unsaved edit on top of the file as it is on
/// disk now, so nothing on disk changes until the user saves, and Ctrl+Z shows the disk version.
fn restore(state: &AppState, id: &str) -> DocSession {
    let Some(r) = recovered(state, id) else { return DocSession::untitled(state.ansi) };
    let mut s = match &r.original {
        Some(p) => DocSession::open(p, false, state.ansi, r.forced.clone()),
        None => DocSession::untitled(state.ansi),
    };
    apply_recovered(state, &mut s, r);
    s
}

/// Puts a recovered text into session `s` (a new one, or a clean window that has the file; review F4).
pub fn apply_recovered(state: &AppState, s: &mut DocSession, r: Recovered) {
    let now_hash = s.stamp.as_ref().map(|st| format!("{:x}", st.hash));
    s.restored_conflict = r.saved_hash != now_hash;
    s.ever_dirty = true;
    let Some(root) = state.recovery_root.as_deref() else {
        s.restore = Some(r.text);
        return;
    };
    match r.source {
        RecoveredFrom::Copy(id) => {
            if let Ok(copy) = recovery::RecoveryCopy::adopt(root, &id) {
                s.id = id;
                s.recovery = Some(copy);
            }
        }
        // The text goes into this session's recovery copy at once; only then is the temporary
        // file removed, so a crash in between loses nothing.
        RecoveredFrom::Temporary(tmp) => {
            let meta = serde_json::json!({"originalPath": s.path.as_ref().map(|p| p.to_string_lossy()), "updatedAt": recovery::now_ms()});
            if let Ok(copy) = recovery::RecoveryCopy::create(root, &s.id) {
                if copy.write(&r.text, &meta).is_ok() {
                    mdedit_platform::fs::remove_temporary(&tmp);
                }
                s.recovery = Some(copy);
            }
            s.last_checkpoint = Some(r.text.clone());
        }
    }
    s.restore = Some(r.text);
}

/// "Discard" for an offer: the recovery folder, or the temporary file.
pub fn discard(state: &AppState, id: &str) {
    if let Some((_, tmp)) = state.temporaries.lock().ok().and_then(|t| t.get(id).cloned()) {
        mdedit_platform::fs::remove_temporary(&tmp);
    } else if let Some(root) = state.recovery_root.as_deref() {
        recovery::discard(root, id);
    }
}

/// What happens once a session is loaded into window `label`: the watcher starts and the file goes
/// to the recent list.
pub fn loaded(app: &AppHandle, label: &str, s: &mut DocSession) {
    s.watcher = None;
    let Some(path) = s.path.clone() else { return };
    // Also a name that has no file yet: one that appears is reported (review F12).
    s.watcher = watch::start(app, label, &path);
    if s.stamp.is_some() {
        let state = app.state::<AppState>();
        if let Ok(mut settings) = state.settings.lock() {
            crate::recent::add(&mut settings, &path);
        }
        crate::shellint::recent_document(&path);
    }
}

fn initial_title(what: &Opening) -> String {
    let name = match what {
        Opening::File { path, .. } => path.file_name().map(|n| n.to_string_lossy().to_string()),
        _ => None,
    };
    format!("{} - MDEdit", name.unwrap_or_else(|| crate::strings::plain("app.untitled", &[])))
}

/// A new window for `what`. The session is loaded on a worker thread while the window is created.
pub fn open_window(app: &AppHandle, what: Opening) -> tauri::Result<String> {
    open_window_with(app, &what, None)
}

/// `open_window`, with the session already loaded when `ready` has it.
fn open_window_with(app: &AppHandle, what: &Opening, ready: Option<DocSession>) -> tauri::Result<String> {
    let label = format!("doc-{}", NEXT_LABEL.fetch_add(1, Ordering::Relaxed));
    front::asked(&label);
    let slot = Slot::loading();
    app.state::<Sessions>().insert(&label, slot.clone());
    {
        let (app, label, what) = (app.clone(), label.clone(), what.clone());
        std::thread::spawn(move || {
            slot.fill(ready.unwrap_or_else(|| load(&app, &what)));
            crate::timing::mark("loaded", &label);
            // The watcher and the recent list (a settings write) after the page can have the document.
            let _ = slot.with(|s| loaded(&app, &label, s));
        });
    }
    build(app, &label, &initial_title(what))?;
    crate::timing::mark("window-built", &label);
    Ok(label)
}

fn build(app: &AppHandle, label: &str, title: &str) -> tauri::Result<WebviewWindow> {
    // Theme and zoom are the application's (§11.6): a new window starts with them.
    let ui = app.state::<AppState>().settings.lock().map(|s| crate::commands::settings::ui_settings(&s)).unwrap_or_default();
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(title)
        .theme(crate::commands::settings::tauri_theme(ui["theme"].as_str().unwrap_or("system")))
        .inner_size(1000.0, 700.0)
        .visible(false)
        .additional_browser_args(BROWSER_ARGS)
        .on_navigation(may_navigate);
    if let Some(dir) = data_dir() {
        builder = builder.data_directory(dir);
    }
    let window = builder.build()?;
    // Size and position (UI-6), before it is shown.
    crate::placement::place_new(app, &window);
    if let Some(z) = ui["zoom"].as_f64().filter(|z| *z != 1.0) {
        let _ = window.set_zoom(z);
    }
    #[cfg(windows)]
    {
        let label = label.to_string();
        let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        let app = app.clone();
        window.with_webview(move |wv| {
            let controller = wv.controller();
            // DevTools stay for debug builds and for the end-to-end tests' WebDriver (§9.4).
            if let Err(e) = mdedit_platform::windows::apply_webview_settings(&controller, cfg!(debug_assertions) || cfg!(feature = "e2e")) {
                eprintln!("MDEdit: WebView2 settings not applied: {e}");
            }
            // The context menu: spelling suggestions, Cut / Copy / Paste and the page's own items (§11.3).
            let hooks = context_menu_hooks(&app, &label);
            if let Err(e) = mdedit_platform::windows::contextmenu::install(&label, &controller, &wv.environment(), hooks) {
                eprintln!("MDEdit: no context menu handler: {e}");
            }
            // F5, Ctrl+R and the other browser keys would reload the page (§9.4; review F1).
            if let Err(e) = mdedit_platform::windows::disable_browser_accelerator_keys(&controller) {
                eprintln!("MDEdit: browser accelerator keys stay on: {e}");
            }
            // A dead render process: reload; the page gets the last checkpoint back (§8.5).
            let l = label.clone();
            let give_up = Box::new(move || {
                std::thread::spawn(move || {
                    mdedit_platform::windows::dialogs::inform(owner, &crate::strings::plain("pageFailed.title", &[]), &crate::strings::plain("pageFailed.text", &[]))
                });
            });
            if let Err(e) = mdedit_platform::windows::reload_when_render_process_exits(&controller, Box::new(move || eprintln!("MDEdit: the page of {l} ended; reloading")), give_up) {
                eprintln!("MDEdit: no render-process handler: {e}");
            }
        })?;
    }
    Ok(window)
}

/// What the context-menu handler of window `label` needs from the application: a timer on the UI
/// thread, and the `command` event for a chosen item (§7.4).
#[cfg(windows)]
fn context_menu_hooks(app: &AppHandle, label: &str) -> mdedit_platform::windows::contextmenu::MenuHooks {
    use tauri::Emitter;
    let (a, b, l) = (app.clone(), app.clone(), label.to_string());
    mdedit_platform::windows::contextmenu::MenuHooks {
        schedule: std::sync::Arc::new(move |delay, f| {
            let a = a.clone();
            std::thread::spawn(move || {
                std::thread::sleep(delay);
                let _ = a.run_on_main_thread(f);
            });
        }),
        selected: std::sync::Arc::new(move |id| {
            let _ = b.emit_to(tauri::EventTarget::webview_window(&l), "command", serde_json::json!({"id": id}));
        }),
    }
}

/// The window whose document is `path`.
pub fn window_with(app: &AppHandle, path: &Path) -> Option<String> {
    let sessions = app.state::<Sessions>();
    sessions.labels().into_iter().find(|label| {
        sessions.find(label).and_then(|slot| slot.with(|s| s.path.as_deref().is_some_and(|p| watch::same_path(p, path))).ok()).unwrap_or(false)
    })
}

pub fn focus(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.unminimize();
        let _ = w.show();
        front::asked(label);
        let _ = front::shown(label);
        #[cfg(windows)]
        bring_to_front(&w);
        #[cfg(not(windows))]
        let _ = w.set_focus();
    }
}

/// Which window comes to the front when several open close together (BUG-004): each window comes
/// to the front when its page is ready, unless a window asked for after it is already shown in
/// front, which then stays there. A new window is asked for when it is created and comes to the
/// front only a second or so later; a window that has its file and is focused again is asked for
/// and shown at once. A newer window that closes, fails or never gets ready before the older one
/// is ready does not hold the older one back (review of M12).
pub mod front {
    use std::sync::Mutex;

    struct Turns {
        last: u64,
        /// The turn each window got when it was asked for, until it is shown.
        asked: Vec<(String, u64)>,
        /// The window shown last by its turn (the newest asked for that is shown), with its turn.
        shown: Option<(String, u64)>,
    }

    static TURNS: Mutex<Turns> = Mutex::new(Turns { last: 0, asked: Vec::new(), shown: None });

    /// Window `label` is asked for now (created, or focused because it has the file).
    pub fn asked(label: &str) {
        if let Ok(mut t) = TURNS.lock() {
            t.last += 1;
            let turn = t.last;
            t.asked.retain(|(l, _)| l != label);
            t.asked.push((label.to_string(), turn));
        }
    }

    /// Window `label` is shown now: `Ok(())` it comes to the front; `Err(newer)` a window asked for
    /// after it is already shown, and `newer` is put back in front of it.
    pub fn shown(label: &str) -> Result<(), String> {
        let Ok(mut t) = TURNS.lock() else { return Ok(()) };
        let Some(at) = t.asked.iter().position(|(l, _)| l == label) else { return Ok(()) };
        let turn = t.asked.remove(at).1;
        match &t.shown {
            Some((newer, n)) if *n > turn && newer != label => Err(newer.clone()),
            _ => {
                t.shown = Some((label.to_string(), turn));
                Ok(())
            }
        }
    }

    /// Window `label` closed (shown or not).
    pub fn forget(label: &str) {
        if let Ok(mut t) = TURNS.lock() {
            t.asked.retain(|(l, _)| l != label);
            if t.shown.as_ref().is_some_and(|(l, _)| l == label) {
                t.shown = None;
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// The turns are one for the process: the tests take them one at a time.
        static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

        #[test]
        fn a_window_ready_later_does_not_cover_a_newer_one() {
            let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
            let _ = TURNS.lock().map(|mut t| t.shown = None);
            // a is created, b is handed over while a starts; b is ready first, then a.
            asked("t-a");
            asked("t-b");
            assert_eq!(shown("t-b"), Ok(()));
            assert_eq!(shown("t-a"), Err("t-b".to_string()));
            // c is ready before the newer d: c comes forward, then d.
            asked("t-c");
            asked("t-d");
            assert_eq!(shown("t-c"), Ok(()));
            assert_eq!(shown("t-d"), Ok(()));
            // A window shown that was never asked for (a page reloaded) changes nothing.
            assert_eq!(shown("t-z"), Ok(()));
            for l in ["t-a", "t-b", "t-c", "t-d"] {
                forget(l);
            }
        }

        /// Review of M12: a newer window that goes away, or never gets ready, does not hold an older
        /// one back.
        #[test]
        fn a_newer_window_that_goes_away_does_not_hold_an_older_one_back() {
            let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
            let _ = TURNS.lock().map(|mut t| t.shown = None);
            // f closes before it is shown; e comes forward when ready.
            asked("u-e");
            asked("u-f");
            forget("u-f");
            assert_eq!(shown("u-e"), Ok(()));
            // h never gets ready: g still comes forward.
            asked("u-g");
            asked("u-h");
            assert_eq!(shown("u-g"), Ok(()));
            // k is shown in front of j, then closes: j, ready after that, comes forward.
            asked("u-j");
            asked("u-k");
            assert_eq!(shown("u-k"), Ok(()));
            forget("u-k");
            assert_eq!(shown("u-j"), Ok(()));
            for l in ["u-e", "u-g", "u-h", "u-j"] {
                forget(l);
            }
        }
    }
}

/// A new window's page is ready and the window shown (`window_ready`): it comes to the front, unless
/// a window asked for after it is already in front (`front`), which is put back in front of it.
#[cfg(windows)]
pub fn bring_new_to_front(app: &AppHandle, w: &WebviewWindow) {
    match front::shown(w.label()) {
        Ok(()) => bring_to_front(w),
        Err(newer) => {
            crate::timing::mark("front-later", w.label());
            if let Some(n) = app.get_webview_window(&newer) {
                bring_to_front(&n);
            }
        }
    }
}

/// Puts window `w` in front with the keyboard focus, on the main thread (after the show and restore
/// queued before it); `mdedit_platform::windows::bring_to_front` says how (BUG-004). The result goes
/// to the start-up timing of an `e2e` build.
#[cfg(windows)]
pub fn bring_to_front(w: &WebviewWindow) {
    let Ok(hwnd) = w.hwnd() else { return };
    let (hwnd, label) = (hwnd.0 as isize, w.label().to_string());
    let _ = w.run_on_main_thread(move || {
        let how = mdedit_platform::windows::bring_to_front(hwnd);
        crate::timing::mark(&format!("front-{how}"), &label);
    });
}

/// Where an opened file went (§7.3 `doc_open`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    /// Into the calling window (it held an untouched untitled document): its page reloads.
    This,
    New,
    FocusedExisting,
}

impl Target {
    pub fn name(self) -> &'static str {
        match self {
            Target::This => "this",
            Target::New => "new",
            Target::FocusedExisting => "focused-existing",
        }
    }
}

/// Opens `what` by the rule of §12.3 from window `caller` (none for the command line).
pub fn open(app: &AppHandle, caller: Option<&str>, what: Opening) -> tauri::Result<Target> {
    if let Opening::File { path, .. } = &what {
        if let Some(label) = window_with(app, path) {
            focus(app, &label);
            return Ok(Target::FocusedExisting);
        }
    }
    if let Some(caller) = caller {
        let slot = app.state::<Sessions>().find(caller);
        if let Some(slot) = slot.filter(|s| s.with(|s| s.untouched()).unwrap_or(false)) {
            let s = load(app, &what);
            let title = s.title();
            // The lock was free while the file was read: the window takes it only if it is still
            // untouched now (review DI-4); text typed meanwhile stays, and the file opens in a new window.
            match slot.fill_if(s, DocSession::untouched) {
                Ok(_) => {
                    let _ = slot.with(|s| loaded(app, caller, s));
                    if let Some(w) = app.get_webview_window(caller) {
                        let _ = w.set_title(&title);
                    }
                    return Ok(Target::This);
                }
                Err(s) => {
                    open_window_with(app, &what, Some(s))?;
                    return Ok(Target::New);
                }
            }
        }
    }
    open_window(app, what)?;
    Ok(Target::New)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// BUG-010 (NF-3): only the app's own origin, and the dev server only in a development build.
    #[test]
    fn navigation_stays_on_the_apps_own_origin() {
        let may = |s: &str, dev: bool| may_navigate_in(&s.parse().unwrap_or_else(|e| panic!("{s}: {e}")), dev);
        for own in ["http://tauri.localhost", "http://tauri.localhost/", "http://tauri.localhost/index.html", "http://tauri.localhost/index.html?x=1#note", "http://tauri.localhost:80/", "HTTP://TAURI.LOCALHOST/index.html"] {
            assert!(may(own, false) && may(own, true), "{own}");
        }
        let foreign = [
            // The item's: a file on this PC, and through the host name a share.
            "file://tauri.localhost/x.html",
            "file://tauri.localhost/C:/x.html",
            "file:///C:/x.html",
            "file://localhost/C:/x.html",
            // Another scheme with the app's host name.
            "https://tauri.localhost/",
            "ftp://tauri.localhost/x",
            "ws://tauri.localhost/",
            "foo://tauri.localhost/x",
            "tauri://localhost/",
            "tauri://example.com/x",
            "ms-settings://tauri.localhost/x",
            // Ports and user information.
            "http://tauri.localhost:8080/",
            "http://tauri.localhost:443/",
            "http://user@tauri.localhost/",
            "http://user:word@tauri.localhost/",
            "http://:word@tauri.localhost/",
            "http://tauri.localhost@example.com/",
            // Other hosts.
            "http://tauri.localhost.example.com/",
            "http://tauri.localhost./",
            "http://x.tauri.localhost/",
            "http://example.com/tauri.localhost",
            "http://ipc.localhost/",
            "http://127.0.0.1/",
            // No host.
            "about:blank",
            "data:text/html,x",
            "javascript:alert(1)",
            "blob:http://tauri.localhost/0",
            // The dev server's host with another scheme, port or user.
            "http://localhost/",
            "http://localhost:1421/",
            "https://localhost:1420/",
            "ftp://localhost:1420/",
            "http://user@localhost:1420/",
            "http://127.0.0.1:1420/",
        ];
        let let_through: Vec<_> = foreign.iter().flat_map(|u| [(u, false), (u, true)]).filter(|(u, dev)| may(u, *dev)).collect();
        assert!(let_through.is_empty(), "{let_through:?}");
        assert!(may("http://localhost:1420/", true) && may("http://localhost:1420/index.html", true));
        assert!(!may("http://localhost:1420/", false));
    }

    /// DI-7: a panic while loading fills the slot with a session that reports the error, so the
    /// window and later commands do not wait for ever.
    #[test]
    fn a_panic_while_loading_gives_a_session_with_the_error() {
        let slot = Slot::loading();
        let what = Opening::File { path: PathBuf::from("C:/x/a.md"), raw: false };
        let s2 = slot.clone();
        let w2 = what.clone();
        let loader = std::thread::spawn(move || {
            s2.fill(guarded_load(encoding_rs::WINDOWS_1252, &w2, || panic!("a defect in the core")));
        });
        let waiter = { let s3 = slot.clone(); std::thread::spawn(move || s3.with(|s| s.open_error.as_ref().map(|e| e.code))) };
        loader.join().expect("the loader thread does not die");
        assert_eq!(waiter.join().unwrap().unwrap(), Some("open-failed"));
        assert!(slot.with(|s| s.path.is_none() && !s.untouched()).unwrap(), "the window does not take the next file either");
        // a load that works is passed through
        let s = guarded_load(encoding_rs::WINDOWS_1252, &what, || DocSession::untitled(encoding_rs::WINDOWS_1252));
        assert!(s.open_error.is_none());
    }
}
