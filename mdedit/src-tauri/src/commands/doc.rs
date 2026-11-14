//! Document commands (§7.3): open payload, view handover, save, dirty flag.
//!
//! The session is resolved from the calling window's label. Large replies are raw JSON bytes
//! (`tauri::ipc::Response`), written straight from the parsed tree. Each command runs on the
//! blocking pool inside `catch_unwind`: a panic in the core fails that command only (§2.3).

use crate::session::{DocSession, RawReason, Sessions};
use mdedit_core::wire::{self, eol_exceptions, exceptions_json, warnings_json};
use mdedit_core::{Delta, Eol, Generation};
use crate::files::save::write_atomically;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::ipc::Response;
use tauri::{State, WebviewWindow};

type Shared = Arc<Mutex<DocSession>>;

/// Runs `f` on the session of `window`, off the main thread and inside `catch_unwind`.
async fn with_session<T: Send + 'static>(window: &WebviewWindow, sessions: &State<'_, Sessions>, f: impl FnOnce(&mut DocSession) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let session: Shared = sessions.get(window.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut s = session.lock().map_err(|_| "the session is poisoned".to_string())?;
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&mut s))).unwrap_or_else(|_| Err("the core failed on this request".into()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A JSON object followed by the parsed document as `doc`, as bytes.
fn reply(fields: Value, doc: Option<&Generation>) -> Response {
    let mut line = fields.to_string();
    if let Some(g) = doc {
        line.pop();
        line.push_str(",\"doc\":");
        line.push_str(&serde_json::to_string(&g.doc).expect("a DocNode is always valid JSON"));
        line.push('}');
    }
    Response::new(line.into_bytes())
}

/// `FileMeta` of §7.3.
fn file_meta(s: &DocSession) -> Value {
    match &s.path {
        Some(p) => json!({
            "path": p.to_string_lossy(), "name": s.name(), "encoding": s.core.encoding.label(), "bom": s.core.encoding.has_bom(),
            "eol": s.core.dominant.name(), "mixedEol": s.core.mixed_eol, "readOnly": false, "lossy": s.core.lossy,
        }),
        None => Value::Null,
    }
}

fn detected(s: &DocSession, raw: bool) -> Value {
    json!({"encoding": s.core.encoding.label(), "bom": s.core.encoding.has_bom(), "eol": s.core.dominant.name(),
        "mixed_eol": s.core.mixed_eol, "lossy": s.core.lossy, "view": if raw { "raw" } else { "formatted" }})
}

#[tauri::command]
pub async fn session_init(window: WebviewWindow, sessions: State<'_, Sessions>) -> Result<Value, String> {
    let w = window.clone();
    let (meta, title) = with_session(&window, &sessions, |s| {
        let raw = s.raw_reason.is_some();
        let meta = json!({
            "file": file_meta(s), "mode": if raw { "raw" } else { "formatted" },
            "rawReason": match s.raw_reason { Some(RawReason::Large) => json!("large"), Some(RawReason::Cli) => json!("cli"), None => Value::Null },
            "error": s.open_error,
        });
        Ok((meta, s.title()))
    })
    .await?;
    let _ = w.set_title(&title);
    Ok(meta)
}

/// `doc_payload`: formatted `{detected, doc}`; raw `{detected, text, dominant, exceptions}`. Asked
/// again (the page was reloaded), it serves the document as last loaded or saved (review F1).
#[tauri::command]
pub async fn doc_payload(window: WebviewWindow, sessions: State<'_, Sessions>) -> Result<Response, String> {
    let w = window.clone();
    let (response, title) = with_session(&window, &sessions, |s| {
        let opened = s.payload();
        let mut fields = json!({"detected": detected(s, opened.raw_view)});
        if let Some((text, exceptions)) = &opened.text {
            fields["text"] = json!(text);
            fields["dominant"] = json!(s.core.dominant.name());
            fields["exceptions"] = exceptions_json(exceptions);
        }
        Ok((reply(fields, opened.doc.as_deref()), s.title()))
    })
    .await?;
    let _ = w.set_title(&title);
    Ok(response)
}

/// Formatted → raw (§5.1): `{delta, probes}` → `{text, dominant, exceptions, warnings, probes}`.
#[tauri::command]
pub async fn doc_to_text(window: WebviewWindow, sessions: State<'_, Sessions>, request: Value) -> Result<Response, String> {
    with_session(&window, &sessions, move |s| {
        let delta = Delta::from_json(request.get("delta").ok_or("doc_to_text needs a delta")?)?;
        let probes = wire::doc_probes(request.get("probes"))?;
        let out = s.core.to_text(&delta, &probes);
        let fields = json!({"text": out.text, "dominant": out.dominant.name(), "exceptions": exceptions_json(&out.exceptions),
            "warnings": warnings_json(&out.warnings), "probes": out.probes});
        Ok(reply(fields, None))
    })
    .await
}

/// Raw → formatted (§5.1): `{unchanged: true, probes}` → `{unchanged, probes}`, or
/// `{text, exceptions, dominant, probes}` → `{gen, doc, probes, evicted}`.
#[tauri::command]
pub async fn text_to_doc(window: WebviewWindow, sessions: State<'_, Sessions>, request: Value) -> Result<Response, String> {
    with_session(&window, &sessions, move |s| {
        let probes = wire::text_probes(request.get("probes"))?;
        if request.get("unchanged").and_then(Value::as_bool) == Some(true) {
            let mapped = s.core.map_unchanged(&probes).ok_or("no text was sent to the raw view")?;
            return Ok(reply(json!({"unchanged": true, "probes": mapped}), None));
        }
        let text = request.get("text").and_then(Value::as_str).ok_or("text_to_doc needs the text")?;
        let dominant = request.get("dominant").and_then(Value::as_str).and_then(Eol::from_name).ok_or("text_to_doc needs the dominant line ending")?;
        let out = s.core.to_doc(text, &eol_exceptions(request.get("exceptions")), dominant, &probes);
        Ok(reply(json!({"gen": out.generation.id, "probes": out.probes, "evicted": out.evicted}), Some(&out.generation)))
    })
    .await
}

/// `doc_save {snapshot, saveAs?, utf8?, overwrite?}`: emit, guard, encode, atomic write (§4.4, §8.3).
#[tauri::command]
pub async fn doc_save(window: WebviewWindow, sessions: State<'_, Sessions>, request: Value) -> Result<Value, String> {
    let w = window.clone();
    let (result, title) = with_session(&window, &sessions, move |s| {
        let Some(path) = s.path.clone() else {
            // Save As with a file dialog is milestone 5.
            return Ok((json!({"status": "error", "code": "no-path", "message": "This document has no file yet; Save As comes with milestone 5."}), s.title()));
        };
        let mut result = wire::save(&mut s.core, &request, |bytes| write_atomically(&path, bytes))?;
        if result["status"] == "saved" {
            result["file"] = file_meta(s);
        }
        Ok((result, s.title()))
    })
    .await?;
    let _ = w.set_title(&title);
    Ok(result)
}

/// The dirty flag flipped (§8.7): Rust sets the title (`*name - MDEdit`). `seq` numbers the flips of
/// one page; the calls run on the thread pool and may arrive out of order, so an older one is ignored
/// (review F8).
#[tauri::command]
pub async fn session_set_dirty(window: WebviewWindow, sessions: State<'_, Sessions>, dirty: bool, seq: u64) -> Result<(), String> {
    let w = window.clone();
    let title = with_session(&window, &sessions, move |s| Ok(s.set_dirty(dirty, seq).then(|| s.title()))).await?;
    match title {
        Some(t) => w.set_title(&t).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// The webview has rendered: show the window (§7.6).
#[tauri::command]
pub async fn window_ready(window: WebviewWindow) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())
}
