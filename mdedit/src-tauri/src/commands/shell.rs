//! Window and application commands (§7.3, §7.6): the close sequence, Exit, recent files, and the
//! end-to-end tests' dialog answers.

use crate::error::{CmdError, CmdResult};
use crate::session::Sessions;
use crate::state::AppState;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, WebviewWindow};

/// The webview got `close-requested` and is answering (a save prompt may follow): Rust's 3-second
/// "not responding" fallback stands down (§7.6).
#[tauri::command]
pub fn close_ack(window: WebviewWindow) -> CmdResult<()> {
    window.state::<Sessions>().get(window.label())?.close_answered.store(true, Ordering::SeqCst);
    Ok(())
}

/// Closes the window (§7.3 `session_close`): the document was saved, is clean, or the user chose
/// "Don't Save". The recovery copy goes with it (a normal close, §8.5).
#[tauri::command]
pub async fn session_close(window: WebviewWindow) -> CmdResult<()> {
    let label = window.label().to_string();
    if let Some(slot) = window.state::<Sessions>().remove(&label) {
        slot.close_answered.store(true, Ordering::SeqCst);
        let session = tauri::async_runtime::spawn_blocking(move || slot.take()).await.map_err(CmdError::internal)?;
        if let Some(copy) = session.and_then(|s| s.recovery) {
            copy.delete();
        }
    }
    window.destroy()?;
    Ok(())
}

/// File > Exit (§7.6): every window is asked to close, each with its own save prompt.
#[tauri::command]
pub fn app_exit(app: AppHandle) -> CmdResult<()> {
    for label in app.state::<Sessions>().labels() {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.close();
        }
    }
    Ok(())
}

/// File > Open Recent (§8.6): `{items: [{path, name}]}`, newest first.
#[tauri::command]
pub fn recent_list(app: AppHandle) -> CmdResult<Value> {
    let state = app.state::<AppState>();
    let settings = state.settings.lock().map_err(|_| CmdError::internal("settings poisoned"))?;
    let items: Vec<Value> = crate::recent::list(&settings)
        .into_iter()
        .map(|p| json!({"name": Path::new(&p).file_name().map(|n| n.to_string_lossy().to_string()), "path": p}))
        .collect();
    Ok(json!({"items": items}))
}

#[tauri::command]
pub fn recent_clear(app: AppHandle) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let mut settings = state.settings.lock().map_err(|_| CmdError::internal("settings poisoned"))?;
    crate::recent::clear(&mut settings);
    Ok(())
}

/// End-to-end builds only (§13.5): the answer the next native file dialog gives instead of showing
/// itself — Save As `{path, encoding?}` or `{cancel: true}`, Open `{paths: [...]}`.
#[tauri::command]
pub fn e2e_dialog_answer(app: AppHandle, answer: Value) -> CmdResult<()> {
    if !cfg!(feature = "e2e") {
        return Err(CmdError::internal("not an end-to-end build"));
    }
    app.state::<AppState>().dialog_answers.lock().map_err(|_| CmdError::internal("poisoned"))?.push_back(answer);
    Ok(())
}
