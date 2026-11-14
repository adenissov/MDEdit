//! Document commands (§7.3): open payload, view handover, save, dirty flag.
//!
//! The session is resolved from the calling window's label. Large replies are raw JSON bytes
//! (`tauri::ipc::Response`), written straight from the parsed tree. Each command runs on the
//! blocking pool inside `catch_unwind`: a panic in the core fails that command only (§2.3).

use crate::files::save::write_atomically;
use crate::session::{DocSession, RawReason, Sessions};
use mdedit_core::session::{SaveOptions, SaveOutcome};
use mdedit_core::{Delta, DocProbe, EncodingSpec, Eol, FidelityWarning, Generation, Snapshot, TextProbe};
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

fn exceptions_json(exceptions: &[(u32, Eol)]) -> Value {
    exceptions.iter().map(|(line, eol)| json!([line, eol.name()])).collect()
}

fn eol_exceptions(v: Option<&Value>) -> Vec<(u32, Eol)> {
    let items = v.and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    items.iter().filter_map(|e| Some((e.get(0)?.as_u64()? as u32, Eol::from_name(e.get(1)?.as_str()?)?))).collect()
}

fn warnings_json(warnings: &[FidelityWarning]) -> Value {
    warnings.iter().map(|w| json!({"block_path": w.block_path, "reason": w.reason})).collect()
}

fn probes<T: serde::de::DeserializeOwned>(v: Option<&Value>) -> Result<Vec<T>, String> {
    v.map_or(Ok(Vec::new()), |v| serde_json::from_value(v.clone()).map_err(|e| format!("bad probes: {e}")))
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

/// `doc_payload`: formatted `{detected, doc}`; raw `{detected, text, dominant, exceptions}`.
#[tauri::command]
pub async fn doc_payload(window: WebviewWindow, sessions: State<'_, Sessions>) -> Result<Response, String> {
    with_session(&window, &sessions, |s| {
        let opened = s.opened.take().ok_or("the document was already sent")?;
        let mut fields = json!({"detected": detected(s, opened.raw_view)});
        if let Some((text, exceptions)) = &opened.text {
            fields["text"] = json!(text);
            fields["dominant"] = json!(s.core.dominant.name());
            fields["exceptions"] = exceptions_json(exceptions);
        }
        Ok(reply(fields, opened.doc.as_deref()))
    })
    .await
}

/// Formatted → raw (§5.1): `{delta, probes}` → `{text, dominant, exceptions, warnings, probes}`.
#[tauri::command]
pub async fn doc_to_text(window: WebviewWindow, sessions: State<'_, Sessions>, request: Value) -> Result<Response, String> {
    with_session(&window, &sessions, move |s| {
        let delta = Delta::from_json(request.get("delta").ok_or("doc_to_text needs a delta")?)?;
        let probes: Vec<DocProbe> = probes(request.get("probes"))?;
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
        let probes: Vec<TextProbe> = probes(request.get("probes"))?;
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
        let snap = request.get("snapshot").ok_or("doc_save needs a snapshot")?;
        let snapshot = match snap.get("kind").and_then(Value::as_str) {
            Some("delta") => Snapshot::Delta { delta: Delta::from_json(snap.get("delta").ok_or("snapshot without delta")?)? },
            Some("text") => Snapshot::Text {
                text: snap.get("text").and_then(Value::as_str).ok_or("snapshot without text")?.to_string(),
                eol_exceptions: eol_exceptions(snap.get("exceptions")),
            },
            _ => return Err("unknown snapshot kind".into()),
        };
        let Some(path) = s.path.clone() else {
            // Save As with a file dialog is milestone 5.
            return Ok((json!({"status": "error", "code": "no-path", "message": "This document has no file yet; Save As comes with milestone 5."}), s.title()));
        };
        let flag = |key: &str| request.get(key).and_then(Value::as_bool).unwrap_or(false);
        let save_as = match request.get("saveAs").and_then(Value::as_str) {
            Some(label) => Some(EncodingSpec::for_save_as(label).ok_or("unknown encoding")?),
            None => None,
        };
        let opts = SaveOptions {
            save_as,
            unmappable_as_utf8: flag("utf8"),
            confirm_lossy: flag("overwrite"),
            raw_dominant: snap.get("dominant").and_then(Value::as_str).and_then(Eol::from_name),
        };
        let result = match s.core.save(&snapshot, &opts) {
            SaveOutcome::NeedsEncodingChoice { chars } => json!({"status": "needs-encoding-choice", "chars": chars.iter().map(char::to_string).collect::<Vec<_>>()}),
            SaveOutcome::NeedsLossyConfirm => json!({"status": "needs-lossy-confirm"}),
            SaveOutcome::Saved { bytes, warnings, rebase, passes, evicted } => match write_atomically(&path, &bytes) {
                Ok(()) => json!({"status": "saved", "encoding": s.core.encoding.label(), "bom": s.core.encoding.has_bom(),
                    "eol": s.core.dominant.name(), "warnings": warnings_json(&warnings), "passes": passes, "evicted": evicted,
                    "rebase": rebase.map(|blocks| blocks.iter().map(|(sid, ty)| json!([sid.0, ty])).collect::<Vec<_>>()), "file": file_meta(s)}),
                Err(e) => json!({"status": "error", "code": "write-failed", "message": e}),
            },
        };
        Ok((result, s.title()))
    })
    .await?;
    let _ = w.set_title(&title);
    Ok(result)
}

/// The dirty flag flipped (§8.7): Rust sets the title (`*name - MDEdit`).
#[tauri::command]
pub async fn session_set_dirty(window: WebviewWindow, sessions: State<'_, Sessions>, dirty: bool) -> Result<(), String> {
    let w = window.clone();
    let title = with_session(&window, &sessions, move |s| {
        s.dirty = dirty;
        Ok(s.title())
    })
    .await?;
    w.set_title(&title).map_err(|e| e.to_string())
}

/// The webview has rendered: show the window (§7.6).
#[tauri::command]
pub async fn window_ready(window: WebviewWindow) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())
}
