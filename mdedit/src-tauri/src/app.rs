//! Application set-up (§7.6, §12.3): single instance, command line, windows, the close sequence.

use crate::commands::{doc, export, files, images, settings as settings_cmd, shell};
use crate::docwin::{self, Opening};
use crate::files::{recovery, watch};
use crate::session::Sessions;
use crate::settings::{self, Settings};
use crate::state::AppState;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use tauri::{AppHandle, DragDropEvent, Emitter, EventTarget, Manager, Window, WindowEvent};

/// The command line of W-3: `<exe> [--raw] [<file> …]`. Every file gets a window; none gives an
/// untitled document. Relative paths are taken from `cwd` (a later launch forwards its own).
#[derive(Debug, Default, PartialEq)]
pub struct Args {
    pub files: Vec<PathBuf>,
    pub raw: bool,
}

pub fn parse_args(args: impl IntoIterator<Item = OsString>, cwd: Option<&Path>) -> Args {
    let mut out = Args::default();
    for a in args {
        let s = a.to_string_lossy();
        if s == "--raw" {
            out.raw = true;
        } else if !s.starts_with("--") && !s.is_empty() {
            let p = PathBuf::from(&a);
            out.files.push(match cwd {
                Some(cwd) if p.is_relative() => cwd.join(p),
                _ => p,
            });
        }
    }
    out
}

fn own_args() -> Args {
    #[allow(unused_mut)]
    let mut all: Vec<OsString> = std::env::args_os().skip(1).collect();
    // The end-to-end tests' WebDriver starts the app itself and cannot pass it a command line; an `e2e`
    // build (never shipped) takes one from MDEDIT_E2E_ARGS, arguments separated by `|`.
    #[cfg(feature = "e2e")]
    if let Some(extra) = std::env::var_os("MDEDIT_E2E_ARGS") {
        all.extend(extra.to_string_lossy().split('|').filter(|a| !a.is_empty()).map(OsString::from));
    }
    parse_args(all, None)
}

/// Opens the windows a command line asks for.
fn open_args(app: &AppHandle, args: Args) {
    if args.files.is_empty() {
        if let Err(e) = docwin::open_window(app, Opening::Untitled) {
            eprintln!("MDEdit: no window: {e}");
        }
    }
    for path in args.files {
        if let Err(e) = docwin::open(app, None, Opening::File { path, raw: args.raw }) {
            eprintln!("MDEdit: no window: {e}");
        }
    }
}

pub fn is_document(path: &Path) -> bool {
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    path.is_file() && matches!(ext.as_str(), "md" | "markdown" | "txt")
}

/// The close sequence (§7.6, F-7): Rust intercepts the close and asks the webview, which answers with
/// a save prompt or `session_close`. If the webview does not answer within 3 s, a native dialog says
/// the window is not responding and offers to close it; the recovery copy stays.
fn close_requested(window: &Window, api: &tauri::CloseRequestApi) {
    let label = window.label().to_string();
    let app = window.app_handle().clone();
    let Some(slot) = app.state::<Sessions>().find(&label) else { return };
    // A page that failed to start (or has not started yet) cannot answer: a window whose document
    // never changed closes as any window does (review CF7). One whose document is or was dirty
    // (also a page reloaded after a renderer crash) takes the usual path: 3 s for an answer, then
    // the native dialog (review R2-3); its recovery copy stays either way.
    if !slot.page_listens.load(Ordering::SeqCst) && !slot.changed() {
        return;
    }
    api.prevent_close();
    slot.close_answered.store(false, Ordering::SeqCst);
    let _ = app.emit_to(EventTarget::webview_window(&label), "close-requested", ());
    #[cfg(windows)]
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        if slot.close_answered.load(Ordering::SeqCst) || app.state::<Sessions>().find(&label).is_none() {
            return;
        }
        #[cfg(windows)]
        let close = mdedit_platform::windows::dialogs::confirm(owner, &crate::strings::plain("notResponding.title", &[]), &crate::strings::plain("notResponding.text", &[]));
        #[cfg(not(windows))]
        let close = true;
        if close && !slot.close_answered.load(Ordering::SeqCst) {
            if let Some(w) = app.get_webview_window(&label) {
                let _ = w.destroy();
            }
        }
    });
}

fn on_window_event(window: &Window, event: &WindowEvent) {
    if !window.label().starts_with("doc-") {
        return;
    }
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            // The last window closed gives the next one its place (UI-6).
            crate::placement::record(window, true);
            close_requested(window, api)
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => crate::placement::record(window, false),
        // Notifications from network drives are unreliable: look again whenever the window gains
        // the focus (§8.4).
        WindowEvent::Focused(true) => {
            let (app, label) = (window.app_handle().clone(), window.label().to_string());
            std::thread::spawn(move || watch::check(&app, &label, None, false));
        }
        WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }) => dropped(window.app_handle(), window.label(), paths.clone(), position.x, position.y),
        // The session goes with its window. A copy left by a forced close stays for the next start.
        WindowEvent::Destroyed => {
            let app = window.app_handle();
            docwin::front::forget(window.label());
            #[cfg(windows)]
            {
                let label = window.label().to_string();
                let _ = window.run_on_main_thread(move || mdedit_platform::windows::contextmenu::forget(&label));
            }
            if let Some(slot) = app.state::<Sessions>().remove(window.label()) {
                // Offers its page never acknowledged go to the next window (review CF7).
                crate::state::give_back_offers(&app.state::<AppState>().offers, slot.settle_offers(false));
                // Off the main thread: a command may still hold the session.
                std::thread::spawn(move || {
                    if let Some(s) = slot.take() {
                        crate::images::remote_cache().forget(&s.id);
                    }
                });
            }
        }
        _ => {}
    }
}

/// Files dropped on the window (§9.2, W-4): Markdown and text files open by the rule of §12.3;
/// image files go to the page, which asks whether to link or copy them and inserts them where they
/// were dropped. All of it on a thread of its own (review CF5): the window event arrives on the main
/// thread, and a file check on a slow share or a session that is locked or loading must not stop
/// every window.
pub fn dropped(app: &AppHandle, label: &str, paths: Vec<PathBuf>, x: f64, y: f64) {
    let (app, label) = (app.clone(), label.to_string());
    std::thread::spawn(move || {
        let images: Vec<PathBuf> = paths.iter().filter(|p| !is_document(p) && crate::images::has_image_extension(p) && p.is_file()).cloned().collect();
        let documents: Vec<PathBuf> = paths.into_iter().filter(|p| is_document(p)).collect();
        crate::commands::images::images_dropped(&app, &label, images, x, y);
        for path in documents {
            if let Ok(docwin::Target::This) = docwin::open(&app, Some(&label), Opening::File { path, raw: false }) {
                let _ = app.emit_to(EventTarget::webview_window(&label), "reload-page", ());
            }
        }
    });
}

/// MDEdit's commands (§7.3). The end-to-end build adds its dialog answers; the shipped build does
/// not contain that command at all (review F6).
macro_rules! commands {
    ($($extra:path),*) => {
        tauri::generate_handler![
            doc::session_init,
            doc::doc_payload,
            doc::doc_restore,
            doc::doc_to_text,
            doc::text_to_doc,
            doc::session_set_dirty,
            doc::session_set_view,
            doc::window_ready,
            files::doc_save,
            files::doc_save_dialog,
            files::doc_open,
            files::doc_new,
            files::doc_reload,
            files::doc_reopen,
            files::doc_convert_utf8,
            files::doc_follow,
            files::recovery_checkpoint,
            files::recovery_discard,
            files::recovery_resolve,
            shell::close_ack,
            shell::session_close,
            shell::app_exit,
            shell::recent_list,
            shell::recent_clear,
            shell::clipboard_read,
            shell::open_external,
            shell::context_menu_spec,
            settings_cmd::settings_set,
            doc::parse_fragment,
            shell::clipboard_write,
            images::image_pick,
            images::image_import,
            images::image_import_pasted,
            images::image_save_pasted,
            images::image_paste_clipboard,
            images::images_allow_remote,
            images::link_open_file,
            export::export_dialog,
            export::export_prepare,
            export::export_finish,
            export::print_run,
            crate::shellint::registration_status,
            crate::shellint::registration_register,
            crate::shellint::registration_unregister,
            crate::shellint::default_apps_open
            $(, $extra)*
        ]
    };
}

type Handler = Box<dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync>;

fn handlers() -> Handler {
    #[cfg(feature = "e2e")]
    return Box::new(commands!(shell::e2e_dialog_answer, shell::e2e_context_menu, shell::e2e_clipboard, images::e2e_drop));
    #[cfg(not(feature = "e2e"))]
    Box::new(commands!())
}

pub fn run() {
    crate::timing::mark("main", "");
    #[cfg(feature = "e2e")]
    crate::shellint::e2e_environment_file();
    // The AppUserModelID before any window; without the WebView2 runtime, a message and the end (§12.5).
    if !crate::shellint::start() {
        std::process::exit(1);
    }
    // The registration status on its own thread: the registered path may be on a slow share (review F3).
    crate::shellint::start_status_check();
    let args = own_args();
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // End-to-end builds (never shipped): each test run is its own single instance, apart from the
    // user's MDEdit and from other runs.
    #[cfg(feature = "e2e")]
    if let Ok(id) = std::env::var("MDEDIT_INSTANCE") {
        context.config_mut().identifier = format!("app.mdedit.e2e-{id}");
    }
    #[cfg(windows)]
    let ansi = mdedit_platform::windows::system_ansi_encoding();
    #[cfg(not(windows))]
    let ansi = encoding_rs::WINDOWS_1252;
    let recovery_root = recovery::root();
    // Document saves record their temporaries beside the recovery copies (review R2-4); an `e2e`
    // build's local data folder is the test's own (MDEDIT_LOCAL_DATA).
    if let Some(dir) = recovery::local_data_dir() {
        mdedit_platform::journal::set_global(mdedit_platform::journal::Journal::new(dir.join("saves")));
    }
    let state = AppState {
        settings: Mutex::new({
            let (path, refused) = settings::locate();
            let mut s = Settings::load(path);
            s.portable_refused = refused;
            s
        }),
        ansi,
        recovery_root: recovery_root.clone(),
        offers: Mutex::new(None),
        offered: Mutex::new(Default::default()),
        temporaries: Mutex::new(Default::default()),
        interrupted: Mutex::new(None),
        #[cfg(feature = "e2e")]
        dialog_answers: Mutex::new(Default::default()),
        #[cfg(feature = "e2e")]
        fake_clipboard: Mutex::new((std::env::var("MDEDIT_E2E_FAKE_CLIPBOARD").as_deref() == Ok("1")).then(|| serde_json::json!({}))),
    };
    let app = tauri::Builder::default()
        // First, as its documentation requires: a later launch hands its command line over and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let args = parse_args(argv.into_iter().skip(1).map(OsString::from), Some(Path::new(&cwd)));
            let app = app.clone();
            tauri::async_runtime::spawn(async move { open_args(&app, args) });
        }))
        .manage(Sessions::default())
        .manage(state)
        .invoke_handler(handlers())
        // Images of the document (§9.1): `http://mdimg.localhost/…` on Windows. Answered off the main
        // thread; a remote image may take up to 10 s.
        .register_asynchronous_uri_scheme_protocol("mdimg", |ctx, request, responder| {
            let (app, label) = (ctx.app_handle().clone(), ctx.webview_label().to_string());
            let remote = request.uri().path() == "/remote";
            crate::protocol::submit(remote, move || responder.respond(crate::protocol::handle(&app, &label, &request)));
        })
        .setup(move |app| {
            crate::timing::mark("setup", "");
            // Copies of documents a crashed process left behind; the first window offers them.
            if let Some(root) = &recovery_root {
                let offers = recovery::scan(root);
                let state = app.state::<AppState>();
                *state.offered.lock().expect("fresh lock") = offers.iter().filter_map(|o| o["id"].as_str().map(String::from)).collect();
                *state.offers.lock().expect("fresh lock") = Some(offers);
                // Interrupted saves of recent files (review F7): their temporary files hold a
                // complete version the user saved. Looked for on a thread of its own (whole-codebase
                // review DI-1: a folder on an unreachable share stalled the start before any window);
                // the first window waits for the answer a short while (`session_init`).
                let recent = state.settings.lock().map(|s| crate::recent::startup_list(&s)).unwrap_or_default();
                let (tx, rx) = std::sync::mpsc::sync_channel(1);
                *state.interrupted.lock().expect("fresh lock") = Some(rx);
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let found = interrupted_saves(&recent, mdedit_platform::journal::global());
                    let state = handle.state::<AppState>();
                    let mut offers = Vec::new();
                    if let (Ok(mut temporaries), Ok(mut offered)) = (state.temporaries.lock(), state.offered.lock()) {
                        for (file, tmp) in found {
                            let id = format!("tmp-{}", temporaries.len() + 1);
                            let meta = std::fs::metadata(&tmp).ok();
                            let updated = meta.and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
                            offers.push(serde_json::json!({"id": id, "path": file.to_string_lossy(), "updatedAt": updated, "kind": "interrupted"}));
                            offered.insert(id.clone());
                            temporaries.insert(id, (file, tmp));
                        }
                    }
                    let _ = tx.send(offers);
                });
            }
            // The end-to-end tests read window titles, list windows and read and set their places (UI-6;
            // never in the shipped executable).
            #[cfg(feature = "e2e")]
            app.add_capability(r#"{"identifier": "e2e", "windows": ["doc-*"], "permissions": ["core:window:allow-title", "core:window:allow-get-all-windows", "core:window:allow-outer-position", "core:window:allow-outer-size", "core:window:allow-inner-size", "core:window:allow-is-maximized", "core:window:allow-is-minimized", "core:window:allow-set-position", "core:window:allow-set-size", "core:window:allow-maximize", "core:window:allow-unmaximize", "core:window:allow-minimize", "core:window:allow-scale-factor"]}"#)?;
            open_args(app.handle(), args);
            Ok(())
        })
        .on_window_event(on_window_event)
        .build(context)
        .expect("error while building MDEdit");
    app.run(|_, _| {});
}

/// Whether `file` is a plain local-drive path (`C:\…`, not `\\?\C:\…`, on a drive that is not a
/// network drive), decided from its text and the drive type alone (review R2-2).
pub fn plain_local_file(file: &Path) -> bool {
    #[cfg(windows)]
    return mdedit_platform::windows::links::plain_local_drive(file);
    #[cfg(not(windows))]
    return file.is_absolute() && !file.to_string_lossy().starts_with("//");
}

/// Whether the start-up scan may look into a recent file's folder: a plain local-drive path (an
/// allowlist, review R2-2) whose folder does not lead to another computer through a link (VA-5).
/// Decided without contacting the network.
fn scannable(file: &Path) -> bool {
    #[cfg(windows)]
    return mdedit_platform::windows::links::stays_here(file);
    #[cfg(not(windows))]
    return plain_local_file(file) && file.parent().is_some();
}

/// Whether a save record is still needed at start: its temporary may be looked at (`here`, the
/// scan's own rule) and still exists. `exists` follows links, so it is asked only once `here` holds
/// (review R3-2: a recorded path under a link to a share made start-up contact it).
fn record_alive(tmp: &Path, here: &dyn Fn(&Path) -> bool) -> bool {
    here(tmp) && tmp.exists()
}

/// The temporary files of interrupted saves of the recent files (review F7), as (file, temporary):
/// only plain local-drive paths are looked at, never anything on or through the network (DI-1,
/// VA-3, R2-2); each folder is listed once; only exact temporary names of each file (DI-2) that this
/// computer recorded, unchanged since, not a reparse point and owned by the user (VA-4, R2-4: read
/// through one handle, `Journal::read_recorded`). Without a journal nothing is offered. Stale records
/// are pruned first.
pub fn interrupted_saves(recent: &[String], journal: Option<&mdedit_platform::journal::Journal>) -> Vec<(PathBuf, PathBuf)> {
    let Some(journal) = journal else { return Vec::new() };
    journal.prune(std::time::SystemTime::now(), &|tmp| record_alive(tmp, &scannable));
    let targets: Vec<PathBuf> = recent.iter().map(PathBuf::from).filter(|p| scannable(p)).collect();
    mdedit_platform::fs::leftover_temporaries_of(&targets, |p| journal.read_recorded(p).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// DI-1, DI-2, VA-3, VA-4: recent files on network paths are never looked at; local folders are
    /// listed once; only each file's own temporaries are found.
    #[test]
    fn interrupted_saves_skip_network_paths_and_match_exactly() {
        let d = std::env::temp_dir().join(format!("mdedit-interrupted-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("README.md"), b"x").unwrap();
        let tmp = d.join(".README.md.7-0.mdedit-tmp");
        std::fs::write(&tmp, b"saved text").unwrap();
        // This computer wrote it (R2-4): recorded in a journal in a temporary folder.
        let journal = mdedit_platform::journal::Journal::new(d.join("saves"));
        journal.record(&tmp, b"saved text").unwrap();
        // A file of a temporary's name that this computer never wrote (a synced or extracted folder
        // writes it under the user's own account): not offered.
        std::fs::write(d.join(".README.md.8-0.mdedit-tmp"), b"planted text").unwrap();
        let s = |p: PathBuf| p.to_string_lossy().to_string();
        // 192.0.2.1 is a documentation address: a lookup there would hang for seconds.
        let mut recent = vec![s(d.join("README")), s(d.join("README.md")), "\\\\192.0.2.1\\share\\a.md".to_string(), "//192.0.2.1/share/b.md".to_string(), "\\\\?\\UNC\\192.0.2.1\\share\\c.md".to_string(), "relative.md".to_string()];
        // R2-2: the forms that used to pass as local, in other letter cases; and a verbatim local
        // path, which is not a plain drive path either (skipped too).
        for f in ["//?/unc/192.0.2.1/share/d.md", "//./UNC/192.0.2.1/share/e.md", "//?/GLOBALROOT/Device/Mup/192.0.2.1/share/f.md", "/Device/Mup/192.0.2.1/share/g.md", "/??/UNC/192.0.2.1/share/h.md"] {
            recent.push(f.replace('/', "\\"));
        }
        recent.push(format!("\\\\?\\{}", s(d.join("README.md"))));
        let t0 = std::time::Instant::now();
        let found = interrupted_saves(&recent, Some(&journal));
        assert!(t0.elapsed() < std::time::Duration::from_secs(2), "no network contact: {:?}", t0.elapsed());
        assert_eq!(found, vec![(d.join("README.md"), tmp)]);
        assert!(interrupted_saves(&recent, None).is_empty(), "without a journal nothing is offered");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// R3-2: pruning asks whether a recorded temporary exists only when the scan's own rule allows
    /// looking at it; a path under a link to a share (fake resolver) is dropped without being
    /// touched.
    #[cfg(windows)]
    #[test]
    fn pruning_never_touches_a_temporary_under_a_link_to_a_share() {
        use mdedit_platform::windows::links::stays_here_with;
        let read = |q: &Path| -> Option<PathBuf> { q.to_string_lossy().eq_ignore_ascii_case("C:\\docs\\nas").then(|| PathBuf::from("\\\\192.0.2.1\\share")) };
        let here = |p: &Path| stays_here_with(p, &read, &|_| false);
        let t0 = std::time::Instant::now();
        assert!(!record_alive(Path::new("C:\\docs\\nas\\.a.md.1-0.mdedit-tmp"), &here));
        assert!(!record_alive(Path::new("\\\\?\\unc\\192.0.2.1\\share\\.a.md.1-0.mdedit-tmp"), &here));
        assert!(t0.elapsed() < std::time::Duration::from_secs(1));
        // A real local temporary is kept while it exists.
        let d = std::env::temp_dir().join(format!("mdedit-prune-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let tmp = d.join(".a.md.1-0.mdedit-tmp");
        std::fs::write(&tmp, b"x").unwrap();
        assert!(record_alive(&tmp, &scannable));
        std::fs::remove_file(&tmp).unwrap();
        assert!(!record_alive(&tmp, &scannable));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_command_line() {
        let a = parse_args(["--raw", "a.md", "C:\\x\\b.txt"].map(OsString::from), Some(Path::new("D:\\work")));
        assert_eq!(a, Args { files: vec![PathBuf::from("D:\\work\\a.md"), PathBuf::from("C:\\x\\b.txt")], raw: true });
        assert_eq!(parse_args(Vec::<OsString>::new(), None), Args::default());
    }
}
