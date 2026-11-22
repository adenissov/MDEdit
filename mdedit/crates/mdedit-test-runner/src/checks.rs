//! The check evaluator: every check of TEST-CONTRACT §6.

use crate::case::{Case, Check, Input, Strength, step_saves};
use crate::diff;
use crate::encoding::{self, EncKind, Unit};
use crate::equiv;
use crate::protocol::{DiskReply, SaveReply};
use crate::session::Transcript;
use serde_json::{Value, json};

#[derive(Clone, Debug)]
pub struct CheckResult {
    pub index: usize,
    pub check: String,
    pub strength: Strength,
    pub after_step: Option<usize>,
    pub pass: bool,
    pub expected: Value,
    pub actual: Value,
    /// Diff excerpt or explanation (failures only).
    pub detail: Option<String>,
}

const SHOW_LIMIT: usize = 4000;

fn clip(s: &str) -> String {
    if s.chars().count() <= SHOW_LIMIT {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(SHOW_LIMIT).collect();
        t.push_str(&format!("... ({} chars in all)", s.chars().count()));
        t
    }
}

/// The encoding and BOM a save must write, by the contract's rules (B9):
/// the original encoding and BOM; Save As `E`; `answer: utf8` -> UTF-8 without
/// BOM; a new document -> UTF-8 without BOM; `reopen_with_encoding E` -> `E`.
/// `None` when the steps name an encoding the runner does not know.
pub fn model_encoding(case: &Case, upto: usize) -> Option<(EncKind, bool)> {
    let mut cur = match &case.input {
        Input::New => (EncKind::Utf8, false),
        Input::File { bytes, .. } => {
            let d = encoding::detect_b9(bytes, &case.system_ansi);
            (d.enc, d.bom)
        }
    };
    let mut before_save_as: Option<(EncKind, bool)> = None;
    for step in case.steps.iter().take(upto + 1) {
        let op = step.get("op").and_then(Value::as_str).unwrap_or("");
        let arg = |k: &str| step.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        match op {
            "save_as" => {
                before_save_as = Some(cur);
                cur = encoding::save_as_target(&arg("encoding"))?;
            }
            "answer" => match arg("choice").as_str() {
                "utf8" => {
                    cur = (EncKind::Utf8, false);
                    before_save_as = None;
                }
                "cancel" => {
                    if let Some(prev) = before_save_as.take() {
                        cur = prev;
                    }
                }
                _ => before_save_as = None,
            },
            "save" => before_save_as = None,
            "reopen_with_encoding" => {
                let k = EncKind::from_label(&arg("encoding")).or_else(|| encoding::save_as_target(&arg("encoding")).map(|x| x.0))?;
                let bom = case.input.bytes().map(|b| !k.bom().is_empty() && b.starts_with(k.bom())).unwrap_or(false);
                cur = (k, bom);
            }
            _ => {}
        }
    }
    Some(cur)
}

/// The written file as the runner reads it.
pub struct Output<'a> {
    pub reply: &'a SaveReply,
    pub bytes: Option<&'a [u8]>,
    /// Encoding used to decode and to encode `bytes` texts.
    pub enc: EncKind,
    /// Expected BOM (contract rules).
    pub expected_bom: bool,
    /// Decoded text without BOM (lossy).
    pub text: Option<String>,
    /// Effective encoding and BOM of the written file (bytes first, then the driver's report).
    pub actual_enc: Option<EncKind>,
    pub actual_bom: bool,
    pub notes: Vec<String>,
}

pub fn expected_encoding_for(case: &Case, target: usize) -> Option<(EncKind, bool)> {
    // the case's own output_encoding check for this save wins
    for c in &case.expect {
        if c.check == "output_encoding" && case.save_target(c).ok() == Some(target) {
            let k = c.raw.get("encoding").and_then(Value::as_str).and_then(EncKind::from_label);
            let b = c.raw.get("bom").and_then(Value::as_bool);
            if let (Some(k), Some(b)) = (k, b) {
                return Some((k, b));
            }
        }
    }
    model_encoding(case, target)
}

pub fn output_view<'a>(case: &Case, target: usize, reply: &'a SaveReply) -> Output<'a> {
    let mut notes = Vec::new();
    let reported = reply.encoding.as_deref().and_then(EncKind::from_label);
    let bytes = reply.written.as_deref();
    // effective encoding of the written file
    let (actual_enc, actual_bom) = match bytes {
        None => (None, false),
        Some(b) => match (encoding::sniff_bom(b), reported) {
            (Some(_), Some(r @ EncKind::Legacy(_))) if reply.bom != Some(true) => (Some(r), false),
            (Some(k), _) => (Some(k), true),
            (None, Some(r)) => (Some(r), false),
            (None, None) => {
                let d = encoding::detect_b9(b, &case.system_ansi);
                notes.push("the driver did not report the encoding; detected from the bytes".into());
                (Some(d.enc), false)
            }
        },
    };
    if let (Some(r), Some(a)) = (reported, actual_enc) {
        if r != a {
            notes.push(format!("driver reported {} but the bytes start with a {} BOM", r.label(), a.label()));
        }
    }
    if let (Some(rb), Some(_)) = (reply.bom, bytes) {
        if rb != actual_bom {
            notes.push(format!("driver reported bom: {rb}, the bytes say {actual_bom}"));
        }
    }
    let (enc, expected_bom) = match expected_encoding_for(case, target) {
        Some(x) => x,
        None => (actual_enc.unwrap_or(EncKind::Utf8), actual_bom),
    };
    let text = bytes.map(|b| {
        let body = if !enc.bom().is_empty() && b.starts_with(enc.bom()) { &b[enc.bom().len()..] } else { b };
        // v1.4 §6: the output is decoded as B9 and B9a would read it on open: a UTF-8 file that keeps
        // stray bytes is read with them as stray characters, and one that is neither UTF-8 nor B9a
        // (I > V) in the system code page (windows-1252 for utf-8), never as lossy UTF-8.
        match (enc, body.len() == b.len()) {
            (EncKind::Utf8, true) => encoding::detect_b9(body, &case.system_ansi).text,
            _ => encoding::decode(body, enc).0,
        }
    });
    Output { reply, bytes, enc, expected_bom, text, actual_enc, actual_bom, notes }
}

/// Lines of a file for `unchanged_except`: split in the encoding's code units;
/// a BOM is part of the first line's bytes.
pub fn file_lines(bytes: &[u8], enc: EncKind) -> Vec<&[u8]> {
    let bom = enc.bom();
    let has_bom = !bom.is_empty() && bytes.starts_with(bom);
    let body = if has_bom { &bytes[bom.len()..] } else { bytes };
    let mut lines: Vec<&[u8]> = encoding::split_lines(body, enc.unit()).into_iter().map(|(l, _)| l).collect();
    if has_bom {
        // re-attach the BOM to line 1 (the slices are contiguous in `bytes`)
        if let Some(first) = lines.first_mut() {
            *first = &bytes[..bom.len() + first.len()];
        } else {
            lines.push(&bytes[..bom.len()]);
        }
    }
    lines
}

fn input_encoding(case: &Case) -> EncKind {
    match &case.input {
        Input::New => EncKind::Utf8,
        Input::File { bytes, .. } => encoding::detect_b9(bytes, &case.system_ansi).enc,
    }
}

fn parse_ranges(v: &Value) -> Option<Vec<(usize, usize)>> {
    let a = v.as_array()?;
    let pair = |p: &Value| -> Option<(usize, usize)> {
        let q = p.as_array()?;
        if q.len() != 2 {
            return None;
        }
        Some((q[0].as_u64()? as usize, q[1].as_u64()? as usize))
    };
    if a.len() == 2 && a[0].is_u64() {
        return Some(vec![pair(v)?]);
    }
    a.iter().map(pair).collect()
}

fn expected_of(c: &Check) -> Value {
    let mut m = c.raw.as_object().cloned().unwrap_or_default();
    m.remove("check");
    m.remove("strength");
    m.remove("after_step");
    Value::Object(m)
}

pub fn evaluate(case: &Case, t: &Transcript) -> Vec<CheckResult> {
    case.expect.iter().map(|c| evaluate_one(case, t, c)).collect()
}

struct Verdict {
    pass: bool,
    actual: Value,
    detail: Option<String>,
}

fn fail(actual: Value, detail: impl Into<String>) -> Verdict {
    Verdict { pass: false, actual, detail: Some(detail.into()) }
}

fn verdict(pass: bool, actual: Value, detail: Option<String>) -> Verdict {
    Verdict { pass, actual, detail: if pass { None } else { detail } }
}

pub fn evaluate_one(case: &Case, t: &Transcript, c: &Check) -> CheckResult {
    let v = match c.check.as_str() {
        "detected" | "blocks" => open_check(case, t, c),
        "file_unchanged" => file_unchanged(case, t, c),
        "bytes_equal_input" | "bytes" | "unchanged_except" | "equivalent_to" | "contains" | "not_contains" | "matches"
        | "line_endings" | "status" | "fidelity_warning" | "output_encoding" => save_check(case, t, c),
        other => fail(Value::Null, format!("unknown check '{other}' (not in TEST-CONTRACT v1.2)")),
    };
    CheckResult {
        index: c.index,
        check: c.check.clone(),
        strength: c.strength,
        after_step: c.after_step,
        pass: v.pass,
        expected: expected_of(c),
        actual: v.actual,
        detail: v.detail,
    }
}

fn open_check(_case: &Case, t: &Transcript, c: &Check) -> Verdict {
    let open = match &t.open {
        Some(Ok(o)) => o,
        Some(Err(e)) => return fail(Value::Null, format!("open failed: {e}")),
        None => return fail(Value::Null, "the case was not opened"),
    };
    if c.check == "blocks" {
        let want: Vec<String> = c.raw.get("outline").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
        return match &open.blocks {
            None => fail(Value::Null, "the driver reported no blocks outline"),
            Some(got) => verdict(got == &want, json!(got), Some("outline differs".into())),
        };
    }
    // detected: every field the check names
    let mut bad = Vec::new();
    let mut actual = serde_json::Map::new();
    for (k, want) in c.raw.as_object().unwrap() {
        if matches!(k.as_str(), "check" | "strength" | "after_step") {
            continue;
        }
        let got = open.detected.get(k).cloned().unwrap_or(Value::Null);
        actual.insert(k.clone(), got.clone());
        let ok = match k.as_str() {
            "encoding" => match (want.as_str(), got.as_str()) {
                (Some(w), Some(g)) => encoding::same_encoding(w, g),
                _ => false,
            },
            _ => &got == want,
        };
        if !ok {
            bad.push(format!("{k}: expected {want}, got {got}"));
        }
    }
    verdict(bad.is_empty(), Value::Object(actual), Some(bad.join("; ")))
}

fn file_unchanged(case: &Case, t: &Transcript, c: &Check) -> Verdict {
    let point = case.disk_point(c).map(|n| n as i64).unwrap_or(-1);
    let reported = match t.disk.get(&point) {
        Some(Ok(d)) => d.clone(),
        Some(Err(e)) => return fail(Value::Null, format!("read_disk failed: {e}")),
        None => {
            let why = if point >= 0 { t.step(point as usize).err() } else { None };
            return fail(Value::Null, why.unwrap_or_else(|| "the disk was not read (execution stopped earlier)".into()));
        }
    };
    let ledger = t.ledger.get(&point).cloned().flatten();
    let input = case.input.bytes();
    let show = |d: &DiskReply| match d {
        DiskReply::Missing => json!({"exists": false}),
        DiskReply::Bytes(b) => json!({"exists": true, "bytes": b.len(), "equals_input": Some(b.as_slice()) == input}),
    };
    let disk_ok = match (&reported, input) {
        (DiskReply::Missing, None) => true,
        (DiskReply::Bytes(b), Some(i)) => b.as_slice() == i,
        _ => false,
    };
    let ledger_ok = ledger.as_deref() == input;
    let actual = json!({"driver_disk": show(&reported), "writes_reported_by_driver_leave_input": ledger_ok});
    let detail = if !disk_ok {
        "the file on disk does not hold the input bytes".to_string()
    } else {
        "the driver reported a write that replaced the input bytes, but reports the disk unchanged".to_string()
    };
    verdict(disk_ok && ledger_ok, actual, Some(detail))
}

fn save_check(case: &Case, t: &Transcript, c: &Check) -> Verdict {
    let target = match case.save_target(c) {
        Ok(n) => n,
        Err(e) => return fail(Value::Null, format!("case error: {e}")),
    };
    let reply = match t.step(target) {
        Ok(r) => r,
        Err(e) => return fail(Value::Null, e),
    };
    let Some(save) = &reply.save else {
        return fail(Value::Null, format!("step {target} ({}) returned no save result", crate::case::op_of(&case.steps[target])));
    };
    if c.check == "status" {
        let want = c.raw.get("value").and_then(Value::as_str).unwrap_or("");
        let mut ok = save.status.as_deref() == Some(want);
        let mut detail = format!("status {:?}, expected {want:?}", save.status);
        if let Some(chars) = c.raw.get("chars").and_then(Value::as_array) {
            let want_chars: Vec<String> = chars.iter().filter_map(|x| x.as_str().map(str::to_string)).collect();
            if save.chars.as_ref() != Some(&want_chars) {
                ok = false;
                detail = format!("{detail}; chars {:?}, expected {want_chars:?}", save.chars);
            }
        }
        return verdict(ok, json!({"value": save.status, "chars": save.chars}), Some(detail));
    }
    if c.check == "fidelity_warning" {
        // warnings reported by the target step or by any step since the previous save
        let prev_save = case.steps[..target].iter().rposition(step_saves).map(|p| p + 1).unwrap_or(0);
        let mut warnings = Vec::new();
        for i in prev_save..=target {
            if let Ok(r) = t.step(i) {
                warnings.extend(r.fidelity_warnings.iter().cloned());
            }
        }
        let want = c.raw.get("value").and_then(Value::as_bool).unwrap_or(false);
        let got = !warnings.is_empty();
        return verdict(got == want, json!({"value": got, "warnings": warnings}), Some(format!("fidelity warning reported: {got}, expected {want}")));
    }
    let out = output_view(case, target, save);
    let Some(bytes) = out.bytes else {
        return fail(json!({"status": save.status, "written": null}), format!("nothing was written by step {target} (status {:?})", save.status));
    };
    let text = out.text.clone().unwrap_or_default();
    let notes = if out.notes.is_empty() { None } else { Some(out.notes.join("; ")) };
    let with_notes = |d: String| match &notes {
        Some(n) => format!("{d}\n(note: {n})"),
        None => d,
    };
    match c.check.as_str() {
        "bytes_equal_input" => match case.input.bytes() {
            None => fail(Value::Null, "a new document has no input bytes"),
            Some(input) => {
                let ok = bytes == input;
                verdict(ok, json!({"bytes": bytes.len(), "text": clip(&text)}), Some(with_notes(byte_difference(input, bytes))))
            }
        },
        "bytes" => {
            let want: Result<Vec<u8>, String> = if let Some(b) = c.raw.get("base64").and_then(Value::as_str) {
                crate::protocol::unb64(b)
            } else if let Some(s) = c.raw.get("text").and_then(Value::as_str) {
                encoding::encode_with_bom(s, out.enc, out.expected_bom)
                    .map_err(|bad| format!("the expected text cannot be encoded in {} (characters {bad:?})", out.enc.label()))
            } else {
                Err("bytes check without text or base64".into())
            };
            match want {
                Err(e) => fail(Value::Null, format!("case error: {e}")),
                Ok(w) => {
                    let ok = bytes == w.as_slice();
                    verdict(ok, json!({"text": clip(&text), "bytes": bytes.len()}), Some(with_notes(byte_difference(&w, bytes))))
                }
            }
        }
        "unchanged_except" => {
            let Some(input) = case.input.bytes() else { return fail(Value::Null, "a new document has no input lines") };
            let Some(ranges) = c.raw.get("lines").and_then(parse_ranges) else {
                return fail(Value::Null, "case error: lines must be [from, to] or [[a, b], ...]");
            };
            let a = file_lines(input, input_encoding(case));
            let b = file_lines(bytes, out.enc);
            let r = diff::unchanged_except(&a, &b, &ranges);
            verdict(r.pass, json!({"minimal_line_diff": r.distance, "output_lines": b.len()}), Some(with_notes(r.excerpt)))
        }
        "equivalent_to" => {
            let want = c.raw.get("markdown").and_then(Value::as_str).unwrap_or("");
            let e = equiv::equivalent(&text, want);
            let detail = if !e.front_matter_equal {
                format!("front matter differs:\n  output: {:?}\n  target: {:?}", e.output_fm, e.target_fm)
            } else {
                equiv::first_difference(&e.output_html, &e.target_html)
            };
            verdict(e.pass, json!({"text": clip(&text), "html": clip(&e.output_html), "target_html": clip(&e.target_html)}), Some(with_notes(detail)))
        }
        "contains" | "not_contains" => {
            let want = c.raw.get("text").and_then(Value::as_str).unwrap_or("");
            let has = text.contains(want);
            let ok = if c.check == "contains" { has } else { !has };
            verdict(ok, json!({"text": clip(&text)}), Some(with_notes(format!("output {} {:?}", if has { "contains" } else { "does not contain" }, want))))
        }
        "matches" => {
            let pat = c.raw.get("regex").and_then(Value::as_str).unwrap_or("");
            match regress::Regex::new(pat) {
                Err(e) => fail(Value::Null, format!("case error: invalid ECMAScript regex: {e}")),
                Ok(re) => {
                    let ok = re.find(&text).is_some();
                    verdict(ok, json!({"text": clip(&text)}), Some(with_notes(format!("no match for /{pat}/"))))
                }
            }
        }
        "line_endings" => {
            let want: Vec<String> = c.raw.get("sequence").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
            let got: Vec<String> = encoding::line_endings(&text).into_iter().map(|e| e.name().to_string()).collect();
            let ok = got == want;
            let p = got.iter().zip(&want).take_while(|(a, b)| a == b).count();
            verdict(ok, json!(got), Some(with_notes(format!("line endings differ from line {} on ({} lines, expected {})", p + 1, got.len(), want.len()))))
        }
        "output_encoding" => {
            let want_enc = c.raw.get("encoding").and_then(Value::as_str).unwrap_or("");
            let want_bom = c.raw.get("bom").and_then(Value::as_bool).unwrap_or(false);
            let enc_ok = out.actual_enc.map(|a| EncKind::from_label(want_enc) == Some(a)).unwrap_or(false);
            let ok = enc_ok && out.actual_bom == want_bom;
            let actual = json!({"encoding": out.actual_enc.map(|e| e.label()), "bom": out.actual_bom, "reported_encoding": save.encoding, "reported_bom": save.bom});
            verdict(ok, actual, Some(with_notes(format!("written as {:?} bom {}, expected {want_enc} bom {want_bom}", out.actual_enc.map(|e| e.label()), out.actual_bom))))
        }
        _ => unreachable!(),
    }
}

/// Where two byte strings first differ.
pub fn byte_difference(want: &[u8], got: &[u8]) -> String {
    let p = want.iter().zip(got).take_while(|(a, b)| a == b).count();
    let from = p.saturating_sub(40);
    let show = |b: &[u8]| diff::show_line(&b[from.min(b.len())..(p + 60).min(b.len())]);
    format!(
        "bytes differ at offset {p} (expected {} bytes, got {}):\n  expected: {}\n  got:      {}",
        want.len(),
        got.len(),
        show(want),
        show(got)
    )
}

/// Line splitting helper for other modules.
pub fn lines_of(bytes: &[u8], unit: Unit) -> Vec<&[u8]> {
    encoding::split_lines(bytes, unit).into_iter().map(|(l, _)| l).collect()
}
