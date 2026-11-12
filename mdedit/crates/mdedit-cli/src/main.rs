//! MDEdit developer tool (ARCHITECTURE §7.1, §13.3).
//!
//! `mdedit-cli emit-server` holds one document session and answers JSON lines on
//! stdin/stdout; it stands in for the application's session commands (§7.3:
//! `doc_payload`, `doc_to_text`, `text_to_doc`, `doc_save`, `doc_reload`) for the
//! TypeScript editor model in tests and the contest driver. It reads and writes the
//! document file itself, as the application does.
//! `mdedit-cli dump <file>` prints the parsed tree; `roundtrip <file>` checks P1.

use mdedit_core::session::{SaveRequest, SaveResult, Session, Snapshot};
use mdedit_core::text::{EncodingSpec, Eol};
use mdedit_core::{Node, parse};
use serde_json::{Value, json};
use std::io::{BufRead, Write};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("emit-server") => server(),
        Some("dump") => {
            let t = std::fs::read_to_string(&args[2]).expect("read");
            let g = parse(t.into(), 1);
            println!("{}", serde_json::to_string_pretty(&g.doc).unwrap());
            for (i, e) in g.entries.iter().enumerate() {
                println!("{i} {} parent={:?} prev={:?} lead={:?} body={:?} {:?}", e.kind, e.parent, e.prev, &g.text[e.lead_start..e.start], &g.text[e.start..e.end], e.hint);
            }
        }
        Some("time") => {
            let t = std::fs::read_to_string(&args[2]).expect("read");
            let s = std::time::Instant::now();
            let g = parse(t.clone().into(), 1);
            let p = s.elapsed();
            let j = serde_json::to_string(&g.doc).unwrap();
            println!("parse {p:?}, json {:?} ({} bytes)", s.elapsed() - p, j.len());
        }
        Some("regen") => {
            // P4: every top-level block written by Tier B
            let b = std::fs::read(&args[2]).expect("read");
            let s = Session::open(Some(&b), "windows-1252", None);
            let mut delta = s.gen_.doc.clone();
            delta.content = s.gen_.doc.content.iter().map(strip_sids).collect();
            let e = s.emit(&delta, None);
            println!("{:?}\n{:?}", e.text, e.warnings);
        }
        Some("roundtrip") => {
            let b = std::fs::read(&args[2]).expect("read");
            let mut s = Session::open(Some(&b), "windows-1252", None);
            let delta = open_all(&s.gen_.doc);
            match s.save(&Snapshot::Delta { delta, force_eol: None }, &SaveRequest::default()) {
                SaveResult::Saved { bytes, .. } if bytes == b => println!("ok"),
                r => {
                    if let SaveResult::Saved { bytes, .. } = r {
                        println!("DIFFERS: {:?}", String::from_utf8_lossy(&bytes));
                    }
                    std::process::exit(1)
                }
            }
        }
        _ => {
            eprintln!("usage: mdedit-cli <emit-server | dump FILE | roundtrip FILE>");
            std::process::exit(2);
        }
    }
}

fn strip_sids(n: &Node) -> Node {
    let mut c = n.clone();
    c.attrs.remove("sid");
    c.content = n.content.iter().map(strip_sids).collect();
    c
}

/// P3 no-op reassembly: every top-level block a separate `$keep`.
fn open_all(doc: &Node) -> Node {
    let mut d = doc.clone();
    d.content = doc.content.iter().map(|k| Node::new("$keep").with("sid", k.sid().unwrap())).collect();
    d
}

fn eol_of(v: &Value) -> Option<Eol> {
    v.as_str().and_then(Eol::from_name)
}

fn exceptions(v: &Value) -> Vec<(u32, Eol)> {
    v.as_array().map(|a| a.iter().filter_map(|x| Some((x.get(0)?.as_u64()? as u32, eol_of(x.get(1)?)?))).collect()).unwrap_or_default()
}

fn ex_json(ex: &[(u32, Eol)]) -> Value {
    Value::Array(ex.iter().map(|(l, e)| json!([l, e.name()])).collect())
}

fn snapshot(v: &Value) -> Result<Snapshot, String> {
    match v.get("kind").and_then(Value::as_str) {
        Some("delta") => Ok(Snapshot::Delta { delta: serde_json::from_value(v["delta"].clone()).map_err(|e| e.to_string())?, force_eol: eol_of(&v["force_eol"]) }),
        Some("text") => Ok(Snapshot::Text { text: v["text"].as_str().unwrap_or("").into(), exceptions: exceptions(&v["exceptions"]), dominant: eol_of(&v["dominant"]).unwrap_or(Eol::CrLf) }),
        _ => Err("bad snapshot".into()),
    }
}

fn server() {
    let mut session: Option<Session> = None;
    let mut path = String::new();
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(req) => std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handle(&req, &mut session, &mut path))).unwrap_or_else(|_| Err("panic in the core".into())),
            Err(e) => Err(format!("request is not JSON: {e}")),
        };
        let reply = reply.unwrap_or_else(|e| json!({"ok": false, "error": e}));
        if writeln!(out, "{reply}").and_then(|_| out.flush()).is_err() {
            break;
        }
    }
}

fn handle(req: &Value, session: &mut Option<Session>, path: &mut String) -> Result<Value, String> {
    let cmd = req["cmd"].as_str().unwrap_or("");
    if cmd == "open" || cmd == "reopen" {
        let forced = req["encoding"].as_str().map(|e| EncodingSpec::from_save_as(e).ok_or(format!("unknown encoding {e}"))).transpose()?;
        let forced = forced.map(|f| match f {
            EncodingSpec::Utf16 { big_endian, .. } => EncodingSpec::Utf16 { big_endian, bom: false },
            f => f,
        });
        if let Some(p) = req["path"].as_str() {
            *path = p.to_string();
        }
        let bytes = if req["new"].as_bool() == Some(true) { None } else { Some(std::fs::read(&*path).map_err(|e| e.to_string())?) };
        let bom_aware = forced.map(|f| match (f, bytes.as_deref()) {
            (EncodingSpec::Utf8 { .. }, Some(b)) if b.starts_with(&[0xEF, 0xBB, 0xBF]) => EncodingSpec::Utf8 { bom: true },
            (EncodingSpec::Utf16 { big_endian: false, .. }, Some(b)) if b.starts_with(&[0xFF, 0xFE]) => EncodingSpec::Utf16 { big_endian: false, bom: true },
            (EncodingSpec::Utf16 { big_endian: true, .. }, Some(b)) if b.starts_with(&[0xFE, 0xFF]) => EncodingSpec::Utf16 { big_endian: true, bom: true },
            (f, _) => f,
        });
        let s = Session::open(bytes.as_deref(), req["ansi"].as_str().unwrap_or("windows-1252"), bom_aware);
        let (text, ex) = Session::raw_text(&s.gen_.text, s.dominant);
        let r = json!({"ok": true, "detected": s.info(), "blocks": s.outline(), "doc": s.gen_.doc, "text": text, "exceptions": ex_json(&ex), "dominant": s.dominant.name()});
        *session = Some(s);
        return Ok(r);
    }
    let s = session.as_mut().ok_or("no document is open")?;
    match cmd {
        "to_text" => {
            let delta: Node = serde_json::from_value(req["delta"].clone()).map_err(|e| e.to_string())?;
            let force = eol_of(&req["force_eol"]);
            let e = s.emit(&delta, force);
            let dominant = force.unwrap_or(s.dominant);
            let (text, ex) = Session::raw_text(&e.text, dominant);
            Ok(json!({"ok": true, "text": text, "exceptions": ex_json(&ex), "dominant": dominant.name(), "warnings": e.warnings}))
        }
        "to_doc" => {
            let text = mdedit_core::assemble(req["text"].as_str().unwrap_or(""), &exceptions(&req["exceptions"]), eol_of(&req["dominant"]).unwrap_or(s.dominant));
            let g = s.parse_text(&text);
            Ok(json!({"ok": true, "doc": g.doc}))
        }
        "save" => {
            let snap = snapshot(&req["snapshot"])?;
            let save_as = req["save_as"].as_str().map(|e| EncodingSpec::from_save_as(e).ok_or(format!("unknown encoding {e}"))).transpose()?;
            let r = SaveRequest { save_as, utf8: req["utf8"].as_bool() == Some(true), confirm_lossy: req["confirm_lossy"].as_bool() == Some(true) };
            Ok(match s.save(&snap, &r) {
                SaveResult::Saved { bytes, warnings } => {
                    write_atomic(path, &bytes).map_err(|e| e.to_string())?;
                    json!({"ok": true, "status": "saved", "encoding": s.encoding.label(), "bom": s.encoding.bom(), "warnings": warnings})
                }
                SaveResult::NeedsEncodingChoice { chars, warnings } => {
                    json!({"ok": true, "status": "needs-encoding-choice", "chars": chars.iter().map(|c| c.to_string()).collect::<Vec<_>>(), "warnings": warnings})
                }
                SaveResult::NeedsLossyConfirm { warnings } => json!({"ok": true, "status": "needs-lossy-confirm", "warnings": warnings}),
            })
        }
        other => Err(format!("unknown command {other:?}")),
    }
}

/// Write to a temporary file in the same folder, then replace (NF-4).
fn write_atomic(path: &str, bytes: &[u8]) -> std::io::Result<()> {
    let p = std::path::Path::new(path);
    let tmp = p.with_extension("mdedit-tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, p)
}
