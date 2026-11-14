//! The emit server: one JSON request per line on stdin, one JSON reply per line on stdout.
//!
//! It holds one document session and does for the TypeScript side what the Tauri commands of §7.3
//! do in the application, including the save to a real file (temporary file, then rename).
//!
//! | Request | Reply |
//! |---|---|
//! | `{cmd:"open", path, ansi, encoding?}` | `{detected, doc}` or, above 2 MiB, `{detected, text, dominant, exceptions}` |
//! | `{cmd:"new", path}` | `{detected, doc}` |
//! | `{cmd:"to_text", delta, probes?}` | `{text, dominant, exceptions, warnings, probes}` |
//! | `{cmd:"to_doc", text, exceptions, dominant, probes?}` | `{doc, probes, evicted}` |
//! | `{cmd:"map_unchanged", probes}` | `{probes}` (raw text unchanged since the last `to_text`) |
//! | `{cmd:"save", snapshot, save_as?, utf8?, overwrite?}` | `{status, chars?, encoding?, bom?, warnings, rebase?, evicted}` |
//!
//! Probes (§5.2): document positions `{path, offset}`, text positions `{line, col}`.

use mdedit_core::Generation;
use mdedit_core::session::{SaveOptions, SaveOutcome, Session};
use mdedit_core::{Delta, DocProbe, EncodingSpec, Eol, FidelityWarning, Snapshot, TextProbe};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::sync::Arc;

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
            Ok(request) => server.handle(&request).unwrap_or_else(|e| json!({"ok": false, "error": e}).into()),
            Err(e) => json!({"ok": false, "error": e.to_string()}).into(),
        }))
        .unwrap_or_else(|_| json!({"ok": false, "error": "the core panicked on this request"}).into())
        .to_line();
        let _ = stdout.write_all(reply.as_bytes());
        let _ = stdout.flush();
    }
}

/// A reply object, and the parsed document it carries as `doc`. The document is serialized directly into
/// the reply line, not first copied into a `serde_json::Value` (a 500 KB file is a million nodes).
struct Reply {
    fields: Value,
    doc: Option<Arc<Generation>>,
}

impl From<Value> for Reply {
    fn from(fields: Value) -> Reply {
        Reply { fields, doc: None }
    }
}

impl Reply {
    fn with_doc(fields: Value, doc: Arc<Generation>) -> Reply {
        Reply { fields, doc: Some(doc) }
    }

    /// The reply as one line of JSON, with its line ending.
    fn to_line(&self) -> String {
        let mut line = self.fields.to_string();
        if let Some(g) = &self.doc {
            line.pop(); // the closing brace of the object
            line.push_str(",\"doc\":");
            line.push_str(&serde_json::to_string(&g.doc).expect("a DocNode is always valid JSON"));
            line.push('}');
        }
        line.push('\n');
        line
    }
}

fn eol_exceptions(v: Option<&Value>) -> Vec<(u32, Eol)> {
    let items = v.and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    items.iter().filter_map(|e| Some((e.get(0)?.as_u64()? as u32, Eol::from_name(e.get(1)?.as_str()?)?))).collect()
}

fn exceptions_json(exceptions: &[(u32, Eol)]) -> Value {
    exceptions.iter().map(|(line, eol)| json!([line, eol.name()])).collect()
}

fn probes<T: serde::de::DeserializeOwned>(v: Option<&Value>) -> Result<Vec<T>, String> {
    v.map_or(Ok(Vec::new()), |v| serde_json::from_value(v.clone()).map_err(|e| format!("bad probes: {e}")))
}

fn warnings_json(warnings: &[FidelityWarning]) -> Value {
    warnings.iter().map(|w| json!({"block_path": w.block_path, "reason": w.reason})).collect()
}

impl Server {
    fn session(&mut self) -> Result<&mut Session, String> {
        self.session.as_mut().ok_or_else(|| "no document is open".to_string())
    }

    fn handle(&mut self, request: &Value) -> Result<Reply, String> {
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
                if let Some((text, exceptions)) = &opened.text {
                    reply["text"] = json!(text);
                    reply["dominant"] = json!(session.dominant.name());
                    reply["exceptions"] = exceptions_json(exceptions);
                }
                self.session = Some(session);
                Ok(Reply { fields: reply, doc: opened.doc })
            }
            "new" => {
                self.path = PathBuf::from(str_of("path").ok_or("new needs the path a save will write")?);
                let (session, opened) = Session::new_document();
                let reply = json!({"ok": true, "detected": {
                    "encoding": "utf-8", "bom": false, "eol": "CRLF", "mixed_eol": false, "lossy": false, "view": "formatted"}});
                self.session = Some(session);
                Ok(Reply { fields: reply, doc: opened.doc })
            }
            "to_text" => {
                let delta = Delta::from_json(request.get("delta").ok_or("to_text needs a delta")?)?;
                let probes: Vec<DocProbe> = probes(request.get("probes"))?;
                let out = self.session()?.to_text(&delta, &probes);
                Ok(json!({"ok": true, "text": out.text, "dominant": out.dominant.name(), "exceptions": exceptions_json(&out.exceptions), "warnings": warnings_json(&out.warnings), "probes": out.probes}).into())
            }
            "to_doc" => {
                let text = str_of("text").ok_or("to_doc needs the text")?;
                let dominant = str_of("dominant").and_then(Eol::from_name).ok_or("to_doc needs the dominant line ending")?;
                let probes: Vec<TextProbe> = probes(request.get("probes"))?;
                let out = self.session()?.to_doc(text, &eol_exceptions(request.get("exceptions")), dominant, &probes);
                Ok(Reply::with_doc(json!({"ok": true, "probes": out.probes, "evicted": out.evicted}), out.generation))
            }
            "map_unchanged" => {
                let probes: Vec<TextProbe> = probes(request.get("probes"))?;
                let mapped = self.session()?.map_unchanged(&probes).ok_or("no text was sent to the raw view")?;
                Ok(json!({"ok": true, "probes": mapped}).into())
            }
            "save" => self.save(request).map(Reply::from),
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
            SaveOutcome::Saved { bytes, warnings, rebase, passes, evicted } => {
                write_atomically(&path, &bytes)?;
                Ok(json!({"ok": true, "status": "saved", "encoding": session.encoding.label(), "bom": session.encoding.has_bom(),
                    "eol": session.dominant.name(), "warnings": warnings_json(&warnings), "passes": passes, "evicted": evicted,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reply_line_carries_the_document_as_json() {
        // The document is written straight into the line; it must read back as the same object as
        // the reply built through `serde_json::Value`.
        let mut arena = mdedit_core::SliceArena::new();
        let g = mdedit_core::parse(&mut arena, Arc::from("# T\n\n- [ ] a \"q\" \\ é\n- b\n\n| x |\n|---|\n| 1 |\n"));
        let fields = json!({"ok": true, "detected": {"view": "formatted"}});
        let line = Reply::with_doc(fields.clone(), g.clone()).to_line();
        assert!(line.ends_with("}\n") && line.matches('\n').count() == 1, "{line}");
        let mut expected = fields;
        expected["doc"] = serde_json::to_value(&g.doc).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&line).unwrap(), expected);
        assert_eq!(Reply::from(json!({"ok": false})).to_line(), "{\"ok\":false}\n");
    }
}
