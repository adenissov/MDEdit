//! The emit server: one JSON request per line on stdin, one JSON reply per line on stdout.
//!
//! It holds one document session and does for the TypeScript side what the Tauri commands of §7.3
//! do in the application, including the save to a real file (temporary file, then rename).
//!
//! | Request | Reply |
//! |---|---|
//! | `{cmd:"open", path, ansi, encoding?}` | `{detected, doc}` or, above 2 MiB, `{detected, text, dominant, exceptions}` |
//! | `{cmd:"new", path}` | `{detected, doc}` |
//! | `{cmd:"to_text", delta}` | `{text, dominant, exceptions, warnings}` |
//! | `{cmd:"to_doc", text, exceptions, dominant}` | `{doc}` |
//! | `{cmd:"save", snapshot, save_as?, utf8?, overwrite?}` | `{status, chars?, encoding?, bom?, warnings, rebase?}` |

use mdedit_core::model::json::doc_to_json;
use mdedit_core::session::{SaveOptions, SaveOutcome, Session};
use mdedit_core::{Delta, EncodingSpec, Eol, FidelityWarning, Snapshot};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::PathBuf;

struct Server {
    session: Option<Session>,
    path: PathBuf,
    ansi: &'static encoding_rs::Encoding,
}

pub fn run() {
    let mut server = Server { session: None, path: PathBuf::new(), ansi: encoding_rs::WINDOWS_1252 };
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        // A panic in the serializer fails that one request, not the session (§2.3).
        let reply = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match serde_json::from_str::<Value>(&line) {
            Ok(request) => server.handle(&request).unwrap_or_else(|e| json!({"ok": false, "error": e})),
            Err(e) => json!({"ok": false, "error": e.to_string()}),
        }))
        .unwrap_or_else(|_| json!({"ok": false, "error": "the core panicked on this request"}));
        let _ = writeln!(stdout, "{reply}");
        let _ = stdout.flush();
    }
}

fn eol_exceptions(v: Option<&Value>) -> Vec<(u32, Eol)> {
    let items = v.and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    items.iter().filter_map(|e| Some((e.get(0)?.as_u64()? as u32, Eol::from_name(e.get(1)?.as_str()?)?))).collect()
}

fn exceptions_json(exceptions: &[(u32, Eol)]) -> Value {
    exceptions.iter().map(|(line, eol)| json!([line, eol.name()])).collect()
}

fn warnings_json(warnings: &[FidelityWarning]) -> Value {
    warnings.iter().map(|w| json!({"block_path": w.block_path, "reason": w.reason})).collect()
}

impl Server {
    fn session(&mut self) -> Result<&mut Session, String> {
        self.session.as_mut().ok_or_else(|| "no document is open".to_string())
    }

    fn handle(&mut self, request: &Value) -> Result<Value, String> {
        let str_of = |key: &str| request.get(key).and_then(Value::as_str);
        match str_of("cmd").unwrap_or("") {
            "open" => {
                self.path = PathBuf::from(str_of("path").ok_or("open needs a path")?);
                if let Some(label) = str_of("ansi") {
                    self.ansi = encoding_rs::Encoding::for_label(label.as_bytes()).ok_or("unknown system code page")?;
                }
                let forced = match str_of("encoding") {
                    Some(label) => Some(EncodingSpec::for_save_as(label).ok_or("unknown encoding")?),
                    None => None,
                };
                let bytes = std::fs::read(&self.path).map_err(|e| e.to_string())?;
                let (session, opened) = Session::open(&bytes, self.ansi, forced);
                let mut reply = json!({"ok": true, "detected": {
                    "encoding": session.encoding.label(), "bom": session.encoding.has_bom(), "eol": session.dominant.name(),
                    "mixed_eol": session.mixed_eol, "lossy": session.lossy, "view": if opened.raw_view { "raw" } else { "formatted" }}});
                if let Some(doc) = &opened.doc {
                    reply["doc"] = doc_to_json(doc);
                }
                if let Some((text, exceptions)) = &opened.text {
                    reply["text"] = json!(text);
                    reply["dominant"] = json!(session.dominant.name());
                    reply["exceptions"] = exceptions_json(exceptions);
                }
                self.session = Some(session);
                Ok(reply)
            }
            "new" => {
                self.path = PathBuf::from(str_of("path").ok_or("new needs the path a save will write")?);
                let (session, opened) = Session::new_document();
                let reply = json!({"ok": true, "doc": opened.doc.as_ref().map(doc_to_json), "detected": {
                    "encoding": "utf-8", "bom": false, "eol": "CRLF", "mixed_eol": false, "lossy": false, "view": "formatted"}});
                self.session = Some(session);
                Ok(reply)
            }
            "to_text" => {
                let delta = Delta::from_json(request.get("delta").ok_or("to_text needs a delta")?)?;
                let out = self.session()?.to_text(&delta);
                Ok(json!({"ok": true, "text": out.text, "dominant": out.dominant.name(), "exceptions": exceptions_json(&out.exceptions), "warnings": warnings_json(&out.warnings)}))
            }
            "to_doc" => {
                let text = str_of("text").ok_or("to_doc needs the text")?;
                let dominant = str_of("dominant").and_then(Eol::from_name).ok_or("to_doc needs the dominant line ending")?;
                let doc = self.session()?.to_doc(text, &eol_exceptions(request.get("exceptions")), dominant);
                Ok(json!({"ok": true, "doc": doc_to_json(&doc)}))
            }
            "save" => self.save(request),
            other => Err(format!("unknown command '{other}'")),
        }
    }

    fn save(&mut self, request: &Value) -> Result<Value, String> {
        let snap = request.get("snapshot").ok_or("save needs a snapshot")?;
        let snapshot = match snap.get("kind").and_then(Value::as_str) {
            Some("delta") => Snapshot::Delta { delta: Delta::from_json(snap.get("delta").ok_or("snapshot without delta")?)? },
            Some("text") => Snapshot::Text {
                text: snap.get("text").and_then(Value::as_str).ok_or("snapshot without text")?.to_string(),
                eol_exceptions: eol_exceptions(snap.get("exceptions")),
            },
            _ => return Err("unknown snapshot kind".into()),
        };
        let flag = |key: &str| request.get(key).and_then(Value::as_bool).unwrap_or(false);
        let save_as = match request.get("save_as").and_then(Value::as_str) {
            Some(label) => Some(EncodingSpec::for_save_as(label).ok_or("unknown encoding")?),
            None => None,
        };
        let opts = SaveOptions {
            save_as,
            unmappable_as_utf8: flag("utf8"),
            confirm_lossy: flag("overwrite"),
            raw_dominant: snap.get("dominant").and_then(Value::as_str).and_then(Eol::from_name),
        };
        let path = self.path.clone();
        let session = self.session()?;
        match session.save(&snapshot, &opts) {
            SaveOutcome::NeedsEncodingChoice { chars } => Ok(json!({"ok": true, "status": "needs-encoding-choice", "chars": chars.iter().map(char::to_string).collect::<Vec<_>>()})),
            SaveOutcome::NeedsLossyConfirm => Ok(json!({"ok": true, "status": "needs-lossy-confirm"})),
            SaveOutcome::Saved { bytes, warnings, rebase, passes } => {
                write_atomically(&path, &bytes)?;
                Ok(json!({"ok": true, "status": "saved", "encoding": session.encoding.label(), "bom": session.encoding.has_bom(),
                    "eol": session.dominant.name(), "warnings": warnings_json(&warnings), "passes": passes,
                    "rebase": rebase.map(|blocks| blocks.iter().map(|(sid, ty)| json!([sid.0, ty])).collect::<Vec<_>>())}))
            }
        }
    }
}

/// NF-4 in small: write a temporary file next to the target, then replace the target.
fn write_atomically(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("~mdedit.tmp");
    std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, path)).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}
