use mdedit_test_runner::case::{self, Filter};
use mdedit_test_runner::protocol::{Driver, ProcessDriver};
use mdedit_test_runner::report::{self, Report};
use mdedit_test_runner::{properties, replay};
use std::path::PathBuf;
use std::time::Duration;

const USAGE: &str = "\
mdedit-test-runner: neutral runner for the MDEdit document-core suite (TEST-CONTRACT v1.2)

USAGE:
  mdedit-test-runner --driver \"<command line>\" --cases <dir> [--cases <dir> ...] [options]
  mdedit-test-runner --driver \"<command line>\" --only-properties [options]
  mdedit-test-runner list --cases <dir> [--id <pattern>] [--area <AREA>]
  mdedit-test-runner replay-driver --cases <dir> [--cases <dir> ...]

OPTIONS:
  --driver <cmd>            command line of the driver process (PROTOCOL.md)
  --cases <dir>             a case set (a folder holding cases/ and fixtures/); repeatable
  --id <pattern>            run only these case IDs (* is a wildcard); repeatable
  --area <AREA>             run only these areas (OPEN, ID, INL, ...); repeatable
  --timeout-ms <n>          per-case timeout (default 30000)
  --startup-timeout-ms <n>  time the driver may take to answer hello (default 60000)
  --report <file>           write the JSON report there
  --verbose                 list every failing check in the summary
  --properties              also run the property tests of PROPERTIES.md
  --only-properties         run the property tests only
  --property <P-nn>         run only these properties; repeatable (implies --properties)
  --prop-cases <n>          generated inputs per property (default 64)
  --seed <n>                seed of the property generators (default 20261112)

Exit code: 0 when every must check passes, 1 when any must check fails, 2 on usage errors.";

struct Args {
    cmd: Option<String>,
    driver: Option<String>,
    cases: Vec<PathBuf>,
    filter: Filter,
    timeout: Duration,
    startup: Duration,
    report: Option<PathBuf>,
    verbose: bool,
    properties: bool,
    only_properties: bool,
    property_ids: Vec<String>,
    prop_cases: u32,
    seed: u64,
}

fn parse_args() -> Result<Args, String> {
    let mut a = Args {
        cmd: None,
        driver: None,
        cases: Vec::new(),
        filter: Filter::default(),
        timeout: Duration::from_millis(30_000),
        startup: Duration::from_millis(60_000),
        report: None,
        verbose: false,
        properties: false,
        only_properties: false,
        property_ids: Vec::new(),
        prop_cases: 64,
        seed: 20261112,
    };
    let mut it = std::env::args().skip(1);
    let num = |v: Option<String>, name: &str| -> Result<u64, String> {
        v.ok_or(format!("{name} needs a value"))?.parse::<u64>().map_err(|_| format!("{name} needs a number"))
    };
    let mut first = true;
    while let Some(x) = it.next() {
        match x.as_str() {
            "list" | "replay-driver" if first => a.cmd = Some(x),
            "sample" if first => {
                // print generated cases of a property: sample <P-nn> [count] [seed]
                let id = it.next().unwrap_or_default();
                let count: u32 = it.next().and_then(|x| x.parse().ok()).unwrap_or(5);
                let seed: u64 = it.next().and_then(|x| x.parse().ok()).unwrap_or(20261112);
                let mut rng = seed;
                for n in 0..count {
                    let choices: Vec<u32> = (0..160)
                        .map(|_| {
                            rng ^= rng << 13;
                            rng ^= rng >> 7;
                            rng ^= rng << 17;
                            (rng >> 16) as u32
                        })
                        .collect();
                    match properties::generate(&id, &choices, n) {
                        Some(g) => println!("{}", serde_json::to_string_pretty(&g.case).unwrap()),
                        None => {
                            eprintln!("no generator for '{id}'");
                            std::process::exit(2);
                        }
                    }
                }
                std::process::exit(0);
            }
            "selftest-driver" if first => {
                // misbehaving drivers for the runner's own tests: hang | crash | garbage
                selftest_driver(&it.next().unwrap_or_default());
            }
            "--driver" => a.driver = Some(it.next().ok_or("--driver needs a command line")?),
            "--cases" => a.cases.push(PathBuf::from(it.next().ok_or("--cases needs a folder")?)),
            "--id" => a.filter.ids.push(it.next().ok_or("--id needs a pattern")?),
            "--area" => a.filter.areas.push(it.next().ok_or("--area needs a name")?),
            "--timeout-ms" => a.timeout = Duration::from_millis(num(it.next(), "--timeout-ms")?),
            "--startup-timeout-ms" => a.startup = Duration::from_millis(num(it.next(), "--startup-timeout-ms")?),
            "--report" => a.report = Some(PathBuf::from(it.next().ok_or("--report needs a file")?)),
            "--verbose" | "-v" => a.verbose = true,
            "--properties" => a.properties = true,
            "--only-properties" => {
                a.properties = true;
                a.only_properties = true
            }
            "--property" => {
                a.properties = true;
                a.property_ids.push(it.next().ok_or("--property needs an ID")?)
            }
            "--prop-cases" => a.prop_cases = num(it.next(), "--prop-cases")? as u32,
            "--seed" => a.seed = num(it.next(), "--seed")?,
            "--help" | "-h" => return Err(String::new()),
            other => return Err(format!("unknown argument '{other}'")),
        }
        first = false;
    }
    Ok(a)
}

/// Answers hello, then misbehaves on the first open (used by the self-tests).
fn selftest_driver(mode: &str) -> ! {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let line = line.unwrap_or_default();
        if line.contains("\"hello\"") {
            let _ = writeln!(out, "{{\"type\":\"hello\",\"protocol\":\"{}\",\"name\":\"selftest-{mode}\"}}", mdedit_test_runner::protocol::PROTOCOL);
            let _ = out.flush();
        } else if line.contains("\"reset\"") {
            let _ = writeln!(out, "{{\"type\":\"reset_ok\"}}");
            let _ = out.flush();
        } else {
            match mode {
                "hang" => std::thread::sleep(std::time::Duration::from_secs(3600)),
                "garbage" => {
                    let _ = writeln!(out, "this is not JSON");
                    let _ = out.flush();
                }
                _ => std::process::exit(3),
            }
        }
    }
    std::process::exit(0)
}

fn main() {
    let args = match parse_args() {
        Ok(a) => a,
        Err(e) => {
            if !e.is_empty() {
                eprintln!("error: {e}\n");
            }
            eprintln!("{USAGE}");
            std::process::exit(2);
        }
    };
    std::process::exit(run(args));
}

fn run(args: Args) -> i32 {
    let loaded = if args.cases.is_empty() {
        if !args.only_properties || args.cmd.is_some() {
            eprintln!("error: --cases is required\n\n{USAGE}");
            return 2;
        }
        Default::default()
    } else {
        match case::load_sets(&args.cases) {
            Ok(l) => l,
            Err(e) => {
                eprintln!("error: {e}");
                return 2;
            }
        }
    };
    let cases: Vec<_> = loaded.cases.into_iter().filter(|c| args.filter.accepts(&c.id, &c.area)).collect();
    let errors: Vec<_> = loaded.errors.into_iter().filter(|c| args.filter.accepts(&c.id, &c.area)).collect();
    match args.cmd.as_deref() {
        Some("replay-driver") => {
            let stdin = std::io::stdin();
            let stdout = std::io::stdout();
            return match replay::serve(&cases, stdin.lock(), stdout.lock()) {
                Ok(()) => 0,
                Err(e) => {
                    eprintln!("replay-driver: {e}");
                    2
                }
            };
        }
        Some("list") => {
            for c in &cases {
                println!("{}\t{}\t{}", c.id, c.set, c.title);
            }
            for e in &errors {
                println!("{}\t{}\tLOAD ERROR: {}", e.id, e.set, e.message);
            }
            return 0;
        }
        _ => {}
    }
    let Some(cmdline) = args.driver.clone() else {
        eprintln!("error: --driver is required\n\n{USAGE}");
        return 2;
    };
    let mut driver = match ProcessDriver::new(&cmdline, args.startup) {
        Ok(d) => d,
        Err(e) => {
            eprintln!("error: {e}");
            return 2;
        }
    };
    let mut reports: Vec<report::CaseReport> = errors.iter().map(report::error_report).collect();
    if !args.only_properties {
        eprintln!("running {} case(s) with driver: {cmdline}", cases.len());
        let total = cases.len();
        let mut n = 0;
        reports.extend(report::run_cases(&mut driver, &cases, args.timeout, |r| {
            n += 1;
            if args.verbose {
                eprintln!("[{n}/{total}] {} {}", r.id, if r.passed() { "ok" } else { "FAIL" });
            }
        }));
    }
    let mut prop_reports = Vec::new();
    if args.properties {
        let opts = properties::Options { cases: args.prop_cases, seed: args.seed, only: args.property_ids.clone(), timeout: args.timeout };
        prop_reports = properties::run_all(&mut driver, &opts);
    }
    let mut ident = driver.identity();
    match ident.as_object_mut() {
        Some(m) => {
            m.insert("command".into(), serde_json::Value::String(cmdline.clone()));
            m.insert("process_starts".into(), serde_json::json!(driver.starts));
        }
        None => ident = serde_json::json!({"command": cmdline, "process_starts": driver.starts, "hello": null}),
    }
    drop(driver);
    let rep = Report { cases: reports, driver: ident, sets: args.cases.iter().map(|p| p.display().to_string()).collect() };
    if !args.only_properties {
        println!("{}", rep.summary(args.verbose));
    }
    let mut json = rep.to_json();
    if args.properties {
        println!("{}", properties::summary(&prop_reports));
        json["properties"] = properties::to_json(&prop_reports);
    }
    if let Some(p) = &args.report {
        if let Err(e) = std::fs::write(p, serde_json::to_string_pretty(&json).unwrap()) {
            eprintln!("error: cannot write the report {}: {e}", p.display());
            return 2;
        }
        eprintln!("report written to {}", p.display());
    }
    let prop_fail = prop_reports.iter().any(|p| p.must_failed());
    if rep.any_must_failure() || prop_fail { 1 } else { 0 }
}
