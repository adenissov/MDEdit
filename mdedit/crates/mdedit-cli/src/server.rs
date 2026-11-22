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
//! | `{cmd:"convert_to_utf8"}` | `{converted}` (B9a: the next save writes the whole text as UTF-8; nothing is written now) |
//!
//! Probes (§5.2): document positions `{path, offset}`, text positions `{line, col}`.

use mdedit_core::Generation;
use mdedit_core::session::Session;
use mdedit_core::wire::{self, eol_exceptions, exceptions_json, warnings_json};
use mdedit_platform::fs::write_atomically;
use mdedit_core::{Delta, EncodingSpec, Eol};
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
                    "mixed_eol": session.mixed_eol, "lossy": session.lossy, "stray": session.stray, "view": if opened.raw_view { "raw" } else { "formatted" }}});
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
                    "encoding": "utf-8", "bom": false, "eol": "CRLF", "mixed_eol": false, "lossy": false, "stray": 0, "view": "formatted"}});
                self.session = Some(session);
                Ok(Reply { fields: reply, doc: opened.doc })
            }
            "to_text" => {
                let delta = Delta::from_json(request.get("delta").ok_or("to_text needs a delta")?)?;
                let probes = wire::doc_probes(request.get("probes"))?;
                let out = self.session()?.to_text(&delta, &probes);
                Ok(json!({"ok": true, "text": out.text, "dominant": out.dominant.name(), "exceptions": exceptions_json(&out.exceptions), "warnings": warnings_json(&out.warnings), "probes": out.probes}).into())
            }
            "to_doc" => {
                let text = str_of("text").ok_or("to_doc needs the text")?;
                let dominant = str_of("dominant").and_then(Eol::from_name).ok_or("to_doc needs the dominant line ending")?;
                let probes = wire::text_probes(request.get("probes"))?;
                let out = self.session()?.to_doc(text, &eol_exceptions(request.get("exceptions")), dominant, &probes);
                Ok(Reply::with_doc(json!({"ok": true, "probes": out.probes, "evicted": out.evicted}), out.generation))
            }
            "map_unchanged" => {
                let probes = wire::text_probes(request.get("probes"))?;
                let mapped = self.session()?.map_unchanged(&probes).ok_or("no text was sent to the raw view")?;
                Ok(json!({"ok": true, "probes": mapped}).into())
            }
            "save" => self.save(request).map(Reply::from),
            // "Convert to UTF-8" of the info bar (B9a, contract v1.4): nothing is written.
            "convert_to_utf8" => Ok(json!({"ok": true, "converted": self.session()?.convert_to_utf8()}).into()),
            // Paste (§6.7): Markdown text parsed into nodes without sids.
            "parse_fragment" => {
                let defs = mdedit_core::defs_of(str_of("defs").unwrap_or(""));
                let nodes = mdedit_core::parse_fragment(str_of("text").ok_or("parse_fragment needs the text")?, &defs);
                Ok(json!({"ok": true, "nodes": nodes}).into())
            }
            // Copy as Markdown (§6.7): copied blocks written in the document's style.
            "fragment_markdown" => {
                let delta = Delta::from_json(request.get("delta").ok_or("fragment_markdown needs a delta")?)?;
                Ok(json!({"ok": true, "text": self.session()?.fragment_text(&delta)}).into())
            }
            other => Err(format!("unknown command '{other}'")),
        }
    }

    fn save(&mut self, request: &Value) -> Result<Value, String> {
        let path = self.path.clone();
        let mut reply = wire::save(self.session()?, request, |bytes| {
            write_atomically(&path, bytes).map_err(|e| wire::WriteFailure { code: e.code, params: json!({"path": path.to_string_lossy(), "detail": e.detail}) })
        })?;
        reply["ok"] = json!(true);
        Ok(reply)
    }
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

    #[test]
    fn a_failed_write_leaves_the_session_as_it_was() {
        // Review F3: a Save As UTF-16 that cannot be written must not make the next plain save UTF-16.
        let dir = std::env::temp_dir().join(format!("mdedit-cli-f3-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.md");
        std::fs::write(&file, b"# T

text
").unwrap();
        let mut server = Server { session: None, path: PathBuf::new(), ansi: encoding_rs::WINDOWS_1252 };
        let open = json!({"cmd": "open", "path": file.to_string_lossy(), "ansi": "windows-1252"});
        assert!(server.handle(&open).unwrap().fields["ok"].as_bool().unwrap());
        let set_readonly = |on: bool| {
            let mut p = std::fs::metadata(&file).unwrap().permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            p.set_readonly(on);
            std::fs::set_permissions(&file, p).unwrap();
        };
        let edited = json!({"kind": "text", "text": "# T

edited
", "dominant": "LF", "exceptions": []});
        set_readonly(true);
        let failed = server.handle(&json!({"cmd": "save", "snapshot": edited, "save_as": "utf-16le"})).unwrap().fields;
        assert_eq!(failed["status"], "error");
        assert_eq!(std::fs::read(&file).unwrap(), b"# T

text
");
        set_readonly(false);
        let saved = server.handle(&json!({"cmd": "save", "snapshot": edited})).unwrap().fields;
        assert_eq!(saved["status"], "saved");
        assert_eq!(saved["encoding"], "utf-8");
        assert_eq!(std::fs::read(&file).unwrap(), b"# T

edited
");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}