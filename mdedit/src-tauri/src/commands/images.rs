//! `images` commands (§7.3, §9.2; IMG-2 … IMG-6). The page never names a file: a chosen or dropped
//! file is held in the session under a token (`image_pick`, `files-dropped`), and `image_import`
//! answers with the source text to write into the document. Pasted bytes go to `image_save_pasted`.
//!
//! Errors: `needs-path` (the document has no folder yet: the page runs Save As first, IMG-3),
//! `not-image` (the bytes are no image), `image-write` (the images folder or the file could not be
//! written), `no-image` (a token the session does not hold).

use crate::commands::doc::with_session;
use crate::error::{CmdError, CmdResult};
use crate::images;
use crate::state::AppState;
use crate::strings::plain;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, EventTarget, Manager, WebviewWindow};

/// The images folder of the settings (default `images`).
fn images_folder(app: &AppHandle) -> String {
    app.state::<AppState>().settings.lock().ok().and_then(|s| s.get("imagesFolder").and_then(Value::as_str).and_then(images::valid_images_folder)).unwrap_or_else(|| "images".into())
}

fn write_error(path: &Path, e: impl std::fmt::Display) -> CmdError {
    CmdError::new("image-write", json!({"path": path.to_string_lossy(), "detail": e.to_string()}))
}

/// Writes `bytes` into the document's images folder under a free name; the source to insert.
fn save_into_images(dir: &Path, folder: &str, stem: &str, ext: &str, bytes: &[u8]) -> CmdResult<String> {
    let target_dir = dir.join(folder.replace('/', "\\"));
    std::fs::create_dir_all(&target_dir).map_err(|e| write_error(&target_dir, e))?;
    let target = images::free_name(&target_dir, stem, ext, Some(bytes));
    if !target.exists() {
        mdedit_platform::fs::write_atomically(&target, bytes).map_err(|e| write_error(&target, e.detail))?;
    }
    Ok(images::src_for(&target, Some(dir)))
}

/// Insert > Image > Browse (IMG-4): the native open dialog with image files; `{token, name}` or
/// `null` when cancelled.
#[tauri::command]
pub async fn image_pick(window: WebviewWindow) -> CmdResult<Value> {
    let folder = with_session(&window, |s| Ok(s.path.as_ref().and_then(|p| p.parent().map(Path::to_path_buf)))).await?;
    let paths: Vec<PathBuf> = match window.state::<AppState>().e2e_dialog_answer() {
        Some(a) => a.get("paths").and_then(Value::as_array).map(|v| v.iter().filter_map(|p| p.as_str().map(PathBuf::from)).collect()).unwrap_or_default(),
        None => pick_dialog(&window, folder).await?,
    };
    let Some(path) = paths.into_iter().next() else { return Ok(Value::Null) };
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let token = with_session(&window, move |s| Ok(s.images.hold(path))).await?;
    Ok(json!({"token": token, "name": name}))
}

#[cfg(windows)]
async fn pick_dialog(window: &WebviewWindow, folder: Option<PathBuf>) -> CmdResult<Vec<PathBuf>> {
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || {
        let filters = [(plain("filter.images", &[]), "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.ico;*.avif;*.svg".to_string()), (plain("filter.all", &[]), "*.*".to_string())];
        let f: Vec<(&str, &str)> = filters.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        mdedit_platform::windows::dialogs::open(owner, &plain("dialog.image.title", &[]), &f, folder.as_deref(), false)
    })
    .await
    .map_err(CmdError::internal)?
    .map_err(|e| CmdError::new("dialog-failed", json!({"detail": e})))
}

#[cfg(not(windows))]
async fn pick_dialog(_: &WebviewWindow, _: Option<PathBuf>) -> CmdResult<Vec<PathBuf>> {
    Err(CmdError::new("dialog-failed", json!({"detail": "no file dialog on this platform"})))
}

/// `image_import {token, mode}`: a chosen or dropped image, linked where it is (`link`) or copied
/// into the images folder (`copy`, IMG-2). Answers `{src}`, the source to write.
#[tauri::command]
pub async fn image_import(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let token = request.get("token").and_then(Value::as_str).ok_or("image_import needs a token")?.to_string();
    let copy = match request.get("mode").and_then(Value::as_str) {
        Some("copy") => true,
        Some("link") => false,
        _ => return Err("image_import needs mode link or copy".into()),
    };
    let folder = images_folder(window.app_handle());
    // The session lock is held only to look things up: the file is read and written outside it
    // (review F12: a large file must not block the window's other commands).
    let (path, dir) = with_session(&window, move |s| {
        let path = s.images.files.get(&token).cloned().ok_or_else(|| CmdError::new("no-image", json!({})))?;
        Ok((path, s.path.as_ref().and_then(|p| p.parent()).map(Path::to_path_buf)))
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || import_file(&path, dir.as_deref(), &folder, copy)).await.map_err(CmdError::internal)?
}

/// Reads an image file (at most 64 MB, sniffed as an image) and links or copies it.
fn import_file(path: &Path, dir: Option<&Path>, folder: &str, copy: bool) -> CmdResult<Value> {
    let bytes = read_image(path)?;
    let Some(ct) = images::sniff(&bytes) else { return Err(CmdError::new("not-image", json!({"path": path.to_string_lossy()}))) };
    if !copy {
        return Ok(json!({"src": images::src_for(path, dir)}));
    }
    let Some(dir) = dir else { return Err(CmdError::new("needs-path", json!({}))) };
    let stem = path.file_stem().map(|n| n.to_string_lossy().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| "image".into());
    let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).filter(|e| images::has_image_extension(Path::new(&format!("x.{e}")))).unwrap_or_else(|| images::extension(ct).to_string());
    Ok(json!({"src": save_into_images(dir, folder, &stem, &ext, &bytes)?}))
}

/// The bytes of an image file: refused above 64 MB before anything is read (review F12).
fn read_image(path: &Path) -> CmdResult<Vec<u8>> {
    let err = |e: std::io::Error| CmdError::new("image-read", json!({"path": path.to_string_lossy(), "detail": e.to_string()}));
    let meta = std::fs::metadata(path).map_err(err)?;
    if !meta.is_file() || meta.len() > images::MAX_LOCAL_BYTES {
        return Err(CmdError::new("not-image", json!({"path": path.to_string_lossy()})));
    }
    std::fs::read(path).map_err(err)
}

/// A picture another program pasted as a file of the temporary folder (Word's `clip_image001.png`,
/// review F8): copied into the images folder, `{src}`. Only files under the user's temporary folder
/// are accepted, so the page cannot name any other file.
#[tauri::command]
pub async fn image_import_pasted(window: WebviewWindow, url: String) -> CmdResult<Value> {
    let folder = images_folder(window.app_handle());
    let dir = with_session(&window, |s| Ok(s.path.as_ref().and_then(|p| p.parent()).map(Path::to_path_buf))).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let images::Source::Local(path) = images::resolve(&url, None) else { return Err(CmdError::new("not-image", json!({"path": url}))) };
        if !images::in_temp_folder(&path) {
            return Err(CmdError::new("not-image", json!({"path": url})));
        }
        import_file(&path, dir.as_deref(), &folder, true)
    })
    .await
    .map_err(CmdError::internal)?
}


// A pasted image (IMG-2): the raw request body holds its bytes. Saved into the images folder as
/// `image-YYYYMMDD-HHMMSS[-n].<type>` (a screenshot arrives as PNG); `{src}`. An untitled document
/// answers `needs-path` (IMG-3).
#[tauri::command]
pub async fn image_save_pasted(window: WebviewWindow, request: tauri::ipc::Request<'_>) -> CmdResult<Value> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("image_save_pasted needs the image bytes as the body".into()) };
    save_pasted(&window, bytes.clone()).await
}

async fn save_pasted(window: &WebviewWindow, bytes: Vec<u8>) -> CmdResult<Value> {
    let Some(ct) = images::sniff(&bytes) else { return Err(CmdError::new("not-image", json!({"path": ""}))) };
    let folder = images_folder(window.app_handle());
    with_session(window, move |s| {
        let Some(dir) = s.path.as_ref().and_then(|p| p.parent()).map(Path::to_path_buf) else { return Err(CmdError::new("needs-path", json!({}))) };
        Ok(json!({"src": save_into_images(&dir, &folder, &format!("image-{}", timestamp()), images::extension(ct), &bytes)?}))
    })
    .await
}

fn timestamp() -> String {
    #[cfg(windows)]
    return mdedit_platform::windows::local_timestamp();
    #[cfg(not(windows))]
    "00000000-000000".into()
}

/// Edit > Paste from the menu when the clipboard holds a bitmap and no text (IMG-2): the bitmap as
/// a PNG file, like a pasted screenshot. `{src}`, or `null` when the clipboard has no bitmap.
#[tauri::command]
pub async fn image_paste_clipboard(window: WebviewWindow) -> CmdResult<Value> {
    let dib: Option<Vec<u8>> = match crate::commands::shell::fake_clipboard(window.app_handle()) {
        Some(fake) => fake.get("dib").and_then(Value::as_str).and_then(|b| crate::commands::shell::base64_decode(b)),
        None => read_dib().await?,
    };
    let Some(png) = dib.as_deref().and_then(images::png_from_dib) else { return Ok(Value::Null) };
    save_pasted(&window, png).await
}

#[cfg(windows)]
async fn read_dib() -> CmdResult<Option<Vec<u8>>> {
    tauri::async_runtime::spawn_blocking(mdedit_platform::windows::clipboard::read_dib).await.map_err(CmdError::internal)?.map_err(|e| CmdError::new("clipboard", json!({"detail": e})))
}

#[cfg(not(windows))]
async fn read_dib() -> CmdResult<Option<Vec<u8>>> {
    Ok(None)
}

/// "Load remote images" (IMG-6): for this document, until its window closes.
#[tauri::command]
pub async fn images_allow_remote(window: WebviewWindow) -> CmdResult<()> {
    with_session(&window, |s| {
        s.images.allow_remote = true;
        Ok(())
    })
    .await
}

/// Image files dropped on the window (§9.2): held under tokens; the page asks whether to link or
/// copy them and inserts them at the drop point (`files-dropped {items: [{token, name}], x, y}`,
/// x and y in physical pixels of the window's client area).
pub fn images_dropped(app: &AppHandle, label: &str, paths: Vec<PathBuf>, x: f64, y: f64) {
    let Some(slot) = app.state::<crate::session::Sessions>().find(label) else { return };
    let Ok(items) = slot.with(|s| {
        paths
            .into_iter()
            .map(|p| {
                let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                json!({"token": s.images.hold(p), "name": name})
            })
            .collect::<Vec<_>>()
    }) else {
        return;
    };
    if !items.is_empty() {
        let _ = app.emit_to(EventTarget::webview_window(label), "files-dropped", json!({"items": items, "x": x, "y": y}));
    }
}

/// End-to-end builds only: drops `paths` on the window at (`x`, `y`) as Tauri's drag-and-drop
/// handler would (WebDriver cannot drop files from the desktop).
#[cfg(feature = "e2e")]
#[tauri::command]
pub fn e2e_drop(window: WebviewWindow, paths: Vec<String>, x: f64, y: f64) -> CmdResult<()> {
    crate::app::dropped(window.app_handle(), window.label(), paths.into_iter().map(PathBuf::from).collect(), x, y);
    Ok(())
}

/// Ctrl+click on a link to a Markdown or text file (§9.3): opened in a window of its own. Accepted
/// forms (review F14): a path relative to the document's folder, an absolute local path or a
/// `file:///` URL (a click is the user's own gesture, as in a browser), and a path on the share the
/// document itself is on. Other network locations, device paths and other schemes are refused.
#[tauri::command]
pub async fn link_open_file(window: WebviewWindow, href: String) -> CmdResult<()> {
    let path = with_session(&window, move |s| {
        let dir = s.path.as_ref().and_then(|p| p.parent()).map(Path::to_path_buf);
        match images::resolve(&href, dir.as_deref()) {
            // Not through a link to another computer (VA-5): checked before the file is touched.
            images::Source::Local(p) if !images::leaves_this_computer(&p, dir.as_deref()) && crate::app::is_document(&p) && p.is_file() => Ok(p),
            // A document on a share opens its own relative links there (review F14); other shares are refused.
            images::Source::Network(p) if images::same_share(&p, dir.as_deref()) && crate::app::is_document(&p) && p.is_file() => Ok(p),
            images::Source::NoBase => Err(CmdError::new("needs-path", json!({}))),
            _ => Err(CmdError::new("not-document", json!({"href": href}))),
        }
    })
    .await?;
    let (app, label) = (window.app_handle().clone(), window.label().to_string());
    if let Ok(crate::docwin::Target::This) = crate::docwin::open(&app, Some(&label), crate::docwin::Opening::File { path, raw: false }) {
        let _ = app.emit_to(EventTarget::webview_window(&label), "reload-page", ());
    }
    Ok(())
}
