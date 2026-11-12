//! The property generators and oracles, exercised without a real core:
//! an "echo" driver (detects with the reference B9, every save writes the
//! input bytes back) must satisfy P-01 and P-10 and must be caught by the
//! properties that need an edit; the stub driver fails every property cleanly.

use mdedit_test_runner::encoding;
use mdedit_test_runner::properties::{self, Options};
use mdedit_test_runner::protocol::{DiskReply, Driver, DriverError, OpenReply, OpenRequest, ProcessDriver, SaveReply, StepReply};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::time::{Duration, Instant};

struct Echo {
    input: Option<Vec<u8>>,
    ansi: String,
}

impl Driver for Echo {
    fn begin_case(&mut self, _: Instant) -> Result<(), DriverError> {
        Ok(())
    }
    fn open(&mut self, r: &OpenRequest, _: Instant) -> Result<OpenReply, DriverError> {
        self.input = r.bytes.clone();
        self.ansi = r.system_ansi.clone();
        let mut detected = serde_json::Map::new();
        if let Some(b) = &r.bytes {
            let d = encoding::detect_b9(b, &r.system_ansi);
            detected.insert("encoding".into(), json!(d.enc.label()));
            detected.insert("bom".into(), json!(d.bom));
            detected.insert("lossy".into(), json!(d.lossy));
        }
        Ok(OpenReply { detected, blocks: None })
    }
    fn step(&mut self, _: usize, step: &Value, _: Instant) -> Result<StepReply, DriverError> {
        let saves = matches!(step["op"].as_str(), Some("save" | "save_as")) || (step["op"] == "answer" && step["choice"] != "cancel");
        let save = saves.then(|| {
            let d = encoding::detect_b9(self.input.as_deref().unwrap_or(b""), &self.ansi);
            SaveReply { status: Some("saved".into()), chars: None, written: self.input.clone(), encoding: Some(d.enc.label()), bom: Some(d.bom) }
        });
        Ok(StepReply { save, fidelity_warnings: vec![] })
    }
    fn read_disk(&mut self, _: Instant) -> Result<DiskReply, DriverError> {
        Ok(self.input.clone().map(DiskReply::Bytes).unwrap_or(DiskReply::Missing))
    }
}

fn opts(only: &[&str], cases: u32) -> Options {
    Options { cases, seed: 20261112, only: only.iter().map(|s| s.to_string()).collect(), timeout: Duration::from_secs(20) }
}

#[test]
fn echo_driver_passes_the_identity_properties() {
    let mut d = Echo { input: None, ansi: String::new() };
    let r = properties::run_all(&mut d, &opts(&["P-01", "P-10"], 200));
    for p in &r {
        assert!(p.failure.is_none(), "{}: {:?}", p.id, p.failure);
        assert_eq!(p.runs, 200);
    }
}

#[test]
fn echo_driver_is_caught_by_the_edit_properties() {
    let mut d = Echo { input: None, ansi: String::new() };
    let ids = ["P-03", "P-04", "P-05", "P-06", "P-07", "P-09", "P-11", "P-12", "P-13", "P-14"];
    let r = properties::run_all(&mut d, &opts(&ids, 64));
    assert_eq!(r.len(), ids.len());
    for p in &r {
        let (case, why) = p.failure.as_ref().unwrap_or_else(|| panic!("{} accepted an implementation that never edits", p.id));
        assert!(case.get("steps").is_some(), "{}: minimal case missing", p.id);
        assert!(!why.is_empty());
    }
}

#[test]
fn all_seventeen_properties_are_listed() {
    let ids: Vec<&str> = properties::PROPERTIES.iter().map(|p| p.0).collect();
    let want: Vec<String> = (1..=17).map(|i| format!("P-{i:02}")).collect();
    assert_eq!(ids, want);
    let not: Vec<&str> = properties::PROPERTIES.iter().filter(|p| !p.2).map(|p| p.0).collect();
    assert_eq!(not, ["P-15", "P-16"]);
}

#[test]
fn stub_driver_fails_every_property_cleanly() {
    let runner = PathBuf::from(env!("CARGO_BIN_EXE_mdedit-test-runner"));
    let stub = runner.with_file_name(format!("mdedit-stub-driver{}", std::env::consts::EXE_SUFFIX));
    if !stub.exists() {
        let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
        assert!(std::process::Command::new(cargo).args(["build", "-p", "mdedit-stub-driver"]).status().unwrap().success());
    }
    let mut d = ProcessDriver::new(&format!("\"{}\"", stub.display()), Duration::from_secs(30)).unwrap();
    let r = properties::run_all(&mut d, &opts(&[], 8));
    assert_eq!(r.len(), 17);
    for p in &r {
        if p.implemented {
            let (_, why) = p.failure.as_ref().unwrap();
            assert!(why.iter().any(|w| w.contains("not implemented")), "{}: {why:?}", p.id);
        } else {
            assert!(p.failure.is_none());
        }
    }
    assert_eq!(d.starts, 1);
    let j = properties::to_json(&r);
    assert_eq!(j.as_array().unwrap().len(), 17);
}

/// Writes a fixed text on every save (the target of the generated case).
struct Writer {
    text: Vec<u8>,
    input: Option<Vec<u8>>,
}

impl Driver for Writer {
    fn begin_case(&mut self, _: Instant) -> Result<(), DriverError> {
        Ok(())
    }
    fn open(&mut self, r: &OpenRequest, _: Instant) -> Result<OpenReply, DriverError> {
        self.input = r.bytes.clone();
        Ok(OpenReply::default())
    }
    fn step(&mut self, _: usize, step: &Value, _: Instant) -> Result<StepReply, DriverError> {
        let save = (step["op"] == "save").then(|| SaveReply {
            status: Some("saved".into()),
            chars: None,
            written: Some(self.text.clone()),
            encoding: Some("utf-8".into()),
            bom: Some(false),
        });
        Ok(StepReply { save, fidelity_warnings: vec![] })
    }
    fn read_disk(&mut self, _: Instant) -> Result<DiskReply, DriverError> {
        Ok(DiskReply::Bytes(self.text.clone()))
    }
}

/// Internal consistency of the generated expectations: an output equal to the
/// case's own target Markdown passes every must check of the case.
#[test]
fn generated_targets_pass_their_own_checks() {
    use mdedit_test_runner::{case, checks, session};
    for id in ["P-03", "P-04", "P-05", "P-06", "P-07", "P-14"] {
        let mut checked = 0;
        for seed in 0..150u32 {
            let v: Vec<u32> = (0..160u32).map(|i| seed.wrapping_mul(2246822519).wrapping_add(i.wrapping_mul(3266489917)).rotate_left(seed % 31)).collect();
            let g = properties::generate(id, &v, seed).unwrap();
            let c = case::parse_case(&g.case, std::path::Path::new("."), "p", std::path::Path::new("g")).unwrap();
            let Some(target) = c.expect.iter().find(|e| e.check == "equivalent_to").and_then(|e| e.raw["markdown"].as_str()) else { continue };
            if c.input.bytes().is_none() || encoding::detect_b9(c.input.bytes().unwrap(), "windows-1252").enc != encoding::EncKind::Utf8 {
                continue;
            }
            let mut d = Writer { text: target.as_bytes().to_vec(), input: None };
            let t = session::run_case(&mut d, &c, Duration::from_secs(10));
            for r in checks::evaluate(&c, &t) {
                if r.strength == mdedit_test_runner::case::Strength::Must && r.check != "fidelity_warning" {
                    assert!(r.pass, "{id} seed {seed}: {} failed on its own target: {:?}\ncase: {}", r.check, r.detail, g.case);
                }
            }
            checked += 1;
        }
        assert!(checked > 50, "{id}: only {checked} cases checked");
    }
}
