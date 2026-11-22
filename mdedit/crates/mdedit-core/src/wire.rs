//! The JSON shapes of the document requests, shared by the application's Tauri commands
//! (`src-tauri/src/commands/doc.rs`) and the CLI emit server the contract driver uses, so both run
//! one save path (§7.3; review F9). No I/O here: the host passes the write.

use crate::posmap::{DocProbe, TextProbe};
use crate::session::{SaveOptions, SaveOutcome, Session};
use crate::{Delta, EncodingSpec, Eol, FidelityWarning, Snapshot};
use serde_json::{json, Value};

pub fn eol_exceptions(v: Option<&Value>) -> Vec<(u32, Eol)> {
    let items = v.and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    items.iter().filter_map(|e| Some((e.get(0)?.as_u64()? as u32, Eol::from_name(e.get(1)?.as_str()?)?))).collect()
}

pub fn exceptions_json(exceptions: &[(u32, Eol)]) -> Value {
    exceptions.iter().map(|(line, eol)| json!([line, eol.name()])).collect()
}

pub fn warnings_json(warnings: &[FidelityWarning]) -> Value {
    warnings.iter().map(|w| json!({"block_path": w.block_path, "reason": w.reason})).collect()
}

fn probes<T: serde::de::DeserializeOwned>(v: Option<&Value>) -> Result<Vec<T>, String> {
    v.map_or(Ok(Vec::new()), |v| serde_json::from_value(v.clone()).map_err(|e| format!("bad probes: {e}")))
}

pub fn doc_probes(v: Option<&Value>) -> Result<Vec<DocProbe>, String> {
    probes(v)
}

pub fn text_probes(v: Option<&Value>) -> Result<Vec<TextProbe>, String> {
    probes(v)
}

/// `{kind: "delta", delta}` or `{kind: "text", text, dominant, exceptions}`.
pub fn snapshot(snap: &Value) -> Result<Snapshot, String> {
    match snap.get("kind").and_then(Value::as_str) {
        Some("delta") => Ok(Snapshot::Delta { delta: Delta::from_json(snap.get("delta").ok_or("snapshot without delta")?)? }),
        Some("text") => Ok(Snapshot::Text {
            text: snap.get("text").and_then(Value::as_str).ok_or("snapshot without text")?.to_string(),
            eol_exceptions: eol_exceptions(snap.get("exceptions")),
        }),
        _ => Err("unknown snapshot kind".into()),
    }
}

/// A save request: `{snapshot, saveAs?, utf8?, overwrite?, otherFile?, wholeText?}` (`save_as` is accepted too).
pub fn save_request(request: &Value) -> Result<(Snapshot, SaveOptions), String> {
    let snap = request.get("snapshot").ok_or("save needs a snapshot")?;
    let flag = |key: &str| request.get(key).and_then(Value::as_bool).unwrap_or(false);
    let save_as = match request.get("saveAs").or_else(|| request.get("save_as")).and_then(Value::as_str) {
        Some(label) => Some(EncodingSpec::for_save_as(label).ok_or("unknown encoding")?),
        None => None,
    };
    let opts = SaveOptions {
        save_as,
        unmappable_as_utf8: flag("utf8"),
        confirm_lossy: flag("overwrite"),
        raw_dominant: snap.get("dominant").and_then(Value::as_str).and_then(Eol::from_name),
        other_file: flag("otherFile"),
        whole_text: flag("wholeText"),
    };
    Ok((snapshot(snap)?, opts))
}

/// Why the host could not write the bytes: a code and its parameters, which the webview turns into a
/// message (§7.3, TC-7).
pub struct WriteFailure {
    pub code: &'static str,
    pub params: Value,
}

/// The whole save (§4.4, §8.3): prepare, `write` the bytes, and commit only if the write succeeded.
/// A failed write leaves the session as it was and answers `{status: "error", code, params}`.
pub fn save(session: &mut Session, request: &Value, write: impl FnOnce(&[u8]) -> Result<(), WriteFailure>) -> Result<Value, String> {
    let (snapshot, opts) = save_request(request)?;
    Ok(match session.prepare_save(&snapshot, &opts) {
        SaveOutcome::NeedsEncodingChoice { chars } => json!({"status": "needs-encoding-choice", "chars": chars.iter().map(char::to_string).collect::<Vec<_>>()}),
        SaveOutcome::NeedsLossyConfirm => json!({"status": "needs-lossy-confirm"}),
        SaveOutcome::Ready(prepared) => match write(&prepared.bytes) {
            Err(e) => json!({"status": "error", "code": e.code, "params": e.params}),
            Ok(()) => {
                let (warnings, passes) = (warnings_json(&prepared.warnings), prepared.passes);
                let done = session.commit_save(prepared);
                json!({"status": "saved", "encoding": session.encoding.label(), "bom": session.encoding.has_bom(),
                    "eol": session.dominant.name(), "warnings": warnings, "passes": passes, "evicted": done.evicted,
                    "rebase": done.rebase.map(|blocks| blocks.iter().map(|(sid, ty, start)| match start { Some(n) => json!([sid.0, ty, n]), None => json!([sid.0, ty]) }).collect::<Vec<_>>())})
            }
        },
    })
}
