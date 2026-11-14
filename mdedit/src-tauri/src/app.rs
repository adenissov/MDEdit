//! Application set-up (§7.6): command line, the document session, the window.

use crate::commands::doc;
use crate::session::{DocSession, Sessions};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// The command line of W-3: `<exe> [--raw] [<file>]`. The full form (several windows, the
/// single-instance forwarding) is milestone 5.
struct Args {
    file: Option<PathBuf>,
    raw: bool,
}

fn args() -> Args {
    let mut out = Args { file: None, raw: false };
    #[allow(unused_mut)]
    let mut all: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    // The end-to-end tests' WebDriver starts the app itself and cannot pass it a command line; an `e2e`
    // build (never shipped) takes one from MDEDIT_E2E_ARGS, arguments separated by `|`.
    #[cfg(feature = "e2e")]
    if let Some(extra) = std::env::var_os("MDEDIT_E2E_ARGS") {
        all.extend(extra.to_string_lossy().split('|').filter(|a| !a.is_empty()).map(std::ffi::OsString::from));
    }
    for a in all {
        if a == "--raw" {
            out.raw = true;
        } else if out.file.is_none() && !a.to_string_lossy().starts_with("--") {
            out.file = Some(PathBuf::from(a));
        }
    }
    out
}

/// The WebView2 user-data folder (§2.1): `%LOCALAPPDATA%\MDEdit\WebView2`. An `e2e` build (never
/// shipped) takes another one from MDEDIT_WEBVIEW_DATA, so the tests never share the user's.
fn data_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("MDEDIT_WEBVIEW_DATA").filter(|_| cfg!(feature = "e2e")) {
        return Some(PathBuf::from(dir));
    }
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("MDEdit").join("WebView2"))
}

/// Tauri's default browser arguments. (The end-to-end tests' WebDriver adds its debugging port through
/// WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, which WebView2 applies as well.)
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Navigation stays inside the app's own pages (§9.4); the Vite dev server only in a debug build.
fn may_navigate(url: &tauri::Url) -> bool {
    url.host_str() == Some("tauri.localhost") || url.scheme() == "tauri" || (cfg!(debug_assertions) && url.host_str() == Some("localhost"))
}

pub fn run() {
    let args = args();
    tauri::Builder::default()
        .manage(Sessions::default())
        .invoke_handler(tauri::generate_handler![
            doc::session_init,
            doc::doc_payload,
            doc::doc_to_text,
            doc::text_to_doc,
            doc::doc_save,
            doc::session_set_dirty,
            doc::window_ready,
        ])
        .setup(move |app| {
            // The file is read and parsed before the window exists (§7.6 does it on a worker thread
            // while WebView2 starts; milestone 5).
            let session = DocSession::open(args.file.clone(), args.raw, encoding_rs::WINDOWS_1252);
            let title = session.title();
            let label = "doc-1".to_string();
            app.state::<Sessions>().map.lock().expect("fresh lock").insert(label.clone(), Arc::new(Mutex::new(session)));
            let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
                .title(title)
                .inner_size(1000.0, 700.0)
                .visible(false)
                .additional_browser_args(BROWSER_ARGS)
                .on_navigation(may_navigate);
            if let Some(dir) = data_dir() {
                builder = builder.data_directory(dir);
            }
            let window = builder.build()?;
            // F5, Ctrl+R and the other browser keys would reload the page and drop the document
            // (§9.4; review F1).
            #[cfg(windows)]
            window.with_webview(|wv| {
                if let Err(e) = mdedit_platform::windows::disable_browser_accelerator_keys(&wv.controller()) {
                    eprintln!("MDEdit: browser accelerator keys stay on: {e}");
                }
            })?;
            // The end-to-end tests read the window title (never in the shipped executable).
            #[cfg(feature = "e2e")]
            app.add_capability(r#"{"identifier": "e2e", "windows": ["doc-*"], "permissions": ["core:window:allow-title"]}"#)?;
            #[cfg(not(windows))]
            let _ = window;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running MDEdit");
}
