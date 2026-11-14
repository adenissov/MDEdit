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
/// itself — Save As `{path, encoding?}` or `{cancel: true}`, Open `{paths: [...]}`. Not compiled into
/// the shipped build (review F6).
#[cfg(feature = "e2e")]
#[tauri::command]
pub fn e2e_dialog_answer(app: AppHandle, answer: Value) -> CmdResult<()> {
    app.state::<AppState>().dialog_answers.lock().map_err(|_| CmdError::internal("poisoned"))?.push_back(answer);
    Ok(())
}

/// Edit > Paste and Paste as Plain Text from a menu (§6.7): the clipboard's text and HTML. The page
/// feeds them to the editor's own paste handling.
#[tauri::command]
pub async fn clipboard_read() -> CmdResult<Value> {
    #[cfg(windows)]
    {
        let c = tauri::async_runtime::spawn_blocking(mdedit_platform::windows::clipboard::read).await.map_err(CmdError::internal)?.map_err(|e| CmdError::new("clipboard", json!({"detail": e})))?;
        Ok(json!({"text": c.text, "html": c.html}))
    }
    #[cfg(not(windows))]
    Ok(json!({"text": null, "html": null}))
}

/// A link's "Open" (§9.3): `http`, `https` and `mailto` only, in the user's browser or mail program.
#[tauri::command]
pub async fn open_external(url: String) -> CmdResult<()> {
    #[cfg(windows)]
    {
        if !mdedit_platform::windows::clipboard::is_external_url(&url) {
            return Err(CmdError::new("not-external", json!({"url": url})));
        }
        tauri::async_runtime::spawn_blocking(move || mdedit_platform::windows::clipboard::open_external(&url))
            .await
            .map_err(CmdError::internal)?
            .map_err(|e| CmdError::new("open-external", json!({"detail": e})))
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Ok(())
    }
}

fn menu_items(v: &Value, depth: usize) -> Result<Vec<mdedit_platform::menu::MenuItemSpec>, String> {
    use mdedit_platform::menu::{MenuItemSpec, MenuKind};
    let items = v.as_array().ok_or("items must be a list")?;
    if depth > 3 || items.len() > 64 {
        return Err("too many items".into());
    }
    items
        .iter()
        .map(|it| {
            let kind = MenuKind::from_name(it.get("kind").and_then(Value::as_str).unwrap_or("command"));
            Ok(MenuItemSpec {
                id: it.get("id").and_then(Value::as_str).unwrap_or("").chars().take(128).collect(),
                label: it.get("label").and_then(Value::as_str).unwrap_or("").chars().take(256).collect(),
                kind,
                enabled: it.get("enabled").and_then(Value::as_bool).unwrap_or(true),
                checked: it.get("checked").and_then(Value::as_bool).unwrap_or(false),
                children: if kind == MenuKind::Submenu { menu_items(it.get("children").unwrap_or(&json!([])), depth + 1)? } else { Vec::new() },
            })
        })
        .collect()
}

/// The page's items for the context menu it is about to get (§11.3): `{items: [{id, label, kind?,
/// enabled?, checked?, children?}]}`. The native menu waits for them (`contextmenu.rs`).
#[tauri::command]
pub fn context_menu_spec(window: WebviewWindow, items: Value) -> CmdResult<()> {
    let items = menu_items(&items, 0)?;
    #[cfg(windows)]
    {
        let label = window.label().to_string();
        window.run_on_main_thread(move || mdedit_platform::windows::contextmenu::offer(&label, items))?;
    }
    #[cfg(not(windows))]
    let _ = (window, items);
    Ok(())
}

/// End-to-end builds only: the last context menu shown in this window, as `name|label|kind|enabled`.
#[cfg(feature = "e2e")]
#[tauri::command]
pub async fn e2e_context_menu(window: WebviewWindow) -> CmdResult<Value> {
    let (tx, rx) = std::sync::mpsc::channel();
    let label = window.label().to_string();
    window.run_on_main_thread(move || {
        let _ = tx.send(mdedit_platform::windows::contextmenu::last(&label));
    })?;
    let items = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap_or_default()).await.map_err(CmdError::internal)?;
    Ok(json!(items))
}
