//! Self-tests of the runner over the real suite (3-tests/suite), without any
//! implementation: the replay driver answers from each case's own
//! expectations, so the expected bytes of a case must pass all its `must`
//! checks; mutated bytes must be caught; the process path, the stub driver
//! and the dependency rules are checked end to end.

use mdedit_test_runner::case::{self, Case, Strength};
use mdedit_test_runner::checks;
use mdedit_test_runner::encoding::{self, Eol};
use mdedit_test_runner::protocol::ProcessDriver;
use mdedit_test_runner::replay::{self, ReplayDriver};
use mdedit_test_runner::report::{self, CaseReport};
use mdedit_test_runner::session;
use std::path::PathBuf;
use std::time::Duration;

/// Cases whose own expected bytes fail one of their own `must` checks.
/// Reported, never "fixed" here (contract §8): (case ID, failing check index).
const KNOWN_INCONSISTENT: &[(&str, usize)] = &[];

/// Cases whose `must` checks also accept an unedited save (the input bytes):
/// the edit itself is checked only at `should`. Reported to the judge; a
/// change of this list means the evaluator became more or less lenient.
const KNOWN_LENIENT: &[&str] = &[
    "T-ALERT-007", "T-ALERT-013", "T-BLK-002", "T-BLK-027", "T-ENC-043", "T-EOL-004", "T-EOL-007", "T-EOL-009", "T-EOL-019", "T-ESC-001",
    "T-INL-031", "T-LINK-024", "T-SRC-001", "T-SRC-012", "T-SRC-013", "T-SRC-018", "T-SRC-020", "T-SRC-021", "T-TAIL-001",
    "T-TAIL-004", "T-TAIL-007", "T-TAIL-011",
];

fn suite_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../3-tests/suite")
}

/// The hidden cases of the core contest (PROCESS.md §2). Git-ignored, so it
/// exists only in the coordinator's checkout, never in a coder's worktree.
fn holdout_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../3-tests/holdout")
}

fn suite_dirs() -> Vec<PathBuf> {
    let mut v = vec![suite_dir()];
    if holdout_dir().join("cases").is_dir() {
        v.push(holdout_dir());
    }
    v
}

/// (cases, must checks, should checks) expected for the sets that are present.
fn expected_counts() -> (usize, usize, usize) {
    // Contract v1.4 added the B9a cases, v1.5 the cases of its exception, v1.6 the B19 cases of the
    // starting view (suite and holdout).
    if holdout_dir().join("cases").is_dir() { (460, 970, 184) } else { (370, 756, 160) }
}

fn load_suite() -> Vec<Case> {
    let l = case::load_sets(&suite_dirs()).expect("suite folder");
    assert!(l.errors.is_empty(), "case load errors: {:?}", l.errors);
    l.cases
}

fn has_bytes(c: &Case) -> bool {
    c.expect.iter().any(|e| e.check == "bytes")
}

fn replay(c: &Case) -> CaseReport {
    let mut d = ReplayDriver::for_case(c);
    let t = session::run_case(&mut d, c, Duration::from_secs(60));
    report::case_report(c, &t)
}

fn must_failures(r: &CaseReport) -> Vec<(usize, String, String)> {
    r.checks
        .iter()
        .filter(|x| !x.pass && x.strength == Strength::Must)
        .map(|x| (x.index, x.check.clone(), x.detail.clone().unwrap_or_default()))
        .collect()
}

#[test]
fn suite_loads_408_cases() {
    let cases = load_suite();
    let (n, m, s) = expected_counts();
    assert_eq!(cases.len(), n);
    let must: usize = cases.iter().map(|c| c.expect.iter().filter(|e| e.strength == Strength::Must).count()).sum();
    let should: usize = cases.iter().map(|c| c.expect.iter().filter(|e| e.strength == Strength::Should).count()).sum();
    assert_eq!((must, should), (m, s), "must and should check counts");
}

/// The central consistency test: for every case with a `bytes` check, the
/// expected bytes pass every `must` check of that case.
#[test]
fn replay_expected_bytes_pass_their_own_must_checks() {
    let cases = load_suite();
    let mut tested = 0;
    let mut inconsistent: Vec<(String, usize, String, String)> = Vec::new();
    let mut not_fixed = Vec::new();
    for c in cases.iter().filter(|c| has_bytes(c)) {
        let canned = replay::canned(c);
        // every save that a must check looks at must have known bytes
        let needed: Vec<usize> = c
            .expect
            .iter()
            .filter(|e| e.strength == Strength::Must && !matches!(e.check.as_str(), "status" | "fidelity_warning" | "detected" | "blocks" | "file_unchanged"))
            .filter_map(|e| c.save_target(e).ok())
            .collect();
        if needed.iter().any(|n| canned.unknown.contains(n)) {
            not_fixed.push(c.id.clone());
            continue;
        }
        tested += 1;
        for (idx, check, detail) in must_failures(&replay(c)) {
            inconsistent.push((c.id.clone(), idx, check, detail));
        }
    }
    eprintln!("replay: {tested} cases with a bytes check replayed; {} not replayable: {not_fixed:?}", not_fixed.len());
    for (id, idx, check, detail) in &inconsistent {
        eprintln!("INCONSISTENT {id} expect[{idx}] {check}: {detail}");
    }
    let found: Vec<(&str, usize)> = inconsistent.iter().map(|(a, b, _, _)| (a.as_str(), *b)).collect();
    assert_eq!(found, KNOWN_INCONSISTENT, "cases whose own bytes fail their own must checks");
    let min = if suite_dirs().len() > 1 { 140 } else { 110 };
    assert!(tested >= min, "only {tested} cases replayed");
}

/// Cases with only `bytes_equal_input`: the input bytes pass every must check.
#[test]
fn replay_identity_cases() {
    let cases = load_suite();
    let mut tested = 0;
    for c in cases.iter().filter(|c| !has_bytes(c) && c.expect.iter().any(|e| e.check == "bytes_equal_input")) {
        let f = must_failures(&replay(c));
        assert!(f.is_empty(), "{}: {f:?}", c.id);
        tested += 1;
    }
    eprintln!("replay: {tested} identity cases");
    assert!(tested > 10);
}

// ---- mutation tests -----------------------------------------------------------

fn replay_with(c: &Case, target: usize, bytes: Vec<u8>) -> CaseReport {
    let mut canned = replay::canned(c);
    canned.saves.get_mut(&target).unwrap().written = Some(bytes);
    let mut d = ReplayDriver::with(canned);
    let t = session::run_case(&mut d, c, Duration::from_secs(60));
    report::case_report(c, &t)
}

/// Known-good outputs (each case's own expected bytes), corrupted: a line
/// ending flipped or a byte changed on a line outside the `unchanged_except`
/// ranges, a dropped BOM. Each corruption must make a must check fail.
#[test]
fn mutations_of_known_good_outputs_are_caught() {
    let cases = load_suite();
    let mut caught = 0;
    let mut missed = Vec::new();
    for c in cases.iter().filter(|c| has_bytes(c)) {
        if !must_failures(&replay(c)).is_empty() {
            continue;
        }
        let canned = replay::canned(c);
        let Some(last) = c.last_save() else { continue };
        let Some(good) = canned.saves.get(&last).and_then(|s| s.written.clone()) else { continue };
        let Some(input) = c.input.bytes() else { continue };
        let (enc, _) = checks::expected_encoding_for(c, last).unwrap();
        let in_enc = encoding::detect_b9(input, &c.system_ansi).enc;
        let mut mutants: Vec<(String, Vec<u8>)> = Vec::new();
        // lines outside every must unchanged_except range, unique in input and output
        for e in c.expect.iter().filter(|e| e.check == "unchanged_except" && e.strength == Strength::Must && c.save_target(e).ok() == Some(last)) {
            if enc.unit() != encoding::Unit::Byte || in_enc != enc {
                continue;
            }
            let ranges = parse_ranges(&e.raw["lines"]);
            let a = checks::file_lines(input, in_enc);
            let b = checks::file_lines(&good, enc);
            for (i, l) in a.iter().enumerate() {
                if mdedit_test_runner::diff::in_ranges(i + 1, &ranges) {
                    continue;
                }
                if a.iter().filter(|x| *x == l).count() != 1 || b.iter().filter(|x| *x == l).count() != 1 {
                    continue;
                }
                let j = b.iter().position(|x| x == l).unwrap();
                let start: usize = b[..j].iter().map(|x| x.len()).sum();
                let line = b[j];
                // flip the line ending
                let lines = encoding::split_lines(line, encoding::Unit::Byte);
                let eol = lines.last().map(|x| x.1).unwrap_or(Eol::None);
                let content_len = line.len() - match eol { Eol::CrLf => 2, Eol::None => 0, _ => 1 };
                let new_end: &[u8] = match eol { Eol::CrLf => b"\n", Eol::Lf => b"\r\n", Eol::Cr => b"\n", Eol::None => b"\r\n" };
                let mut m = good[..start + content_len].to_vec();
                m.extend_from_slice(new_end);
                m.extend_from_slice(&good[start + line.len()..]);
                mutants.push((format!("line {} ending flipped", i + 1), m));
                // change one content byte (an ASCII letter or digit)
                if let Some(p) = line[..content_len].iter().position(|x| x.is_ascii_alphanumeric()) {
                    let mut m = good.clone();
                    m[start + p] = if line[p] == b'Q' { b'Z' } else { b'Q' };
                    mutants.push((format!("byte changed on line {}", i + 1), m));
                }
                break; // one line per case is enough
            }
        }
        // drop the BOM when the output must have one
        let bom_must = c.expect.iter().any(|e| {
            e.strength == Strength::Must
                && ((e.check == "output_encoding" && e.raw["bom"] == true) || (e.check == "bytes" && e.raw.get("base64").is_some()) || e.check == "bytes_equal_input")
        });
        if bom_must {
            if let Some(k) = encoding::sniff_bom(&good) {
                mutants.push(("BOM dropped".into(), good[k.bom().len()..].to_vec()));
            }
        }
        // a must bytes or line_endings check catches a flipped final ending
        let eol_must = c.expect.iter().any(|e| e.strength == Strength::Must && (e.check == "line_endings" || (e.check == "bytes" && e.raw.get("base64").is_none())));
        if eol_must && enc.unit() == encoding::Unit::Byte {
            let mut m = good.clone();
            if m.ends_with(b"\r\n") {
                m.truncate(m.len() - 2);
                m.push(b'\n');
            } else if m.ends_with(b"\n") {
                m.truncate(m.len() - 1);
                m.extend_from_slice(b"\r\n");
            } else {
                m.extend_from_slice(b"\r\n");
            }
            mutants.push(("final line ending flipped".into(), m));
        }
        for (what, m) in mutants {
            if m == good {
                continue;
            }
            let r = replay_with(c, last, m);
            if must_failures(&r).is_empty() {
                missed.push(format!("{}: {what}", c.id));
            } else {
                caught += 1;
            }
        }
    }
    eprintln!("mutations caught: {caught}; missed: {}", missed.len());
    assert!(missed.is_empty(), "mutations not caught: {missed:#?}");
    assert!(caught > 100, "only {caught} mutations");
}

fn parse_ranges(v: &serde_json::Value) -> Vec<(usize, usize)> {
    let a = v.as_array().unwrap();
    if a.len() == 2 && a[0].is_u64() {
        vec![(a[0].as_u64().unwrap() as usize, a[1].as_u64().unwrap() as usize)]
    } else {
        a.iter().map(|p| (p[0].as_u64().unwrap() as usize, p[1].as_u64().unwrap() as usize)).collect()
    }
}

// ---- process path -------------------------------------------------------------

/// The same replay, through a child process speaking the protocol: every
/// check must get the same verdict as in process.
#[test]
fn replay_through_the_protocol_matches_in_process() {
    let cases = load_suite();
    let exe = env!("CARGO_BIN_EXE_mdedit-test-runner");
    let dirs: Vec<String> = suite_dirs().iter().map(|d| format!("--cases \"{}\"", d.display())).collect();
    let cmd = format!("\"{exe}\" replay-driver {}", dirs.join(" "));
    let mut d = ProcessDriver::new(&cmd, Duration::from_secs(60)).unwrap();
    let reps = report::run_cases(&mut d, &cases, Duration::from_secs(60), |_| {});
    let mut differ = Vec::new();
    for (c, r) in cases.iter().zip(&reps) {
        let local = replay(c);
        let a: Vec<bool> = local.checks.iter().map(|x| x.pass).collect();
        let b: Vec<bool> = r.checks.iter().map(|x| x.pass).collect();
        if a != b || r.error.is_some() {
            differ.push(format!("{}: in-process {a:?}, process {b:?}, error {:?}", c.id, r.error));
        }
    }
    assert_eq!(d.starts, 1, "the driver process was restarted");
    assert!(differ.is_empty(), "{differ:#?}");
}

fn stub_exe() -> PathBuf {
    let runner = PathBuf::from(env!("CARGO_BIN_EXE_mdedit-test-runner"));
    let exe = runner.with_file_name(format!("mdedit-stub-driver{}", std::env::consts::EXE_SUFFIX));
    if !exe.exists() {
        let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
        let profile_release = runner.parent().map(|p| p.ends_with("release")).unwrap_or(false);
        let mut cmd = std::process::Command::new(cargo);
        cmd.args(["build", "-p", "mdedit-stub-driver"]);
        if profile_release {
            cmd.arg("--release");
        }
        assert!(cmd.status().unwrap().success(), "cannot build the stub driver");
    }
    exe
}

/// The stub driver: every case fails cleanly, the driver is never restarted,
/// and the report is well-formed JSON with one entry per case.
#[test]
fn stub_driver_end_to_end() {
    let exe = PathBuf::from(env!("CARGO_BIN_EXE_mdedit-test-runner"));
    let report_path = std::env::temp_dir().join(format!("mdedit-runner-stub-{}.json", std::process::id()));
    let mut cmd = std::process::Command::new(&exe);
    cmd.arg("--driver").arg(format!("\"{}\"", stub_exe().display()));
    for d in suite_dirs() {
        cmd.arg("--cases").arg(d);
    }
    let out = cmd.arg("--report").arg(&report_path).output().unwrap();
    assert_eq!(out.status.code(), Some(1), "stderr: {}", String::from_utf8_lossy(&out.stderr));
    let rep: serde_json::Value = serde_json::from_slice(&std::fs::read(&report_path).unwrap()).unwrap();
    let _ = std::fs::remove_file(&report_path);
    let cases = rep["cases"].as_array().unwrap();
    let (n, m, _) = expected_counts();
    assert_eq!(cases.len(), n);
    assert!(cases.iter().all(|c| c["passed"] == false && c["error"].as_str().unwrap().contains("not implemented")));
    assert_eq!(rep["summary"]["total"]["cases"], n);
    assert_eq!(rep["summary"]["total"]["failed"], n);
    assert_eq!(rep["summary"]["total"]["must_failures"], m);
    assert_eq!(rep["driver"]["process_starts"], 1);
    assert_eq!(rep["driver"]["name"], "stub");
}

/// A driver that crashes, hangs or talks nonsense fails its case; the runner
/// restarts it and carries on.
#[test]
fn misbehaving_drivers_fail_cases_and_the_run_continues() {
    let cases: Vec<Case> = load_suite().into_iter().filter(|c| c.id.starts_with("T-ID-00")).collect();
    assert!(cases.len() >= 5);
    let exe = env!("CARGO_BIN_EXE_mdedit-test-runner");
    // a "driver" that is not a program
    let mut d = ProcessDriver::new("this-program-does-not-exist-1234", Duration::from_secs(5)).unwrap();
    let reps = report::run_cases(&mut d, &cases, Duration::from_secs(5), |_| {});
    assert!(reps.iter().all(|r| !r.passed() && r.error.as_deref().unwrap_or("").contains("cannot start")));
    // a driver that answers hello and then hangs: the runner itself in a mode that never answers
    // (replay-driver over an empty case folder answers opens with ok:false, which is a clean failure)
    let empty = std::env::temp_dir().join(format!("mdedit-empty-cases-{}", std::process::id()));
    std::fs::create_dir_all(empty.join("cases")).unwrap();
    let cmd = format!("\"{exe}\" replay-driver --cases \"{}\"", empty.display());
    let mut d = ProcessDriver::new(&cmd, Duration::from_secs(30)).unwrap();
    let reps = report::run_cases(&mut d, &cases, Duration::from_secs(30), |_| {});
    assert!(reps.iter().all(|r| !r.passed()));
    assert_eq!(d.starts, 1);
    let _ = std::fs::remove_dir_all(&empty);
    // hang, crash, garbage: each case fails with the reason, the driver is restarted for the next
    for (mode, why) in [("hang", "timeout"), ("crash", "driver crashed"), ("garbage", "protocol error")] {
        let cmd = format!("\"{exe}\" selftest-driver {mode}");
        let mut d = ProcessDriver::new(&cmd, Duration::from_secs(30)).unwrap();
        let few = &cases[..3];
        let reps = report::run_cases(&mut d, few, Duration::from_millis(1500), |_| {});
        for r in &reps {
            assert!(!r.passed());
            assert!(r.error.as_deref().unwrap_or("").contains(why), "{mode}: {:?}", r.error);
        }
        assert_eq!(d.starts, 3, "{mode}: one process per failed case");
    }
}

// ---- neutrality -------------------------------------------------------------

/// The runner never depends on pulldown-cmark (the product's parser) or on any
/// mdedit crate, directly or indirectly.
#[test]
fn runner_dependencies_are_neutral() {
    let lock = std::fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../Cargo.lock")).unwrap();
    let mut deps: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    for pkg in lock.split("[[package]]").skip(1) {
        let name = pkg.lines().find_map(|l| l.strip_prefix("name = \"")).map(|s| s.trim_end_matches('"').to_string()).unwrap();
        let mut list = Vec::new();
        if let Some(p) = pkg.find("dependencies = [") {
            for l in pkg[p..].lines().skip(1) {
                let l = l.trim();
                if l.starts_with(']') {
                    break;
                }
                let d = l.trim_matches(|c| c == '"' || c == ',').split(' ').next().unwrap().to_string();
                list.push(d);
            }
        }
        deps.entry(name).or_default().extend(list);
    }
    let mut seen = std::collections::HashSet::new();
    let mut stack = vec!["mdedit-test-runner".to_string()];
    while let Some(n) = stack.pop() {
        if !seen.insert(n.clone()) {
            continue;
        }
        stack.extend(deps.get(&n).cloned().unwrap_or_default());
    }
    assert!(seen.contains("comrak"));
    assert!(!seen.contains("pulldown-cmark"), "the runner must not depend on pulldown-cmark");
    let own: Vec<&String> = seen.iter().filter(|n| n.starts_with("mdedit") && *n != "mdedit-test-runner").collect();
    assert!(own.is_empty(), "the runner must not depend on {own:?}");
}

/// A "do nothing" implementation (every save writes the input bytes back) must
/// fail every case whose expected output differs from its input: this shows the
/// must checks are not trivially satisfied.
#[test]
fn unedited_output_is_rejected_where_an_edit_was_expected() {
    let cases = load_suite();
    let mut lenient = Vec::new();
    let mut tested = 0;
    for c in cases.iter().filter(|c| has_bytes(c)) {
        let Some(last) = c.last_save() else { continue };
        let canned = replay::canned(c);
        let Some(good) = canned.saves.get(&last).and_then(|s| s.written.clone()) else { continue };
        let Some(input) = c.input.bytes() else { continue };
        if good == input || canned.saves.get(&last).and_then(|s| s.status.clone()).as_deref() != Some("saved") {
            continue;
        }
        tested += 1;
        if must_failures(&replay_with(c, last, input.to_vec())).is_empty() {
            lenient.push(c.id.clone());
        }
    }
    eprintln!("unedited output: {tested} cases tested, accepted by: {lenient:?}");
    // Not an evaluator fault: in these cases the edit itself is checked only at
    // `should` (B3/B4 exact bytes); the must checks guard what must not change.
    assert_eq!(lenient, KNOWN_LENIENT, "cases whose must checks accept the unedited input");
}

/// The generated C6 corpus is detected as its names say (reference B9).
#[test]
fn corpus_c6_detects_as_named() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/c6");
    let manifest: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("MANIFEST.json")).unwrap()).unwrap();
    let mut n = 0;
    for f in manifest.as_array().unwrap() {
        let Some(enc) = f["encoding"].as_str() else { continue };
        let bytes = std::fs::read(dir.join(f["file"].as_str().unwrap())).unwrap();
        let ansi = if enc == "cp1251" { "windows-1251" } else { "windows-1252" };
        let d = encoding::detect_b9(&bytes, ansi);
        let want = match enc {
            "utf8" => ("utf-8", false),
            "utf8-bom" => ("utf-8", true),
            "utf16le" => ("utf-16le", false),
            "utf16le-bom" => ("utf-16le", true),
            "utf16be" => ("utf-16be", false),
            "utf16be-bom" => ("utf-16be", true),
            "cp1252" => ("windows-1252", false),
            "cp1251" => ("windows-1251", false),
            other => panic!("{other}"),
        };
        if bytes.is_empty() {
            continue;
        }
        assert_eq!((d.enc.label().as_str(), d.bom, d.lossy), (want.0, want.1, false), "{}", f["file"]);
        n += 1;
    }
    assert!(n >= 70);
}
