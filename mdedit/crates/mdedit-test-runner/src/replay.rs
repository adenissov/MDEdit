//! The replay driver: answers from canned outputs taken from a case's own
//! expectations. It proves the evaluator (and the suite's consistency)
//! without any real implementation: for a case with a `bytes` check, the
//! expected bytes must pass every `must` check of the case.
//!
//! In-process ([`ReplayDriver`]) for unit tests, and as a protocol server
//! ([`serve`], `mdedit-test-runner replay-driver --cases <dir>`) to exercise
//! the child-process path end to end.

use crate::case::{Case, Input, step_saves};
use crate::checks;
use crate::encoding;
use crate::protocol::{self, DiskReply, Driver, DriverError, OpenReply, OpenRequest, PROTOCOL, SaveReply, StepReply};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::time::Instant;

/// What the replay driver answers for one case.
#[derive(Clone, Debug, Default)]
pub struct Canned {
    pub detected: serde_json::Map<String, Value>,
    pub blocks: Option<Vec<String>>,
    pub saves: HashMap<usize, SaveReply>,
    pub warnings: HashMap<usize, Vec<String>>,
    /// Saves whose written bytes the case does not fix (no `bytes`, no `bytes_equal_input`).
    pub unknown: Vec<usize>,
}

pub fn canned(case: &Case) -> Canned {
    let mut c = Canned::default();
    // open result: the fields the case checks, completed from the reference B9
    if let Input::File { bytes, .. } = &case.input {
        let d = encoding::detect_b9(bytes, &case.system_ansi);
        let eols = encoding::line_endings(&d.text);
        let kinds: std::collections::HashSet<_> = eols.iter().filter(|e| **e != encoding::Eol::None).collect();
        c.detected.insert("encoding".into(), json!(d.enc.label()));
        c.detected.insert("bom".into(), json!(d.bom));
        c.detected.insert("lossy".into(), json!(d.lossy));
        c.detected.insert("stray".into(), json!(d.stray));
        c.detected.insert("eol".into(), json!(encoding::dominant_eol(&d.text).name()));
        c.detected.insert("mixed_eol".into(), json!(kinds.len() > 1));
        c.detected.insert("view".into(), json!(if bytes.len() > 2_097_152 { "raw" } else { "formatted" }));
    }
    for e in &case.expect {
        match e.check.as_str() {
            "detected" => {
                for (k, v) in e.raw.as_object().unwrap() {
                    if !matches!(k.as_str(), "check" | "strength" | "after_step") {
                        c.detected.insert(k.clone(), v.clone());
                    }
                }
            }
            "blocks" => {
                c.blocks = e.raw.get("outline").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
            }
            _ => {}
        }
    }
    for (i, step) in case.steps.iter().enumerate() {
        if !step_saves(step) {
            continue;
        }
        let targets: Vec<&crate::case::Check> = case.expect.iter().filter(|e| case.save_target(e).ok() == Some(i)).collect();
        let status_check = targets.iter().find(|e| e.check == "status");
        let status = status_check.and_then(|e| e.raw.get("value").and_then(Value::as_str)).unwrap_or("saved").to_string();
        let chars = status_check.and_then(|e| e.raw.get("chars")).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect());
        let (enc, bom) = checks::expected_encoding_for(case, i).unwrap_or((encoding::EncKind::Utf8, false));
        let mut written = None;
        if status == "saved" {
            // prefer exact base64, then must over should
            let mut bytes_checks: Vec<&&crate::case::Check> = targets.iter().filter(|e| e.check == "bytes").collect();
            bytes_checks.sort_by_key(|e| (e.raw.get("base64").is_none(), e.strength));
            if let Some(b) = bytes_checks.first() {
                written = if let Some(s) = b.raw.get("base64").and_then(Value::as_str) {
                    protocol::unb64(s).ok()
                } else {
                    b.raw.get("text").and_then(Value::as_str).and_then(|t| encoding::encode_with_bom(t, enc, bom).ok())
                };
            } else if targets.iter().any(|e| e.check == "bytes_equal_input") {
                written = case.input.bytes().map(<[u8]>::to_vec);
            }
            if written.is_none() {
                c.unknown.push(i);
            }
        }
        let warn = targets.iter().any(|e| e.check == "fidelity_warning" && e.raw.get("value").and_then(Value::as_bool) == Some(true));
        if warn {
            c.warnings.insert(i, vec!["replay: canned fidelity warning".into()]);
        }
        c.saves.insert(i, SaveReply { status: Some(status), chars, written, encoding: Some(enc.label()), bom: Some(bom) });
    }
    c
}

/// In-process replay driver for one case (or with replaced canned outputs, for mutation tests).
pub struct ReplayDriver {
    pub canned: Canned,
    input: Option<Vec<u8>>,
    disk: Option<Vec<u8>>,
}

impl ReplayDriver {
    pub fn for_case(case: &Case) -> Self {
        Self::with(canned(case))
    }
    pub fn with(canned: Canned) -> Self {
        ReplayDriver { canned, input: None, disk: None }
    }
}

impl Driver for ReplayDriver {
    fn begin_case(&mut self, _: Instant) -> Result<(), DriverError> {
        Ok(())
    }
    fn open(&mut self, req: &OpenRequest, _: Instant) -> Result<OpenReply, DriverError> {
        self.input = req.bytes.clone();
        self.disk = req.bytes.clone();
        Ok(OpenReply { detected: self.canned.detected.clone(), blocks: self.canned.blocks.clone() })
    }
    fn step(&mut self, index: usize, _: &Value, _: Instant) -> Result<StepReply, DriverError> {
        let save = self.canned.saves.get(&index).cloned();
        if let Some(Some(w)) = save.as_ref().map(|s| s.written.clone()) {
            self.disk = Some(w);
        }
        Ok(StepReply { save, fidelity_warnings: self.canned.warnings.get(&index).cloned().unwrap_or_default() })
    }
    fn read_disk(&mut self, _: Instant) -> Result<DiskReply, DriverError> {
        Ok(match &self.disk {
            None => DiskReply::Missing,
            Some(b) => DiskReply::Bytes(b.clone()),
        })
    }
}

/// The replay driver as a protocol server on stdin/stdout. Cases are found
/// by their input, simulated code page and steps (the protocol carries no case ID).
pub fn serve(cases: &[Case], input: impl BufRead, mut output: impl Write) -> std::io::Result<()> {
    let mut candidates: Vec<usize> = Vec::new();
    let mut disk: Option<Vec<u8>> = None;
    let reply = |v: Value, out: &mut dyn Write| -> std::io::Result<()> {
        writeln!(out, "{}", serde_json::to_string(&v).unwrap())?;
        out.flush()
    };
    let canned_of: Vec<std::cell::OnceCell<Canned>> = cases.iter().map(|_| std::cell::OnceCell::new()).collect();
    let get = |i: usize| canned_of[i].get_or_init(|| canned(&cases[i]));
    for line in input.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let msg: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                eprintln!("replay-driver: bad request: {e}");
                continue;
            }
        };
        match msg.get("type").and_then(Value::as_str).unwrap_or("") {
            "hello" => reply(json!({"type":"hello","protocol":PROTOCOL,"name":"replay","version":env!("CARGO_PKG_VERSION")}), &mut output)?,
            "reset" => {
                candidates.clear();
                disk = None;
                reply(json!({"type":"reset_ok"}), &mut output)?
            }
            "shutdown" => break,
            "open" => {
                let inp = &msg["input"];
                let bytes = if inp["kind"] == "new" { None } else { inp["base64"].as_str().and_then(|b| protocol::unb64(b).ok()) };
                let ansi = msg["system_ansi"].as_str().unwrap_or("windows-1252").to_string();
                // Cases with the same bytes can differ in the file name only (contract v1.6 B19).
                let name = inp["file_name"].as_str().unwrap_or("doc.md");
                let same_name = |c: &Case| match &c.input {
                    Input::File { file_name, .. } => file_name == name,
                    Input::New => true,
                };
                candidates = cases
                    .iter()
                    .enumerate()
                    .filter(|(_, c)| c.input.bytes().map(<[u8]>::to_vec) == bytes && c.system_ansi == ansi && same_name(c))
                    .map(|(i, _)| i)
                    .collect();
                disk = bytes;
                match candidates.first() {
                    None => reply(json!({"type":"opened","ok":false,"error":"replay: no case has this input"}), &mut output)?,
                    Some(&i) => {
                        let c = get(i);
                        reply(json!({"type":"opened","ok":true,"detected":c.detected,"blocks":c.blocks}), &mut output)?
                    }
                }
            }
            "step" => {
                let idx = msg["index"].as_u64().unwrap_or(0) as usize;
                let step = &msg["step"];
                candidates.retain(|&i| cases[i].steps.get(idx) == Some(step));
                match candidates.first() {
                    None => reply(json!({"type":"step_result","index":idx,"ok":false,"error":"replay: no case has this step"}), &mut output)?,
                    Some(&i) => {
                        let c = get(i);
                        let save = c.saves.get(&idx).map(|s| {
                            if let Some(w) = &s.written {
                                disk = Some(w.clone());
                            }
                            json!({"status": s.status, "chars": s.chars, "written": s.written.as_ref().map(|w| protocol::b64(w)), "encoding": s.encoding, "bom": s.bom})
                        });
                        let w = c.warnings.get(&idx).cloned().unwrap_or_default();
                        reply(json!({"type":"step_result","index":idx,"ok":true,"save":save,"fidelity_warnings":w}), &mut output)?
                    }
                }
            }
            "read_disk" => match &disk {
                None => reply(json!({"type":"disk","exists":false}), &mut output)?,
                Some(b) => reply(json!({"type":"disk","exists":true,"base64":protocol::b64(b)}), &mut output)?,
            },
            other => {
                eprintln!("replay-driver: unknown request type {other:?}");
                reply(json!({"type":"error","error":format!("unknown request {other:?}")}), &mut output)?
            }
        }
    }
    Ok(())
}
