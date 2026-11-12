//! Targeted tests of every check of TEST-CONTRACT §6 with known-good and
//! known-bad outputs, driven through the replay driver with hand-made answers.

use mdedit_test_runner::case::{self, Case};
use mdedit_test_runner::protocol::{DiskReply, Driver, DriverError, OpenReply, OpenRequest, SaveReply, StepReply};
use mdedit_test_runner::report::{self, CaseReport};
use mdedit_test_runner::session;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::Path;
use std::time::{Duration, Instant};

/// A scripted driver: canned open result, per-step answers, its own disk.
#[derive(Default, Clone)]
struct Script {
    detected: serde_json::Map<String, Value>,
    blocks: Option<Vec<String>>,
    steps: HashMap<usize, Result<StepReply, String>>,
    disk_override: Option<DiskReply>,
}

struct ScriptDriver {
    s: Script,
    disk: Option<Vec<u8>>,
}

impl Driver for ScriptDriver {
    fn begin_case(&mut self, _: Instant) -> Result<(), DriverError> {
        Ok(())
    }
    fn open(&mut self, r: &OpenRequest, _: Instant) -> Result<OpenReply, DriverError> {
        self.disk = r.bytes.clone();
        Ok(OpenReply { detected: self.s.detected.clone(), blocks: self.s.blocks.clone() })
    }
    fn step(&mut self, i: usize, _: &Value, _: Instant) -> Result<StepReply, DriverError> {
        match self.s.steps.get(&i).cloned().unwrap_or(Ok(StepReply::default())) {
            Ok(r) => {
                if let Some(Some(w)) = r.save.as_ref().map(|s| s.written.clone()) {
                    self.disk = Some(w);
                }
                Ok(r)
            }
            Err(e) => Err(DriverError::Refused(e)),
        }
    }
    fn read_disk(&mut self, _: Instant) -> Result<DiskReply, DriverError> {
        if let Some(d) = &self.s.disk_override {
            return Ok(d.clone());
        }
        Ok(match &self.disk {
            Some(b) => DiskReply::Bytes(b.clone()),
            None => DiskReply::Missing,
        })
    }
}

fn mk_case(v: Value) -> Case {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../3-tests/suite");
    case::parse_case(&v, &root, "test", Path::new("test.json")).unwrap()
}

fn saved(bytes: &[u8], enc: &str, bom: bool) -> StepReply {
    StepReply {
        save: Some(SaveReply { status: Some("saved".into()), chars: None, written: Some(bytes.to_vec()), encoding: Some(enc.into()), bom: Some(bom) }),
        fidelity_warnings: vec![],
    }
}

fn run(c: &Case, s: Script) -> CaseReport {
    let mut d = ScriptDriver { s, disk: None };
    let t = session::run_case(&mut d, c, Duration::from_secs(10));
    report::case_report(c, &t)
}

/// Verdicts of the case's checks, in order.
fn verdicts(c: &Case, s: Script) -> Vec<bool> {
    run(c, s).checks.iter().map(|x| x.pass).collect()
}

fn one_save(input: Value, checks: Value, out: StepReply) -> Vec<bool> {
    let c = mk_case(json!({"id":"T-X-001","input":input,"steps":[{"op":"replace","select":"a","with":"b"},{"op":"save"}],"expect":checks}));
    let mut s = Script::default();
    s.steps.insert(1, Ok(out));
    verdicts(&c, s)
}

#[test]
fn bytes_equal_input() {
    let chk = json!([{"check":"bytes_equal_input","strength":"must"}]);
    assert_eq!(one_save(json!({"text":"a\r\n"}), chk.clone(), saved(b"a\r\n", "utf-8", false)), [true]);
    assert_eq!(one_save(json!({"text":"a\r\n"}), chk, saved(b"a\n", "utf-8", false)), [false]);
}

#[test]
fn bytes_text_uses_the_file_encoding_and_bom() {
    let chk = json!([{"check":"bytes","text":"b\n","strength":"must"}]);
    // UTF-8 with BOM: the text excludes the BOM; the written file must carry it
    let bom_in = json!({"base64": "77u/YQo="}); // EF BB BF 'a' '\n'
    assert_eq!(one_save(bom_in.clone(), chk.clone(), saved(b"\xEF\xBB\xBFb\n", "utf-8", true)), [true]);
    assert_eq!(one_save(bom_in, chk.clone(), saved(b"b\n", "utf-8", false)), [false]);
    // UTF-16 LE with BOM
    let le_in = json!({"base64": "//5hAAoA"}); // FF FE 'a' 0 '\n' 0
    assert_eq!(one_save(le_in.clone(), chk.clone(), saved(b"\xFF\xFEb\x00\n\x00", "utf-16le", true)), [true]);
    assert_eq!(one_save(le_in, chk, saved(b"b\n", "utf-8", false)), [false]);
    // windows-1252: the expected text is encoded in windows-1252
    let chk = json!([{"check":"bytes","text":"café!\n","strength":"must"}]);
    let w_in = json!({"base64": "Y2Fm6Qo="}); // "caf\xE9\n"
    assert_eq!(one_save(w_in.clone(), chk.clone(), saved(b"caf\xE9!\n", "windows-1252", false)), [true]);
    // the same text in UTF-8, even if the driver claims UTF-8, is not the right file
    assert_eq!(one_save(w_in, chk, saved("café!\n".as_bytes(), "utf-8", false)), [false]);
    // base64: exact bytes
    let chk = json!([{"check":"bytes","base64":"Yg==","strength":"must"}]);
    assert_eq!(one_save(json!({"text":"a"}), chk.clone(), saved(b"b", "utf-8", false)), [true]);
    assert_eq!(one_save(json!({"text":"a"}), chk, saved(b"b\n", "utf-8", false)), [false]);
}

#[test]
fn unchanged_except_with_bom_and_endings() {
    let chk = json!([{"check":"unchanged_except","lines":[2,2],"strength":"must"}]);
    let input = json!({"base64": "77u/YQ0KYg0KYw0K"}); // BOM a CRLF b CRLF c CRLF
    assert_eq!(one_save(input.clone(), chk.clone(), saved(b"\xEF\xBB\xBFa\r\nB\r\nc\r\n", "utf-8", true)), [true]);
    // the BOM belongs to line 1, which is outside the range
    assert_eq!(one_save(input.clone(), chk.clone(), saved(b"a\r\nB\r\nc\r\n", "utf-8", false)), [false]);
    // a line ending outside the range changed
    assert_eq!(one_save(input.clone(), chk.clone(), saved(b"\xEF\xBB\xBFa\r\nB\r\nc\n", "utf-8", true)), [false]);
    // several ranges
    let chk2 = json!([{"check":"unchanged_except","lines":[[1,1],[3,3]],"strength":"must"}]);
    assert_eq!(one_save(input.clone(), chk2.clone(), saved(b"\xEF\xBB\xBFA\r\nb\r\nC\r\n", "utf-8", true)), [true]);
    assert_eq!(one_save(input, chk2, saved(b"\xEF\xBB\xBFA\r\nB\r\nC\r\n", "utf-8", true)), [false]);
    // UTF-16: lines are code units, not bytes
    let le = |s: &str| -> Vec<u8> { [0xFF, 0xFE].into_iter().chain(s.encode_utf16().flat_map(|u| u.to_le_bytes())).collect() };
    let input = json!({"base64": mdedit_test_runner::protocol::b64(&le("a\nb\nc\n"))});
    assert_eq!(one_save(input.clone(), chk.clone(), saved(&le("a\nX\nc\n"), "utf-16le", true)), [true]);
    assert_eq!(one_save(input, chk, saved(&le("a\nX\nC\n"), "utf-16le", true)), [false]);
}

#[test]
fn equivalent_to_contains_matches() {
    let chk = json!([
        {"check":"equivalent_to","markdown":"# T\n\nb *x*\n","strength":"must"},
        {"check":"contains","text":"b _x_","strength":"must"},
        {"check":"not_contains","text":"*x*","strength":"must"},
        {"check":"matches","regex":"^# T\\r\\n\\r\\nb _x_\\r\\n$","strength":"must"},
        {"check":"matches","regex":"(?<=b )_x_(?=\\r)","strength":"must"},
    ]);
    let input = json!({"text":"# T\r\n\r\na _x_\r\n"});
    assert_eq!(one_save(input.clone(), chk.clone(), saved(b"# T\r\n\r\nb _x_\r\n", "utf-8", false)), [true; 5]);
    assert_eq!(one_save(input.clone(), chk.clone(), saved(b"# T\r\n\r\nb *x*\r\n", "utf-8", false)), [true, false, false, false, false]);
    assert_eq!(one_save(input, chk, saved(b"T\r\n\r\nb _x_\r\n\r\n", "utf-8", false)), [false, true, true, false, true]);
    // ECMAScript: without the m flag, $ matches only at the very end
    let chk = json!([{"check":"matches","regex":"a$","strength":"must"}]);
    assert_eq!(one_save(json!({"text":"a"}), chk.clone(), saved(b"xa\n", "utf-8", false)), [false]);
    assert_eq!(one_save(json!({"text":"a"}), chk, saved(b"xa", "utf-8", false)), [true]);
    // contains on a windows-1252 file decodes in windows-1252
    let chk = json!([{"check":"contains","text":"café €","strength":"must"}]);
    assert_eq!(one_save(json!({"base64":"Y2Fm6Qo="}), chk.clone(), saved(b"caf\xE9 \x80\n", "windows-1252", false)), [true]);
    assert_eq!(one_save(json!({"base64":"Y2Fm6Qo="}), chk, saved("café €\n".as_bytes(), "utf-8", false)), [false]);
}

#[test]
fn line_endings_check() {
    let chk = json!([{"check":"line_endings","sequence":["CRLF","LF","CR","none"],"strength":"must"}]);
    assert_eq!(one_save(json!({"text":"a"}), chk.clone(), saved(b"a\r\nb\nc\rd", "utf-8", false)), [true]);
    assert_eq!(one_save(json!({"text":"a"}), chk.clone(), saved(b"a\r\nb\nc\rd\n", "utf-8", false)), [false]);
    assert_eq!(one_save(json!({"text":"a"}), chk, saved(b"a\nb\nc\rd", "utf-8", false)), [false]);
    let chk = json!([{"check":"line_endings","sequence":[],"strength":"must"}]);
    assert_eq!(one_save(json!({"text":"a"}), chk, saved(b"", "utf-8", false)), [true]);
}

#[test]
fn status_chars_and_after_step() {
    let c = mk_case(json!({"id":"T-X-002","input":{"base64":"Y2Fm6Qo="},"steps":[{"op":"replace","select":"caf","with":"→Ω→"},{"op":"save"},{"op":"answer","choice":"utf8"}],
        "expect":[{"check":"status","value":"needs-encoding-choice","chars":["→","Ω"],"after_step":1,"strength":"must"},
                  {"check":"status","value":"saved","strength":"must"},
                  {"check":"file_unchanged","after_step":1,"strength":"must"},
                  {"check":"output_encoding","encoding":"utf-8","bom":false,"strength":"must"}]}));
    let need = |chars: Vec<&str>| StepReply {
        save: Some(SaveReply { status: Some("needs-encoding-choice".into()), chars: Some(chars.into_iter().map(String::from).collect()), written: None, encoding: None, bom: None }),
        fidelity_warnings: vec![],
    };
    let mut s = Script::default();
    s.steps.insert(1, Ok(need(vec!["→", "Ω"])));
    s.steps.insert(2, Ok(saved("→Ωé\n".as_bytes(), "utf-8", false)));
    assert_eq!(verdicts(&c, s.clone()), [true, true, true, true]);
    // wrong order of chars
    s.steps.insert(1, Ok(need(vec!["Ω", "→"])));
    assert_eq!(verdicts(&c, s.clone())[0], false);
    // a save that writes although it asks: the file changed after step 1
    let mut w = need(vec!["→", "Ω"]);
    w.save.as_mut().unwrap().written = Some(b"x".to_vec());
    s.steps.insert(1, Ok(w));
    assert_eq!(verdicts(&c, s.clone())[2], false);
    // ... even if the driver claims the disk is unchanged
    s.disk_override = Some(DiskReply::Bytes(b"caf\xE9\n".to_vec()));
    assert_eq!(verdicts(&c, s.clone())[2], false);
    // UTF-8 written with a BOM: output_encoding fails
    let mut s = Script::default();
    s.steps.insert(1, Ok(need(vec!["→", "Ω"])));
    s.steps.insert(2, Ok(saved("\u{feff}→Ωé\n".as_bytes(), "utf-8", false)));
    assert_eq!(verdicts(&c, s), [true, true, true, false]);
}

#[test]
fn file_unchanged_for_a_new_document() {
    let c = mk_case(json!({"id":"T-X-003","input":{"new":true},"steps":[{"op":"type","at":"caret","text":"€"},{"op":"save"}],
        "expect":[{"check":"file_unchanged","after_step":0,"strength":"must"},{"check":"file_unchanged","strength":"must"}]}));
    let mut s = Script::default();
    s.steps.insert(1, Ok(saved(b"x\r\n", "utf-8", false)));
    assert_eq!(verdicts(&c, s), [true, false]);
}

#[test]
fn fidelity_warning_window() {
    let c = mk_case(json!({"id":"T-X-004","input":{"text":"a\n"},"steps":[{"op":"replace","select":"a","with":"b"},{"op":"save"},{"op":"replace","select":"b","with":"c"},{"op":"save"}],
        "expect":[{"check":"fidelity_warning","value":true,"strength":"must"},{"check":"fidelity_warning","value":false,"after_step":1,"strength":"must"}]}));
    let mut s = Script::default();
    s.steps.insert(1, Ok(saved(b"b\n", "utf-8", false)));
    let mut w = StepReply::default();
    w.fidelity_warnings = vec!["heading break".into()];
    s.steps.insert(2, Ok(w)); // reported by the edit step after the first save
    s.steps.insert(3, Ok(saved(b"c\n", "utf-8", false)));
    assert_eq!(verdicts(&c, s.clone()), [true, true]);
    // reported before the first save: counts for that save only
    let mut s2 = s.clone();
    s2.steps.insert(2, Ok(StepReply::default()));
    let mut w0 = StepReply::default();
    w0.fidelity_warnings = vec!["x".into()];
    s2.steps.insert(0, Ok(w0));
    assert_eq!(verdicts(&c, s2), [false, false]);
}

#[test]
fn detected_and_blocks() {
    let c = mk_case(json!({"id":"T-X-005","input":{"text":"# a\n"},"steps":[],
        "expect":[{"check":"detected","encoding":"utf-16le","bom":true,"eol":"LF","strength":"must"},
                  {"check":"blocks","outline":["heading:1","paragraph"],"strength":"must"}]}));
    let mut s = Script::default();
    s.detected.insert("encoding".into(), json!("UTF-16LE"));
    s.detected.insert("bom".into(), json!(true));
    s.detected.insert("eol".into(), json!("LF"));
    s.blocks = Some(vec!["heading:1".into(), "paragraph".into()]);
    assert_eq!(verdicts(&c, s.clone()), [true, true]);
    s.detected.remove("eol");
    s.blocks = Some(vec!["heading:1".into()]);
    assert_eq!(verdicts(&c, s.clone()), [false, false]);
    s.detected.insert("eol".into(), json!("CRLF"));
    assert_eq!(verdicts(&c, s), [false, false]);
}

#[test]
fn a_refused_step_fails_later_checks_only() {
    let c = mk_case(json!({"id":"T-X-006","input":{"text":"a\n"},"steps":[{"op":"save"},{"op":"undo"},{"op":"save"}],
        "expect":[{"check":"bytes_equal_input","after_step":0,"strength":"must"},{"check":"bytes_equal_input","strength":"must"}]}));
    let mut s = Script::default();
    s.steps.insert(0, Ok(saved(b"a\n", "utf-8", false)));
    s.steps.insert(1, Err("not implemented".into()));
    let r = run(&c, s);
    assert_eq!(r.checks.iter().map(|x| x.pass).collect::<Vec<_>>(), [true, false]);
    assert!(r.error.as_deref().unwrap().contains("step 1"));
    assert!(r.checks[1].detail.as_deref().unwrap().contains("step 2 was not run"));
}

#[test]
fn a_save_that_writes_nothing_fails_content_checks() {
    let chk = json!([{"check":"not_contains","text":"zzz","strength":"must"},{"check":"bytes_equal_input","strength":"must"}]);
    let out = StepReply { save: Some(SaveReply { status: Some("saved".into()), ..Default::default() }), fidelity_warnings: vec![] };
    assert_eq!(one_save(json!({"text":"a"}), chk, out), [false, false]);
}
